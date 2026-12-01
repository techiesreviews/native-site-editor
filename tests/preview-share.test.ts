// Share preview in Lex's tab (slice 35): the menu's state and the link kept per sign-in, repository and branch
// (src/preview-share.ts), and serving it (src/preview-serve.ts) over a fake room: files as a static host answers them,
// unsaved changes included, and a new version once a file visitors were sent changed.
import assert from "node:assert/strict";
import { test } from "node:test";
import { createPreviewControl as createPreviewShare, PreviewRefused, type PreviewState } from "../src/preview-control";
import { servePreview, type ServePorts } from "../src/preview-serve";
import { sessionWire } from "../src/live-wire";
import type { SiteFiles } from "../src/site-download";
import type { HostMessage, VisitorMessage } from "../shared/preview-link";
import type { LiveRoom, LiveRoomOptions } from "../src/live-room";
import type { LiveAccess } from "../shared/live-room";
import { forEachAwait } from "./support/await-race";

// Hashing and encoding run off the event loop: wait in real time.
const settle = () => new Promise(resolve => setTimeout(resolve, 60));
async function until(check: () => boolean, what: string) {
  for (const started = Date.now(); !check(); await new Promise(resolve => setTimeout(resolve, 5)))
    if (Date.now() - started > 3_000) assert.fail(`timed out waiting: ${what}`);
}
const token = "a".repeat(32) + "7b000000" + "b".repeat(32);

/** A site as the editor holds it: texts it holds (drafts), blobs of the branch otherwise. */
function siteFiles(held: Record<string, string>, blobs: Record<string, { sha: string; bytes: Uint8Array }> = {}): SiteFiles {
  return {
    repository: "lex/bakery",
    paths: [...new Set([...Object.keys(held), ...Object.keys(blobs)])],
    held: (path) => held[path],
    blob: async (path) => blobs[path]?.sha,
    readTexts: async (shas) => Object.fromEntries(Object.values(blobs).filter((blob) => shas.includes(blob.sha)).map((blob) => [blob.sha, new TextDecoder().decode(blob.bytes)])),
    readBytes: async (sha) => Object.values(blobs).find((blob) => blob.sha === sha)!.bytes,
  };
}

/** A visitor's id in its asks. */
const ME = "d".repeat(16);
/** Serving over a fake room: what the host sent, decoded, and a way to send as a visitor or another member. */
async function serving(site: () => SiteFiles | undefined | Promise<SiteFiles | undefined>, start = "/", saved?: ServePorts["saved"]) {
  let options!: LiveRoomOptions;
  let looking!: () => void;
  const sent: HostMessage[] = [];
  const reader = sessionWire<HostMessage>(() => undefined, (message) => sent.push(message), () => undefined);
  let closed = false;
  const ports: ServePorts = {
    address: "/api/live/preview?token=x", key: {} as CryptoKey, files: async () => site(), start: () => start, closed: () => undefined, saved,
    open: (given: LiveRoomOptions) => {
      options = given;
      return {
        send: async (frame: Uint8Array) => { reader.receive(frame, { peer: "a".repeat(32), access: "editor" }); return true; },
        close: () => { closed = true; }, ready: async () => undefined, setPresence: () => undefined, peers: () => new Map(),
      } satisfies LiveRoom;
    },
    every: (run) => { looking = run; return () => undefined; },
  };
  const served = await servePreview(ports);
  const as = (access: LiveAccess, peer = "c".repeat(32)) => sessionWire<VisitorMessage>(
    () => ({ send: async (frame: Uint8Array) => { options.onMessage(frame, { peer, access }); return true; } }), () => undefined, () => undefined);
  const visitor = as("guest");
  // The serving tab's id, from its hello: a visitor's asks name it.
  visitor.send({ t: "hi" });
  await until(() => sent.some((message) => message.t === "hello"), "the hello");
  const host = (sent.find((message) => message.t === "hello") as Extract<HostMessage, { t: "hello" }>).host;
  sent.length = 0;
  return {
    sent, served, options, visitor, as, host,
    get: (path: string, me = ME, from = visitor) => { from.send({ t: "get", path, host, me }); return settle(); },
    get closed() { return closed; },
    // Anything a member may send, well-formed or not.
    say: async (message: VisitorMessage | Record<string, unknown>, from = visitor) => { from.send(message); await settle(); },
    look: async () => { looking(); await settle(); },
  };
}

test("serving answers files as a static host would, from the editor's copy, and only visitors' asks", async () => {
  const picture = { sha: "1".repeat(40), bytes: Uint8Array.of(137, 80, 78, 71, 0, 255) };
  const site = siteFiles({ "index.html": "<h1>Fresh bread</h1>", "about/index.html": "<h1>About</h1>" }, { "images/loaf.png": picture });
  const room = await serving(() => site, "/about/");
  room.options.onMembers?.(new Map([["c".repeat(32), "guest"]]));
  await room.say({ t: "hi" });
  const hello = room.sent.at(-1) as Extract<HostMessage, { t: "hello" }>;
  assert.equal(hello.t, "hello");
  assert.equal(hello.start, "/about/");
  const answers = () => room.sent.filter((message): message is Extract<HostMessage, { t: "file" }> => message.t === "file");
  for (const [index, path] of ["/", "/images/loaf.png", "/about", "/missing", "/../x"].entries()) {
    await room.get(path);
    await until(() => answers().length > index, `the answer for ${path}`);
  }
  const files = answers();
  assert.deepEqual(files.map((file) => [file.path, file.status, file.type ?? null, file.location ?? null, file.version]), [
    ["/", 200, "text/html; charset=utf-8", null, hello.version],
    ["/images/loaf.png", 200, "image/png", null, hello.version],
    ["/about", 301, null, "/about/", hello.version],
    ["/missing", 404, null, null, hello.version],
    ["/../x", 400, null, null, hello.version],
  ]);
  assert.ok(files.every((file) => file.to.length === 1 && file.to[0] === ME), "each answer is for the visitor who asked");
  assert.equal(Buffer.from(files[0].body!, "base64").toString(), "<h1>Fresh bread</h1>");
  assert.deepEqual([...Buffer.from(files[1].body!, "base64")], [...picture.bytes]);
  // Another tab of Lex's (an editor) or a malformed ask gets nothing.
  const count = room.sent.length;
  await room.get("/", ME, room.as("editor", "d".repeat(32)));
  await room.say({ t: "get", path: 7, host: room.host, me: ME });
  await room.say({ t: "get", path: "/", host: "someone-else", me: ME });
  await room.say({ t: "get", path: "/", host: room.host });
  assert.equal(room.sent.length, count);
  room.served.close();
  assert.equal(room.closed, true);
});

