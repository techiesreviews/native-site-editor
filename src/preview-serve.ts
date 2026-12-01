// Lex's tab serving a preview link (slice 35; CONTEXT.md "Preview link"): it holds
// the link's live room open while the editor shows the site, and answers each file
// a visitor's page asks for (src/preview-visit.ts) as a static host would, from the
// site as last saved (TOOLS-510: unsaved changes never show), nothing stored on the
// way. It looks at the files it answered every moment a visitor is in; when one
// changed, or the tab took up another save, visitors are told and draw the page
// again. Several of Lex's tabs may serve one link: each names the save it holds and
// when it took it up, and every visitor follows the newest (src/preview-visitor.ts).
// Loaded with the first preview hosted, never at boot (src/preview-share.ts keeps
// the menu's state).

import type { LiveRoom, openLiveRoom } from "./live-room";
import { randomId, sessionWire } from "./live-wire";
import type { SiteFiles } from "./site-download";
import { TEXT_PATH } from "../shared/agent";
import { NATIVE_CONFIG_PATH, nativeSiteSettings } from "../shared/native-project";
import { sitePathPrefix } from "../shared/site-path-prefix";
import { PREVIEW_FILE_LIMIT, resolvePreviewPath, type HostMessage, type VisitorMessage } from "../shared/preview-link";
import { mimeType } from "../shared/media-kinds";

/** Text types a static server sends; pictures, fonts, sound, video and PDFs take theirs from shared/media-kinds.ts. */
const TEXT_TYPES: Readonly<Record<string, string>> = {
  html: "text/html; charset=utf-8", htm: "text/html; charset=utf-8", css: "text/css; charset=utf-8",
  js: "text/javascript; charset=utf-8", mjs: "text/javascript; charset=utf-8", json: "application/json; charset=utf-8",
  webmanifest: "application/manifest+json; charset=utf-8", txt: "text/plain; charset=utf-8", md: "text/markdown; charset=utf-8",
  xml: "application/xml; charset=utf-8", vtt: "text/vtt; charset=utf-8",
};
/** The media type a static server would send for `path`. */
export function previewContentType(path: string) {
  const name = path.split("/").pop() ?? "";
  const dot = name.lastIndexOf(".");
  const extension = dot > 0 ? name.slice(dot + 1).toLowerCase() : "";
  return Object.hasOwn(TEXT_TYPES, extension) ? TEXT_TYPES[extension] : mimeType(name) ?? "application/octet-stream";
}

/** A save a tab serves: its commit, and when the tab took it up (ms since 1970). */
export type SavedHead = { commit: string; at: number };

/** How often the files visitors were sent are looked at again while someone is in. */
const LOOK_MS = 600;
/** How long a first visitor in waits for that look before its hello comes anyway, at a new version. */
const ENTER_MS = 1_500;

export interface ServePorts {
  /** The room's address: `/api/live/preview?token&repo&host`. */
  address: string;
  key: CryptoKey;
  /** The site as last saved (src/site-loading.ts `nativeSavedFiles`), or none while no site is open. */
  files(): Promise<SiteFiles | undefined>;
  /** The save `files` holds and when this tab took it up (src/site-loading.ts `savedHead`), or none while no site is open. */
  saved?(): SavedHead | undefined;
  /** The page on show in the editor: where a new visitor starts. */
  start(): string;
  /** The room ended by itself: refused (its HTTP status: 410 turned off or ended, 403 someone else's), or closed. */
  closed(why?: number): void;
  /** How many visitors are on the link now (each join and leave, and on each reconnect). */
  visitors?(count: number): void;
  /** This tab's room socket dropped (`true`) and reconnects, or is back (`false`). */
  dropped?(down: boolean): void;
  /** Seams for tests. */
  open?: typeof openLiveRoom;
  every?: (run: () => void, ms: number) => () => void;
}

/** Bytes as base64, in slices (a spread of a whole picture would overflow the call stack). */
export function base64(bytes: Uint8Array) {
  let text = "";
  for (let start = 0; start < bytes.length; start += 0x8000) text += String.fromCharCode(...bytes.subarray(start, start + 0x8000));
  return btoa(text);
}

