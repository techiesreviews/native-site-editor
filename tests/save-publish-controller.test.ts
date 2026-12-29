import { test } from "node:test";
import assert from "node:assert/strict";
import { createSavePublishController, type SavePublishPorts } from "../src/controllers/save-publish-controller.ts";
import type { DraftScope, SavedDraft } from "../src/drafts.ts";
import { forEachAwait } from "./support/await-race.ts";
import { createSaveAuthors, type NotedAuthor } from "../src/save-authors.ts";
import { listChanges } from "../src/file-changes.ts";
import { EMPTY_COMMIT, type PublishResult, type Snapshot } from "../shared/types.ts";

function deferred<T>() {
  let resolve!: (value: T) => void, reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}
const flush = () => new Promise<void>(resolve => setTimeout(resolve, 0));
const draft = (path: string, over: Partial<SavedDraft> = {}): SavedDraft =>
  ({ version: 1, account: "lex", repoId: 1, repo: "lex/site1", branch: "main", path, baseSha: "b".repeat(40), original: "old", content: "new", updatedAt: 1, ...over });
const snap = (commit = "a".repeat(40), branch = "main", extra: Partial<Snapshot> = {}): Snapshot => ({ commit, branch, entries: [], ...extra } as Snapshot);
const scope1: DraftScope = { account: "lex", repoId: 1, repo: "lex/site1", branch: "main" };
const result = (commit: string) => ({ commit, url: "u" } as PublishResult);
type Entry = { path: string; sha: string; mode: string; type: "blob" } | undefined;

function fixture() {
  const state = { generation: 1, account: "lex", repoId: 1, snapshot: snap() as Snapshot | undefined, visible: true };
  const drafts = new Map<string, SavedDraft>();
  const calls: unknown[][] = [];
  const answers: ReturnType<typeof deferred<unknown>>[] = [];
  const entries = new Map<string, ReturnType<typeof deferred<Entry>>>();
  const asked: ReturnType<typeof deferred<boolean>>[] = [];
  const questions: string[] = [];
  const log: string[] = [];
  const authorsForgotten: string[] = [];
  const refreshed = deferred<void>();
  const hooks: { get?: () => void } = {};
  let wake: (() => void) | undefined, unwoken = 0, loads = 0, resync = false, opened: string | undefined;
  const ports: SavePublishPorts = {
    stamp: () => {
      const epoch = state.generation, scope = JSON.stringify(ports.scope());
      const changed = () => JSON.stringify(ports.scope()) !== scope ? "scope" as const : state.generation !== epoch ? "generation" as const : undefined;
      return { holds: () => !changed(), changed };
    },
    snapshot: () => state.snapshot,
    scope: () => state.snapshot ? { account: state.account, repoId: state.repoId, repo: `lex/site${state.repoId}`, branch: state.snapshot.branch } : undefined,
    drafts: () => ({
      list: () => [...drafts.values()], get: (_s, path) => { hooks.get?.(); return drafts.get(path); },
      save: (value) => { drafts.set(value.path, value); return true; }, remove: (_s, path) => drafts.delete(path),
    }),
    api: <T>(action: string, body: Record<string, string>) => { calls.push([action, body]); const answer = deferred<unknown>(); answers.push(answer); return answer.promise as Promise<T>; },
    onWake: (check) => { wake = check; return () => { wake = undefined; unwoken++; }; },
    visible: () => state.visible,
    reload: async () => { loads++; },
    findEntry: (path) => { const answer = deferred<Entry>(); entries.set(path, answer); return answer.promise; },
    forget: (_s, path) => { log.push(`forget ${path}`); },
    settled: (path, text) => { log.push(`settled ${path} ${text} ${drafts.has(path) ? "before" : "after"} it goes`); },
    forgetAuthors: (_s, path) => { authorsForgotten.push(path); },
    redraw: () => { log.push("redraw"); },
    changed: () => { log.push("changed"); },
    release: (paths) => { log.push(`release ${[...paths].join(",")}`); return opened && paths.has(opened) ? opened : undefined; },
    openAfter: async (path) => { log.push(`open ${path ?? "-"}`); },
    announce: (text) => { log.push(text); },
    saved: () => { log.push("saved"); },
    adopt: (value) => { state.snapshot = value; log.push(`snapshot ${value.commit.slice(0, 1)}`); },
    showSaved: (commit) => { log.push(`shown ${commit.slice(0, 1)}`); refreshed.resolve(); },
    status: (text) => { log.push(text); },
    fail: (error) => { log.push(`error ${String(error)}`); },
    change: (path) => listChanges([...drafts.values()]).find((change) => change.path === path),
    openFile: () => opened,
    secondary: () => undefined,
    drop: (_s, path) => { log.push(`drop ${path}`); return false; },
    clearHistory: () => { log.push("clear history"); },
    resync: () => resync,
    fallback: () => "index.html",
    reopen: (wasOpen, back, styled) => { log.push(`reopen ${wasOpen} ${back ?? "-"} ${styled}`); },
    confirm: (question) => { questions.push(question.title); const answer = deferred<boolean>(); asked.push(answer); return answer.promise; },
  } satisfies SavePublishPorts;
  const controller = createSavePublishController(ports);
  return {
    controller, ports, state, drafts, calls, answers, entries, asked, questions, log, authorsForgotten, hooks, refreshed: refreshed.promise,
    wake: () => wake?.(), counts: () => ({ loads, unwoken }),
    open: (path?: string) => { opened = path; }, resyncing: (value: boolean) => { resync = value; },
  };
}

