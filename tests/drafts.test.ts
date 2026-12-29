import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { DraftStore, changeRecord, leavingPrefix, discardChange, draftKey, draftStore, indexedDbDrafts, memoryDrafts, type DraftDatabase, type SavedDraft } from "../src/drafts.ts";
import { moveFile } from "../src/file-changes.ts";
import { githubScope, holdsDraftScope } from "../src/workspace-session.ts";
import { forEachAwait } from "./support/await-race.ts";
import { draftRows, fakeIndexedDB } from "./support/fake-agent-indexeddb.ts";
const loadRecovery = () => import("../src/drafts-recovery.ts");
function storage() {
  const data = new Map<string, string>();
  return { getItem: (key: string) => data.get(key) ?? null, setItem: (key: string, value: string) => { data.set(key, value); }, removeItem: (key: string) => { data.delete(key); }, key: (index: number) => [...data.keys()][index] ?? null, get length() { return data.size; } };
}
const draft: SavedDraft = { version: 1, account: "lex", repoId: 1, repo: "lex/site", branch: "main", path: "src/index.astro", baseSha: "a".repeat(40), original: "original", content: "draft", updatedAt: 1 };
/** Where the database keeps the discard record of the draft at `key`. */
const discardRecordKey = (key: string) => "astro-site-editor:discard:v1:" + key.slice("astro-site-editor:draft:v1:".length);
/** The draft keys the database holds, without the change records written beside them. */
const draftKeys = (db: { map: Map<string, unknown> }) => [...db.map.keys()].filter((name) => name.startsWith("astro-site-editor:draft:v1:"));
/** The keys of the discard records the database holds (a save's change record is a time, not a discard). */
const discardKeys = (db: { map: Map<string, unknown> }) =>
  [...db.map].filter(([name, value]) => name.startsWith("astro-site-editor:discard:v1:") && !("savedAt" in (value as object))).map(([name]) => name);
test("drafts survive a fresh store and are isolated by account, repository ID and branch", () => {
  const disk = storage();
  const first = new DraftStore(disk);
  first.save(draft); first.release();
  const second = new DraftStore(disk);
  assert.equal(second.get(draft, draft.path)?.content, "draft");
  assert.equal(second.list({ ...draft, account: "someone-else" }).length, 0);
  assert.equal(second.list({ ...draft, repoId: 2 }).length, 0);
  assert.equal(second.list({ ...draft, branch: "experiment" }).length, 0);
  assert.equal(second.list({ ...draft, repo: "lex/renamed" }).length, 1);
});
test("discard removes a persisted draft; storage failures keep a recoverable in-memory copy", () => {
  const disk = storage(), store = new DraftStore(disk);
  store.save(draft);
  store.save({ ...draft, content: draft.original });
  assert.equal(new DraftStore(disk).list(draft).length, 0);
  disk.setItem = () => { throw new Error("Quota exceeded"); };
  assert.equal(store.save(draft), false);
  assert.match(store.error!, /could not be saved/);
  assert.equal(store.get(draft, draft.path)?.content, "draft");
});
test("a draft written with GitHub's current text is dropped, whatever blob it began from; a deletion or an opaque file is kept", () => {
  const store = new DraftStore(storage());
  store.baseline = (_scope, path) => (path === draft.path ? "on GitHub now" : undefined);
  store.save(draft);
  assert.equal(store.list(draft).length, 1);
  // The base is stale (GitHub moved on), the text is GitHub's new version.
  store.save({ ...draft, content: "on GitHub now" });
  assert.equal(store.get(draft, draft.path), undefined);
  // A new file whose path GitHub has with the same text.
  store.save({ ...draft, baseSha: null, original: "", content: "on GitHub now" });
  assert.equal(store.get(draft, draft.path), undefined);
  store.save({ ...draft, deleted: true, content: "on GitHub now" });
  assert.equal(store.get(draft, draft.path)?.deleted, true);
  store.save({ ...draft, baseSha: null, opaque: true, content: "on GitHub now" });
  assert.equal(store.get(draft, draft.path)?.opaque, true);
});
test("signed in as \"Lex\", a draft saved as lex is still measured against GitHub's text (main.ts's baseline rule)", () => {
  const store = new DraftStore(storage()), shown = githubScope({ ...draft, account: "Lex" });
  store.baseline = (scope, path) => (holdsDraftScope(shown, scope) && path === draft.path ? "on GitHub now" : undefined);
  store.save(draft);
  assert.equal(store.list({ ...draft, account: "Lex" }).length, 1);
  store.save({ ...draft, content: "on GitHub now" });
  assert.equal(store.get(draft, draft.path), undefined);
  // Another account's draft is never measured against this tab's text.
  store.save({ ...draft, account: "someone-else", content: "on GitHub now" });
  assert.equal(store.list({ ...draft, account: "someone-else" }).length, 1);
});
test("recovery code loads only when legacy records exist", async () => {
  const disk = storage(), db = memoryDrafts();
  await db.write([[draftKey(draft, draft.path), draft]]);
  let calls = 0;
  const recovery = () => { calls++; return loadRecovery(); };
  const store = new DraftStore(disk, db);
  await store.load("lex", recovery);
  assert.equal(calls, 0);
  assert.deepEqual(store.get(draft, draft.path), draft);
  disk.setItem("astro-site-editor:draft:v1:damaged", "{");
  await store.load("lex", recovery);
  assert.equal(calls, 1);
  assert.deepEqual(store.get(draft, draft.path), draft);
});
test("a failed recovery import keeps database drafts visible and legacy bytes stored", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  const legacy = { ...draft, path: "legacy.txt" }, legacyKey = draftKey(legacy, legacy.path);
  const raw = JSON.stringify(legacy);
  disk.setItem(legacyKey, raw);
  const store = new DraftStore(disk, db);
  await store.load("lex", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  assert.deepEqual(store.get(draft, draft.path), draft);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  assert.equal(disk.getItem(legacyKey), raw);
  store.save({ ...draft, content: "after failed import", updatedAt: 2 });
  await store.flush();
  assert.equal(db.map.get(key)?.content, "after failed import");
  assert.equal(disk.getItem(legacyKey), raw);
});
test("a failed recovery import still lets drafts be removed, renamed and edited by an agent", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  const created: SavedDraft = { ...draft, path: "from.md", baseSha: null, original: "" };
  await db.write([[key, draft], [draftKey(created, created.path), created]]);
  disk.setItem("astro-site-editor:draft:v1:damaged", "{");
  const store = new DraftStore(disk, db);
  await store.load("lex", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  assert.match(store.notice!, /Some drafts could not be recovered/);
  // Typing back to the original text drops the draft.
  assert.equal(store.save({ ...draft, content: draft.original }), true);
  assert.equal(store.get(draft, draft.path), undefined);
  // A renamed new file is at its new path only.
  assert.equal(moveFile(store, draft, { path: created.path }, "to.md", 2), "moved");
  assert.deepEqual(store.list(draft).map((value) => value.path), ["to.md"]);
  (await store.fenceAgent(draft, ["to.md"]))();
  assert.equal(store.error, null);
  assert.deepEqual(draftKeys(db), [draftKey(draft, "to.md")]);
  assert.equal(disk.getItem("astro-site-editor:draft:v1:damaged"), "{");
  // A discard holds across a reload that does load the recovery code.
  assert.equal(store.remove(draft, "to.md"), true);
  await store.flush();
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.deepEqual(again.list(draft), []);
});
test("a discard made after a failed recovery import survives a reload over the matching legacy copy", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  const store = new DraftStore(disk, db);
  await store.load("lex", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  assert.deepEqual(store.get(draft, draft.path), draft);
  assert.equal(store.remove(draft, draft.path), true);
  await store.flush();
  assert.equal(store.error, null);
  // The legacy copy is still stored when the recovery code loads again.
  assert.equal(disk.getItem(key), JSON.stringify(draft));
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path), undefined);
  assert.deepEqual(again.list(draft), []);
});
test("after a failed recovery import, every discard leaves its record", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  const other = { ...draft, path: "database-only.txt" };
  await db.write([[key, draft], [draftKey(other, other.path), other]]);
  disk.setItem(key, JSON.stringify(draft));
  const store = new DraftStore(disk, db);
  await store.load("lex", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  store.remove(draft, draft.path);
  store.remove(other, other.path);
  await store.flush();
  assert.deepEqual([...db.map.keys()], [discardRecordKey(key), discardRecordKey(draftKey(other, other.path))]);
});
test("a draft saved again after a failed recovery import ends its discard", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  const store = new DraftStore(disk, db);
  await store.load("lex", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  store.remove(draft, draft.path);
  await store.flush();
  // Its time is older than the discard: only the save's own change record in place of the discard lets it show after a reload.
  store.save({ ...draft, content: "written again", updatedAt: 2 });
  await store.flush();
  assert.deepEqual(draftKeys(db), [key]);
  assert.deepEqual(discardKeys(db), []);
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path)?.content, "written again");
});
test("a discard and its record commit together or not at all when the database refuses the record", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  const discards = () => discardKeys(db).length;
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  const getItem = disk.getItem;
  disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
  let refuse = true;
  const store = new DraftStore(disk, {
    ...db,
    update: (keys, decide) => db.update(keys, (records) => {
      const changes = decide(records) ?? [];
      if (refuse && changes.some(([name, value]) => value && "updatedAt" in value && name.startsWith("astro-site-editor:discard:v1:")))
        throw new Error("Discard record refused");
      return changes;
    }),
  });
  await store.load("lex", loadRecovery);
  // A second change, so the refused batch is tried again one change at a time.
  store.save({ ...draft, path: "other.txt" });
  assert.equal(store.remove(draft, draft.path), true);
  await store.flush();
  assert.equal(db.map.get(draftKey(draft, "other.txt"))?.content, "draft");
  // The deletion did not commit without its discard record, so nothing can revive a half-discarded draft.
  assert.deepEqual(db.map.get(key), draft);
  assert.equal(discards(), 0);
  assert.match(store.error!, /older draft may reappear/);
  refuse = false;
  await store.flush();
  assert.equal(store.error, null);
  assert.equal(db.map.has(key), false);
  assert.equal(discards(), 1);
  // The legacy copy is readable again and still stored: the discard holds.
  disk.getItem = getItem;
  assert.equal(disk.getItem(key), JSON.stringify(draft));
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path), undefined);
});
test("load moves localStorage drafts into the database, then removes them; the newer copy wins", async () => {
  const disk = storage(), db = memoryDrafts();
  const legacy = new DraftStore(disk);
  legacy.save(draft);
  legacy.save({ ...draft, path: "src/about.astro", content: "old", updatedAt: 1 });
  legacy.save({ ...draft, account: "someone-else", content: "theirs" });
  disk.setItem("astro-site-editor:draft:v1:damaged", "{");
  await db.write([[draftKey(draft, "src/about.astro"), { ...draft, path: "src/about.astro", content: "newer", updatedAt: 5 }]]);
  const store = new DraftStore(disk, db);
  await store.load("Lex", loadRecovery);
  assert.deepEqual(store.list(draft).map((value) => [value.path, value.content]), [["src/about.astro", "newer"], ["src/index.astro", "draft"]]);
  // Every account's drafts moved; only the signed-in one's are in memory.
  assert.equal(store.list({ ...draft, account: "someone-else" }).length, 0);
  assert.equal(db.map.get(draftKey({ ...draft, account: "someone-else" }, draft.path))?.content, "theirs");
  assert.equal(disk.length, 1);
  assert.equal(disk.getItem("astro-site-editor:draft:v1:damaged"), "{");
});
test("a failing database keeps drafts in localStorage", async () => {
  const disk = storage();
  new DraftStore(disk).save(draft);
  const store = new DraftStore(disk, { ...memoryDrafts(), async write() { throw new Error("blocked"); }, async update() { throw new Error("blocked"); } });
  await store.load("lex", loadRecovery);
  assert.equal(store.get(draft, draft.path)?.content, "draft");
  store.save({ ...draft, content: "later" });
  assert.equal(JSON.parse(disk.getItem(draftKey(draft, draft.path))!).content, "later");
});
for (const badAt of [0, 1, 2, 3]) test(`a damaged legacy draft at position ${badAt} never hides healthy drafts`, async () => {
  const disk = storage(), db = memoryDrafts();
  const healthy = [draft, { ...draft, path: "src/about.astro" }, { ...draft, account: "someone-else", content: "theirs" }];
  const damagedKey = "astro-site-editor:draft:v1:damaged";
  const records = healthy.map(value => [draftKey(value, value.path), JSON.stringify(value)]);
  records.splice(badAt, 0, [damagedKey, "{"]);
  for (const [key, value] of records) disk.setItem(key, value);
  for (const account of ["lex", "lex", "someone-else"]) {
    const store = new DraftStore(disk, db);
    await store.load(account, loadRecovery);
    const expected = healthy.filter(value => value.account === account).sort((a, b) => a.path.localeCompare(b.path));
    assert.deepEqual(store.list({ ...draft, account }), expected);
    assert.match(store.notice!, /Some drafts could not be recovered/);
    assert.equal(disk.getItem(damagedKey), "{");
    assert.equal(db.map.size, 3);
    assert.equal(disk.length, 1);
  }
});
for (const failing of ["a discard record's draft", "the last read of the discard records"]) test(`a database read that fails once the legacy copies are removed (${failing}) never hides healthy drafts`, async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  const about = { ...draft, path: "src/about.astro" }, kept = { ...draft, path: "src/kept.astro" };
  // A discard record with no copy left to hide: the load reads its draft once the legacy copies are gone.
  await db.write([[draftKey(kept, kept.path), kept], [discardRecordKey(key), { ...draft, original: "", content: "", updatedAt: 5 }]]);
  disk.setItem(draftKey(about, about.path), JSON.stringify(about));
  let discardReads = 0;
  const store = new DraftStore(disk, {
    ...db,
    async get(name) {
      if (failing === "a discard record's draft" && name === key) throw new Error("Read failed");
      return db.get(name);
    },
    async load(from) {
      if (failing !== "a discard record's draft" && from.startsWith("astro-site-editor:discard:v1:") && ++discardReads === 2) throw new Error("Read failed");
      return db.load(from);
    },
  });
  await store.load("lex", loadRecovery);
  assert.equal(disk.length, 0);
  assert.deepEqual(store.list(draft).map((value) => value.path), ["src/about.astro", "src/kept.astro"]);
  // Saving still reaches the database.
  store.save({ ...about, content: "later" });
  await store.flush();
  assert.equal(db.map.get(draftKey(about, about.path))?.content, "later");
});
test("a start without legacy drafts still shows its drafts when the second read of the discard records fails", async () => {
  const secondReadFails = (db: DraftDatabase): DraftDatabase => {
    let discardReads = 0;
    return { ...db, async load(from) {
      if (from.startsWith("astro-site-editor:discard:v1:") && ++discardReads === 2) throw new Error("Read failed");
      return db.load(from);
    } };
  };
  {
    const db = memoryDrafts(), key = draftKey(draft, draft.path);
    await db.write([[key, draft]]);
    const store = new DraftStore(storage(), secondReadFails(db));
    await store.load("lex", loadRecovery);
    assert.deepEqual(store.list(draft), [draft]);
    store.save({ ...draft, content: "later" });
    await store.flush();
    assert.equal(db.map.get(key)?.content, "later");
  }
  {
    // What the first read found still holds: a copy its discard record hides stays hidden.
    const { disk, db } = await discardedDuringMove();
    const store = new DraftStore(disk, secondReadFails(db));
    await store.load("lex", loadRecovery);
    assert.deepEqual(store.list(draft), []);
  }
});
test("a damaged discard record never hides its draft", async () => {
  // A damaged legacy record makes the second start load the recovery code; the first runs without it.
  for (const damaged of [false, true]) {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    await db.write([[key, draft]]);
    db.map.set(discardRecordKey(key), { version: 1, updatedAt: 9 } as SavedDraft);
    if (damaged) disk.setItem("astro-site-editor:draft:v1:damaged", "{");
    const store = new DraftStore(disk, db);
    await store.load("lex", loadRecovery);
    assert.equal(store.get(draft, draft.path)?.content, "draft", `damaged ${damaged}`);
    await store.refresh([key]);
    assert.equal(store.get(draft, draft.path)?.content, "draft", `damaged ${damaged}`);
    assert.deepEqual(store.list(draft), [draft], `damaged ${damaged}`);
    // Like any record that cannot be read, it stays stored.
    assert.ok(db.map.has(discardRecordKey(key)), `damaged ${damaged}`);
  }
});
test("an invalid legacy record stays stored and reports incomplete recovery", async () => {
  const disk = storage(), db = memoryDrafts();
  disk.setItem("astro-site-editor:draft:v1:invalid", JSON.stringify({ version: 1 }));
  new DraftStore(disk).save(draft);
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.deepEqual(store.list(draft), [draft]);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  store.save({ ...draft, content: "later" });
  await store.flush();
  assert.match(store.notice!, /Some drafts could not be recovered/);
  assert.equal(disk.getItem("astro-site-editor:draft:v1:invalid"), JSON.stringify({ version: 1 }));
});
/** A localStorage draft key as an older or foreign writer may have spelled it (the account's case kept). */
const legacyKey = (account: string, path = draft.path) =>
  "astro-site-editor:draft:v1:" + JSON.stringify([account, draft.repoId, draft.branch, path]);
