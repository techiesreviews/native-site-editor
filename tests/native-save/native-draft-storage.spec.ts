import { waitForConnection } from "./mcp-prompt";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { legacyDraftKeys, storedDraft, storedDrafts } from "./drafts";
import { showPublish } from "./publish";

// Browser drafts live in IndexedDB (src/drafts.ts): far more than
// localStorage's 5 MB for everything fits, the drafts an older version
// left in localStorage move over on load, and an edit survives a reload
// made right after it.
const indexPath = "index.html";
const indexSource = readFileSync(resolve("fixtures/native-starter", indexPath), "utf8");
const scope = { account: "native-demo-user", repoId: 501, repo: "native-demo-user/native-demo", branch: "main" };
const pageErrors: string[] = [];

async function open(page: Page, baseURL: string | undefined) {
  await page.goto(`${baseURL}/#repo=501&branch=main&file=${encodeURIComponent(indexPath)}`);
  // The same address again only moves the hash: load it afresh.
  await page.reload();
  await expect(page.locator("#current-page")).toHaveAttribute("data-path", indexPath, { timeout: 30_000 });
  await expect(page.frameLocator(".native-preview-frame").locator(".hero h1")).toBeVisible({ timeout: 30_000 });
}

test.beforeEach(({ page }) => {
  pageErrors.length = 0;
  page.on("pageerror", (error) => pageErrors.push(error.message));
});
test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

test("a draft an older version kept in localStorage moves into IndexedDB on load, and localStorage lets it go", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const files = [["notes.txt", "Notes from before\n"], ["docs/kept.md", "# Kept\n"]] as const;
  await page.evaluate(([scope, files]) => {
    for (const [path, content] of files) {
      const key = "astro-site-editor:draft:v1:" + JSON.stringify([scope.account, scope.repoId, scope.branch, path]);
      localStorage.setItem(key, JSON.stringify({ ...scope, version: 1, path, baseSha: null, original: "", content, updatedAt: Date.now() }));
    }
  }, [scope, files] as const);
  expect(await legacyDraftKeys(page)).toHaveLength(2);
  await open(page, baseURL);
  expect(await legacyDraftKeys(page)).toEqual([]);
  for (const [path, content] of files) {
    expect((await storedDraft(page, path))?.content).toBe(content);
    await showPublish(page);
    await expect(page.locator("#publish-files .publish-menu__file", { hasText: path })).toBeVisible();
  }
  // Loaded again, nothing is left to move and the drafts are still there.
  await open(page, baseURL);
  expect((await storedDrafts(page)).map((draft) => draft.path)).toEqual(["docs/kept.md", "notes.txt"]);
});

test("a damaged old draft keeps healthy drafts visible and reports incomplete recovery after reload", async ({ page, baseURL }) => {
  const content = indexSource.replace("A native browser preview", "Recovered unsaved page");
  await page.addInitScript(({ scope, content, original }) => {
    if (window !== window.top) return;
    // Storage enumeration order is unspecified. Force the damaged record first.
    // eslint-disable-next-line @typescript-eslint/unbound-method -- The native receiver is supplied with call below.
    const key = Storage.prototype.key;
    Storage.prototype.key = function(index) {
      if (this !== localStorage) return key.call(this, index);
      return Object.keys(this).sort((a, b) => Number(b.endsWith(":damaged")) - Number(a.endsWith(":damaged")))[index] ?? null;
    };
    if (sessionStorage.getItem("draft-recovery-seeded")) return;
    sessionStorage.setItem("draft-recovery-seeded", "1");
    localStorage.setItem("astro-site-editor:draft:v1:damaged", "{");
    for (const [path, text] of [["index.html", content], ["notes.txt", "Recovered notes"]]) {
      const key = "astro-site-editor:draft:v1:" + JSON.stringify([scope.account, scope.repoId, scope.branch, path]);
      localStorage.setItem(key, JSON.stringify({ ...scope, version: 1, path, baseSha: path === "index.html" ? "a".repeat(40) : null,
        original: path === "index.html" ? original : "", content: text, updatedAt: 1 }));
    }
  }, { scope, content, original: indexSource });
  for (let load = 0; load < 2; load++) {
    await open(page, baseURL);
    await expect(page.frameLocator(".native-preview-frame").locator(".hero h1")).toHaveText("Recovered unsaved page");
    await expect(page.locator("#content .code-editor__notice")).toContainText("Some drafts could not be recovered");
    await expect(page.locator("#content .code-editor__notice")).toBeVisible();
    expect((await storedDrafts(page)).map(value => value.path)).toEqual(["index.html", "notes.txt"]);
    expect(await page.evaluate(() => localStorage.getItem("astro-site-editor:draft:v1:damaged"))).toBe("{");
    await showPublish(page);
    for (const path of ["index.html", "notes.txt"])
      await expect(page.locator("#publish-files .publish-menu__file", { hasText: path })).toBeVisible();
  }
});

