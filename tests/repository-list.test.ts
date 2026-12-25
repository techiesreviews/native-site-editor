import { after, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { rememberSignedIn, signedInBefore } from "../src/auto-signin.ts";
import { readBootMemory, writeBootMemory } from "../src/boot-memory.ts";
import { createAppStore } from "../src/app-store.ts";
import { createDraftStore } from "../src/draft-store.ts";
import { createWorkspaceSession } from "../src/workspace-session.ts";
import type { RepositoryListPorts } from "../src/repository-list.ts";
import type { Repository } from "../shared/types.ts";
import type { WorkspaceLocation } from "../src/workspace-state.ts";
import { readWizard, WIZARD_KEY } from "../src/setup-wizard.ts";
import { forEachAwait, type AwaitRace } from "./support/await-race.ts";
import type { WarmCopy } from "../src/warm-copy.ts";
import type { Listed } from "../src/controllers/boot-controller.ts";

// Just enough DOM for the welcome panel (node and button, src/ui/dom.ts).
class FakeElement {
  children: (FakeElement | string)[] = [];
  textContent = "";
  className = "";
  type = "";
  constructor(public localName: string) {}
  replaceChildren(...children: (FakeElement | string)[]) { this.children = children; }
  append(...children: (FakeElement | string)[]) { this.children.push(...children); }
  addEventListener() {}
}

// The page's location, history, localStorage, fetch and document, put back after the file.
const saved = ["location", "history", "localStorage", "fetch", "document"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const assigned: string[] = [], replaced: string[] = [];
let answer: () => Response = () => new Response(null, { status: 204 });
const fetched: string[] = [];
const page = { origin: "https://editor.test", pathname: "/", hash: "", href: "https://editor.test/", assign: (url: string) => { assigned.push(url); } };
Object.defineProperty(globalThis, "location", { configurable: true, value: page });
Object.defineProperty(globalThis, "history", { configurable: true, value: { replaceState: (_state: unknown, _unused: string, url: string) => { replaced.push(url); } } });
const pageStorage = store();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: pageStorage });
Object.defineProperty(globalThis, "fetch", { configurable: true, value: async (url: string) => { fetched.push(url); return answer(); } });
Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: (name: string) => new FakeElement(name) } });
after(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});

// src/ui/dom.ts draws icons: their stylesheet and SVG imports load as empty modules here.
registerHooks({
  load: (url, context, next) => /\.css$|\?raw$/.test(url) ? { format: "module", source: "export default '';", shortCircuit: true } : next(url, context),
});
const { createRepositoryList } = await import("../src/repository-list.ts");

function store() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
    removeItem: (key: string) => { values.delete(key); },
    key: (index: number) => [...values.keys()][index] ?? null,
    get length() { return values.size; },
  };
}
const repo = (id: number): Repository => ({ id, name: `site-${id}`, full_name: `lex/site-${id}`, private: false, default_branch: "main", owner: { login: "lex", type: "User" } });
const A = repo(1), B = repo(2), C = repo(3);

