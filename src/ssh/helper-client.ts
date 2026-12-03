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
// - mcpSpawn / mcpCall (Stage 7.6c, D394): the mcp mode — an MCP stdio server on the host for its whole life, and its
//   ops (which, pin, resolve, prep), each answer checked for its shape.
// Nothing the helper sends is trusted: the sync line within SSH_LIMITS.syncBytes, frames of the expected types and at
// most SSH_LIMITS.frameBytes, the output caps it promised enforced here again (a helper that sends more is killed and
// the call fails with ssh_helper_failed), every JSON answer checked for its shape before use.
import { createHash, randomBytes } from "node:crypto";
import { isIP } from "node:net";
import { join, posix, win32 } from "node:path";
import { rmSync, writeFileSync } from "node:fs";
import { CONTAINER_LABEL, containerName, containerNameRe, containerTagOk, containerTail, scopeOk } from "../docker-names.ts";
import { maskClip } from "../mask.ts";
import { RUN_MAX_BYTES, RUN_TIMEOUT_MS, type RunOptions, type RunResult } from "../project-runner.ts";
import { HelperPool, HelperStartError, type HelperProc, type HelperSpawn, type PoolOptions } from "../fs-pool.ts";
import { POSIX, WIN32 } from "./confine.ts";
import { encodeFrame, FrameDecoder, FrameError, frameJson, FROM_HELPER, jsonFrame, NONCE, SyncStripper, type Frame } from "./frames.ts";
import {
  MCP_SSH_SESSION, SSH_FRAME, SSH_HELPER_MODES, SSH_LIMITS, SSH_MCP_LIMITS, SSH_MIN_VERSIONS, SSH_REMOTE_CACHE, SSH_RUNTIME_POSIX, SSH_RUNTIME_WIN32, SSH_WORKTREE_STEPS,
  type SshChannel, type SshChannelRequest, type SshHelperMode, type SshOs, type SshPlatform, type SshReason, type SshRunExit,
  type SshRunParams, type SshRuntimeKind, type SshShellChoice, type SshShellFamily,
} from "./types.ts";
import { HEX64, SHELL_ENV_NAME as ENV_NAME } from "../ids.ts";
import { noEnvFileArgs } from "../bun-env.ts";

export { noEnvFileArgs };

/** A failure of the helper protocol (code ssh_helper_failed) or a refusal the helper answered (its own code). */
export class HelperError extends Error {
  constructor(readonly code: string, message: string, readonly params?: Record<string, unknown>) { super(message); }
}
const broken = (why: string) => new HelperError("ssh_helper_failed", `remote helper: ${why}`);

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
  if (!checkRuntime(family, runtime.path)) throw new HelperError("bad_runtime", "the runtime path is not one piayn can quote");
  if (runtime.kind !== "bun" && runtime.kind !== "node") throw new HelperError("bad_runtime", "the runtime is neither bun nor node");
  if (!SHA12.test(sha12)) throw new Error("bad helper token");
  if (!(SSH_HELPER_MODES as readonly string[]).includes(mode) || mode === ("env-dump" as string)) throw new Error("bad helper mode");
  const rt = runtime.path, args = [...noEnvFileArgs(runtime.kind, runtime.version, family === "posix" ? "posix" : "win32"), `${HELPER_DIR}/${sha12}.mjs`, mode].join(" ");
  if (family === "posix") return `/bin/sh -c 'exec "${rt}" ${args}'`;
  if (family === "cmd") return `"${rt}" ${args}`;
  return `& '${rt}' ${args}`;
}
/**
 * The posix install (§6.2's fallback when sftp is off or fails; sftpInstallBatch is the first choice): the bundle comes on stdin into a private
 * temporary name, then is renamed over the final one, under umask 077.
 */
