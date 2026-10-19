// Send a message again in a new session (Stage 2.3f, agent.ts resendPoint / resendText / branchSession / resendFork,
// POST /api/sessions/:id/resend {entryId, text?, model?, worktree?, requestId?}): the new session forks just before one
// of this session's user messages (none of the history when it was the first) and is sent it, edited or as stored,
// to this session's model or another one; Retry on an answer's error / cut-off note resends the user message before
// that answer. Everything is checked before the fork exists; a repeated requestId finds its fork (one send); the
// source is unchanged. Also the UI wiring (source checks) and i18n. Servers run with PIAYN_STUB=1
// PIAYN_STUB_PROVIDERS=1 (stub-key configured from its env key) on 127.0.0.1 (random port) with a temp PIAYN_HOME and
// HOME. Run:
//   bun test tests/resend.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bwrapAvailable } from "../src/sandbox.ts";
import { forkTitle, InputRejected, resendText, summarize, TITLE_MAX } from "../src/agent.ts";
import { setTokenHashSource } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = (globalThis as any).PiaynLib;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-resend-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const hasGit = !!Bun.which("git");
const hostGit = (cwd: string, ...args: string[]) => {
  const r = Bun.spawnSync(["git", "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "init.defaultBranch=main", ...args], { cwd, env: { ...process.env, HOME: testHome, GIT_CONFIG_NOSYSTEM: "1" } });
  if (r.exitCode !== 0) throw new Error(`git ${args.join(" ")}: ${r.stderr.toString()}`);
  return r.stdout.toString();
};
const STUB_KEY = `stub-env-key-${crypto.randomUUID().replace(/-/g, "")}`;

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: STUB_KEY })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([process.execPath, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port)], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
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
const J = { "content-type": "application/json" };
function client(base: string) {
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}${path}`, init);
    const t = await r.text();
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j, t };
  };
  return {
    get: (path: string) => call(path),
    post: (path: string, body: unknown) => call(path, { method: "POST", headers: { origin: base, ...J }, body: JSON.stringify(body) }),
  };
}
async function idleState(c: ReturnType<typeof client>, id: string, want = 0): Promise<any> {
  let st: any = {};
  for (let i = 0; i < 300; i++) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    const n = (st.items ?? []).filter((x: any) => x.type === "assistant").length;
    if (!st.busy && !(st.items ?? []).some((x: any) => x.queued) && n >= want) return st;
    await Bun.sleep(50);
  }
  throw new Error(`session did not settle: ${JSON.stringify(st).slice(-500)}`);
}
async function say(c: ReturnType<typeof client>, id: string, text: string) {
  const r = await c.post(`/api/sessions/${id}/messages`, { text });
  expect([r.status, r.t]).toEqual([202, r.t]);
  return idleState(c, id);
}
const answers = (s: any) => s.items.filter((i: any) => i.type === "assistant");
const users = (s: any) => s.items.filter((i: any) => i.type === "user").map((i: any) => i.text);
const userItems = (s: any) => s.items.filter((i: any) => i.type === "user");

describe("resend helpers", () => {
  const point = (text: string, attachments: any[] = []) => ({ entryId: 3, at: 2, text, attachments });
  test("resendText: absent or unchanged (as shown, ends trimmed) -> the stored text; an edit; refusals", () => {
    expect(resendText(point("fix it"), undefined)).toEqual({ text: "fix it", edited: false });
    expect(resendText(point("fix it"), "  fix it \n")).toEqual({ text: "fix it", edited: false });
    expect(resendText(point("fix it"), "fix it now")).toEqual({ text: "fix it now", edited: true });
    expect(() => resendText(point("fix it"), 5)).toThrow("text must be text");
    let e: any;
    try { resendText(point("fix it"), "   "); } catch (x) { e = x; }
    expect([e?.code, e?.status]).toEqual(["text_required", 400]);
    // attachments alone may go without text
    expect(resendText(point("fix it", [{ name: "a.png", display: "a.png" }]), "")).toEqual({ text: "", edited: true });
  });
  test("resendText: an edit sendMessage would refuse (past the secret scan's budget) is refused before any fork", () => {
    const huge = "A".repeat(1_600_000); // a stored login token: every 43-char window is hashed, more than the budget
    setTokenHashSource(() => new Uint8Array(32));
    try {
      let e: any;
      try { resendText(point("fix it"), huge); } catch (x) { e = x; }
      expect(e instanceof InputRejected).toBe(true);
      expect(e.code).toBe("input_unscannable");
    } finally { setTokenHashSource(undefined); }
    expect(resendText(point("fix it"), huge).edited).toBe(true); // no token stored: no scan, nothing refused
  });
  test("forkTitle takes the resend suffixes, cut to TITLE_MAX", () => {
    expect(forkTitle("Fix the tests", " (edit)")).toBe("Fix the tests (edit)");
    expect(forkTitle("", " (retry)")).toBe("(untitled) (retry)");
    expect(forkTitle("x".repeat(200), " (retry)").length).toBe(TITLE_MAX);
  });
  test("summarize: a stored answer's model_error and cut_off notes are retryable; Stopped, resumed and live ones are not", () => {
    const msg = (content: any[], stopReason: string, extra = {}) => ({ role: "assistant", content, stopReason, timestamp: 1, ...extra });
    const s = summarize({ entries: [
      { id: 1, kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] },
      { id: 2, kind: "pi.assistant", model: [msg([], "error", { errorMessage: "boom" })] },
      { id: 3, kind: "pi.assistant", model: [msg([{ type: "text", text: "partial" }], "aborted")] },
      { id: 4, kind: "pi.assistant", byTaskId: 9, model: [msg([{ type: "text", text: "stopped" }], "aborted")] },
    ], docs: { "pi.live": { generation: { message: msg([], "error", { errorMessage: "live" }) } } } }, { stopped: new Set([9]) });
    const notes = s.items.filter((i: any) => i.type === "note").map((i: any) => [i.code, i.entryId ?? null, !!i.retryable]);
    expect(notes).toEqual([["model_error", 2, true], ["cut_off", 3, true], ["aborted", 4, false], ["model_error", null, false]]);
  });
});

describe("POST /api/sessions/:id/resend", () => {
  const home = join(tmp, "home1");
  const P = join(tmp, "plain");
  let s: Srv, c: ReturnType<typeof client>, pid = "", src = "";
  let st0: any;
  afterAll(async () => { await s?.stop(); });
  const sessionsCount = async () => (await c.get("/api/sessions")).j.sessions.length;

  test("setup: a session with three messages (one calls a tool)", async () => {
    mkdirSync(P, { recursive: true });
    s = await startServer(home);
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    src = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await say(c, src, "first question");
    await say(c, src, "STUB_BASH:echo hi");
    st0 = await say(c, src, "second question");
    expect(users(st0)).toEqual(["first question", "STUB_BASH:echo hi", "second question"]);
    expect(userItems(st0).every((u: any) => typeof u.entryId === "number")).toBe(true);
  }, 60000);

  test("refusals, all before any session exists", async () => {
    const before = await sessionsCount();
    const u = userItems(st0);
    const tool = st0.items.find((i: any) => i.type === "tool");
    const cases: [any, number, string][] = [
      [{}, 400, "bad_entry"],
      [{ entryId: "3" }, 400, "bad_entry"],
      [{ entryId: 999999 }, 404, "no_such_entry"],
      [{ entryId: u[0].entryId, worktree: "yes" }, 400, "bad_worktree"],
      [{ entryId: u[0].entryId, text: 7 }, 400, "bad_text"],
      [{ entryId: u[0].entryId, text: "  " }, 400, "text_required"],
      [{ entryId: u[0].entryId, requestId: "" }, 400, "bad_request_id"],
      [{ entryId: u[0].entryId, requestId: "x".repeat(101) }, 400, "bad_request_id"],
      [{ entryId: u[0].entryId, model: "stub-key" }, 400, "unknown_model"],
      [{ entryId: u[0].entryId, model: { provider: "stub-key", modelId: "nope" } }, 400, "unknown_model"],
      [{ entryId: u[0].entryId, model: { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "huge" } }, 400, "bad_thinking"],
      [{ entryId: u[0].entryId, model: { provider: "stub-device", modelId: "stub-device-model" } }, 409, "provider_unconfigured"],
      [{ entryId: u[0].entryId, worktree: true }, 400, "worktree_unavailable"],
    ];
    for (const [body, status, code] of cases) {
      const r = await c.post(`/api/sessions/${src}/resend`, body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), status, code]);
    }
    // a tool result is not a message of the user's
    const r = await c.post(`/api/sessions/${src}/resend`, { entryId: tool.resultEntryId });
    expect([r.status, r.j.code]).toEqual([400, "not_resendable"]);
    expect((await c.post(`/api/sessions/999999/resend`, { entryId: u[0].entryId })).status).toBe(404);
    const big = await c.post(`/api/sessions/${src}/resend`, { entryId: u[0].entryId, text: "x".repeat(200_001) });
    expect([big.status, big.j.code]).toEqual([413, "message_too_large"]);
    expect(await sessionsCount()).toBe(before);
  }, 60000);

  test("edit: forks just before the message and sends the edited text; title, lineage; the source is unchanged", async () => {
    const u = userItems(st0);
    const r = await c.post(`/api/sessions/${src}/resend`, { entryId: u[2].entryId, text: "second question, edited" });
    expect(r.status).toBe(201);
    const fid = String(r.j.id);
    expect(r.j).toMatchObject({ id: fid, projectId: pid, edited: true, images: { sent: 0, skipped: 0 } });
    expect(r.j.forkedFrom.sessionId).toBe(src);
    expect(r.j.forkedFrom.entryId).toBeLessThan(u[2].entryId);
    expect(r.j.forkedFrom.entryId).toBeGreaterThan(u[1].entryId);
    const fst = await idleState(c, fid, 3);
    expect(users(fst)).toEqual(["first question", "STUB_BASH:echo hi", "second question, edited"]);
    expect(answers(fst).at(-1).text).toContain("second question, edited");
    const rows = (await c.get("/api/sessions")).j.sessions;
    const srcTitle = rows.find((x: any) => x.id === src).title;
    expect(rows.find((x: any) => x.id === fid).title).toBe(`${srcTitle} (edit)`);
    expect(rows.find((x: any) => x.id === fid).forkedFrom).toEqual(r.j.forkedFrom);
    expect(fst.forkedFrom).toMatchObject({ sessionId: src, title: srcTitle, gone: false });
    const after = await idleState(c, src);
    expect(after.items.length).toBe(st0.items.length);
    expect(users(after)).toEqual(users(st0));
    expect(s.log()).toContain(`session ${fid} resends message ${u[2].entryId} of session ${src} (edited)`);
  }, 60000);

  test("resend of the first message: a new session with none of the history; unchanged text is not an edit", async () => {
    const u = userItems(st0);
    const r = await c.post(`/api/sessions/${src}/resend`, { entryId: u[0].entryId, text: "first question" });
    expect(r.status).toBe(201);
    expect(r.j.edited).toBe(false);
    expect(r.j.forkedFrom).toEqual({ sessionId: src, entryId: 0 });
    const fid = String(r.j.id);
    const fst = await idleState(c, fid, 1);
    expect(users(fst)).toEqual(["first question"]);
    expect(answers(fst).length).toBe(1);
    expect(fst.projectId).toBe(pid);
    expect((await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === fid).title.endsWith(" (retry)")).toBe(true);
  }, 60000);

  test("another model: the fork's own model answers; the source keeps its own", async () => {
    const u = userItems(st0);
    const r = await c.post(`/api/sessions/${src}/resend`, { entryId: u[2].entryId, model: { provider: "stub-key", modelId: "stub-key-model" } });
    expect(r.status).toBe(201);
    expect(r.j.model).toEqual({ provider: "stub-key", modelId: "stub-key-model" });
    const fid = String(r.j.id);
    const fst = await idleState(c, fid, 3);
    expect(answers(fst).at(-1).text).toBe("stub-key reply: second question");
    const fm = (await c.get(`/api/sessions/${fid}/model`)).j;
    expect([fm.modelSet, fm.model]).toEqual([true, { provider: "stub-key", modelId: "stub-key-model" }]);
    const sm = (await c.get(`/api/sessions/${src}/model`)).j;
    expect(sm.modelSet).toBe(false);
    expect(sm.model.provider).not.toBe("stub-key");
  }, 60000);

  test("Retry from an answer: the user message before it is sent again", async () => {
    const st = await idleState(c, src);
    const a = answers(st).at(-1); // the answer to "second question"
    const r = await c.post(`/api/sessions/${src}/resend`, { entryId: a.entryId });
    expect(r.status).toBe(201);
    const fst = await idleState(c, String(r.j.id), 3);
    expect(users(fst)).toEqual(["first question", "STUB_BASH:echo hi", "second question"]);
    expect(r.j.forkedFrom.entryId).toBeLessThan(userItems(st)[2].entryId);
  }, 60000);

  test("idempotent: the same requestId twice gives the same fork with one message; another id a new fork", async () => {
    const u = userItems(st0);
    const body = { entryId: u[1].entryId, text: "STUB_BASH:echo again", requestId: "resend:abc" };
    const before = await sessionsCount();
    const r1 = await c.post(`/api/sessions/${src}/resend`, body);
    expect(r1.status).toBe(201);
    const r2 = await c.post(`/api/sessions/${src}/resend`, body);
    expect([r2.status, r2.j.id]).toEqual([200, r1.j.id]);
    expect(await sessionsCount()).toBe(before + 1);
    const fst = await idleState(c, String(r1.j.id), 2);
    expect(users(fst)).toEqual(["first question", "STUB_BASH:echo again"]);
    const r3 = await c.post(`/api/sessions/${src}/resend`, { ...body, requestId: "resend:def" });
    expect(r3.status).toBe(201);
    expect(r3.j.id).not.toBe(r1.j.id);
  }, 60000);

  test("idempotent under overlap: the same requestId sent twice at once makes one fork, sent once", async () => {
    const u = userItems(st0);
    const body = { entryId: u[1].entryId, text: "STUB_BASH:echo twice", requestId: "resend:both" };
    const before = await sessionsCount();
    const rs = await Promise.all([1, 2, 3].map(() => c.post(`/api/sessions/${src}/resend`, body)));
    expect(rs.map((r) => r.status).sort()).toEqual([200, 200, 201]);
    expect(new Set(rs.map((r) => r.j.id)).size).toBe(1);
    expect(await sessionsCount()).toBe(before + 1);
    const fst = await idleState(c, String(rs[0].j.id), 2);
    expect(users(fst)).toEqual(["first question", "STUB_BASH:echo twice"]);
  }, 60000);

  test("attachments go again (re-read from the sending session's folder); a fork's inherited message too", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${a}/uploads`, { name: "shot.png", data: PNG })).status).toBe(201);
    expect((await c.post(`/api/sessions/${a}/messages`, { text: "look", attachments: [{ name: "shot.png" }] })).status).toBe(202);
    const ast = await idleState(c, a, 1);
    const ua = userItems(ast)[0];
    let r = await c.post(`/api/sessions/${a}/resend`, { entryId: ua.entryId, text: "look again" });
    expect(r.status).toBe(201);
    const f = String(r.j.id);
    const fst = await idleState(c, f, 1);
    expect(userItems(fst)[0]).toMatchObject({ text: "look again", attachments: [{ name: "shot.png", image: true, owner: a }] });
    // from the fork, its (inherited) message again: still the first session's file
    const g = await c.post(`/api/sessions/${f}/fork`, { entryId: answers(fst)[0].entryId });
    expect(g.status).toBe(201);
    const gst = await idleState(c, String(g.j.id), 1);
    r = await c.post(`/api/sessions/${g.j.id}/resend`, { entryId: userItems(gst)[0].entryId });
    expect(r.status).toBe(201);
    const hst = await idleState(c, String(r.j.id), 1);
    expect(userItems(hst)[0].attachments[0]).toMatchObject({ name: "shot.png", owner: a });
  }, 60000);
});

