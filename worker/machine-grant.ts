// Machine grants (TOOLS-587): a lasting agent connection for the owner's own agents (the fleet), made
// with the Worker secret MACHINE_GRANT_MINT_KEY instead of a sign-in. Each one works on one repository
// and branch, like a copied token, but it is not tied to an editor session: signing out leaves it,
// and it ends only when the owner revokes it in the editor's agent menu. Its tools run through the
// owner's open editor tab for that site, as every agent's do, so it carries no GitHub token.
//
// Each grant is kept twice, by the SHA-256 of its token, never the token: its own record (one Durable
// Object per grant, `machine-grant:<id>`), which alone decides whether a request is let in, and an
// index on one fixed-name object, which the editor lists and revokes from and which holds the cap.
// A request with an unknown token so reads only an object of its own, never the shared index.
// The order keeps the record the authority: a mint writes the record before the index (and removes it
// again when the index refuses); a revoke deletes the records before their index entries.
import { HttpError } from "./github";
import type { Env } from "./app";
import { requestJson } from "./http";
import { bodyLimit } from "./routes";
import { authorize } from "./agent-maintenance";
import { githubName, ownerLogin } from "./owner-setup";
import { randomHex, tokenId, validAgentBranch } from "./agent-context";

export const MACHINE_GRANT_PATH = "/api/agent/machine-grant";
/** The Durable Object route that holds machine grants (internal only), on the index and on each grant's record. */
export const MACHINE_GRANT_ROUTE = "/machine-grants";
export const MACHINE_GRANT_KEY = "machine-grants";
const INDEX_NAME = "machine-grants";
/** Not `machine:<id>`: that is the grant's session id (worker/agent-context.ts). */
const recordName = (id: string) => `machine-grant:${id}`;
/** Revoked grants free their place; a mint past this many is refused. */
const MAX_GRANTS = 20;

export interface MachineGrant {
  id: string;
  /** The owner (OWNER_GITHUB) when it was made: only that account sees, revokes and uses it, and only while it is the owner. */
  login: string;
  repoId: number;
  repo: string;
  branch: string;
  createdAt: number;
  usedAt?: number;
  client?: string;
}
export type MachineAction =
  | { action: "add"; grant: MachineGrant }
  | { action: "get"; id: string }
  | { action: "list"; login: string }
  | { action: "use"; id: string; usedAt: number; client?: string }
  /** The grants a revoke would end: one by its id, or every one for a repository and branch. */
  | { action: "match"; login: string; id?: string; repoId?: number; branch?: string }
  /** Only the named grants, so one made after the match is not ended unseen. */
  | { action: "remove"; login: string; ids: string[] };
export type MachineResult = {
  ok: boolean;
  reason?: "invalid" | "full" | "other";
  grant?: MachineGrant;
  grants?: MachineGrant[];
};

interface MachineStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}

const hex = (value: unknown): value is string => typeof value === "string" && /^[a-f0-9]{64}$/.test(value);
const same = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();

/** One operation on a machine grant object: the index, or one grant's own record. Caller serializes operations and
 * supplies transactional storage. */
