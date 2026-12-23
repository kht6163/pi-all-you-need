// The context detail (Stage 3.9i, D171; src/context-usage.ts, src/features/context-usage.ts): contextBreakdown over
// hand-made context views (the parts, their scaling to the meter's total, the head marker's summary, what was measured,
// the tool groups and MCP servers, the biggest outputs and their masked labels), and GET /api/sessions/<id>/context on
// one stub server (an empty session, after a message and a bash call: the parts add up to the state's meter; 404, 405).
// Run: bun test tests/context-usage.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { estimateTextAndImageContentTokens, estimateTextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { BUILTIN_TOOLS, callLabel, CHARS_PER_TOKEN, contextBreakdown, IMAGE_CHARS, LABEL_MAX, LARGEST_MAX, RESULT_TOOLS_MAX, type ContextBreakdown } from "../src/context-usage.ts";
import { registerSecret } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, waitReply, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();

const usage = (n: number) => ({ input: n, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: n, cost: { total: 0 } });
const sys = (sections: Record<string, string | null>, tools: any[] = []) => ({ role: "system", content: "", sections, ...(tools.length ? { toolsAdded: tools } : {}), timestamp: 1 });
const tool = (name: string, description = "d".repeat(70)) => ({ name, description, parameters: { type: "object", properties: {} } });
const user = (text: string, images = 0) => ({ role: "user", content: [{ type: "text", text }, ...Array.from({ length: images }, () => ({ type: "image", data: "AAAA", mimeType: "image/png" }))], timestamp: 2 });
const answer = (blocks: any[], measured?: number) => ({ role: "assistant", content: blocks, stopReason: "toolUse", timestamp: 3, ...(measured ? { usage: usage(measured) } : {}) });
const call = (id: string, name: string, args: unknown) => ({ type: "toolCall", id, name, arguments: args });
const result = (id: string, name: string, text: string) => ({ role: "toolResult", toolCallId: id, toolName: name, content: [{ type: "text", text }], isError: false, timestamp: 4 });
/** A view of entries [id, messages]; `head`: the first entry is the head marker. */
function view(entries: [number, any[]][], head = false) {
  const es = entries.map(([id], i) => ({ id, kind: "x", ...(head && i === 0 ? { head: 1 } : {}) }));
  return { head: head ? es[0] : undefined, entries: es, contributions: entries.map(([, m]) => m), messages: entries.flatMap(([, m]) => m) };
}
const METER = { context: 0, contextWindow: 200_000, compactAt: 183_616, compactBackgroundAt: 150_848 };
/** Every part the panel draws, added up. */
const parts = (b: ContextBreakdown) => b.system.tokens + b.tools.tokens + b.summary.tokens + b.messages.tokens + b.toolResults.tokens + b.images.tokens;

// (Stage 10.4e, D497) pi-ai does not export its estimate's constants (utils/estimate.js CHARS_PER_TOKEN,
// ESTIMATED_IMAGE_CHARS): piayn keeps its own and this fails when a pi-ai upgrade changes them
test("the panel's estimate constants are pi-ai's: characters per token, an image's characters", () => {
  for (const n of [1, 7, 35, 36, 3500, 12_345]) expect(estimateTextTokens("x".repeat(n))).toBe(Math.ceil(n / CHARS_PER_TOKEN));
  const img = { type: "image", data: "", mimeType: "image/png" } as const;
  for (const k of [1, 2, 7]) expect(estimateTextAndImageContentTokens(Array.from({ length: k }, () => img) as any)).toBe(Math.ceil((k * IMAGE_CHARS) / CHARS_PER_TOKEN));
  // (7 images: 33,600 / 3.5 = 9,600 exactly, so an image of 4,799 or 4,801 characters would not match; text adds as characters)
  expect(estimateTextAndImageContentTokens([img, { type: "text", text: "abc" }] as any)).toBe(Math.ceil((IMAGE_CHARS + 3) / CHARS_PER_TOKEN));
  expect([CHARS_PER_TOKEN, IMAGE_CHARS]).toEqual([3.5, 4800]);
});

// (Stage 10.4e, D499) the panel names the meter's response: an aborted or errored one with usage does not measure
test("measured: an aborted response with usage is not the measure (pi-ai's rule, as the meter)", () => {
  const aborted = { ...answer([{ type: "text", text: "partial" }], 5000), stopReason: "aborted" };
  const b = contextBreakdown(view([[1, [user("hi")]], [2, [answer([{ type: "text", text: "x" }], 1000)]], [3, [aborted]], [4, [user("again")]]]), { ...METER, context: 2000 });
  expect([b.measured, b.after]).toEqual([true, 2]);
});

