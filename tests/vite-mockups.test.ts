import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { build, loadConfigFromFile } from "vite";
import { BOARD_MOCKUPS, buildTickets, isReleased, MOCKUPS_HEADERS, mockupBoard, mockupFiles, mockupPicturePath, mockups, mockupsHeaders, mockupShipping, mockupsRedirect, mockupTitle, referencedFiles, ticketsOnMain } from "../vite-mockups.ts";

const repoRoot = new URL("..", import.meta.url).pathname;
const scratch = mkdtempSync(join(tmpdir(), "ase-mockups-"));
const wranglerHome = join(scratch, "wrangler");
const wranglerEnv: Record<string, string> = {
  XDG_CONFIG_HOME: join(wranglerHome, "config"),
  WRANGLER_LOG_PATH: join(wranglerHome, "logs"),
  WRANGLER_WRITE_LOGS: "false",
  WRANGLER_REGISTRY_PATH: join(wranglerHome, "registry"),
  WRANGLER_CACHE_DIR: join(wranglerHome, "cache"),
  WRANGLER_SEND_METRICS: "false",
  WRANGLER_SEND_ERROR_REPORTS: "false",
  WRANGLER_NO_SKILLS_UPDATE_PROMPTS: "true",
};
let wranglerModule: Promise<typeof import("wrangler")> | undefined;
let savedWranglerEnv: Record<string, string | undefined> | undefined;

