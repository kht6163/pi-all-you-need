/**
 * The SSH transport (Stage 3.9c, D161, D162; the wiki's SSH remote projects design §5): one master per registered host,
 * the host states, and the channels the remote helper client (3.9d) and the remote backends (3.9e) open. Made once by
 * src/features/ssh.ts; what 3.9e builds on is the SshTransport object below.
 *
 * A request on a host (channels.open, the [test] button) goes through ensureReady:
 * - the switch on (else ssh_off), the host there (no_such_host);
 * - latched: the reason's refusal; failed before its retryAt: the reason's refusal; connecting: waits for that start;
 *   ready: goes on;
 * - else a start: the client (client_missing / client_too_old), the socket path (socket_path_long), the resolve (-G of
 *   the host and its hops: what ssh cannot use in the owner's config is that host's config_error) and its hash against
 *   the approved one (config_changed), the resolved name against this machine (remote_is_server; the tests' self switch
 *   lets the fake and the private sshd through), the master (src/ssh/master.ts) with the rebuilt ProxyJump chain, its
 *   readiness (failed / latched by what its stderr says), then the probe (a hook: 3.9d / 3.9e give the helper's; by
 *   default a short channel's echo), then ready.
 * No static check of the owner's config runs before ssh any more (Stage 6.6c, D358; no project is compared since Stage
 * 6.6a, D355): a config ssh can use connects, whatever programs and shell it runs (src/ssh/config-read.ts says why).
 * Every master logs in through the auth relay (3.9c2, src/ssh/askpass.ts): keys first as the config says, then a
 * question to the UI (state auth); a request with a person (`interactive`) waits for the answer, one without fails at
 * once with ssh_auth_needed while the question stays up; a cancel or the time running out ends it auth_needed. The
 * host-key scan and trust (3.9c2, src/ssh/hostkeys.ts) write piayn's known_hosts, which every master reads. (Stage
 * 10.6ab) A start a trust raced (it may have read the files before) does not latch its host_key_unknown / changed: the
 * host goes idle and the requests waiting for it start once more, which latches a key that is really not trusted.
 * A warm-up (warm, Stage 6.8l, D366: a person is about to use the host) starts an idle host that has not asked for a
 * login before, in the background, quiet: a question goes to nobody (its master is stopped there, Stage 6.9f: ssh sends
 * the host nothing for it), and what stops it (that login, a failure) leaves the host idle, not failed, for the next
 * request to ask or try as it would, and no warm-up for WARM_QUIET_MS; it takes the budget as any start, and does
 * nothing for a host that is starting, ready, failed (its backoff), latched or off, nor once half the minute's budget is
 * spent. (Stage 6.9f, D370) Such an end goes to idle at once (one state change: no failed or latched in between); one
 * stopped at the login (a question, or refused) marks the host as one whose login needs a person (asks), as a master
 * that came up with a question does: never warmed until a master comes up with a key, a new config summary is approved
 * or a key installed. (Stage 6.9g) A request that comes while a warm-up runs takes it over, as if it had started it: a
 * login question goes to the UI on that connection; one that comes after the warm-up's quiet login was stopped waits
 * for its end and starts its own (6.9f), as on an idle host.
 * A ready master without channels for idleMin minutes is stopped (idle). A master that ends on its own is failed
 * (unreachable; retried after the backoff at the next request).
 * (Stage 7.6e, D398) A forward (forward()): `-O forward -L <socket>:<ip>:<port>` on a ready host's master, the socket in
 * data/run/ssh/fwd/<hostId>/ (700; ssh makes it 600: the master pins StreamLocalBindMask) under a fresh random name. It
 * takes no channel slot (a direct-tcpip channel per connection is not a session: sshd's MaxSessions and the budget do not
 * count it), but an open one keeps the master from its idle stop. close() cancels it and removes the socket; a master
 * that stops or ends closes its forwards (sockets removed); a master's start clears its host's folder, the transport's
 * creation the whole fwd/ folder (a previous run's). The switch off stops every master (state off); the
 * teardown too (close; and the short calls in flight with their process groups, Stage 6.6e).
 * (Stage 10.6r, D527) Every master gets a number (masterNo, the probe's `master`): what lives as long as one connection
 * (a macOS host's unlocked login keychain, src/ssh/keychain.ts) is kept by it; liveOpen opens a channel on that master
 * alone; setInteractive's callback runs each time a request with a person finds the host ready.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { isIP } from "node:net";
import { userInfo } from "node:os";
import { join } from "node:path";
import { allowedSshArgs, forwardArgs, forwardSockOk, hopProxyCommand, masterArgs, scanArgs, sftpArgs, type Hop, type Target } from "./argv.ts";
import { AskpassRelay, type AuthAttempt } from "./askpass.ts";
import { fingerprint, knownState, PiaynKnownHosts, scannedKeys, type ScannedKey } from "./hostkeys.ts";
import { checkClient, madeEnv, stillPinned, type ClientState } from "./binary.ts";
import { classify, stderrLine } from "./classify.ts";
import { ChannelBudget, openChannel } from "./channels.ts";
import { readSshConfig } from "./config-read.ts";
import { reasonError, SshError } from "./errors.ts";
import { refuse } from "../refusal.ts";
import { stubEnv } from "../stub-env.ts";
import type { SshHosts } from "./hosts.ts";
import { killMaster, reapMasters, socketPath, socketPathOk, spawnMaster, stopMaster, waitReady, type MasterProc } from "./master.ts";
import type { Os } from "../platform/index.ts";
import { isThisMachine, ResolveFailed, resolveTarget, type Resolved } from "./resolve.ts";
import { runShort, type SshRunContext } from "./run.ts";
import { readCapped } from "../stream-read.ts";
import { HostStates, isFailedReason, sshBackoffFirstMs } from "./state.ts";
import {
  SSH_ENV, SSH_LIMITS, SSH_PATHS, SSH_REASONS, type SshChannel, type SshChannelRequest, type SshChannels, type SshEvent, type SshHost,
  type SshAuthEvent, type SshHostStatus, type SshReason,
} from "./types.ts";
import { errLine, maskDeep } from "../mask.ts";
import { RollingWindow } from "../rate.ts";

/**
 * `event: ssh` as the streams send it (src/features/ssh.ts): JSON, a host's reason params masked as GET /api/ssh's answer is
 * (maskDeep; Stage 6.6x, D361: the event carries them). A host without params: the bytes as before.
 */
export const sshEventText = (ev: SshEvent): string => JSON.stringify({ ...ev, hosts: ev.hosts.map((h) => (h.params ? { ...h, params: maskDeep(h.params) } : h)) });

/** A channel request with what 3.9e knows about the turn: `interactive` — a person waits for it (the auth relay, 3.9c2). */
export type SshOpenRequest = SshChannelRequest & { interactive?: boolean };
/**
 * The probe after a master is up (3.9d / 3.9e plug in the helper's: platform, runtime, install, env, reap). It opens
 * channels with `open` (the host is not ready yet, so these skip ensureReady). Its answer: nothing (ready) or the reason
 * the host gets (helper_failed, runtime_missing, os_unsupported …); a throw is helper_failed. `master`: the master's
 * number (Stage 10.6r: what masterNo answers once it is ready; a new one for every master).
 */
