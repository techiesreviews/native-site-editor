// Share preview's state in the editor (slice 35; CONTEXT.md "Preview link"): what the
// project menu shows, and the preview link of the site shown, which this tab serves
// whenever the editor is open on it. Loaded a moment after the first paint
// (src/preview-share.ts, the boot part); serving (src/preview-serve.ts) and the room
// load once a link is served.
//
// Share preview asks the Worker for a link (POST `/api/live/preview`), makes its
// room key and keeps both in this browser, per sign-in, repository and branch, until
// the link is turned off or ends (30 days): the key never reaches a server, so only
// this browser can serve that link. Turn preview off tells the Worker, which refuses
// the link from then on.

import type { SavedHead } from "./preview-serve";
import type { SiteFiles } from "./site-download";

/** What the menu shows: no link (or one being made), or the link, when it ends, how many visitors are on it, whether
 * this tab's room is reconnecting and whether it is being turned off. */
export type PreviewState = { on: false; starting?: true } | { on: true; link: string; ends: number; watching: number; reconnecting?: true; stopping?: true };
/** A link as this browser keeps it. `host`: this tab's proof (never in the link). */
interface KeptLink { token: string; host: string; key: string; ends: number; link: string }
/** The links this browser serves, by sign-in, repository and branch. */
const KEPT = "native-site-editor:preview-links";

/** An error with the refusal's HTTP status (401 signed out, 503 not set up). */
export class PreviewRefused extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
function readKept(): Record<string, KeptLink> {
  try {
    const value = JSON.parse(localStorage.getItem(KEPT) ?? "{}") as unknown;
    return value && typeof value === "object" ? value as Record<string, KeptLink> : {};
  } catch { return {}; }
}
function writeKept(change: (links: Record<string, KeptLink>) => void) {
  const links = readKept();
  change(links);
  // Links past their end go whenever the list is written.
  for (const [id, link] of Object.entries(links)) if (!(link.ends > Date.now())) delete links[id];
  try { localStorage.setItem(KEPT, JSON.stringify(links)); } catch { /* A private window keeps nothing: the link lasts while this tab does. */ }
}

