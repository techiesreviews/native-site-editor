import { changeRecord, discardChange, discardHides, validDraftRecord, type SaveStamp, changedAt, draftKey, isSaveStamp, writeNewest, type DraftChange, type DraftDatabase, type DraftStore, type SavedDraft } from "./drafts";
import { gitBlobSha } from "./uploads";

/**
 * The rare half of DraftStore (src/drafts.ts): drafts still in localStorage
 * (from before the database, or written while it was unavailable) and
 * records that cannot be read. The store's `load` fetches this module only
 * when localStorage holds a draft or cannot be listed, so a normal start
 * pays nothing for it.
 */
export interface DraftRecovery extends Omit<DraftDatabase, "pair" | "update" | "write"> {
  /**
   * The localStorage draft keys a listing must still read: every key it can
   * list (one it cannot list shows the notice), and none once the database
   * holds them all.
   */
  keys(): string[];
  /**
   * The database's `load`, with recovery around it: first reads every
   * discard record and moves every readable localStorage draft (all
   * accounts) into the database, and after the load removes the legacy
   * bytes the database now holds. A damaged record of the account loaded
   * resolves itself where that provably loses nothing (`resolve`); every
   * other one stays stored and sets the notice. A
   * discarded draft is left out of the result. Discard records are only
   * read here: one with no copy left to hide stays stored until its draft
   * is saved again, or until a later normal start prunes it (`pruneDiscards`).
   */
  load(from: string): Promise<[string, unknown][]>;
  /**
   * The draft at `key`, read with its discard record in one transaction: a
   * record its discard hides (a copy another tab was moving when the draft
   * was discarded) is not returned. While localStorage copies are still
   * read, the discard is also known here before the copy it guards can be
   * read.
   */
  get(key: string): Promise<unknown>;
  /**
   * Writes the newest changes (`writeNewest`: each draft with its change
   * record, in one transaction; a removal's record is its discard record)
   * and resolves to the keys another tab changed later. The store writes
   * through here (also when it tries a failed batch again one change at a
   * time). Once the transaction has committed, the legacy bytes of the
   * drafts it wrote are removed; a removal that fails is the store's notice
   * (never its error: the change itself was saved) until a later write
   * removes every copy it tries to.
   */
  write(changes: DraftChange[]): Promise<string[]>;
  /** The latest change time read from any change record (any draft, any tab): the store's next change is no older. */
  latest(): number;
  /**
   * The draft at `key`, which this tab has not changed. `kept` is the
   * store's own copy: it is the answer once the database holds every legacy
   * draft, and otherwise wins over the localStorage copy when newer.
   */
  read(key: string, kept: SavedDraft | undefined): SavedDraft | undefined;
  /**
   * A change was queued. A removal that must survive retained legacy bytes
   * (localStorage copies are still read, or holds one at this key right
   * now) takes its discard time `at` (when it was queued), so a copy
   * another tab saves in between is newer and stays. A save ends its draft's
   * discard.
   */
  save(key: string, value: SavedDraft | null, at: number): void;
  /** The store signed out: a write still running no longer changes its notice, which is the next session's. */
  release(): void;
}

const RECOVERY_INCOMPLETE = "Some drafts could not be recovered.";
/**
 * Only the removal of the legacy bytes failed. The change itself committed (a removal puts its discard
 * record, a save puts its own change record in its place), and the copy left behind is no newer than
 * that change, so it never comes back as the draft. Nothing failed to save: this is the store's notice,
 * never its error.
 */
const CLEANUP_FAILED = "Browser storage could not be updated. An old copy of a draft is still stored in this browser.";
/** The fields of a plain text edit: a copy with any other (a deletion, a move, an upload, bytes) holds more than its text. */
const EDIT_FIELDS = new Set(["version", "account", "repoId", "repo", "branch", "path", "baseSha", "original", "content", "updatedAt"]);
type Fields = Record<string, unknown>;
/** A git blob SHA in any case, as the editor writes it; undefined for anything else. */
const blobName = (value: unknown) => typeof value === "string" && /^[a-f0-9]{40}$/i.test(value) ? value.toLowerCase() : undefined;
/** The draft key of the file `fields` name, or undefined when they name none. */
const keyOf = (fields: Fields) => typeof fields.account === "string" && typeof fields.repoId === "number" &&
  typeof fields.branch === "string" && typeof fields.path === "string"
  ? draftKey({ account: fields.account, repoId: fields.repoId, repo: "", branch: fields.branch }, fields.path) : undefined;

