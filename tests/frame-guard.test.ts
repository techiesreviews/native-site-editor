import assert from "node:assert/strict";
import { test } from "node:test";
import { ts, parse, walk, member, functionName, finding, literal, nameFindings, bindingReceiver, nodeText, moduleReferences, unallowed, staleEntries, sourceFiles, readSource, type TS, type Finding, type AllowlistEntry, type Detector } from "./support/source-guard.ts";

// `count`: how many findings the entry covers (default 1), so a new one beside it fails too.

const LINK = "src/components/preview-link.ts";
const RUNTIME = "src/components/native-preview-runtime.js";
const RULES = "src/page-builder/rules/";

const DRAFTS = "BroadcastChannel announces draft changes between editor tabs, not to the preview frame.";
const OPTIMISER = "The image optimisation Worker receives jobs and returns results independently of the preview.";
const OPTIMISER_SIDE = "The image optimisation worker endpoint replies to its owner, not to the preview frame.";
const AUDIO = "The audio preparation Worker receives one file and returns its result independently of the preview.";
const AUDIO_SIDE = "The audio preparation worker endpoint replies to its owner, not to the preview frame.";
const REQUESTS = "Same-origin BroadcastChannel naming only the workspace whose Ask agent requests changed, so this browser's other tabs reload them; no preview frame (agent-watch tests and native-agent-quiet.spec).";
const SIGNED_OUT = "Same-origin BroadcastChannel identifying which browser account signed out, or all accounts, so other editor tabs stop retaining its project memory and site copy (TOOLS-242, src/warm-copy.ts); no preview frame (warm-copy.test.ts).";
const postAllowlist: AllowlistEntry[] = [
  { file: "src/drafts.ts", match: "channel", reason: DRAFTS },
  { file: "src/warm-copy.ts", match: "signOutChannel", reason: SIGNED_OUT },
  { file: "src/components/agent-menu.ts", match: "channel", reason: REQUESTS },
  { file: "src/page-builder/media-optimise.ts", match: "worker", reason: OPTIMISER },
  { file: "src/page-builder/image-optimise.worker.ts", match: "self", reason: OPTIMISER_SIDE, count: 9 },
  { file: "src/page-builder/media-prepare.ts", match: "worker", reason: AUDIO },
  { file: "src/page-builder/audio-prepare.worker.ts", match: "self", reason: AUDIO_SIDE, count: 2 },
  { file: RUNTIME, match: "frame.contentWindow", reason: "The runtime sizes and requests its isolated measuring child; preview-wire.test.ts pins the child request shape." },
  { file: RUNTIME, match: "parent", reason: "The runtime's posts (emit and ready) are the frame side; preview-wire.test.ts pins their types and shapes.", count: 2 },
  { file: "src/preview-visit.ts", match: "port", count: 2, reason: "A preview link's visitor page answers its own service worker on the MessageChannel port each file request (slice 35) and each question of how the page is (TOOLS-468) carries, not the preview frame." },
];
const listenerAllowlist: AllowlistEntry[] = [
  { file: "src/agent-transport.ts", match: "source", reason: "Pinned agent relay WebSocket, not a preview frame; transport tests prove socket, workspace, tab and generation checks." },
  { file: "src/preview-visit.ts", match: "navigator.serviceWorker", reason: "A preview link's visitor page hears file requests from its own service worker (slice 35), each with a reply port; not the preview frame." },
  { file: "src/live-room.ts", match: "next", reason: "Live room WebSocket (ticket am-20), not a preview frame; live-room.test.ts proves it reads only its own socket's frames." },
  { file: "src/components/agent-menu.ts", match: "channel", reason: REQUESTS },
  { file: "src/drafts.ts", match: "channel", reason: DRAFTS },
  { file: "src/warm-copy.ts", match: "heard", reason: SIGNED_OUT },
  { file: "src/page-builder/media-optimise.ts", match: "worker", reason: OPTIMISER },
  { file: "src/page-builder/image-optimise.worker.ts", match: "self", reason: OPTIMISER_SIDE },
  { file: "src/page-builder/media-prepare.ts", match: "worker", reason: AUDIO },
  { file: "src/page-builder/audio-prepare.worker.ts", match: "self", reason: AUDIO_SIDE },
  { file: RUNTIME, match: "window", reason: "The frame-side host listener, measurement-only child listener and scoped child reply listener all check their sender and wire source; preview-wire.test.ts pins them.", count: 3 },
  { file: RUNTIME, match: "window.removeEventListener", reason: "Image measurement removes its scoped child reply listener on every settle path." },
];
const copiedAllowlist: AllowlistEntry[] = [
  { file: "src/page-builder/native-operations.ts", match: { text: '["p", "h1", "h2", "h3", "h4", "h5", "h6", "span", "strong", "em", "code", "pre", "a", "button", "option"]', includes: true }, reason: "textNodes constrains source-tree content and insertion destinations, including pre and option, rather than canvas text editing or repeated items (slice 24)." },
  { file: "src/page-builder/native-component-selection.ts", match: { text: '/^(h[1-6]|p|span|a|button|img|picture|blockquote|figcaption|small|label|strong|em|b|i|cite|q|mark|code)$/', includes: true }, reason: "The default isContent predicate targets page-owned content through component slot assignments, rather than inline formatting or canvas text editing (slice 24)." },
  { file: "src/components/element-icons.ts", match: { text: "p: textT, text: textT, a: link", includes: true }, reason: "The object maps element names to display icons, not membership in a builder rule." },
  { file: "src/native-structure.ts", match: { text: "p: \"Paragraph\", a: \"Link\", button: \"Button\"", includes: true }, reason: "The object maps tag names to user-facing kind labels, not a shared tag membership rule." },
  { file: "src/page-builder/component-model.ts", match: { text: "[\"h1\", \"h2\", \"h3\", \"h4\", \"h5\", \"h6\", \"p\", \"li\", \"blockquote\", \"figcaption\", \"dt\", \"dd\", \"button\", \"label\", \"summary\", \"legend\", \"caption\", \"td\", \"th\", \"address\"]", includes: true }, reason: "TEXT_BLOCKS identifies block text lines for template planning, including address, rather than inline formatting or canvas text editing." },
  { file: "src/page-builder/component-model.ts", match: { text: "[\"p\", \"h1\", \"h2\", \"h3\", \"h4\", \"h5\", \"h6\", \"span\", \"a\", \"button\", \"label\", \"em\", \"strong\", \"b\", \"i\", \"small\", \"summary\", \"legend\", \"caption\", \"dt\"]", includes: true }, reason: "PHRASING_PARENTS constrains which parents may retain detached component content, not which children are inline formatting." },
  { file: "src/page-builder/component-model.ts", match: { text: "[\"p\", \"div\", \"h1\", \"h2\", \"h3\", \"h4\", \"h5\", \"h6\", \"section\", \"article\", \"blockquote\", \"ul\", \"ol\", \"figure\"]", includes: true }, reason: "BLOCKS identifies detached block content that cannot stand inside phrasing-only parents, not repeated item kinds." },
  { file: "src/page-builder/component-model.ts", match: { text: "[\"section\", \"div\", \"article\", \"aside\", \"figure\", \"nav\", \"header\", \"footer\"]", includes: true }, reason: "Make component uses this list to offer eligible page containers, not to identify repeated items." },
  { file: "src/page-builder/native-operations.ts", match: { text: "[\"body\", \"main\", \"section\", \"article\", \"aside\", \"nav\", \"header\", \"footer\", \"div\", \"form\", \"fieldset\"", includes: true }, reason: "containers defines conservative source insertion destinations, not repeated item kinds." },
  { file: "src/page-builder/native-operations.ts", match: { text: "\"a abbr address area article aside audio b base", includes: true }, reason: "htmlNames is the HTML vocabulary used to reject catalogue and foreign names in the strict source parser." },
  { file: "src/page-builder/native-operations.ts", match: { text: "\"b big blockquote body br center code dd div", includes: true }, reason: "foreignBreakouts encodes HTML parser foreign-content breakout behaviour, not inline formatting or repeated items." },
];
const headingAllowlist: AllowlistEntry[] = [
  { file: "src/page-builder/component-model.ts", match: { text: "export function templateStructure(", includes: true }, reason: "templateStructure renders structure rows and their heading labels while unwrapping slots; it does not decide whether a card has a heading slot." },
  { file: "src/page-builder/component-model.ts", match: { text: "function planComponent(", includes: true }, reason: "planComponent chooses new component slots and names a linked title, rather than recognising an existing card heading slot." },
  { file: "src/page-builder/component-model.ts", match: { text: "export function hasHeadingSlot(template: string) {\n  return headingSlotIn(parseSource(template), sourceView(template));\n}", includes: true }, reason: "This source-template adapter delegates directly to rules/cards.ts rather than copying its heading-slot walk." },
  { file: "src/page-builder/native-operations.ts", match: { text: "const heading = node.name === \"section\" ? node.children.find", includes: true }, reason: "nativeOutline and its mapper (two findings, one walk) report section headings and slot names for the source outline, not card heading-slot eligibility.", count: 2 },
];

