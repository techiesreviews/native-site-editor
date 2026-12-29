import { expect, test, type Page } from "@playwright/test";
import { sheetReady } from "./phone-menu";
import { filterTo } from "./media-filter";

// The explorer's size (media fix slice 104, audit C1; mock-up 05 v2, TOOLS-220): one box for Pages, Media and Files
// that runs from 6 px under the top bar to 12 px above the window's bottom, a sticky One bar, and action rows that
// stay in view. Default fixture group (the frozen native starter).
test.beforeEach(({ page }) => page.setDefaultTimeout(15_000));

const pane = (page: Page) => page.getByRole("region", { name: "Media", exact: true });
const explorer = (page: Page) => page.locator("#explorer");
const svg = (i: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"><rect width="40" height="30" fill="#${(i * 1234567 % 0xffffff).toString(16).padStart(6, "0")}"/></svg>`;

/** Thirty pictures nothing uses, so the grid scrolls and Clean up has many files to list. */
async function open(page: Page, baseURL: string | undefined) {
  await page.goto(baseURL!);
  for (let i = 1; i <= 30; i++)
    expect((await page.request.post(`${baseURL}/__demo/external-edit`, { data: { path: `images/spare-${i}.svg`, content: svg(i) } })).status()).toBe(204);
  await page.goto(`${baseURL}/#repo=501&branch=main&file=index.html`);
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await page.locator("#explorer-toggle").click();
}
async function box(page: Page) {
  return explorer(page).evaluate(element => {
    const { top, bottom, left, width } = element.getBoundingClientRect();
    return { top: Math.round(top), bottom: Math.round(bottom), left: Math.round(left), width: Math.round(width), viewport: innerHeight };
  });
}
async function tab(page: Page, name: "Pages" | "Media" | "Files") {
  await page.getByRole("tab", { name, exact: true }).click();
  if (name === "Media") await expect(pane(page).getByRole("button", { name: "Details for images/spare-1.svg", exact: true })).toBeVisible();
}

/** The shown list's bottom edge, which fills the box down to its 12px padding. */
const listBottom = (page: Page, selector: string) => page.locator(selector).evaluate(element => element.getBoundingClientRect().bottom);

/** Every tab shows the same box, reaching 12 px above the window's bottom, under the top bar;
 * the Pages and Files lists fill it and scroll inside. */
async function expectOneBox(page: Page) {
  await tab(page, "Pages");
  const pages = await box(page);
  expect(await listBottom(page, ".pages-tree")).toBeGreaterThanOrEqual(pages.bottom - 13);
  expect(pages.bottom).toBe(pages.viewport - 12);
  const bar = await page.locator(".topbar").evaluate(element => element.getBoundingClientRect().bottom);
  expect(pages.top).toBeGreaterThanOrEqual(Math.floor(bar) - 1);
  await tab(page, "Media");
  expect(await box(page)).toEqual(pages);
  await tab(page, "Files");
  expect(await box(page)).toEqual(pages);
  expect(await listBottom(page, "#files")).toBeGreaterThanOrEqual(pages.bottom - 13);
  const files = await page.locator("#files").evaluate(element => ({ overflow: getComputedStyle(element).overflowY, fits: element.getBoundingClientRect().bottom <= innerHeight }));
  expect(files).toEqual({ overflow: "auto", fits: true });
}

/** File details' Save row, Manage collections' New collection, and Clean up's Remove row are inside the window. */
async function expectActionsInView(page: Page) {
  await tab(page, "Media");
  await filterTo(pane(page), "Manage collections…");
  await expect(pane(page).getByRole("button", { name: "New collection", exact: true })).toBeInViewport({ ratio: 1 });
  await pane(page).getByRole("button", { name: "Back", exact: true }).click();
  await pane(page).getByRole("button", { name: "Details for images/spare-1.svg", exact: true }).click();
  // Save details shows once something changed (slice 123).
  await pane(page).getByRole("checkbox", { name: "Always keep", exact: true }).check();
  await expect(pane(page).getByRole("button", { name: "Save details", exact: true })).toBeInViewport({ ratio: 1 });
  await pane(page).getByRole("button", { name: "Back", exact: true }).first().click();
  await pane(page).getByRole("button", { name: "More", exact: true }).click();
  await page.getByRole("menuitem", { name: /^Clean up/ }).click();
  await pane(page).getByRole("button", { name: /^Nothing uses these/ }).click();
  await pane(page).getByRole("button", { name: "Select all", exact: true }).click();
  await expect(pane(page).getByRole("button", { name: "Review removal", exact: true })).toBeInViewport({ ratio: 1 });
  await pane(page).getByRole("button", { name: "Review removal", exact: true }).click();
  await expect(pane(page).getByRole("button", { name: /^Remove \d+ files$/ })).toBeInViewport({ ratio: 1 });
  await expect(pane(page).getByRole("button", { name: "Keep files", exact: true })).toBeInViewport({ ratio: 1 });
}

test.describe("on a computer", () => {
  test.use({ viewport: { width: 1280, height: 800 } });
  test("the explorer is one 760 px box from the left edge, with no gear; Media's One bar sits on the head row; actions stay in view", async ({ page, baseURL }) => {
    await open(page, baseURL);
    await expectOneBox(page);
    const panel = await box(page);
    expect(panel.width).toBe(760);
    expect(panel.left).toBe(8);
    const bar = await page.locator(".topbar").evaluate(element => element.getBoundingClientRect().bottom);
    expect(panel.top).toBe(Math.round(bar) + 6);

    // Site settings is in the project menu now, not a gear in the explorer.
    await expect(explorer(page).getByRole("button", { name: "Site settings", exact: true })).toHaveCount(0);

    // On Media the One bar (search, Filter, + and More) sits level with Pages | Media | Files.
    await tab(page, "Media");
    const [tabs, search] = await Promise.all([page.getByRole("tablist").boundingBox(), pane(page).getByLabel("Search media", { exact: true }).boundingBox()]);
    expect(Math.abs((tabs!.y + tabs!.height / 2) - (search!.y + search!.height / 2))).toBeLessThan(2);
    expect(search!.x).toBeGreaterThan(tabs!.x + tabs!.width);

    // Scrolling the grid keeps search, Collections and More in view.
    await tab(page, "Media");
    await pane(page).evaluate(element => { element.scrollTop = 400; });
    await expect.poll(() => pane(page).evaluate(element => element.scrollTop)).toBeGreaterThan(0);
    await expect(pane(page).getByLabel("Search media", { exact: true })).toBeInViewport({ ratio: 1 });
    await expect(pane(page).getByRole("button", { name: "More", exact: true })).toBeInViewport({ ratio: 1 });
    await pane(page).evaluate(element => { element.scrollTop = 0; });

    await expectActionsInView(page);

    // Neither the page button nor the Media tab carries a count (Lex, slice 122); More has Clean up's.
    await expect(page.locator(".media-count")).toHaveCount(0);
  });
  // Older Safari and Firefox place the box from script (src/components/dropdown.ts), not from the top bar's anchor.
  test("without CSS anchor positioning, the box hangs 6 px under the top bar, 8 px from the window's left edge", async ({ page, baseURL }) => {
    await page.addInitScript(() => {
      const supports = CSS.supports.bind(CSS);
      CSS.supports = ((property: string, value?: string) => !property.includes("position-area") && (value === undefined ? supports(property) : supports(property, value))) as typeof CSS.supports;
    });
    await open(page, baseURL);
    const bar = await page.locator(".topbar").evaluate(element => Math.round(element.getBoundingClientRect().bottom));
    expect(await explorer(page).evaluate(element => [element.style.left, element.style.top])).toEqual(["8px", `${bar + 6}px`]);
    const placed = await box(page);
    expect(placed.left).toBe(8);
    expect(placed.top).toBe(bar + 6);
  });
  test("before Media's library is there (loading, or a failed load), its text keeps its own row under the switch", async ({ page, baseURL }) => {
    await open(page, baseURL);
    await tab(page, "Media");
    const tabs = (await page.locator("#explorer-tabs").boundingBox())!;
    // What the tab holds while the library loads, and what a failed load leaves: a hint, no library.
    await page.locator("#explorer-media").evaluate(element => element.replaceChildren(Object.assign(document.createElement("p"), { className: "muted sidebar-hint", textContent: "Loading media…" })));
    const hint = (await page.locator("#explorer-media > .sidebar-hint").boundingBox())!;
    expect(hint.y).toBeGreaterThanOrEqual(tabs.y + tabs.height);
  });
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("the phone handle clears the explorer and works again after removing a file", async ({ page, baseURL }) => {
    await open(page, baseURL);
    await sheetReady(page);
    const handle = page.locator("#sheet-handle");
    const checkHandle = async () => {
      const panel = await box(page);
      const grip = await handle.evaluate(el => ({
        top: el.getBoundingClientRect().top, visible: el.checkVisibility({ visibilityProperty: true }),
      }));
      if (grip.visible) expect(grip.top).toBeGreaterThanOrEqual(panel.bottom);
    };
    await tab(page, "Media");
    await pane(page).getByRole("button", { name: "Details for images/placeholder.svg", exact: true }).click();
    await pane(page).getByRole("button", { name: "More for this file", exact: true }).click();
    await page.getByRole("menuitem", { name: "Remove…", exact: true }).click();
    await pane(page).getByRole("button", { name: "Remove file", exact: true }).click();
    await expect(pane(page).getByRole("button", { name: "More", exact: true })).toBeVisible();
    await checkHandle();
    await pane(page).getByRole("button", { name: "More", exact: true }).click();
    await page.getByRole("menuitem", { name: "Recently removed", exact: true }).click();
    await expect(pane(page).getByRole("heading", { name: "Recently removed" })).toBeVisible();
    await checkHandle();
    await page.keyboard.press("Escape");
    await expect(handle).toBeInViewport({ ratio: 1 });
    await handle.tap();
    await expect(handle).toHaveAttribute("aria-expanded", "true");
    await page.locator("#explorer-toggle").tap();
    await expect(pane(page).getByRole("heading", { name: "Recently removed" })).toBeVisible();
    await checkHandle();
    await pane(page).getByRole("button", { name: "Back", exact: true }).click();
    for (const name of ["Pages", "Files", "Media"] as const) {
      await tab(page, name);
      await checkHandle();
    }
    await page.keyboard.press("Escape");
    await handle.tap();
    await expect(handle).toHaveAttribute("aria-expanded", "false");
  });

  test("the explorer is one full-height box and the action rows stay in view", async ({ page, baseURL }) => {
    await open(page, baseURL);
    await expectOneBox(page);
    await expectActionsInView(page);
  });
});

test.describe("on a tablet", () => {
  test.use({ viewport: { width: 768, height: 1024 }, hasTouch: true });
  test("the top bar stays one row with a Publish count, and the explorer never covers Publish", async ({ page, baseURL }) => {
    await open(page, baseURL);
    await page.evaluate(async () => {
      const editor = await import("/src/components/code-editor.ts");
      const text = editor.getMountedSource("index.html");
      if (text === undefined) throw new Error("Missing source model");
      editor.replaceActiveRange({ path: "index.html", start: text.length, end: text.length, expected: "", text: "\n<!-- an edit to publish -->" });
    });
    const publish = page.locator(".publish-menu");
    await expect(publish).toContainText(/\d/);
    const [toggle, menu] = await Promise.all([page.locator("#explorer-toggle").boundingBox(), publish.boundingBox()]);
    // One row: Publish sits level with the page button.
    expect(Math.abs((toggle!.y + toggle!.height / 2) - (menu!.y + menu!.height / 2))).toBeLessThan(2);
    await tab(page, "Media");
    expect((await box(page)).top).toBeGreaterThanOrEqual(Math.ceil(menu!.y + menu!.height));
  });
});
