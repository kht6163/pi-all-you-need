/**
 * The host stdio transport (Stage 3.7c, D137; docs/mcp-design.md §3.2, §3.3, §3.6): piayn's own SDK Transport for a stdio
 * MCP server run on the host with the user's rights (the user-accepted exception to "the sandbox runs everything"
 * until Stage 6.4, D133). Registered as the "stdio" kind at this module's top level; src/mcp/transports.ts imports
 * this module on the manager's first start (with the SDK: nothing here loads at boot).
 *
 * - start(): the run record (data/run/mcp/runs/<nonce>.json) before the spawn; the argv as it is, detached (its own
 *   session and group: pgid = pid), stdin/stdout/stderr piped; then at once the pidfile (src/reap.ts trackPid,
 *   data/run/pgids/mcp-<pid>, no ps). (Stage 10.5f, D518) No parent-death wrapper, the
 *   same on Linux and macOS: the server dying, the lifeline (src/lifeline.ts) ends the pidfile's group, what it saw below the
 *   leader (.seen) and the run's marker PIAYN_MCP_RUN; the lifeline dying too, the next start's reap does.
 * - stdout: newline-delimited JSON-RPC (LineSplitter: O(n), "\r" stripped, a line or an unfinished buffer over the cap
 *   is mcp_message_too_large and kills it); a non-JSON line is dropped and counted (the first 20, masked, go to the
 *   stderr ring as "stdout(non-JSON): ..."); JSON that is not JSON-RPC is reported (mcp_protocol) and 50 in a row kill it.
 * - stderr: always read; each line masked (maskAll) first, then cut to 2000 characters, to the manager's ring and the
 *   server's log (logs/mcp/<id>.log). Nothing keeps the raw text.
 * - send(): one serialized message of at most 4 MiB, written and flushed.
 * - close() (and the process ending on its own): stdin closed and a grace; SIGTERM to the group (from the spawn's
 *   handle: src/mcp/procs.ts killGroup) and a grace; SIGKILL to it; the nonce sweep (setsid'd descendants); a docker
 *   server's container removed (`docker rm -f`, Stage 3.7d); the pidfile released and the run record removed; onclose once.
 * - What runs (Stage 3.7d): the command kind its approved file; npm, pypi and docker what their install recorded
 *   (src/mcp/install.ts packageLaunch: no npx / uvx / unpinned image at start), their bin folder first on the PATH;
 *   (Stage 10.4c, D500) an npm / PyPI one without an exact version: the approved npx / uvx with the spec as written, its
 *   folder first on the PATH.
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import type { JSONRPCMessage, Transport } from "@modelcontextprotocol/client";
import { existsSync } from "node:fs";
import { containsKnownSecret, errLine, maskAll, maskClip } from "../mask.ts";
import { trackPid } from "../reap.ts";
import { refuse } from "./config.ts";
import { ensureMcpDirs, mcpEnv, neutralCwd, projectFolder, substitute, type McpPaths } from "./host.ts";
import { dockerRm, homeTagOf, packageLaunch } from "./install.ts";
import { registerTransport, type HostContext, type StdioExit } from "./manager.ts";
import { killGroup, newNonce, removeRun, sweepByNonce, writeRun } from "./procs.ts";
import { MCP_LIMITS, type McpServer } from "./types.ts";

const sdk = await import("@modelcontextprotocol/client");

/** One sent message's cap (§3.2 send). */
export const SEND_MAX = 4 * 1024 * 1024;
/** A stderr line kept before masking (the rest of a longer line is dropped) and after (§3.2: masked first, then cut). */
const STDERR_LINE_RAW = 8192, STDERR_LINE = 2000;
/** The most of a non-JSON stdout line masked for its 200-character note (a line may be megabytes). */
const JUNK_MASKED = 65_536;
/** Non-JSON stdout lines shown in the ring, and JSON lines in a row that are not JSON-RPC before the server is killed. */
const JUNK_SHOWN = 20, PROTOCOL_KILL = 50;

