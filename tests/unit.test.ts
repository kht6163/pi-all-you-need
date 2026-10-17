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

// Environment independence: piayn settings exported in the caller's shell (PIAYN_STUB=1, PIAYN_HOME, PIAYN_THINKING,
// PIAYN_SANDBOX_NET, ...) must not change what these tests see. Every test sets the variables it depends on explicitly;
// only PIAYN_TEST_NET (selects the network tests) and PIAYN_BWRAP (where bwrap lives) are taken from the caller.
for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_TEST_NET" && k !== "PIAYN_BWRAP" && k !== "PIAYN_PEM_FIXTURES") delete process.env[k];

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
    const had = process.env.CLIPROXYAPI_API_KEY;
    if (!had) process.env.CLIPROXYAPI_API_KEY = "dummy-key-for-the-env-test"; // the caller's env need not have it
    const r = sandbox("env | cut -d= -f1 | sort | tr '\\n' ' '; echo; cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c CLIPROXY || true");
    if (!had) delete process.env.CLIPROXYAPI_API_KEY;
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
  test("binary readers lease their own helper: concurrent sessions interleave reads without mixing handles", async () => {
    writeFileSync(join(ws, "ra.txt"), "A".repeat(5000));
    writeFileSync(join(ws, "rb.txt"), "B".repeat(5000));
    const pool = new SandboxFs(helperJs, layout, () => {}, 5000);
    const e1: any = createConfinedEnv(ws, sh, { masks, fs: pool });
    const e2: any = createConfinedEnv(ws, sh, { masks, fs: pool });
    const session = async (env: any, file: string, ch: string) => {
      let bad = 0;
      for (let i = 0; i < 15; i++) {
        const r = await env.openBinaryReader(file, undefined, ctx);
        if (!r.ok) { bad++; continue; }
        const [a, b] = await Promise.all([r.value.read(0, 100, ctx), r.value.read(100, 100, ctx)]);
        for (const c of [a, b]) if (!c.ok || Buffer.from(c.value.bytes ?? c.value).toString() !== ch.repeat(100)) bad++;
        await r.value.close(ctx);
      }
      return bad;
    };
    const [b1, b2, b3] = await Promise.all([session(e1, "ra.txt", "A"), session(e2, "rb.txt", "B"), session(e1, "rb.txt", "B")]);
    expect([b1, b2, b3]).toEqual([0, 0, 0]);
    // reader methods are not reachable through the generic call path (no cross-session handle guessing)
    expect((await pool.call("r.read", [1, 0, 10])).error.message).toContain("use openReader()");
    console.log(`concurrent readers: 3 sessions x 15 open/read/close, errors=${b1 + b2 + b3}, helpers now=${pool.helpers}`);
    pool.stop();
  }, 30000);
  test("no descriptor or helper leaks over many reader open/close cycles, incl. error and timeout paths", async () => {
    writeFileSync(join(ws, "leak.txt"), "x".repeat(1000));
    Bun.spawnSync(["mkfifo", join(ws, "leak.fifo")]);
    const hostFds = () => require("node:fs").readdirSync("/proc/self/fd").length;
    const pool = new SandboxFs(helperJs, layout, () => {}, 5000, { max: 1, maxIdle: 1 });
    const base = (await pool.call("__fds", [])).value;
    const pid0 = pool.helperPids[0];
    const host0 = hostFds();
    for (let i = 0; i < 40; i++) {
      const ok = await pool.openReader(join(ws, "leak.txt"), null);
      expect(ok.ok).toBe(true);
      if (ok.ok) { expect((await ok.lease.call("r.read", [ok.lease.handle, 0, 10])).ok).toBe(true); await ok.lease.close(); }
      expect((await pool.openReader(join(ws, "missing.txt"), null)).ok).toBe(false);
      expect((await pool.openReader(join(ws, "leak.fifo"), null)).ok).toBe(false);
    }
    const after = (await pool.call("__fds", [])).value;
    console.log(`fd leak: helper fds ${base.fds} -> ${after.fds}, open readers ${after.readers}, same helper=${pool.helperPids[0] === pid0}, host fds ${host0} -> ${hostFds()}`);
    expect(pool.helperPids).toEqual([pid0]); // one helper served all 120 opens (max 1): its counts are meaningful
    expect(after.fds).toBe(base.fds);
    expect(after.readers).toBe(0);
    pool.stop();
    // timeout path: a call on a leased reader that hits the deadline kills that helper (its descriptors die with it)
    const quick = new SandboxFs(helperJs, layout, () => {}, 300, { max: 1, maxIdle: 1 });
    await quick.call("exists", [ws]);
    await Bun.sleep(200);
    const hostT0 = hostFds();
    for (let i = 0; i < 3; i++) {
      const o = await quick.openReader(join(ws, "leak.txt"), null);
      expect(o.ok).toBe(true);
      if (!o.ok) continue;
      const r = await o.lease.call("__sleep", [3000]);
      expect(r.error.code).toBe("timeout");
      expect(o.lease.closed).toBe(true);
      expect((await o.lease.call("r.info", [o.lease.handle])).ok).toBe(false);
      await o.lease.close(); // no-op
      expect(quick.slots).toBe(0);
    }
    const next = await quick.call("__fds", []); // a fresh helper takes the slot (max 1 is not blocked by the dead lease)
    expect(next.ok && next.value.readers).toBe(0);
    quick.stop();
    await Bun.sleep(300);
    console.log(`timeout path: 3 leased readers timed out, restarts=${quick.restarts}, host fds ${hostT0} -> ${hostFds()}`);
    expect(hostFds()).toBeLessThanOrEqual(hostT0 + 2); // killed helpers' pipes are closed
    // a reader that is never closed is reclaimed (helper killed, slot freed)
    const forgetful = new SandboxFs(helperJs, layout, () => {}, 5000, { max: 1, maxIdle: 1, readerMs: 300 });
    const f = await forgetful.openReader(join(ws, "leak.txt"), null);
    expect(f.ok).toBe(true);
    await Bun.sleep(500);
    expect(forgetful.slots).toBe(0);
    expect((await forgetful.call("exists", [ws])).ok).toBe(true);
    forgetful.stop();
    rmSync(join(ws, "leak.fifo"), { force: true });
  }, 60000);
  test("pool: the slot is reserved during backoff (never above max); stop() during the backoff starts nothing", async () => {
    const dying = join(tmp, "dying-helper2.js");
    writeFileSync(dying, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.exit(3));`);
    const d = new SandboxFs(dying, layout, () => {}, 5000, { max: 2, maxIdle: 1 });
    let peak = 0;
    const sampler = setInterval(() => { peak = Math.max(peak, d.slots); }, 2);
    const rs = await Promise.all(Array.from({ length: 6 }, () => d.call("exists", [ws])));
    clearInterval(sampler);
    expect(rs.every((r) => !r.ok)).toBe(true);
    expect(peak).toBeLessThanOrEqual(2);
    expect(d.restarts).toBe(6); // one failure per death, counted once
    // next start waits 3.2 s backoff: stop during the sleep, nothing is spawned afterwards
    const t0 = Date.now();
    const pending = d.call("exists", [ws]);
    await Bun.sleep(100);
    expect(d.slots).toBe(1); // reserved, not yet spawned
    d.stop();
    const r = await pending;
    console.log(`pool: peak slots ${peak} (max 2), restarts ${d.restarts}, call during backoff after stop: ${r.error?.message} in ${Date.now() - t0}ms`);
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain("stopped");
    expect(Date.now() - t0).toBeLessThan(1500); // stop() wakes the backoff wait
    expect(d.helpers).toBe(0);
    expect(d.slots).toBe(0);
  }, 30000);
  test("pool: a helper that never becomes ready times out; a helper that dies at start counts as one failure", async () => {
    const mute = join(tmp, "mute-helper.js");
    writeFileSync(mute, `setInterval(() => {}, 1000);`);
    const m = new SandboxFs(mute, layout, () => {}, 5000, { readyMs: 400 });
    const t0 = Date.now();
    const r = await m.call("exists", [ws]);
    const el = Date.now() - t0;
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain("not ready after 0.4s");
    expect(el).toBeLessThan(3000);
    expect(m.restarts).toBe(1);
    expect(m.backoffMs()).toBe(100);
    expect(m.helpers).toBe(0);
    m.stop();
    const crash = join(tmp, "crash-helper.js");
    writeFileSync(crash, `process.exit(1);`);
    const c = new SandboxFs(crash, layout, () => {}, 5000);
    const rc = await c.call("exists", [ws]);
    console.log(`ready timeout: failed in ${el}ms (${r.error.message}); crash at start: ${rc.error?.message}, restarts=${c.restarts}, backoff=${c.backoffMs()}ms`);
    expect(rc.ok).toBe(false);
    expect(c.restarts).toBe(1);
    expect(c.backoffMs()).toBe(100);
    c.stop();
  }, 30000);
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
  const raw = (payload: string | string[], waitMs = 3000, socket = sock) => new Promise<string>((resolve) => {
    const c = (require("node:net") as typeof import("node:net")).connect(socket);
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
    // CONNECT :80 is refused in allowlist mode even for a listed host (Host swapping inside the tunnel); :443 is not
    writeFileSync(listFile, "example.com\n");
    const c80 = await raw("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n", 3000, asock);
    expect(c80.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
    expect(alog.some((l) => l.includes("example.com:80") && l.includes("CONNECT :80 refused in allowlist mode"))).toBe(true);
    expect(alog.some((l) => l.includes("example.com:443") && l.includes("CONNECT :80 refused"))).toBe(false);
    aproxy.close();
  }, 60000);
  test("proxy mode: CONNECT :80 is not refused for the port (only the IP rules apply)", async () => {
    await raw("CONNECT localhost:80 HTTP/1.1\r\nHost: localhost:80\r\n\r\n");
    expect(proxyLog.some((l) => l.includes("CONNECT :80 refused"))).toBe(false);
    expect(proxyLog.some((l) => l.includes("deny localhost:80") && l.includes("denied address"))).toBe(true);
  }, 30000);
  netTest("CONNECT :80 to a public host: proxy mode 200, allowlist mode 403; node fetch http:// works in both", async () => {
    const ok = await raw("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n", 6000);
    expect(ok.split("\r\n")[0]).toMatch(/^HTTP\/1\.1 200/);
    const listFile = join(nrun, "allow80.txt");
    writeFileSync(listFile, "example.com\n");
    const list = createAllowlist(listFile);
    const asock = join(nrun, "allow80.sock");
    const alog: string[] = [];
    const aproxy: any = await startProxy(asock, (l) => alog.push(l), { allowHost: (h) => list.allows(h) });
    const bad = await raw("CONNECT example.com:80 HTTP/1.1\r\nHost: example.com:80\r\n\r\n", 3000, asock);
    expect(bad.split("\r\n")[0]).toBe("HTTP/1.1 403 Forbidden");
    const ash = writeSandboxShell(join(nrun, "allow80"), join(nrun, "pg"), { workspace: ws, masks, net: "allowlist", proxySocket: asock, runDir: join(nrun, "allow80") });
    const js = `node -e 'fetch("http://example.com/").then(r=>console.log("status",r.status)).catch(e=>console.log("fail"))' 2>&1`;
    const viaForward = await run(ash, js);
    const tunnelled = await code(ash, "-p http://example.com/"); // curl -p forces a CONNECT tunnel for http://
    console.log(`allowlist http: node fetch=${viaForward.trim()} curl CONNECT:80=${tunnelled}`);
    expect(viaForward).toContain("status 200");
    expect(tunnelled).toMatch(/^(403|000) /);
    aproxy.close();
  }, 90000);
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
    expect(okHttp).toContain("status 200"); // http:// goes through the plain forward path (proxyTunnel: false)
    const bad1 = await run(nsh, js("http://127.0.0.1:2375/version"));
    const bad2 = await run(nsh, js("https://localtest.me/"));
    const npmv = await run(nsh, "NPM_CONFIG_UPDATE_NOTIFIER=false npm view --no-update-notifier left-pad version 2>&1 | tail -1");
    console.log(`node fetch: registry=${ok.trim()} docker=${bad1.trim()} localtest=${bad2.trim()} npm view=${npmv.trim()}`);
    expect(ok).toContain("status 200");
    expect(ok).not.toContain("experimental");
    expect(bad1.trim()).toMatch(/^(fail|status 403)$/); // http:// goes through the forward path: the proxy answers 403
    expect(denials.some(([t]) => t.includes("127.0.0.1:2375"))).toBe(true); // the 403 came from the proxy, not Docker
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
    // a user steer inserted after the tool result does not end the tool loop: the guard stays on
    const steer = { role: "user", content: "also check the tests" };
    expect(needsThinkingOff({ messages: [user, leaked, tr("t1"), steer] })).toBe(true);
    expect(needsThinkingOff({ messages: [user, leaked, tr("t1"), steer, { role: "assistant", content: [{ type: "toolCall", id: "t2", name: "bash", arguments: {} }] }, tr("t2")] })).toBe(true);
    wrapped.streamSimple(anthropic, { messages: [user, leaked, tr("t1"), steer] }, opts);
    expect(calls.at(-1)[2].reasoning).toBeUndefined();
    // the loop ends with an assistant message without a tool call; a new turn starts clean
    expect(needsThinkingOff({ messages: [user, leaked, tr("t1"), steer, { role: "assistant", content: [{ type: "text", text: "done" }] }, { role: "user", content: "next" }] })).toBe(false);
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
    for (const h of ["", "*", "0", "0x0", "00", "0.0.0.0", "0.0.0", "::", "[::]", "::0", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "*.example",
      "::ffff:0:0", "0:0:0:0:0:ffff:0:0", "0000:0000:0000:0000:0000:ffff:0000:0000", "::0.0.0.0", "::ffff:0:0:0", "::%eth0", "[0::0]"]) expect([h, isWildcardHost(h)]).toEqual([h, true]);
    for (const h of ["127.0.0.1", "::1", "100.101.102.103", "10.0.0.5", "localhost", "::ffff:127.0.0.1", "fe80::1%lo", "::ffff:1:0"]) expect([h, isWildcardHost(h)]).toEqual([h, false]);
    const { canonicalHost } = await import("../src/server.ts");
    expect(canonicalHost("0:0:0:0:0:0:0:1")).toBe(canonicalHost("::1")); // expanded spellings compare equal
    const r6 = cli(["serve", "--home", join(tmp, "wild6"), "--host", "::ffff:0:0", "--port", "8799"]);
    expect(r6.code).not.toBe(0);
    expect(r6.out).toContain("binds all interfaces");
    const r = cli(["serve", "--home", join(tmp, "wild"), "--host", "10.1.2.3", "--port", "8799", "--auth", "token"], { PIAYN_ALLOW_HOST: "0.0.0.0" });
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
  test("the secret check walks every string in tool arguments (a secret with \" or \\ is caught)", async () => {
    const { containsKnownSecret, containsKnownSecretDeep } = await import("../src/mask.ts");
    const odd = 'quo"te\\back\\slash-secret-7788';
    expect(registerSecret(odd)).toBe(true);
    const args = { path: "a.txt", content: `x = "${odd}"`, edits: [{ oldText: "a", newText: [odd] }] };
    expect(containsKnownSecret(JSON.stringify(args))).toBe(false); // why stringify was wrong: the JSON text escapes " and \
    expect(containsKnownSecretDeep(args)).toBe(true);
    expect(containsKnownSecretDeep({ edits: [{ newText: odd }] })).toBe(true);
    const m: any = maskMessage({ content: [{ type: "toolCall", name: "write", arguments: args }] } as any);
    expect(m.content[0].piaynSecretRefused).toBe(true);
    expect(JSON.stringify(m)).not.toContain("slash-secret");
  });
  test("exact-value masking needs >= 16 characters; shorter values only produce a startup warning (no value)", async () => {
    const { takeShortSecretWarnings, MIN_SECRET_LENGTH } = await import("../src/mask.ts");
    expect(MIN_SECRET_LENGTH).toBe(16);
    takeShortSecretWarnings();
    expect(registerSecret("short-val-15chr", "header X-Short ($SHORT_VAR)")).toBe(false); // 15 characters
    expect(registerSecret("exactly-16-chars")).toBe(true);
    expect(maskExec("a short-val-15chr b exactly-16-chars c")).toBe("a short-val-15chr b [REDACTED] c");
    const w = takeShortSecretWarnings();
    expect(w).toEqual(["header X-Short ($SHORT_VAR)"]);
    expect(w.join(" ")).not.toContain("short-val-15chr");
    expect(takeShortSecretWarnings()).toEqual([]);
    // resolveHeaders labels the env reference, never the value
    process.env.PIAYN_TEST_SHORT_HDR = "tiny-value";
    resolveHeaders({ "X-Tiny": "$PIAYN_TEST_SHORT_HDR" }, "provider");
    expect(takeShortSecretWarnings()).toEqual(["provider header X-Tiny ($PIAYN_TEST_SHORT_HDR)"]);
    delete process.env.PIAYN_TEST_SHORT_HDR;
  });
  test("login token: found by sha256 sliding window, also glued to base64url text; only a real hash match masks", async () => {
    const { setTokenHashSource, containsKnownSecret, findLoginTokens } = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "tokhash");
    mkdirSync(dir, { recursive: true });
    createToken(dir);
    const auth = new Auth(dir, 0); // no rate limit: every case rotates the token
    setTokenHashSource(() => auth.currentTokenHash());
    // every case uses a NEW token, so only the hash comparison can find it (a found token is remembered afterwards)
    const fresh = async () => { await Bun.sleep(5); return createToken(dir); };
    try {
      let t = await fresh();
      expect(maskExec(`login ${t} done`)).toBe("login [REDACTED] done");
      t = await fresh();
      expect(maskExec(`abc${t}def`)).toBe("abc[REDACTED]def"); // glued on both sides (QA r5)
      t = await fresh();
      expect(maskExec(`abc${t}`)).toBe("abc[REDACTED]");
      t = await fresh();
      expect(maskExec(`${t}-tail_x`)).toBe("[REDACTED]-tail_x");
      t = await fresh();
      const longRun = `${"Zq9_".repeat(500)}${t}${"-x7Y".repeat(500)}`; // inside a 4043-char base64url run
      expect(maskExec(longRun)).toBe(`${"Zq9_".repeat(500)}[REDACTED]${"-x7Y".repeat(500)}`);
      t = await fresh();
      expect(maskExec(`${t}${t}`)).toBe("[REDACTED][REDACTED]");
      t = await fresh();
      expect(containsKnownSecret(`echo x${t}y`)).toBe(true);
      t = await fresh();
      expect(maskMessage({ content: [{ type: "toolCall", name: "bash", arguments: { command: `echo ${t}` } }] } as any).content[0].piaynSecretRefused).toBe(true);
      // look-alikes (same shape, same alphabet) are untouched on the execution path
      const look = ["A".repeat(43), "A".repeat(200), `x${"Q".repeat(43)}y`, "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXNpZ25hdHVyZS1zaWc"];
      for (const l of look) expect(maskExec(l)).toBe(l);
      // runs of any length are scanned (no run cap since 1.6; only the hash budget bounds a call)
      t = await fresh();
      expect(findLoginTokens(`${"a".repeat(9000)}${t}`)).toEqual([[9000, 9043]]);
    } finally {
      setTokenHashSource(undefined);
    }
  });
  test("login token: 0 false positives on a large random base64url corpus; throughput and 10 MiB worst cases", async () => {
    const { setTokenHashSource, findLoginTokens, scanLoginTokens, setMaskLog, TOKEN_SCAN_BUDGET, UNSCANNED } = await import("../src/mask.ts");
    const { randomBytes, createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(randomBytes(32).toString("base64url")).digest(); // token never appears
    setTokenHashSource(() => hash);
    setMaskLog(() => {});
    try {
      // corpus: 20 MiB of random base64url split into runs of random length 43..20000 (all scanned)
      const runs: string[] = [];
      let total = 0;
      while (total < 20 * 1024 * 1024) {
        const len = 43 + Math.floor(Math.random() * (20000 - 43));
        runs.push(randomBytes(Math.ceil(len * 0.75) + 3).toString("base64url").slice(0, len));
        total += len + 1;
      }
      const corpus = runs.join(" ");
      let windows = 0;
      for (const r of runs) windows += r.length - 42;
      let t0 = performance.now();
      let fp = 0;
      for (let i = 0; i < corpus.length; i += 4 * 1024 * 1024) fp += findLoginTokens(corpus.slice(i, i + 4 * 1024 * 1024)).length;
      const corpusMs = performance.now() - t0;
      // worst cases at 10 MiB: (a) one random run, (b) random 8 KB runs, (c) runs made only of prefilter-passing
      // characters (every window hashed). The budget bounds each call; past it the scan reports where it stopped.
      const ten = 10 * 1024 * 1024;
      const timed = (label: string, text: string) => { const t = performance.now(); const r = scanLoginTokens(text); const ms = performance.now() - t; return { label, ms: Math.round(ms), found: r.found.length, unscannedFrom: r.unscannedFrom }; };
      const bigRun = randomBytes(Math.ceil(ten * 0.75)).toString("base64url").slice(0, ten);
      const capRuns: string[] = []; let n = 0;
      while (n < ten) { const r = randomBytes(6147).toString("base64url").slice(0, 8192); capRuns.push(r); n += r.length + 1; }
      const adv: string[] = []; n = 0;
      const alpha = "AEQgw048"; // all can end a token: every window is hashed
      while (n < ten) { let r = ""; for (let i = 0; i < 8192; i++) r += alpha[(i * 7 + (n % 13)) & 3]; adv.push(r); n += r.length + 1; }
      const res = [timed("10MiB single run", bigRun), timed("10MiB random 8K runs", capRuns.join(" ")), timed("10MiB adversarial 8K runs", adv.join(" "))];
      t0 = performance.now();
      const masked = maskExec(adv.join(" "));
      const maskMs = Math.round(performance.now() - t0);
      console.log(`token scan: no run cap, budget=${TOKEN_SCAN_BUDGET}; random corpus ${(corpus.length / 1048576).toFixed(1)} MiB, ${windows} windows, false positives=${fp}, ${Math.round(corpusMs)} ms (${(corpus.length / 1048576 / (corpusMs / 1000)).toFixed(0)} MiB/s); ${JSON.stringify(res)}; maskExec(10MiB adversarial)=${maskMs} ms, ${masked.split(UNSCANNED).length - 1} runs [UNSCANNED]`);
      expect(fp).toBe(0);
      for (const r of res) { expect(r.found).toBe(0); expect(r.ms).toBeLessThan(1000); expect(r.unscannedFrom).toBeGreaterThan(0); } // all exceed the budget
      expect(maskMs).toBeLessThan(1500);
      expect(masked.startsWith(adv[0]!)).toBe(true); // scanned part kept as is; the rest is fail-closed
      expect(masked).toContain(UNSCANNED);
    } finally {
      setTokenHashSource(undefined);
      setMaskLog(undefined);
    }
  }, 120000);
  test("login token split across streaming chunks never shows up in a partial (hold-back keeps base64url runs whole)", async () => {
    const { setTokenHashSource, StreamMasker } = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "tokstream");
    mkdirSync(dir, { recursive: true });
    const auth = new Auth(dir, 0);
    setTokenHashSource(() => auth.currentTokenHash());
    try {
      for (const size of [1, 5, 17, 60]) {
        await Bun.sleep(5);
        const t = createToken(dir);
        const text = `${"w ".repeat(90)}abc${t}def and ${"z ".repeat(90)}`;
        let out = "";
        const m = new StreamMasker((x) => { out += x; expect(x).not.toContain(t.slice(0, 20)); });
        for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
        m.flush();
        expect(out).toContain("abc[REDACTED]def");
        // model partials: maskedStreamingPrefix of every growing prefix
        await Bun.sleep(5);
        const t2 = createToken(dir);
        const text2 = `${"v ".repeat(90)}q${t2}r ${"y ".repeat(90)}`;
        const { maskedStreamingPrefix } = await import("../src/mask.ts");
        for (let i = 1; i <= text2.length; i += size) expect(maskedStreamingPrefix(text2.slice(0, i))).not.toContain(t2.slice(0, 20));
        expect(maskExec(text2)).toContain("q[REDACTED]r");
      }
    } finally {
      setTokenHashSource(undefined);
    }
  }, 30000);
  test("streaming partials: thinking held back, tool arguments empty until the call is complete; final exact-masked", async () => {
    registerSecret("partial-stream-secret-246813579");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const secret = "partial-stream-secret-246813579";
    const think = `plan ${"p ".repeat(70)}${secret} more ${"q ".repeat(70)}`;
    const argsJson = JSON.stringify({ command: `echo ${secret}` });
    const fake = {
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          let t = "";
          for (const ch of think.match(/.{1,4}/gs)!) {
            t += ch;
            s.push({ type: "thinking_delta", contentIndex: 0, delta: ch, partial: { role: "assistant", content: [{ type: "thinking", thinking: t }] } } as any);
            await Bun.sleep(0);
          }
          const thinking = { type: "thinking", thinking: think, thinkingSignature: "SIG" };
          let j = "";
          for (const ch of argsJson.match(/.{1,3}/gs)!) {
            j += ch;
            let parsed: any = {};
            try { parsed = JSON.parse(j); } catch { const m = /"command":"([^"]*)/.exec(j); if (m) parsed = { command: m[1] }; }
            s.push({ type: "toolcall_delta", contentIndex: 1, delta: ch, partial: { role: "assistant", content: [thinking, { type: "toolCall", id: "c1", name: "bash", arguments: parsed }] } } as any);
            await Bun.sleep(0);
          }
          const call = { type: "toolCall", id: "c1", name: "bash", arguments: JSON.parse(argsJson) };
          s.push({ type: "toolcall_end", contentIndex: 1, toolCall: call, partial: { role: "assistant", content: [thinking, call] } } as any);
          const message: any = { role: "assistant", content: [thinking, call], stopReason: "toolUse" };
          s.push({ type: "done", reason: "toolUse", message } as any);
          s.end(message);
        })();
        return s;
      },
    };
    const stream = (maskingModels(fake) as any).streamSimple();
    let thinkingShown = 0, argsSeen = 0;
    const prefix = secret.slice(0, 12);
    for await (const e of stream) {
      const t = JSON.stringify(e);
      expect(t).not.toContain(prefix); // not even a prefix of the secret
      if (e.type === "thinking_delta" && e.partial.content[0].thinking.length) thinkingShown++;
      if (e.type === "toolcall_delta") expect(e.partial.content[1].arguments).toEqual({});
      if (e.type === "toolcall_end") { argsSeen++; expect(e.partial.content[1].arguments.command).toBe("echo [REDACTED]"); }
    }
    const r: any = await stream.result();
    expect(JSON.stringify(r)).not.toContain(prefix);
    expect(r.content[1].arguments.command).toBe("echo [REDACTED]");
    expect(r.content[1].piaynSecretRefused).toBe(true);
    expect(thinkingShown).toBeGreaterThan(5); // the safe prefix still streams
    expect(argsSeen).toBe(1);
  });
});

describe("thinking level (serve --thinking / PIAYN_THINKING)", () => {
  test("invalid values exit 2 with a clear message; flag > env", () => {
    const h = join(tmp, "think-home");
    const bad = cli(["serve", "--home", h, "--thinking", "max"]);
    expect(bad.code).toBe(2);
    expect(bad.out).toContain("--thinking must be one of off|low|medium|high (got max)");
    const badEnv = cli(["serve", "--home", h], { PIAYN_THINKING: "extreme" });
    expect(badEnv.code).toBe(2);
    expect(badEnv.out).toContain("(got extreme)");
    const flagWins = cli(["serve", "--home", h, "--thinking", "bogus"], { PIAYN_THINKING: "low" });
    expect(flagWins.code).toBe(2);
    expect(flagWins.out).toContain("(got bogus)");
    const flagWins2 = cli(["serve", "--home", h, "--thinking", "low"], { PIAYN_THINKING: "bogus" }); // valid flag: env ignored
    expect(flagWins2.code).not.toBe(2);
  });
  test("default off; flag and env reach the server (startup log shows the level)", async () => {
    const h = join(tmp, "think-run");
    expect(cli(["token", "--home", h]).code).toBe(0);
    const freePort = () => new Promise<number>((res) => { const s = require("node:net").createServer(); s.listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => res(p)); }); });
    const level = async (args: string[], env: Record<string, string>) => {
      const port = await freePort();
      const e: Record<string, string> = {};
      for (const [k, v] of Object.entries({ ...process.env, PIAYN_STUB: "1", ...env })) if (v !== undefined) e[k] = v as string;
      const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", h, "--host", "127.0.0.1", "--port", String(port), ...args], { env: e, stdout: "pipe", stderr: "pipe" });
      let out = "";
      const dec = new TextDecoder();
      const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
      const until = Date.now() + 20000;
      while (!out.includes("piayn listening") && Date.now() < until) {
        const { value, done } = await Promise.race([reader.read(), Bun.sleep(500).then(() => ({ value: undefined, done: false }))]) as any;
        if (done) break;
        if (value) out += dec.decode(value);
      }
      let me: any = {};
      try { me = await (await fetch(`http://127.0.0.1:${port}/api/me`)).json(); } catch {}
      p.kill("SIGTERM");
      await p.exited;
      return { log: /thinking (\w+)/.exec(out)?.[1], me };
    };
    const results = {
      default: (await level([], {})).log,
      flag: (await level(["--thinking", "high"], {})).log,
      env: (await level([], { PIAYN_THINKING: "medium" })).log,
      both: (await level(["--thinking", "low"], { PIAYN_THINKING: "high" })).log,
    };
    console.log(`thinking levels: ${JSON.stringify(results)}`);
    expect(results).toEqual({ default: "off", flag: "high", env: "medium", both: "low" });
  }, 90000);
});