function applyEnv(overrides: Record<string, string | undefined>) {
  const saved: Record<string, string | undefined> = {};
  for (const [name, value] of Object.entries(overrides)) {
    saved[name] = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  return saved;
}

function restoreEnv(saved: Record<string, string | undefined>) {
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
}

/** Loads Wrangler only after pointing its config, log, registry and cache paths into `scratch` and turning telemetry off. */
function loadWrangler() {
  if (!wranglerModule) {
    // Wrangler caches WRANGLER_LOG_PATH when its log module initializes on first import.
    savedWranglerEnv = applyEnv(wranglerEnv);
    wranglerModule = import("wrangler");
  }
  return wranglerModule;
}

function errorDetail(value: unknown): string {
  if (value instanceof Error) {
    const inner = value.cause === undefined ? "" : errorDetail(value.cause);
    return inner ? `${value.message}: ${inner}` : value.message;
  }
  if (value && typeof value === "object" && "message" in value && typeof value.message === "string") return value.message;
  return value === undefined ? "" : String(value);
}

function workerError(event: unknown): Error {
  if (event instanceof Error) return new Error(`Wrangler worker failed: ${errorDetail(event)}`, { cause: event });
  if (event && typeof event === "object") {
    const source = "source" in event && typeof event.source === "string" ? event.source : "Wrangler";
    const reason = "reason" in event && typeof event.reason === "string" ? event.reason : "worker startup failed";
    const cause = "cause" in event ? event.cause : undefined;
    const detail = errorDetail(cause);
    return new Error(detail ? `${source}: ${reason}: ${detail}` : `${source}: ${reason}`, cause === undefined ? undefined : { cause });
  }
  return new Error(`Wrangler worker failed: ${String(event)}`);
}

/** Starts a local Cloudflare worker from `config`, failing fast on controller errors or timeout instead of hanging. */
async function startLocalWorker(config: string, { env, timeoutMs = 15_000 }: { env?: Record<string, string | undefined>; timeoutMs?: number } = {}) {
  const { unstable_DevEnv } = await loadWrangler();
  // Keep HOME overridden only while starting Wrangler so a legacy ~/.wrangler directory cannot bypass XDG_CONFIG_HOME
  // without disturbing Playwright's browser cache lookup (wranglerEnv stays active until after() for the test file).
  const saved = applyEnv({ HOME: wranglerHome, ...env });
  let devEnv: InstanceType<typeof unstable_DevEnv>;
  try {
    devEnv = new unstable_DevEnv();
  } catch (error) {
    restoreEnv(saved);
    throw error;
  }
  let timer: ReturnType<typeof setTimeout> | undefined;
  let onError: ((event: unknown) => void) | undefined;
  let onBuildFailed: ((event: unknown) => void) | undefined;
  let onReloadComplete: (() => void) | undefined;
  let startPromise: ReturnType<typeof devEnv.startWorker> | undefined;
  try {
    const worker = await new Promise<Awaited<ReturnType<typeof devEnv.startWorker>>>((resolve, reject) => {
      let settled = false;
      let started: Awaited<ReturnType<typeof devEnv.startWorker>> | undefined;
      let proxyReady = false;
      let reloaded = false;
      const finish = (error?: Error) => {
        if (settled) return;
        settled = true;
        if (timer !== undefined) clearTimeout(timer);
        if (onError) devEnv.off("error", onError);
        if (onBuildFailed) devEnv.off("buildFailed", onBuildFailed);
        if (onReloadComplete) devEnv.off("reloadComplete", onReloadComplete);
        if (error) reject(error);
        else resolve(started!);
      };
      onError = event => finish(workerError(event));
      onBuildFailed = event => finish(workerError(event));
      onReloadComplete = () => {
        reloaded = true;
        if (proxyReady && started) finish();
      };
      devEnv.on("error", onError);
      devEnv.on("buildFailed", onBuildFailed);
      devEnv.once("reloadComplete", onReloadComplete);
      timer = setTimeout(() => finish(new Error(`Wrangler worker did not become ready within ${timeoutMs}ms`)), timeoutMs);
      startPromise = devEnv.startWorker({
        config,
        dev: { server: { port: 0 }, inspector: false, watch: false, logLevel: "none", persist: false },
      });
      // Both rejections go to finish() through the second arguments below, and finish() never throws.
      void startPromise.then(
        candidate => {
          started = candidate;
          return candidate.ready.then(
            () => {
              proxyReady = true;
              if (reloaded) finish();
            },
            cause => finish(workerError(cause)),
          );
        },
        cause => finish(workerError(cause)),
      );
    });
    return worker;
  } catch (error) {
    // Use devEnv.teardown() directly: worker.dispose() waits on proxy.ready, which never settles after a reload error.
    // Give teardown and startWorker (config.set) up to 5s together before HOME/XDG_CONFIG_HOME are restored, so a slow
    // start resolves Wrangler's config folder from the scratch values; never wait on either without a limit. A start
    // stuck past the limit can still read the real values once they are back: the limit narrows that window, not closes it.
    // The final teardown stops anything a start that finished during the first one set up.
    const cleanup = devEnv.teardown().catch(() => undefined)
      .then(() => startPromise?.catch(() => undefined))
      .then(() => devEnv.teardown().catch(() => undefined));
    let limit: ReturnType<typeof setTimeout> | undefined;
    const settled = await Promise.race([
      cleanup.then(() => true),
      new Promise<false>(resolve => { limit = setTimeout(() => resolve(false), 5_000); }),
    ]);
    clearTimeout(limit);
    // Past the limit, cleanup keeps running on its own (it cannot reject) and still ends with the final teardown.
    if (!settled && error instanceof Error) error.message += " (Wrangler teardown or startWorker still pending)";
    throw error;
  } finally {
    restoreEnv(saved);
  }
}

after(() => {
  if (savedWranglerEnv) restoreEnv(savedWranglerEnv);
  rmSync(scratch, { recursive: true, force: true });
});

/** A repo with two maps of mock-ups (one using an image beside it, another image named only in notes) and one map without any. */
function repo() {
  const root = mkdtempSync(join(scratch, "repo-"));
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write("docs/wayfinder/site-structure/prototypes/08-site-map.html", "<title>PROTOTYPE (throwaway) · 08 Site map</title>");
  write("docs/wayfinder/agents/prototypes/14-share.html", '<title>PROTOTYPE (throwaway) · 14 Share & <edit></title><img src="12-reference.png" alt=""><img src="11-shared.png" alt="">');
  write("docs/wayfinder/agents/prototypes/12-reference.png", "png");
  write("docs/wayfinder/agents/prototypes/13-unused-screenshot.png", "unused");
  write("docs/wayfinder/site-structure/prototypes/11-shared.png", "another map's");
  write("docs/wayfinder/agents/prototypes/05-untitled.html", "<p>no title</p>");
  write("docs/wayfinder/agents/prototypes/.DS_Store", "");
  write("docs/wayfinder/agents/prototypes/notes.md", "# not published\n\n![](13-unused-screenshot.png) <img src=\"13-unused-screenshot.png\">");
  write("docs/wayfinder/agents/map.md", "# map\n\n![reference](prototypes/13-unused-screenshot.png)");
  write("docs/wayfinder/kit/map.md", "# map");
  return root;
}

test("every HTML mock-up in each map's prototypes folder is found with the images they use, maps and files in name order", () => {
  const root = repo();
  assert.deepEqual(mockupFiles(root).map(({ map, file }) => `${map}/${file}`),
    ["agents/05-untitled.html", "agents/12-reference.png", "agents/14-share.html", "site-structure/08-site-map.html"]);
});

test("an image counts as used when a mock-up in its folder points at it by file name", () => {
  const html = `<img src="a.png"><img src='./b%20b.png?v=2#x'><img src=c.png>
<picture><source srcset="d.webp 1x, ./e.webp 2x"></picture><link rel="icon" href="f.svg">
<div style="background: url('g.jpg')"></div><style>i { background: url(h.gif) }</style>
<script>image.src = "i.avif";</script><img src="images/j.png"><img src="../other/k.png"><a href="#l">
<IMG SRC="m.png"><img data-src="n.png"><div style='background: url(" o o.png ")'></div>
<img src="p&amp;q.png"><img src="r&#38;s.png"><img src="t&#x26;u.png"><img src="v&bogus;w.png">
<!-- <img src="x-commented-out.png"> --><video poster="y.png"></video><script>img.src = \`z.png\`; const open = "<!--";</script>
<link rel="preload" as="image" imagesrcset="aa.webp 1x, ab.webp 2x"><img src="ac.png"><!-- closes the script's "<!--" only if it is read as a comment -->
<div style='background: image-set("ad.png" 1x)'></div>`;
  assert.deepEqual([...referencedFiles(html)].sort(), ["a.png", "aa.webp", "ab.webp", "ac.png", "b b.png", "c.png", "d.webp", "e.webp", "f.svg", "g.jpg",
    "h.gif", "i.avif", "m.png", "n.png", "o o.png", "p&q.png", "r&s.png", "t&u.png", "v&bogus;w.png", "y.png", "z.png"]);
});

test("a build copies only the images a mock-up in the same map uses; notes naming an image don't count", async () => {
  const root = repo();
  writeFileSync(join(root, "index.html"), "<!doctype html><title>editor</title>");
  // File names match by exact case, like Cloudflare's asset paths: `Photo.PNG` would 404 there anyway.
  writeFileSync(join(root, "docs/wayfinder/agents/prototypes/15-case.html"), '<img src="Photo.PNG" alt="">');
  writeFileSync(join(root, "docs/wayfinder/agents/prototypes/photo.png"), "png");
  const outDir = join(root, "dist");
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockups(root)], build: { outDir } });
  const images = readdirSync(join(outDir, "mockups"), { recursive: true }).map(String).filter(file => file.endsWith(".png")).sort();
  assert.deepEqual(images, ["agents/12-reference.png"]);
});

test("a mock-up's title drops the prototype prefix and falls back to the file name", () => {
  assert.equal(mockupTitle("<title>PROTOTYPE (throwaway) · 08 Site map</title>", "a.html"), "08 Site map");
  assert.equal(mockupTitle("<title>  </title>", "a.html"), "a.html");
});

/** Runs git in `dir` without the user's identity, signing or hooks. */
const gitIn = (dir: string, ...args: string[]) =>
  execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", "-c", "core.hooksPath=/dev/null", ...args], { stdio: "ignore" });

/** A git repo with one mock-up per label and build tickets linking to them; `main` holds tickets 01 and 06
 * closed, `dev` then closes 02 and claims 04. */