test("a damaged old draft the editor can repair, or whose text is already saved, resolves itself and the notice stays away", async ({ page, baseURL }) => {
  const content = indexSource.replace("A native browser preview", "Repaired unsaved page");
  const robots = readFileSync(resolve("fixtures/native-starter/robots.txt"));
  const robotsSha = createHash("sha1").update(`blob ${robots.length}\0`).update(robots).digest("hex");
  await page.addInitScript(({ scope, content, original, robots, robotsSha }) => {
    if (window !== window.top || sessionStorage.getItem("draft-repair-seeded")) return;
    sessionStorage.setItem("draft-repair-seeded", "1");
    const key = (account: string, path: string) => "astro-site-editor:draft:v1:" + JSON.stringify([account, scope.repoId, scope.branch, path]);
    // Under a key with the account in capitals: the editor spells it in lower case.
    localStorage.setItem(key(scope.account.toUpperCase(), "index.html"), JSON.stringify({ ...scope, version: 1, path: "index.html",
      baseSha: "a".repeat(40), original, content, updatedAt: 1 }));
    // No repository name, and only GitHub's own text.
    const { repo: _, ...noRepo } = scope;
    localStorage.setItem(key(scope.account, "robots.txt"), JSON.stringify({ ...noRepo, version: 1, path: "robots.txt",
      baseSha: robotsSha, original: robots, content: robots, updatedAt: 1 }));
  }, { scope, content, original: indexSource, robots: robots.toString(), robotsSha });
  for (let load = 0; load < 2; load++) {
    await open(page, baseURL);
    await expect(page.frameLocator(".native-preview-frame").locator(".hero h1")).toHaveText("Repaired unsaved page");
    await expect(page.getByText("Some drafts could not be recovered")).toHaveCount(0);
    expect((await storedDrafts(page)).map(value => value.path)).toEqual(["index.html"]);
    expect(await legacyDraftKeys(page)).toEqual([]);
  }
});

test("an edit survives a reload made right after it", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const textbox = page.locator("#content [role=\"textbox\"]").first();
  await expect(textbox).toBeAttached({ timeout: 20_000 });
  const edited = indexSource.replace("A native browser preview", "Typed just before reload");
  await page.evaluate(async (text) => navigator.clipboard.writeText(text), edited);
  await textbox.evaluate((el) => (el as HTMLElement).focus());
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+V");
  await page.reload();
  await expect(page.frameLocator(".native-preview-frame").locator(".hero h1")).toHaveText("Typed just before reload", { timeout: 30_000 });
  expect((await storedDraft(page, indexPath))?.content).toBe(edited);
});

