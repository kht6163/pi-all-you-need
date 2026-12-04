// beforeTool's checks (src/agent.ts) and the tool guard table (Stage 3.4u, src/features/tool-guards.ts): the pinned
// behaviour of today's checks (their texts, log lines and order: the secret refusal, then the nested-call cap, then
// the guards, of which plan mode is the first, also for a codemode script's nested calls; the read-only guard of
// Stage 3.4v after it, from meta.toolset, nested calls included; the MCP unattended gate's line, Stage 3.7g), the table itself (order,
// a key or an order taken twice, a bad order), and the source order in beforeTool. The stub model drives tools; no
// network. Run:
//   bun test tests/tool-guards.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { toolGuardTable } from "../src/features/tool-guards.ts";
import { blockedInPlanMode, blockedReadOnly } from "../src/plan.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { callsIn, fnNode, namesIn } from "./helpers/fn-ast.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-guards-");
const SECRET = "tg-known-secret-value-4c1e8a2f9d37b6";
registerSecret(SECRET, "tool guards test secret");

describe("beforeTool: texts, log lines and the order of the checks", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
  async function state(c: any) { const v = await viewState(c, ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
  async function run(agent: Opened, c: any, text: string) { await send(agent, c, text); await c.waitForIdle(ctx); return state(c); }
  const lastTool = (s: any) => [...s.items].reverse().find((i: any) => i.type === "tool");
  const js = (s: string) => JSON.stringify(s);
  // a refused call's output: the whole block text, as the harness wraps it
  const refused = (s: any, text: string) => {
    expect([lastTool(s).status, lastTool(s).output]).toEqual(["error", expect.stringContaining(`[error] Tool call blocked: ${text}\n</harness>`)]);
  };
  const dir = join(tmp, "agent");
  const logs: string[] = [];
  let agent: Opened;
  let c: any;
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.txt"), "hello\n");
    agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, codeMode: "on", codemode: { maxNestedCalls: 2 } });
    agent.harness.resume();
    c = await A.createSession(agent, dir);
  });
  afterAll(async () => {
    await agent?.harness.close(ctx).catch(() => {});
    await agent?.codemode.close().catch(() => {});
  });

  test("plan mode: the block text and log line (top level and nested); the secret refusal and the cap come first; off: runs", async () => {
    expect((await A.setPlanMode(c, true, agent)).changed).toBe(true);
    const args = { path: "new.txt", content: "x" };
    // top level: the whole block text and the whole log line
    let mark = logs.length;
    let s = await run(agent, c, `STUB_TOOL:write ${JSON.stringify(args)}`);
    refused(s, blockedInPlanMode("write", args)!);
    expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([`tool call blocked: write in session ${c.id}: plan mode`]);
    expect(existsSync(join(dir, "new.txt"))).toBe(false);

    // a secret in the arguments while plan mode is on: the secret refusal, not plan mode's block
    mark = logs.length;
    const prev = process.env.PIAYN_STUB_SECRET;
    process.env.PIAYN_STUB_SECRET = SECRET;
    try { s = await run(agent, c, `STUB_SECRET_TOOL:write {"path": "leak.txt", "content": "@STUB_SECRET@"}`); }
    finally { if (prev === undefined) delete process.env.PIAYN_STUB_SECRET; else process.env.PIAYN_STUB_SECRET = prev; }
    refused(s, "refused: arguments contain a secret value");
    expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([`tool call refused: write in session ${c.id}: arguments contain a secret value`]);

    // a script (cap 2): a nested secret is refused first; the next two calls are counted and blocked by plan mode;
    // the fourth is over the cap (the cap counts before plan mode looks)
    mark = logs.length;
    const half = SECRET.length >> 1;
    s = await run(agent, c, `STUB_CODE:const v = [${js(SECRET.slice(0, half))}, ${js(SECRET.slice(half))}].join("");
const r = [];
for (const a of [{path: "s.txt", content: v}, {path: "n1.txt", content: "x"}, {path: "n2.txt", content: "x"}]) { try { await tools.write(a); r.push("ok"); } catch (e) { r.push(e.message); } }
try { await tools.read({path: "a.txt"}); r.push("ok"); } catch (e) { r.push(e.message); }
text(r.join(" | "));`);
    const plan = `Tool call blocked: ${blockedInPlanMode("write", { path: "n1.txt", content: "x" })}`;
    expect(lastTool(s).output).toContain(["Tool call blocked: refused: arguments contain a secret value", plan, plan, "Tool call blocked: refused: a script may make at most 2 tool calls"].join(" | "));
    expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([
      `tool call refused: write (nested in codemode) in session ${c.id}: arguments contain a secret value`,
      `tool call blocked: write (nested in codemode) in session ${c.id}: plan mode`,
      `tool call blocked: write (nested in codemode) in session ${c.id}: plan mode`,
      `tool call refused: read (nested in codemode) in session ${c.id}: over 2 calls in one script`,
    ]);
    for (const f of ["s.txt", "n1.txt", "n2.txt"]) expect(existsSync(join(dir, f))).toBe(false);
    expect(logs.join("\n")).not.toContain(SECRET);

    // reads and read-only commands pass in plan mode (no log line)
    mark = logs.length;
    s = await run(agent, c, "STUB_BASH:cat a.txt");
    expect([lastTool(s).status, logs.slice(mark).filter((l) => l.startsWith("tool call "))]).toEqual(["done", []]);

    // off: nothing blocks
    expect((await A.setPlanMode(c, false, agent)).changed).toBe(true);
    mark = logs.length;
    s = await run(agent, c, `STUB_TOOL:write ${JSON.stringify(args)}`);
    expect([lastTool(s).status, logs.slice(mark).filter((l) => l.startsWith("tool call "))]).toEqual(["done", []]);
    expect(readFileSync(join(dir, "new.txt"), "utf8")).toBe("x");
  }, 90000);

  // Stage 3.4v: meta.toolset "read-only" (a subagent spawned so; set here directly) — the read_only guard (33)
  test("read-only: its block text and log line (top level and nested); plan mode's guard comes first; reads pass; without it: runs", async () => {
    const setToolset = (v: "read-only" | undefined) => c.commit(async (tx: any) => { const m = await tx.doc(A.SessionMeta, c.id); if (v) m.toolset = v; else delete m.toolset; }, ctx);
    await setToolset("read-only");
    try {
      const args = { path: "ro.txt", content: "x" };
      let mark = logs.length;
      let s = await run(agent, c, `STUB_TOOL:write ${JSON.stringify(args)}`);
      refused(s, blockedReadOnly("write", args)!);
      expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([`tool call blocked: write in session ${c.id}: read-only`]);
      // a script's nested calls: each checked (a write and a bash that is not read-only; the cap is 2 here)
      mark = logs.length;
      s = await run(agent, c, `STUB_CODE:const r = [];
for (const f of [() => tools.write({path: "ro1.txt", content: "x"}), () => tools.bash({command: "touch ro2.txt"})]) { try { await f(); r.push("ok"); } catch (e) { r.push(e.message); } }
text(r.join(" | "));`);
      expect(lastTool(s).output).toContain([`Tool call blocked: ${blockedReadOnly("write", {})}`, `Tool call blocked: ${blockedReadOnly("bash", { command: "touch ro2.txt" })}`].join(" | "));
      expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([
        `tool call blocked: write (nested in codemode) in session ${c.id}: read-only`,
        `tool call blocked: bash (nested in codemode) in session ${c.id}: read-only`,
      ]);
      for (const f of ["ro.txt", "ro1.txt", "ro2.txt"]) expect(existsSync(join(dir, f))).toBe(false);
      // plan mode on as well: its guard (30) answers first
      expect((await A.setPlanMode(c, true, agent)).changed).toBe(true);
      mark = logs.length;
      s = await run(agent, c, `STUB_TOOL:write ${JSON.stringify(args)}`);
      refused(s, blockedInPlanMode("write", args)!);
      expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([`tool call blocked: write in session ${c.id}: plan mode`]);
      expect((await A.setPlanMode(c, false, agent)).changed).toBe(true);
      // a read-only command passes (no log line)
      mark = logs.length;
      s = await run(agent, c, "STUB_BASH:ls");
      expect([lastTool(s).status, logs.slice(mark).filter((l) => l.startsWith("tool call "))]).toEqual(["done", []]);
    } finally { await setToolset(undefined); }
    const s = await run(agent, c, `STUB_TOOL:write ${JSON.stringify({ path: "ro.txt", content: "y" })}`);
    expect(lastTool(s).status).toBe("done");
  }, 90000);
});