function shippingRepo() {
  const root = mkdtempSync(join(scratch, "shipping-"));
  const git = (...args: string[]) => gitIn(root, ...args);
  const write = (path: string, text: string) => {
    mkdirSync(join(root, path, ".."), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  const ticket = (map: string, file: string, status: string, assignee: string, body: string) =>
    write(`docs/wayfinder/${map}/build/tickets/${file}`, `---\ntitle: "${file}"\nstatus: ${status}\nassignee: ${assignee}\n---\n\n${body}\n`);
  for (const page of ["live", "preview", "live-and-open", "live-and-preview", "claimed", "planned", "idea", "shared"]) write(`docs/wayfinder/agents/prototypes/${page}.html`, `<title>${page}</title>`);
  git("init", "--quiet", "--initial-branch=dev");
  ticket("agents", "01-live.md", "closed", "", "[mock-up](../../prototypes/live.html), ../../prototypes/live-and-open.html, ../../prototypes/live-and-preview.html");
  ticket("agents", "02-preview.md", "open", "", "Mock-ups: [preview](../../prototypes/preview.html) and [the pair](../../prototypes/live-and-preview.html).");
  ticket("agents", "03-open.md", "open", "", "Builds `prototypes/live-and-open.html`; `prototypes/<file>.html` and prototypes/missing.html name none.");
  ticket("agents", "04-claimed.md", "open", "", "[x](../../prototypes/claimed.html)");
  ticket("agents", "05-planned.md", "ready-for-agent", "", "[x](../../prototypes/planned.html)");
  // Another map's ticket, linking across maps: listed with its map's name.
  ticket("styling", "06-shared.md", "closed", "", "From [shared](../../../agents/prototypes/shared.html) and docs/wayfinder/agents/prototypes/shared.html.");
  ticket("agents", "07-shared.md", "open", "", "[x](../../prototypes/shared.html)");
  git("add", "-A");
  git("commit", "--quiet", "-m", "tickets");
  git("branch", "main");
  ticket("agents", "02-preview.md", "closed", "", "Mock-ups: [preview](../../prototypes/preview.html) and [the pair](../../prototypes/live-and-preview.html).");
  ticket("agents", "04-claimed.md", "open", "am-04", "[x](../../prototypes/claimed.html)");
  git("commit", "--quiet", "-am", "close 02, claim 04");
  return { root, git, ticket };
}

/** Each mock-up's label in `root`, with the names of the tickets it came from: `{ "live.html": "live 01" }`. */
function labelsIn(root: string) {
  const files = mockupFiles(root);
  const tickets = buildTickets(root, files);
  return Object.fromEntries([...mockupShipping(files, tickets, ticketsOnMain(root, tickets))]
    .map(([key, { label, tickets }]) => [key.slice("agents/".length), `${label} ${tickets.map(ticket => ticket.name).join(",")}`.trim()]));
}

test("each mock-up's label comes from the build tickets linking to it and whether main has them closed", () => {
  const { root } = shippingRepo();
  const tickets = buildTickets(root, mockupFiles(root));
  assert.deepEqual(tickets.map(({ map, name, closed, claimed, mockups }) => ({ map, name, closed, claimed, mockups })), [
    { map: "agents", name: "01", closed: true, claimed: false, mockups: ["agents/live.html", "agents/live-and-open.html", "agents/live-and-preview.html"] },
    { map: "agents", name: "02", closed: true, claimed: false, mockups: ["agents/preview.html", "agents/live-and-preview.html"] },
    { map: "agents", name: "03", closed: false, claimed: false, mockups: ["agents/live-and-open.html"] },
    { map: "agents", name: "04", closed: false, claimed: true, mockups: ["agents/claimed.html"] },
    { map: "agents", name: "05", closed: false, claimed: false, mockups: ["agents/planned.html"] },
    { map: "agents", name: "07", closed: false, claimed: false, mockups: ["agents/shared.html"] },
    { map: "styling", name: "06", closed: true, claimed: false, mockups: ["agents/shared.html"] },
  ]);
  assert.deepEqual([...ticketsOnMain(root, tickets)!].sort(), ["docs/wayfinder/agents/build/tickets/01-live.md", "docs/wayfinder/styling/build/tickets/06-shared.md"]);
  assert.deepEqual(labelsIn(root), {
    "claimed.html": "building 04",
    "idea.html": "idea",
    "live.html": "live 01",
    "live-and-open.html": "building 01,03",
    "live-and-preview.html": "preview 01,02",
    "planned.html": "planned 05",
    "preview.html": "preview 02",
    "shared.html": "building 07,06",
  });
  // Without git or main, closed work reads On preview.
  assert.equal(ticketsOnMain(join(scratch, "not-a-repo"), tickets), undefined);
  assert.equal(mockupShipping(mockupFiles(root), tickets).get("agents/live.html")?.label, "preview");
});

test("a ticket counts as on main by main's own copy; a lagging local main loses to origin/main", () => {
  const { root, git, ticket } = shippingRepo();
  // Reopened on dev, closed again: main's copy is closed, so its mock-up stays Live.
  const body = "[mock-up](../../prototypes/live.html), ../../prototypes/live-and-open.html, ../../prototypes/live-and-preview.html";
  ticket("agents", "01-live.md", "open", "", body);
  git("commit", "--quiet", "-am", "reopen 01");
  ticket("agents", "01-live.md", "closed", "", body);
  git("commit", "--quiet", "-am", "close 01 again");
  const labels = labelsIn(root);
  assert.equal(labels["live.html"], "live 01");
  // Reached through a symlink, the repo reads the same.
  const link = join(scratch, `link-${Date.now()}`);
  symlinkSync(root, link);
  assert.deepEqual(labelsIn(link), labels);

  // A clone whose local main stays where it was while origin/main takes in dev's closes.
  const clone = join(scratch, `clone-${Date.now()}`);
  gitIn(scratch, "clone", "--quiet", root, clone);
  gitIn(clone, "branch", "main", "origin/main");
  git("branch", "--force", "main", "dev");
  gitIn(clone, "fetch", "--quiet", "origin");
  assert.deepEqual(labelsIn(clone), { ...labels, "preview.html": "live 02", "live-and-preview.html": "live 01,02" });
});

test("a shallow clone with main reads it; a repo without any main reads closed work as On preview", () => {
  const { root, git } = shippingRepo();
  const clone = join(scratch, `shallow-${Date.now()}`);
  gitIn(scratch, "clone", "--quiet", "--depth=1", "--no-single-branch", `file://${root}`, clone);
  assert.equal(labelsIn(clone)["live.html"], "live 01");
  git("branch", "--delete", "--force", "main");
  assert.equal(ticketsOnMain(root, buildTickets(root, mockupFiles(root))), undefined);
  assert.equal(labelsIn(root)["live.html"], "preview 01");
});

test("a status: closed line quoted in a ticket's body doesn't close it", () => {
  const { root, git } = shippingRepo();
  const path = join(root, "docs/wayfinder/agents/build/tickets/04-claimed.md");
  writeFileSync(path, readFileSync(path, "utf8") + "\n```\nstatus: closed\n```\n");
  git("commit", "--quiet", "-am", "quote a front matter in 04");
  git("branch", "--force", "main", "dev");
  assert.equal(labelsIn(root)["claimed.html"], "building 04");
});

test("a ticket renamed on dev reads as not on main until the rename is released", () => {
  const { root, git } = shippingRepo();
  git("mv", "docs/wayfinder/agents/build/tickets/01-live.md", "docs/wayfinder/agents/build/tickets/11-live.md");
  git("commit", "--quiet", "-m", "rename 01");
  assert.equal(labelsIn(root)["live.html"], "preview 11");
  git("branch", "--force", "main", "dev");
  assert.equal(labelsIn(root)["live.html"], "live 11");
});

test("a build with the plugin writes the mock-ups, the board's card data and a redirect to the board at /mockups/ and at the old list's address", async () => {
  const root = repo();
  writeFileSync(join(root, "index.html"), "<!doctype html><title>editor</title>");
  const outDir = join(root, "dist");
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockups(root)], build: { outDir } });
  const built = readdirSync(join(outDir, "mockups"), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile()).map(entry => join(entry.parentPath, entry.name).slice(outDir.length + 1)).sort();
  assert.deepEqual(built,
    ["mockups/agents/05-untitled.html", "mockups/agents/12-reference.png", "mockups/agents/14-share.html", "mockups/board.json", "mockups/index.html", "mockups/list/index.html", "mockups/site-structure/08-site-map.html"]);
  assert.equal(readFileSync(join(outDir, "mockups/agents/12-reference.png"), "utf8"), "png");
  assert.equal(readFileSync(join(outDir, "mockups/index.html"), "utf8"), mockupsRedirect());
  // The plain list is gone; its old address lands on the board too, by an address from the site's root.
  assert.equal(readFileSync(join(outDir, "mockups/list/index.html"), "utf8"), mockupsRedirect());
  assert.match(mockupsRedirect(), new RegExp(`<meta http-equiv="refresh" content="0; url=${BOARD_MOCKUPS}">`));
  assert.match(mockupsRedirect(), new RegExp(`<a href="${BOARD_MOCKUPS}">Mock-ups</a>`));
  assert.deepEqual(JSON.parse(readFileSync(join(outDir, "mockups/board.json"), "utf8")), {
    maps: [
      { map: "agents", mockups: [
        { file: "05-untitled.html", title: "05-untitled.html", label: "idea", labelName: "Idea only", tickets: "", href: "/mockups/agents/05-untitled.html" },
        { file: "14-share.html", title: "14 Share & <edit>", label: "idea", labelName: "Idea only", tickets: "", href: "/mockups/agents/14-share.html" },
      ] },
      { map: "site-structure", mockups: [
        { file: "08-site-map.html", title: "08 Site map", label: "idea", labelName: "Idea only", tickets: "", href: "/mockups/site-structure/08-site-map.html" },
      ] },
    ],
  });
});

