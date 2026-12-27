import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test, type Locator, type Page, type Route } from "@playwright/test";
import { storedDraft, storedDrafts } from "./drafts";
import { copyConnectionPrompt, waitForConnection } from "./mcp-prompt";

import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";

// An agent works on the site through the MCP site tools (worker/mcp.ts)
// while the editor tab is open: each change is queued, applied by the tab
// with the editor's own code (src/agent-site.ts), and shows at once in the
// preview as an ordinary unsaved draft (Undo, Save to GitHub). The official
// MCP client talks to the real worker handler on the native-save server;
// GitHub is the server's fake, which the agent never writes to.
const indexPath = "index.html";
const indexSource = readFileSync(resolve("fixtures/native-starter", indexPath), "utf8");
const pageErrors: string[] = [];

test.beforeEach(async ({ page }) => {
  pageErrors.length = 0;
  page.on("pageerror", (error) => pageErrors.push(error.message));
});
test.afterEach(() => {
  expect(pageErrors).toEqual([]);
});

const frame = (page: Page) => page.frameLocator(".native-preview-frame");
const undo = (page: Page) => page.locator(".code-editor__undo").first();

async function open(page: Page, baseURL: string | undefined) {
  await page.goto(`${baseURL}/#repo=501&branch=main&file=${encodeURIComponent(indexPath)}`);
  await expect(page.locator("#current-page")).toHaveAttribute("data-path", indexPath, { timeout: 30_000 });
  await expect(frame(page).locator(".hero h1")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
}

const draft = storedDraft;

// Connects an agent with the prompt "Connect to MCP" copies.
async function connectAgent(page: Page, baseURL: string | undefined) {
  await page.locator(".repository-menu__trigger").click();
  const { url, token } = await copyConnectionPrompt(page);
  await expect(page.getByRole("button", { name: "Wait for MCP", exact: true })).toBeVisible();
  await expect(page.locator(".agent-menu")).toHaveAttribute("data-state", "waiting");
  // Waiting shows only its one button: no explainer line, no links and no Turn off.
  // Beside the agents working now (ticket am-12), only the button.
  await expect(page.locator(".agent-menu > :not(.agent-menu__agents, .agent-menu__divider):visible")).toHaveText(["Wait for MCP"]);
  await expect(page.getByRole("button", { name: "Turn off", exact: true })).toHaveCount(0);
  expect(url).toBe(`${baseURL}/mcp`);
  const client = new Client({ name: "playwright-agent", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }),
  );
  await waitForConnection(page);
  await expect(page.getByRole("button", { name: "Disconnect MCP", exact: true })).toBeVisible({ timeout: 15_000 });
  await page.keyboard.press("Escape");
  return client;
}

function result(value: unknown): any {
  const text = (value as { content: { text: string }[] }).content[0].text;
  return JSON.parse(text);
}

// Abort at the receipt put, after the transaction has queued every draft write.
async function abortAgentCommit(page: Page) {
  await page.evaluate(() => {
    // eslint-disable-next-line @typescript-eslint/unbound-method -- Restore the exact method; every invocation below supplies its IDBObjectStore receiver.
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === "receipts" && this.transaction.objectStoreNames.contains("drafts")) {
        IDBObjectStore.prototype.put = put;
        throw new DOMException("Injected storage failure", "AbortError");
      }
      return put.apply(this, args);
    };
  });
}

for (const operation of ["make_component", "create_page", "move_file"] as const) {
  test(`${operation}: storage failure leaves no partial drafts; success undoes once`, async ({ page, baseURL }) => {
    await open(page, baseURL);
    const client = await connectAgent(page, baseURL);
    const call = async (name: string, args: Record<string, unknown> = {}) => client.callTool({ name, arguments: args });
    try {
      const home = result(await call("get_page", { page: "/" }));
      const args = operation === "make_component"
        ? { page: "/", element: home.sections.find((section: { key: string }) => section.key === "filler").id, tag: "section-atomic", expectedHash: home.hash }
        : operation === "create_page" ? { title: "Atomic page" }
        : { path: "about/index.html", to: "team/index.html", keepOldUrl: true };
      await abortAgentCommit(page);
      const failed = await call(operation, args);
      expect(failed.isError, JSON.stringify(failed)).toBe(true);
      expect(JSON.stringify(failed)).toContain("Nothing was changed; your drafts are as they were.");
      expect(await storedDrafts(page)).toEqual([]);
      expect((await call("read_file", { path: indexPath })).isError).toBeFalsy();
      const applied = await call(operation, args);
      expect(applied.isError, JSON.stringify(applied)).toBeFalsy();
      expect(result(applied).state).toBe("applied");
      await expect.poll(async () => (await storedDrafts(page)).length).toBeGreaterThan(0);
      await undo(page).click();
      await expect.poll(() => storedDrafts(page)).toEqual([]);
      await expect.poll(async () => result(await call("read_file", { path: indexPath })).content).toBe(indexSource);
    } finally { await client.close(); }
  });
}

test("make_component drafts files and whole-element slots in one undo step", { tag: "@smoke" }, async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    const home = await call("get_page", { page: "/" });
    const filler = home.sections.find((section: { key: string }) => section.key === "filler");
    const refused = await client.callTool({ name: "make_component", arguments: {
      page: "/", element: home.containers[0].id, tag: "section-main", expectedHash: home.hash,
    } });
    expect(refused.isError).toBe(true);
    for (const [element, fixed, reason] of [
      ["0", undefined, /component already/],
      ["1.1.0.1", undefined, /inside the component instance/],
      [filler.id, ["missing"], /Unknown fixed slot.*Slots in this plan: title/],
    ] as const) {
      const response = await client.callTool({ name: "make_component", arguments: {
        page: "/", element, tag: "section-refused", expectedHash: home.hash, ...(fixed ? { fixed } : {}),
      } });
      expect(response.isError).toBe(true);
      expect(JSON.stringify(response)).toMatch(reason);
    }
    const made = await call("make_component", { page: "/", element: filler.id, tag: "section-scroll", expectedHash: home.hash });
    expect(made.state).toBe("applied");
    expect(made.result.tag).toBe("section-scroll");
    const htmlPath = "components/section-scroll/section-scroll.html";
    const cssPath = "components/section-scroll/section-scroll.css";
    await expect.poll(async () => (await draft(page, indexPath))!.content).toContain("<section-scroll");
    const source = (await call("read_file", { path: indexPath })).content;
    expect(source).toMatch(/<h2[^>]*slot="title"[^>]*>Scroll to verify<\/h2>/);
    expect((await call("read_file", { path: htmlPath })).content).toContain('<slot name="title"><h2');
    expect((await call("read_file", { path: cssPath })).content).toContain(":host");
    expect(made.result.files).toBe(`${htmlPath}, ${cssPath}`);
    await undo(page).click();
    await expect.poll(async () => (await call("read_file", { path: indexPath })).content).toBe(indexSource);
    for (const path of [htmlPath, cssPath]) {
      expect((await client.callTool({ name: "read_file", arguments: { path } })).isError).toBe(true);
    }
    // Keeping title fixed removes it from this instance and preserves it in the template.
    const restored = await call("get_page", { page: "/" });
    const fixed = await call("make_component", { page: "/", element: filler.id, tag: "section-fixed", fixed: ["title"], expectedHash: restored.hash });
    expect(fixed.state).toBe("applied");
    expect((await call("read_file", { path: "components/section-fixed/section-fixed.html" })).content).toContain("Scroll to verify");
    const fixedSource = (await call("read_file", { path: indexPath })).content;
    expect(/<section-fixed\b[^>]*>([\s\S]*?)<\/section-fixed>/.exec(fixedSource)![1]).not.toContain('slot="title"');
  } finally {
    await client.close();
  }
});

