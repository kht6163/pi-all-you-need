// The static ssh config scan (Stage 3.9c, D162; the wiki's SSH remote projects design §5.6, review S4): the folders the
// SSH guard keeps out of local projects, read from the config and every Include without running anything — an Include
// outside ~/.ssh (absolute, ~, ${ENV}, a glob, a relative name), the folders of the file keywords (with %d / %u / ~
// expanded and a host token cutting the path), the program folders of ProxyCommand / KnownHostsCommand / LocalCommand /
// Match exec and the library folders of PKCS11Provider / SecurityKeyProvider, a command's script argument, an
// unresolvable command or a file that will not do -> an error (config_error), the caps; a marker file proves no
// command ran. The aliases list of GET /api/ssh/aliases.
// Run:
//   bun test tests/ssh-config-scan.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { destOk } from "../src/ssh/argv.ts";
import { configAliases, lineOf, scanSshConfig, splitWords } from "../src/ssh/config-scan.ts";
import { SSH_LIMITS } from "../src/ssh/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-scan-");
let n = 0;
/** A fake account: its home with ~/.ssh, the run folder, and a config written there. */
function account(config: string, files: Record<string, string> = {}) {
  const home = join(tmp, `acct-${++n}`);
  mkdirSync(join(home, ".ssh"), { recursive: true });
  const run = join(home, "piayn", "data", "run", "ssh");
  mkdirSync(run, { recursive: true });
  for (const [p, body] of Object.entries(files)) { mkdirSync(join(home, p, ".."), { recursive: true }); writeFileSync(join(home, p), body); }
  writeFileSync(join(home, ".ssh", "config"), config);
  return { home, run, scan: (env: Record<string, string> = {}) => scanSshConfig({ home, user: "alice", env: { HOME: home, ...env }, cwd: run }) };
}
const paths = (s: ReturnType<typeof scanSshConfig>) => s.folders.map((f) => f.path);

describe("the config's words", () => {
  test("lines (Key value, Key=value, Key = value, comments) and words (quotes, a comment after them)", () => {
    expect(lineOf("  Host  a b")).toEqual(["host", "a b"]);
    expect(lineOf("IdentityFile=~/.ssh/k")).toEqual(["identityfile", "~/.ssh/k"]);
    expect(lineOf("ProxyCommand = nc %h %p")).toEqual(["proxycommand", "nc %h %p"]);
    expect([lineOf("# x"), lineOf("   ")]).toEqual([undefined, undefined]);
    expect(splitWords(`a "b c" 'd e' f # g`)).toEqual(["a", "b c", "d e", "f"]);
    expect(splitWords(`"x \\" y"`)).toEqual(['x " y']);
    expect(() => splitWords(`"open`)).toThrow("unterminated");
  });
});

