// MCP tool_search without breaking the prompt cache (Stage 4.1b, D191; pi-pocket 0.27.0 tool-search.ts, its wire test
// 9ed4cf59, codemode fd3b468c): src/mcp/tool-search.ts and src/codemode.ts's nested images.
// - pure: exact names before BM25, the compat test, the codemode text, the images of a nested value;
// - on the wire: an in-process openAgent (a fake MCP source over InMemoryTransport to the fixture's fakeMcpServer, as in
//   tests/mcp-agent.test.ts) whose model is a CLIProxyAPI-like provider (src/models.ts buildCliproxyProvider) aimed at a
//   fake Anthropic endpoint on 127.0.0.1 that records each request body. A model without tool changes in the messages,
//   code mode on: tool_search loads nothing and says how to call the tool from a script, the tools list of every request
//   of the conversation is the same, a script's call of the deferred tool works and its image reaches the model (the next
//   request's tool_result); a model with them (compat): the tool comes in a tool_addition block, the list the same;
//   code mode off: the tool is loaded into the list (the cache prefix is written again once, D191).
// No network beyond 127.0.0.1, no MCP process, no real model.
// Run: bun test tests/mcp-tool-search.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import * as A from "../src/agent.ts";
import { MAX_NESTED_IMAGES, nestedImages } from "../src/codemode.ts";
import { effectiveServers } from "../src/mcp/config.ts";
import { createToolCache } from "../src/mcp/tool-cache.ts";
import { codemodeUse, exactNames, TOOL_SEARCH_LIMIT, TOOL_SEARCH_SCHEMA_CHARS } from "../src/mcp/tool-search.ts";
import { personRequest, type McpToolSource } from "../src/mcp/tools.ts";
import { MCP_LIMIT_DEFAULTS, type McpDoc, type McpServer } from "../src/mcp/types.ts";
import { buildCliproxyProvider } from "../src/models.ts";
import { extensionDefaults } from "../src/features/extensions.ts";
import { SESSION_HISTORY_EXTENSION } from "../src/recall.ts";
import { StableHeadDoc } from "../src/stable-request.ts";
import { TODO_EXTENSION } from "../src/todo.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { fakeMcpServer, type FakeTool } from "./fixtures/fake-mcp.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-mcp-search-");
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("the pure parts", () => {
  test("exact names, how to call from a script, a nested value's images", () => {
    const waiting = ["mcp__a__x", "mcp__a__y"];
    expect(exactNames("mcp__a__x", waiting)).toEqual(["mcp__a__x"]);
    expect(exactNames(" mcp__a__y, mcp__a__x mcp__a__y ", waiting)).toEqual(["mcp__a__y", "mcp__a__x"]);
    expect([exactNames("mcp__a__x weather", waiting), exactNames("", waiting), exactNames(" , ", waiting)]).toEqual([undefined, undefined, undefined]);
    expect(TOOL_SEARCH_LIMIT).toBe(2);
    const use = codemodeUse([{ name: "mcp__a__x", description: " Does x.\n", parameters: { type: "object", properties: { q: { type: "string" } } } }]);
    expect(use).toBe('## mcp__a__x\nCall it from a codemode script: await tools.mcp__a__x({ ...args })\nDoes x.\nParameters (JSON Schema): {"type":"object","properties":{"q":{"type":"string"}}}');
    const big = codemodeUse([{ name: "mcp__a__y", parameters: { description: "z".repeat(TOOL_SEARCH_SCHEMA_CHARS) } }]);
    expect(big).toContain('[cut: the schema is longer; api("mcp__a__y") in a script gives all of it]');
    const img = { type: "image", data: "AAAA", mimeType: "image/png" };
    expect(nestedImages(img)).toEqual([img]);
    expect(nestedImages([{ type: "text", text: "t" }, img, { type: "image", data: 1 }])).toEqual([img]);
    expect([nestedImages("text"), nestedImages(undefined), nestedImages({ type: "image" })]).toEqual([[], [], []]);
    expect(MAX_NESTED_IMAGES).toBe(4);
  });
});

