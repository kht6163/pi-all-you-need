// Plan first and the waking with the stub model (Stage 11.9x, D606; src/work-gate.ts, src/agent.ts beforeTool /
// afterTool / onYield): a person's turn's third work call is refused (a tool error with the whole text, the file not
// written), a plan set in the request lets it through (also one whose nodes are all done), the next message counts from
// 0, a code mode script is one call. The pure parts: tests/work-gate.test.ts. Run: bun run t tests/todo-run.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { personRequest } from "../src/mcp/tools.ts";
import { PLAN_FIRST } from "../src/work-gate.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { summarizedState } from "./helpers/agent-state.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-todo-run-");

type Opened = Awaited<ReturnType<typeof A.openAgent>>;
const steps = (...calls: [string, any][]) => `STUB_STEPS:${JSON.stringify(calls)}`;
const write = (path: string): [string, any] => ["write", { path, content: "x\n" }];

describe("plan first (the stub model)", () => {
  const dir = join(tmp, "gate");
  const logs: string[] = [];
  let agent: Opened;
  let c: any;
  /** A person's message (D332's mark), run to the end. */
  const run = async (text: string) => {
    await A.sendMessage(c, text, { requestId: personRequest(), whenBusy: "followUp", choose: agent.chooseNext });
    await c.waitForIdle(ctx);
    return summarizedState(c);
  };
  const tools = (s: any) => s.items.filter((i: any) => i.type === "tool");
  beforeAll(async () => {
    mkdirSync(dir, { recursive: true });
    agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, codeMode: "on" });
    agent.harness.resume();
    c = await A.createSession(agent, dir);
  });
  afterAll(async () => {
    await agent?.harness.close(ctx).catch(() => {});
    await agent?.codemode.close().catch(() => {});
  });

  test("the third work call of a turn is refused with the text and a log line; reads in between are free", async () => {
    const mark = logs.length;
    const s = await run(steps(write("a1.txt"), ["read", { path: "a1.txt" }], write("a2.txt"), write("a3.txt")));
    const last = tools(s).at(-1);
    expect([last.status, last.output]).toEqual(["error", expect.stringContaining(`[error] Tool call blocked: ${PLAN_FIRST}\n</harness>`)]);
    expect(["a1.txt", "a2.txt", "a3.txt"].map((f) => existsSync(join(dir, f)))).toEqual([true, true, false]);
    expect(logs.slice(mark).filter((l) => l.startsWith("tool call "))).toEqual([`tool call blocked: write in session ${c.id}: plan first`]);
  });

  test("a plan set in the request lets the call through, also one whose nodes are all done; the next message counts from 0", async () => {
    let s = await run(steps(write("b1.txt"), write("b2.txt"), ["todo", { set: [{ id: "a", title: "write the files", state: "done" }] }], write("b3.txt")));
    expect(tools(s).at(-1).status).toBe("done");
    expect(existsSync(join(dir, "b3.txt"))).toBe(true);
    s = await run(steps(write("c1.txt"), write("c2.txt")));
    expect(tools(s).slice(-2).map((t: any) => t.status)).toEqual(["done", "done"]);
  });

  test("a code mode script is one call, judged before it starts", async () => {
    const s = await run(steps(["codemode", { code: `await tools.write({path: "d1.txt", content: "x"}); await tools.write({path: "d2.txt", content: "x"}); await tools.write({path: "d3.txt", content: "x"}); return "ok";` }], write("d4.txt"), ["codemode", { code: `await tools.write({path: "d5.txt", content: "x"}); return 1;` }]));
    expect(["d1.txt", "d2.txt", "d3.txt", "d4.txt", "d5.txt"].map((f) => existsSync(join(dir, f)))).toEqual([true, true, true, true, false]);
    expect(tools(s).at(-1).output).toContain(PLAN_FIRST);
  });
});
