import type { StartTag } from "../shared/html-source";
import { readSource, type SourceNode } from "./page-builder/source-tree";

/** The same path can lead to a copy after a section moves. Check every
 * row of children on the way down, including the page's top level. */
export function sameGuestPlace(seen: string, now: string, path: number[], before: StartTag, after: StartTag) {
  if (seen === now) return true;
  const old = readSource(seen, { page: true }), current = readSource(now, { page: true });
  const target = old.at(path), here = current.at(path);
  if (!old.exact || !current.exact || target?.start !== before.start || here?.start !== after.start) return false;
  const opening = (source: string, node: SourceNode) => node.type === "element" ? source.slice(node.start, node.tag.end) : "";
  const tag = opening(seen, target);
  const words = old.text(target);
  let left = old.children(), right = current.children();
  for (const [depth, index] of path.entries()) {
    if (left.length !== right.length) return false;
    for (const [i, sibling] of left.entries()) {
      const next = right[i];
      const start = opening(seen, sibling);
      if (start !== opening(now, next)) return false;
      if (i === index || start !== opening(seen, left[index])) continue;
      if (seen.slice(sibling.start, sibling.end) === now.slice(next.start, next.end)) continue;
      // A neighbouring section with the same paragraph could have traded
      // places with this one. Unrelated paragraphs can still change freely.
      const other = [...path];
      other[depth] = i;
      const twin = old.at(other), replacement = current.at(other);
      if (old.text(sibling) === old.text(left[index]) ||
        twin && opening(seen, twin) === tag && (old.text(twin) === words || old.text(twin) === current.text(here)) ||
        replacement && opening(now, replacement) === tag && current.text(replacement) === words) return false;
    }
    left = old.children(left[index]);
    right = current.children(right[index]);
  }
  return true;
}
