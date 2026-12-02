import { expect, test, type Page } from "@playwright/test";
import { publishButton } from "./publish";

// Setup in the Inbox (TOOLS-188): a site Start your site made lists Name your site and Connect an agent (optional)
// at the top of the Inbox until each is done, with no Setup pill in the slim top bar. Against the fake GitHub's
// onboarding controls (see the top of server.ts).

const frame = (page: Page) => page.frameLocator(".native-preview-frame");
const pageErrors: string[] = [];

test.beforeEach(async ({ page, baseURL }) => {
  pageErrors.length = 0;
  page.on("pageerror", (error) => pageErrors.push(error.message));
  await page.goto(`${baseURL}/`);
  await page.request.post(`${baseURL}/__demo/slow?ms=0`);
  await control(page, baseURL, { reset: true });
  await page.evaluate(() => localStorage.clear());
});

test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

const control = (page: Page, baseURL: string | undefined, body: unknown) =>
  page.request.post(`${baseURL}/__demo/onboarding`, { data: body });
const file = (page: Page, baseURL: string | undefined, repo: string, path: string) =>
  page.request.get(`${baseURL}/__demo/file?repo=${repo}&path=${encodeURIComponent(path)}`);
const inboxButton = (page: Page) => page.getByRole("banner").getByRole("button", { name: "Inbox", exact: true });
const inbox = (page: Page) => page.getByRole("dialog", { name: "Inbox", exact: true });
const setupRows = (page: Page) => inbox(page).locator('[data-kind="setup"]');
const nameRow = (page: Page) => inbox(page).getByRole("button", { name: /^Name your site/ });
const agentRow = (page: Page) => inbox(page).getByRole("button", { name: /^Connect an agent/ });
const waiting = (page: Page) => page.evaluate(() => document.documentElement.hasAttribute("data-inbox-waiting"));

async function openRepository(page: Page, baseURL: string | undefined, name: string) {
  const repos = (await (await page.request.get(`${baseURL}/api/repositories`)).json()) as { id: number; name: string }[];
  const repo = repos.find((candidate) => candidate.name === name);
  expect(repo, `${name} is listed`).toBeTruthy();
  await page.goto(`${baseURL}/#repo=${repo!.id}&branch=main`);
  await page.reload();
}

async function startBlankSite(page: Page, baseURL: string | undefined, name = "blank-repo") {
  await control(page, baseURL, { repositories: "none", add: [{ name, kind: "empty" }] });
  await openRepository(page, baseURL, name);
  await expect(page.getByRole("heading", { name: "Start your site" })).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: /^Blank page/ }).click();
  await expect(frame(page).locator("a.site-name")).toBeVisible({ timeout: 30_000 });
}

async function openInbox(page: Page) {
  if (!(await inbox(page).isVisible())) await inboxButton(page).click();
  await expect(inbox(page)).toBeVisible();
}

test("a new site lists its setup in the Inbox, not a pill, and Save name takes its row away", async ({ page, baseURL }) => {
  await startBlankSite(page, baseURL);
  await expect(page.locator(".setup-pill, #setup-checklist")).toHaveCount(0);
  // Open setup rows light the Inbox's dot.
  await expect.poll(() => waiting(page)).toBe(true);
  await openInbox(page);
  await expect(setupRows(page)).toHaveText([/Name your site\s*Setup$/, /Connect an agent\s*Setup · Optional$/]);
  // The setup rows come before anything the checks found.
  await expect(inbox(page).locator(".inbox__row").first()).toHaveAttribute("data-key", "setup:name");

  // Name your site opens its form in the row, the repository's name in its field.
  await expect(nameRow(page)).toHaveAttribute("aria-expanded", "false");
  await nameRow(page).click();
  await expect(nameRow(page)).toHaveAttribute("aria-expanded", "true");
  const field = inbox(page).getByLabel("Site name");
  await expect(field).toBeFocused();
  await expect(field).not.toHaveValue("");
  await field.fill("Blank Studio");
  await inbox(page).getByRole("button", { name: "Save name" }).click();
  await expect(setupRows(page)).toHaveText([/Connect an agent/]);
  await expect(inbox(page).getByLabel("Site name")).toHaveCount(0);

  await page.keyboard.press("Escape");
  await publishButton(page).click();
  await expect(page.locator(".publish-menu__message")).toContainText("Saved to GitHub", { timeout: 30_000 });
  const config = JSON.parse(await (await file(page, baseURL, "blank-repo", ".editor/config.json")).text());
  expect(config.site.name).toBe("Blank Studio");
  // The page shows it too: its title, sharing title and header, as saved to GitHub (TOOLS-188).
  const home = await (await file(page, baseURL, "blank-repo", "index.html")).text();
  expect(home).toContain("<title>Blank Studio</title>");
  expect(home).toContain('<meta property="og:title" content="Blank Studio">');
  expect(home).toContain('<meta property="og:site_name" content="Blank Studio">');

  // Remembered: after a reload only Connect an agent is left, and the header says the new name.
  await page.reload();
  await expect(frame(page).locator("a.site-name")).toHaveText("Blank Studio", { timeout: 30_000 });
  await openInbox(page);
  await expect(setupRows(page)).toHaveText([/Connect an agent/]);
});

