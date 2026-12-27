import { reserveUpload, uploadKey } from "./upload-lock";
import type { DraftRecovery } from "./drafts-recovery";

export interface DraftScope {
  account: string;
  repoId: number;
  repo: string;
  branch: string;
}
export interface SavedDraft extends DraftScope {
  version: 1;
  path: string;
  baseSha: string | null;
  original: string;
  content: string;
  updatedAt: number;
  /**
   * The path is removed on the branch: `baseSha` is the blob removed,
   * `original` its text when known, and `content` what it held when it was
   * deleted (its draft's text), which Restore brings back.
   */
  deleted?: true;
  /** On a deletion: the file was renamed or moved to this path. */
  movedTo?: string;
  /** On a new path: the file renamed or moved here from this path; `original` is its text there. */
  movedFrom?: string;
  /**
   * The blob the content came from (a renamed, moved or duplicated file):
   * saved as that blob while `content` equals `original`, or always when
   * the content is `opaque` (a binary or large file whose text is not held).
   */
  sourceSha?: string;
  opaque?: true;
  /**
   * An uploaded file (src/uploads.ts): `sourceSha` is the blob of its bytes,
   * which this browser keeps (IndexedDB) until Save makes them a GitHub blob.
   */
  upload?: { size: number; type: string };
  mode?: "100755";
}
/** An existing file whose bytes were replaced (Replace everywhere): it holds no text, but is a change. */
export const replacedBytes = (draft: Pick<SavedDraft, "baseSha" | "opaque" | "sourceSha">) =>
  Boolean(draft.baseSha !== null && draft.opaque && draft.sourceSha && draft.sourceSha !== draft.baseSha);
const prefix = "astro-site-editor:draft:v1:";
export const leavingPrefix = "astro-site-editor:leaving:v1:";
export interface LeavingDraft extends SaveStamp {
  key: string;
  value: SavedDraft | null;
  parents: (SavedDraft | null)[];
}
export interface Alternative { path: string; content: string; settle(): Promise<boolean> }
export const draftKey = (scope: DraftScope, path: string) =>
  prefix +
  JSON.stringify([
    scope.account.toLowerCase(),
    scope.repoId,
    scope.branch,
    path,
  ]);
const valid = (key: string, value: unknown): SavedDraft | undefined => {
  const draft = value as SavedDraft | null | undefined;
  if (
    draft?.version === 1 &&
    typeof draft.account === "string" &&
    typeof draft.repoId === "number" &&
    typeof draft.repo === "string" &&
    typeof draft.branch === "string" &&
    typeof draft.path === "string" &&
    typeof draft.original === "string" &&
    typeof draft.content === "string" &&
    (draft.baseSha === null || /^[a-f0-9]{40}$/.test(draft.baseSha)) &&
    key === draftKey(draft, draft.path)
  )
    return draft;
};
export { valid as validDraftRecord };
const discardPrefix = "astro-site-editor:discard:v1:";
/**
 * A draft's change record, stored beside it under the discard prefix: when the draft last changed, in any
 * tab. A save writes `{ savedAt }`; a removal writes the discard record (`discardChange`), a draft-shaped
 * record whose `updatedAt` is the discard time. Every write of a draft writes its change record in the same
 * transaction, and a change older than the stored one is not written (`writeNewest`): the newest change wins.
 */
export interface SaveStamp { savedAt: number; live?: unknown }
/** Whether a change record is a save's (`{ savedAt }`), which hides nothing, rather than a discard record. */
export const isSaveStamp = (record: unknown): record is SaveStamp =>
  typeof record === "object" && record !== null && "savedAt" in record;
/** A queued change of one draft: its key, the record (null removes it) and when this tab made it. */
export type DraftChange = [key: string, value: SavedDraft | null, at: number, live?: unknown];
const changeKey = (key: string) => discardPrefix + key.slice(prefix.length);
/**
 * A draft's discard record, as a database change: kept beside the drafts,
 * with the discard time as its `updatedAt`, so a localStorage copy no newer
 * than it never brings the draft back. Without a time, the record's removal.
 */
export const discardChange = (key: string, discardedAt?: number): [string, SavedDraft | null] => {
  if (discardedAt === undefined) return [changeKey(key), null];
  const [account, repoId, branch, path] = JSON.parse(key.slice(prefix.length)) as [string, number, string, string];
  return [changeKey(key), { version: 1, account, repoId, repo: "", branch, path, baseSha: null, original: "", content: "", updatedAt: discardedAt }];
};
/**
 * Whether the draft record at `key` is hidden by its discard record: no
 * newer than the discard (a copy another tab was moving when the draft was
 * discarded). Every reader that decides on a stored draft asks this. A save's
 * change record is no discard and hides nothing.
 */
export const discardHides = (key: string, record: unknown, discard: unknown) =>
  (valid(key, record)?.updatedAt ?? Infinity) <= (valid(key, discard)?.updatedAt ?? -Infinity);
