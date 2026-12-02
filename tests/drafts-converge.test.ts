// Saved drafts with two tabs open, played at random (sweep 2026-12-01 item 1; TOOLS-508). Two tabs share one
// browser: one draft database and one localStorage. They save and discard drafts, write them through (on the
// store's timer or when the page hides), hear each other's announcements, reload, and lose their storage for a
// while, in an order a seed picks. Some runs start with drafts left in localStorage from before the database
// (one readable, one damaged in a way the recovery mends, one it cannot read), some with localStorage switched
// off. A database request takes effect when it is made, as an IndexedDB transaction does, and its answer reaches
// its tab later, in the order that tab made them. When the run ends, storage works again and every write and
// announcement is delivered: then every open tab, and the database itself, must show for each file the newest
// change made in any tab (Lex's pick: the newest change wins and the other tab updates). A newer draft lost, or a
// discarded draft back, fails the run. This checks the saved drafts each tab holds; an open editor follows other
// tabs through its live room (src/live-text.ts), which tests/live-text-converge.test.ts covers.
//
// `DRAFT_SEED=<seed> npx tsx --test tests/drafts-converge.test.ts` plays only that one, its steps in the message;
// `DRAFT_SEEDS` and `DRAFT_STEPS` play more or longer runs.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { mock, test } from "node:test";
import { DraftStore, draftKey, type DraftDatabase, type DraftScope, type SavedDraft } from "../src/drafts.ts";

const scope: DraftScope = { account: "lex", repoId: 1, repo: "lex/site", branch: "main" };
const paths = ["a.md", "b.md", "c.md"] as const;
const START = 1_000_000;
const loadRecovery = () => import("../src/drafts-recovery.ts");

/** A small fast generator (mulberry32): the same seed, the same run. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(items: readonly T[]) => items[Math.floor(next() * items.length)]! };
}

const draft = (path: string, content: string, updatedAt: number, fields: Partial<SavedDraft> = {}): SavedDraft =>
  ({ version: 1, ...scope, path, baseSha: null, original: "", content, updatedAt, ...fields });

/** One page: its draft store and what is still on its way to it. */
interface Page {
  name: string;
  store: DraftStore;
  /** Answers of database requests this page made, in the order it made them. */
  answers: (() => void)[];
  /** Keys the other page announced, in the order it sent them. */
  heard: string[][];
  /** Its storage refuses every write (a full disk, a quota). */
  failing: boolean;
  loading?: Promise<void>;
}

/** The browser's localStorage, shared by both pages; switched off, every access throws. */
function localStore(on: boolean) {
  const map = new Map<string, string>();
  const off = () => { throw new Error("Storage unavailable"); };
  return {
    map,
    getItem: (key: string) => on ? map.get(key) ?? null : off(),
    setItem: (key: string, value: string) => { if (!on) off(); map.set(key, value); },
    removeItem: (key: string) => { if (!on) off(); map.delete(key); },
    key: (index: number) => on ? [...map.keys()][index] ?? null : off(),
    get length() { return on ? map.size : off(); },
  };
}

/**
 * One page's connection to the shared database. A request takes effect when it is made (an IndexedDB
 * transaction runs in the order transactions were created); its answer waits in the page's queue. A page
 * whose storage fails has its writes refused: an update still reads and decides, then commits nothing.
 */
function connection(records: Map<string, unknown>, page: () => Page): DraftDatabase {
  const copy = <T>(value: T): T => value === undefined ? value : structuredClone(value);
  const later = <T>(work: () => T) => new Promise<T>((resolve, reject) => {
    let answer: () => void;
    try { const value = work(); answer = () => resolve(value); }
    catch (error) { answer = () => reject(error); }
    page().answers.push(answer);
  });
  const apply = (changes: [string, unknown][]) => {
    if (page().failing) throw new Error("QuotaExceededError");
    for (const [key, value] of changes) value ? records.set(key, copy(value)) : records.delete(key);
  };
  return {
    load: (from) => later(() => [...records].filter(([key]) => key.startsWith(from)).map(([key, value]) => [key, copy(value)] as [string, unknown])),
    get: (key) => later(() => copy(records.get(key))),
    pair: (key, other) => later(() => [copy(records.get(key)), copy(records.get(other))] as [unknown, unknown]),
    write: (changes) => later(() => apply(changes)),
    update: (keys, decide) => later(() => apply(decide(keys.map((key) => copy(records.get(key)))) ?? [])),
  };
}

