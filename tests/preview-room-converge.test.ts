// One preview link, many people (TOOLS-510; sweep 2026-12-01 item 3): Lex serves the link from several tabs, each
// holding the site as last saved (src/preview-serve.ts), and visitors open it from several browsers
// (src/preview-visitor.ts). Tabs join, drop and come back, save, and take up a save made in another tab at moments of
// their own (a hidden tab only once it is shown); visitors join, drop and come back, and ask for pages, in an order a
// seed picks. Every run must end with every visitor in the room following the same tab, the one that took up its save
// last, and being sent that save's pages. A failing run names its seed: `PREVIEW_SEED=<seed> npx tsx --test
// tests/preview-room-converge.test.ts` plays only that one, its steps in the message; `PREVIEW_SEEDS` and
// `PREVIEW_STEPS` play more or longer runs.
//
// The relay is a queue per receiver (one socket each, so frames and member notices reach each in the order the relay
// took them), the clock that stamps saves is a counter, and the steps come from the seed. The tabs' hashing runs off
// the event loop, so each step waits a little in real time for it.
import assert from "node:assert/strict";
import { test } from "node:test";
import { servePreview } from "../src/preview-serve";
import { createPreviewVisitor, type PreviewAnswer } from "../src/preview-visitor";
import { sessionWire } from "../src/live-wire";
import type { LiveRoom, LiveRoomOptions } from "../src/live-room";
import type { SiteFiles } from "../src/site-download";
import type { LiveAccess } from "../shared/live-room";
import type { HostMessage, VisitorMessage } from "../shared/preview-link";

/** A small fast generator (mulberry32): the same seed, the same steps. */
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

const pause = (ms = 0) => new Promise(resolve => setTimeout(resolve, ms));
/** `answer`, with the room's frames delivered until it comes: a tab on a busy computer may send it after the room fell quiet. Undefined after 10 s. */
async function delivered<T extends object>(answer: Promise<T>, settle: () => Promise<void>): Promise<T | undefined> {
  const end = performance.now() + 10_000;
  let got: T | undefined;
  while (!got && performance.now() < end) got = await Promise.race([answer, settle().then(() => undefined)]);
  return got;
}
const text = (answer: PreviewAnswer) => (answer.body ? new TextDecoder().decode(answer.body) : `(${answer.status})`);

/** A save on the branch: its commit and its pages. */
interface Save { commit: string; files: Record<string, string> }
const PAGES = ["index.html", "about.html", "menu.html"];
const ROUTES: Record<string, string> = { "index.html": "/", "about.html": "/about.html", "menu.html": "/menu.html" };
function siteOf(save: Save): SiteFiles {
  return {
    repository: "lex/bakery", paths: Object.keys(save.files), held: (path) => save.files[path],
    blob: async () => undefined, readTexts: async () => ({}), readBytes: async () => new Uint8Array(),
  };
}

type Event = { kind: "members"; members: Map<string, LiveAccess> } | { kind: "key" } | { kind: "frame"; bytes: Uint8Array; from: { peer: string; access: LiveAccess } };
/** The relay: who is in, and each socket's queue of what reaches it. */
function relay() {
  let next = 0;
  const sockets = new Map<string, { access: LiveAccess; queue: Event[]; deliver(event: Event): void }>();
  const others = (peer: string) => new Map([...sockets].filter(([id]) => id !== peer).map(([id, socket]) => [id, socket.access]));
  const tellMembers = () => { for (const [peer, socket] of sockets) socket.queue.push({ kind: "members", members: others(peer) }); };
  return {
    sockets,
    join(access: LiveAccess, deliver: (event: Event) => void) {
      const peer = (++next).toString(16).padStart(32, "0");
      sockets.set(peer, { access, queue: [], deliver });
      tellMembers();
      sockets.get(peer)!.queue.push({ kind: "key" });
      return peer;
    },
    leave(peer: string) { if (sockets.delete(peer)) tellMembers(); },
    send(peer: string, bytes: Uint8Array) {
      const from = sockets.get(peer);
      if (!from) return false;
      for (const [id, socket] of sockets) if (id !== peer) socket.queue.push({ kind: "frame", bytes, from: { peer, access: from.access } });
      return true;
    },
    /** Delivers the next item queued for `peer`; false when its queue is empty. */
    step(peer: string) {
      const socket = sockets.get(peer);
      const event = socket?.queue.shift();
      if (!socket || !event) return false;
      socket.deliver(event);
      return true;
    },
    busy: () => [...sockets.values()].some(socket => socket.queue.length > 0),
  };
}

