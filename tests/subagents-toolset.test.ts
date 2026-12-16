// Stage 3.4v (D112): a read-only subagent and a message that waits for a child's current work, end to end over HTTP
// with the stub model. `subagent spawn {toolset: "read-only"}` stores meta.toolset in the child (src/subagents.ts): the
// read_only tool guard (order 33, src/plan.ts blockedReadOnly, plan mode's policy) blocks writes, edits and other
// commands for whoever drives the child (the parent's work, a person typing in it), read-only commands pass; the child's
// read_only section (order 23) says so, the parent's has none; the state names it (parent subagents[].toolset, child
// subagentOf.toolset) and the list action says it; a fork of the child is a top-level session with every tool; team
// start takes no toolset. `subagent message {followUp: true}` queues the message after the child's current work (the
// reporter's whenBusy "followUp", src/subagents.ts ReporterInput.followUp) and both answers come back, in order, none
// withdrawn as idle. A codemode script's nested calls are covered in tests/tool-guards.test.ts (in-process). One stub
// server, started once. Run: bun test tests/subagents-toolset.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { blockedInPlanMode, blockedReadOnly, READ_ONLY, readOnlyCall, checksSection } from "../src/plan.ts";
import { createSubagents, SUBAGENT_GUIDE } from "../src/subagents.ts";
import { createTeams } from "../src/teams.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { client, newSession, pollState, send, stateOf, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-sa-toolset-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const ENV = { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60" };
const home = join(tmp, "home");
const ws = join(home, "workspace");
let srv: Srv, c: Client;
beforeAll(async () => {
  srv = await startServer({ home, seedProject: true, env: ENV });
  c = client(srv.base);
  writeFileSync(join(ws, "notes.txt"), "keep me\n");
}, 40_000);
afterAll(async () => { await srv?.stop(); });

const toolMsg = (args: unknown) => `STUB_TOOL:subagent ${JSON.stringify(args)}`;
const state = (id: string) => stateOf(c, id);
/** Polls until `pick(state)` is truthy; returns it. */
const until = <T>(id: string, pick: (st: any) => T, ms = 15_000) => pollState(c, id, pick, { ms });
const reports = (st: any) => (st.items ?? []).filter((x: any) => x.type === "subagent-report");
const tools = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
/** Sends `text` to `id` and returns its newest tool card once the session is idle again. */
async function runTool(id: string, text: string) {
  const before = tools(await state(id)).length;
  await send(c, id, text);
  return until(id, (st) => { const t = tools(st); return !st.busy && t.length > before && t[t.length - 1].status !== "pending" && t[t.length - 1].status !== "running" ? t[t.length - 1] : undefined; });
}
const call = (parent: string, args: unknown) => runTool(parent, toolMsg(args));
/** The session's answer to STUB_SECTION:read_only. */
async function section(id: string): Promise<string> {
  const n = (await state(id)).items.length;
  await send(c, id, "STUB_SECTION:read_only");
  return until(id, (s) => { const last = s.items[s.items.length - 1]; return !s.busy && s.items.length > n && String(last?.text ?? "").startsWith("read_only=") && last.text; });
}
/** The child's session id from a spawn's tool card ("Started <name> (session <id>) ..."). */
const spawned = (t: any) => /\(session (\d+)\)/.exec(String(t.output))![1];
const blocked = (t: any, tool: string, args: Record<string, unknown>) =>
  expect([t.status, t.output]).toEqual(["error", expect.stringContaining(`[error] Tool call blocked: ${blockedReadOnly(tool, args)}\n</harness>`)]);

