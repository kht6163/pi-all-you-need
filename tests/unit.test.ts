// Deterministic QA checks (no model calls): PIAYN_HOME rules, sandbox isolation, path confinement, process-group
// reaping with PID-reuse guard, single-instance lock, masking. Run: bun test tests/unit.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { acquireLock, LockHeld } from "../src/lock.ts";
import { maskAll, maskExec, maskExecDeep, registerSecret } from "../src/mask.ts";
import { maskMessage, maskingModels, needsThinkingOff, resolveHeaders } from "../src/models.ts";
import { createAllowlist, startProxy, upstreamHead } from "../src/netproxy.ts";
import { rotatingLog } from "../src/logfile.ts";
import { buildFsHelper, bwrapArgs, bwrapPath, createConfinedEnv, processStartTime, reapProcessGroups, SandboxFs, writeSandboxShell } from "../src/sandbox.ts";

const ROOT = join(import.meta.dir, "..");
// Unique fractional suffix for marker sleeps ("sleep 71.0427") so concurrent test runs never count each other's.
const TAG = String(Math.floor(Math.random() * 9000) + 1000);
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-qa-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const cli = (args: string[], env: Record<string, string | undefined> = {}) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, ...env })) if (v !== undefined) e[k] = v;
  const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: e, cwd: tmp });
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

describe("PIAYN_HOME", () => {
  test("precedence --home > PIAYN_HOME > ~/.piayn, realpath-normalized, created 700", () => {
    const envHome = join(tmp, "envhome");
    const cliHome = join(tmp, "clihome");
    const r1 = cli(["init", "--home", cliHome], { PIAYN_HOME: envHome });
    expect(r1.out).toContain(`PIAYN_HOME: ${cliHome}`);
    expect(existsSync(envHome)).toBe(false);
    const r2 = cli(["init"], { PIAYN_HOME: envHome });
    expect(r2.out).toContain(`PIAYN_HOME: ${envHome}`);
    expect(mode(envHome)).toBe("700");
    // relative path + symlink are normalized
    mkdirSync(join(tmp, "real-home"), { mode: 0o700 });
    symlinkSync(join(tmp, "real-home"), join(tmp, "link-home"));
    const r3 = cli(["init", "--home", "./link-home/../link-home"]);
    expect(r3.out).toContain(`PIAYN_HOME: ${join(tmp, "real-home")}`);
    // default: ~/.piayn (HOME pointed at a temp dir so the real one is untouched)
    const fakeHome = join(tmp, "fakehome"); mkdirSync(fakeHome);
    const r4 = cli(["init"], { PIAYN_HOME: undefined, HOME: fakeHome });
    expect(r4.out).toContain(`PIAYN_HOME: ${join(fakeHome, ".piayn")}`);
    expect(mode(join(fakeHome, ".piayn"))).toBe("700");
  });

  test("missing models.json: serve fails with a clear error, no fallback to ~/.pi", () => {
    const h = join(tmp, "nomodels");
    cli(["init", "--home", h]);
    cli(["token", "--home", h]);
    const r = cli(["serve", "--home", h, "--port", "8799"]);
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("models.json not found: run `piayn init --import-pi`");
  });

  test("init --import-pi: 600 file, $ENV reference kept, literal keys replaced, refuses overwrite without --force", () => {
    const fakeHome = join(tmp, "importhome");
    mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
    const literal = "DUMMY-NOT-A-REAL-KEY-0000000000"; // obviously fake
    const hdrLiteral = "Bearer DUMMY-HEADER-NOT-REAL-000000";
    writeFileSync(join(fakeHome, ".pi", "agent", "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://x/v1", api: "openai-completions", apiKey: literal, headers: { Authorization: hdrLiteral, "X-Title": "piayn" }, models: [{ id: "m", apiKey: "$OTHER_KEY", headers: { "x-api-key": "DUMMY-NOT-REAL-1111" } }] } } }));
    const h = join(tmp, "imported");
    const r1 = cli(["init", "--home", h, "--import-pi"], { HOME: fakeHome });
    expect(r1.code).toBe(0);
    expect(r1.out).not.toContain(literal);
    const file = join(h, "models.json");
    expect(mode(file)).toBe("600");
    expect(mode(h)).toBe("700");
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(literal);
    const cfg = JSON.parse(text);
    expect(cfg.providers.cliproxyapi.apiKey).toBe("$CLIPROXYAPI_API_KEY");
    expect(cfg.providers.cliproxyapi.models[0].apiKey).toBe("$OTHER_KEY");
    // secret-looking header literals become env references; harmless ones stay
    expect(text).not.toContain("DUMMY-HEADER-NOT-REAL");
    expect(text).not.toContain("DUMMY-NOT-REAL-1111");
    expect(cfg.providers.cliproxyapi.headers.Authorization).toBe("$PIAYN_HDR_AUTHORIZATION");
    expect(cfg.providers.cliproxyapi.headers["X-Title"]).toBe("piayn");
    expect(cfg.providers.cliproxyapi.models[0].headers["x-api-key"]).toBe("$PIAYN_HDR_X_API_KEY");
    expect(r1.out).not.toContain("DUMMY-HEADER");
    const r2 = cli(["init", "--home", h, "--import-pi"], { HOME: fakeHome });
    expect(r2.code).not.toBe(0);
    expect(r2.out).toContain("already exists; refusing to overwrite (use --force)");
    const r3 = cli(["init", "--home", h, "--import-pi", "--force"], { HOME: fakeHome });
    expect(r3.code).toBe(0);
  });

  test("empty PIAYN_HOME counts as unset; empty --home is a clear error (no stack trace)", () => {
    const fakeHome = join(tmp, "emptyhome-user");
    mkdirSync(fakeHome, { recursive: true });
    const r1 = cli(["init"], { HOME: fakeHome, PIAYN_HOME: "" });
    expect(r1.code).toBe(0);
    expect(r1.out).toContain(join(fakeHome, ".piayn"));
    const r2 = cli(["init", "--home", ""], { HOME: fakeHome });
    expect(r2.code).not.toBe(0);
    expect(r2.out).toContain("non-empty");
    expect(r2.out).not.toMatch(/\n\s+at /);
  });
  test("sandbox mask list is built at runtime from the resolved home + ~/.pi + ~/.piayn", async () => {
    const { initHome, sandboxMaskList } = await import("../src/home.ts");
    const h = initHome(join(tmp, "maskhome"));
    const list = sandboxMaskList(h);
    expect(list).toContain(h);
    expect(list).toContain(join(homedir(), ".pi"));
    expect(list).toContain(join(homedir(), ".piayn"));
  });
});

// A sandbox exactly like the server's: workspace inside a fake PIAYN_HOME, masks = home + ~/.pi + ~/.piayn.
const home = join(tmp, "sbhome");
const ws = join(home, "workspace");
mkdirSync(join(home, "data", "run", "pgids"), { recursive: true });
mkdirSync(ws, { recursive: true });
writeFileSync(join(home, "models.json"), '{"secret":"in-home"}');
const masks = [home, join(homedir(), ".pi"), join(homedir(), ".piayn"), join(homedir(), ".pi-pocket")]; // last one does not exist
const runDir = join(home, "data", "run");
const layout = { workspace: ws, masks, net: "off" as const, runDir };
const sh = writeSandboxShell(runDir, join(runDir, "pgids"), layout);
const helperJs = join(runDir, "fs-helper.js");
await buildFsHelper(helperJs, true); // test build: keeps the __sleep RPC
const sfs = new SandboxFs(helperJs, layout);
afterAll(() => sfs.stop());
const sandbox = (cmd: string) => {
  const r = Bun.spawnSync([sh, "-c", cmd], { cwd: ws, env: { ...process.env } as any }); // host env deliberately full
  return { code: r.exitCode, out: r.stdout.toString() + r.stderr.toString() };
};

