import { draftKey, draftStore, indexedDbDrafts, leavingPrefix, type LeavingDraft, type DraftScope, type SavedDraft } from "./drafts";
import { uploadKey, uploadKeyHeld, type UploadBytes } from "./uploads";

const database = indexedDbDrafts();

/** Read the shared records again under the lock. A tab's list may predate another tab's save. */
async function stored(scope: DraftScope, key: string) {
  const prefix = draftKey(scope, "").slice(0, -3);
  const uses = (draft: SavedDraft) => draft?.upload && draft.sourceSha && uploadKey(scope, draft.sourceSha) === key;
  await draftStore().flush();
  if (draftStore().list(scope).some(uses)) return true;
  try {
    for (const name of Object.keys(localStorage))
      if (name.startsWith(prefix) && uses(JSON.parse(localStorage.getItem(name)!))) return true;
  } catch {
    // An unreadable draft may still need these bytes. Let cleanup check the next key.
    return true;
  }
  // Check copies first. Promotion writes the draft and removes its copy together.
  if ((await database.load(leavingPrefix + prefix)).some(([, record]) => {
    const value = (record as LeavingDraft).value;
    return value && uses(value);
  })) return true;
  return (await database.load(prefix)).some(([, record]) => uses(record as SavedDraft));
}

export async function dropUnused(bytes: UploadBytes, scope: DraftScope, key: string) {
  const name = "upload:" + key;
  await navigator.locks?.request(name, { ifAvailable: true }, async lock => {
    if (!lock || uploadKeyHeld(key)) return;
    if (typeof window !== "undefined" && await stored(scope, key)) return;
    // A synchronous history step can have requested its hold while we read the drafts.
    if ((await navigator.locks.query()).pending?.some(request => request.name === name) || uploadKeyHeld(key)) return;
    await bytes.delete(key);
  });
}
