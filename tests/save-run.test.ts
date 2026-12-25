// The one save on its way per account, repository and branch, and what a click on Publish chose (src/save-run.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SavedDraft } from "../src/drafts";
import { listChanges } from "../src/file-changes";
import { moveSave, saveRun, stillPicked } from "../src/save-run";

const main = { account: "lex", repoId: 501, repo: "lex/site", branch: "main" };
const draft = (path: string, over: Partial<SavedDraft> = {}): SavedDraft =>
  ({ ...main, version: 1, path, baseSha: "b".repeat(40), original: "old", content: "new", updatedAt: 1, ...over });
const renamed = (from: string, to: string) => [
  draft(to, { baseSha: null, movedFrom: from }), draft(from, { deleted: true, movedTo: to }),
];

test("every menu of a branch reads one save and hears it start, move on and end", () => {
  const heard: (string | undefined)[] = [], other: unknown[] = [];
  const save = saveRun(main);
  assert.equal(saveRun({ ...main, account: "Lex" }), save, "an account's capitals say nothing");
  save.draws.add(() => heard.push(save.doing));
  saveRun({ ...main, branch: "feature" }).draws.add(() => other.push(1));
  moveSave(save, "Publishing…");
  moveSave(save, "Uploading…");
  moveSave(save);
  assert.deepEqual(heard, ["Publishing…", "Uploading…", undefined]);
  assert.deepEqual(other, []);
});

test("other branches, sites and accounts save on their own", () => {
  const all = [main, { ...main, branch: "feature" }, { ...main, repoId: 502 }, { ...main, account: "work" }].map(saveRun);
  assert.equal(new Set(all).size, 4);
});

test("a failure is kept until the next save starts", () => {
  const save = saveRun(main);
  moveSave(save, "Publishing…");
  moveSave(save, undefined, "GitHub is unavailable.");
  assert.equal(saveRun(main).failed, "GitHub is unavailable.");
  moveSave(save, "Publishing…");
  assert.equal(save.failed, undefined);
  moveSave(save);
  assert.equal(save.failed, undefined);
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
