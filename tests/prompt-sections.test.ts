// The system prompt's sections (Stage 3.0x, src/features/sections.ts): the piayn extension's sections are assembled
// from a registry (key, order, render) instead of an inline list. Pins the exact bytes the model is sent — every
// section's key, its place and its text, also the sections piayn does not own (codemode: its own extension, after cwd;
// instructions: pi-durable appends it last) — for representative sessions: plain, project context files + skills +
// net note + code mode on, code mode only, plan mode, a goal, a scheduled message, per-session instructions, all at once,
// and the patches when plan mode / a goal / instructions arrive after the first turn. (Stage 11.9r, D599) The plain and
// lead agents have the todo switch off (their bytes as before it); the full one has it at its default (on): the todo
// section after project_context, plan mode's words asking for the plan with the tool. The expected values were captured
// from the code before the refactor (a capture extension's GenerationTask beforeRequest hook sees the request's system
// messages); only the temp folder is interpolated. Also the registry itself (orders, duplicates, freezing). Run:
//   bun test tests/prompt-sections.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { defineExtension, GenerationTask, hook } from "@earendil-works/pi-durable";
import * as A from "../src/agent.ts";
import { codemodeOnSection, ONLY_HEAD } from "../src/codemode.ts";
import { extensionDefaults } from "../src/features/extensions.ts";
import { sectionTable } from "../src/features/sections.ts";
import { PIP_EXTENSION, PIP_RELAY_NOTE } from "../src/pip.ts";
import { PLANNING, PLANNING_TODO } from "../src/plan.ts";
import { TODO_EXTENSION, TODO_SECTION } from "../src/todo.ts";
import { createCommandSources } from "../src/prompts.ts";
import { SCHEDULE_GUIDE } from "../src/schedules.ts";
import ts from "typescript";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { callSites, lit, nodesIn, propOf, shape } from "./helpers/ts-calls.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();

const ctx = A.context;
const tmp = tmpHome("piayn-prompt-");
type Opened = Awaited<ReturnType<typeof A.openAgent>>;

// ---- the expected sections (literal text; the feature constants PLANNING and SCHEDULE_GUIDE are imported) ----
/** (Stage 4.9o, D259) the preamble's third line in every project kind (local, SSH): check before "done". */
const DONE_CHECK = "Before you say work is done, check it: run its tests, build, or app, and read the result. Say plainly what you did not check; never claim a check you did not run.";
const PRE = `You are piayn, a concise coding agent. Work in the project directory (the cwd section).\nbash and the file tools act on this computer as its user (the user's HOME, the network, paths outside the project too). Change nothing outside the project unless asked. Never rerun a command that was interrupted unless asked.\n${DONE_CHECK}`;
const CODEMODE_HINT = "Prefer one codemode script that batches independent tool calls (`await Promise.allSettled([...])`) over many single calls; its calls run on this computer too. In codemode scripts check `exitCode` of `tools.bash`.";
/** A plain agent's preamble: its three lines (Stage 6.4c, D351: a host-mode project's words for every local project, no net note; Stage 6.5d, D353: without "This project runs without a sandbox: "). */
const PLAIN_PREAMBLE = PRE;
const projectContext = (ws: string) => `<project_context>\nProject instructions from the project's context files (AGENTS.md / CLAUDE.md), the project root's first and a deeper folder's after it (the deeper one wins where they disagree). Follow them for work in this project unless the user says otherwise.\n\n<file path="${ws}/AGENTS.md">\nUse tabs.\n</file>\n</project_context>`;
const skills = (ws: string) => `<skills>\nThe following skills provide specialized instructions for specific tasks.\nRead a skill's file (the read tool) when the task matches its description.\nWhen a skill file references a relative path, resolve it against the skill directory (parent of SKILL.md / dirname of the path) and use that absolute path in tool commands.\n\n<available_skills>\n  <skill>\n    <name>demo</name>\n    <description>A demo skill</description>\n    <location>${ws}/.pi/skills/demo/SKILL.md</location>\n  </skill>\n</available_skills>\n</skills>`;
const PLAN = `<plan_mode>\n${PLANNING}\n</plan_mode>`;
/** (Stage 11.9r, D599) with the todo tool offered: plan mode asks for the plan with it, and the todo section. */
const PLAN_TODO = `<plan_mode>\n${PLANNING_TODO}\n</plan_mode>`;
const TODO = `<todo>\n${TODO_SECTION}\n</todo>`;
const GOAL = "<goal>\nThis session has a goal: `test -f done.txt` must pass. It runs in the working directory after each of your final answers; while it fails, you get the end of its output and keep going, for 5 checks at most.\n</goal>";
const SCHEDULES = `<schedules>\n${SCHEDULE_GUIDE}\n</schedules>`;
const INSTRUCTIONS = "<instructions>\nAnswer in one line.\n</instructions>";
const cwd = (ws: string) => `<cwd>\n${ws}\n</cwd>`;
const PIP_RELAY = `<pip_relay>\n${PIP_RELAY_NOTE}\n</pip_relay>`;

