// The server's side of the SSH remote helper (Stage 3.9d, D163; 3.9d2, D168: Windows and macOS, sftp, authorize; the
// wiki's SSH remote projects design §6): the bundle
// (built once per server process and pinned by its sha256: every install sends these bytes, review S13), the remote
// command strings (one fixed template per shell family whose only variable parts are a hex token, a mode name and a
// checked runtime path, §6.2), the probe and its parser, the install and its hash check, and the clients of the
// helper's modes over an SshChannel (src/ssh/types.ts; the transport, 3.9c, opens them):
// - runRemote / runStream: the run mode, RunResult as src/project-runner.ts run() gives it;
// - fsHelperSpawn / remoteFsPool: the fs mode as a HelperPool helper (src/fs-pool.ts PoolOptions.spawn), the junk
//   before the sync line stripped, strict ids, fsAnswerCheck on every answer, the line cap, pings;
// - frameCall: browse / env / reap / hash (one `r` frame answers);
// - the mcp mode's client (Stage 7.6c, D394: mcpSpawn / mcpCall and the host's mcpStart, mcpPin, ...) is
//   src/ssh/helper-mcp.ts (Stage 9.0h, D440); it uses this file's channel, frame and check helpers.
// Nothing the helper sends is trusted: the sync line within SSH_LIMITS.syncBytes, frames of the expected types and at
// most SSH_LIMITS.frameBytes, the output caps it promised enforced here again (a helper that sends more is killed and
// the call fails with ssh_helper_failed), every JSON answer checked for its shape before use.
import { createHash, randomBytes } from "node:crypto";
import { join, posix, win32 } from "node:path";
import { rmSync, writeFileSync } from "node:fs";
import { maskClip } from "../mask.ts";
import { Refusal, refuse } from "../refusal.ts";
import { RUN_MAX_BYTES, RUN_TIMEOUT_MS, type RunOptions, type RunResult } from "../project-runner.ts";
import { HelperPool, HelperStartError, type HelperProc, type HelperSpawn, type PoolOptions } from "../fs-pool.ts";
import { FILE_INFOS_MAX } from "../fs-ops.ts";
import { POSIX, WIN32 } from "./confine.ts";
import { encodeFrame, FrameDecoder, FrameError, frameJson, FROM_HELPER, jsonFrame, NONCE, SyncStripper, type Frame } from "./frames.ts";
import {
  SSH_FRAME, SSH_HELPER_MODES, SSH_LIMITS, SSH_MIN_VERSIONS, SSH_REMOTE_CACHE, SSH_RUNTIME_POSIX, SSH_RUNTIME_WIN32, SSH_WORKTREE_STEPS,
  type SshChannel, type SshChannelRequest, type SshHelperMode, type SshOs, type SshPlatform, type SshReason, type SshRunExit,
  type SshRunParams, type SshRuntimeKind, type SshShellChoice, type SshShellFamily,
} from "./types.ts";
import { HEX64, SHELL_ENV_NAME as ENV_NAME } from "../ids.ts";
import { noEnvFileArgs } from "../bun-env.ts";
import { tidyScript } from "../lsp/remote.ts";

export { noEnvFileArgs };

/**
 * A failure of the helper protocol (code ssh_helper_failed) or a refusal the helper answered (its own code). (Stage 11.8k,
 * D590) A marker: refuse(HelperError, code, message, {params}); never answered as it is (toServerError, mcpRefusal turn
 * it into the route's refusal), so its status is only the class's.
 */
export class HelperError extends Refusal {
  static override status = 502;
}
export const broken = (why: string) => refuse(HelperError, "ssh_helper_failed", `remote helper: ${why}`);

/** Opens one channel on the host (the transport's SshChannels.open bound to a host id). */
export type HelperOpen = (req: SshChannelRequest) => Promise<SshChannel>;
export const newNonce = () => randomBytes(16).toString("hex");

// ---- the bundle (§6.1) ------------------------------------------------------------------------------------------------

export type HelperBundle = {
  bytes: Uint8Array;
  sha256: string;
  /** the file name's token: the hash's first 12 hex characters */
  sha12: string;
  /** where it lives on the host, relative to the account's home (sshd starts commands there on every OS) */
  path: string;
};
export const HELPER_DIR = `${SSH_REMOTE_CACHE}/helper`;

/** Bundles src/ssh/remote-main.ts for node (bun runs it too). A test build keeps the test-only hooks (PIAYN_TEST_BUILD). */
export async function buildRemoteHelper(test = false): Promise<HelperBundle> {
  const built = await Bun.build({
    entrypoints: [join(import.meta.dir, "remote-main.ts")], target: "node", format: "esm",
    define: { PIAYN_TEST_BUILD: test ? "true" : "false" }, minify: { syntax: true },
  });
  if (!built.success) throw new Error(`cannot bundle the remote helper: ${built.logs.map(String).join("; ")}`);
  const bytes = new Uint8Array(await built.outputs[0]!.arrayBuffer());
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const sha12 = sha256.slice(0, 12);
  return { bytes, sha256, sha12, path: `${HELPER_DIR}/${sha12}.mjs` };
}
let pinned: Promise<HelperBundle> | undefined;
/**
 * The server's bundle: built on the first call and pinned for the life of the process (every later call answers the
 * same bytes and hash, whatever happens to the sources meanwhile). The SSH feature calls it when the server starts
 * (src/features/ssh.ts, Stage 3.9j, D172), so the bytes are the sources' at the start: a project at the piayn checkout
 * cannot change what a host runs before a restart. A failed build is not tried again (a later try would read the
 * sources as they are then): every install fails with it until the server restarts.
 */
export function remoteHelperBundle(): Promise<HelperBundle> {
  pinned ??= buildRemoteHelper(false);
  return pinned;
}

// ---- remote command strings (§6.2) -------------------------------------------------------------------------------------

const SHA12 = /^[0-9a-f]{12}$/;
const HEX = /^[0-9a-f]{8,64}$/;
/** A runtime path the owner named or the probe found, for the family's template (quotes are never needed). */
export function checkRuntime(family: SshShellFamily, rt: string): boolean {
  return family === "posix" ? SSH_RUNTIME_POSIX.test(rt) : SSH_RUNTIME_WIN32.test(rt);
}
/** The helper's runtime: the probe's (platformOf), its kind and version deciding how it starts (helperCommand). */
export type HelperRuntime = { path: string; kind: SshRuntimeKind; version: string };
/**
 * The command that starts the helper in `mode` (§6.2): posix `/bin/sh -c 'exec "<rt>" <arg> <bundle> <mode>'`, cmd
 * `"<rt>" <arg> <bundle> <mode>`, PowerShell `& '<rt>' <arg> <bundle> <mode>`. Throws on anything but a checked
 * runtime of a known kind, a hex token and a mode name: nothing else ever reaches the remote shell. <arg> (Stage 7.3e,
 * D383): bun's that loads no .env (src/bun-env.ts noEnvFileArgs, a fixed string), as sshd starts the helper in the
 * account's home and bun would load the .env files there into the helper and through its env-dump into the login
 * environment of every remote command; none for node.
 */
export function helperCommand(family: SshShellFamily, runtime: HelperRuntime, sha12: string, mode: Exclude<SshHelperMode, "env-dump">): string {
  if (!checkRuntime(family, runtime.path)) throw refuse(HelperError, "bad_runtime", "the runtime path is not one piayn can quote");
  if (runtime.kind !== "bun" && runtime.kind !== "node") throw refuse(HelperError, "bad_runtime", "the runtime is neither bun nor node");
  if (!SHA12.test(sha12)) throw new Error("bad helper token");
  if (!(SSH_HELPER_MODES as readonly string[]).includes(mode) || mode === ("env-dump" as string)) throw new Error("bad helper mode");
  const rt = runtime.path, args = [...noEnvFileArgs(runtime.kind, runtime.version, family === "posix" ? "posix" : "win32"), `${HELPER_DIR}/${sha12}.mjs`, mode].join(" ");
  if (family === "posix") return `/bin/sh -c 'exec "${rt}" ${args}'`;
  if (family === "cmd") return `"${rt}" ${args}`;
  return `& '${rt}' ${args}`;
}
/**
 * The posix install (§6.2's fallback when sftp is off or fails; sftpInstallBatch is the first choice): the bundle comes on stdin into a private
 * temporary name, then is renamed over the final one. (Stage 11.3f, D571: no umask — the host's own is left as it is)
 * The helper's folder is made 700 (and piayn's cache folder above it not writable by the group or others) by chmod
 * before the bundle is written, so no one else can reach the file it runs, and the file 600, whatever the host's umask.
 * (Stage 11.4q, AU3 #12) Then the older bundles no one uses go (helperTidyCommand's script; its exit is always 0).
 */