/** The git blob SHA of `text`: GitHub's name for a file holding it. */
const blobSha = (text: string) => {
  const bytes = Buffer.from(text);
  return createHash("sha1").update(`blob ${bytes.length}\0`).update(bytes).digest("hex");
};
/** A copy the editor can neither read nor repair: it lacks the repository name. */
const { repo: _repo, ...noRepo } = draft;
test("a damaged copy under the wrong key, or with a fixable shape, becomes a normal draft and the notice goes", async () => {
  const disk = storage(), db = memoryDrafts();
  // The editor keys drafts by the account in lower case.
  const wrongKey = legacyKey("Lex");
  const fixable = { ...draft, path: "about.md", baseSha: "A".repeat(40) };
  disk.setItem(wrongKey, JSON.stringify(draft));
  disk.setItem(draftKey(fixable, fixable.path), JSON.stringify(fixable));
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(store.notice, null);
  assert.deepEqual(store.get(draft, draft.path), draft);
  assert.deepEqual(store.get(fixable, fixable.path), { ...fixable, baseSha: "a".repeat(40) });
  assert.deepEqual(store.list(draft).map((value) => value.path), ["about.md", draft.path]);
  assert.equal(disk.length, 0);
  // The next start has nothing left to recover.
  let calls = 0;
  const again = new DraftStore(disk, db);
  await again.load("lex", () => { calls++; return loadRecovery(); });
  assert.equal(calls, 0);
  assert.equal(again.notice, null);
  assert.deepEqual(again.get(draft, draft.path), draft);
});
test("a damaged copy whose text is already safe elsewhere is dropped, and the notice goes", async () => {
  const disk = storage(), db = memoryDrafts();
  // The file's newer healthy draft holds the same text, with the change record a save leaves (its time, no discard).
  await db.write([[draftKey(draft, draft.path), { ...draft, updatedAt: 5 }], [discardRecordKey(draftKey(draft, draft.path)), { savedAt: 5 }]]);
  disk.setItem(draftKey(draft, draft.path), JSON.stringify(noRepo));
  // Only GitHub's own text: the blob the copy began from.
  const onGitHub = { ...noRepo, path: "about.md", original: "on GitHub", content: "on GitHub", baseSha: blobSha("on GitHub") };
  disk.setItem(legacyKey("lex", "about.md"), JSON.stringify(onGitHub));
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(store.notice, null);
  assert.equal(disk.length, 0);
  assert.deepEqual(store.get(draft, draft.path), { ...draft, updatedAt: 5 });
  assert.equal(store.get(draft, "about.md"), undefined);
  assert.deepEqual(draftKeys(db), [draftKey(draft, draft.path)]);
});
test("a damaged copy that may still hold work stays stored, with the notice", async () => {
  const disk = storage(), db = memoryDrafts();
  await db.write([[draftKey(draft, draft.path), { ...draft, content: "other text", updatedAt: 5 }],
    discardChange(draftKey(draft, "discarded.md"), 3), [draftKey(draft, "a.md"), { ...draft, path: "a.md", content: "same", updatedAt: 5 }],
    discardChange(draftKey(draft, "late.md"), 3)]);
  const kept: [string, string][] = [
    ["astro-site-editor:draft:v1:damaged", "{"],
    // Its key names a.md, whose draft holds the same text, but the copy itself is for b.md: whole, or with no repository id.
    [legacyKey("lex", "a.md"), JSON.stringify({ ...noRepo, path: "b.md", content: "same" })],
    [legacyKey("LEX", "a.md"), JSON.stringify({ ...noRepo, repoId: undefined, path: "b.md", content: "same" })],
    // Repairable but with no usable time beside a discard record: it may be older than the discard.
    [legacyKey("Lex", "late.md"), JSON.stringify({ ...draft, path: "late.md", updatedAt: undefined })],
    [legacyKey("LEX", "late.md"), JSON.stringify({ ...draft, path: "late.md", updatedAt: "9" })],
    // Its file's healthy draft holds other text.
    [draftKey(draft, draft.path), JSON.stringify(noRepo)],
    // Repairable, but its file already has a draft with other text.
    [legacyKey("Lex"), JSON.stringify({ ...draft, content: "wrong key text" })],
    // Repairable, but the file was discarded after it: it would come back hidden, then be lost.
    [legacyKey("Lex", "discarded.md"), JSON.stringify({ ...draft, path: "discarded.md" })],
    // A deletion is work, even when the text it held is GitHub's.
    [legacyKey("lex", "gone.md"), JSON.stringify({ ...noRepo, path: "gone.md", deleted: true, original: "x", content: "x", baseSha: blobSha("x") })],
    // Nothing says which file it is for.
    ["astro-site-editor:draft:v1:invalid", JSON.stringify({ version: 1, content: "x" })],
  ];
  for (const [key, raw] of kept) disk.setItem(key, raw);
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  for (const [key, raw] of kept) assert.equal(disk.getItem(key), raw, key);
  assert.equal(store.get(draft, draft.path)?.content, "other text");
  assert.equal(store.get(draft, "a.md")?.content, "same");
  const [lateDiscard, lateRecord] = discardChange(draftKey(draft, "late.md"), 3);
  assert.deepEqual(db.map.get(lateDiscard), lateRecord);
  assert.deepEqual(store.list(draft).map((value) => value.path).sort(), ["a.md", draft.path]);
});
test("another account's damaged copies are never touched", async () => {
  const disk = storage(), db = memoryDrafts();
  const theirs = { ...draft, account: "someone" }, { repo: _, ...theirsNoRepo } = theirs;
  await db.write([[draftKey(theirs, theirs.path), theirs]]);
  const kept: [string, string][] = [
    // Repairable and droppable, were they this account's.
    [legacyKey("Someone"), JSON.stringify(theirs)],
    [draftKey(theirs, theirs.path), JSON.stringify(theirsNoRepo)],
    // The key names this account, the copy another one.
    [legacyKey("lex", "mixed.md"), JSON.stringify({ ...theirs, path: "mixed.md" })],
  ];
  for (const [key, raw] of kept) disk.setItem(key, raw);
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  for (const [key, raw] of kept) assert.equal(disk.getItem(key), raw, key);
  assert.deepEqual([...db.map.keys()], [draftKey(theirs, theirs.path)]);
});
for (const step of ["repair read", "repair write", "drop read"] as const) test(`a damaged copy another tab rewrites meanwhile stays stored (${step})`, async () => {
  const disk = storage(), memory = memoryDrafts(), file = draftKey(draft, draft.path);
  const key = step === "drop read" ? file : legacyKey("Lex");
  const raw = JSON.stringify(step === "drop read" ? noRepo : draft);
  const newer = JSON.stringify({ ...draft, content: "another tab's copy", updatedAt: 9 });
  if (step === "drop read") await memory.write([[file, draft]]);
  disk.setItem(key, raw);
  // Another tab writes the key while this tab reads the copy's file, or writes the repaired draft.
  const rewrite = () => { if (disk.getItem(key) === raw) disk.setItem(key, newer); };
  const db: DraftDatabase = { ...memory,
    update: async (keys, decide) => {
      await memory.update(keys, (records) => { if (step !== "repair write") rewrite(); return decide(records); });
      if (step === "repair write") rewrite();
    } };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(disk.getItem(key), newer);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  if (step === "repair read") assert.equal(memory.map.has(file), false);
  // The other tab's healthy copy is newer than the stored draft: it shows now, not after a reload.
  else if (step === "drop read") assert.equal(store.get(draft, draft.path)?.content, "another tab's copy");
  else assert.deepEqual(store.get(draft, draft.path), draft);
});
for (const commit of ["save", "discard", "changed text"] as const) test(`a damaged copy stays when another tab's ${commit} commits while this tab judges it`, async () => {
  const disk = storage(), memory = memoryDrafts(), file = draftKey(draft, draft.path);
  // Repairable, or (for "changed text") dropped as long as the file's draft holds the same text.
  const key = commit === "changed text" ? file : legacyKey("Lex");
  const raw = JSON.stringify(commit === "changed text" ? noRepo : draft);
  if (commit === "changed text") await memory.write([[file, draft]]);
  disk.setItem(key, raw);
  const theirs: [string, SavedDraft | null] = commit === "discard" ? discardChange(file, 9) : [file, { ...draft, content: "another tab's save", updatedAt: 9 }];
  // Committed while this tab hashes the copy's text, after it last awaited anything but the judging transaction.
  const db: DraftDatabase = { ...memory, update: async (keys, decide) => { await memory.write([theirs]); return memory.update(keys, decide); } };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(disk.getItem(key), raw);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  assert.deepEqual(memory.map.get(theirs[0]), theirs[1]);
});
for (const failAt of ["read", "key", "length"] as const) test(`a legacy ${failAt} failure retains accessible recovery and durable saving`, async () => {
  const disk = storage(), db = memoryDrafts();
  const other = { ...draft, path: "src/about.astro" };
  new DraftStore(disk).save(draft);
  new DraftStore(disk).save(other);
  const getItem = disk.getItem, key = disk.key;
  let failing = true;
  if (failAt === "read") disk.getItem = name => {
    if (failing && name === draftKey(draft, draft.path)) throw new Error("Unreadable record");
    return getItem(name);
  };
  if (failAt === "key") disk.key = index => {
    if (failing && index === 0) throw new Error("Unreadable key");
    return key(index);
  };
  if (failAt === "length") Object.defineProperty(disk, "length", { get() {
    if (failing) throw new Error("Unreadable storage length");
    return [draft, other].filter(value => getItem(draftKey(value, value.path)) !== null).length;
  } });
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  // Direct reads remain available even while enumeration is broken.
  assert.equal(store.get(other, other.path)?.content, other.content);
  failing = false;
  assert.equal(store.get(draft, draft.path)?.content, draft.content);
  assert.deepEqual(store.list(draft).map(value => value.path), [other.path, draft.path]);
  store.save({ ...other, content: "later" });
  await store.flush();
  assert.equal(db.map.get(draftKey(other, other.path))?.content, "later");
  assert.match(store.notice!, /Some drafts could not be recovered/);
  store.remove(draft, draft.path);
  await store.flush();
  assert.match(store.notice!, /Some drafts could not be recovered/);
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(other, other.path)?.content, "later");
});
for (const failAt of ["update", "write", "load"] as const) test(`database ${failAt} failure keeps legacy bytes and later edits local`, async () => {
  const disk = storage(), db = memoryDrafts();
  new DraftStore(disk).save(draft);
  const fail = async () => { throw new Error("Database unavailable"); };
  // A database that refuses writes refuses every read-write transaction: the move's update too.
  const store = new DraftStore(disk, { ...db, [failAt]: fail, ...failAt === "write" && { update: fail } });
  await store.load("lex", loadRecovery);
  assert.equal(store.get(draft, draft.path)?.content, draft.content);
  assert.equal(store.save({ ...draft, content: "later" }), true);
  assert.equal(JSON.parse(disk.getItem(draftKey(draft, draft.path))!).content, "later");
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path)?.content, "later");
});
test("restored legacy access reveals a newer local copy beside healthy database drafts", async () => {
  const disk = storage(), db = memoryDrafts();
  const other = { ...draft, path: "database-only.txt" };
  await db.write([[draftKey(draft, draft.path), draft], [draftKey(other, other.path), other]]);
  new DraftStore(disk).save({ ...draft, content: "newer local copy", updatedAt: 5 });
  const getItem = disk.getItem;
  disk.getItem = () => { throw new Error("Storage temporarily unreadable"); };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(store.get(other, other.path)?.content, other.content);
  disk.getItem = getItem;
  assert.equal(store.get(draft, draft.path)?.content, "newer local copy");
  assert.match(store.notice!, /Some drafts could not be recovered/);
  store.save({ ...draft, content: "later edit", updatedAt: 6 });
  await store.flush();
  assert.equal(disk.getItem(draftKey(draft, draft.path)), null);
  assert.equal(db.map.get(draftKey(draft, draft.path))?.content, "later edit");
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path)?.content, "later edit");
  assert.equal(again.get(other, other.path)?.content, other.content);
  assert.equal(again.error, null);
});
test("incomplete recovery never reports a successful new draft as a failed write", async () => {
  const disk = storage(), db = memoryDrafts();
  disk.setItem("astro-site-editor:draft:v1:damaged", "{");
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(store.save(draft), true);
  await store.flush();
  assert.equal(store.error, null);
  assert.match(store.notice!, /Some drafts could not be recovered/);
});
test("fully unavailable localStorage does not prevent working database saving", async () => {
  const disk: Storage = new Proxy({} as Storage, { get() { throw new Error("Storage unavailable"); } });
  const db = memoryDrafts(), store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(store.save(draft), true);
  await store.flush();
  assert.deepEqual(db.map.get(draftKey(draft, draft.path)), draft);
  assert.equal(store.error, null);
});
for (const release of [false, true]) test(`discarding an unreadable legacy and database draft survives reload (release ${release})`, async () => {
  const disk = storage(), db = memoryDrafts();
  await db.write([[draftKey(draft, draft.path), draft]]);
  const getItem = disk.getItem;
  disk.setItem(draftKey(draft, draft.path), JSON.stringify(draft));
  disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.deepEqual(store.get(draft, draft.path), draft);
  assert.equal(store.remove(draft, draft.path), true);
  if (release) store.release();
  await store.flush();
  disk.getItem = getItem;
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path), undefined);
});
test("a discard holds when legacy storage is readable again after a reload that could not read it", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  const getItem = disk.getItem;
  disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  assert.equal(store.remove(draft, draft.path), true);
  await store.flush();
  // The reload still cannot read the legacy copy, so it cannot compare it with the discard.
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path), undefined);
  disk.getItem = getItem;
  assert.equal(disk.getItem(key), JSON.stringify(draft));
  assert.equal(again.get(draft, draft.path), undefined);
  assert.deepEqual(again.list(draft), []);
});
test("another tab's discard holds here when unreadable legacy storage is readable again", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  const getItem = disk.getItem;
  disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
  const one = new DraftStore(disk, db), two = new DraftStore(disk, db);
  one.announce = (keys) => void two.refresh(keys);
  await one.load("lex", loadRecovery);
  await two.load("lex", loadRecovery);
  assert.deepEqual(two.get(draft, draft.path), draft);
  assert.equal(one.remove(draft, draft.path), true);
  await one.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(two.get(draft, draft.path), undefined);
  disk.getItem = getItem;
  assert.equal(disk.getItem(key), JSON.stringify(draft));
  assert.equal(two.get(draft, draft.path), undefined);
  assert.deepEqual(two.list(draft), []);
});
test("a discard another tab commits while this tab loads is known when the load ends", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  const getItem = disk.getItem;
  disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
  const one = new DraftStore(disk, db);
  await one.load("lex", loadRecovery);
  // The discard commits just after this tab read its drafts; a loading tab cannot take its announcement.
  const two = new DraftStore(disk, { ...db, async load(from) {
    const records = await db.load(from);
    if (from.startsWith("astro-site-editor:draft:v1:")) {
      one.remove(draft, draft.path);
      await one.flush();
    }
    return records;
  } });
  await two.load("lex", loadRecovery);
  assert.equal(two.get(draft, draft.path), undefined);
  disk.getItem = getItem;
  assert.equal(disk.getItem(key), JSON.stringify(draft));
  assert.equal(two.get(draft, draft.path), undefined);
  assert.deepEqual(two.list(draft), []);
});
test("another tab's discard holds across every await of this tab's load", async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    const stored = db.write([[key, draft]]);
    disk.setItem(key, JSON.stringify(draft));
    const getItem = disk.getItem;
    disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    // A BroadcastChannel delivers in a later task, never inside the sender's.
    one.announce = keys => void setTimeout(() => void two.refresh(keys));
    const done = stored.then(() => one.load("lex", loadRecovery)).then(() => two.load("lex", loadRecovery));
    return { done, disk, key, one, two, restore: () => { disk.getItem = getItem; } };
  }, async run => {
    run.one.remove(draft, draft.path);
    await run.one.flush();
  }, async run => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    run.restore();
    assert.equal(run.disk.getItem(run.key), JSON.stringify(draft));
    assert.equal(run.two.get(draft, draft.path), undefined);
    assert.deepEqual(run.two.list(draft), []);
  });
  assert.ok(count >= 3);
});
/**
 * Another tab discards the draft just before this tab moves its legacy copy:
 * the move reads the discard record in its own transaction and leaves the copy
 * out, and removes the last localStorage copy. Later starts find no legacy
 * draft. The copy is then written back beside the record, as the move of an
 * editor that compared and wrote in separate transactions could leave it: the
 * database holds a discarded copy.
 */
