// The static read of the owner's ssh config (Stage 3.9c, D161; since Stage 6.6c, D358, it checks nothing): whether a
// Match exec is there (the resolve summary's matchExec), read from the config and every Include without running
// anything — an Include outside ~/.ssh (absolute, ~, ${ENV}, %d / %u, a glob, a relative name), a marker file proves no
// command ran; nothing in the config is an error any more (shell syntax, a program on no PATH, a file that will not do,
// the caps: skipped, the rest still read; tests/ssh-transport.test.ts "(Stage 6.6c, D358)" connects through such a
// config). The aliases list of GET /api/ssh/aliases.
// Run:
//   bun test tests/ssh-config-read.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { destOk } from "../src/ssh/argv.ts";
import { configAliases, lineOf, LOOK_MAX, readSshConfig, splitWords } from "../src/ssh/config-read.ts";
import { SSH_LIMITS } from "../src/ssh/types.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-scan-");
let n = 0;
/** A fake account: its home with ~/.ssh and a config written there (and other files under the home). */
function account(config: string, files: Record<string, string> = {}) {
  const home = join(tmp, `acct-${++n}`);
  mkdirSync(join(home, ".ssh"), { recursive: true });
  for (const [p, body] of Object.entries(files)) { mkdirSync(join(home, p, ".."), { recursive: true }); writeFileSync(join(home, p), body); }
  writeFileSync(join(home, ".ssh", "config"), config);
  return { home, read: (env: Record<string, string> = {}) => readSshConfig({ home, user: "alice", env: { HOME: home, ...env } }) };
}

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