export function installCommand(sha12: string, rand: string): string {
  if (!SHA12.test(sha12) || !HEX.test(rand)) throw new Error("bad install token");
  const tmp = `${HELPER_DIR}/.${rand}.tmp`;
  return `/bin/sh -c 'mkdir -p ${HELPER_DIR} && chmod go-w ${SSH_REMOTE_CACHE} && chmod 700 ${HELPER_DIR} && cat > ${tmp} && chmod 600 ${tmp} && mv -f ${tmp} ${HELPER_DIR}/${sha12}.mjs && { ${tidyScript(HELPER_DIR, `${sha12}.mjs`, "helper")}; }'`;
}
/**
 * (Stage 11.4q, AU3 #12) A posix host's older helper bundles no one uses removed (src/lsp/remote.ts tidyScript; the
 * helper's hash mode touches its file at every connection), after an install over sftp, whose batch cannot.
 */
export function helperTidyCommand(sha12: string): string {
  if (!SHA12.test(sha12)) throw new Error("bad install token");
  return `/bin/sh -c '${tidyScript(HELPER_DIR, `${sha12}.mjs`, "helper")}'`;
}

/** The family probe (§6.2, the same string for every shell): sh expands $SHELL, cmd %COMSPEC%, PowerShell $PSVersionTable. */
export const FAMILY_PROBE = `echo piayn-probe "$SHELL" "%COMSPEC%" "$PSVersionTable"`;
/** The shell family from the family probe's output; no probe line (csh errs on an unset variable): posix. */
export function parseFamily(out: string): SshShellFamily {
  const at = out.indexOf("piayn-probe");
  if (at < 0) return "posix";
  const rest = out.slice(at);
  if (rest.includes("System.Management.Automation")) return "powershell";
  if (!rest.includes("%COMSPEC%") && rest.includes("$SHELL")) return "cmd";
  return "posix";
}

/** Fixed places a runtime may be besides PATH (§6.2). */
const POSIX_CANDIDATES = ["/opt/homebrew/bin/bun", "/opt/homebrew/bin/node", "/usr/local/bin/bun", "/usr/local/bin/node", "/usr/bin/bun", "/usr/bin/node"];
/**
 * The posix probe: the sync line, then key=value lines (os, arch, machine, home, shell, bash, git, rt=<path> <version>
 * for every runtime candidate — PATH's, the login shell's PATH's (5 s), ~/.bun, nvm's, the fixed places; with a
 * `runtime` named by the owner only that one). One single-quoted /bin/sh script: no single quote inside, and the only
 * variable parts are the nonce and the checked runtime.
 */
export function probeCommand(nonce: string, runtime?: string): string {
  if (!NONCE.test(nonce)) throw new Error("bad nonce");
  if (runtime !== undefined && !SSH_RUNTIME_POSIX.test(runtime)) throw refuse(HelperError, "bad_runtime", "the runtime path is not one piayn can quote");
  const kv = (k: string, v: string) => `printf "${k}=%s\\n" "${v}"`;
  const each = `case "$c" in /*) [ -x "$c" ] && printf "rt=%s %s\\n" "$c" "$("$c" --version 2>/dev/null | head -n 1)";; esac`;
  const list = runtime !== undefined ? runtime
    : [`$(command -v bun)`, `$(command -v node)`, `$L`, `"$HOME/.bun/bin/bun"`, `$(ls -d "$HOME"/.nvm/versions/node/*/bin/node 2>/dev/null)`, ...POSIX_CANDIDATES].join(" ");
  const login = `L=$( ( "$SHELL" -lc "command -v bun; command -v node" </dev/null 2>/dev/null & p=$!; ( sleep 5; kill -9 $p ) >/dev/null 2>&1 & w=$!; wait $p; kill $w ) 2>/dev/null )`;
  const script = [
    `echo piayn-sync ${nonce}`,
    kv("os", "$(uname -s)"), kv("arch", "$(uname -m)"), kv("machine", "$(cat /etc/machine-id 2>/dev/null)"),
    kv("home", "$HOME"), kv("shell", "$SHELL"), kv("bash", "$(command -v bash)"), kv("git", "$(command -v git)"),
    ...(runtime === undefined ? [login] : []),
    `for c in ${list}; do ${each}; done`,
    "exit 0", // (the last candidate's failed test is not the probe's failure)
  ].join("; ");
  return `/bin/sh -c '${script}'`;
}

/**
 * The probes of Windows (Stage 3.9d2, §6.2, §6.9): the same key=value lines after the sync line, in cmd's and
 * PowerShell's words — the user's profile folder as home, PROCESSOR_ARCHITECTURE, every node / bun on PATH and the
 * fixed places (Program Files\nodejs, ~\.bun\bin, nvm-windows' NVM_SYMLINK) with --version, and found=<path> for
 * bash / pwsh / powershell / git (the bash tool's shell, Q13). Only the nonce and a checked runtime vary.
 * (Verified on a real Windows host in 3.9h; the fake ssh answers only their echo.)
 */
export function probeCommandWindows(family: "cmd" | "powershell", nonce: string, runtime?: string): string {
  if (!NONCE.test(nonce)) throw new Error("bad nonce");
  if (runtime !== undefined && !SSH_RUNTIME_WIN32.test(runtime)) throw refuse(HelperError, "bad_runtime", "the runtime path is not one piayn can quote");
  if (family === "cmd") {
    const ver = (p: string) => `for /f "delims=" %V in ('"${p}" --version 2^>nul') do @echo rt=${p} %V`;
    const head = `echo piayn-sync ${nonce}& echo os=windows& echo arch=%PROCESSOR_ARCHITECTURE%& echo home=%USERPROFILE%`;
    if (runtime !== undefined) return `${head}& ${ver(runtime)}`;
    return [
      head,
      `for /f "delims=" %P in ('where node.exe bun.exe 2^>nul') do @${ver("%P")}`,
      `for %P in ("%ProgramFiles%\\nodejs\\node.exe" "%USERPROFILE%\\.bun\\bin\\bun.exe" "%NVM_SYMLINK%\\node.exe") do @if exist %P ${ver("%~P")}`,
      `for /f "delims=" %P in ('where bash.exe pwsh.exe powershell.exe git.exe 2^>nul') do @echo found=%P`,
      `if exist "%ProgramFiles%\\Git\\bin\\bash.exe" echo found=%ProgramFiles%\\Git\\bin\\bash.exe`,
    ].join("& ");
  }
  const rt = (p: string) => `$v = & ${p} --version 2>$null | Select-Object -First 1; Write-Output "rt=$(${p}) $v"`;
  const head = `Write-Output 'piayn-sync ${nonce}'; Write-Output 'os=windows'; Write-Output "arch=$env:PROCESSOR_ARCHITECTURE"; Write-Output "home=$env:USERPROFILE"`;
  if (runtime !== undefined) return `${head}; $p = '${runtime}'; ${rt("$p")}`;
  return [
    head,
    `$c = @((Get-Command node,bun -All -CommandType Application -ErrorAction SilentlyContinue).Source) + @("$env:ProgramFiles\\nodejs\\node.exe", "$env:USERPROFILE\\.bun\\bin\\bun.exe", "$env:NVM_SYMLINK\\node.exe")`,
    `foreach ($p in $c) { if ($p -and (Test-Path -LiteralPath $p)) { ${rt("$p")} } }`,
    `foreach ($p in @((Get-Command bash,pwsh,powershell,git -All -CommandType Application -ErrorAction SilentlyContinue).Source) + @("$env:ProgramFiles\\Git\\bin\\bash.exe")) { if ($p -and (Test-Path -LiteralPath $p)) { Write-Output "found=$p" } }`,
  ].join("; ");
}