describe.skipIf(!bwrapAvailable() || !hasGit)("resend with its own git worktree", () => {
  const home = join(tmp, "home2");
  const R = join(tmp, "repo");
  let s: Srv;
  afterAll(async () => { await s?.stop(); });
  test("worktree: true gives the new session its own worktree; a repeat keeps it", async () => {
    mkdirSync(R, { recursive: true });
    hostGit(R, "init", "-q");
    writeFileSync(join(R, "a.txt"), "one\n");
    hostGit(R, "add", "-A");
    hostGit(R, "commit", "-q", "-m", "init");
    s = await startServer(home);
    const c = client(s.base);
    const pr = (await c.post("/api/projects", { path: R })).j;
    const pid = pr.project?.id ?? pr.id;
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await say(c, a, "hello");
    const ast = await say(c, a, "STUB_CWD");
    const body = { entryId: userItems(ast)[1].entryId, worktree: true, requestId: "wt-1" };
    const r = await c.post(`/api/sessions/${a}/resend`, body);
    expect(r.status).toBe(201);
    const f = String(r.j.id);
    expect(r.j.worktree).toEqual({ branch: `piayn/${f}` });
    const fst = await idleState(c, f, 2);
    expect(answers(fst).at(-1).text).toContain(join(R, ".piayn", "worktrees", f));
    const again = await c.post(`/api/sessions/${a}/resend`, body);
    expect([again.status, again.j.id, again.j.worktree]).toEqual([200, f, { branch: `piayn/${f}` }]);
    // overlapping repeats while the worktree is being made: one fork, one worktree
    const count = async () => (await c.get("/api/sessions")).j.sessions.length;
    const before = await count();
    const both = { ...body, requestId: "wt-2" };
    const rs = await Promise.all([c.post(`/api/sessions/${a}/resend`, both), c.post(`/api/sessions/${a}/resend`, both)]);
    expect(rs.map((r) => r.status).sort()).toEqual([200, 201]);
    expect(rs[0].j.id).toBe(rs[1].j.id);
    expect(rs[0].j.worktree).toEqual({ branch: `piayn/${rs[0].j.id}` });
    expect(rs[1].j.worktree).toEqual(rs[0].j.worktree);
    expect(await count()).toBe(before + 1);
    expect(hostGit(R, "branch", "--list", "piayn/*").trim().split("\n").length).toBe(2);
  }, 120000);
});