/**
 * `store` shows the notice, a failed cleanup included. Without a `database`, drafts stay in localStorage and nothing is read from or written to one.
 * `discardChange` is the store's discard record for a draft key (src/drafts.ts), as a database change.
 */
export function recoverDrafts(
  store: Pick<DraftStore, "notice" | "onNotice">,
  storage: Pick<Storage, "getItem" | "removeItem" | "key" | "length">,
  database: DraftDatabase | undefined,
  validDraft: (key: string, value: unknown) => SavedDraft | undefined,
  draftPrefix: string,
  discardChange: (key: string, discardedAt?: number) => [string, SavedDraft | null],
): DraftRecovery {
  const discardKey = (key: string) => discardChange(key)[0];
  const discardPrefix = discardKey(draftPrefix);
  /** Durable discard times keep retained legacy bytes from reviving a discarded draft. */
  const discards = new Map<string, number>();
  /** The latest change time read from any change record. */
  let latest = -Infinity;
  const see = (time: number) => { if (time > latest) latest = time; };
  /** A discard record read from the database: the latest discard time known for its draft stays. */
  const learn = (key: string, record: unknown) => {
    see(changedAt(key, record));
    const discard = validDraft(key, record);
    if (discard && discard.updatedAt > (discards.get(key) ?? -Infinity)) discards.set(key, discard.updatedAt);
    return discard;
  };
  /** Reads every discard record (all accounts), whatever localStorage shows right now. */
  const readDiscards = async (from: DraftDatabase) => {
    for (const [name, record] of await from.load(discardPrefix)) learn(draftPrefix + name.slice(discardPrefix.length), record);
  };
  /** Key prefix of the loaded account's drafts; empty until the database has loaded them. */
  let account = "";
  /** Unreadable or newer legacy keys remain: reads consult localStorage alongside the database. */
  let active = false;
  /** The store signed out: its notice belongs to the next session. */
  let released = false;
  const incomplete = () => { store.notice = RECOVERY_INCOMPLETE; };
  /** localStorage holds a copy at `key` (another tab's, written since this tab loaded), or cannot say. */
  const retained = (key: string) => { try { return storage.getItem(key) !== null; } catch { return true; } };
  /** A record no newer than its draft's discard: it must not come back. */
  const discarded = (key: string, draft: SavedDraft) => draft.updatedAt <= (discards.get(key) ?? -Infinity);
  /** One key that cannot be listed never hides the others. */
  const scan = () => {
    const keys: string[] = [];
    let complete = true;
    try {
      const length = storage.length;
      for (let i = 0; i < length; i++) {
        try {
          const key = storage.key(i);
          if (key?.startsWith(draftPrefix)) keys.push(key);
        } catch { complete = false; }
      }
    } catch { complete = false; }
    if (!complete) incomplete();
    return { keys, complete };
  };
  /** The draft key of the file a localStorage key names, as the editor spells it; undefined when it names none. */
  const named = (key: string) => {
    try {
      const [account, repoId, branch, path] = JSON.parse(key.slice(draftPrefix.length)) as unknown[];
      return keyOf({ account, repoId, branch, path });
    } catch { return undefined; }
  };
  /**
   * A damaged localStorage copy of the account `mine` (a key prefix), resolved only where nothing can be
   * lost. Mended (a key spelled another way, a SHA in capitals), it becomes its file's draft while the
   * file has no record and no discard made after it. A plain text edit whose text is already held (its
   * file's healthy draft has the same text, or the text is a GitHub blob it or that draft began from) is
   * removed. The file's records are judged and the repair written in one transaction, so no save or
   * discard another tab commits falls between them. The copy leaves localStorage only while it still
   * holds the bytes judged here, so a copy another tab rewrote meanwhile stays. True once it is gone.
   */
  const resolve = async (from: DraftDatabase, mine: string, key: string, raw: string, fields: Fields) => {
    // The key and the copy must each name a whole file, the same one, of this account: any other is kept.
    const file = keyOf(fields);
    if (!file || named(key) !== file || !file.startsWith(mine)) return false;
    const mended = { ...fields, baseSha: blobName(fields.baseSha) ?? fields.baseSha };
    const draft = validDraft(file, mended);
    const text = fields.content;
    const plain = typeof text === "string" && Object.keys(fields).every((field) => EDIT_FIELDS.has(field));
    // Hashed before the file's records are read: nothing awaits between judging them and acting.
    const blob = plain ? await gitBlobSha(new TextEncoder().encode(text)) : undefined;
    /** What localStorage holds at the copy's key now; undefined when it cannot say. */
    const stored = () => { try { return storage.getItem(key); } catch { return undefined; } };
    /**
     * For bytes other than those judged: gone (another tab resolved it) is resolved. Other bytes, or
     * bytes it cannot read, may be another tab's newer draft: reads keep checking localStorage, as
     * they do for a readable copy rewritten meanwhile, and the copy is judged again on a later load.
     */
    const gone = (now: string | null | undefined) => {
      if (now !== null) active = true;
      return now === null;
    };
    let resolved = false as boolean | "repaired";
    await from.update([file, discardKey(file)], ([record, discard]) => {
      // A save's change record is no discard. A discard record it cannot read has no time, and nothing counts as made after it.
      const saved = isSaveStamp(discard);
      const discardedAt = discard === undefined || saved ? -Infinity : validDraft(file, discard)?.updatedAt;
      const after = (time: unknown) => typeof time === "number" && Number.isFinite(time) && typeof discardedAt === "number" && time > discardedAt;
      const current = validDraft(file, record);
      const held = current && after(current.updatedAt) && !current.opaque && !current.upload ? current : undefined;
      const now = stored();
      if (now !== raw) { resolved = gone(now); return; }
      if (plain && ((held && !held.deleted && held.content === text) ||
        [blobName(fields.baseSha), blobName(held?.baseSha)].includes(blob))) {
        // Removed while the transaction holds the file's records: the text that makes it safe stays put.
        try { storage.removeItem(key); resolved = true; } catch {}
        return;
      }
      if (!draft || record !== undefined || !after(draft.updatedAt)) return;
      resolved = "repaired";
      return [[file, draft], discardChange(file)];
    });
    if (resolved !== "repaired") return resolved;
    // The copy goes once its repair has committed, and only while it still holds the same bytes.
    const now = stored();
    if (now !== raw) return gone(now);
    try { storage.removeItem(key); return true; } catch { return false; }
  };
  return {
    keys: () => account && !active ? [] : scan().keys,
    async load(from) {
      if (!database) return [];
      /** Readable legacy drafts as [key, record, stored bytes]. */
      const legacy: [string, SavedDraft, string][] = [];
      /** Records that parse but are no draft the editor can read, as [key, stored bytes, fields]. */
      const damaged: [string, string, Fields][] = [];
      const found = scan();
      active = !found.complete;
      for (const key of found.keys) {
        let raw: string | null;
        try { raw = storage.getItem(key); }
        catch { active = true; incomplete(); continue; }
        if (raw === null) continue;
        try {
          const parsed: unknown = JSON.parse(raw);
          const value = validDraft(key, parsed);
          if (value) legacy.push([key, value, raw]);
          else if (parsed && typeof parsed === "object") damaged.push([key, raw, parsed as Fields]);
          else incomplete();
        } catch { incomplete(); }
      }
      // Known before anything moves: a copy localStorage gives back, now or later, must not revive a discarded draft.
      await readDiscards(database);
      // Each copy is compared with its file's record and discard record and moved in one transaction,
      // so a save or discard another tab commits never falls between the comparing and the writing.
      const unmoved = legacy.filter(([key, value]) => !discarded(key, value));
      if (unmoved.length) await database.update(unmoved.flatMap(([key]) => [key, discardKey(key)]), (records) => {
        const moved: [string, SavedDraft][] = [];
        unmoved.forEach(([key, value, raw], i) => {
          learn(key, records[2 * i + 1]);
          // A discard or save committed after this copy was written is the newer change.
          if (discarded(key, value) || changedAt(key, records[2 * i + 1]) > value.updatedAt) return;
          // A copy written while the database was unavailable may be the newer one.
          const kept = validDraft(key, records[2 * i]);
          if (kept && kept.updatedAt > value.updatedAt) return;
          // Only a copy localStorage still holds moves. One that is gone was moved by another tab, and a
          // discard there leaves no record once no copy is stored: writing it now would bring the
          // discarded draft back. A copy that cannot be read again stays where it is.
          try { if (storage.getItem(key) === raw) moved.push([key, value]); } catch {}
        });
        return moved;
      });
      // After the move, so a readable copy of the same file counts as its draft; one at a time, so a
      // second damaged copy of a file sees the draft the first became. The rest keep the notice.
      for (const [key, raw, fields] of damaged)
        if (!await resolve(database, from, key, raw, fields).catch(() => false)) incomplete();
      const records = await database.load(from);
      for (const [key, , raw] of legacy) {
        try {
          const current = storage.getItem(key);
          if (current === raw) storage.removeItem(key);
          else if (current !== null) active = true;
        } catch { active = true; incomplete(); }
      }
      // Read again as the last step: the store cannot take another tab's announcement until this load has
      // ended, so a discard committed meanwhile is learned here, after the drafts it removed were read.
      // When this read fails, the discards read before the move still hold.
      // No discard record is deleted here, not even one with no copy left to hide: only its draft's own
      // save or removal writes it, in one transaction. A delete decided on this load's reads could
      // remove the record of a save and discard another tab committed since.
      await readDiscards(database).catch(() => {});
      account = from;
      return records.filter(([key, value]) => {
        const draft = validDraft(key, value);
        return !draft || !discarded(key, draft);
      });
    },
    read(key, kept) {
      if (account && !(active && key.startsWith(account))) return kept;
      try {
        const raw = storage.getItem(key);
        const value = validDraft(key, JSON.parse(raw ?? "null"));
        if (raw !== null && !value) incomplete();
        if (value && discarded(key, value)) return kept;
        return value && (!kept || kept.updatedAt <= value.updatedAt) ? value : kept;
      } catch {
        incomplete();
        return kept;
      }
    },
    async get(key) {
      if (!database) return;
      // Both as one transaction left them: no save or discard in another tab falls between the two reads.
      const [record, stored] = await database.pair(key, discardKey(key));
      see(changedAt(key, stored));
      const discard = (active ? learn : validDraft)(key, stored);
      const draft = validDraft(key, record);
      return draft && discard && draft.updatedAt <= discard.updatedAt ? undefined : record;
    },
    async write(changes) {
      /** Legacy bytes no newer than their change: removed once it has committed. */
      const before = new Map<string, string>();
      for (const [key, value, at] of changes) {
        if (active) try {
          const raw = storage.getItem(key);
          const stored = validDraft(key, JSON.parse(raw ?? "null"));
          if (raw !== null && stored && stored.updatedAt <= (value?.updatedAt ?? at)) before.set(key, raw);
        } catch {}
      }
      // The transaction is queued when this returns (the database is open once the store has loaded).
      const stale = database ? await writeNewest(database, changes, see) : [];
      for (const key of stale) before.delete(key);
      let failed = false;
      for (const [key, raw] of before) try {
        if (storage.getItem(key) === raw) storage.removeItem(key);
      } catch { failed = true; }
      if (released) return stale;
      // A notice already shown (incomplete recovery) stays; the next clean write clears only this one.
      const shown = store.notice;
      if (!failed) {
        if (shown === CLEANUP_FAILED) store.notice = null;
      } else store.notice ??= CLEANUP_FAILED;
      if (store.notice !== shown) store.onNotice?.();
      return stale;
    },
    save(key, value, at) {
      if (value) discards.delete(key);
      else if (active || retained(key)) discards.set(key, at);
    },
    latest: () => latest,
    release() { released = true; },
  };
}

