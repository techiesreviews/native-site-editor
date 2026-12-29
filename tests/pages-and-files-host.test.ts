import { after, test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { createAppStore } from "../src/app-store.ts";
import { CleanSourceCache } from "../src/clean-source-cache.ts";
import { createDraftStore } from "../src/draft-store.ts";
import { draftStore, type DraftScope, type SavedDraft } from "../src/drafts.ts";
import { createNativeSiteRuntime } from "../src/native-site-runtime.ts";
import type { ExplorerHost, PagesAndFilesPorts } from "../src/pages-and-files-host.ts";
import { textBlobSha } from "../src/file-changes.ts";
import type { Notices, Repo, Session, View } from "../src/host-modules.ts";
import { newFilePath, newFolderPath, renamedPath } from "../src/native-create.ts";
import { MEDIA_RECORDS_PATH } from "../shared/media-records-path.ts";
import { NATIVE_CONFIG_PATH, NATIVE_HOME_PAGE } from "../shared/native-project.ts";
import { nativePageRoute } from "../shared/native-routes.ts";
import { parentProblem } from "../shared/site-rules.ts";
import { createWorkspaceSession, type SessionStamp } from "../src/workspace-session.ts";
import type { Snapshot } from "../shared/types.ts";
import type { FileRowTarget } from "../src/components/file-row-actions.ts";
import type { MenuItem } from "../src/components/row-menu.ts";

// The draft store and the components behind the host read these browser globals on first use.
const fakeGlobals = globalThis as Record<string, unknown>;
const saved = ["window", "document", "localStorage", "addEventListener", "BroadcastChannel", "requestAnimationFrame", "ResizeObserver", "explorerStubs"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
const values = new Map<string, string>();
fakeGlobals.window = { addEventListener: () => {} };
fakeGlobals.addEventListener = () => {};
// No other tabs: an open channel would keep the test process alive.
fakeGlobals.BroadcastChannel = undefined;
fakeGlobals.requestAnimationFrame = () => 0;
fakeGlobals.ResizeObserver = class { observe() {} disconnect() {} } satisfies new () => Pick<ResizeObserver, "observe" | "disconnect">;
// The explorer's panels by id: enough element for the host to mount its trees, dialogs and tabs into.
class FakeElement {
  isConnected = true; hidden = false; textContent = ""; title = ""; value = ""; tabIndex = 0; dataset: Record<string, string> = {};
  listeners = new Map<string, () => void>();
  addEventListener(type: string, listener: () => void) { this.listeners.set(type, listener); }
  append() {} prepend() {} replaceChildren() {} setAttribute() {} removeAttribute() {} focus() {}
  querySelector() { return new FakeElement(); }
  querySelectorAll() { return []; }
}
const elements = new Map<string, FakeElement>();
const elementById = (id: string) => elements.get(id) ?? elements.set(id, new FakeElement()).get(id)!;
fakeGlobals.document = { addEventListener: () => {}, visibilityState: "visible", getElementById: elementById };
fakeGlobals.localStorage = {
  getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); },
  removeItem: (key: string) => { values.delete(key); }, key: (index: number) => [...values.keys()][index] ?? null, get length() { return values.size; },
};
after(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else Reflect.deleteProperty(globalThis, name);
  }
});
// The explorer's components stand in as factories that keep what the host hands them (on `explorerStubs`).
interface ExplorerStubs { rowActions: { items(target: FileRowTarget): MenuItem[]; dropProblem(source: FileRowTarget, folder: string): string | undefined }[]; pagesTrees: number }
const stubs: ExplorerStubs = { rowActions: [], pagesTrees: 0 };
fakeGlobals.explorerStubs = stubs;
const stubModules: Record<string, string> = {
  "components/create-dialog.ts": "export const createCreateDialog = () => ({ root: {}, open() {}, returnFocusTo() {} });",
  "components/file-row-actions.ts": "export const createFileRowActions = (options) => { globalThis.explorerStubs.rowActions.push(options); return { attachRoot() {}, close() {}, rename() {} }; };",
  "components/confirm-dialog.ts": "export const createConfirmDialog = () => ({ root: {}, close() {}, ask: async () => true, choose: async () => undefined });",
  "components/page-picker.ts": "export const createPagePicker = () => ({ root: {} });",
  "components/pages-tree.ts": "export const createPagesTree = () => { globalThis.explorerStubs.pagesTrees++; return { root: {}, newButton: {}, reset() {}, busy: () => false, render() {}, agents() {}, filter() {}, revealFiles() {} }; };",
  "controllers/files-tree-controller.ts": "export const createFilesTreeController = () => ({ render() {}, shown() {}, refresh() {}, reset() {}, row() {}, openFolder() {}, listings: () => new Map() });",
};
registerHooks({
  load: (url, context, next) => {
    if (/\.css$|\?raw$/.test(url)) return { format: "module", source: "export default '';", shortCircuit: true };
    const stub = Object.entries(stubModules).find(([path]) => url.endsWith(`/src/${path}`));
    return stub ? { format: "module", source: stub[1], shortCircuit: true } : next(url, context);
  },
});
const { createPagesAndFilesHost } = await import("../src/pages-and-files-host.ts");
const { createExplorerActions } = await import("../src/pages-and-files-explorer.ts");

