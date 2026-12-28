// Maps a native preview selection back to the start tag that produced it.
//
// The preview runtime reports the selected element as element-child indexes
// from its page or component root. A page is a full document whose page is
// the content of its `<body>` (shared/native-project.ts `nativePageBody`),
// which is all the preview renders, so indexes count from there; a component
// template is its whole text. Here every start tag in that part of the
// source is tagged with its offset and parsed by the same browser HTML
// parser the preview uses, so implied elements and auto-closed tags line up
// exactly; walking the indexes then yields the tag's position in the source.

import { MARK, elementEnd, sourceText, startTags, type ElementRange, type StartTag } from "../shared/html-source";
import { nativePageBody } from "../shared/native-project";
import { tagAttribute, type SourceTree } from "./page-builder/source-tree";
import { domView } from "./page-builder/rules/tree";

export * from "../shared/html-source";

export function parseMarked(html: string) {
  const tags = startTags(html);
  // The page part: a document's <body> content, or the whole of a template.
  const { start, end } = nativePageBody(html);
  let marked = "";
  let from = start;
  tags.forEach((tag, index) => {
    if (tag.start < start || tag.start >= end) return;
    marked += `${html.slice(from, tag.nameEnd)} ${MARK}="${index}"`;
    from = tag.nameEnd;
  });
  marked += html.slice(from, end);
  const template = document.createElement("template");
  template.innerHTML = marked;
  // Mirror the preview runtime's sanitizer, which drops these before render.
  template.content.querySelectorAll("script").forEach((el) => el.remove());
  template.content.querySelectorAll("meta[http-equiv]").forEach((el) => {
    if ((el.getAttribute("http-equiv") ?? "").toLowerCase() === "refresh") el.remove();
  });
  return { tags, root: template.content, end };
}

// Selection lookups repeatedly read the same bytes. Keep DOM private and leave
// parseMarked fresh for callers that own and may mutate their parsed fragment.
type ParsedSource = ReturnType<typeof parseMarked> & { ranges: Map<Element, ElementRange | undefined> };
const parsedSources = new Map<string, ParsedSource>();
const MAX_CACHED_SOURCE_BYTES = 1024 * 1024;

function parsedSource(html: string) {
  const cached = parsedSources.get(html);
  if (cached) {
    parsedSources.delete(html);
    parsedSources.set(html, cached);
    return cached;
  }
  const parsed: ParsedSource = { ...parseMarked(html), ranges: new Map() };
  parsed.tags.forEach(Object.freeze);
  if (html.length <= MAX_CACHED_SOURCE_BYTES && new TextEncoder().encode(html).length <= MAX_CACHED_SOURCE_BYTES) {
    parsedSources.set(html, parsed);
    if (parsedSources.size > 8) parsedSources.delete(parsedSources.keys().next().value!);
  }
  return parsed;
}

function frozenRange(range: ElementRange | undefined): ElementRange | undefined {
  if (!range) return undefined;
  Object.freeze(range.tag);
  if (range.close) Object.freeze(range.close);
  return Object.freeze(range);
}

function sourceRange(html: string, parsed: ParsedSource, el: Element): ElementRange | undefined {
  return markedRange(html, parsed.tags, parsed.root, el, parsed.end, parsed.ranges);
}

function tagOf(tags: StartTag[], el: Element | null | undefined) {
  if (!el?.hasAttribute(MARK)) return undefined;
  return tags[Number(el.getAttribute(MARK))];
}

// The start tag of the element at `path` (element-child indexes from the root
// of `html`), or of its deepest ancestor the parser kept a source tag for.
export function locateNativeElement(html: string, path: number[]): StartTag | undefined {
  if (!path.length) return undefined;
  const { tags, root } = parsedSource(html);
  let parent: ParentNode = root;
  let found: StartTag | undefined;
  for (const index of path) {
    const child = parent.children[index];
    if (!child) break;
    const tag = tagOf(tags, child);
    if (tag) found = tag;
    parent = child;
  }
  return found;
}