async function discardedDuringMove() {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  // The discarding tab could not fetch the recovery code: the stored legacy copy makes its discard leave a record.
  const one = new DraftStore(disk, db);
  await one.load("lex", () => Promise.reject(new Error("Failed to fetch dynamically imported module")));
  let discarded = false;
  const two = new DraftStore(disk, { ...db, async update(keys, decide) {
    if (keys.includes(key) && !discarded) {
      discarded = true;
      one.remove(draft, draft.path);
      await one.flush();
    }
    return db.update(keys, decide);
  } });
  await two.load("lex", loadRecovery);
  assert.equal(two.get(draft, draft.path), undefined);
  assert.equal(disk.getItem(key), null);
  assert.deepEqual([...db.map.keys()], [discardRecordKey(key)]);
  await db.write([[key, draft]]);
  return { disk, db, key };
}
test("a draft discarded while another tab moved its legacy copy stays absent on every later start", async () => {
  const { disk, db } = await discardedDuringMove();
  for (const reload of [1, 2]) {
    let calls = 0;
    const again = new DraftStore(disk, db);
    await again.load("lex", () => { calls++; return loadRecovery(); });
    // No legacy draft is left, so these starts run without the recovery code.
    assert.equal(calls, 0, `reload ${reload}`);
    assert.equal(again.get(draft, draft.path), undefined, `reload ${reload}`);
    assert.deepEqual(again.list(draft), [], `reload ${reload}`);
  }
});
const failedImport = () => Promise.reject(new Error("Failed to fetch dynamically imported module"));
test("a discard holds across every await of another tab's move of the legacy copy, and on later starts", async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    const stored = db.write([[key, draft]]);
    disk.setItem(key, JSON.stringify(draft));
    // While the legacy copy is stored, this tab's discard leaves a record.
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    // A BroadcastChannel delivers in a later task, never inside the sender's.
    one.announce = keys => void setTimeout(() => void two.refresh(keys));
    const done = stored.then(() => one.load("lex", failedImport)).then(() => two.load("lex", loadRecovery));
    return { done, disk, db, one, two };
  }, async run => {
    run.one.remove(draft, draft.path);
    await run.one.flush();
  }, async run => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(run.two.get(draft, draft.path), undefined);
    for (const reload of [1, 2]) {
      const again = new DraftStore(run.disk, run.db);
      await again.load("lex", loadRecovery);
      assert.equal(again.get(draft, draft.path), undefined, `reload ${reload}`);
      assert.deepEqual(again.list(draft), [], `reload ${reload}`);
    }
  });
  // The discard records, the move's one transaction, the drafts and the discard records again.
  assert.ok(count >= 4);
});
test("a newer draft another tab saves during any await of a healthy legacy copy's move survives reload", async () => {
  const newer = { ...draft, content: "another tab's newer text", updatedAt: 9 };
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    disk.setItem(key, JSON.stringify(draft));
    // The saving tab could not fetch the recovery code, so the legacy copy stays for this tab to move.
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    const done = one.load("lex", failedImport).then(() => two.load("lex", loadRecovery));
    return { done, disk, db, key, one };
  }, async run => {
    run.one.save(newer);
    await run.one.flush();
  }, async run => {
    assert.equal(run.db.map.get(run.key)?.content, newer.content);
    const again = new DraftStore(run.disk, run.db);
    await again.load("lex", loadRecovery);
    assert.equal(again.get(draft, draft.path)?.content, newer.content);
  });
  assert.ok(count >= 2);
});
test("a discard, and a moved copy written back after it, hold across every await of a load without the recovery code", async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    const stored = db.write([[key, draft]]);
    disk.setItem(key, JSON.stringify(draft));
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    one.announce = keys => void setTimeout(() => void two.refresh(keys));
    const done = stored.then(() => one.load("lex", failedImport)).then(() => two.load("lex", failedImport));
    return { done, db, key, one, two };
  }, async run => {
    run.one.remove(draft, draft.path);
    await run.one.flush();
    // A third tab was moving the legacy copy: its write lands after the discard.
    await run.db.write([[run.key, draft]]);
  }, async run => {
    await new Promise((resolve) => setTimeout(resolve, 5));
    assert.equal(run.two.get(draft, draft.path), undefined);
    assert.deepEqual(run.two.list(draft), []);
  });
  assert.ok(count >= 3);
});
test("a load without the recovery code knows a discard, or its end, that another tab commits after the drafts were read", async () => {
  // A loading tab cannot take another tab's announcement, so each case commits just after the drafts were read.
  const afterDraftsRead = (db: DraftDatabase, commit: () => Promise<void>): DraftDatabase => ({ ...db, async load(from) {
    const records = await db.load(from);
    if (from.startsWith("astro-site-editor:draft:v1:")) await commit();
    return records;
  } });
  {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    await db.write([[key, draft]]);
    disk.setItem(key, JSON.stringify(draft));
    const one = new DraftStore(disk, db);
    await one.load("lex", failedImport);
    const two = new DraftStore(disk, afterDraftsRead(db, async () => {
      one.remove(draft, draft.path);
      await one.flush();
    }));
    await two.load("lex", failedImport);
    assert.equal(two.get(draft, draft.path), undefined);
    assert.deepEqual(two.list(draft), []);
  }
  {
    // The database holds a discarded copy; another tab saves the draft again, which ends the discard.
    const { disk, db, key } = await discardedDuringMove();
    const one = new DraftStore(disk, db);
    await one.load("lex", loadRecovery);
    const two = new DraftStore(disk, afterDraftsRead(db, async () => {
      one.save({ ...draft, content: "written again", updatedAt: Date.now() });
      await one.flush();
    }));
    await two.load("lex", loadRecovery);
    // The copy read was the discarded one: it is never shown as the draft. Like any save another tab
    // commits during a load, the new one shows with the next announcement of its key.
    assert.equal(two.get(draft, draft.path), undefined);
    await two.refresh([key]);
    assert.equal(two.get(draft, draft.path)?.content, "written again");
    assert.deepEqual(two.list(draft).map((value) => value.content), ["written again"]);
  }
});
test("another tab's announcement never brings back a copy its discard record hides", async () => {
  const { disk, db, key } = await discardedDuringMove();
  // A damaged legacy record makes the second store load the recovery code; the first runs without it.
  for (const damaged of [false, true]) {
    if (damaged) disk.setItem("astro-site-editor:draft:v1:damaged", "{");
    const store = new DraftStore(disk, db);
    await store.load("lex", loadRecovery);
    await store.refresh([key]);
    assert.equal(store.get(draft, draft.path), undefined, `damaged ${damaged}`);
    assert.deepEqual(store.list(draft), [], `damaged ${damaged}`);
  }
});
test("a draft saved again over a discarded copy the database still holds shows after a reload", async () => {
  const { disk, db, key } = await discardedDuringMove();
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  // Its time is older than the discard: only the save's own change record in place of the discard lets it show after a reload.
  store.save({ ...draft, content: "written again", updatedAt: 2 });
  await store.flush();
  assert.deepEqual(draftKeys(db), [key]);
  assert.deepEqual(discardKeys(db), []);
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path)?.content, "written again");
});
test("a save and discard in another tab hold across every await of this tab's load over an older discard record", async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    // An earlier discard left its record; no copy of the draft is stored anywhere.
    const stored = db.write([[discardRecordKey(key), { ...draft, repo: "", baseSha: null, original: "", content: "", updatedAt: 1 }]]);
    // A damaged legacy record stays stored, so every start asks for the recovery code.
    disk.setItem("astro-site-editor:draft:v1:damaged", "{");
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    const done = stored.then(() => one.load("lex", failedImport)).then(() => two.load("lex", loadRecovery));
    return { done, disk, db, key, one, two };
  }, async run => {
    // A tab without the database keeps its copy in localStorage; tab one saves the draft, then discards it.
    run.disk.setItem(run.key, JSON.stringify({ ...draft, content: "fallback copy", updatedAt: 5 }));
    run.one.save({ ...draft, content: "saved again", updatedAt: 6 });
    await run.one.flush();
    run.one.remove(draft, draft.path);
    await run.one.flush();
  }, async run => {
    assert.deepEqual(run.two.list(draft), []);
    assert.ok(run.db.map.has(discardRecordKey(run.key)), "the newer discard record is still stored");
    const again = new DraftStore(run.disk, run.db);
    await again.load("lex", loadRecovery);
    assert.equal(again.get(draft, draft.path), undefined);
    assert.deepEqual(again.list(draft), []);
  });
  assert.ok(count >= 3);
});
test("a discard in a tab that finished its recovery holds across every await of another tab's move", async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    disk.setItem(key, JSON.stringify(draft));
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    return { done: two.load("lex", loadRecovery), disk, db, key, one };
  }, async run => {
    // Tab one moves the copy, removes it from localStorage and ends its load; then the draft is discarded there.
    await run.one.load("lex", loadRecovery);
    run.one.remove(draft, draft.path);
    await run.one.flush();
  }, async run => {
    assert.equal(run.db.map.has(run.key), false, "the move wrote no copy back after the discard");
    const again = new DraftStore(run.disk, run.db);
    await again.load("lex", loadRecovery);
    assert.deepEqual(again.list(draft), []);
  });
  assert.ok(count >= 4);
});
test("a discard after the recovery finished leaves its record when localStorage holds a copy again", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  await db.write([[key, draft]]);
  // A damaged legacy record stays stored, so this start has the recovery code; it leaves no legacy draft to read.
  disk.setItem("astro-site-editor:draft:v1:damaged", "{");
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  // A tab without the database then keeps its copy in localStorage.
  disk.setItem(key, JSON.stringify({ ...draft, content: "fallback copy", updatedAt: 5 }));
  store.remove(draft, draft.path);
  await store.flush();
  assert.ok(db.map.has(discardRecordKey(key)), "the discard left its record");
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.deepEqual(again.list(draft), []);
  assert.equal(disk.getItem(key), null);
});
for (const code of ["without", "with"] as const) test(`a refresh never shows the copy a discard record hid when another tab saves between its reads (${code} the recovery code)`, async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    // A copy another tab was moving when the draft was discarded: stored, and hidden by the discard record.
    const stored = db.write([
      [key, { ...draft, content: "discarded text", updatedAt: 3 }],
      [discardRecordKey(key), { ...draft, repo: "", baseSha: null, original: "", content: "", updatedAt: 5 }],
    ]);
    // A damaged legacy record stays stored, so a start asks for the recovery code.
    disk.setItem("astro-site-editor:draft:v1:damaged", "{");
    const one = new DraftStore(disk, db);
    const two = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    const done = stored.then(() => one.load("lex", failedImport)).then(() => two.load("lex", code === "with" ? loadRecovery : failedImport))
      .then(() => two.refresh([key]));
    return { done, key, one, two };
  }, async run => {
    run.one.save({ ...draft, content: "saved again", updatedAt: 6 });
    await run.one.flush();
  }, async run => {
    assert.notEqual(run.two.get(draft, draft.path)?.content, "discarded text");
    // The save's announcement, once the tab has loaded.
    await run.two.refresh([run.key]);
    assert.equal(run.two.get(draft, draft.path)?.content, "saved again");
  });
  assert.ok(count >= 4);
});
test("a discard record stays while a copy it hides is stored, and no load removes one on its own", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  const discards = () => [...db.map.keys()].filter((name) => name.startsWith("astro-site-editor:discard:v1:"));
  await db.write([[key, draft]]);
  disk.setItem(key, JSON.stringify(draft));
  // A damaged legacy record stays stored, so every start loads the recovery code.
  disk.setItem("astro-site-editor:draft:v1:damaged", "{");
  const getItem = disk.getItem;
  disk.getItem = () => { throw new Error("Legacy storage temporarily unreadable"); };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  store.remove(draft, draft.path);
  await store.flush();
  assert.equal(discards().length, 1);
  const [name] = discards(), record = db.map.get(name)!;
  // A database copy no newer than the discard (another tab's migration, racing it) keeps the record.
  await db.write([[key, draft]]);
  disk.getItem = getItem;
  const racing = new DraftStore(disk, db);
  await racing.load("lex", loadRecovery);
  assert.equal(racing.get(draft, draft.path), undefined);
  assert.equal(disk.getItem(key), null);
  assert.deepEqual(discards(), [name]);
  // Without that copy the record stays as well: a load never writes a discard record on its own (a
  // save or a discard in another tab could have replaced it since it was read).
  await db.write([[key, null], [name, record]]);
  for (const reload of [1, 2]) {
    const again = new DraftStore(disk, db);
    await again.load("lex", loadRecovery);
    assert.deepEqual(again.list(draft), [], `reload ${reload}`);
    assert.deepEqual([...db.map], [[name, record]], `reload ${reload}`);
  }
});
test("failed legacy cleanup says an old copy is still stored, and never brings the discarded draft back", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  disk.setItem(key, JSON.stringify(draft));
  const getItem = disk.getItem, removeItem = disk.removeItem;
  disk.getItem = () => { throw new Error("Temporarily unreadable"); };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  disk.getItem = getItem;
  disk.removeItem = () => { throw new Error("Removal denied"); };
  store.remove(draft, draft.path);
  await store.flush();
  // The discard committed with its record: nothing failed to save, and the earlier notice stays.
  assert.equal(store.error, null);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  assert.equal(disk.getItem(key), JSON.stringify(draft));
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path), undefined);
  assert.deepEqual(again.list(draft), []);
  disk.removeItem = removeItem;
  store.remove(draft, draft.path);
  await store.flush();
  assert.equal(store.error, null);
  assert.equal(disk.getItem(key), null);
  // A clean write clears only the cleanup's own notice.
  assert.match(store.notice!, /Some drafts could not be recovered/);
});
for (const change of ["save", "discard"] as const) test(`a failed cleanup after a ${change} is a notice, never a failed save`, async () => {
  const disk = storage(), memory = memoryDrafts(), key = draftKey(draft, draft.path);
  const newer = JSON.stringify({ ...draft, content: "another tab's copy", updatedAt: 2 });
  disk.setItem(key, JSON.stringify(draft));
  // Another tab writes a newer localStorage copy while this tab loads: reads keep consulting localStorage.
  const db: DraftDatabase = { ...memory, load: async from => {
    if (from.includes("draft:v1:")) disk.setItem(key, newer);
    return memory.load(from);
  } };
  const store = new DraftStore(disk, db), errors: string[] = [], notices: (string | null)[] = [];
  store.onError = message => { errors.push(message); };
  store.onNotice = () => { notices.push(store.notice); };
  await store.load("lex", loadRecovery);
  assert.equal(store.notice, null);
  const removeItem = disk.removeItem;
  disk.removeItem = () => { throw new Error("Removal denied"); };
  const write = (updatedAt: number) => change === "save"
    ? store.save({ ...draft, content: "mine", updatedAt })
    : store.remove(draft, draft.path);
  assert.equal(write(3), true);
  await store.flush();
  // The change committed (a save deletes the discard record, a discard puts it); only the old copy stays.
  assert.equal(store.error, null);
  assert.deepEqual(errors, []);
  assert.match(store.notice!, /old copy of a draft is still stored/);
  // Told at once, so the open editors show it without waiting for another redraw.
  assert.deepEqual(notices, [store.notice]);
  assert.equal(disk.getItem(key), newer);
  const again = new DraftStore(disk, memory);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path)?.content, change === "save" ? "mine" : undefined);
  disk.setItem(key, newer);
  disk.removeItem = removeItem;
  assert.equal(write(4), true);
  await store.flush();
  assert.equal(store.notice, null);
  assert.equal(notices.at(-1), null);
  assert.equal(disk.getItem(key), null);
});
for (const cleanup of ["fails", "succeeds"] as const) test(`a write still running at sign-out leaves the next session's notice alone when its cleanup ${cleanup}`, async () => {
  const disk = storage(), memory = memoryDrafts(), key = draftKey(draft, draft.path);
  const newer = JSON.stringify({ ...draft, content: "another tab's copy", updatedAt: 2 });
  disk.setItem(key, JSON.stringify(draft));
  let hold: Promise<void> | undefined, resume = () => {};
  const db: DraftDatabase = { ...memory,
    load: async from => {
      if (from.includes("draft:v1:")) disk.setItem(key, newer);
      return memory.load(from);
    },
    write: async changes => { await hold; return memory.write(changes); },
  };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  if (cleanup === "fails") disk.removeItem = () => { throw new Error("Removal denied"); };
  hold = new Promise(resolve => { resume = resolve; });
  store.save({ ...draft, content: "mine", updatedAt: 3 });
  const written = store.flush();
  store.release();
  // The next session's own notice, which the old write must neither replace nor clear.
  const next = cleanup === "fails" ? null : "Browser storage could not be updated. An old copy of a draft is still stored in this browser.";
  store.notice = next;
  resume();
  await written;
  assert.equal(store.notice, next);
  assert.equal(store.error, null);
});
test("invalid fallback records report incomplete recovery without deleting their bytes", () => {
  const disk = storage(), key = draftKey(draft, draft.path), raw = JSON.stringify({ version: 1 });
  disk.setItem(key, raw);
  const store = new DraftStore(disk);
  assert.equal(store.get(draft, draft.path), undefined);
  assert.match(store.notice!, /Some drafts could not be recovered/);
  assert.equal(disk.getItem(key), raw);
});
for (const phase of ["migration", "flush"] as const) test(`legacy cleanup preserves another tab's newer fallback draft across every ${phase} await`, async () => {
  const count = await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    disk.setItem("astro-site-editor:draft:v1:unreadable", "{");
    const getItem = disk.getItem;
    disk.getItem = name => {
      if (name.endsWith(":unreadable")) throw new Error("Unreadable record");
      return getItem(name);
    };
    if (phase === "migration") disk.setItem(key, JSON.stringify(draft));
    const store = new DraftStore(disk, {
      ...db,
      get: phase === "migration" ? race.port("get", name => db.get(name)) : name => db.get(name),
      load: phase === "migration" ? race.port("load", from => db.load(from)) : from => db.load(from),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
      write: race.port("write", changes => db.write(changes)),
    });
    const done = store.load("lex", loadRecovery).then(async () => {
      if (phase === "flush") {
        disk.setItem(key, JSON.stringify(draft));
        store.save({ ...draft, content: "database edit", updatedAt: 2 });
        await store.flush();
      }
    });
    return { done, disk, db, key };
  }, run => {
    // Saved now, as a tab saves: after this tab's own change, whose change record holds the time it was made.
    new DraftStore(run.disk).save({ ...draft, content: "newer from another tab", updatedAt: Date.now() + 1 });
  }, async run => {
    assert.equal(JSON.parse(run.disk.getItem(run.key)!).content, "newer from another tab");
    const again = new DraftStore(run.disk, run.db);
    await again.load("lex", loadRecovery);
    assert.equal(again.get(draft, draft.path)?.content, "newer from another tab");
  });
  assert.ok(count > 0);
});
test("discard cleanup preserves a newer fallback edit queued before the flush starts", async () => {
  const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
  disk.setItem("astro-site-editor:draft:v1:unreadable", "{");
  const getItem = disk.getItem;
  disk.getItem = name => {
    if (name.endsWith(":unreadable")) throw new Error("Unreadable record");
    return getItem(name);
  };
  const store = new DraftStore(disk, db);
  await store.load("lex", loadRecovery);
  store.remove(draft, draft.path);
  new DraftStore(disk).save({ ...draft, content: "newer before flush", updatedAt: Date.now() + 1 });
  await store.flush();
  assert.equal(JSON.parse(disk.getItem(key)!).content, "newer before flush");
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.get(draft, draft.path)?.content, "newer before flush");
});
test("another tab cleaning up the same legacy copy is not incomplete recovery", async () => {
  await forEachAwait(race => {
    const disk = storage(), db = memoryDrafts(), key = draftKey(draft, draft.path);
    disk.setItem(key, JSON.stringify(draft));
    const store = new DraftStore(disk, {
      get: race.port("get", name => db.get(name)), pair: race.port("pair", (name, other) => db.pair(name, other)),
      load: race.port("load", from => db.load(from)), write: race.port("write", changes => db.write(changes)),
      update: race.port("update", (keys, decide) => db.update(keys, decide)),
    });
    return { done: store.load("lex", loadRecovery), disk, db, key, store };
  }, async run => {
    // As the recovery code cleans up: the copy leaves localStorage only once the database holds it.
    await run.db.write([[run.key, draft]]);
    run.disk.removeItem(run.key);
  }, run => {
    assert.deepEqual(run.store.get(draft, draft.path), draft);
    assert.equal(run.store.notice, null);
  });
});
test("once loaded, writes go through to the database shortly after, coalesced, and survive a fresh store", async () => {
  const disk = storage(), db = memoryDrafts();
  let writes = 0;
  const counted: DraftDatabase = { ...db, update: (keys, decide) => { writes++; return db.update(keys, decide); } };
  const store = new DraftStore(disk, counted);
  await store.load("lex", loadRecovery);
  const big = "x".repeat(900 * 1024);
  for (let i = 0; i < 8; i++) assert.equal(store.save({ ...draft, path: `big-${i}.txt`, content: big + i }), true);
  store.save({ ...draft, content: "draft 2" });
  // Read at once from memory; nothing touched localStorage.
  assert.equal(store.list(draft).length, 9);
  assert.equal(disk.length, 0);
  await store.flush();
  assert.equal(writes, 1);
  store.remove(draft, "big-0.txt");
  await new Promise((resolve) => setTimeout(resolve, 300));
  assert.equal(writes, 2);
  store.release();
  assert.equal(store.list(draft).length, 0);
  const again = new DraftStore(disk, db);
  await again.load("lex", loadRecovery);
  assert.equal(again.list(draft).length, 8);
  assert.equal(again.get(draft, draft.path)?.content, "draft 2");
  assert.equal(again.get(draft, "big-0.txt"), undefined);
});
test("a change made after the system clock stepped back still wins over this tab's earlier one", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const db = memoryDrafts(), store = new DraftStore(storage(), db);
  await store.load("lex", loadRecovery);
  store.save({ ...draft, content: "one" });
  await store.flush();
  // A time sync moves the clock back five seconds.
  t.mock.timers.setTime(995_000);
  store.save({ ...draft, content: "two" });
  await store.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(store.get(draft, draft.path)?.content, "two");
  assert.equal(db.map.get(draftKey(draft, draft.path))?.content, "two");
});
for (const how of ["a reload", "a recovering reload", "another tab"] as const) test(`after the system clock stepped back, a change made in ${how} still wins over the newer-stamped one it read`, async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 1_000_000 });
  const db = memoryDrafts(), disk = storage(), one = new DraftStore(storage(), db), two = new DraftStore(disk, db);
  await one.load("lex", loadRecovery);
  // A localStorage copy of another draft makes the reload start with the recovery code.
  if (how === "a recovering reload") disk.setItem(draftKey(draft, "other.md"), JSON.stringify({ ...draft, path: "other.md", updatedAt: 1 }));
  if (how === "another tab") await two.load("lex", loadRecovery);
  one.save({ ...draft, content: "one" });
  await one.flush();
  t.mock.timers.setTime(995_000);
  // The other store reads the change: at its load, or when the first tab announces it.
  if (how !== "another tab") await two.load("lex", loadRecovery);
  else await two.refresh([draftKey(draft, draft.path)]);
  assert.equal(two.get(draft, draft.path)?.content, "one");
  two.save({ ...draft, content: "two" });
  await two.flush();
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(two.get(draft, draft.path)?.content, "two");
  assert.equal(db.map.get(draftKey(draft, draft.path))?.content, "two");
});
test("a normal start deletes discard records over 30 days old with no draft beside them, and keeps the rest", async (t) => {
  const day = 24 * 60 * 60 * 1000, now = 100 * day;
  t.mock.timers.enable({ apis: ["Date"], now });
  const discarded = (path: string, at: number, keep?: number): [string, SavedDraft][] => [
    [discardRecordKey(draftKey(draft, path)), { ...draft, path, repo: "", baseSha: null, original: "", content: "", updatedAt: at }],
    ...keep === undefined ? [] : [[draftKey(draft, path), { ...draft, path, updatedAt: keep }] as [string, SavedDraft]]];
  const db = memoryDrafts();
  await db.write([...discarded("old.md", now - 31 * day), ...discarded("recent.md", now - 29 * day),
    // A copy its discard hides (another tab was moving it): its record stays while the copy is stored.
    ...discarded("hidden.md", now - 31 * day, now - 32 * day)]);
  await db.write([[discardRecordKey(draftKey(draft, "saved.md")), { savedAt: now - 40 * day }], [draftKey(draft, "saved.md"), { ...draft, path: "saved.md" }]]);
  const store = new DraftStore(storage(), db);
  await store.load("lex", loadRecovery);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(discardKeys(db).sort(), ["hidden.md", "recent.md"].map((path) => discardRecordKey(draftKey(draft, path))).sort());
  assert.equal(db.map.has(discardRecordKey(draftKey(draft, "saved.md"))), true);
  assert.equal(store.get(draft, "hidden.md"), undefined);
  // With a localStorage copy left to recover, nothing is deleted: the old record may still have to hide it.
  const disk = storage(), kept = memoryDrafts();
  await kept.write(discarded("old.md", now - 31 * day));
  disk.setItem(draftKey(draft, "old.md"), JSON.stringify({ ...draft, path: "old.md", updatedAt: now - 32 * day }));
  const recovering = new DraftStore(disk, kept);
  await recovering.load("lex", loadRecovery);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(discardKeys(kept).length, 1);
  assert.equal(recovering.get(draft, "old.md"), undefined);
  // Nor when the recovery code could not be fetched: the copy is still in localStorage.
  const failed = memoryDrafts(), left = storage();
  await failed.write(discarded("old.md", now - 31 * day));
  left.setItem(draftKey(draft, "old.md"), JSON.stringify({ ...draft, path: "old.md", updatedAt: now - 32 * day }));
  await new DraftStore(left, failed).load("lex", () => Promise.reject(new Error("offline")));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(discardKeys(failed).length, 1);
  const later = new DraftStore(left, failed);
  await later.load("lex", loadRecovery);
  assert.equal(later.get(draft, "old.md"), undefined);
});
test("a write the database refuses sets the error, the rest still commit, and the next write retries it", async () => {
  const db = memoryDrafts();
  let full = true;
  const store = new DraftStore(storage(), {
    ...db,
    update: (keys, decide) => db.update(keys, (records) => {
      const changes = decide(records) ?? [];
      if (full && changes.some(([, value]) => value && "content" in value && value.content === "huge")) throw new DOMException("full", "QuotaExceededError");
      return changes;
    }),
  });
  const errors: string[] = [];
  store.onError = (message) => errors.push(message);
  await store.load("lex", loadRecovery);
  store.save({ ...draft, content: "huge" });
  store.save({ ...draft, path: "small.txt" });
  await store.flush();
  assert.match(store.error!, /could not be saved in this browser/);
  assert.equal(errors.length, 1);
  assert.equal(db.map.get(draftKey(draft, "small.txt"))?.content, "draft");
  assert.equal(store.get(draft, draft.path)?.content, "huge");
  assert.equal(store.save({ ...draft, path: "other.txt" }), false);
  full = false;
  await store.flush();
  assert.equal(store.error, null);
  assert.equal(db.map.get(draftKey(draft, draft.path))?.content, "huge");
});
test("another tab's committed drafts are read again", async () => {
  const db = memoryDrafts();
  const one = new DraftStore(storage(), db), two = new DraftStore(storage(), db);
  one.announce = (keys) => void two.refresh(keys);
  await one.load("lex", loadRecovery);
  await two.load("lex", loadRecovery);
  one.save(draft);
  await one.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(two.get(draft, draft.path)?.content, "draft");
  one.remove(draft, draft.path);
  await one.flush();
  await new Promise((resolve) => setTimeout(resolve, 0));
  assert.equal(two.get(draft, draft.path), undefined);
});

