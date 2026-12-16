// Workflow definitions (Stage 5.2f, D276; src/workflow-graph.ts): the check reports every problem at once, a cycle as a
// deterministic path, waves, fingerprints, the amend scope, and exact glob overlap. Pure functions: no server.
// Run: bun test tests/unit-workflow.test.ts
import { describe, expect, test } from "bun:test";
import {
  amendScope, compileWorkflow, diffFingerprints, downstream, globCovers, globsOverlap, graphErrorsText, MAX_NODE_BRIEF, MAX_WORKFLOW_NODES,
  MAX_WORKFLOW_COMMON, nodeFingerprint, normalizeGlob, writesOverlap,
} from "../src/workflow-graph.ts";
import { blockedWrite, patchDefinition, scratchDir, scratchWrite } from "../src/workflows.ts";
import * as Workflows from "../src/workflows.ts";
import { WORKFLOW_GUIDE, WORKFLOW_GUIDE_VERSION } from "../src/workflow-guide.ts";

const levels = ["off", "low", "medium", "high"];
const ro = (id: string, dependsOn?: string[]) => ({ id, brief: `do ${id}`, toolset: "read-only", ...(dependsOn ? { dependsOn } : {}) });
const ok = (def: unknown) => {
  const r = compileWorkflow(def, { levels });
  if (!r.ok) throw new Error(graphErrorsText(r.errors));
  return r.graph;
};
const codes = (def: unknown) => {
  const r = compileWorkflow(def, { levels });
  return r.ok ? [] : r.errors.map((e) => e.code);
};

