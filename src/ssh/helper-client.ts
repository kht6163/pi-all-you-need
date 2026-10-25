// The server's side of the SSH remote helper (Stage 3.9d, D163; the wiki's SSH remote projects design §6): the bundle
// (built once per server process and pinned by its sha256: every install sends these bytes, review S13), the remote
// command strings (one fixed template per shell family whose only variable parts are a hex token, a mode name and a
// checked runtime path, §6.2), the probe and its parser, the install and its hash check, and the clients of the
// helper's modes over an SshChannel (src/ssh/types.ts; the transport, 3.9c, opens them):
// - runRemote / runStream: the run mode, RunResult as src/project-sandbox.ts run() gives it;
// - fsHelperSpawn / remoteFsPool: the fs mode as a SandboxFs helper (src/sandbox.ts PoolOptions.spawn), the junk
//   before the sync line stripped, strict ids, fsAnswerCheck on every answer, the line cap, pings;
// - frameCall: browse / env / reap / hash (one `r` frame answers).
// Nothing the helper sends is trusted: the sync line within SSH_LIMITS.syncBytes, frames of the expected types and at
// most SSH_LIMITS.frameBytes, the output caps it promised enforced here again (a helper that sends more is killed and
// the call fails with ssh_helper_failed), every JSON answer checked for its shape before use.
import { createHash, randomBytes } from "node:crypto";
import { join, posix } from "node:path";
import { RUN_MAX_BYTES, RUN_TIMEOUT_MS, type RunOptions, type RunResult } from "../project-sandbox.ts";
import { HelperStartError, SandboxFs, type HelperProc, type HelperSpawn, type PoolOptions } from "../sandbox.ts";
import { encodeFrame, FrameDecoder, FrameError, frameJson, FROM_HELPER, jsonFrame, NONCE, SyncStripper, type Frame } from "./frames.ts";
import {
  SSH_FRAME, SSH_HELPER_MODES, SSH_LIMITS, SSH_MIN_VERSIONS, SSH_REMOTE_CACHE, SSH_RUNTIME_POSIX, SSH_RUNTIME_WIN32,
  type SshChannel, type SshChannelRequest, type SshHelperMode, type SshOs, type SshPlatform, type SshReason, type SshRunExit,
  type SshRunParams, type SshRuntimeKind, type SshShellFamily,
} from "./types.ts";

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
 * same bytes and hash, whatever happens to the sources meanwhile). The SSH feature calls it when it starts.
 */
export function remoteHelperBundle(): Promise<HelperBundle> {
  pinned ??= buildRemoteHelper(false);
  pinned.catch(() => { pinned = undefined; }); // a failed build is tried again
  return pinned;
}

// ---- remote command strings (§6.2) -------------------------------------------------------------------------------------

const SHA12 = /^[0-9a-f]{12}$/;
const HEX = /^[0-9a-f]{8,64}$/;
/** A runtime path the owner named or the probe found, for the family's template (quotes are never needed). */
export function checkRuntime(family: SshShellFamily, rt: string): boolean {
  return family === "posix" ? SSH_RUNTIME_POSIX.test(rt) : SSH_RUNTIME_WIN32.test(rt);
}
/**
 * The command that starts the helper in `mode` (§6.2): posix `/bin/sh -c 'exec "<rt>" <bundle> <mode>'`, cmd
 * `"<rt>" <bundle> <mode>`, PowerShell `& '<rt>' <bundle> <mode>`. Throws on anything but a checked runtime, a hex
 * token and a mode name: nothing else ever reaches the remote shell.
 */
