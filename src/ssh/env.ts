// The tools' ExecutionEnv of an SSH remote project (Stage 3.9e1, D165; the wiki's SSH remote projects design §7.3): what
// src/confined-env.ts createConfinedEnv is for a local project, on the project's host. Built for every tool call and
// section render (pi-durable makes the env per call), so building it does no remote work: every operation goes to
// the host when it is called and fails there with a clean error (ssh_<reason>, ssh_busy) when the host cannot be used.
// - the path methods and renameFile: the remote fs pool (the helper confines every path to the root, relative ones
//   against the first existing folder of [cwd, contextRoot, root]); the binary reader: a leased helper;
// - exec: the run mode (posix: bash, or sh when the host has none; Windows: Git bash or PowerShell, Q13), the output
//   decoded per stream, the bash tool's window sent to the helper (only the tail crosses SSH), the spill (no window)
//   in a NEW folder under the server's spill folder (the bash tool removes the spill file's folder), timeout and abort
//   kill the remote group, options.env over the host's captured login environment but never its PATH, TZ or HOME;
// - createTemp*: the server's spill folder (the spill's own use); openTextLineReader / openDirReader / watch:
//   not_supported, as locally; a failure of the spill folder says its error code, not its path (Stage 6.2z, spillFailure);
// - piaynRoot / piaynContextRoot / piaynHome as locally (the remote root, the worktree top, the account's home) and
//   piaynRemote {hostId, name}: the bash tool leaves the environment alone, the preamble and Archify know the env is remote;
// - the read methods answer a path under /run/piayn/archify from this machine's copy (Stage 3.9m, confined-env.ts withBuiltinReads).
import { appendFile, mkdtemp, writeFile } from "node:fs/promises";
import { join, posix, win32 } from "node:path";
import { randomUUID } from "node:crypto";
import { err, ExecutionError, FileError, ok } from "@earendil-works/pi-durable/env";
import type { FsCalls } from "../backend.ts";
import { maskClip } from "../mask.ts";
import { ONE_LINE } from "../fence.ts";
import { withBuiltinReads } from "../confined-env.ts";
import { spillFailure } from "../spill-env.ts";
import type { ShellOutputSkip } from "./helper-client.ts";
import type { SshRunExit } from "./types.ts";

/** One command on the host as the env runs it (the remote backend's stream()). */
export type RemoteExec = (argv: readonly string[], o: {
  cwds: string[]; env: Record<string, string>; timeoutMs: number; maxBytes: number; signal: AbortSignal;
  window?: { maxBytes: number; maxLines: number; minIntervalMs: number };
  onOutput: (stream: "stdout" | "stderr", bytes: Uint8Array, skipped?: ShellOutputSkip) => void;
}) => Promise<SshRunExit>;

export type RemoteEnvOptions = {
  hostId: string;
  /** the host's display name (piaynRemote) */
  name: string;
  root: string;
  cwd?: string;
  contextRoot?: string;
  flavor: "posix" | "win32";
  /** the remote account's home (piaynHome) */
  home: string;
  fs: FsCalls;
  exec: RemoteExec;
  /** the argv of a shell command string on this host (posix: bash / sh -c; Windows: windowsShellArgv) */
  shellArgv: (script: string) => string[];
  /** the server's spill folder (700): createTemp* and the spill of an exec without a window */
  spillDir: string;
  /** the server's log: a spill folder's failure as Node gave it (Stage 6.2z) */
  log?: (line: string) => void;
  /** remote project files for the prompt sections (3.9e2) */
  files?: unknown;
};

/** The variables a caller's options.env may not set on a remote host (its login environment's own; review I5). */
const KEPT = new Set(["PATH", "TZ", "HOME"]);
const PATH_METHODS = ["absolutePath", "readTextFile", "readTextLines", "readBinaryFile", "writeFile", "appendFile", "truncateFile",
  "flushFile", "fileInfo", "listDir", "canonicalPath", "exists", "createDir", "remove"];
