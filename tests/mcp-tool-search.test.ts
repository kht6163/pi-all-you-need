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
import { codemodeUse, exactNames, nativeToolChanges, TOOL_SEARCH_LIMIT, TOOL_SEARCH_SCHEMA_CHARS } from "../src/mcp/tool-search.ts";
import { personRequest, type McpToolSource } from "../src/mcp/tools.ts";
import { MCP_LIMIT_DEFAULTS, type McpDoc, type McpServer } from "../src/mcp/types.ts";
import { buildCliproxyProvider } from "../src/models.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { fakeMcpServer, type FakeTool } from "./fixtures/fake-mcp.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-mcp-search-");
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("the pure parts", () => {
  test("exact names, the compat test, how to call from a script, a nested value's images", () => {
    const waiting = ["mcp__a__x", "mcp__a__y"];
    expect(exactNames("mcp__a__x", waiting)).toEqual(["mcp__a__x"]);
    expect(exactNames(" mcp__a__y, mcp__a__x mcp__a__y ", waiting)).toEqual(["mcp__a__y", "mcp__a__x"]);
    expect([exactNames("mcp__a__x weather", waiting), exactNames("", waiting), exactNames(" , ", waiting)]).toEqual([undefined, undefined, undefined]);
    expect([nativeToolChanges({ supportsMidConvoSystemMessages: true, supportsMidConvoToolChanges: true }), nativeToolChanges({ supportsMidConvoToolChanges: true }), nativeToolChanges(undefined), nativeToolChanges({ supportsMidConvoSystemMessages: "true", supportsMidConvoToolChanges: true })]).toEqual([true, false, false, false]);
    expect(TOOL_SEARCH_LIMIT).toBe(2);
    const use = codemodeUse([{ name: "mcp__a__x", description: " Does x.\n", parameters: { type: "object", properties: { q: { type: "string" } } } }]);
    expect(use).toBe('## mcp__a__x\nCall it from a codemode script: await tools.mcp__a__x({ ...args })\nDoes x.\nParameters (JSON Schema): {"type":"object","properties":{"q":{"type":"string"}}}');
    const big = codemodeUse([{ name: "mcp__a__y", parameters: { description: "z".repeat(TOOL_SEARCH_SCHEMA_CHARS) } }]);
    expect(big).toContain('[cut: the schema is longer; describeTool("mcp__a__y") in a script gives all of it]');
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
  install: { seq: 0 }, limits: { ...MCP_LIMIT_DEFAULTS }, tools: { exposure: "deferred", disabled: [], readOnly: [] },
  unattended: false, instructions: false, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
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
  const step = blocks.some((b: any) => b?.type === "tool_result") ? null : /STEP:(\w+) (.+)$/m.exec(text);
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
  for (const text of steps) { await A.sendMessage(c, text, personRequest(), undefined, "steer", undefined, undefined, agent.chooseNext); await c.waitForIdle(ctx); }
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

  test("a model with tool changes in the messages: a name loads it in a tool_addition block, the list the same", async () => {
    mode = "on";
    const sent = await conversation("native", ["hi", 'STEP:tool_search {"query":"mcp__big__zeta2"}', "and now?"]);
    const first = sent[0]!, last = sent.at(-1)!;
    expect(names(first)).toEqual([]);
    expect(last.tools).toEqual(first.tools);
    expect(first.messages).not.toContain("tool_addition");
    expect(last.messages).toContain("tool_addition");
    expect(last.messages).toContain("mcp__big__zeta2");
    expect(last.messages).not.toContain("mcp__big__zeta3"); // the exact name, no BM25 neighbours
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
