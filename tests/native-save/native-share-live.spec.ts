import { expect, test, type Browser, type Page } from "@playwright/test";
import { openEditor, openPages } from "../support/scenarios";
import { clickOnText } from "./click-text";
import { editorMounted, storedDraft } from "./drafts";
import { GUEST_RENDERS_KEPT } from "../../src/live-session";

// Edit together (slice 30, ticket 58; CONTEXT.md "Synced session"): Lex shares the page he shows from the project
// menu's Edit together row (one row, as Connect to MCP: its dot and label are the state, the row the only control), and
// Anna opens the link in a browser with no sign-in, types her name and edits the heading. Her typing reaches his
// tab as his own unsaved change; her page has no Save, files, settings or agents, and calls nothing of the
// editor's API but the session's own route. Pressing the row again ends her session, and the link refuses from then on.
// Default fixture group: the real Worker routes (worker/app.ts `/api/live/share`, `/api/live/guest`) and relay.
const pageErrors: string[] = [];
const heading = "A native browser preview";
// A guest's page whose photo reads the test holds back (a big photo on a slow phone).
declare global {
  interface Window { holdReads?: boolean; releaseReads?: () => void }
}

const source = (page: Page) => page.evaluate(async () => (await import("/src/components/source-editor.ts")).getMountedSource("index.html") ?? "");

/** A browser with nobody signed in: a guest who only has the link. Every API path it calls is noted. */
async function guest(browser: Browser, phone = false) {
  const context = await browser.newContext(phone
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: "reduce" }
    : { viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.on("pageerror", (error) => pageErrors.push(error.message));
  const calls: string[] = [];
  // Each session socket's address: a guest's says its content goes to Lex's tab only (`routed=1`, TOOLS-385).
  const sockets: string[] = [];
  const note = (url: string) => {
    const path = new URL(url).pathname;
    if (/^\/(?:api|auth|mcp)\b/.test(path)) calls.push(path);
  };
  page.on("request", (request) => note(request.url()));
  page.on("websocket", (socket) => {
    note(socket.url());
    if (new URL(socket.url()).pathname === "/api/live/guest") sockets.push(socket.url());
  });
  return { context, page, calls, sockets };
}

test.beforeEach(() => { pageErrors.length = 0; });

// The project menu's Edit together row: the row (pressed to share or stop), its label, its dot and its copy icon.
const editRow = (page: Page) => page.locator('[data-share="edit"] .link-row__main');
const editLabel = (page: Page) => page.locator('[data-share="edit"] .link-row__label');
const editDot = (page: Page) => page.locator('[data-share="edit"] .link-row');
/** Lex shares from the project menu: the row says "Link copied" with the menu still open, then waits for a
 * collaborator; the link from the clipboard. */
async function share(lex: Page) {
  // Emptied first, so only this press's link can satisfy the poll below.
  await lex.evaluate(() => navigator.clipboard.writeText(""));
  await lex.locator(".repository-menu__trigger").click();
  await lex.getByRole("button", { name: "Edit together", exact: true }).click();
  await expect(editLabel(lex)).toHaveText("Link copied");
  await expect(editLabel(lex)).toBeVisible();
  await expect.poll(() => lex.evaluate(() => navigator.clipboard.readText())).toMatch(/\/live\?s=[a-f\d]{64}#k=[\w-]{43}&site=native-demo&by=/);
  const link = await lex.evaluate(() => navigator.clipboard.readText());
  await expect(editLabel(lex)).toHaveText("Waiting for collaborator", { timeout: 5_000 });
  await expect(editDot(lex)).toHaveAttribute("data-dot", "wait");
  await expect(lex.locator("#repository-actions").getByRole("textbox")).toHaveCount(0);
  await expect(lex.getByRole("button", { name: /Stop sharing|Copy edit link/ })).toHaveCount(0);
  await lex.keyboard.press("Escape");
  return link;
}
/** A guest opens the link, types a name and joins; resolves with the page's frame once it shows the heading. */
async function joins(visitor: Awaited<ReturnType<typeof guest>>, link: string, name: string, shows = heading) {
  await visitor.page.goto(link);
  await expect(visitor.page.getByRole("heading", { name: /^Edit native-demo with / })).toBeVisible();
  await visitor.page.getByLabel("Your name").fill(name);
  await visitor.page.getByRole("button", { name: "Join", exact: true }).click();
  const frame = visitor.page.frameLocator(".live-guest__frame");
  await expect(frame.locator(".hero h1")).toHaveText(shows, { timeout: 20_000 });
  return frame;
}
const ended = (page: Page) => page.getByRole("heading", { name: "This edit link has ended." });

/** Lex types `words` at the end of `selector`'s text on his page. */
async function typeInLex(lex: Page, selector: string, words: string) {
  const target = lex.frameLocator(".native-preview-frame").locator(selector);
  await clickOnText(target);
  await expect(target).toHaveAttribute("contenteditable", /.+/);
  await lex.keyboard.press("Control+End");
  await lex.keyboard.type(words, { delay: 30 });
  await lex.keyboard.press("Escape");
}

test("guests edit a heading through Lex's link; his Undo takes it back, they follow his page, and pressing the row again ends it", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  await expect(lex.frameLocator(".native-preview-frame").locator(".hero h1")).toHaveText(heading);
  const link = await share(lex);

  // Anna opens it, with no account: a name, then the page.
  const anna = await guest(browser);
  const annaFrame = await joins(anna, link, "Anna");
  // Lex's row names her, with her initial at its end, and its dot and the tile's turn green; the copy icon copies the
  // link again.
  await lex.locator(".repository-menu__trigger").click();
  await expect(editLabel(lex)).toHaveText("Editing with Anna", { timeout: 20_000 });
  await expect(lex.locator('[data-share="edit"] .link-row__end .person-chip')).toHaveText(["A"]);
  await expect(editDot(lex)).toHaveAttribute("data-dot", "on");
  await expect(lex.locator(".repository-menu__trigger")).toHaveAttribute("data-shared", "on");
  await lex.evaluate(() => navigator.clipboard.writeText(""));
  await editRow(lex).hover();
  await lex.locator('[data-share="edit"]').getByRole("button", { name: "Copy link" }).click();
  await expect(editLabel(lex)).toHaveText("Link copied");
  await expect.poll(() => lex.evaluate(() => navigator.clipboard.readText())).toBe(link);
  await lex.keyboard.press("Escape");
  await expect(anna.page.locator(".live-guest__people .person-chip").first()).toHaveAttribute("aria-label", /\(sharing\)$/);

  // She types in the heading: Lex sees it on his page, as his own unsaved change.
  const target = annaFrame.locator(".hero h1");
  await clickOnText(target);
  await expect(target).toHaveAttribute("contenteditable", /.+/);
  await anna.page.keyboard.press("End");
  await anna.page.keyboard.type(" together");
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(`${heading} together`);
  await expect(lex.frameLocator(".native-preview-frame").locator(".hero h1")).toHaveText(`${heading} together`);
  await expect.poll(async () => (await storedDraft(lex, "index.html"))?.content ?? "", { timeout: 10_000 }).toContain(`${heading} together`);
  // Her typing stays as she typed it while his tab writes it.
  await expect(target).toHaveText(`${heading} together`);

  // Ben joins too and sees her words, and her next letters as she types them; both in the same colour on each page.
  const ben = await guest(browser, true);
  const benFrame = await joins(ben, link, "Ben", `${heading} together`);
  // With Lex's tab in the background (no animation frames come), her letters still reach Ben.
  await lex.evaluate(() => {
    const scope = window as typeof window & { shownFrame?: typeof requestAnimationFrame };
    scope.shownFrame = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = () => 1;
    Object.defineProperty(document, "hidden", { configurable: true, get: () => true });
  });
  await anna.page.keyboard.type(" today");
  await expect(benFrame.locator(".hero h1")).toHaveText(`${heading} together today`, { timeout: 20_000 });
  await lex.evaluate(() => {
    const scope = window as typeof window & { shownFrame?: typeof requestAnimationFrame };
    window.requestAnimationFrame = scope.shownFrame!;
    Reflect.deleteProperty(document, "hidden");
  });
  await anna.page.keyboard.press("Escape");
  await expect(target).not.toHaveAttribute("contenteditable", /.+/);
  await lex.locator(".repository-menu__trigger").click();
  await expect(editLabel(lex)).toHaveText(/^Editing with (Anna, Ben|Ben, Anna)$/, { timeout: 20_000 });
  const colour = await lex.locator('[data-share="edit"] .link-row__end .person-chip', { hasText: "A" }).getAttribute("data-colour");
  await lex.keyboard.press("Escape");
  await expect(ben.page.locator('.live-guest__people .person-chip[aria-label="Anna"]')).toHaveAttribute("data-colour", colour!);

  // Nothing of the editor is on a guest's page, and they reached nothing of its API but the session's route.
  for (const name of [/save/i, /publish/i, /settings/i, /files/i, /agent/i, /connect/i])
    await expect(anna.page.getByRole("button", { name })).toHaveCount(0);
  await expect(anna.page.locator(".repository-menu, #explorer, .agent-menu")).toHaveCount(0);
  expect([...new Set(anna.calls)]).toEqual(["/api/live/guest"]);
  // Her content goes to Lex's tab only, never to Ben (TOOLS-385); her presence still reached him (her chip above).
  expect(anna.sockets.length).toBeGreaterThan(0);
  expect(anna.sockets.map((url) => new URL(url).searchParams.get("routed"))).toEqual(anna.sockets.map(() => "1"));

  // Lex's Undo takes the guest's typing back, on his page, in his draft and on theirs.
  await lex.getByRole("banner").getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => source(lex), { timeout: 20_000 }).not.toContain(`${heading} together`);
  await expect.poll(async () => (await storedDraft(lex, "index.html"))?.content ?? "", { timeout: 10_000 }).not.toContain(`${heading} together`);
  for (const frame of [annaFrame, benFrame]) await expect(frame.locator(".hero h1")).toHaveText(heading, { timeout: 20_000 });

  // The guests follow the page Lex shows.
  const explorer = await openPages(lex);
  await explorer.getByRole("treeitem", { name: /^About/ }).locator(":scope > .pages-row > .pages-label").click();
  await expect(lex.locator("#current-page")).toHaveAttribute("data-path", "about/index.html");
  for (const frame of [annaFrame, benFrame]) await expect(frame.locator("h1")).toHaveText("About this project", { timeout: 20_000 });

  // Pressing the row stops: their pages say the session ended, and the link refuses.
  await lex.locator(".repository-menu__trigger").click();
  await editRow(lex).click();
  for (const visitor of [anna, ben]) await expect(ended(visitor.page)).toBeVisible({ timeout: 15_000 });
  await expect(lex.getByRole("button", { name: "Edit together", exact: true })).toBeVisible();
  await expect(lex.locator(".repository-menu__trigger")).not.toHaveAttribute("data-shared");
  await lex.keyboard.press("Escape");

  const late = await guest(browser, true);
  const token = new URL(link).searchParams.get("s")!;
  expect((await late.page.request.get(`${baseURL}/api/live/guest?session=${token}`)).status()).toBe(410);
  await late.page.goto(link);
  await late.page.getByLabel("Your name").fill("Sam");
  await late.page.getByRole("button", { name: "Join", exact: true }).click();
  await expect(ended(late.page)).toBeVisible({ timeout: 15_000 });

  for (const visitor of [anna, ben, late]) await visitor.context.close();
  expect(pageErrors).toEqual([]);
});