export type RuntimeFound = { kind: SshRuntimeKind; path: string; version: string };
/** What the probe saw (raw, unchecked strings are dropped; nothing here decides what is safe). */
export type ProbeInfo = {
  os: string; arch: string; home: string; loginShell: string; machineId?: string; bash?: string; git?: string;
  runtimes: RuntimeFound[];
  /** Windows: the shells and git found (found= lines; posix has bash / git) */
  found: string[];
};
const PLAIN = /^[\x20-\x7e]{0,4096}$/;
const WIN_HOME = /^[A-Za-z]:\\[^\x00-\x1f"<>|?*]{0,1024}$/;
/** The probe's output after its sync line: key=value lines, the runtime candidates deduplicated in probe order. */
export function parseProbe(out: Uint8Array | string, nonce: string, flavor: "posix" | "win32" = "posix"): ProbeInfo {
  const bytes = typeof out === "string" ? new TextEncoder().encode(out) : out;
  if (bytes.length > SSH_LIMITS.probeBytes) throw broken("probe output over its cap");
  let rest: Uint8Array | undefined;
  try { rest = new SyncStripper(nonce).push(bytes); } catch { rest = undefined; }
  if (!rest) {
    // cmd's echo keeps the trailing blank before "&": accept the sync line with \r or a blank before its newline
    const text = new TextDecoder().decode(bytes).replace(new RegExp(`piayn-sync ${nonce}[ \r]+\n`), `piayn-sync ${nonce}\n`);
    try { rest = new SyncStripper(nonce).push(new TextEncoder().encode(text)); } catch { rest = undefined; }
  }
  if (!rest) throw broken("no sync line in the probe's output");
  const win = flavor === "win32";
  const abs = (v: string) => (win ? WIN_HOME.test(v) : v.startsWith("/"));
  const info: ProbeInfo = { os: "", arch: "", home: "", loginShell: "", runtimes: [], found: [] };
  const seen = new Set<string>();
  for (const raw of new TextDecoder().decode(rest).split("\n")) {
    const line = raw.replace(/\r$/, "").replace(/ +$/, "");
    const eq = line.indexOf("=");
    if (eq < 1 || !PLAIN.test(line)) continue;
    const k = line.slice(0, eq), v = line.slice(eq + 1);
    if (k === "os" && !info.os) info.os = v.trim();
    else if (k === "arch" && !info.arch) info.arch = v.trim();
    else if (k === "home" && !info.home && abs(v)) info.home = v;
    else if (k === "shell" && !info.loginShell) info.loginShell = v;
    else if (k === "machine" && v && info.machineId === undefined) info.machineId = v.trim();
    else if (k === "bash" && abs(v) && info.bash === undefined) info.bash = v;
    else if (k === "git" && abs(v) && info.git === undefined) info.git = v;
    else if (k === "found" && abs(v) && !info.found.includes(v) && info.found.length < 32) info.found.push(v);
    else if (k === "rt") {
      // the version has no blank, a Windows path may ("Program Files")
      const sp = v.lastIndexOf(" ");
      const path = sp < 0 ? v : v.slice(0, sp), ver = sp < 0 ? "" : v.slice(sp + 1).trim();
      const base = (win ? win32 : posix).basename(path).toLowerCase().replace(/\.exe$/, "");
      const kind: SshRuntimeKind | undefined = /^bun(-|$)/.test(base) ? "bun" : /^node(js)?(-|$|\d)/.test(base) ? "node" : undefined;
      const m = /^v?(\d+\.\d+(?:\.\d+)?)/.exec(ver);
      const key = win ? path.toLowerCase() : path;
      if (!kind || !m || !(win ? SSH_RUNTIME_WIN32 : SSH_RUNTIME_POSIX).test(path) || seen.has(key)) continue;
      seen.add(key);
      info.runtimes.push({ kind, path, version: m[1]! });
    }
  }
  return info;
}
const versionAtLeast = (v: string, min: readonly number[]) => {
  const p = v.split(".").map(Number);
  for (let i = 0; i < min.length; i++) { const a = p[i] ?? 0; if (a !== min[i]) return a > min[i]!; }
  return true;
};
/** SshPlatform.os of uname -s (or the Windows probe's "windows"); anything else is os_unsupported. */
export const osOf = (uname: string): SshOs | undefined => (uname === "Linux" ? "linux" : uname === "Darwin" ? "darwin" : uname === "windows" ? "windows" : undefined);
export type PlatformAnswer = { ok: true; platform: SshPlatform; shellPath?: string } | { ok: false; reason: Extract<SshReason, "runtime_missing" | "runtime_too_old" | "os_unsupported" | "helper_failed">; params?: Record<string, string> };
/** WSL's bash (System32\bash.exe) is not Git for Windows' bash: never the bash tool's shell (Q13). */
const isWslBash = (p: string) => /\\windows\\(system32|sysnative)\\bash\.exe$/i.test(p);
/**
 * The bash tool's shell on Windows (Q13): the host's choice, auto = Git for Windows bash, else pwsh 7, else Windows
 * PowerShell 5.1; undefined when the chosen one was not found.
 */
export function windowsShell(found: readonly string[], choice: SshShellChoice = "auto"): { shell: "bash" | "pwsh" | "powershell"; path: string } | undefined {
  const by = (name: string) => found.find((p) => win32.basename(p).toLowerCase() === `${name}.exe` && !(name === "bash" && isWslBash(p)));
  const order: ("bash" | "pwsh" | "powershell")[] = choice === "auto" ? ["bash", "pwsh", "powershell"] : [choice];
  for (const shell of order) { const path = by(shell); if (path) return { shell, path }; }
  return undefined;
}
/**
 * The host's platform from its probe: its OS (Linux, macOS, Windows), the runtime (the owner's when named, else the
 * first candidate at least SSH_MIN_VERSIONS: probe order prefers PATH), the bash tool's shell (posix: bash when there
 * is one, else sh; Windows: windowsShell, its path in shellPath). A missing or too old runtime, an OS piayn does not
 * support: the latched reason with its params.
 */
export function platformOf(info: ProbeInfo, family: SshShellFamily, named?: string, choice: SshShellChoice = "auto"): PlatformAnswer {
  const os = osOf(info.os);
  if (!os || (os === "windows") !== (family !== "posix")) return { ok: false, reason: "os_unsupported", params: { os: info.os.slice(0, 40) || "?" } };
  if (!info.home) return { ok: false, reason: "helper_failed" };
  const same = (a: string, b: string) => (os === "windows" ? a.toLowerCase() === b.toLowerCase() : a === b);
  const cands = named !== undefined ? info.runtimes.filter((r) => same(r.path, named)) : info.runtimes;
  const good = cands.find((r) => versionAtLeast(r.version, SSH_MIN_VERSIONS[r.kind]));
  if (!good) {
    const old = cands[0];
    if (!old) return { ok: false, reason: "runtime_missing" };
    return { ok: false, reason: "runtime_too_old", params: { runtime: `${old.kind} ${old.version}`, min: `${old.kind} ${SSH_MIN_VERSIONS[old.kind].join(".")}` } };
  }
  const base = { os, arch: info.arch.slice(0, 40), home: info.home, family, runtime: good };
  if (os !== "windows") return { ok: true, platform: { ...base, flavor: "posix", shell: info.bash ? "bash" : "sh" } };
  const sh = windowsShell(info.found, choice) ?? windowsShell(info.found, "auto");
  return { ok: true, platform: { ...base, flavor: "win32", shell: sh?.shell ?? "powershell" }, ...(sh ? { shellPath: sh.path } : {}) };
}

/**
 * The command the bash tool and "!cmd" run on a Windows host (§6.9, Q13): Git bash `-c` (the script goes to the host
 * in an environment variable, windowsBashParams — this argv is what the callers see), or PowerShell with the
 * script as -EncodedCommand (UTF-16LE base64: no quoting by any shell on the way), output set to UTF-8 first and the
 * last program's exit status as its own.
 */
export function windowsShellArgv(shell: "bash" | "pwsh" | "powershell", path: string, script: string): string[] {
  if (!SSH_RUNTIME_WIN32.test(path)) throw refuse(HelperError, "bad_runtime", "the shell path is not one piayn can run");
  if (shell === "bash") return [path, "-c", script];
  return [path, "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(script)];
}
/**
 * (Stage 9.6d, D452; pi 1.8.0's NodeExecutionEnv, earendil-works/pi#12340) Git for Windows' bash parses its command
 * line with the Cygwin runtime, which silently cuts a quoted argument after about 8 KB and splits an unquoted one at
 * newlines, so `bash.exe -c <script>` ran only part of a long script (exit 0). The script goes in this environment
 * variable instead (whole or not at all): the runner drops it before the script runs (children do not inherit it),
 * fails when it is missing, keeps `$LINENO` as `bash -c` has it (the unset shares the first line), and `--` keeps a
 * script that starts with "-" from being an option of eval; the words after the script stay `$0` and `$@`.
 */
export const BASH_COMMAND_ENV = "PIAYN_BASH_COMMAND";
export const WINDOWS_BASH_RUNNER = `: "\${${BASH_COMMAND_ENV}?piayn: the command was not passed in ${BASH_COMMAND_ENV}}"; eval -- "unset ${BASH_COMMAND_ENV}; $${BASH_COMMAND_ENV}"`;
/**
 * A run's parameters as they go to a Windows host's helper: a `-c` script for its Git bash (argv[0] the host's shell
 * path, windowsShellArgv's argv) moved into BASH_COMMAND_ENV, the runner in its place; anything else (a posix host,
 * PowerShell, another program) as it is.
 */
export function windowsBashParams<P extends { argv: string[]; env?: Record<string, string> }>(params: P, host: { platform?: { os?: string }; shellPath?: string } | undefined): P {
  const a = params.argv, sh = host?.shellPath;
  if (host?.platform?.os !== "windows" || !sh || win32.basename(sh).toLowerCase() !== "bash.exe" || a.length < 3 || a[0] !== sh || a[1] !== "-c") return params;
  return { ...params, argv: [sh, "-c", WINDOWS_BASH_RUNNER, ...a.slice(3)], env: { ...(params.env ?? {}), [BASH_COMMAND_ENV]: a[2]! } };
}
/** PowerShell's -EncodedCommand text of a script: UTF-8 output first, `exit $LASTEXITCODE` after it. */
export function encodePowerShell(script: string): string {
  const full = `$OutputEncoding = [Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)\n${script}\nexit $LASTEXITCODE`;
  return Buffer.from(full, "utf16le").toString("base64");
}

/**
 * The sftp batch that installs the bundle (§6.2; the argv is the transport's sftpArgs, the batch on its stdin): paths
 * relative to the home with "/" on every OS, a private temporary name renamed over the final one (sftp's rename does
 * not replace: the old file is removed first; "-" lets a step fail, as mkdir of an existing folder does).
 */
export function sftpInstallBatch(localFile: string, sha12: string, rand: string): string {
  if (!/^\/[A-Za-z0-9/._+-]{1,1024}$/.test(localFile)) throw new Error("bad local file");
  if (!SHA12.test(sha12) || !HEX.test(rand)) throw new Error("bad install token");
  const tmp = `${HELPER_DIR}/.${rand}.tmp`, dst = `${HELPER_DIR}/${sha12}.mjs`;
  return [`-mkdir .cache`, `-mkdir ${SSH_REMOTE_CACHE}`, `-mkdir ${HELPER_DIR}`, `put "${localFile}" ${tmp}`, `-rm ${dst}`, `rename ${tmp} ${dst}`, ""].join("\n");
}

// ---- channel reading ------------------------------------------------------------------------------------------------

/** Reads a channel's stdout to its end (at most `max` bytes: more kills the channel) within `ms`; ssh's stderr drained. */
export async function readChannel(ch: SshChannel, max: number, ms: number): Promise<{ bytes: Uint8Array; code: number | null }> {
  drainStderr(ch);
  const parts: Uint8Array[] = [];
  let size = 0;
  const reader = ch.stdout.getReader();
  const t = setTimeout(() => { ch.kill(); reader.cancel().catch(() => {}); }, ms);
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > max) { ch.kill(); throw broken(`more than ${max} bytes of output`); }
      parts.push(value);
    }
  } finally { clearTimeout(t); }
  const { code } = await ch.exited;
  return { bytes: concat(parts), code };
}
/** ssh's own stderr: read (so the pipe never fills) and dropped beyond SSH_LIMITS.stderrBytes. */
export function drainStderr(ch: SshChannel): void {
  (async () => { try { for await (const _ of ch.stderr as any) { /* the transport classifies ssh's messages, not this */ } } catch {} })();
}
function concat(parts: Uint8Array[]): Uint8Array {
  let n = 0;
  for (const p of parts) n += p.length;
  const out = new Uint8Array(n);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** The frames a helper sends after its sync line, as they come; a violation throws FrameError (the caller kills). */
export async function* helperFrames(ch: SshChannel, nonce: string): AsyncGenerator<Frame> {
  const sync = new SyncStripper(nonce);
  const dec = new FrameDecoder(FROM_HELPER);
  for await (const chunk of ch.stdout as any as AsyncIterable<Uint8Array>) {
    const rest = sync.push(chunk);
    if (rest === undefined) continue;
    for (const f of dec.push(rest)) yield f;
  }
  if (!sync.synced) throw new FrameError("no_sync", "the helper ended before its sync line");
  if (dec.buffered) throw new FrameError("unexpected", "the helper ended inside a frame");
}

/** An `r` frame's JSON: {ok: true, value?} or {ok: false, error: {code, message}} (anything else is a violation). */
export function readyOf(f: Frame): { ok: true; value: unknown } | { ok: false; code: string; message: string; extra: Record<string, unknown> } {
  const v = frameJson(f);
  if (v?.ok === true) return { ok: true, value: v.value };
  const e = v?.error;
  if (v?.ok === false && e && typeof e.code === "string" && /^[a-z_]{1,40}$/.test(e.code) && typeof e.message === "string") {
    const extra: Record<string, unknown> = {};
    if (Number.isInteger(e.status)) extra.status = e.status;
    if (e.params && typeof e.params === "object" && !Array.isArray(e.params)) extra.params = e.params;
    return { ok: false, code: e.code, message: maskClip(e.message, 500, { exec: true }), extra };
  }
  throw new FrameError("bad_json", "a ready frame of the wrong shape");
}

/**
 * One request of a frame mode that answers with one `r` frame (browse, env, reap, hash): the params frame, then that
 * answer within `ms`. A refusal throws HelperError with the helper's code (its status / params kept); any other
 * frame, a missing answer or a broken channel is ssh_helper_failed.
 */
export async function frameCall(ch: SshChannel, params: Record<string, unknown> & { nonce: string }, ms = 15_000): Promise<unknown> {
  drainStderr(ch);
  const t = setTimeout(() => ch.kill(), ms);
  try {
    await ch.write(jsonFrame(SSH_FRAME.params, params));
    ch.end();
    for await (const f of helperFrames(ch, params.nonce)) {
      if (f.type !== SSH_FRAME.ready) throw new FrameError("unexpected", `frame ${f.type} where an answer was due`);
      const r = readyOf(f);
      ch.kill(); // one answer: whatever the helper does next is not read
      if (!r.ok) throw refuse(HelperError, r.code, r.message, { params: r.extra as any });
      return r.value;
    }
    throw broken("no answer");
  } catch (e) {
    ch.kill();
    if (e instanceof HelperError) throw e;
    throw broken(String((e as any)?.message ?? e));
  } finally { clearTimeout(t); }
}

// ---- run mode (§6.5) ------------------------------------------------------------------------------------------------

/** The run mode's params frame: SshRunParams and the server id and host entry's id naming the pidfile's folder. */
export type HelperRunParams = SshRunParams & { serverId: string; host: string };
export type ShellOutputSkip = { bytes: number; newlines: number; endsWithNewline: boolean };
export type RunStreamOptions = {
  /** the command's stdin (params.stdin must be true): `i` frames, then `I` */
  stdin?: Uint8Array;
  /**
   * Instead of `stdin` (Stage 3.9q: a language server): called once the params are sent with what writes the command's
   * stdin as it goes (`i` frames of at most 1 MiB) and ends it (`I`).
   */
  live?: (io: { write(bytes: Uint8Array): void; end(): void }) => void;
  signal?: AbortSignal;
  /** every output frame as it comes (window mode: skipped is set on the chunk that follows an `s` frame) */
  onOutput?: (stream: "stdout" | "stderr", bytes: Uint8Array, skipped?: ShellOutputSkip) => void;
  /** after timeoutMs + this (or after an abort), a helper that has not answered is cut off (client killed); default 2 s */
  graceMs?: number;
  heartbeatMs?: number;
};
export const hasNul = (s: string) => s.includes("\0");

/**
 * The run mode's params from run()'s arguments (src/project-runner.ts RunOptions), checked the same way: argv not
 * empty, no NUL, a command name not starting with "-"; env names; stdoutTo is refused remotely (remote_unsupported).
 * `cwd` (absolute or relative to the root) or the candidates of `cwds` ([cwd, contextRoot, root]): the first existing
 * folder inside the root, checked by the helper. `env`: the host's captured login environment (§6.8), under the
 * caller's extras. `userCommand` (Stage 7.1m, D380): `user`, the login PATH as it is (else the helper keeps PATH's
 * absolute entries only).
 */
export function runParams(root: string, argv: readonly string[], opts: RunOptions & { cwds?: readonly string[] }, base: { serverId: string; host: string; env?: Record<string, string>; nonce?: string; window?: SshRunParams["window"] }): HelperRunParams {
  if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== "string" || hasNul(a)) || argv[0] === "" || argv[0]!.startsWith("-")) throw new Error("invalid argv");
  for (const [k, v] of Object.entries(opts.env ?? {})) if (!ENV_NAME.test(k) || typeof v !== "string" || hasNul(v)) throw new Error(`invalid environment variable: ${k}`);
  if (opts.stdoutTo !== undefined) throw refuse(HelperError, "remote_unsupported", "stdoutTo is not available for a remote project", { params: { feature: "stdoutTo" } });
  const env = base.env || opts.env ? { ...(base.env ?? {}), ...(opts.env ?? {}) } : undefined;
  return {
    argv: [...argv], cwd: opts.cwd !== undefined ? [opts.cwd] : [...(opts.cwds ?? [])], root, ...(env ? { env } : {}),
    stdin: opts.stdin !== undefined, timeoutMs: opts.timeoutMs ?? RUN_TIMEOUT_MS, maxBytes: Math.max(0, opts.maxBytes ?? RUN_MAX_BYTES),
    keepTail: opts.keepTail === true, ...(base.window ? { window: base.window } : {}), nonce: base.nonce ?? newNonce(), serverId: base.serverId, host: base.host,
    ...(opts.userCommand ? { user: true as const } : {}),
  };
}
/** The channel kind a run asks for (§5.4: runs of at most shortRunMs may take the two reserved slots). */
export const runKind = (p: Pick<SshRunParams, "timeoutMs">): "short" | "long" => (p.timeoutMs <= SSH_LIMITS.shortRunMs ? "short" : "long");

