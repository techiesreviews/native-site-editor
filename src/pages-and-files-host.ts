// Pages & files: the Files and Pages trees and the explorer's tabs, the Pages
// controller's wiring and Create, the Files row actions and operations,
// resync after file changes, Undo of file changes and the save/publish
// wiring. The host (src/main.ts) keeps the session, the site runtime, the
// editor and the preview, and hands them in as live ports.

import type { Directory, Snapshot, TreeEntry } from "../shared/types";
import { MEDIA_RECORDS_PATH } from "../shared/media-records-path";
import { NATIVE_CONFIG_PATH, NATIVE_HOME_PAGE, NATIVE_REDIRECTS_PATH, nativePageMovedUrl, nativeSiteSettings } from "../shared/native-project";
import { nativePageRoute } from "../shared/native-routes";
import { isNewDraft, newDraftPaths } from "../shared/site-overlay";
import { newFilePath, newFolderPath, renamedPath } from "./native-create";
import { fileInTheWay, parentProblem } from "../shared/site-rules";
import type { AppStore } from "./app-store";
import type { createCreateDialog } from "./components/create-dialog";
import type { createConfirmDialog } from "./components/confirm-dialog";
import type { mountDropdown } from "./components/dropdown";
import type { createFileRowActions } from "./components/file-row-actions";
import type { createPagePicker } from "./components/page-picker";
import type { createPagesTree } from "./components/pages-tree";
import type { AgentMark, createAgentPresence } from "./agent-presence";
import { refuse } from "./components/refusal-note";
import type { mountSiteActions } from "./components/site-actions";
import type * as sourceEditor from "./components/source-editor";
import type { createLazyFileOperationsController } from "./controllers/file-operation-checks";
import type { createFilesTreeController } from "./controllers/files-tree-controller";
import type { createLinkedStylesController } from "./controllers/linked-styles-controller";
import type { createMediaController } from "./controllers/media-controller";
import type { createPagesController } from "./controllers/pages-controller";
import { createPagesState, explorerTabNames, NATIVE_HOME_UNREAD, type ExplorerTab, type PagesPorts, pageOnBranchHere } from "./controllers/pages-state";
import type { PreviewSelectionController } from "./controllers/preview-selection-controller";
import { createSavePublishController } from "./controllers/save-publish-controller";
import { AccountChanged } from "./account-writes";
import { NoticeError } from "./github-reads";
import { draftKey, draftStore, type DraftScope, type SavedDraft } from "./drafts";
import { duplicateFile, listChanges, restoreFile as restoreDraftFile, type FileChange } from "./file-changes";
import { showChanges, type createFinishedElsewhere } from "./finished-elsewhere";
import type { GuardedEdits, Reads } from "./guarded-edit";
import { setIcon } from "./icons";
import type { createNativeSiteRuntime } from "./native-site-runtime";
import type { Cards } from "./page-builder/cards";
import type { RepositoryIndex } from "./repository-loading";
import { button, node } from "./ui/dom";
import { iconButton } from "./ui/icon-button/icon-button";
import { isNativeTextFile } from "./site-text-index";
import { sweepUploads, uploadBytes } from "./uploads";
import type { Notices, Preview, Repo, Session, TextIndex, View } from "./host-modules";
import { holdsDraftScope } from "./workspace-session";

type FilePorts = Parameters<typeof createLazyFileOperationsController>[0];

/** The host's own state the lazily loaded explorer actions read (src/pages-and-files-explorer.ts). */
export interface ExplorerHost {
  readonly createDialog: ReturnType<typeof createCreateDialog> | undefined;
  readonly fileActions: ReturnType<typeof createFileRowActions> | undefined;
  readonly fileOps: ReturnType<typeof createLazyFileOperationsController> | undefined;
  filesTreeController: { row(path: string): HTMLElement | undefined; openFolder(path: string): void; render(): void; reveal(paths: string[]): unknown };
  treeState(): TreeState;
  undoFileChanges(what: { restore?: string[]; moveBack?: string[] }): void;
  savePublish: Pick<ReturnType<typeof createSavePublishController>, "discardFile">;
  branchPathProblem(path: string): Promise<string | undefined>;
  resyncNativeSite(): boolean;
  /** Boot-chunk helpers (this module, src/native-create.ts, shared/native-routes.ts, shared/site-rules.ts): imported by a lazy chunk, they split into extra boot requests. */
  parentOf(path: string): string;
  nativePageRoute: typeof nativePageRoute;
  parentProblem: typeof parentProblem;
  newFilePath: typeof newFilePath;
  newFolderPath: typeof newFolderPath;
  renamedPath: typeof renamedPath;
}