// The guest's edit bar (TOOLS-185): on a picture, the editor's Media button (its image popup: shape, focus and crop,
// and Replace, which opens the editor's Media picker with the site's pictures or an upload); on a link, its Address;
// on text, the editor's heading level, text size and bold. Each change is Lex's own unsaved change, which his Undo
// takes back. On a computer the bar floats by the selection; on a phone it sits docked under the page.
const guestBar = (page: Page) => page.getByRole("toolbar", { name: "Edit bar" });
const imagePopup = (page: Page) => page.getByRole("dialog", { name: "Image", exact: true });
const chooser = (page: Page) => page.getByRole("dialog", { name: "Choose image", exact: true });
/** The guest's Media button, then the popup's Replace: the Media picker, as on Lex's bar. */
async function openChooser(page: Page) {
  await guestBar(page).locator(".edit-bar__media").click();
  await expect(imagePopup(page)).toBeVisible({ timeout: 20_000 });
  await imagePopup(page).getByRole("button", { name: "Replace", exact: true }).click();
  // Replace closes the popup and opens the picker, as on Lex's bar.
  await expect(imagePopup(page)).toBeHidden();
  await expect(chooser(page)).toBeVisible({ timeout: 20_000 });
  await expect(chooser(page)).not.toHaveAttribute("aria-busy", "true");
  return chooser(page);
}
const heroTag = async (page: Page) => (await source(page)).match(/<img\b[^>]*class="hero-image"[^>]*>/)?.[0] ?? "";
// A guest's upload: a photo of four coloured quarters (a photo can be trimmed; the fixture's SVGs cannot).
const quarters = (page: Page) => page.evaluate(() => {
  const canvas = document.createElement("canvas");
  canvas.width = 800; canvas.height = 400;
  const context = canvas.getContext("2d")!;
  [["#d22", 0, 0], ["#2a2", 400, 0], ["#22d", 0, 200], ["#dd2", 400, 200]].forEach(([colour, x, y]) => { context.fillStyle = colour as string; context.fillRect(x as number, y as number, 400, 200); });
  return canvas.toDataURL("image/jpeg", 0.9).split(",")[1];
});