/** When the draft at `key` last changed, by its change record `record`; -Infinity without one (or one that cannot be read). */
export const changedAt = (key: string, record: unknown) => {
  const time = (record as Partial<SaveStamp> | null | undefined)?.savedAt ?? valid(key, record)?.updatedAt;
  return typeof time === "number" && Number.isFinite(time) ? time : -Infinity;
};
/** The change record of a change made at `at`. */
export const changeRecord = (key: string, value: SavedDraft | null, at: number, live?: unknown): [string, SavedDraft | SaveStamp] => {
  const record = value ? { savedAt: at } : discardChange(key, at)[1]!;
  return [changeKey(key), live ? { ...record, live } : record];
};
/**
 * Writes `changes`, each with its change record, in one transaction that first reads every draft's stored
 * change record: a change older than the stored one (another tab changed the draft after this one did) is
 * left out. Resolves, once committed, to the keys left out. Queued before it returns when the database is open.
 * `see` is told each stored change time it reads.
 */
export const writeNewest = (database: Pick<DraftDatabase, "update">, changes: DraftChange[], see?: (time: number) => void): Promise<string[]> => {
  const stale: string[] = [];
  return database.update(changes.flatMap(([key]) => [key, changeKey(key)]), (records) => {
    stale.length = 0;
    return changes.flatMap(([key, value, at, live], index): [string, SavedDraft | SaveStamp | null][] => {
      const stored = changedAt(key, records[2 * index + 1]);
      see?.(stored);
      if (stored > at) { stale.push(key); return []; }
      return [[key, value], changeRecord(key, value, at, live)];
    });
  }, "draft").then(() => stale);
};
/** Reads one request's answer inside a transaction another module runs, as src/agent-records.ts does. */
export type DraftRead = <T>(request: IDBRequest<T>, use: (value: T) => void) => void;
/**
 * The drafts store inside a transaction src/agent-records.ts runs over its own records too (an agent's
 * commit, fence and snapshot): the one way into draft records outside this module, with this module's
 * rules. A draft is written only after it was read in the same transaction, with its change record.
 */
export function draftRecordsIn(tx: IDBTransaction, read: DraftRead) {
  const store = tx.objectStore(draftStores.drafts);
  /** The change time read for each draft key, so a write never moves it back (another tab's clock may run ahead). */
  const times = new Map<string, number>();
  return {
    /** The drafts `belongs` takes, as the editor shows them, out of one whole read: a copy its discard record hides is left out. */
    all(belongs: (key: string) => boolean, use: (drafts: [string, SavedDraft][]) => void) {
      read(store.getAllKeys(), (keys) => read(store.getAll(), (values: unknown[]) => {
        const rows = new Map(keys.map((key, index) => [String(key), values[index]]));
        use([...rows].filter(([key, value]) => key.startsWith(prefix) && belongs(key) &&
          !discardHides(key, value, rows.get(changeKey(key)))) as [string, SavedDraft][]);
      }));
    },
    /** The draft at `key` as the editor shows it (undefined when none, or its discard record hides it). */
    shown(key: string, use: (draft: SavedDraft | undefined) => void) {
      read(store.get(key), (saved: SavedDraft | undefined) => read(store.get(changeKey(key)), (record: unknown) => {
        times.set(key, changedAt(key, record));
        use(discardHides(key, saved, record) ? undefined : saved);
      }));
    },
    /** Puts the draft (null removes it) with its change record, as changed at `at` or the time read, whichever is later. */
    write(key: string, value: SavedDraft | null, at: number) {
      const read = times.get(key);
      if (read === undefined) throw new Error("A draft is written only after it was read in the same transaction.");
      for (const [name, record] of [[key, value], changeRecord(key, value, Math.max(at, read))] as const)
        if (record) store.put(record, name); else store.delete(name);
    },
  };
}
/**
 * The database for a store without the recovery code (a normal start, or
 * one that could not fetch it), with the recovery's promises about discards
 * (src/drafts-recovery.ts): every change commits with its change record, an
 * older change than the stored one is not written, and a record its discard
 * record hides is not read. The localStorage copy stays stored for the next load. `prune` is set only on a
 * normal start, with no localStorage copy an old discard record could still have to hide.
 */
const guardDiscards = (database: DraftDatabase, prune: boolean): StoreDatabase => {
  /** The latest change time read from any change record. */
  let latest = -Infinity;
  const see = (time: number) => { if (time > latest) latest = time; };
  /** The record, unless its draft's discard record hides it. */
  const kept = (key: string, record: unknown, discard: unknown) => {
    see(changedAt(key, discard));
    return discardHides(key, record, discard) ? undefined : record;
  };
  return {
    async load(from) {
      const recorded = async () => new Map((await database.load(discardPrefix + from.slice(prefix.length)))
        .map(([name, discard]) => [prefix + name.slice(discardPrefix.length), discard]));
      // Read before the drafts and again after them: a discard committed meanwhile is known when the load
      // ends (the store also reads again every key announced while it loads). When the second read fails,
      // the first still holds and the drafts show.
      const before = await recorded(), records = await database.load(from), after = await recorded().catch(() => before);
      for (const [key, record] of after) see(changedAt(key, record));
      if (prune) void pruneDiscards(database, after, new Set(records.map(([key]) => key)));
      return records.filter(([key, record]) => kept(key, kept(key, record, before.get(key)), after.get(key)));
    },
    // The draft with its discard record, as one transaction left them: no save or discard falls between the two.
    get: async (key) => kept(key, ...await database.pair(key, changeKey(key))),
    write: changes => writeNewest(database, changes, see),
    latest: () => latest,
  };
};
/** A discard record older than this, with no draft beside it, is deleted on a normal start (`pruneDiscards`). */
const DISCARD_KEPT_FOR = 30 * 24 * 60 * 60 * 1000;
/**
 * Deletes the discard records in `records` (by draft key) older than `DISCARD_KEPT_FOR` whose draft the
 * database does not hold, so the records do not grow with every file ever removed. Only on a start with no
 * localStorage copy a record could still have to hide (`guardDiscards`'s `prune`). Each record is read again,
 * with its draft, in the deleting transaction: one another tab rewrote meanwhile stays. A failure leaves
 * them for the next start. It assumes no tab still holds an unwritten change older than 30 days.
 */