test("a board card has the page's label, tickets and title, its picture only for a released mock-up that has one, and addresses from the site's root", () => {
  const { root } = shippingRepo();
  const files = mockupFiles(root);
  const tickets = buildTickets(root, files);
  const shipping = mockupShipping(files, tickets, ticketsOnMain(root, tickets));
  const board = mockupBoard(files, { shipping, pictures: new Set(["agents/live.html", "agents/preview.html"]) });
  assert.deepEqual(board.maps.map(({ map }) => map), ["agents"]);
  const card = (file: string) => board.maps[0].mockups.find(item => item.file === `${file}.html`)!;
  assert.deepEqual(card("live"), { file: "live.html", title: "live", label: "live", labelName: "Live", tickets: "ticket 01", href: "/mockups/agents/live.html", picture: "/mockups/agents/agreed/live.webp" });
  assert.deepEqual(card("live-and-preview"), { file: "live-and-preview.html", title: "live-and-preview", label: "preview", labelName: "On preview", tickets: "tickets 01, 02", href: "/mockups/agents/live-and-preview.html" });
  assert.deepEqual([card("shared").labelName, card("shared").tickets], ["Being built", "tickets 07, styling 06"]);
  assert.deepEqual([card("planned").labelName, card("planned").tickets], ["Planned", "ticket 05"]);
  assert.deepEqual([card("idea").labelName, card("idea").tickets], ["Idea only", ""]);
  // A picture beside an unreleased mock-up is not shown; the other maps and file names needing escapes are kept as written.
  const odd = mockupBoard([{ map: "my map", file: "a #1?.html", path: "x" }, { map: "my map", file: "b.png", path: "y" }],
    { read: () => "<title>PROTOTYPE (throwaway) · A &amp; B</title>", shipping: new Map([["my map/a #1?.html", { label: "preview", tickets: [] }]]), pictures: new Set(["my map/a #1?.html"]) });
  assert.deepEqual(odd, { maps: [{ map: "my map", mockups: [{ file: "a #1?.html", title: "A & B", label: "preview", labelName: "On preview", tickets: "", href: "/mockups/my%20map/a%20%231%3F.html", picture: "/mockups/my%20map/agreed/a%20%231%3F.webp" }] }] });
  assert.equal(mockupBoard([]).maps.length, 0);
});

