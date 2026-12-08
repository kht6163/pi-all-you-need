// A runtime path with "@" (Stage 10.6j, D525): Homebrew installs node as /opt/homebrew/Cellar/node@24/24.22.3_2/bin/node
// (the real path of /opt/homebrew/bin/node, which the host's helper sees as process.execPath). SSH_RUNTIME_POSIX took
// no "@": the owner could not save that path (bad_runtime) and the helper read no login environment. "@" now passes,
// nothing else new; every place the path goes is checked here with real shells:
// - the rule (server, web copy) and the store (hosts.ts checkRuntime: ".." still refused);
// - helperCommand's posix line as the account's login shell parses it (sh, bash, zsh; fish and tcsh when present),
//   then /bin/sh's double quotes; the probe's unquoted for-list and parseProbe; the env-dump line (single quotes) through
//   each login shell; the ssh argv (the command one argument after "--" and the fixed destination);
// - the fake ssh end to end: a host whose runtime is saved as the Cellar path, and one saved as a link whose real path is
//   one (a copy of this bun), whose helper now reads the login environment.
// Run: bun test tests/ssh-runtime-path.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, constants, copyFileSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { channelArgs, allowedSshArgs } from "../src/ssh/argv.ts";
import { SshError } from "../src/ssh/errors.ts";
import { helperCommand, parseProbe, probeCommand } from "../src/ssh/helper-client.ts";
import { checkRuntime } from "../src/ssh/hosts.ts";
import * as remoteHelper from "../src/ssh/remote-helper.ts";
import { SSH_RUNTIME_POSIX } from "../src/ssh/types.ts";
import { SSH_RULES, sshRuntimeOk } from "../web/lib/ssh.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { startServer, type Srv } from "./helpers/server.ts";
import { fakeSsh, sshEnv, type FakeSsh } from "./helpers/ssh.ts";

cleanEnv();
const tmp = tmpHome("piayn-ssh-rtpath-");
const BREW = "/opt/homebrew/Cellar/node@24/24.22.3_2/bin/node";

describe("the rule", () => {
  const passes = [BREW, "/opt/homebrew/Cellar/bun@1/1.2.23_1/bin/bun", "/home/u@corp.example/.bun/bin/bun", "/usr/local/bin/bun", "/home/u/.nvm/versions/node/v24.11.1/bin/node"];
  const refused = ["node", "bin/node", "./node", "/a b/node", "/a$b", "/a$@/node", "/a`id`", "/a'b", '/a"b', "/a\\b", "/~/node", "~/bun", "/a%h", "/a*", "/a?", "/a[b]", "/a!b", "/a;b", "/a(b)", "/a&b", "/a|b", "/a\nb", "/a{b,c}", "/" + "a".repeat(256)];

  test("server and web copy: Homebrew's paths pass; a blank, a relative path, $, a backtick, quotes, ~, %, glob, ! and ( do not", () => {
    for (const r of passes) expect([r, SSH_RUNTIME_POSIX.test(r), sshRuntimeOk(r)]).toEqual([r, true, true]);
    for (const r of refused) expect([r, SSH_RUNTIME_POSIX.test(r), sshRuntimeOk(r)]).toEqual([r, false, false]);
    expect(SSH_RULES.SSH_RUNTIME_POSIX.source).toBe(SSH_RUNTIME_POSIX.source);
  });

  test("the store (hosts.ts): the Homebrew path is saved; \"..\" and the refused ones are bad_runtime", () => {
    expect(checkRuntime(BREW)).toBe(BREW);
    for (const r of ["/opt/homebrew/Cellar/node@24/../../bin/node", "/a/..", ...refused]) {
      let code = "";
      try { checkRuntime(r); } catch (e) { code = e instanceof SshError ? e.code : String(e); }
      expect([r, code]).toEqual([r, "bad_runtime"]);
    }
  });

  test("the helper's own file and bundle (loginEnv): \"@\" passes for both, the rest as before", () => {
    const ok = (remoteHelper as any).envDumpPathsOk as (rt: string, me: string) => boolean;
    expect(typeof ok).toBe("function");
    expect(ok(BREW, "/Users/u/.cache/piayn/helper/0123456789ab.mjs")).toBe(true);
    expect(ok("/usr/bin/node", "/home/u@corp.example/.cache/piayn/helper/0123456789ab.mjs")).toBe(true);
    for (const [rt, me] of [["/a b/node", "/h/x.mjs"], [BREW, "/h/a b.mjs"], ["/a'b", "/h/x.mjs"], [BREW, "/h/$x.mjs"], ["node", "/h/x.mjs"], [BREW, "x.mjs"]]) expect([rt, me, ok(rt, me)]).toEqual([rt, me, false]);
  });
});

