import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import { test } from "node:test";
import { guestRecovery } from "../src/guest-recovery";

registerHooks({ load: (url, context, next) => /\.css$|\?raw$/.test(url)
  ? { format: "module", source: "export default '';", shortCircuit: true } : next(url, context) });
const { guestCopy } = await import("../src/guest-copy");

class FakeElement {
  children: FakeElement[] = [];
  content = { firstElementChild: {} };
  textContent = "";
  title = "";
  hidden = false;
  click = () => {};
  setAttribute() {}
  append(...children: FakeElement[]) { this.children.push(...children); }
  contains() { return false; }
  replaceChildren() {}
  addEventListener(name: string, handler: () => void) { if (name === "click") this.click = handler; }
}

test("a slow copy shows its check for the full time beside newer words", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  Object.defineProperty(globalThis, "document", { configurable: true, value: { createElement: () => new FakeElement() } });
  let finishWrite!: () => void;
  const write = new Promise<void>(resolve => { finishWrite = resolve; });
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: () => write } });
  t.after(() => { Reflect.deleteProperty(globalThis, "document"); Reflect.deleteProperty(navigator, "clipboard"); });
  const recovery = guestRecovery(() => {});
  const keep = (after: string) => {
    recovery.type({ t: "edit", seq: 1, session: 1, edit: { path: "index.html", node: [0], before: "", after, live: true } });
    recovery.ready();
  };
  keep("first");
  const copy = guestCopy(recovery);
  copy.show();
  const [, words, button] = Array.from(copy.box.children) as HTMLElement[];
  button.click();
  keep("second");
  copy.show();
  finishWrite();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(button.title, "Text copied");
  assert.equal(words.textContent, "second");
  assert.equal(words.hidden, false);
  t.mock.timers.tick(2000);
  copy.show();
  assert.equal(button.title, "Text copied");
  t.mock.timers.tick(500);
  assert.equal(button.title, "Copy unconfirmed text");
  assert.equal(words.textContent, "second");
});