test("served by Cloudflare's asset handler, mock-ups get one sandboxed policy and the editor keeps its own", async () => {
  const root = repo();
  writeFileSync(join(root, "index.html"), "<!doctype html><title>editor</title>");
  const editorHeaders = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  mkdirSync(join(root, "public"));
  writeFileSync(join(root, "public/_headers"), editorHeaders);
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockups(root)], build: { outDir: join(root, "dist") } });
  assert.equal(readFileSync(join(root, "dist/_headers"), "utf8"), editorHeaders + MOCKUPS_HEADERS);
  writeFileSync(join(root, "wrangler.jsonc"), JSON.stringify({ name: "mockups-test", compatibility_date: "2026-09-17", send_metrics: false, assets: { directory: "./dist" } }));
  const worker = await startLocalWorker(join(root, "wrangler.jsonc"));
  try {
    const headers = async (path: string) => {
      const response = await worker.fetch(`http://localhost${path}`);
      assert.equal(response.status, 200, path);
      return response.headers;
    };
    const csp = async (path: string) => (await headers(path)).get("Content-Security-Policy")!;
    const editor = await csp("/");
    assert.equal((await headers("/")).get("X-Robots-Tag"), null);
    assert.match(editor, /script-src 'self' 'wasm-unsafe-eval';/);
    assert.doesNotMatch(editor, /sandbox|script-src[^;]*unsafe-inline/);
    const mockup = await csp("/mockups/agents/14-share.html");
    assert.equal(mockup.match(/default-src/g)?.length, 1, "one policy, not the editor's merged in");
    assert.doesNotMatch(mockup, /wasm-unsafe-eval/);
    assert.match(mockup, /script-src 'self' 'unsafe-inline' https:\/\/esm\.sh;/);
    assert.match(mockup, /; sandbox allow-scripts allow-forms allow-popups$/);
    assert.doesNotMatch(mockup, /allow-same-origin/);
    const index = await headers("/mockups/");
    assert.equal(index.get("Content-Security-Policy"), mockup);
    assert.equal(index.get("X-Robots-Tag"), "noindex");
  } finally {
    await worker.dispose();
  }
});

test("vite.config.ts enables mock-ups only with MOCKUPS=1 and extra pages only in the initial build", async () => {
  const pluginNames = async (value: string | undefined, name = "MOCKUPS") => {
    const saved = process.env[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
    try {
      const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, join(repoRoot, "vite.config.ts"), repoRoot, "silent", undefined, "runner");
      return (loaded!.config.plugins ?? []).flat(Infinity).flatMap(plugin => plugin && "name" in plugin ? [plugin.name] : []);
    } finally {
      if (saved === undefined) delete process.env[name];
      else process.env[name] = saved;
    }
  };
  assert.ok(!(await pluginNames(undefined)).includes("ase-mockups"));
  assert.ok(!(await pluginNames("0")).includes("ase-mockups"));
  assert.ok((await pluginNames("1")).includes("ase-mockups"));
  // Extra pages append to the initial build; their own builds must never start that loop again.
  assert.ok((await pluginNames(undefined, "CATALOGUE")).includes("ase-separate-pages-build"));
  assert.ok((await pluginNames("1", "CATALOGUE")).includes("ase-separate-pages-build"));
  assert.ok(!(await pluginNames("1", "GUEST_ONLY")).includes("ase-separate-pages-build"));
  assert.ok(!(await pluginNames("1", "CATALOGUE_ONLY")).includes("ase-separate-pages-build"));
});

test("only the preview Worker builds with the mock-ups and the catalogue board", () => {
  const commands = Object.fromEntries(["wrangler.jsonc", "wrangler.preview.jsonc", "wrangler.techies.jsonc"].map(file => {
    const config = readFileSync(join(repoRoot, file), "utf8");
    return [file, /"build"\s*:\s*\{\s*"command"\s*:\s*"([^"]+)"/.exec(config)?.[1]];
  }));
  // CATALOGUE=1 adds catalogue.html as a build of its own (vite.config.ts, atomic catalogue ticket 05).
  assert.deepEqual(commands, { "wrangler.jsonc": "npm run build:ui", "wrangler.preview.jsonc": "npm run build:preview", "wrangler.techies.jsonc": "npm run build:ui" });
  const scripts = (JSON.parse(readFileSync(join(repoRoot, "package.json"), "utf8")) as { scripts: Record<string, string> }).scripts;
  // /mockups/ opens the board, so the preview build always builds it.
  assert.match(scripts["build:preview"], /^CATALOGUE=1 MOCKUPS=1 vite build\b/);
  assert.doesNotMatch(scripts["build:ui"], /MOCKUPS/);
  // Its GitHub deploy fetches main, so the index can label work Live.
  assert.match(readFileSync(join(repoRoot, ".github/workflows/deploy-preview.yml"), "utf8"), /^\s+- run: git fetch --no-tags --depth=1 origin main:refs\/remotes\/origin\/main$/m);
});

test("a rebuild adds the header rule once", async () => {
  const root = repo();
  writeFileSync(join(root, "index.html"), "<!doctype html><title>editor</title>");
  const outDir = join(root, "dist");
  const plugin = mockups(root);
  await build({ root, configFile: false, logLevel: "silent", plugins: [plugin], build: { outDir } });
  await build({ root, configFile: false, logLevel: "silent", plugins: [plugin], build: { outDir, emptyOutDir: false } });
  assert.equal(readFileSync(join(outDir, "_headers"), "utf8"), MOCKUPS_HEADERS);
});

/** Builds `root` with the mock-ups from `mockupsRoot` and the editor's real `_headers`, served by Cloudflare's asset handler. */
async function serveBuild(root: string, mockupsRoot: string) {
  writeFileSync(join(root, "index.html"), "<!doctype html><title>editor</title>");
  mkdirSync(join(root, "public"));
  writeFileSync(join(root, "public/_headers"), readFileSync(join(repoRoot, "public/_headers"), "utf8"));
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockups(mockupsRoot)], build: { outDir: join(root, "dist") } });
  // The board's page is the catalogue build's (vite.config.ts); a stand-in is enough to see where /mockups/ leads.
  writeFileSync(join(root, "dist/catalogue.html"), "<!doctype html><title>Board stand-in</title>");
  writeFileSync(join(root, "wrangler.jsonc"), JSON.stringify({ name: "mockups-browser-test", compatibility_date: "2026-09-17", send_metrics: false, assets: { directory: "./dist" } }));
  return startLocalWorker(join(root, "wrangler.jsonc"));
}