describe("every place the path goes, literally", () => {
  /** A runtime stand-in at a Homebrew-shaped path under the test folder: it writes "$0" and its arguments, one per line. */
  const root = join(tmp, "rt");
  const RT = join(root, BREW);
  const OUT = join(root, "out");
  const SHELLS = ["sh", "dash", "bash", "zsh", "fish", "tcsh"].map((s) => [s, Bun.which(s, { PATH: "/usr/local/bin:/usr/bin:/bin" })] as const).filter((x): x is readonly [string, string] => !!x[1]);
  beforeAll(() => {
    mkdirSync(dirname(RT), { recursive: true });
    writeFileSync(RT, `#!/bin/sh\ncase "$1" in --version) echo v24.22.3; exit 0;; esac\nprintf '%s\\n' "$0" "$@" > "$RT_OUT"\n`);
    chmodSync(RT, 0o755);
  });
  const run = (argv: string[]) => {
    rmSync(OUT, { force: true });
    const r = Bun.spawnSync(argv, { cwd: root, env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: root, RT_OUT: OUT }, timeout: 10_000 });
    return { code: r.exitCode, out: r.stdout.toString(), got: (() => { try { return readFileSync(OUT, "utf8").split("\n").slice(0, -1); } catch { return null; } })() };
  };

  test("the test path is one the rule takes (else the rest proves nothing)", () => {
    expect(SSH_RUNTIME_POSIX.test(RT)).toBe(true);
    expect(SHELLS.map(([s]) => s)).toEqual(expect.arrayContaining(["sh", "bash"]));
  });

  test("helperCommand's posix line, as each login shell parses it and /bin/sh runs it: the runtime gets its own path", () => {
    const line = helperCommand("posix", { path: RT, kind: "node", version: "24.22.3" }, "0123456789ab", "fs");
    expect(line).toBe(`/bin/sh -c 'exec "${RT}" .cache/piayn/helper/0123456789ab.mjs fs'`);
    for (const [name, sh] of SHELLS) expect([name, run([sh, "-c", line]).got]).toEqual([name, [RT, ".cache/piayn/helper/0123456789ab.mjs", "fs"]]);
    // bun's form too (its no-.env argument)
    const bunLine = helperCommand("posix", { path: RT, kind: "bun", version: "1.4.3" }, "0123456789ab", "run");
    expect(run(["/bin/sh", "-c", bunLine]).got).toEqual([RT, "--no-env-file", ".cache/piayn/helper/0123456789ab.mjs", "run"]);
  });

  test("the probe with the named runtime: /bin/sh's unquoted for-list keeps it one word, parseProbe takes it", () => {
    const nonce = "0123456789abcdef0123456789abcdef";
    const cmd = probeCommand(nonce, RT);
    expect(cmd).toContain(`for c in ${RT}; do`);
    for (const [name, sh] of SHELLS) {
      const r = run([sh, "-c", cmd]);
      expect([name, r.code, parseProbe(r.out, nonce).runtimes]).toEqual([name, 0, [{ kind: "node", path: RT, version: "24.22.3" }]]);
    }
  });

  test("the env-dump line (single quotes) through each login shell: the runtime and the bundle as they are", () => {
    const me = join(root, "home", "u@corp.example", ".cache", "piayn", "helper", "0123456789ab.mjs");
    const n = "0123456789abcdef0123456789abcdef";
    const line = (remoteHelper as any).envDumpLine(RT, me, n, undefined) as string;
    expect(line).toBe(`exec '${RT}' '${me}' env-dump ${n}`);
    for (const [name, sh] of SHELLS) expect([name, run([sh, "-c", line]).got]).toEqual([name, [RT, me, "env-dump", n]]);
  });

  test("the ssh argv: the command is one argument after \"--\" and the fixed destination (ssh reads no user@host in it)", () => {
    const line = helperCommand("posix", { path: RT, kind: "node", version: "24.22.3" }, "0123456789ab", "fs");
    const a = channelArgs(join(root, "cp"), line);
    expect(a.slice(-3)).toEqual(["--", "piayn", line]);
    expect(a.filter((x) => x.includes("@"))).toEqual([line]);
    expect(allowedSshArgs("channel", a)).toBe(true);
  });
});

