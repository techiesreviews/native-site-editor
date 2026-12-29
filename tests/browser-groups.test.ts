import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { browserGroups, fileFilters, recordedSeconds } from "../scripts/browser-groups.mjs";

test("the eight GitHub groups select every browser spec exactly once", () => {
  const specs = execFileSync("git", ["ls-files", "tests/native-save/*.spec.ts", "tests/native-preview/*.spec.ts"], { encoding: "utf8" }).trim().split("\n");
  const groups = browserGroups();
  assert.equal(groups.length, 8);
  assert.deepEqual(groups.flat().sort(), specs.sort());
  for (const group of groups) {
    const filters = fileFilters(group).map((filter: string) => new RegExp(filter, "i"));
    assert.deepEqual(specs.filter(file => filters.some((filter: RegExp) => filter.test("/checkout/" + file))), group);
  }
  const workflow = readFileSync(".github/workflows/browser-tests.yml", "utf8");
  assert.match(workflow, /node scripts\/browser-groups.mjs \$\{\{ matrix.shard \}\}/);
  assert.match(workflow, /PLAYWRIGHT_BLOB_OUTPUT_NAME: report-\$\{\{ matrix.shard \}\}.zip/);
});

test("unknown specs still run, and a long file gets a group to itself", () => {
  const files = Array.from({ length: 16 }, (_, i) => "tests/native-save/" + i + ".spec.ts");
  const times = { "native-save/3.spec.ts": 600, "native-save/1.spec.ts": 10, "native-save/2.spec.ts": 10 };
  const groups = browserGroups(files, times);
  assert.deepEqual(groups[0], [files[3]]);
  assert.deepEqual(groups.flat().sort(), files.sort());
  assert.deepEqual(browserGroups(files.reverse(), times), groups);
  const [filter] = fileFilters(["tests/native-save/a+b.spec.ts"]);
  assert.match("/repo/tests/native-save/a+b.spec.ts", new RegExp(filter));
  assert.doesNotMatch("/repo/tests/native-save/ab.spec.ts", new RegExp(filter));
});

test("refresh sums nested test times per file and keeps skipped files", () => {
  const tests = [{ results: [{ duration: 2500 }] }];
  assert.deepEqual(recordedSeconds({ suites: [
    { file: "native-save/a.spec.ts", specs: [{ tests }], suites: [{ specs: [{ tests }] }] },
    { file: "native-preview/b.spec.ts", specs: [] },
  ] }), { "native-save/a.spec.ts": 5, "native-preview/b.spec.ts": 1 });
});
