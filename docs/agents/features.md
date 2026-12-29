# Feature list

Every editor feature a user can notice, in plain words: how to try it and what good looks like. The
acts-like-a-user check tries entries from here (factory slices [42](../wayfinder/software-factory/build/tickets/42-kit-ux-scripted.md)
and [45](../wayfinder/software-factory/build/tickets/45-feature-tries.md)),
and every visible slice keeps the entries it touches current (kitchen station 7, [kitchen.md](kitchen.md)).
Rule ids (S1, B10, U4…) are in the [UX rulebook](ux-rulebook.md); domain words are in [CONTEXT.md](../../CONTEXT.md).

Only what is built is listed; planned work (local folders) joins
when it lands. Try features on the real starter with `scripts/agents/kit shots <screen>` (its `--help`
lists the screens and the steps a scripted try can take).

Each entry, checked by `tests/features-list.test.ts`:

```
### F-<area>-<nn> <feature name>
- Try: <steps a user takes, in plain words>
- Good: <what a user should see and feel; rulebook rules by id where they apply>
- Files: <globs of the source files that make it, under src/, shared/ or worker/>
- Phone: yes | no
- Spec: <path of the browser spec that pins it, or "none">
- Steps: <path of the scripted try, or "none yet", or "none yet (<why>)">
```

`Phone: yes` means a phone user can do it, so the 390 px try covers it (U4); `no` is for
keyboard-only, hover-only or desktop-only features. `Spec` names the browser spec in `tests/native-save/`
or `tests/native-preview/` that already pins the feature. `Steps` names its `kit shots --steps` file,
`scripts/agents/shots/features/<feature id>.json`, which the acts-like-a-user check runs; slices 42 and 45
write them. A new feature takes the next number in its area; a removed one leaves
its number unused.

## Sign-in and setup

### F-setup-01 Sign in with GitHub
- Try: Open the editor signed out and press Continue with GitHub.
- Good: A short loading state, then "Sign in to open your sites" with one GitHub button and plain, left-aligned copy under the slim bar. Back from GitHub, the project overview opens; a browser that signed in before continues by itself once. A failed sign-in shows one fixed message, never words supplied in the address.
- Files: `src/setup-host.ts`, `src/auto-signin.ts`, `src/sign-in-words.ts`, `shared/sign-in-error.ts`, `src/components/onboarding.css`
- Phone: yes
- Spec: `tests/native-save/native-onboarding.spec.ts`
- Steps: none yet (the fake GitHub server is always signed in)

### F-setup-02 Setup wizard for a new account
- Try: Sign in with an account that has no repositories and follow Connect GitHub, Create your site and Your site is ready.
- Good: Three steps (Step 2 of 3 on a narrow screen), a trip to GitHub explained with screenshots only when the App is missing, and a calm finish (confetti, or a fade under reduced motion, U8); Open the editor shows the slim top bar with no Setup pill, and what is left of setup waits in the Inbox (TOOLS-188).
- Files: `src/components/setup-wizard.ts`, `src/setup-wizard.ts`, `src/components/github-trip.ts`, `src/components/confetti.ts`
- Phone: yes
- Spec: `tests/native-save/native-setup-wizard.spec.ts`
- Steps: none yet (needs an account with no repositories)

### F-setup-03 Create a site from the Starter site or a Blank page
- Try: In the wizard's Create your site, name a new site and pick the Starter site; then try a Blank page in an empty repository.
- Good: The wizard creates the repository, shows the starter at once and saves it as the first commit. In an empty repository, the starter's sections stay visible after the first save and reload. A taken name is an inline error and the form stays. If you create the repository on GitHub, "I've created it" gives an answer even while the wizard is already looking.
- Files: `src/components/start-site.ts`, `src/components/setup-wizard.ts`, `src/setup-actions.ts`, `shared/starting-point.ts`, `worker/starter.ts`, `worker/first-commit.ts`
- Phone: yes
- Spec: `tests/native-save/native-static-starter-create.spec.ts`
- Steps: none yet (needs the wizard on an account with no site)

### F-setup-04 Welcome page after Leave setup
- Try: In the wizard press Leave setup (the X) on a signed-in account with no site.
- Good: The empty project overview says "No sites in your list". Add from GitHub opens the wizard again. If the site finished after you left setup, the button opens that site.
- Files: `src/setup-host.ts`, `src/controllers/setup-entry-controller.ts`, `src/components/onboarding.css`
- Phone: yes
- Spec: `tests/native-save/native-setup-wizard.spec.ts`
- Steps: none yet (needs an account with no site)

### F-setup-05 Do this with an agent
- Try: In the wizard's Create your site press Do this with an agent, then Copy agent prompt, and paste it into an agent.
- Good: The prompt names the chosen owner and site, connects the agent to this editor and starts with get_site; the button confirms the copy on itself (S4).
- Files: `src/agent-prompts.ts`, `src/components/setup-wizard.ts`
- Phone: yes
- Spec: `tests/native-save/native-org-repositories.spec.ts`
- Steps: none yet (needs the wizard on an account with no site)

### F-setup-06 Setup in the Inbox
- Try: Finish the wizard and open the Inbox.
- Good: Name your site (Setup) and Connect an agent (Setup · Optional) sit at the top and light the Inbox dot; Save name in the row's own form writes the site name as a draft, puts it in the page titles, sharing tags, structured data, header brand and home eyebrow in the same undo step, and the row goes (pages that cannot be read: nothing set, the row says so); with nothing left the Inbox says All done. No Setup pill in the top bar (TOOLS-188). A site opened from Use a site you have gets no setup rows; another site starts the name form afresh.
- Files: `src/inbox/inbox-setup.ts`, `src/inbox/inbox.ts`, `src/controllers/setup-checklist-controller.ts`, `src/setup-checklist.ts`, `src/setup-actions.ts`, `src/page-builder/site-name-shown.ts`
- Phone: yes
- Spec: `tests/native-save/native-setup-checklist.spec.ts`
- Steps: none yet (needs a site the wizard made)

### F-setup-07 Connect an agent from the Inbox
- Try: In the Inbox press the Connect an agent row.
- Good: The Inbox closes and the project menu opens with Connect to MCP lit and focused; Escape closes it (U7).
- Files: `src/inbox/inbox-setup.ts`, `src/components/repository-menu.ts`
- Phone: yes
- Spec: `tests/native-save/native-setup-checklist.spec.ts`
- Steps: none yet (needs a site the wizard made)

### F-setup-08 Organisation repositories
- Try: With an account in an organisation, create a site and pick the organisation as owner.
- Good: The personal account stays the default; an organisation that forbids creating repositories falls back to GitHub; the agent prompt names the chosen owner.
- Files: `src/components/repository-name-field.ts`, `src/repository-list.ts`
- Phone: yes
- Spec: `tests/native-save/native-org-repositories.spec.ts`
- Steps: none yet (the fake account has no organisation)

### F-setup-09 Sign out
- Try: Open the project menu and press Sign out.
- Good: Back to the sign-in screen; the next visit does not continue to GitHub by itself and forgets the remembered site and this browser's copy of it. On a phone (U4) the menu's rows and its Reload are 44 px to tap (TOOLS-269).
- Files: `src/components/repository-menu.ts`, `src/components/repository-menu.css`, `src/repository-list.ts`, `src/boot-memory.ts`, `src/warm-copy.ts`
- Phone: yes
- Spec: `tests/native-save/native-boot-memory.spec.ts`, `tests/native-save/native-warm-open.spec.ts`, `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-setup-09.json`

## Repositories and branches

### F-repo-01 Open a repository
- Try: Open the project menu at the top left (on a phone, Menu → Switch site) and choose a repository.
- Good: A native site opens straight into the preview on its home page; a repository without index.html offers the Starter site and leaves its README alone.
- Files: `src/components/repository-menu.ts`, `src/workspace-boot.ts`, `src/controllers/boot-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-onboarding.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-01.json`

### F-repo-02 Find a repository
- Try: With six or more repositories, type part of a name in Find a repository in the project menu.
- Good: The list narrows as you type, grouped by owner with your own account first. On a phone (U4) the search box is 44 px tall (TOOLS-269), and its words are 16 px or more, so the phone does not zoom in.
- Files: `src/components/repository-menu.ts`, `src/components/repository-menu.css`
- Phone: yes
- Spec: `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-02.json`

### F-repo-03 Add repositories on GitHub
- Try: Press Add repositories in the project menu, choose repositories on GitHub's access page and come back.
- Good: The list refreshes by itself with the new repositories; nothing else changes. On a phone (U4) Add repositories and Install on another account are 44 px tall (TOOLS-269).
- Files: `src/components/repository-menu.ts`, `src/components/repository-menu.css`, `src/repository-list.ts`
- Phone: yes
- Spec: `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-03.json`

### F-repo-04 Switch GitHub account
- Try: Hover GitHub accounts in the project menu and press Switch on another account.
- Good: The menu lists that account's repositories, its personal repositories first.
- Files: `src/components/repository-menu.ts`, `src/repository-list.ts`
- Phone: yes
- Spec: none
- Steps: none yet (the fake GitHub server has one account, so there is no Switch)

### F-repo-05 Switch branch
- Try: Open the project menu, open Branches and pick another branch, by pointer or keyboard.
- Good: The new branch's page shows with none of the old page in between; work held on the old branch finishes there. On a phone (U4) the branch rows are 44 px tall, so the Branches flyout is taller and covers more of the list under it (Lex accepted, TOOLS-269).
- Files: `src/components/repository-menu.ts`, `src/components/repository-menu.css`, `src/components/flyout.ts`, `src/workspace-session.ts`
- Phone: yes
- Spec: `tests/native-save/native-branch-menu.spec.ts`, `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-05.json`

### F-repo-06 Refresh from GitHub
- Try: In Branches press Refresh from GitHub after a commit made on GitHub.
- Good: The branch is read again on the same page; a GitHub that never answers shows the failed panel with a Try again button, which repeats the open, rather than a blank screen. On a phone (U4) Refresh from GitHub is 44 px to tap, in the same place (TOOLS-269).
- Files: `src/components/repository-menu.ts`, `src/components/repository-menu.css`, `src/github-reads.ts`, `src/read-retry.ts`
- Phone: yes
- Spec: `tests/native-save/native-github-silent.spec.ts`, `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-06.json`

### F-repo-07 Fast reopen
- Try: Reload the editor on a site you had open.
- Good: The page this browser showed last opens at once, before GitHub answers, and works; GitHub is checked behind it. A newer version on GitHub replaces it when nothing is unsaved, its author's chip on the page; unsaved edits stay and GitHub's change merges in. Without a kept copy the remembered page paints once GitHub proves it; a file that moved on GitHub shows its fresh content.
- Files: `src/warm-copy.ts`, `src/workspace-boot.ts`, `src/boot-memory.ts`, `src/boot-reads.ts`, `src/native-boot.ts`
- Phone: yes
- Spec: `tests/native-save/native-warm-open.spec.ts`, `tests/native-save/native-boot-memory.spec.ts`
- Steps: none yet (needs a reload)

### F-repo-08 Work held across a switch
- Try: Start a save or drop files, then switch branch or repository before it ends.
- Good: The work lands on the branch it began on; the menu counts it on that row, and its click opens it there.
- Files: `src/finished-elsewhere.ts`, `src/background-page.ts`, `src/background-site.ts`
- Phone: yes
- Spec: `tests/native-save/native-switch-mid-work.spec.ts`
- Steps: none yet (needs work in flight and a second branch)