for (const close of [false, true]) test(close ? "a large paste survives closing the tab during a draft read" :
  "a paste survives reload during a draft read", async ({ page, baseURL, context }) => {
  await open(page, baseURL);
  const textbox = page.locator('#content [role="textbox"]').first();
  await expect(textbox).toBeAttached({ timeout: 20_000 });
  const edited = indexSource.replace("A native browser preview", "A paste before closing")
    + (close ? "<!--" + "p".repeat(200_000) + "-->" : "");
  await textbox.evaluate(el => (el as HTMLElement).focus());
  await page.keyboard.press("ControlOrMeta+A");
  const pasted = await page.evaluate(async text => {
    const { getMountedSource } = await import("/src/components/source-editor.ts");
    // Hold the checked transaction open until it commits or the old page goes away.
    const get = Object.getOwnPropertyDescriptor(IDBObjectStore.prototype, "get")!.value as IDBObjectStore["get"];
    IDBObjectStore.prototype.get = function (key) {
      if (this.name === "drafts" && this.transaction.mode === "readwrite") {
        IDBObjectStore.prototype.get = get;
        const hold = () => {
          try { get.call(this, key).onsuccess = hold; }
          catch (error) {
            if (!(error instanceof DOMException && error.name === "TransactionInactiveError")) throw error;
          }
        };
        hold();
        sessionStorage.setItem("checking", "yes");
      }
      return get.call(this, key);
    };
    // A tab can close before the next task. The paste must reach the source during the event.
    const clipboardData = new DataTransfer();
    clipboardData.setData("text/plain", text);
    document.activeElement!.dispatchEvent(new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }));
    return getMountedSource("index.html") === text;
  }, edited);
  expect(pasted).toBe(true);
  await page.waitForFunction(() => sessionStorage.getItem("checking") === "yes");
  let next = page;
  if (close) {
    await page.close({ runBeforeUnload: true });
    await expect.poll(() => page.isClosed()).toBe(true);
    next = await context.newPage();
    next.on("pageerror", error => pageErrors.push(error.message));
    await open(next, baseURL);
  } else await page.reload();
  await expect(next.frameLocator(".native-preview-frame").locator(".hero h1")).toHaveText("A paste before closing", { timeout: 30_000 });
  expect((await storedDraft(next, indexPath))?.content === edited).toBe(true);
});

test("one Undo takes back the whole paste and it stays undone on reload", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const textbox = page.locator('#content [role="textbox"]').first();
  await textbox.focus();
  await page.evaluate(text => navigator.clipboard.writeText(text), indexSource.replace("A native browser preview", "A paste to undo"));
  await page.keyboard.press("ControlOrMeta+A");
  await page.keyboard.press("ControlOrMeta+V");
  const heading = page.frameLocator(".native-preview-frame").locator(".hero h1");
  await expect(heading).toHaveText("A paste to undo");
  await page.keyboard.press("ControlOrMeta+Z");
  await expect(heading).toHaveText("A native browser preview");
  await page.reload();
  await expect(heading).toHaveText("A native browser preview", { timeout: 30_000 });
});

test("drafts totalling well over 5 MB are kept and survive a reload", async ({ page, baseURL }) => {
  await open(page, baseURL);
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await page.locator(".repository-menu__trigger").click();
  await page.getByRole("button", { name: "Connect to MCP", exact: true }).click();
  await expect(page.getByRole("button", { name: "Wait for MCP", exact: true })).toBeVisible();
  // The browser's clipboard is shared by every test's context: wait for this prompt in it.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("Server: `");
  const prompt = await page.evaluate(() => navigator.clipboard.readText());
  const url = /Server: `(\S+)`/.exec(prompt)![1];
  const token = /Authorization: `Bearer (ase_[a-f0-9]{64})`/.exec(prompt)![1];
  const client = new Client({ name: "playwright-agent", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  try {
    await waitForConnection(page);
    await expect(page.getByRole("button", { name: "Disconnect MCP", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    const call = async (name: string, args: Record<string, unknown> = {}) => {
      const response = await client.callTool({ name, arguments: args });
      const body = JSON.parse((response as { content: { text: string }[] }).content[0].text);
      expect(response.isError, `${name}: ${JSON.stringify(body).slice(0, 300)}`).toBeFalsy();
      return body;
    };
    await expect.poll(async () => (await call("get_site")).available ?? true, { timeout: 15_000 }).toBe(true);
    const paths = Array.from({ length: 8 }, (_, i) => `data/large-${i}.txt`);
    // 8 × 900 KB: past everything localStorage holds for a whole origin.
    for (const [i, path] of paths.entries())
      expect((await call("write_file", { path, content: `${i}`.repeat(900 * 1024) })).state).toBe("applied");
    await expect(page.locator("#notice")).not.toContainText("could not be saved");
    await page.reload();
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", indexPath, { timeout: 30_000 });
    const stored = (await storedDrafts(page)).filter((draft) => draft.path.startsWith("data/"));
    expect(stored.map((draft) => [draft.path, draft.content.length, draft.content[0]])).toEqual(paths.map((path, i) => [path, 900 * 1024, `${i}`]));
    await showPublish(page);
    for (const path of paths) await expect(page.locator("#publish-files .publish-menu__file", { hasText: path })).toBeVisible();
    await expect(page.locator("#notice")).not.toContainText("could not be saved");
  } finally {
    await client.close();
  }
});
