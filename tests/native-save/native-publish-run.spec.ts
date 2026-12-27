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

/** How many saves hold their branch in the whole browser. */
const locksHeld = (page: Page) => page.evaluate(async () => (await navigator.locks.query()).held!.filter(lock => lock.name!.startsWith("publish:")).length);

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

test("a refused save is told after another file was opened, also when GitHub's newer version folds in by itself", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  const onGitHub = async () => (await page.request.get(`${baseURL}/__demo/file?path=index.html&branch=main`)).text();
  const before = await onGitHub();
  await edit(page, "index.html", "\n<!-- mine -->\n");
  const base = (await storedDrafts(page))[0].baseSha;
  const publish = await holdPublish(page);
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(() => publish.sent.length).toBe(1);
  await openFile(page, "styles/sections.css");
  await page.request.post(`${baseURL}/__demo/external-edit`, { data: { path: "index.html", content: `<!-- theirs -->\n${before}` } });
  publish.release();
  await expect(notice(page)).toContainText("GitHub changed these files: index.html.");
  await expect(publishButton(page)).toBeEnabled();
  // Nothing waits: the draft holds both changes, on GitHub's newer version.
  const [draft] = await storedDrafts(page);
  expect(draft.baseSha).not.toBe(base);
  expect(draft.content).toContain("<!-- theirs -->");
  expect(draft.content).toContain("<!-- mine -->");
  expect(await onGitHub()).not.toContain("<!-- mine -->");
  // The reason stays in the Publish menu of the file it leads to, and the next press saves.
  await notice(page).getByRole("button", { name: "Open index.html", exact: true }).click();
  await expect(page).toHaveURL(/file=index\.html/);
  await showPublish(page);
  await expect(page.locator(".publish-menu__message")).toHaveText("GitHub changed these files: index.html. The newer version is taken in. Check it, then publish again. Your drafts are kept.");
  await publishButton(page).click();
  await expect.poll(onGitHub).toContain("<!-- mine -->");
  expect(await onGitHub()).toContain("<!-- theirs -->");
});

/** Publishes index.html from another file while GitHub gets a newer version of it that folds in; `also` runs before the answer. */
async function refuseFolded(page: Page, baseURL: string | undefined, also?: () => Promise<unknown>) {
  const before = await (await page.request.get(`${baseURL}/__demo/file?path=index.html&branch=main`)).text();
  const publish = await holdPublish(page);
  await publishButton(page).click();
  await expect.poll(() => publish.sent).toEqual([["index.html"]]);
  await openFile(page, "styles/sections.css");
  await page.request.post(`${baseURL}/__demo/external-edit`, { data: { path: "index.html", content: `<!-- theirs -->\n${before}` } });
  await also?.();
  publish.release();
}
const folded = "GitHub changed these files: index.html. The newer version is taken in. Check it, then publish again. Your drafts are kept.";
const untick = (page: Page, path: string) => page.locator(".publish-menu__file", { hasText: path }).getByRole("checkbox").uncheck();

test("a refused file that is discarded is no longer named, in the notice or the menu, while another change stays", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- mine -->\n");
  await addDraft(page, "notes.txt");
  await showPublish(page);
  await untick(page, "notes.txt");
  await refuseFolded(page, baseURL);
  await expect(notice(page)).toContainText(folded);
  await showPublish(page);
  await expect(page.locator(".publish-menu__message")).toHaveText(folded);
  await page.locator("#publish-files").getByRole("button", { name: "Discard the changes to index.html" }).click();
  await expect.poll(async () => (await storedDrafts(page)).map(draft => draft.path)).toEqual(["notes.txt"]);
  await expect(notice(page)).toBeHidden();
  await showPublish(page);
  await expect(page.locator(".publish-menu__message")).toHaveText("");
});

test("a refused save whose file is discarded meanwhile is told without naming it", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- mine -->\n");
  await addDraft(page, "notes.txt");
  await showPublish(page);
  await untick(page, "notes.txt");
  await refuseFolded(page, baseURL, async () => {
    await page.locator("#explorer-toggle").click();
    await page.locator("#explorer").getByRole("tab", { name: "Files", exact: true }).click();
    await page.locator("#explorer .file-row[data-path='index.html']").click({ button: "right" });
    await page.getByRole("menuitem", { name: "Discard changes" }).click();
    await page.getByRole("dialog", { name: "Discard the changes to index.html?" }).getByRole("button", { name: "Discard" }).click();
    await expect.poll(async () => (await storedDrafts(page)).map(draft => draft.path)).toEqual(["notes.txt"]);
  });
  await expect(notice(page)).toContainText("Publishing failed. Your drafts are kept.");
  await expect(notice(page)).not.toContainText("GitHub changed these files");
});

