import { after, test } from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { signal } from "@preact/signals-core";
import { forEachAwait } from "./support/await-race.ts";
import type { SourceFile } from "../src/components/source-editor.ts";
import type { NativePreviewHandlers, NativePreviewSelection } from "../src/components/native-preview.ts";
import { draftKey, type DraftScope } from "../src/drafts.ts";
import type { NativeSite } from "../shared/native-project.ts";
import type { GuardedEdits } from "../src/guarded-edit.ts";
import type { WorkspaceMountPorts } from "../src/workspace-mount.ts";
import type { WorkspaceScope } from "../src/workspace-session.ts";
import type { Directory, Repository, SessionInfo, Snapshot } from "../shared/types.ts";

// Just enough DOM for the workspace's markup, its controls and a folder's summary.
class FakeElement {
  children: FakeElement[] = [];
  listeners = new Map<string, (() => unknown)[]>();
  className = ""; textContent = ""; innerHTML = ""; id = ""; type = ""; value = "";
  disabled = false; open = false; dataset: Record<string, string> = {};
  constructor(readonly tag = "div") {}
  setAttribute() {}
  append(...children: FakeElement[]) { this.children.push(...children); }
  replaceChildren(...children: FakeElement[]) { this.children = [...children]; }
  addEventListener(type: string, listener: () => unknown) { this.listeners.set(type, [...this.listeners.get(type) ?? [], listener]); }
  removeEventListener() {}
  remove() {}
  dispatch(type: string) { for (const listener of this.listeners.get(type) ?? []) void listener(); }
  focus() { focused = this; }
  matches() { return this.open; }
  querySelector(selector: string): FakeElement | null {
    return this.children.find((child) => `.${child.className}` === selector) ?? this.children.map((child) => child.querySelector(selector)).find(Boolean) ?? null;
  }
  text(): string { return [this.textContent, ...this.children.map((child) => child.text())].join(" "); }
}
let focused: FakeElement | undefined;
const fakeGlobals = globalThis as Record<string, unknown>;
const saved = ["document", "matchMedia", "window", "requestAnimationFrame", "location", "localStorage"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const);
Object.defineProperty(globalThis, "location", { configurable: true, value: { hash: "#repo=501&branch=main" } });
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: { getItem: () => null, setItem: () => {} } });
fakeGlobals.document = { createElement: (tag: string) => new FakeElement(tag), getElementById: () => null };
fakeGlobals.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
const windowListeners = new Map<string, (() => void)[]>();
// The code panes wait a frame after the first paint; the tests never run it.
fakeGlobals.requestAnimationFrame = () => 0;
fakeGlobals.window = { addEventListener: (type: string, listener: () => void) => windowListeners.set(type, [...windowListeners.get(type) ?? [], listener]) };
after(() => {
  for (const [name, descriptor] of saved) {
    if (descriptor) Object.defineProperty(globalThis, name, descriptor);
    else delete fakeGlobals[name];
  }
});

// The workspace's components, stubbed: each records what it was given and hands back a fake.
interface Made { kind: string; options: unknown; calls: string[]; args: Map<string, unknown[]>; value: object }
const made: Made[] = [];
function make(kind: string) {
  return (...args: unknown[]) => {
    const record: Made = { kind, options: args.at(-1), calls: [], args: new Map(), value: {} };
    record.value = new Proxy({ root: new FakeElement(), element: new FakeElement() }, {
      get: (target, name) => name in target ? target[name as keyof typeof target]
        : name === "then" ? undefined : (...rest: unknown[]) => { record.calls.push(String(name)); record.args.set(String(name), rest); },
    });
    made.push(record);
    return record.value;
  };
}
const last = (kind: string) => made.filter((record) => record.kind === kind).at(-1)!;
fakeGlobals.workspaceMountStubs = {
  preview: make("preview"), structure: make("structure"), rail: make("rail"), dropdown: make("dropdown"), menu: make("menu"),
  overview: make("overview"),
  siteActions: make("siteActions"), sidebar: make("sidebar"), rowMenu: make("rowMenu"), resize: make("resize"),
  // Set: the code editor (Monaco) chunk fails to load.
  codeEditorFails: false,
  // What the refusal note said.
  refused: [],
  refusedNear: [],
};
const stubGlobals = fakeGlobals.workspaceMountStubs as { codeEditorFails: boolean; refused: string[]; refusedNear: unknown[] };
const stub = (name: string, kind: string) => `export const ${name} = (...args) => globalThis.workspaceMountStubs.${kind}(...args);`;
const stubs: Record<string, string> = {
  "components/project-overview.ts": stub("createProjectOverview", "overview"),
  "components/native-preview.ts": stub("createNativePreview", "preview"),
  "components/page-structure.ts": stub("createPageStructure", "structure"),
  "components/block-rail.ts": stub("mountBlockRail", "rail"),
  "components/dropdown.ts": stub("mountDropdown", "dropdown"),
  "components/repository-menu.ts": stub("createRepositoryMenu", "menu"),
  "components/site-actions.ts": stub("mountSiteActions", "siteActions"),
  "components/sidebar-resize.ts": stub("mountSidebarResize", "sidebar"),
  "components/row-menu.ts": stub("createRowMenu", "rowMenu"),
  // The code pane as a person left it open: its code loads as before.
  "components/code-resize.ts": `export const mountCodeResize = (...args) => Object.assign(globalThis.workspaceMountStubs.resize(...args), { collapsed: () => false });\n${stub("mountCodeWidthResize", "resize")}`,
  "components/code-editor.ts": "export const monacoView = 'Monaco view';",
  "components/refusal-note.ts": "export const dismissRefusalNote = () => {}; export const refuse = (text, near) => { globalThis.workspaceMountStubs.refused.push(text); globalThis.workspaceMountStubs.refusedNear.push(near); };",
};
registerHooks({
  // A failing load is its own URL, so the next import of the chunk can succeed.
  resolve: (specifier, context, next) => {
    const resolved = next(specifier, context);
    return stubGlobals.codeEditorFails && resolved.url.endsWith("/src/components/code-editor.ts") ? { ...resolved, url: `${resolved.url}?fail` } : resolved;
  },
  load: (url, context, next) => {
    if (url.endsWith("/code-editor.ts?fail")) return { format: "module", source: "throw new Error('The code editor chunk failed.');", shortCircuit: true };
    const source = Object.entries(stubs).find(([tail]) => url.endsWith(`/src/${tail}`))?.[1];
    if (source) return { format: "module", source, shortCircuit: true };
    return /\.css$|\?raw$/.test(url) ? { format: "module", source: "export default '';", shortCircuit: true } : next(url, context);
  },
});
const { createWorkspaceMount } = await import("../src/workspace-mount.ts");

