// Machine grants (TOOLS-587): a lasting agent connection for the owner's own agents (the fleet), made
// with the Worker secret MACHINE_GRANT_MINT_KEY instead of a sign-in. Each one works on one repository
// and branch, like a copied token, but it is not tied to an editor session: signing out leaves it,
// and it ends only when the owner revokes it in the editor's agent menu. Its tools run through the
// owner's open editor tab for that site, as every agent's do, so it carries no GitHub token.
// All grants live in one Durable Object under one key, stored by the SHA-256 of the token.
import { HttpError } from "./github";
import type { Env } from "./app";
import { requestJson } from "./http";
import { bodyLimit } from "./routes";
import { authorize } from "./agent-maintenance";
import { githubName, ownerLogin } from "./owner-setup";
import { randomHex, tokenId, validAgentBranch } from "./agent-context";

export const MACHINE_GRANT_PATH = "/api/agent/machine-grant";
/** The Durable Object route that holds the grants (internal only). */
export const MACHINE_GRANT_ROUTE = "/machine-grants";
export const MACHINE_GRANT_KEY = "machine-grants";
const OBJECT_NAME = "machine-grants";
/** Revoked grants free their place; a mint past this many is refused. */
const MAX_GRANTS = 20;

export interface MachineGrant {
  id: string;
  /** The owner (OWNER_GITHUB) when it was made: only that account sees and revokes it. */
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
  | { action: "remove"; login: string; id?: string; repoId?: number; branch?: string };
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

/** Caller serializes operations and supplies transactional storage. */
export async function machineGrants(storage: MachineStorage, operation: MachineAction): Promise<MachineResult> {
  const grants = (await storage.get<Record<string, MachineGrant>>(MACHINE_GRANT_KEY)) ?? {};
  switch (operation?.action) {
    case "add": {
      const grant = operation.grant;
      if (!hex(grant?.id) || grants[grant.id]) return { ok: false, reason: "invalid" };
      if (Object.keys(grants).length >= MAX_GRANTS) return { ok: false, reason: "full" };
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
    case "remove": {
      if (typeof operation.login !== "string") return { ok: false, reason: "invalid" };
      if (operation.id !== undefined) {
        const grant = hex(operation.id) ? grants[operation.id] : undefined;
        if (!grant) return { ok: true, grants: [] };
        if (!same(grant.login, operation.login)) return { ok: false, reason: "other" };
      }
      const removed = Object.values(grants).filter(grant => same(grant.login, operation.login) &&
        (operation.id === undefined || grant.id === operation.id) &&
        (operation.repoId === undefined || grant.repoId === operation.repoId) &&
        (operation.branch === undefined || grant.branch === operation.branch));
      for (const grant of removed) delete grants[grant.id];
      if (removed.length) await storage.put(MACHINE_GRANT_KEY, grants);
      return { ok: true, grants: removed };
    }
  }
  return { ok: false, reason: "invalid" };
}

/** One operation on the machine grants' Durable Object. */
export async function operateMachineGrants(env: Env, action: MachineAction): Promise<MachineResult> {
  const response = await env.SESSIONS.get(env.SESSIONS.idFromName(OBJECT_NAME)).fetch(
    new Request(`https://session.internal${MACHINE_GRANT_ROUTE}`, { method: "POST", body: JSON.stringify(action) }),
  );
  if (!response.ok && response.status !== 400) throw new HttpError(503, "Agent connections could not be read. Try again.");
  return await response.json() as MachineResult;
}

const sanitizedClient = (client: unknown) =>
  typeof client === "string" ? client.trim().replace(/[\u0000-\u001f]/g, "").slice(0, 100) || undefined : undefined;

/** The first request of a machine grant marks it used, with the client's name from `initialize`. */
export async function markMachineGrantUsed(env: Env, grant: MachineGrant, client?: unknown) {
  if (grant.usedAt) return;
  await operateMachineGrants(env, { action: "use", id: grant.id, usedAt: Date.now(), client: sanitizedClient(client) });
}

/**
 * Mints one machine grant: `POST /api/agent/machine-grant` with `Authorization: Bearer <MACHINE_GRANT_MINT_KEY>`
 * and `{ repo, repoId, branch }`. Answers 404 while the key is unset or shorter than 32 characters and 401 for a
 * wrong key, both before reading the body or touching storage. The token is shown once; only its hash is stored.
 */
export async function mintMachineGrant(request: Request, env: Env, url: URL): Promise<Response> {
  const refused = await authorize(request, env.MACHINE_GRANT_MINT_KEY);
  if (refused) return refused;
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
  const result = await operateMachineGrants(env, { action: "add", grant });
  if (!result.ok)
    throw new HttpError(409, result.reason === "full"
      ? `There are ${MAX_GRANTS} machine grants already. Revoke one in the editor first.`
      : "The machine grant could not be made. Try again.");
  return Response.json({ id, token, endpoint: `${url.origin}/mcp` }, { headers: { "Cache-Control": "no-store" } });
}