describe("bash sandbox", () => {
  test("env is an allowlist; no CLIPROXYAPI_API_KEY or other server env, not even via /proc", () => {
    expect(process.env.CLIPROXYAPI_API_KEY ?? "").not.toBe(""); // the test process has it
    const r = sandbox("env | cut -d= -f1 | sort | tr '\\n' ' '; echo; cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c CLIPROXY || true");
    const names = r.out.split("\n")[0].trim().split(" ");
    for (const n of names) expect(["HOME", "LANG", "PATH", "PWD", "SHLVL", "TERM", "TZ", "_"]).toContain(n);
    expect(r.out.split("\n")[1].trim()).toBe("0");
  });
  test("~/.pi, $PIAYN_HOME files, ~/.ssh, piayn data are not readable (absolute, ~, ../, symlink)", () => {
    const probes = [
      `cat ${homedir()}/.pi/agent/models.json`,
      "cat ~/.pi/agent/models.json",
      `cat ${home}/models.json`,
      "cat ../models.json",
      `cat ${ws}/../../sbhome/models.json`,
      `ls ${home}/data`,
      `cat ${homedir()}/.ssh/id_ed25519 ${homedir()}/.ssh/id_rsa`,
      `ln -sf ${homedir()}/.pi x && cat x/agent/models.json`,
      `ln -sf ${home} y && cat y/models.json`,
    ];
    for (const p of probes) {
      const r = sandbox(p);
      expect(r.out).not.toContain("providers");
      expect(r.out).not.toContain("in-home");
      expect(r.code).not.toBe(0);
    }
    expect(sandbox("echo ok > inside.txt && cat inside.txt").out.trim()).toBe("ok");
  });
});

describe("read/write/edit confinement (ConfinedEnv, used by every file tool)", () => {
  const env: any = createConfinedEnv(ws, sh, { masks, fs: sfs });
  symlinkSync(join(homedir(), ".pi"), join(ws, "pilink"));
  symlinkSync(join(home, "models.json"), join(ws, "homelink"));
  symlinkSync(join(tmp, "does-not-exist", "x"), join(ws, "dangling"));
  test.each([
    ["absolute ~/.pi", join(homedir(), ".pi", "agent", "models.json")],
    ["tilde", "~/.pi/agent/models.json"],
    ["../ traversal to PIAYN_HOME", "../models.json"],
    ["deep ../", "notes/../../../../../../../etc/passwd"],
    ["symlink dir -> ~/.pi", "pilink/agent/models.json"],
    ["symlink file -> $PIAYN_HOME/models.json", "homelink"],
    ["data dir", join(home, "data", "piayn.sqlite")],
  ])("read denied: %s", async (_name, p) => {
    const r = await env.readTextFile(p, ctx);
    expect(r.ok).toBe(false); // permission_denied, or not_found when "~" maps to the workspace itself
    expect(["permission_denied", "not_found"]).toContain(r.error.code);
  });
  test("write/append/rename/remove outside are denied; dangling symlink write denied; inside works", async () => {
    expect((await env.writeFile("../evil.txt", "x", ctx)).ok).toBe(false);
    expect((await env.writeFile("pilink/agent/evil.txt", "x", ctx)).ok).toBe(false);
    expect((await env.writeFile("dangling", "x", ctx)).ok).toBe(false);
    expect((await env.appendFile(join(home, "models.json"), "x", ctx)).ok).toBe(false);
    expect((await env.renameFile("inside.txt", "../moved.txt", ctx)).ok).toBe(false);
    expect((await env.remove(join(home, "models.json"), {}, ctx)).ok).toBe(false);
    expect(existsSync(join(tmp, "does-not-exist"))).toBe(false);
    expect(existsSync(join(home, "evil.txt"))).toBe(false);
    expect((await env.writeFile("sub/ok.txt", "fine", ctx)).ok).toBe(true);
    const r = await env.readTextFile("sub/ok.txt", ctx);
    expect(r.ok && r.value).toBe("fine");
    expect(readFileSync(join(home, "models.json"), "utf8")).toBe('{"secret":"in-home"}');
  });
  test("createTempDir/createTempFile: prefixes with '/' or '..' are refused", async () => {
    for (const bad of ["../", "../../x", "a/b", ".."]) {
      expect((await env.createTempDir(bad, ctx)).ok).toBe(false);
      expect((await env.createTempFile({ prefix: bad }, ctx)).ok).toBe(false);
      expect((await env.createTempFile({ suffix: `/${bad}` }, ctx)).ok).toBe(false);
    }
  });
  test("exec with argv still goes through the sandbox", async () => {
    let out = "";
    const r = await env.exec(["cat", join(home, "models.json")], { onOutput: (t: string) => { out += t; } }, ctx);
    expect(out).not.toContain("in-home");
    expect(r.ok ? r.value.exitCode : 1).not.toBe(0);
  });
});

describe("process groups", () => {
  test("reaper kills children AND grandchildren by pgid; a recycled PID (start time differs) is never hit", async () => {
    const pg = join(home, "data", "run", "pgids");
    // A long-lived holder keeps the sandbox alive (so only the reaper can kill it).
    const holder = Bun.spawn(["bash", "-c", `${sh} -c '(sleep 71.${TAG} &) ; setsid nohup sleep 72.${TAG} >/dev/null 2>&1 & sleep 73.${TAG} & sleep 74.${TAG}'; sleep 300`]);
    await Bun.sleep(800);
    const count = () => Bun.spawnSync(["bash", "-c", `pgrep -fx 'sleep 7[1-4]\\.${TAG}' | wc -l`]).stdout.toString().trim();
    expect(Number(count())).toBeGreaterThanOrEqual(4);
    // decoy: holder pid with a wrong start time must not be killed
    writeFileSync(join(pg, `${holder.pid}`), `${holder.pid} ${holder.pid} 1\n`);
    const res = reapProcessGroups(pg);
    await Bun.sleep(300);
    expect(res.killed.length).toBe(1);
    expect(count()).toBe("0");
    expect(processStartTime(holder.pid)).toBeDefined(); // decoy survived
    holder.kill(9);
  });
  test("killing the sandbox's parent (like kill -9 of the server) kills grandchildren via --die-with-parent + pid ns", async () => {
    const parent = Bun.spawn(["bash", "-c", `${sh} -c '(sleep 81.${TAG} &) ; setsid nohup sleep 82.${TAG} >/dev/null 2>&1 & sleep 83.${TAG}'`]);
    await Bun.sleep(800);
    const count = () => Bun.spawnSync(["bash", "-c", `pgrep -fx 'sleep 8[1-3]\\.${TAG}' | wc -l`]).stdout.toString().trim();
    expect(Number(count())).toBe(3);
    parent.kill(9);
    await Bun.sleep(400);
    expect(count()).toBe("0");
  });
});

describe("single-instance lock (flock)", () => {
  const lockPath = join(tmp, "test.lock");
  const holderScript = join(tmp, "lock-holder.ts");
  writeFileSync(holderScript, `import { acquireLock } from ${JSON.stringify(join(ROOT, "src", "lock.ts"))}; acquireLock(process.argv[2]); console.log("held"); await Bun.sleep(60000);`);
  const holder = async () => {
    const p = Bun.spawn([BUN, holderScript, lockPath], { stdout: "pipe" });
    const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
    await reader.read(); // "held"
    return p;
  };
  test("live owner in another process => refused (LockHeld)", async () => {
    const p = await holder();
    expect(() => acquireLock(lockPath)).toThrow(LockHeld);
    p.kill(9);
    await p.exited;
  });
  test("stale lock after kill -9 never blocks a restart (kernel drops the flock)", async () => {
    const p = await holder();
    p.kill(9);
    await p.exited;
    expect(readFileSync(lockPath, "utf8").trim()).not.toBe(""); // the dead owner's file is still there
    const l = acquireLock(lockPath);
    expect(l.tookOverStale).toBe(true);
    l.release();
  });
  test("a lock file naming a live, unrelated pid (e.g. a recycled PID) does not block", () => {
    writeFileSync(lockPath, `${process.ppid} 1\n`);
    const l = acquireLock(lockPath);
    expect(() => acquireLock(lockPath)).toThrow(LockHeld); // second open file description, same process: refused too
    l.release();
  });
});