test("make_component on the page's plain header writes its component and changes this page only", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const source = readFileSync(resolve("tests/fixtures/native-make-component-bands.html"), "utf8");
  expect((await page.request.post(`${baseURL}/__demo/external-edit`, { data: { path: indexPath, content: source } })).ok()).toBe(true);
  await page.reload();
  await expect(frame(page).getByRole("banner")).toBeVisible({ timeout: 30_000 });
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown>) => {
    const response = await client.callTool({ name, arguments: args });
    expect(response.isError, JSON.stringify(response)).toBeFalsy();
    return result(response);
  };
  try {
    const before = (await call("read_file", { path: "about/index.html" })).content;
    const home = await call("get_page", { page: "/" });
    // The plain header is the fixture's first body child, element 0.
    const made = await call("make_component", { page: "/", element: "0", tag: "site-page-header", expectedHash: home.hash });
    expect(made.state).toBe("applied");
    expect((await call("read_file", { path: "components/site-page-header/site-page-header.html" })).content).toContain("<header");
    expect((await call("read_file", { path: "components/site-page-header/site-page-header.css" })).content).toContain(":host");
    expect((await call("read_file", { path: indexPath })).content).toContain("<site-page-header>");
    expect((await call("read_file", { path: "about/index.html" })).content).toBe(before);
    await undo(page).click();
    await expect.poll(async () => (await call("read_file", { path: indexPath })).content).toBe(source);
    for (const extension of ["html", "css"]) expect(await draft(page, `components/site-page-header/site-page-header.${extension}`)).toBeUndefined();
  } finally { await client.close(); }
});

test("make_component refuses a heading and an image with the allowed containers and writes no drafts", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    const home = result(await client.callTool({ name: "get_page", arguments: { page: "/" } }));
    for (const [selector, tag] of [[".hero h1", "h1"], [".hero img", "img"]] as const) {
      await frame(page).locator(selector).first().click();
      await expect.poll(async () => {
        const response = await client.callTool({ name: "get_selection", arguments: {} });
        return response.isError ? undefined : result(response).element?.tag;
      }).toBe(tag);
      const selected = result(await client.callTool({ name: "get_selection", arguments: {} })).element;
      const response = await client.callTool({ name: "make_component", arguments: {
        page: "/", element: selected.id, tag: "refused-part", expectedHash: home.hash,
      } });
      expect(response.isError).toBe(true);
      expect(JSON.stringify(result(response))).toContain(`Make component works only on section, div, article, aside, figure, nav, header or footer; <${tag}> cannot become a component here.`);
    }
    expect(await draft(page, indexPath)).toBeUndefined();
    for (const path of ["components/refused-part/refused-part.html", "components/refused-part/refused-part.css"]) {
      expect(await draft(page, path)).toBeUndefined();
      expect((await client.callTool({ name: "read_file", arguments: { path } })).isError).toBe(true);
    }
    expect(result(await client.callTool({ name: "get_page", arguments: { page: "/" } })).hash).toBe(home.hash);
    await expect(frame(page).locator(".hero h1")).toHaveText("A native browser preview");
  } finally {
    await client.close();
  }
});

test("an agent edits a page, adds and removes a section, creates a page and sets its details while the editor is open", { tag: "@smoke" }, async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  try {
    // The tab shares the site as soon as the agent is connected.
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    const site = await call("get_site");
    expect(site.editor.openFile).toBe(indexPath);
    expect(site.pages[0]).toMatchObject({ route: "/", file: indexPath });
    expect(site.pages.map((item: { route: string }) => item.route)).toEqual(["/", "/about/"]);
    expect(site.components.find((item: { tag: string }) => item.tag === "feature-block")).toMatchObject({ section: true, slots: ["title", "body"] });
    expect(site.settings).toEqual({ file: ".editor/config.json", name: "Native Studio" });
    expect(site.stylesheets).toEqual([{ file: "styles/site.css", imports: [] }]);
    expect(site.notFound).toBeNull();
    expect(site.pages[0]).toMatchObject({ title: "Native Studio", description: "A small site built from plain HTML, CSS and shared components." });

    // Page text through edit_file: the preview shows it, as a draft with Undo.
    const home = await call("get_page", { page: "/" });
    expect(home.html).toBe(indexSource);
    expect(home.sections.map((section: { key?: string }) => section.key)).toEqual(["hero", "cards", "filler"]);
    const edited = await call("edit_file", {
      path: indexPath,
      expectedHash: home.hash,
      edits: [{ oldText: "A native browser preview", newText: "Edited by an agent" }],
    });
    expect(edited.state).toBe("applied");
    await expect(frame(page).locator(".hero h1")).toHaveText("Edited by an agent");
    expect((await draft(page, indexPath))!.content).toContain("Edited by an agent");
    // A stale hash is refused, and nothing changes.
    const stale = await client.callTool({ name: "edit_file", arguments: { path: indexPath, expectedHash: home.hash, edits: [{ oldText: "Edited", newText: "x" }] } });
    expect(stale.isError).toBe(true);

    // A section component after the hero, then removed again.
    const edited2 = await call("get_page", { page: "/", source: false });
    expect(edited2.hash).toBe(edited.result.hash);
    const added = await call("add_section", { page: "/", component: "feature-block", expectedHash: edited2.hash, after: "1.0" });
    expect(added.state).toBe("applied");
    expect(added.result.section).toBe("1.1");
    await expect(frame(page).locator("main > feature-block")).toHaveCount(1);
    await expect(frame(page).locator("main > feature-block:nth-child(2)")).toHaveCount(1);
    const withSection = await call("get_page", { page: "/", source: false });
    const beforeMove = (await call("read_file", { path: "index.html" })).content;
    expect(withSection.sections.map((section: { tag: string }) => section.tag)).toEqual(["section", "feature-block", "section", "section"]);
    // Moved to the end, then removed.
    const moved = await call("move_section", { page: "/", section: "1.1", after: "1.3", expectedHash: withSection.hash });
    expect(moved.state).toBe("applied");
    await expect(frame(page).locator("main > feature-block:last-child")).toHaveCount(1);
    const movedPage = await call("get_page", { page: "/", source: false });
    const afterMove = (await call("read_file", { path: "index.html" })).content;
    // By the editor's move engine: the section's own lines move, no blank line is added or left behind.
    const blankLines = (source: string) => source.match(/\n[ \t]*(?=\r?\n)/g)?.length ?? 0;
    expect(blankLines(afterMove)).toBe(blankLines(beforeMove));
    expect(afterMove).toMatch(/\n([ \t]*)<feature-block[^\n]*(?:\n[^\n]*)*?\n\1<\/feature-block>\n[ \t]*<\/main>/);
    const removed = await call("remove_section", { page: "/", section: "1.3", expectedHash: movedPage.hash });
    expect(removed.state).toBe("applied");
    await expect(frame(page).locator("main > feature-block")).toHaveCount(0);
    // The user's Undo takes the agent's last change back.
    await undo(page).click();
    await expect(frame(page).locator("main > feature-block")).toHaveCount(1);

    // The site gets an address, and the home page its canonical and og:url.
    const config = await call("read_file", { path: ".editor/config.json" });
    await call("edit_file", { path: ".editor/config.json", expectedHash: config.hash, edits: [{ oldText: '"name": "Native Studio"', newText: '"name": "Native Studio",\n    "url": "https://studio.example"' }] });
    const head = await call("read_file", { path: indexPath });
    await call("edit_file", {
      path: indexPath,
      expectedHash: head.hash,
      edits: [{ oldText: '<meta property="og:title"', newText: '<link rel="canonical" href="https://studio.example/">\n  <meta property="og:url" content="https://studio.example/">\n  <meta property="og:title"' }],
    });
    await expect.poll(async () => (await call("get_site")).settings?.url).toBe("https://studio.example/");

    // A new page under the site, opened in the editor, then its details.
    const created = await call("create_page", { title: "Our team" });
    expect(created.state).toBe("applied");
    expect(created.result).toMatchObject({ file: "our-team/index.html", route: "/our-team/" });
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", "our-team/index.html");
    await expect(page.locator("#current-page")).toHaveText("Our team");
    await expect(frame(page).locator("main")).toBeEmpty();
    const details = await call("set_page_details", { page: "/our-team/", title: "Meet our team", description: "The people behind the studio." });
    expect(details.state).toBe("applied");
    const made = (await draft(page, "our-team/index.html"))!.content;
    expect(made).toContain("<title>Meet our team</title>");
    expect(made).toContain('<meta name="description" content="The people behind the studio.">');
    // Its own address, not the home page's; og:title and og:description follow.
    expect(made).toContain('<link rel="canonical" href="https://studio.example/our-team/">');
    expect(made).toContain('<meta property="og:url" content="https://studio.example/our-team/">');
    expect(made).toContain('<meta property="og:title" content="Meet our team">');
    expect(made).toContain('<meta property="og:description" content="The people behind the studio.">');
    const after = await call("get_site");
    expect(after.pages.find((item: { route: string }) => item.route === "/our-team/")).toMatchObject({ file: "our-team/index.html", title: "Meet our team", description: "The people behind the studio.", new: true });
    expect(after.changes).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: "M", path: indexPath }),
      expect.objectContaining({ kind: "A", path: "our-team/index.html" }),
    ]));

    await undo(page).click();
    await expect.poll(async () => (await draft(page, "our-team/index.html"))?.content).toContain("<title>Our team</title>");
    expect((await draft(page, "our-team/index.html"))!.content).not.toContain("The people behind the studio.");

    // open_page shows another page; nothing reached GitHub.
    expect((await call("open_page", { page: "/about/" })).state).toBe("applied");
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", "about/index.html");
    const snapshot = await (await page.request.get(`/api/snapshot?repo=native-demo-user/native-demo&branch=main`)).json();
    expect((snapshot.tree as { path: string }[]).some((item) => item.path === "our-team/index.html")).toBe(false);
  } finally {
    await client.close();
  }
});