describe("the fake ssh, end to end", () => {
  let srv: Srv, c: Client, f: FakeSsh;
  /** A copy of this bun at a Homebrew-shaped path (its process.execPath is that path), and a link to it as brew's bin/ has. */
  const brew = join(tmp, "brew");
  const CELLAR = join(brew, "opt/homebrew/Cellar/bun@1/1.4.3_2/bin/bun");
  const LINK = join(brew, "opt/homebrew/bin/bun");
  afterAll(async () => { await srv?.stop(); });
  beforeAll(async () => {
    mkdirSync(dirname(CELLAR), { recursive: true });
    mkdirSync(dirname(LINK), { recursive: true });
    copyFileSync(process.execPath, CELLAR, constants.COPYFILE_FICLONE);
    chmodSync(CELLAR, 0o755);
    symlinkSync(CELLAR, LINK);
    f = fakeSsh(tmp, { config: "Host brewcellar\n  HostName 192.0.2.96\nHost brewlink\n  HostName 192.0.2.97\n" });
    for (const ip of ["192.0.2.96", "192.0.2.97"]) {
      const home = f.remoteHome(ip);
      mkdirSync(join(home, "proj"), { recursive: true });
      writeFileSync(join(home, ".profile"), "export PIAYN_FX17_LOGIN=from-profile\n");
    }
    srv = await startServer({ home: join(tmp, "home"), env: sshEnv(f), args: ["--code-mode", "off"] });
    c = client(srv.base);
    expect((await c.post("/api/extensions", { id: "ssh", on: true })).status).toBe(200);
  }, 30_000);

  const addHost = async (dest: string, runtime: string) => {
    const res = await c.post("/api/ssh/resolve", { dest });
    const add = await c.post("/api/ssh/hosts", { dest, expect: res.j.hash, runtime });
    expect([add.status, add.j.code ?? null]).toEqual([201, null]);
    const id = add.j.id as string;
    await poll(`the host ${dest} ready`, async () => (await c.get("/api/ssh")).j.hosts.find((h: any) => h.id === id)?.state === "ready", { ms: 30_000 });
    return id;
  };
  /** What a `!` command on the host's project sees of the account's login environment. */
  const loginVar = async (id: string, ip: string) => {
    const p = await c.post("/api/projects", { host: id, path: join(f.remoteHome(ip), "proj") });
    expect(p.status).toBe(201);
    const sid = String((await c.post("/api/sessions", { projectId: p.j.id })).j.id);
    expect((await c.post(`/api/sessions/${sid}/shell`, { command: 'printf "[%s]" "$PIAYN_FX17_LOGIN"' })).status).toBe(202);
    const done = await poll("the ! command", async () => ((await c.get(`/api/sessions/${sid}/state`)).j.items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), { ms: 15_000 });
    return String(done.output).trim();
  };

  test("the runtime saved as the Cellar path: saved, the helper runs it (the channel's command carries it as it is)", async () => {
    const id = await addHost("brewcellar", CELLAR);
    const h = (await c.get("/api/ssh")).j.hosts.find((x: any) => x.id === id);
    expect([h.runtime, h.platform?.runtime?.path, h.platform?.runtime?.kind]).toEqual([CELLAR, CELLAR, "bun"]);
    expect(f.calls().some((x) => x.mode === "channel" && x.command === `/bin/sh -c 'exec "${CELLAR}" --no-env-file .cache/piayn/helper/${x.command!.match(/helper\/([0-9a-f]{12})\.mjs/)?.[1]}.mjs env'`)).toBe(true);
    expect(await loginVar(id, "192.0.2.96")).toBe("[from-profile]");
  }, 60_000);

  test("the runtime saved as brew's link: the helper's own file is the Cellar path, and it reads the login environment", async () => {
    const id = await addHost("brewlink", LINK);
    expect(await loginVar(id, "192.0.2.97")).toBe("[from-profile]");
  }, 60_000);
});