/** One seeded run: `length` random steps, then everyone settles; returns the steps played and what to check. */
async function play(seed: number, length: number) {
  const pick = random(seed), room = relay(), steps: string[] = [];
  let clock = 0;
  const saves: Save[] = [{ commit: "c0", files: Object.fromEntries(PAGES.map(page => [page, `<h1>${page} 0</h1>`])) }];
  // Lex's tabs: the save each holds and when it took it up, and its room options while serving.
  const tabs = Array.from({ length: 3 }, (_, index) => {
    const tab = { name: `tab${index}`, save: saves[0], at: ++clock, options: undefined as LiveRoomOptions | undefined, peer: undefined as string | undefined,
      looks: [] as (() => void)[], served: undefined as { close(): void } | undefined };
    return tab;
  });
  const startTab = async (tab: typeof tabs[number]) => {
    const served = await servePreview({
      address: "/api/live/preview?token=x", key: {} as CryptoKey, files: async () => siteOf(tab.save), start: () => "/", closed: () => undefined,
      saved: () => ({ commit: tab.save.commit, at: tab.at }),
      open: (options: LiveRoomOptions) => {
        tab.options = options;
        tab.peer = room.join("editor", (event) => deliverTo(options, event));
        return {
          send: async (frame: Uint8Array) => (tab.peer ? room.send(tab.peer, frame) : false),
          close: () => { if (tab.peer) room.leave(tab.peer); tab.peer = undefined; }, ready: async () => undefined,
          setPresence: () => undefined, peers: () => new Map(),
        } satisfies LiveRoom;
      },
      every: (run) => { tab.looks.push(run); return () => { tab.looks = tab.looks.filter(item => item !== run); }; },
    });
    tab.served = served;
  };
  const deliverTo = (options: LiveRoomOptions, event: Event) => {
    if (event.kind === "members") options.onMembers?.(event.members);
    else if (event.kind === "key") options.onKey?.();
    else options.onMessage(event.bytes, event.from);
  };
  // Visitors: the room logic of each, its socket, and what it was drawn and sent.
  const visitors = Array.from({ length: 4 }, (_, index) => {
    const state = { name: `visitor${index}`, peer: undefined as string | undefined, shown: false };
    const wire = sessionWire<HostMessage>(() => (state.peer ? { send: async (frame: Uint8Array) => room.send(state.peer!, frame) } : undefined),
      (message, from) => logic.heard(message, from), () => undefined);
    const logic = createPreviewVisitor({
      me: (index + 1).toString(16).repeat(16), send: (message: VisitorMessage) => wire.send(message),
      shown: () => state.shown, draw: () => { state.shown = true; }, later: () => () => undefined,
    });
    return Object.assign(state, { logic, wire });
  });
  const deliverVisitor = (visitor: typeof visitors[number], event: Event) => {
    if (event.kind === "members") visitor.logic.members(event.members);
    else if (event.kind === "key") visitor.logic.joined();
    else visitor.wire.receive(event.bytes, event.from);
  };
  const joinVisitor = (visitor: typeof visitors[number]) => { visitor.peer = room.join("guest", (event) => deliverVisitor(visitor, event)); };
  const leaveVisitor = (visitor: typeof visitors[number]) => {
    if (!visitor.peer) return;
    room.leave(visitor.peer);
    visitor.peer = undefined;
    // The page's room closed: it says the preview is not running, and shows the site anew when back.
    visitor.logic.stop();
    visitor.shown = false;
  };

  await startTab(tabs[0]!);
  joinVisitor(visitors[0]!);
  const kinds = ["deliver", "deliver", "deliver", "deliver", "look", "ask", "save", "takeUp", "tabDrop", "tabBack", "visitorDrop", "visitorBack"] as const;
  for (let index = 0; index < length; index++) {
    const kind = pick.pick(kinds);
    const tab = pick.pick(tabs), visitor = pick.pick(visitors);
    if (kind === "deliver") {
      const peers = [...room.sockets.keys()];
      if (!peers.length) continue;
      const peer = pick.pick(peers);
      const count = 1 + pick.int(4);
      for (let left = count; left > 0 && room.step(peer); left--);
      steps.push(`deliver ${count} to ${peer.slice(-2)}`);
    } else if (kind === "look") {
      for (const look of tab.looks) look();
      steps.push(`${tab.name} looks`);
    } else if (kind === "ask") {
      if (!visitor.peer) continue;
      const page = pick.pick(PAGES);
      void visitor.logic.get(ROUTES[page]!);
      steps.push(`${visitor.name} asks ${page}`);
    } else if (kind === "save") {
      if (!tab.served) continue;
      // A save from this tab: it commits onto the newest save it knows (GitHub refuses one onto an older head, and the
      // tab then takes up the newer one first).
      const page = pick.pick(PAGES);
      const save: Save = { commit: `c${saves.length}`, files: { ...saves.at(-1)!.files, [page]: `<h1>${page} ${saves.length}</h1>` } };
      saves.push(save);
      tab.save = save;
      tab.at = ++clock;
      steps.push(`${tab.name} saves ${save.commit} (${page})`);
    } else if (kind === "takeUp") {
      if (!tab.served || tab.save === saves.at(-1)) continue;
      // Shown again (or a push notice), the tab takes up the newest save.
      tab.save = saves.at(-1)!;
      tab.at = ++clock;
      steps.push(`${tab.name} takes up ${tab.save.commit}`);
    } else if (kind === "tabDrop") {
      if (!tab.served) continue;
      // The tab closes, or moves to another project: it serves no more.
      tab.served.close();
      tab.served = undefined;
      tab.looks = [];
      steps.push(`${tab.name} closes`);
    } else if (kind === "tabBack") {
      if (tab.served) continue;
      // Opened again: it reads the branch, so it holds the newest save.
      tab.save = saves.at(-1)!;
      tab.at = ++clock;
      await startTab(tab);
      steps.push(`${tab.name} opens at ${tab.save.commit}`);
    } else if (kind === "visitorDrop") {
      if (!visitor.peer) continue;
      leaveVisitor(visitor);
      steps.push(`${visitor.name} leaves`);
    } else if (kind === "visitorBack") {
      if (visitor.peer) continue;
      joinVisitor(visitor);
      steps.push(`${visitor.name} joins`);
    }
    // The tabs' hashing runs off the event loop.
    await pause();
  }
  // Settle: everything queued delivered, every tab looking, until the room is quiet.
  for (let quiet = 0; quiet < 3;) {
    let moved = false;
    while (room.busy()) { for (const peer of [...room.sockets.keys()]) while (room.step(peer)) moved = true; await pause(); }
    for (const tab of tabs) for (const look of tab.looks) look();
    await pause(5);
    if (room.busy()) moved = true;
    quiet = moved ? 0 : quiet + 1;
  }
  return { steps, tabs, visitors, room, saves, settle: async () => {
    for (let round = 0; round < 50 && (room.busy() || round < 3); round++) {
      for (const peer of [...room.sockets.keys()]) while (room.step(peer)) { /* Delivered. */ }
      await pause(2);
    }
  } };
}