test("indexedDbDrafts upgrades v1 without recreating drafts or losing the manual editor's records", async (t) => {
  // This small upgrade/read fixture starts with the v1 store; transactions are read-only here.
  const partial = <T>(value: Partial<T>): T => value as T;
  const stores = new Map<string, Map<string, SavedDraft>>([["drafts", new Map([[draftKey(draft, draft.path), structuredClone(draft)]])]]);
  const event = new Event("success");
  const result = <T>(value: T) => {
    const request = partial<IDBRequest<T>>({ result: structuredClone(value) });
    queueMicrotask(() => request.onsuccess?.call(request, event));
    return request;
  };
  const factory = partial<IDBFactory>({ open(_name, version) {
    assert.equal(version, 2);
    const db = partial<IDBDatabase>({
      objectStoreNames: partial<DOMStringList>({ contains: (name) => stores.has(name) }),
      createObjectStore(name) {
        assert.equal(stores.has(name), false);
        stores.set(name, new Map()); return partial<IDBObjectStore>({});
      },
      transaction(name) {
        const rows = stores.get(String(name))!;
        return partial<IDBTransaction>({ objectStore: () => partial<IDBObjectStore>({
          get: (key) => result(rows.get(String(key))),
          getAll: () => result([...rows.values()]),
          getAllKeys: () => result([...rows.keys()]),
        }) });
      },
    });
    const request = partial<IDBOpenDBRequest>({ result: db });
    queueMicrotask(() => { request.onupgradeneeded?.call(request, partial<IDBVersionChangeEvent>({ oldVersion: 1 })); request.onsuccess?.call(request, event); });
    return request;
  } });
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "IDBKeyRange");
  Object.defineProperty(globalThis, "IDBKeyRange", { configurable: true, value: { bound: () => ({}) } });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, "IDBKeyRange", descriptor); else Reflect.deleteProperty(globalThis, "IDBKeyRange"); });
  const db = indexedDbDrafts("upgrade-drafts", factory), store = new DraftStore(storage(), db);
  assert.deepEqual(await db.get(draftKey(draft, draft.path)), draft);
  await store.load("lex", loadRecovery);
  assert.deepEqual(store.get(draft, draft.path), draft);
  assert.deepEqual([...stores.keys()], ["drafts", "receipts", "workspaces", "conversations"]);
});
/** A draft store on a fake IndexedDB whose page can leave (`fake.state.pageGone`) before the database answers. */
async function leavingStore(t: TestContext) {
  const descriptor = Object.getOwnPropertyDescriptor(globalThis, "IDBKeyRange");
  Object.defineProperty(globalThis, "IDBKeyRange", { configurable: true, value: { bound: (lower: string, upper: string) => ({ lower, upper }) } });
  t.after(() => { if (descriptor) Object.defineProperty(globalThis, "IDBKeyRange", descriptor); else Reflect.deleteProperty(globalThis, "IDBKeyRange"); });
  const fake = fakeIndexedDB(), db = indexedDbDrafts("leaving-drafts", fake.factory);
  /** Checked writes (`update`) the store started. */
  const checked = { count: 0 };
  const store = new DraftStore(storage(), { ...db, update: (...args) => { checked.count++; return db.update(...args); } });
  await store.load("lex", loadRecovery);
  // The fake runs each request on its own setImmediate turn: settled once it has been idle for two turns in a row
  // (a transaction a failure starts is queued within the turn that failed). Counted in turns, not milliseconds, so a
  // busy machine does not cut it short.
  const settle = async () => {
    for (let turn = 0, quiet = 0; quiet < 2; turn++) {
      assert.ok(turn < 10_000, "the fake database never settled");
      await new Promise((done) => setImmediate(done));
      quiet = fake.idle() ? quiet + 1 : 0;
    }
  };
  /** The page leaves: the store flushes as on pagehide, and no answer from the database reaches it again. */
  const reload = async () => {
    fake.state.pageGone = false;
    const next = new DraftStore(storage(), db);
    await next.load("lex", loadRecovery);
    return next;
  };
  const close = () => { void store.flush(true); db.cancelChecks?.(); fake.state.pageGone = true; };
  const leave = async () => { close(); await settle(); return reload(); };
  return { fake, store, leave, settle, checked, reload, close };
}
const aboutDraft: SavedDraft = { ...draft, path: "src/about.astro", content: "about draft" };
for (const size of [20, 1_000_000]) test(`a ${size}-character paste survives leaving during a draft read`, async t => {
  const { store, leave, checked } = await leavingStore(t);
  const content = "p".repeat(size);
  store.save({ ...draft, content });
  void store.flush();
  assert.equal(checked.count, 1);
  const next = await leave();
  assert.ok(next.get(draft, draft.path)?.content === content);
  assert.equal(next.alternatives.size, 0);
});

