# State machines

Every part of this app that moves through a fixed set of states: what the states are, what must always hold, and which moves exist. Line numbers are from when a section was last edited: search for the name when a line has moved.

An **explicit** machine is defined in one place in the code. An **implicit** one is spread over flags, timers or files, so read all of its places before you change one. A dash in the Guard column means the move has no condition of its own.

Keep this file up to date: a change that adds, removes or guards a move also changes its table here, and names the test that covers it.

## Overview

63 machines: 17 explicit, 46 implicit.

| Machine | Type | What it does |
| --- | --- | --- |
| Publish: one press of the button | explicit | Sends the ticked drafts to GitHub as one commit and says how it went. |
| Publish on the server | implicit | Checks the branch, builds the commit and moves the branch to it, or saves nothing. |
| Save and branch-head tracking | implicit | Knows which GitHub commit the editor stands on, and takes in newer ones without fighting the user's own save. |
| Draft storage and other tabs | implicit | Keeps unsaved work in this browser and shares it between tabs, newest change first. |
| Draft recovery at start | implicit | Moves drafts from older storage into the database, and sets damaged ones aside, when the editor opens. |
| Undo history of a page | explicit | Decides which step Undo and Redo take, and refuses when the text moved on. |
| Text step over several open files | explicit | One step that changes the text of several open files, all or none. |
| Page operation step (move, delete, create) | explicit | One undoable step for a change to several files and their drafts. |
| Guarded edit commit | implicit | Carries a planned change through checks, storage, Undo and page refresh, and stops when anything moved. |
| Uploaded picture bytes | implicit | Keeps a picture's data in this browser until it is published or no longer needed. |
| File open in the editor, and its conflict with GitHub | implicit | Shows one file's draft and says when GitHub has a newer version. |
| Opening a file | implicit | Reads a file and mounts its editor; a newer click wins. |
| Deploy status after a save | implicit | Follows the site's build after a save and says when it is live. |
| Work finished on a site or branch not shown | implicit | Counts what finished elsewhere in the repository menu, and shows it when the user goes there. |
| Viewing and restoring an earlier version | implicit | Shows an older version of the file and can put it back as a new commit. |
| History panel | implicit | Lists the commits of a file or site and restores one. |
| Taking in a commit made elsewhere | implicit | Folds a newer commit into the open site without a reload, or loads the branch again. |
| Site opened again when its home page appears or goes | implicit | Opens the project again when a new home page turns it into a site, or the reverse. |
| Moving, renaming and deleting pages and files | implicit | Asks, then changes files, unless something moved while the question was open. |
| Sign-in session (several accounts in one browser) | implicit | Remembers who is signed in, and which of several accounts acts now. |
| Sign-in trip to GitHub | implicit | Takes the user to GitHub to sign in or install the app, and back, once. |
| Start of the editor | explicit | Decides at start whether to show the sign-in page, the setup wizard or a site. |
| Editor workspace | explicit | Says which account, site and branch is open, so late answers for another one are dropped. |
| Loading a site, with a kept copy first | implicit | Shows the last copy at once, then checks GitHub for a newer one. |
| Repository list | implicit | Loads the account's repositories and keeps the newest list. |
| Setup wizard steps | implicit | Leads a new user from GitHub sign-in to a first site. |
| First files of a new site | implicit | Adds a new site's starting files in two steps, and lets the user finish if it stops half way. |
| Connecting an agent with OAuth: request, code, permission | explicit | Turns a user's Allow into one permission for one site and branch. |
| GitHub App setup by the owner | explicit | Registers the editor's own GitHub App once. |
| Agent permission | implicit | One agent's right to work on one site and branch, until it ends or is taken back. |
| Agent connection of the receiving tab | implicit | The live line through which agents' commands reach one editor tab. |
| Reconnect budget shared by tabs | implicit | Lets one tab at a time retry a dropped line, at most a few times. |
| Agent owner takeover | explicit | Moves the right to receive commands from one tab to another without losing a change. |
| Connect to MCP button | implicit | One button and a dot that connect, wait for and disconnect an agent. |
| Edit receipt | explicit | The stored proof of what happened to an agent's change, so a repeat never applies it twice. |
| An agent's edit in flight | implicit | Carries one agent change from the request to its receipt, waiting while the user types. |
| Request to an agent (pin conversation) | explicit | A question or task pinned on the page, passed between the user and an agent. |
| Stopped agents | implicit | Remembers which agents the user stopped. |
| Fix with AI in the Inbox | explicit | Asks an agent for better words and writes them when the user accepts. |
| Inbox check | implicit | Checks the pages for problems, again while pictures are still being judged. |
| Agent relay on the server | implicit | Passes one agent call to the owner tab and brings back one answer. |
| Disconnect grace period and Temporary agent data | explicit | Keeps an agent's temporary data five minutes after the last tab leaves, then clears it. |
| Helper on the user's computer | implicit | Starts a coding agent for each pin, passes on answers and stops it when done. |
| Live room connection | implicit | The encrypted line over which tabs, guests and previews share changes. |
| Room membership and key on the server | implicit | Knows who is in a room and that someone holds its key. |
| Shared copy of a file | implicit | The merged text that several tabs and agents type into together. |
| Edit together: the sharing side | implicit | Shares the page with guests by a link and writes what they type. |
| Edit together: the guest side | implicit | Lets an invited person see and type on the shared page. |
| Preview link sharing | implicit | Gives out a link that shows the unpublished site while this tab is open. |
| Serving a preview to visitors | implicit | Answers visitors' requests with the site as it is in the editor now. |
| A visitor's preview page | implicit | Shows the preview, says when the editor is closed, and looks again. |
| Preview frame | explicit | Loads the page preview once, shows it, parks it and starts it again when it hangs. |
| Messages between editor and preview frame | implicit | Pairs each question with its answer and drops answers about an older page. |
| Typing on the page | implicit | Writes letters typed in the preview into the source, in the order typed. |
| Edit component mode | explicit | Edits a shared component inside a page and returns to the page afterwards. |
| Editing one field | implicit | Groups the letters typed in one field into one Undo step and lets Escape take them back. |
| Dragging an item onto the page | implicit | Follows a drag and puts the item where it is dropped, or nowhere. |
| Selection on the page | implicit | Keeps the selected element, its toolbar and the open file together. |
| Stylesheet beside the page | implicit | Opens the stylesheet that styles the selected element. |
| Media library: one change at a time | implicit | Refuses a second picture change while one runs. |
| Media picker closing | explicit | Answers the caller once, with the picture chosen or with nothing. |
| Adding files to Media | explicit | Prepares dropped files one by one and saves the ready ones together. |
| Confirm dialog | implicit | Asks one question and gives one answer. |

## Publish: one press of the button

Sends the drafts ticked at the click to GitHub as one commit and says how it went.

Type: explicit. Tests: tests/save-run.test.ts covers one save per branch, a save another tab holds, the kept failure, the files fixed at the click and changes made while it waits; tests/refusals.test.ts covers which refused files are named and until when; tests/first-save.test.ts and tests/native-save/native-onboarding.spec.ts cover the first save to an empty repository; tests/native-save/native-publish-run.spec.ts covers a file added after the click, a second press from another file or tab, a failure told after another file or branch was opened and the file it leads to, a page from before an update, files GitHub refuses, and another account; tests/native-save/fake-github-publishing.spec.ts covers the press itself. tests/published-drafts.test.ts and tests/native-save/native-two-tabs.spec.ts cover edits during a picture save.

**Kept in**