test("guests swap, upload and crop a picture and change a link from the edit bar; Lex's Undo takes it all back", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  // A button-style link on the page itself (the starter's links are all in its shared header, which guests leave alone).
  await lex.evaluate(async () => {
    const editor = await import("/src/components/code-editor.ts");
    const before = editor.getMountedSource("index.html")!;
    const at = before.indexOf('<img class="hero-image"');
    if (at < 0) throw new Error("The fixture's hero picture was not found");
    editor.replaceActiveRange({ path: "index.html", start: at, end: at, expected: "", text: '<a class="hero-link" href="/about/" data-key="hero-link">Read more</a>\n    ' });
  });
  await expect(lex.frameLocator(".native-preview-frame").locator(".hero-link")).toHaveText("Read more");
  const start = await source(lex);
  const link = await share(lex);

  // Anna, on a computer: the bar floats by the picture she picks.
  const anna = await guest(browser);
  const annaFrame = await joins(anna, link, "Anna");
  // A guest's page shows the site's pictures as Lex's tab sends them (data addresses), not their paths.
  const shown = (await annaFrame.locator(".hero-image").getAttribute("src"))!;
  await annaFrame.locator(".hero-image").click();
  const bar = guestBar(anna.page);
  await expect(bar.locator(".edit-bar__kind")).toHaveText("Image");
  await expect(bar).not.toHaveAttribute("data-side", "docked");

  // Media, then the popup's Replace: the editor's Media picker with the site's pictures; Use is his change at once.
  const picker = await openChooser(anna.page);
  await picker.getByRole("button", { name: /^Filter:/ }).click();
  const filterMenu = anna.page.locator(".media-library__menu:not([hidden])");
  await expect(filterMenu).toBeVisible();
  await expect(filterMenu).toHaveCSS("position", "fixed");
  await expect(filterMenu).not.toHaveCSS("background-color", "rgba(0, 0, 0, 0)");
  await anna.page.keyboard.press("Escape");
  await expect(picker.getByRole("button", { name: "Choose images/placeholder.svg", exact: true })).toBeVisible();
  // Only choosing: no file details, no collections to manage.
  await expect(picker.getByRole("button", { name: "File details", exact: true })).toHaveCount(0);
  await picker.getByRole("button", { name: "Choose images/studio-desk.svg", exact: true }).click();
  await picker.getByRole("button", { name: "Use image", exact: true }).click();
  await expect(picker).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => heroTag(lex), { timeout: 20_000 }).toContain('src="/images/studio-desk.svg"');
  await expect(annaFrame.locator(".hero-image")).not.toHaveAttribute("src", shown, { timeout: 20_000 });

  // Or a picture from her computer, added in the picker: Use puts it in the site's pictures folder and on the page.
  await annaFrame.locator(".hero-image").click();
  await openChooser(anna.page);
  // A drawing she adds is refused when she uses it (it could carry a script), the reason in the picker, which stays.
  await picker.locator(".media-library__upload-input").setInputFiles({ name: "guest-drawing.svg", mimeType: "image/svg+xml",
    buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40"><rect width="80" height="40" fill="teal"/></svg>') });
  await expect(picker.locator(".media-library__chosen-name")).toHaveText("guest-drawing.svg", { timeout: 30_000 });
  await picker.getByRole("button", { name: "Use image", exact: true }).click();
  await expect(picker.locator(".media-library__message")).toHaveText(/Only a photo can be added/, { timeout: 20_000 });
  await expect(picker).toBeVisible();
  expect(await heroTag(lex)).toContain('src="/images/studio-desk.svg"');
  await picker.locator(".media-library__upload-input").setInputFiles({ name: "guest-quarters.jpg", mimeType: "image/jpeg", buffer: Buffer.from(await quarters(anna.page), "base64") });
  await expect(picker.locator(".media-library__chosen-name")).toHaveText("guest-quarters.jpg", { timeout: 30_000 });
  const useAdded = picker.getByRole("button", { name: "Use image", exact: true });
  await expect(useAdded).toBeEnabled({ timeout: 60_000 });
  await useAdded.click();
  await expect(picker).toHaveCount(0, { timeout: 30_000 });
  await expect.poll(() => heroTag(lex), { timeout: 20_000 }).toMatch(/src="\/images\/guest-quarters[^"]*\.(?:jpe?g|webp)"/);
  const uploaded = /src="([^"]+)"/.exec(await heroTag(lex))![1];

  // Media opens the editor's own image popup; a shape and a zoom, then Close, is his change: a trimmed copy.
  await annaFrame.locator(".hero-image").click();
  await bar.locator(".edit-bar__media").click();
  const popup = imagePopup(anna.page);
  await expect(popup).toBeVisible({ timeout: 20_000 });
  await expect(bar.locator(".edit-bar__media")).toHaveAttribute("aria-expanded", "true");
  await popup.getByRole("button", { name: /^Shape:/ }).click();
  await popup.getByRole("menuitemradio", { name: "Square", exact: true }).click();
  await popup.getByRole("slider", { name: "Zoom" }).fill("200");
  await anna.page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect.poll(() => heroTag(lex), { timeout: 30_000 }).toMatch(/aspect-ratio: 1 \/ 1/);
  await expect.poll(async () => /src="([^"]+)"/.exec(await heroTag(lex))?.[1], { timeout: 30_000 }).toMatch(/^\/[\w/]+\/guest-quarters[^"/]*-crop\.\w+$/);
  const cropped = /src="([^"]+)"/.exec(await heroTag(lex))![1];
  expect(cropped).not.toBe(uploaded);
  // A second crop is made on the picture her popup showed, the cropped copy (her page was never sent the original):
  // a new shape keeps that copy, never the original swapped back in under it.
  await annaFrame.locator(".hero-image").click();
  await bar.locator(".edit-bar__media").click();
  await expect(popup).toBeVisible({ timeout: 20_000 });
  await popup.getByRole("button", { name: /^Shape:/ }).click();
  await popup.getByRole("menuitemradio", { name: "16:9", exact: true }).click();
  await anna.page.keyboard.press("Escape");
  await expect(popup).toBeHidden();
  await expect.poll(() => heroTag(lex), { timeout: 30_000 }).toMatch(/aspect-ratio: 16 \/ 9/);
  expect(/src="([^"]+)"/.exec(await heroTag(lex))![1]).toBe(cropped);

  // Ben, on a phone: one bar docked under the page; the popup and the picker open full-screen, as on Lex's phone.
  const ben = await guest(browser, true);
  const benFrame = await joins(ben, link, "Ben");
  const benBar = guestBar(ben.page);
  await benFrame.locator(".hero-image").click();
  await expect(benBar).toHaveAttribute("data-side", "docked");
  const benPicker = await openChooser(ben.page);
  await expect(benPicker.getByRole("button", { name: "Choose images/studio-desk.svg", exact: true })).toBeVisible();
  await benPicker.getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(benPicker).toHaveCount(0);
  await benBar.locator(".edit-bar__media").click();
  const benPopup = imagePopup(ben.page);
  await expect(benPopup).toBeVisible({ timeout: 20_000 });
  // While his crop is open, Anna picks another picture there: his crop, made on the old one, is not put on hers.
  await annaFrame.locator(".hero-image").click();
  await openChooser(anna.page);
  await picker.getByRole("button", { name: "Choose images/studio-desk.svg", exact: true }).click();
  await picker.getByRole("button", { name: "Use image", exact: true }).click();
  await expect(picker).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => heroTag(lex), { timeout: 20_000 }).toContain('src="/images/studio-desk.svg"');
  const picked = await heroTag(lex);
  // A shape other than the 16:9 the picture already has, so his crop is a change.
  await benPopup.getByRole("button", { name: /^Shape:/ }).click();
  await benPopup.getByRole("menuitemradio", { name: "Square", exact: true }).click();
  await ben.page.keyboard.press("Escape");
  await expect(benPopup).toBeHidden();
  // Refused, and his bar says why on itself; pressing it clears it.
  const why = benBar.locator(".edit-bar__warning");
  await expect(why).toHaveText("The picture changed before your change arrived.", { timeout: 20_000 });
  // Read out too, and the docked bar stays inside his phone's screen.
  const said = ben.page.getByRole("status").filter({ hasText: "The picture changed before your change arrived." });
  await expect(said).toHaveCount(1);
  // Heard, never shown: it takes no room from his page.
  expect(await said.evaluate((line) => line.getBoundingClientRect().height)).toBeLessThanOrEqual(1);
  await expect(why).toHaveAccessibleName("The picture changed before your change arrived. (dismiss)");
  expect(await benBar.evaluate((bar) => bar.scrollWidth <= window.innerWidth)).toBe(true);
  // Its words are all there to read on his phone (a title shows only under a mouse).
  expect(await why.evaluate((button) => button.scrollWidth <= button.clientWidth && button.scrollHeight <= button.clientHeight)).toBe(true);
  await why.click();
  await expect(why).toHaveCount(0);

  // He changes the button's address there: Enter takes it, and it is Lex's change.
  await benFrame.locator(".hero-link").click();
  await expect(benBar.locator(".edit-bar__kind")).toHaveText("Link");
  await expect(benBar).toHaveAttribute("data-side", "docked");
  await benBar.getByRole("button", { name: "Address" }).click();
  const address = ben.page.locator(".edit-bar__popover").getByRole("combobox", { name: "Address" });
  await expect(address).toHaveValue("/about/");
  await address.fill("https://example.test/");
  await address.press("Enter");
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain('<a class="hero-link" href="https://example.test/" data-key="hero-link">');
  // Ben's crop was refused: Anna's picked picture is as she left it (the Undo count below would catch a late one).
  expect(await heroTag(lex)).toBe(picked);
  // A pick from his phone's picker is Lex's change too.
  await benFrame.locator(".hero-image").click();
  await openChooser(ben.page);
  await benPicker.getByRole("button", { name: "Choose images/placeholder.svg", exact: true }).click();
  await benPicker.getByRole("button", { name: "Use image", exact: true }).click();
  await expect(benPicker).toHaveCount(0, { timeout: 20_000 });
  await expect.poll(() => heroTag(lex), { timeout: 20_000 }).toContain("placeholder.svg");

  // Still nothing of the editor on a guest's page, and no editor API reached.
  for (const visitor of [anna, ben]) {
    for (const name of [/save/i, /publish/i, /settings/i, /files/i, /agent/i, /connect/i])
      await expect(visitor.page.getByRole("button", { name })).toHaveCount(0);
    expect([...new Set(visitor.calls)]).toEqual(["/api/live/guest"]);
  }

  // Lex's Undo takes the seven guest changes back, one step each, to the page he shared (and no further: his own link
  // stays): Ben's pick and address, then Anna's second pick, two crops, upload (its file and its place in one step) and first pick.
  const undo = lex.getByRole("banner").getByRole("button", { name: "Undo", exact: true });
  const steps: string[] = [];
  for (let step = 0; step < 7; step++) {
    const before = await source(lex);
    await undo.click();
    await expect.poll(() => source(lex), { timeout: 10_000, message: `Undo ${step + 1} changed the page\n${steps.join("\n")}` }).not.toBe(before);
    steps.push(await heroTag(lex));
  }
  expect(await source(lex), steps.join("\n")).toBe(start);
  for (const frame of [annaFrame, benFrame]) await expect(frame.locator(".hero-image")).toHaveAttribute("src", shown, { timeout: 20_000 });

  for (const visitor of [anna, ben]) await visitor.context.close();
  expect(pageErrors).toEqual([]);
});

