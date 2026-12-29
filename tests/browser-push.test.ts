import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import { onlyReleaseNote, previousFullRun } from "../scripts/browser-push.mjs";

const before = "a".repeat(40), after = "b".repeat(40);
const push = { event: "push", ref: "refs/heads/dev", before, after };
type Result = { status: string; conclusion: string };
type Run = Result & { id: number; head_sha: string; head_branch: string; event: string };
type Job = Result & { name: string };
type Reader = (path: string) => Promise<{ jobs: Job[] } | { workflow_runs: Run[] }>;
const run: Run = { id: 123, head_sha: before, head_branch: "dev", event: "push", status: "completed", conclusion: "success" };
const jobs: Job[] = [...Array.from({ length: 8 }, (_, i) => "test (" + (i + 1) + ")"), "tagged (actual)", "tagged (native-static)", "report"]
  .map(name => ({ name, conclusion: "success", status: "completed" }));
const read: Reader = async path => path.includes("/jobs") ? { jobs } : { workflow_runs: [run] };
const docs = () => true;

test("a docs push can name a prior green full dev run for the exact previous commit", async () => {
  const calls: string[] = [];
  const result = await previousFullRun(push, (base: string, head: string) => base === before && head === after, async (path: string) => {
    calls.push(path);
    return read(path);
  });
  assert.equal(result, 123);
  assert.match(calls[0], new RegExp("workflows/browser-tests.yml/runs.*head_sha=" + before));
  assert.match(calls[1], /runs\/123\/jobs/);
});

test("manual, nightly, mixed, new and unknown pushes run everything", async () => {
  for (const change of [{ event: "schedule" }, { event: "workflow_dispatch" }, { ref: "refs/heads/main" },
    { before: "0".repeat(40) }, { before: "" }, { after: "unknown" }]) {
    assert.equal(await previousFullRun({ ...push, ...change }, docs, read), undefined);
  }
  assert.equal(await previousFullRun(push, () => false, read), undefined);
  assert.equal(await previousFullRun(push, () => { throw Error("missing history"); }, read), undefined);
  assert.equal(await previousFullRun(push, docs, () => { throw Error("rate limit"); }), undefined);
});

test("only a finished full run counts, even when GitHub reports success for skipped jobs", async () => {
  for (const candidate of [undefined, { head_sha: after }, { head_branch: "main" }, { event: "pull_request" },
    { status: "in_progress" }, { conclusion: "failure" }, { conclusion: "cancelled" }, { conclusion: null }]) {
    const workflow_runs = candidate ? [{ ...run, ...candidate }] : [];
    assert.equal(await previousFullRun(push, docs, async () => ({ workflow_runs, jobs })), undefined);
  }
  for (const incomplete of [jobs.slice(1), jobs.slice(0, -1), jobs.map(job => ({ ...job, conclusion: "skipped" })),
    jobs.map(job => job.name === "tagged (actual)" ? { ...job, conclusion: "cancelled" } : job)]) {
    assert.equal(await previousFullRun(push, docs, async () => ({ workflow_runs: [run], jobs: incomplete })), undefined);
  }
});

test("only an explicit skip suppresses both browser matrices and their report", () => {
  const workflow = readFileSync(".github/workflows/browser-tests.yml", "utf8");
  assert.match(workflow, /BEFORE: \$\{\{ github.event.before \}\}/);
  assert.match(workflow, /run: node scripts\/browser-push.mjs/);
  assert.match(workflow, /permissions:\n  contents: read\n\n/);
  for (const name of ["test", "tagged", "report"]) {
    const job = workflow.split("\n  " + name + ":\n")[1].split(/\n  \w+:/)[0];
    assert.match(job, /needs: .*decision/);
    assert.match(job, /if: .*needs.decision.outputs.skip != 'true'/);
  }
});

test("the release note must be the only path changed throughout the push, including side branches", t => {
  const root = mkdtempSync(join(tmpdir(), "browser-push-"));
  const home = process.cwd();
  t.after(() => { process.chdir(home); rmSync(root, { recursive: true, force: true }); });
  process.chdir(root);
  const git = (...args: string[]) => execFileSync("git", args, { encoding: "utf8" }).trim();
  git("init", "--quiet", "--initial-branch=dev");
  git("config", "user.name", "Browser push test");
  git("config", "user.email", "test.invalid");
  mkdirSync("docs");
  const note = "docs/NATIVE-PROJECT.md";
  function commit(file: string, value: string) {
    writeFileSync(file, value);
    git("add", "-A");
    git("commit", "--quiet", "-m", value);
    return git("rev-parse", "HEAD");
  }
  writeFileSync("code.ts", "original");
  const base = commit(note, "first");
  commit(note, "second");
  const notes = commit(note, "third");
  assert.equal(onlyReleaseNote(base, notes), true);
  git("switch", "--quiet", "-c", "side", base);
  const change = commit("code.ts", "changed");
  assert.throws(() => onlyReleaseNote(notes, change));
  assert.equal(onlyReleaseNote(base, commit(note, "mixed")), false);
  assert.equal(onlyReleaseNote(base, commit("code.ts", "original")), false);
  git("switch", "--quiet", "dev");
  git("merge", "--quiet", "-s", "ours", "--no-edit", "side");
  assert.equal(onlyReleaseNote(base, git("rev-parse", "HEAD")), false);
  git("mv", note, "docs/renamed.md");
  assert.equal(onlyReleaseNote(notes, commit("docs/renamed.md", "moved")), false);
});
