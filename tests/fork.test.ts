// Fork from an answer (Stage 2.3e, agent.ts forkSession / forkPoint, POST /api/sessions/:id/fork {entryId, worktree?}):
// a new session of the same project whose history is the source's through that answer, titled "<title> (fork)", with
// meta.forkedFrom (rows: {sessionId, entryId}; /state: also the source's title and whether it is gone); the fork goes
// its own way (the source is unchanged); only a stored answer that called no tools can be forked (items say so:
// forkable). worktree: true gives the fork its own git worktree made from the source's folder (its worktree, else the
// root). Also the UI wiring (source checks) and i18n. Servers run with PIAYN_STUB=1 on 127.0.0.1 (random port) with a
// temp PIAYN_HOME and HOME. Run:
//   bun test tests/fork.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bwrapAvailable } from "../src/sandbox.ts";
import { forkTitle, summarize, TITLE_MAX, uploadOwner } from "../src/agent.ts";
import { I18N_LOCALES } from "../src/static.ts";

for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("../public/i18n.js");
require("../public/lib.js");
const I18N = (globalThis as any).PiaynI18n;
const UI = (globalThis as any).PiaynLib;
const withLocale = <T,>(l: string, f: () => T): T => { const prev = I18N.locale(); I18N.setLocale(l, { persist: false }); try { return f(); } finally { I18N.setLocale(prev, { persist: false }); } };

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-fork-")));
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