type Options = { user?: { login: string }; dismissed?: boolean; recover?: boolean; onboarding?: "install" | "create" };
function fixture(listed: Repository[] = [], fetchList: (refresh: boolean) => Promise<Repository[]> = async () => listed, options: Options = {}) {
  const session = createWorkspaceSession(), local = store();
  const shown = { content: [] as (FakeElement | string)[], files: [] as (FakeElement | string)[] };
  const calls = { loading: 0, ready: 0, failed: 0, listed: 0, fetchList: 0, cleared: 0, opened: 0, remembered: 0, projects: [] as (Repository[] | undefined)[], hints: [] as ("install" | "create" | undefined)[] };
  const errors: unknown[] = [], announced: string[] = [], chosen: (WorkspaceLocation | undefined)[] = [], started: number[] = [], warmed: (WarmCopy | undefined)[] = [];
  const menu: { listed?: Repository[]; message?: string } = {};
  const content = { replaceChildren: (...nodes: (FakeElement | string)[]) => { shown.content = nodes; } };
  const files = { replaceChildren: (...nodes: (FakeElement | string)[]) => { shown.files = nodes; } };
  // The list code reads and writes only disabled and value: the fake stands in for the select.
  // eslint-disable-next-line no-restricted-syntax -- a partial DOM fake, see above
  const select = () => ({ disabled: false, value: "" }) as unknown as HTMLSelectElement;
  let repositories: Repository[] = [], fileGeneration = 0;
  const appStore = createAppStore(createDraftStore());
  const ports = {
    appStore, session, local,
    repositoryIndex: { clear: () => {} },
    mediaHistoryHome: { clear: () => {} },
    cleanSources: { clear: () => { calls.cleared++; } },
    workspaceBoot: { abandonGuess: () => {} },
    setup: { waitingForRepositories: true },
    setupEntry: { dismissed: () => options.dismissed ?? true, open: async () => { calls.opened++; }, active: () => false },
    setupController: { start: (id: number) => { started.push(id); } },
    boot: {
      loading: () => { calls.loading++; }, ready: () => { calls.ready++; }, failed: () => { calls.failed++; }, listed: () => { calls.listed++; },
      fetchList: (refresh = false) => { calls.fetchList++; return fetchList(refresh); },
      readList: async (refresh = false) => { calls.fetchList++; return { repositories: await fetchList(refresh), onboarding: options.onboarding }; },
      adoptOnboarding: (hint?: "install" | "create") => { calls.hints.push(hint); },
      refreshPending: () => false, takeRefresh: () => false, recover: async () => options.recover ?? false,
    },
    user: "user" in options ? options.user : { login: "lex" },
    get repositories() { return repositories; }, set repositories(value) { repositories = value; },
    get fileGeneration() { return fileGeneration; }, set fileGeneration(value) { fileGeneration = value; },
    content, files, refreshButton: { disabled: false },
    branchSelect: select(), repositorySelect: select(),
    repositoryMenu: { setRepository: () => {}, setRepositories: (repositories: Repository[], message?: string) => { menu.listed = repositories; menu.message = message; } },
    siteActions: undefined,
    nextLoad: () => { session.next(undefined); return session.begin(); },
    closeWorkspace: () => { session.next(undefined); },
    stopProjectMemory: () => {},
    chooseRepository: async (resume?: WorkspaceLocation, warm?: WarmCopy) => { chosen.push(resume); warmed.push(warm); },
    storage: () => local,
    options: () => {},
    status: () => {},
    clearError: () => {},
    errorMessage: (error: unknown) => { errors.push(error); },
    announce: (text: string) => { announced.push(text); },
    setCurrentPage: () => {},
    removeFinishStarter: () => {},
    showProjects: (list?: Repository[]) => { calls.projects.push(list); },
    knownRepositories: () => undefined,
    rememberRepositories: () => { calls.remembered++; },
  } satisfies RepositoryListPorts & Record<string, unknown>;
  return { ports, list: createRepositoryList(ports), shown, calls, errors, announced, chosen, started, warmed, menu };
}

test("sign-out of the last account forgets the signed-in mark and the boot memory", async () => {
  const { ports, list, calls } = fixture();
  rememberSignedIn(ports.local);
  writeBootMemory(ports.local, { login: "lex", repoId: 1, fullName: "lex/site-1", branch: "main", commit: "a".repeat(40), files: [] });
  answer = () => new Response(null, { status: 204 });
  ports.local.setItem("native-site-editor:projects:v1:lex", "private picture");
  ports.local.setItem("native-site-editor:projects:v1:other", "other private picture");
  assigned.length = 0;
  await list.disconnect();
  assert.equal(signedInBefore(ports.local), false);
  assert.equal(readBootMemory(ports.local, 1), undefined);
  assert.equal(ports.local.getItem("native-site-editor:projects:v1:lex"), null);
  assert.equal(ports.local.getItem("native-site-editor:projects:v1:other"), null);
  assert.equal(calls.cleared, 1);
  assert.deepEqual(assigned, ["/"]);
});

test("sign-out with another account left forgets only the boot memory", async () => {
  const { ports, list } = fixture();
  rememberSignedIn(ports.local);
  writeBootMemory(ports.local, { login: "lex", repoId: 1, fullName: "lex/site-1", branch: "main", commit: "a".repeat(40), files: [] });
  answer = () => new Response(null, { status: 200 });
  ports.local.setItem("native-site-editor:projects:v1:lex", "private picture");
  ports.local.setItem("native-site-editor:projects:v1:other", "other private picture");
  assigned.length = 0;
  await list.disconnect();
  assert.equal(signedInBefore(ports.local), true);
  assert.equal(readBootMemory(ports.local, 1), undefined);
  assert.equal(ports.local.getItem("native-site-editor:projects:v1:lex"), null);
  assert.equal(ports.local.getItem("native-site-editor:projects:v1:other"), "other private picture");
  assert.deepEqual(assigned, ["/"]);
});