test("an agent measures elements as the preview renders them: box, computed styles, matching rules and text contrast", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const inspect = async (args: Record<string, unknown>) => {
    const response = await client.callTool({ name: "inspect_preview", arguments: args });
    return { isError: Boolean(response.isError), body: result(response) };
  };
  try {
    // By selector: the heading and the lead, inked on the page's background.
    const bySelector = await inspect({ selector: ".hero h1, .hero .lead" });
    expect(bySelector.isError, JSON.stringify(bySelector.body)).toBe(false);
    expect(bySelector.body.state).toBe("applied");
    const report = bySelector.body.result;
    expect(report.route).toBe("/");
    expect(report.matched).toBe(2);
    expect(report.viewport.width).toBeGreaterThan(200);
    const [heading, lead] = report.elements;
    expect(heading).toMatchObject({ file: indexPath, tag: "h1", text: "A native browser preview", visible: true });
    expect(heading.contrast).toMatchObject({ ratio: 14.77, text: "#20231f", background: "#f6f7f3", largeText: true, AA: true, AAA: true });
    expect(heading.styles["margin"]).toBe("0px 0px 12px");
    expect(heading.rules).toEqual(expect.arrayContaining([expect.objectContaining({ file: "styles/site.css", selector: ".hero h1" })]));
    expect(lead.contrast).toMatchObject({ ratio: 5.57, text: "#5c665a", largeText: false, AA: true, AAA: false });
    expect(lead.styles["font-size"]).toBe("18px");
    const box = await frame(page).locator(".hero h1").boundingBox();
    expect(heading.box.height).toBeCloseTo(box!.height, 0);

    // By the id get_page gives, on another page, which the editor then shows.
    const about = await client.callTool({ name: "get_page", arguments: { page: "/about/", source: false } });
    const section = result(about).sections[0];
    const byId = await inspect({ page: "/about/", element: section.id });
    expect(byId.isError, JSON.stringify(byId.body)).toBe(false);
    expect(byId.body.result.elements[0]).toMatchObject({ file: "about/index.html", element: section.id, tag: section.tag });
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", "about/index.html");

    // Nothing to measure is said plainly.
    const none = await inspect({ selector: ".no-such-thing" });
    expect(none.isError).toBe(true);
    expect(none.body.message).toContain("Nothing on the page shown matches");
    const bad = await inspect({ selector: "h1[" });
    expect(bad.isError).toBe(true);
    expect(bad.body.message).toContain("Not a CSS selector");
  } finally {
    await client.close();
  }
});

test("Disconnect MCP revokes the agent's token; after a reload Wait for MCP copies a new prompt and Disconnect MCP ends the unused token too", { tag: "@smoke" }, async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  try {
    await page.locator(".repository-menu__trigger").click();
    await page.getByRole("button", { name: "Disconnect MCP", exact: true }).click();
    await expect(page.getByRole("button", { name: "Connect to MCP", exact: true })).toBeVisible();
    await expect(client.callTool({ name: "get_site", arguments: {} })).rejects.toThrow();
  } finally {
    await client.close().catch(() => undefined);
  }
  // A new token: the first one's prompt is still on the clipboard.
  const { token } = await copyConnectionPrompt(page);
  await expect(page.getByRole("button", { name: "Wait for MCP", exact: true })).toBeVisible();
  // After a reload the tab no longer has that token, but its agent may still connect: Wait for MCP
  // stays, and its press copies a new prompt, leaving the first token alone.
  await page.reload();
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const fresh = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await page.getByRole("button", { name: "Wait for MCP", exact: true }).click();
  const { token: next } = await (await fresh).json() as { token: string };
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${next}`);
  const list = (each: string) => page.request.post(`${baseURL}/mcp`, {
    headers: { Authorization: `Bearer ${each}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  expect((await list(token)).status()).toBe(200);
  // An agent on the new prompt, then Disconnect MCP: every token of the site ends, the unused one too.
  const agent = new Client({ name: "playwright-agent", version: "1.0.0" });
  await agent.connect(new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${next}` } } }));
  try {
    await waitForConnection(page);
    await page.getByRole("button", { name: "Disconnect MCP", exact: true }).click();
    await expect(page.getByRole("button", { name: "Connect to MCP", exact: true })).toBeVisible();
  } finally { await agent.close().catch(() => undefined); }
  expect((await list(token)).status()).toBe(401);
  expect((await list(next)).status()).toBe(401);
});

// The clipboard is shared by the tests of a worker: the prompt the tab copies once it has shared
// its context (start() in src/components/agent-menu.ts) must win over an earlier test's prompt.
test("an agent connects with this tab's prompt while an earlier prompt is still on the clipboard", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const stale = `ase_${"0".repeat(64)}`;
  await page.evaluate((token) => navigator.clipboard.writeText(`Server: \`${location.origin}/mcp\`\n\nAuthorization: \`Bearer ${token}\``), stale);
  // Hold the tab's first connection check, so its prompt is copied only after it is released.
  let release!: () => void;
  const released = new Promise<void>((done) => (release = done));
  let held!: () => void;
  const holding = new Promise<void>((done) => (held = done));
  let first = true;
  await page.route("**/api/agent/connections", async (route) => {
    if (first) {
      first = false;
      held();
      await released;
    }
    await route.continue();
  });
  const connecting = connectAgent(page, baseURL);
  await holding;
  // clipboard-ready: the tab cannot have copied its prompt while its connection check is held.
  expect(await page.evaluate(() => navigator.clipboard.readText())).toContain(stale);
  release();
  const client = await connecting;
  try {
    // The agent reached this tab's session, not an earlier test's.
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).editor?.openFile, { timeout: 15_000 }).toBe(indexPath);
  } finally {
    await client.close();
  }
});

test("an MCP client connected by OAuth reaches the open editor tab",async ({ page, context, baseURL }) => {
  await open(page, baseURL);
  const callback = `${baseURL}/oauth-test-callback`;
  const registered = await (await page.request.post("/auth/mcp/register", {
    data: { client_name: "Playwright OAuth", redirect_uris: [callback] },
  })).json();
  const verifier = `verifier-${"x".repeat(40)}-${Date.now()}`;
  const challenge = await page.evaluate(async (verifier) => {
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)));
    return btoa(String.fromCharCode(...digest)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  }, verifier);
  const authorize = new URL("/auth/mcp/authorize", baseURL);
  for (const [key, value] of Object.entries({
    response_type: "code",
    client_id: registered.client_id,
    redirect_uri: callback,
    code_challenge: challenge,
    code_challenge_method: "S256",
    state: "xyz",
    resource: `${baseURL}/mcp`,
  })) authorize.searchParams.set(key, value);

  // The consent page, in another tab of the same signed-in browser.
  const consent = await context.newPage();
  await consent.goto(authorize.href);
  await expect(consent.getByRole("heading", { name: "Connect Playwright OAuth to your site" })).toBeVisible();
  await consent.getByRole("radio", { name: /native-demo-user\/native-demo\b/ }).check();
  // Allow sends the browser back to the client with the code.
  const redirected = consent.waitForRequest(/oauth-test-callback/);
  await consent.getByRole("button", { name: "Allow" }).click();
  const returned = new URL((await redirected).url());
  expect(returned.searchParams.get("state")).toBe("xyz");
  const token = await (await page.request.post("/auth/mcp/token", {
    form: {
      grant_type: "authorization_code",
      code: returned.searchParams.get("code")!,
      client_id: registered.client_id,
      redirect_uri: callback,
      code_verifier: verifier,
    },
  })).json();
  expect(token.token_type).toBe("Bearer");
  await consent.close();

  // The editor tab heard of the connection and shares its site.
  const client = new Client({ name: "playwright-oauth", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), {
    requestInit: { headers: { Authorization: `Bearer ${token.access_token}` } },
  }));
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).editor?.openFile, { timeout: 15_000 }).toBe(indexPath);
    await page.locator(".repository-menu__trigger").click();
    await waitForConnection(page);
    const opened = result(await client.callTool({ name: "open_page", arguments: { page: "/about/" } }));
    expect(opened.state).toBe("applied");
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", "about/index.html");
  } finally {
    await client.close();
  }
});