/** Plays `seed` and checks where every visitor ended. */
async function check(seed: number, length: number) {
  const run = await play(seed, length);
  const fail = (what: string) => assert.fail(`seed ${seed}: ${what}\nsteps:\n  ${run.steps.join("\n  ")}`);
  try {
    const serving = run.tabs.filter(tab => tab.served && tab.peer);
    const inRoom = run.visitors.filter(visitor => visitor.peer);
    if (!serving.length || !inRoom.length) return;
    // The tab every visitor must follow: the one that took up its save last.
    const newest = serving.reduce((best, tab) => (tab.at > best.at ? tab : best));
    const followed = new Set(inRoom.map(visitor => visitor.logic.following()));
    if (followed.size !== 1) fail(`visitors follow different tabs: ${[...followed].join(", ")}`);
    if (inRoom.some(visitor => !visitor.shown)) fail("a visitor in the room shows nothing");
    // Every visitor is sent the newest save's pages, all the same.
    for (const visitor of inRoom) {
      const got = await delivered(Promise.all(PAGES.map(page => visitor.logic.get(ROUTES[page]!))), run.settle);
      if (!got) fail(`${visitor.name} was never answered (follows ${visitor.logic.following()})`);
      const texts = got!.map(text);
      const want = PAGES.map(page => newest.save.files[page]!);
      if (texts.join("|") !== want.join("|")) fail(`${visitor.name} got ${texts.join(" | ")}, the newest save ${newest.save.commit} (${newest.name}) is ${want.join(" | ")}`);
    }
  } finally {
    for (const tab of run.tabs) tab.served?.close();
  }
}

