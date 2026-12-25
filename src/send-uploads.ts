// The uploads of a save, sent before its commit. Loaded only by a save that holds some (src/components/publish-menu.ts).
import { accountChanged, forAccount } from "./account-writes";
import type { DraftScope, SavedDraft } from "./drafts";
import { uploadDrafts, uploadKey, type UploadBytes } from "./uploads";

/**
 * Before a save: each upload among `drafts` becomes a GitHub blob, by
 * `send` (a POST to `/api/blob`), which answers the blob's SHA. Throws when
 * bytes are missing or GitHub stored something else; nothing is committed then.
 */
export async function sendUploads(
  bytes: UploadBytes,
  scope: DraftScope,
  drafts: SavedDraft[],
  send: (scope: DraftScope, blob: Blob, sha: string) => Promise<string>,
) {
  const sent = new Set<string>();
  for (const draft of uploadDrafts(drafts)) {
    const sha = draft.sourceSha!;
    if (sent.has(sha)) continue;
    const blob = await bytes.get(uploadKey(scope, sha));
    if (!blob) throw new Error(`${draft.path} is no longer in this browser's storage. Discard it and upload the file again.`);
    if ((await send(scope, blob, sha)) !== sha) throw new Error(`GitHub stored ${draft.path} differently. Your drafts are kept.`);
    sent.add(sha);
  }
}

/** POSTs an upload's bytes to the worker as the account of the scope; resolves to the blob SHA. */
export async function postUpload({ account, repo }: DraftScope, blob: Blob, sha: string): Promise<string> {
  const response = await fetch(`/api/blob?${new URLSearchParams({ repo, sha })}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/octet-stream", ...forAccount(account) },
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw accountChanged(data, account) ?? Object.assign(new Error(data.error ?? "The upload failed. Your drafts are kept."), { status: response.status });
  return data.sha;
}