test("a refused sign-out shows its error and stays on the page", async () => {
  const { list, errors } = fixture();
  answer = () => new Response(null, { status: 500 });
  assigned.length = 0;
  await list.disconnect();
  assert.equal((errors[0] as Error).message, "Could not disconnect. Try again.");
  assert.deepEqual(assigned, []);
});

test("sign-out preserves unpersisted editor memory until navigation can be accepted", async () => {
  const f = fixture();
  let unpersistedText = "An edit not yet in browser storage";
  f.ports.closeWorkspace = () => { unpersistedText = ""; };
  answer = () => new Response(null, { status: 204 });
  await f.list.disconnect();
  assert.equal(unpersistedText, "An edit not yet in browser storage");
});

test("a refreshed list that still holds the open repository announces the change and keeps it selected", async () => {
  const { ports, list, announced, calls } = fixture([], async () => [A, C]);
  ports.repositories = [A, B];
  ports.appStore.repository.value = A;
  await list.refreshRepositoryList();
  assert.deepEqual(announced, ["1 repository added, 1 removed."]);
  assert.equal(ports.repositorySelect.value, String(A.id));
  assert.deepEqual(ports.repositories, [A, C]);
  assert.equal(calls.loading, 0);
});

test("a refreshed list without the open repository lists the repositories again from it", async () => {
  const { ports, list, calls } = fixture([], async () => [C]);
  ports.repositories = [A, B];
  ports.appStore.repository.value = A;
  replaced.length = 0;
  await list.refreshRepositoryList();
  assert.deepEqual(replaced, ["/"]);
  assert.equal(calls.loading, 1);
  // The new list is the one loaded: no second read.
  assert.equal(calls.fetchList, 1);
  assert.deepEqual(ports.repositories, [C]);
});

test("a listing superseded by a later load writes nothing", async () => {
  const points = await forEachAwait(
    (race: AwaitRace) => {
      const run = fixture([], race.port("fetchList", async () => [A, B]));
      return { ...run, done: run.list.loadRepositories() };
    },
    (run) => { run.ports.nextLoad(); },
    (run) => {
      assert.deepEqual(run.ports.repositories, []);
      assert.equal(run.calls.ready, 0);
      assert.equal((run.shown.content[0] as FakeElement).textContent, "Finding your selected repositories…");
    },
  );
  assert.equal(points, 1);
});

test("switching account goes to the editor's home", async () => {
  const { list, errors } = fixture();
  answer = () => new Response(null, { status: 200 });
  fetched.length = 0;
  assigned.length = 0;
  await list.switchAccount("other");
  assert.deepEqual(fetched, ["/api/accounts/switch"]);
  assert.deepEqual(assigned, ["/"]);
  assert.deepEqual(errors, []);
});

test("a refused account switch shows the server's reason and stays on the page", async () => {
  const { list, errors } = fixture();
  answer = () => new Response(JSON.stringify({ error: "nope" }), { status: 403 });
  assigned.length = 0;
  await list.switchAccount("other");
  assert.equal((errors[0] as Error).message, "nope");
  assert.deepEqual(assigned, []);
});

test("a switch to an account whose sign-in ended links to GitHub", async () => {
  const { list, errors } = fixture();
  answer = () => new Response(JSON.stringify({ error: "That account's sign-in ended. Add it again." }), { status: 404 });
  await list.switchAccount("other");
  const { message, way } = errors[0] as Error & { way?: { label: string; to: unknown } };
  assert.deepEqual([message, way], ["That account's sign-in ended. Add it again.", { label: "Reconnect GitHub", to: "/auth/login?add=1" }]);
});

test("the listing leaves the account's remembered repository closed until clicked", async () => {
  const resume = { repoId: B.id, branch: "dev", path: "about.html" };
  pageStorage.setItem("astro-site-editor:workspace:v1:lex", JSON.stringify(resume));
  try {
    const { ports, list, chosen, shown } = fixture([A, B]);
    await list.loadRepositories();
    assert.deepEqual(chosen, []);
    assert.equal(ports.repositorySelect.value, "");
    // The file selection counter is the host's, written through its setter.
    assert.equal(ports.fileGeneration, 1);
    assert.deepEqual(shown.files, []);
  } finally {
    pageStorage.removeItem("astro-site-editor:workspace:v1:lex");
  }
});