const SEEDS = Number(process.env.PREVIEW_SEEDS ?? 60), STEPS = Number(process.env.PREVIEW_STEPS ?? 40);
const ONE = process.env.PREVIEW_SEED;

test(`one preview link from several tabs and visitors: every visitor ends on the newest save, from one tab (${ONE ? `seed ${ONE}` : `${SEEDS} seeded runs`})`, async () => {
  const seeds = ONE ? [Number(ONE)] : Array.from({ length: SEEDS }, (_, index) => index + 1);
  for (const seed of seeds) await check(seed, STEPS);
});

/** A tab of Lex's and visitors over one small room, stepped by hand. */
async function handRoom() {
  const room = relay();
  const tabs: { save: Save; at: number; served?: { close(): void }; peer?: string; looks: (() => void)[] }[] = [];
  const openTab = async (save: Save, at: number) => {
    const tab: (typeof tabs)[number] = { save, at, looks: [] };
    tabs.push(tab);
    tab.served = await servePreview({
      address: "/x", key: {} as CryptoKey, files: async () => siteOf(tab.save), start: () => "/", closed: () => undefined,
      saved: () => ({ commit: tab.save.commit, at: tab.at }),
      open: (options) => {
        tab.peer = room.join("editor", (event) => {
          if (event.kind === "members") options.onMembers?.(event.members);
          else if (event.kind === "key") options.onKey?.();
          else options.onMessage(event.bytes, event.from);
        });
        return { send: async (frame) => (tab.peer ? room.send(tab.peer, frame) : false), close: () => { if (tab.peer) room.leave(tab.peer); tab.peer = undefined; },
          ready: async () => undefined, setPresence: () => undefined, peers: () => new Map() } satisfies LiveRoom;
      },
      every: (run) => { tab.looks.push(run); return () => undefined; },
    });
    return tab;
  };
  const visitor = () => {
    let peer: string | undefined, shown = false;
    const seen = { draws: 0 };
    const wire: ReturnType<typeof sessionWire<HostMessage>> = sessionWire<HostMessage>(() => (peer ? { send: async (frame: Uint8Array) => room.send(peer!, frame) } : undefined),
      (message, from) => logic.heard(message, from), () => undefined);
    const logic = createPreviewVisitor({ me: "e".repeat(16), send: (message) => wire.send(message), shown: () => shown, draw: () => { shown = true; seen.draws++; }, later: () => () => undefined });
    peer = room.join("guest", (event) => {
      if (event.kind === "members") logic.members(event.members);
      else if (event.kind === "key") logic.joined();
      else wire.receive(event.bytes, event.from);
    });
    return { logic, seen, peer };
  };
  const settle = async () => {
    for (let round = 0; round < 4 || room.busy(); round++) {
      for (const peer of [...room.sockets.keys()]) while (room.step(peer)) { /* Delivered. */ }
      await pause(5);
    }
  };
  /** The page at `path` as the visitor is sent it. */
  const ask = async (logic: ReturnType<typeof createPreviewVisitor>, path: string) => {
    const answer = await delivered(logic.get(path), settle);
    assert.ok(answer, `${path} was never answered`);
    return text(answer);
  };
  return { room, tabs, openTab, visitor, settle, ask };
}