test("guests change a heading's level, a paragraph's text size and bold from the edit bar; Lex's Undo takes each back", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const start = await source(lex);
  const link = await share(lex);
  const anna = await guest(browser);
  // Her session socket, through a route that can hold back what Lex's tab sends her (all of it, or only the renders)
  // and what she sends him, for a while. The room's frames are sealed, so only their size tells them apart: a render
  // carries the page, far larger than an answer, a caret or who is here.
  let holding: boolean | ((message: string | Buffer) => boolean) = false;
  let holdingOut = false;
  const renders = (message: string | Buffer) => typeof message !== "string" && message.byteLength > 1_024;
  const heldBack: (string | Buffer)[] = [], heldOut: (string | Buffer)[] = [];
  let toAnna: ((message: string | Buffer) => void) | undefined, toLex: ((message: string | Buffer) => void) | undefined;
  const release = () => { holding = false; heldBack.splice(0).forEach((message) => toAnna!(message)); };
  await anna.page.routeWebSocket(/\/api\/live\/guest/, (socket) => {
    const server = socket.connectToServer();
    socket.onMessage((message) => { if (holdingOut && typeof message !== "string") heldOut.push(message); else server.send(message); });
    server.onMessage((message) => {
      if (holding === true || typeof holding === "function" && holding(message)) { heldBack.push(message); return; }
      socket.send(message);
    });
    toAnna = (message) => socket.send(message);
    toLex = (message) => server.send(message);
  });
  const annaFrame = await joins(anna, link, "Anna");
  const bar = guestBar(anna.page);

  // The heading level, as on Lex's bar: H3 is his change, on his page and hers, and the bar keeps the heading. While
  // it is on its way the box shows H3 at once, waiting.
  await clickOnText(annaFrame.locator(".hero h1"));
  await expect(bar.locator(".edit-bar__kind")).toHaveText("Heading");
  const level = bar.getByRole("combobox", { name: "Heading level" });
  await expect(level).toHaveValue("h1");
  holding = true;
  await level.selectOption("h3");
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(`<h3 data-key="hero-title">${heading}</h3>`);
  await expect(bar.getByRole("combobox", { name: "Heading level" })).toHaveValue("h3");
  await expect(bar.getByRole("combobox", { name: "Heading level" })).toHaveAttribute("aria-disabled", "true");
  release();
  await expect(annaFrame.locator(".hero h3")).toHaveText(heading, { timeout: 20_000 });
  await expect(bar.getByRole("combobox", { name: "Heading level" })).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await expect(bar.getByRole("combobox", { name: "Heading level" })).toHaveValue("h3");

  // Her typing on its way holds the text controls: a change made then would name a page without her letters. Once
  // a render has them, H2 is written, not refused.
  await clickOnText(annaFrame.locator(".hero h3"));
  await anna.page.keyboard.press("Control+End");
  holding = renders;
  await anna.page.keyboard.type(" now", { delay: 30 });
  // At once: with no render, the controls wait at most two seconds after her last letter.
  await expect(bar.getByRole("combobox", { name: "Heading level" })).toHaveAttribute("aria-disabled", "true", { timeout: 1_000 });
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(`${heading} now</h3>`);
  expect(heldBack.length).toBeGreaterThan(0);
  release();
  await expect(bar.getByRole("combobox", { name: "Heading level" })).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  // A render that left before Lex's tab wrote her change does not show it: the controls wait for one that came after
  // his answer. Her change is held on its way while Lex types elsewhere, then her renders are held as it is answered.
  holdingOut = true;
  await bar.getByRole("combobox", { name: "Heading level" }).selectOption("h2");
  await expect.poll(() => heldOut.length, { timeout: 10_000 }).toBeGreaterThan(0);
  const before = await source(lex);
  await typeInLex(lex, ".hero p.lead", " Lex");
  await expect.poll(() => source(lex), { timeout: 20_000 }).not.toBe(before);
  // fixed-wait: the render of Lex's typing reaches Anna's page, so a render newer than her change is there.
  await anna.page.waitForTimeout(1_500);
  holding = renders;
  holdingOut = false;
  heldOut.splice(0).forEach((message) => toLex!(message));
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(`<h2 data-key="hero-title">${heading} now</h2>`);
  // His answer leaves as he writes, ahead of the render that shows it, which is held.
  await expect.poll(() => heldBack.length, { timeout: 20_000 }).toBeGreaterThan(0);
  // fixed-wait: her page opens and takes the answer that went through (an answer alone used to settle the change).
  await anna.page.waitForTimeout(300);
  await expect(bar.getByRole("combobox", { name: "Heading level" })).toHaveAttribute("aria-disabled", "true", { timeout: 100 });
  release();
  await expect(bar.getByRole("combobox", { name: "Heading level" })).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  await expect(bar.locator(".edit-bar__warning")).toHaveCount(0);

  // Text size and bold on the paragraph: each is his change, and the bar shows its state from his page.
  const lead = annaFrame.locator(".hero p.lead");
  await lead.click();
  await expect(bar.locator(".edit-bar__kind")).toHaveText("Paragraph");
  await expect(bar.getByRole("combobox", { name: "Heading level" })).toHaveCount(0);
  const size = bar.getByRole("combobox", { name: "Text size" });
  await expect(size).toHaveValue("default", { timeout: 20_000 });
  await size.selectOption("l");
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain('<p class="lead" data-key="hero-lead" style="font-size: 1.25rem">');
  await expect(lead).toHaveCSS("font-size", "20px", { timeout: 20_000 });
  await expect(bar.getByRole("combobox", { name: "Text size" })).toHaveValue("l", { timeout: 20_000 });
  const bold = bar.getByRole("button", { name: "Bold", exact: true });
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  await expect(bold).not.toHaveAttribute("aria-disabled", "true");
  // While Lex's answer is held back, the bar shows her Bold at once and its text controls wait: nothing else is sent.
  holding = true;
  await bold.click();
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain('style="font-size: 1.25rem"><strong>Edit plain HTML');
  await expect(bar.getByRole("button", { name: "Bold", exact: true })).toHaveAttribute("aria-pressed", "true");
  await expect(bar.getByRole("button", { name: "Bold", exact: true })).toHaveAttribute("aria-disabled", "true");
  const waiting = bar.getByRole("combobox", { name: "Text size" });
  await expect(waiting).toHaveAttribute("aria-disabled", "true");
  // A pick there anyway (Playwright refuses to pick in an aria-disabled select; a mouse can).
  await waiting.evaluate((select: HTMLSelectElement) => {
    select.value = "default";
    select.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await expect(bar.getByRole("combobox", { name: "Text size" })).toHaveValue("l");
  release();
  await expect(lead.locator("strong")).toHaveCount(1, { timeout: 20_000 });
  await expect(bar.getByRole("button", { name: "Bold", exact: true })).toHaveAttribute("aria-pressed", "true", { timeout: 20_000 });
  await expect(bar.getByRole("combobox", { name: "Text size" })).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  expect(await source(lex)).toContain('style="font-size: 1.25rem"><strong>Edit plain HTML');
  // The next change, made at once, names a page that has her Bold: it is written, not refused.
  await bar.getByRole("combobox", { name: "Text size" }).selectOption("default");
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain('<p class="lead" data-key="hero-lead"><strong>Edit plain HTML');
  await expect(bar.locator(".edit-bar__warning")).toHaveCount(0);

  // Still no Save, publish, files, settings or agents, and no editor API reached.
  for (const name of [/save/i, /publish/i, /settings/i, /files/i, /agent/i, /connect/i])
    await expect(anna.page.getByRole("button", { name })).toHaveCount(0);
  expect([...new Set(anna.calls)]).toEqual(["/api/live/guest"]);

  // Lex's Undo takes them all back (the guest's and his own typing too), one step at a time, to the page he shared.
  const undo = lex.getByRole("banner").getByRole("button", { name: "Undo", exact: true });
  for (let step = 0; step < 12 && await source(lex) !== start; step++) {
    const before = await source(lex);
    await undo.click();
    await expect.poll(() => source(lex), { timeout: 10_000, message: `Undo ${step + 1} changed the page` }).not.toBe(before);
  }
  expect(await source(lex)).toBe(start);
  await expect(annaFrame.locator(".hero h1")).toHaveText(heading, { timeout: 20_000 });
  await expect(annaFrame.locator(".hero p.lead strong")).toHaveCount(0);

  await anna.context.close();
  expect(pageErrors).toEqual([]);
});

test("guest Bold and Text size still reach Lex after more than 50 ongoing renders elsewhere", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await share(lex), anna = await guest(browser);
  const annaFrame = await joins(anna, link, "Anna");
  await annaFrame.locator(".hero p.lead").click();
  const bar = guestBar(anna.page), bold = bar.getByRole("button", { name: "Bold", exact: true });
  await expect(bold).toHaveAttribute("aria-pressed", "false");
  for (const control of ["Bold", "Text size"]) {
    // Keep edits 200 ms apart so the 1.2 s quiet period never arrives. The selected paragraph stays unchanged.
    await lex.evaluate(async ({ count, control }) => {
      const editor = await import("/src/components/source-editor.ts");
      for (let render = 1; render <= count; render++) {
        const text = editor.getMountedSource("index.html") ?? "";
        const found = /(<h1\b[^>]*data-key="hero-title"[^>]*>)([^<]*)(<\/h1>)/.exec(text);
        if (!found || found.index === undefined) throw new Error("The heading is not in the source.");
        const start = found.index + found[1]!.length;
        editor.replaceActiveRange({ path: "index.html", start, end: start + found[2]!.length, expected: found[2]!, text: `${control} ${render}` });
        // fixed-wait: space edits 200 ms apart to keep the guest's 1.2 s reread debounce from settling.
        await new Promise(resolve => setTimeout(resolve, 200));
      }
    }, { count: GUEST_RENDERS_KEPT + 5, control });
    await expect(annaFrame.locator(".hero h1")).toHaveText(`${control} ${GUEST_RENDERS_KEPT + 5}`);
    await expect(bold).not.toHaveAttribute("aria-disabled", "true");
    if (control === "Bold") {
      await bold.click();
      await expect.poll(() => source(lex), { timeout: 20_000 }).toContain('data-key="hero-lead"><strong>Edit plain HTML');
    } else {
      await bar.getByRole("combobox", { name: "Text size" }).selectOption("l");
      await expect.poll(() => source(lex), { timeout: 20_000 }).toContain('data-key="hero-lead" style="font-size: 1.25rem"><strong>Edit plain HTML');
    }
    await expect(bar.locator(".edit-bar__warning")).toHaveCount(0);
    await expect(bold).not.toHaveAttribute("aria-disabled", "true", { timeout: 20_000 });
  }
  await anna.context.close();
  expect(pageErrors).toEqual([]);
});

