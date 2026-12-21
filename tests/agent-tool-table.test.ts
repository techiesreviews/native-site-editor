// The agent tool table (shared/agent-tool-table.ts) against every place that runs a tool: the
// Worker's MCP registrations, the tab's registries per route, and applySiteCommand's cases.
// Types catch the rest: the routes' own tool types must name the table's tools (the table's
// `agrees` checks), applySiteCommand must handle every operation, and an MCP registration
// must name a table row.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { createMcpHandler } from "@modelcontextprotocol/server";
import type { AgentCommand, AgentCommandArgs } from "../shared/agent.ts";
import { agentMediaArgsProblem } from "../shared/agent-media-args.ts";
import { mediaTools } from "../shared/agent-media.ts";
import { requestTools } from "../shared/agent-requests.ts";
import { AGENT_ARGUMENT_HINT, agentTools, agentToolsOn, isAgentOperation, isAtomicOperation, mcpTools, nextStep, type AgentOperation, type AgentToolName } from "../shared/agent-tool-table.ts";
import { SITE_INSTRUCTIONS_OPENING, siteInstructions } from "../worker/site-conventions.ts";
import { applySiteCommand, atomicAgentCommand, type AgentSiteActions } from "../src/agent-site.ts";
import { createAgentEditTools } from "../src/agent-tools-edit.ts";
import { createAgentMediaTools } from "../src/agent-tools-media.ts";
import { createAgentReadTools } from "../src/agent-tools-read.ts";
import type { AgentRecords } from "../src/agent-records.ts";
import type { AgentReadPorts } from "../src/agent-tools-read.ts";
import { createRequestTools } from "../src/agent-watch.ts";
import { hubOperation, type HubStorage } from "../worker/agent-store.ts";
import { createSiteServer, toolRegistrations } from "../worker/mcp.ts";

// The fakes below hold only what the code reaches before it answers or refuses (tools/list reads no
// connection field, a probe stops at its first check); each is typed by that part, then cast whole.
type Connection = Parameters<typeof createSiteServer>[0];
type Env = Parameters<typeof createSiteServer>[1];

const names = Object.keys(agentTools) as AgentToolName[];
const operations = [...new Set(Object.values(agentTools).flatMap(row => "operation" in row ? [row.operation] : []))];

