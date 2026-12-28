import { LIVE_HOST_LOST } from "../shared/live-room";
import { test } from "node:test";
import assert from "node:assert/strict";
import { forEachAwait } from "./support/await-race";
import { guestRecovery, guestEnding, rejoinGuest } from "../src/guest-recovery";
import type { GuestMessage } from "../src/live-session";

const letter = (seq: number, after: string): Extract<GuestMessage, { t: "edit" }> => ({
  t: "edit", edit: { path: "index.html", node: [0], before: "a", after, live: true }, seq, session: 1, seen: 1,
});
function guest() {
  const sent: GuestMessage[] = [];
  const recovery = guestRecovery(message => sent.push(message));
  return { sent, recovery };
}

test("a first load and two drops wait for the fresh frame, even when an old draw finishes late", () => {
  const { recovery, sent } = guest();
  recovery.drop();
  recovery.drawn(1);
  assert.equal(recovery.paused(), true);
  recovery.posted(2, 0, true);
  recovery.drawn(2);
  assert.equal(recovery.paused(), false);
  recovery.type(letter(1, "ab"));
  recovery.drop();
  recovery.type(letter(2, "ab字"));
  recovery.posted(3, 0, true);
  recovery.drop();
  recovery.drawn(3);
  assert.equal(sent.length, 1);
  assert.equal(recovery.refused(), "");
  recovery.posted(4, 0, true);
  recovery.drawn(4);
  recovery.drawn(4);
  assert.deepEqual(sent.slice(1), [{ ...letter(1, "ab"), recover: true }, { ...letter(2, "ab字"), recover: true }]);
  assert.equal(recovery.paused(), true);
  recovery.receipt(1, true);
  recovery.receipt(2, true);
  recovery.posted(5, 2, true);
  recovery.drawn(5);
  assert.equal(recovery.refused(), "");
  assert.equal(recovery.paused(), false);
});

test("a confirmed word stays sent, a refused one stays copyable, and an older partner gets no retry", () => {
  const { recovery, sent } = guest();
  recovery.type(letter(1, "ab"));
  recovery.receipt(1, true);
  recovery.type(letter(2, "abc"));
  recovery.drop();
  recovery.posted(1, 1, true);
  recovery.drawn(1);
  assert.equal(sent.length, 3);
  recovery.receipt(2, false);
  recovery.posted(2, 2, true);
  recovery.drawn(2);
  assert.equal(recovery.refused(), "abc");
  const old = guest();
  old.recovery.type(letter(1, "abc"));
  old.recovery.drop();
  old.recovery.posted(3, 0, false);
  old.recovery.drawn(3);
  assert.equal(old.sent.length, 1);
  assert.equal(old.recovery.refused(), "abc");
  assert.equal(old.recovery.paused(), false);
});

test("only dropped typing is offered for copying, even after another letter succeeds", async () => {
  const { recovery } = guest();
  recovery.type(letter(1, "ordinary"));
  recovery.receipt(1, false);
  assert.equal(recovery.refused(), "");
  recovery.type(letter(2, "lost"));
  recovery.drop();
  recovery.posted(1, 1, true);
  recovery.drawn(1);
  recovery.receipt(2, false);
  recovery.posted(2, 2, true);
  recovery.drawn(2);
  recovery.type(letter(3, "new"));
  recovery.receipt(3, true);
  assert.equal(recovery.refused(), "lost");
  await recovery.copy(async text => { assert.equal(text, "lost"); });
  assert.equal(recovery.refused(), "");
});

test("a missing receipt and a late composed letter cannot hold the page after the retry", () => {
  const { recovery } = guest();
  recovery.type(letter(1, "too long".repeat(13_000)));
  recovery.drop();
  recovery.posted(1, 0, true);
  recovery.drawn(1);
  recovery.type(letter(2, "late字"));
  recovery.posted(2, 1, true);
  recovery.drawn(2);
  assert.equal(recovery.paused(), false);
  assert.equal(recovery.refused(), "late字");
});

test("an unknown guest or an unchanged page cannot keep a retry locked", () => {
  const { recovery } = guest();
  recovery.type(letter(1, "still here"));
  recovery.drop();
  recovery.posted(1, 0, true);
  recovery.drawn(1);
  recovery.posted(2, 0, true);
  recovery.drawn(2);
  recovery.expire();
  assert.equal(recovery.paused(), false);
  assert.equal(recovery.refused(), "still here");
  // A slow sharing tab answers after the wait: only a written answer takes its words out of the box.
  assert.equal(recovery.receipt(9, true), false);
  assert.equal(recovery.receipt(1, false), false);
  assert.equal(recovery.refused(), "still here");
  assert.equal(recovery.receipt(1, true), true);
  assert.equal(recovery.refused(), "");
});

test("410 while waiting gives the host time to return, 410 while editing ends the session", () => {
  assert.equal(rejoinGuest(410, true), true);
  assert.equal(rejoinGuest(410, false), false);
  assert.equal(rejoinGuest(400, true), false);
});