test("a guest's photo Cancelled while it is read is never sent, and the session ending closes her picker", async ({ page: lex, browser, baseURL, context }) => {
  test.setTimeout(150_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const start = await source(lex);
  const link = await share(lex);
  const anna = await guest(browser);
  // Her photo's read waits while the test holds it, as a big photo's would on a slow phone.
  await anna.page.addInitScript(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- called below with its own reader as `this`
    const read = FileReader.prototype.readAsDataURL;
    FileReader.prototype.readAsDataURL = function (this: FileReader, blob: Blob) {
      if (!window.holdReads) return read.call(this, blob);
      const before = window.releaseReads;
      window.releaseReads = () => { before?.(); read.call(this, blob); };
    };
  });
  const annaFrame = await joins(anna, link, "Anna");
  await annaFrame.locator(".hero-image").click();
  const picker = await openChooser(anna.page);
  await picker.locator(".media-library__upload-input").setInputFiles({ name: "late-quarters.jpg", mimeType: "image/jpeg", buffer: Buffer.from(await quarters(anna.page), "base64") });
  await expect(picker.locator(".media-library__chosen-name")).toHaveText("late-quarters.jpg", { timeout: 30_000 });
  const use = picker.getByRole("button", { name: "Use image", exact: true });
  await expect(use).toBeEnabled({ timeout: 60_000 });
  await anna.page.evaluate(() => { window.holdReads = true; });
  await use.click();
  await expect.poll(() => anna.page.evaluate(() => Boolean(window.releaseReads))).toBe(true);
  // Cancel while it is read: once read, nothing reaches Lex's page.
  await picker.getByRole("contentinfo").getByRole("button", { name: "Cancel", exact: true }).click();
  await expect(picker).toHaveCount(0);
  await anna.page.evaluate(() => {
    window.holdReads = false;
    window.releaseReads!();
  });
  // fixed-wait: nothing on either page shows a change that was never sent; an upload sent would have landed by now.
  await anna.page.waitForTimeout(3_000);
  expect(await source(lex)).toBe(start);

  // Lex stops sharing while her picker is open: the picker closes, and her page says the link has ended.
  await annaFrame.locator(".hero-image").click();
  await openChooser(anna.page);
  await lex.locator(".repository-menu__trigger").click();
  await editRow(lex).click();
  await expect(ended(anna.page)).toBeVisible({ timeout: 15_000 });
  await expect(chooser(anna.page)).toHaveCount(0);
  await lex.keyboard.press("Escape");
  expect(await source(lex)).toBe(start);

  await anna.context.close();
  expect(pageErrors).toEqual([]);
});

