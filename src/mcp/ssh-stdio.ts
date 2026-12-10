/**
 * The SSH-host stdio transport (Stage 7.6d, D394-D397, D400; the wave 7.6 design §4.1-§4.4): piayn's own SDK
 * Transport for a stdio MCP server of an SSH host (scope host, or a remote project's own), run there by the host's
 * helper (its mcp mode, src/ssh/remote-mcp.ts) over one long channel of the session piayn-mcp (three a host: then
 * mcp_ssh_busy). Registered as the "ssh-stdio" kind (src/mcp/manager.ts kindOf) at this module's top level;
 * src/mcp/transports.ts imports it with the others on the manager's first start.
 *
 * - open() (the factory awaits it, before the SDK's connect: the host's waits are not the server's startSec, and never
 *   its crash): the config gate (recheck); the host ready (src/ssh/remote.ts McpHost: a person's start may answer a
 *   login question, a tool call's never asks) and MCP's folders there (prep); the environment built on the host's login
 *   environment (src/mcp/remote-env.ts remoteMcpEnv) and the argv (remoteLaunch: the recorded realpath, npx / uvx with
 *   the exact version); the gate again; the spawn with the approval's pin (mcp/pkgs/<id>/install.json {remote: true}):
 *   the helper starts the pinned program itself or refuses pin_changed (HostContext.notePin: config state pin_changed
 *   until a new approval); a file whose identity moved with the same bytes gets its new identity recorded. A stop
 *   meanwhile: the manager closes the transport the factory returns (a close() on it cuts a spawn on its way).
 * - (Stage 7.7e, D407) A docker server: the image its install pinned on the host (remoteImageOf; none: mcp_not_installed),
 *   the container named for this home's id there, the server and the run (src/docker-names.ts containerName, the label
 *   piayn.mcp=<id>), and before the spawn the sweep of what runs that are gone left in the host's docker (the helper's
 *   op `containers` by the pinned docker): its daemon not reachable is mcp_docker_unavailable {reason} here, before any
 *   process runs (no crash); a sweep that failed otherwise is logged and the start goes on. The helper removes the
 *   container when the run ends (the spawn's `container`).
 * - start() (the SDK's connect): the readers.
 * - stdout: newline-delimited JSON-RPC as stdio.ts reads it (LineSplitter, the message cap, non-JSON lines dropped and
 *   counted, 50 lines in a row that are not JSON-RPC kill it); stderr: lines masked then cut, to the ring and the log
 *   (the helper already cut them by line and second: what it dropped is one line here).
 * - The end: the server's own exit (the `x` frame) is a crash as on this computer (HostContext.exited: backoff, broken);
 *   the channel's end without one (the master dropped, the helper died) is not (D397): onerror mcp_ssh_closed, onclose,
 *   the row's `closed` and the next use starts it again (what that run left: the helper's watchdog, else the next
 *   connection's reap). A connect that failed because the channel closed says so (failure(): no crash recorded).
 * - close(): stdin's end and a grace, `k` (SIGTERM to the server's group on the host, killed termMs later) and a grace,
 *   a second `k`, then the channel cut (the helper's watchdog kills everything at once); onclose once.
 * Nothing here imports src/server.ts or src/agent.ts; the SSH side comes in TransportContext.ssh.stdio (types only here).
 */
import type { JSONRPCMessage, Transport } from "@modelcontextprotocol/client";
import { containsKnownSecret, maskClip } from "../mask.ts";
import type { McpEnd, McpProc } from "../ssh/helper-mcp.ts";
import type { McpHost } from "../ssh/remote.ts";
import { launchTokens, McpRefused, refuse, type SecretRow } from "./config.ts";
import { installFile, readInstall } from "./host.ts";
import { writeFileAtomic } from "../home.ts";
import { registerTransport, type HostContext } from "./manager.ts";
import { newNonce } from "./procs.ts";
import { remoteImageOf, remoteLaunch, remoteMcpEnv, runtimeOf, sshRefusal } from "./remote-env.ts";
import { remoteDockerEnv } from "./remote-docker.ts";
import { pinNow, runtimesOnHost } from "./remote-runtimes.ts";
import { containerName, scopeOk } from "../docker-names.ts";
import { LineSplitter, LineTooLong, SEND_MAX, stderrLine } from "./stdio.ts";
import { MCP_PROJECT_PLACEHOLDER, type McpServer } from "./types.ts";