describe("Stage 1.5", () => {
  const unsigned = { role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: "the key is [REDACTED]" }, { type: "toolCall", id: "u1", name: "bash", arguments: { command: "ls" } }] };
  const tr1 = { role: "toolResult", toolCallId: "u1", content: [{ type: "text", text: "ok" }] };
  const user = { role: "user", content: "go" };
  test("thinking guard: an assistant message that ended in error is not a boundary (pi-ai drops it)", () => {
    const err = { role: "assistant", stopReason: "error", errorMessage: "overloaded", content: [] };
    expect(needsThinkingOff({ messages: [user, unsigned, tr1, err, { role: "user", content: "retry" }] })).toBe(true);
  });
  test("thinking guard: an aborted assistant message is not a boundary either", () => {
    const aborted = { role: "assistant", stopReason: "aborted", content: [{ type: "text", text: "partial ans" }] };
    expect(needsThinkingOff({ messages: [user, unsigned, tr1, aborted, { role: "user", content: "continue" }] })).toBe(true);
    // and unsigned thinking inside a dropped message does not count on its own
    const abortedThinking = { role: "assistant", stopReason: "aborted", content: [{ type: "thinking", thinking: "half a thought" }] };
    expect(needsThinkingOff({ messages: [user, abortedThinking, { role: "user", content: "again" }] })).toBe(false);
  });
  test("partials: a completed tool call keeps its exact-masked arguments; an aborted message never carries {}", async () => {
    registerSecret("completed-call-secret-13572468");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const c0 = { type: "toolCall", id: "a", name: "bash", arguments: { command: "echo completed-call-secret-13572468" } };
    const c1full = { type: "toolCall", id: "b", name: "bash", arguments: { command: "ls -la /tmp" } };
    const c1part = { type: "toolCall", id: "b", name: "bash", arguments: { command: "ls -l" } };
    const fake = (abort: boolean) => ({
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          s.push({ type: "toolcall_delta", contentIndex: 0, delta: "x", partial: { role: "assistant", content: [{ ...c0, arguments: { command: "echo comp" } }] } } as any);
          s.push({ type: "toolcall_end", contentIndex: 0, toolCall: c0, partial: { role: "assistant", content: [c0] } } as any);
          s.push({ type: "toolcall_start", contentIndex: 1, partial: { role: "assistant", content: [c0, { ...c1part, arguments: {} }] } } as any);
          s.push({ type: "toolcall_delta", contentIndex: 1, delta: "y", partial: { role: "assistant", content: [c0, c1part] } } as any);
          if (abort) {
            const m: any = { role: "assistant", content: [c0, c1part], stopReason: "aborted" };
            s.push({ type: "error", reason: "aborted", error: m } as any);
            s.end(m);
            return;
          }
          s.push({ type: "toolcall_end", contentIndex: 1, toolCall: c1full, partial: { role: "assistant", content: [c0, c1full] } } as any);
          const m: any = { role: "assistant", content: [c0, c1full], stopReason: "toolUse" };
          s.push({ type: "done", reason: "toolUse", message: m } as any);
          s.end(m);
        })();
        return s;
      },
    });
    const seen: any[] = [];
    const st = (maskingModels(fake(false)) as any).streamSimple();
    for await (const e of st) { expect(JSON.stringify(e)).not.toContain("completed-call-secret"); seen.push(e); }
    const after0 = seen.filter((e) => e.partial && (e.type !== "toolcall_delta" || e.contentIndex === 1));
    for (const e of after0) expect(e.partial.content[0].arguments).toEqual({ command: "echo [REDACTED]" }); // never back to {}
    const d1 = seen.find((e) => e.type === "toolcall_delta" && e.contentIndex === 1);
    expect(d1.partial.content[1].arguments).toEqual({}); // the call still streaming: no partial args
    const ab = (maskingModels(fake(true)) as any).streamSimple();
    const evs: any[] = [];
    for await (const e of ab) evs.push(e);
    const r: any = await ab.result();
    const errEv = evs.find((e) => e.type === "error");
    for (const m of [errEv.error, r]) {
      expect(m.content[0].arguments).toEqual({ command: "echo [REDACTED]" });
      expect(m.content[1].arguments).toEqual({ command: "ls -l" }); // exact-masked, not {}
    }
  });
  test("thinking level on a model without reasoning: startup warning", async () => {
    const { thinkingWarning } = await import("../src/models.ts");
    const f = join(tmp, "think-models.json");
    writeFileSync(f, JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://x", api: "openai-completions", apiKey: "$X", models: [{ id: "r", reasoning: true }, { id: "plain" }] } } }));
    process.env.PIAYN_MODELS_JSON = f;
    try {
      expect(thinkingWarning("r", "high")).toBeUndefined();
      expect(thinkingWarning("plain", "off")).toBeUndefined();
      expect(thinkingWarning("plain", "medium")).toContain('model plain has no "reasoning": true');
      expect(thinkingWarning("ghost", "low")).toContain("not in models.json");
    } finally { delete process.env.PIAYN_MODELS_JSON; }
  });
  test("binary reader: reclaimed after idle time since LAST use (not since open), logged; closed reader says so", async () => {
    writeFileSync(join(ws, "idle.txt"), "y".repeat(100));
    const logs: string[] = [];
    const pool = new SandboxFs(helperJs, layout, (l) => logs.push(l), 5000, { max: 2, maxIdle: 1, readerMs: 400 });
    const o = await pool.openReader(join(ws, "idle.txt"), null);
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    for (let i = 0; i < 5; i++) { await Bun.sleep(200); expect((await o.lease.call("r.read", [o.lease.handle, 0, 5])).ok).toBe(true); } // 1 s after open, still alive
    await Bun.sleep(700);
    const r = await o.lease.call("r.read", [o.lease.handle, 0, 5]);
    expect(r.ok).toBe(false);
    expect(r.error.message).toBe("reader is closed (idle for 0.4s, reclaimed)");
    expect(logs.some((l) => l === `fs binary reader ${o.lease.handle} idle for 0.4s, reclaimed`)).toBe(true);
    expect(pool.restarts).toBe(0); // a reclaim is not a helper failure (no backoff)
    const o2 = await pool.openReader(join(ws, "idle.txt"), null);
    if (o2.ok) { await o2.lease.close(); expect((await o2.lease.call("r.info", [o2.lease.handle])).error.message).toBe("reader is closed"); }
    // the same through the env's reader object
    const env: any = createConfinedEnv(ws, sh, { masks, fs: pool });
    const b = await env.openBinaryReader("idle.txt", undefined, ctx);
    await b.value.close(ctx);
    const after = await b.value.read(0, 5, ctx);
    expect(after.ok).toBe(false);
    expect(after.error.message).toContain("reader is closed");
    pool.stop();
  }, 20000);
  test("login token: a token rotated while running is masked at once (the hash source re-checks auth.json)", async () => {
    const { setTokenHashSource } = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "tokrot");
    mkdirSync(dir, { recursive: true });
    const t1 = createToken(dir);
    const auth = new Auth(dir);
    setTokenHashSource(() => auth.currentTokenHash());
    try {
      expect(maskExec(`a ${t1}`)).toBe("a [REDACTED]");
      await Bun.sleep(20);
      const t2 = createToken(dir); // like `piayn token` from another process; nothing else touches auth
      await Bun.sleep(1100); // the masking path re-checks auth.json at most once per second (the server also fs.watches it)
      expect(maskExec(`b x${t2}y`)).toBe("b x[REDACTED]y");
      expect(maskExec(`c ${t1}`)).toBe("c [REDACTED]"); // an old token once seen stays masked (in memory only)
    } finally { setTokenHashSource(undefined); }
  });
  test("plain HTTP: headers named in Connection are dropped too (never Content-Length)", () => {
    const head = upstreamHead("POST", new URL("http://example.com/x"), "HTTP/1.1", ["Connection: close, X-Hop-Secret", "X-Hop-Secret: 1", "Connection: Content-Length", "Content-Length: 5", "X-Keep: yes"]);
    expect(head).not.toContain("X-Hop-Secret");
    expect(head).toContain("Content-Length: 5\r\n");
    expect(head).toContain("X-Keep: yes\r\n");
    expect(head.match(/^Connection:/gim)).toEqual(["Connection:"]);
  });
  test("invalid --sandbox-net / --thinking exit 2 without creating the home directory", () => {
    for (const [args, env] of [[["--sandbox-net", "wide"], {}], [["--thinking", "max"], {}], [[], { PIAYN_THINKING: "nope" }], [[], { PIAYN_SANDBOX_NET: "open" }]] as Array<[string[], Record<string, string>]>) {
      const h = join(tmp, `never-${args.join("") || Object.keys(env)[0]}`);
      const r = cli(["serve", "--home", h, ...args], env);
      expect([args, r.code]).toEqual([args, 2]);
      expect(existsSync(h)).toBe(false);
    }
  });
});

