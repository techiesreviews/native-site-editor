import { gunzipSync } from "node:zlib";
import { expect, test, type Page, type Route } from "@playwright/test";
import type { DraftScope } from "../../src/drafts";
import { openEditor, switchSiteMidUpload } from "../support/scenarios";
import { storedDrafts, type StoredDraft } from "./drafts";
import { openFile } from "./open-file";
import { publishButton, showPublish } from "./publish";

// One press of Publish (src/save-run.ts): it goes out with the account shown, holds only what was chosen at the click,
// runs once for its account, repository and branch, and its outcome is told wherever the user is by then.
const pageErrors: string[] = [];
test.beforeEach(async ({ page, baseURL }) => {
  pageErrors.length = 0;
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.request.post(`${baseURL}/__demo/slow?ms=0`);
});
test.afterEach(() => { expect(pageErrors).toEqual([]); });

const trigger = (page: Page) => page.locator(".publish-menu__trigger");
const notice = (page: Page) => page.locator("#notice");

/** Holds every publish until `release()`; `fail` answers it with that status and `body` instead. `sent`: the paths each one held. */
async function holdPublish(page: Page, fail?: number, answer: object = { error: "GitHub is unavailable." }) {
  const sent: string[][] = [];
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  await page.route(url => url.pathname === "/api/publish", async (route: Route) => {
    const body = JSON.parse(gunzipSync(route.request().postDataBuffer()!).toString()) as { files: { path: string }[] };
    sent.push(body.files.map(file => file.path));
    await released;
    await (fail ? route.fulfill({ status: fail, contentType: "application/json", body: JSON.stringify(answer) }) : route.continue());
  });
  return { sent, release };
}

/** Appends `text` to the open file, as typing would, and waits for its draft. */
async function edit(page: Page, path: string, text: string) {
  await expect.poll(() => page.evaluate(async path => (await import("/src/components/code-editor.ts")).isMounted(path), path), { timeout: 20_000 }).toBe(true);
  await page.evaluate(({ path, text }) => import("/src/components/code-editor.ts").then(editor => {
    const source = editor.getMountedSource(path)!;
    editor.replaceActiveRange({ path, start: source.length, end: source.length, expected: "", text });
  }), { path, text });
  await expect.poll(async () => (await storedDrafts(page)).map(draft => draft.path)).toContain(path);
}

/** Publish waits for its page's live room until `caughtUp` runs. */
async function holdCatchUp(page: Page) {
  await page.evaluate(async () => {
    const { liveSaves } = await import("/src/live-saves.ts");
    const at = window as Window & { caughtUp?: () => void };
    liveSaves.ready = () => new Promise<void>(resolve => { at.caughtUp = resolve; });
  });
  return () => page.evaluate(() => (window as Window & { caughtUp?: () => void }).caughtUp!());
}

/** Another tab adds a new file to the same branch's drafts. */
async function addDraft(page: Page, path: string) {
  const { account, repoId, repo, branch } = (await storedDrafts(page))[0] as StoredDraft & DraftScope;
  await page.evaluate(async draft => {
    const { draftStore } = await import("/src/drafts.ts");
    draftStore().save({ ...draft, version: 1, baseSha: null, original: "", content: "Added later\n", updatedAt: Date.now() });
  }, { account, repoId, repo, branch, path });
}

test("a file added after the click on Publish stays a draft", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- chosen -->\n");
  const caughtUp = await holdCatchUp(page), publish = await holdPublish(page);
  await showPublish(page);
  await publishButton(page).click();
  await expect(trigger(page)).toHaveText("Catching up…");
  await addDraft(page, "later.txt");
  await edit(page, "index.html", "\n<!-- newest -->\n");
  await caughtUp();
  await expect.poll(() => publish.sent).toEqual([["index.html"]]);
  publish.release();
  await expect.poll(async () => (await storedDrafts(page)).map(draft => draft.path)).toEqual(["later.txt"]);
  const saved = await (await page.request.get(`${baseURL}/__demo/file?path=index.html&branch=main`)).text();
  expect(saved).toContain("<!-- newest -->");
});

