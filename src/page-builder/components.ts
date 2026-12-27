import { ApiError } from "../github-reads";
import { componentImageChoices } from "./component-model";
import type { MediaPathPlacement } from "./media-picker";
import { componentRenameStep, madeFiles, madeMessage, makeComponentStep, newComponentStep, slotChipPlan, templateRemovalPlan, type LoaderPlanner, type MadePlanned, type NewPlanned, type RenamePlanned, type SlotChipPlanned } from "./component-plans";
import { STALE_MESSAGE, type GuardedEdits, type Outcome, type RunOptions, type Stamp } from "../guarded-edit";
import { createComponentMode, EnterTimeout, scopeHolds, type Level } from "./component-mode";
import type { ElementMenuTarget } from "../components/element-menu";
import type { MenuItem } from "../components/row-menu";
import type { LiveTextPorts } from "../live-text";
import type { GithubReads } from "../live-github";
import type { AppStore } from "../app-store";
// Components, first class (docs/page-builder/components.md): what the page
// builder does around a component instance, alongside the edit bar and the
// page structure.
//
// - Identity: an instance's name in the edit bar wears the component mark;
//   an element inside an instance gets a chip that selects the instance.
// - Properties: guarded instance slots and attributes live in Structure when
//   the host enables that adapter; the legacy panel remains until then.
// - Edit component: the mode frames the instance in place, its template open
//   in the code pane; the canvas bar says which component is edited, where it
//   is used (Used on, a list of the pages) and holds the way back (Done).
// - Variants: a dropdown per variant and a checkbox per yes/no variant in
//   the edit bar, read from the CSS that can style the instance
//   (shared/variants.ts); past two, behind one Variants button.
// - Make component and Detach: an element of a page becomes a component
//   (any element but <main>, <body>, the page's header and footer, and what
//   is in an instance: makeComponentOffered), an instance becomes plain
//   markup again, each shown before it is done.
//
// Every change is an edit of a site file through the open editor (one undo
// step; typing in a field is one step until the field is left), so the
// code pane shows it as it happens.

import { renameSlotChip } from "../components/slot-chip";
import { slotMenuItems } from "./slot-menu";
import { refuse as showRefusal } from "../components/refusal-note";
import { isButtonBlock } from "./block-fields";
import { nativeElementUrlProblem, placeholderImageCreates } from "./native-elements";
import { nativeComponentFrameSelected } from "./native-component-selection";
import { startTags } from "../../shared/html-source";
import { mountComponentPanelResize } from "./component-panel-resize";
import { mountDropdown } from "../components/dropdown";
import { icon } from "../icons";
import { button, node } from "../ui/dom";
import { iconButton as iconButtonPart } from "../ui/icon-button/icon-button";
import { textButton } from "../ui/text-button/text-button";
import { NATIVE_CONFIG_PATH, nativeSitePrefix, nativePageBody, type NativeSite } from "../../shared/native-project";
import { componentSourceProblem } from "../../shared/site-rules";
import type { NativePreviewSelection } from "../components/native-preview";
import type { CheckboxControl, EditBarControl, EditBarModel, SelectControl } from "../components/edit-bar";
import type { VariantField } from "./variant-fields";
import type { VariantFiles } from "../../shared/variant-lookup";
import { handleChunkLoadFailure } from "../chunk-recovery";
import { elementPathAt, locateNativeElement, locateNativeElementRange, parseMarked, type ElementRange } from "../native-source-location";
import type { InsertPoint } from "../components/insert-controls";
import { componentLabel, nativeInsertEdit } from "../native-insert";
import {
  attributeEdit,
  startTagAttributes,
  parseSource,
  descendants,
  elementText,
  elementTextWrite,
  attributeNameProblem,
  componentUsage,
  detachMarkup,
  fillInsertEdit,
  fillMarkup,
  fillRemoveEdits,
  fixedSlotPaths,
  makeComponentPlan,
  makeComponentOffered,
  makeComponentContainers,
  readInstance,
  slotLabel,
  slotChipState,
  templateStructure,
  templateRoot,
  type TemplateStructureItem,
  slotStates,
  slotTextEdit,
  slotValue,
  tagNameProblem,
  templateSlots,
  usageSummary,
  type Instance,
  type MakeComponentPlan,
  type RangeEdit,
  type SlotState,
  type SlotValue,
  type TemplateSlot,
} from "./component-model";
import { componentIcon, mark, type ComponentMark } from "./component-icon";
import type { EditComponentFrameMode } from "../components/native-preview";
import type { EditComponentMode, SlotChipReport } from "./edit-component-mode";
import "../components/create-dialog.css";

export type { PreparedComponentLoader } from "./component-plans";

type CodeEditor = typeof import("../components/source-editor");

/** Host-bound snapshot for a deferred slot action; never supplied by iframe DOM alone. */
export interface ComponentInstanceSlotTarget {
  pagePath: string;
  pageNode: number[];
  tag: string;
  templatePath: string;
  /** The workspace when the target was taken (deps.edits.stamp()). */
  stamp: Stamp;
  /** Complete file sources, including page markup outside the instance. */
  expectedPageSource: string;
  expectedTemplateSource: string;
  /** The exact active host selection object captured by the adapter. */
  expectedSelection: NativePreviewSelection;
  /** Host proof of unchanged editor model/session/version and repository context. */
  isCurrent(): boolean;
}

export interface ComponentDeps {
  site: () => NativeSite | undefined;
  /** Every page, component and stylesheet's current source. */
  sources: () => Record<string, string>;
  /** `sources()[path]` without reading the other files; `sources` answers when a host leaves it out. */
  source?: (path: string) => string | undefined;
  /** The site's files for its Variant lookup (shared/variant-lookup.ts); late reads refresh the bar. */
  variantFiles: VariantFiles;
  editor: () => CodeEditor | undefined;
  preview: () => { flushPendingUpdate?(): void; selectAfterUpdate(request: { path: string; node: number[] } | undefined): void; selectNode(request: { path: string; node: number[] }): void; editComponent?(mode: EditComponentFrameMode | undefined): void } & Partial<PreviewTextPatch> | undefined;
  /** The file open in the code pane. */
  currentPath: () => string | undefined;
  /** The preview's selection, as the editor last heard it. */
  selection: () => NativePreviewSelection | undefined;
  /** The open file's shared copy (src/live-text.ts, ADR 0003): started once, with the first tools made. */
  live?: Pick<LiveTextPorts, "store" | "openFile" | "scope" | "onPushed"> & {
    /** GitHub's reads, and the workspace's snapshot and GitHub's texts, for GitHub's history of a shared file
     * (src/live-github.ts, ticket am-59). The port is made here, so the boot chunk carries only these references. */
    github?: { api: GithubReads["api"]; app: Pick<AppStore, "repository" | "snapshot">; runtime: { base: { sources: ReadonlyMap<string, string> } } };
  };
  /** Opens a file in the code pane; resolves once it is mounted (true) or not. */
  openFile: (path: string) => Promise<boolean>;
  /** Said in the status line only. */
  announce: (text: string) => void;
  error: (error: unknown) => void;
  /** Images of the repository, as root paths' suggestions. */
  images: () => string[];
  /** The site's sub-folder (`/my-site`), read now; empty at a domain root. */
  prefix: () => string;
  /** The Media picker for `place`; resolves to the chosen file's root path, or undefined on Cancel. */
  chooseImage: (place: string, placement?: MediaPathPlacement) => Promise<string | undefined>;
  /** Pages of the site for a link's address. */
  links: () => { label: string; value: string }[];
  /** A page's name as the Pages tab shows it. */
  pageLabel: (file: string) => string;
  /** The sidebar, whose foot holds the properties panel. */
  panelHost: HTMLElement;
  /** Enable only when the host wires Structure componentSlots. */
  structureFields?: boolean;
  /** Shows the component being edited in the canvas bar, or nothing (`undefined`). */
  canvasComponent: (parts: { tag: string; lead: Element[]; end: Element[] } | undefined) => void;
  /** The code pane's title row, tinted while a template is open in it. */
  codeTitle: HTMLElement;
  /** The page file the preview shows (for Done, back from a template). */
  previewPage: () => string | undefined;
  /** Shows the edit bar again for the current selection (once the variant reader has loaded). */
  refreshBar: () => void;
  refreshStructure?: () => void;
  /**
   * Records `path`'s undo steps in `owner`'s history from its next opening
   * (Edit component mode: the template's edits are steps of the page it was
   * opened on, so Undo there after Done takes them back). Returns the release.
   */
  shareHistory?: (path: string, owner: string) => () => void;
  /** Every file of the site (renaming a component moves its folder). */
  files?: () => string[];
  /** Reads every page, template and stylesheet: resolves to why it could not. */
  index?: () => Promise<string | undefined>;
  /** Plans the component loader a page needs once it shows a component (slice 103; src/main.ts). */
  loaderPlan?: LoaderPlanner;
  /** Guarded edits (src/guarded-edit.ts): every multi-file component change is one of its plans (component-plans.ts). */
  edits: GuardedEdits;
}

/** An instance found for a selection: where it is written and what it holds. */
interface Located {
  path: string;
  source: string;
  /** The instance's element-child indexes in `path`. */
  node: number[];
  range: ElementRange;
  tag: string;
  templatePath: string;
  template: string;
  instance: Instance;
  slots: TemplateSlot[];
  states: Map<string, SlotState>;
  /** The selection is the instance itself, or sits in the slot named here. */
  within?: string;
}

const KIND_LABEL: Record<SlotValue["kind"], string> = { text: "Text", image: "Image", link: "Link", content: "Content" };
const KIND_MARK: Record<SlotValue["kind"], ComponentMark> = { text: "text", image: "image", link: "link", content: "content" };

export type ComponentSlotPart = "text" | "src" | "alt" | "href";
/** The preview's text patch (native-preview.ts): typed text shown ahead of its write, on top of a source the session vouches for. */
export interface PreviewTextPatch {
  patchText(request: { path: string; node: number[] }, text: string, base: string, miss?: () => void): void;
  vouchPatch(path: string, source: string): void;
  endPatch(path: string, finish?: { text: string }): void;
}
export type ComponentAttributeResult = { ok: true } | { error: string; stale?: boolean };
export interface ComponentFieldSession {
  write(value: string): boolean;
  close(): void;
  /** Takes back everything this session wrote (Escape): no change and no undo step remain. False when it could not. */
  cancel(): boolean;
}
/**
 * One edit of a slot as a whole (a row's text and its card's URL or image
 * fields): every write one undo step, which Close keeps and Cancel takes back.
 */
export interface ComponentSlotEditSession {
  /** `part` reads `value` in the source: true when it does (or still holds its first value, untouched). */
  write(part: ComponentSlotPart, value: string): boolean;
  /** The slot's text can show in the page ahead of its write (one element holding text and breaks alone). */
  readonly patchable: boolean;
  /**
   * Shows `text` in the page at once, ahead of its write: false (nothing sent)
   * once the session is closed or stale, or its text was refused. `miss` runs
   * when the page could not take it.
   */
  patch(text: string, miss: () => void): boolean;
  /** The source moved on without this session (Undo, Redo, another edit): it can no longer write. */
  stale(): boolean;
  /** Ends the session, keeping what it wrote. */
  close(): void;
  /** Takes back everything it wrote and shows the first text again: false when it could not (said so). */
  cancel(): boolean;
}
/** An element's own text (not a slot's), edited from its Structure row as a slot's text row is. */
export interface ElementTextModel {
  /** The text as the row's field shows it (line breaks for the element's own `<br>`s when `breaks`). */
  lines: string;
  breaks: boolean;
  /** One session for the row's text, as `openSlotEdit`'s: its writes one undo step. */
  open(): ComponentSlotEditSession | undefined;
}
export interface ComponentStructureModel {
  host: { path: string; node: readonly number[]; tag: string };
  slots: readonly { name: string; label: string; kind: SlotValue["kind"]; value: Readonly<SlotValue>; shown: boolean; filled: boolean; whenEmpty: SlotState["whenEmpty"]; assignedNodes: readonly number[][] }[];
  attributes: readonly { name: string; value: string }[];
  openAttribute(name: string): ComponentFieldSession | undefined;
  addAttribute(name: string, value: string): ComponentAttributeResult;
  openAttributeAdd(): { add(name: string, value: string): ComponentAttributeResult; close(): void } | undefined;
  removeAttribute(name: string): boolean;
  openField(name: string, part: ComponentSlotPart): ComponentFieldSession | undefined;
  /** One session for editing the slot: its text and the card's fields. */
  openSlotEdit(name: string): ComponentSlotEditSession | undefined;
  images: readonly string[];
  links: readonly {label: string; value: string}[];
  /** The Media picker for an image slot: `choose` resolves once Use places the file (or not). */
  openImageChoice(name: string): { choose(): Promise<boolean>; close(): void } | undefined;
  setVisible(name: string, on: boolean): boolean;
  selectSlot(name: string): void;
  opens?: boolean;
  edit(): void;
  disconnect(): void;
}

/** The status line when Edit component mode gave up at its deadline (component-mode.ts). */
const LATE_MODE = `${new EnterTimeout().message} The template's code is open.`;

// Live text loads here, not at boot: these tools come two frames and a beat after the first paint,
// so the boot chunk carries only its ports. Yjs loads later still, once someone else has the file open.
let liveText: Promise<unknown> | undefined;
function startLiveText(live: NonNullable<ComponentDeps["live"]>, error: ComponentDeps["error"]) {
  liveText ??= Promise.all([import("../live-text"), import("../live-github")])
    .then(([module, history]) => {
      const github = live.github;
      return module.startLiveText({ ...live,
        refused: status => error(new ApiError(status, status === 401 ? "Your GitHub session expired. Connect again." : "Live editing stopped. Check your access to this repository.")),
        github: github && history.liveGithub({ api: github.api, repo: () => github.app.repository.value?.full_name,
        snapshot: () => github.app.snapshot.value, base: path => github.runtime.base.sources.get(path) }) });
    })
    .catch(() => { liveText = undefined; });
}