test("reverting a paste while its write is pending keeps the earlier edit", async t => {
  const { store, leave } = await leavingStore(t);
  store.save({ ...draft, content: "pasted" });
  void store.flush();
  store.save(draft);
  assert.equal((await leave()).get(draft, draft.path)?.content, draft.content);
});

test("a closing paste cannot replace the draft another tab committed", async t => {
  const { store, reload, leave } = await leavingStore(t);
  const other = await reload();
  other.save({ ...draft, content: "other tab" });
  await other.flush();
  store.save({ ...draft, content: "pasted" });
  void store.flush();
  const next = await leave();
  assert.equal(next.get(draft, draft.path)?.content, "other tab");
  assert.equal(next.alternatives.get(draftKey(draft, draft.path))?.[0].content, "pasted");
});

test("a full store keeps the saved draft and reports the unsaved paste", async t => {
  const { store, fake, leave } = await leavingStore(t);
  store.save(draft);
  await store.flush();
  fake.state.failPutsInto = "drafts";
  fake.state.failure = "QuotaExceededError";
  store.save({ ...draft, content: "pasted" });
  await store.flush();
  assert.match(store.error ?? "", /could not be saved/);
  assert.equal(store.get(draft, draft.path)?.content, "pasted");
  assert.equal((await leave()).get(draft, draft.path)?.content, draft.content);
});

