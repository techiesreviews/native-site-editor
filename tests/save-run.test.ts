// The one save on its way per account, repository and branch, and what a click on Publish chose (src/save-run.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SavedDraft } from "../src/drafts";
import { listChanges } from "../src/file-changes";
import { claimSave, forgetSaveFailure, saveFailure, saveRunning, saveWatched, stillPicked, watchSave } from "../src/save-run";

const main = { account: "lex", repoId: 501, repo: "lex/site", branch: "main" };
const draft = (path: string, over: Partial<SavedDraft> = {}): SavedDraft =>
  ({ ...main, version: 1, path, baseSha: "b".repeat(40), original: "old", content: "new", updatedAt: 1, ...over });
const renamed = (from: string, to: string) => [
  draft(to, { baseSha: null, movedFrom: from }), draft(from, { deleted: true, movedTo: to }),
];

test("a save is claimed once; every menu of its branch hears it start, move on and end", () => {
  const heard: (string | undefined)[] = [], other: unknown[] = [];
  const stop = watchSave({ ...main, account: "Lex" }, () => heard.push(saveRunning(main)));
  const stopOther = watchSave({ ...main, branch: "feature" }, () => other.push(1));
  const run = claimSave(main, "Publishing…")!;
  assert.equal(claimSave({ ...main, account: "Lex" }, "Publishing…"), undefined, "one at a time");
  run.progress("Uploading…");
  run.end();
  run.progress("too late");
  run.end("too late");
  assert.deepEqual(heard, ["Publishing…", "Uploading…", undefined]);
  assert.equal(saveFailure(main), undefined);
  assert.deepEqual(other, []);
  assert.equal(saveWatched(main), true);
  stop(); stopOther();
  assert.equal(saveWatched(main), false);
  const next = claimSave(main, "Publishing…");
  assert.ok(next, "let go, the next save can start");
  next.end();
});

test("other branches, sites and accounts save on their own", () => {
  const runs = [main, { ...main, branch: "feature" }, { ...main, repoId: 502 }, { ...main, account: "work" }].map(scope => claimSave(scope, "Publishing…"));
  assert.ok(runs.every(Boolean));
  for (const run of runs) run!.end();
});

test("a failure is kept for its own branch until the next save, or until it is let go", () => {
  claimSave(main, "Publishing…")!.end("GitHub is unavailable.");
  assert.equal(saveFailure(main), "GitHub is unavailable.");
  assert.equal(saveFailure({ ...main, branch: "feature" }), undefined);
  const again = claimSave(main, "Publishing…")!;
  assert.equal(saveFailure(main), undefined);
  again.end("Again.");
  forgetSaveFailure(main);
  assert.equal(saveFailure(main), undefined);
});

test("what was picked goes out with its newest content, and nothing that came later", () => {
  const never = () => false;
  const picked = listChanges([draft("index.html"), draft("new.html", { baseSha: null }), ...renamed("a.html", "b.html")]);
  const now = listChanges([draft("index.html", { content: "newest" }), draft("later.html"), draft("new.html"), ...renamed("a.html", "b.html"), ...renamed("c.html", "d.html")]);
  const left = stillPicked(picked, now, never)!;
  assert.deepEqual(left.map(change => [change.kind, change.path]), [["R", "b.html"], ["M", "index.html"], ["M", "new.html"]]);
  assert.equal(left[1].drafts[0].content, "newest");
  assert.deepEqual(stillPicked(listChanges([draft("index.html")]), [], never), [], "back to GitHub's text: nothing left of it");
});

test("a pick that became another change is not sent: the user is asked again", () => {
  const never = () => false, picked = listChanges([draft("index.html")]);
  assert.equal(stillPicked(picked, listChanges([draft("index.html", { deleted: true })]), never), undefined, "deleted");
  assert.equal(stillPicked(picked, listChanges(renamed("index.html", "home.html")), never), undefined, "renamed");
  assert.equal(stillPicked(picked, picked, () => true), undefined, "deleted on GitHub meanwhile");
  assert.equal(stillPicked(listChanges(renamed("a.html", "b.html")), listChanges([draft("a.html", { deleted: true })]), never), undefined, "half a rename");
});