export function installCommand(sha12: string, rand: string): string {
  if (!SHA12.test(sha12) || !HEX.test(rand)) throw new Error("bad install token");
  const tmp = `${HELPER_DIR}/.${rand}.tmp`;
  return `/bin/sh -c 'umask 077; mkdir -p ${HELPER_DIR} && cat > ${tmp} && mv -f ${tmp} ${HELPER_DIR}/${sha12}.mjs'`;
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
  if (runtime !== undefined && !SSH_RUNTIME_POSIX.test(runtime)) throw new HelperError("bad_runtime", "the runtime path is not one piayn can quote");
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
  if (runtime !== undefined && !SSH_RUNTIME_WIN32.test(runtime)) throw new HelperError("bad_runtime", "the runtime path is not one piayn can quote");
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
 * The command the bash tool and "!cmd" run on a Windows host (§6.9, Q13): Git bash `-c`, or PowerShell with the
 * script as -EncodedCommand (UTF-16LE base64: no quoting by any shell on the way), output set to UTF-8 first and the
 * last program's exit status as its own.
 */
export function windowsShellArgv(shell: "bash" | "pwsh" | "powershell", path: string, script: string): string[] {
  if (!SSH_RUNTIME_WIN32.test(path)) throw new HelperError("bad_runtime", "the shell path is not one piayn can run");
  if (shell === "bash") return [path, "-c", script];
  return [path, "-NoLogo", "-NoProfile", "-NonInteractive", "-EncodedCommand", encodePowerShell(script)];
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
function drainStderr(ch: SshChannel): void {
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
async function* helperFrames(ch: SshChannel, nonce: string): AsyncGenerator<Frame> {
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
function readyOf(f: Frame): { ok: true; value: unknown } | { ok: false; code: string; message: string; extra: Record<string, unknown> } {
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
      if (!r.ok) throw new HelperError(r.code, r.message, r.extra as any);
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

/** The run mode's params frame: SshRunParams and the server id naming the pidfile's folder. */
export type HelperRunParams = SshRunParams & { serverId: string };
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
const hasNul = (s: string) => s.includes("\0");

/**
 * The run mode's params from run()'s arguments (src/project-runner.ts RunOptions), checked the same way: argv not
 * empty, no NUL, a command name not starting with "-"; env names; stdoutTo is refused remotely (remote_unsupported).
 * `cwd` (absolute or relative to the root) or the candidates of `cwds` ([cwd, contextRoot, root]): the first existing
 * folder inside the root, checked by the helper. `env`: the host's captured login environment (§6.8), under the
 * caller's extras. `userCommand` (Stage 7.1m, D380): `user`, the login PATH as it is (else the helper keeps PATH's
 * absolute entries only).
 */
export function runParams(root: string, argv: readonly string[], opts: RunOptions & { cwds?: readonly string[] }, base: { serverId: string; env?: Record<string, string>; nonce?: string; window?: SshRunParams["window"] }): HelperRunParams {
  if (!Array.isArray(argv) || argv.length === 0 || argv.some((a) => typeof a !== "string" || hasNul(a)) || argv[0] === "" || argv[0]!.startsWith("-")) throw new Error("invalid argv");
  for (const [k, v] of Object.entries(opts.env ?? {})) if (!ENV_NAME.test(k) || typeof v !== "string" || hasNul(v)) throw new Error(`invalid environment variable: ${k}`);
  if (opts.stdoutTo !== undefined) throw new HelperError("remote_unsupported", "stdoutTo is not available for a remote project", { feature: "stdoutTo" });
  const env = base.env || opts.env ? { ...(base.env ?? {}), ...(opts.env ?? {}) } : undefined;
  return {
    argv: [...argv], cwd: opts.cwd !== undefined ? [opts.cwd] : [...(opts.cwds ?? [])], root, ...(env ? { env } : {}),
    stdin: opts.stdin !== undefined, timeoutMs: opts.timeoutMs ?? RUN_TIMEOUT_MS, maxBytes: Math.max(0, opts.maxBytes ?? RUN_MAX_BYTES),
    keepTail: opts.keepTail === true, ...(base.window ? { window: base.window } : {}), nonce: base.nonce ?? newNonce(), serverId: base.serverId,
    ...(opts.userCommand ? { user: true as const } : {}),
  };
}
/** The channel kind a run asks for (§5.4: runs of at most shortRunMs may take the two reserved slots). */
export const runKind = (p: Pick<SshRunParams, "timeoutMs">): "short" | "long" => (p.timeoutMs <= SSH_LIMITS.shortRunMs ? "short" : "long");

const isCount = (v: unknown) => Number.isInteger(v) && (v as number) >= 0;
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
        if (!r.ok) throw new HelperError(r.code, r.message, r.extra as any);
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
    try { ch = await open({ command, kind: "short" }); } catch (e: any) { throw new HelperStartError(openCode(e), String(e?.message ?? e)); }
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
        end: () => { chain.then(() => ch.end()); },
      },
      stdout,
      exited: ch.exited.then((x) => x.code),
      kill: () => ch.kill(),
    };
    return proc;
  };
}

const isB64 = (v: any) => !!v && typeof v === "object" && !Array.isArray(v) && Object.keys(v).length === 1 && typeof v.__b64 === "string" && /^[A-Za-z0-9+/]*={0,2}$/.test(v.__b64);
const plainObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v);
const str = (v: unknown): v is string => typeof v === "string";
const nothing = (v: unknown) => v === undefined || v === null;
/** worktreeAdd's step times (Stage 6.8d): at most 16 of {what, ms}. */
const worktreeSteps = (v: unknown) => Array.isArray(v) && v.length <= 16 && v.every((s: any) => plainObj(s) && str(s.what) && s.what.length <= 64 && num(s.ms) && Object.keys(s).length === 2);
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
  const values: Record<string, (v: any) => boolean> = {
    absolutePath: inRoot, canonicalPath: inRoot, confine: inRoot,
    exists: (v) => typeof v === "boolean",
    readTextFile: str,
    readTextLines: (v) => Array.isArray(v) && v.every(str),
    readBinaryFile: isB64, "r.read": isB64,
    fileInfo: info, "r.info": info,
    listDir: (v) => Array.isArray(v) && v.every(info),
    openBinaryReader: (v) => plainObj(v) && Number.isInteger(v.handle) && v.handle > 0 && Object.keys(v).length === 1,
    "r.scanLines": (v) => plainObj(v) && Object.values(v).every(num),
    writeFile: nothing, appendFile: nothing, truncateFile: nothing, flushFile: nothing, createDir: nothing, remove: nothing,
    renameFile: nothing, createNewFile: nothing, "r.close": nothing,
    kind: (v) => ["file", "dir", "link", "other", "missing"].includes(v),
    repoAbove: (v) => typeof v === "boolean",
    readCapped: (v) => plainObj(v) && isB64(v.bytes) && num(v.size) && num(v.mtimeMs) && typeof v.truncated === "boolean" && Object.keys(v).length === 4,
    scanContext: (v) => Array.isArray(v) && v.every(found),
    scanCommands: (v) => plainObj(v) && Array.isArray(v.prompts) && v.prompts.every(found) && Array.isArray(v.skills) && v.skills.every((s: any) => found(s)) && Object.keys(v).length === 2,
    walk: (v) => plainObj(v) && Array.isArray(v.files) && v.files.every(str) && typeof v.truncated === "boolean" && Object.keys(v).length === 2,
    head: (v) => plainObj(v) && (v.text === null || (str(v.text) && v.text.length <= 4096)) && Object.keys(v).length === 1,
    copyNew: (v) => plainObj(v) && Array.isArray(v.skipped) && v.skipped.every(str) && Object.keys(v).length === 1,
    appendExclude: (v) => plainObj(v) && typeof v.changed === "boolean" && Object.keys(v).length === 1,
    countNew: (v) => Array.isArray(v) && v.length <= 200 && v.every((x: any) => plainObj(x) && str(x.path) && (
      (Number.isInteger(x.added) && x.added >= 0 && x.removed === 0 && Object.keys(x).length === 3) || (x.binary === true && Object.keys(x).length === 2))),
    worktreeAdd: (v) => plainObj(v) && worktreeSteps(v.steps) && num(v.carryMs) && (
      (plainObj(v.made) && inRoot(v.made.path) && str(v.made.branch) && Array.isArray(v.made.skipped) && v.made.skipped.every(str) && inRoot(v.made.source) && Object.keys(v.made).length === 4 && Object.keys(v).length === 3)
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

// ---- mcp mode (Stage 7.6c, D394; the wave 7.6 design §4.1) ---------------------------------------------------------

/** Where the server runs: its neutral folder ~/.cache/piayn/<serverId>/mcp/cwd/<id>, or a remote project's root. */
export type McpCwd = { kind: "neutral"; id: string } | { kind: "project"; root: string };
/** A program file as the pin op answers it (the approval records it; spawn checks it again right before the start). */
export type McpPinned = { path: string; real: string; sha256: string; size: number; identity: string; exec: boolean };
/**
 * What prep made on the host: MCP's folders and the managed npmrc files (absolute paths there); (Stage 7.7d) the scope
 * of this account's pidfiles there (a docker run's container's label, src/ssh/remote-mcp.ts mcpScope).
 */
export type McpPrep = { home: string; dir: string; cwd?: string; npmrc: string; npmrcGlobal: string; npmCache: string; uvCache: string; python: string; scope: string };
/** The spawn's params frame (src/ssh/remote-mcp.ts checkMcpSpawn checks it again). */
export type McpSpawnParams = {
  op: "spawn"; argv: string[]; cwd: McpCwd; env: Record<string, string>; pin: Pick<McpPinned, "path" | "real" | "sha256" | "identity">[];
  nonce: string; serverId: string; termMs: number; id?: string; container?: string; root?: string;
};
/** (Stage 7.7b, D406) What tidy keeps (src/ssh/remote-mcp.ts mcpTidy) and what it did. */
export type McpTidyParams = { keep: string[]; npm: true | string[]; uv: boolean };
export type McpTidyResult = { removed: string[]; npx: number; caches: ("npm" | "uv")[]; all: boolean; busy: boolean };
/**
 * (Stage 7.7d, D407) What the op `containers` is given (src/ssh/remote-mcp.ts mcpContainers): the pinned docker, the
 * environment of its calls, names to keep; what it did: the containers removed (this home's), how many it found and left.
 */
export type McpContainersParams = { docker: Pick<McpPinned, "path" | "real" | "sha256" | "identity">; env: Record<string, string>; keep: string[] };
export type McpContainersResult = { removed: string[]; left: number };
/**
 * A spawn as its caller gives it: `env` the whole environment the server gets (the helper puts ownCommandEnv over it and
 * PIAYN_MCP_RUN=<nonce> last), `pin` the approved program files, `nonce` (32 hex; default a new one), `termMs` the time
 * between the first `k`'s SIGTERM and the kill, `id` (Stage 7.7b) the MCP server's id (its pidfile records it: tidy keeps
 * what a live run uses), `container` (Stage 7.7d, D407) the container a `docker run` names (src/docker-names.ts
 * containerName with the home's id on the host, the id and the nonce): the run's end removes it; `root` (Stage 7.7d) a
 * project folder the run names (`${project}`) while it runs elsewhere: checked there as a cwd project's.
 */
export type McpSpawnInput = {
  argv: readonly string[]; cwd: McpCwd; env: Record<string, string>; pin?: readonly Pick<McpPinned, "path" | "real" | "sha256" | "identity">[]; nonce?: string; termMs?: number; id?: string;
  container?: string; root?: string;
};
export type McpExit = { code: number | null; signal: string | null };
/** How a server's run ended: its exit (the `x` frame), or the channel's end without one (the master or the helper gone; `error`: a protocol violation, the channel killed). */
export type McpEnd = { exit: McpExit } | { closed: true; error?: string };
/** One server on the host (mcpSpawn): its streams, its stdin, its end. */
export type McpProc = {
  readonly nonce: string;
  /** the pinned files whose identity moved with the same bytes (the caller may record the new identity) */
  readonly moved: { path: string; identity: string }[];
  /** read it as it comes: what is not read holds the channel (backpressure up to the server) */
  readonly stdout: ReadableStream<Uint8Array>;
  /** what is not read past STDERR_QUEUE is dropped (onSkipped) */
  readonly stderr: ReadableStream<Uint8Array>;
  /** the server's stdin (in order; rejects once the channel is gone) */
  write(bytes: Uint8Array): Promise<void>;
  /** its stdin's end (`I`) */
  end(): void;
  /** `k`: the first asks (SIGTERM to its group, killed termMs later), a second kills; still no exit frame termMs + graceMs later: the channel is cut */
  terminate(): void;
  /** cuts the channel: the helper's watchdog kills everything at once */
  kill(): void;
  /** never rejects */
  readonly ended: Promise<McpEnd>;
};
export type McpSpawnOptions = {
  heartbeatMs?: number;
  /** after a terminate(), how long past termMs an exit frame may take (default 5 s) */
  graceMs?: number;
  /** how long the answer to the spawn may take (default 120 s: the pin's hashing included, as long as the pin op's) */
  readyMs?: number;
  /** the stderr dropped (the helper's caps, as it says so; or here: an unread stderr, more than the burst), as it happens */
  onSkipped?: (s: { bytes: number; lines: number }) => void;
  signal?: AbortSignal;
};
const NONCE32 = /^[0-9a-f]{32}$/;
const MCP_FOLDER = /^[A-Za-z0-9_-]{1,64}$/;
/**
 * stderr this client takes from a helper: a burst of at most STDERR_BURST bytes (more than an SSH window and the pipes
 * hold after a stall), refilled at twice the helper's own cap a second; past it frames are dropped and counted (a
 * helper flooding stderr costs reading them, nothing more). What the consumer has not read yet: at most STDERR_QUEUE
 * (then dropped and counted), stdout STDOUT_QUEUE (then the channel is not read: the SSH window holds the helper).
 */
const STDERR_BURST = 4 * 1024 * 1024, STDERR_QUEUE = 1024 * 1024, STDOUT_QUEUE = 4 * 1024 * 1024;
/** The JSON of an `s` or `x` frame at most (bytes). */
const SMALL_FRAME = 256;
/** The codes a helper's refusal may carry (anything else is a broken helper: ssh_helper_failed), and the params kept. */
const MCP_SPAWN_CODES: ReadonlySet<string> = new Set(["invalid", "remote_unsupported", "unsafe_folder", "project_missing", "project_replaced", "pin_changed", "command_not_found", "spawn_failed"]);
const MCP_OP_CODES: ReadonlySet<string> = new Set(["invalid", "not_found", "not_a_file", "too_large", "dns_failed", "unsafe_folder", "unknown", "pin_changed", "docker_unavailable", "docker_failed", "spawn_failed"]);
function mcpRefusal(e: unknown, codes: ReadonlySet<string>, count?: number): unknown {
  if (!(e instanceof HelperError) || e.code === "ssh_helper_failed") return e;
  if (!codes.has(e.code)) return broken(`a refusal the mcp mode does not give: ${e.code}`);
  const p = (e.params as any)?.params;
  let params: Record<string, unknown> | undefined;
  if (e.code === "remote_unsupported" && ["linux", "darwin", "windows"].includes(p?.os)) params = { os: p.os };
  if ((e.code === "not_found" || e.code === "not_a_file" || e.code === "too_large") && Number.isInteger(p?.index) && p.index >= 0 && (count === undefined || p.index < count)) params = { index: p.index };
  if (e.code === "docker_unavailable" && (p?.reason === "down" || p?.reason === "denied")) params = { reason: p.reason };
  return new HelperError(e.code, e.message, params ? { params } : undefined);
}
/**
 * An IP literal as the SSH-host HTTP's address check (7.6e) may take it: no zone, an IPv4-mapped IPv6 address as the
 * IPv4 one, IPv6 in its short form; undefined: not one.
 */
export function plainIp(a: unknown): string | undefined {
  if (!str(a) || a.length > 45 || a.includes("%")) return undefined;
  const v = isIP(a);
  if (v === 4) return a;
  if (v !== 6) return undefined;
  let h: string;
  try { h = new URL(`http://[${a}]/`).hostname.slice(1, -1); } catch { return undefined; }
  const m = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(h);
  if (m) { const x = parseInt(m[1]!, 16), y = parseInt(m[2]!, 16); return `${x >> 8}.${x & 255}.${y >> 8}.${y & 255}`; }
  return h;
}

/** The spawn's params from its input, checked as the helper checks them (invalid argv, invalid environment variable...). */
export function mcpSpawnParams(o: McpSpawnInput & { serverId: string }): McpSpawnParams {
  const argv = [...o.argv];
  if (argv.length === 0 || argv.some((a) => typeof a !== "string" || hasNul(a)) || argv[0] === "" || argv[0]!.startsWith("-")) throw new Error("invalid argv");
  // the program: an absolute path or a bare name (a relative one with a folder would be the folder it runs in)
  if (!posix.isAbsolute(argv[0]!) && !win32.isAbsolute(argv[0]!) && /[\\/]/.test(argv[0]!)) throw new Error("invalid argv");
  const c = o.cwd;
  if (!(c?.kind === "neutral" && MCP_FOLDER.test(c.id)) && !(c?.kind === "project" && str(c.root) && !hasNul(c.root) && (posix.isAbsolute(c.root) || win32.isAbsolute(c.root)))) throw new Error("invalid cwd");
  for (const [k, v] of Object.entries(o.env)) if (!ENV_NAME.test(k) || typeof v !== "string" || hasNul(v)) throw new Error(`invalid environment variable: ${k}`);
  const nonce = o.nonce ?? newNonce();
  if (!NONCE32.test(nonce)) throw new Error("invalid nonce");
  const termMs = o.termMs ?? SSH_MCP_LIMITS.termMs.default;
  if (!Number.isInteger(termMs) || termMs < 0 || termMs > SSH_MCP_LIMITS.termMs.max) throw new Error("invalid termMs");
  const pin = (o.pin ?? []).map((x) => ({ path: x.path, real: x.real, sha256: x.sha256, identity: x.identity }));
  if (pin.length > SSH_MCP_LIMITS.names) throw new Error("invalid pin");
  if (o.id !== undefined && (!MCP_FOLDER.test(o.id) || (c.kind === "neutral" && c.id !== o.id))) throw new Error("invalid id");
  // (Stage 7.7d, D407) the container: this home's name for this server and run, the pinned docker's `run` with piayn's
  // tail before its image@sha256 (src/docker-names.ts containerTail; the helper checks the scope is its own); this home's
  // label or name in a run that names no container: refused
  if (o.container !== undefined) {
    const name = o.container;
    if (!containerTagOk(o.serverId) || o.id === undefined || name !== containerName(o.serverId, o.id, nonce) || !containerNameRe(o.serverId).test(name)
      || pin.length === 0 || argv[1] !== "run" || !containerTail(argv, name, o.serverId)) throw new Error("invalid container");
  } else if (containerTagOk(o.serverId) && argv.some((a) => a.includes(`${CONTAINER_LABEL}=${o.serverId}`) || a.includes(`piayn-mcp-${o.serverId}-`))) throw new Error("invalid container");
  if (o.root !== undefined && !(str(o.root) && !hasNul(o.root) && (posix.isAbsolute(o.root) || win32.isAbsolute(o.root)))) throw new Error("invalid root");
  return {
    op: "spawn", argv, cwd: c.kind === "neutral" ? { kind: "neutral", id: c.id } : { kind: "project", root: c.root }, env: { ...o.env }, pin, nonce, serverId: o.serverId, termMs,
    ...(o.id !== undefined ? { id: o.id } : {}), ...(o.container !== undefined ? { container: o.container } : {}), ...(o.root !== undefined ? { root: o.root } : {}),
  };
}

const isAbs = (flavor: "posix" | "win32") => (p: unknown): p is string => str(p) && !hasNul(p) && p.length <= 4096 && (flavor === "posix" ? posix : win32).isAbsolute(p);
export type McpOpParams = { op: "which"; names: string[]; path: string } | { op: "pin"; paths: string[]; optional?: true } | { op: "resolve"; name: string } | { op: "prep"; id?: string }
  | ({ op: "tidy" } & McpTidyParams) | ({ op: "containers" } & McpContainersParams);
/**
 * One mcp op on an open mcp-mode channel (frameCall), its answer checked for its shape (a violation: ssh_helper_failed;
 * a refusal: HelperError with the helper's code — invalid, not_found {index}, dns_failed, unsafe_folder...): which ->
 * name -> realpath | null; pin -> McpPinned[] (in order; `optional`: null for a path that is no file); resolve -> IP
 * literals; prep -> McpPrep; (Stage 7.7b) tidy -> McpTidyResult (removed: ids of the folders asked about only).
 */
export async function mcpCall(ch: SshChannel, params: McpOpParams & { nonce: string; serverId: string }, ms = 30_000, flavor: "posix" | "win32" = "posix"): Promise<unknown> {
  let v: any;
  try { v = await frameCall(ch, params, ms); } catch (e) { throw mcpRefusal(e, MCP_OP_CODES, params.op === "pin" ? params.paths.length : undefined); }
  const abs = isAbs(flavor);
  if (params.op === "which") {
    const found = v?.found;
    if (!Array.isArray(found) || found.length !== params.names.length || !found.every((x: any, i: number) => x?.name === params.names[i] && (x.path === null || abs(x.path)))) throw broken("a which answer of the wrong shape");
    return Object.fromEntries(found.map((x: any) => [x.name, x.path]));
  }
  if (params.op === "pin") {
    const files = v?.files;
    const one = (x: any, i: number) => (x === null ? params.optional === true : x?.path === params.paths[i] && abs(x.real) && str(x.sha256) && HEX64.test(x.sha256)
      && isCount(x.size) && str(x.identity) && x.identity.length <= 512 && typeof x.exec === "boolean");
    if (!Array.isArray(files) || files.length !== params.paths.length || !files.every(one)) throw broken("a pin answer of the wrong shape");
    return files.map((x: any) => (x === null ? null : { path: x.path, real: x.real, sha256: x.sha256, size: x.size, identity: x.identity, exec: x.exec } satisfies McpPinned));
  }
  if (params.op === "tidy") {
    const keep = new Set(params.keep);
    const ok = plainObj(v) && Object.keys(v).length === 5 && Array.isArray(v.removed) && v.removed.length <= 4096
      && v.removed.every((x: unknown) => str(x) && MCP_FOLDER.test(x) && !keep.has(x)) && isCount(v.npx) && Array.isArray(v.caches)
      && v.caches.every((x: unknown) => x === "npm" || x === "uv") && new Set(v.caches).size === v.caches.length && typeof v.all === "boolean" && typeof v.busy === "boolean";
    if (!ok) throw broken("a tidy answer of the wrong shape");
    return { removed: [...v.removed], npx: v.npx, caches: [...v.caches], all: v.all, busy: v.busy } satisfies McpTidyResult;
  }
  if (params.op === "containers") {
    // (Stage 7.7d) removed: this home's names only, none it was asked to keep
    const keep = new Set(params.keep), re = containerNameRe(params.serverId);
    const ok = plainObj(v) && Object.keys(v).length === 2 && Array.isArray(v.removed) && v.removed.length <= 256
      && v.removed.every((x: unknown) => str(x) && re.test(x) && !keep.has(x)) && new Set(v.removed).size === v.removed.length && isCount(v.left);
    if (!ok) throw broken("a containers answer of the wrong shape");
    return { removed: [...v.removed], left: v.left } satisfies McpContainersResult;
  }
  if (params.op === "resolve") {
    const a = v?.addresses;
    const ips = Array.isArray(a) && a.length <= SSH_MCP_LIMITS.addresses ? a.map(plainIp) : [];
    if (!ips.length || ips.some((x) => x === undefined)) throw broken("a resolve answer of the wrong shape");
    return [...new Set(ips as string[])];
  }
  // prep: the folders where they must be, below the home it names (the caller compares that home with the probe's)
  const J = flavor === "posix" ? posix.join : win32.join;
  const dir = abs(v?.home) ? J(v.home, ".cache", "piayn", params.serverId, "mcp") : "";
  const want: McpPrep = { home: v?.home, dir, ...(params.id !== undefined ? { cwd: J(dir, "cwd", params.id) } : {}), npmrc: J(dir, "npmrc"), npmrcGlobal: J(dir, "npmrc-global"),
    npmCache: J(dir, "cache", "npm"), uvCache: J(dir, "cache", "uv"), python: J(dir, "python"), scope: v?.scope };
  if (!dir || !plainObj(v) || !scopeOk(v.scope) || Object.keys(v).length !== Object.keys(want).length || !Object.entries(want).every(([k, x]) => v[k] === x)) throw broken("a prep answer of the wrong shape");
  return want;
}

function mcpExitOf(f: Frame): McpExit {
  const v = frameJson(f);
  const okCode = v?.code === null || (Number.isInteger(v?.code) && v.code >= -2_147_483_648 && v.code <= 2_147_483_647);
  const okSig = v?.signal === null || (typeof v?.signal === "string" && /^SIG[A-Z0-9]{1,16}$/.test(v.signal));
  if (!v || !okCode || !okSig) throw new FrameError("bad_json", "an exit frame of the wrong shape");
  return { code: v.code, signal: v.signal };
}

/**
 * Runs the spawn params on an open mcp-mode channel: resolves once the helper answered (a refusal: HelperError with its
 * code — remote_unsupported {os}, unsafe_folder, project_missing, project_replaced, pin_changed, command_not_found,
 * spawn_failed, invalid; anything else, a broken or silent helper: ssh_helper_failed) with the server's McpProc. Then
 * nothing the helper sends is trusted: `o`, `e`, `s` and `x` frames only, an `e` frame within the helper's caps, `s`
 * {stream: "stderr", bytes, lines} and `x` {code, signal} small; anything else kills the channel and ends the run as
 * closed with the error. stdout is read as the consumer reads it (STDOUT_QUEUE ahead: the SSH window then holds the
 * helper, which pauses the server); stderr past the burst or past what the consumer left unread is dropped and
 * counted (onSkipped); a cancelled stream's data is dropped. Heartbeats every heartbeatMs while it runs.
 */
export async function mcpSpawn(ch: SshChannel, params: McpSpawnParams, o: McpSpawnOptions = {}): Promise<McpProc> {
  drainStderr(ch);
  let outC!: ReadableStreamDefaultController<Uint8Array>, errC!: ReadableStreamDefaultController<Uint8Array>;
  let outGone = false, errGone = false, cut = false;
  let wantOut: (() => void) | undefined;
  const release = () => { const w = wantOut; wantOut = undefined; w?.(); };
  const stdout = new ReadableStream<Uint8Array>({ start: (c) => { outC = c; }, pull: release, cancel: () => { outGone = true; release(); } }, new ByteLengthQueuingStrategy({ highWaterMark: STDOUT_QUEUE }));
  const stderr = new ReadableStream<Uint8Array>({ start: (c) => { errC = c; }, cancel: () => { errGone = true; } }, new ByteLengthQueuingStrategy({ highWaterMark: STDERR_QUEUE }));
  const frames = helperFrames(ch, params.nonce)[Symbol.asyncIterator]();
  const readyT = setTimeout(() => ch.kill(), o.readyMs ?? 120_000);
  let moved: { path: string; identity: string }[];
  try {
    if (o.signal?.aborted) throw new Error("aborted");
    await ch.write(jsonFrame(SSH_FRAME.params, params));
    const first = await frames.next();
    if (first.done) throw broken("no answer");
    if (first.value.type !== SSH_FRAME.ready) throw new FrameError("unexpected", `frame ${first.value.type} before the answer`);
    const r = readyOf(first.value);
    if (!r.ok) throw mcpRefusal(new HelperError(r.code, r.message, r.extra as any), MCP_SPAWN_CODES);
    const m = (r.value as any)?.moved;
    if (!Array.isArray(m) || m.length > params.pin.length || !m.every((x: any) => params.pin.some((p) => p.path === x?.path) && str(x.identity) && x.identity.length <= 512)) throw new FrameError("bad_json", "an answer of the wrong shape");
    moved = m.map((x: any) => ({ path: x.path, identity: x.identity }));
  } catch (e) {
    ch.kill();
    if (e instanceof HelperError) throw e;
    throw broken(String((e as any)?.message ?? e));
  } finally { clearTimeout(readyT); }

  let done = false, termed = false;
  let writes: Promise<void> = Promise.resolve();
  const queue = (b: Uint8Array): Promise<void> => {
    const w = writes.then(() => { if (done) throw new Error("the MCP server's channel is closed"); return ch.write(b); });
    writes = w.catch(() => {});
    return w;
  };
  const hb = setInterval(() => { void queue(encodeFrame(SSH_FRAME.heartbeat)).catch(() => {}); }, o.heartbeatMs ?? SSH_LIMITS.heartbeatMs);
  let cutT: ReturnType<typeof setTimeout> | undefined;
  const cutOff = () => { cut = true; ch.kill(); release(); };
  o.signal?.addEventListener("abort", cutOff);
  // the stderr bucket (a monotonic clock: a clock stepped back takes nothing)
  let bucket = STDERR_BURST, at = performance.now();
  const take = (n: number) => {
    const now = performance.now();
    bucket = Math.min(STDERR_BURST, bucket + (Math.max(0, now - at) / 1000) * 2 * SSH_MCP_LIMITS.stderrPerSec);
    at = now;
    if (bucket < n) return false;
    bucket -= n;
    return true;
  };
  const ended = (async (): Promise<McpEnd> => {
    try {
      for (;;) {
        const n = await frames.next();
        if (n.done) return { closed: true };
        const f = n.value;
        if (f.type === SSH_FRAME.stdout) {
          if (outGone) continue;
          try { outC.enqueue(f.payload); } catch { outGone = true; continue; }
          while (!outGone && !cut && (outC.desiredSize ?? 1) <= 0) await new Promise<void>((r) => { wantOut = r; });
        } else if (f.type === SSH_FRAME.stderr) {
          if (f.payload.length > SSH_MCP_LIMITS.stderrPerSec + SSH_MCP_LIMITS.stderrLine + 1) throw new FrameError("too_large", `a stderr frame of ${f.payload.length} bytes`);
          if (errGone) continue;
          let kept = take(f.payload.length) && (errC.desiredSize ?? 1) > 0;
          if (kept) { try { errC.enqueue(f.payload); } catch { errGone = true; kept = false; } }
          if (!kept && !errGone) o.onSkipped?.({ bytes: f.payload.length, lines: 0 });
        } else if (f.type === SSH_FRAME.skipped) {
          if (f.payload.length > SMALL_FRAME) throw new FrameError("too_large", "a skipped frame too large");
          const v = frameJson(f);
          if (v?.stream !== "stderr" || !isCount(v.bytes) || !isCount(v.lines)) throw new FrameError("bad_json", "a skipped frame of the wrong shape");
          if (take(SMALL_FRAME)) o.onSkipped?.({ bytes: v.bytes, lines: v.lines });
        } else if (f.type === SSH_FRAME.exit) {
          if (f.payload.length > SMALL_FRAME) throw new FrameError("too_large", "an exit frame too large");
          return { exit: mcpExitOf(f) };
        } else throw new FrameError("unexpected", `frame ${f.type} during the run`);
      }
    } catch (e) {
      return { closed: true, error: String((e as any)?.message ?? e) };
    }
  })().then((end) => {
    done = true;
    clearInterval(hb); clearTimeout(cutT);
    o.signal?.removeEventListener("abort", cutOff);
    ch.kill();
    try { outC.close(); } catch {}
    try { errC.close(); } catch {}
    return end;
  });
  return {
    nonce: params.nonce, moved, stdout, stderr, ended,
    write: (bytes) => {
      let last: Promise<void> = Promise.resolve();
      for (let off = 0; off < bytes.length; off += 1024 * 1024) last = queue(encodeFrame(SSH_FRAME.stdin, bytes.subarray(off, off + 1024 * 1024)));
      return last;
    },
    end: () => { void queue(encodeFrame(SSH_FRAME.stdinEnd)).catch(() => {}); },
    terminate: () => {
      if (done) return;
      void queue(encodeFrame(SSH_FRAME.kill)).catch(() => {});
      if (!termed) { termed = true; cutT = setTimeout(cutOff, params.termMs + (o.graceMs ?? 5000)); }
    },
    kill: cutOff,
  };
}

// ---- one host's helper ----------------------------------------------------------------------------------------------

/** What the client needs to drive a host's helper: how to open a channel there, its family and runtime, the bundle. */
export type HelperHost = {
  open: HelperOpen; family: SshShellFamily; runtime: HelperRuntime; bundle: HelperBundle; serverId: string;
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
 * else the bundle goes over (sftp when the host has it, HelperHost.sftp; else posix: the umask 077 cat-and-rename,
 * Windows: ssh_sftp_unavailable) and the hash is asked again.
 * Throws ssh_helper_failed when it still does not match.
 */
export async function ensureHelper(h: HelperHost): Promise<"present" | "installed"> {
  if ((await installedHash(h)) === h.bundle.sha256) return "present";
  if (h.sftp && await sftpInstall(h, h.sftp)) {
    if ((await installedHash(h)) !== h.bundle.sha256) throw broken("the installed helper does not answer the bundle's hash");
    return "installed";
  }
  if (h.family !== "posix") throw new HelperError("ssh_sftp_unavailable", "the helper can only be installed over sftp on this host");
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
 * Kills what runs of a previous connection left (§6.6); the counts. `prefix` (Stage 6.9a, D368): only the runs whose
 * nonce starts with it (a worktree make's steps, its claim: their helper died, the connection's other runs go on).
 */
export async function reapRemote(h: HelperHost, prefix?: string): Promise<{ killed: number; removed: number }> {
  const v = await call(h, "reap", { serverId: h.serverId, ...(prefix !== undefined ? { prefix } : {}) });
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
  const params = runParams(root, argv, opts, { serverId: h.serverId, env });
  if (opts.signal?.aborted) throw new Error("aborted");
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "run"), kind: runKind(params), session: opts.session, signal: opts.signal });
  return runRemote(ch, params, { stdin: opts.stdin, signal: opts.signal });
}
/** The fs helper spawn of a project root on this host. */
export const remoteFsSpawn = (h: HelperHost, root: string): HelperSpawn => fsHelperSpawn(h.open, helperCommand(h.family, h.runtime, h.bundle.sha12, "fs"), root);

// ---- the mcp mode on a host (Stage 7.6c, D394) ------------------------------------------------------------------------

/** An mcp op on a new short channel. */
async function mcpOpOn(h: HelperHost, params: McpOpParams, ms?: number): Promise<any> {
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "mcp"), kind: "short" });
  return mcpCall(ch, { ...params, nonce: newNonce(), serverId: h.serverId }, ms, flavorOf(h));
}
/** Each name's program by `path` (the account's login PATH): its realpath, or null. */
export const mcpWhich = (h: HelperHost, names: readonly string[], path: string): Promise<Record<string, string | null>> => mcpOpOn(h, { op: "which", names: [...names], path });
/** Each file's realpath, sha256, size and identity (in order; a missing one: HelperError not_found {params: {index}}). */
export function mcpPin(h: HelperHost, paths: readonly string[]): Promise<McpPinned[]>;
/** `optional` (Stage 7.6d): null for a path that is no file (a command's arguments that may name its scripts). */
export function mcpPin(h: HelperHost, paths: readonly string[], o: { optional: true }): Promise<(McpPinned | null)[]>;
export function mcpPin(h: HelperHost, paths: readonly string[], o: { optional?: boolean } = {}): Promise<(McpPinned | null)[]> {
  return mcpOpOn(h, { op: "pin", paths: [...paths], ...(o.optional ? { optional: true as const } : {}) }, 120_000);
}
/**
 * The host's own answer for a name (its resolver; plainIp literals, no two the same; dns_failed). An IP literal is
 * answered here (plainIp: one with a zone is invalid), with no channel.
 */
