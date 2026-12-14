// The server's own programs on this computer (Stage 6.3f, D349; src/host-launch.ts): hostSpawn / hostRun give exactly
// the environment they are given (nothing of the server's), no setpriv (Stage 10.5e, D515: what ends it with the server
// is the lifeline, tests/lifeline-marks.test.ts; Stage 10.5h c2, D521: the server's Chrome and its probe are gone), its own process group with a group file data/run/pgids/<tag>-<pid> while it runs (the boot reap kills a
// group a dead server left), a group kill on its time limit, an abort, and when the leader exits (what it left behind),
// its output capped. Then a stub server on this computer: a local project's tools run on the host (push's jail steps,
// Archify and design on the host are asserted in their own files since Stage 7.8e). (Until Stage 7.1j it was given a fake bwrap through PIAYN_BWRAP, which nothing
// has read since Stage 7.0c, D376.)
// Run: bun test tests/host-launch.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ARCHIFY_GIT_ENV, archifyRunEnv } from "../src/archify.ts";
import { writeRequestFile } from "../src/features/archify.ts";
import { hostArgv, hostRun, hostSpawn } from "../src/host-launch.ts";
import { reapProcessGroups } from "../src/reap.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { gitIn } from "./helpers/git-remote.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-host-launch-");
const pgids = join(tmp, "pgids");
mkdirSync(pgids, { recursive: true });
// (Stage 10.6d) ps, on Linux and macOS: alive = ps knows it and it is not a zombie (state Z)
const alive = (pid: number) => { const st = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim(); return st !== "" && !st.startsWith("Z"); };
/** "On this computer": the command sees this process' pid (a pid namespace, the old sandbox's, would not; D348: none now). */
const SEES_US = `kill -0 ${process.pid} && echo sees-us`;
const gone = (pid: number) => poll(`process ${pid} gone`, () => !alive(pid), { ms: 5000 });
const base = { env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, cwd: tmp, pgids, tag: "testrun" };
const files = () => readdirSync(pgids).filter((n) => n.startsWith("testrun-"));

describe("hostSpawn and hostRun", () => {
  test("exactly the environment given, the program first (no setpriv), its own session and group with a group file while it runs; the output capped", async () => {
    process.env.PIAYN_T1_SENTINEL = "server-only";
    try {
      // (Stage 10.6d) the environment as the program gets it: env itself, no shell between (a shell adds its own —
      // PWD everywhere, SHLVL and _ where /bin/sh is bash, macOS)
      const e = await hostRun({ ...base, argv: ["/usr/bin/env"], timeoutMs: 10_000, maxBytes: 64 * 1024 });
      expect([e.code, e.stdout.trim().split("\n").sort()]).toEqual([0, ["LANG=C.UTF-8", "PATH=/usr/bin:/bin"]]);
      // (its pid, group and session: the session from its child python3's os.getsid — a child shares its parent's; ps has
      // no session id column on macOS)
      // (Stage 10.6q) macOS: /usr/bin/python3 is the Command Line Tools' shim (xcrun finds the interpreter): its first start
      // on a CI runner takes seconds, the whole test 2.7-5.0 s there (31 ms on Linux) — the test's limit is 20 s, the time logged
      const t0 = Date.now();
      const r = await hostRun({ ...base, argv: ["/bin/sh", "-c", 'echo "$$ $(ps -o pgid= -p $$) $(/usr/bin/python3 -c \'import os; print(os.getsid(0))\')"; ls "$0"', join(pgids)], timeoutMs: 15_000, maxBytes: 64 * 1024 });
      console.log(`host-launch: the session's line (sh, ps, python3) in ${Date.now() - t0} ms`);
      const lines = r.stdout.trim().split("\n");
      expect([r.code, r.timedOut, r.truncated]).toEqual([0, false, false]);
      const [pid, pgid, sid] = lines.find((l) => /^\s*\d+\s+\d+\s+\d+\s*$/.test(l))!.trim().split(/\s+/).map(Number);
      expect([pgid, sid]).toEqual([pid, pid]);
      expect(lines.at(-1)).toBe(`testrun-${pid}`); // (its group file, while it ran)
    } finally { delete process.env.PIAYN_T1_SENTINEL; }
    expect(files()).toEqual([]);
    expect(hostArgv({ argv: ["/bin/true"], prefix: ["/usr/bin/prlimit", "--nofile=64", "--"] })).toEqual(["/usr/bin/prlimit", "--nofile=64", "--", "/bin/true"]);
    const big = await hostRun({ ...base, argv: ["/bin/sh", "-c", "head -c 100000 /dev/zero; head -c 5 /dev/zero >&2"], timeoutMs: 10_000, maxBytes: 1000 });
    expect([big.code, big.stdout.length, big.stderr.length, big.truncated]).toEqual([0, 1000, 5, true]);
  }, 20_000);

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

  test("a program whose starter was killed outright: its group file names it and the reap ends it (Stage 10.5e: no setpriv)", async () => {
    const script = `const { hostSpawn } = await import(${JSON.stringify(join(ROOT, "src", "host-launch.ts"))});
      const h = hostSpawn({ argv: ["/bin/sleep", "30"], env: { PATH: "/usr/bin:/bin" }, cwd: ${JSON.stringify(tmp)}, pgids: ${JSON.stringify(pgids)}, tag: "orphan" });
      console.log(h.proc.pid); await Bun.sleep(30000);`;
    const parent = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "ignore", env: { PATH: "/usr/bin:/bin" } });
    const reader = parent.stdout.getReader();
    let out = "";
    while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const pid = Number(out.trim());
    expect(readFileSync(join(pgids, `orphan-${pid}`), "utf8")).toBe(`${pid} ${pid}\n`);
    parent.kill("SIGKILL");
    await parent.exited;
    expect(alive(pid)).toBe(true); // (nothing but the lifeline or the reap ends it now)
    expect(reapProcessGroups(pgids).killed).toContain(pid);
    await gone(pid);
    expect(existsSync(join(pgids, `orphan-${pid}`))).toBe(false);
  });
});

