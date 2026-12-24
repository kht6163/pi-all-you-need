// Antigravity (Stage 9.5j, D451; src/agy-tool.ts, src/features/antigravity.ts; design .wt/notes/9.5/design-agy.md §1–3):
// the switch (off by default: a default session's tools and sections stay as they were; on with background: the tool and
// its section, their sizes), the settings and the approval of the run spec (its hash; a change leaves it "changed"),
// the run card (the call parks; allow, decline, a message in the chat), a run through the fake agy (its argv, folder
// and environment's names, its end message, output, list, resume in the same conversation, stop by SIGINT), the refusals
// (no approval, a secret in the task, a folder outside, the approval changed), agy's permission mode other than the
// approved one (the run stopped, the agent told), and a restart (a run cut off goes on in the same conversation, one
// message, no card). Tests run tests/fixtures/fake-agy only (tests/helpers/agy.ts).
// Run: bun run t tests/antigravity.test.ts
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AGY_DESCRIPTION, AGY_GUIDE, AGY_TOOL, createAntigravityTool } from "../src/agy-tool.ts";
import { agySpecHash, AGY_DEFAULTS } from "../src/agy.ts";
import { parksCall } from "../src/codemode.ts";
import * as A from "../src/agent.ts";
import { agyModeOf, AntigravityService } from "../src/features/antigravity.ts";
import { registerSecret } from "../src/mask.ts";
import { refuse } from "../src/refusal.ts";
import { agyEnv, fakeAgyDir, fakeAgyRuns } from "./helpers/agy.ts";
import { summarizedState } from "./helpers/agent-state.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, stateOf, stubTools, waitReply, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-agy-");
const SECRET = "agy-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");
const CODE_OFF = ["--code-mode", "off"];

describe("the tool and the mode check", () => {
  test("the tool parks (a script cannot call it), its description is fixed; agy's modes as the settings name them", () => {
    const t: any = createAntigravityTool({ meta: async () => undefined, prepare: async () => "x", launch: async () => "x", act: async () => "x" });
    expect([t.name, parksCall(t), t.callers, t.description]).toEqual([AGY_TOOL, true, ["model"], AGY_DESCRIPTION]);
    expect(AGY_DESCRIPTION).not.toMatch(/[\n]/);
    expect(["plan", "PLAN", "accept_edits", "accept-edits", "auto", "skip_permissions", "dangerously-skip-permissions", "weird"].map(agyModeOf)).toEqual(["plan", "plan", "accept-edits", "accept-edits", "auto", "skip-permissions", "skip-permissions", undefined]);
  });
});

