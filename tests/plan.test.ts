// Plan mode (Stage 2.5f, src/plan.ts + agent.ts + server.ts POST /api/sessions/:id/plan): the read-only command check,
// the hook that blocks write / edit / other bash (also a codemode script's nested calls), the plan_mode prompt section,
// the meta flag, and over HTTP: on / off, /state and the SSE state, approve (plan off + the approval message), 409s.
// The stub model drives tools ("STUB_TOOL:", "STUB_BASH:", "STUB_CODE:", "STUB_PLAN"); no network. Run:
//   bun test tests/plan.test.ts
import { beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { blockedInPlanMode, blockedReadOnly, commandWords, notReadOnlyWhy, PLAN_APPROVED, PLAN_APPROVED_TOOL, PLANNING, PLANNING_TODO, planField, READ_ONLY, readOnlyCall, readOnlyCommand, registerOpenTool } from "../src/plan.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { gate } from "./helpers/gate.ts";
import { pollState, sseState, stateOf } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const ctx = A.context;
const tmp = tmpHome("piayn-plan-");

describe("plan.ts: what may run in plan mode", () => {
  // adapted from pi-pocket (MIT) test/plan.test.ts
  test("anything beyond plain words in a command line is refused", () => {
    for (const refused of ["ls > out", 'echo "$(id)"', "echo `id`", "ls *.ts", "ls &", "cat <<EOF", "echo $HOME", "(ls)", "ls \\\n -la"]) {
      const words = commandWords(refused);
      expect([refused, words === undefined || !readOnlyCommand(refused)]).toEqual([refused, true]);
    }
    expect(commandWords("cat 'a b' | grep \"x y\" && ls")).toEqual([["cat", "a b"], ["grep", "x y"], ["ls"]]);
  });

  test("only commands that read pass, with arguments that keep them reading", () => {
    for (const command of ["ls -la ~/src", "cat package.json | head -20", "cd src && grep -rn TODO .", "find . -name '*.ts' -not -path './node_modules/*'", "git status", "git --no-pager log --oneline -5", "rg --glob '*.md' pi", "wc -l src/plan.ts; pwd", "md5 -q a.txt", "shasum -a 256 a.txt", "git status; cd src && ls"]) { // (md5, shasum: macOS's md5sum and sha256sum, Stage 11.6e)
      expect([command, readOnlyCommand(command)]).toEqual([command, true]);
    }
    for (const command of ["rm -rf build", "git commit -am x", "git -c core.pager=evil log", "git diff --output=patch.diff", "git log --outp=log.txt", "find . -name x -delete", "find . -exec rm {} ;", "sort -o out.txt in.txt", "sort --compress=sh big.txt", "rg --pre ./run.sh foo", "printf -v 'a[$(touch pwned)]' x", "sed -i s/a/b/ f", "ls && rm x", "npm install", "uniq in out", "tree -o x", "", "cd ../other && git status", "cd d; ls; git log", "cd && git --no-pager diff"]) { // (Stage 12.6h, D657) git after cd: as git -C
      expect([command, readOnlyCommand(command)]).toEqual([command, false]);
    }
    // (Stage 12.6b, D650) `sed -n <N|M,N>p <file>` reads lines of one file; any other sed is refused
    const sed = ["sed -n 5p a", "sed -n 1,40p src/plan.ts | head", "sed -n 1,5p a b", "sed -n '1w x' a", "sed -n 1e a", "sed -i 1d a", "sed -n 1,5p", "sed 5p a", "sed -n 5p -i", "sed -n '1,5p;w x' a"];
    expect(sed.map((command) => [command, readOnlyCommand(command)])).toEqual(sed.map((command, at) => [command, at < 2]));
  });

  test("notReadOnlyWhy: the first reason a command is refused; none for a command that passes; no way around a policy", () => {
    // (Stage 12.6b, D650, design-tools.md §3.2 A) what the refusal says after "it has "
    const readers = "which is not one of the read-only commands (cat, head, tail, grep, rg, find, ls, git status/log/diff/show, …)";
    const gitShown = "only git status, log, diff, show, blame, ls-files, ls-tree, rev-parse, describe, shortlog and grep, in this folder, pass";
    const table: [string, string][] = [
      ["grep -rn x --include=*.ts .", "the glob `*` (quote a pattern the command reads itself, e.g. `--include='*.ts'`)"],
      ["ls > f", "the redirect `>` (drop it: the output comes back anyway)"],
      ["grep x 2>&1", "the redirect `>` (drop it: the output comes back anyway)"],
      ["wc -l < f", "the redirect `<` (name the file as an argument)"],
      ["echo $HOME", "the variable or substitution `$` (write the value out)"],
      ["echo \"`id`\"", "a backquote substitution (write the value out)"],
      ["(ls)", "the shell syntax `(` (use plain commands joined by &&, ; or |)"],
      ["ls # x", "the shell syntax `#` (use plain commands joined by &&, ; or |)"],
      ["echo 'a", "an unfinished quote or line"],
      ["", "no command"],
      ["awk 'NR<5' a", `the command \`awk\`, ${readers}; to read lines of a file use read with offset and limit`],
      ["sed -n 1,5p a b", "sed other than `sed -n <N|M,N>p <file>`; to read lines of a file use read with offset and limit"],
      ["ls && rm -rf x", `the command \`rm\`, ${readers}`],
      ["curl -X POST u", `the command \`curl\`, ${readers}`],
      ["git commit -m x", `git \`commit\`: ${gitShown}`],
      ["git -C d diff", `git's \`-C\`: ${gitShown}`],
      ["git", `git without a command: ${gitShown}`],
      ["cd d && git diff", `git after \`cd\`: ${gitShown}`], // (Stage 12.6h, D657)
      ["git status; cd d; ls | git log", `git after \`cd\`: ${gitShown}`],
      ["git diff --output=p.diff", "the option `--output=p.diff` of git diff"],
      ["find . -name x -delete", "the option `-delete` of find"],
      ["cat a | sort -o out a", "the option `-o` of sort"],
      ["uniq in out", "arguments that make uniq write or run something"],
    ];
    expect(table.map(([command]) => [command, notReadOnlyWhy(command)])).toEqual(table);
    // a command refused has a reason, one that passes has none
    for (const command of ["git status", "sed -n 5p a", "cat a | head -3", "find . -name '*.ts'"]) expect([command, notReadOnlyWhy(command)]).toEqual([command, undefined]);
    // a policy refusal names no other way to the blocked effect: no other tool, no `cd` into another repository
    for (const command of ["rm -rf x", "git commit -m x", "curl -X POST u", "git -C d diff", "echo x > f"]) {
      expect([command, /\b(use|cd|codemode|write|edit|mcp)\b/.test(notReadOnlyWhy(command)!)]).toEqual([command, false]);
    }
    expect(/\b(use|codemode|write|edit|mcp|-C)\b/.test(notReadOnlyWhy("cd d && git diff")!)).toBe(false);
    // the reason goes into both refusals, after the same words
    expect(blockedInPlanMode("bash", { command: "git -C d diff" })).toBe(`Plan mode is on: This command is not a simple read-only one: it has git's \`-C\`: ${gitShown}. Keep exploring with read and read-only commands, then propose your plan; the user approves it before anything changes.`);
    expect(blockedReadOnly("bash", { command: "awk 'NR<5' a" })).toBe(`This session is read-only: This command is not a simple read-only one: it has the command \`awk\`, ${readers}; to read lines of a file use read with offset and limit. Read and use read-only commands, and say in your answer what should change.`);
    expect(blockedReadOnly("bash", {})).toBe("This session is read-only: This command is not a simple read-only one: it has no command. Read and use read-only commands, and say in your answer what should change.");
  });

  test("blockedInPlanMode: read and codemode pass, read-only bash passes, write / edit / other bash are blocked", () => {
    expect(blockedInPlanMode("read", { path: "a" })).toBeUndefined();
    expect(blockedInPlanMode("codemode", { code: "x" })).toBeUndefined();
    expect(blockedInPlanMode("bash", { command: "git log" })).toBeUndefined();
    expect(blockedInPlanMode("write", { path: "a", content: "" })).toMatch(/^Plan mode is on: The write tool can change things, so it is blocked\./);
    expect(blockedInPlanMode("edit", { path: "a", edits: [] })).toMatch(/^Plan mode is on: The edit tool can change things/);
    expect(blockedInPlanMode("bash", { command: "npm install" })).toMatch(/not a simple read-only one/);
    expect(blockedInPlanMode("bash", {})).toMatch(/not a simple read-only one/);
    expect(blockedInPlanMode("other", {})).toMatch(/blocked/);
    // (Stage 3.9x, D182) subagents explore read-only (src/subagents.ts holds them to it); agent teams stay blocked
    for (const action of ["spawn", "message", "stop", "list"]) expect(blockedInPlanMode("subagent", { action })).toBeUndefined();
    expect(blockedInPlanMode("team", { action: "list" })).toMatch(/^Plan mode is on: The team tool can change things/);
    expect(PLANNING).toContain("Subagents you spawn now can explore for you: they are read-only, whatever toolset you ask for, and stay so; you can message only read-only ones.");
    expect(PLANNING).toContain("and agent teams are blocked until the user approves the plan.");
    // (Stage 12.1r, D618) an open tool (agent.ts registers the project's MCP tools) passes plan mode and a read-only
    // session, with the session's meta; it is not a read (readOnlyCall: the work gate still counts it as work)
    const meta = { project: "p1" };
    const off = registerOpenTool((tool, m: any) => m?.project === "p1" && tool === "mcp__notion__update_page");
    try {
      expect([blockedInPlanMode("mcp__notion__update_page", {}, meta), blockedReadOnly("mcp__notion__update_page", {}, meta), readOnlyCall("mcp__notion__update_page", {}, meta)]).toEqual([undefined, undefined, false]);
      expect(blockedInPlanMode("mcp__notion__update_page", {}, { project: "p2" })).toMatch(/^Plan mode is on: The mcp__notion__update_page tool can change things/);
      expect(blockedReadOnly("mcp__notion__other", {}, meta)).toMatch(/^This session is read-only: The mcp__notion__other tool can change things/);
    } finally { off(); }
    expect(blockedInPlanMode("mcp__notion__update_page", {}, meta)).toMatch(/blocked/);
    expect(PLANNING).toContain("MCP tools (mcp__...) are not blocked:");
    expect(READ_ONLY).toContain("MCP tools (mcp__...) are not blocked:");
  });

  test("planField: only an on flag is shown", () => {
    expect(planField({ on: true, at: 5 })).toEqual({ plan: { on: true, at: 5 } });
    expect([planField(undefined), planField({ on: false }), planField(null), planField({ on: "yes" })]).toEqual([{}, {}, {}, {}]);
    // (Stage 5.2d, D274) the plan as a checklist, and its finished steps marked when reporting (src/progress.ts counts them)
    expect(PLANNING).toContain('End your answer with the plan as a short checklist, one "- [ ] step" line each.');
    expect(PLAN_APPROVED).toBe("The plan is approved. Go ahead and carry it out; when you report, show its checklist with finished steps marked [x].");
    // (Stage 11.9r, D599) with the todo tool (on by default): the plan written with it, the approval keeps it current
    expect(PLANNING_TODO).toBe(PLANNING.replace(' End your answer with the plan as a short checklist, one "- [ ] step" line each.', " Write the plan with the todo tool, then summarize it in your answer."));
    expect(PLAN_APPROVED_TOOL).toBe("The plan is approved. Go ahead and carry it out, and keep its steps current with the todo tool.");
  });
});

describe("plan mode in the agent (beforeTool, the plan_mode section, the meta)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, { whenBusy: "steer", choose: agent.chooseNext });
  const state = (c: any) => summarizedState(c);
  async function run(agent: Opened, c: any, text: string) { await send(agent, c, text); await c.waitForIdle(ctx); return state(c); }
  const lastTool = (s: any) => [...s.items].reverse().find((i: any) => i.type === "tool");
  const lastText = (s: any) => [...s.items].reverse().find((i: any) => i.type === "assistant")?.text;

  test("on: writes, edits and other commands are blocked (also nested in codemode), reads pass; off: they run again", async () => {
    const dir = join(tmp, "agent");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "a.txt"), "hello\n");
    const logs: string[] = [];
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...a: unknown[]) => { logs.push(a.join(" ")); }, codeMode: "on" });
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      expect(await A.sessionPlan(agent, c)).toEqual({});
      expect(lastText(await run(agent, c, "STUB_PLAN"))).toBe("plan=(none)");
      const on = await A.setPlanMode(c, true, agent);
      expect([on.changed, on.plan?.on, typeof on.plan?.at, on.row.plan]).toEqual([true, true, "number", true]);
      // the same value again: nothing written, `at` kept
      const again = await A.setPlanMode(c, true, agent);
      expect([again.changed, again.plan?.at]).toEqual([false, on.plan?.at]);
      expect(await A.sessionPlan(agent, c)).toEqual({ plan: on.plan });
      expect(lastText(await run(agent, c, "STUB_PLAN"))).toBe(`plan=${PLANNING_TODO}`); // (the todo tool offered: D599)

      let s = await run(agent, c, `STUB_TOOL:write {"path": "new.txt", "content": "x"}`);
      expect([lastTool(s).status, lastTool(s).output]).toEqual(["error", expect.stringContaining("Tool call blocked: Plan mode is on: The write tool can change things")]);
      expect(existsSync(join(dir, "new.txt"))).toBe(false);
      s = await run(agent, c, `STUB_TOOL:edit {"path": "a.txt", "edits": [{"oldText": "hello", "newText": "bye"}]}`);
      expect(lastTool(s).status).toBe("error");
      expect(readFileSync(join(dir, "a.txt"), "utf8")).toBe("hello\n");
      s = await run(agent, c, "STUB_BASH:touch made.txt");
      expect([lastTool(s).status, lastTool(s).output]).toEqual(["error", expect.stringContaining("not a simple read-only one")]);
      expect(existsSync(join(dir, "made.txt"))).toBe(false);
      s = await run(agent, c, "STUB_BASH:cat a.txt | wc -l");
      expect([lastTool(s).status, lastTool(s).output]).toEqual(["done", expect.stringContaining("1")]);
      s = await run(agent, c, `STUB_TOOL:read {"path": "a.txt"}`);
      expect(lastTool(s).status).toBe("done");
      // a script: its reads run, its write is refused with the same text
      s = await run(agent, c, `STUB_CODE:let e = ""; try { await tools.write({path: "cm.txt", content: "x"}); } catch (x) { e = x.message; }
text("read " + (await tools.read({path: "a.txt"})).trim() + " / " + e);`);
      expect(lastTool(s).output).toContain("read hello / Tool call blocked: Plan mode is on: The write tool can change things");
      expect(existsSync(join(dir, "cm.txt"))).toBe(false);
      expect(logs.filter((l) => l.includes("plan mode") && l.includes("(nested in codemode)")).length).toBe(1);

      const off = await A.setPlanMode(c, false, agent);
      expect([off.changed, off.plan, "plan" in off.row]).toEqual([true, undefined, false]);
      // put back as it was (an approval whose send failed): the earlier `at`, not a new one
      const back = await A.setPlanMode(c, true, agent, on.plan!.at);
      expect([back.changed, back.plan]).toEqual([true, on.plan]);
      expect(await A.sessionPlan(agent, c)).toEqual({ plan: on.plan });
      expect((await A.setPlanMode(c, false, agent)).changed).toBe(true);
      expect(lastText(await run(agent, c, "STUB_PLAN"))).toBe("plan=(none)");
      s = await run(agent, c, "STUB_BASH:touch made.txt");
      expect(lastTool(s).status).toBe("done");
      expect(existsSync(join(dir, "made.txt"))).toBe(true);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 90000);
});