const pruneDiscards = (database: DraftDatabase, records: Map<string, unknown>, drafts: Set<string>) => {
  const cutoff = Date.now() - DISCARD_KEPT_FOR;
  const old = (key: string, record: unknown) => valid(key, record) !== undefined && changedAt(key, record) < cutoff;
  const keys = [...records].filter(([key, record]) => !drafts.has(key) && old(key, record)).map(([key]) => key);
  if (!keys.length) return Promise.resolve();
  return database.update(keys.flatMap((key) => [key, changeKey(key)]), (read) =>
    keys.flatMap((key, index): [string, null][] => read[2 * index] === undefined && old(key, read[2 * index + 1]) ? [[changeKey(key), null]] : []),
  ).catch(() => {});
};
const SAVE_FAILED = "Draft could not be saved in this browser. Download it before leaving.";
const REMOVE_FAILED = "Browser storage could not be updated. An older draft may reappear after reload.";
export const RECOVERY_INCOMPLETE = "Some drafts could not be recovered.";
/** Pending writes wait at most this long, so a burst of typing is one transaction. */
const FLUSH_DELAY = 200;

/**
 * Where drafts persist once loaded: IndexedDB in the browser (a map in
 * tests), which holds far more than localStorage's 5 MB for everything.
 */
export interface DraftDatabase {
  /** Every record whose key starts with `from`, as [key, record]. */
  load(from: string): Promise<[string, unknown][]>;
  get(key: string): Promise<unknown>;
  /** The records at `key` and `other`, read in one transaction: a draft with its discard record. */
  pair(key: string, other: string): Promise<[unknown, unknown]>;
  /** Puts (a record) and deletes (null) in one transaction; resolves once it commits. */
  write(changes: [string, SavedDraft | SaveStamp | null][]): Promise<void>;
  /**
   * Reads the records at `keys` and writes the changes `decide` returns for them in one transaction,
   * so nothing another tab commits falls between the reading and the writing. `decide` runs while
   * the transaction holds them; it returns nothing to write nothing. Resolves once it commits.
   */
  update(keys: string[], decide: (records: unknown[]) => [string, SavedDraft | SaveStamp | null][] | void, kind?: "draft"): Promise<void>;
  /** Only on final page exit, after queuing a copy of every outstanding draft. */
  cancelChecks?(): void;
}
/**
 * What a store writes through once loaded: the recovery, or its stand-in. `write` writes the newest
 * changes (`writeNewest`) and resolves to the keys another tab changed later; `save`
 * is told each change as it is queued.
 */
interface StoreDatabase extends Pick<DraftDatabase, "load" | "get"> {
  write(changes: DraftChange[]): Promise<string[]>;
  save?(key: string, value: SavedDraft | null, at: number): void;
  /** The latest change time read from the database (any draft, any tab): this tab's next change is no older. */
  latest(): number;
}

/**
 * Credentials never enter storage. Scope private drafts by signed-in account and repository ID.
 *
 * Reads are synchronous. With a DraftDatabase, `load(account)` (awaited at
 * boot, before anything reads drafts) moves localStorage drafts into it and
 * fills memory with the account's drafts; from then on memory is the truth
 * and writes go through to the database shortly after (`flush`). Without
 * one, or when it cannot open, drafts live in localStorage as before.
 */