// The one place a stand-in skips fields: DOM elements, records the workspace only reads or hands on
// (a repository, a snapshot, a folder, the site, the cards, the drag and insert modules), and the
// component tools, of which the workspace calls a handful of members. Controllers it calls are typed with `satisfies`.
// eslint-disable-next-line no-restricted-syntax -- these stand-ins carry only the fields the workspace reads.
const fake = <T>(value: object) => value as unknown as T;
const scope: DraftScope = { account: "lex", repoId: 7, repo: "lex/site", branch: "main" };
// Only the fields the workspace reads.
const repository = fake<Repository>({ id: 7, name: "site", full_name: "lex/site" });
const snapshot = fake<Snapshot>({ branch: "main", commit: "0123456789abcdef" });

function setup() {
  made.length = 0;
  windowListeners.clear();
  const calls: string[] = [];
  // Records the call by name, with its plain (string or number) arguments.
  const say = (name: string) => (...args: unknown[]) => {
    const plain = args.filter((arg) => typeof arg === "string" || typeof arg === "number");
    calls.push([name, ...plain].join(" "));
  };
  const sayAsync = (name: string) => async (...args: unknown[]) => { say(name)(...args); };
  const elements = new Map<string, FakeElement>();
  const byId = (id: string) => { let found = elements.get(id); if (!found) { found = new FakeElement(); found.id = id; elements.set(id, found); } return found; };
  const app = new FakeElement();
  const info: SessionInfo = { configured: true, user: { login: "lex", avatar_url: "" }, installUrl: null };
  const state = {
    info,
    repositories: [repository], fileGeneration: 0, nativePreviewBehind: false, engaged: true, native: false,
    scope: scope as DraftScope | undefined, shown: undefined as WorkspaceScope | undefined,
    nativePreview: undefined as WorkspaceMountPorts["nativePreview"], pageStructure: undefined as WorkspaceMountPorts["pageStructure"],
    componentTools: undefined as WorkspaceMountPorts["componentTools"],
    site: undefined as NativeSite | undefined, holds: true, template: undefined as { template: string; tag: string } | undefined, sources: {} as Record<string, string>, mountedPaths: new Set<string>(), sectionTags: new Set<string>(), typingLanded: true,
    startSite: undefined as ((panel: HTMLElement) => void) | undefined,
    mountListener: undefined as WorkspaceMountPorts["nativeMountListener"],
    painted: [] as (() => void)[],
    // How many component tools loads fail next, and a wait each load holds before it lands.
    toolsFail: 0, toolsWait: undefined as Promise<void> | undefined,
  };
  type Editor = WorkspaceMountPorts["editorModule"];
  let unmountedText: Parameters<Editor["onUnmountedText"]>[0] | undefined;
  let viewLoader: Parameters<Editor["setViewLoader"]>[0] | undefined;
  let mounted: { content: unknown; file: unknown } | undefined;
  const proof = { isCurrent: () => true };
  const begin = () => ({ load: 1, scope: undefined, holds: () => true, changed: () => undefined });
  const appStore = { openFile: signal<string | undefined>(undefined), branch: signal<string | undefined>(undefined), repository: signal<Repository | undefined>(undefined), snapshot: signal<Snapshot | undefined>(undefined), selection: signal<NativePreviewSelection | undefined>(undefined), reset: say("appStore.reset") };
  const ports = {
    app: fake<HTMLElement>(app),
    element: <T extends HTMLElement>(id: string) => fake<T>(byId(id)),
    appStore: fake<WorkspaceMountPorts["appStore"]>(appStore),
    editorModule: {
      onUnmountedText: (hook) => { unmountedText = hook; return () => {}; },
      setViewLoader: (load) => { viewLoader = load; },
      mountSourceEditor: (host: HTMLElement, file: SourceFile) => {
        mounted = { content: host, file };
        const body = new FakeElement();
        body.className = "code-editor__body";
        host.replaceChildren(fake<HTMLElement>(body));
        return () => { calls.push("editor disposed"); };
      },
      captureHistoryHost: () => proof,
      recordHistoryAction: (path: string) => { say("recordHistoryAction")(path); return true; },
      isMounted: (path: string) => state.mountedPaths.has(path),
      captureFileModelState: () => proof,
      closeActiveEditGroup: say("closeActiveEditGroup"),
      clearDrafts: say("clearDrafts"),
    } satisfies Editor,
    // The shared host modules (src/host-modules.ts), one fake each.
    notices: {
      errorMessage: (error: unknown) => { calls.push(`error ${error instanceof Error ? error.message : String(error)}`); },
      announce: say("announce"),
    } satisfies WorkspaceMountPorts["notices"],
    session: {
      begin, draftScope: () => state.scope, shownScope: () => state.shown,
      nextLoad: () => { calls.push("nextLoad"); return begin(); },
    } satisfies WorkspaceMountPorts["session"],
    view: {
      setCurrentPage: say("setCurrentPage"),
      get fileGeneration() { return state.fileGeneration; }, set fileGeneration(value) { state.fileGeneration = value; },
    } satisfies WorkspaceMountPorts["view"],
    preview: {
      nativeModeActive: () => state.native, updateNativePreviewSources: say("updateNativePreviewSources"), nativeRouteForPath: () => undefined,
      get nativePreviewBehind() { return state.nativePreviewBehind; },
    } satisfies WorkspaceMountPorts["preview"],
    textIndex: { noteNativePainted: say("noteNativePainted") } satisfies WorkspaceMountPorts["textIndex"],
    runtime: { get site() { return state.site; }, get engaged() { return state.engaged; }, source: (path: string) => state.sources[path] } satisfies WorkspaceMountPorts["runtime"],
    finishedWork: { open: say("finishedWork.open"), shown: say("finishedWork.shown") } satisfies WorkspaceMountPorts["finishedWork"],
    mediaHistoryHome: { adopt: say("mediaHistoryHome.adopt"), clear: say("mediaHistoryHome.clear") } satisfies WorkspaceMountPorts["mediaHistoryHome"],
    parkedSteps: { adopt: say("parkedSteps.adopt"), clear: say("parkedSteps.clear") } satisfies WorkspaceMountPorts["parkedSteps"],
    // A stamp from the repository holds while `state.holds` does.
    guardedEdits: {
      stamp: (key?: string) => ({ holds: () => key !== "repository" || state.holds, changed: () => undefined }),
      peek: fake<GuardedEdits["peek"]>({ source: (path: string) => state.sources[path] }),
    } satisfies WorkspaceMountPorts["guardedEdits"],
    media: {
      mediaController: { disposeGallery: say("disposeGallery"), mediaEnded: say("mediaEnded"), chooseImage: sayAsync("chooseImage") },
    } satisfies WorkspaceMountPorts["media"],
    linkedStyles: { updateBodyStyles: say("updateBodyStyles"), clearSources: say("linkedStyles.clearSources") } satisfies WorkspaceMountPorts["linkedStyles"],
    versions: { view: undefined, history: { destroy: say("history.destroy") } } satisfies WorkspaceMountPorts["versions"],
    pagesAndFiles: {
      pageActions: undefined, mountExplorer: say("mountExplorer"), loadPagesActions: async () => {},
      filesTreeController: { refresh: say("filesTree.refresh") },
    },
    setup: {
      openCreatedSite: () => false,
      setupController: { dispose: say("setupController.dispose") } satisfies WorkspaceMountPorts["setup"]["setupController"],
      setupEntry: { remove: say("setupEntry.remove"), open: async () => {} },
      startSitePanel: () => new Promise<HTMLElement>((resolve) => { state.startSite = resolve; }),
    },
    repositoryIndex: { clear: say("repositoryIndex.clear") },
    cleanSources: { clear: say("cleanSources.clear") },
    get info() { return state.info; },
    get repositories() { return state.repositories; }, set repositories(value) { state.repositories = value; },
    get nativePreview() { return state.nativePreview; }, set nativePreview(value) { state.nativePreview = value; },
    get pageStructure() { return state.pageStructure; }, set pageStructure(value) { state.pageStructure = value; },
    get componentTools() { return state.componentTools; }, set componentTools(value) { state.componentTools = value; },
    get nativeMountListener() { return state.mountListener; },
    get boot() { return { ensureList: async () => {}, reset: say("boot.reset") } satisfies WorkspaceMountPorts["boot"]; },
    get agentController() { return { ensure: async () => { calls.push("agent.ensure"); }, dismiss: async () => {}, answer: async () => {}, destroy: say("agent.destroy") } satisfies WorkspaceMountPorts["agentController"]; },
    get workspaceBoot() { return { dropGuess: say("dropGuess") }; },
    account: {
      reload: async () => { calls.push("refreshRepositoryList"); },
      switchTo: async (login: string) => { calls.push(`switchAccount ${login}`); },
      signOut: async () => { calls.push("disconnect"); },
      choose: async () => { calls.push("chooseRepository"); },
      load: async () => { calls.push(`loadSnapshot ${appStore.branch.value}`); },
    },
    // The component tools' wait after the first paint, run when a test lets it.
    afterPaint: (callback: () => void) => {
      state.painted.push(callback);
      return () => { state.painted = state.painted.filter((each) => each !== callback); calls.push("toolsWait.cancel"); };
    },
    site: {
      deactivate: say("deactivateNative"),
      assets: async () => {},
      shown: async () => {},
      routeSources: () => ({}),
      styles: async () => {},
      files: async () => undefined,
    },
    pageBuilder: {
      paletteController: { shortcut: say("shortcut"), mount: say("palette.mount"), dispose: say("palette.dispose") },
      previewSelection: { handlers: () => ({ onSelect: () => {}, onSelectionRect: () => {}, onTextSelection: () => {}, onItemGrids: () => {} }) },
      pageStructureController: {
        nativeFormatActions: {}, applyNativeTextEdit: sayAsync("applyNativeTextEdit"), textEdits: async () => {}, nativeElementMoveAction: undefined,
        removeRow: () => false, isNativeSectionTag: (tag: string) => state.sectionTags.has(tag),
        moveBlock: (_at, _step, options) => { calls.push(`moveBlock ${options.stale}`); return "stayed" as const; },
        renderEditBar: (selection: NativePreviewSelection) => { calls.push(`renderEditBar ${selection.path}`); },
      },
      cards: fake<WorkspaceMountPorts["pageBuilder"]["cards"]>({}),
      nativeSectionChoices: () => [],
      nativeElementAddPoint: () => undefined,
      nativeAddPoints: new WeakMap(),
      insertNativeComponent: async () => {},
      dragPageBlock: () => undefined,
      structureDrop: () => undefined,
      loadBlockDrag: async () => fake<Awaited<ReturnType<WorkspaceMountPorts["pageBuilder"]["loadBlockDrag"]>>>({}),
      loadBlockInsert: async () => fake<Awaited<ReturnType<WorkspaceMountPorts["pageBuilder"]["loadBlockInsert"]>>>({}),
      blockInsertPorts: { target: () => undefined, refuse: say("refuse") },
      finishRailTyping: async () => state.typingLanded,
      elementMenuItems: () => [{ label: "Remove", run: say("remove") }],
      nativeComponentFieldsRevision: () => "",
      nativeMoveItems: () => () => false,
      mountComponentTools: async () => {
        calls.push("mountComponentTools");
        if (state.toolsFail) { state.toolsFail--; throw new Error("The component tools did not load."); }
        await state.toolsWait;
        return fake<NonNullable<WorkspaceMountPorts["componentTools"]>>({
        destroy: say("componentTools.destroy"), refresh: say("componentTools.refresh"),
        mode: { now: () => state.template, opened: () => false, sync: say("mode.sync") },
        instanceSelection: (selection: NativePreviewSelection) => selection,
        newComponent: async (tag: string) => { calls.push(`newComponent ${tag}`); return true; },
      }); },
      nativePageMeta: () => undefined,
      writeNativePageMeta: async () => undefined,
      openNativePageSettings: async () => {},
      openNativeNavigation: async () => {},
      openNativeSiteSettings: async () => { calls.push("siteSettings"); },
    } satisfies WorkspaceMountPorts["pageBuilder"],
  } satisfies WorkspaceMountPorts;
  const workspace = createWorkspaceMount(ports);
  return { workspace, ports, state, calls, appStore, byId, proof, unmounted: () => unmountedText, viewLoader: () => viewLoader, mounted: () => mounted };
}
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise<void>((resolve) => setImmediate(resolve)); };
// The preview reports its first structure, and the wait after the paint ends: the component tools load.
async function paint(state: ReturnType<typeof setup>["state"]) {
  (last("preview").options as { onStructure(structure: unknown): void }).onStructure({ path: "index.html", paintedSource: "A", items: [] });
  for (const run of state.painted.splice(0)) run();
  await flush();
}
const directory = fake<Directory>({ entries: [{}, {}] });