export interface PagesAndFilesPorts {
  // The shared host modules (src/host-modules.ts), read at call time.
  notices: Pick<Notices, "status" | "clearError" | "errorMessage" | "announce">;
  session: Pick<Session, "begin" | "current" | "currentLoad" | "stampOf" | "draftScope">;
  repo: Pick<Repo, "api" | "entryAt" | "findEntry" | "readFile" | "readFiles">;
  view: Omit<View, "mountSource">;
  preview: Pick<Preview, "nativeRouteForPath" | "nativeRouteInfo" | "nativeTitles" | "nativeFallbackPage" | "nativeModeActive" | "nativeComponentTagForPath"
    | "updateNativePreviewSources" | "updateNativePreview">;
  textIndex: Pick<TextIndex, "ensureNativeTextIndex" | "startNativeTextIndex" | "flushPendingNativePageTitles" | "clearPendingTitles">;
  /** The workspace screen's parts (src/workspace-mount.ts), made when it mounts. */
  readonly panels: {
    readonly explorerDropdown: ReturnType<typeof mountDropdown> | undefined;
    readonly files: HTMLElement;
    readonly siteActions: Pick<ReturnType<typeof mountSiteActions>, "track"> | undefined;
  };
  /** Media's host (src/controllers/media-host.ts): the gallery, media reads and uploads. */
  media: {
    mediaController: Pick<ReturnType<typeof createMediaController>, "requestGalleryRefresh" | "disposeGallery" | "ensureGallery" | "galleryVisible">;
    readMediaText: NonNullable<FilePorts["readMediaText"]>;
    mediaOrigins: NonNullable<FilePorts["origins"]>;
    discardUpload: (path: string) => Promise<void>;
    uploadFilesTo: (folder: string, files: File[]) => Promise<string[]>;
  };
  /** The page builder's host (src/page-builder-host.ts): cards, page meta, navigation and settings. */
  pageBuilder: {
    cards: Pick<Cards, "cardOffer" | "cardsLinkingTo" | "createWithCard">;
    nativeNavigationTarget: (pagePath: string | undefined, r?: Reads) => ReturnType<PagesPorts["navigationTarget"]>;
    writeNativePageMeta: PagesPorts["writeMeta"];
    refreshNativeRoutes: () => void;
    openNativePageSettings: (path: string) => Promise<void>;
    openNativeNavigation: (path: string) => Promise<void>;
  };
  app: HTMLElement;
  /** Host state, read at call time. */
  readonly pageStructure: { refreshMeta(): void } | undefined;
  appStore: AppStore;
  runtime: Pick<ReturnType<typeof createNativeSiteRuntime>, "site" | "base" | "state" | "engaged" | "files" | "source" | "newDraftPaths" | "adoptSaved">;
  editorModule: Pick<typeof sourceEditor, "isMounted" | "refreshDrafts" | "forgetDraftModel" | "dropDraft" | "clearHistory" | "sourceStore" | "sourceMoved">;
  /** An outside commit's author on what it changed (ticket am-33). */
  agentPresence: Pick<ReturnType<typeof createAgentPresence>, "visit">;
  nativeHistorySession(scope: DraftScope, path: string): string;
  guardedEdits: Pick<GuardedEdits, "run" | "stamp" | "peek">;
  linkedStyles: Pick<ReturnType<typeof createLinkedStylesController>, "secondaryPath" | "unlink" | "openComponentLinkedStyle" | "openDefaultLinkedStyle">;
  versions: { history: { refresh(): void } };
  previewSelection: Pick<PreviewSelectionController, "recordIntent">;
  repositoryIndex: Pick<RepositoryIndex, "seed">;
  finishedWork: Pick<ReturnType<typeof createFinishedElsewhere>, "add">;
  element: <T extends HTMLElement>(id: string) => T;
  lazyModule: <T>(load: () => Promise<T>) => () => Promise<T>;
  loadConfirmDialog: () => Promise<typeof import("./components/confirm-dialog")>;
  forgetDraftedAssets: () => void;
  loadNativeComponentStyles: (tags: string[]) => Promise<void>;
}

// The drafts as the tree shows them: each path's change (A, M, R, D), the
// deletions by path, and the new paths (new and renamed files).
interface TreeState {
  changes: Map<string, FileChange>;
  deleted: Map<string, SavedDraft>;
  drafted: string[];
}

const parentOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "");

