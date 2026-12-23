// Agent definitions (Stage 3.9l, D174; src/agent-defs.ts, src/features/agent-defs.ts, src/subagents.ts, src/teams.ts):
// the file format, a call's values over a definition's (locks), the prompt section; over HTTP with the stub model:
// /api/agents (global in $PIAYN_HOME/agents, a project's in .piayn/agents with its .gitignore, shadowing, a rename, a
// broken file), the composer's @ list, the agent_defs section, subagent spawn / team start {agent} (the child's
// instructions, toolset, the card), a lock's refusal, and a person's "@<agent>" (asks the model, Stage 12.7a, D658). Run:
//   bun test tests/agent-defs.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyDef, checkDef, defsSection, formatDef, parseDef, VERIFIER_TEMPLATE, type FoundDef } from "../src/agent-defs.ts";
import { VERIFIER_DEF } from "../src/shared/verifier.ts";
import { freeName } from "../src/subagents.ts";
import { callableDefs } from "../src/features/agent-defs.ts";
import { agentAsk } from "../src/features/messages.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, J, newSession, pollState, sseEvents, stateOf, tool, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-agent-defs-");
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const home = join(tmp, "home");

const DEF = (over: Partial<FoundDef> = {}): FoundDef => ({ name: "reviewer", description: "reviews", use: ["subagent", "team"], lock: [], instructions: "Review it.", scope: "project", ...over });