describe("the read-only policy (src/plan.ts, plan mode's)", () => {
  test("readOnlyCall: read, remember, codemode and simple read-only commands; blockedReadOnly and blockedInPlanMode agree on what passes", () => {
    const calls: [string, Record<string, unknown>, boolean][] = [
      ["read", { path: "a" }, true], ["remember", { text: "x" }, true], ["codemode", { code: "x" }, true],
      ["bash", { command: "ls -la" }, true], ["bash", { command: "git log --oneline | head" }, true], ["bash", { command: "grep -r x ." }, true],
      ["bash", { command: "rm -rf x" }, false], ["bash", { command: "ls > out" }, false], ["bash", { command: "git commit -m x" }, false],
      ["bash", {}, false], ["write", { path: "a", content: "x" }, false], ["edit", { path: "a" }, false], ["team", { action: "list" }, false],
    ];
    for (const [tool, args, ok] of calls) {
      expect([tool, args, readOnlyCall(tool, args), blockedReadOnly(tool, args) === undefined, blockedInPlanMode(tool, args) === undefined]).toEqual([tool, args, ok, ok, ok]);
    }
    expect(blockedReadOnly("write", {})).toBe("This session is read-only: The write tool can change things, so it is blocked. Read and use read-only commands, and say in your answer what should change.");
    expect(blockedReadOnly("bash", { command: "rm x" })).toBe("This session is read-only: This command is not a simple read-only one: it has the command `rm`, which is not one of the read-only commands (cat, head, tail, grep, rg, find, ls, git status/log/diff/show, …). Read and use read-only commands, and say in your answer what should change.");
    expect(READ_ONLY).toStartWith("This session is read-only: ");
    // (Stage 12.6e, D653) the meta's checks: exactly those commands (trimmed) pass bash, nothing else; plan mode takes none
    const meta = { toolset: "read-only", checks: ["echo ok > a.txt", "bun run t tests/a.test.ts"] };
    const passes = (command: string) => blockedReadOnly("bash", { command }, meta) === undefined;
    expect(["echo ok > a.txt", "  bun run t tests/a.test.ts\n", "echo ok > b.txt", "echo ok > a.txt && rm x", "echo ok > a.txt;", "bun run t tests/a.test.ts -t x", "ls"].map(passes)).toEqual([true, true, false, false, false, false, true]);
    expect([blockedInPlanMode("bash", { command: "echo ok > a.txt" }, meta) !== undefined, readOnlyCall("bash", { command: "echo ok > a.txt" }, meta), blockedReadOnly("write", { path: "a.txt" }, meta) !== undefined]).toEqual([true, false, true]);
    // (Stage 12.6h, D657) git after cd is refused, but a check is matched as written, so `cd X && git …` in checks passes
    const cdGit = { toolset: "read-only", checks: ["cd sub && git log -1"] };
    expect(["cd sub && git log -1", "cd sub && git log -2"].map((command) => blockedReadOnly("bash", { command }, cdGit) === undefined)).toEqual([true, false]);
    expect(blockedInPlanMode("bash", { command: "cd sub && git log -1" }, cdGit)).toStartWith("Plan mode is on: This command is not a simple read-only one: it has git after `cd`: ");
    expect(checksSection(meta.checks)).toBe("You may also run exactly these commands with bash, as they are written; any other command stays blocked:\n- echo ok > a.txt\n- bun run t tests/a.test.ts");
    // (Stage 3.9x) the subagent tool: through the plan guard (src/subagents.ts holds it to the plan), never a read-only session's
    for (const action of ["spawn", "message", "stop", "list"]) {
      expect([action, readOnlyCall("subagent", { action }), blockedInPlanMode("subagent", { action }), blockedReadOnly("subagent", { action }) !== undefined]).toEqual([action, false, undefined, true]);
    }
  });
});

describe("the tool's schema and text", () => {
  test("toolset (spawn: all | read-only) and followUp (message) are optional; the guide names them; team start has a toolset only with agent", () => {
    const LEVELS = ["off", "low"];
    const base: any = { meta: {}, projectOf: () => "", log: () => {}, levels: LEVELS, clampThinking: (_r: unknown, l: string) => l, send: async () => undefined, stop: async () => {}, harness: () => undefined, enabled: () => true };
    const p = createSubagents(base).tool.parameters;
    expect(p.properties.toolset.anyOf.map((x: any) => x.const)).toEqual(["all", "read-only"]);
    expect(p.properties.toolset.description).toBe("spawn only: read-only: it reads and runs read-only commands (ls, grep, git log, ...) only; MCP tools are not blocked. Default all."); // (Stage 5.6j: shorter, -39)
    expect([p.properties.followUp.type, p.properties.followUp.description]).toEqual(["boolean", "message only: deliver after its current work instead of at its next pause."]);
    expect(p.properties.checks.description).toBe("spawn with toolset read-only only: the exact commands it may still run (a test file, an e2e module), up to 8."); // (Stage 12.6e, D653)
    expect(p.required ?? []).not.toContain("toolset");
    expect(p.required ?? []).not.toContain("followUp");
    expect(SUBAGENT_GUIDE).toContain("spawn (name, message; the rest optional)"); // (Stage 5.6j: the schema says which are optional)
    expect(SUBAGENT_GUIDE).toContain("followUp: after its current work instead");
    expect(SUBAGENT_GUIDE).toContain("toolset read-only for work that must change nothing");
    const teams: any = createTeams({ ...base, removeTools: () => [] });
    // (Stage 3.9l, D174: team start takes a toolset only with agent, an agent definition: refused without one)
    expect(teams.tool.parameters.properties.toolset.description).toStartWith("start with agent only:");
  });
});