/** Decide against each current draft, optionally consuming its recovery copy atomically.
 * Undefined keeps the draft. Null removes it. A missing copy means another reader settled it. */
export function reviseDrafts(db: DraftDatabase, keys: string[], decide: (current: SavedDraft | undefined, at: number, index: number) =>
  { value?: SavedDraft | null; at?: number; live?: unknown } | undefined, copy?: string) {
  const reads = keys.flatMap(key => [key, discardChange(key)[0]]);
  if (copy) reads.push(copy);
  return db.update(reads, rows => {
    if (copy && !rows.at(-1)) return;
    return keys.flatMap((key, index): [string, SavedDraft | SaveStamp | null][] => {
      const row = rows[2 * index], stamp = rows[2 * index + 1], at = changedAt(key, stamp);
      const current = validDraftRecord(key, row);
      if (row && !current) throw new Error(RECOVERY_INCOMPLETE);
      const action = decide(discardHides(key, row, stamp) ? undefined : current, at, index);
      if (!action) return [];
      const changes: [string, SavedDraft | SaveStamp | null][] = copy ? [[copy, null]] : [];
      if (action.value !== undefined) changes.push([key, action.value], changeRecord(key, action.value, Math.max(at, action.at ?? Date.now()), action.live));
      return changes;
    });
  });
}