- src/save-run.ts:22 - one save per account, repository and branch (`doing`, `failed`), read by every open Publish menu
- src/save-run.ts:62 - the same save as a Web Lock, for the browser's other tabs
- src/refusals.ts:9 - refused (files GitHub refused, shared by the whole page; loaded when publishing)
- src/components/publish-menu.ts:291 - picked (the changes chosen at the click)
- src/components/publish-menu.ts:102 - deploy and showingDeploy (this menu's view of the deploy status)

**States**

| State | Meaning |
| --- | --- |
| idle | `doing` is empty; the button follows the number of changes |
| catching up | claimed; the page's live room catches up first |
| sending | claimed; uploads and the commit request are under way |
| refused | the server answered 409; the files wait in the refused map, each as changed, deleted, or changed with the newer version already in its draft |
| failed | `failed` holds the reason until the next press, for the menu of any file |
| reconciling | the server accepted the files and the editor checks what changed since the click |
| published | onPublished ran and the deploy status took over |

**Must always hold**

- At most one save per account, repository and branch runs at a time in one browser: from any file's menu, and from any tab where the browser has Web Locks. A tab that closes or crashes lets go; one that hangs keeps it until it is closed.
- Another browser or device, or a second tab without Web Locks, is not held back here. The server checks the branch again right before it moves it, so when two saves meet, the later one is refused and overwrites nothing.
- The save is claimed before anything is waited for, and let go on every way out. After a refusal that is once GitHub's newer version is looked up and taken in.
- Only what was ticked at the click is sent, with its newest content. A pick that became another change is not sent; the user is asked again.
- While its tab stays open, a save that fails is told: in the open panel, else in the notice bar with a button to one of its files that is still there, or to the Publish menu when none is and it lists other changes, else as "Save failed" in the repository menu. An ended sign-in shows the sign-in page instead. That holds too when the newer commit that refused the save folds into its drafts by itself; the drafts then wait for another press.
- A refused save names only its own files that still have a draft. The Publish menu names every refused file of the branch until it is saved, discarded or settled. The notice names what is left of them, and that of any failed save goes when the next one starts.
- A tab closed during its save tells nothing. Its drafts are in the browser, and the next open compares them with GitHub.
- A save settles only the submitted version. Later text and pictures stay drafts based on the committed file. If the file moved, its new path stays and the old path has a deletion.
- The save goes out for the account shown at the click.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| idle, refused or failed | press Publish | catching up | no save of this branch runs; at least one change is ticked; the page has a live room to wait for | `src/save-run.ts:53` |
| idle, refused or failed | press Publish, nothing to wait for | sending | the same | `src/save-run.ts:48` |
| idle, refused or failed | press Publish while another tab publishes this branch | failed | told once; it does not wait for that tab | `src/save-run.ts:50` |
| catching up | the room caught up | sending | the picks are still the same changes | `src/save-run.ts:57` |
| catching up | no pick is left, or one became another change | failed | - | `src/save-run.ts:58` |
| sending | the drafts hold uploads | sending | what sends them has loaded before anything is saved | `src/publish-request.ts:29` |
| sending | server answers 409 with conflicts | refused | GitHub was looked up again; a file of this save still has a draft | `src/refusals.ts:44` |
| sending | server answers 401 | idle | the sign-in page says it expired | `src/publish-request.ts:45` |
| sending | another account is signed in | failed | this request writes nothing; the notice offers the way back | `src/publish-request.ts:54` |
| sending | commit made | reconciling | the request keeps its own list of submitted files | `src/publish-request.ts:86` |
| reconciling | same picture | published | check the stored file in the transaction that removes its draft | `src/published-drafts.ts:26` |
| reconciling | draft gone | published | leave the published picture in place | `src/published-drafts.ts:8` |
| reconciling | replacement or explicit deletion | published | keep the later change against the committed blob | `src/published-drafts.ts:11` |
| reconciling | picture storage fails | published | warn about storage and settle text | `src/published-drafts.ts:42` |
| reconciling | text saved | published | keep edits made during the request | `src/published-drafts.ts:54` |
| sending | the first commit of an empty repository is made, the rest fails | failed | the first file is settled, the rest stays drafts, and the notice says which | `src/first-save.ts:38` |
| sending | server answers 409, and every refused file was discarded or kept as new meanwhile | failed | nothing was written; told without naming a file | `src/refusals.ts:48` |
| refused | each refused file is saved, discarded, or moves on from the blob it was refused with | idle | its notice goes, unless another one stands there | `src/refusals.ts:67` |
| sending | request fails | failed | - | `src/save-run.ts:71` |
| any | another file is opened | the same | the next menu reads the same save | `src/components/publish-menu.ts:340` |

## Publish on the server

Checks the branch, builds the commit and moves the branch to it, or saves nothing.

Type: implicit. Tests: tests/publish.test.ts covers conflicts, deletions, moved branches and the first commit.

**Kept in**

- worker/publish.ts:182 - validatedBase (the commit the save was checked against)
- worker/publish.ts:356 - result, tree, created (the steps done so far)

**States**

| State | Meaning |
| --- | --- |
| checking | the branch head and every file's base are compared |
| refused | 409, nothing was written to the branch |
| commit made | the commit exists but no branch points at it |
| saved | the branch points at the commit |
| unchanged | GitHub already holds this content; no commit is made |
| first commit | the repository was empty and takes another path |

**Must always hold**

- The branch moves only as a fast-forward.
- A file whose base is not GitHub's current version is never overwritten.
- The branch is written as the account the tab shows, checked where the session is read.
- A crash before the last step leaves the branch as it was.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| checking | a file's base differs from GitHub | refused | not when GitHub already holds the same content | `worker/publish.ts:338` |
| checking | every file agrees and something differs from GitHub | commit made | - | `worker/publish.ts:367` |
| checking | everything asked for is on GitHub already | unchanged | answered as saved, with the branch's own commit | `worker/publish.ts:391` |
| commit made | the branch moved meanwhile in a way that cannot be a fast-forward | refused | compared with the created commit | `worker/publish.ts:231` |
| commit made | the branch is updated | saved | no force: GitHub refuses a non fast-forward | `worker/publish.ts:378` |
| checking | the repository has no commits | first commit | refused when a branch exists by now | `worker/publish.ts:403` |

## Save and branch-head tracking

Knows which GitHub commit the editor stands on, and takes in newer ones without fighting the user's own save.

Type: implicit. Tests: tests/save-publish-controller.test.ts covers held notices, superseded checks and refresh after a save.

**Kept in**

- src/controllers/save-publish-controller.ts:91 - headSeen
- src/controllers/save-publish-controller.ts:92 - headCheckedAt
- src/controllers/save-publish-controller.ts:94 - headCheck, refresh, asking (numbers that make an older answer void)
- src/controllers/save-publish-controller.ts:96 - deletedUpstream
- src/controllers/save-publish-controller.ts:135 - checking
- src/controllers/save-publish-controller.ts:189 - saving, heldPush, disposed
- src/controllers/save-publish-controller.ts:190 - refreshing

**States**

| State | Meaning |
| --- | --- |
| settled | no check, save or refresh runs |
| checking head | headCheck was raised and its answer is awaited |
| saving | saving is above 0; a push notice is held |
| refreshing after a save | refreshing holds a promise |
| disposed | disposed is true and all three numbers were raised |

**Must always hold**

- Only the newest check, refresh or question may write.
- A push notice that comes during this tab's own save waits for that save.
- The head never goes back to the commit before this tab's save.
- Before dropping a draft that matches GitHub, the editor keeps its text for the preview. The text index may have skipped that file. If another load has started, that load decides whether to drop the draft (tests/native-save/native-static-starter-create.spec.ts).

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| settled | the window gets focus, a push notice or a kept copy | checking head | visible, and 15 seconds since the last check unless forced | `src/controllers/save-publish-controller.ts:145` |
| checking head | same commit | settled | token and load still hold | `src/controllers/save-publish-controller.ts:158` |
| checking head | newer commit | settled | folds in, or loads the branch again | `src/controllers/save-publish-controller.ts:163` |
| checking head | a newer check begins | checking head | the older answer returns null | `src/controllers/save-publish-controller.ts:157` |
| settled | GitHub already has the draft or deletion | settled | Only the current load can remove the draft. It clears the author credits at the same time. | `src/controllers/save-publish-controller.ts:247` |
| settled | a save starts | saving | - | `src/controllers/save-publish-controller.ts:203` |
| saving | push notice | saving | the newest notice replaces the older one | `src/controllers/save-publish-controller.ts:198` |
| saving | the last save settles | settled, or checking head | a held notice is taken up now; a refresh may still run | `src/controllers/save-publish-controller.ts:208` |
| saving | published | refreshing after a save | the scope is still shown | `src/controllers/save-publish-controller.ts:360` |
| refreshing after a save | snapshot read | settled | token and load still hold | `src/controllers/save-publish-controller.ts:371` |
| any | the workspace closes | disposed | - | `src/controllers/save-publish-controller.ts:385` |

## Draft storage and other tabs

Keeps unsaved work in this browser and shares it between tabs, newest change first.

Type: implicit. Tests: tests/drafts.test.ts and tests/drafts-converge.test.ts cover several tabs, failed writes and leaving pages. tests/native-save/native-two-tabs.spec.ts covers review, retries and missing files.

**Kept in**

- src/drafts.ts:279 - pending and timer
- src/drafts.ts:282 - failures by file, upload holds and latest write by revision
- src/drafts.ts:292 - agentKeys and publishing
- src/drafts.ts:297 - inFlight
- src/drafts.ts:299 - parents and alternatives
- src/drafts.ts:303 - deferred
- src/drafts.ts:308 - clock

**States**

| State | Meaning |
| --- | --- |
| clean | a key has nothing pending and nothing in flight |
| pending | the change waits up to 200 ms |
| in flight | a database write holds the key |
| stale | another tab's change is newer, so it is read again |
| failed | the write failed; the change is kept and tried again |
| recovery copy | the closing tab committed its own last change separately |
| two versions | the stored draft and the closing tab disagree |
| fenced | an agent's commit holds the key, so every change is written at once |

**Must always hold**

- Checked writes compare change times in the same transaction. Each failure stays visible until that file’s latest revision is saved or discarded.
- A closing page writes its last pending or unfinished change per file without waiting for a read. Each copy has its own key. The draft and discard keys, record formats and database version stay the same. Older editors ignore the extra keys.
- Only a reader that compares both versions can promote a copy. It removes the copy in the same transaction. Different words stay available for review even if the file no longer opens. Equal words keep the newest base. A deletion cannot replace another tab's newer or different text.
- Each copy gets its own transaction. An unreadable record stays stored and raises the recovery notice. After loading, the tab reads back every successful change (`src/leaving-drafts.ts:45`, `src/drafts.ts:392`).

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| clean | the user types | pending | - | `src/drafts.ts:493` |
| pending | 200 ms pass or visibility changes to hidden | in flight | - | `src/drafts.ts:528` |
| in flight | written | clean | - | `src/drafts.ts:569` |
| in flight | another tab was newer | stale | - | `src/drafts.ts:553` |
| in flight | storage refuses | failed | kept unless a newer change is waiting | `src/drafts.ts:562` |
| failed | the next flush | in flight | checked against the stored change | `src/drafts.ts:515` |
| pending, in flight or failed | pagehide | recovery copy | beforeunload does nothing | `src/drafts.ts:500` |
| recovery copy | next load | clean | same words or an edit based on the stored draft with no newer write | `src/leaving-drafts.ts:31` |
| recovery copy | page returns | in flight | flush pending edits and retire copies only after a successful write | `src/drafts.ts:808` |
| recovery copy | binary copy or deletion | clean | keep the newest change and release the copy | `src/leaving-drafts.ts:41` |
| recovery copy | next load | two versions | the closing tab has different text to compare | `src/leaving-drafts.ts:36` |
| recovery copy | a copy or its stored draft cannot be read | recovery copy | keep it and continue with the next copy | `src/leaving-drafts.ts:20` |
| two versions | review | two versions | compare before settling a GitHub deletion. If the path cannot open, the main editor shows both versions read only and reports no selection for its own file | `src/leaving-drafts.ts:130` |
| two versions | Back to editing, or another view of the file | two versions | end the comparison. The copy waits in the bar | `src/leaving-drafts.ts:116` |
| two versions | Keep or Dismiss | two versions | keep the review open while saving. Allow a retry if this file still needs saving or the copy could not be removed. A sign-out meanwhile keeps the copy | `src/leaving-drafts.ts:98` |
| two versions | the write succeeds | clean | remove only the reviewed copy and return focus to the editor | `src/leaving-drafts.ts:55` |
| clean | an agent's commit begins | fenced | all earlier writes must have landed | `src/drafts.ts:588` |
| fenced | the agent's commit ends | clean | - | `src/drafts.ts:589` |

## Guarded edit commit

Carries a planned change through checks, storage, Undo and page refresh, and stops when anything moved.

Type: implicit. Tests: tests/guarded-edit.test.ts, tests/parked-steps.test.ts, tests/agent-structural-commit.test.ts.

**Kept in**

- src/guarded-edit/commit.ts:80 - capturing
- src/guarded-edit/commit.ts:116 - retyped
- src/guarded-edit/commit.ts:179 - durable
- src/guarded-edit/commit.ts:242 - late
- src/guarded-edit/commit.ts:355 - releaseRefresh
- src/guarded-edit/commit.ts:394 - refreshPending
- src/guarded-edit/parked.ts:68 - steps (Undo steps waiting for their page)

**States**

| State | Meaning |
| --- | --- |
| planned | the texts read are remembered |
| fenced | an agent's change holds its drafts |
| durable | the agent's commit is stored and will not be taken back |
| applied | this tab holds the change |
| refreshing | the page is opened again and Undo waits |
| parked | the page is not open; its Undo waits for it |
| refused | something moved, nothing written |

**Must always hold**

- A change planned for one site never lands in another.
- Once an agent's change is stored, the answer is always applied.
- Holds are released on every way out.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| planned | a file changed | refused | unless it can be made again on the new text | `src/guarded-edit/commit.ts:130` |
| planned | an agent's step | fenced | - | `src/guarded-edit/commit.ts:183` |
| fenced | stored | durable | - | `src/guarded-edit/commit.ts:366` |
| durable | this tab moved on | durable | drafts are read back | `src/guarded-edit/commit.ts:367` |
| planned | apply | applied | - | `src/guarded-edit/commit.ts:371` |
| applied | page opens again | refreshing | - | `src/guarded-edit/commit.ts:482` |
| refreshing | page ready | applied | - | `src/guarded-edit/commit.ts:411` |
| applied | its page is not shown | parked | - | `src/guarded-edit/commit.ts:381` |
| parked | its page opens | applied | - | `src/guarded-edit/parked.ts:88` |

## Uploaded picture bytes

Keeps a picture's data in this browser until it is published or no longer needed.

Type: implicit. Tests: tests/uploads.test.ts, tests/media-draft-transaction.test.ts and tests/native-save/native-two-tabs.spec.ts cover staging, Undo, cleanup and closing a tab.

**Kept in**

- src/uploads.ts:118 - adding (holds in this tab)
- src/upload-lock.ts:12 - shared Web Lock for each held key
- src/drafts.ts:283 - pending drafts keep their bytes until the write settles

**States**

| State | Meaning |
| --- | --- |
| staged | bytes stored, held, no draft yet |
| in a draft | a draft names the bytes |
| held by Undo | no draft names them, an Undo step does |
| unneeded | no draft, recovery copy or hold |
| checking | the sweep has the exclusive lock for these bytes |
| gone | removed by a sweep |

**Must always hold**

- Bytes that a draft or any tab's Undo can bring back are never removed.
- A draft never points at bytes that are not there.
- A sweep needs exclusive access. Without Web Locks the browser keeps the bytes. A closed tab releases its locks.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| unneeded | staging begins | staged | wait for the shared lock before writing bytes | `src/add-upload.ts:66` |
| staged | draft saved | in a draft | the draft takes its hold before staging lets go | `src/add-upload.ts:83` |
| in a draft | an agent commits | held by Undo | hold the old picture through the database write | `src/page-builder/media-draft-transaction.ts:199` |
| in a draft | a page change drops the draft | held by Undo | a hold is taken before the drafts change | `src/page-builder/media-draft-transaction.ts:217` |
| held by Undo | Undo | in a draft | the bytes must still be there | `src/guarded-edit/commit.ts:358` |
| held by Undo | the step is dropped | unneeded | - | `src/uploads.ts:126` |
| unneeded | file change or save | checking | skip any busy key | `src/upload-sweep.ts:29` |
| staged | media change rolls back | checking | only bytes this change created | `src/page-builder/media-draft-transaction.ts:74` |
| checking | stored draft or recovery copy found | in a draft | read shared storage again | `src/upload-sweep.ts:31` |
| checking | a hold arrived during the read | held by Undo | skip pending locks | `src/upload-sweep.ts:33` |
| checking | no owner remains | gone | delete before releasing the lock | `src/upload-sweep.ts:34` |

## File open in the editor, and its conflict with GitHub

Shows one file's draft and says when GitHub has a newer version.

Type: implicit. Tests: tests/native-save/native-editor-features.spec.ts, tests/draft-store.test.ts.

**Kept in**

- src/components/source-editor.ts:655 - conflict
- src/components/source-editor.ts:670 - reviewingLatest
- src/components/source-editor.ts:671 - disposed
- src/components/source-editor.ts:673 - refusal
- src/components/source-editor.ts:765 - mode
- src/components/source-editor.ts:766 - version
- src/components/source-editor.ts:887 - updating

**States**

| State | Meaning |
| --- | --- |
| editing | mode is edit, no conflict |
| conflict | the draft began from an older version |
| reviewing | the latest version is shown beside the draft |
| viewing a version | version holds an older text |
| closed | disposed is true |

**Must always hold**

- Text typed during a save stays a draft on top of the saved text.
- A closed pane writes nothing.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| editing | a second draft is available | conflict | resolve a GitHub change first | `src/components/source-editor.ts:848` |
| conflict | Review other draft | reviewing | show the other tab’s words beside the editable draft | `src/components/source-editor.ts:933` |
| reviewing | keep my draft | editing | the reviewed copy is settled | `src/components/source-editor.ts:857` |
| editing | opened over a changed file | conflict | - | `src/components/source-editor.ts:658` |
| any | the pane closes | closed | - | `src/components/source-editor.ts:989` |
| editing | published | editing | later typing stays a draft | `src/published-drafts.ts:54` |
| closed | published | closed | the stored draft is settled instead | `src/published-drafts.ts:57` |

## Taking in a commit made elsewhere

Folds a newer commit into the open site without a reload, or loads the branch again.

Type: implicit. Tests: tests/outside-merge.test.ts, tests/live-fold.test.ts, tests/native-save/native-outside-fold.spec.ts.

**Kept in**

- src/outside-merge.ts:92 - foldIn (its position is the state)
- src/outside-merge.ts:134 - folded

**States**

| State | Meaning |
| --- | --- |
| reading | the new snapshot and texts are read |
| folding | open drafts are merged file by file |
| adopted | the new commit is the base |
| load again | something could not be folded |

**Must always hold**

- The user's words are kept, or one Undo away.
- A file is never folded twice.
- Nothing is written once the check behind it is void.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| reading | a file was added, removed or changed mode | load again | - | `src/outside-merge.ts:105` |
| reading | a dialog is open | load again | - | `src/outside-merge.ts:128` |
| reading | texts read | folding | the check still holds | `src/outside-merge.ts:121` |
| folding | every file taken | adopted | - | `src/outside-merge.ts:152` |
| folding | a shared copy refuses | load again | - | `src/outside-merge.ts:140` |
| folding | the check is void | reading | nothing more is written | `src/outside-merge.ts:139` |

## Sign-in session (several accounts in one browser)

Remembers who is signed in, and which of several accounts acts now.

Type: implicit. Tests: tests/auth.test.ts and tests/auth-runtime.test.ts cover the session; tests/account-of-writes.test.ts and tests/native-save/native-publish-run.spec.ts cover writes for the account shown; tests/github-reads.test.ts and tests/repository-list.test.ts cover the way back.

**Kept in**

- worker/app.ts:217 - session cookie (the account that acts now)
- worker/app.ts:210 - accounts cookie (every account signed in)
- worker/app.ts:267 - stored session record, with its end time
- shared/account.ts:3 - the account the tab shows, named by every write to GitHub

**States**

| State | Meaning |
| --- | --- |
| signed out | no valid session cookie |
| signed in | the cookie names a stored, unexpired session |
| signed in with others | the accounts cookie names more |
| expired | the record is past its end time |

**Must always hold**

- A change on GitHub is made by the account the tab shows: every such route has `account` in the route table, and the check comes before anything is read or written.
- Signing out of one account never signs out another.
- A session record is read only before its end time.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| signed out | sign in at GitHub | signed in | the state must be this browser's | `worker/app.ts:1074` |
| signed in | add an account | signed in with others | at most five | `worker/app.ts:1084` |
| signed in with others | switch account | signed in with others | the other session is still valid | `worker/app.ts:675` |
| signed in with others | sign out | signed in, or signed in with others | the next account whose session is still valid acts now | `worker/app.ts:655` |
| signed in with others | sign out, the others have expired | signed out | - | `worker/app.ts:656` |
| signed in | sign out | signed out | - | `worker/app.ts:656` |
| signed in | time passes | expired | - | `worker/app.ts:271` |
| signed in | a write for the account shown | signed in | refused with `account-changed` when another account is signed in; the notice offers to switch or sign in | `worker/app.ts:592` |

## Sign-in trip to GitHub

Takes the user to GitHub to sign in or install the app, and back, once.

Type: implicit. Tests: tests/auth.test.ts, tests/install-callback.test.ts.

**Kept in**

- worker/app.ts:948 - stored state record (kind oauth)
- worker/app.ts:981 - stored install record (kind install)
- worker/app.ts:968 - oauth and install cookies

**States**

| State | Meaning |
| --- | --- |
| none | no trip |
| sign-in under way | oauth cookie and record |
| install under way | both cookies and records |
| back with state | the code may be exchanged |
| back without state | the code is thrown away and a fresh sign-in starts |
| refused | the state is unknown, used or too old |

**Must always hold**

- A state is used once.
- A code is exchanged only with this browser's own state.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| none | Sign in | sign-in under way | - | `worker/app.ts:942` |
| none | Install | install under way | - | `worker/app.ts:974` |
| sign-in under way | return with state | back with state | equal to the cookie, consumed | `worker/app.ts:1014` |
| install under way | return without state | back without state | install record consumed | `worker/app.ts:1026` |
| sign-in under way | a wrong or old state | refused | - | `worker/app.ts:1010` |
| back with state | code exchanged | none | the session is stored | `worker/app.ts:1074` |

## Agent permission

One agent's right to work on one site and branch, until it ends or is taken back.

Type: implicit. Tests: tests/agent-grant-reliability.test.ts, tests/agent-workspace-binding.test.ts, tests/agent-machine-grant.test.ts.

**Kept in**

- worker/agent-context.ts:117 - grant record
- worker/agent-context.ts:223 - entry in the account's hub
- worker/agent-context.ts:188 - reservation in the workspace list

**States**

| State | Meaning |
| --- | --- |
| reserved | counted, not usable yet |
| active | record and hub agree |
| moved | rebound to another branch |
| revoked | gone from the hub, so refused |
| ended | past its time, or the sign-in ended |

**Must always hold**

- An agent is let in only when record, hub and sign-in agree.
- Taking a permission back closes the door before the record is deleted.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| reserved | record saved | active | else the reservation is discarded | `worker/agent-context.ts:160` |
| active | branch switched in the menu | moved | the source is still live | `worker/agent-context.ts:301` |
| active | Disconnect MCP | revoked | hub first, record after | `worker/agent-context.ts:377` |
| active | sign out | ended | session first | `worker/agent-context.ts:391` |
| revoked | the agent calls | revoked | refused with 401 | `worker/agent-context.ts:481` |

## Agent connection of the receiving tab

The live line through which agents' commands reach one editor tab.

Type: implicit. Tests: tests/agent-transport.test.ts.

**Kept in**

- src/agent-transport.ts:110 - state, stopped, epoch, fence
- src/agent-transport.ts:111 - opening
- src/agent-transport.ts:112 - socket, handshaken, session, release
- src/agent-transport.ts:113 - heartbeat, pong
- src/agent-transport.ts:114 - ownerPaused
- src/agent-transport.ts:115 - recovery, first, takeoverFlight
- src/agent-transport.ts:513 - electing

**States**

| State | Meaning |
| --- | --- |
| connecting | a socket is being opened |
| live | socket open and handshaken |
| reconnecting | the line dropped, a try is planned |
| paused | tries are used up, or the owner paused agents |
| quota | the service said to wait |
| other-owner | another tab receives |
| taking-over | this tab is becoming the receiver |
| taken-over | another tab took it |
| takeover-failed | it could not |
| workspace-changed | another site was opened |
| off | stopped |

**Must always hold**

- One tab per site receives commands.
- 'live' means socket open, handshaken and the stored owner number is this tab's.
- 'reconnecting' always has a planned try behind it.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| connecting | ready frame | live | it matches this tab, and the owner number is proved again | `src/agent-transport.ts:322` |
| live | socket closes | reconnecting | - | `src/agent-transport.ts:366` |
| live | server reset | connecting | the reset asks for a new handshake | `src/agent-transport.ts:309` |
| reconnecting | a try works | live | - | `src/agent-transport.ts:322` |
| reconnecting | tries used up | paused | - | `src/agent-transport.ts:398` |
| live | another tab took over | taken-over | - | `src/agent-transport.ts:171` |
| other-owner | the owner's tab closes | taking-over | one election at a time | `src/agent-transport.ts:523` |
| other-owner | Take over | taking-over | - | `src/agent-transport.ts:430` |
| taking-over | owner number raised | connecting | - | `src/agent-transport.ts:452` |
| taking-over | refused | takeover-failed | - | `src/agent-transport.ts:455` |
| taking-over | another tab still holds the reconnect lease | reconnecting | - | `src/agent-transport.ts:405` |
| live | another site opened | workspace-changed | - | `src/agent-transport.ts:529` |
| any | turned off | off | - | `src/agent-transport.ts:552` |

## An agent's edit in flight

Carries one agent change from the request to its receipt, waiting while the user types.

Type: implicit. Tests: tests/agent-tools-edit.test.ts, tests/native-save/native-agent-waits.spec.ts.

**Kept in**

- src/agent-tools-edit.ts:58 - flights
- src/agent-tools-edit.ts:100 - ran
- src/agent-tools-edit.ts:103 - attached
- src/agent-tools-edit.ts:253 - until

**States**

| State | Meaning |
| --- | --- |
| reading receipt | the flight is reserved |
| waiting for the user | answered as waiting, goes on alone |
| running | the executor runs |
| retrying | the user typed; made again on the new text |
| settled | the receipt decides the answer |

**Must always hold**

- The same id never runs twice at once.
- After the executor ran, only the receipt says what happened.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| reading receipt | no receipt | running | - | `src/agent-tools-edit.ts:144` |
| running | the user works in that part | waiting for the user | an edit that can wait | `src/agent-tools-edit.ts:230` |
| waiting for the user | the user leaves | running | - | `src/agent-tools-edit.ts:255` |
| running | the text moved | retrying | within the time limit | `src/agent-tools-edit.ts:284` |
| running | done or failed | settled | - | `src/agent-tools-edit.ts:335` |
| reading receipt | the same id again | settled | shares the first one's answer | `src/agent-tools-edit.ts:140` |

## Agent relay on the server

Passes one agent call to the owner tab and brings back one answer.

Type: implicit. Tests: tests/agent-relay.test.ts, tests/agent-long-job.test.ts.

**Kept in**

- worker/agent-relay.ts:143 - sockets
- worker/agent-relay.ts:144 - owner
- worker/agent-relay.ts:146 - calls
- worker/agent-relay.ts:150 - reserved
- worker/agent-relay.ts:151 - intakes
- worker/agent-relay.ts:153 - recentCancels
- worker/agent-relay.ts:155 - cancelledJobs

**States**

| State | Meaning |
| --- | --- |
| taken in | counted, body still arriving |
| queued | waits for the owner's handshake |
| sent | with the owner tab |
| answered | a result came |
| unknown | the line was lost after sending |
| not sent | cancelled or timed out before sending |

**Must always hold**

- Every call ends exactly once.
- A call that was sent and lost is 'unknown', never 'failed'.
- Only the current owner's answer counts.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| taken in | owner ready | sent | - | `worker/agent-relay.ts:297` |
| taken in | owner not handshaken | queued | - | `worker/agent-relay.ts:297` |
| queued | handshake | sent | before its time limit | `worker/agent-relay.ts:434` |
| sent | result | answered | same socket, owner and scope | `worker/agent-relay.ts:444` |
| sent | socket closes | unknown | - | `worker/agent-relay.ts:470` |
| queued | cancel | not sent | - | `worker/agent-relay.ts:464` |
| sent | cancel | unknown | - | `worker/agent-relay.ts:464` |
| sent | server restart | unknown | - | `worker/agent-relay.ts:284` |

## Live room connection

The encrypted line over which tabs, guests and previews share changes.

Type: implicit. Tests: tests/live-room.test.ts.

**Kept in**

- src/live-room.ts:166 - socket
- src/live-room.ts:168 - closed, attempt
- src/live-room.ts:169 - roomKey
- src/live-room.ts:170 - request
- src/live-room.ts:171 - waiting
- src/live-room.ts:174 - members
- src/live-room.ts:183 - heartbeat, sweep, retry, rerequest, ping

**States**

| State | Meaning |
| --- | --- |
| connecting | no socket yet |
| waiting for the key | socket open, roomKey empty |
| ready | socket open and roomKey set |
| dropped | socket is empty, a retry is planned; roomKey stays |
| closed | closed is true for good |

**Must always hold**

- A message sent while dropped is reported as not sent.
- A refused file room keeps the draft. Only the current file reports expired sign-in or lost access.
- Whoever uses the room is told about a drop, so the user is not left typing into nothing.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| connecting | welcome, first in or key known | ready | - | `src/live-room.ts:283` |
| connecting | welcome, others hold the key | waiting for the key | - | `src/live-room.ts:287` |
| waiting for the key | key handed over | ready | the same request | `src/live-room.ts:313` |
| ready | socket closes with an ordinary code | dropped | `onDropped` is told | `src/live-room.ts:368` |
| dropped | retry works and the room says welcome | ready | the key is known | `src/live-room.ts:281` |
| dropped | send | dropped | answered as not sent | `src/live-room.ts:217` |
| dropped | reconnect refused | closed | 401 asks for sign-in, 403 or 404 reports lost access | `src/live-room.ts:347`, `src/live-text.ts:376` |
| any | room refused or ended | closed | - | `src/live-room.ts:371` |
| any | close | closed | - | `src/live-room.ts:399` |

## Room membership and key on the server

Knows who is in a room and that someone holds its key.

Type: implicit. Tests: tests/live-room.test.ts.

**Kept in**

- worker/agent-relay.ts:521 - attachment: access, keyed, handed, gone

**States**

| State | Meaning |
| --- | --- |
| empty | nobody is in |
| keyed | a member holds the key |
| handed | the key was sent, not confirmed |
| no key | members, but nobody holds one |

**Must always hold**

- A room with a tab in it always has or gets a key holder.
- A socket replaced by its own reconnect does not count as a leave.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| empty | first in | keyed | - | `worker/agent-relay.ts:594` |
| keyed | key handed to a joiner | handed | - | `worker/agent-relay.ts:717` |
| handed | the joiner confirms | keyed | - | `worker/agent-relay.ts:687` |
| handed | the joiner asks again | no key | no other holder | `worker/agent-relay.ts:704` |
| no key | longest-present tab asked | keyed | - | `worker/agent-relay.ts:752` |
| keyed | last tab leaves | empty | guests are told: ended, or lost | `worker/agent-relay.ts:734` |

## Shared copy of a file

The merged text that several tabs and agents type into together.

Type: implicit. Tests: tests/live-text.test.ts, tests/live-text-converge.test.ts, tests/live-fold.test.ts.

**Kept in**

- src/live-text-copy.ts:56 - synced, starting, waiting
- src/live-text-copy.ts:59 - failures, retrying
- src/live-text-copy.ts:64 - alone, roomHeard
- src/live-text-copy.ts:66 - catching, caught
- src/live-text-copy.ts:124 - leaving
- src/live-text.ts:209 - stopped, editors, discarded, heard
- src/live-text.ts:212 - restarting
- src/live-text.ts:214 - apart
- src/live-text.ts:215 - copy, loading

**States**

| State | Meaning |
| --- | --- |
| alone | no copy is needed |
| loading | the merge code is loading |
| joining | asks the room for its copy |
| starting | brings its own draft in |
| in step | synced is true |
| catching up | synced and catching after a reconnect |
| apart | another page shows, the copy goes on by itself |
| stopped | the share ended |

**Must always hold**

- Words go into the copy once.
- A draft that cannot be placed stays as it is.
- A save waits until the copy caught up, but not for ever.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| alone | another tab opens the file | loading | - | `src/live-text.ts:370` |
| loading | ready, others here | joining | - | `src/live-text.ts:408` |
| joining | a copy answers | starting | answer to its own request | `src/live-text-copy.ts:448` |
| starting | versions agree | in step | - | `src/live-text-copy.ts:297` |
| starting | cannot be placed | joining | tried again later, a few times | `src/live-text-copy.ts:311` |
| in step | reconnect | catching up | - | `src/live-text.ts:373` |
| catching up | answer | in step | - | `src/live-text-copy.ts:464` |
| in step | another page opens | apart | - | `src/live-text.ts:450` |
| apart | the page shows again | joining | a new share takes over | `src/live-text.ts:433` |
| any | discard or close | stopped | - | `src/live-text.ts:435` |

## Edit together: the sharing side

Shares the page with guests by a link and writes what they type.

Type: implicit. Tests: tests/live-session.test.ts.

**Kept in**

- src/live-session.ts:133 - typed, receipts
- src/live-session.ts:137 - guests
- src/live-session.ts:138 - ended
- src/live-session.ts:139 - mirror
- src/live-session.ts:141 - writing
- src/live-session.ts:146 - resend
- src/share-control.ts:24 - state
- src/share-control.ts:27 - run

**States**

| State | Meaning |
| --- | --- |
| not sharing | no session |
| starting | the room is opening |
| sharing | guests get every render |
| reconnecting | the room dropped |
| ended | ended is true |

**Must always hold**

- The sharing tab checks each numbered retry in the same queue as the original letter. A repeated number never writes twice.
- The sharing tab answers numbered edits from known guests even when it refuses the text or the place. Only a positive receipt confirms a write. The render number for typing also advances after a refusal so the frame can show the current page.
- At the moment of writing, a retry needs the expected words and the same sequence of opening tags at each level down to the element. A change to a matching neighbour can make the position ambiguous. The guest can copy the words if the check fails. Changes to unrelated text can still go through.
- Picture, link, heading, size and bold changes check the same position against the render they name when the opening tag has copies.
- After a drop every guest gets the whole page again.
- A session ends when another site opens.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| not sharing | Share | starting | a site is open, not starting already | `src/share-control.ts:51` |
| starting | room ready | sharing | the site did not change | `src/share-control.ts:66` |
| starting | no room in time | not sharing | - | `src/live-session.ts:354` |
| sharing | guest returns on a new socket | sharing | send the whole page even if the guest kept their name and id | `src/live-session.ts:330` |
| sharing | numbered retry | sharing | answer a repeat from the saved result, check the place before writing a missing letter | `src/live-session.ts:218`, `src/live-session.ts:369` |
| sharing | socket drops | reconnecting | - | `src/live-session.ts:346` |
| reconnecting | back | sharing | whole page sent again | `src/live-session.ts:345` |
| sharing | Stop, or another site | ended | - | `src/share-control.ts:30` |

## Edit together: the guest side

Lets an invited person see and type on the shared page.

Type: implicit. Tests: tests/guest-copy.test.ts, tests/guest-recovery.test.ts, tests/live-session.test.ts and tests/native-save/native-share-live.spec.ts.

**Kept in**

- src/live-guest.ts:157 - room and view
- src/guest-recovery.ts:111 - left and ending
- src/live-guest.ts:263 - ready, last
- src/guest-recovery.ts:11 - pending letters, words kept for copying, pause and render numbers

**States**

| State | Meaning |
| --- | --- |
| joining | waiting for the room and the first page |
| in | the guest can type |
| reconnecting | either connection dropped or a send failed. The page takes no typing |
| drawing | the frame has a fresh page to draw |
| recovering | the sharing tab checks unconfirmed letters while typing stays paused |
| ended | the guest can still copy unconfirmed words |

**Must always hold**

- Each guest page numbers edits and Undo groups across frame reloads. Only the frame sees its own count restart.
- A socket opening cannot unlock typing. Only the frame can confirm it drew the fresh page.
- A drop cancels queued sends, including unfinished uploads. The frame finishes a composed character and the guest keeps the words.
- An older sharing tab gets no retries. The guest can copy words its page has not confirmed.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| joining | no answer in time | joining | the form offers Join again | `src/live-guest.ts:140` |
| joining | first page | in | frame ready | `src/live-guest.ts:283` |
| in | frame reloads | in | show unanswered words until the sharing tab answers and start a new Undo group | `src/guest-recovery.ts:41` |
| drawing or recovering | frame reloads | same | ignore old draws and continue recovery on the new frame | `src/live-guest.ts:295` |
| joining, in, drawing or recovering | socket drops or send fails | reconnecting | pause and forget old draws | `src/live-guest.ts:160`, `src/live-guest.ts:176` |
| reconnecting | sharing tab lost | reconnecting | try again during its grace period | `src/live-guest.ts:184` |
| reconnecting | retry after HTTP 410 also says sharing ended | ended | stop waiting immediately | `src/live-guest.ts:195` |
| reconnecting | whole page arrives | drawing | includes components and styles | `src/live-guest.ts:331` |
| drawing | frame confirms this draw | recovering | pending letters and a host that checks retries | `src/guest-recovery.ts:84` |
| drawing or recovering | frame confirms this draw | in | the page covers every retry. Keep words without a receipt for copying | `src/guest-recovery.ts:84` |
| recovering | no further page covers the retry within ten seconds | in | the guest already saw a fresh page. Keep unanswered words for copying | `src/guest-recovery.ts:100` |
| in | a late answer confirms a write or refuses connected typing after a reload | in | take those words out of the box | `src/guest-recovery.ts:59` |
| in or ended | Copy | same | show the check for 2.5 seconds and clear only the words the clipboard accepted | `src/guest-copy.ts:50` |
| any | session ends or grace runs out | ended | finish typing and keep unconfirmed text in the end note | `src/live-guest.ts:169` |

## Typing on the page

Writes letters typed in the preview into the source, in the order typed.

Type: implicit. Tests: tests/page-structure-controller.test.ts, tests/guest-text-edits.test.ts, tests/native-save/native-page-together.spec.ts.

**Kept in**

- src/controllers/page-structure-controller.ts:767 - nativeTextEditQueue
- src/controllers/page-structure-controller.ts:772 - typings
- src/components/native-preview-runtime.js:47 - editing
- src/components/native-preview-runtime.js:48 - editingText

**States**

| State | Meaning |
| --- | --- |
| not typing | editing is empty |
| typing | an element is being edited |
| queued | letters wait for the ones before |
| written | the source holds them |
| refused | the text could not be placed; the page is drawn again |

**Must always hold**

- Letters are written in order. When one write includes several letters, it confirms them together.
- A letter says which text it was typed on, and that text is one the source had.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| not typing | click into text | typing | - | `src/components/native-preview-runtime.js:3115` |
| typing | a letter | queued | - | `src/components/native-preview-runtime.js:3168` |
| queued | its turn | written | the element is found | `src/controllers/page-structure-controller.ts:779` |
| queued | someone else changed the text | written | moved past their change when it does not overlap | `src/controllers/page-structure-controller.ts:808` |
| queued | overlaps their change | refused | - | `src/controllers/page-structure-controller.ts:810` |
| refused | drawn again | typing | - | `src/controllers/page-structure-controller.ts:905` |

## Undo history of a page

Decides which step Undo and Redo take, and refuses when the text moved on.

Type: explicit. Tests: tests/draft-store.test.ts and tests/per-person-undo.test.ts.

**Kept in**

- src/draft-store.ts:300 - journals (undo and redo stacks)
- src/draft-store.ts:301 - typing
- src/draft-store.ts:302 - running
- src/draft-store.ts:303 - holds

**States**

| State | Meaning |
| --- | --- |
| ready | no step runs and nothing holds the history |
| typing open | a typing session has a start that is not a step yet |
| held | another operation keeps Undo waiting |
| running | an Undo or Redo is under way |
| cleared | a step no longer matched the text, so the history was emptied |

**Must always hold**

- A step runs only on the exact text it left behind.
- The step moves between the stacks only when it is still the top one.
- A step whose companions or storage refuse is put back whole.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| ready | the user types | typing open | - | `src/draft-store.ts:480` |
| typing open | another action, or Undo | ready | becomes one step; unchanged text makes no step | `src/draft-store.ts:440` |
| ready | Undo or Redo | running | not blocked and the step still matches | `src/draft-store.ts:750` |
| running | done | ready | the same journal and top step | `src/draft-store.ts:777` |
| running | refused | ready | text and record are put back | `src/draft-store.ts:833` |
| ready | the file changed outside the history | cleared | single-file steps only | `src/draft-store.ts:760` |
| ready | an operation takes hold | held | counted, released once | `src/draft-store.ts:854` |
| held | the last hold is released | ready | - | `src/draft-store.ts:862` |

## Page operation step (move, delete, create)

One undoable step for a change to several files and their drafts.

Type: explicit. Tests: tests/native-operation-history.test.ts, tests/native-structural-history.test.ts.

**Kept in**

- src/page-builder/native-operation-history.ts:42 - state
- src/page-builder/native-operation-history.ts:44 - lateStep
- src/page-builder/native-operation-history.ts:46 - adopted

**States**

| State | Meaning |
| --- | --- |
| prepared | planned, nothing written |
| applied | drafts and open files hold the change |
| undone | they are as before |
| failed | something could not be put back |

**Must always hold**

- Drafts and open editors change together.
- A draft another writer changed is never overwritten.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| prepared | apply | applied | every file still matches the plan | `src/page-builder/native-operation-history.ts:152` |
| applied | undo | undone | same check | `src/page-builder/native-operation-history.ts:152` |
| undone | redo | applied | same check | `src/page-builder/native-operation-history.ts:152` |
| any | a file no longer matches | same state | refused with a reason | `src/page-builder/native-operation-history.ts:82` |
| any | the write fails and the way back fails | failed | - | `src/page-builder/native-operation-history.ts:170` |

## Start of the editor

Decides at start whether to show the sign-in page, the setup wizard or a site.

Type: explicit. Tests: tests/boot-controller.test.ts, tests/auto-signin.test.ts.

**Kept in**

- src/controllers/boot-controller.ts:92 - state
- src/controllers/boot-controller.ts:91 - listLoaded
- src/controllers/boot-controller.ts:93 - listRequest
- src/controllers/boot-controller.ts:94 - cancelAuto
- src/controllers/boot-controller.ts:96 - boots

**States**

| State | Meaning |
| --- | --- |
| uninitialized | nothing read yet, or signed out |
| loading | the repository list is loading |
| ready | the list is in |
| failed | the list could not be read |
| automatic sign-in | cancelAuto is set, a timer runs |

**Must always hold**

- Only the latest start owns the screen.
- Automatic sign-in is tried once per tab session.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| uninitialized | start, signed in | loading | - | `src/controllers/boot-controller.ts:277` |
| loading | list read | ready | - | `src/controllers/boot-controller.ts:278` |
| loading | read fails | failed | - | `src/controllers/boot-controller.ts:279` |
| uninitialized | start, signed out, signed in before | automatic sign-in | once per tab session | `src/controllers/boot-controller.ts:213` |
| automatic sign-in | Use the button instead | uninitialized | - | `src/controllers/boot-controller.ts:220` |
| failed | menu opened | loading | - | `src/controllers/boot-controller.ts:113` |
| any | sign out | uninitialized | - | `src/controllers/boot-controller.ts:284` |

## Editor workspace

Says which account, site and branch is open, so late answers for another one are dropped.

Type: explicit. Tests: tests/workspace-session.test.ts, tests/workspace-session-guard.test.ts.

**Kept in**

- src/workspace-session.ts:126 - load, open

**States**

| State | Meaning |
| --- | --- |
| empty | no site is open |
| open | open names the account, site, branch and view |

**Must always hold**

- Every slow answer checks a stamp taken when it was asked.
- Each load gets a new number.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| empty | open a site | open | - | `src/workspace-session.ts:139` |
| open | another site, branch or version | open | older stamps stop holding | `src/workspace-session.ts:140` |
| open | the same site loads again | open | older stamps report 'generation' | `src/workspace-session.ts:135` |

## Connecting an agent with OAuth: request, code, permission

Turns a user's Allow into one permission for one site and branch.

Type: explicit. Tests: tests/mcp-oauth.test.ts, tests/oauth-pending.test.ts, tests/oauth-limits.test.ts.

**Kept in**

- worker/oauth.ts:358 - oauth-request record
- worker/oauth.ts:441 - oauth-code record
- worker/oauth-pending.ts:31 - the account's list of what is open

**States**

| State | Meaning |
| --- | --- |
| requested | a request record waits for the user |
| code issued | the request is gone, a code waits |
| permission given | the code is gone, a grant exists |
| denied | the user cancelled |
| expired or used | the record is gone |

**Must always hold**

- Each request and each code is used once.
- The account that allowed it is the account that asked.
- At most a fixed number are open per account.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| requested | Allow | code issued | request consumed, same session | `worker/oauth.ts:421` |
| requested | Cancel | denied | - | `worker/oauth.ts:429` |
| code issued | token asked | permission given | code consumed, client, address and proof key match | `worker/oauth.ts:497` |
| code issued | a second use | expired or used | - | `worker/oauth.ts:499` |
| requested | a second Allow | expired or used | - | `worker/oauth.ts:423` |

## Agent owner takeover

Moves the right to receive commands from one tab to another without losing a change.

Type: explicit. Tests: tests/agent-owner.test.ts.

**Kept in**

- src/agent-owner.ts:23 - fence, paused, takingOver

**States**

| State | Meaning |
| --- | --- |
| owner | not paused, the number is current |
| taking over | paused and takingOver are true |
| stopped | paused stays true after a failure |

**Must always hold**

- Commands under the old number are refused.
- A failed takeover never admits commands.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| owner | takeover | taking over | not taking over already | `src/agent-owner.ts:43` |
| taking over | the drafts changed while they were read | taking over | read and loaded again until the deadline | `src/agent-owner.ts:71` |
| taking over | drafts read, number raised | owner | the drafts did not change meanwhile; open changes are reconciled again under the new number | `src/agent-owner.ts:70` |
| taking over | fails | stopped | - | `src/agent-owner.ts:74` |

## Edit receipt

The stored proof of what happened to an agent's change, so a repeat never applies it twice.

Type: explicit. Tests: tests/agent-records.test.ts, tests/agent-cancellation.test.ts.

**Kept in**

- src/agent-records.ts:78 - Fence (cancelled, revoked, retired, waiting)
- src/agent-records.ts:332 - receipt record
- src/agent-records.ts:144 - storage status (problem, stopped)

**States**

| State | Meaning |
| --- | --- |
| unknown | nothing is stored |
| applied | a receipt exists |
| waiting | the change waits for the user |
| cancelled | refused before it landed |
| retired | too old, only the id is kept |
| revoked | the permission ended |

**Must always hold**

- A change is applied at most once.
- 'Cancelled' is said only when the change surely did not land.
- Drafts and receipt are stored in one transaction.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| unknown | commit | applied | owner number, revision and drafts all match | `src/agent-records.ts:332` |
| unknown | cancel | cancelled | - | `src/agent-records.ts:503` |
| applied | cancel | applied | the receipt wins | `src/agent-records.ts:495` |
| unknown | must wait for the user | waiting | - | `src/agent-records.ts:535` |
| waiting | commit | applied | - | `src/agent-records.ts:332` |
| applied | 24 hours or 1,000 receipts | retired | - | `src/agent-records.ts:111` |
| any | Disconnect MCP | revoked | - | `src/agent-records.ts:655` |

## Draft recovery at start

Moves drafts from older storage into the database, and sets damaged ones aside, when the editor opens.

Type: implicit. Tests: tests/drafts.test.ts.

**Kept in**

- src/drafts-recovery.ts:91 - recoverDrafts (its result stands in for the database until done)
- src/drafts.ts:273 - recovery

**States**

| State | Meaning |
| --- | --- |
| none | no old drafts were found, so the module is not loaded |
| recovering | old records are being copied |
| recovered | the database holds them and the old ones are removed |
| kept in old storage | no database is available |

**Must always hold**

- An old record is removed only after its copy is stored.
- A damaged record is set aside with a notice, not deleted silently.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| none | an old draft is found at load | recovering | - | `src/drafts.ts:363` |
| recovering | a record is stored in the database | recovered | the old copy goes only while it is unchanged | `src/drafts-recovery.ts:259` |
| recovering | no database | kept in old storage | - | `src/drafts-recovery.ts:94` |

## Opening a file

Reads a file and mounts its editor; a newer click wins.

Type: implicit. Tests: tests/source-pane-controller.test.ts, tests/workspace-mount.test.ts.

**Kept in**

- src/workspace-mount.ts:288 - editorRequest
- src/workspace-mount.ts:284 - disposeEditor
- src/controllers/source-pane-controller.ts:103 - view.fileGeneration

**States**

| State | Meaning |
| --- | --- |
| none | no file is open |
| reading | the text is being fetched |
| mounted | disposeEditor is set |
| failed | the reason is shown in the pane |

**Must always hold**

- Only the last file clicked is mounted.
- The previous editor is closed before the next one mounts.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| none | click a file | reading | the load still holds | `src/controllers/source-pane-controller.ts:103` |
| reading | text arrives | mounted | same generation | `src/controllers/source-pane-controller.ts:132` |
| reading | another file clicked | reading | the older answer is dropped | `src/controllers/source-pane-controller.ts:132` |
| reading | read fails | failed | same generation | `src/controllers/source-pane-controller.ts:151` |
| mounted | another file opens | none | - | `src/workspace-mount.ts:300` |

## Deploy status after a save

Follows the site's build after a save and says when it is live.

Type: implicit. Tests: tests/change-status.test.ts and tests/native-save/native-change-status.spec.ts.

**Kept in**

- src/deploy-status.ts:22 - current
- src/deploy-status.ts:23 - settle
- src/components/site-actions.ts:75 - tracking
- src/components/site-actions.ts:76 - timer
- src/components/site-actions.ts:78 - following

**States**

| State | Meaning |
| --- | --- |
| none | nothing is shown |
| waiting | no build was found yet |
| building | the build runs |
| live | final, clears after 4 seconds |
| failed | final, stays |
| stopped following | the time limit passed |
| unknown | the save succeeded, but the build could not be checked |

**Must always hold**

- A status that is not final always has a next check planned.
- A newer save replaces the older one's status.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| none | saved | waiting | - | `src/components/site-actions.ts:142` |
| waiting | build found | building | - | `src/components/site-actions.ts:176` |
| building | build done | live | - | `src/components/site-actions.ts:176` |
| building | build failed | failed | - | `src/components/site-actions.ts:176` |
| waiting or building | sign-in ended or five checks failed in a row | unknown | same save and branch | `src/components/site-actions.ts:173` |
| unknown | Check again | latest build status or unknown | one check at a time for the same save and branch | `src/components/site-actions.ts:153` |
| building | time limit | stopped following | - | `src/components/site-actions.ts:175` |
| live | 4 seconds | none | - | `src/deploy-status.ts:32` |
| any | another site or branch | none | - | `src/components/site-actions.ts:193` |

## Work finished on a site or branch not shown

Counts what finished elsewhere in the repository menu, and shows it when the user goes there.

Type: implicit. Tests: tests/finished-elsewhere.test.ts; tests/native-save/native-switch-mid-work.spec.ts; tests/native-save/native-publish-run.spec.ts covers a failed save.

**Kept in**

- src/finished-elsewhere.ts:88 - notes (one per account, site and branch)
- src/finished-elsewhere.ts:92 - opening (the note just clicked)

**States**

| State | Meaning |
| --- | --- |
| nothing noted | the work shows where the user is |
| noted | the menu counts it: saved, save failed, files added, agent or Media changes |
| opening | the note was clicked and its site loads |

**Must always hold**

- Work on the site and branch shown is never noted here.
- A note stays until its site was shown, also when that load fails.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| nothing noted | a save, a failed save or other work ends elsewhere | noted | that site and branch is not shown | `src/finished-elsewhere.ts:99` |
| noted | click | opening | - | `src/finished-elsewhere.ts:134` |
| opening | the site is shown | nothing noted | the Publish panel opens, and says why a save failed | `src/finished-elsewhere.ts:143` |
| opening | another site loads | noted | - | `src/finished-elsewhere.ts:130` |

## Viewing and restoring an earlier version

Shows an older version of the file and can put it back as a new commit.

Type: implicit. Tests: tests/version-view.test.ts, which also covers a restore refused for another account.

**Kept in**

- src/version-view.ts:98 - versionView
- src/version-view.ts:99 - versionRequest
- src/version-view.ts:100 - versionDialog

**States**

| State | Meaning |
| --- | --- |
| latest | versionView is empty |
| loading | a version is being read |
| viewing | versionView holds it and the bar shows |
| asking | the restore question is open |
| restoring | the request is on its way |

**Must always hold**

- A restore that happened on GitHub is always reported.
- Nothing is restored over an unpublished draft of the same file.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| latest | pick a version | loading | - | `src/version-view.ts:112` |
| loading | text arrives | viewing | newest request, same file | `src/version-view.ts:116` |
| viewing | Restore this version | asking | no draft for the file | `src/version-view.ts:161` |
| asking | confirmed | restoring | the same view | `src/version-view.ts:183` |
| restoring | done | latest | the same view | `src/version-view.ts:189` |
| restoring | another account is signed in | viewing | nothing is written; the notice offers the way back | `src/version-view.ts:193` |
| viewing | the file or site changes | latest | - | `src/version-view.ts:140` |

## History panel

Lists the commits of a file or site and restores one.

Type: implicit. Tests: tests/history-controller.test.ts, tests/history.test.ts.

**Kept in**

- src/controllers/history-controller.ts:37 - openings
- src/controllers/history-controller.ts:40 - lifetime
- src/controllers/history-controller.ts:41 - pending
- src/components/commit-history.ts:103 - loading
- src/components/commit-history.ts:104 - restoring
- src/components/commit-history.ts:105 - disposed

**States**

| State | Meaning |
| --- | --- |
| closed | no panel |
| opening | pending holds the promise |
| open | the list shows |
| restoring | restoring is true, the buttons are locked |
| closed while restoring | the answer is still reported |

**Must always hold**

- A restore that finishes after the panel closed is still said.
- Two restores never run at once.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| closed | open | opening | the same request is shared | `src/controllers/history-controller.ts:70` |
| opening | loaded | open | newest opening | `src/controllers/history-controller.ts:77` |
| open | restore | restoring | not restoring already, no draft | `src/components/commit-history.ts:158` |
| restoring | done | open | - | `src/components/commit-history.ts:176` |
| restoring | another account is signed in | open | nothing is written; the notice offers the way back | `src/components/commit-history.ts:124` |
| restoring | the context moved | closed while restoring | reported through onRestoreSkipped | `src/components/commit-history.ts:170` |
| any | close | closed | - | `src/controllers/history-controller.ts:54` |

## Moving, renaming and deleting pages and files

Asks, then changes files, unless something moved while the question was open.

Type: implicit. Tests: tests/pages-controller.test.ts, tests/file-operations-controller.test.ts, tests/native-save/native-file-move-race.spec.ts.

**Kept in**

- src/controllers/pages-controller.ts:94 - since, key, drafts (what was true when the button was pressed)
- src/controllers/pages-controller.ts:95 - cancelled

**States**

| State | Meaning |
| --- | --- |
| asked | the stamp is taken |
| reading | links and files are read |
| question open | a dialog waits |
| done | the guarded edit landed |
| refused | something changed |

**Must always hold**

- The files changed are the files the question named.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| asked | press Delete | reading | - | `src/controllers/pages-controller.ts:94` |
| reading | index ready | question open | the stamp holds | `src/controllers/pages-controller.ts:98` |
| question open | confirmed | done | stamp and drafts are the same | `src/controllers/pages-controller.ts:159` |
| question open | cancelled | asked | - | `src/controllers/pages-controller.ts:160` |
| question open | a file changed | refused | - | `src/controllers/pages-controller.ts:161` |
| asked | rename or move | reading | - | `src/controllers/file-operations-controller.ts:130` |

## Loading a site, with a kept copy first

Shows the last copy at once, then checks GitHub for a newer one.

Type: implicit. Tests: tests/workspace-boot.test.ts, tests/warm-copy.test.ts.

**Kept in**

- src/workspace-boot.ts:174 - at (the load's stamp)
- src/workspace-boot.ts:324 - keptSaid

**States**

| State | Meaning |
| --- | --- |
| loading | the snapshot is read |
| kept copy shown | drawn from this browser, not checked yet |
| current | GitHub confirmed or gave the commit |
| not checked | the check failed and is asked again on the next look |

**Must always hold**

- A kept copy is said to be up to date only after GitHub agreed.
- A superseded load draws nothing.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| loading | a kept copy exists | kept copy shown | - | `src/workspace-boot.ts:330` |
| kept copy shown | the same commit | current | - | `src/workspace-boot.ts:357` |
| kept copy shown | a newer commit | current | folded in, or loaded again | `src/workspace-boot.ts:356` |
| kept copy shown | the check fails | not checked | - | `src/workspace-boot.ts:348` |
| not checked | tab shown again | kept copy shown | the load still holds | `src/workspace-boot.ts:353` |
| kept copy shown | a newer check took over | kept copy shown | asks again, twice in a row at most | `src/workspace-boot.ts:338` |

## Repository list

Loads the account's repositories and keeps the newest list.

Type: implicit. Tests: tests/repository-list.test.ts, tests/repository-loading.test.ts.

**Kept in**

- src/repository-list.ts:68 - listings

**States**

| State | Meaning |
| --- | --- |
| not loaded | no list |
| loading | a listing runs |
| loaded | the list shows |

**Must always hold**

- An older listing never replaces a newer one.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| not loaded | start or menu | loading | - | `src/repository-list.ts:70` |
| loading | a newer listing begins | loading | the older one is dropped | `src/repository-list.ts:70` |
| loaded | switch account | not loaded | the page loads again | `src/repository-list.ts:282` |
| loaded | sign out | not loaded | the page loads again | `src/repository-list.ts:315` |

## Setup wizard steps

Leads a new user from GitHub sign-in to a first site.

Type: implicit. Tests: tests/setup-wizard.test.ts, tests/setup-entry-controller.test.ts, tests/setup-host.test.ts.

**Kept in**

- src/components/setup-wizard.ts:111 - state (step, busy, manual, repo)
- src/components/setup-wizard.ts:131 - destroyed
- src/components/setup-wizard.ts:141 - lookingForManual
- src/controllers/setup-entry-controller.ts:22 - wizard
- src/controllers/setup-entry-controller.ts:24 - dismissed
- src/controllers/setup-entry-controller.ts:25 - mounts
- src/controllers/setup-entry-controller.ts:26 - pending
- src/setup-host.ts:195 - wizardCreated
- src/setup-host.ts:321 - waitingForRepositories

**States**

| State | Meaning |
| --- | --- |
| connect | GitHub is not connected |
| create | the form for a new site |
| creating | state.busy is true |
| waiting for a site made by hand | state.manual is set |
| open | the site exists |
| left | the wizard was closed, the welcome page shows |
| removed | destroyed is true |

**Must always hold**

- A site that was created can always be opened from what is on screen.
- A closed wizard changes nothing on screen.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| connect | GitHub connected | create | - | `src/components/setup-wizard.ts:171` |
| create | Create site | creating | - | `src/components/setup-wizard.ts:454` |
| creating | done | open | the wizard is still there | `src/components/setup-wizard.ts:475` |
| creating | failed | create | - | `src/components/setup-wizard.ts:482` |
| creating | another account is signed in | create | nothing is made; the form offers to sign in again | `src/setup-actions.ts:93` |
| creating | GitHub will not let the editor create it | waiting for a site made by hand | - | `src/components/setup-wizard.ts:485` |
| waiting for a site made by hand | found | open | same request | `src/components/setup-wizard.ts:149` |
| waiting for a site made by hand | I've created it | waiting for a site made by hand | join the same check or start one, and report the answer while this step stays open | `src/components/setup-wizard.ts:144` |
| creating | X | left | - | `src/components/setup-wizard.ts:567` |
| left | Continue with GitHub or Add from GitHub | open | the site finished on the same account and the welcome page is still current | `src/setup-host.ts:327` |
| left | Continue with GitHub | connect | no repository is known yet | `src/controllers/setup-entry-controller.ts:62` |
| any | removed | removed | - | `src/components/setup-wizard.ts:602` |

## First files of a new site

Adds a new site's starting files in two steps, and lets the user finish if it stops half way.

Type: implicit. Tests: tests/create-site.test.ts, tests/starting-point.test.ts, tests/setup-host.test.ts.

**Kept in**

- worker/first-commit.ts:90 - head (the last commit made)
- src/setup-host.ts:239 - partial-start record in localStorage

**States**

| State | Meaning |
| --- | --- |
| empty | no commit yet |
| first file in | one commit exists |
| complete | every file is in |
| stopped half way | the record names the files that are in |

**Must always hold**

- A half-made site offers its missing files until they are added or refused.
- The files already in are never overwritten.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| empty | first file committed | first file in | retried while GitHub is not ready | `worker/first-commit.ts:83` |
| first file in | the rest committed | complete | - | `worker/first-commit.ts:94` |
| first file in | the rest fails | stopped half way | - | `worker/first-commit.ts:97` |
| stopped half way | Finish adding | complete | the same repository and load | `src/setup-host.ts:267` |

## Reconnect budget shared by tabs

Lets one tab at a time retry a dropped line, at most a few times.

Type: implicit. Tests: tests/agent-recovery.test.ts.

**Kept in**

- src/agent-recovery.ts:68 - timer, renewal, nextAttemptAt
- src/agent-recovery.ts:69 - disposed, running, flight
- src/agent-recovery.ts:70 - generation
- src/agent-recovery.ts:78 - stored record: lease, attempts, since, retryAt, paused, quota

**States**

| State | Meaning |
| --- | --- |
| ok | no lease and no attempts |
| waiting | a lease is held and a try is planned |
| trying | running is true |
| paused | tries used up or refused |
| quota | the service set a time |
| disposed | this tab let go |

**Must always hold**

- One tab holds the lease.
- At most five tries in one window.
- A closed tab's lease runs out. If it lets go before its first retry, the new owner opens one connection.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| ok | a drop is reported | waiting | not paused, no lease | `src/agent-recovery.ts:168` |
| waiting | time comes | trying | the lease is still ours, nothing changed | `src/agent-recovery.ts:184` |
| trying | works | ok | - | `src/agent-recovery.ts:212` |
| trying | fails | waiting | - | `src/agent-recovery.ts:225` |
| waiting | tries used up | paused | - | `src/agent-recovery.ts:137` |
| paused | Retry | trying | a fresh budget | `src/agent-recovery.ts:254` |
| any | quota answer | quota | - | `src/agent-recovery.ts:164` |
| waiting | the tab closes | ok | the lease is released | `src/agent-recovery.ts:269` |

## Connect to MCP button

One button and a dot that connect, wait for and disconnect an agent.

Type: implicit. Tests: tests/agent-menu-host.test.ts, tests/agent-menu-resume.test.ts, tests/native-save/native-mcp-menu.spec.ts.

**Kept in**

- src/components/agent-menu.ts:116 - token, tokenId
- src/components/agent-menu.ts:119 - failedOn
- src/components/agent-menu.ts:122 - stuckOn
- src/components/agent-menu.ts:124 - triedTakeover
- src/components/agent-menu.ts:125 - disposed, changing, remote, activation
- src/components/agent-menu.ts:134 - ownerPaused
- src/components/agent-menu.ts:136 - transportMode
- src/components/agent-menu.ts:142 - workspaceChanged
- src/components/agent-menu.ts:143 - transportState

**States**

| State | Meaning |
| --- | --- |
| closed | no site is open |
| off | remote is false |
| connecting | transportMode is still pending |
| waiting | a token was copied and no agent used it |
| connected | an agent used a connection |
| failed | the last press failed |
| workspace-changed | another site is open |

**Must always hold**

- 'connecting' ends in a state the user can press.
- Work of an older activation writes nothing.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| off | Connect to MCP | connecting | not changing | `src/components/agent-menu.ts:735` |
| connecting | the connection code could not load | failed | same activation, even with an existing connection | `src/components/agent-menu.ts:174` |
| connecting | the connection code loaded | waiting | same activation | `src/components/agent-menu.ts:175` |
| waiting | an agent calls | connected | - | `src/components/agent-menu.ts:180` |
| connected | Disconnect MCP | off | one change at a time | `src/components/agent-menu.ts:830` |
| any | another site opens | workspace-changed | - | `src/components/agent-menu.ts:1121` |
| workspace-changed | resume | connecting | - | `src/components/agent-menu.ts:934` |

## Stopped agents

Remembers which agents the user stopped.

Type: implicit. Tests: tests/agent-stops.test.ts.

**Kept in**

- src/agent-stops.ts:21 - here
- src/agent-stops.ts:23 - read
- src/agent-stops.ts:31 - list in localStorage

**States**

| State | Meaning |
| --- | --- |
| allowed | the name is not listed |
| stopped | listed here or in storage |

**Must always hold**

- A stop holds in every tab of this browser until the connection ends.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| allowed | Stop | stopped | - | `src/agent-stops.ts:28` |
| stopped | Disconnect MCP | allowed | - | `src/agent-stops.ts:36` |
| allowed | stopped in another tab | stopped | - | `src/agent-stops.ts:47` |

## Helper on the user's computer

Starts a coding agent for each pin, passes on answers and stops it when done.

Type: implicit. Tests: tests/editor-helper.test.ts.

**Kept in**

- helper/src/helper.ts:122 - work
- helper/src/helper.ts:123 - queue
- helper/src/helper.ts:126 - stopping
- helper/src/helper.ts:127 - abandoned
- helper/src/helper.ts:130 - heard
- helper/src/helper.ts:132 - stoppedNames
- helper/src/helper.ts:359 - relist

**States**

| State | Meaning |
| --- | --- |
| queued | too many agents run |
| working | an agent has the pin |
| asking | an approval waits on the pin |
| idle | nothing to do, kept for a while |
| closed | the agent was stopped |
| stopping | the helper ends |

**Must always hold**

- Every pin taken is answered or handed back.
- One approval per pin at a time.
- A message is acted on once.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| queued | an agent leaves | working | not stopping | `helper/src/helper.ts:187` |
| working | the agent wants permission | asking | not closed | `helper/src/helper.ts:160` |
| asking | the user answers | working | the same question | `helper/src/helper.ts:306` |
| asking | time runs out | working | counts as no | `helper/src/helper.ts:170` |
| working | a new message | working | only when it is new | `helper/src/helper.ts:293` |
| idle | time passes | closed | - | `helper/src/helper.ts:177` |
| any | the helper is closed | stopping | every open pin is answered | `helper/src/helper.ts:331` |

## Preview link sharing

Gives out a link that shows the unpublished site while this tab is open.

Type: implicit. Tests: tests/preview-share.test.ts, tests/preview-host.test.ts.

**Kept in**

- src/preview-control.ts:86 - state
- src/preview-control.ts:88 - shown
- src/preview-control.ts:89 - serving
- src/preview-control.ts:90 - run
- src/preview-control.ts:92 - starts
- src/preview-control.ts:97 - held

**States**

| State | Meaning |
| --- | --- |
| off | no link |
| starting | the link is being made |
| on | the link is served |
| reconnecting | the room dropped |
| stopping | being turned off |

**Must always hold**

- A link is shown only once this tab serves it.
- The state belongs to the site on screen.
- A failed turn off leaves the link on and says so.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| off | Share preview | starting | not starting already | `src/preview-control.ts:174` |
| starting | served | on | the same site, newest start | `src/preview-control.ts:205` |
| starting | room did not open | off | the server is told | `src/preview-control.ts:198` |
| on | room drops | reconnecting | - | `src/preview-control.ts:124` |
| on | Turn off | stopping | - | `src/preview-control.ts:223` |
| stopping | server agrees | off | - | `src/preview-control.ts:229` |
| stopping | server fails | on | - | `src/preview-control.ts:225` |
| any | another site opens | off | or that site's own link | `src/preview-control.ts:146` |

## Serving a preview to visitors

Answers visitors' requests with the site as it is in the editor now.

Type: implicit. Tests: tests/preview-wire.test.ts, tests/preview-room-converge.test.ts.

**Kept in**

- src/preview-serve.ts:138 - count, version
- src/preview-serve.ts:141 - answered
- src/preview-serve.ts:142 - working
- src/preview-serve.ts:144 - visitors, closed, keyed
- src/preview-serve.ts:147 - looking, entering, looks
- src/preview-serve.ts:149 - told

**States**

| State | Meaning |
| --- | --- |
| nobody in | visitors is 0 |
| watching | files are looked at every few seconds |
| new version | answers are forgotten, visitors draw again |
| closed | closed is true |

**Must always hold**

- An answer made for an older version is not kept.
- One look at the files at a time.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| nobody in | first visitor | watching | looks once before the hello | `src/preview-serve.ts:242` |
| watching | a file or save changed | new version | - | `src/preview-serve.ts:181` |
| new version | told | watching | - | `src/preview-serve.ts:185` |
| watching | end | closed | - | `src/preview-serve.ts:226` |

## A visitor's preview page

Shows the preview, says when the editor is closed, and looks again.

Type: implicit. Tests: tests/preview-wire.test.ts, tests/preview-host.test.ts.

**Kept in**

- src/preview-visit.ts:62 - room
- src/preview-visit.ts:65 - frame
- src/preview-visit.ts:66 - drawing, drawAgain
- src/preview-visit.ts:68 - awaited
- src/preview-visit.ts:69 - looks, look, ended
- src/preview-visit.ts:71 - down

**States**

| State | Meaning |
| --- | --- |
| looking | no room yet |
| shown | a frame is on show |
| drawing again | the next frame loads behind it |
| not running | the editor is closed; looks again later |
| over | ended is true |

**Must always hold**

- The page keeps its place when drawn again.
- A link that ended is not looked at again.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| looking | room ready | shown | - | `src/preview-visit.ts:267` |
| shown | site changed | drawing again | one at a time, then once more | `src/preview-visit.ts:163` |
| drawing again | loaded | shown | - | `src/preview-visit.ts:215` |
| shown | editor closed | not running | - | `src/preview-visit.ts:276` |
| not running | time passes | looking | only while visible | `src/preview-visit.ts:232` |
| any | link ended or invalid | over | - | `src/preview-visit.ts:274` |

## Messages between editor and preview frame

Pairs each question with its answer and drops answers about an older page.

Type: implicit. Tests: tests/preview-link.test.ts, tests/preview-protocol.test.ts.

**Kept in**

- src/components/preview-link.ts:58 - version, token, lastId, load
- src/components/preview-link.ts:60 - painted
- src/components/preview-link.ts:63 - staleClick
- src/components/preview-link.ts:64 - pending
- src/components/preview-link.ts:66 - posted

**States**

| State | Meaning |
| --- | --- |
| current | the last render is the one on screen |
| stale | a newer render was asked for |
| waiting | a question has no answer yet |

**Must always hold**

- Every question ends: answer, time or reload.
- A click on an old page is not applied to the new one.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| current | a new render is asked | stale | older questions end | `src/components/preview-link.ts:145` |
| stale | frame reports that render | current | - | `src/components/preview-link.ts:106` |
| current | ask | waiting | - | `src/components/preview-link.ts:135` |
| waiting | answer or time | current | - | `src/components/preview-link.ts:129` |
| stale | a click | stale | the next selection counts as the click | `src/components/preview-link.ts:107` |

## Editing one field

Groups the letters typed in one field into one Undo step and lets Escape take them back.

Type: implicit. Tests: tests/native-element-fields.test.ts, tests/component-typing-hold.test.ts.

**Kept in**

- src/page-builder/components.ts:1721 - expected, closed, wrote, writing
- src/page-builder/components.ts:1803 - textRefused, patching, shown

**States**

| State | Meaning |
| --- | --- |
| open | nothing written |
| writing | wrote is true |
| stale | the source moved on without it |
| closed | closed is true |

**Must always hold**

- A field writes only onto the text it last wrote.
- Escape takes back only this field's own letters.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| open | types | writing | the source is as expected | `src/page-builder/components.ts:1785` |
| writing | Enter or leaves | closed | - | `src/page-builder/components.ts:1734` |
| writing | Escape | closed | taken back when still its own | `src/page-builder/components.ts:1744` |
| writing | another change | stale | - | `src/page-builder/components.ts:1763` |
| stale | types | closed | refused | `src/page-builder/components.ts:1768` |

## Dragging an item onto the page

Follows a drag and puts the item where it is dropped, or nowhere.

Type: implicit. Tests: tests/block-drag-session.test.ts, tests/native-save/native-block-drag.spec.ts.

**Kept in**

- src/page-builder/insert-drag.ts:97 - crossed, ended, active
- src/page-builder/block-drag-session.ts:40 - want, answered
- src/page-builder/block-drag-session.ts:44 - probing, restep, ended
- src/page-builder/block-drag-session.ts:50 - overTree, latest

**States**

| State | Meaning |
| --- | --- |
| pressed | not moved far enough |
| dragging | active is true |
| place known | the page answered for this point |
| asking | probing is true |
| dropped | ended is true |

**Must always hold**

- A drop lands where the pointer was released, or not at all.
- A drag ends once.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| pressed | moved past the threshold | dragging | - | `src/page-builder/insert-drag.ts:234` |
| dragging | pointer moves | asking | - | `src/page-builder/block-drag-session.ts:112` |
| asking | the page answers | place known | not ended | `src/page-builder/block-drag-session.ts:83` |
| place known | release | dropped | the place accepts it | `src/page-builder/block-drag-session.ts:142` |
| asking | release | dropped | decided by a probe at the release point | `src/page-builder/block-drag-session.ts:148` |
| dragging | Escape or cancel | dropped | nothing is placed | `src/page-builder/insert-drag.ts:220` |

## Selection on the page

Keeps the selected element, its toolbar and the open file together.

Type: implicit. Tests: tests/preview-selection-controller.test.ts.

**Kept in**

- src/controllers/preview-selection-controller.ts:66 - pending
- src/controllers/preview-selection-controller.ts:67 - pendingInstance
- src/controllers/preview-selection-controller.ts:68 - sourceIntent

**States**

| State | Meaning |
| --- | --- |
| nothing selected | no selection |
| selected | the element and its file are open |
| waiting for its file | pending is set |
| waiting for its host | pendingInstance is set |
| refused | the source had changed |

**Must always hold**

- The toolbar belongs to the element selected.
- A waiting click counts only in the load it was made in.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| nothing selected | click | selected | the painted source is the current one | `src/controllers/preview-selection-controller.ts:139` |
| nothing selected | click in a component | waiting for its host | - | `src/controllers/preview-selection-controller.ts:130` |
| waiting for its host | answer | selected | nothing changed meanwhile | `src/controllers/preview-selection-controller.ts:109` |
| nothing selected | click in another file | waiting for its file | - | `src/controllers/preview-selection-controller.ts:160` |
| waiting for its file | file mounted | selected | same load | `src/controllers/preview-selection-controller.ts:189` |
| any | the source changed | refused | - | `src/controllers/preview-selection-controller.ts:119` |

## Text step over several open files

One step that changes the text of several open files, all or none.

Type: explicit. Tests: tests/native-operation-history.test.ts, tests/draft-store.test.ts.

**Kept in**

- src/components/source-editor.ts:389 - state
- src/components/source-editor.ts:391 - released

**States**

| State | Meaning |
| --- | --- |
| prepared | checked, nothing written |
| applied | every file holds the new text |
| undone | every file is back |
| failed | a file could not be put back; the step is dead |

**Must always hold**

- Files move together or not at all.
- A failed step can never run again.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| prepared | apply | applied | every file still has the expected text | `src/components/source-editor.ts:438` |
| prepared | apply stops half way | prepared | only when every file was put back | `src/components/source-editor.ts:442` |
| prepared | apply stops and cannot be put back | failed | - | `src/components/source-editor.ts:442` |
| applied | undo | undone | exact revisions | `src/components/source-editor.ts:413` |
| undone | redo | applied | exact revisions | `src/components/source-editor.ts:413` |
| applied | undo stops and cannot be put back | failed | - | `src/components/source-editor.ts:421` |

## GitHub App setup by the owner

Registers the editor's own GitHub App once.

Type: explicit. Tests: tests/owner-setup.test.ts.

**Kept in**

- worker/owner-setup.ts:119 - stored configuration record

**States**

| State | Meaning |
| --- | --- |
| not set up | no record and no settings |
| set up | the record or the settings exist |

**Must always hold**

- An editor gets one app and it is never replaced.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| not set up | registration returns | set up | a second write is refused with 409 | `worker/owner-setup.ts:129` |

## Request to an agent (pin conversation)

A question or task pinned on the page, passed between the user and an agent.

Type: explicit. Tests: tests/agent-watch.test.ts, tests/agent-conversations.test.ts, tests/agent-ask-user.test.ts.

**Kept in**

- shared/agent-requests.ts:70 - request.state
- src/agent-watch.ts:58 - waiters
- src/agent-watch.ts:60 - version
- src/agent-watch.ts:63 - asking

**States**

| State | Meaning |
| --- | --- |
| open | nobody took it |
| seen | an agent took it |
| question | the agent asked back |
| answered | a reply is in |
| done | finished |
| dismissed | the user closed it |

**Must always hold**

- A save that lost a race reads again and never overwrites.
- A wake during a read is not missed.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| open | an agent waits | seen | unchanged since it was read | `src/agent-watch.ts:83` |
| seen | agent replies | answered | unchanged, connection still valid | `src/agent-watch.ts:123` |
| seen | agent asks | question | - | `shared/agent-requests.ts:171` |
| question | the user answers | open | not dismissed; held for that agent first | `shared/agent-requests.ts:201` |
| open | ask_user | question | - | `src/agent-watch.ts:156` |
| any | the user dismisses | dismissed | a losing save is refused | `shared/agent-requests.ts:233` |

## Fix with AI in the Inbox

Asks an agent for better words and writes them when the user accepts.

Type: explicit. Tests: tests/inbox-fixes.test.ts, tests/inbox-agent.test.ts, tests/native-save/native-inbox-ai.spec.ts.

**Kept in**

- src/inbox/inbox-fixes.ts:21 - FixStatus
- src/inbox/inbox-fixes.ts:65 - states
- src/inbox/inbox-fixes.ts:68 - anchors

**States**

| State | Meaning |
| --- | --- |
| none | no suggestion |
| thinking | the agent was asked |
| suggested | words wait for the user |
| failed | no usable answer |
| accepting | being written |
| accepted | written, until the next check |

**Must always hold**

- An answer lands only on the row that asked.
- Words are written only to the element they were made for.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| none | Fix with AI | thinking | an agent is connected | `src/inbox/inbox-fixes.ts:151` |
| thinking | words arrive | suggested | the same ask | `src/inbox/inbox-fixes.ts:100` |
| thinking | no answer in 3 minutes or the agent left | failed | - | `src/inbox/inbox-agent.ts:87` |
| suggested | Accept | accepting | the words are valid | `src/inbox/inbox-fixes.ts:123` |
| accepting | written | accepted | - | `src/inbox/inbox-fixes.ts:141` |
| accepting | refused | suggested | says why | `src/inbox/inbox-fixes.ts:134` |
| suggested | Not now | none | - | `src/inbox/inbox-fixes.ts:172` |
| any | the element moved or another site opens | none | - | `src/inbox/inbox-fixes.ts:197` |

## Disconnect grace period and Temporary agent data

Keeps an agent's temporary data five minutes after the last tab leaves, then clears it.

Type: explicit. Tests: tests/agent-lifecycle.test.ts, tests/durable-cleanup.test.ts.

**Kept in**

- worker/agent-lifecycle.ts:13 - LifecycleRecord (generation, disconnectDeadline, cleanupPending)
- worker/agent-lifecycle.ts:12 - Deadlines

**States**

| State | Meaning |
| --- | --- |
| editor present | no deadline |
| grace | disconnectDeadline is set |
| cleaning | cleanupPending is true |
| clean | neither is set |

**Must always hold**

- A tab that returns in time cancels the cleaning.
- A cleaning that fails is tried again.
- Permissions are not touched.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| editor present | the last tab leaves | grace | there are live permissions | `worker/agent-lifecycle.ts:69` |
| grace | a tab returns | editor present | a real handshake | `worker/agent-lifecycle.ts:65` |
| grace | five minutes | cleaning | same generation, nobody present | `worker/agent-lifecycle.ts:80` |
| cleaning | cleared | clean | same generation | `worker/index.ts:470` |
| cleaning | fails | cleaning | tried again in 30 seconds | `worker/index.ts:457` |

## Preview frame

Loads the page preview once, shows it, parks it and starts it again when it hangs.

Type: explicit. Tests: tests/preview-frame-state.test.ts.

**Kept in**

- src/components/preview-frame-state.ts:30 - attached, active, ready

**States**

| State | Meaning |
| --- | --- |
| not loaded | attached is false |
| loading | attached, not ready |
| ready and parked | ready, not active |
| ready and shown | ready and active |

**Must always hold**

- A loading frame always has a watchdog.
- A parked frame starts afresh.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| not loaded | preload or show | loading | - | `src/components/preview-frame-state.ts:33` |
| loading | frame says ready | ready and shown | active | `src/components/preview-frame-state.ts:56` |
| ready and parked | show | ready and shown | - | `src/components/preview-frame-state.ts:49` |
| ready and shown | hide | loading | the frame loads again | `src/components/preview-frame-state.ts:65` |
| any | destroy | not loaded | - | `src/components/preview-frame-state.ts:72` |

## Edit component mode

Edits a shared component inside a page and returns to the page afterwards.

Type: explicit. Tests: tests/component-mode.test.ts, tests/component-mode-guard.test.ts.

**Kept in**

- src/page-builder/component-mode.ts:193 - state
- src/page-builder/component-mode.ts:194 - opening
- src/page-builder/component-mode.ts:196 - latest
- src/page-builder/component-mode.ts:198 - busy
- src/page-builder/component-mode.ts:199 - destroyed
- src/page-builder/component-mode.ts:201 - ownShare, nestedShares, pending

**States**

| State | Meaning |
| --- | --- |
| off | state is empty |
| entering | an entry loads |
| on | state matches the open template and page |
| deeper | a component inside it is open |
| renaming | busy is above 0 |

**Must always hold**

- The mode is on only while its template and page are shown.
- Every share of the page's history is given back at the end.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| off | Edit component | entering | the newest entry only | `src/page-builder/component-mode.ts:305` |
| entering | loaded | on | page and template unchanged | `src/page-builder/component-mode.ts:347` |
| entering | too slow or changed | off | - | `src/page-builder/component-mode.ts:341` |
| on | open a component inside | deeper | not busy | `src/page-builder/component-mode.ts:360` |
| deeper | back | on | - | `src/page-builder/component-mode.ts:380` |
| on | rename | renaming | not busy | `src/page-builder/component-mode.ts:392` |
| renaming | done | on | - | `src/page-builder/component-mode.ts:405` |
| on | the page or template goes | off | - | `src/page-builder/component-mode.ts:434` |
| on | Done | off | - | `src/page-builder/component-mode.ts:456` |

## Adding files to Media

Prepares dropped files one by one and saves the ready ones together.

Type: explicit. Tests: tests/media-files-adding-runs.test.ts, tests/media-files-adding-runs-await-race.test.ts.

**Kept in**

- src/page-builder/media-files-adding-runs.ts:42 - entry.state
- src/page-builder/media-files-adding-runs.ts:39 - additions, queue

**States**

| State | Meaning |
| --- | --- |
| waiting | in the queue |
| preparing | being made ready |
| ready | prepared |
| adding | being saved |
| added | saved |
| failed | with a reason |
| cancelled | by the user |

**Must always hold**

- Files of one drop are saved together.
- A cancelled file is never saved.
- Retry touches only failed files.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| waiting | its turn | preparing | - | `src/page-builder/media-files-adding-runs.ts:71` |
| preparing | made ready | ready | not cancelled | `src/page-builder/media-files-adding-runs.ts:75` |
| preparing | error | failed | - | `src/page-builder/media-files-adding-runs.ts:79` |
| ready | all prepared | adding | - | `src/page-builder/media-files-adding-runs.ts:84` |
| adding | saved | added | - | `src/page-builder/media-files-adding-runs.ts:88` |
| adding | save fails | failed | nothing was added | `src/page-builder/media-files-adding-runs.ts:93` |
| waiting | Cancel | cancelled | cancellable | `src/page-builder/media-files-adding-runs.ts:43` |
| failed | Retry | waiting | nothing runs | `src/page-builder/media-files-adding-runs.ts:119` |

## Site opened again when its home page appears or goes

Opens the project again when a new home page turns it into a site, or the reverse.

Type: implicit. Tests: tests/pages-and-files-host.test.ts.

**Kept in**

- src/pages-and-files-host.ts:607 - nativeResyncing
- src/pages-and-files-host.ts:609 - nativeResyncDone

**States**

| State | Meaning |
| --- | --- |
| in step | the editor agrees with the files |
| reopening | nativeResyncing is true |

**Must always hold**

- Only one reopening at a time.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| in step | the home page appears or goes | reopening | not reopening already | `src/pages-and-files-host.ts:619` |
| reopening | loaded or failed | in step | - | `src/pages-and-files-host.ts:623` |

## Inbox check

Checks the pages for problems, again while pictures are still being judged.

Type: implicit. Tests: tests/native-save/native-inbox.spec.ts.

**Kept in**

- src/inbox/inbox.ts:95 - retry, retries, checked
- src/inbox/inbox.ts:97 - session

**States**

| State | Meaning |
| --- | --- |
| not checked | checked is false |
| unsure | a picture's verdict is missing, a retry is planned |
| checked | the list is complete |

**Must always hold**

- 'All done' shows only once every picture is judged.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| not checked | pages read | checked | - | `src/inbox/inbox.ts:209` |
| not checked | a picture is not judged yet | unsure | at most ten tries | `src/inbox/inbox.ts:213` |
| unsure | one second later | checked | - | `src/inbox/inbox.ts:213` |
| checked | another site opens | not checked | - | `src/inbox/inbox.ts:196` |

## Stylesheet beside the page

Opens the stylesheet that styles the selected element.

Type: implicit. Tests: tests/linked-styles-controller.test.ts.

**Kept in**

- src/controllers/linked-styles-controller.ts:86 - linkedStyle
- src/controllers/linked-styles-controller.ts:91 - linkedStyleRequest
- src/controllers/linked-styles-controller.ts:92 - disposeSecondary, secondaryPath
- src/controllers/linked-styles-controller.ts:95 - secondaryRequest

**States**

| State | Meaning |
| --- | --- |
| closed | no second pane |
| opening | a stylesheet is read |
| open | disposeSecondary is set |

**Must always hold**

- Only the newest request opens a pane.
- The pane belongs to the page on show.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| closed | element selected | opening | - | `src/controllers/linked-styles-controller.ts:185` |
| opening | read | open | newest request, same page | `src/controllers/linked-styles-controller.ts:216` |
| opening | another selection | opening | the older is dropped | `src/controllers/linked-styles-controller.ts:211` |
| open | closed or page left | closed | - | `src/controllers/linked-styles-controller.ts:172` |

## Media library: one change at a time

Refuses a second picture change while one runs.

Type: implicit. Tests: tests/media-library-input.test.ts, tests/media-workspace.test.ts.

**Kept in**

- src/page-builder/media-busy-lock.ts:13 - busy
- src/page-builder/media-busy-lock.ts:14 - pendingTasks
- src/page-builder/media-busy-lock.ts:15 - cancellableTask
- src/page-builder/media-busy-lock.ts:16 - waiting

**States**

| State | Meaning |
| --- | --- |
| free | busy is false |
| busy | a change runs |

**Must always hold**

- Two changes never run together.
- The lock opens after a failure too.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| free | a change starts | busy | alive and not loading | `src/page-builder/media-busy-lock.ts:21` |
| busy | another change | busy | refused with a message | `src/page-builder/media-busy-lock.ts:20` |
| busy | done or failed | free | - | `src/page-builder/media-busy-lock.ts:29` |

## Confirm dialog

Asks one question and gives one answer.

Type: implicit. Tests: tests/version-view.test.ts and the callers' tests.

**Kept in**

- src/components/confirm-dialog.ts:35 - settle
- src/components/confirm-dialog.ts:36 - opener

**States**

| State | Meaning |
| --- | --- |
| closed | settle is empty |
| asking | settle is set |

**Must always hold**

- Each question is answered once; a second question cancels the first.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| closed | ask | asking | - | `src/components/confirm-dialog.ts:76` |
| asking | a button, Escape or close | closed | - | `src/components/confirm-dialog.ts:39` |
| asking | another question | asking | the first one is cancelled | `src/components/confirm-dialog.ts:59` |

## Media picker closing

Answers the caller once, with the picture chosen or with nothing.

Type: explicit. Tests: tests/media-picker-close.test.ts.

**Kept in**

- src/page-builder/media-picker-close.ts:9 - closed, switched, picking, used, deferred

**States**

| State | Meaning |
| --- | --- |
| open | closed is false |
| picking | a Use runs |
| closed | answered |
| closed, still picking | the answer waits |

**Must always hold**

- The caller is answered once.
- A switch of site does not cancel a Use.

**Moves**

| From | Event | To | Guard | Code |
| --- | --- | --- | --- | --- |
| open | Use | picking | - | `src/page-builder/media-picker-close.ts:19` |
| picking | done | open | - | `src/page-builder/media-picker-close.ts:20` |
| picking | another site opens | closed, still picking | - | `src/page-builder/media-picker-close.ts:15` |
| closed, still picking | the Use ends | closed | - | `src/page-builder/media-picker-close.ts:21` |
| open | Cancel | closed | - | `src/page-builder/media-picker-close.ts:15` |

## Not described yet

Agent presence and agent media tools, the preview visitor's room, the guest's edit bar, publishing to other hosts, the media workspace and its popups, the catalogue, and the small open-and-close states of dropdowns and dialogs. Add a machine here when you change one of them.
