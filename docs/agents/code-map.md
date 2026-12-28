# Code map

Start with the concern, then read its entry symbol. Domain words: [CONTEXT.md](../../CONTEXT.md).
main.ts holds the host's state and builds the hosts and controllers in order, then boots; they receive live ports.
Historical searches: `applyNativeOperation` is gone; use guarded edits and native source transforms below.
For historical src/components.ts searches, start at the Component tools row.
Features a user can notice, with how to try each and the files that make it: [features.md](features.md).
Building or changing UI: read [the parts list](parts.md) first and reuse before new (AGENTS.md); the target shape is [parts-plan.md](parts-plan.md).

## Where things live

Each file is followed by its declared entry symbols. Styles, fixtures, scripts and anonymous test suites use the path itself as the entry.

### Editor UI and editing preview

| Concern | Files and entry symbols |
| --- | --- |
| Workspace mounting and lazy panels | `src/workspace-mount.ts` — `createWorkspaceMount`, `mountWorkspace`, `closeWorkspace`, `showDirectory`, `setupScope` (the workspace's markup and controls, closing it before sign-in, a folder's summary, the checklist's scope key); `src/main.ts` — `workspace`, `lazyLoaders`; `src/lazy-loaders.ts` — `createLazyLoaders` (the modules loaded on first use: the confirm dialog, History, the media picker and workspace, setup's actions and panels, the spotlight, the agent menu, the settings and the agent's site); `src/lazy-module.ts` — `lazyModule`; `src/app-store.ts` — `createAppStore` |
| Top bar (slim, one row) and the phone Menu | `src/workspace-mount.ts` — `mountWorkspace` (the bar's markup; its phone half loads on the first phone-wide window); `src/components/top-bar-phone.ts` — `mountTopBarPhone` (the Menu's bottom sheet, the project name on the page button, the pull-up sheet's loader); `src/components/top-bar-menu-rules.ts` — `menuRows` |
| Inbox (tray, panel, items, dots) | `src/inbox/inbox-host.ts` — `createInbox` (the boot half: rechecks after each change, loads the rest on the first check or opening); `src/inbox/inbox.ts` — `createInboxList` (the panel, the dots in Pages and Media, Decorative); `src/inbox/inbox-go.ts` — `goTo` (going to an item's spot: its element, a page's details, a shared part's Edit component mode); `src/inbox/site-items.ts` — `siteItems` (a picture without a description, a page without a title, a link with no name or vague words, a skipped heading, a video without subtitles, on pages and in shared parts, TOOLS-253); `src/inbox/inbox-fixes.ts` — `createInboxFixes`, `fixEdits` (Fix with AI and Fix all with AI: suggest, edit, Accept and Accept all; the markup each fix writes); `src/inbox/inbox-agent.ts` — `createInboxAgent` (a suggestion asked of the connected agent as a request, its reply's words; `src/agent-replies.ts` — `watchReplies`, `tellReplies`); `src/inbox/inbox-item.ts` — `InboxItem`; `src/main.ts` — `inbox` |
| Source editor, drafts and Undo/Redo | `src/components/source-editor.ts` — `mountSourceEditor`; `src/draft-store.ts` — `createDraftStore`; `src/drafts.ts` — `draftStore` (the one owner of saved drafts: every write carries a change record and the newest change wins, `writeNewest`; an agent's transaction reaches drafts only through `draftRecordsIn`; another tab's change reaches this tab's saved drafts when the store reads it again, while an open editor follows other tabs through its live room); `src/drafts-recovery.ts` — `recoverDrafts` (legacy migration, damaged records and retained-copy cleanup, loaded on demand through `src/main.ts`) |
| Monaco loading and code panes | `src/controllers/code-panes-controller.ts` — `createCodePanesController`; `src/workspace-mount.ts` — `openCodeEditor`, `closeEditor`, `nativeHistorySession` (the code panes' wiring, the file's source editor and its journal); `src/components/code-editor.ts` — `mountCodeEditor` |
| Linked styles, the secondary pane and rule chips | `src/controllers/linked-styles-controller.ts` — `createLinkedStylesController`, `openSecondary`, `linkNativeStyles` |
| Opening a file in the source pane | `src/controllers/source-pane-controller.ts` — `createSourcePaneController`, `openEntry`, `mountSource` |
| Pages explorer and page operations | `src/controllers/pages-state.ts` — `createPagesState`, `pageLinkSources`, `pageOnBranchHere`; `src/controllers/pages-controller.ts` — `createPagesController`; `src/components/pages-tree.ts` — `createPagesTree`; `src/native-page-moves.ts` — `planPageMove` |
| Pages & files host: trees, explorer tabs, file operations wiring, resync, save wiring; the explorer's lazy Create, row menu, rename and drop | `src/pages-and-files-host.ts` — `createPagesAndFilesHost`, `PagesAndFilesPorts`, `ExplorerHost`; `src/pages-and-files-explorer.ts` — `createExplorerActions` (Create, row menu, rename, drop) |
| Page-builder host: the command palette, component tools' ports, section inserts, block moves and drags, preview selection, the Variant lookup's files, CSS code intelligence, the edit bar and Page Structure controller, a page's title and description, page and site settings and navigation, card grids | `src/page-builder-host.ts` — `createPageBuilderHost`, `PageBuilderHostPorts`, `paletteController`, `mountComponentTools`, `componentPorts`, `nativeSectionChoices`, `nativeAddPoints`, `nativeElementAddPoint`, `insertNativeComponent`, `finishRailTyping`, `blockMoves`, `blockInsertPorts`, `loadBlockDrag`, `loadBlockInsert`, `dragPageBlock`, `structureDrop`, `previewSelection`, `pageStructureController`, `nativeMoveItems`, `nativeVariantFiles`, `nativeCssWorkspace`, `nativeComponentFieldsRevision`, `elementMenuItems`; inside it: `readVariantFiles`, `nearestLink`, `nativeLinkParents`, `nativeInstanceContent`, `nativeNamedDescendant`, `nativePictureSources` |
| Files explorer and file operations | `src/controllers/files-tree-controller.ts` — `createFilesTreeController`; `src/controllers/file-operations-controller.ts` — `createFileOperationsController`; `src/controllers/file-operation-checks.ts` — `createLazyFileOperationsController`; `src/file-changes.ts` — `listChanges` |
| Outside changes folding in (am-33): a commit made elsewhere merged into the open workspace in place, three ways against each draft's starting text, its author's chip | `src/outside-merge.ts` — `foldIn`, `foldFile`, `changedNode` (loaded on first use from `src/pages-and-files-host.ts`; a page typed on together folds into its live room's copy, `src/live-text.ts` `liveFold` (the copy's side in `src/live-text-github.ts`: `fold`, `enter`, `settle`), ticket am-59: GitHub's versions as edges in `src/live-versions.ts`, GitHub's history of the file in `src/live-github.ts`, a save from the room named in its commit's Live-Copy line, `shared/live-copy.ts`, noted through `src/live-saves.ts`); `src/text-merge.ts` — `mergeText`; `src/agent-presence.ts` `visit`; `src/components/source-editor.ts` `sourceMoved` |
| Save to GitHub and change status UI | `src/controllers/save-publish-controller.ts` — `createSavePublishController`; `src/components/publish-menu.ts` — `createPublishMenu`; `src/save-run.ts` — `saveRun`, `runSave`, `stillPicked` (one save per account, repository and branch, read by every open menu and held as a Web Lock for other tabs; the files fixed at the click); `src/send-uploads.ts` — `sendUploads` (loaded by a save that holds uploads); `src/first-save.ts` — `saveFirst` (loaded by the first save to an empty repository); `src/account-writes.ts` — `forAccount`, `AccountChanged` (a write names the account shown, `shared/account.ts`); `src/deploy-status.ts` — `setDeployStatus`; `src/save-authors.ts` — `saveAuthors` (who else changed each file, kept in IndexedDB by draft key, named in the commit and settled by the save, am-26) |
| History and restoring saved versions | `src/lazy-version-view.ts` (`createLazyVersionView` loads History on first open), `src/version-view.ts` — `createVersionView` (History's wiring, the earlier version on show, its restore); `src/controllers/history-controller.ts` — `createHistoryController`; `src/components/commit-history.ts` — `createCommitHistory` |
| Status, notices and GitHub reads | `src/github-reads.ts` — `createGitHubReads`, `ApiError`, `NoticeError` (a failure whose notice carries ways on) (#status, the notice bar, `api`, `postApi`; Try again when an open's read gets no answer, its retry from `src/workspace-boot.ts`); `src/read-retry.ts` — `fetchWithReadRetry`, `ReadUnansweredError` (8 s timeout, three retries) |
| Repository opening and first paint | `src/boot-early.ts` with `src/boot-reads.ts` — `startEarlyReads`, `takeEarlyRead`, `takeEarlySnapshot` (the page's own first reads: session, listing, the linked snapshot and the preview runtime, before the editor's script loads; injected by `./vite-preview-runtime.ts` — `previewRuntime`); `src/controllers/boot-controller.ts` — `createBootController`; `src/workspace-boot.ts` — `createWorkspaceBoot` (repository choice, snapshot load, file restore, the remembered boot's guess, the kept copy shown at once and its head checked behind it); `src/warm-copy.ts` — `readWarmCopy`, `writeWarmCopy`, `provenTexts` (TOOLS-242: the site this browser showed last, kept in IndexedDB for a repeat visit; texts used only when they hash to their blob SHA; forgotten at sign-out); `src/repository-list.ts` — `createRepositoryList` (the repository list, its refresh after GitHub's access page, account switching, sign-out; `openWarm`: the kept site opened before the listing, which follows); `src/repository-loading.ts` — `RepositoryIndex`; `src/native-boot.ts` — `nativeShownFiles`; `src/site-loading.ts` — `activateNativeSite` |
| Site loading: the page on show's files and stylesheets, component styles, assets, Download site's files, the file readers, unreadable-file warnings and the top bar's page label | `src/site-loading.ts` — `createSiteLoading`, `SiteLoadingPorts`, `readFile`, `readFiles`, `readBlob`, `readNativeTexts`, `noteNativeUnreadable`, `nativePreviewUnreadable`, `showNativeWarnings`, `updateCurrentPageLabel`, `loadNativeShownFiles`, `loadNativeStyleFiles`, `nativeRouteShownSources`, `loadNativeAssets`, `forgetDraftedAssets`, `loadNativeComponentStyles`, `listRepositoryFiles`, `nativeSiteFiles`, `activateNativeSite` |
| The site's text index, the first-paint wait and Pages titles held while a row is in use | `src/site-text-index.ts` — `createSiteTextIndex`, `SiteTextIndexPorts`, `isNativeTextFile`, `nativeTextIndexScopeKey`, `startNativeTextIndex`, `wantNativeTextIndex`, `nativeTextIndexGate`, `afterNativePaint`, `noteNativePainted`, `flushPendingNativePageTitles`, `ensureNativeTextIndex`, `clearPendingTitles` |
| Login, welcome page and Setup wizard | `src/setup-host.ts` — `createSetupHost`, `renderLogin`, `showWelcome` (the "Where does your site live?" page with its one GitHub card); `src/inbox/inbox-setup.ts` — `createInboxSetup` (the Inbox's Setup rows: Name your site, Connect an agent); `src/controllers/setup-checklist-controller.ts` — `createSetupChecklistController` (what is left of setup, from the repository's state); `src/controllers/setup-entry-controller.ts` — `createSetupEntryController`; `src/components/setup-wizard.ts` — `createSetupWizard`; `src/setup-wizard.ts` — `readWizard` |
| Setup checklist and starting point | `src/setup-host.ts` — `createSetupHost` (checklist state, starting-point and site-name writes, partial start); `src/controllers/setup-checklist-controller.ts` — `createSetupChecklistController`; `shared/starting-point.ts` — `blankSiteFiles`; `src/setup-actions.ts` — `createSetupActions` |
| Settings dialog actions | `src/native-settings.ts` — `createNativeSettings` |
| On-demand palette catalog | `src/page-builder/palette-catalog.ts` — `nativePaletteCommands` |
| Command palette | `src/controllers/command-palette-controller.ts` — `createCommandPaletteController` |
| Editor colours and surfaces; the CSS layers (tokens, elements, components, then the editor's unlayered screen CSS: [the plan](../wayfinder/atomic-catalogue/css-layers-plan.md)) | `src/style.css` (the layer order and screen imports); `src/screens/topbar.css`, `src/screens/workspace.css`, `src/screens/welcome.css`, `src/screens/notices.css`, `src/screens/explorer.css` (unlayered screen rules); `src/theme.css` (tokens layer); `src/elements.css` (elements layer); `src/ui/button/button.css` (the Button component and its --btn- defaults) |
| Parts list, reuse before new, the copy counter and the import direction | `docs/agents/parts.md` (generated: every UI component, read first); `src/ui/badge/part.json` (each part's description, in its own folder with its code, styles and test); `docs/agents/parts.json` (the shared pieces, described by hand); `scripts/agents/parts-list.mjs` — `build`, `uiFiles`, `purpose`; `scripts/agents/copies.mjs` — `scan`, `copiesInScript`, `copiesInStyles`; `scripts/agents/copies.json` (the committed count, which may only go down); `scripts/agents/ui-imports.mjs` — `scan`, `wrongTarget` (nothing in `src/ui/` imports from a screen) |
| The open site's state and effective sources | `src/native-site-runtime.ts` — `createNativeSiteRuntime` (the site, GitHub's layer, its source, text source, files, new drafts, shown paths, a save adopted and reset), `textNow` (a file's text now: the preview's source, and the text source of media text, guarded edits and agent reads), `nativeFiles`; `src/main.ts` — `runtime` |
| Routes and preview updates | `src/site-preview.ts` — `createSitePreview`, `SitePreviewPorts` (a file's route and component, a page's head, the stylesheets pages link, the preview's sources and updates, the page shown after one is gone); `src/page-builder-host.ts` — `refreshNativeRoutes`; `src/main.ts` — `sitePreview`, `updateNativePreviewSources` |
| Status line and Undo | `src/announce.ts` — `createAnnounce` (said in #status only: no toast; `undoAction` for an Undo button in place); `src/ui/done-mark.ts` — a menu button's check after Copy path; `src/main.ts` — `announce` |
| New, uploaded and deleted drafts, opened | `src/draft-views.ts` — `createDraftViews`, `DraftViewsPorts`; `src/main.ts` — `openNewDraft` |
| Browser storage and select options | `src/browser-storage.ts` — `storage`; `src/ui/select-options.ts` — `options` |
| Preview host, selection and edit bar | `src/components/native-preview.ts` — `createNativePreview`; `src/controllers/preview-selection-controller.ts` — `createPreviewSelectionController` |
| Canvas address mapping | `src/components/canvas-path.ts` — `canvasPath` |
| Frame rendering, typing and host messages | `src/components/native-preview-runtime.js` — `apply`, `emit`, `renderPage` |
| Frame protocol validation and freshness | `src/components/preview-protocol.ts` — `FrameMessage`, `HostMessage`, `readFrameMessage`, `FRESHNESS`; `src/components/preview-wire.ts` — `FRAME_SOURCE`, `HOST_SOURCE` |
| Frame message transport and request/reply | `src/components/preview-link.ts` — `createPreviewLink`, `iframeFramePort`; `src/components/preview-frame-state.ts` — `createPreviewFrameState` |
| Edit bar controls and Page Structure | `src/controllers/page-structure-controller.ts` — `createPageStructureController`, `renderNativeEditBar`; `src/components/edit-bar.ts` — `createEditBar`, `EditBarControl`; `src/components/page-structure.ts` — `createPageStructure`; `src/native-text-size.ts` — `textSizeable` (which elements get Text size, on Lex's bar and a guest's); `src/whole-wrapper.ts` — `wholeWrapper` (Bold's state: the one wrapper around all of an element's text); `src/guest-edit-bar.ts` — `createGuestEditBar` (a synced session guest's bar, TOOLS-185; its small picture copies: `src/edit-bar-thumbnails.ts` — `createEditBarThumbnails`); `src/guest-picture-changes.ts` — `createGuestPictureChanges` (the guest bar's picture changes: a dropped or chosen photo, Replace and a crop, each checked after every wait before it is sent, TOOLS-509); `src/guest-text-edits.ts` — `createGuestTextEdits` (the guest text lifecycle: selection and source proofs, typing, formatting and confirmation, TOOLS-451) |
| Agent connection, requests and pins | `src/controllers/agent-controller.ts` — `createAgentController`; `src/agent-host.ts` — `createAgentHost`, `AgentHostPorts` (the agents' seam at startup: the menu's controller, and the commands as read before the agent command path loads); `src/agent-path.ts` — `createAgentPath` (the agent command path, loaded with the agent menu or an Undo of an agent's change); `src/agent-menu-host.ts` — `agentMenuOptions`, `AgentMenuPorts` (the menu's options: the context agents are shown and the files they read); `src/agent-site-host.ts` — `createAgentSiteHost`, `createAgentCommands` (an agent's commands through the editor's own actions, its legacy drafts and reload); `src/agent-site.ts` — `buildAgentContext`, `applySiteCommand`; `src/components/agent-pins.ts` — `createAgentPins`; `src/agent-presence.ts` — `createAgentPresence` (an agent at work on a section: its outline and Page Structure dot, ticket 33; the agents the MCP menu lists and stops, am-12), `src/agent-site.ts` `agentPresenceTarget`; `src/agent-working-here.ts` — `createWorkingHere` (working_here's hold: where an agent says it works, am-14, loaded with the first); `src/agent-picture.ts` — `paintPicture` (screenshot_preview's painter, its own frame script); `src/agent-stops.ts` — `agentStops` (the agents stopped in this browser); `src/agent-changes.ts` — `noteAgentChange`, `discardPlan` (the agent changes this tab keeps for discard_change and a done pin's Undo, am-15; `latestChange`, an agent chip's Undo, am-49) |
| Who someone is: one colour, shown name and initial per person or agent (sweep 2026-11-10 item 3) | `src/participant.ts` — `participants` (the tab's: its agent presence, src/main.ts, and its carets draw from it), `createParticipants` (an agent's, or a caret's, colour, name and initial), `shownName`, `initialOf`, `createColourBook` (the least used of the presence colours, also each guest's in a synced session); used by `src/agent-presence.ts` (outlines, chips, the MCP menu), `src/components/agent-pins.ts` `pinAgent`, `src/components/live-carets.ts` and the guest chips (`src/components/share-menu.ts`, `src/live-guest.ts`) |
| Agent live transport, tools, records and ownership | `src/agent-transport.ts` — `createLiveTransport` (relay socket, handshake, reconnects); `src/agent-tools.ts` — `createAgentTools`; `src/agent-tools-read.ts` — `createAgentReadTools` (reads through `shared/site-files.ts` `SiteFiles`, the runtime's text now first); `src/agent-tools-edit.ts` — `createAgentEditTools`; `src/agent-tools-media.ts` — `createAgentMediaTools`; `src/agent-records.ts` — `indexedDbAgentRecords` (receipts, conversations); `src/agent-owner.ts` — `createAgentOwner` (receiving-tab generation); `src/agent-recovery.ts` — `createAgentRecovery`; `src/agent-watch.ts` — `createRequestTools` (held waits while connected) |
| Catalogue board on the preview editor (atomic catalogue ticket 05): the canvas of parts, cards moved by their titles, the one parts list, frames, forced states, approvals saved through Save to GitHub | `./catalogue.html`; `src/catalogue/main.ts`; `src/catalogue/board.ts` — `startBoard` (the canvas, outline, options panel, camera, search and Approve); `src/catalogue/parts.ts` — `PARTS`, `AREAS`, `untracedLines` (each part drawn by the editor's own function; what it is made of and what does not trace to a part); `src/catalogue/mockups.ts` — `MOCKUPS`; `src/catalogue/plans.ts` — `parsePlans`, `loadPlans`, `isPlan` (the mock-ups page's mock-ups as cards, one area per map, read from the preview build's mockups/board.json; /mockups/ leads to the board opened on them, /mockups/list/ leads there too); `./vite-mockups.ts` — `mockupBoard`, `mockupsRedirect` (the preview build writes that file and the redirect); `src/catalogue/screens.ts` — `SCREENS` (the editor's real workspace in frames at 1280 and 390, from `src/workspace-shell.ts`); `src/catalogue/places.ts` — `snapMove`, `readPlaces`, `writePlaces` (cards dragged by their titles: offsets from the areas' flow, snapping, remembered in this browser); `src/catalogue/frame.ts` — `frameElement`, `startFrame` (inline-document frames for menus, dialogs and widths); `src/catalogue/force-states.ts` — `forceStates`, `forcedSelector` (hover, pressed and focus without a pointer); `src/catalogue/tweak.ts` — `readFields`, `tweakCss`, `changeRequest`, `specificity` (the Tweak section: a part's winning CSS values and theme tokens, edits shown on its live cell only, the change request Send to agent copies); `src/catalogue/tweak-panel.ts` — `tweakSection` (its fields, Reset and Send to agent); `src/catalogue/css-file.ts` — `cssProblem`, `cssChangeRequest` (the CSS section, in place of Tweak for a part with its own component CSS file: what is wrong with an edit, the change request Send to agent copies); `src/catalogue/component-css.ts` — `loadComponentStyles`, `componentText`, `liveRoot` (component files as styles of their own; the live cell's shadow root with the file as edited in place of the board's copy); `src/catalogue/css-panel.ts` — `cssSection` (its code field, Reset and Send to agent); `src/catalogue/approvals.ts` — `saveApproval`, `readApprovals`; `src/catalogue/approvals.json`; `src/catalogue/board.css`; `./vite.config.ts` — `separatePages` (independent guest build, then the catalogue with CATALOGUE=1 in the preview Worker's build command) |

### Shared rules and guarded edits

| Concern | Files and entry symbols |
| --- | --- |
| Native site conventions and page addresses | `shared/native-project.ts` — `resolveNativeProject`; `shared/native-routes.ts` — `deriveNativeRoutes` |
| New page addresses and Make component refusals (Pages tab, Change URL, page builder, agent) | `shared/site-rules.ts` — `pageAddressProblem`, `makeComponentProblem` |
| A file's text now and the new-draft list | `shared/site-overlay.ts` — `effectiveText` (editor, then draft, then GitHub), `newDraftPaths`, `newDrafts`, `isNewDraft` (options in `NewDraftOptions`) |
| Source spelling and element locations | `shared/html-source.ts` — `startTags`; `src/native-source-location.ts` — `locateNativeElementRange` |
| Shared source/DOM tree rules | `src/page-builder/rules/tree.ts` — `RuleView`, `domView`; `src/page-builder/rules/movable.ts` — `movableBlock`, `sealed` |
| Card, items-slot and repeated-item rules | `src/page-builder/rules/cards.ts` — `isItemsSlot`; `src/page-builder/rules/items.ts` — `itemKind`, `repeatedRun` |
| Text, page band and template block boundaries | `src/page-builder/rules/text-level.ts` — `TEXT_LINE_TAGS`, `INLINE_FORMATTING`; `src/page-builder/rules/page-bands.ts` — `isPageHeaderFooter`; `src/page-builder/rules/template-blocks.ts` — `TEMPLATE_BLOCK_TAGS` |
| Canvas gesture decisions | `src/page-builder/rules/canvas-gesture.ts` — `canvasGesture` |
| Variants, tones and CSS imports | `shared/variants.ts` — `componentVariants`, `siteVariants`; `shared/variant-lookup.ts` — `variantLookup`; `shared/tone.ts` — `brandSurface`; `shared/css-imports.ts` — `expandStyleImports` |
| Protected GitHub paths | `shared/protected-paths.ts` — `touchesGithubConfig`, `splitProtectedEdits` |
| Agent command and request contracts | `shared/agent.ts` — `AgentCommand`, `AgentRequest`; `shared/types.ts` — `EditorContext`, `Snapshot` |
| Guarded read proofs and edit plans | `src/guarded-edit.ts` — `createGuardedEdits`, `Reads`, `Planned`; `src/main.ts` — `guardedEdits` |
| Same workspace and load (the editor's guards and its draft and setup scopes; controllers in slice 22) | `src/workspace-session.ts` — `createWorkspaceSession`, `same`, `workspaceKeys`, `githubScope`, `draftScopeOf`, `setupKeyOf`, `holdsDraftScope`; `src/main.ts` — `workspaceSession`, `nextLoad`, `shownScope` |
| Background pages: work finishing on a site, branch or page not shown (invisible multiplayer) | `src/background-page.ts` — `createBackgroundPages`, `openBackgroundFrame`, `pinnedPorts`; `src/controllers/media-pin.ts` — `pinMedia`; `src/background-site.ts` — `backgroundSite` (an agent's page and file commands on a site not shown); `src/agent-site.ts` — `finishAgentTextElsewhere`, `applyStructural` |
| Undo on its own page: a step written away waits for its page | `src/guarded-edit/parked.ts` — `createParkedSteps`, `parkedTransitions`, `parkedStep`; `src/main.ts` — `parkedSteps` |
| Atomic draft commit and Undo/Redo receipts | `src/guarded-edit/commit.ts` — `createCommit`; `src/editor-workspace.ts` — `createEditorWorkspace` |

### Page builder and media manager

| Concern | Files and entry symbols |
| --- | --- |
| Strict source tree and source transforms | `src/page-builder/source-tree.ts` — `parseSource`, `readSource`; `src/page-builder/native-operations.ts` — `nativeMarkupInsertEdit`, `nativeOutline` |
| Block insertion and Add panel | `src/controllers/block-insert-controller.ts` — `createBlockInsertController`; `src/page-builder/block-insert.ts` — `clickTarget`, `blockMarkup`; `src/page-builder/add-panel.ts` — `createAddPanel` |
| Block move, canvas drag and tree drop | `src/page-builder/block-move.ts` — `createBlockMoves`; `src/page-builder/block-drag.ts` — `createBlockDrag`; `src/page-builder/block-drag-session.ts` — `createBlockDragSession`; `src/page-builder/tree-drop.ts` — `createStructureDrop` |
| Component tools and Edit component mode | `src/page-builder/components.ts` — `createComponentTools`; `src/page-builder/component-mode.ts` — `createComponentMode`; `src/page-builder/edit-component-mode.ts` — `createEditComponentMode` |
| Component slots, make, rename and removal plans | `src/page-builder/component-model.ts` — `templateSlots`, `makeComponentPlan`; `src/page-builder/component-plans.ts` — `slotChipPlan`, `makeComponentStep`, `componentRenameStep`, `templateRemovalPlan` |
| Component loader installation | `src/page-builder/component-loader.ts` — `componentLoaderPlan`; `src/page-builder-host.ts` — `nativeComponentLoaderPlan` |
| Cards and linked pages | `src/page-builder/cards.ts` — `createCards` (`src/page-builder-host.ts` — `cards`); `src/page-builder/card-source.ts` — `gridAt` |
| Page details, site settings and navigation | `src/page-builder/site-head.ts` — `withPageField`; `src/page-builder/site-identity.ts` — `readSiteIdentity`; `src/page-builder/site-navigation.ts` — `readNavigation`, `editNavigation`; `src/page-builder-host.ts` — `openNativeSiteSettings`, `openNativePageSettings`, `openNativeNavigation`, `nativeNavigationTarget`, `nativePageMeta`, `writeNativePageMeta` |
| Linked style rules and cascade | `src/styles-index.ts` — `findStyleRulesInSources`; `src/style-cascade.ts` — `resolveSelectedRules`; `src/controllers/linked-styles-controller.ts` — `linkNativeStyles` |
| Source editor CSS and variant suggestions | `src/page-builder/css-intelligence.ts` — `cssVariableCompletion`; `src/page-builder/variant-intelligence.ts` — `variantSuggestions`; `src/page-builder/variant-fields.ts` — `variantFields` |
| Media manager and draft batches | `src/controllers/media-controller.ts` — `createMediaController`; `src/controllers/media-actions.ts` — `createMediaActions`; `src/media-batch.ts` — `applyMediaBatch`; `src/page-builder/media-workspace.ts` — `createMediaWorkspace`; `src/page-builder/media-prepare.ts` — `prepareMediaFile`, `importPreparedMedia`; `src/page-builder/media-files-adding-runs.ts` — `createFilesAdding` (Files adding); `src/page-builder/media-adding-summary.ts` — the shared adding progress; `src/controllers/media-host.ts` — `createMediaHost`, `MediaHostPorts` (the host returns `mediaPorts`, `mediaController`, `nativeImagePaths`, `uploadFilesTo`, `discardUpload`, `readMediaText` and `mediaOrigins`: the media controller's ports and the controller, its usage check, the images an Address suggests, files added from the computer, discarded uploads, media text reads and the site's own origins; it also hands the media batches on to src/media-batch.ts); `src/main.ts` — `media` |
| Improve images plans and row batches | `src/page-builder/improve-images.ts` — `improveImagesPlan`; `src/page-builder/improve-heavy.ts` — `prepareImproveHeavy`, `improveHeavy` |
| Media records, migration and serialization | `shared/media-records.ts` — `parseMediaRecords`, `serializeMediaRecords`, `renameMediaRecord`, `removeMediaRecords` |
| Media descriptions, Decorative and by-agent marks | `src/page-builder/media-descriptions.ts` — `placeDescriptionState`, `descriptionPlaceEdits`, `setMediaPlaceDecorative`, `confirmMediaDescription` |
| Media uploads, optimise and responsive copies | `src/add-upload.ts` — `addUpload`; `src/page-builder/media-prepare.ts` — `prepareMediaFile`; `src/page-builder/media-optimise.ts` — `optimiseMedia` |

### Media

One line per media-* module. Concern-level rows sit in the table above.

#### Shared media rules

| Files and entry symbols | What it does |
| --- | --- |
| `shared/media-kinds.ts` — `mediaKind`, `mimeType`, `extensionsOf` | The one media-kind table: extensions per kind, MIME types and a named subset per caller policy. The only home for extension lists (source guard). |
| `shared/media-records.ts` — `parseMediaRecords` | The media records file: places, descriptions, collections, removed files. |
| `shared/media-records-path.ts` — `MEDIA_RECORDS_PATH` | Where the records file lives. |
| `shared/media-trim.ts` — `validTrim` | Checks a trim (crop, turn, straighten, flip) stays in range. |
| `src/media-batch.ts` — `applyMediaBatch` | The host's atomic staging of a media batch: source receipts, upload rollback, one Undo step. |
| `src/page-builder/media-workspace.ts` — `createMediaWorkspace`, `applyMediaWorkspaceBatch` | The Media workspace behind the controller; prepares each change as one batch. |
| `src/page-builder/media-draft-transaction.ts` — `mediaDraftTransaction` | Captures and stages one change's draft records, source steps and new bytes. |
| `src/page-builder/media-busy-lock.ts` — `createBusyLock` | One change at a time; Close and Cancel always work. |
| `src/page-builder/media-history-home.ts` — `createMediaHistoryHome` | Keeps media Undo steps made while no file is open. |
| `src/page-builder/media-settings.ts` — `mediaAddingSettings` | Adding settings: one quality per kind and Keep original. |
| `src/page-builder/media-storage.ts` — `mediaKindFolder` | The folder per kind and which files need preparation. |
| `src/page-builder/media-limits.ts` — `MEDIA_FILE_CAP_BYTES`, `largeDownloadNote` | Size limits, large-file notes, hidden-details and unsafe SVG checks. |
| `src/page-builder/media-families.ts` — `mediaFamilies` | Groups a main file with its copies, stills and originals. |
| `src/page-builder/media-names.ts` — `suggestMediaName` | Naming rules shared by every rename. |
| `src/page-builder/media-metadata.ts` — `applyMediaMetadata` | Reads and writes descriptions, tags and provenance in the records. |

#### Media pane and picker screens

| Files and entry symbols | What it does |
| --- | --- |
| `src/page-builder/media-picker.ts` — `openMediaPicker`, `mountMediaLibrary` | Opens the picker or mounts the Media pane; the host port types. |
| `src/page-builder/media-library-view.ts` — `createMediaLibraryView` | The library view: state, screens and redraws. |
| `src/page-builder/media-library-shell.ts` — `createMediaLibraryShell` | Its frame: header, One bar, grid, selection bar, sheet, footer. |
| `src/page-builder/media-library-grid.ts` — `drawLibraryGrid` | Draws the tiles. |
| `src/page-builder/media-tile-picture.ts` — `tilePictureUrl` | Picks the small copy a tile shows. |
| `src/page-builder/media-library-filter.ts` — `filterSummary` | Filter's kinds and its summary line. |
| `src/page-builder/media-library-input.ts` — `wireMediaLibraryInput` | Drop, choose and arrow-key input. |
| `src/page-builder/media-library-sheet.ts` — `takeSheet` | The side sheet shared by details, delete and Optimise; stale screens see it moved on. |
| `src/page-builder/media-library-fields.ts` — `field` | Form controls for the sheets. |
| `src/page-builder/media-library-refresh.ts` — `captureDetailForm` | Keeps the selection and an open form across redraws. |
| `src/page-builder/media-library-details.ts` — `showMediaDetail` | File details and the screens it opens. |
| `src/page-builder/media-file-details.ts` — `mediaDetailFacts` | The pure rules behind File details. |
| `src/page-builder/media-library-video.ts` — `mediaDetailParts` | Still picture and Subtitles under a player. |
| `src/page-builder/media-library-online.ts` — `showOnlineVideoDetail` | An online video's details. |
| `src/page-builder/media-library-usage.ts` — `showUsageDialog` | Usage badges and the list of pages using a file. |
| `src/page-builder/media-library-delete.ts` — `confirmMediaDelete` | Delete, with pages that still use the file. |
| `src/page-builder/media-library-replace.ts` — `replaceEverywhere` | Replace everywhere from File details. |
| `src/page-builder/media-replace-rules.ts` — `replaceNotice` | What Replace may choose and what it reports. |
| `src/page-builder/media-replace-prepare.ts` — `prepareMediaReplacement` | Lazy preparation of the chosen replacement. |
| `src/page-builder/media-library-collections.ts` — `showManageCollections` | Collection screens. |
| `src/page-builder/media-collections.ts` — `createMediaCollection` | Collection edits in the records. |
| `src/page-builder/media-collection-choices.ts` — `mediaCollectionNameMessage` | Collection names, sizes and selection actions. |
| `src/page-builder/media-library-adding.ts` — `createMediaAdding` | Adding into the pane under the busy lock. |
| `src/page-builder/media-adding-settings.ts` — `showAddingSettings` | The Adding settings screen. |
| `src/page-builder/media-library-optimise.ts` — `showMediaOptimise` | The Optimise sheet. |
| `src/page-builder/media-library-optimise-rules.ts` — `mediaOptimiseStart` | Its starting choices and import requests. |
| `src/page-builder/media-library-improve.ts` — `showImproveImages` | The Improve images screen. |
| `src/page-builder/media-library-clean-up.ts` — `showCleanUp` | The Clean up screen. |
| `src/page-builder/media-clean-up.ts` — `mediaCleanUpSuggestions` | What Clean up suggests: unused, trimmed, leftover. |
| `src/page-builder/media-clean-up-review.ts` — `sizedSuggestions` | Clean up review words and byte sums. |
| `src/page-builder/media-clean-up-menu.ts` — `cleanUpMenuItem` | Improve images and Clean up items in More. |
| `src/page-builder/media-library-recently-removed.ts` — `showRecentlyRemoved` | The Recently removed screen. |
| `src/page-builder/media-recently-removed.ts` — `removedRows` | Its rows, restore refusals and notices. |
| `src/page-builder/media-library-to-check.ts` — `showToCheck` | The To check screen (agent descriptions to confirm). |
| `src/page-builder/media-adding-settings.css`; `src/page-builder/media-adding-summary.css`; `src/page-builder/media-clean-up-review.css`; `src/page-builder/media-detail.css`; `src/page-builder/media-improve.css`; `src/page-builder/media-picker.css`; `src/page-builder/media-spot-popup.css` | Media styles, one file per screen. |

#### Adding and preparing files

| Files and entry symbols | What it does |
| --- | --- |
| `src/page-builder/media-adding-rules.ts` — `mediaAddingStatus` | One dropped file's way through adding, and the tray's words. |
| `src/page-builder/media-adding-summary.ts` — `createMediaAddingSummary` | The shared adding progress summary. |
| `src/page-builder/media-files-adding.ts` — `addFilesTo` | Files dropped on a Files folder or chosen with Upload files. |
| `src/page-builder/media-files-adding-runs.ts` — `createFilesAdding` | One Files adding run; re-checks its repository after every await. |
| `src/page-builder/media-prepare.ts` — `prepareMediaFile` | Prepares pictures and videos before they are added. |
| `src/page-builder/media-preparation-confirm.ts` — `askToAddWithoutOriginal` | Asks before adding a file unchanged or without its original. |
| `src/page-builder/media-optimise.ts` — `optimiseMedia` | Encodes the main picture and its responsive copies. |
| `src/page-builder/media-encoders.ts` — `createMediaEncoder` | Picks and loads the encoder per format. |
| `src/page-builder/media-codecs.ts` — `loadHeicDecoder` | Worker-only codec loaders. |
| `src/page-builder/media-heic.ts` — `decodeMediaBitmap` | HEIC detection and decoding with a fallback. |
| `src/page-builder/media-png.ts` — `squeezePng` | Lossless PNG squeeze. |
| `src/page-builder/media-svg.ts` — `cleanSvg` | Strips executable content from SVG, keeping the artwork. |
| `src/page-builder/media-image-bytes.ts` — `strippedImageSource` | Strips metadata; detects animation. |
| `src/page-builder/media-originals.ts` — `mediaOriginalPath` | Where originals go and when to keep one. |
| `src/page-builder/media-older-copies.ts` — `makeOlderCopies` | Older-format copies of a picture. |
| `src/page-builder/media-transparency.ts` — `markTransparency` | Detects see-through pixels. |
| `src/page-builder/media-byte-cache.ts` — `createMediaByteCache` | Caches decoded picture bytes. |
| `src/page-builder/media-upload-discard.ts` — `discardUploadDraft` | Discards an unsaved upload and its records. |

#### Placing media on pages

| Files and entry symbols | What it does |
| --- | --- |
| `src/page-builder/media-place.ts` — `placeMediaImage` | The picker's Use, agent placement and the popup's Replace. |
| `src/page-builder/media-place-swap.ts` — `mediaPlaceSwap` | The exact markup swap those share. |
| `src/page-builder/media-insert.ts` — `insertAtPlace` | Add → Media: inserts a file at a place with its kind's markup. |
| `src/page-builder/media-markup.ts` — `mediaPlacement` | Picture markup: sizes, priority, responsive sources. |
| `src/page-builder/media-page-markup.ts` — `mediaPageEdits` | Page-wide picture edits (priority holder, sizes). |
| `src/page-builder/media-attributes.ts` — `mediaAttribute` | Reads attributes from a start tag safely. |
| `src/page-builder/media-descriptions.ts` — `placeDescriptionState` | Descriptions, Decorative and by-agent marks. |
| `src/page-builder/media-spot-rules.ts` — `mediaSpotKind` | What a selected media spot holds. |
| `src/page-builder/media-spot-pick.ts` — `placeSpotVideo` | A picture spot's picker; a video loops silently there. |
| `src/page-builder/media-spot-popup.ts` — `openMediaSpotPopup` | The Media popup for video, audio, downloads and online video. |
| `src/page-builder/media-popup-frame.ts` — `mountMediaPopupFrame` | The window media popups live in. |
| `src/page-builder/media-play.ts` — `createMediaPlay` | The edit bar's Play. |
| `src/page-builder/media-video-place.ts` — `createVideoPlaces` | Looping and Background video, one Undo each. |
| `src/page-builder/media-move-recheck.ts` — `recheckMove` | Re-checks picture sizes after a block move. |

#### Usage, references, rename and removal

| Files and entry symbols | What it does |
| --- | --- |
| `src/page-builder/media-references.ts` — `scanMediaReferences` | Finds every file reference in site text. |
| `src/page-builder/media-mentions.ts` — `mediaMentions` | Raw mentions of media in other text files. |
| `src/page-builder/media-usage.ts` — `mediaUsageRecords` | Usage records per file. |
| `src/page-builder/media-usage-text.ts` — `mediaUsageBadge` | Usage words: used, unused, not checked yet. |
| `src/page-builder/media-origins.ts` — `mediaOwnAddress` | Whether an address is the site's own. |
| `src/page-builder/media-prefix.ts` — `readMediaPrefix` | Reads and proves the site's address prefix. |
| `src/page-builder/media-rename.ts` — `planMediaRename` | Renames a file and rewrites its references and redirects. |
| `src/page-builder/media-file-removal.ts` — `filesRemovalPlan` | Deletes files with their records, undoable together. |

### Worker, test seams and agent scripts

| Concern | Files and entry symbols |
| --- | --- |
| Worker request routing and durable sessions | `worker/routes.ts` — `ROUTES` (each route's sign-in, body limit and whether it is a write to GitHub, which goes out only as the account the tab shows); `worker/app.ts` — `handle`; `worker/index.ts` — `SessionStore` |
| GitHub reads, blobs and saved history (the listing takes every installation GitHub lists to the user, a collaborator's on another person's account too, am-31; creating offers only their own and organisations') | `worker/github.ts` — `GitHub`; `worker/blobs.ts` — `uploadBlob`; `worker/history.ts` — `history`, `restore` |
| Save to GitHub, host publishing and change status | `worker/publish.ts` — `publish`, `commitMessage`; `worker/hosts.ts` — `publishHosts`; `worker/change-status.ts` — `changeStatus`; `shared/hosting.ts` — `pipelineFiles` |
| Owner setup and agent OAuth | `worker/owner-setup.ts` — `configuredApp`; `worker/oauth.ts` — `handleOAuth`; `worker/oauth-registration.ts` — `admitRegistration` |
| Agent MCP tools, grants and requests | `shared/agent-tool-table.ts` — `agentTools` (every agent tool once: route, effect, browser operation, atomic; the union, admission, atomic list, browser registries and MCP registration derive from it; a new tool is one row plus its executors, checked by `tests/agent-tool-table.test.ts`); `worker/mcp.ts` — `createSiteServer` (registers the table's MCP tools in table order), `handleMcp`; `worker/agent-context.ts` — `createGrant`; `worker/agent-operations.ts` — `agentOperation`; `shared/agent-requests.ts` — `requestOperation` (receiving tab only); `src/agent-watch.ts` — `createRequestTools` (held waits while connected); `src/agent-resume.ts` — `resumeAgents`, `serialReads` (remembered agents come back on; one connections read at a time); `worker/agent-store.ts` — `hubOperation` (grant metadata only; obsolete content routes refuse before DO work) |
| Agent live relay, workspace metadata and disconnect cleanup | `worker/agent-relay.ts` — `AgentRelay`, `relayObjectName` (one relay object per workspace; editor sockets, dispatch, no mailbox); `worker/agent-metadata.ts` — `accountMetadata` (per-workspace connection ledger, 5 connections / 64 KiB); `worker/agent-lifecycle.ts` — `AgentLifecycle`, `AlarmDeadlines` (8-hour permission lifetime, last-editor grace that removes temporary agent data, and combined alarm deadlines) |
| Live rooms (ADR 0003: one room per site, branch and file; locked, store nothing) | `shared/live-room.ts` — `LiveServerMessage`, `LiveClientMessage` (the only plain frames: who is in, public keys and wrapped room keys); `worker/agent-relay.ts` — `LiveRooms`, `liveRoomObjectName` (one instance per repository id and branch, forwards ciphertext unread); `worker/app.ts` — `liveRoomAccess` (editor sign-in or agent connection; a synced session's guests by its own route, below); `src/live-room.ts` — `openLiveRoom` (room key in memory, or a synced session's from its link, AES-GCM frames, key handover, 30 s presence, the relay's auto-answered ping, reconnect; lazy) |
| Synced sessions: Share to edit and the guest page (slice 30; CONTEXT.md "Synced session") | `src/workspace-shares.ts` — `createWorkspaceShares`, `shareWorkspace` (in the boot code: whether Share to edit shows; the rest loads on the menu's first open, `src/shares-later.ts`); `src/share-control.ts` — `createShareControl` (the menu's state: one session at a time on the page shown); `src/participant.ts` — `shownName`, `initialOf`, `createColourBook` (a guest's name, initial and colour); `src/live-session.ts` — `startSharing`, `readSessionLink` (loaded with the first share; it gives each guest a colour as they join: its link /live?s=…#k=…, minted by the Worker; each render to guests, their typing written as Lex's text change); `src/components/share-menu.ts` — `shareItems`, `editTile` (the Edit together row: its states, guests by initial at its end; the project tile's dot); `src/components/share-row.ts` — `shareRow`, `markTile` (ticket 58: the one-row control both sharing rows use, as Connect to MCP, with the copy icon over its end); `src/components/native-preview.ts` — `mirror` (and the guests' typing, written as Lex's text change); `src/live-guest.ts` (the guest page, served from live.html: a name, then the preview frame and the live room only; its content goes to Lex's tab only, TOOLS-385); `src/guest-asks.ts` — `createGuestAsks` (a guest's numbered questions to Lex's tab; a change waits from the last upload part his tab said arrived); `src/live-session-carets.ts` — `startSessionCarets` (TOOLS-219: guests' carets read in Lex's file and drawn with the room's through `src/session-carets.ts`; Lex's, the room's and the guests' sent to the guest pages); `src/components/guest-carets.ts` — `createGuestCarets` (the carets over a guest's frame); `src/components/preview-frame-doc.ts` — `runtimeDoc` (the frame document both use); `worker/app.ts` — `route` (/api/live/share mints and holds a session, /api/live/guest), `liveSessionKeys` (the token's tag and the sharing tab's proof); `worker/agent-relay.ts` — `liveSessionObjectName` (each session its own relay instance and room; guests join only while the sharing tab is in) |
| Preview links: Share preview and the visitor's page (slice 35; CONTEXT.md "Preview link") | `shared/preview-link.ts` — `resolvePreviewPath`, `readPreviewPath`, `HostMessage`, `VisitorMessage` (the link /s/<site>-<token>/#k=…, how a static host answers a path, hidden files left out, the room's messages); `src/workspace-shares.ts` — `createWorkspaceShares` (Share to edit and Share preview built together for main.ts); `src/preview-share.ts` — `createPreviewShare` (the menu's port in the boot code; the rest loads 3 s after the first paint through `src/shares-later.ts`); `src/preview-control.ts` — `createPreviewControl` (the menu's state; the link and its key kept in this browser per sign-in, repository and branch; served whenever that site shows); `src/preview-serve.ts` — `servePreview` (each file a visitor asks for, from the site as last saved as site loading gives it, addressed to whoever asked, a new version once one changed, compared by git blob id, or once the tab took up another save); `src/preview-visitor.ts` — `createPreviewVisitor` (the visitor's side of the room without a browser: which of Lex's tabs it follows, the one that took up a save last, the files held, when the page is drawn again; tests/preview-room-converge.test.ts); `src/components/preview-menu.ts` — `previewItems`, `previewTile` (the Preview link row: making, waiting, "N watching", reconnecting, pressed again to turn off; the project tile's dot); `src/live-wire.ts` — `sessionWire` (the room's message wire, shared with synced sessions); `src/preview-visit.ts` (the visitor's page, served from preview-visit.html on the preview Worker's address: the room, the site's frame drawn again behind itself, "Not running"); `worker/preview-host.ts` — `previewHost`, `previewServiceWorker` (the preview Worker, entered at worker/preview-entry.ts from wrangler.preview-host.jsonc: noindex, no cookies, the room through the EDITOR binding; the service worker answering a link's site and its root-relative files); `worker/app.ts` — `previewRoute` (/api/live/preview mints and serves a link, /api/live/visit, /api/live/preview/off); `worker/agent-relay.ts` — `livePreviewObjectName` (each link its own relay instance; visitors join only while Lex's tab serves it) |
| The open file's shared copy (ADR 0003: Yjs on the plain source, drafts follow it) | `src/live-text.ts` — `startLiveText`; inside it: `shareFile` (on for every signed-in tab since am-31, so collaborators meet with no link; the open file joins its live room after the first paint; Yjs loads once another tab is there, or an agent writes while the tab is alone (TOOLS-219: its caret is drawn then); the starting text under ids from the blob sha and the draft; catch-up from a tab online; `LiveText` its name-tag Undo of one author's latest change, am-24) (the copy itself: `src/live-text-copy.ts` `makeCopy`, frames, catch-up and `begin`; one module per job since TOOLS-330: `src/live-text-kept.ts` the kept copy and the save record, `src/live-text-github.ts` changes from GitHub, `src/live-text-drafts.ts` the own copy, adopted drafts and `carryIn`, `src/live-text-carets.ts` carets and who wrote what; what they share in `src/live-text-shared.ts`); `src/live-author.ts` — `writeAs`, `liveAuthor` (an agent's change written into the drafts joins the copy under the agent's own Yjs client id, am-25); `src/page-builder/components.ts` — `startLiveText` (started once with the first component tools, after the first paint) |
| Others' carets in the code pane and on the page (am-22, am-23); page typing letter by letter | `src/components/caret-flag.ts` — `caretFlag`, `placeTag` (the caret's tag, drawn by the editor and a guest's page); `src/components/live-carets.ts` — `startCarets` (loaded with Yjs or with a synced session; code panes through `src/components/source-editor.ts` `showCaretPane`, the page through `src/components/page-caret-port.ts` `showPageCarets`); `src/native-source-location.ts` — `sourceOffsetOfText`, `textPointAt` (a caret's text offset on the page to the file and back); `src/components/native-preview-runtime.js` — `commitEditing` (each letter a text-edit message, numbered; renders whose typed number lags keep the text typed in), `flushCaret`, `flushCaretRects`; `src/controllers/page-structure-controller.ts` — `nativeTextSourceEdit` (a typed change moved past someone else's) |
| Per-person Undo over a shared copy (am-24) | `src/shared-undo.ts` — `rebaseHistory`, `rebaseChanges` (someone else's change moves this tab's Undo and Redo steps past it instead of clearing them; loaded with live text); `src/draft-store.ts` — `HistoryAccess` (the history it is handed) |
| The helper (pins start the user's own agent, ticket am-16) | `helper/` — its own npm package (@techiesreviews/editor-helper), outside the editor bundle: `helper/src/helper.ts` — `runHelper` (the pin loop, an MCP client of the editor's MCP endpoint); `helper/src/acp.ts` — `acpConnection` (ACP over the agent's stdio); `helper/src/agents.ts` — `AGENT_COMMANDS`, `toolAllowed`, `sessionMeta` (the allowed-tools list); `helper/src/launch.ts` — `launchAgent`; `helper/src/token.ts` — `readToken` (the token file, TOOLS-270); `src/agent-prompts.ts` — `helperCommand`, `helperTokenSave` |
| Starting point fetch and first commit | `worker/starter.ts` — `starterProvider`; `worker/first-commit.ts` — `commitStartingPoint` |
| Native-save server: real Worker, fake GitHub and sessions | `tests/native-save/server.ts` — `githubFetch`, `buildInitialGit`, `env`; `tests/native-save/fixture-contract.ts` — `fixtureKind` |
| Native-save draft and save helpers | `tests/native-save/drafts.ts` — `storedDrafts`, `effectiveSource`; `tests/native-save/publish.ts` — `showPublish` |
| Native-save site fixtures | `fixtures/native-starter/`; `fixtures/native-routing/`; `fixtures/native-conventions/`; `fixtures/native-cards/`; `fixtures/native-variants/`; `fixtures/cascade/` |
| Guarded edit, frame, cards and source-tree fakes | `tests/fakes/memory-workspace.ts` — `createMemoryWorkspace`; `tests/fakes/fake-frame.ts` — `createFakeFrame`; `tests/fakes/cards-fixture.ts` — `cardsFixture`; `tests/fakes/source-tree-contract.ts` — `contractCases` |
| Frame transport and shared-rule guards | `tests/frame-guard.test.ts` |
| Block move orchestration guard | `tests/block-move-guard.test.ts` |
| Edit component mode ownership guard | `tests/component-mode-guard.test.ts` |
| Card source-tree read guard | `tests/card-tree-guard.test.ts` |
| Focused ports, exclusive timing and suite shards | `scripts/agents/port.sh`; `scripts/agents/timing.sh`; `scripts/agents/full-suite.sh`; `scripts/agents/suite-summary.mjs` |
| Cold-load measurement and worktrees | `scripts/agents/cold.sh`; `scripts/agents/worktree.sh` (forwards to the kit's) |
| Agent kit: launchers, own commands and forwarders (the shared kit lives in the agent-kit repo, checked out at ~/Projects/agent-kit; machine copy in ~/.local/share/agent-kit/current) | `scripts/agents/kit` (launcher); `scripts/agents/hooks/run.sh` (hook launcher); `scripts/agents/project.d/` (this project's own commands: specs, shots, size, preview); `scripts/agents/kit-home.mjs` — `kitHomeFolder`, `kitLibrary`, `kitLibraryOrExit`; `scripts/agents/tickets.mjs`, `scripts/agents/agent.sh`, `scripts/agents/unit.sh`, `scripts/agents/worktrees.sh` (each forwards to the kit's own); `scripts/agents/kit.json` (settings) |
| Kitchen rulebook, printed by kit rulebook | the shared part, docs/kitchen.md in the agent-kit repo; `docs/agents/kitchen-extras.md` (this editor's extras); `docs/agents/kitchen.md` (pointer) |
| Shared browser scenarios (specs and kit shots) | `tests/support/scenarios.ts` — `openEditor`, `openMedia`, `pickPicture`, `switchSiteMidUpload` |
| Await-race helper for async writers | `tests/support/await-race.ts` — `forEachAwait` |

## src/main.ts sections

Ranges are approximate navigation hints, measured in this worktree; search the symbols after edits.

| Section, in source order | Approximate lines | Key functions / wiring |
| --- | --- | --- |
| Imports, host handles, the status line (src/announce.ts), GitHub reads, session, the native site runtime's ports | 1–100 | announce, api, workspaceSession, nextLoad, runtime |
| Site preview ports (src/site-preview.ts), site loading and text index ports (src/site-loading.ts, src/site-text-index.ts), chunk recovery | 101–146 | sitePreview, updateNativePreviewSources, createSiteLoading, createSiteTextIndex, stampOf |
| Lazy loader ports (src/lazy-loaders.ts) | 147–168 | lazyLoaders, loadSiteSettings, loadMedia, loadSetupActions |
| Component tools handle, guarded edit adapter and parked steps | 169–220 | componentTools, nativeMountListener, editorWorkspace, guardedEdits, parkedSteps |
| Page-builder host ports (src/page-builder-host.ts: palette, component tools, inserts, block moves and drags, preview selection, Variant files, CSS workspace, Page Structure controller, page meta and settings, card grids) | 221–245 | pageBuilder, blockMoves, previewSelection, pageStructureController |
| History wiring (src/lazy-version-view.ts, src/version-view.ts), linked styles (src/controllers/linked-styles-controller.ts), repository index, preview handles and draft scope | 246–283 | versions, linkedStyles, repositoryIndex, findEntry, nativePreview, draftScope |
| Media host ports (src/controllers/media-host.ts) | 284–295 | media, mediaController, mediaPorts, readMediaText |
| Leaving the site, current page and session state | 296–326 | deactivateNative, setCurrentPage, info, fileGeneration |
| Setup host ports (src/setup-host.ts), draft views (src/draft-views.ts) | 327–355 | setup, imagesSignature, openNewDraft, showDeletedFile |
| Pages & files and workspace host ports (src/pages-and-files-host.ts, src/workspace-mount.ts) | 356–401 | pagesAndFiles, pagesController, savePublish, workspace, mountWorkspace, setupScope |
| Source pane ports (src/controllers/source-pane-controller.ts) | 402–422 | sourcePane, openEntry, mountSource, updateAgentContext |
| Agent host ports (src/agent-host.ts; the command path, src/agent-path.ts, loads with the menu) | 435–446 | agentCommands, agentController |
| Workspace boot and repository list ports (src/workspace-boot.ts, src/repository-list.ts) | 447–484 | workspaceBoot, restoreFile, loadSnapshot, loadRepositories, disconnect |
| Draft baseline, boot ports and startup | 485–535 | boot, renderLogin("loading"), workspaceBoot.startGuess |

## Main entry points

Frequently used names in src/main.ts (26): its own top-level functions and constants, and the host members it destructures (the host's file in brackets). Descriptions stay within ten words.

| Symbol | Purpose |
| --- | --- |
| `appStore` | Holds reactive repository, snapshot, file and selection state. |
| `lazyLoaders` | Modules loaded on first use, retried after failures (lazy-loaders.ts). |
| `mountWorkspace` | Mounts editor DOM and controls (`workspace`, workspace-mount.ts). |
| `pageBuilder` | Page builder host, handed whole to the workspace (page-builder-host.ts). |
| `guardedEdits` | Runs proved edits as one undoable transaction. |
| `draftScope` | Identifies the current account, repository and branch. |
| `setupScope` | Current account/repository/branch key (`workspace`, workspace-mount.ts). |
| `nativeModeActive` | Reports whether a native site is active (site-preview.ts). |
| `runtime` | Owns the open site: sources, files, reset (native-site-runtime.ts). |
| `nativePageStyles` | Lists the shown page's stylesheets with imports (site-preview.ts). |
| `updateNativePreviewSources` | Updates preview sources; loads media, styles, templates (site-preview.ts). |
| `activateNativeSite` | Resolves native conventions, starts the editing preview (site-loading.ts). |
| `textIndex` | Text index and first-paint wait, a shared module (site-text-index.ts). |
| `restoreFile` | Opens a path from drafts or the current snapshot. |
| `loadSnapshot` | Loads a branch snapshot and opens its workspace. |
| `findEntry` | Resolves a repository tree entry, fetching when needed. |
| `readFile` | Reads and caches repository blob text (site-loading.ts). |
| `api` | Reads a typed API response through the receipt helper. |
| `status` | Updates the status line and remembers its last message. |
| `errorMessage` | Converts failures into visible editor notices. |
| `announce` | Says it in #status only (announce.ts). |
| `openNewDraft` | Opens a new, uploaded or moved draft (draft-views.ts). |
| `afterFileChanges` | Refreshes trees, routes, preview, agent (pages-and-files-host.ts). |
| `updateAgentContext` | Tells the agent controller that shared context changed. |
| `pagesController` | Page operations and explorer tabs (pages-and-files-host.ts). |
| `savePublish` | Saving drafts, review and publishing (pages-and-files-host.ts). |

## How to find things fast

Agent script arguments and test fixture groups: [agent-scripts.md](agent-scripts.md), [local-testing.md](local-testing.md).

- Frame message: `rg -n 'link\.on\("|type ===|case "' src/components/native-preview.ts src/components/native-preview-runtime.js`; validate its shape in preview-protocol.ts.
- New edit-bar button: `rg -n 'renderNativeEditBar|kind: "button"|onPress' src/controllers/page-structure-controller.ts src/components/edit-bar.ts`; the controller builds controls, createEditBar renders them.
- Source writes: `rg -n 'edits\.(run|now)|guardedEdits\.(run|now)' src/controllers src/page-builder src/main.ts`; follow the plan into guarded-edit.ts and guarded-edit/commit.ts.
- Main declaration: `rg -n '^function (stampOf|setCurrentPage)\b|^const (guardedEdits|runtime|sitePreview|lazyLoaders)\b' src/main.ts`; read one bounded range around the hit.
- Guard for a concern: `rg -n 'test\(|type Rule|Allowlist' tests/*-guard.test.ts`; test-running recipes live in local-testing.md.

## Staleness

Update this map when moving or renaming an entry. tests/code-map.test.ts checks every backticked path and declared symbol in Where things live and Main entry points, paired in reading order per row. Main entry points always names declarations in src/main.ts. Line ranges are deliberately unchecked.