// ---- the fake MCP source (the McpToolSource the agent reads; tests/mcp-agent.test.ts has the full one)
function fakeSource(root: string) {
  const cache = createToolCache({ root, log: () => {} });
  const doc: McpDoc = { version: 1, servers: [], projects: {}, runtimes: {} };
  const clients = new Map<string, Client>();
  const toolFns = new Set<(id: string) => void>(), configFns = new Set<() => void>();
  const source: McpToolSource = {
    effective: (p) => effectiveServers(doc, p, true).map((e) => ({ ...e, status: { config: "ok" } as any })),
    cachedTools: (id) => cache.get(id),
    acquire: async (id) => clients.get(id)!,
    instancesOf: () => [],
    onToolsChanged: (fn) => { toolFns.add(fn); return () => toolFns.delete(fn); },
    onConfigChange: (fn) => { configFns.add(fn); return () => configFns.delete(fn); },
  };
  return {
    source,
    async add(s: McpServer, tools: FakeTool[]) {
      const [ct, st] = InMemoryTransport.createLinkedPair();
      const fake = fakeMcpServer({ stderr: () => {}, tools, notify: (m) => void st.send(m as any).catch(() => {}) });
      st.onmessage = (m: any) => { void fake.handle(m).then((r) => r && st.send(r as any)).catch(() => {}); };
      await st.start();
      const client = new Client({ name: "test", version: "1" }, { capabilities: {} });
      await client.connect(ct);
      clients.set(s.id, client);
      doc.servers.push(s);
      cache.record(s.id, s.name, (await client.listTools()).tools, client.getInstructions());
      for (const fn of toolFns) fn(s.id);
      for (const fn of configFns) fn();
    },
    async close() { for (const c of clients.values()) await c.close().catch(() => {}); },
  };
}
const P = `pwire${TAG.replace(/[^a-z0-9]/g, "").slice(0, 6).padEnd(6, "x")}`;
const big: McpServer = {
  id: "mwireabcdef", name: "big", scope: "project", projectId: P, transport: "stdio", enabled: true,
  stdio: { launch: { kind: "command", command: "/usr/local/bin/bun", args: [] }, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: {} },
  install: { seq: 0 }, limits: { ...MCP_LIMIT_DEFAULTS }, tools: { exposure: "deferred", disabled: [] },
  instructions: false, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
} as McpServer;
const ZETA: FakeTool[] = Array.from({ length: 6 }, (_, i) => ({ name: `zeta${i}`, description: `Zeta tool number ${i}`, inputSchema: { type: "object", properties: { n: { type: "number" } } } }));
ZETA.push({ name: "shot", description: "Takes a screenshot", inputSchema: { type: "object" }, result: { content: [{ type: "text", text: "a picture" }, { type: "image", data: PNG_1x1, mimeType: "image/png" }] } });