// ---- the capture: every request's system messages, by conversation ----
const seen = new Map<string, any[][]>();
const capture = defineExtension({
  name: "prompt-capture",
  hooks: [hook(GenerationTask, {
    beforeRequest: (async (r: any, runtime: any) => {
      const id = String(runtime.conversationId);
      seen.set(id, [...(seen.get(id) ?? []), r.messages.filter((m: any) => m?.role === "system")]);
      return undefined;
    }) as any,
  })],
});
/** The system messages of a session's last request: [content, [key, text][]] each (the sections in their order). */
const lastSystem = (c: any) => (seen.get(String(c.id))?.at(-1) ?? []).map((m: any) => [m.content, Object.entries(m.sections ?? {})]);
/** The codemode section (codemode.ts, its own extension) is not piayn's assembly: its key and place are, its text is checked by its start
 * (code mode only: pi-durable's list of the tools). With code mode on it is piayn's one line (Stage 4.1i, D197), checked whole:
 * it names the session's offered tools scripts can call (Stage 4.7b, D219), read from the session (not a fixed list). */
async function codemodeOn(c: any) {
  const a = await c.agent(ctx);
  const callable = new Set(a.callable.map((t: any) => t.name));
  const names = a.tools.map((t: any) => t.name).filter((n: string) => n !== "codemode" && callable.has(n));
  expect(names).toContain("read");
  return `<codemode>\n${codemodeOnSection(names)}\n</codemode>`;
}
const stripCodemode = (msgs: any[]) => msgs.map(([content, s]: any) => [content, s.map(([k, v]: [string, any]) => [k, k === "codemode" && v?.startsWith?.(`<codemode>\n${ONLY_HEAD}\n\n`) ? "<codemode …>" : v])]);

async function turn(agent: Opened, c: any, text = "hello") {
  await A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
  await c.waitForIdle(ctx);
}
async function schedule(agent: Opened, c: any) {
  const s = await A.addSchedule(agent, c, { next: Date.now() + 86_400_000, zone: "UTC", text: "later" });
  expect(await A.cancelSchedule(agent, c, s.id)).toBe(true); // the guide stays: the session has had a schedule
}