test("closing Lex's tab ends the session: the guest's page says so and the link refuses", async ({ browser, baseURL }) => {
  test.setTimeout(120_000);
  const lexContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] });
  const lex = await lexContext.newPage();
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  await openEditor(lex, baseURL);
  const link = await share(lex);
  const anna = await guest(browser);
  await joins(anna, link, "Anna");
  await lex.close();
  await expect(ended(anna.page)).toBeVisible({ timeout: 15_000 });
  const token = new URL(link).searchParams.get("s")!;
  expect((await anna.page.request.get(`${baseURL}/api/live/guest?session=${token}`)).status()).toBe(410);
  await anna.context.close();
  await lexContext.close();
  expect(pageErrors).toEqual([]);
});

test("a guest waits while Lex's connection drops and carries on when he is back; past 30 s the link has ended", async ({ browser, baseURL }) => {
  test.setTimeout(150_000);
  const lexContext = await browser.newContext({ viewport: { width: 1440, height: 1000 }, permissions: ["clipboard-read", "clipboard-write"] });
  const lex = await lexContext.newPage();
  lex.on("pageerror", (error) => pageErrors.push(error.message));
  // Lex's session socket, through a route the test can cut as a network would (no clean close) and keep closed.
  let refuse = false;
  const servers: { close(options?: { code?: number }): Promise<void> }[] = [];
  await lex.routeWebSocket(/\/api\/live\/share/, (socket) => {
    if (refuse) { void socket.close({ code: 1011 }); return; }
    servers.push(socket.connectToServer());
  });
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await share(lex);
  const anna = await guest(browser);
  const frame = await joins(anna, link, "Anna");
  const status = anna.page.locator(".live-guest__status");

  // Lex's row says it is reconnecting meanwhile, then names Anna again.
  await lex.locator(".repository-menu__trigger").click();
  await expect(editLabel(lex)).toHaveText("Editing with Anna", { timeout: 20_000 });
  await servers.at(-1)!.close({ code: 4000 });
  await expect(editLabel(lex)).toHaveText("Reconnecting…");
  await expect(editDot(lex)).toHaveAttribute("data-dot", "busy");
  await expect(status).toHaveText("Waiting for native-demo-user…");
  await expect(anna.page.locator(".live-guest__canvas")).toHaveAttribute("inert", "");
  await expect(status).toBeHidden({ timeout: 25_000 });
  await expect(editLabel(lex)).toHaveText("Editing with Anna", { timeout: 25_000 });
  await lex.keyboard.press("Escape");
  const target = frame.locator(".hero h1");
  await clickOnText(target);
  await expect(target).toHaveAttribute("contenteditable", /.+/);
  await anna.page.keyboard.press("End");
  await anna.page.keyboard.type(" again");
  await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(`${heading} again`);

  refuse = true;
  await servers.at(-1)!.close({ code: 4000 });
  await expect(status).toBeVisible();
  await expect(ended(anna.page)).toBeVisible({ timeout: 45_000 });
  await anna.context.close();
  await lexContext.close();
  expect(pageErrors).toEqual([]);
});

test("a join that cannot reach the session gives up and offers Join again", async ({ browser, baseURL }) => {
  test.setTimeout(60_000);
  const visitor = await guest(browser);
  // The socket opens but nothing ever answers, as on a connection that went away.
  await visitor.page.routeWebSocket(/\/api\/live\/guest/, () => undefined);
  await visitor.page.goto(`${baseURL}/live?s=${"a".repeat(64)}#k=${"A".repeat(43)}&site=native-demo&by=lex`);
  await visitor.page.getByLabel("Your name").fill("Anna");
  const join = visitor.page.getByRole("button", { name: /^Join/ });
  await join.click();
  await expect(join).toHaveText("Joining…");
  await expect(visitor.page.getByText("Couldn't join. Check your connection and try again.")).toBeVisible({ timeout: 15_000 });
  await expect(join).toHaveText("Join");
  await expect(join).toBeEnabled();
  await visitor.context.close();
  expect(pageErrors).toEqual([]);
});
test("an edit link that is cut short says so", async ({ browser, baseURL }) => {
  const visitor = await guest(browser);
  await visitor.page.goto(`${baseURL}/live?s=0123`);
  await expect(visitor.page.getByRole("heading", { name: "This edit link is not complete." })).toBeVisible();
  expect(visitor.calls).toEqual([]);
  await visitor.context.close();
  expect(pageErrors).toEqual([]);
});