const SCOPE = { account: "o", repoId: 1, repo: "o/site", branch: "main" } satisfies DraftScope;
const SHA = "a".repeat(40);
const SNAPSHOT = { repo: "o/site", branch: "main", commit: SHA, entries: [{ path: "notes.txt", type: "blob", sha: SHA }] } as Snapshot;
const holds: SessionStamp = { load: 1, scope: undefined, holds: () => true, changed: () => undefined };
const deletion = (path: string, fields: Partial<SavedDraft> = {}): SavedDraft => ({ ...SCOPE, version: 1, path, baseSha: SHA, original: "kept", content: "kept", updatedAt: 0, deleted: true, ...fields });
// Drafts live in the one real store: each test takes its own out again, whatever it asserts.
const forget = (t: TestContext, ...paths: string[]) => t.after(() => { for (const path of paths) draftStore().remove(SCOPE, path); });
// The one place a stand-in takes an element's type.
// eslint-disable-next-line no-restricted-syntax -- the stand-ins implement only the members the host touches.
const asElement = <T extends HTMLElement>(fake: object) => fake as unknown as T;

// A host over fakes that record what it asked of them; `late` stands in for ports main.ts declares further down.
function setup() {
  const calls: string[] = [];
  let scope: DraftScope | undefined;
  let generation = 0;
  const late: { restoreFile?: View["restoreFile"]; loadSnapshot?: View["loadSnapshot"]; found?: Repo["entryAt"]; entryAt?: Repo["entryAt"] } = {};
  const status = asElement({ textContent: "" });
  const appStore = createAppStore(createDraftStore());
  const record = (name: string) => () => { calls.push(name); };
  // The real site runtime over the same drafts: no site, one file on the branch.
  const runtime = createNativeSiteRuntime({
    scope: () => scope, shown: () => undefined, drafts: draftStore, mounted: () => undefined, clean: new CleanSourceCache(() => "o"),
    textKey: () => undefined, route: () => undefined, openFile: () => undefined, pageStyles: () => [], find: async () => undefined,
    readTexts: async () => ({ texts: new Map(), unreadable: [] }), unreadable: () => {}, changed: () => {}, closed: () => {},
  });
  runtime.base.files = ["notes.txt"];
  // The shared host modules (src/host-modules.ts), one fake each.
  const notices = { status: () => {}, settleStatus: () => {}, clearError: () => {}, errorMessage: (error: unknown) => { calls.push(`error ${String(error)}`); },
    announce: (text: string) => { calls.push(`announce ${text}`); } } satisfies Notices;
  const workspaceSession = createWorkspaceSession();
  const session = { begin: () => workspaceSession.begin(), current: () => workspaceSession.current(), nextLoad: () => holds, currentLoad: () => 1, stampOf: () => holds,
    visits: () => 0, draftScope: () => scope, shownScope: () => undefined } satisfies Session;
  const repo = { api: async <T>() => ({}) as T, apiResponse: async () => ({ value: undefined as never, sessionTag: null }), readFile: async () => "", readFiles: async () => ({}),
    entryAt: (path: string) => late.entryAt?.(path), findEntry: async (path: string) => late.found?.(path) } satisfies Repo;
  const preview = { nativeRouteForPath: () => undefined, nativeRouteInfo: () => ({}), nativeTitles: () => ({}), nativeFallbackPage: () => undefined, nativeModeActive: () => false,
    nativeComponentTagForPath: () => undefined, updateNativePreviewSources: () => {}, updateNativePreview: () => {} } satisfies PagesAndFilesPorts["preview"];
  const panels = { explorerDropdown: undefined, files: asElement({ querySelectorAll: () => [] }), siteActions: undefined } satisfies PagesAndFilesPorts["panels"];
  const view = {
    get fileGeneration() { return generation; }, set fileGeneration(value) { generation = value; },
    setCurrentPage: record("setCurrentPage"), showDirectory: () => { calls.push("directory"); }, openNewDraft: async () => {}, openEntry: async () => {}, mountSource: async () => {},
    restoreFile: (...args) => late.restoreFile!(...args), loadSnapshot: (...args) => late.loadSnapshot!(...args),
    updateAgentContext: record("agent"), updateCurrentPageLabel: () => {},
  } satisfies View;
  const media = {
    mediaController: { requestGalleryRefresh: record("gallery"), disposeGallery: () => {}, ensureGallery: async () => {}, galleryVisible: () => false },
    readMediaText: async () => undefined, mediaOrigins: () => [], uploadFilesTo: async () => [], discardUpload: async (path: string) => { calls.push(`discardUpload ${path}`); },
  } satisfies PagesAndFilesPorts["media"];
  const pageBuilder = {
    cards: { cardOffer: () => undefined, cardsLinkingTo: () => undefined, createWithCard: () => undefined },
    nativeNavigationTarget: () => undefined, writeNativePageMeta: async () => undefined, refreshNativeRoutes: () => {}, openNativePageSettings: async () => {}, openNativeNavigation: async () => {},
  } satisfies PagesAndFilesPorts["pageBuilder"];
  const textIndex = { ensureNativeTextIndex: async () => undefined, startNativeTextIndex: () => {}, flushPendingNativePageTitles: () => {}, clearPendingTitles: () => {} } satisfies PagesAndFilesPorts["textIndex"];
  const ports = {
    app: asElement({}), pageStructure: undefined,
    appStore, runtime, notices, session, repo, preview, panels, view, media, pageBuilder, textIndex,
    editorModule: { isMounted: () => false, refreshDrafts: record("refreshDrafts"), forgetDraftModel: () => {}, dropDraft: () => false, clearHistory: () => {} },
    // Nothing here writes: a plan is refused, the reads find nothing.
    guardedEdits: { stamp: () => holds, run: async () => ({ ok: false, reason: "refused", message: "No writes here." }),
      peek: { source: () => undefined, exists: () => false, template: () => undefined, site: () => undefined } },
    linkedStyles: { secondaryPath: () => undefined, unlink: () => {}, openComponentLinkedStyle: async () => {}, openDefaultLinkedStyle: async () => {} },
    versions: { history: { refresh: record("history") } }, previewSelection: { recordIntent: () => {} },
    repositoryIndex: { seed: () => {} }, finishedWork: { add: () => {} },
    element: <T extends HTMLElement>(id: string) => (id === "status" ? status : asElement<T>(elementById(id))) as T,
    lazyModule: <T>(load: () => Promise<T>) => load, loadConfirmDialog: () => import("../src/components/confirm-dialog.ts"),
    forgetDraftedAssets: () => {}, loadNativeComponentStyles: async () => {},
  } satisfies PagesAndFilesPorts;
  const host = createPagesAndFilesHost(ports);
  return { host, ports, calls, appStore, runtime, late, status, generation: () => generation, open: (next: DraftScope | undefined) => { scope = next; } };
}

