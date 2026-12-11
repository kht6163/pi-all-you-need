// SSH groundwork (Stage 3.9a, D159, D167; the wiki's SSH remote projects design §4.6, §5, §10): the contract module
// src/ssh/types.ts (ids, the destination rules, states and reasons, limits, every error code with its texts in the four
// dictionaries; no import), and the fakes every later SSH stage tests with:
// - tests/fixtures/fake-ssh through tests/helpers/ssh.ts fakeSsh's wrapper: -V, the refused flags and -o options, -G
//   from its config (Host / Match blocks, the command line first), a master on a unix ControlPath with -O check / exit,
//   channels that run in the fake remote home (stdin, exit codes, the remote environment), a channel's command that
//   outlives its killed client with its stdin closed (the watchdog's case) and a dropped master, ProxyCommand=/bin/false
//   against a silent fallback, MaxSessions (refuse_after), the failure messages classify reads, delay / drop_after / motd,
//   host keys (unknown, accept-new into the file given, changed), a ProxyJump chain, the askpass login, the Windows
//   shells' answer to the family probe;
// - sshEnv's refusals (the one way a test server gets an ssh);
// - tests/helpers/sshd.ts: a private sshd with the system ssh (the fake remote home, no ~/.ssh read, a mux channel with
//   no config and a dummy destination, a ProxyJump through a second sshd, a first sight of a host key, sftp).
// No network beyond 127.0.0.1, never ~/.ssh.
// Run:
//   bun test tests/ssh-fixtures.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as T from "../src/ssh/types.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { NO_SSH, waitLog } from "./helpers/server.ts";
import { FAKE_SSH, fakeSsh, sshCallEnv, sshEnv, SSH_CONFIG_MARK, type FakeSsh } from "./helpers/ssh.ts";
import { privateSshd, REAL_SSH, sshdAvailable, type PrivateSshd } from "./helpers/sshd.ts";
import { webLibFiles } from "./helpers/web-lib.ts";
import { fileNode } from "./helpers/fn-ast.ts";
import { importsOf, lit, nodesIn, runtimeImports } from "./helpers/ts-calls.ts";
import ts from "typescript";

cleanEnv();
const tmp = tmpHome("piayn-ssh-fixtures-");
const procs: { kill: (s?: number | NodeJS.Signals) => void }[] = [];
afterAll(() => {
  for (const p of procs) try { p.kill("SIGKILL"); } catch {}
  // the remote commands a test left running on purpose (detached: their client was killed)
  const left = Bun.spawnSync(["pgrep", "-f", `sleep 7[0-9]\\.${TAG}`]).stdout.toString().split("\n").filter(Boolean);
  for (const pid of left) try { process.kill(Number(pid), "SIGKILL"); } catch {}
});

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-xf", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number);

// ---- the contract ---------------------------------------------------------------------------------------------------

const DICTS: Record<string, Record<string, string>> = (() => {
  for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
  return (globalThis as any).PiaynLocales;
})();
const placeholders = (v: string) => new Set([...v.matchAll(/\{\s*(\w+)\s*(?:,\s*plural\s*,|\})/g)].map((m) => m[1]!));