async function toolsList() {
  const connection: Pick<Connection, "id" | "workspace"> & { grant: Pick<Connection["grant"], "generation">; repo: Pick<Connection["repo"], "full_name"> } =
    { id: "grant-1", grant: { generation: 1 }, workspace: { account: "lex", repo: "lex/starter", repoId: 1, branch: "main" }, repo: { full_name: "lex/starter" } };
  const env: Partial<Env> = {};
  const handler = createMcpHandler(() => createSiteServer(connection as Connection, env as Env), { legacy: "stateless", responseMode: "json", maxSubscriptions: 0 });
  const body = { jsonrpc: "2.0", id: 1, method: "tools/list" };
  const response = await handler.fetch(new Request("https://editor.example/mcp", { method: "POST", body: JSON.stringify(body),
    headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream", "MCP-Protocol-Version": "2025-11-25" } }), { parsedBody: body } satisfies Parameters<typeof handler.fetch>[1]);
  const text = await response.text();
  const data = text.split("\n").find(line => line.startsWith("data: "))?.slice(6) ?? text;
  return (JSON.parse(data) as { result: { tools: { name: string }[] } }).result;
}

test("MCP tools/list is dev's: same tools, order, descriptions, schemas and hints", async () => {
  const result = await toolsList();
  assert.deepEqual(result.tools.map(tool => tool.name), [
    "get_site", "list_files", "read_file", "export_site", "get_page", "get_command_status", "edit_file", "write_file",
    "move_file", "delete_file", "create_page", "set_page_details", "open_page", "inspect_preview", "screenshot_preview", "working_here", "list_media",
    "preview_media", "remove_media", "keep_media", "restore_media", "replace_media", "frame_image", "place_media",
    "improve_images", "loop_video", "video_still", "write_subtitles", "describe_media", "change_collection",
    "adding_settings", "make_component", "add_section", "move_section", "remove_section", "discard_change", "wait_for_requests",
    "get_selection", "reply_to_request", "ask_user",
  ]);
  // The whole tools/list result as dev (3c5518e4) answered it, before the table; since ticket 52,
  // get_command_status's description names the waiting state; since ticket 10, edit_file and the section tools
  // say an edit lands while its own part is unchanged; since ticket am-11, every tool takes the caller's own name (agent);
  // since ticket am-13, wait_for_requests says a follow-up on any request brings it back, to the agent on it first,
  // and reply_to_request that only an agent that read the user's latest message replies; since ticket am-14,
  // screenshot_preview (no requestId: it keeps no receipt) and working_here follow inspect_preview; since ticket am-15,
  // discard_change follows remove_section and ask_user ends the list; since ticket am-17, wait_for_requests says
  // it runs as a long job where the app runs MCP tasks.
  assert.equal(createHash("sha256").update(JSON.stringify(result)).digest("hex"), "155958c8b83ee22fbd55cdf84f49c01492527629c73c1f5f3c19a9f283348aad");
  for (const tool of result.tools as { name: string; inputSchema?: { properties?: Record<string, { type?: string; description?: string }>; required?: string[] } }[]) {
    const agent = tool.inputSchema?.properties?.agent;
    assert.equal(agent?.type, "string", tool.name);
    assert.equal(agent?.description, AGENT_ARGUMENT_HINT, tool.name);
    assert.ok(!tool.inputSchema?.required?.includes("agent"), tool.name);
  }
});

test("every change names the step after it, and these are the lines (ticket am-14)", () => {
  const answer = "If a request asked for it, answer it with reply_to_request.";
  const look = `Check how it looks with screenshot_preview (its page and section, and width phone). ${answer}`;
  const listed = `list_media shows it now. ${answer}`;
  assert.deepEqual(Object.fromEntries(names.flatMap(name => nextStep(name) ? [[name, nextStep(name)]] : [])), {
    edit_file: look, write_file: look,
    move_file: `list_files shows it at its new path, and get_site the pages at their URLs. ${answer}`,
    delete_file: `list_files shows the files now. ${answer}`,
    create_page: "Add sections to it with add_section, then check it with screenshot_preview.",
    set_page_details: answer,
    screenshot_preview: `Fix what looks wrong and check again. ${answer}`,
    working_here: "Make your change. Call working_here again when you move on, and with done when you finish.",
    remove_media: listed, keep_media: listed, restore_media: listed,
    replace_media: look, frame_image: look, place_media: look, improve_images: look, loop_video: look, video_still: look,
    write_subtitles: listed, describe_media: listed, change_collection: listed, adding_settings: listed,
    make_component: look,
    add_section: "Fill it with edit_file (get_page gives its id and the page's hash), then check it with screenshot_preview.",
    move_section: look, remove_section: `Check how the page looks with screenshot_preview (and width phone). ${answer}`,
    discard_change: `Check the page with screenshot_preview. ${answer}`,
  });
  // working_here with done: the agent finished, so the step after is answering, not making its change.
  assert.equal(nextStep("working_here", { done: true }), answer);
  assert.equal(nextStep("working_here", { page: "/", section: "1.0" }), nextStep("working_here"));
  // Every tool that changes the site has one; request tools answer with their own message.
  for (const name of names) {
    const row: { route: string; effect: string } = agentTools[name];
    if (row.effect !== "read" && row.route !== "requests") assert.ok(nextStep(name), name);
  }
});

test("the server's instructions open with a summary that stands alone in Codex's first 512 characters (ticket am-14)", () => {
  assert.equal(SITE_INSTRUCTIONS_OPENING, "Native Site Editor: edit the user's website through their open editor tab. " +
    "Start with get_site; pins come from wait_for_requests: the user's requests about an element, which you answer with reply_to_request. " +
    "Every edit is an unsaved draft the user reviews and publishes. " +
    "Before changing a section, show it with working_here; after a change, check it with screenshot_preview (also width phone). " +
    "Name yourself with agent in every call. Read native-site://conventions before larger changes.");
  assert.ok(siteInstructions.startsWith(`${SITE_INSTRUCTIONS_OPENING} `));
  assert.ok(SITE_INSTRUCTIONS_OPENING.length <= 512, String(SITE_INSTRUCTIONS_OPENING.length));
  assert.ok(siteInstructions.slice(0, 512).includes("Start with get_site; pins come from wait_for_requests"));
  // Claude Code reads the first 4,096.
  assert.ok(siteInstructions.length <= 4096, String(siteInstructions.length));
});

test("the Worker registers exactly the table's MCP tools, in table order", async () => {
  assert.deepEqual((await toolsList()).tools.map(tool => tool.name), mcpTools);
  assert.deepEqual(names.filter(name => !mcpTools.includes(name as never)), ["get_request"]);
});

test("registration follows the given order and refuses a missing, an extra or a doubled tool", () => {
  const added: string[] = [];
  const registrations = (...tools: string[]) => {
    const pending = toolRegistrations<string>();
    for (const tool of tools) pending.add(tool, () => { added.push(tool); });
    return pending;
  };
  registrations("a", "b").inOrder(["b", "a"]);
  assert.deepEqual(added, ["b", "a"]);
  // A call for one tool registers that tool alone; the whole table is still checked.
  added.length = 0;
  registrations("a", "b").inOrder(["b", "a"], "a");
  assert.deepEqual(added, ["a"]);
  assert.throws(() => registrations("a").inOrder(["a", "b"], "a"), /The MCP tool b has no registration/);
  assert.throws(() => registrations("a").inOrder(["a", "b"]), /The MCP tool b has no registration/);
  assert.throws(() => registrations("a", "c").inOrder(["a"]), /MCP tools outside the tool table: c\./);
  assert.throws(() => registrations("a", "b", "a"), /The MCP tool a is registered twice/);
});

test("each route's browser registry runs exactly the table's tools of that route", async () => {
  const workspace = { account: "lex", repoId: 1, branch: "main" };
  const portsFake: Partial<AgentReadPorts> = { files: () => undefined, stamp: () => ({ holds: () => true, changed: () => undefined }),
    context: async () => undefined, source: () => undefined };
  const recordsFake: Pick<AgentRecords, "receipt" | "status"> = { receipt: async () => undefined, status: () => Promise.reject(new Error("no records")) };
  const ports = portsFake as AgentReadPorts, records = recordsFake as AgentRecords, run = async () => undefined;
  const edit = createAgentEditTools({ workspace, ports, records, run });
  const media = createAgentMediaTools({ workspace, ports, records, run });
  const read = createAgentReadTools(ports);
  const requests = createRequestTools({ workspace, list: async () => [], save: async () => true });
  // Every table tool goes to every registry, so each request names tools outside its route's type.
  type Edit = Parameters<typeof edit.run>[0];
  type Media = Parameters<typeof media.run>[0];
  type Requests = Parameters<typeof requests.run>[0];
  const registries: [string[], (tool: AgentToolName) => Promise<{ ok: boolean; message?: string; value?: unknown }>][] = [
    [agentToolsOn("read"), tool => read.run(tool, {})],
    [agentToolsOn("edit", "status"), tool => edit.run({ operation: tool === "get_command_status" ? "status" : "edit", tool, args: {}, id: "mcp-1", grantId: "grant-1", createdAt: 1 } as Edit, 1, () => false)],
    [agentToolsOn("media"), tool => media.run({ operation: "media", tool, path: "", args: {}, id: "mcp-1", grantId: "grant-1", createdAt: 1 } as Media, 1, () => false)],
    [agentToolsOn("requests"), tool => requests.run({ operation: "requests", tool, args: {}, grantId: "grant-1" } as Requests, () => false, Date.now())],
  ];
  for (const [tools, runTool] of registries) {
    for (const tool of names) {
      const result = await runTool(tool);
      const unknown = /Unknown (?:browser|request) tool/.test(String(result.message ?? ""));
      assert.equal(unknown, !tools.includes(tool), `${tool} in the ${tools.join(", ")} registry`);
    }
  }
  assert.deepEqual([...mediaTools], agentToolsOn("media"));
  assert.deepEqual([...requestTools], agentToolsOn("requests"));
});

/** Arguments each Media command's own checks accept, so the probe reaches its case. */
const probeArgs: Partial<Record<AgentOperation, AgentCommandArgs>> = {
  keep_media: { files: ["a.png"] }, remove_media: { files: ["a.png"] }, replace_media: { file: "a.png", with: "b.png" },
  frame_image: { element: "0" }, loop_video: { element: "0" }, place_media: { file: "a.png", element: "0" },
  video_still: { file: "v.mp4", moment: 1 }, write_subtitles: { file: "v.mp4", text: "" },
  describe_media: { file: "a.png", text: "A picture" }, change_collection: { action: "new", name: "Holidays" },
};

test("applySiteCommand has a case for every table operation, and only the table's operations are admitted", async () => {
  // Every action throws "reached": a command that gets past its own checks reaches one in its case. The Proxy
  // stands in for every member of AgentSiteActions at once, so it cannot be typed member by member.
  const actions = new Proxy({}, { get: () => () => { throw new Error("reached"); } }) as AgentSiteActions;
  const command = (operation: string): AgentCommand => ({ id: "mcp-1", operation: operation as AgentOperation, path: "index.html",
    args: probeArgs[operation as AgentOperation] ?? {}, content: "", branch: "main", commit: "c".repeat(40), state: "pending", createdAt: 1 });
  const cannot = /cannot apply that change/;
  for (const operation of [...operations, "update_active_draft", "create_file_draft"]) {
    assert.ok(isAgentOperation(operation), operation);
    assert.equal(agentMediaArgsProblem(operation as AgentOperation, command(operation).args!, "index.html"), undefined, operation);
    await assert.rejects(applySiteCommand(actions, command(operation)), (error: Error) => !cannot.test(error.message), operation);
  }
  assert.equal(isAgentOperation("edit_file"), false, "edit_file arrives as write_file");
  await assert.rejects(applySiteCommand(actions, command("rename_site")), cannot);
});

test("the draft/receipt transaction takes the table's atomic commands, as before the table", () => {
  const atomic = [...operations, "update_active_draft", "create_file_draft"].filter(isAtomicOperation);
  assert.deepEqual(atomic.sort(), ["add_section", "create_file_draft", "create_page", "delete_file", "discard_change", "make_component", "move_file",
    "move_section", "remove_section", "set_page_details", "update_active_draft", "write_file"]);
  // atomicAgentCommand reads the operation only.
  assert.equal(atomicAgentCommand({ operation: "write_file" } satisfies Pick<AgentCommand, "operation"> as AgentCommand), true);
  assert.equal(atomicAgentCommand({ operation: "place_media" } satisfies Pick<AgentCommand, "operation"> as AgentCommand), false);
});

test("the hub refuses anything but a grant operation before touching storage", async () => {
  const calls: string[] = [];
  const storage: HubStorage = {
    get: async () => { calls.push("get"); return undefined; },
    put: async () => { calls.push("put"); },
    delete: async () => { calls.push("delete"); },
  };
  for (const action of [null, undefined, "add-grant", 7, [], {}, { type: "queue" }, { type: "context" }, { type: { toString: () => "add-grant" } }]) {
    const refused = await hubOperation(storage, action, async () => { calls.push("alarm"); });
    assert.equal(refused.status, 400, JSON.stringify(action));
    assert.deepEqual(await refused.json(), { error: "Unknown agent operation." });
  }
  assert.deepEqual(calls, []);
});