test("two tabs of Lex's on different saves: a visitor follows the one that took up its save last, whichever said hello first (TOOLS-510)", async () => {
  const old: Save = { commit: "c1", files: { "index.html": "<h1>Old</h1>" } };
  const fresh: Save = { commit: "c2", files: { "index.html": "<h1>Fresh</h1>" } };
  const hand = await handRoom();
  const stale = await hand.openTab(old, 1);
  const saver = await hand.openTab(fresh, 2);
  const one = hand.visitor();
  await hand.settle();
  assert.equal(await hand.ask(one.logic, "/"), "<h1>Fresh</h1>");
  // The stale tab takes up the save later: the visitor moves to it without drawing the page again (same save).
  const draws = one.seen.draws;
  stale.save = fresh;
  stale.at = 3;
  for (const look of stale.looks) look();
  await hand.settle();
  assert.equal(one.seen.draws, draws, "the same save from another tab is no new page");
  // The tab followed closes: the visitor follows the other, still on the same save, with no redraw.
  stale.served?.close();
  await hand.settle();
  assert.equal(await hand.ask(one.logic, "/"), "<h1>Fresh</h1>");
  assert.equal(one.seen.draws, draws);
  saver.served?.close();
});

test("a visitor opening the link draws nothing until every tab of Lex's in the room has said hello, so it never shows an older save first (TOOLS-510)", async () => {
  const old: Save = { commit: "c1", files: { "index.html": "<h1>Old</h1>" } };
  const fresh: Save = { commit: "c2", files: { "index.html": "<h1>Fresh</h1>" } };
  const hand = await handRoom();
  const stale = await hand.openTab(old, 1);
  const saver = await hand.openTab(fresh, 2);
  const one = hand.visitor();
  // Only the stale tab hears the visitor at first, so only its hello reaches it.
  for (let round = 0; round < 6; round++) {
    for (const peer of [one.peer, stale.peer!]) while (hand.room.step(peer)) { /* Delivered. */ }
    await pause(5);
  }
  assert.equal(one.logic.following(), undefined, "the other tab in the room has not said hello yet");
  assert.equal(one.seen.draws, 0);
  // The newer tab's hello comes: the page is drawn once, from it.
  await hand.settle();
  assert.equal(one.seen.draws, 1);
  assert.equal(await hand.ask(one.logic, "/"), "<h1>Fresh</h1>");
  stale.served?.close();
  saver.served?.close();
});