test("a listing before the session has a user offers the choice of a project", async () => {
  pageStorage.setItem("astro-site-editor:workspace:v1:lex", JSON.stringify({ repoId: B.id, branch: "main" }));
  try {
    const { list, chosen, calls, errors } = fixture([A, B], undefined, { user: undefined });
    await list.loadRepositories();
    assert.deepEqual(chosen, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(calls.projects, [undefined, [A, B]]);
  } finally {
    pageStorage.removeItem("astro-site-editor:workspace:v1:lex");
  }
});

test("no repositories, with setup dismissed, shows the project overview", async () => {
  const { list, calls } = fixture([], undefined, { dismissed: true });
  await list.loadRepositories();
  assert.deepEqual(calls.projects, [undefined, []]);
  assert.equal(calls.opened, 0);
});

test("no repositories for a new user waits for an explicit Add project", async () => {
  const { list, calls } = fixture([], undefined, { dismissed: false });
  await list.loadRepositories();
  assert.equal(calls.opened, 0);
  assert.deepEqual(calls.projects, [undefined, []]);
});

test("a failed listing says so and offers Reload", async () => {
  const failure = new Error("GitHub is down");
  const { ports, list, calls, shown, errors } = fixture([], async () => { throw failure; });
  await list.loadRepositories();
  assert.equal(calls.failed, 1);
  assert.equal((shown.content[0] as FakeElement).textContent, "Repositories could not be loaded. Use Reload to try again.");
  assert.deepEqual(errors, [failure]);
  assert.deepEqual(ports.repositories, []);
});

test("a listing that fails after a later load has begun writes nothing", async () => {
  const points = await forEachAwait(
    (race: AwaitRace) => {
      const run = fixture([], race.port("fetchList", async (): Promise<Repository[]> => { throw new Error("GitHub is down"); }));
      return { ...run, done: run.list.loadRepositories() };
    },
    (run) => { run.ports.nextLoad(); },
    (run) => {
      assert.equal(run.calls.failed, 0);
      assert.deepEqual(run.errors, []);
      assert.equal((run.shown.content[0] as FakeElement).textContent, "Finding your selected repositories…");
    },
  );
  assert.equal(points, 1);
});

for (const [name, hash, message] of [
  ["an invalid workspace link", "#repo=nope", "This workspace link is invalid. Choose a repository to continue."],
  ["a link to a repository this account cannot see", `#repo=${C.id}&branch=main`, "The linked repository is not available to this GitHub account. Check repository access or choose another project."],
] as const) {
  test(`${name} says so and leaves the choice open`, async () => {
    page.hash = hash;
    try {
      const { ports, list, chosen, errors } = fixture([A, B]);
      await list.loadRepositories();
      assert.equal((errors[0] as Error).message, message);
      assert.equal(ports.repositorySelect.disabled, false);
      assert.deepEqual(chosen, []);
    } finally {
      page.hash = "";
    }
  });
}

const wizardWith = (id: number) => JSON.stringify({ step: "open", at: Date.now(), repo: { id, name: `site-${id}`, fullName: `lex/site-${id}` } });

test("a wizard interrupted after making a listed site keeps its checklist", async () => {
  pageStorage.setItem(WIZARD_KEY, wizardWith(B.id));
  try {
    const { list, started } = fixture([A, B]);
    await list.loadRepositories();
    assert.deepEqual(started, [B.id]);
  } finally {
    pageStorage.removeItem(WIZARD_KEY);
  }
});

test("a wizard's site that is not listed is forgotten when the wizard is not open", async () => {
  pageStorage.setItem(WIZARD_KEY, wizardWith(C.id));
  const { list, started } = fixture([A, B]);
  await list.loadRepositories();
  assert.deepEqual(started, []);
  assert.equal(readWizard(pageStorage), undefined);
});

test("a refresh whose read fails shows the error and keeps the list", async () => {
  const failure = new Error("GitHub is down");
  const { ports, list, calls, errors } = fixture([], async () => { throw failure; });
  ports.repositories = [A, B];
  await list.refreshRepositoryList();
  assert.deepEqual(errors, [failure]);
  assert.equal(calls.loading, 0);
  assert.deepEqual(ports.repositories, [A, B]);
});

test("a refresh the boot recovers from goes no further", async () => {
  const { ports, list, calls, announced } = fixture([], async () => [A, C], { recover: true });
  ports.repositories = [A, B];
  await list.refreshRepositoryList();
  assert.equal(calls.listed, 0);
  assert.deepEqual(announced, []);
  assert.deepEqual(ports.repositories, [A, B]);
});

test("an unchanged refresh only marks the list as loaded", async () => {
  const { ports, list, calls, announced } = fixture([], async () => [A, B]);
  ports.repositories = [A, B];
  ports.appStore.repository.value = A;
  await list.refreshRepositoryList();
  assert.equal(calls.listed, 1);
  assert.deepEqual(announced, []);
  assert.equal(calls.remembered, 0);
  assert.equal(calls.loading, 0);
});

test("a refresh with no repository open lists again without touching the address", async () => {
  const { ports, list, calls } = fixture([], async () => [A, C]);
  ports.repositories = [A, B];
  replaced.length = 0;
  await list.refreshRepositoryList();
  assert.deepEqual(replaced, []);
  assert.equal(calls.loading, 1);
  assert.equal(calls.fetchList, 1);
  assert.deepEqual(ports.repositories, [A, C]);
});

// A repeat visit's kept copy (TOOLS-242, src/warm-copy.ts): the site opens before the listing, which follows.
const keptCopy = (kept: Repository = A): WarmCopy => ({ login: "lex", source: "https://editor.test/", repo: kept, branch: "main",
  snapshot: { commit: "c".repeat(40), branch: "main", entries: [], tree: [] }, files: [] });
function deferredList() {
  let answer!: (value: Listed | undefined) => void, reject!: (error: unknown) => void;
  const promise = new Promise<Listed | undefined>((yes, no) => { answer = yes; reject = no; });
  // A listing as the session's read answers it: its repositories and onboarding hint.
  const resolve = (repositories: Repository[] | undefined, onboarding?: "install" | "create") => answer(repositories && { repositories, onboarding });
  return { promise, resolve, reject };
}
const settle = () => new Promise<void>((done) => setImmediate(done));

test("a kept copy opens its site before the listing answers; a listing that still has it is installed", async () => {
  page.hash = "#repo=1&branch=main";
  try {
    const f = fixture([A, B]), copy = keptCopy(), listing = deferredList();
    await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy, listing: listing.promise } });
    assert.deepEqual(f.warmed, [copy]);
    assert.deepEqual(f.chosen, [{ repoId: 1, branch: "main", path: undefined }]);
    assert.deepEqual(f.ports.repositories, [A], "its repository alone until the listing comes");
    assert.equal(f.calls.ready, 0);
    listing.resolve([A, B]);
    await settle();
    assert.deepEqual(f.ports.repositories, [A, B]);
    assert.deepEqual(f.menu.listed, [A, B]);
    assert.equal(f.calls.ready, 1);
    assert.equal(f.calls.remembered, 1);
    assert.equal(f.calls.fetchList, 0);
  } finally { page.hash = ""; }
});