describe("the tool guard table", () => {
  test("ascending order; a key or an order taken twice and a bad order throw; the first text blocks", () => {
    const t = toolGuardTable();
    const seen: string[] = [];
    t.register("sample-b", { order: 50, reason: "b", check: () => { seen.push("b"); return "no b"; } });
    t.register("sample-a", { order: 5, reason: "a", check: (call) => { seen.push("a"); return call?.name === "x" ? "no a" : undefined; } });
    expect(t.list().map((g) => [g.key, g.order, g.reason])).toEqual([["sample-a", 5, "a"], ["sample-b", 50, "b"]]);
    expect(() => t.register("sample-a", { order: 7, reason: "", check: () => undefined })).toThrow(/sample-a: key or order 7 registered twice/);
    expect(() => t.register("sample-c", { order: 50, reason: "", check: () => undefined })).toThrow(/sample-c: key or order 50 registered twice/);
    for (const order of [0, -1, 2.5, Number.NaN]) expect(() => t.register("sample-d", { order, reason: "", check: () => undefined })).toThrow(/not a positive integer/);
    expect(t.list().map((g) => g.key)).toEqual(["sample-a", "sample-b"]);
    // beforeTool's loop: the first guard with a text wins
    const first = (call: any) => { for (const g of t.list()) { const why = g.check(call, undefined); if (why) return why; } return undefined; };
    expect([first({ name: "x" }), seen]).toEqual(["no a", ["a"]]);
    expect([first({ name: "y" }), seen]).toEqual(["no b", ["a", "a", "b"]]);
  });

  test("agent.ts: the secret refusal, then the nested-call cap inline, then the table; plan mode only as a registered guard", () => {
    const src = readFileSync(join(import.meta.dir, "..", "src", "agent.ts"), "utf8");
    // (Stage 8.9b, D439: beforeTool's calls in order, read by the parser — tests/helpers/fn-ast.ts)
    const before = fnNode("src/agent.ts", "beforeTool"), calls = callsIn(before);
    const at = (s: string) => calls.indexOf(s);
    expect([at("containsKnownSecretDeep") >= 0, at("countNested") > at("containsKnownSecretDeep"), at("toolGuards.list") > at("countNested")]).toEqual([true, true, true]);
    // the meta is read after the two inline checks, once
    expect(calls.filter((c) => c === "api.snapshot").length).toBe(1);
    expect(at("api.snapshot")).toBeGreaterThan(at("countNested"));
    expect(namesIn(before).has("blockedInPlanMode")).toBe(false);
    // every registration is one line with a literal key and order; plan mode is 30
    const regs = src.split("\n").filter((l) => l.includes("toolGuards.register("));
    expect(regs.length).toBeGreaterThan(0);
    for (const l of regs) expect([l, /^  toolGuards\.register\("[a-z_]+", \{ order: \d+, reason: "[^"]+", check: .*\}\);$/.test(l)]).toEqual([l, true]);
    expect(regs.some((l) => l.startsWith(`  toolGuards.register("plan", { order: 30, reason: "plan mode", `))).toBe(true);
    // blockedInPlanMode: the import and the plan guard's line only
    const uses = src.split("\n").filter((l) => l.includes("blockedInPlanMode"));
    expect(uses.length).toBe(2);
    expect(uses[0]).toStartWith("import ");
    expect(uses[1]).toStartWith(`  toolGuards.register("plan", `);
    // the read-only guard (Stage 3.4v): 33, after plan mode's; blockedReadOnly in the import and its line only
    expect(regs.some((l) => l.startsWith(`  toolGuards.register("read_only", { order: 33, reason: "read-only", check: (call, meta) => meta?.toolset === "read-only" ? `))).toBe(true);
    const ro = src.split("\n").filter((l) => l.includes("blockedReadOnly"));
    expect([ro.length, ro[0]!.startsWith("import "), ro[1]!.startsWith(`  toolGuards.register("read_only", `)]).toEqual([2, true, true]);
    // the MCP unattended gate (Stage 3.7g, D141): 37, after read-only's; its behaviour is pinned in tests/mcp-agent.test.ts
    expect(regs.some((l) => l.startsWith(`  toolGuards.register("mcp_turn", { order: 37, reason: "unattended turn", check: (call, meta) => mcpTools?.turnBlock(`))).toBe(true);
  });
});
