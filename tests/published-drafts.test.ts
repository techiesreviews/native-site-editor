import { test } from "node:test";
import assert from "node:assert/strict";
import { DraftStore, memoryDrafts, type SavedDraft } from "../src/drafts";
import { deleteFile, listChanges, moveFile, pruneUnchanged, publishFiles } from "../src/file-changes";
import { forEachAwait } from "./support/await-race";
import { reconcilePublished } from "../src/published-drafts";

const sha = "a".repeat(40), second = "b".repeat(40), path = "hero.png";
const upload: SavedDraft = { version: 1, repoId: 7, account: "test", repo: "test/site", branch: "main", path, content: "",
  original: "", opaque: true, sourceSha: sha, baseSha: null, updatedAt: 1, upload: { size: 2, type: "image/png" } };
const disk = { length: 0, key: () => null, getItem: () => null, setItem() {}, removeItem() {} };
const result = { files: [{ path, sha }], branch: "main", commit: "commit", unchanged: false, url: "" };
const models = { get: () => undefined, markSaved() {} };

for (const baseSha of [null, "c".repeat(40)]) for (const action of ["replace", "delete", "rename", "move", "unchanged", "discard", "prune here", "prune elsewhere"]) {
  test(`late save of a ${baseSha ? "replacement" : "new upload"} after ${action}`, async () => {
    const db = memoryDrafts(), sent = { ...upload, baseSha };
    const open = async () => {
      const store = new DraftStore(disk, db);
      await store.load(sent.account, () => import("../src/drafts-recovery"));
      return store;
    };
    const one = await open();
    one.save(sent);
    await one.flush();
    const two = action === "prune here" ? one : await open();
    if (action === "discard") two.remove(sent, path);
    if (action.startsWith("prune")) assert.deepEqual(await pruneUnchanged(two, sent, two.list(sent), () => ({ sha })), [path]);
    const to = action === "rename" ? "renamed.png" : "folder/hero.png";
    if (action === "replace") two.save({ ...sent, sourceSha: second });
    if (action === "delete") deleteFile(two, sent, { path });
    if (action === "move" || action === "rename") moveFile(two, sent, { path }, to);
    await two.flush();
    await reconcilePublished(result, [sent], one, models);
    await one.flush();
    const saved = await open();
    const files = publishFiles(listChanges(saved.list(sent)));
    if (action === "unchanged" || action === "discard" || action.startsWith("prune")) assert.equal(files.length, 0);
    else if (action === "replace") assert.deepEqual(files, [{ path, sha: second, baseSha: sha, content: "" }]);
    else {
      if (!baseSha) assert.equal(files.find(file => file.path === path), undefined);
      else assert.deepEqual(files.find(file => file.path === path), { path, baseSha: sha, delete: true, content: "" });
      if (action !== "delete") assert.equal(files.find(file => file.path === to)?.sha, sha);
    }
  });
}

test("pruning at any picture settlement await never schedules a deletion", async () => {
  await forEachAwait(race => {
    const db = memoryDrafts();
    const store = new DraftStore(disk, db), other = new DraftStore(disk, db);
    const done = (async () => {
      await store.load("test", () => import("../src/drafts-recovery"));
      store.save(upload);
      await store.flush();
      await other.load("test", () => import("../src/drafts-recovery"));
      const flush = store.flush.bind(store), refresh = store.refresh.bind(store), update = db.update.bind(db);
      store.flush = race.port("flush", flush);
      store.refresh = race.port("refresh", refresh);
      db.update = race.port("update", update);
      await reconcilePublished(result, [upload], store, models);
    })();
    return { done, other, db };
  }, async ({ other }) => {
    other.remove(upload, path);
    await other.flush();
  }, async ({ db }) => {
    const next = new DraftStore(disk, db);
    await next.load("test", () => import("../src/drafts-recovery"));
    assert.deepEqual(next.list(upload), []);
  });
});

test("a picture storage failure after acceptance still settles text and reports Publish success", async t => {
  const { publish } = await import("../src/publish-request");
  const { draftStore } = await import("../src/drafts");
  const { createDraftStore } = await import("../src/draft-store");
  const { saveRun } = await import("../src/save-run");
  const { createSaveAuthors } = await import("../src/save-authors");
  const text: SavedDraft = { ...upload, path: "notes.md", opaque: undefined, upload: undefined, sourceSha: undefined, content: "sent" };
  const accepted = { ...result, files: [...result.files, { path: text.path, sha: second }] };
  for (const [name, value] of Object.entries({ window: new EventTarget(), document: new EventTarget(), localStorage: disk,
    BroadcastChannel: undefined, fetch: async () => Response.json(accepted) })) {
    const old = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { value, configurable: true });
    t.after(() => { if (old) Object.defineProperty(globalThis, name, old); else Reflect.deleteProperty(globalThis, name); });
  }
  const store = draftStore(), db = memoryDrafts();
  Object.defineProperty(store, "publishedDatabase", { value: { ...db, update: async () => { throw new Error("storage denied"); } } });
  store.save({ ...text, content: "typed later" });
  let published = 0, notices = 0;
  store.onNotice = () => { notices++; };
  const reply = await publish(listChanges([{ ...upload, upload: undefined }, text]), {
    scope: upload, currentPath: text.path, store: createDraftStore({ persistence: store }), onExpired() {},
    authors: createSaveAuthors({ read: async () => undefined, write() {} }),
    onPublished() { published++; },
  }, saveRun(upload));
  assert.deepEqual(reply, accepted);
  assert.equal(published, 1);
  assert.equal(store.get(text, text.path)?.baseSha, second);
  assert.equal(store.get(text, text.path)?.content, "typed later");
  assert.ok(store.notice);
  assert.equal(notices, 1);
});
