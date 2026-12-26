// The files GitHub refused a save for: it changed or deleted them since their drafts began. Loaded by the first refused
// save (src/components/publish-menu.ts), whose menus all read this one list.
import { draftKey, draftStore, type DraftScope, type SavedDraft } from "./drafts";
import type { SaveError } from "./save-run";

/** `gone`: GitHub deleted it. `taken`: the newer version folded into the draft by itself, which waits for another save. */
interface Refused { path: string; baseSha: string | null; gone: boolean; taken: boolean }

const refused = new Map<string, Refused>();
/** The files the last refusal named, until the next save starts. */
let last: { key: string; about: Refused[] } | undefined;

/** What `entries` need, in words; `most`: how many names each sentence lists. */
function words(entries: readonly Refused[], most = Infinity) {
  const say = (of: Refused[], before: string, after: string) => {
    const names = of.map(entry => entry.path), more = names.length - most;
    return names.length ? `${before}: ${names.slice(0, most).join(", ")}${more > 0 ? ` and ${more} more` : ""}. ${after}` : "";
  };
  return [
    say(entries.filter(entry => !entry.gone && !entry.taken), "GitHub changed these files", "Refresh and review the latest version before publishing."),
    say(entries.filter(entry => entry.taken), "GitHub changed these files", "The newer version is taken in. Check it, then publish again."),
    say(entries.filter(entry => entry.gone), "GitHub deleted these files since your drafts began", "Discard those drafts or keep them as new files in Publish."),
    "Your drafts are kept.",
  ].filter(Boolean).join(" ");
}

/** The refusal of `about` as a save's error: its files are named by the menu while they wait, so nothing more is kept. */
const refusal = (about: Refused[]): SaveError => Object.assign(new Error(words(about, 3)), { about, stays: "" });

/**
 * GitHub refused the save of `sent` for the paths in `answer`, and its newer version has been looked up since. The error
 * names this save's files that still wait. Undefined when the answer names none of `sent`: its own text is said.
 */
export function refuse(scope: DraftScope, sent: readonly SavedDraft[], answer: { conflicts: string[]; gone?: string[] }): SaveError | undefined {
  const files = sent.filter(draft => answer.conflicts.includes(draft.path));
  if (!files.length) return undefined;
  const about: Refused[] = [];
  for (const { path, baseSha } of files) {
    const draft = draftStore().get(scope, path), key = draftKey(scope, path), gone = Boolean(answer.gone?.includes(path));
    const moved = draft?.baseSha !== baseSha;
    // Discarded, or kept as a new file, while GitHub was looked up: nothing waits for it.
    if (!draft || gone && moved) { refused.delete(key); continue; }
    const entry = { path, baseSha: draft.baseSha, gone, taken: moved };
    refused.set(key, entry);
    about.push(entry);
  }
  last = { key: draftKey(scope, ""), about };
  return about.length ? refusal(about) : new Error("Publishing failed. Your drafts are kept.");
}

/**
 * What the refused files of `scope` still need, or nothing. A file is named until its draft is discarded, saved, or moves on
 * from the blob it was refused with (kept over GitHub's version, kept as a new file, found equal to it).
 */
export function refusedNotice(scope: DraftScope) {
  const waiting: Refused[] = [];
  for (const [key, entry] of refused) {
    if (key !== draftKey(scope, entry.path)) continue;
    const draft = draftStore().get(scope, entry.path);
    if (!draft || !entry.taken && draft.baseSha !== entry.baseSha) refused.delete(key);
    else waiting.push(entry);
  }
  return waiting.length ? words(waiting) : "";
}

/** What is left of the last refusal since it was told: an error naming the files that still wait, or one without any (`about`) when it is over. Undefined while nothing changed. */
export function changed(scope: DraftScope): SaveError | undefined {
  if (last?.key !== draftKey(scope, "")) return undefined;
  const left = last.about.filter(entry => refused.get(draftKey(scope, entry.path)) === entry);
  if (left.length === last.about.length) return undefined;
  last.about = left;
  return left.length ? refusal(left) : new Error();
}

/** The next save starts: what the last one was refused for is told no more. */
export function start() {
  last = undefined;
}

/** `sent` is on GitHub: nothing of it is refused any more. */
export function settle(scope: DraftScope, sent: readonly SavedDraft[]) {
  for (const draft of sent) refused.delete(draftKey(scope, draft.path));
}