describe("contextBreakdown", () => {
  const v = view([
    [10, [sys({ preamble: "p".repeat(700), project_context: "a".repeat(3500), skills: "s".repeat(350) }, [tool("read"), tool("bash"), tool("notion_search"), tool("notion_fetch"), tool("subagent")])]],
    [11, [user("hello there", 1)]],
    [12, [answer([{ type: "thinking", thinking: "t".repeat(350) }, { type: "text", text: "x".repeat(70) }, call("c1", "read", { path: "src/agent.ts" }), call("c2", "bash", { command: "bun test\nall" })])]],
    [13, [result("c1", "read", "r".repeat(7000))]],
    [14, [result("c2", "bash", "b".repeat(3500))]],
    [15, [answer([{ type: "text", text: "done" }], 9000)]],
    [16, [user("after the measure")]],
  ]);
  const serverOf = (t: string) => (t.startsWith("notion_") ? "notion" : undefined);

  test("every part, scaled to the meter's total; measured with the messages after it", () => {
    const b = contextBreakdown(v, { ...METER, context: 10_000 }, serverOf);
    expect([b.context, b.contextWindow, b.compactAt, b.compactBackgroundAt, b.measured, b.after]).toEqual([10_000, 200_000, 183_616, 150_848, true, 1]);
    expect(Math.abs(parts(b) - 10_000)).toBeLessThanOrEqual(6); // (each part rounded)
    // the sections in the request's order, sized by their text
    expect(b.system.sections.map((s) => s.key)).toEqual(["preamble", "project_context", "skills"]);
    const [p, a] = b.system.sections;
    expect(Math.round(a!.tokens / p!.tokens)).toBe(5);
    // tool groups: built-in (read, bash), the MCP server's, piayn's (biggest first; counts)
    expect(b.tools.count).toBe(5);
    expect(b.tools.groups.map((g) => [g.kind, g.server ?? "", g.count]).sort()).toEqual([["builtin", "", 2], ["mcp", "notion", 2], ["piayn", "", 1]]);
    // messages: the person's two, the answers' two (calls count as the answer), thinking apart; one image
    expect([b.messages.user.count, b.messages.assistant.count, b.messages.count, b.images.count]).toEqual([2, 2, 4, 1]);
    expect(b.messages.thinking.tokens).toBeGreaterThan(0);
    expect(b.messages.tokens).toBe(b.messages.user.tokens + b.messages.assistant.tokens + b.messages.thinking.tokens);
    // tool outputs per tool, the biggest first; the largest list names the call's answer entry and its argument
    expect(b.toolResults.tools.map((r) => [r.name, r.count])).toEqual([["read", 1], ["bash", 1]]);
    expect(b.largest.map((x) => [x.name, x.label, x.entryId, x.callId])).toEqual([["read", "src/agent.ts", 12, "c1"], ["bash", "bun test all", 12, "c2"]]);
    expect(b.largest[0]!.tokens).toBe(b.toolResults.tools[0]!.tokens);
    expect(b.summary).toEqual({ tokens: 0, count: 0 });
  });

  test("no measure: the estimate is the total, everything after the start is estimated", () => {
    const b = contextBreakdown(view([[1, [sys({ preamble: "p".repeat(350) })]], [2, [user("u".repeat(35))]]]), METER);
    expect([b.measured, b.after, b.context, b.system.tokens, b.messages.user.tokens]).toEqual([false, 1, 110, 100, 10]);
    // an empty context (a new session): zeros, no rows
    const e = contextBreakdown(view([]), METER);
    expect([e.context, parts(e), e.largest, e.tools.groups, e.system.sections]).toEqual([0, 0, [], [], []]);
  });

  test("after a compaction: the head marker's messages are the summary; a kept response does not count as the measure", () => {
    const b = contextBreakdown(view([
      [50, [user("<summary>" + "s".repeat(700))]], // the head marker (id 50)
      [20, [answer([{ type: "text", text: "kept" }], 150_000)]], // kept from before: measured the old context
      [51, [sys({ preamble: "p".repeat(350) })]],
      [52, [user("next")]],
    ], true), { ...METER, context: 500 });
    expect([b.summary.count, b.measured, b.after]).toEqual([1, false, 3]);
    expect(b.summary.tokens).toBeGreaterThan(b.system.tokens);
    expect(b.messages.assistant.count).toBe(1);
  });

  test("a later patch replaces a section, null removes one, tool changes apply; the base prompt is the key \"\"", () => {
    const b = contextBreakdown(view([
      [1, [{ ...sys({ preamble: "p".repeat(35), plan_mode: "x".repeat(35) }, [tool("read"), tool("old")]), content: "base" }]],
      [2, [user("hi")]],
      [3, [{ role: "system", content: "", sections: { plan_mode: null, goal: "g".repeat(35) }, toolsRemoved: [{ name: "old" }], timestamp: 5 }]],
    ]), METER);
    expect(b.system.sections.map((s) => s.key)).toEqual(["", "preamble", "goal"]);
    expect(b.tools.count).toBe(1);
  });

  test("the tool outputs past the first few are one row; the largest list is capped; labels are masked and short", () => {
    maskingOn();
    const names = Array.from({ length: RESULT_TOOLS_MAX + 3 }, (_, i) => `t${i}`);
    const b = contextBreakdown(view([
      [1, [answer(names.map((n, i) => call(`c${i}`, n, { path: `/p/${n}` })))]],
      ...names.map((n, i) => [2 + i, [result(`c${i}`, n, "o".repeat(1000 + i * 100))]] as [number, any[]]),
    ]), METER);
    expect(b.toolResults.tools.length).toBe(RESULT_TOOLS_MAX + 1);
    expect(b.toolResults.tools.at(-1)).toMatchObject({ name: "", count: 3 });
    expect(b.toolResults.count).toBe(names.length);
    expect(b.largest.length).toBe(LARGEST_MAX);
    expect(b.largest[0]!.name).toBe(names.at(-1)!);
    // labels: the first target argument, a known secret pattern masked, one line, at most LABEL_MAX
    expect(callLabel({ command: `curl -H "Authorization: Bearer sk-ant-api03-${"A".repeat(40)}" x` })).not.toContain("AAAAAAAAAA");
    expect(callLabel({ command: "a\n\n  b" })).toBe("a b");
    expect(callLabel({ path: "x".repeat(500) }).length).toBe(LABEL_MAX);
    expect(callLabel({ other: 1 })).toBe("");
    // (Stage 5.3b) masked before the 2000-character cut: a known secret across it shows no part (the old cut first showed its start)
    const S = "b5.label.secret.4471.qq.zz";
    registerSecret(S);
    expect(callLabel({ command: `${" ".repeat(1995)}${S} x` })).not.toContain(S.slice(0, 5));
    expect(callLabel({ command: `ls ${S}` })).toBe("ls [REDACTED]");
    expect(callLabel(undefined)).toBe("");
    expect([...BUILTIN_TOOLS].sort()).toEqual(["bash", "edit", "read", "write"]);
  });
});