export type SshProbe = (p: { hostId: string; host: SshHost; master: number; open: (req: SshChannelRequest) => Promise<SshChannel> }) => Promise<void | { reason: SshReason; params?: Record<string, unknown> }>;
/** Frees a slot on a host by closing an idle fs helper (3.9e, HelperBudget.reclaim's shape): true when one went. */
export type SshReclaim = (hostId: string) => Promise<boolean>;
/**
 * Appends the server user's public key line to the host's authorized_keys (3.9d's helper op `authorize`, wired by
 * 3.9e): resolves when it is there; throws an SshError (key_install_failed, admin_authorized_keys) otherwise.
 */
export type SshKeyInstaller = (p: { hostId: string; host: SshHost; line: string; open: (req: SshChannelRequest) => Promise<SshChannel> }) => Promise<void>;
/** The server user's public key the install offers: the first IdentityFile with a .pub next to it. */
export type SshPublicKey = { type: string; sha256: string; file: string; line: string };
/** (Stage 7.6e, D398) An open local forward (SshTransport.forward). */
export type SshForward = {
  /** the unix socket here a connection to the target goes through */
  readonly sock: string;
  /** set once it is gone (close(), or its master stopped or ended) */
  readonly closed: boolean;
  /** -O cancel (while its master runs) and the socket removed; again: nothing */
  close(): Promise<void>;
};
/** (Stage 7.6e) forward() refuses a target that is not an IP literal and a port (nothing runs). */
export class ForwardRefused extends Error {}

export type SshTransportOptions = {
  /** $PIAYN_HOME */
  home: string;
  hosts: SshHosts;
  /** the switch */
  enabled: () => boolean;
  log: (line: string) => void;
  /** the server's environment (the variables of SSH_ENV, SSH_AUTH_SOCK, PATH, the config's ${VAR}); process.env by default */
  env?: Record<string, string | undefined>;
  now?: () => number;
  /** tests: the master's readiness time (SSH_LIMITS.readyMs) and a host's idle time (its idleMin minutes) */
  readyMs?: number;
  idleMs?: (h: SshHost) => number;
  /** tests: the wait for a channel slot (SSH_LIMITS.channelWaitMs) */
  channelWaitMs?: number;
  /** tests: a login attempt's time (SSH_LIMITS.authMs) */
  authMs?: number;
  /** tests: the runs of the owner's config a minute (SSH_LIMITS.resolvePerMin) */
  runsPerMin?: number;
  /** tests: the OS whose sun_path bounds the socket paths (src/platform/sun-path.ts; this one's by default) */
  os?: Os;
  /** data/run/pgids (a master and a call that reads the config name themselves there; <home>/data/run/pgids by default) */
  pgids?: string;
};

export type SshTransport = {
  /** The channel interface of src/ssh/types.ts (3.9d's helper client); `interactive` on the request is optional. */
  readonly channels: SshChannels;
  /**
   * The host ready for a request, as channels.open waits for it (3.9e: the remote layer needs the probe's platform
   * before it can name a helper command); throws the same refusals (ssh_off, no_such_host, ssh_<reason>).
   */
  ready(hostId: string, o?: { interactive?: boolean }): Promise<void>;
  /**
   * (Stage 10.3x) Whether a request now finds the host connected (ready, its master up): what no person asked for (a
   * run end's recount, src/features/changes.ts) goes on only then, and never starts the master (ready() would: a start
   * that fails leaves the host failed, its backoff refusing every request on it).
   */
  live(hostId: string): boolean;
  /**
   * (Stage 10.6r, D527) The live master's number (the probe's `master`; a new one for every master): undefined when the
   * host is not connected (live). What belongs to one connection (a macOS host's unlocked keychain) is kept by it.
   */
  masterNo(hostId: string): number | undefined;
  /**
   * (Stage 10.6r) A channel on master `master` alone, while it is live: no start, no login question (ssh_stale when
   * that master is not the live one).
   */
  liveOpen(hostId: string, master: number, req: SshChannelRequest): Promise<SshChannel>;
  /** (Stage 10.6r) Called (with the host's id) every time a request with a person (`interactive`) finds the host ready. */
  setInteractive(fn: ((hostId: string) => void) | undefined): void;
  /** A host's state (undefined: no such host). */
  state(hostId: string): SshHostStatus | undefined;
  /** Every listed host's state: the SSE `event: ssh` payload (rev: the host list's, SshHosts.rev; Stage 6.6x: a failed or latched host's params, raw: sshEventText masks them). */
  event(): SshEvent;
  /** A failed or latched host's reason params ({version, min}, {os} …); how its live master logged in. */
  detail(hostId: string): { params?: Record<string, unknown>; login?: "password" | "key" };
  /** `event: ssh-auth` (the login questions; their answers never come back). */
  onAuth(cb: (e: SshAuthEvent) => void): () => void;
  /** The open login questions (GET /api/ssh: a tab opened after their events). */
  questions(): Extract<SshAuthEvent, { echo: boolean }>[];
  /** Answers / cancels a question (false: not open). */
  answer(id: string, answer: string): boolean;
  cancel(id: string): boolean;
  /** The host-key scan (§5.9): the hops first, then the host; the keys are kept SSH_LIMITS.scanKeepMs for trust. */
  scan(hostId: string): Promise<ScannedKey[]>;
  /** Trusts keys of the last scan (by fingerprint): ssh_stale for a scan too old or a key it did not see. */
  trust(hostId: string, sha256: readonly string[], replace: boolean): Promise<void>;
  /** The server user's public key (none: undefined); `hostId`: from that host's -G, else the config's IdentityFiles. */
  publicKey(hostId?: string): Promise<SshPublicKey | undefined>;
  /** Installs the public key whose fingerprint is `expect` on a ready host (no installer: key_install_failed). */
  installKey(hostId: string, expect: string): Promise<SshPublicKey>;
  setKeyInstaller(k: SshKeyInstaller | undefined): void;
  /**
   * 3.9d's helper install (helper-client.ts HelperHost.sftp.run): the host sftp over the host's live master (sftpArgs:
   * no config, the dummy destination, the batch on stdin), the made env, the run folder as cwd (also the batch's local
   * files' folder: runDir). The exit code; null when it could not run (no sftp, not pinned, no master, refused, timed out).
   */
  sftp(hostId: string, batch: string, o?: { timeoutMs?: number }): Promise<number | null>;
  /** data/run/ssh (700): sftp's cwd, where a batch's local files go */
  readonly runDir: string;
  /** Called on every state change; returns the unsubscribe. */
  onState(cb: (s: SshHostStatus) => void): () => void;
  host(id: string): SshHost | undefined;
  readonly hosts: SshHosts;
  /**
   * (Stage 6.6u, D359) One run of the owner's config a route makes (-G, a scan): one of SSH_LIMITS.resolvePerMin a minute,
   * the budget every master start takes too; throws SshError resolve_rate {retryInSec} past it.
   */
  take(): void;
  /**
   * [test] / a new host: clears the latch and the backoff, then starts (waits for the answer). Past the budget (a start
   * would be needed and none is left): resolve_rate, the latch and the backoff kept (Stage 6.6u).
   */
  connect(hostId: string, o?: { interactive?: boolean }): Promise<SshHostStatus>;
  /**
   * (Stage 6.8l, D366) Starts an idle host in the background, quiet (see the module comment): true when a start began,
   * false when nothing was done (no such host, the switch off, not idle, a login asked before, half the budget spent).
   */
  warm(hostId: string): boolean;
  /** Stops a host's master (idle; a latch stays). */
  disconnect(hostId: string): Promise<void>;
  /** A removed host: its master stopped, its state gone. */
  forget(hostId: string): Promise<void>;
  /** A host's settings changed (an edit): its budget follows, a latch clears. */
  edited(hostId: string): void;
  /** The route's resolve (the client first; no connection). */
  resolve(t: Target): Promise<Resolved>;
  /**
   * (Stage 7.6e, D398) A local forward on the host's master to `ip`:`port` as the host sees it (an IP literal the caller
   * checked; else ForwardRefused before anything runs): the host made ready first (`interactive` as a channel's
   * request), then `-O forward`. Takes no channel slot; keeps the master from its idle stop while open. Throws the
   * host's refusal, or an Error when ssh could not make it (its master gone meanwhile, a bind that failed).
   */
  forward(hostId: string, ip: string, port: number, o?: { interactive?: boolean }): Promise<SshForward>;
  /**
   * (Stage 7.6i, D405) A fresh socket path in the host's forward folder (700; cleared with its next master's start): where
   * the helper's relay listens (src/ssh/relay-client.ts). Throws ssh_socket_path_long when ssh's checks refuse it.
   */
  socketFor(hostId: string): string;
  /** The switch changed. */
  setEnabled(on: boolean): Promise<void>;
  setProbe(p: SshProbe | undefined): void;
  setReclaim(r: SshReclaim | undefined): void;
  /** The client found at start (awaits its check). */
  client(): Promise<ClientState>;
  /** The run context (pinned ssh, cwd, env) once the client is usable; 3.9c2 / 3.9d's sftp. */
  context(): Promise<SshRunContext | undefined>;
  controlPath(hostId: string): string;
  close(): Promise<void>;
};

