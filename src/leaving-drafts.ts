// Recover the copies a closing tab left and show different words in the source editor’s conflict bar.
import type { SourceFile } from "./components/source-editor";
import { reviseDrafts } from "./drafts-recovery";
import { RECOVERY_INCOMPLETE, draftKey, leavingPrefix, type Alternative, type DraftDatabase, type DraftStore, type DraftScope, type LeavingDraft, type SavedDraft } from "./drafts";

const sameWords = (a?: SavedDraft | null, b?: SavedDraft | null) => !a || !b ? !a && !b :
  a.content === b.content && a.deleted === b.deleted && a.sourceSha === b.sourceSha &&
  a.movedFrom === b.movedFrom && a.movedTo === b.movedTo && a.opaque === b.opaque;

const same = (a?: SavedDraft | null, b?: SavedDraft | null) =>
  sameWords(a, b) && a?.baseSha === b?.baseSha && a?.original === b?.original;
const text = (value?: SavedDraft | null) => value && !value.deleted && !value.opaque && !value.upload;

/** Each recovery copy has a unique key. Compare, promote and remove inside one
 * transaction so a second reader or a concurrent edit always sees the result. */
export async function recoverLeaving(store: DraftStore, db: DraftDatabase, left: [string, unknown][],
  valid: (key: string, value: unknown) => SavedDraft | undefined, announced: Set<string>) {
  store.reviewCopies = reviewCopies;
  for (const [name, raw] of left) {
    try { await recover(name, raw); }
    catch { store.notice = RECOVERY_INCOMPLETE; }
  }

  async function recover(name: string, raw: unknown) {
    const { key, value, savedAt, parents } = raw as LeavingDraft;
    if (typeof key !== "string" || !name.startsWith(leavingPrefix + key) || !Array.isArray(parents) || !Number.isFinite(savedAt) ||
      parents.some(parent => parent !== null && !valid(key, parent)) ||
      (value !== null && !valid(key, value))) throw new Error("Unreadable recovery copy");
    let conflict = false, promoted = false;
    await reviseDrafts(db, [key], (current, at) => {
      if (same(current, value)) return {};
      const basedOnCurrent = parents.some(parent => same(current, parent));
      // Discard and Delete cannot erase text the closing tab never saw.
      if ((!value || value.deleted) && text(current) && !basedOnCurrent) return {};
      const canReview = text(value) && (current ? text(current) : value?.baseSha !== null);
      if (canReview && !sameWords(current, value) && (!basedOnCurrent || at > savedAt)) {
        conflict = true;
        return;
      }
      // A file without a text comparison follows the normal checked write rule.
      if (at > savedAt) return {};
      promoted = true;
      return { value, at: savedAt, live: (raw as LeavingDraft).live };
    }, name);
    announced.add(key);
    if (promoted) store.announce?.([key]);
    if (!conflict || !value) return;
    const list = store.alternatives.get(key) ?? [];
    const other: Alternative = {
      path: value.path, content: value.content,
      async settle() {
        await store.flush();
        // After a sign-out nothing says whether this file's own words were stored, so the copy stays.
        if (store.waiting(key) || store.alternatives.get(key) !== list) return false;
        try { await db.write([[name, null]]); }
        catch {
          store.notice = "Browser storage could not be updated. An old copy of a draft is still stored in this browser.";
          store.onNotice?.();
          return false;
        }
        const index = list.indexOf(other);
        if (index >= 0) list.splice(index, 1);
        if (!list.length) store.alternatives.delete(key);
        store.onNotice?.();
        return true;
      },
    };
    list.push(other);
    store.alternatives.set(key, list);
  }
}

/** Borrow the conflict bar until the reviewed copy is settled. A missing file
 * can be read here without putting its words into the open file's editor. */
export function reviewCopies(store: DraftStore, scope: DraftScope, file: SourceFile, bar: HTMLElement,
  primary: boolean, textButton: typeof import("./ui/text-button/text-button").textButton, review: () => void, finish: (focus: boolean) => void) {
  const usual = [...bar.childNodes];
  let offered: Alternative | undefined;
  const message = document.createElement("span");
  // A long path breaks anywhere, so the bar fits a phone.
  message.style.overflowWrap = "anywhere";
  const open = textButton("Review other draft", () => {
    if (state.reading) return finish(false);
    if (!offered) return;
    const { path, content } = offered;
    state.reading = {
      copy: offered, content,
      // Read again whenever it is drawn: another tab or an agent may write this file meanwhile.
      get detached() { return path === file.path ? undefined : { path, text: store.get(scope, path)?.content }; },
    };
    review();
  });
  const accept = textButton("", async () => {
    const reading = state.reading;
    if (!reading || accept.disabled) return;
    open.disabled = accept.disabled = true;
    let settled = false;
    try { settled = await reading.copy.settle(); }
    finally { open.disabled = accept.disabled = false; }
    if (state.reading !== reading) return;
    const focus = document.activeElement === document.body || document.activeElement === accept;
    if (!settled) {
      if (focus) accept.focus();
      return;
    }
    accept.hidden = true;
    state.reading = undefined;
    finish(focus);
  });
  accept.hidden = true;
  const state = {
    reading: undefined as { copy: Alternative; content: string; readonly detached?: { path: string; text?: string } } | undefined,
    notice: undefined as string | undefined,
    /** Any other view of the file ends the comparison; the copy waits in the bar. */
    rendered(reviewing: boolean) {
      if (!reviewing) state.reading = undefined;
      accept.hidden = !state.reading;
      open.textContent = state.reading ? "Back to editing" : "Review other draft";
    },
    show(conflict: boolean, deleted: boolean) {
      state.notice = undefined;
      let fallback: Alternative | undefined;
      for (const [key, [copy]] of store.alternatives) {
        if (!copy || copy.path === file.path || key !== draftKey(scope, copy.path)) continue;
        const saved = store.get(scope, copy.path);
        if (!saved?.deleted && !saved?.opaque && (file.hasText?.(copy.path) || saved?.baseSha === null || file.deletedUpstream?.(copy.path)))
          state.notice ??= `Another tab left a draft of ${copy.path}. Open it to compare.`;
        else fallback ??= copy;
      }
      const own = store.alternatives.get(draftKey(scope, file.path))?.[0];
      const next = state.reading?.copy ?? (conflict ? undefined : own ?? (primary && !deleted ? fallback : undefined));
      if (next !== offered) {
        offered = next;
        if (next) bar.replaceChildren(message, open, accept);
        else bar.replaceChildren(...usual);
      }
      if (!next) return false;
      const here = next.path === file.path;
      message.textContent = here ? "Another tab left a different draft." : `Another tab left a draft of ${next.path}.`;
      accept.textContent = here && store.get(scope, file.path) ? "Keep my draft over this version" : "Dismiss other tab's draft";
      return true;
    },
  };
  return state;
}