describe("Stage 1.6 (token scan fails closed)", () => {
  const setup = async (name: string) => {
    const M = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, name);
    mkdirSync(dir, { recursive: true });
    createToken(dir);
    const auth = new Auth(dir, 0);
    M.setTokenHashSource(() => auth.currentTokenHash());
    const fresh = async () => { await Bun.sleep(5); return createToken(dir); };
    return { M, dir, auth, fresh };
  };
  test("R1: a token inside base64url runs of 8193 and 20000 characters is found and masked", async () => {
    const { M, fresh } = await setup("t16-long");
    try {
      for (const len of [8193, 20000]) {
        for (const at of [0, 4000, len - 43]) {
          const t = await fresh();
          const pad = "Zq9_".repeat(len).slice(0, len - 43);
          const run = pad.slice(0, at) + t + pad.slice(at);
          expect(run.length).toBe(len);
          expect(M.findLoginTokens(`x ${run} y`)).toEqual([[2 + at, 2 + at + 43]]);
          const t2 = await fresh(); // a fresh one for the masking call (a found token is remembered as an exact value)
          const run2 = pad.slice(0, at) + t2 + pad.slice(at);
          expect(maskExec(run2)).toBe(`${pad.slice(0, at)}[REDACTED]${pad.slice(at)}`);
          const t3 = await fresh();
          expect(maskAll(pad.slice(0, at) + t3 + pad.slice(at))).not.toContain(t3.slice(0, 20));
        }
      }
    } finally { M.setTokenHashSource(undefined); }
  }, 30000);
  test("R2: a token after 1.5 MB of 'A' padding: budget exhausted -> display/exec mask [UNSCANNED], tool call refused, input rejected, logged with lengths only", async () => {
    const { M, fresh } = await setup("t16-budget");
    const { sendMessage, InputRejected } = await import("../src/agent.ts");
    const logs: string[] = [];
    M.setMaskLog((l) => logs.push(l));
    try {
      await Bun.sleep(1100); // exhaustion notices are throttled to one per second
      const pad = "A".repeat(1.5 * 1024 * 1024); // 'A' passes the prefilter: every window is hashed
      for (const sep of ["", " ", "\n"]) {
        const t = await fresh();
        const text = `${pad}${sep}${t}`;
        const r = M.scanLoginTokens(text);
        expect(r.found).toEqual([]);
        expect(r.unscannedFrom).toBe(M.TOKEN_SCAN_BUDGET); // the window where the budget ran out
        expect(M.scanExhausted(text)).toBe(true);
        const e = maskExec(text);
        expect(e).not.toContain(t.slice(0, 10));
        expect(e).toBe(sep ? `${M.UNSCANNED}${sep}${M.UNSCANNED}` : M.UNSCANNED);
        const d = maskAll(text);
        expect(d).not.toContain(t.slice(0, 10));
        expect(d.length).toBeLessThan(200); // the 1 MiB display cut lands at the start of the padding run
        expect(M.containsKnownSecret(text)).toBe(true); // fail closed: refuse
        const msg: any = maskMessage({ content: [{ type: "toolCall", id: "x", name: "bash", arguments: { command: `echo ${text}` } }] } as any);
        expect(msg.content[0].piaynSecretRefused).toBe(true);
        expect(JSON.stringify(msg)).not.toContain(t.slice(0, 10));
        let err: unknown;
        try { await sendMessage(undefined as any, text); } catch (x) { err = x; }
        expect(err).toBeInstanceOf(InputRejected);
        expect((err as Error).message).toContain(`${text.length} characters cannot be fully scanned`);
      }
      // a short tail after the padding but no token: still refused (no content-based exceptions)
      expect(M.containsKnownSecret(`${pad} hello`)).toBe(true);
      // below the budget nothing is exhausted, and the token is found
      const t = await fresh();
      expect(M.scanExhausted(`${"A".repeat(1_400_000)}${t}`)).toBe(false);
      expect(M.findLoginTokens(`${"A".repeat(1_400_000)}${t}`)).toEqual([[1_400_000, 1_400_043]]);
      expect(logs.length).toBeGreaterThan(0);
      for (const l of logs) {
        expect(l).toMatch(/^token scan budget \(1500000 hashes\) exhausted on a \d+-char text at offset \d+; the rest is treated as unscanned \(fail closed\)/);
        expect(l).not.toContain("AAAA");
      }
    } finally { M.setTokenHashSource(undefined); M.setMaskLog(undefined); }
  }, 60000);
  test("R2 minor: a text shorter than 43 characters never consults the hash source", async () => {
    const M = await import("../src/mask.ts");
    let calls = 0;
    M.setTokenHashSource(() => { calls++; return new Uint8Array(32); });
    try {
      for (const s of ["", "short", "x".repeat(42)]) { maskExec(s); M.containsKnownSecret(s); M.scanLoginTokens(s); }
      expect(calls).toBe(0);
      M.scanLoginTokens("x".repeat(43));
      expect(calls).toBe(1);
    } finally { M.setTokenHashSource(undefined); }
  });
  test("R3: a 64 KB stream without whitespace never emits a token prefix at the forced flush", async () => {
    const { M, fresh } = await setup("t16-stream");
    const { randomBytes } = await import("node:crypto");
    try {
      const F = 64 * 1024;
      for (const kind of ["random", "AAAA"]) {
        for (const off of [-43, -42, -21, -1, 0, 1, 20, 42, 43, 1000]) {
          for (const size of [97, 4096, 70000]) {
            const t = await fresh();
            const n1 = F + off;
            const n2 = 3 * F;
            const fill = (n: number) => kind === "AAAA" ? "A".repeat(n) : randomBytes(Math.ceil(n * 0.75) + 3).toString("base64url").slice(0, n);
            const a = fill(n1), b = fill(n2);
            const text = a + t + b;
            const chunks: string[] = [];
            const m = new M.StreamMasker((x) => chunks.push(x));
            for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
            const beforeFlush = chunks.length;
            m.flush();
            expect(beforeFlush).toBeGreaterThan(0); // forced flushes happened (no whitespace at all)
            for (const c of chunks) for (let k = 4; k <= 43; k += 13) expect(c.endsWith(t.slice(0, k))).toBe(false);
            expect(chunks.join("")).toBe(`${a}[REDACTED]${b}`);
          }
        }
      }
    } finally { M.setTokenHashSource(undefined); }
  }, 120000);
  test("R4: the read tool's 50KB cut: a trailing base64url run that may be a token prefix is masked", async () => {
    const { M, fresh } = await setup("t16-read");
    const { createReadTool } = await import("@earendil-works/pi-durable/tools");
    const { cutTail } = await import("../src/agent.ts");
    const env: any = createConfinedEnv(ws, sh, { masks, fs: sfs });
    const tool: any = createReadTool();
    const LIMIT = 50 * 1024;
    mkdirSync(join(ws, "cut"), { recursive: true });
    try {
      for (const [label, filler] of [["spaces", "x "], ["glued", "Q"]] as const) {
        for (const inToken of [1, 20, 42]) {
          const t = await fresh();
          const head = filler.repeat(LIMIT).slice(0, LIMIT - inToken);
          const f = join(ws, "cut", `${label}-${inToken}.txt`);
          writeFileSync(f, `${head}${t} tail\nsecond line\n`);
          const call = { name: "read", arguments: { path: f } };
          const raw: any = await tool.execute({ path: f }, { env }, ctx);
          expect(raw.details.truncation.firstLineExceedsLimit).toBe(true);
          expect(raw.output[0].text.endsWith(t.slice(0, inToken))).toBe(true); // control: the cut splits the token
          const seen: any = cutTail(call, maskExecDeep(raw)); // what afterTool stores and the model sees
          const text = seen.output[0].text as string;
          expect(text.endsWith("[CUT-REDACTED]")).toBe(true);
          const shown = text.slice(0, -"[CUT-REDACTED]".length);
          expect((head + t.slice(0, inToken)).startsWith(shown)).toBe(true); // a prefix of what was read...
          expect(shown.length).toBeLessThanOrEqual(LIMIT - inToken); // ...ending before the token starts
          expect(shown.length).toBeGreaterThan(LIMIT - 64); // only the tail of the run is masked
          if (inToken >= 8) expect(JSON.stringify(seen)).not.toContain(t.slice(0, 8));
        }
      }
      // not cut mid-line: unchanged byte for byte (whole lines never split a token)
      const f = join(ws, "cut", "lines.txt");
      const body = Array.from({ length: 3000 }, (_, i) => `line ${i} ${"Zq9_".repeat(11)}`).join("\n");
      writeFileSync(f, body);
      const raw: any = await tool.execute({ path: f }, { env }, ctx);
      expect(raw.details.truncation.truncated).toBe(true);
      expect(raw.details.truncation.firstLineExceedsLimit).toBe(false);
      expect(cutTail({ name: "read" }, raw)).toEqual(raw);
      // other tools are never touched
      expect(cutTail({ name: "bash" }, { output: [{ type: "text", text: "abcQQQQ" }], details: { truncation: { firstLineExceedsLimit: true } } }).output[0].text).toBe("abcQQQQ");
      expect(M.maskCutTail("x abc")).toBe("x [CUT-REDACTED]");
      expect(M.maskCutTail(`x ${"Q".repeat(50)}`)).toBe(`x ${"Q".repeat(8)}[CUT-REDACTED]`);
      expect(M.maskCutTail("ends with space ")).toBe("ends with space ");
    } finally { M.setTokenHashSource(undefined); }
  }, 30000);
  test("display masking of 10 MiB is bounded (1 MiB cut, linear patterns) and never cuts inside a base64url run", async () => {
    const { randomBytes } = await import("node:crypto");
    const { DISPLAY_MAX_CHARS, maskSecrets } = await import("../src/mask.ts");
    const ten = 10 * 1024 * 1024;
    const words = Array.from({ length: 2000 }, () => randomBytes(6).toString("base64url"));
    let prose = "";
    while (prose.length < ten) prose += words[(Math.random() * 2000) | 0] + (Math.random() < 0.1 ? "\n" : " ");
    const b64 = randomBytes(Math.ceil(ten * 0.75)).toString("base64url").slice(0, ten);
    const time = (f: () => unknown) => { const t = performance.now(); const r = f(); return [Math.round(performance.now() - t), r] as const; };
    const [p1, outP] = time(() => maskAll(prose));
    const [p2, outB] = time(() => maskAll(b64));
    const [p3] = time(() => maskSecrets(b64.slice(0, 1024 * 1024))); // was quadratic (assignment/URL name scans)
    console.log(`display: maskAll(10MiB prose)=${p1} ms, maskAll(10MiB single base64url run)=${p2} ms, maskSecrets(1MiB base64url)=${p3} ms`);
    for (const ms of [p1, p2, p3]) expect(ms).toBeLessThan(1000);
    expect((outP as string).length).toBeLessThan(DISPLAY_MAX_CHARS + 100);
    expect(outP as string).toMatch(/\n\[\.\.\. \d+ more characters not shown\]$/);
    expect(outB as string).toBe(`\n[... ${ten} more characters not shown]`); // the whole text is one run: nothing of it shown
  }, 60000);
  test("auth: unparsable auth.json keeps the previous hash; writes are atomic (unique temp, renamed, 600); mask check at most once per second", async () => {
    const { createToken, Auth } = await import("../src/auth.ts");
    const { readdirSync } = await import("node:fs");
    const dir = join(tmp, "t16-auth");
    mkdirSync(dir, { recursive: true });
    const t1 = createToken(dir);
    const auth = new Auth(dir, 0);
    const h1 = Buffer.from(auth.currentTokenHash()!).toString("hex");
    for (const bad of ["{not json", "", JSON.stringify({ tokenSha256: "zz" }), JSON.stringify({ other: 1 })]) {
      writeFileSync(join(dir, "auth.json"), bad);
      expect(Buffer.from(auth.currentTokenHash()!).toString("hex")).toBe(h1);
      expect(auth.checkToken(t1)).toBe(true);
    }
    await Bun.sleep(5);
    const t2 = createToken(dir);
    expect(Buffer.from(auth.currentTokenHash()!).toString("hex")).not.toBe(h1); // a valid file is picked up again
    expect(auth.checkToken(t2)).toBe(true);
    expect(auth.checkToken(t1)).toBe(false);
    for (let i = 0; i < 5; i++) createToken(dir);
    expect(readdirSync(dir).filter((f) => f.includes(".tmp"))).toEqual([]);
    expect(statSync(join(dir, "auth.json")).mode & 0o777).toBe(0o600);
    // rotation race (QA section 8 flake): the server sees the new auth.json while sessions.json still lists an old
    // session (or it re-saved one mid-rotation): a new token hash drops every session and rewrites sessions.json
    const srv = new Auth(dir, 0);
    const ck = srv.newSession();
    expect(srv.checkSession(ck)).toBe(true);
    const stale = readFileSync(join(dir, "sessions.json"), "utf8");
    await Bun.sleep(5);
    createToken(dir);
    writeFileSync(join(dir, "sessions.json"), stale);
    let closed = 0;
    srv.onChange(() => closed++);
    srv.reload();
    expect(closed).toBe(1);
    expect(srv.checkSession(ck)).toBe(false);
    expect(JSON.parse(readFileSync(join(dir, "sessions.json"), "utf8"))).toEqual({});
    expect(new Auth(dir, 0).checkSession(ck)).toBe(false); // nor after a restart
    // default rate limit: a rotation is seen by the masking path within ~1 s, not on every call
    const limited = new Auth(dir);
    const a = Buffer.from(limited.currentTokenHash()!).toString("hex");
    await Bun.sleep(5);
    createToken(dir);
    expect(Buffer.from(limited.currentTokenHash()!).toString("hex")).toBe(a);
    await Bun.sleep(1050);
    expect(Buffer.from(limited.currentTokenHash()!).toString("hex")).not.toBe(a);
  });
  test("partials: a tool call counts as complete only after its toolcall_end (a later block starting is not enough)", async () => {
    registerSecret("partial-end-secret-97531864");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const c0 = { type: "toolCall", id: "a", name: "bash", arguments: { command: "echo partial-end-secret-97531864" } };
    const txt = { type: "text", text: "hello" };
    const fake = {
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          s.push({ type: "toolcall_delta", contentIndex: 0, delta: "x", partial: { role: "assistant", content: [c0] } } as any);
          s.push({ type: "text_start", contentIndex: 1, partial: { role: "assistant", content: [c0, txt] } } as any); // no toolcall_end yet
          s.push({ type: "text_delta", contentIndex: 1, delta: "hello", partial: { role: "assistant", content: [c0, txt] } } as any);
          s.push({ type: "toolcall_end", contentIndex: 0, toolCall: c0, partial: { role: "assistant", content: [c0, txt] } } as any);
          s.push({ type: "text_delta", contentIndex: 1, delta: "!", partial: { role: "assistant", content: [c0, txt] } } as any);
          const m: any = { role: "assistant", content: [c0, txt], stopReason: "toolUse" };
          s.push({ type: "done", reason: "toolUse", message: m } as any);
          s.end(m);
        })();
        return s;
      },
    };
    const seen: any[] = [];
    for await (const e of (maskingModels(fake) as any).streamSimple()) { expect(JSON.stringify(e)).not.toContain("partial-end-secret"); seen.push(e); }
    const end = seen.findIndex((e) => e.type === "toolcall_end");
    const before = seen.slice(0, end).filter((e) => e.partial && e.contentIndex === 1); // a later block is streaming
    expect(before.length).toBeGreaterThan(0);
    for (const e of before) expect(e.partial.content[0].arguments).toEqual({});
    const after = seen.slice(end).filter((e) => e.partial);
    expect(after.length).toBeGreaterThanOrEqual(2);
    for (const e of after) expect(e.partial.content[0].arguments).toEqual({ command: "echo [REDACTED]" });
  });
});

