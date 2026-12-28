// A synced session (slice 30; CONTEXT.md "Synced session"): Lex shares the page he
// shows through a link, and people without an account edit its text with him.
//
// The link is `/live?s=<token>#k=<key>&site=<name>&by=<login>`. The Worker mints
// the token for Lex's signed-in tab (worker/app.ts, POST `/api/live/share`); it
// names the session's own relay instance and room. The room key, the site's name
// and Lex's travel after `#`, so the server never sees them. Every share makes a
// new token and key. The editor's menu keeps its state in src/share-control.ts (loaded on its first open);
// this module and the room load with the first share or join.
//
// Lex's tab holds the room open (it alone has editor sign-in) and sends each
// render of the page on show (src/components/native-preview.ts, `mirror`),
// encrypted with that key. A guest's page (src/live-guest.ts) draws the copy in
// its own preview frame and sends back the text typed there; Lex's tab writes
// it as its own text change, so it is his unsaved change and only he saves,
// publishes, changes files or settings, or uses agents. Stop sharing, or Lex's
// tab closing, closes the room: the relay ends each guest's socket, and the
// link refuses from then on.

// The room itself (src/live-room.ts) loads with the first share or join, never with the editor.
import { sourceText } from "../shared/html-source";
import type { LivePeer, LiveRoom, openLiveRoom } from "./live-room";
import type { LiveAccess } from "../shared/live-room";
import type { JsonValue } from "../shared/agent-command";
import { LIVE_GUEST_ID, LIVE_SESSION_TOKEN } from "../shared/live-room";
import { createColourBook, shownName } from "./participant";
import { b64u, sessionWire } from "./live-wire";
// The wire and the room key's encoding live in src/live-wire.ts, which preview links' pages share without this module.
export { importSessionKey, randomId, sessionWire } from "./live-wire";
import type { GuestContext, GuestEditHandlers, GuestTextEdit, MirrorMessage, NativePreview } from "./components/native-preview";
import { sameGuestPlace } from "./guest-place";
import { sameGuestTag, GUEST_OTHER_PAGE, GUEST_REASON_CHARS, guestPicturePath, guestReason, readGuestChange, type GuestChange, type GuestPageChange } from "./guest-changes";
import type { PageTextCaret } from "./components/page-caret-port";
import type { SessionCaret } from "./live-session-carets";

/** The guest page's address. */
export const LIVE_SESSION_PATH = "/live";
/** Lex's tab to guests: the page on show (its components and stylesheets only when they changed), each guest's typing
 * written so far (its guest page's numbering) and each guest's colour, by guest id; and everyone's carets in the page's text
 * (TOOLS-219, src/live-session-carets.ts). For the edit bar (TOOLS-185): the page's pictures and links before a render
 * that changed them, and to one guest (`to`) whether their change was written (and why not), the page's sources and thumbnails.
 * `got` (TOOLS-385): one part of that guest's message in parts arrived, so their wait for its answer starts again. */
export type HostMessage =
  | { t: "receipt"; to: string; seq: number; done: boolean }
  | { t: "render"; receipts?: true; results?: Record<string, [number, boolean][]>; payload: Extract<MirrorMessage, { kind: "render" }>["payload"]; typed: Record<string, number>; colours: Record<string, string>; n: number }
  | { t: "assets"; assets: Extract<MirrorMessage, { kind: "assets" }>["assets"] }
  | { t: "carets"; carets: SessionCaret[] }
  | { t: "context"; context: GuestContext }
  | { t: "answer"; to: string; ask: number; done: boolean; why?: string }
  | { t: "sources"; to: string; ask: number; sources: Record<string, string> }
  | { t: "pictures"; to: string; pictures: Record<string, string> }
  | { t: "got"; to: string };
