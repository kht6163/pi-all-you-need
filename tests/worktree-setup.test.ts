// A new worktree's setup command (Stage 10.3b, D487; design .wt/notes/10.3/design/03-security.md §2, the owner's answer
// 2): only the command in the project's settings runs (never a request's text, never the repository's conductor.json /
// .cursor/worktrees.json), in the new worktree as "!" would, before the first message (which waits for it); its outcome
// is a command entry (origin setup); a failure or a stop keeps the session; a delete stops it; event: worktree's step and
// /state's worktreeStep. (Stage 10.3f) Its env (PIAYN_ROOT_PATH, PIAYN_WORKTREE_PATH, PIAYN_SESSION_ID, PIAYN_BRANCH), a
// fork's worktree's too, the note a restart that cut it short leaves, and the fetch and copy steps' events.
// Run: bun test tests/worktree-setup.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { poll } from "./helpers/poll.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, pollState, sseEvents, type Client } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-wtsetup-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const g = hostGitFor(testHome, { trim: true });
const P = join(tmp, "proj"), MARK = join(tmp, "marks");
const wtPath = (id: string) => join(P, ".piayn", "worktrees", id);
let s: Srv, c: Client, pid = "";
const setup = async (v: unknown) => expect((await c.post(`/api/projects/${pid}/worktree`, { setup: v })).status).toBe(200);
const settled = (id: string, what: (st: any) => any) => pollState(c, id, (st) => !st.busy && !st.worktreePending && what(st) && st, { ms: 20_000, every: 50, what: "the session settled" });

beforeAll(async () => {
  mkdirSync(P, { recursive: true });
  mkdirSync(MARK, { recursive: true });
  g(P, ["init", "-q"]);
  writeFileSync(join(P, "a.txt"), "one\n");
  // the repository's own setup files (other tools'): never run
  mkdirSync(join(P, ".cursor"), { recursive: true });
  writeFileSync(join(P, ".cursor", "worktrees.json"), JSON.stringify({ "setup-worktree": [`touch ${join(MARK, "cursor")}`] }));
  writeFileSync(join(P, "conductor.json"), JSON.stringify({ scripts: { setup: `touch ${join(MARK, "conductor")}` } }));
  g(P, ["add", "-A"]);
  g(P, ["commit", "-q", "-m", "init"]);
  s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
  c = client(s.base);
  pid = (await c.post("/api/projects", { path: P })).j.id;
}, 60_000);
afterAll(async () => { await s?.stop(); });

