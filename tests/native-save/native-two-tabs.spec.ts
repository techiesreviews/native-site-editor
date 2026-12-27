import { expect, test, type Page } from "@playwright/test";
import { openEditor } from "../support/scenarios";

import { storedDraft } from "./drafts";
import { publishButton } from "./publish";
const scope = { account: "native-demo-user", repoId: 501, repo: "native-demo-user/native-demo", branch: "main" };
const path = "images/tabs.png";

async function tabs(page: Page, baseURL?: string) {
  const other = await page.context().newPage();
  await openEditor(page, baseURL);
  await openEditor(other, baseURL);
  return other;
}

async function sweep(page: Page) {
  return page.evaluate(async scope => {
    const { uploadBytes, sweepUploads } = await import("/src/uploads.ts");
    await sweepUploads(uploadBytes(), scope, []);
    return uploadBytes().keys();
  }, scope);
}

test("another tab's sweep respects staging, Undo, stored drafts and closing the holder", async ({ page, baseURL }) => {
  const other = await tabs(page, baseURL);
  const key = await page.evaluate(async ({ scope, path }) => {
    const { uploadBytes, uploadKey, holdUploadKey, gitBlobSha } = await import("/src/uploads.ts");
    const { draftStore } = await import("/src/drafts.ts");
    const bytes = new Uint8Array([1, 2, 3]), sourceSha = await gitBlobSha(bytes);
    const key = uploadKey(scope, sourceSha);
    const release = holdUploadKey(key);
    await uploadBytes().put(key, new Blob([bytes]));
    Object.assign(window, { finishUpload: async () => {
      draftStore().save({ ...scope, path, sourceSha, version: 1, original: "", content: "", updatedAt: Date.now(),
        baseSha: null, opaque: true, upload: { size: 3, type: "image/png" } });
      await draftStore().flush();
      release();
    } });
    return key;
  }, { scope, path });
  expect(await sweep(other)).toContain(key);
  await page.evaluate(() => (window as Window & { finishUpload(): Promise<void> }).finishUpload());
  expect(await sweep(other)).toContain(key);
  await page.evaluate(async ({ scope, path }) => {
    const { holdUploadDrafts } = await import("/src/uploads.ts");
    const store = (await import("/src/drafts.ts")).draftStore();
    Object.assign(window, { releaseHistory: holdUploadDrafts(scope, store.list(scope)) });
    store.remove(scope, path);
    await store.flush();
  }, { scope, path });
  expect(await sweep(other)).toContain(key);
  await page.close();
  await expect.poll(() => sweep(other)).not.toContain(key);
});

async function replace(page: Page, contents: string) {
  return page.evaluate(async ({ scope, path, contents }) => {
    const { uploadBytes, uploadKey, gitBlobSha } = await import("/src/uploads.ts");
    const { draftStore } = await import("/src/drafts.ts");
    const { refreshDrafts } = await import("/src/components/source-editor.ts");
    const bytes = new TextEncoder().encode(contents), sourceSha = await gitBlobSha(bytes);
    await uploadBytes().put(uploadKey(scope, sourceSha), new Blob([bytes]));
    draftStore().save({ ...scope, path, sourceSha, version: 1, original: "", content: "", updatedAt: Date.now(),
      baseSha: null, opaque: true, upload: { size: bytes.length, type: "image/png" } });
    await draftStore().flush();
    refreshDrafts();
    return sourceSha;
  }, { scope, path, contents });
}

test("a late Publish reply keeps the picture another tab put at the same path", async ({ page, baseURL }) => {
  const other = await tabs(page, baseURL);
  const first = await replace(page, "first");
  const release = Promise.withResolvers<void>(), sent = Promise.withResolvers<void>();
  await page.route("**/api/publish?*", async route => {
    sent.resolve();
    await release.promise;
    await route.continue();
  });
  let second: string;
  try {
    await publishButton(page).click();
    await sent.promise;
    second = await replace(other, "second");
    await expect.poll(() => page.evaluate(async ({ scope, path }) =>
      (await import("/src/drafts.ts")).draftStore().get(scope, path)?.sourceSha, { scope, path })).toBe(second);
  } finally { release.resolve(); }
  await expect.poll(async () => (await storedDraft(page, path))?.baseSha).toBe(first);
  expect((await storedDraft(page, path))?.sourceSha).toBe(second);
  expect(await sweep(other)).toContain(JSON.stringify([scope.account, scope.repoId, scope.branch, second]));
});