// A save lands on the scope it began on (ticket 23): once another scope is shown, its drafts
// there are still saved, but the head, the snapshot after it and its base are not the open one's.
test("a save finished after a switch lands on its own scope; the open one keeps its head, snapshot and base", async () => {
  const moves: Record<string, (s: ReturnType<typeof fixture>["state"]) => void> = {
    account: (s) => { s.account = "other"; }, repository: (s) => { s.repoId = 2; }, branch: (s) => { s.snapshot = snap(undefined, "dev"); },
    // Its branch shown again at a newer commit (pushed meanwhile): that load keeps its own.
    "newer commit": (s) => { s.generation++; s.snapshot = snap("c".repeat(40)); },
  };
  for (const [name, move] of Object.entries(moves)) {
    const f = fixture(), was = f.controller.proof(), landed: [DraftScope, boolean][] = [];
    f.ports.saved = (scope, _result, _submitted, shown) => { landed.push([scope, shown]); f.log.push("saved"); };
    move(f.state);
    f.controller.published(was, scope1, result("f".repeat(40)), [draft("index.html")]);
    await flush();
    assert.deepEqual(f.log, ["saved"], name);
    assert.deepEqual(landed, [[scope1, false]], `${name}: the save's own scope, its base not adopted`);
    assert.equal(f.calls.length, 0, `${name}: no snapshot is read for the open scope`);
    assert.equal(f.controller.trustedHead(), undefined, `${name}: the save's commit is not the open scope's head`);
  }
});

// Left and shown again (or reloaded) at the commit it was saved from: the save follows as on the same load.
test("a save finished after its branch was shown again at the same commit takes its head, snapshot and base", async () => {
  const f = fixture(), was = f.controller.proof(), landed: boolean[] = [];
  f.ports.saved = (_scope, _result, _submitted, shown) => { landed.push(shown); f.log.push("saved"); };
  f.state.generation++;
  f.state.snapshot = snap();
  f.controller.published(was, scope1, result("f".repeat(40)), [draft("index.html")]);
  assert.deepEqual(landed, [true]);
  assert.equal(f.controller.trustedHead(), "f".repeat(40));
  assert.deepEqual(f.calls[0], ["snapshot", { repo: "lex/site1", branch: "main", commit: "f".repeat(40) }]);
  f.answers[0].resolve(snap("f".repeat(40)));
  await flush();
  assert.deepEqual(f.log.slice(0, 2), ["saved", "snapshot f"], "the saved snapshot is adopted for the branch shown");
});

test("a save's refreshed snapshot of the same branch still takes the save", async () => {
  const refreshed = fixture(), was = refreshed.controller.proof();
  refreshed.state.snapshot = snap("e".repeat(40));
  refreshed.controller.published(was, scope1, result("f".repeat(40)), []);
  assert.deepEqual(refreshed.log, ["saved"], "a refreshed snapshot of the same branch still takes the save");
});

// One repository rule (src/workspace-session.ts): the head check and the refresh after a save
// both know the repository by its id, and the account whatever its capitals.
test("the snapshot after a save is the open repository's by id, whatever its name or the login's capitals", async () => {
  for (const saved of [{ ...scope1, repo: "lex/renamed" }, { ...scope1, account: "Lex" }]) {
    const f = fixture(), was = f.controller.proof();
    f.controller.published(was, saved, result("f".repeat(40)), []);
    assert.equal(f.controller.headFor(saved), "f".repeat(40));
    f.answers[0].resolve(snap("f".repeat(40)));
    await flush();
    assert.deepEqual(f.log, ["saved", "snapshot f", "shown f", "Selected files saved to GitHub."], saved.repo);
  }
  const other = fixture(), was = other.controller.proof();
  other.controller.published(was, { ...scope1, repoId: 2 }, result("f".repeat(40)), []);
  assert.equal(other.controller.headFor({ ...scope1, repoId: 2 }), undefined, "no head for a re-created repository of the same name");
  other.answers[0].resolve(snap("f".repeat(40)));
  await flush();
  assert.deepEqual(other.log, ["saved"], "a re-created repository of the same name is another");
});

test("head trust: a seen head is trusted, an empty repository commits onto the null commit", () => {
  const f = fixture();
  assert.equal(f.controller.trustedHead(), undefined);
  f.controller.seeHead("c".repeat(40));
  assert.equal(f.controller.trustedHead(), "c".repeat(40));
  assert.equal(f.controller.headFor(scope1), "c".repeat(40));
  assert.equal(f.controller.headFor({ ...scope1, branch: "dev" }), undefined);
  assert.equal(f.controller.headFor({ ...scope1, repoId: 2 }), undefined);
  const empty = fixture();
  empty.state.snapshot = snap(EMPTY_COMMIT, "main", { empty: true });
  assert.equal(empty.controller.headFor(scope1), EMPTY_COMMIT);
});

