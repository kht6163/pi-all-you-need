// Ops polish (Stage 2.5v): `piayn --help` / `help <command>` / `<command> --help` (src/cli-help.ts, every option
// bin/piayn.ts reads is listed), `piayn --version` / `version` and src/version.ts, none of which creates a home
// directory; GET /api/version (no paths); a port in use (checkPort / listenError / PortInUse -> exit 4, also under
// --supervise); SIGHUP stopping the server like SIGTERM; --port validation. Real servers run with PIAYN_STUB=1, a temp
// PIAYN_HOME and HOME, on 127.0.0.1 and a random port. Run:
//   bun test tests/cli.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { COMMANDS, earlyRequest, helpText } from "../src/cli-help.ts";
import { checkPort, listenError, PortInUse } from "../src/server.ts";
import { FATAL_CODES } from "../src/supervise.ts";
import { gitSha, pkgVersion, versionInfo, versionLine } from "../src/version.ts";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-cli-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const env = (extra: Record<string, string> = {}) => {
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", ...extra })) if (v !== undefined) e[k] = v;
  return e;
};
/** Runs bin/piayn.ts to its end: { code, out, err }. */
function cli(args: string[]) {
  const r = Bun.spawnSync([BUN, join(ROOT, "bin/piayn.ts"), ...args], { env: env(), stdout: "pipe", stderr: "pipe", timeout: 30000 });
  return { code: r.exitCode, out: r.stdout.toString(), err: r.stderr.toString() };
}
type Proc = { p: ReturnType<typeof Bun.spawn>; base: string; out: () => string };
function spawnServe(home: string, port: number, extra: string[] = []): Proc {
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port), ...extra], { env: env(), stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  (async () => { try { for await (const c of p.stdout as ReadableStream<Uint8Array>) out += dec.decode(c); } catch {} })();
  (async () => { try { for await (const c of p.stderr as ReadableStream<Uint8Array>) out += dec.decode(c); } catch {} })();
  return { p, base: `http://127.0.0.1:${port}`, out: () => out };
}
async function waitFor(what: string, cond: () => boolean, ms = 30000) {
  const until = Date.now() + ms;
  while (Date.now() < until) { if (cond()) return; await Bun.sleep(50); }
  throw new Error(`timed out waiting for ${what}`);
}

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
    const src = readFileSync(join(ROOT, "bin/piayn.ts"), "utf8");
    const opts = new Set([...src.matchAll(/flag\("([a-z-]+)"/g), ...src.matchAll(/argv\.includes\("--([a-z-]+)"\)/g)].map((m) => m[1]));
    opts.delete("workspace"); // removed in 2.1i: only its refusal remains
    // which command reads which option (the rest are global)
    const by: Record<string, string[]> = {
      serve: ["host", "port", "model", "sandbox-net", "thinking", "code-mode", "auth", "allowed-host", "secure-cookie", "supervise"],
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
    for (const v of ["PIAYN_HOST", "PIAYN_PORT", "PIAYN_AUTH", "PIAYN_MODEL", "PIAYN_THINKING", "PIAYN_CODE_MODE", "PIAYN_SANDBOX_NET", "PIAYN_ALLOWED_HOSTS", "PIAYN_SECURE_COOKIE", "PIAYN_ALLOWED_ORIGINS"]) {
      expect(src).toContain(v);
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
    for (const p of ["99999", "http", "-1", "8788x"]) {
      const r = cli(["serve", "--home", home, "--port", p]);
      expect([p, r.code, r.err.includes("--port must be a number from 0 to 65535")]).toEqual([p, 2, true]);
    }
    expect(existsSync(home)).toBe(false);
  }, 60000);
});