describe("Stage 1.6 finish (linear display regexes, cut points, hints, auth warnings, incremental streaming)", () => {
  // Worst cases: every pattern prefix repeated (glued, spaced, line-separated), plus plain runs, at 1 MiB.
  const PREFIXES = ["sk-ant-", "sk-", "sk-proj-", "ghp_", "github_pat_", "xoxb-", "AKIA", "AIza", "glpat-", "eyJ", "eyJ-", "eyJa.", "eyJaaaaaaaaaaa.", "eyJaaaaaaaaaaa.bbbbbbbbbbbb.", "\\neyJ", "\\nsk-", "-----BEGIN PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----\n", "-----BEGIN ", "-----BEGIN AAAA", "-----END PRIVATE KEY-----", "Bearer ", "Basic\t", "Bearer", "a://b:", "http://", "x://", "?token=", "&key=", "token=", "a.token=", "--password=", "api-key:", "x-", "a.", "a", "-", "_", "9", "-1-1", "1-1", "---a", "-a=", "1.2_3-a.b_", "9a:x", 'a"=', "-----begin private key-----", "-----BEGIN PGP PRIVATE KEY BLOCK-----", "MIIBVAIBADAN\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nMIIB", "-----BEGIN PRIVATE KEY-----\\nMIIB", "+-----END PRIVATE KEY-----", "  -----END PRIVATE KEY-----", "MIIB\\n-----END PRIVATE KEY-----", "Proc-Type: 4,ENCRYPTED\n", "-----BEGIN PRIVATE KEY----- AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA", "     1\tMIIEvQIBADANBgkqhkiG9w0B", "> MIIEvQIBADANBgkqhkiG9w0B", "a b c", "=AbCd\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\n\n", "MIIEvQIBADANBgkqhkiG9w0B -----END PRIVATE KEY-----", "x\\nMIIEvQIBADANBgkqhkiG9w0B\\n-----END PRIVATE KEY-----", "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0B\n"];
  const worstInputs = (n: number): Array<[string, string]> => {
    const out: Array<[string, string]> = [];
    for (const p of PREFIXES) for (const [sep, label] of [["", "glued"], [" ", "spaced"], ["\n", "lines"]] as const) {
      const unit = p + sep;
      out.push([`${JSON.stringify(p)} ${label}`, unit.repeat(Math.ceil(n / unit.length)).slice(0, n)]);
    }
    out.push(["'A' run", "A".repeat(n)], ["'a ' words", "a ".repeat(n / 2)]);
    return out;
  };
  test("F1: EVERY display regex (and the PEM scan) stays under 1 s on every 1 MiB worst case; maskAll too", async () => {
    const { DISPLAY_REGEXES, maskPem } = await import("../src/mask.ts");
    const MiB = 1024 * 1024;
    const inputs = worstInputs(MiB);
    const worst: Record<string, [number, string]> = {};
    const note = (name: string, ms: number, label: string) => { if (!worst[name] || ms > worst[name][0]) worst[name] = [ms, label]; };
    const fns: Array<[string, (s: string) => unknown]> = [...Object.entries(DISPLAY_REGEXES).map(([k, re]) => [k, (s: string) => s.replace(re, "x")] as [string, (s: string) => unknown]), ["PEM (maskPem)", (s: string) => maskPem(s)], ["maskAll", (s: string) => maskAll(s)]];
    expect(Object.keys(DISPLAY_REGEXES).sort()).toEqual(["AIza", "AKIA", "ASSIGNMENT", "BEARER", "JWT", "URL_SECRET", "URL_USERINFO", "gh", "github_pat", "glpat", "sk", "sk-ant", "xox"].sort());
    for (const [label, text] of inputs) {
      for (const [name, fn] of fns) {
        const t = performance.now(); fn(text); const ms = performance.now() - t;
        note(name, ms, label);
        if (ms >= 1000) throw new Error(`${name} took ${Math.round(ms)} ms on ${label} (1 MiB)`);
      }
    }
    console.log(`display regex worst cases at 1 MiB (${inputs.length} inputs): ${Object.entries(worst).map(([k, [ms, l]]) => `${k} ${ms.toFixed(1)}ms (${l})`).join("; ")}`);
    for (const [, [ms]] of Object.entries(worst)) expect(ms).toBeLessThan(1000);
  }, 180000);
  test("F1: JWTs are still masked where they start a token (text start, after space, =, :, quote, \\n escape); PEM: paired blocks as the old lazy regex, no private-key header ever left", async () => {
    const { maskSecrets, maskPem } = await import("../src/mask.ts");
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";
    for (const ctx of [`${jwt}`, `a ${jwt} b`, `token=${jwt}`, `"jwt":"${jwt}"`, `Authorization: ${jwt}`, `line\\n${jwt}`, `(${jwt})`]) expect(maskSecrets(ctx).text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(maskSecrets(`x-${jwt}`).text).toContain("eyJhbGciOiJIUzI1NiJ9"); // inside a longer run: not a JWT start (documented)
    // paired blocks behave as before (the old lazy regex), on random pieces with every BEGIN closed
    const OLD = /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g;
    const pieces = ["-----BEGIN PRIVATE KEY-----", "-----END PRIVATE KEY-----", "-----BEGIN RSA PRIVATE KEY-----", "-----END RSA PRIVATE KEY-----", "MIIB", "\n", " ", "-----BEGIN ", "-----END ", "x"];
    let seed = 7;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const hdr = /-----(BEGIN|END) [A-Z ]*PRIVATE KEY-----/g;
    let compared = 0;
    for (let i = 0; i < 3000; i++) {
      let s = "";
      for (let k = 0, n = 1 + Math.floor(rnd() * 12); k < n; k++) s += pieces[Math.floor(rnd() * pieces.length)];
      const m = maskPem(s);
      // invariant: no private-key header (BEGIN or END) is ever left in the output; idempotent
      expect(m.match(hdr)).toBeNull();
      expect(maskPem(m)).toBe(m);
      // strings whose headers alternate BEGIN, END, BEGIN, END… (all paired): same as the old regex
      const seq = [...s.matchAll(hdr)].map((x) => x[1]);
      if (seq.length && seq.every((t, j) => t === (j % 2 ? "END" : "BEGIN")) && seq.length % 2 === 0) { compared++; expect(m).toBe(s.replace(OLD, "[REDACTED]")); }
    }
    expect(compared).toBeGreaterThan(50);
  });
  test("R-A: ASSIGNMENT matches only at the start of a name run (no cap); leading dashes/digits are kept", async () => {
    const { maskSecrets } = await import("../src/mask.ts");
    const cases: Array<[string, string]> = [
      ["--password=hunter2xyz", "--password=[REDACTED]"],
      ["run --db-password hunter2 --api-key=abcdef123456", "run --db-password hunter2 --api-key=[REDACTED]"],
      ["9x_token: abcdef12", "9x_token: [REDACTED]"],
      ["cfg.db.password = 'sekrit-value'", "cfg.db.password = '[REDACTED]'"],
      [`${"long_name_".repeat(30)}token=abc123xyz`, `${"long_name_".repeat(30)}token=[REDACTED]`], // 300-char name: no cap now
      ["max_tokens=4096", "max_tokens=4096"],
      ["author: someone-else", "author: someone-else"],
      ["const token = getToken();", "const token = getToken();"],
      ["x=1 token-count: 123456789", "x=1 token-count: 123456789"],
    ];
    for (const [i, o] of cases) expect(maskSecrets(i).text).toBe(o);
  });
  test("R-B: maskAll's 1 MiB cut and maskCutTail never leave a known secret's prefix (secrets with . / + too)", async () => {
    const { DISPLAY_MAX_CHARS, cutTail } = await import("../src/mask.ts");
    const sec = "pass.word/with+chars-24680";
    registerSecret(sec);
    for (const back of [1, 5, 12, sec.length - 1]) {
      const text = `${"x ".repeat(DISPLAY_MAX_CHARS)}`.slice(0, DISPLAY_MAX_CHARS - back) + sec + " tail ".repeat(10);
      const shown = maskAll(text);
      expect(shown).not.toContain(sec.slice(0, back)); // the cut moved back to before the secret
      expect(shown).toMatch(/\n\[\.\.\. \d+ more characters not shown\]$/);
      expect(shown.length).toBeLessThan(DISPLAY_MAX_CHARS + 60);
    }
    for (const k of [1, 4, 5, 10, sec.length - 1]) {
      const c = cutTail(`abc ${sec.slice(0, k)}`);
      expect(c.text).toBe("abc [CUT-REDACTED]");
      expect(c.removed).toBe(sec.slice(0, k));
    }
    expect(cutTail("abc pass.zzz/").text).toBe("abc pass.zzz/"); // not a prefix of a known secret, no base64url run
    expect(cutTail(maskExec(`x ${sec}`)).text).toBe("x [REDACTED]"); // a whole secret: exec-masked first (as agent.ts does)
  });
  test("S1: the read hint's `tail -c +N` starts at the masked bytes, so continuing shows them", async () => {
    const M = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const { createReadTool } = await import("@earendil-works/pi-durable/tools");
    const { cutTail } = await import("../src/agent.ts");
    const dir = join(tmp, "t16f-hint");
    mkdirSync(dir, { recursive: true });
    const auth = new Auth(dir, 0);
    createToken(dir);
    M.setTokenHashSource(() => auth.currentTokenHash());
    const env: any = createConfinedEnv(ws, sh, { masks, fs: sfs });
    const tool: any = createReadTool();
    const LIMIT = 50 * 1024;
    mkdirSync(join(ws, "cut"), { recursive: true });
    try {
      for (const [filler, inToken] of [["x ", 20], ["Q", 20], ["é ", 7]] as const) {
        await Bun.sleep(5);
        const t = createToken(dir);
        const headBytes = LIMIT - inToken;
        let head = "";
        while (Buffer.byteLength(head) < headBytes) head += filler;
        while (Buffer.byteLength(head) > headBytes) head = head.slice(0, -1);
        const pad = headBytes - Buffer.byteLength(head); // é is 2 bytes: fill to the exact byte offset
        head += "x".repeat(pad);
        const line = `${head}${t} rest of line`;
        const f = join(ws, "cut", `hint-${inToken}-${filler.length}.txt`);
        writeFileSync(f, `${line}\nnext\n`);
        const raw: any = await tool.execute({ path: f }, { env }, ctx);
        const seen: any = cutTail({ name: "read" }, raw);
        const shown: string = seen.output[0].text.slice(0, -"[CUT-REDACTED]".length);
        const msg = seen.diagnostics.find((d: any) => /tail -c \+\d+/.test(d.message)).message as string;
        const n = Number(/tail -c \+(\d+)/.exec(msg)![1]);
        expect(n).toBe(Buffer.byteLength(shown) + 1);
        expect(msg).toContain("bytes shown were masked as [CUT-REDACTED]");
        // what `sed -n 1p | tail -c +N` prints, glued after what was shown, is the whole line again
        const rest = Buffer.from(line).subarray(n - 1).toString();
        expect(shown + rest).toBe(line);
        expect(Buffer.byteLength(shown)).toBeLessThanOrEqual(headBytes); // what is shown ends before the token
        expect(rest).toContain(t.slice(0, inToken));
      }
    } finally { M.setTokenHashSource(undefined); }
  }, 30000);
  test("S3: corrupt auth.json: warned once per version (no content), previous token kept; serve refuses with its own message", async () => {
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "t16f-corrupt");
    mkdirSync(dir, { recursive: true });
    const t = createToken(dir);
    const warns: string[] = [];
    const auth = new Auth(dir, 0);
    auth.onWarn = (m) => warns.push(m);
    writeFileSync(join(dir, "auth.json"), "{ CONTENT-MARKER-xyz");
    for (let i = 0; i < 5; i++) expect(auth.checkToken(t)).toBe(true);
    expect(auth.corrupt).toBe(true);
    expect(warns.length).toBe(1);
    expect(warns[0]).toContain("keeping the previous login token");
    expect(warns[0]).not.toContain("CONTENT-MARKER");
    await Bun.sleep(5);
    writeFileSync(join(dir, "auth.json"), JSON.stringify({ tokenSha256: "nothex" }));
    auth.reload(); auth.reload();
    expect(warns.length).toBe(2);
    const fresh = new Auth(dir, 0);
    expect(fresh.corrupt).toBe(true);
    expect(fresh.configured).toBe(false);
    await Bun.sleep(5);
    createToken(dir);
    auth.reload();
    expect(auth.corrupt).toBe(false);
    // serve: a corrupt auth.json is not "no login token yet"
    const h = join(tmp, "t16f-serve");
    expect(cli(["token", "--home", h]).code).toBe(0);
    writeFileSync(join(h, "data", "auth.json"), "not json");
    const r = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", "8799", "--auth", "token"], { PIAYN_STUB: "1" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("auth.json exists but cannot be used");
    expect(r.out).not.toContain("no login token yet");
    rmSync(join(h, "data", "auth.json"));
    const r2 = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", "8799", "--auth", "token"], { PIAYN_STUB: "1" });
    expect(r2.out).toContain("no login token yet");
  }, 30000);
  test("S4: StreamingPrefix (incremental) equals maskedStreamingPrefix at every step, and is linear", async () => {
    const { StreamingPrefix, maskedStreamingPrefix } = await import("../src/mask.ts");
    registerSecret("incremental-secret-13579-abc");
    const text = `${"w ".repeat(100)}one incremental-secret-13579-abc two\n-----BEGIN PRIVATE KEY-----\nMIIB secret body\n-----END PRIVATE KEY-----\n${"z y ".repeat(200)}incremental-secret-13579-abc end ${"q ".repeat(100)}`;
    for (const step of [1, 3, 17, 200]) {
      const sp = new StreamingPrefix();
      for (let i = 1; i <= text.length; i += step) expect(sp.get(text.slice(0, i))).toBe(maskedStreamingPrefix(text.slice(0, i)));
      expect(sp.get(text)).toBe(maskedStreamingPrefix(text));
    }
    const sp = new StreamingPrefix();
    expect(sp.get("abc ".repeat(100))).toBe(maskedStreamingPrefix("abc ".repeat(100)));
    expect(sp.get("different text ".repeat(30))).toBe(maskedStreamingPrefix("different text ".repeat(30))); // not an extension: restart
    // 1 MiB streamed in 4 KB steps: incremental vs recomputing every prefix
    const big = "lorem ipsum dolor sit amet ".repeat(40000);
    const time = (f: () => void) => { const t = performance.now(); f(); return Math.round(performance.now() - t); };
    const inc = time(() => { const s = new StreamingPrefix(); for (let i = 4096; i <= big.length; i += 4096) s.get(big.slice(0, i)); });
    const full = time(() => { for (let i = 4096; i <= big.length; i += 4096) maskedStreamingPrefix(big.slice(0, i)); });
    console.log(`streaming prefix, 1 MiB in 4 KB steps: incremental ${inc} ms, full recompute ${full} ms`);
    expect(inc * 3).toBeLessThan(full); // measured: ~3 ms vs ~200 ms
    expect(inc).toBeLessThan(1000);
  }, 60000);
});

describe("Stage 1.6 review 3 (whitespace secrets in streams, PEM edges)", () => {
  test("R-1: maskPem: unclosed BEGIN masks to the end, unpaired END masks its body lines, PGP and any case; certificates/public/PuTTY untouched", async () => {
    const { maskPem } = await import("../src/mask.ts");
    const L64 = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
    const cases: Array<[string, string]> = [
      ["a\n-----BEGIN PRIVATE KEY-----\nMIIB\n-----END PRIVATE KEY-----\nb", "a\n[REDACTED]\nb"],
      [`a\n-----BEGIN RSA PRIVATE KEY-----\n${L64}\n${L64}\npartial`, "a\n[REDACTED]"],
      [`intro text\n${L64}\n${L64}\nAAAAB3NzaC1yc2E=\n-----END PRIVATE KEY-----\nafter`, "intro text\n[REDACTED]\nafter"],
      [`intro words here\r\n${L64}\r\nQUJD\r\n-----END EC PRIVATE KEY-----\r\nafter`, "intro words here\r\n[REDACTED]\r\nafter"],
      ["Hello\nAbcdefghijklmnop\nAbcdefghijklmnop\nAbc\n-----END PRIVATE KEY-----", "[REDACTED]"], // fail closed: a word starting the text may be a body cut at its start
      ["Hello there you\nAbcdefghijklmnop\nAbcdefghijklmnop\nAbc\n-----END PRIVATE KEY-----", "Hello there you\n[REDACTED]"],
      ["x: -----END PRIVATE KEY-----", "x: [REDACTED]"], // END mid-line: only the header
      ["x\n-----BEGIN PGP PRIVATE KEY BLOCK-----\n\nlQOYBF\n-----END PGP PRIVATE KEY BLOCK-----\ny", "x\n[REDACTED]\ny"],
      ["x -----begin private key----- abc -----end private key----- y", "x [REDACTED] y"],
      ["-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END OPENSSH PRIVATE KEY-----", "[REDACTED]"],
    ];
    for (const [i, o] of cases) expect(maskPem(i)).toBe(o);
    for (const keep of [
      `-----BEGIN CERTIFICATE-----\n${L64}\n-----END CERTIFICATE-----`,
      `-----BEGIN PUBLIC KEY-----\n${L64}\n-----END PUBLIC KEY-----`,
      "-----BEGIN PGP PUBLIC KEY BLOCK-----\nmQENBF\n-----END PGP PUBLIC KEY BLOCK-----",
      `PuTTY-User-Key-File-3: ssh-ed25519\nEncryption: none\nPublic-Lines: 2\n${L64}\nPrivate-Lines: 1\n${L64}\nPrivate-MAC: 0123abcd`,
    ]) {
      expect(maskPem(keep)).toBe(keep);
      expect(maskAll(keep)).toContain(keep.slice(0, 27));
    }
  });
  // Secrets that contain whitespace: a "$VAR" header value like `Bearer …`, a passphrase with spaces/tabs/newline.
  const WS_SECRETS = ["Bearer ws-secret-token-0123456789abcdef", "correct horse battery staple 9f8e7d", "tab\tseparated\tsecret-value-42", "two line\nsecret value-77x"];
  const buildText = (rnd: () => number) => {
    let t = "";
    for (let i = 0; i < 40; i++) {
      const r = rnd();
      if (r < 0.2) t += WS_SECRETS[Math.floor(rnd() * WS_SECRETS.length)];
      else if (r < 0.3) t += WS_SECRETS[Math.floor(rnd() * WS_SECRETS.length)].slice(0, 5 + Math.floor(rnd() * 10)); // a mere prefix (not a secret)
      else t += ["word ", "  ", "\n", "x", "Bearer ", "correct horse ", "tab\t", "two line\n"][Math.floor(rnd() * 8)].repeat(1 + Math.floor(rnd() * 20));
    }
    return t;
  };
  const N = 8; // no emitted piece may contain this many leading characters of a secret... beyond what the full text shows
  test("F-1: whitespace-containing known secrets never leak from StreamingPrefix / maskedStreamingPrefix / StreamMasker (fuzz, many chunk sizes)", async () => {
    const { StreamingPrefix, maskedStreamingPrefix, StreamMasker } = await import("../src/mask.ts");
    for (const sec of WS_SECRETS) expect(registerSecret(sec)).toBe(true);
    let seed = 99;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    let checked = 0;
    for (let round = 0; round < 60; round++) {
      const text = buildText(rnd);
      const full = maskExec(text);
      for (const sec of WS_SECRETS) expect(full).not.toContain(sec);
      // what a correct prefix may show: only what the fully masked text shows (prefix-only fragments are not secrets)
      const allowedPrefix = (shown: string) => full.startsWith(shown);
      for (const size of [1, 2, 3, 5, 7, 11, 16, 31, 64, 127, 300]) {
        const sp = new StreamingPrefix();
        let last = "";
        for (let i = size; i < text.length + size; i += size) {
          const part = text.slice(0, Math.min(i, text.length));
          const a = sp.get(part);
          const b = maskedStreamingPrefix(part);
          expect(a).toBe(b);
          for (const sec of WS_SECRETS) expect(a).not.toContain(sec);
          if (!allowedPrefix(a)) throw new Error(`partial is not a prefix of the masked text (round ${round}, size ${size})`);
          expect(a.startsWith(last)).toBe(true); // never revised: what was shown stays shown
          last = a;
          checked++;
        }
        // live bash output
        const chunks: string[] = [];
        const m = new StreamMasker((x) => chunks.push(x));
        for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
        m.flush();
        for (const c of chunks) {
          for (const sec of WS_SECRETS) {
            expect(c).not.toContain(sec);
            for (let k = N; k < sec.length; k++) if (c.endsWith(sec.slice(0, k)) && !full.includes(c)) throw new Error(`chunk ends with a ${k}-char secret prefix`);
          }
        }
        expect(chunks.join("")).toBe(full);
      }
    }
    expect(checked).toBeGreaterThan(5000);
  }, 120000);
  test("F-1: a Bearer header value split right at the space never shows up in a model stream (maskingModels)", async () => {
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const sec = "Bearer hdr-value-55443322110099887766";
    registerSecret(sec);
    const text = `${"pad ".repeat(60)}auth is ${sec} ok ${"tail ".repeat(60)}`;
    const fake = { streamSimple: () => { const s = createAssistantMessageEventStream(); (async () => {
      let t = "";
      for (const ch of text.match(/.{1,3}/gs)!) { t += ch; s.push({ type: "text_delta", contentIndex: 0, delta: ch, partial: { role: "assistant", content: [{ type: "text", text: t }] } } as any); await Bun.sleep(0); }
      const m: any = { role: "assistant", content: [{ type: "text", text }], stopReason: "stop" };
      s.push({ type: "done", reason: "stop", message: m } as any); s.end(m);
    })(); return s; } };
    let n = 0;
    for await (const e of (maskingModels(fake) as any).streamSimple()) {
      const j = JSON.stringify(e);
      expect(j).not.toContain("hdr-value-5544");
      n++;
    }
    expect(n).toBeGreaterThan(100);
  });
  test("stall: a forced flush hashes the streamed text once (only a window around the cut for the straddle check)", async () => {
    const M = await import("../src/mask.ts");
    const { randomBytes } = await import("node:crypto");
    const h = randomBytes(32); // never matches: every candidate window is hashed
    M.setTokenHashSource(() => new Uint8Array(h));
    const orig = Bun.SHA256.hash;
    let n = 0;
    (Bun.SHA256 as any).hash = (...a: any[]) => { n++; return (orig as any).apply(Bun.SHA256, a); };
    try {
      const text = randomBytes(300_000).toString("base64url"); // 400 000 characters, no whitespace
      n = 0;
      M.maskExec(text);
      const once = n;
      for (const size of [4096, 180_224, text.length]) {
        n = 0;
        const out: string[] = [];
        const m = new M.StreamMasker((x) => out.push(x));
        for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
        m.flush();
        expect(out.join("")).toBe(text);
        expect(n).toBeLessThan(once * 1.05 + 100); // before: about twice `once` (whole pending scanned, then masked)
      }
    } finally { (Bun.SHA256 as any).hash = orig; M.setTokenHashSource(undefined); }
  }, 60000);
});