test("a checked draft commits as soon as the last comparison finishes, before the page goes away", async t => {
  const { fake, settle } = await leavingStore(t);
  const db = indexedDbDrafts("leaving-drafts", fake.factory);
  const key = draftKey(draft, draft.path);
  let checked = false;
  void db.update([key, discardRecordKey(key)], () => {
    checked = true;
    fake.state.pageGone = true;
    return [[key, draft], changeRecord(key, draft, draft.updatedAt)];
  });
  await settle();
  assert.ok(checked);
  assert.deepEqual(draftRows(fake).get(key), draft);
  assert.deepEqual(fake.stores.get("drafts")!.get(discardRecordKey(key)), { savedAt: draft.updatedAt });
});
test("the last typing is stored when the page leaves before the database answers", async (t) => {
  const { fake, store, leave } = await leavingStore(t);
  store.save({ ...draft, content: "typed just before leaving" });
  await leave();
  assert.equal((draftRows(fake).get(draftKey(draft, draft.path)) as SavedDraft | undefined)?.content, "typed just before leaving");
});
test("a draft removed as the page leaves (a reload right after Publish) is gone when the page comes back", async (t) => {
  const { fake, store, leave } = await leavingStore(t);
  store.save(draft);
  await store.flush();
  assert.ok(draftRows(fake).has(draftKey(draft, draft.path)));
  store.remove(draft, draft.path);
  await leave();
  assert.equal(draftRows(fake).has(draftKey(draft, draft.path)), false);
  assert.ok(fake.stores.get("drafts")!.has(discardRecordKey(draftKey(draft, draft.path))));
});
test("a change whose checked write still waits for its answer is stored when the page leaves", async (t) => {
  const { fake, store, leave } = await leavingStore(t);
  store.save(draft);
  void store.flush();
  store.save(aboutDraft);
  await leave();
  assert.equal((draftRows(fake).get(draftKey(draft, draft.path)) as SavedDraft | undefined)?.content, "draft");
  assert.equal((draftRows(fake).get(draftKey(aboutDraft, aboutDraft.path)) as SavedDraft | undefined)?.content, "about draft");
});
test("a change a failed write gave back is not written over another tab's newer one as the page leaves", async (t) => {
  const { fake, store, leave } = await leavingStore(t);
  const key = draftKey(draft, draft.path);
  fake.state.failPutAt = 1;
  store.save({ ...draft, content: "failed to save" });
  await store.flush();
  assert.equal(draftRows(fake).has(key), false);
  // Another tab saves the same file later.
  const later = Date.now() + 60_000;
  fake.stores.get("drafts")!.set(key, { ...draft, content: "another tab's save", updatedAt: later });
  fake.stores.get("drafts")!.set(discardRecordKey(key), { savedAt: later });
  await leave();
  assert.equal((draftRows(fake).get(key) as SavedDraft | undefined)?.content, "another tab's save");
});
test("a leaving page keeps its own words without overwriting another tab's newer draft", async (t) => {
  const { fake, store, leave } = await leavingStore(t);
  const key = draftKey(draft, draft.path), later = Date.now() + 60_000;
  fake.stores.get("drafts")!.set(key, { ...draft, content: "another tab's save", updatedAt: later });
  fake.stores.get("drafts")!.set(discardRecordKey(key), { savedAt: later });
  store.save({ ...draft, content: "this tab" });
  await leave();
  assert.equal((draftRows(fake).get(key) as SavedDraft | undefined)?.content, "another tab's save");
  assert.equal((fake.stores.get("drafts")!.get(discardRecordKey(key)) as { savedAt: number }).savedAt, later);
});
test("a failed older write of a file does not hold back the newer one still waiting when the page leaves", async (t) => {
  const { fake, store, settle, reload, close } = await leavingStore(t);
  store.save({ ...draft, content: "older" });
  void store.flush();
  store.save({ ...draft, content: "newer" });
  void store.flush();
  fake.state.failPutAt = 1;
  // The older write fails while the newer one waits for its answer: the page leaves right then.
  store.onError = close;
  await settle();
  assert.equal(fake.state.pageGone, true);
  await reload();
  assert.equal((draftRows(fake).get(draftKey(draft, draft.path)) as SavedDraft | undefined)?.content, "newer");
});
test("leaving the page flushes without the newest check; hiding it flushes with it; asking to leave flushes nothing", (t) => {
  const listeners = new Map<string, EventListenerOrEventListenerObject>();
  const listen = (name: string, listener: EventListenerOrEventListenerObject | null) => { if (listener) listeners.set(name, listener); };
  const fire = (name: string, persisted = false) => {
    const listener = listeners.get(name)!, event = Object.assign(new Event(name), { persisted });
    if (typeof listener === "function") listener(event); else listener.handleEvent(event);
  };
  // Only the parts of the page that draftStore() uses: no IndexedDB or BroadcastChannel, so it keeps drafts in memory.
  const target = { addEventListener: listen } satisfies Pick<Window, "addEventListener">;
  let visibility: DocumentVisibilityState = "visible";
  const page = { addEventListener: listen, get visibilityState() { return visibility; } } satisfies Pick<Document, "addEventListener" | "visibilityState">;
  for (const [name, value] of Object.entries({ window: target, document: page, indexedDB: undefined, BroadcastChannel: undefined })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => { if (descriptor) Object.defineProperty(globalThis, name, descriptor); else Reflect.deleteProperty(globalThis, name); });
  }
  // draftStore() keeps this instance, with the recording flush, for the rest of the file: no other test here calls it.
  const store = draftStore(), calls: (boolean | undefined)[][] = [];
  store.flush = (...args: [boolean?]) => { calls.push(args); return Promise.resolve(); };
  fire("pagehide");
  fire("visibilitychange");
  visibility = "hidden";
  fire("visibilitychange");
  fire("pageshow");
  fire("pageshow", true);
  assert.deepEqual(calls, [[true], [], []]);
  // A checked write started on beforeunload would hold the store, and pagehide's write behind it would be lost.
  assert.equal(listeners.has("beforeunload"), false);
});
test("when a leaving page's write fails, each change is tried again without waiting for answers", async (t) => {
  const { fake, store, settle, checked, reload } = await leavingStore(t);
  store.save(draft);
  store.save(aboutDraft);
  fake.state.failPutAt = 1;
  void store.flush(true);
  await settle();
  assert.equal(checked.count, 0);
  await reload();
  assert.equal((draftRows(fake).get(draftKey(draft, draft.path)) as SavedDraft | undefined)?.content, "draft");
  assert.equal((draftRows(fake).get(draftKey(aboutDraft, aboutDraft.path)) as SavedDraft | undefined)?.content, "about draft");
});

