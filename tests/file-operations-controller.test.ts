import { test } from "node:test";
import assert from "node:assert/strict";
import { createFileOperationsController, type FileOperationsPorts } from "../src/controllers/file-operations-controller";
import { createLazyFileOperationsController } from "../src/controllers/file-operation-checks";
import { createGuardedEdits } from "../src/guarded-edit";
import { createMemoryWorkspace, deferred } from "./fakes/memory-workspace";
import { forEachAwait } from "./support/await-race";
import { DraftStore, memoryDrafts } from "../src/drafts";
import { resolveNativeProject, nativePageMovedUrl, nativeSiteSettings, NATIVE_CONFIG_PATH } from "../shared/native-project";
import type { TreeEntry } from "../shared/types";
import { MEDIA_RECORDS_PATH, parseMediaRecords } from "../shared/media-records";
import { gitBlobSha, memoryUploadBytes, uploadKey } from "../src/uploads";

function fixture(native = false, extra: Record<string, string> = {}) {
  const branch: Record<string, string> = native ? { "index.html": '<a href="/about/">About</a>', "about/index.html": '<h1>About</h1>', "style.css": "" } : { "open.txt": "open", "a.txt": "source" };
  Object.assign(branch, extra);
  const parsed = resolveNativeProject(Object.keys(branch));
  const memory = createMemoryWorkspace({ branch, open: native ? "index.html" : "open.txt", site: native && parsed.ok ? parsed.site : undefined });
  const edits = createGuardedEdits(memory.workspace), errors: string[] = [], refused: string[] = [], restored: string[][] = [], focused: string[] = [], revealed: string[] = [];
  const store = new DraftStore({ getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 });
  const entries: TreeEntry[] = Object.keys(branch).map((path, n) => ({ path, type: "blob", sha: `sha-${n}`, mode: "100644" }));
  let copied = 0;
  const ports: FileOperationsPorts = {
    edits, parentOf: (path: string) => path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
    draftScope: () => memory.scope, engaged: () => native, repository: () => ({ full_name: "lex/site" }),
    treeState: () => ({ changes: new Map(), deleted: new Map(memory.files().flatMap(path => { const draft = memory.draft(path); return draft?.deleted ? [[path, draft] as const] : []; })), drafted: memory.files().filter(path => !Object.hasOwn(branch, path)) }),
    pathNow: (path: string) => memory.files().includes(path) ? "file" : memory.workspace.exists(path) ? "folder" : undefined,
    branchFilesUnder: async (folder: string) => entries.filter(entry => entry.path.startsWith(`${folder}/`)),
    findEntry: async (path: string) => entries.find(entry => entry.path === path),
    // The memory workspace's drafts, as the host's draft store lists them.
    draftStore: () => Object.assign(store, { list: () => [...new Set([...Object.keys(branch), ...memory.files()])].flatMap(path => { const draft = memory.draft(path); return draft ? [draft] : []; }) }), baseSource: (path: string) => edits.peek.source(path), readFiles: async () => ({}), readFile: async () => "",
    nativeFiles: () => memory.files(), ensureNativeTextIndex: async () => undefined, branchPathProblem: async () => undefined,
    onBranchHere: (path: string) => Object.hasOwn(branch, path),
    withMovedPageUrls: (writes, pages, r) => {
      const url = nativeSiteSettings(r.source(NATIVE_CONFIG_PATH)).url;
      for (const page of pages) {
        const source = r.source(page.file), path = page.moved ?? page.file;
        if (source !== undefined) writes.set(path, nativePageMovedUrl(writes.get(path) ?? source, page.from, page.to, url));
      }
    }, readNativeRedirects: async () => undefined,
    confirmDialog: () => ({ ask: async () => true, choose: async () => ({ value: "go", option: false }) }),
    undoFileChanges: ({ restore }: { restore?: string[] }) => { restored.push(restore ?? []); }, duplicateFile: () => { copied++; return true; },
    afterFileChanges: () => {}, announce: (message: string) => memory.announced.push(message), refuse: (message: string) => refused.push(message), errorMessage: (error: unknown) => errors.push((error as Error).message),
    requestAnimationFrame: (callback: () => void) => callback(), openFolder: () => {}, fileRow: (path: string) => ({ focus: () => focused.push(path) }), renderFileTree: () => {}, filesTabOpen: () => true,
    revealFile: (path: string) => { revealed.push(path); return { focus: () => focused.push(path) }; }, focusFiles: () => focused.push("(files)"),
    rowsBeside: () => [], filesSearch: () => "",
  } satisfies FileOperationsPorts;
  return { ports, memory, errors, refused, restored, focused, revealed, copied: () => copied, controller: createFileOperationsController(ports) };
}
const target = { path: "a.txt", name: "a.txt", folder: false };
const page = { path: "about/index.html", name: "index.html", folder: false };

for (const stage of ["branchPathProblem", "findEntry"] as const) {
  test(`rename refuses a branch switch during ${stage}`, async () => {
    const h = fixture(), held = deferred(), reached = deferred();
    const original = h.ports.findEntry.bind(h.ports);
    if (stage === "branchPathProblem") h.ports.branchPathProblem = async () => { reached.resolve(); await held.promise; return undefined; };
    else h.ports.findEntry = async path => { reached.resolve(); await held.promise; return original(path); };
    const action = h.controller.moveFileTarget(target, "b.txt", "rename");
    await reached.promise; h.memory.setScope("lex/site@other"); held.resolve();
    assert.equal(await action, "The repository changed meanwhile. Try again.");
    assert.deepEqual(h.memory.steps(), []); assert.equal(h.memory.draft("b.txt"), undefined);
  });
}

test("rename refuses a target edit while the index loads", async () => {
  const h = fixture();
  h.ports.ensureNativeTextIndex = async () => { h.memory.writeDraft(target.path, "newer"); return undefined; };
  assert.equal(await h.controller.moveFileTarget(target, "b.txt", "rename"), "The repository changed meanwhile. Try again.");
  assert.deepEqual(h.memory.steps(), []); assert.equal(h.memory.workspace.source(target.path), "newer");
});

test("folder rename refuses a file added to it while its files are listed", async () => {
  const h = fixture(false, { "folder/a.txt": "a" });
  const list = h.ports.branchFilesUnder.bind(h.ports);
  h.ports.branchFilesUnder = async folder => { h.memory.writeDraft("folder/new.txt", "new"); return list(folder); };
  assert.equal(await h.controller.moveFileTarget({ path: "folder", name: "folder", folder: true }, "renamed", "rename"), "The repository changed meanwhile. Try again.");
  assert.deepEqual(h.memory.steps(), []); assert.equal(h.memory.draft("renamed/a.txt"), undefined);
});

test("plain rename records one receipt; undo refuses an edit to the moved file", async () => {
  const h = fixture();
  assert.equal(await h.controller.moveFileTarget(target, "b.txt", "rename"), undefined);
  assert.deepEqual(h.memory.steps(), ["operation"]);
  h.memory.writeDraft("b.txt", "edited after rename");
  const draft = h.memory.draft("b.txt");
  assert.equal(h.memory.undo(), false); assert.ok(h.memory.refusals.length); assert.deepEqual(h.memory.draft("b.txt"), draft);
});