export async function mcpResolve(h: HelperHost, name: string): Promise<string[]> {
  if (str(name) && isIP(name) !== 0) {
    const ip = plainIp(name);
    if (ip === undefined) throw new HelperError("invalid", "an address with a zone or of another form");
    return [ip];
  }
  return mcpOpOn(h, { op: "resolve", name });
}
/** MCP's folders and managed npmrc files on the host; with `id`, that server's neutral folder too. */
export const mcpPrep = (h: HelperHost, id?: string): Promise<McpPrep> => mcpOpOn(h, { op: "prep", ...(id !== undefined ? { id } : {}) });
/** (Stage 7.7b, D406) What servers that are gone left in MCP's folder on the host, removed (src/ssh/remote-mcp.ts mcpTidy). */
export function mcpTidy(h: HelperHost, p: McpTidyParams): Promise<McpTidyResult> {
  if (!Array.isArray(p.keep) || !p.keep.every((x) => MCP_FOLDER.test(x)) || (p.npm !== true && !(Array.isArray(p.npm) && p.npm.every((x) => str(x) && !hasNul(x) && x.length > 0 && x.length <= 512)))) {
    return Promise.reject(new Error("invalid tidy parameters"));
  }
  return mcpOpOn(h, { op: "tidy", keep: [...p.keep], npm: p.npm === true ? true : [...p.npm], uv: p.uv === true }, 60_000);
}
/**
 * (Stage 7.7d, D407) What runs that are gone left in the host's docker, removed (src/ssh/remote-mcp.ts mcpContainers): a
 * short channel; its docker calls take up to 15 s each.
 */
export function mcpContainers(h: HelperHost, p: McpContainersParams): Promise<McpContainersResult> {
  return mcpOpOn(h, { op: "containers", docker: { path: p.docker.path, real: p.docker.real, sha256: p.docker.sha256, identity: p.docker.identity }, env: { ...p.env }, keep: [...p.keep] }, 90_000);
}
/** One server on the host: a long channel of the session MCP_SSH_SESSION (SSH_LIMITS.longRunsPerSession a host), mcpSpawn. */
export async function mcpStart(h: HelperHost, input: McpSpawnInput, o: McpSpawnOptions = {}): Promise<McpProc> {
  const params = mcpSpawnParams({ ...input, serverId: h.serverId });
  if (o.signal?.aborted) throw new Error("aborted");
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "mcp"), kind: "long", session: MCP_SSH_SESSION, ...(o.signal ? { signal: o.signal } : {}) });
  return mcpSpawn(ch, params, o);
}