// One link owns host posts: any read of `postMessage` (a call, a cast, a bound or aliased method).
const framePosts: Detector = (source, file) => {
  if (file === LINK) return [];
  return nameFindings(source, file, "frame-post", name => name === "postMessage", false,
    node => nodeText(member(node)?.receiver ?? (ts.isBindingElement(node) ? bindingReceiver(node) : undefined) ?? node, node.getSourceFile()));
};

// One link owns host listeners and protocol reads; wire source names live once.
const frameListeners: Detector = (source, file) => {
  const tree = parse(source, file), hits: Finding[] = [];
  const readers = new Set(["src/components/preview-protocol.ts", LINK, RUNTIME]);
  const protectedImports = new Set(["FRAME_SOURCE", "HOST_SOURCE", "readFrameMessage"]);
  walk(tree, (node) => {
    if (file !== LINK && ts.isCallExpression(node) && literal(node.arguments[0]) === "message") {
      // Any call naming "message" first: a listener added through a bound or aliased method too.
      const access = member(node.expression);
      const receiver = access?.name === "addEventListener" ? access.receiver.getText(tree)
        : ts.isIdentifier(node.expression) && node.expression.text === "addEventListener" ? "globalThis" : node.expression.getText(tree);
      hits.push(finding(tree, node, "frame-listener", receiver));
    }
    if (file !== LINK && ts.isBinaryExpression(node) && node.operatorToken.kind === ts.SyntaxKind.EqualsToken) {
      const access = member(node.left);
      if (access?.name === "onmessage") hits.push(finding(tree, node, "frame-listener", access.receiver.getText(tree)));
      else if (ts.isIdentifier(node.left) && node.left.text === "onmessage") hits.push(finding(tree, node, "frame-listener", "globalThis"));
    }
    if (file !== "src/components/preview-wire.ts" && ["astro-native-preview", "astro-native-preview-host"].includes(literal(node) ?? "")) {
      hits.push(finding(tree, node, "wire-source"));
    }
  });
  if (!readers.has(file)) for (const ref of moduleReferences(tree)) {
    if (ref.name !== undefined ? protectedImports.has(ref.name) : /(?:^|\/)(?:preview-protocol|preview-wire)(?:\.[cm]?[jt]s)?$/.test(ref.module))
      hits.push(finding(tree, ref.node, "protocol-import"));
  }
  return hits;
};