/** Thrown by LineSplitter.push when a line (or an unfinished buffer) passes the cap; the buffer is dropped. */
export class LineTooLong extends Error {}
/**
 * Newline-delimited lines from byte chunks, O(n): only a new chunk is scanned for "\n"; an unfinished line waits as a
 * list of chunks and is joined once, when its "\n" comes. "\r" before the "\n" is dropped. A line or an unfinished
 * buffer over `max` bytes throws LineTooLong (the buffer is dropped).
 */
export class LineSplitter {
  private parts: Uint8Array[] = [];
  private size = 0;
  private dec = new TextDecoder();
  constructor(private max: number) {}
  get pending(): number { return this.size; }
  push(chunk: Uint8Array): string[] {
    const out: string[] = [];
    let at = 0;
    for (let nl = chunk.indexOf(10, at); nl >= 0; nl = chunk.indexOf(10, at)) {
      const n = nl - at;
      if (this.size + n > this.max) { this.parts = []; this.size = 0; throw new LineTooLong(`a line over ${this.max} bytes`); }
      let line: Uint8Array = chunk.subarray(at, nl);
      if (this.parts.length) { this.parts.push(line); line = Buffer.concat(this.parts, this.size + n); this.parts = []; this.size = 0; }
      let text = this.dec.decode(line);
      if (text.endsWith("\r")) text = text.slice(0, -1);
      out.push(text);
      at = nl + 1;
    }
    if (at < chunk.length) {
      const rest = chunk.slice(at);
      if (this.size + rest.length > this.max) { this.parts = []; this.size = 0; throw new LineTooLong(`a line over ${this.max} bytes`); }
      this.parts.push(rest);
      this.size += rest.length;
    }
    return out;
  }
}
/**
 * A stderr line as the ring and the log keep it: masked whole first (exact secrets and patterns), then cut to
 * STDERR_LINE characters, " [...]" after (maskClip, Stage 5.6q: no raw cut before masking, so no [CUT-REDACTED]).
 * `cut`: the line goes on past `raw` (a part over STDERR_LINE_RAW without its end): its end may be a secret's start.
 * (Stage 6.2h, D345) A line is cut from the stream at line breaks: the part of a known value with line breaks on it is
 * hidden (maskClip lines).
 */
export function stderrLine(raw: string, cut = false): string {
  return maskClip(raw, STDERR_LINE + LINE_MORE.length, { more: LINE_MORE, ...(cut ? { cut: "end" as const, lines: "start" as const } : { lines: "both" as const }) });
}
const LINE_MORE = " [...]";

/** What reading a server's output tells its transport (this one's and src/mcp/ssh-stdio.ts'). */
export type ServerOutput = {
  message: (m: JSONRPCMessage) => void;
  error: (e: Error) => void;
  /** a line for the stderr ring and the log */
  note: (line: string) => void;
  kill: (reason: "mcp_message_too_large" | "mcp_protocol", text: string) => void;
};
/**
 * A server's stdout (see the module comment): newline-delimited JSON-RPC; false when it was killed for a line over
 * `max` (true: the stream ended).
 */
