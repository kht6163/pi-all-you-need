// A parked tool call (Stage 6.1b, D339; pi-durable 1.6 tool park: while a call holds no invocation its pi.live slot is
// `sleeping`, until a time or a signal, as an Ask card waits for the person's answer, or `waiting` for tasks it owns):
// still the call its run is at. The session's state shows it running (its card, a kept Ask answer, the counts), the
// boards name it (src/live-now.ts boardNow), a script's card counts a parked nested call as running, and the stall watch
// sees a wait, not a stall (src/stall.ts waitingOn, stallPaused).
//   bun test tests/parked-calls.test.ts
import { describe, expect, test } from "bun:test";
import * as A from "../src/agent.ts";
import { codemodeCalls } from "../src/codemode.ts";
import { boardNow, parked } from "../src/live-now.ts";
import { progressPrint, stallPaused, waitingOn } from "../src/stall.ts";

const call = (id: string, name: string, args: Record<string, unknown> = {}) => ({ type: "toolCall", id, name, arguments: args });
const view = (live: any, calls: any[]) => ({
  entries: [{ id: 1, kind: "pi.user", model: [{ role: "user", content: "go", timestamp: 1 }] }, { id: 2, kind: "pi.assistant", model: [{ role: "assistant", content: calls, timestamp: 2 }] }],
  docs: { "pi.live": live, "pi.agent": {} },
});
const none = async () => undefined;

describe("a parked call", () => {
  test("parked: sleeping and waiting; nothing else", () => {
    expect(["sleeping", "waiting", "running", "pending", "done", undefined].map(parked)).toEqual([true, true, false, false, false, false]);
  });

  test("the session's state shows it running (sleeping or waiting), as while it held its invocation", () => {
    const calls = [call("c1", "ask", { questions: [] }), call("c2", "read", { path: "a" }), call("c3", "bash", { command: "x" })];
    const live = { run: { taskId: 3, inputs: [] }, tools: [{ callId: "c1", name: "ask", status: "sleeping", taskId: 7 }, { callId: "c2", name: "read", status: "waiting", taskId: 8 }, { callId: "c3", name: "bash", status: "pending" }] };
    const items = A.summarize(view(live, calls) as any).items.filter((i: any) => i.type === "tool");
    expect(items.map((i: any) => [i.id, i.status])).toEqual([["c1", "running"], ["c2", "running"], ["c3", "pending"]]);
  });

  test("the boards name it: a running call first, then a parked one, then one not started; a parked nested call", async () => {
    const tools = (...s: [string, string][]) => s.map(([name, status], i) => ({ callId: `c${i}`, name, status }));
    expect(await boardNow({ run: { taskId: 1 }, tools: tools(["ask", "sleeping"]) }, none)).toEqual({ tool: "ask" });
    expect(await boardNow({ run: { taskId: 1 }, tools: tools(["ask", "sleeping"], ["bash", "running"]) }, none)).toEqual({ tool: "bash" });
    expect(await boardNow({ run: { taskId: 1 }, tools: tools(["edit", "pending"], ["ask", "waiting"]) }, none)).toEqual({ tool: "ask" });
    const nested = { run: { taskId: 1 }, tools: tools(["codemode", "running"]), nestedTools: [{ name: "read", status: "done", arguments: { path: "a" } }, { name: "wait_for", status: "sleeping", arguments: { path: "b" } }] };
    expect(await boardNow(nested, none)).toEqual({ tool: "wait_for", arg: "b" });
    // a script's card: the parked nested call runs (not "pending")
    const slots = { nestedTools: [{ parentCallId: "s1", callId: "s1/1", name: "wait_for", status: "sleeping", arguments: { path: "b" } }, { parentCallId: "s1", callId: "s1/2", name: "read", status: "pending", arguments: { path: "c" } }] };
    expect(codemodeCalls("s1", slots, undefined, false).calls.map((r) => [r.id, r.status])).toEqual([["1", "running"], ["2", "pending"]]);
  });

  test("the stall watch: what it waits on is the parked call, a wait (paused), not a stall; its print changes when it parks", () => {
    const at = (status: string) => ({ run: { taskId: 3, turns: 1 }, tools: [{ callId: "c1", name: "ask", status }] });
    expect(waitingOn(at("sleeping"))).toEqual({ what: "its ask call", callId: "c1", parked: true });
    expect(waitingOn(at("waiting"))).toEqual({ what: "its ask call", callId: "c1", parked: true });
    expect(waitingOn(at("running"))).toEqual({ what: "its ask call", callId: "c1" });
    expect(waitingOn({ tools: [{ callId: "c1", name: "ask", status: "sleeping" }, { callId: "c2", name: "bash", status: "running" }] })).toEqual({ what: "its bash call", callId: "c2" });
    expect(progressPrint(at("sleeping"))).not.toBe(progressPrint(at("running")));
    expect([stallPaused({}, at("sleeping")), stallPaused({}, at("waiting")), stallPaused({}, at("running")), stallPaused({ asking: true }, at("running")), stallPaused({ limited: true }, {}), stallPaused({}, { generation: { deferred: { id: "x" } } }), stallPaused({}, {})])
      .toEqual([true, true, false, true, true, true, false]);
  });
});
