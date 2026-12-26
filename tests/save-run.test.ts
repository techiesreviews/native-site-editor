// The one save on its way per account, repository and branch, and what a click on Publish chose (src/save-run.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import type { SavedDraft } from "../src/drafts";
import { listChanges } from "../src/file-changes";
import { moveSave, runSave, saveRun, stillPicked } from "../src/save-run";
import { forEachAwait } from "./support/await-race";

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

test("files GitHub refused are the menu's to name: of that failure only what stays is kept", async () => {
  const save = saveRun(main), picked = listChanges([draft("index.html")]), about = [{ path: "index.html" }];
  const fail = async (error: Error) => {
    const told: unknown[] = [];
    await runSave(save, picked, {
      ready: () => undefined, now: () => picked, gone: () => false, expired: () => assert.fail("still signed in"),
      publish: () => Promise.reject(error), tell: caught => { told.push(caught); },
    });
    assert.deepEqual(told, [error]);
    return save.failed;
  };
  assert.equal(await fail(new Error("GitHub is unavailable.")), "GitHub is unavailable.");
  assert.equal(await fail(Object.assign(new Error("GitHub changed these files."), { about, stays: "" })), "");
  assert.equal(await fail(Object.assign(new Error("index.html is saved. GitHub changed these files."), { about, stays: "index.html is saved." })), "index.html is saved.");
  moveSave(save);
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

test("drafts that come or change while a save waits never add a file, and every way out lets the save go", async () => {
  const points = await forEachAwait(race => {
    const store = { drafts: [draft("index.html")] }, save = saveRun({ ...main, branch: "race" });
    const sent: string[][] = [], told: unknown[] = [];
    const ready = race.port("ready", async () => undefined), publish = race.port("publish", async (paths: string[]) => { sent.push(paths); });
    const done = runSave(save, listChanges(store.drafts), {
      ready: () => ready(), now: () => listChanges(store.drafts), gone: () => false,
      publish: chosen => publish(chosen.map(change => change.path)), expired() {}, tell: error => told.push(error),
    });
    assert.ok(save.doing, "claimed before anything is waited for");
    return { store, save, sent, told, done };
  }, ({ store, save }) => {
    assert.ok(save.doing, "still claimed while it waits");
    store.drafts = [draft("index.html", { content: "newest" }), draft("later.html")];
  }, ({ save, sent, told }) => {
    assert.deepEqual(sent, [["index.html"]]);
    assert.deepEqual([save.doing, save.failed, told], [undefined, undefined, []]);
  });
  assert.equal(points, 2);
});

test("a save that fails while it waits or is sent is told once and let go; an ended sign-in goes to its own page", async () => {
  const save = saveRun({ ...main, branch: "fails" }), picked = listChanges([draft("index.html")]);
  const run = async (ready: () => Promise<unknown> | undefined, publish: () => Promise<void>, now = picked) => {
    const told: string[] = []; let expired = 0;
    await runSave(save, picked, { ready, now: () => now, gone: () => false, publish, expired: () => { expired++; }, tell: error => told.push((error as Error).message) });
    assert.equal(save.doing, undefined);
    return { told, failed: save.failed, expired };
  };
  const fine = async () => {}, none = () => undefined;
  const failed = (message: string) => ({ told: [message], failed: message, expired: 0 });
  assert.deepEqual(await run(() => Promise.reject(new Error("No room.")), fine), failed("No room."));
  assert.deepEqual(await run(none, () => Promise.reject(new Error("GitHub is unavailable."))), failed("GitHub is unavailable."));
  assert.deepEqual(await run(none, fine, []), failed("The files you chose changed. Check them, then publish again."));
  assert.deepEqual(await run(none, () => Promise.reject(Object.assign(new Error("Expired"), { status: 401 }))), { told: [], failed: undefined, expired: 1 });
});

test("a save another tab holds is told once, sends nothing and does not wait; the next press goes when that tab is done", async () => {
  const save = saveRun({ ...main, branch: "tabs" }), picked = listChanges([draft("index.html")]);
  let sent = 0; const told: string[] = [];
  const press = () => runSave(save, picked, {
    ready: () => undefined, now: () => picked, gone: () => false, publish: async () => { sent++; },
    expired() {}, tell: error => told.push((error as Error).message),
  });
  await navigator.locks.request(`publish:${save.key}`, press);
  const another = "Another tab is publishing this branch. Publish again when it is done.";
  assert.deepEqual([sent, told, save.doing, save.failed], [0, [another], undefined, another]);
  await press();
  assert.deepEqual([sent, told.length, save.failed], [1, 1, undefined]);
  await press();
  assert.equal(sent, 2, "its own lock went with its save");
});