test("only a rename the person makes in Files reveals and focuses the file; an agent's rename leaves search and focus alone", async () => {
  const h = fixture();
  assert.equal(await h.controller.moveFileTarget(target, "b.txt", "rename"), undefined);
  assert.deepEqual(h.revealed, []);
  assert.deepEqual(h.focused, []);
  assert.equal(await h.controller.moveFileTarget({ path: "b.txt", name: "b.txt", folder: false }, "c.txt", "rename", { reveal: true }), undefined);
  assert.deepEqual(h.revealed, ["c.txt"]);
  assert.deepEqual(h.focused, ["c.txt"]);
});

test("an agent's delete moves no focus; the person's delete focuses what is left", async () => {
  const h = fixture();
  assert.equal(await h.controller.deleteFileTarget(target, undefined, true), undefined);
  assert.deepEqual(h.focused, []);
  const other = fixture();
  assert.equal(await other.controller.deleteFileTarget(target), undefined);
  assert.equal(other.focused.length, 1);
});

test("a person's delete focuses the row still showing the file, else the next row, else the one before, else its folder", async () => {
  const cases: [FileOperationsPorts["rowsBeside"], string[], string][] = [
    [() => ["b.txt", "0.txt"], ["a.txt", "b.txt", "0.txt"], "a.txt"],
    [() => ["b.txt", "0.txt"], ["b.txt", "0.txt"], "b.txt"],
    [() => ["b.txt", "0.txt"], ["0.txt"], "0.txt"],
    [() => [], [], "(files)"],
  ];
  for (const [rowsBeside, shown, expected] of cases) {
    const h = fixture();
    h.ports.rowsBeside = rowsBeside;
    h.ports.fileRow = path => shown.includes(path) ? { focus: () => h.focused.push(path) } : undefined;
    assert.equal(await h.controller.deleteFileTarget(target), undefined);
    assert.deepEqual(h.focused, [expected]);
  }
  const nested = fixture(false, { "folder/x.txt": "x" });
  nested.ports.fileRow = path => path === "folder" ? { focus: () => nested.focused.push(path) } : undefined;
  assert.equal(await nested.controller.deleteFileTarget({ path: "folder/x.txt", name: "x.txt", folder: false }), undefined);
  assert.deepEqual(nested.focused, ["folder"]);
  // A folder only new files were in goes with its last one: the nearest folder shown takes the focus.
  const deep = fixture(false, { "a/b/x.txt": "x" });
  deep.ports.fileRow = path => path === "a" ? { focus: () => deep.focused.push(path) } : undefined;
  assert.equal(await deep.controller.deleteFileTarget({ path: "a/b/x.txt", name: "x.txt", folder: false }), undefined);
  assert.deepEqual(deep.focused, ["a"]);
});

test("a person's rename or copy that finishes after another search was typed leaves that search and the focus alone", async () => {
  for (const action of ["rename", "copy"] as const) {
    const h = fixture();
    let search = "a";
    h.ports.filesSearch = () => search;
    const find = h.ports.findEntry.bind(h.ports);
    h.ports.findEntry = async path => { search = "other"; return find(path); };
    if (action === "rename") assert.equal(await h.controller.moveFileTarget(target, "b.txt", "rename", { reveal: true }), undefined);
    else await h.controller.duplicateFileTarget(target);
    assert.deepEqual(h.revealed, [], action);
    assert.deepEqual(h.focused, [], action);
  }
});

test("plain delete goes through the module and undoes as one step", async () => {
  const h = fixture();
  assert.equal(await h.controller.deleteFileTarget(target), undefined);
  assert.deepEqual(h.memory.steps(), ["operation"]); assert.equal(h.memory.draft("a.txt")?.deleted, true);
  assert.equal(h.memory.undo(), true); assert.equal(h.memory.workspace.source("a.txt"), "source");
});

for (const url of [false, true]) {
  test(`${url ? "URL choose" : "link-note ask"} move refuses a changed source while answering`, async () => {
    const h = fixture(true);
    let asked = 0;
    h.ports.confirmDialog = () => ({
      ask: async () => { asked++; h.memory.writeDraft(page.path, "changed"); return true; },
      choose: async () => { asked++; h.memory.writeDraft(page.path, "changed"); return { value: "go", option: false }; },
    });
    const error = await h.controller.moveFileTarget(page, url ? "renamed/index.html" : "about/page.txt", "rename");
    assert.equal(asked, 1); assert.match(error!, url ? /site changed while the Rename dialog was open/ : /repository changed meanwhile/);
    assert.deepEqual(h.memory.steps(), []);
  });
}

for (const change of ["edit", "branch"] as const) {
  test(`delete refuses a target ${change} while the index loads, before its dialog opens`, async () => {
    const h = fixture();
    let asked = 0;
    h.ports.ensureNativeTextIndex = async () => { if (change === "edit") h.memory.writeDraft(target.path, "newer"); else h.memory.setScope("lex/site@feature"); return undefined; };
    h.ports.confirmDialog = () => ({ ask: async () => { asked++; return true; }, choose: async () => ({ value: "go", option: false }) });
    assert.equal(await h.controller.deleteFileTarget(target), "The repository or source changed meanwhile. Try again.");
    assert.equal(asked, 0); assert.deepEqual(h.memory.steps(), []);
  });
}

test("delete refuses a dialog-time source edit with its existing message", async () => {
  const h = fixture();
  h.ports.confirmDialog = () => ({ ask: async () => { h.memory.writeDraft(target.path, "changed"); return true; }, choose: async () => ({ value: "go", option: false }) });
  assert.equal(await h.controller.deleteFileTarget(target), "The repository or source changed meanwhile. Try again.");
  assert.deepEqual(h.memory.steps(), []); assert.equal(h.memory.workspace.source(target.path), "changed");
});

for (const action of ["delete", "move", "url"] as const) {
  test(`cancelled ${action} announces cancellation even with a stale workspace`, async () => {
    const h = fixture(action === "url");
    h.ports.confirmDialog = () => ({ ask: async () => { h.memory.bumpGeneration(); return false; }, choose: async () => { h.memory.bumpGeneration(); return { value: undefined, option: false }; } });
    if (action === "delete") assert.equal(await h.controller.deleteFileTarget(target), "Cancelled.");
    else if (action === "url") assert.equal(await h.controller.moveFileTarget(page, "renamed/index.html", "rename"), undefined);
    else {
      // No link note in a plain repository: supply a native page losing its URL.
      const native = fixture(true);
      native.ports.confirmDialog = () => ({ ask: async question => {
        assert.equal(question.title, "Move about/index.html to page.txt?");
        assert.match(question.notes[0], /Its URL changes/);
        native.memory.bumpGeneration(); return false;
      }, choose: async () => { assert.fail("a plain move uses ask, not choose"); } });
      assert.equal(await native.controller.moveFileTarget(page, "page.txt", "move"), undefined);
      assert.match(native.memory.announced.at(-1)!, /Cancelled moving/); assert.deepEqual(native.memory.steps(), []);
      assert.equal(native.memory.source(page.path), "<h1>About</h1>");
      assert.equal(native.memory.workspace.exists("page.txt"), false);
      assert.equal(native.memory.draft(page.path), undefined);
      return;
    }
    assert.match(h.memory.announced.at(-1)!, /Cancelled/); assert.deepEqual(h.memory.steps(), []); assert.deepEqual(h.errors, []);
    const path = action === "url" ? page.path : target.path;
    assert.equal(h.memory.draft(path), undefined);
    assert.equal(h.memory.workspace.exists(path), true);
    assert.equal(h.memory.workspace.exists("renamed/index.html"), false);
  });
}

