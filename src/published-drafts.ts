import type { PublishResult } from "../shared/types";
import type { DraftTextStore } from "./draft-store";
import { changedAt, changeRecord, discardChange, draftKey, type DraftStore, type SavedDraft } from "./drafts";

/** A move of a new upload leaves no record at the old path. Now that it exists on
 * the branch, that path needs a deletion too. The destination keeps its own draft. */
function rebase(sent: SavedDraft, sha: string, latest?: SavedDraft): SavedDraft | null {
  if (!latest) return { version: 1, repoId: sent.repoId, account: sent.account, branch: sent.branch,
    repo: sent.repo, path: sent.path, baseSha: sha, original: "", content: "", deleted: true, updatedAt: Date.now() };
  if (!latest.deleted && latest.opaque && latest.sourceSha === sha) return null;
  const { movedFrom: _from, ...draft } = latest;
  return { ...draft, baseSha: sha, original: sent.content, updatedAt: Date.now() };
}

async function settlePictures(persisted: DraftStore, pictures: SavedDraft[], result: PublishResult) {
  const keys = pictures.map(sent => draftKey(sent, sent.path));
  const db = persisted.publishedDatabase;
  const settle = (sent: SavedDraft, latest?: SavedDraft) => {
    const sha = result.files.find(file => file.path === sent.path)?.sha;
    return sha ? rebase(sent, sha, latest) : undefined;
  };
  if (db) {
    await persisted.flush();
    if (!persisted.error) {
      await db.update(keys.flatMap(key => [key, discardChange(key)[0]]), rows =>
        pictures.flatMap((sent, index) => {
          const key = keys[index], value = settle(sent, rows[2 * index] as SavedDraft | undefined);
          if (value === undefined) return [];
          const at = Math.max(Date.now(), changedAt(key, rows[2 * index + 1]));
          return [[key, value] as [string, SavedDraft | null], changeRecord(key, value, at)];
        }));
      persisted.announce?.(keys);
      await persisted.refresh(keys);
      return;
    }
  }
  for (const sent of pictures) {
    const value = settle(sent, persisted.get(sent, sent.path));
    if (value) persisted.save(value);
    else if (value === null) persisted.remove(sent, sent.path);
  }
}

export async function reconcilePublished(result: PublishResult, submitted: SavedDraft[], persisted: DraftStore, store: Pick<DraftTextStore, "get" | "markSaved">) {
  const pictures = submitted.filter(sent => sent.opaque && !sent.deleted);
  if (pictures.length) await settlePictures(persisted, pictures, result);
  const removed = new Set(result.deleted ?? []);
  for (const sent of submitted) {
    const latest = persisted.get(sent, sent.path);
    // A deletion saved: the path is gone from GitHub, and so is its draft.
    if (sent.deleted) {
      if (removed.has(sent.path) && latest?.deleted) persisted.remove(sent, sent.path);
      continue;
    }
    const sha = result.files.find((file) => file.path === sent.path)?.sha;
    if (!sha) continue;
    if (sent.opaque) continue;
    // Edits typed during publishing remain a new draft on top of the committed content.
    if (store.get(sent, sent.path)) store.markSaved(sent, sent.path, { baseSha: sha, original: sent.content });
    else if (latest) {
      const { movedFrom: _f, sourceSha: _s, opaque: _o, mode: _m, ...rest } = latest;
      persisted.save({
        ...rest,
        baseSha: sha,
        original: sent.content,
        updatedAt: Date.now(),
      });
    }
  }
}