const groups = [new Set("article li div figure a blockquote dd".split(" ")), new Set("strong em b i u s span".split(" "))];
function threeMembers(words: string[]) {
  const distinct = new Set(words);
  return groups.some((group) => [...distinct].filter((word) => group.has(word)).length >= 3);
}
// Only tag names form selector lists; ordinary words such as "in" and "an" do not.
const selectorTags = new Set("a abbr address area article aside audio b base bdi bdo blockquote body br button canvas caption cite code col colgroup data datalist dd del details dfn dialog div dl dt em embed fieldset figcaption figure footer form h1 h2 h3 h4 h5 h6 head header hgroup hr html i iframe img input ins kbd label legend li link main map mark menu meta meter nav noscript object ol optgroup option output p picture pre progress q rp rt ruby s samp script search section select slot small source span strong style sub summary sup table tbody td template textarea tfoot th thead time title tr track u ul var video wbr big center listing nobr strike tt".split(" "));
function regexWords(text: string) {
  // Escapes are regex syntax, never tag names; character classes are not lists.
  return text.slice(1, text.lastIndexOf("/")).replace(/\\(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|.)/g, " ").replace(/\[[^\]]*\]/g, " ").match(/[a-z][a-z0-9-]*/g) ?? [];
}
// Reuse the same literal forms for each group; a Set's array is visited too.
function listWords(node: TS.Node): string[] {
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((entry) => literal(entry) ?? "");
  if (ts.isObjectLiteralExpression(node)) return node.properties.map((entry) => {
    const name = entry.name;
    if (!name) return "";
    if (ts.isIdentifier(name)) return name.text;
    if (ts.isComputedPropertyName(name)) return literal(name.expression) ?? "";
    return literal(name) ?? "";
  });
  if (ts.isRegularExpressionLiteral(node)) return regexWords(node.text);
  const text = literal(node);
  if (text !== undefined) {
    const tokens = text.trim().split(/[,|\s]+/);
    if (tokens.every((token) => selectorTags.has(token) || /^[a-z][a-z0-9]*-[a-z0-9-]+$/.test(token))) return tokens;
  }
  return [];
}
function copiedLists(home: (file: string) => boolean, containsGroup: (words: string[]) => boolean, rule: string): Detector {
  return (source, file) => {
    if (home(file)) return [];
    const tree = parse(source, file), hits: Finding[] = [];
    walk(tree, (node) => {
      if (containsGroup(listWords(node))) hits.push(finding(tree, node, rule));
    });
    return hits;
  };
}
// Rules live once in src/page-builder/rules/, including lists wrapped in Set.
const copiedRuleSets = copiedLists((file) => file.startsWith(RULES), threeMembers, "copied-rule-set");
const bandTags = new Set(["article", "aside", "main", "nav", "section"]);
const reservedNames = new Set(["annotation-xml", "color-profile", "font-face", "font-face-src", "font-face-uri", "font-face-format", "font-face-name", "missing-glyph"]);
const RESERVED_HOME = "shared/custom-element-names.ts";
const copiedBandSets = copiedLists((file) => file.startsWith(RULES), (words) => [...bandTags].every((tag) => words.includes(tag)), "copied-band-set");
const copiedReservedSets = copiedLists((file) => file === RESERVED_HOME, (words) => [...new Set(words)].filter((name) => reservedNames.has(name)).length >= 3, "copied-reserved-set");
const bandAllowlist: AllowlistEntry[] = [
  { file: "src/components/element-icons.ts", match: { text: "p: textT, text: textT, a: link", includes: true }, reason: "The object maps element names to display icons rather than page banner/contentinfo ancestry.", count: 1 },
  { file: "src/native-structure.ts", match: { text: 'p: "Paragraph", a: "Link", button: "Button"', includes: true }, reason: "The object maps element names to user-facing kind labels rather than page banner/contentinfo ancestry.", count: 1 },
  { file: "src/page-builder/component-model.ts", match: { text: "/^(section|article|main|header|footer|nav|aside)$/", includes: true }, reason: "templateStructure stops heading-label discovery at nested landmarks, including header/footer, rather than deciding page banner/contentinfo ancestry.", count: 1 },
  { file: RUNTIME, match: { text: '"section,article,main,header,footer,nav,aside"', includes: true }, reason: "SECTIONING finds a heading's owning landmark for structure labels, including header/footer, rather than deciding page banner/contentinfo ancestry.", count: 1 },
  { file: "src/native-text-size.ts", match: { text: '["main", "section", "header", "footer", "nav", "article", "aside", "slot"]', includes: true }, reason: "Page containers (and slot) that get no Text size control, rather than page banner/contentinfo ancestry.", count: 1 },
  { file: "src/page-builder/native-operations.ts", match: { text: '["body", "main", "section", "article", "aside", "nav", "header", "footer", "div", "form", "fieldset"', includes: true }, reason: "containers defines conservative source insertion destinations rather than page banner/contentinfo ancestry.", count: 1 },
  { file: "src/page-builder/native-operations.ts", match: { text: '"a abbr address area article aside audio b base', includes: true }, reason: "htmlNames is the HTML vocabulary used to reject catalogue and foreign names in the strict source parser.", count: 1 },
];