describe("a read-only subagent", () => {
  test("spawned read-only: the state and the list say so; writes, edits and other commands are blocked, reads pass; its section; a fork has every tool", async () => {
    const parent = await newSession(c);
    // a bad toolset is refused before anything is made
    let t = await call(parent, { action: "spawn", name: "bad", message: "x", toolset: "none" });
    expect(t.status).toBe("error");
    expect((await state(parent)).subagents).toBeUndefined();

    t = await call(parent, { action: "spawn", name: "looker", message: "hello there", toolset: "read-only" });
    expect(t.status).toBe("done");
    const ro = spawned(t);
    expect(t.output).toBe(`Started looker (session ${ro}) on piayn-stub/stub, read-only. Its answer comes back to you by itself: carry on with your own part, or finish your reply; do not poll.`);
    const all = await call(parent, { action: "spawn", name: "doer", message: "hi", toolset: "all" });
    expect(all.output).not.toContain("read-only");
    const rw = spawned(all);
    let st = await until(parent, (s) => !s.busy && reports(s).length >= 1 && (s.subagents ?? []).length === 2 && s);
    expect(st.subagents.map((s: any) => [s.name, s.toolset])).toEqual([["looker", "read-only"], ["doer", undefined]]);
    expect((await state(ro)).subagentOf).toMatchObject({ sessionId: parent, name: "looker", toolset: "read-only" });
    expect((await state(rw)).subagentOf.toolset).toBeUndefined();
    t = await call(parent, { action: "list", name: "all" });
    expect(t.output).toMatch(new RegExp(`^looker \\(session ${ro}, read-only\\): idle\\ndoer \\(session ${rw}\\): idle$`));
    // the toolset is the spawn's: a message asking for another is refused before anything is sent (the same one passes)
    t = await call(parent, { action: "message", name: "looker", message: "now write", toolset: "all" });
    expect([t.status, t.output]).toEqual(["error", "The toolset is fixed at spawn: looker has read-only tools. Start a new subagent for another toolset."]);
    t = await call(parent, { action: "message", name: "doer", message: "only read", toolset: "read-only" });
    expect([t.status, t.output]).toEqual(["error", "The toolset is fixed at spawn: doer has all tools. Start a new subagent for another toolset."]);
    expect((await state(parent)).subagents.map((s: any) => [s.name, s.asked])).toEqual([["looker", "hello there"], ["doer", "hi"]]);

    // the section: the read-only child only
    expect(await section(ro)).toBe(`read_only=${READ_ONLY}`);
    expect(await section(rw)).toBe("read_only=(none)");
    expect(await section(parent)).toBe("read_only=(none)");

    // a person typing in the read-only child is held to it too: write, edit, rm blocked; ls and cat pass
    const w = { path: "made.txt", content: "x" };
    blocked(await runTool(ro, `STUB_TOOL:write ${JSON.stringify(w)}`), "write", w);
    const e = { path: "notes.txt", edits: [{ oldText: "keep", newText: "lose" }] };
    blocked(await runTool(ro, `STUB_TOOL:edit ${JSON.stringify(e)}`), "edit", e);
    blocked(await runTool(ro, "STUB_BASH:rm notes.txt"), "bash", { command: "rm notes.txt" });
    expect([existsSync(join(ws, "made.txt")), readFileSync(join(ws, "notes.txt"), "utf8")]).toEqual([false, "keep me\n"]);
    t = await runTool(ro, "STUB_BASH:ls");
    expect([t.status, t.output]).toEqual(["done", expect.stringContaining("notes.txt")]);
    expect((await runTool(ro, `STUB_TOOL:read ${JSON.stringify({ path: "notes.txt" })}`)).status).toBe("done");
    // the other child writes
    t = await runTool(rw, `STUB_TOOL:write ${JSON.stringify({ path: `rw-${TAG}.txt`, content: "x" })}`);
    expect(t.status).toBe("done");

    // the parent's work through the child is held too
    t = await call(parent, { action: "message", name: "looker", message: `STUB_TOOL:write ${JSON.stringify(w)}` });
    expect(t.status).toBe("done");
    st = await until(parent, (s) => !s.busy && reports(s).some((r: any) => r.reports.some((x: any) => x.name === "looker")) && reports(s).length >= 2 && s);
    expect(existsSync(join(ws, "made.txt"))).toBe(false);
    blocked(tools(await until(ro, (s) => !s.busy && s)).at(-1), "write", w);

    // a fork of the read-only child: a top-level session with every tool, no read-only section
    const cs = await state(ro);
    const answer = cs.items.find((x: any) => x.type === "assistant").entryId;
    const fork = await c.post(`/api/sessions/${ro}/fork`, { entryId: answer });
    expect(fork.status).toBe(201);
    const fid = String(fork.j.id);
    await until(fid, (s) => !s.busy);
    expect((await state(fid)).subagentOf).toBeUndefined();
    expect(await section(fid)).toBe("read_only=(none)");
    t = await runTool(fid, `STUB_TOOL:write ${JSON.stringify({ path: `fork-${TAG}.txt`, content: "x" })}`);
    expect(t.status).toBe("done");
    expect(existsSync(join(ws, `fork-${TAG}.txt`))).toBe(true);
    // the child itself stays read-only
    blocked(await runTool(ro, `STUB_TOOL:write ${JSON.stringify(w)}`), "write", w);

    // (Stage 12.6e, D653) checks: read-only only, up to 8; the child runs exactly those, as written
    const check = `echo checked > check-${TAG}.txt`;
    t = await call(parent, { action: "spawn", name: "bad-checks", message: "x", checks: [check] });
    expect([t.status, t.output]).toEqual(["error", "checks go with toolset read-only: the exact commands a read-only subagent may still run."]);
    t = await call(parent, { action: "spawn", name: "bad-checks", message: "x", toolset: "read-only", checks: Array.from({ length: 9 }, (_, i) => `echo ${i}`) });
    expect([t.status, t.output]).toEqual(["error", "checks names 9 commands; at most 8."]);
    t = await call(parent, { action: "spawn", name: "checker", message: "hello", toolset: "read-only", checks: [` ${check} `, check] });
    const ck = spawned(t);
    expect(t.output).toStartWith(`Started checker (session ${ck}) on piayn-stub/stub, read-only, checks 1. `);
    await until(parent, (s) => !s.busy && reports(s).some((r: any) => r.reports.some((x: any) => x.name === "checker")));
    expect((await call(parent, { action: "list", name: "checker" })).output).toStartWith(`checker (session ${ck}, read-only, checks 1)`);
    expect(await section(ck)).toBe(`read_only=${READ_ONLY}\n\n${checksSection([check])}`);
    const other = `echo checked > other-${TAG}.txt`;
    blocked(await runTool(ck, `STUB_BASH:${other}`), "bash", { command: other });
    blocked(await runTool(ck, `STUB_BASH:${check} && rm notes.txt`), "bash", { command: `${check} && rm notes.txt` });
    expect((await runTool(ck, `STUB_BASH:${check}`)).status).toBe("done");
    expect([readFileSync(join(ws, `check-${TAG}.txt`), "utf8"), existsSync(join(ws, `other-${TAG}.txt`)), readFileSync(join(ws, "notes.txt"), "utf8")]).toEqual(["checked\n", false, "keep me\n"]);
  }, 90_000);
});