/** Git's blob id of a text: the editor's copy and the branch's file compare by it, whichever is read. */
async function blobId(bytes: Uint8Array) {
  const header = new TextEncoder().encode(`blob ${bytes.length}\0`);
  const whole = new Uint8Array(header.length + bytes.length);
  whole.set(header);
  whole.set(bytes, header.length);
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", whole)), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

// The site settings' text by blob, read once when the editor does not hold it.
const settingsRead = new Map<string, Promise<string | undefined>>();
/** The folder the site lives in on its own address (`.editor/config.json` `site.url`, e.g. `/my-site`), or "". */
async function folderOf(site: SiteFiles) {
  let text = site.held(NATIVE_CONFIG_PATH);
  if (text === undefined) {
    const sha = await site.blob(NATIVE_CONFIG_PATH);
    if (sha) {
      if (!settingsRead.has(sha)) settingsRead.set(sha, site.readTexts([sha]).then((texts) => texts[sha], () => { settingsRead.delete(sha); return undefined; }));
      text = await settingsRead.get(sha);
    }
  }
  return sitePathPrefix(nativeSiteSettings(text).url);
}

/** What answering `path` sends, and what it is made from (the file and its blob id), to tell later whether it changed.
 * A site in a folder (`/my-site/…` on its own address) writes its addresses with that folder: it is taken off before
 * the file is chosen, and put back on a move; the same address without it is answered too. */
async function look(site: SiteFiles | undefined, path: string, withBody: boolean): Promise<{ made: string; answer: Omit<Extract<HostMessage, { t: "file" }>, "t" | "version" | "path" | "to"> }> {
  if (!site) return { made: "closed", answer: { status: 503 } };
  const paths = new Set(site.paths);
  const folder = await folderOf(site);
  const inFolder = Boolean(folder) && (path === folder || path.startsWith(`${folder}/`));
  const found = resolvePreviewPath(inFolder ? path.slice(folder.length) || "/" : path, (file) => paths.has(file));
  if (found.status === 400) return { made: "400", answer: { status: 400 } };
  if (found.status === 301) {
    const location = inFolder ? folder + found.location : found.location;
    return { made: `301:${location}`, answer: { status: 301, location } };
  }
  if (!found.file) return { made: "404", answer: { status: 404 } };
  const file = found.file, type = previewContentType(file);
  const held = site.held(file);
  if (held !== undefined) {
    const bytes = new TextEncoder().encode(held);
    const made = `${found.status}:${file}:${await blobId(bytes)}`;
    if (bytes.length > PREVIEW_FILE_LIMIT) return { made, answer: { status: 413 } };
    return { made, answer: { status: found.status, type, ...(withBody ? { body: base64(bytes) } : {}) } };
  }
  const sha = await site.blob(file);
  if (!sha) return { made: "404", answer: { status: 404 } };
  const made = `${found.status}:${file}:${sha}`;
  if (!withBody) return { made, answer: { status: found.status, type } };
  try {
    const bytes = TEXT_PATH.test(file)
      ? new TextEncoder().encode((await site.readTexts([sha]))[sha] ?? "")
      : await site.readBytes(sha);
    if (bytes.length > PREVIEW_FILE_LIMIT) return { made, answer: { status: 413 } };
    return { made, answer: { status: found.status, type, body: base64(bytes) } };
  } catch { return { made: "502", answer: { status: 502 } }; }
}

/** Holds the preview link's room and answers its visitors until closed. */
export async function servePreview(ports: ServePorts) {
  const openRoom = ports.open ?? (await import("./live-room")).openLiveRoom;
  const every = ports.every ?? ((run, ms) => { const timer = setInterval(run, ms); return () => clearInterval(timer); });
  // The version visitors hold: this tab's own id and a count, so a second tab of Lex's never repeats one.
  const me = randomId(4);
  let count = 0, version = `${me}:0`;
  // Each path answered at this version, and what its answer was made from; and the answers being made, by version and
  // path, with the visitors waiting for each.
  const answered = new Map<string, string>();
  const working = new Map<string, Set<string>>();
  // `keyed`: this tab holds the room key, so visitors can be answered.
  let visitors = 0, closed = false, keyed = false;
  // The look at the files under way (`looks` counts them, so one given up on cannot clear a later one), and the wait a
  // first visitor in has before being said hello to.
  let looking: Promise<void> | undefined, entering: Promise<void> | undefined, looks = 0;
  // The save visitors were told this tab serves: another one taken up makes a new version.
  let told = ports.saved?.();
  const head = () => ({ saved: told?.at ?? 0, commit: told?.commit ?? "" });
  const hello = () => { if (!closed) wire.send({ t: "hello", host: me, version, start: ports.start(), ...head() } satisfies HostMessage); };
  /** Hello to visitors in, once the look a first visitor in waits for is done. */
  const greet = () => { if (entering) void entering.then(hello); else hello(); };

  const wire = sessionWire<VisitorMessage>(() => room, (message, from) => {
    if (from.access !== "guest" || closed) return;
    if (message.t === "hi") greet();
    // Only asks for this tab (another tab of Lex's may serve the same link), from a visitor that names itself.
    else if (message.t === "get" && message.host === me && typeof message.me === "string" && /^[a-f\d]{8,32}$/.test(message.me) &&
      typeof message.path === "string" && message.path.length <= 2048) answer(message.path, message.me);
  }, () => undefined);

  /** Answers `path` for visitor `to`: one answer for every visitor who asks while it is being made, and only for them
   * (the room forwards every frame to everyone; the others drop it). */
  function answer(path: string, to: string) {
    const at = version, id = `${at}\0${path}`;
    const waiting = working.get(id);
    if (waiting) { waiting.add(to); return; }
    const askers = new Set([to]);
    working.set(id, askers);
    void (async () => {
      // A lookup that fails before the guarded read is answered 502 at once, not at the visitors' own time limit.
      const found = await ports.files().then(site => look(site, path, true)).catch(() => undefined);
      working.delete(id);
      if (closed) return;
      if (found && at === version) answered.set(path, found.made);
      wire.send({ t: "file", version: at, path, to: [...askers], ...found?.answer ?? { status: 502 } } satisfies HostMessage);
    })();
  }
  /** A new version: what was answered is forgotten, and visitors are told to draw again, and which save it is. */
  function renew() {
    version = `${me}:${++count}`;
    answered.clear();
    told = ports.saved?.();
    wire.send({ t: "changed", version, ...head() } satisfies HostMessage);
  }
  /** Another save taken up, or any file answered changed: a new version, and visitors draw again. One look at a time; a
   * second ask shares it. */
  function lookAgain(): Promise<void> {
    if (closed || !visitors) return Promise.resolve();
    // Every visitor hears of another save, even one that changed no file it was sent, so all follow the tab whose
    // save is newest (src/preview-visitor.ts).
    if ((ports.saved?.()?.commit ?? "") !== (told?.commit ?? "")) { renew(); return Promise.resolve(); }
    if (!answered.size) return Promise.resolve();
    if (looking) return looking;
    const at = version, mine = ++looks;
    looking = (async () => {
      try {
        const site = await ports.files();
        for (const [path, made] of answered) {
          const now = (await look(site, path, false)).made;
          // Closed, or overtaken by a new version (a first visitor stopped waiting for this look): it changes nothing.
          if (closed || version !== at) return;
          if (now === made) continue;
          renew();
          return;
        }
      } finally { if (looks === mine) looking = undefined; }
    })();
    return looking;
  }
  /** The first visitor in: the files are looked at once before its hello, for at most ENTER_MS. A look that takes longer
   * is given up on: a new version, so the page draws afresh instead of waiting, and the next look starts anew. */
  function enter() {
    let waited: ReturnType<typeof setTimeout> | undefined;
    const given = new Promise<void>((resolve) => {
      waited = setTimeout(() => {
        if (!closed && looking) { looks++; looking = undefined; renew(); }
        resolve();
      }, ENTER_MS);
    });
    const entered: Promise<void> = entering = Promise.race([lookAgain().catch(() => undefined), given])
      .finally(() => { clearTimeout(waited); if (entering === entered) entering = undefined; });
  }
  const stopLooking = every(() => void lookAgain(), LOOK_MS);
  const end = () => {
    if (closed) return;
    closed = true;
    stopLooking();
    room.close();
  };
  const room: LiveRoom = openRoom({
    address: ports.address,
    key: ports.key,
    onMessage: (bytes, from) => wire.receive(bytes, from),
    onMembers: (members) => {
      const before = visitors;
      visitors = [...members.values()].filter((access) => access === "guest").length;
      // Nobody in, nothing is looked at, but what was answered is kept. The first visitor in (often one back after a
      // dropped socket) has the files looked at once before its hello: an edit made while nobody was in makes a new
      // version, told at once and in the hello, so its page draws again; with nothing changed its page is left as it is.
      if (visitors && !before) enter();
      if (!closed) ports.visitors?.(visitors);
    },
    onDropped: () => ports.dropped?.(true),
    // In, or back after a dropped socket, with visitors in: they are told this tab is here (they may follow another
    // tab of Lex's, and must hear of each to follow the same one).
    onKey: () => { keyed = true; if (!closed) { ports.dropped?.(false); if (visitors) greet(); } },
    onClosed: (why) => { end(); ports.closed(why); },
  });
  // Back once this tab is in the room, so a link handed out now is running when it is opened; or after 10 s, `late`:
  // not in yet. The room keeps trying, and counts as reconnecting until its key comes (`onKey` says it is back).
  let waited: ReturnType<typeof setTimeout> | undefined;
  const open = await Promise.race([
    room.ready().then(() => true, () => false),
    new Promise<boolean>((resolve) => { waited = setTimeout(() => resolve(false), 10_000); }),
  ]);
  clearTimeout(waited);
  // A key that came after the wait ended, before this line, counts as in.
  const late = !open && !keyed && !closed;
  if (late) ports.dropped?.(true);
  return { close: end, late };
}