// Ticket am-33: a moved branch folds in where it is when it can (src/outside-merge.ts); the branch loads again only when
// the fold says it cannot, or fails.
test("a head check folds a moved branch in place, and loads it again only when the fold cannot", async () => {
  for (const [name, answer, loads] of [["folded", () => Promise.resolve(true), 0], ["cannot", () => Promise.resolve(false), 1], ["failed", () => Promise.reject(new Error("down")), 1]] as const) {
    const f = fixture(), folds: string[] = [];
    let live: (() => boolean) | undefined;
    f.ports.foldIn = (commit, still) => { folds.push(commit); live = still; return answer(); };
    void f.controller.checkHead(true);
    f.answers[0].resolve({ commit: "d".repeat(40) });
    await flush();
    assert.deepEqual(folds, ["d".repeat(40)], name);
    assert.equal(f.counts().loads, loads, name);
    assert.equal(f.controller.trustedHead(), "d".repeat(40), name);
    assert.equal(live?.(), true, `${name}: live while the load holds`);
    f.state.generation++;
    assert.equal(live?.(), false, `${name}: not once another load began`);
  }
});

test("a head check loads a moved branch once, throttled, and drops answers for another scope", async () => {
  const f = fixture();
  f.wake();
  assert.equal(f.calls.length, 1);
  f.wake();
  assert.equal(f.calls.length, 1, "throttled to one check per 15 seconds");
  f.answers[0].resolve({ commit: "d".repeat(40) });
  await flush();
  assert.equal(f.counts().loads, 1);
  assert.equal(f.controller.trustedHead(), "d".repeat(40));

  const g = fixture();
  void g.controller.checkHead(true);
  g.state.generation++;
  g.answers[0].resolve({ commit: "d".repeat(40) });
  await flush();
  assert.equal(g.counts().loads, 0, "a new generation drops the answer");

  const h = fixture();
  void h.controller.checkHead(true);
  void h.controller.checkHead(true);
  h.answers[0].resolve({ commit: "d".repeat(40) });
  await flush();
  assert.equal(h.counts().loads, 0, "a newer forced check supersedes the older");
  h.answers[1].resolve({ commit: "a".repeat(40) });
  await flush();
  assert.equal(h.counts().loads, 0, "the same head loads nothing");

  const hidden = fixture();
  hidden.state.visible = false;
  hidden.wake();
  assert.equal(hidden.calls.length, 0);
  hidden.controller.dispose();
  assert.equal(hidden.counts().unwoken, 1);
});

test("deleted upstream: a missing edit waits to be settled, a missing deletion goes, a late answer for another scope is dropped", async () => {
  const f = fixture();
  f.drafts.set("gone.html", draft("gone.html"));
  f.drafts.set("removed.html", draft("removed.html", { deleted: true }));
  f.drafts.set("kept.html", draft("kept.html"));
  const done = f.controller.checkDeleted(f.ports.stamp());
  assert.equal(f.controller.checkDeleted(f.ports.stamp()), done, "once per snapshot load");
  f.entries.get("gone.html")!.resolve(undefined);
  f.entries.get("removed.html")!.resolve(undefined);
  f.entries.get("kept.html")!.resolve({ path: "kept.html", sha: "c".repeat(40), mode: "100644", type: "blob" });
  await done;
  assert.equal(f.controller.isDeleted("gone.html"), true);
  assert.equal(f.drafts.has("removed.html"), false);
  assert.equal(f.drafts.has("kept.html"), true);
  assert.deepEqual(f.log, ["redraw"]);
  f.controller.resetDeleted();
  assert.equal(f.controller.isDeleted("gone.html"), false);

  const g = fixture();
  g.drafts.set("gone.html", draft("gone.html"));
  const late = g.controller.checkDeleted(g.ports.stamp());
  g.state.snapshot = snap("e".repeat(40));
  g.entries.get("gone.html")!.resolve(undefined);
  await late;
  assert.equal(g.controller.isDeleted("gone.html"), false);
  assert.deepEqual(g.log, []);

  const stale = fixture();
  stale.drafts.set("gone.html", draft("gone.html"));
  const old = stale.ports.stamp();
  stale.state.generation++;
  await stale.controller.checkDeleted(old);
  assert.equal(stale.entries.size, 0, "an old load looks nothing up");
});

test("a new load starts its own deleted-upstream check; the earlier load's answer publishes nothing", async () => {
  const f = fixture();
  f.drafts.set("gone.html", draft("gone.html"));
  const first = f.controller.checkDeleted(f.ports.stamp()), firstLookup = f.entries.get("gone.html")!;
  f.state.generation++;
  const second = f.controller.checkDeleted(f.ports.stamp());
  assert.notEqual(second, first, "a new load checks again");
  assert.notEqual(f.entries.get("gone.html"), firstLookup, "with fresh lookups");
  firstLookup.resolve(undefined);
  await first;
  assert.equal(f.controller.isDeleted("gone.html"), false, "the earlier load's check publishes nothing");
  assert.deepEqual(f.log, []);
  f.entries.get("gone.html")!.resolve(undefined);
  await second;
  assert.equal(f.controller.isDeleted("gone.html"), true);
});

