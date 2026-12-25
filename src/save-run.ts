// The save on its way, one per account, repository and branch, shared by every Publish menu of them
// (src/components/publish-menu.ts), which is made again for each open file. A press claims it before anything is waited
// for and lets it go on every way out; a second press meanwhile does nothing. A failure is kept until the next press, so
// the menu of any file says it. Other branches, sites and accounts save on their own.
import type { DraftScope } from "./drafts";
import type { FileChange } from "./file-changes";

export interface SaveRun {
  /** What the save on its way is doing ("Uploading…"); undefined while none is. */
  doing?: string;
  /** Why the last save failed, until the next one. */
  failed?: string;
  /** The menus on show, drawn again whenever a save starts, moves on or ends. */
  readonly draws: Set<() => void>;
}

const runs = new Map<string, SaveRun>();
export function saveRun(scope: DraftScope): SaveRun {
  const key = JSON.stringify([scope.account.toLowerCase(), scope.repoId, scope.branch]);
  const run = runs.get(key) ?? { draws: new Set() };
  runs.set(key, run);
  return run;
}

/** The save goes on to `doing`, or ends without it; `failed`: why nothing (more) was saved. */
export function moveSave(run: SaveRun, doing?: string, failed?: string) {
  Object.assign(run, { doing, failed });
  for (const draw of [...run.draws]) draw();
}

/**
 * The changes `picked` at the click, as they are now: their newest content and nothing else. A pick that is no change
 * any more (back to GitHub's text) is left out. Undefined when one became another change (deleted, renamed, or held
 * back by `gone`), which nobody chose: the user is asked again.
 */
export function stillPicked(picked: readonly FileChange[], now: readonly FileChange[], gone: (change: FileChange) => boolean): FileChange[] | undefined {
  const paths = (change: FileChange) => change.drafts.map(draft => draft.path);
  const chosen = picked.flatMap(paths);
  // An added file GitHub has by now is an edit of it: the same content goes to the same path.
  const what = (change: FileChange) => [change.kind === "A" ? "M" : change.kind, change.path, change.from].join("\n");
  const wanted = picked.map(what);
  const left = now.filter(change => paths(change).some(path => chosen.includes(path)));
  return left.every(change => wanted.includes(what(change)) && !gone(change)) ? left : undefined;
}