test("local Cloudflare worker tests keep Wrangler state in scratch and fail fast on reload, build or timeout errors", async () => {
  const root = mkdtempSync(join(scratch, "wrangler-guard-"));
  mkdirSync(join(root, "dist"));
  writeFileSync(join(root, "dist/index.html"), "<!doctype html><title>ok</title>");
  const config = join(root, "wrangler.jsonc");
  writeFileSync(config, JSON.stringify({ name: "mockups-guard-test", compatibility_date: "2026-09-17", send_metrics: false, assets: { directory: "./dist" } }));

  const freshConfigHome = join(root, "wrangler-config");
  const metricsPath = join(freshConfigHome, ".wrangler/metrics.json");
  assert.equal(existsSync(metricsPath), false);
  const worker = await startLocalWorker(config, { env: { XDG_CONFIG_HOME: freshConfigHome } });
  try {
    assert.equal((await worker.fetch("http://localhost/")).status, 200);
  } finally {
    await worker.dispose();
  }
  assert.equal(existsSync(metricsPath), true);
  assert.equal(existsSync(join(wranglerHome, "logs")), false);

  // Pointing XDG_CONFIG_HOME at a regular file triggers the same LocalRuntimeController reload error as a read-only ~/.config.
  const blocker = join(root, "unwritable-config");
  writeFileSync(blocker, "");
  const envBefore = { HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME };
  await assert.rejects(
    startLocalWorker(config, { env: { XDG_CONFIG_HOME: blocker }, timeoutMs: 5_000 }),
    /LocalRuntimeController: Error reloading local server:/,
  );
  // A failed start puts back the environment it changed.
  assert.deepEqual({ HOME: process.env.HOME, XDG_CONFIG_HOME: process.env.XDG_CONFIG_HOME }, envBefore);

  // A syntax error in the worker entrypoint rejects quickly with the build error instead of waiting for timeout.
  writeFileSync(join(root, "broken.js"), "export default {");
  const brokenConfig = join(root, "broken-wrangler.jsonc");
  writeFileSync(brokenConfig, JSON.stringify({ name: "mockups-broken-test", compatibility_date: "2026-09-17", send_metrics: false, main: "./broken.js" }));
  await assert.rejects(
    startLocalWorker(brokenConfig, { timeoutMs: 5_000 }),
    error => error instanceof Error && !/did not become ready/.test(error.message) && /Build failed/i.test(error.message),
  );

  // A timed-out start tears down cleanly so a following worker starts and answers normally.
  await assert.rejects(
    startLocalWorker(config, { timeoutMs: 1 }),
    /Wrangler worker did not become ready within 1ms/,
  );
  const afterTimeout = await startLocalWorker(config);
  try {
    assert.equal((await afterTimeout.fetch("http://localhost/")).status, 200);
  } finally {
    await afterTimeout.dispose();
  }
});

/** A 1×1 transparent PNG. */
const onePixelPng = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

/** esm.sh stand-ins, so the browser check needs no network: like the real Yjs build, the first module
 * imports a second esm.sh path (lib0), and the CSP decides before the route answers. */
const esmStub: Record<string, string> = {
  "/yjs@13": 'export * from "/lib0@0.2/stub.mjs";',
  "/lib0@0.2/stub.mjs": "globalThis.esmLoaded = true; export class Doc {}",
};

test("every real mock-up runs in a browser under the sandboxed policy", async () => {
  const { chromium } = await import("@playwright/test");
  const worker = await serveBuild(mkdtempSync(join(scratch, "real-")), repoRoot);
  const browser = await chromium.launch({ headless: true });
  try {
    const base = await worker.url;
    const page = await browser.newPage();
    await page.route("https://esm.sh/**", route => {
      const body = esmStub[new URL(route.request().url()).pathname];
      return body === undefined ? route.abort() : route.fulfill({ body, contentType: "text/javascript", headers: { "Access-Control-Allow-Origin": "*" } });
    });
    const violations: string[] = [];
    page.on("console", message => { if (/Content Security Policy/i.test(message.text())) violations.push(`${page.url()}: ${message.text()}`); });
    await page.addInitScript(() => document.addEventListener("securitypolicyviolation", event => console.error(`Content Security Policy violation: ${event.violatedDirective} ${event.blockedURI}`)));
    // A mock-up that crashes in the sandbox (say, unguarded localStorage) fails here. Only 08 Typing
    // together may throw: the esm.sh stand-in has no Yjs past `Doc`.
    const typingTogether = "agents-and-multiplayer/08-typing-together.html";
    const errors: string[] = [];
    let current = "";
    page.on("pageerror", error => { if (current !== typingTogether) errors.push(`${current}: ${error.message}`); });
    const missingImages: string[] = [];
    page.on("response", response => { if (response.request().resourceType() === "image" && !response.ok()) missingImages.push(`${current}: ${response.url()}`); });
    page.on("requestfailed", request => { if (request.resourceType() === "image") missingImages.push(`${current}: ${request.url()}`); });
    const pages = mockupFiles(repoRoot).filter(mockup => mockup.file.endsWith(".html"));
    assert.ok(pages.length > 0);
    for (const { map, file } of [{ map: "", file: "index.html" }, ...pages]) {
      current = map ? `${map}/${file}` : file;
      const response = await page.goto(new URL(`mockups/${current}`, base).href, { waitUntil: map ? "load" : "commit" });
      assert.equal(response?.status(), 200, current);
      // The index redirects immediately. Let it reach the board before opening the first mock-up.
      if (!map) await page.waitForFunction(() => document.title === "Board stand-in");
    }
    assert.deepEqual(violations, []);
    assert.deepEqual(errors, []);
    assert.deepEqual(missingImages, []);

    current = typingTogether;
    await page.goto(new URL(`mockups/${typingTogether}`, base).href, { waitUntil: "load" });
    await page.waitForFunction(() => (globalThis as { esmLoaded?: boolean }).esmLoaded === true);
    const sandbox = await page.evaluate(async () => {
      const image = new Image();
      image.src = "12-caret-circle-reference.png";
      const unusedReferenceLoaded = await image.decode().then(() => true, () => false);
      let storage = "open";
      try { void localStorage.length; } catch { storage = "blocked"; }
      return { origin: String(globalThis.origin), cookie: (() => { try { return document.cookie; } catch { return "blocked"; } })(), storage, unusedReferenceLoaded };
    });
    assert.deepEqual(sandbox, { origin: "null", cookie: "blocked", storage: "blocked", unusedReferenceLoaded: false });
    // On purpose against real content: this fails if a mock-up starts using the third-party screenshot.
    const unused = await page.request.get(new URL("mockups/styling/03-unblockwp-panel-reference.png", base).href);
    assert.equal(unused.status(), 404);
    assert.deepEqual(violations, []);
  } finally {
    await browser.close();
    await worker.dispose();
  }
});

