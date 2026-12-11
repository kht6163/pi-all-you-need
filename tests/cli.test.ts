// Ops polish (Stage 2.5v): `piayn --help` / `help <command>` / `<command> --help` (src/cli-help.ts, every option
// bin/piayn.ts reads is listed), `piayn --version` / `version` and src/version.ts, none of which creates a home
// directory; GET /api/version (no paths); a port in use (listenError / PortInUse -> exit 4, also under --supervise);
// (Stage 11.9l, D595) the port open before the server is ready, answering "starting" (src/early-listen.ts), never by a
// second serve of the same home (exit 3); SIGHUP stopping the server like SIGTERM; --port validation. Real servers run with PIAYN_STUB=1, a temp
// PIAYN_HOME and HOME, on 127.0.0.1 and a random port. Run:
//   bun test tests/cli.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS, earlyRequest, helpText } from "../src/cli-help.ts";
import { listenError, PortInUse } from "../src/server.ts";
import { FATAL_CODES } from "../src/supervise.ts";
import { gitSha, pkgVersion, versionInfo, versionLine } from "../src/version.ts";
import { mentions } from "./helpers/ast-names.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { callSites, lit } from "./helpers/ts-calls.ts";
import { poll } from "./helpers/poll.ts";
import { piaynCli, spawnServe, waitLog } from "./helpers/server.ts";