test("a kept copy's listing that never came from the session is read; one that fails says so, the site staying open", async () => {
  const f = fixture([], async () => { throw new Error("GitHub is down"); }), listing = deferredList();
  await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
  listing.resolve(undefined);
  await settle();
  assert.equal(f.calls.fetchList, 1);
  assert.equal(f.calls.failed, 0, "the boot stays loading: opening the menu lists the repositories without reopening the site");
  assert.equal(f.menu.message, "Repositories could not be loaded. Use Reload to try again.");
  assert.equal((f.errors[0] as Error).message, "GitHub is down");
  assert.equal(f.chosen.length, 1, "the kept site is not opened again or closed");
});

test("a listing without the kept repository, or with it renamed, opens the plain way", async () => {
  for (const listed of [[B], [{ ...A, full_name: "lex/renamed", name: "renamed" }], [{ ...A, default_branch: "trunk" }]]) {
    const f = fixture(listed), listing = deferredList();
    await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
    // The kept site is open (the fake chooseRepository opens nothing itself).
    f.ports.appStore.repository.value = A;
    listing.resolve(listed);
    await settle();
    assert.equal(f.calls.loading, 2, `${JSON.stringify(listed)}: the plain listing runs`);
    assert.deepEqual(f.ports.repositories, listed);
    assert.equal(f.warmed.length, 1, "a root visit returns to the overview without reopening the kept site");
  }
});