export async function readJsonRpc(stream: ReadableStream<Uint8Array>, max: number, t: ServerOutput): Promise<boolean> {
  const split = new LineSplitter(max);
  let junk = 0, notRpc = 0;
  const line = (line: string) => {
    if (!line.trim()) return;
    let value: unknown;
    try { value = JSON.parse(line); } catch {
      if (++junk <= JUNK_SHOWN) t.note(`stdout(non-JSON): ${maskClip(line.slice(0, JUNK_MASKED), 200, line.length > JUNK_MASKED ? { cut: "end" } : {})}`);
      return;
    }
    let msg: JSONRPCMessage;
    try { msg = sdk.parseJSONRPCMessage(value) as JSONRPCMessage; } catch {
      t.error(refuse("mcp_protocol", "the server wrote JSON that is not JSON-RPC"));
      if (++notRpc >= PROTOCOL_KILL) t.kill("mcp_protocol", `${PROTOCOL_KILL} lines in a row that are not JSON-RPC: the server was stopped`);
      return;
    }
    notRpc = 0;
    try { t.message(msg); } catch (e: any) { t.error(e instanceof Error ? e : new Error(String(e))); }
  };
  try {
    for await (const chunk of stream) {
      let lines: string[];
      try { lines = split.push(chunk); } catch (e) {
        if (e instanceof LineTooLong) { t.kill("mcp_message_too_large", `a message over ${max} bytes: the server was stopped`); return false; }
        throw e;
      }
      for (const l of lines) line(l);
    }
  } catch {}
  return true;
}
/** A server's stderr: each line (stderrLine) to `note`; a line over STDERR_LINE_RAW once, cut, the rest of it dropped. */
export async function readStderr(stream: ReadableStream<Uint8Array>, note: (line: string) => void): Promise<void> {
  const dec = new TextDecoder();
  let pending = "", skipping = false;
  try {
    for await (const chunk of stream) {
      pending += dec.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = pending.indexOf("\n")) >= 0) {
        const raw = pending.slice(0, nl).replace(/\r$/, "");
        pending = pending.slice(nl + 1);
        if (skipping) { skipping = false; continue; }
        note(stderrLine(raw));
      }
      if (pending.length > STDERR_LINE_RAW) {
        if (!skipping) note(stderrLine(pending, true));
        skipping = true;
        pending = "";
      }
    }
    if (pending && !skipping) note(stderrLine(pending));
  } catch {}
}

/** `container` (Stage 3.7d, the docker kind): the container's name and the recorded docker, removed at close. */
export type StdioSpawn = { id: string; argv: string[]; cwd: string; env: Record<string, string>; nonce: string; container?: { name: string; docker: string } };