export const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
function exitOf(f: Frame): SshRunExit {
  const v = frameJson(f);
  const okCode = v?.code === null || (Number.isInteger(v?.code) && v.code >= -2_147_483_648 && v.code <= 2_147_483_647);
  const okSig = v?.signal === null || (typeof v?.signal === "string" && /^SIG[A-Z0-9]{1,16}$/.test(v.signal));
  if (!v || !okCode || !okSig || typeof v.truncated !== "boolean" || typeof v.timedOut !== "boolean") throw new FrameError("bad_json", "an exit frame of the wrong shape");
  return { code: v.code, signal: v.signal, truncated: v.truncated, timedOut: v.timedOut };
}
function skipOf(f: Frame): { stream: "stdout" | "stderr"; skipped: ShellOutputSkip } {
  const v = frameJson(f);
  const s = v?.skipped;
  if ((v?.stream !== "stdout" && v?.stream !== "stderr") || !s || !isCount(s.bytes) || !isCount(s.newlines) || typeof s.endsWithNewline !== "boolean") throw new FrameError("bad_json", "a skipped frame of the wrong shape");
  return { stream: v.stream, skipped: { bytes: s.bytes, newlines: s.newlines, endsWithNewline: s.endsWithNewline } };
}

/**
 * Runs the params on an open run-mode channel and streams its output; resolves with the exit. The caps the helper
 * promised are enforced here: without a window at most maxBytes per stream in total, with one at most
 * window.maxBytes + 4 per frame (the shortest tail that is more than the window, cut on a character) and an `s` frame
 * only before an output frame. A violation kills the channel and throws ssh_helper_failed; a refusal (`r` not ok)
 * throws HelperError with the helper's code. A timeout or an abort sends `k`; a helper still silent graceMs later is
 * cut off and the exit is {code: null, timedOut} as run() reports a killed command.
 */