const sdk = await import("@modelcontextprotocol/client");

/** Non-JSON stdout lines shown in the ring, and JSON lines in a row that are not JSON-RPC before the server is killed (stdio.ts's). */
const JUNK_SHOWN = 20, PROTOCOL_KILL = 50, JUNK_MASKED = 65_536, STDERR_LINE_RAW = 8192;
const enc = new TextEncoder();

export type SshStdioSpawn = {
  server: McpServer;
  secrets: SecretRow | undefined;
  /** the remote project's folder (a project server) */
  project: string | null;
  nonce: string;
};
const closedError = () => refuse("mcp_ssh_closed", "the SSH connection to the MCP server closed");
/** Whether a server's argv or plain env names its project folder (`${project}`). */
const usesProject = (s: McpServer) => launchTokens(s.stdio!.launch).some((t) => t.includes(MCP_PROJECT_PLACEHOLDER)) || s.stdio!.env.some((e) => !e.secret && e.value.includes(MCP_PROJECT_PLACEHOLDER));

/** The SDK Transport over one server on an SSH host (see the module comment). */
export class SshStdioTransport implements Transport {
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage, extra?: any) => void;
  private proc?: McpProc;
  private end?: McpEnd;
  private closing?: Promise<void>;
  private why: "mcp_message_too_large" | "mcp_protocol" | undefined;
  private junk = 0;
  private notRpc = 0;
  private stdinOpen = true;
  private started = false;
  /** aborted by close(): a spawn still on its way is cut, its answer awaited or not (its channel killed: the helper ends what it started) */
  private ac = new AbortController();
  constructor(private s: SshStdioSpawn, private h: HostContext, private mh: McpHost, private messageMax: number) {}

  get junkLines(): number { return this.junk; }
  get nonce(): string { return this.s.nonce; }

  /** (manager.ts startInst) The run ended with an exit within `ms` (a server that exited before initialize). */
  async exitedWithin(ms: number): Promise<boolean> {
    const p = this.proc;
    if (!p) return false;
    if (this.end) return "exit" in this.end;
    return Promise.race([p.ended.then((e) => "exit" in e), Bun.sleep(ms).then(() => false)]);
  }
  /** (manager.ts startInst, D397) A connect that failed because the SSH channel closed: mcp_ssh_closed, not a crash. */
  failure(): McpRefused | undefined {
    return this.end && !("exit" in this.end) ? closedError() : undefined;
  }

  /**
   * The host's part, before the SDK's connect (the factory awaits it, so the host's waits — a login question, the
   * channel budget, the helper's spawn answer — are not the server's startSec and never count as its crash): the host
   * ready, its folders, the environment and argv, the pin, the spawn. A close() meanwhile cuts the spawn and refuses.
   */
  async open(): Promise<void> {
    const { s, h, mh } = this;
    let server = s.server;
    const st = server.stdio!;
    // (Stage 10.5v, D522) an npm / PyPI / docker server: its runtimes as the host has them now, their pin taken now
    const runtimeKind = st.launch.kind !== "command";
    const stopped = () => { if (this.closing) throw refuse("mcp_spawn_failed", "the MCP server was stopped while it started"); };
    h.recheck();
    let info: Awaited<ReturnType<McpHost["info"]>>, prep: Awaited<ReturnType<McpHost["prep"]>>;
    try { info = await mh.info(); stopped(); prep = await mh.prep(server.id); } catch (e) { throw sshRefusal(e, runtimeOf(server)); }
    stopped();
    // (Stage 7.6h) a Windows host's environment by its rules (any spelling, PATH by ";", what its runtimes need), npm's
    // npx-cli.js run by node
    const win = info.platform?.os === "windows";
    if (runtimeKind) { server = (await runtimesOnHost(mh, server)).server; stopped(); }
    const env = remoteMcpEnv({ server, secrets: s.secrets, login: info.env, nonce: s.nonce, prep, project: s.project, win });
    // (Stage 7.7e, D407) a docker server: the image its install pinned, the container named for this home and this run
    let box: { ref: string; name: string; tag: string; scope: string } | undefined;
    if (st.launch.kind === "docker") {
      const image = remoteImageOf(server, readInstall(h.mp, server.id));
      if (!image) throw refuse("mcp_not_installed", "the docker image is not installed on the SSH host");
      const tag = mh.homeId();
      // (the review) the scope of the host account's pidfiles: its sweep takes only its own runs' containers
      const scope = (prep as { scope?: unknown }).scope;
      if (!scopeOk(scope)) throw refuse("mcp_spawn_failed", "the SSH host's helper gave no scope for the container");
      // (Stage 10.5x, SR5b F1) the digest its install or the last [Check for updates] pulled there (image@<digest>), a tag
      // image's too: never whatever the tag names on the host's daemon now
      box = { ref: image.ref, name: containerName(tag, server.id, s.nonce), tag, scope };
    }
    const argv = remoteLaunch(server, s.project, win, box);
    // a value registered as a secret since the save (another server's, a provider key) is never passed in argv
    const at = argv.slice(1).findIndex((a) => containsKnownSecret(a));
    if (at >= 0) throw refuse("mcp_secret_in_args", "an argument holds a secret value: move it to an env entry", { index: at });
    h.recheck(); // the gate once more, right before the spawn (the host's answers took a while)
    const rec = readInstall(h.mp, server.id);
    const files: any[] = rec?.remote === true && rec.seq === server.install.seq && rec.approval === server.approval?.hash && Array.isArray(rec.files) ? rec.files : [];
    if (!files.length) throw refuse("mcp_not_installed", "the program on the SSH host is not pinned: approve the server again");
    // (Stage 10.5v, D522) the runtime files found now, never the approval's: the helper starts what was found
    if (runtimeKind) { files.splice(0, files.length, ...(await pinNow(mh, server, win))); stopped(); }
    const pin = files.map((f) => ({ path: String(f.path), real: String(f.real), sha256: String(f.sha256), identity: String(f.identity) }));
    if (box) {
      // (Stage 7.7e) what runs that are gone left in the host's docker, by the pinned docker; its daemon's state
      try {
        const r = await mh.containers({ docker: pin[0]!, env: remoteDockerEnv({ server, login: info.env, prep, nonce: newNonce(), win }), keep: [] });
        if (r?.removed.length) h.stderr(`piayn: removed ${r.removed.length} leftover container(s) on the SSH host`);
      } catch (e) {
        stopped();
        const r = sshRefusal(e, "docker");
        if (r.code === "mcp_pin_changed" && !runtimeKind) h.notePin?.(true);
        // (the docker file or its daemon: the run would fail the same way; anything else — a slow sweep, a busy host — is
        // the spawn's to say, the leftovers the next sweep's)
        if (r.code === "mcp_pin_changed" || r.code === "mcp_docker_unavailable") throw r;
        h.stderr(`piayn: the sweep of the SSH host's containers failed (${r.code})`);
      }
      stopped();
      h.recheck();
    }
    let proc: McpProc;
    try {
      proc = await mh.spawn({
        argv, env, pin, nonce: s.nonce, termMs: Math.min(30_000, h.grace().termMs), id: server.id, // (Stage 7.7b: its pidfile names it for tidy)
        ...(box ? { container: box.name } : {}), // (Stage 7.7e: the helper removes it at the run's end)
        // ((the review) a project server's `${project}` in a run elsewhere: the folder checked there as a cwd project's)
        ...(s.project && st.cwd !== "project" && usesProject(server) ? { root: s.project } : {}),
        cwd: st.cwd === "project" && s.project ? { kind: "project", root: s.project } : { kind: "neutral", id: server.id },
      }, { signal: this.ac.signal, onSkipped: (x) => h.stderr(`piayn: the SSH host dropped ${x.bytes} bytes of stderr (${x.lines} lines cut or left out)`) });
    } catch (e) {
      stopped();
      const r = sshRefusal(e, runtimeOf(server));
      // (a runtime's file that changed between its pin now and the spawn: this start only, never the server's state)
      if (r.code === "mcp_pin_changed" && !runtimeKind) h.notePin?.(true);
      throw r;
    }
    this.proc = proc;
    if (this.closing) { proc.kill(); stopped(); } // (closed while the spawn answered: the channel cut ends it)
    h.notePin?.(false);
    if (proc.moved.length && !runtimeKind) {
      // the same bytes under a new identity (a copy, a touch): recorded, so the next start does not hash them again —
      // only into the record this start read (an approval meanwhile wrote a newer one: it stays)
      const now = readInstall(h.mp, server.id);
      if (now?.remote === true && now.seq === rec!.seq && now.approval === rec!.approval && Array.isArray(now.files)) {
        for (const m of proc.moved) for (const f of now.files) if (f?.path === m.path) f.identity = m.identity;
        try { writeFileAtomic(installFile(h.mp, server.id), `${JSON.stringify(now, null, 2)}\n`); } catch {}
      }
    }
    // (its end before the SDK's start, a server that exited at once: start() reads what it wrote and reports it)
  }

  async start(): Promise<void> {
    if (this.started) throw new Error("already started");
    this.started = true;
    const proc = this.proc;
    if (!proc) throw refuse("mcp_spawn_failed", "the MCP server was not started on the SSH host");
    void this.readOut();
    void this.readErr();
    void proc.ended.then((end) => this.ended(end));
  }

  private ended(end: McpEnd): void {
    this.end = end;
    if (this.closing) return; // a stop: its shutdown reports the close
    try {
      if ("exit" in end) this.h.exited({ code: end.exit.code, signal: end.exit.signal, ...(this.why ? { reason: this.why } : {}) });
      else {
        // (what that run left on the host: its helper's watchdog ends it, or the next connection's reap)
        if (end.error) this.h.stderr(`piayn: the SSH host's helper broke the protocol: ${maskClip(end.error, 200)}`);
        this.onerror?.(closedError());
      }
    } finally { void this.close(); }
  }

  /** Stops the server for a protocol fault: the reason goes with its exit (the helper kills at once at a second `k`). */
  private kill(reason: "mcp_message_too_large" | "mcp_protocol", text: string): void {
    if (!this.why) this.why = reason;
    this.h.stderr(`piayn: ${text}`);
    this.onerror?.(refuse(reason, text));
    this.proc?.terminate();
    this.proc?.terminate();
  }

  private async readOut(): Promise<void> {
    const split = new LineSplitter(this.messageMax);
    try {
      for await (const chunk of this.proc!.stdout as any as AsyncIterable<Uint8Array>) {
        let lines: string[];
        try { lines = split.push(chunk); } catch (e) {
          if (e instanceof LineTooLong) { this.kill("mcp_message_too_large", `a message over ${this.messageMax} bytes: the server was stopped`); return; }
          throw e;
        }
        for (const line of lines) this.line(line);
      }
    } catch {}
  }
  private line(line: string): void {
    if (!line.trim()) return;
    let value: unknown;
    try { value = JSON.parse(line); } catch {
      this.junk++;
      if (this.junk <= JUNK_SHOWN) this.h.stderr(`stdout(non-JSON): ${maskClip(line.slice(0, JUNK_MASKED), 200, line.length > JUNK_MASKED ? { cut: "end" } : {})}`);
      return;
    }
    let msg: JSONRPCMessage;
    try { msg = sdk.parseJSONRPCMessage(value) as JSONRPCMessage; } catch {
      this.notRpc++;
      this.onerror?.(refuse("mcp_protocol", "the server wrote JSON that is not JSON-RPC"));
      if (this.notRpc >= PROTOCOL_KILL) this.kill("mcp_protocol", `${PROTOCOL_KILL} lines in a row that are not JSON-RPC: the server was stopped`);
      return;
    }
    this.notRpc = 0;
    try { this.onmessage?.(msg); } catch (e: any) { this.onerror?.(e instanceof Error ? e : new Error(String(e))); }
  }
  private async readErr(): Promise<void> {
    const dec = new TextDecoder();
    let pending = "", skipping = false;
    try {
      for await (const chunk of this.proc!.stderr as any as AsyncIterable<Uint8Array>) {
        pending += dec.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = pending.indexOf("\n")) >= 0) {
          const raw = pending.slice(0, nl).replace(/\r$/, "");
          pending = pending.slice(nl + 1);
          if (skipping) { skipping = false; continue; }
          this.h.stderr(stderrLine(raw));
        }
        if (pending.length > STDERR_LINE_RAW) {
          if (!skipping) this.h.stderr(stderrLine(pending, true));
          skipping = true;
          pending = "";
        }
      }
      if (pending && !skipping) this.h.stderr(stderrLine(pending));
    } catch {}
  }

  async send(message: JSONRPCMessage): Promise<void> {
    const text = sdk.serializeMessage(message);
    const bytes = enc.encode(text);
    if (bytes.length > SEND_MAX) throw refuse("mcp_message_too_large", `a message over ${SEND_MAX} bytes was not sent`);
    const p = this.proc;
    const gone = (end: McpEnd | undefined) => (end && !("exit" in end) ? closedError() : refuse("mcp_exited", "the MCP server is not running"));
    if (!p || !this.stdinOpen || this.end) throw gone(this.end);
    try { await p.write(bytes); } catch {
      // the run's end names it: an exit (the server ended) or the channel's end without one
      throw gone(this.end ?? (await Promise.race([p.ended, Bun.sleep(200).then(() => undefined)])) ?? { closed: true });
    }
  }

  /** Stops the server (see the module comment); once: later calls share the first. */
  close(): Promise<void> {
    return (this.closing ??= this.shutdown());
  }
  private async shutdown(): Promise<void> {
    this.ac.abort(); // (a spawn still on its way: cut)
    const p = this.proc;
    const grace = this.h.grace();
    const over = async (ms: number) => { if (!p || this.end) return true; return Promise.race([p.ended.then(() => true), Bun.sleep(ms).then(() => !!this.end)]); };
    try {
      if (p && !this.end) {
        this.stdinOpen = false;
        p.end();
        if (!(await over(grace.stdinMs))) {
          p.terminate(); // SIGTERM to its group there; the helper kills it termMs later
          if (!(await over(grace.termMs + 1000))) {
            p.terminate(); // at once
            if (!(await over(2000))) { p.kill(); await over(2000); }
          }
        }
      }
    } finally {
      const f = this.onclose;
      this.onclose = undefined;
      try { f?.(); } catch {}
    }
  }
}

registerTransport("ssh-stdio", async (ctx) => {
  const h = ctx.host;
  if (!h) throw refuse("mcp_spawn_failed", "the ssh-stdio transport needs the manager's host context");
  const server = ctx.server;
  if (!server.stdio || !server.remote) throw refuse("bad_mcp", "not a stdio server of an SSH host", { field: "transport" });
  // (the host's side, bound to its host and to whether a person started it: src/features/mcp.ts Attached.hosts.side)
  const mh = ctx.ssh?.stdio?.();
  if (!mh) throw refuse("mcp_ssh_unavailable", "SSH is not available", { reason: "ssh_off" });
  const project = server.scope === "project" ? ctx.project?.path ?? null : null;
  if (server.scope === "project" && !project) throw refuse("mcp_spawn_failed", "the remote project of this server is gone");
  if (ctx.signal?.aborted) throw refuse("mcp_spawn_failed", "the start was cancelled");
  const t = new SshStdioTransport({ server, secrets: ctx.secrets, project, nonce: newNonce() }, h, mh, h.messageMax);
  await t.open();
  return t;
});