type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string): Promise<Srv> {
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1" })) if (v !== undefined) e[k] = v;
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
async function idleState(c: ReturnType<typeof client>, id: string): Promise<any> {
  let st: any = {};
  for (let i = 0; i < 300; i++) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    if (!st.busy && !(st.items ?? []).some((x: any) => x.queued)) return st;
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

describe("summarize: forkable answers", () => {
  const msg = (content: any[], stopReason = "stop") => ({ role: "assistant", content, stopReason, timestamp: 1 });
  test("the last text of a stored answer that called no tools; never a live one or one with tool calls", () => {
    const s = summarize({ entries: [
      { id: 1, kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] },
      { id: 2, kind: "pi.assistant", model: [msg([{ type: "text", text: "a" }, { type: "text", text: "b" }])] },
      { id: 3, kind: "pi.assistant", model: [msg([{ type: "text", text: "c" }, { type: "toolCall", id: "t1", name: "bash", arguments: {} }], "toolUse")] },
      { id: 4, kind: "pi.assistant", model: [msg([{ type: "text", text: "d" }], "error")] },
    ], docs: { "pi.live": { generation: { message: msg([{ type: "text", text: "live" }]) } } } });
    expect(answers(s).map((i: any) => [i.text, !!i.forkable])).toEqual([["a", false], ["b", true], ["c", false], ["d", true], ["live", false]]);
  });
  test("uploadOwner: the <id> of an attachment's stored path <prefix>/<id>/<name>, either prefix; nothing otherwise", () => {
    expect([uploadOwner({ name: "a.png", path: ".piayn/uploads/12/a.png" }), uploadOwner({ name: "a.png", path: "uploads/3/a.png" })]).toEqual([{ owner: "12" }, { owner: "3" }]);
    for (const a of [{ name: "a.png" }, { name: "a.png", path: "uploads/3/b.png" }, { name: "a.png", path: "uploads/x/a.png" }, { name: "a.png", path: 7 }, null]) expect(uploadOwner(a)).toEqual({});
  });
  test("forkTitle: masked, cut so the suffix fits, a stand-in for an untitled source", () => {
    expect(forkTitle("Fix the tests")).toBe("Fix the tests (fork)");
    expect(forkTitle("")).toBe("(untitled) (fork)");
    const long = forkTitle("x".repeat(200));
    expect(long.length).toBe(TITLE_MAX);
    expect(long.endsWith(" (fork)")).toBe(true);
  });
});

describe("POST /api/sessions/:id/fork", () => {
  const home = join(tmp, "home1");
  const P = join(tmp, "plain");
  let s: Srv, c: ReturnType<typeof client>, pid = "", src = "", fid = "";
  let first: any, second: any, tool: any;
  afterAll(async () => { await s?.stop(); });

  test("setup: a session with two answers and one that called a tool", async () => {
    mkdirSync(P, { recursive: true });
    s = await startServer(home);
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    expect(p.status).toBe(201);
    pid = p.j.project?.id ?? p.j.id;
    const r = await c.post("/api/sessions", { projectId: pid });
    src = String(r.j.id);
    await say(c, src, "first question");
    await say(c, src, "STUB_BASH:echo hi");
    const st = await say(c, src, "second question");
    const as = answers(st);
    first = as[0];
    second = as[as.length - 1];
    expect(first.forkable).toBe(true);
    expect(second.forkable).toBe(true);
    // the answer that called bash (its text, if it has one, is not forkable): its entry is the tool card's
    const t = st.items.find((i: any) => i.type === "tool");
    expect(t?.entryId).toBeGreaterThan(first.entryId);
    tool = t;
  }, 60000);

  test("refusals: bad entryId / worktree, another kind, an answer that called tools, an unknown entry or session", async () => {
    const before = (await c.get("/api/sessions")).j.sessions.length;
    let r = await c.post(`/api/sessions/${src}/fork`, {});
    expect([r.status, r.j.code]).toEqual([400, "bad_entry"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: "3" });
    expect([r.status, r.j.code]).toEqual([400, "bad_entry"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: first.entryId, worktree: "yes" });
    expect([r.status, r.j.code]).toEqual([400, "bad_worktree"]);
    const st = (await c.get(`/api/sessions/${src}/state`)).j;
    const userEntry = st.items.find((i: any) => i.type === "user").entryId;
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: userEntry });
    expect([r.status, r.j.code]).toEqual([400, "not_forkable"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: tool.entryId });
    expect([r.status, r.j.code]).toEqual([400, "not_forkable"]);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: 999999 });
    expect([r.status, r.j.code]).toEqual([404, "no_such_entry"]);
    r = await c.post(`/api/sessions/999999/fork`, { entryId: first.entryId });
    expect(r.status).toBe(404);
    // an entry of another session is not this one's
    const o = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const ost = await say(c, o, "other session");
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: answers(ost)[0].entryId });
    expect([r.status, r.j.code]).toEqual([404, "no_such_entry"]);
    expect((await c.get("/api/sessions")).j.sessions.length).toBe(before + 1); // only the other session
    // a plain worktree request on a folder that is no repository: refused before any fork exists
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: first.entryId, worktree: true });
    expect([r.status, r.j.code, r.j.params]).toEqual([400, "worktree_unavailable", { reason: "not_git" }]);
    expect((await c.get("/api/sessions")).j.sessions.length).toBe(before + 1);
  }, 60000);

  test("a fork at the first answer: same project, history through that answer, title, forkedFrom in row and state", async () => {
    const r = await c.post(`/api/sessions/${src}/fork`, { entryId: first.entryId });
    expect(r.status).toBe(201);
    fid = String(r.j.id);
    expect(fid).not.toBe(src);
    expect(r.j).toEqual({ id: fid, projectId: pid, forkedFrom: { sessionId: src, entryId: first.entryId } });
    const fst = await idleState(c, fid);
    expect(users(fst)).toEqual(["first question"]);
    expect(answers(fst).map((a: any) => a.text)).toEqual([first.text]);
    expect(fst.projectId).toBe(pid);
    const srcTitle = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === src).title;
    expect(fst.forkedFrom).toEqual({ sessionId: src, entryId: first.entryId, title: srcTitle, gone: false });
    const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === fid);
    expect(row.title).toBe(`${srcTitle} (fork)`);
    expect(row.forkedFrom).toEqual({ sessionId: src, entryId: first.entryId });
    expect(row.projectId).toBe(pid);
    expect(row.worktree).toBeUndefined();
    // the source's own row and state say nothing of forks
    expect((await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === src).forkedFrom).toBeUndefined();
    expect((await c.get(`/api/sessions/${src}/state`)).j.forkedFrom).toBeUndefined();
    expect(s.log()).toContain(`session ${fid} forked from session ${src} at entry ${first.entryId}`);
  }, 60000);

  test("the fork goes its own way: a message there leaves the source as it was (and keeps the fork's title)", async () => {
    const before = await idleState(c, src);
    const fst = await say(c, fid, "fork question");
    expect(users(fst)).toEqual(["first question", "fork question"]);
    expect(answers(fst).length).toBe(2);
    const after = await idleState(c, src);
    expect(after.items.length).toBe(before.items.length);
    expect(users(after)).toEqual(["first question", "STUB_BASH:echo hi", "second question"]);
    const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === fid);
    expect(row.title.endsWith(" (fork)")).toBe(true);
  }, 60000);

  test("a fork of a fork; a fork at the last answer; the lineage says when the source is gone", async () => {
    const fst = await idleState(c, fid);
    const a = answers(fst)[1];
    let r = await c.post(`/api/sessions/${fid}/fork`, { entryId: a.entryId });
    expect(r.status).toBe(201);
    const g = String(r.j.id);
    const gst = await idleState(c, g);
    expect(users(gst)).toEqual(["first question", "fork question"]);
    // an inherited entry (the source's first answer) can be forked from the fork too
    r = await c.post(`/api/sessions/${fid}/fork`, { entryId: first.entryId });
    expect(r.status).toBe(201);
    r = await c.post(`/api/sessions/${src}/fork`, { entryId: second.entryId });
    expect(r.status).toBe(201);
    const whole = await idleState(c, String(r.j.id));
    expect(users(whole)).toEqual(["first question", "STUB_BASH:echo hi", "second question"]);
    // the source deleted: the fork stays, its lineage says gone
    expect((await c.post(`/api/sessions/${fid}/delete`, {})).status).toBe(200);
    const gs = (await c.get(`/api/sessions/${g}/state`)).j;
    expect(gs.forkedFrom).toEqual({ sessionId: fid, entryId: a.entryId, title: "", gone: true });
    expect(users(gs)).toEqual(["first question", "fork question"]);
  }, 60000);

  test("images in a fork's inherited messages: owner in state, ?from=<ancestor> serves the source's file, nothing else", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const up = await c.post(`/api/sessions/${a}/uploads`, { name: "shot.png", data: PNG });
    expect([up.status, up.j.name]).toEqual([201, "shot.png"]);
    let r = await c.post(`/api/sessions/${a}/messages`, { text: "look", attachments: [{ name: "shot.png" }] });
    expect(r.status).toBe(202);
    const ast = await idleState(c, a);
    expect(ast.items.find((i: any) => i.type === "user").attachments[0]).toMatchObject({ name: "shot.png", image: true, owner: a });
    r = await c.post(`/api/sessions/${a}/fork`, { entryId: answers(ast)[0].entryId });
    expect(r.status).toBe(201);
    const f = String(r.j.id);
    const fst = await idleState(c, f);
    const att = fst.items.find((i: any) => i.type === "user").attachments[0];
    expect(att).toMatchObject({ name: "shot.png", owner: a });
    const img = (sid: string, q = "") => fetch(`${s.base}/api/sessions/${sid}/uploads/shot.png${q}`);
    // the URL the UI builds for it: the fork's route, from the source
    expect(UI.uploadUrl(f, att.name, att.owner)).toBe(`/api/sessions/${f}/uploads/shot.png?from=${a}`);
    let g = await img(f, `?from=${a}`);
    expect([g.status, g.headers.get("content-type")]).toEqual([200, "image/png"]);
    expect((await img(f)).status).toBe(404); // the fork's own folder has no such file
    // the fork's own upload of the same name is its own; ?from=<itself> is the same as none
    expect((await c.post(`/api/sessions/${f}/uploads`, { name: "shot.png", data: PNG })).j.name).toBe("shot.png");
    expect((await img(f)).status).toBe(200);
    expect((await img(f, `?from=${f}`)).status).toBe(200);
    // never a session it was not forked from: a sibling, its own fork (a child), a made-up or malformed id
    expect((await img(f, `?from=${src}`)).status).toBe(404);
    r = await c.post(`/api/sessions/${f}/fork`, { entryId: answers(fst)[0].entryId });
    const gf = String(r.j.id);
    expect((await img(a, `?from=${f}`)).status).toBe(404);
    for (const q of ["?from=999999", "?from=x", "?from=", "?from=../1"]) expect([q, (await img(f, q)).status]).toEqual([q, 404]);
    // a fork of the fork reaches the first source; the source deleted (its uploads are kept): still served
    expect((await idleState(c, gf)).items.find((i: any) => i.type === "user").attachments[0].owner).toBe(a);
    expect((await c.post(`/api/sessions/${a}/delete`, {})).status).toBe(200);
    expect((await img(gf, `?from=${a}`)).status).toBe(200);
    expect((await img(f, `?from=${a}`)).status).toBe(200);
  }, 60000);
});