describe("the contract (src/ssh/types.ts)", () => {
  test("types.ts imports nothing (types and constants only, like src/mcp/types.ts)", () => {
    // (Stage 11.7b, D585: as the parser reads it - no import or export ... from of any kind, no import(), no require())
    expect([importsOf("src/ssh/types.ts"), nodesIn("src/ssh/types.ts", ts.isExportDeclaration).filter((e) => e.moduleSpecifier), runtimeImports("src/ssh/types.ts")]).toEqual([[], [], []]);
  });

  test("ids, names, the destination, the user and a named runtime (§4.1, §4.3)", () => {
    for (const id of ["h0123456789", "habcdefghij"]) expect([id, T.SSH_HOST_ID.test(id)]).toEqual([id, true]);
    for (const id of ["p0123456789", "m0123456789", "h012345678", "hABCDEFGHIJ"]) expect([id, T.SSH_HOST_ID.test(id)]).toEqual([id, false]);
    const dest = (d: string) => T.SSH_DEST.test(d) && d.length <= T.SSH_DEST_MAX && (d.match(/@/g) ?? []).length <= 1;
    for (const d of ["devbox", "u@devbox", "10.0.0.5", "host.example.com", "my_host-2", "u@h:22", "a+b"]) expect([d, dest(d)]).toEqual([d, true]);
    for (const d of ["", "-oProxyCommand=x", "h%h", "a b", "a/b", "a'b", 'a"b', "a$b", "a`b", "a\\b", "a!b", "u@v@h", "a\nb", "x".repeat(256)]) expect([d, dest(d)]).toEqual([d, false]);
    for (const u of ["u", "kht6163", "first.last", "a_b-c"]) expect([u, T.SSH_USER.test(u)]).toEqual([u, true]);
    for (const u of ["", "-u", "DOMAIN\\u", "u@d", "a b", "x".repeat(65)]) expect([u, T.SSH_USER.test(u)]).toEqual([u, false]);
    for (const r of ["/usr/local/bin/bun", "/home/u/.nvm/versions/node/v24.11.1/bin/node", "/opt/homebrew/Cellar/node@24/24.22.3_2/bin/node"]) expect([r, T.SSH_RUNTIME_POSIX.test(r)]).toEqual([r, true]);
    for (const r of ["bun", "/a b/bun", "/a;b", "/a$b", "/a$@", "/a@(b)", "~/bun", "/a~b", "/a%b"]) expect([r, T.SSH_RUNTIME_POSIX.test(r)]).toEqual([r, false]);
    for (const r of ["C:\\Program Files\\nodejs\\node.exe", "C:\\Program Files (x86)\\nodejs\\node.exe", "D:\\bun\\bun.exe"]) expect([r, T.SSH_RUNTIME_WIN32.test(r)]).toEqual([r, true]);
    for (const r of ["\\\\server\\share\\node.exe", "C:/node.exe", "C:\\a&b.exe", "C:\\a%PATH%.exe", "C:\\a\"b.exe", "C:\\a$b.exe", "C:\\a^b.exe"]) expect([r, T.SSH_RUNTIME_WIN32.test(r)]).toEqual([r, false]);
    expect(T.SSH_HOST_NAME_MAX).toBe(40);
  });

  test("states and reasons (§5.5): failed reasons retry, latched ones wait for the owner; one code per reason, ssh_<reason>", () => {
    expect(T.SSH_HOST_STATES).toEqual(["off", "idle", "connecting", "auth", "ready", "failed", "latched"]);
    expect([...T.SSH_FAILED_REASONS]).toEqual(["unreachable", "timeout", "dns", "helper_failed"]);
    expect(T.SSH_LATCHED_REASONS.filter((r) => (T.SSH_FAILED_REASONS as readonly string[]).includes(r))).toEqual([]);
    expect(T.SSH_REASONS.length).toBe(18); // (Stage 6.6q: unsafe_project went)
    expect(new Set(T.SSH_REASONS).size).toBe(T.SSH_REASONS.length);
    // Q11 (2nd decision): auth off is a risk taken, not a reason; ssh_missing / ssh_too_old are client_* (ssh_ssh_* read badly)
    for (const gone of ["auth_off", "ssh_missing", "ssh_too_old"]) expect((T.SSH_REASONS as readonly string[]).includes(gone)).toBe(false);
    const codes = Object.keys(T.SSH_ERRORS);
    expect(codes.slice(0, T.SSH_REASONS.length)).toEqual(T.SSH_REASONS.map((r) => `ssh_${r}`));
    expect(codes.filter((c) => (T.SSH_ERRORS as any)[c].group === "row")).toEqual([...T.SSH_ROW_REASONS]);
    expect(T.SSH_HELPER_MODES).toEqual(["fs", "run", "browse", "env", "env-dump", "reap", "hash", "mcp"]);
    expect(new Set(Object.values(T.SSH_FRAME)).size).toBe(Object.keys(T.SSH_FRAME).length);
    for (const v of Object.values(T.SSH_FRAME)) expect([v, v.length]).toEqual([v, 1]);
    expect([...T.SSH_SHELL_CHOICES]).toEqual(["auto", "bash", "pwsh", "powershell"]);
    expect([...T.SSH_OSES]).toEqual(["linux", "darwin", "windows"]);
  });

  test("error codes (§4.6): statuses by group, params as listed, no code taken from another feature's error list", () => {
    const codes = Object.entries(T.SSH_ERRORS);
    for (const [c, e] of codes) {
      if (e.group === "reason") expect([c, e.status]).toEqual([c, 503]);
      if (c.startsWith("bad_")) expect([c, e.status, e.group]).toEqual([c, 400, "request"]);
    }
    expect(codes.length).toBe(53); // (Stage 10.6r, D527: the keychain's nine; Stage 10.6v, D529: three more)
    expect("ssh_unsafe_project" in T.SSH_ERRORS).toBe(false); // (Stage 6.6q: made by nothing since 6.6a, D355)
    expect(T.SSH_ERRORS.ssh_client_too_old.params).toEqual(["version", "min"]);
    expect(T.SSH_ERRORS.ssh_runtime_too_old.params).toEqual(["runtime", "min"]);
    expect(T.SSH_ERRORS.host_exists.params).toEqual(["id", "name"]);
    expect(T.SSH_ERRORS.remote_unsupported.params).toEqual(["feature"]);
    expect([T.SSH_ERRORS.ssh_busy.status, T.SSH_ERRORS.resolve_rate.status, T.SSH_ERRORS.no_such_host.status]).toEqual([503, 429, 404]);
    expect([...T.SSH_REMOTE_OFF]).toEqual(["push"]); // (wave 7.6, D402: a remote project has MCP servers of its own)
    // the front's request error codes are one map (web/lib registerErrors): an SSH code must not mean something
    // else already (the shell's bad_shell is why the host's field is bad_host_shell). Since Stage 5.8l (D315) a code
    // whose text is its own err.<code> has no entry (one dictionary key per code: a second feature's same code fails the
    // dictionaries' duplicate-key check), so an entry here is a code read under another key: none may be an SSH code
    const taken = new Set<string>();
    for (const f of webLibFiles()) { // (Stage 8.1g: web/lib, public/lib.js and lib.d before)
      const src = readFileSync(f, "utf8");
      for (const m of src.matchAll(/^\s*([a-z_]+): "[a-z.]+\.[a-zA-Z_]+",?/gm)) taken.add(m[1]!);
      for (const m of src.matchAll(/[{,]\s*([a-z_]+): "[a-z]+(?:\.[a-z]+)*\.[a-zA-Z_]+"/g)) taken.add(m[1]!);
    }
    expect(taken.size).toBeGreaterThan(50);
    expect(codes.map(([c]) => c).filter((c) => taken.has(c))).toEqual([]);
  });

  test("texts (review I12): every code has err.<code> in every language, placeholders only of its params; a reason and a row code have deny.<code> with none", () => {
    expect(I18N_LOCALES.length).toBe(4);
    for (const loc of I18N_LOCALES) {
      const d = DICTS[loc]!;
      for (const [c, e] of Object.entries(T.SSH_ERRORS)) {
        const text = d[`err.${c}`];
        expect([loc, c, typeof text]).toEqual([loc, c, "string"]);
        expect([loc, c, [...placeholders(text!)].filter((p) => !e.params.includes(p))]).toEqual([loc, c, []]);
        if (e.group === "reason" || e.group === "row") {
          const deny = d[`deny.${c}`];
          expect([loc, c, typeof deny]).toEqual([loc, c, "string"]);
          expect([loc, c, placeholders(deny!).size]).toEqual([loc, c, 0]);
        }
      }
    }
    // the keys are this section's own: every one in the ssh section of ko.js, the section where the rule puts it
    // (Stage 11.7b, D585: each key's section is the last `// ---- <name>` comment the parser puts before it)
    const ko = fileNode("public/i18n/ko.js") as ts.SourceFile, sectionOf = new Map<string, string>();
    let section = "";
    for (const p of nodesIn(ko, ts.isPropertyAssignment)) {
      for (const r of ts.getLeadingCommentRanges(ko.text, p.getFullStart()) ?? []) section = /^\/\/ ---- (\S+)/.exec(ko.text.slice(r.pos, r.end))?.[1] ?? section;
      if (lit(p.name) !== undefined) sectionOf.set(lit(p.name)!, section);
    }
    expect(sectionOf.size).toBeGreaterThan(500);
    for (const c of Object.keys(T.SSH_ERRORS)) expect([c, sectionOf.get(`err.${c}`)]).toEqual([c, "ssh"]);
  });

  test("limits (§4, §5, §6): defaults inside their ranges, reserved short slots under the default budget", () => {
    const L = T.SSH_LIMITS;
    expect(L.channels.default).toBeGreaterThanOrEqual(L.channels.min);
    expect(L.channels.default).toBeLessThanOrEqual(L.channels.max);
    expect(L.shortSlots).toBeLessThan(L.channels.default);
    expect(L.channelsFloor).toBeGreaterThan(L.shortSlots);
    expect(L.idleMin.default).toBeGreaterThanOrEqual(L.idleMin.min);
    expect(L.idleMin.max).toBe(480);
    expect([L.frameBytes, L.lineBytes]).toEqual([16 * 1024 * 1024, 16 * 1024 * 1024]);
    expect(L.helperIdleMs).toBe(3 * L.heartbeatMs);
    expect([L.hops, L.resolvePerMin, L.authPrompts, L.authMs, L.answerBytes]).toEqual([4, 30, 5, 120_000, 1024]);
    // (a socket path's length: src/platform/sun-path.ts since Stage 10.5g — tests/ssh-platform.test.ts)
    expect("socketPath" in L).toBe(false);
    expect(T.SSH_MIN_VERSIONS.openssh).toEqual([8, 7]);
    expect(T.SSH_PATHS).toEqual({ hosts: "data/ssh/hosts.json", projects: "data/ssh/projects.json", knownHosts: "data/ssh/known_hosts", run: "data/run/ssh" });
    // every variable of SSH_ENV is one NO_SSH sets for every test server (tests/helpers/server.ts)
    expect(Object.values(T.SSH_ENV).filter((k) => !Object.keys(NO_SSH).includes(k))).toEqual([]);
    expect(Object.values(T.SSH_ENV).every((k) => k.startsWith("PIAYN_"))).toBe(true);
  });
});

// ---- the fake ssh ---------------------------------------------------------------------------------------------------

/**
 * piayn's fixed options of a config-reading call (§5.2), as the fake must take them. A master says SessionType=none
 * instead of -N: ssh refuses -N with any SessionType ("Cannot specify -N with -s/SessionType", checked on the private
 * sshd below), and the other calls need SessionType=default against a config's subsystem. `over`: the auth relay's three.
 */
const fixed = (session: "none" | "default" = "default", over: Record<string, string> = {}) => Object.entries({
  BatchMode: "yes", StrictHostKeyChecking: "yes", UpdateHostKeys: "no", ForwardAgent: "no", ForwardX11: "no", ClearAllForwardings: "yes",
  PermitLocalCommand: "no", RequestTTY: "no", Tunnel: "no", EscapeChar: "none", LogLevel: "ERROR", PasswordAuthentication: "no",
  KbdInteractiveAuthentication: "no", ConnectTimeout: "10", ServerAliveInterval: "15", ServerAliveCountMax: "3", ForkAfterAuthentication: "no",
  RemoteCommand: "none", StdinNull: "no", SessionType: session, VerifyHostKeyDNS: "no", ...over,
}).flatMap(([k, v]) => ["-o", `${k}=${v}`]);
const FIXED = fixed();
const MASTER = [...fixed("none"), "-M", "-o", "ControlMaster=yes"];
const chanArgs = (ctl: string) => ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${ctl}`, "-o", "ControlMaster=no", "-o", "ProxyCommand=/bin/false", "-o", "RequestTTY=no", "-o", "EscapeChar=none", "-o", "LogLevel=ERROR", "-T", "--", "piayn"];

type Run = { out: string; err: string; code: number };
async function call(bin: string, argv: string[], o: { stdin?: string; env?: Record<string, string>; home?: string; timeoutMs?: number } = {}): Promise<Run> {
  const p = Bun.spawn([bin, ...argv], { cwd: tmp, env: { ...sshCallEnv(o.home ?? tmp), ...o.env }, stdin: o.stdin === undefined ? "ignore" : new TextEncoder().encode(o.stdin), stdout: "pipe", stderr: "pipe" });
  procs.push(p);
  const t = setTimeout(() => p.kill("SIGKILL"), o.timeoutMs ?? 15_000);
  const [out, err, code] = await Promise.all([new Response(p.stdout as any).text(), new Response(p.stderr as any).text(), p.exited]);
  clearTimeout(t);
  return { out, err, code };
}
const fake = (f: FakeSsh, argv: string[], o: Parameters<typeof call>[2] = {}) => call(f.bin, argv, { home: f.clientHome, ...o });

/** A master of the fake for `dest` on `ctl`, up (its -O check answers); returns the process and a stop. */
async function master(f: FakeSsh, ctl: string, dest: string, extra: string[] = [], env: Record<string, string> = {}, over: Record<string, string> = {}) {
  const p = Bun.spawn([f.bin, "-F", f.config, ...extra, ...fixed("none", over), "-o", `ControlPath=${ctl}`, "-M", "-o", "ControlMaster=yes", "-o", "ControlPersist=no", "--", dest],
    { cwd: tmp, env: { ...sshCallEnv(f.clientHome), ...env }, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
  procs.push(p);
  let err = "";
  (async () => { for await (const c of p.stderr as ReadableStream<Uint8Array>) err += new TextDecoder().decode(c); })();
  const up = async () => (await fake(f, ["-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-O", "check", "piayn"])).code === 0;
  await poll("the master", async () => p.exitCode !== null || await up(), { ms: 10_000 });
  return { p, err: () => err, up };
}

describe("the fake ssh (tests/fixtures/fake-ssh)", () => {
  let f: FakeSsh;
  beforeAll(() => {
    f = fakeSsh(tmp, {
      config: [
        "Host devbox", "  HostName 10.0.0.5", "  User dev", "  Port 2222", "  IdentityFile ~/.ssh/id_dev",
        "Host via-hop", "  ProxyJump hop", "Host *.example", "  User wild", "",
      ].join("\n"),
    });
  });

  test("the wrapper: executable, the fixture's path, the settings; -V on stderr (FAKE_SSH_VERSION); every call logged with its env's names", async () => {
    expect((statSync(FAKE_SSH).mode & 0o111) !== 0).toBe(true);
    expect(readFileSync(f.bin, "utf8")).toContain(`exec '${FAKE_SSH}' "$@"`);
    const v = await fake(f, ["-V"]);
    expect([v.code, v.out, v.err]).toEqual([0, "", "OpenSSH_10.2p1 fake-ssh, OpenSSL 3.5.5 27 Jan 2026\n"]);
    const old = fakeSsh(tmp, { version: "8.6p1" });
    expect((await fake(old, ["-V"])).err).toStartWith("OpenSSH_8.6p1 ");
    const last = f.calls().at(-1)!;
    expect([last.mode, last.argv, last.path, last.env.includes("PATH"), last.env.some((k) => k.startsWith("FAKE_SSH_"))]).toEqual(["version", ["-V"], "/usr/bin:/bin", true, false]);
  });

  test("refuses what piayn does not use: an unknown flag, an unknown -o option, a bad -o", async () => {
    for (const [argv, msg] of [
      [["-A", "devbox", "true"], "option -A is not one piayn uses"],
      [["-o", "LocalCommand=touch x", "devbox", "true"], 'does not take the option "localcommand"'],
      [["-o", "SendEnv=LANG", "devbox", "true"], 'does not take the option "sendenv"'],
      [["-L", "1:h:2", "devbox", "true"], "option -L is not one piayn uses"],
      [["-o", "=x", "devbox"], "bad -o option"],
      [["-o", "SessionType=default", "-N", "-M", "devbox"], "Cannot specify -N with -s/SessionType"],
    ] as const) {
      const r = await fake(f, [...argv]);
      expect([argv.join(" "), r.code, r.err.includes(msg)]).toEqual([argv.join(" "), 255, true]);
    }
  });

  test("-G: the config's Host blocks with the command line first, user@ and -l / -p, defaults with ~ unexpanded; Match exec runs (as ssh's does)", async () => {
    const g = await fake(f, ["-F", f.config, "-G", "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=yes", "--", "devbox"]);
    expect(g.code).toBe(0);
    const lines = g.out.trim().split("\n");
    expect(lines.slice(0, 4)).toEqual(["host devbox", "user dev", "hostname 10.0.0.5", "port 2222"]);
    expect(lines).toEqual(expect.arrayContaining(["batchmode yes", "stricthostkeychecking yes", "identityfile ~/.ssh/id_dev", "userknownhostsfile ~/.ssh/known_hosts ~/.ssh/known_hosts2"]));
    const h = await fake(f, ["-F", f.config, "-G", "-l", "other", "-p", "2200", "--", "root@a.example"]);
    expect(h.out.split("\n").slice(0, 4)).toEqual(["host a.example", "user root", "hostname a.example", "port 2200"]);
    expect((await fake(f, ["-F", f.config, "-G", "-p", "2200", "--", "b.example"])).out).toContain("user wild\n");
    expect((await fake(f, ["-F", f.config, "-G", "via-hop"])).out).toContain("proxyjump hop\n");
    expect((await fake(f, ["-F", "/dev/null", "-G", "plain"])).out).toContain("identityfile ~/.ssh/id_ed25519\n");
    const marker = join(f.dir, `match-exec-${TAG}`);
    const cfg = join(f.dir, "match-config");
    writeFileSync(cfg, `${SSH_CONFIG_MARK}\nMatch exec "touch ${marker}"\n  User matched\n`);
    expect((await fake(f, ["-F", cfg, "-G", "x"])).out).toContain("user matched\n");
    expect(existsSync(marker)).toBe(true); // a config's Match exec runs when it is read (as ssh -G does; the summary's flag is a static read)
    expect((await fake(f, ["-F", join(f.dir, "missing-config"), "-G", "x"])).code).toBe(0);
  });

  test("a master on its ControlPath, -O check / exit, channels in the fake remote home: the command line joined, stdin, exit codes, the remote env", async () => {
    const ctl = join(f.dir, "m1.sock");
    const m = await master(f, ctl, "devbox");
    expect(m.p.exitCode).toBeNull();
    expect(statSync(ctl).isSocket()).toBe(true);
    const home = f.remoteHome("10.0.0.5");
    const r = await fake(f, [...chanArgs(ctl), 'printf "%s|%s|%s|%s|" "$HOME" "$(pwd)" "$SHELL" "$PATH"; cat; exit 3'], { stdin: "from the client" });
    expect([r.code, r.out, r.err]).toEqual([3, `${home}|${home}|/bin/sh|/usr/local/bin:/usr/bin:/bin|from the client`, ""]);
    // words after the destination join with blanks, as ssh does (the remote shell splits them again)
    expect((await fake(f, [...chanArgs(ctl), "echo", "a", "b"])).out).toBe("a b\n");
    expect((await fake(f, [...chanArgs(ctl), "echo err >&2; kill -9 $$"])).err).toBe("err\n");
    expect((await fake(f, [...chanArgs(ctl), "kill -9 $$"])).code).toBe(255); // a signal: 255, as ssh
    const ch = f.calls().filter((c) => c.mode === "channel").at(-1)!;
    expect([ch.argv.slice(0, 2), ch.dest]).toEqual([["-F", "/dev/null"], "piayn"]);
    const check = await fake(f, ["-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-O", "check", "piayn"]);
    expect([check.code, check.err]).toEqual([0, `Master running (pid ${m.p.pid})\n`]);
    expect((await fake(f, ["-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-O", "exit", "piayn"])).code).toBe(0);
    await poll("the master's exit", () => m.p.exitCode !== null, { ms: 5000 });
    expect([existsSync(ctl), existsSync(`${ctl}.fake`)]).toEqual([false, false]);
    // no master: ProxyCommand=/bin/false makes the "new connection" fail (spike 6-3); without it the fake falls back (logged)
    const gone = await fake(f, [...chanArgs(ctl), "echo should-not-run"]);
    expect([gone.code, gone.out, gone.err.includes("Control socket connect")]).toEqual([255, "", true]);
    const fallback = await fake(f, ["-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-o", "ControlMaster=no", "--", "devbox", "echo fell back"]);
    expect([fallback.out, f.calls().some((c) => c.mode === "direct" && c.command === "echo fell back")]).toEqual(["fell back\n", true]);
    expect((await fake(f, ["-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-O", "check", "piayn"])).code).toBe(255);
  });

  test("a killed client leaves its command running with stdin closed (the remote watchdog's case); a dropped master ends its channels with 255", async () => {
    const ctl = join(f.dir, "m2.sock");
    const m = await master(f, ctl, "devbox");
    const seen = join(f.dir, `eof-${TAG}`);
    const p = Bun.spawn([f.bin, ...chanArgs(ctl), `sleep 71.${TAG} & cat >/dev/null; echo eof > ${seen}; wait`], { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    procs.push(p);
    await poll("the remote command", () => pidsOf(`sleep 71\\.${TAG}`).length === 1, { ms: 5000 });
    p.kill("SIGKILL");
    await p.exited;
    await poll("the remote stdin's end", () => existsSync(seen), { ms: 5000 });
    expect(pidsOf(`sleep 71\\.${TAG}`).length).toBe(1); // the client is gone, its command is not (no watchdog in a plain sh)
    // the master goes away while a channel runs
    const seen2 = join(f.dir, `eof2-${TAG}`), up2 = join(f.dir, `up2-${TAG}`);
    const c = Bun.spawn([f.bin, ...chanArgs(ctl), `echo up > ${up2}; cat >/dev/null; echo eof > ${seen2}`], { cwd: tmp, env: sshCallEnv(f.clientHome), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    procs.push(c);
    await poll("the channel", () => f.calls().filter((x) => x.mode === "channel" && x.command?.includes(seen2)).length === 1, { ms: 5000 });
    // (Stage 9.3h) the channel runs once its command started on the remote side, not 100 ms after the client was logged
    await poll("the channel's command", () => existsSync(up2), { ms: 5000 });
    m.p.kill("SIGKILL");
    expect(await c.exited).toBe(255);
    await poll("the remote stdin's end after the drop", () => existsSync(seen2), { ms: 5000 });
  });

  test("failures (§5.5 classify): ssh's own messages, exit 255; refuse_after is MaxSessions; delay, drop_after, motd", async () => {
    const g = fakeSsh(tmp, { config: "Host t\n  HostName 192.0.2.7\n" });
    const cases: [string, RegExp][] = [
      ["dns", /Could not resolve hostname/], ["unreachable", /Connection refused/], ["timeout", /Connection timed out/],
      ["closed", /Connection closed by/], ["auth", /Permission denied \(/], ["hostkey_unknown", /No ED25519 host key is known for .*\nHost key verification failed/],
      ["hostkey_changed", /REMOTE HOST IDENTIFICATION HAS CHANGED[\s\S]*Host key for .* has changed/], ["badconfig", /Bad configuration option/],
    ];
    for (const [kind, msg] of cases) {
      g.fail(`${kind}@192.0.2.7`);
      const r = await fake(g, ["-F", g.config, ...fixed("none"), "-o", `ControlPath=${join(g.dir, `${kind}.sock`)}`, "-M", "-o", "ControlMaster=yes", "--", "t"]);
      expect([kind, r.code, msg.test(r.err)]).toEqual([kind, 255, true]);
    }
    g.fail("dns@elsewhere"); // another host's failure does not touch this one
    const ctl = join(g.dir, "ok.sock");
    const m = await master(g, ctl, "t");
    expect(m.p.exitCode).toBeNull();
    g.fail("refuse_after=1@192.0.2.7"); // read by the next master (the running one keeps its own)
    const ctl2 = join(g.dir, "refuse.sock");
    await master(g, ctl2, "t");
    const hold = Bun.spawn([g.bin, ...chanArgs(ctl2), "cat"], { cwd: tmp, env: sshCallEnv(g.clientHome), stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    procs.push(hold);
    await poll("the first channel", () => g.calls().some((c) => c.mode === "channel" && c.command === "cat"), { ms: 5000 });
    const refused = await fake(g, [...chanArgs(ctl2), "echo second"]);
    expect([refused.code, refused.out, refused.err.includes("Session open refused by peer")]).toEqual([255, "", true]);
    (hold.stdin as any).end();
    await hold.exited;
    await poll("a slot again", async () => (await fake(g, [...chanArgs(ctl2), "echo again"])).out === "again\n", { ms: 5000 });
    g.fail("delay=300,motd");
    const t0 = Date.now();
    const ctl3 = join(g.dir, "slow.sock");
    await master(g, ctl3, "t");
    expect(Date.now() - t0).toBeGreaterThanOrEqual(300);
    expect((await fake(g, [...chanArgs(ctl3), "echo cmd"])).out).toBe("Welcome to the fake host!\nLast login: never\ncmd\n");
    g.fail("drop_after=200");
    const d = await master(g, join(g.dir, "drop.sock"), "t");
    expect(await d.p.exited).toBe(255);
    expect(d.err()).toContain("closed by remote host");
  });

  test("host keys (FAKE_SSH_HOSTKEYS=check): unknown refused, accept-new writes the file it is given (the scan), a rotated key is a changed one", async () => {
    const k = fakeSsh(tmp, { hostKeys: true, config: "Host kh\n  HostName 192.0.2.9\n  Port 2201\n" });
    const kh = join(k.dir, "piayn_known_hosts");
    const strict = await fake(k, ["-F", k.config, ...fixed("none"), "-o", `UserKnownHostsFile=${kh}`, "-o", `ControlPath=${join(k.dir, "a.sock")}`, "-M", "-o", "ControlMaster=yes", "--", "kh"]);
    expect([strict.code, /No ED25519 host key is known for \[192\.0\.2\.9\]:2201/.test(strict.err)]).toEqual([255, true]);
    // the scan connection (§5.9): accept-new into a temp file, every login method off -> the key is written, the login refused
    const scanFile = join(k.dir, "scan_known_hosts");
    const scan = await fake(k, ["-F", k.config, "-o", "BatchMode=yes", "-o", "StrictHostKeyChecking=accept-new", "-o", `UserKnownHostsFile=${scanFile}`, "-o", "GlobalKnownHostsFile=/dev/null",
      "-o", "HashKnownHosts=no", "-o", "PubkeyAuthentication=no", "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no", "-o", "GSSAPIAuthentication=no",
      "-o", "HostbasedAuthentication=no", "-o", "ControlMaster=no", "-o", "ControlPath=none", "--", "kh", "true"]);
    expect([scan.code, scan.err.includes("Permission denied (publickey)")]).toEqual([255, true]);
    const line = readFileSync(scanFile, "utf8");
    expect(line).toMatch(/^\[192\.0\.2\.9\]:2201 ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAI[A-Za-z0-9+/]{43}\n$/);
    // the key is a well-formed ed25519 blob (its SHA256 fingerprint is what the confirm dialog shows)
    const blob = Buffer.from(line.trim().split(" ")[2]!, "base64");
    expect([blob.length, blob.readUInt32BE(0), blob.subarray(4, 15).toString(), blob.readUInt32BE(15)]).toEqual([51, 11, "ssh-ed25519", 32]);
    writeFileSync(kh, line);
    const ctl = join(k.dir, "b.sock");
    const m = await master(k, ctl, "kh", ["-o", `UserKnownHostsFile=${kh}`]);
    expect(m.p.exitCode).toBeNull();
    k.fail("rotate");
    const changed = await fake(k, ["-F", k.config, ...fixed("none"), "-o", `UserKnownHostsFile=${kh}`, "-o", `ControlPath=${join(k.dir, "c.sock")}`, "-M", "-o", "ControlMaster=yes", "--", "kh"]);
    expect([changed.code, changed.err.includes("REMOTE HOST IDENTIFICATION HAS CHANGED"), changed.err.includes(`Offending ED25519 key in ${kh}`)]).toEqual([255, true, true]);
    // ~ is the fake client's home, never the developer's
    const tildeScan = await fake(k, ["-F", k.config, "-o", "StrictHostKeyChecking=accept-new", "-o", "UserKnownHostsFile=~/kh2", "-o", "PubkeyAuthentication=no", "--", "kh", "true"]);
    expect([tildeScan.code, existsSync(join(k.clientHome, "kh2"))]).toEqual([255, true]);
  });

  test("a ProxyJump chain as piayn builds it (§5.3): every hop is a call of its own with the fixed options; a failing hop fails the master", async () => {
    const j = fakeSsh(tmp, { config: "Host target\n  HostName 192.0.2.20\nHost hop\n  HostName 192.0.2.10\n" });
    const pc = `ProxyCommand=${j.bin} -F ${j.config} ${FIXED.join(" ")} -o ProxyJump=none -W [%h]:%p -- hop`;
    const ctl = join(j.dir, "chain.sock");
    const m = await master(j, ctl, "target", ["-o", "ProxyJump=none", "-o", pc]);
    expect(m.p.exitCode).toBeNull();
    const hop = j.calls().find((c) => c.mode === "hop")!;
    expect([hop.dest, hop.forward, hop.argv.includes("BatchMode=yes"), hop.argv.includes("ForwardAgent=no")]).toEqual(["hop", "[192.0.2.20]:22", true, true]);
    expect((await fake(j, [...chanArgs(ctl), "echo through"])).out).toBe("through\n");
    j.fail("dns@192.0.2.10");
    const bad = await fake(j, ["-F", j.config, "-o", "ProxyJump=none", "-o", pc, ...fixed("none"), "-o", `ControlPath=${join(j.dir, "bad.sock")}`, "-M", "-o", "ControlMaster=yes", "--", "target"]);
    expect([bad.code, bad.err.includes("Could not resolve hostname 192.0.2.10"), bad.err.includes("kex_exchange_identification")]).toEqual([255, true, true]);
    // ProxyJump left to ssh (the config's) is the fake's own -W call too
    j.fail("");
    const own = await master(j, join(j.dir, "own.sock"), "target", ["-o", "ProxyJump=hop"]);
    expect(own.p.exitCode).toBeNull();
  });

  test("the askpass login (Q12): BatchMode refuses, SSH_ASKPASS with REQUIRE=force answers the prompt; a wrong answer is asked again, then refused", async () => {
    const a = fakeSsh(tmp, { auth: "password:s3cret-" + TAG, config: "Host pw\n  HostName 192.0.2.30\n  User alice\n" });
    const askpass = (answer: string) => {
      const file = join(a.dir, `askpass-${answer.length}`);
      writeFileSync(file, `#!/bin/sh\nprintf '%s\\n' "$1" >> ${join(a.dir, "prompts")}\nprintf '%s\\n' '${answer}'\n`, { mode: 0o700 });
      return file;
    };
    const base = ["-F", a.config, "-o", "StrictHostKeyChecking=yes", "-o", "SessionType=none", "-M", "-o", "ControlMaster=yes"];
    const batch = await fake(a, [...base, "-o", "BatchMode=yes", "-o", `ControlPath=${join(a.dir, "a.sock")}`, "--", "pw"]);
    expect([batch.code, batch.err.includes("alice@192.0.2.30: Permission denied (publickey,password).")]).toEqual([255, true]);
    const relay = ["-o", "BatchMode=no", "-o", "PasswordAuthentication=yes", "-o", "KbdInteractiveAuthentication=yes", "-o", "NumberOfPasswordPrompts=1"];
    const wrong = await fake(a, [...base, ...relay, "-o", `ControlPath=${join(a.dir, "b.sock")}`, "--", "pw"], { env: { SSH_ASKPASS: askpass("nope"), SSH_ASKPASS_REQUIRE: "force" } });
    expect([wrong.code, wrong.err.includes("Permission denied, please try again."), wrong.err.includes("Permission denied (publickey,password).")]).toEqual([255, true, true]);
    const RELAY = { BatchMode: "no", PasswordAuthentication: "yes", KbdInteractiveAuthentication: "yes", NumberOfPasswordPrompts: "1" };
    const m = await master(a, join(a.dir, "c.sock"), "pw", [], { SSH_ASKPASS: askpass("s3cret-" + TAG), SSH_ASKPASS_REQUIRE: "force" }, RELAY);
    expect(m.p.exitCode).toBeNull();
    expect(readFileSync(join(a.dir, "prompts"), "utf8").split("\n").filter(Boolean)).toEqual(["alice@192.0.2.30's password: ", "alice@192.0.2.30's password: "]);
    // without SSH_ASKPASS_REQUIRE=force ssh would look for a terminal: the fake gets no answer
    const noForce = await fake(a, [...base, ...relay, "-o", `ControlPath=${join(a.dir, "d.sock")}`, "--", "pw"], { env: { SSH_ASKPASS: askpass("s3cret-" + TAG) } });
    expect(noForce.code).toBe(255);
  });

  test("the login shell family (§6.2, Q5): the probe's echo as sh, cmd and PowerShell answer it", async () => {
    const probe = 'echo piayn-probe "$SHELL" "%COMSPEC%" "$PSVersionTable"';
    const want: Record<string, string> = {
      sh: "piayn-probe /bin/sh %COMSPEC% \n", // the empty last word keeps its blank
      cmd: 'piayn-probe "$SHELL" "C:\\Windows\\system32\\cmd.exe" "$PSVersionTable"\r\n',
      powershell: "piayn-probe\r\n\r\n%COMSPEC%\r\nSystem.Management.Automation.PSVersionHashTable\r\n",
    };
    for (const shell of ["sh", "cmd", "powershell"] as const) {
      const s = fakeSsh(tmp, { shell });
      const ctl = join(s.dir, "s.sock");
      await master(s, ctl, "win");
      expect([shell, (await fake(s, [...chanArgs(ctl), probe])).out]).toEqual([shell, want[shell]!]);
      // anything else runs with the local sh (the fake is Linux)
      expect((await fake(s, [...chanArgs(ctl), "printf ok"])).out).toBe("ok");
    }
  });
});