test("closing a tab keeps the newer draft and offers the last words in the existing review", async ({ page, baseURL }) => {
  const other = await tabs(page, baseURL);
  const original = await (await page.request.get(`${baseURL}/__demo/file?path=index.html`)).text();
  const file = { ...scope, path: "index.html", original, version: 1 as const };
  const write = (tab: Page, words: string, pending: boolean) => tab.evaluate(async ({ file, words, pending }) => {
    const { draftStore } = await import("/src/drafts.ts");
    const { gitBlobSha } = await import("/src/uploads.ts");
    const store = draftStore(), baseSha = await gitBlobSha(new TextEncoder().encode(file.original));
    // Keep the first write pending until the real pagehide, even on a busy test machine.
    if (pending) {
      const flush = store.flush.bind(store);
      store.flush = (leaving?: boolean) => leaving ? flush(true) : Promise.resolve();
    }
    store.save({ ...file, baseSha, content: words + "\n" + file.original, updatedAt: Date.now() });
    if (!pending) await store.flush();
  }, { file, words, pending });
  await write(page, "<!-- last words -->", true);
  await write(other, "<!-- newer words -->", false);
  await page.close({ runBeforeUnload: true });
  await expect.poll(() => page.isClosed()).toBe(true);
  await other.reload();
  const bar = other.locator("#content .code-editor__conflict");
  await expect(bar).toContainText("Another tab left a different draft.");
  expect((await storedDraft(other, file.path))?.content).toContain("newer words");
  await bar.getByRole("button", { name: "Review other draft" }).click();
  await expect(other.locator(".monaco-diff-editor .original .view-lines").first()).toContainText("last words");
  await bar.getByRole("button", { name: "Keep my draft over this version" }).click();
  await expect(bar).toBeHidden();
  await other.reload();
  await expect(other.locator("#current-page")).toHaveAttribute("data-path", file.path);
  await expect(bar).toBeHidden();
  expect((await storedDraft(other, file.path))?.content).toContain("newer words");
});

test("only a closing copy owns the bytes until a newer discard settles it", async ({ page, baseURL }) => {
  const other = await tabs(page, baseURL);
  const key = await page.evaluate(async ({ scope, path }) => {
    const { uploadBytes, uploadKey, gitBlobSha } = await import("/src/uploads.ts");
    const { DraftStore, indexedDbDrafts } = await import("/src/drafts.ts");
    const store = new DraftStore(localStorage, indexedDbDrafts());
    await store.load(scope.account, () => import("/src/drafts-recovery.ts"));
    const bytes = new Uint8Array([5, 6, 7]), sourceSha = await gitBlobSha(bytes);
    const key = uploadKey(scope, sourceSha);
    await uploadBytes().put(key, new Blob([bytes]));
    store.save({ ...scope, path, sourceSha, version: 1, original: "", content: "", updatedAt: Date.now(),
      baseSha: null, opaque: true, upload: { size: 3, type: "image/png" } });
    await store.flush(true);
    return key;
  }, { scope, path });
  await page.close();
  expect(await storedDraft(other, path)).toBeUndefined();
  expect(await sweep(other)).toContain(key);
  await other.evaluate(async ({ scope, path }) => {
    const store = (await import("/src/drafts.ts")).draftStore();
    store.remove(scope, path);
    await store.flush();
  }, { scope, path });
  await other.reload();
  await expect(other.locator("#current-page")).toHaveAttribute("data-path", "index.html");
  await expect.poll(() => sweep(other)).not.toContain(key);
  expect(await storedDraft(other, path)).toBeUndefined();
});

test("a damaged legacy draft protects bytes without stopping cleanup", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  const result = await page.evaluate(async scope => {
    const { draftKey } = await import("/src/drafts.ts");
    const { uploadBytes, uploadKey, sweepUploads } = await import("/src/uploads.ts");
    const keys = ["b", "c"].map(letter => uploadKey(scope, letter.repeat(40)));
    const broken = draftKey(scope, "broken.png"), bytes = uploadBytes();
    for (const key of keys) await bytes.put(key, new Blob(["bytes"]));
    localStorage.setItem(broken, "{");
    let reads = 0;
    const get = Object.getOwnPropertyDescriptor(Storage.prototype, "getItem")!.value as (key: string) => string | null;
    Storage.prototype.getItem = function (key) {
      if (key === broken) reads++;
      return get.call(this, key);
    };
    try {
      await sweepUploads(bytes, scope, []);
      return { reads, kept: (await bytes.keys()).filter(key => keys.includes(key)).length };
    } finally { Storage.prototype.getItem = get; localStorage.removeItem(broken); }
  }, scope);
  expect(result.kept).toBe(2);
  expect(result.reads).toBeGreaterThanOrEqual(2);
});