// The exact outer source range of the element at `path`, for edits that
// touch its tags or content. Undefined unless the element itself and its end
// tag map to the source unambiguously.
export function locateNativeElementRange(html: string, path: number[]): ElementRange | undefined {
  if (!path.length) return undefined;
  const parsed = parsedSource(html);
  const { root } = parsed;
  let parent: ParentNode = root;
  let el: Element | undefined;
  for (const index of path) {
    const child = parent.children[index];
    if (!child) return undefined;
    el = child;
    parent = child;
  }
  return el ? sourceRange(html, parsed, el) : undefined;
}

// The element-child index path, from the root of `html`, of the element
// whose start tag begins at `start` (the inverse of the lookups above).
export function elementPathAt(html: string, start: number): number[] | undefined {
  const { tags, root } = parsedSource(html);
  const index = tags.findIndex((tag) => tag.start === start);
  const el = index < 0 ? null : root.querySelector(`[${MARK}="${index}"]`);
  return el ? pathOf(el) : undefined;
}

/** The text content of the element at `path` (as the preview shows it) with where each unit sits in `html`, or
 * undefined unless the element and its end tag map to the source exactly. */
export function elementText(html: string, path: number[]) {
  const range = locateNativeElementRange(html, path);
  if (!range?.close) return undefined;
  const { text, starts, ends } = sourceText(html.slice(range.tag.end, range.close.start));
  const from = range.tag.end;
  return { text, starts: starts.map(at => at + from), ends: ends.map(at => at + from), from, to: range.close.start };
}

/** The offset in `html` of the text offset `at` of the element at `path` (ticket am-23: a caret typed on the page): before
 * the character at `at`, or after the last one. Undefined when the element has no exact range or `at` is past its text. */
export function sourceOffsetOfText(html: string, path: number[], at: number) {
  const found = elementText(html, path);
  if (!found || !Number.isInteger(at) || at < 0 || at > found.text.length) return undefined;
  return at < found.text.length ? found.starts[at] : found.ends.at(-1) ?? found.from;
}

/** The element whose text holds the offset `offset` of `html` (the deepest one, in the page part) and the text offset there:
 * the inverse of `sourceOffsetOfText`, to show someone's caret on the page. Undefined inside a tag, a comment or an entity. */
export function textPointAt(html: string, offset: number): { node: number[]; at: number } | undefined {
  const parsed = parsedSource(html);
  const { tags, root } = parsed;
  // The last start tag before the offset, then out through its ancestors to the first whose content holds it.
  let index = -1;
  for (let i = 0; i < tags.length && tags[i].end <= offset; i++) index = i;
  let el: Element | null = index < 0 ? null : root.querySelector(`[${MARK}="${index}"]`);
  for (; el; el = el.parentElement) {
    const range = el.hasAttribute(MARK) ? sourceRange(html, parsed, el) : undefined;
    if (!range?.close || range.tag.end > offset || offset > range.close.start) continue;
    const { starts, ends } = sourceText(html.slice(range.tag.end, range.close.start));
    const at = offset - range.tag.end;
    let k = 0;
    while (k < starts.length && starts[k] < at) k++;
    // Before the character at k (where it starts), or just after the one before it (where that one ends).
    if ((k < starts.length && starts[k] === at) || at === (k > 0 ? ends[k - 1] : 0)) return { node: pathOf(el), at: k };
    return undefined;
  }
  return undefined;
}

function pathOf(element: Element) {
  const path: number[] = [];
  for (let el: Element | null = element; el?.parentNode; el = el.parentElement)
    path.unshift([...(el.parentNode as ParentNode).children].indexOf(el));
  return path;
}

/** A node of `readPage`'s tree: the parsed page part's own nodes, opaque to callers and never mutated. */
export type PageNode = Node;

/** The opening tag alone, even for an element with an implied end tag. */
export function pageStartTags(source: string) {
  const { tags } = parsedSource(source);
  return (node: PageNode) => node.nodeType === 1 ? tagOf(tags, node as Element) : undefined;
}

const pageTrees = new WeakMap<ParsedSource, SourceTree<PageNode>>();

