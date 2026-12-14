// What a session's worktree make leaves when it does not end in the session (Stage 6.9a, D368): the make reserves the
// folder and the branch it picks (one name <id>[-n]; its claim <root>/.piayn/worktrees/.claim-<name>, made new with the
// make's nonce, before git makes either), and what a make that ends otherwise left goes again — only what its claim
// reserves, the folder only when git says it is that worktree on that branch, the branch only when no worktree has it
// and another ref holds its commit (no commits of its own):
// - a local project's server killed while git checks the worktree out (held by the repository's own smudge filter,
//   tests/worktree-later.test.ts gatedRepo): at its next start the session goes (Stage 6.8j) and so do the folder and
//   the branch git made — not the same names another home left (that make took piayn/<id>-2);
// - git worktree add failing: the branch git made before its checkout failed goes too (it stayed before);
// - an SSH project (the fake ssh: the host is this machine) whose file helper is killed outright after git worktree add
//   (its stash held by a clean filter): the server's next calls kill the steps it left (their pidfiles) and remove the
//   folder and the branch; git worktree add failing there: its branch goes too;
// - (Stage 6.9b) a fork with its own worktree on that host checks the repository once (its git records each call);
// - over a local project's backend: dropClaim (a branch with a commit of its own or checked out stays, a claimed folder
//   that is another worktree or no worktree stays, another make's claim and names not a make's are not acted on);
//   createWorktree's claimed names (another make's claim: the next name) and a failed make's drop; the host's helper
//   with a claim (the same rule; its carry's cleanup only while its claim is its own); the reap mode's prefix kills one
//   make's steps and leaves every other run.
// Run:
//   bun test tests/worktree-leftover.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { POSIX_PATHS } from "../src/path-flavor.ts";
import { buildRemoteHelper, ensureHelper, remoteFsPool, remoteFsSpawn, type HelperHost } from "../src/ssh/helper-client.ts";
import { reapDir } from "../src/ssh/remote-helper.ts";
import { hostAdapter } from "../src/ssh/remote-os.ts";
import { CLAIM_NONCE, claimFile } from "../src/ssh/remote-worktree.ts";
import { CLAIM, claimPath, createWorktree, dropClaim, dropText, newClaim, releaseClaim } from "../src/worktrees.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { copyRepo, GIT_BIN, NO_AUTO_GC, withGitPath } from "./helpers/git-remote.ts";
import { client, pollState, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { testHostRunner } from "./helpers/runner.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";
import { fakeSsh, helperRuntime, keepLoginPath, procArgs, procParent, sshEnv, type FakeSsh } from "./helpers/ssh.ts";
import { localChannels } from "./helpers/ssh-helper.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-wt-left-");
const ownGit = hostGitFor(join(tmp, "fake-home"));
/** (Stage 10.6ax) The test's git with git's own program first in PATH (macOS: not /usr/bin/git, the xcrun shim). */
const hostGit = (cwd: string, args: string[], env: Record<string, string> = {}) => ownGit(cwd, args, { PATH: withGitPath(), ...env });
mkdirSync(join(tmp, "fake-home"), { recursive: true });
// a local project's backend for dropClaim (at module scope, before any describe: it registers an afterAll)
const host = await testHostRunner(join(tmp, "runner"));

/** The names under <root>/.piayn/worktrees (folders and claims), sorted. */
const entries = (root: string) => (existsSync(join(root, ".piayn", "worktrees")) ? readdirSync(join(root, ".piayn", "worktrees")).sort() : []);
const branches = (root: string) => hostGit(root, ["branch", "--list", "piayn/*", "--format=%(refname:short)"]).split("\n").filter(Boolean).sort();
const worktrees = (root: string) => hostGit(root, ["worktree", "list", "--porcelain"]).split("\n").filter((l) => l.startsWith("worktree ")).map((l) => l.slice(9)).slice(1).sort();