test("duplicate refuses a repository switch before making its draft copy", async () => {
  const h = fixture(), original = h.ports.findEntry.bind(h.ports);
  h.ports.findEntry = async path => { h.memory.bumpGeneration(); return original(path); };
  await h.controller.duplicateFileTarget(target);
  assert.equal(h.copied(), 0); assert.match(h.refused[0], /repository changed meanwhile/);
});

test("duplicate stays a draft copy outside operation history, and the copy is revealed and focused", async () => {
  const h = fixture(); await h.controller.duplicateFileTarget(target);
  assert.equal(h.copied(), 1); assert.deepEqual(h.memory.steps(), []);
  assert.equal(h.revealed.length, 1); assert.deepEqual(h.focused, h.revealed);
});

test("duplicate refreshes and reveals its saved copy while old draft recovery is incomplete", async () => {
  const h = fixture(), data = new Map([["astro-site-editor:draft:v1:damaged", "{"]]);
  const store = new DraftStore({
    getItem: key => data.get(key) ?? null, setItem: (key, value) => { data.set(key, value); },
    removeItem: key => { data.delete(key); }, key: index => [...data.keys()][index] ?? null,
    get length() { return data.size; },
  }, memoryDrafts());
  await store.load(h.memory.scope.account, () => import("../src/drafts-recovery.ts"));
  h.ports.draftStore = () => store;
  h.ports.duplicateFile = (scope, file, path) => store.save({ ...scope, version: 1, path,
    baseSha: null, original: "", content: file.text ?? "", updatedAt: 1 });
  let refreshed = 0;
  h.ports.afterFileChanges = () => { refreshed++; };
  await h.controller.duplicateFileTarget(target);
  await store.flush();
  assert.equal(refreshed, 1);
  assert.deepEqual(h.errors, []);
  assert.deepEqual(h.revealed, ["a-copy.txt"]);
  assert.equal(store.get(h.memory.scope, "a-copy.txt")?.content, "source");
  assert.match(store.notice!, /Some drafts could not be recovered/);
});

test("a changed file list refuses a URL move", async () => {
  const h = fixture(true);
  h.ports.confirmDialog = () => ({ ask: async () => true, choose: async () => { h.memory.writeDraft("new.txt", "new"); return { value: "go", option: false }; } });
  assert.match((await h.controller.moveFileTarget(page, "new/index.html", "rename"))!, /site changed/);
  assert.deepEqual(h.memory.steps(), []);
});

test("asset in use refuses deletion", async () => {
  const h = fixture(true); h.memory.typeInto("index.html", '<link rel="stylesheet" href="/style.css">');
  let asked = 0;
  h.ports.confirmDialog = () => ({ ask: async () => { asked++; return true; }, choose: async () => ({ value: "go", option: false }) });
  const message = "style.css is used by index.html. Remove or replace those references first; nothing was deleted.";
  assert.equal(await h.controller.deleteFileTarget({ path: "style.css", name: "style.css", folder: false }), message);
  assert.deepEqual(h.refused, [message]);
  assert.deepEqual(h.errors, [message]);
  assert.equal(asked, 0);
  assert.equal(h.memory.workspace.exists("style.css"), true);
  assert.equal(h.memory.draft("style.css"), undefined);
  assert.deepEqual(h.memory.steps(), []);
});

test("with no file open a plain rename opens the file where it went, whose Undo takes it back; a delete has no step", async () => {
  const h = fixture(); h.memory.close();
  assert.equal(await h.controller.moveFileTarget(target, "b.txt", "rename"), undefined);
  assert.deepEqual([h.memory.workspace.exists("a.txt"), h.memory.workspace.source("b.txt")], [false, "source"]);
  assert.equal(h.memory.openFile(), "b.txt");
  assert.deepEqual(h.memory.steps(), ["operation"]);
  assert.equal(h.memory.undo(), true, h.memory.refusals.join(" "));
  assert.deepEqual([h.memory.workspace.source("a.txt"), h.memory.workspace.exists("b.txt")], ["source", false]);
  assert.equal(h.memory.announced.at(-1), "Undid renaming a.txt to b.txt.");

  const plain = fixture(); plain.memory.close();
  assert.equal(await plain.controller.deleteFileTarget(target), undefined);
  assert.equal(plain.memory.workspace.exists("a.txt"), false);
  assert.deepEqual(plain.memory.steps(), []);
});

test("with no file open, a file opened while a plain rename reads the branch refuses it", async () => {
  const h = fixture(); h.memory.close();
  const hold = h.memory.holdBranchRead();
  const renaming = h.controller.moveFileTarget(target, "b.txt", "rename");
  await hold.reached;
  await h.memory.workspace.open("open.txt");
  hold.release();
  assert.equal(await renaming, "The repository changed meanwhile. Try again.");
  assert.deepEqual([h.memory.workspace.exists("a.txt"), h.memory.workspace.exists("b.txt"), h.memory.openFile()], [true, false, "open.txt"]);
  assert.deepEqual(h.memory.steps(), []);
});

test("with no file open, Undo of a plain rename refuses once the file changed", async () => {
  const h = fixture(); h.memory.close();
  await h.controller.moveFileTarget(target, "b.txt", "rename");
  h.memory.typeInto("b.txt", "edited");
  assert.equal(h.memory.undo(), false);
  assert.equal(h.memory.workspace.source("b.txt"), "edited");
});

test("restore expands current folder deletions and focuses the row", () => {
  const h = fixture();
  const draft = { ...h.memory.scope, version: 1 as const, path: "pages/a.html", baseSha: "sha", original: "", content: "", updatedAt: 1, deleted: true as const };
  h.ports.treeState = () => ({ changes: new Map(), deleted: new Map([[draft.path, draft], ["pages/b.html", { ...draft, path: "pages/b.html" }], ["other.html", { ...draft, path: "other.html" }]]), drafted: [] });
  h.controller.restoreFileTarget({ path: "pages", name: "pages", folder: true, gone: true });
  assert.deepEqual(h.restored, [["pages/a.html", "pages/b.html"]]); assert.deepEqual(h.focused, ["pages"]);
  h.controller.restoreFileTarget({ path: "other.html", name: "other.html", folder: false, gone: true });
  assert.deepEqual(h.restored[1], ["other.html"]);
});