describe("plan mode (Stage 3.9x, D182)", () => {
  test("a spawn is read-only whatever it asks; work goes to read-only children only; list and stop pass; a level above the parent's stays", async () => {
    const parent = await newSession(c);
    const doer = spawned(await call(parent, { action: "spawn", name: "doer", message: "hi" }));
    await until(parent, (s) => !s.busy && reports(s).length >= 1);
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: true })).status).toBe(200);
    let t = await call(parent, { action: "spawn", name: "scout", message: "look around", toolset: "all", thinking: "high" });
    expect([t.status, t.output]).toEqual(["done", expect.stringContaining(", read-only (plan mode is on). ")]);
    // (Stage 12.6e, D653) plan mode runs no command but read-only ones: a spawn with checks is refused
    expect(await call(parent, { action: "spawn", name: "checker", message: "x", toolset: "read-only", checks: ["bun run t x"] })).toMatchObject({ status: "error", output: "In plan mode a subagent runs no commands but read-only ones; give checks after the plan is approved." });
    const scout = spawned(t);
    const st = await until(parent, (s) => !s.busy && (s.subagents ?? []).length === 2 && reports(s).length >= 2 && s);
    expect(st.subagents.map((s: any) => [s.name, s.toolset])).toEqual([["doer", undefined], ["scout", "read-only"]]);
    await waitLog(srv, `subagent scout started as session ${scout} (piayn-stub/stub, thinking high, read-only (plan mode))`);
    // the child is read-only for good: writes blocked, also after the plan is approved (below)
    const w = { path: `plan-${TAG}.txt`, content: "x" };
    blocked(await runTool(scout, `STUB_TOOL:write ${JSON.stringify(w)}`), "write", w);
    t = await call(parent, { action: "message", name: "doer", message: "write it" });
    expect([t.status, t.output]).toEqual(["error", "Plan mode is on: doer has every tool, so work for it is blocked until the user approves the plan. Spawn a subagent to explore instead (it is read-only), or stop doer."]);
    t = await call(parent, { action: "message", name: "scout", message: "more" });
    expect(t.status).toBe("done");
    // the message keeps its level above the parent's (off): no longer lowered
    expect((await state(scout)).thinking).toBe("high");
    expect((await call(parent, { action: "list", name: "scout" })).output).toContain(`scout (session ${scout}, read-only)`);
    expect((await call(parent, { action: "stop", name: "doer" })).status).toBe("done");
    // (the team tool stays blocked by the plan guard: the policy table above; the switch is off here)
    // off: a spawn has every tool again; the read-only child stays so
    expect((await c.post(`/api/sessions/${parent}/plan`, { on: false })).status).toBe(200);
    t = await call(parent, { action: "spawn", name: "after", message: "hi" });
    expect(t.output).not.toContain("read-only");
    blocked(await runTool(scout, `STUB_TOOL:write ${JSON.stringify(w)}`), "write", w);
    expect(existsSync(join(ws, `plan-${TAG}.txt`))).toBe(false);
    expect((await state(doer)).subagentOf.toolset).toBeUndefined();
  }, 60_000);
});