test("a component an agent creates opens its new stylesheet beside the page", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  const htmlPath = "components/hero-banner/hero-banner.html";
  const cssPath = "components/hero-banner/hero-banner.css";
  const template = '<section data-key="hero-banner">\n  <h2 data-key="banner-title"><slot name="title">A new banner</slot></h2>\n</section>\n';
  const stylesheet = "h2 {\n  color: rebeccapurple;\n}\n";
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    await call("write_file", { path: htmlPath, content: template });
    await call("write_file", { path: cssPath, content: stylesheet });
    await expect.poll(async () => (await call("get_site")).components.find((item: { tag: string }) => item.tag === "hero-banner")?.section, { timeout: 15_000 }).toBe(true);
    const home = await call("get_page", { page: "/", source: false });
    expect((await call("add_section", { page: "/", component: "hero-banner", expectedHash: home.hash, after: "1.0" })).state).toBe("applied");

    await expect.poll(async () => (await draft(page, htmlPath))?.content).toBe(template);
    await expect.poll(async () => (await draft(page, cssPath))?.content).toBe(stylesheet);
    const insertedPage = (await call("get_page", { page: "/" })).html;

    // A template child keeps the page instance selected and its ordinary CSS.
    await frame(page).locator("main > hero-banner h2").click();
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", indexPath);
    await expect(page.locator("#secondary-title")).toHaveText("styles/site.css");

    // Enter the shared template explicitly to open its sibling stylesheet.
    await page.getByRole("tree", { name: "Page structure" })
      .getByRole("treeitem", { name: /^Hero banner/ }).locator(".page-structure__label").click();
    const bar = page.getByRole("toolbar", { name: "Edit bar" });
    await expect(bar.locator(".edit-bar__kind")).toHaveText("Hero banner");
    await bar.getByRole("button", { name: "Edit Hero banner component", exact: true }).click();
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", htmlPath);
    await expect(page.locator("#secondary-title")).toHaveText(cssPath);
    await expect(page.locator("#content-secondary .view-lines")).toContainText("rebeccapurple");
    await expect(page.locator("#status")).not.toContainText("Could not open");
    expect((await call("get_page", { page: "/" })).html).toBe(insertedPage);
    expect((await draft(page, htmlPath))?.content).toBe(template);
    expect((await draft(page, cssPath))?.content).toBe(stylesheet);
  } finally {
    await client.close();
  }
});

test("a component whose slot holds a heading puts that heading in the page", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    await call("write_file", {
      path: "components/page-banner/page-banner.html",
      content: '<section data-key="page-banner">\n  <slot name="title"><h2 data-key="banner-title">A new banner</h2></slot>\n  <slot name="action"><a href="/about/" data-key="banner-action">Get in touch</a></slot>\n</section>\n',
    });
    await expect.poll(async () => (await call("get_site")).components.find((item: { tag: string }) => item.tag === "page-banner")?.section, { timeout: 15_000 }).toBe(true);
    const home = await call("get_page", { page: "/", source: false });
    expect((await call("add_section", { page: "/", component: "page-banner", expectedHash: home.hash, after: "1.0" })).state).toBe("applied");

    await expect.poll(async () => (await draft(page, indexPath))?.content).toContain(
      `<page-banner>\n    <h2 slot="title">A new banner</h2>\n    <a slot="action" href="/about/">Get in touch</a>\n  </page-banner>`,
    );
    await expect(frame(page).locator("main > page-banner > h2")).toHaveText("A new banner");
    await expect(frame(page).locator("main > page-banner > h2")).toBeVisible();
  } finally {
    await client.close();
  }
});

test("clicking a section component's own area selects it on the page, and Remove takes it out of the page alone", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  const templatePath = "components/page-banner/page-banner.html";
  const template = '<section data-key="page-banner">\n  <slot name="title"><h2 data-key="banner-title">A new banner</h2></slot>\n</section>\n';
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    await call("write_file", { path: templatePath, content: template });
    await call("write_file", { path: "components/page-banner/page-banner.css", content: "section {\n  padding: 48px;\n}\n" });
    await expect.poll(async () => (await call("get_site")).components.find((item: { tag: string }) => item.tag === "page-banner")?.section, { timeout: 15_000 }).toBe(true);
    const home = await call("get_page", { page: "/", source: false });
    expect((await call("add_section", { page: "/", component: "page-banner", expectedHash: home.hash, after: "1.0" })).state).toBe("applied");
    const banner = frame(page).locator("main > page-banner");
    await expect(frame(page).locator("main > page-banner > h2")).toBeVisible();

    // The padding belongs to the template's <section>; the instance is selected.
    await banner.click({ position: { x: 8, y: 8 } });
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", indexPath);
    await page.getByRole("toolbar", { name: "Edit bar" }).getByRole("button", { name: "Remove" }).click();
    await expect(banner).toHaveCount(0);
    // Back to the committed page, so its draft is gone.
    await expect.poll(async () => (await draft(page, indexPath))?.content ?? indexSource).toBe(indexSource);
    expect((await draft(page, templatePath))!.content).toBe(template);
    await expect(page.locator("#current-page")).toHaveAttribute("data-path", indexPath);
  } finally {
    await client.close();
  }
});

test("an optional slot's fallback hides once the page removes what filled it", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    await call("write_file", {
      path: "components/page-banner/page-banner.html",
      content: '<section data-key="page-banner">\n  <slot name="title"><h2 data-key="banner-title">A new banner</h2></slot>\n  <div class="actions" data-key="banner-actions">\n    <slot name="primary"><a href="/about/" data-key="banner-primary">Get in touch</a></slot>\n    <slot name="secondary"><a href="/" data-key="banner-secondary">See our work</a></slot>\n  </div>\n</section>\n',
    });
    await expect.poll(async () => (await call("get_site")).components.find((item: { tag: string }) => item.tag === "page-banner")?.section, { timeout: 15_000 }).toBe(true);
    const home = await call("get_page", { page: "/", source: false });
    expect((await call("add_section", { page: "/", component: "page-banner", expectedHash: home.hash, after: "1.0" })).state).toBe("applied");
    const banner = frame(page).locator("main > page-banner");
    await expect(banner.locator("> a")).toHaveCount(2);
    await expect(banner.getByRole("link", { name: "See our work" })).toBeVisible();

    // The page's second button goes: the template's own "See our work" does not come back.
    const added = await call("read_file", { path: indexPath });
    const secondary = /\n\s*<a slot="secondary"[^\n]*<\/a>/.exec(added.content)![0];
    await call("edit_file", { path: indexPath, expectedHash: added.hash, edits: [{ oldText: secondary, newText: "" }] });
    await expect(banner.locator("> a")).toHaveCount(1);
    await expect(banner.getByRole("link", { name: "See our work" })).toBeHidden();
    await expect(banner.getByRole("link", { name: "Get in touch" })).toBeVisible();

    // Both gone: the empty row goes too.
    const one = await call("read_file", { path: indexPath });
    const primary = /\n\s*<a slot="primary"[^\n]*<\/a>/.exec(one.content)![0];
    await call("edit_file", { path: indexPath, expectedHash: one.hash, edits: [{ oldText: primary, newText: "" }] });
    await expect(banner.getByRole("link")).toHaveCount(0);
    await expect(banner.locator(".actions")).toBeHidden();
    await expect(banner.locator("> h2")).toBeVisible();
  } finally {
    await client.close();
  }
});