test("settling a deleted draft keeps it as a new file or drops it, then reopens what was open", async () => {
  const f = fixture();
  f.drafts.set("gone.html", draft("gone.html"));
  const check = f.controller.checkDeleted(f.ports.stamp());
  f.entries.get("gone.html")!.resolve(undefined);
  await check;
  f.log.length = 0;
  f.open("gone.html");
  f.controller.settleDeleted("gone.html", true);
  assert.equal(f.drafts.get("gone.html")?.baseSha, null);
  assert.equal(f.controller.isDeleted("gone.html"), false);
  assert.deepEqual(f.log, ["release gone.html", "changed", "open gone.html", "Kept gone.html as a new file. Saving creates it again."]);
  f.log.length = 0;
  f.open(undefined);
  f.controller.settleDeleted("gone.html", false);
  assert.equal(f.drafts.has("gone.html"), false);
  assert.deepEqual(f.log, ["release gone.html", "changed", "Discarded the draft of gone.html."]);
});

test("a save refreshes the snapshot once, in order, and only for the scope it began on", async () => {
  const f = fixture();
  f.controller.published(f.controller.proof(), scope1, result("f".repeat(40)), []);
  assert.deepEqual(f.log, ["saved"]);
  assert.equal(f.calls.length, 1, "the refresh request starts before the host's save steps");
  assert.equal(f.controller.trustedHead(), "f".repeat(40));
  assert.deepEqual(f.calls[0], ["snapshot", { repo: "lex/site1", branch: "main", commit: "f".repeat(40) }]);
  f.answers[0].resolve(snap("f".repeat(40)));
  await flush();
  assert.deepEqual(f.log, ["saved", "snapshot f", "shown f", "Selected files saved to GitHub."]);

  const raced = fixture();
  raced.controller.published(raced.controller.proof(), scope1, result("f".repeat(40)), []);
  raced.state.repoId = 2;
  raced.answers[0].resolve(snap("f".repeat(40)));
  await flush();
  assert.deepEqual(raced.log, ["saved"], "another repository keeps its snapshot");

  const twice = fixture();
  twice.controller.published(twice.controller.proof(), scope1, result("1".repeat(40)), []);
  twice.controller.published(twice.controller.proof(), scope1, result("2".repeat(40)), []);
  twice.answers[1].resolve(snap("2".repeat(40)));
  await flush();
  twice.answers[0].resolve(snap("1".repeat(40)));
  await flush();
  assert.equal(twice.state.snapshot?.commit, "2".repeat(40), "an older save's answer never steps back");

  const failed = fixture();
  failed.controller.published(failed.controller.proof(), scope1, result("f".repeat(40)), []);
  failed.answers[0].reject("down");
  await flush();
  assert.deepEqual(failed.log, ["saved", "error down"]);
});

test("discard drops a rename's two halves together, clears editor history and reopens the old path", () => {
  const f = fixture();
  f.drafts.set("new.html", draft("new.html", { baseSha: null, movedFrom: "old.html" }));
  f.drafts.set("old.html", draft("old.html", { deleted: true, movedTo: "new.html" }));
  f.drafts.set("other.html", draft("other.html"));
  f.open("new.html");
  assert.equal(f.controller.discard(["new.html"]), 2);
  assert.deepEqual([...f.drafts.keys()], ["other.html"]);
  assert.deepEqual(f.log, ["release new.html,old.html", "drop new.html", "drop old.html", "clear history", "changed", "reopen true old.html false"]);

  const added = fixture();
  added.drafts.set("about.html", draft("about.html", { baseSha: null }));
  added.open("about.html");
  added.controller.discard(["about.html"]);
  assert.equal(added.log.at(-1), "reopen true index.html false", "a new page opens its parent page");

  const site = fixture();
  site.drafts.set("index.html", draft("index.html", { baseSha: null }));
  site.resyncing(true);
  site.open("index.html");
  assert.equal(site.controller.discard(), 1);
  assert.equal(site.log.some((line) => line.startsWith("reopen")), false, "the project opens again instead");
});

test("a discard confirmed for another scope, or superseded, does nothing; a cancelled one keeps the drafts", async () => {
  const f = fixture();
  f.drafts.set("a.html", draft("a.html"));
  const one = f.controller.discardFile("a.html");
  assert.deepEqual(f.questions, ["Discard the changes to a.html?"]);
  f.state.snapshot = snap(undefined, "dev");
  f.asked[0].resolve(true);
  await one;
  assert.equal(f.drafts.has("a.html"), true, "the branch changed while asking");

  const all = fixture();
  all.drafts.set("a.html", draft("a.html"));
  all.drafts.set("b.html", draft("b.html"));
  const first = all.controller.discardAll();
  assert.deepEqual(all.questions, ["Discard 2 unsaved changes?"]);
  all.asked[0].resolve(false);
  await first;
  assert.equal(all.drafts.size, 2, "cancelled");
  const older = all.controller.discardAll();
  const newer = all.controller.discardFile("a.html");
  all.asked[1].resolve(true);
  await older;
  assert.equal(all.drafts.size, 2, "a newer question supersedes the older");
  all.asked[2].resolve(true);
  await newer;
  assert.deepEqual([...all.drafts.keys()], ["b.html"]);
  assert.equal(all.log.at(-1), "Discarded the changes to a.html.");

  const done = fixture();
  done.drafts.set("a.html", draft("a.html"));
  const last = done.controller.discardAll();
  done.asked[0].resolve(true);
  await last;
  assert.equal(done.drafts.size, 0);
  assert.equal(done.log.at(-1), "Discarded 1 unsaved change.");
});

