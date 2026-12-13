// The projects' runner (Stage 6.4a, D351, src/project-runner.ts: every local project's tools run on this computer, the
// way a host-mode project's did since Stage 4.7c): what tests/sandbox-run.test.ts, sandbox-launch.test.ts,
// sandbox-run-kill.test.ts and host-mode.test.ts's "ProjectSandboxes in host mode" checked of the server's own commands,
// now on the host. A project's entry: its shell script (its own session recorded under data/run/pgids/host/<id>,
// exactly hostToolEnv's environment: no variable of the server's), its file helper on this computer, the file tools'
// paths not confined; run(): argv as it is (no shell parses it), the cwd inside the project root, exit codes, stdin,
// the per-stream cap, stdoutTo (Stage 3.5c), timeout / abort / release() killing the whole process group (right after
// the spawn too), the grace a killed run waits for output a process outside the group holds; spawnLong(); the launch
// checks run() and spawnLong() share (Stage 5.5h); git() with its fixed safety options and no global config (Stage
// 4.7h). HOME is always a temporary folder: no test runs anything with the developer's real HOME. Run:
//   bun test tests/host-runner.test.ts
import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { git, GIT_SAFE_ARGS, gitSafeEnv, ProjectRunners, run, RUN_KILL_GRACE_MS, spawnLong, type ProjectRunner, type RunResult } from "../src/project-runner.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { HOST_PATH, hostPidDir, hostShellScript, hostToolEnv } from "../src/host-shell.ts";
import { reapProcessGroups } from "../src/reap.ts";
import * as reapAsync from "../src/reap-async.ts";
import { RunMark } from "../src/run-mark.ts";
import { argsOf, startupEnvNames } from "../src/platform/proc.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = tmpHome("piayn-runner-");
// (Stage 10.6d) Process facts from ps, on Linux and macOS (no /proc there): a zombie (state Z) is not alive. "On this
// computer" is a command that sees this process' pid (a pid namespace, the old sandbox's, would not: D348, none now).
const SEES_US = `kill -0 ${process.pid} && echo sees-us`;
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const alive = (pid: number) => { const st = Bun.spawnSync(["ps", "-o", "stat=", "-p", String(pid)], { stdout: "pipe", stderr: "ignore" }).stdout.toString().trim(); return st !== "" && !st.startsWith("Z"); };
/** The live sleeps whose argument is `part` (not a shell whose command line names it). */
const withMark = (part: string) => Bun.spawnSync(["ps", "-A", "-ww", "-o", "pid=,stat=,args="], { stdout: "pipe", stderr: "ignore" }).stdout.toString().split("\n").map((l) => /^\s*(\d+)\s+(\S+)\s+(.*)$/.exec(l)).filter((m) => m && !m[2]!.startsWith("Z") && m[3] === `sleep ${part}`).map((m) => Number(m![1]));
/** setsid(1) on Linux and macOS (tests/fixtures/own-session). */
const OWN_SESSION = join(ROOT, "tests", "fixtures", "own-session");
// Linux only: util-linux's prlimit (the file size limit on a child; macOS has none) — tests/test-platform-lint.test.ts L2
const LINUX_ONLY = process.platform === "linux";
if (!LINUX_ONLY) console.warn(`tests/host-runner.test.ts: "stdoutTo: a write error" skipped on ${process.platform} (Linux only: prlimit)`);
const until = (f: () => boolean, ms: number, what: string) => poll(what, f, { ms, every: 15 });

const runDir = join(tmp, "run"), pgids = join(runDir, "pgids"), hostHome = join(tmp, "hosthome"), outside = join(tmp, "outside");
const P = join(tmp, "proj");
for (const d of [pgids, hostHome, outside, join(P, "sub", "deep")]) mkdirSync(d, { recursive: true });
writeFileSync(join(P, "hello.txt"), "hi\n");
const proj = { id: "prunaaaaaaa", path: realpathSync(P) };
let runners: ProjectRunners, runner: ProjectRunner;
beforeAll(async () => {
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  process.env.HOSTRUN_LEAK = "leaked"; // a server variable that must not reach a command
  runners = new ProjectRunners({ runDir, pgids, helperJs, hostHome, hostEnv: (h) => hostToolEnv(h, {}) });
  runner = runners.get(proj);
});
afterAll(() => { runners?.stop(); delete process.env.HOSTRUN_LEAK; for (const m of ["31.", "40.", "41.", "47."]) for (const pid of withMark(`${m}${TAG}`)) try { process.kill(pid, "SIGKILL"); } catch {} });

