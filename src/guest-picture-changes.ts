// The picture changes a synced session guest's edit bar sends to Lex's tab (src/guest-edit-bar.ts): a dropped or
// chosen photo, a site picture chosen with Replace, and a crop. Each waits (a photo is read, Lex's page is asked
// for, his tab answers), so each takes its proof first: the render it was made on, taken before the first wait,
// and, after every wait, whether it may still be sent (the session open, the same picture selected on the page Lex
// shows). A change never names a render newer than the one it was made on, so Lex's tab can refuse it when the
// picture has moved since (src/guest-edits.ts). The bar reads Lex's page (`opening` calls the reads the bar passes it); nothing here reads a page's
// source.
import { GUEST_OTHER_PAGE, GUEST_UPLOAD_BYTES, guestPhoto, type GuestChange } from "./guest-changes";
import type { GuestMessage } from "./live-session";

export type GuestTarget = { path: string; node: number[] };

export interface GuestPictureChangesPorts {
  send(message: GuestMessage): void;
  /** Sends a change made on render `on` to Lex's tab: undefined once written, else why not. */
  write(change: GuestChange, on: number): Promise<string | undefined>;
  /** A photo's bytes, as base64. */
  read(file: File): Promise<string>;
  /** The picture's start tag at `target` on Lex's page now, as written. */
  tag(target: GuestTarget): Promise<string | undefined>;
  /** The site picture `target` shows on Lex's page now. */
  picture(target: GuestTarget): Promise<string | undefined>;
  /** The render the selection was last reported on. */
  seen(): number;
  /** The page Lex's editor shows. */
  page(): string | undefined;
  closed(): boolean;
  /** The selected element still is `target`, on the page Lex shows. */
  still(target: GuestTarget): boolean;
  /** Why a change for `target` can no longer be sent: Lex's editor shows another page, or the selection moved. */
  stale(target: GuestTarget): string | undefined;
}

const NOT_A_PHOTO = "Only a photo can be added here.";

export function createGuestPictureChanges(ports: GuestPictureChangesPorts) {
  /** Sends `file` for `target`, unless `cancelled` (the picker's Cancel) turned true while it was read, or `gone` (the
   * picker's picture no longer selected) says why it is no change any more. */
  async function upload(target: GuestTarget, file: File | undefined, on = ports.seen(), cancelled = () => false,
    gone = (at: GuestTarget): string | undefined => ports.page() !== at.path ? GUEST_OTHER_PAGE : undefined): Promise<string | undefined> {
    if (!file) return undefined;
    if (!guestPhoto(file.name, file.type)) return NOT_A_PHOTO;
    if (file.size > GUEST_UPLOAD_BYTES) return `That picture is over ${GUEST_UPLOAD_BYTES / 1024 / 1024} MB.`;
    // Lex's tab keeps the render the upload names while its bytes travel.
    ports.send({ t: "hold", seen: on });
    const data = await ports.read(file);
    if (ports.closed() || cancelled()) return undefined;
    const why = gone(target);
    if (why) return why;
    return await ports.write({ kind: "upload", ...target, name: file.name, type: file.type, data }, on);
  }

  /** Replace's choice in the Media picker: the guest's own `file` as an upload, else the site picture at `path`.
   * Resolves to "written", to "kept" when that picture is already there, or to undefined once `cancelled`; throws why
   * Lex's tab did not write it, or why it can no longer be sent. */
  async function choose(target: GuestTarget, path: string, file: File | undefined, cancelled: () => boolean): Promise<"written" | "kept" | undefined> {
    // The change names the render the choice was made on.
    const on = ports.seen();
    const check = () => { const why = ports.stale(target); if (why) throw new Error(why); };
    check();
    if (!file) {
      const now = await ports.picture(target).catch(() => undefined);
      if (cancelled()) return undefined;
      if (now === path) return "kept";
    }
    if (cancelled()) return undefined;
    check();
    const reason = file ? await upload(target, file, on, cancelled, (at) => ports.stale(at)) : await ports.write({ kind: "picture", ...target, file: path }, on);
    if (cancelled()) return undefined;
    if (reason) throw new Error(reason);
    return "written";
  }

  /** The picture as the image popup opens on it: the render is noted before Lex's page is `read`, so the page is
   * never older than the render a crop names. Undefined when the page has no picture at `target` (`tagIn` its start
   * tag in those files), or it is no longer selected once read. */
  async function opening<Files>(target: GuestTarget, read: () => Promise<Files | undefined>, tagIn: (files: Files, at: GuestTarget) => Promise<string | undefined>) {
    const seen = ports.seen();
    const files = await read();
    const tag = files === undefined ? undefined : await tagIn(files, target);
    return files !== undefined && tag !== undefined && ports.still(target) ? { seen, tag, files } : undefined;
  }

  /** A crop made in the image popup, which opened on render `opened.seen` with the picture's start tag `opened.tag`.
   * It names that render, or, while the same picture stays selected with the same tag on Lex's page now, the latest
   * render, taken before Lex's page is read: Lex's tab keeps only recent renders, and a change elsewhere meanwhile
   * keeps the crop. A picture replaced meanwhile makes Lex's tab refuse it. Resolves to why it was not written. */
  async function crop(target: GuestTarget, opened: { seen: number; tag: string }, edit: Extract<GuestChange, { kind: "crop" }>["edit"], recrop: boolean) {
    const latest = ports.seen();
    const on = latest === opened.seen || !ports.still(target) ? opened.seen : (await ports.tag(target)) === opened.tag ? latest : opened.seen;
    return ports.closed() ? undefined : await ports.write({ kind: "crop", ...target, edit, recrop }, on);
  }

  return { upload, choose, opening, crop };
}
