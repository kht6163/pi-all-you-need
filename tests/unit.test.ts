// Deterministic QA checks (no model calls): PIAYN_HOME rules, sandbox isolation, path confinement, process-group
// reaping with PID-reuse guard, single-instance lock, masking. Run: bun test tests/unit.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { acquireLock, LockHeld } from "../src/lock.ts";
import { maskAll, registerSecret } from "../src/mask.ts";
import { maskMessage, maskingModels, resolveHeaders } from "../src/models.ts";
import { startProxy } from "../src/netproxy.ts";
import { bwrapArgs, createConfinedEnv, processStartTime, reapProcessGroups, SandboxFs, writeSandboxShell } from "../src/sandbox.ts";

const ROOT = join(import.meta.dir, "..");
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
    writeFileSync(join(fakeHome, ".pi", "agent", "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://x/v1", api: "openai-completions", apiKey: literal, models: [{ id: "m", apiKey: "$OTHER_KEY" }] } } }));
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
{
  const built = await Bun.build({ entrypoints: [join(ROOT, "src", "fs-helper.ts")], target: "bun" });
  writeFileSync(helperJs, await built.outputs[0]!.text(), { mode: 0o600 });
}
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
    const holder = Bun.spawn(["bash", "-c", `${sh} -c '(sleep 71 &) ; setsid nohup sleep 72 >/dev/null 2>&1 & sleep 73 & sleep 74'; sleep 300`]);
    await Bun.sleep(800);
    const count = () => Bun.spawnSync(["bash", "-c", "pgrep -fx 'sleep 7[1-4]' | wc -l"]).stdout.toString().trim();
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
    const parent = Bun.spawn(["bash", "-c", `${sh} -c '(sleep 81 &) ; setsid nohup sleep 82 >/dev/null 2>&1 & sleep 83'`]);
    await Bun.sleep(800);
    const count = () => Bun.spawnSync(["bash", "-c", "pgrep -fx 'sleep 8[1-3]' | wc -l"]).stdout.toString().trim();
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
  test("the helper itself cannot see host files even when asked directly", async () => {
    const r = await sfs.call("readTextFile", [join(homedir(), ".pi", "agent", "models.json")]);
    expect(r.ok).toBe(false);
    const r2 = await sfs.call("readTextFile", [join(home, "models.json")]);
    expect(r2.ok).toBe(false);
  });
});

// Network isolation: a sandbox in proxy mode, with the real proxy on a unix socket.
describe("sandbox network", async () => {
  const nrun = join(tmp, "netrun");
  mkdirSync(join(nrun, "pg"), { recursive: true });
  const sock = join(nrun, "proxy.sock");
  const proxyLog: string[] = [];
  const proxy: any = await startProxy(sock, (l) => proxyLog.push(l));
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
    expect(host).toContain("CONNECTED");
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
  test("CONNECT to a non-443 port is denied (e.g. :22, :8443, :2375)", async () => {
    for (const t of ["https://example.com:8443/", "https://github.com:22/", "https://registry.npmjs.org:2375/"]) {
      expect(await code(nsh, t)).toMatch(/^000 /);
    }
    expect(proxyLog.some((l) => l.includes("CONNECT only to port 443"))).toBe(true);
  }, 90000);
  test("public HTTPS works through the proxy: registry.npmjs.org, example.com; npm metadata fetch", async () => {
    expect(await code(nsh, "https://registry.npmjs.org/left-pad")).toBe("200 rc=0");
    expect(await code(nsh, "https://example.com/")).toBe("200 rc=0");
    const meta = await run(nsh, "curl -sS -m 15 https://registry.npmjs.org/left-pad/latest");
    expect(meta).toContain('"name":"left-pad"');
  }, 90000);
  test("network off: no proxy, nothing reachable", async () => {
    expect((await run(offsh, "echo ${HTTPS_PROXY:-none}")).trim()).toBe("none");
    expect(await code(offsh, "https://registry.npmjs.org/")).toMatch(/^000 /);
  }, 90000);
});

describe("masking", () => {
  test("PWD/OLDPWD are not treated as passwords; db_password is", () => {
    expect(maskAll("PWD=/home/x/ws OLDPWD=/tmp")).toBe("PWD=/home/x/ws OLDPWD=/tmp");
    expect(maskAll("db_password=hunter2xyz")).not.toContain("hunter2xyz");
  });
  test("streaming partials hold back the tail; a secret split across chunks never shows up", async () => {
    registerSecret("exact-stream-secret-0987654321");
    const { StreamMasker } = await import("../src/mask.ts");
    const text = `${"a ".repeat(80)}exact-stream-secret-0987654321 and sk-ant-api03-${"Q".repeat(30)} ${"z ".repeat(80)}`;
    for (const size of [1, 3, 7, 50]) {
      let out = "";
      const m = new StreamMasker((t) => { out += t; expect(t).not.toContain("exact-stream"); });
      for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
      m.flush();
      expect(out).not.toContain("exact-stream-secret");
      expect(out).not.toContain("QQQQQQQQQQ");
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