test("Ask agent: a request about an element in the preview reaches the agent with its context, and its reply shows on the element's pin", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const bar = page.getByRole("toolbar", { name: "Edit bar" });
  const heading = frame(page).locator(".hero h1");
  // Without an agent there is no one to ask: the bar starts with Connect agent instead.
  await heading.click();
  await expect(bar).toBeVisible();
  await expect(bar.getByRole("textbox", { name: "Ask agent" })).toHaveCount(0);
  await expect(bar.locator(".edit-bar__controls button").first()).toHaveText("Connect agent");
  // It opens the project menu with the agent connection lit and ready to press.
  await bar.getByRole("button", { name: "Connect agent" }).click();
  await expect(page.locator(".agent-menu__action")).toHaveClass(/is-spotlit/);
  await expect(page.locator(".agent-menu__action")).toBeFocused();
  await page.keyboard.press("Escape");
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  const pins = page.locator(".agent-pin");
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    // The agent sees the selection whole.
    await heading.click();
    await expect.poll(async () => (await call("get_selection")).element?.selector).toBe("h1");
    const selected = (await call("get_selection")).element;
    expect(selected).toMatchObject({ file: indexPath, route: "/", id: "1.0.0", tag: "h1", lines: { start: 17, end: 17 } });
    expect(selected.html).toBe('<h1 data-key="hero-title">A native browser preview</h1>');

    // The field comes first in the bar, one short line, and widens when pressed.
    // Escape clears it; Shift+Enter is a new line and Enter sends.
    const ask = bar.getByRole("textbox", { name: "Ask agent" });
    await expect(ask).toHaveAttribute("placeholder", "Ask the agent…");
    await expect(bar.getByRole("button", { name: "Connect agent" })).toHaveCount(0);
    const rest = (await ask.boundingBox())!;
    expect(rest.x).toBeLessThan((await bar.getByRole("button", { name: "Bold" }).boundingBox())!.x);
    await ask.click();
    await expect(ask).toBeFocused();
    await expect.poll(async () => (await ask.boundingBox())!.width).toBeGreaterThan(rest.width * 1.5);
    await ask.fill("Never mind");
    await page.keyboard.press("Escape");
    await expect(ask).toHaveValue("");
    await expect(ask).toBeFocused();
    // The command palette's Ask agent leads to the same field.
    await bar.getByRole("button", { name: "Bold" }).focus();
    await page.keyboard.press("ControlOrMeta+K");
    const palette = page.getByRole("dialog", { name: "Command palette" });
    await palette.getByRole("combobox", { name: "Search commands" }).fill("Ask agent");
    await palette.getByRole("option", { name: /Ask agent/ }).first().click();
    await expect(ask).toBeFocused();
    await page.keyboard.type("Make this heading friendlier");
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("Keep it short");
    await expect.poll(async () => (await ask.boundingBox())!.height).toBeGreaterThan(rest.height * 1.5);
    await page.keyboard.press("Enter");
    // Sent: the field empties and the pin stands on the heading, which stays
    // selected, so another request can follow at once.
    await expect(ask).toHaveValue("");
    await expect(pins).toHaveCount(1);
    await expect(pins.first().locator(".agent-pin__number")).toHaveText("1");
    await expect(pins.first()).toHaveAttribute("data-state", "open");
    await expect(bar).toBeVisible();
    await expect(bar.locator(".edit-bar__kind")).toHaveText("Heading");
    await expect(ask).toBeFocused();

    // A second one, about a card's slotted text, before the agent looks.
    await frame(page).locator("project-card").nth(1).locator('p[slot="body"]').click();
    await bar.getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("Is this sentence true?");
    await page.keyboard.press("Enter");
    await expect(pins).toHaveCount(2);

    // The agent gets both, with where they are and what they are.
    const { requests } = await call("wait_for_requests", { waitSeconds: 10 });
    expect(requests.map((item: { text: string }) => item.text)).toEqual(["Make this heading friendlier\nKeep it short", "Is this sentence true?"]);
    const [first, second] = requests;
    expect(first.element).toMatchObject({ file: indexPath, route: "/", id: "1.0.0", tag: "h1", selector: "h1", lines: { start: 17, end: 17 } });
    expect(first.element.html).toBe('<h1 data-key="hero-title">A native browser preview</h1>');
    expect(second.element).toMatchObject({ file: indexPath, tag: "p", component: { tag: "project-card", in: "slot", slot: "body" } });
    expect(second.element.text).toContain("header and footer are custom elements");
    // Taken by the agent's own wait (am-45): each pin names it at once (its MCP client's name), no spinner, and
    // its element has a marching outline; reading one by its id keeps it.
    await expect(page.locator('.agent-pin[data-state="seen"]')).toHaveCount(2);
    await expect(page.locator('.agent-pin[data-state="seen"] .agent-pin__spinner')).toHaveCount(0);
    await expect(page.locator('.agent-pin[data-state="seen"] .agent-pin__who')).toHaveText(["playwright-agent", "playwright-agent"]);
    await call("get_selection", { request: first.id });
    await expect(pins.first().locator(".agent-pin__who")).toHaveText("playwright-agent");
    await expect(page.locator(".agent-pin-outline")).toHaveCount(2);

    // It edits the heading, and says so; the pin shows it.
    const home = await call("read_file", { path: indexPath });
    const edited = await call("edit_file", { path: indexPath, expectedHash: home.hash, edits: [{ oldText: "A native browser preview", newText: "Hello there" }], requestId: "friendlier" });
    expect(edited.state).toBe("applied");
    await expect(heading).toHaveText("Hello there");
    await call("reply_to_request", { request: first.id, status: "done", message: "Changed the heading to Hello there.", requestIds: ["friendlier"] });
    await call("reply_to_request", { request: second.id, status: "answered", message: "Yes: both are components." });
    const done = page.locator('.agent-pin[data-state="done"]');
    await expect(done).toHaveCount(1);
    await expect(page.locator('.agent-pin[data-state="answered"]')).toHaveCount(1);
    await expect(done.locator(".agent-pin__status")).toHaveText("✓");
    await expect(page.locator(".agent-pin-outline:not(.is-done)")).toHaveCount(0);
    // Hovering a pin opens its card for a look, at the pin and without
    // taking the focus; the pointer moving away closes it. The heading's pin
    // is near the top of the preview, with no room above: the card opens
    // right below it.
    const card = page.getByRole("dialog", { name: "Request 1" });
    await done.hover();
    await expect(card).toBeVisible();
    await expect(card).toContainText("Make this heading friendlier");
    await expect(card).toContainText("Changed the heading to Hello there.");
    await expect(done.locator(".agent-pin__text")).toBeHidden();
    expect(await card.evaluate((element) => element.contains(document.activeElement))).toBe(false);
    await atPin(card, done, "below");
    await page.mouse.move(5, 500);
    await expect(card).toBeHidden();
    const other = page.locator('.agent-pin[data-state="answered"]');
    const otherCard = page.getByRole("dialog", { name: "Request 2" });
    // The card's text is lower down: its card opens right above its pin,
    // clear of the text.
    await other.hover();
    await expect(otherCard).toBeVisible();
    await atPin(otherCard, other, "above");
    // Moving on to another pin switches to its card.
    await done.hover();
    await expect(card).toBeVisible();
    await expect(otherCard).toBeHidden();
    // A click holds it open, the pointer gone; hovering another pin then
    // unfolds its first line.
    await done.click();
    await expect(card.getByRole("textbox", { name: "Add to this request" })).toBeFocused();
    await other.hover();
    await expect(other.locator(".agent-pin__text")).toHaveText("Is this sentence true?");
    await expect(other.locator(".agent-pin__text")).toBeVisible();
    await page.mouse.move(5, 500);
    // fixed-wait: Asserts a click-pinned card stays visible past the 800 ms hover close delay.
    await page.waitForTimeout(900);
    await expect(card).toBeVisible();
    await card.getByRole("button", { name: "Clear" }).click();
    await expect(pins).toHaveCount(1);
    await expect.poll(async () => (await call("wait_for_requests", { all: true, waitSeconds: 0 })).requests.length).toBe(0);
    // The pins are the editor's: nothing of them is in the page's draft.
    expect((await draft(page, indexPath))!.content).not.toContain("agent-pin");
    // Reading the branch again reloads the preview in place, parked until the
    // page is back. Its reads are held until the new frame is ready, so it
    // turns ready while parked: the pins still reach it.
    // A commit on GitHub meanwhile, so the page's files are read again.
    const css = await (await page.request.get(`${baseURL}/__demo/file?path=styles/site.css`)).text();
    await page.request.post(`${baseURL}/__demo/external-edit`, { data: { path: "styles/site.css", content: `${css}\n/* Refreshed. */\n` } });
    const heldReads: Route[] = [];
    let holding = true;
    await page.route(/\/api\/files?\?/, (route) => { if (holding) heldReads.push(route); else void route.continue(); });
    await page.evaluate(() => {
      const seen = window as typeof window & { __pinRects: number; __readies: number };
      seen.__pinRects = 0;
      seen.__readies = 0;
      addEventListener("message", (event) => {
        const type = (event.data as { type?: string })?.type;
        if (type === "pin-rects" && (event.data as { rects?: { rect: unknown }[] }).rects?.some((item) => item.rect)) seen.__pinRects++;
        if (type === "ready") seen.__pinRects = 0;
        if (type === "ready") seen.__readies++;
      });
      (document.getElementById("refresh") as HTMLButtonElement).click();
    });
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __readies: number }).__readies), { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(page.locator(".native-preview-pane")).toHaveClass(/is-parked/);
    holding = false;
    for (const route of heldReads.splice(0)) void route.continue();
    await page.unroute(/\/api\/files?\?/);
    await expect(page.locator(".native-preview-pane")).not.toHaveClass(/is-parked/, { timeout: 30_000 });
    await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
    // The reloaded frame was told where the pins go: it reports their places.
    await expect.poll(() => page.evaluate(() => (window as typeof window & { __pinRects: number }).__pinRects), { timeout: 15_000 }).toBeGreaterThan(0);
    await expect(pins).toHaveCount(1);
    await expect(pins.first()).toBeVisible();
  } finally {
    await client.close();
  }
});

