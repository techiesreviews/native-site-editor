import type { Stamp } from "../guarded-edit";
import { githubScope, same } from "../workspace-session";
import type { DraftScope, SavedDraft } from "../drafts";
import { keepAsNewFile, listChanges, pruneUnchanged, settleDeletedUpstream, type DraftAccess, type FileChange } from "../file-changes";
import { EMPTY_COMMIT, type PublishResult, type Snapshot, type TreeEntry } from "../../shared/types";

type Store = DraftAccess & { list(scope: DraftScope): SavedDraft[] };

export interface SavePublishPorts {
  /** Live reads: never cached across an await. */
  stamp(): Stamp;
  snapshot(): Snapshot | undefined;
  /** Account, repository and branch of the open workspace (src/main.ts scope). */
  scope(): DraftScope | undefined;
  drafts(): Store;
  api<T>(action: string, body: Record<string, string>): Promise<T>;
  /** Runs `check` when the tab is shown or focused again; returns the unsubscribe. */
  onWake(check: () => void): () => void;
  /** Whether the tab is shown; the head is checked only then. */
  visible(): boolean;
  reload(): Promise<void>;
  /** Folds the branch's new head `commit` in place (ticket am-33, src/outside-merge.ts); false: `reload` instead. */
  foldIn?(commit: string, live: () => boolean): Promise<boolean>;
  findEntry(path: string): Promise<TreeEntry | undefined>;
  forget(scope: DraftScope, path: string): void;
  /** The draft of `path` is about to go as GitHub's version: `text` is the file's text at blob `sha`. */
  settled(path: string, text: string, sha: string): void;
  /** The draft of `path` went (discarded, or found to be GitHub's version): no one is named for it (src/save-authors.ts). */
  forgetAuthors(scope: DraftScope, path: string): void;
  /** The drafts' listings, the file tree and the native preview, drawn again. */
  redraw(): void;
  /** The host's views after files changed (src/main.ts changed). */
  changed(): void;
  /** Closes `paths` where open; returns the open file among them. */
  release(paths: Set<string>): string | undefined;
  openAfter(path?: string): Promise<unknown>;
  announce(text: string): void;
  /**
   * A save went through: its uploads' bytes go, its site action is followed, and (`shown`, its
   * workspace on show at the snapshot it was saved from) its native sources become the base.
   */
  saved(scope: DraftScope, result: PublishResult, submitted: SavedDraft[], shown: boolean): void;
  /** Sets the snapshot a save left and seeds the repository index with it. */
  adopt(snapshot: Snapshot): void;
  /** The agent, revision, tree and text index after the saved snapshot. */
  showSaved(commit: string): void;
  status(message: string): void;
  fail(error: unknown): void;
  /** The change of `path` in the tree, if any. */
  change(path: string): FileChange | undefined;
  openFile(): string | undefined;
  /** The stylesheet open beside the page, if any. */
  secondary(): string | undefined;
  /** Drops the editor's model with the draft; false when the editor did not drop the draft itself. */
  drop(scope: DraftScope, path: string): boolean;
  clearHistory(): void;
  /** Opens the project again when the home page came or went; true while pending. */
  resync(): boolean;
  fallback(path: string): string | undefined;
  /**
   * After a discard: the native preview's sources, then `back` opened when
   * the open file was discarded (`opened`), else the open page's stylesheet
   * as GitHub has it when it was among them (`styled`).
   */
  reopen(opened: boolean, back: string | undefined, styled: boolean): void;
  /** A question in the row menu's (`all` false) or the top bar's dialog; undefined when there is none. */
  confirm(question: Question, all?: boolean): Promise<boolean> | undefined;
}

export interface Question {
  title: string;
  notes: string[];
  action: string;
}

/** What a step began on; a late answer for another scope is dropped. */
export interface SaveProof {
  stamp: Stamp;
  snapshot?: Snapshot;
}

const headTrust = 5 * 60_000;

/**
 * Save and publish orchestration: head trust and checks, reconciliation of
 * drafts GitHub deleted or now holds, the snapshot after a save, and
 * discarding. Draft storage, file transactions and rendering stay in the host.
 */