describe("a new worktree's setup command (Stage 10.3b, D487)", () => {
  test("none set: nothing runs (not the repository's files either); a request's text or setup: true without one is refused", async () => {
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect([r.status, r.j.setup]).toEqual([201, undefined]);
    expect([existsSync(join(MARK, "cursor")), existsSync(join(MARK, "conductor"))]).toEqual([false, false]);
    for (const [body, reason] of [[{ setup: "echo hi" }, "bad_setup"], [{ setup: true }, "no_setup"], [{ setup: { command: "x" } }, "bad_setup"]] as const) {
      const b = await c.post("/api/sessions", { projectId: pid, worktree: true, ...body });
      expect([body, b.status, b.j.code, b.j.params]).toEqual([body, 400, "bad_worktree", { reason }]);
    }
  }, 30_000);

  test("runs in the new worktree before the first message, which waits for it; its entry; the step on /state and the event", async () => {
    await setup({ command: 'sleep 1; pwd > setup-ran.txt; echo "set up"' });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    expect([r.status, r.j.worktreePending]).toEqual([201, true]);
    const id = r.j.id;
    const st0 = await pollState(c, id, (st) => st.worktreeStep === "setup" && st, { ms: 10_000, every: 20, what: "the setup step" });
    expect(st0.shell?.running?.command).toContain("setup-ran.txt");
    expect(st0.shell?.running?.origin).toBe("setup"); // (Stage 10.4a: the running bar says "Setup command")
    expect((await c.post(`/api/sessions/${id}/messages`, { text: "hello" })).status).toBe(202);
    const st = await settled(id, (x) => x.items?.some((i: any) => i.type === "assistant"));
    expect(readFileSync(join(wtPath(id), "setup-ran.txt"), "utf8").trim()).toBe(wtPath(id));
    const kinds = st.items.map((i: any) => i.type);
    const sh = st.items.find((i: any) => i.type === "shell");
    expect(sh).toMatchObject({ status: "done", code: 0, origin: "setup", context: true });
    expect(sh.output).toContain("set up");
    expect(kinds.indexOf("shell")).toBeLessThan(kinds.indexOf("user"));
    expect(st.worktreeStep).toBeUndefined();
  }, 30_000);

  test("a failure keeps the session (the answer's setup); setup: false skips it", async () => {
    await setup({ command: "echo nope; exit 3" });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect([r.status, r.j.setup]).toEqual([201, { status: "done", code: 3 }]);
    const st = await settled(r.j.id, (x) => x.items?.some((i: any) => i.type === "shell"));
    expect(st.worktree.branch).toBe(`piayn/${r.j.id}`);
    const off = await c.post("/api/sessions", { projectId: pid, worktree: true, setup: false });
    expect([off.status, off.j.setup]).toEqual([201, undefined]);
  }, 30_000);

  test("stopped by /shell/stop; a delete stops it first", async () => {
    await setup({ command: "sleep 30" });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    await pollState(c, r.j.id, (st) => st.shell?.running && st, { ms: 10_000, every: 20, what: "the setup command running" });
    expect((await c.post(`/api/sessions/${r.j.id}/shell/stop`, {})).j.stopped).toBe(true);
    const st = await settled(r.j.id, (x) => x.items?.some((i: any) => i.type === "shell"));
    expect(st.items.find((i: any) => i.type === "shell")).toMatchObject({ status: "stopped", origin: "setup" });
    const d = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    await pollState(c, d.j.id, (st) => st.shell?.running && st, { ms: 10_000, every: 20, what: "the setup command running" });
    const t0 = Date.now();
    expect((await c.post(`/api/sessions/${d.j.id}/delete`, {})).status).toBe(200);
    expect(Date.now() - t0).toBeLessThan(10_000);
    await setup(null);
  }, 40_000);

  // (Stage 10.6au) the make attaches the worktree (piayn/<id>), names its branch, then runs the command: until it ends the
  // list row and /state say it is being made, never the branch (a page's list refresh then would end the pill's
  // "Preparing" and show a name that is not the last; macOS run 48047528393 showed piayn/<id> with the command running)
  test("while it runs the row and /state say the worktree is being made, not its branch; the asked name once it ended", async () => {
    const gate = join(MARK, "gate-made");
    await setup({ command: `i=0; while [ ! -e ${JSON.stringify(gate)} ] && [ $i -lt 1500 ]; do sleep 0.02; i=$((i+1)); done` });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true, branch: "fx/made" });
    expect([r.status, r.j.worktreePending]).toEqual([201, true]);
    const id = String(r.j.id);
    try {
      const st = await pollState(c, id, (x) => x.worktreeStep === "setup" && x.shell?.running && x, { ms: 10_000, every: 20, what: "the setup command running" });
      const row = (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === id);
      expect([st.worktreePending, st.worktree, row?.worktreePending, row?.worktree]).toEqual([true, undefined, true, undefined]);
    } finally { writeFileSync(gate, ""); }
    const done = await settled(id, (x) => x.worktree);
    expect([done.worktree, (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === id)?.worktree]).toEqual([{ branch: "fx/made" }, { branch: "fx/made" }]);
    await setup(null);
  }, 40_000);
});

