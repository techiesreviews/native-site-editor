// A release note can reuse the previous dev result only when the full suite
// actually ran. A successful workflow alone can also mean every test skipped.
import { execFileSync } from "node:child_process";
import { appendFileSync } from "node:fs";

const repository = "techiesreviews/native-site-editor";
const note = "docs/NATIVE-PROJECT.md";

export function onlyReleaseNote(before, after) {
  const git = (...args) => execFileSync("git", args, { encoding: "utf8" });
  git("merge-base", "--is-ancestor", before, after);
  const names = git("diff", "--no-renames", "--name-only", "-z", before, after);
  if (names !== note + "\0") return false;
  // Include reverted code and side branches even if a merge kept the old code.
  return !git("rev-list", "--full-history", "-1", before + ".." + after, "--", ".", ":(exclude)" + note);
}

// This public repository needs no token or extra Actions permissions.
async function read(path) {
  const response = await fetch("https://api.github.com/repos/" + repository + "/actions/" + path,
    { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error("Cannot verify browser run");
  return response.json();
}

export async function previousFullRun({ event, ref, before, after }, onlyNote = onlyReleaseNote, get = read) {
  if (event !== "push" || ref !== "refs/heads/dev") return;
  if (![before, after].every(sha => /^[0-9a-f]{40}$/.test(sha) && !/^0+$/.test(sha))) return;
  try {
    if (!onlyNote(before, after)) return;
    const { workflow_runs } = await get("workflows/browser-tests.yml/runs?branch=dev&event=push&head_sha=" + before);
    if (workflow_runs.length !== 1) return;
    const [run] = workflow_runs;
    const green = item => item.status === "completed" && item.conclusion === "success";
    if (!green(run) || run.head_sha !== before || run.head_branch !== "dev" || run.event !== "push" || !Number.isSafeInteger(run.id)) return;
    const { jobs } = await get("runs/" + run.id + "/jobs");
    const required = [...Array.from({ length: 8 }, (_, i) => "test (" + (i + 1) + ")"),
      "tagged (actual)", "tagged (native-static)", "report"];
    if (required.every(name => jobs.some(job => job.name === name && green(job)))) return run.id;
  } catch {
    console.log("Could not verify the previous full run. Running all browser tests.");
  }
}

if (import.meta.main) {
  const { BEFORE, GITHUB_SHA, GITHUB_EVENT_NAME, GITHUB_REF, GITHUB_OUTPUT, GITHUB_STEP_SUMMARY } = process.env;
  const id = await previousFullRun({ event: GITHUB_EVENT_NAME, ref: GITHUB_REF, before: BEFORE, after: GITHUB_SHA });
  if (id) {
    const link = "https://github.com/" + repository + "/actions/runs/" + id;
    const message = "Browser tests skipped. Only the release note changed. [Previous full run " + id + "](" + link + ") passed for " + BEFORE + ".";
    console.log(message);
    appendFileSync(GITHUB_STEP_SUMMARY, message + "\n");
    appendFileSync(GITHUB_OUTPUT, "skip=true\n");
  }
}
