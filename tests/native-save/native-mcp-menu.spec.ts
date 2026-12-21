import { expect, test, type BrowserContext, type Page, type WebSocketRoute } from "@playwright/test";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { pauseAhead } from "../support/clock";

// The MCP menu's three states (Lex, 2026-10-23): Connect to MCP, Wait for MCP, Disconnect MCP.
// One button and its dot; feedback on the button itself, never a toast, hint or link.
// Default native-save fixture: the real Worker, relay and socket, proxied only to cut it.

async function open(page: Page, baseURL: string | undefined) {
  await page.goto(`${baseURL}/#repo=501&branch=main&file=index.html`);
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await expect(page.frameLocator(".native-preview-frame").locator(".hero h1")).toBeVisible({ timeout: 30_000 });
}
const dot = (page: Page) => page.locator(".agent-menu__action").evaluate(element => {
  const style = getComputedStyle(element, "::before");
  return { color: style.backgroundColor, animation: style.animationName };
});
/** The menu shows only its button's label: no hint, link, Watch control, picker (am-50) or tab text. The
 * agents working now (ticket am-12) are controls, each a name and its Stop. */
async function onlyLabel(page: Page, label: string) {
  await expect.poll(() => page.locator(".agent-menu").evaluate(menu => {
    const parts = [...menu.children].filter(part => part.checkVisibility() && !part.matches(".agent-menu__agents, .agent-menu__divider")) as HTMLElement[];
    return parts.map(part => part.innerText).join("").trim();
  })).toBe(label);
  await expect(page.locator(".agent-menu select")).toHaveCount(0);
  await expect(page.locator(".editor-toast")).toHaveCount(0);
}
async function agent(baseURL: string | undefined, token: string, name: string) {
  const client = new Client({ name, version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  const call = async (tool: string, args: Record<string, unknown> = {}) => {
    const response = await client.callTool({ name: tool, arguments: args });
    expect(response.isError, `${name} ${tool}: ${JSON.stringify(response)}`).toBeFalsy();
    return JSON.parse((response.content as { text: string }[])[0].text);
  };
  return { client, call };
}
/** The theme's problem colour, as a dot's background computes it. */
const danger = (page: Page) => page.evaluate(() => {
  const probe = document.createElement("div");
  probe.style.background = "var(--danger)";
  document.querySelector(".agent-menu")!.append(probe);
  const colour = getComputedStyle(probe).backgroundColor;
  probe.remove();
  return colour;
});
const refresh = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event("focus")));

test("Connect to MCP → Wait for MCP → Disconnect MCP: the label confirms each copy, two agents share one connection, Disconnect ends both, the dot follows", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // The fixture asks for reduced motion; this case checks the pulse itself.
  await page.emulateMedia({ reducedMotion: "no-preference" });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");

  // Connect to MCP: off, a grey dot.
  await expect(action).toHaveText("Connect to MCP");
  await onlyLabel(page, "Connect to MCP");
  const off = await dot(page);
  await page.screenshot({ path: test.info().outputPath("menu-connect.png") });

  // Pressing it copies the prompt; the label confirms on the button (no toast), then reads Wait for MCP.
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Copied");
  await expect(page.locator(".editor-toast")).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toMatch(new RegExp(`Authorization: \`Bearer ${token}\`[\\s\\S]*Start a "watchdog" subagent`));
  await expect(action).toHaveText("Wait for MCP");
  await expect(menu).toHaveAttribute("data-state", "waiting");
  await onlyLabel(page, "Wait for MCP");
  const waiting = await dot(page);
  expect(waiting.animation, "the dot pulses while waiting").toBe("agent-menu-pulse");
  expect(waiting.color).not.toBe(off.color);
  await page.screenshot({ path: test.info().outputPath("menu-wait.png") });

  // Wait for MCP copies the same prompt again, confirmed on the button.
  await page.evaluate(() => navigator.clipboard.writeText("something else"));
  await action.click();
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Authorization: \`Bearer ${token}\``);
  await expect(action).toHaveText("Wait for MCP");

  // An agent connects: Disconnect MCP, a green dot.
  const first = await agent(baseURL, token, "first-agent");
  const second = await agent(baseURL, token, "second-agent");
  try {
    expect((await first.call("get_site")).repository).toBe("native-demo-user/native-demo");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    await expect(menu).toHaveAttribute("data-state", "connected");
    await onlyLabel(page, "Disconnect MCP");
    const connected = await dot(page);
    expect(connected.color).not.toBe(waiting.color);
    expect(connected.animation).toBe("none");
    await page.screenshot({ path: test.info().outputPath("menu-disconnect.png") });

    // A second agent joins the same connection and prompt: both watchdogs wait at once, and a
    // request reaches exactly one of them.
    expect((await second.call("get_site")).repository).toBe("native-demo-user/native-demo");
    const waits = [first.call("wait_for_requests", { waitSeconds: 10 }), second.call("wait_for_requests", { waitSeconds: 10 })];
    await page.keyboard.press("Escape");
    await page.frameLocator(".native-preview-frame").locator(".hero h1").click();
    await page.getByRole("toolbar", { name: "Edit bar" }).getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("Shared by both agents");
    await page.keyboard.press("Enter");
    const answers = await Promise.all(waits);
    expect(answers.flatMap(answer => answer.requests.map((request: { text: string }) => request.text))).toEqual(["Shared by both agents"]);
    for (const answer of answers) expect(answer.hint ?? "").not.toMatch(/already|one at a time|Do not call/);

    // Disconnect MCP ends every agent on the connection, copying nothing; the button and dot return to Connect to MCP.
    await page.evaluate(() => {
      const host = window as Window & { copies?: number }, clipboard = navigator.clipboard;
      host.copies = 0;
      for (const name of ["write", "writeText"] as const) {
        const original = clipboard[name].bind(clipboard) as (data: never) => Promise<void>;
        Object.defineProperty(clipboard, name, { configurable: true, value: (data: never) => { host.copies!++; return original(data); } });
      }
    });
    await page.locator(".repository-menu__trigger").click();
    await action.click();
    await expect(action).toHaveText("Connect to MCP");
    expect(await page.evaluate(() => (window as Window & { copies?: number }).copies)).toBe(0);
    await expect(menu).toHaveAttribute("data-state", "off");
    await onlyLabel(page, "Connect to MCP");
    expect(await dot(page)).toEqual(off);
    await expect(first.client.callTool({ name: "get_site", arguments: {} })).rejects.toThrow();
    await expect(second.client.callTool({ name: "get_site", arguments: {} })).rejects.toThrow();
  } finally {
    await first.client.close().catch(() => undefined);
    await second.client.close().catch(() => undefined);
  }
});