test("a discard confirmed while a save's refresh adopts a snapshot of the same branch still discards", async () => {
  const f = fixture();
  f.drafts.set("a.html", draft("a.html"));
  const one = f.controller.discardFile("a.html");
  f.state.snapshot = snap("e".repeat(40));
  f.asked[0].resolve(true);
  await one;
  assert.equal(f.drafts.has("a.html"), false);
  assert.equal(f.log.at(-1), "Discarded the changes to a.html.");
});

test("discard all announces only changes left after a same-branch save refresh", async (t) => {
  for (const left of [1, 0]) {
    await t.test(`${left} changes left at confirmation`, async () => {
      const f = fixture();
      f.drafts.set("a.html", draft("a.html", { content: "x" }));
      f.drafts.set("b.html", draft("b.html", { content: left ? "new" : "x" }));
      const pending = f.controller.discardAll();
      assert.deepEqual(f.questions, ["Discard 2 unsaved changes?"]);

      f.controller.published(f.controller.proof(), scope1, result("f".repeat(40)), []);
      f.answers[0].resolve(snap("f".repeat(40)));
      await flush();
      for (const path of ["a.html", "b.html"]) {
        // The blob SHA of "x": the refresh prunes drafts now saved upstream.
        f.entries.get(path)!.resolve({ path, sha: "c1b0730e0133447badcfd47fd144e254807b06e1", mode: "100644", type: "blob" });
      }
      await f.refreshed;
      assert.equal(f.drafts.size, left);
      assert.equal(f.state.generation, 1);
      assert.equal(f.state.snapshot?.branch, scope1.branch);

      f.asked[0].resolve(true);
      await pending;
      assert.equal(f.drafts.size, 0);
      assert.deepEqual(f.log.filter(line => line.startsWith("Discarded")), left ? ["Discarded 1 unsaved change."] : []);
    });
  }
});

test("discard file makes no discard announcement when a same-branch refresh prunes its draft", async () => {
  const f = fixture();
  f.drafts.set("a.html", draft("a.html", { content: "x" }));
  const pending = f.controller.discardFile("a.html");
  assert.deepEqual(f.questions, ["Discard the changes to a.html?"]);
  f.controller.published(f.controller.proof(), scope1, result("f".repeat(40)), []);
  f.answers[0].resolve(snap("f".repeat(40)));
  await flush();
  f.entries.get("a.html")!.resolve({ path: "a.html", sha: "c1b0730e0133447badcfd47fd144e254807b06e1", mode: "100644", type: "blob" });
  await f.refreshed;
  assert.equal(f.drafts.size, 0);
  f.asked[0].resolve(true);
  await pending;
  assert.deepEqual(f.log.filter(line => line.startsWith("Discarded")), []);
});

test("discard all counts a rename's two drafts as one change", async () => {
  const f = fixture();
  f.drafts.set("new.html", draft("new.html", { baseSha: null, movedFrom: "old.html" }));
  f.drafts.set("old.html", draft("old.html", { deleted: true, movedTo: "new.html" }));
  const pending = f.controller.discardAll();
  assert.deepEqual(f.questions, ["Discard 1 unsaved change?"]);
  f.asked[0].resolve(true);
  await pending;
  assert.equal(f.drafts.size, 0);
  assert.equal(f.log.at(-1), "Discarded 1 unsaved change.");
});

test("pruned drafts are forgotten and redrawn when a save's refresh adopts a snapshot mid-check", async () => {
  const f = fixture();
  f.drafts.set("same.html", draft("same.html", { content: "x" }));
  const check = f.controller.checkDeleted(f.ports.stamp());
  // The blob SHA of "x", so the draft is GitHub's version and is pruned.
  // The refresh lands while the blob SHAs are worked out (pruneUnchanged reads the draft again).
  f.hooks.get = () => { f.state.snapshot = snap("e".repeat(40)); };
  f.entries.get("same.html")!.resolve({ path: "same.html", sha: "c1b0730e0133447badcfd47fd144e254807b06e1", mode: "100644", type: "blob" });
  await check;
  assert.equal(f.drafts.has("same.html"), false);
  assert.deepEqual(f.log, ["settled same.html x before it goes", "forget same.html", "redraw"]);
});