const walkNames = new Set(["dropCard", "dropHeading", "dropMeaningful", "hasHeadingSlot", "cardSlot", "dropItemsSlot", "cardsOnly"]);

function headingSlotBody(body: TS.Node) {
  let headingRegex = false, slot = false;
  const headings = new Set<string>();
  walk(body, (node) => {
    if (ts.isRegularExpressionLiteral(node) && /h\[1-6\]|h[1-6](?:\|h[1-6]){2}/.test(node.text)) headingRegex = true;
    const word = literal(node);
    if (word && /^h[1-6]$/.test(word)) headings.add(word);
    if (ts.isBinaryExpression(node) && [ts.SyntaxKind.EqualsEqualsToken, ts.SyntaxKind.EqualsEqualsEqualsToken, ts.SyntaxKind.ExclamationEqualsToken, ts.SyntaxKind.ExclamationEqualsEqualsToken].includes(node.operatorToken.kind)) {
      const other = literal(node.left) === "slot" ? node.right : literal(node.right) === "slot" ? node.left : undefined;
      if (other && /name|tag/i.test(other.getText())) slot = true;
    }
  });
  return slot && (headingRegex || headings.size >= 3);
}
// Card heading-slot walks belong to rules/cards.ts; imports and calls are fine.
const headingSlotWalks: Detector = (source, file) => {
  if (file.startsWith(RULES)) return [];
  const tree = parse(source, file), hits: Finding[] = [];
  walk(tree, (node) => {
    if (!ts.isFunctionDeclaration(node) && !ts.isFunctionExpression(node) && !ts.isArrowFunction(node) && !ts.isMethodDeclaration(node)) return;
    const name = functionName(node);
    if ((name && walkNames.has(name)) || (node.body && headingSlotBody(node.body))) hits.push(finding(tree, node, "heading-slot-walk"));
  });
  return hits;
};