test("a guest's dropped line locks typing until a fresh page and restores the missing letters once", async ({ page: lex, context, browser, baseURL }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await share(lex);
  const anna = await guest(browser);
  try {
    let cut = async () => {};
    let block = false, missing = 0, waitForPage = false;
    const held: (() => void)[] = [];
    await anna.page.routeWebSocket(/\/api\/live\/guest/, socket => {
      const server = socket.connectToServer();
      cut = () => server.close({ code: 4000 });
      socket.onMessage(message => {
        if (block && typeof message !== "string") { missing++; return; }
        server.send(message);
      });
      server.onMessage(message => {
        if (waitForPage && typeof message !== "string") held.push(() => socket.send(message));
        else socket.send(message);
      });
    });
    const frame = await joins(anna, link, "Anna");
    const title = frame.locator(".hero h1");
    const canvas = anna.page.locator(".live-guest__canvas");
    await clickOnText(title);
    await anna.page.keyboard.press("Control+End");
    await anna.page.keyboard.type(" mid");
    await expect.poll(() => source(lex)).toContain(heading + " mid");
    await expect(title).toHaveText(heading + " mid");
    block = true;
    await anna.page.keyboard.type("word");
    await expect(title).toHaveText(heading + " midword");
    await expect.poll(() => missing).toBeGreaterThanOrEqual(4);
    waitForPage = true;
    await cut();
    await expect(canvas).toHaveAttribute("inert", "");
    await expect(anna.page.locator(".live-guest__status")).toBeVisible();
    block = false;
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await expect(canvas).toHaveAttribute("inert", "");
    await anna.page.keyboard.type("ignored");
    waitForPage = false;
    held.splice(0).forEach(send => send());
    await expect(canvas).not.toHaveAttribute("inert", "", { timeout: 20_000 });
    await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(heading + " midword</h1>");
    await expect(title).toHaveText(heading + " midword");

    // A word still being composed has no text-edit message until the frame finishes it.
    await clickOnText(title);
    await expect(title).toHaveAttribute("contenteditable", /.+/);
    await title.evaluate(el => {
      el.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true }));
      el.textContent += "字";
      el.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true }));
    });
    await cut();
    await expect(canvas).toHaveAttribute("inert", "");
    await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(heading + " midword字</h1>");
    await expect(canvas).not.toHaveAttribute("inert", "", { timeout: 20_000 });

    // A fresh page arrives, but the retry never reaches the host. No receipt or new render follows.
    const words = anna.page.getByRole("region", { name: "Unconfirmed text" });
    const copy = anna.page.getByRole("button", { name: "Copy unconfirmed text" });
    await clickOnText(title);
    await anna.page.keyboard.press("Control+End");
    block = true;
    missing = 0;
    await anna.page.keyboard.insertText(" unanswered");
    await expect(title).toHaveText(heading + " midword字 unanswered");
    await expect.poll(() => missing).toBeGreaterThan(0);
    waitForPage = true;
    await cut();
    await expect(canvas).toHaveAttribute("inert", "");
    block = false;
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    block = true;
    missing = 0;
    waitForPage = false;
    held.splice(0).forEach(send => send());
    await expect.poll(() => missing).toBeGreaterThan(0);
    await expect(canvas).not.toHaveAttribute("inert", "", { timeout: 20_000 });
    block = false;
    await expect(words).toHaveText(heading + " midword字 unanswered");
    await expect(title).toHaveText(heading + " midword字");
    await anna.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await anna.page.bringToFront();
    await copy.focus();
    await anna.page.keyboard.press("Enter");
    await expect(anna.page.getByRole("button", { name: "Text copied" })).toBeVisible();
    await expect.poll(() => anna.page.evaluate(() => navigator.clipboard.readText())).toBe(heading + " midword字 unanswered");
    await expect(anna.page.locator(".live-guest__copy")).toBeHidden();
    await expect(anna.page.locator(".live-guest__bar")).toBeFocused();

    // The host changes the same heading before the guest returns. Leave the guest's words for copying.
    await clickOnText(title);
    await anna.page.keyboard.press("Control+End");
    block = true;
    missing = 0;
    const paragraph = " guest. We open the bakery at seven each morning. The first loaves come out just before we open. " +
      "Come early for the warm rolls or stay for coffee at the counter. If you need a few extra loaves for the weekend, " +
      "tell us on Thursday and we will put them aside for you. The shop closes at three on Saturdays and stays closed on Sundays.";
    await anna.page.keyboard.insertText(paragraph);
    await expect(title).toHaveText(heading + " midword字" + paragraph);
    await expect.poll(() => missing).toBeGreaterThan(0);
    waitForPage = true;
    await cut();
    await expect(canvas).toHaveAttribute("inert", "");
    block = false;
    await typeInLex(lex, ".hero h1", " host");
    await expect.poll(() => source(lex)).toContain("字 host");
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    waitForPage = false;
    held.splice(0).forEach(send => send());
    await expect(canvas).not.toHaveAttribute("inert", "", { timeout: 20_000 });
    await expect(words).toHaveText(heading + " midword字" + paragraph);
    await expect(anna.page.getByRole("status").filter({ hasText: "We open the bakery" })).toHaveCount(0);
    await anna.page.setViewportSize({ width: 360, height: 740 });
    await expect(anna.page.locator(".live-guest__people .person-chip")).toHaveCount(2, { timeout: 25_000 });
    for (const chip of await anna.page.locator(".live-guest__people .person-chip").all()) await expect(chip).toBeInViewport({ ratio: 1 });
    await expect(copy).toBeInViewport({ ratio: 1 });
    expect(await anna.page.locator(".live-guest__frame").evaluate(el => el.clientHeight)).toBeGreaterThan(740 * 0.7);
    expect(await words.evaluate(el => el.scrollHeight > el.clientHeight && el.clientHeight <= 3 * parseFloat(getComputedStyle(el).lineHeight) + 1)).toBe(true);
    await words.focus();
    await expect(words).toBeFocused();
    await anna.page.keyboard.press("End");
    await expect.poll(() => words.evaluate(el => el.scrollTop)).toBeGreaterThan(0);
    await anna.page.evaluate(() => {
      Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async () => { throw new Error("blocked"); } } });
    });
    await copy.click();
    await expect(anna.page.getByRole("status").filter({ hasText: "Select the text" })).toBeVisible();
    await expect(words).toHaveText(heading + " midword字" + paragraph);
    await anna.page.evaluate(() => { Reflect.deleteProperty(navigator, "clipboard"); });
    await anna.page.setViewportSize({ width: 1280, height: 900 });
    await expect(title).toHaveText(heading + " midword字 host");
    // Lose another edit, then stop sharing while the returning guest still waits for the page.
    await clickOnText(title);
    await anna.page.keyboard.press("Control+End");
    block = true;
    missing = 0;
    await anna.page.keyboard.insertText(" offline");
    await expect(title).toHaveText(heading + " midword字 host offline");
    await expect.poll(() => missing).toBeGreaterThan(0);
    waitForPage = true;
    await cut();
    await expect(canvas).toHaveAttribute("inert", "");
    block = false;
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await lex.locator(".repository-menu__trigger").click();
    await editRow(lex).click();
    await expect(ended(anna.page)).toBeVisible();
    await expect(anna.page.getByRole("status").filter({ hasText: "This edit link has ended." })).toContainText("Ask for a new link");
    await expect(words).toContainText("字 guest");
    await expect(words).toContainText("字 host offline");
    await expect(anna.page.locator(".live-guest__note-detail")).not.toContainText("字 guest");
    await anna.page.bringToFront();
    const text = await words.textContent();
    await copy.click();
    await expect(anna.page.getByRole("button", { name: "Text copied" })).toBeVisible();
    await expect(words).toBeHidden();
    await expect.poll(() => anna.page.evaluate(() => navigator.clipboard.readText())).toBe(text);
    await expect(anna.page.locator(".live-guest__copy")).toBeHidden();
    expect(await source(lex)).not.toContain(" host offline");
    expect(pageErrors).toEqual([]);
  } finally { await anna.context.close(); }
});