const SAFE_NAME_PART = /^[A-Za-z0-9._-]{0,64}$/;
const safeNamePart = (v: unknown) => v === undefined || v === null || (typeof v === "string" && SAFE_NAME_PART.test(v) && !v.includes(".."));
/** No timeout given: the longest the helper takes. */
const NO_TIMEOUT_MS = 2_147_483_647;
/** An exec without a window keeps at most this much of each stream (the helper reads and drops the rest). */
const EXEC_MAX_BYTES = 64 * 1024 * 1024;

const decodeValue = (v: any): any => {
  if (v && typeof v === "object") {
    if (typeof v.__b64 === "string") return new Uint8Array(Buffer.from(v.__b64, "base64"));
    if (Array.isArray(v)) return v.map(decodeValue);
    return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, decodeValue(x)]));
  }
  return v;
};
const toResult = (r: any) => (r?.ok ? ok(decodeValue(r.value)) : err(new FileError(fileCode(r?.error?.code), errText(r?.error), r?.error?.path)));
/** pi-durable's file error codes; an SSH code (ssh_unreachable, ssh_busy …) stays readable in the message. */
const FILE_CODES = new Set(["aborted", "not_found", "permission_denied", "not_directory", "is_directory", "invalid", "not_supported", "unknown"]);
const fileCode = (c: unknown): any => (typeof c === "string" && FILE_CODES.has(c) ? c : "unknown");
const errText = (e: any) => {
  const code = typeof e?.code === "string" ? e.code : "unknown";
  const msg = String(e?.message ?? "remote file helper error");
  return FILE_CODES.has(code) || msg.startsWith(code) ? msg : `${code}: ${msg}`;
};
const aborted = (ctx: any) => (ctx?.abortSignal?.aborted ? err(new FileError("aborted", "aborted")) : undefined);

