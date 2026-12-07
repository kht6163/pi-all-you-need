// The owner's fetch before a new worktree (Stage 10.3a, D485; design .wt/notes/10.3/design/03-security.md §1, §5):
// only when asked (fetch: true or the project's fetch), one remote branch, a fixed argv; a failure (the remote down,
// slow past the timeout, a 401) falls back to the last fetched ref and says so (fetched.failed); the list, the
// settings and a make without fetch reach nothing; an ext:: transport and a remote's uploadpack program never run.
// Remotes: a loopback git-http-backend (tests/helpers/git-remote.ts) and local paths, made here. Run:
//   bun test tests/worktree-fetch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FETCH_ENV, fetchArgv } from "../src/worktrees.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_GH_TOKEN, gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, type Client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-wtfetch-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const P = join(tmp, "proj"), W = join(tmp, "work");
const wtPath = (id: string) => join(P, ".piayn", "worktrees", id);
const header = (token: string) => `Authorization: Basic ${Buffer.from(`x-access-token:${token}`).toString("base64")}`;
const sha = (dir: string, ref = "HEAD") => gitIn(dir, ["rev-parse", ref]).trim();
let s: Srv, c: Client, pid = "", remote: GitHttpRemote, bare = "";
/** A new commit on the remote's main (pushed from the work clone straight into the bare folder: no HTTP request). */
let n = 0;
const moveOn = () => {
  writeFileSync(join(W, `f${++n}.txt`), `${n}\n`);
  gitIn(W, ["add", "-A"]);
  gitIn(W, ["commit", "-q", "-m", `c${n}`]);
  gitIn(W, ["push", "-q", bare, "HEAD:main"]);
  return sha(W);
};
/** The test's own fetch over HTTP: async (gitIn's spawnSync would block the in-process remote's answers). */
async function fetchAsync(cwd: string, ...args: string[]) {
  const p = Bun.spawn(["git", "fetch", "-q", ...args], { cwd, env: { PATH: "/usr/bin:/bin", HOME: cwd, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_TERMINAL_PROMPT: "0" }, stdout: "ignore", stderr: "pipe" });
  if (await p.exited !== 0) throw new Error(`git fetch: ${await new Response(p.stderr).text()}`);
}
const uploads = () => remote.requests.filter((r) => r.path.endsWith("git-upload-pack") || r.path.endsWith("/info/refs")).length;