let plain: Opened, full: Opened;
let plainWs: string, fullWs: string;
let mode: "on" | "only" = "on";
/** The plain agent's "pip" switch (every other switch at its default, as with no extensions given, but todo: off). */
let pipOn = true;
beforeAll(async () => {
  // a plain agent: code mode off, no net note, no skills, a workspace without context files
  plainWs = join(tmp, "plain");
  mkdirSync(plainWs, { recursive: true });
  plain = await A.openAgent({ stub: true, dbPath: join(tmp, "plain.sqlite"), workspace: plainWs, shellPath: "/bin/sh", modelId: "x", log: () => {}, codeMode: "off", extraExtensions: [capture as any],
    extensions: { isEnabled: (id, sid) => id === PIP_EXTENSION ? pipOn : id === TODO_EXTENSION ? false : extensionDefaults.isEnabled(id, sid) } });
  plain.harness.resume();
  // the full agent: AGENTS.md, a project skill, a net note, code mode on (or "only", switched per session)
  fullWs = join(tmp, "full");
  mkdirSync(join(fullWs, ".pi/skills/demo"), { recursive: true });
  writeFileSync(join(fullWs, "AGENTS.md"), "Use tabs.\n");
  writeFileSync(join(fullWs, ".pi/skills/demo/SKILL.md"), "---\nname: demo\ndescription: A demo skill\n---\nDo it.\n");
  mkdirSync(join(tmp, "home"), { recursive: true });
  full = await A.openAgent({ stub: true, dbPath: join(tmp, "full.sqlite"), workspace: fullWs, shellPath: "/bin/sh", modelId: "x", log: () => {}, codeMode: () => mode, commands: createCommandSources(join(tmp, "home")), extraExtensions: [capture as any] });
  full.harness.resume();
});
afterAll(async () => {
  for (const a of [plain, full]) {
    await a?.harness.close(ctx).catch(() => {});
    await a?.codemode.close().catch(() => {});
  }
});

describe("the system prompt's sections are byte-identical to the pre-registry assembly", () => {
  test("plain: preamble and cwd only", async () => {
    const c: any = await A.createSession(plain, plainWs);
    await turn(plain, c);
    expect(lastSystem(c)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["cwd", cwd(plainWs)]]]]);
  });

  test("each meta-driven section alone, in its place (plan mode, goal, a schedule, instructions)", async () => {
    const plan: any = await A.createSession(plain, plainWs);
    await A.setPlanMode(plan, true, plain);
    const goal: any = await A.createSession(plain, plainWs);
    await A.setGoal(goal, "test -f done.txt", plain);
    const sched: any = await A.createSession(plain, plainWs);
    await schedule(plain, sched);
    const instr: any = await A.createSession(plain, plainWs);
    await A.setSessionInstructions(instr, "Answer in one line.");
    await Promise.all([plan, goal, sched, instr].map((c) => turn(plain, c)));
    expect(lastSystem(plan)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["plan_mode", PLAN], ["cwd", cwd(plainWs)]]]]);
    expect(lastSystem(goal)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["goal", GOAL], ["cwd", cwd(plainWs)]]]]);
    expect(lastSystem(sched)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["schedules", SCHEDULES], ["cwd", cwd(plainWs)]]]]);
    expect(lastSystem(instr)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["cwd", cwd(plainWs)], ["instructions", INSTRUCTIONS]]]]);
  });

  test("patches after the first turn: only what changed, a new section appended (also one that goes between others); removal is null", async () => {
    const c: any = await A.createSession(plain, plainWs);
    await turn(plain, c);
    await A.setPlanMode(c, true, plain);
    await turn(plain, c, "second");
    await A.setSessionInstructions(c, "Answer in one line.");
    await turn(plain, c, "third");
    await A.setPlanMode(c, false, plain);
    await turn(plain, c, "fourth");
    const base: any = ["preamble", PLAIN_PREAMBLE], here = ["cwd", cwd(plainWs)];
    expect(lastSystem(c)).toEqual([
      ["", [base, here]],
      // (Stage 11.0e, D555: pi-durable 1.9.0, ERNDL-1609) plan_mode goes between preamble and cwd, and the patch carries
      // it alone (appended where the model sees it); before, every section was removed (null) and all re-added in order
      ["", [["plan_mode", PLAN]]],
      ["", [["instructions", INSTRUCTIONS]]],
      ["", [["plan_mode", null]]],
    ]);
  });

  test("context files, skills and code mode on; then code mode only", async () => {
    mode = "on";
    const on: any = await A.createSession(full, fullWs);
    await turn(full, on);
    mode = "only";
    const only: any = await A.createSession(full, fullWs);
    await turn(full, only);
    mode = "on";
    const rest = (preamble: string, codemode: string) => [["", [["preamble", preamble], ["project_context", projectContext(fullWs)], ["todo", TODO], ["skills", skills(fullWs)], ["cwd", cwd(fullWs)], ["codemode", codemode]]]];
    expect(stripCodemode(lastSystem(on))).toEqual(rest(`${PRE}\n${CODEMODE_HINT}`, await codemodeOn(on)));
    // (Stage 4.7o, D227: the preamble's hint is the same in "only"; the codemode section's first line says the rest)
    expect(stripCodemode(lastSystem(only))).toEqual(rest(`${PRE}\n${CODEMODE_HINT}`, "<codemode …>"));
    // (Stage 5.3i, D281) the hint no longer names the tools scripts call: the codemode section does, in both
    const codemodeOf = (c: any) => String(lastSystem(c)[0][1].find(([k]: any) => k === "codemode")[1]);
    // (Stage 11.0e, D555: inlineBudget 0) only names them, as pi-durable 1.9.0 does: "Tools scripts can call: read, ..."
    expect(codemodeOf(only)).toContain("\n\nTools scripts can call: read, write, edit, bash");
    for (const n of ["read", "write", "edit", "bash"]) expect([n, codemodeOf(on).includes(`tools.${n}`)]).toEqual([n, true]);
  });

  test("everything at once: every section in its order, codemode after cwd, instructions last", async () => {
    mode = "on";
    const c: any = await A.createSession(full, fullWs);
    await A.setPlanMode(c, true, full);
    await A.setGoal(c, "test -f done.txt", full);
    await schedule(full, c);
    await A.setSessionInstructions(c, "Answer in one line.");
    await turn(full, c);
    expect(stripCodemode(lastSystem(c))).toEqual([["", [
      ["preamble", `${PRE}\n${CODEMODE_HINT}`],
      ["project_context", projectContext(fullWs)],
      ["plan_mode", PLAN_TODO],
      ["todo", TODO],
      ["goal", GOAL],
      ["schedules", SCHEDULES],
      ["skills", skills(fullWs)],
      ["cwd", cwd(fullWs)],
      ["codemode", await codemodeOn(c)],
      ["instructions", INSTRUCTIONS],
    ]]]);
  });
});