test("mountWorkspace hands the preview, Page Structure and the component tools to the host through its setters", async () => {
  const { workspace, state, calls, byId, appStore } = setup();
  workspace.mountWorkspace();
  assert.equal(state.nativePreview, last("preview").value);
  assert.equal(state.pageStructure, last("structure").value);
  // The component tools load only after the first paint; then Page Structure and the edit bar draw with them.
  assert.equal(state.componentTools, undefined);
  assert.ok(!calls.includes("mountComponentTools"));
  state.sources["index.html"] = "A";
  appStore.selection.value = fake<NativePreviewSelection>({ path: "index.html", paintedSource: "A" });
  await paint(state);
  assert.ok(state.componentTools);
  assert.ok(last("structure").calls.includes("refresh"));
  assert.ok(calls.includes("renderEditBar index.html"));
  // A second paint loads nothing more.
  await paint(state);
  assert.equal(calls.filter((call) => call === "mountComponentTools").length, 1);
  assert.equal(workspace.content, byId("content"));
  assert.equal(workspace.files, byId("files"));
  assert.equal(workspace.repositorySelect, byId("repository"));
  assert.equal(workspace.explorerDropdown, last("dropdown").value);
  assert.equal(workspace.repositoryMenu, last("menu").value);
  assert.equal(workspace.siteActions, last("siteActions").value);
  assert.equal(workspace.sidebarResize, last("sidebar").value);
  assert.deepEqual(calls.filter((call) => /mountExplorer|mountComponentTools|palette.mount/.test(call)), ["mountExplorer", "palette.mount", "mountComponentTools"]);
  // A remount leaves nothing of the first behind.
  const first = last("preview"), tools = state.componentTools;
  workspace.mountWorkspace();
  assert.ok(first.calls.includes("destroy"));
  // The first row menu is closed and gone, and a blur closes the one shown now.
  const menus = made.filter((record) => record.kind === "rowMenu");
  assert.deepEqual(menus[0].calls, ["close"]);
  for (const listener of windowListeners.get("blur") ?? []) listener();
  assert.deepEqual(menus.at(-1)!.calls, ["close"]);
  assert.equal(state.componentTools, undefined);
  assert.ok(calls.includes("componentTools.destroy"));
  // A wait after a paint of the preview replaced loads nothing; the new preview loads its own.
  (last("preview").options as { onStructure(structure: unknown): void }).onStructure({ path: "index.html", paintedSource: "A", items: [] });
  workspace.mountWorkspace();
  for (const run of state.painted.splice(0)) run();
  await flush();
  assert.equal(state.componentTools, undefined);
  assert.equal(calls.filter((call) => call === "mountComponentTools").length, 1);
  await paint(state);
  assert.ok(state.componentTools && state.componentTools !== tools);
});