test("a lost connection returns the button to Connect to MCP with no toast or text; the dot shows it", async ({ page, context, baseURL }) => {
  // The tab's relay socket goes through to the real Worker until it is cut, then cannot reconnect.
  let cut = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket("**/api/agent/relay?*", route => {
    if (cut) { void route.close(); return; }
    sockets.push(route);
    route.connectToServer();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  const { client, call } = await agent(baseURL, token, "lost-agent");
  try {
    await call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    const connected = await dot(page);

    cut = true;
    for (const socket of sockets) await socket.close();
    await expect(action).toHaveText("Connect to MCP", { timeout: 15_000 });
    await expect(menu).toHaveAttribute("data-state", /reconnecting|paused/);
    await onlyLabel(page, "Connect to MCP");
    expect((await dot(page)).color).not.toBe(connected.color);
    await page.screenshot({ path: test.info().outputPath("menu-lost.png") });
  } finally { await client.close().catch(() => undefined); }
});

test("a lost connection with this tab's agent connected: Connect to MCP copies a new prompt and the agent keeps working", async ({ page, context, baseURL }) => {
  let cut = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket("**/api/agent/relay?*", route => {
    if (cut) { void route.close(); return; }
    sockets.push(route);
    route.connectToServer();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const connect = () => page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  let made = connect();
  await action.click();
  const { token: first } = await (await made).json() as { token: string };
  const { client, call } = await agent(baseURL, first, "lost-agent");
  try {
    await call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    cut = true;
    for (const socket of sockets) await socket.close();
    await expect(action).toHaveText("Connect to MCP", { timeout: 15_000 });
    // The relay answers again; the press turns agents back on here and still hands over a prompt.
    cut = false;
    made = connect();
    await action.click();
    const { token } = await (await made).json() as { token: string };
    expect(token).not.toBe(first);
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    expect((await call("get_site")).repository, "the earlier agent keeps working").toBe("native-demo-user/native-demo");
    await expect(action).toHaveText("Disconnect MCP");
  } finally { await client.close().catch(() => undefined); }
});

// Ticket am-51 (Lex, 2026-10-30): connected, then away for a while; the menu must tell the truth and
// every press of Connect to MCP must copy a working prompt or show the problem dot.
const recoveryKey = "native-site-editor:agent-recovery:native-demo-user:501";
/** The connection's retries gave up while the user was away (the laptop slept, the tab sat in the
 * background): what the reconnect leaves in this browser once its five tries in two minutes fail. */
const gaveUp = (page: Page) => page.evaluate(key => {
  localStorage.setItem(key, JSON.stringify({ attempts: [1, 2, 3, 4, 5].map(n => Date.now() - n * 10_000), since: Date.now() - 60_000, paused: "transient" }));
  window.dispatchEvent(new StorageEvent("storage", { key }));
}, recoveryKey);
/** Time away: the clock moves on without firing timers, as after the machine sleeps. */
const away = async (page: Page, minutes: number) => page.clock.setSystemTime(await page.evaluate(() => Date.now()) + minutes * 60_000);
/** The tab hidden and seen again; resolves to how many connections reads this page has begun
 * (counted by `countReads`; a read begins inside the visibilitychange handler). */
const backToTab = (page: Page) => page.evaluate(() => {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
  document.dispatchEvent(new Event("visibilitychange"));
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "visible" });
  document.dispatchEvent(new Event("visibilitychange"));
  return window.connectionReads ?? 0;
});
/** Counts the connections reads the page begins from now on, as each fetch is called. */
const countReads = (page: Page) => page.evaluate(() => {
  window.connectionReads = 0;
  const fetch = window.fetch.bind(window);
  window.fetch = (input, init) => {
    if (new URL(String(input instanceof Request ? input.url : input), location.href).pathname === "/api/agent/connections") window.connectionReads = (window.connectionReads ?? 0) + 1;
    return fetch(input, init);
  };
});
const readsBegun = (page: Page) => page.evaluate(() => window.connectionReads ?? 0);
declare global { interface Window { /** Connections reads begun since `countReads`. */ connectionReads?: number } }
async function connectedAgent(page: Page, baseURL: string | undefined, name: string) {
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  const connected = await agent(baseURL, token, name);
  await connected.call("get_site");
  await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
  return { ...connected, token, action, menu: page.locator(".agent-menu") };
}

test("after the reconnect gave up while away, Connect to MCP reconnects and copies a new prompt; the agent keeps working", async ({ page, context, baseURL }) => {
  let cut = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket("**/api/agent/relay?*", route => {
    if (cut) { void route.close(); return; }
    sockets.push(route);
    route.connectToServer();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, call, token: first, action, menu } = await connectedAgent(page, baseURL, "away-agent");
  try {
    cut = true;
    for (const socket of sockets) await socket.close();
    await expect(menu).toHaveAttribute("data-state", "reconnecting", { timeout: 15_000 });
    await gaveUp(page);
    await expect(menu).toHaveAttribute("data-state", "paused");
    await onlyLabel(page, "Connect to MCP");
    // Back, with the network: the press tries the connection again rather than doing nothing.
    cut = false;
    await page.evaluate(() => navigator.clipboard.writeText("before the press"));
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    expect(token).not.toBe(first);
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    expect((await call("get_site")).repository, "the earlier agent keeps working").toBe("native-demo-user/native-demo");
    await expect(action).toHaveText("Disconnect MCP");
  } finally { await client.close().catch(() => undefined); }
});

test("the real reconnect giving up while the relay is cut ends paused; Connect to MCP then reconnects and copies a new prompt", async ({ page, context, baseURL }) => {
  let cut = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket("**/api/agent/relay?*", route => {
    if (cut) { void route.close(); return; }
    sockets.push(route);
    route.connectToServer();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // Time runs as usual until the tries are fast-forwarded below.
  await page.clock.install();
  await open(page, baseURL);
  const { client, token: first, action, menu } = await connectedAgent(page, baseURL, "away-agent");
  try {
    cut = true;
    for (const socket of sockets) await socket.close();
    await expect(menu).toHaveAttribute("data-state", "reconnecting", { timeout: 15_000 });
    // The five tries within two minutes, each refused, then the recovery gives up by itself.
    await expect.poll(async () => { await page.clock.runFor(10_000); return menu.getAttribute("data-state"); }, { timeout: 60_000 }).toBe("paused");
    await onlyLabel(page, "Connect to MCP");
    cut = false;
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    expect(token).not.toBe(first);
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  } finally { await client.close().catch(() => undefined); }
});

test("a reload after the reconnect gave up: Connect to MCP reconnects and copies a working prompt", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, action, menu } = await connectedAgent(page, baseURL, "away-agent");
  try {
    await gaveUp(page);
    await expect(menu).toHaveAttribute("data-state", "paused");
    await open(page, baseURL);
    await page.locator(".repository-menu__trigger").click();
    await expect(menu).toHaveAttribute("data-state", "paused", { timeout: 15_000 });
    await expect(action).toHaveText("Connect to MCP");
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    const next = await agent(baseURL, token, "after-reload");
    try { expect((await next.call("get_site")).repository).toBe("native-demo-user/native-demo"); } finally { await next.client.close(); }
  } finally { await client.close().catch(() => undefined); }
});

/** What a failed takeover leaves in this browser (ticket am-53): the site's stored record paused,
 * so turning agents on again, here or after a reload, finds the takeover failed. */
const takeoverFailed = (page: Page) => page.evaluate(async () => {
  const { indexedDbAgentRecords } = await import("/src/agent-records.ts");
  const records = indexedDbAgentRecords(), workspace = { account: "native-demo-user", repoId: 501, branch: "main" };
  await records.pause(workspace, (await records.workspace(workspace)).generation);
});

test("after a failed takeover, Connect to MCP takes over again and copies a working prompt; the agent keeps working", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, call, action, menu } = await connectedAgent(page, baseURL, "takeover-agent");
  try {
    await takeoverFailed(page);
    await page.reload();
    await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
    await page.locator(".repository-menu__trigger").click();
    await expect(menu).toHaveAttribute("data-state", "takeover-failed", { timeout: 15_000 });
    await expect.poll(() => dot(page).then(shown => shown.color)).toBe(await danger(page));
    await onlyLabel(page, "Connect to MCP");
    // The press tries the takeover again rather than doing nothing, then copies.
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    expect((await call("get_site")).repository, "the earlier agent keeps working").toBe("native-demo-user/native-demo");
    await expect(action).toHaveText("Disconnect MCP");
    await expect(menu).toHaveAttribute("data-state", "connected");
  } finally { await client.close().catch(() => undefined); }
});

/** Another holder of the receiving lock the next takeover asks for (the stored fence plus one), kept
 * for the rest of the test, so that takeover fails. It still moves the stored fence on first, so
 * the takeover after it asks for the fence after that: free. */
const holdNextOwnerLock = (page: Page) => page.evaluate(async () => {
  const [{ indexedDbAgentRecords }, { workspaceKey }] = await Promise.all([import("/src/agent-records.ts"), import("/shared/agent-command.ts")]);
  const workspace = { account: "native-demo-user", repoId: 501, branch: "main" };
  const { generation } = await indexedDbAgentRecords().workspace(workspace);
  await new Promise<void>(held => {
    void navigator.locks.request(`native-site-editor:agent-owner:${workspaceKey(workspace)}:${generation + 1}`, () => {
      held();
      return new Promise<void>(() => {});
    });
  });
});

test("a takeover that fails again on the press: the problem dot stays, nothing is copied; the next press, asking for the next fence, copies", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, action, menu } = await connectedAgent(page, baseURL, "takeover-agent");
  try {
    await takeoverFailed(page);
    await page.reload();
    await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
    await page.locator(".repository-menu__trigger").click();
    await expect(menu).toHaveAttribute("data-state", "takeover-failed", { timeout: 15_000 });
    await holdNextOwnerLock(page);
    let connects = 0;
    page.on("request", request => { if (new URL(request.url()).pathname === "/api/agent/connect" && request.method() === "POST") connects++; });
    await menu.evaluate(element => {
      const host = window as Window & { agentStates?: string[] };
      host.agentStates = [];
      new MutationObserver(() => host.agentStates!.push(element.dataset.state ?? "")).observe(element, { attributes: true, attributeFilter: ["data-state"] });
    });
    await page.evaluate(() => navigator.clipboard.writeText("before the press"));
    await action.click();
    await expect.poll(() => page.evaluate(() => (window as Window & { agentStates?: string[] }).agentStates)).toEqual(expect.arrayContaining(["taking-over"]));
    await expect(menu).toHaveAttribute("data-state", "takeover-failed", { timeout: 15_000 });
    // fixed-wait: the press ends at once after its takeover fails; a wrong prompt would show by now.
    await page.waitForTimeout(1_000);
    expect(await page.evaluate(() => (window as Window & { agentStates?: string[] }).agentStates?.at(-1))).toBe("takeover-failed");
    expect((await dot(page)).color).toBe(await danger(page));
    await onlyLabel(page, "Connect to MCP");
    expect(connects, "no prompt made").toBe(0);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
    // The lock stays held, but the failed takeover used up its fence: the next press asks for the
    // one after it, takes over and copies a working prompt.
    expect(await page.evaluate(async () => (await navigator.locks.query()).held?.length ?? 0), "the other holder still holds its lock").toBeGreaterThan(0);
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  } finally { await client.close().catch(() => undefined); }
});

test("after a failed takeover with the reconnect given up as well: one press takes over, retries the reconnect and copies a working prompt", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, call, token: first, action, menu } = await connectedAgent(page, baseURL, "takeover-agent");
  try {
    await gaveUp(page);
    await expect(menu).toHaveAttribute("data-state", "paused");
    await takeoverFailed(page);
    await page.reload();
    await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
    await page.locator(".repository-menu__trigger").click();
    await expect(menu).toHaveAttribute("data-state", "takeover-failed", { timeout: 15_000 });
    // The takeover opens a reconnect this browser's record says gave up: the same press retries it.
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    expect(token).not.toBe(first);
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    expect((await call("get_site")).repository, "the earlier agent keeps working").toBe("native-demo-user/native-demo");
    await expect(menu).toHaveAttribute("data-state", "connected");
  } finally { await client.close().catch(() => undefined); }
});

test("a press whose own takeover fails tries it once: the problem dot, nothing copied; the next press takes over and copies", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  // Agents off and the site not paused: the socket's opening takes over by itself, and fails.
  await holdNextOwnerLock(page);
  let connects = 0;
  page.on("request", request => { if (new URL(request.url()).pathname === "/api/agent/connect" && request.method() === "POST") connects++; });
  await menu.evaluate(element => {
    const host = window as Window & { agentStates?: string[] };
    host.agentStates = [];
    new MutationObserver(() => host.agentStates!.push(element.dataset.state ?? "")).observe(element, { attributes: true, attributeFilter: ["data-state"] });
  });
  await page.evaluate(() => navigator.clipboard.writeText("before the press"));
  await action.click();
  await expect(menu).toHaveAttribute("data-state", "takeover-failed", { timeout: 15_000 });
  // fixed-wait: a second takeover would begin at once after the first failed; it would show by now.
  await page.waitForTimeout(1_000);
  const states = await page.evaluate(() => (window as Window & { agentStates?: string[] }).agentStates ?? []);
  // The menu rewrites data-state on every repaint, the same state too: count the changes into taking-over.
  const takeovers = states.filter((state, at) => state === "taking-over" && states[at - 1] !== "taking-over");
  expect(takeovers, `one takeover in ${states.join(", ")}`).toHaveLength(1);
  expect(states.at(-1)).toBe("takeover-failed");
  expect((await dot(page)).color).toBe(await danger(page));
  await onlyLabel(page, "Connect to MCP");
  expect(connects, "no prompt made").toBe(0);
  // clipboard-ready: the fixed wait above.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
  // That failure left the site paused: the next press tries again (the next fence is free) and copies.
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
});

test("a permission that ended while away: the reopened menu offers Connect to MCP, whose press copies a working prompt", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, action, menu } = await connectedAgent(page, baseURL, "away-agent");
  try {
    await page.keyboard.press("Escape");
    // Past its 8 hours, the list leaves the connection out (native-agent-lifecycle.spec.ts).
    await page.route("**/api/agent/connections", route => route.fulfill({ json: { grants: [], controls: { watch: true } } }));
    await away(page, 10);
    await page.locator(".repository-menu__trigger").click();
    await expect(action).toHaveText("Connect to MCP");
    await expect(menu).toHaveAttribute("data-state", "idle");
    await page.unroute("**/api/agent/connections");
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  } finally { await client.close().catch(() => undefined); }
});