test("a visitor opening the link while a tab of Lex's never says hello draws from the others after a short wait (TOOLS-510)", async () => {
  let waits: (() => void)[] = [];
  const draws: string[] = [];
  const logic = createPreviewVisitor({ me: "e".repeat(16), send: () => undefined, shown: () => draws.length > 0, draw: (start) => { draws.push(start); },
    later: (run) => { waits.push(run); return () => { waits = waits.filter((item) => item !== run); }; } });
  logic.members(new Map([["tab-a", "editor"], ["tab-b", "editor"], ["me", "guest"]]));
  logic.joined();
  logic.heard({ t: "hello", host: "a", version: "a:1", start: "/", saved: 1, commit: "c1" }, { peer: "tab-a", access: "editor" });
  assert.deepEqual(draws, []);
  assert.equal(waits.length, 1, "one wait for the tab that has not answered");
  // Tab b never answers: once the wait is over, the page is drawn from tab a.
  waits[0]();
  assert.deepEqual(draws, ["/"]);
  assert.equal(logic.following(), "a");
  // Tab b leaves before the wait was over, in another room: the page is drawn at once, and the wait goes.
  const other: string[] = [];
  let left: (() => void)[] = [];
  const second = createPreviewVisitor({ me: "f".repeat(16), send: () => undefined, shown: () => other.length > 0, draw: (start) => { other.push(start); },
    later: (run) => { left.push(run); return () => { left = left.filter((item) => item !== run); }; } });
  second.members(new Map([["tab-a", "editor"], ["tab-b", "editor"]]));
  second.joined();
  second.heard({ t: "hello", host: "a", version: "a:1", start: "/", saved: 1, commit: "c1" }, { peer: "tab-a", access: "editor" });
  assert.deepEqual(other, []);
  second.members(new Map([["tab-a", "editor"]]));
  assert.deepEqual(other, ["/"]);
  assert.deepEqual(left, [], "the wait was let go");
});

test("a visitor whose only answering tab leaves while it waits stops waiting, and still waits for every tab once another answers (TOOLS-510)", async () => {
  let waits: (() => void)[] = [];
  const draws: string[] = [];
  const logic = createPreviewVisitor({ me: "e".repeat(16), send: () => undefined, shown: () => draws.length > 0, draw: (start) => { draws.push(start); },
    later: (run) => { waits.push(run); return () => { waits = waits.filter((item) => item !== run); }; } });
  const hello = (peer: string) => logic.heard({ t: "hello", host: peer, version: `${peer}:1`, start: "/", saved: 1, commit: "c1" }, { peer, access: "editor" });
  logic.members(new Map([["tab-a", "editor"], ["tab-b", "editor"], ["tab-c", "editor"]]));
  logic.joined();
  hello("tab-a");
  assert.equal(waits.length, 1);
  // Tab a, the only one heard, leaves: nothing to draw from, so the wait goes.
  logic.members(new Map([["tab-b", "editor"], ["tab-c", "editor"]]));
  assert.deepEqual([waits.length, draws], [0, []]);
  // Tab b answers while tab c is still unheard: a fresh wait, not a page drawn at once.
  hello("tab-b");
  assert.deepEqual([waits.length, draws], [1, []]);
  hello("tab-c");
  assert.deepEqual([waits.length, draws], [0, ["/"]]);
});

test("a visitor in before a second tab of Lex's opens hears of that tab, and follows it once it holds a newer save (TOOLS-510)", async () => {
  const old: Save = { commit: "c1", files: { "index.html": "<h1>Old</h1>" } };
  const fresh: Save = { commit: "c2", files: { "index.html": "<h1>Fresh</h1>" } };
  const hand = await handRoom();
  const first = await hand.openTab(old, 1);
  const one = hand.visitor();
  await hand.settle();
  assert.equal(await hand.ask(one.logic, "/"), "<h1>Old</h1>");
  const draws = one.seen.draws;
  const second = await hand.openTab(fresh, 2);
  await hand.settle();
  // A new save from another tab is a new page.
  assert.equal(await hand.ask(one.logic, "/"), "<h1>Fresh</h1>");
  assert.equal(one.seen.draws, draws + 1, "the page was drawn again for the newer save");
  first.served?.close();
  second.served?.close();
});