test("the preview's text edit hands back the write, so the page waits for it before it redraws the text typed in (am-23)", async () => {
  const { workspace, ports } = setup();
  let land!: () => void;
  const written = new Promise<void>((resolve) => { land = resolve; });
  ports.pageBuilder.pageStructureController.applyNativeTextEdit = () => written;
  workspace.mountWorkspace();
  const handlers = last("preview").options as NativePreviewHandlers;
  let settled = false;
  void Promise.resolve(handlers.onTextEdit?.({ path: "index.html", node: [0], before: "A", after: "AB", live: true })).then(() => { settled = true; });
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, false);
  land();
  await written;
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(settled, true);
});

test("a right-click before the component tools land loads them at once and opens the menu when they do, unless dismissed", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  const preview = last("preview").options as { onStructure(structure: unknown): void; onContextMenu(point: unknown, anchor: unknown, selection: unknown): void; onDismissContextMenu(): void };
  preview.onStructure({ path: "index.html", paintedSource: "A", items: [] });
  let land!: () => void;
  state.toolsWait = new Promise<void>((resolve) => { land = resolve; });
  preview.onContextMenu({ x: 1, y: 2 }, {}, { path: "index.html", node: [0] });
  // Asked for now, not after the wait.
  assert.ok(calls.includes("mountComponentTools"));
  assert.equal(state.painted.length, 1);
  assert.ok(!last("rowMenu").calls.includes("open"));
  land();
  await flush();
  const [, entries] = last("rowMenu").args.get("open") as [unknown, { label: string }[]];
  assert.deepEqual(entries.map((entry) => entry.label), ["Remove"]);
  // The wait after the paint finds them there and loads nothing more.
  for (const run of state.painted.splice(0)) run();
  await flush();
  assert.equal(calls.filter((call) => call === "mountComponentTools").length, 1);
  // A right-click dismissed before they land opens nothing.
  const second = setup();
  second.workspace.mountWorkspace();
  const options = last("preview").options as typeof preview;
  second.state.toolsWait = new Promise<void>((resolve) => { land = resolve; });
  options.onContextMenu({ x: 1, y: 2 }, {}, { path: "index.html", node: [0] });
  options.onDismissContextMenu();
  land();
  await flush();
  assert.ok(second.state.componentTools);
  assert.deepEqual(last("rowMenu").calls, ["close"]);
});