test("a sign-in that ended while away: the tab coming back offers Connect to MCP, and its press shows the problem dot, copying nothing", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, action, menu } = await connectedAgent(page, baseURL, "away-agent");
  try {
    await page.route("**/api/agent/**", route => route.fulfill({ status: 401, json: { error: "Sign in again.", code: "signed-out" } }));
    await away(page, 10);
    await backToTab(page);
    await expect(action).toHaveText("Connect to MCP");
    await expect(menu).toHaveAttribute("data-state", "off");
    await page.evaluate(() => navigator.clipboard.writeText("before the press"));
    await action.click();
    await expect(menu).toHaveAttribute("data-state", "failed");
    expect((await dot(page)).color).toBe(await danger(page));
    await onlyLabel(page, "Connect to MCP");
    // fixed-wait: the failed dot shows before the press drops its copy; a wrong write would show by now.
    await page.waitForTimeout(1_000);
    // clipboard-ready: the fixed wait above.
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
  } finally { await client.close().catch(() => undefined); }
});

test("offering Disconnect MCP, coming back reads the connections once after 5 minutes away, never sooner; opening the menu reads after 2 seconds", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, action } = await connectedAgent(page, baseURL, "away-agent");
  try {
    await page.keyboard.press("Escape");
    await countReads(page);
    await away(page, 2);
    expect(await backToTab(page), "two minutes away, coming back: no read").toBe(0);
    // Opening the menu is the user looking: it reads, as Wait for MCP does, once 2 seconds have passed.
    const toggled = page.evaluate(() => new Promise<void>(resolve => document.addEventListener("toggle", () => resolve(), { capture: true, once: true })));
    await page.locator(".repository-menu__trigger").click();
    await toggled;
    await expect.poll(() => readsBegun(page), { message: "opening the menu: one read" }).toBe(1);
    await expect(action).toHaveText("Disconnect MCP");
    await page.keyboard.press("Escape");
    await away(page, 2);
    expect(await backToTab(page), "two more minutes away, coming back: no read").toBe(1);
    await away(page, 6);
    // Another popover of the page opening and closing is not the menu opening.
    await page.evaluate(() => new Promise<void>(resolve => {
      const other = document.createElement("div");
      other.popover = "auto";
      document.body.append(other);
      other.addEventListener("toggle", event => { if (event.newState === "closed") { other.remove(); resolve(); } });
      other.showPopover();
      other.hidePopover();
    }));
    expect(await readsBegun(page), "another popover: no read").toBe(1);
    expect(await backToTab(page), "six more minutes away, coming back: one read").toBe(2);
  } finally { await client.close().catch(() => undefined); }
});

test("offering Disconnect MCP, the window regaining focus after 6 minutes away reads the connections once", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const { client, action } = await connectedAgent(page, baseURL, "away-agent");
  try {
    await page.keyboard.press("Escape");
    await countReads(page);
    await away(page, 6);
    await refresh(page);
    await expect.poll(() => readsBegun(page), { message: "focus after 6 minutes: one read" }).toBe(1);
    await expect(action).toHaveText("Disconnect MCP");
  } finally { await client.close().catch(() => undefined); }
});

test("a sign-in that ends during a press of Wait for MCP, or of Connect to MCP with agents on: the problem dot, copying nothing", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const signedOut = () => page.route("**/api/agent/**", route => route.fulfill({ status: 401, json: { error: "Sign in again.", code: "signed-out" } }));
  const pressFails = async () => {
    await page.evaluate(() => navigator.clipboard.writeText("before the press"));
    await action.click();
    await expect(menu).toHaveAttribute("data-state", "failed");
    expect((await dot(page)).color).toBe(await danger(page));
    await onlyLabel(page, "Connect to MCP");
    // fixed-wait: the failed dot shows before the press drops its copy; a wrong write would show by now.
    await page.waitForTimeout(1_000);
    // clipboard-ready: the fixed wait above.
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
  };
  await action.click();
  await expect(action).toHaveText("Wait for MCP");
  // Wait for MCP: its read of the connections finds the sign-in ended.
  await signedOut();
  await pressFails();
  // Signed in again, the next press copies; then, its token gone from the list (agents still on,
  // offering Connect to MCP), a press whose new connection finds the sign-in ended.
  await page.unroute("**/api/agent/**");
  await action.click();
  await expect(action).toHaveText("Wait for MCP");
  await page.route("**/api/agent/connections", route => route.fulfill({ json: { grants: [], controls: { watch: true } } }));
  await away(page, 1);
  await refresh(page);
  await expect(menu).toHaveAttribute("data-state", "idle");
  await expect(action).toHaveText("Connect to MCP");
  await signedOut();
  await pressFails();
});

test("a sign-in that ends during a press, after another branch is shown: the dot marks the press's own branch, not the one shown", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const index = await (await page.request.get(`${baseURL}/__demo/file?path=index.html`)).text();
  await page.request.post(`${baseURL}/__demo/branch`, { data: { name: "feature", path: "index.html", content: index } });
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  let asked!: () => void;
  const reached = new Promise<void>(resolve => { asked = resolve; });
  await page.route("**/api/agent/connect", async route => {
    asked();
    await held;
    await route.fulfill({ status: 401, json: { error: "Sign in again.", code: "signed-out" } });
  });
  await action.click();
  await reached;
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#repo=501&branch=feature&file=index.html"; });
  await expect(page.locator("#status")).toContainText("Up to date with feature", { timeout: 30_000 });
  const answered = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect");
  release();
  await answered;
  await page.locator(".repository-menu__trigger").click();
  await expect(action).toHaveText("Connect to MCP");
  await expect(menu).not.toHaveAttribute("data-state", "failed");
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#repo=501&branch=main&file=index.html"; });
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await page.locator(".repository-menu__trigger").click();
  await expect(menu).toHaveAttribute("data-state", "failed");
  expect((await dot(page)).color).toBe(await danger(page));
});