test("an empty name says so on the field, and the form keeps the keyboard", async ({ page, baseURL }) => {
  await startBlankSite(page, baseURL);
  await openInbox(page);
  await nameRow(page).focus();
  await page.keyboard.press("Enter");
  const field = inbox(page).getByLabel("Site name");
  await expect(field).toBeFocused();
  await field.fill("");
  await page.keyboard.press("Enter");
  await expect(inbox(page).getByText("Enter a name for the site.")).toBeVisible();
  await expect(field).toHaveAttribute("aria-invalid", "true");
  await expect(nameRow(page)).toHaveAttribute("aria-expanded", "true");
  // The row closes its form again.
  await nameRow(page).click();
  await expect(nameRow(page)).toHaveAttribute("aria-expanded", "false");
  await expect(inbox(page).getByLabel("Site name")).toHaveCount(0);
});

test("Connect an agent opens the project menu with Connect to MCP lit and focused", async ({ page, baseURL }) => {
  await startBlankSite(page, baseURL);
  await openInbox(page);
  // The Inbox is a white card, as in the sketch (TOOLS-188 new-user test: it was the tinted panel colour).
  const [panel, card] = await inbox(page).evaluate((element) => {
    const probe = document.createElement("div");
    probe.style.background = "var(--surface-card)";
    document.body.append(probe);
    const colours = [getComputedStyle(element).backgroundColor, getComputedStyle(probe).backgroundColor];
    probe.remove();
    return colours;
  });
  expect(panel).toBe(card);
  await agentRow(page).click();
  await expect(inbox(page)).toBeHidden();
  await expect(page.locator("#repository-actions")).toBeVisible();
  const entry = page.getByRole("button", { name: "Connect to MCP" });
  await expect(entry).toHaveClass(/is-spotlit/);
  await expect(entry).toBeFocused();
  // Lit means seen: a ring round the row, even when the click that got here leaves no focus ring.
  expect(await entry.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");
  await entry.blur();
  expect(await entry.evaluate((element) => getComputedStyle(element).outlineStyle)).not.toBe("none");
  await page.keyboard.press("Escape");
  await expect(page.locator("#repository-actions")).toBeHidden();
  await expect(page.locator(".agent-menu__action")).not.toHaveClass(/is-spotlit/);
});

test("with every setup row done and nothing found, the Inbox says All done and its dot goes", async ({ page, baseURL }) => {
  await startBlankSite(page, baseURL);
  await openInbox(page);
  await nameRow(page).click();
  await inbox(page).getByLabel("Site name").fill("Blank Studio");
  await inbox(page).getByRole("button", { name: "Save name" }).click();
  await expect(setupRows(page)).toHaveCount(1);
  // An agent connected once counts as done (what the editor remembers when one connects).
  await page.evaluate(() => {
    const key = Object.keys(localStorage).find((each) => each.startsWith("native-site-editor:setup:"))!;
    localStorage.setItem(key, JSON.stringify({ ...JSON.parse(localStorage.getItem(key)!), agent: true }));
  });
  await page.keyboard.press("Escape");
  await publishButton(page).click();
  await expect(page.locator(".publish-menu__message")).toContainText("Saved to GitHub", { timeout: 30_000 });
  await page.reload();
  await expect(frame(page).locator("a.site-name")).toBeVisible({ timeout: 30_000 });
  await openInbox(page);
  await expect(inbox(page).getByText("All done")).toBeVisible({ timeout: 30_000 });
  await expect(setupRows(page)).toHaveCount(0);
  await expect.poll(() => waiting(page)).toBe(false);
});

// 320: the narrowest phone still keeps every button of the bar on screen.
for (const width of [390, 320]) test(`on a phone the bar keeps the Inbox button, with its dot, on one row (${width})`, async ({ page, baseURL }) => {
  // TOOLS-188 new-user test: the phone bar had no Inbox, as the sketch has (sketch-phone-06).
  await page.setViewportSize({ width, height: 800 });
  await startBlankSite(page, baseURL);
  const menuButton = page.getByRole("banner").getByRole("button", { name: "Menu", exact: true });
  await menuButton.click();
  const sheet = page.getByRole("dialog", { name: "Menu", exact: true });
  await expect(sheet.getByRole("button", { name: /Set up your site|^Inbox/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(sheet).toBeHidden();
  await expect.poll(() => waiting(page)).toBe(true);
  await expect(inboxButton(page)).toBeVisible();
  const button = (await inboxButton(page).boundingBox())!;
  expect(button.height).toBeGreaterThanOrEqual(44);
  expect(button.x).toBeGreaterThanOrEqual(0);
  expect(button.x + button.width).toBeLessThanOrEqual(width);
  const menu = (await menuButton.boundingBox())!;
  expect(menu.x + menu.width).toBeLessThanOrEqual(width);
  expect((await page.locator(".topbar").boundingBox())!.height).toBeLessThanOrEqual(45);
  expect(await inboxButton(page).evaluate((element) => getComputedStyle(element, "::after").scale)).toBe("1");
  // One dot: the Menu's button leaves it to the Inbox's.
  expect(await menuButton.evaluate((element) => getComputedStyle(element, "::after").content)).toBe("none");
  await inboxButton(page).click();
  await expect(inbox(page)).toBeVisible();
  await expect(setupRows(page)).toHaveCount(2);
  const box = (await inbox(page).boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(width);
  await page.keyboard.press("Escape");
  await expect(inboxButton(page)).toBeFocused();
});

test.describe("phone", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });

  test("the Inbox's fields show words of 16 px or more, so a phone does not zoom in on them", async ({ page, baseURL }) => {
    await startBlankSite(page, baseURL);
    await openInbox(page);
    await nameRow(page).click();
    await expect(inbox(page).getByLabel("Site name")).toBeFocused();
    const fields = inbox(page).locator("input, textarea");
    expect(await fields.count()).toBeGreaterThan(0);
    for (const field of await fields.all())
      expect(await field.evaluate((element) => parseFloat(getComputedStyle(element).fontSize))).toBeGreaterThanOrEqual(16);
  });

  // 195 and 160: the 390 and 320 phones at 200% zoom. A one-word project name as long as a sentence wraps in the
  // Menu's heading instead of pushing the sheet wider than the screen.
  const long = "NorthwindInternationalHoldingsCustomerSupportPortal";
  for (const width of [390, 320, 195, 160]) test(`a long project name wraps in the Menu's heading, and every row stays on screen (${width})`, async ({ page, baseURL }) => {
    await page.setViewportSize({ width, height: 844 });
    await startBlankSite(page, baseURL, long);
    await page.getByRole("banner").getByRole("button", { name: "Menu", exact: true }).tap();
    const sheet = page.getByRole("dialog", { name: "Menu", exact: true });
    await expect(sheet).toBeVisible();
    const heading = sheet.locator(".top-bar-menu__title");
    await expect(heading).toContainText(long);
    // Wrapped, not cut: the name takes more than one line, and the page name shows whole.
    const name = heading.locator(".top-bar-menu__name");
    expect(await name.evaluate((element) => element.getBoundingClientRect().height > parseFloat(getComputedStyle(element).lineHeight))).toBe(true);
    const pageName = heading.locator(".top-bar-menu__page");
    expect(await pageName.evaluate((element) => element.scrollWidth <= element.clientWidth)).toBe(true);
    // Screen size is there, its buttons in the check below.
    await expect(sheet.getByRole("group", { name: "Screen size" })).toBeVisible();
    expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
    // The bar under the sheet needs about 290 px of its own; at 200% zoom only the sheet is checked.
    if (width >= 320) expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    for (const shown of [heading, ...await sheet.getByRole("button").all()]) {
      if (!(await shown.isVisible())) continue;
      const box = (await shown.boundingBox())!;
      expect(box.x).toBeGreaterThanOrEqual(0);
      expect(box.x + box.width).toBeLessThanOrEqual(width + 0.5);
    }
    await sheet.getByRole("button", { name: "Pages", exact: true }).tap();
    await expect(sheet).toBeHidden();
  });

  test("a long page title shows whole in the Menu's heading, and the Pages row keeps its arrow (320)", async ({ page, baseURL }) => {
    await page.setViewportSize({ width: 320, height: 844 });
    await startBlankSite(page, baseURL);
    const sheet = page.getByRole("dialog", { name: "Menu", exact: true });
    // The top bar's page name, which the Menu reads as it opens: a page whose title is long, and one longer still (a
    // home page is always "Home"). The editor writes its own name again whenever the site updates, which a busy machine
    // can make happen after the test set it, so the name is set and the Menu opened again until the Menu shows it.
    await expect(page.locator("#current-page")).toHaveText("Home");
    const pageName = sheet.locator(".top-bar-menu__title .top-bar-menu__page");
    for (const title of ["Aleksandra Wiśniewska-Kowalczyk's homepage", "Aleksandra Wiśniewska-Kowalczyk's homepage and portfolio"]) {
      await expect(async () => {
        if (await sheet.isVisible()) {
          await page.keyboard.press("Escape");
          await expect(sheet).toBeHidden();
        }
        await page.locator("#current-page").evaluate((element, title) => { element.textContent = title; }, title);
        await page.getByRole("banner").getByRole("button", { name: "Menu", exact: true }).tap();
        await expect(sheet).toBeVisible();
        await expect(pageName).toHaveText(`· ${title}`, { timeout: 1_000 });
      }).toPass({ timeout: 15_000 });
      // Every character of the heading's page name shows: it wraps instead of ending in an ellipsis.
      expect(await pageName.evaluate((element) => element.scrollWidth <= element.clientWidth), title).toBe(true);
      const headingBox = (await sheet.locator(".top-bar-menu__title").boundingBox())!;
      expect(headingBox.x + headingBox.width).toBeLessThanOrEqual(320 + 0.5);
      // The Pages row: the title may end in an ellipsis, but its arrow shows whole, inside the row.
      const pages = sheet.getByRole("button", { name: "Pages", exact: true });
      const row = (await pages.boundingBox())!;
      const arrow = pages.locator(".top-bar-menu__end svg");
      const arrowBox = (await arrow.boundingBox())!;
      expect(arrowBox.width).toBeGreaterThanOrEqual(15.5);
      expect(arrowBox.x + arrowBox.width, title).toBeLessThanOrEqual(row.x + row.width);
      expect(await arrow.evaluate((icon) => {
        const end = icon.parentElement!.getBoundingClientRect(), box = icon.getBoundingClientRect();
        return box.left >= end.left && box.right <= end.right + 0.5;
      }), title).toBe(true);
      expect(await sheet.evaluate((element) => element.scrollWidth - element.clientWidth)).toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();
    }
  });
});

test("an ordinary repository lists no setup rows", async ({ page, baseURL }) => {
  await page.goto(`${baseURL}/#repo=501&branch=main&file=index.html`);
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await expect(frame(page).locator(".hero h1")).toBeVisible({ timeout: 30_000 });
  await openInbox(page);
  await expect(inbox(page).locator(".inbox__list, .inbox__empty").first()).toBeVisible({ timeout: 30_000 });
  await expect(setupRows(page)).toHaveCount(0);
  await expect(page.locator(".setup-pill")).toHaveCount(0);
});