test("native rename updates links and existing redirects as one step", async () => {
  const h = fixture(true, { "_redirects": "/old/ /about/ 301\n" });
  h.ports.confirmDialog = () => ({ ask: async () => true, choose: async () => ({ value: "go", option: true }) });
  assert.equal(await h.controller.moveFileTarget(page, "renamed/index.html", "rename"), undefined);
  assert.deepEqual(h.memory.steps(), ["operation"]);
  assert.match(h.memory.workspace.source("index.html")!, /href="\/renamed\/"/);
  assert.match(h.memory.workspace.source("_redirects")!, /\/old\/\s+\/renamed\//);
  assert.equal(h.memory.undo(), true); assert.equal(h.memory.workspace.source("_redirects"), "/old/ /about/ 301\n");
});

test("native rename creates absent redirects in its same step", async () => {
  const h = fixture(true);
  h.ports.confirmDialog = () => ({ ask: async () => true, choose: async () => ({ value: "go", option: true }) });
  assert.equal(await h.controller.moveFileTarget(page, "renamed/index.html", "rename"), undefined);
  assert.match(h.memory.workspace.source("_redirects")!, /\/about\/\s+\/renamed\//);
  assert.equal(h.memory.undo(), true); assert.equal(h.memory.workspace.source("_redirects"), undefined);
});

test("rename refuses source drift during redirects loading", async () => {
  const h = fixture(true);
  h.ports.readNativeRedirects = async () => { h.memory.writeDraft(page.path, "edited during redirects read"); return undefined; };
  assert.match((await h.controller.moveFileTarget(page, "renamed/index.html", "rename"))!, /site changed/);
  assert.deepEqual(h.memory.steps(), []);
});

test("asset rename rewrites stylesheet references in the same receipt", async () => {
  const h = fixture(true);
  h.memory.typeInto("index.html", '<link rel="stylesheet" href="/style.css">');
  assert.equal(await h.controller.moveFileTarget({ path: "style.css", name: "style.css", folder: false }, "new.css", "rename"), undefined);
  assert.match(h.memory.workspace.source("index.html")!, /href="\/new.css"/);
  assert.deepEqual(h.memory.steps(), ["operation"]); assert.equal(h.memory.undo(), true);
  assert.match(h.memory.workspace.source("index.html")!, /href="\/style.css"/);
});

test("restore uses the current deletions and defers focus to the next frame", () => {
  const h = fixture(), frames: (() => void)[] = [];
  const draft = { ...h.memory.scope, version: 1 as const, path: "pages/new.html", baseSha: "sha", original: "", content: "", updatedAt: 1, deleted: true as const };
  h.ports.requestAnimationFrame = callback => { frames.push(callback); };
  h.ports.treeState = () => ({ changes: new Map(), deleted: new Map([[draft.path, draft]]), drafted: [] });
  h.controller.restoreFileTarget({ path: "pages", name: "pages", folder: true, gone: true });
  assert.deepEqual(h.restored, [["pages/new.html"]]); assert.deepEqual(h.focused, []);
  frames[0](); assert.deepEqual(h.focused, ["pages"]);
});

const imageTarget = { path: "images/photo.webp", name: "photo.webp", folder: false };
const imageFamily = { "images/photo.webp": "main", "images/photo-480w.webp": "copy", "media/originals/photo.HEIC": "original" };

test("Files rename moves the family and rewrites srcset in one plan", async () => {
  const h = fixture(true, { ...imageFamily, "index.html": '<img src="/images/photo.webp" srcset="/images/photo-480w.webp 480w">' });
  assert.equal(await h.controller.moveFileTarget(imageTarget, "new/garden.webp", "rename"), undefined);
  for (const path of ["new/garden.webp", "new/garden-480w.webp", "media/originals/garden.HEIC"]) assert.ok(h.memory.workspace.exists(path));
  assert.match(h.memory.workspace.source("index.html")!, /garden-480w.webp 480w/);
  assert.deepEqual(h.memory.steps(), ["operation"]); assert.equal(h.memory.undo(), true);
  for (const path of Object.keys(imageFamily)) assert.ok(h.memory.workspace.exists(path));
});

test("Files delete removes the family in one plan and explains the members", async () => {
  const h = fixture(true, imageFamily); let notes: string[] = [];
  h.ports.confirmDialog = () => ({ ask: async question => { notes = question.notes ?? []; return true; }, choose: async () => ({ value: "go", option: false }) });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), undefined);
  assert.match(notes.join(" "), /1 smaller copy and 1 kept original/);
  for (const path of Object.keys(imageFamily)) assert.equal(h.memory.workspace.exists(path), false);
  const entry = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH)).removed![0];
  assert.equal(entry.path, imageTarget.path); assert.ok(entry.sha);
  assert.deepEqual(entry.family?.map(member => member.path), ["images/photo-480w.webp", "media/originals/photo.HEIC"]);
  assert.deepEqual(h.memory.steps(), ["operation"]); assert.equal(h.memory.undo(), true);
  assert.equal(h.memory.workspace.exists(MEDIA_RECORDS_PATH), false);
  for (const path of Object.keys(imageFamily)) assert.ok(h.memory.workspace.exists(path));
});

test("Files delete moves family records into Recently removed and Undo returns them", async () => {
  const records = { version: 2, collections: ["Work"], files: {
    [imageTarget.path]: { collections: ["Work"], alwaysKeep: true },
    "images/photo-480w.webp": { decorative: true },
  } };
  const h = fixture(true, { ...imageFamily, [MEDIA_RECORDS_PATH]: JSON.stringify(records) });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), undefined);
  const after = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH));
  assert.deepEqual(after.removed![0].record, records.files[imageTarget.path]);
  assert.deepEqual(after.removed![0].family![0].record, { decorative: true });
  assert.equal(Object.keys(after.files).length, 0); assert.deepEqual(h.memory.steps(), ["operation"]);
  assert.equal(h.memory.undo(), true); assert.deepEqual(JSON.parse(h.memory.workspace.source(MEDIA_RECORDS_PATH)!), records);
});

test("a family back through Files Restore keeps every member's records on the next Files delete", async () => {
  const records = { version: 2, collections: ["Work"], files: {
    [imageTarget.path]: { collections: ["Work"] }, "images/photo-480w.webp": { alwaysKeep: true }, "media/originals/photo.HEIC": { collections: ["Work"] },
  } };
  const h = fixture(true, { ...imageFamily, "images/other.webp": "other", [MEDIA_RECORDS_PATH]: JSON.stringify(records) });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), undefined);
  // Files' Restore: the deletions go, the records draft stays.
  for (const [path, text] of Object.entries(imageFamily)) h.memory.writeDraft(path, text);
  assert.equal(await h.controller.deleteFileTarget({ path: "images/other.webp", name: "other.webp", folder: false }), undefined);
  const after = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH));
  for (const [path, record] of Object.entries(records.files)) assert.deepEqual(after.files[path], record);
  assert.deepEqual(after.removed?.map(entry => entry.path), ["images/other.webp"]);
});

test("Files delete keeps browser copies of unsaved family members once Delete is confirmed", async () => {
  const h = fixture(true, imageFamily);
  const uploads = memoryUploadBytes(), removed = memoryUploadBytes();
  h.ports.removalStores = () => ({ uploads, removed });
  const drafts = h.ports.draftStore.bind(h.ports);
  h.ports.draftStore = () => Object.assign(drafts(), { get: (_: unknown, path: string) => h.memory.draft(path) });
  // An unsaved responsive copy held as text, and an unsaved upload whose bytes only this browser has.
  h.memory.writeDraft("images/photo-960w.webp", "unsaved copy");
  h.memory.writeDraft("images/photo-1600w.webp", "");
  Object.assign(h.memory.draft("images/photo-1600w.webp")!, { opaque: true, sourceSha: "upload-sha", upload: { size: 6, type: "image/webp" } });
  await uploads.put(uploadKey(h.memory.scope, "upload-sha"), new Blob(["upload"]));
  let asked = false;
  h.ports.confirmDialog = () => ({ ask: async () => { asked = true; assert.equal(removed.map.size, 0); return true; }, choose: async () => ({ value: "go", option: false }) });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), undefined);
  assert.ok(asked);
  const entry = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH)).removed![0];
  const member = (path: string) => entry.family!.find(item => item.path === path)!;
  assert.equal(member("images/photo-960w.webp").browserKey, `removed:${new Date().toISOString().slice(0, 10)}:${await gitBlobSha(new TextEncoder().encode("unsaved copy"))}`);
  assert.equal(await removed.map.get(member("images/photo-960w.webp").browserKey!)!.text(), "unsaved copy");
  assert.equal(await removed.map.get(member("images/photo-1600w.webp").browserKey!)!.text(), "upload");
  assert.ok(member("images/photo-480w.webp").sha);
});