test("a refused save names its own file, not one that waited before", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- first -->\n");
  await addDraft(page, "notes.txt");
  const refusal = await holdPublish(page, 409, { error: "Refused.", conflicts: ["notes.txt"], gone: ["notes.txt"] });
  refusal.release();
  await showPublish(page);
  await publishButton(page).click();
  const deleted = "GitHub deleted these files since your drafts began: notes.txt.";
  await expect(page.locator(".publish-menu__message")).toContainText(deleted);
  await page.unrouteAll();
  await edit(page, "index.html", "\n<!-- mine -->\n");
  await showPublish(page);
  await untick(page, "notes.txt");
  await refuseFolded(page, baseURL);
  await expect(notice(page)).toContainText(folded);
  await expect(notice(page)).not.toContainText("notes.txt");
  await expect(notice(page).getByRole("button")).toHaveText(["Open index.html"]);
  await showPublish(page);
  await expect(page.locator(".publish-menu__message")).toContainText("GitHub changed these files: index.html.");
  await expect(page.locator(".publish-menu__message")).toContainText(deleted);
});

test("a refusal's notice names the files that are left, and a later failure keeps its own", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- mine -->\n");
  await addDraft(page, "a.txt");
  await addDraft(page, "b.txt");
  // Both text files are refused; the page is not chosen.
  const refusal = await holdPublish(page, 409, { error: "Refused.", conflicts: ["a.txt", "b.txt"], gone: [] });
  await showPublish(page);
  await untick(page, "index.html");
  await publishButton(page).click();
  await expect.poll(() => refusal.sent.length).toBe(1);
  await openFile(page, "styles/sections.css");
  refusal.release();
  await expect(notice(page)).toContainText("GitHub changed these files: a.txt, b.txt.");
  const discard = async (path: string) => {
    await showPublish(page);
    await page.locator("#publish-files").getByRole("button", { name: `Discard the changes to ${path}` }).click();
    await expect.poll(async () => (await storedDrafts(page)).map(draft => draft.path)).not.toContain(path);
  };
  await discard("a.txt");
  await expect(notice(page)).toContainText("GitHub changed these files: b.txt.");
  await expect(notice(page).getByRole("button")).toHaveText(["Open b.txt"]);

  // b.txt goes while the page is on its way, and that save fails for a reason of its own.
  await page.unrouteAll();
  const failure = await holdPublish(page, 502);
  await showPublish(page);
  await untick(page, "b.txt");
  await publishButton(page).click();
  await expect.poll(() => failure.sent).toEqual([["index.html"]]);
  await expect(notice(page)).toBeHidden();
  await openFile(page, "index.html");
  await discardFrom(page, "b.txt");
  failure.release();
  await expect(publishButton(page)).toBeEnabled();
  await expect(notice(page)).toContainText("GitHub is unavailable.");
});

test("the notice of a failed save goes when the next one starts, and another notice stays", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- mine -->\n");
  await showPublish(page);
  await refuseFolded(page, baseURL);
  await expect(notice(page)).toContainText(folded);
  await publishButton(page).click();
  await expect(notice(page)).toBeHidden();
  await expect.poll(async () => (await storedDrafts(page)).length).toBe(0);
  await expect(notice(page)).toBeHidden();
  // A notice about something else is not the save's to take away.
  await edit(page, "styles/sections.css", "\n/* next */\n");
  await notice(page).evaluate(bar => { bar.replaceChildren(Object.assign(document.createElement("span"), { textContent: "Something else." })); bar.hidden = false; });
  await publishButton(page).click();
  await expect.poll(async () => (await storedDrafts(page)).length).toBe(0);
  await expect(notice(page)).toHaveText("Something else.");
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

test("after a refusal, Publish waits until GitHub's newer version is looked up", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- refused -->\n");
  const publish = await holdPublish(page, 409, { error: "GitHub changed these files: index.html.", conflicts: ["index.html"], gone: [] });
  let looked!: () => void, asked = 0;
  const held = new Promise<void>(resolve => { looked = resolve; });
  await page.route(url => url.pathname === "/api/head", async route => { asked++; await held; await route.continue(); });
  await showPublish(page);
  publish.release();
  await publishButton(page).click();
  await expect.poll(() => asked).toBeGreaterThan(0);
  // The page may still take in the newer version: no other save starts in this tab or another.
  await expect(page.getByRole("button", { name: "Publishing…", exact: true })).toBeDisabled();
  expect(await locksHeld(page)).toBe(1);
  looked();
  await expect(publishButton(page)).toBeEnabled();
  expect(await locksHeld(page)).toBe(0);
  await expect(page.locator(".publish-menu__message")).toContainText("GitHub changed these files: index.html.");
  expect(publish.sent).toHaveLength(1);
});