const guards = [
  { detect: framePosts, allowlist: postAllowlist },
  { detect: frameListeners, allowlist: listenerAllowlist },
  { detect: copiedRuleSets, allowlist: copiedAllowlist },
  { detect: headingSlotWalks, allowlist: headingAllowlist },
  { detect: copiedBandSets, allowlist: bandAllowlist },
  { detect: copiedReservedSets, allowlist: [] },
];

const sources = [...sourceFiles("src"), ...sourceFiles("shared")].map((file) => ({ file, source: readSource(file) }));
const realHits = guards.map(({ detect }) => sources.flatMap(({ source, file }) => detect(source, file)));
const FAKE = "src/components/fake.ts";

function flags(detect: Detector, source: string, rule: string) {
  const hits = detect(source, FAKE);
  assert.ok(hits.some((hit) => hit.rule === rule), source);
  assert.ok(hits.every((hit) => hit.file === FAKE && hit.line >= 1 && hit.text.length > 0));
}

test("frame posts reject frame receivers through chains, assertions, casts and aliases", () => {
  for (const source of ['frame.contentWindow?.postMessage({});', 'frame.contentWindow!.postMessage({});', '(x.contentWindow as Window).postMessage({});', 'window.postMessage({});', 'const peer = frame.contentWindow; peer.postMessage({});', 'frame.contentWindow["postMessage"]({});', '(frame.contentWindow.postMessage as Function)({});', 'const post = window.postMessage.bind(window);']) flags(framePosts, source, "frame-post");
  assert.deepEqual(unallowed(framePosts('worker.postMessage({});', "src/page-builder/media-optimise.ts"), postAllowlist), []);
  assert.deepEqual(framePosts('frame.contentWindow?.postMessage({});', LINK), []);
  assert.deepEqual(framePosts('// window.postMessage({});\nconst text = "postMessage";', FAKE), []);
});