/**
 * A repository whose worktree make waits at a filter for the file gate <gate>/open (passes) or <gate>/fail (fails):
 * `smudge` holds git worktree add's checkout, `clean` the stash of the source's changes (a.txt changed). The filter
 * writes its pid to <gate>/pid and touches <gate>/entered; at most 120 s. Returns the real path and the gate.
 */
// (Stage 10.6ax) its first commit made once (the filter is set after it: none runs), each repository a copy with the
// filter's lines written into its config — six git runs a repository before, none now
let gatedTemplate: string | undefined;
function gatedRepo(dir: string, which: "smudge" | "clean"): { root: string; gate: string } {
  const gate = `${dir}-gate`;
  mkdirSync(gate, { recursive: true });
  if (!gatedTemplate) {
    gatedTemplate = join(tmp, "gated-template");
    mkdirSync(gatedTemplate, { recursive: true });
    hostGit(gatedTemplate, ["init", "-q"]);
    writeFileSync(join(gatedTemplate, ".gitattributes"), "*.txt filter=gate\n");
    writeFileSync(join(gatedTemplate, "a.txt"), "one\n");
    hostGit(gatedTemplate, ["add", "-A"]);
    hostGit(gatedTemplate, [...NO_AUTO_GC, "commit", "-q", "-m", "first"]);
  }
  copyRepo(gatedTemplate, dir);
  const g = JSON.stringify(gate);
  const wait = `sh -c 'd=${g}; echo $$ > "$d/pid"; touch "$d/entered"; i=0; while [ ! -e "$d/open" ] && [ ! -e "$d/fail" ] && [ $i -lt 6000 ]; do sleep 0.02; i=$((i+1)); done; [ -e "$d/open" ] || exit 1; cat'`;
  // (git config's quoting: a double-quoted value, its " and \ escaped as JSON escapes them)
  appendFileSync(join(dir, ".git", "config"), `[filter "gate"]\n\t${which} = ${JSON.stringify(wait)}\n\t${which === "smudge" ? "clean" : "smudge"} = cat\n\trequired = true\n`);
  writeFileSync(join(dir, "a.txt"), "one\ntwo\n");
  return { root: realpathSync(dir), gate };
}
const entered = (gate: string) => poll("the make held at the filter", () => existsSync(join(gate, "entered")), { ms: 20_000 });
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pidIn = (gate: string) => Number(readFileSync(join(gate, "pid"), "utf8").trim());