test("a mock-up loads an image the plugin copied beside it, under the sandboxed policy", async () => {
  const { chromium } = await import("@playwright/test");
  const root = repo();
  writeFileSync(join(root, "docs/wayfinder/agents/prototypes/12-reference.png"), Buffer.from(onePixelPng, "base64"));
  const worker = await serveBuild(root, root);
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    const violations: string[] = [];
    page.on("console", message => { if (/Content Security Policy/i.test(message.text())) violations.push(message.text()); });
    await page.addInitScript(() => document.addEventListener("securitypolicyviolation", event => console.error(`Content Security Policy violation: ${event.violatedDirective} ${event.blockedURI}`)));
    const images: Record<string, number> = {};
    page.on("response", response => { if (response.request().resourceType() === "image") images[response.url().split("/").pop()!] = response.status(); });
    page.on("requestfailed", request => { if (request.resourceType() === "image") images[request.url().split("/").pop()!] = 0; });
    const response = await page.goto(new URL("mockups/agents/14-share.html", await worker.url).href, { waitUntil: "load" });
    assert.equal(response?.status(), 200);
    assert.equal(await page.evaluate(() => (document.querySelector('img[src="12-reference.png"]') as HTMLImageElement).naturalWidth), 1);
    // 11-shared.png sits in another map's folder, so the build leaves it out of this one.
    assert.deepEqual(images, { "12-reference.png": 200, "11-shared.png": 404 });
    assert.deepEqual(violations, []);
  } finally {
    await browser.close();
    await worker.dispose();
  }
});

/** Writes `text` at `path` under `root`, making the folders. */
function writeIn(root: string, path: string, text: string | Buffer) {
  mkdirSync(join(root, path, ".."), { recursive: true });
  writeFileSync(join(root, path), text);
}

test("the catalogue board's second build copies public/ again and the mock-ups' header rule is added back", async () => {
  const loadedPlugins = async (env: Record<string, string | undefined>) => {
    const saved = Object.fromEntries(Object.keys(env).map(name => [name, process.env[name]]));
    for (const [name, value] of Object.entries(env)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    try {
      const loaded = await loadConfigFromFile({ command: "build", mode: "production" }, join(repoRoot, "vite.config.ts"), repoRoot, "silent", undefined, "runner");
      return (loaded!.config.plugins ?? []).flat(Infinity).flatMap(plugin => plugin && "name" in plugin ? [plugin.name] : []);
    } finally {
      for (const [name, value] of Object.entries(saved)) { if (value === undefined) delete process.env[name]; else process.env[name] = value; }
    }
  };
  assert.ok((await loadedPlugins({ CATALOGUE_ONLY: "1", MOCKUPS: "1" })).includes("ase-mockups-headers"));
  assert.ok(!(await loadedPlugins({ CATALOGUE_ONLY: "1", MOCKUPS: undefined })).includes("ase-mockups-headers"));
  assert.ok(!(await loadedPlugins({ CATALOGUE_ONLY: undefined, MOCKUPS: "1" })).includes("ase-mockups-headers"));

  const root = repo();
  const editorHeaders = readFileSync(new URL("../public/_headers", import.meta.url), "utf8");
  writeIn(root, "index.html", "<!doctype html><title>editor</title>");
  writeIn(root, "catalogue.html", "<!doctype html><title>catalogue</title>");
  writeIn(root, "public/_headers", editorHeaders);
  const outDir = join(root, "dist");
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockups(root)], build: { outDir } });
  // The second build: only the catalogue page, into the same folder, with public/ copied over `_headers` again.
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockupsHeaders()], build: { outDir, emptyOutDir: false, rolldownOptions: { input: join(root, "catalogue.html") } } });
  assert.equal(readFileSync(join(outDir, "_headers"), "utf8"), editorHeaders + MOCKUPS_HEADERS);
  // Without the rule's plugin, that copy is what dropped it.
  await build({ root, configFile: false, logLevel: "silent", build: { outDir, emptyOutDir: false, rolldownOptions: { input: join(root, "catalogue.html") } } });
  assert.equal(readFileSync(join(outDir, "_headers"), "utf8"), editorHeaders);
});

test("work under docs/work/<work>/issues counts as build tickets for the mock-ups it links", () => {
  const { root, git } = shippingRepo();
  writeIn(root, "docs/work/board/issues/01-canvas.md", "---\ntitle: canvas\nstatus: closed\nassignee: am-01\n---\n\nSketch [copy](../../../wayfinder/agents/prototypes/idea.html).\n");
  writeIn(root, "docs/work/board/issues/02-more.md", "---\ntitle: more\nstatus: open\nassignee:\n---\n\nSketch prototypes/planned.html and [x](../../../wayfinder/agents/prototypes/idea.html).\n");
  writeIn(root, "docs/work/board/notes.md", "[ignored](../wayfinder/agents/prototypes/claimed.html)");
  const files = mockupFiles(root);
  const tickets = buildTickets(root, files).filter(({ map }) => map === "board");
  assert.deepEqual(tickets.map(({ name, path, closed, mockups }) => ({ name, path, closed, mockups })), [
    { name: "01", path: "docs/work/board/issues/01-canvas.md", closed: true, mockups: ["agents/idea.html"] },
    { name: "02", path: "docs/work/board/issues/02-more.md", closed: false, mockups: ["agents/idea.html"] },
  ]);
  // Closed in `dev`'s tree only, so the sketch reads On preview, not Live; its other ticket is still open.
  git("add", "-A");
  git("commit", "--quiet", "-m", "board issues");
  const labels = labelsIn(root);
  assert.equal(labels["idea.html"], "building 01,02");
  writeIn(root, "docs/work/board/issues/02-more.md", "---\ntitle: more\nstatus: closed\nassignee:\n---\n\n[x](../../../wayfinder/agents/prototypes/idea.html)\n");
  assert.equal(labelsIn(root)["idea.html"], "preview 01,02");
});