### F-repo-09 Edit together
- Try: Open the project menu and press Edit together. Open the copied link in a private window (no sign-in), type a name and press Join, then click the page's heading there and type. Reload just the guest frame, type again and press Undo in the sharing tab. On the guest page, click a picture and use the edit bar: Replace (pick another picture, or Upload…) and Focus and crop; click a link on the page and change its Address. Leave the picker open for a thumbnail that takes over 15 seconds, then choose it. Select a paragraph on the guest page while someone keeps typing in the editor, then use Bold or Text size. While the guest bar reads a paragraph, change it in the editor. Open the link in a third window too, phone-sized. Back in the editor, open the project menu, hover the Edit together row and press its copy icon; open another page from Pages, press Undo, then open the project menu and press the Edit together row again; then open the link again.
- Good: Edit together is one row, as Connect to MCP: a dot, then the label, and nothing else (no link field, Copy or Stop button, explainer or toast, S4); with no site open it is dimmed and does nothing. Pressed, it says Making a link… (pulsing grey dot), then Link copied for a moment with the menu still open and the keyboard's focus kept, then Waiting for collaborator (pulsing orange dot); once someone joins, a green dot and Editing with Anna, Ben, with their initials at the row's end in the same colour as on the guest pages, two guests never sharing a colour while there are four or fewer (at most three initials, then "+N"). A small dot on the project tile shows while the link is on. While it is on, a copy icon fades in at the row's end on hover or keyboard focus (always shown on touch) and copies the link again, turning into a check for a moment. If your connection drops, the row says Reconnecting… until it is back. A start that fails turns the dot red and says Couldn't make a link · try again (signed out: Sign in to share); pressing tries again. The guest page asks only for a name ("Edit <site> with <you>"), then shows the page you have on show, with you and the guests by initial in its top bar and nothing else: no Save, files, settings or agents. Each letter a guest types shows on your page and on the other guests' within a moment, also while your tab is in the background, and is your unsaved change: only you save it, and your Undo takes it back. After a frame reload, the first letter reaches you too. One Undo takes back only the new typing. The guests' pages follow the page you show. Pressing the row while it is on, or closing your tab, turns the guests' pages into "This edit link has ended.", and the link refuses from then on; every share makes a new link. If either connection drops, guests see the waiting message. If sharing ended while a guest was offline, the message goes away as soon as the retry confirms it. Typing pauses until the guest sees a fresh page. The guest sends unconfirmed letters once more if the sharing tab can check them. If a retry fails or gets no answer, the guest can copy the words from the top bar or the end message. If you delete one of two identical sections while the guest is offline, the guest can copy the missing words and the remaining section stays unchanged. After a successful copy, the button shows a check for 2.5 seconds. Only the copied words disappear. Newer words stay visible. If copying fails, the words stay selectable. Ordinary edits that overlap someone else's changes show the page again without a copy button. A join with no connection gives up after 10 seconds and offers Join again. Opening another project or branch stops sharing. While a guest types, you see their caret on your page and in your code pane: a thin line in their colour (the same as their initial in the row) with a circle holding their first letter, their name on hover, and no undo; they see yours, an agent's and the other guests' carets on their page in the same look (TOOLS-219). A guest who leaves takes their caret along. A guest who clicks something on the page gets the editor's edit bar (TOOLS-185): floating by the selection on a computer, one bar docked under the page on a phone. On a picture it offers the same Media button as yours: the editor's image popup with its shape, focus square and trim, whose Replace opens the editor's Media picker with the site's pictures, only to choose (no file details, collections or usage) and with the picker's + to add a photo from their computer (or a file dropped on the picture); a drawing (SVG) or other file that is not a photo, or a photo over 15 MB, is refused when used, with the reason in the picker, which stays open. On a link, its Address with the site's pages to pick. On text, your heading level (H1 to H6), text size and Bold (the whole element's text), showing the state your page has; while one of these changes is on its way, or letters the guest typed have not reached your page yet, the three look dimmed and take nothing until their page shows it (the heading level box already shows the level asked for). Each is your unsaved change at once, one Undo step each, and your Undo takes it back. A change your tab could not write shows why on the guest's bar (on a link, on its Address; up to two lines, so it reads whole on a phone), until the next change or another selection; a change made on an element that has since changed or moved (two lines swapped) is refused, never written on another one. Cancel in the picker while a photo is still being read sends nothing, and ending the session closes an open picker. Only elements on the page you show take changes, not the shared header or footer, and the guest still has no Save, files, settings or agents. A late thumbnail keeps loading while the picker is open and can still be chosen after 15 seconds. Someone else's ongoing typing leaves Bold and Text size usable. The bar checks the paragraph again during a long edit and after typing pauses. If the paragraph changed since the bar last looked, your change is refused with a reason. A late answer cannot replace a newer check. If a slow connection leaves the bar's last check too old, Bold and Text size wait for a fresh check. After your own typing or formatting change, Text size and Bold wait for the bar to check that paragraph again.
- Files: `src/share-control.ts`, `src/participant.ts`, `src/workspace-shares.ts`, `src/components/share-menu.ts`, `src/components/share-row.ts`, `src/ui/share-row/share-row.css`, `src/shares-later.ts`, `src/live-session.ts`, `src/guest-place.ts`, `src/live-guest.ts`, `src/guest-recovery.ts`, `src/guest-copy.ts`, `src/ui/icon-button/standalone.css`, `src/live-guest.css`, `src/components/person-chip.css`, `src/components/repository-menu.ts`, `src/components/native-preview.ts`, `src/components/preview-frame-doc.ts`, `src/live-room.ts`, `shared/live-room.ts`, `worker/app.ts`, `worker/agent-relay.ts`, `worker/index.ts`, `src/live-session-carets.ts`, `src/session-carets.ts`, `src/components/guest-carets.ts`, `src/components/caret-flag.ts`, `src/guest-edit-bar.ts`, `src/guest-edits.ts`, `src/guest-changes.ts`, `src/guest-asks.ts`, `src/whole-wrapper.ts`, `src/native-assets.ts`, `src/page-builder/media-picker.ts`
- Phone: yes
- Spec: `tests/native-save/native-share-live.spec.ts`, `tests/native-save/native-carets-guest-agent.spec.ts`, `tests/native-save/native-guest-bar-races.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-09.json`

### F-repo-10 Collaborators join automatically
- Try: Add someone as a collaborator on a repository the editor is installed on (on GitHub, under the repository's Settings, Collaborators). Have them sign in to the editor with their own GitHub account and open the same site and branch you have open; open the same page in both, and type on the page in each.
- Good: They see the repository in their own project menu (under your name, marked "Shared with you" when they have repositories of their own) and open it without any link, invite or switch. Each sees the other's caret on the page by GitHub name and each other's letters as they are typed (F-canvas-15, F-canvas-17). Each keeps their own unsaved changes, saves and agents. Their menu has no Remove for your repository: only you choose which repositories the editor may use. Creating a site (Get started) never offers your account as a place for them to create it. No toast (S4). If the open file cannot reconnect, an expired sign-in offers Reconnect GitHub. Lost access shows a notice. Both keep your draft.
- Files: `worker/github.ts`, `worker/app.ts`, `src/components/repository-menu.ts`, `src/live-text.ts`
- Phone: yes
- Spec: `tests/native-save/native-collaborators-join.spec.ts`
- Steps: none yet (needs two GitHub accounts signed in at once)

### F-repo-11 Preview link
- Try: Open the project menu and press Preview link. Open the copied link in another browser (or a private window), then type in a heading in the editor, save, and open the project menu again. Close the editor tab and look at the link's page; open the editor on the same site again. Then open the project menu, press the Preview link row, and open the link again.
- Good: Preview link shows only on an editor with a preview Worker set up (PREVIEW_ORIGIN), dimmed while no site is open, also with an ad blocker's annoyances list on, with Edit together under the menu's "Share" title (set apart by space, no line above). It is one row, as Connect to MCP: a dot, then the label, and nothing else (no link field, Copy or Turn off button, explainer or toast, S4). Pressed, it says Making a link… (pulsing grey dot), then Link copied for a moment with the menu still open, then Waiting for customer (pulsing orange dot); with visitors on the link, a green dot and "1 watching" (or the count). A small dot on the project tile shows while the link is on, also when the editor serves a kept link before the menu was opened. While it is on, a copy icon fades in at the row's end on hover or keyboard focus (always shown on touch) and copies the link again, turning into a check for a moment. If your connection drops, the row says Reconnecting… until it is back. Pressing the row while the link is on turns it off. The link opens on the preview's own address, not the editor's: the real site, edge to edge, its own stylesheets, scripts and pictures, and its pages linked as on a static host (also a link that sends no referrer, and with the link open in two tabs, one of them offline); the repository's hidden files (`.editor/`, `.github/`) are not shown. The link shows the site as you last saved it, the same page in every browser that opens it (also with the editor open in two tabs): your typing shows there only once you save, within a moment or two, the page staying where the visitor had scrolled (also after a jump to a part of the page). With the editor closed the link says "Not running" and comes back by itself when you open the editor on that site again (in this browser). Turned off, its page says "This preview link is turned off." and the link refuses from then on. Signed out, the row says Sign in to share; any other refusal turns the dot red and says Couldn't make a link · try again (pressing tries again), but a refusal that comes after you opened another project leaves that project's row as it is, and the red row clears when you open another project or branch; a turn-off that fails says Couldn't stop · try again.
- Files: `src/workspace-shares.ts`, `src/preview-share.ts`, `src/shares-later.ts`, `src/preview-control.ts`, `src/preview-serve.ts`, `src/live-wire.ts`, `src/preview-visit.ts`, `src/preview-visitor.ts`, `src/site-loading.ts`, `src/preview-visit.css`, `src/components/preview-menu.ts`, `src/components/share-row.ts`, `src/ui/share-row/share-row.css`, `src/components/repository-menu.ts`, `shared/preview-link.ts`, `worker/preview-host.ts`, `worker/preview-entry.ts`, `worker/app.ts`, `worker/agent-relay.ts`, `worker/index.ts`
- Phone: yes
- Spec: `tests/native-save/native-preview-link.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-11.json`

### F-repo-12 A push on GitHub shows within seconds
- Try: On an editor whose GitHub App sends push webhooks (README, "Push notices for an existing App"), open a page of a site and keep the tab in front. Commit a change to that branch elsewhere: on GitHub, or Save to GitHub from another browser.
- Good: Within a few seconds, without a click or a focus change, the open page shows the new commit: changed pages and stylesheets fold in where they are (F-repo-13), anything else loads the branch again as Refresh from GitHub does (F-repo-06); unsaved changes stay. A tab in the background picks the push up when it is shown again, as before. Your own save does not load the branch a second time, however slowly its answer comes back. No toast (S4). An editor without the webhook, or with live sharing off, still checks on focus.
- Files: `worker/github-webhook.ts`, `worker/app.ts`, `worker/agent-relay.ts`, `worker/index.ts`, `worker/owner-setup.ts`, `shared/live-room.ts`, `src/live-room.ts`, `src/live-text.ts`, `src/controllers/save-publish-controller.ts`, `src/controllers/source-pane-controller.ts`, `src/components/publish-menu.ts`, `src/page-builder-host.ts`
- Phone: yes
- Spec: `tests/native-save/native-push-notice.spec.ts`
- Steps: none yet (a scripted try cannot sign a webhook delivery; the spec does)

### F-repo-13 Outside changes fold in
- Try: Open the home page with no unsaved changes, then commit a change to one of its paragraphs on GitHub (or with a coding tool) and push. Then type a new heading in the editor without saving, and push a change to another line; then push a different heading.
- Good: No reload and no message. With no unsaved changes the page updates in place: the changed paragraph gets a thin outline and a chip with the commit's author ("Sam · GitHub") that holds, then fades within about 3 seconds (still, with reduced motion, then gone). Unsaved words stay and the other line's change merges in by itself; the code pane shows no "GitHub changed since this draft started" bar. Different words changed on the same line both stay. When both changed the same words, GitHub's version shows, and one Undo brings back your words, leaving the rest of the commit in place. A commit that changes only a stylesheet updates the page with no outline or chip (the chip marks changed pages). Added, removed or renamed files, images and other files load the branch again as before. A page being typed on together in a live room takes the commit too, with no reload: every open tab shows the commit's words once, next to everyone's unsaved typing, whichever tab heard it first (ticket 59). Publish pressed right after such a page opens again (a reload, or the page opened again from Pages) first waits until the page has caught up with the room: the button says Catching up… for a moment, at most about 5 seconds, then Publishing…; the others in the room take the save as the room's own, its words once. When GitHub's history of the page cannot be read, the branch loads again as before (unsaved work stays).
- Files: `src/outside-merge.ts`, `src/controllers/save-publish-controller.ts`, `src/pages-and-files-host.ts`, `src/main.ts`, `src/agent-presence.ts`, `src/components/native-preview.ts`, `src/components/native-preview-runtime.js`, `src/components/preview-protocol.ts`, `src/components/source-editor.ts`, `src/live-text.ts`, `worker/history.ts`, `shared/types.ts`, `src/live-versions.ts`, `src/live-github.ts`, `src/live-saves.ts`, `shared/live-copy.ts`, `worker/publish.ts`, `src/components/publish-menu.ts`
- Phone: yes
- Spec: `tests/native-save/native-outside-fold.spec.ts`, `tests/native-save/native-outside-live.spec.ts`
- Steps: none yet (a scripted try cannot make a commit on GitHub part way through; the spec does)

### F-repo-14 Choose a project with none open
- Try: At 390 px, open the editor root and tap Continue editing on the overview.
- Good: The overview shows projects directly and hides the page button until a project opens. Its Pages, Media and Files are available after the choice (U4). The project menu keeps Reload repositories reachable when GitHub is unavailable.
- Files: `src/workspace-mount.ts`, `src/workspace-shell.ts`, `src/repository-list.ts`, `src/style.css`, `src/screens/*.css`
- Phone: yes
- Spec: `tests/native-save/native-phone-project-choice.spec.ts`
- Steps: none yet (scripted tries start inside a project; the spec opens the editor with none)

### F-repo-15 Project overview
- Try: Open the editor at its root address. Search projects, switch List and Grid, reload to keep that choice, and open a project. Choose All projects in the project menu, or directly in the phone's Menu, to return. Open a card's options and choose Remove from list; its GitHub repository stays available in the project selector, and opening it there adds its card back. With two tabs open, remove a card in one and return to projects in the other. Open another branch while the first tab is preparing a thumbnail, then finish that old thumbnail. Sign out while the other tab is preparing a thumbnail. Hold site-file loading after the snapshot and use Back to projects. At 320, 390 and 844 px on a touch screen, tap Continue editing. On a 390 px touch screen, tap Search projects.
- Good: The approved TOOLS-182 sketch v2: the slim bar says All projects, with no editor controls or scores. The project list appears without opening site files; a returning account sees its kept summaries while GitHub is checked. A pending or failed listing never claims the account is empty; a failed listing offers Reload repositories. The featured site has Continue editing with a phone target at least 44 px tall, other sites have compact rows, and Grid uses picture cards with visible names when no picture is kept. Only a click opens a site's files; the opening state and Back stay available until those files finish loading, with the page structure and code panes hidden behind it. Back prevents a late file reply from opening the site. Search covers every repository, filters names and owners and offers Clear search for no matches; on a touch screen its words are 16 px or more, so the phone does not zoom in. Returning keeps drafts and puts keyboard focus in search on desktop. No projects offers Add from GitHub. Signed out shows a plain left-aligned sign-in block. Removal remains in effect in other open tabs; background thumbnail work cannot reopen the project or replace a newer branch choice or opening time. Sign-out removes the account's kept project summaries and pictures, including any thumbnail that was pending in another tab. Other accounts that remain signed in keep their removal choices and continue keeping project summaries.
- Files: `src/components/project-overview.ts`, `src/components/project-overview.css`, `src/components/repository-menu.css`, `src/ui/project-card/*`, `src/project-memory.ts`, `src/project-overview-host.ts`
- Phone: yes
- Spec: `tests/native-save/native-project-overview.spec.ts`
- Steps: `scripts/agents/shots/features/F-repo-15.json`

## Pages and files

### F-pages-01 Pages tab
- Try: Open the explorer on Pages.
- Good: One white panel, 760 px wide from the bar's left edge (mock-up 05 v2): one head row with Pages | Media | Files as a segmented switch, a search and + New page, no heading or count. The site by its address, each page by its title with its subpages under it, its URL at the row's end in small grey mono type; calm 32 px rows, 44 px with one ⋯ on touch (L3, L9). Typing in the search keeps the pages whose title or URL has it, and a screen reader hears how many were found, or "No page matches". Opened again, the panel starts afresh: the search empty, with the cursor in it after a click, Enter or Space on the button (a hover or touch leaves the focus alone; ArrowDown goes to the tabs, as on every menu). Media keeps its own search.
- Files: `src/components/pages-tree.ts`, `src/components/pages-tree.css`, `src/controllers/pages-controller.ts`, `src/controllers/pages-state.ts`
- Phone: yes
- Spec: `tests/native-save/native-pages-look.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-01.json`

### F-pages-02 Open a page
- Try: Click a page in Pages, or follow a link in the preview.
- Good: The preview shows it and the top bar names it; a page that is not readable text says so by name, not a blank preview.
- Files: `src/site-preview.ts`, `src/site-loading.ts`, `src/components/page-picker.ts`
- Phone: yes
- Spec: `tests/native-save/native-routing.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-02.json`

### F-pages-03 New page and subpage
- Try: Press + New in Pages for a page, then Add subpage from a page's ⋯; type "About Us" as a title, or capitals and symbols in its URL.
- Good: Each is made in place as a folder of its own, routes at once, and one Undo takes it back; the URL field turns what is typed into a valid address as you type ("About Us" is `about-us`), never refusing it.
- Files: `src/native-create.ts`, `src/native-pages.ts`, `src/pages-and-files-explorer.ts`, `src/components/pages-tree.ts`, `shared/site-rules.ts`
- Phone: yes
- Spec: `tests/native-save/native-create.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-03.json`

### F-pages-04 Rename and duplicate a page
- Try: Rename a page's title in its row, then Duplicate it from ⋯.
- Good: The title changes in place with the field taking the whole row; the copy appears beside it.
- Files: `src/components/pages-tree.ts`, `src/controllers/file-operations-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-file-ops.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-04.json`

### F-pages-05 Change URL
- Try: Choose Change URL from a page's ⋯ and type a new address, such as `/notes/Bad URL/`.
- Good: The field shows it converted as typed (`/notes/bad-url/`), keeping folders the site already has, even ones named against the rule; the page, its subpages and every link to them move; the confirmation names the new URL and offers a redirect from the old one; one Undo (B9, B10).
- Files: `src/components/url-change.ts`, `src/native-page-moves.ts`, `shared/site-rules.ts`
- Phone: yes
- Spec: `tests/native-save/native-page-urls.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-05.json`

### F-pages-06 Move a page under another
- Try: Drag a page onto another, or use Move to… from the keyboard.
- Good: Onto a row makes a subpage, onto the line between rows moves it to that level; links follow.
- Files: `src/components/pages-tree.ts`, `src/native-page-moves.ts`
- Phone: no
- Spec: `tests/native-save/native-page-urls.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-06.json`

### F-pages-07 Delete a page
- Try: Delete a page that has subpages and a card linking to it.
- Good: The dialog offers Delete all or Delete only this page; the card goes with its page; one Undo brings everything back (B10).
- Files: `src/controllers/file-operations-controller.ts`, `src/components/confirm-dialog.ts`
- Phone: yes
- Spec: `tests/native-save/native-delete-card-race.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-07.json`

### F-pages-08 Files tab
- Try: Open the explorer on Files.
- Good: The head row's switch, search and + New, no heading row; rows one height with names lined up and icons by kind, a type column on a wide panel; the open file is tinted (L3, L9). The change letters A, M, R and D keep their shaded backgrounds even on first open. Typing in the search lists the site's files whose name or folder has it, each opening on a click; a screen reader hears how many were found, or "No file matches". A file dropped on a found file marks that row and goes into its folder (for a file at the top of the repository, the list is marked). Opened again, the panel starts afresh, as on Pages. A rename or copy that finishes after another search was typed leaves that search alone.
- Files: `src/controllers/files-tree-controller.ts`, `src/components/files-tree.css`, `src/components/file-row-actions.ts`, `src/components/file-type-icons.ts`
- Phone: yes
- Spec: `tests/native-save/native-files-tab.spec.ts`, `tests/native-save/native-lazy-panels.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-08.json`

### F-pages-09 New file or folder
- Try: Press + New in Files and make a stylesheet and a folder.
- Good: A plain file or folder only (no Page there); a new folder holds a .gitkeep.
- Files: `src/components/create-dialog.ts`, `src/native-create.ts`
- Phone: yes
- Spec: `tests/native-save/native-create.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-09.json`

### F-pages-10 Rename, move and delete files
- Try: F2 on a file row, drag a file onto a folder, delete one from ⋯ and Restore it.
- Good: Links to a renamed file follow; a deleted file stays struck through with Restore until saved; a new file deleted gives the focus to the next row, else the one before, else its folder (B2); a used image is refused with the page that uses it (B9).
- Files: `src/controllers/file-operations-controller.ts`, `src/controllers/file-operation-checks.ts`, `src/components/file-row-actions.ts`, `src/page-builder/asset-references.ts`
- Phone: yes
- Spec: `tests/native-save/native-file-ops.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-10.json`

### F-pages-11 Upload files into a folder
- Try: Choose Upload files… on a folder, or drop files onto it.
- Good: Each file shows its progress in place and can be cancelled; a big PDF gets a Large download note. Undo can restore a picture even after another tab cleans up files.
- Files: `src/page-builder/media-files-adding.ts`, `src/page-builder/media-files-adding-runs.ts`, `src/uploads.ts`, `src/upload-lock.ts`, `src/upload-sweep.ts`
- Phone: yes
- Spec: `tests/native-save/native-upload.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-11.json`

### F-pages-12 Page settings
- Try: Open Page settings and type a title and a description.
- Good: The head and the sharing tags follow as typed, one Undo step each; the first heading is the title's placeholder (B11).
- Files: `src/native-settings.ts`, `src/page-builder/site-head.ts`, `src/components/site-settings.ts`
- Phone: yes
- Spec: `tests/native-save/native-page-details.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-12.json`

### F-pages-13 Sharing preview and social image
- Try: In Page settings look at the share card, choose a social image and move its frame.
- Good: A live share card; the sharing copy is one centred JPEG; an animated picture says it cannot be framed.
- Files: `src/page-builder/social-sharing.ts`, `src/page-builder/social-image.ts`, `src/page-builder/social-image-popup.ts`, `src/components/settings-preview.ts`
- Phone: yes
- Spec: `tests/native-save/native-social-image.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-13.json`

### F-pages-14 Site settings
- Try: Open the project menu (on a phone, the Menu), press Site settings and set the site's name, address, favicon and default social image; open the 404 page.
- Good: Categories keep every value until Apply or Cancel; a sub-folder address moves every link and picture with one Undo; it fits 390 px.
- Files: `src/components/site-settings.ts`, `src/page-builder/site-identity.ts`, `src/page-builder/site-address-rewrite.ts`
- Phone: yes
- Spec: `tests/native-save/native-site-settings.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-14.json`

### F-pages-15 Navigation
- Try: Open Navigation and rename, reorder and add pages and an outside link.
- Good: The shared header changes on every page; a new top-level page can join it in the same Undo step.
- Files: `src/page-builder/site-navigation.ts`, `src/native-settings.ts`
- Phone: yes
- Spec: `tests/native-save/native-site-settings.spec.ts`
- Steps: `scripts/agents/shots/features/F-pages-15.json`

### F-pages-16 Resize and hide the explorer
- Try: Drag the sidebar handle, click it to hide and show, and reload.
- Good: It grows on hover, hides and comes back at its old width, and remembers both after a reload.
- Files: `src/components/sidebar-resize.ts`, `src/components/resize-handle.ts`
- Phone: no
- Spec: `tests/native-save/native-resize-toggle.spec.ts`
- Steps: none yet (needs a drag or a click on the resize handle, which steps cannot grab)

### F-pages-17 Results show where they happened
- Try: In Files, open a file's ⋯ and press Copy path; in Media open File details, ⋯, Copy path; open a Page structure row's ⋯ right after the page changed.
- Good: There are no toasts (S4). The ⋯ button that copied a path turns into a check for a moment, then is the dots again; a menu item that cannot run says why in a note by the button it was opened from. Everything is still said in the hidden status line, so screen readers hear it; Undo is the top bar's (and the one beside a replaced picture in File details).
- Files: `src/announce.ts`, `src/ui/done-mark.ts`, `src/components/row-menu.ts`, `src/components/refusal-note.ts`, `src/pages-and-files-explorer.ts`, `src/page-builder/media-library-details.ts`
- Phone: yes
- Spec: `tests/native-save/native-feedback-in-place.spec.ts`
- Steps: none yet (the check and the busy label last a moment; steps cannot catch them)

## Page editing on the canvas

### F-canvas-01 Click to type
- Try: Click once inside a heading, a paragraph and a link, and type.
- Good: The caret lands where clicked and the text changes in place; Escape ends typing and selects the block (B1).
- Files: `src/components/native-preview-runtime.js`, `src/components/click-timing.ts`, `src/page-builder/rules/canvas-gesture.ts`
- Phone: yes
- Spec: `tests/native-save/native-click-to-type.spec.ts`
- Steps: none yet (needs a click, key or drag inside the page frame)

### F-canvas-02 Select an element
- Try: Click an image or the edge of a block. Press Ctrl+Up to climb. On a phone, check the picture controls, then choose Select parent on a paragraph inside a section.
- Good: Hover shows the element's name. A click selects it. On wide screens the breadcrumb shows its ancestors. On phones the edit bar starts with the selected block's name, which changes from Paragraph to Section when you select its parent. Pictures and other media show the Media button instead of repeating the name. A block you can drag keeps its grip. The page's main area gets an outline without an edit bar (B1).
- Files: `src/controllers/preview-selection-controller.ts`, `src/components/canvas-bar.ts`, `src/components/canvas-path.ts`
- Phone: yes
- Spec: `tests/native-save/native-canvas.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-02.json`

### F-canvas-03 Block rail
- Try: Click Section, Div, Heading, Paragraph, Image or Button in the rail beside Page structure.
- Good: The block goes after the selection, arrives selected and not typing, one Undo step each. A wide-screen control: on a phone the rail is off the page and its blocks are in the top bar's Menu, under Add a block (F-phone-03) (B1, B10).
- Files: `src/components/block-rail.ts`, `src/components/block-rail.css`, `src/controllers/block-insert-controller.ts`, `src/page-builder/block-insert.ts`
- Phone: no
- Spec: `tests/native-save/native-blocks.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-03.json`

### F-canvas-04 Drag a block in from the rail
- Try: Drag a Paragraph from the rail into a card of a grid; hold Alt to step up a level; Escape to cancel.
- Good: It lands in the gap under the pointer; an empty Div shows its drop area; a Section snaps between bands (B3, U2).
- Files: `src/page-builder/block-drag.ts`, `src/page-builder/block-drag-session.ts`, `src/page-builder/insert-drag.ts`, `src/page-builder/drop-target.ts`
- Phone: no
- Spec: `tests/native-save/native-block-drag.spec.ts`
- Steps: none yet (needs a click, key or drag inside the page frame)

### F-canvas-05 Move anything by dragging
- Try: Press and drag a heading out of its section, a card sideways, an image out of a Div.
- Good: What is under the pointer moves, anywhere valid HTML allows; a refusal says why by the pointer and only names the element (B3, U1, U2).
- Files: `src/page-builder/block-move.ts`, `src/page-builder/block-move-rules.ts`, `src/page-builder/rules/movable.ts`, `src/page-builder/drop-indicator.ts`
- Phone: no
- Spec: `tests/native-save/native-move-anywhere.spec.ts`
- Steps: none yet (needs a click, key or drag inside the page frame)

### F-canvas-06 Move with the keyboard
- Try: Select a section and press Alt+Up and Alt+Down; a card with Alt+Left and Alt+Right.
- Good: It moves one place per press, stops at the ends and stays selected; each press is one Undo step (B10).
- Files: `src/page-builder/block-move.ts`, `src/page-builder/section-snap.ts`
- Phone: no
- Spec: `tests/native-save/native-move-keys.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-06.json`

### F-canvas-07 Delete the selected element
- Try: Select a paragraph and press Delete.
- Good: It goes, the next sibling is selected, and one Undo brings it back; main, the page header and footer are protected (B2, B10).
- Files: `src/page-builder/remove.ts`, `src/controllers/page-structure-controller.ts`
- Phone: no
- Spec: `tests/native-save/native-delete-key.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-07.json`

### F-canvas-08 Add panel
- Try: Press Add (or a + between sections) and click or drag a section or component.
- Good: Live thumbnails of whole sections; a click adds after the selected section, the panel closes after adding (B12). On a phone (U4) Page structure's Add is 44 px tall, clear of the sheet's handle (TOOLS-269).
- Files: `src/page-builder/add-panel.ts`, `src/page-builder/add-panel.css`, `src/page-builder/add-catalog.ts`, `src/page-builder/thumbnail.ts`, `src/components/insert-controls.ts`
- Phone: yes
- Spec: `tests/native-save/native-add-panel.spec.ts`, `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-08.json`

### F-canvas-09 Add a list item or card
- Try: Hover a list or grid and press the Add after its last item.
- Good: A copy with placeholder text appears and is selected, one Undo step; the controls never cover each other (U5).
- Files: `src/page-builder/cards.ts`, `src/components/card-grid-controls.ts`, `src/components/card-ghost-view.ts`
- Phone: yes
- Spec: `tests/native-save/native-cards.spec.ts`
- Steps: none yet (needs a click, key or drag inside the page frame)

### F-canvas-10 Link a card to a page
- Try: Add card, then pick a page in Link to a page…, or type a new address to create one.
- Good: The card takes the page's title, text and image; a short flat list (S6, B8); one Undo per step.
- Files: `src/components/card-link-picker.ts`, `src/page-builder/card-fill.ts`, `src/page-builder/card-slot.ts`
- Phone: yes
- Spec: `tests/native-save/native-add-card.spec.ts`
- Steps: none yet (needs Add card, shown on a hovered grid inside the page frame)

### F-canvas-11 Card looks
- Try: Open Add card ▾ and pick another look for a blank card.
- Good: The looks show rendered; the swap keeps an edited image aside and each swap is one Undo step.
- Files: `src/components/card-look-gallery.ts`, `src/page-builder/card-looks.ts`, `src/page-builder/card-swap.ts`
- Phone: yes
- Spec: `tests/native-save/native-add-card.spec.ts`
- Steps: none yet (needs Add card, shown on a hovered grid inside the page frame)

### F-canvas-12 Frame width and breakpoints
- Try: Press the desktop, tablet and phone buttons above the page (on a phone: Menu, Screen size), drag the frame's side, type a width.
- Good: The frame resizes, the width shows in px, and the session remembers it.
- Files: `src/components/canvas-bar.ts`, `src/page-builder/breakpoints.ts`
- Phone: yes
- Spec: `tests/native-save/native-canvas.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-12.json`

### F-canvas-13 Follow links in the preview
- Try: Ctrl/⌘+click a link in the page.
- Good: The linked page opens in the same frame; a link to a fragment scrolls to it; the header marks the page on show.
- Files: `src/components/native-preview.ts`, `src/site-preview.ts`
- Phone: no
- Spec: `tests/native-save/native-preview-links.spec.ts`
- Steps: none yet (needs a click, key or drag inside the page frame)

### F-canvas-14 Live preview of every change
- Try: Edit text, CSS in the code pane and a component template.
- Good: The page updates in place with the scroll kept and no reload; every instance of a component follows (U3).
- Files: `src/components/native-preview.ts`, `src/components/native-preview-runtime.js`, `src/components/preview-link.ts`
- Phone: yes
- Spec: `tests/native-preview/native-preview.spec.ts`
- Steps: `scripts/agents/shots/features/F-canvas-14.json`

### F-canvas-15 Two people on one page share one copy
- Try: Open the same page on the same site and branch in two browsers (two sign-ins: yours twice, or a collaborator's, F-repo-10), change its text in one, then in the other; then open it in a third browser. Live sharing is on for everyone; `localStorage.setItem("native-site-editor:live-sharing", "off")` in the console keeps one browser out.
- Good: Each change shows in the other browser's page and code within a moment, with nothing typed lost, and both end with the very same text; the third browser opens on that shared text, not GitHub's. Opening a page nobody else has open at the same moment as someone else never doubles its text. Each browser keeps the shared text as its own unsaved change. Your Undo and Redo, on the page and in the code pane, take back only your own changes and leave the others' words in place; someone else's change no longer clears them. Someone typing inside your words leaves your Undo whole: it takes back your words around theirs. A change of yours that someone else then deleted or rewrote part of drops out of your Undo, together with all your older changes; so does any page-builder step (a section move, a component made, a media step) in your Undo for that page, with your older changes. Undoing someone's change from their caret's name tag (comes with carets, slices 22 and 23) is your own step: your Undo brings their words back. Going to another page or reloading and coming back adds nothing twice. Discard takes only you out of the shared copy: the others keep their changes, and opening the page again brings you back to them. Carets show in the code pane (F-code-08) and on the page (F-canvas-17), and no toast (S4).
- Files: `src/live-text.ts`, `src/shared-undo.ts`, `src/live-room.ts`, `shared/live-room.ts`, `worker/agent-relay.ts`
- Phone: yes
- Spec: `tests/native-save/native-live-text.spec.ts`
- Steps: none yet (needs two browsers signed in at once)

### F-canvas-16 An agent's change joins the shared copy
- Try: In two browsers (see F-canvas-15), open the same page in both with its code showing, connect an agent from one of them, and ask it to change a sentence while you type in the next one. Then hover the agent's caret in the code pane and click the undo at the end of its name tag.
- Good: The agent's change and your typing both land, in both browsers, and both end with the very same text; typing elsewhere in the file while the agent works does not make it refuse its change (only a change where you typed is refused, with the words as they are now). In both browsers the agent's caret shows at the end of its change with its program's icon and name; in the browser it is connected to, the caret has the same colour and name as the agent's outline, its pin and its line in the MCP menu. Its name tag's undo takes back only the agent's words, in every browser, and leaves everyone else's; your Undo brings them back. No toast (S4). The agent's caret shows on the page too, in the text it changed (F-canvas-17).
- Files: `src/live-text.ts`, `src/live-author.ts`, `src/agent-site.ts`, `src/agent-site-host.ts`, `src/agent-tools-edit.ts`, `shared/native-project.ts`, `src/participant.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-merge.spec.ts`
- Steps: none yet (needs two browsers signed in at once and a connected agent)

### F-canvas-17 Typing together on the page, with carets
- Try: In two browsers (see F-canvas-15), open the same page in both and click into the same paragraph on the page in each; type in both at once. Hover the small circle on top of the other person's caret in the page's text, then click the undo at the end of their name tag. Connect an agent from one browser, start typing in the heading, and ask the agent to change that heading; then click away.
- Good: Each letter shows in the other browser's page as it is typed, not only after clicking away, and both end with the very same text; your caret stays by your words while the other person types before it. The other person's caret shows in the page's text with the same look as in the code pane, always in its light-theme shade over the site whatever the editor's theme (a thin line in their colour, a circle with their first letter or an agent's program icon, the name on hover, tap or focus, a light tint over a selection) and no outline round the element. While their latest change can be taken back, the open name tag ends with an undo; it takes back only their words, in both browsers. An agent's change to the element you type in waits until you click away, then lands on your words; its caret shows on the page at the end of its change, with its icon, in both browsers. Your typing on the page stays one Undo step until you click away, unless someone else's letter lands between yours (a new step then). No toast (S4). A caret's circle stands over the line above it, so a press there opens the tag rather than typing. It shows above your edit bar: when you type in a block and the other person types in the one next to it, their circle is not hidden under the bar. A press on the middle of a button of the bar (or of a pin) reaches the button: a circle whose middle is over one shows but does not take the press, and one that only touches a button keeps just its own small round shape as its target. The one exception is a name tag you opened yourself (hover, Tab or a tap on its circle): it covers the buttons next to the circle while it is open, and closes when you move away or press elsewhere. The bar's menus and fields open above the circles.
- Files: `src/components/native-preview-runtime.js`, `src/components/native-preview.ts`, `src/components/preview-protocol.ts`, `src/components/page-caret-port.ts`, `src/components/live-carets.ts`, `src/components/live-carets.css`, `src/native-source-location.ts`, `shared/html-source.ts`, `src/controllers/page-structure-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-page-together.spec.ts`
- Steps: none yet (needs two browsers signed in at once)

## Edit bar

### F-bar-01 Edit bar on the selection
- Try: Select a heading, a section and a component part.
- Good: The bar sits by the element with its name as a label, starts with the ask field (Connect agent with none connected) and then the element's own buttons, and never covers the text being edited; groups wrap whole on narrow frames (L4, U5). On a phone it is docked at the foot of the canvas instead, one row that scrolls sideways with the name chip first: no page content sits under it, it rides on top of the on-screen keyboard, and a selection it (or the keyboard) would hide scrolls into view above it. Nothing pops up over it after an action: a heading just added, a section moved or a field changed shows on the page, and the top bar's Undo takes it back.
- Files: `src/components/edit-bar.ts`, `src/components/edit-bar.css`, `src/components/edit-bar-placement.ts`, `src/controllers/page-structure-controller.ts`, `src/announce.ts`
- Phone: yes
- Spec: `tests/native-save/native-edit-bar.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-01.json`

### F-bar-02 Heading level, Bold and Italic
- Try: Select a heading and change its level; select a word and press B, then Ctrl+I.
- Good: The level changes in page and source; only the selected word is wrapped; B again unwraps it.
- Files: `src/controllers/page-structure-controller.ts`, `src/components/edit-bar.ts`
- Phone: yes
- Spec: `tests/native-save/native-edit-bar.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-02.json`

### F-bar-03 Text size
- Try: Select text and open Text size.
- Good: Offers the site's own size classes or variables, written as the site writes them; the chosen size applies at once, also right after Bold, with no "source changed" refusal.
- Files: `src/native-text-size.ts`, `src/controllers/page-structure-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-text-size.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-03.json`

### F-bar-04 Link and Address
- Try: Select a word, press Link (or Ctrl+K), type an address or pick a page; open Open in new tab.
- Good: The address applies as typed with page suggestions that fit the field; Remove link unwraps; one Undo step per opening (B11).
- Files: `src/components/field-suggestions.ts`, `src/page-builder/page-choices.ts`, `src/controllers/page-structure-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-link.spec.ts`
- Steps: none yet (needs text selected inside the page frame)

### F-bar-05 Button variant and size
- Try: Select a button and pick a Variant and a Size.
- Good: Only the site's own variants show; Default removes the attribute; an empty button asks what it does.
- Files: `src/page-builder/block-fields.ts`, `src/page-builder/variant-fields.ts`, `shared/variants.ts`
- Phone: yes
- Spec: `tests/native-save/native-block-bars.spec.ts`
- Steps: none yet (the starter defines no button variants or sizes)

### F-bar-06 Div Layout
- Try: Select a Div and pick another Layout.
- Good: The classes swap and back, the selection stays, one Undo per pick.
- Files: `src/page-builder/block-fields.ts`, `src/controllers/page-structure-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-block-bars.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-06.json`

### F-bar-07 Tone
- Try: Select a band (a section, the header or the footer) and pick Brand, Light or No tone.
- Good: The band recolours and everything in it stays readable; cards and nested sections offer no Tone (B5, L12).
- Files: `shared/tone.ts`, `src/page-builder/variant-fields.ts`
- Phone: yes
- Spec: `tests/native-save/native-tone.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-07.json`

### F-bar-08 Component variants
- Try: Select a component instance with variants and open Variants.
- Good: Picking writes its attribute, the default removes it; a value styled only on wide screens says so.
- Files: `src/page-builder/variant-fields.ts`, `shared/variant-lookup.ts`
- Phone: yes
- Spec: `tests/native-save/native-variants.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-08.json`

### F-bar-09 Duplicate, move and remove from the bar
- Try: Select a section and use Move up, Move down, Duplicate and Remove; drag it by its name.
- Good: Only sections show move controls; the copy is selected; each is one Undo step (B5, B10).
- Files: `src/controllers/page-structure-controller.ts`, `src/page-builder/block-move.ts`, `src/page-builder/remove.ts`
- Phone: yes
- Spec: `tests/native-save/native-section-drag.spec.ts`
- Steps: `scripts/agents/shots/features/F-bar-09.json`

### F-bar-10 Native fields for forms and embeds
- Try: Select a form, an input and an embed.
- Good: Method, name, title and a safe address are plain fields; other attributes stay as written.
- Files: `src/page-builder/native-element-fields.ts`, `src/page-builder/native-elements.ts`
- Phone: yes
- Spec: `tests/native-save/native-fields-host.spec.ts`
- Steps: none yet (the starter has no form or embed)

### F-bar-11 Right-click element menu
- Try: Right-click a section in the page.
- Good: A menu of the actions that fit it (Make component on containers only); Escape, a press or your scroll closes it (B4, B5), while the page scrolling itself (bringing what you chose into view, Edit component mode showing its part) leaves it open.
- Files: `src/components/element-menu.ts`, `src/page-builder-host.ts`
- Phone: no
- Spec: `tests/native-save/native-make-component-menus.spec.ts`
- Steps: none yet (needs a right-click inside the page frame)

## Page Structure

### F-structure-01 Page structure tree
- Try: Open Page structure beside the page.
- Good: Every element in source order as one tidy list; a row selects its element and brings it into view; the tree follows the page (L9).
- Files: `src/components/page-structure.ts`, `src/components/page-structure.css`, `src/native-structure.ts`
- Phone: yes
- Spec: `tests/native-save/native-page-structure.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-01.json`

### F-structure-02 Edit text in a row
- Try: Click a row once, then again; or press Enter on it.
- Good: The text edits in place in the row, Shift+Enter adds a line break, Enter commits back to the row (B4).
- Files: `src/components/structure-editing.ts`, `src/components/page-structure.ts`
- Phone: yes
- Spec: `tests/native-save/native-structure-inplace.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-02.json`

### F-structure-03 Drag rows
- Try: Drag a row to a new depth; drag a Section between bands; hold a rail block over a folded row.
- Good: The drop line shows the depth the pointer gives; folded rows spring open and fold back after (B3).
- Files: `src/page-builder/tree-drop.ts`, `src/components/structure-follow.ts`
- Phone: no
- Spec: `tests/native-save/native-structure-drag.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-03.json`

### F-structure-04 Row menu and keys
- Try: Open a row's ⋯ or right-click it; press Delete and Alt+Down on a focused row.
- Good: The same actions as on the page; rows carry no delete icons (B2, B4).
- Files: `src/components/row-menu.ts`, `src/components/row-actions.ts`, `src/components/page-structure.ts`
- Phone: yes
- Spec: `tests/native-save/native-move-host.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-04.json`

### F-structure-05 One-press accessibility fixes
- Try: Open a page with a skipped heading level or an unlabelled section.
- Good: Its row offers one press that fixes it.
- Files: `src/components/page-structure.ts`, `src/controllers/page-structure-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-structure.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-05.json`

### F-structure-06 Slot fields
- Try: Select a component instance and edit its slots in Page structure: text, a link, an image, an optional part.
- Good: Fields open on request, keep the caret, hide and show optional slots with the eye; unchanged values write nothing.
- Files: `src/components/structure-editing.ts`, `src/components/slot-ghosts.ts`
- Phone: yes
- Spec: `tests/native-save/native-structure-slots.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-06.json`

### F-structure-07 Attributes
- Try: Open Attributes on a row and edit, add and remove one.
- Good: Opens inline, keeps class, id and custom values editable, refuses unsafe names.
- Files: `src/components/structure-editing.ts`
- Phone: yes
- Spec: `tests/native-save/native-structure-compact.spec.ts`
- Steps: `scripts/agents/shots/features/F-structure-07.json`

### F-structure-08 Resize and fold Page structure
- Try: Drag the Page structure edge, fold it and reload.
- Good: It resizes and folds, and remembers both while slot fields stay usable.
- Files: `src/page-builder/component-panel-resize.ts`, `src/components/resize-handle.ts`
- Phone: no
- Spec: `tests/native-save/native-component-resize.spec.ts`
- Steps: none yet (needs a drag on the resize handle, which steps cannot grab)

## Components and Edit component mode

### F-component-01 Make component
- Try: Right-click a section (or use its ⋯ in Page structure) and choose Make component.
- Good: It becomes a component at once, named from its heading, with its styles carried over; Edit component mode opens; one Undo; offered on containers and the page's header and footer only (B4, B5, B6).
- Files: `src/page-builder/component-model.ts`, `src/page-builder/component-plans.ts`, `src/page-builder/component-css.ts`, `src/page-builder/component-loader.ts`
- Phone: yes
- Spec: `tests/native-save/native-make-component.spec.ts`
- Steps: `scripts/agents/shots/features/F-component-01.json`

### F-component-02 New component
- Try: In the Add panel choose New component and type a name.
- Good: The files are drafted, a section is placed and Edit component mode opens; names are checked as typed; one Undo.
- Files: `src/page-builder/blank-component.ts`, `src/page-builder/component-names.ts`, `src/page-builder/add-panel.ts`
- Phone: yes
- Spec: `tests/native-save/native-new-component.spec.ts`
- Steps: `scripts/agents/shots/features/F-component-02.json`

### F-component-03 Edit component mode
- Try: Select an instance and press its pencil (or Edit component).
- Good: The instance is framed in place, its template edits for every page, the page around is not clickable, Done leaves without reload, back to the instance selected with its stylesheet, even pressed while the mode still loads (B11).
- Files: `src/page-builder/edit-component-mode.ts`, `src/page-builder/edit-component-mode.css`, `src/page-builder/component-mode.ts`, `src/page-builder/edit-mode-bar-fit.ts`
- Phone: yes
- Spec: `tests/native-save/native-edit-component-mode-actual.spec.ts`
- Steps: `scripts/agents/shots/features/F-component-03.json`

### F-component-04 Slot chip
- Try: In Edit component mode toggle a part's slot chip and double-click it to rename the slot.
- Good: The template and every page change in one Undo step, without a frame reload.
- Files: `src/components/slot-chip.ts`, `src/page-builder/slot-menu.ts`
- Phone: yes
- Spec: `tests/native-save/native-slot-chip-apply-actual.spec.ts`
- Steps: `scripts/agents/shots/features/F-component-04.json`

### F-component-05 Rename a component
- Try: In Edit component mode rename the component from its bar and press Done.
- Good: Files, CSS and every page's instances follow (B9).
- Files: `src/page-builder/component-rename.ts`, `src/page-builder/component-names.ts`
- Phone: yes
- Spec: `tests/native-save/native-rename-component-actual.spec.ts`
- Steps: none yet (renaming needs F2 on the component's name in its bar, which steps cannot focus)

### F-component-06 Nested components
- Try: In Edit component mode open a card component inside the section.
- Good: It opens in place behind a breadcrumb that returns; Esc keeps the chain.
- Files: `src/page-builder/edit-component-mode.ts`, `src/page-builder/native-component-selection.ts`
- Phone: yes
- Spec: `tests/native-save/native-edit-component-drill-actual.spec.ts`
- Steps: none yet (the starter has no component inside another component)

### F-component-07 Fixed parts
- Try: Click a fixed (non-slot) part of an instance on a page.
- Good: It selects the instance with its normal bar and stays locked, with no hint line (S1).
- Files: `src/page-builder/components.ts`, `src/page-builder/rules/movable.ts`
- Phone: yes
- Spec: `tests/native-save/native-locked-fixed-parts-actual.spec.ts`
- Steps: none yet (needs a click, key or drag inside the page frame)

### F-component-08 Detach and Used on
- Try: On an instance use Detach; on a nested one use Used on.
- Good: Detach replaces it with the markup it shows; Used on opens the page instance.
- Files: `src/page-builder/components.ts`
- Phone: yes
- Spec: `tests/native-save/native-components.spec.ts`
- Steps: `scripts/agents/shots/features/F-component-08.json`

### F-component-09 Component loader added when needed
- Try: Make a component on a Blank page site.
- Good: The loader is added to every page in the same step, with no note to read (B6, B10).
- Files: `src/page-builder/component-loader.ts`, `src/page-builder/starter-loader.ts`
- Phone: yes
- Spec: `tests/native-save/native-component-loader.spec.ts`
- Steps: none yet (needs a Blank page site; the starter already loads components)

### F-component-10 Build inside the template
- Try: In Edit component mode click a Paragraph from the rail into the items slot and drag a Heading in.
- Good: They land in the template; a Section is refused with its reason (B3).
- Files: `src/page-builder/edit-component-mode.ts`, `src/page-builder/block-insert.ts`
- Phone: yes
- Spec: `tests/native-save/native-edit-component-blocks-actual.spec.ts`
- Steps: none yet (in Edit component mode a rail block's name also matches Page structure row buttons, and rail drags onto rows land by the pointer's x)

## Media and the image popup

### F-media-01 Media tab
- Try: Open the Media tab between Pages and Files.
- Good: Tiles with rounded corners, four across on a computer with 12 px between, each with its name under it; a selected tile with keyboard focus shows the focus ring inside its selection ring (U7); the One bar of search, Filter, + and More on the head row beside Pages | Media | Files (mock-up 05 v2; L5, L7, S2).
- Files: `src/page-builder/media-library-view.ts`, `src/page-builder/media-library-shell.ts`, `src/page-builder/media-library-grid.ts`, `src/page-builder/media-picker.css`
- Phone: yes
- Spec: `tests/native-save/native-media-tab.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-01.json`

### F-media-02 Search and Filter
- Try: Type in the search, then pick a kind in Filter.
- Good: The grid narrows after a short pause with focus kept; Filter reads as a muted label and its value (L6); no results offer all media.
- Files: `src/page-builder/media-library-filter.ts`, `src/page-builder/media-library-input.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-search-pause.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-02.json`

### F-media-03 Add media
- Try: Press + or drop pictures, a video and a PDF onto Media.
- Good: Each file is prepared in the browser with progress in the tray; the new file leads the grid, scrolled to and ringed (B12, U4).
- Files: `src/page-builder/media-library-adding.ts`, `src/page-builder/media-prepare.ts`, `src/page-builder/media-adding-rules.ts`, `src/page-builder/media-adding-summary.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-newest.spec.ts`
- Steps: none yet (needs files chosen or dropped from the computer)

### F-media-04 Adding settings
- Try: Open Adding settings from More and pick Smaller files and Keep original.
- Good: One card of choices per kind with a ✓; remembered for the site; each change is one Undo.
- Files: `src/page-builder/media-adding-settings.ts`, `src/page-builder/media-settings.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-adding.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-04.json`

### F-media-05 File details
- Try: Open a picture's details and edit its name, description and tags.
- Good: A calm stage beside a narrow inspector; Save details is one Undo step; on a phone it is its own screen with Back (L8).
- Files: `src/page-builder/media-library-details.ts`, `src/page-builder/media-file-details.ts`, `src/page-builder/media-detail.css`
- Phone: yes
- Spec: `tests/native-save/native-media-screen.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-05.json`

### F-media-06 Usage
- Try: Hover or tap a tile's usage, then a page name.
- Good: Used on N pages or No uses found; a page name opens that page.
- Files: `src/page-builder/media-library-usage.ts`, `src/page-builder/media-usage.ts`, `src/page-builder/media-usage-text.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-screen.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-06.json`

### F-media-07 Rename a media file
- Try: Rename a used picture in File details with Keep the old address working ticked.
- Good: Pages still show it and the old address forwards; a taken name is said before saving (B9).
- Files: `src/page-builder/media-rename.ts`, `src/page-builder/media-names.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-rename.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-07.json`

### F-media-08 Replace everywhere
- Try: In File details choose Replace everywhere and pick another picture.
- Good: Every page shows the new picture under the old address, in one Undo (the top bar's, or the Undo beside the new picture in File details, which stays through refreshes while that step is the newest); the old one goes to Recently removed.
- Files: `src/page-builder/media-library-replace.ts`, `src/page-builder/media-library-details.ts`, `src/page-builder/media-replace-rules.ts`, `src/page-builder/replace-everywhere.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-rename.spec.ts`
- Steps: none yet (the starter has one PNG, so Replace everywhere offers nothing else to choose)

### F-media-09 Collections
- Try: Select two files, make a New collection, view it and take one out.
- Good: The file stays under All; Manage collections renames and deletes; one Undo each.
- Files: `src/page-builder/media-library-collections.ts`, `src/page-builder/media-collections.ts`, `src/page-builder/media-collection-choices.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-collections.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-09.json`

### F-media-10 Selection bar
- Try: Select several tiles.
- Good: One slim row with every action in view and Remove last, in red; on a phone removal sits last in ⋯ (L4, L10).
- Files: `src/page-builder/media-library-shell.ts`, `src/page-builder/media-collection-choices.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-tiles.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-10.json`

### F-media-11 Remove and Recently removed
- Try: Remove a used file, then restore it from Recently removed.
- Good: The warning names the pages that use it; Recently removed restores it with one click, even after saving.
- Files: `src/page-builder/media-library-delete.ts`, `src/page-builder/media-library-recently-removed.ts`, `src/page-builder/media-recently-removed.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-cleanup.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-11.json`

### F-media-12 Clean up
- Try: Open More and choose Clean up (n).
- Good: The count lives in the menu only; the review shows unused files to remove, undone with one Undo (S2, S3).
- Files: `src/page-builder/media-library-clean-up.ts`, `src/page-builder/media-clean-up.ts`, `src/page-builder/media-clean-up-review.ts`, `src/page-builder/media-clean-up-menu.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-cleanup.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-12.json`

### F-media-13 Improve images
- Try: Open More and choose Improve images.
- Good: Heavy pictures are listed and turned into lighter copies; untick, Cancel mid-run and Undo all work.
- Files: `src/page-builder/media-library-improve.ts`, `src/page-builder/improve-images.ts`, `src/page-builder/improve-heavy.ts`, `src/page-builder/improve-images-run.ts`
- Phone: yes
- Spec: `tests/native-save/native-improve-images.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-13.json`

### F-media-14 Optimise before adding
- Try: Drop a large photo and choose Review… to open Optimise.
- Good: The preview shows the result and size; reviewed files wait until Use; Cancel stops the work.
- Files: `src/page-builder/media-library-optimise.ts`, `src/page-builder/media-library-optimise-rules.ts`, `src/page-builder/media-optimise.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-library.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-14.json`

### F-media-15 To check
- Try: After an agent describes a picture, open To check.
- Good: Descriptions marked by agent wait for Looks right or an edit.
- Files: `src/page-builder/media-library-to-check.ts`, `src/page-builder/media-descriptions.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-screen.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-15.json`

### F-media-16 Media picker
- Try: Double-click a placeholder image, search, choose a picture and press Use.
- Good: The picker shows files that fit; the file just added is chosen so Use is one tap; full-screen on a phone with Cancel and Use in one row.
- Files: `src/page-builder/media-picker.ts`, `src/page-builder/media-place.ts`, `src/page-builder/media-picker-close.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-picker.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-16.json`

### F-media-17 Image popup: shape and focus point
- Try: Double-click a picture on the page, pick Square and drag the square on the picture.
- Good: The square is the focus point, with no separate dot; the page shows just what the square shows; changes apply at once; Close or Escape keeps them as one Undo step; a bottom sheet with 44 px targets on a phone (B11, U4).
- Files: `src/page-builder/image-popup.ts`, `src/page-builder/image-popup-view.ts`, `src/page-builder/image-popup-rules.ts`, `src/page-builder/image-popup.css`, `src/page-builder/shape-menu.ts`
- Phone: yes
- Spec: `tests/native-save/native-image-popup.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-17.json`

### F-media-18 Image popup: trim, zoom and turn
- Try: In the popup choose Free, zoom in, turn, and open the large editor.
- Good: A trimmed copy is made for this place only; zooming and moving never flicker or show the page (U3).
- Files: `src/page-builder/image-popup-trim.ts`, `src/page-builder/image-large-editor.ts`, `src/page-builder/trimmed-copies.ts`, `src/page-builder/place-trim.ts`
- Phone: yes
- Spec: `tests/native-save/native-image-popup.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-18.json`

### F-media-19 Image popup: Replace
- Try: In the popup press Replace and choose another picture.
- Good: The popup closes and the picture is placed at once, keeping the shape; one Undo restores the original.
- Files: `src/page-builder/image-popup.ts`, `src/page-builder/media-place-swap.ts`
- Phone: yes
- Spec: `tests/native-save/native-image-popup.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-19.json`

### F-media-20 Image placeholder first
- Try: Click Image in the rail.
- Good: A visible placeholder arrives with no picker; Replace picks the real file afterwards (B7).
- Files: `src/page-builder/block-insert.ts`, `src/page-builder/media-insert.ts`
- Phone: yes
- Spec: `tests/native-save/native-blocks.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-20.json`

### F-media-21 Add a video, audio or PDF to a page
- Try: In Add → Media place a video, an audio file and a PDF.
- Good: The video shows its still and player, audio its length, the PDF a card; the canvas keeps them still (B7).
- Files: `src/page-builder/media-insert.ts`, `src/page-builder/player-markup.ts`, `src/page-builder/pdf-preview.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-video.spec.ts`
- Steps: none yet (the starter has no video, audio or PDF)

### F-media-22 Online video
- Try: Paste a YouTube or Vimeo address in Add → Media.
- Good: Its still and play button are placed; Media lists it with its mark; the service loads only on play.
- Files: `src/page-builder/online-video.ts`, `src/page-builder/online-video-add.ts`, `src/page-builder/online-video-place.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-video.spec.ts`
- Steps: none yet (needs an address pasted into Add, Media, which steps cannot reach)

### F-media-23 Play on the canvas
- Try: Select a video or audio and press Play in the edit bar, then Stop.
- Good: It plays in place and Stop gives back its still, writing nothing.
- Files: `src/page-builder/media-play.ts`
- Phone: yes
- Spec: `tests/native-save/native-placed-media.spec.ts`
- Steps: none yet (the starter has no video or audio to play)

### F-media-24 Looping and background video
- Try: Put a video in a picture spot; pick a section background from Media.
- Good: The spot loops silently with a pause button; the background saves as the section's first child; one Undo each.
- Files: `src/page-builder/media-video-place.ts`, `src/page-builder/looping-video.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-video.spec.ts`
- Steps: none yet (the starter has no video)

### F-media-25 Video details: still and subtitles
- Try: In a video's details pick a moment as its still and add an .srt file.
- Good: The still changes and a subtitle track is added.
- Files: `src/page-builder/media-library-video.ts`, `src/page-builder/video-details.ts`, `src/page-builder/video-moment.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-video.spec.ts`
- Steps: none yet (the starter has no video)

### F-media-26 Media popup for audio, downloads and online video
- Try: Select an audio, a download card or an online video and press Media in the bar.
- Good: The popup offers Title and Replace for that kind.
- Files: `src/page-builder/media-spot-popup.ts`, `src/page-builder/media-popup-frame.ts`, `src/page-builder/media-spot-rules.ts`
- Phone: yes
- Spec: `tests/native-save/native-media-button.spec.ts`
- Steps: none yet (the starter has no audio, download or online video)

### F-media-27 Descriptions and Decorative
- Try: Place a picture with no description, then give it one in File details; mark another Decorative.
- Good: The page shows the description; Decorative clears and locks it; a missing one shows as Not described yet.
- Files: `src/page-builder/media-descriptions.ts`, `src/page-builder/media-metadata.ts`
- Phone: yes
- Spec: `tests/native-save/native-image-alt-refusal.spec.ts`
- Steps: `scripts/agents/shots/features/F-media-27.json`

## Code panes

### F-code-01 Code editor
- Try: Select an element; the code pane opens its file with the caret after its start tag.
- Good: Full editing, syntax colours in light and dark, the head and sections folded at first.
- Files: `src/components/code-editor.ts`, `src/components/monaco.ts`, `src/controllers/code-panes-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-editor-features.spec.ts`
- Steps: `scripts/agents/shots/features/F-code-01.json`

### F-code-02 Linked styles pane
- Try: Select a heading and look at the second pane.
- Good: The stylesheet rule that styles it opens beside the page, with chips for the rules that apply. On a phone (U4) a chip is 44 px to tap and 28 px to see, and both panes' titles are tall enough for the 44 px chip, so their code starts level (as in Lex's approved prototype, TOOLS-269).
- Files: `src/controllers/linked-styles-controller.ts`, `src/style-cascade.ts`, `src/styles-index.ts`, `src/style.css`, `src/screens/*.css`
- Phone: yes
- Spec: `tests/native-save/native-selector.spec.ts`, `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-code-02.json`

### F-code-03 CSS help
- Try: Type a bare value in CSS and hover a variable.
- Good: Suggestions offer var(); hover shows where it is set; go to definition opens it.
- Files: `src/page-builder/css-intelligence.ts`
- Phone: no
- Spec: `tests/native-save/native-css-intelligence.spec.ts`
- Steps: none yet (needs typing and hovering inside the code editor)

### F-code-04 Variant suggestions in HTML
- Try: Type a component's tag attributes in the HTML pane.
- Good: Its variant attributes and values are offered.
- Files: `src/page-builder/variant-intelligence.ts`
- Phone: no
- Spec: `tests/native-save/native-code-variants.spec.ts`
- Steps: none yet (needs typing inside the code editor)

### F-code-05 Hide and resize code
- Try: In a fresh browser open a site: the code pane starts closed. Press its grip (or use Show code from the palette) to open it, reload, then drag the code edge down to hide it and reload again.
- Good: The code pane starts closed until you open it, and then remembers whether you left it open or closed. A repository with no home page (plain files, no preview) always shows its code. Code hides completely and comes back at its old height with the cursor and Undo kept.
- Files: `src/components/code-resize.ts`, `src/components/resize-handle.ts`
- Phone: yes
- Spec: `tests/native-save/native-code-visible.spec.ts`
- Steps: `scripts/agents/shots/features/F-code-05.json`

### F-code-06 Drop a file path into code
- Try: Drag a Files row into the code pane.
- Good: Its plain path is inserted where dropped; let go elsewhere, the explorer comes back.
- Files: `src/monaco-drop-adapter.ts`
- Phone: no
- Spec: `tests/native-save/native-monaco-features.spec.ts`
- Steps: none yet (needs a drop inside the code editor)

### F-code-07 Fast first paint before code loads
- Try: Open a site and type in the page before the code editor has loaded; then open the code pane.
- Good: The page paints first; edits are drafts at once, in order, and Save works. With the code pane closed the code editor is not downloaded at all; opening the pane loads it then. A pane left open loads it after the page is on screen.
- Files: `src/lazy-loaders.ts`, `src/lazy-module.ts`, `src/controllers/code-panes-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-monaco-deferred.spec.ts`
- Steps: none yet (needs typing in the page before the code editor loads)

### F-code-08 Others' carets in the code pane
- Try: In two browsers (see F-canvas-15), open the same page in both with its code showing, and type in the code pane of each; connect an agent to the same page if you have one. Hover the small circle on top of the other person's caret, then click the undo at the end of their name tag.
- Good: Each browser shows the other's caret as a thin line in their colour with a small solid circle of the same colour on top, as in the script editor: their first letter in white (dark in a dark theme), or for an agent a tiny icon of its program (Claude, OpenAI, Gemini, or a plain one); no ring round the circle. Hover, a tap or keyboard focus opens the circle into the full name, which slides out of the circle (TOOLS-219 follow-up) (cut with an ellipsis where the pane is narrow, the tag opening on the side with room); a selection shows as a light tint of their colour. While their latest change can be taken back, the open name tag ends with an undo button; it takes back only their words, in every browser, and your Undo brings them back. A caret fades in and out and moves with the words around it as others type; with reduced motion nothing slides (U6, U7, U8; S4: no toast). An agent you connected shows its caret even when nobody else has the page open (TOOLS-219). A caret inside a folded section shows once you open the fold.
- Files: `src/components/live-carets.ts`, `src/components/live-carets.css`, `src/live-text.ts`, `src/components/code-editor.ts`, `src/components/source-editor.ts`, `src/components/caret-flag.ts`, `src/session-carets.ts`
- Phone: yes
- Spec: `tests/native-save/native-code-carets.spec.ts`, `tests/native-save/native-carets-guest-agent.spec.ts`
- Steps: none yet (needs two browsers signed in at once)

## Versions and history

### F-history-01 Undo and Redo
- Try: Make edits in the page, Page structure and code, then press Undo and Redo in the top bar.
- Good: One user action is one step and Undo restores all of it; the preview and Save stay in step (B10).
- Files: `src/draft-store.ts`, `src/guarded-edit/commit.ts`, `src/editor-workspace.ts`
- Phone: yes
- Spec: `tests/native-save/native-guarded-history.spec.ts`
- Steps: `scripts/agents/shots/features/F-history-01.json`

### F-history-02 History panel
- Try: Press History and choose a commit.
- Good: The first press loads History and opens it for the same file. That version shows in the preview beside the current one, until Back to latest; nothing can be added meanwhile.
- Files: `src/lazy-version-view.ts`, `src/version-view.ts`, `src/controllers/history-controller.ts`, `src/components/commit-history.ts`
- Phone: yes
- Spec: `tests/native-save/native-history.spec.ts`
- Steps: none yet (the starter has one commit, so there is no other version to show)

### F-history-03 Restore this version
- Try: In History press Restore this version.
- Good: It asks, then restores in a new commit.
- Files: `src/version-view.ts`, `worker/history.ts`
- Phone: yes
- Spec: `tests/native-save/native-history.spec.ts`
- Steps: none yet (the starter has one commit, so there is no older version)

### F-history-04 Whole-site history
- Try: In History choose Whole site and unfold a commit.
- Good: Every commit lists its files; a file opens as it was then. On a phone (U4) the file rows and a commit's ⋯ are 44 px to tap, so the file list is about 1.5 times longer (Lex accepted, TOOLS-269).
- Files: `src/components/commit-history.ts`, `src/components/commit-history.css`
- Phone: yes
- Spec: `tests/native-save/native-history.spec.ts`, `tests/native-save/native-phone-tap-targets.spec.ts`
- Steps: `scripts/agents/shots/features/F-history-04.json`

### F-history-05 Drafts survive a reload
- Try: With one editor in one tab, paste into the code pane and reload or close the tab at once. Reopen the file. Repeat with a large paste. Undo a paste before reloading. Reload with a damaged old browser draft beside healthy drafts.
- Good: With one editor in one tab and room in browser storage, the pasted text comes back once. Undo restores the previous text. Every healthy unsaved change is still there, even past 5 MB. A damaged old draft never hides the others. One the editor can repair comes back as a normal draft, and one whose text is already saved (in a newer draft of the file, or on GitHub) goes, both without a word. Only a damaged copy that may still hold unsaved work makes the code pane say some drafts could not be recovered, and that copy stays kept. If a closing tab left different words for a text file you can open, the stored draft stays. Review other draft shows both versions side by side. Keep my draft over this version clears the reviewed copy. Without a local draft, the same button says Dismiss other tab's draft. Both buttons wait for the file to save and allow a retry if it fails. Review comes before the choices for a file GitHub deleted. If a file cannot open, the bar names it and shows its copies read only in the current pane. Back to editing leaves the comparison without deciding. When a page returns from the browser cache, it saves pending edits before clearing its own copy. A storage warning stays until each failed file is saved or discarded.
- Files: `src/drafts.ts`, `src/drafts-recovery.ts`, `src/leaving-drafts.ts`, `src/main.ts`, `src/draft-store.ts`, `src/browser-storage.ts`, `src/components/source-editor.ts`, `src/components/code-editor.ts`
- Phone: yes
- Spec: `tests/native-save/native-draft-storage.spec.ts`
- Steps: none yet (needs a reload)

### F-history-06 Undo for work on another page
- Try: Let an agent or a held upload finish on a page not shown, then open that page.
- Good: Its change is that page's newest Undo, never the shown page's.
- Files: `src/guarded-edit/parked.ts`, `src/background-page.ts`
- Phone: yes
- Spec: `tests/native-save/native-invisible-multiplayer.spec.ts`
- Steps: none yet (needs an agent or a held upload on another page)

## Publish and discard

### F-publish-01 Publish menu
- Try: Open Publish in the top bar.
- Good: The changes to publish by count, a side-by-side comparison of each, and Publish as one commit (L10). While a save is on its way, the button of every open file says so and is locked, with the file choices and Discard, and they open again when it finishes. The commit holds only the files ticked at the click, with their newest text; a file added later stays a draft. In a second tab on the same branch, Publish says that another tab is publishing and saves nothing; press it again when that tab is done or closed. A later replacement or explicit deletion stays a draft after Publish. A missing draft never deletes the published picture. Moving a new upload during Publish can leave the published picture at its first path and a draft at its new path. If local picture storage fails after GitHub accepts the files, Publish still succeeds and the editor warns about storage.
- Files: `src/components/publish-menu.ts`, `src/components/publish-menu.css`, `src/components/publish-diff.ts`, `src/save-run.ts`, `src/publish-request.ts`, `src/published-drafts.ts`, `src/first-save.ts`, `src/send-uploads.ts`, `src/controllers/save-publish-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-save.spec.ts`
- Steps: `scripts/agents/shots/features/F-publish-01.json`

### F-publish-02 Save to GitHub
- Try: Edit, then Publish.
- Good: One commit with every changed file; the preview and scroll stay; a later edit is a fresh draft.
- Files: `src/controllers/save-publish-controller.ts`, `worker/publish.ts`
- Phone: yes
- Spec: `tests/native-save/native-save.spec.ts`
- Steps: `scripts/agents/shots/features/F-publish-02.json`

### F-publish-03 Change status
- Try: Publish on a site with a deploy workflow.
- Good: The button reads Saved, then Deploying…, then Published once the build succeeds. View live site opens the site. Deploy failed links to its run. If checks stop because GitHub cannot answer, Publish returns and its menu offers Check again for the same save (S4).
- Files: `src/deploy-status.ts`, `src/components/site-actions.ts`, `worker/change-status.ts`
- Phone: yes
- Spec: `tests/native-save/native-change-status.spec.ts`
- Steps: none yet (the fake GitHub server runs no deploy workflow)

### F-publish-04 Conflicts with GitHub
- Try: Change a file on GitHub that has a draft here, then Publish.
- Good: The draft is kept with the preview; a file deleted on GitHub offers Discard draft or Keep as new file.
- Files: `src/controllers/save-publish-controller.ts`, `src/file-changes.ts`
- Phone: yes
- Spec: `tests/native-save/native-deleted-upstream.spec.ts`
- Steps: none yet (needs a change made on GitHub during the try)

### F-publish-05 Discard changes
- Try: In the Publish menu choose Discard changes.
- Good: Last, in red, behind a confirmation; every draft goes; the menu works from the keyboard and returns focus (L10, U7).
- Files: `src/components/publish-menu.ts`, `src/components/confirm-dialog.ts`
- Phone: yes
- Spec: `tests/native-save/native-discard.spec.ts`
- Steps: `scripts/agents/shots/features/F-publish-05.json`

### F-publish-06 Discard one file
- Try: In the Publish menu discard one file's change, or Move back a moved one.
- Good: Only that file returns to the saved version.
- Files: `src/components/publish-menu.ts`, `src/draft-store.ts`
- Phone: yes
- Spec: `tests/native-save/native-discard.spec.ts`
- Steps: `scripts/agents/shots/features/F-publish-06.json`

### F-publish-07 Saving names everyone who changed the files
- Try: In two browsers (see F-canvas-15), change the same page in both, and ask an agent connected from one of them to change it too. Reload one browser, then Publish from it and open the commit on GitHub. Then change the page again in that browser only and Publish once more.
- Good: One commit holds everyone's changes. Its message names, after what it does, everyone else whose changes it carries ("Changes by anna and Claude Code (agent)."), someone who only deleted text too, even after a reload; the one who pressed Publish is its author and is not named again. An agent writing into your drafts is named even with live sharing off. The next commit names only who changed the files since: no one for your own change alone, and not someone who only joined the page or whose text was saved already (in this browser or the other). Someone typing while the save is on its way is named in the next commit. A discarded file, or one back to its saved text, names no one. Nothing new shows in the editor (S4).
- Files: `src/save-authors.ts`, `src/live-text.ts`, `src/components/publish-menu.ts`, `src/controllers/save-publish-controller.ts`, `worker/publish.ts`
- Phone: yes
- Spec: `tests/native-save/native-save-authors.spec.ts`
- Steps: none yet (needs two browsers signed in at once)

### F-publish-08 A save that did not go through is always told
- Try: Publish, open another file while it runs, and let GitHub refuse the save. Do the same and switch to another branch, and once with a change on GitHub to another line of the file.
- Good: The notice bar says why, also when the editor has taken GitHub's version in by itself, and names only files of that save (three at most, then how many more), with one button that opens a file of that save, or Show changes, which opens the Publish menu, when those files are gone and other changes are left. On another branch or site, the project menu counts it as Save failed there; a click goes there and opens the Publish menu, which says why. The reason stays in the Publish menu until the next save; a refused file is named there until it is saved, discarded or settled. The notice goes when the next save starts or the refused files are settled. The drafts are kept.
- Files: `src/save-run.ts`, `src/refusals.ts`, `src/components/publish-menu.ts`, `src/pages-and-files-host.ts`, `src/finished-elsewhere.ts`, `src/github-reads.ts`, `src/screens/notices.css`
- Phone: yes
- Spec: `tests/native-save/native-publish-run.spec.ts`
- Steps: none yet (needs GitHub to refuse a save during the try)

### F-publish-09 Changes go out with the account shown
- Try: Open a site in two tabs, switch to another account in one, then publish, restore a version or make a site in the other.
- Good: Nothing is written. The notice bar names both accounts and says the drafts are kept; when the account changed halfway the first save to an empty repository, it names the file that is saved and says the others are still drafts, with Switch to the account of this tab and Reconnect GitHub, both in view on a phone too. Making a site says it in the wizard, with Reconnect GitHub.
- Files: `shared/account.ts`, `src/account-writes.ts`, `src/github-reads.ts`, `src/repository-list.ts`, `src/version-view.ts`, `src/components/commit-history.ts`, `src/setup-actions.ts`, `src/components/setup-wizard.ts`, `worker/routes.ts`, `worker/app.ts`
- Phone: yes
- Spec: `tests/native-save/native-publish-run.spec.ts`
- Steps: none yet (needs two accounts signed in)

## Agents menu and agent connection

### F-agent-01 Connect to MCP
- Try: Open the project menu and press Connect to MCP, then paste the prompt into an agent.
- Good: Three actions only (Connect to MCP, Wait for MCP, Disconnect MCP), beside the agents working now while agents are on (F-agent-11); the label confirms the copy and the dot shows the state, with no toast or explainer (S1, S4). If the connection code cannot load, the dot shows the problem and Connect to MCP can try again. Connect to MCP copies a prompt even when an agent already uses the site's connection, then offers Disconnect MCP. Whatever the clipboard does (an Electron webview that never answers included), the button ends in Copied or the problem dot within a few seconds. After time away (the laptop asleep, the connection's retries used up, a permission past its 8 hours, the sign-in ended), coming back or opening the menu shows the real state, and a press still copies a working prompt or shows the problem dot (am-51). After a failed attempt to make this tab the one that receives agent changes, the press tries that again, then copies (am-53). The editor's owner can also give the fleet's agents a lasting machine grant for one site (TOOLS-587): it keeps working after the sign-in ends, shows in the menu like any other connection, and the owner's tab links up to it by itself on load or when the site or branch changes, with no new screen or toast; other accounts see and ask for nothing.
- Files: `src/components/agent-menu.ts`, `src/components/agent-menu.css`, `src/agent-resume.ts`, `worker/machine-grant.ts`, `src/agent-menu-host.ts`, `src/agent-host.ts`, `src/agent-path.ts`, `src/controllers/agent-controller.ts`
- Phone: yes
- Spec: `tests/native-save/native-mcp-menu.spec.ts`
- Steps: `scripts/agents/shots/features/F-agent-01.json`

### F-agent-02 Wait for MCP and Disconnect MCP
- Try: With an agent connected, open the project menu and press Wait for MCP; later Disconnect MCP.
- Good: The agent waits for requests; Disconnect ends every agent on the connection at once, a machine grant for the site included: its next call is refused with a plain reason (TOOLS-587). A copy icon sits beside Wait for MCP (not beside Copied, Connect to MCP or Disconnect MCP).
- Files: `src/components/agent-menu.ts`, `src/agent-watch.ts`, `src/icons.ts`
- Phone: yes
- Spec: `tests/native-save/native-mcp-menu.spec.ts`
- Steps: `scripts/agents/shots/features/F-agent-02.json`

### F-agent-03 Agent edits as drafts
- Try: Ask a connected agent to edit a page, add a section and create a page.
- Good: Each change shows live as an unsaved draft, one Undo per agent action (B4, B10).
- Files: `src/agent-tools.ts`, `src/agent-tools-edit.ts`, `src/agent-site.ts`, `src/agent-site-host.ts`
- Phone: yes
- Spec: `tests/native-save/native-mcp.spec.ts`
- Steps: none yet (needs a connected agent)

### F-agent-04 Ask agent and pins
- Try: Select an element, type a request in the ask field at the start of the edit bar and press Enter; ask again on the same element; answer a question on its pin, or open a done pin and send a follow-up.
- Good: A numbered pin shows waiting (blue), the agent on it in that agent's colour with its name, a question (orange) or done (grey, no name); taken by an agent's wait, the pin shows that agent at once; a watchdog's take (an agent that only waits) shows the connection's one agent at work (with several, the spinner until one reads or replies; with none, the watchdog until one acts) and keeps it until done; one element holds several pins side by side, standing clear of a short line just above a heading (an eyebrow) when there is room; every pin's card has a box and Send, and a follow-up reopens the pin for the same agent; that agent's outline on the element has no second name chip; the ask field is one short line that widens when pressed, grows to five lines with what is typed and empties once sent; with no agent connected, Connect agent stands there in the strongest shade of the bar's colour; history stays in this browser.
- Files: `src/components/agent-pins.ts`, `src/components/agent-pins.css`, `src/components/agent-pin-geometry.ts`, `src/components/native-preview-runtime.js`, `src/agent-records.ts`, `shared/agent-requests.ts`, `src/agent-presence.ts`, `src/agent-menu-host.ts`, `src/components/agent-menu.ts`
- Phone: yes
- Spec: `tests/native-save/native-mcp.spec.ts`, `tests/native-save/native-agent-pins.spec.ts`, `tests/native-save/native-agent-pins-actual.spec.ts`
- Steps: none yet (needs a connected agent)

### F-agent-05 Agent presence
- Try: Watch while several agents (or one agent's named subagents) work on sections of the page shown and on another page; let one ask you a question.
- Good: Each agent's section is outlined in its own colour (green, violet, pink, teal, in order of arrival) with its name chip (its own name, else its program's, else "Agent"); its dot sits on that section's Page structure row, and an agent on another page (or on the shown page as a whole, such as its details) dots that page's row in Pages and files; a question turns only that agent's chip orange; nothing else (no bars, status text or toasts; S1).
- Files: `src/agent-presence.ts`, `src/components/agent-dots.ts`, `src/components/agent-dots.css`, `src/components/native-preview-runtime.js`, `src/components/page-structure.ts`, `src/components/pages-tree.ts`
- Phone: yes
- Spec: `tests/native-save/native-several-agents.spec.ts`, `tests/native-save/native-agent-presence.spec.ts`
- Steps: none yet (needs connected agents)

### F-agent-06 Agents stay on across tabs and reloads
- Try: Reload, open a second tab, close the first.
- Good: Agents come back on with no new prompt; another tab takes over by itself, even before the first tab retries a lost connection. Disconnect in one tab turns all off.
- Files: `src/agent-owner.ts`, `src/agent-resume.ts`, `src/agent-transport.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-lifecycle.spec.ts`
- Steps: none yet (needs a reload and a second tab)

### F-agent-07 Agent media work
- Try: Ask an agent to place, describe and trim a picture and add subtitles to a video.
- Good: Each change is one Undo; its descriptions wait in To check.
- Files: `src/agent-tools-media.ts`, `src/agent-media-actions.ts`, `src/agent-media.ts`
- Phone: yes
- Spec: `tests/native-save/native-mcp-media.spec.ts`
- Steps: none yet (needs a connected agent)

### F-agent-08 Agent edits held while you type
- Try: Type in a heading while an agent edits near it.
- Good: Your typing is never overwritten; the agent's change waits and lands after.
- Files: `src/agent-site.ts`, `src/working-part.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-waits.spec.ts`
- Steps: none yet (needs a connected agent)

### F-agent-09 Download unsaved changes when storage fails
- Try: Fill the browser's storage while an agent edits.
- Good: The edit is refused with a plain error and the menu offers Download unsaved changes.
- Files: `src/agent-recovery.ts`, `src/agent-recovery-export.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-recovery.spec.ts`
- Steps: none yet (needs a connected agent and full browser storage)

### F-agent-10 Several agents on one page
- Try: Have two agents change different sections of the same page at once.
- Good: Both changes land; an agent is refused only when another changed the very same words or section, and then it retries at once.
- Files: `shared/agent-edit.ts`, `src/agent-part.ts`, `src/agent-tools-edit.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-exact-part.spec.ts`
- Steps: none yet (needs two connected agents)

### F-agent-11 Stop one agent
- Try: With two agents at work, open the project menu and press Stop beside one of them.
- Good: The open menu lists the agents working now, each with its coloured dot (orange while it asks), its name and Stop. Stop ends that agent only: its row, outline, chip and dots go at once, its next calls are refused, the focus goes to the agents' list, or the menu once none is left (never another Stop or Disconnect MCP), and the other keeps working. A stop lasts until Disconnect MCP, which still ends them all. A tab not receiving the agents' calls lists only the agents asking a question. The menu has no "Pins go to" (removed, am-50): pins go to whichever connected agent takes them first, and the helper starts the agent its own start command names (Claude Code by default). No toast or explainer (S1, S4); Stop is a 44 px target on touch (U6).
- Files: `src/components/agent-menu.ts`, `src/components/agent-menu.css`, `src/agent-presence.ts`, `src/agent-stops.ts`, `shared/agent.ts`
- Phone: yes
- Spec: `tests/native-save/native-mcp-menu.spec.ts`
- Steps: none yet (needs connected agents)

### F-agent-12 An agent shows where it works and checks its work with a picture
- Try: Ask a connected agent to say where it works before changing a section (working_here), then to take a picture of the page at your width and at a phone's (screenshot_preview).
- Good: Before it changes anything, the agent's outline and name chip stand on the section it names, with its dot on that section's Page structure row (on another page: that page's row in Pages and files); it moves when the agent says it moved, and goes when it says it is done or five minutes later. The picture shows the page as your preview draws it, at your width or 390 px wide (the phone picture laid out for a phone), its first screen or one section; nothing changes on your screen but the page shown. No toast or status text (S1, S4).
- Files: `src/agent-picture.ts`, `src/components/native-preview-runtime.js`, `src/components/native-preview.ts`, `src/agent-presence.ts`, `src/agent-site.ts`, `worker/mcp.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-picture.spec.ts`
- Steps: none yet (needs a connected agent)

### F-agent-13 An agent asks first, and its change undoes in one click
- Try: Ask a connected agent to check with you before it changes the hero heading (ask_user), answer in the orange pin, and let it finish. Then open the done pin and choose Undo. Ask it to change something and take it back (discard_change).
- Good: The agent's question stands in an orange pin on the element it names, its name in the card; your answer from the pin's box goes straight to the agent, which goes on (its pin in its colour, then grey when done). Undo on a done pin's card puts back every file the agent changed for it, as one step, and then reads Undone, with no toast; the editor's Undo brings the agent's change back and the card offers Undo again. It shows only while this tab still keeps the change (not after a reload). A change the agent discards leaves the page as it was, said in the status line only. A pin offers Undo only for its own agent's changes. A file changed since (your typing, another change on top) is refused in the card in plain words ("This page changed since Copy editor's change. Nothing was undone.", another page by its title, never a file path); after Undo the focus stays in the card. No toast (S1, S4).
- Files: `src/agent-watch.ts`, `shared/agent-requests.ts`, `src/agent-changes.ts`, `src/guarded-edit/commit.ts`, `src/components/agent-pins.ts`, `src/agent-site.ts`, `src/agent-site-host.ts`, `worker/mcp.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-ask-undo.spec.ts`
- Steps: none yet (needs a connected agent)

### F-agent-14 The helper starts your agent for each pin
- Try: Choose Connect to MCP, paste the prompt into Claude Code and ask it to keep picking up your pins after the conversation (it starts the helper, `helper/`, detached from the chat, or tells you to run its command in a terminal you keep open; `tests/editor-helper.test.ts` tries it against the local Worker). Close the chat, then pin "Make this friendlier" on a heading.
- Good: Within seconds the pin turns to Claude Code, in its colour and name, without any chat open. Its question comes to the pin; your answer goes back to the same agent, which finishes and turns the pin grey. Claude Code has no shell or file tools there; an agent started with its own command (`--agent-command`) that wants a tool outside the editor's asks "Allow …?" on the pin first, and only a yes lets it. Disconnect MCP ends the helper and its agents. No toast or explainer (S1, S4).
- Files: `src/agent-prompts.ts`
- Phone: no
- Spec: none
- Steps: none yet (needs the helper published and running)

### F-agent-15 Undo an agent's change from its name chip
- Try: Ask a connected agent to say where it works (working_here) on the hero and change its heading, with no pin. Choose Undo on its name chip on the page. Then press Ctrl+Z. Type in the heading and choose the chip's Undo again.
- Good: The chip on the agent's outline reads "Copy editor  Undo" once it changed that page. Undo puts the page back as it was before the agent's latest change there, as one step of its own, and then reads Undone (disabled), with no toast and nothing selected on the page. Ctrl+Z brings the change back and the chip offers Undo again. It offers only a change that wrote this page: one the agent made to another page waits on that page. Undo works by click, or from the keyboard (Tab reaches it, Enter or Space presses it, with a focus ring, and the focus stays on it), and on a phone its press target is 44 px tall. A right-click or a drag from it does nothing to the page. Once you typed in that section, the chip says in plain words why nothing was undone ("This page changed since Copy editor's change. Nothing was undone."), the chip growing upward (under the section when there is no room above) so it stays off the section, the edit bar and the section's "+". If the agent changed the page again since the chip offered its change, nothing is undone and the chip offers the newer one. The chip shows only while the agent is at work there, and Undo only while this tab keeps its change (not after a reload). Undo works the same as a done pin's (F-agent-13). Light and dark (S1, S3, S4).
- Files: `src/agent-changes.ts`, `src/agent-site-host.ts`, `src/agent-presence.ts`, `src/components/native-preview.ts`, `src/components/native-preview-runtime.js`, `src/workspace-mount.ts`
- Phone: yes
- Spec: `tests/native-save/native-agent-chip-undo.spec.ts`
- Steps: none yet (needs a connected agent)

## Inbox

### F-inbox-01 The Inbox in the top bar
- Try: At 1280 px look between History and Publish, then click the tray button. Press Escape. Do it again on a site where nothing waits.
- Good: A 28 px tray button sits between History and Publish (mock-up 05 v2). While something waits it wears a small orange dot, never a number. Its panel opens under it, headed "Inbox", one row per item: an icon, what needs doing ("Picture without a description") and where ("Home page", "/about/"), with the first row focused. Nothing waiting: no dot, and the panel says "All done" with a check in one line; opened before the pages are read (or, after a switch, the new site's) it says "Checking pages…" and lists nothing. Escape or a click outside closes it and the keyboard goes back to the tray. A repository with no site says "All done". Rows drawn before a switch to another site or branch never act on the new one: the list is checked again. No toast and no explainer text. Light and dark (S1, S3, S4).
- Files: `src/inbox/inbox-host.ts`, `src/inbox/inbox.ts`, `src/inbox/inbox.css`, `src/workspace-shell.ts`, `src/style.css`, `src/screens/*.css`
- Phone: no
- Spec: `tests/native-save/native-inbox.spec.ts`
- Steps: `scripts/agents/shots/features/F-inbox-01.json`

### F-inbox-02 An Inbox item goes to its spot and goes away once fixed
- Try: On a page with a picture that has no alt text, open the Inbox and click "Picture without a description". Write the alt text in the edit bar. Remove a page's title with F2 in Pages, then click its "Page without a title" row.
- Good: Every page of the site is checked, not only the open one, after load and after each change. The picture's row opens its page if needed (also when a Ctrl+click on a link took the canvas to another page), closes the Inbox and selects the picture with the edit bar on its missing alt text; once a description is written the row and the dot go by themselves (no "mark as read"). The title's row opens that page's Page settings. Each picture is listed once per page, as the edit bar judges it, including one shown only through `srcset` or a `<picture>`'s source (with no Decorative); a picture inside a `<template>` the page does not show is not listed. A title's row opens Page settings only if you are still on that site.
- Files: `src/inbox/site-items.ts`, `src/inbox/inbox.ts`, `src/inbox/inbox-item.ts`, `src/site-text-index.ts`
- Phone: yes
- Spec: `tests/native-save/native-inbox.spec.ts`
- Steps: none yet (the real starter has nothing waiting)

### F-inbox-03 Decorative from the Inbox
- Try: Open the Inbox on a site with a picture stored in the site that has no alt text, and choose Decorative on its row. Reload.
- Good: Decorative turns busy while it works, then the row goes and the dot with it. The picture gets `alt=""` on that page and the place's Media record is marked decorative, exactly as Media's own Decorative writes it, as one Undo step; when another use of the same picture on that page has words, only the waiting one is marked and the words stay (one press per waiting use). A change to the page since its row was drawn is never overwritten; after a reload it stays done. A picture from another address, or whose file the site does not hold, offers no Decorative. Pressed just before you switch site or branch, it changes nothing and says so.
- Files: `src/inbox/inbox.ts`, `src/page-builder/media-workspace.ts`
- Phone: yes
- Spec: `tests/native-save/native-inbox.spec.ts`
- Steps: none yet (the real starter has nothing waiting)

### F-inbox-04 Dots in Pages and Media
- Try: With something waiting in the Inbox, open Pages, then Media.
- Good: The page with something waiting wears a small orange dot on its page icon's corner in Pages (never cut off with a long name), and a picture with no description wears one on its Media tile; the dots go when the Inbox item does.
- Files: `src/inbox/inbox.ts`, `src/inbox/inbox.css`, `src/page-builder/media-workspace.ts`
- Phone: yes
- Spec: `tests/native-save/native-inbox.spec.ts`
- Steps: none yet (the real starter has nothing waiting)

### F-inbox-05 The Inbox on a phone
- Try: At 390 px, with something waiting, look at the bar, open the Menu, close it and tap the bar's Inbox button.
- Good: The tray button stays on the phone's one-row bar as a 44 px target with the orange dot, as in the approved sketch (TOOLS-188); the Menu button has no dot and the Menu no Inbox row. Tapping the tray opens the Inbox panel within the screen, its rows and Decorative 44 px targets (U6); closing it brings the keyboard back to the tray.
- Files: `src/style.css`, `src/screens/*.css`, `src/inbox/inbox.css`, `src/components/top-bar-phone.ts`, `src/components/top-bar-menu-rules.ts`
- Phone: yes
- Spec: `tests/native-save/native-inbox.spec.ts`
- Steps: none yet (phone only; a feature try also runs at 1280 px, where the Menu is not shown)

### F-inbox-06 Links, headings and videos in the Inbox
- Try: On a site where Home has a link that only says "click here", a link that is only an icon, a heading that skips a level (H2 to H4) and a video without subtitles, open the Inbox. Click each row; then choose Use H3 on the heading's row and No speech on the video's.
- Good: Each is one row with its icon, what needs doing ("Link without a name", "Link that only says “click here”", "Heading skips a level", "Video without subtitles") and where. Its actions sit on a strip under the row, inside the panel at 340 px: Fix with AI on the links, the edit bar's one-press Use H3 on the heading (no AI there), No speech on the video (no AI there). A row goes to its spot like any other, with the edit bar on what is missing. Use H3 and No speech turn busy, then the row goes by itself; each is one Undo step. What a page may give into a shared part's slot (a slot's fallback, or a link around a slot) is not listed in the part, nor yet on the pages. No toast. Light and dark (S1, S3, S4).
- Files: `src/inbox/site-items.ts`, `src/inbox/inbox.ts`, `src/inbox/inbox.css`, `src/inbox/inbox-item.ts`, `src/inbox/inbox-fixes.ts`
- Phone: yes
- Spec: `tests/native-save/native-inbox.spec.ts`
- Steps: `scripts/agents/shots/features/F-inbox-06.json`

### F-inbox-07 Fix with AI, Fix all with AI and shared parts in the Inbox
- Try: With a picture without a description inside the shared header, open the Inbox and click its row. With no agent connected, look at Fix with AI and Fix all with AI. Connect an agent (Connect to MCP), choose Fix with AI on a picture, change the words, Accept. Then choose Fix all with AI and Accept all.
- Good: The shared part's row reads "Site header · changes N pages" in the component violet; its click opens the header in Edit component mode on a page that uses it, the note "Site header is a shared part. A change here shows on all N pages that use it." in its bar, and the picture selected with its Alt text missing. With no agent connected, each Fix with AI and Fix all with AI says so on itself, greyed (the row still goes to its spot to fix it by hand). With an agent: the button reads Thinking… while the agent is asked (one request per row through the agent channel, its pin let go once answered); the suggestion shows in the row in a field to change, with Accept ("Accept on N pages" in a shared part) and Not now; nothing changes until Accept, which writes the words as one Undo step and reads Accepted until the row goes. A suggestion that fails says "No suggestion · Try again" on its button. Fix all with AI asks for every picture and link at once; then it becomes Accept all, saying how many pages all of them change ("Accept all on 3 pages"); empty or still vague words are refused on their row. No toast. Light and dark (S1, S3, S4).
- Files: `src/inbox/inbox.ts`, `src/inbox/inbox.css`, `src/inbox/inbox-fixes.ts`, `src/inbox/inbox-agent.ts`, `src/agent-replies.ts`, `src/agent-menu-host.ts`
- Phone: yes
- Spec: `tests/native-save/native-inbox.spec.ts`, `tests/native-save/native-inbox-ai.spec.ts`
- Steps: `scripts/agents/shots/features/F-inbox-07.json`

## Command palette

### F-palette-01 Go to a page or file
- Try: Press Ctrl+K and type a page name or URL; press Ctrl+P for a file.
- Good: It opens; Escape closes back to where focus was.
- Files: `src/components/command-palette.ts`, `src/controllers/command-palette-controller.ts`, `src/page-builder/palette-search.ts`
- Phone: no
- Spec: `tests/native-save/native-palette.spec.ts`
- Steps: `scripts/agents/shots/features/F-palette-01.json`

### F-palette-02 Actions on the selection
- Try: Select a section, open the palette and run Duplicate or add a component.
- Good: The action works as from the bar, one Undo step (B4).
- Files: `src/page-builder/palette.ts`, `src/page-builder/palette-catalog.ts`, `src/page-builder/commands.ts`
- Phone: no
- Spec: `tests/native-save/native-palette-elements.spec.ts`
- Steps: `scripts/agents/shots/features/F-palette-02.json`

### F-palette-03 New page from the palette
- Try: Run New page from the palette.
- Good: A new page is made in the Pages tree, as from + New, with focus kept.
- Files: `src/page-builder/palette-catalog.ts`
- Phone: no
- Spec: `tests/native-save/native-palette.spec.ts`
- Steps: `scripts/agents/shots/features/F-palette-03.json`

### F-palette-04 Keyboard shortcuts sheet
- Try: Press ? outside a text field.
- Good: Every keyboard shortcut in one sheet; ? typed in a field stays text.
- Files: `src/components/shortcut-sheet.ts`
- Phone: no
- Spec: `tests/native-save/native-palette.spec.ts`
- Steps: `scripts/agents/shots/features/F-palette-04.json`

## Phone layout

### F-phone-01 Phone sheet
- Try: At 390 px pull up Page structure and code from the bottom, then fold it.
- Good: The page takes most of the screen; the sheet opens and folds by tap or drag and remembers its height (U4). Pages, Files and Media hide the whole handle until the explorer closes.
- Files: `src/components/phone-sheet.ts`, `src/components/phone-sheet.css`, `src/components/phone-sheet-rules.ts`, `src/components/phone-sheet-handle.css`
- Phone: yes
- Spec: `tests/native-save/native-phone-sheet.spec.ts`
- Steps: none yet (the try also runs at 1280, where there is no phone sheet)

### F-phone-02 Selection stays clear of the bar
- Try: On a phone select a picture low on the page.
- Good: It scrolls clear of the bar and stays fully visible (U5).
- Files: `src/components/edit-bar-placement.ts`, `src/components/phone-sheet.ts`
- Phone: yes
- Spec: `tests/native-save/native-phone-sheet.spec.ts`
- Steps: `scripts/agents/shots/features/F-phone-02.json`

### F-phone-03 Phone top bar, its Menu and the explorer
- Try: On a phone tap the site and page name to open Pages; tap Menu and use its rows (Pages, Add a block, Page structure, Code, Screen size, History, Share a preview link, Site settings, Switch site).
- Good: One 44 px row (the site and page name, Undo, Publish, Menu) and nothing else above the page: no block rail or canvas bar rows. The Menu is a bottom sheet over a dimmed page; a tap outside, Escape or the grabber closes it; each row does what its control does on a wide screen, Screen size shows the pressed size and stays open. A long project name or page title wraps in the Menu's heading, the Pages row cuts a long title short but keeps its arrow whole, and at 320 and 390 px and 200% zoom the sheet never runs past the screen. The explorer never covers Publish (Lex's phone layout of 2026-11-11, U4, U5, S4).
- Files: `src/workspace-mount.ts`, `src/style.css`, `src/screens/*.css`, `src/components/top-bar-phone.ts`, `src/components/top-bar-phone.css`, `src/components/top-bar-menu-rules.ts`
- Phone: yes
- Spec: `tests/native-save/native-top-bar.spec.ts`, `tests/native-save/native-explorer-size.spec.ts`, `tests/native-save/native-setup-checklist.spec.ts`
- Steps: none yet (the try also runs at 1280, where there is no phone top bar)

### F-phone-04 Touch without sticky hover
- Try: Tap rows, tiles and menu items on a touch screen.
- Good: Nothing stays lit after a tap; every target is 44 px; the Inbox's fields show words of 16 px or more, so the phone does not zoom in (U6).
- Files: `src/theme.css`, `src/components/row-action-overlay.css`
- Phone: yes
- Spec: `tests/native-save/native-media-touch-contrast.spec.ts`, `tests/native-save/native-setup-checklist.spec.ts`
- Steps: none yet (needs a touch screen; tries use a mouse)

### F-phone-05 Phone on its side
- Try: Turn a phone to landscape.
- Good: The column layout stays, and code hides and comes back within the screen.
- Files: `src/components/phone-sheet-rules.ts`, `src/components/code-resize.ts`
- Phone: yes
- Spec: `tests/native-save/native-phone-sheet.spec.ts`
- Steps: none yet (needs a phone held on its side; tries use 900 px tall windows)

### F-phone-06 Slim top bar on a wide screen
- Try: At 1280 px look along the top bar; open the project menu and the page button. Type in the page's heading, press Ctrl+Z, then press Redo.
- Good: One 44 px row: the project tile (at the bar's own left padding, with no space of its own on the left) and name in 13 px, a thin faint "/", the page button (28 px, a muted caret), then Undo, Redo and History as 28 px buttons 4 px apart, and Publish (28 px) on the right with no divider before Publish (atomic catalogue ticket 66, version B; mock-up 05 v2). Ctrl+Z while typing on the page takes the typing back as the Undo button does: Undo greys out, Redo lights up and brings it back (TOOLS-220).
- Files: `src/workspace-mount.ts`, `src/style.css`, `src/screens/*.css`, `src/components/source-editor.css`, `src/components/native-preview-runtime.js`
- Phone: no
- Spec: `tests/native-save/native-top-bar.spec.ts`
- Steps: none yet (desktop only)

## Design board

### F-catalogue-01 Edit a component's CSS on the design board
- Try: Open the catalogue, choose Sharing row, Row menu or Confirm dialog, edit its CSS, then reset it.
- Good: The selected card title stays readable in light and dark. The CSS section shows the part's own file on the components layer. Edits and deleted rules affect only the live cell, in either theme. Working menus and dialogs keep their frames, while state cells stay unchanged.
- Files: `src/catalogue/board.ts`, `src/catalogue/board.css`, `src/catalogue/frame.ts`, `src/catalogue/parts.ts`, `src/catalogue/component-css.ts`, `src/ui/row-menu/row-menu.css`, `src/ui/dropdown/dropdown.css`, `src/ui/flyout/flyout.css`, `src/ui/share-row/share-row.css`, `src/ui/confirm-dialog/confirm-dialog.css`
- Phone: no
- Spec: `tests/native-save/native-catalogue-board.spec.ts`
- Steps: `scripts/agents/shots/features/F-catalogue-01.json`