describe("Stage 1.7 (unclosed PEM blocks end with their body; incremental open-block hold)", () => {
  const L64 = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
  const L64b = "JcKvvG2IWnpY8BPtNTTmLTAdc0KEtJhWmzRhNjH5Rd8xwuh9WIUBhDdZuMcS7Nd4";
  test("R-N1: display-masking this repo's README keeps its prose (only private-key headers are masked)", async () => {
    const { maskAll, maskPem } = await import("../src/mask.ts");
    const readme = readFileSync(join(import.meta.dir, "..", "README.md"), "utf8");
    expect(readme).toMatch(/-----BEGIN PRIVATE KEY-----/); // the README does mention a header in prose
    const headers = /-----(?:BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/gi;
    expect(maskPem(readme)).toBe(readme.replace(headers, "[REDACTED]"));
    const shown = maskAll(readme);
    expect(shown.length).toBeGreaterThan(readme.length * 0.97);
    for (const line of readme.split("\n")) if (!/-----|=|:\/\/|Bearer|token|key|sk-|eyJ|AKIA|gh[pousr]_/i.test(line) && line.length > 20) expect(shown).toContain(line);
    // an answer explaining PEM keeps its explanation
    const answer = "A PEM key starts with `-----BEGIN PRIVATE KEY-----` and ends with an END line.\nBetween them is base64.\n\nKeep it out of git.";
    expect(maskAll(answer)).toBe("A PEM key starts with `[REDACTED]` and ends with an END line.\nBetween them is base64.\n\nKeep it out of git.");
    const header = "Here is the layout:\n-----BEGIN RSA PRIVATE KEY-----\nthe body goes here, base64 lines\nThat is all.";
    expect(maskPem(header)).toBe("Here is the layout:\n[REDACTED]\nthe body goes here, base64 lines\nThat is all.");
  });
  test("R-N1: an unclosed BEGIN masks header, armor lines, one blank line and the base64 body; to the end only when the body runs to the end", async () => {
    const { maskPem } = await import("../src/mask.ts");
    const cases: Array<[string, string]> = [
      // body then prose: only the block
      [`a\n-----BEGIN PRIVATE KEY-----\n${L64}\n${L64b}\nQUJD\nprose after this\n`, "a\n[REDACTED]\nprose after this\n"],
      [`a\n-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,0123456789ABCDEF\n\n${L64}\n${L64b}\nend of notes`, "a\n[REDACTED]\nend of notes"],
      [`x\r\n-----BEGIN EC PRIVATE KEY-----\r\n${L64}\r\nQUJD\r\nmore text here\r\n`, "x\r\n[REDACTED]\r\nmore text here\r\n"],
      [`x\n-----BEGIN PGP PRIVATE KEY BLOCK-----\nVersion: GnuPG v2\n\nlQOYBF${L64.slice(6)}\n=AbCd\ntext after it`, "x\n[REDACTED]\ntext after it"],
      // truncated keys: everything after the header
      [`a\n-----BEGIN PRIVATE KEY-----\n${L64}\n${L64b}\nMIIBpart`, "a\n[REDACTED]"],
      [`a\n-----BEGIN PRIVATE KEY-----\n${L64}\n${L64b}\n`, "a\n[REDACTED]"],
      [`a\n-----BEGIN PRIVATE KEY-----\n${L64}`, "a\n[REDACTED]"],
      ["a\n-----BEGIN PRIVATE KEY-----\n", "a\n[REDACTED]"],
      ["a -----BEGIN PRIVATE KEY-----", "a [REDACTED]"],
      [`a\n-----BEGIN RSA PRIVATE KEY-----\nProc-Type: 4,ENCRYPTED\nDEK-Info: AES-128-CBC,01`, "a\n[REDACTED]"],
      // indented, diff "+", JSON-escaped, flattened with spaces
      [`key: |\n  -----BEGIN PRIVATE KEY-----\n  ${L64}\n  ${L64b}\n  QUJD\nnext: 1\nother: 2\nthird: 3`, "key: |\n  [REDACTED]\nnext: 1\nother: 2\nthird: 3"],
      [`@@ -0,0 +3 @@\n+-----BEGIN PRIVATE KEY-----\n+${L64}\n+QUJD\n context line here`, "@@ -0,0 +3 @@\n+[REDACTED]\n context line here"],
      [`{"k":"-----BEGIN PRIVATE KEY-----\\n${L64}\\n${L64b}\\nQUJD\\n","n":1}`, `{"k":"[REDACTED]\\n","n":1}`],
      [`{"k":"-----BEGIN PRIVATE KEY-----\\n${L64}\\n${L64b.slice(0, 20)}`, `{"k":"[REDACTED]`],
      [`K=-----BEGIN PRIVATE KEY----- ${L64} ${L64b} QUJD rest of line`, "K=[REDACTED] rest of line"],
      [`K=-----BEGIN PRIVATE KEY----- ${L64} ${L64b.slice(0, 9)}`, "K=[REDACTED]"],
    ];
    for (const [i, o] of cases) { expect(maskPem(i)).toBe(o); expect(maskPem(maskPem(i))).toBe(maskPem(i)); }
  });
  test("minor 3: an END with no BEGIN masks the body above it when indented, diff '+'-prefixed or JSON-escaped", async () => {
    const { maskPem } = await import("../src/mask.ts");
    const cases: Array<[string, string]> = [
      [`key: |\n  ${L64}\n  ${L64b}\n  QUJD\n  -----END PRIVATE KEY-----\nnext: 1`, "key: |\n  [REDACTED]\nnext: 1"],
      [`intro line\n\t${L64}\n\tQUJD\n\t-----END PRIVATE KEY-----`, "intro line\n\t[REDACTED]"],
      [` context line here\n+${L64}\n+${L64b}\n+QUJD\n+-----END PRIVATE KEY-----\n context`, " context line here\n[REDACTED]\n context"], // the diff "+" is a base64 character: inside the run,
      [`+  ${L64}\n+  QUJD\n+  -----END PRIVATE KEY-----`, "+  [REDACTED]"],
      [`{"k":"${L64}\\n${L64b}\\nQUJD\\n-----END PRIVATE KEY-----\\n"}`, `{"k":"[REDACTED]\\n"}`],
      [`{"k":"x\\nnotbase64 here\\n${L64}\\nnQUJD\\n-----END PRIVATE KEY-----"}`, `{"k":"x\\nnotbase64 here\\n[REDACTED]"}`],
      // fail closed (F-B): any short prefix before the base64 still makes a body line; a word starting the text is taken
      [`- ${L64}\n-----END PRIVATE KEY-----`, "- [REDACTED]"],
      [`  ${L64}\n-----END PRIVATE KEY-----`, "  [REDACTED]"],
      [`Hello\n  Abcdefghijklmnop\n  Abcdefghijklmnop\n  Abc\n  -----END PRIVATE KEY-----`, "[REDACTED]"],
    ];
    for (const [i, o] of cases) expect(maskPem(i)).toBe(o);
  });
  test("minor 4 + 1: safeCut holds an open private-key block in any case; the open-block search is incremental", async () => {
    const { maskedStreamingPrefix, StreamingPrefix, StreamMasker } = await import("../src/mask.ts");
    const prose = "lorem ipsum dolor sit amet consectetur adipiscing elit sed do eiusmod\n".repeat(20);
    for (const hdr of ["-----BEGIN PRIVATE KEY-----", "-----Begin Private Key-----", "-----begin rsa private key-----"]) {
      const text = `intro words\n${hdr}\n${prose}`;
      // 1.7c: a header followed by prose is a mention, not an open block: not held (only never cut inside the header)
      expect(maskedStreamingPrefix(text).length).toBeGreaterThan(`intro words\n${hdr}`.length);
      expect(maskedStreamingPrefix(`intro words\n${hdr}\n${"MIIEvQIBADANBgkqhkiG9w0BAQEFAASC\n".repeat(12)}`)).toBe("intro words\n"); // body follows (to the end so far): held
      const closed = `${text}-----END PRIVATE KEY-----\n${prose}`;
      expect(maskedStreamingPrefix(closed).length).toBeGreaterThan(text.length);
      const sp = new StreamingPrefix();
      for (let i = 1; i <= closed.length; i += 7) expect(closed.startsWith(sp.get(closed.slice(0, i)))).toBe(true);
    }
    // a certificate (not a private key) is not held
    const cert = `a\n-----BEGIN CERTIFICATE-----\n${prose}`;
    expect(maskedStreamingPrefix(cert).length).toBeGreaterThan(cert.length - 200);
    // 66 KB of prose after a header mention, streamed in 16-byte chunks (96191ec: ~324 ms StreamMasker, ~219 ms
    // StreamingPrefix). 1.7c: the prose after it is not held (e52e170 held all of it until the stream ended)
    const big = "-----BEGIN PRIVATE KEY-----\n" + prose.repeat(Math.ceil(66 * 1024 / prose.length));
    let t = performance.now();
    const chunks: string[] = [];
    const m = new StreamMasker((x) => chunks.push(x));
    let before = 0;
    for (let i = 0; i < big.length; i += 16) { m.push(big.slice(i, i + 16)); if (i === 32 * 1024) before = chunks.join("").length; }
    m.flush();
    const a = performance.now() - t;
    expect(chunks.join("")).toBe(big); // execution level: as it is
    expect(before).toBeGreaterThan(30 * 1024); // live output keeps flowing
    t = performance.now();
    const sp = new StreamingPrefix();
    let prev = "";
    for (let i = 16; i < big.length; i += 16) { const cur = sp.get(big.slice(0, i)); expect(cur.startsWith(prev)).toBe(true); prev = cur; }
    expect(prev.length).toBeGreaterThan(big.length - 300);
    const b = performance.now() - t;
    console.log(`open PEM block, 66 KB in 16-byte chunks: StreamMasker ${a.toFixed(0)}ms, StreamingPrefix ${b.toFixed(0)}ms`);
    expect(a).toBeLessThan(200); // the O(n) search; 96191ec took ~324 ms unloaded
    expect(b).toBeLessThan(200);
  });
  test("R-N1: maskPem invariants on random PEM-ish pieces (no private-key header left, idempotent)", async () => {
    const { maskPem } = await import("../src/mask.ts");
    const pieces = ["-----BEGIN PRIVATE KEY-----", "-----END PRIVATE KEY-----", "-----begin ec private key-----", L64, "QUJD", "\n", "\\n", " ", "  ", "+", "prose words", "Proc-Type: 4,ENCRYPTED", "\r\n", '"'];
    let seed = 11;
    const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
    const hdr = /-----(BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/i;
    for (let r = 0; r < 3000; r++) {
      let s = "";
      const n = 1 + Math.floor(rnd() * 14);
      for (let i = 0; i < n; i++) s += pieces[Math.floor(rnd() * pieces.length)];
      const o = maskPem(s);
      expect(hdr.test(o)).toBe(false);
      expect(maskPem(o)).toBe(o);
    }
  });
});

describe("Stage 1.7b (a streaming cut never falls inside a private-key block)", () => {
  test("mid-body cuts: RSA (indented, encrypted), PGP (with CRC line), PKCS8 in prose; chunk sizes 1..200; StreamingPrefix and StreamMasker with maskAll", async () => {
    const { maskAll, StreamingPrefix, StreamMasker } = await import("../src/mask.ts");
    const { randomBytes } = await import("node:crypto");
    const lines = (n: number) => (randomBytes(n).toString("base64").match(/.{1,64}/g) ?? []);
    const blocks: Record<string, string> = {
      "RSA indented encrypted": ["  -----BEGIN RSA PRIVATE KEY-----", "  Proc-Type: 4,ENCRYPTED", "  DEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF", "", ...lines(1200).map((l) => "  " + l), "  -----END RSA PRIVATE KEY-----"].join("\n"),
      "PGP": ["-----BEGIN PGP PRIVATE KEY BLOCK-----", "", ...lines(250), "=" + randomBytes(3).toString("base64"), "-----END PGP PRIVATE KEY BLOCK-----"].join("\n"),
      "PKCS8": ["-----BEGIN PRIVATE KEY-----", ...lines(900), "-----END PRIVATE KEY-----"].join("\n"),
    };
    const intro = "Here is the key you asked for, keep it safe; it goes into the deploy config of the staging cluster:\n";
    const outro = "\nThat is the whole file. Rotate it after use, and never commit it to git or paste it anywhere public, please.\n";
    const summary: string[] = [];
    for (const [name, block] of Object.entries(blocks)) {
      const text = intro + block + outro;
      // every body line and the CRC line, by an 8+ character piece (no fragment of the body may ever be shown)
      const body = block.split("\n").map((l) => l.trim()).filter((l) => l && !l.includes("-----") && !l.includes(":"));
      const leaks = (s: string) => body.filter((l) => { if (l.length < 8) return s.includes(l); for (let i = 0; i + 8 <= l.length; i += 8) if (s.includes(l.slice(i, i + 8))) return true; return false; }).length;
      expect(leaks(intro + outro)).toBe(0); // control: the pieces checked never occur in the prose
      expect(leaks(text)).toBe(body.length); // control: and do occur in the raw text
      const failures: string[] = [];
      for (let size = 1; size <= 200; size++) {
        const sp = new StreamingPrefix(maskAll);
        let last = "", introShown = false;
        for (let i = size; i < text.length + size; i += size) {
          last = sp.get(text.slice(0, Math.min(i, text.length)));
          if (leaks(last)) { failures.push(`StreamingPrefix size ${size} at ${i}`); break; }
          if (last.includes("staging cluster:")) introShown = true;
        }
        if (!introShown) failures.push(`StreamingPrefix size ${size}: the prose before the block was never released`);
        const parts: string[] = [];
        const sm = new StreamMasker((x) => parts.push(x), maskAll);
        for (let i = 0; i < text.length; i += size) sm.push(text.slice(i, i + size));
        sm.flush();
        if (parts.some((p) => leaks(p))) failures.push(`StreamMasker size ${size}`);
        const joined = parts.join("");
        if (!joined.startsWith(intro) || !joined.endsWith(outro) || !joined.includes("[REDACTED]")) failures.push(`StreamMasker size ${size}: prose lost`);
      }
      summary.push(`${name}: ${failures.length} failing ${failures.slice(0, 2).join("; ")}`.trim());
    }
    expect(summary).toEqual(Object.keys(blocks).map((n) => `${n}: 0 failing`));
  }, 60000);
  test("block tracking: cuts land before a block or after its END; orphan END bodies and unclosed blocks are held too; incremental", async () => {
    const { PemHold, maskedStreamingPrefix } = await import("../src/mask.ts");
    const L = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
    const t = `aa\n-----BEGIN PRIVATE KEY-----\n${L}\n-----END PRIVATE KEY-----\nbb\n${L}\n${L}\n-----END PRIVATE KEY-----\ncc\n-----begin ec private key-----\n${L}\n`;
    const h = new PemHold();
    h.find(t);
    const b1 = t.indexOf("-----BEGIN"), e1 = t.indexOf("-----END") + "-----END PRIVATE KEY-----".length;
    const o1 = t.indexOf(`bb\n`) + 3, oe = t.lastIndexOf("-----END") + "-----END PRIVATE KEY-----".length;
    const open = t.indexOf("-----begin");
    expect([h.starts, h.ends, h.open]).toEqual([[b1, o1], [e1, oe], open]);
    for (let c = 0; c <= t.length; c++) {
      const r = h.outside(c, t);
      const want = c > open ? open : c > b1 && c < e1 ? b1 : c > o1 && c < oe ? o1 : c;
      expect(r).toBe(want);
    }
    // incremental: the same blocks when the text arrives in pieces (headers split across pieces included)
    const g = new PemHold();
    for (let i = 1; i <= t.length; i += 5) g.find(t.slice(0, i));
    g.find(t);
    expect([g.starts, g.ends, g.open]).toEqual([h.starts, h.ends, h.open]);
    // shift (StreamMasker released a prefix that ends before a block)
    g.shift(o1);
    expect([g.starts, g.ends, g.open]).toEqual([[0], [oe - o1], open - o1]);
    expect(maskedStreamingPrefix(`${t}${"tail words ".repeat(30)}`)).toBe(t.slice(0, open));
  });
});
describe("Stage 1.7b orphan END fallback", () => {
  test("PGP CRC line and a body cut at the text start (a retained tail) are masked with the END", async () => {
    const { maskPem } = await import("../src/mask.ts");
    const L = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQC7VJTUt9Us8cKj";
    const cases: Array<[string, string]> = [
      [`my notes here\n${L}\n${L}\nQUJDREVG\n=AbCd\n-----END PGP PRIVATE KEY BLOCK-----\nafter`, "my notes here\n[REDACTED]\nafter"],
      [`x\n-----BEGIN PGP PRIVATE KEY BLOCK-----\n\n${L}\nQUJDREVG\n=AbCd\nafter the key`, "x\n[REDACTED]\nafter the key"],
      [`QIBADANBgkqhkiG9w0BAQEFAASC\n${L}\n${L}\nQUJD\n-----END PRIVATE KEY-----\nafter`, "[REDACTED]\nafter"],
      [`  ADANBgkq\n  ${L}\n  QUJD\n  -----END RSA PRIVATE KEY-----`, "  [REDACTED]"],
      [`intro words here\nshort\n${L}\nQUJD\n-----END PRIVATE KEY-----`, "intro words here\nshort\n[REDACTED]"], // a short word not at the text start stays
    ];
    for (const [i, o] of cases) expect(maskPem(i)).toBe(o);
  });
});
describe("Stage 1.7b hold cost", () => {
  test("1 MiB of private-key header mentions followed by prose, 64-byte chunks: not held, every header masked; linear", async () => {
    const { StreamMasker, maskAll } = await import("../src/mask.ts");
    const body = "-----BEGIN PRIVATE KEY----- x\nsome words here\n".repeat(Math.floor(((1 << 20) - 8192) / 46)); // under the 1 MiB display cap
    for (const end of ["", "-----END PRIVATE KEY-----\nafter the block words words words\n" + "tail words ".repeat(40)]) {
      const text = body + end;
      const parts: string[] = [];
      const t = performance.now();
      const m = new StreamMasker((x) => parts.push(x), maskAll);
      let releasedBeforeFlush = 0;
      for (let i = 0; i < text.length; i += 64) m.push(text.slice(i, i + 64));
      releasedBeforeFlush = parts.length;
      m.flush();
      const ms = performance.now() - t;
      console.log(`1 MiB of BEGIN + prose lines${end ? " + END" : ""}, 64-byte chunks: ${ms.toFixed(0)}ms`);
      expect(ms).toBeLessThan(1000); // d2bcfdf+block rule: ~1.1 s and quadratic
      const out = parts.join("");
      expect(releasedBeforeFlush).toBeGreaterThan(0); // mentions are not held (e52e170 held all of it until the stream ended)
      expect(out).not.toMatch(/-----BEGIN/); // every header is masked
      // without an END, exactly display masking of the whole text (each header masked, the prose after it shown); with
      // one, it is an orphan END in the stream (masked with its walk); display masking of the whole stored text pairs
      // the first BEGIN with it and masks more
      if (!end) expect(out).toBe(maskAll(text));
      else expect(out.endsWith("[REDACTED]\nafter the block words words words\n" + "tail words ".repeat(40))).toBe(true);
    }
  }, 30000);
});

// Fake private keys for the PEM tests (random bytes in real key shapes) and the exposure check (any 16-char body window).
const { randomBytes } = require("node:crypto") as typeof import("node:crypto");
const wrap = (s: string, w: number) => s.match(new RegExp(`.{1,${w}}`, "g")) ?? [];
type Key = { name: string; head: string[]; body: string[]; tail: string[] }; // head: BEGIN + armor (+ blank)
// fake keys (random bytes in real key shapes); real ones can be added locally via PIAYN_PEM_FIXTURES=<dir> (never committed)
const fakeKeys = (): Key[] => [
  { name: "PKCS8", head: ["-----BEGIN PRIVATE KEY-----"], body: wrap(randomBytes(900).toString("base64"), 64), tail: ["-----END PRIVATE KEY-----"] },
  { name: "RSA encrypted", head: ["-----BEGIN RSA PRIVATE KEY-----", "Proc-Type: 4,ENCRYPTED", "DEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF", ""], body: wrap(randomBytes(1200).toString("base64"), 64), tail: ["-----END RSA PRIVATE KEY-----"] },
  { name: "PGP", head: ["-----BEGIN PGP PRIVATE KEY BLOCK-----", ""], body: [...wrap(randomBytes(700).toString("base64"), 64), "=" + randomBytes(3).toString("base64")], tail: ["-----END PGP PRIVATE KEY BLOCK-----"] },
  { name: "OpenSSH", head: ["-----BEGIN OPENSSH PRIVATE KEY-----"], body: wrap(randomBytes(400).toString("base64"), 70), tail: ["-----END OPENSSH PRIVATE KEY-----"] },
];
const INTRO = "Here is the key you asked for, keep it out of git please:";
const OUTRO = "That is the whole thing, rotate it after the demo is over.";
const exposure = (k: Key) => {
  const wins = new Set<string>();
  for (const l of k.body) for (let i = 0; i + 16 <= l.length; i++) wins.add(l.slice(i, i + 16));
  return (s: string) => { for (let i = 0; i + 16 <= s.length; i++) if (wins.has(s.slice(i, i + 16))) return true; return false; };
};
describe("Stage 1.7b F-B (fail-closed PEM extents) and F-A (no cut inside a header)", () => {
  const loadKeys = (): Key[] => {
    const dir = process.env.PIAYN_PEM_FIXTURES;
    if (!dir) return fakeKeys();
    const { readdirSync } = require("node:fs") as typeof import("node:fs");
    return [...fakeKeys(), ...readdirSync(dir).map((f: string) => {
      const lines = readFileSync(join(dir, f), "utf8").trim().split(/\r?\n/);
      const b = lines.findIndex((l) => /-----BEGIN .*PRIVATE KEY/.test(l)), e = lines.findIndex((l) => /-----END .*PRIVATE KEY/.test(l));
      let h = b + 1;
      while (h < e && (/^[A-Za-z-]+: /.test(lines[h]!) || lines[h] === "")) h++;
      return { name: `real ${f}`, head: lines.slice(b, h), body: lines.slice(h, e), tail: [lines[e]!] };
    })];
  };
  // every shape: [label, text, whether the prose after the block must survive]
  const shapes = (k: Key): Array<[string, string, boolean]> => {
    const all = [...k.head, ...k.body, ...k.tail];
    const lines = (ls: string[]) => [INTRO, ...ls, OUTRO].join("\n");
    const numbered = (f: (l: string, i: number) => string) => lines(all.map(f));
    const half = Math.floor(k.body.length / 2);
    const mid = k.body[half]!;
    const out: Array<[string, string, boolean]> = [
      ["paired", lines(all), true],
      ["unpaired END", lines([...k.body, ...k.tail]), true],
      ["cat -n", numbered((l, i) => `${String(i + 2).padStart(6)}\t${l}`), true],
      ["nl", numbered((l, i) => (l ? `${String(i + 2).padStart(6)}\t${l}` : "")), true],
      ["grep -n", lines([...k.body, ...k.tail].map((l, i) => `${i + 3}:${l}`)), true],
      ["grep -A with file", lines([...k.body, ...k.tail].map((l, i) => `keys/deploy.pem${i ? "-" : ":"}${i + 3}${i ? "-" : ":"}${l}`)), true],
      ["> quote", lines(all.map((l) => (l ? `> ${l}` : ">"))), true],
      ["diff -", lines(all.map((l) => `-${l}`)), true],
      ["diff space", lines(all.map((l) => ` ${l}`)), true],
      ["trailing spaces/tabs", lines(all.map((l, i) => l + [" ", "\t", "  \t", ""][i % 4])), true],
      ["mixed widths", lines([...k.head, ...wrap(k.body.join(""), 64).flatMap((l, i) => (i % 3 ? [l] : [l.slice(0, 20), l.slice(20)])), ...k.tail]), true],
      ["blank line mid-body", lines([...k.head, ...k.body.slice(0, half), "", ...k.body.slice(half), ...k.tail]), true],
      ["unclosed, 2 blank + prefix-only lines", lines([k.head[0]!, "Proc-Type: 4,ENCRYPTED", "", "     7\t", ...k.body.slice(0, Math.max(1, half))]) .replace(new RegExp(`\\n${OUTRO}$`), ""), false],
      ["no newlines", `${INTRO}\n${k.head[0]}${k.body.join("")}${k.tail[0]}\n${OUTRO}`, true],
      ["no newlines, unclosed", `${INTRO}\n${k.head[0]}${k.body.join("")}`, false],
      ["space-flattened unpaired END", `${INTRO}\nKEY=${k.body.join(" ")} ${k.tail[0]}\n${OUTRO}`, true],
      ["tail cut mid-line", [mid.slice(Math.floor(mid.length / 2)), ...k.body.slice(half + 1), ...k.tail, OUTRO].join("\n"), true],
      ["unclosed, cut mid-line", lines([...k.head, ...k.body.slice(0, half), mid.slice(0, 30)]).replace(new RegExp(`\\n${OUTRO}$`), ""), false],
    ];
    return out;
  };
  test("F-B: every shape, maskAll + StreamingPrefix + StreamMasker (chunk sizes 1..1024): 0 exposed body fragments >= 16 chars", async () => {
    const { maskAll, StreamingPrefix, StreamMasker } = await import("../src/mask.ts");
    const fails: string[] = [];
    let runs = 0;
    for (const k of loadKeys()) {
      const exposed = exposure(k);
      for (const [label, text, keepOutro] of shapes(k)) {
        if (!exposed(text)) fails.push(`${k.name}/${label}: control (raw text has no fragment?)`);
        const whole = maskAll(text);
        if (exposed(whole)) fails.push(`${k.name}/${label}: maskAll`);
        if (keepOutro && !whole.includes(OUTRO)) fails.push(`${k.name}/${label}: prose after the block lost`);
        for (const size of [1, 2, 5, 13, 31, 64, 127, 200, 1024]) {
          runs++;
          const sp = new StreamingPrefix(maskAll);
          const shown: string[] = [];
          let prev = "";
          for (let i = size; i < text.length + size; i += size) {
            const cur = sp.get(text.slice(0, Math.min(i, text.length)));
            if (!cur.startsWith(prev)) shown.push(prev);
            prev = cur;
          }
          shown.push(prev);
          if (shown.some(exposed)) fails.push(`${k.name}/${label}: StreamingPrefix size ${size}`);
          const parts: string[] = [];
          const sm = new StreamMasker((x) => parts.push(x), maskAll);
          for (let i = 0; i < text.length; i += size) sm.push(text.slice(i, i + size));
          sm.flush();
          if (parts.some(exposed)) fails.push(`${k.name}/${label}: StreamMasker size ${size}`);
        }
      }
    }
    console.log(`F-B sweep: ${runs} stream runs per API, ${fails.length} failures`);
    expect(fails).toEqual([]);
  }, 120000);
  test("F-B: JSON 1 MiB cut (display cap inside an escaped key) exposes nothing", async () => {
    const { maskAll, DISPLAY_MAX_CHARS, StreamMasker } = await import("../src/mask.ts");
    for (const k of fakeKeys()) {
      const exposed = exposure(k);
      const key = [...k.head, ...k.body, ...k.tail].join("\\n");
      const pad = "lorem ipsum dolor ".repeat(Math.ceil(DISPLAY_MAX_CHARS / 18));
      for (const into of [10, 200, Math.floor(key.length / 2), key.length - 40]) {
        const lead = `{"notes":"${pad.slice(0, DISPLAY_MAX_CHARS - 20 - into)}","private_key":"`;
        const json = `${lead}${key}\\n","client_email":"svc@example.iam"}`;
        expect(json.length).toBeGreaterThan(DISPLAY_MAX_CHARS);
        expect(exposed(maskAll(json))).toBe(false);
        const parts: string[] = [];
        const sm = new StreamMasker((x) => parts.push(x), maskAll);
        for (let i = 0; i < json.length; i += 65536) sm.push(json.slice(i, i + 65536));
        sm.flush();
        expect(parts.some(exposed)).toBe(false);
      }
    }
  }, 60000);
  test("F-A: a cut never lands inside a BEGIN/END header (text ending at every point of the END header), both APIs", async () => {
    const { maskAll, StreamingPrefix, StreamMasker, HOLD_BACK } = await import("../src/mask.ts");
    const fails: string[] = [];
    for (const k of fakeKeys().filter((x) => x.name !== "PKCS8")) {
      const exposed = exposure(k);
      const indent = k.name === "RSA encrypted" ? "  " : "";
      const block = [...k.head, ...k.body, ...k.tail].map((l) => (l ? indent + l : l)).join("\n");
      const text = `${INTRO}\n${block}\n${OUTRO} ${"and some more words ".repeat(20)}`;
      const endAt = text.indexOf("-----END"), endLen = k.tail[0]!.length;
      for (let p = endAt; p <= endAt + endLen; p++) {
        // texts that end so the whitespace cut (HOLD_BACK before the end) falls at each point of the END header
        for (const extra of [0, 1, 2]) {
          const n = Math.min(text.length, p + HOLD_BACK + extra);
          const sp = new StreamingPrefix(maskAll);
          const a = sp.get(text.slice(0, n));
          const b = sp.get(text);
          if (exposed(a) || exposed(b)) fails.push(`${k.name} StreamingPrefix end ${n - endAt}`);
          if (/-----(BEGIN|END)[A-Z ]*$/i.test(a)) fails.push(`${k.name} StreamingPrefix released a partial header`);
          const parts: string[] = [];
          const sm = new StreamMasker((x) => parts.push(x), maskAll);
          sm.push(text.slice(0, n));
          sm.push(text.slice(n));
          sm.flush();
          if (parts.some(exposed)) fails.push(`${k.name} StreamMasker split ${n - endAt}`);
          if (parts.slice(0, -1).some((x) => /-----(BEGIN|END)[A-Z ]*$/i.test(x))) fails.push(`${k.name} StreamMasker released a partial header`);
        }
      }
      // a header still arriving: the released part never ends inside it
      const partial = `${INTRO}\n${block.slice(0, block.indexOf("-----END") + 18)}`;
      for (const cutText of [partial, partial + "x".repeat(HOLD_BACK)]) {
        const a = new StreamingPrefix(maskAll).get(cutText);
        if (exposed(a) || /-----(BEGIN|END)[A-Z ]*$/i.test(a)) fails.push(`${k.name}: header still arriving`);
      }
    }
    expect(fails).toEqual([]);
  });
});
describe("Stage 1.7b repo prose sweep", () => {
  test("display masking of every repo text file (README, src, scripts, public, bin) masks only private-key headers", async () => {
    const { maskPem, maskAll } = await import("../src/mask.ts");
    const { readdirSync } = await import("node:fs");
    const root = join(import.meta.dir, "..");
    const files = ["README.md", ...["src", "scripts", "public", "bin"].flatMap((d) => readdirSync(join(root, d)).map((f) => `${d}/${f}`))].filter((f) => /\.(md|ts|js|sh|css|html|svg)$/.test(f));
    expect(files.length).toBeGreaterThan(15);
    const headers = /-----(?:BEGIN|END) [A-Z0-9 ]*PRIVATE KEY(?: BLOCK)?-----/gi;
    for (const f of files) {
      const t = readFileSync(join(root, f), "utf8");
      expect(`${f}: ${maskPem(t) === t.replace(headers, "[REDACTED]")}`).toBe(`${f}: true`);
      if (f === "README.md") expect(maskAll(t).length).toBeGreaterThan(t.length * 0.97);
    }
  });
});
describe("Stage 1.7c (live display of orphan bodies, hold cap, linear header search, inline armor, escaped END)", () => {
  const indent = (k: Key, p: string): Key => ({ ...k, head: k.head.map((l) => (l ? p + l : l)), body: k.body.map((l) => p + l), tail: k.tail.map((l) => p + l) });
  const rsaIndented = () => indent(fakeKeys()[1]!, "    ");
  const pgp = () => fakeKeys()[2]!;
  const bigKey = (chars: number): Key => ({ name: "PKCS8 big", head: ["-----BEGIN PRIVATE KEY-----"], body: wrap(randomBytes(Math.ceil(chars * 0.75)).toString("base64"), 64), tail: ["-----END PRIVATE KEY-----"] });
  // the live server path: bash output from StreamMasker(maskExec) and model text from StreamingPrefix(maskExec) shown by
  // summarize (agent.ts) while live, and the finished texts shown by summarize too
  const liveView = (output: string, text: string) => ({
    entries: [{ kind: "pi.assistant", model: [{ content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "cat key" } }] }] }],
    docs: { "pi.live": { run: {}, generation: { message: { content: [{ type: "text", text }] } }, tools: [{ callId: "c1", status: "running", output }] } },
  });
  const finalView = (text: string) => ({ entries: [{ kind: "pi.assistant", model: [{ content: [{ type: "text", text }] }] }], docs: {} });

  test("1: live display (summarize) never shows an orphan body before its END, nor a truncated or unfolded key; both live sources; 0 fragments", async () => {
    const { maskExec, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    const { summarize } = await import("../src/agent.ts");
    const fails: string[] = [];
    let frames = 0;
    for (const k of [...fakeKeys(), rsaIndented()]) {
      const exposed = exposure(k);
      const texts: Array<[string, string]> = [
        ["paired", [INTRO, ...k.head, ...k.body, ...k.tail, OUTRO].join("\n")],
        ["orphan (BEGIN line cut off)", [INTRO, ...k.body, ...k.tail, OUTRO].join("\n")],
        ["orphan, numbered (cat -n)", [INTRO, ...[...k.body, ...k.tail].map((l, i) => `${String(i + 2).padStart(6)}\t${l}`), OUTRO].join("\n")],
        ["truncated", [INTRO, ...k.head, ...k.body.slice(0, 5)].join("\n")],
        ["tail cut mid-line", [k.body[3]!.slice(20), ...k.body.slice(4), ...k.tail, OUTRO].join("\n")],
      ];
      for (const [label, text] of texts) {
        for (const size of [1, 16, 65, 200]) {
          let acc = "";
          const sm = new StreamMasker((x) => { acc += x; }, maskExec);
          const sp = new StreamingPrefix(maskExec);
          for (let i = 0; i < text.length; i += size) {
            sm.push(text.slice(i, i + size));
            if (size === 1 && i % 7) continue;
            frames++;
            const shown = JSON.stringify(summarize(liveView(acc, sp.get(text.slice(0, i + size)))));
            if (exposed(shown)) { fails.push(`${k.name}/${label}/${size} at ${i}`); break; }
          }
          sm.flush();
          if (exposed(JSON.stringify(summarize(finalView(acc))))) fails.push(`${k.name}/${label}/${size} final`);
          if (text.includes(OUTRO) && !JSON.stringify(summarize(liveView(acc, text))).includes(OUTRO)) fails.push(`${k.name}/${label}/${size}: prose lost`);
        }
      }
    }
    console.log(`1.7c live display: ${frames} live frames checked, ${fails.length} failures`);
    expect(fails.slice(0, 20)).toEqual([]);
  }, 120000);

  test("1: live display keeps certificates and public keys, shows a finished header-less base64 run, and leaves out a header still arriving", async () => {
    const { liveVisible } = await import("../src/mask.ts");
    const cert = ["intro words here", "-----BEGIN CERTIFICATE-----", ...wrap(randomBytes(600).toString("base64"), 64)].join("\n");
    expect(liveVisible(cert)).toBe(cert);
    const pub = ["-----BEGIN PGP PUBLIC KEY BLOCK-----", "Version: x", "", ...wrap(randomBytes(300).toString("base64"), 64)].join("\n");
    expect(liveVisible(pub)).toBe(pub);
    const body = wrap(randomBytes(600).toString("base64"), 64);
    expect(liveVisible(["intro words here", ...body].join("\n"))).toBe("intro words here\n[REDACTED]");
    expect(liveVisible(["intro words here", ...body, "and then some prose here\n"].join("\n"))).toContain(body[0]!); // finished run: shown
    expect(liveVisible(["intro words here", ...body, "and then some pro"].join("\n"))).toBe("intro words here\n[REDACTED]"); // a last line still arriving could be an END line
    expect(liveVisible("intro words here\n-----END RSA PRIV")).toBe("intro words here\n");
  });

  test("2: execution-level hold cap: a 4 MiB key with no END is held at most 64 KiB + chunk, then released as it is; live output progresses; display masks it (live = final)", async () => {
    const { maskAll, maskExec, liveVisible, STREAM_HOLD_MAX, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    expect(STREAM_HOLD_MAX).toBe(64 * 1024);
    const k = bigKey(4 << 20);
    const exposed = exposure(k);
    const text = [INTRO, ...k.head, ...k.body].join("\n");
    for (const size of [64, 4096]) {
      const t = performance.now();
      let acc = "", maxHeld = 0, firstAt = -1, liveFails = 0;
      const sm = new StreamMasker((x) => { acc += x; }, maskExec);
      for (let i = 0; i < text.length; i += size) {
        sm.push(text.slice(i, i + size));
        maxHeld = Math.max(maxHeld, sm.held);
        if (firstAt < 0 && acc.length > INTRO.length + 1) firstAt = i;
        if (i % (256 * 1024) < size) { // the live view: the whole accumulated output, and a retained 16 KB tail (BEGIN cut off)
          if (exposed(maskAll(liveVisible(acc)))) liveFails++;
          if (exposed(maskAll(liveVisible(acc.slice(-16384))))) liveFails++;
        }
      }
      sm.flush();
      const ms = performance.now() - t;
      console.log(`1.7c cap: 4 MiB key, no END, ${size}-byte chunks: StreamMasker ${ms.toFixed(0)}ms, held <= ${maxHeld}, first key bytes released after ${firstAt} bytes in`);
      expect(maxHeld).toBeLessThanOrEqual(STREAM_HOLD_MAX + size);
      expect(firstAt).toBeGreaterThan(0);
      expect(firstAt).toBeLessThan(STREAM_HOLD_MAX + 2 * size + INTRO.length + 64);
      expect(acc).toBe(text); // execution level: as it is (the model's tool result and the stored copy)
      expect(liveFails).toBe(0);
      expect(exposed(maskAll(acc))).toBe(false); // the final display (same maskAll)
      expect(ms).toBeLessThan(3000);
    }
    // StreamingPrefix (model text) the same way: never revised, progresses past the cap
    const sp = new StreamingPrefix(maskExec);
    let prev = "";
    for (let i = 4096; i <= 512 * 1024; i += 4096) { const cur = sp.get(text.slice(0, i)); expect(cur.startsWith(prev)).toBe(true); prev = cur; }
    expect(prev.length).toBeGreaterThan(512 * 1024 - STREAM_HOLD_MAX - 4096);
    expect(sp.held).toBeLessThanOrEqual(STREAM_HOLD_MAX + 4096);
  }, 60000);

  test("2: a header mentioned in prose (grep output) does not stall live output; one followed by body is held", async () => {
    const { maskExec, maskAll, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    const grep = 'src/scan.ts:12:  const H = "-----BEGIN RSA PRIVATE KEY-----"; // the header we look for\n' + "lorem ipsum dolor sit amet consectetur\n".repeat(30000);
    for (const mask of [maskExec, maskAll]) {
      let n = 0, mid = -1;
      const sm = new StreamMasker((x) => { n += x.length; }, mask);
      for (let i = 0; i < grep.length; i += 64) { sm.push(grep.slice(i, i + 64)); if (mid < 0 && i >= grep.length / 2) mid = n; }
      sm.flush();
      expect(mid).toBeGreaterThan(grep.length / 2 - 1024);
      const sp = new StreamingPrefix(mask);
      expect(sp.get(grep.slice(0, 200000)).length).toBeGreaterThan(190000);
    }
    const k = pgp();
    const held = [INTRO, ...k.head, ...k.body].join("\n");
    expect(new StreamingPrefix(maskExec).get(held)).toBe(`${INTRO}\n`);
  });

  test("2: display-level streams (PEM-masking mask) past the cap drop the block instead: 0 fragments, held <= cap + chunk", async () => {
    const { maskAll, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    const CAP = 4096;
    for (const k of [bigKey(3 * CAP), indent(bigKey(3 * CAP), "    ")]) {
      const exposed = exposure(k);
      for (const text of [[INTRO, ...k.head, ...k.body, ...k.tail, OUTRO].join("\n"), [INTRO, ...k.body, OUTRO].join("\n"), [INTRO, ...k.head, ...k.body].join("\n")]) {
        for (const size of [1, 64, 5000]) {
          const parts: string[] = [];
          const sm = new StreamMasker((x) => parts.push(x), maskAll, CAP);
          for (let i = 0; i < text.length; i += size) { sm.push(text.slice(i, i + size)); expect(sm.held).toBeLessThanOrEqual(CAP + size); }
          sm.flush();
          expect(exposed(parts.join(""))).toBe(false);
          if (text.includes(OUTRO)) expect(parts.join("")).toContain(OUTRO);
          const sp = new StreamingPrefix(maskAll, CAP);
          let prev = "";
          for (let i = size; i < text.length + size; i += Math.max(size, 61)) { const cur = sp.get(text.slice(0, Math.min(i, text.length))); expect(cur.startsWith(prev) && !exposed(cur)).toBe(true); prev = cur; }
        }
      }
    }
  }, 60000);

  test("3: 1 MiB of prose in 64-character chunks streams in < 1 s (the header-arriving search is bounded)", async () => {
    const { maskExec, maskAll, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    const prose = "the quick brown fox jumps over the lazy dog, then naps in the sun for a while\n".repeat(Math.ceil((1 << 20) / 80));
    const out: string[] = [];
    for (const mask of [maskExec, maskAll]) {
      let t = performance.now();
      const sm = new StreamMasker(() => {}, mask);
      for (let i = 0; i < prose.length; i += 64) sm.push(prose.slice(i, i + 64));
      sm.flush();
      const a = performance.now() - t;
      t = performance.now();
      const sp = new StreamingPrefix(mask);
      for (let i = 64; i <= prose.length; i += 64) sp.get(prose.slice(0, i));
      const b = performance.now() - t;
      out.push(`${mask === maskExec ? "exec" : "all"}: StreamMasker ${a.toFixed(0)}ms, StreamingPrefix ${b.toFixed(0)}ms`);
      expect(a).toBeLessThan(1000); // e52e170: 6.2 s (lastIndexOf from the cut over the whole pending text)
      expect(b).toBeLessThan(1500);
    }
    console.log(`1.7c 1 MiB prose, 64-char steps: ${out.join("; ")}`);
  }, 60000);

  test("4: encrypted traditional keys with the armor unfolded onto the header line (spaces or glued): unclosed, head cuts, 1 MiB display cut", async () => {
    const { maskAll, DISPLAY_MAX_CHARS, maskExec, liveVisible, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    const fails: string[] = [];
    const k = fakeKeys()[1]!;
    const exposed = exposure(k);
    const H = "-----BEGIN RSA PRIVATE KEY-----", A1 = "Proc-Type: 4,ENCRYPTED", A2 = "DEK-Info: AES-128-CBC,0123456789ABCDEF0123456789ABCDEF";
    const shapes: Array<[string, string]> = [
      ["spaces", [H, A1, A2, ...k.body].join(" ")],
      ["glued", H + A1 + A2 + k.body.join("")],
      ["glued armor, spaced body", `${H}${A1} ${A2} ${k.body.join(" ")}`],
      ["armor on the header line, body below", `${H} ${A1} ${A2}\n${k.body.join("\n")}`],
      ["JSON", JSON.stringify({ k: [H, A1, A2, "", ...k.body].join("\n") }).slice(0, -2)],
    ];
    for (const [label, key] of shapes) {
      for (const end of ["", " -----END RSA PRIVATE KEY-----\n" + OUTRO]) {
        const text = `${INTRO}\n${key}${end}`;
        if (exposed(maskAll(text))) fails.push(`${label}${end ? "+END" : ""}: maskAll`);
        for (const size of [1, 13, 64, 1000]) {
          const parts: string[] = [];
          const sm = new StreamMasker((x) => parts.push(x), maskAll);
          for (let i = 0; i < text.length; i += size) sm.push(text.slice(i, i + size));
          sm.flush();
          if (parts.some(exposed)) fails.push(`${label}${end ? "+END" : ""}: StreamMasker(maskAll) ${size}`);
          let acc = "";
          const ex = new StreamMasker((x) => { acc += x; }, maskExec);
          const sp = new StreamingPrefix(maskExec);
          for (let i = 0; i < text.length; i += size) {
            ex.push(text.slice(i, i + size));
            if (exposed(maskAll(liveVisible(acc))) || exposed(maskAll(liveVisible(sp.get(text.slice(0, i + size)))))) { fails.push(`${label}${end ? "+END" : ""}: live ${size} at ${i}`); break; }
          }
        }
      }
      // head cuts: the text ends at every point of the header + armor + first body bytes (a stream that stopped there)
      const text = `${INTRO}\n${key}`;
      for (let n = INTRO.length + 1; n < INTRO.length + 1 + H.length + A1.length + A2.length + 120 && n <= text.length; n++) {
        if (exposed(maskAll(text.slice(0, n)))) { fails.push(`${label}: head cut ${n - INTRO.length - 1}`); break; }
      }
      // the 1 MiB display cap falling inside the key
      for (const into of [40, 120, Math.floor(key.length / 2)]) {
        const big = `${"lorem ipsum dolor ".repeat(Math.ceil(DISPLAY_MAX_CHARS / 18)).slice(0, DISPLAY_MAX_CHARS - into)}\n${key}`;
        if (exposed(maskAll(big))) fails.push(`${label}: 1 MiB cut ${into}`);
      }
    }
    expect(fails.slice(0, 20)).toEqual([]);
  }, 120000);

  test("5: a JSON-escaped ed25519 OpenSSH key with an unpaired END (\\n and \\r\\n): the whole body is masked", async () => {
    const { maskAll, maskExec, liveVisible, StreamMasker } = await import("../src/mask.ts");
    const fails: string[] = [];
    for (const eol of ["\n", "\r\n"]) {
      const k: Key = { name: "ed25519", head: ["-----BEGIN OPENSSH PRIVATE KEY-----"], body: wrap(randomBytes(300).toString("base64"), 70), tail: ["-----END OPENSSH PRIVATE KEY-----"] };
      const exposed = exposure(k);
      for (const body of [k.body, k.body.slice(-1), [k.body.at(-1)!.slice(0, 64)]]) {
        const json = JSON.stringify({ id_ed25519: [...body, ...k.tail, ""].join(eol), note: "rotated weekly by the deploy job" });
        if (exposed(maskAll(json))) fails.push(`${JSON.stringify(eol)} ${body.length} lines: maskAll`);
        if (!maskAll(json).includes("rotated weekly")) fails.push(`${JSON.stringify(eol)}: prose after lost`);
        for (const size of [1, 7, 64]) {
          const parts: string[] = [];
          const sm = new StreamMasker((x) => parts.push(x), maskAll);
          for (let i = 0; i < json.length; i += size) sm.push(json.slice(i, i + size));
          sm.flush();
          if (parts.some(exposed)) fails.push(`${JSON.stringify(eol)} ${body.length}: StreamMasker ${size}`);
          let acc = "";
          const ex = new StreamMasker((x) => { acc += x; }, maskExec);
          for (let i = 0; i < json.length; i += size) { ex.push(json.slice(i, i + size)); if (exposed(maskAll(liveVisible(acc)))) { fails.push(`${JSON.stringify(eol)}: live ${size}`); break; } }
        }
      }
    }
    expect(fails).toEqual([]);
  });

  test("recommended: hex-only lines are not key body (hash lists, git object ids); a short word before an unpaired END stays", async () => {
    const { maskAll } = await import("../src/mask.ts");
    const hashes = Array.from({ length: 30 }, (_, i) => `${randomBytes(32).toString("hex")}  pkg-${i}.tgz`).join("\n");
    const t1 = `checksums:\n${hashes}\nIn the doc the footer -----END PRIVATE KEY----- closes the block, then more prose follows.`;
    expect(maskAll(t1)).toBe(t1.replace("-----END PRIVATE KEY-----", "[REDACTED]"));
    const revs = Array.from({ length: 20 }, () => randomBytes(20).toString("hex")).join("\n");
    const t2 = `${revs}\n-----END PRIVATE KEY-----\nmore words here`;
    expect(maskAll(t2)).toBe(`${revs}\n[REDACTED]\nmore words here`);
    expect(maskAll("see the -----END PRIVATE KEY----- header")).toBe("see the [REDACTED] header");
  });

  test("real files are not wrecked: masked share of the repo texts, bowser bundled.js, ca-certificates.crt (display and live)", async () => {
    const { maskAll, liveVisible } = await import("../src/mask.ts");
    const root = join(import.meta.dir, "..");
    const files = [join(root, "node_modules/bowser/bundled.js"), "/etc/ssl/certs/ca-certificates.crt", join(root, "README.md"), join(root, "src/mask.ts")].filter((f) => existsSync(f));
    const report: string[] = [];
    for (const f of files) {
      const t = readFileSync(f, "utf8").slice(0, 1 << 20);
      const lost = (s: string) => Math.max(0, t.length - (s.length - (s.split("[REDACTED]").length - 1) * 10));
      const d = lost(maskAll(t)), l = lost(maskAll(liveVisible(t)));
      report.push(`${f.split("/").pop()}: ${t.length} chars, display masks ${d}, live ${l}`);
      expect(d).toBeLessThan(t.length * 0.01);
      expect(l).toBeLessThan(t.length * 0.01);
    }
    console.log(`1.7c real files: ${report.join("; ")}`);
  });
});

describe("Stage 1.8 (auth off by default; bind/peer/Host/Origin/Content-Type checks; --auth token keeps login)", () => {
  const PORT = 8792; // the only port these server tests listen on (one server at a time)
  const TS_IP = Object.values(require("node:os").networkInterfaces() as Record<string, any[]>).flat().find((a: any) => a?.family === "IPv4" && /^100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\./.test(a.address))?.address as string | undefined;
  const OTHER_IP = Object.values(require("node:os").networkInterfaces() as Record<string, any[]>).flat().find((a: any) => a?.family === "IPv4" && !a.internal && !/^100\./.test(a.address))?.address as string | undefined;
  type Srv = { base: string; stop: () => Promise<void>; log: () => string };
  const startServer = async (home: string, host: string, args: string[] = [], env: Record<string, string> = {}): Promise<Srv> => {
    const e: Record<string, string> = {};
    for (const [k, v] of Object.entries({ ...process.env, PIAYN_STUB: "1", ...env })) if (v !== undefined) e[k] = v as string;
    const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", host, "--port", String(PORT), ...args], { env: e, stdout: "pipe", stderr: "pipe" });
    let out = "";
    const dec = new TextDecoder();
    const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
    const until = Date.now() + 30000;
    while (!out.includes("piayn listening") && Date.now() < until) {
      const { value, done } = await Promise.race([reader.read(), Bun.sleep(500).then(() => ({ value: undefined, done: false }))]) as any;
      if (done) break;
      if (value) out += dec.decode(value);
    }
    (async () => { try { for (;;) { const { value, done } = await reader.read(); if (done) break; out += dec.decode(value); } } catch {} })();
    if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${(await new Response(p.stderr as any).text()).slice(0, 400)}`); }
    return { base: `http://${host.includes(":") ? `[${host}]` : host}:${PORT}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
  };
  const J = { "content-type": "application/json" };

  test("--auth / PIAYN_AUTH parsing: default off, none is an alias, anything else exits 2", async () => {
    const { parseAuthMode } = await import("../src/server.ts");
    expect([parseAuthMode(undefined), parseAuthMode(""), parseAuthMode("off"), parseAuthMode("none"), parseAuthMode("OFF"), parseAuthMode("token")]).toEqual(["off", "off", "off", "off", "off", "token"]);
    expect(() => parseAuthMode("basic")).toThrow('--auth must be "off" or "token"');
    const h = join(tmp, "auth-parse");
    const r = cli(["serve", "--home", h, "--auth", "password"]);
    expect([r.code, r.out.includes('--auth must be "off" or "token" (got password)')]).toEqual([2, true]);
    const r2 = cli(["serve", "--home", h], { PIAYN_AUTH: "yes" });
    expect([r2.code, r2.out.includes("(got yes)")]).toEqual([2, true]);
  });

  test("addrClass: loopback / Tailscale incl. IPv4-mapped peers; everything else undefined", async () => {
    const { addrClass } = await import("../src/server.ts");
    const cases: Array<[string, string | undefined]> = [
      ["127.0.0.1", "loopback"], ["127.255.0.9", "loopback"], ["::1", "loopback"], ["0:0:0:0:0:0:0:1", "loopback"], ["::ffff:127.0.0.1", "loopback"], ["::ffff:7f00:1", "loopback"],
      ["100.64.0.0", "tailscale"], ["100.101.102.103", "tailscale"], ["100.127.255.255", "tailscale"], ["::ffff:100.101.102.103", "tailscale"],
      ["fd7a:115c:a1e0::b737:a722", "tailscale"], ["fd7a:115c:a1e0:ffff::1", "tailscale"],
      ["100.63.255.255", undefined], ["100.128.0.0", undefined], ["10.0.0.1", undefined], ["172.16.0.1", undefined], ["192.168.1.1", undefined],
      ["169.254.1.1", undefined], ["8.8.8.8", undefined], ["::ffff:10.0.0.1", undefined], ["fd7a:115c:a1e1::1", undefined], ["fc00::1", undefined],
      ["fe80::1", undefined], ["2001:4860:4860::8888", undefined], ["::", undefined], ["0.0.0.0", undefined], ["localhost", undefined], ["?", undefined],
    ];
    expect(cases.map(([h]) => [h, addrClass(h)])).toEqual(cases);
    expect(addrClass("::ffff:127.0.0.1", false)).toBeUndefined(); // bind addresses: mapped spellings are not accepted
  });

  test("bind policy: auth off allows only loopback/Tailscale literals (and localhost); token mode as in 1.7", async () => {
    const { bindRefusal } = await import("../src/server.ts");
    const allowOff = ["127.0.0.1", "127.5.6.7", "::1", "[::1]", "localhost", "LOCALHOST", "100.64.0.1", "100.101.102.103", "100.127.255.254", "fd7a:115c:a1e0::1", "fd7a:115c:a1e0::b737:a722"];
    for (const h of allowOff) expect([h, bindRefusal(h, "off", "")]).toEqual([h, undefined]);
    const denyOff: Array<[string, string]> = [
      ["0.0.0.0", "binds all interfaces"], ["::", "binds all interfaces"], ["", "binds all interfaces"],
      ["8.8.8.8", "public or non-local"], ["2001:4860:4860::8888", "public or non-local IPv6"],
      ["10.0.0.5", "private LAN"], ["172.16.1.1", "private LAN"], ["172.31.255.1", "private LAN"], ["192.168.1.10", "private LAN"],
      ["169.254.1.1", "link-local"], ["fe80::1", "link-local IPv6"], ["fc00::1", "unique-local"], ["fd00::1", "unique-local"], ["fd7a:115c:a1e1::1", "unique-local"],
      ["100.63.255.255", "public or non-local"], ["100.128.0.1", "public or non-local"], ["::ffff:127.0.0.1", "IPv4-mapped"],
      ["my-box.example-tailnet.ts.net", "a hostname"], ["tailscale-host.example", "a hostname"], ["127.1", "a hostname"],
    ];
    for (const [h, why] of denyOff) {
      const r = bindRefusal(h, "off", "") ?? "";
      expect([h, r.includes(why), r.includes("--auth token") || r.includes("all interfaces")]).toEqual([h, true, true]);
    }
    // A hostname is refused even when it resolves to an allowed address (decision: no DNS at bind time).
    expect(bindRefusal("localhost.", "off", "")).toContain("a hostname");
    // Token mode: unchanged 1.7 rules (fixed list or PIAYN_ALLOW_HOST; wildcards never).
    expect(bindRefusal("127.0.0.1", "token", "")).toBeUndefined();
    expect(bindRefusal("100.101.102.103", "token", "")).toBeUndefined();
    expect(bindRefusal("10.0.0.5", "token", "")).toContain("PIAYN_ALLOW_HOST");
    expect(bindRefusal("10.0.0.5", "token", "10.0.0.5")).toBeUndefined();
    expect(bindRefusal("10.0.0.5", "off", "10.0.0.5")).toContain("private LAN"); // PIAYN_ALLOW_HOST cannot open LAN without login
    expect(bindRefusal("0.0.0.0", "token", "")).toContain("binds all interfaces");
    expect(bindRefusal("::", "token", "")).toContain("binds all interfaces");
  });

  test("serve refuses 0.0.0.0 / :: / LAN / public / non-Tailscale / hostnames with auth off (exit != 0, clear reason)", () => {
    const h = join(tmp, "bind-cli");
    for (const [host, why] of [["0.0.0.0", "binds all interfaces"], ["::", "binds all interfaces"], ["192.168.1.10", "private LAN"], ["10.1.2.3", "private LAN"], ["8.8.8.8", "public"], ["100.128.0.1", "public"], ["fd7a:115c:a1e1::1", "unique-local"], ["my-box.example-tailnet.ts.net", "a hostname"]] as const) {
      const r = cli(["serve", "--home", h, "--host", host, "--port", String(PORT)], { PIAYN_STUB: "1" });
      expect([host, r.code !== 0, r.out.includes(why), r.out.includes("    at ")]).toEqual([host, true, true, false]);
    }
    const env = cli(["serve", "--home", h, "--host", "192.168.1.10", "--port", String(PORT)], { PIAYN_STUB: "1", PIAYN_AUTH: "none", PIAYN_ALLOW_HOST: "192.168.1.10" });
    expect([env.code !== 0, env.out.includes("without login (auth off)")]).toEqual([true, true]);
    // token mode with a LAN IP: allowed only through PIAYN_ALLOW_HOST (as in 1.7); without it, refused
    const tok = cli(["serve", "--home", h, "--host", "192.168.1.10", "--port", String(PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect([tok.code !== 0, tok.out.includes("PIAYN_ALLOW_HOST")]).toEqual([true, true]);
  });

  test("auth off: opens without login (no token ever created), no cookie, no lockout; Host/Origin/Content-Type checks", async () => {
    const h = join(tmp, "s18-off");
    const s = await startServer(h, "127.0.0.1");
    try {
      const B = s.base, O = { origin: B };
      expect(existsSync(join(h, "data", "auth.json"))).toBe(false);
      const idx = await fetch(`${B}/`);
      expect(idx.status).toBe(200);
      const me = await fetch(`${B}/api/me`);
      expect([me.status, (await me.json()).auth, me.headers.get("set-cookie")]).toEqual([200, "off", null]);
      const created = await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...O, ...J } });
      expect([created.status, created.headers.get("set-cookie")]).toEqual([201, null]);
      const id = (await created.json()).id;
      const sent = await fetch(`${B}/api/sessions/${id}/messages`, { method: "POST", headers: { ...O, ...J }, body: JSON.stringify({ text: "hello" }) });
      expect(sent.status).toBe(202);
      expect((await fetch(`${B}/api/sessions`)).status).toBe(200);
      expect((await fetch(`${B}/api/login`, { method: "POST", headers: { ...O, ...J }, body: "{}" })).status).toBe(404);
      // no lockout: Bearer headers are ignored with auth off
      const codes: number[] = [];
      for (let i = 0; i < 7; i++) codes.push((await fetch(`${B}/api/sessions`, { headers: { authorization: "Bearer wrong" } })).status);
      expect(codes).toEqual([200, 200, 200, 200, 200, 200, 200]);
      // cross-site: foreign / missing / null Origin on POST -> 403
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { origin: "http://evil.example", ...J } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: J })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { origin: "null", ...J } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions/${id}/abort`, { method: "POST", headers: { origin: `http://127.0.0.1:${PORT + 1}`, ...J } })).status).toBe(403);
      for (const m of ["PUT", "PATCH", "DELETE"]) expect([m, (await fetch(`${B}/api/sessions`, { method: m, headers: J })).status]).toEqual([m, 403]);
      // foreign Origin on GET and SSE -> 403
      expect((await fetch(`${B}/api/sessions`, { headers: { origin: "http://evil.example" } })).status).toBe(403);
      expect((await fetch(`${B}/api/sessions/${id}/events`, { headers: { origin: "http://evil.example" } })).status).toBe(403);
      // form / text POSTs (what an HTML form or a simple CORS request can send) -> 415
      for (const ct of ["application/x-www-form-urlencoded", "multipart/form-data; boundary=x", "text/plain"]) {
        expect([ct, (await fetch(`${B}/api/sessions/${id}/messages`, { method: "POST", headers: { ...O, "content-type": ct }, body: "text=hi" })).status]).toEqual([ct, 415]);
      }
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: O })).status).toBe(415); // no content-type at all
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...O, "content-type": "application/json; charset=utf-8" } })).status).toBe(201);
      // foreign Host (DNS rebinding): GET, SSE, POST, static -> 421 (raw requests: fetch would not let us forge Host reliably)
      const raw = async (lines: string[]) => {
        const sock = await Bun.connect({ hostname: "127.0.0.1", port: PORT, socket: { data(_s, d) { (sock as any).buf += d.toString(); }, open() {}, close() {}, error() {} } }) as any;
        sock.buf = "";
        sock.write(`${lines.join("\r\n")}\r\n\r\n`);
        for (let i = 0; i < 40 && !/^HTTP\/1\.1 \d+/.test(sock.buf); i++) await Bun.sleep(50);
        sock.end();
        return Number(/^HTTP\/1\.1 (\d+)/.exec(sock.buf)?.[1]);
      };
      const evil = `evil.example:${PORT}`;
      expect(await raw(["GET /api/sessions HTTP/1.1", `Host: ${evil}`, "Connection: close"])).toBe(421);
      expect(await raw([`GET /api/sessions/${id}/events HTTP/1.1`, `Host: ${evil}`, "Connection: close"])).toBe(421);
      expect(await raw(["POST /api/sessions HTTP/1.1", `Host: ${evil}`, `Origin: http://${evil}`, "Content-Type: application/json", "Content-Length: 0", "Connection: close"])).toBe(421);
      expect(await raw(["GET / HTTP/1.1", `Host: ${evil}`, "Connection: close"])).toBe(421);
      expect(await raw(["GET /api/me HTTP/1.1", "Host: 127.0.0.1", "Connection: close"])).toBe(421); // wrong port
      expect(await raw(["GET /api/me HTTP/1.1", `Host: localhost:${PORT}`, "Connection: close"])).toBe(200); // loopback bind: localhost ok
      expect(await raw(["GET /api/me HTTP/1.1", `Host: 127.0.0.1:${PORT}`, "Connection: close"])).toBe(200);
      // WebSocket-style upgrade without Origin is state-changing -> 403
      expect(await raw(["GET /api/sessions HTTP/1.1", `Host: 127.0.0.1:${PORT}`, "Upgrade: websocket", "Connection: Upgrade", "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ=="])).toBe(403);
      expect(s.log()).toContain("auth off");
    } finally { await s.stop(); }
  }, 90000);

  test("auth off: --allowed-host / PIAYN_ALLOWED_HOSTS add Host + Origin names; peer address outside loopback/Tailscale -> 403", async () => {
    const host = TS_IP ?? "127.0.0.1";
    const h = join(tmp, "s18-peer");
    const s = await startServer(h, host, ["--allowed-host", "piayn-test.tailnet.ts.net"], { PIAYN_ALLOWED_HOSTS: "other.tailnet.ts.net:9999" });
    try {
      const curl = async (...a: string[]) => {
        const p = Bun.spawn(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}", ...a], { stdout: "pipe" });
        const o = await new Response(p.stdout).text(); await p.exited; return o;
      };
      expect(await curl(`${s.base}/api/me`)).toBe("200");
      expect(await curl("-H", `Host: piayn-test.tailnet.ts.net:${PORT}`, `${s.base}/api/me`)).toBe("200");
      expect(await curl("-H", "Host: other.tailnet.ts.net:9999", `${s.base}/api/me`)).toBe("200");
      expect(await curl("-H", `Host: other.tailnet.ts.net:${PORT}`, `${s.base}/api/me`)).toBe("421");
      expect(await curl("-X", "POST", "-H", `Host: piayn-test.tailnet.ts.net:${PORT}`, "-H", `Origin: http://piayn-test.tailnet.ts.net:${PORT}`, "-H", "content-type: application/json", `${s.base}/api/sessions`)).toBe("201");
      if (TS_IP && OTHER_IP) {
        // the server listens on the Tailscale IP; a local connection sourced from the LAN address arrives with that
        // peer address (as a LAN host routing to 100.x through this box would) and is refused
        expect(await curl("--interface", OTHER_IP, `${s.base}/api/me`)).toBe("403");
        expect(await curl("--interface", OTHER_IP, `${s.base}/`)).toBe("403");
        expect(await curl("--interface", "127.0.0.1", `${s.base}/api/me`)).toBe("200");
        console.log(`peer check: bound ${TS_IP}, peer ${OTHER_IP} -> 403, peer 127.0.0.1 / ${TS_IP} -> 200`);
      } else console.log("peer check: no Tailscale/LAN address on this box; integration part skipped (addrClass unit test covers it)");
    } finally { await s.stop(); }
  }, 60000);

  test("auth off: login-token scan skipped without a stored token; a token stored earlier is still masked", async () => {
    const { Auth, createToken } = await import("../src/auth.ts");
    const { setTokenHashSource, scanExhausted, maskExec: mx } = await import("../src/mask.ts");
    const d = join(tmp, "s18-mask-dir");
    mkdirSync(d, { recursive: true });
    const auth = new Auth(d, 0);
    setTokenHashSource(() => auth.currentTokenHash());
    try {
      const huge = "A".repeat(43 * 200_000); // 8.6 MB base64url run: far past the scan budget when a token exists
      let t = performance.now();
      expect(scanExhausted(huge)).toBe(false); // no stored token: no scan at all, nothing unscanned, nothing refused
      expect(performance.now() - t).toBeLessThan(200);
      const tok = createToken(d);
      expect(scanExhausted(huge)).toBe(true); // a stored token: the fail-closed scan is back
      expect(mx(`x ${tok} y`) === "x [REDACTED] y").toBe(true);
    } finally { setTokenHashSource(undefined); }
    // end to end: a home with a token from an earlier token-mode run, served with auth off
    const h = join(tmp, "s18-mask-home");
    const r = cli(["token", "--home", h]);
    const token = r.out.trim();
    expect([r.code, token.length]).toEqual([0, 43]);
    mkdirSync(join(h, "workspace"), { recursive: true });
    writeFileSync(join(h, "workspace", "tok.txt"), `${token}\n`);
    const s = await startServer(h, "127.0.0.1");
    try {
      const O = { origin: s.base, ...J };
      const id = (await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: O })).json()).id;
      await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: "STUB_BASH:cat tok.txt" }) });
      let st: any = {};
      for (let i = 0; i < 100; i++) { st = await (await fetch(`${s.base}/api/sessions/${id}/state`)).json(); if (!st.busy && st.items?.some((x: any) => x.type === "tool" && x.status === "done")) break; await Bun.sleep(100); }
      const text = JSON.stringify(st);
      expect(st.items.some((x: any) => x.type === "tool" && x.status === "done" && String(x.output).includes("[REDACTED]"))).toBe(true);
      expect(text.includes(token)).toBe(false);
      // and the token does not log anyone in (auth off ignores it; Bearer is not even checked)
      expect((await fetch(`${s.base}/api/login`, { method: "POST", headers: O, body: JSON.stringify({ token }) })).status).toBe(404);
    } finally { await s.stop(); }
    const db = ["piayn.sqlite", "piayn.sqlite-wal"].map((f) => join(h, "data", f)).filter(existsSync).map((f) => readFileSync(f).toString("latin1")).join("");
    expect(db.includes(token)).toBe(false);
  }, 60000);

  test("--auth token: login required, cookie, Origin required even with Bearer, 429 lockout, rotation (as before)", async () => {
    const h = join(tmp, "s18-token");
    const noTok = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", String(PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect([noTok.code !== 0, noTok.out.includes("no login token yet")]).toEqual([true, true]);
    const T = cli(["token", "--home", h]).out.trim();
    const s = await startServer(h, "127.0.0.1", ["--auth", "token"], { PIAYN_RATE_WINDOW_MS: "3000" });
    try {
      const B = s.base, O = { origin: B, ...J };
      expect((await fetch(`${B}/`)).status).toBe(200); // static UI (login screen) is public
      expect((await fetch(`${B}/api/me`)).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`)).status).toBe(401);
      expect((await fetch(`${B}/api/sessions/1/events`)).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: O })).status).toBe(401);
      expect((await fetch(`${B}/api/login`, { method: "POST", headers: { origin: "http://evil.example", ...J }, body: JSON.stringify({ token: T }) })).status).toBe(403);
      const login = await fetch(`${B}/api/login`, { method: "POST", headers: O, body: JSON.stringify({ token: T }) });
      const sc = login.headers.get("set-cookie") ?? "";
      expect([login.status, sc.includes("HttpOnly"), sc.includes("SameSite=Strict")]).toEqual([200, true, true]);
      const ck = sc.split(";")[0];
      const me = await fetch(`${B}/api/me`, { headers: { cookie: ck } });
      expect([me.status, (await me.json()).auth]).toEqual([200, "token"]);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { cookie: ck, ...O } })).status).toBe(201);
      const bearer = { authorization: `Bearer ${T}` };
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...bearer, ...J } })).status).toBe(403); // 1.8: Origin always required
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...bearer, ...O } })).status).toBe(201);
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { cookie: ck, origin: B, "content-type": "application/x-www-form-urlencoded" }, body: "a=b" })).status).toBe(415);
      // lockout: 5 wrong Bearer -> 401 x5, then 429; even the right token 429; cookie unaffected
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await fetch(`${B}/api/sessions`, { headers: { authorization: "Bearer wrong-token" } })).status);
      expect(codes).toEqual([401, 401, 401, 401, 401, 429]);
      expect((await fetch(`${B}/api/sessions`, { headers: bearer })).status).toBe(429);
      expect((await fetch(`${B}/api/login`, { method: "POST", headers: O, body: JSON.stringify({ token: T }) })).status).toBe(429);
      expect((await fetch(`${B}/api/sessions`, { headers: { cookie: ck } })).status).toBe(200);
      await Bun.sleep(3300);
      expect((await fetch(`${B}/api/sessions`, { headers: bearer })).status).toBe(200);
      // rotation: the old token and cookie stop working at once, the new token works
      const T2 = cli(["token", "--home", h]).out.trim();
      await Bun.sleep(300);
      expect((await fetch(`${B}/api/sessions`, { headers: bearer })).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`, { headers: { cookie: ck } })).status).toBe(401);
      expect((await fetch(`${B}/api/sessions`, { headers: { authorization: `Bearer ${T2}` } })).status).toBe(200);
      // logout needs JSON + Origin too
      expect((await fetch(`${B}/api/logout`, { method: "POST", headers: { cookie: ck, origin: B } })).status).toBe(415);
      expect(s.log()).toContain("auth token");
    } finally { await s.stop(); }
  }, 90000);
});
