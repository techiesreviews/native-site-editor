// The full browser suite (browser-tests.yml) also runs on dev, not only on
// main's nightly schedule, and every run lists its failures on the run page.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const workflow = readFileSync(".github/workflows/browser-tests.yml", "utf8");
const triggers = workflow.match(/^on:\n((?: {2}.*\n|\s*\n)+)/m)?.[1] ?? "";

test("the full suite runs on pushes to dev, besides the schedule and Run workflow", () => {
  assert.match(triggers, /^ {2}push:\n {4}branches: \[dev\]$/m);
  assert.match(triggers, /^ {2}schedule:$/m);
  assert.match(triggers, /^ {2}workflow_dispatch:$/m);
});

test("a newer run on dev never cancels the dev run in progress", () => {
  assert.match(workflow, /^ {2}cancel-in-progress: \$\{\{ github\.ref != 'refs\/heads\/dev' \}\}$/m);
});

test("the report job lists every failure, known flaky ones labeled, in the run summary", () => {
  const report = workflow.slice(workflow.indexOf("\n  report:\n"));
  assert.match(report, /merge-reports --reporter=json \.\/all-blob-reports > results\.json/);
  assert.match(report, /- name: List the failures in the run summary\n {8}continue-on-error: true\n/);
  assert.match(report, /node scripts\/agents\/suite-summary\.mjs results\.json[^\n]*\n[\s\S]*>> "\$GITHUB_STEP_SUMMARY"/);
});

test("the preview waits for successful unit and smoke jobs before it can deploy", () => {
  const preview = readFileSync(".github/workflows/deploy-preview.yml", "utf8");
  const jobs = Object.fromEntries(preview.split("\njobs:\n")[1].trimEnd().split(/\n(?=  \w+:\n)/).map(job => [job.trim().split(":")[0], job]));
  for (const name of ["unit", "smoke"]) {
    assert.ok(jobs[name], name);
    assert.doesNotMatch(jobs[name], /needs:|continue-on-error|wrangler deploy|secrets\./);
    assert.match(jobs[name], /npx playwright install chromium-headless-shell/);
  }
  for (const command of ["npm run check", "npm test", "npm run lint", "npm run test:budget"]) {
    assert.ok(jobs.unit.includes("run: " + command));
  }
  assert.match(jobs.smoke, /run: npm run test:browser:smoke /);
  assert.match(jobs.deploy, /needs: \[unit, smoke\]/);
  assert.match(jobs.deploy, /if: github\.repository == 'techiesreviews\/native-site-editor' && needs\.unit\.result == 'success' && needs\.smoke\.result == 'success'$/m);
  assert.match(jobs.deploy, /git fetch .*origin main:refs\/remotes\/origin\/main[\s\S]+wrangler deploy --config wrangler.preview.jsonc/);
});