test("Files delete cancelled keeps no browser copies", async () => {
  const h = fixture(true, imageFamily);
  const removed = memoryUploadBytes();
  h.ports.removalStores = () => ({ uploads: memoryUploadBytes(), removed });
  h.memory.writeDraft("images/photo-960w.webp", "unsaved copy");
  h.ports.confirmDialog = () => ({ ask: async () => false, choose: async () => ({ value: undefined, option: false }) });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), "Cancelled.");
  assert.equal(removed.map.size, 0); assert.equal(h.memory.workspace.exists(MEDIA_RECORDS_PATH), false);
});

test("Files delete records a kept original of any format with its family", async () => {
  const h = fixture(true, { "images/photo.webp": "main", "media/originals/photo.tiff": "original" });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), undefined);
  const entry = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH)).removed![0];
  assert.equal(entry.path, imageTarget.path);
  assert.deepEqual(entry.family?.map(member => member.path), ["media/originals/photo.tiff"]);
  assert.ok(entry.family?.[0].sha);
});

test("Files media delete refuses malformed or unreadable records", async () => {
  for (const unreadable of [false, true]) {
    const h = fixture(true, { ...imageFamily, [MEDIA_RECORDS_PATH]: "malformed" });
    const source = h.memory.workspace.source.bind(h.memory.workspace);
    if (unreadable) h.memory.workspace.source = path => path === MEDIA_RECORDS_PATH ? undefined : source(path);
    assert.match(await h.controller.deleteFileTarget(imageTarget) ?? "", /media.json/);
    assert.deepEqual(h.memory.steps(), []); assert.ok(h.memory.workspace.exists(imageTarget.path));
  }
});

test("taken family destination refuses the whole Files rename", async () => {
  const h = fixture(true, { ...imageFamily, "images/garden-480w.webp": "taken" });
  assert.match((await h.controller.moveFileTarget(imageTarget, "images/garden.webp", "rename"))!, /is taken. Try images\/garden-2.webp/);
  assert.deepEqual(h.memory.steps(), []); assert.ok(h.memory.workspace.exists(imageTarget.path));
});

test("a used copy blocks Files family delete", async () => {
  const h = fixture(true, { ...imageFamily, "index.html": '<img src="/images/photo-480w.webp">' });
  assert.ok(await h.controller.deleteFileTarget(imageTarget));
  assert.deepEqual(h.memory.steps(), []);
});

test("moving a copy alone leaves its main and original", async () => {
  const h = fixture(true, imageFamily);
  assert.equal(await h.controller.moveFileTarget({ path: "images/photo-480w.webp", name: "photo-480w.webp", folder: false }, "images/copy.webp", "move"), undefined);
  assert.ok(h.memory.workspace.exists(imageTarget.path)); assert.ok(h.memory.workspace.exists("media/originals/photo.HEIC"));
});

test("Restore on a deleted main brings back its deleted family, not members renamed away", () => {
  const h = fixture(true);
  const draft = { ...h.memory.scope, version: 1 as const, path: "", baseSha: "sha", original: "", content: "", updatedAt: 1, deleted: true as const };
  const gone = (path: string, movedTo?: string) => [path, { ...draft, path, ...(movedTo ? { movedTo } : {}) }] as const;
  h.ports.treeState = () => ({ changes: new Map(), drafted: [], deleted: new Map([
    gone("images/photo.webp"), gone("images/photo-480w.webp"), gone("media/originals/photo.HEIC"),
    gone("images/photo-960w.webp", "images/kept-960w.webp"), gone("images/other-480w.webp"),
  ]) });
  h.controller.restoreFileTarget({ ...imageTarget, gone: true });
  assert.deepEqual(h.restored, [["images/photo.webp", "images/photo-480w.webp", "media/originals/photo.HEIC"]]);
});

for (const keep of [undefined, false, true]) test(`Files media rename rewrites all text, follows records, forwarding ${keep}, one Undo without a page`, async () => {
  const h = fixture(true, {
    "images/a.webp": "binary", "images/a-480.webp": "copy",
    "app.js": 'const image = "/images/a.webp";',
    ".editor/media.json": '{"version":2,"collections":["Travel"],"files":{"images/a.webp":{"alwaysKeep":true,"collections":["Travel"],"description":{"text":"Tram"}}}}',
  });
  h.memory.close();
  assert.equal(await h.controller.moveFileTarget({ path: "images/a.webp", name: "a.webp", folder: false }, "other/garden.webp", "move", { keepOldAddress: keep }), undefined);
  assert.equal(h.memory.workspace.source("app.js"), 'const image = "/other/garden.webp";');
  assert.equal(h.memory.workspace.source("_redirects"), keep === false ? undefined : '/images/a.webp /other/garden.webp 301\n/images/a-480.webp /other/garden-480.webp 301\n');
  const records = JSON.parse(h.memory.workspace.source(".editor/media.json")!);
  assert.equal(records.files["other/garden.webp"].alwaysKeep, true);
  assert.deepEqual(records.files["other/garden.webp"].collections, ["Travel"]);
  assert.equal(records.files["other/garden.webp"].description.text, "Tram");
  assert.deepEqual(h.memory.steps(), ["operation"]);
  assert.equal(h.memory.undo(), true);
  assert.equal(h.memory.workspace.source("app.js"), 'const image = "/images/a.webp";');
  assert.equal(h.memory.workspace.source("_redirects"), undefined);
  assert.equal(await h.memory.redo(), true);
  assert.equal(h.memory.workspace.source("app.js"), 'const image = "/other/garden.webp";');
});

test("a wider text read outside the preview baseline stays proved through structural Undo and Redo", async () => {
  const h = fixture(true, { "images/a.webp": "binary", "images/untouched.svg": '<svg/>', "notes.md": 'No image mentions.' });
  const base = h.memory.workspace.base.bind(h.memory.workspace);
  h.memory.workspace.base = path => ["images/untouched.svg", "notes.md"].includes(path) ? undefined : base(path);
  assert.equal(await h.controller.moveFileTarget({ path: "images/a.webp", name: "a.webp", folder: false }, "images/b.webp", "rename"), undefined);
  assert.equal(h.memory.undo(), true);
  assert.equal(h.memory.redo(), true);
  h.memory.writeDraft("notes.md", "Changed meanwhile");
  assert.equal(h.memory.undo(), false);
});

