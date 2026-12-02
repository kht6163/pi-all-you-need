// A new worktree session that opens first (Stage 6.8j, D365): POST /api/sessions {projectId, worktree: true, background:
// true} answers once the repository is checked and the session exists; its worktree is made after, under the session's
// lock (src/server.ts newSession), and `event: worktree` says how it ended. The worktree is held up by the repository's
// own smudge filter (git runs it when `git worktree add` checks the file out), which waits for a file the test makes:
// meanwhile the row and /state say worktreePending, a message waits (no run in the project root), a delete waits, a
// project delete is refused (busy); then the worktree, or a failure (the session deleted, its stream `gone`); a server
// killed meanwhile deletes the session at its next start. Over the private sshd (tests/helpers/sshd.ts) behind a relay
// that adds network delay (tests/helpers/lag-relay.ts), what a click costs until the session can open (the POST and its
// /state) is printed for the wave's log; times are never asserted (parallel runs).
// Run:
//   bun test tests/worktree-later.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, sseEvents, type Client } from "./helpers/http.ts";
import { lagRelay, type LagRelay } from "./helpers/lag-relay.ts";
import { poll, steady } from "./helpers/poll.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { SSH_CONFIG_MARK, sshEnv } from "./helpers/ssh.ts";
import { privateSshd, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";

cleanEnv();
const tmp = tmpHome("piayn-wt-later-");
const hostGit = hostGitFor(join(tmp, "fake-home"));
mkdirSync(join(tmp, "fake-home"), { recursive: true });

/** A project's repository: a commit, a changed tracked file, a new file. */
function repo(dir: string): string {
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, "a.txt"), "one\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
  writeFileSync(join(dir, "new.txt"), "new\n");
  return realpathSync(dir);
}
/**
 * A repository whose `git worktree add` waits: gated.txt has a smudge filter (required) that touches <gate>/entered,
 * then waits until <gate>/open (passes the file through) or <gate>/fail (fails, and with it the checkout); at most
 * 120 s. Returns the repository's real path and the gate folder.
 */
function gatedRepo(name: string): { root: string; gate: string } {
  const dir = join(tmp, name), gate = join(tmp, `${name}-gate`);
  mkdirSync(gate, { recursive: true });
  mkdirSync(dir, { recursive: true });
  hostGit(dir, ["init", "-q"]);
  writeFileSync(join(dir, ".gitattributes"), "gated.txt filter=gate\n");
  writeFileSync(join(dir, "gated.txt"), "gated\n");
  hostGit(dir, ["add", "-A"]);
  hostGit(dir, ["commit", "-q", "-m", "first"]);
  const g = JSON.stringify(gate);
  hostGit(dir, ["config", "filter.gate.smudge", `sh -c 'd=${g}; touch "$d/entered"; i=0; while [ ! -e "$d/open" ] && [ ! -e "$d/fail" ] && [ $i -lt 6000 ]; do sleep 0.02; i=$((i+1)); done; [ -e "$d/open" ] || exit 1; cat'`]);
  hostGit(dir, ["config", "filter.gate.clean", "cat"]); // (required: git's stash create cleans it too)
  hostGit(dir, ["config", "filter.gate.required", "true"]);
  return { root: realpathSync(dir), gate };
}
const entered = (gate: string) => poll("the worktree held at its checkout", () => existsSync(join(gate, "entered")), { ms: 20_000 });
/** Resolves to the request's answer, or "waiting" when it has none within `within` ms. */
const answered = <T>(p: Promise<T>, within: number) => Promise.race([p, Bun.sleep(within).then(() => "waiting" as const)]);
const ms = async <T>(f: () => Promise<T>): Promise<[T, number]> => { const t0 = performance.now(); const v = await f(); return [v, Math.round(performance.now() - t0)]; };

