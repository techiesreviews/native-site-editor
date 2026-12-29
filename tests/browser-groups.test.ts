import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { browserGroups, fileFilters, listBrowserTests, recordedSeconds } from "../scripts/browser-groups.mjs";

type Listing = { config: { rootDir: string }; suites: { file: string }[]; errors: unknown[] };
const listing = (files: string[]): Listing => ({
  config: { rootDir: resolve("tests") }, suites: files.map(file => ({ file })), errors: [],
});

test("the eight GitHub groups select every Playwright file exactly once", () => {
  const report: Listing = listBrowserTests();
  const files = [...new Set(report.suites.map(suite => suite.file))];
  const groups = browserGroups(report);
  assert.equal(groups.length, 8);
  assert.deepEqual(groups.flat().sort(), files.sort());
  for (const group of groups) {
    // Playwright reads /pattern/ as a case-sensitive file filter.
    const filters = fileFilters(group, report.config.rootDir).map((filter: string) => new RegExp(filter.slice(1, -1)));
    assert.deepEqual(files.filter(file => filters.some((filter: RegExp) => filter.test(resolve(report.config.rootDir, file)))).sort(), group);
  }
  const workflow = readFileSync(".github/workflows/browser-tests.yml", "utf8");
  assert.match(workflow, /node scripts\/browser-groups.mjs \$\{\{ matrix.shard \}\}/);
  assert.match(workflow, /PLAYWRIGHT_BLOB_OUTPUT_NAME: report-\$\{\{ matrix.shard \}\}.zip/);
});

test("new projects, custom names and files shared across projects run in one group each", () => {
  const files = Array.from({ length: 16 }, (_, i) => "other/" + i + ".check.js");
  files.push("../new/A+b.ts", "../new/a+b.ts");
  const times = { "other/3.check.js": 600, "other/1.check.js": 10, "other/2.check.js": 10 };
  const report = listing([...files, files[3]]);
  const groups = browserGroups(report, times);
  assert.deepEqual(groups[0], [files[3]]);
  assert.deepEqual(groups.flat().sort(), files.sort());
  assert.deepEqual(browserGroups(listing(files.reverse()), times), groups);
  const [filter] = fileFilters(["../new/A+b.ts"], report.config.rootDir);
  const pattern = new RegExp(filter.slice(1, -1));
  assert.match(resolve("new/A+b.ts"), pattern);
  assert.doesNotMatch(resolve("new/a+b.ts"), pattern);
  assert.doesNotMatch(resolve("new/Ab.ts"), pattern);
});

test("an empty or failed discovery and an empty group all stop the job", () => {
  assert.throws(() => browserGroups(listing([])), /eight nonempty/);
  assert.throws(() => browserGroups(listing(["one.spec.ts"])), /eight nonempty/);
  assert.throws(() => browserGroups({ ...listing([]), errors: [{ message: "failed" }] }), /Playwright/);
});

test("refresh sums nested times, keeps skipped files and rejects unrelated report paths", () => {
  const tests = [{ results: [{ duration: 2500 }] }];
  const report = { suites: [
    { file: "native-save/a.spec.ts", specs: [{ tests }], suites: [{ specs: [{ tests }] }] },
    { file: "native-preview/b.spec.ts", specs: [] },
  ] };
  const files = report.suites.map(suite => suite.file);
  assert.deepEqual(recordedSeconds(report, files), { "native-save/a.spec.ts": 5, "native-preview/b.spec.ts": 1 });
  assert.throws(() => recordedSeconds(report, files.map(file => "tests/" + file)), /match/);
});