describe("the pure parts", () => {
  // Stage 6.2l (D345): the broken file's line was cut raw at 60 inside the message (and the message raw at 200), then
  // masked by the route: a known value across the cut showed its first characters in Settings > Agents
  test("(Stage 6.2l) a broken file's error: a known value on its line is masked whole before the cut", async () => {
    maskingOn();
    const { globalPlace } = await import("../src/agent-defs.ts");
    const { registerSecret } = await import("../src/mask.ts");
    const K = "Q62l.agentdef.Rp3Ws8Yz"; // synthetic, at most 42 characters (tests/shell.test.ts "5.9r" in a serial run)
    registerSecret(K, "agent def test value");
    const dir = join(tmp, "defs-62l");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "leaky.md"), `---\n${"x".repeat(50)} ${K}\n---\nbody`);
    const r = await globalPlace(dir).read();
    expect(r.broken.map((b) => b.file)).toEqual(["leaky.md"]);
    expect([r.broken[0]!.error.includes(K.slice(0, 6)), r.broken[0]!.error.startsWith('front matter line without "key:": xxx')]).toEqual([false, true]);
  });

  test("a file: parsed, written back the same; what is refused", () => {
    const d = checkDef({ name: "reviewer", description: "Reviews: diffs, \"risks\"", model: "anthropic/claude-x", thinking: "medium", toolset: "read-only", use: ["team", "subagent"], lock: ["toolset"], instructions: "\n\nLine one.\n\nLine two.  \n" });
    expect(d).toEqual({ name: "reviewer", description: "Reviews: diffs, \"risks\"", model: "anthropic/claude-x", thinking: "medium", toolset: "read-only", use: ["subagent", "team"], lock: ["toolset"], instructions: "Line one.\n\nLine two." });
    const text = formatDef(d);
    expect(text).toBe('---\nname: reviewer\ndescription: "Reviews: diffs, \\"risks\\""\nmodel: anthropic/claude-x\nthinking: medium\ntoolset: read-only\nuse: [subagent, team]\nlock: [toolset]\n---\nLine one.\n\nLine two.\n');
    expect(parseDef(text, "reviewer")).toEqual(d);
    // (Stage 12.6e, D654) the verifier template: a whole definition, read-only and locked so, as the web's draft holds it
    expect(parseDef(VERIFIER_TEMPLATE, "verifier")).toEqual({ ...VERIFIER_DEF, use: ["subagent", "team"], lock: ["toolset"] });
    expect(VERIFIER_TEMPLATE).toStartWith('---\nname: verifier\ndescription: "Checks finished work against criteria agreed before it started: pass or fail for each, fixes nothing."\ntoolset: read-only\nuse: [subagent, team]\nlock: [toolset]\n---\nYou check work someone else did.');
    for (const s of ["do not talk yourself out of it", "nothing outside the task changed (git diff --stat)", "Change nothing and write no fix", 'Answer first: "PASS" or "FAIL n of m"']) expect([s, VERIFIER_TEMPLATE.includes(s)]).toEqual([s, true]);
    // bare values, CRLF, an unknown key, defaults (both uses, no lock, all tools)
    expect(parseDef("---\r\nname: x1\r\ndescription: plain words\r\ncolor: red\r\n---\r\nbody", "x1")).toEqual({ name: "x1", description: "plain words", use: ["subagent", "team"], lock: [], instructions: "body" });
    const field = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return `${e.code}:${e.params?.field}`; } };
    expect([
      field(() => checkDef({ name: "Bad", description: "d" })), field(() => checkDef({ name: "a", description: "" })),
      field(() => checkDef({ name: "a", description: "x\ny" })), field(() => checkDef({ name: "a", description: "d", model: "noslash" })),
      field(() => checkDef({ name: "a", description: "d", thinking: "huge" })), field(() => checkDef({ name: "a", description: "d", toolset: "some" })),
      field(() => checkDef({ name: "a", description: "d", use: [] })), field(() => checkDef({ name: "a", description: "d", lock: ["name"] })),
      field(() => checkDef({ name: "a", description: "d", instructions: "x".repeat(32_001) })),
      field(() => parseDef("no front matter", "a")), field(() => parseDef("---\nname: b\ndescription: d\n---\n", "a")),
    ]).toEqual(["bad_agent_def:name", "bad_agent_def:description", "bad_agent_def:description", "bad_agent_def:model", "bad_agent_def:thinking", "bad_agent_def:toolset", "bad_agent_def:use", "bad_agent_def:lock", "bad_agent_def:instructions", "bad_agent_def:file", "bad_agent_def:name"]);
  });

  test("a call's values over a definition's: replaced, added, locked, who may start it", () => {
    const d = DEF({ model: "p/m", thinking: "low", toolset: "read-only", lock: ["toolset"] });
    expect(applyDef(d, "subagent", {})).toEqual({ model: "p/m", thinking: "low", toolset: "read-only", instructions: "Review it.", over: [] });
    expect(applyDef(d, "subagent", { model: "p/n", thinking: "low", toolset: "read-only", extraInstructions: "Look at security." }))
      .toEqual({ model: "p/n", thinking: "low", toolset: "read-only", instructions: "Review it.\n\nLook at security.", over: ["model", "extraInstructions"] });
    expect(applyDef(d, "subagent", { toolset: "all" })).toEqual({ refuse: "The agent definition reviewer locks toolset (read-only): leave toolset out." });
    expect(applyDef(DEF({ lock: ["instructions", "model"] }), "team", { instructions: "Other." })).toEqual({ refuse: "The agent definition reviewer locks its instructions: leave instructions out (extraInstructions adds to them)." });
    expect(applyDef(DEF({ lock: ["model"] }), "team", { model: "a/b" })).toEqual({ refuse: "The agent definition reviewer locks model (the caller's): leave model out." });
    expect(applyDef(DEF({ lock: ["instructions"] }), "team", { extraInstructions: "More." })).toMatchObject({ instructions: "Review it.\n\nMore.", over: ["extraInstructions"] });
    expect(applyDef(DEF(), "subagent", { instructions: "Other.", toolset: "read-only" })).toEqual({ toolset: "read-only", instructions: "Other.", over: ["toolset", "instructions"] });
    expect(applyDef(DEF({ use: ["team"] }), "subagent", {})).toEqual({ refuse: "The agent definition reviewer is not for subagents: it says use team." });
    expect([freeName("rev", () => false), freeName("rev", (n) => n === "rev"), freeName("rev", (n) => n === "rev" || n === "rev-2")]).toEqual(["rev", "rev-2", "rev-3"]);
  });

  test("the section names what may be started, with its notes", () => {
    const defs = [DEF({ toolset: "read-only", lock: ["toolset"] }), DEF({ name: "tester", description: "runs tests", use: ["subagent"], scope: "global" }), DEF({ name: "lead-ish", description: "long work", use: ["team"] })];
    expect(defsSection([], { subagents: true, teams: true })).toBeUndefined();
    expect(defsSection(defs, { subagents: false, teams: false })).toBeUndefined();
    const both = defsSection(defs, { subagents: true, teams: true })!;
    expect(both).toStartWith("Agent definitions the user made (start one with subagent spawn or team start and agent: its name, which also names the new one unless you pass name;");
    expect(both).toEndWith("\n- reviewer (read-only; locks toolset): reviews\n- tester (subagent only): runs tests\n- lead-ish (team member only): long work");
    expect(defsSection(defs, { subagents: true, teams: false })!).toEndWith("\n- reviewer (read-only; locks toolset): reviews\n- tester: runs tests");
  });
});