/** The SDK Transport over one host process (see the module comment). */
export class HostStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage, extra?: any) => void;
  private proc?: ReturnType<typeof Bun.spawn>;
  private pid = 0;
  /** trackPid's release of the pidfile (at the close). */
  private untrack = () => {};
  private closing?: Promise<void>;
  private exitedFlag = false;
  private why: StdioExit["reason"];
  private stdinOpen = true;
  /** Signs that the process is ending though its exit has not landed yet: stdout reached its end, or a write failed (EPIPE). */
  private outEnded = false;
  private writeFailed = false;
  /**
   * (Stage 10.4x) The process was already ending on its own (one of the signs above) when the close began: its exit is
   * still the host's to hear. The SDK closes the transport itself when initialize fails (an EPIPE from a process that
   * exited before initialize but is not reaped yet, under load) — that close is not a stop, and without this the exit
   * landed unheard and the start failed as mcp_exited without its code.
   */
  private endingAtClose = false;
  constructor(private s: StdioSpawn, private h: HostContext, private messageMax = MCP_LIMITS.stdioMessageBytes) {}

  get processId(): number { return this.pid; }

  /**
   * (Stage 4.7v) Whether the process ended, waiting at most `ms` for its exit when it is already ending (stdout at its
   * end or a write that failed): a server that exits before initialize can fail the connect with EPIPE or a closed
   * connection before Bun reaps it (under load, often), and the manager names the failure from the exit (mcp_exited
   * with its code), not from that first symptom. A process with no such sign is not waited for (false at once). When it
   * is true, the exit handler (start()'s, registered first) has already told the host.
   */
  async exitedWithin(ms: number): Promise<boolean> {
    const p = this.proc;
    if (!p) return false;
    if (this.exitedFlag) return true;
    if (!this.outEnded && !this.writeFailed) return false;
    return Promise.race([p.exited.then(() => true), Bun.sleep(ms).then(() => this.exitedFlag)]);
  }

  async start(): Promise<void> {
    const mp = this.h.mp;
    // the config gate and the guards once more, right before the spawn (the config may have changed meanwhile)
    this.h.recheck();
    ensureMcpDirs(mp);
    const container = this.s.container?.name;
    writeRun(mp, this.s.nonce, { id: this.s.id, createdAt: Date.now(), ...(container ? { container } : {}) });
    try {
      this.proc = Bun.spawn(this.s.argv, { cwd: this.s.cwd, env: this.s.env, detached: true, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    } catch (e: any) {
      removeRun(mp, this.s.nonce);
      const missing = e?.code === "ENOENT";
      throw refuse(missing ? "mcp_runtime_missing" : "mcp_spawn_failed", missing ? "the program to run is not there" : `the MCP server could not start: ${errLine(e)}`, missing ? { runtime: "command" } : undefined);
    }
    this.pid = this.proc.pid;
    // (Stage 10.5f, D518) the pidfile first, before anything else can wait: the lifeline and the boot reap name the
    // process by its mtime (detached: its own session, so its group is its PID); no ps
    try { this.untrack = trackPid(mp.pgids, "mcp", this.pid); } catch {}
    const note = (line: string) => this.h.stderr(line);
    void readJsonRpc(this.proc.stdout as ReadableStream<Uint8Array>, this.messageMax, {
      message: (m) => this.onmessage?.(m), error: (e) => this.onerror?.(e), note, kill: (r, t) => this.kill(r, t),
    }).then((ended) => { if (ended) this.outEnded = true; });
    void readStderr(this.proc.stderr as ReadableStream<Uint8Array>, note);
    void this.proc.exited.then((code) => {
      this.exitedFlag = true;
      if (this.closing && !this.endingAtClose) return;
      const signal = this.proc?.signalCode ?? null;
      this.h.exited({ code: signal ? null : code, signal, reason: this.why });
      void this.close();
    });
  }

  private kill(reason: StdioExit["reason"], text: string): void {
    if (!this.why) this.why = reason;
    this.h.stderr(`piayn: ${text}`);
    this.onerror?.(refuse(reason!, text));
    if (!(this.pid && this.proc && killGroup(this.pid, "SIGKILL", this.proc))) { try { this.proc?.kill("SIGKILL"); } catch {} }
  }

  async send(message: JSONRPCMessage): Promise<void> {
    const text = sdk.serializeMessage(message);
    if (Buffer.byteLength(text) > SEND_MAX) throw refuse("mcp_message_too_large", `a message over ${SEND_MAX} bytes was not sent`);
    const stdin = this.proc?.stdin as any;
    if (!stdin || this.exitedFlag || !this.stdinOpen) throw refuse("mcp_exited", "the MCP server is not running");
    try {
      stdin.write(text);
      await stdin.flush();
    } catch {
      // the pipe's reader is gone (EPIPE): the process ended or is ending; its exit names the failure (exitedWithin)
      this.writeFailed = true;
      throw refuse("mcp_exited", "the MCP server is not running");
    }
  }

  /** Stops the server (see the module comment); once: later calls share the first. */
  close(): Promise<void> {
    if (!this.closing) this.endingAtClose = this.outEnded || this.writeFailed;
    return (this.closing ??= this.shutdown());
  }
  private async shutdown(): Promise<void> {
    const p = this.proc;
    const grace = this.h.grace();
    const waitExit = async (ms: number) => { if (!p || this.exitedFlag) return true; return Promise.race([p.exited.then(() => true), Bun.sleep(ms).then(() => this.exitedFlag)]); };
    try {
      if (p && !this.exitedFlag) {
        try { this.stdinOpen = false; (p.stdin as any)?.end?.(); } catch {}
        if (!(await waitExit(grace.stdinMs))) {
          killGroup(this.pid, "SIGTERM", p);
          if (!(await waitExit(grace.termMs))) {
            if (!killGroup(this.pid, "SIGKILL", p)) { try { p.kill("SIGKILL"); } catch {} }
            await waitExit(2000);
          }
        }
      }
      // the leader is gone: a group member left (same group) is killed only while the group id is still the leader's
      if (this.pid && p) killGroup(this.pid, "SIGKILL", p);
      await sweepByNonce([this.s.nonce]);
      // (Stage 3.7d) a docker server's container lives in the daemon: removed with the recorded docker (§3.2 step 5)
      // (Stage 6.5k, D354: whatever folders a project holds; with -i, the closed stdin normally ends it anyway)
      const c = this.s.container;
      if (c) await dockerRm({ docker: c.docker, name: c.name, mp: this.h.mp, from: this.h.env, projectPaths: this.h.projectPaths(), id: this.s.id });
    } finally {
      this.untrack();
      removeRun(this.h.mp, this.s.nonce);
      const f = this.onclose;
      this.onclose = undefined;
      try { f?.(); } catch {}
    }
  }
}

/**
 * The argv of a command server: its approved realpath (stdio.resolved.command, what the confirm dialog showed) with its
 * arguments, `${project}` replaced. npm, pypi and docker run what their install recorded (install.ts packageLaunch).
 */
export function stdioArgv(server: McpServer, project: string | null): string[] {
  const l = server.stdio!.launch;
  if (l.kind !== "command") throw refuse("mcp_not_installed", "this MCP server is not installed");
  const cmd = server.stdio!.resolved.command;
  if (!cmd) throw refuse("mcp_command_moved", "the command is not the approved file any more", { what: "command" });
  return [cmd, ...l.args.map((a) => substitute(a, project))];
}

registerTransport("stdio", async (ctx) => {
  const h = ctx.host;
  if (!h) throw refuse("mcp_spawn_failed", "the stdio transport needs the manager's host context");
  const server = ctx.server;
  const st = server.stdio;
  if (!st) throw refuse("bad_mcp", "not a stdio server", { field: "transport" });
  const project = server.scope === "project" ? projectFolder(ctx.project) : null;
  const mp: McpPaths = h.mp;
  const nonce = newNonce();
  // the command kind: its approved file; npm / pypi / docker: what their install recorded (Stage 3.7d)
  const pkg = st.launch.kind === "command" ? null : packageLaunch(server, mp, project, nonce, homeTagOf(ctx.paths.root));
  const argv = pkg ? pkg.argv : stdioArgv(server, project);
  // a value registered as a secret since the save (another server's, a provider key) is never passed in argv
  const at = argv.slice(1).findIndex((a) => containsKnownSecret(a));
  if (at >= 0) throw refuse("mcp_secret_in_args", "an argument holds a secret value: move it to an env entry", { index: at });
  if (!existsSync(argv[0]!)) throw refuse("mcp_runtime_missing", "the program to run is not there", { runtime: pkg ? ({ npm: "node", pypi: "uv", docker: "docker" } as Record<string, string>)[st.launch.kind] ?? "command" : "command" });
  ensureMcpDirs(mp);
  const cwd = st.cwd === "project" ? (project ?? projectFolder(ctx.project)) : neutralCwd(mp, server.id);
  const { env, dropped } = mcpEnv({ server, secrets: ctx.secrets, from: h.env, nonce, mp, projectPaths: h.projectPaths(), project, pkgBin: pkg?.pkgBin });
  if (dropped.length) h.once(`path:${dropped.join(":")}`, `mcp ${server.id}: PATH entries left out (relative, or held by a project): ${dropped.length}`);
  if (ctx.signal?.aborted) throw refuse("mcp_spawn_failed", "the start was cancelled");
  return new HostStdioTransport({ id: server.id, argv, cwd, env, nonce, ...(pkg?.container ? { container: pkg.container } : {}) }, h, h.messageMax);
});