test("a second file committing cannot clear the first file's quota warning", async () => {
  const db = memoryDrafts();
  let full = true;
  const store = new DraftStore(storage(), { ...db, async update(keys, decide) {
    if (full && keys.includes(draftKey(draft, draft.path))) throw new Error("Quota exceeded");
    return db.update(keys, decide);
  } });
  await store.load("lex", loadRecovery);
  store.save(draft);
  const first = store.flush();
  store.save({ ...draft, path: "other.md" });
  await Promise.all([first, store.flush()]);
  assert.match(store.error ?? "", /could not be saved/);
  full = false;
  await store.flush();
  assert.equal(store.error, null);
  assert.equal(db.map.get(draftKey(draft, draft.path))?.content, draft.content);
});

test("two tabs leave different versions for review, then settle only the reviewed copy", async () => {
  const db = memoryDrafts();
  const open = async () => {
    const store = new DraftStore(storage(), db);
    await store.load(draft.account, loadRecovery);
    return store;
  };
  const first = await open(), second = await open();
  first.save(draft);
  second.save({ ...draft, content: "other version" });
  await second.flush();
  await first.flush(true);
  const next = await open();
  const key = draftKey(draft, draft.path);
  assert.equal(next.get(draft, draft.path)?.content, "other version");
  const other = next.alternatives.get(key)?.[0];
  assert.equal(other?.content, draft.content);
  await other!.settle();
  assert.equal((await open()).alternatives.size, 0);
  assert.equal(db.map.size, 2);
});

