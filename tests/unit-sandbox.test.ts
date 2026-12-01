// Bash sandbox isolation (env allowlist, no reads outside the project), ConfinedEnv path confinement for the file
// tools, process-group reaping with the PID-reuse guard, workspace safety (chmod 700 only for piayn's own workspace).
// Run: bun test tests/unit-sandbox.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and sandbox).
import { describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { bwrapArgs, SandboxFs, writeSandboxShell } from "../src/sandbox.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { processStartTime, reapProcessGroups } from "../src/reap.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { testSandbox } from "./helpers/sandbox.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_NET, PIAYN_TEST_PORT and PIAYN_BWRAP are taken
// from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// A sandbox exactly like the server's (tests/helpers/sandbox.ts): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, runDir, sh, helperJs, sfs, sandbox } = await testSandbox(tmp);

describe("bash sandbox", () => {
  test("env is an allowlist; no CLIPROXYAPI_API_KEY or other server env, not even via /proc", () => {
    const had = process.env.CLIPROXYAPI_API_KEY;
    if (!had) process.env.CLIPROXYAPI_API_KEY = "dummy-key-for-the-env-test"; // the caller's env need not have it
    const r = sandbox("env | cut -d= -f1 | sort | tr '\\n' ' '; echo; cat /proc/*/environ 2>/dev/null | tr '\\0' '\\n' | grep -c CLIPROXY || true");
    if (!had) delete process.env.CLIPROXYAPI_API_KEY;
    const names = r.out.split("\n")[0].trim().split(" ");
    // (+ the built-in Archify skill's own settings, src/archify.ts archifyEnv: no host values)
    for (const n of names) expect(["HOME", "LANG", "PATH", "PWD", "SHLVL", "TERM", "TZ", "_", "ARCHIFY_UPDATE_CHECK_DISABLED", "ARCHIFY_CHROME", "ARCHIFY_CHROME_NO_SANDBOX"]).toContain(n);
    expect(r.out.split("\n")[1].trim()).toBe("0");
  });
  test("~/.pi, $PIAYN_HOME files, ~/.ssh, piayn data OUTSIDE the project are not readable (absolute, ~, ../, symlink)", () => {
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
  const env: any = createConfinedEnv(ws, sh, { fs: sfs });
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


describe("workspace safety", () => {
  test("no default project: ensureDirs makes no workspace folder and leaves an existing one alone", async () => {
    const { ensureDirs, resolvePaths } = await import("../src/home.ts");
    const ph = join(tmp, "dphome");
    const p = resolvePaths(ph);
    expect("workspace" in p).toBe(false);
    ensureDirs(p);
    expect(existsSync(join(ph, "workspace"))).toBe(false);
    for (const d of ["data", "logs", "homes"]) expect((statSync(join(ph, d)).mode & 0o777).toString(8)).toBe("700");
    // the old default project's folder (kept on disk; legacy.ts may turn it into a project): its mode is not touched
    mkdirSync(join(ph, "workspace"));
    chmodSync(join(ph, "workspace"), 0o755);
    ensureDirs(p);
    expect((statSync(join(ph, "workspace")).mode & 0o777).toString(8)).toBe("755");
    expect(p.legacyWorkspace).toBe(join(ph, "workspace"));
  });
  test("no path masks: a project's .ssh / $PIAYN_HOME-like files are visible in the sandbox (bash and file helper)", async () => {
    const proj = join(tmp, "homelike");
    mkdirSync(join(proj, ".ssh"), { recursive: true });
    mkdirSync(join(proj, ".piayn", "data"), { recursive: true });
    writeFileSync(join(proj, ".ssh", "id_fake"), "fake-ssh-key-body");
    writeFileSync(join(proj, ".piayn", "data", "credentials.json"), '{"fake":"cred-body"}');
    const run2 = join(tmp, "run2");
    const l2 = { workspace: proj, net: "off" as const, runDir: run2 };
    const args = bwrapArgs(l2, {});
    expect(args.filter((a, i) => args[i - 1] === "--tmpfs")).toEqual(["/tmp", "/run"]); // only the fixed ones
    expect(args.indexOf("--bind")).toBeGreaterThan(args.indexOf("/run")); // a non-root project after the fixed mounts
    const sh2 = writeSandboxShell(run2, join(run2, "pg"), l2);
    const r = Bun.spawnSync([sh2, "-c", `ls -a ${proj}/.ssh; cat .ssh/id_fake .piayn/data/credentials.json`], { cwd: proj });
    expect(r.stdout.toString()).toContain("id_fake");
    expect(r.stdout.toString()).toContain("fake-ssh-key-body");
    expect(r.stdout.toString()).toContain("cred-body");
    // the file tools: host-side confinement allows it, and the helper reads it
    const pool = new SandboxFs(helperJs, l2);
    try {
      const env: any = createConfinedEnv(proj, sh2, { fs: pool });
      const got = await env.readTextFile(".ssh/id_fake");
      expect(got.ok ? got.value : got.error).toBe("fake-ssh-key-body");
      expect((await env.readTextFile("/etc/passwd")).ok).toBe(false); // still confined to the project folder
    } finally { pool.stop(); }
    // "/" as a project: bound first, so /usr (read-only), /proc, /tmp and /run still go over it
    const rootArgs = bwrapArgs({ ...l2, workspace: "/" }, {});
    expect(rootArgs.slice(0, 3)).toEqual(["--bind", "/", "/"]);
    const sh3 = writeSandboxShell(join(tmp, "run3"), join(tmp, "run3", "pg"), { ...l2, workspace: "/", runDir: join(tmp, "run3") });
    // (the host's /etc/os-release is only a fixed ro bind; /etc/hostname and the repository come from the "/" bind)
    const repo = realpathSync(join(import.meta.dir, ".."));
    const r3 = Bun.spawnSync([sh3, "-c", `head -c 300 ${repo}/package.json; touch /usr/x 2>/dev/null || echo usr-ro; ls ${proj} 2>/dev/null || echo tmp-is-private`]);
    expect([r3.exitCode, r3.stderr.toString()]).toEqual([0, ""]);
    expect(r3.stdout.toString()).toContain('"name": "pi-all-you-need"');
    expect(r3.stdout.toString()).toContain("usr-ro");
    expect(r3.stdout.toString()).toContain("tmp-is-private"); // /tmp stays the sandbox's own tmpfs
  });
});