test("a component tools load that fails is reported once and not tried again for that preview; a remount tries again", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  state.toolsFail = 2;
  await paint(state);
  assert.deepEqual(calls.filter((call) => call.startsWith("error")), ["error The component tools did not load."]);
  assert.equal(state.componentTools, undefined);
  // Later structures (every edit repaints) and later asks load nothing more and report nothing more.
  await paint(state);
  await paint(state);
  assert.equal(await workspace.loadComponentTools(), undefined);
  const preview = last("preview").options as { onNewComponent(tag: string, point: unknown): Promise<boolean> };
  assert.equal(await preview.onNewComponent("x-new", {}), false);
  assert.equal(calls.filter((call) => call === "mountComponentTools").length, 1);
  assert.equal(calls.filter((call) => call.startsWith("error")).length, 1);
  // A remount (another branch, a reload of the list) tries again.
  workspace.mountWorkspace();
  state.toolsFail = 0;
  await paint(state);
  assert.ok(state.componentTools);
  assert.equal(calls.filter((call) => call.startsWith("error")).length, 1);
});

test("tools that land while an edit is on its way to the preview leave the edit bar for the preview's next selection", async () => {
  const { workspace, state, calls, appStore } = setup();
  workspace.mountWorkspace();
  // A Bold pressed: the source moved on, the selection is still the one painted from "A".
  state.sources["index.html"] = "B";
  appStore.selection.value = fake<NativePreviewSelection>({ path: "index.html", paintedSource: "A" });
  await paint(state);
  assert.ok(state.componentTools);
  assert.ok(!calls.some((call) => call.startsWith("renderEditBar")));
  assert.ok(last("structure").calls.includes("refresh"));
});

test("the Add panel's New component before the component tools land waits for them", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  let land!: () => void;
  state.toolsWait = new Promise<void>((resolve) => { land = resolve; });
  const preview = last("preview").options as { onNewComponent(tag: string, point: unknown): Promise<boolean> };
  const made = preview.onNewComponent("x-new", { parent: [0], index: 0 });
  assert.ok(calls.includes("mountComponentTools"));
  land();
  assert.equal(await made, true);
  assert.ok(calls.includes("newComponent x-new"));
});

test("component tools that land after the workspace closed are destroyed; a wait after it closed loads nothing", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  (last("preview").options as { onStructure(structure: unknown): void }).onStructure({ path: "index.html", paintedSource: "A", items: [] });
  workspace.closeWorkspace();
  for (const run of state.painted.splice(0)) run();
  await flush();
  assert.ok(!calls.includes("mountComponentTools"));
  assert.equal(state.componentTools, undefined);
  // Asked for (an agent's make_component) and closed while it loads.
  let land!: () => void;
  state.toolsWait = new Promise<void>((resolve) => { land = resolve; });
  workspace.mountWorkspace();
  const load = workspace.loadComponentTools();
  // A second ask waits for the same load.
  assert.equal(workspace.loadComponentTools(), load);
  workspace.closeWorkspace();
  land();
  assert.equal(await load, undefined);
  assert.equal(state.componentTools, undefined);
  assert.ok(calls.includes("componentTools.destroy"));
  // With no preview there is nothing to load.
  assert.equal(await workspace.loadComponentTools(), undefined);
});