describe("a local project", () => {
  let srv: Srv | undefined;
  afterAll(async () => { await srv?.stop(); });

  test("a server killed while git checks the worktree out: at its next start the session, the folder and the branch go; another home's same names stay", async () => {
    const home = join(tmp, "home-restart");
    srv = await startServer({ home });
    const c = client(srv.base);
    const { root, gate } = gatedRepo(join(tmp, "restart"), "smudge");
    const pid = String((await c.post("/api/projects", { path: root })).j.id);
    // the next session ids (not one apart: other conversations take ids too): another home's worktrees and branches
    // with those names (a make here takes <id>-2)
    const plain = (await c.post("/api/sessions", { projectId: pid })).j.id;
    const ahead = Array.from({ length: 30 }, (_, k) => String(Number(plain) + 1 + k));
    for (const o of ahead) hostGit(root, ["worktree", "add", "-q", "--no-checkout", "-b", `piayn/${o}`, join(root, ".piayn", "worktrees", o), "HEAD"]);
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    expect(r.status).toBe(201);
    const id = String(r.j.id);
    expect(ahead).toContain(id);
    const others = ahead;
    await entered(gate);
    expect([branches(root), worktrees(root)]).toEqual([[...others.map((o) => `piayn/${o}`), `piayn/${id}-2`].sort(), [...others.map((o) => join(root, ".piayn", "worktrees", o)), join(root, ".piayn", "worktrees", `${id}-2`)].sort()]);
    process.kill(srv.pid, "SIGKILL");
    await srv.stop();
    writeFileSync(join(gate, "fail"), ""); // (a smudge the kill left ends)
    await poll("the filter ended", () => !alive(pidIn(gate)), { ms: 10_000 });
    srv = await startServer({ home });
    await waitLog(srv, `session ${id}: its worktree was still being made when the server stopped; the session was deleted`);
    // (before Stage 6.9a the folder and the branch stayed)
    await poll("the make's folder and branch gone", () => !branches(root).includes(`piayn/${id}-2`) && !existsSync(join(root, ".piayn", "worktrees", `${id}-2`)), { ms: 20_000 });
    // (the folder too when the kill left it: git killed with the server, setpriv). (Stage 10.4x) Its claim goes last,
    // after the branch: the drop's log line, then the folder's entries (under load the claim was still there)
    await waitLog(srv, new RegExp(`session ${id}: what its worktree make left: removed (the folder, )?the branch piayn/${id}-2\\n`));
    expect([branches(root), worktrees(root), entries(root)]).toEqual([others.map((o) => `piayn/${o}`).sort(), others.map((o) => join(root, ".piayn", "worktrees", o)).sort(), [...others].sort()]);
    expect((await client(srv.base).get(`/api/sessions/${id}/state`)).status).toBe(404);
    expect((await client(srv.base).get("/api/sessions")).j.sessions.some((s: any) => s.id === id)).toBe(false); // (Stage 7.8e: from tests/worktree-later.test.ts)
  }, 90_000);

  test("(Stage 11.4m) a server killed while a fork's worktree is checked out: at its next start the fork, the folder and the branch go (before: the fork stayed, working in the project root)", async () => {
    await srv?.stop();
    const home = join(tmp, "home-fork");
    srv = await startServer({ home });
    const c = client(srv.base);
    const { root, gate } = gatedRepo(join(tmp, "fork-restart"), "smudge");
    const pid = String((await c.post("/api/projects", { path: root })).j.id);
    const src = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${src}/messages`, { text: "hello" })).status).toBe(202);
    const st = await pollState(c, src, (x) => !x.busy && x.items?.find((i: any) => i.type === "assistant" && i.forkable), { ms: 20_000, what: "the answer" });
    void c.post(`/api/sessions/${src}/fork`, { entryId: st.entryId, worktree: true }).catch(() => {}); // (never answers: the server is killed)
    await entered(gate);
    const [branch] = branches(root);
    const fid = /^piayn\/(\d+)$/.exec(branch ?? "")?.[1] ?? "";
    expect(fid).not.toBe("");
    process.kill(srv.pid, "SIGKILL");
    await srv.stop();
    writeFileSync(join(gate, "fail"), "");
    await poll("the filter ended", () => !alive(pidIn(gate)), { ms: 10_000 });
    srv = await startServer({ home });
    await waitLog(srv, `session ${fid}: its worktree was still being made when the server stopped; the session was deleted`);
    await waitLog(srv, new RegExp(`session ${fid}: what its worktree make left: removed (the folder, )?the branch piayn/${fid}\\n`));
    expect([branches(root), worktrees(root), entries(root)]).toEqual([[], [], []]);
    expect((await client(srv.base).get("/api/sessions")).j.sessions.map((s: any) => s.id)).toEqual([src]);
  }, 90_000);

  test("git worktree add failing: the folder and the branch git made go (the branch stayed before)", async () => {
    await srv?.stop();
    srv = await startServer({ home: join(tmp, "home-add") });
    const c = client(srv.base);
    const { root, gate } = gatedRepo(join(tmp, "add-fails"), "smudge");
    const pid = String((await c.post("/api/projects", { path: root })).j.id);
    const post = c.post("/api/sessions", { projectId: pid, worktree: true });
    await entered(gate);
    writeFileSync(join(gate, "fail"), "");
    const r = await post;
    expect([r.status, r.j.code, r.j.error]).toEqual([500, "worktree_failed", expect.stringContaining("git worktree add failed")]);
    expect([branches(root), worktrees(root), entries(root)]).toEqual([[], [], []]);
    await waitLog(srv, /session \d+: what its worktree make left: removed the branch piayn\/\d+\n/);
  }, 60_000);
});

describe("an SSH project (the fake ssh)", () => {
  let f: FakeSsh, srv: Srv, c: Client, hostId = "", rhome = "";
  const home = join(tmp, "home-ssh");
  // (Stage 6.9b) the host's git records its arguments (one write a line), then runs this machine's
  const recBin = join(tmp, "rec-bin"), recLog = join(tmp, "rec-git.log");
  const recorded = () => (existsSync(recLog) ? readFileSync(recLog, "utf8").split("\n").filter(Boolean) : []);
  beforeAll(async () => {
    mkdirSync(recBin, { recursive: true });
    // ((Stage 10.6ax) git's own program: on macOS PATH's git is the xcrun shim)
    writeFileSync(join(recBin, "git"), `#!/bin/sh\nprintf '%s\\n' "$*" >> '${recLog}'\nexec '${GIT_BIN === "git" ? Bun.which("git") : GIT_BIN}' "$@"\n`, { mode: 0o755 });
    f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.91\n", path: `${recBin}:/usr/local/bin:/usr/bin:/bin` });
    rhome = f.remoteHome("192.0.2.91");
    keepLoginPath(rhome, `${recBin}:/usr/local/bin:/usr/bin:/bin`); // (Stage 10.6e: the recording git first on macOS too)
    srv = await startServer({ home, env: sshEnv(f) });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
    const r = await c.post("/api/ssh/resolve", { dest: "devbox" });
    const add = await c.post("/api/ssh/hosts", { dest: "devbox", expect: r.j.hash });
    expect(add.status).toBe(201);
    hostId = String(add.j.id);
    await poll("the host ready", async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state === "ready", { ms: 30_000 });
  }, 60_000);
  afterAll(async () => { await srv?.stop(); });
  const project = async (root: string) => { const p = await c.post("/api/projects", { host: hostId, path: root }); expect(p.status).toBe(201); return String(p.j.id); };
  /** The host's fs helper a filter process runs under: up its parents to `<runtime> [--no-env-file] .cache/piayn/helper/<sha>.mjs fs`. */
  const helperOf = (pid: number): number => {
    for (let p = pid, i = 0; p > 1 && i < 12; i++) {
      // (ps' args: the arguments joined by blanks — none of these has one; Stage 10.6e, was /proc/<pid>/cmdline)
      const args = (procArgs(p) ?? "").split(" ").filter(Boolean);
      if (args.length >= 3 && args.length <= 4 && /\.cache\/piayn\/helper\/[0-9a-f]+\.mjs$/.test(args.at(-2)!) && args.at(-1) === "fs") return p;
      p = procParent(p);
    }
    throw new Error(`no fs helper above ${pid}`);
  };

  test("its file helper killed outright after git worktree add: the steps it left are killed, the folder and the branch go", async () => {
    const { root, gate } = gatedRepo(join(rhome, "killed"), "clean");
    const pid = await project(root);
    try {
      const post = c.post("/api/sessions", { projectId: pid, worktree: true });
      await entered(gate);
      expect([branches(root).length, worktrees(root).length]).toEqual([1, 1]); // (made: the stash waits)
      const filter = pidIn(gate);
      process.kill(helperOf(filter), "SIGKILL");
      const r = await post;
      expect([r.status, r.j.code]).toEqual([500, "worktree_failed"]);
      // (before Stage 6.9a the stash kept waiting at its filter, and the folder and the branch stayed)
      await poll("the step the helper left killed", () => !alive(filter), { ms: 10_000 });
      expect([branches(root), worktrees(root), entries(root)]).toEqual([[], [], []]);
      await waitLog(srv, /\] killed \d+ worktree step\(s\) a helper that died left/);
      await waitLog(srv, /session \d+: what its worktree make left: removed the folder, the branch piayn\/\d+\n/);
      await waitLog(srv, /session \d+: no worktree/);
    } finally { writeFileSync(join(gate, "open"), ""); }
  }, 60_000);

  test("git worktree add failing on the host: its branch goes too", async () => {
    const { root, gate } = gatedRepo(join(rhome, "add-fails"), "smudge");
    const pid = await project(root);
    const post = c.post("/api/sessions", { projectId: pid, worktree: true });
    await entered(gate);
    writeFileSync(join(gate, "fail"), "");
    const r = await post;
    expect([r.status, r.j.code, r.j.error]).toEqual([500, "worktree_failed", expect.stringContaining("git worktree add failed")]);
    expect([branches(root), worktrees(root), entries(root)]).toEqual([[], [], []]);
  }, 60_000);

  test("(Stage 6.9b) a fork with its own worktree checks the repository once, as a new session does: one look on the host, the same fork", async () => {
    const { root, gate } = gatedRepo(join(rhome, "fork"), "smudge");
    writeFileSync(join(gate, "open"), "");
    const pid = await project(root);
    const src = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post(`/api/sessions/${src}/messages`, { text: "hello" })).status).toBe(202);
    const st = await pollState(c, src, (x) => !x.busy && x.items?.find((i: any) => i.type === "assistant" && i.forkable), { ms: 20_000, what: "the answer" });
    const looks = () => recorded().filter((l) => l.includes("rev-parse --show-toplevel --git-common-dir --verify")).length;
    const before = looks();
    const r = await c.post(`/api/sessions/${src}/fork`, { entryId: st.entryId, worktree: true });
    expect([r.status, r.j.worktree, r.j.forkedFrom]).toEqual([201, { branch: `piayn/${r.j.id}` }, { sessionId: src, entryId: st.entryId }]);
    // (before Stage 6.9b: two, the route's check and createWorktree's own)
    expect(looks() - before).toBe(1);
    expect([readFileSync(join(root, ".piayn", "worktrees", String(r.j.id), "a.txt"), "utf8"), branches(root)]).toEqual(["one\ntwo\n", [`piayn/${r.j.id}`]]);
    await poll("the fork's claim released", () => !entries(root).some((e) => e.startsWith(".claim-")), { ms: 10_000 });
  }, 60_000);

  test("a server killed while the host makes the worktree: its next start drops the claim once the host is ready, not before (no connection for it)", async () => {
    const { root, gate } = gatedRepo(join(rhome, "restart"), "smudge");
    const pid = await project(root);
    const r = await c.post("/api/sessions", { projectId: pid, worktree: true, background: true });
    expect(r.status).toBe(201);
    const id = String(r.j.id);
    await entered(gate);
    expect(entries(root).filter((e) => e === `.claim-${id}`).length).toBe(1);
    process.kill(srv.pid, "SIGKILL");
    await srv.stop();
    writeFileSync(join(gate, "fail"), ""); // (a checkout the kill left ends)
    srv = await startServer({ home, env: sshEnv(f) });
    c = client(srv.base);
    await waitLog(srv, `session ${id}: its worktree was still being made when the server stopped; the session was deleted`);
    const state = async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === hostId)?.state;
    expect([await state(), entries(root).filter((e) => e === `.claim-${id}`).length]).toEqual(["idle", 1]);
    expect((await c.post(`/api/ssh/hosts/${hostId}/test`, {})).status).toBe(200);
    await waitLog(srv, new RegExp(`session ${id}: what its worktree make left: `));
    await poll("the make's folder and branch gone", () => branches(root).length === 0 && worktrees(root).length === 0, { ms: 20_000 });
    expect(entries(root)).toEqual([]);
  }, 90_000);
});

