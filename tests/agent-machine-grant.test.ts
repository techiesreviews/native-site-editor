// A machine grant (TOOLS-587, worker/machine-grant.ts): the owner mints a lasting agent connection with the Worker's own
// mint key, for one repository and branch. It keeps working after every sign-in ends, is kept only as its hash, shows
// in the editor's agent connections and ends at once when the editor revokes it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startCountedWorker } from "./fakes/counted-agent";
import { origin, repo, signIn } from "./mcp-harness";

const mintKey = "m".repeat(40);
const site = { repo: repo.full_name, repoId: repo.id, branch: "main" };
/** One connection as the editor's agent menu lists it. */
type Listed = { id: string; via: string; repoId: number; branch: string; client?: string; usedAt?: number };

async function start() {
  const h = await startCountedWorker();
  Object.assign(h.env, { OWNER_GITHUB: "lex", MACHINE_GRANT_MINT_KEY: mintKey });
  const mint = (key: string | undefined, body: unknown = site) => h.dispatchFetch(`${origin}/api/agent/machine-grant`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(key === undefined ? {} : { Authorization: `Bearer ${key}` }) },
    body: JSON.stringify(body),
  });
  const rpc = (token: string, method = "initialize", headers: Record<string, string> = {}) => h.dispatchFetch(`${origin}/mcp`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream", ...headers },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { protocolVersion: "2025-11-25", capabilities: {}, clientInfo: { name: "fleet", version: "1" } } }),
  });
  const editor = (cookie: string) => ({
    connections: async () => (await h.dispatchFetch(`${origin}/api/agent/connections`, { headers: { Origin: origin, Cookie: cookie } })).json() as Promise<{ grants: Listed[] }>,
    revoke: (body: unknown) => h.dispatchFetch(`${origin}/api/agent/revoke`, {
      method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(body),
    }),
  });
  return { h, mint, rpc, editor };
}

async function minted(mint: (key: string) => Promise<Response>) {
  const response = await mint(mintKey);
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "no-store");
  return await response.json() as { id: string; token: string; endpoint: string };
}

test("minting needs the Worker's own mint key: none set is not found, a wrong one is refused", async () => {
  const { h, mint } = await start();
  try {
    assert.equal((await mint(undefined)).status, 401);
    assert.equal((await mint("x".repeat(40))).status, 401);
    assert.equal((await mint(mintKey.slice(0, -1) + "n")).status, 401);
    Object.assign(h.env, { MACHINE_GRANT_MINT_KEY: "short" });
    assert.equal((await mint("short")).status, 404, "a key under 32 characters turns minting off");
    Object.assign(h.env, { MACHINE_GRANT_MINT_KEY: undefined });
    assert.equal((await mint(mintKey)).status, 404);
    assert.equal(h.counters.log.length, 0, "a refused mint wakes no storage");
  } finally { await h.worker.dispose(); }
});

test("minting refuses a site that is not one repository and branch, and needs the owner named", async () => {
  const { h, mint } = await start();
  try {
    for (const body of [{}, { ...site, repoId: 0 }, { ...site, repoId: "1" }, { ...site, repo: "starter" }, { ...site, branch: "" }, { ...site, branch: "../x" }])
      assert.equal((await mint(mintKey, body)).status, 400, JSON.stringify(body));
    Object.assign(h.env, { OWNER_GITHUB: undefined });
    assert.equal((await mint(mintKey)).status, 503);
  } finally { await h.worker.dispose(); }
});

test("a machine grant is shown once, kept only as its hash, and works with no sign-in at all", async () => {
  const { h, mint, rpc } = await start();
  try {
    const grant = await minted(mint);
    assert.match(grant.token, /^ase_[a-f0-9]{64}$/);
    assert.match(grant.id, /^[a-f0-9]{64}$/);
    assert.equal(grant.endpoint, `${origin}/mcp`);
    const stored = new Set(h.counters.log.map(row => row.name));
    for (const name of stored) {
      const values = JSON.stringify([...(await h.storage(name).list()).entries()]);
      assert.ok(!values.includes(grant.token.slice(4)), `${name} keeps no token`);
    }
    const response = await rpc(grant.token);
    assert.equal(response.status, 200, await response.clone().text());
    const initialized = await response.text();
    assert.match(initialized, /"serverInfo"/);
  } finally { await h.worker.dispose(); }
});