// Stage 3.7v (user decision of 2026-10-23): a session PiP has sent a message learns what "[via PiP] " means. The flag
// (meta.pipRelayed) is set by sendMessage's meta commit for PiP's own send (entry via "pip", as agent.ts sendPip makes
// it) and for a schedule PiP set up firing (its text starts with the prefix); never by a typed "[via PiP] ..." message.
describe("pip_relay: the section in a session PiP has sent a message", () => {
  const PIP_ENTRY = { kind: "piayn.user", data: { userText: 1, attachments: [], via: "pip" } };
  const send = async (c: any, text: string, o: { input?: any; scheduled?: { id: string } } = {}) => {
    await A.sendMessage(c, text, { whenBusy: "steer", choose: plain.chooseNext, scheduled: o.scheduled, entry: o.input });
    await c.waitForIdle(ctx);
  };
  const base: any = () => ["preamble", PLAIN_PREAMBLE], here = () => ["cwd", cwd(plainWs)];

  test("PiP's message: in that very request and after it; a schedule PiP set up; a typed prefix and other sessions: none", async () => {
    const [relayed, sched, typed, other]: any[] = await Promise.all([1, 2, 3, 4].map(() => A.createSession(plain, plainWs)));
    await Promise.all([
      (async () => { await send(relayed, "[via PiP] check the build", { input: PIP_ENTRY }); await turn(plain, relayed, "and then"); })(),
      send(sched, "[via PiP] run the tests", { scheduled: { id: "1" } }),
      send(typed, "[via PiP] not really"),
      turn(plain, other),
    ]);
    const withNote = [["", [base(), ["pip_relay", PIP_RELAY], here()]]];
    // the first request (the flag is written before the message is queued): pip_relay between preamble and cwd
    const first = seen.get(String(relayed.id))![0].map((m: any) => [m.content, Object.entries(m.sections ?? {})]);
    expect(first).toEqual(withNote);
    expect(lastSystem(relayed)).toEqual(withNote); // the person's next message keeps it
    expect(lastSystem(sched)).toEqual(withNote);
    for (const c of [typed, other]) expect(lastSystem(c)).toEqual([["", [base(), here()]]]);
    const meta = async (c: any) => (await plain.harness.snapshot(A.SessionMeta, c.id, ctx)).pipRelayed;
    expect(await Promise.all([relayed, sched, typed, other].map(meta))).toEqual([true, true, undefined, undefined]);
    // a fork that keeps the history keeps the flag (its transcript holds PiP's message)
    const fork: any = await A.forkSession(plain, relayed, (await viewState(relayed, ctx)).value.entries.at(-1).id, { id: "", path: plainWs });
    expect(await meta(fork)).toBe(true);
  });

  test("a subagent or team member (meta.parent): PiP's message sets no flag; a flag already there renders nothing", async () => {
    // its parent's messages arrive as the parent model's raw text and could start with "[via PiP] " (review of 3.7v)
    const [child, flagged, lead]: any[] = await Promise.all([1, 2, 3].map(() => A.createSession(plain, plainWs)));
    await Promise.all([child, flagged].map((c: any, i) => c.commit(async (tx: any) => {
      const m = await tx.doc(A.SessionMeta, c.id);
      m.parent = { sessionId: String(lead.id), kind: i ? "team" : "subagent", name: "x" };
      if (i) m.pipRelayed = true;
    }, ctx)));
    await Promise.all([send(child, "[via PiP] check the build", { input: PIP_ENTRY }), send(child, "[via PiP] from the parent"), turn(plain, flagged)]);
    for (const c of [child, flagged]) expect(lastSystem(c)).toEqual([["", [base(), here()]]]);
    expect((await plain.harness.snapshot(A.SessionMeta, child.id, ctx)).pipRelayed).toBe(undefined);
  });

  test("the \"pip\" switch off: the section goes (a patch) while the flag stays; on again: it comes back", async () => {
    const c: any = await A.createSession(plain, plainWs);
    await send(c, "[via PiP] hello", { input: PIP_ENTRY });
    try {
      pipOn = false;
      await turn(plain, c, "second");
    } finally { pipOn = true; }
    await turn(plain, c, "third");
    // the system messages are cumulative: the first, the switch's patch removing it, then (Stage 11.0e, D555: pi-durable
    // 1.9.0, ERNDL-1609) it alone again; before, every section was removed and all re-added in order
    const withNote = ["", [base(), ["pip_relay", PIP_RELAY], here()]];
    expect(lastSystem(c)).toEqual([withNote, ["", [["pip_relay", null]]], ["", [["pip_relay", PIP_RELAY]]]]);
    expect((await plain.harness.snapshot(A.SessionMeta, c.id, ctx)).pipRelayed).toBe(true);
  });
});