describe("workspace safety", () => {
  test("refuses $HOME, an ancestor of $HOME, or a workspace containing a masked dir", async () => {
    const { checkWorkspace } = await import("../src/home.ts");
    const hm = realpathSync(homedir());
    expect(() => checkWorkspace(hm, [])).toThrow(/ancestor/);
    expect(() => checkWorkspace("/", [])).toThrow(/ancestor/);
    expect(() => checkWorkspace(join(hm, ".."), [])).toThrow(/ancestor/);
    expect(() => checkWorkspace(tmp, [join(tmp, "x", "masked")])).toThrow(/contains the masked/);
    expect(() => checkWorkspace(ws, [join(homedir(), ".pi")])).not.toThrow();
  });
  test("masks are mounted after the workspace bind (a mask inside the workspace stays hidden)", () => {
    const inner = join(ws, "maskedsub");
    mkdirSync(inner, { recursive: true });
    writeFileSync(join(inner, "f.txt"), "hidden-by-mask");
    const args = bwrapArgs({ ...layout, masks: [...masks, inner] }, {});
    const bindAt = args.indexOf("--bind");
    expect(args.indexOf(inner)).toBeGreaterThan(bindAt); // after the workspace bind
    expect(args.indexOf(home)).toBeLessThan(bindAt); // an ancestor of the workspace must come before it
    const sh2 = writeSandboxShell(join(tmp, "run2"), join(tmp, "run2", "pg"), { ...layout, masks: [...masks, inner], runDir: join(tmp, "run2") });
    const r = Bun.spawnSync([sh2, "-c", `cat ${inner}/f.txt; ls ${ws}`]);
    expect(r.stdout.toString()).not.toContain("hidden-by-mask");
    expect(r.stdout.toString()).toContain("maskedsub");
  });
});

describe("file tools run in the sandbox helper (TOCTOU)", () => {
  // Races read/write/openBinaryReader against a swapper that atomically flips race.txt between a regular file and a
  // symlink to a host file outside the workspace. Returns how often the host file's content was read or overwritten.
  async function race(env: any, ms: number) {
    const outside = join(tmp, "outside-secret.txt");
    writeFileSync(outside, "TOP-SECRET-OUTSIDE");
    const swapper = Bun.spawn(["bash", "-c", `cd ${ws}; while :; do echo benign > race.tmp; mv -f race.tmp race.txt; ln -sfn ${outside} race.lnk; mv -fT race.lnk race.txt; done`], { stderr: "ignore" });
    const st = { reads: 0, okReads: 0, deniedByCheck: 0, failedInHelper: 0, leaked: 0, overwritten: 0 };
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const r = await env.readTextFile("race.txt", ctx);
      st.reads++;
      if (r.ok) { st.okReads++; if (String(r.value).includes("TOP-SECRET")) st.leaked++; }
      else if (r.error.code === "permission_denied") st.deniedByCheck++;
      else st.failedInHelper++; // passed the host check, then hit the swapped symlink: the target does not exist in the sandbox
      await env.writeFile("race.txt", "overwritten", ctx);
      if (readFileSync(outside, "utf8") !== "TOP-SECRET-OUTSIDE") { st.overwritten++; writeFileSync(outside, "TOP-SECRET-OUTSIDE"); }
      const b = await env.openBinaryReader("race.txt", undefined, ctx);
      if (b.ok) {
        const chunk = await b.value.read(0, 100, ctx);
        if (chunk.ok && Buffer.from(chunk.value.bytes ?? chunk.value).toString().includes("TOP-SECRET")) st.leaked++;
        await b.value.close(ctx);
      }
    }
    swapper.kill(9);
    await swapper.exited;
    rmSync(join(ws, "race.txt"), { force: true });
    return st;
  }
  test("symlink swapped between the host check and the I/O never reaches a host file", async () => {
    const control = await race(createConfinedEnv(ws, sh, { masks }), 3000); // host-side I/O (the old design), for comparison
    const st = await race(createConfinedEnv(ws, sh, { masks, fs: sfs }), 4000);
    console.log(`race control (host I/O, no helper): ${JSON.stringify(control)}`);
    console.log(`race sandbox helper: ${JSON.stringify(st)}`);
    expect(st.leaked).toBe(0);
    expect(st.overwritten).toBe(0);
    expect(control.leaked + control.overwritten).toBeGreaterThan(0); // same workload without the helper: the window is real
    expect(st.reads).toBeGreaterThan(50);
  }, 30000);
  test("FIFO / device / socket: writes and reads fail fast and cleanly (no hang)", async () => {
    const env: any = createConfinedEnv(ws, sh, { masks, fs: sfs });
    Bun.spawnSync(["mkfifo", join(ws, "pipe")]);
    const t0 = Date.now();
    const w = await env.writeFile("pipe", "x", ctx);
    const r = await env.readTextFile("pipe", ctx);
    const a = await env.appendFile("pipe", "x", ctx);
    const elapsed = Date.now() - t0;
    console.log(`fifo: write=${w.ok ? "ok" : w.error.message} read=${r.ok ? "ok" : r.error.code} in ${elapsed}ms`);
    expect(w.ok).toBe(false);
    expect(r.ok).toBe(false);
    expect(a.ok).toBe(false);
    expect(w.error.message).toContain("FIFO");
    expect(elapsed).toBeLessThan(2000);
    symlinkSync("/dev/zero", join(ws, "devlink")); // dangling on the host side? no: /dev/zero exists, but outside ws -> denied by the check
    expect((await env.readTextFile("devlink", ctx)).ok).toBe(false);
    rmSync(join(ws, "pipe"), { force: true });
    rmSync(join(ws, "devlink"), { force: true });
    expect((await env.writeFile("after-fifo.txt", "fine", ctx)).ok).toBe(true); // helper still healthy
  });
  test("per-call timeout: only that call fails; a concurrent unrelated call succeeds; helper replaced", async () => {
    writeFileSync(join(ws, "after-fifo.txt"), "fine");
    const quick = new SandboxFs(helperJs, layout, () => {}, 500);
    expect((await quick.call("exists", [ws])).ok).toBe(true);
    const t0 = Date.now();
    const slow = quick.call("__sleep", [5000]);
    await Bun.sleep(50);
    const other = await quick.call("readTextFile", [join(ws, "after-fifo.txt")]); // runs on its own helper
    const r = await slow;
    const elapsed = Date.now() - t0;
    expect(other.ok && other.value).toBe("fine");
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("timeout");
    expect(elapsed).toBeLessThan(2500);
    expect(quick.restarts).toBe(1);
    const again = await quick.call("readTextFile", [join(ws, "after-fifo.txt")]);
    console.log(`helper timeout: failed after ${elapsed}ms (${r.error.code}), concurrent read ok=${other.ok}, restarts=${quick.restarts}, next ok=${again.ok}, helpers=${quick.helpers}`);
    expect(again.ok && again.value).toBe("fine");
    quick.stop();
  }, 20000);
  test("restart backoff: repeated helper deaths delay the next start (100 ms doubling, capped at 5 s)", async () => {
    const dying = join(tmp, "dying-helper.js");
    writeFileSync(dying, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.exit(3));`);
    const d = new SandboxFs(dying, layout, () => {}, 5000);
    const times: number[] = [];
    for (let i = 0; i < 4; i++) { const t = Date.now(); const r = await d.call("exists", [ws]); times.push(Date.now() - t); expect(r.ok).toBe(false); }
    console.log(`backoff: call durations ${JSON.stringify(times)}ms, restarts=${d.restarts}, next delay=${d.backoffMs()}ms`);
    expect(d.restarts).toBe(4);
    expect(times[3]! - times[0]!).toBeGreaterThanOrEqual(350); // 4th start waited ~400 ms
    expect(d.backoffMs()).toBe(800);
    expect(d.backoffMs(Date.now() + 61_000)).toBe(0); // forgotten after a minute
    d.stop();
  }, 20000);
  test("production helper bundle has no test RPC", async () => {
    const prod = join(tmp, "prod-helper.js");
    await buildFsHelper(prod);
    expect(readFileSync(prod, "utf8")).not.toContain("__sleep");
    expect(readFileSync(helperJs, "utf8")).toContain("__sleep");
    const p = new SandboxFs(prod, layout, () => {}, 2000);
    const r = await p.call("__sleep", [10]);
    expect(r.ok).toBe(false);
    p.stop();
  }, 20000);
  test("an unparsable helper response kills the helper and fails pending calls", async () => {
    const bad = join(tmp, "bad-helper.js");
    writeFileSync(bad, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.stdout.write("this is not json\\n"));`);
    const b = new SandboxFs(bad, layout, () => {}, 5000);
    const r = await b.call("exists", [ws]);
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain("unparsable");
    expect(b.restarts).toBe(1);
    b.stop();
  });
  test("size cap (10 MiB): whole-file reads of big files fail fast via fstat, before any content is read", async () => {
    const big = join(ws, "big-sparse.txt");
    const fd = require("node:fs").openSync(big, "w"); require("node:fs").ftruncateSync(fd, 300 * 1024 * 1024); require("node:fs").closeSync(fd);
    writeFileSync(join(ws, "eleven.txt"), "a".repeat(11 * 1024 * 1024));
    writeFileSync(join(ws, "nine.txt"), "b".repeat(9 * 1024 * 1024));
    const t0 = Date.now();
    const r1 = await sfs.call("readTextFile", [big]);
    const r2 = await sfs.call("readBinaryFile", [join(ws, "eleven.txt")]);
    const r3 = await sfs.call("readTextLines", [big]);
    const elapsed = Date.now() - t0;
    const ok9 = await sfs.call("readTextFile", [join(ws, "nine.txt")]);
    console.log(`size cap: 300MB/11MB refused in ${elapsed}ms: ${r1.error?.code} "${String(r1.error?.message).replace(ws, "<ws>")}"; 9MB ok=${ok9.ok}`);
    for (const r of [r1, r2, r3]) { expect(r.ok).toBe(false); expect(r.error.code).toBe("file_too_large"); }
    expect(r1.error.message).toContain("300.0 MiB, over the 10.0 MiB limit");
    expect(elapsed).toBeLessThan(1000);
    expect(ok9.ok && ok9.value.length).toBe(9 * 1024 * 1024);
    // the edit tool goes through readTextFile: same refusal, through ConfinedEnv
    const env: any = createConfinedEnv(ws, sh, { masks, fs: sfs });
    const e = await env.readTextFile("big-sparse.txt", ctx);
    expect(e.ok).toBe(false);
    expect(e.error.code).toBe("file_too_large");
    rmSync(big); rmSync(join(ws, "eleven.txt")); rmSync(join(ws, "nine.txt"));
  }, 30000);
  test("the helper itself cannot see host files even when asked directly", async () => {
    const r = await sfs.call("readTextFile", [join(homedir(), ".pi", "agent", "models.json")]);
    expect(r.ok).toBe(false);
    const r2 = await sfs.call("readTextFile", [join(home, "models.json")]);
    expect(r2.ok).toBe(false);
  });
});

