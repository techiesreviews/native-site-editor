# Local testing and timing

The scripts and kit commands are listed in [agent-scripts.md](agent-scripts.md);
the automated checks in [guardrails.md](guardrails.md). Review, landing (`kit pr`)
and waiting: commands in [agent-scripts.md](agent-scripts.md#kit), order of steps
in [runner.md](runner.md).

## Setup

- Node 24: [Hooks](guardrails.md#hooks) set PATH in Claude; other agent CLIs receive
  a SessionStart instruction to prefix shell commands with the discovered Node PATH.
  In a plain terminal, put your installed Node >=24 on PATH.
- One branch, one worktree: `scripts/agents/worktree.sh <branch>` (shared
  `node_modules` and the native-static fixture are linked in).
- Leave a worktree untouched while a suite runs from it.

## Ports

Pool, resource gates, lock ownership and orphan cleanup: see
[agent-scripts.md](agent-scripts.md#ports). Run browser tests through `port.sh`;
run timing through `timing.sh`. Stop only processes you started.

## Which tests

- Full suite (`browser-tests.yml`): default fixture in 8 timed groups plus the `@actual`
  and `@native-static` groups, nightly on `main` and on pushes to `dev` (a dev
  run always finishes; pushes made meanwhile are tested together by the next
  run). When a push changes only `docs/NATIVE-PROJECT.md` and the previous
  dev commit passed the full suite, the summary says the tests were skipped
  and links to that run. Otherwise the summary lists each failure. Pull requests (`ci.yml`, **CI / checks**, static checks, units and `@smoke` as
  parallel jobs, each test group in 2 shards) and the dev preview (`deploy-preview.yml`):
  only `@smoke`. In the full suite only, a failed browser test runs once more
  (`ASE_RETRIES=1`); a pass on the retry is listed as flaky in the run summary.
  `TEST_SHARD=1/2 npm test` runs half the unit tests (POSIX shells, as on CI).
- Specs a change reaches: `scripts/agents/kit specs --affected` picks them and
  their fixture groups; the commands below run groups by hand.
- Default group: `port.sh npx playwright test --project=native-save --grep-invert "@actual|@native-static" --workers=1 <files>`
  (a file can mix plain and tagged tests; each tagged test runs in its own group, and a
  fixture check sits inside the tagged test or describe, never at file level).
- Tagged groups need their own fixture and command:
  `port.sh bash -c 'npm run test:browser:native-static -- --port $ASE_TEST_PORT --workers=1'`,
  and the same with `test:browser:actual`. A bare `npx playwright test` run of
  a tagged spec without its fixture shows it as skipped, not as passed.
- Smoke: `port.sh npm run test:browser:smoke -- --workers=1`.
- Visible changes: `scripts/agents/kit ux` tries the features a diff touches on the real starter (their `kit shots --steps` files) and packs the scripted UX findings into a small bundle.
- CI fonts (DejaVu and Liberation, both measuring text differently from the local Noto fonts; needs the
  `fonts-liberation` package, as fontconfig skips a missing folder without a word): put
  `FONTCONFIG_FILE=$PWD/scripts/agents/ci-fonts.conf` (run from the worktree root) in front of the
  `port.sh` command; specs must pass with both fonts.
- Full suite before merging shared plumbing: `scripts/agents/full-suite.sh`;
  see [agent-scripts.md](agent-scripts.md) for group limits.
- Known failures: [tests/known-failures.json](../../tests/known-failures.json)
  records flaky and failing-on-dev tests (`ASE_KNOWN_FAILURES` points
  `suite-summary.mjs` and `kit specs` at another registry). Rerun once before
  calling a new failure flaky; known failures still fail the suite summary.

## Reading results

`scripts/agents/suite-summary.mjs <results.json>...` gives counts and each
failure's first error line. A server that died mid-run leaves its reason in
`.scratch/<project>/server-<port>.log`. The shell's `grep` treats long
Playwright logs as binary; use `grep -a` or the JSON results.

## Timing

`scripts/agents/timing.sh scripts/agents/cold.sh <worktree> <outprefix>` on a
fresh `npm run build:ui`; check that `<outprefix>.served` names the built
`dist/assets/index-*.js`. Compare before and after in one sitting, alternating
builds: runs from different sittings differ by about 30 ms.
For boot bytes against dev (the 355 KB budget), `scripts/agents/kit size` is
enough; it caches results per commit.

## Preview and CI deploys

The lead deploys the preview with `kit preview`, which also checks the live
bundle. The preview builds with `npm run build:preview`, which adds every
`docs/wayfinder/*/prototypes/` mock-up at `/mockups/` and the catalogue board
that `/mockups/` opens on; `build:ui` has none. A mock-up whose feature is released (Live or On preview) shows its picture
on its board card: when a ticket closes the last open link to a mock-up, run
`node scripts/mockup-pictures.mjs` and commit the picture (`npm test` fails until it is there). CI deploys `dev` by itself only once Lex adds the
Cloudflare secret: [github-settings.md](github-settings.md).

## Refresh the eight browser groups

The default groups use seconds per file from GitHub run 52378152281.
New files start at the median. The two tagged groups run separately.

To refresh, put the eight default blob reports (`report-1.zip` through
`report-8.zip`) from one complete run in `.scratch/blobs`. Leave out the
tagged reports. Run these commands from the repository root and commit
`scripts/browser-seconds.json`.

```sh
npx playwright merge-reports --reporter=json .scratch/blobs > .scratch/groups.json
node scripts/browser-groups.mjs --refresh .scratch/groups.json
```