// Stage 10.9h (D543; D450): the team_lead section's bytes, with the teams switch on (team-lead on by default), in a
// session the user talks to; the teams switch off (its default, as every agent above): no team_lead, the bytes stay.
describe("team_lead: the lead's section (teams on)", () => {
  const LEAD = `<team_lead>\nYou lead: the user talks to you, and members do the long work.
- Answer first (after 1 or 2 quick reads if you are not sure of live facts): say in 1 or 2 lines what you will do, then call the team tool's start in the same turn, before you end it. Name each member, its task, its checks, and a rough time; for a UI or a feature, also the criteria that decide it is done.
- Stay free: hand real work (more than a few quick tool calls) to a member, briefed with the checks to run, then end your turn; the user can follow and steer it. Parts that share no decisions (separate files, no common design choice) go to members side by side; a step the next one waits on that takes a few calls, do yourself. One deliverable per member: split a long job into members one after another.
- Read each answer before you report. Do not run a member's checks again, and add no review, audit, or test run the user did not ask for. When you named criteria, a member's report is a claim: before you call the work done, have a read-only verifier subagent judge each criterion pass or fail with its check commands (checks); say what it costs.\n</team_lead>`;
  let teamsOn = true, lead: Opened, ws: string;
  beforeAll(async () => {
    ws = join(tmp, "lead");
    mkdirSync(ws, { recursive: true });
    lead = await A.openAgent({ stub: true, dbPath: join(tmp, "lead.sqlite"), workspace: ws, shellPath: "/bin/sh", modelId: "x", log: () => {}, codeMode: "off", extraExtensions: [capture as any], teams: true, legacyProject: () => "p1",
      extensions: { isEnabled: (id, sid) => id === "teams" ? teamsOn : id === TODO_EXTENSION ? false : extensionDefaults.isEnabled(id, sid) } });
    lead.harness.resume();
  });
  afterAll(async () => { await lead?.harness.close(ctx).catch(() => {}); await lead?.codemode.close().catch(() => {}); });

  test("teams on: team_lead between preamble and cwd; teams off: preamble and cwd only, as a plain session's", async () => {
    const on: any = await A.createSession(lead, ws);
    await turn(lead, on);
    expect(lastSystem(on)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["team_lead", LEAD], ["cwd", cwd(ws)]]]]);
    teamsOn = false;
    try {
      const off: any = await A.createSession(lead, ws);
      await turn(lead, off);
      expect(lastSystem(off)).toEqual([["", [["preamble", PLAIN_PREAMBLE], ["cwd", cwd(ws)]]]]);
    } finally { teamsOn = true; }
  });
});