// A request's card stands right above its pin, left edges aligned, or right
// below it.
async function atPin(card: Locator, pin: Locator, side: "above" | "below") {
  await expect(card).toHaveAttribute("data-side", side);
  await expect(async () => {
    const at = (await card.boundingBox())!;
    const from = (await pin.boundingBox())!;
    expect(Math.abs(at.x - from.x)).toBeLessThan(3);
    if (side === "above") {
      expect(at.y + at.height).toBeLessThanOrEqual(from.y);
      expect(at.y + at.height).toBeGreaterThan(from.y - 10);
    } else {
      expect(at.y).toBeGreaterThanOrEqual(from.y + from.height);
      expect(at.y).toBeLessThan(from.y + from.height + 10);
    }
  }).toPass();
}

// A colour as the browser renders it, in sRGB (computed styles may be oklch()).
async function rgb(page: Page, selector: string, property: string) {
  return page.evaluate(([selector, property]) => {
    const value = getComputedStyle(document.querySelector(selector)!).getPropertyValue(property);
    const context = document.createElement("canvas").getContext("2d")!;
    context.fillStyle = value;
    context.fillRect(0, 0, 1, 1);
    const [r, g, b] = context.getImageData(0, 0, 1, 1).data;
    return { r, g, b };
  }, [selector, property]);
}
const orange = ({ r, g, b }: { r: number; g: number; b: number }) => r > 180 && r >= g && g > b && r - b > 30;
const grey = ({ r, g, b }: { r: number; g: number; b: number }) => Math.max(r, g, b) - Math.min(r, g, b) < 14;

test("Ask agent: an agent's question turns its pin orange, the user answers it on the card, and the agent gets the answer with the thread", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const bar = page.getByRole("toolbar", { name: "Edit bar" });
  const heading = frame(page).locator(".hero h1");
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  const pin = page.locator(".agent-pin");
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    await heading.click();
    await bar.getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("Make this heading friendlier");
    await page.keyboard.press("Enter");
    await expect(pin).toHaveAttribute("data-state", "open");
    const [asked] = (await call("wait_for_requests", { waitSeconds: 10 })).requests;
    await expect(pin).toHaveAttribute("data-state", "seen");
    // Hovering Disconnect MCP says what the agent has: nothing asks the user yet.
    const disconnect = page.getByRole("button", { name: "Disconnect MCP", exact: true });
    const waiting = page.getByRole("menu", { name: "Requests" });
    await page.locator(".repository-menu__trigger").click();
    await expect(disconnect.locator(".agent-menu__count")).toBeHidden();
    await disconnect.hover();
    await expect(waiting).toBeVisible();
    await expect(waiting.locator(".agent-menu__agents")).toHaveCount(0);
    // The request with an agent: listed by itself, with no heading or summary line.
    await expect(waiting.locator(".flyout__note")).toHaveCount(0);
    await expect(waiting.getByRole("menuitem")).toHaveCount(1);
    await expect(waiting.getByRole("menuitem").locator(".agent-menu__question-line")).toHaveText("Make this heading friendlier");
    // A click on the flyout's padding, its request focused, keeps it open: the menu around it takes no focus (am-50).
    await waiting.getByRole("menuitem").focus();
    await waiting.click({ position: { x: 2, y: 2 } });
    await expect(waiting).toBeVisible();
    await expect(page.locator(".agent-menu")).not.toBeFocused();
    await page.keyboard.press("Escape");
    await expect(waiting).toBeHidden();

    // The agent asks: the pin turns orange with a "?" and the question in
    // it, and the project selector counts the question.
    await call("reply_to_request", { request: asked.id, status: "question", message: "Warmer, or shorter?" });
    await expect(pin).toHaveAttribute("data-state", "question");
    await expect(pin.locator(".agent-pin__status")).toHaveText("?");
    await expect(pin.locator(".agent-pin__question")).toHaveText("Warmer, or shorter?");
    await expect(pin.locator(".agent-pin__question")).toBeVisible();
    expect(await pin.locator(".agent-pin__question").evaluate((element) => element.scrollWidth <= element.clientWidth && element.scrollHeight <= element.clientHeight)).toBe(true);
    await expect(pin).toHaveAttribute("aria-label", "Request 1: Question, Warmer, or shorter?");
    expect(orange(await rgb(page, ".agent-pin", "background-color"))).toBe(true);
    expect(orange(await rgb(page, ".agent-pin", "border-top-color"))).toBe(true);
    await expect(page.locator(".repository-menu__questions")).toHaveText("1");
    await expect(page.locator(".repository-menu__trigger")).toHaveAttribute("aria-label", /an agent asks you a question/);
    await expect(page.locator(".repository-menu__trigger")).toHaveAttribute("title", /an agent asks you a question/);
    // Disconnect MCP counts it too, and hovering it lists the question with
    // its element and page; choosing it opens the pin's card, the answer box focused.
    await page.locator(".repository-menu__trigger").click();
    await expect(disconnect.locator(".agent-menu__count")).toHaveText("1");
    await expect(page.locator(".agent-menu")).toHaveClass(/is-asking/);
    await disconnect.hover();
    await expect(waiting).toBeVisible();
    await expect(waiting.locator(".agent-menu__agents")).toHaveCount(0);
    const entry = waiting.getByRole("menuitem");
    await expect(entry).toHaveCount(1);
    await expect(entry.locator(".agent-menu__question-number")).toHaveText("1");
    await expect(entry.locator(".agent-menu__question-line")).toHaveText("Warmer, or shorter?");
    await expect(entry.locator(".agent-menu__question-where")).toHaveText("<h1> · /");
    await entry.click();
    await expect(page.locator("#repository-actions")).toBeHidden();
    await expect(page.getByRole("dialog", { name: "Request 1" }).getByRole("textbox", { name: "Answer the agent" })).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog", { name: "Request 1" })).toHaveCount(0);
    // Its card is the conversation, the question in orange. Hovered, the
    // answer box waits unfocused; a click holds it open, the box focused.
    const card = page.getByRole("dialog", { name: "Request 1" });
    const answer = card.getByRole("textbox", { name: "Answer the agent" });
    await pin.hover();
    await expect(answer).toBeVisible();
    await expect(answer).not.toBeFocused();
    await page.mouse.move(5, 500);
    await expect(card).toBeHidden();
    await pin.click();
    await page.mouse.move(5, 500);
    // fixed-wait: Asserts a click-pinned question card stays visible past the 800 ms hover close delay.
    await page.waitForTimeout(900);
    await expect(card).toBeVisible();
    await atPin(card, pin, "below");
    await expect(card.locator(".agent-pin-card__state")).toHaveText("Question");
    await expect(card.locator(".agent-pin-card__from")).toHaveText(["You", "playwright-agent"]);
    await expect(card.locator(".agent-pin-card__bubble")).toHaveText(["Make this heading friendlier", "Warmer, or shorter?"]);
    expect(orange(await rgb(page, ".agent-pin-card__message.is-question .agent-pin-card__bubble", "border-top-color"))).toBe(true);
    await expect(answer).toBeFocused();
    await expect(answer).toHaveAttribute("placeholder", "Answer…");
    // Escape closes the card, keeping what was typed.
    await page.keyboard.type("Warmer");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(pin).toBeFocused();
    // Enter on the pin opens it again, as a click does.
    await page.keyboard.press("Enter");
    await expect(answer).toBeFocused();
    await expect(answer).toHaveValue("Warmer");
    const before = (await answer.boundingBox())!.height;
    await page.keyboard.press("Shift+Enter");
    await page.keyboard.type("and keep it short");
    await expect.poll(async () => (await answer.boundingBox())!.height).toBeGreaterThan(before);
    await page.keyboard.press("Enter");

    // Sent: the card closes, and the request waits for agents again.
    await expect(card).toHaveCount(0);
    await expect(pin).toHaveAttribute("data-state", "open");
    await expect(pin.locator(".agent-pin__question")).toBeHidden();
    await expect(page.locator(".repository-menu__questions")).toBeHidden();
    const [again] = (await call("wait_for_requests", { waitSeconds: 10 })).requests;
    expect(again.id).toBe(asked.id);
    expect(again.thread.map((item: { from: string; text: string }) => [item.from, item.text])).toEqual([
      ["user", "Make this heading friendlier"],
      ["agent", "Warmer, or shorter?"],
      ["user", "Warmer\nand keep it short"],
    ]);
    await expect(pin).toHaveAttribute("data-state", "seen");
    await expect(pin.locator(".agent-pin__who")).toHaveText("playwright-agent");

    // Done: the pin and its card turn grey.
    const home = await call("read_file", { path: indexPath });
    await call("edit_file", { path: indexPath, expectedHash: home.hash, edits: [{ oldText: "A native browser preview", newText: "Hello there" }], requestId: "warmer" });
    await call("reply_to_request", { request: asked.id, status: "done", message: "Changed it to Hello there.", requestIds: ["warmer"] });
    await expect(pin).toHaveAttribute("data-state", "done");
    await expect(pin.locator(".agent-pin__status")).toHaveText("✓");
    expect(grey(await rgb(page, ".agent-pin", "background-color"))).toBe(true);
    expect(grey(await rgb(page, ".agent-pin", "border-top-color"))).toBe(true);
    await pin.click();
    await expect(card).toHaveAttribute("data-state", "done");
    await expect(card.locator(".agent-pin-card__state")).toHaveText("Done");
    expect(grey(await rgb(page, ".agent-pin-card", "background-color"))).toBe(true);
    await expect(card.locator(".agent-pin-card__from")).toHaveText(["You", "playwright-agent", "You", "playwright-agent"]);
    // A done request takes a follow-up (ticket am-13, native-agent-pins.spec.ts): its box, not an answer's.
    await expect(card.getByRole("textbox", { name: "Add to this request" })).toBeFocused();
    await card.getByRole("button", { name: "Clear" }).click();
    await expect(pin).toHaveCount(0);
  } finally {
    await client.close();
  }
});

