// The files GitHub refused a save for, and what the Publish menu and the notice bar say of them (src/refusals.ts).
import { beforeEach, test } from "node:test";
import assert from "node:assert/strict";

const kept = new Map<string, string>();
Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
  getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); },
  removeItem: (key: string) => { kept.delete(key); }, key: (at: number) => [...kept.keys()][at] ?? null, get length() { return kept.size; },
} });
for (const name of ["window", "document"]) Object.defineProperty(globalThis, name, { configurable: true, value: new EventTarget() });
// An open channel would keep the test process alive.
Object.defineProperty(globalThis, "BroadcastChannel", { configurable: true, value: undefined });
const { draftStore } = await import("../src/drafts");
const { changed: change, refuse, refusedNotice, settle, start } = await import("../src/refusals");
type SavedDraft = import("../src/drafts").SavedDraft;

const old = "a".repeat(40), newer = "b".repeat(40);
let scope = { account: "lex", repoId: 1, repo: "lex/site", branch: "b0" }, round = 0;
// A branch of its own per test: the list lasts as long as the page.
beforeEach(() => { scope = { ...scope, branch: `b${++round}` }; });
const put = (path: string, baseSha: string | null = old): SavedDraft => {
  const draft: SavedDraft = { ...scope, version: 1, path, baseSha, original: "old", content: `new ${baseSha}`, updatedAt: Date.now() };
  assert.ok(draftStore().save(draft));
  return draft;
};
const changed = (names: string) => `GitHub changed these files: ${names}. Refresh and review the latest version before publishing.`;
const taken = (names: string) => `GitHub changed these files: ${names}. The newer version is taken in. Check it, then publish again.`;
const gone = (names: string) => `GitHub deleted these files since your drafts began: ${names}. Discard those drafts or keep them as new files in Publish.`;
const safe = "Your drafts are kept.";

test("a refused file is named until its draft moves on from what GitHub refused", () => {
  const sent = [put("index.html")];
  const error = refuse(scope, sent, { conflicts: ["index.html"] })!;
  assert.equal(error.message, `${changed("index.html")} ${safe}`);
  assert.deepEqual(error.about!.map(file => file.path), ["index.html"]);
  assert.equal(refusedNotice(scope), error.message);
  assert.equal(refusedNotice({ ...scope, branch: "other" }), "", "another branch says nothing");
  put("index.html", newer);
  assert.equal(refusedNotice(scope), "");
});

test("a file whose newer version folded in by itself says so until it is discarded or saved", () => {
  const sent = [put("index.html"), put("a.css")];
  put("index.html", newer);
  put("a.css", newer);
  const answer = { conflicts: ["index.html", "a.css"] };
  assert.equal(refuse(scope, sent, answer)!.message, `${taken("index.html, a.css")} ${safe}`);
  put("index.html", "c".repeat(40));
  assert.equal(refusedNotice(scope), `${taken("index.html, a.css")} ${safe}`, "a second newer version leaves it waiting");
  draftStore().remove(scope, "index.html");
  assert.equal(refusedNotice(scope), `${taken("a.css")} ${safe}`, "a discarded file is not named, whatever else is changed");
  settle(scope, [sent[1]]);
  assert.equal(refusedNotice(scope), "", "text typed during the save that went through is not refused");
});

test("a save names its own files, the menu every file that waits", () => {
  refuse(scope, [put("notes.txt")], { conflicts: ["notes.txt"], gone: ["notes.txt"] });
  const sent = [put("index.html"), put("a.css")];
  put("index.html", newer);
  const error = refuse(scope, sent, { conflicts: ["index.html", "a.css"], gone: [] })!;
  assert.equal(error.message, `${changed("a.css")} ${taken("index.html")} ${safe}`);
  assert.deepEqual(error.about!.map(file => file.path), ["index.html", "a.css"]);
  assert.equal(refusedNotice(scope), `${changed("a.css")} ${taken("index.html")} ${gone("notes.txt")} ${safe}`);
});

test("files discarded or kept as new while GitHub was looked up are not named, but the save is still told", () => {
  const sent = [put("index.html"), put("notes.txt")];
  draftStore().remove(scope, "index.html");
  put("notes.txt", null);
  const error = refuse(scope, sent, { conflicts: ["index.html", "notes.txt"], gone: ["notes.txt"] })!;
  assert.equal(error.message, "Publishing failed. Your drafts are kept.");
  assert.equal(error.about, undefined);
  assert.equal(refusedNotice(scope), "");
});

test("what was told follows the files that still wait, until the next save starts", () => {
  const sent = [put("index.html"), put("a.css")], conflicts = ["index.html", "a.css"];
  const left = () => { refusedNotice(scope); return change(scope); };
  refuse(scope, sent, { conflicts });
  assert.equal(left(), undefined, "nothing changed");
  draftStore().remove(scope, "index.html");
  const now = left()!;
  assert.equal(now.message, `${changed("a.css")} ${safe}`);
  assert.deepEqual(now.about!.map(file => file.path), ["a.css"]);
  assert.equal(left(), undefined, "told once");
  draftStore().remove(scope, "a.css");
  assert.equal(left()!.about, undefined, "over");
  assert.equal(left(), undefined);
  refuse(scope, [put("b.css")], { conflicts: ["b.css"] });
  start();
  draftStore().remove(scope, "b.css");
  assert.equal(left(), undefined, "the next save's own outcome is told by then");
});

test("an answer that names none of the files sent is left to its own words", () => {
  assert.equal(refuse(scope, [put("index.html")], { conflicts: ["other.html"] }), undefined);
});

test("the notice bar lists three names, the menu all of them", () => {
  const names = ["a.css", "b.css", "c.css", "d.css", "e.css"];
  const error = refuse(scope, names.map(name => put(name)), { conflicts: names })!;
  assert.equal(error.message, `${changed("a.css, b.css, c.css and 2 more")} ${safe}`);
  assert.equal(refusedNotice(scope), `${changed(names.join(", "))} ${safe}`);
});