test("reduced motion: the dot does not pulse while waiting or reconnecting", async ({ page, context, baseURL }) => {
  let cut = false;
  const sockets: WebSocketRoute[] = [];
  await context.routeWebSocket("**/api/agent/relay?*", route => {
    if (cut) { void route.close(); return; }
    sockets.push(route);
    route.connectToServer();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Wait for MCP");
  expect((await dot(page)).animation).toBe("none");
  const { client, call } = await agent(baseURL, token, "calm-agent");
  try {
    await call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    cut = true;
    for (const socket of sockets) await socket.close();
    await expect(menu).toHaveAttribute("data-state", "reconnecting", { timeout: 15_000 });
    expect((await dot(page)).animation).toBe("none");
  } finally { await client.close().catch(() => undefined); }
});

test("a second tab on the site shows Wait for MCP while the first tab's prompt waits; its press copies its own prompt and the first token keeps working", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await page.locator(".agent-menu__action").click();
  const first = (await (await made).json() as { token: string }).token;
  await expect(page.locator(".agent-menu__action")).toHaveText("Wait for MCP");
  const second = await context.newPage();
  try {
    // Remembered on for this site: the second tab comes back with agents on and the waiting token.
    await open(second, baseURL);
    await second.locator(".repository-menu__trigger").click();
    const action = second.locator(".agent-menu__action");
    await expect(action).toHaveText("Wait for MCP", { timeout: 15_000 });
    await onlyLabel(second, "Wait for MCP");
    const own = second.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
    await action.click();
    const { token } = await (await own).json() as { token: string };
    expect(token).not.toBe(first);
    await expect.poll(() => second.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    for (const each of [first, token]) {
      const response = await page.request.post(`${baseURL}/mcp`, {
        headers: { Authorization: `Bearer ${each}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(response.status(), "both tabs' tokens answer").toBe(200);
    }
  } finally { await second.close(); }
});

test("Disconnect MCP also ends an agent that connected after the menu last read its connections", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  const seen = await agent(baseURL, token, "seen-agent");
  try {
    await seen.call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    // A connection the menu never reads (connected, it reads no more): made in this session, then used.
    const late = await (await page.request.post(`${baseURL}/api/agent/connect`, { headers: { Origin: baseURL! },
      data: { repo: "native-demo-user/native-demo", repoId: 501, branch: "main" } })).json() as { token: string };
    const unseen = await agent(baseURL, late.token, "unseen-agent");
    try {
      await unseen.call("get_site");
      await action.click();
      await expect(action).toHaveText("Connect to MCP");
      await expect(unseen.client.callTool({ name: "get_site", arguments: {} })).rejects.toThrow();
      await expect(seen.client.callTool({ name: "get_site", arguments: {} })).rejects.toThrow();
    } finally { await unseen.client.close().catch(() => undefined); }
  } finally { await seen.client.close().catch(() => undefined); }
});

test("a refused copy: the label never reads Copied, the dot shows the problem, no toast; the next press tries again", async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    for (const name of ["write", "writeText"]) Object.defineProperty(navigator.clipboard, name, { configurable: true, value: () => Promise.reject(new DOMException("Denied", "NotAllowedError")) });
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  // Every label the button shows from here on.
  await action.evaluate(element => {
    const host = window as Window & { agentLabels?: string[] };
    host.agentLabels = [];
    new MutationObserver(() => host.agentLabels!.push(element.textContent ?? "")).observe(element, { subtree: true, childList: true, characterData: true });
  });
  await action.click();
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  await onlyLabel(page, "Connect to MCP");
  expect((await dot(page)).color).toBe(await danger(page));
  // Pressed again, it tries to copy again (refused again): still no Copied, still the problem dot.
  const tried = page.evaluate(() => new Promise<void>(resolve => {
    const original = navigator.clipboard.writeText.bind(navigator.clipboard);
    Object.defineProperty(navigator.clipboard, "writeText", { configurable: true, value: (text: string) => { resolve(); return original(text); } });
  }));
  await action.click();
  await tried;
  await expect(menu).toHaveAttribute("data-state", "failed");
  expect(await page.evaluate(() => (window as Window & { agentLabels?: string[] }).agentLabels)).not.toContain("Copied");
  await onlyLabel(page, "Connect to MCP");
});

test("a slow server: Connect to MCP and Wait for MCP still copy the prompt when their requests answer after the press stopped counting as the user's", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // As Safari always, and Chrome once its five seconds pass: a copy begun outside the user's press is refused.
  await page.addInitScript(() => {
    const clipboard = navigator.clipboard, refused = () => Promise.reject(new DOMException("Not allowed", "NotAllowedError"));
    const write = clipboard.write.bind(clipboard), writeText = clipboard.writeText.bind(clipboard);
    Object.defineProperty(clipboard, "write", { configurable: true, value: (items: ClipboardItems) => navigator.userActivation.isActive ? write(items) : refused() });
    Object.defineProperty(clipboard, "writeText", { configurable: true, value: (text: string) => navigator.userActivation.isActive ? writeText(text) : refused() });
    // The spec's own writes, outside any press.
    (window as Window & { sentinel?: (text: string) => Promise<void> }).sentinel = writeText;
  });
  const sentinel = (text: string) => page.evaluate(value => (window as Window & { sentinel?: (text: string) => Promise<void> }).sentinel!(value), text);
  // clipboard-ready: read only inside expect.poll below.
  const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
  /** Holds every request to `path` past the user activation's five seconds; the result releases them. */
  const held = async (path: string) => {
    const matches = (url: URL) => url.pathname === path;
    await page.route(matches, async route => {
      // fixed-wait: the server's answer is held past the user activation's five seconds.
      await new Promise(resolve => setTimeout(resolve, 6_000));
      await route.continue();
    });
    return () => page.unroute(matches);
  };
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const releaseConnect = await held("/api/agent/connect");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token, id } = await (await made).json() as { token: string; id: string };
  await expect(action).toHaveText("Copied");
  await expect.poll(clipboard).toContain(`Bearer ${token}`);
  await expect(action).toHaveText("Wait for MCP");
  await releaseConnect();
  // Wait for MCP reads its connections first: held as long, its copy still lands. The sentinel
  // replaces the first prompt, so only this press's copy can pass the poll.
  await sentinel("before Wait for MCP");
  await held("/api/agent/connections");
  await action.click();
  await expect(action).toHaveText("Copied");
  await expect(menu).not.toHaveAttribute("data-state", "failed");
  await expect.poll(clipboard).toContain(`Bearer ${token}`);
  await expect(action).toHaveText("Wait for MCP");
  // Two quick presses during the held check: each copies with its own press, neither ends on the problem dot.
  await action.evaluate((element, root) => {
    const host = window as Window & { seen?: string[] };
    host.seen = [];
    const note = () => host.seen!.push(`${root!.dataset.state} ${element.textContent}`);
    new MutationObserver(note).observe(element, { subtree: true, childList: true, characterData: true });
    new MutationObserver(note).observe(root!, { attributes: true, attributeFilter: ["data-state"] });
  }, await menu.elementHandle());
  await sentinel("before two presses");
  await action.click();
  await action.click();
  // Counts each change into Copied: the second press's own held read (6 s) outlasts CONFIRM_MS (2 s),
  // so the label reads Wait for MCP between the two confirmations.
  const copies = () => page.evaluate(() => (window as Window & { seen?: string[] }).seen!
    .map(entry => entry.endsWith(" Copied")).filter((copied, index, all) => copied && !all[index - 1]).length);
  await expect.poll(copies, { timeout: 30_000 }).toBe(2);
  expect(await page.evaluate(() => (window as Window & { seen?: string[] }).seen!.some(entry => entry.startsWith("failed ")))).toBe(false);
  await expect.poll(clipboard).toContain(`Bearer ${token}`);
  await expect(action).toHaveText("Wait for MCP");
  // Its token revoked elsewhere: the held read finds it gone, and the same press makes and copies a new one.
  expect((await page.request.post(`${baseURL}/api/agent/revoke`, { headers: { Origin: baseURL! }, data: { id } })).ok()).toBe(true);
  // Clears the last prompt, so only the new one can pass the poll.
  await sentinel("before the new prompt");
  const again = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const fresh = (await (await again).json() as { token: string }).token;
  expect(fresh).not.toBe(token);
  await expect(action).toHaveText("Copied");
  await expect.poll(clipboard).toContain(`Bearer ${fresh}`);
});

test("a browser that refuses the waiting copy: Connect to MCP writes the prompt once its token is known", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: () => Promise.reject(new TypeError("ClipboardItem cannot wait")) });
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  await page.evaluate(() => navigator.clipboard.writeText("before the press"));
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
});

// As in an Electron webview whose clipboard permission request is never answered (T3 Code's
// integrated browser, Lex 2026-10-26): the write begun in the press never settles.
test("a clipboard write that never settles: Connect to MCP copies through writeText, confirmed on the button", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => {
    Object.defineProperty(navigator.clipboard, "write", { configurable: true, value: () => new Promise(() => {}) });
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  await page.evaluate(() => navigator.clipboard.writeText("before the press"));
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
});

test("no clipboard write ever settles: Connect to MCP ends on the problem dot, never Copied, and the next press tries again", async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    const host = window as Window & { writes?: number };
    host.writes = 0;
    for (const name of ["write", "writeText"]) Object.defineProperty(navigator.clipboard, name, { configurable: true, value: () => { host.writes!++; return new Promise(() => {}); } });
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  await action.evaluate(element => {
    const host = window as Window & { agentLabels?: string[] };
    host.agentLabels = [];
    new MutationObserver(() => host.agentLabels!.push(element.textContent ?? "")).observe(element, { subtree: true, childList: true, characterData: true });
  });
  await action.click();
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  await onlyLabel(page, "Connect to MCP");
  expect((await dot(page)).color).toBe(await danger(page));
  // Pressable again: the next press begins another copy (and ends on the dot again).
  const before = await page.evaluate(() => (window as Window & { writes?: number }).writes);
  await action.click();
  await expect.poll(() => page.evaluate(() => (window as Window & { writes?: number }).writes)).toBeGreaterThan(before!);
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  expect(await page.evaluate(() => (window as Window & { agentLabels?: string[] }).agentLabels)).not.toContain("Copied");
});

/** Clipboard writes begun in a press are held until `releaseWrite()` lets the oldest one land (an
 * Electron permission answered late), or `releaseWrite(true)` refuses it; `writeText` is refused
 * for its first `refusals` calls. */
async function lateClipboard(page: Page, refusals: number) {
  await page.addInitScript(count => {
    const clipboard = navigator.clipboard, host = window as Window & { releaseWrite?: (refuse?: boolean) => void; landed?: number; texts?: number };
    const write = clipboard.write.bind(clipboard), writeText = clipboard.writeText.bind(clipboard), held: ((refuse: boolean) => void)[] = [];
    host.landed = 0;
    host.texts = 0;
    Object.defineProperty(clipboard, "write", { configurable: true, value: (items: ClipboardItems) => new Promise<void>((resolve, reject) => {
      held.push(refuse => {
        if (refuse) reject(new DOMException("Denied", "NotAllowedError"));
        else void write(items).then(() => { host.landed!++; resolve(); }, reject);
      });
    }) });
    Object.defineProperty(clipboard, "writeText", { configurable: true, value: (text: string) =>
      ++host.texts! <= count ? Promise.reject(new DOMException("Denied", "NotAllowedError")) : writeText(text) });
    host.releaseWrite = (refuse = false) => held.shift()?.(refuse);
  }, refusals);
}
const late = (page: Page, key: "landed" | "texts") => page.evaluate(name => (window as Window & Record<string, unknown>)[name] as number, key);
const releaseWrite = (page: Page, refuse = false) => page.evaluate(value => (window as Window & { releaseWrite?: (refuse?: boolean) => void }).releaseWrite!(value), refuse);
/** Every label the button shows from now on. */
async function labelLog(page: Page) {
  await page.locator(".agent-menu__action").evaluate(element => {
    const host = window as Window & { agentLabels?: string[] };
    host.agentLabels = [];
    new MutationObserver(() => host.agentLabels!.push(element.textContent ?? "")).observe(element, { subtree: true, childList: true, characterData: true });
  });
  return () => page.evaluate(() => (window as Window & { agentLabels?: string[] }).agentLabels!);
}
const connectResponse = (page: Page) => page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");

test("a copy already confirmed through writeText that lands late as well: nothing more is written or claimed", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await lateClipboard(page, 0);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const labels = await labelLog(page);
  const made = connectResponse(page);
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  await expect(action).toHaveText("Wait for MCP");
  const texts = await late(page, "texts");
  await releaseWrite(page);
  await expect.poll(() => late(page, "landed")).toBe(1);
  // fixed-wait: one task, so the late landing's handler has run; it changes nothing to poll for.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(await late(page, "texts")).toBe(texts);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  // Copied for the press itself, then its state; never Copied again after that.
  const log = await labels(), back = log.indexOf("Wait for MCP", log.indexOf("Copied"));
  expect(back, "the label went back to its state").toBeGreaterThan(0);
  expect(log.slice(back)).not.toContain("Copied");
  await expect(action).toHaveText("Wait for MCP");
});

test("a copy that lands late after Disconnect MCP: the button claims no copy and stays on Connect to MCP", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await lateClipboard(page, 1_000);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const made = connectResponse(page);
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  // An agent connects with the token anyway; then Disconnect MCP ends it.
  const { client, call } = await agent(baseURL, token, "before-disconnect");
  try {
    await call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    await action.click();
    await expect(action).toHaveText("Connect to MCP");
    await expect(menu).toHaveAttribute("data-state", "off");
  } finally { await client.close().catch(() => undefined); }
  const labels = await labelLog(page);
  await releaseWrite(page);
  await expect.poll(() => late(page, "landed")).toBe(1);
  expect(await labels()).not.toContain("Copied");
  await expect(action).toHaveText("Connect to MCP");
  await expect(menu).toHaveAttribute("data-state", "off");
});

test("a copy that lands late after another tab revoked its token as stale: the button claims no copy", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await lateClipboard(page, 1_000);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  let made = connectResponse(page);
  await action.click();
  const first = await (await made).json() as { token: string; id: string };
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  const second = await context.newPage();
  try {
    await open(second, baseURL);
    await second.locator(".repository-menu__trigger").click();
    await expect(second.locator(".agent-menu__action")).toHaveText("Wait for MCP", { timeout: 15_000 });
    // Three minutes on (the clock is the browser context's): the first tab's token is stale to the second.
    await second.clock.setSystemTime(Date.now() + 3 * 60_000);
    made = connectResponse(second);
    await second.locator(".agent-menu__action").click();
    await made;
    const grants = async () => ((await (await second.request.get(`${baseURL}/api/agent/connections`, { headers: { Origin: baseURL! } })).json()) as { grants: { id: string }[] }).grants;
    await expect.poll(async () => (await grants()).some(grant => grant.id === first.id), { message: "the first tab's token was revoked" }).toBe(false);
    await second.clock.setSystemTime(Date.now());
  } finally { await second.close(); }
  await page.bringToFront();
  const labels = await labelLog(page);
  // The late landing reads the connections afresh before it decides.
  const checked = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connections");
  await releaseWrite(page);
  await expect.poll(() => late(page, "landed")).toBe(1);
  await checked;
  // fixed-wait: one task after the fresh read, so the handler has decided; it changes nothing to poll for.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  expect(await labels()).not.toContain("Copied");
  await expect(action).not.toHaveText("Copied");
});

test("a copy refused after its deadline: the problem dot stays and the button never claims Copied", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await lateClipboard(page, 1_000);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const labels = await labelLog(page);
  await action.click();
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  await releaseWrite(page, true);
  // fixed-wait: one task, so the refusal has reached the menu; it changes nothing to poll for.
  await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 0)));
  await expect(menu).toHaveAttribute("data-state", "failed");
  expect(await labels()).not.toContain("Copied");
  await onlyLabel(page, "Connect to MCP");
});

test("a copy that lands after its deadline: the problem dot it caused clears and the button confirms Copied", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await lateClipboard(page, 1_000);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  // The permission is answered at last: the press's own write lands.
  await releaseWrite(page);
  await expect.poll(() => late(page, "landed")).toBe(1);
  await expect(action).toHaveText("Copied");
  await expect(menu).toHaveAttribute("data-state", "waiting");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
});

test("an older copy that lands after a newer prompt was copied: the newer prompt goes back on the clipboard and works", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await lateClipboard(page, 1);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const connect = () => page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  let made = connect();
  await action.click();
  const first = await (await made).json() as { token: string; id: string };
  await expect(menu).toHaveAttribute("data-state", "failed", { timeout: 15_000 });
  // Revoked elsewhere meanwhile, so the next press makes a new token: the late copy would hold a dead prompt.
  expect((await page.request.post(`${baseURL}/api/agent/revoke`, { headers: { Origin: baseURL! }, data: { id: first.id } })).ok()).toBe(true);
  made = connect();
  await action.click();
  const { token } = await (await made).json() as { token: string };
  expect(token).not.toBe(first.token);
  await expect(action).toHaveText("Copied", { timeout: 15_000 });
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  // The first press's write lands now, over the newer prompt; the menu writes the newer one back.
  const texts = await late(page, "texts");
  await releaseWrite(page);
  await expect.poll(() => late(page, "landed")).toBe(1);
  await expect.poll(() => late(page, "texts")).toBe(texts + 1);
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  const { client, call } = await agent(baseURL, token, "after-late-copy");
  try { expect((await call("get_site")).repository).toBe("native-demo-user/native-demo"); } finally { await client.close().catch(() => undefined); }
});

test("a browser without ClipboardItem: Connect to MCP copies the prompt once its token is known", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => { delete (window as Partial<Window & typeof globalThis>).ClipboardItem; });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  await page.evaluate(() => navigator.clipboard.writeText("before the press"));
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
});

test("Connect to MCP from off copies a prompt even when another browser's token already waits on the site", async ({ page, baseURL }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // Another browser (its own storage and tabs) of the same signed-in session: a waiting token made there.
  await open(page, baseURL);
  const other = await page.request.post(`${baseURL}/api/agent/connect`, { headers: { Origin: baseURL! }, data: { repo: "native-demo-user/native-demo", repoId: 501, branch: "main" } });
  const elsewhere = (await other.json() as { token: string }).token;
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  await expect(page.locator(".agent-menu")).toHaveAttribute("data-state", "off");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  expect(token).not.toBe(elsewhere);
  await expect(action).toHaveText("Copied");
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
});

test("Connect to MCP from off copies a prompt even when an agent already uses the site's connection", async ({ page, baseURL }) => {
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  // Another browser of the same signed-in session: its prompt, which an agent has already used.
  await open(page, baseURL);
  const other = await page.request.post(`${baseURL}/api/agent/connect`, { headers: { Origin: baseURL! }, data: { repo: "native-demo-user/native-demo", repoId: 501, branch: "main" } });
  const elsewhere = (await other.json() as { token: string }).token;
  const { client } = await agent(baseURL, elsewhere, "earlier-agent");
  try {
    await client.callTool({ name: "get_site", arguments: {} });
    await page.locator(".repository-menu__trigger").click();
    const action = page.locator(".agent-menu__action");
    await expect(page.locator(".agent-menu")).toHaveAttribute("data-state", "off");
    await expect(action).toHaveText("Connect to MCP");
    const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST", { timeout: 15_000 });
    await action.click();
    const { token } = await (await made).json() as { token: string };
    expect(token).not.toBe(elsewhere);
    await expect(action).toHaveText("Copied");
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
    // The copied prompt works beside the earlier agent; the button then offers Disconnect MCP.
    const { client: next, call } = await agent(baseURL, token, "next-agent");
    try { expect((await call("get_site")).repository).toBe("native-demo-user/native-demo"); } finally { await next.close().catch(() => undefined); }
    await expect(action).toHaveText("Disconnect MCP");
  } finally { await client.close().catch(() => undefined); }
});

test("unused tokens never fill the site's five connections: five reloads, each pressing Wait for MCP, still copy a working prompt", async ({ page, context, baseURL }) => {
  test.setTimeout(180_000);
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  const connect = () => page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST" && response.ok());
  const list = (token: string) => page.request.post(`${baseURL}/mcp`, {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  await page.locator(".repository-menu__trigger").click();
  let made = connect();
  await page.locator(".agent-menu__action").click();
  let token = (await (await made).json() as { token: string }).token;
  for (let round = 0; round < 5; round++) {
    await page.reload();
    await open(page, baseURL);
    await page.locator(".repository-menu__trigger").click();
    const action = page.locator(".agent-menu__action");
    await expect(action).toHaveText("Wait for MCP", { timeout: 15_000 });
    made = connect();
    await action.click();
    token = (await (await made).json() as { token: string }).token;
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText()), { message: `round ${round}` }).toContain(`Bearer ${token}`);
    await expect(action).toHaveText("Wait for MCP");
    const { grants } = await (await page.request.get(`${baseURL}/api/agent/connections`)).json() as { grants: unknown[] };
    expect(grants.length, `round ${round}`).toBeLessThanOrEqual(5);
  }
  expect((await list(token)).status(), "the last prompt works").toBe(200);
});

test("while the site owner pauses agents the menu offers Connect to MCP; once unpaused it comes back to Disconnect MCP, which ends the agent", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  const { client, call } = await agent(baseURL, token, "paused-agent");
  try {
    await call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    expect((await page.request.post(`${baseURL}/__demo/agent-controls`, { data: { relay: false } })).status()).toBe(204);
    // A reload checks once and finds agents paused: the dot shows it, the button offers Connect to MCP.
    await page.reload();
    await open(page, baseURL);
    await page.locator(".repository-menu__trigger").click();
    await expect(menu).toHaveAttribute("data-state", "paused", { timeout: 15_000 });
    await onlyLabel(page, "Connect to MCP");
    // Pressed while still paused: no prompt, and the clipboard keeps what it held.
    await page.evaluate(() => navigator.clipboard.writeText("before the press"));
    const read = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connections");
    await action.click();
    await read;
    await expect(menu).toHaveAttribute("data-state", "paused");
    // fixed-wait: the press's dropped copy has had time to settle; a wrong write would show by now.
    await page.waitForTimeout(1_000);
    // clipboard-ready: the fixed wait above.
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
    // The dot is the problem colour, not the plain off grey.
    const paused = await dot(page);
    expect(paused.color).toBe(await danger(page));
    expect(paused.color).not.toBe("rgba(0, 0, 0, 0)");
    // The permission itself still holds (CONTEXT.md "Agent connection"): unpaused, the agent works again.
    expect((await page.request.post(`${baseURL}/__demo/agent-controls`, { data: { relay: true } })).status()).toBe(204);
    await action.click();
    await expect(action).toHaveText("Disconnect MCP", { timeout: 15_000 });
    await action.click();
    await expect(action).toHaveText("Connect to MCP");
    await expect(client.callTool({ name: "get_site", arguments: {} })).rejects.toThrow();
  } finally {
    await page.request.post(`${baseURL}/__demo/agent-controls`, { data: { relay: true } });
    await client.close().catch(() => undefined);
  }
});

test("another tab receives and nothing is connected: Connect to MCP in this tab makes and copies a prompt", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  await page.locator(".agent-menu__action").click();
  await expect(page.locator(".agent-menu__action")).toHaveText("Wait for MCP", { timeout: 15_000 });
  const second = await context.newPage();
  try {
    // The second tab's check goes unanswered: agents stay on with no connections known, another tab receiving.
    let first = true;
    await second.route("**/api/agent/connections", route => {
      if (!first) return route.continue();
      first = false;
      return route.abort();
    });
    await open(second, baseURL);
    await second.locator(".repository-menu__trigger").click();
    const action = second.locator(".agent-menu__action");
    await expect(second.locator(".agent-menu")).toHaveAttribute("data-state", "other-owner", { timeout: 30_000 });
    await expect(action).toHaveText("Connect to MCP");
    const made = second.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
    await action.click();
    const { token } = await (await made).json() as { token: string };
    await expect(action).toHaveText("Copied");
    await expect.poll(() => second.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token}`);
  } finally { await second.close(); }
});

test("a prompt another tab revoked as unused is never copied again: Wait for MCP makes a working one", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const list = (token: string) => page.request.post(`${baseURL}/mcp`, {
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
    data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
  });
  const connect = (tab: Page) => tab.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  let made = connect(page);
  await page.locator(".agent-menu__action").click();
  const first = (await (await made).json() as { token: string }).token;
  await expect(page.locator(".agent-menu__action")).toHaveText("Wait for MCP");
  const second = await context.newPage();
  try {
    await open(second, baseURL);
    await second.locator(".repository-menu__trigger").click();
    await expect(second.locator(".agent-menu__action")).toHaveText("Wait for MCP", { timeout: 15_000 });
    // Three minutes on: the first tab's token is old enough to be reclaimed.
    await second.clock.setSystemTime(Date.now() + 3 * 60_000);
    made = connect(second);
    await second.locator(".agent-menu__action").click();
    const own = (await (await made).json() as { token: string }).token;
    await expect.poll(async () => (await list(first)).status(), { message: "the first tab's unused token was reclaimed" }).toBe(401);
    // Back to the real time (the clock is the browser context's, both tabs'): the second tab's token is fresh.
    await second.clock.setSystemTime(Date.now());
    // The first tab still offers Wait for MCP (the second tab's token waits); its press copies a token that works.
    await page.bringToFront();
    await expect(page.locator(".agent-menu__action")).toHaveText("Wait for MCP");
    made = connect(page);
    await page.locator(".agent-menu__action").click();
    const again = (await (await made).json() as { token: string }).token;
    expect(again).not.toBe(first);
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${again}`);
    expect((await list(again)).status()).toBe(200);
    expect((await list(own)).status(), "the second tab's fresh token stays").toBe(200);
  } finally { await second.close(); }
});

test("a failed connect revokes nothing: another tab's fresh prompt keeps working, and the dot shows the failed press", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await page.locator(".agent-menu__action").click();
  const { token: first, id: firstId } = await (await made).json() as { token: string; id: string };
  const second = await context.newPage();
  try {
    await open(second, baseURL);
    await second.locator(".repository-menu__trigger").click();
    const action = second.locator(".agent-menu__action");
    await expect(action).toHaveText("Wait for MCP", { timeout: 15_000 });
    let refused = 0;
    await second.route("**/api/agent/connect", route => { refused++; return route.fulfill({ status: 500, json: { error: "Internal error" } }); });
    await action.click();
    await expect(second.locator(".agent-menu")).toHaveAttribute("data-state", "failed");
    expect(refused).toBe(1);
    await onlyLabel(second, "Connect to MCP");
    expect((await dot(second)).color).toBe(await danger(second));
    // The first tab's token is still listed, and still unused (an MCP call would count as its agent).
    const { grants } = await (await page.request.get(`${baseURL}/api/agent/connections`)).json() as { grants: { id: string; usedAt?: number }[] };
    expect(grants.find(grant => grant.id === firstId), "the first tab's token was not revoked").toMatchObject({ id: firstId });
    expect(grants.find(grant => grant.id === firstId)?.usedAt).toBeUndefined();
    // Pressed again (the server answers now), the red Connect to MCP copies a prompt of this tab's own.
    await second.unroute("**/api/agent/connect");
    const own = second.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
    await action.click();
    const mine = (await (await own).json() as { token: string }).token;
    await expect.poll(() => second.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${mine}`);
    await expect(action).toHaveText("Wait for MCP");
    // An agent then uses the first tab's token: returning to this tab shows Disconnect MCP, and no
    // press before it disconnected anyone.
    const { client, call } = await agent(baseURL, first, "after-failure-agent");
    try {
      await call("get_site");
      await expect.poll(async () => { await refresh(second); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
      await expect(second.locator(".agent-menu")).toHaveAttribute("data-state", /connected|other-owner/);
      expect((await client.listTools()).tools.length).toBeGreaterThan(0);
    } finally { await client.close().catch(() => undefined); }
  } finally { await second.close(); }
});

test("the failed dot belongs to the site it failed on: another site shown clears it", async ({ page, baseURL }) => {
  await open(page, baseURL);
  const index = await (await page.request.get(`${baseURL}/__demo/file?path=index.html`)).text();
  await page.request.post(`${baseURL}/__demo/branch`, { data: { name: "feature", path: "index.html", content: index } });
  await page.locator(".repository-menu__trigger").click();
  await page.route("**/api/agent/connect", route => route.fulfill({ status: 500, json: { error: "Internal error" } }));
  await page.locator(".agent-menu__action").click();
  await expect(page.locator(".agent-menu")).toHaveAttribute("data-state", "failed");
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#repo=501&branch=feature&file=index.html"; });
  await expect(page.locator("#status")).toContainText("Up to date with feature", { timeout: 30_000 });
  await page.locator(".repository-menu__trigger").click();
  await expect(page.locator(".agent-menu")).not.toHaveAttribute("data-state", "failed");
  await expect(page.locator(".agent-menu__action")).toHaveText("Connect to MCP");
});

test("Wait for MCP after another tab reclaimed this tab's token, with the connections check failing: the reclaimed token is never copied", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const connect = (tab: Page) => tab.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  let made = connect(page);
  await page.locator(".agent-menu__action").click();
  const first = (await (await made).json() as { token: string }).token;
  await expect(page.locator(".agent-menu__action")).toHaveText("Wait for MCP");
  const second = await context.newPage();
  try {
    await open(second, baseURL);
    await second.locator(".repository-menu__trigger").click();
    await expect(second.locator(".agent-menu__action")).toHaveText("Wait for MCP", { timeout: 15_000 });
    await second.clock.setSystemTime(Date.now() + 3 * 60_000);
    made = connect(second);
    await second.locator(".agent-menu__action").click();
    await made;
    await second.clock.setSystemTime(Date.now());
    // The first tab cannot read its connections now: its old list still shows its own token.
    await page.route("**/api/agent/connections", route => route.abort());
    await page.bringToFront();
    await page.evaluate(() => navigator.clipboard.writeText("before the press"));
    await page.locator(".agent-menu__action").click();
    // Unproven, the old token is not copied: the press either copies a fresh prompt or ends on a problem dot.
    await expect.poll(async () => await page.evaluate(() => navigator.clipboard.readText()) !== "before the press" ||
      /failed|reconnecting|paused/.test(await page.locator(".agent-menu").getAttribute("data-state") ?? ""), { timeout: 30_000 }).toBe(true);
    // clipboard-ready: the poll above waited for the press to end.
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboard).not.toContain(first);
    // Whatever it copied is a prompt that works (a fresh token), or nothing at all.
    const copied = /Bearer (ase_[a-f0-9]{64})/.exec(clipboard)?.[1];
    if (copied) {
      const answer = await page.request.post(`${baseURL}/mcp`, {
        headers: { Authorization: `Bearer ${copied}`, "Content-Type": "application/json", Accept: "application/json, text/event-stream" },
        data: { jsonrpc: "2.0", id: 1, method: "tools/list" },
      });
      expect(answer.status()).toBe(200);
    } else expect(clipboard).toBe("before the press");
  } finally { await second.close(); }
});

// Records of removed controls: the Watch control's (ticket 29) and the "Pins go to" choice (am-50).
test("old Watch and Pins go to records left in the browser are removed when the menu opens", async ({ page, baseURL }) => {
  await page.addInitScript(() => {
    if (window.top !== window) return;
    localStorage.setItem('native-site-editor:agent-watch:["native-demo-user",501,"main"]', JSON.stringify({ startedAt: 1, until: 2, waits: 0 }));
    localStorage.setItem('native-site-editor:pins-go-to:["native-demo-user",501]', "Codex");
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  await expect(page.locator(".agent-menu__action")).toHaveText("Connect to MCP");
  expect(await page.evaluate(() => Object.keys(localStorage).filter(key => /^native-site-editor:(agent-watch|pins-go-to):/.test(key)))).toEqual([]);
});

test("a failed first prompt: Connect to MCP shows the problem dot, not the plain off one, with no toast; the next press tries again", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  const off = await dot(page);
  let refuse = true;
  await page.route("**/api/agent/connect", route => refuse ? route.fulfill({ status: 500, json: { error: "Internal error" } }) : route.continue());
  await page.evaluate(() => navigator.clipboard.writeText("before the press"));
  await action.click();
  await expect(menu).toHaveAttribute("data-state", "failed");
  await onlyLabel(page, "Connect to MCP");
  // fixed-wait: the press's dropped copy has had time to settle; a wrong write would show by now.
  await page.waitForTimeout(1_000);
  // clipboard-ready: the fixed wait above; the press that made no prompt left the clipboard as it was.
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
  const failed = await dot(page);
  expect(failed.color).not.toBe(off.color);
  expect(failed.color).toBe(await danger(page));
  refuse = false;
  await action.click();
  await expect(action).toHaveText("Wait for MCP", { timeout: 15_000 });
});

/** A refused first prompt, reported to the live socket, which reconnects a moment later. That
 * reconnect is held (its socket never answers), so its attempt is under way when this returns;
 * later prompts are let through and counted, the last one's token kept. */
async function failedPromptReconnecting(page: Page, context: BrowserContext, baseURL: string | undefined) {
  let hold = false, held!: () => void;
  const reconnecting = new Promise<void>(resolve => { held = resolve; });
  await context.routeWebSocket("**/api/agent/relay?*", route => {
    if (hold) { hold = false; held(); return; }
    route.connectToServer();
  });
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action"), menu = page.locator(".agent-menu");
  let refuse = true, made = 0, token = "";
  await page.route("**/api/agent/connect", async route => {
    if (!refuse) {
      made++;
      const response = await route.fetch();
      token = (await response.json() as { token: string }).token;
      return route.fulfill({ response });
    }
    hold = true;
    return route.fulfill({ status: 500, json: { error: "Internal error" } });
  });
  await action.click();
  await expect(menu).toHaveAttribute("data-state", "failed");
  await reconnecting;
  refuse = false;
  return { action, menu, made: () => made, token: () => token };
}

test("a press while the failed prompt's reconnect is under way makes one prompt at once", async ({ page, context, baseURL }) => {
  const { action, made, token } = await failedPromptReconnecting(page, context, baseURL);
  // Time stands still from here: a press that waited out the reconnect's backoff never prompts.
  await page.clock.install();
  await pauseAhead(page, 100);
  await action.click();
  // Copied stays while the clock stands still (Wait for MCP follows it).
  await expect(action).toHaveText("Copied");
  expect(made()).toBe(1);
  // The prompt this press made, with its own new token.
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain(`Bearer ${token()}`);
});

test("a press while another tab of this browser holds the reconnect makes no prompt and shows the problem dot", async ({ page, context, baseURL }) => {
  const { action, menu, made } = await failedPromptReconnecting(page, context, baseURL);
  // Another tab's live claim on the site's reconnect: this tab's retry cannot start one.
  const key = "native-site-editor:agent-recovery:native-demo-user:501";
  await page.evaluate((key) => {
    const record = JSON.parse(localStorage.getItem(key) ?? "{}");
    localStorage.setItem(key, JSON.stringify({ attempts: [], ...record, lease: { tab: "another-tab", until: Date.now() + 60_000 } }));
  }, key);
  await menu.evaluate(element => {
    const seen: string[] = (window as Window & { agentStates?: string[] }).agentStates = [];
    new MutationObserver(() => seen.push((element as HTMLElement).dataset.state ?? "")).observe(element, { attributeFilter: ["data-state"] });
  });
  await action.click();
  // The press turned on again and found the reconnect still under way, then said so.
  await expect.poll(() => page.evaluate(() => (window as Window & { agentStates?: string[] }).agentStates)).toContain("reconnecting");
  await expect(menu).toHaveAttribute("data-state", "failed");
  await expect(action).toHaveText("Connect to MCP");
  expect(made()).toBe(0);
  // The other tab lets go (its storage write reaches this tab): this tab reconnects, the problem
  // dot goes with no press, and the next press makes one prompt.
  await page.evaluate((key) => {
    const record = JSON.parse(localStorage.getItem(key) ?? "{}");
    delete record.lease;
    localStorage.setItem(key, JSON.stringify(record));
    window.dispatchEvent(new StorageEvent("storage", { key }));
  }, key);
  await expect(menu).toHaveAttribute("data-state", "idle", { timeout: 15_000 });
  await action.click();
  await expect(action).toHaveText("Copied");
  expect(made()).toBe(1);
});

const remembered = (page: Page, ...branches: string[]) => page.evaluate(keys => keys.map(key => localStorage.getItem(key)),
  branches.map(branch => `native-site-editor:agents-on:["native-demo-user",501,"${branch}"]`));
async function featureBranch(page: Page, baseURL: string | undefined) {
  const index = await (await page.request.get(`${baseURL}/__demo/file?path=index.html`)).text();
  await page.request.post(`${baseURL}/__demo/branch`, { data: { name: "feature", path: "index.html", content: index } });
}
/** Holds the first request to `path` until `release()`; `reached` settles when it arrives. */
async function holdFirst(page: Page, path: string) {
  let reached!: () => void, release!: () => void;
  const arrived = new Promise<void>(resolve => { reached = resolve; }), released = new Promise<void>(resolve => { release = resolve; });
  let first = true;
  await page.route(url => url.pathname === path, async route => {
    if (!first) return route.continue();
    first = false;
    reached();
    await released;
    await route.continue();
  });
  return { arrived, release };
}

test("Disconnect MCP while the tab switches to another site: the agents end, and the site shown is left as it is", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await featureBranch(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  const { client, call } = await agent(baseURL, token, "switch-agent");
  try {
    await call("get_site");
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    const revoke = await holdFirst(page, "/api/agent/revoke");
    await action.click();
    await revoke.arrived;
    await page.keyboard.press("Escape");
    await page.evaluate(() => { location.hash = "#repo=501&branch=feature&file=index.html"; });
    await expect(page.locator("#status")).toContainText("Up to date with feature", { timeout: 30_000 });
    revoke.release();
    await expect.poll(() => client.callTool({ name: "get_site", arguments: {} }).then(() => "answered", () => "ended"), { timeout: 15_000 }).toBe("ended");
    // The press began on main: feature, shown now, is not turned off or forgotten by it.
    await page.locator(".repository-menu__trigger").click();
    await expect(page.locator(".agent-menu")).toHaveAttribute("data-state", "workspace-changed");
    expect(await remembered(page, "main", "feature")).toEqual(["1", null]);
  } finally { await client.close().catch(() => undefined); }
});

test("Wait for MCP while the tab switches to another site: nothing is copied and no token is made", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await open(page, baseURL);
  await featureBranch(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  await action.click();
  await expect(action).toHaveText("Wait for MCP", { timeout: 15_000 });
  const connects: string[] = [];
  page.on("request", request => { if (new URL(request.url()).pathname === "/api/agent/connect") connects.push(request.method()); });
  await page.evaluate(() => navigator.clipboard.writeText("before the press"));
  const check = await holdFirst(page, "/api/agent/connections");
  await action.click();
  await check.arrived;
  await page.keyboard.press("Escape");
  await page.evaluate(() => { location.hash = "#repo=501&branch=feature&file=index.html"; });
  await expect(page.locator("#status")).toContainText("Up to date with feature", { timeout: 30_000 });
  check.release();
  await page.locator(".repository-menu__trigger").click();
  await expect(page.locator(".agent-menu")).toHaveAttribute("data-state", "workspace-changed");
  // fixed-wait: the released check's answer has had time to arrive; a wrong copy would show by now.
  await page.waitForTimeout(1_000);
  // clipboard-ready: the fixed wait above; the clipboard must still hold what was written before the press.
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe("before the press");
  expect(connects).toEqual([]);
});

// Ticket am-12: the open menu lists the agents working now (dot, name, Stop); Stop ends that agent only: its
// outline and dots go, every later call of its is refused (a wait it holds included), while the others keep
// working.
test("Stop ends one of three agents: its row, outline and dots go, the focus stays off every other Stop and Disconnect MCP, its calls and held wait are refused, the others keep working", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  // What the relay hands the tab: a wait is held there once its frame arrives.
  const frames: string[] = [];
  page.on("websocket", socket => {
    if (socket.url().includes("/api/agent/relay?")) socket.on("framereceived", ({ payload }) => frames.push(String(payload)));
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  // Waiting: no picker (am-50) and no agents' list.
  await expect(page.locator(".agent-menu select")).toHaveCount(0);
  const list = page.locator(".agent-menu__agents");
  await expect(list).toBeHidden();
  const subagents = await agent(baseURL, token, "stop-spec");
  const as = (name: string, tool: string, args: Record<string, unknown> = {}) => subagents.client.callTool({ name: tool, arguments: { ...args, agent: name } });
  const refused = async (response: Promise<Awaited<ReturnType<typeof as>>>) => {
    const answer = await response;
    expect(answer.isError, JSON.stringify(answer)).toBe(true);
    expect(JSON.stringify(answer.content)).toContain("stopped you");
  };
  // Each place_media loads its module while it runs (agent-site.ts): held, all three stay at work until it is let go.
  let release!: () => void;
  const released = new Promise<void>(resolve => { release = resolve; });
  let reached!: () => void;
  const loading = new Promise<void>(resolve => { reached = resolve; });
  await page.route(url => url.pathname === "/src/page-builder/media-insert.ts", async route => { reached(); await released; await route.continue(); });
  const place = (name: string, element: string) => as(name, "place_media",
    { path: "index.html", element, file: "images/studio-desk.svg", requestId: `stop-${name.replace(/\W/g, "-")}`, waitSeconds: 0 }).catch(() => undefined);
  const preview = page.frameLocator(".native-preview-frame");
  const chips = preview.locator('[data-native-selection-box="agent-presence-chip"]').locator("visible=true");
  const chipNames = async () => (await chips.allTextContents()).sort();
  const tree = page.getByRole("tree", { name: "Page structure" });
  const rowDots = (node: string) => tree.locator(`[data-node="${node}"] .agent-dots__dot`);
  try {
    expect((await subagents.call("get_site", { agent: "Header writer" })).repository).toBe("native-demo-user/native-demo");
    await page.keyboard.press("Escape");
    const placings = [place("Header writer", "1.0.2")];
    await loading;
    // One after the other, so their order of arrival (and colour) is known.
    const copying = place("Copy editor", "1.1.0");
    placings.push(copying);
    await expect(chips).toHaveCount(2);
    placings.push(place("Caption writer", "1.1.1"));
    await expect.poll(chipNames).toEqual(["Caption writer", "Copy editor", "Header writer"]);
    await expect(rowDots("1.0")).toHaveCount(1);
    await expect(rowDots("1.1")).toHaveCount(2);
    // Copy editor also waits for requests: held in the tab.
    const held = as("Copy editor", "wait_for_requests", { waitSeconds: 20 });
    await expect.poll(() => frames.some(frame => frame.includes('"wait_for_requests"') && frame.includes('"Copy editor"'))).toBe(true);

    // The open menu lists all three in order of arrival, each with its dot in its colour and a Stop; Disconnect MCP stays below.
    await page.locator(".repository-menu__trigger").click();
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    const names = page.locator(".agent-menu__agent .agent-menu__agent-name");
    await expect(names).toHaveText(["Header writer", "Copy editor", "Caption writer"]);
    expect(new Set(await page.locator(".agent-menu__agent .agent-dots__dot").evaluateAll(dots => dots.map(dot => getComputedStyle(dot).backgroundColor))).size).toBe(3);
    await expect(page.locator(".agent-menu select")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("menu-agents.png") });

    // Stop the second by keyboard: its row, outline, chip and dot go at once; the others stay. The focus goes to
    // the agents' list, not to Caption writer's Stop now in its place (a second Enter stops no one else). The menu
    // stays open, with no toast.
    await page.getByRole("button", { name: "Stop Copy editor" }).focus();
    await page.keyboard.press("Enter");
    await expect(names).toHaveText(["Header writer", "Caption writer"]);
    await expect(list).toBeFocused();
    await expect(list).toHaveAccessibleName("Agents working now");
    // Focused by keyboard: the editor's focus ring shows on it.
    expect(await list.evaluate(element => getComputedStyle(element).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Enter");
    await expect(names).toHaveText(["Header writer", "Caption writer"]);
    await expect.poll(chipNames).toEqual(["Caption writer", "Header writer"]);
    await expect(rowDots("1.0")).toHaveCount(1);
    await expect(rowDots("1.1")).toHaveCount(1);
    await expect(page.locator(".editor-toast")).toHaveCount(0);
    await expect(action).toHaveText("Disconnect MCP");

    // Its held wait ends refused, and every later call of its is refused before anything runs: nothing is written.
    await refused(held);
    await refused(as("Copy editor", "set_page_details", { page: "/", title: "Stopped title", requestId: "stop-refused-details" }));
    await refused(as("Copy editor", "place_media", { path: "index.html", element: "1.0.2", file: "images/studio-desk.svg", requestId: "stop-refused-media" }));
    await refused(as("Copy editor", "wait_for_requests", { waitSeconds: 10 }));
    await refused(as("Copy editor", "get_site"));
    expect(JSON.stringify(await subagents.call("read_file", { path: "index.html", agent: "Header writer" }))).not.toContain("Stopped title");

    // A change not yet applied when its agent is stopped is refused: Caption writer's page details wait for the
    // edit tools' module (its first edit loads it), Stop comes meanwhile. The last row left keeps the focus.
    let editsLoaded!: () => void, letEditsLoad!: () => void;
    const editsLoading = new Promise<void>(resolve => { editsLoaded = resolve; });
    const editsHeld = new Promise<void>(resolve => { letEditsLoad = resolve; });
    await page.route(url => url.pathname === "/src/agent-tools-edit.ts", async route => { editsLoaded(); await editsHeld; await route.continue(); });
    const captioning = as("Caption writer", "set_page_details", { page: "/", title: "Caption title", requestId: "stop-caption-details" });
    await editsLoading;
    await page.getByRole("button", { name: "Stop Caption writer" }).click();
    await expect(names).toHaveText(["Header writer"]);
    await expect(list).toBeFocused();
    // Focused after a click: no ring.
    expect(await list.evaluate(element => getComputedStyle(element).outlineStyle)).toBe("none");
    letEditsLoad();
    await refused(captioning);
    expect(JSON.stringify(await subagents.call("read_file", { path: "index.html", agent: "Header writer" }))).not.toContain("Caption title");

    // A change already being applied when its agent was stopped (Copy editor's placement, held while it loads)
    // finishes, drawn nowhere. The others land and keep working; get_site no longer lists the stopped ones.
    release();
    await Promise.all(placings);
    expect(JSON.stringify(await copying)).not.toContain("stopped you");
    await expect.poll(chipNames).toEqual([]);
    expect((await subagents.call("set_page_details", { page: "/", title: "Still working", requestId: "stop-header-again", agent: "Header writer" })).state).toBe("applied");
    expect((await subagents.call("get_site", { agent: "Header writer" })).agents.map((each: { name: string }) => each.name)).toEqual(["Header writer"]);

    // A request pinned now goes to Header writer's wait.
    const next = subagents.call("wait_for_requests", { waitSeconds: 20, agent: "Header writer" });
    await page.keyboard.press("Escape");
    await preview.locator(".hero h1").click();
    await page.getByRole("toolbar", { name: "Edit bar" }).getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("After the stop");
    await page.keyboard.press("Enter");
    expect((await next).requests.map((request: { text: string }) => request.text)).toEqual(["After the stop"]);

    // After a reload the stop holds, and Header writer works on.
    await page.reload();
    await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
    await page.locator(".repository-menu__trigger").click();
    await expect.poll(async () => { await refresh(page); return action.textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    await expect.poll(async () => JSON.stringify((await as("Copy editor", "get_site")).content)).toContain("stopped you");
    expect((await subagents.call("set_page_details", { page: "/", title: "Working after a reload", requestId: "stop-header-reload", agent: "Header writer" })).state).toBe("applied");
    await expect(names).toHaveText(["Header writer"]);
    // Stopping the last one listed leaves the focus on the menu, not on Disconnect MCP: a second Enter ends nothing more.
    await page.getByRole("button", { name: "Stop Header writer" }).focus();
    await page.keyboard.press("Enter");
    await expect(list).toBeHidden();
    await expect(page.locator(".agent-menu")).toBeFocused();
    await expect(page.locator(".agent-menu")).toHaveAccessibleName("MCP connection");
    expect(await page.locator(".agent-menu").evaluate(element => getComputedStyle(element).outlineStyle)).not.toBe("none");
    await page.keyboard.press("Enter");
    await expect(action).toHaveText("Disconnect MCP");
    // A stop lasts until Disconnect MCP: ending the connection forgets its agents' stops.
    const stops = () => page.evaluate(() => JSON.parse(localStorage.getItem("native-site-editor:agents-stopped") ?? "[]").map((who: { name: string }) => who.name));
    expect((await stops()).sort()).toEqual(["Caption writer", "Copy editor", "Header writer"]);
    await action.click();
    await expect(action).toHaveText("Connect to MCP");
    expect(await stops()).toEqual([]);
  } finally {
    release();
    await subagents.client.close().catch(() => undefined);
  }
});

// Ticket am-12: Stop pressed in another tab of this browser reaches the tab receiving the agents' calls (the
// storage event): the agent's held wait ends refused, its chip and dot go there without a reload. Another tab
// lists only agents asking (its presence sees no calls); the asking agent is the one stopped here.
test("a Stop pressed in another tab ends the agent in the receiving tab: its held wait is refused, its chip and dot go", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  const frames: string[] = [];
  page.on("websocket", socket => {
    if (socket.url().includes("/api/agent/relay?")) socket.on("framereceived", ({ payload }) => frames.push(String(payload)));
  });
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await page.locator(".agent-menu__action").click();
  const { token } = await (await made).json() as { token: string };
  await page.keyboard.press("Escape");
  const finder = await agent(baseURL, token, "other-tab-spec");
  const preview = page.frameLocator(".native-preview-frame");
  const chips = preview.locator('[data-native-selection-box="agent-presence-chip"]').locator("visible=true");
  const dots = page.getByRole("tree", { name: "Page structure" }).locator(".agent-dots__dot");
  const other = await context.newPage();
  try {
    // Image finder asks back about a pinned request: its orange chip and its dot show in the receiving tab.
    expect((await finder.call("wait_for_requests", { waitSeconds: 0, agent: "Image finder" })).requests).toEqual([]);
    await preview.locator(".hero h1").click();
    await page.getByRole("toolbar", { name: "Edit bar" }).getByRole("textbox", { name: "Ask agent" }).click();
    await page.keyboard.type("A photo here?");
    await page.keyboard.press("Enter");
    await expect(page.locator(".agent-pin")).toHaveCount(1);
    const [request] = (await finder.call("wait_for_requests", { waitSeconds: 0, agent: "Image finder" })).requests;
    await finder.call("reply_to_request", { request: request.id, status: "question", message: "Wide or square?", agent: "Image finder" });
    await expect(chips).toHaveText(["Image finder"]);
    await expect(dots).toHaveCount(1);
    // Then it waits, held in the receiving tab.
    const held = finder.client.callTool({ name: "wait_for_requests", arguments: { waitSeconds: 20, agent: "Image finder" } });
    await expect.poll(() => frames.some(frame => frame.includes('"wait_for_requests"') && frame.includes('"waitMs":20000'))).toBe(true);

    // The other tab lists it and stops it.
    await open(other, baseURL);
    await other.locator(".repository-menu__trigger").click();
    await expect.poll(async () => { await refresh(other); return other.locator(".agent-menu__label").textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    await expect(other.locator(".agent-menu__agent-name")).toHaveText(["Image finder"]);
    await other.getByRole("button", { name: "Stop Image finder" }).click();
    await expect(other.locator(".agent-menu__agents")).toBeHidden();
    await expect(other.locator(".agent-menu")).toBeFocused();
    await expect(other.locator(".agent-menu")).toHaveAccessibleName("MCP connection");

    // The receiving tab: the held wait ends refused, the chip and dot go, with no reload.
    const answer = await held;
    expect(answer.isError, JSON.stringify(answer)).toBe(true);
    expect(JSON.stringify(answer.content)).toContain("stopped you");
    await expect(chips).toHaveCount(0);
    await expect(dots).toHaveCount(0);
    // Its question still waits on the pin for any other agent.
    await expect(page.locator(".agent-pin")).toHaveCount(1);
  } finally {
    await other.close();
    await finder.client.close().catch(() => undefined);
  }
});

// Ticket am-12: an agent whose change has ended stays listed as working for ten minutes (AT_WORK_MS), then its
// row leaves the open menu by itself; a Stop with the focus keeps it while its agent stays listed.
test("an agent's row leaves the open menu ten minutes after its last change; the focused Stop keeps the focus", async ({ page, context, baseURL }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.clock.install();
  await open(page, baseURL);
  await page.locator(".repository-menu__trigger").click();
  const action = page.locator(".agent-menu__action");
  const made = page.waitForResponse(response => new URL(response.url()).pathname === "/api/agent/connect" && response.request().method() === "POST");
  await action.click();
  const { token } = await (await made).json() as { token: string };
  const stylist = await agent(baseURL, token, "expiry-spec");
  try {
    expect((await stylist.call("set_page_details", { page: "/", title: "Styled", requestId: "expiry-details", agent: "Stylist" })).state).toBe("applied");
    await expect.poll(async () => { await refresh(page); return page.locator(".agent-menu__label").textContent(); }, { timeout: 15_000 }).toBe("Disconnect MCP");
    const names = page.locator(".agent-menu__agent-name");
    await expect(names).toHaveText(["Stylist"]);
    // Five minutes on, Painter changes the page too; its Stop has the focus.
    await page.clock.fastForward(5 * 60_000);
    expect((await stylist.call("set_page_details", { page: "/", title: "Painted", requestId: "expiry-painter", agent: "Painter" })).state).toBe("applied");
    await expect(names).toHaveText(["Stylist", "Painter"]);
    await page.getByRole("button", { name: "Stop Painter" }).focus();
    await page.clock.fastForward(4 * 60_000);
    await expect(names).toHaveText(["Stylist", "Painter"]);
    // Stylist's ten minutes end: its row leaves by itself, and Painter's Stop keeps the focus.
    await page.clock.fastForward(60_000 + 1_000);
    await expect(names).toHaveText(["Painter"]);
    await expect(page.getByRole("button", { name: "Stop Painter" })).toBeFocused();
    await page.clock.fastForward(5 * 60_000);
    await expect(page.locator(".agent-menu__agents")).toBeHidden();
    await expect(action).toHaveText("Disconnect MCP");
  } finally { await stylist.client.close().catch(() => undefined); }
});

// TOOLS-587: the owner's tab with agents off (its session is marked for machine grants) turns its link on by itself
// for a site with a machine grant, unless a pause another tab recorded for the site still holds
// (src/components/agent-menu.ts resume()).
test("a tab with agents off links up for a machine grant by itself, but not while a recorded pause holds", async ({ page, context, baseURL }) => {
  let sockets = 0;
  await context.routeWebSocket("**/api/agent/relay?*", () => { sockets++; });
  await page.route("**/api/session", async route => {
    const response = await route.fetch();
    await route.fulfill({ response, json: { ...await response.json(), machineGrantOwner: true } });
  });
  await page.route("**/api/agent/connections", route => route.fulfill({ json: {
    grants: [{ id: "f".repeat(64), repo: "native-demo-user/native-demo", repoId: 501, branch: "main", generation: 1, via: "machine", createdAt: Date.now() }],
    controls: { watch: true },
  } }));
  await page.addInitScript(key => {
    if (sessionStorage.getItem("seeded")) return;
    sessionStorage.setItem("seeded", "1");
    localStorage.setItem(key, JSON.stringify({ attempts: [], retryAt: Date.now() + 60 * 60_000 }));
  }, recoveryKey);
  // Counts the connections reads each load begins, from its first script on (as `countReads` does once loaded).
  await page.addInitScript(() => {
    window.connectionReads = 0;
    const fetch = window.fetch.bind(window);
    window.fetch = (input, init) => {
      if (new URL(String(input instanceof Request ? input.url : input), location.href).pathname === "/api/agent/connections") window.connectionReads = (window.connectionReads ?? 0) + 1;
      return fetch(input, init);
    };
  });
  await open(page, baseURL);
  // The menu mounts after the page shows, and runs its pause check as it mounts: only then do the zeros mean anything.
  await expect(page.locator("#agent-menu .agent-menu")).toBeAttached({ timeout: 15_000 });
  expect(await readsBegun(page), "no connections read while the pause holds").toBe(0);
  expect(sockets).toBe(0);
  await page.evaluate(key => localStorage.removeItem(key), recoveryKey);
  // A new load (going to the same address only moves within the page).
  await page.reload();
  await expect(page.locator("#status")).toContainText("Up to date with main", { timeout: 30_000 });
  await expect.poll(() => readsBegun(page), { timeout: 15_000, message: "the pause gone: the tab reads its connections" }).toBeGreaterThan(0);
  await expect.poll(() => sockets, { timeout: 15_000, message: "and opens its link for the machine grant" }).toBeGreaterThan(0);
});
