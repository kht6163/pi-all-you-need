// Making a linked session (src/linked-session.ts createLinkedSession, freeLinkedName; src/agent-defs.ts resolveDef;
// src/features/linked.ts busyTouches; Stage 5.5b, review S7): the subagent spawn's, the team start's and the workflow
// admit's copies made one. What each wrote stays: the conversation's agent settings and the meta's fields in their
// order (the three shapes the copies had), writes only (no table read inside); the refusal texts of a definition that is
// not there; the free name; which owners a change of the sessions at work touches. The deletes of a parent's linked
// sessions (deleteLinked) are tests/subagents.test.ts, tests/teams.test.ts and tests/workflows.test.ts.
// Run: bun test tests/linked-session.test.ts
import { describe, expect, test } from "bun:test";
import { AgentDoc } from "@earendil-works/pi-durable";
import { resolveDef } from "../src/agent-defs.ts";
import { busyTouches } from "../src/features/linked.ts";
import { createLinkedSession, freeLinkedName } from "../src/linked-session.ts";

const META = { meta: "token" };

/** A fake commit: the new conversation 42, its docs, the calls in order. */
function fakeTx() {
  const docs = new Map<any, any>([[AgentDoc, {}], [META, {}]]);
  const calls: string[] = [];
  const tx = {
    createConversation: async (o: any) => { calls.push(`create ${JSON.stringify(o)}`); return { id: 42 }; },
    doc: async (d: any, id: number) => { calls.push(`doc ${d === AgentDoc ? "agent" : "meta"} ${id}`); return docs.get(d); },
  };
  return { tx, calls, agentDoc: docs.get(AgentDoc), meta: docs.get(META) };
}

describe("createLinkedSession (Stage 5.5b)", () => {
  test("a subagent's: model, folder, instructions, the tool filter, read-only; the meta's fields in their order", async () => {
    const t = fakeTx();
    const id = await createLinkedSession(t.tx, {
      meta: META, parent: { sessionId: "7", kind: "subagent", name: "rev" }, projectId: "p1", now: 5,
      model: { provider: "stub", modelId: "m1", thinking: "high" }, cwd: "/w", instructions: "You are rev.",
      removeTools: [{ name: "subagent" }, { name: "team" }], toolset: "read-only",
    });
    expect(id).toBe("42");
    expect(t.calls).toEqual(['create {"ownership":{"kind":"ownerless"}}', "doc agent 42", "doc meta 42"]);
    expect(t.agentDoc).toEqual({ model: { provider: "stub", modelId: "m1" }, thinkingLevel: "high", instructions: "You are rev.", cwd: "/w", tools: { remove: ["subagent", "team"] } });
    expect(JSON.stringify(t.meta)).toBe('{"title":"rev","titleSet":true,"createdAt":5,"updatedAt":5,"projectId":"p1","parent":{"sessionId":"7","kind":"subagent","name":"rev"},"modelSet":true,"ownModel":{"provider":"stub","modelId":"m1","thinkingLevel":"high"},"toolset":"read-only"}');
  });

  test("a team member's: no folder of its own, no tools to remove, all tools", async () => {
    const t = fakeTx();
    await createLinkedSession(t.tx, {
      meta: META, parent: { sessionId: "7", kind: "team", name: "dev" }, projectId: "p1", now: 6,
      model: { provider: "stub", modelId: "m2", thinking: "off" }, cwd: undefined, instructions: "You are dev.", removeTools: [],
    });
    expect(t.agentDoc).toEqual({ model: { provider: "stub", modelId: "m2" }, thinkingLevel: "off", instructions: "You are dev." });
    expect(JSON.stringify(t.meta)).toBe('{"title":"dev","titleSet":true,"createdAt":6,"updatedAt":6,"projectId":"p1","parent":{"sessionId":"7","kind":"team","name":"dev"},"modelSet":true,"ownModel":{"provider":"stub","modelId":"m2","thinkingLevel":"off"}}');
  });

  test("a workflow node's: no model of its own (the default), its workflow field last; the title display-masked", async () => {
    const t = fakeTx();
    await createLinkedSession(t.tx, {
      meta: META, parent: { sessionId: "7", kind: "subagent", name: "wf1-lint" }, projectId: "p1", now: 7, cwd: "/w",
      instructions: "You are wf1-lint.", removeTools: [{ name: "subagent" }], extraMeta: { workflow: { run: "wf1", node: "lint", root: "/w" } },
    });
    expect(t.agentDoc).toEqual({ instructions: "You are wf1-lint.", cwd: "/w", tools: { remove: ["subagent"] } });
    expect(JSON.stringify(t.meta)).toBe('{"title":"wf1-lint","titleSet":true,"createdAt":7,"updatedAt":7,"projectId":"p1","parent":{"sessionId":"7","kind":"subagent","name":"wf1-lint"},"workflow":{"run":"wf1","node":"lint","root":"/w"}}');
  });
});

