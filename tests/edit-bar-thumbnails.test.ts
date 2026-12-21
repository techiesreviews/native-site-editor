import assert from "node:assert/strict";
import { test } from "node:test";
import { createEditBarThumbnails, THUMBNAIL_WANT_MS } from "../src/edit-bar-thumbnails";

const settle = () => new Promise<void>((resolve) => setImmediate(resolve));

function fixture() {
  const requests: string[][] = [];
  let clock = 0;
  let nextId = 1;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const thumbnails = createEditBarThumbnails({
    request: (paths) => requests.push(paths),
    now: () => clock,
    setInterval: (fn, ms) => {
      const id = nextId++;
      timers.set(id, { fn, at: clock + ms });
      return id;
    },
    clearInterval: (timer) => { timers.delete(timer as number); },
  });
  return {
    thumbnails, requests, timers,
    advance(ms: number) {
      clock += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= clock) { timers.delete(id); timer.fn(); }
      }
    },
  };
}

test("edit bar thumbnails: a known copy answers without a request", async () => {
  const f = fixture();
  assert.equal(f.thumbnails.put("a.jpg", "data:image/png;base64,AAA"), true);
  assert.equal(await f.thumbnails.get("a.jpg"), "data:image/png;base64,AAA");
  assert.deepEqual(f.requests, []);
});

test("edit bar thumbnails: a miss asks once and opens when the copy arrives", async () => {
  const f = fixture();
  const pending = f.thumbnails.get("a.jpg");
  assert.deepEqual(f.requests, [["a.jpg"]]);
  await settle();
  assert.equal(f.thumbnails.put("a.jpg", "data:image/png;base64,AAA"), true);
  assert.equal(await pending, "data:image/png;base64,AAA");
  assert.equal(f.timers.size, 0);
});

test("edit bar thumbnails: a copy not yet come is not asked again within the wait", async () => {
  const f = fixture();
  f.thumbnails.want(["a.jpg", "b.jpg"]);
  f.advance(THUMBNAIL_WANT_MS - 1);
  f.thumbnails.want(["a.jpg"]);
  assert.deepEqual(f.requests, [["a.jpg", "b.jpg"]]);
  f.advance(1);
  f.thumbnails.want(["a.jpg"]);
  assert.deepEqual(f.requests, [["a.jpg", "b.jpg"], ["a.jpg"]]);
});

test("edit bar thumbnails: retry repeats the request for waiting tiles and stops when none wait", async () => {
  const f = fixture();
  const pending = f.thumbnails.get("a.jpg");
  assert.deepEqual(f.requests, [["a.jpg"]]);
  f.advance(THUMBNAIL_WANT_MS);
  assert.deepEqual(f.requests, [["a.jpg"], ["a.jpg"]]);
  await settle();
  f.thumbnails.put("a.jpg", "data:image/png;base64,AAA");
  assert.equal(await pending, "data:image/png;base64,AAA");
  assert.equal(f.timers.size, 0);
  f.advance(THUMBNAIL_WANT_MS * 2);
  assert.deepEqual(f.requests, [["a.jpg"], ["a.jpg"]]);
});

test("edit bar thumbnails: stop clears the timer and answers waiters with none", async () => {
  const f = fixture();
  const pending = f.thumbnails.get("a.jpg");
  assert.equal(f.timers.size, 1);
  f.thumbnails.stop();
  assert.equal(f.timers.size, 0);
  assert.equal(await pending, undefined);
  f.advance(THUMBNAIL_WANT_MS * 2);
  assert.deepEqual(f.requests, [["a.jpg"]]);
});

test("edit bar thumbnails: an address that is not an image is not kept", async () => {
  const f = fixture();
  const pending = f.thumbnails.get("a.jpg");
  assert.equal(f.thumbnails.put("a.jpg", "https://example.test/a.jpg"), false);
  assert.equal(f.timers.size, 1);
  assert.equal(f.thumbnails.put("a.jpg", "data:image/png;base64,AAA"), true);
  assert.equal(await pending, "data:image/png;base64,AAA");
});