test("a kept copy's listing landing after a newer listing began installs nothing", async () => {
  const f = fixture([C]), listing = deferredList();
  await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
  await f.list.loadRepositories([C]);
  listing.resolve([A, B]);
  await settle();
  assert.deepEqual(f.ports.repositories, [C]);
  assert.equal(f.calls.ready, 1, "only the newer listing's");
});

test("a kept copy of a wizard's site keeps its checklist once the listing has it", async () => {
  pageStorage.setItem(WIZARD_KEY, wizardWith(A.id));
  try {
    const f = fixture([A]), listing = deferredList();
    await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
    listing.resolve([A]);
    await settle();
    assert.deepEqual(f.started, [A.id]);
  } finally {
    pageStorage.removeItem(WIZARD_KEY);
  }
});

test("a kept copy's listing: a newer listing begun at any of its waits leaves only its own writes", async () => {
  const replays = await forEachAwait(
    (race) => {
      const f = fixture([C]);
      const listing = race.port("listing", async (): Promise<Listed> => ({ repositories: [A, B] }))();
      const done = f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing } }).then(() => listing).then(settle);
      return { f, done };
    },
    async ({ f }) => { await f.list.loadRepositories([C]); },
    ({ f }) => {
      assert.deepEqual(f.ports.repositories, [C]);
      assert.deepEqual(f.menu.listed, [C]);
    },
  );
  assert.ok(replays >= 1);
});

test("a kept copy's listing landing after Refresh installed a newer list writes nothing", async () => {
  const f = fixture([A, B]), listing = deferredList();
  await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
  // The kept site is open (the fake chooseRepository opens nothing itself).
  f.ports.appStore.repository.value = A;
  await f.list.refreshRepositoryList();
  assert.equal(f.calls.loading, 1, "Refresh kept the open site and installed its list");
  assert.deepEqual(f.ports.repositories, [A, B]);
  listing.resolve([A]);
  await settle();
  assert.deepEqual(f.ports.repositories, [A, B], "the older reply does not remove B");
});

test("a list the menu installed before the kept copy's listing lands is checked too: without the kept repository, the plain way opens", async () => {
  for (const settleListing of ["answers", "fails"] as const) {
    const f = fixture([B]), listing = deferredList();
    await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
    f.ports.appStore.repository.value = A;
    // The menu's own read (src/controllers/boot-controller.ts ensureList, through the host's applyList).
    f.ports.repositories = [B];
    if (settleListing === "answers") listing.resolve([B]); else listing.reject(new Error("GitHub is down"));
    await settle();
    assert.equal(f.calls.loading, 2, `${settleListing}: the plain listing runs`);
    assert.deepEqual(f.ports.repositories, [B]);
  }
});

test("a kept copy's listing adopts its onboarding hint only while it is the latest listing", async () => {
  const f = fixture([C]), listing = deferredList();
  await f.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: listing.promise } });
  await f.list.loadRepositories([C]);
  listing.resolve([A], "install");
  await settle();
  assert.deepEqual(f.calls.hints, [], "the superseded listing's hint is not adopted");
  const g = fixture([A]), current = deferredList();
  await g.list.loadRepositories(undefined, { onStarted: () => {}, warm: { copy: keptCopy(), listing: current.promise } });
  current.resolve([A], "create");
  await settle();
  assert.deepEqual(g.calls.hints, ["create"]);
});

test("sign-out goes on to the editor's home though the kept copy's storage never answers", async () => {
  const saved = Object.getOwnPropertyDescriptor(globalThis, "indexedDB");
  const stalled = { open: () => ({}) as IDBOpenDBRequest };
  Object.defineProperty(globalThis, "indexedDB", { configurable: true, value: stalled });
  try {
    const { list } = fixture();
    answer = () => new Response(null, { status: 200 });
    assigned.length = 0;
    await list.disconnect();
    assert.deepEqual(assigned, ["/"]);
  } finally {
    if (saved) Object.defineProperty(globalThis, "indexedDB", saved);
    else Reflect.deleteProperty(globalThis, "indexedDB");
  }
});