test("a machine grant keeps working after sign-out and past the 8 hours, and is pinned to its repository and branch", async () => {
  const { h, mint, rpc } = await start();
  const now = Date.now;
  try {
    const { cookie } = await signIn(h.worker);
    const grant = await minted(mint);
    assert.equal((await rpc(grant.token)).status, 200);
    const out = await h.dispatchFetch(`${origin}/auth/logout`, { method: "POST", headers: { Origin: origin, Cookie: cookie } });
    assert.ok(out.status < 400, `sign-out: ${out.status}`);
    assert.equal((await rpc(grant.token)).status, 200, "after sign-out");
    Date.now = () => now() + 30 * 86_400_000;
    assert.equal((await rpc(grant.token)).status, 200, "a month on");
    const room = (repoName: string, branch: string) => h.dispatchFetch(`${origin}/api/live/room?${new URLSearchParams({ repo: repoName, branch, file: "index.html" })}`,
      { headers: { Authorization: `Bearer ${grant.token}` } });
    assert.equal((await room(repo.full_name, "main")).status, 426, "its own site's room lets it in");
    assert.equal((await room("lex/other", "main")).status, 403);
    assert.equal((await room(repo.full_name, "draft")).status, 403);
  } finally { Date.now = now; await h.worker.dispose(); }
});

test("the editor lists a machine grant with its agent connections, and its revoke ends it at once with a plain reason", async () => {
  const { h, mint, rpc, editor } = await start();
  try {
    const { cookie } = await signIn(h.worker);
    const tab = editor(cookie);
    const grant = await minted(mint);
    assert.equal((await rpc(grant.token)).status, 200);
    const listed = (await tab.connections()).grants.find(entry => entry.id === grant.id);
    assert.ok(listed, "listed");
    assert.equal(listed.via, "machine");
    assert.equal(listed.repoId, repo.id);
    assert.equal(listed.branch, "main");
    assert.equal(listed.client, "fleet");
    assert.ok(listed.usedAt, "shown as connected once used");
    assert.equal((await tab.revoke({ id: grant.id })).status, 200);
    const refused = await rpc(grant.token);
    assert.equal(refused.status, 401);
    assert.match(await refused.text(), /Agent connection expired or was revoked\./);
    assert.equal((await tab.connections()).grants.some(entry => entry.id === grant.id), false);
  } finally { await h.worker.dispose(); }
});

test("Disconnect MCP (revoke all for the site) ends machine grants for that site and leaves other sites' alone", async () => {
  const { h, mint, rpc, editor } = await start();
  try {
    const { cookie } = await signIn(h.worker);
    const tab = editor(cookie);
    const mine = await minted(mint);
    const draft = await minted(key => mint(key, { ...site, branch: "draft" }));
    const response = await tab.revoke({ all: true, repoId: repo.id, branch: "main" });
    assert.equal(response.status, 200);
    assert.equal((await rpc(mine.token)).status, 401);
    assert.equal((await rpc(draft.token)).status, 200, "another branch's grant stays");
  } finally { await h.worker.dispose(); }
});

test("another account's editor neither sees nor revokes the owner's machine grant, and reads none of them", async () => {
  const { h, mint, rpc, editor } = await start();
  try {
    Object.assign(h.env, { OWNER_GITHUB: "someone-else" });
    const grant = await minted(mint);
    const { cookie } = await signIn(h.worker);
    const tab = editor(cookie);
    h.counters.reset();
    assert.equal((await tab.connections()).grants.some((entry: Listed) => entry.id === grant.id), false);
    assert.equal((await tab.revoke({ id: grant.id })).status, 200, "ends nothing of the owner's");
    assert.equal((await tab.revoke({ all: true, repoId: repo.id, branch: "main" })).status, 200);
    assert.equal(h.counters.log.some(row => row.name.startsWith("machine-grant")), false, "no machine grant object is read");
    assert.equal((await rpc(grant.token)).status, 200);
  } finally { await h.worker.dispose(); }
});