describe("readSshConfig", () => {
  test("a Match exec anywhere (in a Host block, negated, upper case, exec=cmd, in an Include) is found; none: false; a missing config: no files", () => {
    expect(account("Host a\n  Match host b exec \"true\"\n").read().matchExec).toBe(true);
    expect(account("Match !EXEC \"true\"\n").read().matchExec).toBe(true);
    expect([account("Match exec=true\n").read().matchExec, account("Match host x !exec=\"test -e /x\"\n").read().matchExec]).toEqual([true, true]);
    expect(account("Match host executor\nHost exec\n").read().matchExec).toBe(false);
    expect(account("Host x\n  ProxyCommand none\nMatch host y\n").read()).toMatchObject({ matchExec: false });
    const inc = account("Include more.conf\n", { ".ssh/more.conf": "Match exec \"test -e /x\"\n" });
    expect(inc.read()).toEqual({ files: [join(inc.home, ".ssh", "config"), join(inc.home, ".ssh", "more.conf")], matchExec: true });
    expect(readSshConfig({ file: join(tmp, "no-such-config"), home: tmp, user: "alice", env: {} })).toEqual({ files: [], matchExec: false });
  });

  test("every Include in ssh's order: absolute outside ~/.ssh, ~, ${ENV}, %d / %u, a glob (sorted, no dot files), a relative name in ~/.ssh, in any block", () => {
    const ext = join(tmp, `ext-${TAG}`);
    mkdirSync(join(ext, "conf.d"), { recursive: true });
    writeFileSync(join(ext, "conf.d", "b.conf"), "User b\n");
    writeFileSync(join(ext, "conf.d", "a.conf"), `Include ${join(ext, "deeper.conf")}\n`);
    writeFileSync(join(ext, "conf.d", ".hidden.conf"), "Match exec true\n");
    writeFileSync(join(ext, "deeper.conf"), "User d\n");
    writeFileSync(join(ext, "byenv.conf"), "User e\n");
    const a = account([
      "Host x", `  Include ${join(ext, "conf.d", "*.conf")}`, "Include ~/inc/home.conf", "Include ${EXT}/byenv.conf", "Include %d/inc/%u.conf", "Include local.conf", "",
    ].join("\n"), { "inc/home.conf": "User h\n", "inc/alice.conf": "User u\n", ".ssh/local.conf": "User l\n" });
    expect(a.read({ EXT: ext })).toEqual({
      files: [
        join(a.home, ".ssh", "config"), join(ext, "conf.d", "a.conf"), join(ext, "deeper.conf"), join(ext, "conf.d", "b.conf"), join(a.home, "inc", "home.conf"),
        join(ext, "byenv.conf"), join(a.home, "inc", "alice.conf"), join(a.home, ".ssh", "local.conf"),
      ],
      matchExec: false, // (the dot file's Match exec: a glob's * skips dot files, as glob(7))
    });
  });

  test("runs nothing: the marker of a Match exec, a ProxyCommand, a LocalCommand and a KnownHostsCommand is never made", () => {
    const marker = join(tmp, `ran-${TAG}`);
    const a = account([
      `Match exec "touch ${marker}"`, `Host a`, `  ProxyCommand touch ${marker}`, `  LocalCommand touch ${marker}`, `  KnownHostsCommand /usr/bin/touch ${marker}`, "",
    ].join("\n"));
    expect(a.read().matchExec).toBe(true);
    expect(existsSync(marker)).toBe(false);
  });

  test("(Stage 6.6c, D358) nothing is an error: what the guard refused (shell syntax, a program on no PATH, a token, ~user, a relative library) is read; a line, a quote or a ${VAR} ssh itself fails on is skipped", () => {
    // each of these was a config_error of every host until 6.6c: read, the Match exec after them found
    const odd = account([
      `ProxyCommand $HOME/bin/proxy-${TAG} %h %p`, `Host h`, `  ProxyCommand no-such-program-${TAG} %h`, "  KnownHostsCommand ./khc", "  LocalCommand ~bob/run",
      "  PKCS11Provider libopensc.so", "  IdentityFile ${NOPE_" + TAG + "}/k", `Match exec "[ -e ~/.vpn ] && PATH=$HOME/bin:$PATH onvpn"`, "",
    ].join("\n"));
    expect(odd.read()).toEqual({ files: [join(odd.home, ".ssh", "config")], matchExec: true });
    // ssh fails on these (-G: that host's config_error): skipped, nothing else made of them
    const bad = account(["  =bad", `Match exec "open`, "Include ${NOPE_" + TAG + "}/x.conf", "Include no-such-file.conf", "Host ok", ""].join("\n"));
    expect(bad.read()).toEqual({ files: [join(bad.home, ".ssh", "config")], matchExec: false });
  });

  test("(Stage 6.6c, D358) a host's token in an Include is a wildcard (every file it could be is read); a bracket glob cannot read is literal; never a throw", () => {
    const a = account("Include hosts/%h.conf x[ a[z-a]\n", { ".ssh/hosts/devbox.conf": "Match exec \"onvpn\"\n", ".ssh/x[": "User x\n", ".ssh/a[z-a]": "User a\n" });
    expect(a.read()).toEqual({ files: [join(a.home, ".ssh", "config"), join(a.home, ".ssh", "hosts", "devbox.conf"), join(a.home, ".ssh", "x["), join(a.home, ".ssh", "a[z-a]")], matchExec: true });
  });

  test("(Stage 6.6c, D358) what may hold a Match exec but cannot be read makes matchExec true (the dialog warns rather than hides): a folder, a FIFO (never waited for) or a file over the cap, ~user, the depth, file and look caps", () => {
    const dir = join(tmp, `cfgdir-${TAG}`);
    mkdirSync(dir);
    const fifo = join(tmp, `fifo-${TAG}`);
    Bun.spawnSync(["mkfifo", fifo]);
    const big = join(tmp, `big-${TAG}`);
    writeFileSync(big, `# ${"x".repeat(SSH_LIMITS.configRead.fileBytes)}\n`);
    for (const f of [dir, fifo, big]) expect([f, readSshConfig({ file: f, home: tmp, user: "u", env: {} })]).toEqual([f, { files: [], matchExec: true }]);
    const inc = account(`Include ${big}\n`);
    expect(inc.read()).toEqual({ files: [join(inc.home, ".ssh", "config")], matchExec: true });
    expect(account("Include ~bob/x.conf\n").read().matchExec).toBe(true);
    // an Include loop stops at the depth cap (ssh's own 16), a glob of many files at the file cap
    const loop = join(tmp, `loop-${TAG}.conf`);
    writeFileSync(loop, `Include ${loop}\n`);
    expect(readSshConfig({ file: loop, home: tmp, user: "u", env: {} })).toMatchObject({ matchExec: true, files: { length: SSH_LIMITS.configRead.depth + 1 } });
    const many = join(tmp, `many-${TAG}`);
    mkdirSync(many);
    for (let i = 0; i < 70; i++) writeFileSync(join(many, `c${String(i).padStart(2, "0")}.conf`), "");
    const top = join(tmp, `many-${TAG}.conf`);
    writeFileSync(top, `Include ${many}/*.conf\n`);
    expect(readSshConfig({ file: top, home: tmp, user: "u", env: {} })).toMatchObject({ matchExec: true, files: { length: SSH_LIMITS.configRead.files } });
    // a glob over a folder of more names than one read looks at: nothing of it read
    const wide = join(tmp, `wide-${TAG}`);
    mkdirSync(wide);
    for (let i = 0; i <= LOOK_MAX; i++) writeFileSync(join(wide, `n${i}`), "");
    const w = account(`Include ${wide}/*\n`);
    expect(w.read()).toEqual({ files: [join(w.home, ".ssh", "config")], matchExec: true });
  });
});

describe("configAliases (GET /api/ssh/aliases)", () => {
  test("top-level Host names without a wildcard or a negation, each once, passing the destination rule; nothing after the first Match", () => {
    const text = ["Host devbox db-1", "  HostName 10.0.0.5", "Host *.example !bad other.example", "Host devbox", "Host -oProxyCommand=x", "Host u@h",
      "Match host z", "Host after-match", ""].join("\n");
    expect(configAliases(text, destOk)).toEqual(["devbox", "db-1", "other.example", "u@h"]);
  });
});