test("the tree state and what is at a path follow the draft scope at call time", (t) => {
  const f = setup();
  forget(t, "notes.txt");
  draftStore().save(deletion("notes.txt"));
  assert.equal(f.host.pathNow("notes.txt"), "file");
  f.open(SCOPE);
  assert.equal(f.host.treeState().changes.get("notes.txt")?.kind, "D");
  assert.equal(f.host.pathNow("notes.txt"), "deleted");
});

test("Restore brings a deletion back, refreshes once and says so", (t) => {
  const f = setup();
  forget(t, "notes.txt");
  f.open(SCOPE);
  draftStore().save(deletion("notes.txt"));
  f.host.undoFileChanges({ restore: ["notes.txt"] });
  assert.equal(draftStore().get(SCOPE, "notes.txt"), undefined);
  assert.equal(f.host.pathNow("notes.txt"), "file");
  assert.deepEqual(f.calls, ["refreshDrafts", "history", "agent", "gallery", "announce Restored notes.txt."]);
});

test("after a file goes, the page opens through a port the host reads when it runs", async () => {
  const f = setup();
  f.open(SCOPE);
  f.appStore.snapshot.value = SNAPSHOT;
  await f.host.openAfter(undefined);
  assert.deepEqual(f.calls, ["directory"]);
  const opened: string[] = [];
  f.late.restoreFile = async (path) => { opened.push(path); };
  await f.host.openAfter("notes.txt");
  assert.deepEqual(opened, ["notes.txt"]);
});