describe("an Archify request's file, written by the server (Stage 6.3g, src/features/archify.ts writeRequestFile)", () => {
  test("a link left in the request's folder is replaced, never followed; a request's folder that is a link, a bad name or file: refused", () => {
    const dir = join(tmp, "archify-dir"), outside = join(tmp, "outside.txt");
    mkdirSync(join(dir, "req"), { recursive: true });
    writeFileSync(outside, "keep");
    symlinkSync(outside, join(dir, "req", "candidate.json"));
    expect(writeRequestFile(dir, "req", "candidate.json", "{}")).toBeUndefined();
    expect([readFileSync(outside, "utf8"), lstatSync(join(dir, "req", "candidate.json")).isFile(), readFileSync(join(dir, "req", "candidate.json"), "utf8")]).toEqual(["keep", true, "{}"]);
    expect(writeRequestFile(dir, "new-req", "candidate.archify.md", "# x")).toBeUndefined();
    expect([statSync(join(dir, "new-req")).mode & 0o777, readFileSync(join(dir, "new-req", "candidate.archify.md"), "utf8")]).toEqual([0o700, "# x"]);
    mkdirSync(join(tmp, "elsewhere"), { recursive: true });
    symlinkSync(join(tmp, "elsewhere"), join(dir, "linked"));
    expect(writeRequestFile(dir, "linked", "candidate.json", "{}")).toBe("the request's folder is not a folder");
    expect(readdirSync(join(tmp, "elsewhere"))).toEqual([]);
    for (const [n, f] of [["../up", "candidate.json"], ["Up", "candidate.json"], ["req", "other.json"], ["req", "../x"]]) expect(writeRequestFile(dir, n!, f!, "x")).toBe("not a request's file");
    expect(readdirSync(join(dir, "req"))).toEqual(["candidate.json"]); // (no temporary file left)
  });

  // (review: Archify's --repo-root git, explainer/sources.mjs, sets no environment of its own, and the repository's
  // config is the agent's: a promisor remote would fetch, running its upload-pack, on the host)
  // (Stage 10.6ap) its git processes are the test's time: 1.1-2.8 s on macOS CI under the suite's load, 5.0 s once (run
  // 48042887493), 18 ms on Linux. So the fewest: b's settings are its config file (was a git config each, 5), the commit's
  // id is read from its ref file; what is left is A's three, b's init and the two asks (the second a real lazy fetch:
  // upload-pack, index-pack); the time of each part is logged. And git is git's own program (its exec path first in
  // PATH): macOS' /usr/bin/git is the Command Line Tools' shim (xcrun finds git each time) — one git there took
  // 70-180 ms on CI (run 48047932794: the repositories 618 ms, a lone rev-parse 184 ms).
  test("Archify's git reads objects only: a promisor remote's upload-pack never runs with its environment (without it, it does)", () => {
    const a = join(tmp, "promisor-a"), b = join(tmp, "promisor-b"), marker = join(tmp, "promisor-ran"), pack = join(tmp, "promisor-pack");
    const tx = Date.now();
    // (asked once with this process' environment: its HOME and TMPDIR, as the other tests' git, rather than gitIn's)
    const exec = Bun.spawnSync(["git", "--exec-path"], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim();
    expect(exec).toMatch(/^\//);
    const PATH = `${exec}:/usr/bin:/bin`;
    const t0 = Date.now();
    for (const d of [a, b]) mkdirSync(d, { recursive: true });
    gitIn(a, ["init", "-q", "-b", "main"], { PATH });
    writeFileSync(join(a, "f"), "x\n");
    gitIn(a, ["add", "f"], { PATH });
    gitIn(a, ["commit", "-qm", "one"], { PATH });
    const sha = readFileSync(join(a, ".git", "refs", "heads", "main"), "utf8").trim();
    expect(sha).toMatch(/^[0-9a-f]{40}$/);
    writeFileSync(pack, `#!/bin/sh\ntouch '${marker}'\nexec git-upload-pack "$@"\n`);
    chmodSync(pack, 0o755);
    gitIn(b, ["init", "-q"], { PATH });
    const q = (s: string) => JSON.stringify(s);
    writeFileSync(join(b, ".git", "config"), `[core]\n\trepositoryformatversion = 1\n\tbare = false\n[extensions]\n\tpartialClone = origin\n[remote "origin"]\n\turl = ${q(a)}\n\tpromisor = true\n\tuploadpack = ${q(pack)}\n`);
    const t1 = Date.now();
    const ask = (env: Record<string, string>) => Bun.spawnSync(["git", "--no-replace-objects", "-C", b, "rev-parse", "--verify", `${sha}^{commit}`], { env: { PATH, HOME: tmp, ...env } });
    expect([ask(ARCHIFY_GIT_ENV).exitCode !== 0, existsSync(marker)]).toEqual([true, false]);
    const t2 = Date.now();
    expect(archifyRunEnv("/h", "/t", "/c")).toMatchObject({ ...ARCHIFY_GIT_ENV, HOME: "/h", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/c" }); // (Stage 7.9h, D413: the shared cache)
    expect([ask({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }).exitCode, existsSync(marker)]).toEqual([0, true]);
    console.log(`host-launch: git's exec path in ${t0 - tx} ms, the promisor repositories in ${t1 - t0} ms, Archify's ask ${t2 - t1} ms, the lazy fetch ${Date.now() - t2} ms`);
  });
});

// (Stage 7.8e: the push, Archify and design tests that were here are asserted where those features are tested —
// tests/push-http.test.ts "a first target", tests/archify-tool.test.ts (the Chrome server's finalize), tests/design-tool.test.ts
// "/skill:design opens it"; the server without bwrap's log lines are asserted in the bash test below)
describe("a project on the host (Stage 6.3f, D349)", () => {
  const home = join(tmp, "home"), repo = join(tmp, "repo");
  let s: Srv, c: Client, pid = "";
  beforeAll(async () => {
    mkdirSync(repo, { recursive: true });
    s = await startServer({ home });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: repo });
    expect([p.status, "sandbox" in p.j]).toEqual([201, false]);
    pid = String(p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); });

  // (Stage 6.4a, D351) every local project runs on this computer (Stage 6.5a, D353: the host mode's switch is gone)
  test("a project runs its bash, file tools, \"!cmd\" and the server's git on this computer", async () => {
    const plain = join(tmp, "plain");
    mkdirSync(plain, { recursive: true });
    gitIn(plain, ["init", "-q", "-b", "main"]);
    writeFileSync(join(plain, "tracked.md"), "one\n");
    gitIn(plain, ["add", "-A"]);
    gitIn(plain, ["commit", "-qm", "init"]);
    const p = await c.post("/api/projects", { path: plain });
    expect(p.status).toBe(201);
    const id = String((await c.post("/api/sessions", { projectId: p.j.id })).j.id);
    const [b] = await runTools(c, id, `STUB_TOOL:bash ${JSON.stringify({ command: `${SEES_US}; echo "HOME=$HOME"; pwd; hostname` })}`);
    const out = String(b.output);
    expect([b.status, out.includes("sees-us\n"), out.includes(`HOME=${hostHomeOf(home)}`), out.includes(plain), out.includes("piayn-sandbox")]).toEqual(["done", true, true, true, false]);
    const [w] = await runTools(c, id, `STUB_TOOL:write ${JSON.stringify({ path: "tracked.md", content: "two\n" })}`);
    expect([w.status, readFileSync(join(plain, "tracked.md"), "utf8")]).toEqual(["done", "two\n"]);
    // (Stage 11.7q from tests/host-mode.test.ts) a path outside the project too
    // (Stage 12.1v, D624: write under the system's temporary folders outside the project and the commands' HOME is refused)
    const outside = join(hostHomeOf(home), "outside-w.txt");
    const [wo] = await runTools(c, id, `STUB_TOOL:write ${JSON.stringify({ path: outside, content: "from the agent" })}`);
    expect([wo.status, readFileSync(outside, "utf8")]).toEqual(["done", "from the agent"]);
    // the server's own git (the tree's change marks) and "!cmd" (the session's shell, src/shell.ts)
    const st = await c.get(`/api/sessions/${id}/tree/status`);
    expect([st.status, st.j.git, st.j.files]).toEqual([200, true, [{ path: "tracked.md", status: "M" }]]);
    expect((await c.post(`/api/sessions/${id}/shell`, { command: SEES_US, context: false })).status).toBe(202);
    const card = await pollState(c, id, (x) => !x.shell && (x.items ?? []).find((i: any) => i.type === "shell" && i.status === "done"), { what: "the !cmd card" });
    expect([card.code, card.output]).toEqual([0, "sees-us\n"]);
    // (Stage 6.4e: a server needs no bwrap: before, "bubblewrap (bwrap) is not usable here; refusing to run tools unsandboxed")
    expect(s.log()).not.toContain("orphaned sandbox"); // (Stage 7.0c, D376: no reaper of old sandboxes any more)
    expect(s.log()).not.toContain("warning: no /usr/bin/set"); // (Stage 6.4i: setsid and setpriv are here)
  }, 60_000);

  // (Stage 11.7q: from tests/host-mode.test.ts, on this server)
  test("(Stage 6.5a, D353) no switch, no route, no row field: the extensions list has no host-projects (its POST: 404), POST .../sandbox 404, rows have no sandbox, a project added stores none", async () => {
    const ext = (await c.get("/api/extensions")).j.extensions as any[];
    expect([ext.length > 0, ext.some((x) => x.id === "host-projects")]).toEqual([true, false]);
    const on = await c.post("/api/extensions", { id: "host-projects", on: true });
    expect([on.status, on.j.code]).toEqual([404, "unknown_extension"]);
    for (const body of [{ sandbox: false, path: repo }, { sandbox: true }, {}]) {
      const r = await c.post(`/api/projects/${pid}/sandbox`, body);
      expect([r.status, r.j.code]).toEqual([404, undefined]);
    }
    expect("sandbox" in ((await c.get("/api/projects")).j.projects as any[]).find((x) => x.id === pid)).toBe(false);
    const stored = JSON.parse(readFileSync(join(home, "data", "projects.json"), "utf8")).projects.find((x: any) => x.id === pid);
    expect([stored.path, "sandboxOff" in stored]).toEqual([realpathSync(repo), false]);
    await waitLog(s, `project ${pid} added: ${stored.path}`);
  });

  // (Stage 6.4b, D351) one pool of file helpers on this computer: PiP's own uploads and the Archify viewer too
  test("PiP's own uploads and the Archify viewer go through the server's file helpers on this computer", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pip = String((await c.post("/api/pip/open", {})).j.id);
    const up = await c.post(`/api/sessions/${pip}/uploads`, { name: "shot.png", data: PNG });
    expect([up.status, up.j.path]).toEqual([201, `uploads/${pip}/shot.png`]);
    expect((await fetch(`${s.base}/api/sessions/${pip}/uploads/shot.png`)).status).toBe(200);
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const folder = join(home, "data", "archify", id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "a.md"), "# the artifact\n");
    const v = await c.get(`/api/sessions/${id}/view?path=${encodeURIComponent(join(folder, "a.md"))}`);
    expect([v.status, v.j.text]).toEqual([200, "# the artifact\n"]);
  }, 60_000);
});