test("Files rename of a font is a plain file rename: no media tidying of its name", async () => {
  const h = fixture(true, { "fonts/Inter-Bold.woff2": "binary", "app.js": 'const font = "/fonts/Inter-Bold.woff2";' });
  assert.equal(await h.controller.moveFileTarget({ path: "fonts/Inter-Bold.woff2", name: "Inter-Bold.woff2", folder: false }, "fonts/Inter SemiBold.woff2", "rename"), undefined);
  assert.ok(h.memory.workspace.exists("fonts/Inter SemiBold.woff2"));
  assert.equal(h.memory.workspace.source("_redirects"), undefined);
});

test("Files rename of a media file tidies any language and suggests a free name for a taken one", async () => {
  const h = fixture(true, { ...imageFamily, "images/my-photo.webp": "taken" });
  assert.match(h.controller.fileMoveProblem(imageTarget, "images/my-photo.webp", "rename")!, /images\/my-photo.webp is taken. Try images\/my-photo-2.webp/);
  assert.equal(h.controller.fileMoveProblem(imageTarget, "images/京都.webp", "rename"), undefined);
  assert.equal(await h.controller.moveFileTarget(imageTarget, "images/Kyoto Night 京都!.webp", "rename"), undefined);
  assert.ok(h.memory.workspace.exists("images/kyoto-night-京都.webp"));
});

test("agent delete_file refuses kept families and folders, while the user's Files delete still works", async () => {
  for (const kept of ["images/photo.webp", "images/photo-480w.webp", "media/originals/photo.tiff"]) {
    for (const folder of [false, true]) {
      const h = fixture(true, { ...imageFamily, "media/originals/photo.tiff": "original",
        [MEDIA_RECORDS_PATH]: JSON.stringify({ version: 2, collections: [], files: { [kept]: { alwaysKeep: true } } }) });
      const target = folder ? { path: "images", name: "images", folder: true } : imageTarget;
      assert.match(await h.controller.deleteFileTarget(target, undefined, true) ?? "", /Always keep/);
      assert.deepEqual(h.memory.steps(), []); assert.ok(h.memory.workspace.exists(imageTarget.path));
      assert.equal(await h.controller.deleteFileTarget(target), undefined);
      assert.equal(h.memory.steps().length, 1);
    }
  }
});

test("agent delete_file still protects Always keep after a Files Restore outside Media", async () => {
  const records = { version: 2, collections: [], files: { "images/photo-480w.webp": { alwaysKeep: true } } };
  const h = fixture(true, { ...imageFamily, [MEDIA_RECORDS_PATH]: JSON.stringify(records) });
  assert.equal(await h.controller.deleteFileTarget(imageTarget), undefined);
  for (const [path, text] of Object.entries(imageFamily)) h.memory.writeDraft(path, text);
  assert.match(await h.controller.deleteFileTarget(imageTarget, undefined, true) ?? "", /Always keep/);
  assert.equal(h.memory.steps().length, 1);
  assert.ok(h.memory.workspace.exists(imageTarget.path));
});

test("agent delete_file protects an Always keep TIFF directly and through its folder; Lex can delete both", async () => {
  for (const folder of [false, true]) {
    const path = "images/scan.tiff";
    const h = fixture(true, { [path]: "scan", [MEDIA_RECORDS_PATH]: JSON.stringify({
      version: 2, collections: [], files: { [path]: { alwaysKeep: true } },
    }) });
    const target = { path: folder ? "images" : path, name: folder ? "images" : "scan.tiff", folder };
    assert.match(await h.controller.deleteFileTarget(target, undefined, true) ?? "", /scan.tiff.*Always keep/);
    assert.deepEqual(h.memory.steps(), []);
    assert.ok(h.memory.workspace.exists(path));
    assert.equal(await h.controller.deleteFileTarget(target), undefined);
    assert.equal(h.memory.workspace.exists(path), false);
    assert.deepEqual(h.memory.steps(), ["operation"]);
  }
});

test("agent delete_file expands copies, originals and partial folders into one recoverable family", async () => {
  const { planRestore, removedToday } = await import("../src/page-builder/recently-removed");
  for (const path of ["images/photo-480w.webp", "media/originals/photo.HEIC", "images"]) {
    const h = fixture(true, imageFamily), folder = path === "images";
    assert.equal(await h.controller.deleteFileTarget({ path, name: path, folder }, undefined, true), undefined);
    const records = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH));
    assert.equal(records.removed?.length, 1);
    const entry = records.removed![0];
    assert.equal(entry.path, imageTarget.path);
    assert.deepEqual(new Set([entry.path, ...entry.family!.map(member => member.path)]), new Set(Object.keys(imageFamily)));
    for (const member of Object.keys(imageFamily)) assert.equal(h.memory.workspace.exists(member), false);
    const plan = planRestore(records, { path: entry.path, id: entry.sha! }, h.memory.files(), removedToday(Date.now()));
    assert.deepEqual(new Set(plan.members.map(member => member.path)), new Set(Object.keys(imageFamily)));
    const outcome = await h.ports.edits.run(r => {
      r.source(MEDIA_RECORDS_PATH);
      for (const member of plan.members) r.exists(member.path);
      return {
        creates: plan.members.map(member => ({ path: member.path, content: new Map(Object.entries(imageFamily)).get(member.path)! })),
        edits: new Map([[MEDIA_RECORDS_PATH, JSON.stringify(plan.records)]]),
        done: "Restored family.", undone: "Undid restoring family.",
      };
    });
    assert.ok(outcome.ok);
    for (const member of Object.keys(imageFamily)) assert.ok(h.memory.workspace.exists(member));
    assert.deepEqual(h.memory.steps(), ["operation", "operation"]);
    assert.equal(h.memory.undo(), true);
    for (const member of Object.keys(imageFamily)) assert.equal(h.memory.workspace.exists(member), false);
    assert.equal(h.memory.undo(), true);
    for (const member of Object.keys(imageFamily)) assert.ok(h.memory.workspace.exists(member));
  }
});

test("agent delete_file checks uses outside a partial-family folder before removing anything", async () => {
  const h = fixture(true, { ...imageFamily, "index.html": '<img src="/media/originals/photo.HEIC">' });
  assert.match(await h.controller.deleteFileTarget({ path: "images", name: "images", folder: true }, undefined, true) ?? "", /index.html/);
  assert.deepEqual(h.memory.steps(), []);
  for (const member of Object.keys(imageFamily)) assert.ok(h.memory.workspace.exists(member));
});

test("Files delete of a video names and keeps its still and unsaved subtitles, so Restore brings back all three", async () => {
  const video = { "media/videos/clip.mp4": "mp4", "media/videos/clip.webp": "webp", "media/videos/clip.vtt": "WEBVTT" };
  const h = fixture(true, video);
  const removed = memoryUploadBytes();
  h.ports.removalStores = () => ({ uploads: memoryUploadBytes(), removed });
  const drafts = h.ports.draftStore.bind(h.ports);
  h.ports.draftStore = () => Object.assign(drafts(), { get: (_: unknown, path: string) => h.memory.draft(path) });
  h.memory.writeDraft("media/videos/clip.vtt", "WEBVTT\n\nunsaved");
  let notes: string[] = [];
  h.ports.confirmDialog = () => ({ ask: async (options: { notes: string[] }) => { notes = options.notes; return true; }, choose: async () => ({ value: "go", option: false }) });
  assert.equal(await h.controller.deleteFileTarget({ path: "media/videos/clip.mp4", name: "clip.mp4", folder: false }), undefined);
  assert.equal(notes[0], "Its still picture and subtitles file are deleted with it.");
  const entry = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH)).removed![0];
  assert.equal(entry.path, "media/videos/clip.mp4");
  assert.deepEqual(entry.family!.map(item => item.path).sort(), ["media/videos/clip.vtt", "media/videos/clip.webp"]);
  const subtitles = entry.family!.find(item => item.path === "media/videos/clip.vtt")!;
  assert.equal(await removed.map.get(subtitles.browserKey!)!.text(), "WEBVTT\n\nunsaved");
});