describe("Stage 2.5v: version metadata", () => {
  test("pkgVersion / gitSha / versionLine", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(pkgVersion()).toBe(pkg.version);
    const odd = join(tmp, "odd-pkg");
    mkdirSync(odd, { recursive: true });
    expect(pkgVersion(odd)).toBe("0.0.0"); // no package.json
    writeFileSync(join(odd, "package.json"), JSON.stringify({ version: "1.2.3\n<script>" }));
    expect(pkgVersion(odd)).toBe("0.0.0");
    writeFileSync(join(odd, "package.json"), "{bad");
    expect(pkgVersion(odd)).toBe("0.0.0");
    expect(gitSha(odd)).toBeUndefined(); // not a checkout (tmpdir is outside any repo)
    const sha = gitSha();
    if (sha !== undefined) expect(sha).toMatch(/^[0-9a-f]{4,40}$/);
    expect(versionLine({ version: "1.0.0", commit: "abc1234", bun: "1.4.3" })).toBe("piayn 1.0.0 (abc1234, bun 1.4.3)");
    expect(versionLine({ version: "1.0.0", bun: "1.4.3" })).toBe("piayn 1.0.0 (bun 1.4.3)");
    expect(Object.keys(versionInfo()).sort()).toEqual(sha ? ["bun", "commit", "version"] : ["bun", "version"]);
  });
});

describe("Stage 2.5v: the port", () => {
  test("listenError / checkPort", () => {
    const e = listenError({ code: "EADDRINUSE", message: "Failed to start server. Is port 5 in use?" }, "127.0.0.1", 5);
    expect(e).toBeInstanceOf(PortInUse);
    expect(e.message).toBe("port 5 on 127.0.0.1 is already in use (is piayn already running? pick another with --port)");
    const other = listenError({ code: "EADDRNOTAVAIL", message: "Failed to listen at 1.2.3.4" }, "1.2.3.4", 5);
    expect(other).not.toBeInstanceOf(PortInUse);
    expect(other.message).toBe("could not listen on 1.2.3.4:5: EADDRNOTAVAIL Failed to listen at 1.2.3.4");
    const held = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      expect(() => checkPort("127.0.0.1", held.port)).toThrow(PortInUse);
    } finally { held.stop(true); }
    checkPort("127.0.0.1", held.port); // free again: no error, and it lets go of it
    checkPort("127.0.0.1", held.port);
    checkPort("127.0.0.1", 0);
    expect(FATAL_CODES).toContain(4);
  });

  test("serve on a port in use: exit 4 with a clear message, before anything starts; --supervise stops too", async () => {
    const held = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    try {
      const s = spawnServe(join(tmp, "home-busy"), held.port);
      expect(await s.p.exited).toBe(4);
      await waitFor("the message", () => s.out().includes("already in use"), 5000);
      expect(s.out()).toContain(`piayn: port ${held.port} on 127.0.0.1 is already in use (is piayn already running? pick another with --port)`);
      expect(s.out()).not.toContain("piayn listening");
      const logFile = join(tmp, "home-busy", "logs", "server.log");
      expect(existsSync(logFile) ? readFileSync(logFile, "utf8") : "").not.toContain("resum"); // the agent never opened
      // the lock was let go: the same home serves once the port is free (below, on another port)
      const sv = spawnServe(join(tmp, "home-busy"), held.port, ["--supervise"]);
      expect(await sv.p.exited).toBe(4);
      await waitFor("the supervisor's last line", () => sv.out().includes("(code 4); exiting"), 5000);
    } finally { held.stop(true); }
    const ok = spawnServe(join(tmp, "home-busy"), freePort());
    try {
      await waitFor("the server", () => ok.out().includes("piayn listening"));
    } finally { ok.p.kill("SIGTERM"); await ok.p.exited; }
  }, 90000);
});

describe("Stage 2.5v: GET /api/version and SIGHUP", () => {
  test("version route (no paths, GET only), the listening line names the version, SIGHUP stops gracefully", async () => {
    const home = join(tmp, "home-ver");
    const s = spawnServe(home, freePort());
    let code: number | null = null;
    try {
      await waitFor("the server", () => s.out().includes("piayn listening"));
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
      s.p.kill("SIGHUP");
      code = await s.p.exited;
    } finally { if (code === null) { s.p.kill("SIGKILL"); await s.p.exited; } }
    expect(code).toBe(0);
    expect(s.out()).toContain("SIGHUP: shutting down");
  }, 60000);
});