export async function runStream(ch: SshChannel, params: HelperRunParams, o: RunStreamOptions = {}): Promise<SshRunExit> {
  drainStderr(ch);
  const grace = o.graceMs ?? 2000;
  let truncated = false, timedOut = false, cut = false;
  const send = (b: Uint8Array) => ch.write(b).catch(() => {});
  const cutOff = () => { cut = true; ch.kill(); };
  let killTimer: ReturnType<typeof setTimeout> | undefined;
  const cancel = () => { send(encodeFrame(SSH_FRAME.kill)); clearTimeout(killTimer); killTimer = setTimeout(cutOff, grace); };
  const timer = setTimeout(() => { timedOut = true; cancel(); }, params.timeoutMs);
  const hb = setInterval(() => send(encodeFrame(SSH_FRAME.heartbeat)), o.heartbeatMs ?? SSH_LIMITS.heartbeatMs);
  const onAbort = () => cancel();
  if (o.signal?.aborted) { clearTimeout(timer); clearInterval(hb); ch.kill(); throw new Error("aborted"); }
  o.signal?.addEventListener("abort", onAbort);
  const counts = { stdout: 0, stderr: 0 };
  const perFrame = params.window ? params.window.maxBytes + 4 : Infinity;
  try {
    await send(jsonFrame(SSH_FRAME.params, params));
    if (params.stdin && o.live) {
      o.live({
        write: (b) => { for (let off = 0; off < b.length; off += 1024 * 1024) void send(encodeFrame(SSH_FRAME.stdin, b.subarray(off, off + 1024 * 1024))); },
        end: () => { void send(encodeFrame(SSH_FRAME.stdinEnd)); },
      });
    } else if (params.stdin) {
      const data = o.stdin ?? new Uint8Array(0);
      for (let off = 0; off < data.length; off += 1024 * 1024) await send(encodeFrame(SSH_FRAME.stdin, data.subarray(off, off + 1024 * 1024)));
      await send(encodeFrame(SSH_FRAME.stdinEnd));
    }
    let ready = false;
    let skip: ShellOutputSkip | undefined;
    let exit: SshRunExit | undefined;
    for await (const f of helperFrames(ch, params.nonce)) {
      if (!ready) {
        if (f.type !== SSH_FRAME.ready) throw new FrameError("unexpected", `frame ${f.type} before the ready frame`);
        const r = readyOf(f);
        if (!r.ok) throw refuse(HelperError, r.code, r.message, { params: r.extra as any });
        ready = true;
        continue;
      }
      if (f.type === SSH_FRAME.stdout || f.type === SSH_FRAME.stderr) {
        const stream = f.type === SSH_FRAME.stdout ? "stdout" : "stderr";
        if (f.payload.length > perFrame) throw new FrameError("too_large", `an output frame of ${f.payload.length} bytes over the window`);
        counts[stream] += f.payload.length;
        if (!params.window && counts[stream] > params.maxBytes) throw new FrameError("too_large", `more than maxBytes (${params.maxBytes}) of ${stream}`);
        o.onOutput?.(stream, f.payload, skip);
        skip = undefined;
      } else if (f.type === SSH_FRAME.skipped) {
        if (!params.window || skip) throw new FrameError("unexpected", "a skipped frame out of place");
        skip = skipOf(f).skipped;
      } else if (f.type === SSH_FRAME.exit) {
        if (skip) throw new FrameError("unexpected", "a skipped frame with no output after it");
        exit = exitOf(f);
        break;
      } else throw new FrameError("unexpected", `frame ${f.type} during the run`);
    }
    if (!exit) {
      if (cut) return { code: null, signal: null, truncated, timedOut };
      throw new FrameError("unexpected", "the helper ended without an exit frame");
    }
    truncated = exit.truncated;
    ch.end();
    return { ...exit, timedOut: exit.timedOut || timedOut, ...(timedOut ? { code: null } : {}) };
  } catch (e) {
    ch.kill();
    if (e instanceof HelperError) throw e;
    if (cut) return { code: null, signal: null, truncated, timedOut };
    throw broken(String((e as any)?.message ?? e));
  } finally {
    clearTimeout(timer); clearTimeout(killTimer); clearInterval(hb);
    o.signal?.removeEventListener("abort", onAbort);
  }
}

