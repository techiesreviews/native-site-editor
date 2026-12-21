---
title: "Close-out: checklist, docs, delete the proof of concept"
type: task (AFK)
status: open
assignee:
builder: claude
blocked_by: [31-collaborators-join, 33-outside-changes-fold-in, 35-hot-preview-link, 37-mockups-on-preview]
---

## Goal

Finish the build.

## Decided behaviour

- Lex's webhook checklist is done and a test push reached a tab.
- `CONTEXT.md` has Live room, Preview link and Helper; `docs/agents/code-map.md` and `docs/mcp.md` are current.
- ADR 0003 status is set to accepted.
- The throwaway Worker is deleted: `npx wrangler delete --name am-typing-together-poc` (ticket 12; it also serves `/mockups/`). Only after slice 37 serves every mock-up from `preview-editor.techies.tools/mockups/` (Lex, 2026-10-27, Tuesday pack Q4); check that address before deleting. Deleting is hard to undo, so it waits for Lex's go-ahead in the Tuesday pack.

## Files

Expected (confirm while designing): `CONTEXT.md`, `docs/agents/code-map.md`, `docs/mcp.md`, `docs/adr/0003-shared-editing-over-a-store-nothing-relay.md`.

## Done when

- `tests/code-map.test.ts` passes.
- The delete command's output is quoted in Done.
- The lead puts the stage-3 end check in the next Tuesday pack.

## Kit commands and evidence

Agent Kit is required (`scripts/agents/kit`; [runner.md](../../../../agents/runner.md)). `kit bg slice-am-36 -- scripts/agents/kit slice --ticket <this ticket> --builder claude-opus-5-5`; `kit wait job slice-am-36 --timeout 2h`.

- `kit unit --affected`, `kit specs --affected` and `npm run check` green, with `RESULT:` lines quoted in Done.

## Done so far (2026-12-20)

- `CONTEXT.md` has Helper beside Live room and Preview link. `docs/agents/code-map.md` and `docs/mcp.md` were read against the build and needed no change.
- ADR 0003 is accepted.
- `tests/code-map.test.ts` passes (3 of 3).
- Open, and waiting for Lex: his webhook checklist with a test push, his go-ahead to delete `am-typing-together-poc` (nothing is deleted yet), and the stage-3 end check.
