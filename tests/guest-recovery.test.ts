import { test } from "node:test";
import assert from "node:assert/strict";
import { guestRecovery } from "../src/guest-recovery";
import type { GuestMessage } from "../src/live-session";

const letter = (seq: number, after: string) => ({
  t: "edit" as const, edit: { path: "index.html", node: [0], before: "a", after, live: true }, seq, session: 1, seen: 1,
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
  assert.equal(recovery.words(), "ab字");
  recovery.posted(4, 0, true);
  recovery.drawn(4);
  recovery.drawn(4);
  assert.deepEqual(sent.slice(1), [{ ...letter(1, "ab"), recover: true }, { ...letter(2, "ab字"), recover: true }]);
  assert.equal(recovery.paused(), true);
  recovery.receipt(1, true);
  recovery.receipt(2, true);
  recovery.posted(5, 2, true);
  recovery.drawn(5);
  assert.equal(recovery.words(), "");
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
  assert.equal(recovery.words(), "abc");
  const old = guest();
  old.recovery.type(letter(1, "abc"));
  old.recovery.drop();
  old.recovery.posted(3, 0, false);
  old.recovery.drawn(3);
  assert.equal(old.sent.length, 1);
  assert.equal(old.recovery.words(), "abc");
  assert.equal(old.recovery.paused(), false);
});