// Every /api/agent/* request is one agent-hub Durable Object call; /mcp is an agent's.
function agentCalls(page: Page) {
  const seen: string[] = [];
  page.on("request", (request) => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith("/api/agent/") || path === "/mcp") seen.push(`${request.method()} ${path}`);
  });
  return seen;
}

// Observe the real menu's history read through its final pin update. The probe lives only
// in the served test module; production gets no test state or completion API.
async function pinHistory(page: Page) {
  let release = () => undefined, started = false;
  let held: Promise<string | undefined> = Promise.resolve(undefined);
  await page.exposeFunction("readPinHistory", () => { started = true; return held; });
  await page.route(/\/src\/components\/agent-menu\.ts(?:\?|$)/, async route => {
    const response = await route.fetch(), source = await response.text();
    const loading = "async function loadHistory() {";
    const read = "await records.conversations(current)";
    const restored = /historyScope = current;\s*tellRequests\(\);/g;
    expect(source.split(loading).length, "history start probe").toBe(2);
    expect(source.split(read).length, "history read probe").toBe(2);
    expect([...source.matchAll(restored)].length, "history completion probe").toBe(1);
    await route.fulfill({ response, body: source
      .replace(loading, `${loading}\n    delete root.dataset.testHistoryRestored;`)
      .replace(read, `await records.conversations(current).then(async items => {
        const resurrect = await window.readPinHistory();
        return items.map(item => item.id === resurrect
          ? { ...item, content: { ...item.content, state: "done" } } : item);
      })`)
      .replace(restored, match => `${match}
        root.dataset.testHistoryCount = String(requests.length);
        root.dataset.testHistoryRestored = current?.branch ?? "";`),
    });
  });
  return {
    hold(id: string) {
      started = false;
      held = new Promise(resolve => { release = () => resolve(id); });
    },
    started: () => started,
    release: () => { release(); held = Promise.resolve(undefined); },
  };
}

async function expectHistoryPins(page: Page, branch: string, count: number, timeout?: number) {
  const menu = page.locator(".agent-menu");
  await expect(menu).toHaveAttribute("data-test-history-restored", branch);
  // Pin rendering is lazy. Check the restored requests too, so an absent DOM pin
  // cannot pass while its renderer or frame locations are still loading.
  await expect(menu).toHaveAttribute("data-test-history-count", String(count), { timeout });
  await expect(page.locator(".agent-pin")).toHaveCount(count, { timeout });
}

// A pin follows its element, so an image in the page that arrives late moves it: a click on it waits for
// the page's images and then for the pin to stay put, or it lands where the pin was (TOOLS-505).
async function steadyPin(page: Page, pin: Locator) {
  await expect.poll(() => frame(page).locator("img").evaluateAll(images =>
    images.length > 0 && images.every(image => (image as HTMLImageElement).complete && (image as HTMLImageElement).naturalWidth > 0))).toBe(true);
  let last = "";
  await expect.poll(async () => {
    const box = JSON.stringify(await pin.boundingBox());
    const same = box === last;
    last = box;
    return same;
  }, { intervals: [250] }).toBe(true);
}

