// related: whole-tree tests/ scripts/ src/ bin/
// The systemctl and journalctl piayn runs (Stage 6.7a, D362; src/service-ctl.ts): the argv it builds, the program it
// picks, the environment it gives, and the test nets around it. Every run here is the fake (tests/fixtures/fake-systemctl
// through tests/helpers/systemctl.ts) but one: the real systemctl, given a test's environment (no XDG_RUNTIME_DIR, no
// DBUS_SESSION_BUS_ADDRESS: cleanEnv, NO_SESSION), cannot reach the user's manager at all — asked only whether a unit
// that does not exist (piayn-test-net-<TAG>.service) is active, which reads nothing of anyone's even if it could. Run:
//   bun test tests/service-ctl.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { CTL_DIRS, CTL_ENV_PASS, ctlEnv, ctlProgram, journalctlArgs, restartOwnUnit, runJournalctl, runSystemctl, serviceUnit, SERVICE_UNIT, showValues, systemctlArgs, type SystemctlCall } from "../src/service-ctl.ts";
import { cleanEnv, ROOT, TAG, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";
import { NO_SESSION, NO_SYSTEMCTL, piaynCli, serverEnv } from "./helpers/server.ts";
import { fakeSystemd } from "./helpers/systemctl.ts";
import { fnNode, namesIn } from "./helpers/fn-ast.ts";
import { callSites, propOf, shape } from "./helpers/ts-calls.ts";

cleanEnv();
const tmp = tmpHome("piayn-service-ctl-");

describe("the argv", () => {
  test("systemctl: --user first, the fixed shapes only; journalctl: --user -u <unit> --no-pager -n N [-f]", () => {
    const u = "piayn.service";
    const shapes: [SystemctlCall, string][] = [
      [{ verb: "daemon-reload" }, "--user daemon-reload"],
      [{ verb: "enable", unit: u }, "--user enable piayn.service"],
      [{ verb: "enable", unit: u, now: true }, "--user enable --now piayn.service"],
      [{ verb: "disable", unit: u, now: true }, "--user disable --now piayn.service"],
      [{ verb: "start", unit: u }, "--user start piayn.service"],
      [{ verb: "stop", unit: u }, "--user stop piayn.service"],
      [{ verb: "restart", unit: u }, "--user restart piayn.service"],
      [{ verb: "restart", unit: "piayn-test-1.service", noBlock: true }, "--user --no-block restart piayn-test-1.service"],
      [{ verb: "reset-failed", unit: u }, "--user reset-failed piayn.service"],
      [{ verb: "is-active", unit: u }, "--user is-active piayn.service"],
      [{ verb: "is-enabled", unit: u }, "--user is-enabled piayn.service"],
      [{ verb: "show", unit: u, props: ["FragmentPath"] }, "--user show piayn.service -p FragmentPath"],
      [{ verb: "show", unit: u, props: ["ActiveState", "SubState"] }, "--user show piayn.service -p ActiveState -p SubState"],
      [{ verb: "status", unit: u }, "--user status piayn.service --no-pager"],
      [{ verb: "status", unit: u, lines: 0 }, "--user status piayn.service --no-pager -n 0"],
      [{ verb: "cat", unit: u }, "--user cat piayn.service --no-pager"],
    ];
    for (const [c, want] of shapes) expect([c.verb, systemctlArgs(c).join(" ")]).toEqual([c.verb, want]);
    expect(journalctlArgs({ unit: u, lines: 30 })).toEqual(["--user", "-u", u, "--no-pager", "-n", "30"]);
    expect(journalctlArgs({ unit: u, lines: 200, follow: true })).toEqual(["--user", "-u", u, "--no-pager", "-n", "200", "-f"]);
    // only a piayn unit (piayn.service, piayn-<name>.service), whole: never another unit, an option or a second word
    for (const unit of ["piayn", "tmux.service", "piayn.service ", "--user", "-p", "piayn.service;x", "piayn.timer", "app.slice", "piayn-a b.service", "piayn.service\n", ""]) {
      expect(() => systemctlArgs({ verb: "stop", unit })).toThrow("not a piayn unit");
      expect(() => journalctlArgs({ unit, lines: 1 })).toThrow("not a piayn unit");
    }
    for (const bad of [{ verb: "kill", unit: u }, { verb: "edit", unit: u }, { verb: "set-environment" }, { verb: "show", unit: u, props: [] }, { verb: "show", unit: u, props: ["ExecStart"] }, { verb: "status", unit: u, lines: -1 }, { verb: "status", unit: u, lines: 1.5 }] as any[]) {
      expect(() => systemctlArgs(bad)).toThrow();
    }
    expect(() => journalctlArgs({ unit: u, lines: 100_001 })).toThrow();
  });

  test("serviceUnit: piayn.service; PIAYN_SERVICE_UNIT takes a check's piayn-test-<name>.service only", () => {
    expect([serviceUnit({}), serviceUnit({ PIAYN_SERVICE_UNIT: "" }), SERVICE_UNIT]).toEqual(["piayn.service", "piayn.service", "piayn.service"]);
    expect(serviceUnit({ PIAYN_SERVICE_UNIT: "piayn-test-1764.service" })).toBe("piayn-test-1764.service");
    for (const v of ["piayn.service", "piayn-other.service", "piayn-test-.service", "piayn-test-x", "tmux.service", "piayn-test-x.service extra"]) expect(() => serviceUnit({ PIAYN_SERVICE_UNIT: v })).toThrow("piayn-test-<name>.service");
  });
});

describe("the program and its environment", () => {
  test("ctlProgram: PIAYN_SYSTEMCTL / PIAYN_JOURNALCTL when set (absolute), else /usr/bin's or /bin's; never one on PATH", () => {
    const sd = fakeSystemd(join(tmp, "prog"), join(tmp, "prog-units"));
    expect(ctlProgram("systemctl", sd.env)).toBe(sd.env.PIAYN_SYSTEMCTL);
    expect(ctlProgram("journalctl", sd.env)).toBe(sd.env.PIAYN_JOURNALCTL);
    expect(() => ctlProgram("systemctl", { PIAYN_SYSTEMCTL: "bin/x" })).toThrow("absolute");
    // a PATH whose first folder has a systemctl: not looked at
    const found = ctlProgram("systemctl", { PATH: `${sd.trap}:/usr/bin:/bin` });
    expect(found === undefined || CTL_DIRS.some((d) => found === join(d, "systemctl"))).toBe(true);
  });

  test("ctlEnv: PATH /usr/bin:/bin and the bus, the account, the locale and the terminal; no key, no piayn setting, nothing with a control character", () => {
    const from = { PATH: "/home/x/.local/bin:/usr/bin", HOME: "/home/x", USER: "x", XDG_RUNTIME_DIR: "/run/user/1000", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus", LANG: "ko_KR.UTF-8", TERM: "xterm",
      CLIPROXYAPI_API_KEY: "sk-ctl-secret", PIAYN_HOME: "/h", PIAYN_SYSTEMCTL: "/x", SSH_AUTH_SOCK: "/a", TMUX: "/t,1,0", LD_PRELOAD: "/evil.so", SYSTEMD_PAGER: "sh -c x", LC_ALL: "a\nb" };
    expect(ctlEnv(from)).toEqual({ PATH: "/usr/bin:/bin", HOME: "/home/x", USER: "x", LANG: "ko_KR.UTF-8", TERM: "xterm", XDG_RUNTIME_DIR: "/run/user/1000", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/1000/bus" });
    expect(CTL_ENV_PASS.filter((k) => k.startsWith("PIAYN_") || k.includes("KEY") || k.includes("PAGER") || k.startsWith("LD_"))).toEqual([]);
  });

  test("the fake through the runner: the argv as built, the made environment, the code and the output passed on", async () => {
    const units = join(tmp, "run-units");
    mkdirSync(units);
    const sd = fakeSystemd(join(tmp, "run"), units);
    const env = { ...sd.env, PATH: `${sd.trap}:/usr/bin:/bin`, HOME: join(tmp, "run-home"), XDG_RUNTIME_DIR: "/run/user/4242", DBUS_SESSION_BUS_ADDRESS: "unix:path=/run/user/4242/bus" };
    const u = "piayn.service";
    expect(await runSystemctl({ verb: "is-active", unit: u }, { env })).toEqual({ code: 3, out: "inactive\n", err: "" });
    const missing = await runSystemctl({ verb: "enable", unit: u, now: true }, { env });
    expect([missing.code, missing.err]).toEqual([1, "Failed to enable unit: Unit file piayn.service does not exist.\n"]);
    writeFileSync(join(units, u), "[Service]\n");
    expect((await runSystemctl({ verb: "daemon-reload" }, { env })).code).toBe(0);
    // (Name=value in systemd's order, not the order asked: the fake has its own; showValues reads them)
    const shown = await runSystemctl({ verb: "show", unit: u, props: ["LoadState", "FragmentPath"] }, { env });
    expect(shown).toEqual({ code: 0, out: `FragmentPath=${join(units, u)}\nLoadState=loaded\n`, err: "" });
    expect(showValues(shown.out)).toEqual({ FragmentPath: join(units, u), LoadState: "loaded" });
    expect(showValues("ExecMainStatus=0\nOther=x\nFragmentPath=/a=b\nnoise\n")).toEqual({ ExecMainStatus: "0", FragmentPath: "/a=b" });
    expect((await runSystemctl({ verb: "enable", unit: u, now: true }, { env })).code).toBe(0);
    expect(sd.unit(u)).toEqual({ fragment: join(units, u), active: "active", enabled: true, starts: 1 });
    sd.set("journal", "line 1\nline 2\nline 3\n");
    const st = await runSystemctl({ verb: "status", unit: u, lines: 2 }, { env });
    expect([st.code, st.out.includes("Active: active (running)"), st.out.endsWith("line 2\nline 3\n")]).toEqual([0, true, true]);
    expect(await runJournalctl({ unit: u, lines: 1 }, { env })).toEqual({ code: 0, out: "line 3\n", err: "" });
    // inherited: nothing captured, the code still passed on
    expect(await runSystemctl({ verb: "is-enabled", unit: "piayn-x.service" }, { env, inherit: true })).toEqual({ code: 1, out: "", err: "" });
    expect(sd.verbs()).toEqual(["is-active piayn.service", "enable --now piayn.service", "daemon-reload", "show piayn.service -p LoadState -p FragmentPath", "enable --now piayn.service", "status piayn.service --no-pager -n 2", "journalctl -u piayn.service --no-pager -n 1", "is-enabled piayn-x.service"]);
    // every call: PATH /usr/bin:/bin, the bus it was given; PATH's systemctl (the trap) never run
    expect([...new Set(sd.calls().map((c) => `${c.path} ${c.runtime} ${c.bus}`))]).toEqual(["/usr/bin:/bin /run/user/4242 unix:path=/run/user/4242/bus"]);
    expect(sd.trapped()).toEqual([]);
  }, 30_000);

  test("(Stage 6.9k, D371) the supervisor's restart of its unit: /usr/bin's or /bin's systemctl (a test: the folders it is given), never PIAYN_SYSTEMCTL's, whatever the unit's environment says", async () => {
    const sd = fakeSystemd(join(tmp, "own"), join(tmp, "own-units"));
    // a stand-in for /usr/bin: its systemctl records its argv and the environment it got
    const dir = join(tmp, "own-bin"), rec = join(tmp, "own-rec");
    mkdirSync(dir);
    writeFileSync(join(dir, "systemctl"), `#!/bin/sh\nprintf '%s|%s|%s|%s\\n' "$*" "$PATH" "\${PIAYN_SYSTEMCTL-<unset>}" "\${SYSTEMD_COLORS-<unset>}" >> '${rec}'\nexit 0\n`);
    chmodSync(join(dir, "systemctl"), 0o755);
    const env = { ...sd.env, PATH: `${sd.trap}:/usr/bin:/bin`, HOME: join(tmp, "own-home") };
    expect(await restartOwnUnit("piayn.service", { env, dirs: [join(tmp, "own-none"), dir] })).toEqual({ ok: true });
    expect(readFileSync(rec, "utf8")).toBe("--user --no-block restart piayn.service|/usr/bin:/bin|<unset>|0\n");
    // (what piayn reads has no colours; what the user's terminal shows keeps theirs)
    const colours = { ...env, PIAYN_SYSTEMCTL: join(dir, "systemctl"), SYSTEMD_COLORS: "1" };
    await runSystemctl({ verb: "cat", unit: "piayn.service" }, { env: colours });
    await runSystemctl({ verb: "status", unit: "piayn.service" }, { env: colours, inherit: true });
    expect(readFileSync(rec, "utf8").split("\n").slice(1, 3)).toEqual(["--user cat piayn.service --no-pager|/usr/bin:/bin|<unset>|0", "--user status piayn.service --no-pager|/usr/bin:/bin|<unset>|1"]);
    expect([sd.calls(), sd.trapped()]).toEqual([[], []]);
    // none there: said, and the supervisor starts the server again itself (tests/service-cgroup.test.ts)
    const none = await restartOwnUnit("piayn.service", { env, dirs: [join(tmp, "own-none")] });
    expect([none.ok, !none.ok && none.why]).toEqual([false, `systemctl is not in ${join(tmp, "own-none")}: is this a systemd system?`]);
    writeFileSync(join(dir, "systemctl"), "#!/bin/sh\necho 'Failed to connect to bus: No medium found' >&2\nexit 1\n");
    expect(await restartOwnUnit("piayn.service", { env, dirs: [dir] })).toEqual({ ok: false, why: "systemctl exit 1: Failed to connect to bus: No medium found" });
    await expect(restartOwnUnit("tmux.service", { env, dirs: [dir] })).rejects.toThrow("not a piayn unit");
    expect([sd.calls(), sd.trapped()]).toEqual([[], []]);
    // bin/piayn.ts's supervisor restarts through it, and through nothing else of src/service-ctl.ts
    // (Stage 11.7b, D585: superviseServe's calls and names as the parser reads them)
    const sup = fnNode("bin/piayn.ts", "superviseServe");
    const restarts = callSites(sup).filter((c) => c.callee.endsWith(".restartOwnUnit"));
    expect(restarts.map((c) => [shape(c.args[0]), shape(propOf(c.args[1], "env"))])).toEqual([["unit", "process.env"]]);
    const used = namesIn(sup);
    expect(["runSystemctl", "runJournalctl", "ctlProgram"].filter((n) => used.has(n))).toEqual([]);
  }, 30_000);

  test("a call past its limit is ended (SIGTERM: 143, timedOut); a program that is not there: 127, missing", async () => {
    const sd = fakeSystemd(join(tmp, "slow"), join(tmp, "slow-units"));
    sd.set("sleep", "1"); // (its sleep keeps the pipes until it ends: the result comes after it)
    const r = await runSystemctl({ verb: "daemon-reload" }, { env: sd.env, timeoutMs: 200 });
    expect([r.code, r.timedOut]).toEqual([143, true]);
    const gone = await runSystemctl({ verb: "daemon-reload" }, { env: { ...NO_SYSTEMCTL } as Record<string, string | undefined> });
    expect([gone.code, gone.missing, gone.err.includes("/nonexistent/piayn-test-systemctl")]).toEqual([127, true, true]);
    expect((await runJournalctl({ unit: "piayn.service", lines: 5 }, { env: { ...NO_SYSTEMCTL } as Record<string, string | undefined> })).code).toBe(127);
  }, 30_000);
});

describe("the nets: no test reaches the user's systemd manager", () => {
  // (a) the helpers' programs are none; (b) a test's environment has no bus, so even the real systemctl cannot connect
  const real = ctlProgram("systemctl", {});
  test.skipIf(!real)("(b) the real systemctl in a test's environment (no XDG_RUNTIME_DIR, no DBUS_SESSION_BUS_ADDRESS) cannot connect", async () => {
    expect([process.env.XDG_RUNTIME_DIR, process.env.DBUS_SESSION_BUS_ADDRESS]).toEqual([undefined, undefined]); // (cleanEnv)
    const r = await runSystemctl({ verb: "is-active", unit: `piayn-test-net-${TAG}.service` }, { env: { ...process.env, PIAYN_SYSTEMCTL: undefined } });
    expect(r.code).not.toBe(0);
    expect(r.out).not.toContain("inactive"); // (what a manager that was reached would answer)
    expect(r.err).toMatch(/XDG_RUNTIME_DIR|Failed to connect/);
    // and what a test server and a CLI run of the helpers have
    const e = serverEnv(join(tmp, "net-home"));
    expect([e.XDG_RUNTIME_DIR, e.DBUS_SESSION_BUS_ADDRESS, NO_SESSION.XDG_RUNTIME_DIR, NO_SESSION.DBUS_SESSION_BUS_ADDRESS]).toEqual([undefined, undefined, undefined, undefined]);
  }, 30_000);

  test("(a) NO_SYSTEMCTL: every test server and CLI run of the helpers has programs that do not exist and no PIAYN_SERVICE_UNIT", () => {
    expect(NO_SYSTEMCTL).toEqual({ PIAYN_SYSTEMCTL: "/nonexistent/piayn-test-systemctl", PIAYN_JOURNALCTL: "/nonexistent/piayn-test-journalctl", PIAYN_SERVICE_UNIT: undefined });
    const saved = process.env.PIAYN_SERVICE_UNIT;
    process.env.PIAYN_SERVICE_UNIT = "piayn-test-leak.service";
    try {
      const e = serverEnv(join(tmp, "a-home"));
      expect([e.PIAYN_SYSTEMCTL, e.PIAYN_JOURNALCTL, e.PIAYN_SERVICE_UNIT]).toEqual(["/nonexistent/piayn-test-systemctl", "/nonexistent/piayn-test-journalctl", undefined]);
      const probe = join(tmp, "a-probe.ts");
      writeFileSync(probe, 'process.stderr.write(`ctl-env: ${JSON.stringify([process.env.PIAYN_SYSTEMCTL, process.env.PIAYN_JOURNALCTL, process.env.PIAYN_SERVICE_UNIT ?? null])}\\n`);\n');
      const cli = piaynCli(["nope"], { BUN_OPTIONS: `--preload ${probe}` });
      expect(JSON.parse(/^ctl-env: (.*)$/m.exec(cli.out)?.[1] ?? "null")).toEqual(["/nonexistent/piayn-test-systemctl", "/nonexistent/piayn-test-journalctl", null]);
    } finally { if (saved === undefined) delete process.env.PIAYN_SERVICE_UNIT; else process.env.PIAYN_SERVICE_UNIT = saved; }
  }, 30_000);

  /** Every .ts file under tests/ (helpers, e2e.d, fixtures), relative to tests/. */
  const testFiles = () => {
    const out: string[] = [];
    const walk = (d: string) => {
      for (const e of readdirSync(d, { withFileTypes: true })) {
        const p = join(d, e.name);
        if (e.isDirectory()) { if (e.name !== "node_modules") walk(p); } else if (e.name.endsWith(".ts")) out.push(relative(join(ROOT, "tests"), p));
      }
    };
    walk(join(ROOT, "tests"));
    return out;
  };
  const SELF = "service-ctl.test.ts", FAKE_HELPER = "helpers/systemctl.ts";

  test("lint: only tests/helpers/systemctl.ts (the fake's wrappers) and tests/helpers/server.ts (NO_SYSTEMCTL) give PIAYN_SYSTEMCTL / PIAYN_JOURNALCTL a value", () => {
    const values = (src: string) => [...src.matchAll(/(PIAYN_(?:SYSTEM|JOURNAL)CTL)["']?\]?\s*(?:[:=](?!=)|,)\s*([^,;)}\n]+)/g)].map((m) => [m[1]!, m[2]!.trim()] as const);
    expect(values('{ PIAYN_SYSTEMCTL: "/usr/bin/x", PIAYN_JOURNALCTL: j }')).toEqual([["PIAYN_SYSTEMCTL", '"/usr/bin/x"'], ["PIAYN_JOURNALCTL", "j"]]);
    expect(values('env["PIAYN_SYSTEMCTL"] = b;')).toEqual([["PIAYN_SYSTEMCTL", "b"]]);
    expect(values("expect(e.PIAYN_SYSTEMCTL).toBe(x);")).toEqual([]);
    const where = new Map<string, number>();
    for (const f of testFiles()) for (const _ of values(readFileSync(join(ROOT, "tests", f), "utf8"))) where.set(f, (where.get(f) ?? 0) + 1);
    expect([...where.keys()].filter((f) => f !== SELF).sort()).toEqual(["helpers/server.ts", FAKE_HELPER]);
    expect(where.get("helpers/server.ts")).toBe(2); // NO_SYSTEMCTL itself
  }, TREE_LINT_MS);

  test("lint: no test spawns systemctl or journalctl itself (only the fake's wrappers name them); in scripts/ only service-check.sh runs them; in src/ and bin/ only src/service-ctl.ts", () => {
    // a string that is the program's name or a path to it, or a shell's -c script that runs it
    const program = /(["'`])(?:[^"'`\n]*\/)?(?:system|journal)ctl\1/;
    const shell = /["']-c["']\s*,\s*(["'`])[^\n]*?\b(?:system|journal)ctl\b/;
    expect([program.test('Bun.spawn(["systemctl", "--user"])'), program.test('spawnSync("/usr/bin/journalctl")'), shell.test('["sh", "-c", "systemctl --user stop x"]'), program.test('"systemctl --user daemon-reload"'), program.test("// systemctl")]).toEqual([true, true, true, false, false]);
    const bad = testFiles().filter((f) => f !== SELF && f !== FAKE_HELPER).filter((f) => { const s = readFileSync(join(ROOT, "tests", f), "utf8"); return program.test(s) || shell.test(s); });
    expect(bad).toEqual([]);
    // (Stage 8.8y5, D436) and capped.ts, the memory-capped test runs' wrapper: systemd-run --scope into its own
    // piayn-test-* unit, `systemctl --user` is-system-running, show / reset-failed of that <unit>.scope, journalctl of it
    // (Stage 10.5d c3: scripts/ has folders now — scripts/mac-smoke.d — whose files are read too)
    const scripts = (readdirSync(join(ROOT, "scripts"), { recursive: true }) as string[]).filter((f) => f !== "service-check.sh" && f !== "capped.ts" && !statSync(join(ROOT, "scripts", f)).isDirectory() && /\b(?:system|journal)ctl\b/.test(readFileSync(join(ROOT, "scripts", f), "utf8")));
    expect(scripts).toEqual([]);
    const capped = readFileSync(join(ROOT, "scripts", "capped.ts"), "utf8").split("\n").filter((l) => !/^\s*(\/\/|\*|\/\*\*)/.test(l));
    const verbs = capped.flatMap((l) => [...l.matchAll(/"(?:system|journal)ctl", "--user", "([^"]+)"/g)].map((m) => m[1]!));
    expect([...new Set(verbs)].sort()).toEqual(["-u", "is-system-running", "reset-failed", "show"]);
    expect(capped.join("\n")).not.toMatch(/daemon-reload|piayn\.service|"(?:start|stop|restart|kill)"/);
    expect(capped.join("\n")).toContain("`piayn-test-${pid}-${rand}`");
    const src: string[] = [];
    const walk = (d: string) => { for (const e of readdirSync(join(ROOT, d), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) walk(p); else if (e.name.endsWith(".ts")) src.push(p); } };
    walk("src");
    walk("bin");
    expect(src.filter((f) => f !== "src/service-ctl.ts" && (program.test(readFileSync(join(ROOT, f), "utf8")) || shell.test(readFileSync(join(ROOT, f), "utf8"))))).toEqual([]);
  }, TREE_LINT_MS);
});