test("frame posts report nested destructured receivers without reading synthetic positions", () => {
  for (const source of [
    'const { frame: { postMessage: send } } = api; send({});',
    'const { ["frame"]: { [`postMessage`]: send } } = api; send({});',
    'const { nested: { frame: { postMessage: send } } } = api; send({});',
  ]) {
    flags(framePosts, source, "frame-post");
    assert.ok(framePosts(source, FAKE).some(hit => hit.text === (source.includes("nested:") ? "api.nested.frame" : "api.frame")), source);
  }
});

test("frame listeners reject listeners, assignments, copied source names and protocol imports", () => {
  for (const source of ['window.addEventListener("message", receive);', 'window.onmessage = receive;', 'addEventListener("message", receive);', 'onmessage = receive;', 'window["onmessage"] = receive;', 'window.addEventListener.bind(window)("message", receive);', 'const on = window.addEventListener; on("message", receive);']) flags(frameListeners, source, "frame-listener");
  for (const source of ['const source = "astro-native-preview";', 'const source = `astro-native-preview-host`;']) flags(frameListeners, source, "wire-source");
  for (const name of ["FRAME_SOURCE", "HOST_SOURCE", "readFrameMessage"]) flags(frameListeners, `import { ${name} as renamed } from "./preview-protocol";`, "protocol-import");
  flags(frameListeners, 'import * as wire from "./preview-wire";', "protocol-import");
  assert.deepEqual(unallowed(frameListeners('worker.onmessage = receive;', "src/page-builder/media-optimise.ts"), listenerAllowlist), []);
  assert.deepEqual(frameListeners('window.addEventListener("click", receive); const text = "message";', FAKE), []);
  assert.deepEqual(frameListeners('import { readFrameMessage } from "./preview-protocol"; window.addEventListener("message", receive);', LINK), []);
});

test("copied rule sets reject arrays, object keys, regexes and plain tag lists", () => {
  for (const source of ['const tags = new Set(["article", "li", "div"]);', 'const tags = ["strong", "em", "b"];', 'const tags = { strong: true, em: true, ["span"]: true };', String.raw`const tags = /\b(?:strong|em|span)\b/;`, 'const tags = "article, li | div";', 'const tags = `strong em span`;', 'const tags = new Set(["article" as const, ("li"), "div" satisfies string]);']) flags(copiedRuleSets, source, "copied-rule-set");
  for (const source of ['const tags = ["strong", "em"];', 'const tags = ["strong", "strong", "em"];', 'const sentence = "a div in an article";', String.raw`const whitespace = /\s+\b/;`, 'const chars = /[bius]/;', 'const heading = /h[1-6]/;', 'const tags = /strong|em/i;']) assert.deepEqual(copiedRuleSets(source, FAKE), [], source);
  assert.deepEqual(copiedRuleSets('const tags = ["article", "li", "div"];', `${RULES}fake.ts`), []);
});

test("page-band guard rejects all five tags in each literal form, but not four", () => {
  for (const source of ['const tags = ["article", "aside", "main", "nav", "section"];', 'const tags = new Set(["article", "aside", "main", "nav", "section"]);', 'const tags = { article: true, aside: true, main: true, nav: true, section: true };', 'const tags = /article|aside|main|nav|section/;', 'const tags = "article, aside, main, nav, section";']) flags(copiedBandSets, source, "copied-band-set");
  for (const source of ['const tags = ["article", "aside", "main", "nav"];', 'const tags = /article|aside|main|nav/;', 'const tags = "article, aside, main, nav";', 'const tags = ["article", "aside", "main", "nav", "nav"];']) assert.deepEqual(copiedBandSets(source, FAKE), [], source);
  assert.deepEqual(copiedBandSets('const tags = ["article", "aside", "main", "nav", "section"];', `${RULES}page-bands.ts`), []);
});

