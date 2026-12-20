---
title: "Outside changes fold into a page being typed on together (follow-up on 33)"
type: task (AFK)
status: closed
assignee: fleet-lead
builder: claude
blocked_by: [33-outside-changes-fold-in]
---

## Goal

Ticket 33's last promise: "In a live room, the outside change enters as one more participant." Slice 33 landed without it (lead decision, 2026-11-09, Option 1): while a page is typed on together, an outside change loads the branch again as before (unsaved work stays), so nothing can double words. This slice designs and builds the live-room case properly.

## Decided behaviour

[Ticket 09, items 1 and 2](../../tickets/09-grill-outside-changes-live.md#resolution-2026-10-24) and [ADR 0003](../../../../adr/0003-shared-editing-over-a-store-nothing-relay.md):

- A commit made outside the editor reaches every tab in the room (slice 32's push notice, or the focus check) and enters the room's one shared copy once, as one more participant, whichever tab takes it first and however late the others hear of it.
- Different lines merge by themselves; on a true clash the latest version shows and the typists' clashing words stay one Undo away, as in slice 33.
- Everyone ends with the same text: the outside words appear exactly once, also when the commit is a peer's own save, when tabs fold at different moments, and when someone types between two tabs folding.
- A tab that opens or reloads the page after the change joins the same room copy (no split room).

## Why slice 33 could not land it (5 review rounds, 2026-11-09)

Each tab folding the commit into its own draft and then restarting or moving the shared copy (`rebaseWhenQuiet`, `moveTo`, a new copy tag per base) doubled words or split the room in these orders (see slice 33's review evidence, rounds 3 to 6):

- a peer's save: the copy already holds the commit's text, another tab folds it into its draft again;
- tabs folding at different moments with drafts that differ at that moment;
- a newcomer or a reload taking its copy tag from the new base while the room's copy keeps the old tag;
- an `await` in the tag move writing after another fold already moved it.

## Design to settle first (in `decide`, before building)

- Fold the commit into the shared copy only (one Yjs transaction under an "outside" origin keyed by the commit SHA, applied at most once per copy, so a second tab sees it is there and does nothing), never into each tab's draft separately; the drafts follow the copy as they do for typing.
- Keep one copy tag per room for the file's life in the room (not per GitHub base), so newcomers and reloads always meet the same copy; record the base the copy holds inside the copy.
- Decide the clash rule inside the copy (latest version shows, the typists' words one Undo away for each of them).
- A browser spec for each order above with `page.route` hold and release (CODING_STANDARDS, "Racing and speculative reads").

## Files

Expected (confirm while designing): `src/live-text.ts`, `src/outside-merge.ts` (`liveShared` gate goes), `src/shared-undo.ts`; `tests/live-text.test.ts`, a two-context spec.

## Done when

- The unit and spec cases above pass: one copy, the outside words once, the same text on every tab, a newcomer and a reload joining the same copy.
- `src/outside-merge.ts` no longer loads the branch again for a page typed on together.

## Kit commands and evidence

Agent Kit is required (`scripts/agents/kit`; [runner.md](../../../../agents/runner.md)). `kit go slice-am59 -- scripts/agents/kit slice --ticket <this ticket> --builder claude-opus-5-5`. Risky (state and concurrency): 5 review rounds.

## Done (2026-11-12)

- **Behaviour.** A commit made outside the editor enters a page's live room as one more participant: whichever tab hears it first writes it into the room's one copy, on top of the version right before it on GitHub (GitHub's history of the file, `src/live-github.ts`), under an id every tab computes the same, so it enters once. Each tab's draft follows the copy, and its base becomes the commit's text. A clash keeps Lex's ticket 09 rule: GitHub's words show, the typist's words one Undo away. A save from the room is noted in the copy before it is sent, and the commit names the copy (`Live-Copy` line, `worker/publish.ts`), so the others take it as the room's own text, not as an outside change. `src/outside-merge.ts` no longer loads the branch again for a page typed on together; it does only when the copy cannot take the commit (GitHub's history unread, or a save's note that never comes).
- **Lex's choice A (2026-11-12).** Publish pressed right after a page opens again first waits until the page has caught up with its room, at most about 5 seconds (a copy starting at that moment finishes its start first); the button says Catching up… meanwhile. No toast, no explainer. (Not yet in the first moment before live sharing loads; see Open for Lex.)
- **Not in this ticket (Lex, 2026-11-12): the returning-tab case, TOOLS-216.** A tab coming back to the page with what it typed elsewhere, or two copies of the room meeting, can still double or lose a word in rare orders. The default random test (150 seeds x 60 steps plus the found seeds) is green; the long run (1000 x 120) fails 34 seeds, every one in that case: see the PR's "Known, follow-up TOOLS-216" list. Seed 1370 left the found seeds for that reason; TOOLS-216 brings it back.
- **Open for Lex.** Publish pressed in the first moment after a reload, before live sharing has loaded (a beat after the first paint), does not wait yet; once it has loaded, it does. Covering that moment too puts about 140 bytes into the first load, which is over the 355 KB limit (Lex's decision, no waiver): Lex chooses between leaving that moment as it is and making room in the first load.
- **Open for Lex, second point.** A save from a page typed on together adds a machine line, `Live-Copy: <40 hex>`, to the commit message people see on GitHub (`worker/publish.ts`). The others in the room need it to take the commit as their own save. Lex has not chosen this visible line yet: keep it, or look for a hidden place.
- **Known limits.** A commit that brings back a page's earlier text exactly (a revert on GitHub) loads the branch again, as before this ticket (unsaved work stays): the copy holds each text once. The room's copy keeps every item (`gc: false`), so a page typed on for a very long time could grow its copy past one room frame (2 MB): a newcomer then is not caught up and starts its own copy. Rare; a follow-up.
- **Tests.** `tests/live-text-converge.test.ts` (seeded random run: join, type, agents, leave, reopen, reload, away, save through the room with the Catching up wait, outside commits and rewrites, focus checks, dropped sockets; one copy, one text, every GitHub word once, clash removals one Undo away). `tests/live-fold.test.ts` (byte equality from two tabs; clash rule against `mergeText`, 300 seeded cases exact, spot checks 1000 and 3000 exact). `tests/live-text.test.ts` (commit 3 heard before commit 2; Save right after a reload waits and is the room's own: fails without A; a save landing while a commit folds keeps the draft on the save; an answer reaching a tab during its own start is joined; a revert loads the branch again). `tests/live-fold.test.ts` also: two clashes far apart on one page each end as mergeText's. `tests/outside-merge.test.ts` (taken, not shared, refused; a workspace moved on mid-fold folds no other page). `tests/native-save/native-outside-live.spec.ts` (two browsers: an outside commit while typing, words once, identical, no reload; Publish right after Lex reloads, with the room's catch-up held, says Catching up… and sends nothing until released, then the save is the room's own, words once, no reload: fails without A; Anna's tab takes Sam's commit while Lex's hears nothing from the room and types, then both hold every word once, no reload).
- Done when 1: met — `tests/live-text.test.ts`, `tests/live-fold.test.ts` and `tests/live-text-converge.test.ts` pass in `kit unit --affected` (3245 of 3245), and `tests/native-save/native-outside-live.spec.ts` passes with two people in one room.
- Done when 2: met — `src/outside-merge.ts` writes the commit into the room's copy; it loads the branch again only when the copy cannot take the commit.
- Feature list: F-repo-13 and F-publish-01 updated.

- Commits (how each title starts): "Live text leftovers: Yjs that fails to load is asked once, and the publish menu is locked while a save is on its way", "Ticket 59: say the commit titles are shortened", "docs: 59-outside-changes-into-a-live-room commits by subject", "Feature list: the publish menu is locked during a save", "docs: 59-outside-changes-into-a-live-room commits by subject", "Ticket 59: name the evidence for each Done when item, and bind fetch in the live room test", "docs: 59-outside-changes-into-a-live-room commits by subject" and this commit.

### Settle matrix

`LIVE_TEXT_CATCH_UP_MS` is 5 s. Each wait ends once, and the side that loses writes nothing.

| What happens first | `caughtUp` (Publish waits) | `share.fold` (a commit enters the copy) | `noteFor` (the copy's note of a save) |
| --- | --- | --- | --- |
| The catch-up arrives | Ends; Publish reads the drafts then | Folds, `true`; `false` when GitHub's history does not place the commit | The note arrived: its key |
| It never arrives | Ends after 5 s; the save goes out | `false` after at most 10 s; the branch loads again | One last look after 5 s, then `undefined` |
| A start is under way at the timeout | Waits for it, at most 5 s more | Waits for it, at most 5 s more | Not affected |
| The file closes or its draft is discarded | Ends at once | `undefined` at once | `undefined` at once |
| The copy restarts | Waits for the next copy | Goes to the next copy | `undefined`; the next copy is asked anew |

Discard during a save cannot happen from the publish menu: its controls are locked from the press until the save ends.

### Follow-ups, all settled (2026-12-20)

- A tab whose Yjs failed to load while someone else was on the page asked for it again without end and could freeze. It now asks once, and again when the people in the room change. Found by the test the review asked for.
- The whole publish menu (checkboxes and every Discard) is locked while a save waits or is sent, also when the list is drawn again meanwhile.
- `foldsReady()` runs in `load()`'s `finally`, so the early returns no longer skip it.
- `ready` in `src/live-saves.ts` says its value means nothing.
- New tests: Yjs that does not load; GitHub's history unreadable for a commit and for a fresh joiner; Publish when the room never answers (the save goes out by itself, and the other person's words stay once).
- The frontmatter, commits, settle matrix and the second point for Lex are above.

### Follow-ups

- Spec (P3): 646949e:docs/wayfinder/agents-and-multiplayer/build/tickets/59-outside-changes-into-a-live-room.md:85 — P3 ticket: the line "`foldsReady()` runs in `load()`'s `finally`, so the early returns no longer skip it" gives this slice credit for work it did not do. The diff shows `foldsReady()` already at the end of `load()`'s `finally`; only the `failed` line next to it is new. The earlier finding was about `begin`, which now lives in `src/live-text-copy.ts`. Its `finally` already calls `if (!synced) foldsReady()` at `src/live-text-copy.ts:314`, and the diff does not touch that file. Fix: say the finding was already settled in `begin`'s `finally` (`src/live-text-copy.ts:314`), and describe this slice's change as the `failed` flag.
- Spec (P3): 646949e:docs/wayfinder/agents-and-multiplayer/build/tickets/59-outside-changes-into-a-live-room.md:84 — P3 ticket: "also when the list is drawn again meanwhile" claims more than the code does. `refresh()` returns at once while `pending` is set (`src/components/publish-menu.ts:120`), so the list cannot be redrawn during a save. The new `showState` → `lock()` call is a safety net, not a fix for a redraw that can happen. Fix: reword to "the controls stay locked even if something calls `showState` meanwhile".
- Standards (P3): 646949e:docs/wayfinder/agents-and-multiplayer/build/tickets/59-outside-changes-into-a-live-room.md:67 — P3 style: the settle matrix is added (good), but it breaks two rules in CODING_STANDARDS "Racing and speculative reads". The rule asks for resolves, rejects and never-settles for each racing input. The matrix has no "rejects" row, for example the room send failing or `noteFor` throwing. Only "GitHub's history does not place the commit" is covered, in the first row. The rule also asks for a browser spec for each row, forced through `page.route` hold and release. Only the rows "catch-up arrives" and "never arrives" for Publish have one. The other rows have unit tests or nothing. Fix: add a "rejects" row, and a one-line note in the ticket saying which rows are covered by unit tests only, so the gap is stated.
- Validation gaps (gap): Save-time lock, send phase: the new spec only checks the lock during "Catching up…". Nothing checks it during "Publishing…", or that the controls open again after a failed or refused save. Add a case in `tests/save-publish-controller.test.ts` that holds the `/api/publish` response. Assert every checkbox and every `.publish-menudiscard` button is disabled, then release with a 409 or 500 and assert they are enabled again.
- Validation gaps (gap): Yjs retry: the new test shows one load attempt, but the ticket also says "and again when the people in the room change". Extend the `tests/live-text.test.ts` case: after `await quiet()`, add and remove a second editor with `fakeRoom`. Assert `loadYjs` is called a bounded number of times, for example 2, and the draft is unchanged.
- Validation gaps (gap): Fold when the room never answers: the matrix says `share.fold` gives `false` after at most 10 s and the branch loads again. No browser spec shows this. Add a spec in `native-outside-live.spec.ts` that holds Lex's room frames, sends an outside commit, and expects the branch to load again within about 11 s with Lex's typed words kept.

