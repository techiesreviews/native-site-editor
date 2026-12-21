import { expect, test, type Page } from "@playwright/test";
import type { EditBarModel } from "../../src/components/edit-bar";
import { forEachAwait } from "../support/await-race";

type Answer = (problem?: string) => void;
interface Harness {
  /** Shows the bar for element `node`, with the ask field, or Connect agent when `agent` is false. */
  show(node: number, agent?: boolean, name?: string): void;
  answer?: Answer;
  sent: string[];
}
declare global {
  interface Window { askBar: Harness }
}

/** The edit bar alone on a page, its ask field answered by the test. */
async function mount(page: Page, baseURL: string | undefined, width = 800) {
  await page.goto(`${baseURL}/`);
  await page.evaluate(async (frameWidth) => {
    const { createEditBar } = await import("/src/components/edit-bar.ts");
    const pane = document.createElement("div");
    pane.style.cssText = `position:fixed;inset:0;width:${frameWidth}px;background:white;z-index:9999`;
    const frame = document.createElement("div");
    frame.style.cssText = `width:${frameWidth}px;height:600px`;
    document.body.append(pane);
    pane.append(frame);
    const bar = createEditBar(pane, frame);
    const askBar: Harness = {
      sent: [],
      show(node, agent = true, name = "Remove") {
        bar.show({
          kind: "Text",
          origin: { path: "index.html", revision: "repo:1", node: [node], source: "", stamp: { holds: () => true, changed: () => undefined } },
          controls: [
            agent
              ? { kind: "prompt", label: "Ask agent", placeholder: "Ask the agent…", onSend: (text) => {
                askBar.sent.push(text);
                return new Promise((resolve) => { askBar.answer = resolve; });
              } }
              : { kind: "button", label: "Connect agent", leading: "ask", onPress: () => askBar.sent.push("connect") },
            { kind: "button", label: name, onPress: () => askBar.sent.push("button") },
          ],
        } satisfies EditBarModel, { top: 200, left: 100, width: 100, height: 40, bottom: 240, right: 200 });
      },
    };
    window.askBar = askBar;
    askBar.show(0);
  }, width);
  return { ask: page.getByRole("textbox", { name: "Ask agent" }), bar: page.locator(".edit-bar").last() };
}

test("a half-written ask waits while the agent is gone, and keys typed then press nothing", async ({ page, baseURL }) => {
  const { ask, bar } = await mount(page, baseURL);
  await ask.fill("Make this shorter");
  await ask.evaluate((field: HTMLTextAreaElement) => field.setSelectionRange(4, 4));
  await page.evaluate(() => window.askBar.show(0, false));
  await expect(bar.getByRole("button", { name: "Connect agent" })).toBeVisible();
  // Focus on the page would let Backspace remove the element; on a button Space would press it.
  await expect(bar).toBeFocused();
  await page.keyboard.press("Space");
  await page.keyboard.press("Enter");
  await page.evaluate(() => window.askBar.show(0));
  await expect(ask).toBeFocused();
  await expect(ask).toHaveValue("Make this shorter");
  expect(await ask.evaluate((field: HTMLTextAreaElement) => field.selectionStart)).toBe(4);
  expect(await page.evaluate(() => window.askBar.sent)).toEqual([]);
  await expect(bar).not.toHaveAttribute("tabindex");
  // Another element selected in between: the words were not about it.
  await page.evaluate(() => {
    const { askBar } = window;
    askBar.show(0, false);
    askBar.show(1, false);
    askBar.show(1);
  });
  await expect(ask).toHaveValue("");
  // With the agent connected too: Enter after the move sends nothing about the new element.
  await page.evaluate(() => window.askBar.show(0));
  await ask.fill("Make this longer");
  await page.evaluate(() => window.askBar.show(1));
  await expect(ask).toHaveValue("");
  await ask.press("Enter");
  expect(await page.evaluate(() => window.askBar.sent)).toEqual([]);
});

test("a failed ask keeps its words and says why until the user types or selects something else", async ({ page, baseURL }) => {
  const { ask, bar } = await mount(page, baseURL);
  const error = bar.locator(".edit-bar__ask-error");
  const fail = async () => {
    await ask.press("Enter");
    await page.evaluate(() => window.askBar.answer?.("The agent is gone."));
    await expect(error).toHaveText("The agent is gone.");
    await expect(error).toBeVisible();
  };
  await ask.fill("Make this shorter");
  await fail();
  await expect(ask).toHaveValue("Make this shorter");
  await expect(ask).toBeFocused();
  await page.keyboard.type("!");
  await expect(error).toBeHidden();
  await fail();
  await page.evaluate(() => window.askBar.show(1));
  await expect(error).toBeHidden();
});

test("an ask that fails after the user moved on leaves the new element and the focus alone", async ({ page, baseURL }) => {
  const { ask, bar } = await mount(page, baseURL);
  const points = await forEachAwait(
    (race) => {
      const send = race.port("send", async () => {
        await page.evaluate(() => window.askBar.show(0));
        await ask.fill("Make this shorter");
        await ask.press("Enter");
      });
      return {
        done: send().then(() => page.evaluate(() => window.askBar.answer?.("The agent is gone."))),
      };
    },
    async () => {
      await expect(ask).toHaveJSProperty("readOnly", true);
      await page.evaluate(() => window.askBar.show(1));
      await bar.getByRole("button", { name: "Remove" }).focus();
    },
    async () => {
      await expect(ask).toHaveJSProperty("readOnly", false);
      await expect(ask).toHaveValue("");
      await expect(bar.locator(".edit-bar__ask-error")).toBeHidden();
      await expect(bar.getByRole("button", { name: "Remove" })).toBeFocused();
    },
  );
  expect(points).toBe(1);
});

test("a redraw waits until the text being composed is done", async ({ page, baseURL }) => {
  const { ask, bar } = await mount(page, baseURL);
  await ask.focus();
  await ask.dispatchEvent("compositionstart");
  await page.evaluate(() => window.askBar.show(0, true, "Duplicate"));
  await expect(bar.getByRole("button", { name: "Remove" })).toBeVisible();
  await ask.dispatchEvent("compositionend");
  await expect(bar.getByRole("button", { name: "Duplicate" })).toBeVisible();
  await expect(ask).toBeFocused();
});

for (const [name, text] of [["no spaces", "x".repeat(400)], ["right to left", "اجعل هذا العنوان أقصر ".repeat(20)]] as const) {
  test(`a long ask stays in its box on a narrow canvas: ${name}`, async ({ page, baseURL }) => {
    const { ask, bar } = await mount(page, baseURL, 420);
    await ask.fill(text);
    const box = (await bar.locator(".edit-bar__controls").boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    await expect.poll(async () => {
      const field = (await ask.boundingBox())!, panel = (await bar.locator(".edit-bar__controls").boundingBox())!;
      return field.x >= panel.x && field.x + field.width <= panel.x + panel.width + 1 && panel.x + panel.width <= 421;
    }).toBe(true);
    expect(await ask.evaluate((field) => field.scrollWidth <= field.clientWidth)).toBe(true);
  });
}