describe("over HTTP (stub server)", () => {
  let srv: Srv, c: Client;
  const root = () => join(home, "workspace");
  beforeAll(async () => {
    srv = await startServer({ home, seedProject: true, env: { HOME: fakeHome, PIAYN_SUBAGENT_GATHER_MS: "60" } });
    c = client(srv.base);
  }, 40_000);
  afterAll(async () => { await srv?.stop(); });
  const put = (scope: string, def: unknown, was?: string) => c.call(`/api/agents?scope=${scope}`, { method: "PUT", headers: { origin: srv.base, ...J }, body: JSON.stringify({ def, ...(was ? { was } : {}) }) });
  const del = (scope: string, name: string) => c.call(`/api/agents?scope=${scope}&name=${name}`, { method: "DELETE", headers: { origin: srv.base, ...J } });
  const state = (id: string) => stateOf(c, id);
  const until = <T>(id: string, pick: (st: any) => T, ms = 15_000) => pollState(c, id, pick, { ms });
  const reply = async (id: string, text: string) => {
    const before = (await state(id)).items.filter((x: any) => x.type === "assistant").length;
    expect((await c.post(`/api/sessions/${id}/messages`, { text })).status).toBe(202);
    return until(id, (st) => { const a = st.items.filter((x: any) => x.type === "assistant"); return !st.busy && a.length > before && String(a.at(-1).text); });
  };

  test("the routes: global and a project's folder, its .gitignore, shadowing, a rename, a broken file, delete; the @ list", async () => {
    expect((await c.get("/api/agents?scope=global")).j).toMatchObject({ scope: "global", where: join(home, "agents"), defs: [], broken: [] }); // (HOME is elsewhere: no "~")
    expect((await c.get("/api/agents?scope=nope")).j.code).toBe("bad_agent_scope");
    expect((await c.get("/api/agents?scope=p0000000000000000")).status).toBeOneOf([400, 404]);
    // global: written 600 in a 700 folder; every open stream is told `event: agents` with the scope as JSON (Stage 11.8z:
    // it was the object itself, written as "[object Object]")
    const told = await sseEvents(`${srv.base}/api/sessions/events`);
    try {
      expect((await put("global", { name: "helper", description: "a helper", thinking: "off", instructions: "Help." })).j).toMatchObject({ ok: true, def: { name: "helper", use: ["subagent", "team"] } });
      expect(await told.until("event: agents", (evs) => evs.find((e) => e.event === "agents")?.data)).toBe(JSON.stringify({ scope: "global" }));
    } finally { told.close(); }
    expect((await put("global", { name: "reviewer", description: "global reviewer", instructions: "Global review." })).status).toBe(200);
    const gfile = join(home, "agents", "helper.md");
    expect([statSync(gfile).mode & 0o777, statSync(join(home, "agents")).mode & 0o777]).toEqual([0o600, 0o700]);
    expect(readFileSync(gfile, "utf8")).toBe('---\nname: helper\ndescription: "a helper"\nthinking: off\nuse: [subagent, team]\n---\nHelp.\n');
    // the project's: .piayn/agents with a .gitignore of "*", shadowing the global reviewer
    expect((await put(TEST_PROJECT, { name: "reviewer", description: "project reviewer", toolset: "read-only", lock: ["toolset"], instructions: "Review the diff. Say PROJECT-REVIEWER." })).status).toBe(200);
    expect(readFileSync(join(root(), ".piayn", "agents", ".gitignore"), "utf8")).toBe("*\n");
    expect(existsSync(join(root(), ".piayn", "agents", "reviewer.md"))).toBe(true);
    const pv = (await c.get(`/api/agents?scope=${TEST_PROJECT}`)).j;
    expect([pv.defs.map((d: any) => d.name), pv.inherited.map((d: any) => [d.name, d.shadowed]), pv.where]).toEqual([["reviewer"], [["helper", false], ["reviewer", true]], `${root()}/.piayn/agents`]);
    // a name taken, a bad one, a rename
    expect((await put(TEST_PROJECT, { name: "reviewer", description: "again" })).j).toMatchObject({ code: "agent_def_exists", params: { name: "reviewer" } });
    expect((await put(TEST_PROJECT, { name: "Bad", description: "x" })).j).toMatchObject({ code: "bad_agent_def", params: { field: "name" } });
    expect((await put(TEST_PROJECT, { name: "temp", description: "t" })).status).toBe(200);
    expect((await put(TEST_PROJECT, { name: "temp2", description: "t" }, "temp")).status).toBe(200);
    expect((await c.get(`/api/agents?scope=${TEST_PROJECT}`)).j.defs.map((d: any) => d.name)).toEqual(["reviewer", "temp2"]);
    expect((await del(TEST_PROJECT, "temp2")).j).toEqual({ ok: true, removed: true });
    expect((await del(TEST_PROJECT, "temp2")).j).toEqual({ ok: true, removed: false });
    // a broken file is listed, never used
    writeFileSync(join(home, "agents", "broken.md"), "no front matter");
    expect((await c.get("/api/agents?scope=global")).j.broken).toEqual([{ file: "broken.md", error: "no front matter (--- lines at the top)" }]);
    // the @ list of a session: the effective ones for subagents
    const s = await newSession(c);
    expect((await c.get(`/api/sessions/${s}/agents`)).j.agents).toEqual([{ name: "reviewer", description: "project reviewer", scope: "project" }, { name: "helper", description: "a helper", scope: "global" }]);
    await waitLog(srv, `agent definition reviewer saved (project ${TEST_PROJECT})`);
    expect(srv.log()).not.toContain("PROJECT-REVIEWER"); // (texts are never logged)
  }, 30_000);

  test("the section, subagent spawn {agent}: instructions, toolset, card; a lock refused; replaced values; team start {agent}", async () => {
    const s = await newSession(c);
    const sec = await reply(s, "STUB_SECTION:agent_defs");
    expect(sec).toContain("- reviewer (read-only; locks toolset): project reviewer");
    expect(sec).toContain("- helper: a helper");
    // (Stage 5.3i, D281) how to use one is here, not in the tool's parameters
    expect(sec).toContain("start one with subagent spawn and agent: its name, which also names the new one unless you pass name;");
    // spawn by definition: name defaults to it; read-only; the definition's instructions after piayn's line
    const t1 = await tool(c, s, "subagent", { action: "spawn", agent: "reviewer", message: "STUB_CWD" });
    expect(t1.output).toMatch(/^Started reviewer \(session \d+\) on piayn-stub\/stub, read-only, from the agent definition reviewer\. /);
    const st = await until(s, (x) => (x.subagents ?? []).find((a: any) => a.name === "reviewer") && x);
    const child = st.subagents.find((a: any) => a.name === "reviewer");
    expect(child.toolset).toBe("read-only");
    expect(st.items.find((x: any) => x.type === "subagent")).toMatchObject({ name: "reviewer", agent: { name: "reviewer", scope: "project" } });
    const ins = (await c.get(`/api/sessions/${child.id}/instructions`)).j.text;
    expect(ins).toStartWith('You are the subagent "reviewer"');
    expect(ins).toEndWith("\n\nReview the diff. Say PROJECT-REVIEWER.");
    // a second spawn of the same definition: reviewer-2; the lock refuses another toolset (nothing made)
    const t2 = await tool(c, s, "subagent", { action: "spawn", agent: "reviewer", message: "x", toolset: "all" });
    expect([t2.isError ?? t2.status, t2.output]).toEqual(["error", "The agent definition reviewer locks toolset (read-only): leave toolset out."]);
    const t3 = await tool(c, s, "subagent", { action: "spawn", agent: "helper", message: "hi", instructions: "Replaced.", extraInstructions: "And more." });
    expect(t3.output).toContain("from the agent definition helper (replaced: instructions, extraInstructions)");
    const h = (await state(s)).subagents.find((a: any) => a.name === "helper");
    expect((await c.get(`/api/sessions/${h.id}/instructions`)).j.text).toEndWith("\n\nReplaced.\n\nAnd more.");
    const t4 = await tool(c, s, "subagent", { action: "spawn", agent: "nobody", message: "x" });
    expect(t4.output).toBe("No agent definition named nobody: the user's for subagents are reviewer, helper.");
    const t5 = await tool(c, s, "subagent", { action: "spawn", name: "plain", message: "x", instructions: "y" });
    expect(t5.output).toBe("instructions and extraInstructions go with agent (the name of an agent definition).");
    // team start by definition: read-only member, its card names the definition
    expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
    const t6 = await tool(c, s, "team", { action: "start", agent: "reviewer", message: "hello" });
    expect(t6.output).toMatch(/^Started reviewer \(session \d+\) on piayn-stub\/stub, read-only, from the agent definition reviewer\. /);
    const m = await until(s, (x) => x.items.find((i: any) => i.type === "team-member"));
    expect(m.agent).toEqual({ name: "reviewer", scope: "project" });
    // a linked session gets no section
    expect(await reply(child.id, "STUB_SECTION:agent_defs")).toBe("agent_defs=(none)");
  }, 60_000);

  // (Stage 12.7a, D658; was 3.9l D174's "@<agent> <work>" started at once) every @<definition> anywhere in the text asks
  // this session's model to call it: the message goes as any other, the model's input gets one line naming them
  test("a person's @<agent>: a message to this session's model, with a line asking it to call those definitions; no subagent started", async () => {
    expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
    const s = await newSession(c);
    const ASK = (names: string) => `The person asks you to call these agent definitions for this message: ${names} (subagent spawn or team start with agent: <name>).`;
    // at the start, as "@name work" was: no longer started at once
    const r = await c.post(`/api/sessions/${s}/messages`, { text: "@reviewer look", requestId: "at-1" });
    expect([r.status, r.j.agentCall, typeof r.j.id]).toEqual([202, undefined, "string"]);
    const st = await until(s, (x) => !x.busy && x.items.some((i: any) => i.type === "assistant") && x);
    expect(st.items.find((i: any) => i.type === "assistant").text).toBe(`stub reply: @reviewer look${ASK("reviewer")}`);
    expect([st.items.find((i: any) => i.type === "user").text, st.subagents ?? [], st.items.some((i: any) => i.type === "agent-call" || i.type === "subagent")]).toEqual(["@reviewer look", [], false]);
    // in the middle, two of them (one twice), with an attachment: once each, in the order written; the transcript keeps the text
    expect((await c.post(`/api/sessions/${s}/uploads`, { name: "a.txt", data: btoa("x") })).status).toBe(201);
    const before = (await state(s)).items.filter((x: any) => x.type === "assistant").length;
    const m = await c.post(`/api/sessions/${s}/messages`, { text: "see @a.txt then @helper and @reviewer, @helper again", attachments: [{ name: "a.txt" }] });
    expect(m.status).toBe(202);
    const st2 = await until(s, (x) => { const a = x.items.filter((i: any) => i.type === "assistant"); return !x.busy && a.length > before && x; });
    const said = String(st2.items.filter((i: any) => i.type === "assistant").at(-1).text);
    expect([said.startsWith("stub reply: see @a.txt then @helper and @reviewer, @helper again"), said.includes(ASK("helper, reviewer"))]).toEqual([true, true]);
    expect(st2.items.filter((i: any) => i.type === "user").at(-1)).toMatchObject({ text: "see @a.txt then @helper and @reviewer, @helper again", attachments: [{ name: "a.txt" }] });
    expect(st2.subagents ?? []).toEqual([]);
    // a name that is no definition, a definition's name glued to a word: a message as before, no line
    expect(await reply(s, "@nobody hello x@reviewer")).toBe("stub reply: @nobody hello x@reviewer");
    // (Stage 12.7c) only the calls this session can make with each definition: team start only for one whose use has
    // team, and only while this session can lead (the teams switch on, not plan mode)
    const SUB = (names: string) => `The person asks you to call these agent definitions for this message: ${names} (subagent spawn with agent: <name>).`;
    expect((await put(TEST_PROJECT, { name: "tester", description: "runs tests", use: ["subagent"], instructions: "Test." })).status).toBe(200);
    expect(await reply(s, "@tester then @reviewer")).toBe("stub reply: @tester then @reviewer" + "The person asks you to call these agent definitions for this message: tester, reviewer (subagent spawn with agent: <name>; team start too for reviewer).");
    expect(await reply(s, "@tester alone")).toBe(`stub reply: @tester alone${SUB("tester")}`);
    expect((await c.post(`/api/sessions/${s}/plan`, { on: true })).status).toBe(200);
    expect(await reply(s, "@reviewer plan it")).toBe(`stub reply: @reviewer plan it${SUB("reviewer")}`);
    expect((await c.post(`/api/sessions/${s}/plan`, { on: false })).status).toBe(200);
    expect((await c.post("/api/extensions", { id: "teams", on: false })).status).toBe(200);
    const off = String(await reply(s, "@reviewer and @helper"));
    expect([off, off.includes("team start")]).toEqual([`stub reply: @reviewer and @helper${SUB("reviewer, helper")}`, false]);
    // (Stage 12.7d) a definition is callable when either call is possible: subagent spawn (the subagents switch on, its
    // use has subagent) or team start (this session can lead, its use has team); the line names only those
    const TEAM = (names: string) => `The person asks you to call these agent definitions for this message: ${names} (team start with agent: <name>).`;
    const listed = async (id: string) => ((await c.get(`/api/sessions/${id}/agents`)).j.agents as any[]).map((a) => a.name).sort();
    expect((await put(TEST_PROJECT, { name: "lead-ish", description: "long work", use: ["team"], instructions: "Lead." })).status).toBe(200);
    // a team-only definition while this session cannot lead (teams off): not listed, no line
    expect([await listed(s), await reply(s, "@lead-ish go")]).toEqual([["helper", "reviewer", "tester"], "stub reply: @lead-ish go"]);
    try {
      // it can lead: listed, the line says team start only; mixed with others, each group named
      expect((await c.post("/api/extensions", { id: "teams", on: true })).status).toBe(200);
      expect([await listed(s), await reply(s, "@lead-ish go")]).toEqual([["helper", "lead-ish", "reviewer", "tester"], `stub reply: @lead-ish go${TEAM("lead-ish")}`]);
      expect(await reply(s, "@tester @lead-ish @reviewer")).toBe("stub reply: @tester @lead-ish @reviewer" + "The person asks you to call these agent definitions for this message: tester, lead-ish, reviewer (subagent spawn or team start for reviewer; subagent spawn for tester; team start for lead-ish; each with agent: <name>).");
      // (Stage 12.7e) the team-lead switch off: it only hides the team_lead section, team start still works, so the
      // team-only definition stays listed and its line still says team start
      expect((await c.post("/api/extensions", { id: "team-lead", on: false })).status).toBe(200);
      expect([await listed(s), await reply(s, "@lead-ish again")]).toEqual([["helper", "lead-ish", "reviewer", "tester"], `stub reply: @lead-ish again${TEAM("lead-ish")}`]);
      expect((await c.post("/api/extensions", { id: "team-lead", on: null })).status).toBe(200);
      // subagents off, teams on: only definitions for team members, team start only; a subagent-only one is gone
      expect((await c.post("/api/extensions", { id: "subagents", on: false })).status).toBe(200);
      const so = String(await reply(s, "@reviewer @tester @lead-ish"));
      expect([await listed(s), so, so.includes("subagent spawn")]).toEqual([["helper", "lead-ish", "reviewer"], `stub reply: @reviewer @tester @lead-ish${TEAM("reviewer, lead-ish")}`, false]);
      // both off: nothing
      expect((await c.post("/api/extensions", { id: "teams", on: false })).status).toBe(200);
      expect([await listed(s), await reply(s, "@reviewer @lead-ish")]).toEqual([[], "stub reply: @reviewer @lead-ish"]);
    } finally {
      await c.post("/api/extensions", { id: "subagents", on: true });
      await c.post("/api/extensions", { id: "teams", on: false });
      await c.post("/api/extensions", { id: "team-lead", on: null }); // (back to the default: on)
    }
    // (Stage 12.7e) real children made over HTTP (subagent spawn, read-only and all tools): a parent, so [] whatever
    // their toolset; an @ in a message to one goes without the line (subagents on here: a top session would list them)
    for (const toolset of ["read-only", "all"]) {
      const t = await tool(c, s, "subagent", { action: "spawn", name: `at-${toolset}`, message: "hello", toolset });
      const kid = /\(session (\d+)/.exec(String(t.output))?.[1] ?? "";
      expect([t.status, kid !== ""]).toEqual(["done", true]);
      await until(kid, (x) => !x.busy && x.items.some((i: any) => i.type === "assistant") && x);
      expect([(await c.get(`/api/sessions/${kid}/agents`)).j.agents, await reply(kid, "@reviewer @helper look")]).toEqual([[], "stub reply: @reviewer @helper look"]);
    }
    // sessions that cannot lead, which HTTP cannot make at the top (read-only and workflow sessions are children, with a
    // parent: []; a new session needs a project): callableDefs over their meta, and the line it gives (canLead's own
    // check; real sessions get [] from their parent, so the children above are the real path)
    const meta = (over: Record<string, unknown>) => ({ createdAt: 1, projectId: "p1", ...over });
    const direct = async (m: any, on: string[]) => {
      const list = (await callableDefs({ agent: { harness: { snapshot: async () => m }, projectOf: (x: any) => x.projectId ?? "" } as any, defs: { effective: async () => [DEF(), DEF({ name: "tester", use: ["subagent"] }), DEF({ name: "lead-ish", use: ["team"] })] }, extensions: { isEnabled: (id: string) => on.includes(id) } as any }, { id: 7 }))!;
      return [list.map((d) => d.name), agentAsk("@reviewer @tester @lead-ish", list) ?? ""];
    };
    const both = ["subagents", "teams"];
    expect(await direct(meta({}), both)).toEqual([["reviewer", "tester", "lead-ish"], "The person asks you to call these agent definitions for this message: reviewer, tester, lead-ish (subagent spawn or team start for reviewer; subagent spawn for tester; team start for lead-ish; each with agent: <name>)."]);
    for (const m of [meta({ toolset: "read-only" }), meta({ projectId: undefined }), meta({ workflow: { run: "r", node: "n" } }), meta({ plan: { on: true } })]) {
      expect(await direct(m, both)).toEqual([["reviewer", "tester"], SUB("reviewer, tester")]);
      expect(await direct(m, ["teams"])).toEqual([[], ""]);
    }
    expect(await direct(meta({ workflow: { run: "r", node: "n" }, parent: { sessionId: "1", kind: "subagent", name: "n" } }), both)).toEqual([[], ""]);
  }, 60_000);
});
