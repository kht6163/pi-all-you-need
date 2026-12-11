// A Windows SSH host's Git bash gets its -c script in the environment (Stage 9.6d, D452; pi 1.8.0's NodeExecutionEnv,
// earendil-works/pi#12340: Cygwin's command-line parser cut a quoted argument after about 8 KB and split an unquoted one
// at newlines, so `bash.exe -c <script>` ran only part of a long script with exit 0). This machine has no Windows host
// (no check on a real one): the pure part by Windows paths (src/ssh/helper-client.ts windowsBashParams: what the
// helper's run mode gets), and the runner it puts in the script's place run by the real helper run mode
// (src/ssh/remote-run.ts runCommand) with this machine's bash — the whole script runs, its exit status, `$0` / `$@`,
// `$LINENO`, quotes and `$(...)` expanded once, the variable not left to the script's children, a missing variable refused.
// Run: bun run t tests/ssh-gitbash.test.ts
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { BASH_COMMAND_ENV, runParams, WINDOWS_BASH_RUNNER, windowsBashParams, windowsShellArgv } from "../src/ssh/helper-client.ts";
import { hostAdapter } from "../src/ssh/remote-os.ts";
import { checkRunParams, runCommand, type RunIo } from "../src/ssh/remote-run.ts";
import { SSH_FRAME } from "../src/ssh/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE = randomBytes(16).toString("hex");

cleanEnv();
// (Stage 10.6f) this machine's OS adapter (Linux or macOS): the helper run here reads start times and groups with it
const HOST = hostAdapter();
const tmp = tmpHome("piayn-ssh-gitbash-");
const BASH = "C:\\Program Files\\Git\\bin\\bash.exe";
const WIN = { platform: { os: "windows" }, shellPath: BASH };
/** about 20 KB of commands (past Cygwin's ~8 KB cut) with the one that matters last */
const LONG = `${Array.from({ length: 700 }, (_, k) => `x${k}=${"a".repeat(20)}`).join("\n")}\necho tail-ran`;
/** newline-separated words without spaces (split by Cygwin when unquoted) */
const WORDS = "true\ntrue\necho words-ran";
/**
 * (Stage 10.6f) A bash of at least 4 in Git bash's place (Git for Windows' is 5): /bin/bash, else one on PATH or
 * Homebrew's — macOS' /bin/bash is 3.2 (its $LINENO in an eval and a trailing backslash differ). None: the test that
 * runs scripts as Git bash would is skipped, saying so.
 */
const BASH4 = ["/bin/bash", Bun.which("bash"), "/opt/homebrew/bin/bash", "/usr/local/bin/bash"]
  .find((b): b is string => !!b && existsSync(b) && Bun.spawnSync([b, "-c", "[ \"${BASH_VERSINFO[0]}\" -ge 4 ]"]).exitCode === 0);
if (!BASH4) console.warn(`tests/ssh-gitbash.test.ts: the scripts run as Git bash would skipped on ${process.platform} (no bash 4 or later here: Git bash is 5, /bin/bash 3.2 differs)`);
const params = (argv: string[], env?: Record<string, string>) => runParams("C:\\p", argv, { ...(env ? { env } : {}) }, { serverId: "srv", host: "h0123456789", env: { Path: "C:\\Windows" } });

describe("windowsBashParams: what a Windows host's helper gets for a Git bash -c script", () => {
  test("a long script and newline words: no argument past 8 KB or with a newline; the script whole in the environment", () => {
    for (const script of [LONG, WORDS, `exec 2>&1\n${LONG}`]) {
      const p = windowsBashParams(params(windowsShellArgv("bash", BASH, script)), WIN);
      expect(p.argv).toEqual([BASH, "-c", WINDOWS_BASH_RUNNER]);
      expect(p.argv.filter((a) => Buffer.byteLength(a) > 8000 || a.includes("\n"))).toEqual([]);
      expect(p.env).toEqual({ Path: "C:\\Windows", [BASH_COMMAND_ENV]: script });
    }
    // the words after the script stay ($0, $@); the variable replaces one the caller set
    const p = windowsBashParams(params([BASH, "-c", WORDS, "name", "a b"], { [BASH_COMMAND_ENV]: "evil" }), WIN);
    expect([p.argv, p.env?.[BASH_COMMAND_ENV]]).toEqual([[BASH, "-c", WINDOWS_BASH_RUNNER, "name", "a b"], WORDS]);
    expect(WINDOWS_BASH_RUNNER).toBe(`: "\${${BASH_COMMAND_ENV}?piayn: the command was not passed in ${BASH_COMMAND_ENV}}"; eval -- "unset ${BASH_COMMAND_ENV}; $${BASH_COMMAND_ENV}"`);
  });

  test("anything else as it is: a posix host, PowerShell, another program, bash without -c, a host not probed yet", () => {
    const same = [
      [params(["/bin/bash", "-c", LONG]), { platform: { os: "linux" }, shellPath: "/bin/bash" }],
      [params(windowsShellArgv("pwsh", "C:\\Program Files\\PowerShell\\7\\pwsh.exe", LONG)), { platform: { os: "windows" }, shellPath: "C:\\Program Files\\PowerShell\\7\\pwsh.exe" }],
      [params(["C:\\tools\\other.exe", "-c", LONG]), WIN],
      [params(["git", "-c", "core.x=1", "status"]), WIN],
      [params([BASH, "-s"]), WIN],
      [params([BASH, "-c"]), WIN],
      [params([BASH, "-c", LONG]), undefined],
      [params([BASH, "-c", LONG]), { platform: { os: "windows" } }],
    ] as const;
    for (const [p, host] of same) expect(windowsBashParams(p, host as any)).toBe(p);
  });
});