cleanEnv();

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = tmpHome("piayn-cli-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
/** Runs bin/piayn.ts to its end with the fake home: { code, out (stdout and stderr), err }. */
const cli = (args: string[]) => piaynCli(args, { HOME: testHome, PIAYN_STUB: "1" });

describe("Stage 2.5v: --help", () => {
  test("earlyRequest: help and version before any command", () => {
    expect(earlyRequest([])).toBeUndefined();
    expect(earlyRequest(["serve", "--port", "1"])).toBeUndefined();
    expect(earlyRequest(["--help"])).toEqual({ help: undefined });
    expect(earlyRequest(["-h"])).toEqual({ help: undefined });
    expect(earlyRequest(["help"])).toEqual({ help: undefined });
    expect(earlyRequest(["help", "serve"])).toEqual({ help: "serve" });
    expect(earlyRequest(["serve", "--help"])).toEqual({ help: "serve" });
    expect(earlyRequest(["--home", "/x", "--help"])).toEqual({ help: undefined });
    expect(earlyRequest(["version"])).toEqual({ version: true });
    expect(earlyRequest(["--version"])).toEqual({ version: true });
    expect(earlyRequest(["-V"])).toEqual({ version: true });
    expect(earlyRequest(["serve", "--version"])).toEqual({ version: true });
  });

  test("every option bin/piayn.ts reads is in its command's help; every command has one", () => {
    // (Stage 11.7b, D585: the calls as the parser reads them) flag("x", ...) and argv.includes("--x")
    const calls = callSites("bin/piayn.ts");
    const opts = new Set([
      ...calls.filter((c) => c.callee === "flag").map((c) => lit(c.args[0])),
      ...calls.filter((c) => c.callee === "argv.includes").map((c) => lit(c.args[0])?.replace(/^--/, "")),
    ]);
    expect(opts.has(undefined)).toBe(false); // (every one names its option as a literal)
    expect(opts.size).toBeGreaterThan(10);
    opts.delete("workspace"); // removed in 2.1i: only its refusal remains
    // which command reads which option (the rest are global)
    const by: Record<string, string[]> = {
      serve: ["host", "port", "model", "thinking", "code-mode", "auth", "allowed-host", "secure-cookie", "supervise", "no-supervise"],
      init: ["import-pi", "force"],
      "import-pi-auth": ["providers", "include-oauth", "force"],
    };
    const known = new Set([...Object.values(by).flat(), "home"]);
    expect([...opts].filter((o) => !known.has(o))).toEqual([]);
    for (const [cmd, list] of Object.entries(by)) for (const o of list) expect([cmd, o, helpText(cmd).includes(`--${o}`)]).toEqual([cmd, o, true]);
    for (const cmd of COMMANDS) { expect(helpText(cmd)).toContain("--home DIR"); expect(helpText(cmd)).toContain(`piayn ${cmd}`); }
    const all = helpText();
    for (const cmd of COMMANDS) expect(all).toContain(`  ${cmd}`);
    // the environment variables serve reads stand next to their options
    for (const v of ["PIAYN_HOST", "PIAYN_PORT", "PIAYN_AUTH", "PIAYN_MODEL", "PIAYN_THINKING", "PIAYN_CODE_MODE", "PIAYN_ALLOWED_HOSTS", "PIAYN_SECURE_COOKIE", "PIAYN_ALLOWED_ORIGINS"]) {
      expect([v, mentions(["bin/piayn.ts"], v)]).toEqual([v, true]);
      expect(helpText("serve")).toContain(v);
    }
    expect(helpText("serve")).toContain("SIGHUP");
    expect(helpText("serve")).toContain("4 the port is in use");
  });

  test("help and version exit 0 and never create the home directory; a bad command or port exits 2", () => {
    const home = join(tmp, "never-made");
    for (const args of [["--help"], ["-h"], ["help"], ["help", "serve"], ["serve", "--help"], ["import-pi-auth", "--help"], ["--home", home, "--help"]]) {
      const r = cli([...args, "--home", home]);
      expect([args.join(" "), r.code, r.err]).toEqual([args.join(" "), 0, ""]);
      expect(r.out).toContain(args.includes("serve") ? "piayn serve [options]" : args.includes("import-pi-auth") ? "piayn import-pi-auth" : "Usage: piayn <command>");
    }
    const v = versionInfo();
    for (const args of [["version"], ["--version"], ["-V"], ["serve", "--version"]]) {
      const r = cli([...args, "--home", home]);
      expect([args.join(" "), r.code, r.out]).toEqual([args.join(" "), 0, `${versionLine(v)}\n`]);
    }
    expect(existsSync(home)).toBe(false);
    const bad = cli(["bogus", "--home", home]);
    expect([bad.code, bad.err.includes("piayn --help")]).toEqual([2, true]);
    for (const p of ["99999", "http", "-1", "18788x"]) {
      const r = cli(["serve", "--home", home, "--port", p]);
      expect([p, r.code, r.err.includes("--port must be a number from 0 to 65535")]).toEqual([p, 2, true]);
    }
    expect(existsSync(home)).toBe(false);
  }, 60000);
});

describe("Stage 2.5v: version metadata", () => {
  test("pkgVersion / gitSha / versionLine", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    // Stage 3.9k: a date version YYYY.M.D (no leading zeros), -N for a later push the same day
    expect(pkg.version).toMatch(/^20\d\d\.(?:[1-9]|1[0-2])\.(?:[1-9]|[12]\d|3[01])(?:-[2-9]|-[1-9]\d+)?$/);
    expect(pkgVersion()).toBe(pkg.version);
    const odd = join(tmp, "odd-pkg");
    mkdirSync(odd, { recursive: true });
    expect(pkgVersion(odd)).toBe("0.0.0"); // no package.json
    writeFileSync(join(odd, "package.json"), JSON.stringify({ version: "1.2.3\n<script>" }));
    expect(pkgVersion(odd)).toBe("0.0.0");
    writeFileSync(join(odd, "package.json"), JSON.stringify({ version: "2026.10.26-2" }));
    expect(pkgVersion(odd)).toBe("2026.10.26-2"); // a second push the same day
    writeFileSync(join(odd, "package.json"), "{bad");
    expect(pkgVersion(odd)).toBe("0.0.0");
    expect(gitSha(odd)).toBeUndefined(); // not a checkout (tmpdir is outside any repo)
    const sha = gitSha();
    if (sha !== undefined) expect(sha).toMatch(/^[0-9a-f]{4,40}$/);
    expect(versionLine({ version: "1.0.0", commit: "abc1234", bun: "1.4.3" })).toBe("piayn 1.0.0 (abc1234, bun 1.4.3)");
    expect(versionLine({ version: "1.0.0", bun: "1.4.3" })).toBe("piayn 1.0.0 (bun 1.4.3)");
    expect(Object.keys(versionInfo()).sort()).toEqual(sha ? ["bun", "commit", "install", "version"] : ["bun", "install", "version"]);
    expect(versionInfo().install).toBe("checkout"); // (Stage 10.9s) this worktree / clone
  });
});