type Conn = {
  id: string;
  master?: MasterProc;
  starting?: Promise<void>;
  /** bumped by a stop: a start that sees another generation gives up */
  gen: number;
  budget: ChannelBudget;
  idle?: ReturnType<typeof setTimeout>;
  /** the start's login attempt (the auth relay) */
  attempt?: AuthAttempt;
  /** settles when the running start's first login question comes (a request without a person stops waiting) */
  asked?: { p: Promise<void>; go: () => void };
  /** how the live master logged in */
  login?: "password" | "key";
  /** (Stage 10.6r) the master's number (masterNo): set when it is spawned */
  no?: number;
  /**
   * (Stage 6.9f, D370) the host's login needs a person, under this approved config (its hash): the last master that came
   * up asked a question (6.8l: login "password"), or a warm-up stopped at the login (a question: auth_needed; refused:
   * auth_failed); kept after the master stops, cleared by a master that comes up with a key or a key installed; no
   * warm-up while the host's approved config is this one
   */
  asks?: string;
  /**
   * (Stage 6.9f) the running start is a warm-up's: an end that is not ready leaves the host idle (fail); (Stage 6.9g) a
   * request that comes before its login was stopped clears it (the start and its attempt become the request's)
   */
  quiet?: boolean;
  /** (Stage 6.8l) when a warm-up did not end ready (a login asked, a failure): no warm-up for WARM_QUIET_MS */
  warmFailed?: number;
  /** (Stage 7.6e) the open forwards on the live master (each closes when it stops or ends) */
  forwards: Set<Fwd>;
  /**
   * (Stage 10.6ab) a host key was trusted while the running start ran: it may have read the key files before, so its
   * host_key_unknown / host_key_changed is stale (fail: idle, not latched; the requests waiting for it start again,
   * where ssh checks the key as always); cleared by the next start
   */
  keyTrusted?: boolean;
};
type Fwd = { sock: string; ip: string; port: number; master: MasterProc; closed: boolean };
/** (Stage 6.8l, D366) How long a host whose warm-up did not end ready (a login asked, a failure) is not warmed again. */
export const WARM_QUIET_MS = 10 * 60_000;
/** (Stage 7.6e) The open forwards a host's master may hold at once (more: ssh_busy). */
export const FORWARDS_PER_HOST = 16;