test("closing the workspace cancels the wait after the paint, and destroys the tools that landed", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  await paint(state);
  assert.ok(state.componentTools);
  workspace.closeWorkspace();
  assert.ok(calls.includes("componentTools.destroy"));
  assert.equal(state.componentTools, undefined);
  // An agent's make_component after the close hears that there are no tools.
  assert.equal(await workspace.loadComponentTools(), undefined);
  // A wait armed and then closed (or replaced) is cancelled, not left to run.
  workspace.mountWorkspace();
  (last("preview").options as { onStructure(structure: unknown): void }).onStructure({ path: "index.html", paintedSource: "A", items: [] });
  assert.equal(state.painted.length, 1);
  workspace.closeWorkspace();
  assert.deepEqual(state.painted, []);
  workspace.mountWorkspace();
  (last("preview").options as { onStructure(structure: unknown): void }).onStructure({ path: "index.html", paintedSource: "A", items: [] });
  workspace.mountWorkspace();
  assert.deepEqual(state.painted, []);
  assert.equal(calls.filter((call) => call === "toolsWait.cancel").length, 2);
});

test("a remount at the component tools' await hands over nothing", async () => {
  const points = await forEachAwait((race) => {
    const run = setup();
    const tools = run.ports.pageBuilder.mountComponentTools;
    run.ports.pageBuilder.mountComponentTools = race.port("tools", () => tools());
    run.workspace.mountWorkspace();
    return { ...run, done: run.workspace.loadComponentTools() };
  }, (run) => { run.workspace.mountWorkspace(); }, async (run) => {
    assert.equal(await run.done, undefined);
    assert.equal(run.state.componentTools, undefined);
    assert.ok(run.calls.includes("componentTools.destroy"));
  });
  assert.equal(points, 1);
});

test("choosing a branch sets it before the snapshot loads, and hands over to the explorer", () => {
  const { workspace, calls, byId } = setup();
  workspace.mountWorkspace();
  const branch = byId("branch");
  branch.value = "dev";
  branch.dispatch("change");
  assert.ok(calls.includes("loadSnapshot dev"));
  assert.ok(last("menu").calls.includes("close"));
  assert.ok(last("dropdown").calls.includes("open"));
  assert.equal(focused, byId("explorer-toggle"));
  byId("repository").dispatch("change");
  assert.ok(calls.includes("chooseRepository"));
});

test("the repository menu's account and sign-out actions reach the ports read when they run", async () => {
  const { workspace, calls } = setup();
  workspace.mountWorkspace();
  const options = last("menu").options as { onSwitchAccount(login: string): void; onSignOut(): void; onReload(): void };
  options.onSwitchAccount("ana");
  options.onReload();
  options.onSignOut();
  await flush();
  assert.deepEqual(calls.filter((call) => /switchAccount|refreshRepositoryList|disconnect/.test(call)), ["switchAccount ana", "refreshRepositoryList", "disconnect"]);
});

test("a finished-elsewhere note, the repository menu opening and Site settings reach their ports", async () => {
  const { workspace, calls, byId } = setup();
  workspace.mountWorkspace();
  (last("menu").options as { onNote(note: unknown): void }).onNote({ repo: "lex/other" });
  assert.ok(calls.includes("finishedWork.open"));
  assert.ok(last("menu").calls.includes("close"));
  assert.ok(last("dropdown").calls.includes("open"));
  assert.equal(focused, byId("explorer-toggle"));
  // The menu's panel opening loads the agent connection; closing it does not.
  const panel = byId("repository-actions");
  panel.dispatch("toggle");
  panel.open = true;
  panel.dispatch("toggle");
  // Site settings is the project menu's row (mock-up 05 v2): it opens the settings.
  (last("menu").options as { onSiteSettings(): void }).onSiteSettings();
  await flush();
  assert.deepEqual(calls.filter((call) => /^(agent\.ensure|siteSettings)$/.test(call)), ["agent.ensure", "siteSettings"]);
});

test("closeWorkspace closes what is open and clears the host's state through its setters", () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  void workspace.openCodeEditor({ key: "k", path: "index.html", source: "" });
  workspace.activeFileContext = { path: "index.html", baseSha: null, language: "html", readOnly: false, original: "", content: "", selection: null, diagnostics: [] };
  const preview = last("preview"), dropdown = last("dropdown"), menu = last("menu"), sidebar = last("sidebar"), rail = last("rail"), actions = last("siteActions");
  calls.length = 0;
  workspace.closeWorkspace();
  assert.equal(calls[0], "dropGuess");
  for (const call of ["palette.dispose", "agent.destroy", "setupController.dispose", "setupEntry.remove", "history.destroy", "editor disposed",
    "deactivateNative", "linkedStyles.clearSources", "clearDrafts", "mediaHistoryHome.clear", "parkedSteps.clear", "nextLoad", "boot.reset",
    "appStore.reset", "repositoryIndex.clear", "cleanSources.clear"]) assert.ok(calls.includes(call), call);
  for (const record of [preview, dropdown, menu, sidebar, rail, actions]) assert.ok(record.calls.some((call) => call === "destroy" || call === "dispose"), record.kind);
  assert.equal(state.nativePreview, undefined);
  assert.deepEqual(state.repositories, []);
  assert.equal(state.fileGeneration, 1);
  assert.equal(workspace.activeFileContext, null);
  assert.equal(workspace.explorerDropdown, undefined);
  assert.equal(workspace.repositoryMenu, undefined);
  assert.equal(workspace.siteActions, undefined);
});

test("showDirectory shows a folder's summary in the content pane and moves fileGeneration through the host's setter", () => {
  const { workspace, state, calls, appStore, byId } = setup();
  workspace.mountWorkspace();
  appStore.repository.value = repository;
  appStore.snapshot.value = snapshot;
  workspace.showDirectory(directory, "docs/guides");
  assert.equal(state.fileGeneration, 1);
  assert.ok(calls.includes("setCurrentPage"));
  const text = byId("content").text();
  assert.doesNotMatch(text, /Native site|Explore this folder/);
  assert.match(text, /guides/);
  assert.match(text, /2 entries\. Pages, components and styles render live/);
  assert.match(text, /lex\/site/);
  assert.match(text, /0123456789ab/);
});