test("review without a local draft can dismiss the closing tab's words", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await page.evaluate(async scope => {
    const { DraftStore, indexedDbDrafts } = await import("/src/drafts.ts");
    const store = new DraftStore(localStorage, indexedDbDrafts());
    await store.load(scope.account, () => import("/src/drafts-recovery.ts"));
    store.save({ ...scope, path: "index.html", version: 1, baseSha: "a".repeat(40),
      original: "old", content: "closing", updatedAt: Date.now() });
    await store.flush(true);
  }, scope);
  await page.evaluate(async scope => {
    const { draftStore } = await import("/src/drafts.ts");
    draftStore().remove(scope, "index.html");
    await draftStore().flush();
  }, scope);
  await page.reload();
  const bar = page.locator("#content .code-editor__conflict");
  await bar.getByRole("button", { name: "Review other draft" }).click();
  await bar.getByRole("button", { name: "Dismiss other tab's draft" }).click();
  await expect(bar).toBeHidden();
  await page.reload();
  await expect(page.locator("#current-page")).toHaveAttribute("data-path", "index.html");
  await expect(bar).toBeHidden();
  expect(await storedDraft(page, "index.html")).toBeUndefined();
});

async function leaveMissing(page: Page, baseURL: string | undefined, keepLocal: boolean, missing = "docs/gone.md") {
  await openEditor(page, baseURL);
  await page.evaluate(async ({ scope, missing, keepLocal }) => {
    const { DraftStore, draftStore, indexedDbDrafts } = await import("/src/drafts.ts");
    const closing = new DraftStore(localStorage, indexedDbDrafts());
    await closing.load(scope.account, () => import("/src/drafts-recovery.ts"));
    const draft = { ...scope, path: missing, version: 1 as const, baseSha: "a".repeat(40),
      original: "before", content: "last words", updatedAt: Date.now() };
    const now = Date.now;
    Date.now = () => now() - 1000;
    try { closing.save(draft); } finally { Date.now = now; }
    await closing.flush(true);
    if (keepLocal) draftStore().save({ ...draft, content: "local words" });
    else draftStore().remove(scope, missing);
    await draftStore().flush();
  }, { scope, missing, keepLocal });
  if (keepLocal) await page.evaluate(path => { location.hash = "repo=501&branch=main&file=" + path; }, missing);
  await page.reload();
  await expect(page.locator("#current-page")).toHaveAttribute("data-path", keepLocal ? missing : "index.html");
  return page.locator("#content .code-editor__conflict");
}

test("a draft deleted on GitHub can review a closing copy before settling the deletion", async ({ page, baseURL }) => {
  const bar = await leaveMissing(page, baseURL, true);
  await bar.getByRole("button", { name: "Review other draft" }).click({ timeout: 5000 });
  await expect(page.locator(".monaco-diff-editor .original .view-lines").first()).toContainText("last words");
  await bar.getByRole("button", { name: "Keep my draft over this version" }).click();
  await expect(bar).toContainText("GitHub deleted this file");
  await bar.getByRole("button", { name: "Keep as new file" }).click();
  await expect(bar).toBeHidden();
  await expect(page.locator("#content .view-lines").first()).toContainText("local words");
});

test("a missing path with no local draft can be reviewed without opening it", async ({ page, baseURL }) => {
  const bar = await leaveMissing(page, baseURL, false);
  await expect(page.locator("#content .code-editor__notice")).not.toContainText("Open it to compare");
  await expect(bar).toContainText("docs/gone.md");
  await bar.getByRole("button", { name: "Review other draft" }).click();
  await expect(page.locator("#content .view-lines").first()).toContainText("last words");
  await bar.getByRole("button", { name: "Dismiss other tab's draft" }).click();
  await expect(bar).toBeHidden();
  await page.reload();
  await expect(page.locator("#current-page")).toHaveAttribute("data-path", "index.html");
  await expect(bar).toBeHidden();
  expect(await storedDraft(page, "docs/gone.md")).toBeUndefined();
});

