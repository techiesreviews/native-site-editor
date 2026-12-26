// The save on its way, one per account, repository and branch, shared by every Publish menu of them
// (src/components/publish-menu.ts), which is made again for each open file. A press claims it before anything is waited
// for and lets it go on every way out; a second press meanwhile does nothing. A Web Lock holds it for the browser's other
// tabs, and goes with its tab; a press there is told, and does not wait. A failure is kept until the next press, so the
// menu of any file says it. Other branches, sites and accounts save on their own.
import { draftKey, type DraftScope } from "./drafts";
import type { FileChange } from "./file-changes";

export interface SaveRun {
  readonly key: string;
  /** What the save on its way is doing ("Uploading…"); undefined while none is. */
  doing?: string;
  /** Why the last save failed, until the next one. */
  failed?: string;
  /** The menus on show, drawn again whenever a save starts, moves on or ends. */
  readonly draws: Set<() => void>;
}

/** What went wrong with a save. `about`: the files GitHub refused, which the menu names by itself while they wait. `stays`: what is kept of such an error, instead of its message. */
export interface SaveError extends Error { about?: readonly { path: string }[]; stays?: string }

const runs = new Map<string, SaveRun>();
export function saveRun(scope: DraftScope): SaveRun {
  const key = draftKey(scope, "");
  if (!runs.has(key)) runs.set(key, { key, draws: new Set() });
  return runs.get(key)!;
}

/** The save goes on to `doing`, or ends without it; `failed`: why nothing (more) was saved. */
export function moveSave(run: SaveRun, doing?: string, failed?: string) {
  Object.assign(run, { doing, failed });
  for (const draw of run.draws) draw();
}

/**
 * One save, from the claim to its told outcome. `ready`: what the page waits for first, if anything (its live room catching
 * up); `now` is read after that wait. `publish` sends what is still picked; `tell` says a failure where the user is.
 */
export async function runSave(run: SaveRun, picked: readonly FileChange[], ports: {
  ready(): Promise<unknown> | undefined;
  now(): FileChange[];
  gone: (change: FileChange) => boolean;
  publish(chosen: FileChange[]): Promise<void>;
  expired(): void;
  tell(error: unknown): void;
}) {
  let failed: string | undefined;
  moveSave(run, "Publishing…");
  const work = async (lock?: Lock | null) => {
    if (lock === null) throw new Error("Another tab is publishing this branch. Publish again when it is done.");
    const wait = ports.ready();
    if (wait) {
      moveSave(run, "Catching up…");
      await wait;
      moveSave(run, "Publishing…");
    }
    const chosen = stillPicked(picked, ports.now(), ports.gone);
    if (!chosen?.length) throw new Error("The files you chose changed. Check them, then publish again.");
    await ports.publish(chosen);
  };
  try {
    await (navigator.locks?.request(`publish:${run.key}`, { ifAvailable: true }, work) ?? work());
  } catch (error) {
    if ((error as { status?: number }).status === 401) ports.expired();
    else {
      const { stays, message } = error as SaveError;
      failed = stays ?? message ?? "Publishing failed. Your drafts are kept.";
      ports.tell(error);
    }
  } finally {
    moveSave(run, undefined, failed);
  }
}

/**
 * The changes `picked` at the click, as they are now: their newest content and nothing else. A pick that is no change
 * any more (back to GitHub's text) is left out. Undefined when one became another change (deleted, renamed, or held
 * back by `gone`), which nobody chose: the user is asked again.
 */
export function stillPicked(picked: readonly FileChange[], now: readonly FileChange[], gone: (change: FileChange) => boolean): FileChange[] | undefined {
  const chosen = picked.flatMap(change => change.drafts).map(draft => draft.path);
  const left = now.filter(change => change.drafts.some(draft => chosen.includes(draft.path)));
  // An added file GitHub has by now is an edit of it: the same content goes to the same path.
  const same = (a: FileChange, b: FileChange) =>
    a.path === b.path && a.from === b.from && (a.kind === "D") === (b.kind === "D");
  return left.every(change => picked.some(pick => same(pick, change)) && !gone(change)) ? left : undefined;
}