/** A guest to Lex's tab: one text change typed in their copy, numbered by their guest page; or where their caret
 * is in the page's text as they type (none once they stop). Who sent it is the relay's word, not the message's.
 * From the edit bar (TOOLS-185): a picture, link or crop change (src/guest-changes.ts), numbered so its answer finds
 * it, with the number of the render it was made on (`seen`); a request for the page's sources (the image popup reads
 * them); or for some site pictures' thumbnails. `hold` comes before an upload's bytes: it keeps the render the upload
 * names while the bytes travel, however many renders come meanwhile. */
export type GuestMessage = { t: "edit"; edit: GuestTextEdit; seen?: number; recover?: true; seq: number; session: number } | { t: "caret"; caret: PageTextCaret | null }
  | { t: "change"; change: GuestChange; ask: number; seen: number } | { t: "sources"; ask: number } | { t: "want"; paths: string[] }
  | { t: "hold"; seen: number };
/** How many thumbnails one request may ask for. */
export const GUEST_PICTURES_MAX = 30;
/** How many recent renders' pages Lex's tab keeps for checking a guest's change against the one they saw. */
export const GUEST_RENDERS_KEPT = 50;
/** Renders held per guest for uploads still on their way. */
const GUEST_HOLDS_KEPT = 4;
/** Who sent a frame, as the relay names it. */
type Sender = { peer: string; access: LiveAccess };
/** What each participant shows the others: a name, and for a guest the id its messages carry. */
export type SessionPresence = { name: string; guest?: string };
/** Someone in the session, as Lex's tab lists them: their relay peer, and the colour Lex's tab gave them. */
export interface SessionGuest { id: string; name: string; colour: string; peer: string }
/** How long Lex's tab waits for the session's room before giving up (the guest page waits as long to join). */
const SHARE_WAIT_MS = 10_000;
/** A message the socket did not take, or one too big to send, is followed by the whole page again this much later. */
const RESEND_MS = 2_000;

/** A link's parts, from the guest page's address; undefined when it is not a whole edit link. */
export function readSessionLink(href: string): { token: string; key: string; site: string; by: string } | undefined {
  let url: URL;
  try { url = new URL(href); } catch { return undefined; }
  const token = url.searchParams.get("s") ?? "";
  const hash = new URLSearchParams(url.hash.slice(1));
  const key = hash.get("k") ?? "";
  if (!LIVE_SESSION_TOKEN.test(token) || !/^[\w-]{43}$/.test(key)) return undefined;
  return { token, key, site: (hash.get("site") ?? "").slice(0, 100), by: (hash.get("by") ?? "").slice(0, 100) };
}

export interface SharePorts {
  repo: string;
  branch: string;
  /** The site's name and Lex's, shown on the guest's page (they travel after `#`). */
  site: string;
  host: string;
  /** The editing preview now, and whether the workspace shared is still the one shown. */
  preview(): NativePreview | undefined;
  holds(): boolean;
  /** Who is in the session changed, or (`ended`) it ended by itself: the room refused, or the preview closed. */
  changed(state: { guests: SessionGuest[]; ended?: true }): void;
  /** The room's socket dropped (`true`) and reconnects, or is back (`false`). */
  dropped?(down: boolean): void;
  /** Seams for tests: the Worker's share call and the room. */
  mint?: (repo: string, branch: string) => Promise<{ session: string; host: string }>;
  open?: typeof openLiveRoom;
}

/** The Worker mints a session for this signed-in tab: the link's token and the tab's own proof. Throws with the
 * refusal's `status` (401 when signed out). */
async function mintSession(repo: string, branch: string) {
  const { LiveRoomClosed } = await import("./live-room");
  const response = await fetch("/api/live/share", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ repo, branch }) });
  const body = await response.json().catch(() => undefined) as { session?: unknown; host?: unknown; error?: unknown } | undefined;
  if (!response.ok || typeof body?.session !== "string" || typeof body.host !== "string")
    throw new LiveRoomClosed(typeof body?.error === "string" ? body.error : "This site could not be shared.", response.status);
  return { session: body.session, host: body.host };
}