test("a second end or a pagehide while the frame finishes writes the end note once", async () => {
  for (const action of ["end", "pagehide"] as const) {
    await forEachAwait(race => {
      const notes: string[] = [];
      const ending = guestEnding(race.port("finish", async () => "last words"), text => notes.push(text));
      return { notes, ending, done: ending.end() };
    }, run => { void run.ending[action](); }, run => {
      assert.deepEqual(run.notes, ["last words"]);
    });
  }
});

test("a failed copy keeps the words and a slow copy cannot clear newer words", async () => {
  const { recovery } = guest();
  const refused = (seq: number, after: string) => {
    recovery.type(letter(seq, after));
    recovery.drop();
    recovery.receipt(seq, false);
    recovery.posted(seq, seq, true);
    recovery.drawn(seq);
  };
  refused(1, "first");
  assert.equal(await recovery.copy(async () => { throw new Error("blocked"); }), false);
  assert.equal(recovery.refused(), "first");
  assert.equal(await recovery.copy(async text => {
    assert.equal(text, "first");
    refused(2, "second");
  }), true);
  assert.equal(recovery.refused(), "second");
  refused(3, "");
  assert.equal(recovery.refused(), "second");
});

test("the first fresh draw counts while more renders are coming, and an old timeout cannot unlock another drop", () => {
  const { recovery } = guest();
  recovery.type(letter(1, "draft"));
  recovery.drop();
  recovery.posted(1, 0, true);
  recovery.posted(2, 0, true);
  recovery.drawn(1);
  assert.equal(recovery.retrying(), true);
  recovery.drop();
  recovery.expire();
  recovery.drawn(2);
  assert.equal(recovery.paused(), true);
});

test("ending during a copy keeps typed words that were not on the clipboard", async () => {
  await forEachAwait(race => {
    const { recovery } = guest();
    recovery.type(letter(1, "first"));
    recovery.drop();
    recovery.receipt(1, false);
    recovery.posted(1, 1, true);
    recovery.drawn(1);
    const write = race.port("copy", async (text: string) => { assert.equal(text, "first"); });
    return { recovery, done: recovery.copy(write) };
  }, ({ recovery }) => {
    recovery.type(letter(2, "last"));
    recovery.drop();
    recovery.type(letter(3, "last字"));
    recovery.finish();
  }, ({ recovery }) => { assert.equal(recovery.refused(), "last字"); });
});

test("reload keeps unanswered words separate and only translates numbers for the frame", () => {
  const { recovery, sent } = guest();
  recovery.type({ ...letter(1, "first"), session: 2 });
  recovery.ready();
  assert.equal(recovery.refused(), "first");
  assert.equal(recovery.type(letter(1, "second")), 2);
  assert.equal(recovery.frameTyped(0), 0);
  assert.equal(recovery.frameTyped(1), 0);
  assert.equal(recovery.frameTyped(2), 1);
  recovery.ready();
  assert.equal(recovery.refused(), "first\nsecond");
  recovery.receipt(1, true);
  assert.equal(recovery.refused(), "second");
  assert.equal(recovery.type(letter(1, "third")), 3);
  recovery.drop();
  recovery.posted(3, 2, true);
  recovery.ready();
  recovery.drawn(3);
  assert.equal(sent.length, 3);
  recovery.posted(4, 2, true);
  recovery.drawn(4);
  assert.deepEqual(sent.slice(3), [{ ...sent[2], recover: true }]);
  recovery.receipt(3, true);
  recovery.posted(5, 3, true);
  recovery.drawn(5);
  assert.equal(recovery.paused(), false);
  assert.equal(recovery.refused(), "second");
});

test("an older sharing tab can confirm the previous frame after a reload", () => {
  const { recovery } = guest();
  recovery.type(letter(1, "before"));
  recovery.ready();
  recovery.type(letter(1, "after"));
  recovery.posted(1, 1, false);
  recovery.finish();
  assert.equal(recovery.refused(), "after");
});

test("later typing cannot confirm an older host's missing words from a drop", () => {
  const { recovery } = guest();
  recovery.type(letter(1, "lost"));
  recovery.drop();
  recovery.posted(1, 0, false);
  recovery.drawn(1);
  recovery.ready();
  recovery.type(letter(1, "later"));
  recovery.posted(2, 2, false);
  assert.equal(recovery.refused(), "lost");
});

test("an ended retry confirms a 410 but a lost host keeps the full grace period", () => {
  assert.equal(rejoinGuest(410, true, "ended"), false);
  assert.equal(rejoinGuest(410, true, "later"), true);
  assert.equal(rejoinGuest(LIVE_HOST_LOST, true, "ended"), true);
  assert.equal(rejoinGuest(LIVE_HOST_LOST, true, "invalid"), false);
});

test("a connected refusal after a reload clears only that frame's outstanding words", () => {
  const { recovery } = guest();
  recovery.type(letter(1, "dropped"));
  recovery.drop();
  recovery.posted(1, 0, false);
  recovery.drawn(1);
  recovery.type(letter(2, "overlap"));
  recovery.ready();
  assert.equal(recovery.refused(), "dropped\noverlap");
  assert.equal(recovery.receipt(1, false), false);
  assert.equal(recovery.receipt(2, false), true);
  assert.equal(recovery.refused(), "dropped");
});