test("a send that fails after delivery still puts the guest’s word on the page once", async ({ page: lex, context, browser, baseURL }) => {
  test.setTimeout(120_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await share(lex);
  const anna = await guest(browser);
  try {
    const frame = await joins(anna, link, "Anna");
    const title = frame.locator(".hero h1");
    const canvas = anna.page.locator(".live-guest__canvas");
    await clickOnText(title);
    await expect(title).toHaveAttribute("contenteditable", /.+/);
    await anna.page.keyboard.press("Control+End");
    const word = " delivered" + "x".repeat(90);
    await anna.page.evaluate(() => {
      const send = Object.getOwnPropertyDescriptor(WebSocket.prototype, "send")!.value as WebSocket["send"];
      WebSocket.prototype.send = function (data) {
        send.call(this, data);
        // Only the pasted text is this large. Fail after the browser has taken it.
        if (this.url.includes("/api/live/guest") && data instanceof ArrayBuffer && data.byteLength > 260) {
          WebSocket.prototype.send = send;
          throw new Error("Connection interrupted");
        }
      };
    });
    await anna.page.keyboard.insertText(word);
    await expect.poll(() => anna.sockets.length, { timeout: 20_000 }).toBeGreaterThan(1);
    await expect(canvas).not.toHaveAttribute("inert", "", { timeout: 20_000 });
    await expect(title).toHaveText(heading + word);
    expect(await source(lex)).toContain(heading + word + "</h1>");

    expect(pageErrors).toEqual([]);
  } finally { await anna.context.close(); }
});

test("guest typing survives a frame reload, one Undo and a dropped connection", async ({ page: lex, context, browser, baseURL }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const link = await share(lex);
  const anna = await guest(browser);
  try {
    let cut = async () => {};
    let block = false, missing = 0;
    await anna.page.routeWebSocket(/\/api\/live\/guest/, socket => {
      const server = socket.connectToServer();
      cut = () => server.close({ code: 4000 });
      socket.onMessage(message => {
        if (block && typeof message !== "string") { missing++; return; }
        server.send(message);
      });
    });
    const frame = await joins(anna, link, "Anna");
    const title = frame.locator(".hero h1");
    const append = async (text: string) => {
      await clickOnText(title);
      await anna.page.keyboard.press("Control+End");
      await anna.page.keyboard.type(text);
    };
    const before = heading + " together";
    await append(" together");
    await expect.poll(() => source(lex)).toContain(before + "</h1>");
    const loaded = anna.page.waitForEvent("framenavigated", frame => frame.parentFrame() === anna.page.mainFrame());
    await title.evaluate(() => { setTimeout(() => location.reload(), 0); });
    await loaded;
    await expect(title).toHaveText(before);
    await append(" now");
    await expect.poll(() => source(lex)).toContain(before + " now</h1>");
    await anna.page.keyboard.press("Escape");
    await lex.getByRole("banner").getByRole("button", { name: "Undo", exact: true }).click();
    await expect.poll(() => source(lex)).toContain(before + "</h1>");
    await expect(title).toHaveText(before);
    block = true;
    await append(" again");
    await expect(title).toHaveText(before + " again");
    await expect.poll(() => missing).toBeGreaterThanOrEqual(6);
    await cut();
    await expect(anna.page.locator(".live-guest__canvas")).toHaveAttribute("inert", "");
    block = false;
    await expect.poll(() => source(lex), { timeout: 20_000 }).toContain(before + " again</h1>");
    await expect(anna.page.locator(".live-guest__canvas")).not.toHaveAttribute("inert", "");
    await append("!");
    await expect.poll(() => source(lex)).toContain(before + " again!</h1>");
    expect(pageErrors).toEqual([]);
  } finally { await anna.context.close(); }
});

test("a guest can copy a dropped edit after the first of two identical sections disappears", async ({ page: lex, context, browser, baseURL }) => {
  test.setTimeout(90_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await openEditor(lex, baseURL);
  await editorMounted(lex);
  const section = '<section class="twin"><p>Fresh bread</p></section>';
  const replace = (expected: string, text: string) => lex.evaluate(async ({ expected, text }) => {
    const modulePath = "/src/components/source-editor.ts";
    const editor: typeof import("../../src/components/source-editor") = await import(modulePath);
    const path = "index.html", start = editor.getMountedSource(path)?.indexOf(expected) ?? -1;
    if (start < 0) throw new Error("Missing section in the shared page.");
    editor.replaceActiveRange({ path, start, end: start + expected.length, expected, text });
  }, { expected, text });
  await replace("</h1>", "</h1>" + section + section);
  const link = await share(lex);
  const anna = await guest(browser);
  try {
    await anna.context.grantPermissions(["clipboard-read", "clipboard-write"]);
    let cut = async () => {};
    let block = false, missing = 0, hold = false;
    const held: (() => void)[] = [];
    await anna.page.routeWebSocket(/\/api\/live\/guest/, socket => {
      const server = socket.connectToServer();
      cut = () => server.close({ code: 4000 });
      socket.onMessage(message => {
        if (block && typeof message !== "string") { missing++; return; }
        server.send(message);
      });
      server.onMessage(message => {
        if (hold && typeof message !== "string") held.push(() => socket.send(message));
        else socket.send(message);
      });
    });
    const frame = await joins(anna, link, "Anna");
    const twins = frame.locator(".twin p");
    await expect(twins).toHaveCount(2);
    await clickOnText(twins.first());
    await anna.page.keyboard.press("Control+End");
    block = true;
    await anna.page.keyboard.insertText(" today");
    await expect(twins.first()).toHaveText("Fresh bread today");
    await expect.poll(() => missing).toBeGreaterThan(0);
    hold = true;
    await cut();
    const canvas = anna.page.locator(".live-guest__canvas");
    await expect(canvas).toHaveAttribute("inert", "");
    block = false;
    await replace(section, "");
    await expect(lex.frameLocator(".native-preview-frame").locator(".twin p")).toHaveCount(1);
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    hold = false;
    held.splice(0).forEach(send => send());
    await expect(canvas).not.toHaveAttribute("inert", "", { timeout: 20_000 });
    await expect(twins).toHaveText(["Fresh bread"]);
    expect(await source(lex)).toContain("</h1>" + section);
    await expect(anna.page.getByRole("region", { name: "Unconfirmed text" })).toHaveText("Fresh bread today");
    await anna.page.bringToFront();
    await anna.page.getByRole("button", { name: "Copy unconfirmed text" }).click();
    await expect.poll(() => anna.page.evaluate(() => navigator.clipboard.readText())).toBe("Fresh bread today");
    expect(pageErrors).toEqual([]);
  } finally { await anna.context.close(); }
});