test("Restore of the open file takes the next file generation through the host's setter and leaves the page", async (t) => {
  const f = setup();
  forget(t, "notes.txt");
  f.open(SCOPE);
  f.late.restoreFile = async () => {};
  f.appStore.openFile.value = "notes.txt";
  draftStore().save(deletion("notes.txt"));
  f.host.undoFileChanges({ restore: ["notes.txt"] });
  assert.equal(f.generation(), 1);
  assert.equal(f.calls[0], "setCurrentPage");
});

test("after a save and reload the first redraw still has the hero even when only the draft held its text", async (t) => {
  const f = setup();
  const path = "components/section-hero/section-hero.html", text = '<section><slot name="title"></slot></section>';
  const sha = await textBlobSha(text);
  forget(t, path);
  f.open(SCOPE);
  f.appStore.snapshot.value = { ...SNAPSHOT, tree: [] };
  f.runtime.engaged = true;
  f.runtime.site = { routes: { "/": "index.html" }, components: { "section-hero": path } };
  f.runtime.base.files = ["index.html", path];
  f.runtime.base.sources.set("index.html", '<section-hero><h1 slot="title">Hero</h1></section-hero>');
  f.late.entryAt = f.late.found = file => ({ path: file, type: "blob", mode: "100644", sha });
  draftStore().save({ ...SCOPE, version: 1, path, baseSha: null, original: "", content: text, updatedAt: 0 });
  assert.equal(f.runtime.sources()[path], text);
  assert.equal(f.runtime.base.sources.has(path), false);
  const drawn: string[] = [];
  f.ports.preview.updateNativePreviewSources = () => { drawn.push(f.runtime.sources()[path]); };
  await f.host.savePublish.checkDeleted(holds);
  assert.equal(draftStore().get(SCOPE, path), undefined);
  assert.deepEqual(drawn, [text]);
  assert.equal(f.runtime.source(path), text);
});