/**
 * run() on an open run-mode channel: the RunResult of src/project-runner.ts (code null when killed, timedOut, the
 * output decoded once from its bytes, truncated). RAW output, as run()'s: mask before showing or logging.
 */
export async function runRemote(ch: SshChannel, params: HelperRunParams, o: { stdin?: string | Uint8Array; signal?: AbortSignal; graceMs?: number } = {}): Promise<RunResult> {
  if (params.window) throw new Error("runRemote: no window (use runStream)");
  const out = { stdout: [] as Uint8Array[], stderr: [] as Uint8Array[] };
  const stdin = typeof o.stdin === "string" ? new TextEncoder().encode(o.stdin) : o.stdin;
  const exit = await runStream(ch, { ...params, stdin: stdin !== undefined }, {
    stdin, signal: o.signal, graceMs: o.graceMs, onOutput: (s, b) => out[s].push(b),
  });
  const text = (s: "stdout" | "stderr") => new TextDecoder().decode(concat(out[s]));
  return { code: exit.code, stdout: text("stdout"), stderr: text("stderr"), truncated: exit.truncated, timedOut: exit.timedOut };
}

// ---- fs mode (§6.3, §6.4) -------------------------------------------------------------------------------------------

/** The error code of a channel the transport could not give (SshError's ssh_busy, ssh_<reason>...). */
const openCode = (e: any) => (typeof e?.code === "string" && /^[a-z_]{1,40}$/.test(e.code) ? e.code : "ssh_helper_failed");

/**
 * A HelperPool spawn (src/fs-pool.ts PoolOptions.spawn) of fs-mode helpers over `open`: one channel per helper, the
 * start line {root, nonce}, what comes before the sync line dropped (more than syncBytes of it: the helper fails to
 * start). A channel the transport refuses is a HelperStartError with its code (ssh_busy keeps its meaning).
 */
export function fsHelperSpawn(open: HelperOpen, command: string, root: string, o: { idleMs?: number } = {}): HelperSpawn {
  return async () => {
    let ch: SshChannel;
    try { ch = await open({ command, kind: "short" }); } catch (e: any) { throw refuse(HelperStartError, openCode(e), String(e?.message ?? e)); }
    drainStderr(ch);
    const nonce = newNonce();
    const enc = new TextEncoder();
    let chain: Promise<unknown> = ch.write(enc.encode(`${JSON.stringify({ root, nonce, ...(o.idleMs !== undefined ? { __idleMs: o.idleMs } : {}) })}\n`)).catch(() => {});
    const sync = new SyncStripper(nonce);
    const src = ch.stdout.getReader();
    const stdout = new ReadableStream<Uint8Array>({
      async pull(ctl) {
        for (;;) {
          let r;
          try { r = await src.read(); } catch (e) { ctl.error(e); return; }
          if (r.done) { ctl.close(); return; }
          let rest: Uint8Array | undefined;
          try { rest = sync.push(r.value); } catch (e) { ch.kill(); ctl.error(e); return; }
          if (rest && rest.length) { ctl.enqueue(rest); return; }
        }
      },
      cancel() { src.cancel().catch(() => {}); },
    });
    const proc: HelperProc = {
      stdin: {
        write: (s: string) => { chain = chain.then(() => ch.write(enc.encode(s))).catch(() => {}); return true; },
        end: () => { chain.then(() => ch.end()).catch(() => {}); }, // (Stage 12.1c) a channel already gone: as write's
      },
      stdout,
      exited: ch.exited.then((x) => x.code),
      kill: () => ch.kill(),
    };
    return proc;
  };
}

const isB64 = (v: any) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.__b64 === "string" && /^[A-Za-z0-9+/]*={0,2}$/.test(v.__b64);
export const plainObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
export const str = (v: unknown): v is string => typeof v === "string";
const nothing = (v: unknown) => v === undefined || v === null;
/** worktreeAdd's step times (Stage 6.8d): at most 16 of {what, ms}. */
const worktreeSteps = (v: unknown) => Array.isArray(v) && v.length <= 16 && v.every((s: any) => plainObj(s) && str(s.what) && s.what.length <= 64 && num(s.ms) && Object.keys(s).length === 2);
/** (Stage 10.3c) The files a copyInto copied: each {path, size, mtimeMs}. */
const copiedFiles = (v: unknown) => Array.isArray(v) && v.every((x: any) => plainObj(x) && str(x.path) && num(x.size) && num(x.mtimeMs) && Object.keys(x).length === 3);
/** A message in a worktreeAdd answer: at most SSH_LIMITS.worktree.messageChars. */
const said = (v: unknown) => str(v) && v.length <= SSH_LIMITS.worktree.messageChars;
/** run()'s RunResult (src/project-runner.ts) in an answer. */
const runResult = (v: any) => plainObj(v) && (v.code === null || Number.isInteger(v.code)) && str(v.stdout) && str(v.stderr) && typeof v.truncated === "boolean" && typeof v.timedOut === "boolean" && Object.keys(v).length === 5;
/** A failed git step's result in a worktreeAdd answer: each stream's start, at most outputChars. */
const stepResult = (v: any) => runResult(v) && v.stdout.length <= SSH_LIMITS.worktree.outputChars && v.stderr.length <= SSH_LIMITS.worktree.outputChars;
/** The run mode's refusal of a step: a code and a message, as its ready frame gives them. */
const refusal = (v: any) => plainObj(v) && str(v.code) && /^[a-z_]{1,40}$/.test(v.code) && said(v.message) && Object.keys(v).length === 2;

/**
 * The strict pool's shape check (PoolOptions.check) of every fs-mode answer: an error is {code, message, path?}
 * strings only; a value is exactly the shape of its method — so a `{__b64}` the client would turn into bytes appears
 * only where bytes belong (confined-env.ts decodeValue decodes any), and a path the helper returns (absolutePath,
 * canonicalPath, fileInfo, listDir, confine) is inside `root` again.
 */