describe("claims over a local project's backend", () => {
  const wt = (root: string, name: string) => join(root, ".piayn", "worktrees", name);
  /** A claim as a make writes it for `name` (src/worktrees.ts writeClaim). */
  const claimed = (root: string, sid: string, name: string, c: Record<string, string> = {}) => {
    const nonce = newClaim();
    mkdirSync(join(root, ".piayn", "worktrees"), { recursive: true });
    writeFileSync(claimPath(POSIX_PATHS, root, name), `${JSON.stringify({ session: sid, nonce, path: wt(root, name), branch: `piayn/${name}`, ...c })}\n`);
    return nonce;
  };

  /** The runner's workspace (the backend's root) a repository with a commit. */
  const repoRoot = () => {
    const root = host.ws;
    if (!existsSync(join(root, ".git"))) {
      hostGit(root, ["init", "-q"]);
      writeFileSync(join(root, "a.txt"), "one\n");
      hostGit(root, ["add", "-A"]);
      hostGit(root, ["commit", "-q", "-m", "first"]);
    }
    return root;
  };

  test("dropClaim: only what the make's claim reserves, and only when git says so: a branch with a commit of its own or checked out, another worktree, a plain folder, another make's claim stay", async () => {
    const root = repoRoot();
    // its worktree, the branch with a commit of its own: the folder goes, the branch stays
    hostGit(root, ["worktree", "add", "-q", "-b", "piayn/21", wt(root, "21"), "HEAD"]);
    hostGit(wt(root, "21"), ["commit", "-q", "--allow-empty", "-m", "the session's own"]);
    const a = claimed(root, "21", "21");
    const da = await dropClaim(host.runner, root, "21", a);
    expect([(da as any).removed, (da as any).kept, dropText(da)]).toEqual([["the folder"], ["the branch piayn/21 (commits of its own)"], "removed the folder; kept the branch piayn/21 (commits of its own)"]);
    expect([existsSync(wt(root, "21")), branches(root)]).toEqual([false, ["piayn/21"]]);
    // the claimed folder a worktree on another branch (the user's), or a plain folder: they stay; the claimed branch
    // checked out in another worktree stays
    hostGit(root, ["worktree", "add", "-q", "-b", "user/x", wt(root, "22"), "HEAD"]);
    mkdirSync(wt(root, "23"));
    hostGit(root, ["worktree", "add", "-q", "-b", "piayn/24", join(root, "elsewhere"), "HEAD"]);
    const [b, c2, d] = [claimed(root, "22", "22"), claimed(root, "23", "23-2"), claimed(root, "24", "24")];
    mkdirSync(wt(root, "23-2"));
    expect([await dropClaim(host.runner, root, "22", b), await dropClaim(host.runner, root, "23", c2), await dropClaim(host.runner, root, "24", d)].map((x: any) => [x.removed, x.kept])).toEqual([
      [[], [`the folder ${wt(root, "22")} (not that worktree)`]],
      [[], [`the folder ${wt(root, "23-2")} (not that worktree)`]],
      [[], ["the branch piayn/24 (checked out)"]],
    ]);
    expect([existsSync(join(wt(root, "22"), "a.txt")), existsSync(wt(root, "23")), existsSync(wt(root, "23-2")), branches(root)]).toEqual([true, true, true, ["piayn/21", "piayn/24"]]);
    // another make's claim (another nonce), one whose names are not the make's, a link, an unreadable one: not this
    // make's claim, left as they are
    const other = claimed(root, "25", "25");
    hostGit(root, ["worktree", "add", "-q", "-b", "piayn/25", wt(root, "25"), "HEAD"]);
    const mine = newClaim();
    claimed(root, "26", "26", { nonce: mine, branch: "main" });
    writeFileSync(claimPath(POSIX_PATHS, root, "27"), `${JSON.stringify({ session: "27", nonce: mine, path: wt(root, "27"), branch: "piayn/27" })}\n${" ".repeat(5000)}`);
    expect([await dropClaim(host.runner, root, "25", mine), await dropClaim(host.runner, root, "26", mine), await dropClaim(host.runner, root, "27", mine)]).toEqual([{ claim: undefined }, { claim: undefined }, { claim: undefined }]);
    expect([existsSync(join(wt(root, "25"), "a.txt")), branches(root).filter((b) => /^piayn\/2\d$/.test(b)), entries(root).filter((e) => /^\.claim-2\d$/.test(e))]).toEqual([true, ["piayn/21", "piayn/24", "piayn/25"], [".claim-25", ".claim-26", ".claim-27"]]);
    expect((await dropClaim(host.runner, root, "25", other)).claim).toMatchObject({ nonce: other });
    expect([existsSync(wt(root, "25")), branches(root).filter((b) => /^piayn\/2\d$/.test(b))]).toEqual([false, ["piayn/21", "piayn/24"]]);
    expect(await dropClaim(host.runner, root, "30", newClaim())).toEqual({ claim: undefined });
    await expect(dropClaim(host.runner, root, "7/../8", newClaim())).rejects.toThrow("bad claim");
    await expect(dropClaim(host.runner, root, "7", "ABC")).rejects.toThrow("bad claim");
  }, 30_000);

  test("createWorktree with a claim: the folder and the branch share the name its claim reserves (another make's claim of a name: the next one); a failed make drops only its own; the release", async () => {
    const root = repoRoot();
    const mine = (l: string[]) => l.filter((x) => /(^|\/|-)4\d(-\d)?$/.test(x));
    // another home's live make of session 40 holds the name 40 (its branch and folder not made yet); a branch piayn/40-2
    // kept from an earlier home: this make takes 40-3 for both
    claimed(root, "40", "40");
    hostGit(root, ["branch", "piayn/40-2"]);
    const n = newClaim();
    const made = await createWorktree(host.runner, root, "40", root, { claim: n });
    expect([made.worktree.path, made.worktree.branch]).toEqual([wt(root, "40-3"), "piayn/40-3"]);
    expect(JSON.parse(readFileSync(claimPath(POSIX_PATHS, root, "40-3"), "utf8"))).toEqual({ session: "40", nonce: n, path: wt(root, "40-3"), branch: "piayn/40-3" });
    await releaseClaim(host.runner, root, "40", made.worktree);
    expect(mine(entries(root))).toEqual([".claim-40", "40-3"]);
    // a make that fails at git worktree add (a smudge filter that fails): its branch goes, the other make's claim stays
    writeFileSync(join(root, ".gitattributes"), "*.txt filter=x\n");
    hostGit(root, ["add", ".gitattributes"]);
    hostGit(root, ["commit", "-q", "-m", "attributes"]);
    hostGit(root, ["config", "filter.x.smudge", "false"]);
    hostGit(root, ["config", "filter.x.required", "true"]);
    const said: [string, boolean][] = [];
    await expect(createWorktree(host.runner, root, "41", root, { claim: newClaim(), dropped: (t, done) => said.push([t, done]) })).rejects.toThrow("git worktree add failed");
    expect([said, mine(branches(root)), mine(entries(root))]).toEqual([[["removed the branch piayn/41", true]], ["piayn/40-2", "piayn/40-3"], [".claim-40", "40-3"]]);
    // not now (an SSH host not connected): the claim stays for later
    await expect(createWorktree(host.runner, root, "42", root, { claim: newClaim(), dropWith: () => undefined, dropped: (t, done) => said.push([t, done]) })).rejects.toThrow("git worktree add failed");
    expect([said.at(-1), mine(branches(root)), mine(entries(root))]).toEqual([["not dropped (the host is not connected)", false], ["piayn/40-2", "piayn/40-3", "piayn/42"], [".claim-40", ".claim-42", "40-3"]]);
  }, 30_000);

  test("the host's helper with a claim: the same name rule (another make's claim of a name: the next one), the claim as the server writes it; refused when not 32 hex", async () => {
    const home = join(tmp, "helper-home");
    mkdirSync(home, { recursive: true });
    const ch = localChannels(home);
    const h: HelperHost = { open: ch.open, family: "posix", runtime: helperRuntime("/usr/local/bin/bun"), bundle: await buildRemoteHelper(true), serverId: "srv-claim", host: "h0123456789" };
    await ensureHelper(h);
    const root = realpathSync(home);
    hostGit(root, ["init", "-q"]);
    writeFileSync(join(root, "a.txt"), "one\n");
    hostGit(root, ["add", "-A"]);
    hostGit(root, ["commit", "-q", "-m", "first"]);
    claimed(root, "60", "60");
    const fs = remoteFsPool(remoteFsSpawn(h, root), root);
    try {
      const n = newClaim();
      const env = { HOME: root, PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8" };
      const r = await fs.call("worktreeAdd", [{ source: root, sessionId: "60", max: 1000, env, serverId: "srv-claim", host: "h0123456789", claim: n }], [root]);
      expect(r).toMatchObject({ ok: true, value: { made: { path: wt(root, "60-2"), branch: "piayn/60-2", source: root } } });
      expect(r.value.steps.map((x: any) => x.what)).toContain("claim");
      expect(JSON.parse(readFileSync(claimPath(POSIX_PATHS, root, "60-2"), "utf8"))).toEqual({ session: "60", nonce: n, path: wt(root, "60-2"), branch: "piayn/60-2" });
      expect((await fs.call("worktreeAdd", [{ source: root, sessionId: "61", max: 1000, env, serverId: "srv-claim", host: "h0123456789", claim: "ABC" }], [root]))?.error?.code).toBe("invalid");
      // a carry that fails (the stash's clean filter): the folder, the branch and then the claim go
      writeFileSync(join(root, ".gitattributes"), "*.txt filter=x\n");
      hostGit(root, ["add", ".gitattributes"]);
      hostGit(root, ["commit", "-q", "-m", "attributes"]);
      hostGit(root, ["config", "filter.x.smudge", "cat"]);
      hostGit(root, ["config", "filter.x.required", "true"]);
      hostGit(root, ["config", "filter.x.clean", "false"]);
      writeFileSync(join(root, "a.txt"), "one\ntwo\n");
      const add = (sid: string) => fs.call("worktreeAdd", [{ source: root, sessionId: sid, max: 1000, env, serverId: "srv-claim", host: "h0123456789", claim: newClaim() }], [root]);
      expect((await add("62")).value.failed).toBe("stash");
      expect([branches(root).filter((b) => b.startsWith("piayn/62")), entries(root).filter((e) => e.includes("62"))]).toEqual([[], []]);
      // its claim taken meanwhile (another nonce: the server dropped what the make left, another make took the name):
      // the carry's failure leaves the folder and the branch, now another make's
      hostGit(root, ["config", "filter.x.clean", `sh -c 'printf "%s" "{\\"nonce\\":\\"${newClaim()}\\"}" > ${JSON.stringify(claimPath(POSIX_PATHS, root, "63"))}; exit 1'`]);
      expect((await add("63")).value.failed).toBe("stash");
      expect([branches(root).filter((b) => b.startsWith("piayn/63")), entries(root).filter((e) => e.includes("63"))]).toEqual([["piayn/63"], [".claim-63", "63"]]);
    } finally { fs.stop(); for (const p of ch.procs) try { p.kill(9); } catch {} }
  }, 30_000);

  test("the helper's claim file is the server's; the reap mode's prefix kills one make's steps and leaves every other run", async () => {
    expect([CLAIM_NONCE.source, claimPath(POSIX_PATHS, "/r", "7-2")]).toEqual([CLAIM.source, `/r/.piayn/worktrees/${claimFile("7-2")}`]);
    const n = newClaim();
    const dir = join(tmp, "pidfiles");
    mkdirSync(dir, { recursive: true });
    const os = hostAdapter();
    // two runs as the run mode starts them (their own process group, a pidfile {pid, pgid, start} named by the nonce)
    const run = (nonce: string, secs: number) => {
      const p = spawn("sleep", [`${secs}.${TAG}`], { detached: true, stdio: "ignore" });
      p.unref();
      writeFileSync(join(dir, `${nonce}.json`), JSON.stringify({ pid: p.pid, pgid: p.pid, start: os.startTime(p.pid!) }));
      return p.pid!;
    };
    const mine = run(`${n}00000001`, 71), other = run(newClaim(), 72);
    try {
      expect(reapDir(dir, os, n)).toEqual({ killed: 1, removed: 1 });
      await poll("the make's step killed", () => !alive(mine), { ms: 5000 });
      expect([alive(other), readdirSync(dir).length]).toEqual([true, 1]);
    } finally { for (const p of [mine, other]) try { process.kill(-p, "SIGKILL"); } catch {} }
  });
});