describe("a definition's child (Stage 5.5b)", () => {
  const def = (name: string, use: string[]) => ({ name, use, scope: "project", lock: [], instructions: "", toolset: "all" }) as any;
  const defs = async () => [def("reviewer", ["subagent"]), def("dev", ["team"]), def("both", ["subagent", "team"])];

  test("resolveDef: no agent, none of that name (the texts of each use), one applied, a refusal of applyDef", async () => {
    expect(await resolveDef(defs, "p1", { name: "x" }, "subagent")).toBeUndefined();
    expect(await resolveDef(defs, "p1", { agent: " nope " }, "subagent")).toEqual({ refuse: "No agent definition named nope: the user's for subagents are reviewer, both." });
    expect(await resolveDef(defs, "p1", { agent: 3 }, "team")).toEqual({ refuse: "No agent definition named (none): the user's for team members are dev, both." });
    expect(await resolveDef(undefined, "p1", { agent: "dev" }, "team")).toEqual({ refuse: "No agent definition named dev: the user has none for team members." });
    expect(await resolveDef(async () => [def("dev", ["team"])], "p1", { agent: "x" }, "subagent")).toEqual({ refuse: "No agent definition named x: the user has none for subagents." });
    expect(await resolveDef(async () => { throw new Error("unreadable"); }, "p1", { agent: "x" }, "subagent")).toEqual({ refuse: "No agent definition named x: the user has none for subagents." });
    const got: any = await resolveDef(defs, "p1", { agent: "reviewer", toolset: "read-only" }, "subagent");
    expect([got.def.name, got.applied.toolset, got.applied.over]).toEqual(["reviewer", "read-only", ["toolset"]]);
    expect(await resolveDef(defs, "p1", { agent: "dev" }, "subagent")).toEqual({ refuse: "The agent definition dev is not for subagents: it says use team." });
  });

  test("freeLinkedName: the live records' names taken (and the reserved one), the next free", async () => {
    const recs = { rev: { live: true }, "rev-2": { live: false }, lead: { live: false } };
    const isLive = async (r: { live: boolean }) => r.live;
    expect(await freeLinkedName("rev", recs, isLive)).toBe("rev-2");
    expect(await freeLinkedName("lead", recs, isLive)).toBe("lead");
    expect(await freeLinkedName("lead", recs, isLive, "lead")).toBe("lead-2");
    expect(await freeLinkedName("x", {}, isLive)).toBe("x");
  });
});

test("busyTouches: an owner is touched when one of its sessions starts or stops working, or ends a run", () => {
  const owners = new Map([["11", "1"], ["12", "1"], ["21", "2"]]);
  const touches = busyTouches(owners);
  expect([...touches({ busy: ["11", "99"] })]).toEqual(["1"]);
  expect([...touches({ busy: ["11", "21"] })]).toEqual(["2"]);
  expect([...touches({ busy: ["21"] })]).toEqual(["1"]);
  expect([...touches({ busy: ["21"], ended: { "12": {} } })]).toEqual(["1"]);
  expect([...touches({ busy: [], ended: { "99": {} } })]).toEqual(["2"]);
  expect([...touches({ busy: [] })]).toEqual([]);
});