describe.skipIf(!HTTP_BACKEND)("fetch before a new worktree (Stage 10.3a, D485)", () => {
  beforeAll(async () => {
    remote = gitHttpRemote(join(tmp, "remote"));
    bare = remote.repo("o/n");
    mkdirSync(W, { recursive: true });
    gitIn(W, ["init", "-q", "-b", "main"]);
    moveOn();
    mkdirSync(P, { recursive: true });
    gitIn(P, ["init", "-q", "-b", "main"]);
    gitIn(P, ["remote", "add", "origin", `${remote.base}o/n.git`]);
    gitIn(P, ["config", "http.extraHeader", header(FAKE_GH_TOKEN)]);
    await fetchAsync(P, "origin");
    gitIn(P, ["reset", "-q", "--hard", "origin/main"]);
    gitIn(P, ["remote", "set-head", "origin", "main"]);
    s = await startServer({ home: join(tmp, "home"), env: { HOME: testHome, PIAYN_WORKTREE_FETCH_MS: "1500" } });
    c = client(s.base);
    pid = (await c.post("/api/projects", { path: P })).j.id;
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });

  test("asked: one fetch of that branch, the worktree at the new commit; the list, the settings and a make without fetch reach nothing", async () => {
    const tip = moveOn();
    remote.requests.length = 0;
    expect((await c.get(`/api/projects/${pid}/branches`)).status).toBe(200);
    expect((await c.get(`/api/projects/${pid}/worktree`)).status).toBe(200);
    let r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: "default" });
    expect(r.status).toBe(201);
    expect(sha(wtPath(r.j.id))).not.toBe(tip); // (the cached origin/main)
    expect(remote.requests.length).toBe(0);
    r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: { ref: "refs/remotes/origin/main" }, fetch: true });
    expect(r.status).toBe(201);
    expect(r.j.fetched).toBeUndefined();
    expect(sha(wtPath(r.j.id))).toBe(tip);
    expect(uploads()).toBeGreaterThan(0);
    expect(remote.requests.every((x) => x.path.startsWith("/o/n.git/"))).toBe(true);
    // the project's fetch: on for the default branch
    const tip2 = moveOn();
    expect((await c.post(`/api/projects/${pid}/worktree`, { base: { kind: "default" }, fetch: true })).status).toBe(200);
    r = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(sha(wtPath(r.j.id))).toBe(tip2);
    expect((await c.post(`/api/projects/${pid}/worktree`, { base: null, fetch: null })).status).toBe(200);
    // no tags, no other branch moved, the root's checkout where it was
    expect(gitIn(P, ["tag"]).trim()).toBe("");
    expect(sha(P, "main")).not.toBe(tip2);
  }, 60_000);

  test("a fetch that fails falls back to the cached ref and says why: 401, too slow, the remote down", async () => {
    const cached = sha(P, "refs/remotes/origin/main");
    moveOn();
    gitIn(P, ["config", "http.extraHeader", header("wrong")]);
    let r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: "default", fetch: true });
    expect([r.status, r.j.fetched]).toEqual([201, { failed: "fetch_auth" }]);
    expect(sha(wtPath(r.j.id))).toBe(cached);
    gitIn(P, ["config", "http.extraHeader", header(FAKE_GH_TOKEN)]);
    remote.delayMs = 6000;
    r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: "default", fetch: true });
    expect([r.status, r.j.fetched]).toEqual([201, { failed: "fetch_timeout" }]);
    expect(sha(wtPath(r.j.id))).toBe(cached);
    remote.delayMs = 0;
    remote.stop();
    r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: "default", fetch: true });
    expect([r.status, r.j.fetched]).toEqual([201, { failed: "fetch_failed" }]);
    expect(sha(wtPath(r.j.id))).toBe(cached);
    const log = await waitLog(s, /fetch origin\/main failed \(fetch_failed/);
    expect(log).toMatch(/fetch origin\/main failed \(fetch_auth/);
    expect(log).not.toContain(`${remote.base}o/n.git`);
  }, 60_000);

  test("a local path remote; its uploadpack program and an ext:: transport never run", async () => {
    const marker = join(tmp, "ran-marker"), up = join(tmp, "evil-upload-pack");
    writeFileSync(up, `#!/bin/sh\ntouch '${marker}'\nexec git-upload-pack "$@"\n`);
    chmodSync(up, 0o755);
    gitIn(P, ["remote", "add", "up", bare]);
    gitIn(P, ["config", "remote.up.uploadpack", up]);
    gitIn(P, ["fetch", "-q", "up"]); // (the test's own git, without the server's -c: it would run the program)
    const ranOnce = existsSync(marker);
    expect(ranOnce).toBe(true);
    Bun.spawnSync(["rm", "-f", marker]);
    const tip = moveOn();
    let r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: { ref: "refs/remotes/up/main" }, fetch: true });
    expect([r.status, r.j.fetched]).toEqual([201, undefined]);
    expect(sha(wtPath(r.j.id))).toBe(tip);
    expect(existsSync(marker)).toBe(false);
    gitIn(P, ["remote", "add", "evil", `ext::sh -c touch% ${marker}`]);
    gitIn(P, ["config", "protocol.ext.allow", "always"]);
    gitIn(P, ["update-ref", "refs/remotes/evil/main", "HEAD"]);
    r = await c.post("/api/sessions", { projectId: pid, worktree: true, base: { ref: "refs/remotes/evil/main" }, fetch: true });
    expect([r.status, r.j.fetched]).toEqual([201, { failed: "fetch_failed" }]);
    expect(existsSync(marker)).toBe(false);
  }, 60_000);
});

describe("(Stage 10.3s, SR3 O2a, O10) the fetch's argv", () => {
  test("a login GIT_ALLOW_PROTOCOL (an SSH host's) never lets an ext:: transport run: env -u drops it; --no-prune", () => {
    const Q = join(tmp, "proj-o2"), marker = join(tmp, "o2-marker");
    mkdirSync(Q, { recursive: true });
    gitIn(Q, ["init", "-q", "-b", "main"]);
    writeFileSync(join(Q, "a.txt"), "a\n");
    gitIn(Q, ["add", "-A"]);
    gitIn(Q, ["commit", "-q", "-m", "a"]);
    gitIn(Q, ["remote", "add", "evil", `ext::sh -c touch% ${marker}`]);
    gitIn(Q, ["config", "protocol.ext.allow", "always"]);
    const argv = fetchArgv("posix", { remote: "evil", branch: "main" });
    expect(argv.slice(0, 4)).toEqual(["env", "-u", "GIT_ALLOW_PROTOCOL", "git"]);
    expect(argv).toContain("--no-prune");
    expect(fetchArgv("win32", { remote: "evil", branch: "main" })[0]).toBe("git");
    const env = { PATH: "/usr/bin:/bin", HOME: testHome, GIT_CONFIG_GLOBAL: "/dev/null", ...FETCH_ENV, GIT_ALLOW_PROTOCOL: "ext:file" };
    const run = (a: string[]) => Bun.spawnSync(a, { cwd: Q, env, stdin: "ignore", stdout: "ignore", stderr: "ignore", timeout: 20_000 }).exitCode;
    expect([run(argv) !== 0, existsSync(marker)]).toEqual([true, false]);
    // (the same git without env -u: the login's value lets it run — what the fix is for)
    run(argv.slice(3));
    expect(existsSync(marker)).toBe(true);
  }, 30_000);
});