describe("sshEnv: the one way a test server gets an ssh", () => {
  test("a fake's wrapper and config, and the self switch on; anything else refused", () => {
    const f = fakeSsh(tmp);
    const e = sshEnv(f);
    const E = T.SSH_ENV;
    expect([Object.keys(e).sort(), e[E.bin], e[E.config], e[E.self]]).toEqual([[E.bin, E.config, E.self].sort(), f.bin, f.config, "allow"]);
    const plain = join(tmp, "plain-config");
    writeFileSync(plain, "Host x\n");
    expect(() => sshEnv({ ...f, config: plain })).toThrow("not a test ssh config");
    expect(() => sshEnv({ ...f, config: join(ROOT, "package.json") })).toThrow("not a test ssh config");
    // (Stage 10.6e) compared as real paths: a link under the temp folder to a marked file elsewhere, a ".." out of it
    const away = join(ROOT, "node_modules", ".cache", `piayn-ssh-env-${TAG}`);
    try {
      mkdirSync(join(away, ".."), { recursive: true });
      writeFileSync(away, `${SSH_CONFIG_MARK}\n`);
      symlinkSync(away, join(tmp, "linked-config"));
      expect(() => sshEnv({ ...f, config: join(tmp, "linked-config") })).toThrow("not a test ssh config");
      expect(() => sshEnv({ ...f, config: `${tmp}/../../../../../../../..${away}` })).toThrow("not a test ssh config");
      expect(() => sshEnv({ ...f, config: join(tmp, "missing-config") })).toThrow("not a test ssh config");
    } finally { rmSync(away, { force: true }); }
    expect(() => sshEnv({ ...f, bin: REAL_SSH })).toThrow("not a fake ssh wrapper");
    expect(() => sshEnv({ ...f, bin: FAKE_SSH })).toThrow("not a fake ssh wrapper");
    expect(() => sshEnv({ kind: "sshd", bin: f.bin, config: f.config })).toThrow("runs with /usr/bin/ssh");
  });
});