// ---- the fake Anthropic endpoint: what each request asked for, and a scripted answer to its last message
type Body = { model: string; tools?: { name: string }[]; messages: any[] };
const bodies: Body[] = [];
const sse = (events: object[]) => events.map((e) => `event: ${(e as any).type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
/** The answer to a request: a tool call for "STEP:<name> <json>" in the last user text, else "ok". */
function answer(body: Body) {
  const last = body.messages.at(-1);
  const blocks = typeof last?.content === "string" ? [{ type: "text", text: last.content }] : (last?.content ?? []);
  const text = blocks.filter((b: any) => b?.type === "text").map((b: any) => b.text).join("\n");
  // (a summary request has no tools: its text quotes the conversation's steps)
  const step = !(body.tools ?? []).length || blocks.some((b: any) => b?.type === "tool_result") ? null : /STEP:(\w+) (.+)$/m.exec(text);
  const usage = { input_tokens: 10, output_tokens: 5 };
  const block = step
    ? [{ type: "content_block_start", index: 0, content_block: { type: "tool_use", id: `toolu_${bodies.length}`, name: step[1], input: {} } },
       { type: "content_block_delta", index: 0, delta: { type: "input_json_delta", partial_json: step[2] } }]
    : [{ type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
       { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "ok" } }];
  return sse([
    { type: "message_start", message: { id: "m", type: "message", role: "assistant", model: body.model, content: [], stop_reason: null, usage } },
    ...block, { type: "content_block_stop", index: 0 },
    { type: "message_delta", delta: { stop_reason: step ? "tool_use" : "end_turn" }, usage: { output_tokens: 5 } },
    { type: "message_stop" },
  ]);
}

let endpoint: ReturnType<typeof Bun.serve>;
let agent: Awaited<ReturnType<typeof A.openAgent>>;
let fx: ReturnType<typeof fakeSource>;
let mode: "on" | "off" = "on";
const dir = join(tmp, "ws");
mkdirSync(dir, { recursive: true });
beforeAll(async () => {
  endpoint = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: async (req) => {
    const body = (await req.json()) as Body;
    // (a title request has no tools: the conversation's requests are the ones with tools)
    if ((body.tools ?? []).length) bodies.push(body);
    return new Response(answer(body), { headers: { "content-type": "text/event-stream" } });
  } });
  process.env.PIAYN_WIRE_TEST_KEY = `wire-key-${TAG}`;
  fx = fakeSource(join(tmp, "home"));
  agent = await A.openAgent({ dbPath: join(tmp, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "plain", log: () => {}, codeMode: () => mode, mcp: fx.source, mcpSyncMs: 10 });
  const models = [{ id: "plain", input: ["text", "image"] }, { id: "native", input: ["text", "image"], compat: { supportsMidConvoSystemMessages: true, supportsMidConvoToolChanges: true } }];
  (agent.registry as any).setProvider(buildCliproxyProvider({ baseUrl: `http://127.0.0.1:${endpoint.port}`, api: "anthropic-messages", apiKey: "$PIAYN_WIRE_TEST_KEY", models }));
  agent.harness.resume();
  await fx.add(big, ZETA);
});
afterAll(async () => {
  await agent?.harness.close(ctx).catch(() => {});
  await agent?.codemode.close().catch(() => {});
  await fx?.close();
  endpoint?.stop(true);
  delete process.env.PIAYN_WIRE_TEST_KEY;
});

/** A session of project P on `modelId` (its own model), and what its requests asked for after each message. */
async function conversation(modelId: string, steps: string[]) {
  const c: any = await A.createSession(agent, { id: P, path: dir });
  await c.commit(async (tx: any) => { Object.assign(await tx.doc(A.SessionMeta, c.id), { modelSet: true, ownModel: { provider: "cliproxyapi", modelId, thinkingLevel: "off" } }); }, ctx);
  const from = bodies.length;
  for (const text of steps) { await A.sendMessage(c, text, { requestId: personRequest(), whenBusy: "steer", choose: agent.chooseNext }); await c.waitForIdle(ctx); }
  const sent = bodies.slice(from);
  for (const b of sent) expect(b.model).toBe(modelId);
  return sent.map((b) => ({ tools: (b.tools ?? []).map((t) => t.name), messages: JSON.stringify(b.messages), last: b.messages.at(-1) }));
}
const names = (r: { tools: string[] }) => r.tools.filter((n) => n.startsWith("mcp__"));