export function helperCommand(family: SshShellFamily, runtime: string, sha12: string, mode: Exclude<SshHelperMode, "env-dump">): string {
  if (!checkRuntime(family, runtime)) throw new HelperError("bad_runtime", "the runtime path is not one piayn can quote");
  if (!SHA12.test(sha12)) throw new Error("bad helper token");
  if (!(SSH_HELPER_MODES as readonly string[]).includes(mode) || mode === ("env-dump" as string)) throw new Error("bad helper mode");
  const file = `${HELPER_DIR}/${sha12}.mjs`;
  if (family === "posix") return `/bin/sh -c 'exec "${runtime}" ${file} ${mode}'`;
  if (family === "cmd") return `"${runtime}" ${file} ${mode}`;
  return `& '${runtime}' ${file} ${mode}`;
}
/**
 * The posix install (§6.2's fallback when there is no sftp; sftp is 3.9d2): the bundle comes on stdin into a private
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

export type RuntimeFound = { kind: SshRuntimeKind; path: string; version: string };
/** What the probe saw (raw, unchecked strings are dropped; nothing here decides what is safe). */
export type ProbeInfo = {
  os: string; arch: string; home: string; loginShell: string; machineId?: string; bash?: string; git?: string;
  runtimes: RuntimeFound[];
};
const PLAIN = /^[\x20-\x7e]{0,4096}$/;
/** The probe's output after its sync line: key=value lines, the runtime candidates deduplicated in probe order. */
export function parseProbe(out: Uint8Array | string, nonce: string): ProbeInfo {
  const bytes = typeof out === "string" ? new TextEncoder().encode(out) : out;
  if (bytes.length > SSH_LIMITS.probeBytes) throw broken("probe output over its cap");
  let rest: Uint8Array | undefined;
  try { rest = new SyncStripper(nonce).push(bytes); } catch { rest = undefined; }
  if (!rest) throw broken("no sync line in the probe's output");
  const info: ProbeInfo = { os: "", arch: "", home: "", loginShell: "", runtimes: [] };
  const seen = new Set<string>();
  for (const raw of new TextDecoder().decode(rest).split("\n")) {
    const line = raw.replace(/\r$/, "");
    const eq = line.indexOf("=");
    if (eq < 1 || !PLAIN.test(line)) continue;
    const k = line.slice(0, eq), v = line.slice(eq + 1);
    if (k === "os" && !info.os) info.os = v.trim();
    else if (k === "arch" && !info.arch) info.arch = v.trim();
    else if (k === "home" && !info.home && v.startsWith("/")) info.home = v;
    else if (k === "shell" && !info.loginShell) info.loginShell = v;
    else if (k === "machine" && v && info.machineId === undefined) info.machineId = v.trim();
    else if (k === "bash" && v.startsWith("/") && info.bash === undefined) info.bash = v;
    else if (k === "git" && v.startsWith("/") && info.git === undefined) info.git = v;
    else if (k === "rt") {
      const sp = v.indexOf(" ");
      const path = sp < 0 ? v : v.slice(0, sp), ver = sp < 0 ? "" : v.slice(sp + 1).trim();
      const base = posix.basename(path);
      const kind: SshRuntimeKind | undefined = /^bun(-|$)/.test(base) ? "bun" : /^node(js)?(-|$|\d)/.test(base) ? "node" : undefined;
      const m = /^v?(\d+\.\d+(?:\.\d+)?)/.exec(ver);
      if (!kind || !m || !SSH_RUNTIME_POSIX.test(path) || seen.has(path)) continue;
      seen.add(path);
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
/** SshPlatform.os of uname -s; anything else is os_unsupported. */
export const osOf = (uname: string): SshOs | undefined => (uname === "Linux" ? "linux" : uname === "Darwin" ? "darwin" : undefined);
export type PlatformAnswer = { ok: true; platform: SshPlatform } | { ok: false; reason: Extract<SshReason, "runtime_missing" | "runtime_too_old" | "os_unsupported" | "helper_failed">; params?: Record<string, string> };
/**
 * The host's platform from a posix probe: its OS (Linux, macOS), the runtime (the owner's when named, else the first
 * candidate at least SSH_MIN_VERSIONS: probe order prefers PATH), the bash tool's shell (bash when there is one, else
 * sh). A missing or too old runtime, an OS piayn does not support: the latched reason with its params.
 */
export function platformOf(info: ProbeInfo, family: SshShellFamily, named?: string): PlatformAnswer {
  const os = osOf(info.os);
  if (!os) return { ok: false, reason: "os_unsupported", params: { os: info.os.slice(0, 40) || "?" } };
  if (!info.home) return { ok: false, reason: "helper_failed" };
  const cands = named !== undefined ? info.runtimes.filter((r) => r.path === named) : info.runtimes;
  const good = cands.find((r) => versionAtLeast(r.version, SSH_MIN_VERSIONS[r.kind]));
  if (!good) {
    const old = cands[0];
    if (!old) return { ok: false, reason: "runtime_missing" };
    return { ok: false, reason: "runtime_too_old", params: { runtime: `${old.kind} ${old.version}`, min: `${old.kind} ${SSH_MIN_VERSIONS[old.kind].join(".")}` } };
  }
  return { ok: true, platform: { os, arch: info.arch.slice(0, 40), flavor: "posix", home: info.home, family, shell: info.bash ? "bash" : "sh", runtime: good } };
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
    return { ok: false, code: e.code, message: e.message.slice(0, 500), extra };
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
  signal?: AbortSignal;
  /** every output frame as it comes (window mode: skipped is set on the chunk that follows an `s` frame) */
  onOutput?: (stream: "stdout" | "stderr", bytes: Uint8Array, skipped?: ShellOutputSkip) => void;
  /** after timeoutMs + this (or after an abort), a helper that has not answered is cut off (client killed); default 2 s */
  graceMs?: number;
  heartbeatMs?: number;
};
const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;
const hasNul = (s: string) => s.includes("\0");

/**
 * The run mode's params from run()'s arguments (src/project-sandbox.ts RunOptions), checked the same way: argv not
 * empty, no NUL, a command name not starting with "-"; env names; stdoutTo is refused remotely (remote_unsupported).
 * `cwd` (absolute or relative to the root) or the candidates of `cwds` ([cwd, contextRoot, root]): the first existing
 * folder inside the root, checked by the helper. `env`: the host's captured login environment (§6.8), under the
 * caller's extras.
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
    if (params.stdin) {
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
 * run() on an open run-mode channel: the RunResult of src/project-sandbox.ts (code null when killed, timedOut, the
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
 * A SandboxFs spawn (src/sandbox.ts PoolOptions.spawn) of fs-mode helpers over `open`: one channel per helper, the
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

/**
 * The strict pool's shape check (PoolOptions.check) of every fs-mode answer: an error is {code, message, path?}
 * strings only; a value is exactly the shape of its method — so a `{__b64}` the client would turn into bytes appears
 * only where bytes belong (sandbox.ts decodeValue decodes any), and a path the helper returns (absolutePath,
 * canonicalPath, fileInfo, listDir, confine) is inside `root` again.
 */
export function fsAnswerCheck(root: string, inside: (p: string, d: string) => boolean = (p, d) => p === d || p.startsWith(d.endsWith("/") ? d : `${d}/`)) {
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
 * A remote project's file helper pool (§7.2): SandboxFs over fs-mode channels with the remote values — at most
 * fsHelpers.max helpers, fsHelpers.idle kept, ready within fsHelpers.readyMs, a call within fsHelpers.callMs; strict
 * ids, fsAnswerCheck, the line cap, a ping every heartbeatMs.
 */
export function remoteFsPool(spawn: HelperSpawn, root: string, log?: (l: string) => void, over: PoolOptions = {}): SandboxFs {
  const L = SSH_LIMITS.fsHelpers;
  return new SandboxFs("", undefined, log, L.callMs, {
    max: L.max, maxIdle: L.idle, readyMs: L.readyMs, spawn, strict: true, check: fsAnswerCheck(root), lineMax: SSH_LIMITS.lineBytes,
    pingMs: SSH_LIMITS.heartbeatMs, ...over,
  });
}

// ---- one host's helper ----------------------------------------------------------------------------------------------

/** What the client needs to drive a host's helper: how to open a channel there, its family and runtime, the bundle. */
export type HelperHost = { open: HelperOpen; family: SshShellFamily; runtime: string; bundle: HelperBundle; serverId: string };

/** A frame-mode call on a new channel (`kind` short: these are quick). */
async function call(h: HelperHost, mode: "browse" | "env" | "reap" | "hash", params: Record<string, unknown>, ms?: number): Promise<any> {
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, mode), kind: "short" });
  return frameCall(ch, { ...params, nonce: newNonce() }, ms);
}

/** The installed bundle's sha256 (hash mode), or undefined when it is missing or does not run. */
export async function installedHash(h: HelperHost): Promise<string | undefined> {
  try {
    const v = await call(h, "hash", {});
    return typeof v?.sha256 === "string" && /^[0-9a-f]{64}$/.test(v.sha256) ? v.sha256 : undefined;
  } catch (e) {
    if (e instanceof HelperError && e.code === "ssh_helper_failed") return undefined;
    throw e;
  }
}
/**
 * The helper installed with the pinned bytes (§6.2): nothing to do when the installed file answers the bundle's hash;
 * else the bundle goes over (posix: the umask 077 cat-and-rename; Windows: sftp, 3.9d2) and the hash is asked again.
 * Throws ssh_helper_failed when it still does not match.
 */
export async function ensureHelper(h: HelperHost): Promise<"present" | "installed"> {
  if ((await installedHash(h)) === h.bundle.sha256) return "present";
  if (h.family !== "posix") throw new HelperError("ssh_helper_failed", "the helper install for this shell family is not available yet");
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
/** Kills what runs of a previous connection left (§6.6); the counts. */
export async function reapRemote(h: HelperHost): Promise<{ killed: number; removed: number }> {
  const v = await call(h, "reap", { serverId: h.serverId });
  if (!plainObj(v) || !isCount(v.killed) || !isCount(v.removed)) throw broken("a reap answer of the wrong shape");
  return { killed: v.killed, removed: v.removed };
}
/** The folder picker on the host (§6.7): list / mkdir / normalize, "~" the account's home. A refusal keeps the picker's code and status. */
export async function browseRemote(h: HelperHost, op: "list" | "mkdir" | "normalize", path: unknown, hidden = false): Promise<any> {
  return call(h, "browse", { op, path: path ?? null, hidden }, 10_000);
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