test("lazy file actions refuse a generation change before their chunk arrives", async () => {
  const module = await import("../src/controllers/file-operations-controller");
  for (const action of ["moveFileTarget", "deleteFileTarget", "duplicateFileTarget", "targetFiles"] as const) {
    const f = fixture();
    const held = deferred<typeof module>();
    let created = 0, reads = 0;
    f.ports.findEntry = async () => { reads++; return undefined; };
    const controller = createLazyFileOperationsController(f.ports, () => held.promise);
    const target = { path: "a.txt", name: "a.txt", folder: false };
    const pending = action === "moveFileTarget" ? controller.moveFileTarget(target, "b.txt", "rename")
      : action === "deleteFileTarget" ? controller.deleteFileTarget(target)
      : action === "duplicateFileTarget" ? controller.duplicateFileTarget(target)
      : controller.targetFiles(target, true);
    f.memory.bumpGeneration();
    held.resolve({ ...module, createFileOperationsController: (...args) => { created++; return module.createFileOperationsController(...args); } });
    await pending;
    assert.equal(reads, 0, action);
    assert.equal(f.memory.source("a.txt"), "source", action);
    assert.equal(f.copied(), 0, action);
    assert.equal(created, 1);
  }
});

test("lazy file validation and Restore need no action chunk", () => {
  const f = fixture();
  let loads = 0;
  const controller = createLazyFileOperationsController(f.ports, () => { loads++; throw new Error("unexpected load"); });
  assert.match(controller.moveProblem({ path: "a.txt", name: "a.txt", folder: false }, "open.txt", "rename")!, /already exists/);
  controller.restoreFileTarget({ path: "a.txt", name: "a.txt", folder: false });
  assert.deepEqual(f.restored, [["a.txt"]]);
  assert.equal(loads, 0);
});


test("a person's first rename or copy keeps a search typed while its action chunk loads", async () => {
  const module = await import("../src/controllers/file-operations-controller");
  for (const action of ["rename", "copy"] as const) {
    const f = fixture(), held = deferred<typeof module>();
    let search = "a";
    f.ports.filesSearch = () => search;
    const controller = createLazyFileOperationsController(f.ports, () => held.promise);
    const pending = action === "rename" ? controller.moveFileTarget(target, "b.txt", "rename", { reveal: true }) : controller.duplicateFileTarget(target);
    search = "other";
    held.resolve(module);
    await pending;
    assert.deepEqual(f.revealed, [], action);
    assert.deepEqual(f.focused, [], action);
  }
});

test("lazy file actions retain the target draft proof from before their chunk load", async () => {
  const module = await import("../src/controllers/file-operations-controller");
  for (const action of ["move", "delete"] as const) {
    const f = fixture(), held = deferred<typeof module>();
    let asked = 0;
    f.ports.confirmDialog = () => ({ ask: async () => { asked++; return true; }, choose: async () => undefined });
    const controller = createLazyFileOperationsController(f.ports, () => held.promise);
    const target = { path: "a.txt", name: "a.txt", folder: false };
    const pending = action === "move" ? controller.moveFileTarget(target, "b.txt", "rename") : controller.deleteFileTarget(target);
    f.memory.writeDraft("a.txt", "newer edit");
    held.resolve(module);
    assert.match((await pending)!, /changed meanwhile/);
    assert.equal(asked, 0);
    assert.equal(f.memory.source("a.txt"), "newer edit");
    if (action === "delete") assert.match(f.errors[0], /repository or source changed meanwhile/);
  }
});


test("lazy Delete keeps the source-change notice when the same branch resyncs", async () => {
  const f = fixture(), held = deferred<typeof import("../src/controllers/file-operations-controller")>();
  const controller = createLazyFileOperationsController(f.ports, () => held.promise);
  const pending = controller.deleteFileTarget({ path: "a.txt", name: "a.txt", folder: false });
  f.memory.bumpGeneration();
  held.resolve(await import("../src/controllers/file-operations-controller"));
  assert.equal(await pending, "The repository or source changed meanwhile. Try again.");
  assert.deepEqual(f.errors, ["The repository or source changed meanwhile. Try again."]);
});

test("lazy Files actions refuse what needs no GitHub at once, without the chunk or the index", async () => {
  const f = fixture(true);
  let loads = 0, indexed = 0;
  f.ports.ensureNativeTextIndex = async () => { indexed++; return undefined; };
  const controller = createLazyFileOperationsController(f.ports, () => { loads++; return new Promise(() => {}); });
  const home = { path: "index.html", name: "index.html", folder: false };
  const refusal = await controller.deleteFileTarget(home);
  assert.ok(refusal);
  assert.deepEqual(f.errors, [refusal]);
  assert.deepEqual(f.refused, [refusal]);
  assert.equal(await controller.deleteFileTarget({ ...home, path: "gone.html", name: "gone.html", gone: true }), "gone.html is deleted already.");
  assert.match((await controller.moveFileTarget({ path: "style.css", name: "style.css", folder: false }, "about", "rename"))!, /already exists/);
  assert.equal(await controller.moveFileTarget({ path: "style.css", name: "style.css", folder: false }, "style.css", "rename"), undefined);
  await controller.duplicateFileTarget({ path: "about", name: "about", folder: true });
  assert.equal(loads, 0);
  assert.equal(indexed, 0);
});

test("Files-tab page moves note that GitHub Pages will not forward the old URL, only on GitHub Pages", async () => {
  const note = "GitHub Pages doesn't forward old addresses, so links to the old one will stop working.";
  for (const [label, extra, shown] of [
    ["github.io", { ".editor/config.json": '{ "site": { "url": "https://lex.github.io/site/" } }' }, true],
    ["root CNAME", { CNAME: "example.com\n", ".editor/config.json": '{ "site": { "url": "https://example.com/" } }' }, true],
    ["neither", { ".editor/config.json": '{ "site": { "url": "https://example.com/" } }' }, false],
  ] as const) {
    const h = fixture(true, extra);
    let notes: string[] = [], offered = false;
    h.ports.confirmDialog = () => ({ ask: async () => true, choose: async (options: { notes?: string[]; option?: unknown }) => { notes = options.notes ?? []; offered = Boolean(options.option); return { value: undefined, option: false }; } });
    await h.controller.moveFileTarget(page, "renamed/index.html", "rename");
    assert.ok(offered, `${label}: the keep-old-URL choice is offered`);
    assert.equal(notes.includes(note), shown, label);
  }
});