/** A run's frames as runCommand writes them. */
function runIo() {
  const out: { stdout: string; stderr: string; exit?: any } = { stdout: "", stderr: "" };
  const text = (p: Uint8Array | string) => (typeof p === "string" ? p : new TextDecoder().decode(p));
  const io: RunIo = {
    send: (type, payload) => { if (type === SSH_FRAME.stdout) out.stdout += text(payload); else if (type === SSH_FRAME.stderr) out.stderr += text(payload); return true; },
    drain: (cb) => cb(),
    finish: (type, payload) => { if (type === SSH_FRAME.exit) out.exit = JSON.parse(payload); },
    frames: () => {},
  };
  return { io, out };
}

describe("the runner in the helper's run mode (this machine's bash in Git bash's place)", () => {
  mkdirSync(join(tmp, "p"), { recursive: true });
  const root = realpathSync(join(tmp, "p"));
  /** windowsBashParams' answer for a Git bash at /bin/bash, as the helper checks and runs it */
  const run = async (argv: string[], user = true) => {
    const p = windowsBashParams(runParams(root, argv, { cwd: root, ...(user ? { userCommand: true } : {}) }, { serverId: "srv-gitbash", host: "h0123456789", env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" } }), { platform: { os: "windows" }, shellPath: "/bin/bash.exe" });
    const v = checkRunParams(p);
    if (!v.ok) throw new Error(v.message);
    v.value.argv[0] = BASH4!;
    const { io, out } = runIo();
    await runCommand(v.value, io, HOST, tmp);
    return { ...out, code: out.exit?.code };
  };

  test.skipIf(!BASH4)("a long script and newline words run whole; the exit status, $0 / $@, $LINENO and stderr as bash -c has them", async () => {
    const r = await Promise.all([
      run(["/bin/bash.exe", "-c", `exec 2>&1\n${LONG}`]),
      run(["/bin/bash.exe", "-c", WORDS]),
      run(["/bin/bash.exe", "-c", 'echo "$0|$1|$#|$LINENO"\necho "line $LINENO" >&2\nexit 7', "name", "a b"]),
      run(["/bin/bash.exe", "-c", `v='$(echo twice)'\necho "$v" '"' \\`]),
      run(["/bin/bash.exe", "-c", `echo "child:[$(/usr/bin/env | grep -c '^${BASH_COMMAND_ENV}=')]"; echo "own:[\${${BASH_COMMAND_ENV}-unset}]"`], false),
    ]);
    expect([r[0]!.code, r[0]!.stdout]).toEqual([0, "tail-ran\n"]);
    expect([r[1]!.code, r[1]!.stdout]).toEqual([0, "words-ran\n"]);
    expect([r[2]!.code, r[2]!.stdout, r[2]!.stderr]).toEqual([7, "name|a b|1|1\n", "line 2\n"]);
    expect([r[3]!.code, r[3]!.stdout]).toEqual([0, "$(echo twice) \" \\\n"]); // expanded once, as bash -c does
    expect([r[4]!.code, r[4]!.stdout]).toEqual([0, "child:[0]\nown:[unset]\n"]);
  });

  test("the variable missing (a caller that appends the script to argv): refused, nothing run", async () => {
    const { io, out } = runIo();
    const v = checkRunParams({ argv: ["/bin/bash", "-c", WINDOWS_BASH_RUNNER, "echo ran"], cwd: [root], root, env: { PATH: "/usr/bin:/bin" }, stdin: false, timeoutMs: 20_000, maxBytes: 4096, keepTail: false, nonce: NONCE, serverId: "srv-gitbash", host: "h0123456789", user: true });
    if (!v.ok) throw new Error(v.message);
    await runCommand(v.value, io, HOST, tmp);
    expect(out.exit?.code).not.toBe(0);
    expect([out.stdout, out.stderr]).toEqual(["", expect.stringContaining(`${BASH_COMMAND_ENV}: piayn: the command was not passed in ${BASH_COMMAND_ENV}`)]);
  });
});