test("while a save runs, the next file's Publish says so and cannot send another", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- once -->\n");
  const publish = await holdPublish(page);
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(() => publish.sent.length).toBe(1);
  await openFile(page, "styles/sections.css");
  await expect(trigger(page)).toHaveText("Publishing…");
  await expect(trigger(page)).toBeDisabled();
  publish.release();
  await expect(trigger(page)).not.toHaveText("Publishing…");
  await expect.poll(async () => (await storedDrafts(page)).length).toBe(0);
  expect(publish.sent).toEqual([["index.html"]]);
  // Let go again: the next change can be published.
  await edit(page, "styles/sections.css", "\n/* twice */\n");
  await expect(publishButton(page)).toBeEnabled();
});

test("a save that fails after another file was opened is told there and leads back to its file", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- lost? -->\n");
  const publish = await holdPublish(page, 502);
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(() => publish.sent.length).toBe(1);
  await openFile(page, "styles/sections.css");
  publish.release();
  await expect(notice(page)).toContainText("GitHub is unavailable.");
  await expect(publishButton(page)).toBeEnabled();
  await notice(page).getByRole("button", { name: "Open index.html", exact: true }).click();
  await expect(page).toHaveURL(/file=index\.html/);
  await expect(notice(page)).toBeHidden();
  await showPublish(page);
  await expect(page.locator(".publish-menu__message")).toContainText("GitHub is unavailable.");
  expect((await storedDrafts(page)).map(draft => draft.path)).toEqual(["index.html"]);
});

test("a save GitHub refuses for its files after another file was opened is told there", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- refused -->\n");
  const publish = await holdPublish(page, 409, { error: "GitHub changed these files: index.html.", conflicts: ["index.html"], gone: [] });
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(() => publish.sent.length).toBe(1);
  await openFile(page, "styles/sections.css");
  publish.release();
  await expect(notice(page)).toContainText("index.html");
  await expect(notice(page).getByRole("button", { name: "Open index.html", exact: true })).toBeVisible();
  await expect(publishButton(page)).toBeEnabled();
  expect((await storedDrafts(page)).map(draft => draft.path)).toEqual(["index.html"]);
});

test("a save that fails while another branch is shown is counted in the menu, and its click shows why", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- lost? -->\n");
  const publish = await holdPublish(page, 502);
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(() => publish.sent.length).toBe(1);
  await switchSiteMidUpload(page, baseURL);
  publish.release();
  const menu = page.locator(".repository-menu__trigger");
  await expect(menu).toHaveAccessibleName(/ — Save failed on main$/);
  await expect(notice(page)).toBeHidden();
  await menu.click();
  await page.locator('.repository-menu__repo[aria-current="true"]').click();
  await page.getByRole("menu", { name: "Branches" }).getByRole("menuitemradio", { name: "main — Save failed", exact: true }).click();
  await expect(page.locator("#publish-files")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".publish-menu__message")).toContainText("GitHub is unavailable.");
});

test("a publish from a tab whose account is no longer the one signed in writes nothing and offers the way back", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- mine -->\n");
  // The browser moved on to another account: to the Worker, this tab's account is not the one signed in.
  await page.route(url => url.pathname === "/api/publish", route => route.continue({ headers: { ...route.request().headers(), "x-editor-account": "someone-else" } }));
  await showPublish(page);
  await publishButton(page).click();
  await expect(notice(page)).toContainText("This tab shows someone-else, but this browser is now signed in as native-demo-user.");
  // The way back is in view: the Publish panel does not cover it.
  await expect(page.locator("#publish-files")).toBeHidden();
  await notice(page).getByRole("button", { name: /^Switch to / }).click({ trial: true });
  await expect(notice(page).getByRole("link", { name: "Reconnect GitHub" })).toBeVisible();
  expect((await storedDrafts(page)).map(draft => draft.path)).toEqual(["index.html"]);
  const saved = await (await page.request.get(`${baseURL}/__demo/file?path=index.html&branch=main`)).text();
  expect(saved).not.toContain("<!-- mine -->");
  await expect(publishButton(page)).toBeEnabled();
});
