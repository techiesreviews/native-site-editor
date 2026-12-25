import { test } from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { createAppStore } from "../src/app-store";
import { createDraftStore } from "../src/draft-store";
import { createGuardedEdits } from "../src/guarded-edit";
import { createMemoryWorkspace } from "./fakes/memory-workspace";
import { createWorkspaceSession } from "../src/workspace-session";
import type { createSetupActions } from "../src/setup-actions";

// Replace only the modal UI; run the real starting-point action and file generation.
const bundled = build({ entryPoints: ["src/setup-actions.ts"], bundle: true, write: false, format: "esm", platform: "node", loader: { ".css": "empty" },
  plugins: [{ name: "starting-choice", setup(plugin) {
    plugin.onResolve({ filter: /^\.\/components\/confirm-dialog$/ }, () => ({ path: "choice", namespace: "test" }));
    plugin.onLoad({ filter: /.*/, namespace: "test" }, () => ({ contents: 'export const createConfirmDialog = () => ({ root: {}, choose: async () => ({ value: globalThis.startingChoice }) });' }));
  } }],
}).then(result => import(`data:text/javascript;base64,${Buffer.from(result.outputFiles[0].text).toString("base64")}`));

for (const choice of ["replace", "keep"]) test(`Blank ${choice} generates links from the final configuration`, async () => {
  const config = JSON.stringify({ site: { url: "https://user.github.io/my-site/" } });
  const workspace = createMemoryWorkspace({ branch: { ".editor/config.json": config } });
  const appStore = createAppStore(createDraftStore());
  appStore.repository.value = { id: 1, name: "my-site", full_name: "user/my-site", private: false, default_branch: "main", owner: { login: "user", type: "User" } };
  appStore.snapshot.value = { branch: "main", commit: "commit", entries: [] };
  const drafts = new Map<string, string>(), session = createWorkspaceSession();
  // Only these live ports are used by writeStartingPoint; the other setup actions are not invoked.
  const ports = {
    begin: () => session.begin(), appStore, draftScope: () => ({ account: "user", repoId: 1, repo: "user/my-site", branch: "main" }),
    guardedEdits: createGuardedEdits(workspace.workspace),
    pathNow: (path: string) => path === ".editor/config.json" ? "file" as const : undefined,
    repositoryIndex: { find: async (_api: unknown, _repo: unknown, _snap: unknown, path: string) => path === ".editor/config.json" ? { sha: "config" } : undefined },
    api: async () => { throw new Error("Unused"); }, readFile: async () => config,
    draftStore: () => ({ get: () => undefined, save: (draft: { path: string; content: string }) => { drafts.set(draft.path, draft.content); }, error: null }),
    setupController: { start() {} }, loadSnapshot: async () => {}, announce() {}, errorMessage(error: unknown) { throw error; },
  } satisfies Pick<Parameters<typeof createSetupActions>[0], "begin" | "appStore" | "draftScope" | "guardedEdits" | "pathNow" | "api" | "readFile" | "loadSnapshot" | "announce" | "errorMessage"> & {
    repositoryIndex: { find: (...args: unknown[]) => Promise<{ sha: string } | undefined> };
    draftStore: () => { get(): undefined; save(draft: { path: string; content: string }): void; error: null };
    setupController: { start(): void };
  };
  const oldDocument = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.assign(globalThis, { startingChoice: choice, document: { body: { append() {} } } });
  try {
    const module = await bundled;
    assert.equal(await module.createSetupActions(ports).writeStartingPoint("blank"), undefined);
    const prefix = choice === "keep" ? "/my-site" : "";
    assert.ok(drafts.get("index.html")?.includes(`href="${prefix}/styles/site.css"`));
    assert.ok(drafts.get("index.html")?.includes(`href="${prefix}/"`));
    assert.equal(drafts.has(".editor/config.json"), choice === "replace");
    if (choice === "replace") assert.equal(JSON.parse(drafts.get(".editor/config.json")!).site.url, undefined);
  } finally {
    if (oldDocument) Object.defineProperty(globalThis, "document", oldDocument);
    else Reflect.deleteProperty(globalThis, "document");
    Reflect.deleteProperty(globalThis, "startingChoice");
    appStore.dispose();
  }
});

test("a new load while the Starter site is fetched writes nothing and says the repository changed", async () => {
  const appStore = createAppStore(createDraftStore()), session = createWorkspaceSession(), drafts = new Map<string, string>();
  appStore.repository.value = { id: 1, name: "my-site", full_name: "user/my-site", private: false, default_branch: "main", owner: { login: "user", type: "User" } };
  appStore.snapshot.value = { branch: "main", commit: "commit", entries: [] };
  let fetched!: (value: unknown) => void, asked!: () => void;
  const starting = new Promise<void>(resolve => { asked = resolve; });
  const ports = {
    begin: () => session.begin(), appStore, draftScope: () => ({ account: "user", repoId: 1, repo: "user/my-site", branch: "main" }),
    guardedEdits: createGuardedEdits(createMemoryWorkspace({ branch: {} }).workspace),
    pathNow: () => undefined, repositoryIndex: { find: async () => undefined },
    api: <T>() => { asked(); return new Promise<T>(resolve => { fetched = resolve as (value: unknown) => void; }); }, readFile: async () => "",
    draftStore: () => ({ get: () => undefined, save: (draft: { path: string; content: string }) => { drafts.set(draft.path, draft.content); }, error: null }),
    setupController: { start() {} }, loadSnapshot: async () => {}, announce() {}, errorMessage(error: unknown) { throw error; },
  } satisfies Pick<Parameters<typeof createSetupActions>[0], "begin" | "appStore" | "draftScope" | "guardedEdits" | "pathNow" | "api" | "readFile" | "loadSnapshot" | "announce" | "errorMessage"> & {
    repositoryIndex: { find: (...args: unknown[]) => Promise<{ sha: string } | undefined> };
    draftStore: () => { get(): undefined; save(draft: { path: string; content: string }): void; error: null };
    setupController: { start(): void };
  };
  try {
    const module = await bundled;
    const written = module.createSetupActions(ports).writeStartingPoint("starter");
    await starting;
    session.next({ kind: "github", account: "user", repoId: 2, repo: "user/other", branch: "main" });
    fetched({ files: [{ path: "index.html", content: "<h1>Hi</h1>" }] });
    assert.equal(await written, "The repository changed meanwhile. Try again.");
    assert.equal(drafts.size, 0);
  } finally { appStore.dispose(); }
});