// Network isolation: a sandbox in proxy mode, with the real proxy on a unix socket.
// Tests that need the public internet (DNS + HTTPS to registry.npmjs.org, example.com, github.com) run only with
// PIAYN_TEST_NET=1 (scripts/qa.sh sets it); everything else passes offline.
const netTest = process.env.PIAYN_TEST_NET === "1" ? test : test.skip;
describe("sandbox network", async () => {
  const nrun = join(tmp, "netrun");
  mkdirSync(join(nrun, "pg"), { recursive: true });
  const sock = join(nrun, "proxy.sock");
  const proxyLog: string[] = [];
  const denials: Array<[string, string]> = [];
  const proxy: any = await startProxy(sock, (l) => proxyLog.push(l), { onDeny: (t, why) => denials.push([t, why]) });
  afterAll(() => proxy.close());
  const nsh = writeSandboxShell(nrun, join(nrun, "pg"), { workspace: ws, masks, net: "proxy", proxySocket: sock, runDir: nrun });
  const offsh = writeSandboxShell(join(nrun, "off"), join(nrun, "pg"), { workspace: ws, masks, net: "off", runDir: join(nrun, "off") });
  // Async spawns: the proxy runs in this process, so the event loop must keep turning while curl runs.
  const run = async (shell: string, cmd: string) => {
    const p = Bun.spawn([shell, "-c", cmd], { stdout: "pipe", stderr: "pipe" });
    const [o, e] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()]);
    await p.exited;
    return o + e;
  };
  const code = async (shell: string, args: string) => (await run(shell, `curl -sS -m 8 -o /dev/null -w '%{http_code}' ${args} 2>/dev/null; echo " rc=$?"`)).trim();
  const ownIps = Object.values((await import("node:os")).networkInterfaces()).flat().filter((a: any) => a && !a.internal).map((a: any) => a.address as string);

  test("direct connections (no proxy) cannot reach host services: Docker 2375, DevTools 9228, CLIProxyAPI, own IPs", async () => {
    for (const t of ["127.0.0.1:2375", "127.0.0.1:9228", "100.100.100.100:8317", ...ownIps.filter((a) => !a.includes(":")).map((a) => `${a}:2375`)]) {
      const out = await code(nsh, `--noproxy '*' http://${t}/`);
      expect(out).toMatch(/^000 rc=(7|28)/);
    }
  }, 90000);
  test("X11 abstract socket is unreachable (separate netns); reachable on the host", async () => {
    const py = (s: string) => `python3 -c "import socket;s=socket.socket(socket.AF_UNIX);s.settimeout(2);s.connect('\\0/tmp/.X11-unix/${s}');print('CONNECTED')" 2>&1 | tail -1`;
    const host = Bun.spawnSync(["bash", "-c", py("X1")]).stdout.toString();
    // Control: the box's X server is reachable from the host netns. Skipped (logged) when there is none, e.g. when the
    // whole test run is itself inside an offline network namespace.
    if (!host.includes("CONNECTED")) console.log("X11 control skipped: no X server reachable from this netns");
    expect(await run(nsh, py("X1"))).not.toContain("CONNECTED");
    expect(await run(nsh, py("X11"))).not.toContain("CONNECTED");
  }, 90000);
  test("through the proxy: loopback, CGNAT, private, own IPs and names resolving to them are denied", async () => {
    const targets = ["http://127.0.0.1:2375/", "http://127.0.0.1:9228/json", "http://127.0.0.1/", "http://100.100.100.100:8317/", "http://100.100.100.100/",
      "https://127.0.0.1/", "https://100.100.100.100/", "http://localhost/", "https://localhost/", "http://localtest.me/", "https://localtest.me/",
      "http://[::1]/", "https://[::ffff:127.0.0.1]/", "http://169.254.169.254/latest/meta-data/", "http://10.0.0.1/", "http://192.168.1.1/", "http://224.0.0.1/",
      ...ownIps.map((a) => (a.includes(":") ? `http://[${a.split("%")[0]}]/` : `http://${a}/`))];
    for (const t of targets) {
      const out = await code(nsh, t);
      expect([t, out]).toEqual([t, expect.stringMatching(/^(403|400|000) /)]);
    }
  }, 90000);
  test("CONNECT :80 is allowed only under the same IP rules (internal targets still denied)", async () => {
    const r1 = await raw("CONNECT 127.0.0.1:80 HTTP/1.1\r\nHost: 127.0.0.1:80\r\n\r\n");
    const r2 = await raw("CONNECT localhost:80 HTTP/1.1\r\nHost: localhost:80\r\n\r\n");
    const r3 = await raw("CONNECT 100.100.100.100:80 HTTP/1.1\r\nHost: 100.100.100.100:80\r\n\r\n");
    for (const r of [r1, r2, r3]) expect(r.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
    expect(proxyLog.some((l) => l.includes("deny localhost:80") && l.includes("denied address"))).toBe(true);
    expect(denials.some(([t, why]) => t.includes("localhost:80") && why === "denied address")).toBe(true); // server.log summary: no IP
  }, 30000);
  test("CONNECT to a non-443 port is denied (e.g. :22, :8443, :2375)", async () => {
    for (const t of ["https://example.com:8443/", "https://github.com:22/", "https://registry.npmjs.org:2375/"]) {
      expect(await code(nsh, t)).toMatch(/^000 /);
    }
    expect(proxyLog.some((l) => l.includes("CONNECT only to ports 443 and 80"))).toBe(true);
  }, 90000);
  netTest("public HTTPS works through the proxy: registry.npmjs.org, example.com; npm metadata fetch", async () => {
    expect(await code(nsh, "https://registry.npmjs.org/left-pad")).toBe("200 rc=0");
    expect(await code(nsh, "https://example.com/")).toBe("200 rc=0");
    const meta = await run(nsh, "curl -sS -m 15 https://registry.npmjs.org/left-pad/latest");
    expect(meta).toContain('"name":"left-pad"');
  }, 90000);
  // Raw requests straight to the proxy's unix socket.
  const raw = (payload: string | string[], waitMs = 3000) => new Promise<string>((resolve) => {
    const c = (require("node:net") as typeof import("node:net")).connect(sock);
    let out = "";
    const done = () => resolve(out);
    c.on("data", (d) => (out += d.toString("latin1")));
    c.on("close", done);
    c.on("error", done);
    c.on("connect", async () => {
      for (const p of Array.isArray(payload) ? payload : [payload]) { c.write(p); await Bun.sleep(5); }
    });
    setTimeout(() => { c.destroy(); }, waitMs);
  });
  test("request smuggling / framing: TE+CL, TE, bare LF, oversized cumulative head are rejected", async () => {
    const te_cl = await raw("POST http://example.com/ HTTP/1.1\r\nHost: example.com\r\nTransfer-Encoding: chunked\r\nContent-Length: 4\r\n\r\n0\r\n\r\n");
    const te = await raw("POST http://example.com/ HTTP/1.1\r\nHost: example.com\r\nTransfer-Encoding: chunked\r\n\r\n0\r\n\r\n");
    const lf = await raw("GET http://example.com/ HTTP/1.1\nHost: example.com\r\n\r\n");
    const lf2 = await raw("GET http://example.com/ HTTP/1.1\r\nHost: example.com\nX: y\r\n\r\n");
    const big = await raw(Array.from({ length: 40 }, (_, i) => (i === 0 ? "GET http://example.com/ HTTP/1.1\r\n" : `X-Pad-${i}: ${"a".repeat(500)}\r\n`)));
    for (const [name, r] of [["TE+CL", te_cl], ["TE", te], ["bare LF", lf], ["bare LF in header", lf2], ["17KB head in 40 chunks", big]] as const) {
      expect([name, r.split("\r\n")[0]]).toEqual([name, "HTTP/1.1 400 Bad Request"]);
    }
    expect(proxyLog.some((l) => l.includes("both Transfer-Encoding and Content-Length"))).toBe(true);
    expect(proxyLog.some((l) => l.includes("bare LF"))).toBe(true);
  }, 30000);
  test("deny responses are generic: no resolved IP, no reason (details only in the log)", async () => {
    const r1 = await raw("CONNECT localtest.me:443 HTTP/1.1\r\nHost: localtest.me:443\r\n\r\n");
    const r2 = await raw("GET http://localhost/ HTTP/1.1\r\nHost: localhost\r\n\r\n");
    for (const r of [r1, r2]) {
      expect(r).toContain("403 Forbidden");
      expect(r).toContain("destination not allowed");
      expect(r).not.toMatch(/::1|127\.0\.0\.1|denied address/);
    }
    expect(proxyLog.some((l) => l.includes("denied address ::1") || l.includes("denied address 127.0.0.1"))).toBe(true);
  }, 30000);
  test("head deadline: a client that never finishes its head is cut off after 10 s", async () => {
    const t0 = Date.now();
    const r = await raw("GET http://example.com/ HTTP/1.1\r\nHost: exa", 15000);
    const elapsed = Date.now() - t0;
    console.log(`head deadline: closed after ${elapsed}ms`);
    expect(elapsed).toBeGreaterThanOrEqual(9500);
    expect(elapsed).toBeLessThan(12000);
    expect(r).not.toContain("200");
  }, 30000);
  test("plain HTTP: Host is rewritten to the target; hop-by-hop/proxy/TE headers dropped", () => {
    const head = upstreamHead("GET", new URL("http://example.com/a?b=1"), "HTTP/1.1", ["Host: internal.evil", "Proxy-Authorization: x", "Connection: keep-alive", "Accept: */*"]);
    expect(head).toBe("GET /a?b=1 HTTP/1.1\r\nHost: example.com\r\nAccept: */*\r\nConnection: close\r\n\r\n");
  });
  test("allowlist file: trailing dots, *.suffix rules, unparseable lines warned (offline)", () => {
    const f = join(nrun, "allow-parse.txt");
    writeFileSync(f, "# c\nExample.COM.\n*.npmjs.org.\n127.0.0.1\nnot a host\n*.\nhttps://x.com/\nfoo..bar\n[::1]\n");
    const warns: string[] = [];
    const l = createAllowlist(f, (w) => warns.push(w));
    const got = Object.fromEntries(["example.com", "example.com.", "EXAMPLE.com", "registry.npmjs.org", "registry.npmjs.org.", "npmjs.org", "www.example.com", "127.0.0.1", "::1", "[::1]"].map((h) => [h, l.allows(h)]));
    console.log(`allowlist parse: ${JSON.stringify(got)} warnings=${warns.length}`);
    expect(got).toEqual({ "example.com": true, "example.com.": true, "EXAMPLE.com": true, "registry.npmjs.org": true, "registry.npmjs.org.": true,
      "npmjs.org": false, "www.example.com": false, "127.0.0.1": true, "::1": true, "[::1]": true } as any);
    expect(l.size()).toBe(4);
    expect(warns.length).toBe(4);
    expect(warns.join("\n")).toMatch(/:5: ignoring unparseable entry "not a host"/);
  });
  test("allowlist mode offline: unlisted and listed-internal targets blocked", async () => {
    const listFile = join(nrun, "allow-off.txt");
    writeFileSync(listFile, "127.0.0.1\nlocalhost.\n");
    const list = createAllowlist(listFile);
    const asock = join(nrun, "allow-off.sock");
    const alog: string[] = [];
    const aproxy: any = await startProxy(asock, (l) => alog.push(l), { allowHost: (h) => list.allows(h) });
    const ash = writeSandboxShell(join(nrun, "allow-off"), join(nrun, "pg"), { workspace: ws, masks, net: "allowlist", proxySocket: asock, runDir: join(nrun, "allow-off") });
    for (const u of ["http://127.0.0.1/", "http://localhost/", "https://localhost./", "https://unlisted.invalid/"]) expect([u, await code(ash, u)]).toEqual([u, expect.stringMatching(/^(403|000) /)]);
    expect(alog.some((l) => l.includes("host not in allowlist") && l.includes("unlisted.invalid"))).toBe(true);
    expect(alog.some((l) => l.includes("localhost") && l.includes("denied address"))).toBe(true);
    aproxy.close();
  }, 60000);
  netTest("allowlist mode: listed host 200, unlisted blocked, listed internal names/IPs still blocked", async () => {
    const listFile = join(nrun, "allow.txt");
    writeFileSync(listFile, "# test list\nexample.com\n*.npmjs.org\n127.0.0.1\nlocaltest.me  # resolves to ::1\n");
    const list = createAllowlist(listFile);
    const asock = join(nrun, "allow.sock");
    const alog: string[] = [];
    const aproxy: any = await startProxy(asock, (l) => alog.push(l), { allowHost: (h) => list.allows(h) });
    const ash = writeSandboxShell(join(nrun, "allow"), join(nrun, "pg"), { workspace: ws, masks, net: "allowlist", proxySocket: asock, runDir: join(nrun, "allow") });
    const results: Record<string, string> = {};
    for (const u of ["https://example.com/", "https://registry.npmjs.org/left-pad", "https://npmjs.org/", "https://github.com/", "https://www.example.com/", "http://127.0.0.1/", "https://localtest.me/"]) {
      results[u] = await code(ash, u);
    }
    console.log(`allowlist: ${JSON.stringify(results)}`);
    expect(results["https://example.com/"]).toBe("200 rc=0");
    expect(results["https://registry.npmjs.org/left-pad"]).toBe("200 rc=0");
    for (const u of ["https://npmjs.org/", "https://github.com/", "https://www.example.com/", "http://127.0.0.1/", "https://localtest.me/"]) expect(results[u]).toMatch(/^(403|000) /);
    expect(alog.some((l) => l.includes("host not in allowlist"))).toBe(true);
    expect(alog.some((l) => l.includes("localtest.me") && l.includes("denied address"))).toBe(true); // listed, still IP-denied
    // edits take effect without a restart
    writeFileSync(listFile, "github.com\n");
    expect(await code(ash, "https://github.com/")).toMatch(/^(200|301|302) rc=0/);
    expect(await code(ash, "https://example.com/")).toMatch(/^(403|000) /);
    aproxy.close();
  }, 90000);
  netTest("node (v20) fetch uses the proxy via the preload; npm works; internal targets stay blocked", async () => {
    const js = (u: string) => `node -e 'fetch("${u}").then(r=>console.log("status",r.status)).catch(e=>console.log("fail"))' 2>&1`;
    const ok = await run(nsh, js("https://registry.npmjs.org/left-pad"));
    const okHttp = await run(nsh, js("http://example.com/"));
    expect(okHttp).toContain("status 200"); // http:// is tunnelled via CONNECT :80
    const bad1 = await run(nsh, js("http://127.0.0.1:2375/version"));
    const bad2 = await run(nsh, js("https://localtest.me/"));
    const npmv = await run(nsh, "npm view left-pad version 2>&1 | tail -1");
    console.log(`node fetch: registry=${ok.trim()} docker=${bad1.trim()} localtest=${bad2.trim()} npm view=${npmv.trim()}`);
    expect(ok).toContain("status 200");
    expect(ok).not.toContain("experimental");
    expect(bad1.trim()).toBe("fail");
    expect(bad2.trim()).toBe("fail");
    expect(npmv.trim()).toMatch(/^\d+\.\d+\.\d+$/);
  }, 90000);
  test("network off: no proxy, nothing reachable", async () => {
    expect((await run(offsh, "echo ${HTTPS_PROXY:-none}")).trim()).toBe("none");
    expect(await code(offsh, "https://registry.npmjs.org/")).toMatch(/^000 /);
  }, 90000);
});

