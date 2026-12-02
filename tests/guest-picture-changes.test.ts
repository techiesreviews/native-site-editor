import assert from "node:assert/strict";
import { test } from "node:test";
import { createGuestPictureChanges, type GuestPictureChangesPorts, type GuestTarget } from "../src/guest-picture-changes";
import { GUEST_NOT_KEPT, GUEST_OTHER_PAGE, GUEST_UPLOAD_BYTES, type GuestChange } from "../src/guest-changes";
import type { GuestMessage } from "../src/live-session";
import { forEachAwait, type AwaitRace } from "./support/await-race";

const target: GuestTarget = { path: "index.html", node: [0, 1, 0, 1] };
const key = (at: GuestTarget) => `${at.path}#${at.node.join(".")}`;
const tag = '<img src="images/bread.jpg" alt="">';
const square = { shape: "square" as const, focus: { x: 20, y: 30 }, cut: { turn: 0 as const, zoom: 1, rect: { x: 0, y: 0, w: 1, h: 1 } } };
const photo = () => new File(["photo"], "new.png", { type: "image/png" });

/** A guest's bar as these changes see it: render 4 on show, the picture at `target` selected on Lex's page, and each
 * wait (reading a file, Lex's sources, his answer) wrapped for the race when one is given. */
function fixture(race?: AwaitRace) {
  const state = { seen: 4, page: "index.html", selected: key(target), closed: false, cancelled: false, tag, picture: "images/bread.jpg", why: undefined as string | undefined };
  const sent: GuestMessage[] = [], changes: { change: GuestChange; on: number }[] = [], waits: string[] = [];
  const wait = <Args extends unknown[], Value>(name: string, work: (...args: Args) => Promise<Value>) => {
    const counted = (...args: Args) => { waits.push(name); return work(...args); };
    return race ? race.port(name, counted) : counted;
  };
  const still = (at: GuestTarget) => !state.closed && state.selected === key(at) && state.page === at.path;
  const ports = {
    send: message => { sent.push(message); },
    write: wait("write", async (change: GuestChange, on: number) => { changes.push({ change, on }); return state.why; }),
    read: wait("read", async (file: File) => Buffer.from(await file.arrayBuffer()).toString("base64")),
    tag: wait("tag", async () => state.tag),
    picture: wait("picture", async () => state.picture),
    seen: () => state.seen,
    page: () => state.page,
    closed: () => state.closed,
    still,
    stale: at => state.page !== at.path ? GUEST_OTHER_PAGE : still(at) ? undefined : GUEST_NOT_KEPT,
  } satisfies GuestPictureChangesPorts;
  return { pictures: createGuestPictureChanges(ports), state, sent, changes, waits };
}
type Fixture = ReturnType<typeof fixture>;

/** What happens while a change waits: a new render, the picker's Cancel, the session's end, Lex moving to another page,
 * or the guest selecting something else. */
const disturbances = {
  render: (f: Fixture) => { f.state.seen++; },
  cancel: (f: Fixture) => { f.state.cancelled = true; },
  close: (f: Fixture) => { f.state.closed = true; },
  page: (f: Fixture) => { f.state.page = "menu.html"; },
  selection: (f: Fixture) => { f.state.selected = "index.html#0.1.0.0"; },
};
type Disturbance = keyof typeof disturbances;

/** Races `change` at each of its waits against `disturbance`: every change and hold sent names the render it was made
 * on (never a newer one), and none is sent after the disturbance when it `letsGo` of the change. */
async function raceEach(disturbance: Disturbance, letsGo: boolean, change: (f: Fixture) => Promise<unknown>, on = 4) {
  return forEachAwait(race => {
    const f = fixture(race);
    if (on !== 4) f.state.seen = on;
    const run = { f, before: 0, done: change(f).catch((error: unknown) => error) };
    return run;
  }, run => {
    run.before = run.f.changes.length;
    disturbances[disturbance](run.f);
  }, run => {
    for (const { on: named } of run.f.changes) assert.equal(named, on, `${disturbance}: the change names the render it was made on`);
    for (const message of run.f.sent) if (message.t === "hold") assert.equal(message.seen, on, `${disturbance}: the hold names that render too`);
    if (letsGo) assert.equal(run.f.changes.length, run.before, `${disturbance}: nothing is sent once the change was let go`);
  });
}

test("a dropped photo names the render it was dropped on, and is not sent once the session ended or Lex moved on while it was read", async () => {
  const lets: Record<Disturbance, boolean> = { render: false, cancel: false, close: true, page: true, selection: false };
  for (const [disturbance, letsGo] of Object.entries(lets) as [Disturbance, boolean][]) {
    assert.equal(await raceEach(disturbance, letsGo, f => f.pictures.upload(target, photo(), f.state.seen)), 2, disturbance);
  }
});

test("Replace's own photo names the render it was chosen on, and is not sent once let go while it was read", async () => {
  for (const disturbance of Object.keys(disturbances) as Disturbance[]) {
    const letsGo = disturbance !== "render";
    assert.equal(await raceEach(disturbance, letsGo, f => f.pictures.choose(target, "new.png", photo(), () => f.state.cancelled)), 2, disturbance);
  }
});

test("Replace's site picture names the render it was chosen on, and is not sent once let go while Lex's page was read", async () => {
  for (const disturbance of Object.keys(disturbances) as Disturbance[]) {
    const letsGo = disturbance !== "render";
    assert.equal(await raceEach(disturbance, letsGo, f => f.pictures.choose(target, "images/cake.png", undefined, () => f.state.cancelled)), 2, disturbance);
  }
});

