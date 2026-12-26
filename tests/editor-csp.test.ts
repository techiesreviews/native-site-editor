import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { staticAssetHeaders } from "./native-save/production-headers.ts";
import { testCsp } from "./native-save/test-csp.ts";

function directives(policy: string) {
  return new Map(policy.split(";").filter((part) => part.trim()).map((part) => {
    const [name, ...sources] = part.trim().split(/\s+/);
    return [name, new Set(sources)] as const;
  }));
}


test("outside pictures widen only img-src and connect-src, preserving exact policies", () => {
  const production = directives(staticAssetHeaders(readFileSync(new URL("../public/_headers", import.meta.url), "utf8"), "/").get("Content-Security-Policy")!);
  const server = directives(testCsp);
  const common = {
    "default-src": ["'self'"], "script-src": ["'self'", "'wasm-unsafe-eval'"],
    "style-src": ["'self'", "'unsafe-inline'"], "font-src": ["'self'", "data:"],
    "media-src": ["'self'", "blob:"], "base-uri": ["'none'"],
    "frame-ancestors": ["'none'"], "form-action": ["'self'"],
  };
  const video = ["https://www.youtube-nocookie.com", "https://www.youtube.com", "https://player.vimeo.com"];
  const connect = ["'self'", "https:", "https://i.ytimg.com", "https://www.youtube.com", "https://vimeo.com", "https://i.vimeocdn.com"];
  for (const [index, policy] of [production, server].entries()) {
    const expected = new Map(Object.entries({
      ...common,
      "worker-src": index === 0 ? ["'self'"] : ["'self'", "blob:"],
      "img-src": ["'self'", "data:", "blob:", "https:", ...index === 0 ? ["https://avatars.githubusercontent.com"] : []],
      "connect-src": [...connect, ...index === 0 ? ["https://*.workers.dev"] : ["ws:", "wss:"]],
      "frame-src": ["'self'", ...index === 0 ? ["https://*.workers.dev"] : [], ...video],
    }).map(([name, values]) => [name, new Set(values)]));
    assert.deepEqual(policy, expected);
    for (const [name, sources] of policy) {
      assert.ok(!sources.has("http:") && !sources.has("*"));
      if (!["img-src", "connect-src"].includes(name)) assert.ok(!sources.has("https:"));
    }
  }
});
