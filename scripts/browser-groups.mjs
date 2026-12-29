// The eight default-fixture jobs use the same largest-first planner as kit specs.
import { execFileSync } from "node:child_process";
import { globSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { planShards } from "./agents/specs-affected.mjs";

const times = new URL("./browser-seconds.json", import.meta.url);
// Playwright's default testMatch in the two project folders.
const pattern = "tests/{native-save,native-preview}/**/*.@(spec|test).?(c|m)[jt]s?(x)";

export function browserGroups(files = globSync(pattern), seconds = JSON.parse(readFileSync(times, "utf8"))) {
  const values = Object.values(seconds).sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)] ?? 1;
  const weights = Object.fromEntries(files.map(file => [file, seconds[file.slice("tests/".length)] ?? median]));
  return planShards(files, 8, weights);
}

// Playwright accepts regular expressions against absolute paths. Anchor each
// file so that a similarly named spec in another group cannot match it.
export function fileFilters(files) {
  return files.map(file => RegExp.escape("/" + file) + "$");
}

export function recordedSeconds(report) {
  function duration(suite) {
    const results = suite.specs.flatMap(spec => spec.tests.flatMap(test => test.results));
    return results.reduce((sum, result) => sum + result.duration, 0)
      + (suite.suites ?? []).reduce((sum, child) => sum + duration(child), 0);
  }
  return Object.fromEntries(report.suites.map(suite => [suite.file, Math.max(1, Math.round(duration(suite) / 1000))]).sort());
}

if (import.meta.main) {
  const group = process.argv[2];
  if (group === "--refresh") {
    const seconds = recordedSeconds(JSON.parse(readFileSync(process.argv[3], "utf8")));
    if (!Object.keys(seconds).length) throw new Error("No browser files in the report");
    writeFileSync(times, JSON.stringify(seconds, null, 2) + "\n");
  } else {
    const files = browserGroups()[Number(group) - 1];
    if (!files?.length) throw new Error("Expected a browser group from 1 to 8");
    const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");
    execFileSync(process.execPath, [cli, "test", "--reporter=list,blob", ...fileFilters(files)], { stdio: "inherit" });
  }
}
