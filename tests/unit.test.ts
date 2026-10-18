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
// only PIAYN_TEST_NET (selects the network tests), PIAYN_TEST_PORT (server port) and PIAYN_BWRAP (where bwrap lives)
// are taken from the caller.
for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_TEST_NET" && k !== "PIAYN_TEST_PORT" && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
// Unique fractional suffix for marker sleeps ("sleep 71.0427") so concurrent test runs never count each other's.
const TAG = String(Math.floor(Math.random() * 9000) + 1000);
const BUN = process.execPath;
// Port for every test that starts (or tries to start) a server: PIAYN_TEST_PORT if set, else a free loopback port
// picked once (bind port 0, read it, close). No hardcoded port: a busy fixed port made runs fail at random.
function pickFreePort(): number {
  const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
  const p = l.port;
  l.stop(true);
  return p;
}
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || pickFreePort();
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
    const r = cli(["serve", "--home", h, "--port", String(TEST_PORT)]);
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
    for (const hidden of [JWT_SAMPLE, "AKIAIOSFODNN7EXAMPLE", "ghp_xxxxxxxxxxxx", "sk-proj-testfixture"]) expect(shown).not.toContain(hidden);
    expect(shown).toContain("MIIBVAIBADANBgkqhkiG9w0"); // 1.9: PEM private-key blocks are no longer display-masked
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
  // Code that the display level leaves alone (2.0a: there is no key=value guessing at all any more).
  const displayKept = ["const token = getToken();", "config.apiKey = loadKey();", "def check(password=default_password):",
    "apiKey: process.env.OPENAI_API_KEY,", "max_tokens = 4096", "export GITHUB_TOKEN=$GH_TOKEN", "const password = form.password.value;",
    "authorization = buildHeader(user)", "if (pwd === confirmPwd) save();", "TOKEN_TTL=3600", "const author = getAuthor();"];
  test("display level no longer swallows code punctuation", () => {
    for (const t of displayKept) expect(maskAll(t)).toBe(t);
    expect(maskAll("export PASSWORD=hunter22x")).toBe("export PASSWORD=hunter22x"); // 2.0a: no name-based guessing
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
  test("display level additionally masks Bearer credentials (but no key=value guessing)", () => {
    expect(maskAll('const token = "hunter2hunter2";')).toBe('const token = "hunter2hunter2";');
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
    const r6 = cli(["serve", "--home", join(tmp, "wild6"), "--host", "::ffff:0:0", "--port", String(TEST_PORT)]);
    expect(r6.code).not.toBe(0);
    expect(r6.out).toContain("binds all interfaces");
    const r = cli(["serve", "--home", join(tmp, "wild"), "--host", "10.1.2.3", "--port", String(TEST_PORT), "--auth", "token"], { PIAYN_ALLOW_HOST: "0.0.0.0" });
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
  test("PWD/OLDPWD and db_password=... are shown as is (2.0a: no key=value guessing)", () => {
    expect(maskAll("PWD=/home/x/ws OLDPWD=/tmp")).toBe("PWD=/home/x/ws OLDPWD=/tmp");
    expect(maskAll("db_password=hunter2xyz")).toBe("db_password=hunter2xyz");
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
    const out = maskAll("a my-exact-secret-value-123 b OPENAI_API_KEY=abcdef123456 Authorization: Bearer abcdefghijklmnopq sk-ant-api03-abcdefghijklmnopqrstu");
    expect(out).not.toContain("my-exact-secret-value-123");
    expect(out).toContain("OPENAI_API_KEY=abcdef123456"); // 2.0a: a name alone never masks a value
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
  test("F1: EVERY display regex stays under 1 s on every 1 MiB worst case; maskAll too", async () => {
    const { DISPLAY_REGEXES } = await import("../src/mask.ts");
    const MiB = 1024 * 1024;
    const inputs = worstInputs(MiB);
    const worst: Record<string, [number, string]> = {};
    const note = (name: string, ms: number, label: string) => { if (!worst[name] || ms > worst[name][0]) worst[name] = [ms, label]; };
    const fns: Array<[string, (s: string) => unknown]> = [...Object.entries(DISPLAY_REGEXES).map(([k, re]) => [k, (s: string) => s.replace(re, "x")] as [string, (s: string) => unknown]), ["maskAll", (s: string) => maskAll(s)]];
    expect(Object.keys(DISPLAY_REGEXES).sort()).toEqual(["AIza", "AKIA", "BEARER", "JWT", "URL_SECRET", "URL_USERINFO", "gh", "github_pat", "glpat", "sk", "sk-ant", "xox"].sort());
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
  test("F1: JWTs are still masked where they start a token (text start, after space, =, :, quote, \\n escape)", async () => {
    const { maskSecrets } = await import("../src/mask.ts");
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.c2lnbmF0dXJlLXNpZ25hdHVyZQ";
    for (const ctx of [`${jwt}`, `a ${jwt} b`, `token=${jwt}`, `"jwt":"${jwt}"`, `Authorization: ${jwt}`, `line\\n${jwt}`, `(${jwt})`]) expect(maskSecrets(ctx).text).not.toContain("eyJhbGciOiJIUzI1NiJ9");
    expect(maskSecrets(`x-${jwt}`).text).toContain("eyJhbGciOiJIUzI1NiJ9"); // inside a longer run: not a JWT start (documented)
  });
  test("2.0a: no key=value guessing on display; vendor keys, Bearer, URL passwords, JWTs and known secrets are still masked", async () => {
    const { maskSecrets } = await import("../src/mask.ts");
    const asIs = [
      'fetch("/api/me", { credentials: "same-origin" })', 'credentials: "same-origin"', "password = hunter2-like-value",
      "--password=hunter2xyz", "run --db-password hunter2 --api-key=abcdef123456", "9x_token: abcdef12",
      "cfg.db.password = 'sekrit-value'", `${"long_name_".repeat(30)}token=abc123xyz`, '"client_secret": "not-a-vendor-shape-123"',
      "max_tokens=4096", "author: someone-else", "const token = getToken();",
    ];
    for (const t of asIs) { expect(maskSecrets(t).text).toBe(t); expect(maskAll(t)).toBe(t); }
    registerSecret("known-secret-value-2a-778899");
    const jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U";
    const masked: Array<[string, string]> = [
      [`key sk-ant-api03-${"A".repeat(30)}`, "AAAAAAAAAA"], [`ghp_${"b".repeat(36)}`, "bbbbbbbbbb"], [`AKIA${"C".repeat(16)}`, "CCCCCCCCCC"],
      ["Authorization: Bearer abcdefghijklmnopqrstu", "abcdefghijklmnopqrstu"], ["https://user:hunter2pass@db.example/x", "hunter2pass"],
      [`token=${jwt}`, "eyJhbGciOiJIUzI1NiJ9"], ["value known-secret-value-2a-778899 here", "known-secret-value-2a-778899"],
    ];
    for (const [t, leak] of masked) { const out = maskAll(t); expect(out).toContain("[REDACTED]"); expect(out).not.toContain(leak); }
    // the execution path is unchanged: only the known secret is masked, everything else verbatim
    expect(maskExec('credentials: "same-origin" known-secret-value-2a-778899')).toBe('credentials: "same-origin" [REDACTED]');
  });
  test("2.0c: vendor rules match real key shapes only: package names / hyphen-joined words stay visible, fake keys masked", () => {
    const shown = [
      "npm i sk-slider-component-for-react-native", "pip install sk-learn-utils-extra-tools", "sk-ant-design-system-icons-pack",
      "sk-admin-dashboard-components-lib", "github_pat_token_expiry_warning_message_text", "xoxb-my-slack-bot-name-here",
      'const KEY_PREFIX = "sk-ant-";', "ANTHROPIC_API_KEY=sk-ant-xxxxxxxxxxxxxxxxxxxxxxxx", ".sk-folding-cube-animation-wrapper { display: grid; }",
    ];
    for (const t of shown) expect(maskAll(t)).toBe(t);
    // fakes are assembled at runtime (no key-shaped literal in the repo); deterministic pseudo-random payloads
    const AL = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const r = (n: number, al = AL, seed = 7) => Array.from({ length: n }, (_, i) => al[(i * seed + 3 + (i % 5) * 11) % al.length]).join("");
    const fakes = [
      ["sk", "ant", "api03", r(93, AL + "-_")].join("-"), ["sk", "ant", "admin01", r(40)].join("-"), `sk-${r(48)}`,
      `sk-proj-${r(60)}_${r(40, AL, 5)}-${r(30, AL, 3)}`, `sk-svcacct-${r(64)}`, `sk-admin-${r(64)}`, ["github", "pat", r(22), r(59)].join("_"),
      ["xoxb", "1".repeat(11), "2".repeat(12), r(24)].join("-"), `gh${"p"}_${r(36)}`, `AKIA${r(16, "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789")}`, `AIza${r(35)}`, `glpat-${r(20)}`,
    ];
    for (const f of fakes) { const out = maskAll(`key ${f} end`); expect(out).toBe("key [REDACTED] end"); }
    // a fake key glued after hyphenated words in one run is still masked (the whole run)
    expect(maskAll(`sk-learn-utils-${r(30)}`)).toBe("[REDACTED]");
    // the execution level never applies vendor rules
    for (const f of fakes) expect(maskExec(f)).toBe(f);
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
    const r = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", String(TEST_PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect(r.code).not.toBe(0);
    expect(r.out).toContain("auth.json exists but cannot be used");
    expect(r.out).not.toContain("no login token yet");
    rmSync(join(h, "data", "auth.json"));
    const r2 = cli(["serve", "--home", h, "--host", "127.0.0.1", "--port", String(TEST_PORT), "--auth", "token"], { PIAYN_STUB: "1" });
    expect(r2.out).toContain("no login token yet");
  }, 30000);
  test("S4: StreamingPrefix (incremental) equals maskedStreamingPrefix at every step, and is linear", async () => {
    const { StreamingPrefix, maskedStreamingPrefix } = await import("../src/mask.ts");
    registerSecret("incremental-secret-13579-abc");
    const text = `${"w ".repeat(100)}one incremental-secret-13579-abc two\n{"type": "service_account", "private_key_id": "0123abcd", "client_email": "x@example.iam"}\n${"z y ".repeat(200)}incremental-secret-13579-abc end ${"q ".repeat(100)}`;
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

describe("Stage 1.6 review 3 (whitespace secrets in streams)", () => {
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

describe("Stage 1.9 (PEM private-key display masking removed; streams hold only for known secrets and the token)", () => {
  test("PEM blocks are shown as they are (display and execution); known secrets inside them are still masked", async () => {
    const { maskAll, maskExec, registerSecret: reg } = await import("../src/mask.ts");
    const D = "-----", K = "PRIVATE KEY"; // headers built from parts
    const body = Array.from({ length: 6 }, (_, i) => `MIIEvQIBADANBgkqhkiG9w0BAQEFAASC${String(i).repeat(32)}`);
    const pem = [`${D}BEGIN ${K}${D}`, ...body, `${D}END ${K}${D}`].join("\n");
    expect(maskAll(pem)).toBe(pem);
    expect(maskExec(pem)).toBe(pem);
    expect(maskAll(`x ${body.join("\n")}\n${D}END ${K}${D}`)).toContain(body[2]!); // orphan bodies too
    reg("pem-embedded-known-secret-0042");
    expect(maskAll(`${pem}\npem-embedded-known-secret-0042`)).toBe(`${pem}\n[REDACTED]`);
    expect(maskExec(`${body[0]} pem-embedded-known-secret-0042`)).toBe(`${body[0]} [REDACTED]`);
    // the 1 MiB display cut keeps known-secret and base64url-run rules only (no PEM handling)
    const long = `${"a ".repeat(600_000)}${pem}`;
    expect(maskAll(long)).toContain("more characters not shown");
  });

  test("256 MiB of key-like output (lines, no END) and 64 MiB without whitespace: held <= 64 KiB + chunk, output flows from the start, RSS bounded", async () => {
    const { maskExec, setTokenHashSource, STREAM_HOLD_MAX, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    setTokenHashSource(undefined); // auth off without a stored token: no hash scan (exact known secrets only)
    expect(STREAM_HOLD_MAX).toBe(64 * 1024);
    const line = `${randomBytesHex(24)}${"QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo"}\n`; // 84-char body-like line
    const report: string[] = [];
    for (const [label, unit, total, chunk] of [["lines", line, 256 << 20, 64 << 10], ["no whitespace", "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVo", 64 << 20, 64 << 10], ["lines, 4 KiB chunks", line, 32 << 20, 4096]] as const) {
      Bun.gc(true);
      const rss0 = process.memoryUsage().rss;
      const piece = unit.repeat(Math.ceil(chunk / unit.length) + 1);
      let out = 0, maxHeld = 0, firstAt = -1, fed = 0, maxRss = rss0;
      const t = performance.now();
      const sm = new StreamMasker((x) => { out += x.length; }, maskExec);
      for (let off = 0; fed < total; off = (off + chunk) % unit.length) {
        const c = piece.slice(off % unit.length, off % unit.length + chunk);
        sm.push(c); fed += c.length;
        maxHeld = Math.max(maxHeld, sm.held);
        if (firstAt < 0 && out > 0) firstAt = fed;
        if ((fed & ((16 << 20) - 1)) < chunk) maxRss = Math.max(maxRss, process.memoryUsage().rss);
      }
      sm.flush();
      const ms = performance.now() - t;
      const grow = Math.round((maxRss - rss0) / (1 << 20));
      report.push(`${label}: ${total >> 20} MiB in ${ms.toFixed(0)}ms, held <= ${maxHeld}, first output after ${firstAt} bytes, RSS +${grow} MiB`);
      expect(out).toBe(fed);
      expect(maxHeld).toBeLessThanOrEqual(STREAM_HOLD_MAX + chunk);
      expect(firstAt).toBeLessThanOrEqual(STREAM_HOLD_MAX + 2 * chunk);
      expect(grow).toBeLessThan(150);
    }
    // StreamingPrefix (model text) on the same key-like lines: never revised, progresses, holds ~128 characters
    const text = line.repeat(Math.ceil((512 << 10) / line.length));
    const sp = new StreamingPrefix(maskExec);
    let prev = "";
    for (let i = 4096; i <= text.length; i += 4096) { const cur = sp.get(text.slice(0, i)); expect(cur.startsWith(prev)).toBe(true); prev = cur; }
    expect(sp.held).toBeLessThanOrEqual(128 + line.length);
    console.log(`1.9 streams: ${report.join("; ")}`);
  }, 180000);

  test("1 MiB of prose in 64-character chunks streams in < 1 s (StreamMasker and StreamingPrefix, exec and display masks)", async () => {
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
      expect(a).toBeLessThan(1000);
      expect(b).toBeLessThan(1000);
    }
    console.log(`1.9 1 MiB prose, 64-char steps: ${out.join("; ")}`);
  }, 60000);

  test("live display = final display (summarize no longer hides trailing base64 runs while live)", async () => {
    const { summarize } = await import("../src/agent.ts");
    const b64 = "QUJDREVGR0hJSktMTU5PUFFSU1RVVldYWVphYmNkZWZnaGlqa2xtbm9wcXJzdHV2d3h5ejAxMjM0NTY3ODk=";
    const live = { entries: [{ kind: "pi.assistant", model: [{ content: [{ type: "toolCall", id: "c1", name: "bash", arguments: { command: "base64 x" } }] }] }], docs: { "pi.live": { run: {}, generation: { message: { content: [{ type: "text", text: `here:\n${b64}` }] } }, tools: [{ callId: "c1", status: "running", output: `out\n${b64}` }] } } };
    const s = summarize(live);
    expect(s.items.find((x: any) => x.type === "tool").output).toBe(`out\n${b64}`);
    expect(s.items.find((x: any) => x.type === "assistant").text).toBe(`here:\n${b64}`);
  });
});
const randomBytesHex = (n: number) => require("node:crypto").randomBytes(n).toString("hex").slice(0, n * 2);

describe("Stage 1.8 (auth off by default; bind/peer/Host/Origin/Content-Type checks; --auth token keeps login)", () => {
  const PORT = TEST_PORT; // the only port these server tests listen on (one server at a time)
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
      expect((await fetch(`${B}/api/sessions`, { method: "POST", headers: { ...bearer, ...J } })).status).toBe(403); // 1.8 (and 1.9b): Origin always required
      // 1.9b: R1(a) reverted: a valid Bearer never replaces the Origin check (foreign Origin -> 403 even on GET)
      expect((await fetch(`${B}/api/sessions`, { headers: { ...bearer, origin: "http://evil.example" } })).status).toBe(403);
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
  // ---- Stage 1.9a ---------------------------------------------------------------------------------------------------
  const rawReq = async (port: number, payload: string) => {
    const sock = await Bun.connect({ hostname: "127.0.0.1", port, socket: { data(_s, d) { (sock as any).buf += d.toString(); }, open() {}, close() {}, error() {} } }) as any;
    sock.buf = "";
    sock.write(payload);
    for (let i = 0; i < 40 && !/^HTTP\/1\.[01] \d+/.test(sock.buf); i++) await Bun.sleep(50);
    sock.end();
    return Number(/^HTTP\/1\.[01] (\d+)/.exec(sock.buf)?.[1]);
  };

  test("1.9a R2: missing/empty Host -> 400 (or 421), never 500; checked before the URL is parsed", async () => {
    const h = join(tmp, "s19a-tok-fwd");
    const T = cli(["token", "--home", h]).out.trim();
    const s = await startServer(h, "127.0.0.1", ["--auth", "token"]);
    try {
      const bearer = { authorization: `Bearer ${T}` };
      expect((await fetch(`${s.base}/api/me`, { headers: bearer })).status).toBe(200);
      for (const payload of [
        "GET /api/me HTTP/1.0\r\n\r\n",
        "GET / HTTP/1.0\r\n\r\n",
        "GET /api/me HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n",
        "GET /api/me HTTP/1.1\r\nHost:   \r\nConnection: close\r\n\r\n",
        "GET /api/me HTTP/1.1\r\nConnection: close\r\n\r\n",
        "GET http://evil.example/api/me HTTP/1.1\r\nHost:\r\nConnection: close\r\n\r\n",
      ]) {
        const c = await rawReq(PORT, payload);
        expect([JSON.stringify(payload), [400, 421].includes(c)]).toEqual([JSON.stringify(payload), true]);
      }
      expect(s.log()).not.toContain("request error");
    } finally { await s.stop(); }
  }, 60000);

  test("1.9a R3: --host with whitespace or a zone id is refused cleanly at startup in both modes (no crash)", async () => {
    const { bindRefusal } = await import("../src/server.ts");
    const bad: Array<[string, string]> = [
      [" 127.0.0.1", "whitespace"], ["127.0.0.1 ", "whitespace"], ["127.0.0.1\t", "whitespace"], ["127.0.0.\n1", "whitespace"], ["local host", "whitespace"],
      ["fe80::1%lo", "zone"], ["::1%lo", "zone"], ["[::1%25lo]", "zone"], ["100.101.102.103%tailscale0", "zone"],
    ];
    for (const [h, why] of bad) for (const mode of ["off", "token"] as const) {
      const r = bindRefusal(h, mode, "") ?? "";
      expect([h, mode, r.startsWith("refusing to bind"), r.includes(why) || r.includes("all interfaces")]).toEqual([h, mode, true, true]);
    }
    for (const [host, mode] of [["::1%lo", "token"], ["127.0.0.1 ", "off"], ["fe80::1%lo", "off"]] as const) {
      const r = cli(["serve", "--home", join(tmp, "s19a-r3"), "--host", host, "--port", String(PORT), "--auth", mode], { PIAYN_STUB: "1" });
      expect([host, r.code === 1, r.out.includes("refusing to bind"), r.out.includes("    at ")]).toEqual([host, true, true, false]);
    }
  }, 30000);
});

// ---------------------------------------------------------------------------------------------------------------------
// Stage 2.0 web UI: public/lib.js (keyed #log updates, markdown, relative time) under a tiny fake DOM (no browser).
class FakeNode {
  parentNode: FakeNode | null = null;
  childNodes: FakeNode[] = [];
  constructor(public nodeName: string, public data = "") {}
  get children() { return this.childNodes.filter((c) => c.nodeName !== "#text"); }
  get firstChild() { return this.childNodes[0] ?? null; }
  get nextSibling() { const p = this.parentNode; return p ? p.childNodes[p.childNodes.indexOf(this) + 1] ?? null : null; }
  insertBefore(n: FakeNode, ref: FakeNode | null) {
    n.remove();
    const i = ref ? this.childNodes.indexOf(ref) : -1;
    if (i < 0) this.childNodes.push(n); else this.childNodes.splice(i, 0, n);
    n.parentNode = this;
    return n;
  }
  appendChild(n: FakeNode) { return this.insertBefore(n, null); }
  append(...ns: (FakeNode | string)[]) { for (const n of ns) this.appendChild(typeof n === "string" ? new FakeNode("#text", n) : n); }
  replaceChildren(...ns: (FakeNode | string)[]) { for (const c of [...this.childNodes]) c.remove(); this.append(...ns); }
  remove() { if (this.parentNode) { this.parentNode.childNodes.splice(this.parentNode.childNodes.indexOf(this), 1); this.parentNode = null; } }
  get textContent(): string { return this.nodeName === "#text" ? this.data : this.childNodes.map((c) => c.textContent).join(""); }
  set textContent(v: string) { if (this.nodeName === "#text") this.data = v; else this.replaceChildren(String(v)); }
}
class FakeEl extends FakeNode {
  attrs: Record<string, string> = {};
  dataset: Record<string, string> = {};
  className = "";
  [k: string]: any;
  setAttribute(k: string, v: string) { this.attrs[k] = String(v); }
  getAttribute(k: string) { return this.attrs[k] ?? null; }
  addEventListener() {}
}
const fakeDoc = {
  createElement: (t: string) => new FakeEl(t.toUpperCase()),
  createElementNS: (_ns: string, t: string) => new FakeEl(t),
  createTextNode: (s: string) => new FakeNode("#text", s),
  createDocumentFragment: () => new FakeEl("#fragment"),
};
/** Serializes a fake tree to compact HTML-like text for assertions (text escaped, so markup in text stays visible). */
const ser = (n: FakeNode): string => {
  if (n.nodeName === "#text") return n.data.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  const e = n as FakeEl;
  const attrs = Object.entries(e.attrs).map(([k, v]) => ` ${k}="${v}"`).join("") + (e.className ? ` class="${e.className}"` : "");
  return `<${e.nodeName.toLowerCase()}${attrs}>${e.childNodes.map(ser).join("")}</${e.nodeName.toLowerCase()}>`;
};
require("../public/lib.js");
const UI = (globalThis as any).PiaynLib;

describe("Stage 2.0 UI (public/lib.js)", () => {
  test("itemKeys: tool ids anchor the keys; a live answer keeps its key when stored; window slides keep tool-anchored keys", () => {
    const live = [{ type: "user", text: "hi" }, { type: "tool", id: "a", name: "bash" }, { type: "thinking", text: "x", live: true }, { type: "assistant", text: "par", live: true }];
    const done = [{ type: "user", text: "hi" }, { type: "tool", id: "a", name: "bash" }, { type: "thinking", text: "x" }, { type: "assistant", text: "partial and more" }, { type: "user", text: "next", queued: true }];
    expect(UI.itemKeys(live)).toEqual(["s/0:user", "t:a", "t:a/0:thinking", "t:a/1:assistant"]);
    expect(UI.itemKeys(done)).toEqual(["s/0:user", "t:a", "t:a/0:thinking", "t:a/1:assistant", "q:0"]);
    expect(UI.itemKeys(done.slice(1)).slice(0, 3)).toEqual(["t:a", "t:a/0:thinking", "t:a/1:assistant"]); // first item dropped by the 400 window
    const dup = UI.itemKeys([{ type: "tool", id: "a" }, { type: "tool", id: "a" }]);
    expect(new Set(dup).size).toBe(2);
  });

  test("reconcile: only changed items are updated, unchanged nodes are the same objects, removals and order handled", () => {
    const parent = fakeDoc.createElement("section");
    let made = 0, updated = 0;
    const make = (it: any) => { made++; const n = fakeDoc.createElement("div"); n.textContent = it.text ?? ""; return n; };
    const update = (n: any, it: any) => { updated++; n.textContent = it.text ?? ""; };
    const run = (items: any[]) => UI.reconcile(parent, UI.itemKeys(items), items, items.map((i) => JSON.stringify(i)), make, update);
    const a = [{ type: "user", text: "q1" }, { type: "assistant", text: "a", live: true }];
    expect(run(a)).toMatchObject({ created: 2, updated: 0, removed: 0 });
    const first = parent.children[0];
    const second = parent.children[1];
    // streaming: only the live answer changes
    expect(run([a[0], { type: "assistant", text: "ab", live: true }])).toMatchObject({ created: 0, updated: 1, kept: 1, placed: 0 });
    expect(parent.children[0]).toBe(first);
    expect(parent.children[1]).toBe(second);
    expect(parent.textContent).toBe("q1ab");
    // identical state again: nothing touched
    expect(run([a[0], { type: "assistant", text: "ab", live: true }])).toMatchObject({ created: 0, updated: 0, kept: 2, placed: 0 });
    // tool appended, then the queued input disappears and becomes a real user item
    const b = [a[0], { type: "assistant", text: "ab" }, { type: "tool", id: "t1", name: "bash", status: "running" }, { type: "user", text: "more", queued: true }];
    expect(run(b)).toMatchObject({ created: 2, updated: 1 });
    const c = [a[0], { type: "assistant", text: "ab" }, { type: "tool", id: "t1", name: "bash", status: "done" }, { type: "user", text: "more" }];
    expect(run(c)).toMatchObject({ created: 1, updated: 1, removed: 1 });
    expect(parent.textContent).toBe("q1abmore");
    expect(parent.children.map((n: any) => n.dataset.key)).toEqual(["s/0:user", "s/1:assistant", "t:t1", "t:t1/0:user"]);
    expect(made).toBe(5);
    expect(updated).toBe(3);
    // switching to an unrelated list replaces everything; stray non-keyed children are dropped
    parent.appendChild(fakeDoc.createElement("p"));
    expect(run([{ type: "note", text: "n" }])).toMatchObject({ created: 1, removed: 4 });
    expect(parent.children.length).toBe(1);
  });
  test("tool cards: line diff, edit/write hunks with +/- counts, summary rows, collapsed when completed / expanded on failure", () => {
    expect(UI.lineDiff("a\nb\nc", "a\nB\nc")).toEqual([{ t: "ctx", s: "a" }, { t: "del", s: "b" }, { t: "add", s: "B" }, { t: "ctx", s: "c" }]);
    expect(UI.lineDiff("x", "x")).toEqual([{ t: "ctx", s: "x" }]);
    expect(UI.lineDiff("", "new")).toEqual([{ t: "del", s: "" }, { t: "add", s: "new" }]);
    const edit = { type: "tool", id: "e", name: "edit", status: "done", args: { path: "src/a.ts", edits: [{ oldText: "a\nb", newText: "a\nc\nd" }, { oldText: "z", newText: "y" }] } };
    const hunks = UI.toolHunks("edit", edit.args);
    expect(hunks.map((h: any) => [h.header, h.add, h.del])).toEqual([["변경 1/2", 2, 1], ["변경 2/2", 1, 1]]);
    expect(UI.toolHunks("edit", { path: "p", oldText: "q", newText: "r" })).toHaveLength(1); // single-replacement form
    expect(UI.toolSummary(edit)).toMatchObject({ icon: "pencil", verb: "수정", target: "src/a.ts", count: { add: 3, del: 2 }, badge: "", statusIcon: "check" });
    const big = UI.toolHunks("write", { path: "f", content: Array.from({ length: 450 }, (_, i) => `l${i}`).join("\n") + "\n" });
    expect([big[0].lines.length, big[0].more, big[0].add, big[0].lines.every((l: any) => l.t === "add")]).toEqual([400, 50, 450, true]);
    expect(UI.toolSummary({ name: "bash", status: "error", args: { command: "bun test\n  && echo ok" } })).toMatchObject({ target: "$ bun test ⏎ && echo ok", badge: "실패", tone: "danger", statusIcon: "alert", count: null });
    expect(UI.toolSummary({ name: "read", status: "running", args: { path: "x", offset: 60, limit: 16 } })).toMatchObject({ chip: "L60–75", statusIcon: "loader" });
    expect(UI.toolSummary({ name: "grep", status: "interrupted", args: { q: 1 } })).toMatchObject({ icon: "wrench", verb: "grep", target: '{"q":1}', badge: "중단됨" });
    expect(["pending", "running", "done", "error", "interrupted", "aborted"].map((s) => UI.toolOpen(s))).toEqual([false, true, false, true, true, false]);
  });
  test("markdown: DOM nodes only (no HTML parsing), blocks, inline formatting, safe links, masked text literal", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md("Hello **bold** and *it* and _em_ and ~~old~~ and `a<b>`")).toBe('<p>Hello <strong>bold</strong> and <em>it</em> and <em>em</em> and <del>old</del> and <code>a&lt;b></code></p>');
    // model text that looks like HTML stays text (escaped in this serializer = it is a text node, not an element)
    expect(md('<img src=x onerror="alert(1)"> <script>alert(1)</script>')).toBe('<p>&lt;img src=x onerror="alert(1)"> &lt;script>alert(1)&lt;/script></p>');
    expect(md("# Title\n## Sub *x*\n###### six")).toBe("<h1>Title</h1><h2>Sub <em>x</em></h2><h6>six</h6>");
    expect(md("#hashtag is not a heading")).toBe("<p>#hashtag is not a heading</p>");
    expect(md("line one\nline two\n\nnext para")).toBe("<p>line one<br></br>line two</p><p>next para</p>");
    expect(md("- a\n- **b**\n  - nested\n- c")).toBe("<ul><li>a</li><li><strong>b</strong><ul><li>nested</li></ul></li><li>c</li></ul>");
    expect(md("3. three\n4. four")).toBe('<ol start="3"><li>three</li><li>four</li></ol>');
    expect(md("> quoted **x**\n> more\n\nafter")).toBe("<blockquote><p>quoted <strong>x</strong><br></br>more</p></blockquote><p>after</p>");
    expect(md("---")).toBe("<hr></hr>");
    // fenced code: language, copy button, content verbatim (markdown inside is not interpreted)
    const code = md("```ts\nconst a = **1** < 2;\n<b>x</b>\n```\nafter");
    expect(code).toContain('<span class="cb-lang">ts</span>');
    expect(code).toContain('class="cb-copy"');
    expect(code).toContain("<pre><code>const a = **1** &lt; 2;\n&lt;b>x&lt;/b></code></pre>");
    expect(code.endsWith("<p>after</p>")).toBe(true);
    // unclosed fence while streaming runs to the end; its source key changes once it is closed (block gets replaced)
    const open = UI.renderMarkdown(fakeDoc, "```\nabc");
    const closed = UI.renderMarkdown(fakeDoc, "```\nabc\n```");
    expect([open.length, open[0].textContent.endsWith("abc"), open[0].__src === closed[0].__src]).toEqual([1, true, false]);
    // links: http/https only, target=_blank, rel=noopener noreferrer; anything else stays literal text
    expect(md("[docs](https://example.com/a?b=1)")).toBe('<p><a href="https://example.com/a?b=1" target="_blank" rel="noopener noreferrer">docs</a></p>');
    expect(md("[x](javascript:alert(1)) [y](data:text/html,hi) [z](/relative)")).toBe("<p>[x](javascript:alert(1)) [y](data:text/html,hi) [z](/relative)</p>");
    expect(md("see https://example.com/path_(x)). and <http://a.example/>")).toBe('<p>see <a href="https://example.com/path_(x)" target="_blank" rel="noopener noreferrer">https://example.com/path_(x)</a>). and <a href="http://a.example/" target="_blank" rel="noopener noreferrer">http://a.example/</a></p>');
    expect(UI.safeHref("https://ok.example/x")).toBe("https://ok.example/x");
    expect([UI.safeHref("javascript:alert(1)"), UI.safeHref("https://a b"), UI.safeHref("ftp://x")]).toEqual([undefined, undefined, undefined]);
    // display-masked secrets and identifiers survive as-is
    expect(md("key: [REDACTED] and [REDACTED](not-a-url) and snake_case_name and 2 * 3 * 4")).toBe("<p>key: [REDACTED] and [REDACTED](not-a-url) and snake_case_name and 2 * 3 * 4</p>");
    expect(md("\\*not em\\* and `[REDACTED]`")).toBe("<p>*not em* and <code>[REDACTED]</code></p>");
    // pathological input stays fast (bounded closer search)
    const t0 = performance.now();
    UI.renderMarkdown(fakeDoc, "*a _b ~~c `d [e ".repeat(20000));
    expect(performance.now() - t0).toBeLessThan(3000);
  });
  test("public/*.js never parse HTML strings; index.html loads only same-origin assets and has viewport-fit=cover", () => {
    for (const f of ["app.js", "lib.js", "theme.js"]) expect(readFileSync(join(ROOT, "public", f), "utf8")).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    const html = readFileSync(join(ROOT, "public/index.html"), "utf8");
    expect(html).toContain("viewport-fit=cover");
    expect(html).not.toMatch(/https?:\/\//);
    expect([...html.matchAll(/(?:src|href)="([^"]*)"/g)].map((m) => m[1]).filter((u) => !/^(\/|#|\{\{)/.test(u))).toEqual([]);
  });
  test("session list: title fallback, relative time (오늘/어제/date) and day groups in local time, search filter", () => {
    expect([UI.sessionTitle("  fix   the\nbug "), UI.sessionTitle("(untitled)"), UI.sessionTitle(""), UI.sessionTitle(undefined)]).toEqual(["fix the bug", "새 세션", "새 세션", "새 세션"]);
    const now = new Date(2026, 9, 18, 9, 30).getTime(); // local time, so the test holds in any TZ
    const at = (...a: number[]) => new Date(...(a as [number, number, number, number, number])).getTime();
    expect([
      UI.relTime(now - 20_000, now), UI.relTime(now - 5 * 60_000, now), UI.relTime(at(2026, 9, 18, 0, 10), now),
      UI.relTime(at(2026, 9, 17, 23, 20), now), UI.relTime(at(2026, 9, 17, 0, 5), now), UI.relTime(at(2026, 9, 17, 12, 0), now),
      UI.relTime(at(2026, 9, 3, 8, 0), now), UI.relTime(at(2025, 11, 31, 8, 0), now), UI.relTime(0, now),
    ]).toEqual(["방금", "5분 전", "9시간 전", "어제 오후 11:20", "어제 오전 12:05", "어제 오후 12:00", "10월 3일", "2025. 12. 31.", ""]);
    // just after midnight: 23:59 yesterday is "어제", not "N분 전"
    const early = at(2026, 9, 18, 0, 1);
    expect([UI.relTime(at(2026, 9, 17, 23, 59), early), UI.dayGroup(at(2026, 9, 17, 23, 59), early)]).toEqual(["어제 오후 11:59", "어제"]);
    expect([UI.dayGroup(now - 1000, now), UI.dayGroup(at(2026, 9, 17, 1, 0), now), UI.dayGroup(at(2026, 9, 13, 1, 0), now), UI.dayGroup(at(2026, 9, 1, 1, 0), now), UI.dayGroup(0, now)]).toEqual(["오늘", "어제", "지난 7일", "이전", "이전"]);
    const list = [{ id: "1", title: "SSE 재연결 버그" }, { id: "2", title: "README auth" }, { id: "3", title: "" }];
    expect(UI.filterSessions(list, "").map((s: any) => s.id)).toEqual(["1", "2", "3"]);
    expect(UI.filterSessions(list, "readme").map((s: any) => s.id)).toEqual(["2"]);
    expect(UI.filterSessions(list, "sse 버그").map((s: any) => s.id)).toEqual(["1"]);
    expect(UI.filterSessions(list, "새 세션").map((s: any) => s.id)).toEqual(["3"]);
    expect(UI.filterSessions(list, "nothing").length).toBe(0);
  });
  test("2.0b M1: a #id outside the 200-session list is checked via its state: only 404 drops it, errors keep it", async () => {
    const list = [{ id: "5", title: "a" }];
    const calls: string[] = [];
    const fake = (status: number, body: any = {}) => async (u: string) => { calls.push(u); return { status, ok: status >= 200 && status < 300, json: async () => body } as any; };
    expect(await UI.checkSession("5", list, fake(500))).toEqual({ status: "ok" }); // in the list: no request
    expect(calls).toEqual([]);
    const st = { items: [{ type: "user", text: "  오래된   세션 질문 " }, { type: "assistant", text: "x" }] };
    expect(await UI.checkSession("3", list, fake(200, st))).toEqual({ status: "ok", state: st });
    expect(calls).toEqual(["/api/sessions/3/state"]);
    expect(await UI.checkSession("999", list, fake(404))).toEqual({ status: "missing" });
    expect(await UI.checkSession("3", list, fake(401))).toEqual({ status: "login" });
    expect(await UI.checkSession("3", list, fake(503))).toEqual({ status: "error", error: "HTTP 503" });
    expect(await UI.checkSession("3", list, async () => { throw new Error("Failed to fetch"); })).toEqual({ status: "error", error: "Failed to fetch" });
    expect([UI.titleFromState(st), UI.titleFromState({ items: [] }), UI.titleFromState(null)]).toEqual(["오래된 세션 질문", "새 세션", "새 세션"]);
  });
  test("2.0b R1: markdown stays linear on ')' x 80K after a URL and '[' x 400K (each < 500 ms, output correct)", () => {
    const time = (t: string) => { const t0 = performance.now(); const b = UI.renderMarkdown(fakeDoc, t); return [performance.now() - t0, b] as const; };
    const [ms1, b1] = time("see https://example.com/a" + ")".repeat(80000));
    expect(ms1).toBeLessThan(500);
    const a = (b1[0] as FakeEl).childNodes[1] as FakeEl; // "see " then the link (no closing parens in it), then the rest as text
    expect([a.nodeName, a.attrs.href, (b1[0] as FakeNode).textContent.length]).toEqual(["A", "https://example.com/a", 25 + 80000]);
    const [ms2, b2] = time("[".repeat(400000));
    expect(ms2).toBeLessThan(500);
    expect([b2.length, (b2[0] as FakeNode).textContent === "[".repeat(400000)]).toEqual([1, true]);
    const [ms3, b3] = time("[".repeat(200000) + "x](https://e.example/)"); // only the innermost "[x](…)" is a link
    expect(ms3).toBeLessThan(500);
    const p3 = b3[0] as FakeEl, last = p3.childNodes[p3.childNodes.length - 1] as FakeEl;
    expect([p3.textContent === "[".repeat(199999) + "x", last.nodeName, last.attrs.href]).toEqual([true, "A", "https://e.example/"]);
    // balanced / unbalanced parentheses in bare URLs and normal links behave as before
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md("https://en.wikipedia.org/wiki/Foo_(bar)), [a](https://x.example/(y)")).toBe('<p><a href="https://en.wikipedia.org/wiki/Foo_(bar)" target="_blank" rel="noopener noreferrer">https://en.wikipedia.org/wiki/Foo_(bar)</a>), <a href="https://x.example/(y" target="_blank" rel="noopener noreferrer">a</a></p>');
    expect(md("[one](https://a.example/) and [two](https://b.example/x) [no]")).toBe('<p><a href="https://a.example/" target="_blank" rel="noopener noreferrer">one</a> and <a href="https://b.example/x" target="_blank" rel="noopener noreferrer">two</a> [no]</p>');
  });
  test("2.0c: header title follows the session title: list entry, else first message in state, else an earlier title", () => {
    const st = { items: [{ type: "user", text: "titlecheck   first message" }, { type: "assistant", text: "stub reply" }] };
    expect(UI.headerTitle(undefined, { items: [] }, undefined)).toBe("새 세션"); // brand-new session
    expect(UI.headerTitle(undefined, st, undefined)).toBe("titlecheck first message"); // first send, list not refreshed yet
    expect(UI.headerTitle({ id: "7", title: "" }, st, undefined)).toBe("titlecheck first message"); // listed before the first message
    expect(UI.headerTitle({ id: "7", title: "titlecheck first message" }, null, undefined)).toBe("titlecheck first message"); // list refresh
    expect(UI.headerTitle({ id: "7", title: "renamed  title" }, st, "old")).toBe("renamed title"); // the server's title wins
    expect(UI.headerTitle(undefined, null, "오래된 세션 질문")).toBe("오래된 세션 질문"); // outside the 200 list
    expect(UI.headerTitle(undefined, { items: [{ type: "user", text: "queued", queued: true }] }, undefined)).toBe("새 세션");
    // app.js wiring: header is synced from renderSessions() and render(state), not only from openSession()
    const app = require("fs").readFileSync(require("path").join(__dirname, "../public/app.js"), "utf8");
    expect(app).toMatch(/nav\.replaceChildren\(\.\.\.out\);\s*syncHeader\(\);/);
    expect(app).toMatch(/function render\(state\) \{[\s\S]*?syncHeader\(state\);[\s\S]*?\n\}/);
  });
  test("2.0c: GFM tables: alignment, optional outer pipes, escaped \\|, inline markdown, cell count normalization", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(md("| 이름 | 수량 | 가격 | 메모 |\n|---|:---:|---:|:---|\n| **사과** | 3 | `1,000` | [링크](https://a.example/) |\n| 배 | 10 | 2,500 | a \\| b |")).toBe(
      '<div class="table-wrap"><table><thead><tr><th>이름</th><th class="ta-center">수량</th><th class="ta-right">가격</th><th class="ta-left">메모</th></tr></thead>' +
      '<tbody><tr><td><strong>사과</strong></td><td class="ta-center">3</td><td class="ta-right"><code>1,000</code></td><td class="ta-left"><a href="https://a.example/" target="_blank" rel="noopener noreferrer">링크</a></td></tr>' +
      '<tr><td>배</td><td class="ta-center">10</td><td class="ta-right">2,500</td><td class="ta-left">a | b</td></tr></tbody></table></div>');
    // no outer pipes, short / long rows padded / truncated to the header, escaped pipe inside code
    expect(md("a | b\n--- | ---\n1\n1 | 2 | 3\n`x \\| y` | z")).toBe(
      '<div class="table-wrap"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td></td></tr><tr><td>1</td><td>2</td></tr><tr><td><code>x | y</code></td><td>z</td></tr></tbody></table></div>');
    // header only; a table interrupts a paragraph and ends at a blank line / another block
    expect(md("intro line\n| h |\n| - |\n\nafter")).toBe('<p>intro line</p><div class="table-wrap"><table><thead><tr><th>h</th></tr></thead></table></div><p>after</p>');
    expect(md("| a | b |\n|---|---|\n| 1 | 2 |\n# Next")).toBe('<div class="table-wrap"><table><thead><tr><th>a</th><th>b</th></tr></thead><tbody><tr><td>1</td><td>2</td></tr></tbody></table></div><h1>Next</h1>');
    // not tables: cell count mismatch, bad delimiter, no pipe in the header, pipes inside a code fence
    expect(md("| a | b |\n|---|\n| 1 | 2 |")).toBe("<p>| a | b |<br></br>|---|<br></br>| 1 | 2 |</p>");
    expect(md("| a | b |\n|-x-|---|")).toBe("<p>| a | b |<br></br>|-x-|---|</p>");
    expect(md("a\n---")).not.toContain("table");
    expect(md("```\n| a | b |\n|---|---|\n```")).not.toContain("<table>");
    // literal markup in cells stays text (DOM nodes only)
    expect(md("| x |\n|---|\n| <img src=x onerror=alert(1)> |")).toContain("<td>&lt;img src=x onerror=alert(1)></td>");
  });
  test("2.0c: a partially streamed table renders sanely at every prefix and ends as the full table", () => {
    const full = "표입니다:\n\n| 항목 | 값 |\n|:--|--:|\n| **a** | 1 |\n| b | `2` |\n\n끝.";
    for (let n = 0; n <= full.length; n++) {
      const out = UI.renderMarkdown(fakeDoc, full.slice(0, n));
      for (const b of out) expect(typeof (b as FakeNode).textContent).toBe("string");
    }
    const at = (t: string) => UI.renderMarkdown(fakeDoc, t).map(ser).join("");
    expect(at("| 항목 | 값 |\n|:-")).toBe("<p>| 항목 | 값 |<br></br>|:-</p>"); // delimiter still incomplete: a paragraph, no crash
    expect(at("| 항목 | 값 |\n|:--|--:|\n| **a")).toBe('<div class="table-wrap"><table><thead><tr><th class="ta-left">항목</th><th class="ta-right">값</th></tr></thead><tbody><tr><td class="ta-left">**a</td><td class="ta-right"></td></tr></tbody></table></div>');
    expect(at(full)).toContain('<tr><td class="ta-left">b</td><td class="ta-right"><code>2</code></td></tr></tbody></table></div><p>끝.</p>');
  });
  test("2.0c: tables stay linear: 100K rows, a 1 MB row of pipes, many |/- lines without a delimiter (each < 500 ms)", () => {
    const time = (t: string) => { const t0 = performance.now(); const b = UI.renderMarkdown(fakeDoc, t); return [performance.now() - t0, b] as const; };
    const rows = "| a | b |\n|---|---|\n" + Array.from({ length: 100000 }, (_, i) => `| ${i} | x |`).join("\n");
    const [ms1, b1] = time(rows);
    expect(ms1).toBeLessThan(500);
    const tb = ((b1[0] as FakeEl).childNodes[0] as FakeEl).childNodes[1] as FakeEl;
    expect([b1.length, tb.nodeName, tb.childNodes.length, tb.childNodes[99999].textContent]).toEqual([1, "TBODY", 100000, "99999x"]);
    const pipes = "|".repeat(1 << 20);
    for (const t of [pipes, pipes + "\n|---|---|", "| a | b |\n|---|---|\n" + pipes, pipes + "\n" + "|-".repeat(1 << 19)]) {
      const [ms, b] = time(t);
      expect(ms).toBeLessThan(500);
      expect(b.map((n: FakeNode) => n.textContent).join("").length).toBeGreaterThan(0);
    }
    const noDelim = Array.from({ length: 50000 }, (_, i) => (i % 2 ? "|-|-|-|-|x" : "| a | b | c |")).join("\n");
    const [ms3, b3] = time(noDelim);
    expect(ms3).toBeLessThan(500);
    expect([b3.length, (b3[0] as FakeEl).nodeName]).toEqual([1, "P"]);
    const dashes = Array.from({ length: 50000 }, (_, i) => (i % 2 ? "-|-|-|- -x" : "|||||||||")).join("\n");
    const [ms4] = time(dashes);
    expect(ms4).toBeLessThan(500);
  });
  test("2.0c: a fast double hash change never opens the earlier session (out-of-order list/state responses)", async () => {
    let hash = "";
    const deferred = () => { let resolve!: (v?: any) => void; const p = new Promise((r) => (resolve = r)); return { p, resolve }; };
    // #10 then quickly #20: #10's list refresh resolves last
    const list10 = deferred(), list20 = deferred();
    hash = "10"; const r10 = UI.resolveHash("10", () => list10.p, async () => "ok", () => hash);
    hash = "20"; const r20 = UI.resolveHash("20", () => list20.p, async () => "ok", () => hash);
    list20.resolve(); expect(await r20).toBe("ok");
    list10.resolve(); expect(await r10).toBe("stale");
    // the id check (GET /state for an id outside the list) of the earlier change resolves last
    const st1 = deferred(), st2 = deferred();
    hash = "1"; const a = UI.resolveHash("1", async () => {}, () => st1.p, () => hash);
    await Promise.resolve(); await Promise.resolve();
    hash = "2"; const b = UI.resolveHash("2", async () => {}, () => st2.p, () => hash);
    st2.resolve("ok"); st1.resolve("ok");
    expect([await a, await b]).toEqual(["stale", "ok"]);
    // nothing changed meanwhile: the check's own result
    hash = "5";
    for (const r of ["ok", "missing", "login"]) expect(await UI.resolveHash("5", async () => {}, async () => r, () => hash)).toBe(r);
    // app.js wiring: the hashchange handler goes through resolveHash and only acts on its result
    const app = require("fs").readFileSync(require("path").join(__dirname, "../public/app.js"), "utf8");
    const handler = app.slice(app.indexOf('addEventListener("hashchange"'), app.indexOf("async function newSession"));
    expect(handler).toContain("resolveHash(h, refreshSessions, sessionUsable, () => location.hash.slice(1))");
    expect(handler).toMatch(/if \(r === "ok"\) openSession\(h, ""\);/);
    expect(handler).not.toMatch(/await sessionUsable/);
  });
  test("2.0c: a 401 from /state keeps the #hash and shows the login (both call sites)", async () => {
    const fake = (status: number) => async () => ({ status, ok: false, json: async () => ({}) }) as any;
    expect(await UI.checkSession("3", [], fake(401))).toEqual({ status: "login" });
    const app = require("fs").readFileSync(require("path").join(__dirname, "../public/app.js"), "utf8");
    const usable = app.slice(app.indexOf("async function sessionUsable"), app.indexOf("async function refreshSessions"));
    expect(usable).toContain('if (r.status === "login") { showLogin(); return "login"; }');
    expect(usable).not.toContain("replaceState");
    const refresh = app.slice(app.indexOf("async function refreshSessions"), app.indexOf("function refreshTimes"));
    expect(refresh).toMatch(/if \(usable === "login"\) return;[\s\S]*if \(usable === "missing" && current === checked\) \{[\s\S]*replaceState/);
    const handler = app.slice(app.indexOf('addEventListener("hashchange"'), app.indexOf("async function newSession"));
    expect(handler).toMatch(/else if \(r === "login"\) current = h;/);
    expect(handler).toMatch(/else if \(r === "missing" && current\) history\.replaceState/);
    expect(app).toMatch(/if \(current && !\$\("app"\)\.hidden\) openSession\(current, ""\);/);
  });
  test("2.0c: bare URLs link at most 2048 characters after the scheme; long input stays linear and correct", () => {
    const md = (t: string) => UI.renderMarkdown(fakeDoc, t);
    const long = "https://e.example/" + "a".repeat(200000);
    const t0 = performance.now(); const b = md("x " + long + " y"); const ms = performance.now() - t0;
    expect(ms).toBeLessThan(500);
    const p = b[0] as FakeEl, link = p.childNodes[1] as FakeEl;
    expect([link.nodeName, link.attrs.href.length, link.attrs.href === long.slice(0, 8 + 2048), p.textContent === "x " + long + " y"]).toEqual(["A", 8 + 2048, true, true]); // "https://" + at most 2048
    const many = ("https://" + "b".repeat(3000) + " ").repeat(300) + ("http://".repeat(100000));
    const t1 = performance.now(); const b2 = md(many); const ms2 = performance.now() - t1;
    expect(ms2).toBeLessThan(500);
    expect((b2[0] as FakeNode).textContent).toBe(many.trimEnd());
    // normal URLs unchanged; a quote ends a bare URL
    const ser1 = (t: string) => md(t).map(ser).join("");
    expect(ser1("see https://a.example/x?y=1.")).toBe('<p>see <a href="https://a.example/x?y=1" target="_blank" rel="noopener noreferrer">https://a.example/x?y=1</a>.</p>');
    expect(ser1('src="https://a.example/i.png"')).toBe('<p>src="<a href="https://a.example/i.png" target="_blank" rel="noopener noreferrer">https://a.example/i.png</a>"</p>');
  });
});