export function fsAnswerCheck(root: string, flavor: "posix" | "win32" = "posix") {
  const inside = (flavor === "win32" ? WIN32 : POSIX).inside;
  const inRoot = (p: unknown) => str(p) && !hasNul(p) && inside(p, root);
  const info = (v: any) => plainObj(v) && str(v.name) && inRoot(v.path) && ["file", "directory", "symlink"].includes(v.kind) && num(v.size) && num(v.mtimeMs) && Object.keys(v).length === 5;
  const found = (v: any) => plainObj(v) && str(v.path) && inRoot(v.real) && num(v.size) && num(v.mtimeMs) && Object.values(v).every((x) => typeof x !== "object");
  const absolute = (p: unknown) => str(p) && !hasNul(p) && (flavor === "win32" ? WIN32 : POSIX).path.isAbsolute(p);
  const foundHome = (v: any) => plainObj(v) && absolute(v.path) && absolute(v.real) && num(v.size) && num(v.mtimeMs) && Object.values(v).every((x) => typeof x !== "object");
  const values: Record<string, (v: any) => boolean> = {
    absolutePath: inRoot, canonicalPath: inRoot, confine: inRoot,
    exists: (v) => typeof v === "boolean",
    readTextFile: str,
    readTextLines: (v) => Array.isArray(v) && v.every(str),
    readBinaryFile: isB64, "r.read": isB64,
    fileInfo: info, "r.info": info,
    // (Stage 12.6k) src/fs-ops.ts fileInfosWith: each path's fileInfo value or null
    fileInfos: (v) => Array.isArray(v) && v.length <= FILE_INFOS_MAX && v.every((x) => x === null || info(x)),
    listDir: (v) => Array.isArray(v) && v.every(info),
    openBinaryReader: (v) => plainObj(v) && Number.isInteger(v.handle) && v.handle > 0 && Object.keys(v).length === 1,
    "r.scanLines": (v) => plainObj(v) && Object.values(v).every(num),
    writeFile: nothing, appendFile: nothing, truncateFile: nothing, flushFile: nothing, flushDir: nothing, createDir: nothing, remove: nothing,
    renameFile: nothing, createNewFile: nothing, "r.close": nothing,
    kind: (v) => ["file", "dir", "link", "other", "missing"].includes(v),
    rootState: (v) => ["ok", "project_missing", "project_replaced"].includes(v),
    repoAbove: (v) => typeof v === "boolean",
    readCapped: (v) => plainObj(v) && isB64(v.bytes) && num(v.size) && num(v.mtimeMs) && typeof v.truncated === "boolean" && Object.keys(v).length === 4,
    scanContext: (v) => Array.isArray(v) && v.every(found),
    // (Stage 11.1b, D558) home: the account's ~/.agents/skills on the host (outside the root: an absolute real path)
    scanCommands: (v) => plainObj(v) && Array.isArray(v.prompts) && v.prompts.every(found) && Array.isArray(v.skills) && v.skills.every((s: any) => found(s))
      && (v.home === undefined || (Array.isArray(v.home) && v.home.every(foundHome))) && Object.keys(v).length === (v.home === undefined ? 2 : 3),
    walk: (v) => plainObj(v) && Array.isArray(v.files) && v.files.every(str) && typeof v.truncated === "boolean" && Object.keys(v).length === 2,
    head: (v) => plainObj(v) && (v.text === null || (str(v.text) && v.text.length <= 4096)) && Object.keys(v).length === 1,
    copyNew: (v) => plainObj(v) && Array.isArray(v.skipped) && v.skipped.every(str) && Object.keys(v).length === 1,
    // (Stage 10.3c) src/fs-ops.ts copyIntoSync's answer (remote-fs.ts copyInto)
    copyInto: (v) => plainObj(v) && copiedFiles(v.copied) && typeof v.more === "boolean" && Object.keys(v).length === 3 && Array.isArray(v.skipped)
      && v.skipped.every((s: any) => plainObj(s) && str(s.path) && ["link", "exists", "size", "not_file", "outside", "failed"].includes(s.why) && Object.keys(s).length === 2),
    appendExclude: (v) => plainObj(v) && typeof v.changed === "boolean" && Object.keys(v).length === 1,
    // (Stage 12.5i, D647) src/system-file-io.ts's RawFile or SaveRefused (remote-fs.ts systemFile): bytes only in a file's
    systemFile: (v) => plainObj(v) && (
      ((v.state === "none" || v.state === "not_regular") && Object.keys(v).length === 1)
      || (v.state === "file" && isB64(v.bytes) && str(v.version) && /^[0-9a-f]{16}$/.test(v.version) && Object.keys(v).length === 3)
      || (["not_regular", "changed", "io"].includes(v.refused) && (v.detail === undefined || said(v.detail)) && Object.keys(v).every((k) => ["refused", "detail"].includes(k)))),
    // (Stage 12.3g, D627) src/session-tmp.ts hostTmp: make {tmpdir?, why?, bases}, list {folders, more}, remove "done" |
    // {left}, prune (a count) — strings, numbers and plain objects of known keys only
    tmp: (v) => v === "done" || num(v)
      || (plainObj(v) && Object.keys(v).length === 1 && said(v.left))
      || (plainObj(v) && Array.isArray(v.bases) && v.bases.length <= 4 && v.bases.every(absolute) && (v.tmpdir === undefined || absolute(v.tmpdir)) && (v.why === undefined || said(v.why))
        && Object.keys(v).every((k) => ["tmpdir", "why", "bases"].includes(k)))
      || (plainObj(v) && typeof v.more === "boolean" && Array.isArray(v.folders) && v.folders.length <= 1000 && Object.keys(v).length === 2 && v.folders.every((f: any) => plainObj(f)
        && str(f.id) && /^\d{1,15}$/.test(f.id) && (f.newest === null || num(f.newest))
        && (f.look === undefined || f.look === null || (plainObj(f.look) && num(f.look.bytes) && num(f.look.files) && num(f.look.modifiedAt) && typeof f.look.more === "boolean" && Object.keys(f.look).length === 4))
        && Object.keys(f).every((k) => ["id", "newest", "look"].includes(k)))),
    countNew: (v) => Array.isArray(v) && v.length <= 200 && v.every((x: any) => plainObj(x) && str(x.path) && (
      (Number.isInteger(x.added) && x.added >= 0 && x.removed === 0 && Object.keys(x).length === 3) || (x.binary === true && Object.keys(x).length === 2))),
    worktreeAdd: (v) => plainObj(v) && worktreeSteps(v.steps) && num(v.carryMs) && (
      (plainObj(v.made) && inRoot(v.made.path) && str(v.made.branch) && Array.isArray(v.made.skipped) && v.made.skipped.every(str) && inRoot(v.made.source)
        // (Stage 10.3c) the plan echoed: the base commit, no carry, the ignored files copied (their count, those left out)
        && (v.made.at === undefined || (str(v.made.at) && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(v.made.at))) && (v.made.carry === undefined || v.made.carry === false)
        && (v.made.include === undefined || (plainObj(v.made.include) && copiedFiles(v.made.include.copied) && Number.isInteger(v.made.include.skipped) && v.made.include.skipped >= 0 && typeof v.made.include.more === "boolean"
          && (v.made.include.failed === undefined || (str(v.made.include.failed) && /^[a-z_]{1,40}$/.test(v.made.include.failed))) && Object.keys(v.made.include).every((k) => ["copied", "skipped", "more", "failed"].includes(k))))
        && Object.keys(v.made).every((k) => ["path", "branch", "skipped", "source", "at", "carry", "include"].includes(k)) && Object.keys(v).length === 3)
      || ((SSH_WORKTREE_STEPS as readonly unknown[]).includes(v.failed) && Object.keys(v).every((k) => ["failed", "r", "refused", "message", "steps", "carryMs"].includes(k))
        && (v.r === undefined || stepResult(v.r)) && (v.refused === undefined || refusal(v.refused)) && (v.message === undefined || said(v.message)))),
    // (Stage 6.8e) the check's look: the .git's kind, whether a folder above has one, git's whole result or its refusal
    worktreeCheck: (v) => plainObj(v) && ["file", "dir", "link", "other", "missing"].includes(v.dotGit) && typeof v.above === "boolean"
      && ((runResult(v.r) && v.refused === undefined) || (refusal(v.refused) && v.r === undefined)) && Object.keys(v).length === 3,
  };
  return (m: string, r: any): boolean => {
    if (!plainObj(r)) return false;
    if (r.ok === false) {
      const e = r.error;
      return plainObj(e) && str(e.code) && /^[a-z_]{1,40}$/.test(e.code) && str(e.message) && (e.path === undefined || str(e.path)) && Object.keys(e).every((k) => ["code", "message", "path"].includes(k)) && Object.keys(r).length === 2;
    }
    if (r.ok !== true || !Object.keys(r).every((k) => k === "ok" || k === "value")) return false;
    const f = values[m];
    return !!f && f(r.value);
  };
}

/**
 * A remote project's file helper pool (§7.2): HelperPool over fs-mode channels with the remote values — at most
 * fsHelpers.max helpers, fsHelpers.idle kept, ready within fsHelpers.readyMs, a call within fsHelpers.callMs; strict
 * ids, fsAnswerCheck, the line cap, a ping every heartbeatMs.
 */