test("a check from an earlier load cannot drop a draft the next load may be showing", async () => {
  const f = fixture();
  f.drafts.set("same.html", draft("same.html", { content: "x" }));
  const check = f.controller.checkDeleted(f.ports.stamp());
  f.hooks.get = () => { f.state.generation++; };
  f.entries.get("same.html")!.resolve({ path: "same.html", sha: "c1b0730e0133447badcfd47fd144e254807b06e1", mode: "100644", type: "blob" });
  await check;
  assert.equal(f.drafts.has("same.html"), true);
  assert.deepEqual(f.log, []);
});

test("a new draft at a removed path credits only its new author, including after reload", async () => {
  const f = fixture(), path = "removed.html", removed = draft(path, { deleted: true });
  const kept = new Map<string, NotedAuthor[]>();
  const authors = () => createSaveAuthors({
    read: async key => kept.get(key),
    write(key, names) { if (names) kept.set(key, names); else kept.delete(key); },
  });
  const credits = authors(), files = [{ key: path, baseSha: removed.baseSha }];
  f.ports.forgetAuthors = (_, key) => credits.forget(key);
  f.drafts.set(path, removed);
  credits.note(path, removed.baseSha, { name: "First" });
  assert.deepEqual((await credits.collect(files, "lex")).authors, [{ name: "First" }]);
  const check = f.controller.checkDeleted(f.ports.stamp());
  f.entries.get(path)!.resolve(undefined);
  await check;
  assert.equal(f.drafts.has(path), false);
  f.drafts.set(path, draft(path));
  credits.note(path, removed.baseSha, { name: "Second" });
  await credits.collect(files, "lex");
  assert.deepEqual((await authors().collect(files, "lex")).authors, [{ name: "Second" }]);
});

test("a newer load decides about matching binary drafts and their credits", async () => {
  const f = fixture();
  const path = "logo.png", sha = "a".repeat(40);
  f.drafts.set(path, draft(path, { opaque: true, sourceSha: sha, original: "", content: "" }));
  const entry = { path, sha, mode: "100644", type: "blob" as const };
  const first = f.controller.checkDeleted(f.ports.stamp());
  f.hooks.get = () => { f.state.generation++; };
  f.entries.get(path)!.resolve(entry);
  await first;
  assert.equal(f.drafts.has(path), true);
  assert.deepEqual(f.authorsForgotten, []);
  assert.deepEqual(f.log, []);

  f.hooks.get = undefined;
  const next = f.controller.checkDeleted(f.ports.stamp());
  f.entries.get(path)!.resolve(entry);
  await next;
  assert.equal(f.drafts.has(path), false);
  assert.deepEqual(f.authorsForgotten, [path]);
  assert.deepEqual(f.log, ["forget logo.png", "redraw"]);
});

test("credits go with a settled deletion and binary even if another load takes over during the next comparison", async () => {
  const f = fixture(), sha = "a".repeat(40);
  f.drafts.set("removed.html", draft("removed.html", { deleted: true }));
  f.drafts.set("logo.png", draft("logo.png", { opaque: true, sourceSha: sha, original: "", content: "" }));
  f.drafts.set("same.html", draft("same.html", { content: "x" }));
  const check = f.controller.checkDeleted(f.ports.stamp());
  f.hooks.get = () => { if (!f.drafts.has("logo.png")) f.state.generation++; };
  f.entries.get("removed.html")!.resolve(undefined);
  f.entries.get("logo.png")!.resolve({ path: "logo.png", sha, mode: "100644", type: "blob" });
  f.entries.get("same.html")!.resolve({ path: "same.html", sha: "c1b0730e0133447badcfd47fd144e254807b06e1", mode: "100644", type: "blob" });
  await check;
  assert.deepEqual([...f.drafts.keys()], ["same.html"]);
  assert.deepEqual(f.authorsForgotten, ["removed.html", "logo.png"]);
  assert.equal(f.log.includes("redraw"), false);
});

test("a save refresh adopting during deleted-check lookups drops all stale answers, including the first await", async () => {
  const points = await forEachAwait(race => {
    const f = fixture();
    const originals = [draft("gone.html"), draft("removed.html", { deleted: true }), draft("same.html", { content: "x" })];
    for (const value of originals) f.drafts.set(value.path, value);
    f.ports.findEntry = race.port("findEntry", async path => path === "same.html"
      ? { path, sha: "c1b0730e0133447badcfd47fd144e254807b06e1", mode: "100644", type: "blob" as const } : undefined);
    return { ...f, originals, done: f.controller.checkDeleted(f.ports.stamp()) };
  }, async f => {
    // The refresh's independent check sees files still present and changed.
    f.ports.findEntry = async path => ({ path, sha: "b".repeat(40), mode: "100644", type: "blob" });
    const adopted = deferred<void>();
    const adopt = f.ports.adopt.bind(f.ports);
    f.ports.adopt = snapshot => { adopt(snapshot); adopted.resolve(); };
    f.controller.published(f.controller.proof(), scope1, result("f".repeat(40)), []);
    f.answers[0].resolve(snap("f".repeat(40)));
    await adopted.promise;
  }, async f => {
    await f.refreshed;
    assert.equal(f.state.snapshot?.commit, "f".repeat(40));
    assert.equal(f.state.generation, 1);
    assert.deepEqual([...f.drafts.values()], f.originals);
    for (const value of f.originals) assert.equal(f.controller.isDeleted(value.path), false);
    assert.deepEqual(f.log, ["saved", "snapshot f", "shown f", "Selected files saved to GitHub."],
      "the stale check neither settles drafts, forgets models nor redraws");
  });
  assert.equal(points, 3);
});