describe.skipIf(!bwrapAvailable() || !hasGit)("forks with their own git worktree", () => {
  const home = join(tmp, "home2");
  const R = join(tmp, "repo");
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const wtPath = (id: string) => join(R, ".piayn", "worktrees", id);
  afterAll(async () => { await s?.stop(); });

  test("from a root session: the root's state; from a worktree session: that worktree's state (its own changes)", async () => {
    mkdirSync(R, { recursive: true });
    hostGit(R, "init", "-q");
    writeFileSync(join(R, "a.txt"), "one\n");
    hostGit(R, "add", "-A");
    hostGit(R, "commit", "-q", "-m", "init");
    writeFileSync(join(R, "a.txt"), "one\nroot change\n");
    s = await startServer(home);
    c = client(s.base);
    const pr = (await c.post("/api/projects", { path: R })).j;
    pid = pr.project?.id ?? pr.id;
    expect(pid).toBeTruthy();
    // a root session forked into a worktree
    const a = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const ast = await say(c, a, "hello");
    let r = await c.post(`/api/sessions/${a}/fork`, { entryId: answers(ast)[0].entryId, worktree: true });
    expect(r.status).toBe(201);
    const fa = String(r.j.id);
    expect(r.j.worktree).toEqual({ branch: `piayn/${fa}` });
    expect(r.j.forkedFrom).toEqual({ sessionId: a, entryId: answers(ast)[0].entryId });
    expect(readFileSync(join(wtPath(fa), "a.txt"), "utf8")).toBe("one\nroot change\n");
    const fst = await idleState(c, fa);
    expect(fst.worktree).toEqual({ branch: `piayn/${fa}` });
    expect(users(fst)).toEqual(["hello"]);
    expect(fst.items.filter((i: any) => i.type === "note").map((i: any) => i.code)).toEqual(["worktree_created"]);
    // the fork's tools work in its worktree
    const cwd = await say(c, fa, "STUB_CWD");
    expect(answers(cwd).at(-1).text).toContain(wtPath(fa));

    // a worktree session with its own change, forked: the fork's worktree starts from that worktree, not the root
    const b = String((await c.post("/api/sessions", { projectId: pid, worktree: true })).j.id);
    writeFileSync(join(wtPath(b), "a.txt"), "one\nworktree change\n");
    writeFileSync(join(wtPath(b), "new.txt"), "new in b\n");
    const bst = await say(c, b, "hi there");
    r = await c.post(`/api/sessions/${b}/fork`, { entryId: answers(bst)[0].entryId, worktree: true });
    expect(r.status).toBe(201);
    const fb = String(r.j.id);
    expect(readFileSync(join(wtPath(fb), "a.txt"), "utf8")).toBe("one\nworktree change\n");
    expect(readFileSync(join(wtPath(fb), "new.txt"), "utf8")).toBe("new in b\n");
    expect(hostGit(wtPath(fb), "rev-parse", "--abbrev-ref", "HEAD").trim()).toBe(`piayn/${fb}`);

    // without its own worktree, a fork of a worktree session works in the project root (no shared folder)
    r = await c.post(`/api/sessions/${b}/fork`, { entryId: answers(bst)[0].entryId });
    expect(r.status).toBe(201);
    expect(r.j.worktree).toBeUndefined();
    const plain = String(r.j.id);
    const pst = await say(c, plain, "STUB_CWD");
    expect(pst.worktree).toBeUndefined();
    expect(answers(pst).at(-1).text).toContain(`cwd=${R}`);
    expect(answers(pst).at(-1).text).not.toContain(".piayn/worktrees");
    expect(existsSync(wtPath(plain))).toBe(false);
  }, 120000);
});

