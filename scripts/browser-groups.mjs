// The eight default-fixture jobs use the same largest-first planner as kit specs.
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { resolve } from "node:path";
import { planShards } from "./agents/specs-affected.mjs";

const times = new URL("./browser-seconds.json", import.meta.url);
const cli = createRequire(import.meta.url).resolve("@playwright/test/cli");

// Both commands use every project and the same selection from playwright.config.ts.
export function listBrowserTests() {
  return JSON.parse(execFileSync(process.execPath, [cli, "test", "--list", "--reporter=json"],
    { encoding: "utf8", maxBuffer: 32 * 1024 * 1024 }));
}

export function browserGroups(report, seconds = JSON.parse(readFileSync(times, "utf8"))) {
  if (report.errors.length) throw new Error("Playwright could not list the full suite");
  const files = [...new Set(report.suites.map(suite => suite.file))];
  if (files.length < 8) throw new Error("Expected enough browser files for eight nonempty groups");
  const values = Object.values(seconds).sort((a, b) => a - b);
  const median = values[Math.floor(values.length / 2)] ?? 1;
  const weights = Object.fromEntries(files.map(file => [file, seconds[file] ?? median]));
  return planShards(files, 8, weights);
}

// Without the slashes Playwright makes its path expressions case-insensitive.
export function fileFilters(files, root) {
  return files.map(file => "/^" + RegExp.escape(resolve(root, file)) + "$/");
}

export function recordedSeconds(report, files) {
  function duration(suite) {
    const results = suite.specs.flatMap(spec => spec.tests.flatMap(test => test.results));
    return results.reduce((sum, result) => sum + result.duration, 0)
      + (suite.suites ?? []).reduce((sum, child) => sum + duration(child), 0);
  }
  const seconds = Object.fromEntries(report.suites.map(suite => [suite.file, Math.max(1, Math.round(duration(suite) / 1000))]).sort());
  if (files.filter(file => Object.hasOwn(seconds, file)).length <= files.length / 2)
    throw new Error("The report must match most files in the Playwright list");
  return seconds;
}

if (import.meta.main) {
  const group = process.argv[2];
  const report = listBrowserTests();
  const groups = browserGroups(report);
  if (group === "--refresh") {
    const seconds = recordedSeconds(JSON.parse(readFileSync(process.argv[3], "utf8")), groups.flat());
    writeFileSync(times, JSON.stringify(seconds, null, 2) + "\n");
  } else {
    const files = groups[Number(group) - 1];
    if (!files?.length) throw new Error("Expected a browser group from 1 to 8");
    execFileSync(process.execPath, [cli, "test", "--reporter=list,blob", ...fileFilters(files, report.config.rootDir)], { stdio: "inherit" });
  }
}
