// beforeTool's checks (src/agent.ts) and the tool guard table (Stage 3.4u, src/features/tool-guards.ts): the pinned
// behaviour of today's checks (their texts, log lines and order: the secret refusal, then the nested-call cap, then
// the guards, of which plan mode is the first, also for a codemode script's nested calls; the read-only guard of
// Stage 3.4v after it, from meta.toolset, nested calls included; the MCP unattended gate's guard of Stage 3.7g is gone, D619), the table itself (order,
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
import ts from "typescript";
import { callsIn, fileNode, fnNode, namesIn } from "./helpers/fn-ast.ts";
import { callSites, keysOf, lit, nodesIn, propOf, shape, type Site } from "./helpers/ts-calls.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-guards-");
const SECRET = "tg-known-secret-value-4c1e8a2f9d37b6";
registerSecret(SECRET, "tool guards test secret");

describe("beforeTool: texts, log lines and the order of the checks", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
  const state = (c: any) => summarizedState(c);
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
    maskingOn();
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
    maskingOn();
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
    // (Stage 8.9b, D439: beforeTool's calls in order, read by the parser — tests/helpers/fn-ast.ts)
    const before = fnNode("src/agent.ts", "beforeTool"), calls = callsIn(before);
    const at = (s: string) => calls.indexOf(s);
    expect([at("containsKnownSecretDeep") >= 0, at("countNested") > at("containsKnownSecretDeep"), at("toolGuards.list") > at("countNested")]).toEqual([true, true, true]);
    // the meta is read after the two inline checks, once
    expect(calls.filter((c) => c === "api.snapshot").length).toBe(1);
    expect(at("api.snapshot")).toBeGreaterThan(at("countNested"));
    expect(namesIn(before).has("blockedInPlanMode")).toBe(false);
    // every registration has a literal key, order and reason, and a check; plan mode is 30 (Stage 11.7b, D585: the
    // registrations as the parser reads them)
    const sf = fileNode("src/agent.ts");
    const regs = callSites(sf).filter((c) => c.callee === "toolGuards.register");
    expect(regs.length).toBeGreaterThan(0);
    const reg = (c: Site) => [lit(c.args[0]), Number(shape(propOf(c.args[1], "order"))), lit(propOf(c.args[1], "reason"))] as const;
    for (const c of regs) {
      const [key, order, reason] = reg(c);
      expect([key, /^[a-z_]+$/.test(key ?? ""), Number.isInteger(order), !!reason, keysOf(c.args[1])]).toEqual([key, true, true, true, ["order", "reason", "check"]]);
    }
    const guard = (key: string) => regs.find((c) => lit(c.args[0]) === key)!;
    const check = (key: string) => propOf(guard(key).args[1], "check")!;
    /** Where `name` is used: "import", or the key of the guard whose registration holds it. */
    const usesOf = (name: string) => nodesIn(sf, ts.isIdentifier).filter((i) => i.text === name).map((i) =>
      ts.findAncestor(i, ts.isImportDeclaration) ? "import" : lit(regs.find((c) => c.node.getStart() <= i.getStart() && i.getEnd() <= c.node.getEnd())?.args[0]) ?? "elsewhere");
    expect(reg(guard("plan"))).toEqual(["plan", 30, "plan mode"]);
    // blockedInPlanMode: the import and the plan guard's check only
    expect(usesOf("blockedInPlanMode")).toEqual(["import", "plan"]);
    expect(callsIn(check("plan"))).toContain("blockedInPlanMode");
    // the read-only guard (Stage 3.4v): 33, after plan mode's, when the session's toolset is read-only; blockedReadOnly in
    // the import and its check only
    expect(reg(guard("read_only"))).toEqual(["read_only", 33, "read-only"]);
    const ro = check("read_only");
    const cond = ts.isArrowFunction(ro) && ts.isConditionalExpression(ro.body) ? ro.body.condition : undefined;
    expect(cond && ts.isBinaryExpression(cond) && [shape(cond.left), ts.tokenToString(cond.operatorToken.kind), lit(cond.right)]).toEqual(["meta.toolset", "===", "read-only"]);
    expect(usesOf("blockedReadOnly")).toEqual(["import", "read_only"]);
    // (Stage 12.1r, D619) the MCP unattended gate's guard mcp_turn (37, D141) is gone; tests/mcp-agent.test.ts pins that
    // MCP tools run in turns a person did not start
    expect(guard("mcp_turn")).toBeUndefined();
  });
});