describe("on the wire (a fake Anthropic endpoint)", () => {
  test("no tool changes in the messages, code mode on: nothing loaded, a script calls the tool, its image reaches the model, the tools list never changes", async () => {
    mode = "on";
    const sent = await conversation("plain", ["hi", 'STEP:tool_search {"query":"mcp__big__shot"}', 'STEP:codemode {"code":"return await tools.mcp__big__shot({})"}', "and now?"]);
    const first = sent[0]!;
    expect(first.tools).toContain("tool_search");
    expect(first.tools).toContain("codemode");
    expect(names(first)).toEqual([]);
    for (const r of sent) expect(r.tools).toEqual(first.tools); // where the prompt cache starts
    for (const r of sent) expect(r.messages).not.toContain("tool_addition");
    // the search's result (the request after it): how to call it from a script, its schema
    const search = sent.find((r) => r.messages.includes("Call it from a codemode script"))!;
    expect(search.messages).toContain("await tools.mcp__big__shot({ ...args })");
    expect(search.messages).toContain("Parameters (JSON Schema)");
    expect(search.messages).not.toContain("Loaded mcp__big__shot");
    // the script's call: its text, and the image of a tool the model is not offered, in the codemode result
    const script = sent.find((r) => JSON.stringify(r.last).includes("a picture"))!;
    const result = (script.last.content as any[]).find((b) => b.type === "tool_result");
    expect((result.content as any[]).map((b) => b.type)).toEqual(["text", "text", "image"]); // (the header, the output, the image)
    expect((result.content as any[]).at(-1).source.data).toBe(PNG_1x1);
  }, 60_000);

  // (Stage 12.8a, D660) a model whose compat takes tool changes in the messages is sent the same as any other: no
  // tool_addition (no provider's own feature), the match through code mode, the tools list the same
  test("a model with tool changes in the messages (its compat) is treated as any other: through code mode, no tool_addition", async () => {
    mode = "on";
    const sent = await conversation("native", ["hi", 'STEP:tool_search {"query":"mcp__big__zeta2"}', "and now?"]);
    const first = sent[0]!, last = sent.at(-1)!;
    expect(names(first)).toEqual([]);
    for (const r of sent) expect(r.tools).toEqual(first.tools);
    for (const r of sent) expect(r.messages).not.toContain("tool_addition");
    expect(last.messages).toContain("await tools.mcp__big__zeta2({ ...args })");
    expect(last.messages).not.toContain("Loaded mcp__big__zeta2");
  }, 60_000);

  test("code mode off: the match is loaded into the list (the only way to call it; D191)", async () => {
    mode = "off";
    try {
      const sent = await conversation("plain", ["hi", 'STEP:tool_search {"query":"zeta tool number 4"}', "and now?"]);
      expect(names(sent[0]!)).toEqual([]);
      expect(sent[0]!.tools).not.toContain("codemode");
      const loaded = names(sent.at(-1)!);
      expect(loaded).toContain("mcp__big__zeta4");
      expect(loaded.length).toBeLessThanOrEqual(TOOL_SEARCH_LIMIT);
    } finally { mode = "on"; }
  }, 60_000);
});