for (const delayedRestore of [false, true]) test(`Ask agent history stays in this browser: after a reload its pins show, clearing and dismissing make no hub calls, and another branch has its own${delayedRestore ? " (delayed restore)" : ""}`, async ({ page, baseURL }) => {
  const history = await pinHistory(page);
  await open(page, baseURL);
  // Another branch of the same repository, with the same pages.
  const css = await (await page.request.get(`${baseURL}/__demo/file?path=styles/site.css`)).text();
  await page.request.post(`${baseURL}/__demo/branch`, { data: { name: "history", path: "styles/site.css", content: `${css}\n/* History. */\n` } });
  const bar = page.getByRole("toolbar", { name: "Edit bar" });
  const heading = frame(page).locator(".hero h1");
  const client = await connectAgent(page, baseURL);
  const call = async (name: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name, arguments: args });
    const body = result(response);
    expect(response.isError, `${name}: ${JSON.stringify(body)}`).toBeFalsy();
    return body;
  };
  const pins = page.locator(".agent-pin");
  try {
    await expect.poll(async () => result(await client.callTool({ name: "get_site", arguments: {} })).available ?? true, { timeout: 15_000 }).toBe(true);
    await heading.click();
    await bar.getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("Make this heading friendlier");
    await page.keyboard.press("Enter");
    await frame(page).locator("project-card").nth(1).locator('p[slot="body"]').click();
    await bar.getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("Is this sentence true?");
    await page.keyboard.press("Enter");
    await expect(pins).toHaveCount(2);
    const [first, second] = (await call("wait_for_requests", { waitSeconds: 10 })).requests;
    await call("reply_to_request", { request: first.id, status: "done", message: "Changed nothing, it is friendly." });
    await call("reply_to_request", { request: second.id, status: "question", message: "Which part?" });
    await expect(page.locator('.agent-pin[data-state="done"]')).toHaveCount(1);
    await expect(page.locator('.agent-pin[data-state="question"]')).toHaveCount(1);

    // The pins stay after a reload with remote agents off (not remembered on for this site), from this browser alone.
    await expect(pins).toHaveCount(2);
    await page.evaluate(() => localStorage.removeItem('native-site-editor:agents-on:["native-demo-user",501,"main"]'));
    const calls = agentCalls(page);
    await page.reload();
    await open(page, baseURL);
    await expectHistoryPins(page, "main", 2);
    await expect(page.locator('.agent-pin[data-state="done"]')).toHaveCount(1);
    await expect(page.locator('.agent-pin[data-state="question"]')).toHaveCount(1);
    const card = page.getByRole("dialog", { name: "Request 1" });
    await page.locator('.agent-pin[data-state="done"]').click();
    await expect(card).toContainText("Changed nothing, it is friendly.");
    await page.keyboard.press("Escape");

    // Another branch keeps its own (none); coming back shows these again.
    await page.evaluate(() => { location.hash = "#repo=501&branch=history&file=index.html"; });
    await expect(page.locator("#status")).toContainText("Up to date with history", { timeout: 30_000 });
    await expect(heading).toBeVisible({ timeout: 30_000 });
    await expectHistoryPins(page, "history", 0);
    // The hero image above the second card's sentence arrives late, as on a busy machine: here a second
    // after the pins show, or the moment the pointer comes to a pin. That moment is the worst case, chosen
    // so a click that does not wait for the pin to stay put fails every time rather than now and then (TOOLS-505).
    let showImage = () => {};
    const imageHeld = new Promise<void>(resolve => { showImage = resolve; });
    await page.route("**/api/blob?*type=svg*", async route => { await imageHeld; await route.continue(); });
    await page.exposeFunction("showHeldImage", () => showImage());
    const imageCame = page.waitForResponse(/\/api\/blob\?.*type=svg/);
    await page.evaluate(() => { location.hash = "#repo=501&branch=main&file=index.html"; });
    await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
    await expectHistoryPins(page, "main", 2);
    await page.locator(".agent-pins").evaluate(layer => layer.addEventListener("pointerover", () => (window as Window & { showHeldImage?: () => void }).showHeldImage?.(), { once: true }));
    // fixed-wait: Injected image latency; the pointer coming to a pin releases it sooner.
    setTimeout(showImage, 1000);

    // Answering needs remote agents; the card says so and keeps the question.
    const question = page.locator('.agent-pin[data-state="question"]');
    const asking = page.getByRole("dialog", { name: "Request 2" });
    // Until the held image came, the frame can still show the other branch's page, whose images are all loaded.
    await imageCame;
    await steadyPin(page, question);
    // A press as slow as on a busy machine.
    await question.click({ delay: 300 });
    await asking.getByRole("textbox", { name: "Answer the agent" }).fill("The first sentence");
    await page.keyboard.press("Enter");
    await expect(asking.locator(".agent-pin-card__error")).toContainText("Remote agents are off in this tab");
    await expect(question).toHaveCount(1);
    // Clear and Dismiss are this browser's: no hub call.
    await asking.getByRole("button", { name: "Dismiss" }).click();
    await expect(pins).toHaveCount(1);
    await page.locator('.agent-pin[data-state="done"]').click();
    await card.getByRole("button", { name: "Clear" }).click();
    await expect(pins).toHaveCount(0);
    await page.reload();
    await open(page, baseURL);
    // No retained requests means startup may leave the menu unloaded. Opening it forces
    // the real history read even when the expected pin count is zero.
    await page.locator(".repository-menu__trigger").click();
    await expectHistoryPins(page, "main", 0);
    await page.keyboard.press("Escape");

    // Keep injected latency in its own regression case. Ordinary history checks have no
    // sleeps. Clear and Dismiss both persist state "dismissed"; return the cleared one late.
    if (delayedRestore) {
      history.hold(first.id);
      await page.reload();
      await open(page, baseURL);
      await page.locator(".repository-menu__trigger").click();
      await expect.poll(history.started).toBe(true);
      const checked = expectHistoryPins(page, "main", 0, 1000).then(
        () => ({ passed: true, error: "" }),
        (error: unknown) => ({ passed: false, error: String(error) }),
      );
      // fixed-wait: Inject restoration latency beyond the old 1000 ms window; release the held read explicitly below.
      await page.waitForTimeout(1100);
      await expect(pins).toHaveCount(0);
      history.release();
      const outcome = await checked;
      expect(outcome.passed, "a late returning request must fail the zero-pin assertion").toBe(false);
      expect(outcome.error).toContain("data-test-history-count");
      await expect(pins).toHaveCount(1);
      await page.reload();
      await open(page, baseURL);
      await page.locator(".repository-menu__trigger").click();
      await expectHistoryPins(page, "main", 0);
      await page.keyboard.press("Escape");
    }
    expect(calls, "local conversation actions").toEqual([]);

    // On again, the receiving tab reads the local dismissal: agents no longer get it.
    await page.locator(".repository-menu__trigger").click();
    await page.getByRole("button", { name: "Connect to MCP", exact: true }).click();
    await waitForConnection(page);
    await expect(page.getByRole("button", { name: "Disconnect MCP", exact: true })).toBeVisible({ timeout: 15_000 });
    await page.keyboard.press("Escape");
    expect(calls.includes("POST /api/agent/dismiss")).toBe(false);
    expect((await call("wait_for_requests", { all: true, waitSeconds: 0 })).requests).toEqual([]);
    await expect(pins).toHaveCount(0);
  } finally {
    await client.close();
  }
});

test("media tools list starter images with uses and preview a picture at most 512 px", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const client = await connectAgent(page, baseURL);
  try {
    const listed = await client.callTool({ name: "list_media", arguments: { waitSeconds: 25 } });
    expect(listed.isError).toBeFalsy();
    const report = result(listed);
    const picture = report.media.find((item: { path: string }) => item.path === "images/placeholder.svg");
    expect(picture.kind).toBe("image");
    expect(picture.uses.checked).toBe(true);
    expect(picture.uses.pages).toContain("index.html");
    const preview = await client.callTool({ name: "preview_media", arguments: { path: picture.path, waitSeconds: 25 } });
    expect(preview.isError).toBeFalsy();
    const content = preview.content as { type: string; data?: string; mimeType?: string; text?: string }[];
    expect(content[0].type).toBe("image");
    expect(content[0].mimeType).toMatch(/^image\/(webp|jpeg)$/);
    const dimensions = JSON.parse(content[1].text!);
    expect(dimensions.width).toBeGreaterThan(0);
    expect(dimensions.height).toBeGreaterThan(0);
    expect(Math.max(dimensions.width, dimensions.height)).toBeLessThanOrEqual(512);
    const decoded = await page.evaluate(async ({ data, mimeType }) => {
      // The editor's security policy blocks fetching data: addresses; decode the bytes directly.
      const image = await createImageBitmap(new Blob([Uint8Array.from(atob(data!), (char) => char.charCodeAt(0))], { type: mimeType }));
      const dimensions = { width: image.width, height: image.height }; image.close(); return dimensions;
    }, { data: content[0].data, mimeType: content[0].mimeType });
    expect(decoded).toEqual({ width: dimensions.width, height: dimensions.height });

    // Unsaved SVG text previews as the editor has it: an edited one and a new one.
    const svg = (width: number, height: number) => `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}"><rect width="${width}" height="${height}" fill="#2f6d3a"/></svg>`;
    const saved = result(await client.callTool({ name: "read_file", arguments: { path: picture.path } }));
    for (const [path, width, height, expectedHash, shown] of [
      [picture.path, 1024, 256, saved.hash, { width: 512, height: 128 }],
      ["images/agent-new.svg", 300, 100, undefined, { width: 300, height: 100 }],
    ] as const) {
      const written = await client.callTool({ name: "write_file", arguments: { path, content: svg(width, height), ...(expectedHash ? { expectedHash } : {}), waitSeconds: 25 } });
      expect(result(written).state).toBe("applied");
      const drafted = await client.callTool({ name: "preview_media", arguments: { path, waitSeconds: 25 } });
      expect(drafted.isError).toBeFalsy();
      const size = JSON.parse((drafted.content as { text?: string }[])[1].text!);
      expect(size).toMatchObject({ ...shown, originalWidth: width, originalHeight: height });
    }
  } finally { await client.close(); }
});
