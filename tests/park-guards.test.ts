// A parking tool and piayn's tool wrappers and code mode (Stage 6.1c, D339; pi-durable 1.6 tool park: a tool's execute
// returns {kind: "sleep" | "wait", ...} instead of a result, the call holds no invocation, and execute runs again once
// woken). piayn wraps tools by spreading them (src/codemode.ts lockedTool, src/lsp/tool.ts withLspCheck,
// src/bash-tool.ts safeBash): each gives a park back as it is and keeps `cancel`, and lockedTool holds the session's
// lock only while execute runs (let go when it parks, taken again when it runs after the wake). A script cannot wait
// for a wake (pi-durable's code mode awaits its nested calls, holding the worker and the time cap): its call to a tool
// marked parkingTool is refused before it runs (src/codemode.ts guardedApi).
//   bun test tests/park-guards.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { defineExtension, defineTool } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { safeBash } from "../src/bash-tool.ts";
import { lockedTool, PARK_REFUSAL, parkingTool, parksCall, toolLockCount } from "../src/codemode.ts";
import { withLspCheck } from "../src/lsp/tool.ts";
import { Type } from "../src/schema.ts";
import { viewState } from "../src/durable-views.ts";
import { tmpHome } from "./helpers/env.ts";

const ctx = A.context;
const tmp = tmpHome("piayn-park-guards-");
const text = (t: string) => ({ output: [{ type: "text" as const, text: t }] });

/** A tool that parks on its first run (a short sleep) and answers once woken; `seen` notes the lock at each run. */
function napTool(name: string, seen: { runs: number; locks: number[] }) {
  return {
    name, description: `naps (${name})`, parameters: Type.Object({}), replay: "safe" as const,
    execute: async (_args: any, api: any) => {
      seen.runs++;
      seen.locks.push(toolLockCount());
      if (api?.wake === undefined) return { kind: "sleep" as const, until: (api?.now?.() ?? Date.now()) + 40 };
      return text(`${name} woke (${api.wake?.reason ?? "?"})`);
    },
    cancel: async () => {},
  };
}

describe("the wrappers give a park back as it is", () => {
  const park = { kind: "sleep" as const, signals: [{ signal: "test", key: "k" }] };
  const base = { name: "nap", description: "", parameters: {}, execute: async () => park, cancel: async () => {} };
  test("lockedTool, withLspCheck, safeBash: the same park, cancel kept; lockedTool let go of the lock", async () => {
    const api = { conversationId: "park-1", output() {}, retainedOutput: () => ({ text: "", truncated: false }), diagnostic() {} };
    const afterEdit = async () => "never";
    const wrapped = [
      lockedTool(base, "exclusive"),
      withLspCheck(base, { afterEdit }, () => true),
      safeBash(base as any, {}),
      lockedTool(withLspCheck(base, { afterEdit }, () => true), "exclusive"),
      lockedTool(safeBash(base as any, {}) as any, "exclusive"),
    ];
    for (const w of wrapped) {
      expect(await (w as any).execute({}, api, {})).toBe(park);
      expect((w as any).cancel).toBe(base.cancel);
      expect(toolLockCount()).toBe(0);
    }
    // a mark that a tool may park survives the spread
    const marked = parkingTool({ ...base });
    expect([parksCall(marked), parksCall(lockedTool(marked, "shared")), parksCall(withLspCheck(marked, { afterEdit }, () => true)), parksCall(base)]).toEqual([true, true, true, false]);
  });

  test("in an agent: a parked call behind lockedTool and withLspCheck (or safeBash) wakes and answers; the lock is held only while it runs", async () => {
    const seen = { runs: 0, locks: [] as number[] }, seen2 = { runs: 0, locks: [] as number[] };
    const afterEdit = async () => "never";
    const ext = defineExtension({ name: "t-park", tools: [
      lockedTool(withLspCheck(defineTool(napTool("nap", seen)) as any, { afterEdit }, () => true), "exclusive") as any,
      lockedTool(safeBash(defineTool(napTool("nap2", seen2)) as any, {}) as any, "exclusive") as any,
    ] } as any);
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    const logs: string[] = [];
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, extraExtensions: [ext as any] } as any);
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      // (nap: withLspCheck's note comes after the woken run's result, never after the park)
      for (const [name, s, out] of [["nap", seen, "nap woke (time)\n\nnever"], ["nap2", seen2, "nap2 woke (time)"]] as const) {
        await A.sendMessage(c, `STUB_TOOL:${name} {}`, { requestId: `park-${name}`, choose: agent.chooseNext });
        await c.waitForIdle(ctx);
        const v = await viewState(c, ctx);
        const items = A.summarize(v.value).items;
        v.dispose?.();
        const t = [...items].reverse().find((i: any) => i.type === "tool" && i.name === name);
        expect([name, t?.status, String(t?.output)]).toEqual([name, "done", out]);
        // ran twice (parked, then woken), the lock held each time it ran, none left
        expect([name, s.runs, s.locks]).toEqual([name, 2, [1, 1]]);
        expect(toolLockCount()).toBe(0);
      }
      expect(logs.join("\n")).not.toMatch(/invalid_park/);
    } finally { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 30_000);
});

describe("code mode refuses a script's call to a parking tool", () => {
  test("refused before it runs (the script reads why); a tool not marked is called", async () => {
    const seen = { runs: 0, locks: [] as number[] };
    const plain = { runs: 0 };
    const ext = defineExtension({ name: "t-park-cm", tools: [
      parkingTool(defineTool(napTool("nap", seen)) as any),
      defineTool({ name: "plain", description: "plain", parameters: Type.Object({}), execute: async () => { plain.runs++; return text("plain ok"); } }) as any,
    ] } as any);
    const dir = join(tmp, "codemode");
    mkdirSync(dir, { recursive: true });
    const logs: string[] = [];
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", codeMode: "on", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, extraExtensions: [ext as any] } as any);
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      await A.sendMessage(c, `STUB_CODE:try { await tools.nap({}); text("napped"); } catch (e) { text("caught: " + e.message); }\ntext(" | " + await tools.plain({}));`, { requestId: "park-cm", choose: agent.chooseNext });
      await c.waitForIdle(ctx);
      const v = await viewState(c, ctx);
      const t = [...A.summarize(v.value).items].reverse().find((i: any) => i.type === "tool" && i.name === "codemode");
      v.dispose?.();
      expect(t?.status).toBe("done");
      expect(String(t?.output)).toContain(`caught: Tool call blocked: ${PARK_REFUSAL("nap")}`);
      expect(String(t?.output)).toContain(" | plain ok");
      expect(String(t?.output)).not.toContain("napped");
      expect([seen.runs, plain.runs]).toEqual([0, 1]);
      expect(logs.some((l) => l.includes("tool call refused: nap (nested in codemode)") && l.includes("it may park"))).toBe(true);
    } finally { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 30_000);
});
