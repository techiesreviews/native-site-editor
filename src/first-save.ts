// The first save to an empty repository. Loaded only by that save (src/components/publish-menu.ts).
import { AccountChanged } from "./account-writes";
import type { SavedDraft } from "./drafts";
import type { FileChange } from "./file-changes";
import type { SaveError } from "./save-run";
import { EMPTY_COMMIT, type PublishFile, type PublishResult } from "../shared/types";

/**
 * GitHub makes its first commit from one text file (worker/publish.ts), the home page when it is chosen; the rest, uploads
 * included, follow on top of it. When the rest is not saved, the first commit stands, and what went wrong says so.
 * `commit` sends one commit with `drafts`; nothing when the sign-in ended, which is said on the way.
 */
export async function saveFirst(chosen: FileChange[], files: PublishFile[], ports: {
  account: string;
  commit(files: PublishFile[], base: string, drafts: SavedDraft[]): Promise<{ result: PublishResult; settle(): void } | undefined>;
  upload(): Promise<void>;
  published(result: PublishResult, drafts: SavedDraft[]): void | Promise<void>;
}): Promise<PublishResult | undefined> {
  const first =
    files.find((file) => file.path === "index.html" && !file.sha && !file.delete) ??
    files.find((file) => !file.sha && !file.delete && file.baseSha === null);
  if (!first) throw new Error("The first save to an empty repository needs a new text file, such as index.html. Select one too.");
  const drafts = chosen.flatMap((change) => change.drafts);
  const saved = chosen.filter((change) => change.path === first.path).flatMap((change) => change.drafts);
  const started = await ports.commit([first], EMPTY_COMMIT, saved);
  if (!started) return;
  const rest = files.filter((file) => file !== first);
  if (!rest.length) { started.settle(); return started.result; }
  let after: Awaited<ReturnType<typeof ports.commit>>;
  try {
    await ports.upload();
    after = await ports.commit(rest, started.result.commit, drafts.filter((draft) => !saved.includes(draft)));
  } catch (error) {
    // Its file is GitHub's now; an ended sign-in has its own page.
    started.settle();
    await ports.published(started.result, saved);
    if ((error as { status?: number }).status === 401) throw error;
    const said = `${first.path} is saved on GitHub. The other files are still drafts`;
    if (error instanceof AccountChanged) throw new AccountChanged(`${said}: this browser is no longer signed in as ${ports.account}.`, ports.account);
    // Files GitHub refused are named by the menu while they wait; that the first one is saved stays said beside them.
    const { about } = error as SaveError;
    throw Object.assign(new Error(`${said}. ${error instanceof Error ? error.message : ""}`.trim()), about && { about, stays: `${said}.` });
  }
  started.settle();
  if (!after) { await ports.published(started.result, saved); return; }
  after.settle();
  return { ...after.result, files: [...started.result.files, ...after.result.files], deleted: after.result.deleted ?? [] };
}