test("a crop names the newest render it proved the picture unchanged on, taken before that check, and is not sent once the session ended", async () => {
  // The popup opened on render 4; renders 5 and 6 came while it was open. The crop is kept when the guest selects
  // something else, or Lex moves to another page and so clears the selection (closing the popup is how it is kept),
  // so only the session's end lets it go.
  const lets: Record<Disturbance, boolean> = { render: false, cancel: false, close: true, page: false, selection: false };
  for (const [disturbance, letsGo] of Object.entries(lets) as [Disturbance, boolean][]) {
    assert.equal(await raceEach(disturbance, letsGo, f => f.pictures.crop(target, { seen: 4, tag }, square, true), 6), 2, disturbance);
  }
});

test("the image popup opens on the render noted before Lex's page was read, and not at all once the picture is let go meanwhile", async () => {
  for (const disturbance of Object.keys(disturbances) as Disturbance[]) {
    const letsGo = ["close", "page", "selection"].includes(disturbance);
    const points = await forEachAwait(race => {
      const f = fixture(race);
      const files = { "index.html": `<main>${tag}</main>` };
      const read = race.port("read", async () => files);
      const tagIn = race.port("tag", async (from: typeof files) => from["index.html"].includes(tag) ? tag : undefined);
      return { f, done: f.pictures.opening(target, read, tagIn) };
    }, run => { disturbances[disturbance](run.f); }, async run => {
      const opened = await run.done;
      if (letsGo) assert.equal(opened, undefined, `${disturbance}: the popup does not open`);
      else assert.deepEqual(opened && [opened.seen, opened.tag], [4, tag], `${disturbance}: it opens on the render noted first`);
    });
    assert.equal(points, 2, disturbance);
  }
  const bare = fixture();
  assert.equal(await bare.pictures.opening(target, async () => ({ "index.html": "<main></main>" }), async () => undefined), undefined, "no picture there");
  assert.equal(await bare.pictures.opening(target, async () => undefined, async () => tag), undefined, "no page read");
});

test("a crop on the render its popup opened on is sent at once; one whose picture changed since names that render, for Lex's tab to refuse", async () => {
  const f = fixture();
  assert.equal(await f.pictures.crop(target, { seen: 4, tag }, square, false), undefined);
  assert.deepEqual(f.waits, ["write"], "no read of Lex's page");
  assert.deepEqual(f.changes, [{ change: { kind: "crop", ...target, edit: square, recrop: false }, on: 4 }]);
  const replaced = fixture();
  replaced.state.seen = 6;
  replaced.state.tag = '<img src="images/cake.png" alt="">';
  await replaced.pictures.crop(target, { seen: 4, tag }, square, false);
  assert.deepEqual(replaced.changes.map(sent => sent.on), [4]);
  const moved = fixture();
  moved.state.seen = 6;
  moved.state.selected = "index.html#0.1.0.0";
  await moved.pictures.crop(target, { seen: 4, tag }, square, false);
  assert.deepEqual(moved.waits, ["write"], "a picture no longer selected keeps the render it opened on, unread");
  assert.deepEqual(moved.changes.map(sent => sent.on), [4]);
});

test("Replace's choice: the picture already there is no change; a refused one says why; a written one says so", async () => {
  const same = fixture();
  assert.equal(await same.pictures.choose(target, "images/bread.jpg", undefined, () => false), "kept");
  assert.deepEqual(same.changes, []);
  const refused = fixture();
  refused.state.why = "The picture changed before your change arrived.";
  await assert.rejects(refused.pictures.choose(target, "images/cake.png", undefined, () => false), { message: refused.state.why });
  const written = fixture();
  assert.equal(await written.pictures.choose(target, "images/cake.png", undefined, () => false), "written");
  assert.deepEqual(written.changes, [{ change: { kind: "picture", ...target, file: "images/cake.png" }, on: 4 }]);
  const gone = fixture();
  gone.state.selected = "index.html#0.1.0.0";
  await assert.rejects(gone.pictures.choose(target, "images/cake.png", undefined, () => false), { message: GUEST_NOT_KEPT });
  assert.deepEqual(gone.waits, [], "nothing is read for a picture no longer selected");
});

test("a photo that is not one, or too large, is refused on the guest's page, with no hold or bytes sent", async () => {
  const f = fixture();
  assert.equal(await f.pictures.upload(target, new File(["<svg/>"], "a.svg", { type: "image/svg+xml" })), "Only a photo can be added here.");
  const big = new File([new Uint8Array(GUEST_UPLOAD_BYTES + 1)], "big.jpg", { type: "image/jpeg" });
  assert.equal(await f.pictures.upload(target, big), `That picture is over ${GUEST_UPLOAD_BYTES / 1024 / 1024} MB.`);
  assert.equal(await f.pictures.upload(target, undefined), undefined);
  assert.deepEqual([f.sent, f.changes, f.waits], [[], [], []]);
  assert.equal(await f.pictures.upload(target, photo()), undefined);
  assert.deepEqual(f.sent, [{ t: "hold", seen: 4 }]);
  assert.deepEqual(f.changes, [{ change: { kind: "upload", ...target, name: "new.png", type: "image/png", data: Buffer.from("photo").toString("base64") }, on: 4 }]);
});