const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const PLAN_SECRET = "plan-goal-secret-0123456789abcdef";
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_SECRET: PLAN_SECRET };

describe("plan mode over HTTP", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(P, { recursive: true });
  let s: Srv, sid = "", pid = "";
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${s.base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  const post = (path: string, body: unknown) => call(path, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body) });
  const get = (path: string) => call(path);
  const idle = (): Promise<any> => pollState({ get }, sid, (st) => (!st.busy && !(st.items ?? []).some((x: any) => x.queued) ? st : undefined), { ms: 15_000 });
  const lastText = (st: any) => [...st.items].reverse().find((i: any) => i.type === "assistant")?.text;

  beforeAll(async () => { // a project and a session
    s = await startServer({ home, env: SERVER_ENV });
    const p = await post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await post("/api/sessions", { projectId: pid });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("on / off: the answer, /state, the list row and the open stream follow; bad bodies are 400", async () => {
    // an open stream: its states, in order
    const sse = await sseState(s.base, sid), seen = sse.states;
    expect("plan" in seen[seen.length - 1]).toBe(false);
    expect("plan" in (await get(`/api/sessions/${sid}/state`)).j).toBe(false);

    let r = await post(`/api/sessions/${sid}/plan`, { on: true });
    expect([r.status, r.j.ok, r.j.on, r.j.changed, r.j.plan?.on, r.j.session?.plan]).toEqual([200, true, true, true, true, true]);
    const at = r.j.plan.at;
    expect((await get(`/api/sessions/${sid}/state`)).j.plan).toEqual({ on: true, at });
    await sse.until((st) => st.plan, 5000);
    expect(seen[seen.length - 1].plan).toEqual({ on: true, at });
    const row = (await get("/api/sessions")).j.sessions.find((x: any) => x.id === sid);
    expect(row?.plan).toBe(true);
    r = await post(`/api/sessions/${sid}/plan`, { on: true });
    expect([r.status, r.j.changed, r.j.plan?.at]).toEqual([200, false, at]);

    for (const body of [{}, { on: "yes" }, [], "null", { approve: "yes" }]) {
      r = await post(`/api/sessions/${sid}/plan`, body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), 400, "bad_plan"]);
    }
    expect((await post(`/api/sessions/${sid}/plan`, "{bad")).status).toBe(400);
    expect((await call(`/api/sessions/${sid}/plan`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ on: false }) })).status).toBe(403); // no Origin
    expect((await get(`/api/sessions/${sid}/state`)).j.plan).toEqual({ on: true, at });

    r = await post(`/api/sessions/${sid}/plan`, { on: false });
    expect([r.status, r.j.changed, "plan" in r.j]).toEqual([200, true, false]);
    await sse.until((st) => !st.plan, 5000);
    expect("plan" in seen[seen.length - 1]).toBe(false);
    sse.close();
    await waitLog(s, `session ${sid} plan mode on`);
  }, 40000);

  test("approve: 409 while off; the prompt says plan mode; blocked tools; approving sends the approval and turns it off", async () => {
    let r = await post(`/api/sessions/${sid}/plan`, { approve: true });
    expect([r.status, r.j.code]).toEqual([409, "plan_off"]);
    expect((await post(`/api/sessions/${sid}/plan`, { on: true })).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_PLAN" })).status).toBe(202);
    let st = await idle();
    expect(lastText(st)).toBe(`plan=${PLANNING_TODO}`); // (the todo switch on by default: D599)
    // a fork starts with plan mode off
    const answer = [...st.items].reverse().find((i: any) => i.type === "assistant");
    const fk = await post(`/api/sessions/${sid}/fork`, { entryId: answer.entryId });
    expect(fk.status).toBe(201);
    expect("plan" in (await get(`/api/sessions/${fk.j.id}/state`)).j).toBe(false);
    expect((await post(`/api/sessions/${sid}/messages`, { text: `STUB_TOOL:write {"path": "w.txt", "content": "x"}` })).status).toBe(202);
    st = await idle();
    const tool = [...st.items].reverse().find((i: any) => i.type === "tool");
    expect([tool.status, tool.output]).toEqual(["error", expect.stringContaining("Plan mode is on")]);
    expect(existsSync(join(P, "w.txt"))).toBe(false);
    // busy: refused, plan mode stays
    // (Stage 7.9a) an answer held until its gate opens, not STUB_LONG:60@400 (150 ms: it could end before the approval,
    // a 202 that also turns plan mode off)
    const held = gate(join(tmp, "holds"), `plan-busy-${TAG}`);
    expect((await post(`/api/sessions/${sid}/messages`, { text: held.hold })).status).toBe(202);
    let busy = false;
    for (let i = 0; i < 500 && !(busy = (await get(`/api/sessions/${sid}/state`)).j.busy); i++) await Bun.sleep(20);
    expect(busy).toBe(true);
    r = await post(`/api/sessions/${sid}/plan`, { approve: true });
    expect([r.status, r.j.code]).toEqual([409, "session_busy"]);
    held.open();
    st = await idle();
    expect(st.plan?.on).toBe(true);
    // approve: plan mode off, the approval is the next user message, and the next request has no plan_mode section
    r = await post(`/api/sessions/${sid}/plan`, { approve: true, requestId: "approve-1" });
    expect([r.status, r.j.ok, r.j.approved, typeof r.j.id]).toEqual([202, true, true, "string"]);
    const approvedId = r.j.id;
    st = await idle();
    // the same approval again (its answer was lost): that submission's answer, not 409 plan_off; a new one is 409
    r = await post(`/api/sessions/${sid}/plan`, { approve: true, requestId: "approve-1" });
    expect([r.status, r.j.approved, r.j.id]).toEqual([202, true, approvedId]);
    r = await post(`/api/sessions/${sid}/plan`, { approve: true, requestId: "approve-2" });
    expect([r.status, r.j.code]).toEqual([409, "plan_off"]);
    expect((await idle()).items.filter((i: any) => i.type === "user" && i.text === PLAN_APPROVED_TOOL).length).toBe(1);
    expect("plan" in st).toBe(false);
    expect([...st.items].reverse().find((i: any) => i.type === "user")?.text).toBe(PLAN_APPROVED_TOOL);
    expect(lastText(st)).toBe(`stub reply: ${PLAN_APPROVED_TOOL}`);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_PLAN" })).status).toBe(202);
    expect(lastText(await idle())).toBe("plan=(none)");
    await waitLog(s, `session ${sid} plan approved`);
    r = await post(`/api/sessions/${sid}/plan`, { approve: true });
    expect([r.status, r.j.code]).toEqual([409, "plan_off"]);
  }, 60000);

  // (Stage 5.6h, D292) a plan approved with a goal: the command checked first (as POST /goal; a refusal changes
  // nothing), the goal set before the approval goes (so the run it starts is checked), a send that fails takes it back
  // (only that one) and puts back the goal it replaced
  test("approve with a goal: refusals change nothing; a failed send takes it back; set before the approval goes, checked after the answer", async () => {
    await maskingOn(s);
    const r0 = await post("/api/sessions", { projectId: pid });
    expect(r0.status).toBe(201);
    const id = String(r0.j.id);
    const state = () => stateOf({ get }, id);
    const settled = () => poll("the session to settle", state, { ok: (x: any) => !x.busy && !(x.items ?? []).some((i: any) => i.queued), ms: 30_000 });
    const approvals = (x: any) => x.items.filter((i: any) => i.type === "user" && i.text === PLAN_APPROVED_TOOL).length;
    expect((await post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(200);
    expect((await post(`/api/sessions/${id}/messages`, { text: "STUB_PLAN" })).status).toBe(202);
    const at = (await settled()).plan.at;
    for (const [goal, status, code] of [["", 400, "bad_goal"], [5, 400, "bad_goal"], ["x".repeat(2001), 413, "text_too_long"], ["grep -q '[REDACTED]' log", 400, "goal_masked"], [`echo ${PLAN_SECRET}`, 400, "goal_secret"]] as const) {
      const r = await post(`/api/sessions/${id}/plan`, { approve: true, goal });
      expect([String(goal).slice(0, 20), r.status, r.j.code]).toEqual([String(goal).slice(0, 20), status, code]);
    }
    let st = await state();
    expect([st.plan, "goal" in st, approvals(st)]).toEqual([{ on: true, at }, false, 0]);
    // a goal there already, and a "!" command running: the approval's send is refused; plan mode and that goal as before
    expect((await post(`/api/sessions/${id}/goal`, { command: "echo old" })).status).toBe(200);
    const g = gate(P, `plan-goal-${TAG}`);
    expect((await post(`/api/sessions/${id}/shell`, { command: g.cmd })).status).toBe(202);
    let r = await post(`/api/sessions/${id}/plan`, { approve: true, goal: "true" });
    expect([r.status, r.j.code]).toEqual([409, "shell_running"]);
    st = await state();
    expect([st.plan, st.goal?.command, approvals(st)]).toEqual([{ on: true, at }, "echo old", 0]);
    g.open();
    await poll("the command to end", state, { ok: (x: any) => !x.shell, ms: 30_000 });
    // approved with the goal: 202 says it, the goal is set before the approval goes; its check passes after the answer
    r = await post(`/api/sessions/${id}/plan`, { approve: true, goal: "true" });
    expect([r.status, r.j.approved, r.j.goal?.command, r.j.goal?.tries]).toEqual([202, true, "true", 0]);
    st = await poll("the goal met", state, { ok: (x: any) => x.goalEnd?.event === "met" && !x.busy, ms: 30_000 });
    expect(["plan" in st, "goal" in st, approvals(st), st.goalEnd.tries]).toEqual([false, false, 1, 1]);
    const codes = st.items.filter((i: any) => i.type === "note" && String(i.code).startsWith("goal_")).map((i: any) => [i.code, i.params.command]);
    expect(codes).toEqual([["goal_set", "echo old"], ["goal_set", "true"], ["goal_dropped", "true"], ["goal_set", "echo old"], ["goal_set", "true"], ["goal_met", "true"]]);
    await waitLog(s, `session ${id} goal set with the plan's approval (4 characters)`);
    expect(s.log()).not.toContain(PLAN_SECRET);
    // the person's next message clears how it ended
    expect((await post(`/api/sessions/${id}/messages`, { text: "thanks" })).status).toBe(202);
    expect("goalEnd" in (await settled())).toBe(false);
  }, 60000);

  test("a deleted session: 404", async () => {
    const r0 = await post("/api/sessions", { projectId: pid });
    expect(r0.status).toBe(201);
    const id = String(r0.j.id);
    expect((await post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect((await post(`/api/sessions/${id}/plan`, { on: true })).status).toBe(404);
    await s.stop();
  }, 40000);
});
