// A hero's Tone in the edit bar (components.ts `variantControls`) while its template is not read yet:
// the bar asks the Variant files for the template, which loads it and redraws the bar with Tone
// (flaky "offers Layout and Tone on its hero" in native-static-starter-create.spec.ts).
// In a browser page, as the component tools need the DOM.
import assert from "node:assert/strict";
import { test } from "node:test";
import { build } from "esbuild";
import { chromium } from "@playwright/test";
import type { createComponentTools } from "../src/page-builder/components.ts";
import type { createGuardedEdits } from "../src/guarded-edit.ts";
import type { createMemoryWorkspace } from "./fakes/memory-workspace.ts";

type SourceEditor = typeof import("../src/components/source-editor.ts");

declare global {
  var variantReadTools: typeof createComponentTools;
  var variantReadEdits: typeof createGuardedEdits;
  var variantReadWorkspace: typeof createMemoryWorkspace;
}

test("a hero whose template is not read yet gets Tone once the bar's read of it loads", async () => {
  const bundle = await build({
    stdin: { contents: `
      import { createComponentTools } from './src/page-builder/components';
      import { createGuardedEdits } from './src/guarded-edit';
      import { createMemoryWorkspace } from './tests/fakes/memory-workspace';
      globalThis.variantReadTools = createComponentTools;
      globalThis.variantReadEdits = createGuardedEdits;
      globalThis.variantReadWorkspace = createMemoryWorkspace;
    `, resolveDir: process.cwd() },
    bundle: true, write: false, format: "iife", platform: "browser", loader: { ".css": "empty", ".svg": "text" },
  });
  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: "globalThis.__name = (fn) => fn;" + bundle.outputFiles[0].text });
    const result = await page.evaluate(async () => {
      const path = "index.html", template = "components/section-hero/section-hero.html", css = "components/section-hero/section-hero.css";
      const unread: Record<string, string> = { [template]: '<section><slot name="title"></slot></section>' };
      // The page and the hero's CSS are read; its template comes only when someone asks for it.
      const sources: Record<string, string> = {
        [path]: '<!doctype html><html><head><link rel="stylesheet" href="/styles/tones.css"></head><body><main><section-hero><h1 slot="title">Hi</h1></section-hero></main></body></html>',
        [css]: ':host([data-layout="centered"]) {}',
        "styles/tones.css": "[data-tone=light] {} [data-tone=dark] {}",
      };
      const site = { routes: { "/": path }, components: { "section-hero": template } };
      const m = variantReadWorkspace({ branch: { ...sources }, open: path, site });
      const editor = { isMounted: () => true, captureHistoryHost: () => ({ isCurrent: () => true }) } satisfies Partial<SourceEditor>;
      const panelHost = document.createElement("div"), codeTitle = document.createElement("div");
      document.body.append(panelHost, codeTitle);
      const asked: string[] = [];
      let redraws = 0, settle: () => void = () => {};
      const redrawn = () => new Promise<void>((resolve) => { settle = resolve; });
      // As the editor's Variant files: a file not read yet is undefined, and asking for it loads it and redraws the bar.
      const variantFiles = {
        site: () => ({ pages: [path], components: site.components }),
        read: (file: string) => {
          if (Object.hasOwn(sources, file)) return sources[file];
          if (Object.hasOwn(unread, file)) {
            asked.push(file);
            queueMicrotask(() => { sources[file] = unread[file]; delete unread[file]; redraws++; settle(); });
          }
          return undefined;
        },
      };
      const tools = variantReadTools({ site: () => site, edits: variantReadEdits(m.workspace), sources: () => sources,
        editor: () => editor as SourceEditor, // A structure read reaches only the ports above.
        currentPath: () => path, selection: () => undefined, previewPage: () => path,
        preview: () => ({ selectAfterUpdate() {}, selectNode() {} }),
        openFile: async () => true, announce() {}, error(error) { throw error; }, images: () => [], prefix: () => "",
        chooseImage: async () => undefined, links: () => [], pageLabel: file => file, panelHost, codeTitle, canvasComponent() {},
        refreshBar() { redraws++; settle(); },
        variantFiles,
      });
      const selection = { path, node: [0, 0], tag: "section-hero" } as Parameters<typeof tools.variantControls>[0];
      const labels = () => tools.variantControls(selection).flatMap(control => control.kind === "fields" ? control.fields.map(field => field.label) : []);
      // The first ask loads the Variants reader and redraws.
      let next = redrawn();
      labels();
      await next;
      next = redrawn();
      const first = labels();
      // At most one more redraw: the template's load. The timeout only ends a test that gets none.
      await Promise.race([next, new Promise(resolve => setTimeout(resolve, 200))]);
      return { first, asked, after: labels(), redraws };
    });
    assert.deepEqual(result.first, ["Layout"], "before the template is read, the hero offers no Tone");
    assert.deepEqual(result.asked, ["components/section-hero/section-hero.html"], "the bar asks for the hero's template");
    assert.deepEqual(result.after, ["Layout", "Tone"], "once it is read, the redrawn bar offers Tone");
    assert.equal(result.redraws, 2, "one redraw for the Variants reader, one for the template");
  } finally {
    await browser.close();
  }
});