describe("Stage 5.2f workflow definitions", () => {
  test("every problem of a definition at once, with its code", () => {
    const r = compileWorkflow({
      nodes: [
        { id: "Bad_ID", brief: "x", toolset: "read-only" },
        { id: "a", brief: "x", toolset: "read-only", dependsOn: ["a", "ghost"] },
        { id: "a", brief: "again", toolset: "read-only" },
        { id: "b", brief: "x".repeat(MAX_NODE_BRIEF + 1), toolset: "read-only" },
        { id: "c", brief: "writes nothing named" },
        { id: "d", brief: "x", toolset: "read-only", writes: ["src/a.ts"] },
        { id: "e", brief: "x", writes: ["/etc/passwd", "../up", "src/{a,b}.ts", ".piayn/workflows/x.md", "ok/*.ts"] },
        { id: "f", brief: "x", toolset: "everything" },
        { id: "g", brief: "x", toolset: "read-only", model: "no-slash" },
        { id: "h", brief: "x", toolset: "read-only", thinking: "ultra" },
        // (Stage 12.6e, D653) checks: a read-only node's only, a list of up to 8 commands
        { id: "i", brief: "x", writes: ["a.txt"], checks: ["bun run t tests/a.test.ts"] },
        { id: "j", brief: "x", toolset: "read-only", checks: Array.from({ length: 9 }, (_, k) => `echo ${k}`) },
        { id: "k", brief: "x", toolset: "read-only", checks: ["  "] },
      ],
    }, { levels });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const got = new Set(r.errors.map((e) => e.code));
    for (const c of ["bad_node_id", "duplicate_node", "self_dependency", "unknown_dependency", "brief_too_long", "writes_required", "writes_on_read_only", "bad_glob", "bad_toolset", "bad_model", "bad_thinking", "bad_checks"]) expect(got.has(c as any)).toBe(true);
    expect(r.errors.filter((e) => e.code === "bad_checks").map((e) => e.message)).toEqual([
      "node i has checks: they go with toolset read-only, the exact commands a read-only node may still run",
      "node j: checks names 9 commands; at most 8", "node k: a check is a command, not empty",
    ]);
    // four bad writes of e, each its own line; the good one passes
    expect(r.errors.filter((e) => e.code === "bad_glob" && e.node === "e").length).toBe(4);
    expect(graphErrorsText(r.errors)).toContain("- duplicate_node: node id a twice");
    // the empty, too big and malformed definitions
    expect(codes({ nodes: [] })).toEqual(["empty_workflow"]);
    expect(codes({ nodes: Array.from({ length: MAX_WORKFLOW_NODES + 1 }, (_, i) => ro(`n${i}`)) })).toContain("too_many_nodes");
    expect(codes({ nodes: Array.from({ length: 13 }, (_, i) => ({ ...ro(`n${i}`), brief: "x".repeat(MAX_NODE_BRIEF) })) })).toContain("definition_too_long");
    expect(codes(null)).toEqual(["bad_workflow"]);
    expect(codes({ nodes: "a" })).toEqual(["bad_workflow"]);
    expect(codes({ nodes: [ro("a"), 7] })).toContain("bad_workflow");
  });

  test("a cycle is reported as one deterministic path, the nodes only after it left out", () => {
    const def = { nodes: [ro("a"), ro("c", ["b"]), ro("b", ["c"]), ro("d", ["b"]), ro("z", ["y"]), ro("y", ["z"])] };
    const r = compileWorkflow(def, { levels });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const cyc = r.errors.filter((e) => e.code === "cycle");
    expect(cyc.length).toBe(1);
    expect(cyc[0]!.message).toContain("b -> c -> b");
    // the same whatever the order of the nodes
    const again = compileWorkflow({ nodes: [...def.nodes].reverse() }, { levels });
    expect(!again.ok && again.errors.find((e) => e.code === "cycle")!.message).toBe(cyc[0]!.message);
    // a three-node cycle from its smallest id
    const three = compileWorkflow({ nodes: [ro("q", ["r"]), ro("r", ["p"]), ro("p", ["q"])] }, { levels });
    expect(!three.ok && three.errors[0]!.message).toContain("p -> q -> r -> p");
  });

  test("waves are the longest distance from a root; dependents and the downstream set", () => {
    const g = ok({ name: "  build\n all ", nodes: [ro("a"), ro("b", ["a"]), ro("c"), ro("d", ["b", "c"]), ro("e", ["a", "d"])] });
    expect(g.name).toBe("build all");
    expect(g.waves).toEqual({ a: 1, b: 2, c: 1, d: 3, e: 4 });
    expect(g.depth).toBe(4);
    expect(g.dependents.a).toEqual(["b", "e"]);
    expect(downstream(g, ["b"])).toEqual(["b", "d", "e"]);
    expect(downstream(g, ["c"])).toEqual(["c", "d", "e"]);
    // duplicated dependencies and writes are kept once, writes normalized
    const h = ok({ nodes: [ro("a"), { id: "b", brief: "x", dependsOn: ["a", "a"], writes: ["./src//x.ts/", "src/x.ts"] }] });
    expect(h.nodes[1]).toEqual({ id: "b", brief: "x", dependsOn: ["a"], writes: ["src/x.ts"] });
  });

  test("a fingerprint ignores the order of keys, dependencies and writes; the amend scope is what changed and after", () => {
    const a = { id: "n", brief: "b", dependsOn: ["x", "y"], writes: ["b/*", "a/*"] };
    const b = { writes: ["a/*", "b/*"], dependsOn: ["y", "x"], brief: "b", id: "n", toolset: "all" as const };
    expect(nodeFingerprint(a)).toBe(nodeFingerprint(b));
    expect(nodeFingerprint({ ...a, brief: "c" })).not.toBe(nodeFingerprint(a));
    expect(nodeFingerprint({ ...a, model: "p/m" })).not.toBe(nodeFingerprint(a));
    expect(nodeFingerprint({ ...a, checks: ["x"] })).not.toBe(nodeFingerprint({ ...a, checks: ["y"] })); // (Stage 12.6e)
    expect(ok({ nodes: [{ ...ro("v"), checks: [" bun run t x ", "bun run t x"] }] }).nodes[0]!.checks).toEqual(["bun run t x"]);
    const before = ok({ nodes: [ro("a"), ro("b", ["a"]), ro("c"), ro("d", ["c"])] });
    const after = ok({ nodes: [ro("a"), ro("b", ["a"]), { ...ro("c"), brief: "do c better" }, ro("d", ["c"]), ro("e", ["a"])] });
    expect(diffFingerprints(before.fp, after.fp)).toEqual({ unchanged: ["a", "b", "d"], changed: ["c"], added: ["e"], removed: [] });
    expect(amendScope(before.fp, after)).toEqual(["c", "d", "e"]);
    const fewer = ok({ nodes: [ro("a")] });
    expect(diffFingerprints(before.fp, fewer.fp).removed).toEqual(["b", "c", "d"]);
  });

  test("glob overlap is exact, a pattern covering what is under it", () => {
    const table: [string, string, boolean][] = [
      ["src/**", "src/a.ts", true],
      ["src/*.ts", "src/x/a.ts", false],
      ["src/a", "src/a/b.ts", true],
      ["**/*.md", "docs/x.md", true],
      ["a*b", "ab*", true],
      ["a*b", "ac", false],
      ["src/*.ts", "src/*.js", false],
      ["src/?.ts", "src/ab.ts", false],
      ["src/?.ts", "src/*.ts", true],
      ["**", "anything/at/all", true],
      ["docs/**/x.md", "docs/a/b/x.md", true],
      // (y.md could be a folder: docs/a/b/y.md/x.md is both)
      ["docs/**/x.md", "docs/a/b/y.md", true],
      ["docs/**/x.md", "src/x.md", false],
      ["docs/*.md", "docs/a/b.md", false],
      ["lib", "library", false],
      ["*/test", "src/*", true],
      ["a/*/c", "a/b/d", false],
    ];
    for (const [p, q, want] of table) {
      expect([p, q, globsOverlap(p, q)]).toEqual([p, q, want]);
      expect([q, p, globsOverlap(q, p)]).toEqual([q, p, want]);
    }
    expect(writesOverlap(["src/a.ts", "docs/*"], ["docs/x.md"])).toBe(true);
    expect(writesOverlap(["src/a.ts"], [])).toBe(false);
    expect(writesOverlap(undefined, ["src/a.ts"])).toBe(false);
    for (const bad of ["", "/abs", "~/x", "a/../b", "a/{b}", "a/[b]", "!a", "a\\b", ".piayn/x", "C:/x", "a/b**", "x".repeat(201)]) expect([bad, normalizeGlob(bad)]).toEqual([bad, undefined]);
    expect(normalizeGlob("./a//b/")).toBe("a/b");
  });

  test("(5.2i) a write is covered by a node's writes: the path or a folder above it; the guard (write and edit only)", () => {
    const table: [string, string, boolean][] = [
      ["src/**", "src/a/b.ts", true], ["src/*.ts", "src/a.ts", true], ["src/*.ts", "src/a/b.ts", false], ["src/a", "src/a/b.ts", true],
      ["src/a/b.ts", "src/a", false], ["**/*.md", "docs/x.md", true], ["a?c", "abc", true], ["a?c", "ac", false], ["app/**", "app/[id]/page.tsx", true],
    ];
    for (const [g, p, want] of table) expect([g, p, globCovers(g, p)]).toEqual([g, p, want]);
    const meta = { workflow: { run: "wf2", node: "out", writes: ["notes/**"], root: "/w/proj" } };
    expect(blockedWrite("write", { path: "notes/a.md" }, meta)).toBeUndefined();
    expect(blockedWrite("edit", { path: "/w/proj/notes/x/y.md" }, meta)).toBeUndefined();
    expect(blockedWrite("write", { path: "./notes//a.md" }, meta)).toBeUndefined();
    for (const path of ["other.txt", "/w/proj2/notes/a.md", "/etc/x", "notes/../x", ""]) expect(blockedWrite("write", { path }, meta)).toStartWith("This is node out of workflow wf2: it changes only its writes (notes/**)");
    expect([blockedWrite("bash", { command: "touch x" }, meta), blockedWrite("write", { path: "x" }, {}), blockedWrite("write", { path: "x" }, { workflow: { run: "wf1", node: "r" } })]).toEqual([undefined, undefined, undefined]);
    // (Stage 5.6j, D293) a subagent whose spawn named writes: the same guard, its own words; a node's meta wins
    const sub = { parent: { sessionId: "3", kind: "subagent", name: "docs" }, writes: { globs: ["notes/**", "README.md"], root: "/w/proj/" } };
    for (const [name, args] of [["write", { path: "notes/a.md" }], ["edit", { path: "/w/proj/README.md" }], ["edit", { file_path: "notes/x/y.md" }], ["bash", { command: "touch elsewhere" }]] as const) expect([name, args, blockedWrite(name, args, sub)]).toEqual([name, args, undefined]);
    for (const path of ["src/a.ts", "/w/proj2/notes/a.md", "notes/../src/a.ts", "/etc/passwd", ""]) expect(blockedWrite("write", { path }, sub)).toBe(`You are subagent docs: you change only your writes (notes/**, README.md), from your folder. ${path || "That path"} is not one of them; leave it as it is and say in your answer what else should change.`);
    expect(blockedWrite("write", { path: "x" }, { ...sub, workflow: meta.workflow })).toStartWith("This is node out of workflow wf2:");
    expect(blockedWrite("write", { path: "x" }, { writes: { globs: "nope" } })).toBeUndefined();
  });

  test("(10.4g, D495) wakeWorkflows: the tick goes up and the parent's own sleeping scheduler is woken under the key it sleeps on", async () => {
    const wake = (Workflows as any).wakeWorkflows as (tx: any, parentId: any) => Promise<boolean>;
    const run = async (doc: any, task: any) => {
      const sent: unknown[] = [], reads: unknown[] = [];
      const tx = { doc: async (_d: any, id: any) => { reads.push(id); return doc; }, task: async (id: any) => (reads.push(`task ${id}`), task), signal: async (id: any, token: any, key: string, value: unknown) => { sent.push([id, token?.name, key, value]); return "delivered"; } };
      const woke = await wake(tx, 7);
      return { woke, sent, reads, tick: doc.tick };
    };
    const sleeping = (over: any = {}) => ({ id: 41, conversationId: 7, kind: "piayn.workflow-scheduler", state: { status: "sleeping", signals: [{ signal: "pi.other", key: "x" }, { signal: "piayn.workflow-wake", key: "tick:3:99" }], until: 1 }, ...over });
    expect(await run({ tick: 3, scheduler: 41, runs: {} }, sleeping())).toEqual({ woke: true, sent: [[41, "piayn.workflow-wake", "tick:3:99", {}]], reads: [7, "task 41"], tick: 4 });
    // about to admit (pending, running): its commit reads the new tick; no signal
    for (const status of ["pending", "running"]) expect(await run({ tick: 3, scheduler: 41, runs: {} }, sleeping({ state: { status } }))).toEqual({ woke: false, sent: [], reads: [7, "task 41"], tick: 4 });
    // only the scheduler of that parent, of that kind
    for (const other of [sleeping({ conversationId: 8 }), sleeping({ kind: "piayn.workflow-node" }), undefined]) expect((await run({ tick: 3, scheduler: 41, runs: {} }, other)).sent).toEqual([]);
    // no scheduler: nothing read or written
    expect(await run({ tick: 3, runs: {} }, sleeping())).toEqual({ woke: false, sent: [], reads: [7], tick: 3 });
  });

  test("(5.2j) the workflow guide: compact, the brief's five parts, the definition, the operations", () => {
    // (Stage 12.0e, D613: with the rules of writes, common, the scratch folder, check and patch: 2,851 -> 3,522;
    // Stage 12.0g, D615: a node's own worktree, 3,817; Stage 12.6e, D653·D654: checks and the judging node, 4,164)
    expect(WORKFLOW_GUIDE.length).toBeLessThan(4250);
    expect(WORKFLOW_GUIDE).toStartWith(`Workflow guide (version ${WORKFLOW_GUIDE_VERSION})`);
    for (const s of ["TASK:", "DELIVERABLE:", "SCOPE:", "VERIFY:", "STOP WHEN:", "up to 32", "dependsOn", "writes", "toolset read-only", ".piayn/workflows/<run>/<node>.md", "do not poll", "In plan mode every node must be read-only, without checks", "Two or three parts with no order between them are not a workflow"]) expect([s, WORKFLOW_GUIDE.includes(s)]).toEqual([s, true]);
    for (const op of ["retry {nodeIds?}", "send {node, message}", "amend {nodes, name?}", "cancel {nodeIds?}", "op status"]) expect([op, WORKFLOW_GUIDE.includes(op)]).toEqual([op, true]);
    // (Stage 12.0e, D613) the rules a start refused for, told before: writes, common, the scratch folder, check, patch
    expect(WORKFLOW_GUIDE_VERSION).toBe(4);
    for (const s of ["common?", "never under .piayn/", "so it needs writes", "has no writes", ".piayn/workflows/<run>/<node>.scratch/", "op check", 'patch: [{id', "{id, remove: true}"]) expect([s, WORKFLOW_GUIDE.includes(s)]).toEqual([s, true]);
    // (Stage 12.6e, D653·D654, version 4) a read-only node's checks; a job with criteria ends with a node that judges them
    for (const s of ["checks?", "checks: the exact commands such a node may still run, as written", "end it with a node of toolset read-only with checks (the commands it may run) that judges each criterion pass or fail and fixes nothing; otherwise do the final check yourself"]) expect([s, WORKFLOW_GUIDE.includes(s)]).toEqual([s, true]);
    // (Stage 12.0g, D615) a node's own worktree: what it is for, where from, how its work comes back
    for (const s of ["worktree?", "worktree: true", "from your folder's HEAD", "writes overlap run at once", "names it in its answer", "nothing merges by itself"]) expect([s, WORKFLOW_GUIDE.includes(s)]).toEqual([s, true]);
  });
});