test("a file visitors were sent that changed makes a new version; the branch's copy and the same text unsaved count as one", async () => {
  const css = "h1 { color: green; }";
  const held: Record<string, string> = { "index.html": "<h1>Fresh bread</h1>" };
  // The stylesheet's branch blob id is git's id of its text: once the editor holds the same text, nothing changed.
  const realSha = await (async () => {
    const bytes = new TextEncoder().encode(css), header = new TextEncoder().encode(`blob ${bytes.length}\0`);
    const whole = new Uint8Array([...header, ...bytes]);
    return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", whole)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  })();
  const blobs = { "styles/site.css": { sha: realSha, bytes: new TextEncoder().encode(css) } };
  const room = await serving(() => siteFiles(held, blobs));
  await room.get("/");
  await room.get("/styles/site.css");
  await until(() => room.sent.length === 2, "both answers");
  const first = (room.sent[0] as Extract<HostMessage, { t: "file" }>).version;
  // Nobody in: nothing is looked at.
  held["index.html"] = "<h1>Fresh bread daily</h1>";
  await room.look();
  assert.equal(room.sent.some((message) => message.t === "changed"), false);
  // A visitor comes in: the files are looked at once, and the edit made while nobody was in is told.
  room.options.onMembers?.(new Map([["c".repeat(32), "guest"]]));
  await until(() => room.sent.length === 3, "the change made while nobody was in");
  assert.equal(room.sent[2].t, "changed");
  await room.get("/");
  await until(() => room.sent.length === 4, "the answer asked again");
  const count = room.sent.length;
  held["styles/site.css"] = css;
  await room.look();
  assert.equal(room.sent.length, count, "the same text, now held, is no change");
  held["index.html"] = "<h1>Fresh bread every day</h1>";
  await room.look();
  await until(() => room.sent.length > count, "the change told");
  const changed = room.sent.at(-1)!;
  assert.equal(changed.t, "changed");
  assert.notEqual((changed as Extract<HostMessage, { t: "changed" }>).version, first);
  // Until visitors ask again, nothing else changes.
  held["index.html"] = "<h1>Something else</h1>";
  await room.look();
  assert.equal(room.sent.at(-1), changed);
});

test("a lone visitor back after a dropped socket keeps its version when nothing changed, and is told of a change made while away", async () => {
  const held: Record<string, string> = { "index.html": "<h1>Fresh bread</h1>" };
  const room = await serving(() => siteFiles(held));
  const guest = new Map([["c".repeat(32), "guest" as const]]);
  const hello = async () => {
    room.sent.length = 0;
    await room.say({ t: "hi" });
    await until(() => room.sent.some((message) => message.t === "hello"), "the hello");
    return room.sent.find((message): message is Extract<HostMessage, { t: "hello" }> => message.t === "hello")!;
  };
  room.options.onMembers?.(guest);
  await room.get("/");
  await until(() => room.sent.length === 1, "the answer");
  const first = (room.sent[0] as Extract<HostMessage, { t: "file" }>).version;
  // Lex's own socket back, the visitor still in: the room's welcome changes nothing.
  room.options.onMembers?.(guest);
  await settle();
  assert.equal(room.sent.length, 1);
  // Gone and back with nothing changed: the same version, so its page is left as it is.
  room.options.onMembers?.(new Map());
  room.options.onMembers?.(guest);
  await settle();
  assert.equal(room.sent.some((message) => message.t === "changed"), false);
  assert.equal((await hello()).version, first);
  // Gone, the page edited, and back: a new version, told at once and in the hello, so the page draws again.
  room.options.onMembers?.(new Map());
  held["index.html"] = "<h1>Fresh bread daily</h1>";
  room.sent.length = 0;
  room.options.onMembers?.(guest);
  await until(() => room.sent.some((message) => message.t === "changed"), "the change told");
  const changed = room.sent.find((message): message is Extract<HostMessage, { t: "changed" }> => message.t === "changed")!;
  assert.notEqual(changed.version, first);
  assert.equal((await hello()).version, changed.version);
  // The file asked for again at the new version is watched again.
  await room.get("/");
  held["index.html"] = "<h1>Fresh bread every day</h1>";
  room.sent.length = 0;
  await room.look();
  await until(() => room.sent.some((message) => message.t === "changed"), "the next change told");
  room.served.close();
});

test("a first visitor in is said hello to even when the look at a file sent before never ends, and that look changes nothing later", async () => {
  const pdf = { sha: "1".repeat(40), bytes: Uint8Array.of(37, 80, 68, 70) };
  let hold: ((sha: string) => void) | undefined;
  const files = siteFiles({ "index.html": "<h1>Fresh bread</h1>" }, { "menu.pdf": pdf });
  const site: SiteFiles = { ...files, blob: (path) => path === "menu.pdf" && holding ? new Promise((resolve) => { hold = resolve; }) : files.blob(path) };
  let holding = false;
  const room = await serving(() => site);
  const guest = new Map([["c".repeat(32), "guest" as const]]);
  room.options.onMembers?.(guest);
  await room.get("/menu.pdf");
  await until(() => room.sent.length === 1, "the answer");
  const first = (room.sent[0] as Extract<HostMessage, { t: "file" }>).version;
  // Gone, and back while the menu's lookup hangs: the hello still comes, at a new version, so the page draws afresh.
  room.options.onMembers?.(new Map());
  holding = true;
  room.sent.length = 0;
  room.options.onMembers?.(guest);
  await room.say({ t: "hi" });
  await until(() => room.sent.some((message) => message.t === "hello"), "the hello");
  const hello = room.sent.find((message): message is Extract<HostMessage, { t: "hello" }> => message.t === "hello")!;
  assert.notEqual(hello.version, first);
  // The page opens at that version.
  holding = false;
  room.sent.length = 0;
  await room.get("/");
  await until(() => room.sent.length === 1, "the home page");
  assert.deepEqual([room.sent[0].t, (room.sent[0] as Extract<HostMessage, { t: "file" }>).status, (room.sent[0] as Extract<HostMessage, { t: "file" }>).version], ["file", 200, hello.version]);
  // The hung lookup ending, with a changed menu, makes no version of its own.
  hold?.("2".repeat(40));
  await settle();
  assert.equal(room.sent.some((message) => message.t === "changed"), false);
  room.sent.length = 0;
  await room.say({ t: "hi" });
  await until(() => room.sent.some((message) => message.t === "hello"), "the second hello");
  assert.equal((room.sent.find((message) => message.t === "hello") as Extract<HostMessage, { t: "hello" }>).version, hello.version);
  room.served.close();
});

test("a site in a folder of its address is answered with and without the folder, and its moves stay in it", async () => {
  const site = siteFiles({
    ".editor/config.json": '{ "site": { "url": "https://user.github.io/my-site/" } }',
    "index.html": "<h1>Found</h1>", "styles/site.css": "h1 {}", "notes/first-note/index.html": "<h1>First note</h1>",
  });
  const room = await serving(() => site);
  const answers = () => room.sent.filter((message): message is Extract<HostMessage, { t: "file" }> => message.t === "file");
  const paths = ["/my-site/styles/site.css", "/styles/site.css", "/my-site", "/my-site/notes/first-note", "/my-site/.editor/config.json", "/my-sitex/styles/site.css"];
  for (const [index, path] of paths.entries()) {
    await room.get(path);
    await until(() => answers().length > index, `the answer for ${path}`);
  }
  assert.deepEqual(answers().map((file) => [file.path, file.status, file.location ?? null]), [
    ["/my-site/styles/site.css", 200, null],
    ["/styles/site.css", 200, null],
    ["/my-site", 200, null],
    ["/my-site/notes/first-note", 301, "/my-site/notes/first-note/"],
    ["/my-site/.editor/config.json", 404, null],
    ["/my-sitex/styles/site.css", 404, null],
  ]);
  assert.equal(Buffer.from(answers()[0].body!, "base64").toString(), "h1 {}");
  room.served.close();
});

test("visitors asking for the same file at once get one answer, addressed to them both", async () => {
  let release!: () => void;
  const ready = new Promise<void>((resolve) => { release = resolve; });
  const site = siteFiles({ "index.html": "<h1>Fresh bread</h1>" });
  // The first ask is held while the files are read, so the second comes while it is being made.
  const slow = await serving(async () => { await ready; return site; });
  await slow.get("/", "1".repeat(16));
  await slow.get("/", "2".repeat(16), slow.as("guest", "e".repeat(32)));
  release();
  await until(() => slow.sent.length > 0, "the answer");
  await settle();
  assert.equal(slow.sent.length, 1);
  assert.deepEqual((slow.sent[0] as Extract<HostMessage, { t: "file" }>).to, ["1".repeat(16), "2".repeat(16)]);
  slow.served.close();
});

test("with two of Lex's tabs serving one link, a visitor's ask is answered once, by the tab it names, at that tab's version", async () => {
  const site = siteFiles({ "index.html": "<h1>Fresh bread</h1>" });
  // One room: what a visitor sends reaches both tabs; what each tab sends is recorded with its peer.
  const tabs: { options: LiveRoomOptions; peer: string }[] = [];
  const sent: { from: string; message: HostMessage }[] = [];
  const tabOf = async (peer: string) => servePreview({
    address: "/api/live/preview?token=x", key: {} as CryptoKey, files: async () => site, start: () => "/", closed: () => undefined,
    open: (given: LiveRoomOptions) => {
      tabs.push({ options: given, peer });
      const reader = sessionWire<HostMessage>(() => undefined, (message) => sent.push({ from: peer, message }), () => undefined);
      return {
        send: async (frame: Uint8Array) => { reader.receive(frame, { peer, access: "editor" }); return true; },
        close: () => undefined, ready: async () => undefined, setPresence: () => undefined, peers: () => new Map(),
      } satisfies LiveRoom;
    },
    every: () => () => undefined,
  });
  const first = await tabOf("a".repeat(32)), second = await tabOf("b".repeat(32));
  const visitor = sessionWire<VisitorMessage>(() => ({ send: async (frame: Uint8Array) => {
    for (const tab of tabs) tab.options.onMessage(frame, { peer: "c".repeat(32), access: "guest" });
    return true;
  } }), () => undefined, () => undefined);
  visitor.send({ t: "hi" });
  await until(() => sent.filter(({ message }) => message.t === "hello").length === 2, "both hellos");
  const hellos = sent.map(({ from, message }) => ({ from, message: message as Extract<HostMessage, { t: "hello" }> }));
  assert.notEqual(hellos[0].message.host, hellos[1].message.host);
  // The visitor takes the site from the first tab that said hello.
  const chosen = hellos[0];
  visitor.send({ t: "get", path: "/", host: chosen.message.host, me: ME });
  await until(() => sent.some(({ message }) => message.t === "file"), "the answer");
  await settle();
  const answers = sent.filter(({ message }) => message.t === "file");
  assert.equal(answers.length, 1);
  assert.equal(answers[0].from, chosen.from);
  assert.equal((answers[0].message as Extract<HostMessage, { t: "file" }>).version, chosen.message.version);
  first.close();
  second.close();
});

test("serving says which saved version it holds and when it took it up, and a newer one is told even when no file sent changed (TOOLS-510)", async () => {
  let head = { commit: "1".repeat(40), at: 100 };
  const room = await serving(() => siteFiles({ "index.html": "<h1>Fresh bread</h1>", "about.html": "<h1>About</h1>" }), "/", () => head);
  room.options.onMembers?.(new Map([["c".repeat(32), "guest"]]));
  await room.say({ t: "hi" });
  const hello = room.sent.findLast((message): message is Extract<HostMessage, { t: "hello" }> => message.t === "hello")!;
  assert.deepEqual([hello.commit, hello.saved], [head.commit, 100]);
  // A save in another tab, folded in here, touched a page nobody asked for yet: visitors still hear of it, so each can
  // follow the tab holding the newest save.
  await room.get("/");
  room.sent.length = 0;
  head = { commit: "2".repeat(40), at: 200 };
  await room.look();
  const changed = room.sent.find((message): message is Extract<HostMessage, { t: "changed" }> => message.t === "changed");
  assert.deepEqual([changed?.commit, changed?.saved], [head.commit, 200]);
  assert.notEqual(changed?.version, hello.version);
  // Nothing new: nothing told.
  room.sent.length = 0;
  await room.look();
  assert.equal(room.sent.length, 0);
  room.served.close();
});

test("a serving tab whose room key comes while visitors are in says hello unasked, so they know it is there (TOOLS-510)", async () => {
  const room = await serving(() => siteFiles({ "index.html": "<h1>Fresh bread</h1>" }), "/", () => ({ commit: "1".repeat(40), at: 1 }));
  room.options.onMembers?.(new Map([["c".repeat(32), "guest"]]));
  room.options.onKey?.();
  await until(() => room.sent.some((message) => message.t === "hello"), "the hello");
  // Alone, nobody is told.
  room.sent.length = 0;
  room.options.onMembers?.(new Map());
  room.options.onKey?.();
  await settle();
  assert.equal(room.sent.some((message) => message.t === "hello"), false);
  room.served.close();
});

/** localStorage for the control's kept links. */
function storage() {
  const values = new Map<string, string>();
  Object.assign(globalThis, { localStorage: { getItem: (key: string) => values.get(key) ?? null, setItem: (key: string, value: string) => { values.set(key, value); } } });
  return values;
}

test("Share preview: a link made, kept for its sign-in, repository and branch, served whenever that site shows, and turned off", async () => {
  const kept = storage();
  let shown: { repo: string; branch: string; site: string; host: string } | undefined = { repo: "lex/Bakery", branch: "main", site: "Bakery", host: "lex" };
  const serves: { address: string; closed: (why?: number) => void; open: boolean }[] = [];
  const offs: string[] = [];
  const control = () => createPreviewShare({
    workspace: () => shown, enabled: () => true, files: async () => undefined, start: () => "/",
    mint: async (_repo, _branch, site) => ({ token, host: "f".repeat(64), link: `https://previews.example/s/${site.toLowerCase()}-${token}/`, ends: Date.now() + 86_400_000 }),
    off: async (repo, link) => { offs.push(`${repo}:${link.token}`); },
    serve: async (ports) => { const entry = { address: ports.address, closed: (why?: number) => ports.closed(why), open: true }; serves.push(entry); return { close: () => { entry.open = false; } }; },
  });
  const preview = control();
  assert.equal(preview.available(), true);
  preview.sync();
  assert.deepEqual(preview.state(), { on: false });
  const link = await preview.start();
  assert.match(link ?? "", new RegExp(`^https://previews\\.example/s/bakery-${token}/#k=[\\w-]{43}$`));
  assert.deepEqual(preview.state(), { on: true, link, ends: (preview.state() as { ends: number }).ends, watching: 0 });
  await settle();
  assert.equal(serves.length, 1);
  assert.equal(serves[0].address, `/api/live/preview?token=${token}&repo=lex%2FBakery&host=${"f".repeat(64)}`);
  // Kept in this browser, key included: only this browser can serve the link.
  assert.deepEqual(Object.values(JSON.parse(kept.get("native-site-editor:preview-links")!)).map((entry) => (entry as { link: string }).link), [link]);

  // Another tab (a reload): the kept link is served as soon as the site shows.
  const again = control();
  again.sync();
  assert.deepEqual(again.state(), { on: true, link, ends: (preview.state() as { ends: number }).ends, watching: 0 });
  await settle();
  assert.equal(serves.length, 2);
  // Another project: not served there; back: served again.
  shown = { repo: "lex/other", branch: "main", site: "other", host: "lex" };
  again.sync();
  assert.deepEqual([again.state(), serves[1].open], [{ on: false }, false]);
  shown = { repo: "lex/bakery", branch: "main", site: "Bakery", host: "lex" };
  again.sync();
  await settle();
  assert.equal(again.state().on, true);
  assert.equal(serves.length, 3);
  // Turned off elsewhere (the room refuses with 410): this browser forgets it.
  serves[2].closed(410);
  assert.deepEqual(again.state(), { on: false });
  assert.deepEqual(Object.keys(JSON.parse(kept.get("native-site-editor:preview-links")!)), []);

  // Turn preview off: the Worker is told, serving stops, and the state is off.
  const third = control();
  await third.start();
  await settle();
  await third.stop();
  assert.deepEqual([offs.length, third.state(), serves.at(-1)!.open], [1, { on: false }, false]);
});

test("a link serves the saved files and the save it holds only while its own site shows, never another's (TOOLS-510)", async () => {
  storage();
  let shown = { repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" };
  const head = { commit: "c".repeat(40), at: 100 };
  const site = siteFiles({ "index.html": "<h1>Saved</h1>" });
  const serves: ServePorts[] = [];
  const preview = createPreviewShare({
    workspace: () => shown, enabled: () => true, files: async () => site, start: () => "/", saved: () => head,
    mint: async () => ({ token, host: "f".repeat(64), link: `https://previews.example/s/bakery-${token}/`, ends: Date.now() + 86_400_000 }),
    off: async () => {},
    serve: async (ports) => { serves.push(ports); return { close: () => {} }; },
  });
  await preview.start();
  await settle();
  assert.equal(serves.length, 1);
  assert.deepEqual([await serves[0].files(), serves[0].saved?.()], [site, head]);
  // Another site shows (before the next sync): its link answers nothing and holds no save.
  shown = { repo: "lex/other", branch: "main", site: "other", host: "lex" };
  assert.deepEqual([await serves[0].files(), serves[0].saved?.()], [undefined, undefined]);
});

test("the link counts who watches and says while this tab's room reconnects; another serving's word does not count", async () => {
  storage();
  const serves: import("../src/preview-serve").ServePorts[] = [];
  const preview = createPreviewShare({
    workspace: () => ({ repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" }), enabled: () => true, files: async () => undefined, start: () => "/",
    mint: async () => ({ token, host: "f".repeat(64), link: `https://previews.example/s/bakery-${token}/`, ends: Date.now() + 86_400_000 }),
    off: async () => undefined,
    serve: async (ports) => { serves.push(ports); return { close: () => undefined }; },
  });
  await preview.start();
  const watching = () => { const state = preview.state(); return state.on ? [state.watching, state.reconnecting ?? false] : undefined; };
  assert.deepEqual(watching(), [0, false]);
  serves[0].visitors!(1);
  assert.deepEqual(watching(), [1, false]);
  serves[0].dropped!(true);
  assert.deepEqual(watching(), [1, true]);
  serves[0].dropped!(false);
  serves[0].visitors!(2);
  assert.deepEqual(watching(), [2, false]);
  // Turned off: a late word from the old serving changes nothing.
  await preview.stop();
  serves[0].visitors!(3);
  assert.deepEqual(preview.state(), { on: false });
});

/** A control whose first serving waits until released: the project shown can change, and the link be stopped or refused,
 * while Share preview's own start is still on its way. */
function heldStart({ failing = false } = {}) {
  const kept = storage();
  const bakery = { repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" };
  let shown: typeof bakery | undefined = bakery;
  const serves: { ports: import("../src/preview-serve").ServePorts; open: boolean }[] = [];
  // The links the server was told to turn off, and how many it made.
  const offs: string[] = [];
  let mints = 0;
  let release!: () => void, turnedOff!: () => void;
  // The servings that wait until let go, by their number (the first always does).
  const gates = new Map<number, Promise<void>>([[1, new Promise<void>((resolve) => { release = resolve; })]]);
  // The links made that wait until let go, by their number.
  const mintGates = new Map<number, Promise<void>>();
  const offHeld = new Promise<void>((resolve) => { turnedOff = resolve; });
  let holdOff = false;
  const preview = createPreviewShare({
    workspace: () => shown, enabled: () => true, files: async () => undefined, start: () => "/",
    mint: async () => { mints++; await mintGates.get(mints); return { token, host: "f".repeat(64), link: `https://previews.example/s/bakery-${token}/`, ends: Date.now() + 86_400_000 }; },
    off: async (_repo, link) => { offs.push(link.token); if (holdOff) await offHeld; },
    serve: async (ports) => {
      const entry = { ports, open: true };
      serves.push(entry);
      await gates.get(serves.length);
      if (failing) throw new Error("The room could not be opened.");
      return { close: () => { entry.open = false; } };
    },
  });
  return {
    preview, serves, offs, kept, release, turnedOff,
    mints: () => mints,
    /** Holds serving number `n` until the returned call lets it go. */
    holdServing: (n: number) => { let go!: () => void; gates.set(n, new Promise<void>((resolve) => { go = resolve; })); return go; },
    /** Holds the making of link number `n` until the returned call lets it go. */
    holdMint: (n: number) => { let go!: () => void; mintGates.set(n, new Promise<void>((resolve) => { go = resolve; })); return go; },
    holdOff: () => { holdOff = true; },
    show: (other?: string) => { shown = other ? { ...bakery, repo: `lex/${other}`, site: other } : bakery; preview.sync(); },
  };
}

test("a start still serving when the project changes and comes back, then is turned off, leaves the link off", async () => {
  const { preview, serves, release, show } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  show("other");
  show();
  await until(() => serves.length === 2, "the kept link served again");
  assert.equal(preview.state().on, true);
  await preview.stop();
  assert.deepEqual(preview.state(), { on: false });
  release();
  assert.equal(await started, undefined);
  assert.deepEqual([preview.state(), serves.map((serve) => serve.open)], [{ on: false }, [false, false]]);
});

test("a start overtaken by a newer start after a stop leaves the newer one's making of the link alone", async () => {
  const { preview, serves, offs, mints, release, show, holdServing } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  show("other");
  show();
  await until(() => serves.length === 2, "the kept link served again");
  await preview.stop();
  const releaseNewer = holdServing(3);
  const newer = preview.start();
  await until(() => serves.length === 3, "the newer start's serving");
  release();
  assert.equal(await started, undefined);
  // The newer start is still making its link: another Share preview waits for it rather than making a third.
  assert.deepEqual(preview.state(), { on: false, starting: true });
  assert.equal(await preview.start(), undefined);
  assert.equal(mints(), 2);
  releaseNewer();
  const link = await newer;
  assert.match(link ?? "", new RegExp(`^https://previews\\.example/s/bakery-${token}/#k=`));
  const now = preview.state();
  assert.deepEqual([now.on, now.on && now.link], [true, link]);
  // Only the stop turned a link off.
  assert.deepEqual(offs, [token]);
});

test("a start whose link is made after the project changed and a newer start began leaves the newer one alone", async () => {
  const { preview, mints, show, holdMint, release } = heldStart();
  const releaseFirst = holdMint(1), releaseSecond = holdMint(2);
  const started = preview.start();
  await until(() => mints() === 1, "the first link asked for");
  show("other");
  show();
  const newer = preview.start();
  await until(() => mints() === 2, "the newer link asked for");
  releaseFirst();
  assert.equal(await started, undefined);
  assert.deepEqual(preview.state(), { on: false, starting: true });
  // The newer link comes and its serving (the first one made) opens: that start reports it.
  releaseSecond();
  release();
  assert.equal(await newer, (preview.state() as { link?: string }).link);
  assert.deepEqual([preview.state().on, mints()], [true, 2]);
});

/** The refusal a start that could not serve its link rejects with, so the menu's row says so. */
const refusedWith = (status: number) => (error: unknown) => error instanceof PreviewRefused && error.status === status;

test("a start whose link is refused before serving is ready leaves the link off and forgotten, and says it failed", async () => {
  const { preview, serves, kept, release } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  serves[0].ports.closed(410);
  release();
  await assert.rejects(started, refusedWith(410));
  assert.deepEqual([preview.state(), serves[0].open], [{ on: false }, false]);
  assert.deepEqual(Object.keys(JSON.parse(kept.get("native-site-editor:preview-links")!)), []);
});

test("a start whose room closes before serving is ready does not say the link is on, nor keep the link nobody was given", async () => {
  const { preview, serves, offs, kept, release, show } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  serves[0].ports.closed();
  release();
  await assert.rejects(started, refusedWith(502));
  assert.deepEqual([preview.state(), serves[0].open], [{ on: false }, false]);
  assert.deepEqual(Object.keys(JSON.parse(kept.get("native-site-editor:preview-links")!)), []);
  // Forgotten here, so turned off on the server too: no link this browser can no longer turn off stays live.
  assert.deepEqual(offs, [token]);
  show("other");
  show();
  assert.deepEqual([preview.state(), serves.length], [{ on: false }, 1]);
});

test("a start whose serving fails to open leaves the link off, forgotten and turned off on the server, and says it failed", async () => {
  const { preview, serves, offs, kept, release } = heldStart({ failing: true });
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  release();
  await assert.rejects(started, refusedWith(502));
  assert.deepEqual(preview.state(), { on: false });
  assert.deepEqual(Object.keys(JSON.parse(kept.get("native-site-editor:preview-links")!)), []);
  assert.deepEqual(offs, [token]);
});

test("a start whose room refuses this tab before serving is ready leaves the link off, forgotten and turned off on the server, and says why", async () => {
  const { preview, serves, offs, kept, release } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  serves[0].ports.closed(401);
  release();
  // 401: signed out, so the menu asks to sign in.
  await assert.rejects(started, refusedWith(401));
  assert.deepEqual([preview.state(), serves[0].open], [{ on: false }, false]);
  assert.deepEqual(Object.keys(JSON.parse(kept.get("native-site-editor:preview-links")!)), []);
  assert.deepEqual(offs, [token]);
});

/** A room that is never ready, over the real serving code: whether it was closed. */
function roomNeverReady() {
  const room = { opened: false, closed: false, options: undefined as LiveRoomOptions | undefined };
  const serve = (ports: ServePorts) => servePreview({
    ...ports, every: () => () => undefined,
    open: (given: LiveRoomOptions) => {
      Object.assign(room, { opened: true, options: given });
      return {
        send: async () => true, close: () => { room.closed = true; }, ready: () => new Promise<void>(() => undefined),
        setPresence: () => undefined, peers: () => new Map(),
      } satisfies LiveRoom;
    },
  });
  return { room, serve };
}
/** Turns of the event loop that mocked timers leave alone. */
async function turnsUntil(check: () => boolean, what: string) {
  for (let turn = 0; !check(); turn++) {
    if (turn > 200) assert.fail(`never happened: ${what}`);
    await new Promise(resolve => setImmediate(resolve));
  }
}

test("a start whose room is still not open after 10 s never reports or copies the link, and says it could not be made", async (t) => {
  const kept = storage();
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { room, serve } = roomNeverReady();
  const offs: string[] = [];
  const preview = createPreviewShare({
    workspace: () => ({ repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" }), enabled: () => true, files: async () => undefined, start: () => "/",
    mint: async () => ({ token, host: "f".repeat(64), link: `https://previews.example/s/bakery-${token}/`, ends: Date.now() + 86_400_000 }),
    off: async (_repo, link) => { offs.push(link.token); },
    serve,
  });
  const states: PreviewState[] = [];
  preview.watch((state) => states.push(state));
  const started = preview.start();
  let settled = false;
  void started.then(() => { settled = true; }, () => { settled = true; });
  await turnsUntil(() => room.opened, "the room opened");
  t.mock.timers.tick(9_999);
  await turnsUntil(() => true, "a turn");
  assert.deepEqual([settled, preview.state()], [false, { on: false, starting: true }]);
  // Past the wait, still not open: not a link anyone can use yet, so it is not given (nor copied) and the row says so.
  t.mock.timers.tick(1);
  await assert.rejects(started, refusedWith(504));
  assert.equal(states.some((state) => state.on), false, "the link never showed as on (never \"Waiting for customer\")");
  assert.deepEqual([preview.state(), room.closed, offs], [{ on: false }, true, [token]]);
  assert.deepEqual(Object.keys(JSON.parse(kept.get("native-site-editor:preview-links")!)), []);
});

test("serving whose room is not open after 10 s says it reconnects until the room is back", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { room, serve } = roomNeverReady();
  const drops: boolean[] = [];
  let served: { close(): void; late?: boolean } | undefined;
  void serve({ address: "/api/live/preview?token=x", key: {} as CryptoKey, files: async () => undefined, start: () => "/", closed: () => undefined, dropped: (down) => drops.push(down) })
    .then((value) => { served = value; });
  await turnsUntil(() => room.opened, "the room opened");
  t.mock.timers.tick(10_000);
  await turnsUntil(() => served !== undefined, "serving back after the wait");
  assert.deepEqual([served?.late, drops], [true, [true]]);
  room.options!.onKey!();
  assert.deepEqual(drops, [true, false]);
  served!.close();
});

test("serving whose room key comes just as the wait ends counts as in, never as reconnecting", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { room, serve } = roomNeverReady();
  const drops: boolean[] = [];
  let served: { close(): void; late?: boolean } | undefined;
  void serve({ address: "/api/live/preview?token=x", key: {} as CryptoKey, files: async () => undefined, start: () => "/", closed: () => undefined, dropped: (down) => drops.push(down) })
    .then((value) => { served = value; });
  await turnsUntil(() => room.opened, "the room opened");
  t.mock.timers.tick(10_000);
  room.options!.onKey!();
  await turnsUntil(() => served !== undefined, "serving back after the wait");
  assert.deepEqual([served?.late, drops], [false, [false]]);
  served!.close();
});

test("a kept link whose room is still not open after 10 s shows as reconnecting until the room is back", async (t) => {
  const kept = storage();
  const workspace = { repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" };
  const link = `https://previews.example/s/bakery-${token}/#k=${"A".repeat(43)}`;
  kept.set("native-site-editor:preview-links", JSON.stringify({
    [JSON.stringify(["lex", "lex/bakery", "main"])]: { token, host: "f".repeat(64), key: "A".repeat(43), ends: Date.now() + 86_400_000, link },
  }));
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const { room, serve } = roomNeverReady();
  const preview = createPreviewShare({ workspace: () => workspace, enabled: () => true, files: async () => undefined, start: () => "/", serve });
  preview.sync();
  await turnsUntil(() => room.opened, "the room opened");
  t.mock.timers.tick(10_000);
  await turnsUntil(() => (preview.state() as { reconnecting?: true }).reconnecting === true, "the link shown as reconnecting");
  assert.deepEqual([preview.state().on, room.closed], [true, false]);
  room.options!.onKey!();
  const back = preview.state();
  assert.deepEqual([back.on, back.on && back.link, back.on && back.reconnecting], [true, link, undefined]);
});

test("a start overtaken by a newer serving whose own room then fails reports the newer serving's link, not a failure", async () => {
  const { preview, serves, release, show } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  show("other");
  show();
  await until(() => serves.length === 2, "the kept link served again");
  const state = preview.state();
  assert.equal(state.on, true);
  // The overtaken serving's room is refused: no longer the current one, so it changes nothing.
  serves[0].ports.closed(410);
  release();
  assert.equal(await started, state.on ? state.link : undefined);
  assert.deepEqual(preview.state(), state);
});

test("a start whose room failed and that a newer start then overtook leaves the failure unsaid and the newer link on", async () => {
  const { preview, serves, release } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  serves[0].ports.closed(410);
  const newer = await preview.start();
  release();
  assert.equal(await started, undefined);
  const now = preview.state();
  assert.deepEqual([now.on, now.on && now.link], [true, newer]);
});

test("a start whose room failed after another project opened leaves the failure unsaid and that project's state alone", async () => {
  const { preview, serves, release, show } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  serves[0].ports.closed(401);
  show("other");
  release();
  assert.equal(await started, undefined);
  assert.deepEqual(preview.state(), { on: false });
});

test("a start still serving when the project changes and comes back reports the link the newer serving holds", async () => {
  const { preview, serves, release, show } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  show("other");
  show();
  await until(() => serves.length === 2, "the kept link served again");
  const state = preview.state();
  assert.equal(state.on, true);
  release();
  assert.equal(await started, state.on ? state.link : undefined);
  assert.deepEqual([preview.state(), serves.map((serve) => serve.open)], [state, [false, true]]);
});

test("a start still serving when the link it was served again by is being turned off reports no link", async () => {
  const { preview, serves, release, show, holdOff, turnedOff } = heldStart();
  const started = preview.start();
  await until(() => serves.length === 1, "the first serving");
  show("other");
  show();
  await until(() => serves.length === 2, "the kept link served again");
  holdOff();
  const stopped = preview.stop();
  assert.equal((preview.state() as { stopping?: true }).stopping, true);
  release();
  assert.equal(await started, undefined);
  turnedOff();
  await stopped;
  assert.deepEqual(preview.state(), { on: false });
});

test("whatever await of Share preview's start a project switch and a turn-off land at, the link ends off", async () => {
  const points = await forEachAwait((race) => {
    storage();
    const bakery = { repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" };
    let shown = bakery;
    const preview = createPreviewShare({
      workspace: () => shown, enabled: () => true, files: async () => undefined, start: () => "/",
      mint: race.port("mint", async () => ({ token, host: "f".repeat(64), link: `https://previews.example/s/bakery-${token}/`, ends: Date.now() + 86_400_000 })),
      off: race.port("off", async () => undefined),
      serve: race.port("serve", async () => ({ close: () => undefined })),
    });
    const show = (repo: string) => { shown = { ...bakery, repo }; preview.sync(); };
    return { preview, show, done: preview.start() };
  }, async ({ preview, show }) => {
    show("lex/other");
    show("lex/bakery");
    await preview.stop();
  }, async ({ preview, done }) => {
    const link = await done;
    assert.equal(preview.state().on, false);
    assert.equal(link, undefined);
  });
  assert.equal(points, 2);
});

test("serving tells how many visitors are in, and when its room drops and is back", async () => {
  const counts: number[] = [], drops: boolean[] = [];
  let options!: LiveRoomOptions;
  const served = await servePreview({
    address: "/api/live/preview?token=x", key: {} as CryptoKey, files: async () => undefined, start: () => "/", closed: () => undefined,
    visitors: (count) => counts.push(count), dropped: (down) => drops.push(down),
    open: (given: LiveRoomOptions) => {
      options = given;
      return { send: async () => true, close: () => undefined, ready: async () => undefined, setPresence: () => undefined, peers: () => new Map() } satisfies LiveRoom;
    },
    every: () => () => undefined,
  });
  options.onMembers!(new Map([["a".repeat(32), "editor"], ["c".repeat(32), "guest"], ["d".repeat(32), "guest"]]));
  options.onDropped!();
  options.onKey!();
  options.onMembers!(new Map([["c".repeat(32), "guest"]]));
  assert.deepEqual([counts, drops], [[2, 1], [true, false]]);
  served.close();
});

test("a browser that refuses to keep the link still turns it off on the server", async () => {
  Object.assign(globalThis, { localStorage: { getItem: () => null, setItem: () => { throw new Error("QuotaExceededError"); } } });
  const offs: string[] = [];
  const preview = createPreviewShare({
    workspace: () => ({ repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" }), enabled: () => true, files: async () => undefined, start: () => "/",
    mint: async () => ({ token, host: "f".repeat(64), link: `https://previews.example/s/bakery-${token}/`, ends: Date.now() + 86_400_000 }),
    off: async (repo, link) => { offs.push(`${repo}:${link.token}`); },
    serve: async () => ({ close: () => undefined }),
  });
  assert.match(await preview.start() ?? "", /#k=/);
  await preview.stop();
  assert.deepEqual([offs, preview.state()], [[`lex/bakery:${token}`], { on: false }]);
});

test("Share preview stays out without a preview Worker or a sign-in, and says why it could not make a link", async () => {
  storage();
  const refusing = createPreviewShare({
    workspace: () => ({ repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" }), enabled: () => true, files: async () => undefined, start: () => "/",
    mint: async () => { throw new PreviewRefused("Connect GitHub to share a preview.", 401); },
  });
  await assert.rejects(refusing.start(), (error: unknown) => error instanceof PreviewRefused && error.status === 401);
  assert.deepEqual(refusing.state(), { on: false });
  const off = createPreviewShare({ workspace: () => ({ repo: "lex/bakery", branch: "main", site: "bakery", host: "lex" }), enabled: () => false, files: async () => undefined, start: () => "/" });
  assert.equal(off.available(), false);
  assert.equal(await off.start(), undefined);
  const signedOut = createPreviewShare({ workspace: () => ({ repo: "lex/bakery", branch: "main", site: "bakery", host: "" }), enabled: () => true, files: async () => undefined, start: () => "/" });
  assert.equal(signedOut.available(), false);
});

test("a file lookup that fails answers the waiting visitors at once with 502, not their own time limit (TOOLS-264 B2)", async () => {
  let failing = true;
  const site = siteFiles({ "index.html": "<h1>Fresh bread</h1>" });
  const room = await serving(() => { if (failing) throw new Error("storage went away"); return site; });
  await room.get("/");
  assert.deepEqual(room.sent.map(message => message.t === "file" && { status: message.status, path: message.path, to: message.to }), [{ status: 502, path: "/", to: [ME] }]);
  failing = false; room.sent.length = 0;
  await room.get("/");
  assert.equal((room.sent[0] as Extract<HostMessage, { t: "file" }>).status, 200, "the next ask is made anew");
});