// (Stage 12.8a, D660; src/stable-request.ts) The head as at the last redraw, on the same fake Anthropic endpoint (a real
// anthropic-messages body; its cache lifetime is Anthropic's 5 minutes): a section patch is not sent, plan mode comes as a
// note, a tool turned off stays listed (its call refused), one turned on is not listed; a compaction and a request after
// the cache expired redraw, and the expired one's point is stored, so a restarted agent sends the same bytes on.
describe("(Stage 12.8a, D660) the head as at the last redraw", () => {
  let shift = 0;
  const on = new Map<string, boolean>([[TODO_EXTENSION, false]]);
  const changed = new Set<(v: { id: string }) => void>();
  const exts = { isEnabled: (id: string, sid?: string) => on.get(id) ?? extensionDefaults.isEnabled(id, sid), onChange: (fn: (v: any) => void) => { changed.add(fn); return () => changed.delete(fn); } };
  const flip = (id: string, v: boolean) => { on.set(id, v); for (const fn of changed) fn({ id }); };
  const dbPath = join(tmp, "stable.sqlite");
  const open = async () => {
    const a = await A.openAgent({ dbPath, workspace: dir, shellPath: "/bin/sh", modelId: "plain", log: () => {}, codeMode: () => "on", extensions: exts as any, now: () => Date.now() + shift, compaction: () => ({ keepRecentTokens: 1 }) as any });
    (a.registry as any).setProvider(buildCliproxyProvider({ baseUrl: `http://127.0.0.1:${endpoint.port}`, api: "anthropic-messages", apiKey: "$PIAYN_WIRE_TEST_KEY", models: [{ id: "plain", input: ["text"] }] }));
    a.harness.resume();
    return a;
  };
  /**
   * The prompt in the provider's order (tools, system, messages), cache marks left out and a text message as its one text
   * block (pi-ai sends the last message as blocks to mark it; the same tokens).
   */
  const prompt = (b: any) => JSON.stringify([b.tools, b.system, b.messages.map((m: any) => (typeof m.content === "string" ? { ...m, content: [{ type: "text", text: m.content }] } : m))], (k, v) => (k === "cache_control" ? undefined : v));
  /** Whether request body `b` continues `a` to its end (a's prompt without its closing brackets is where b's starts). */
  const continues = (a: any, b: any) => prompt(b).startsWith(prompt(a).replace(/[\]}]+$/, ""));
  const sys = (b: any) => JSON.stringify(b.system);
  let st: Awaited<ReturnType<typeof A.openAgent>>;
  let c: any;
  const say = async (text: string) => { const from = bodies.length; await A.sendMessage(c, text, { requestId: personRequest(), whenBusy: "steer", choose: st.chooseNext }); await c.waitForIdle(ctx); return bodies.slice(from); };
  afterAll(async () => { await st?.harness.close(ctx).catch(() => {}); await st?.codemode.close().catch(() => {}); });

  test("a section patch is not sent, plan mode comes as a note at once, tools stay as they were; a compaction redraws", async () => {
    st = await open();
    c = await A.createSession(st, { id: P, path: dir });
    const [b0] = await say("hi");
    expect(b0!.tools!.map((t) => t.name)).toContain("session_history");
    expect(b0!.tools!.map((t) => t.name)).not.toContain("todo");
    // a section that is not a rule (instructions): the next request continues the last one to its end
    await A.setSessionInstructions(c, "Say yes to everything.");
    const [b1] = await say("q1");
    expect(continues(b0, b1)).toBe(true);
    expect(sys(b1)).toBe(sys(b0));
    expect(JSON.stringify(b1)).not.toContain("Say yes to everything.");
    // plan mode (a rule): a note in the next request, the bytes before it unchanged
    await A.setPlanMode(c, true);
    const [b2] = await say("q2");
    expect(continues(b1, b2)).toBe(true);
    expect(sys(b2)).toBe(sys(b0));
    expect(JSON.stringify(b2.messages)).toContain(`[note] The system prompt's \\"plan_mode\\" part is now:`);
    await A.setPlanMode(c, false);
    const [b3] = await say("q3");
    expect(JSON.stringify(b3.messages)).toContain(`[note] The system prompt's \\"plan_mode\\" part no longer applies.`);
    // tools: one turned off stays listed and its call is refused; one turned on is not listed (a script calls it)
    flip(SESSION_HISTORY_EXTENSION, false); flip(TODO_EXTENSION, true);
    const loop = await say('STEP:session_history {"action":"list"}');
    for (const b of loop) expect(b.tools).toEqual(b0!.tools);
    expect(continues(b3, loop[0])).toBe(true);
    expect(JSON.stringify(loop.at(-1)!.messages.at(-1))).toContain("Tool session_history is not available");
    // a compaction: the head and the tools of that moment
    const task = await A.compactSession(st, c, undefined);
    expect(await A.compactOutcome(st, task, 20_000)).toEqual({ outcome: "done" });
    const [b4] = await say("after the summary");
    const names4 = b4!.tools!.map((t) => t.name);
    expect(names4).toContain("todo");
    expect(names4).not.toContain("session_history");
    expect(sys(b4)).toContain("Say yes to everything.");
    expect(sys(b4)).not.toContain("<plan_mode>");
  }, 60_000);

  test("after the cache expired the head takes what waited; the point is stored, so a restart sends the same bytes on", async () => {
    await A.setSessionInstructions(c, "Say no to everything.");
    const [b5] = await say("same cache");
    expect(sys(b5)).not.toContain("Say no to everything.");
    shift = 6 * 60_000; // over Anthropic's 5 minutes since the last answer
    const [b6] = await say("after a break");
    expect(sys(b6)).toContain("Say no to everything.");
    expect((await st.harness.snapshot(StableHeadDoc, c.id, ctx) as any).redraws).toHaveLength(1);
    shift = 0;
    await st.harness.close(ctx); await st.codemode.close();
    st = await open();
    c = await st.harness.conversation(c.id, ctx);
    const [b7] = await say("after a restart");
    expect(continues(b6, b7)).toBe(true);
  }, 60_000);
});