describe("a project's entry", () => {
  test("run(): on this computer (it sees this process), in the folder, exactly the project's environment (HOME the given one, none of the server's), this process's umask (piayn sets none, D571); the shell script names no bwrap", async () => {
    expect(runner.env.HOME).toBe(hostHome);
    const r = await run(runner, ["bash", "-c", `${SEES_US}; ` + 'pwd; echo "HOME=$HOME LEAK=${HOSTRUN_LEAK:-none} PIAYN=$(env | grep -c ^PIAYN_)"; env | cut -d= -f1 | sort | tr "\\n" " "; echo; echo new > made.txt'], { env: { EXTRA_VAR: "x y" } });
    const [ns, pwd, vars, names] = r.stdout.trim().split("\n");
    // (Stage 10.5b, D512) the one piayn variable: the server's marker, PIAYN_RUN=<nonce> (src/reap.ts sweeps it)
    expect([r.code, ns, pwd, vars]).toEqual([0, "sees-us", proj.path, `HOME=${hostHome} LEAK=none PIAYN=1`]);
    expect(Object.keys(runner.env).filter((k) => !["PATH", "HOME", "LANG", "TERM", "TZ", "USER", "LOGNAME", "PIAYN_RUN"].includes(k))).toEqual([]);
    expect(runners.mark.sweeps()).toEqual([runner.env.PIAYN_RUN]);
    expect(runner.env.PIAYN_RUN).toMatch(/^[0-9a-f]{32}$/);
    expect(names!.trim().split(" ").filter((n) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(n)).sort()).toEqual([...Object.keys(runner.env), "EXTRA_VAR"].sort());
    expect([readFileSync(join(P, "made.txt"), "utf8"), mode(join(P, "made.txt"))]).toEqual(["new\n", (0o666 & ~process.umask()).toString(8)]);
    expect(readFileSync(runner.shellPath, "utf8")).not.toContain("bwrap");
    expect(await runner.lspHost!()).toMatchObject({ runtime: process.execPath }); // the server's bun, the packages' own folder
    expect((await runner.lspHost!()).bundle).not.toStartWith("/run/piayn");
  });

  test("argv is passed as it is: no shell expansion, quoting or command chaining; by id, by project; bad argv and env refused", async () => {
    const args = ["$HOME", "; touch pwned", "`id`", "$(id)", "a'b\"c", "*", "", "--x"];
    expect(await run(runner, ["printf", "%s|", ...args])).toEqual({ code: 0, stdout: args.map((a) => `${a}|`).join(""), stderr: "", truncated: false, timedOut: false });
    expect(existsSync(join(P, "pwned"))).toBe(false);
    expect((await runners.run(proj.id, ["echo", "by id"])).stdout).toBe("by id\n");
    expect((await runners.run(proj, ["echo", "by project"])).stdout).toBe("by project\n");
    await expect(runners.run("pnosuchproj", ["true"])).rejects.toThrow(/no runner for project pnosuchproj/); // a rejection, not a synchronous throw
  });

  test("the launch checks run() and spawnLong() share (Stage 5.5h): the same refusals, and each one's order", async () => {
    writeFileSync(join(P, "file.txt"), "x");
    const why = async (p: Promise<unknown>) => { try { await p; return "started"; } catch (e: any) { return String(e?.message); } };
    const cases: [string, string[], Record<string, any>][] = [
      ["no argv", [], {}], ["empty name", [""], {}], ["NUL", ["echo", "a\0b"], {}], ["not a string", [1 as any], {}],
      ["option as name", ["-c", "env"], {}], ["-a", ["-a", "x", "true"], {}], ["= with env", ["X=1"], { env: { A: "1" } }],
      ["bad env name", ["true"], { env: { "A-B": "1" } }], ["NUL env value", ["true"], { env: { A: "a\0" } }],
      ["outside", ["true"], { cwd: ".." }], ["absolute outside", ["true"], { cwd: "/etc" }],
      ["missing folder", ["true"], { cwd: "missing" }], ["a file", ["true"], { cwd: "file.txt" }],
      ["= with env, missing folder", ["X=1"], { env: { A: "1" }, cwd: "missing" }],
      ["bad env, missing folder", ["true"], { env: { "A-B": "1" }, cwd: "missing" }], ["option, bad env", ["-x"], { env: { "A-B": "1" } }],
    ];
    const got: Record<string, [string, string]> = {};
    for (const [name, argv, opts] of cases) got[name] = [await why(run(runner, argv, opts)), await why(spawnLong(runner, argv, opts))];
    expect(got).toEqual({
      "no argv": ["invalid argv", "invalid argv"], "empty name": ["invalid argv", "invalid argv"], "NUL": ["invalid argv", "invalid argv"],
      "not a string": ["invalid argv", "invalid argv"], "option as name": ["invalid argv", "invalid argv"], "-a": ["invalid argv", "invalid argv"],
      "= with env": ["invalid argv", "invalid argv"],
      "bad env name": ["invalid environment variable: A-B", "invalid environment variable: A-B"],
      "NUL env value": ["invalid environment variable: A", "invalid environment variable: A"],
      "outside": ["path outside the project: ..", "path outside the project: .."],
      "absolute outside": ["path outside the project: /etc", "path outside the project: /etc"],
      "missing folder": ["not a folder in the project: missing", "not a folder in the project: missing"],
      "a file": ["not a folder in the project: file.txt", "not a folder in the project: file.txt"],
      // run checks "=" after the cwd (and only with an env); spawnLong with the argv
      "= with env, missing folder": ["not a folder in the project: missing", "invalid argv"],
      "bad env, missing folder": ["invalid environment variable: A-B", "invalid environment variable: A-B"],
      "option, bad env": ["invalid argv", "invalid argv"],
    });
    expect(runner.running.size).toBe(0);
  });

  test("cwd: the root by default, a folder inside it (a link inside resolved), never outside (.., absolute, a link out)", async () => {
    expect((await run(runner, ["pwd"])).stdout).toBe(`${proj.path}\n`);
    expect((await run(runner, ["pwd"], { cwd: "sub/deep" })).stdout).toBe(`${join(proj.path, "sub", "deep")}\n`);
    expect((await run(runner, ["pwd"], { cwd: join(proj.path, "sub") })).stdout).toBe(`${join(proj.path, "sub")}\n`);
    symlinkSync(tmp, join(P, "out-link"));
    symlinkSync(join(P, "sub"), join(P, "in-link"));
    expect((await run(runner, ["pwd"], { cwd: "in-link" })).stdout).toBe(`${join(proj.path, "sub")}\n`);
    for (const bad of ["..", "/etc", tmp, "out-link", "sub/../../run"]) await expect(run(runner, ["pwd"], { cwd: bad })).rejects.toThrow(/outside the project/);
  });

  test("exit codes, stderr, a missing command, stdin (else /dev/null)", async () => {
    expect(await run(runner, ["bash", "-c", "echo out; echo err >&2; exit 3"])).toEqual({ code: 3, stdout: "out\n", stderr: "err\n", truncated: false, timedOut: false });
    const missing = await run(runner, ["no-such-command-xyz"]);
    expect([missing.code, missing.stderr.includes("no-such-command-xyz")]).toEqual([127, true]);
    expect((await run(runner, ["cat"], { stdin: "line 1\nline 2\n" })).stdout).toBe("line 1\nline 2\n");
    expect((await run(runner, ["cat"], { stdin: new Uint8Array([104, 105]) })).stdout).toBe("hi");
    expect((await run(runner, ["cat"])).stdout).toBe("");
  });

  test("output cap per stream: truncated, the exit status kept, UTF-8 decoded from bytes; keepTail", async () => {
    const r = await run(runner, ["bash", "-c", "head -c 300000 /dev/zero | tr '\\0' a; echo e >&2"], { maxBytes: 1000 });
    expect([r.code, r.stdout, r.stderr, r.truncated]).toEqual([0, "a".repeat(1000), "e\n", true]);
    const u = await run(runner, ["printf", "%s", "가나다"], { maxBytes: 4 }); // 3 bytes each: the cut second one becomes U+FFFD
    expect([u.stdout, u.truncated]).toEqual(["가�", true]);
    expect((await run(runner, ["printf", "%s", "가나다"], { maxBytes: 9 })).truncated).toBe(false);
    const tl = await run(runner, ["bash", "-c", "head -c 300000 /dev/zero | tr '\\0' a; echo END"], { maxBytes: 1000, keepTail: true });
    expect([tl.code, tl.stdout.length, tl.stdout.endsWith("aaaEND\n"), tl.truncated]).toEqual([0, 1000, true, true]);
    const small = await run(runner, ["printf", "%s", "short"], { maxBytes: 1000, keepTail: true });
    expect([small.stdout, small.truncated]).toEqual(["short", false]);
  });

  test("stdoutTo (Stage 3.5c): stdout bytes into a new host file, mode 600, capped by a kill; stderr as before; refusals leave no file", async () => {
    const out = join(tmp, "sink");
    mkdirSync(out, { recursive: true });
    const all = new Uint8Array(256).map((_, i) => i);
    const f1 = join(out, "all.bin");
    expect(await run(runner, ["bash", "-c", "cat; echo e >&2"], { stdin: all, stdoutTo: f1 })).toEqual({ code: 0, stdout: "", stderr: "e\n", truncated: false, timedOut: false });
    expect([new Uint8Array(readFileSync(f1)), mode(f1)]).toEqual([all, "600"]);
    const big = Buffer.alloc(3 * 1024 * 1024);
    for (let i = 0; i < big.length; i++) big[i] = (i * 7 + (i >> 11)) & 0xff;
    const f2 = join(out, "big.bin");
    expect(await run(runner, ["cat"], { stdin: big, stdoutTo: f2, maxBytes: big.length })).toMatchObject({ code: 0, truncated: false });
    expect(readFileSync(f2).equals(big)).toBe(true);
    // stderr beside a sink keeps at most RUN_MAX_BYTES (1 MiB) and is cut silently: truncated is about the file alone
    const f2e = join(out, "err.bin");
    const re = await run(runner, ["bash", "-c", "printf out; head -c 1100000 /dev/zero | tr '\\0' e >&2"], { stdoutTo: f2e, maxBytes: 4 * 1024 * 1024 });
    expect([re.code, re.stderr.length, re.truncated, readFileSync(f2e, "utf8")]).toEqual([0, 1024 * 1024, false, "out"]);
    // past the cap: the command (which would never end by itself) is killed, the file holds exactly the cap
    const f3 = join(out, "cap.bin");
    const t0 = Date.now();
    expect(await run(runner, ["yes"], { stdoutTo: f3, maxBytes: 1000, timeoutMs: 20000 })).toMatchObject({ code: null, stdout: "", truncated: true, timedOut: false });
    expect([Date.now() - t0 < 5000, readFileSync(f3, "utf8")]).toEqual([true, "y\n".repeat(500)]);
    const f4 = join(out, "fail.bin");
    expect(await run(runner, ["bash", "-c", "printf head; exit 3"], { stdoutTo: f4 })).toMatchObject({ code: 3, stdout: "", truncated: false });
    expect(readFileSync(f4, "utf8")).toBe("head");
    // refused before anything runs: an existing file (left as it was), a link (even a dangling one: never followed),
    // a relative path, keepTail, an aborted signal, a bad cwd; a refused run creates no file
    const ran = join(P, `sink-ran-${TAG}`);
    const touch = ["bash", "-c", `touch ${ran}`];
    await expect(run(runner, touch, { stdoutTo: f1 })).rejects.toThrow(/EEXIST/);
    expect(new Uint8Array(readFileSync(f1))).toEqual(all);
    symlinkSync(join(out, "link-target"), join(out, "link"));
    await expect(run(runner, touch, { stdoutTo: join(out, "link") })).rejects.toThrow(/EEXIST/);
    expect(existsSync(join(out, "link-target"))).toBe(false);
    await expect(run(runner, touch, { stdoutTo: "rel.bin" })).rejects.toThrow(/invalid stdoutTo/);
    await expect(run(runner, touch, { stdoutTo: join(out, "tail.bin"), keepTail: true })).rejects.toThrow(/keepTail/);
    const ac = new AbortController();
    ac.abort();
    await expect(run(runner, touch, { stdoutTo: join(out, "ab.bin"), signal: ac.signal })).rejects.toThrow(/aborted/);
    await expect(run(runner, touch, { stdoutTo: join(out, "cwd.bin"), cwd: "missing" })).rejects.toThrow(/not a folder/);
    expect(["tail.bin", "ab.bin", "cwd.bin"].map((f) => existsSync(join(out, f)))).toEqual([false, false, false]);
    expect([existsSync(ran), runner.running.size]).toEqual([false, 0]);
  });

  test.skipIf(!LINUX_ONLY)("stdoutTo: a write error (file size limit) kills the command and rejects at once", async () => {
    // a child process under RLIMIT_FSIZE (SIGXFSZ ignored): its writes past the limit come back short, then EFBIG, as on
    // a full disk; the endless command must be killed then, not left blocked on a full pipe until its timeout
    const dir = join(tmp, `efbig-${TAG}`);
    mkdirSync(join(dir, "proj"), { recursive: true });
    const LIMIT = 4 * 1024 * 1024;
    const src = join(import.meta.dir, "..", "src");
    writeFileSync(join(dir, "child.ts"), `
      import { mkdirSync, statSync } from "node:fs";
      import { join } from "node:path";
      import { buildFsHelper } from ${JSON.stringify(join(src, "fs-pool.ts"))};
      import { ProjectRunners, run } from ${JSON.stringify(join(src, "project-runner.ts"))};
      process.on("SIGXFSZ", () => {});
      const d = ${JSON.stringify(dir)}, runDir = join(d, "run");
      mkdirSync(join(runDir, "pgids"), { recursive: true });
      await buildFsHelper(join(runDir, "fs-helper.js"), true);
      const runners = new ProjectRunners({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), hostHome: d, hostEnv: () => ({ PATH: ${JSON.stringify(HOST_PATH)}, HOME: d }) });
      const runner = runners.get({ id: "prunefbigaa", path: join(d, "proj") });
      const f = join(d, "out.bin"), t0 = Date.now();
      let res;
      try { res = { result: await run(runner, ["yes"], { stdoutTo: f, maxBytes: ${16 * LIMIT}, timeoutMs: 20000 }) }; }
      catch (e) { res = { error: String(e?.code ?? e?.message) }; }
      console.log(JSON.stringify({ ...res, ms: Date.now() - t0, size: statSync(f).size, running: runner.running.size }));
      await runners.stop();
    `);
    const p = Bun.spawn(["/usr/bin/prlimit", `--fsize=${LIMIT}`, process.execPath, join(dir, "child.ts")], { stdout: "pipe", stderr: "pipe", env: process.env });
    const [outText, errText, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect({ code, err: code === 0 ? "" : errText }).toEqual({ code: 0, err: "" });
    const r = JSON.parse(outText.trim().split("\n").pop()!);
    expect([r.error, r.size, r.running, r.ms < 5000]).toEqual(["EFBIG", LIMIT, 0, true]);
  }, 30_000);

  test("a timeout and an abort kill the whole process group, a background child too", async () => {
    const t0 = Date.now();
    const out = join(P, "bgpid");
    const r = await run(runner, ["bash", "-c", `sleep 31.${TAG} & echo $! > ${out}; sleep 30`], { timeoutMs: 600 });
    expect([r.timedOut, r.code, Date.now() - t0 < 5000]).toEqual([true, null, true]);
    const pid = Number(readFileSync(out, "utf8"));
    await until(() => !alive(pid), 3000, "the background sleep to die");
    expect(readdirSync(hostPidDir(pgids, proj.id)).length).toBeGreaterThan(0); // its shell script's pidfile (the startup reaper's)
    const ac = new AbortController();
    const p = run(runner, ["sleep", "30"], { signal: ac.signal });
    await until(() => runner.running.size === 1, 3000, "the run in flight");
    ac.abort();
    expect(await p).toMatchObject({ code: null, timedOut: false });
    expect(runner.running.size).toBe(0);
    await expect(run(runner, ["true"], { signal: ac.signal })).rejects.toThrow(/aborted/);
  });

  test("abort, timeout and release() at 0-15 ms after the spawn resolve promptly and leave nothing of the command", async () => {
    const cmd = ["bash", "-c", `sleep 31.${TAG} & sleep 30`];
    const settles = async (p: Promise<RunResult>, ms: number) => Promise.race([p, Bun.sleep(ms).then(() => "hung" as const)]);
    const got: string[] = [];
    await Promise.all(Array.from({ length: 16 }, async (_, d) => {
      const ac = new AbortController();
      const p = run(runner, cmd, { signal: ac.signal });
      setTimeout(() => ac.abort(), d);
      const r = await settles(p, 5000);
      got.push(r === "hung" ? `abort ${d} hung` : r.code === null && !r.timedOut ? "ok" : `abort ${d} ${JSON.stringify(r)}`);
    }));
    await Promise.all(Array.from({ length: 16 }, async (_, d) => {
      const r = await settles(run(runner, cmd, { timeoutMs: d }), 5000);
      got.push(r === "hung" ? `timeout ${d} hung` : r.code === null && r.timedOut ? "ok" : `timeout ${d} ${JSON.stringify(r)}`);
    }));
    for (let d = 0; d < 16; d += 3) {
      const q = { id: `pkillr${String(d).padStart(5, "0")}`, path: proj.path };
      const p = runners.run(q, cmd);
      setTimeout(() => runners.release(q.id), d);
      const r = await settles(p, 5000);
      got.push(r === "hung" ? `release ${d} hung` : r.code === null && !r.timedOut ? "ok" : `release ${d} ${JSON.stringify(r)}`);
    }
    expect(got.filter((g) => g !== "ok")).toEqual([]);
    expect(runner.running.size).toBe(0);
    await until(() => withMark(`31.${TAG}`).length === 0, 3000, "nothing of the commands left");
  }, 30_000);

  test("a process that left the group holds the output: a killed run ends RUN_KILL_GRACE_MS after its leader, not before", async () => {
    const ac = new AbortController();
    // (Stage 10.5b: a setsid child whose parent still runs is below the leader, and the kill ends it with the group —
    // tests/lifeline.test.ts; this one's parent, the subshell, ended at once: out of the group and the tree)
    const p = run(runner, ["bash", "-c", `('${OWN_SESSION}' sleep 40.${TAG} &); sleep 30`], { signal: ac.signal });
    await until(() => withMark(`40.${TAG}`).length === 1, 5000, "the setsid child");
    const at = Date.now();
    ac.abort();
    const r = await p;
    const took = Date.now() - at;
    expect([r.code, r.timedOut, took >= RUN_KILL_GRACE_MS - 50, took < RUN_KILL_GRACE_MS + 3000]).toEqual([null, false, true, true]);
    // (out of the group and the tree: the marker's, src/reap.ts, at release() / stop() / the lifeline)
    for (const pid of withMark(`40.${TAG}`)) process.kill(pid, "SIGKILL");
  }, 20_000);

  test("spawnLong(): a kill ends its whole group; the file helper runs on this computer; the file tools' paths are not confined (\"~\" the given HOME)", async () => {
    const out = join(P, "long");
    const long = await spawnLong(runner, ["bash", "-c", `sleep 41.${TAG} & echo $! > ${out}; wait`]);
    await until(() => existsSync(out) && readFileSync(out, "utf8").trim() !== "", 5000, "the child's pid");
    const child = Number(readFileSync(out, "utf8"));
    long.kill();
    expect(await long.exited).toBeNull();
    await until(() => !alive(child), 3000, "the child killed");
    const env: any = createConfinedEnv(proj.path, runner.shellPath, { fs: runner.fs, homePath: runner.homePath, unconfined: true });
    expect(env.piaynHostMode).toBe(true);
    const w = await env.writeFile(join(outside, "x.txt"), "outside", {});
    expect([w.ok, readFileSync(join(outside, "x.txt"), "utf8")]).toEqual([true, "outside"]);
    writeFileSync(join(hostHome, "h.txt"), "in home");
    const rh = await env.readTextFile("~/h.txt", {});
    expect([rh.ok, rh.value]).toEqual([true, "in home"]);
    // (the helpers: this computer's processes, seen here running bun on the helper)
    expect(runner.fs.helperPids.every((pid) => argsOf(pid)?.endsWith(` ${join(runDir, "fs-helper.js")} /`))).toBe(true);
    // the bash tool's own shell (NodeExecutionEnv over the project's script) runs on the host too
    let seen = "";
    const ex = await env.exec(SEES_US, { onOutput: (t: string) => { seen += t; } }, { abortSignal: new AbortController().signal });
    expect([ex.ok, seen.trim()]).toEqual([true, "sees-us"]);
    // (Stage 6.4i) an argv goes through that shell too (quoted into one command), so it gets the project's environment
    // only, never the server's (a bypass would hand it this process's whole environment)
    let names = "";
    const ax = await env.exec(["env"], { onOutput: (t: string) => { names += t; } }, { abortSignal: new AbortController().signal });
    const keys = names.trim().split("\n").map((l) => l.slice(0, l.indexOf("=")));
    expect([ax.ok, keys.includes("HOSTRUN_LEAK"), keys.filter((k) => !["PWD", "SHLVL", "_", "OLDPWD"].includes(k)).sort()]).toEqual([true, false, Object.keys(runner.env).sort()]);
    // the file helpers: exactly the commands' environment, none of the server's variables (ps' environment output of
    // each: Linux `e`, macOS -E)
    expect(runner.fs.helperPids.length).toBeGreaterThan(0);
    for (const pid of runner.fs.helperPids) {
      const henv = [...(startupEnvNames({ pid }) ?? [])];
      expect([pid, henv.sort()]).toEqual([pid, Object.keys(runner.env).sort()]);
    }
  });

  test("release() kills what the project's shell runs on this computer: the agent's bash and its background child", async () => {
    const env: any = createConfinedEnv(proj.path, runner.shellPath, { fs: runner.fs, homePath: runner.homePath, unconfined: true });
    const out = join(P, "ks");
    const pending = env.exec(`sleep 60 > /dev/null 2>&1 & echo $! > ${out}; wait`, {}, { abortSignal: new AbortController().signal });
    await until(() => existsSync(out) && readFileSync(out, "utf8").trim() !== "", 5000, "the child's pid");
    const child = Number(readFileSync(out, "utf8"));
    expect(alive(child)).toBe(true);
    const old = runner;
    await runners.release(proj.id);
    await until(() => !alive(child), 3000, "the background child killed");
    await pending; // (the bash call ends: killed)
    // an entry kept after release() (or after its project's path changed) runs nothing through ProjectRunners:
    // nothing could kill it; a run() already holding it (a look in flight when its project went) still starts: it runs
    // the script's text, not its file (release() deleted that; the e2e push module's /changes got ENOENT)
    await expect(runners.run(old, ["true"])).rejects.toThrow(/project runner released/);
    expect([existsSync(old.shellPath), (await run(old, ["echo", "late"])).stdout]).toEqual([false, "late\n"]);
    runner = runners.get(proj);
    expect((await runners.run(runner, ["echo", "ok"])).stdout).toBe("ok\n");
    mkdirSync(join(tmp, "proj2"), { recursive: true });
    runners.get({ id: proj.id, path: join(tmp, "proj2") });
    await expect(runners.run(runner, ["true"])).rejects.toThrow(/project runner released/);
    runner = runners.get(proj);
    // a pool with a command running is not swept
    const p = runners.run(proj, ["sleep", "30"]);
    await until(() => runner.running.size === 1, 3000, "the run in flight");
    runners.sweep(Date.now() + 3_600_000);
    expect(runners.has(proj.id)).toBe(true);
    await runners.release(proj.id);
    expect(await p).toMatchObject({ code: null, timedOut: false });
    runner = runners.get(proj);
  });

  test("(Stage 10.5p) stop() ends what the projects' shells run by their pidfiles, not the marker alone: a background child whose environment ps does not show (a hardened program on macOS) too", async () => {
    // (the old stop() reaped data/run/pgids/host as if it were data/run/pgids: no pidfile found, the marker sweep only —
    // on macOS ps -E hides /bin/sleep's environment, and the Mac smoke's step 8 kept `sleep 6011 &`)
    const runDir2 = join(tmp, "run-stop"), pgids2 = join(runDir2, "pgids");
    mkdirSync(pgids2, { recursive: true });
    const rs = new ProjectRunners({ runDir: runDir2, pgids: pgids2, helperJs: join(runDir, "fs-helper.js"), hostHome, hostEnv: (h) => hostToolEnv(h, {}) });
    const r2 = rs.get(proj);
    const env: any = createConfinedEnv(proj.path, r2.shellPath, { fs: r2.fs, homePath: r2.homePath, unconfined: true });
    const out = join(P, "hidden");
    rmSync(out, { force: true });
    // env -u: the child carries no PIAYN_RUN, as the marker sweep sees a hidden environment; the shell ends at once (the
    // child's parent is init then: nothing marked is above it), the child stays in its group
    await env.exec(`env -u PIAYN_RUN sleep 47.${TAG} > /dev/null 2>&1 & echo $! > ${out}`, {}, { abortSignal: new AbortController().signal });
    const child = Number(readFileSync(out, "utf8"));
    expect(alive(child)).toBe(true);
    const reaps = spyOn(reapAsync, "reapHostSessionsAsync");
    try {
      await rs.stop();
      await until(() => !alive(child), 3000, "the child without the marker killed by stop()");
      expect(reaps.mock.calls.map((c) => c[1]?.nonces)).toEqual([rs.mark.sweeps()]);
      // (Stage 12.1k, D616) runners that started nothing (no entry, no file helper: the marker never given, no pidfile):
      // stop() reaps nothing — no worker, no ps
      reaps.mockClear();
      const idle = new ProjectRunners({ runDir: join(tmp, "run-idle"), pgids: join(tmp, "run-idle", "pgids"), helperJs: join(runDir, "fs-helper.js"), hostHome, hostEnv: (h) => hostToolEnv(h, {}) });
      await idle.stop();
      expect([idle.mark.given, reaps.mock.calls.length]).toEqual([false, 0]);
    } finally { reaps.mockRestore(); }
  });

  test("a session whose leader is gone: kept by the periodic prune, killed by the startup reaper; another process's pid is left alone", async () => {
    const out = join(P, "orphan");
    const r = await run(runner, ["bash", "-c", `sleep 60 > /dev/null 2>&1 & echo $! > ${out}`]);
    expect(r.code).toBe(0); // the leader is gone, its child is still in its session
    const child = Number(readFileSync(out, "utf8"));
    reapProcessGroups(pgids, true);
    expect(alive(child)).toBe(true);
    const other = Bun.spawn(["sleep", "30"], { detached: true } as any);
    // (Stage 10.5b) a pidfile written long before the process started: its PID is another process's now
    const fake = join(hostPidDir(pgids, proj.id), String(other.pid));
    writeFileSync(fake, `${other.pid}\n`);
    utimesSync(fake, Date.now() / 1000 - 3600, Date.now() / 1000 - 3600);
    const reaped = reapProcessGroups(pgids);
    expect([reaped.killed.includes(child), reaped.killed.includes(other.pid)]).toEqual([true, false]);
    await until(() => !alive(child), 3000, "the orphan killed");
    expect(alive(other.pid)).toBe(true);
    other.kill(9);
  });

  test("the shell script quotes its environment: a HOME with a quote, spaces and $(...) arrives as it is, nothing runs", () => {
    const weird = join(tmp, "we'ird $(touch PWNED) home");
    mkdirSync(weird, { recursive: true });
    const sh = join(runDir, "sh-weird");
    mkdirSync(hostPidDir(pgids, "pweird00001"), { recursive: true });
    writeFileSync(sh, hostShellScript(runDir, pgids, hostToolEnv(weird), "pweird00001"), { mode: 0o700 });
    const r = Bun.spawnSync([sh, "-c", 'printf %s "$HOME"'], { cwd: P }); // (not detached: the script makes its own session)
    expect([r.exitCode, r.stdout.toString(), existsSync(join(P, "PWNED")), existsSync(join(tmp, "PWNED"))]).toEqual([0, weird, false, false]);
  });
});

describe("git()", () => {
  const R = join(P, "repo");
  test("init, commit, status, log, diff; hooks, fsmonitor, external diff and textconv never run; literal pathspecs", async () => {
    mkdirSync(R);
    const id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    expect((await git(runner, "repo", ["init", "-q", "-b", "main"])).code).toBe(0);
    expect(mode(join(R, ".git", "config"))).toBe((0o666 & ~process.umask()).toString(8)); // (git's default mode: piayn sets no umask, D571)
    writeFileSync(join(R, "a.txt"), "one\n");
    // everything the repository's own config could start: each writes a marker in the project if it runs
    const marker = (name: string) => join(P, `ran-${name}`);
    for (const name of ["pre-commit", "post-commit", "fsmonitor", "extdiff", "textconv"]) {
      writeFileSync(join(R, `${name}.sh`), `#!/bin/sh\ntouch ${marker(name)}\ncat\n`);
      chmodSync(join(R, `${name}.sh`), 0o755);
    }
    mkdirSync(join(R, ".git", "hooks"), { recursive: true });
    for (const h of ["pre-commit", "post-commit"]) { writeFileSync(join(R, ".git", "hooks", h), readFileSync(join(R, `${h}.sh`))); chmodSync(join(R, ".git", "hooks", h), 0o755); }
    const cfg = async (k: string, v: string) => expect((await git(runner, "repo", ["config", k, v])).code).toBe(0);
    await cfg("core.fsmonitor", join(R, "fsmonitor.sh"));
    await cfg("diff.external", join(R, "extdiff.sh"));
    await cfg("diff.tx.textconv", join(R, "textconv.sh"));
    writeFileSync(join(R, ".gitattributes"), "*.txt diff=tx\n");
    expect((await git(runner, "repo", ["add", "-A"])).code).toBe(0);
    expect((await git(runner, "repo", [...id, "commit", "-q", "-m", "first"])).code).toBe(0);
    writeFileSync(join(R, "a.txt"), "two\n");
    expect((await git(runner, "repo", ["status", "--porcelain"])).stdout).toBe(" M a.txt\n");
    expect((await git(runner, "repo", ["log", "--format=%s"])).stdout).toBe("first\n");
    expect((await git(runner, "repo", ["diff", "--no-ext-diff", "--no-textconv"])).stdout).toContain("-one\n+two");
    for (const name of ["pre-commit", "post-commit", "fsmonitor", "extdiff", "textconv"]) expect([name, existsSync(marker(name))]).toEqual([name, false]);
    expect((await git(runner, "repo", ["status", "--porcelain", "--", "*.txt"])).stdout).toBe(""); // "*.txt" is a file name, not a glob
    expect(GIT_SAFE_ARGS).toContain("core.hooksPath=/dev/null");
  }, 30_000);

  test("the repository's config cannot add colour or unquote paths in the output", async () => {
    for (const [k, v] of [["color.ui", "always"], ["color.status", "always"], ["color.branch", "always"], ["color.diff", "always"], ["core.quotePath", "false"]]) {
      expect((await git(runner, "repo", ["config", k!, v!])).code).toBe(0);
    }
    writeFileSync(join(R, "한.txt"), "x\n");
    const st = await git(runner, "repo", ["status", "--short"]);
    expect([st.stdout.includes("\x1b"), st.stdout.includes('?? "\\355\\225\\234.txt"')]).toEqual([false, true]);
    expect((await git(runner, "repo", ["branch"])).stdout).not.toContain("\x1b");
    expect((await git(runner, "repo", ["diff", "--no-ext-diff", "--no-textconv"])).stdout).not.toContain("\x1b");
    rmSync(join(R, "한.txt"));
  });

  test("the server's git reads no global config (Stage 4.7h): a driver in ~/.gitconfig or ~/.config/git/config runs for the agent's git, never for git(); an SSH host's git keeps its own", async () => {
    const repo = join(P, "gitrepo"), xdg = join(hostHome, ".config", "git"), marks = [join(tmp, "drv-home"), join(tmp, "drv-xdg")];
    const plain = (args: string[]) => {
      const r = Bun.spawnSync(["git", ...args], { cwd: repo, env: { PATH: HOST_PATH, HOME: repo, GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null", GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" } });
      if (r.exitCode !== 0) throw new Error(`git ${args[0]}: ${r.stderr}`);
    };
    mkdirSync(repo, { recursive: true });
    mkdirSync(xdg, { recursive: true });
    try {
      plain(["init", "-q"]);
      writeFileSync(join(repo, ".gitattributes"), "a.txt filter=pa\nb.txt filter=pb\n");
      for (const f of ["a.txt", "b.txt"]) writeFileSync(join(repo, f), "one\n");
      plain(["add", "-A"]);
      plain(["commit", "-q", "-m", "one"]);
      for (const f of ["a.txt", "b.txt"]) writeFileSync(join(repo, f), "one\ntwo\n");
      const filter = (name: string, mark: string) => `[filter "${name}"]\n\tclean = "touch '${mark}'; cat"\n`;
      writeFileSync(join(hostHome, ".gitconfig"), filter("pa", marks[0]!));
      writeFileSync(join(xdg, "config"), filter("pb", marks[1]!));
      const d = await git(runner, repo, ["diff", "--numstat", "--no-ext-diff", "--no-textconv"]);
      expect([d.code, d.stdout.trim().split("\n").map((l) => l.split("\t").slice(0, 2).join(" ") + " " + l.split("\t")[2])]).toEqual([0, ["1 0 a.txt", "1 0 b.txt"]]);
      expect((await git(runner, repo, ["config", "--get-regexp", "^filter\\."])).code).toBe(1); // (no such key: none read)
      expect(marks.map(existsSync)).toEqual([false, false]);
      // the agent's own git (its bash, the given HOME): the user's config as it is — both drivers run
      expect((await runner.run(["bash", "-c", "git diff --numstat >/dev/null"], { cwd: repo })).code).toBe(0);
      expect(marks.map(existsSync)).toEqual([true, true]);
    } finally {
      rmSync(repo, { recursive: true, force: true });
      rmSync(join(hostHome, ".gitconfig"), { force: true });
      rmSync(join(hostHome, ".config"), { recursive: true, force: true });
    }
    const seen: Record<string, string | undefined>[] = [];
    const fake = (kind?: "local" | "ssh") => ({ ...(kind ? { kind } : {}), run: async (_a: readonly string[], o?: { env?: Record<string, string> }) => { seen.push(o?.env ?? {}); return { code: 0, stdout: "", stderr: "", truncated: false, timedOut: false }; } });
    for (const k of ["local", "ssh", undefined] as const) await git(fake(k), undefined, ["status"], { env: { X: "1" } });
    expect(seen.map((e) => [e.GIT_CONFIG_GLOBAL ?? null, e.GIT_CONFIG_NOSYSTEM, e.X, e.GIT_NO_LAZY_FETCH ?? null])).toEqual([["/dev/null", "1", "1", "1"], [null, "1", "1", null], ["/dev/null", "1", "1", "1"]]);
    expect([gitSafeEnv({ kind: "local" }).GIT_CONFIG_GLOBAL, gitSafeEnv({ kind: "ssh" }).GIT_CONFIG_GLOBAL]).toEqual(["/dev/null", undefined]);
  });
});