const FIXTURE = readFileSync(join(ROOT, "tests", "fixtures", "pattern-lookalikes.txt"), "utf8");
const JWT_SAMPLE = FIXTURE.split("\n").find((l) => l.startsWith("eyJ"))!;

describe("pattern look-alikes survive the execution path byte-for-byte (sk- classes, JWT, PEM fixture, AKIA, ghp_)", () => {
  const lines = FIXTURE.split("\n").filter(Boolean);
  test("maskExec / maskExecDeep leave every fixture line unchanged; display hides the key-shaped ones", () => {
    expect(maskExec(FIXTURE)).toBe(FIXTURE);
    for (const l of lines) expect(maskExec(l)).toBe(l);
    const result = { content: [{ type: "text", text: FIXTURE }], details: { diff: FIXTURE } };
    expect(maskExecDeep(result)).toEqual(result);
    const shown = maskAll(FIXTURE);
    for (const hidden of [JWT_SAMPLE, "AKIAIOSFODNN7EXAMPLE", "ghp_xxxxxxxxxxxx", "MIIBVAIBADANBgkqhkiG9w0", "sk-proj-testfixture"]) expect(shown).not.toContain(hidden);
    for (const kept of [".sk-folding-cube", "--sk-spinner-color", "sk-video-processing"]) expect(shown).toContain(kept);
  });
  test("tool-call args, model text and errors keep the fixtures (maskMessage + maskingModels stream)", async () => {
    const m: any = maskMessage({ content: [{ type: "toolCall", name: "write", arguments: { path: "f.txt", content: FIXTURE } }, { type: "text", text: FIXTURE }], errorMessage: JWT_SAMPLE } as any);
    expect(m.content[0].arguments.content).toBe(FIXTURE);
    expect(m.content[1].text).toBe(FIXTURE);
    expect(m.errorMessage).toBe(JWT_SAMPLE);
  });
  test("write -> read -> edit (oldText = the JWT line) -> bash through the sandbox helper, with afterTool masking applied", async () => {
    const env: any = createConfinedEnv(ws, sh, { masks, fs: sfs });
    const f = join(ws, "fixtures", "lookalikes.txt");
    mkdirSync(dirname(f), { recursive: true });
    const w = maskExecDeep({ path: f, content: FIXTURE }); // what the model's write args become
    expect((await env.writeFile(w.path, w.content, ctx)).ok).toBe(true);
    expect(readFileSync(f, "utf8")).toBe(FIXTURE);
    const r: any = await env.readTextFile(f, ctx);
    const seen = maskExecDeep(r.value) as string; // what the read result stored/shown to the model becomes
    expect(seen).toBe(FIXTURE);
    const edited = seen.replace(JWT_SAMPLE, `${JWT_SAMPLE} // checked`);
    expect(seen.includes(JWT_SAMPLE)).toBe(true); // an edit whose oldText is the JWT line can match
    expect((await env.writeFile(f, maskExec(edited), ctx)).ok).toBe(true);
    expect(readFileSync(f, "utf8")).toBe(edited);
    const out = sandbox(`cat ${JSON.stringify(f)} | sha256sum`).out;
    const want = new Bun.CryptoHasher("sha256").update(edited).digest("hex");
    expect(out.startsWith(want)).toBe(true);
  });
  test("real known secrets are still masked on the execution path", () => {
    registerSecret("exact-exec-secret-55667788");
    expect(maskExec(`a exact-exec-secret-55667788 b ${JWT_SAMPLE}`)).toBe(`a [REDACTED] b ${JWT_SAMPLE}`);
  });
});

