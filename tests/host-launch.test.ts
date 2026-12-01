// The server's own programs on this computer (Stage 6.3f, D349; src/host-launch.ts): hostSpawn / hostRun give exactly
// the environment they are given (nothing of the server's), setpriv --pdeathsig KILL first (the program dies with the
// server), its own process group with a group file data/run/pgids/<tag>-<pid> while it runs (the boot reap kills a
// group a dead server left), a group kill on its time limit, an abort, and when the leader exits (what it left behind),
// its output capped. Then a stub server whose bwrap passes only its start probe (src/sandbox.ts bwrapAvailable) and
// logs anything else: push (its jail steps, Stage 6.3f) works with a host-mode project, and nothing asks for bwrap.
// Run: bun test tests/host-launch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { hostArgv, hostRun, hostSpawn, pdeathArgs, SETPRIV } from "../src/host-launch.ts";
import { reapProcessGroups } from "../src/reap.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { FAKE_GH_TOKEN, gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-host-launch-");
const pgids = join(tmp, "pgids");
mkdirSync(pgids, { recursive: true });
const alive = (pid: number) => { try { return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
const gone = (pid: number) => poll(`process ${pid} gone`, () => !alive(pid), { ms: 5000 });
const base = { env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, cwd: tmp, pgids, tag: "testrun" };
const files = () => readdirSync(pgids).filter((n) => n.startsWith("testrun-"));

describe("hostSpawn and hostRun", () => {
  test("exactly the environment given, setpriv first, its own session and group with a group file while it runs; the output capped", async () => {
    process.env.PIAYN_T1_SENTINEL = "server-only";
    try {
      const r = await hostRun({ ...base, argv: ["/bin/sh", "-c", 'env; ps -o pid=,pgid=,sid= -p $$; ls "$0"', join(pgids)], timeoutMs: 10_000, maxBytes: 64 * 1024 });
      const lines = r.stdout.trim().split("\n");
      expect([r.code, r.timedOut, r.truncated]).toEqual([0, false, false]);
      expect(lines.filter((l) => l.includes("=")).sort()).toEqual(["LANG=C.UTF-8", "PATH=/usr/bin:/bin", "PWD=" + tmp].sort());
      const [pid, pgid, sid] = lines.find((l) => /^\s*\d+\s+\d+\s+\d+\s*$/.test(l))!.trim().split(/\s+/).map(Number);
      expect([pgid, sid]).toEqual([pid, pid]);
      expect(lines.at(-1)).toBe(`testrun-${pid}`); // (its group file, while it ran)
    } finally { delete process.env.PIAYN_T1_SENTINEL; }
    expect(files()).toEqual([]);
    expect(hostArgv({ argv: ["/bin/true"], prefix: ["/usr/bin/prlimit", "--nofile=64", "--"] })).toEqual(["/usr/bin/prlimit", "--nofile=64", "--", ...(existsSync(SETPRIV) ? [SETPRIV, "--pdeathsig", "KILL", "--"] : []), "/bin/true"]);
    expect(pdeathArgs().length).toBe(existsSync(SETPRIV) ? 4 : 0);
    const big = await hostRun({ ...base, argv: ["/bin/sh", "-c", "head -c 100000 /dev/zero; head -c 5 /dev/zero >&2"], timeoutMs: 10_000, maxBytes: 1000 });
    expect([big.code, big.stdout.length, big.stderr.length, big.truncated]).toEqual([0, 1000, 5, true]);
  });

  test("what the leader leaves in its group is killed when it exits; a time limit and an abort kill the whole group", async () => {
    const left = await hostRun({ ...base, argv: ["/bin/sh", "-c", "sleep 30 & echo $!"], timeoutMs: 10_000, maxBytes: 1024 });
    expect(left.code).toBe(0);
    await gone(Number(left.stdout.trim()));
    const pidFile = join(tmp, "child-pid");
    const t0 = await hostRun({ ...base, argv: ["/bin/sh", "-c", `sleep 30 & echo $! > ${pidFile}; sleep 30`], timeoutMs: 300, maxBytes: 1024 });
    expect([t0.code, t0.timedOut]).toEqual([null, true]);
    await gone(Number(readFileSync(pidFile, "utf8")));
    const ac = new AbortController();
    const p = hostRun({ ...base, argv: ["/bin/sh", "-c", `sleep 30 & echo $! > ${pidFile}.2; sleep 30`], timeoutMs: 30_000, maxBytes: 1024, signal: ac.signal });
    await poll("the child started", () => existsSync(`${pidFile}.2`) && readFileSync(`${pidFile}.2`, "utf8").trim() !== "");
    ac.abort();
    expect([(await p).code, (await p).timedOut]).toEqual([null, false]);
    await gone(Number(readFileSync(`${pidFile}.2`, "utf8")));
    expect(files()).toEqual([]);
    await expect(hostRun({ ...base, argv: ["/bin/true"], timeoutMs: 1000, maxBytes: 10, signal: AbortSignal.abort() })).rejects.toThrow("aborted");
  });

  test("refused before a spawn: a relative program, a bad variable name, a bad tag; a group file the boot reap reads", async () => {
    for (const o of [{ ...base, argv: ["sh", "-c", "true"] }, { ...base, argv: ["/bin/true"], env: { "A=B": "x" } }, { ...base, argv: ["/bin/true"], tag: "../x" }, { ...base, argv: [] }]) {
      expect(() => hostSpawn(o)).toThrow(/^host launch: /);
    }
    // a run a dead server left: the next start's reap (its group file) kills it
    const h = hostSpawn({ ...base, argv: ["/bin/sleep", "30"] });
    expect(files()).toEqual([`testrun-${h.proc.pid}`]);
    expect(reapProcessGroups(pgids).killed).toEqual([h.proc.pid]);
    await h.proc.exited;
    expect(files()).toEqual([]);
  });

  test.skipIf(!existsSync(SETPRIV))("the program dies with the process that started it (setpriv --pdeathsig KILL)", async () => {
    const script = `const { hostSpawn } = await import(${JSON.stringify(join(ROOT, "src", "host-launch.ts"))});
      const h = hostSpawn({ argv: ["/bin/sleep", "30"], env: { PATH: "/usr/bin:/bin" }, cwd: ${JSON.stringify(tmp)}, pgids: ${JSON.stringify(pgids)}, tag: "orphan" });
      console.log(h.proc.pid); await Bun.sleep(30000);`;
    const parent = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "ignore", env: { PATH: "/usr/bin:/bin" } });
    const reader = parent.stdout.getReader();
    let out = "";
    while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const pid = Number(out.trim());
    // (setpriv has armed the signal once it has exec'd the program)
    await poll("sleep running", () => { try { return readFileSync(`/proc/${pid}/comm`, "utf8") === "sleep\n"; } catch { return false; } });
    parent.kill("SIGKILL");
    await gone(pid);
    reapProcessGroups(pgids); // (its group file, left by the killed parent)
  });
});