test("reserved-name guard rejects three distinct names in each literal form, but not two", () => {
  for (const source of ['const names = ["annotation-xml", "color-profile", "font-face"];', 'const names = new Set(["annotation-xml", "color-profile", "font-face"]);', 'const names = { "annotation-xml": true, "color-profile": true, "font-face": true };', 'const names = /annotation-xml|color-profile|font-face/;', 'const names = "annotation-xml, color-profile, font-face";']) flags(copiedReservedSets, source, "copied-reserved-set");
  for (const source of ['const names = ["annotation-xml", "color-profile"];', 'const names = /annotation-xml|color-profile/;', 'const names = "annotation-xml, color-profile";', 'const names = ["annotation-xml", "color-profile", "color-profile"];']) assert.deepEqual(copiedReservedSets(source, FAKE), [], source);
  const source = 'const names = ["annotation-xml", "color-profile", "font-face"];';
  assert.deepEqual(copiedReservedSets(source, RESERVED_HOME), []);
  assert.equal(copiedReservedSets(source, `${RULES}fake.ts`).length, 1, "reserved names have only the shared home");
});

test("heading-slot guard rejects named declarations and renamed heading-slot walks", () => {
  for (const name of walkNames) {
    for (const source of [`function ${name}() {}`, `const ${name} = () => true;`, `let ${name} = function () {};`, `class Cards { ${name}() {} }`]) flags(headingSlotWalks, source, "heading-slot-walk");
  }
  flags(headingSlotWalks, 'function renamed(node) { return /^h[1-6]$/.test(node.localName) && node.localName === "slot"; }', "heading-slot-walk");
  flags(headingSlotWalks, 'const renamed = node => ["h1", "h2", "h3"].includes(node.name) && "slot" === node.name;', "heading-slot-walk");
  for (const source of ['import { hasHeadingSlot } from "../page-builder/rules/cards"; hasHeadingSlot(roots, view);', 'function heading(node) { return /^h[1-6]$/.test(node.localName); } function slot(node) { return node.localName === "slot"; }', 'function label(node) { return ["h1", "h2"].includes(node.name) && node.name === "slot"; }']) assert.deepEqual(headingSlotWalks(source, FAKE), [], source);
  assert.deepEqual(headingSlotWalks('function hasHeadingSlot() {}', `${RULES}cards.ts`), []);
});

test("real source tree keeps one frame link and one home for shared rules", () => {
  const hits = guards.flatMap(({ allowlist }, index) => unallowed(realHits[index], allowlist));
  assert.equal(hits.length, 0, hits.map((hit) => `${hit.file}:${hit.line} ${hit.rule}: ${hit.text.slice(0, 150)}`).join("\n"));
});

test("every allowlist entry still matches a detector finding and gives a reason", () => {
  guards.forEach(({ allowlist }, index) => assert.deepEqual(staleEntries(realHits[index], allowlist), []));
  const entry = { file: FAKE, match: "worker", reason: "Worker channel." };
  assert.deepEqual(staleEntries(framePosts('worker.postMessage({});', FAKE), [entry]), []);
  assert.deepEqual(staleEntries(framePosts('worker.send({});', FAKE), [entry]), [entry]);
  assert.deepEqual(staleEntries(framePosts('worker.postMessage({}); worker.postMessage({});', FAKE), [entry]), [entry], "a second finding under one entry fails");
  assert.deepEqual(staleEntries(framePosts('worker.postMessage({}); worker.postMessage({});', FAKE), [{ ...entry, count: 2 }]), []);
});