test("dropping a saved settings draft keeps the site address and its subfolder", async (t) => {
  const f = setup();
  const content = '{"site":{"url":"https://example.github.io/site"}}';
  const sha = await textBlobSha(content);
  forget(t, NATIVE_CONFIG_PATH);
  f.open(SCOPE);
  f.appStore.snapshot.value = { ...SNAPSHOT, tree: [] };
  f.runtime.engaged = true;
  f.late.entryAt = f.late.found = path => ({ path, type: "blob", mode: "100644", sha });
  draftStore().save({ ...SCOPE, version: 1, path: NATIVE_CONFIG_PATH, baseSha: null, original: "", content, updatedAt: 0 });
  assert.equal(f.runtime.prefix(), "/site");
  await f.host.savePublish.checkDeleted(holds);
  assert.equal(draftStore().get(SCOPE, NATIVE_CONFIG_PATH), undefined);
  assert.equal(f.runtime.prefix(), "/site");
});

test("a draft dropped as GitHub's version leaves its text to the open site, for a site file still at that blob", async (t) => {
  const text = "<h1>Hero</h1>", sha = await textBlobSha(text);
  const paths = ["kept.html", "moved-on.html", MEDIA_RECORDS_PATH, "notes.md"];
  const drop = async (engaged: boolean) => {
    const f = setup();
    f.open(SCOPE);
    f.appStore.snapshot.value = { ...SNAPSHOT, tree: [] };
    f.runtime.engaged = engaged;
    f.late.found = (path) => ({ path, type: "blob", mode: "100644", sha });
    // The branch moved on for one of them while the drafts were compared.
    f.late.entryAt = (path) => ({ path, type: "blob", mode: "100644", sha: path === "moved-on.html" ? SHA : sha });
    for (const path of paths) draftStore().save({ ...SCOPE, version: 1, path, baseSha: null, original: "", content: text, updatedAt: 0 });
    await f.host.savePublish.checkDeleted(holds);
    assert.deepEqual(draftStore().list(SCOPE), []);
    return new Map(f.runtime.base.sources);
  };
  forget(t, ...paths);
  assert.deepEqual(await drop(true), new Map([["kept.html", text], [MEDIA_RECORDS_PATH, text]]));
  assert.deepEqual(await drop(false), new Map(), "no site open");
});

test("a home page drafted in a site-less repository opens the project again, and the wait it gives clears after", async (t) => {
  const f = setup();
  forget(t, NATIVE_HOME_PAGE);
  f.open(SCOPE);
  f.appStore.snapshot.value = SNAPSHOT;
  let finish!: () => void;
  const loads: (string | undefined)[] = [];
  f.late.loadSnapshot = async (resume) => { loads.push(resume); await new Promise<void>((resolve) => { finish = resolve; }); };
  draftStore().save({ ...SCOPE, version: 1, path: NATIVE_HOME_PAGE, baseSha: null, original: "", content: "<h1>Home</h1>", updatedAt: 0 });
  assert.equal(f.runtime.engaged, false);
  f.host.afterFileChanges();
  const waiting = f.host.nativeResyncDone;
  assert.ok(waiting instanceof Promise);
  await Promise.resolve();
  assert.deepEqual(loads, [undefined]);
  finish();
  await waiting;
  assert.equal(f.host.nativeResyncDone, undefined);
});

test("Create refuses a name the branch has and makes a folder as its .gitkeep, a draft with no base blob", async (t) => {
  const f = setup();
  forget(t, "docs/.gitkeep");
  f.open(SCOPE);
  f.appStore.snapshot.value = SNAPSHOT;
  const explorer = createExplorerActions(f.ports, {
    createDialog: undefined, fileActions: undefined, fileOps: undefined, filesTreeController: f.host.filesTreeController, treeState: f.host.treeState,
    undoFileChanges: f.host.undoFileChanges, savePublish: f.host.savePublish, branchPathProblem: f.host.branchPathProblem, resyncNativeSite: () => false,
    parentOf: (path) => path.slice(0, Math.max(0, path.lastIndexOf("/"))), nativePageRoute, parentProblem, newFilePath, newFolderPath, renamedPath,
  } satisfies ExplorerHost);
  assert.deepEqual(explorer.planCreation({ kind: "file", folder: "", name: "notes.txt" }), { ok: false, error: "notes.txt already exists." });
  assert.equal(await explorer.createFromRequest({ kind: "folder", folder: "", name: "docs" }), undefined);
  const kept = draftStore().get(SCOPE, "docs/.gitkeep");
  assert.equal(kept?.baseSha, null);
  assert.equal(kept?.content, "");
  assert.equal(f.status.textContent, "Created the folder docs.");
});