export function createComponentTools(deps: ComponentDeps) {
  if (deps.live) startLiveText(deps.live, deps.error);
  // A refusal: said in #status and shown by `anchor` (the menu button it came from), else by the edit bar.
  const refuse = (reason: string, anchor?: HTMLElement) => { deps.announce(reason); showRefusal(reason, { anchor }); };
  const panel = node("section", "component-panel");
  panel.setAttribute("aria-label", "Component properties");
  panel.hidden = true;
  if (!deps.structureFields) deps.panelHost.append(panel);
  const destroyResize = !deps.structureFields ? mountComponentPanelResize(deps.panelHost, panel) : undefined;
  // The canvas bar while a template is open: the component, Used on, Done.
  const usedOnButton = node("button", "canvas-component__used");
  usedOnButton.type = "button";
  usedOnButton.setAttribute("aria-haspopup", "menu");
  const usedOnLabel = node("span", "canvas-component__used-label");
  const usedOnShort = node("span", "canvas-component__used-short");
  usedOnButton.append(usedOnLabel, usedOnShort, icon("caret-down", 12));
  const usedOn = node("div", "component-menu");
  usedOn.id = "component-used-on";
  usedOn.setAttribute("role", "menu");
  usedOn.setAttribute("aria-label", "Used on");
  document.body.append(usedOn);
  const usedOnDropdown = mountDropdown({ trigger: usedOnButton, panel: usedOn, anchor: "--component-used-on", hoverDelay: 150 });
  // Enter or Space (a click with no pointer) opens it with the focus on its first item;
  // hover and pointer clicks leave the focus where it is.
  usedOnButton.addEventListener("click", (event) => {
    if (event.detail === 0 && usedOnDropdown.isOpen()) usedOn.querySelector<HTMLElement>("[role='menuitem']")?.focus();
  });
  const doneButton = node("button", "canvas-component__done");
  doneButton.type = "button";
  doneButton.setAttribute("aria-label", "Done editing component");
  doneButton.title = "Done";
  doneButton.append(icon("check", 16), node("span", "canvas-component__done-label", "Done"));
  doneButton.addEventListener("click", () => void backToPage());

  const site = () => deps.site();
  // One file's source: the per-row reads below (Page Structure asks them of every row after each letter) use this.
  const sourceOf = (path: string) => deps.source ? deps.source(path) : deps.sources()[path];
  const isComponent = (tag: string) => Boolean(site() && Object.hasOwn(site()!.components, tag));
  const templateOf = (tag: string) => {
    const file = site()?.components[tag];
    return file ? { path: file, source: sourceOf(file) ?? "" } : undefined;
  };
  const tagOfFile = (path: string | undefined) =>
    path && site() ? Object.entries(site()!.components).find(([, file]) => file === path)?.[0] : undefined;
  const pageBody = (html: string) => {
    const { start, end } = nativePageBody(html);
    return html.slice(start, end);
  };
  // Counting reads every page and template; the canvas bar asks again after each
  // change in the editor (several while a file opens), mostly over the same sources.
  let counted: { site: NonNullable<ReturnType<typeof site>>; tag: string; sources: Record<string, string>; found: ReturnType<typeof componentUsage> } | undefined;
  const sameSources = (a: Record<string, string>, b: Record<string, string>) => {
    const keys = Object.keys(a);
    return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && a[key] === b[key]);
  };
  const usage = (tag: string) => {
    const now = site()!, sources = deps.sources();
    if (counted?.site === now && counted.tag === tag && sameSources(counted.sources, sources)) return counted.found;
    const found = componentUsage(now, sources, tag, pageBody);
    counted = { site: now, tag, sources: { ...sources }, found };
    return found;
  };

  // ---- Finding the instance. ----

  // Every Structure row, the bar and the menus ask after each change, over the same bytes (ticket 38):
  // an instance read once per site, page and template source.
  const instances = new Map<string, { site: ReturnType<typeof site>; source: string; found: Omit<Located, "within"> | undefined }>();
  /** The instance written at `node` in `path`, read from the current source. */
  function instanceAt(path: string, nodePath: number[], within?: string): Located | undefined {
    const source = sourceOf(path);
    if (source === undefined || !nodePath.length) return undefined;
    const key = `${path}\n${nodePath.join()}`, known = instances.get(key);
    const fresh = known && known.site === site() && known.source === source && (!known.found || (sourceOf(known.found.templatePath) ?? "") === known.found.template);
    let found = fresh ? known.found : readInstanceAt(path, source, nodePath);
    // A read that found no instance (most rows) is kept too.
    if (!fresh) {
      instances.delete(key);
      instances.set(key, { site: site(), source, found });
      if (instances.size > 2000) instances.delete(instances.keys().next().value!);
    }
    if (!found) return undefined;
    found = { ...found, node: [...nodePath] };
    return within !== undefined ? { ...found, within } : found;
  }
  // A letter typed on the page moves every instance's range but changes at most one's own markup, so what
  // each instance's slots show is kept by its template and markup.
  const slotReads = new Map<string, Pick<Located, "slots" | "states">>();
  function readSlots(template: string, instance: Instance, markup: string) {
    const key = `${template}\0${markup}`;
    let read = slotReads.get(key);
    if (!read) {
      read = { slots: templateSlots(template), states: slotStates(template, instance) };
      slotReads.set(key, read);
      if (slotReads.size > 2000) slotReads.delete(slotReads.keys().next().value!);
    }
    return read;
  }
  function readInstanceAt(path: string, source: string, nodePath: number[]): Omit<Located, "within"> | undefined {
    // The start tag is quick to find, its end is not: most elements are no component.
    const opening = locateNativeElement(source, nodePath);
    if (!opening || !isComponent(opening.name)) return undefined;
    const range = locateNativeElementRange(source, nodePath);
    if (!range?.close || !isComponent(range.tag.name)) return undefined;
    const template = templateOf(range.tag.name)!;
    const instance = readInstance(source, range);
    return {
      path, source, node: [...nodePath], range, tag: range.tag.name,
      templatePath: template.path, template: template.source,
      instance, ...readSlots(template.source, instance, source.slice(range.start, range.end)),
    };
  }

  // The last source parsed for a selection: the bar, the panel and the
  // chip all ask about the same one after each render.
  let parsed: { source: string; root: DocumentFragment } | undefined;
  function parsedRoot(source: string) {
    if (parsed?.source !== source) parsed = { source, root: parseMarked(source).root };
    return parsed.root;
  }

  /** The elements from `source`'s root down to the one at `nodePath`, or nothing when it is not there. */
  function elementChain(source: string, nodePath: readonly number[]): Element[] | undefined {
    const chain: Element[] = [];
    let parent: ParentNode = parsedRoot(source);
    for (const index of nodePath) {
      const child: Element | undefined = parent.children[index];
      if (!child) return undefined;
      chain.push(child);
      parent = child;
    }
    return chain;
  }

  /**
   * The instance a selection is, or sits in as the page's own content
   * (`within` names the slot), in the selection's own file. An element of
   * a template belongs to the component, not to an instance on the page.
   */
  function locate(selection: ElementMenuTarget | undefined, around = false): Located | undefined {
    if (!selection?.path || !selection.node?.length || !site()) return undefined;
    const source = sourceOf(selection.path);
    if (source === undefined) return undefined;
    const chain = elementChain(source, selection.node);
    if (!chain) return undefined;
    // With `around`, the instance the selection sits in, not the selection itself.
    for (let depth = chain.length - (around ? 2 : 1); depth >= 0; depth--) {
      if (!isComponent(chain[depth].localName)) continue;
      const within = depth < chain.length - 1 ? chain[depth + 1].getAttribute("slot") ?? "" : undefined;
      return instanceAt(selection.path, selection.node.slice(0, depth + 1), within);
    }
    return undefined;
  }

  // ---- Edits. ----

  /** Whether `path` is the file open in the editor, where edits go. */
  const editable = (path: string) => deps.currentPath() === path && Boolean(deps.editor()?.isMounted(path));

  /** One change to `path` as one undo step; `next` is selected once the preview shows it. */
  function change(path: string, edits: RangeEdit[], message: string, next?: number[], proof?: Pick<RunOptions, "since" | "guard">) {
    const editor = deps.editor();
    const preview = deps.preview();
    if (!editor || !editable(path)) {
      refuse("Open the page with this instance to change it.");
      return false;
    }
    const source = deps.sources()[path] ?? "";
    // A synthesized image and its missing site file must share a guarded receipt.
    const prefix = deps.prefix();
    if (placeholderImageCreates(deps.edits.peek, edits.map(edit => edit.text).join(""), prefix).length) {
      const since = proof?.since ?? deps.edits.stamp();
      const templates = Object.values(site()?.components ?? {}).map(path => ({ path, source: deps.sources()[path] }));
      void deps.edits.run(r => {
        if (r.source(path) !== source || nativeSitePrefix(r.source(NATIVE_CONFIG_PATH)) !== prefix
          || templates.some(template => r.source(template.path) !== template.source)) return { refuse: STALE_MESSAGE };
        return { edits: new Map([[path, edits]]), creates: placeholderImageCreates(r, edits.map(edit => edit.text).join(""), prefix),
          select: { after: next ? { path, node: next } : undefined }, done: message, undone: `Undid: ${message}` };
      }, { since, anchor: path, guard: proof?.guard }).then(outcome => {
        if (outcome.message) refuse(outcome.message);
        if (outcome.ok) deps.preview()?.flushPendingUpdate?.();
      }).catch(deps.error);
      return true;
    }
    preview?.selectAfterUpdate(next ? { path, node: next } : undefined);
    try {
      editor.replaceActiveRanges(edits.filter((edit) => edit.text !== source.slice(edit.start, edit.end))
        .map((edit) => ({ path, ...edit, expected: source.slice(edit.start, edit.end) })));
      deps.announce(message);
      return true;
    } catch (error) {
      preview?.selectAfterUpdate(undefined);
      deps.error(error);
      return false;
    }
  }

  /** A keystroke's change, grouped with the others into one undo step until the field closes. */
  function live(path: string, edit: RangeEdit, message: string, next: number[]) {
    const editor = deps.editor();
    if (!editor || !editable(path)) return;
    const source = deps.sources()[path] ?? "";
    if (placeholderImageCreates(deps.edits.peek, edit.text, deps.prefix()).length) {
      change(path, [edit], message, next);
      return;
    }
    if (edit.start === edit.end && !edit.text) return;
    deps.preview()?.selectAfterUpdate({ path, node: next });
    try {
      editor.replaceActiveRange({ path, ...edit, expected: source.slice(edit.start, edit.end) }, true);
      deps.announce(message);
    } catch (error) {
      deps.preview()?.selectAfterUpdate(undefined);
      deps.error(error);
    }
  }
  const endTyping = (path: string) => deps.editor()?.closeActiveEditGroup(path);

  // What stays selected after a panel edit: the element selected, unless the
  // edit moved it (a slot filled before it, or its own content taken out),
  // then the instance.
  function keepSelection(at: Located, structural: boolean) {
    const selected = deps.selection();
    if (!structural && selected?.path === at.path && selected.node) return selected.node;
    return at.node;
  }

  // ---- The edit bar. ----

  /** The edit bar's component identity for a selection: the mark on an instance, the chip inside one. */
  function identity(selection: NativePreviewSelection): Pick<EditBarModel, "component" | "context" | "chip"> {
    const out: Pick<EditBarModel, "component" | "context" | "chip"> = {};
    const stamp = deps.edits.stamp();
    const path = deps.currentPath();
    const source = deps.sources()[selection.path];
    const editor = deps.editor();
    const selectionKey = (value: NativePreviewSelection | undefined) => value && JSON.stringify({
      path: value.path, tag: value.tag, node: value.node, selector: value.selector, host: value.host,
    });
    const expectedSelection = selectionKey(selection);
    const guardedEdit = (tag: string, within?: string) => {
      const template = templateOf(tag);
      const templateSource = template && deps.sources()[template.path];
      if (!template || templateSource === undefined) return undefined;
      return () => {
        if (selectionKey(deps.selection()) !== expectedSelection || !stamp.holds() || deps.currentPath() !== path
          || deps.editor() !== editor || deps.sources()[selection.path] !== source
          || !template || templateOf(tag)?.path !== template.path || deps.sources()[template.path] !== templateSource) {
          refuse("This component action is stale. Select the component again to edit its current template.");
          return;
        }
        void editComponent(tag, within);
      };
    };
    if (isComponent(selection.tag)) out.component = { tag: selection.tag, onEdit: guardedEdit(selection.tag),
      open: selection.path === mode.now()?.template };
    // The instance around the selection: in the same file, else (for an
    // element of a template) the instance on the page it renders in.
    const at = locate(selection, true);
    const host = selection.host;
    if (at) {
      const label = componentLabel(at.tag);
      out.context = {
        label,
        title: at.within ? `In the ${slotLabel(at.within).toLowerCase()} slot of ${label}: select the instance` : `Select the ${label} instance`,
        onSelect: () => deps.preview()?.selectNode({ path: at.path, node: at.node }),
      };
    } else if (host && isComponent(host.tag)) {
      const label = componentLabel(host.tag);
      out.context = {
        label,
        title: host.path && host.node ? `Select this ${label} instance` : `Inside the ${label} component`,
        onSelect: () => void selectHost(host),

      };
    }
    // In Edit component mode, a part of the template edited: its slot chip after its name.
    const moded = mode.now();
    const chip = moded && selection.path === moded.template && selection.node?.length ? templateChip(selection.node) : undefined;
    if (chip && editMode) out.chip = editMode.chip(moded!.template, selection.node!, chip);
    return out;
  }

  async function selectHost(host: NonNullable<NativePreviewSelection["host"]>) {
    if (!host.path || !host.node) return;
    if (deps.currentPath() !== host.path && !(await deps.openFile(host.path))) return;
    deps.preview()?.selectNode({ path: host.path, node: host.node });
  }

  /** The edit bar's component actions for a selection. */
  function controls(selection: NativePreviewSelection): EditBarControl[] {
    const out: EditBarControl[] = [];
    if (makeComponentOfferedFor(selection)) {
      out.push({ kind: "button", label: "Make component", title: "Turn this element into a component the site can reuse, and edit it", className: "edit-bar__component-action", onPress: () => void openMakeComponent(selection) });
    }
    return out;
  }

  function makeComponentOfferedFor(target: ElementMenuTarget): boolean {
    if (mode.now() || isComponent(target.tag) || target.host || !target.node?.length || tagOfFile(target.path) || locate(target)) return false;
    const source = sourceOf(target.path);
    const chain = source === undefined ? undefined : elementChain(source, target.node);
    return Boolean(chain && makeComponentOffered(chain.map(element => element.localName)));
  }

  function menuItems(target: ElementMenuTarget): MenuItem[] {
    if (!makeComponentOfferedFor(target)) return [];
    // From Structure the page may not be the open file (a stylesheet is); it opens first, as a selection would.
    return [{ label: "Make component", run: opener => void (async () => {
      const source = deps.sources()[target.path];
      if (deps.currentPath() !== target.path && !(await deps.openFile(target.path))) return;
      // The node path was read against these bytes.
      if (deps.sources()[target.path] !== source) { refuse("The page changed meanwhile; select the element again.", opener); return; }
      await openMakeComponent(target);
    })() }];
  }

  function slotMenu(target: ElementMenuTarget): MenuItem[] {
    const moded = mode.now();
    // Outside Edit component mode (every Structure row of a page) there is nothing to read.
    if (!moded || target.path !== moded.template) return [];
    const source = deps.sources()[target.path], stamp = deps.edits.stamp();
    // The node path must have been read against the template's current bytes.
    if (!target.node?.length || source === undefined || target.paintedSource !== source) return [];
    const state = templateChip(target.node);
    return slotMenuItems(state).map(label => ({ label, run: opener => {
      // The mode's opening, the repository and the page shown are the menu's (the stamp), and so are the template's bytes.
      if (mode.now()?.template !== moded.template || !stamp.holds() || deps.sources()[target.path] !== source) {
        refuse("The template changed meanwhile; select the part again.", opener);
        return;
      }
      if (label === "Rename slot") {
        if (target.renameChip) renameSlotChip(target.renameChip());
        else {
          const selected = deps.selection();
          if (selected?.path === target.path && selected.node?.join() === target.node?.join())
            renameSlotChip(document.querySelector<HTMLElement>(".edit-bar__label > .slot-chip") ?? undefined);
        }
      } else if (chipEvent && state) {
        window.dispatchEvent(new CustomEvent(chipEvent, { detail: {
          action: "toggle", template: target.path, node: [...target.node!], chip: state,
        } satisfies SlotChipReport }));
      }
    } }));
  }

  // ---- Variants (ticket 07 §5). ----

  /**
   * Instance, Button and page band variants as edit bar controls, read from component
   * CSS or .btn rules in the page's stylesheets: up to two
   * in the bar, more behind one Variants button. Each pick is one undo step.
   */
  let variantReader: typeof import("./variant-fields") | undefined;
  let variantLoad: Promise<void> | undefined;
  function variantControls(selection: NativePreviewSelection): EditBarControl[] {
    const current = site();
    if (!current || !selection.node?.length) return [];
    const source = deps.sources()[selection.path];
    const range = source === undefined ? undefined : locateNativeElementRange(source, selection.node);
    if (source === undefined || !range || range.tag.name !== selection.tag) return [];
    const attributes = startTagAttributes(source, range.tag);
    const button = isButtonBlock(selection.tag, attributes);
    if (!button && !isComponent(selection.tag) && !["section", "header", "footer"].includes(selection.tag)) return [];
    const reader = variantReader;
    if (!reader) {
      // The bar shows again with them once the reader is here.
      variantLoad ??= import("./variant-fields").then((module) => { variantReader = module; deps.refreshBar(); })
        .catch((error) => { variantLoad = undefined; void handleChunkLoadFailure(error); });
      return [];
    }
    const instance = isComponent(selection.tag) ? instanceAt(selection.path, selection.node) : undefined;
    // A template not read yet counts as no band; reading it through the Variant files loads it and redraws the bar.
    const templateViaVariantFiles = (tag: string) => {
      if (!Object.hasOwn(current.components, tag)) return undefined;
      return deps.variantFiles.read(current.components[tag]) ?? "";
    };
    const band = reader.isToneBand(elementChain(source, selection.node)?.map((element) => element.localName) ?? [], Object.values(current.routes).includes(selection.path), templateViaVariantFiles);
    if ((!button && !instance && !band) || !openingSourceSafe(source, range.tag)) return [];
    const at = { path: selection.path, node: selection.node, source, range, tag: selection.tag };
    // An instance inside a template takes the site styles of the page the preview shows.
    const page = Object.values(current.routes).includes(at.path) ? at.path : deps.previewPage();
    const lookup = reader.variantLookup(deps.variantFiles), scope = { page };
    const stamp = deps.edits.stamp();
    const pick = (field: VariantField, choice: string) => {
      const now = deps.sources()[at.path];
      if (now !== at.source || !stamp.holds()) {
        refuse(`The ${button ? "button" : instance ? "instance" : "band"} changed. Select it again to pick a variant.`);
        return;
      }
      if (attributes.filter((item) => item.name === field.attribute).length > 1) {
        refuse(`${field.attribute} is written twice; edit it in the code.`);
        return;
      }
      const value = reader.variantAttribute(field, choice);
      const option = field.options.find((item) => item.value === choice)?.label ?? "";
      const message = field.kind === "yes-no" ? `${field.label} ${value ? "on" : "off"}`
        : value === undefined ? `${field.label}: default` : `${field.label}: ${option}`;
      change(at.path, [attributeEdit(at.source, at.range.tag, field.attribute, value)], message, at.node);
    };
    const variants = button ? reader.buttonVariantFields(lookup.forClass("btn", scope), attributes)
      : instance ? reader.instanceVariantFields(lookup.forTag(at.tag, scope)?.variants ?? [], attributes, band)
        : reader.bandVariantFields(lookup.global(scope), attributes);
    const fields = variants.map((field): SelectControl | CheckboxControl => {
      const note = field.note ? { note: field.note } : {};
      return field.kind === "yes-no"
        ? { kind: "checkbox", label: field.label, checked: field.value === "on", ...note, onChange: (on) => pick(field, on ? "on" : "") }
        : { kind: "select", label: field.label, caption: true, options: field.options, value: field.value, ...note, onChange: (choice) => pick(field, choice) };
    });
    // Variants always gather under one Variants button, however few there are.
    return fields.length ? [{ kind: "fields", label: "Variants", title: `${button ? "Button" : componentLabel(at.tag)} variants`, fields }] : [];
  }

  // ---- Edit component. ----

  /**
   * Edit component mode (component-mode.ts): the opening the guarded edit's stamps hold, the
   * framed instance and its chain, the history shares, renames followed and kept slot names.
   * Everything here asks it whether the mode is on (`now()`); the bar's view draws it.
   */
  // Edit sessions open on the mode's template: while one reads on and a field has focus, a part is being typed.
  const templateSessions = new Set<{ stale(): boolean }>();
  const typingTemplate = () => {
    const active = document.activeElement;
    return (active instanceof HTMLTextAreaElement || active instanceof HTMLInputElement) && [...templateSessions].some(session => !session.stale());
  };
  const mode = createComponentMode({
    edits: deps.edits,
    shown: () => ({ open: deps.currentPath(), page: deps.previewPage() }),
    open: (path) => deps.openFile(path),
    // The template's edits are undo steps of the page it is framed on (main.ts's shareHistory).
    share: (path, page) => deps.shareHistory?.(path, page) ?? (() => {}),
    frame: (frame) => deps.preview()?.editComponent?.(frame),
    // The bar's view draws what the mode says when it changes; through a transition (a level
    // opening, a rename moving the template) it keeps the mode it last drew.
    changed: () => { editMode?.draw(mode.now()); barKey = ""; renderBar(); deps.refreshBar(); deps.refreshStructure?.(); },
    typing: typingTemplate,
  });

  /**
   * Opens the template of a nested instance in the mode (`step`), or goes back to the chain's
   * level `index`, on the same framed page instance. Resolves to whether it did.
   */
  async function navigateMode(index: number | undefined, step?: Level): Promise<boolean> {
    const before = mode.now();
    const level = index === undefined ? step : before?.chain[index];
    if (!before || !level) return false;
    const done = await mode.open(index === undefined ? { step: level } : { back: index });
    if (done) {
      deps.editor()?.focusEditor?.(level.template);
      // Back selects the instance we opened from, ready to offer Open again.
      deps.preview()?.selectNode({ path: level.template, node: index === undefined ? [0] : [...(before.chain[index + 1]?.node ?? [0])] });
      deps.announce(`Editing the ${componentLabel(level.tag)} component: changes apply to ${usageSummary(usage(level.tag))}.`);
    }
    barKey = "";
    renderBar();
    deps.refreshBar();
    return done;
  }

  /**
   * Opens `tag`'s template in the code pane; root entry selects its root.
   * Legacy explicit slot entry selects its part matching
   * `slot` (the element holding that slot, its `<slot>` marked in the code)
   * in the instance on show, else the template's first element. With an
   * instance on the page shown, Edit component mode frames it (`notes` in its
   * bar). Resolves to "mode" when the mode opened, "late" when it gave up at
   * its deadline (the code pane only, said so), else undefined.
   */
  async function editComponent(tag: string, slot?: string, instance?: { path: string; node: readonly number[] }, notes: readonly string[] = []): Promise<"mode" | "late" | undefined> {
    const template = templateOf(tag);
    if (!template) return undefined;
    const from = deps.selection();
    const moded = mode.now();
    const nested = instance ?? (from?.tag === tag && from.node ? { path: from.path, node: from.node } : undefined);
    if (moded && nested?.path === moded.template) {
      const source = deps.sources()[nested.path];
      if (source === undefined || locateNativeElementRange(source, [...nested.node])?.tag.name !== tag) return undefined;
      const index = moded.chain.findIndex((level) => level.tag === tag);
      return await navigateMode(index < 0 ? undefined : index, { tag, template: template.path, node: nested.node }) ? "mode" : undefined;
    }
    // Edit component mode frames the instance it was chosen on, on the page shown; it loads while the template opens.
    const framed = instance ?? instanceOf(from, tag);
    // A failed load is told only while this entry still stands over what it read (below).
    const pageSource = framed && deps.sources()[framed.path];
    let nodePath: number[] | undefined;
    let reveal: Promise<void> | undefined;
    const outcome = await mode.enter({ tag, template: template.path, instance: framed, notes, ready: framed && loadEditMode() }, { mounted: () => {
      // The template's code takes the caret straight away: typing edits it at once.
      deps.editor()?.focusEditor?.(template.path);
      const source = deps.sources()[template.path] ?? template.source;
      const target = templateSlots(source).find((entry) => entry.name === slot);
      // The element that shows the slot: its nearest ancestor that is not a slot.
      let element = target?.element.parent;
      while (element?.name === "slot") element = element.parent;
      // A slot shows no box of its own: a template that is one slot (`<slot><p>…</p></slot>`)
      // has nothing to select in the preview, only its code to mark.
      const rootIsSlot = /^\s*(?:<!--[\s\S]*?-->\s*)*<slot[\s>]/i.test(source);
      nodePath = element ? elementPathAt(source, element.start) : rootIsSlot ? undefined : [0];
      // A part of the framed instance chosen while the template opened (a click on a slow machine) stays selected.
      const key = (value: NativePreviewSelection | undefined) => value && JSON.stringify([value.path, value.node, value.host?.path, value.host?.node]);
      const opening = deps.selection();
      const chosen = Boolean(framed) && key(opening) !== key(from) && nativeComponentFrameSelected(opening, framed!, template.path);
      if (nodePath && !chosen) deps.preview()?.selectNode({ path: template.path, node: nodePath });
      else if (!nodePath && target && deps.currentPath() === template.path) {
        deps.editor()?.revealRange(template.path, target.element.start, target.element.tag.end);
        return;
      }
      deps.announce(`Editing the ${componentLabel(tag)} component: changes apply to ${usageSummary(usage(tag))}.`);
      if (!target) return;
      // Once the preview has selected the part (and marked its tag), the slot's own tag is selected.
      reveal = (async () => {
        for (let waited = 0; waited < 2000; waited += 50) {
          await new Promise((done) => setTimeout(done, 50));
          const now = deps.selection();
          if (now !== from && now?.path === template.path) break;
        }
        if (deps.currentPath() === template.path) deps.editor()?.revealRange(template.path, target.element.start, target.element.tag.end);
      })();
    } });
    if (outcome.status === "mode") {
      // Keep any part selected in this instance while the mode was loading.
      if (nodePath && !nativeComponentFrameSelected(deps.selection(), framed!, template.path)) deps.preview()?.selectNode({ path: template.path, node: nodePath });
    } else if (outcome.status === "failed" && mode.opened() === template.path && deps.sources()[template.path] === template.source
      && (!framed || deps.previewPage() === framed.path && deps.sources()[framed.path] === pageSource)) {
      // Told only while this entry's opening stands over the page and template it read: the template's code is open without the frame.
      if (outcome.error instanceof EnterTimeout) { refuse(LATE_MODE); await reveal; return "late"; }
      deps.error(outcome.error);
    }
    await reveal;
    return outcome.status === "mode" ? "mode" : undefined;
  }

  /** The instance on the page shown that a selection is, or is in (as its template's part), when it is a `tag`. */
  function instanceOf(selection: NativePreviewSelection | undefined, tag: string) {
    const page = deps.previewPage();
    if (!selection || !page) return undefined;
    const host = selection.host;
    if (host) return host.tag === tag && host.path === page && host.node ? { path: page, node: [...host.node] } : undefined;
    const at = locate(selection);
    return at && at.tag === tag && at.path === page ? { path: page, node: [...at.node] } : undefined;
  }

  // Edit component mode (edit-component-mode.ts), loaded on its first use.
  let editMode: EditComponentMode | undefined;
  let editModeLoad: Promise<EditComponentMode> | undefined;
  let chipEvent: string | undefined;
  let destroyed = false;
  // The template Structure last drew in the mode (refresh draws it again only when it changed).
  let modeStructureKey = "";
  /** One state rule for the label and Structure, including names retained while fixed. */
  function templateChip(at: readonly number[]) {
    const moded = mode.now();
    const source = moded && deps.sources()[moded.template];
    if (!moded || source === undefined) return undefined;
    const chip = slotChipState(source, at, tag => templateOf(tag)?.source);
    // A slot made fixed in this mode offers the name it had (component-mode.ts keeps it).
    const kept = chip?.state === "fixed" ? mode.kept(source, at) : undefined;
    return chip && kept ? { ...chip, name: kept } : chip;
  }

  /**
   * Structure's rows for the page instance framed by the mode: its template's
   * parts, and down the chain each opened nested instance's own, badges and
   * "Open ›" only on the level edited.
   */
  function templateRows(path: string, at: readonly number[]) {
    const moded = mode.now();
    if (!moded || moded.page !== path || moded.node.join() !== at.join()) return undefined;
    const chain = moded.chain;
    const sources = chain.map((level) => deps.sources()[level.template]);
    if (sources.some((source) => source === undefined)) return undefined;
    const last = chain.length - 1;
    const levelRows = (k: number) => {
      const templatePath = chain[k].template;
      const mark = (rows: TemplateStructureItem[]): TemplateStructureItem[] => rows.map((row) => ({ ...row, path: templatePath, paintedSource: sources[k],
        chips: k === last ? row.chips : [], opens: k === last && isComponent(row.tag) && Boolean(templateOf(row.tag)), children: mark(row.children) }));
      return mark(templateStructure(sources[k]!, tag => templateOf(tag)?.source));
    };
    const items = levelRows(0);
    let level = items;
    for (let k = 1; k <= last; k++) {
      const find = (rows: TemplateStructureItem[]): TemplateStructureItem | undefined => {
        for (const row of rows) { if (row.node.join() === chain[k].node.join()) return row; const found = find(row.children); if (found) return found; }
        return undefined;
      };
      const holder = find(level);
      if (!holder) break;
      holder.opens = false;
      holder.opened = { path: chain[k].template, root: templateRoot(sources[k]!), current: k === last };
      holder.children = level = levelRows(k);
    }
    return { path: moded.template, root: templateRoot(sources[0]!), nested: last > 0, items, source: sources[last],
      badge: (node: readonly number[]) => {
        const state = templateChip(node);
        return state && editMode?.badge(moded.template, node, state);
      },
      open: (node: readonly number[]) => {
        const source = deps.sources()[moded.template];
        const tag = source === undefined ? undefined : locateNativeElementRange(source, [...node])?.tag.name;
        if (tag) void editComponent(tag, undefined, { path: moded.template, node });
      } };
  }

  /** A step that went stale because the action's context went (the repository, the page shown, the mode): nothing to say. */
  const quiet = (outcome: Outcome) => !outcome.ok && outcome.reason === "stale"
    && ["scope", "generation", "version-view", "route", "edit-mode", "guard"].includes(outcome.changed as string);

  function applyChip(event: Event) {
    const report = (event as CustomEvent<SlotChipReport>).detail;
    const refuseChip = (reason: string) => { event.preventDefault(); refuse(reason); };
    if (report.template !== mode.now()?.template) { refuseChip("Select a part in Edit component mode before changing its slot."); return; }
    // A rename refused is told now, so the chip shows its old name again.
    const peeked = slotChipPlan(deps.edits.peek, report);
    if ("refuse" in peeked) { refuseChip(peeked.refuse); return; }
    const stamp = deps.edits.stamp(), selected = deps.selection();
    let planned: SlotChipPlanned | undefined;
    // Every listener may refuse a cancelable rename before the step is written (the guard, after the plan's wait).
    void deps.edits.run(r => {
      const plan = slotChipPlan(r, report);
      if (!("refuse" in plan)) planned = plan;
      return plan;
    }, { since: stamp, anchor: report.template, guard: () => !event.defaultPrevented && mode.now()?.template === report.template }).then((outcome) => {
      if (quiet(outcome)) return;
      if (!outcome.ok) { refuse(outcome.message); editMode?.resetChip(); }
      else if (outcome.message) refuse(outcome.message);
      else if (report.action === "toggle" && planned) {
        const { change, source, node } = planned;
        if (change.kind === "made-fixed" && change.name) mode.keep(source, node, change.name);
        const now = deps.selection();
        if (now === selected || now?.path === report.template && JSON.stringify(now.node) === JSON.stringify(report.node)) {
          const preview = deps.preview(), target = { path: report.template, node };
          preview?.selectAfterUpdate(target);
          preview?.flushPendingUpdate?.();
          preview?.selectNode(target);
        }
      }
      deps.refreshBar();
      deps.refreshStructure?.();
    }).catch((error: unknown) => {
      if (!stamp.holds()) return;
      refuse(error instanceof Error ? error.message : "The slot could not be changed.");
      editMode?.resetChip();
      deps.refreshBar();
    });
  }
  // A rename committed by the tag's blur, still writing: Done waits for it.
  let renaming: Promise<unknown> | undefined;

  /**
   * Renames the component the mode edits now to `name` (build slice 76): its folder and files move,
   * its instances on every page and in other templates and the tag selectors naming it in the site's
   * stylesheets follow, as one operation and one undo step; the mode follows the template
   * (component-mode.ts). Resolves to why it was refused.
   */
  async function renameComponent(name: string): Promise<string | undefined> {
    const moded = mode.now();
    if (!moded || !deps.files) return "Open the component in Edit component mode before renaming it.";
    const stamp = deps.edits.stamp();
    // The same mode: its opening, its chain and its notes (a new object at each change).
    const sameMode = () => mode.now() === moded;
    const changed = "The component or the repository changed meanwhile; it was not renamed.";
    let rename: typeof import("./component-rename");
    try {
      const [loaded, problem] = await Promise.all([import("./component-rename"), deps.index?.()]);
      if (problem) return problem;
      rename = loaded;
    } catch (error) {
      void handleChunkLoadFailure(error);
      return "Renaming could not load. Try again.";
    }
    if (!stamp.holds() || !sameMode()) return changed;
    // The files are proven too: one added to the folder meanwhile would stay behind.
    const files = deps.files(), listed = [...files].sort().join("\n");
    const selected = deps.selection();
    const part = selected?.path === moded.template && selected.node ? [...selected.node] : [0];
    let planned: RenamePlanned | undefined;
    let outcome: Outcome | undefined;
    // The template moves from under the mode: it stays on until told where it went.
    await mode.rename(async () => {
      outcome = await deps.edits.run(r => {
        const plan = componentRenameStep(r, rename, { from: moded.tag, typed: name, files, part });
        if (!("refuse" in plan)) planned = plan;
        return plan;
      }, { since: stamp, anchor: moded.template, guard: () => sameMode() && [...deps.files!()].sort().join("\n") === listed });
      return outcome.ok && outcome.status === "applied" && planned ? { tag: planned.tag, template: planned.template, notes: planned.notes } : undefined;
    });
    if (!outcome) return changed;
    if (!outcome.ok) { barKey = ""; renderBar(); return outcome.reason === "stale" ? changed : outcome.message; }
    if (outcome.status !== "applied" || !planned) return undefined;
    // The mode followed its template, unless something else moved meanwhile.
    if (mode.now()?.template !== planned.template) { barKey = ""; renderBar(); return undefined; }
    // The part selected before stays selected in the renamed template.
    const preview = deps.preview(), target = { path: planned.template, node: part };
    preview?.selectAfterUpdate(target);
    preview?.flushPendingUpdate?.();
    preview?.selectNode(target);
    return outcome.message;
  }

  const loadEditMode = () => editModeLoad ??= import("./edit-component-mode").then(({ createEditComponentMode, SLOT_CHIP_EVENT }) => {
    chipEvent = SLOT_CHIP_EVENT;
    if (!destroyed) window.addEventListener(chipEvent, applyChip);
    return editMode = createEditComponentMode({
      back: (index) => { void navigateMode(index); },
      dismiss: () => mode.dismissNotes(),
      template: () => { const path = mode.now()?.template; return path === undefined ? undefined : deps.sources()[path]; },
      // Done waits for a rename committed as it is clicked (leaving the name commits it).
      rename: (name) => (renaming = renameComponent(name)).finally(() => { renaming = undefined; }),
    });
  }).catch((error: unknown) => { editModeLoad = undefined; throw error; });

  // ---- The canvas bar over a component's template. ----

  // While a component's template is open (whether the code pane shows or
  // not): which component, where it is used, and the way back.
  let barKey = "";
  let barTag = "";
  function renderBar() {
    // A rename's Undo or Redo is followed; another file, another page or the repository ends the mode.
    mode.sync();
    const inMode = editMode?.drawn();
    const tag = tagOfFile(deps.currentPath());
    deps.codeTitle.classList.toggle("code-pane__title--component", Boolean(tag));
    if (!tag || !site()) {
      // What is drawn: `barTag` (`barKey` is cleared to draw again when the mode changes).
      if (barTag) deps.canvasComponent(undefined);
      barKey = barTag = "";
      usedOnDropdown.close();
      return;
    }
    const found = usage(tag);
    const key = `${tag}\n${usageSummary(found)}\n${found.pages.length}\n${found.components.length}\n${inMode ? JSON.stringify(inMode.chain) : ""}`;
    if (key === barKey) return;
    barKey = key;
    barTag = tag;
    const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
    const where = [found.pages.length ? count(found.pages.length, "page") : "", found.components.length ? count(found.components.length, "component") : ""].filter(Boolean);
    usedOnLabel.textContent = where.length ? `${inMode ? "used" : "Used"} on ${where.join(", ")}` : "Not used yet";
    usedOnShort.textContent = where.join(", ") || "Not used yet";
    usedOnButton.setAttribute("aria-label", usedOnLabel.textContent);
    usedOnButton.disabled = !where.length;
    if (!where.length) usedOnDropdown.close();
    else if (usedOn.matches(":popover-open")) renderUsedOn(tag);
    deps.canvasComponent({ tag, ...(inMode && editMode ? editMode.parts(usedOnButton, doneButton) : { lead: [usedOnButton], end: [doneButton] }) });
  }

  /** Back from a template to the page the preview shows, the instance worked on selected. */
  async function backToPage() {
    if (renaming) await renaming.catch(() => undefined);
    // Done in Edit component mode only leaves it: every change was made as it went.
    const edited = mode.leave();
    const page = edited?.page ?? deps.previewPage() ?? Object.values(site()?.routes ?? {})[0];
    const host = edited ? { path: edited.page, node: edited.node } : deps.selection()?.host;
    if (!page || !(await deps.openFile(page))) return;
    if (host?.path === page && host.node) deps.preview()?.selectNode({ path: page, node: [...host.node] });
  }

  /** Used on: the pages (and components) showing `tag`. */
  function renderUsedOn(tag: string) {
    const found = usage(tag);
    const items: HTMLElement[] = [];
    for (const page of found.pages) {
      const item = button("", () => { usedOnDropdown.close(); void openUse(page.file, tag); }, "component-menu__item");
      item.setAttribute("role", "menuitem");
      item.append(node("span", "component-menu__name", deps.pageLabel(page.file)), node("span", "component-menu__meta", `${page.route} · ${page.count}×`));
      items.push(item);
    }
    if (found.components.length) items.push(node("p", "component-menu__heading", "Components"));
    for (const entry of found.components) {
      const item = button("", () => { usedOnDropdown.close(); void editComponent(entry.tag); }, "component-menu__item");
      item.setAttribute("role", "menuitem");
      const name = node("span", "component-menu__name");
      name.append(componentIcon(12), componentLabel(entry.tag));
      item.append(name, node("span", "component-menu__meta", `<${entry.tag}> · ${entry.count}×`));
      items.push(item);
    }
    usedOn.replaceChildren(...items);
  }
  usedOn.addEventListener("beforetoggle", (event) => {
    if ((event as ToggleEvent).newState === "open" && barTag) renderUsedOn(barTag);
  });
  usedOn.addEventListener("keydown", (event) => {
    const items = [...usedOn.querySelectorAll<HTMLElement>("[role='menuitem']")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: number | undefined;
    if (event.key === "ArrowDown") next = (at + 1) % items.length;
    else if (event.key === "ArrowUp") next = (at - 1 + items.length) % items.length;
    else if (event.key === "Home") next = 0;
    else if (event.key === "End") next = items.length - 1;
    if (next === undefined) return;
    event.preventDefault();
    items[next]?.focus();
  });

  /** Opens a page that uses `tag` and selects its first instance there. */
  async function openUse(file: string, tag: string) {
    const locate = () => {
      const source = deps.sources()[file] ?? "";
      const holder = holderOf(source, tag);
      const node = holder ? elementPathAt(source, holder.start) : undefined;
      return holder && node ? { holder: holder.name, request: { path: file, node } } : undefined;
    };
    // The file switch schedules its render before openFile resolves.
    const before = locate();
    if (before) deps.preview()?.selectAfterUpdate(before.request);
    if (!(await deps.openFile(file))) return;
    const target = locate();
    if (!target) return;
    deps.preview()?.selectNode(target.request);
    // Shown through another component: its instance on the page holds this one.
    if (target.holder !== tag) deps.announce(`${componentLabel(tag)} is inside ${componentLabel(target.holder)} on this page: ${componentLabel(target.holder)} selected.`);
  }

  /** The tag on a page that shows `tag`: itself, else the first component whose template does (through others too). */
  function holderOf(html: string, tag: string) {
    const current = site();
    if (!current) return undefined;
    const shows = (name: string, seen: Set<string>): boolean => {
      if (name === tag) return true;
      if (seen.has(name)) return false;
      seen.add(name);
      const template = deps.sources()[current.components[name] ?? ""] ?? "";
      return [...descendants(parseSource(template))].some((other) => isComponent(other.name) && shows(other.name, seen));
    };
    const body = nativePageBody(html);
    const used = [...descendants(parseSource(html, body.start, body.end))];
    return used.find((element) => element.name === tag) ?? used.find((element) => isComponent(element.name) && shows(element.name, new Set()));
  }

  // ---- The properties panel. ----

  let shown: Located | undefined;
  let shape = "";
  // The field typed in, so a render keeps it and the undo step ends when it is left.
  let typing: { path: string; key: string } | undefined;
  // The field to focus once a change has rendered (a slot switched on).
  let focusNext: string | undefined;
  function stopTyping(input: HTMLInputElement) {
    const was = typing;
    if (!was || was.key !== input.dataset.field) return;
    typing = undefined;
    endTyping(was.path);
  }

  function show(selection: NativePreviewSelection | undefined) {
    const at = selection && !selection.host ? locate(selection) : undefined;
    if (!at || !editable(at.path)) {
      shown = undefined;
      shape = "";
      panel.hidden = true;
      panel.replaceChildren();
      return;
    }
    shown = at;
    if (deps.structureFields) { panel.hidden = true; panel.replaceChildren(); return; }
    const values = at.slots.map((slot) => slotValue(at.source, at.template, at.instance, slot));
    const key = JSON.stringify([
      at.path, at.node, at.tag, at.within ?? null,
      at.slots.map((slot, index) => [slot.name, values[index].kind, values[index].editable, at.states.get(slot.name)]),
      at.instance.attributes.map((item) => item.name),
    ]);
    if (key !== shape) {
      const active = document.activeElement instanceof HTMLElement && panel.contains(document.activeElement) ? document.activeElement : undefined;
      const field = active?.dataset.field;
      const caret = active instanceof HTMLInputElement ? [active.selectionStart, active.selectionEnd] as const : undefined;
      shape = key;
      render(at, values);
      // The focus stays on the same control, else on the slot it belonged to
      // (a Reset that went away leaves it on the slot's field, then its name).
      const slotOf = field?.slice(field.indexOf(":") + 1);
      const again = field === undefined ? undefined : [field, `text:${slotOf}`, `name:${slotOf}`]
        .map((key) => panel.querySelector<HTMLElement>(`[data-field="${CSS.escape(key)}"]`)).find(Boolean);
      if (again) {
        again.focus();
        if (again instanceof HTMLInputElement && caret && caret[0] !== null && again.dataset.field === field) again.setSelectionRange(caret[0], caret[1]);
      }
    } else patch(at, values);
    // A slot just switched on: its first field, ready to type in.
    const wanted = focusNext && panel.querySelector<HTMLInputElement>(`[data-field="${CSS.escape(focusNext)}"]`);
    if (wanted) {
      focusNext = undefined;
      wanted.focus();
      wanted.select();
    }
    if (panel.hidden) {
      panel.hidden = false;
      // The panel takes room from the page structure: its selected row stays in view.
      deps.panelHost.querySelector<HTMLElement>(".page-structure [aria-selected='true']")?.scrollIntoView({ block: "nearest" });
    }
  }

  // Values into the fields, except the one being typed in.
  function patch(at: Located, values: SlotValue[]) {
    at.slots.forEach((slot, index) => {
      const value = values[index];
      const set = (field: string, text: string | undefined) => {
        const input = panel.querySelector<HTMLInputElement>(`[data-field="${CSS.escape(field)}"]`);
        if (input && document.activeElement !== input && input.value !== (text ?? "")) input.value = text ?? "";
      };
      set(`text:${slot.name}`, value.text);
      set(`src:${slot.name}`, value.src);
      set(`alt:${slot.name}`, value.alt);
      set(`href:${slot.name}`, value.href);
      const summary = panel.querySelector<HTMLElement>(`[data-summary="${CSS.escape(slot.name)}"]`);
      if (summary) summary.textContent = value.text || "Empty";
    });
    for (const item of at.instance.attributes) {
      const input = panel.querySelector<HTMLInputElement>(`[data-field="${CSS.escape(`attr:${item.name}`)}"]`);
      if (input && document.activeElement !== input && input.value !== item.value) input.value = item.value;
    }
  }

  function headingRow(text: string) {
    return node("h3", "component-panel__heading", text);
  }

  function iconButton(label: string, name: ComponentMark, action: () => void, className = "") {
    return iconButtonPart(label, mark(name, 14), { action, className: `component-panel__icon-button ${className}` });
  }

  function render(at: Located, values: SlotValue[]) {
    const label = componentLabel(at.tag);
    const head = node("div", "component-panel__head");
    const title = node("div", "component-panel__title");
    const name = node("span", "component-panel__name");
    name.append(componentIcon(14), label);
    const found = usage(at.tag);
    title.append(name, node("span", "component-panel__tag", `<${at.tag}>`));
    const actions = node("div", "component-panel__actions");
    const selected = deps.selection();
    const edit = selected?.path === at.path && JSON.stringify(selected.node) === JSON.stringify(at.node)
      ? identity(selected).component?.onEdit : undefined;
    if (edit) actions.append(iconButton(`Edit component (${usageSummary(found)})`, "edit", () => {
      const current = deps.selection();
      if (current?.path !== at.path || current.tag !== at.tag || JSON.stringify(current.node) !== JSON.stringify(at.node)) return;
      identity(current).component?.onEdit?.();
    }));
    actions.append(iconButton("Detach instance…", "detach", () => void openDetach(at)));
    head.append(title, actions);
    const meta = node("p", "component-panel__meta", found.instances > 1 ? `One of ${usageSummary(found)}` : `Used once on this site`);
    const body = node("div", "component-panel__body");
    body.append(meta);
    if (at.slots.length) {
      body.append(headingRow("Slots"));
      at.slots.forEach((slot, index) => body.append(slotRow(at, slot, values[index])));
    } else body.append(node("p", "component-panel__empty", "This component has no slots: every instance shows the same content."));
    body.append(headingRow("Attributes"), attributesBlock(at));
    panel.replaceChildren(head, body);
  }

  function slotRow(at: Located, slot: TemplateSlot, value: SlotValue) {
    const state = at.states.get(slot.name) ?? { filled: false, shown: false, whenEmpty: "hidden" as const };
    const row = node("div", "component-slot");
    row.dataset.slot = slot.name;
    if (at.within === slot.name) row.classList.add("is-current");
    if (!state.shown) row.classList.add("is-off");
    const head = node("div", "component-slot__head");
    const pick = button("", () => selectSlot(slot.name), "component-slot__name");
    pick.dataset.field = `name:${slot.name}`;
    pick.append(mark(KIND_MARK[value.kind], 14, "component-slot__kind"), node("span", "", slotLabel(slot.name)));
    pick.title = state.filled ? `Select what this page puts in the ${slotLabel(slot.name).toLowerCase()} slot` : "Select the instance";
    pick.setAttribute("aria-label", `${slotLabel(slot.name)}, ${KIND_LABEL[value.kind].toLowerCase()} slot${state.filled ? "" : state.whenEmpty === "hidden" ? ", off" : ", default"}`);
    head.append(pick);
    if (state.whenEmpty === "hidden") {
      // An optional part: on fills it (from the template's fallback), off takes the page's content out.
      const toggle = node("button", "component-switch");
      toggle.type = "button";
      toggle.setAttribute("role", "switch");
      toggle.setAttribute("aria-checked", String(state.filled));
      toggle.setAttribute("aria-label", `Show ${slotLabel(slot.name).toLowerCase()}`);
      toggle.title = state.filled ? `Hide ${slotLabel(slot.name).toLowerCase()} on this instance` : `Show ${slotLabel(slot.name).toLowerCase()} on this instance`;
      toggle.dataset.field = `switch:${slot.name}`;
      toggle.addEventListener("click", () => setSlotOn(slot.name, !state.filled));
      head.append(toggle);
    } else if (state.filled) {
      const reset = iconButton(`Reset ${slotLabel(slot.name).toLowerCase()} to the component's default`, "reset", () => setSlotOn(slot.name, false), "component-slot__reset");
      reset.dataset.field = `reset:${slot.name}`;
      head.append(reset);
    } else head.append(node("span", "component-slot__badge", "Default"));
    row.append(head);
    // An optional slot that is off has nothing to edit.
    if (state.whenEmpty === "hidden" && !state.filled) return row;
    const fields = node("div", "component-slot__fields");
    if (value.kind === "image") {
      fields.append(
        textField(at, slot, "src", "Address", value.src ?? "", "Image in this repository or web address", componentImageChoices(deps.images(), deps.prefix())),
        chooseButton(slot),
        textField(at, slot, "alt", "Alt text", value.alt ?? "", "What the image shows; empty for decorative"),
      );
    } else if (value.kind === "link" && (value.editable || !state.filled)) {
      fields.append(
        textField(at, slot, "text", "Text", value.text, slotLabel(slot.name)),
        textField(at, slot, "href", "Address", value.href ?? "", "Page or web address", deps.links().map((entry) => entry.value)),
      );
    } else if (value.editable || (!state.filled && value.kind === "text")) {
      fields.append(textField(at, slot, "text", "", value.text, slotLabel(slot.name)));
    } else {
      const summary = node("button", "component-slot__summary", value.text || "Empty");
      summary.type = "button";
      summary.dataset.summary = slot.name;
      summary.title = "Select it in the preview to edit it";
      summary.addEventListener("click", () => selectSlot(slot.name));
      fields.append(summary);
    }
    if (!state.filled) fields.classList.add("is-default");
    row.append(fields);
    return row;
  }

  function textField(at: Located, slot: TemplateSlot, part: "text" | "src" | "alt" | "href", label: string, value: string, placeholder: string, suggestions?: string[]) {
    const wrap = node("label", "component-field");
    // A text slot's one field is named by the slot itself.
    if (label) wrap.append(node("span", "component-field__label", label));
    const input = node("input", "component-field__input");
    input.type = "text";
    input.value = value;
    input.placeholder = placeholder;
    input.autocomplete = "off";
    input.spellcheck = part === "text" || part === "alt";
    input.dataset.field = `${part}:${slot.name}`;
    if (!label) input.setAttribute("aria-label", slotLabel(slot.name));
    if (suggestions?.length) {
      const list = node("datalist");
      list.id = `component-${part}-${slot.name || "default"}-options`;
      for (const option of suggestions) list.append(new Option(option, option));
      input.setAttribute("list", list.id);
      wrap.append(list);
    }
    input.addEventListener("focus", () => { typing = { path: at.path, key: input.dataset.field! }; });
    input.addEventListener("input", () => typeInto(slot.name, part, input.value));
    input.addEventListener("keydown", (event) => {
      if (event.key === "Enter") { event.preventDefault(); input.blur(); }
      else if (event.key === "Escape") { event.preventDefault(); input.blur(); }
    });
    input.addEventListener("blur", () => stopTyping(input));
    wrap.append(input);
    return wrap;
  }

  function chooseButton(slot: TemplateSlot) {
    const pick = textButton("Choose image…", async () => {
      // The instance the choice is for, not whatever is selected when Use places it.
      const target = shown && { path: shown.path, node: [...shown.node], tag: shown.tag, source: deps.sources()[shown.path] };
      if (!target) return;
      const stale = "The instance changed while the image was chosen; it was not replaced.";
      // A file added in the picker is saved with this slot's address: one Undo step.
      const placement: MediaPathPlacement | undefined = target.source === undefined ? undefined : { path: target.path, source: target.source, node: [...target.node], stale, edit(url) {
        const at = instanceAt(target.path, target.node), current = at?.slots.find(entry => entry.name === slot.name);
        const edit = at && current && at.tag === target.tag && at.source === target.source ? slotAttributeEdit(at, current, "src", url) : undefined;
        if (!at || !edit) throw new Error(stale);
        return at.source.slice(0, edit.start) + edit.text + at.source.slice(edit.end);
      } };
      const path = await deps.chooseImage(`${componentLabel(target.tag)} · ${slotLabel(slot.name)}`, placement);
      if (path !== undefined && !placement?.placed) setImage(target, slot.name, path);
    }, { size: "compact", className: "component-panel__text-button" });
    const row = node("div", "component-field__upload");
    row.append(pick);
    return row;
  }

  /** The instance on show, read again from the source as it is now. */
  const current = () => (shown ? instanceAt(shown.path, shown.node, shown.within) : undefined);

  /** Fills one native named assignment only while its captured host is still active. */
  function fillInstanceSlot(target: ComponentInstanceSlotTarget, name: string): boolean {
    const sameNode = (a: number[] | undefined, b: number[]) => Boolean(a && a.length === b.length && a.every((part, index) => part === b[index]));
    const isCurrent = () => {
      const selection = deps.selection();
      return target.isCurrent() && target.stamp.holds()
        && selection === target.expectedSelection && !selection.host
        && selection.path === target.pagePath && selection.tag === target.tag && sameNode(selection.node, target.pageNode)
        && deps.previewPage() === target.pagePath && editable(target.pagePath)
        && site()?.components[target.tag] === target.templatePath
        && deps.sources()[target.pagePath] === target.expectedPageSource
        && deps.sources()[target.templatePath] === target.expectedTemplateSource
        && deps.editor()?.getMountedSource(target.pagePath) === target.expectedPageSource;
    };
    if (!isCurrent()) return false;
    const at = current();
    if (!at || at.within !== undefined || at.path !== target.pagePath || !sameNode(at.node, target.pageNode)
      || at.tag !== target.tag || at.templatePath !== target.templatePath
      || at.source !== target.expectedPageSource || at.template !== target.expectedTemplateSource
      || !at.slots.some((slot) => slot.name === name) || at.states.get(name)?.filled !== false) return false;
    return setSlotOn(name, true, { since: target.stamp, guard: isCurrent });
  }

  /** Text typed into a slot's field: its text, an image's address or alt text, a link's address. */
  function typeInto(slotName: string, part: "text" | "src" | "alt" | "href", text: string) {
    const at = current();
    const slot = at?.slots.find((entry) => entry.name === slotName);
    if (!at || !slot) return;
    const value = text.replace(/\s+/g, " ").trim();
    if (part === "text") {
      const edit = slotTextEdit(at.source, at.template, at.instance, slot, value);
      if ("error" in edit) { refuse(edit.error); return; }
      live(at.path, edit, `${slotLabel(slotName)} changed`, keepSelection(at, !at.states.get(slotName)?.filled));
      return;
    }
    const name = part;
    const edit = slotAttributeEdit(at, slot, name, part === "alt" ? text : value);
    if (edit) live(at.path, edit, part === "alt" ? "Alt text changed" : part === "src" ? "Image changed" : "Link changed", keepSelection(at, !at.states.get(slotName)?.filled));
  }

  function openingSourceSafe(source: string, tag: ElementRange["tag"]) {
    const opening = document.createElement("template");
    opening.innerHTML = source.slice(tag.start, tag.end) + `</${tag.name}>`;
    const actual = opening.content.firstElementChild, attributes = startTagAttributes(source, tag);
    if (!actual || actual.localName !== tag.name || actual.attributes.length !== attributes.length) return false;
    return attributes.every(attribute => {
      const fragment = document.createElement("template");
      fragment.innerHTML = `<x-attribute${source.slice(attribute.start, attribute.end)}></x-attribute>`;
      const parsed = fragment.content.firstElementChild;
      return parsed?.attributes.length === 1 && parsed.getAttributeNames()[0] === attribute.name
        && parsed.getAttribute(attribute.name) === actual.getAttribute(attribute.name);
    });
  }

  /** Sets `name` on the element the page fills `slot` with, or fills it first with a copy of its fallback. */
  function slotAttributeEdit(at: Located, slot: TemplateSlot, name: string, value: string): RangeEdit | undefined {
    const fill = at.instance.fills.get(slot.name);
    const element = fill?.length === 1 && fill[0].type === "element" ? fill[0] : undefined;
    if (element) {
      if (!openingSourceSafe(at.source, element.tag)) { refuse("The slot attribute markup is ambiguous; edit its source directly."); return; }
      return attributeEdit(at.source, element.tag, name, value);
    }
    if (fill?.length) { refuse("Select it in the preview to change it."); return undefined; }
    let markup = fillMarkup(at.template, slot, undefined, deps.prefix());
    const tag = startTags(markup)[0];
    if (!tag || tag.start !== 0 || !openingSourceSafe(markup, tag)) return undefined;
    const set = attributeEdit(markup, tag, name, value);
    markup = markup.slice(0, set.start) + set.text + markup.slice(set.end);
    return fillInsertEdit(at.source, at.instance, at.slots, slot.name, markup);
  }

  function setImage(target: { path: string; node: number[]; tag: string; source: string | undefined }, slotName: string, path: string) {
    const at = instanceAt(target.path, target.node);
    const slot = at?.slots.find((entry) => entry.name === slotName);
    if (!at || !slot || at.tag !== target.tag || at.source !== target.source) {
      refuse("The instance changed while the image uploaded; it was not replaced.");
      return;
    }
    const edit = slotAttributeEdit(at, slot, "src", path);
    if (edit) change(at.path, [edit], "Image replaced", keepSelection(at, !at.states.get(slotName)?.filled));
  }

  /** Switches a slot on (the page fills it, from the template's fallback) or off (the page's content goes). */
  function setSlotOn(slotName: string, on: boolean, proof?: Pick<RunOptions, "since" | "guard">): boolean {
    const at = current();
    const slot = at?.slots.find((entry) => entry.name === slotName);
    if (!at || !slot) return false;
    const label = slotLabel(slotName);
    if (on) {
      const edit = fillInsertEdit(at.source, at.instance, at.slots, slotName, fillMarkup(at.template, slot, undefined, deps.prefix()));
      if (!edit) { refuse("The instance's end tag could not be found in the source."); return false; }
      const kind = slotValue(at.source, at.template, at.instance, slot).kind;
      const accepted = change(at.path, [edit], `${label} shown`, at.node, proof);
      if (accepted) focusNext = `${kind === "image" ? "src" : kind === "link" ? "href" : "text"}:${slotName}`;
      return accepted;
    } else {
      const edits = fillRemoveEdits(at.source, at.instance, slotName);
      const reset = at.states.get(slotName)?.whenEmpty === "fallback";
      return change(at.path, edits, reset ? `${label} reset to the component's default` : `${label} hidden`, at.node, proof);
    }
  }

  /** Selects what the page gives a slot (its first element), else the instance. */
  function selectSlot(slotName: string) {
    const at = current();
    if (!at) return;
    const fill = at.instance.fills.get(slotName)?.find((part) => part.type === "element");
    const target = fill ? elementPathAt(at.source, fill.start) : undefined;
    deps.preview()?.selectNode({ path: at.path, node: target ?? at.node });
  }

  function attributesBlock(at: Located) {
    const block = node("div", "component-attributes");
    for (const item of at.instance.attributes) {
      const row = node("div", "component-attribute");
      const field = node("label", "component-field component-field--inline");
      field.append(node("span", "component-field__label component-attribute__name", item.name));
      const input = node("input", "component-field__input");
      input.type = "text";
      input.value = item.value;
      input.autocomplete = "off";
      input.spellcheck = false;
      input.dataset.field = `attr:${item.name}`;
      input.addEventListener("focus", () => { typing = { path: at.path, key: input.dataset.field! }; });
      input.addEventListener("input", () => {
        const now = current();
        if (!now) return;
        live(now.path, attributeEdit(now.source, now.range.tag, item.name, input.value), `${item.name} changed`, keepSelection(now, false));
      });
      input.addEventListener("keydown", (event) => { if (event.key === "Enter" || event.key === "Escape") { event.preventDefault(); input.blur(); } });
      input.addEventListener("blur", () => stopTyping(input));
      field.append(input);
      row.append(field, iconButton(`Remove ${item.name}`, "close", () => {
        const now = current();
        if (now) change(now.path, [attributeEdit(now.source, now.range.tag, item.name, undefined)], `${item.name} removed`, keepSelection(now, false));
      }));
      block.append(row);
    }
    // Add attribute: a name and a value, added on Enter.
    const add = node("form", "component-attribute component-attribute--new");
    const name = node("input", "component-field__input component-attribute__new-name");
    name.placeholder = "name";
    name.setAttribute("aria-label", "New attribute name");
    name.autocomplete = "off";
    name.spellcheck = false;
    const value = node("input", "component-field__input");
    value.placeholder = "value";
    value.setAttribute("aria-label", "New attribute value");
    value.autocomplete = "off";
    // A submit button, so Enter in either field adds it.
    const submit = iconButton("Add attribute", "add", () => undefined);
    submit.type = "submit";
    const problem = node("p", "component-panel__problem");
    problem.hidden = true;
    problem.setAttribute("role", "alert");
    add.append(name, value, submit);
    add.addEventListener("submit", (event) => {
      event.preventDefault();
      const now = current();
      const key = name.value.trim().toLowerCase();
      const why = attributeNameProblem(key) ?? (now?.instance.attributes.some((item) => item.name === key) ? `${key} is set already: change it above.` : undefined);
      problem.textContent = why ?? "";
      problem.hidden = !why;
      if (why || !now) return;
      if (change(now.path, [attributeEdit(now.source, now.range.tag, key, value.value)], `${key} added`, keepSelection(now, false))) {
        name.value = value.value = "";
      }
    });
    block.append(add, problem);
    return block;
  }

  // ---- Detach. ----

  const dialog = node("dialog", "create-dialog component-dialog");
  dialog.setAttribute("aria-labelledby", "component-dialog-title");
  document.body.append(dialog);
  dialog.addEventListener("keydown", (event) => { if (event.key === "Escape") event.stopPropagation(); });

  /** A dialog with a title, a body and actions; resolves to the action chosen (none on Cancel or Escape). */
  function ask(titleText: string, content: HTMLElement[], action: string, check?: () => string | undefined): Promise<boolean> {
    const form = node("form", "create-dialog__form");
    form.method = "dialog";
    const title = node("h2", "create-dialog__title", titleText);
    title.id = "component-dialog-title";
    const cancel = button("Cancel", () => dialog.close("cancel"), "button secondary");
    const confirm = node("button", "button primary", action);
    confirm.type = "submit";
    confirm.value = "confirm";
    const actions = node("div", "create-dialog__actions");
    actions.append(cancel, confirm);
    form.append(title, ...content, actions);
    form.addEventListener("submit", (event) => {
      if (check?.()) event.preventDefault();
    });
    dialog.replaceChildren(form);
    const opener = document.activeElement;
    dialog.returnValue = "";
    dialog.showModal();
    (content.map((el) => el.querySelector?.("input")).find(Boolean) as HTMLElement | undefined ?? confirm).focus();
    return new Promise((resolve) => {
      dialog.addEventListener("close", () => {
        if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
        resolve(dialog.returnValue === "confirm");
      }, { once: true });
    });
  }

  // A file's (or a page part's) markup as it will read; markup for a place
  // in a page has its later lines indented for that place, which comes off.
  function codeBlock(label: string, text: string, place?: { source: string; at: number }) {
    const figure = node("figure", "component-dialog__file");
    let shown = text;
    if (place) {
      const lead = place.source.slice(place.source.lastIndexOf("\n", place.at - 1) + 1, place.at);
      const indent = /^[ \t]*$/.test(lead) ? lead : "";
      shown = text.split(/\r?\n/).map((line, index) => (index && line.startsWith(indent) ? line.slice(indent.length) : line)).join("\n");
    }
    figure.append(node("figcaption", "component-dialog__file-name", label), node("pre", "component-dialog__code", shown));
    return figure;
  }

  async function openDetach(at: Located) {
    const result = detachMarkup(at.source, at.template, at.instance);
    const label = componentLabel(at.tag);
    const notes: HTMLElement[] = [
      node("p", "create-dialog__result", `This ${label} becomes plain markup in ${at.path}: later changes to the component no longer reach it. Undo brings the instance back.`),
      codeBlock(at.path, result.markup, { source: at.source, at: at.range.start }),
    ];
    const css = deps.sources()[at.templatePath.replace(/\.html$/, ".css")];
    if (css?.trim()) notes.push(node("p", "create-dialog__result", `The component's own styles (${at.templatePath.replace(/\.html$/, ".css")}) apply inside the component only, so they stop styling this copy; the site's stylesheets still do.`));
    if (result.dropped.length) notes.push(node("p", "create-dialog__result is-error", `The template has no single top-level element, so the instance's ${result.dropped.join(", ")} cannot be kept.`));
    if (!(await ask(`Detach this ${label}?`, notes, "Detach"))) return;
    const now = instanceAt(at.path, at.node);
    if (!now) { refuse("The instance changed meanwhile; nothing was detached."); return; }
    const markup = detachMarkup(now.source, now.template, now.instance).markup;
    change(now.path, [{ start: now.range.start, end: now.range.end, text: markup }], `${label} detached`, now.node);
  }

  // ---- Make component. ----

  /**
   * Make component (build slice 22): one click makes the element a component
   * named from its first heading, with the default slots, its card component
   * and the page CSS that styled it, as one undo step; then Edit component
   * mode opens on the new instance, the plan's notes in its bar.
   */
  async function openMakeComponent(selection: ElementMenuTarget) {
    const path = selection.path;
    const nodePath = selection.node;
    const source = deps.sources()[path];
    const stamp = deps.edits.stamp();
    // The name and the page CSS the component takes along (slice 64) are worked out by modules loaded here.
    let carry: typeof import("./component-css");
    let names: typeof import("./component-names");
    try {
      [carry, names] = await Promise.all([import("./component-css"), import("./component-names")]);
    } catch (error) {
      void handleChunkLoadFailure(error);
      refuse("Make component could not load. Try again.");
      return;
    }
    if (!stamp.holds() || deps.sources()[path] !== source) { refuse("The page or repository changed meanwhile; select the element again."); return; }
    const current = site();
    if (!nodePath || source === undefined || !current) return;
    const range = locateNativeElementRange(source, nodePath);
    if (range && range.tag.name.toLowerCase() !== selection.tag.toLowerCase()) { refuse("The page changed meanwhile; select the element again."); return; }
    if (!range?.close) { refuse("The element's end tag could not be found in the source."); return; }
    const taken = Object.keys(current.components);
    const tag = names.automaticComponentName(source.slice(range.start, range.end), taken);
    const bare = makeComponentPlan(source, range, tag, {}, taken);
    if ("error" in bare) { refuse(bare.error); return; }
    const result = await makeComponent({ path, node: [...nodePath], tag, source, range, bare, carry, stamp });
    if (typeof result === "string") return;
    const { made, loader } = result;
    const notes = [...made.notes, ...made.cards.flatMap(card => card.notes), ...(loader?.notes ?? [])];
    const madeStamp = deps.edits.stamp();
    // A mode that doesn't open (its module held past the mode's deadline: the code pane only) leaves the notes to the status line.
    const entered = await editComponent(tag, undefined, { path, node: nodePath }, notes);
    // The notes show once: in the mode's bar, else in the status line (after why the mode did not open, if it gave up).
    if (scopeHolds(madeStamp)) deps.announce([madeMessage(tag, made), ...(loader?.added ? [loader.added] : []), ...(entered === "mode" ? [] : [...(entered === "late" ? [LATE_MODE] : []), ...notes])].join(" "));
  }

  /** Make component without a dialog, using the same plan and undo step. */
  async function makeFromAgent(request: { path: string; source: string; node: number[]; tag: string; fixed?: string[] }) {
    const { path, source, node: nodePath, tag, fixed = [] } = request;
    const stamp = deps.edits.stamp();
    let carry: typeof import("./component-css");
    try {
      carry = await import("./component-css");
    } catch (error) {
      void handleChunkLoadFailure(error);
      return "Make component could not load. Try again.";
    }
    if (!stamp.holds()) return "The repository changed meanwhile. Read the page again.";
    const current = site();
    if (!current || !editable(path)) return "Open the page first.";
    // The element id was read against the source whose hash the agent gave.
    if (deps.sources()[path] !== source) return "The page changed in the editor since it was read. Read it again.";
    const range = locateNativeElementRange(source, nodePath);
    if (!range) return "That element is not on the page any more. Read the page again.";
    // A component, a document element or anything inside an instance gets the plan's own, more telling reason.
    const chain = elementChain(source, nodePath)?.map((element) => element.localName) ?? [];
    const planRefuses = componentSourceProblem({ tag: range.tag.name }) !== undefined || chain.slice(0, -1).some((name) => name.includes("-"));
    if (!planRefuses && !makeComponentOffered(chain)) return `Make component works only on ${makeComponentContainers}; <${range.tag.name}> cannot become a component here.`;
    const taken = Object.keys(current.components);
    const problem = tagNameProblem(tag, taken);
    if (problem) return problem;
    const initial = makeComponentPlan(source, range, tag, {}, taken);
    if ("error" in initial) return initial.error;
    const paths = fixedSlotPaths(initial.slots, fixed);
    if ("error" in paths) return paths.error;
    const bare = makeComponentPlan(source, range, tag, { fixed: paths.fixed }, taken);
    if ("error" in bare) return bare.error;
    const done = await makeComponent({ path, node: [...nodePath], tag, source, range, bare, carry, stamp });
    if (typeof done === "string") return done;
    const { made, loader } = done;
    return {
      tag, files: [...new Set([...madeFiles(tag, made).map(file => file.path), ...(loader?.creates.map(file => file.path) ?? []), ...(loader?.edits.keys() ?? [])])],
      slots: made.slots.filter((slot) => !slot.fixed).map((slot) => slot.name),
      cards: made.cards.map((card) => card.tag), notes: [...made.notes, ...made.cards.flatMap((card) => card.notes), ...(loader ? [loader.added, ...loader.notes].filter(Boolean) : [])],
    };
  }

  /**
   * Replaces the element with an instance, its items with card instances, and creates the new
   * component's files (and its cards', and the loader when the site lacks it) as one undo step
   * on the page (component-plans.ts). Resolves to what was made, or why nothing was.
   */
  async function makeComponent(request: { path: string; node: number[]; tag: string; source: string; range: ElementRange; bare: MakeComponentPlan; carry: typeof import("./component-css"); stamp: Stamp }) {
    const { path, stamp } = request;
    const stop = (message: string) => { refuse(message); return message; };
    if (!editable(path)) return stop("Open the page first.");
    let planned: MadePlanned | undefined;
    const outcome = await deps.edits.run(async r => {
      const plan = await makeComponentStep(r, { ...request, loader: deps.loaderPlan });
      if (!("refuse" in plan)) planned = plan;
      return plan;
    }, { since: stamp, anchor: path });
    if (!outcome.ok) return stop(outcome.reason === "stale" ? "The page, its styles or the repository changed meanwhile; no component was made." : outcome.message);
    if (outcome.message) refuse(outcome.message);
    return planned!;
  }

  /** Inserts a new blank section component's instance and creates its files as one undo step, then opens Edit component mode on it. */
  async function newComponent(tag: string, point: InsertPoint): Promise<boolean> {
    const { path } = point;
    const parent = [...point.parent], index = point.index;
    const stamp = deps.edits.stamp(), source = deps.sources()[path];
    if (source === undefined || !Object.values(site()?.routes ?? {}).includes(path)) return false;
    const selectedBefore = deps.selection();
    const before = selectedBefore?.node ? { path: selectedBefore.path, node: [...selectedBefore.node] } : undefined;
    let planned: NewPlanned | undefined;
    // The page opens first when another file is in the editor (its history takes the step).
    const outcome = await deps.edits.run(async r => {
      const plan = await newComponentStep(r, { path, source, node: [...parent, index], tag, before, loader: deps.loaderPlan,
        insert: (page, template) => nativeInsertEdit(page, parent, index, tag, template) });
      if (!("refuse" in plan)) planned = plan;
      return plan;
    }, { since: stamp, anchor: path });
    if (!outcome.ok) { refuse(outcome.reason === "stale" ? "The page or repository changed meanwhile; no component was made." : outcome.message); return false; }
    if (outcome.message) refuse(outcome.message);
    const madeStamp = deps.edits.stamp();
    const notes = planned?.loader?.notes ?? [];
    // The step refreshed the host's component registry before it resolved.
    const entered = await editComponent(tag, undefined, { path, node: [...parent, index] }, notes);
    // The loader's notes show once: in the mode's bar, else in the status line (after why the mode did not open, if it gave up).
    const made = `Made the component <${tag}>: components/${tag}/${tag}.html${planned?.loader?.added ? `. ${planned.loader.added}` : ""}`;
    const after = entered === "mode" ? [] : [...(entered === "late" ? [LATE_MODE] : []), ...notes];
    if (scopeHolds(madeStamp)) deps.announce(after.length ? `${made}${made.endsWith(".") ? "" : "."} ${after.join(" ")}` : made);
    return true;
  }

  // ---- Edit sessions: a field's (or a Structure row's) typing as one undo step. ----

  type SessionAt = { source: string; node: number[] };
  interface SessionScope<At extends SessionAt> {
    path: string;
    /** The source the session opens on. */
    source: string;
    editor: CodeEditor;
    hostProof: { isCurrent(): boolean };
    /** The workspace when the session opened. */
    stamp: Stamp;
    /** Another file whose change ends the session too (an instance's template). */
    watch?: string;
    /** What the edit acts on, found again in `expected` (refused, said so, when it moved on). */
    read: (expected?: string, proof?: { isCurrent(): boolean }) => At | undefined;
  }
  /**
   * Every write of the session is one undo step, which `close` keeps and
   * `cancel` takes back; a source that moves on without it makes it stale.
   */
  function sourceSession<At extends SessionAt>(scope: SessionScope<At>, plan: (at: At, value: string, part?: ComponentSlotPart) => RangeEdit | { error: string } | undefined, message: string) {
    const { path, editor, hostProof, stamp, read } = scope;
    const initialProof = editor.prepareHistorySources([{ path, expectedSource: scope.source, text: scope.source }]);
    if (!initialProof) return;
    let expected = scope.source, closed = false, wrote = false, writing = false, lastNode: number[] | undefined;
    // The watched file as it was: an edit to it (an agent, the code pane) ends the session too.
    const watchedAtOpen = scope.watch === undefined ? undefined : deps.sources()[scope.watch];
    // Closes this session's undo group in its own scope, even after a branch switch mounted another.
    const closeOwnGroup = typeof editor.editGroupCloser === "function" ? editor.editGroupCloser(path) : undefined;
    let proof = initialProof;
    // On the mode's template, the session keeps the mode on through a page change that moved its
    // instance; once it ends, the mode reads the page again.
    const own = mode.now()?.template === path ? { stale: () => session.stale() } : undefined;
    const ended = () => {
      if (!own || !templateSessions.delete(own)) return;
      queueMicrotask(() => mode.sync());
    };
    const close = () => {
      if (closed) return;
      closed = true;
      ended();
      const ownsGroup = wrote && hostProof.isCurrent() && proof.isCurrent() && deps.sources()[path] === expected && stamp.holds() && deps.editor() === editor;
      proof.dispose?.();
      if (ownsGroup) editor.closeActiveEditGroup(path);
      else if (wrote) closeOwnGroup?.();
    };
    const reject = () => { close(); return false; };
    const cancel = () => {
      if (closed) return false;
      const owns = wrote && hostProof.isCurrent() && proof.isCurrent() && deps.sources()[path] === expected && stamp.holds() && deps.editor() === editor;
      closed = true;
      ended();
      proof.dispose?.();
      if (!wrote) return true;
      if (!owns) { closeOwnGroup?.(); return false; }
      if (lastNode) deps.preview()?.selectAfterUpdate({ path, node: lastNode });
      const discarded = typeof editor.discardActiveEditGroup === "function" && editor.discardActiveEditGroup(path);
      if (!discarded) editor.closeActiveEditGroup(path);
      return discarded;
    };
    const session = {
      cancel,
      /** The source this session last wrote (else the one it opened on), and whether it has ended. */
      state: () => ({ expected, closed, wrote }),
      /** The source moved on without this session, or its file or scope did. */
      // (Its own write, still under way, is not "moved on": what it starts may look in here before it returns.)
      stale: () => !writing && (closed || deps.sources()[path] !== expected || (scope.watch !== undefined && deps.sources()[scope.watch] !== watchedAtOpen)
        || !hostProof.isCurrent() || !stamp.holds() || deps.editor() !== editor),
      write(value: string, part?: ComponentSlotPart) {
        if (closed) return reject();
        const at = read(expected, proof);
        if (!at) return reject();
        const edit = plan(at, value, part);
        if (!edit) return reject();
        if ("error" in edit) { refuse(edit.error); return false; }
        const next = at.source.slice(0, edit.start) + edit.text + at.source.slice(edit.end);
        if (next === at.source) return true;
        // A session's first write starts an undo step of its own, never one left open before it.
        if (!wrote && typeof editor.hasOpenEditGroup === "function" && editor.hasOpenEditGroup(path)) editor.closeActiveEditGroup(path);
        writing = true;
        try { live(path, edit, message, at.node); } finally { writing = false; }
        lastNode = at.node;
        if (deps.sources()[path] !== next) return reject();
        if (!hostProof.isCurrent()) return reject();
        const nextProof = editor.prepareHistorySources([{ path, expectedSource: next, text: next }]);
        if (!nextProof) return reject();
        proof.dispose?.(); proof = nextProof;
        expected = next;
        wrote = true;
        return true;
      },
      close,
    };
    if (own) templateSessions.add(own);
    return session;
  }

  /**
   * A Structure row's edit (a slot's, or an element's own text) on a source
   * session: a part still holding its `first` value is left as written, and
   * the text (at `node`, when it holds text and breaks alone) shows in the
   * page ahead of its write.
   */
  function rowSession(session: NonNullable<ReturnType<typeof sourceSession>>, path: string, first: Record<ComponentSlotPart, string>, node: number[] | undefined): ComponentSlotEditSession {
    const touched = new Set<ComponentSlotPart>();
    const patcher = () => { const preview = deps.preview(); return preview?.patchText && preview.vouchPatch && preview.endPatch ? preview as PreviewTextPatch : undefined; };
    let textRefused = false, patching = false, shown = first.text;
    return {
      patchable: Boolean(node && patcher()),
      stale: session.stale,
      write(part, value) {
        if (session.state().closed) return false;
        // A part still holding its first value is left as written (byte for byte).
        if (!touched.has(part) && value === first[part]) return true;
        touched.add(part);
        const ok = session.write(value, part);
        if (part === "text") textRefused = !ok;
        // Text the source refused never stays on the page: the patch ends and the page is drawn from its source.
        if (part === "text" && !ok && patching) { patcher()?.endPatch(path); patching = false; }
        if (ok && patching) patcher()?.vouchPatch(path, session.state().expected);
        return ok;
      },
      patch(text, miss) {
        const preview = patcher();
        if (!node || !preview || textRefused || session.stale()) return false;
        patching = true;
        shown = text;
        preview.patchText({ path, node: [...node] }, text, session.state().expected, miss);
        return true;
      },
      close() {
        // The page keeps the last patch only when its text is what was written; else the next render settles it.
        const kept = patching && !textRefused && !session.stale();
        session.close();
        if (patching) patcher()?.endPatch(path, kept ? { text: shown } : undefined);
        patching = false;
      },
      cancel() {
        const done = session.cancel();
        if (patching) patcher()?.endPatch(path, done ? { text: first.text } : undefined);
        patching = false;
        if (!done) refuse("The edit couldn't be undone; use Undo.");
        return done;
      },
    };
  }

  /**
   * The own text of the element at `nodePath` in `path` (a page's element, or
   * in Edit component mode a template part), when its row can edit it: the
   * file open in the editor, and the element holding text and inline
   * formatting alone (component-model.ts `elementText`).
   */
  function textRow(path: string, nodePath: readonly number[]): ElementTextModel | undefined {
    const editor = deps.editor();
    if (!editor || !editable(path)) return;
    const locate = (source: string) => {
      const range = locateNativeElementRange(source, [...nodePath]);
      const element = range && [...descendants(parseSource(source))].find(el => el.tag.start === range.tag.start);
      const value = element && elementText(source, element);
      return element && value ? { source, element, value, node: [...nodePath] } : undefined;
    };
    const opened = locate(deps.sources()[path] ?? "");
    if (!opened) return;
    return {
      lines: opened.value.lines,
      breaks: opened.value.breaks,
      open() {
        const stamp = deps.edits.stamp();
        const hostProof = editor.captureHistoryHost(path);
        const initial = locate(deps.sources()[path] ?? "");
        if (!hostProof || !initial || deps.editor() !== editor || !editable(path)) return;
        const read = (expected = initial.source, proof?: { isCurrent(): boolean }) => {
          const at = deps.sources()[path] === expected && hostProof.isCurrent() && (!proof || proof.isCurrent()) && stamp.holds() && deps.editor() === editor && editable(path)
            ? locate(expected) : undefined;
          if (!at || at.element.name !== initial.element.name) { refuse("The text changed meanwhile; edit it again."); return; }
          return at;
        };
        const session = sourceSession({ path, source: initial.source, editor, hostProof, stamp, read },
          (at, value, part) => part === "text" ? elementTextWrite(initial.source, initial.element, at.source, value) : undefined, "Text changed");
        if (!session) return;
        // Typing shows in the page ahead of its write where the page on show holds the element (not a template's part).
        const node = initial.value.plain && deps.previewPage() === path ? initial.node : undefined;
        return rowSession(session, path, { text: initial.value.lines, href: "", src: "", alt: "" }, node);
      },
    };
  }

  /** A true instance target, independent of the current canvas selection. */
  function structure(path: string, nodePath: readonly number[]): ComponentStructureModel | undefined {
    const initial = instanceAt(path, [...nodePath]);
    const editor = deps.editor();
    if (!initial || !editable(path) || !editor) return;
    const stamp = deps.edits.stamp();
    const hostProof = editor.captureHistoryHost(path);
    if (!hostProof) return;
    let images: ReturnType<typeof componentImageChoices> | undefined, links: ReturnType<typeof deps.links> | undefined;
    const read = (expectedSource = initial.source, proof?: { isCurrent(): boolean }, staleMessage = "The instance changed; reopen its field before editing.") => {
      const at = instanceAt(path, [...initial.node]);
      if (!at || !hostProof.isCurrent() || proof && !proof.isCurrent() || !stamp.holds() || deps.editor() !== editor || !editable(path)
        || at.tag !== initial.tag || at.templatePath !== initial.templatePath || at.template !== initial.template || at.source !== expectedSource) {
        refuse(staleMessage);
        return;
      }
      return at;
    };
    const attributeValue = (at: Located, name: string) => {
      const opening = document.createElement("template");
      opening.innerHTML = at.source.slice(at.range.tag.start, at.range.tag.end) + `</${at.tag}>`;
      return opening.content.firstElementChild?.getAttribute(name) ?? undefined;
    };
    // The legacy token ranges must describe the browser's actual attributes.
    const attributeSourceSafe = (at: Located) => openingSourceSafe(at.source, at.range.tag);
    const openSession = (plan: (at: Located, value: string, part?: ComponentSlotPart) => RangeEdit | { error: string } | undefined, message: string) =>
      read() ? sourceSession({ path, source: initial.source, editor, hostProof, stamp, watch: initial.templatePath, read }, plan, message) : undefined;
    // The edit a slot part's new value makes in the page: URLs checked, text only where the slot holds text.
    const slotPartEdit = (at: Located, name: string, part: ComponentSlotPart, value: string) => {
      const slot = at.slots.find(slot => slot.name === name);
      if (!slot) return;
      if (part === "src" || part === "href") {
        const problem = nativeElementUrlProblem(value, part === "src" ? ["http", "https"] : ["http", "https", "mailto", "tel"], false);
        if (problem) return { error: problem };
      }
      const descriptor = slotValue(at.source, at.template, at.instance, slot);
      if ((part === "text" && !descriptor.editable) || (part === "src" || part === "alt") && descriptor.kind !== "image" || part === "href" && descriptor.kind !== "link") return;
      return part === "text" ? slotTextEdit(at.source, at.template, at.instance, slot, value)
        : slotAttributeEdit(at, slot, part, value);
    };
    const addAttribute = (rawName: string, value: string, proof?: { isCurrent(): boolean }): ComponentAttributeResult => {
      const at = read(initial.source, proof);
      if (!at) return { error: "The instance changed; reopen Attributes before adding it.", stale: true };
      if (!attributeSourceSafe(at)) return { error: "The attribute markup is ambiguous; edit its source directly." };
      const name = rawName.trim().toLowerCase();
      const problem = attributeNameProblem(name) ?? (at.instance.attributes.some(item => item.name === name) ? `${name} is set already: change it above.` : undefined);
      if (problem) return { error: problem };
      return change(path, [attributeEdit(at.source, at.range.tag, name, value)], `${name} added`, at.node)
        ? { ok: true } : { error: "The attribute could not be added." };
    };
    return {
      host: { path, node: [...nodePath], tag: initial.tag },
      slots: initial.slots.map(slot => ({ name: slot.name, label: slotLabel(slot.name),
        kind: slotValue(initial.source, initial.template, initial.instance, slot).kind,
        value: Object.freeze(slotValue(initial.source, initial.template, initial.instance, slot)),
        shown: initial.states.get(slot.name)?.shown ?? false, filled: initial.states.get(slot.name)?.filled ?? false, whenEmpty: initial.states.get(slot.name)?.whenEmpty ?? "hidden",
        assignedNodes: (initial.instance.fills.get(slot.name) ?? []).flatMap(part => {
          const node = part.type === "element" ? elementPathAt(initial.source, part.start) : undefined;
          return node ? [node] : [];
        }),
      })),
      attributes: initial.instance.attributes.map(({ name, value }) => ({ name, value: attributeValue(initial, name) ?? value })),
      openAttribute(name) {
        const problem = /^on/i.test(name) ? attributeNameProblem(name) : undefined;
        if (problem) { refuse(problem); return; }
        return openSession((at, value) => {
          if (!attributeSourceSafe(at)) return { error: "The attribute markup is ambiguous; edit its source directly." };
          if (at.instance.attributes.filter(item => item.name === name).length !== 1) return { error: "This attribute is missing or duplicated; edit its source directly." };
          if (attributeValue(at, name) === value) return { start: 0, end: 0, text: "" };
          return attributeEdit(at.source, at.range.tag, name, value);
        }, `${name} changed`);
      },
      addAttribute,
      openAttributeAdd() {
        if (!read()) return;
        const proof = editor.prepareHistorySources([{ path, expectedSource: initial.source, text: initial.source }]);
        if (!proof) return;
        let closed = false;
        return {
          add(name, value) {
            if (closed) return { error: "Reopen Attributes before adding it.", stale: true };
            if (!read(initial.source, proof)) { closed = true; proof.dispose?.(); return { error: "The instance changed; reopen Attributes before adding it.", stale: true }; }
            const result = addAttribute(name, value, proof);
            if ("ok" in result) { closed = true; proof.dispose?.(); }
            return result;
          },
          close() { if (!closed) { closed = true; proof.dispose?.(); } },
        };
      },
      removeAttribute(name) {
        const at = read();
        if (!at || !attributeSourceSafe(at) || at.instance.attributes.filter(item => item.name === name).length !== 1) return false;
        return change(path, [attributeEdit(at.source, at.range.tag, name, undefined)], `${name} removed`, at.node);
      },
      // Read when a field asks, not for every Structure row (ticket 38).
      get images() { return images ??= componentImageChoices(deps.images(), deps.prefix()); },
      get links() { return links ??= deps.links(); },
      openImageChoice(name) {
        const at = read(), slot = at?.slots.find(item => item.name === name);
        if (!at || !slot || slotValue(at.source, at.template, at.instance, slot).kind !== "image") return;
        const proof = editor.prepareHistorySources([{ path, expectedSource: initial.source, text: initial.source }]);
        if (!proof) return;
        let closed = false;
        const close = () => { if (!closed) { closed = true; proof.dispose?.(); } };
        return {
          close,
          async choose() {
            try {
              if (closed || !read(initial.source, proof)) return false;
              const stale = "The instance changed while the image was chosen; it was not replaced.";
              // A file added in the picker is saved with this slot's address: one Undo step.
              const placement: MediaPathPlacement = { path, source: initial.source, node: [...initial.node], stale, edit(url) {
                const current = !closed && read(initial.source, proof, stale);
                const problem = nativeElementUrlProblem(url, ["http", "https"], false);
                if (problem) throw new Error(problem);
                const edit = current ? slotAttributeEdit(current, slot, "src", url) : undefined;
                if (!current || !edit) throw new Error(stale);
                return current.source.slice(0, edit.start) + edit.text + current.source.slice(edit.end);
              } };
              const uploaded = await deps.chooseImage(`${componentLabel(at.tag)} · ${slotLabel(name)}`, placement);
              if (placement.placed) return true;
              if (closed || uploaded === undefined) return false;
              const current = read(initial.source, proof, "The instance changed while the image was chosen; it was not replaced.");
              if (!current) return false;
              const problem = nativeElementUrlProblem(uploaded, ["http", "https"], false);
              if (problem) { refuse(problem); return false; }
              const edit = slotAttributeEdit(current, slot, "src", uploaded);
              return !!edit && change(path, [edit], "Image replaced", current.node);
            } catch (error) { deps.error(error); return false; }
            finally { close(); }
          },
        };
      },
      openField(name, part) {
        const session = openSession((at, value) => slotPartEdit(at, name, part, value), `${slotLabel(name)} changed`);
        return session && { write: (value: string) => session.write(value), close: session.close, cancel: session.cancel };
      },
      openSlotEdit(name) {
        const at = read();
        const slot = at?.slots.find(slot => slot.name === name);
        if (!at || !slot) return;
        const session = openSession((at, value, part) => part ? slotPartEdit(at, name, part, value) : undefined, `${slotLabel(name)} changed`);
        if (!session) return;
        const opened = slotValue(at.source, at.template, at.instance, slot);
        const first: Record<ComponentSlotPart, string> = { text: opened.lines ?? opened.text, href: opened.href ?? "", src: opened.src ?? "", alt: opened.alt ?? "" };
        // The text's element in the page, when it holds text and breaks alone: typing can show there at once.
        const fill = at.instance.fills.get(name);
        const only = fill?.length === 1 && fill[0].type === "element" ? fill[0] : undefined;
        const node = opened.editable && only?.close && only.children.every(child => child.type === "text" || child.type === "element" && child.name === "br")
          ? elementPathAt(at.source, only.start) : undefined;
        return rowSession(session, path, first, node);
      },
      setVisible(name, on) {
        const at = read(), slot = at?.slots.find(slot => slot.name === name);
        if (!at || !slot) return false;
        let changed: boolean;
        if (on) {
          const edit = fillInsertEdit(at.source, at.instance, at.slots, name, fillMarkup(at.template, slot, undefined, deps.prefix()));
          changed = !!edit && change(path, [edit], `${slotLabel(name)} shown`, at.node);
        } else {
          changed = change(path, fillRemoveEdits(at.source, at.instance, name), `${slotLabel(name)} ${at.states.get(name)?.whenEmpty === "fallback" ? "reset to the component’s default" : "hidden"}`, at.node);
        }
        if (changed) deps.preview()?.flushPendingUpdate?.();
        return changed;
      },
      selectSlot(name) {
        const at = read(); if (!at) return;
        const element = at.instance.fills.get(name)?.find(part => part.type === "element");
        deps.preview()?.selectNode({ path, node: element ? elementPathAt(at.source, element.start) ?? at.node : at.node });
      },
      opens: path === mode.now()?.template,
      edit() { if (read()) void editComponent(initial.tag, undefined, { path, node: initial.node }); },
      disconnect() { const at = read(); if (at) void openDetach(at); },
    };
  }

  return {
    /** Edit component mode (component-mode.ts): what it is, on what, and for how long. */
    mode,
    /** A part of the mode's template is being typed: a change to its page leaves the template open meanwhile. */
    typingTemplate,
    makeFromAgent,
    menuItems,
    slotMenu,
    identity,
    /** Map a reported shadow child to its verified real page instance; never guess selectors. */
    instanceSelection(selection: NativePreviewSelection): NativePreviewSelection | undefined {
      const host = selection.host;
      if (!host) return selection;
      if (!host.path || !host.node || deps.previewPage() !== host.path) return;
      const at = instanceAt(host.path, host.node);
      if (!at || at.tag !== host.tag || templateOf(at.tag)?.path !== selection.path) return;
      return { ...selection, path: at.path, node: [...at.node], tag: at.tag, host: undefined, selector: host.selector };
    },
    structure,
    textRow,
    templateRows,
    /** Whether `selection` is `template`'s root (the template edited's root cannot move, duplicate or be removed). */
    isTemplateRoot(selection: NativePreviewSelection, template: string): boolean {
      const source = deps.sources()[template];
      const root = source === undefined ? undefined : templateRoot(source);
      return Boolean(selection.path === template && root && selection.node?.join() === root.join());
    },
    /** Template removals share the slot-change transaction, including every file read. */
    removeControl(selection: NativePreviewSelection, kind: string): EditBarControl[] {
      const moded = mode.now(), node = selection.node;
      const source = deps.sources()[selection.path];
      if (!moded || moded.template !== selection.path || source === undefined || selection.paintedSource !== source || !node) return [];
      const offered = templateRemovalPlan(deps.edits.peek, selection.path, node, moded.tag, kind);
      if (!offered || "refuse" in offered) return [];
      const stamp = deps.edits.stamp();
      return [{ kind: "button", icon: "remove", label: "Remove", onPress: () => {
        const selected = deps.selection();
        if (!stamp.holds() || deps.edits.peek.source(selection.path) !== source) return;
        void deps.edits.run(r => {
          // The part was read against the bytes painted.
          if (r.source(selection.path) !== source) return { refuse: STALE_MESSAGE };
          return templateRemovalPlan(r, selection.path, node, moded.tag, kind) ?? { refuse: "This part can no longer be removed." };
        }, { since: stamp, anchor: selection.path, guard: () => mode.now()?.template === moded.template }).then(outcome => {
          if (quiet(outcome)) return;
          if (!outcome.ok || outcome.message) refuse(outcome.message!);
          else if (deps.selection() === selected || deps.selection()?.path === selection.path && deps.selection()?.node?.join() === node.join()) {
            const preview = deps.preview(), target = { path: selection.path, node: offered.node };
            preview?.selectAfterUpdate(target);
            preview?.flushPendingUpdate?.();
            preview?.selectNode(target);
          }
          deps.refreshBar();
          deps.refreshStructure?.();
        }).catch((error: unknown) => { if (stamp.holds()) refuse(error instanceof Error ? error.message : "The part could not be removed."); });
      } }];
    },
    controls,
    variantControls,
    /** The selection changed or the page re-rendered: the panel follows. */
    show,
    /** The open file or the sources changed: the canvas bar follows. */
    refresh() {
      renderBar();
      // In the mode, Structure draws the template: a change to it (code, Undo, Redo) draws it again.
      const moded = mode.now();
      const key = moded ? JSON.stringify([moded.page, moded.node, moded.chain, moded.chain.map((level) => deps.sources()[level.template])]) : "";
      if (key !== modeStructureKey) { modeStructureKey = key; if (moded) deps.refreshStructure?.(); }
    },
    editComponent,
    newComponent,
    fillInstanceSlot,
    destroy() {
      destroyed = true;
      if (chipEvent) window.removeEventListener(chipEvent, applyChip);
      destroyResize?.();
      panel.remove();
      if (barTag) deps.canvasComponent(undefined);
      mode.destroy();
      editMode?.draw(undefined);
      usedOnDropdown.destroy();
      usedOn.remove();
      dialog.remove();
    },
  };
}

export type ComponentTools = ReturnType<typeof createComponentTools>;