describe("(Stage 10.3f) its env, a fork's, a restart's note, the steps", () => {
  const ENV_CMD = 'printf "%s\\n" "$PIAYN_ROOT_PATH" "$PIAYN_WORKTREE_PATH" "$PIAYN_SESSION_ID" "$PIAYN_BRANCH" > env.txt';
  const envOf = (id: string) => readFileSync(join(wtPath(id), "env.txt"), "utf8").split("\n").slice(0, 4);

  test("its env: the project's root, the worktree, the session and its branch (as renamed)", async () => {
    await setup({ command: ENV_CMD });
    expect((await c.post(`/api/projects/${pid}/worktree`, { branchPrefix: "wt/" })).status).toBe(200);
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect([r.status, r.j.setup]).toEqual([201, { status: "done", code: 0 }]);
    expect(envOf(r.j.id)).toEqual([P, wtPath(r.j.id), String(r.j.id), `wt/${r.j.id}`]);
    expect((await c.post(`/api/projects/${pid}/worktree`, { branchPrefix: null })).status).toBe(200);
  }, 30_000);

  test("a fork's worktree runs it too (setup: false skips it; text refused)", async () => {
    const src = (await c.post("/api/sessions", { projectId: pid, worktree: false })).j.id;
    expect((await c.post(`/api/sessions/${src}/messages`, { text: "hello" })).status).toBe(202);
    const st = await settled(src, (x) => x.items?.some((i: any) => i.type === "assistant" && i.forkable));
    const entryId = st.items.find((i: any) => i.type === "assistant" && i.forkable).entryId;
    const f = await c.post(`/api/sessions/${src}/fork`, { entryId, worktree: true });
    expect([f.status, f.j.setup]).toEqual([201, { status: "done", code: 0 }]);
    expect(envOf(f.j.id)).toEqual([P, wtPath(f.j.id), String(f.j.id), `piayn/${f.j.id}`]);
    const fst = await settled(f.j.id, (x) => x.items?.some((i: any) => i.type === "shell"));
    expect(fst.items.find((i: any) => i.type === "shell")).toMatchObject({ status: "done", origin: "setup" });
    const off = await c.post(`/api/sessions/${src}/fork`, { entryId, worktree: true, setup: false });
    expect([off.status, off.j.setup, existsSync(join(wtPath(off.j.id), "env.txt"))]).toEqual([201, undefined, false]);
    const bad = await c.post(`/api/sessions/${src}/fork`, { entryId, worktree: true, setup: "echo hi" });
    expect([bad.status, bad.j.code, bad.j.params]).toEqual([400, "bad_worktree", { reason: "bad_setup" }]);
    await setup(null);
  }, 40_000);

  test("the fetch and copy steps: event: worktree says each, then how it ended", async () => {
    const O = join(tmp, "origin.git");
    g(tmp, ["init", "-q", "--bare", O]);
    writeFileSync(join(P, ".gitignore"), ".env\nenv.txt\nsetup-ran.txt\n");
    g(P, ["add", ".gitignore"]);
    g(P, ["commit", "-q", "-m", "ignore"]);
    g(P, ["remote", "add", "origin", O]);
    g(P, ["push", "-q", "origin", "HEAD:refs/heads/main"]);
    g(P, ["fetch", "-q", "origin"]);
    writeFileSync(join(P, ".env"), "A=1\n");
    const list = await sseEvents(`${s.base}/api/sessions/events`);
    try {
      const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true, base: { ref: "refs/remotes/origin/main" }, fetch: true, copy: true });
      expect(r.status).toBe(201);
      const id = r.j.id;
      const mine = (es: any[]) => es.filter((e) => e.event === "worktree").map((e) => JSON.parse(e.data)).filter((d) => d.id === id);
      const all = await list.until("the end event", (es) => { const m = mine(es); return m.some((d) => d.branch) && m; });
      expect(all.filter((d: any) => d.step).map((d: any) => d.step)).toEqual(["fetch", "add", "copy"]);
      expect(all.at(-1)).toMatchObject({ id, branch: `piayn/${id}`, copied: { count: 1 } });
      expect(readFileSync(join(wtPath(id), ".env"), "utf8")).toBe("A=1\n");
    } finally { list.close(); }
  }, 30_000);

  test("a restart that cut it short: the next start notes it in the session, which stays", async () => {
    await setup({ command: "sleep 30" });
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    const id = r.j.id;
    await pollState(c, id, (st) => st.shell?.running && st, { ms: 10_000, every: 20, what: "the setup command running" });
    const old = s.pid;
    process.kill(old, "SIGKILL");
    await poll("the server gone", () => { try { process.kill(old, 0); return false; } catch { return true; } }, { ms: 10_000 });
    s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
    c = client(s.base);
    const st = await pollState(c, id, (x) => x.items?.some((i: any) => i.type === "shell") && x, { ms: 15_000, every: 50, what: "the note" });
    expect(st.worktree.branch).toBe(`piayn/${id}`);
    const sh = st.items.find((i: any) => i.type === "shell");
    expect(sh).toMatchObject({ status: "killed", origin: "setup", command: "sleep 30" });
    expect(sh.error).toContain("server stopped");
    // once: a second start writes no second note
    await s.stop();
    s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome } });
    c = client(s.base);
    expect((await c.get(`/api/sessions/${id}/state`)).j.items.filter((i: any) => i.type === "shell").length).toBe(1);
    await setup(null);
  }, 60_000);

  // (Stage 10.3z; security review SR3 O7, fixed in 10.3s: a !cmd's checks again right before it runs)
  test("a command the settings kept that holds a secret known since it was saved: not run, its entry failed and says why", async () => {
    maskingOn();
    const SECRET = "fz103z-setup-secret-0123456789abcdefXYZ";
    await setup({ command: `echo ${SECRET} > leaked.txt` }); // (not a known secret yet: saved)
    await s.stop();
    s = await startServer({ home: maskingOn(join(tmp, "home")), env: { HOME: testHome, PIAYN_STUB_SECRET: SECRET } });
    c = client(s.base);
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(r.status).toBe(201);
    const st = await settled(r.j.id, (x) => x.items?.some((i: any) => i.type === "shell"));
    const sh = st.items.find((i: any) => i.type === "shell");
    expect(sh).toMatchObject({ status: "failed", origin: "setup", code: null });
    expect([sh.error.startsWith("not run: "), sh.error.includes("secret"), JSON.stringify(sh).includes(SECRET), existsSync(join(wtPath(r.j.id), "leaked.txt"))]).toEqual([true, true, false, false]);
    await setup(null);
  }, 60_000);
});