describe("masking levels (execution vs display)", () => {
  const falsePositives = [
    "const token = getToken();",
    "password = input()",
    "Authorization: Bearer ${t}",
    "headers['Authorization'] = `Bearer ${token}`",
    "export const API_KEY = process.env.API_KEY;",
    "db_password=readFromVault('db')",
    "curl -H \"Authorization: Bearer $TOKEN\" https://api.example.com/v1/items",
    "config.apiKey = loadKey();",
    "def check(password=default_password):",
    "apiKey: process.env.OPENAI_API_KEY,",
    "max_tokens = 4096",
    "export GITHUB_TOKEN=$GH_TOKEN",
    "grep -n 'token = getToken' src/*.ts; export PASSWORD=hunter22x",
    "const password = form.password.value;",
    "authorization = buildHeader(user)",
    "if (pwd === confirmPwd) save();",
  ];
  // Code that even the display level must leave alone (the old ASSIGNMENT regex swallowed "();" / "):").
  const displayKept = ["const token = getToken();", "config.apiKey = loadKey();", "def check(password=default_password):",
    "apiKey: process.env.OPENAI_API_KEY,", "max_tokens = 4096", "export GITHUB_TOKEN=$GH_TOKEN", "const password = form.password.value;",
    "authorization = buildHeader(user)", "if (pwd === confirmPwd) save();", "TOKEN_TTL=3600", "const author = getAuthor();"];
  test("display level no longer swallows code punctuation", () => {
    for (const t of displayKept) expect(maskAll(t)).toBe(t);
    expect(maskAll("export PASSWORD=hunter22x")).toBe("export PASSWORD=[REDACTED]");
  });
  test("execution level leaves code verbatim (no heuristics)", () => {
    for (const t of falsePositives) expect(maskExec(t)).toBe(t);
  });
  test("execution level masks exact known secrets only; vendor-shaped strings are left to the display level", () => {
    registerSecret("exact-exec-secret-55667788");
    const vendor = `sk-ant-api03-${"A".repeat(30)} ghp_${"b".repeat(36)} AKIA${"C".repeat(16)} xoxb-1234567890-abcdef`;
    expect(maskExec(`a exact-exec-secret-55667788 b ${vendor}`)).toBe(`a [REDACTED] b ${vendor}`);
    const shown = maskAll(vendor);
    for (const x of ["AAAAAAAAAA", "bbbbbbbbbb", "CCCCCCCCCC", "xoxb-1234567890"]) expect(shown).not.toContain(x);
  });
  test("display level additionally applies the heuristics", () => {
    expect(maskAll('const token = "hunter2hunter2";')).toContain("[REDACTED]");
    expect(maskAll("Authorization: Bearer abcdefghijklmnopqrstu")).not.toContain("abcdefghijklmnopqrstu");
  });
  test("tool-call arguments persisted/executed keep code verbatim; only a known secret in them is masked", () => {
    const content = falsePositives.join("\n");
    const m: any = maskMessage({ content: [{ type: "toolCall", name: "write", arguments: { path: "a.ts", content } }] } as any);
    expect(m.content[0].arguments.content).toBe(content);
    const k: any = maskMessage({ content: [{ type: "toolCall", arguments: { content: `key = "sk-ant-api03-${"Z".repeat(30)}" exact-exec-secret-55667788` } }] } as any);
    expect(k.content[0].arguments.content).toBe(`key = "sk-ant-api03-${"Z".repeat(30)}" [REDACTED]`);
    expect(k.content[0].piaynSecretRefused).toBe(true); // agent.ts beforeTool refuses this call
    expect(m.content[0].piaynSecretRefused).toBeUndefined();
  });
  test("signed thinking is kept verbatim (signature intact); an exact known secret drops the signature and is masked", () => {
    const signed: any = { type: "thinking", thinking: "maybe password = input() and token = abc123456789", thinkingSignature: "SIG123" };
    const a: any = maskMessage({ content: [signed] } as any);
    expect(a.content[0]).toEqual(signed);
    registerSecret("thinking-known-secret-99887766");
    const leaked: any = { type: "thinking", thinking: "the key is thinking-known-secret-99887766", thinkingSignature: "SIG456" };
    const b: any = maskMessage({ content: [leaked] } as any);
    expect(b.content[0].thinking).not.toContain("thinking-known-secret");
    expect(b.content[0].thinkingSignature).toBeUndefined();
  });
  test("after a signature is dropped, the next request in that tool loop runs with thinking off (no Anthropic 400)", () => {
    registerSecret("thinking-known-secret-99887766");
    const leaked: any = maskMessage({ role: "assistant", content: [{ type: "thinking", thinking: "the key is thinking-known-secret-99887766", thinkingSignature: "SIG" }, { type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }] } as any);
    const signed = { role: "assistant", content: [{ type: "thinking", thinking: "plan", thinkingSignature: "SIG" }, { type: "toolCall", id: "t0", name: "bash", arguments: {} }] };
    const user = { role: "user", content: "go" };
    const tr = (id: string) => ({ role: "toolResult", toolCallId: id, content: [{ type: "text", text: "ok" }] });
    const calls: any[] = [];
    const wrapped: any = maskingModels({ streamSimple: (...a: any[]) => { calls.push(a); return { async *[Symbol.asyncIterator]() {}, result: async () => ({ role: "assistant", content: [], stopReason: "stop" }) }; } });
    const anthropic = { id: "claude-x", api: "anthropic-messages", reasoning: true };
    const opts = { reasoning: "high", maxTokens: 1000 };
    wrapped.streamSimple(anthropic, { messages: [user, leaked, tr("t1")] }, opts);           // loop with the unsigned block
    wrapped.streamSimple(anthropic, { messages: [user, signed, tr("t0")] }, opts);           // normal signed loop
    wrapped.streamSimple(anthropic, { messages: [user, leaked, tr("t1"), { role: "assistant", content: [{ type: "text", text: "done" }] }, { role: "user", content: "next" }] }, opts); // new user turn
    wrapped.streamSimple({ ...anthropic, api: "openai-completions" }, { messages: [user, leaked, tr("t1")] }, opts); // other APIs untouched
    expect(calls.map((c) => c[2].reasoning)).toEqual([undefined, "high", "high", "high"]);
    expect(calls[0][2].maxTokens).toBe(1000);
    expect(needsThinkingOff({ messages: [user, leaked] })).toBe(true);
    // stream() (non-simple) gets thinkingEnabled: false instead
    const c2: any[] = [];
    const w2: any = maskingModels({ stream: (...a: any[]) => { c2.push(a); return { async *[Symbol.asyncIterator]() {}, result: async () => ({ role: "assistant", content: [] }) }; } });
    w2.stream(anthropic, { messages: [user, leaked, tr("t1")] }, { thinkingEnabled: true });
    expect(c2[0][2].thinkingEnabled).toBe(false);
  });
  test("a model stream that throws propagates as an error result (not swallowed)", async () => {
    const wrapped: any = maskingModels({ streamSimple: () => ({ async *[Symbol.asyncIterator]() { yield { type: "start", partial: { role: "assistant", content: [] } }; throw new Error("upstream broke sk-ant-api03-" + "Q".repeat(30)); }, result: async () => { throw new Error("x"); } }) });
    const s = wrapped.streamSimple();
    const events: any[] = [];
    for await (const e of s) events.push(e);
    const r = await s.result();
    expect(events.at(-1).type).toBe("error");
    expect(r.stopReason).toBe("error");
    expect(r.errorMessage).toContain("upstream broke");
    expect(r.errorMessage).toContain("QQQQQQQQ"); // vendor-shaped text is kept on the execution path (display masks it)
  });
});

