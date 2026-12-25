// Every write to GitHub is tied to the account shown in the tab that asks for it (worker/routes.ts `write`,
// worker/app.ts `signIn`): the request names that account, and nothing runs when this browser is signed in as another.
import { test } from "node:test";
import assert from "node:assert/strict";
import { repositoryCacheRequest } from "./session-cache-fake";
import { handle, type Env, type StoredSession } from "../worker/app.ts";
import { ROUTES } from "../worker/routes.ts";

const origin = "https://editor.example";
const FIRST = "a".repeat(64), SECOND = "b".repeat(64);

function browser() {
  const records = new Map<string, StoredSession>();
  for (const [id, login] of [[FIRST, "lex"], [SECOND, "work"]])
    records.set(id, { kind: "user", token: `token-${login}`, login, avatar_url: "", expiresAt: Date.now() + 60_000 });
  const env: Env = {
    ASSETS: { fetch: async () => new Response("UI") },
    SESSIONS: {
      idFromName: (name) => name,
      get: (id) => ({
        fetch: async (request) => {
          const cached = await repositoryCacheRequest(request, records, id);
          if (cached) return cached;
          const value = records.get(id);
          return value ? Response.json(value) : new Response(null, { status: 404 });
        },
      }),
    },
  };
  let current = FIRST, asked = 0;
  const github: typeof fetch = async () => { asked++; return Response.json({ installations: [] }); };
  const send = (path: string, { account, body = "{}", type = "application/json" }: { account?: string; body?: string; type?: string } = {}) =>
    handle(new Request(origin + path, {
      method: "POST",
      headers: { Origin: origin, "Content-Type": type, Cookie: `__Host-ase_session=${current}; __Host-ase_accounts=${FIRST}.${SECOND}`, ...(account ? { "X-Editor-Account": account } : {}) },
      body,
    }), env, github);
  return {
    send,
    /** Another tab of the browser switches the account. */
    async switchTo(login: string) {
      const response = await send("/api/accounts/switch", { body: JSON.stringify({ login }) });
      assert.equal(response.status, 204);
      current = response.headers.getSetCookie()[0].split(";")[0].split("=")[1];
    },
    asked: () => asked,
  };
}

const WRITES: [path: string, type?: string][] = [
  ["/api/publish?repo=lex/site"],
  ["/api/blob?repo=lex/site", "application/octet-stream"],
  ["/api/restore?repo=lex/site"],
  ["/api/repositories"],
  ["/api/publish/pages"],
  ["/api/publish/pages/domain"],
  ["/api/publish/secrets"],
  ["/api/publish/cloudflare/verify"],
  ["/api/publish/cloudflare/secrets"],
  ["/api/publish/spacefast/secrets"],
];

test("a write for the account shown is refused before GitHub is asked once another account is signed in", async () => {
  const tab = browser();
  await tab.switchTo("work");
  for (const [path, type] of WRITES) {
    const response = await tab.send(path, { account: "lex", type });
    const said = await response.json();
    assert.equal(response.status, 409, `${path}: ${said.error}`);
    assert.equal(said.code, "account-changed", path);
    assert.match(said.error, /This tab shows lex, but this browser is now signed in as work\./, path);
  }
  assert.equal(tab.asked(), 0, "nothing was read or written on GitHub");
});

test("a write for the account that is signed in goes on, whatever its capitals", async () => {
  const tab = browser();
  const response = await tab.send("/api/publish?repo=lex/site", { account: "Lex", body: JSON.stringify({ branch: "main", files: [] }) });
  assert.equal(response.status, 403, "the repository check answers");
  assert.equal(tab.asked(), 1);
});

test("a tab from before writes named their account is told to reload, and nothing is written", async () => {
  const tab = browser();
  for (const [path, type] of WRITES) {
    const response = await tab.send(path, { type });
    assert.equal(response.status, 410, path);
    assert.match((await response.json()).error, /Reload this tab/, path);
  }
  assert.equal(tab.asked(), 0);
});

test("every route that writes to GitHub names its account in the table", () => {
  const named = ROUTES.filter(route => route.methods.POST?.account).map(route => route.path).sort();
  assert.deepEqual(named, [...new Set(WRITES.map(([path]) => path.split("?")[0]))].sort());
});
