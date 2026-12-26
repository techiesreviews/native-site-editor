// The first save to an empty repository: one commit for its first file, one for the rest (src/first-save.ts).
import { test } from "node:test";
import assert from "node:assert/strict";
import { EMPTY_COMMIT, type PublishFile, type PublishResult } from "../shared/types";
import { AccountChanged } from "../src/account-writes";
import type { SavedDraft } from "../src/drafts";
import { listChanges } from "../src/file-changes";
import { saveFirst } from "../src/first-save";
import type { SaveError } from "../src/save-run";
import { forEachAwait } from "./support/await-race";

const draft = (path: string): SavedDraft =>
  ({ account: "lex", repoId: 501, repo: "lex/site", branch: "main", version: 1, path, baseSha: null, original: "", content: path, updatedAt: 1 });
const file = (path: string): PublishFile => ({ path, baseSha: null, content: path });
const home = "index.html", css = "styles/site.css";

/** A first save of `paths`; `fail` is thrown by the second commit, `ended`: the sign-in ended by then, so it answers nothing. */
function scenario(paths: string[], end: { fail?: unknown; ended?: boolean } = {}, port = <A extends unknown[], T>(_name: string, work: (...args: A) => Promise<T>) => work) {
  const log: string[] = [], bases: string[] = [];
  const commit = port("commit", async (files: PublishFile[], base: string, drafts: SavedDraft[]) => {
    bases.push(base);
    const names = files.map(entry => entry.path).join();
    assert.equal(drafts.map(entry => entry.path).join(), names, "each commit goes with its own drafts");
    if (bases.length === 2 && end.fail) throw end.fail;
    if (bases.length === 2 && end.ended) return undefined;
    const result: PublishResult = { commit: `c${bases.length}`, branch: "main", url: "", unchanged: false, files: files.map(entry => ({ path: entry.path, sha: "s" })) };
    return { result, settle: () => { log.push(`settle ${names}`); } };
  });
  const done = saveFirst(listChanges(paths.map(draft)), paths.map(file), {
    account: "lex", commit, upload: port("upload", async () => { log.push("upload"); }),
    published: (result, drafts) => { log.push(`published ${result.commit} ${drafts.map(entry => entry.path).join()}`); },
  });
  return { log, bases, done };
}

test("the home page goes first, the rest on top of it, and both are one result", async () => {
  const { log, bases, done } = scenario([css, home]);
  const result = await done;
  assert.deepEqual(bases, [EMPTY_COMMIT, "c1"]);
  assert.deepEqual(result!.files.map(entry => entry.path), [home, css]);
  assert.equal(result!.commit, "c2");
  assert.deepEqual(log, ["upload", `settle ${home}`, `settle ${css}`]);
});

test("one new file is one commit", async () => {
  const { log, bases, done } = scenario([css]);
  assert.equal((await done)!.commit, "c1");
  assert.deepEqual([bases, log], [[EMPTY_COMMIT], [`settle ${css}`]]);
});

test("the first commit is on its way before the rest is asked for, and nothing settles before both are in", async () => {
  const points = await forEachAwait(race => scenario([home, css], {}, (name, work) => race.port(name, work)),
    ({ log }) => assert.equal(log.some(line => line.startsWith("settle")), false),
    ({ log }) => assert.deepEqual(log, ["upload", `settle ${home}`, `settle ${css}`]));
  assert.equal(points, 3);
});

test("when the rest is not saved, the first file is GitHub's and the notice says which is which", async () => {
  const kept = ["upload", `settle ${home}`, `published c1 ${home}`], said = "index.html is saved on GitHub. The other files are still drafts";
  const failed = async (fail: unknown) => {
    const { log, done } = scenario([home, css], { fail });
    const error = await done.then(() => assert.fail("it failed"), (caught: unknown) => caught as Error);
    assert.deepEqual(log, kept);
    return error;
  };
  assert.equal((await failed(new Error("GitHub is unavailable."))).message, `${said}. GitHub is unavailable.`);
  const other = await failed(new AccountChanged("Nothing was written.", "lex"));
  assert.ok(other instanceof AccountChanged, "the way back to the account stays");
  assert.equal(other.message, `${said}: this browser is no longer signed in as lex.`);
  const ended = Object.assign(new Error("Expired"), { status: 401 });
  assert.equal(await failed(ended), ended, "an ended sign-in goes to its own page");
  const about = [{ path: css }];
  const refused = await failed(Object.assign(new Error("GitHub changed these files."), { about })) as SaveError;
  assert.deepEqual([refused.message, refused.about, refused.stays], [`${said}. GitHub changed these files.`, about, `${said}.`], "refused files: the saved one stays said");
  const { log, done } = scenario([home, css], { ended: true });
  assert.equal(await done, undefined, "the ended sign-in was said on the way");
  assert.deepEqual(log, kept);
});