test("without a user scope, checks and discard actions do nothing and say nothing", async () => {
  const f = fixture();
  f.drafts.set("a.html", draft("a.html"));
  const before = new Map(f.drafts);
  f.ports.scope = () => undefined;
  await f.controller.checkHead(true);
  await f.controller.checkDeleted(f.ports.stamp());
  assert.equal(f.controller.discard(), 0);
  assert.equal(f.controller.discard(["a.html"]), 0);
  await f.controller.discardAll();
  f.controller.settleDeleted("a.html", true);
  f.controller.settleDeleted("a.html", false);
  assert.deepEqual(f.drafts, before);
  assert.deepEqual(f.calls, []);
  assert.equal(f.entries.size, 0);
  assert.deepEqual(f.questions, []);
  assert.deepEqual(f.log, []);
  assert.deepEqual(f.counts(), { loads: 0, unwoken: 0 });
});

test("without a user scope, discardFile asks nothing even when the row has a change", async () => {
  const f = fixture();
  f.drafts.set("a.html", draft("a.html"));
  f.ports.scope = () => undefined;
  await f.controller.discardFile("a.html");
  assert.deepEqual(f.questions, []);
  assert.deepEqual(f.log, []);
  assert.equal(f.drafts.size, 1);
});

test("a discarded draft, or one found to be GitHub's version, names no one any more (am-26)", async () => {
  const f = fixture();
  f.drafts.set("about.html", draft("about.html"));
  f.drafts.set("kept.html", draft("kept.html"));
  f.controller.published(f.controller.proof(), scope1, result("f".repeat(40)), [draft("kept.html")]);
  assert.deepEqual(f.authorsForgotten, [], "a save settles its names in the publish menu, which knows what it sent");
  f.controller.discard(["about.html"]);
  assert.deepEqual(f.authorsForgotten, ["about.html"]);
  f.controller.settleDeleted("kept.html", false);
  assert.deepEqual(f.authorsForgotten, ["about.html", "kept.html"], "Discard draft of a file GitHub deleted");
});

// GitHub pushes reach open tabs (ticket am-32): the relay's notice has the head checked at once, asking about the pushed
// commit so a lagging GitHub read still gives it; a commit this tab shows or saved, another scope, or a hidden tab waits.
test("a push notice checks the head at once with the pushed commit and loads it; known commits and other scopes do nothing", async () => {
  const pushed = "d".repeat(40);
  const f = fixture();
  f.wake();
  f.answers[0].resolve({ commit: "a".repeat(40) });
  await flush();
  f.controller.pushed(scope1, pushed);
  assert.deepEqual(f.calls[1], ["head", { repo: "lex/site1", branch: "main", commit: pushed }], "not held back by the focus check's 15 seconds");
  f.answers[1].resolve({ commit: pushed });
  await flush();
  assert.equal(f.counts().loads, 1, "the pushed commit loads as Refresh does");
  assert.equal(f.controller.trustedHead(), pushed);

  const quiet = fixture();
  quiet.controller.pushed(scope1, "a".repeat(40));
  quiet.controller.seeHead("e".repeat(40));
  quiet.controller.pushed(scope1, "e".repeat(40));
  quiet.controller.pushed({ ...scope1, branch: "dev" }, pushed);
  quiet.controller.pushed({ ...scope1, repoId: 2 }, pushed);
  assert.equal(quiet.calls.length, 0, "the commit on show, this tab's own save, another branch or repository: no read");

  const hidden = fixture();
  hidden.state.visible = false;
  hidden.controller.pushed(scope1, pushed);
  assert.equal(hidden.calls.length, 0, "a hidden tab reads nothing");
  hidden.state.visible = true;
  hidden.wake();
  assert.equal(hidden.calls.length, 1, "it checks on its next focus");

  const gone = fixture();
  gone.controller.dispose();
  gone.controller.pushed(scope1, pushed);
  assert.equal(gone.calls.length, 0, "a disposed controller reads nothing");
});