describe.skipIf(!sshdAvailable)("the private sshd (tests/helpers/sshd.ts) with the system ssh", () => {
  let s: PrivateSshd, hop: PrivateSshd, through: PrivateSshd;
  beforeAll(async () => {
    s = await privateSshd(tmp, { motd: true });
    hop = await privateSshd(tmp);
    through = await privateSshd(tmp, { via: hop });
  }, 30_000);
  afterAll(async () => { for (const x of [s, hop, through]) await x?.stop(); });

  test("a session gets the fake remote home (HOME, cwd, SHELL); the config names every file ssh would take from ~/.ssh", async () => {
    const r = await s.ssh(["--", s.alias, 'printf "%s|%s|%s" "$HOME" "$(pwd)" "$SHELL"']);
    expect([r.code, r.out]).toEqual([0, `Welcome to the private sshd!\nLast login: never\n${s.home}|${s.home}|/bin/sh`]);
    const g = await s.ssh(["-G", s.alias]);
    const kv = new Map(g.out.trim().split("\n").map((l) => [l.slice(0, l.indexOf(" ")), l.slice(l.indexOf(" ") + 1)] as const));
    expect([kv.get("userknownhostsfile"), kv.get("globalknownhostsfile"), kv.get("identityfile"), kv.get("identitiesonly"), kv.get("identityagent")])
      .toEqual([s.knownHosts, "/dev/null", s.clientKey, "yes", "none"]);
    expect(readFileSync(s.config, "utf8").startsWith(`${SSH_CONFIG_MARK}\n`)).toBe(true);
    expect(() => sshEnv(s)).not.toThrow();
    await waitLog(s, "Accepted publickey");
  }, 20_000);

  test("a master and a mux channel with no config and a dummy destination (§5.4: -F /dev/null, ProxyCommand=/bin/false)", async () => {
    const ctl = join(s.dir, "m.sock");
    const env = sshCallEnv(join(s.dir, "client-home"));
    // -N with SessionType is ssh's own refusal (the fake copies it); a master says SessionType=none
    const both = await call(REAL_SSH, ["-F", s.config, ...FIXED, "-N", "-o", `ControlPath=${ctl}`, "-M", "--", s.alias], { env });
    expect([both.code, both.err.trim()]).toEqual([255, "Cannot specify -N with -s/SessionType"]);
    const m = Bun.spawn([REAL_SSH, "-F", s.config, ...MASTER, "-o", `ControlPath=${ctl}`, "-o", "ControlPersist=no", "--", s.alias],
      { cwd: s.dir, env, stdin: "ignore", stdout: "ignore", stderr: "pipe" });
    procs.push(m);
    await poll("the master", async () => (await call(REAL_SSH, ["-F", "/dev/null", "-o", `ControlPath=${ctl}`, "-O", "check", "piayn"], { env })).code === 0, { ms: 10_000 });
    const r = await call(REAL_SSH, [...chanArgs(ctl), "cat; echo; echo $HOME"], { env, stdin: "through the master" });
    expect([r.code, r.out.endsWith(`through the master\n${s.home}\n`)]).toEqual([0, true]);
    m.kill("SIGTERM");
    await m.exited;
    const gone = await call(REAL_SSH, [...chanArgs(ctl), "echo should-not-run"], { env });
    expect([gone.code, gone.out]).toEqual([255, ""]);
  }, 20_000);

  test("a ProxyJump through a second sshd; a host key seen for the first time is refused under StrictHostKeyChecking=yes; sftp lands in the fake home", async () => {
    const r = await through.ssh(["--", through.alias, "echo via the hop"]);
    expect([r.code, r.out]).toEqual([0, "via the hop\n"]);
    for (const x of [hop, through]) await waitLog(x, "Accepted publickey"); // the hop logged in too (sshd does not log a -W target)
    const fresh = await privateSshd(tmp, { knownHost: false });
    try {
      const strict = await fresh.ssh(["-o", "StrictHostKeyChecking=yes", "--", fresh.alias, "true"]);
      expect([strict.code, strict.err.includes("Host key verification failed")]).toEqual([255, true]);
    } finally { await fresh.stop(); }
    const put = join(s.dir, "put.txt");
    writeFileSync(put, "sftp body");
    const p = Bun.spawn(["/usr/bin/sftp", "-F", s.config, "-o", "BatchMode=yes", "-b", "-", s.alias], { cwd: s.dir, env: sshCallEnv(join(s.dir, "client-home")), stdin: new TextEncoder().encode(`put ${put} .landed\n`), stdout: "pipe", stderr: "pipe" });
    expect(await p.exited).toBe(0);
    expect(readFileSync(join(s.home, ".landed"), "utf8")).toBe("sftp body");
  }, 20_000);
});