export async function machineGrants(storage: MachineStorage, operation: MachineAction): Promise<MachineResult> {
  const grants = (await storage.get<Record<string, MachineGrant>>(MACHINE_GRANT_KEY)) ?? {};
  switch (operation?.action) {
    case "add": {
      const grant = operation.grant;
      if (!hex(grant?.id) || grants[grant.id]) return { ok: false, reason: "invalid" };
      // Only the minting account's grants count: a former owner's, which nobody can list or revoke, take no place.
      if (Object.values(grants).filter(entry => same(entry.login, grant.login)).length >= MAX_GRANTS)
        return { ok: false, reason: "full" };
      grants[grant.id] = grant;
      await storage.put(MACHINE_GRANT_KEY, grants);
      return { ok: true, grant };
    }
    case "get":
      return hex(operation.id) && grants[operation.id] ? { ok: true, grant: grants[operation.id] } : { ok: false };
    case "list":
      if (typeof operation.login !== "string") return { ok: false, reason: "invalid" };
      return { ok: true, grants: Object.values(grants).filter(grant => same(grant.login, operation.login)) };
    case "use": {
      const grant = hex(operation.id) ? grants[operation.id] : undefined;
      if (!grant) return { ok: false };
      // The first use and its client stay, as a hub keeps them (`use-grant`).
      if (grant.usedAt) return { ok: true, grant };
      grant.usedAt = operation.usedAt;
      if (!grant.client && operation.client) grant.client = operation.client;
      await storage.put(MACHINE_GRANT_KEY, grants);
      return { ok: true, grant };
    }
    case "match": {
      if (typeof operation.login !== "string") return { ok: false, reason: "invalid" };
      if (operation.id !== undefined) {
        const grant = hex(operation.id) ? grants[operation.id] : undefined;
        if (!grant) return { ok: true, grants: [] };
        if (!same(grant.login, operation.login)) return { ok: false, reason: "other" };
      }
      return {
        ok: true,
        grants: Object.values(grants).filter(grant => same(grant.login, operation.login) &&
          (operation.id === undefined || grant.id === operation.id) &&
          (operation.repoId === undefined || grant.repoId === operation.repoId) &&
          (operation.branch === undefined || grant.branch === operation.branch)),
      };
    }
    case "remove": {
      if (typeof operation.login !== "string" || !Array.isArray(operation.ids)) return { ok: false, reason: "invalid" };
      const removed = operation.ids.flatMap(id => hex(id) && grants[id] && same(grants[id].login, operation.login) ? [grants[id]] : []);
      for (const grant of removed) delete grants[grant.id];
      if (removed.length) await storage.put(MACHINE_GRANT_KEY, grants);
      return { ok: true, grants: removed };
    }
  }
  return { ok: false, reason: "invalid" };
}

/** One operation on one machine grant object; no answer is a 503 the caller may contain. */
async function operate(env: Env, name: string, action: MachineAction): Promise<MachineResult> {
  const response = await env.SESSIONS.get(env.SESSIONS.idFromName(name)).fetch(
    new Request(`https://session.internal${MACHINE_GRANT_ROUTE}`, { method: "POST", body: JSON.stringify(action) }),
  );
  if (!response.ok && response.status !== 400) throw new HttpError(503, "Agent connections could not be read. Try again.");
  return await response.json() as MachineResult;
}

/** The only account that sees, revokes and uses machine grants: the editor's owner now. */
export const machineGrantOwner = (env: Env, login: string) => {
  const owner = ownerLogin(env);
  return owner !== undefined && same(owner, login);
};

/** The machine grant a token's hash names, from its own record: undefined when there is none, or when its account is
 * no longer the editor's owner. Reads nothing shared. */
export async function machineGrant(env: Env, id: string): Promise<MachineGrant | undefined> {
  if (!hex(id)) return undefined;
  const { grant } = await operate(env, recordName(id), { action: "get", id });
  return grant && machineGrantOwner(env, grant.login) ? grant : undefined;
}

/** The owner's machine grants as the editor lists them; another account has none and reads nothing. */
export async function listMachineGrants(env: Env, login: string): Promise<MachineGrant[]> {
  if (!machineGrantOwner(env, login)) return [];
  return (await operate(env, INDEX_NAME, { action: "list", login })).grants ?? [];
}

/**
 * Ends the owner's machine grants the editor revokes: one by its id, or every one for a repository and branch.
 * `other` when the id is another account's grant; another account ends nothing. Each grant's own record goes
 * first, so a failure part way leaves the rest listed and revocable, never a grant that works unlisted.
 */
