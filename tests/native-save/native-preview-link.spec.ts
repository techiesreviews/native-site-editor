import { expect, test, type Browser, type BrowserContext, type Locator, type Page, type Request } from "@playwright/test";
import { openProjectMenu } from "./phone-menu";
import { openEditor } from "../support/scenarios";
import { clickOnText } from "./click-text";
import { editorMounted } from "./drafts";
import { publishButton, showPublish } from "./publish";

// Preview link (slice 35, ticket 58; CONTEXT.md "Preview link"): Lex shares a preview from the project menu's Preview
// link row (one row, as Connect to MCP: its dot and label are the state, and the row is the only control) and a customer opens
// the link in another browser, on the preview Worker's own address (worker/preview-host.ts; `localhost` here, the
// editor on 127.0.0.1). The real site shows there, its own scripts running, as Lex last saved it (TOOLS-510): every
// visitor sees the same page, and his edits arrive when he saves them. Closing his editor shows "Not running"; opening
// it again brings the site back; turning the preview off refuses the link. No request to the preview's address carries
// the editor's cookie, and every answer there says noindex.
const pageErrors: string[] = [];
const heading = "A native browser preview";
// The frame on show (a page drawn again loads behind it first).
const previewHeading = (page: Page) => page.frameLocator(".preview-visit__frame:not(.is-loading)").locator(".hero h1");
// The project menu's Preview link row: the row (pressed to make a link or turn it off), its label and its copy icon.
const previewRow = (page: Page) => page.locator('[data-share="preview"] .link-row__main');
const previewLabel = (page: Page) => page.locator('[data-share="preview"] .link-row__label');
const previewCopy = (page: Page) => page.locator('[data-share="preview"]').getByRole("button", { name: "Copy link" });
/** Opens the project menu and makes a link: the row says it copied it, then waits for a customer. Returns the link. */
async function makeLink(page: Page) {
  // Emptied first, so only this press's link can satisfy the poll below.
  await page.evaluate(() => navigator.clipboard.writeText(""));
  await page.locator(".repository-menu__trigger").click();
  await page.getByRole("button", { name: "Preview link", exact: true }).click();
  await expect(previewLabel(page)).toHaveText("Link copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(/^http:\/\/localhost:\d+\/s\/[\w-]+\/#k=[\w-]{43}$/);
  return page.evaluate(() => navigator.clipboard.readText());
}
/** Lex saves what he changed (Publish), as visitors see only what is saved. */
async function save(page: Page) {
  await showPublish(page);
  await publishButton(page).click();
  await expect(page.locator(".publish-menu__message")).toContainText("Saved to GitHub", { timeout: 30_000 });
  await page.keyboard.press("Escape");
}
/** Lex adds `words` to the end of his heading, unsaved. */
async function lexTypes(lex: Page, words: string) {
  const lexHeading = lex.frameLocator(".native-preview-frame").locator(".hero h1");
  await clickOnText(lexHeading);
  await expect(lexHeading).toHaveAttribute("contenteditable", /.+/);
  await lex.keyboard.press("End");
  await lex.keyboard.type(words);
  await lex.keyboard.press("Escape");
  await expect(lexHeading).toContainText(words);
}
type SaidState = { ready: boolean; open: boolean; leaving: boolean; loading: string[] };
/** What each link page in `customers` answers when the real service worker asks how it is (src/preview-visit.ts):
 * undefined for a page that does not answer within 2 s. */
async function pageStates(customers: BrowserContext) {
  const worker = customers.serviceWorkers()[0] ?? await customers.waitForEvent("serviceworker");
  return await worker.evaluate(async () => {
    type Client = { url: string; postMessage(message: unknown, transfer: unknown[]): void };
    // eslint-disable-next-line no-restricted-syntax -- this runs in the real service worker, whose scope the DOM types only know as a window
    const scope = self as unknown as { clients: { matchAll(options: object): Promise<Client[]> } };
    const pages = (await scope.clients.matchAll({ type: "window", includeUncontrolled: true })).filter((client) => /^\/s\/[^/]+\/$/.test(new URL(client.url).pathname));
    // fixed-wait: a page that never answers is reported as undefined after 2 s, so the test fails instead of hanging.
    return Promise.all(pages.map((page) => new Promise<unknown>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (event) => resolve(event.data);
      setTimeout(() => resolve(undefined), 2_000);
      page.postMessage({ type: "preview-state" }, [channel.port2]);
    })));
  }) as (SaidState | undefined)[];
}

