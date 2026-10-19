// Plan mode (Stage 2.5f, src/plan.ts + agent.ts + server.ts POST /api/sessions/:id/plan): the read-only command check,
// the hook that blocks write / edit / other bash (also a codemode script's nested calls), the plan_mode prompt section,
// the meta flag, and over HTTP: on / off, /state and the SSE state, approve (plan off + the approval message), 409s.
// The stub model drives tools ("STUB_TOOL:", "STUB_BASH:", "STUB_CODE:", "STUB_PLAN"); no network. Run:
//   bun test tests/plan.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { blockedInPlanMode, commandWords, PLAN_APPROVED, PLANNING, planField, readOnlyCommand } from "../src/plan.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const ctx = A.context;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-plan-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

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
    for (const command of ["ls -la ~/src", "cat package.json | head -20", "cd src && grep -rn TODO .", "find . -name '*.ts' -not -path './node_modules/*'", "git status", "git --no-pager log --oneline -5", "rg --glob '*.md' pi", "wc -l src/plan.ts; pwd"]) {
      expect([command, readOnlyCommand(command)]).toEqual([command, true]);
    }
    for (const command of ["rm -rf build", "git commit -am x", "git -c core.pager=evil log", "git diff --output=patch.diff", "git log --outp=log.txt", "find . -name x -delete", "find . -exec rm {} ;", "sort -o out.txt in.txt", "sort --compress=sh big.txt", "rg --pre ./run.sh foo", "printf -v 'a[$(touch pwned)]' x", "sed -i s/a/b/ f", "ls && rm x", "npm install", "uniq in out", "tree -o x", ""]) {
      expect([command, readOnlyCommand(command)]).toEqual([command, false]);
    }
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
  });

  test("planField: only an on flag is shown", () => {
    expect(planField({ on: true, at: 5 })).toEqual({ plan: { on: true, at: 5 } });
    expect([planField(undefined), planField({ on: false }), planField(null), planField({ on: "yes" })]).toEqual([{}, {}, {}, {}]);
    expect(PLANNING).toContain("End your answer with the plan as a short numbered list.");
    expect(PLAN_APPROVED).toBe("The plan is approved. Go ahead and carry it out.");
  });
});

describe("plan mode in the agent (beforeTool, the plan_mode section, the meta)", () => {
  type Opened = Awaited<ReturnType<typeof A.openAgent>>;
  const send = (agent: Opened, c: any, text: string) => A.sendMessage(c, text, undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
  async function state(c: any) { const v = await c.viewState(ctx); const s = A.summarize(v.value); v.dispose?.(); return s; }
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
      expect(lastText(await run(agent, c, "STUB_PLAN"))).toBe(`plan=${PLANNING}`);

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

const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1" })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time (see server-context.test.ts)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-600)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}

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
  async function idle(): Promise<any> {
    let st: any = {};
    for (let i = 0; i < 300; i++) {
      st = (await get(`/api/sessions/${sid}/state`)).j;
      if (!st.busy && !(st.items ?? []).some((x: any) => x.queued)) return st;
      await Bun.sleep(50);
    }
    throw new Error("session did not settle");
  }
  const lastText = (st: any) => [...st.items].reverse().find((i: any) => i.type === "assistant")?.text;

  test("start, a project and a session", async () => {
    s = await startServer(home);
    const p = await post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await post("/api/sessions", { projectId: pid });
    expect(r.status).toBe(201);
    sid = String(r.j.id);
  }, 40000);

  test("on / off: the answer, /state, the list row and the open stream follow; bad bodies are 400", async () => {
    // an open stream: its states, in order
    const seen: any[] = [];
    const ac = new AbortController();
    const reading = (async () => {
      try {
        const r = await fetch(`${s.base}/api/sessions/${sid}/events`, { signal: ac.signal });
        const reader = (r.body as ReadableStream<Uint8Array>).getReader();
        const dec = new TextDecoder();
        let buf = "";
        for (;;) {
          const { value, done } = await reader.read();
          if (done) return;
          buf += dec.decode(value, { stream: true });
          const parts = buf.split("\n\n");
          buf = parts.pop() ?? "";
          for (const p of parts) { if (/^event: /m.test(p)) continue; const m = /^data: (.*)$/m.exec(p); if (m) seen.push(JSON.parse(m[1])); }
        }
      } catch {}
    })();
    for (let i = 0; i < 100 && !seen.length; i++) await Bun.sleep(50);
    expect(seen.length).toBeGreaterThan(0);
    expect("plan" in seen[seen.length - 1]).toBe(false);
    expect("plan" in (await get(`/api/sessions/${sid}/state`)).j).toBe(false);

    let r = await post(`/api/sessions/${sid}/plan`, { on: true });
    expect([r.status, r.j.ok, r.j.on, r.j.changed, r.j.plan?.on, r.j.session?.plan]).toEqual([200, true, true, true, true, true]);
    const at = r.j.plan.at;
    expect((await get(`/api/sessions/${sid}/state`)).j.plan).toEqual({ on: true, at });
    for (let i = 0; i < 100 && !seen[seen.length - 1].plan; i++) await Bun.sleep(50);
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
    for (let i = 0; i < 100 && seen[seen.length - 1].plan; i++) await Bun.sleep(50);
    expect("plan" in seen[seen.length - 1]).toBe(false);
    ac.abort();
    await reading;
    expect(s.log()).toContain(`session ${sid} plan mode on`);
  }, 40000);

  test("approve: 409 while off; the prompt says plan mode; blocked tools; approving sends the approval and turns it off", async () => {
    let r = await post(`/api/sessions/${sid}/plan`, { approve: true });
    expect([r.status, r.j.code]).toEqual([409, "plan_off"]);
    expect((await post(`/api/sessions/${sid}/plan`, { on: true })).status).toBe(200);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_PLAN" })).status).toBe(202);
    let st = await idle();
    expect(lastText(st)).toBe(`plan=${PLANNING}`);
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
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_LONG:60" })).status).toBe(202);
    for (let i = 0; i < 100 && !(await get(`/api/sessions/${sid}/state`)).j.busy; i++) await Bun.sleep(20);
    r = await post(`/api/sessions/${sid}/plan`, { approve: true });
    expect([r.status, r.j.code]).toEqual([409, "session_busy"]);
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
    expect((await idle()).items.filter((i: any) => i.type === "user" && i.text === PLAN_APPROVED).length).toBe(1);
    expect("plan" in st).toBe(false);
    expect([...st.items].reverse().find((i: any) => i.type === "user")?.text).toBe(PLAN_APPROVED);
    expect(lastText(st)).toBe(`stub reply: ${PLAN_APPROVED}`);
    expect((await post(`/api/sessions/${sid}/messages`, { text: "STUB_PLAN" })).status).toBe(202);
    expect(lastText(await idle())).toBe("plan=(none)");
    expect(s.log()).toContain(`session ${sid} plan approved`);
    r = await post(`/api/sessions/${sid}/plan`, { approve: true });
    expect([r.status, r.j.code]).toEqual([409, "plan_off"]);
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