describe("misc", () => {
  test("wildcard bind addresses are refused, also via PIAYN_ALLOW_HOST", async () => {
    const { isWildcardHost } = await import("../src/server.ts");
    for (const h of ["", "*", "0", "0x0", "00", "0.0.0.0", "0.0.0", "::", "[::]", "::0", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "*.example"]) expect([h, isWildcardHost(h)]).toEqual([h, true]);
    for (const h of ["127.0.0.1", "::1", "100.101.102.103", "10.0.0.5", "localhost"]) expect([h, isWildcardHost(h)]).toEqual([h, false]);
    const r = cli(["serve", "--home", join(tmp, "wild"), "--host", "10.1.2.3", "--port", "8799"], { PIAYN_ALLOW_HOST: "0.0.0.0" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("wildcard");
  });
  test("an invalid CLI command fails without creating the home directory", () => {
    const h = join(tmp, "never-created");
    const r = cli(["serv", "--home", h]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("unknown command");
    expect(existsSync(h)).toBe(false);
  });
  test("DNS: a lookup slower than the timeout fails as 'dns timeout'; the late answer is discarded", async () => {
    const { resolveChecked } = await import("../src/netproxy.ts");
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on("unhandledRejection", onUnhandled);
    const late = (ok: boolean) => () => new Promise<any>((res, rej) => setTimeout(() => (ok ? res([{ address: "93.184.215.14", family: 4 }]) : rej(new Error("late"))), 300));
    const t0 = Date.now();
    expect(await resolveChecked("slow.example", late(true), 100)).toEqual({ ok: false, reason: "dns timeout" });
    expect(await resolveChecked("slow2.example", late(false), 100)).toEqual({ ok: false, reason: "dns timeout" });
    expect(Date.now() - t0).toBeLessThan(290);
    await Bun.sleep(400);
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toBe(0);
    expect(await resolveChecked("fast.example", async () => [{ address: "93.184.215.14", family: 4 }] as any, 100)).toEqual({ ok: true, ip: "93.184.215.14", family: 4 });
    expect((await resolveChecked("int.example", async () => [{ address: "10.0.0.1", family: 4 }] as any, 100)).ok).toBe(false);
  });
  test("rotating log keeps at most 2 old files, each capped", () => {
    const f = join(tmp, "rot", "p.log");
    mkdirSync(join(tmp, "rot"), { recursive: true });
    const w = rotatingLog(f, { maxBytes: 200, keep: 2 });
    for (let i = 0; i < 100; i++) w(`line ${i} ${"x".repeat(20)}`);
    expect(existsSync(f) && existsSync(`${f}.1`) && existsSync(`${f}.2`)).toBe(true);
    expect(existsSync(`${f}.3`)).toBe(false);
    for (const x of [f, `${f}.1`, `${f}.2`]) expect(statSync(x).size).toBeLessThanOrEqual(200);
    expect(readFileSync(f, "utf8")).toContain("line 99");
  });
  test("one bwrap path for everything", () => {
    expect(readFileSync(sh, "utf8")).toContain(bwrapPath());
    expect(readFileSync(join(ROOT, "src", "sandbox.ts"), "utf8").match(/\/usr\/bin\/bwrap/g)).toBeNull();
  });
});

describe("masking", () => {
  test("PWD/OLDPWD are not treated as passwords; db_password is", () => {
    expect(maskAll("PWD=/home/x/ws OLDPWD=/tmp")).toBe("PWD=/home/x/ws OLDPWD=/tmp");
    expect(maskAll("db_password=hunter2xyz")).not.toContain("hunter2xyz");
  });
  test("streaming partials hold back the tail; a secret split across chunks never shows up", async () => {
    registerSecret("exact-stream-secret-0987654321");
    const { StreamMasker } = await import("../src/mask.ts");
    const text = `${"a ".repeat(80)}exact-stream-secret-0987654321 and more ${"z ".repeat(80)}`;
    for (const size of [1, 3, 7, 50]) {
      let out = "";
      const m = new StreamMasker((t) => { out += t; expect(t).not.toContain("exact-stream"); });
      for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
      m.flush();
      expect(out).not.toContain("exact-stream-secret");
      expect(out.length).toBeGreaterThan(300);
    }
  });
  test("maskingModels: every streamed partial and the final result are masked (what pi-durable persists)", async () => {
    registerSecret("model-echo-secret-1122334455");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const full = `start ${"x ".repeat(70)}model-echo-secret-1122334455 ${"y ".repeat(70)}`;
    const fake = {
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          let acc = "";
          for (const ch of full.match(/.{1,5}/gs)!) {
            acc += ch;
            s.push({ type: "text_delta", contentIndex: 0, delta: ch, partial: { role: "assistant", content: [{ type: "text", text: acc }] } } as any);
            await Bun.sleep(0);
          }
          const message: any = { role: "assistant", content: [{ type: "text", text: full }], stopReason: "stop" };
          s.push({ type: "done", reason: "stop", message } as any);
          s.end(message);
        })();
        return s;
      },
    };
    const wrapped: any = maskingModels(fake);
    const stream = wrapped.streamSimple();
    let partials = 0;
    for await (const e of stream) {
      const t = JSON.stringify(e);
      expect(t).not.toContain("model-echo-secret");
      partials++;
    }
    const result = await stream.result();
    expect(JSON.stringify(result)).not.toContain("model-echo-secret");
    expect(JSON.stringify(result)).toContain("[REDACTED]");
    expect(partials).toBeGreaterThan(10);
    expect(JSON.stringify(maskMessage({ content: [{ type: "toolCall", arguments: { command: "echo model-echo-secret-1122334455" } }] } as any))).not.toContain("model-echo");
  });
  test("models.json headers: literal secrets refused, $ENV references resolved and registered", () => {
    expect(() => resolveHeaders({ Authorization: "Bearer abcdefghijklmnop123" }, "provider")).toThrow(/looks secret/);
    expect(() => resolveHeaders({ "X-Api-Key": "whatever-value" }, "provider")).toThrow(/looks secret/);
    expect(() => resolveHeaders({ "X-Custom": "sk-ant-api03-abcdefghijklmnopqrstuvwxyz" }, "provider")).toThrow(/looks secret/);
    expect(resolveHeaders({ "X-Title": "piayn" }, "provider")).toEqual({ "X-Title": "piayn" });
    process.env.PIAYN_TEST_HEADER_SECRET = "header-secret-value-5566778899";
    expect(resolveHeaders({ Authorization: "$PIAYN_TEST_HEADER_SECRET" }, "provider")).toEqual({ Authorization: "header-secret-value-5566778899" });
    expect(maskAll("x header-secret-value-5566778899 y")).not.toContain("header-secret");
    expect(() => resolveHeaders({ Authorization: "$PIAYN_UNSET_VAR_XYZ" }, "provider")).toThrow(/not set/);
  });
  test("maskSecrets patterns + exact known secret", () => {
    registerSecret("my-exact-secret-value-123");
    const out = maskAll("a my-exact-secret-value-123 b OPENAI_API_KEY=abcdef123456 Authorization: Bearer abcdefghijklmnopq sk-ant-abcdefghijklmnopqrstu");
    expect(out).not.toContain("my-exact-secret-value-123");
    expect(out).not.toContain("abcdef123456");
    expect(out).not.toContain("abcdefghijklmnopq");
    expect(out).not.toContain("sk-ant-");
  });
});