test("at the top of a repository with no site, Start your site shows unless another file opened meanwhile", async () => {
  const { workspace, state, appStore, byId } = setup();
  workspace.mountWorkspace();
  state.engaged = false;
  appStore.repository.value = repository;
  appStore.snapshot.value = snapshot;
  const panel = new FakeElement();
  workspace.showDirectory(directory);
  state.startSite!(fake<HTMLElement>(panel));
  await flush();
  assert.deepEqual(byId("content").children, [panel]);
  byId("content").replaceChildren();
  workspace.showDirectory(directory);
  state.fileGeneration++;
  state.startSite!(fake<HTMLElement>(panel));
  await flush();
  assert.deepEqual(byId("content").children, []);
});

test("openCodeEditor mounts the editor with a live share's journal, and closeEditor disposes it", async () => {
  const { workspace, state, calls, appStore, byId, proof, mounted } = setup();
  workspace.mountWorkspace();
  const listened: string[] = [];
  state.mountListener = (path, pane) => listened.push(`${path} ${pane}`);
  appStore.openFile.value = "index.html";
  const shareKey = draftKey(scope, "index.html");
  workspace.nativeHistoryShares.set(shareKey, [{ stamp: { load: 1, scope: undefined, holds: () => true, changed: () => undefined }, session: "shared" }]);
  await workspace.openCodeEditor({ key: "k", path: "index.html", source: "<p>", scope });
  assert.equal(mounted()?.content, byId("content"));
  assert.equal((mounted()?.file as { historyScope?: string }).historyScope, "shared");
  assert.deepEqual(workspace.primaryHistoryScope, { key: shareKey, session: "shared", proof });
  assert.deepEqual(listened, ["index.html false"]);
  assert.ok(calls.includes("mediaHistoryHome.adopt") && calls.includes("parkedSteps.adopt index.html"));
  workspace.closeEditor();
  assert.ok(calls.includes("editor disposed"));
  assert.equal(workspace.primaryHistoryScope, undefined);
});

test("openCodeEditor mounts nothing without a signed-in account", async () => {
  const { workspace, state, mounted } = setup();
  state.info = { ...state.info, user: null };
  await workspace.openCodeEditor({ key: "k", path: "index.html", source: "" });
  assert.equal(mounted(), undefined);
});

test("a file's journal is a live share's, else a live alias's, else its own", () => {
  const { workspace } = setup();
  const key = draftKey(scope, "about.html");
  const stamp = (holds: boolean) => ({ load: 1, scope: undefined, holds: () => holds, changed: () => undefined });
  assert.equal(workspace.nativeHistorySession(scope, "about.html"), key);
  workspace.nativeHistoryAliases.set(key, { stamp: stamp(true), session: "alias" });
  assert.equal(workspace.nativeHistorySession(scope, "about.html"), "alias");
  workspace.nativeHistoryShares.set(key, [{ stamp: stamp(false), session: "gone" }]);
  assert.equal(workspace.nativeHistorySession(scope, "about.html"), "alias");
  workspace.nativeHistoryShares.set(key, [{ stamp: stamp(true), session: "share" }]);
  assert.equal(workspace.nativeHistorySession(scope, "about.html"), "share");
});

test("Undo of a file no pane shows refreshes the tree, the preview and the component tools read when it runs", async () => {
  const { state, calls, unmounted, viewLoader } = setup();
  state.native = true;
  state.componentTools = fake<WorkspaceMountPorts["componentTools"]>({ refresh: () => calls.push("componentTools.refresh") });
  unmounted()!({ scope: { ...scope, branch: "dev" }, path: "index.html" });
  assert.deepEqual(calls, []);
  unmounted()!({ scope, path: "index.html" });
  assert.deepEqual(calls, ["filesTree.refresh", "updateNativePreviewSources", "componentTools.refresh"]);
  assert.equal(await viewLoader()!(), "Monaco view");
});

test("setupScope is the checklist's account, repository and branch shown when it is read", () => {
  const { workspace, state } = setup();
  assert.equal(workspace.setupScope(), "");
  state.shown = { kind: "github", account: "lex", repoId: 7, repo: "lex/site", branch: "main" };
  assert.notEqual(workspace.setupScope(), "");
});

test("Refresh reloads the snapshot and hands over to the explorer", async () => {
  const { workspace, calls, byId } = setup();
  workspace.mountWorkspace();
  byId("refresh").dispatch("click");
  await flush();
  assert.ok(calls.includes("loadSnapshot undefined"));
  assert.ok(last("menu").calls.includes("close"));
  assert.ok(last("dropdown").calls.includes("open"));
  assert.equal(focused, byId("explorer-toggle"));
});

test("an Add rail pick while the page's typing has not landed is refused as still updating", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  state.typingLanded = false;
  (last("rail").options as { onPick(kind: string): void }).onPick("text");
  await flush();
  assert.ok(calls.includes("refuse The page is still updating. Try again in a moment."));
});

test("openCodeEditor shows nothing of a source that changed while its editor opened", async () => {
  const { workspace, byId, mounted } = setup();
  workspace.mountWorkspace();
  await workspace.openCodeEditor({ key: "k", path: "index.html", source: "" }, () => false);
  assert.equal(mounted(), undefined);
  assert.match(byId("content").text(), /The source changed while its editor opened\. Select it again\./);
});