/** Starts a synced session on the page shown: resolves its link once the room is open, or throws. */
export async function startSharing(ports: SharePorts) {
  const openRoom = ports.open ?? (await import("./live-room")).openLiveRoom;
  const { guestCaret, startSessionCarets } = await import("./live-session-carets");
  // Guests' picture, crop and link edits load with the session; if that load fails, guests only type
  // for this session (no render offers them pictures or links).
  let edits: GuestEditHandlers | undefined;
  const loadEdits = async () => edits ??= await ports.preview()?.guestEdits?.();
  await loadEdits().catch((error: unknown) => console.error(error));
  const { session: token, host } = await (ports.mint ?? mintSession)(ports.repo, ports.branch);
  const key = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const raw = b64u.encode(new Uint8Array(await crypto.subtle.exportKey("raw", key)));
  const link = `${location.origin}${LIVE_SESSION_PATH}?${new URLSearchParams({ s: token })}#${new URLSearchParams({ k: raw, site: ports.site, by: ports.host })}`;
  // Each guest's typing handled so far, by their guest page's numbering; and the guests in the session.
  const typed: Record<string, number> = {};
  // A retry can follow the original while it is still writing. Check inside the same queue.
  // An old number never writes again, even after its individual result has expired.
  const receipts = new Map<string, Map<number, boolean>>();
  let guests: SessionGuest[] = [];
  let ended = false;
  let mirror: ReturnType<NativePreview["mirror"]> | undefined;
  // A guest's letters are written in order, one at a time.
  let writing = Promise.resolve();
  // Each guest's colour (src/participant.ts, its index into src/components/person-chip.css), given as they join: one no
  // one in the session has, else the least used.
  const colours = createColourBook();
  // A render the socket did not take, or one too big, is followed by the whole page again (and once the room is back, `onKey`).
  let resend: ReturnType<typeof setTimeout> | undefined;
  const lost = () => { if (!resend && !ended) resend = setTimeout(() => { resend = undefined; sendWhole(); }, RESEND_MS); };
  const wire = sessionWire<GuestMessage>(() => room, (message, from) => {
    if (message.t === "edit") written(message, from);
    else if (message.t === "caret") caretTold(message, from);
    else if (message.t === "change") changeWritten(message, from);
    else if (message.t === "sources") sourcesAsked(message, from);
    else if (message.t === "want") picturesAsked(message, from);
    else if (message.t === "hold") renderHeld(message, from);
  }, lost, (from) => {
    // Each part of a guest's large message (an upload) as it arrives: their tab waits for the answer from here.
    const guest = guestOf(from);
    if (guest && !ended) wire.send({ t: "got", to: guest.id } satisfies HostMessage);
  });
  // The page's pictures and links as guests last got them: sent again before a render only once they changed.
  let context = "";
  // Each recent render's page by its number: a guest's change is checked against the page they made it on.
  const shown = new Map<number, { path: string; source: string }>();
  // Renders kept per guest while their uploads travel (`hold`), by render number; only the upload naming one uses it up.
  const heldRender = new Map<string, Map<number, { path: string; source: string }>>();
  let renders = 0;
  // Everyone's carets, both ways: the guests' drawn here, Lex's and the room's sent to the guests.
  const carets = startSessionCarets({
    host: ports.host,
    guests: () => guests,
    send: (list) => { if (!ended && guests.length) wire.send({ t: "carets", carets: list } satisfies HostMessage); },
  });

  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(resend);
    mirror?.stop();
    mirror = undefined;
    carets.stop();
    room.close();
    ports.changed({ guests: [], ended: true });
  };
  // Every guest gets the whole page again (a joiner, or after a render the socket did not take): each copy holds the
  // assets it was sent, so they all start afresh. With nobody in, no copy is made.
  const sendWhole = () => {
    mirror?.stop();
    mirror = undefined;
    const preview = ports.preview();
    if (!preview || ended || !guests.length) return;
    carets.again();
    context = "";
    let whole = true;
    mirror = preview.mirror((message) => {
      if (!ports.holds()) { end(); return; }
      if (message.kind !== "render") { wire.send({ t: "assets", assets: message.assets } satisfies HostMessage); return; }
      // The page's pictures and links, once its edits have loaded.
      const page = preview.guestShown?.();
      const now: GuestContext | undefined = page && edits ? { path: page.path, ...edits.context(page.path) } : undefined;
      const json = now ? JSON.stringify(now) : "";
      if (now && json !== context) wire.send({ t: "context", context: now } satisfies HostMessage);
      context = json;
      const n = ++renders;
      if (page) shown.set(n, page);
      if (shown.size > GUEST_RENDERS_KEPT) shown.delete(shown.keys().next().value!);
      // A full page also covers receipts lost on the way out, including the answer to a retry.
      const results = whole ? Object.fromEntries(guests.map(({ id }) => [id, [...receipts.get(id) ?? []]])) : undefined;
      whole = false;
      wire.send({ t: "render", receipts: true, results, payload: message.payload, typed, colours: Object.fromEntries(guests.map((guest) => [guest.id, guest.colour])), n } satisfies HostMessage);
    }, end);
  };
  // A message counts only from a guest's own socket, as the relay names it: never from someone claiming their id.
  // A guest stays known while the relay holds their socket, though shown gone: their heartbeats wait behind a slow
  // upload, and the upload still counts (TOOLS-385).
  const guestOf = (sender: Sender) => sender.access === "guest"
    ? guests.find((guest) => guest.peer === sender.peer) ?? known.get(sender.peer)
    : undefined;
  const written = (message: Extract<GuestMessage, { t: "edit" }>, sender: Sender) => {
    const from = guestOf(sender);
    if (!from || !Number.isSafeInteger(message.seq) || message.seq <= 0) return;
    const { edit, seq } = message;
    const numbered = message.seen !== undefined || message.recover === true;
    const valid = edit && typeof message.session === "number" && typeof edit.path === "string" &&
      Array.isArray(edit.node) && edit.node.every(step => Number.isInteger(step) && step >= 0) &&
      typeof edit.before === "string" && typeof edit.after === "string" && edit.after.length <= 100_000;
    if (!numbered && !valid) return;
    writing = writing.then(async () => {
      if (ended || !ports.holds()) return;
      const preview = ports.preview();
      const results = receipts.get(from.id) ?? new Map<number, boolean>();
      const answer = (done: boolean) => {
        if (numbered) wire.send({ t: "receipt", to: from.id, seq, done } satisfies HostMessage);
        if (!done || message.recover) preview?.refresh();
      };
      if (numbered && seq <= (typed[from.id] ?? 0)) { answer(results.get(seq) === true); return; }
      const page = message.recover && numbered && message.seen !== undefined ? shown.get(message.seen) : undefined;
      const done = Boolean(valid && (!message.recover || page?.path === edit.path) && await preview?.guestTextEdit(
        { path: edit.path, node: edit.node, before: edit.before, after: edit.after, live: edit.live === true },
        `${from.id}:${message.session}`, page ? recoveryCheck(page.source, edit) : undefined));
      if (ended || !ports.holds()) return;
      typed[from.id] = Math.max(typed[from.id] ?? 0, seq);
      if (numbered) {
        results.set(seq, done);
        if (results.size > 256) results.delete(results.keys().next().value!);
        receipts.set(from.id, results);
      }
      answer(done);
    });
  };
  // A picture, link, crop, heading, size or bold change is written in turn with the typing, as this tab's own change
  // (its Undo here); the guest hears whether it was written, and why not. Anything the rules do not know is dropped
  // unanswered. A change made on a render this tab no longer keeps, or on another page, is not written.
  const changeWritten = (message: Extract<GuestMessage, { t: "change" }>, sender: Sender) => {
    const from = guestOf(sender), change = readGuestChange(message.change), ask = message.ask;
    if (!from || !change || !Number.isInteger(ask) || !Number.isInteger(message.seen)) return;
    const answer = (done: boolean, why?: string) => {
      if (ended || !ports.holds()) return;
      wire.send({ t: "answer", to: from.id, ask, done, ...why && !done ? { why: why.slice(0, GUEST_REASON_CHARS) } : {} } satisfies HostMessage);
    };
    writing = writing.then(async () => {
      if (ended || !ports.holds()) return;
      const holds = change.kind === "upload" ? heldRender.get(from.id) : undefined;
      const seen = shown.get(message.seen) ?? holds?.get(message.seen);
      holds?.delete(message.seen);
      const refused = () => wire.send({ t: "answer", to: from.id, ask, done: false } satisfies HostMessage);
      if (!seen) { refused(); return; }
      if (seen.path !== change.path) { answer(false, GUEST_OTHER_PAGE); return; }
      let held: GuestPageChange;
      if (change.kind === "upload") {
        let bytes: Uint8Array;
        try { bytes = Uint8Array.from(atob(change.data), (char) => char.charCodeAt(0)); } catch { refused(); return; }
        held = { kind: "upload", path: change.path, node: change.node, file: new File([bytes as Uint8Array<ArrayBuffer>], change.name, { type: change.type }) };
      } else held = change;
      // Written only to the page still on show, once the edits have loaded.
      if (ports.preview()?.guestShown?.()?.path !== change.path) { answer(false, GUEST_OTHER_PAGE); return; }
      const written = await loadEdits()
        .then((loaded) => !ended && ports.holds() && loaded ? loaded.change(held, seen.source) : undefined)
        .catch((error: unknown) => guestReason(error));
      answer(written === true, typeof written === "string" ? written : undefined);
    });
  };
  // The image popup on a guest's page reads the page's sources as Lex's tab holds them, when it opens.
  const sourcesAsked = (message: Extract<GuestMessage, { t: "sources" }>, sender: Sender) => {
    const path = ports.preview()?.guestShown?.()?.path;
    const from = guestOf(sender), sources = from && path && Number.isInteger(message.ask) ? edits?.sources(path) : undefined;
    if (from && sources && !ended) wire.send({ t: "sources", to: from.id, ask: message.ask, sources } satisfies HostMessage);
  };
  const renderHeld = (message: Extract<GuestMessage, { t: "hold" }>, sender: Sender) => {
    const from = guestOf(sender), page = Number.isInteger(message.seen) ? shown.get(message.seen) : undefined;
    if (!from || !page) return;
    const holds = heldRender.get(from.id) ?? new Map<number, { path: string; source: string }>();
    holds.set(message.seen, page);
    if (holds.size > GUEST_HOLDS_KEPT) holds.delete(holds.keys().next().value!);
    heldRender.set(from.id, holds);
  };
  // Thumbnails of some of the site's pictures, for a guest's picture panel.
  const picturesAsked = (message: Extract<GuestMessage, { t: "want" }>, sender: Sender) => {
    const from = guestOf(sender);
    if (!from || !ports.preview()?.guestShown?.() || !Array.isArray(message.paths)) return;
    const paths = message.paths.slice(0, GUEST_PICTURES_MAX).map(guestPicturePath).filter((path): path is string => Boolean(path));
    if (!paths.length) return;
    void loadEdits().then((loaded) => loaded?.pictures(paths) ?? {}).then((pictures) => {
      if (!ended && ports.holds() && Object.keys(pictures).length) wire.send({ t: "pictures", to: from.id, pictures } satisfies HostMessage);
    }, () => undefined);
  };
  // A caret counts only from a guest's own socket, as for their typing.
  const caretTold = (message: Extract<GuestMessage, { t: "caret" }>, sender: Sender) => {
    const from = guestOf(sender);
    const caret = guestCaret(message.caret);
    if (from && caret !== undefined && !ended) carets.guestCaret(from.id, caret);
  };
  // Whose sockets the relay holds; and each guest by their socket, for as long as the relay holds it.
  let members: ReadonlyMap<string, LiveAccess> = new Map();
  const known = new Map<string, SessionGuest>();
  const membersChanged = (now: ReadonlyMap<string, LiveAccess>) => {
    members = now;
    for (const peer of known.keys()) if (members.get(peer) !== "guest") known.delete(peer);
    for (const guest of guests) if (members.get(guest.peer) === "guest") known.set(guest.peer, guest);
  };
  const peersChanged = (peers: ReadonlyMap<string, LivePeer>) => {
    const next: SessionGuest[] = [];
    for (const [peer, at] of peers) {
      const state = at.state as SessionPresence | null | undefined;
      if (at.access !== "guest" || !state || typeof state.guest !== "string" || !LIVE_GUEST_ID.test(state.guest) || typeof state.name !== "string") continue;
      if (next.some((guest) => guest.id === state.guest)) continue;
      next.push({ id: state.guest, name: shownName(state.name, "guest"), colour: "", peer });
    }
    for (const guest of guests) if (!next.some((known) => known.id === guest.id)) colours.forget(guest.id);
    for (const guest of next) guest.colour = String(colours.colour(guest.id));
    const joined = next.some((guest) => !guests.some((known) => known.id === guest.id && known.peer === guest.peer));
    const same = next.length === guests.length && !joined;
    guests = next;
    for (const guest of guests) if (members.get(guest.peer) === "guest") known.set(guest.peer, guest);
    if (joined || !guests.length) sendWhole();
    if (!same) { carets.guestsChanged(); ports.changed({ guests }); }
  };

  const room: LiveRoom = openRoom({
    address: `/api/live/share?${new URLSearchParams({ repo: ports.repo, branch: ports.branch, session: token, host })}`,
    key,
    onMessage: (bytes, from) => wire.receive(bytes, from),
    onPeers: peersChanged,
    onMembers: membersChanged,
    // Back after a dropped socket: frames meanwhile may be lost, so every guest gets the whole page.
    onKey: () => { if (!ended) ports.dropped?.(false); sendWhole(); },
    onDropped: () => ports.dropped?.(true),
    onClosed: end,
  });
  room.setPresence({ name: ports.host } satisfies SessionPresence as JsonValue);
  // No room in time (a network that blocks the socket: it would go on trying): give up, so the menu offers Share again.
  let waited: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([room.ready(), new Promise<never>((_, fail) => {
      waited = setTimeout(() => fail(new Error("The session's room did not open.")), SHARE_WAIT_MS);
    })]);
  } catch (error) { end(); throw error; }
  finally { clearTimeout(waited); }
  return {
    link,
    /** Ends the session: guests' pages say so, and the link refuses. */
    stop: end,
  };
}

export type SyncedSession = Awaited<ReturnType<typeof startSharing>>;

/** After a disconnect, only the same place with the exact preceding words can take a missing letter.
 * Earlier letters may have changed the inside of the element since the render the guest saw. */
export function recoveryCheck(seen: string, edit: GuestTextEdit): NonNullable<Parameters<NativePreview["guestTextEdit"]>[2]> {
  return (now, locate) => {
    const old = locate(seen, edit.node), here = locate(now, edit.node);
    if (!old?.close || !here?.close || !sameGuestTag(seen, now, old.tag, here.tag)) return false;
    if (!sameGuestPlace(seen, now, edit.node, old.tag, here.tag)) return false;
    const plain = (value: string) => value.replace(/\u00a0/g, " ");
    return plain(sourceText(now.slice(here.tag.end, here.close.start)).text) === plain(edit.before);
  };
}
