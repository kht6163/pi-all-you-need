// run() / git() of src/project-sandbox.ts: an argv-based command in a project's sandbox for the server itself (no
// shell parses the argv), cwd confined to the project root, no network by default, timeout kill, per-stream byte cap,
// stdin, stdout into a new host file (stdoutTo, Stage 3.5c), and git with its fixed safety options (no hooks, no
// fsmonitor, no pager, no prompt). Skipped where bwrap cannot run. Run:
//   bun test tests/sandbox-run.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { bwrapAvailable, SCRATCH_HOME } from "../src/sandbox.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { git, GIT_SAFE_ARGS, ProjectSandboxes, run } from "../src/project-sandbox.ts";
import { TAG, tmpHome } from "./helpers/env.ts";

const tmp = tmpHome("piayn-run-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

describe.skipIf(!bwrapAvailable())("ProjectSandboxes.run / git", async () => {
  const runDir = join(tmp, "run");
  mkdirSync(join(runDir, "pgids"), { recursive: true });
  const helperJs = join(runDir, "fs-helper.js");
  await buildFsHelper(helperJs, true);
  // a proxy socket path that exists (a plain file: entry.sh starts the forwarder only for a real socket)
  const sock = join(tmp, "proxy.sock");
  writeFileSync(sock, "");
  const sbs = new ProjectSandboxes({ runDir, pgids: join(runDir, "pgids"), helperJs, net: "proxy", proxySocket: sock, homesDir: join(tmp, "homes") });
  afterAll(() => sbs.stop());
  const P = join(tmp, "proj");
  mkdirSync(join(P, "sub", "deep"), { recursive: true });
  writeFileSync(join(P, "hello.txt"), "hi\n");
  const proj = { id: "prunaaaaaaa", path: P };
  const sb = sbs.get(proj);

  test("argv is passed as it is: no shell expansion, quoting or command chaining", async () => {
    const touch = join(P, "pwned");
    const args = ["$HOME", "; touch pwned", "`id`", "$(id)", "a'b\"c", "*", "", "--x"];
    const r = await run(sb, ["printf", "%s|", ...args]);
    expect(r).toEqual({ code: 0, stdout: args.map((a) => `${a}|`).join(""), stderr: "", truncated: false, timedOut: false });
    expect(existsSync(touch)).toBe(false);
    expect((await sbs.run(proj.id, ["echo", "by id"])).stdout).toBe("by id\n");
    expect((await sbs.run(proj, ["echo", "by project"])).stdout).toBe("by project\n");
    await expect(sbs.run("pnosuchproj", ["true"])).rejects.toThrow(/no sandbox/); // a rejection, not a synchronous throw
    for (const bad of [[], [""], ["echo", "a\0b"], [1 as any], ["-c", "env"], ["-a", "x", "true"]]) await expect(run(sb, bad)).rejects.toThrow(/invalid argv/);
    await expect(run(sb, ["-u", "HOME", "true"], { env: { A: "1" } })).rejects.toThrow(/invalid argv/);
    await expect(run(sb, ["echo"], { env: { "A-B": "1" } })).rejects.toThrow(/invalid environment/);
    await expect(run(sb, ["X=1"], { env: { A: "1" } })).rejects.toThrow(/invalid argv/);
  }, 30000);

  test("cwd: the root by default, a folder inside it, never outside (.., absolute, symlink), never a missing folder", async () => {
    expect((await run(sb, ["pwd"])).stdout).toBe(`${P}\n`);
    expect((await run(sb, ["pwd"], { cwd: "sub/deep" })).stdout).toBe(`${join(P, "sub", "deep")}\n`);
    expect((await run(sb, ["pwd"], { cwd: join(P, "sub") })).stdout).toBe(`${join(P, "sub")}\n`);
    symlinkSync(tmp, join(P, "out-link"));
    symlinkSync(join(P, "sub"), join(P, "in-link"));
    expect((await run(sb, ["pwd"], { cwd: "in-link" })).stdout).toBe(`${join(P, "sub")}\n`); // resolved on the host
    for (const bad of ["..", "/etc", tmp, "out-link", "sub/../../run"]) await expect(run(sb, ["pwd"], { cwd: bad })).rejects.toThrow(/outside the project/);
    await expect(run(sb, ["pwd"], { cwd: "missing" })).rejects.toThrow(/not a folder/);
    await expect(run(sb, ["pwd"], { cwd: "hello.txt" })).rejects.toThrow(/not a folder/);
  }, 30000);

  test("readOnly (Stage 3.9m, an Archify finalize's repository): bound read-only at its path; never one that holds the root, / or relative", async () => {
    const R = join(tmp, "ro-repo");
    mkdirSync(R, { recursive: true });
    writeFileSync(join(R, "f.txt"), "ro\n");
    expect((await run(sb, ["cat", join(R, "f.txt")], { readOnly: [R] })).stdout).toBe("ro\n");
    const w = await run(sb, ["/bin/bash", "-c", `echo x > ${join(R, "g.txt")}`], { readOnly: [R] });
    expect([w.code !== 0, existsSync(join(R, "g.txt"))]).toEqual([true, false]);
    expect((await run(sb, ["cat", join(R, "f.txt")])).code).not.toBe(0); // (not there without it)
    for (const bad of [tmp, P, "/", "rel/x", `${R}\0`]) await expect(run(sb, ["true"], { readOnly: [bad] })).rejects.toThrow(/invalid read-only folder/);
  }, 30000);

  test("the agent's layout: project rw, scratch HOME, allowlisted env, only the project visible, umask 022", async () => {
    const r = await run(sb, ["bash", "-c", "env | cut -d= -f1 | sort | tr '\\n' ' '; echo; echo $HOME; cat hello.txt; ls /home 2>&1 | head -1; echo new > made.txt"], { env: { EXTRA_VAR: "x y" } });
    expect(r.code).toBe(0);
    const [names, home, file] = r.stdout.split("\n");
    // (ARCHIFY_*: the built-in Archify skill's own settings, src/archify.ts archifyEnv)
    expect(names.trim().split(" ").filter((n) => n !== "PWD" && n !== "SHLVL" && n !== "_" && !n.startsWith("ARCHIFY_")).sort()).toEqual(["EXTRA_VAR", "HOME", "LANG", "PATH", "TERM", "TZ"]);
    expect(home).toBe(SCRATCH_HOME);
    expect(file).toBe("hi");
    expect(readFileSync(join(P, "made.txt"), "utf8")).toBe("new\n");
    expect(mode(join(P, "made.txt"))).toBe("644");
    expect(existsSync(join(tmp, "homes", proj.id))).toBe(true);
    expect((await run(sb, ["ls", tmp])).stdout.split("\n")).not.toContain("homes"); // the project's parent is not there
  }, 30000);

  test("no network by default; net: true gets the project's proxy", async () => {
    const probe = ["bash", "-c", "tail -n +3 /proc/net/dev | cut -d: -f1 | tr -d ' '; echo proxy=$HTTPS_PROXY; [ -e /run/piayn/proxy.sock ] && echo sock || echo nosock"];
    const off = await run(sb, probe);
    expect(off.stdout).toBe("lo\nproxy=\nnosock\n");
    const on = await run(sb, probe, { net: true });
    expect(on.stdout).toBe("lo\nproxy=http://127.0.0.1:3128\nsock\n");
  }, 30000);

  test("exit codes, stderr, a missing command, stdin", async () => {
    expect(await run(sb, ["bash", "-c", "echo out; echo err >&2; exit 3"])).toEqual({ code: 3, stdout: "out\n", stderr: "err\n", truncated: false, timedOut: false });
    const missing = await run(sb, ["no-such-command-xyz"]);
    expect(missing.code).toBe(127);
    expect(missing.stderr).toContain("no-such-command-xyz");
    expect((await run(sb, ["cat"], { stdin: "line 1\nline 2\n" })).stdout).toBe("line 1\nline 2\n");
    expect((await run(sb, ["cat"], { stdin: new Uint8Array([104, 105]) })).stdout).toBe("hi");
    expect((await run(sb, ["cat"])).stdout).toBe(""); // stdin is /dev/null: nothing waits for input
  }, 30000);

  test("output cap per stream: truncated, the exit status kept, UTF-8 decoded from bytes", async () => {
    const r = await run(sb, ["bash", "-c", "head -c 300000 /dev/zero | tr '\\0' a; echo e >&2"], { maxBytes: 1000 });
    expect(r.code).toBe(0);
    expect(r.stdout).toBe("a".repeat(1000));
    expect(r.stderr).toBe("e\n");
    expect(r.truncated).toBe(true);
    const u = await run(sb, ["printf", "%s", "가나다"], { maxBytes: 4 }); // 3 bytes each: the cut second one becomes U+FFFD
    expect(u.stdout).toBe("가�");
    expect(u.truncated).toBe(true);
    expect((await run(sb, ["printf", "%s", "가나다"], { maxBytes: 9 })).truncated).toBe(false);
    // keepTail (a goal check's output, Stage 2.5j): the last maxBytes instead
    const tl = await run(sb, ["bash", "-c", "head -c 300000 /dev/zero | tr '\\0' a; echo END"], { maxBytes: 1000, keepTail: true });
    expect([tl.code, tl.stdout.length, tl.stdout.endsWith("aaaEND\n"), tl.truncated]).toEqual([0, 1000, true, true]);
    const small = await run(sb, ["printf", "%s", "short"], { maxBytes: 1000, keepTail: true });
    expect([small.stdout, small.truncated]).toEqual(["short", false]);
  }, 30000);

  test("stdoutTo (Stage 3.5c): stdout bytes into a new host file, mode 600, capped by a kill; stderr as before", async () => {
    const out = join(tmp, "sink");
    mkdirSync(out, { recursive: true });
    // every byte value, as it is (no decoding), stderr still collected
    const all = new Uint8Array(256).map((_, i) => i);
    const f1 = join(out, "all.bin");
    const r1 = await run(sb, ["bash", "-c", "cat; echo e >&2"], { stdin: all, stdoutTo: f1 });
    expect(r1).toEqual({ code: 0, stdout: "", stderr: "e\n", truncated: false, timedOut: false });
    expect(new Uint8Array(readFileSync(f1))).toEqual(all);
    expect(mode(f1)).toBe("600");
    // 3 MiB as it is (over the default 1 MiB cap: maxBytes is the file's cap); exactly the cap is not truncated
    const big = Buffer.alloc(3 * 1024 * 1024);
    for (let i = 0; i < big.length; i++) big[i] = (i * 7 + (i >> 11)) & 0xff;
    const f2 = join(out, "big.bin");
    expect(await run(sb, ["cat"], { stdin: big, stdoutTo: f2, maxBytes: big.length })).toMatchObject({ code: 0, truncated: false });
    expect(readFileSync(f2).equals(big)).toBe(true);
    // stderr beside a sink keeps at most RUN_MAX_BYTES (1 MiB), whatever the file's cap, and is cut silently:
    // truncated is about the file alone (a complete bundle is never read as cut)
    const f2e = join(out, "err.bin");
    const re = await run(sb, ["bash", "-c", "printf out; head -c 1100000 /dev/zero | tr '\\0' e >&2"], { stdoutTo: f2e, maxBytes: 4 * 1024 * 1024 });
    expect([re.code, re.stderr.length, re.truncated, readFileSync(f2e, "utf8")]).toEqual([0, 1024 * 1024, false, "out"]);
    // past the cap: the command (which would never end by itself) is killed, the file holds exactly the cap
    const f3 = join(out, "cap.bin");
    const t0 = Date.now();
    const r3 = await run(sb, ["yes"], { stdoutTo: f3, maxBytes: 1000, timeoutMs: 20000 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(r3).toMatchObject({ code: null, stdout: "", truncated: true, timedOut: false });
    expect(readFileSync(f3, "utf8")).toBe("y\n".repeat(500));
    // a failing command: what it wrote before failing stays (the caller removes the file)
    const f4 = join(out, "fail.bin");
    expect(await run(sb, ["bash", "-c", "printf head; exit 3"], { stdoutTo: f4 })).toMatchObject({ code: 3, stdout: "", truncated: false });
    expect(readFileSync(f4, "utf8")).toBe("head");
    // refused before anything runs: an existing file (left as it was), a link (even a dangling one: never followed),
    // a relative path, keepTail; a refused run creates no file
    const ran = join(P, `sink-ran-${TAG}`);
    const touch = ["bash", "-c", `touch ${ran}`];
    await expect(run(sb, touch, { stdoutTo: f1 })).rejects.toThrow(/EEXIST/);
    expect(new Uint8Array(readFileSync(f1))).toEqual(all);
    const target = join(out, "link-target");
    symlinkSync(target, join(out, "link"));
    await expect(run(sb, touch, { stdoutTo: join(out, "link") })).rejects.toThrow(/EEXIST/);
    expect(existsSync(target)).toBe(false);
    await expect(run(sb, touch, { stdoutTo: "rel.bin" })).rejects.toThrow(/invalid stdoutTo/);
    await expect(run(sb, touch, { stdoutTo: join(out, "tail.bin"), keepTail: true })).rejects.toThrow(/keepTail/);
    expect(existsSync(join(out, "tail.bin"))).toBe(false);
    const ac = new AbortController();
    ac.abort();
    await expect(run(sb, touch, { stdoutTo: join(out, "ab.bin"), signal: ac.signal })).rejects.toThrow(/aborted/);
    expect(existsSync(join(out, "ab.bin"))).toBe(false);
    await expect(run(sb, touch, { stdoutTo: join(out, "cwd.bin"), cwd: "missing" })).rejects.toThrow(/not a folder/);
    expect(existsSync(join(out, "cwd.bin"))).toBe(false);
    expect(existsSync(ran)).toBe(false);
    expect(sb.running.size).toBe(0);
  }, 30000);

  test.skipIf(!existsSync("/usr/bin/prlimit"))("stdoutTo: a write error (file size limit) kills the command and rejects at once", async () => {
    // a child server process under RLIMIT_FSIZE (SIGXFSZ ignored): its writes past the limit come back short, then EFBIG,
    // as on a full disk; the endless command must be killed then, not left blocked on a full pipe until its timeout
    const dir = join(tmp, `efbig-${TAG}`);
    mkdirSync(dir, { recursive: true });
    const LIMIT = 4 * 1024 * 1024;
    const src = join(import.meta.dir, "..", "src");
    writeFileSync(join(dir, "child.ts"), `
      import { mkdirSync, statSync, writeFileSync } from "node:fs";
      import { join } from "node:path";
      import { buildFsHelper } from ${JSON.stringify(join(src, "sandbox.ts"))};
      import { ProjectSandboxes, run } from ${JSON.stringify(join(src, "project-sandbox.ts"))};
      process.on("SIGXFSZ", () => {});
      const d = ${JSON.stringify(dir)}, runDir = join(d, "run");
      mkdirSync(join(runDir, "pgids"), { recursive: true });
      await buildFsHelper(join(runDir, "fs-helper.js"), true);
      writeFileSync(join(d, "proxy.sock"), "");
      const sbs = new ProjectSandboxes({ runDir, pgids: join(runDir, "pgids"), helperJs: join(runDir, "fs-helper.js"), net: "proxy", proxySocket: join(d, "proxy.sock"), homesDir: join(d, "homes") });
      mkdirSync(join(d, "proj"));
      const sb = sbs.get({ id: "prunefbigaa", path: join(d, "proj") });
      const f = join(d, "out.bin"), t0 = Date.now();
      let res;
      try { res = { result: await run(sb, ["yes"], { stdoutTo: f, maxBytes: ${16 * LIMIT}, timeoutMs: 20000 }) }; }
      catch (e) { res = { error: String(e?.code ?? e?.message) }; }
      console.log(JSON.stringify({ ...res, ms: Date.now() - t0, size: statSync(f).size, running: sb.running.size }));
      sbs.stop();
    `);
    const p = Bun.spawn(["/usr/bin/prlimit", `--fsize=${LIMIT}`, process.execPath, join(dir, "child.ts")], { stdout: "pipe", stderr: "pipe", env: process.env });
    const [outText, errText, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    expect({ code, err: code === 0 ? "" : errText }).toEqual({ code: 0, err: "" });
    const r = JSON.parse(outText.trim().split("\n").pop()!);
    expect([r.error, r.size, r.running]).toEqual(["EFBIG", LIMIT, 0]);
    expect(r.ms).toBeLessThan(5000);
  }, 30000);

  test("timeout and abort kill the whole sandbox (grandchildren included)", async () => {
    const t0 = Date.now();
    // the background sleep's pid as seen from the host is unknown inside the pid namespace: find it by a unique argument
    // (TAG: concurrent runs never see each other's)
    const r = await run(sb, ["bash", "-c", `sleep 31.${TAG} & sleep 30`], { timeoutMs: 400 });
    expect(Date.now() - t0).toBeLessThan(5000);
    expect(r).toMatchObject({ code: null, timedOut: true });
    await Bun.sleep(300);
    const left = Bun.spawnSync(["pgrep", "-fx", `sleep 31\\.${TAG}`]).stdout.toString().trim();
    expect(left).toBe("");
    const ac = new AbortController();
    const p = run(sb, ["sleep", "30"], { signal: ac.signal });
    await Bun.sleep(300);
    expect(sb.running.size).toBe(1);
    ac.abort();
    expect(await p).toMatchObject({ code: null, timedOut: false });
    expect(sb.running.size).toBe(0);
    await expect(run(sb, ["true"], { signal: ac.signal })).rejects.toThrow(/aborted/);
  }, 30000);

  test("release() kills the project's commands in flight; a pool with a command running is not swept", async () => {
    const q = { id: "prunbbbbbbb", path: join(tmp, "projB") };
    mkdirSync(q.path, { recursive: true });
    const p = sbs.run(q, ["sleep", "30"]);
    await Bun.sleep(300);
    sbs.sweep(Date.now() + 3_600_000);
    expect(sbs.has(q.id)).toBe(true);
    const old = sbs.get(q);
    const t0 = Date.now();
    sbs.release(q.id);
    expect(await p).toMatchObject({ code: null, timedOut: false });
    expect(Date.now() - t0).toBeLessThan(5000);
    // a sandbox object kept after release() (or after its project's path changed) runs nothing: nothing could kill it
    await expect(sbs.run(old, ["true"])).rejects.toThrow(/sandbox released/);
    const cur = sbs.get(q);
    expect((await sbs.run(cur, ["echo", "ok"])).stdout).toBe("ok\n");
    mkdirSync(join(tmp, "projB2"), { recursive: true });
    sbs.get({ id: q.id, path: join(tmp, "projB2") });
    await expect(sbs.run(cur, ["true"])).rejects.toThrow(/sandbox released/);
    sbs.release(q.id);
  }, 30000);

  test("git: init, commit, status, log, diff; hooks, fsmonitor, external diff and textconv never run; offline", async () => {
    const R = join(P, "repo");
    mkdirSync(R);
    const id = ["-c", "user.name=t", "-c", "user.email=t@example.com"];
    expect((await git(sb, "repo", ["init", "-q", "-b", "main"])).code).toBe(0);
    expect(mode(join(R, ".git", "config"))).toBe("644");
    writeFileSync(join(R, "a.txt"), "one\n");
    // everything the repository's own config could start: each writes a marker in the project if it runs
    const marker = (name: string) => join(P, `ran-${name}`);
    for (const name of ["pre-commit", "post-commit", "fsmonitor", "extdiff", "textconv"]) {
      writeFileSync(join(R, `${name}.sh`), `#!/bin/sh\ntouch ${marker(name)}\ncat\n`);
      chmodSync(join(R, `${name}.sh`), 0o755);
    }
    mkdirSync(join(R, ".git", "hooks"), { recursive: true });
    for (const h of ["pre-commit", "post-commit"]) { writeFileSync(join(R, ".git", "hooks", h), readFileSync(join(R, `${h}.sh`))); chmodSync(join(R, ".git", "hooks", h), 0o755); }
    const cfg = async (k: string, v: string) => expect((await git(sb, "repo", ["config", k, v])).code).toBe(0);
    await cfg("core.fsmonitor", join(R, "fsmonitor.sh"));
    await cfg("diff.external", join(R, "extdiff.sh"));
    await cfg("diff.tx.textconv", join(R, "textconv.sh"));
    writeFileSync(join(R, ".gitattributes"), "*.txt diff=tx\n");
    expect((await git(sb, "repo", ["add", "-A"])).code).toBe(0);
    const c = await git(sb, "repo", [...id, "commit", "-q", "-m", "first"]);
    expect(c.code).toBe(0);
    writeFileSync(join(R, "a.txt"), "two\n");
    const st = await git(sb, "repo", ["status", "--porcelain"]);
    expect(st.stdout).toBe(" M a.txt\n");
    const log = await git(sb, "repo", ["log", "--format=%s"]);
    expect(log.stdout).toBe("first\n");
    const d = await git(sb, "repo", ["diff", "--no-ext-diff", "--no-textconv"]);
    expect(d.stdout).toContain("-one\n+two");
    for (const name of ["pre-commit", "post-commit", "fsmonitor", "extdiff", "textconv"]) expect([name, existsSync(marker(name))]).toEqual([name, false]);
    // literal pathspecs: "*.txt" is a file name, not a glob
    expect((await git(sb, "repo", ["status", "--porcelain", "--", "*.txt"])).stdout).toBe("");
    // the host's ~/.gitconfig is not there: the global config is the project's scratch HOME
    expect((await git(sb, "repo", ["config", "--global", "--list"])).stdout).toBe("");
    const lr = await git(sb, "repo", ["ls-remote", "https://example.com/x.git"], { timeoutMs: 8000 });
    expect(lr.code).not.toBe(0);
    expect(lr.timedOut).toBe(false);
    expect(GIT_SAFE_ARGS).toContain("core.hooksPath=/dev/null");
  }, 60000);

  test("git: the repository's config cannot add colour or unquote paths in the output", async () => {
    for (const [k, v] of [["color.ui", "always"], ["color.status", "always"], ["color.branch", "always"], ["color.diff", "always"], ["core.quotePath", "false"]]) {
      expect((await git(sb, "repo", ["config", k, v])).code).toBe(0);
    }
    writeFileSync(join(P, "repo", "한.txt"), "x\n");
    const st = await git(sb, "repo", ["status", "--short"]);
    expect(st.stdout).not.toContain("\x1b");
    expect(st.stdout).toContain('?? "\\355\\225\\234.txt"');
    expect((await git(sb, "repo", ["branch"])).stdout).not.toContain("\x1b");
    expect((await git(sb, "repo", ["diff", "--no-ext-diff", "--no-textconv"])).stdout).not.toContain("\x1b");
    rmSync(join(P, "repo", "한.txt"));
  }, 30000);

  test("git worktree add on a local repository still works (no protocol.allow=never)", async () => {
    const w = await git(sb, "repo", ["worktree", "add", "-q", "-b", "side", join(P, "wt")]);
    expect([w.code, w.stderr]).toEqual([0, ""]);
    expect((await git(sb, "wt", ["rev-parse", "--abbrev-ref", "HEAD"])).stdout).toBe("side\n");
  }, 30000);
});
