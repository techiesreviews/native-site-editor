---
title: "The live editor's agent wait call sometimes fails with Cloudflare error 1102 (worker over its CPU or memory limit)"
type: bug (AFK)
status: closed
assignee:
builder: claude
blocked_by: []
---

## Goal

During the 2026-10-31 security hot fix, an agent connected to the live editor (editor.techies.tools, version dde78e7c, MCP server 2.3.0). It called `wait_for_requests` once a minute for 75 minutes while no editor tab had the site open. 5 of 69 calls failed with Cloudflare error 1102, meaning the Worker went over its CPU or memory limit. The retry a minute later worked each time.

Two more findings:
- With the tab closed, `wait_for_requests` answers at once ("isn't open, wait a minute"). An agent that doesn't pause made about 1,480 calls in 7 minutes and got 503s.
- An idle wait shouldn't cost enough CPU or memory to hit the limit.

## Decided behaviour (to confirm in triage)

- Find what in the `/mcp` request path (token check, per-request server and handler since MCP server 2.3.0, room or state lookups) uses enough CPU or memory to hit 1102 on an idle wait, and bring it well under the limit.
- When the tab is closed, `wait_for_requests` either holds the call (long poll up to its normal wait) or returns a `retryAfter` that the helper and agents respect, so a busy loop can't happen.
- A test or a measured check (local Worker with production limits, or `wrangler tail` on the preview) shows no 1102 over 100 idle waits.

## Files

To find: `/mcp` handler in the Worker, the `wait_for_requests` tool, the helper (`@techiesreviews/editor-helper`) wait loop.

## Done when

- The cause is named in this ticket.
- 100 idle waits on the preview with no 1102 and no 503.
- The tab-closed answer can't drive a busy loop.

## Cause

The CPU limit. Cloudflare's own request log for 31 October shows the live Worker's failed calls as `exceededResources`, each stopped at 10.0 ms of CPU time. It shows no such failure after that day, up to 20 December.

Where the time went: every `/mcp` request builds a new MCP server, and each time `worker/mcp.ts` rebuilt the argument schemas of all 38 tools, also for one idle wait. In a profile of the Worker code in Node that was the largest share: about 43% of the CPU time, plus the garbage it left. One wait cost about 5.9 ms in a warm process and more in a new one. The free Workers plan allows 10 ms per request. A warm wait on a development machine was under 10 ms, but on Cloudflare the typical preview request in the test hour took 13.1 ms.

The busy loop: with the tab closed, or three waits already held, `wait_for_requests` answered at once, and only a hint asked the agent to pause.

## What changed

- The schemas are built once per isolate, on first use. A `tools/call` registers only the tool it names; the whole tool table is still checked on every request. Any other method, and a name that is no tool, gets all tools as before.
- A wait that is turned away now answers once the time it asked for has passed, counted from the call (25 seconds by default). `waitSeconds: 0` still answers at once, and so does a wait while agent waiting is switched off.

Measured the same way after the change: an idle wait 5.9 → 1.7 ms, `tools/list` 12 → 7.3 ms, a ping 3.1 → 0.9 ms. The first request of a new process did not get faster (74 and 89 ms, with the module start in it).

Feature list: no change (agent-side only).

## Done (2026-12-20)

- Done when 1: met — Cloudflare's request log names the CPU limit (10.0 ms, `exceededResources`, 31 October); see Cause.
- Done when 2: met — 100 idle waits of one second on the preview (commit f0f9281, 2026-12-20): 100 answered, no 1102, no 503. Three waits of 25 seconds were answered too.
  The same run before the change also had no errors, so it doesn't show the fix by itself. The CPU time does: the typical preview request went from 13.1 ms in the hour of the first run to 8.0 ms in the hour of the second.
  Still slow: the slowest 1% took about 200 ms before and 240 ms after, most likely the first request of a new isolate. Cloudflare didn't stop them. The account's plan could not be read, so a stop on such a request stays possible.
- Done when 3: met — `tests/agent-watch.test.ts`: a wait without a tab and a fourth wait last as long as asked.

Also in this change: two shaky tests that stopped landings. `tests/preview-room-converge.test.ts` keeps delivering until the visitor is answered, and the two reload tests in `tests/native-preview/native-preview.spec.ts` wait for the stored draft before they reload.

### Follow-ups (done 2026-12-20)

- The pause hint now asks only for what is left of the minute or the 30 seconds after the wait was held, so the agent doesn't wait twice. `tests/agent-watch.test.ts` checks the hints after a wait of 1 second and of 0 seconds.
- `tests/agent-long-job.test.ts`, "a wait turned away lasts as long as it was asked to…": a 25-second wait is held for 25 seconds, ends at once when its client leaves, isn't held while `AGENT_WATCH` is off, and counts the time the relay took to turn it away.
- The same file: a `waitSeconds` the tool refuses is refused twice in a row on one Worker, and a tool name that doesn't exist gets the SDK's own refusal.
- Feature list: no change (agent-side only).