test("a code editor that fails to load offers Retry for the editor open now, and says nothing for one replaced or closed", async (t) => {
  const { workspace, calls, byId } = setup();
  workspace.mountWorkspace();
  stubGlobals.codeEditorFails = true;
  t.after(() => { stubGlobals.codeEditorFails = false; });
  void workspace.openCodeEditor({ key: "a", path: "a.html", source: "" });
  void workspace.openCodeEditor({ key: "b", path: "b.html", source: "" });
  await flush();
  assert.deepEqual(calls.filter((call) => call.startsWith("error")), ["error The code editor chunk failed."]);
  assert.match(byId("content").text(), /The code editor could not load\..*Retry editor/);
  calls.length = 0;
  void workspace.openCodeEditor({ key: "c", path: "c.html", source: "" });
  workspace.closeEditor();
  await flush();
  assert.deepEqual(calls.filter((call) => call.startsWith("error")), []);
});

test("a Structure row keeps the bytes it was painted from: stale rows offer no actions, and a move says why it is stale", () => {
  const { workspace, state, calls, appStore } = setup();
  workspace.mountWorkspace();
  const item = { node: [0], tag: "section", className: "hero", children: [] };
  const preview = last("preview").options as { onStructure(structure: unknown): void };
  const structure = last("structure").options as {
    menuItems(path: string, item: unknown, opening?: { anchor: unknown; at?: { x: number; y: number } }): { label: string; run(opener?: unknown): void }[];
    onMove(path: string, item: unknown, direction: string): unknown;
  };
  state.sources["index.html"] = "A";
  preview.onStructure({ path: "index.html", paintedSource: "A", items: [item] });
  const opener = { name: "the row's ⋯ button" };
  const painted = structure.menuItems("index.html", item, { anchor: opener });
  assert.deepEqual(painted.map((entry) => entry.label), ["Remove"]);
  state.sources["index.html"] = "B";
  stubGlobals.refused.length = stubGlobals.refusedNear.length = 0;
  // Opened on stale bytes: no menu, and the reason is shown by the button it was opened from (or the pointer's place).
  assert.deepEqual(structure.menuItems("index.html", item, { anchor: opener, at: { x: 4, y: 5 } }), []);
  assert.deepEqual(stubGlobals.refused, ["The source changed. Wait for the preview before using this action."]);
  assert.deepEqual(stubGlobals.refusedNear, [{ anchor: opener, pointer: { x: 4, y: 5 } }]);
  // A menu already open when the source changed: pressing its item says it by the same button.
  stubGlobals.refused.length = stubGlobals.refusedNear.length = 0;
  painted[0].run(opener);
  assert.deepEqual(stubGlobals.refused, ["The source changed. Wait for the preview before using this action."]);
  assert.deepEqual(stubGlobals.refusedNear, [{ anchor: opener }]);
  // Painting the rows stays silent on stale source.
  stubGlobals.refused.length = 0;
  structure.menuItems("index.html", item);
  assert.deepEqual(stubGlobals.refused, []);
  // The page open and mounted: its row moves now, or waits for the preview.
  state.mountedPaths.add("index.html");
  appStore.openFile.value = "index.html";
  structure.onMove("index.html", item, "up");
  // Not open: the page opens first, a section or another element.
  appStore.openFile.value = "about.html";
  state.sectionTags.add("section");
  structure.onMove("index.html", item, "up");
  state.sectionTags.clear();
  structure.onMove("index.html", item, "up");
  assert.deepEqual(calls.filter((call) => call.startsWith("moveBlock")), [
    "moveBlock The source changed. Wait for the preview before moving this element.",
    "moveBlock The source changed while its editor opened. Select the section again before moving it.",
    "moveBlock The source changed while its editor opened. Select the element again before moving it.",
  ]);
});

test("a page shown by following a link redraws the preview when it fell behind, read when the page shows", () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  const preview = last("preview").options as { onRouteShown(route: string): void };
  state.site = fake<NativeSite>({ components: {} });
  preview.onRouteShown("/");
  assert.ok(!calls.includes("updateNativePreviewSources"));
  state.nativePreviewBehind = true;
  preview.onRouteShown("/");
  assert.ok(calls.includes("updateNativePreviewSources"));
});

test("a block dropped from the rail is refused while typing has not landed, or once Edit component mode was left", async () => {
  const { workspace, state, calls } = setup();
  workspace.mountWorkspace();
  await paint(state);
  const rail = last("rail").options as { drag(kind: string): Promise<unknown> };
  const target = { container: { path: [0], kind: "flow" }, index: 0 };
  const dropOf = () => (last("preview").args.get("blockDrag")![1] as { drop: (target: unknown, where: string, painted: string, pointer: { x: number; y: number }) => void }).drop;
  await rail.drag("text");
  state.typingLanded = false;
  dropOf()(target, "after", "A", { x: 1, y: 2 });
  await flush();
  assert.ok(calls.includes("refuse The page is still updating. Try again in a moment."));
  // Dragged in Edit component mode, dropped after it ended (the selection is no longer in the template).
  stubGlobals.refused.length = 0;
  state.template = { template: "components/card.html", tag: "x-card" };
  await rail.drag("text");
  dropOf()(target, "after", "A", { x: 1, y: 2 });
  assert.deepEqual(stubGlobals.refused, ["Edit component mode was left meanwhile: nothing was added."]);
});

test("a page URL change refuses once the repository changed while page actions loaded", async () => {
  const { workspace, state } = setup();
  workspace.mountWorkspace();
  const structure = last("structure").options as { applyUrl(path: string, value: string, keep: boolean): Promise<string | undefined> };
  state.holds = false;
  assert.equal(await structure.applyUrl("about.html", "/x", false), "The repository changed meanwhile. Try again.");
});