export async function revokeMachineGrants(env: Env, login: string, which: { id?: string; repoId?: number; branch?: string }) {
  if (!machineGrantOwner(env, login)) return { other: false, grants: [] as MachineGrant[] };
  const matched = await operate(env, INDEX_NAME, { action: "match", login, ...which });
  if (matched.reason === "other") return { other: true, grants: [] as MachineGrant[] };
  const grants = matched.grants ?? [];
  for (const grant of grants) await operate(env, recordName(grant.id), { action: "remove", login: grant.login, ids: [grant.id] });
  if (grants.length) await operate(env, INDEX_NAME, { action: "remove", login, ids: grants.map(grant => grant.id) });
  return { other: false, grants };
}

const sanitizedClient = (client: unknown) =>
  typeof client === "string" ? client.trim().replace(/[\u0000-\u001f]/g, "").slice(0, 100) || undefined : undefined;

/** The first request of a machine grant marks it used, with the client's name from `initialize`: on the index the
 * editor lists, then on its record. The record's mark ends the tries, so it goes last: a failed index write is tried
 * again on the next request. */
export async function markMachineGrantUsed(env: Env, grant: MachineGrant, client?: unknown) {
  if (grant.usedAt) return;
  const use: MachineAction = { action: "use", id: grant.id, usedAt: Date.now(), client: sanitizedClient(client) };
  await operate(env, INDEX_NAME, use);
  await operate(env, recordName(grant.id), use);
}

/**
 * Mints one machine grant: `POST /api/agent/machine-grant` with `Authorization: Bearer <MACHINE_GRANT_MINT_KEY>`
 * and `{ repo, repoId, branch }`, once the caller has checked that key (`mintRefused`). The token is shown once;
 * only its hash is stored.
 */
export async function mintMachineGrant(request: Request, env: Env, url: URL): Promise<Response> {
  const login = ownerLogin(env);
  if (!login) throw new HttpError(503, "Set OWNER_GITHUB before making a machine grant.");
  const data = await requestJson(request, bodyLimit(request));
  const [owner, name, ...rest] = typeof data?.repo === "string" ? data.repo.split("/") : [];
  if (!Number.isSafeInteger(data?.repoId) || data.repoId <= 0 ||
      !owner || !githubName(owner) || !name || !/^(?!\.\.?$)[\w.-]{1,100}$/.test(name) || rest.length ||
      !validAgentBranch(data.branch))
    throw new HttpError(400, "Send the site's repo (owner/name), its numeric repoId and a branch.");
  const token = `ase_${randomHex()}`;
  const id = await tokenId(token);
  const grant: MachineGrant = { id, login, repoId: data.repoId, repo: data.repo, branch: data.branch, createdAt: Date.now() };
  if (!(await operate(env, recordName(id), { action: "add", grant })).ok)
    throw new HttpError(409, "The machine grant could not be made. Try again.");
  let listed: MachineResult | undefined;
  try {
    listed = await operate(env, INDEX_NAME, { action: "add", grant });
  } finally {
    // Not listed (refused, or no answer): its record goes too, so no grant works that the editor cannot revoke.
    if (!listed?.ok) await operate(env, recordName(id), { action: "remove", login, ids: [id] }).catch(() => undefined); // the mint still fails and its token was never shown, so a leftover record lets no one in
  }
  if (!listed.ok)
    throw new HttpError(409, listed.reason === "full"
      ? `There are ${MAX_GRANTS} machine grants already. Revoke one in the editor first.`
      : "The machine grant could not be made. Try again.");
  return Response.json({ id, token, endpoint: `${url.origin}/mcp` }, { headers: { "Cache-Control": "no-store" } });
}

/** The mint key's check, before anything else the mint route does (even the paused answer), so a request without the
 * key learns nothing: 404 while the key is unset or shorter than 32 characters, 401 for a wrong key, both before
 * reading the body or touching storage. */
export const mintRefused = (request: Request, env: Env) => authorize(request, env.MACHINE_GRANT_MINT_KEY);