// A fake bwrap: bwrapAvailable's start probe (its last argument /bin/true) passes, anything else is logged and fails.
const bwrapLog = join(tmp, "bwrap.log");
const fakeBwrap = join(tmp, "bin", "bwrap");
mkdirSync(join(tmp, "bin"), { recursive: true });
writeFileSync(fakeBwrap, `#!/bin/sh\nfor a in "$@"; do last=$a; done\n[ "$last" = /bin/true ] && exit 0\nprintf '%s\\n' "$*" >> '${bwrapLog}'\necho "bwrap is not here (test)" >&2\nexit 97\n`);
chmodSync(fakeBwrap, 0o755);

describe.skipIf(!HTTP_BACKEND)("a server whose bwrap passes only its start probe (Stage 6.3f, D349)", () => {
  const home = join(tmp, "home"), repo = join(tmp, "repo"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
  let s: Srv, c: Client, remote: GitHttpRemote, pid = "";
  beforeAll(async () => {
    for (const d of [repo, join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
    remote = gitHttpRemote(join(tmp, "remote"));
    remote.repo("acme/api");
    gitIn(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "README"), "api\n");
    gitIn(repo, ["add", "README"]);
    gitIn(repo, ["commit", "-qm", "base"]);
    gitIn(repo, ["push", "-q", remote.path("acme/api"), "main"]);
    gitIn(repo, ["remote", "add", "origin", "https://github.com/acme/api.git"]);
    gitIn(repo, ["checkout", "-qb", "feat"]);
    s = await startServer({ home, env: { HOME: fakeHome, PIAYN_BWRAP: fakeBwrap, PIAYN_GH: join(ROOT, "tests", "fixtures", "fake-gh"), GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined, PIAYN_PUSH_REMOTE: `http://127.0.0.1:${remote.port}/` } });
    c = client(s.base);
    for (const id of ["host-projects", "push"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
    // (a project added while host-projects is on runs on this computer: its own git needs no bwrap either)
    const p = await c.post("/api/projects", { path: repo });
    expect([p.status, p.j.sandbox]).toEqual([201, { set: true, active: true }]);
    pid = String(p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });

  test("push: a preview (its jail steps on the host) and the push land the commit; bwrap was never asked", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    writeFileSync(join(repo, "a.txt"), "one\n");
    gitIn(repo, ["add", "a.txt"]);
    gitIn(repo, ["commit", "-qm", "add a.txt"]);
    const sha = gitIn(repo, ["rev-parse", "HEAD"]).trim();
    const act = (body: unknown) => c.post(`/api/sessions/${id}/push`, body);
    const t1 = await act({ action: "preview" });
    expect(t1.j.preview?.stage).toBe("target");
    const r = await act({ action: "preview", token: t1.j.preview.token, retype: "acme/api" });
    expect([r.status, r.j.preview?.stage, r.j.preview?.sha]).toEqual([200, "ready", sha]);
    const done = await act({ action: "push", token: r.j.preview.token, sha, acks: [] });
    expect(done).toMatchObject({ status: 200, j: { ok: true, pushed: { repo: "acme/api", branch: "feat", sha, newBranch: true } } });
    expect(gitIn(remote.path("acme/api"), ["rev-parse", "refs/heads/feat"]).trim()).toBe(sha);
    expect(s.log()).not.toContain(FAKE_GH_TOKEN);
    expect(existsSync(bwrapLog) ? readFileSync(bwrapLog, "utf8") : "").toBe("");
  }, 60_000);
});