for (const keep of [true, false]) {
  const name = keep ? "Keep my draft over this version" : "Dismiss other tab's draft";
  test(`${name} waits for this file and lets you retry`, async ({ page, baseURL }) => {
    const bar = await leaveMissing(page, baseURL, keep);
    await bar.getByRole("button", { name: "Review other draft" }).click();
    const words = page.locator("#content .monaco-diff-editor .original .view-lines").first();
    await expect(words).toContainText("last words");
    await page.evaluate(async scope => {
      const store = (await import("/src/drafts.ts")).draftStore();
      const flush = store.flush.bind(store), gate = Promise.withResolvers<void>();
      Object.assign(window, { releaseWrite: gate.resolve, restoreWrite: () => { store.flush = flush; } });
      store.flush = () => gate.promise;
      const path = "docs/gone.md", draft = store.get(scope, path);
      if (draft) store.save({ ...draft, content: "chosen words" });
      else store.remove(scope, path);
    }, scope);
    const button = bar.getByRole("button", { name });
    await button.click();
    await expect(button).toBeDisabled();
    await page.evaluate(() => (window as Window & { releaseWrite(): void }).releaseWrite());
    await expect(button).toBeEnabled();
    await expect(words).toContainText("last words");
    await page.evaluate(() => (window as Window & { restoreWrite(): void }).restoreWrite());
    await button.click();
    await expect(button).toBeHidden();
    await expect.poll(() => page.evaluate(() => !!document.activeElement?.closest("#content"))).toBe(true);
    expect((await storedDraft(page, "docs/gone.md"))?.content).toBe(keep ? "chosen words" : undefined);
  });
}

test("comparing a file that cannot open reports no selection for the open file", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await page.evaluate(async scope => {
    const { mountCodeEditor } = await import("/src/components/code-editor.ts");
    const { draftKey, draftStore } = await import("/src/drafts.ts");
    const { reviewCopies } = await import("/src/leaving-drafts.ts");
    const store = draftStore(), path = "docs/gone.md";
    store.reviewCopies = reviewCopies;
    store.alternatives.set(draftKey(scope, path), [{ path, content: "last words", settle: async () => true }]);
    store.save({ ...scope, path, version: 1, baseSha: "b".repeat(40), original: "before", content: "words of the file that cannot open", updatedAt: Date.now() });
    const host = document.createElement("div");
    host.id = "compare";
    host.style.cssText = "position:fixed;inset:0;z-index:999;background:white";
    document.body.append(host);
    mountCodeEditor(host, { key: "compare", scope, path: "docs/open.md", source: "open words", baseSha: "a".repeat(40),
      onContextChange: value => { host.dataset.selection = JSON.stringify(value?.selection ?? null); } });
  }, scope);
  const host = page.locator("#compare");
  await host.locator(".view-lines").first().click();
  await expect(host).toHaveAttribute("data-selection", /startLine/);
  await host.getByRole("button", { name: "Review other draft" }).click();
  await expect(host.locator(".original .view-lines")).toContainText("last words");
  await host.locator(".modified .view-lines").click();
  await expect(host.locator(".modified .monaco-editor")).toHaveClass(/focused/);
  await expect(host).toHaveAttribute("data-selection", "null");
});

test("a script another tab changed is named to open, and the open page keeps its own bar", async ({ page, baseURL }) => {
  const bar = await leaveMissing(page, baseURL, false, "components/components.js");
  await expect(page.locator("#content .code-editor__notice")).toContainText("Another tab left a draft of components/components.js. Open it to compare.");
  await expect(bar).toBeHidden();
});

test("the comparison with another tab's copy can be left without deciding", async ({ page, baseURL }) => {
  const bar = await leaveMissing(page, baseURL, false);
  const labels = page.locator("#content .code-editor__diff-labels"), dismiss = bar.getByRole("button", { name: "Dismiss other tab's draft" });
  await bar.getByRole("button", { name: "Review other draft" }).click();
  await expect(labels).toContainText("Other tab · read only");
  await expect(labels).toContainText("No draft in this tab");
  await bar.getByRole("button", { name: "Back to editing" }).click();
  await expect(labels).toHaveCount(0);
  await expect(dismiss).toBeHidden();
  // The open file's own words are back, and the copy still waits.
  await expect(page.locator("#content .view-lines").first()).not.toContainText("last words");
  await bar.getByRole("button", { name: "Review other draft" }).click();
  await expect(dismiss).toBeVisible();
});

test("the bar fits a phone when the file another tab left has a long path", async ({ page, baseURL }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const bar = await leaveMissing(page, baseURL, false, `docs/${"averylongfoldername".repeat(5)}/gone.md`);
  await expect(bar).toContainText("gone.md");
  expect(await bar.evaluate(node => node.scrollWidth - node.clientWidth)).toBeLessThanOrEqual(0);
});