export function remoteFsPool(spawn: HelperSpawn, root: string, log?: (l: string) => void, over: PoolOptions = {}, flavor: "posix" | "win32" = "posix"): HelperPool {
  const L = SSH_LIMITS.fsHelpers;
  return new HelperPool(log, L.callMs, {
    max: L.max, maxIdle: L.idle, readyMs: L.readyMs, spawn, strict: true, check: fsAnswerCheck(root, flavor), lineMax: SSH_LIMITS.lineBytes,
    pingMs: SSH_LIMITS.heartbeatMs, ...over,
  });
}

// ---- one host's helper ----------------------------------------------------------------------------------------------

/** What the client needs to drive a host's helper: how to open a channel there, its family and runtime, the bundle. */
export type HelperHost = {
  open: HelperOpen; family: SshShellFamily; runtime: HelperRuntime; bundle: HelperBundle; serverId: string;
  /** (Stage 11.6s, D581) the host entry's id (data/ssh/hosts.json): its runs' records are its own on the host */
  host: string;
  /**
   * The install over sftp (§6.2): `run(batch)` runs the host sftp over the master (the transport's sftpArgs, the
   * batch on stdin) and answers its exit status; `tmpDir` is where the bundle is written for its put (data/run/ssh).
   * Without it (or when it fails) a posix host gets the cat install; a Windows host is sftp_unavailable.
   */
  sftp?: { tmpDir: string; run(batch: string): Promise<number | null> };
};
/** The host's path flavor: cmd and PowerShell are Windows (§7.8). */
export const flavorOf = (h: Pick<HelperHost, "family">): "posix" | "win32" => (h.family === "posix" ? "posix" : "win32");

/** A frame-mode call on a new channel (`kind` short: these are quick). */
async function call(h: HelperHost, mode: "browse" | "env" | "reap" | "hash", params: Record<string, unknown>, ms?: number): Promise<any> {
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, mode), kind: "short" });
  return frameCall(ch, { ...params, nonce: newNonce() }, ms);
}

/** The installed bundle's sha256 (hash mode), or undefined when it is missing or does not run. */
export async function installedHash(h: HelperHost): Promise<string | undefined> {
  try {
    const v = await call(h, "hash", {});
    return typeof v?.sha256 === "string" && HEX64.test(v.sha256) ? v.sha256 : undefined;
  } catch (e) {
    if (e instanceof HelperError && e.code === "ssh_helper_failed") return undefined;
    throw e;
  }
}
/**
 * The helper installed with the pinned bytes (§6.2): nothing to do when the installed file answers the bundle's hash;
 * else the bundle goes over (sftp when the host has it, HelperHost.sftp; else posix: the cat-and-rename into a 700 folder,
 * Windows: ssh_sftp_unavailable) and the hash is asked again.
 * Throws ssh_helper_failed when it still does not match.
 */
export async function ensureHelper(h: HelperHost): Promise<"present" | "installed"> {
  if ((await installedHash(h)) === h.bundle.sha256) return "present";
  if (h.sftp && await sftpInstall(h, h.sftp)) {
    if ((await installedHash(h)) !== h.bundle.sha256) throw broken("the installed helper does not answer the bundle's hash");
    if (h.family === "posix") {
      try { await readChannel(await h.open({ command: helperTidyCommand(h.bundle.sha12), kind: "short" }), 4096, 30_000); } catch { /* left for the next install */ }
    }
    return "installed";
  }
  if (h.family !== "posix") throw refuse(HelperError, "ssh_sftp_unavailable", "the helper can only be installed over sftp on this host");
  const ch = await h.open({ command: installCommand(h.bundle.sha12, randomBytes(8).toString("hex")), kind: "short" });
  drainStderr(ch);
  await ch.write(h.bundle.bytes);
  ch.end();
  const out = ch.stdout.getReader();
  (async () => { try { for (;;) if ((await out.read()).done) break; } catch {} })(); // a motd: read and dropped
  const t = setTimeout(() => ch.kill(), 30_000);
  const { code } = await ch.exited.finally(() => clearTimeout(t));
  if (code !== 0) throw broken(`install failed (exit ${code})`);
  if ((await installedHash(h)) !== h.bundle.sha256) throw broken("the installed helper does not answer the bundle's hash");
  return "installed";
}

/** The bundle put over sftp: written 600 to tmpDir, the fixed batch, removed whatever happens. True when sftp exited 0. */
async function sftpInstall(h: HelperHost, sftp: NonNullable<HelperHost["sftp"]>): Promise<boolean> {
  const rand = randomBytes(8).toString("hex");
  const local = join(sftp.tmpDir, `helper-${rand}.mjs`);
  writeFileSync(local, h.bundle.bytes, { mode: 0o600, flag: "wx" });
  try { return (await sftp.run(sftpInstallBatch(local, h.bundle.sha12, rand))) === 0; }
  catch { return false; }
  finally { rmSync(local, { force: true }); }
}

/** The login environment (§6.8): checked again here (names, strings, size) — it goes into every run's params. */
export async function captureEnv(h: HelperHost): Promise<{ env: Record<string, string>; source: "login" | "fallback" | "process" }> {
  const v = await call(h, "env", {}, SSH_LIMITS.envMs + 5000);
  const env: Record<string, string> = {};
  let size = 0;
  if (!plainObj(v?.env) || !["login", "fallback", "process"].includes(v.source)) throw broken("an env answer of the wrong shape");
  for (const [k, x] of Object.entries(v.env)) {
    if (!ENV_NAME.test(k) || !str(x) || hasNul(x)) continue;
    size += k.length + x.length + 2;
    if (size > SSH_LIMITS.envBytes) throw broken("the login environment is over its cap");
    env[k] = x;
  }
  return { env, source: v.source };
}
/**
 * Kills what runs of this host entry's previous connection left (§6.6; and what a piayn before 11.6s left, D581); the
 * counts. `prefix` (Stage 6.9a, D368): only the runs whose nonce starts with it (a worktree make's steps, its claim:
 * their helper died, the connection's other runs go on). `drop` (Stage 11.8d): the entry is being removed — its folder
 * goes too once empty.
 */
export async function reapRemote(h: HelperHost, prefix?: string, o: { drop?: true } = {}): Promise<{ killed: number; removed: number }> {
  const v = await call(h, "reap", { serverId: h.serverId, host: h.host, ...(prefix !== undefined ? { prefix } : {}), ...(o.drop ? { drop: true } : {}) });
  if (!plainObj(v) || !isCount(v.killed) || !isCount(v.removed)) throw broken("a reap answer of the wrong shape");
  return { killed: v.killed, removed: v.removed };
}
/** The folder picker on the host (§6.7): list / mkdir / normalize, "~" the account's home. A refusal keeps the picker's code and status. */
export async function browseRemote(h: HelperHost, op: "list" | "mkdir" | "normalize", path: unknown, hidden = false): Promise<any> {
  return call(h, "browse", { op, path: path ?? null, hidden }, 10_000);
}
/**
 * The server user's public key into the account's authorized_keys (§6.10, T17): "added", or "present" when the key
 * is there already. Refusals keep the helper's code: admin_authorized_keys (a Windows administrator), invalid.
 */
export async function authorizeRemote(h: HelperHost, line: string): Promise<"added" | "present"> {
  const v = await call(h, "browse", { op: "authorize", line }, 10_000);
  if (v?.result !== "added" && v?.result !== "present") throw broken("an authorize answer of the wrong shape");
  return v.result;
}
/** run() for a remote project's folder on this host: a run-mode channel (short or long by its timeout), runRemote. */
export async function remoteRun(h: HelperHost, root: string, argv: readonly string[], opts: RunOptions & { cwds?: readonly string[]; session?: string } = {}, env?: Record<string, string>): Promise<RunResult> {
  const params = runParams(root, argv, opts, { serverId: h.serverId, host: h.host, env });
  if (opts.signal?.aborted) throw new Error("aborted");
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "run"), kind: runKind(params), session: opts.session, signal: opts.signal });
  return runRemote(ch, params, { stdin: opts.stdin, signal: opts.signal });
}
/** The fs helper spawn of a project root on this host. */
export const remoteFsSpawn = (h: HelperHost, root: string): HelperSpawn => fsHelperSpawn(h.open, helperCommand(h.family, h.runtime, h.bundle.sha12, "fs"), root);
