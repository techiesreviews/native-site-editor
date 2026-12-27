import { EMPTY_COMMIT, type PublishFile, type PublishResult, type SaveAuthor } from "../shared/types";
import { accountChanged, forAccount } from "./account-writes";
import { draftKey, draftStore, type SavedDraft } from "./drafts";
import { publishFiles, type FileChange } from "./file-changes";
import { liveSaves } from "./live-saves";
import { reconcilePublished } from "./published-drafts";
import { saveAuthors, type SentAuthors } from "./save-authors";
import { moveSave, type SaveError, type SaveRun } from "./save-run";
import { holdUploadDrafts, uploadBytes, uploadDrafts } from "./uploads";
import { sendUploads } from "./send-uploads";
import { saveFirst } from "./first-save";
import * as refusals from "./refusals";
import type { createPublishMenu } from "./components/publish-menu";

export { refusals };

export async function publish(chosen: FileChange[], options: Parameters<typeof createPublishMenu>[0], save: SaveRun) {
  const submitted = chosen.flatMap(change => change.drafts);
  const release = holdUploadDrafts(options.scope, submitted);
  const published = async (result: PublishResult, drafts: SavedDraft[]) => {
    release();
    await reconcilePublished(result, drafts, draftStore(), options.store);
    options.onPublished(result, drafts);
  };
  try {
    const upload = async () => {
      if (!uploadDrafts(submitted).length) return;
      moveSave(save, "Uploading…");
      await sendUploads(uploadBytes(), options.scope, submitted);
      moveSave(save, "Publishing…");
    };
    // One commit of `files` on top of `base`; resolves to nothing when the
    // session expired.
    async function post(files: PublishFile[], base: string | undefined, authors: SaveAuthor[]): Promise<PublishResult | undefined> {
      // A page typed on together notes the save in its live room's copy, and the commit names that copy (ticket am-59):
      // the others in the room then take the commit as the room's own save, not as an outside change.
      const liveCopies = liveSaves.note?.(options.scope, files) ?? [];
      // Gzipped, a commit of many pages stays a small request.
      const body = await gzip(JSON.stringify({ branch: options.scope.branch, ...(base ? { head: base } : {}), files, ...(authors.length ? { authors } : {}), liveCopies }));
      const response = await fetch(`/api/publish?${new URLSearchParams({ repo: options.scope.repo })}`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Content-Encoding": "gzip", ...forAccount(options.scope.account) },
        body,
      });
      if (response.status === 401) { options.onExpired(); return undefined; }
      const data = await response.json();
      let refusal: SaveError | undefined;
      if (response.status === 409 && data.conflicts?.length) {
        // A refused file can settle by itself (the newer commit folds in). The save goes on until that is looked into, so no
        // other one starts in between, in this tab or another.
        await options.onRefused?.();
        refusal = refusals.refuse(options.scope, submitted, data);
      }
      if (!response.ok) throw refusal ?? accountChanged(data, options.scope.account) ?? new Error(data.error ?? "Publishing failed. Your drafts are kept.");
      return data as PublishResult;
    }
    const head = options.head?.();
    // Everyone else whose changes these files carry is named in the commit (ticket am-26); once saved, those names go.
    // A commit names only the authors of the files it holds.
    const names = options.authors ?? saveAuthors();
    const gather = (drafts: SavedDraft[]) =>
      names.collect(drafts.map((draft) => ({ key: draftKey(options.scope, draft.path), baseSha: draft.baseSha })), options.scope.account);
    const settle = (result: PublishResult, sent: SentAuthors) =>
      names.settle(sent, new Map(result.files.map((file) => [draftKey(options.scope, file.path), file.sha])));
    const files = publishFiles(chosen);
    let data: PublishResult | undefined;
    if (head === EMPTY_COMMIT) {
      data = await saveFirst(chosen, files, {
        account: options.scope.account, upload, published,
        async commit(files, base, drafts) {
          const { authors, sent } = await gather(drafts);
          const result = await post(files, base, authors);
          return result && { result, settle: () => settle(result, sent) };
        },
      });
    } else {
      // Uploaded files become GitHub blobs first; the commit names them.
      const { authors, sent } = await gather(submitted);
      await upload();
      data = await post(files, head, authors);
      if (data) settle(data, sent);
    }
    if (!data) return;
    // Reconcile even if the user navigated away while the request was in flight.
    refusals.settle(options.scope, submitted);
    await published(data, submitted);
    return data;
  } finally { release(); }
}

/** Text as gzip bytes. */
function gzip(text: string): Promise<Blob> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}