test("a visitor sees Lex's edits once saved; closing his editor shows not running; turning it off refuses the link", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  // Every request Lex's own browser sends to the preview's address, with the cookies it carried. Every request the
  // preview's service worker sends itself is left out: Chromium does not report the headers of some (its script's update
  // check), so reading them waits until the worker closes. The empty cookie jar for the address, checked below, is what
  // shows none of them carries a cookie.
  // Requests made after the read below are not read; a failed header read gives nothing, so it is never left uncaught
  // (the cookie jar check covers both).
  const previewRequests: Promise<{ url: string; cookie?: string } | undefined>[] = [];
  const watch = (request: Request) => {
    if (new URL(request.url()).hostname === "localhost" && !request.serviceWorker())
      previewRequests.push(request.allHeaders().then((headers) => ({ url: request.url(), cookie: headers.cookie }), () => undefined));
  };
  context.on("request", watch);
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const lexHeading = lex.frameLocator(".native-preview-frame").locator(".hero h1");
  await expect(lexHeading).toHaveText(heading);

  // Preview link: pressed, the row makes the link and copies it ("Link copied"), then waits for a customer. No link
  // field, Copy or Turn off button, and no explainer.
  const link = await makeLink(lex);
  expect(link).toMatch(/^http:\/\/localhost:\d+\/s\/native-demo-[a-f\d]{72}\/#k=[\w-]{43}$/);
  await expect(previewLabel(lex)).toHaveText("Waiting for customer", { timeout: 5_000 });
  await expect(lex.locator('[data-share="preview"] .link-row')).toHaveAttribute("data-dot", "wait");
  await expect(lex.locator("#repository-actions").getByRole("textbox")).toHaveCount(0);
  await expect(lex.getByRole("button", { name: /Turn preview off|Copy$/ })).toHaveCount(0);
  await expect(lex.locator(".repository-menu__trigger")).toHaveAttribute("data-shared", "wait");
  await lex.keyboard.press("Escape");

  // A customer opens it in another browser: the real site, told to search engines to stay out.
  const customer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  const opened = await visitor.goto(link);
  expect(opened?.headers()["x-robots-tag"]).toContain("noindex");
  expect(opened?.headers()["set-cookie"]).toBeUndefined();
  await expect(previewHeading(visitor)).toHaveText(heading, { timeout: 20_000 });
  // The site's own files, root-relative addresses included (`/styles/site.css`, `/components/components.js`), come on
  // the preview's address: its stylesheet applies, and its script is the repository's.
  await expect(visitor).toHaveTitle("Native Studio");
  const site = visitor.frames().find((frame) => frame.url().includes("/site/"))!;
  expect(new URL(site.url()).origin).toBe(new URL(link).origin);
  await expect.poll(() => site.evaluate(() => [...document.styleSheets].reduce((sum, sheet) => sum + sheet.cssRules.length, 0))).toBeGreaterThan(0);
  expect(await site.evaluate(async () => (await fetch("/components/components.js")).text())).toContain("component loader");
  expect(await site.evaluate(async () => (await fetch("/no-such-file.txt")).status)).toBe(404);
  expect((await customer.request.get(new URL("/robots.txt", link).href)).headers()["x-robots-tag"]).toContain("noindex");

  // Lex's row counts the customer, its dot and the tile's green; the copy icon copies the link again.
  await lex.locator(".repository-menu__trigger").click();
  await expect(previewLabel(lex)).toHaveText("1 watching", { timeout: 20_000 });
  await expect(lex.locator('[data-share="preview"] .link-row')).toHaveAttribute("data-dot", "on");
  await expect(lex.locator(".repository-menu__trigger")).toHaveAttribute("data-shared", "on");
  await lex.evaluate(() => navigator.clipboard.writeText(""));
  await previewRow(lex).hover();
  await previewCopy(lex).click();
  await expect(previewLabel(lex)).toHaveText("Link copied");
  await expect.poll(() => lex.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await lex.keyboard.press("Escape");

  // Lex types in his heading. Not saved yet, it is his alone: a page opening the link now (Lex's own, in his browser)
  // gets the heading as saved, like the customer's.
  await lexTypes(lex, " live");
  const own = await context.newPage();
  await own.goto(link);
  await expect(previewHeading(own)).toHaveText(heading, { timeout: 20_000 });
  await expect(previewHeading(visitor)).toHaveText(heading);
  // He saves: both pages show it.
  await save(lex);
  await expect(previewHeading(visitor)).toHaveText(`${heading} live`, { timeout: 20_000 });
  await expect(previewHeading(own)).toHaveText(`${heading} live`, { timeout: 20_000 });

  // Lex's own page on the preview's address never got the editor's cookie.
  // Read while the page is open: closing it first can leave a request's headers unread (a loaded machine).
  const sent = (await Promise.all(previewRequests)).filter((request) => request !== undefined);
  await own.close();
  expect(sent.length).toBeGreaterThan(2);
  expect(sent.filter((request) => request.cookie)).toEqual([]);
  expect((await context.cookies("http://localhost")).length).toBe(0);
  expect((await context.cookies(baseURL)).length).toBeGreaterThan(0);

  // Lex closes his editor: the link shows a plain "not running" page.
  await lex.close();
  await expect(visitor.getByRole("heading", { name: "Not running" })).toBeVisible({ timeout: 20_000 });
  await expect(visitor.getByText("This preview shows edits while the editor is open.")).toBeVisible();

  // He opens it again: the preview runs again by itself, with his saved words.
  const back = await context.newPage();
  back.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(back, baseURL);
  await editorMounted(back);
  // (The preview Worker answers "not running" from memory for up to 20 s, and the page looks again ever more rarely.)
  await expect(previewHeading(visitor)).toHaveText(`${heading} live`, { timeout: 60_000 });

  // He presses the row: the link is off, the customer's page says so, and the link refuses from then on.
  await back.locator(".repository-menu__trigger").click();
  await expect(previewLabel(back)).toHaveText("1 watching", { timeout: 20_000 });
  await previewRow(back).click();
  await expect(back.getByRole("button", { name: "Preview link", exact: true })).toBeVisible();
  await expect(back.locator(".repository-menu__trigger")).not.toHaveAttribute("data-shared");
  await expect(visitor.getByRole("heading", { name: "This preview link is turned off." })).toBeVisible({ timeout: 20_000 });
  const later = await customer.newPage();
  await later.goto(link);
  await expect(later.getByRole("heading", { name: "This preview link is turned off." })).toBeVisible({ timeout: 20_000 });
  expect((await customer.request.get(new URL("live", link.replace(/#.*$/, "")).href)).status()).toBe(410);

  context.off("request", watch);
  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("on a phone, the Preview link row and its copy icon are full tap targets, and the icon always shows", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const phone = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
  await phone.grantPermissions(["clipboard-read", "clipboard-write"]);
  const page = await phone.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(page, baseURL);
  await editorMounted(page);
  const height = async (target: ReturnType<Page["locator"]>) => (await target.boundingBox())?.height ?? 0;
  await openProjectMenu(page, { tap: true });
  const share = page.getByRole("button", { name: "Preview link", exact: true });
  await expect(share).toBeVisible({ timeout: 15_000 });
  expect(await height(share)).toBeGreaterThanOrEqual(44);
  await share.tap();
  await expect(previewLabel(page)).toHaveText("Waiting for customer", { timeout: 10_000 });
  await expect(previewCopy(page)).toBeVisible();
  expect(await height(previewCopy(page))).toBeGreaterThanOrEqual(44);
  expect((await previewCopy(page).boundingBox())?.width ?? 0).toBeGreaterThanOrEqual(44);
  await previewRow(page).tap();
  await expect(share).toBeVisible();
  await phone.close();
  expect(pageErrors).toEqual([]);
});

// A site in a folder of its address (fixtures/native-subfolder: https://user.github.io/my-site/) writes its addresses
// with that folder: the preview takes it off to find the file, keeps the link's moves in the folder, and still answers
// the same address without it (the fixture's `/components/components.js`).
test("a site in a sub-folder previews with its folder's stylesheet, picture and page links", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await lex.goto(`${baseURL}/#repo=532&branch=main&file=index.html`);
  await expect(lex.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await expect(lex.frameLocator(".native-preview-frame").locator("h1")).toHaveText("Found where they are");
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customer = await browser.newContext();
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  await visitor.goto(link);
  const site = visitor.frameLocator(".preview-visit__frame:not(.is-loading)");
  await expect(site.locator("h1")).toHaveText("Found where they are", { timeout: 20_000 });
  const frame = () => visitor.frames().find((each) => each.url().includes("/site/"))!;
  // The stylesheet and the picture at /my-site/…, and the script without the folder.
  await expect.poll(() => frame().evaluate(() => [...document.styleSheets].reduce((sum, sheet) => sum + sheet.cssRules.length, 0))).toBeGreaterThan(0);
  await expect.poll(() => frame().evaluate(() => (document.querySelector("img") as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
  expect(await frame().evaluate(async () => (await fetch("/components/components.js")).status)).toBe(200);
  // A move stays in the folder.
  expect(await frame().evaluate(async () => { const answer = await fetch("/my-site/notes/first-note", { redirect: "manual" }); return answer.type === "opaqueredirect" || answer.redirected ? "moved" : String(answer.status); })).toBe("moved");
  // The page link with the folder opens the note.
  await site.getByRole("link", { name: "First note" }).click();
  await expect(site.locator("h1")).toHaveText("First note", { timeout: 20_000 });
  expect(new URL(frame().url()).pathname).toMatch(/\/site\/my-site\/notes\/first-note\/$/);

  await lex.locator(".repository-menu__trigger").click();
  await previewRow(lex).click();
  await expect(lex.getByRole("button", { name: "Preview link", exact: true })).toBeVisible();
  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("the visitor's page carries on after Lex's connection drops and comes back", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  // Lex's preview socket, through a route whose page side the test cuts, as when a network drops. (The copy needs the
  // clipboard permission to say Link copied.)
  const pages: { close(options?: { code?: number }): Promise<void> }[] = [];
  await lex.routeWebSocket(/\/api\/live\/preview/, (socket) => { socket.connectToServer(); pages.push(socket); });
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  await visitor.goto(link);
  await expect(previewHeading(visitor)).toHaveText(heading, { timeout: 20_000 });

  // His tab joins again, and the room hears the old socket leave and the new one join: the visitor takes the site
  // from the new one and follows its edits. Meanwhile his row says it is reconnecting, then counts the visitor again.
  await lex.locator(".repository-menu__trigger").click();
  await expect(previewLabel(lex)).toHaveText("1 watching", { timeout: 20_000 });
  const sockets = pages.length;
  await pages.at(-1)!.close({ code: 4000 });
  await expect(previewLabel(lex)).toHaveText("Reconnecting…");
  await expect(lex.locator('[data-share="preview"] .link-row')).toHaveAttribute("data-dot", "busy");
  await expect.poll(() => pages.length, { timeout: 20_000 }).toBeGreaterThan(sockets);
  await expect(previewLabel(lex)).toHaveText("1 watching", { timeout: 20_000 });
  await lex.keyboard.press("Escape");
  await lexTypes(lex, " back");
  await save(lex);
  await expect(previewHeading(visitor)).toHaveText(`${heading} back`, { timeout: 20_000 });

  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("in a 390 px window with a mouse (as the screenshots take it), Preview link is a full tap target too", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const narrow = await browser.newContext({ viewport: { width: 390, height: 844 }, reducedMotion: "reduce" });
  const page = await narrow.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(page, baseURL);
  await editorMounted(page);
  await openProjectMenu(page);
  const share = page.getByRole("button", { name: "Preview link", exact: true });
  await expect(share).toBeVisible({ timeout: 15_000 });
  expect((await share.boundingBox())?.height ?? 0).toBeGreaterThanOrEqual(44);
  await narrow.close();
  expect(pageErrors).toEqual([]);
});

test("a second visitor opening the link leaves the first one's page as it is", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customers = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const first = await customers.newPage();
  first.on("pageerror", (error) => pageErrors.push(error.message));
  await first.goto(link);
  await expect(previewHeading(first)).toHaveText(heading, { timeout: 20_000 });
  // A mark in the first visitor's page: a page drawn again would not carry it.
  const shown = first.locator(".preview-visit__frame:not(.is-loading)");
  await shown.evaluate((frame: HTMLIFrameElement) => { (frame.contentWindow as Window & { mark?: number }).mark = 1; });

  const second = await customers.newPage();
  second.on("pageerror", (error) => pageErrors.push(error.message));
  await second.goto(link);
  await expect(previewHeading(second)).toHaveText(heading, { timeout: 20_000 });
  // Lex's tab answered the second visitor with a hello to the whole room before the second page could show. A file the
  // first page asks for now is answered by that tab after it, in order on the same socket: with the answer in, the first
  // page has heard the hello.
  const site = first.frames().find((frame) => frame.url().includes("/site/"))!;
  expect(await site.evaluate(async () => (await fetch("/asked-after-the-hello.txt")).status)).toBe(404);
  expect(await shown.evaluate((frame: HTMLIFrameElement) => (frame.contentWindow as Window & { mark?: number }).mark)).toBe(1);
  await expect(first.locator(".preview-visit__frame")).toHaveCount(1);

  await customers.close();
  expect(pageErrors).toEqual([]);
});

test("with the link open in a tab that is not running, a second tab's page and files come from the second tab", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customers = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // The first tab is told the preview is not running (as when its connection failed), so it is out of its room.
  const away = await customers.newPage();
  away.on("pageerror", (error) => pageErrors.push(error.message));
  let refused = 0;
  await away.route((url) => url.pathname.endsWith("/live"), (route) => { refused += 1; return route.fulfill({ status: 409 }); });
  await away.goto(link);
  await expect(away.getByRole("heading", { name: "Not running" })).toBeVisible({ timeout: 20_000 });
  // Its next look, five seconds on, is refused too: by then its service worker runs the page, and passes the look on
  // as the page sent it rather than fetch it itself (a fetch the page's route never sees).
  await expect.poll(() => refused, { timeout: 15_000 }).toBeGreaterThan(1);

  const here = await customers.newPage();
  here.on("pageerror", (error) => pageErrors.push(error.message));
  await here.goto(link);
  await expect(previewHeading(here)).toHaveText(heading, { timeout: 20_000 });
  // A file asked for now comes from the second tab, which can ask Lex's tab: a missing file is a 404, not a refusal.
  const site = here.frames().find((frame) => frame.url().includes("/site/"))!;
  expect(await site.evaluate(async () => (await fetch("/asked-after-the-hello.txt")).status)).toBe(404);
  // What the two pages themselves tell the service worker: the first is out of its room, the second can answer, and
  // neither has a frame still loading.
  const said = (await pageStates(customers)).sort((a, b) => Number(a?.ready) - Number(b?.ready));
  expect(said).toEqual([{ ready: false, open: false, leaving: false, loading: [] }, { ready: true, open: true, leaving: false, loading: [] }]);

  await customers.close();
  expect(pageErrors).toEqual([]);
});

test("with the link open in two running tabs, while one tab's connection is down the other answers for both", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customers = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  // The first tab's room socket goes through a route the test cuts as a network would; its reconnect is then held (a
  // socket that opens but never reaches the room).
  const away = await customers.newPage();
  away.on("pageerror", (error) => pageErrors.push(error.message));
  const sockets: { close(options?: { code?: number }): Promise<void> }[] = [];
  let hold = false;
  await away.routeWebSocket(/\/live(\?|$)/, (socket) => { if (!hold) socket.connectToServer(); sockets.push(socket); });
  await away.goto(link);
  await expect(previewHeading(away)).toHaveText(heading, { timeout: 20_000 });
  const here = await customers.newPage();
  here.on("pageerror", (error) => pageErrors.push(error.message));
  await here.goto(link);
  await expect(previewHeading(here)).toHaveText(heading, { timeout: 20_000 });

  hold = true;
  const cut = sockets.length;
  await sockets.at(-1)!.close({ code: 4000 });
  await expect.poll(() => sockets.length, { timeout: 20_000 }).toBeGreaterThan(cut);
  // The first tab says it cannot ask Lex's tab now, and a file neither tab asked for before comes from the second (a
  // 404 here, not the 504 of an ask that waited in vain).
  await expect.poll(async () => (await pageStates(customers)).map((state) => state?.ready).sort()).toEqual([false, true]);
  // It does not count as in its room either, so it is not the one asked for its own frame's files while another tab
  // may be there, even one that missed the service worker's question.
  const said = (await pageStates(customers)) as ({ ready?: boolean; open?: boolean } | undefined)[];
  expect(said.find((state) => state?.ready === false)).toMatchObject({ open: false });
  const site = here.frames().find((frame) => frame.url().includes("/site/"))!;
  expect(await site.evaluate(async () => (await fetch("/asked-while-the-other-is-down.txt")).status)).toBe(404);
  // A file the dropped tab's own frame asks for gets a quick 404 from the other tab, not a 504 after the wait. A ready
  // other tab is asked first with or without the fix; the `open: false` check above is the one that pins it.
  const awaySite = away.frames().find((frame) => frame.url().includes("/site/"))!;
  const asked = Date.now();
  expect(await awaySite.evaluate(async () => (await fetch("/asked-from-the-dropped-tab.txt")).status)).toBe(404);
  expect(Date.now() - asked).toBeLessThan(5_000);

  await customers.close();
  expect(pageErrors).toEqual([]);
});

test("with the link served from two of Lex's tabs, every visitor sees the same page: the one last saved (TOOLS-510)", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(150_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  // One visitor comes while Lex has one tab, the other after he opened a second one: both tabs serve the link.
  const customers = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const first = await customers.newPage();
  first.on("pageerror", (error) => pageErrors.push(error.message));
  await first.goto(link);
  await expect(previewHeading(first)).toHaveText(heading, { timeout: 20_000 });
  const second = await context.newPage();
  second.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(second, baseURL);
  await editorMounted(second);
  const later = await customers.newPage();
  later.on("pageerror", (error) => pageErrors.push(error.message));
  await later.goto(link);
  await expect(previewHeading(later)).toHaveText(heading, { timeout: 20_000 });

  // Lex types in the second tab, unsaved: neither visitor sees it.
  await lexTypes(second, " two");
  // fixed-wait: checks that something does not happen; 2 s is ample for an edit to reach a visitor.
  await first.waitForTimeout(2_000);
  await expect(previewHeading(first)).toHaveText(heading);
  await expect(previewHeading(later)).toHaveText(heading);

  // He saves in the second tab: both visitors show what he saved.
  await save(second);
  await expect(previewHeading(first)).toHaveText(`${heading} two`, { timeout: 20_000 });
  await expect(previewHeading(later)).toHaveText(`${heading} two`, { timeout: 20_000 });

  await customers.close();
  expect(pageErrors).toEqual([]);
});

test("a link in the site that sends no referrer opens its page in the preview, not outside it", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  await visitor.goto(link);
  await expect(previewHeading(visitor)).toHaveText(heading, { timeout: 20_000 });
  const frame = () => visitor.frames().find((each) => each.url().includes("/site/"))!;
  await frame().evaluate(() => {
    const out = document.createElement("a");
    out.href = "/about/";
    out.referrerPolicy = "no-referrer";
    out.id = "no-referrer";
    out.textContent = "About, without a referrer";
    out.style.cssText = "position: fixed; inset: 0 auto auto 0; z-index: 2147483647; background: white; padding: 8px";
    document.body.append(out);
  });
  const site = visitor.frameLocator(".preview-visit__frame:not(.is-loading)");
  await site.locator("#no-referrer").click();
  await expect(site.locator("h1")).toHaveText("About this project", { timeout: 20_000 });
  expect(new URL(frame().url()).pathname).toMatch(/\/site\/about\/$/);

  await customer.close();
  expect(pageErrors).toEqual([]);
});

type Holding = Window & { hold?: Set<string>; held?: { path: string; go: () => void }[]; asks?: Record<string, number> };
/** A visitor in a small window (so the About page scrolls) whose link page holds back the files named in `hold` until
 * the test lets them go: a page drawn again after an edit then waits behind the visible one. */
async function holdingVisitor(browser: Browser, link: string) {
  const customer = await browser.newContext({ viewport: { width: 360, height: 320 } });
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  await visitor.addInitScript(() => {
    if (window.top !== window) return;
    const holding = window as Holding;
    holding.hold = new Set();
    holding.held = [];
    holding.asks = {};
    const container = navigator.serviceWorker;
    const add = container.addEventListener.bind(container);
    container.addEventListener = (type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) => {
      if (type !== "message" || typeof listener !== "function") return add(type, listener, options);
      return add(type, (event: Event) => {
        const data = (event as MessageEvent).data as { type?: string; path?: string } | null;
        if (data?.type === "preview-get" && typeof data.path === "string") holding.asks![data.path] = (holding.asks![data.path] ?? 0) + 1;
        if (data?.type === "preview-get" && typeof data.path === "string" && holding.hold!.has(data.path)) holding.held!.push({ path: data.path, go: () => listener(event) });
        else listener(event);
      }, options);
    };
  });
  await visitor.goto(link);
  await expect(previewHeading(visitor)).toHaveText(heading, { timeout: 20_000 });
  return {
    customer, visitor,
    hold: (paths: string[]) => visitor.evaluate((paths) => { for (const path of paths) (window as Holding).hold!.add(path); }, paths),
    asked: (path: string) => visitor.evaluate((path) => (window as Holding).held!.some((item) => item.path === path), path),
    /** How often the page was asked for `path`, held or not. */
    asks: (path: string) => visitor.evaluate((path) => (window as Holding).asks![path] ?? 0, path),
    release: (path: string) => visitor.evaluate((path) => {
      const holding = window as Holding;
      holding.hold!.delete(path);
      const going = holding.held!.filter((item) => item.path === path);
      holding.held = holding.held!.filter((item) => item.path !== path);
      for (const item of going) item.go();
    }, path),
  };
}
/** Lex adds a word to his heading and saves it: visitors' pages are drawn again. */
async function lexEdits(lex: Page) {
  await lexTypes(lex, "!");
  await save(lex);
}
const framePath = (frame: Locator) => frame.evaluate((shown: HTMLIFrameElement) => shown.contentWindow!.location.pathname);

test("a page drawn again after an edit keeps where the visitor went and scrolled while it loaded", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");
  const { customer, visitor, hold, asked, release } = await holdingVisitor(browser, link);
  const shown = visitor.locator(".preview-visit__frame:not(.is-loading)");
  // A mark on the frame on show: the page drawn again is a new frame without it.
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.dataset.old = "1"; });

  // The home page drawn again after Lex's edit waits.
  await hold(["/"]);
  await lexEdits(lex);
  await expect.poll(() => asked("/"), { timeout: 20_000 }).toBe(true);
  await expect(visitor.locator(".preview-visit__frame.is-loading")).toHaveCount(1);
  // The page tells the service worker the address of the frame still loading (so a second tab could not take it),
  // and not the one on show.
  const loading = await visitor.locator(".preview-visit__frame.is-loading").evaluate((frame: HTMLIFrameElement) => frame.src);
  expect((await pageStates(customer)).map((state) => state?.loading)).toEqual([[loading]]);

  // Meanwhile the visitor goes to About and scrolls down it.
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.contentWindow!.location.href = new URL("about/", frame.contentWindow!.location.href).href; });
  await expect.poll(() => framePath(shown), { timeout: 20_000 }).toMatch(/\/site\/about\/$/);
  await expect(visitor.frameLocator(".preview-visit__frame:not(.is-loading)").locator("body")).toBeVisible();
  const scrolled = await shown.evaluate((frame: HTMLIFrameElement) => {
    const view = frame.contentWindow!;
    view.scrollTo(0, Math.floor((view.document.documentElement.scrollHeight - view.innerHeight) / 2));
    return view.scrollY;
  });
  expect(scrolled).toBeGreaterThan(50);

  // The held home page loads: About is drawn again in its place, where the visitor scrolled.
  await release("/");
  await expect(visitor.locator(".preview-visit__frame[data-old]")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame.is-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame")).toHaveCount(1);
  expect(await framePath(shown)).toMatch(/\/site\/about\/$/);
  await expect.poll(() => shown.evaluate((frame: HTMLIFrameElement) => frame.contentWindow!.scrollY)).toBe(scrolled);

  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("a page drawn again after an edit keeps the visitor's in-page # jump made while it loaded, without loading it again", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");
  const { customer, visitor, hold, asked, asks, release } = await holdingVisitor(browser, link);
  const shown = visitor.locator(".preview-visit__frame:not(.is-loading)");
  // The visitor is on About (which scrolls in this small window).
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.contentWindow!.location.href = new URL("about/", frame.contentWindow!.location.href).href; });
  await expect.poll(() => framePath(shown), { timeout: 20_000 }).toMatch(/\/site\/about\/$/);
  await expect(visitor.frameLocator(".preview-visit__frame:not(.is-loading)").locator("body")).toBeVisible();
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.dataset.old = "1"; });
  const before = await asks("/about/");

  // About drawn again after Lex's edit waits; meanwhile the visitor jumps to a part of the same page (only the `#` part
  // of the address changes) and scrolls.
  await hold(["/about/"]);
  await lexEdits(lex);
  await expect.poll(() => asked("/about/"), { timeout: 20_000 }).toBe(true);
  const scrolled = await shown.evaluate((frame: HTMLIFrameElement) => {
    const view = frame.contentWindow!;
    view.location.hash = "more";
    view.scrollTo(0, Math.floor((view.document.documentElement.scrollHeight - view.innerHeight) / 2));
    return view.scrollY;
  });
  expect(scrolled).toBeGreaterThan(50);

  // The held page loads: it takes the old one's place at once, with the visitor's address and scroll, and the page is
  // not asked for again.
  await release("/about/");
  await expect(visitor.locator(".preview-visit__frame[data-old]")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame.is-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame")).toHaveCount(1);
  expect(await shown.evaluate((frame: HTMLIFrameElement) => frame.contentWindow!.location.hash)).toBe("#more");
  await expect.poll(() => shown.evaluate((frame: HTMLIFrameElement) => frame.contentWindow!.scrollY)).toBe(scrolled);
  expect(await asks("/about/")).toBe(before + 1);

  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("a page drawn again after an edit leaves a page the visitor is still on the way to alone, and draws that one", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");
  const { customer, visitor, hold, asked, release } = await holdingVisitor(browser, link);
  const shown = visitor.locator(".preview-visit__frame:not(.is-loading)");
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.dataset.old = "1"; });

  await hold(["/", "/about/"]);
  await lexEdits(lex);
  await expect.poll(() => asked("/"), { timeout: 20_000 }).toBe(true);
  // The visitor clicks to About, which has not come yet.
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.contentWindow!.location.href = new URL("about/", frame.contentWindow!.location.href).href; });
  await expect.poll(() => asked("/about/"), { timeout: 20_000 }).toBe(true);

  // The home page drawn again loads first: it does not take the place of the page on its way to About.
  await release("/");
  await expect(visitor.locator(".preview-visit__frame.is-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame[data-old]")).toHaveCount(1);
  // About comes: the visitor is on it, and it is drawn again with the edit.
  await release("/about/");
  await expect(visitor.locator(".preview-visit__frame[data-old]")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame.is-loading")).toHaveCount(0, { timeout: 20_000 });
  await expect(visitor.locator(".preview-visit__frame")).toHaveCount(1);
  expect(await framePath(shown)).toMatch(/\/site\/about\/$/);

  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("a page the visitor started leaving but never left (a download, a mail link) is drawn again after a while", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");
  const { customer, visitor } = await holdingVisitor(browser, link);
  const shown = visitor.locator(".preview-visit__frame:not(.is-loading)");
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.dataset.old = "1"; });
  // The page says it is being left, and stays.
  await shown.evaluate((frame: HTMLIFrameElement) => { frame.contentWindow!.dispatchEvent(new Event("beforeunload")); });
  const left = Date.now();

  // The edit does not draw the page again while it may still be on its way...
  await lexEdits(lex);
  // fixed-wait: nothing on the visitor's page changes while the redraw waits; 3 s is ample for the edit to reach it.
  await visitor.waitForTimeout(3_000);
  await expect(visitor.locator(".preview-visit__frame.is-loading")).toHaveCount(0);
  await expect(visitor.locator(".preview-visit__frame[data-old]")).toHaveCount(1);
  // ...and once the service worker's own wait (20 s) is over, it does.
  await expect(visitor.locator(".preview-visit__frame[data-old]")).toHaveCount(0, { timeout: 40_000 });
  expect(Date.now() - left).toBeGreaterThan(15_000);
  await expect(visitor.locator(".preview-visit__frame")).toHaveCount(1);
  await expect(previewHeading(visitor)).toHaveText(`${heading}!`);
  expect(await framePath(shown)).toMatch(/\/site\/$/);

  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("the only visitor, gone while Lex edits and then back, sees that edit and the ones after it", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  // The visitor's room socket, through a route the test cuts as a network would, and keeps cut while `offline`.
  const sockets: { close(options?: { code?: number }): Promise<void> }[] = [];
  let offline = false;
  await visitor.routeWebSocket(/\/live(\?|$)/, (socket) => {
    if (offline) { void socket.close({ code: 4000 }); return; }
    socket.connectToServer();
    sockets.push(socket);
  });
  await visitor.goto(link);
  await expect(previewHeading(visitor)).toHaveText(heading, { timeout: 20_000 });
  await lex.locator(".repository-menu__trigger").click();
  await expect(previewLabel(lex)).toHaveText("1 watching", { timeout: 20_000 });

  // Gone and back with nothing edited: the visitor's page is left as it is, not drawn again (a mark on it stays).
  await previewHeading(visitor).evaluate((element) => element.setAttribute("data-kept", ""));
  offline = true;
  await sockets.at(-1)!.close({ code: 4000 });
  await expect(previewLabel(lex)).toHaveText("Waiting for customer", { timeout: 20_000 });
  offline = false;
  await expect(previewLabel(lex)).toHaveText("1 watching", { timeout: 30_000 });
  // A redraw that does not come shows nothing: wait past the most the host waits before its hello (ENTER_MS).
  // fixed-wait: checks that something does not happen
  await visitor.waitForTimeout(2_000);
  await expect(previewHeading(visitor)).toHaveAttribute("data-kept", "");

  // The visitor drops out, so nobody is in, and Lex edits meanwhile.
  offline = true;
  await sockets.at(-1)!.close({ code: 4000 });
  await expect(previewLabel(lex)).toHaveText("Waiting for customer", { timeout: 20_000 });
  await lex.keyboard.press("Escape");
  await lexTypes(lex, " away");
  await save(lex);

  // Back in: the edit saved while away shows, and so does the next one.
  offline = false;
  await expect(previewHeading(visitor)).toHaveText(`${heading} away`, { timeout: 30_000 });
  await lexTypes(lex, " back");
  await save(lex);
  await expect(previewHeading(visitor)).toHaveText(`${heading} away back`, { timeout: 20_000 });

  await customer.close();
  expect(pageErrors).toEqual([]);
});

test("a file the visitor's page asks for while its connection drops is asked for again once it is back", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await makeLink(lex);
  await lex.keyboard.press("Escape");

  const customer = await browser.newContext({ viewport: { width: 1280, height: 900 } });
  const visitor = await customer.newPage();
  visitor.on("pageerror", (error) => pageErrors.push(error.message));
  // The visitor's room socket, through a route the test cuts as a network would.
  const sockets: { close(options?: { code?: number }): Promise<void> }[] = [];
  await visitor.routeWebSocket(/\/live(\?|$)/, (socket) => { socket.connectToServer(); sockets.push(socket); });
  await visitor.goto(link);
  await expect(previewHeading(visitor)).toHaveText(heading, { timeout: 20_000 });
  const site = visitor.frames().find((frame) => frame.url().includes("/site/"))!;

  // The page asks for a file while its socket is gone; Lex's tab answers it once the room is back (a 404 here,
  // not the 504 of an ask that waited in vain).
  await sockets.at(-1)!.close({ code: 4000 });
  const status = site.evaluate(async () => (await fetch("/not-asked-before.txt")).status);
  expect(await status).toBe(404);
  await expect(previewHeading(visitor)).toHaveText(heading);

  await customer.close();
  expect(pageErrors).toEqual([]);
});
