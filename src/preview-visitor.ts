// A preview link visitor's side of the link's room (CONTEXT.md "Preview link"; TOOLS-510): which of Lex's serving
// tabs it takes the site from, the files it holds, and when its page must be drawn again. The page itself (frames,
// scrolling, the service worker) is src/preview-visit.ts; this part runs without a browser, so tests can play one room
// with many visitors and tabs (tests/preview-room-converge.test.ts).
//
// Lex may serve one link from several tabs at once (src/preview-serve.ts), each holding the site as he last saved it,
// but not always the same save: a hidden tab takes up a save made in another one only once it is shown again. So every
// visitor follows the same rule, whatever order it heard the tabs in: the tab that took up its saved version last,
// ties going to the smaller tab id. Every tab says hello to each visitor's `hi`, and tells every visitor when it took up
// another save (`changed`), so all visitors in the room know the same tabs and pick the same one. Moving to a tab that
// holds the same save (the same commit) keeps the page and the files held; another save draws the page again.

import type { LiveAccess } from "../shared/live-room";
import type { HostMessage, VisitorMessage } from "../shared/preview-link";

export type PreviewAnswer = { status: number; type?: string; body?: ArrayBuffer; location?: string };
/** A file not answered by then is given up (the service worker waits a little longer). */
const ANSWER_MS = 15_000;
/** A page showing nothing yet waits this long at most for every tab of Lex's in the room to say hello (a tab waits up
 * to 1.5 s before its own, src/preview-serve.ts), so it does not show an older save first. */
const HELLO_MS = 2_000;

export interface PreviewVisitorPorts {
  /** This visitor's id in its asks. */
  me: string;
  send(message: VisitorMessage): void;
  /** Whether the page shows the site now. */
  shown(): boolean;
  /** A new version: the page shows the site at `start` when it shows none yet, else draws it again where the visitor is. */
  draw(start: string): void;
  /** Seam for tests: runs `run` after `ms`, and returns what cancels it. */
  later?: (run: () => void, ms: number) => () => void;
}

/** One serving tab of Lex's, as its last hello and `changed` told it, by its relay peer. */
interface Host { host: string; version: string; start: string; saved: number; commit: string }

const decode = (text: string) => Uint8Array.from(atob(text), (char) => char.charCodeAt(0)).buffer;