test("Pages actions are read from the host after they load; a copy taken before stays empty", async () => {
  const f = setup();
  f.open(SCOPE);
  const { pageActions } = f.host;
  assert.equal(f.host.pageActions, undefined);
  await f.host.loadPagesActions();
  assert.ok(f.host.pageActions);
  assert.equal(pageActions, undefined);
});

test("a change's Restore, Move back and Discard of an upload each take their own way back", async (t) => {
  const f = setup();
  forget(t, "notes.txt", "old.txt", "new.txt");
  f.open(SCOPE);
  f.late.restoreFile = async () => {};
  draftStore().save(deletion("notes.txt"));
  draftStore().save(deletion("old.txt", { movedTo: "new.txt" }));
  draftStore().save({ ...SCOPE, version: 1, path: "new.txt", baseSha: null, original: "kept", content: "kept", updatedAt: 0, movedFrom: "old.txt", sourceSha: SHA });
  const changes = f.host.treeState().changes;
  assert.equal(changes.get("notes.txt")?.kind, "D");
  assert.equal(changes.get("new.txt")?.kind, "R");
  await f.host.discardFileChange(changes.get("notes.txt")!);
  await f.host.discardFileChange(changes.get("new.txt")!);
  const upload = { ...SCOPE, version: 1 as const, path: "photo.png", baseSha: null, original: "", content: "", updatedAt: 0, upload: { size: 3, type: "image/png" } };
  await f.host.discardFileChange({ kind: "A", path: "photo.png", drafts: [upload] });
  const said = f.calls.filter((call) => call.startsWith("announce ") || call.startsWith("discardUpload "));
  assert.deepEqual(said, ["announce Restored notes.txt.", "announce Moved new.txt back to old.txt.", "discardUpload photo.png"]);
  assert.equal(draftStore().get(SCOPE, "new.txt"), undefined);
  assert.equal(draftStore().get(SCOPE, "old.txt")?.deleted, undefined);
});

// Lets the host's fire-and-forget actions settle.
const settle = async () => { for (let i = 0; i < 10; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };

test("the explorer's row actions read the host's own state: a gone file's Restore goes through the loaded file operations", async (t) => {
  const f = setup();
  forget(t, "notes.txt");
  f.open(SCOPE);
  f.appStore.snapshot.value = SNAPSHOT;
  draftStore().save(deletion("notes.txt"));
  await f.host.ensureExplorer();
  assert.ok(f.host.fileOps);
  const actions = stubs.rowActions.at(-1)!;
  // The host's parentOf, through ExplorerHost.
  assert.equal(actions.dropProblem({ path: "docs/a.txt", name: "a.txt", folder: false }, "docs"), "It is already there.");
  const [restore] = actions.items({ path: "notes.txt", name: "notes.txt", folder: false, gone: true });
  assert.equal(restore.label, "Restore");
  restore.run();
  await settle();
  assert.equal(draftStore().get(SCOPE, "notes.txt"), undefined);
  assert.ok(f.calls.includes("announce Restored notes.txt."));
});

test("mounting the workspace again resets the explorer, and the next open builds it afresh", async () => {
  const f = setup();
  f.open(SCOPE);
  f.appStore.snapshot.value = SNAPSHOT;
  await f.host.ensureExplorer();
  const built = stubs.rowActions.length, trees = stubs.pagesTrees;
  assert.ok(f.host.pagesTree);
  await f.host.ensureExplorer();
  assert.equal(stubs.rowActions.length, built);
  f.host.mountExplorer();
  assert.equal(f.host.pagesTree, undefined);
  await f.host.ensureExplorer();
  assert.equal(stubs.rowActions.length, built + 1);
  assert.equal(stubs.pagesTrees, trees + 1);
  assert.ok(f.host.pagesTree);
});