export class DraftStore {
  private memory = new Map<string, SavedDraft>();
  /** Legacy localStorage drafts and damaged records: loaded only when `load` finds one (src/drafts-recovery.ts). */
  private recovery?: DraftRecovery;
  private deleted = new Set<string>();
  /** The database in use: the recovery, or its stand-in. */
  private db?: StoreDatabase;
  /** Key prefix of the loaded account's drafts. */
  private from = "";
  private pending = new Map<string, DraftChange>();
  private timer?: ReturnType<typeof setTimeout>;
  private writing: Promise<void> = Promise.resolve();
  private failures = new Map<string, string>();
  private holds = new Map<DraftChange, () => void>();
  private copies = new Map<string, string>();
  /** Live files supply the matching shared state only when a batch is written. */
  readonly liveCopies = new Map<string, () => unknown>();
  private latestWrite = new Map<string, DraftChange>();
  private outcome(key: string, message?: string) {
    if (message) this.failures.set(key, message);
    else this.failures.delete(key);
    this.error = this.failures.values().next().value ?? null;
    return !message;
  }
  private agentKeys = new Set<string>();
  private publishing?: Map<string, SavedDraft | null>;
  /** While `load` runs: keys other tabs announced meanwhile, read again once it ends. */
  private announced?: Set<string>;
  /** Keys a write of this tab holds now, with how many writes hold each. */
  private inFlight = new Map<string, number>();
  /** The stored version and any earlier writes a closing page may still be waiting for. */
  private parents = new Map<string, (SavedDraft | null)[]>();
  readonly alternatives = new Map<string, Alternative[]>();
  reviewCopies?: typeof import("./leaving-drafts").reviewCopies;
  /** Keys to read again once no write of this tab holds them: the write decides first what is newest. */
  private deferred = new Set<string>();
  private writes = new Set<Promise<void>>();
  /** Per key, how often this tab changed it: an agent's read-back loses to any change made during its read. */
  private changes = new Map<string, number>();
  /** The time of this tab's latest change: a clock that never runs back, so a change never counts as older than this tab's last one. */
  private clock = -Infinity;
  error: string | null = null;
  /** Not every stored draft could be read, or an old copy could not be removed (src/drafts-recovery.ts); nothing failed to save. */
  notice: string | null = null;
  /** A write-through failed after its save returned (the message is `error`). */
  onError?: (message: string) => void;
  /** `notice` changed after a write's cleanup (src/drafts-recovery.ts): src/components/source-editor.ts shows it again. */
  onNotice?: () => void;
  /**
   * A record was saved or removed through this store (by any writer in this
   * tab): src/components/source-editor.ts takes a host's write for an open
   * file's very text as the draft store's own.
   */
  onWrite?: (scope: DraftScope, path: string) => void;
  /** Keys this tab committed, for other tabs to read again (a BroadcastChannel). */
  announce?: (keys: string[]) => void;
  /**
   * GitHub's text of `path` at the branch's current commit, when this tab
   * holds it: a draft saved with exactly that text is no change, whatever
   * blob it began from, and is dropped.
   */
  baseline?: (scope: DraftScope, path: string) => string | undefined;
  constructor(
    private storage: Pick<
      Storage,
      "getItem" | "setItem" | "removeItem" | "key" | "length"
    >,
    private database?: DraftDatabase,
  ) {}
  /** The draft keys in localStorage; nothing when it cannot be listed. */
  private legacyKeys() {
    const keys: string[] = [];
    try {
      for (let i = 0; i < this.storage.length; i++) {
        const key = this.storage.key(i);
        if (key?.startsWith(prefix)) keys.push(key);
      }
    } catch { this.notice = RECOVERY_INCOMPLETE; }
    return keys;
  }
  /**
   * Moves every localStorage draft (all accounts) into the database, then
   * loads `account`'s drafts into memory. localStorage keys go only after
   * the database committed them. Stays on localStorage when it fails.
   * `loadRecovery` fetches src/drafts-recovery.ts, which does the move: it
   * is called only when localStorage holds a draft or cannot be listed. A
   * record that cannot be read stays stored and sets `notice`.
   */
  async load(account: string, loadRecovery: () => Promise<typeof import("./drafts-recovery")>) {
    const database = this.database;
    const announced = this.announced = new Set<string>();
    try {
      // A normal start has no draft in localStorage, so it never fetches the recovery code.
      const normal = !this.legacyKeys().length && !this.notice;
      if (!normal) {
        try {
          this.recovery ??= (await loadRecovery()).recoverDrafts(this, this.storage, database, valid, prefix, discardChange);
        } catch { this.notice = RECOVERY_INCOMPLETE; }
      }
      if (!database) return;
      const from = prefix + JSON.stringify([account.toLowerCase()]).slice(0, -1) + ",";
      // The recovery reads and writes the database for the store: every change commits with its change
      // record, and a copy its discard record hides is never read. A start
      // without the recovery code keeps the same promises through its stand-in.
      const db = this.recovery ?? guardDiscards(database, normal);
      for (const [key, value] of await db.load(from)) {
        const draft = valid(key, value);
        if (draft && !this.memory.has(key) && !this.deleted.has(key)) this.memory.set(key, draft);
      }
      this.from = from;
      this.db = db;
      try {
        const left = await database.load(leavingPrefix + from);
        if (left.length) {
          await (await import("./leaving-drafts")).recoverLeaving(this, database, left, valid, announced);
        }
      } catch { this.notice = RECOVERY_INCOMPLETE; }
      for (const key of this.deleted) this.queue(key, null);
      this.deleted.clear();
    } catch {}
    finally {
      if (this.announced === announced) this.announced = undefined;
    }
    // What another tab committed after the load read it.
    if (announced.size) await this.refresh([...announced]);
  }
  private read(key: string): SavedDraft | undefined {
    const kept = this.memory.get(key);
    // This tab's own change (a removal too) is the newest there is.
    if (this.changes.has(key)) return kept;
    if (this.recovery) return this.recovery.read(key, kept);
    if (this.db) return kept;
    try {
      const raw = this.storage.getItem(key);
      const value = valid(key, JSON.parse(raw ?? "null"));
      if (raw === null || value) return value;
    } catch {}
    this.notice = RECOVERY_INCOMPLETE;
  }
  get(scope: DraftScope, path: string) {
    return this.read(draftKey(scope, path));
  }
  list(scope: DraftScope) {
    // Before the database is in use, drafts are in localStorage.
    const keys = new Set([...this.memory.keys(), ...this.recovery?.keys() ?? (this.db ? [] : this.legacyKeys())]);
    return [...keys]
      .map((key) => this.read(key))
      .filter(
        (value): value is SavedDraft =>
          !!value &&
          value.account.toLowerCase() === scope.account.toLowerCase() &&
          value.repoId === scope.repoId &&
          value.branch === scope.branch,
      )
      .sort((a, b) => a.path.localeCompare(b.path));
  }
  save(value: SavedDraft) {
    const saved = this.put(value);
    this.onWrite?.(value, value.path);
    return saved;
  }
  private put(value: SavedDraft) {
    const key = draftKey(value, value.path);
    this.changed(key);
    const committed = this.publishing?.get(key);
    if (committed && Object.keys({ ...committed, ...value }).every(field => field === "updatedAt" ||
      JSON.stringify(committed[field as keyof SavedDraft]) === JSON.stringify(value[field as keyof SavedDraft]))) return this.publishRecord(key);
    if (!value.deleted && ((value.baseSha !== null && value.content === value.original && !replacedBytes(value)) ||
        (!value.opaque && !value.upload && this.baseline?.(value, value.path) === value.content)))
      return this.drop(value, value.path);
    this.deleted.delete(key);
    this.remember(key);
    this.memory.set(key, value);
    if (this.db) {
      this.queue(key, { ...value });
      return !this.failures.size;
    }
    try {
      this.storage.setItem(key, JSON.stringify(value));
      return this.outcome(key);
    } catch {
      return this.outcome(key, SAVE_FAILED);
    }
  }
  remove(scope: DraftScope, path: string) {
    const removed = this.drop(scope, path);
    this.onWrite?.(scope, path);
    return removed;
  }
  private drop(scope: DraftScope, path: string) {
    const key = draftKey(scope, path);
    this.changed(key);
    if (this.publishing?.get(key) === null) return this.publishRecord(key);
    this.remember(key);
    this.memory.delete(key);
    if (this.db) {
      this.queue(key, null);
      return true;
    }
    this.deleted.add(key);
    try {
      this.storage.removeItem(key);
      return this.outcome(key);
    } catch {
      return this.outcome(key, REMOVE_FAILED);
    }
  }
  private remember(key: string) {
    if (this.db && !this.parents.has(key)) this.parents.set(key, [this.memory.get(key) ?? null]);
  }
  private unhold(change: DraftChange) {
    this.holds.get(change)?.();
    this.holds.delete(change);
  }
  private queue(key: string, value: SavedDraft | null) {
    // When the change was made: an older change than the stored one is not written. The system clock may step
    // back (a time sync, a resumed machine); this tab's next change still counts as no older than its last,
    // or than any change it has read, in this tab or another, before or after a reload. The floor never
    // resets: after a clock that ran ahead, changes keep that stamp until real time passes it.
    const at = this.clock = Math.max(Date.now(), this.clock, this.db?.latest() ?? -Infinity);
    this.db?.save?.(key, value, at);
    const change: DraftChange = [key, value, at];
    const old = this.pending.get(key);
    if (value?.upload && value.sourceSha) this.holds.set(change, reserveUpload(uploadKey(value, value.sourceSha)));
    if (old) this.unhold(old);
    this.pending.set(key, change);
    this.latestWrite.set(key, change);
    if (this.agentKeys.has(key)) { void this.flush(); return; }
    this.timer ??= setTimeout(() => void this.flush(), FLUSH_DELAY);
  }
  /** pagehide gets no answers. Commit a private copy immediately, including any
   * checked write still waiting. Only a reader that can compare may change the draft. */
  private leave() {
    if (!this.latestWrite.size) return this.writing;
    const tab = crypto.randomUUID();
    const records = [...this.latestWrite.values()].map(([key, value, savedAt]): [string, LeavingDraft] =>
      [leavingPrefix + key + tab, { key, value, savedAt, parents: this.parents.get(key) ?? [], live: this.liveCopies.get(key)?.() }]);
    for (const [name, record] of records) this.copies.set(name, record.key);
    return this.database!.write(records).catch(async () => {
      // If the page survives and the batch did not fit, smaller files may still fit.
      for (const record of records) if (this.copies.has(record[0])) try { await this.database!.write([record]); }
      catch {
        this.outcome(record[1].key, SAVE_FAILED);
        this.onError?.(SAVE_FAILED);
      }
    });
  }
  flush(leaving = false): Promise<void> {
    clearTimeout(this.timer);
    this.timer = undefined;
    const db = this.db;
    if (!db) return this.writing;
    if (leaving) return this.leave();
    const batch = [...this.pending.values()];
    this.pending.clear();
    if (!batch.length) return this.writing;
    for (const change of batch) {
      const [key, value] = change;
      const snapshot = this.liveCopies.get(key);
      if (snapshot) change[3] = snapshot();
      this.inFlight.set(key, (this.inFlight.get(key) ?? 0) + 1);
      this.parents.get(key)?.push(value);
    }
    const settled = this.settle(db, batch, db.write(batch));
    this.writes.add(settled);
    void settled.finally(() => this.writes.delete(settled));
    return this.writing = settled;
  }
  private async settle(db: StoreDatabase, batch: DraftChange[], written: Promise<string[]>) {
    const failed: DraftChange[] = [], stale: string[] = [];
    try {
      stale.push(...await written);
    } catch {
      // A transaction is all or nothing: one at a time, the rest may still fit.
      if (batch.length === 1) failed.push(batch[0]);
      else for (const change of batch) await db.write([change]).then((keys) => stale.push(...keys), () => failed.push(change));
    }
    const done = batch.filter((change) => !failed.includes(change) && !stale.includes(change[0])).map(([key]) => key);
    if (done.length) this.announce?.(done);
    const again = new Set(stale);
    for (const [key] of batch) {
      const holding = (this.inFlight.get(key) ?? 1) - 1;
      if (holding) { this.inFlight.set(key, holding); continue; }
      this.inFlight.delete(key);
      if (this.deferred.delete(key)) again.add(key);
    }
    // Another tab changed these after this tab did (stale: its change is the newest), or announced them
    // while this write held them: this tab shows what the database holds now.
    if (again.size) void this.reread([...again]);
    for (const change of batch) {
      const [key, value] = change;
      const latest = this.latestWrite.get(key);
      if (!failed.includes(change) || latest !== change) this.unhold(change);
      if (!latest) continue;
      if (failed.includes(change)) {
        const parents = this.parents.get(key);
        if (parents && parents.lastIndexOf(value) > 0) parents.splice(parents.lastIndexOf(value), 1);
        this.outcome(key, value ? SAVE_FAILED : REMOVE_FAILED);
        if (latest === change) {
          this.pending.set(key, change);
        }
      } else if (latest === change) {
        this.latestWrite.delete(key);
        this.parents.delete(key);
        this.outcome(key);
      }
    }
    if (failed.length && this.error) this.onError?.(this.error);
    // A cached page can return. Only retire copies after this tab committed the latest change.
    const retired = [...this.copies].filter(([, key]) => done.includes(key) && !this.latestWrite.has(key));
    if (retired.length) {
      for (const [name] of retired) this.copies.delete(name);
      try { await this.database!.write(retired.map(([name]) => [name, null])); }
      catch { this.notice = RECOVERY_INCOMPLETE; this.onNotice?.(); }
    }
  }
  /** A publish reply must compare with the stored revision in the same transaction. */
  waiting(key: string) { return this.latestWrite.has(key); }
  /** A missing change record differs from a record written by an editor without live snapshots. */
  async liveSnapshot(key: string) {
    const record = await this.publishedDatabase?.get(changeKey(key));
    return record ? { live: (record as SaveStamp).live } : undefined;
  }
  get publishedDatabase() { return this.db && this.database; }
  /** Agent-only boundary: manual writes queued meanwhile immediately enter IndexedDB. */
  async fenceAgent(scope: DraftScope, paths: string[]) {
    if (!this.db) throw new Error("Agent edits are paused: this browser could not save the change in IndexedDB.");
    const keys = paths.map(path => draftKey(scope, path));
    for (const key of keys) this.agentKeys.add(key);
    const release = () => { for (const key of keys) this.agentKeys.delete(key); };
    try {
      await this.flush();
      await Promise.all([...this.writes]);
      if (this.failures.size || keys.some(key => this.pending.has(key))) throw new Error(this.error ?? SAVE_FAILED);
      return release;
    } catch (error) { release(); throw error; }
  }
  /** Apply the same clean-draft pruning as save, while the agent's records are still staged. */
  stageAgent(changes: Map<string, SavedDraft | undefined>) {
    for (const [path, value] of changes) if (value && !value.deleted &&
      ((value.baseSha !== null && value.content === value.original && !replacedBytes(value)) ||
      (!value.opaque && !value.upload && this.baseline?.(value, value.path) === value.content))) changes.set(path, undefined);
  }
  /** The records transaction already saved these exact drafts. Publish without rewriting them. */
  publishAgent<T>(scope: DraftScope, changes: Map<string, SavedDraft | undefined>, apply: () => T): T {
    if (this.publishing) throw new Error("An agent edit is already publishing.");
    this.publishing = new Map([...changes].map(([path, record]) => [draftKey(scope, path), record ?? null]));
    try {
      const result = apply();
      // The guarded commit wrote the draft before its characters entered the shared copy. Attach
      // their ids only if the same draft is still there. Never rewrite the agent's text or receipt.
      for (const [key, record] of this.publishing) {
        const live = this.liveCopies.get(key)?.();
        if (!live) continue;
        void this.database?.update([key, changeKey(key)], ([row, stamp]) => {
          if (!record) {
            // Restoring the original text leaves only the discard record.
            const discarded = valid(key, stamp);
            if (!row && discarded) return [[changeKey(key), { ...discarded, live }]];
            return;
          }
          const saved = valid(key, row);
          if (saved && isSaveStamp(stamp) && saved.updatedAt === record.updatedAt &&
              saved.content === record.content && saved.baseSha === record.baseSha)
            return [[changeKey(key), { ...stamp, live }]];
        }).catch(() => { /* The separate live copy is still kept. */ });
      }
      return result;
    } finally { this.publishing = undefined; }
  }
  private publishRecord(key: string) {
    const record = this.publishing!.get(key);
    if (record) this.memory.set(key, record);
    else this.memory.delete(key);
    return true;
  }
  private changed(key: string) { this.changes.set(key, (this.changes.get(key) ?? 0) + 1); }
  /**
   * An agent commit the editor did not publish: reads its keys back from the database. A write made
   * here during a read (even one already flushed under the agent fence) wins over that read.
   */
  settleAgent(keys: string[]) { return this.reread(keys); }
  /** Announce only after the committed records have reached the model. */
  announceAgent(scope: DraftScope, paths: string[]) {
    this.announce?.(paths.map(path => draftKey(scope, path)));
  }
  /**
   * Another tab committed `keys`: reads them again from the database (once loaded, when it is loading).
   * This updates the saved drafts only. An open editor is not told: a file open in two tabs already shares
   * one text through its live room (`src/live-text.ts`, ADR 0003), and a file opened later reads the
   * refreshed draft. A change another tab makes outside the live room to a file open here (while the relay
   * is unreachable, or a host operation) is not shown in this tab's editor until it reopens the file.
   */
  async refresh(keys: string[]) {
    if (this.announced) for (const key of keys) this.announced.add(key);
    else await this.reread(keys);
  }
  /**
   * Reads `keys` again from the database into memory. A key this tab changed during the read (pending,
   * or already written: the newest change wins there) keeps this tab's own state, as does a read that
   * fails or a store that signed out meanwhile.
   */
  private async reread(keys: string[]) {
    const db = this.db;
    if (!db || !this.from) return;
    for (const key of keys) {
      if (!key.startsWith(this.from) || this.pending.has(key)) continue;
      // A write of this tab holds it: read once that write has settled (a failed one keeps this tab's change).
      if (this.inFlight.has(key)) { this.deferred.add(key); continue; }
      const seen = this.changes.get(key) ?? 0;
      let value: SavedDraft | undefined;
      try { value = valid(key, await db.get(key)); } catch { continue; }
      if (this.inFlight.has(key)) this.deferred.add(key);
      if (this.pending.has(key) || this.inFlight.has(key) || (this.changes.get(key) ?? 0) !== seen || !key.startsWith(this.from || "\0")) continue;
      if (value) this.memory.set(key, value);
      else this.memory.delete(key);
    }
  }
  /** Release private in-memory source on logout; persisted drafts stay scoped to their owner. */
  release() {
    void this.flush();
    this.memory.clear();
    this.alternatives.clear();
    this.reviewCopies = undefined;
    this.recovery?.release();
    this.recovery = undefined;
    this.deleted.clear();
    this.changes.clear();
    this.deferred.clear();
    this.from = "";
    this.error = null;
    this.notice = null;
    this.failures.clear();
  }
}

