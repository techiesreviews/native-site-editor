// The save on its way, one per account, repository and branch, shared by every Publish menu of them
// (src/components/publish-menu.ts), which is made again for each open file. A press claims it before anything is waited
// for and lets it go on every way out; a second press meanwhile gets nothing. A failure is kept until the next press, so
// the menu of any file says it. Other branches, sites and accounts save on their own.
import type { DraftScope } from "./drafts";
import type { FileChange } from "./file-changes";

export interface SaveRun {
  /** What the button says now ("Uploading…"). */
  progress(text: string): void;
  /** The save is over; `failed`: why nothing (more) was saved. Again does nothing. */
  end(failed?: string): void;
}

const running = new Map<string, string>();
const failures = new Map<string, string>();
const watching = new Map<string, Set<() => void>>();
const keyOf = (scope: DraftScope) => JSON.stringify([scope.account.toLowerCase(), scope.repoId, scope.branch]);
const tell = (key: string) => { for (const draw of [...watching.get(key) ?? []]) draw(); };

/** What the save of `scope` on its way is doing, if one is. */
export const saveRunning = (scope: DraftScope) => running.get(keyOf(scope));
/** Why the last save of `scope` failed, until the next one. */
export const saveFailure = (scope: DraftScope) => failures.get(keyOf(scope));
export const forgetSaveFailure = (scope: DraftScope) => { failures.delete(keyOf(scope)); };

/** Claims the save of `scope`; undefined while one runs. */
export function claimSave(scope: DraftScope, text: string): SaveRun | undefined {
  const key = keyOf(scope);
  if (running.has(key)) return undefined;
  let over = false;
  failures.delete(key);
  running.set(key, text);
  tell(key);
  return {
    progress(next) { if (!over) { running.set(key, next); tell(key); } },
    end(failed) {
      if (over) return;
      over = true;
      running.delete(key);
      if (failed) failures.set(key, failed);
      tell(key);
    },
  };
}

/** Runs `draw` whenever the save of `scope` starts, moves on or ends; returns its removal. */
export function watchSave(scope: DraftScope, draw: () => void) {
  const key = keyOf(scope), draws = watching.get(key) ?? new Set();
  watching.set(key, draws.add(draw));
  return () => { draws.delete(draw); if (!draws.size && watching.get(key) === draws) watching.delete(key); };
}

/** Whether a Publish menu of `scope` is on show, to say what became of its save. */
export const saveWatched = (scope: DraftScope) => watching.has(keyOf(scope));

/**
 * The changes `picked` at the click, as they are now: their newest content and nothing else. A pick that is no change
 * any more (back to GitHub's text) is left out. Undefined when one became another change (deleted, renamed, or held
 * back by `gone`), which nobody chose: the user is asked again.
 */
export function stillPicked(picked: readonly FileChange[], now: readonly FileChange[], gone: (change: FileChange) => boolean): FileChange[] | undefined {
  const paths = (change: FileChange) => change.drafts.map(draft => draft.path);
  const chosen = new Set(picked.flatMap(paths));
  // An added file GitHub has by now is an edit of it: the same content goes to the same path.
  const what = (change: FileChange) => JSON.stringify([change.kind === "A" ? "M" : change.kind, change.path, change.from]);
  const wanted = new Set(picked.map(what));
  const left = now.filter(change => paths(change).some(path => chosen.has(path)));
  return left.every(change => wanted.has(what(change)) && !gone(change)) ? left : undefined;
}