test("last words based on the stored draft are taken quietly on reload", async () => {
  const db = memoryDrafts(), one = new DraftStore(storage(), db);
  await one.load("lex", loadRecovery);
  one.save(draft);
  await one.flush();
  one.save({ ...draft, content: "last words" });
  await one.flush(true);
  const next = new DraftStore(storage(), db);
  await next.load("lex", loadRecovery);
  assert.equal(next.get(draft, draft.path)?.content, "last words");
  assert.equal(next.alternatives.size, 0);
  assert.equal(db.map.size, 2);
});

test("a draft checked before pagehide and its identical recovery copy settle once", async () => {
  const db = memoryDrafts(), one = new DraftStore(storage(), db);
  await one.load("lex", loadRecovery);
  one.save(draft);
  await Promise.all([one.flush(), one.flush(true)]);
  const next = new DraftStore(storage(), db);
  await next.load("lex", loadRecovery);
  assert.equal(next.get(draft, draft.path)?.content, draft.content);
  assert.equal(next.alternatives.size, 0);
  assert.equal(db.map.size, 2);
});

test("a surviving page retires its recovery copy only once its later words commit", async () => {
  const db = memoryDrafts();
  let full = true;
  const store = new DraftStore(storage(), { ...db, async update(keys, decide) {
    if (full) throw new Error("Quota exceeded");
    return db.update(keys, decide);
  } });
  await store.load("lex", loadRecovery);
  store.save(draft);
  await store.flush(true);
  store.save({ ...draft, content: "later" });
  await store.flush();
  assert.equal(db.map.size, 1);
  assert.equal(draftKeys(db).length, 0);
  full = false;
  await store.flush();
  assert.equal(db.map.size, 2);
  const next = new DraftStore(storage(), db);
  await next.load("lex", loadRecovery);
  assert.equal(next.get(draft, draft.path)?.content, "later");
  assert.equal(next.alternatives.size, 0);
});

test("a stale write on returning leaves the recovery copy for review", async () => {
  const db = memoryDrafts(), store = new DraftStore(storage(), db);
  await store.load("lex", loadRecovery);
  store.save(draft);
  await store.flush(true);
  const key = draftKey(draft, draft.path);
  await db.write([[key, { ...draft, content: "different" }], [discardRecordKey(key), { savedAt: Date.now() + 1000 }]]);
  await store.flush();
  const next = new DraftStore(storage(), db);
  await next.load("lex", loadRecovery);
  assert.equal(next.alternatives.get(key)?.[0].content, draft.content);
});

const reviewKey = draftKey(draft, draft.path);
async function recovered(copy: SavedDraft | null, current: SavedDraft | null, at: number) {
  const db = memoryDrafts(), store = new DraftStore(storage(), db);
  await store.load("lex", loadRecovery);
  if (copy) store.save(copy);
  else store.remove(draft, draft.path);
  await store.flush(true);
  await db.write([[reviewKey, current], changeRecord(reviewKey, current, at)]);
  const next = new DraftStore(storage(), db);
  await next.load("lex", loadRecovery);
  assert.equal(next.alternatives.size, 0);
  assert.equal([...db.map.keys()].some(key => key.startsWith(leavingPrefix)), false);
  return next.get(draft, draft.path);
}

const picture: SavedDraft = { ...draft, opaque: true, upload: { size: 2, type: "image/png" }, sourceSha: "b".repeat(40) };
const later = Number.MAX_SAFE_INTEGER;
test("a closing picture or opaque copy settles by time without a text review", async () => {
  const changed = { ...picture, sourceSha: "c".repeat(40) };
  assert.deepEqual(await recovered(picture, changed, later), changed);
  assert.deepEqual(await recovered(picture, changed, 1), picture);
  assert.equal(await recovered({ ...picture, upload: undefined }, null, later), undefined);
});
test("a discarded new file has no review, and a later new file returns", async () => {
  const added = { ...draft, baseSha: null };
  assert.equal(await recovered(added, null, later), undefined);
  assert.deepEqual(await recovered(added, null, 1), added);
});
test("a closing deletion never replaces different text, even when the deletion is newer", async () => {
  const deleted = { ...draft, deleted: true as const }, other = { ...draft, content: "other" };
  for (const at of [1, later]) {
    assert.deepEqual(await recovered(deleted, other, at), other);
    assert.deepEqual(await recovered(null, other, at), other);
  }
  assert.deepEqual(await recovered(other, deleted, later), deleted);
  assert.deepEqual(await recovered(other, deleted, 1), other);
});
test("equal words keep the newest base without a text review", async () => {
  for (const changed of [{ ...draft, original: "published" }, { ...draft, baseSha: "f".repeat(40) }]) {
    assert.deepEqual(await recovered(changed, draft, 1), changed);
    assert.deepEqual(await recovered(changed, draft, later), draft);
  }
});

test("settling a review at any await leaves a concurrent closing copy alone", async () => {
  await forEachAwait(race => {
    const db = memoryDrafts(), next = new DraftStore(storage(), db);
    const other = new DraftStore(storage(), db);
    const done = (async () => {
      const first = new DraftStore(storage(), db);
      await first.load("lex", loadRecovery);
      await other.load("lex", loadRecovery);
      first.save(draft);
      await first.flush(true);
      await db.write([[reviewKey, { ...draft, content: "stored" }]]);
      await next.load("lex", loadRecovery);
      next.flush = race.port("flush", next.flush.bind(next));
      db.write = race.port("remove copy", db.write.bind(db));
      await next.alternatives.get(reviewKey)![0].settle();
    })();
    return { done, db, other };
  }, async ({ other }) => {
    other.save({ ...draft, content: "concurrent" });
    await other.flush(true);
  }, async ({ db }) => {
    const next = new DraftStore(storage(), db);
    await next.load("lex", loadRecovery);
    assert.equal(next.get(draft, draft.path)?.content, "stored");
    assert.deepEqual(next.alternatives.get(reviewKey)?.map(item => item.content), ["concurrent"]);
  });
});

test("a review waits for its own file to save, even while another file keeps failing", async () => {
  const db = memoryDrafts(), first = new DraftStore(storage(), db);
  await first.load("lex", loadRecovery);
  first.save(draft);
  await first.flush(true);
  await db.write([[reviewKey, { ...draft, content: "stored" }]]);
  const next = new DraftStore(storage(), db);
  await next.load("lex", loadRecovery);
  const review = next.alternatives.get(reviewKey)![0], update = db.update.bind(db);
  let blocked = true;
  db.update = async (keys, decide) => {
    if (blocked || keys.includes(draftKey(aboutDraft, aboutDraft.path))) throw new Error("storage full");
    await update(keys, decide);
  };
  next.save(aboutDraft);
  next.save({ ...draft, content: "chosen" });
  assert.equal(await review.settle(), false);
  assert.equal(next.alternatives.size, 1);
  blocked = false;
  assert.equal(await review.settle(), true);
  assert.ok(next.error);
  assert.equal(db.map.get(reviewKey)?.content, "chosen");
  assert.equal(next.alternatives.size, 0);
});

test("a sign-out while a copy settles keeps the copy", async () => {
  const points = await forEachAwait(race => {
    const db = memoryDrafts(), next = new DraftStore(storage(), db);
    const done = (async () => {
      const first = new DraftStore(storage(), db);
      await first.load("lex", loadRecovery);
      first.save(draft);
      await first.flush(true);
      await db.write([[reviewKey, { ...draft, content: "stored" }]]);
      await next.load("lex", loadRecovery);
      next.flush = race.port("flush", next.flush.bind(next));
      return next.alternatives.get(reviewKey)![0].settle();
    })();
    return { db, next, done };
  }, ({ next }) => { next.release(); }, async ({ db, done }) => {
    assert.equal(await done, false);
    assert.equal([...db.map.keys()].filter(name => name.startsWith(leavingPrefix)).length, 1);
  });
  assert.ok(points);
});

for (const damage of ["copy", "stored draft"]) {
  test(`an unreadable ${damage} leaves both surrounding promotions in memory`, async () => {
    const db = memoryDrafts(), next = new DraftStore(storage(), db);
    const broken = { ...draft, path: "broken.md" };
    // `{}` and null stand for damaged records on purpose.
    for (const value of [draft, broken, aboutDraft]) {
      const key = draftKey(value, value.path), parent = { ...value, content: "before" };
      db.map.set(key, value === broken && damage === "stored draft" ? {} as SavedDraft : parent);
      const copy = { key, value, savedAt: 10, parents: [parent] };
      (db.map as Map<string, unknown>).set(leavingPrefix + key, value === broken && damage === "copy" ? null : copy);
    }
    await next.load(draft.account, loadRecovery);
    assert.deepEqual([draft, aboutDraft].map(value => next.get(value, value.path)?.content), [draft.content, aboutDraft.content]);
    assert.equal(next.notice, "Some drafts could not be recovered.");
    assert.deepEqual([...db.map.keys()].filter(name => name.startsWith(leavingPrefix)), [leavingPrefix + draftKey(broken, broken.path)]);
  });
}