describe("a local project whose worktree waits at its checkout", () => {
  const home = join(tmp, "home");
  let srv: Srv, c: Client;
  const projectOf = async (root: string) => { const p = await c.post("/api/projects", { path: root }); expect(p.status).toBe(201); return String(p.j.id); };
  beforeAll(async () => {
    srv = await startServer({ home, env: { PIAYN_STUB_TPS: "4000" } });
    c = client(srv.base);
  }, 30_000);
  afterAll(async () => { await srv?.stop(); });

  test("the POST answers before the worktree is made: pending in the row and /state; a message and a project delete wait or refuse; then event worktree, the worktree, the message runs there", async () => {
    const { root, gate } = gatedRepo("later-ok");
    const pid = await projectOf(root);
    const list = await sseEvents(`${srv.base}/api/sessions/events`);
    try {
      const post = c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
      // (before Stage 6.8j the POST answered only once the worktree was made: here never, the checkout held)
      const r = await answered(post, 10_000);
      expect(r === "waiting" ? "no answer while the worktree was held" : [r.status, r.j]).toEqual([201, { id: expect.any(String), projectId: pid, worktreePending: true }]);
      const id = String((r as any).j.id);
      await entered(gate);
      const st = (await c.get(`/api/sessions/${id}/state`)).j;
      expect([st.worktreePending, st.worktree]).toEqual([true, undefined]);
      expect((await c.get("/api/sessions")).j.sessions.find((s: any) => s.id === id)).toMatchObject({ worktreePending: true });
      // a message waits for the worktree (the session's lock): no run starts in the project root
      const sent = c.post(`/api/sessions/${id}/messages`, { text: "STUB_BASH:pwd" });
      expect(await steady("the message waits", () => answered(sent, 0).then((x) => x === "waiting"), 300)).toBe(true);
      expect((await c.get(`/api/sessions/${id}/state`)).j.busy).toBeFalsy();
      // the session works in its folder meanwhile: the project's delete refuses (as for a run)
      const rm = await c.post(`/api/projects/${pid}/remove`, { sessions: "delete" });
      expect([rm.status, rm.j.code]).toEqual([409, "project_busy"]);
      writeFileSync(join(gate, "open"), "");
      const ev = await list.until("event worktree", (es) => es.find((e) => e.event === "worktree" && JSON.parse(e.data).id === id));
      expect(JSON.parse(ev.data)).toEqual({ id, branch: `piayn/${id}` });
      expect((await sent).status).toBe(202);
      const done = await poll("the message's run", async () => { const s = (await c.get(`/api/sessions/${id}/state`)).j; const t = (s.items ?? []).find((x: any) => x.type === "tool"); return !s.busy && t?.status === "done" && s; }, { ms: 20_000 });
      const path = join(root, ".piayn", "worktrees", id);
      expect([done.worktree, done.worktreePending, done.items.find((x: any) => x.type === "tool").output.trim()]).toEqual([{ branch: `piayn/${id}` }, undefined, path]);
      expect((await c.get("/api/sessions")).j.sessions.find((s: any) => s.id === id)).toMatchObject({ worktree: { branch: `piayn/${id}` } });
      await waitLog(srv, new RegExp(`session ${id} created in a worktree on branch piayn/${id} \\(checks`));
    } finally { list.close(); }
  }, 60_000);

  test("a worktree that cannot be made: event worktree failed, the session deleted, its stream gone; a malformed background 400", async () => {
    expect((await c.post("/api/sessions", { projectId: "x", worktree: true, background: "yes" })).j.code).toBe("bad_worktree");
    const { root, gate } = gatedRepo("later-fail");
    const pid = await projectOf(root);
    const list = await sseEvents(`${srv.base}/api/sessions/events`);
    try {
      const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
      expect(r.status).toBe(201);
      const id = String(r.j.id);
      const own = await sseEvents(`${srv.base}/api/sessions/${id}/events`);
      try {
        await own.until("the first state", (es) => es.some((e) => e.event === undefined));
        await entered(gate);
        writeFileSync(join(gate, "fail"), "");
        const ev = await list.until("event worktree", (es) => es.find((e) => e.event === "worktree" && JSON.parse(e.data).id === id));
        expect(JSON.parse(ev.data)).toMatchObject({ id, failed: { code: "worktree_failed", error: expect.stringContaining("git worktree add failed") } });
        await own.until("event gone", (es) => es.some((e) => e.event === "gone"));
        expect((await c.get(`/api/sessions/${id}/state`)).status).toBe(404);
        expect((await c.get("/api/sessions")).j.sessions.some((s: any) => s.id === id)).toBe(false);
        expect(existsSync(join(root, ".piayn", "worktrees", id))).toBe(false);
        await waitLog(srv, `session ${id}: no worktree`);
      } finally { own.close(); }
    } finally { list.close(); }
  }, 60_000);

  test("a delete while the worktree is being made waits for it, then takes its folder too", async () => {
    const { root, gate } = gatedRepo("later-del");
    const pid = await projectOf(root);
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    const id = String(r.j.id);
    await entered(gate);
    const del = c.post(`/api/sessions/${id}/delete`, {});
    expect(await steady("the delete waits", () => answered(del, 0).then((x) => x === "waiting"), 300)).toBe(true);
    writeFileSync(join(gate, "open"), "");
    expect((await del).status).toBe(200);
    expect([(await c.get(`/api/sessions/${id}/state`)).status, existsSync(join(root, ".piayn", "worktrees", id))]).toEqual([404, false]);
    expect(hostGit(root, ["branch", "--list", `piayn/${id}`]).trim()).toBe(`piayn/${id}`); // (the branch stays, as for any delete)
  }, 60_000);

  test("a server killed while the worktree is being made: the session is deleted at its next start", async () => {
    const home2 = join(tmp, "home-restart");
    let s2 = await startServer({ home: home2 });
    try {
      const c2 = client(s2.base);
      const { root, gate } = gatedRepo("later-kill");
      const p = await c2.post("/api/projects", { path: root });
      const r = await c2.post("/api/sessions", { projectId: String(p.j.id), worktree: true, background: true });
      const id = String(r.j.id);
      await entered(gate);
      process.kill(s2.pid, "SIGKILL");
      await s2.stop();
      writeFileSync(join(gate, "fail"), ""); // (a smudge the kill left ends)
      s2 = await startServer({ home: home2 });
      await waitLog(s2, `session ${id}: its worktree was still being made when the server stopped; the session was deleted`);
      const c3 = client(s2.base);
      expect((await c3.get(`/api/sessions/${id}/state`)).status).toBe(404);
      expect((await c3.get("/api/sessions")).j.sessions.some((s: any) => s.id === id)).toBe(false);
    } finally { await s2.stop(); }
  }, 60_000);
});

