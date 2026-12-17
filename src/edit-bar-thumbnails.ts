// The guest edit bar's small copies of the site pictures (src/guest-edit-bar.ts): what Lex's tab sent,
// what was asked for, and which tiles are still waiting. A small copy asked for and never come (none
// could be made, or the message was lost) is asked for again later, while something waits.
import { GUEST_PICTURES_MAX } from "./live-session";

/** How long a picture asked for is given before it is asked for again. */
export const THUMBNAIL_WANT_MS = 15_000;

export interface EditBarThumbnailPorts {
  /** Ask Lex's tab for these pictures' small copies. */
  request(paths: string[]): void;
  now?: () => number;
  setInterval?: (fn: () => void, ms: number) => unknown;
  clearInterval?: (timer: unknown) => void;
}

export function createEditBarThumbnails(ports: EditBarThumbnailPorts) {
  const now = ports.now ?? Date.now;
  const setIntervalFn = ports.setInterval ?? ((fn: () => void, ms: number) => setInterval(fn, ms));
  const clearIntervalFn = ports.clearInterval ?? ((timer: unknown) => clearInterval(timer as ReturnType<typeof setInterval>));
  const kept = new Map<string, string>();
  const wanted = new Map<string, number>();
  const waiting = new Map<string, Set<(url: string | undefined) => void>>();
  let retry: unknown;

  /** Ask for the small copies not yet here and not asked for within THUMBNAIL_WANT_MS. */
  function want(paths: string[]) {
    const at = now();
    const missing = paths.filter((path) => !kept.has(path) && !(at - (wanted.get(path) ?? -Infinity) < THUMBNAIL_WANT_MS));
    for (let start = 0; start < missing.length; start += GUEST_PICTURES_MAX) {
      const batch = missing.slice(start, start + GUEST_PICTURES_MAX);
      batch.forEach((path) => wanted.set(path, at));
      ports.request(batch);
    }
  }

  return {
    /** Keep a tile's read open for a late copy; retry a lost request while it waits. */
    get: (path: string): Promise<string | undefined> => {
      const known = kept.get(path);
      if (known) return Promise.resolve(known);
      return new Promise<string | undefined>((resolve) => {
        const list = waiting.get(path) ?? new Set();
        waiting.set(path, list);
        const done = (url: string | undefined) => {
          list.delete(done);
          if (!list.size && waiting.get(path) === list) waiting.delete(path);
          if (!waiting.size && retry !== undefined) { clearIntervalFn(retry); retry = undefined; }
          resolve(url);
        };
        list.add(done);
        retry ??= setIntervalFn(() => want([...waiting.keys()]), THUMBNAIL_WANT_MS);
        want([path]);
      });
    },
    /** A small copy from Lex's tab: a data: image is kept; false when the address is not kept. */
    put: (path: string, url: string): boolean => {
      wanted.delete(path);
      if (typeof url !== "string" || !url.startsWith("data:image/")) return false;
      kept.set(path, url);
      for (const done of [...waiting.get(path) ?? []]) done(url);
      waiting.delete(path);
      return true;
    },
    want: (paths: string[]) => want(paths),
    /** Tiles still waiting for a small copy get none, and no more requests go out. */
    stop: () => {
      if (retry !== undefined) { clearIntervalFn(retry); retry = undefined; }
      for (const list of [...waiting.values()]) for (const done of [...list]) done(undefined);
    },
  };
}