// The settle matrix's save rows: a notice heard while this tab's own save runs waits for the save to settle, however
// late its answer comes, and is dropped when that answer names its commit; any other commit is checked then.
test("a push notice heard during this tab's save waits for it: its own commit loads nothing, another is checked after", async () => {
  const saved = "f".repeat(40), other = "d".repeat(40);
  // The save's answer lands long after the notice: no read and no load meanwhile, none after.
  const own = fixture();
  const settle = own.controller.beginSave();
  own.controller.pushed(scope1, saved);
  await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(own.calls.length, 0, "held while the save runs");
  own.controller.published(own.controller.proof(), scope1, result(saved), []);
  settle();
  settle();
  assert.deepEqual(own.calls.map(([action]) => action), ["snapshot"], "only the save's own refresh reads; no head check");
  own.answers[0].resolve(snap(saved));
  await flush();
  assert.equal(own.counts().loads, 0, "the branch is not loaded a second time");

  // Someone else's push heard during a save that then fails: checked once the save settles, the newest notice only.
  const failed = fixture();
  const done = failed.controller.beginSave();
  failed.controller.pushed(scope1, "e".repeat(40));
  failed.controller.pushed(scope1, other);
  done();
  assert.deepEqual(failed.calls, [["head", { repo: "lex/site1", branch: "main", commit: other }]]);

  // Two saves at once: the notice waits for the last; disposed meanwhile, it is dropped.
  const two = fixture();
  const first = two.controller.beginSave(), second = two.controller.beginSave();
  two.controller.pushed(scope1, other);
  first();
  assert.equal(two.calls.length, 0, "still held while the second save runs");
  two.controller.dispose();
  second();
  assert.equal(two.calls.length, 0, "dropped once disposed");
});

// A delayed notice of an older commit after this tab's own newer save: the head check asks about the trusted head, so a
// GitHub read lagging behind the save never brings the older commit back.
// Every load trusts the commit it shows (src/workspace-boot.ts), which says nothing newer than the push: right after a
// load the notice's commit is asked about, so a GitHub branch read still lagging behind the push gives it. Only a trusted
// head other than the one on show (this tab's own newer save) is asked about instead of an older, delayed notice.
test("a push notice asks about its commit after a load, and about this tab's newer trusted head over an older notice", () => {
  const shown = "a".repeat(40), pushed = "b".repeat(40), own = "c".repeat(40);
  const f = fixture();
  f.controller.seeHead(shown);
  f.controller.pushed(scope1, pushed);
  assert.deepEqual(f.calls, [["head", { repo: "lex/site1", branch: "main", commit: pushed }]], "a fresh load's trusted head is the commit on show");

  const saved = fixture();
  saved.controller.seeHead(own);
  saved.controller.pushed(scope1, "d".repeat(40));
  assert.deepEqual(saved.calls, [["head", { repo: "lex/site1", branch: "main", commit: own }]], "this tab's newer save over an older notice");
});

// Someone else's push held through this tab's save: it waits for the snapshot after the save too, so its head answer
// never meets the snapshot before the save and loads the branch a second time.
test("a notice held through a save waits for the save's refreshed snapshot before its head check", async () => {
  const saved = "f".repeat(40), other = "d".repeat(40);
  const f = fixture();
  const settle = f.controller.beginSave();
  f.controller.pushed(scope1, other);
  f.controller.published(f.controller.proof(), scope1, result(saved), []);
  settle();
  await flush();
  assert.deepEqual(f.calls.map(([action]) => action), ["snapshot"], "no head check while the refresh runs");
  f.answers[0].resolve(snap(saved));
  await flush();
  await flush();
  assert.deepEqual(f.calls[1], ["head", { repo: "lex/site1", branch: "main", commit: other }], "checked on the saved snapshot");
  f.answers[1].resolve({ commit: other });
  await flush();
  assert.equal(f.counts().loads, 1, "one load, of the other push");
});

test("checkHead tells its outcome apart, and headSettled waits for the check under way (TOOLS-242)", async () => {
  const f = fixture();
  const older = f.controller.checkHead(true), newer = f.controller.checkHead(true);
  let settled = false;
  void f.controller.headSettled().then(() => { settled = true; });
  f.answers[0].resolve({ commit: "d".repeat(40) });
  assert.equal(await older, null, "taken over by the newer check");
  await flush();
  assert.equal(settled, false, "the newer check is still under way");
  f.answers[1].resolve({ commit: "a".repeat(40) });
  assert.equal(await newer, "a".repeat(40), "the head on show");
  await flush();
  assert.equal(settled, true);
  const hidden = fixture();
  hidden.state.visible = false;
  assert.equal(await hidden.controller.checkHead(true), undefined, "not checked while hidden");
  await hidden.controller.headSettled();
});

test("a check taken over while its fold runs resolves null; a head seen earlier is asked about as known (TOOLS-242)", async () => {
  const f = fixture();
  let fold!: (done: boolean) => void;
  f.ports.foldIn = () => new Promise<boolean>((done) => { fold = done; });
  const first = f.controller.checkHead(true);
  f.answers[0].resolve({ commit: "d".repeat(40) });
  await flush();
  void f.controller.checkHead(true);
  fold(true);
  assert.equal(await first, null, "the newer check's outcome stands");

  const kept = fixture();
  kept.controller.seeHead("e".repeat(40), Date.now() - 60_000);
  void kept.controller.checkHead(true);
  assert.equal((kept.calls[0][1] as Record<string, string>).commit, "e".repeat(40), "a lagging read never steps back from it");
  const old = fixture();
  old.controller.seeHead("e".repeat(40), Date.now() - 10 * 60_000);
  void old.controller.checkHead(true);
  assert.equal((old.calls[0][1] as Record<string, string>).commit, undefined, "past the trust, GitHub's head is believed");
});
