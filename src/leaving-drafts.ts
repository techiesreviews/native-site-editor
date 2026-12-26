import { reviseDrafts } from "./drafts-recovery";
import { draftKey, leavingPrefix, type Alternative, type DraftDatabase, type DraftStore, type LeavingDraft, type SavedDraft } from "./drafts";

const same = (a?: SavedDraft | null, b?: SavedDraft | null) => !a || !b ? !a && !b :
  a.content === b.content && a.deleted === b.deleted && a.sourceSha === b.sourceSha &&
  a.movedFrom === b.movedFrom && a.movedTo === b.movedTo && a.opaque === b.opaque;

/** Each recovery copy has a unique key. Compare, promote and remove inside one
 * transaction so a second reader or a concurrent edit always sees the result. */
export async function recoverLeaving(store: DraftStore, db: DraftDatabase, left: [string, unknown][],
  valid: (key: string, value: unknown) => SavedDraft | undefined) {
  store.otherDraftNotice = (scope, path) => {
    for (const [key, list] of store.alternatives) {
      const file = list[0]?.path;
      if (file && file !== path && key === draftKey(scope, file)) return `Another tab left a draft of ${file}. Open it to compare.`;
    }
  };
  for (const [name, raw] of left) {
    const { key, value, savedAt, parents } = raw as LeavingDraft;
    if (!name.startsWith(leavingPrefix + key) || !Array.isArray(parents) || !Number.isFinite(savedAt) ||
      (value !== null && !valid(key, value))) throw new Error("Unreadable recovery copy");
    let conflict = false, promoted = false;
    await reviseDrafts(db, [key], (current, at) => {
      if (same(current, value)) return {};
      if (at <= savedAt && parents.some(parent => same(current, parent))) {
        promoted = true;
        return { value, at: savedAt };
      }
      // A stale discard never removes someone else's work.
      if (!value) return {};
      conflict = true;
    }, name);
    if (promoted) store.announce?.([key]);
    if (!conflict || !value) continue;
    const list = store.alternatives.get(key) ?? [];
    const other: Alternative = {
      path: value.path, content: value.content,
      async settle() {
        await store.flush();
        if (store.error) return;
        try { await db.write([[name, null]]); }
        catch {
          store.notice = "Browser storage could not be updated. An old copy of a draft is still stored in this browser.";
          store.onNotice?.();
          return;
        }
        const index = list.indexOf(other);
        if (index >= 0) list.splice(index, 1);
        if (!list.length) store.alternatives.delete(key);
        store.onNotice?.();
      },
    };
    list.push(other);
    store.alternatives.set(key, list);
  }
}