describe("GET /api/sessions/<id>/context", () => {
  const home = tmpHome("piayn-ctxu-");
  let s: Srv, c: Client, id = "";
  beforeAll(async () => {
    s = await startServer({ home, seedProject: true });
    c = client(s.base);
    id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  test("a new session: zeros; after a message and a bash call: the parts add up to the state's meter, the output is the largest", async () => {
    let r = await c.get(`/api/sessions/${id}/context`);
    expect([r.status, r.j.context, r.j.largest, r.j.contextWindow > 0]).toEqual([200, 0, [], true]);
    await c.post(`/api/sessions/${id}/messages`, { text: "hello" });
    await waitReply(c, id, "stub reply");
    await runTools(c, id, "STUB_BASH:seq 1 3000");
    const meter = (await c.get(`/api/sessions/${id}/state`)).j.usage;
    r = await c.get(`/api/sessions/${id}/context`);
    const b = r.j as ContextBreakdown & { model: string };
    expect([r.status, b.context, b.contextWindow, b.compactAt, b.compactBackgroundAt]).toEqual([200, meter.context, meter.contextWindow, meter.compactAt, meter.compactBackgroundAt]);
    expect(b.model).toBeString();
    expect(Math.abs(parts(b) - b.context)).toBeLessThanOrEqual(8);
    expect(b.system.sections.map((x) => x.key)).toContain("preamble");
    expect(b.tools.groups.find((g) => g.kind === "builtin")?.count).toBe(4);
    expect(b.largest[0]).toMatchObject({ name: "bash", label: "seq 1 3000" });
    expect(b.largest[0]!.entryId).toBeGreaterThan(0);
    // the call's id is the one the state's card has (the panel finds the card by it)
    const card = (await c.get(`/api/sessions/${id}/state`)).j.items.find((x: any) => x.type === "tool" && x.id === b.largest[0]!.callId);
    expect(card?.entryId).toBe(b.largest[0]!.entryId);
  }, 30000);

  test("refusals: no such session 404, POST 405", async () => {
    expect((await c.get(`/api/sessions/999999/context`)).status).toBe(404);
    expect((await c.post(`/api/sessions/${id}/context`, {})).status).toBe(405);
  });
});