export function createSshTransport(o: SshTransportOptions): SshTransport {
  const env = o.env ?? process.env;
  const now = o.now ?? Date.now;
  const run = join(o.home, SSH_PATHS.run);
  const knownHosts = join(o.home, SSH_PATHS.knownHosts);
  const config = env[SSH_ENV.config] && env[SSH_ENV.config]!.startsWith("/") ? env[SSH_ENV.config] : undefined;
  const allowSelf = stubEnv(SSH_ENV.self, env) === "allow"; // (tests' knob: the fake ssh and the private sshd are this machine)
  // (Stage 10.5g, D519) no parent-death wrapper: a master and a call that reads the config are named in data/run/pgids (run.ts track)
  const pgids = o.pgids ?? join(o.home, "data", "run", "pgids");
  const u = userInfo();
  const states = new HostStates(now, sshBackoffFirstMs(env)); // 2 s; a stub server's PIAYN_SSH_BACKOFF_MS (Stage 7.9d, D412)
  // (Stage 6.6u, D359) the runs of the owner's config requests cause, a minute, together: the routes' -G and scans
  // (take(): resolve, add, approve, scan, install-key) and every master start (ensureReady: -G of the host and its hops,
  // the master's ProxyCommand, a login on the remote), whatever asked for it (review S11's budget, until 6.6u the
  // routes' alone: a [test], or a disconnect or an edit and then a tool call, started a master as often as asked)
  const runs = new RollingWindow(o.runsPerMin ?? SSH_LIMITS.resolvePerMin, 60_000);
  const rateError = () => refuse(SshError, "resolve_rate", "too many runs of the ssh config a minute", { params: { retryInSec: runs.retryAfterSec(now()) } });
  const take = () => { const t = now(); if (runs.full(t)) throw rateError(); runs.add(t); };
  const conns = new Map<string, Conn>();
  let closed = false;
  let probe: SshProbe | undefined;
  let reclaim: SshReclaim | undefined;
  let installer: SshKeyInstaller | undefined;
  let onInteractive: ((hostId: string) => void) | undefined;
  let masterSeq = 0;
  const authListeners = new Set<(e: SshAuthEvent) => void>();
  const known = new PiaynKnownHosts(knownHosts);
  const scans = new Map<string, { at: number; keys: ScannedKey[] }>();

  // the run folder (700): every ssh's cwd, the sockets, the pidfiles; made before the client check runs ssh -V there
  mkdirSync(run, { recursive: true, mode: 0o700 });
  chmodSync(run, 0o700);
  // (Stage 7.6e) a previous run's forward sockets (their masters were reaped below)
  const fwdRoot = join(run, "fwd");
  try { rmSync(fwdRoot, { recursive: true, force: true }); } catch {}
  const reaped = reapMasters(run);
  // the auth relay (3.9c2, §5.8): the askpass program and its socket in the run folder
  const relay = new AskpassRelay({
    run, log: (l) => o.log(l), now, authMs: o.authMs, ...(o.os ? { os: o.os } : {}),
    notify: (e) => { for (const fn of authListeners) { try { fn(e); } catch {} } },
    onAsk: (id) => { const c = conns.get(id); if (stateOf(id).state === "connecting") states.set(id, "auth"); c?.asked?.go(); },
    onAnswered: (id) => { if (stateOf(id).state === "auth") states.set(id, "connecting"); },
    onGiveUp: (id) => { const c = conns.get(id); if (c?.master) killMaster(c.master); },
  });
  try { relay.start(); } catch (e: any) { o.log(`ssh: the login relay could not start (${errLine(e, 200)}): a host that asks for a password fails auth_failed`); }
  if (reaped.removed) o.log(`ssh: startup removed ${reaped.removed} file(s) a previous run left (its masters: the start reap of data/run/pgids)`);
  const clientP = checkClient({ from: env, cwd: run }).catch((): ClientState => ({ ok: false, reason: "client_missing" }));
  // (Stage 6.6e, D359) the short calls in flight (run.ts runShort): close() ends each with its process group
  const shortCalls = new Set<() => void>();
  /** (Stage 12.3o) the masters a stop is ending now, and that stop */
  const stopping = new Map<MasterProc, Promise<void>>();
  const runCtx = (ssh: SshRunContext["ssh"]): SshRunContext => ({ ssh, cwd: run, from: env, pgids, calls: shortCalls });
  const ctxOf = async (): Promise<SshRunContext | undefined> => { const c = await clientP; return c.ok ? runCtx(c.ssh) : undefined; };
  void clientP.then((c) => {
    if (!c.ok) o.log(`ssh: ${c.reason === "client_missing" ? "no ssh client found" : `the ssh client is too old (${c.params.version}, at least ${c.params.min})`}: every SSH host is ${c.reason}`);
  });

  const nameOf = (id: string) => o.hosts.get(id)?.name ?? id;
  const say = (id: string, text: string) => o.log(`[ssh ${nameOf(id)}] ${text}`);
  const limitOf = (h: SshHost) => h.channels ?? SSH_LIMITS.channels.default;
  const conn = (id: string): Conn => {
    let c = conns.get(id);
    if (!c) {
      const h = o.hosts.get(id);
      c = { id, gen: 0, budget: new ChannelBudget(h ? limitOf(h) : SSH_LIMITS.channels.default, (n) => counted(id, n)), forwards: new Set() };
      conns.set(id, c);
    }
    return c;
  };
  const stateOf = (id: string) => states.get(id) ?? states.ensure(id, o.enabled() ? "idle" : "off");

  // ---- idle -------------------------------------------------------------------------------------------------------
  const idleMs = (id: string) => { const h = o.hosts.get(id); return h ? (o.idleMs?.(h) ?? (h.idleMin ?? SSH_LIMITS.idleMin.default) * 60_000) : 60_000; };
  const counted = (id: string, n: number) => {
    const c = conns.get(id);
    if (!c) return;
    if (c.idle) { clearTimeout(c.idle); c.idle = undefined; }
    if (n === 0 && !c.forwards.size && c.master && stateOf(id).state === "ready") armIdle(c);
  };
  const armIdle = (c: Conn) => {
    if (c.idle) clearTimeout(c.idle);
    c.idle = setTimeout(() => {
      c.idle = undefined;
      if (c.budget.count || c.forwards.size || !c.master || stateOf(c.id).state !== "ready") return;
      say(c.id, "idle: disconnected");
      void stop(c, "idle");
    }, idleMs(c.id));
  };

  // ---- stop -------------------------------------------------------------------------------------------------------
  /** (Stage 7.6e) The forwards of master `m` (all: undefined) closed: marked, their sockets removed (no -O cancel: it goes). */
  const dropForwards = (c: Conn, m?: MasterProc) => {
    for (const f of [...c.forwards]) {
      if (m && f.master !== m) continue;
      f.closed = true;
      c.forwards.delete(f);
      rmSync(f.sock, { force: true });
    }
  };
  /** Stops a host's master (if any); `then`: the state after (idle, off, or none to keep the current one). */
  const stop = async (c: Conn, then: "idle" | "off" | "keep", e?: Error) => {
    c.gen++;
    if (c.idle) { clearTimeout(c.idle); c.idle = undefined; }
    if (e) c.budget.failAll(e);
    const m = c.master;
    c.master = undefined;
    dropForwards(c);
    if (m) {
      // (Stage 12.3o) a stop under way is known to close(): the server's stop (the switch off, a disconnect or an idle
      // stop still at its -O exit) waits for it, its master killed at once — it no longer outlives the server
      const ending = (async () => {
        const ctx = await ctxOf();
        if (ctx) await stopMaster(ctx, m, { hostId: c.id, sock: socketPath(run, c.id), graceMs: closed ? 500 : 2_000 }).catch(() => killMaster(m));
        else killMaster(m);
      })();
      stopping.set(m, ending);
      await ending.finally(() => stopping.delete(m));
    }
    if (then !== "keep" && states.get(c.id)) {
      const s = stateOf(c.id);
      // (Stage 10.9q) the switch's off writes "off" only while the switch is still off: an on that came while this stop
      // waited for the master (it set idle at once) is not undone
      if (then === "off") { if (!o.enabled()) states.set(c.id, "off"); }
      else if (s.state === "ready" || s.state === "connecting" || s.state === "auth") states.set(c.id, "idle");
    }
  };

  // ---- a start ----------------------------------------------------------------------------------------------------
  const fail = (id: string, reason: SshReason, params?: Record<string, unknown>, line?: string) => {
    const c = conns.get(id);
    if (c?.keyTrusted && (reason === "host_key_unknown" || reason === "host_key_changed")) {
      // (Stage 10.6ab) a trust landed while this start ran (an API client's add -> scan -> trust -> [test], load): its
      // answer is from before the trust. Idle, not latched: a request waiting for this start (the add's, a [test] that
      // joined it) starts its own in the next round, and that start latches a key that is really not trusted. Once: the
      // next start is not marked (no other reason, no latch but these two, changes).
      c.keyTrusted = false;
      if (closed || states.get(id)?.state === "off") return;
      states.resetFailures(id);
      states.set(id, "idle");
      say(id, `${reason} from before the key was trusted while it connected: tried again${line ? ` (${line})` : ""}`);
      return;
    }
    if (c?.quiet) {
      // (Stage 6.9f, D370) a warm-up's end: what stopped it is left for the next request, which tries as it would (and
      // shows it): the host idle at once (no failed or latched shown first, its backoff cleared), no warm-up for
      // WARM_QUIET_MS (stopped at the login: none under that config, asks, set by start)
      if (closed || states.get(id)?.state === "off") return;
      c.warmFailed = now();
      states.resetFailures(id);
      states.set(id, "idle");
      say(id, `warm-up: ${reason}; left for a request${line ? ` (${line})` : ""}`);
      return;
    }
    states.set(id, isFailedReason(reason) ? "failed" : "latched", reason, params);
    say(id, `failed: ${reason}${line ? ` (${line})` : ""}`);
  };
  const start = async (c: Conn, opts: { interactive?: boolean; quiet?: boolean }): Promise<void> => {
    const gen = c.gen;
    const id = c.id;
    // (set before the first await: a request racing this start waits for this start's first question, not an old one)
    let ask!: () => void;
    c.asked = { p: new Promise<void>((r) => { ask = r; }), go: () => ask() };
    c.login = undefined;
    c.quiet = !!opts.quiet;
    c.keyTrusted = false;
    c.attempt = undefined;
    const h = o.hosts.get(id);
    if (!h) return;
    states.set(id, "connecting");
    const gone = () => c.gen !== gen || closed;
    const cl = await clientP;
    if (gone()) return;
    if (!cl.ok) return fail(id, cl.reason, cl.reason === "client_too_old" ? cl.params : undefined);
    const ctx = runCtx(cl.ssh);
    const sock = socketPath(run, id);
    // (Stage 10.5g, D519) the ControlPath within sun_path less the master's bind suffix, the login relay's socket within sun_path
    if (!socketPathOk(sock, o.os) || !socketPathOk(knownHosts.replace(/\/[^/]*$/, "/x"), o.os) || !relay.fits()) return fail(id, "socket_path_long");
    const target: Target = { ...(config ? { config } : {}), dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) };
    let r: Resolved;
    try { r = await resolveTarget(ctx, target, { home: u.homedir, matchExec: false }); } catch (e) {
      if (e instanceof ResolveFailed) return fail(id, e.reason, e.params, e.line);
      return fail(id, "config_error", undefined, stderrLine(String((e as Error)?.message ?? e)));
    }
    if (gone()) return;
    if (r.hash !== h.approved) return fail(id, "config_changed");
    if (!allowSelf && isThisMachine(r.summary.hostname)) return fail(id, "remote_is_server");
    const files = [...r.knownHosts, knownHosts];
    let argv: string[];
    try {
      const proxy = r.hops.length ? hopProxyCommand({ ssh: ctx.ssh.real, ...(config ? { config } : {}), knownHosts: files, hops: r.hops }) : undefined;
      argv = masterArgs({ ...target, knownHosts: files, controlPath: sock, ...(proxy ? { proxy } : {}), relay: true });
    } catch (e) { return fail(id, "config_error", undefined, stderrLine(String((e as Error).message))); }
    // the auth relay: BatchMode=no with SSH_ASKPASS (keys first, as the config says; a question goes to the UI; a
    // warm-up's goes to nobody, Stage 6.8l, while no request took it over, 6.9g)
    const att = relay.attempt(id, { quiet: !!c.quiet });
    c.attempt = att;
    let m: MasterProc;
    // (Stage 7.6e) the host's forward sockets a master that is gone left (it was killed, or the server was)
    try { rmSync(join(fwdRoot, id), { recursive: true, force: true }); } catch {}
    try { m = spawnMaster(ctx, { hostId: id, argv, env: att.env }); } catch (e) { att.end(); return fail(id, "unreachable", undefined, stderrLine(String((e as Error).message))); }
    c.master = m;
    c.no = ++masterSeq;
    void m.exited.then(() => {
      dropForwards(c, m);
      if (c.master !== m) return; // stopped by piayn, or a newer one
      c.master = undefined;
      c.budget.failAll(reasonError("unreachable"));
      if (!m.stopping && stateOf(id).state === "ready") fail(id, "unreachable", undefined, stderrLine(m.stderr()) || "the master ended");
    });
    const readyAt = now() + (o.readyMs ?? SSH_LIMITS.readyMs);
    const w = await waitReady(ctx, m, sock, () => Math.max(readyAt, att.deadline), gone);
    const prompted = att.deadline > 0;
    att.end();
    if (w === "cancelled") return;
    if (w !== "ready") {
      if (w === "timeout") killMaster(m);
      await m.exited;
      if (c.master === m) c.master = undefined;
      if (gone()) return;
      const err = m.stderr();
      const reason: SshReason = att.needed ? "auth_needed" : w === "timeout" ? "timeout" : classify(err);
      // (Stage 6.9f) a warm-up stopped at the login (a question; refused): none under the config it tried (warm)
      if (c.quiet && (reason === "auth_needed" || reason === "auth_failed")) c.asks = h.approved;
      if (att.needed) return fail(id, "auth_needed");
      return fail(id, reason, undefined, stderrLine(err) || (w === "timeout" ? "no answer in time" : "the master ended"));
    }
    c.login = prompted ? "password" : "key";
    c.asks = prompted ? h.approved : undefined;
    // the probe: the helper's (3.9d / 3.9e), else a short channel's echo
    const open = (req: SshChannelRequest) => openOn(c, req);
    let answer: void | { reason: SshReason; params?: Record<string, unknown> };
    try { answer = probe ? await probe({ hostId: id, host: h, master: c.no!, open }) : await echoProbe(open); } catch (e) {
      const r = e instanceof SshError ? e.code.slice(4) : "";
      answer = { reason: (SSH_REASONS as readonly string[]).includes(r) ? (r as SshReason) : "helper_failed" };
    }
    if (gone()) return;
    if (answer) {
      await stop(c, "keep");
      if (!closed && stateOf(id).state === "connecting") fail(id, answer.reason, answer.params);
      return;
    }
    states.set(id, "ready");
    say(id, `connected${r.hops.length ? ` (through ${r.hops.length} hop${r.hops.length > 1 ? "s" : ""})` : ""}`);
    if (!c.budget.count) armIdle(c);
  };
  const echoProbe = async (open: (req: SshChannelRequest) => Promise<SshChannel>) => {
    const ch = await open({ command: "echo piayn-ready", kind: "short" });
    ch.end();
    const t = setTimeout(() => ch.kill(), 10_000);
    const [out, done] = await Promise.all([new Response(ch.stdout).text(), ch.exited]);
    clearTimeout(t);
    return done.code === 0 && out.split(/\r?\n/).includes("piayn-ready") ? undefined : { reason: "helper_failed" as SshReason };
  };

  /** A channel on a host whose master is up (no ready check: the probe uses it too). */
  const openOn = async (c: Conn, req: SshChannelRequest): Promise<SshChannel> => {
    const ctx = await ctxOf();
    if (!ctx) throw reasonError("client_missing");
    return openChannel({
      ctx, sock: socketPath(run, c.id), budget: c.budget, waitMs: o.channelWaitMs, reclaim: reclaim ? () => reclaim!(c.id) : undefined,
      refused: (limit) => say(c.id, `channel refused, limit now ${limit}`),
    }, req);
  };

  // ---- host keys (3.9c2, §5.9) ---------------------------------------------------------------------------------------
  const ownerFiles = (list: readonly string[]) => list.map((f) => (f === "~" || f.startsWith("~/") ? u.homedir + f.slice(1) : f)).filter((f) => f.startsWith("/"));
  /** One scan connection: the keys ssh wrote into a temp file in the run folder (removed). */
  const scanOne = async (ctx: SshRunContext, t: Target, proxy: string | undefined): Promise<{ host: string; type: string; b64: string; sha256: string }[]> => {
    const tmpFile = join(run, `scan-${randomBytes(8).toString("hex")}`);
    try {
      const r = await runShort(ctx, "scan", scanArgs({ ...t, tmpKnownHosts: tmpFile, ...(proxy ? { proxy } : {}) }), { timeoutMs: 30_000 });
      const keys = existsSync(tmpFile) ? scannedKeys(readFileSync(tmpFile, "utf8").slice(0, 65_536)) : [];
      if (!keys.length) {
        const why = r.timedOut ? "timeout" : classify(r.err);
        throw reasonError(why === "auth_failed" ? "unreachable" : why);
      }
      return keys;
    } finally { rmSync(tmpFile, { force: true }); }
  };

  /** The host ready for a request (see the module comment); throws the refusal. */
  const ensureReady = async (id: string, opts: { interactive?: boolean; quiet?: boolean } = {}): Promise<Conn> => {
    if (closed || !o.enabled()) throw refuse(SshError, "ssh_off", "SSH is off (Settings > Extensions)");
    if (!o.hosts.get(id)) throw refuse(SshError, "no_such_host", "no such host");
    const c = conn(id);
    // (Stage 10.6r, D527) a person's request on a ready host: the hook (a macOS host's keychain question) never stops it
    const found = (): Conn => { if (opts.interactive && onInteractive) { try { onInteractive(id); } catch {} } return c; };
    for (let round = 0; round < 3; round++) {
      const s = stateOf(id);
      if (s.state === "off") states.set(id, "idle");
      const cur = stateOf(id);
      if (cur.state === "latched") throw reasonError(cur.reason!, cur.params);
      if (cur.state === "failed" && now() < (cur.retryAt ?? 0)) throw reasonError(cur.reason!, cur.params);
      if (cur.state === "ready" && c.master && !c.master.done()) return found();
      if (cur.state === "auth" && !opts.interactive) throw reasonError("auth_needed");
      if (!c.starting) {
        // (Stage 6.6u) every start takes the budget, whatever made the host startable (a disconnect, an edit or the switch
        // clearing a latch, [test], a backoff run out): past it this request fails resolve_rate and the host stays as it is
        take();
        c.starting = start(c, opts).catch((e) => fail(id, "unreachable", undefined, stderrLine(String(e?.message ?? e)))).finally(() => { c.starting = undefined; c.quiet = false; });
      }
      // (Stage 6.9g, D370) a request that comes while a warm-up runs takes it over, as if it had started it: its login
      // question goes to the UI (the attempt the relay holds); unless the quiet login was stopped already (needed): then
      // it waits for that end (idle) and starts its own in the next round
      if (!opts.quiet && c.quiet && !c.attempt?.needed) { c.quiet = false; if (c.attempt) c.attempt.quiet = false; }
      // a request without a person waits for the start, not for an answer: a question fails it at once (the question stays up)
      if (opts.interactive) await c.starting;
      else {
        const asked = c.asked?.p ?? new Promise<void>(() => {});
        if ((await Promise.race([c.starting.then(() => "done" as const), asked.then(() => "asked" as const)])) === "asked") throw reasonError("auth_needed");
      }
      const after = stateOf(id);
      if (after.state === "ready" && c.master) return found();
      if (after.state === "latched" || after.state === "failed") throw reasonError(after.reason!, after.params);
      if (after.state === "off") throw refuse(SshError, "ssh_off", "SSH is off (Settings > Extensions)");
      // (Stage 6.8l) a warm-up starts once: its login left for a request; (Stage 6.9f) a request that waited for a
      // warm-up's end (idle) starts its own in the next round
      if (opts.quiet) throw reasonError("auth_needed");
    }
    throw reasonError("unreachable");
  };

  const channels: SshChannels = {
    open: async (hostId, req) => {
      const c = await ensureReady(hostId, { interactive: (req as SshOpenRequest).interactive });
      return openOn(c, req);
    },
  };

  // ---- forwards (Stage 7.6e, D398) ----------------------------------------------------------------------------------
  const forward = async (hostId: string, ip: string, port: number, fo: { interactive?: boolean } = {}): Promise<SshForward> => {
    if (typeof ip !== "string" || !isIP(ip) || ip.includes("%") || !Number.isInteger(port) || port < 1 || port > 65535) throw new ForwardRefused("not a forward target");
    const c = await ensureReady(hostId, { interactive: fo.interactive });
    const m = c.master;
    if (!m || m.done()) throw reasonError("unreachable");
    if (c.forwards.size >= FORWARDS_PER_HOST) throw refuse(SshError, "ssh_busy", "too many forwards on this host");
    const dir = join(fwdRoot, hostId);
    const sock = join(dir, `f-${randomBytes(6).toString("hex")}.sock`);
    if (!forwardSockOk(sock, o.os)) throw reasonError("socket_path_long");
    // counted from here, before any wait (the idle stop waits for it; the master's end closes it, its socket removed)
    const f: Fwd = { sock, ip, port, master: m, closed: false };
    c.forwards.add(f);
    if (c.idle) { clearTimeout(c.idle); c.idle = undefined; }
    const ctl = socketPath(run, hostId);
    const failed = (why: string): never => {
      f.closed = true;
      c.forwards.delete(f);
      rmSync(sock, { force: true });
      say(hostId, `forward failed: ${why}`);
      if (!c.budget.count && !c.forwards.size && c.master && stateOf(hostId).state === "ready") armIdle(c);
      throw new Error("the ssh forward could not be made");
    };
    const ctx = await ctxOf();
    if (!ctx) return failed("no ssh client");
    try {
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(fwdRoot, 0o700);
      chmodSync(dir, 0o700);
    } catch (e) { return failed(errLine(e, 200)); }
    const r = await runShort(ctx, "forward", forwardArgs(ctl, "forward", sock, ip, port), { timeoutMs: 10_000 }).catch((e) => ({ code: null, err: String(e?.message ?? e), timedOut: false }));
    const gone = f.closed || c.master !== m || m.done();
    if (r.code !== 0 || gone) {
      // (past its time the master may have made it all the same: cancelled, best effort)
      if (r.timedOut && !gone) await runShort(ctx, "forward", forwardArgs(ctl, "cancel", sock, ip, port), { timeoutMs: 5_000 }).catch(() => undefined);
      return failed(gone ? "the master ended" : stderrLine(r.err) || (r.timedOut ? "no answer in time" : `exit ${r.code}`));
    }
    return {
      sock,
      get closed() { return f.closed; },
      close: async () => {
        if (f.closed) return;
        f.closed = true;
        c.forwards.delete(f);
        const cx = await ctxOf();
        if (cx && c.master === m && !m.done()) await runShort(cx, "forward", forwardArgs(ctl, "cancel", sock, ip, port), { timeoutMs: 5_000 }).catch(() => undefined);
        rmSync(sock, { force: true });
        if (!c.budget.count && !c.forwards.size && c.master && stateOf(hostId).state === "ready") armIdle(c);
      },
    };
  };

  const live = (id: string) => { const c = conns.get(id); return !closed && o.enabled() && stateOf(id).state === "ready" && !!c?.master && !c.master.done(); };
  const transport: SshTransport = {
    channels,
    ready: async (id, ro = {}) => { await ensureReady(id, ro); },
    live,
    masterNo: (id) => (live(id) ? conns.get(id)!.no : undefined),
    liveOpen: async (id, no, req) => {
      const c = conns.get(id);
      if (!c || !live(id) || c.no !== no) throw refuse(SshError, "ssh_stale", "that connection is gone");
      return openOn(c, req);
    },
    setInteractive: (fn) => { onInteractive = fn; },
    state: (id) => {
      if (!o.hosts.get(id)) return undefined;
      stateOf(id);
      return states.view(id);
    },
    event: () => { const ids = o.hosts.list().map((h) => h.id); for (const id of ids) stateOf(id); return { ...states.event(ids), rev: o.hosts.rev() }; },
    onState: (cb) => states.on(cb),
    detail: (id) => {
      const s = states.get(id), c = conns.get(id);
      return { ...(s?.params && (s.state === "failed" || s.state === "latched") ? { params: s.params } : {}), ...(c?.master && c.login && s?.state === "ready" ? { login: c.login } : {}) };
    },
    onAuth: (cb) => { authListeners.add(cb); return () => { authListeners.delete(cb); }; },
    questions: () => relay.questions(),
    answer: (qid, a) => relay.answer(qid, a),
    cancel: (qid) => relay.cancel(qid),
    scan: async (id) => {
      const h = o.hosts.get(id);
      if (!h) throw refuse(SshError, "no_such_host", "no such host");
      const ctx = await ctxOf();
      if (!ctx) { const cl = await clientP; throw reasonError(cl.ok ? "client_missing" : cl.reason, !cl.ok && cl.reason === "client_too_old" ? cl.params : undefined); }
      const target: Target = { ...(config ? { config } : {}), dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) };
      const r = await transport.resolve(target);
      const files = { owner: ownerFiles(r.knownHosts), piayn: knownHosts };
      const all = [...ownerFiles(r.knownHosts), knownHosts];
      const out: ScannedKey[] = [];
      // the hops first, in order: each one is reached through the ones before it (they must be trusted already)
      const steps: { t: Target; via: Hop[] }[] = [...r.hops.map((hop, i) => ({ t: { ...(config ? { config } : {}), ...hop }, via: r.hops.slice(0, i) })), { t: target, via: r.hops }];
      for (const step of steps) {
        const proxy = step.via.length ? hopProxyCommand({ ssh: ctx.ssh.real, ...(config ? { config } : {}), knownHosts: all, hops: step.via }) : undefined;
        let keys: Awaited<ReturnType<typeof scanOne>>;
        try { keys = await scanOne(ctx, step.t, proxy); } catch (e) { if (out.length) break; throw e; }
        const ks = keys.map((k) => ({ ...k, ...knownState(k, files) }));
        out.push(...ks);
        // a hop whose key is not trusted yet: the machines behind it cannot be reached before it is
        if (ks.some((k) => k.known !== "same") && step.via.length < r.hops.length) break;
      }
      scans.set(id, { at: now(), keys: out });
      return out;
    },
    trust: async (id, sha256, replace) => {
      if (!o.hosts.get(id)) throw refuse(SshError, "no_such_host", "no such host");
      const s = scans.get(id);
      if (!s || now() - s.at > SSH_LIMITS.scanKeepMs) throw refuse(SshError, "ssh_stale", "scan the host's keys again");
      const picked = s.keys.filter((k) => sha256.includes(k.sha256));
      if (!sha256.length || picked.length !== new Set(sha256).size) throw refuse(SshError, "ssh_stale", "a key that is not in the last scan");
      const owner = picked.find((k) => k.known === "changed" && k.source === "owner");
      if (owner) throw refuse(SshError, "ssh_host_key_changed", "the old key is in the owner's own known_hosts: fix it in a terminal on the server (ssh-keygen -R)");
      if (picked.some((k) => k.known === "changed") && !replace) throw refuse(SshError, "ssh_stale", "a changed key needs replace: true");
      known.trust(id, picked.filter((k) => k.known !== "same"), replace);
      scans.delete(id);
      say(id, `host key trusted: ${picked.map((k) => `${k.host} ${k.type} ${k.sha256}`).join(", ")}`);
      // (Stage 10.6ab) a start in flight read the key files before this: its host-key failure is not latched (fail)
      const c = conns.get(id);
      if (c?.starting) c.keyTrusted = true;
      transport.edited(id);
    },
    publicKey: async (id) => {
      let files: string[] = [];
      const h = id ? o.hosts.get(id) : undefined;
      if (h) {
        try { files = (await transport.resolve({ dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) })).g.get("identityfile") ?? []; } catch {}
      } else {
        // no host: the config's IdentityFiles; without PIAYN_SSH_CONFIG also ssh's default names
        const text = config ? (() => { try { return readFileSync(config, "utf8").slice(0, 262_144); } catch { return ""; } })() : "";
        files = [...text.matchAll(/^\s*IdentityFile\s*=?\s*"?([^"\s]+)"?/gim)].map((m) => m[1]!);
        if (!config) files.push(...["id_ed25519", "id_ecdsa", "id_ecdsa_sk", "id_ed25519_sk", "id_rsa"].map((n) => `~/.ssh/${n}`));
      }
      for (const f of ownerFiles(files)) {
        let line = "";
        try { line = readFileSync(`${f}.pub`, "utf8").slice(0, 16_384).trim().split("\n")[0]!.trim(); } catch { continue; }
        const [type, b64] = line.split(/\s+/);
        if (!type || !b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64) || !/^[a-z0-9@.-]{3,60}$/.test(type)) continue;
        return { type, sha256: fingerprint(b64), file: `${f}.pub`.replace(u.homedir, "~"), line: `${type} ${b64}` };
      }
      return undefined;
    },
    installKey: async (id, expect) => {
      const h = o.hosts.get(id);
      if (!h) throw refuse(SshError, "no_such_host", "no such host");
      const pub = await transport.publicKey(id);
      // the key next to the host's own IdentityFile, else the one Settings shows (both the server user's)
      const shown = pub?.sha256 === expect ? pub : await transport.publicKey();
      if (!pub && !shown) throw refuse(SshError, "no_public_key", "no public key next to the identity files ssh uses for this host");
      if (shown?.sha256 !== expect) throw refuse(SshError, "ssh_stale", "the public key is another one now: look again");
      if (!installer) throw refuse(SshError, "key_install_failed", "installing a key is not available yet");
      const c = await ensureReady(id, { interactive: true });
      await installer({ hostId: id, host: h, line: shown.line, open: (req) => openOn(c, req) });
      c.asks = undefined; // (Stage 6.9f: the next master may log in with it; a warm-up finds out quietly)
      say(id, `public key installed (${shown.type} ${shown.sha256})`);
      return shown;
    },
    setKeyInstaller: (k) => { installer = k; },
    runDir: run,
    sftp: async (id, batch, so = {}) => {
      const cl = await clientP;
      const c = conns.get(id);
      if (!cl.ok || !cl.sftp || !stillPinned(cl.sftp) || !c?.master || c.master.done()) return null;
      const argv = sftpArgs(socketPath(run, id));
      if (!allowedSshArgs("sftp", argv)) return null;
      // a session on the master like a channel: it takes a short slot
      let slot;
      try { slot = await c.budget.take({ kind: "short" }, { reclaim: reclaim ? () => reclaim!(id) : undefined, waitMs: o.channelWaitMs }); } catch { return null; }
      const p = Bun.spawn([cl.sftp.real, ...argv], { cwd: run, env: madeEnv(env), stdin: new TextEncoder().encode(batch), stdout: "ignore", stderr: "pipe" });
      void p.exited.finally(() => c.budget.release(slot));
      let timedOut = false;
      const t = setTimeout(() => { timedOut = true; try { p.kill("SIGKILL"); } catch {} }, so.timeoutMs ?? 120_000);
      const [err, code] = await Promise.all([readCapped(p.stderr as ReadableStream<Uint8Array>, SSH_LIMITS.stderrBytes, p.exited.then(() => Bun.sleep(1000))), p.exited]);
      clearTimeout(t);
      if (code !== 0) say(id, `sftp failed${timedOut ? " (timed out)" : ""}: ${stderrLine(new TextDecoder().decode(err.bytes)) || `exit ${code}`}`);
      return timedOut ? null : code;
    },
    host: (id) => o.hosts.get(id),
    hosts: o.hosts,
    take,
    forward,
    socketFor: (hostId) => {
      if (!o.hosts.get(hostId)) throw refuse(SshError, "no_such_host", "no such host");
      const dir = join(fwdRoot, hostId);
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      chmodSync(fwdRoot, 0o700);
      chmodSync(dir, 0o700);
      const sock = join(dir, `r-${randomBytes(6).toString("hex")}.sock`);
      if (!forwardSockOk(sock, o.os)) throw reasonError("socket_path_long");
      return sock;
    },
    connect: async (id, opts = {}) => {
      if (!o.hosts.get(id)) throw refuse(SshError, "no_such_host", "no such host");
      if (closed || !o.enabled()) throw refuse(SshError, "ssh_off", "SSH is off (Settings > Extensions)");
      const s = stateOf(id);
      // (Stage 6.6u) a start would be needed and the budget is spent: refused before the latch and the backoff go
      const c = conns.get(id);
      if (!(c?.starting || (s.state === "ready" && c?.master && !c.master.done())) && runs.full(now())) throw rateError();
      if (s.state === "latched" || s.state === "failed" || s.state === "off") { states.resetFailures(id); states.set(id, "idle"); }
      try { await ensureReady(id, opts); } catch (e) { if (!(e instanceof SshError) || e.code === "resolve_rate") throw e; }
      return transport.state(id)!;
    },
    warm: (id) => {
      if (closed || !o.enabled() || !o.hosts.get(id)) return false;
      const c = conns.get(id), t = now();
      // only an idle host with no start or master; not one whose login needs a person (asks, Stage 6.9f), or whose
      // warm-up did not end ready lately (each start runs the owner's config: a host that fails is not tried at every menu)
      if (stateOf(id).state !== "idle" || c?.starting || (c?.master && !c.master.done())) return false;
      if ((c?.asks && c.asks === o.hosts.get(id)!.approved) || (c?.warmFailed !== undefined && t - c.warmFailed < WARM_QUIET_MS)) return false;
      if (runs.count(t) * 2 >= runs.max) return false; // (a start takes one: half the minute's budget stays for requests)
      // (quiet: an end that is not ready leaves the host idle, fail above; nothing to do here)
      void ensureReady(id, { quiet: true }).catch(() => {});
      return true;
    },
    disconnect: async (id) => {
      const c = conns.get(id);
      if (!c) return;
      if (c.master) say(id, "disconnected");
      await stop(c, "idle", reasonError("unreachable"));
    },
    forget: async (id) => {
      const c = conns.get(id);
      if (c) await stop(c, "keep", refuse(SshError, "no_such_host", "the host was removed"));
      conns.delete(id);
      states.delete(id);
      scans.delete(id);
      try { known.forget(id); } catch (e: any) { o.log(`ssh: the host's known_hosts lines could not be removed (${errLine(e, 200)})`); }
    },
    edited: (id) => {
      const h = o.hosts.get(id);
      const c = conns.get(id);
      if (h && c) c.budget.setLimit(limitOf(h));
      const s = states.get(id);
      if (s?.state === "latched" && o.enabled()) { states.resetFailures(id); states.set(id, "idle"); }
    },
    resolve: async (t) => {
      const cl = await clientP;
      if (!cl.ok) throw reasonError(cl.reason, cl.reason === "client_too_old" ? cl.params : undefined);
      // (the summary's Match exec: a static read that runs nothing and stops nothing; -G runs the config as ssh will)
      const { matchExec } = readSshConfig({ file: config, home: u.homedir, user: u.username, env: madeEnv(env) });
      try {
        return await resolveTarget(runCtx(cl.ssh), { ...(config ? { config } : {}), ...t }, { home: u.homedir, matchExec });
      } catch (e) {
        if (e instanceof ResolveFailed) { o.log(`ssh: resolve failed (${e.reason}): ${e.line}`); throw reasonError(e.reason, e.params); }
        throw e;
      }
    },
    setEnabled: async (on) => {
      const ids = o.hosts.list().map((h) => h.id);
      if (!on) {
        await Promise.all(ids.map((id) => stop(conn(id), "off", refuse(SshError, "ssh_off", "SSH was turned off"))));
        // (Stage 10.9q) the listener does not await this: an on while the masters stopped already made them idle
        if (o.enabled()) return;
        for (const id of ids) states.set(id, "off");
        return;
      }
      for (const id of ids) { states.resetFailures(id); states.set(id, "idle"); }
    },
    setProbe: (p) => { probe = p; },
    setReclaim: (r) => { reclaim = r; },
    client: () => clientP,
    context: ctxOf,
    controlPath: (id) => socketPath(run, id),
    close: async () => {
      closed = true;
      for (const end of [...shortCalls]) end();
      relay.close();
      // (Stage 12.3o) the masters a stop still ends (its -O exit cut above): killed now and waited for
      const under = [...stopping];
      for (const [m] of under) killMaster(m);
      await Promise.all([...conns.values()].map((c) => stop(c, "keep", refuse(SshError, "ssh_off", "the server is stopping"))).concat(under.map(([, p]) => p.catch(() => {}))));
    },
  };
  return transport;
}