describe("fork in the web UI (source checks of index.html / app.js / app.css; i18n)", () => {
  const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
  const app = readFileSync(join(ROOT, "public/app.js"), "utf8");
  const css = readFileSync(join(ROOT, "public/app.css"), "utf8");
  const fn = (name: string) => { const i = app.indexOf(`function ${name}(`); expect(i).toBeGreaterThan(-1); return app.slice(i, app.indexOf("\n}\n", i)); };

  test("index.html: the fork icon, the fork menu, the lineage line above the transcript", () => {
    expect(html).toContain('<symbol id="i-git-fork"');
    expect(html).toMatch(/<div id="fork-menu" class="menu fork-menu" role="menu"[^>]*hidden>/);
    expect(html).toMatch(/<section id="log" class="log view-chat"><div id="forked" class="col forked" hidden>/);
    expect(css).toContain(".forked{");
    expect(css).toContain(".s-fork{");
  });

  test("app.js: the answer's Fork button only on forkable answers; the menu posts and opens the fork; lineage", () => {
    const fill = fn("fillAnswer");
    expect(fill).toContain("item.forkable");
    expect(fill).toContain('t("fork.action")');
    const post = fn("forkFrom");
    for (const x of ["`/api/sessions/${sid}/fork`", "entryId", "worktree: true", 'err.code !== "worktree_unavailable"', "openSession(r.id", "refreshSessions()"]) expect(post).toContain(x);
    expect(fn("openForkMenu")).toContain('setAttribute("role", "menuitemcheckbox")');
    expect(fn("sessionRow")).toContain('icon("git-fork", "s-fork")');
    const lin = fn("syncForked");
    for (const x of ['t("fork.from"', "a.href = `#${f.sessionId}`"]) expect(lin).toContain(x);
    expect(fn("render")).toContain("syncForked(state)");
    // the lineage of a source that left the lists is asked again (not the POST answer's or an old /state title);
    // a failed lookup is asked again later
    expect(post).not.toContain("title:");
    expect(lin).toContain("cached.asked || cached.gone");
    expect(fn("refreshSessions")).toContain("renderSessions();\n  syncForked();");
    const look = fn("lookupLineage");
    expect(look).toContain("asked: true");
    expect(look).toContain("() => { lineageAsked.delete(id); }");
    // the answer's bar stays while its fork menu is open (focus and pointer are in the menu)
    expect(css).toContain('.answer-actions:has([aria-expanded="true"]){ opacity:1; }');
  });

  test("keys in every locale; texts", () => {
    const keys = ["fork.action", "fork.menu", "fork.here", "fork.worktree", "fork.worktreeHint", "fork.from", "fork.fromGone", "fork.rowTitle", "fork.failed", "fork.fallback", "err.not_forkable", "err.no_such_entry", "err.bad_entry"];
    for (const l of I18N_LOCALES) withLocale(l, () => { for (const k of keys) expect([l, k, I18N.has(k)]).toEqual([l, k, true]); });
    expect(withLocale("en", () => I18N.t("fork.from", { title: "Fix it" }))).toBe("Forked from “Fix it”");
    expect(withLocale("en", () => UI.requestErrorText("not_forkable", "x"))).toBe("Only an answer that called no tools can be forked");
  });
});