/** Lets every promise whose answer was delivered run on. */
const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

async function play(seed: number, steps: number) {
  const rng = random(seed);
  const log: string[] = [];
  const storageOn = rng.next() < 0.75;
  const storage = localStore(storageOn);
  const records = new Map<string, unknown>();
  /** The newest change made to each file: its time and its text, or null for a discard. */
  const newest = new Map<string, { at: number; content: string | null }>();
  if (storageOn && rng.next() < 0.5) {
    // Left from before the database: a readable copy, a copy the recovery mends (its SHA in capitals), and one it cannot read.
    storage.setItem(draftKey(scope, "a.md"), JSON.stringify(draft("a.md", "legacy a", START - 500)));
    newest.set("a.md", { at: START - 500, content: "legacy a" });
    if (rng.next() < 0.5) {
      storage.setItem(draftKey(scope, "b.md"), JSON.stringify(draft("b.md", "mended b", START - 400, { baseSha: "A".repeat(40), original: "old b", mode: "100755" })));
      newest.set("b.md", { at: START - 400, content: "mended b" });
    }
    storage.setItem(draftKey(scope, "unreadable.md"), "{");
    log.push(`localStorage holds old drafts (${[...newest.keys()].join(", ")})`);
  } else log.push(storageOn ? "localStorage empty" : "localStorage off");

  const open: Page[] = [];
  /** Pages reloaded away: their writes already started still answer them and announce. */
  const gone: Page[] = [];
  const startPage = (name: string) => {
    // The connection asks for its page only once the store uses it, after the page below exists.
    const store = new DraftStore(storage, connection(records, () => page));
    const page: Page = { name, store, answers: [], heard: [], failing: false };
    page.store.announce = (keys) => { for (const other of open) if (other !== page) other.heard.push(keys); };
    page.loading = page.store.load(scope.account, loadRecovery).finally(() => { page.loading = undefined; });
    return page;
  };
  open.push(startPage("A"), startPage("B"));
  /** A page every change of a person can be made in: loaded, as the editor waits for its load. */
  const ready = () => open.filter((page) => !page.loading);
  let made = 0;

  const deliver = (page: Page) => { page.answers.shift()!(); };
  const actions: [number, () => boolean][] = [
    [6, () => {
      const page = rng.pick(ready()), path = rng.pick(paths);
      if (!page) return false;
      const content = `${page.name}${++made} ${path}`;
      page.store.save(draft(path, content, Date.now()));
      newest.set(path, { at: Date.now(), content });
      log.push(`${page.name} saves ${path} "${content}"`);
      return true;
    }],
    [3, () => {
      const page = rng.pick(ready()), path = rng.pick(paths);
      if (!page) return false;
      page.store.remove(scope, path);
      newest.set(path, { at: Date.now(), content: null });
      log.push(`${page.name} discards ${path}`);
      return true;
    }],
    [2, () => {
      const page = rng.pick(open);
      void page.store.flush();
      log.push(`${page.name} hides its page (writes now)`);
      return true;
    }],
    [3, () => {
      const ms = 1 + rng.int(300);
      mock.timers.tick(ms);
      log.push(`${ms} ms pass`);
      return true;
    }],
    [10, () => {
      const waiting = [...open, ...gone].filter((page) => page.answers.length);
      if (!waiting.length) return false;
      const page = rng.pick(waiting);
      deliver(page);
      log.push(`${page.name} hears back from the database`);
      return true;
    }],
    [5, () => {
      const page = rng.pick(open.filter((page) => page.heard.length));
      if (!page) return false;
      void page.store.refresh(page.heard.shift()!);
      log.push(`${page.name} hears an announcement`);
      return true;
    }],
    [1, () => {
      // A page closed while its storage refuses a write loses that change in a browser too (it showed
      // the error): only a page with nothing on its way reloads. The writes its reload starts still
      // answer it after the new page loads.
      const page = rng.pick(ready().filter((page) => !page.failing && !page.answers.length));
      if (!page) return false;
      void page.store.flush();
      const index = open.indexOf(page), name = page.name;
      // The old page keeps its queue: its answers on their way (and any request it still makes) are its own.
      // What it announces reaches every open page, the reloaded one too, as a BroadcastChannel would.
      page.name = `${name} (before reload)`;
      gone.push(page);
      page.store.announce = (keys) => { for (const other of open) other.heard.push(keys); };
      open[index] = startPage(name);
      log.push(`${name} reloads`);
      return true;
    }],
    [1, () => {
      const page = rng.pick(open.filter((page) => !page.loading));
      if (!page) return false;
      page.failing = !page.failing;
      log.push(`${page.name}'s storage ${page.failing ? "starts failing" : "works again"}`);
      return true;
    }],
  ];
  const total = actions.reduce((sum, [weight]) => sum + weight, 0);
  for (let step = 0; step < steps; step++) {
    // One millisecond per step: no two changes share a time.
    mock.timers.tick(1);
    let pick = rng.next() * total;
    const [, act] = actions.find(([weight]) => (pick -= weight) < 0)!;
    act();
    await settle();
  }

  // Heal: storage works again; the pages write what they hold, and everything on its way arrives.
  log.push("storage works again; everything arrives");
  for (const page of open) page.failing = false;
  for (let round = 0; round < 200; round++) {
    for (const page of open) void page.store.flush();
    mock.timers.tick(300);
    await settle();
    let busy = false;
    for (const page of [...open, ...gone]) {
      while (page.answers.length) { busy = true; deliver(page); await settle(); }
    }
    for (const page of open) {
      while (page.heard.length) { busy = true; void page.store.refresh(page.heard.shift()!); await settle(); }
    }
    if (!busy && open.every((page) => !page.loading)) break;
  }

  const expected = Object.fromEntries(paths.flatMap((path) => {
    const change = newest.get(path);
    return change?.content ? [[path, change.content]] : [];
  }));
  const shown = (page: Page) => Object.fromEntries(page.store.list(scope).filter((saved) => paths.includes(saved.path as typeof paths[number]))
    .map((saved) => [saved.path, saved.content]));
  const where = `seed ${seed}:\n  ${log.join("\n  ")}`;
  for (const page of open) assert.deepEqual(shown(page), expected, `page ${page.name} shows another draft than the newest change, ${where}`);
  // The database too: a reload reads the newest change. A record its discard record hides is no draft.
  const reloaded = new DraftStore(localStore(false), connection(records, () => checker));
  const checker: Page = { name: "check", store: reloaded, answers: [], heard: [], failing: false };
  const loaded = reloaded.load(scope.account, loadRecovery);
  while (true) {
    await settle();
    if (!checker.answers.length) break;
    while (checker.answers.length) deliver(checker);
  }
  await loaded;
  assert.deepEqual(shown(checker), expected, `the database holds another draft than the newest change, ${where}`);
}