for (const files of [["x/a.html"], ["x/a.html", "x/deep/b.html"]]) test(`starter files under a file are skipped with the one wording (${files.length})`, async () => {
  const appStore = createAppStore(createDraftStore()), session = createWorkspaceSession(), drafts = new Map<string, string>(), problems: string[] = [];
  appStore.repository.value = { id: 1, name: "my-site", full_name: "user/my-site", private: false, default_branch: "main", owner: { login: "user", type: "User" } };
  appStore.snapshot.value = { branch: "main", commit: "commit", entries: [] };
  const ports = {
    begin: () => session.begin(), appStore, draftScope: () => ({ account: "user", repoId: 1, repo: "user/my-site", branch: "main" }),
    guardedEdits: createGuardedEdits(createMemoryWorkspace({ branch: { x: "a file" } }).workspace),
    pathNow: (path: string) => path === "x" ? "file" as const : undefined, repositoryIndex: { find: async () => undefined },
    api: async <T>() => ({ files: [...files, "index.html"].map(path => ({ path, content: "<h1>Hi</h1>" })) }) as T, readFile: async () => "",
    draftStore: () => ({ get: () => undefined, save: (draft: { path: string; content: string }) => { drafts.set(draft.path, draft.content); }, error: null }),
    setupController: { start() {} }, loadSnapshot: async () => {}, announce() {}, errorMessage(error: unknown) { problems.push((error as Error).message); },
  } satisfies Pick<Parameters<typeof createSetupActions>[0], "begin" | "appStore" | "draftScope" | "guardedEdits" | "pathNow" | "api" | "readFile" | "loadSnapshot" | "announce" | "errorMessage"> & {
    repositoryIndex: { find: (...args: unknown[]) => Promise<{ sha: string } | undefined> };
    draftStore: () => { get(): undefined; save(draft: { path: string; content: string }): void; error: null };
    setupController: { start(): void };
  };
  try {
    const module = await bundled;
    assert.equal(await module.createSetupActions(ports).writeStartingPoint("starter"), undefined);
    assert.deepEqual(problems, [`${files.join(", ")} ${files.length === 1 ? "was" : "were"} skipped: x is a file, so nothing can go in it.`]);
    assert.deepEqual([...drafts.keys()], ["index.html"]);
  } finally { appStore.dispose(); }
});

test("Use a site you have lists the repositories afresh, as the wizard shows them", async () => {
  let fresh: boolean | undefined;
  const repository = { id: 7, name: "bakery", full_name: "lex/bakery", private: true, default_branch: "", owner: { login: "lex", type: "User" } };
  // Only the boot listing is used by wizardRepositories.
  const ports = { boot: { fetchList: async (refresh: boolean) => { fresh = refresh; return [repository]; } } } satisfies { boot: Pick<Parameters<typeof createSetupActions>[0]["boot"], "fetchList"> };
  const module = await bundled;
  assert.deepEqual(await module.createSetupActions(ports).wizardRepositories(), [
    { id: 7, name: "bakery", fullName: "lex/bakery", private: true, defaultBranch: "main", owner: "lex", committed: true },
  ]);
  assert.equal(fresh, true);
});

test("a site for another account than the one signed in is not made, and the wizard offers the way back", async () => {
  const realFetch = globalThis.fetch, named: (string | null)[] = [];
  const ports = {
    info: { user: { login: "Lex" } } as Parameters<typeof createSetupActions>[0]["info"],
    // Looking for a repository of that name would mean the answer was read as "the name exists".
    api: async () => { throw new Error("Not asked."); },
  } satisfies Pick<Parameters<typeof createSetupActions>[0], "info" | "api">;
  globalThis.fetch = async (_url, init) => {
    named.push(new Headers(init?.headers).get("X-Editor-Account"));
    return Response.json({ error: "This tab shows Lex, but this browser is now signed in as other.", code: "account-changed" }, { status: 409 });
  };
  try {
    const module = await bundled;
    const outcome = await module.createSetupActions(ports).createSiteInWizard({ name: "my-site", private: true, point: "blank" });
    assert.deepEqual(outcome, { ok: false, message: "This tab shows Lex, but this browser is now signed in as other.", signIn: ["Reconnect GitHub", "/auth/login?add=1"] });
    assert.deepEqual(named, ["Lex"]);
  } finally { globalThis.fetch = realFetch; }
});