export const draftDatabaseName = "native-site-editor-drafts";
export const draftDatabaseVersion = 2;
export const draftStores = { drafts: "drafts", receipts: "receipts", workspaces: "workspaces", conversations: "conversations" } as const;

/** Shared connection lifecycle; a blocked upgrade fails rather than waiting forever. */
export function openDraftDatabase(name = draftDatabaseName, factory: IDBFactory | undefined = globalThis.indexedDB) {
  let db: IDBDatabase | undefined;
  let opening: Promise<IDBDatabase> | undefined;
  const open = () => opening ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (!factory) throw new Error("Browser draft storage is unavailable.");
    const request = factory.open(name, draftDatabaseVersion);
    let failed = false;
    const fail = (error: Error) => { failed = true; reject(error); };
    request.onupgradeneeded = () => {
      for (const store of Object.values(draftStores))
        if (!request.result.objectStoreNames.contains(store)) request.result.createObjectStore(store);
    };
    request.onblocked = () => fail(new Error("Browser draft storage is blocked."));
    request.onerror = () => fail(request.error ?? new Error("Browser draft storage is unavailable."));
    request.onsuccess = () => {
      const opened = request.result;
      if (failed) { opened.close(); return; }
      db = opened;
      // Another tab upgrading: close, and open again on the next use.
      opened.onversionchange = () => { opened.close(); db = opening = undefined; };
      resolve(opened);
    };
  }).catch((error: unknown) => { opening = undefined; throw error; });
  return { open, get current() { return db; } };
}