export function createPreviewVisitor(ports: PreviewVisitorPorts) {
  const later = ports.later ?? ((run, ms) => { const timer = setTimeout(run, ms); return () => clearTimeout(timer); });
  const hosts = new Map<string, Host>();
  // The tab it takes the site from (its relay peer), and the version, start and save the page holds.
  let serving: string | undefined;
  let version = "", start = "/", commit = "";
  const cache = new Map<string, PreviewAnswer>();
  const waiting = new Map<string, ((answer: PreviewAnswer) => void)[]>();
  // The tab it took the site from left with no other of Lex's known: the next of his tabs to join is asked (a reconnect
  // is told to the room as the old socket leaving, then the new one joining).
  let lost = false;
  // Lex's tabs in the room, as the relay last told; and the wait, while nothing is shown, for the hello of each.
  let editors: string[] = [];
  let untilHellos: (() => void) | undefined;
  let patient = true;
  const unheard = () => patient && !ports.shown() && editors.some((peer) => !hosts.has(peer));
  const stopWaiting = () => { untilHellos?.(); untilHellos = undefined; };

  const ask = (path: string) => { const host = serving && hosts.get(serving); if (host) ports.send({ t: "get", path, host: host.host, me: ports.me }); };
  /** The tab every visitor picks: the newest save taken up, then the smaller id. */
  function best() {
    let chosen: [string, Host] | undefined;
    for (const entry of hosts) {
      const [, host] = entry;
      if (!chosen || host.saved > chosen[1].saved || (host.saved === chosen[1].saved && host.host < chosen[1].host)) chosen = entry;
    }
    return chosen;
  }
  /** Follows the best tab. `hello`: the peer whose hello this is, whose files still awaited are asked again (an ask may
   * have been lost) when it brings nothing new. */
  function choose(hello?: string) {
    const chosen = best();
    if (!chosen) return;
    // Nothing shown yet and a tab of Lex's not heard: its save may be newer, so the first page waits for it a little.
    if (unheard()) {
      untilHellos ??= later(() => { untilHellos = undefined; patient = false; choose(); }, HELLO_MS);
      return;
    }
    stopWaiting();
    const [peer, host] = chosen;
    const moved = peer !== serving;
    serving = peer;
    if (ports.shown() && host.version === version && host.start === start) {
      if (moved || hello === peer) for (const path of waiting.keys()) ask(path);
      return;
    }
    // Another tab with the same save: the page and the files held stay; files still awaited are asked of it.
    if (moved && ports.shown() && host.commit && host.commit === commit) {
      version = host.version;
      start = host.start;
      for (const path of waiting.keys()) ask(path);
      return;
    }
    version = host.version;
    start = host.start;
    commit = host.commit;
    forget();
    ports.draw(start);
  }
  /** A new version: what this page holds goes, and files still awaited are asked for again. */
  function forget() {
    cache.clear();
    for (const path of waiting.keys()) ask(path);
  }

  return {
    /** A frame from the room. Files come only from Lex's tabs, as the relay names the sender: another visitor cannot
     * answer for one. */
    heard(message: HostMessage, from: { peer: string; access: LiveAccess }) {
      if (from.access !== "editor") return;
      if (message.t === "hello" && typeof message.host === "string" && typeof message.version === "string" && typeof message.start === "string") {
        hosts.set(from.peer, {
          host: message.host, version: message.version, start: message.start.startsWith("/") ? message.start : "/",
          saved: typeof message.saved === "number" ? message.saved : 0, commit: typeof message.commit === "string" ? message.commit : "",
        });
        choose(from.peer);
      } else if (message.t === "changed" && typeof message.version === "string") {
        const host = hosts.get(from.peer);
        if (!host) return;
        host.version = message.version;
        if (typeof message.saved === "number") host.saved = message.saved;
        if (typeof message.commit === "string") host.commit = message.commit;
        choose();
      } else if (message.t === "file" && from.peer === serving && typeof message.path === "string" && message.version === version &&
        Array.isArray(message.to) && message.to.includes(ports.me)) {
        const answer: PreviewAnswer = {
          status: typeof message.status === "number" ? message.status : 502,
          ...(typeof message.type === "string" ? { type: message.type } : {}),
          ...(typeof message.location === "string" ? { location: message.location } : {}),
        };
        if (typeof message.body === "string") { try { answer.body = decode(message.body); } catch { answer.status = 502; } }
        cache.set(message.path, answer);
        for (const resolve of waiting.get(message.path) ?? []) resolve(answer);
        waiting.delete(message.path);
      }
    },
    /** Who else is in the room: tabs gone are forgotten; when the one followed went, the next best is followed, or the
     * next of Lex's tabs to join is asked. */
    members(members: ReadonlyMap<string, LiveAccess>) {
      editors = [...members].filter(([, access]) => access === "editor").map(([peer]) => peer);
      for (const peer of [...hosts.keys()]) if (members.get(peer) !== "editor") hosts.delete(peer);
      if (serving && !hosts.has(serving)) {
        serving = undefined;
        if (hosts.size) choose(); else lost = true;
      } else if (!serving && hosts.size) choose();
      // Every tab heard from left while the first page waited: nothing to draw from, so the wait ends until a hello.
      if (!hosts.size) stopWaiting();
      if (lost && [...members.values()].includes("editor")) { lost = false; ports.send({ t: "hi" }); }
    },
    /** In the room, or back after a dropped socket: every tab is asked again, and each answers with where it stands. */
    joined() {
      hosts.clear();
      serving = undefined;
      lost = false;
      stopWaiting();
      patient = true;
      ports.send({ t: "hi" });
    },
    /** One file for the page, from what it holds or from the tab it follows. */
    get(path: string): Promise<PreviewAnswer> {
      const held = cache.get(path);
      if (held) return Promise.resolve(held);
      return new Promise((resolve) => {
        const queue = waiting.get(path);
        const settle = (answer: PreviewAnswer) => { cancel(); resolve(answer); };
        const cancel = later(() => {
          const left = (waiting.get(path) ?? []).filter((item) => item !== settle);
          if (left.length) waiting.set(path, left); else waiting.delete(path);
          resolve({ status: 504 });
        }, ANSWER_MS);
        if (queue) queue.push(settle);
        else { waiting.set(path, [settle]); ask(path); }
      });
    },
    /** The room closed: files still awaited are answered 503, and what is held goes. The version stays, so a page shown
     * again at the same one is drawn afresh only because it is shown anew. */
    stop() {
      hosts.clear();
      serving = undefined;
      lost = false;
      stopWaiting();
      patient = true;
      cache.clear();
      for (const list of waiting.values()) for (const resolve of list) resolve({ status: 503 });
      waiting.clear();
    },
    /** A tab to take files from. */
    ready: () => serving !== undefined,
    /** The page a fresh page starts on, from the tab followed. */
    start: () => start,
    /** The tab followed (its id from its hello) and the version held, for tests. */
    following: () => (serving ? hosts.get(serving)?.host : undefined),
    version: () => version,
  };
}