test("a build publishes the picture of each released mock-up, small and beside the mock-up, and of no other", async () => {
  const { root, git } = shippingRepo();
  const pictureBytes = Buffer.from("RIFFpicture");
  for (const page of ["live", "preview", "planned"]) writeIn(root, `docs/wayfinder/agents/prototypes/agreed/${page}.webp`, pictureBytes);
  writeIn(root, "index.html", "<!doctype html><title>editor</title>");
  git("add", "-A");
  git("commit", "--quiet", "-m", "pictures");
  const outDir = join(root, "dist");
  await build({ root, configFile: false, logLevel: "silent", plugins: [mockups(root)], build: { outDir } });
  const built = readdirSync(join(outDir, "mockups"), { recursive: true, withFileTypes: true })
    .filter(entry => entry.isFile() && entry.name.endsWith(".webp")).map(entry => join(entry.parentPath, entry.name).slice(outDir.length + 1)).sort();
  assert.deepEqual(built, ["mockups/agents/agreed/live.webp", "mockups/agents/agreed/preview.webp"]);
  assert.deepEqual(readFileSync(join(outDir, "mockups/agents/agreed/live.webp")), pictureBytes);
  const cards = (JSON.parse(readFileSync(join(outDir, "mockups/board.json"), "utf8")) as { maps: { mockups: { picture?: string }[] }[] }).maps.flatMap(({ mockups }) => mockups);
  assert.deepEqual(cards.flatMap(({ picture }) => picture ?? []).sort(), ["/mockups/agents/agreed/live.webp", "/mockups/agents/agreed/preview.webp"]);
  assert.deepEqual(mockupPicturePath(root, { map: "agents", file: "live.html" }), { path: join(root, "docs/wayfinder/agents/prototypes/agreed/live.webp"), exists: true });
  assert.equal(mockupPicturePath(root, { map: "agents", file: "idea.html" }).exists, false);
});

test("the real mock-ups: each released one has a small picture, no picture is left over, and the two approved sketches are released", () => {
  const files = mockupFiles(repoRoot).filter(({ file }) => file.endsWith(".html"));
  const shipping = mockupShipping(files, buildTickets(repoRoot, files));
  const missing = files.filter(({ map, file }) => isReleased(shipping.get(`${map}/${file}`)?.label) && !mockupPicturePath(repoRoot, { map, file }).exists)
    .map(({ map, file }) => `${map}/${file}`);
  assert.deepEqual(missing, [], "run node scripts/mockup-pictures.mjs for these released mock-ups and commit the pictures");
  const wanted = new Set(files.map(({ map, file }) => mockupPicturePath(repoRoot, { map, file }).path));
  const pictures: string[] = [];
  for (const map of readdirSync(join(repoRoot, "docs/wayfinder"))) {
    const folder = join(repoRoot, "docs/wayfinder", map, "prototypes/agreed");
    for (const file of statSync(folder, { throwIfNoEntry: false })?.isDirectory() ? readdirSync(folder) : []) pictures.push(join(folder, file));
  }
  assert.deepEqual(pictures.filter(path => !wanted.has(path)), [], "a picture without its mock-up");
  for (const path of pictures) assert.ok(statSync(path).size < 40_000, `${path} is small`);
  for (const sketch of ["atomic-catalogue/66-phone-editor.html", "atomic-catalogue/design-board-canvas.html"]) {
    assert.ok(isReleased(shipping.get(sketch)?.label), sketch);
    assert.ok(mockupPicturePath(repoRoot, { map: "atomic-catalogue", file: sketch.split("/")[1] }).exists, sketch);
  }
});

test("the sandboxed design sketch ignores keys typed in its fields", async () => {
  const { chromium } = await import("@playwright/test");
  const worker = await serveBuild(mkdtempSync(join(scratch, "phone-")), repoRoot);
  const browser = await chromium.launch({ headless: true });
  try {
    const base = await worker.url;
    const page = await browser.newPage();
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto(new URL("mockups/atomic-catalogue/design-board-canvas.html", base).href, { waitUntil: "load" });
    const editor = page.frameLocator("iframe[data-id=editor-1280]");
    const field = editor.locator("input").first();
    await field.waitFor();
    const place = () => page.evaluate(() => ({ left: document.querySelector<HTMLElement>('.dc-frame[data-id=editor-1280]')!.style.left, zoom: document.body.textContent!.match(/\d+%/)![0] }));
    const before = await place();
    await field.click();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.type("+-");
    assert.deepEqual(await place(), before);
  } finally {
    await browser.close();
    await worker.dispose();
  }
});

test("in a browser, /mockups/ and the old list's address lead to the board's mock-ups despite the sandboxed policy, and the card data answers", async () => {
  const { chromium } = await import("@playwright/test");
  const worker = await serveBuild(mkdtempSync(join(scratch, "board-")), repoRoot);
  const browser = await chromium.launch({ headless: true });
  try {
    const base = await worker.url;
    const page = await browser.newPage();
    // The page redirects at once, which interrupts the navigation that started it.
    await page.goto(new URL("mockups/", base).href, { waitUntil: "commit" }).catch(() => undefined);
    await page.waitForFunction(() => document.title === "Board stand-in");
    assert.equal(new URL(page.url()).hash, "#plans");
    assert.match(new URL(page.url()).pathname, /^\/catalogue(\.html)?$/);
    // The old links still work: the plain list's address lands on the board, and the mock-ups themselves open.
    await page.goto(new URL("mockups/list/", base).href, { waitUntil: "commit" }).catch(() => undefined);
    await page.waitForFunction(() => document.title === "Board stand-in");
    assert.equal(new URL(page.url()).hash, "#plans");
    const board = await page.request.get(new URL("mockups/board.json", base).href);
    assert.equal(board.status(), 200);
    const maps = (await board.json() as { maps: { map: string; mockups: { href: string }[] }[] }).maps;
    assert.ok(maps.some(({ map }) => map === "atomic-catalogue"));
    assert.equal((await page.request.get(new URL(maps[0].mockups[0].href, base).href)).status(), 200);
  } finally {
    await browser.close();
    await worker.dispose();
  }
});
