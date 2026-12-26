import { test } from "node:test";
import assert from "node:assert/strict";
import { createHistoryController, type HistoryContext, type HistoryPorts } from "../src/controllers/history-controller.ts";
import type { createCommitHistory } from "../src/components/commit-history.ts";
import { AccountChanged } from "../src/account-writes.ts";
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
function fixture(empty = false) {
  let path = "index.html", draft = false;
  let revision = 1, opened = false, destroyed = 0, mounted = 0, unsubscribed = 0, restored = 0, viewed = 0, files = 0;
  let resize: (() => void) | undefined;
  const style = { top: "", right: "", left: "" } as CSSStyleDeclaration;
  // eslint-disable-next-line no-restricted-syntax -- The panel fake models popover state and placement; it cannot implement DOM matches type-guard overloads.
  const panel = { style, matches: () => opened, hidePopover: () => { opened = false; }, showPopover: () => { opened = true; }, replaceChildren: () => { mounted++; }, getBoundingClientRect: () => ({ width: 300 } as DOMRect) } as unknown as HTMLElement;
  let anchor = { getBoundingClientRect: () => ({ bottom: 40, right: 700 }) } as HTMLElement;
  const skipped: { path: string; result: import("../shared/types.ts").RestoreResult; hasDraft: boolean }[] = [];
  const options: Parameters<typeof createCommitHistory>[0][] = [], errors: unknown[] = [];
  const loads: ReturnType<typeof deferred<Awaited<ReturnType<HistoryPorts["loadHistory"]>>>>[] = [];
  const module = { createCommitHistory: (value: Parameters<typeof createCommitHistory>[0]) => { options.push(value); return { root: {} as HTMLElement, destroy: () => { destroyed++; }, mark: () => {}, refresh: () => {} }; } } satisfies Awaited<ReturnType<HistoryPorts["loadHistory"]>>;
  const controller = createHistoryController({
    capture: () => { const own = revision, file = path; return { key: `${own}`, account: "lex", repo: "lex/site", branch: "main", path: file, empty, isCurrent: site => own === revision && (site || file === path), hasDraft: () => draft, viewing: () => "commit" } satisfies HistoryContext; },
    panel: () => panel, anchor: () => anchor, loadHistory: () => { const load = deferred<typeof module>(); loads.push(load); return load.promise; },
    emptyMessage: () => ({} as HTMLElement), viewport: () => ({ width: 800, height: 600 }),
    onResize: callback => { resize = callback; return () => { resize = undefined; unsubscribed++; }; },
    openFile: () => { files++; }, view: () => { viewed++; }, restored: async () => { restored++; }, restoreSkipped: (path, result, hasDraft) => { skipped.push({ path, result, hasDraft }); }, expired: () => {}, onError: error => { errors.push(error); },
  });
  return { controller, loads, options, errors, skipped, style, load: (index = 0) => loads[index].resolve(module), change: () => { revision++; }, replaceAnchor: () => { anchor = { getBoundingClientRect: () => ({ bottom: 80, right: 600 }) } as HTMLElement; }, navigate: () => { path = "other.html"; }, edit: () => { draft = true; }, resize: () => resize?.(), counters: () => ({ opened, destroyed, mounted, unsubscribed, restored, viewed, files }) };
}

test("same-target loads deduplicate and preserve bounded placement and resize teardown", async () => {
  const f = fixture(), first = f.controller.open(); assert.equal(f.controller.open(), first);
  f.load(); await first;
  assert.equal(f.options.length, 1); assert.equal(f.counters().opened, true);
  assert.equal(f.style.top, "46px"); assert.equal(f.style.right, "100px");
  f.resize(); f.controller.destroy();
  assert.equal(f.counters().destroyed, 1); assert.equal(f.counters().unsubscribed, 1); assert.equal(f.counters().opened, false);
});

test("destroy refuses a late mount and an old finalizer cannot clear a restarted load", async () => {
  const f = fixture(), first = f.controller.open(); f.controller.destroy();
  const second = f.controller.open(); f.load(); await first;
  assert.equal(f.options.length, 0); assert.equal(f.controller.open(), second);
  f.load(1); await second; assert.equal(f.options.length, 1); f.controller.destroy();
});

test("navigation during loading refuses the captured target", async () => {
  const f = fixture(), first = f.controller.open(); f.change(); f.load(); await first;
  assert.equal(f.options.length, 0); assert.equal(f.counters().mounted, 0);
});

test("empty repository mounts its message without creating request UI", async () => {
  const f = fixture(true), first = f.controller.open(); f.load(); await first;
  assert.equal(f.options.length, 0); assert.equal(f.counters().mounted, 1); assert.equal(f.counters().opened, true);
  f.controller.destroy();
});