/** The manual editor retains its existing per-file recovery through DraftStore. */
export function indexedDbDrafts(name = draftDatabaseName, factory: IDBFactory | undefined = globalThis.indexedDB): DraftDatabase {
  const connection = openDraftDatabase(name, factory);
  const checks = new Set<IDBTransaction>();
  const request = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Browser draft storage failed."));
  });
  const put = (store: IDBObjectStore, changes: [string, SavedDraft | SaveStamp | null][]) => {
    for (const [key, value] of changes) value ? store.put(value, key) : store.delete(key);
  };
  const committed = (tx: IDBTransaction) => new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("Browser draft storage failed."));
  });
  const write = (into: IDBDatabase, changes: [string, SavedDraft | SaveStamp | null][]) => {
    const tx = into.transaction("drafts", "readwrite");
    put(tx.objectStore("drafts"), changes);
    const done = committed(tx);
    tx.commit?.();
    return done;
  };
  return {
    async load(from) {
      const store = (await connection.open()).transaction("drafts", "readonly").objectStore("drafts");
      const range = IDBKeyRange.bound(from, from + "￿");
      const [keys, values] = await Promise.all([request(store.getAllKeys(range)), request(store.getAll(range))]);
      return keys.map((key, i) => [String(key), values[i]]);
    },
    async get(key) {
      return request((await connection.open()).transaction("drafts", "readonly").objectStore("drafts").get(key));
    },
    async pair(key, other) {
      const store = (await connection.open()).transaction("drafts", "readonly").objectStore("drafts");
      return Promise.all([request(store.get(key)), request(store.get(other))]);
    },
    // Synchronous when open, so the transaction is queued before this returns.
    write(changes) {
      if (connection.current)
        try { return write(connection.current, changes); } catch (error) { return Promise.reject(error); }
      return connection.open().then((into) => write(into, changes));
    },
    cancelChecks() {
      // The page can no longer receive the reads. Release the store for the closing copy.
      for (const tx of checks) try { tx.abort(); } catch { /* Already finished. */ }
      checks.clear();
    },
    // Synchronous when open, as `write`: the transaction is queued before this returns.
    update(keys, decide, kind) {
      const run = async (into: IDBDatabase) => {
        const tx = into.transaction("drafts", "readwrite");
        const store = tx.objectStore("drafts"), done = committed(tx);
        if (kind === "draft") checks.add(tx);
        // Still active when the reads resolve: the decision and its writes join the same transaction.
        try {
          put(store, decide(await Promise.all(keys.map((key) => request(store.get(key))))) ?? []);
          // A reload can drop both an unfinished check and the closing copy queued behind it.
          tx.commit?.();
        } catch (error) {
          try { tx.abort(); } catch { /* Already aborted. */ }
          await done.catch(() => undefined); // Report the original error instead of the resulting abort.
          throw error;
        } finally { checks.delete(tx); }
        await done;
      };
      return connection.current ? run(connection.current) : connection.open().then(run);
    },
  };
}