test("two tabs on one branch save one at a time: the other is told, asks once, and can publish when the first is gone", async ({ page, baseURL, context }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- one tab -->\n");
  const other = await context.newPage();
  await openEditor(other, baseURL);
  await expect(publishButton(other)).toBeEnabled();
  const second = await holdPublish(other);
  second.release();
  // Held in the page itself: a request a route holds goes through to the server when its page closes, and then saves.
  await page.evaluate(() => {
    const send = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (!String(input).startsWith("/api/publish?")) return send(input, init);
      document.body.dataset.publishing = "";
      return new Promise(() => {});
    };
  });
  await showPublish(page);
  await publishButton(page).click();
  await expect(page.locator("body")).toHaveAttribute("data-publishing");
  await showPublish(other);
  await publishButton(other).click();
  await expect(other.locator(".publish-menu__message")).toHaveText("Another tab is publishing this branch. Publish again when it is done.");
  await expect(publishButton(other)).toBeEnabled();
  expect(second.sent).toEqual([]);
  // A tab that goes, also in the middle of its save, lets go by itself.
  await page.close();
  await expect.poll(() => locksHeld(other)).toBe(0);
  await publishButton(other).click();
  await expect.poll(() => second.sent).toEqual([["index.html"]]);
  await expect.poll(async () => (await storedDrafts(other)).length).toBe(0);
});

test("a browser without Web Locks publishes as before", async ({ page, baseURL }) => {
  await page.addInitScript(() => Object.defineProperty(Navigator.prototype, "locks", { value: undefined }));
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- no locks -->\n");
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(async () => (await storedDrafts(page)).length).toBe(0);
  expect(await (await page.request.get(`${baseURL}/__demo/file?path=index.html&branch=main`)).text()).toContain("<!-- no locks -->");
});

/** Takes the draft of `path` away, as Discard does. */
async function discardFrom(page: Page, path: string) {
  const { account, repoId, repo, branch } = (await storedDrafts(page))[0] as StoredDraft & DraftScope;
  await page.evaluate(async ({ scope, path }) => {
    const { draftStore } = await import("/src/drafts.ts");
    draftStore().remove(scope, path);
  }, { scope: { account, repoId, repo, branch }, path });
}

/** Publishes from the open file without `untick`; the save fails once `styles/sections.css` is open and the change `gone` is discarded. */
async function failAfterLeaving(page: Page, untick: string | undefined, gone: string) {
  const publish = await holdPublish(page, 502);
  await showPublish(page);
  if (untick) await page.locator(".publish-menu__file", { hasText: untick }).getByRole("checkbox").uncheck();
  await publishButton(page).click();
  await expect.poll(() => publish.sent.length).toBe(1);
  await openFile(page, "styles/sections.css");
  await discardFrom(page, gone);
  publish.release();
  await expect(notice(page)).toContainText("GitHub is unavailable.");
  return publish.sent;
}

test("a failed save leads to a file it held, not to the one it was pressed in", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- chosen -->\n");
  await addDraft(page, "notes.txt");
  await openFile(page, "notes.txt");
  expect(await failAfterLeaving(page, "notes.txt", "notes.txt")).toEqual([["index.html"]]);
  await expect(notice(page).getByRole("button")).toHaveText(["Open index.html"]);
  await notice(page).getByRole("button").click();
  await expect(page).toHaveURL(/file=index\.html/);
});

test("a failed save leads to its file also when that is back at its saved text, and nowhere when nothing is left", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- put back -->\n");
  await failAfterLeaving(page, undefined, "index.html");
  await expect(notice(page).getByRole("button")).toHaveText(["Open index.html"]);
  await page.unrouteAll();
  await openFile(page, "index.html");
  await edit(page, "index.html", "\n<!-- again -->\n");
  await addDraft(page, "notes.txt");
  await discardFrom(page, "index.html");
  await failAfterLeaving(page, undefined, "notes.txt");
  await expect(notice(page).getByRole("button")).toHaveCount(0);
});

test("a failed save whose files are all gone leads to the Publish menu", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- waits -->\n");
  await addDraft(page, "notes.txt");
  expect(await failAfterLeaving(page, "index.html", "notes.txt")).toEqual([["notes.txt"]]);
  await expect(notice(page).getByRole("button")).toHaveText(["Show changes"]);
  await notice(page).getByRole("button").click();
  await expect(page.locator("#publish-files")).toBeVisible();
  await expect(page.locator(".publish-menu__message")).toContainText("GitHub is unavailable.");
});

test("a page from before an update is told to reload, and its drafts are there after it", async ({ page, baseURL }) => {
  await openEditor(page, baseURL);
  await edit(page, "index.html", "\n<!-- old page -->\n");
  // An old page names no account.
  await page.route(url => url.pathname === "/api/publish", route => {
    const { "x-editor-account": _named, ...headers } = route.request().headers();
    return route.continue({ headers });
  });
  await showPublish(page);
  await publishButton(page).click();
  await expect(page.locator(".publish-menu__message")).toHaveText("This editor was updated. Reload this tab, then try again. Your drafts are kept.");
  await page.unrouteAll();
  await page.reload();
  await expect(publishButton(page)).toBeEnabled({ timeout: 30_000 });
  await showPublish(page);
  await publishButton(page).click();
  await expect.poll(async () => (await storedDrafts(page)).length).toBe(0);
});