describe("Stage 12.0e (D613): common, the scratch folder, a patch", () => {
  test("common: a text of at most 8000 characters, kept with the nodes and in every node's fingerprint; none leaves the fingerprints as they were", () => {
    const nodes = [ro("a"), ro("b", ["a"])];
    const plain = ok({ nodes });
    const withCommon = ok({ common: "  Shared rules.  ", nodes });
    expect(withCommon.common).toBe("Shared rules.");
    expect(plain.common).toBeUndefined();
    expect(plain.fp.a).toBe(nodeFingerprint(plain.nodes[0]!)); // (a run started before 12.0e keeps its fingerprints)
    expect(withCommon.fp.a).not.toBe(plain.fp.a);
    expect(ok({ common: "Other rules.", nodes }).fp.b).not.toBe(withCommon.fp.b);
    expect(ok({ common: "   ", nodes }).fp).toEqual(plain.fp);
    expect(codes({ common: "x".repeat(MAX_WORKFLOW_COMMON + 1), nodes })).toEqual(["common_too_long"]);
    expect(codes({ common: 5, nodes })).toEqual(["bad_workflow"]);
    expect(ok({ common: "x".repeat(MAX_WORKFLOW_COMMON), nodes }).common?.length).toBe(MAX_WORKFLOW_COMMON);
  });

  test("the scratch folder: write and edit there pass a node's writes guard and count as a read-only node's own; elsewhere as before", () => {
    const meta = { workflow: { run: "wf2", node: "out", writes: ["notes/**"], root: "/w/proj" } };
    expect(scratchDir("wf2", "out")).toBe(".piayn/workflows/wf2/out.scratch");
    for (const path of [".piayn/workflows/wf2/out.scratch/m.ts", "/w/proj/.piayn/workflows/wf2/out.scratch/a/b.md", "./.piayn/workflows/wf2/out.scratch/x"]) {
      expect([path, blockedWrite("write", { path }, meta), scratchWrite("edit", { path }, meta)]).toEqual([path, undefined, true]);
    }
    // another node's scratch, the run's folder, its result file, a way out: not its scratch
    for (const path of [".piayn/workflows/wf2/in.scratch/m.ts", ".piayn/workflows/wf2/out.md", ".piayn/workflows/wf2/out.scratch", ".piayn/workflows/wf2/out.scratch/../out.md", "/w/proj2/.piayn/workflows/wf2/out.scratch/x"]) {
      expect([path, scratchWrite("write", { path }, meta)]).toEqual([path, false]);
      expect(blockedWrite("write", { path }, meta)).toStartWith("This is node out of workflow wf2:");
    }
    // (Stage 12.6b, D650) a path outside its folder (a scratch file in /tmp): the refusal names its scratch folder; one
    // inside the folder but not in its writes (maybe the work itself): only why, as before
    const head = "This is node out of workflow wf2: it changes only its writes (notes/**), from its folder.";
    expect(blockedWrite("write", { path: "/tmp/x.ts" }, meta)).toBe(`${head} /tmp/x.ts is not one of them. A scratch file (notes, a script) goes in its scratch folder .piayn/workflows/wf2/out.scratch/; anything else: leave it as it is and say in your answer what should change.`);
    expect(blockedWrite("edit", { path: "../other/a.md" }, meta)).toContain("goes in its scratch folder .piayn/workflows/wf2/out.scratch/;");
    expect(blockedWrite("write", { path: "/tmp/x.ts" }, { workflow: { ...meta.workflow, home: "/w/sess" } })).toContain("goes in its scratch folder /w/sess/.piayn/workflows/wf2/out.scratch/;");
    expect(blockedWrite("write", { path: "src/other.ts" }, meta)).toBe(`${head} src/other.ts is not one of them; leave it as it is and say in your answer what else should change.`);
    // a read-only node (no writes) the same; bash, read, and a subagent that is no node: never
    const ro = { toolset: "read-only", workflow: { run: "wf1", node: "look", root: "/w/proj" } };
    expect(scratchWrite("write", { path: ".piayn/workflows/wf1/look.scratch/n.md" }, ro)).toBe(true);
    expect(scratchWrite("bash", { command: "touch .piayn/workflows/wf1/look.scratch/n.md" }, ro)).toBe(false);
    expect(scratchWrite("write", { path: ".piayn/workflows/wf1/look.scratch/n.md" }, { writes: { globs: ["x"], root: "/w/proj" } })).toBe(false);
  });

  test("a patch over a kept definition: fields replaced, null removes one, a new id adds a node, remove drops one; name and common; problems said", () => {
    const draft = { name: "perf", nodes: [{ id: "a", brief: "look", toolset: "all" }, { id: "b", brief: "build", writes: [".piayn/x/**"], dependsOn: ["a"] }, { id: "c", brief: "gone" }] };
    const r = patchDefinition(draft, { patch: [{ id: "a", toolset: "read-only" }, { id: "b", writes: ["src/**"], dependsOn: null }, { id: "c", remove: true }, { id: "d", brief: "new", toolset: "read-only" }], common: "rules" });
    expect(r).toEqual({ ok: true, def: { name: "perf", common: "rules", nodes: [{ id: "a", brief: "look", toolset: "read-only" }, { id: "b", brief: "build", writes: ["src/**"] }, { id: "d", brief: "new", toolset: "read-only" }] } });
    expect(draft.nodes[0]).toEqual({ id: "a", brief: "look", toolset: "all" }); // (the kept one is not changed)
    expect(ok((r as any).def).nodes.map((n) => n.id)).toEqual(["a", "b", "d"]);
    expect(patchDefinition(draft, { patch: [], name: null })).toEqual({ ok: true, def: { nodes: draft.nodes } });
    for (const [w, why] of [
      [{ patch: {} }, "patch is a list"], [{ patch: [{ brief: "x" }] }, "patch is a list"], [{ patch: [{ id: "zz", remove: true }] }, "no node zz"],
      [{ patch: [], nodes: [] }, "nodes or patch"],
    ] as const) expect([w, (patchDefinition(draft, w) as any).message]).toEqual([w, expect.stringContaining(why)]);
  });
});