test("a machine grant made for a former owner stops working, and is not listed, once the owner changes", async () => {
  const { h, mint, rpc, editor } = await start();
  try {
    const grant = await minted(mint);
    const { cookie } = await signIn(h.worker);
    assert.equal((await rpc(grant.token)).status, 200);
    Object.assign(h.env, { OWNER_GITHUB: "someone-else" });
    const refused = await rpc(grant.token);
    assert.equal(refused.status, 401);
    assert.match(await refused.text(), /Agent connection expired or was revoked\./);
    Object.assign(h.env, { OWNER_GITHUB: "LEX" });
    assert.equal((await rpc(grant.token)).status, 200, "the owner's name in any case");
    assert.ok((await editor(cookie).connections()).grants.some((entry: Listed) => entry.id === grant.id));
  } finally { await h.worker.dispose(); }
});

test("an unknown token reads only an object of its own, never the shared list of machine grants", async () => {
  const { h, mint, rpc } = await start();
  try {
    await minted(mint);
    h.counters.reset();
    const unknown = `ase_${"0".repeat(64)}`;
    assert.equal((await rpc(unknown)).status, 401);
    assert.equal(h.counters.log.some(row => row.name === "machine-grants"), false);
  } finally { await h.worker.dispose(); }
});

test("while remote agents are paused, minting and a machine grant's requests get the paused answer; a wrong key learns nothing", async () => {
  const { h, mint, rpc } = await start();
  try {
    const grant = await minted(mint);
    Object.assign(h.env, { AGENT_RELAY: "off" });
    assert.equal((await mint("x".repeat(40))).status, 401, "the key is checked before the paused answer");
    const paused = await mint(mintKey);
    assert.equal(paused.status, 403);
    assert.match(await paused.text(), /paused/);
    const call = await rpc(grant.token);
    assert.equal(call.status, 403);
    assert.match(await call.text(), /paused/);
    Object.assign(h.env, { AGENT_RELAY: "on" });
    assert.equal((await rpc(grant.token)).status, 200, "it works again once agents are back on");
  } finally { await h.worker.dispose(); }
});

test("past 20 machine grants a mint is refused, and a revoke frees a place", async () => {
  const { h, mint, editor } = await start();
  try {
    const { cookie } = await signIn(h.worker);
    const grants = [];
    for (let index = 0; index < 20; index++) grants.push(await minted(mint));
    const full = await mint(mintKey);
    assert.equal(full.status, 409);
    assert.match(await full.text(), /Revoke one in the editor first/);
    assert.equal((await editor(cookie).connections()).grants.filter((entry: Listed) => entry.via === "machine").length, 20,
      "the refused mint leaves no grant behind");
    assert.equal((await editor(cookie).revoke({ id: grants[0].id })).status, 200);
    await minted(mint);
    // A new owner gets all 20 places: the former owner's grants, which nobody can revoke, take none.
    Object.assign(h.env, { OWNER_GITHUB: "someone-else" });
    assert.equal((await mint(mintKey)).status, 200);
  } finally { await h.worker.dispose(); }
});

test("revoking a machine grant sends its agent out of the live room, and the room refuses it after", async () => {
  const { h, mint, editor } = await start();
  try {
    const { cookie } = await signIn(h.worker);
    const grant = await minted(mint);
    const room = () => h.dispatchFetch(`${origin}/api/live/room?${new URLSearchParams({ repo: repo.full_name, branch: "main", file: "index.html" })}`,
      { headers: { Authorization: `Bearer ${grant.token}` } });
    assert.equal((await room()).status, 426);
    h.counters.reset();
    assert.equal((await editor(cookie).revoke({ id: grant.id })).status, 200);
    assert.ok(h.counters.log.some(row => row.path === "/live/end-agent"), "the room is told to end its agent");
    assert.equal((await room()).status, 401);
  } finally { await h.worker.dispose(); }
});

