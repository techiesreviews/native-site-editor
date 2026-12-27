// Adding a starting site's files loads with setup. Existing drafts only need the byte store.
import type { DraftScope, SavedDraft } from "./drafts";
import type { DraftAccess } from "./file-changes";
import { formatBytes, gitBlobSha, holdUploadKey, uploadImageType, uploadKey, uploadProblem, WARN_IMAGE_BYTES, type UploadBytes } from "./uploads";

/** "My Photo (1).JPG" → "my-photo-1.jpg": letters, digits, - and _ only, lower case. */
export function uploadFileName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const dot = base.lastIndexOf(".");
  const stem = dot > 0 ? base.slice(0, dot) : base;
  const ext = dot > 0 ? base.slice(dot + 1) : "";
  const slug = (text: string) => text.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/[^a-z0-9_]+/g, "-").replace(/^-+|-+$/g, "");
  const cleanExt = slug(ext).replace(/[-_]/g, "");
  return `${slug(stem) || "file"}${cleanExt ? `.${cleanExt}` : ""}`;
}

/** Where `name` goes in `folder`: its slug, or with -2, -3… before the extension when that is taken. */
export async function uploadPath(folder: string, name: string, taken: (path: string) => boolean | Promise<boolean>): Promise<string> {
  const file = uploadFileName(name);
  const dir = folder.replace(/^\/+|\/+$/g, "");
  const at = (text: string) => (dir ? `${dir}/${text}` : text);
  if (!(await taken(at(file)))) return at(file);
  const dot = file.lastIndexOf(".");
  const stem = dot > 0 ? file.slice(0, dot) : file;
  const ext = dot > 0 ? file.slice(dot) : "";
  for (let n = 2; ; n++) if (!(await taken(at(`${stem}-${n}${ext}`)))) return at(`${stem}-${n}${ext}`);
}

/** A note for a file that uploads but is heavy for the web, or nothing. */
export function uploadWarning(file: { name: string; size: number }): string | undefined {
  if (uploadImageType(file.name) && file.size > WARN_IMAGE_BYTES)
    return `${file.name} is ${formatBytes(file.size)}, heavy for a web page; a smaller image loads faster.`;
}

export type UploadResult = { ok: true; path: string; warning?: string } | { ok: false; error: string };

/**
 * Adds `file` in `folder` as a new-file draft (its bytes stored first, so a
 * draft never points at bytes that are not there). `taken` says whether a
 * path already holds something; the upload never overwrites it.
 */
export async function addUpload(options: {
  drafts: DraftAccess;
  bytes: UploadBytes;
  scope: DraftScope;
  folder: string;
  file: Blob & { name: string };
  taken: (path: string) => boolean | Promise<boolean>;
  /** The file's name is its whole path, kept as it is (a starting point's images), not made a name of its own. */
  exact?: boolean;
  now?: number;
}): Promise<UploadResult> {
  const { file, scope } = options;
  const problem = uploadProblem(file);
  if (problem) return { ok: false, error: problem };
  const path = options.exact ? file.name : await uploadPath(options.folder, file.name, options.taken);
  const before = options.drafts.get(scope, path)?.updatedAt;
  const data = new Uint8Array(await file.arrayBuffer());
  const sha = await gitBlobSha(data);
  const type = file.type || uploadImageType(path) || "application/octet-stream";
  const key = uploadKey(scope, sha);
  // Kept from a sweep until its draft exists.
  const release = holdUploadKey(key);
  try {
    await release.ready;
    await options.bytes.put(key, new Blob([data], { type }));
  } catch {
    release();
    return { ok: false, error: `${file.name} could not be kept in this browser. Free some browser storage and try again.` };
  }
  // Something else was put at this path while the bytes were stored: it stays.
  if (options.drafts.get(scope, path)?.updatedAt !== before) {
    release();
    return { ok: false, error: `${path} changed while ${file.name} was being added, so it was left as it is. Try again.` };
  }
  const draft: SavedDraft = {
    account: scope.account, repoId: scope.repoId, repo: scope.repo, branch: scope.branch, version: 1,
    updatedAt: options.now ?? Date.now(), path, baseSha: null, original: "", content: "",
    sourceSha: sha, opaque: true, upload: { size: data.length, type },
  };
  let saved: boolean;
  try { saved = options.drafts.save(draft); }
  finally { release(); }
  if (!saved) {
    options.drafts.remove(scope, path);
    return { ok: false, error: `${file.name} could not be added to your drafts.` };
  }
  return { ok: true, path, warning: uploadWarning(file) };
}