describe("scanSshConfig", () => {
  test("~/.ssh and the config's folder always; nothing else for an empty config; a missing config is no error", () => {
    const a = account("");
    const s = a.scan();
    expect([s.error, s.files, paths(s)]).toEqual([undefined, [join(a.home, ".ssh", "config")], [join(a.home, ".ssh")]]);
    const none = scanSshConfig({ file: join(tmp, "no-such-config"), home: a.home, user: "alice", env: {}, cwd: a.run });
    expect([none.error, none.files]).toEqual([undefined, []]);
  });

  test("every Include: absolute outside ~/.ssh, ~, ${ENV}, a glob (sorted, no dot files), a relative name in ~/.ssh; their folders and their file keywords", () => {
    const ext = join(tmp, `ext-${TAG}`);
    mkdirSync(join(ext, "conf.d"), { recursive: true });
    writeFileSync(join(ext, "conf.d", "b.conf"), "IdentityFile /keys/b/id\n");
    writeFileSync(join(ext, "conf.d", "a.conf"), `Include ${join(ext, "deeper.conf")}\n`);
    writeFileSync(join(ext, "conf.d", ".hidden.conf"), "IdentityFile /keys/hidden/id\n");
    writeFileSync(join(ext, "deeper.conf"), "CertificateFile /certs/c.pub\n");
    writeFileSync(join(ext, "byenv.conf"), "UserKnownHostsFile /kh/one /kh/two\n");
    const a = account([
      "Host x", `  Include ${join(ext, "conf.d", "*.conf")}`, "Include ~/inc/home.conf", "Include ${EXT}/byenv.conf", "Include local.conf", "",
    ].join("\n"), { "inc/home.conf": "IdentityAgent ~/agent/sock\n", ".ssh/local.conf": "ControlPath ~/.cm/%C\nRevokedHostKeys %d/revoked/list\n" });
    const s = a.scan({ EXT: ext });
    expect(s.error).toBeUndefined();
    expect(s.files).toEqual([join(a.home, ".ssh", "config"), join(ext, "conf.d", "a.conf"), join(ext, "deeper.conf"), join(ext, "conf.d", "b.conf"), join(a.home, "inc", "home.conf"), join(ext, "byenv.conf"), join(a.home, ".ssh", "local.conf")]);
    for (const p of [join(ext, "conf.d"), ext, join(a.home, "inc"), "/keys/b", "/certs", "/kh", join(a.home, "agent"), join(a.home, ".cm"), join(a.home, "revoked")]) expect([p, paths(s).includes(p)]).toEqual([p, true]);
    expect(paths(s).includes("/keys/hidden")).toBe(false); // a glob's * skips dot files, as glob(7)
  });

  test("file keywords: %d / %u / ~ expanded, a host token cuts the path to the folder its segment is in, a relative IdentityFile counts from ssh's cwd and ~/.ssh, none / SSH_AUTH_SOCK skipped", () => {
    const a = account([
      "IdentityFile ~/.keys/%u/id", "IdentityFile /srv/%h/key", "IdentityFile rel/key", "UserKnownHostsFile /kh/%n/known /other/known",
      "IdentityAgent SSH_AUTH_SOCK", "IdentityAgent none", "IdentityAgent $AGENT", "ControlPath none", "GlobalKnownHostsFile /g/k%%h",
    ].join("\n"));
    const s = a.scan({ AGENT: "/run/agent/s.sock" });
    expect(s.error).toBeUndefined();
    for (const p of [join(a.home, ".keys", "alice"), "/srv", join(a.run, "rel"), join(a.home, ".ssh", "rel"), "/kh", "/other", "/run/agent", "/g"]) expect([p, paths(s).includes(p)]).toEqual([p, true]);
    // ${VAR} that is not set: ssh fails on it, so does the scan
    expect(account("IdentityFile ${NOPE_" + TAG + "}/k").scan().error).toContain("is not set");
    expect(account("IdentityFile ~bob/k").scan().error).toContain("~user");
  });

  test("programs: ProxyCommand / KnownHostsCommand / LocalCommand / Match exec on /usr/bin:/bin (a link's target folder too), a script argument's folder, PKCS11Provider / SecurityKeyProvider; nothing runs", () => {
    const marker = join(tmp, `ran-${TAG}`);
    const bin = join(tmp, `bin-${TAG}`);
    mkdirSync(join(bin, "real"), { recursive: true });
    writeFileSync(join(bin, "real", "proxy"), `#!/bin/sh\ntouch ${marker}\n`, { mode: 0o755 });
    symlinkSync(join(bin, "real", "proxy"), join(bin, "proxy"));
    const a = account([
      `Host a`, `  ProxyCommand exec ${join(bin, "proxy")} %h %p`, `Host b`, `  ProxyCommand sh ~/scripts/hop.sh %h`,
      `KnownHostsCommand /opt/khc/bin/khc %H`, `LocalCommand touch ${marker}`, `Match host x exec "test -e ${marker}"`, `  User y`,
      `Match !exec "/usr/local/sbin/check %h"`, "PKCS11Provider /usr/lib/pkcs11/opensc.so", "SecurityKeyProvider ~/sk/libsk.so", "SecurityKeyProvider internal",
    ].join("\n"));
    const s = a.scan();
    expect(s.error).toBeUndefined();
    expect(s.matchExec).toBe(true);
    for (const p of [bin, join(bin, "real"), "/usr/bin", join(a.home, "scripts"), "/opt/khc/bin", "/usr/local/sbin", "/usr/lib/pkcs11", join(a.home, "sk")]) expect([p, paths(s).includes(p)]).toEqual([p, true]);
    expect(existsSync(marker)).toBe(false); // the scan ran none of them
    expect(account("ProxyCommand none").scan().matchExec).toBe(false);
  });

  test("an unresolvable command or library is a config error: not on the fixed PATH, a shell construct, a token, relative", () => {
    for (const [line, says] of [
      [`ProxyCommand no-such-program-${TAG} %h`, "is not on /usr/bin:/bin"],
      ["ProxyCommand $(cat /x)", "not a plain file name"],
      ["ProxyCommand `id`", "not a plain file name"],
      ["Match exec \"FOO=1 nc\"", "not a plain file name"],
      ["KnownHostsCommand ./khc", "is not an absolute path"],
      ["ProxyCommand bin/%h-proxy", "not a plain file name"],
      ["LocalCommand ~bob/run", "~user"],
      ["PKCS11Provider libopensc.so", "is not an absolute path"],
      ["Match exec", "without a command"],
    ] as const) {
      const s = account(`Host h\n  ${line}\n`).scan();
      expect([line, typeof s.error, s.error?.includes(says), s.error?.includes("config: line 2")]).toEqual([line, "string", true, true]);
    }
  });

  test("a config that will not do: a folder or a FIFO in its place, over the size cap, too many files, Include too deep, a line ssh cannot read", () => {
    const a = account("");
    const dir = join(tmp, `cfgdir-${TAG}`);
    mkdirSync(dir);
    expect(scanSshConfig({ file: dir, home: a.home, user: "u", env: {}, cwd: a.run }).error).toContain("not a regular file");
    const fifo = join(tmp, `fifo-${TAG}`);
    Bun.spawnSync(["mkfifo", fifo]);
    expect(scanSshConfig({ file: fifo, home: a.home, user: "u", env: {}, cwd: a.run }).error).toContain("not a regular file");
    const big = join(tmp, `big-${TAG}`);
    writeFileSync(big, `# ${"x".repeat(SSH_LIMITS.scan.fileBytes)}\n`);
    expect(scanSshConfig({ file: big, home: a.home, user: "u", env: {}, cwd: a.run }).error).toContain("over 262144 bytes");
    const loop = join(tmp, `loop-${TAG}.conf`);
    writeFileSync(loop, `Include ${loop}\n`);
    expect(scanSshConfig({ file: loop, home: a.home, user: "u", env: {}, cwd: a.run }).error).toMatch(/Include nested over 16 levels|over 64 config files/);
    const many = join(tmp, `many-${TAG}`);
    mkdirSync(many);
    for (let i = 0; i < 70; i++) writeFileSync(join(many, `c${String(i).padStart(2, "0")}.conf`), "");
    const top = join(tmp, `many-${TAG}.conf`);
    writeFileSync(top, `Include ${many}/*.conf\n`);
    expect(scanSshConfig({ file: top, home: a.home, user: "u", env: {}, cwd: a.run }).error).toContain("over 64 config files");
    expect(account("Host x\n  =bad\n").scan().error).toContain("line 2");
  });
});

describe("configAliases (GET /api/ssh/aliases)", () => {
  test("top-level Host names without a wildcard or a negation, each once, passing the destination rule; nothing after the first Match", () => {
    const text = ["Host devbox db-1", "  HostName 10.0.0.5", "Host *.example !bad other.example", "Host devbox", "Host -oProxyCommand=x", "Host u@h",
      "Match host z", "Host after-match", ""].join("\n");
    expect(configAliases(text, destOk)).toEqual(["devbox", "db-1", "other.example", "u@h"]);
  });
});