test("a first use the editor's list could not record is recorded on the next request", async () => {
  const { h, mint, rpc, editor } = await start();
  const sessions = h.env.SESSIONS;
  try {
    const { cookie } = await signIn(h.worker);
    const grant = await minted(mint);
    let failed = false;
    h.env.SESSIONS = { ...sessions, get: (id: string) => {
      const stub = sessions.get(id);
      if (id !== "machine-grants") return stub;
      // eslint-disable-next-line no-restricted-syntax -- a stub with only fetch; the real stub type has RPC members the route never calls
      return { fetch: async (request: Request) => {
        if (!failed && (await request.clone().json() as { action?: string }).action === "use") {
          failed = true;
          return new Response("down", { status: 500 });
        }
        return stub.fetch(request);
      } } as unknown as typeof stub;
    } } as typeof sessions;
    assert.equal((await rpc(grant.token)).status, 200, "a failed mark does not refuse the request");
    assert.ok(failed);
    assert.equal((await rpc(grant.token)).status, 200);
    h.env.SESSIONS = sessions;
    const listed = (await editor(cookie).connections()).grants.find((entry: Listed) => entry.id === grant.id);
    assert.ok(listed?.usedAt, "shown as connected after the second request");
    assert.equal((await rpc(grant.token)).status, 200);
  } finally { h.env.SESSIONS = sessions; await h.worker.dispose(); }
});

test("when machine grants cannot be read, the editor still lists and revokes its own agent connections", async () => {
  const { h, mint, editor } = await start();
  const sessions = h.env.SESSIONS;
  try {
    const { cookie } = await signIn(h.worker);
    const tab = editor(cookie);
    await minted(mint);
    const connect = async () => {
      const connected = await h.dispatchFetch(`${origin}/api/agent/connect`, {
        method: "POST", headers: { Origin: origin, Cookie: cookie, "Content-Type": "application/json" }, body: JSON.stringify(site),
      });
      assert.equal(connected.status, 200, await connected.clone().text());
      return await connected.json() as { id: string; token: string };
    };
    const single = await connect();
    const token = await connect();
    h.env.SESSIONS = { ...sessions, get: (id: string) => id === "machine-grants"
      // eslint-disable-next-line no-restricted-syntax -- a stub with only fetch; the real stub type has RPC members the route never calls
      ? { fetch: async () => new Response("down", { status: 500 }) } as unknown as ReturnType<typeof sessions.get>
      : sessions.get(id) } as typeof sessions;
    const listed = (await tab.connections()).grants as Listed[];
    assert.deepEqual(listed.map(entry => entry.id).sort(), [single.id, token.id].sort(), "the editor's own connections, without the machine grants");
    assert.equal((await tab.revoke({ id: single.id })).status, 200, "one own connection revokes without the machine grants");
    assert.equal((await tab.revoke({ all: true, repoId: repo.id, branch: "main" })).status, 503);
    h.env.SESSIONS = sessions;
    assert.equal((await tab.connections()).grants.some((entry: Listed) => entry.id === token.id), false, "its own connection was ended first");
  } finally { h.env.SESSIONS = sessions; await h.worker.dispose(); }
});

test("only the owner's session is marked for machine grants, with or without one yet, so a grant made later still links up", async () => {
  const { h, mint } = await start();
  const owner = async (cookie: string) =>
    (await (await h.dispatchFetch(`${origin}/api/session`, { headers: { Cookie: cookie } })).json() as { machineGrantOwner?: boolean }).machineGrantOwner;
  try {
    const { cookie } = await signIn(h.worker);
    assert.equal(await owner(cookie), true, "no grant yet: the owner's tab still looks, so a grant minted after it loads works");
    await minted(mint);
    assert.equal(await owner(cookie), true);
    Object.assign(h.env, { OWNER_GITHUB: "someone-else" });
    assert.equal(await owner(cookie), undefined, "another account's session is not marked: its tabs make no agent request");
  } finally { await h.worker.dispose(); }
});
