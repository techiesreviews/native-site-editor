// A machine grant (TOOLS-587, worker/machine-grant.ts): the owner mints a lasting agent connection with the Worker's own
// mint key, for one repository and branch. It keeps working after every sign-in ends, is kept only as its hash, shows
// in the editor's agent connections and ends at once when the editor revokes it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { startCountedWorker } from "./fakes/counted-agent";
import { origin, repo, signIn } from "./mcp-harness";

const mintKey = "m".repeat(40);
const site = { repo: repo.full_name, repoId: repo.id, branch: "main" };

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
    connections: async () => (await h.dispatchFetch(`${origin}/api/agent/connections`, { headers: { Origin: origin, Cookie: cookie } })).json() as Promise<any>,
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
    const listed = (await tab.connections()).grants.find((entry: any) => entry.id === grant.id);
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
    assert.equal((await tab.connections()).grants.some((entry: any) => entry.id === grant.id), false);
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

test("another account's editor neither sees nor revokes the owner's machine grant", async () => {
  const { h, mint, rpc, editor } = await start();
  try {
    Object.assign(h.env, { OWNER_GITHUB: "someone-else" });
    const grant = await minted(mint);
    const { cookie } = await signIn(h.worker);
    const tab = editor(cookie);
    assert.equal((await tab.connections()).grants.some((entry: any) => entry.id === grant.id), false);
    assert.equal((await tab.revoke({ id: grant.id })).status, 403);
    assert.equal((await tab.revoke({ all: true, repoId: repo.id, branch: "main" })).status, 200);
    assert.equal((await rpc(grant.token)).status, 200);
  } finally { await h.worker.dispose(); }
});