// (Stage 13.2c) in-process: a session that takes no message when the server starts again
describe("a restart's message a send gate holds", () => {
  test("it waits however long the gate does, other sessions' go meanwhile; not told as the server stops: sent after the next start, once; a session deleted for good gets no sidecar back", async () => {
    const dir = join(tmp, "inproc-lost");
    mkdirSync(dir, { recursive: true });
    const agent: any = await A.openAgent({ stub: true, dbPath: join(dir, "s.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log() {} });
    const until = Promise.withResolvers<void>();
    const shut = new Set<string>(), logs: string[] = [];
    let asked = 0;
    const off = A.registerSendGate((cid: string) => { if (!shut.has(cid)) return undefined; asked++; return refuse(A.SendRefused, "spend_daily_limit", "the day's limit", { status: 409, extra: { until: until.promise } }); });
    const sleep = spyOn(Bun, "sleep").mockImplementation(() => new Promise<void>((r) => setImmediate(r))); // (each wait of the message is over at once)
    try {
      agent.harness.resume();
      const make = () => { const tasks: any = { find: () => undefined, findKey: () => undefined, closing: false }; return { tasks, svc: new AntigravityService({ tasks, extensions: { isEnabled: () => true } as any, log: (l: string) => { logs.push(l); }, dataDir: dir, agent: () => agent, env: {}, hostHome: dir, runDir: dir, pgids: join(dir, "pgids") }) }; };
      const ids: string[] = [];
      for (let i = 0; i < 3; i++) ids.push(String((await A.createSession(agent, { id: "p1", path: dir }) as any).id));
      const [held, free, gone] = ids as [string, string, string];
      const file = (sid: string) => join(dir, "antigravity", sid, `bglost${sid}.json`);
      const lostOf = (sid: string) => JSON.parse(readFileSync(file(sid), "utf8")).lost;
      const said = async (sid: string) => (await summarizedState(await agent.harness.conversation(Number(sid), A.context))).items.filter((x: any) => x.type === "user" && String(x.text).startsWith(`[background] Antigravity run bglost${sid} was cut off by a server restart`)).length;
      for (const sid of ids) {
        mkdirSync(join(dir, "antigravity", sid), { recursive: true });
        writeFileSync(file(sid), JSON.stringify({ v: 1, id: `bglost${sid}`, sid, key: `k${sid}`, taskFile: "t.md", folder: "", mode: "plan", model: "", effort: "", agent: "", specHash: "x", createdAt: Date.now(), taskChars: 1, lost: { at: Date.now() } }));
      }
      shut.add(held); shut.add(gone);
      let { tasks, svc } = make();
      void svc.resumeLost();
      await poll("the free session told, the held ones asked again and again", () => asked, { ok: (n: number) => n > 80, ms: 20_000 });
      expect([lostOf(held).told, lostOf(gone).told, await said(held)]).toEqual([undefined, undefined, 0]);
      await poll("the free session told", () => lostOf(free).told);
      expect(await said(free)).toBe(1);
      // deleted for good while its message waits
      await A.deleteSession(await agent.harness.conversation(Number(gone), A.context));
      svc.dropSession(gone);
      // the server stops: nothing marked; the next start goes on
      tasks.closing = true;
      const n = asked;
      await poll("the waits ended", async () => { const was = asked; for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r)); return was === asked; });
      expect([asked >= n, lostOf(held).told, existsSync(file(gone))]).toEqual([true, undefined, false]);
      ({ tasks, svc } = make());
      void svc.resumeLost();
      const m = asked;
      await poll("the message waits again", () => asked > m);
      shut.clear();
      until.resolve();
      await poll("the held session told", () => lostOf(held).told);
      // sent, and a crash before it was marked: the same request id, once
      const side = JSON.parse(readFileSync(file(held), "utf8"));
      delete side.lost.told;
      writeFileSync(file(held), JSON.stringify(side));
      ({ tasks, svc } = make());
      await svc.resumeLost();
      await poll("told again", () => lostOf(held).told);
      expect([await said(held), await said(free)]).toEqual([1, 1]);
      // (Stage 13.3m) a session that cannot be read (its table away: the storage closes) is not gone: not told, said once
      // in the log, asked again at the next start (before: told, the message never sent)
      const lost = JSON.parse(readFileSync(file(held), "utf8"));
      delete lost.lost.told;
      writeFileSync(file(held), JSON.stringify(lost));
      const db = new Database(join(dir, "s.sqlite"));
      db.run("ALTER TABLE conversations RENAME TO away");
      try { await agent.harness.conversation(99999, A.context).catch(() => {}); } finally { db.run("ALTER TABLE away RENAME TO conversations"); db.close(); }
      logs.length = 0;
      ({ tasks, svc } = make());
      await svc.resumeLost();
      const line = () => logs.filter((l) => l.includes(`run bglost${held}`));
      await poll("its end", line, { ok: (l) => l.length > 0 });
      expect([line(), lostOf(held).told]).toEqual([[expect.stringContaining("its session not told of the restart")], undefined]);
    } finally { off(); until.resolve(); sleep.mockRestore(); await agent.harness.close(A.context).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 60_000);
});

describe("Antigravity over HTTP (the fake agy)", () => {
  const home = join(tmp, "home");
  const P = join(tmp, "proj");
  mkdirSync(join(P, "sub"), { recursive: true });
  writeFileSync(join(P, "notes.txt"), "hello\n");
  const ENV = { ...agyEnv(), PIAYN_STUB_SECRET: SECRET, PIAYN_BG_GATHER_MS: "200" };
  let s: Srv, c: Client, sid = "", pid = "";
  const hostHome = hostHomeOf(home);
  const start = async () => { s = await startServer({ home, env: ENV, args: CODE_OFF }); c = client(s.base); };
  beforeAll(async () => {
    await start();
    fakeAgyDir(hostHome);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    sid = await newSession(c, { projectId: pid });
  }, 40_000);
  afterAll(async () => { await s?.stop(); });

  const until = <T>(what: string, probe: () => T | Promise<T>, ok: (v: T) => unknown, ms = 20_000) => poll(what, probe, { ok, ms });
  const state = (id = sid) => stateOf(c, id);
  const idle = (id = sid) => until("the session idle", () => state(id), (st: any) => !st.busy);
  const tools = async (id = sid) => { await c.post(`/api/sessions/${id}/messages`, { text: "STUB_TOOLS" }); return stubTools((await waitReply(c, id, "tools=")).text).names; };
  const section = async (id = sid) => { await c.post(`/api/sessions/${id}/messages`, { text: "STUB_SECTION:antigravity" }); return (await waitReply(c, id, "antigravity=")).text.slice("antigravity=".length); };
  const toolItems = (st: any) => (st.items ?? []).filter((x: any) => x.type === "tool");
  /** Sends one antigravity call; resolves once it has a result (or, `parks`, once its card waits). */
  async function call(args: Record<string, unknown>, o: { id?: string; parks?: boolean; secret?: boolean } = {}): Promise<any> {
    const id = o.id ?? sid;
    await idle(id);
    const before = toolItems(await state(id)).length;
    expect((await c.post(`/api/sessions/${id}/messages`, { text: `${o.secret ? "STUB_SECRET_TOOL" : "STUB_TOOL"}:antigravity ${JSON.stringify(args)}` })).status).toBe(202);
    if (o.parks) return until("the card", () => state(id), (st: any) => st.agyAsks?.length);
    const st = await until("the call's result", () => state(id), (st: any) => { const t = toolItems(st); return t.length > before && t.at(-1).status !== "pending" && t.at(-1).status !== "running" && !st.busy; });
    return String(toolItems(st).at(-1).output ?? "");
  }
  const setOn = async (id: string, on: boolean) => expect((await c.post("/api/extensions", { id, on })).status).toBe(200);
  const approve = async () => { const v = (await c.get("/api/antigravity")).j; expect((await c.post("/api/antigravity/approve", { hash: v.hash })).j.approval).toBe("approved"); };
  const runId = (text: string) => /\brun (bg[a-z0-9]+)\b/.exec(text)?.[1] ?? "";
  const endMessage = (rid: string) => until("the run's end message", () => state(), (st: any) => (st.items ?? []).find((i: any) => i.type === "background" && i.task === rid && /^\[background\] Antigravity run /.test(String(i.text))) && !st.busy);
  const sideOf = (rid: string) => JSON.parse(readFileSync(join(home, "data", "antigravity", sid, `${rid}.json`), "utf8"));

  test("off by default: no tool, no section; on with background: both; background off: no tool", async () => {
    expect((await c.get("/api/antigravity")).j).toMatchObject({ enabled: false, approval: "none", settings: AGY_DEFAULTS, hash: agySpecHash(AGY_DEFAULTS) });
    expect(await tools()).not.toContain(AGY_TOOL);
    expect(await section()).toBe("(none)");
    await setOn("antigravity", true);
    expect(await tools()).toContain(AGY_TOOL);
    expect(await section()).toBe(AGY_GUIDE);
    await setOn("background", false);
    expect(await tools()).not.toContain(AGY_TOOL);
    expect(await section()).toBe("(none)");
    await setOn("background", true);
  }, 60_000);

  test("the model's bytes: the tool and the section while on (off: none)", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "STUB_PROMPT_SIZES" })).status).toBe(202);
    const sizes = JSON.parse((await waitReply(c, id, "sizes=")).text.slice("sizes=".length));
    console.log(`antigravity on: tool ${sizes.tools[AGY_TOOL]} characters, section ${sizes.sections.antigravity}`);
    expect(sizes.tools[AGY_TOOL]).toBeGreaterThan(1000);
    expect(sizes.sections.antigravity).toBeGreaterThan(500);
  }, 30_000);

  test("no approval: refused; the settings; a wrong hash: 409; the spec; approved; a change leaves it changed", async () => {
    expect(await call({ action: "start", task: "Look at the notes." })).toContain("has not approved");
    expect(fakeAgyRuns(hostHome)).toEqual([]);
    const bad = await c.post("/api/antigravity/settings", { mode: "yolo" });
    expect([bad.status, bad.j.code, bad.j.params]).toEqual([400, "bad_agy_setting", { setting: "mode" }]);
    expect((await c.post("/api/antigravity/approve", { hash: "0".repeat(64) })).j.code).toBe("agy_spec_changed");
    const spec = (await c.get("/api/antigravity/spec")).j;
    expect(spec).toMatchObject({ mode: "plan", sandbox: true, approveEachRun: true, autoResume: true, cwd: expect.stringContaining("session's folder") });
    expect(spec.argv.slice(-2)).toEqual(["-p", "<task>"]);
    expect(spec.argv).toContain("--sandbox");
    await approve();
    await waitLog(s, "antigravity: run spec approved");
    expect((await c.post("/api/antigravity/settings", { mode: "accept-edits" })).j.approval).toBe("changed");
    expect(await call({ action: "start", task: "Look at the notes." })).toContain("changed since the owner approved");
    // (model, effort, time limit are not in the hash)
    expect((await c.post("/api/antigravity/settings", { mode: "plan" })).j.approval).toBe("approved");
    expect((await c.post("/api/antigravity/settings", { model: "gemini-4-flash" })).j.approval).toBe("approved");
  }, 60_000);

  test("refused before any card: a secret in the task, a folder outside the session's", async () => {
    await maskingOn(s);
    // (a value piayn knows never reaches the tool: the harness blocks the call; agyTextRefusal checks it again)
    expect(await call({ action: "start", task: "Use the key @STUB_SECRET@ to deploy." }, { secret: true })).toContain("secret value");
    expect(await call({ action: "start", task: "Deploy with ghp_abcdefghijklmnopqrstuvwxyz0123456789." })).toContain("a GitHub token");
    expect(await call({ action: "start", task: "Look.", folder: "/etc" })).toContain("folder is a folder inside");
    expect((await state()).agyAsks).toBeUndefined();
    expect(fakeAgyRuns(hostHome)).toEqual([]);
  }, 40_000);

  let first = "", conversation = "";
  test("a run's card waits (asking); allowed: agy runs with the approved argv in the folder; its end message; output; list", async () => {
    await maskingOn(s);
    const st = await call({ action: "start", task: "Look at the notes and report.", folder: "sub" }, { parks: true });
    const card = st.agyAsks[0];
    expect(card).toMatchObject({ action: "start", task: "Look at the notes and report.", folder: "sub", mode: "plan", sandbox: true, model: "gemini-4-flash" });
    await until("the row asks", async () => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === sid)?.asking, (a) => a === true);
    expect(fakeAgyRuns(hostHome)).toEqual([]);
    expect((await c.post(`/api/sessions/${sid}/antigravity/allow`, { card: "1:nope", allow: true })).j.code).toBe("agy_card_gone");
    expect((await c.post(`/api/sessions/${sid}/antigravity/allow`, { card: card.id, allow: true })).j).toEqual({ ok: true });
    await waitLog(s, "antigravity run allowed on its card (peer ");
    const done = await until("the call's result", () => state(), (x: any) => !x.busy && toolItems(x).at(-1)?.status === "done" && !x.agyAsks);
    await until("the row asks no more", async () => (await c.get("/api/sessions")).j.sessions.find((r: any) => r.id === sid)?.asking, (a) => a === undefined);
    const out = String(toolItems(done).at(-1).output);
    expect(out).toContain("Started Antigravity run ");
    first = runId(out);
    const end = await endMessage(first);
    const msg = end.items.find((i: any) => i.type === "background" && i.task === first);
    expect(msg.text).toContain(`[background] Antigravity run ${first} exited with code 0 after `);
    expect(msg.text).toContain("Tokens: 1,200 in, 300 out, 40 thinking, 5,000 read from cache");
    expect(msg.text).toContain("<antigravity-response>\nDone: Look at the notes and report.\n</antigravity-response>");
    const calls = fakeAgyRuns(hostHome);
    expect(calls.length).toBe(1);
    expect(calls[0]!.argv).toEqual(["--output-format", "stream-json", "--disable-slash-commands", "--mode", "plan", "--sandbox", "--model", "gemini-4-flash", "--print-timeout", "30m", "-p", "Look at the notes and report."]);
    expect(calls[0]!.cwd).toBe(join(P, "sub"));
    expect(calls[0]!.env).toContain("PIAYN_AGY_INBOX");
    // (PIAYN_RUN: the commands' marker, Stage 10.5b, src/project-runner.ts)
    expect(calls[0]!.env.filter((n: string) => /KEY|TOKEN|SECRET|^PIAYN_(?!AGY_INBOX$|RUN$)/.test(n))).toEqual([]);
    const side = sideOf(first);
    conversation = side.conversation;
    expect(side).toMatchObject({ id: first, mode: "plan", permissionMode: "plan", ended: true, folder: "sub" });
    expect(conversation).toMatch(/^[0-9a-f-]{36}$/);
    const o = await call({ action: "output", id: first });
    expect(o).toContain(`${first}: exited with code 0`);
    expect(o).toContain("status “SUCCESS” · model “gemini-4-flash”");
    expect(await call({ action: "output", id: first })).toContain("Nothing new since the last read.");
    expect(await call({ action: "list" })).toContain(`${first}: exited with code 0`);
    expect(await call({ action: "output", id: "bgnope" })).toContain("There is no Antigravity run bgnope");
    expect(await call({ action: "steer", id: first, message: "Faster." })).toContain(`run ${first} has ended`);
  }, 60_000);

  test("(Stage 9.5m) the run view: the session's runs, a run's steps (fresh, then only what changed, the newest few), 404, 400", async () => {
    await maskingOn(s);
    const runs = (await c.get(`/api/sessions/${sid}/antigravity`)).j.runs;
    expect(runs[0]).toMatchObject({ id: first, status: "exited", outcome: "exited with code 0", folder: "sub", mode: "plan", conversation, taskChars: 29 });
    const v = (await c.get(`/api/sessions/${sid}/antigravity/${first}/steps`)).j;
    expect(v).toMatchObject({ fresh: true, more: false, gone: 0, brief: "Look at the notes and report.", steer: { route: true, can: false, reason: "ended" }, steers: [], run: { id: first } });
    expect(v.meta).toMatchObject({ conversationId: conversation, mode: "plan", model: "gemini-4-flash", result: { status: "SUCCESS", turns: 1 } });
    expect(v.steps.map((x: any) => `${x.kind}:${x.state}`)).toEqual(["user:DONE", "text:DONE", "tool:DONE", "plan:DONE", "text:DONE"]);
    expect(v.steps[0].opening).toBe(true);
    expect(v.steps[2]).toMatchObject({ name: "run_command", detail: "ls", output: "a.txt\n" });
    expect(v.steps[3].plan).toEqual([{ title: "Look", status: "done" }, { title: "Report", status: "in_progress" }]);
    expect(v.steps[4].text).toBe("Done: Look at the notes and report.");
    expect(v.summary).toBe("2 model calls, 1 commands");
    const again = (await c.get(`/api/sessions/${sid}/antigravity/${first}/steps?since=${v.rev}&gen=${v.gen}`)).j;
    expect([again.fresh, again.steps, again.brief, again.gen]).toEqual([false, [], undefined, v.gen]);
    const tail = (await c.get(`/api/sessions/${sid}/antigravity/${first}/steps?since=0&gen=${v.gen}&tail=2`)).j;
    expect([tail.earlier, tail.steps.map((x: any) => x.key)]).toEqual([3, ["s3", "s5"]]);
    expect((await c.get(`/api/sessions/${sid}/antigravity/bgnope/steps`)).j.code).toBe("no_such_task");
    expect((await c.get(`/api/sessions/${sid}/antigravity/${first}/steps?since=x`)).j.code).toBe("bad_agy_steps");
    expect((await c.get(`/api/sessions/${sid}/antigravity/${first}/nope`)).status).toBe(404);
  }, 30_000);

  test("declined on its card; a message in the chat instead", async () => {
    await maskingOn(s);
    let st = await call({ action: "start", task: "Another look." }, { parks: true });
    expect((await c.post(`/api/sessions/${sid}/antigravity/allow`, { card: st.agyAsks[0].id, allow: false })).j).toEqual({ ok: true });
    st = await until("declined", () => state(), (x: any) => !x.busy && toolItems(x).at(-1)?.status === "done" && !x.agyAsks);
    expect(String(toolItems(st).at(-1).output)).toContain("did not allow this Antigravity run");
    await call({ action: "start", task: "Yet another look." }, { parks: true });
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "never mind" })).status).toBe(202);
    st = await until("left for the chat", () => state(), (x: any) => !x.busy && toolItems(x).some((t: any) => String(t.output).includes("wrote a message in the chat")));
    expect(fakeAgyRuns(hostHome).length).toBe(1);
  }, 60_000);

  test("resume: the same conversation (--conversation); stop: SIGINT, then it ends interrupted", async () => {
    await maskingOn(s);
    expect((await c.post("/api/antigravity/settings", { approveEachRun: false })).j.approval).toBe("changed");
    await approve();
    const out = await call({ action: "resume", id: first, task: "Now write the summary. [fake:slow]" });
    const rid = runId(out);
    expect(out).toContain(`going on with run ${first}'s conversation`);
    await until("agy started", () => fakeAgyRuns(hostHome).length, (n) => n === 2);
    expect(fakeAgyRuns(hostHome)[1]!.argv).toEqual(expect.arrayContaining(["--conversation", conversation]));
    // (Stage 9.5m) a running run's view grows: what changed since the revision it had
    const v1 = await until("a step", async () => (await c.get(`/api/sessions/${sid}/antigravity/${rid}/steps`)).j, (x: any) => x.steps?.length);
    const v2 = await until("more steps", async () => (await c.get(`/api/sessions/${sid}/antigravity/${rid}/steps?since=${v1.rev}&gen=${v1.gen}`)).j, (x: any) => x.steps.some((y: any) => /tick/.test(y.text ?? "")));
    expect([v2.fresh, v2.rev > v1.rev, v2.run.status]).toEqual([false, true, "running"]);
    expect(await call({ action: "resume", id: conversation, task: "Again." })).toContain("is still going");
    const stopped = await call({ action: "stop", id: rid });
    expect(stopped).toContain(`Stopped Antigravity run ${rid}`);
    const o = await call({ action: "output", id: rid, raw: true });
    expect(o).toContain("\"finished_reason\":\"interrupted\"");
    expect(sideOf(first).resumedAs).toBe(rid);
  }, 60_000);

  test("agy runs in another permission mode than the approved one: stopped at once, the agent told", async () => {
    await maskingOn(s);
    const out = await call({ action: "start", task: "Look. [fake:mode auto] [fake:slow]" });
    const rid = runId(out);
    const end = await endMessage(rid);
    const msg = end.items.find((i: any) => i.type === "background" && i.task === rid);
    expect(msg.text).toContain(`[background] Antigravity run ${rid} was stopped after `);
    expect(msg.text).toContain("piayn stopped it: Antigravity said it runs in permission mode “auto”, not the plan mode the owner approved");
    expect(sideOf(rid).stopped).toEqual({ mode: "auto" });
    await waitLog(s, `antigravity run ${rid} stopped: agy runs in mode auto`);
  }, 60_000);

  test("a restart cuts a run off: at the next start it goes on in the same conversation, one message, no card", async () => {
    await maskingOn(s);
    const out = await call({ action: "start", task: "A long job. [fake:slow]" });
    const rid = runId(out);
    await until("its conversation", () => existsSync(join(home, "data", "antigravity", sid, `${rid}.json`)) && sideOf(rid).conversation, (v) => !!v);
    const conv = sideOf(rid).conversation;
    const n = fakeAgyRuns(hostHome).length;
    await s.stop();
    await start();
    await until("the run went on", () => fakeAgyRuns(hostHome).length, (k) => k === n + 1);
    const next = fakeAgyRuns(hostHome)[n]!.argv;
    expect(next).toEqual(expect.arrayContaining(["--conversation", conv]));
    expect(next.at(-1)).toContain("The host restarted and cut off your previous turn.");
    const side = await until("the old run marked", () => sideOf(rid), (x: any) => x.lost?.told);
    expect(side.lost.as).toMatch(/^bg/);
    expect(sideOf(side.lost.as)).toMatchObject({ resumedFrom: rid, auto: 1, conversation: conv });
    // (Stage 10.6q) the message once, counted when its turn is over: the stub model answers "stub reply: <the message>",
    // an assistant item with the same words — a state read after that answer (a slow machine: macOS CI) counted 2
    const told = (i: any) => String(i.text ?? "").includes(`Antigravity run ${rid} was cut off`);
    const st = await until("one message", () => state(), (x: any) => !x.busy && (x.items ?? []).some((i: any) => i.type === "user" && String(i.text ?? "").includes(`Antigravity run ${rid} was cut off by a server restart; it goes on as run ${side.lost.as}`)));
    expect((st.items ?? []).filter((i: any) => told(i) && i.type !== "assistant").map((i: any) => i.type)).toEqual(["user"]);
    expect(st.agyAsks).toBeUndefined();
    await call({ action: "stop", id: side.lost.as });
  }, 90_000);

  test("the fourth restart resume in a row is left to the agent: no run, the message says how to resume", async () => {
    await maskingOn(s);
    const out = await call({ action: "start", task: "Another long job. [fake:slow]" });
    const rid = runId(out);
    await until("its conversation", () => existsSync(join(home, "data", "antigravity", sid, `${rid}.json`)) && sideOf(rid).conversation, (v) => !!v);
    const n = fakeAgyRuns(hostHome).length;
    await s.stop();
    const f = join(home, "data", "antigravity", sid, `${rid}.json`);
    writeFileSync(f, JSON.stringify({ ...sideOf(rid), auto: 3 }));
    await start();
    await until("the message", () => state(), (x: any) => (x.items ?? []).some((i: any) => String(i.text ?? "").includes(`Antigravity run ${rid} was cut off by a server restart; continue it with the antigravity tool: action resume, id ${rid}.`)));
    expect(sideOf(rid).lost).toMatchObject({ told: true });
    expect(sideOf(rid).lost.as).toBeUndefined();
    expect(fakeAgyRuns(hostHome).length).toBe(n);
  }, 90_000);

  test("a session deleted for good: its runs' sidecars go", async () => {
    const id = await newSession(c, { projectId: pid });
    await call({ action: "start", task: "Quick look." }, { id });
    const dir = join(home, "data", "antigravity", id);
    expect(readdirSync(dir).some((f) => f.endsWith(".json"))).toBe(true);
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect(existsSync(dir)).toBe(true); // (in the trash: kept)
    expect((await c.post(`/api/trash/${id}/purge`, {})).status).toBe(200);
    await until("its folder gone", () => existsSync(dir), (e) => !e);
  }, 60_000);
});