describe("Stage 2.5v: the port", () => {
  test("listenError", () => {
    // (Stage 11.9n) Bun.serve's failure on macOS and Windows, whatever the cause (and on Linux for a port in use): the
    // port is probed again with Bun.listen, which names the real errno
    const guess = (port: number) => ({ code: "EADDRINUSE", errno: 0, syscall: "listen", message: `Failed to start server. Is port ${port} in use?` });
    const held = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    let free: number;
    try {
      const e = listenError(guess(held.port), "127.0.0.1", held.port);
      expect(e).toBeInstanceOf(PortInUse);
      expect(e.message).toBe(`port ${held.port} on 127.0.0.1 is already in use (is piayn already running? pick another with --port)`);
    } finally { free = held.port; held.stop(true); }
    // the probe binds: the cause cannot be told, so not "in use"
    const unknown = listenError(guess(free), "127.0.0.1", free);
    expect(unknown).not.toBeInstanceOf(PortInUse);
    expect(unknown.message).toBe(`could not listen on 127.0.0.1:${free}: Failed to start server. Is port ${free} in use?`);
    const LATE = "100.64.0.1"; // (a Tailscale address this computer does not have, as tests/supervise.test.ts)
    if (!Object.values(networkInterfaces()).flat().some((x) => x?.address === LATE)) {
      const late = listenError(guess(18793), LATE, 18793);
      expect(late).not.toBeInstanceOf(PortInUse);
      expect(late.message).toStartWith(`could not listen on ${LATE}:18793: EADDRNOTAVAIL`);
    }
    const other = listenError({ code: "EADDRNOTAVAIL", message: "Failed to listen at 1.2.3.4" }, "1.2.3.4", 5);
    expect(other).not.toBeInstanceOf(PortInUse);
    expect(other.message).toBe("could not listen on 1.2.3.4:5: EADDRNOTAVAIL Failed to listen at 1.2.3.4");
    expect(FATAL_CODES).toContain(4);
  });

  test("serve on a port in use: exit 4 with a clear message, before anything starts; --supervise stops too; once free: GET /api/version (no paths, GET only), the listening line names the version, SIGHUP stops gracefully", async () => {
    const held = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      const s = await spawnServe({ home: join(tmp, "home-busy"), env: { HOME: testHome }, port: held.port });
      expect(await s.p.exited).toBe(4);
      await poll("the message", () => s.out().includes("already in use"), { ms: 5000, every: 50 });
      expect(s.out()).toContain(`piayn: port ${held.port} on 127.0.0.1 is already in use (is piayn already running? pick another with --port)`);
      expect(s.out()).not.toContain("piayn listening");
      expect(s.out()).not.toContain("piayn port open");
      const logFile = join(tmp, "home-busy", "logs", "server.log");
      expect(existsSync(logFile) ? readFileSync(logFile, "utf8") : "").not.toContain("resum"); // the agent never opened
      // the lock was let go: the same home serves once the port is free (below, on another port)
      const sv = await spawnServe({ home: join(tmp, "home-busy"), env: { HOME: testHome }, port: held.port, args: ["--supervise"] });
      expect(await sv.p.exited).toBe(4);
      await poll("the supervisor's last line", () => sv.out().includes("(code 4); exiting"), { ms: 5000, every: 50 });
    } finally { held.stop(true); }
    // (Stage 11.7s: the version route and SIGHUP on this serve, not one more)
    // (Stage 11.9l, D595) held before it is ready (PIAYN_STUB_READY_GATE: until that file is there): the port answers
    // "starting" — the page a 503 that reloads itself, the API a 503 server_starting, the event stream a 200 that names
    // its retry and ends, a file a 503 — and a request that would change state changes nothing
    const home = join(tmp, "home-busy");
    const gate = join(tmp, "ready-gate");
    const s = await spawnServe({ home, env: { HOME: testHome, PIAYN_STUB_READY_GATE: gate, PIAYN_STUB_STOP_GATE: `${gate}-stop` }, readyLine: "allowed Host values" }); // (serve()'s, past the dependency check: the phase is "start")
    let code: number | null = null;
    try {
      expect(s.out()).toContain(`piayn port open on ${s.base} (starting)`);
      const page = await fetch(`${s.base}/`, { headers: { "accept-language": "en-US,en;q=0.9" } });
      expect([page.status, page.headers.get("cache-control"), page.headers.get("retry-after")]).toEqual([503, "no-store", "1"]);
      const html = await page.text();
      expect(html).toContain('<meta http-equiv="refresh" content="1">');
      expect(html).toContain("piayn is starting. This page opens by itself when it is ready.");
      const api = await fetch(`${s.base}/api/version`);
      expect([api.status, api.headers.get("retry-after"), await api.json()]).toEqual([503, "1", { error: "piayn is starting", code: "server_starting", phase: "start" }]);
      const sse = await fetch(`${s.base}/api/sessions/events`);
      expect([sse.status, sse.headers.get("content-type"), await sse.text()]).toEqual([200, "text/event-stream; charset=utf-8", "retry: 1000\n: starting\n\n"]);
      expect((await fetch(`${s.base}/manifest.webmanifest`)).status).toBe(503);
      const made = await fetch(`${s.base}/api/sessions`, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: JSON.stringify({ title: "early" }) });
      expect(made.status).toBe(503);
      // a second serve of this home: the lock first, so it never opens its port (exit 3)
      const other = await spawnServe({ home, env: { HOME: testHome } });
      expect(await other.p.exited).toBe(3);
      expect(other.out()).not.toContain("piayn port open");
      expect(await fetch(`${other.base}/api/version`).then(() => "answered", () => "refused")).toBe("refused");
      writeFileSync(gate, "");
      await poll("the server", () => s.out().includes("piayn listening"), { ms: 30_000, every: 50 });
      expect(s.out()).toMatch(/answered 5 request\(s\) while starting/);
      expect((await (await fetch(`${s.base}/api/sessions`)).json()).sessions.map((x: any) => x.title)).not.toContain("early");
      const v = versionInfo();
      expect(s.out()).toContain(`(version ${v.version}${v.commit ? ` ${v.commit}` : ""}, auth off`);
      const r = await fetch(`${s.base}/api/version`);
      expect(r.status).toBe(200);
      expect(r.headers.get("cache-control")).toContain("no-store");
      const text = await r.text();
      expect(JSON.parse(text)).toEqual(v);
      for (const no of [home, tmp, BUN, testHome, ROOT]) expect(text).not.toContain(no);
      const post = await fetch(`${s.base}/api/version`, { method: "POST", headers: { origin: s.base, "content-type": "application/json" }, body: "{}" });
      expect(post.status).toBe(405);
      expect((await fetch(`${s.base}/api/version`, { headers: { origin: "http://evil.example" } })).status).toBe(403);
      // (Stage 11.9m, D595) the stop: held before its listener closes (PIAYN_STUB_STOP_GATE), every new request is
      // "piayn is restarting", an open event stream ends with no event (not logout); then the port closes and it exits
      const open = await fetch(`${s.base}/api/sessions/events`);
      const events = open.text();
      s.p.kill("SIGHUP");
      await poll("the stop", () => s.out().includes("SIGHUP: shutting down"), { ms: 10_000, every: 20 });
      const ended = await events;
      expect([ended.startsWith("retry: 1000\n"), ended.includes("event: logout"), ended.includes("event: gone")]).toEqual([true, false, false]);
      const stopApi = await fetch(`${s.base}/api/version`);
      expect([stopApi.status, await stopApi.json()]).toEqual([503, { error: "piayn is restarting", code: "server_starting", phase: "stop" }]);
      expect(await (await fetch(`${s.base}/`, { headers: { "accept-language": "en" } })).text()).toContain("piayn is restarting. This page opens by itself when it is ready.");
      const again = await fetch(`${s.base}/api/sessions/events`);
      expect([again.status, await again.text()]).toEqual([200, "retry: 1000\n: starting\n\n"]);
      writeFileSync(`${gate}-stop`, "");
      code = await s.p.exited;
    } finally { if (code === null) { s.p.kill("SIGKILL"); await s.p.exited; } }
    expect(code).toBe(0);
    expect(await fetch(`${s.base}/api/version`).then(() => "answered", () => "refused")).toBe("refused");
    await waitLog({ log: s.out }, "SIGHUP: shutting down"); // (stdout is read in its own loop: its end can come after the exit)
  }, 90000);
});