export function createPagesAndFilesHost(ports: PagesAndFilesPorts) {
  // The shared host modules and hosts handed over whole, made once by the host: their members are read at call time.
  const { notices, session, view, preview, textIndex, media, pageBuilder } = ports;
  let pageActions: ReturnType<typeof createPagesController> | undefined;
  const loadPagesActions = ports.lazyModule(async () => {
    const [module] = await Promise.all([import("./controllers/pages-controller"), loadFileOps()]);
    pageActions = module.createPagesController(pagePorts(), pagesController);
    return module;
  });

  const loadExplorerModules = ports.lazyModule(async () => {
    const [create, actions, confirm, picker, tree, explorer] = await Promise.all([
      import("./components/create-dialog"), import("./components/file-row-actions"), ports.loadConfirmDialog(),
      import("./components/page-picker"), import("./controllers/files-tree-controller"), import("./pages-and-files-explorer"), loadPagesActions(), loadFileOps(),
    ]);
    return { ...create, ...actions, ...confirm, ...picker, ...tree, createExplorerActions: explorer.createExplorerActions, findFiles: explorer.findFiles, measureSwitch: explorer.measureSwitch, fileRowNow: explorer.fileRowNow, revealFiles: explorer.revealFiles, rowsBeside: explorer.rowsBeside, focusFiles: explorer.focusFiles };
  });

  function treeState(scope = session.draftScope()): TreeState {
    const drafts = scope ? draftStore().list(scope) : [];
    const changes = listChanges(drafts);
    return {
      changes: new Map(changes.map((change) => [change.path, change])),
      deleted: new Map(drafts.filter((draft) => draft.deleted).map((draft) => [draft.path, draft])),
      drafted: newDraftPaths(drafts),
    };
  }
  let filesTree: ReturnType<typeof createFilesTreeController> | undefined;
  // Folder listings by tree SHA (content-addressed, so never stale) for path checks before the tree loads.
  const spareListings = new Map<string, Directory["entries"]>();
  // Files is on show: its tab, or the only panel of a repository with no site (its tab state stays "pages").
  const filesShown = () => !!ports.panels.explorerDropdown?.isOpen() && (pagesController.explorerTab() === "files" || !ports.element("explorer-files").hidden);
  const filesTreeController = {
    // Files found follow the files: a new or removed file (an agent's too) shows in them without typing again; a closed
    // explorer draws them on opening.
    refresh: () => {
      if (!filesTree) return media.mediaController.requestGalleryRefresh();
      // Only a tree drawn again (the files changed) draws the found files again, so a rename typed there stays.
      const drawn = ports.panels.files.firstElementChild;
      filesTree.refresh();
      if (ports.panels.files.firstElementChild !== drawn && searchText("files") && filesShown()) search();
    },
    render: () => { filesTree?.render(); if (searchText("files")) search(); }, reset: () => { spareListings.clear(); filesTree?.reset(); },
    // While a search shows found files, a file's row is its found row (src/pages-and-files-explorer.ts).
    shown: () => filesTree?.shown(), row: (path: string) => rows ? rows.fileRowNow(ports, filesTree, path) : filesTree?.row(path),
    // Their pages too, for an Undo, Redo, Restore or Move back (src/components/pages-tree.ts revealFiles).
    reveal: (paths: string[]) => { pagesTree?.revealFiles(paths); return rows?.revealFiles(ports, filesTreeController, paths); },
    openFolder: (path: string) => filesTree?.openFolder(path), listings: () => filesTree?.listings() ?? spareListings, visible: filesShown,
  };
  let explorerMount: Promise<void> | undefined;
  let rows: Pick<typeof import("./pages-and-files-explorer"), "fileRowNow" | "revealFiles" | "rowsBeside" | "focusFiles"> | undefined;
  function ensureExplorer() {
    if (filesTree) return ensurePagesTree();
    if (explorerMount) return explorerMount;
    const host = ports.element("explorer");
    const pending = loadExplorerModules().then(async ({ createCreateDialog, createFileRowActions, createConfirmDialog, createPagePicker, createFilesTreeController, createExplorerActions, measureSwitch, fileRowNow, revealFiles, rowsBeside, focusFiles }) => {
      if (!host.isConnected || host !== document.getElementById("explorer")) return;
      rows = { fileRowNow, revealFiles, rowsBeside, focusFiles };
      measureSwitch(host, ports.element("explorer-tabs"));
      const { planCreation, createFromRequest, fileRowItems, renameProblem, renameFileTarget, dropProblem, dropFileTarget, upload } = createExplorerActions(ports, {
        get createDialog() { return createDialog; }, get fileActions() { return fileActions; }, get fileOps() { return fileOps; },
        filesTreeController, treeState, undoFileChanges, savePublish, branchPathProblem, resyncNativeSite,
        parentOf, nativePageRoute, parentProblem, newFilePath, newFolderPath, renamedPath,
      });
      createDialog = createCreateDialog({
        plan: (request) => {
          const planned = planCreation(request);
          return planned.ok ? { ok: true, summary: planned.value.summary } : planned;
        },
        create: createFromRequest,
      });
      ports.element("explorer").append(createDialog.root);
      confirmDialog ??= createConfirmDialog();
      ports.element("explorer").append(confirmDialog.root);
      pagePicker = createPagePicker();
      ports.element("explorer").append(pagePicker.root);
      fileActions = createFileRowActions({
        host: ports.element("explorer-files"),
        items: fileRowItems,
        checkRename: (target, name) => renameProblem(target, name),
        rename: renameFileTarget,
        remove: (target) => void fileOps!.deleteFileTarget(target),
        dropProblem: (source, folder) => dropProblem(source, folder),
        drop: (source, folder) => void dropFileTarget(source, folder),
        dropFiles: (files, folder) => upload(folder, files),
        announce: notices.announce,
      });
      fileActions.attachRoot(ports.panels.files);
      // The found files' own space (and "No file matches") is the top of the repository too, as the tree's is.
      fileActions.attachRoot(ports.element("files-found"));
      // On the Files tab the head row is the top of the repository: a row or files dropped on it go there.
      // Pages and Media leave a drop on their head row alone.
      fileActions.attachRoot(host.querySelector<HTMLElement>(".explorer-head")!, undefined, () => host.dataset.tab === "files");
      filesTree = createFilesTreeController({
        ui: { node, button, setIcon, iconButton },
        snapshot: () => ports.appStore.snapshot.value, repo: () => ports.appStore.repository.value,
        openFile: () => ports.appStore.openFile.value, epoch: session.currentLoad, root: () => ports.panels.files,
        state: treeState, scope: session.draftScope, draft: (scope, path) => draftStore().get(scope, path),
        load: input => ports.repo.api<Directory>("tree", input), images: () => media.mediaController.requestGalleryRefresh(),
        clearError: notices.clearError, error: notices.errorMessage, status: notices.status, announce: notices.announce, refuse, intent: (path) => ports.previewSelection.recordIntent(path),
        openDraft: view.openNewDraft, openEntry: (entry, path, epoch) => view.openEntry(entry, path, session.stampOf(epoch)), restore: target => fileOps!.restoreFileTarget(target),
        create: openCreate, actions: () => fileActions,
        visible: filesShown,
      });
      filesTreeController.render();
      if (filesTreeController.visible()) filesTreeController.shown();
      await ensurePagesTree();
    }).finally(() => { if (explorerMount === pending) explorerMount = undefined; });
    explorerMount = pending;
    return pending;
  }

  // The explorer's Pages | Media | Files tabs: tab state and tree rendering
  // live in the Pages controller; the host mounts the DOM and paints the tabs.
  let pagesTree: ReturnType<typeof createPagesTree> | undefined;
  // The agents at work (src/agent-presence.ts), kept for a tree mounted later.
  let agentMarks: readonly AgentMark[] = [];
  const loadPagesTree = ports.lazyModule(async () => (await Promise.all([import("./components/pages-tree"), loadPagesActions()]))[0]);
  let pagesTreeMount: Promise<void> | undefined;
  function ensurePagesTree() {
    if (pagesTree) return Promise.resolve();
    if (pagesTreeMount) return pagesTreeMount;
    const host = ports.element("explorer-pages");
    const pending = loadPagesTree().then(({ createPagesTree }) => {
      if (!host.isConnected || host !== document.getElementById("explorer-pages")) return;
      pagesTree = createPagesTree({
        open: (file) => {
          // The open page chosen again shows in the preview, which a link may have taken elsewhere.
          if (file === ports.appStore.openFile.value && ports.editorModule?.isMounted(file)) { ports.panels.explorerDropdown?.close(); preview.updateNativePreview(); }
          else void view.restoreFile(file, session.begin());
        },
        plan: (request) => {
          const planned = pageActions!.planNew(request);
          return planned.ok ? { ok: true, value: { route: planned.value.route, file: planned.value.file, note: planned.value.note } } : planned;
        },
        create: (request) => pageActions!.createNew(request),
        announce: notices.announce,
        onInteractionEnd: textIndex.flushPendingNativePageTitles,
        retitle: (file, title) => pageActions!.retitle(file, title),
        changed: (file) => treeState().changes.get(file),
        discard: (file) => savePublish.discardFile(file),
        duplicate: (file) => pageActions!.duplicate(file),
        remove: (target) => void pageActions!.remove(target),
        createPage: (route) => pageActions!.createFolderPage(route),
        pageSettings: (path) => { ports.element("explorer-toggle").focus(); void pageBuilder.openNativePageSettings(path); },
        navigation: (path) => { ports.element("explorer-toggle").focus(); void pageBuilder.openNativeNavigation(path); },
        canAddToNavigation: () => Boolean(pageBuilder.nativeNavigationTarget(ports.runtime.site?.routes["/"])),
        planUrl: (target, value) => (target.file ? pageActions!.urlPlan(target.file, value) : { ok: false, error: "This row has no page." }),
        typedUrl: (target, text, typing) => (target.file ? pageActions!.typedUrl(target.file, text, typing) : text),
        changeUrl: (target, value, keep) => (target.file ? pageActions!.changeUrl(target.file, value, keep) : Promise.resolve("This row has no page.")),
        moveTo: (target) => pageActions!.moveTo(target),
        dropProblem: (source, parent) => pageActions!.dropProblem(source, parent),
        drop: (source, parent) => pageActions!.confirmMove(source, parent),
        cardOffer: (parent) => pageBuilder.cards.cardOffer(parent),
        searchCleared: () => { ports.element<HTMLInputElement>("explorer-search").value = ""; search(); },
      });
      pagesTree.agents(agentMarks);
      ports.element("explorer-pages").replaceChildren(pagesTree.root);
      // + New page sits in the head row, beside the search, on the Pages tab.
      ports.element("explorer-new").prepend(pagesTree.newButton);
      pagesTree.filter(searchText("pages"));

      if (ports.panels.explorerDropdown?.isOpen()) pagesController.renderTree();
    }).finally(() => { if (pagesTreeMount === pending) pagesTreeMount = undefined; });
    pagesTreeMount = pending;
    return pending;
  }

  function mountExplorerTabs() {
    const explorer = ports.element("explorer"), field = ports.element<HTMLInputElement>("explorer-search");
    field.addEventListener("input", search);
    // Opened again, the panel starts afresh (mock-up 05 v2): the search empty, before the panel shows.
    explorer.addEventListener("beforetoggle", (event) => {
      if ((event as ToggleEvent).newState === "open" && field.value) { field.value = ""; search(); }
    });
    // A click, Enter or Space on its button puts the cursor in the search. A hover that opens the panel leaves the focus
    // where the person is typing, and so does touch, where the keyboard would cover the list.
    ports.element("explorer-toggle").addEventListener("click", () => {
      if (explorer.matches(":popover-open") && !matchMedia("(hover: none), (pointer: coarse)").matches) field.focus({ preventScroll: true });
    });
    explorer.addEventListener("toggle", () => {
      // Closing a popover queues its toggle; session expiry may detach it before dispatch.
      if (!explorer.isConnected) return;
      if (media.mediaController.galleryVisible() && pagesController.explorerTab() === "media") void ensureExplorer().then(() => media.mediaController.ensureGallery()).catch(notices.errorMessage);
    });
    const tabs = { pages: ports.element<HTMLButtonElement>("explorer-tab-pages"), media: ports.element<HTMLButtonElement>("explorer-tab-media"), files: ports.element<HTMLButtonElement>("explorer-tab-files") };
    for (const [name, tab] of Object.entries(tabs) as [ExplorerTab, HTMLButtonElement][]) {
      tab.addEventListener("click", () => pagesController.selectTab(name));
      tab.addEventListener("keydown", (event) => {
        if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
        event.preventDefault();
        const index = explorerTabNames.indexOf(name);
        const next = event.key === "Home" ? "pages" : event.key === "End" ? "files" : explorerTabNames[(index + (event.key === "ArrowRight" ? 1 : -1) + 3) % 3];
        pagesController.selectTab(next);
        tabs[next].focus();
      });
    }
  }

  // One search field in the head row for every tab (mock-up 05 v2); Media's own search takes its place there.
  // Before the tabs are painted (a repository with no site) the explorer is its Files.
  const searchText = (tab: ExplorerTab) => ((ports.element("explorer").dataset.tab ?? "files") === tab ? ports.element<HTMLInputElement>("explorer-search").value : "");
  function search() {
    pagesTree?.filter(searchText("pages"));
    const files = searchText("files");
    // Files found load with the explorer's own actions (src/pages-and-files-explorer.ts).
    if (!files && ports.element("files-found").hidden && !ports.panels.files.querySelector("li[hidden]")) return;
    // Another workspace drawn while the module loaded has its own explorer: this search no longer writes.
    const explorer = ports.element("explorer");
    void loadExplorerModules().then(({ findFiles }) => { if (document.getElementById("explorer") === explorer) findFiles(ports, searchText("files"), fileActions?.attach); }).catch(notices.errorMessage);
  }
  // `reset`: another repository, branch or load: the search starts afresh too.
  function paintExplorerTabs(tab: ExplorerTab, native: boolean, reset = false) {
    ports.element("explorer-tabs").hidden = !native;
    const settings = document.getElementById("site-settings-toggle");
    if (settings) settings.hidden = !native;
    const explorer = ports.element("explorer"), shown = native ? tab : "files";
    if (explorer.dataset.tab !== shown || reset) {
      explorer.dataset.tab = shown;
      const field = ports.element<HTMLInputElement>("explorer-search");
      field.value = "";
      field.placeholder = `Search ${shown}`;
      field.setAttribute("aria-label", field.placeholder);
      search();
    }
    for (const name of explorerTabNames) {
      const button = ports.element(`explorer-tab-${name}`);
      const panel = ports.element(`explorer-${name}`);
      button.setAttribute("aria-selected", String(tab === name));
      button.tabIndex = tab === name ? 0 : -1;
      panel.hidden = tab !== name;
      if (name === "files" && tab === name && ports.panels.explorerDropdown?.isOpen()) filesTreeController.shown();
      // Without tabs the files are the whole explorer, not a tab's panel.
      if (native) panel.setAttribute("role", "tabpanel");
      else panel.removeAttribute("role");
    }
  }

  // Whether the repository path (a file, or a folder something is in) is
  // there, on the branch or drafted.
  function nativePathExists(path: string) {
    return ports.runtime.files().some((file) => file === path || file.startsWith(`${path}/`));
  }

  // The whole site read for the repository open now: an error message, or nothing.
  async function nativeSiteReadForCreate() {
    const at = session.begin();
    const problem = await textIndex.ensureNativeTextIndex();
    if (problem) return problem;
    if (!at.holds() || !ports.runtime.site) return "The repository changed meanwhile. Try again.";
    return pagesController.homeTemplate() === undefined ? NATIVE_HOME_UNREAD : undefined;
  }

  // Pages whose URL changes keep their own address: the canonical link and
  // og:url of each (`file`, at `moved` after the move) follow it from `from`
  // to `to`, written into `edits` (by the path after the move) on top of the
  // link updates there.
  function withMovedPageUrls(edits: Map<string, string>, pages: { file: string; moved?: string; from: string; to: string }[], r: Reads) {
    const siteUrl = nativeSiteSettings(r.source(NATIVE_CONFIG_PATH)).url;
    for (const page of pages) {
      const path = page.moved ?? page.file;
      const text = edits.get(path) ?? r.source(page.file);
      if (text === undefined) continue;
      const next = nativePageMovedUrl(text, page.from, page.to, siteUrl);
      if (next !== text) edits.set(path, next);
    }
  }

  // Pages policy belongs to the controller; guarded writes remain host transactions.
  const pagePorts = (): Parameters<typeof createPagesController>[0] => ({
    edits: ports.guardedEdits,
    site: () => ports.runtime.site,
    routeForPath: preview.nativeRouteForPath,
    source: path => ports.runtime.source(path),
    files: () => ports.runtime.files(),
    baseFiles: () => ports.runtime.base.files,
    drafts: () => { const scope = session.draftScope(); return scope ? draftStore().list(scope) : []; },
    hasDraftScope: () => Boolean(session.draftScope()),
    routeInfo: preview.nativeRouteInfo,
    titles: preview.nativeTitles,
    siteUrl: () => nativeSiteSettings(ports.runtime.source(NATIVE_CONFIG_PATH)).url,
    writeMeta: (file, field, value, flush) => pageBuilder.writeNativePageMeta(file, field, value, flush),
    ensureIndex: textIndex.ensureNativeTextIndex,
    readRedirects: readNativeRedirects,
    withMovedPageUrls,
    pageLinks: (...args) => fileOps!.pageLinks(...args),
    cardsLinkingTo: (...args) => pageBuilder.cards.cardsLinkingTo(...args),
    confirmation: () => confirmDialog,
    picker: () => pagePicker,
    refreshMeta: () => ports.pageStructure?.refreshMeta(),
    refreshLabel: view.updateCurrentPageLabel,
    tree: () => pagesTree,
    pagesHidden: () => Boolean(ports.element("explorer-pages").hidden),
    openFile: () => ports.appStore.openFile.value,
    clearPendingTitles: textIndex.clearPendingTitles,
    tabsMounted: () => Boolean(document.getElementById("explorer-tabs")),
    paintTabs: paintExplorerTabs,
    resetExplorer: () => { pagesTree?.reset(); media.mediaController.disposeGallery(); },
    showMedia: () => { if (ports.panels.explorerDropdown?.isOpen()) void ensureExplorer().then(() => media.mediaController.ensureGallery()).catch(notices.errorMessage); },
    siteReadForCreate: nativeSiteReadForCreate,
    createWithCard: (request) => pageBuilder.cards.createWithCard(request),
    navigationTarget: pageBuilder.nativeNavigationTarget,
    restoreDeleted: file => undoFileChanges({ restore: [file] }),
    announce: notices.announce,
    refuse,
    error: notices.errorMessage,
  });
  const pagesController = createPagesState(pagePorts());

  // Shared file operations use the same pure source/draft policy as Pages.
  function onBranchHere(path: string) {
    const scope = session.draftScope();
    return pageOnBranchHere(path, ports.runtime.base.files, scope ? draftStore().list(scope) : []);
  }
  // `_redirects` as it is now: its draft, or the branch's file.
  async function readNativeRedirects(): Promise<string | undefined> {
    const repo = ports.appStore.repository.value, at = session.begin();
    const scope = session.draftScope();
    const draft = scope ? draftStore().get(scope, NATIVE_REDIRECTS_PATH) : undefined;
    if (draft) return draft.deleted ? undefined : draft.content;
    if (!ports.runtime.base.files.includes(NATIVE_REDIRECTS_PATH) || !ports.appStore.repository.value) return undefined;
    const entry = await ports.repo.findEntry(NATIVE_REDIRECTS_PATH);
    if (!at.holds() || !repo) throw new Error("The repository changed while reading redirects.");
    const text = entry ? await ports.repo.readFile(repo.full_name, entry.sha) : undefined;
    if (!at.holds()) throw new Error("The repository changed while reading redirects.");
    if (text !== undefined) ports.runtime.base.sources.set(NATIVE_REDIRECTS_PATH, text);
    return text;
  }

  // A branch file's blob and text, for a draft of an edit to it.
  async function branchText(path: string): Promise<{ sha: string; text: string } | undefined> {
    if (!ports.appStore.repository.value) return undefined;
    const entry = await ports.repo.findEntry(path);
    if (!entry) return undefined;
    const text = ports.runtime.base.sources.get(path) ?? await ports.repo.readFile(ports.appStore.repository.value.full_name, entry.sha);
    return { sha: entry.sha, text };
  }

  // New page files discarded (Discard changes, an undo): routes are found
  // again and the trees drawn.
  function discardedNewPages(_paths: string[]) {
    if (!ports.runtime.site) return;
    pageBuilder.refreshNativeRoutes();
    filesTreeController.render();
    view.updateAgentContext();
  }

  let createDialog: ReturnType<typeof createCreateDialog> | undefined;

  // Whether the branch has `path`, or a file where a folder of it would go,
  // asked of GitHub a folder at a time; only needed without the whole-commit
  // tree, which the plan already checked. Its own walk, not parentProblem: each folder's listing is awaited.
  async function branchPathProblem(path: string) {
    if (!ports.appStore.snapshot.value || ports.appStore.snapshot.value.tree || !ports.appStore.repository.value) return undefined;
    let entries = ports.appStore.snapshot.value.entries;
    const parts = path.split("/");
    for (let index = 0; index < parts.length; index++) {
      const entry = entries.find((entry) => entry.path === parts[index]);
      if (!entry) return undefined;
      const at = parts.slice(0, index + 1).join("/");
      if (index === parts.length - 1) return `${at} already exists on GitHub.`;
      if (entry.type !== "tree") return fileInTheWay(at);
      let listing = filesTreeController.listings().get(entry.sha);
      if (!listing) {
        listing = (await ports.repo.api<Directory>("tree", { repo: ports.appStore.repository.value.full_name, sha: entry.sha })).entries;
        filesTreeController.listings().set(entry.sha, listing);
      }
      entries = listing;
    }
    return undefined;
  }

  // The "+" on a folder: a new file or folder in it.
  function openCreate(folder: string, opener: HTMLElement) {
    if (!ports.appStore.snapshot.value) return;
    const since = ports.guardedEdits.stamp("repository");
    void ensureExplorer().then(() => { if (since.holds()) createDialog?.open({ in: folder, kinds: ["file", "folder"], first: "file", opener }); }).catch(notices.errorMessage);
  }

  // ---- Deleting, renaming, moving and duplicating files. ----
  //
  // Each is a pending change in the browser drafts (src/file-changes.ts),
  // saved with Publish in one commit. In a native site, pages and
  // components are found again from the files after each, and a page whose
  // URL changes has the links to it updated in the same operation. Undo
  // right after (the open file's editor), Restore on a deletion
  // and Move back on a rename take the whole operation back.
  let fileActions: ReturnType<typeof createFileRowActions> | undefined;
  let confirmDialog: ReturnType<typeof createConfirmDialog> | undefined;
  let discardDialog: ReturnType<typeof createConfirmDialog> | undefined;
  let pagePicker: ReturnType<typeof createPagePicker> | undefined;

  // What is at `path` now: a file or a folder with something in it (on the
  // branch and not deleted, or drafted), or a deletion in the drafts (a file,
  // or a folder only deletions are in).
  function pathNow(path: string, state = treeState()): "file" | "folder" | "deleted" | undefined {
    if (state.deleted.has(path)) return "deleted";
    if (state.drafted.includes(path)) return "file";
    const entry = ports.repo.entryAt(path);
    if (entry?.type === "blob" || entry?.type === "commit" || ports.runtime.base.files.includes(path)) return "file";
    const prefix = `${path}/`;
    if (state.drafted.some((file) => file.startsWith(prefix))) return "folder";
    const inside = ports.appStore.snapshot.value?.tree
      ? ports.appStore.snapshot.value.tree.filter((item) => item.type !== "tree" && item.path.startsWith(prefix)).map((item) => item.path)
      : ports.runtime.base.files.filter((file) => file.startsWith(prefix));
    if (inside.some((file) => !state.deleted.has(file))) return "folder";
    if (inside.length) return "deleted";
    return entry?.type === "tree" ? "folder" : undefined;
  }

  const filePorts = (): Parameters<typeof createLazyFileOperationsController>[0] => ({
    edits: ports.guardedEdits, draftScope: session.draftScope,
    engaged: () => ports.runtime.engaged, repository: () => ports.appStore.repository.value,
    parentOf, treeState, pathNow, branchFilesUnder, findEntry: ports.repo.findEntry, draftStore,
    baseSource: path => ports.runtime.base.sources.get(path), readFiles: ports.repo.readFiles, readFile: ports.repo.readFile,
    nativeFiles: scope => ports.runtime.files(scope),
    ensureNativeTextIndex: textIndex.ensureNativeTextIndex, branchPathProblem,
    readMediaText: media.readMediaText, origins: media.mediaOrigins,
    onBranchHere, withMovedPageUrls, readNativeRedirects, confirmDialog: () => confirmDialog,
    undoFileChanges,
    duplicateFile: (scope, file, to) => duplicateFile(draftStore(), scope, file, to),
    afterFileChanges, announce: notices.announce, refuse, errorMessage: notices.errorMessage, requestAnimationFrame: callback => { requestAnimationFrame(callback); },
    openFolder: path => filesTreeController.openFolder(path), fileRow: path => filesTreeController.row(path), revealFile: path => filesTreeController.reveal([path]),
    rowsBeside: path => rows?.rowsBeside(ports, filesTree, path) ?? [], focusFiles: () => rows?.focusFiles(ports),
    filesSearch: () => ports.element<HTMLInputElement>("explorer-search").value,
    renderFileTree: () => filesTreeController.render(),
    filesTabOpen: () => filesTreeController.visible(),
  });
  // Files checks and actions load with the explorer, Pages actions or an agent's file command.
  let fileOps: ReturnType<typeof createLazyFileOperationsController> | undefined;
  const loadFileOps = ports.lazyModule(async () => {
    const module = await import("./controllers/file-operation-checks");
    fileOps ??= module.createLazyFileOperationsController(filePorts(), ports.lazyModule(() => import("./controllers/file-operations-controller")));
    return module;
  });

  // Every file on the branch under `folder`, with full paths.
  async function branchFilesUnder(folder: string): Promise<TreeEntry[]> {
    if (!ports.appStore.snapshot.value || !ports.appStore.repository.value) return [];
    if (ports.appStore.snapshot.value.tree) return ports.appStore.snapshot.value.tree.filter((entry) => entry.type !== "tree" && entry.path.startsWith(`${folder}/`));
    let entries = ports.appStore.snapshot.value.entries;
    let entry: TreeEntry | undefined;
    for (const part of folder.split("/")) {
      entry = entries.find((item) => item.path === part);
      if (!entry || entry.type !== "tree") return [];
      entries = (await ports.repo.api<Directory>("tree", { repo: ports.appStore.repository.value.full_name, sha: entry.sha })).entries;
    }
    if (!entry) return [];
    const listed = await ports.repo.api<Directory>("tree", { repo: ports.appStore.repository.value.full_name, sha: entry.sha, recursive: "1" });
    return listed.entries.filter((item) => item.type !== "tree").map((item) => ({ ...item, path: `${folder}/${item.path}` }));
  }

  // Closes what shows the files among `paths` (the editor, the style pane) and
  // forgets the models kept for them. Returns the open file when it is one.
  function releaseFiles(paths: Set<string>) {
    const scope = session.draftScope();
    const open = ports.appStore.openFile.value && paths.has(ports.appStore.openFile.value) ? ports.appStore.openFile.value : undefined;
    if (open) {
      view.fileGeneration++;
      view.setCurrentPage();
    }
    const pane = ports.linkedStyles.secondaryPath();
    if (pane && paths.has(pane)) ports.linkedStyles.unlink();
    if (scope) for (const path of paths) ports.editorModule?.forgetDraftModel(scope, path);
    return open;
  }

  // After files changed: the drafts' listings, routes, both trees and the agent.
  // The native site switches on or off with the home page: a root index.html
  // written as a draft (by the user, Start your site or an agent) makes the
  // repository a native site, and discarding it, with none on GitHub, makes
  // it a site-less repository again (Start your site). Done by opening the
  // project again, as the drafts are kept. True while that is pending.
  let nativeResyncing = false;
  // Pending while the project is opened again, so an agent's write waits for the updated context.
  let nativeResyncDone: Promise<void> | undefined;
  function resyncNativeSite(): boolean {
    if (nativeResyncing) return true;
    const scope = session.draftScope();
    if (!scope || !ports.appStore.snapshot.value) return false;
    const home = draftStore().get(scope, NATIVE_HOME_PAGE);
    const drafted = isNewDraft(home);
    const committed = ports.appStore.snapshot.value.entries.some((entry) => entry.path === NATIVE_HOME_PAGE && entry.type === "blob");
    const wanted = committed || drafted;
    if (wanted === ports.runtime.engaged) return false;
    nativeResyncing = true;
    nativeResyncDone = new Promise<void>((resolve) => {
      queueMicrotask(() => {
        // Nothing is reopened when the home page went away; else the open file is.
        void view.loadSnapshot(wanted ? undefined : "").finally(() => { nativeResyncing = false; nativeResyncDone = undefined; resolve(); });
      });
    });
    return true;
  }

  function afterFileChanges() {
    ports.forgetDraftedAssets();
    ports.editorModule?.refreshDrafts();
    ports.versions.history.refresh();
    if (ports.runtime.site) {
      // Component stylesheets are found again where their components now are.
      ports.runtime.state.componentStyles.clear();
      ports.runtime.state.missingComponentStyles.clear();
      pageBuilder.refreshNativeRoutes();
      void ports.loadNativeComponentStyles(Object.keys(ports.runtime.site.components));
    }
    filesTreeController.render();
    view.updateAgentContext();
    view.updateCurrentPageLabel();
    resyncNativeSite();
    media.mediaController.requestGalleryRefresh();
  }

  // Opens `path` after an operation, or the home page (else the folder summary)
  // when it is gone. `keepExplorer`: the explorer stays open (true) or closes
  // (false); by default a new file keeps it open and a branch file closes it.
  async function openAfter(path: string | undefined, keepExplorer?: boolean, quietStatus = false) {
    const at = session.begin();
    const scope = session.draftScope();
    const draft = path && scope ? draftStore().get(scope, path) : undefined;
    const keep = { keepExplorer: keepExplorer ?? false, quietStatus };
    if (draft && isNewDraft(draft)) await view.openNewDraft(draft, { keepExplorer: keepExplorer ?? true });
    else if (path && !draft?.deleted) await view.restoreFile(path, at, keep);
    else if (ports.runtime.site?.routes["/"]) await view.restoreFile(ports.runtime.site.routes["/"], at, keep);
    else if (ports.appStore.snapshot.value) view.showDirectory(ports.appStore.snapshot.value);
  }

  /**
   * Restores deletions and moves renamed files back (Restore in the tree, the
   * Save panel's Restore and Move back, Discard changes on a renamed file).
   */
  function undoFileChanges(what: { restore?: string[]; moveBack?: string[] }) {
    const scope = session.draftScope();
    if (!scope) return;
    const store = draftStore();
    const involved = new Set<string>();
    for (const path of [...(what.restore ?? []), ...(what.moveBack ?? [])]) {
      involved.add(path);
      const draft = store.get(scope, path);
      if (draft?.movedTo) involved.add(draft.movedTo);
    }
    const opened = releaseFiles(involved);
    const reversed: { from: string; to: string }[] = [];
    const done: string[] = [];
    const results = [
      ...(what.restore ?? []).map((path) => restoreDraftFile(store, scope, path)),
      ...(what.moveBack ?? []).map((path) => {
        const draft = store.get(scope, path);
        const origin = draft?.movedFrom;
        return origin ? restoreDraftFile(store, scope, origin) : undefined;
      }),
    ];
    for (const result of results) {
      if (!result) continue;
      done.push(result.path);
      if (result.from) reversed.push({ from: result.from, to: result.path });
    }
    afterFileChanges();
    // The files back are in view (a person's Restore or Move back), even where a Files search would leave them out.
    filesTreeController.reveal(done);
    const back = opened && (reversed.find((move) => move.from === opened)?.to ?? opened);
    if (back) void openAfter(back);
    notices.announce(done.length === 1 ? (reversed.length ? `Moved ${reversed[0].from} back to ${reversed[0].to}.` : `Restored ${done[0]}.`) : `Restored ${done.length} files.`);
  }

  // A change's Restore (a deletion), Move back (a rename) or Discard (an edit, a new file) in the Save panel.
  async function discardFileChange(change: FileChange) {
    if (change.kind === "A" && change.drafts[0]?.upload) await media.discardUpload(change.path);
    else if (change.kind === "D") undoFileChanges({ restore: [change.path] });
    else if (change.kind === "R") undoFileChanges({ moveBack: [change.path] });
    else if (savePublish.discard([change.path])) notices.announce(`Discarded the changes to ${change.path}.`);
  }

  // Said on the notice bar, with the way to one of its files that is still there, a draft first, else to the Publish panel
  // when it lists anything; for a site or branch not shown now, its note in the repository menu opens its Publish panel, which says why.
  // Without an error, that is over: the notice goes, unless it says something else by now. True when a notice went or came.
  let told: ChildNode | null = null;
  function saveFailed(scope: DraftScope, error?: unknown, about: readonly { path: string }[] = []): boolean {
    const notice = ports.element("notice");
    if (!error) {
      const stands = Boolean(told) && told === notice.firstChild && !notice.hidden;
      if (stands) notices.clearError();
      return stands;
    }
    if (!(error instanceof AccountChanged) && !holdsDraftScope(session.current().scope, scope)) { ports.finishedWork.add(scope, "failed"); return false; }
    const left = about.map(file => file.path).filter(path => pathNow(path) === "file");
    const to = left.find(path => draftStore().get(scope, path)) ?? left[0];
    notices.errorMessage(error instanceof AccountChanged || left.includes(ports.appStore.openFile.value!) ? error
      : new NoticeError((error as Error).message, to ? [[`Open ${to}`, () => void openAfter(to).catch(notices.errorMessage)]]
        : draftStore().list(scope).length && document.querySelector(".publish-menu__more") ? [["Show changes", () => showChanges(document)]] : []));
    told = notice.firstChild;
    return true;
  }

  function adopt(result: Snapshot) {
    ports.appStore.snapshot.value = result;
    ports.repositoryIndex.seed(ports.appStore.repository.value!, result);
  }
  function showSaved(commit: string) {
    view.updateAgentContext();
    ports.element("revision").textContent = commit.slice(0, 7);
    ports.element("revision").title = commit;
    filesTreeController.render();
    if (ports.runtime.engaged && ports.runtime.site) textIndex.startNativeTextIndex(ports.appStore.repository.value!, ports.runtime.site, session.draftScope(), session.begin(), ports.runtime.state.request);
  }
  const savePublish = createSavePublishController({
    stamp: () => ports.guardedEdits.stamp("repository"),
    snapshot: () => ports.appStore.snapshot.value,
    scope: session.draftScope, drafts: draftStore, api: ports.repo.api, findEntry: ports.repo.findEntry, changed: afterFileChanges, release: releaseFiles, openAfter, announce: notices.announce, status: notices.status,
    fail: notices.errorMessage, fallback: preview.nativeFallbackPage, resync: resyncNativeSite,
    onWake: (check) => { document.addEventListener("visibilitychange", check); addEventListener("focus", check); return () => { document.removeEventListener("visibilitychange", check); removeEventListener("focus", check); }; },
    visible: () => document.visibilityState === "visible",
    reload: () => view.loadSnapshot(),
    foldIn: (commit, live) => import("./outside-merge").then(module => module.foldIn(ports, { adopt, showSaved, seeHead: savePublish.seeHead, drafts: draftStore }, commit, live)),
    forget: (scope, path) => ports.editorModule?.forgetDraftModel(scope, path),
    // The loader skips files held as drafts. Keep the text the preview and Media still need.
    settled: (path, text, sha) => {
      if (!ports.runtime.engaged || ports.repo.entryAt(path)?.sha !== sha) return;
      if (isNativeTextFile(path) || path === NATIVE_CONFIG_PATH || path === MEDIA_RECORDS_PATH) ports.runtime.base.sources.set(path, text);
    },
    redraw: () => {
      ports.editorModule?.refreshDrafts();
      filesTreeController.render();
      if (ports.runtime.site) preview.updateNativePreviewSources();
    },
    saved: (scope, result, submitted, shown) => {
      if (shown) ports.runtime.adoptSaved(scope, result, submitted);
      else if (!result.unchanged) ports.finishedWork.add(scope, "saved", { commit: { repo: scope.repo, commit: result.commit, url: result.url } });
      // Saved uploads are GitHub's now; this browser lets their bytes go.
      void sweepUploads(uploadBytes(), scope, draftStore().list(scope)).catch(() => undefined);
      if (ports.runtime.engaged && !result.unchanged)
        ports.panels.siteActions?.track({ repo: scope.repo, commit: result.commit, url: result.url },
          () => holdsDraftScope(session.current().scope, scope));
    },
    adopt,
    showSaved,
    change: (path) => treeState().changes.get(path),
    openFile: () => ports.appStore.openFile.value,
    secondary: () => ports.linkedStyles.secondaryPath(),
    drop: (scope, path) => Boolean(ports.editorModule?.dropDraft(scope, path)),
    // Loaded on use: the names are only needed when a draft goes, never for the first paint.
    forgetAuthors: (scope, path) => void import("./save-authors").then(module => module.saveAuthors().forget(draftKey(scope, path))).catch(() => undefined),
    clearHistory: () => ports.editorModule?.clearHistory(),
    reopen: (opened, back, styled) => {
      if (preview.nativeModeActive()) preview.updateNativePreviewSources();
      const page = ports.appStore.openFile.value;
      if (opened) void openAfter(back);
      else if (styled && page && preview.nativeModeActive()) {
        // The open page stays; its stylesheet opens again as GitHub has it.
        if (preview.nativeComponentTagForPath(page)) void ports.linkedStyles.openComponentLinkedStyle(page);
        else void ports.linkedStyles.openDefaultLinkedStyle(page);
      }
    },
    confirm: async (question, all) => {
      const since = ports.guardedEdits.stamp("repository");
      const { createConfirmDialog } = await ports.loadConfirmDialog();
      if (!since.holds()) return false;
      if (all && !discardDialog) { discardDialog = createConfirmDialog("discard-dialog"); ports.app.append(discardDialog.root); }
      if (!all && !confirmDialog) { confirmDialog = createConfirmDialog(); ports.element("explorer").append(confirmDialog.root); }
      return (all ? discardDialog : confirmDialog)!.ask(question);
    },
  });

  // The explorer's trees, dialogs and tabs mount afresh with the workspace.
  function mountExplorer() {
    createDialog = confirmDialog = discardDialog = pagePicker = fileActions = undefined;
    filesTree = undefined;
    explorerMount = undefined;
    const newAtRoot = ports.element<HTMLButtonElement>("new-at-root");
    newAtRoot.addEventListener("click", () => openCreate("", newAtRoot));
    pagesTree = undefined;
    pagesTreeMount = undefined;
    mountExplorerTabs();
    ports.element("explorer").addEventListener("toggle", () => {
      if (ports.panels.explorerDropdown?.isOpen()) {
        void ensureExplorer().then(() => {
          pagesController.renderTree();
          if (filesTreeController.visible()) filesTreeController.shown();
        }).catch(notices.errorMessage);
      } else {
        pagesTree?.reset();
        fileActions?.close();
        confirmDialog?.close();
      }
    });
  }

  return {
    /** Mutable host state, read at call time (not destructured). */
    get pageActions() { return pageActions; },
    get pagesTree() { return pagesTree; },
    get fileOps() { return fileOps; },
    /** The agents at work (ticket am-11): their dots on other pages' rows. */
    agents(marks: readonly AgentMark[]) {
      agentMarks = marks;
      pagesTree?.agents(marks);
    },
    get nativeResyncDone() { return nativeResyncDone; },
    loadPagesActions, loadFileOps, pagePorts, filePorts, pagesController, savePublish, filesTreeController,
    mountExplorer, ensureExplorer, openCreate, treeState, pathNow, nativePathExists, nativeSiteReadForCreate,
    branchText, branchPathProblem, discardedNewPages, afterFileChanges, openAfter, undoFileChanges, discardFileChange, saveFailed,
  };
}
