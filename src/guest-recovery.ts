// Keep the guest's own words until the sharing tab confirms the write.
// A socket accepting bytes, or a render settling a refused letter, proves less.
import type { GuestMessage } from "./live-session";

type Letter = Extract<GuestMessage, { t: "edit" }>;
const place = ({ session, edit }: Letter) => JSON.stringify([session, edit.path, edit.node]);
const words = (letters: Iterable<Letter>) => {
  const latest = new Map<string, string>();
  for (const letter of letters) latest.set(place(letter), letter.edit.after);
  return [...latest.values()].join("\n");
};

export function guestRecovery(send: (message: GuestMessage) => void) {
  const pending = new Map<number, Letter>();
  const refused = new Map<string, Letter>();
  let paused = false;
  let fresh: { id: number; typed: number; receipts: boolean } | undefined;
  let recovering = 0;
  const keep = (letter: Letter) => {
    refused.set(place(letter), letter);
    pending.delete(letter.seq);
  };
  return {
    paused: () => paused,
    words: () => words([...refused.values(), ...pending.values()]),
    refused: () => words(refused.values()),
    type(letter: Letter) {
      pending.set(letter.seq, letter);
      if (!paused) send(letter);
    },
    receipt(seq: number, done: boolean) {
      const letter = pending.get(seq);
      if (!letter) return;
      if (done) pending.delete(seq);
      else keep(letter);
    },
    drop() {
      paused = true;
      fresh = undefined;
      recovering = 0;
    },
    posted(id: number, typed: number, receipts: boolean) {
      // Older hosts report only the last letter handled. They cannot check a retry.
      if (!receipts) for (const seq of pending.keys()) if (seq <= typed) pending.delete(seq);
      if (paused) fresh = { id, typed, receipts };
    },
    drawn(id: number) {
      if (!fresh || fresh.id !== id || !paused) return;
      const { typed, receipts } = fresh;
      fresh = undefined;
      if (!receipts) for (const letter of pending.values()) keep(letter);
      if (!recovering && pending.size) {
        for (const letter of pending.values()) {
          recovering = letter.seq;
          send({ ...letter, recover: true });
        }
        return;
      }
      if (typed >= recovering && !pending.size) paused = false;
    },
  };
}