const seeds = process.env.DRAFT_SEED ? [Number(process.env.DRAFT_SEED)]
  : Array.from({ length: Number(process.env.DRAFT_SEEDS ?? 150) }, (_, index) => index + 1);
const steps = Number(process.env.DRAFT_STEPS ?? 120);

test("two tabs end with the newest change of every saved draft, whatever the order", async () => {
  mock.timers.enable({ apis: ["setTimeout", "Date"], now: START });
  try {
    for (const seed of seeds) {
      mock.timers.reset();
      mock.timers.enable({ apis: ["setTimeout", "Date"], now: START });
      await play(seed, steps);
    }
  } finally {
    mock.timers.reset();
  }
});

test("only src/drafts.ts reads and writes draft records (its recovery half through it)", () => {
  // One owner (sweep 2026-12-01 item 1): the drafts store, the change records kept beside each draft
  // (`astro-site-editor:discard:v1:`) and the rules between them are used by no other module.
  const owners = new Set(["src/drafts.ts", "src/drafts-recovery.ts"]);
  const files = (dir: string): string[] => readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? files(join(dir, entry.name)) : /\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [join(dir, entry.name)] : []);
  // Naming the store in a transaction's scope is fine (src/agent-records.ts joins it); opening it is not.
  const reach = /objectStore\(\s*(?:draftStores\.drafts|["'`]drafts["'`])|\bdiscardChange\b|\bdiscardHides\b|discard:v1:/;
  const offenders = [...files("src"), ...files("shared")].filter((file) => !owners.has(file) && reach.test(readFileSync(file, "utf8")));
  assert.deepEqual(offenders, [], "these modules reach draft records without src/drafts.ts");
});
