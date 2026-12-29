// A socket accepting bytes does not confirm a write. Keep the guest's own words
// until the sharing tab answers, or offer a copy if a retry cannot settle them.
import { LIVE_HOST_LOST } from "../shared/live-room";
import type { GuestMessage } from "./live-session";

type Letter = Extract<GuestMessage, { t: "edit" }>;
const place = ({ session, edit }: Letter) => JSON.stringify([session, edit.path, edit.node]);
const words = (letters: Iterable<Letter>) => [...letters].map(letter => letter.edit.after).filter(Boolean).join("\n");

export function guestRecovery(send: (message: GuestMessage) => void) {
  const pending = new Map<number, Letter>();
  const kept = new Map<string, Letter>();
  const draws = new Map<number, { typed: number; receipts: boolean }>();
  // The frame restarts both counters. A guest keeps one identity across frames.
  let base = 0, highest = 0, sessionBase = 0, highestSession = 0;
  let paused = false, recovering = 0, outage = 0, resumedAt = 0;
  const keep = (letter: Letter) => {
    const key = outage + place(letter);
    if ((kept.get(key)?.seq ?? 0) < letter.seq) kept.set(key, letter);
    pending.delete(letter.seq);
  };
  const finish = () => {
    for (const letter of pending.values()) keep(letter);
    draws.clear();
    recovering = 0;
  };
  const resume = () => { finish(); resumedAt = highest; outage++; paused = false; };
  return {
    paused: () => paused,
    retrying: () => recovering > 0,
    refused: () => words(kept.values()),
    async copy(write: (text: string) => Promise<void>) {
      const snapshot = new Map(kept);
      const text = words(snapshot.values());
      if (!text) return false;
      try { await write(text); } catch { return false; /* The words stay selectable. */ }
      for (const [key, letter] of snapshot) if (kept.get(key) === letter) kept.delete(key);
      return true;
    },
    finish,
    ready() {
      base = highest;
      sessionBase = highestSession;
      draws.clear();
      // A drop already has its own retry. Otherwise offer outstanding words
      // until the sharing tab confirms them, without sending a second edit.
      if (!paused) finish();
    },
    frameTyped: (typed: number) => Math.max(0, typed - base),
    type(local: Letter) {
      const letter = { ...local, seq: base + local.seq, session: sessionBase + local.session };
      highest = Math.max(highest, letter.seq);
      highestSession = Math.max(highestSession, letter.session);
      pending.set(letter.seq, letter);
      if (!paused) send(letter);
      return letter.seq;
    },
    /** A late answer settles a reload. Only a confirmed write clears words from a drop. */
    receipt(seq: number, done: boolean) {
      const letter = pending.get(seq);
      if (!letter) {
        const late = done || !paused && seq > resumedAt ? [...kept].find(([, held]) => held.seq === seq) : undefined;
        return late ? kept.delete(late[0]) : false;
      }
      if (done || !paused) pending.delete(seq);
      else keep(letter);
      return false;
    },
    drop() {
      if (!paused) outage++;
      paused = true;
      draws.clear();
      recovering = 0;
    },
    posted(id: number, typed: number, receipts: boolean) {
      // Older hosts report only the last letter handled. They cannot check a retry.
      if (!receipts) {
        for (const seq of pending.keys()) if (seq <= typed) pending.delete(seq);
        // Later edits can skip words lost during a drop. Only settle reloads on this connection.
        for (const [key, letter] of kept) if (letter.seq > resumedAt && letter.seq <= typed) kept.delete(key);
      }
      if (paused) draws.set(id, { typed, receipts });
    },
    drawn(id: number) {
      const fresh = draws.get(id);
      if (!fresh) return;
      for (const n of draws.keys()) if (n <= id) draws.delete(n);
      if (!recovering && pending.size && fresh.receipts) {
        // Already posted pages cannot answer the retry.
        draws.clear();
        for (const letter of pending.values()) {
          recovering = letter.seq;
          send({ ...letter, recover: true });
        }
        return;
      }
      if (!recovering || fresh.typed >= recovering) resume();
    },
    // Only after a fresh draw. An unknown sender or unchanged page may get no answer.
    expire() { if (recovering) resume(); },
  };
}

// A lost sharing tab can return during its grace period. After a guest's
// own outage, a second refusal confirms that sharing has ended.
export const rejoinGuest = (why: number | undefined, paused: boolean, refused?: "ended" | "invalid" | "later") =>
  refused !== "invalid" && (why === LIVE_HOST_LOST || why === 410 && paused && refused !== "ended");

/** A page restored from the browser cache has no room. Finish its text just once. */
export function guestEnding<T>(finish: () => Promise<T>, show: (result: T) => void) {
  let left = false, ending = false;
  return {
    left: () => left,
    pagehide() { left = true; },
    async end() {
      if (ending) return;
      ending = left = true;
      show(await finish());
    },
  };
}
