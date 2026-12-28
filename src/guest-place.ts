import type { StartTag } from "../shared/html-source";
import { readPage, pageStartTags } from "./native-source-location";
import { readSource, type SourceTree } from "./page-builder/source-tree";

/** Use the preview's parser, including implied ancestors like tbody. The
 * non-browser reader can only check balanced source with matching offsets. */
export function sameGuestPlace(seen: string, now: string, path: number[], before: StartTag, after: StartTag) {
  if (seen === now) return true;
  if (typeof document === "undefined") {
    return samePlace(readSource(seen, { page: true }), readSource(now, { page: true }), path, before, after,
      (_, node) => node.type === "element" ? node.tag : undefined,
      (a, b) => seen.slice(a.start, a.end) === now.slice(b.start, b.end));
  }
  const previous = pageStartTags(seen), latest = pageStartTags(now);
  return samePlace(readPage(seen), readPage(now), path, before, after,
    (source, node) => (source === seen ? previous : latest)(node), (a, b) => a.isEqualNode(b));
}

function samePlace<N>(old: SourceTree<N>, current: SourceTree<N>, path: number[], before: StartTag, after: StartTag,
  startTag: (source: string, node: N) => StartTag | undefined, unchanged: (a: N, b: N) => boolean) {
  const target = old.at(path), here = current.at(path);
  if (!old.exact || !current.exact || !target || !here ||
    old.range(target)?.tag.start !== before.start || current.range(here)?.tag.start !== after.start) return false;
  // An implied wrapper can match only another implied wrapper of the same kind.
  const opening = (tree: SourceTree<N>, node: N) => {
    const tag = startTag(tree.source, node);
    return tag ? tree.source.slice(tag.start, tag.end) : tree.view.name(node);
  };
  const tag = opening(old, target);
  const words = old.text(target), latest = current.text(here);
  let left = old.children(), right = current.children();
  for (const [depth, index] of path.entries()) {
    if (left.length !== right.length) return false;
    const parentTag = opening(old, left[index]);
    for (const [i, sibling] of left.entries()) {
      const next = right[i];
      const start = opening(old, sibling);
      if (start !== opening(current, next)) return false;
      if (i === index || start !== parentTag || unchanged(sibling, next)) continue;
      // A neighbouring section with the same paragraph could have traded
      // places with this one. Unrelated paragraphs can still change freely.
      const other = [...path];
      other[depth] = i;
      const twin = old.at(other), replacement = current.at(other);
      if (old.text(sibling) === old.text(left[index]) ||
        twin && opening(old, twin) === tag && (old.text(twin) === words || old.text(twin) === latest) ||
        replacement && opening(current, replacement) === tag && current.text(replacement) === words) return false;
    }
    left = old.children(left[index]);
    right = current.children(right[index]);
  }
  return true;
}