async function post(path: string, body: unknown) {
  const response = await fetch(path, { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  if (response.ok) return response;
  const said = await response.json().catch(() => undefined) as { error?: unknown } | undefined;
  throw new PreviewRefused(typeof said?.error === "string" ? said.error : "The preview link could not be changed.", response.status);
}
/** The Worker mints a link for this signed-in tab: its token, this tab's proof, its address (without the key) and end. */
async function mintLink(repo: string, branch: string, site: string) {
  const body = await (await post("/api/live/preview", { repo, branch, site })).json() as { token?: unknown; host?: unknown; link?: unknown; ends?: unknown };
  if (typeof body.token !== "string" || typeof body.host !== "string" || typeof body.link !== "string" || typeof body.ends !== "number")
    throw new PreviewRefused("The preview link could not be made.", 502);
  return { token: body.token, host: body.host, link: body.link, ends: body.ends };
}
/** The Worker turns the link off: refused from now on. One already over counts as off. */
async function turnOff(repo: string, link: Pick<KeptLink, "token" | "host">) {
  try { await post(`/api/live/preview/off?${new URLSearchParams({ token: link.token })}`, { repo, host: link.host }); }
  catch (error) { if (!(error instanceof PreviewRefused && error.status === 410)) throw error; }
}

export interface PreviewSharePorts {
  /** The repository and branch shown while a site is open, the site's name and the login; none otherwise. */
  workspace(): { repo: string; branch: string; site: string; host: string } | undefined;
  /** Whether this editor has a preview Worker (the session's `previewLinks`). */
  enabled(): boolean;
  /** The site as last saved (src/site-loading.ts `nativeSavedFiles`): every visitor sees the same page. */
  files(): Promise<SiteFiles | undefined>;
  /** The save this tab holds and when it took it up (src/site-loading.ts `savedHead`). */
  saved?(): SavedHead | undefined;
  /** The page on show: where a visitor starts. */
  start(): string;
  /** Seams for tests. */
  mint?: typeof mintLink;
  off?: typeof turnOff;
  serve?: (ports: import("./preview-serve").ServePorts) => Promise<{ close(): void; late?: boolean }>;
}

/** Share preview for the site shown: the menu's state, and serving its link while the editor shows the site. */
export function createPreviewControl(ports: PreviewSharePorts) {
  const mint = ports.mint ?? mintLink, off = ports.off ?? turnOff;
  const serve = ports.serve ?? (async (serving) => (await import("./preview-serve")).servePreview(serving));
  let state: PreviewState = { on: false };
  const listeners = new Set<(state: PreviewState) => void>();
  const set = (next: PreviewState) => { state = next; for (const listener of [...listeners]) listener(state); };
  // The workspace whose link this tab serves (sign-in, repository, branch), and the serving itself.
  let shown: string | undefined;
  let serving: { close(): void } | undefined;
  let run = 0;
  // Each Share preview's own number: only the newest start may change the state it left.
  let starts = 0;
  const where = () => { const at = ports.enabled() ? ports.workspace() : undefined; return at?.host ? at : undefined; };
  const idOf = (at: { repo: string; branch: string; host: string }) => JSON.stringify([at.host.toLowerCase(), at.repo.toLowerCase(), at.branch]);
  // The links this tab made or served, as well: a browser that refuses to keep them (storage full, a strict private
  // window) still turns its link off on the server.
  const held = new Map<string, KeptLink>();
  const kept = (id: string) => { const link = readKept()[id] ?? held.get(id); return link && link.ends > Date.now() ? link : undefined; };
  const drop = (id: string) => { held.delete(id); writeKept((links) => { delete links[id]; }); };

  const stopServing = () => { run++; const open = serving; serving = undefined; open?.close(); };
  /** Serves `link` for workspace `id` until another opens, it is turned off, or the Worker refuses it. Resolves "ready"
   * once it is ready and still the current one, "late" when its room is still not open after the serving's wait (it
   * keeps trying, shown as reconnecting, unless `giveUpLate`: then it stops), "replaced" when a stop or another serving
   * took over on the way, or the status it failed with: the room's refusal (its HTTP status or close code), or 502 when
   * the room closed without one or could not be opened. */
  const startServing = (id: string, repo: string, link: KeptLink, giveUpLate = false): Promise<"ready" | "late" | "replaced" | number> => {
    stopServing();
    const mine = run;
    let failed: number | undefined;
    return (async () => {
      const raw = Uint8Array.from(atob(link.key.replaceAll("-", "+").replaceAll("_", "/")), (char) => char.charCodeAt(0));
      const key = await crypto.subtle.importKey("raw", raw, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
      const opened = await serve({
        address: `/api/live/preview?${new URLSearchParams({ token: link.token, repo, host: link.host })}`,
        key, start: () => ports.start(),
        // Only the site this link is for: while another shows (before the next sync), nothing is answered.
        files: async () => { const at = where(); return at && idOf(at) === id ? ports.files() : undefined; },
        saved: () => { const at = where(); return at && idOf(at) === id ? ports.saved?.() : undefined; },
        // Who watches, and the room dropping and coming back, for the link shown while this serving is the current one.
        visitors: (count) => { if (mine === run && shown === id && state.on && state.watching !== count) set({ ...state, watching: count }); },
        dropped: (down) => {
          if (mine !== run || shown !== id || !state.on || Boolean(state.reconnecting) === down) return;
          set({ ...state, reconnecting: down ? true : undefined });
        },
        closed: (why) => {
          if (mine !== run) return;
          // Closed, even before it was ready: a start still waiting for it must not say the link is on.
          failed = why ?? 502;
          run++;
          serving = undefined;
          // Turned off, ended or someone else's: this browser forgets it. Anything else ends with this tab's room.
          if (why === 400 || why === 403 || why === 410) { drop(id); if (shown === id) set({ on: false }); }
        },
      });
      if (mine !== run) { opened.close(); return failed ?? "replaced"; }
      serving = opened;
      if (!opened.late) return "ready" as const;
      // Stopped here, while this serving is surely the current one.
      if (giveUpLate) stopServing();
      return "late" as const;
    })().catch(() => (mine === run ? 502 : failed ?? "replaced"));
  };

  /** The link of the site shown is served, and another site's is not. */
  const sync = () => {
    const at = where();
    const id = at && idOf(at);
    if (id === shown) return;
    stopServing();
    shown = id;
    const link = id ? kept(id) : undefined;
    if (at && id && link) { held.set(id, link); set({ on: true, link: link.link, ends: link.ends, watching: 0 }); void startServing(id, at.repo, link); }
    else set({ on: false });
  };

  return {
    state: () => state,
    /** The workspace the state is about (sign-in, repository, branch), as of the last sync. */
    shown: () => shown,
    /** Whether Share preview shows: a preview Worker is set up and a site is shown, or a link is on. */
    available: () => state.on || where() !== undefined,
    /** Hears each change of state; returns the way to stop. */
    watch(listener: (state: PreviewState) => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    /** After a load or a paint. */
    sync,
    /** Share preview: makes a link for the site shown and serves it; resolves its address. Throws PreviewRefused. */
    async start(): Promise<string | undefined> {
      sync();
      if (state.on) return state.link;
      const at = where();
      if (!at || state.starting) return undefined;
      const id = idOf(at), mine = ++run, me = ++starts;
      set({ on: false, starting: true });
      try {
        const made = await mint(at.repo, at.branch, at.site);
        const key = b64u(crypto.getRandomValues(new Uint8Array(32)));
        const link: KeptLink = { token: made.token, host: made.host, key, ends: made.ends, link: `${made.link}#k=${key}` };
        if (mine !== run || shown !== id) { if (shown === id && me === starts) set({ on: false }); return undefined; }
        held.set(id, link);
        writeKept((links) => { links[id] = link; });
        // The link shows (and is copied) once this tab serves it, so whoever opens it at once finds it running; a room
        // still not open after the wait is given up, so a link nobody can open yet is never given out.
        const served = await startServing(id, at.repo, link, true);
        // Another project opened meanwhile: its own state stands (the link is kept for when this one shows again).
        if (shown !== id) return undefined;
        // Stopped, refused, closed or served again by a newer sync meanwhile: what that left stands, and only a link it
        // left on (and not being turned off) is reported.
        if (served !== "ready") {
          // A newer start owns the state (it may still be making its link): this one writes nothing.
          if (me !== starts) return undefined;
          // The state now, which another call may have set while this one waited (the cast undoes the narrowing from
          // the `starting` set above, which may still stand).
          const left = state as PreviewState;
          if (left.on) return left.stopping ? undefined : left.link;
          // A room closed before it was ready (or still not open after the wait, 504 below: a connection problem): the link nobody was given is not kept for a later sync to show, and the
          // server is told it is off now (a try only: with the link dropped from this browser, it cannot be turned off later).
          if (kept(id)?.token === link.token) { drop(id); void off(at.repo, link).catch(() => undefined); }
          set({ on: false });
          // The room could not be opened or refused the link: the menu's row says so from the status alone (signed
          // out, or try again); the message is not shown.
          if (served !== "replaced") throw new PreviewRefused("The preview link could not be served.", served === "late" ? 504 : served);
          return undefined;
        }
        set({ on: true, link: link.link, ends: link.ends, watching: 0 });
        return link.link;
      } catch (error) {
        if (mine === run) set({ on: false });
        // Another project opened (or a newer start began) while its link was being made: the menu's row shows that
        // project's state, never this start's failure.
        if (shown !== id || me !== starts) return undefined;
        throw error;
      }
    },
    /** Turn preview off: the link refuses from now on, and visitors' pages say so. Throws PreviewRefused. */
    async stop() {
      sync();
      const at = where();
      const id = at && idOf(at);
      const link = id ? kept(id) : undefined;
      if (!state.on || state.stopping) return;
      if (!at || !id || !link) { stopServing(); set({ on: false }); return; }
      set({ ...state, stopping: true });
      try { await off(at.repo, link); }
      catch (error) { if (shown === id && state.on) set({ ...state, stopping: undefined }); throw error; }
      drop(id);
      if (shown !== id) return;
      stopServing();
      set({ on: false });
    },
  };
}
