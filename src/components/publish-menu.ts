import { button, link, node } from "../ui/dom";
import { setIcon } from "../icons";
import { mountDropdown } from "./dropdown";
import { draftKey, draftStore, type DraftScope, type SavedDraft } from "../drafts";
import { EMPTY_COMMIT, type PublishFile, type PublishResult, type SaveAuthor } from "../../shared/types";
import { diffCounts } from "../text-diff";
import { CHANGE_WORDS, listChanges, publishFiles, type FileChange } from "../file-changes";
import { formatBytes, sendUploads, uploadBytes } from "../uploads";
import { deployStatus, onDeployStatus, setDeployStatus, type DeployStatus } from "../deploy-status";
import { saveAuthors, type SaveAuthors, type SentAuthors } from "../save-authors";
import { liveSaves } from "../live-saves";
import { AccountChanged, accountChanged, forAccount } from "../account-writes";
import { claimSave, forgetSaveFailure, saveFailure, saveRunning, saveWatched, stillPicked, watchSave, type SaveRun } from "../save-run";
import { lazyModule } from "../lazy-module";
import "./publish-menu.css";

// The comparison and its look load on first use: they stay out of the editor's boot.
const loadComparison = lazyModule(() => import("./publish-diff"));

// Paths a save was refused for, by draft key: GitHub changed them (or
// deleted them, `gone`) since their drafts began. Each is said until its
// draft is discarded or moves on from the blob it was sent with (kept over
// GitHub's version, kept as a new file, found equal to it).
const refused = new Map<string, { path: string; baseSha: string | null; gone: boolean }>();
function refusedIn(scope: DraftScope) {
  const store = draftStore();
  const out: { path: string; gone: boolean }[] = [];
  for (const [key, entry] of refused) {
    if (key !== draftKey(scope, entry.path)) continue;
    const draft = store.get(scope, entry.path);
    if (!draft || draft.baseSha !== entry.baseSha) refused.delete(key);
    else out.push(entry);
  }
  return out;
}
/** What the refused paths still waiting in `scope` need, or nothing. */
function refusedNotice(scope: DraftScope) {
  const waiting = refusedIn(scope);
  const changed = waiting.filter((entry) => !entry.gone).map((entry) => entry.path);
  const gone = waiting.filter((entry) => entry.gone).map((entry) => entry.path);
  if (!waiting.length) return "";
  return [
    changed.length ? `GitHub changed these files: ${changed.join(", ")}. Refresh and review the latest version before publishing.` : "",
    gone.length ? `GitHub deleted these files since your drafts began: ${gone.join(", ")}. Discard those drafts or keep them as new files in Publish.` : "",
    "Your drafts are kept.",
  ].filter(Boolean).join(" ");
}