for (const action of ["move", "delete"] as const) {
  test(`${action} keeps its generation proof through every awaited port, including targetFiles`, async () => {
    const points = await forEachAwait(race => {
      const h = fixture();
      const index = h.ports.ensureNativeTextIndex.bind(h.ports);
      const find = h.ports.findEntry.bind(h.ports);
      const pathProblem = h.ports.branchPathProblem.bind(h.ports);
      h.ports.ensureNativeTextIndex = race.port("ensureNativeTextIndex", () => index());
      h.ports.findEntry = race.port("findEntry in targetFiles", path => find(path));
      h.ports.branchPathProblem = race.port("branchPathProblem", path => pathProblem(path));
      h.ports.confirmDialog = () => ({ ask: race.port("confirm", async () => true), choose: async () => ({ value: "go", option: false }) });
      const done = action === "move" ? h.controller.moveFileTarget(target, "b.txt", "move") : h.controller.deleteFileTarget(target);
      return { ...h, done };
    }, h => { h.memory.bumpGeneration(); }, async h => {
      assert.equal(await h.done, action === "move" ? "The repository changed meanwhile. Try again." : "The repository or source changed meanwhile. Try again.");
      assert.equal(h.memory.source(target.path), "source");
      assert.equal(h.memory.draft(target.path), undefined);
      assert.equal(h.memory.workspace.exists("b.txt"), false);
      assert.deepEqual(h.memory.steps(), []);
    });
    assert.equal(points, 3);
  });

  for (const change of ["target draft", "file list"] as const) {
    test(`${action} proves the click's ${change} before invoking its plan`, async () => {
      const h = fixture();
      const run = h.ports.edits.run.bind(h.ports.edits);
      let plans = 0, asked = 0;
      h.ports.edits.run = (plan, options) => {
        // Change just before planning, after the controller has captured its proofs.
        h.memory.writeDraft(change === "target draft" ? target.path : "new.txt", "newer");
        return run(r => { plans++; return plan(r); }, options);
      };
      h.ports.confirmDialog = () => ({ ask: async () => { asked++; return true; }, choose: async () => ({ value: "go", option: false }) });
      const error = action === "move" ? await h.controller.moveFileTarget(target, "b.txt", "move") : await h.controller.deleteFileTarget(target);
      assert.equal(error, action === "move" ? "The repository changed meanwhile. Try again." : "The repository or source changed meanwhile. Try again.");
      assert.equal(plans, 0);
      assert.equal(asked, 0);
      assert.deepEqual(h.memory.steps(), []);
      assert.equal(h.memory.workspace.exists("b.txt"), false);
      assert.equal(h.memory.source(target.path), change === "target draft" ? "newer" : "source");
      if (change === "file list") assert.equal(h.memory.source("new.txt"), "newer");
    });
  }
}

test("confirming a plain move's link-note dialog moves once and Undo restores the file", async () => {
  const h = fixture(true);
  const questions: { title: string; notes: string[]; action: string }[] = [];
  h.ports.confirmDialog = () => ({
    ask: async question => { questions.push(question); return true; },
    choose: async () => { assert.fail("a plain move uses ask, not choose"); },
  });
  // The person's move in Files (`reveal`): the moved file takes the focus.
  assert.equal(await h.controller.moveFileTarget(page, "page.txt", "move", { reveal: true }), undefined);
  assert.equal(questions.length, 1);
  assert.equal(questions[0].title, "Move about/index.html to page.txt?");
  assert.equal(questions[0].action, "Move");
  assert.equal(questions[0].notes[0], "Its URL changes. 1 page links to /about/; those links are not updated.");
  assert.equal(h.memory.workspace.exists(page.path), false);
  assert.equal(h.memory.source("page.txt"), "<h1>About</h1>");
  assert.deepEqual(h.memory.steps(), ["operation"]);
  assert.deepEqual(h.focused, ["page.txt"]);
  assert.equal(h.memory.undo(), true);
  assert.equal(h.memory.source(page.path), "<h1>About</h1>");
  assert.equal(h.memory.workspace.exists("page.txt"), false);
});

test("a move refuses an asset-reference rewrite error without changing either file", async () => {
  const css = 'body { background: url("images/photo.webp"); }';
  const h = fixture(true, { "style.css": css, "images/photo.webp": "binary" });
  assert.equal(await h.controller.moveFileTarget({ path: "style.css", name: "style.css", folder: false }, "styles/site.css", "move"),
    "style.css refers to images/photo.webp by a relative path, which would point elsewhere after the move. Use a path from the site root in it first; nothing was moved.");
  assert.equal(h.memory.source("style.css"), css);
  assert.equal(h.memory.workspace.exists("styles/site.css"), false);
  assert.equal(h.memory.source("images/photo.webp"), "binary");
  assert.equal(h.memory.draft("style.css"), undefined);
  assert.deepEqual(h.memory.steps(), []);
});

test("a move under a file is refused, the file named, at once and without the chunk", async () => {
  for (const depth of ["notes.html/a.html", "notes.html/deep/a.html"]) {
    const h = fixture(false, { "a.html": "<h1>A</h1>", "notes.html": "<h1>Notes</h1>" });
    const source = { path: "a.html", name: "a.html", folder: false };
    assert.equal(await h.controller.moveFileTarget(source, depth, "move"), "notes.html is a file, so nothing can go in it.");
    const lazy = createLazyFileOperationsController(h.ports, () => { throw new Error("unexpected load"); });
    assert.equal(await lazy.moveFileTarget(source, depth, "move"), "notes.html is a file, so nothing can go in it.");
    assert.deepEqual(h.memory.steps(), []);
  }
});

test("an agent deleting a mixed folder respects a kept main or external original and groups only its media for restore", async () => {
  const main = "images/photo.webp", copy = "images/photo-480w.webp", note = "images/note.txt";
  const target = { path: "images", name: "images", folder: true };
  const original = "media/originals/photo.HEIC";
  for (const kept of [main, original, undefined]) {
    const records = { version: 2, collections: [], files: kept ? { [kept]: { alwaysKeep: true } } : {} };
    const h = fixture(true, { ...imageFamily, [note]: "note", [MEDIA_RECORDS_PATH]: JSON.stringify(records) });
    if (kept) {
      // The planner also protects the family before the controller expands a copy to its main.
      const { filesRemovalPlan } = await import("../src/page-builder/media-file-removal");
      const partial = await filesRemovalPlan(h.ports, h.ports.edits.peek, [{ path: copy }, { path: note }], h.ports.edits.stamp(), undefined, true);
      assert.ok("refuse" in partial);
      assert.match(partial.refuse, /Always keep/);
    }
    const result = await h.controller.deleteFileTarget(target, undefined, true);
    if (kept) {
      assert.match(result ?? "", /Always keep/);
      assert.deepEqual(h.memory.steps(), []);
      for (const path of [main, copy, original, note]) assert.ok(h.memory.workspace.exists(path));
      continue;
    }
    assert.equal(result, undefined);
    const after = parseMediaRecords(h.memory.workspace.source(MEDIA_RECORDS_PATH));
    assert.deepEqual(after.removed?.map(entry => entry.path), [main]);
    assert.deepEqual(after.removed![0].family?.map(member => member.path), [copy, original]);
    for (const path of [main, copy, original, note]) assert.equal(h.memory.workspace.exists(path), false);
    assert.ok(h.memory.undo());
    for (const path of [main, copy, original, note]) assert.ok(h.memory.workspace.exists(path));
  }
});