/** The ExecutionEnv of a remote project's tools (see the module comment). */
export function createRemoteEnv(o: RemoteEnvOptions): any {
  const P = o.flavor === "win32" ? win32 : posix;
  const within = (p: string, d: string) => { const r = P.relative(d, p); return r === "" || (!r.startsWith("..") && !P.isAbsolute(r)); };
  const cwd = o.cwd ?? o.root;
  const contextRoot = o.contextRoot !== undefined && within(cwd, o.contextRoot) ? o.contextRoot : o.root;
  /** the cwd candidates of every call: the session's folder, its worktree's top, the root (the helper takes the first that exists) */
  const c = [...new Set([cwd, contextRoot, o.root])];
  const running = new Set<AbortController>();
  /** (Stage 6.2z) a spill folder's failure: its error code for the tool, Node's message (the path in it) for the log */
  const spillFailed = (e: unknown) => {
    o.log?.(`spill folder: ${maskClip(String((e as any)?.message ?? e), 400, ONE_LINE)}`);
    return spillFailure(e);
  };

  const fileOp = (name: string) => async (path: string, ...rest: any[]) => {
    const ctx = rest[rest.length - 1];
    const a = aborted(ctx);
    if (a) return a;
    return toResult(await o.fs.call(name, [path, ...rest.slice(0, -1)], c));
  };
  const env: any = {
    id: `ssh:${o.hostId}`,
    cwd,
    piaynRoot: o.root,
    piaynContextRoot: contextRoot,
    piaynHome: o.home,
    piaynRemote: { hostId: o.hostId, name: o.name },
    piaynFiles: o.files,
    async joinPath(parts: string[]) { return ok(P.join(...parts)); },
    async renameFile(a: string, b: string, ctx: any) {
      const x = aborted(ctx);
      if (x) return x;
      return toResult(await o.fs.call("renameFile", [a, b], c));
    },
    async openBinaryReader(path: string, options: unknown, ctx: any) {
      const x = aborted(ctx);
      if (x) return x;
      const r = await o.fs.openReader(path, options ?? null, c);
      if (!r.ok) return toResult(r);
      const { lease } = r;
      const h = lease.handle;
      return ok({
        info: async (cx: any) => aborted(cx) ?? toResult(await lease.call("r.info", [h])),
        read: async (offset: number, length: number, cx: any) => aborted(cx) ?? toResult(await lease.call("r.read", [h, offset, length])),
        scanLines: async (so: unknown, cx: any) => aborted(cx) ?? toResult(await lease.call("r.scanLines", [h, so])),
        close: async () => { await lease.close(); },
      });
    },
    async openTextLineReader() { return err(new FileError("not_supported", "openTextLineReader is disabled in piayn")); },
    async openDirReader() { return err(new FileError("not_supported", "openDirReader is disabled in piayn")); },
    async watch() { return err(new FileError("not_supported", "watch is disabled in piayn")); },
    async createTempDir(prefix: unknown, ctx: any) {
      const x = aborted(ctx);
      if (x) return x;
      if (!safeNamePart(prefix)) return err(new FileError("permission_denied", "invalid temp prefix"));
      try { return ok(await mkdtemp(join(o.spillDir, (prefix as string | undefined) ?? "tmp-"))); } catch (e) { return err(new FileError("unknown", spillFailed(e))); }
    },
    async createTempFile(to: any, ctx: any) {
      if (!safeNamePart(to?.prefix) || !safeNamePart(to?.suffix)) return err(new FileError("permission_denied", "invalid temp file name"));
      const dir = await env.createTempDir("tmp-", ctx);
      if (!dir.ok) return dir;
      const file = join(dir.value, `${to?.prefix ?? ""}${randomUUID()}${to?.suffix ?? ""}`);
      try { await writeFile(file, "", { mode: 0o600 }); return ok(file); } catch (e) { return err(new FileError("unknown", spillFailed(e))); }
    },
    async exec(command: string | readonly string[], options: any, ctx: any) {
      const signal: AbortSignal | undefined = ctx?.abortSignal;
      if (signal?.aborted) return err(new ExecutionError("aborted", "aborted"));
      const argvForm = typeof command !== "string";
      if (argvForm && command.length === 0) return err(new ExecutionError("spawn_error", "Empty argv: no program to run"));
      const timeout = options?.timeout;
      if (timeout !== undefined && (typeof timeout !== "number" || !Number.isFinite(timeout) || timeout < 0)) return err(new ExecutionError("unknown", "invalid timeout"));
      const timeoutMs = timeout === undefined ? NO_TIMEOUT_MS : Math.min(NO_TIMEOUT_MS, Math.max(1, Math.round(timeout * 1000)));
      let argv: string[];
      try { argv = argvForm ? [...command] : o.shellArgv(command as string); } catch (e: any) { return err(new ExecutionError("shell_unavailable", String(e?.message ?? e))); }
      const extra: Record<string, string> = {};
      for (const [k, v] of Object.entries((options?.env ?? {}) as Record<string, unknown>)) if (!KEPT.has(k) && typeof v === "string") extra[k] = v;
      const dir = typeof options?.cwd === "string" ? P.resolve(cwd, options.cwd) : undefined;
      const cwds = dir === undefined ? c : [...new Set([dir, ...c])];
      const window = options?.window ? { maxBytes: Math.max(1, Math.floor(options.window.maxBytes)), maxLines: Math.max(1, Math.floor(options.window.maxLines)), minIntervalMs: Math.max(0, Number(options.window.minIntervalMs) || 0) } : undefined;
      const spill = window ? undefined : options?.spill;
      const ac = new AbortController();
      const onAbort = () => ac.abort();
      signal?.addEventListener("abort", onAbort);
      running.add(ac);
      const decoders = { stdout: new TextDecoder(), stderr: new TextDecoder() };
      let callbackError: ExecutionError | undefined;
      const deliver = (stream: "stdout" | "stderr", text: string, skipped?: ShellOutputSkip) => {
        if (callbackError || (!text && !skipped)) return;
        try { options?.onOutput?.(text, ctx, skipped ? { stream, skipped } : { stream }); } catch (e: any) { callbackError = new ExecutionError("callback_error", String(e?.message ?? e)); ac.abort(); }
      };
      // spill (no window): the whole output into a new folder under the spill folder once it passes the thresholds
      let seen = 0, lines = 0, spillPath: string | undefined, spillChain: Promise<unknown> = Promise.resolve(), spillError: unknown;
      const prefix: Uint8Array[] = [];
      const toSpill = (bytes: Uint8Array) => {
        if (!spill) return;
        if (spillPath === undefined) {
          seen += bytes.length;
          for (const b of bytes) if (b === 10) lines++;
          if (seen <= spill.afterBytes && lines <= spill.afterLines) { prefix.push(bytes); return; }
          prefix.push(bytes);
          const parts = prefix.splice(0);
          spillPath = "";
          spillChain = (async () => {
            const d = await mkdtemp(join(o.spillDir, "pi-output-"));
            spillPath = join(d, "output.log");
            await writeFile(spillPath, Buffer.concat(parts), { mode: 0o600 });
          })().catch((e) => { spillError = e; });
          return;
        }
        spillChain = spillChain.then(() => (spillError ? undefined : appendFile(spillPath!, bytes))).catch((e) => { spillError = e; });
      };
      // argv form: a program that could not start (the helper's exit 127 / 126 with its one message) is spawn_error;
      // that message is held until it is clear it is the only output
      let held: { stream: "stdout" | "stderr"; bytes: Uint8Array }[] | undefined = argvForm ? [] : undefined;
      const release = () => { if (held) { const h = held; held = undefined; for (const x of h) deliver(x.stream, decoders[x.stream].decode(x.bytes, { stream: true })); } };
      const onOutput = (stream: "stdout" | "stderr", bytes: Uint8Array, skipped?: ShellOutputSkip) => {
        toSpill(bytes);
        if (held && stream === "stderr" && !skipped && held.reduce((n, x) => n + x.bytes.length, bytes.length) <= 512) { held.push({ stream, bytes }); return; }
        release();
        deliver(stream, decoders[stream].decode(bytes, { stream: true }), skipped);
      };
      try {
        let exit: SshRunExit;
        try {
          exit = await o.exec(argv, { cwds, env: extra, timeoutMs, maxBytes: EXEC_MAX_BYTES, signal: ac.signal, ...(window ? { window } : {}), onOutput });
        } catch (e: any) {
          if (callbackError) return err(callbackError);
          if (ac.signal.aborted || e?.message === "aborted") return err(new ExecutionError("aborted", "aborted"));
          const code = typeof e?.code === "string" ? e.code : "";
          const msg = String(e?.message ?? e);
          return err(new ExecutionError("unknown", code && !msg.startsWith(code) ? `${code}: ${msg}` : msg));
        }
        if (held && held.length && (exit.code === 127 || exit.code === 126)) {
          const text = new TextDecoder().decode(Buffer.concat(held.map((x) => x.bytes)));
          if (/^piayn: [^\n]*: [^\n]*\n?$/.test(text)) return err(new ExecutionError("spawn_error", text.replace(/^piayn: /, "").trim()));
        }
        release();
        for (const s of ["stdout", "stderr"] as const) deliver(s, decoders[s].decode());
        await spillChain;
        if (callbackError) return err(callbackError);
        const sp = spillPath && !spillError ? spillPath : undefined;
        if (exit.timedOut) { const x = new ExecutionError("timeout", `timed out after ${timeout}s`); if (sp) x.spillPath = sp; return err(x); }
        if (ac.signal.aborted) { const x = new ExecutionError("aborted", "aborted"); if (sp) x.spillPath = sp; return err(x); }
        if (spillError) return err(new ExecutionError("unknown", `Failed to preserve complete shell output: ${spillFailed(spillError)}`));
        const exitCode = exit.code ?? (exit.signal ? 128 + signalNumber(exit.signal) : 1);
        return ok({ exitCode, ...(sp ? { spillPath: sp } : {}) });
      } finally {
        signal?.removeEventListener("abort", onAbort);
        running.delete(ac);
      }
    },
    async cleanup() { for (const ac of [...running]) ac.abort(); },
  };
  for (const m of PATH_METHODS) env[m] = fileOp(m);
  // the built-in Archify package (Stage 3.9m, D175): its skill is offered here too and runs on this server; the model
  // reads its files at the mount from this machine's copy, as in a local project
  return withBuiltinReads(env, o.flavor === "win32" ? "/" : cwd);
}

const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGSEGV: 11, SIGPIPE: 13, SIGALRM: 14, SIGTERM: 15 };
const signalNumber = (s: string) => SIGNALS[s] ?? 0;