export function createPublishMenu(options: {
  scope: DraftScope;
  currentPath: string;
  onPublished: (result: PublishResult, submitted: SavedDraft[]) => void;
  onExpired: () => void;
  /** The save was refused: another account is signed in than the one this menu's drafts belong to. */
  onAccountChanged?: (error: AccountChanged) => void;
  /** A save failed (`message`) with this menu gone or its panel closed, so the panel does not show it. */
  onFailedAway?: (message: string) => void;
  /** Asks to discard every draft of the branch. */
  onDiscardAll?: () => void;
  /** Restores a deletion or moves a renamed file back (the caller also puts back what went with it). */
  onDiscardChange?: (change: FileChange) => void;
  /** Whether the draft at `path` is an edit of a file GitHub deleted since it began: it cannot be saved as it is. */
  deletedUpstream?: (path: string) => boolean;
  /** Settles such a draft: Discard draft, or Keep as new file (`keep`). */
  onSettleDeleted?: (path: string, keep: boolean) => void;
  /** The branch's head as the tab last saw it, sent so a lagging GitHub read is not taken for it. */
  head?: () => string | undefined;
  /** GitHub refused some files as changed or deleted since their drafts began; resolves once that is looked into. */
  onRefused?: () => Promise<unknown>;
  /** A save starts; the returned function runs once it ended, after `onPublished` when it went through (ticket am-32). */
  saving?: () => () => void;
  /** The branch's drafts as Save sends them (the editor's draft store); the persisted ones by default. */
  drafts?: () => SavedDraft[];
  /** Who changed each file, named in the commit (src/save-authors.ts `saveAuthors` by default). */
  authors?: SaveAuthors;
}) {
  const drafts = options.drafts ?? (() => draftStore().list(options.scope));
  // Publish commits the selected changes to the branch in one go; hovering it shows them.
  const pendingText = "Publishing to GitHub…";
  const root = node("div", "publish-menu");
  const panel = node("div", "publish-menu__panel");
  panel.id = "publish-files";
  panel.setAttribute("aria-label", "Changes to publish");
  const trigger = node("button", "button primary publish-menu__trigger");
  trigger.type = "button";
  const more = node("button", "button primary publish-menu__more");
  more.type = "button";
  more.setAttribute("aria-label", "More publish actions");
  setIcon(more, "caret-down", 12);
  // The button names the progress of a publish, then its deploy
  // (deploy-status.ts), and goes back to Publish when it is done.
  const label = node("span", "publish-menu__label", "Publish");
  trigger.append(label);
  function showProgress(text: string) {
    label.textContent = text;
  }
  // The grand total of the selected changes, unfolding to the changes themselves.
  const total = node("details", "publish-menu__total");
  const totalSummary = node("summary", "publish-menu__total-summary");
  const list = node("div", "publish-menu__files");
  total.append(totalSummary, list);
  const message = node("p", "muted publish-menu__message");
  message.setAttribute("role", "status");
  panel.append(total, message);
  const discard = options.onDiscardAll ? button("Discard changes", () => {
    dropdown.close();
    more.focus();
    options.onDiscardAll?.();
  }, "button publish-menu__discard") : undefined;
  if (discard) {
    discard.title = "Discard every unsaved change on this branch";
    panel.append(node("hr", "publish-menu__separator"), discard);
  }
  root.append(trigger, more, panel);
  const dropdown = mountDropdown({ trigger, secondaryTrigger: more, anchorElement: root, align: "end", panel, anchor: "--publish-files", onClick: () => void send() });
  // Every change is selected unless it was unticked here.
  const unticked = new Set<string>();
  let records: FileChange[] = [];
  let listed = false, disposed = false;
  /** Whether a save of this branch is on its way, from this menu or another file's. */
  const pending = () => saveRunning(options.scope) !== undefined;
  // The deploy of this repository's last save, if one is shown, and whether the message says it.
  let deploy: DeployStatus | undefined;
  let showingDeploy = false;
  const selected = (change: FileChange) =>
    !gone(change) && !unticked.has(change.path) && !(change.from !== undefined && unticked.has(change.from));
  function refresh(resetMessage = true) {
    // What a save on its way takes stays listed as it was.
    if (pending() && listed) return showState();
    listed = true;
    records = listChanges(drafts());
    list.replaceChildren();
    for (const change of records) {
      const label = node("label", "publish-menu__file");
      const checkbox = node("input"); checkbox.type = "checkbox";
      // A rename is selected as a whole, by its new path or its old one.
      checkbox.checked = selected(change);
      // An edit of a file GitHub deleted waits until it is settled; the rest can be saved.
      checkbox.disabled = gone(change);
      checkbox.addEventListener("change", () => {
        if (checkbox.checked) { unticked.delete(change.path); if (change.from) unticked.delete(change.from); }
        else unticked.add(change.path);
        updateTotal();
      });
      const status = node("span", `publish-menu__status is-${change.kind}`);
      status.title = CHANGE_WORDS[change.kind];
      const letter = node("span", "", change.kind);
      letter.setAttribute("aria-hidden", "true");
      status.append(letter, node("span", "sr-only", `${CHANGE_WORDS[change.kind]}:`));
      const name = node("span", "publish-menu__path", change.from ? `${change.from} → ${change.path}` : change.path);
      label.append(checkbox, status, name);
      list.append(label, changes(change));
    }
    updateTotal();
    // Nothing left to save again: the failure has been shown, and goes.
    if (resetMessage && !records.length) forgetSaveFailure(options.scope);
    // A refusal is said until every file it named is settled, another failure until the next save.
    const waiting = refusedNotice(options.scope), notice = waiting || saveFailure(options.scope);
    if (notice) message.textContent = notice;
    else if (resetMessage || refusing || showingDeploy || message.textContent === pendingText) showDeploy();
    refusing = Boolean(waiting);
    showState();
  }
  function showState() {
    const progress = saveRunning(options.scope);
    if (progress !== undefined) {
      lock();
      message.textContent = pendingText;
      showingDeploy = false;
      showProgress(progress);
      delete trigger.dataset.state;
      return;
    }
    trigger.disabled = records.length === 0;
    if (discard) discard.disabled = records.length === 0;
    // Nothing to publish, discard or read: the caret fades with Publish.
    more.disabled = records.length === 0 && !deploy;
    const word = !deploy || records.length ? "Publish"
      : deploy.state === "saved" ? "Saved"
      : deploy.state === "building" ? "Deploying…"
      : deploy.state === "live" ? "Published"
      : "Deploy failed";
    showProgress(word);
    if (word === "Publish") delete trigger.dataset.state;
    else trigger.dataset.state = deploy!.state;
  }
  // The menu says what the button does and links to where to look.
  function showDeploy() {
    showingDeploy = Boolean(deploy);
    if (!deploy) { message.textContent = ""; return; }
    const words = deploy.state === "saved" ? "Saved to GitHub."
      : deploy.state === "building" ? "Saved to GitHub. Deploying…"
      : deploy.state === "live" ? "Published."
      : "The deploy failed; the site was not updated.";
    const to = link(deploy.link.text, deploy.link.href, "text-link");
    to.target = "_blank"; to.rel = "noopener noreferrer";
    to.setAttribute("aria-label", deploy.link.name);
    message.replaceChildren(node("span", "", `${words} `), to);
    if (deploy.note) message.append(node("span", "", ` ${deploy.note}`));
  }
  let refusing = false;
  // The text a change compares, GitHub's before the draft's; none for a
  // deletion, an upload, a copy or a rename with no other edit.
  function comparison(change: FileChange) {
    const [draft] = change.drafts;
    if (gone(change) || change.kind === "D" || draft.opaque || draft.upload) return null;
    if (change.kind === "R" && draft.content === draft.original) return null;
    return { before: draft.baseSha === null ? "" : draft.original, after: draft.content };
  }
  function updateTotal() {
    const chosen = records.filter(selected);
    let added = 0, removed = 0;
    for (const change of chosen) {
      const text = comparison(change);
      if (!text) continue;
      const counts = diffCounts(text.before, text.after);
      added += counts.added; removed += counts.deleted;
    }
    const n = chosen.length;
    const changesWord = `${n} ${n === 1 ? "change" : "changes"}`;
    totalSummary.textContent = `${n === records.length ? `All ${changesWord}` : `${changesWord} of ${records.length}`} · ${added} added, ${removed} removed`;
    total.hidden = records.length === 0;
    trigger.title = n ? `Publish ${changesWord} to ${options.scope.branch}` : "Nothing selected to publish";
  }
  const gone = (change: FileChange) => change.kind === "M" && Boolean(options.deletedUpstream?.(change.path));
  // What the commit would change in a file, as counts; the button opens the
  // comparison, so a stray edit is seen before it reaches the branch. A
  // deletion and a rename say so, with Restore or Move back; an edit of a
  // file GitHub deleted, with Discard draft and Keep as new file.
  function changes(change: FileChange) {
    const row = node("div", "publish-menu__changes");
    const [draft] = change.drafts;
    if (gone(change)) {
      row.append(node("span", "publish-menu__note", "Deleted on GitHub"));
      if (options.onSettleDeleted) {
        row.append(
          discardButton("Discard draft", `Discard the draft of ${change.path}`, () => options.onSettleDeleted?.(change.path, false)),
          discardButton("Keep as new file", `Keep ${change.path} as a new file`, () => options.onSettleDeleted?.(change.path, true)),
        );
      }
      return row;
    }
    if (change.kind === "D") {
      row.append(node("span", "publish-menu__note", "Deleted"));
      if (options.onDiscardChange) row.append(discardButton("Restore", `Restore ${change.path}`, () => options.onDiscardChange?.(change)));
      return row;
    }
    if (change.kind === "R") {
      const edited = !draft.opaque && draft.content !== draft.original;
      if (edited) row.append(showButton(change.path, draft.original, draft.content));
      else row.append(node("span", "publish-menu__note", "Renamed, no other changes"));
      if (options.onDiscardChange) row.append(discardButton("Move back", `Move ${change.path} back to ${change.from}`, () => options.onDiscardChange?.(change)));
      return row;
    }
    const isNew = draft.baseSha === null;
    if (isNew && draft.upload) {
      row.append(node("span", "publish-menu__note", `Uploaded, ${formatBytes(draft.upload.size)}`));
      if (options.onDiscardChange) row.append(discardButton("Discard", `Discard ${change.path}`, () => options.onDiscardChange?.(change)));
      return row;
    }
    if (isNew && draft.opaque) {
      row.append(node("span", "publish-menu__note", "New file, a copy"));
      return row;
    }
    row.append(showButton(draft.path, isNew ? "" : draft.original, draft.content, isNew));
    if (options.onDiscardChange) row.append(discardButton("Discard", `Discard the changes to ${change.path}`, () => options.onDiscardChange?.(change)));
    return row;
  }
  function showButton(path: string, before: string, after: string, isNew = false) {
    const { added, deleted } = diffCounts(before, after);
    const summary = isNew ? `New file, ${after.split("\n").length} lines` : `${added} added, ${deleted} removed`;
    const show = button(summary, () => void openComparison(path, before, after, show), "publish-menu__show-changes");
    show.setAttribute("aria-label", `${summary}. Show changes in ${path}`);
    show.setAttribute("aria-haspopup", "dialog");
    show.dataset.path = path;
    return show;
  }
  function discardButton(text: string, label: string, run: () => void) {
    const discard = button(text, () => {
      run();
      refresh(false);
      // A refusal still waiting on other files stays said.
      if (!refusing) message.textContent = `${label}: done.`;
    }, "publish-menu__show-changes publish-menu__discard");
    discard.setAttribute("aria-label", label);
    return discard;
  }
  // The comparison dialog lives inside the panel, so the panel (an auto
  // popover) is its popover ancestor and stays open while the modal shows.
  const dialog = node("dialog", "publish-diff");
  dialog.setAttribute("aria-labelledby", "publish-diff-title");
  const dialogTitle = node("h2", "publish-diff__title");
  dialogTitle.id = "publish-diff-title";
  const dialogBody = node("div", "publish-diff__body");
  const closeDialog = button("Close", () => dialog.close(), "button secondary");
  const dialogHeader = node("header", "publish-diff__header");
  dialogHeader.append(dialogTitle, closeDialog);
  dialog.append(dialogHeader, dialogBody);
  panel.append(dialog);
  let opener: HTMLButtonElement | null = null;
  // Escape closes the dialog only; the dropdown would otherwise close the panel too.
  dialog.addEventListener("keydown", event => { if (event.key === "Escape") event.stopPropagation(); });
  dialog.addEventListener("click", event => {
    if (event.target !== dialog) return;
    const box = dialog.getBoundingClientRect();
    if (event.clientX < box.left || event.clientX > box.right || event.clientY < box.top || event.clientY > box.bottom) dialog.close();
  });
  dialog.addEventListener("close", () => {
    dialogBody.replaceChildren();
    // The list may have been rebuilt meanwhile: fall back to the same file's button.
    const target = opener?.isConnected ? opener
      : [...list.querySelectorAll<HTMLButtonElement>(".publish-menu__show-changes")].find(item => item.dataset.path === opener?.dataset.path);
    opener = null;
    target?.focus();
  });
  async function openComparison(path: string, before: string, after: string, from: HTMLButtonElement) {
    // The menu closed or its list changed while the comparison loaded: it no longer opens, nor says anything.
    const stale = () => disposed || !from.isConnected || !panel.matches(":popover-open");
    let view: Awaited<ReturnType<typeof loadComparison>>;
    try {
      view = await loadComparison();
    } catch {
      if (!stale()) message.textContent = "Couldn't open the comparison. Try again.";
      return;
    }
    if (stale()) return;
    const { splitView, unifiedView } = view;
    opener = from;
    dialogTitle.textContent = path;
    dialogBody.replaceChildren(splitView(before, after), unifiedView(before, after));
    dialog.showModal();
    dialogBody.scrollTop = 0;
  }
  /** While a save is on its way, what it takes can't be changed; `refresh` opens it again. */
  function lock() {
    trigger.disabled = true;
    panel.querySelectorAll<HTMLInputElement | HTMLButtonElement>("input, .publish-menu__discard").forEach(control => control.disabled = true);
  }
  /** Says a failure where the user is when this menu's panel does not show it. */
  function tellAway(text: string) {
    if (disposed || !dropdown.isOpen()) options.onFailedAway?.(text);
  }
  async function send() {
    if (pending()) return;
    // The files and renames chosen now are what goes out, with their newest content; nothing that comes later is added.
    const picked = listChanges(drafts()).filter(selected);
    if (!picked.length) { refresh(false); message.textContent = "Nothing selected to publish."; return; }
    const run = claimSave(options.scope, "Publishing…");
    if (!run) return;
    let failed: string | undefined;
    try {
      // A page just opened again catches up with its live room first (at most about 5 s; Lex's choice A, ticket am-59), so
      // the room's copy notes the save; the button says so meanwhile. The drafts are read after: catching up can change them.
      const wait = liveSaves.ready?.(options.scope, picked.flatMap(change => change.drafts).map(draft => draft.path));
      if (wait) {
        run.progress("Catching up…");
        await wait;
        run.progress("Publishing…");
      }
      const chosen = stillPicked(picked, listChanges(drafts()), gone);
      if (!chosen) throw new Error("The files you chose were moved, deleted or replaced before they were sent. Nothing was published: check the changes, then publish again.");
      if (!chosen.length) throw new Error("Nothing was published: the files you chose have no changes left.");
      const settled = options.saving?.();
      try { await publish(run, chosen); }
      finally { settled?.(); }
    } catch (error) {
      if ((error as { status?: number }).status === 401) options.onExpired();
      else {
        failed = error instanceof Error ? error.message : "Publishing failed. Your drafts are kept.";
        if (error instanceof AccountChanged) options.onAccountChanged?.(error);
        else tellAway(failed);
      }
    } finally {
      run.end(failed);
    }
  }
  /** Sends the changes `chosen`; throws what went wrong. A session that ended and files GitHub refused are said on the way. */
  async function publish(run: SaveRun, chosen: FileChange[]) {
    const submitted: SavedDraft[] = chosen.flatMap(change => change.drafts);
    // Uploaded files go up first; the button says so, then goes back to saving.
    const upload = async (blob: Blob, sha: string) => {
      run.progress("Uploading…");
      try { return await postUpload(options.scope.account, options.scope.repo, blob, sha); }
      finally { run.progress("Publishing…"); }
    };
    // One commit of `files` on top of `base`; resolves to nothing when the
    // session expired or GitHub changed files (said in the menu).
    async function post(files: PublishFile[], base: string | undefined, authors: SaveAuthor[]): Promise<PublishResult | undefined> {
      // A page typed on together notes the save in its live room's copy, and the commit names that copy (ticket am-59):
      // the others in the room then take the commit as the room's own save, not as an outside change.
      const liveCopies = liveSaves.note?.(options.scope, files) ?? [];
      // Gzipped, a commit of many pages stays a small request.
      const body = await gzip(JSON.stringify({ branch: options.scope.branch, ...(base ? { head: base } : {}), files, ...(authors.length ? { authors } : {}), liveCopies }));
      const response = await fetch(`/api/publish?${new URLSearchParams({ repo: options.scope.repo })}`, {
        method: "POST", credentials: "same-origin",
        headers: { "Content-Type": "application/json", "Content-Encoding": "gzip", ...forAccount(options.scope.account) },
        body,
      });
      if (response.status === 401) { options.onExpired(); return undefined; }
      const data = await response.json();
      if (response.status === 409 && Array.isArray(data.conflicts) && data.conflicts.length) {
        const gone = new Set<string>(Array.isArray(data.gone) ? data.gone : []);
        for (const path of data.conflicts as string[]) {
          const sent = submitted.find((draft) => draft.path === path);
          if (sent) refused.set(draftKey(options.scope, path), { path, baseSha: sent.baseSha, gone: gone.has(path) });
        }
        // A refused file can settle by itself (the newer commit folds in): only what still waits after that is told away.
        void Promise.resolve(options.onRefused?.()).catch(() => undefined).then(() => {
          const notice = refusedNotice(options.scope);
          if (notice) tellAway(notice);
        });
        if (refusedNotice(options.scope)) return undefined;
      }
      if (!response.ok) throw accountChanged(data, options.scope.account) ?? new Error(data.error ?? "Publishing failed. Your drafts are kept.");
      return data as PublishResult;
    }
    const head = options.head?.();
    // Everyone else whose changes these files carry is named in the commit (ticket am-26); once saved, those names go.
    // A commit names only the authors of the files it holds.
    const names = options.authors ?? saveAuthors();
    const gather = (drafts: SavedDraft[]) =>
      names.collect(drafts.map((draft) => ({ key: draftKey(options.scope, draft.path), baseSha: draft.baseSha })), options.scope.account);
    const settle = (result: PublishResult, sent: SentAuthors) =>
      names.settle(sent, new Map(result.files.map((file) => [draftKey(options.scope, file.path), file.sha])));
    const files = publishFiles(chosen);
    let data: PublishResult | undefined;
    if (head === EMPTY_COMMIT) {
      // An empty repository: GitHub makes its first commit from one text
      // file (worker/publish.ts), the home page when it is chosen; the
      // rest, uploads included, follow on top of it.
      const first =
        files.find((file) => file.path === "index.html" && !file.sha && !file.delete) ??
        files.find((file) => !file.sha && !file.delete && file.baseSha === null);
      if (!first) throw new Error("The first save to an empty repository needs a new text file, such as index.html. Select one too.");
      const saved = chosen.filter((change) => change.path === first.path).flatMap((change) => change.drafts);
      const firstNames = await gather(saved);
      const started = await post([first], head, firstNames.authors);
      if (!started) return;
      const rest = files.filter((file) => file !== first);
      // When the rest is not saved, the first commit stands: its file is GitHub's now.
      const keepFirst = () => {
        settle(started, firstNames.sent);
        options.onPublished(started, saved);
      };
      if (!rest.length) { settle(started, firstNames.sent); data = started; }
      else {
        try {
          await sendUploads(uploadBytes(), options.scope, submitted, upload);
          const restNames = await gather(submitted.filter((draft) => !saved.includes(draft)));
          const after = await post(rest, started.commit, restNames.authors);
          if (!after) { keepFirst(); return; }
          settle(started, firstNames.sent);
          settle(after, restNames.sent);
          data = { ...after, files: [...started.files, ...after.files], deleted: after.deleted ?? [] };
        } catch (error) {
          keepFirst();
          throw error;
        }
      }
    } else {
      // Uploaded files become GitHub blobs first; the commit names them.
      const { authors, sent } = await gather(submitted);
      await sendUploads(uploadBytes(), options.scope, submitted, upload);
      data = await post(files, head, authors);
      if (!data) return;
      settle(data, sent);
    }
    // Reconcile even if the user navigated away while the request was in flight.
    options.onPublished(data as PublishResult, submitted);
    // Another file's menu says it when this one is gone.
    if (disposed && !saveWatched(options.scope)) return;
    // Following the deploy (site-actions.ts) took over the status; else it is just Saved.
    if (deployStatus()?.commit !== data.commit)
      setDeployStatus({
        repo: options.scope.repo, commit: data.commit, state: "saved", final: true,
        link: { text: "View commit ↗", href: data.url, name: "View the commit on GitHub" },
      });
    if (!disposed) showDeploy();
  }
  trigger.addEventListener("pointerenter", () => refresh());
  trigger.addEventListener("focus", () => refresh());
  // Native toggle fires after shared hover/click handling; do not rebuild during a publish.
  panel.addEventListener("beforetoggle", event => { if ((event as ToggleEvent).newState === "open") refresh(); });
  // Disabled with nothing to publish, the button opens no menu; while a
  // deploy shows, hovering it still does, for the link to watch it.
  root.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse" && trigger.disabled && !pending() && deploy) dropdown.open(true);
  });
  root.addEventListener("pointerleave", () => { if (trigger.disabled) dropdown.scheduleClose(); });
  const unfollow = onDeployStatus((status) => {
    deploy = status?.repo === options.scope.repo ? status : undefined;
    // Each check of the deploy says it again: the list of changes stays as it is.
    if (!pending() && (showingDeploy || !message.textContent)) showDeploy();
    showState();
  });
  const unwatch = watchSave(options.scope, () => refresh(false));
  refresh();
  return { root, refresh, destroy() { disposed = true; unfollow(); unwatch(); if (dialog.open) dialog.close(); dropdown.destroy(); } };
}

/** POSTs an upload's bytes to the worker as `account`; resolves to the blob SHA. */
async function postUpload(account: string, repo: string, blob: Blob, sha: string): Promise<string> {
  const response = await fetch(`/api/blob?${new URLSearchParams({ repo, sha })}`, {
    method: "POST",
    credentials: "same-origin",
    headers: { "Content-Type": "application/octet-stream", ...forAccount(account) },
    body: blob,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw accountChanged(data, account) ?? Object.assign(new Error(data.error ?? "The upload failed. Your drafts are kept."), { status: response.status });
  return data.sha;
}

/** Text as gzip bytes. */
export function gzip(text: string): Promise<Blob> {
  return new Response(new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"))).blob();
}