export function createSavePublishController(ports: SavePublishPorts) {
  // The branch head as this tab last learned it (a snapshot, a save) and when:
  // trusted over GitHub's answer for a while, as GitHub's reads can lag its
  // writes; after that a branch reset elsewhere is believed.
  let headSeen: { commit: string; at: number } | undefined;
  let headCheckedAt = 0;
  // Operation tokens: a newer head check, refresh or discard question supersedes an older one.
  let headCheck = 0, refresh = 0, asking = 0;
  // Paths whose drafts are edits of files GitHub deleted since they began.
  let deletedUpstream = new Set<string>();
  // The boot's check, once per snapshot load (while its stamp holds).
  let deletedUpstreamCheck: { at: Stamp; done: Promise<void> } | undefined;

  const proof = (): SaveProof => ({ stamp: ports.stamp(), snapshot: ports.snapshot() });
  /**
   * Whether `was` still holds: the load, account, repository, branch
   * and (unless `same` is false, for a refreshed snapshot of the same
   * branch) the snapshot itself. A proof is never re-taken in its place.
   */
  function live(was: SaveProof, same = true) {
    return was.stamp.holds() && (!same || was.snapshot === ports.snapshot());
  }

  // `at`: when the head was learned, for one learned before now (a kept copy's, src/warm-copy.ts).
  function seeHead(commit: string, at = Date.now()) {
    headSeen = { commit, at };
  }
  const trustedHead = () => (headSeen && Date.now() - headSeen.at < headTrust ? headSeen.commit : undefined);
  // Whether `scope` is the workspace open now (src/workspace-session.ts: the repository by id).
  const isOpen = (scope: DraftScope) => { const now = ports.scope(); return !!now && same(githubScope(now), githubScope(scope)); };
  /** The head a save of `scope` commits onto; nothing once the workspace moved on. */
  function headFor(scope: DraftScope) {
    const seen = ports.snapshot();
    if (!seen || !isOpen(scope)) return undefined;
    return seen.empty && (!headSeen || headSeen.commit === EMPTY_COMMIT) ? EMPTY_COMMIT : trustedHead();
  }
  // Whether GitHub moved the branch on (a pull request merged, a save in
  // another tab): checked when the tab is shown or focused again, at most
  // every 15 seconds, and after a save was refused. A new head loads as
  // Refresh does, the open file opening again, unless it folds in (am-33). `pushed`: the commit a push
  // notice named, asked about so a GitHub read lagging behind it still gives
  // it. A trusted head other than the one on show (this tab's own newer save)
  // is asked about instead: a delayed notice may name an older commit. Every
  // load trusts the commit it shows, which says nothing newer than the push.
  // Resolves to the head GitHub named once the check is done (the fold or load after it included); null when a
  // newer check or another snapshot took over, whose outcome stands; undefined when it got no answer (not checked
  // while hidden, or the read failed).
  // The check under way, if any, until it settles (its fold or load included).
  let checking: Promise<unknown> | undefined;
  function checkHead(force = false, pushed?: string): Promise<string | null | undefined> {
    const run = headCheckRun(force, pushed);
    if (run) {
      const done = checking = run.finally(() => { if (checking === done) checking = undefined; });
    }
    return run ?? Promise.resolve(undefined);
  }
  function headCheckRun(force: boolean, pushed?: string) {
    const was = proof(), seen = was.snapshot, scope = ports.scope();
    if (!scope || !seen || !ports.visible() || (!force && Date.now() - headCheckedAt < 15_000)) return undefined;
    headCheckedAt = Date.now();
    return headCheckAnswer(was, seen, scope, pushed);
  }
  async function headCheckAnswer(was: SaveProof, seen: Snapshot, scope: DraftScope, pushed?: string): Promise<string | null | undefined> {
    const token = ++headCheck, trusted = trustedHead();
    const known = trusted && trusted !== seen.commit ? trusted : pushed ?? trusted;
    try {
      const { commit } = await ports.api<{ commit: string }>("head", {
        repo: scope.repo, branch: seen.branch,
        ...(known ? { commit: known } : {}),
      });
      if (token !== headCheck || !live(was)) return null;
      if (commit === seen.commit) return commit;
      seeHead(commit);
      // Changed pages and stylesheets fold in where they are; anything else loads the branch again.
      // A failed fold loads the branch again only while this check's load still holds.
      const holds = () => token === headCheck && live(was);
      if (!await ports.foldIn?.(commit, holds)?.catch(() => !holds())) {
        if (token !== headCheck) return null;
        await ports.reload();
      }
      // A newer check took over during the fold or load: its outcome stands.
      return token === headCheck ? commit : null;
    } catch {
      // Checked again on the next focus.
      return undefined;
    }
  }

  // A GitHub push reached this tab through the live relay (ticket am-32,
  // src/live-text.ts): `scope`'s branch is now at `commit`, and the head is
  // checked with this tab's own sign-in. Every save of this tab sends such a
  // notice back to it, often before the save's own answer. One outcome each:
  // - no save of this tab running: checked at once, unless the commit is the
  //   one on show or this tab's trusted head (its own save, answered already);
  // - a save running (`beginSave`): held, a newer notice replacing it; when
  //   the last save settles (answered, refused or failed), a held notice whose
  //   commit that save's answer named (seeHead in `published`) is dropped, any
  //   other is checked as above;
  // - disposed: dropped, nothing read.
  // A hidden tab reads nothing (checkHead) and checks on its next focus.
  // The snapshot after this tab's save (`refreshAfterPublish`): a notice taken up meanwhile waits for it, so a head
  // answer never meets the snapshot before the save and loads the branch a second time.
  let saving = 0, heldPush: { scope: DraftScope; commit: string } | undefined, disposed = false;
  let refreshing: Promise<void> | undefined;
  function takeUpPush(scope: DraftScope, commit: string) {
    if (refreshing) { const after = refreshing; void after.then(() => takeUpPush(scope, commit)); return; }
    const seen = ports.snapshot();
    if (disposed || !seen || !isOpen(scope) || commit === seen.commit || commit === headSeen?.commit) return;
    void checkHead(true, commit);
  }
  function pushed(scope: DraftScope, commit: string) {
    if (saving) heldPush = { scope, commit };
    else takeUpPush(scope, commit);
  }
  /** A save of this tab starts. The returned settle runs once it ended, whatever the outcome, after its answer reached `published`; again does nothing. */
  function beginSave() {
    saving++;
    let settled = false;
    return () => {
      if (settled) return;
      settled = true;
      if (--saving) return;
      const held = heldPush;
      heldPush = undefined;
      if (held) takeUpPush(held.scope, held.commit);
    };
  }

  // Drafts of files GitHub deleted since they began, found when a snapshot
  // loads (src/file-changes.ts): a deletion is dropped, an edit waits in Save
  // to GitHub and the code editor for Discard draft or Keep as new file.
  // Drafts that are GitHub's version now (a merge, a save elsewhere, an agent
  // writing the same text) are no change and go too, compared by blob SHA.
  // At boot it runs after the first paint (checkDeleted); every
  // draft's file is looked up at once, so folders listed for one serve all.
  async function findDeletedUpstream(at: Stamp) {
    if (!at.holds()) return;
    deletedUpstream = new Set();
    const was = proof(), scope = ports.scope();
    if (!scope) return;
    const store = ports.drafts();
    const all = store.list(scope);
    const drafts = all.filter((draft) => draft.baseSha !== null);
    const missing = new Set<string>();
    const entries = new Map<string, TreeEntry | undefined>();
    try {
      // New files are looked for only when the whole tree is at hand.
      const looked = was.snapshot?.tree ? all : drafts;
      const found = await Promise.all(looked.map((draft) => ports.findEntry(draft.path)));
      if (!live(was)) return;
      looked.forEach((draft, index) => {
        entries.set(draft.path, found[index]);
        if (!found[index] && draft.baseSha !== null) missing.add(draft.path);
      });
    } catch {
      // Unknown: a save reports it instead.
      return;
    }
    // A new load can start while the next file is compared. Clear credits with each removal.
    const settling = {
      get: (scope: DraftScope, path: string) => store.get(scope, path),
      remove(scope: DraftScope, path: string) {
        if (!live(was, false) || !store.remove(scope, path)) return false;
        ports.forgetAuthors(scope, path);
        return true;
      },
    };
    deletedUpstream = new Set(settleDeletedUpstream(settling, scope, drafts, missing));
    const left = store.list(scope).filter((draft) => entries.has(draft.path) && !deletedUpstream.has(draft.path));
    const dropped = await pruneUnchanged(settling, scope, left, (path) => entries.get(path), undefined, (path, text, sha) => {
      // A newer load may be showing this draft instead of reading the file. Let that load settle it.
      if (!live(was, false)) return false;
      ports.settled(path, text, sha);
      return true;
    }).catch(() => []);
    // A save's refresh may adopt a snapshot meanwhile; pruned drafts are gone either way.
    if (!live(was, false)) return;
    for (const path of dropped) ports.forget(scope, path);
    if (dropped.length || deletedUpstream.size || missing.size) ports.redraw();
  }
  // Run after the first paint, or at once by a file opened before then that needs it.
  function checkDeleted(at: Stamp) {
    if (!at.holds()) return Promise.resolve();
    if (!deletedUpstreamCheck?.at.holds()) deletedUpstreamCheck = { at, done: findDeletedUpstream(at).catch(() => undefined) };
    return deletedUpstreamCheck.done;
  }
  // Discard draft (`keep` false) or Keep as new file, for an edit of a file GitHub deleted.
  function settleDeleted(path: string, keep: boolean) {
    const scope = ports.scope();
    if (!scope) return;
    const opened = ports.release(new Set([path]));
    if (keep) keepAsNewFile(ports.drafts(), scope, path);
    else { ports.drafts().remove(scope, path); ports.forgetAuthors(scope, path); }
    deletedUpstream.delete(path);
    ports.changed();
    if (opened) void ports.openAfter(keep ? path : undefined);
    ports.announce(keep ? `Kept ${path} as a new file. Saving creates it again.` : `Discarded the draft of ${path}.`);
  }

  /**
   * Drops the drafts of `paths`, each with the other half of its rename, or
   * every draft of the branch: the files are GitHub's again. The open file
   * and the style pane close when among them, and the open file opens again
   * as GitHub has it (a new page's parent page, a renamed file at its old
   * path). Returns how many drafts went.
   */
  function discard(paths?: string[]): number {
    const scope = ports.scope();
    if (!scope) return 0;
    const store = ports.drafts();
    const all = store.list(scope);
    const chosen = new Set(paths ?? all.map((draft) => draft.path));
    for (const draft of all) {
      if (!chosen.has(draft.path)) continue;
      if (draft.movedFrom && store.get(scope, draft.movedFrom)?.movedTo === draft.path) chosen.add(draft.movedFrom);
      if (draft.movedTo && store.get(scope, draft.movedTo)?.movedFrom === draft.path) chosen.add(draft.movedTo);
    }
    const open = ports.openFile(), secondary = ports.secondary();
    const openDraft = open && chosen.has(open) ? store.get(scope, open) : undefined;
    const styled = Boolean(secondary && chosen.has(secondary));
    const opened = ports.release(chosen);
    let count = 0;
    for (const path of chosen) {
      if (!store.get(scope, path)) continue;
      // The model kept for the file goes with its draft.
      if (!ports.drop(scope, path)) store.remove(scope, path);
      // A draft the editor's store held is forgotten again by its `dropped` event (src/live-text.ts); this covers one it never held.
      ports.forgetAuthors(scope, path);
      deletedUpstream.delete(path);
      count++;
    }
    // Undo would replay edits into files that are GitHub's again.
    ports.clearHistory();
    ports.changed();
    // The new site's home page was discarded: the project opens again as site-less.
    if (ports.resync()) return count;
    ports.reopen(Boolean(opened), !opened ? undefined : openDraft?.movedFrom && chosen.has(openDraft.movedFrom) ? openDraft.movedFrom
      : openDraft?.baseSha === null ? ports.fallback(opened) : opened, styled);
    return count;
  }
  // Asks, then discards only when the answer is yes, the newest question, and for the scope asked about.
  async function confirmed(question: Question, all: boolean, paths?: string[]) {
    const was = proof(), token = ++asking;
    if (!(await ports.confirm(question, all)) || token !== asking || !live(was, false)) return false;
    const scope = ports.scope(), store = ports.drafts();
    const count = scope ? listChanges(store.list(scope)).length : 0;
    discard(paths);
    return scope ? count - listChanges(store.list(scope)).length : 0;
  }
  // Discard changes on one file (its row menu in Pages & files).
  // With no user scope there is nothing to discard, so nothing is asked.
  async function discardFile(path: string) {
    const change = ports.change(path);
    if (change && ports.scope() && await confirmed({
      title: `Discard the changes to ${change.from ? `${change.from} → ${path}` : path}?`,
      notes: [change.kind === "A" ? "It is not on GitHub yet, so this removes it." : "It goes back to GitHub's version. This cannot be undone."],
      action: "Discard",
    }, false, [path])) ports.announce(`Discarded the changes to ${path}.`);
  }
  // Discard changes in the top bar: every draft of the branch, after a question naming them.
  async function discardAll() {
    const scope = ports.scope();
    const changes = scope ? listChanges(ports.drafts().list(scope)) : [];
    if (!scope || !changes.length) return;
    const n = changes.length;
    const names = changes.map((change) => (change.from ? `${change.from} → ${change.path}` : change.path));
    const shown = names.length > 12 ? `${names.slice(0, 10).join(", ")} and ${names.length - 10} more` : names.join(", ");
    const words = `${n} unsaved ${n === 1 ? "change" : "changes"}`;
    const discarded = await confirmed({
      title: `Discard ${words}?`,
      notes: [shown, `Every file goes back to GitHub's version on ${scope.branch}, including changes agents made. This cannot be undone.`],
      action: "Discard all",
    }, true);
    if (discarded) ports.announce(`Discarded ${discarded} unsaved ${discarded === 1 ? "change" : "changes"}.`);
  }

  /**
   * A save of `scope`, from an editor opened on `was`, went through. It lands on `scope` whatever
   * is shown now (ticket 23): its drafts there are saved. The head, the snapshot after it and the
   * saved text as the base follow while `scope` is shown at the commit the save began on: the same
   * load, or a new load of it (left and shown again, or reloaded) still at that commit. A newer
   * commit loaded meanwhile keeps its own head, snapshot and base.
   */
  function published(was: SaveProof, scope: DraftScope, result: PublishResult, submitted: SavedDraft[]) {
    const shown = live(was, false) || isOpen(scope) && !!was.snapshot && ports.snapshot()?.commit === was.snapshot.commit;
    if (shown) {
      seeHead(result.commit);
      const done: Promise<void> = refreshAfterPublish(scope, result.commit).finally(() => { if (refreshing === done) refreshing = undefined; });
      refreshing = done;
    }
    ports.saved(scope, result, submitted, shown);
  }
  // After a save: the branch as the save left it. `commit` is the save's own
  // commit, so a GitHub read lagging behind it still gives it (worker/github.ts).
  async function refreshAfterPublish(scope: DraftScope, commit: string) {
    const was = proof(), token = ++refresh;
    try {
      const result = await ports.api<Snapshot>("snapshot", { repo: scope.repo, branch: scope.branch, commit });
      if (token !== refresh || !live(was)) return;
      if (!isOpen(scope)) return;
      ports.adopt(result);
      seeHead(result.commit);
      await findDeletedUpstream(was.stamp);
      if (token !== refresh || !live({ ...was, snapshot: result })) return;
      ports.showSaved(result.commit);
      ports.status("Selected files saved to GitHub.");
    } catch (error) {
      if (live(was, false)) ports.fail(error);
    }
  }

  const unwake = ports.onWake(() => void checkHead());
  function dispose() {
    disposed = true;
    heldPush = undefined;
    unwake();
    headCheck++;
    refresh++;
    asking++;
  }

  return {
    proof, seeHead, trustedHead, headFor, checkHead, pushed, beginSave,
    /** The head this tab last learned and when, trusted or not. */
    headSeen: () => headSeen && { ...headSeen },
    /** Resolves once no head check is under way (a fold or load after it included). */
    headSettled: async () => { while (checking) await checking.catch(() => undefined); }, checkDeleted, settleDeleted,
    discard, discardFile, discardAll, published, dispose,
    isDeleted: (path: string) => deletedUpstream.has(path),
    /** A new snapshot loads: nothing is known deleted until it is checked. */
    resetDeleted: () => { deletedUpstream = new Set(); },
  };
}