test("stale request callbacks cannot view, open, restore or switch scope", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  const options = f.options[0]; f.change();
  assert.equal(options.isCurrent(), false); assert.equal(options.hasDraft(), false); assert.equal(options.viewing(), undefined);
  options.onView({} as never, "head", false); options.onOpenFile("file.html", {} as never, "head");
  await options.onRestored({} as never); options.onScope("site");
  assert.equal(f.counters().viewed, 0); assert.equal(f.counters().files, 0); assert.equal(f.counters().restored, 0); assert.equal(f.loads.length, 1);
  f.controller.destroy();
});

test("scope switch rebuilds once and rejects the previous instance callbacks", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  const previous = f.options[0]; previous.onScope("site");
  f.load(1); await new Promise<void>(resolve => setImmediate(resolve));
  assert.equal(f.options[1].scope, "site"); assert.equal(f.counters().destroyed, 1); assert.equal(previous.isCurrent(), false);
  previous.onView({} as never, "head", false); assert.equal(f.counters().viewed, 0);
  f.controller.destroy();
});


test("site History survives toolbar replacement and cross-file navigation", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  f.options[0].onScope("site"); f.load(1); await new Promise<void>(resolve => setImmediate(resolve));
  const site = f.options[1]; site.onOpenFile("other.html", {} as never, "head");
  f.navigate(); f.replaceAnchor();
  assert.equal(site.isCurrent(), true);
  site.onOpenFile("third.html", {} as never, "head");
  assert.equal(f.counters().files, 2);
  f.controller.position(); assert.equal(f.style.top, "86px");
  f.change(); assert.equal(site.isCurrent(), false);
});

test("file History survives a toolbar remount but refuses another file", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  f.replaceAnchor(); assert.equal(f.options[0].isCurrent(), true);
  f.navigate(); assert.equal(f.options[0].isCurrent(), false);
});

test("closing hides presentation while accepted restore retains file completion ownership", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  const options = f.options[0];
  const toggle = f.controller.open(); f.load(1); await toggle;
  assert.equal(options.isCurrent(), false);
  assert.equal(options.isRestoreCurrent?.(), true);
  await options.onRestored({} as never); assert.equal(f.counters().restored, 1);
  assert.equal(f.counters().opened, false);
  f.navigate(); assert.equal(options.isRestoreCurrent?.(), false);
  await options.onRestored({} as never); assert.equal(f.counters().restored, 1);
});

test("disposed or replaced workspace refuses accepted restore completion", async () => {
  for (const invalidate of ["destroy", "workspace"] as const) {
    const f = fixture(), first = f.controller.open(); f.load(); await first;
    const options = f.options[0];
    if (invalidate === "destroy") f.controller.destroy(); else f.change();
    assert.equal(options.isRestoreCurrent?.(), false);
    await options.onRestored({} as never); assert.equal(f.counters().restored, 0);
  }
});


test("a draft made while a restore waits refuses completion on that source", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  const options = f.options[0]; f.controller.close(); f.edit();
  assert.equal(options.isRestoreCurrent?.(), false);
  await options.onRestored({} as never); assert.equal(f.counters().restored, 0);
});

test("reopening History does not revive callbacks from the closed presentation", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  const previous = f.options[0]; f.controller.close();
  const next = f.controller.open(); f.load(1); await next;
  assert.equal(previous.isCurrent(), false); assert.equal(previous.isRestoreCurrent?.(), false);
  assert.equal(f.options[1].isCurrent(), true);
});


test("skipped accepted restores report within the same workspace after remount, draft or file navigation", async () => {
  for (const invalidate of ["remount", "draft", "file"] as const) {
    const f = fixture(), first = f.controller.open(); f.load(); await first;
    const options = f.options[0];
    if (invalidate === "remount") {
      options.onScope("site"); f.load(1); await new Promise<void>(resolve => setImmediate(resolve));
    } else if (invalidate === "draft") f.edit();
    else f.navigate();
    assert.equal(options.isRestoreCurrent?.(), false);
    const result = { commit: "restored-head", branch: "main", url: "https://example.test/commit", unchanged: false };
    options.onRestoreSkipped(result);
    assert.deepEqual(f.skipped, [{ path: "index.html", result, hasDraft: invalidate === "draft" }]);
    assert.equal(f.counters().restored, 0);
  }
});

test("skipped restore feedback rejects another workspace and preserves unchanged result semantics", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  const options = f.options[0]; f.controller.destroy();
  const result = { commit: "same-head", branch: "main", url: "https://example.test/commit", unchanged: true };
  options.onRestoreSkipped(result);
  assert.equal(f.skipped[0].result, result);
  assert.equal(f.skipped[0].result.unchanged, true);
  f.change(); options.onRestoreSkipped(result);
  assert.equal(f.skipped.length, 1);
  assert.equal(f.counters().restored, 0);
});

test("a restore refused for another account closes the panel, so the notice with the way back is in view", async () => {
  const f = fixture(), first = f.controller.open(); f.load(); await first;
  assert.equal(f.options[0].account, "lex");
  const refused = new AccountChanged("Another account is signed in.", "lex");
  f.options[0].onAccountChanged(refused);
  assert.deepEqual(f.errors, [refused]); assert.equal(f.counters().opened, false);
  f.controller.destroy();
});