/** One way of the relay's delay: a host 50 ms away (as tests/worktree-calls.test.ts). */
const LAG_MS = 25;

(sshdAvailable ? describe : describe.skip)("an SSH remote project 2 x 25 ms away: a click until the session can open", () => {
  let d: PrivateSshd, relay: LagRelay, srv: Srv, c: Client;
  afterAll(async () => { await srv?.stop(); await relay?.close(); await d?.stop(); });

  test("the POST and the session's first /state, the master up and down (printed for the wave's log)", async () => {
    d = await privateSshd(tmp);
    relay = await lagRelay(d.port, LAG_MS);
    const config = join(d.dir, "relay_config");
    writeFileSync(config, `${SSH_CONFIG_MARK}\n${d.hostBlock.replace(/^ {2}Port \d+$/m, `  Port ${relay.port}`)}`, { mode: 0o600 });
    appendFileSync(d.knownHosts, `[127.0.0.1]:${relay.port} ${d.hostKey}\n`);
    srv = await startServer({ home: join(tmp, "home-sshd"), env: sshEnv({ kind: "sshd", bin: d.bin, config }) });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await c.post("/api/ssh/resolve", { dest: d.alias });
    const add = await c.post("/api/ssh/hosts", { dest: d.alias, expect: r.j.hash });
    expect(add.status).toBe(201);
    const host = String(add.j.id);
    const state = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === host)?.state;
    await poll("the host ready", async () => (await state()) === "ready", { ms: 60_000 });
    const root = repo(join(d.home, "proj"));
    const p = await c.post("/api/projects", { host, path: root });
    expect(p.status).toBe(201);
    const pid = String(p.j.id);
    /** POST, then the session's /state (what the page waits for before it shows the session). */
    const click = async (body: Record<string, unknown>) => {
      const [made, post] = await ms(() => c.post("/api/sessions", { projectId: pid, worktree: true, ...body }));
      expect(made.status).toBe(201);
      const [, st] = await ms(() => c.get(`/api/sessions/${made.j.id}/state`));
      // (the next click starts from a settled session: its worktree made)
      await poll("the worktree made", async () => !!(await c.get(`/api/sessions/${made.j.id}/state`)).j.worktree, { ms: 30_000 });
      return { post, st };
    };
    const lines: string[] = [];
    for (const [name, body] of [["waits for the worktree", {}], ["background", { background: true }]] as const) {
      const up = await click(body);
      expect((await c.post(`/api/ssh/hosts/${host}/disconnect`, {})).status).toBe(200);
      await poll("the host idle", async () => (await state()) === "idle", { ms: 10_000 });
      const down = await click(body);
      lines.push(`${name}: the master up: POST ${up.post} ms + /state ${up.st} ms; the master down: POST ${down.post} ms + /state ${down.st} ms`);
    }
    // (Stage 6.8m, D366) the master down, warmed up when the project menu opened a second before the click
    expect((await c.post(`/api/ssh/hosts/${host}/disconnect`, {})).status).toBe(200);
    await poll("the host idle", async () => (await state()) === "idle", { ms: 10_000 });
    expect((await c.post("/api/ssh/warm", { hosts: [host] })).j.started).toEqual([host]);
    await Bun.sleep(1000);
    const warmed = await click({ background: true });
    lines.push(`background, the master down but warmed up a second before (the menu opened): POST ${warmed.post} ms + /state ${warmed.st} ms`);
    console.log(`[worktree-later] a host ${2 * LAG_MS} ms away, a new worktree session:\n  ${lines.join("\n  ")}`);
  }, 180_000);
});
