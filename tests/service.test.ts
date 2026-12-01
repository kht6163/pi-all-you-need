// `piayn service install|uninstall|print` (Stage 6.4n, D350): the systemd user unit that runs `serve --supervise`
// (src/service.ts). Every run here has a fake HOME (the unit goes to <fake HOME>/.config/systemd/user, or
// $XDG_CONFIG_HOME/systemd/user), the fake systemctl / journalctl (tests/helpers/systemctl.ts: PIAYN_SYSTEMCTL /
// PIAYN_JOURNALCTL) and, first on PATH, a trap whose systemctl / journalctl / loginctl / systemd-run record any call
// (piayn never looks them up there). Nothing here touches the real ~/.config/systemd/user or the user's systemd
// manager. Run:
//   bun test tests/service.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { COMMANDS, earlyRequest, helpText } from "../src/cli-help.ts";
import { SERVICE_ENV, SERVICE_FLAGS, SERVICE_VALUE_OPTIONS, unitText } from "../src/service.ts";
import { FATAL_CODES } from "../src/supervise.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { piaynCli } from "./helpers/server.ts";
import { fakeSystemd, type FakeSystemd } from "./helpers/systemctl.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = tmpHome("piayn-service-");

type World = { dir: string; home: string; sd: FakeSystemd; unit: string; path: string };
let worlds = 0;
/** A fake HOME, a fake user manager reading its unit folder, and its PATH trap first on PATH. */
function world(): World {
  const dir = join(tmp, `w${++worlds}`), home = join(dir, "home");
  mkdirSync(home, { recursive: true });
  const units = join(home, ".config", "systemd", "user");
  const sd = fakeSystemd(join(dir, "systemd"), units);
  return { dir, home, sd, unit: join(units, "piayn.service"), path: `${sd.trap}:/usr/bin:/bin` };
}
/** No program was run: neither the fake systemctl / journalctl nor any on PATH. */
const untouched = (w: World) => w.sd.calls().length === 0 && w.sd.trapped().length === 0;
/** bin/piayn.ts with only PATH, HOME and the fake systemd (plus `env`), in the fake HOME: { code, out, err }. */
function cli(w: World, args: string[], env: Record<string, string> = {}) {
  const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: { PATH: w.path, HOME: w.home, ...w.sd.env, ...env }, cwd: w.home, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
const SERVE = ["--host", "100.64.0.7", "--port", "18790"];
const exec = (extra = "") => `ExecStart=${BUN} ${ROOT}/bin/piayn.ts serve --supervise --host 100.64.0.7 --port 18790${extra}`;

describe("the unit", () => {
  test("unitText: serve --supervise from this checkout, KillMode=mixed (Stage 6.5l), restarts on a failure, PATH and the given settings only", () => {
    const text = unitText({ exec: "/usr/local/bin/bun", repo: "/srv/piayn", serve: ["--host", "100.64.0.7", "--port", "18790"], env: { PATH: "/usr/bin:/bin", PIAYN_HOME: "/var/piayn" } });
    expect(text).toBe(`# piayn's systemd user service, written by \`piayn service install\` (src/service.ts; Stage 6.4n, D350).
# Change it with \`piayn service install --force ...\`; piayn never runs systemctl.
[Unit]
Description=piayn (Pi All You Need) server
# A user manager has no network-online.target: this orders nothing there. A bind address that is not up yet
# (Tailscale after boot) fails the start (exit 1) and Restart= below starts it again.
After=network-online.target

[Service]
Type=simple
WorkingDirectory=/srv/piayn
Environment="PATH=/usr/bin:/bin"
Environment="PIAYN_HOME=/var/piayn"
ExecStart=/usr/local/bin/bun /srv/piayn/bin/piayn.ts serve --supervise --host 100.64.0.7 --port 18790
SyslogIdentifier=piayn
# Every process the server starts is in this unit's cgroup: all of them end with the unit. A stop's SIGTERM goes to
# serve --supervise only: it stops the server (whose shutdown ends its commands) and then what is left in the
# cgroup, as it does before it starts the server again (src/service-cgroup.ts); systemd SIGKILLs anything still there.
KillMode=mixed
Restart=on-failure
RestartSec=5
# 2: a bad option, 3: the home is in use by another piayn; starting again changes neither.
RestartPreventExitStatus=2 3

[Install]
WantedBy=default.target
`);
  });

  test("an argument or a value stays one word: spaces, quotes, backslashes, % and $ escaped; control characters refused; the paths plain", () => {
    const text = unitText({ exec: "/opt/my bun/bun", repo: "/srv/a%b c", serve: ["--model", `a b"c%d$e\\f`, "--allowed-host", "x.ts.net:1,y", "--x", ";", "--y", "${HOME}%h"], env: { PATH: "/usr/bin", PIAYN_MODELS_JSON: `/m "q"%$\\.json` } });
    expect(text).toContain(`\nWorkingDirectory=/srv/a%%b c\n`);
    expect(text).toContain(`\nEnvironment="PIAYN_MODELS_JSON=/m \\"q\\"%%$\\\\.json"\n`);
    expect(text).toContain(`\nExecStart="/opt/my bun/bun" "/srv/a%%b c/bin/piayn.ts" serve --supervise --model "a b\\"c%%d$$e\\\\f" --allowed-host x.ts.net:1,y --x ";" --y "$\${HOME}%%h"\n`);
    for (const bad of ["a\nb", "a\rb", "a\tb", "a\0b", "a\x7fb"]) {
      expect(() => unitText({ exec: "/b", repo: "/r", serve: ["--model", bad], env: {} })).toThrow("control character");
      expect(() => unitText({ exec: "/b", repo: "/r", serve: [], env: { PIAYN_MODEL: bad } })).toThrow("control character");
    }
    // the program and the checkout: absolute; no \ (WorkingDirectory= would go on to the next line), quote or $ (systemd
    // refuses them in a program path), no white space at an end (it trims WorkingDirectory=)
    for (const [exec, repo] of [["/b", "/r\nX=1"], ["/b", "relative"], ["b", "/r"], ["/b", "/r\\"], ["/b", "/r "], ["/b", " /r"], ["/b$x", "/r"], ['/b"', "/r"], ["/b'", "/r"], ["/b\\", "/r"], ["/b ", "/r"]]) {
      expect(() => unitText({ exec, repo, serve: [], env: {} })).toThrow();
    }
    // PATH: only absolute entries, each once (an empty entry or "." would be the repository, the unit's working directory)
    expect(unitText({ exec: "/b", repo: "/r", serve: [], env: { PATH: "/a::.:bin:/b:/a:/c\nd" } })).toContain(`\nEnvironment="PATH=/a:/b"\n`);
  });

  test("the copied variables: PATH and piayn's settings when set; never a key or a test switch", () => {
    expect(SERVICE_ENV).toEqual(["PATH", "PIAYN_HOME", "PIAYN_HOST", "PIAYN_PORT", "PIAYN_AUTH", "PIAYN_ALLOW_HOST", "PIAYN_ALLOWED_HOSTS", "PIAYN_ALLOWED_ORIGINS", "PIAYN_SECURE_COOKIE", "PIAYN_MODEL", "PIAYN_THINKING", "PIAYN_CODE_MODE", "PIAYN_MODELS_JSON", "PIAYN_SESSION_CACHE"]);
    const text = unitText({ exec: "/b", repo: "/r", serve: [], env: { PIAYN_AUTH: "token", PIAYN_STUB: "1", PIAYN_HDR_X_KEY: "hdr-secret", CLIPROXYAPI_API_KEY: "sk-secret", PIAYN_SUPERVISED: "1", PIAYN_THINKING: "" } });
    expect(text.match(/^Environment=.*$/gm)).toEqual([`Environment="PIAYN_AUTH=token"`]);
  });

  // After=network-online.target orders nothing in a user manager (it has no such unit): a Tailscale address that is not
  // up yet when the service starts must end the start with a code Restart=on-failure starts again
  const LATE = "100.64.0.1";
  const local = Object.values(networkInterfaces()).flat().some((a) => a?.address === LATE);
  test.skipIf(local)("a bind address that is not up yet: serve --supervise exits 1, which the unit starts again (not a code it stops on)", () => {
    const r = piaynCli(["serve", "--supervise", "--home", join(tmp, "late-home"), "--host", LATE, "--port", "18792"], { HOME: join(tmp, "late-fake-home"), PIAYN_STUB: "1" });
    expect(r.out).toContain(`could not listen on ${LATE}:18792: EADDRNOTAVAIL`);
    expect(r.out).toContain("the server could not start (code 1); exiting");
    expect(r.code).toBe(1);
    const unit = unitText({ exec: "/b", repo: "/r", serve: [], env: {} });
    expect(unit).toContain("\nRestart=on-failure\n");
    const prevent = unit.match(/^RestartPreventExitStatus=(.*)$/m)![1].split(" ").map(Number);
    expect([prevent.includes(1), prevent.every((c) => FATAL_CODES.includes(c))]).toEqual([false, true]);
  }, 30_000);
});

describe("piayn service", () => {
  test("print: the unit on stdout, nothing written, no systemctl, the home not made", () => {
    const w = world();
    const r = cli(w, ["service", "print", ...SERVE, "--home", "piayn-home"]);
    expect([r.code, r.err]).toEqual([0, ""]);
    expect(r.out).toBe(unitText({ exec: BUN, repo: ROOT, serve: [...SERVE, "--home", join(w.home, "piayn-home")], env: { PATH: w.path } }));
    expect(r.out).toContain(`\n${exec(` --home ${join(w.home, "piayn-home")}`)}\n`);
    expect(r.out).toContain(`\nWorkingDirectory=${ROOT}\n`);
    expect(r.out).toContain(`\nEnvironment="PATH=${w.path}"\n`);
    expect([existsSync(join(w.home, ".config")), existsSync(join(w.home, "piayn-home")), untouched(w)]).toEqual([false, false, true]);
  }, 30_000);

  test("install writes it (644) and prints what to run; the same again changes nothing; another refuses with the difference; --force replaces it", () => {
    const w = world();
    const first = cli(w, ["service", "install", ...SERVE]);
    expect([first.code, first.err]).toEqual([0, ""]);
    const text = readFileSync(w.unit, "utf8");
    expect(text).toBe(cli(w, ["service", "print", ...SERVE]).out);
    expect(statSync(w.unit).mode & 0o777).toBe(0o644);
    expect(first.out).toContain(`wrote ${w.unit}`);
    for (const line of ["systemctl --user daemon-reload", "systemctl --user enable --now piayn", "journalctl --user -u piayn -f", "systemctl --user disable --now piayn"]) expect(first.out).toContain(line);
    expect(first.out).toContain(`${BUN} ${ROOT}/bin/piayn.ts service uninstall`);

    const same = cli(w, ["service", "install", ...SERVE]);
    expect([same.code, same.out.includes("already"), readFileSync(w.unit, "utf8")]).toEqual([0, true, text]);

    const other = cli(w, ["service", "install", "--host", "100.64.0.7", "--port", "18791"]);
    expect(other.code).toBe(1);
    expect(other.err).toContain(`- ${exec()}`);
    expect(other.err).toContain(`+ ${exec().replace("18790", "18791")}`);
    expect(other.err).toContain("--force");
    expect(other.err).not.toContain("- WorkingDirectory"); // only the lines that differ
    expect(readFileSync(w.unit, "utf8")).toBe(text);

    // (a umask that leaves others nothing still gives the usual 644)
    const forced = Bun.spawnSync(["sh", "-c", 'umask 077; exec "$@"', "sh", BUN, join(ROOT, "bin/piayn.ts"), "service", "install", "--force", "--host", "100.64.0.7", "--port", "18791"], { env: { PATH: w.path, HOME: w.home, ...w.sd.env }, cwd: w.home, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
    expect(forced.exitCode).toBe(0);
    expect(readFileSync(w.unit, "utf8")).toContain(`\n${exec().replace("18790", "18791")}\n`);
    expect(statSync(w.unit).mode & 0o777).toBe(0o644);
    expect(forced.stdout.toString()).toContain("systemctl --user daemon-reload && systemctl --user restart piayn");

    // a unit that piayn did not write is not replaced without --force either
    writeFileSync(w.unit, "[Service]\nExecStart=/bin/true\n");
    const foreign = cli(w, ["service", "install", ...SERVE]);
    expect([foreign.code, foreign.err.includes("--force"), foreign.err.includes("piayn did not write it"), readFileSync(w.unit, "utf8")]).toEqual([1, true, true, "[Service]\nExecStart=/bin/true\n"]);
    // a link there (systemctl link): kept without --force; --force puts a file in its place, what it pointed to untouched
    const target = join(w.dir, "linked.service");
    writeFileSync(target, "[Service]\nExecStart=/bin/true\n");
    rmSync(w.unit);
    symlinkSync(target, w.unit);
    const linked = cli(w, ["service", "install", ...SERVE]);
    expect([linked.code, linked.err.includes("a link"), lstatSync(w.unit).isSymbolicLink()]).toEqual([1, true, true]);
    expect(cli(w, ["service", "install", "--force", ...SERVE]).code).toBe(0);
    expect([lstatSync(w.unit).isFile(), readFileSync(w.unit, "utf8") === text, readFileSync(target, "utf8")]).toEqual([true, true, "[Service]\nExecStart=/bin/true\n"]);
    expect(untouched(w)).toBe(true);
  }, 60_000);

  test("uninstall: refused while enabled (a .wants link) or for a unit piayn did not write; removes it otherwise; nothing to remove is fine", () => {
    const w = world();
    expect(cli(w, ["service", "install", ...SERVE]).code).toBe(0);
    const wants = join(w.home, ".config", "systemd", "user", "default.target.wants");
    mkdirSync(wants);
    symlinkSync(w.unit, join(wants, "piayn.service"));
    const enabled = cli(w, ["service", "uninstall"]);
    expect([enabled.code, enabled.err.includes("systemctl --user disable --now piayn"), existsSync(w.unit)]).toEqual([1, true, true]);
    rmSync(join(wants, "piayn.service"));
    // enabled for this boot only (systemctl --user enable --runtime: $XDG_RUNTIME_DIR/systemd/user), or required
    const runtime = join(w.dir, "run"), req = join(runtime, "systemd", "user", "default.target.requires");
    mkdirSync(req, { recursive: true });
    symlinkSync(w.unit, join(req, "piayn.service"));
    const runtimeEnabled = cli(w, ["service", "uninstall"], { XDG_RUNTIME_DIR: runtime });
    expect([runtimeEnabled.code, runtimeEnabled.err.includes("default.target.requires"), existsSync(w.unit)]).toEqual([1, true, true]);

    writeFileSync(w.unit, "[Service]\nExecStart=/bin/true\n");
    const foreign = cli(w, ["service", "uninstall"]);
    expect([foreign.code, foreign.err.includes("--force"), existsSync(w.unit)]).toEqual([1, true, true]);
    expect(cli(w, ["service", "install", "--force", ...SERVE]).code).toBe(0);

    // a link (systemctl link) or a folder there: not removed without --force; a folder never
    const target = join(w.dir, "linked.service");
    writeFileSync(target, readFileSync(w.unit, "utf8"));
    rmSync(w.unit);
    symlinkSync(target, w.unit);
    expect(cli(w, ["service", "uninstall"]).code).toBe(1);
    expect(cli(w, ["service", "uninstall", "--force"]).code).toBe(0);
    expect([existsSync(w.unit), existsSync(target)]).toEqual([false, true]);
    mkdirSync(w.unit);
    const folder = cli(w, ["service", "uninstall", "--force"]);
    expect([folder.code, folder.err.includes("is a folder"), lstatSync(w.unit).isDirectory()]).toEqual([1, true, true]);
    expect(cli(w, ["service", "install", "--force", ...SERVE]).code).toBe(1);
    rmSync(w.unit, { recursive: true });
    expect(cli(w, ["service", "install", ...SERVE]).code).toBe(0);

    const gone = cli(w, ["service", "uninstall"]);
    expect([gone.code, gone.err, existsSync(w.unit)]).toEqual([0, "", false]);
    expect(gone.out).toContain(`removed ${w.unit}`);
    expect(gone.out).toContain("systemctl --user daemon-reload");
    const none = cli(w, ["service", "uninstall"]);
    expect([none.code, none.out.includes("no unit")]).toEqual([0, true]);
    expect(lstatSync(wants).isDirectory()).toBe(true); // (systemctl's folder is left alone)
    expect(untouched(w)).toBe(true);
  }, 60_000);

  test("the environment: piayn's settings copied when set (a relative home resolved), keys and test switches never; $XDG_CONFIG_HOME when absolute", () => {
    const w = world();
    const r = cli(w, ["service", "print", "--home", "~/ph"], { PIAYN_HOME: "rel/home", PIAYN_MODELS_JSON: "~/m.json", PIAYN_THINKING: "high", CLIPROXYAPI_API_KEY: "sk-unit-secret", PIAYN_HDR_X_KEY: "hdr-unit-secret", PIAYN_STUB: "1", PIAYN_GH: "/x/gh", PIAYN_SANDBOX_NET: "off" });
    expect(r.code).toBe(0);
    // (serve would resolve a relative path from the unit's working directory, the checkout: made absolute from here)
    expect(r.out.match(/^Environment=.*$/gm)).toEqual([`Environment="PATH=${w.path}"`, `Environment="PIAYN_HOME=${join(w.home, "rel/home")}"`, `Environment="PIAYN_THINKING=high"`, `Environment="PIAYN_MODELS_JSON=${join(w.home, "m.json")}"`]);
    expect(r.out).toContain(` --home ${join(w.home, "ph")}\n`);
    for (const s of ["sk-unit-secret", "hdr-unit-secret", "PIAYN_STUB", "PIAYN_GH", "SANDBOX"]) expect(r.out).not.toContain(s);
    expect(r.err).toContain("PIAYN_SANDBOX_NET is set here and not given to the service");

    const xdg = join(w.dir, "xdg");
    expect(cli(w, ["service", "install", ...SERVE], { XDG_CONFIG_HOME: xdg }).code).toBe(0);
    expect([existsSync(join(xdg, "systemd", "user", "piayn.service")), existsSync(w.unit)]).toEqual([true, false]);
    expect(cli(w, ["service", "install", ...SERVE], { XDG_CONFIG_HOME: "relative" }).code).toBe(0);
    expect(existsSync(w.unit)).toBe(true);
  }, 60_000);

  test("usage: no or an unknown subcommand, an option serve does not take, a bad value: exit 2, nothing written", () => {
    const w = world();
    for (const [args, msg] of [
      [["service"], "install, uninstall or print"],
      [["service", "start"], "install, uninstall or print"],
      [["service", "install", "--sandbox-net", "off"], "go away"],
      [["service", "install", "--bogus"], "--bogus"],
      [["service", "install", "stray"], "stray"],
      [["service", "install", "--port", "99999"], "--port must be a number"],
      [["service", "install", "--port"], "--port needs a value"],
      [["service", "install", "--port", "--host"], "--port needs a value"],
      [["service", "install", "--thinking", "bogus"], "--thinking must be one of"],
      [["service", "install", "--code-mode", "bogus"], "--code-mode must be one of"],
      [["service", "install", "--auth", "bogus"], "--auth must be"],
      [["service", "install", "--model", "a\nb"], "control character"],
      [["service", "install", "--port", "99999", "--port", "80"], "--port is given twice"],
      [["service", "install", "--home", ""], "--home needs a non-empty directory"],
      [["service", "install", "--home", " "], "--home needs a non-empty directory"],
      [["service", "install", "--host", "0.0.0.0"], "refusing to bind 0.0.0.0"],
      [["service", "install", "--host", "192.168.1.5"], "refusing to bind 192.168.1.5 without login"],
      [["service", "print", "--force"], "--force"],
      [["service", "uninstall", "--port", "1"], "--port"],
    ] as const) {
      const r = cli(w, [...args]);
      expect([args.join(" "), r.code, r.err.includes(msg)]).toEqual([args.join(" "), 2, true]);
    }
    // the settings the unit copies, checked as serve checks them when no option stands in for them
    for (const [env, msg] of [
      [{ PIAYN_MODEL: "a\nb" }, "PIAYN_MODEL has a control character"],
      [{ PIAYN_PORT: "abc" }, "--port must be a number from 0 to 65535 (got abc) (from PIAYN_PORT)"],
      [{ PIAYN_THINKING: "bogus" }, "(from PIAYN_THINKING)"],
      [{ PIAYN_AUTH: "bogus" }, "(from PIAYN_AUTH)"],
      [{ PIAYN_CODE_MODE: "x" }, "(from PIAYN_CODE_MODE)"],
      [{ PIAYN_HOST: "" }, "refusing to bind (empty)"],
      [{ PIAYN_HOST: "10.0.0.1" }, "from PIAYN_HOST"],
    ] as const) {
      const bad = cli(w, ["service", "install"], env);
      expect([JSON.stringify(env), bad.code, bad.err.includes(msg)]).toEqual([JSON.stringify(env), 2, true]);
    }
    expect(cli(w, ["service", "print", "--port", "18790", "--host", "127.0.0.1"], { PIAYN_PORT: "abc", PIAYN_HOST: "10.0.0.1" }).code).toBe(0); // (the options win)
    expect(cli(w, ["service", "print", "--host", "10.0.0.1", "--auth", "token"], { PIAYN_ALLOW_HOST: "10.0.0.1" }).code).toBe(0);
    // --supervise is always there, once
    expect(cli(w, ["service", "print", "--supervise", ...SERVE]).out).toContain(`\n${exec()}\n`);
    expect([existsSync(join(w.home, ".config")), untouched(w)]).toEqual([false, true]);
  }, 60_000);

  // (Stage 6.4p) scripts/service-check.sh runs against the real user manager, but only when asked, and only on units of
  // its own: transient piayn-test-<id>* units it stops; never the production unit, a unit file or a reload
  test("scripts/service-check.sh: does nothing without PIAYN_SERVICE_CHECK=1; only ever its own piayn-test-* units", () => {
    const script = join(ROOT, "scripts", "service-check.sh");
    expect(statSync(script).mode & 0o111).not.toBe(0);
    const w = world();
    const r = Bun.spawnSync([script], { env: { PATH: w.path, HOME: w.home }, stdout: "pipe", stderr: "pipe", timeout: 30_000 });
    expect([r.exitCode, r.stdout.toString().startsWith("skip: PIAYN_SERVICE_CHECK=1"), r.stderr.toString(), untouched(w)]).toEqual([0, true, "", true]);
    const text = readFileSync(script, "utf8");
    const code = text.split("\n").filter((l) => !/^\s*#/.test(l)).join("\n");
    // every unit it names is piayn-test-$ID…: the names it starts (systemd-run --unit=) and the ones it stops (UNITS)
    expect([...code.matchAll(/--unit="\$(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["S", "unit"]);
    expect([...code.matchAll(/^\s*(\w+)=piayn-test-\$\{?ID\}?\w*;?/gm)].map((m) => m[1]).sort()).toEqual(["L", "S", "U"]);
    expect([...code.matchAll(/\brun "\$(\w+)"/g)].map((m) => m[1]).sort()).toEqual(["L", "U"]);
    // systemctl only to look, stop and forget its own units; no unit file, reload, enable or start
    expect([...new Set([...code.matchAll(/\bsc (\S+)/g)].map((m) => m[1]))].sort()).toEqual(["reset-failed", "show", "stop"]);
    expect(code.split("\n").filter((l) => !/^\s*echo /.test(l)).join("\n").match(/systemctl --user (\S+)/g)).toEqual(["systemctl --user \"$@\";", "systemctl --user list-units"]);
    for (const bad of ["daemon-reload", "enable", ".config/systemd", "service install", "--unit=piayn ", "--unit=piayn.", "~/.piayn", "$HOME/.piayn", "tmux"]) expect([bad, code.includes(bad)]).toEqual([bad, false]);
    expect(code).toContain('[ "${PIAYN_SERVICE_CHECK:-}" != 1 ]');
    expect(code).toContain("trap cleanup EXIT");
    expect(code).toContain("--host 127.0.0.1");
  });

  test("help: `piayn help service` and `piayn service --help` list the subcommands and every option it passes on", () => {
    expect(COMMANDS).toContain("service");
    expect(earlyRequest(["service", "--help"])).toEqual({ help: "service" });
    expect(earlyRequest(["service", "install", "-h"])).toEqual({ help: "service" });
    const h = helpText("service");
    for (const s of ["piayn service install", "piayn service uninstall", "piayn service print", "--force", "systemctl --user", "KillMode=mixed", ...SERVICE_VALUE_OPTIONS.map((o) => `--${o}`), ...SERVICE_FLAGS.map((o) => `--${o}`)]) expect([s, h.includes(s)]).toEqual([s, true]);
    expect(helpText()).toContain("  service ");
    const w = world();
    const r = cli(w, ["help", "service"]);
    expect([r.code, r.out]).toEqual([0, `${h}`]);
  }, 30_000);
});