describe("the section table (src/features/sections.ts)", () => {
  test("sections in ascending order whatever the registration order; tag only on an untagged one; frozen once built", async () => {
    const t = sectionTable();
    t.register("cwd", { order: 100, render: () => "c" });
    t.register("preamble", { order: 0, tag: false, render: () => "p" });
    t.register("goal", { order: 30, render: async () => undefined });
    expect(t.list().map((s) => [s.key, s.order])).toEqual([["preamble", 0], ["goal", 30], ["cwd", 100]]);
    const built = t.sections();
    // pi-durable's section(): {key, render} for a tagged one, {key, render, tag: false} for an untagged one
    expect(built.map((s: any) => Object.keys(s))).toEqual([["key", "render", "tag"], ["key", "render"], ["key", "render"]]);
    expect([built[0].tag, await built[1].render({} as any, {} as any), built[2].render({} as any, {} as any)]).toEqual([false, undefined, "c"]);
    expect(() => t.register("late", { order: 50, render: () => "x" })).toThrow(/registered after the extension's sections were built/);
  });

  test("a key or an order taken twice throws", () => {
    const t = sectionTable();
    t.register("plan_mode", { order: 20, render: () => "x" });
    expect(() => t.register("plan_mode", { order: 21, render: () => "y" })).toThrow(/plan_mode: key or order 21 registered twice/);
    expect(() => t.register("memory", { order: 20, render: () => "y" })).toThrow(/memory: key or order 20 registered twice/);
    expect(t.list().map((s) => s.key)).toEqual(["plan_mode"]);
  });

  test("src/agent.ts: the piayn extension takes the table's sections, no inline section list; each key registered once with the documented order", () => {
    // (Stage 11.7b, D585: the calls and properties as the parser reads them)
    const calls = callSites("src/agent.ts");
    expect(calls.filter((c) => c.callee === "section")).toEqual([]);
    expect(nodesIn("src/agent.ts", ts.isPropertyAssignment).filter((p) => p.name.getText() === "sections" && shape(p.initializer) === "prompt.sections()").length).toBe(1);
    const regs = calls.filter((c) => c.callee === "prompt.register").map((c) => [lit(c.args[0]), Number(shape(propOf(c.args[1], "order")))] as const).sort((a, b) => a[1] - b[1]);
    // each with a literal key and order
    expect(regs.filter(([k, o]) => k === undefined || !Number.isInteger(o))).toEqual([]);
    const documented = /Orders \(the old inline order[^\n]*\n \*   ([^\n]+)\./.exec(readFileSync(join(ROOT, "src/features/sections.ts"), "utf8"))![1];
    expect(regs.map(([k, o]) => `${k} ${o}`).join(", ")).toBe(documented);
  });
});