describe("message {followUp}", () => {
  test("waits for the child's current work: the second job runs after the first answer; both come back, in order, none withdrawn", async () => {
    const parent = await newSession(c);
    // a first job that runs until the follow-up arrived (asserted below: else the test would pass without a follow-up,
    // the second message starting a run of its own either way; Stage 7.9e: a gate the test opens, not 3 s)
    const job = gate(ws, "first-job");
    const first = `STUB_BASH:${job.cmd} && echo first-done`;
    let t = await call(parent, { action: "spawn", name: "worker", message: first });
    const child = spawned(t);
    await until(child, (s) => s.busy);
    t = await call(parent, { action: "message", name: "worker", message: "second job", followUp: true });
    // (Stage 4.9i: the parent is told it waits)
    expect(t.output).toBe("Queued for worker: it is at work and takes the message only when its current work ends; until then it works on what it had. list shows what waits. Its answer comes back to you as a message; do not poll.");
    expect((await state(child)).busy).toBe(true);
    job.open();
    const st = await until(parent, (s) => !s.busy && reports(s).flatMap((r: any) => r.reports).length >= 2 && s);
    const sent = reports(st).flatMap((r: any) => r.reports);
    expect(sent.map((x: any) => [x.name, x.status])).toEqual([["worker", "answered"], ["worker", "answered"]]);
    const text = reports(st).map((r: any) => r.text).join("\n");
    expect(text).not.toContain("went idle");
    expect(text.indexOf("first-done")).toBeGreaterThan(-1);
    expect(text.indexOf("stub reply: second job")).toBeGreaterThan(text.indexOf("first-done"));
    // in the child: the second message came after the first work's answer (a follow-up, not steered into it)
    const cs = await until(child, (s) => !s.busy && s);
    const at = (pick: (x: any) => boolean) => cs.items.findIndex(pick);
    const firstAnswer = at((x: any) => x.type === "assistant" && String(x.text ?? "").includes("first-done"));
    const second = at((x: any) => x.type === "subagent-message" && x.text === "second job");
    expect([firstAnswer > -1, second > firstAnswer]).toEqual([true, true]);
  }, 60_000);
});