/**
 * The page part of `source` (a document's <body> content, else the whole
 * text) as the preview reads it: the browser's parser, scripts and refresh
 * metas dropped (`parseMarked`), as a `SourceTree` (page-builder/source-tree.ts).
 * Cached by bytes with the lookups above; the tree and its ranges are shared
 * and frozen, so callers never mutate them.
 */
export function readPage(source: string): SourceTree<PageNode> {
  const parsed = parsedSource(source);
  const cached = pageTrees.get(parsed);
  if (cached) return cached;
  const { tags, root } = parsed;
  const element = (node: PageNode | undefined): ParentNode | undefined =>
    node === undefined ? root : node.nodeType === 1 ? (node as Element) : undefined;
  const tree: SourceTree<PageNode> = Object.freeze({
    source,
    exact: true,
    view: Object.freeze(domView<PageNode>(() => false)),
    at(path: readonly number[]) {
      let el: Element | undefined;
      for (const index of path) {
        el = (el ?? root).children[index];
        if (!el) return undefined;
      }
      return el;
    },
    path: (node: PageNode) => pathOf(node as Element),
    children: (node?: PageNode) => [...(element(node)?.children ?? [])],
    elements: (node?: PageNode) => [...(element(node)?.querySelectorAll("*") ?? [])],
    range: (node: PageNode) => (node.nodeType === 1 ? sourceRange(source, parsed, node as Element) : undefined),
    attribute(node: PageNode, name: string) {
      const tag = node.nodeType === 1 ? tagOf(tags, node as Element) : undefined;
      return tag && tagAttribute(source, tag, name);
    },
    text: (node?: PageNode) => (node ?? root).textContent ?? "",
  });
  pageTrees.set(parsed, tree);
  return tree;
}

// The outer range of a marked element in a parsed source whose page part ends
// at `limit` (frozen; `ranges` keeps the ranges read, its ancestors' too).
export function markedRange(html: string, tags: StartTag[], root: ParentNode, el: Element, limit = html.length,
  ranges = new Map<Element, ElementRange | undefined>()): ElementRange | undefined {
  if (ranges.has(el)) return ranges.get(el);
  const tag = tagOf(tags, el);
  let range: ElementRange | undefined;
  // One start tag the parser made two elements of (a formatting element the
  // adoption agency cloned, mark and all) has no range of its own.
  if (tag && root.querySelectorAll(`[${MARK}="${tags.indexOf(tag)}"]`).length === 1) {
    // The element's end tag precedes the next start tag outside its subtree,
    // and its parent's end tag (walking up the parse), so the last child of a
    // same-named parent (`<div><div>…</div></div>`) has its own end tag.
    const marked = [...root.querySelectorAll(`[${MARK}]`)];
    const following = marked.slice(marked.indexOf(el) + 1).find((other) => !el.contains(other));
    let parent = el.parentElement;
    while (parent && !parent.hasAttribute(MARK)) parent = parent.parentElement;
    const parentEnd = parent ? markedRange(html, tags, root, parent, limit, ranges)?.close?.start : undefined;
    range = frozenRange(elementEnd(html, tags, tags.indexOf(tag), Math.min(tagOf(tags, following)?.start ?? limit, parentEnd ?? limit)));
  }
  ranges.set(el, range);
  return range;
}

// The innermost element named in `names` around the text offset `at` of the
// inner source `inner` (offsets as in the element's DOM text content).
export function wrapperAround(inner: string, at: number, names: string[]): ElementRange | undefined {
  const parsed = parsedSource(inner);
  const { root } = parsed;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  let seen = 0;
  let node: Node | null = null;
  for (let text = walker.nextNode(); text; text = walker.nextNode()) {
    const length = text.textContent?.length ?? 0;
    node = text;
    if (at < seen + length) break;
    seen += length;
  }
  let el = node?.parentElement ?? null;
  while (el && !names.includes(el.localName)) el = el.parentElement;
  return el ? sourceRange(inner, parsed, el) : undefined;
}