/** A DraftDatabase in memory, for tests. */
export function memoryDrafts(): DraftDatabase & { map: Map<string, SavedDraft> } {
  /** Drafts and their change records (a save's is a SaveStamp, typed as a draft here for the tests' reads). */
  const map = new Map<string, SavedDraft>();
  const apply = (changes: [string, SavedDraft | SaveStamp | null][]) => {
    for (const [key, value] of changes) value ? map.set(key, structuredClone(value) as SavedDraft) : map.delete(key);
  };
  return {
    map,
    async load(from) { return [...map].filter(([key]) => key.startsWith(from)).map(([key, value]) => [key, structuredClone(value)]); },
    async get(key) { return structuredClone(map.get(key)); },
    async pair(key, other) { return [structuredClone(map.get(key)), structuredClone(map.get(other))]; },
    async write(changes) { apply(changes); },
    async update(keys, decide) { apply(decide(keys.map((key) => structuredClone(map.get(key)))) ?? []); },
  };
}

let instance: DraftStore | undefined;
export function draftStore() {
  if (!instance) {
    // Access to localStorage itself can fail when browser storage is disabled.
    let storage: Storage;
    try {
      storage = localStorage;
    } catch {
      storage = new Proxy({} as Storage, {
        get() {
          throw new Error("Storage unavailable");
        },
      });
    }
    let database: DraftDatabase | undefined;
    try {
      if (typeof indexedDB !== "undefined") database = indexedDbDrafts();
    } catch {}
    const store = (instance = new DraftStore(storage, database));
    // Pending writes go before the page may be gone. Only pagehide surely leaves, and that page gets no
    // answers, so it commits a recovery copy; a hidden page still gets them. beforeunload writes nothing: the editor
    // often cancels it (unsaved edits), and a checked write started there would hold the store until the
    // page is gone, so pagehide's write behind it would be dropped too.
    window.addEventListener("pagehide", event => {
      void store.flush(true);
      if (!event.persisted) database?.cancelChecks?.();
    });
    window.addEventListener("pageshow", event => { if (event.persisted) void store.flush(); });
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") void store.flush();
    });
    // Another tab's committed drafts are read again here.
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel("native-site-editor-drafts");
      channel.onmessage = (event) => void store.refresh(event.data as string[]);
      store.announce = (keys) => channel.postMessage(keys);
    }
  }
  return instance;
}