describe("resend in the web UI (source checks of index.html / app.js / app.css; i18n)", () => {
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("app.js: user messages and retryable notes get the actions; the menu and the editor post /resend", () => {
    const fill = fn("fillItem");
    for (const x of ["user-actions", "msg-resend", "msg-edit", "item.retryable", "note-retry"]) expect(fill).toContain(x);
    const post = fn("resendFrom");
    for (const x of ["`/api/sessions/${sid}/resend`", "requestId", 'err.code !== "worktree_unavailable"', "openSession(id)", "refreshSessions()", "sessionForks[id]"]) expect(post).toContain(x);
    const menu = fn("openResendMenu");
    for (const x of ['item("models"', "menuitemcheckbox", "chipRef().pinned", "forkWorktree = ownWorktree"]) expect(menu).toContain(x);
    const edit = fn("editAndResend");
    for (const x of ["openCtxDialog(", 'option: { label: () => t("fork.worktree"), hint: () => t("fork.worktreeHint"), checked: ownWorktree }', "submit: async (value, worktree)", "{ entryId, text: value }, worktree)"]) expect(edit).toContain(x);
    // #ctx-dialog's option: shown only when the opener gives one; its state goes to submit
    expect(fn("renderCtxDialog")).toContain('$("cx-opt").hidden = !o.option;');
    expect(fn("openCtxDialog")).toContain('$("cx-opt-box").checked = !!(o.option && o.option.checked);');
    expect(app).toContain('mine.o.submit(value, $("cx-opt-box").checked)');
    const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
    expect(html).toContain('<label id="cx-opt" class="cx-opt" hidden><input id="cx-opt-box" type="checkbox"><span id="cx-opt-text"></span></label>');
    expect(css).toContain(".cx-opt[hidden]{ display:none; }");
    expect(css).toContain(".user-actions{");
    expect(css).toContain(".note-retry{");
  });

  test("keys in every locale; texts", () => {
    const keys = ["resend.edit", "resend.editTitle", "resend.editLead", "resend.editSend", "resend.action", "resend.menu", "resend.same", "resend.other", "resend.retry", "resend.retryMenu", "resend.sameRetry", "resend.failed", "resend.fallback", "resend.opened", "err.not_resendable", "err.text_masked", "err.bad_request_id"];
    for (const l of I18N_LOCALES) withLocale(l, () => { for (const k of keys) expect([l, k, I18N.has(k)]).toEqual([l, k, true]); });
    expect(withLocale("en", () => UI.requestErrorText("not_resendable", "x"))).toBe("Only one of your messages can be sent again");
  });
});
