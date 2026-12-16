// SSH remote projects wired into the server (Stage 3.9e1, D165, D168; the wiki's SSH remote projects design §7): the
// transport's hooks (the probe run on a master that just came up, the reclaim of idle fs helpers, the key installer),
// what the server knows about each host after its probe (its shell family, runtime, platform, captured login
// environment), and a ProjectBackend per remote project — the same seam src/project-runner.ts is for a local one, so
// every module that works on a project's files goes through the same lines (src/backend.ts).
//
// Nothing here ever touches this machine's folder of a remote project's path: the paths go to the host's helper only
// (the fail-safes of 3.9b3: ProjectStore.list() is local only, ProjectRunners.get refuses a remote project).
//
// A host's state decides whether a request on a remote project goes on (check: available while its host is idle /
// connecting / auth / ready or failed past its retryAt — that request dials again; else unavailable ssh_<reason>; the
// switch off ssh_off; its host gone ssh_no_host), plus
// the project's own project_missing / project_replaced the helper answered (cleared by the next call that works or by
// the host's next connection; Stage 3.9n: a check of the marked row looks on the host again, at most every
// MISSING_RECHECK_MS, while the host is ready — every route refuses the row before any call, so nothing else would;
// Stage 3.9o: freshen(), awaited before a request's checks, looks at once, at most every MISSING_FRESHEN_MS).
// (Stage 10.6ao) The project row shows the host's last connection (shown): a failed host's projects unavailable with
// its reason and retry, past the backoff too (no event says it ran out: a row asked after it read "available" with the
// host down), until a connection works; a person's new session there (retry) dials it again, the backoff no bar.
// Every operation that cannot reach the host fails with that host's code (ssh_<reason>, ssh_busy, ssh_off): an
// SshError for run() and the routes, an fs answer {ok: false, error: {code}} for the file calls.
import { readFileSync } from "node:fs";
import { posix, win32 } from "node:path";
import { GIT_REMOTE_ARGS, GIT_REMOTE_ENV } from "../git-safe.ts";
import { pathsOf } from "../path-flavor.ts";
import { utf8Locale } from "../platform/index.ts";
import { envPath } from "../search-path.ts";
import { BackendError, type FsCalls, type HostTmp, type RemoteBg, type Located, type PathKind, type ProjectBackend, type RemoteBackends } from "../backend.ts";
import { NUM_ID } from "../ids.ts";
import type { HostTmpArgs, HostTmpFolder } from "../session-tmp.ts";
import { ProjectError, type Project } from "../projects.ts";
import type { LongProc, RunOptions, RunResult } from "../project-runner.ts";
import { checkScript, installScript, lspArchive, LSP_REMOTE_DIR, memoryScript } from "../lsp/remote.ts";
import { binaryRel, ensureBinary, hostBinaryScript, hostCheckScript, targetOf, type BinaryName } from "../lsp/binaries.ts";
import { checkLspRuntime } from "../lsp/servers.ts";
import { errLine, maskClip } from "../mask.ts";
import { HelperStartError, type HelperPool } from "../fs-pool.ts";
import { createRemoteEnv, type RemoteExec } from "./env.ts";
import { createRemoteFiles, sshHostSection, type RemoteFiles } from "./remote-files.ts";
import type { CommandSet } from "../prompts.ts";
import type { SkillOverrides } from "../skills/modes.ts";
import { reasonError, SshError } from "./errors.ts";
import { refuse } from "../refusal.ts";
import type { SystemFileIo } from "../system-files.ts";
import { PROJECT_SYSTEM_DIR, SYSTEM_FILE_NAMES, type RawFile, type SaveRefused, type SystemKind } from "../system-file-io.ts";
import { stubEnv } from "../stub-env.ts";
import { worktreeGoneText, worktreeRootOf } from "../worktree-gone.ts";
import {
  authorizeRemote, browseRemote, captureEnv, ensureHelper, FAMILY_PROBE, fsHelperSpawn, helperCommand, HelperError, newNonce, parseFamily, parseProbe,
  platformOf, probeCommand, probeCommandWindows, readChannel, reapRemote, remoteFsPool, remoteHelperBundle, runKind, runParams, runRemote, runStream,
  windowsBashParams, windowsShellArgv, type HelperBundle, type HelperHost,
} from "./helper-client.ts";
import { bgSpawnRemote, bgSweep, HostBg } from "./helper-bg.ts";
import {
  mcpContainers, mcpPin, mcpPrep, mcpResolve, mcpStart, mcpTidy, mcpWhich, type McpContainersParams, type McpContainersResult, type McpPinned, type McpPrep,
  type McpProc, type McpSpawnInput, type McpSpawnOptions, type McpTidyParams, type McpTidyResult,
} from "./helper-mcp.ts";
import type { SshHosts } from "./hosts.ts";
import { createKeychain, type Keychain } from "./keychain.ts";
import { mcpReach } from "./reach-client.ts";
import { mcpRelay, type LocalRelay } from "./relay-client.ts";
import type { ReachCode } from "./remote-reach.ts";
import type { SshTransport } from "./transport.ts";
import {
  SSH_ENV, SSH_LIMITS, SSH_REASONS, SSH_RUNTIME_POSIX, SSH_RUNTIME_WIN32, type SshChannelRequest, type SshPlatform, type SshReason, type SshShellFamily,
} from "./types.ts";

/** What the server knows about a host after its probe (memory only; the platform is also stored with the host). */
export type HostInfo = {
  family: SshShellFamily;
  runtime: string;
  platform: SshPlatform;
  /** posix: bash's path when the host has one; Windows: the bash tool's shell (windowsShell) */
  shellPath?: string;
  /** the captured login environment (§6.8), every run's base */
  env: Record<string, string>;
  envSource: "login" | "fallback" | "process";
};

export type SshRemoteOptions = {
  transport: SshTransport;
  hosts: SshHosts;
  projects: { get(id: string): Project | undefined; listAll(): Project[] };
  enabled: () => boolean;
  log: (line: string) => void;
  /** the server's spill folder (the remote env's spill and temp files) */
  spillDir: string;
  /** the server's environment (the tests' self switch) */
  env?: Record<string, string | undefined>;
  /** this server's own templates and skills ($PIAYN_HOME's; prompts.ts findGlobal): a remote project's slash commands add them */
  globalCommands?: () => CommandSet;
  /** (Stage 11.1b, D559) the owner's skill mode overrides of a project (skills/modes.ts) */
  skillModes?: (project?: string) => SkillOverrides;
  /** tests: this machine's machine-id (default /etc/machine-id) */
  machineId?: string;
};

export type RemoteBackend = ProjectBackend & { kind: "ssh"; remote: { hostId: string; name: string } };
/**
 * (Stage 7.6c, D394) A host's MCP side (the helper's mcp mode): what the SSH-host MCP transports use — the stdio one
 * (7.6d) all of it, the HTTP one (7.6e) resolve. Every call first makes the host ready (interactive: a person waits, a
 * login question goes to the UI); a host that cannot be reached throws its SshError (ssh_<reason>, ssh_busy, ssh_off,
 * no_such_host), a helper's refusal a HelperError with its code (src/ssh/helper-mcp.ts mcpSpawn / mcpCall).
 */
export type McpHost = {
  /** what the host's probe found: its login environment (the server's environment is built on it), platform, home */
  info(): Promise<HostInfo>;
  /** each name's program as the account's login PATH finds it (absolute entries only): its realpath, or null */
  which(names: readonly string[]): Promise<Record<string, string | null>>;
  /** the files' realpath, sha256, size, identity and exec (the approval's pin; `optional`: null for one that is no file) */
  pin(paths: readonly string[]): Promise<McpPinned[]>;
  pin(paths: readonly string[], o: { optional: true }): Promise<(McpPinned | null)[]>;
  /** the host's own answer for a name: IP literals (dns_failed when none) */
  resolve(name: string): Promise<string[]>;
  /** MCP's folders and managed npmrc files on the host; with `id`, that server's neutral folder */
  prep(id?: string): Promise<McpPrep>;
  /** one server on the host (a long channel of the session piayn-mcp: three a host) */
  spawn(input: McpSpawnInput, o?: McpSpawnOptions): Promise<McpProc>;
  /** what a run whose helper died left (its pidfile by its nonce: the reaper of src/ssh/remote-helper.ts) */
  reap(nonce: string): Promise<{ killed: number; removed: number }>;
  /**
   * (Stage 7.7b, D406) what servers that are gone left in MCP's folder on the host, removed (src/ssh/remote-mcp.ts
   * mcpTidy) — only while the host is connected (ready): undefined, and no connection made, when it is not
   */
  tidy(p: McpTidyParams): Promise<McpTidyResult | undefined>;
  /**
   * (Stage 7.7d, D407) this home's id on the host (~/.cache/piayn/<id>): the tag of its docker MCP servers' containers
   * (src/docker-names.ts containerName, the label piayn.mcp=<id>)
   */
  homeId(): string;
  /**
   * (Stage 7.7d, D407) what runs that are gone left in the host's docker, removed (src/ssh/remote-mcp.ts mcpContainers);
   * `connected`: only while the host is connected (ready) — undefined, and no connection made, when it is not
   */
  containers(p: McpContainersParams, o?: { connected?: boolean }): Promise<McpContainersResult | undefined>;
  /** (Stage 7.6e, D398) one connection to ip:port from the host (a short channel), and the host's interface addresses */
  reach(ip: string, port: number): Promise<{ reached: boolean; code?: ReachCode; addresses: string[] }>;
  /** (Stage 7.6i, D405) the helper's relay to ip:port (a long channel of the session piayn-mcp), listening here on `sock` */
  relay(ip: string, port: number, sock: string): Promise<LocalRelay>;
};
/** What agent.ts needs of a remote project for the system prompt (Stage 3.9e2). */
export type RemotePromptSide = {
  hostId: string;
  section: () => string;
  context: RemoteFiles["context"];
  skills: RemoteFiles["skillsSection"];
  commands: RemoteFiles["commands"];
  /** (Stage 11.1k, D564) the project's .piayn/SYSTEM.md and APPEND_SYSTEM.md on the host */
  system: RemoteFiles["system"];
  /** (Stage 12.3g, D627) the session_tmp guard's view of the host (none: a Windows host, its platform not known yet) */
  tmp: () => RemoteTmpGuard | undefined;
};
/** (Stage 12.3g) A host's system temporary folders, its account's home and its alias folders (src/session-tmp.ts tmpWriteRefusal). */
export type RemoteTmpGuard = { roots: string[]; home: string; aliases: string[] };

export type SshRemote = RemoteBackends & {
  /** ProjectStore.setRemote's checks: a row's availability from its host's state, the host's name, the row's display. */
  check(p: Project): { available: true } | { available: false; reason: string };
  /** (Stage 10.6ao) The row's: check, but a failed host's reason (retry: true) whatever its retryAt. */
  shown(p: Project): { available: true } | { available: false; reason: string; retry?: true };
  /** (Stage 10.6ao) A person is about to use the project: its failed host dialled again (connect: the backoff cleared). Never throws. */
  retry(p: Project): Promise<void>;
  /** Stage 3.9o: the marked rows of ready hosts looked at again now (ProjectStore.freshen, before a request's checks). */
  freshen(): Promise<void>;
  hostName(hostId: string): string;
  display(p: Project): string;
  /** A remote project's backend; interactive: a person waits for it (a login question waits for an answer). */
  backend(p: Project, interactive: boolean): RemoteBackend;
  /** The folder picker on a host (§6.7): list / mkdir / normalize. */
  browse(hostId: string, op: "list" | "mkdir" | "normalize", path: unknown, hidden?: boolean): Promise<any>;
  /** A removed host: its info and its projects' pools go. */
  forgetHost(hostId: string): void;
  /**
   * (Stage 11.8d, D581's limit) A connected host entry about to be removed: what its runs' records name ends and its run
   * folder goes (as D406's MCP folder: a host not connected keeps it, no connection is made for it). Never throws.
   */
  reapHost(hostId: string): Promise<void>;
  /** What the last probe of a host found (tests, the ssh_host section). */
  info(hostId: string): HostInfo | undefined;
  /** (Stage 7.6c, D394) A host's MCP side; `interactive` (default false): a person waits for it. */
  mcpHost(hostId: string, o?: { interactive?: boolean }): McpHost;
  /**
   * A remote project's prompt side (agent.ts AgentOptions.projectRemote, Stage 3.9e2): the ssh_host section, the
   * project_context and skills sections and the slash commands, read on the host (src/ssh/remote-files.ts).
   */
  prompt(p: Project): RemotePromptSide;
  /**
   * (Stage 12.5i, D647) The project's <root>/.piayn/ SYSTEM.md or APPEND_SYSTEM.md on its host as the web editor reads
   * and saves it (src/system-files.ts writeEditable): the helper's systemFile (checks and the write on the host). A host
   * not reached: its SshError (ssh_*), as every other file call a person waits for.
   */
  systemFile(p: Project, kind: SystemKind): SystemFileIo & { path: string };
  /** (Stage 10.6r, D527) macOS hosts' login keychains: probed at the end of a darwin host's probe (src/ssh/keychain.ts). */
  readonly keychain: Keychain;
  stop(): void;
};

/** A remote project marked project_missing / project_replaced: its next look on the host no sooner (Stage 3.9n). */
export const MISSING_RECHECK_MS = 2000;
/** The same, awaited before a request's checks (Stage 3.9o: freshen): a request at most this long after the last look waits for none. */
export const MISSING_FRESHEN_MS = 300;
/** (Stage 10.8l, SR9 S2) A look's rootState call on the host's own helper: its deadline (the pool's is 30 s). */
export const LOOK_MS = 5000;

/** (Stage 10.8l, SR9 O1) A host's own look helper as the looks hold it: rootState and its life, never the pool. */
type HostLook = { readonly root: string; look(path: string): Promise<any>; stop(): void; dropIdle(): boolean; readonly isStopped: boolean };

/**
 * (Stage 6.8d) A remote worktreeAdd's deadline (SSH_LIMITS.worktree.callMs): the helper's budget for its steps and a
 * failure's cleanup after it; a call still running then is cut off with its helper, which kills the step that runs and
 * removes a worktree it made (remote-worktree.ts endSteps).
 */
export const WORKTREE_CALL_MS = SSH_LIMITS.worktree.callMs;

/** This machine's machine-id (T15: the remote is this server). */
const localMachineId = (): string => { try { return readFileSync("/etc/machine-id", "utf8").trim(); } catch { return ""; } };
const codeOf = (e: any): string => (typeof e?.code === "string" && /^[a-z_]{1,40}$/.test(e.code) ? e.code : "ssh_helper_failed");

/** A helper error as the server's refusals: SSH codes as SshError, a browse refusal as the picker's ProjectError. */
function toServerError(e: unknown): Error {
  if (e instanceof SshError || e instanceof ProjectError) return e;
  if (e instanceof HelperError) {
    const status = Number((e.params as any)?.status);
    if (e.code === "ssh_helper_failed" || e.code === "ssh_sftp_unavailable") return refuse(SshError, e.code, e.message);
    if (e.code === "remote_unsupported") {
      const params = (e.params as any)?.params ?? e.params; // (none or empty: the body has none)
      return refuse(SshError, "remote_unsupported", e.message, params && Object.keys(params).length ? { params } : {});
    }
    if (e.code === "project_missing" || e.code === "project_replaced") return refuse(ProjectError, "project_unavailable", `the project folder cannot be used (${e.code})`, { status: 409, params: { reason: e.code } });
    if (e.code === "bad_cwd") return new Error(e.message);
    if (Number.isInteger(status) && status >= 400 && status < 600) return refuse(ProjectError, e.code, e.message, { status, params: (e.params as any)?.params });
    return refuse(SshError, "ssh_helper_failed", `remote helper: ${e.code}: ${e.message}`);
  }
  return e instanceof Error ? e : new Error(String(e));
}

export function createSshRemote(o: SshRemoteOptions): SshRemote {
  const t = o.transport;
  const env = o.env ?? process.env;
  const allowSelf = stubEnv(SSH_ENV.self, env) === "allow"; // (tests' knob: the fake ssh and the private sshd are this machine)
  const self = o.machineId ?? localMachineId();
  const infos = new Map<string, HostInfo>();
  /** project_missing / project_replaced the helper answered for a project (its row's reason until a call works) */
  const missing = new Map<string, string>();
  /** a marked project's look on the host (Stage 3.9n, 3.9o): when the last one started, the one in flight */
  const looked = new Map<string, { at: number; p?: Promise<void> }>();
  type Entry = { hostId: string; root: string; pool: HelperPool; flavor: "posix" | "win32" };
  const pools = new Map<string, Entry>();
  /**
   * (Stage 10.8a) A host's own fs helper for the looks of its marked projects (hostLook): rooted at the host's "/"
   * (Windows: the home its probe found), one helper, made on a look and stopped when no project of the host is marked.
   * Before, each look went through the project's pool: its helper refused to start where the folder is gone (rootState),
   * so every look started a new one on the host (a channel and a runtime: 0.5-1.7 s under load, Stage 10.7 SW2).
   * (Stage 10.8l, SR9 O1) Held as a HostLook, never as its pool: this helper is for rootState only. On the host it is a
   * whole fs-mode helper confined to the root / (every method, writes too), so no other call may reach it.
   */
  const hostPools = new Map<string, HostLook>();
  /** hosts whose own helper refused its root (a home that is not its real path): their looks go through the project's pool */
  const noHostLook = new Set<string>();
  let bundleP: Promise<HelperBundle> | undefined;
  const bundle = () => (bundleP ??= remoteHelperBundle());
  const nameOf = (hostId: string) => o.hosts.get(hostId)?.name ?? hostId;
  const keychain = createKeychain({ transport: t, hosts: o.hosts, log: (l) => o.log(l), env });
  /** (Stage 12.3m, D629) each host's watch of this server's background tasks there (src/ssh/helper-bg.ts) */
  const bgHosts = new Map<string, HostBg>();
  /** (Stage 12.3m) the tasks a stop could not reach on each host: killed by its next probe's sweep */
  const bgPending = new Map<string, Set<string>>();

  // ---- the probe on a master that just came up (§5.3, §6.2): platform -> install -> env -> reap -> keychain ---------
  t.setProbe(async ({ hostId, host, master, open }) => {
    const read = async (command: string) => {
      const ch = await open({ command, kind: "short" });
      return (await readChannel(ch, SSH_LIMITS.probeBytes, 20_000)).bytes;
    };
    const family = parseFamily(new TextDecoder().decode(await read(FAMILY_PROBE)));
    const nonce = newNonce();
    const named = host.runtime && (family === "posix" ? SSH_RUNTIME_POSIX : SSH_RUNTIME_WIN32).test(host.runtime) ? host.runtime : undefined;
    const flavor = family === "posix" ? "posix" : "win32";
    let info;
    try { info = parseProbe(await read(family === "posix" ? probeCommand(nonce, named) : probeCommandWindows(family, nonce, named)), nonce, flavor); }
    catch { return { reason: "helper_failed" }; }
    const pa = platformOf(info, family, named, host.shell);
    if (!pa.ok) return { reason: pa.reason, ...(pa.params ? { params: pa.params } : {}) };
    // T15: the host is this server (a name check cannot see every alias; the machine-id can)
    if (!allowSelf && pa.platform.os === "linux" && info.machineId && self && info.machineId === self) return { reason: "remote_is_server" };
    // the same alias now names another kind of machine (§4.1): the server's path strings would be read the wrong way
    const before = host.platform?.flavor;
    if (before && before !== pa.platform.flavor && o.projects.listAll().some((p) => p.host === hostId)) return { reason: "config_changed" };
    const h: HelperHost = {
      open, family, runtime: pa.platform.runtime, bundle: await bundle(), serverId: o.hosts.server(), host: hostId,
      sftp: { tmpDir: t.runDir, run: (b) => t.sftp(hostId, b) },
    };
    try { await ensureHelper(h); } catch (e) {
      const c = codeOf(e);
      o.log(`[ssh ${nameOf(hostId)}] the helper could not be installed: ${errLine(e, 200)}`);
      return { reason: c === "ssh_sftp_unavailable" ? "sftp_unavailable" : "helper_failed" };
    }
    let captured: { env: Record<string, string>; source: HostInfo["envSource"] };
    try { captured = await captureEnv(h); } catch {
      o.log(`[ssh ${nameOf(hostId)}] the login environment could not be read: a minimal one is used`);
      captured = { env: { HOME: pa.platform.home, LANG: utf8Locale(pa.platform.os) }, source: "fallback" };
    }
    try {
      const r = await reapRemote(h);
      if (r.killed) o.log(`[ssh ${nameOf(hostId)}] reaped ${r.killed} command(s) a previous connection left`);
    } catch { /* a reap that fails leaves the pidfiles for the next one */ }
    // (Stage 12.3m, D629) the background tasks of a server run that is gone (lost: as a local task's group dies with its
    // server) and those a stop could not reach killed there
    if (family === "posix") {
      const stop = [...(bgPending.get(hostId) ?? [])];
      try {
        const r = await bgSweep(h, stop);
        for (const x of stop) bgPending.get(hostId)?.delete(x);
        if (r.killed) o.log(`[ssh ${nameOf(hostId)}] background: ${r.killed} task(s) of a stopped server, or stopped while the host could not be reached, killed`);
      } catch (e) { o.log(`[ssh ${nameOf(hostId)}] background: the host's tasks could not be swept (${errLine(e, 200)})`); }
    }
    const shellPath = pa.platform.os === "windows" ? pa.shellPath : (info.bash && SSH_RUNTIME_POSIX.test(info.bash) ? info.bash : undefined);
    infos.set(hostId, { family, runtime: pa.platform.runtime.path, platform: pa.platform, ...(shellPath ? { shellPath } : {}), env: captured.env, envSource: captured.source });
    for (const p of o.projects.listAll()) if (p.host === hostId) missing.delete(p.id);
    noHostLook.delete(hostId);
    dropHostPool(hostId);
    if (JSON.stringify(host.platform) !== JSON.stringify(pa.platform)) await o.hosts.setPlatform(hostId, pa.platform).catch(() => undefined);
    // (Stage 10.6r, D527) a macOS host: its login keychain on this connection (one short channel; never fails the host).
    // (Stage 10.6v, D529, F1) only a host first seen as macOS (its pin: `uname` is the account's to change)
    if (pa.platform.os === "darwin") {
      const pin = o.hosts.get(hostId)?.osPin;
      if (pin === "darwin") await keychain.probe(hostId, master, pa.platform.home, open);
      else o.log(`[ssh ${nameOf(hostId)}] says it is macOS but was first seen as ${pin ?? "unknown"}: its keychain is not used until the owner confirms the change ([Edit])`);
    }
    bgHosts.get(hostId)?.poke(); // (Stage 12.3m) its tasks' watch opened again now
    o.log(`[ssh ${nameOf(hostId)}] helper ready (${pa.platform.os} ${pa.platform.arch}, ${pa.platform.runtime.kind} ${pa.platform.runtime.version}${captured.source === "login" ? "" : ", no login environment"})`);
  });

  // ---- an idle fs helper of another project of the host gives its channel back (§5.4) ----------------------------
  // (Stage 10.8l, SR9 O2) the host's own look helper first: background work, started again without a backoff
  t.setReclaim(async (hostId) => {
    if (hostPools.get(hostId)?.dropIdle()) return true;
    for (const e of pools.values()) if (e.hostId === hostId && e.pool._dropIdle()) return true;
    return false;
  });

  // ---- the server user's public key into the host's authorized_keys (§6.10) ---------------------------------------
  t.setKeyInstaller(async ({ hostId, open, line }) => {
    const i = infos.get(hostId);
    if (!i) throw refuse(SshError, "key_install_failed", "the host's helper is not ready");
    try { await authorizeRemote({ open, family: i.family, runtime: i.platform.runtime, bundle: await bundle(), serverId: o.hosts.server(), host: hostId }, line); }
    catch (e) {
      if (e instanceof HelperError && e.code === "admin_authorized_keys") throw refuse(SshError, "admin_authorized_keys", e.message);
      throw refuse(SshError, "key_install_failed", errLine(e, 300));
    }
  });

  /** The host ready (its master up and probed) and what its probe found; throws the host's refusal. */
  const ready = async (hostId: string, interactive: boolean): Promise<HostInfo> => {
    await t.ready(hostId, { interactive });
    const i = infos.get(hostId);
    if (!i) throw reasonError("helper_failed");
    return i;
  };
  const helperHost = async (hostId: string, interactive: boolean): Promise<{ h: HelperHost; i: HostInfo }> => {
    const i = await ready(hostId, interactive);
    const open = (req: SshChannelRequest) => t.channels.open(hostId, { ...req, interactive } as SshChannelRequest);
    return { h: { open, family: i.family, runtime: i.platform.runtime, bundle: await bundle(), serverId: o.hosts.server(), host: hostId }, i };
  };

  /** A project's fs pool: created on first use, its helpers started over non-interactive channels (the caller waited first). */
  const poolOf = (p: Project): Entry => {
    let e = pools.get(p.id);
    if (e && e.root === p.path && e.hostId === p.host && !e.pool.isStopped) return e;
    e?.pool.stop();
    const hostId = p.host!;
    const flavor = (o.hosts.get(hostId)?.platform?.flavor ?? "posix") as "posix" | "win32";
    const spawn = async () => {
      let i: HostInfo;
      try { i = await ready(hostId, false); } catch (x) { throw refuse(HelperStartError, codeOf(x), String((x as any)?.message ?? x)); }
      const open = (req: SshChannelRequest) => t.channels.open(hostId, { ...req, interactive: false } as SshChannelRequest);
      return fsHelperSpawn(open, helperCommand(i.family, i.platform.runtime, (await bundle()).sha12, "fs"), p.path)();
    };
    const pool = remoteFsPool(spawn, p.path, (l) => o.log(`[${p.id}] ${l}`), {}, flavor);
    e = { hostId, root: p.path, pool, flavor };
    pools.set(p.id, e);
    return e;
  };

  function dropHostPool(hostId: string) {
    const e = hostPools.get(hostId);
    if (e) { e.stop(); hostPools.delete(hostId); }
  }
  /**
   * (Stage 10.8l, SR9 O1) A host's own look helper: rootState of a path and nothing else (its pool stays in here).
   * (SR9 S2) A look waits LOOK_MS at most once its helper is there (not the pool's 30 s): rootState is a sync
   * realpath + stat in the helper, so a hung file system above a marked project stops that helper; its timeout kills it
   * and the mark stays (the closed side). One helper (max 1), not two: the looks of a host's marked projects are served
   * in turn, so k hung paths cost k x LOOK_MS (and a start each) per freshen; a second helper would halve that for a rare
   * case at the price of a second channel held from the host's budget while two projects are marked.
   */
  const hostLookHelper = (hostId: string, root: string, flavor: "posix" | "win32"): HostLook => {
    const spawn = async () => {
      let hi: HostInfo;
      try { hi = await ready(hostId, false); } catch (x) { throw refuse(HelperStartError, codeOf(x), String((x as any)?.message ?? x)); }
      const open = (req: SshChannelRequest) => t.channels.open(hostId, { ...req, interactive: false } as SshChannelRequest);
      return fsHelperSpawn(open, helperCommand(hi.family, hi.platform.runtime, (await bundle()).sha12, "fs"), root)();
    };
    const pool = remoteFsPool(spawn, root, (l) => o.log(`[ssh ${nameOf(hostId)}] ${l}`), { max: 1, maxIdle: 1 }, flavor);
    return {
      root,
      look: (path) => pool.call("rootState", [{ path }], undefined, { timeoutMs: LOOK_MS }),
      stop: () => pool.stop(),
      dropIdle: () => pool._dropIdle(),
      get isStopped() { return pool.isStopped; },
    };
  };
  /** The host's own helper (hostPools) stopped once no project of it is marked. */
  const tidyHostPool = (hostId: string) => {
    if (hostPools.has(hostId) && ![...missing.keys()].some((id) => o.projects.get(id)?.host === hostId)) dropHostPool(hostId);
  };
  /**
   * (Stage 10.8a) A marked project's root as a helper's start check sees it (rootState), asked of its host's own helper:
   * "ok" | "project_missing" | "project_replaced"; null when it could not be asked (the mark stays); undefined when the
   * host's own helper cannot be used (its root refused, the host not probed): the caller looks through the project's pool.
   */
  const hostLook = async (p: Project): Promise<string | null | undefined> => {
    const hostId = p.host!, i = infos.get(hostId);
    if (!i || noHostLook.has(hostId)) return undefined;
    const flavor = i.family === "posix" ? "posix" : "win32";
    const root = flavor === "posix" ? "/" : i.platform.home;
    let e = hostPools.get(hostId);
    if (e && (e.root !== root || e.isStopped)) { dropHostPool(hostId); e = undefined; }
    if (!e) { e = hostLookHelper(hostId, root, flavor); hostPools.set(hostId, e); }
    const r = await e.look(p.path);
    if (r?.ok) return r.value;
    const c = r?.error?.code;
    if (c === "project_missing" || c === "project_replaced") {
      o.log(`[ssh ${nameOf(hostId)}] its own helper refused its root (${c}): a marked project's look starts that project's helper`);
      noHostLook.add(hostId);
      dropHostPool(hostId);
      return undefined;
    }
    return null;
  };

  /** The file calls of a project: the host made ready first (a person's request may answer a login question). */
  const fsOf = (p: Project, interactive: boolean): FsCalls => {
    const note = (r: any) => {
      const c = r?.ok === false ? r.error?.code : undefined;
      if (c === "project_missing" || c === "project_replaced") missing.set(p.id, c);
      // (Stage 10.8l, SR9 S1) a mark cleared by a call that worked (a session's tool, no look): the host's own helper
      // stops too once no project of the host is marked
      else if (r?.ok === true && missing.delete(p.id)) tidyHostPool(p.host!);
      return r;
    };
    const pre = async (): Promise<any | undefined> => {
      try { await ready(p.host!, interactive); return undefined; } catch (e: any) {
        return { ok: false, error: { code: codeOf(e), message: `${codeOf(e)}: ${String(e?.message ?? e)}` } };
      }
    };
    return {
      call: (async (m: string, a: unknown[], c?: readonly string[], co?: { timeoutMs?: number }) => (await pre()) ?? note(await poolOf(p).pool.call(m, a, c, co))) as any,
      openReader: (async (path: string, options: unknown, c?: readonly string[]) => (await pre()) ?? note(await poolOf(p).pool.openReader(path, options, c))) as any,
    };
  };
  /** A batch method's failed answer as the error value() throws (an SSH code as SshError). */
  const failure = (r: any): Error => {
    const code = String(r?.error?.code ?? "unknown");
    const msg = String(r?.error?.message ?? "remote file helper error");
    if ((SSH_REASONS as readonly string[]).some((x) => `ssh_${x}` === code) || code === "ssh_busy" || code === "ssh_off" || code === "no_such_host") return refuse(SshError, code as any, msg);
    if (code === "project_missing" || code === "project_replaced") return new BackendError("the project folder is gone");
    return Object.assign(new Error(msg), { code });
  };
  /** A batch method's value, or its failure thrown (an SSH code as SshError). */
  const value = async (fs: FsCalls, m: string, arg: unknown, c?: readonly string[]): Promise<any> => {
    const r = await fs.call(m, [arg], c as any);
    if (r?.ok) return r.value;
    throw failure(r);
  };

  /**
   * (Stage 6.8d) A project's worktreeAdd calls one at a time: each holds one of its fs helpers for its whole length,
   * and two at once would hold both (SSH_LIMITS.fsHelpers.max), every other file call of the project waiting.
   */
  const worktreeTurns = new Map<string, Promise<unknown>>();
  const oneAtATime = <T>(projectId: string, f: () => Promise<T>): Promise<T> => {
    const turn = (worktreeTurns.get(projectId) ?? Promise.resolve()).then(f, f);
    const settled = turn.then(() => undefined, () => undefined);
    worktreeTurns.set(projectId, settled);
    settled.then(() => { if (worktreeTurns.get(projectId) === settled) worktreeTurns.delete(projectId); });
    return turn;
  };
  const backends = new Map<string, { b: RemoteBackend; at: string }>();
  /** (Stage 12.3g, D627) each host's alias folders as its helper last answered them (the write guard's: tmpGuard) */
  const hostAliases = new Map<string, string[]>();
  /** (Stage 12.3g) the sessions told once that their host gave them no TMPDIR */
  const tmpTold = new Set<string>();
  /**
   * (Stage 12.3g, D627) The session_tmp guard's view of a host (src/session-tmp.ts tmpWriteRefusal remote): its system
   * temporary folders by its OS (and its login TMPDIR), its account's home, its alias folders. A Windows host: none.
   */
  const tmpGuard = (hostId: string): RemoteTmpGuard | undefined => {
    const i = infos.get(hostId), pl = i?.platform ?? o.hosts.get(hostId)?.platform;
    if (!pl || pl.flavor === "win32") return undefined;
    const roots = ["/tmp", "/var/tmp", ...(pl.os === "darwin" ? ["/private/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"] : [])];
    const tmpdir = i?.env.TMPDIR?.replace(/\/+$/, "");
    if (tmpdir && tmpdir.startsWith("/") && !tmpdir.includes("\0") && !roots.includes(posix.resolve(tmpdir))) roots.push(posix.resolve(tmpdir));
    return { roots, home: pl.home, aliases: hostAliases.get(hostId) ?? [] };
  };
  /** Where each host has the shipped language servers (Stage 3.9q): "<hostId>:<archive token>" -> the account's home. */
  const lspHomes = new Map<string, Promise<string>>();
  const backend = (p: Project, interactive: boolean): RemoteBackend => {
    const hostId = p.host!;
    const key = `${p.id}\0${interactive ? 1 : 0}`;
    const hit = backends.get(key);
    if (hit && hit.at === `${hostId}\0${p.path}`) return hit.b;
    const root = p.path;
    const fs = fsOf(p, interactive);
    /** one command on the host: the run mode over a channel (short or long by its timeout; a session's long runs counted) */
    const stream = async (argv: readonly string[], opts: RunOptions & { cwds?: readonly string[]; session?: string; window?: any; onOutput?: any }, extraEnv?: Record<string, string>) => {
      const { h, i } = await helperHost(hostId, interactive);
      // (Stage 9.6d) a Windows host's Git bash gets its -c script in the environment (windowsBashParams, pi#12340)
      const params = windowsBashParams(runParams(root, argv, opts, { serverId: h.serverId, host: h.host, env: { ...i.env, ...(extraEnv ?? {}) }, ...(opts.window ? { window: opts.window } : {}) }), i);
      if (opts.signal?.aborted) throw new Error("aborted");
      const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "run"), kind: runKind(params), ...(opts.session ? { session: opts.session } : {}), ...(opts.signal ? { signal: opts.signal } : {}) });
      return { ch, params };
    };
    /** A helper's refusal of a git step (worktreeAdd, worktreeCheck) as run() throws it, the project marked as run() marks it. */
    const refusedError = (refused: { code: string; message: string }): Error => {
      const x = toServerError(refuse(HelperError, refused.code, refused.message));
      if (x instanceof ProjectError && (x.params as any)?.reason) missing.set(p.id, String((x.params as any).reason));
      return x;
    };
    const run = async (argv: readonly string[], opts: RunOptions = {}): Promise<RunResult> => {
      // git with net: false (§6.5): the network cannot be taken away on the host, so git is asked not to use it
      let a = argv, extra: Record<string, string> | undefined;
      if (!opts.net && argv[0] === "git") { a = ["git", ...GIT_REMOTE_ARGS, ...argv.slice(1)]; extra = { ...GIT_REMOTE_ENV }; }
      try {
        const { ch, params } = await stream(a, opts, extra);
        return await runRemote(ch, params, { stdin: opts.stdin, signal: opts.signal });
      } catch (e) {
        // (Stage 11.9p, D597) a session's worktree that is gone: the "!" command's and goal check's sentence
        if (e instanceof HelperError && e.code === "bad_cwd" && opts.cwd !== undefined) {
          const top = worktreeRootOf(root, opts.cwd, b.path);
          if (top && await value(fs, "kind", { path: top, follow: true }).catch(() => undefined) === "missing") throw new Error(worktreeGoneText(top));
        }
        const x = toServerError(e);
        if (x instanceof ProjectError && (x.params as any)?.reason) missing.set(p.id, String((x.params as any).reason));
        throw x;
      }
    };
    // (the tools' exec: the bash tool, the user's own command — the login PATH as it is, Stage 7.1m, D380)
    const exec: RemoteExec = async (argv, eo) => {
      try {
        const { ch, params } = await stream(argv, { cwds: eo.cwds, timeoutMs: eo.timeoutMs, maxBytes: eo.maxBytes, signal: eo.signal, userCommand: true, ...(eo.window ? { window: eo.window } : {}) }, eo.env);
        return await runStream(ch, params, { signal: eo.signal, onOutput: eo.onOutput });
      } catch (e) { throw toServerError(e); }
    };
    const shell = (command: string): string[] => {
      const i = infos.get(hostId), plat = i?.platform ?? o.hosts.get(hostId)?.platform;
      if (plat?.os === "windows") {
        const sh = plat.shell === "bash" || plat.shell === "pwsh" || plat.shell === "powershell" ? plat.shell : "powershell";
        if (!i?.shellPath) throw refuse(SshError, "ssh_helper_failed", "the host's shell is not known yet");
        return windowsShellArgv(sh, i.shellPath, sh === "bash" ? `exec 2>&1\n${command}` : command);
      }
      return [i?.shellPath ?? (plat?.shell === "sh" ? "/bin/sh" : "/bin/bash"), "-c", `exec 2>&1\n${command}`];
    };
    /**
     * A language server on the host (Stage 3.9q, D176): the run mode with a live stdin, no output cap that matters
     * (1 GiB per stream), no timeout that matters (about 24 days); a long channel of no session. kill() asks the helper
     * to kill its process group (cut off after the usual grace); memory() reads the group's tree with ps on the host.
     */
    const spawn = async (argv: readonly string[], so: { cwd?: string; env?: Record<string, string>; userCommand?: boolean } = {}): Promise<LongProc> => {
      const ctl = new AbortController();
      const { ch, params } = await stream(argv, { ...(so.cwd !== undefined ? { cwd: so.cwd } : {}), ...(so.userCommand ? { userCommand: true } : {}), timeoutMs: 2_147_483_647, maxBytes: 1024 * 1024 * 1024, stdin: new Uint8Array(0) }, so.env);
      let io: { write(b: Uint8Array): void; end(): void } | undefined;
      const queued: (Uint8Array | null)[] = [];
      let outC!: ReadableStreamDefaultController<Uint8Array>, errC!: ReadableStreamDefaultController<Uint8Array>;
      const stdout = new ReadableStream<Uint8Array>({ start: (c) => { outC = c; } });
      const stderr = new ReadableStream<Uint8Array>({ start: (c) => { errC = c; } });
      const exited = runStream(ch, params, {
        signal: ctl.signal,
        live: (x) => { io = x; for (const q of queued.splice(0)) { if (q) x.write(q); else x.end(); } },
        onOutput: (st, bytes) => { try { (st === "stdout" ? outC : errC).enqueue(bytes); } catch {} },
      }).then((e) => (ctl.signal.aborted ? null : e.code), () => null).finally(() => { try { outC.close(); } catch {} try { errC.close(); } catch {} });
      return {
        write: (bytes) => { if (io) io.write(bytes); else queued.push(bytes); },
        end: () => { if (io) io.end(); else queued.push(null); },
        stdout, stderr, exited,
        kill: () => ctl.abort(),
        memoryMB: async () => {
          const r = await run(["/bin/sh", "-c", memoryScript(params.serverId, params.host, params.nonce)], { timeoutMs: 10_000 }).catch(() => undefined);
          const kb = r?.code === 0 ? Number(r.stdout.trim()) : NaN;
          return Number.isFinite(kb) && kb > 0 ? Math.round(kb / 1024) : undefined;
        },
      };
    };
    /** The shipped language servers on the host (Stage 3.9q, src/lsp/remote.ts): installed once per archive, then its folder. */
    const lspHost = async () => {
      const i = await ready(hostId, interactive);
      if (i.family !== "posix") throw new Error("language servers need a Linux or macOS host");
      // (Stage 7.4c, D384) a runtime the servers refuse (lspRuntime) is refused before they are sent and installed
      checkLspRuntime(i.platform.runtime);
      const a = lspArchive();
      const key = `${hostId}:${a.sha12}`;
      let p = lspHomes.get(key);
      if (!p) {
        p = (async () => {
          const c = await run(["/bin/sh", "-c", checkScript(a.sha12)], { timeoutMs: 15_000 });
          let out = c.stdout.trim();
          if (!out.startsWith("ok ")) {
            o.log(`lsp: installing the language servers on ${nameOf(hostId)} (${Math.round(a.bytes.length / 1048576)} MiB)`);
            const r = await run(["/bin/sh", "-c", installScript(a.sha12)], { stdin: a.bytes, timeoutMs: 600_000 });
            if (r.code !== 0) throw new Error(`could not install the language servers on the host: ${maskClip((r.stderr || r.stdout).trim(), 300, { end: true, ...(r.truncated || r.code === null ? { cut: "end" as const } : {}) })}`);
            out = r.stdout.trim().split("\n").pop() ?? "";
          }
          if (!out.startsWith("ok /")) throw new Error("the host's home folder is not known");
          return out.slice(3);
        })();
        lspHomes.set(key, p);
        p.catch(() => lspHomes.delete(key));
      }
      // (the runtime's kind and version: src/lsp/servers.ts lspRuntime, Stage 7.2a, D381)
      return { runtime: i.runtime, kind: i.platform.runtime.kind, version: i.platform.runtime.version, bundle: `${await p}/${LSP_REMOTE_DIR}/${a.sha12}` };
    };
    /**
     * A native language server on the host (Stage 3.9s, src/lsp/binaries.ts): the release for the host's OS and CPU,
     * downloaded and checked on this server, uploaded once (gzip on the run mode's stdin, unpacked by the host's gunzip)
     * into ~/.cache/piayn/lsp/bin/<name>-<version>/<target>/; its path there.
     */
    const lspBinary = async (name: BinaryName): Promise<string> => {
      const i = await ready(hostId, interactive);
      if (i.family !== "posix") throw new Error("language servers need a Linux or macOS host");
      const target = targetOf(i.platform.os, i.platform.arch);
      if (!target) throw new Error(`no ${name} build for the host (${i.platform.os} ${i.platform.arch})`);
      const bin = await ensureBinary(name, target);
      const rel = binaryRel(name, bin.version, target);
      const key = `${hostId}:bin:${rel}`;
      let p = lspHomes.get(key);
      if (!p) {
        p = (async () => {
          let out = (await run(["/bin/sh", "-c", hostCheckScript(rel)], { timeoutMs: 15_000 })).stdout.trim();
          if (!out.startsWith("ok ")) {
            o.log(`lsp: installing ${name} on ${nameOf(hostId)} (${target})`);
            const r = await run(["/bin/sh", "-c", hostBinaryScript(rel, name)], { stdin: readFileSync(bin.gz), timeoutMs: 600_000 });
            if (r.code !== 0) throw new Error(`could not install ${name} on the host: ${maskClip((r.stderr || r.stdout).trim(), 300, { end: true, ...(r.truncated || r.code === null ? { cut: "end" as const } : {}) })}`);
            out = r.stdout.trim().split("\n").pop() ?? "";
          }
          if (!out.startsWith("ok /")) throw new Error("the host's home folder is not known");
          return out.slice(3);
        })();
        lspHomes.set(key, p);
        p.catch(() => lspHomes.delete(key));
      }
      return `${await p}/.cache/piayn/lsp/bin/${rel}/${name}`;
    };
    // (Stage 12.3g, D627) the sessions' temporary folders on the host: its helper's tmp method (src/session-tmp.ts
    // hostTmp) with the host's socket room (its OS's; a tests' PIAYN_TMP_PATH_MAX), its login XDG_RUNTIME_DIR and a
    // tests' alias folders (PIAYN_TMP_ALIAS_BASES); what it answers is checked here. A Windows host: nothing.
    const tmpArgs = (op: string, id?: string): HostTmpArgs => {
      const i = infos.get(hostId), pl = i?.platform ?? o.hosts.get(hostId)?.platform;
      const knobMax = Number(stubEnv("PIAYN_TMP_PATH_MAX", env)), knobBases = stubEnv("PIAYN_TMP_ALIAS_BASES", env), xdg = i?.env.XDG_RUNTIME_DIR;
      return {
        op, ...(id !== undefined ? { id } : {}), max: Number.isInteger(knobMax) && knobMax > 0 ? knobMax : pl?.os === "darwin" ? 57 : 61,
        ...(xdg && xdg.startsWith("/") ? { runtimeDir: xdg } : {}), ...(knobBases !== undefined ? { bases: knobBases.split(":").filter((x) => x !== "" && x.startsWith("/")) } : {}),
      };
    };
    const posixHost = () => (o.hosts.get(hostId)?.platform?.flavor ?? "posix") !== "win32";
    const absPath = (v: unknown): v is string => typeof v === "string" && v.startsWith("/") && !v.includes("\0") && v.length < 4096;
    const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0);
    const tmp: HostTmp = {
      env: async (id): Promise<Record<string, string>> => {
        if (!posixHost() || !NUM_ID.test(id)) return {};
        const r = await value(fs, "tmp", tmpArgs("make", id), [root]);
        if (Array.isArray(r?.bases)) hostAliases.set(hostId, r.bases.filter(absPath).slice(0, 4));
        if (absPath(r?.tmpdir)) return { TMPDIR: r.tmpdir, TMP: r.tmpdir, TEMP: r.tmpdir };
        if (!tmpTold.has(`${p.id}\0${id}`)) {
          tmpTold.add(`${p.id}\0${id}`);
          o.log(`[${p.id}] session ${id}: no TMPDIR on ${nameOf(hostId)} (its temporary folder's path is too long for sockets; ${typeof r?.why === "string" ? `no short alias: ${maskClip(r.why, 300)}` : "no short alias fits"})`);
        }
        return {};
      },
      list: async (look) => {
        if (!posixHost()) return { folders: [], more: false };
        const r = await value(fs, "tmp", { ...tmpArgs("list"), ...(look ? { look: { ms: look.ms } } : {}) }, [root]);
        const folders: HostTmpFolder[] = (Array.isArray(r?.folders) ? r.folders : []).filter((x: any) => x && typeof x.id === "string" && NUM_ID.test(x.id)).slice(0, 1000).map((x: any) => ({
          id: x.id, newest: typeof x.newest === "number" && Number.isFinite(x.newest) ? x.newest : null,
          ...(x.look === undefined ? {} : { look: x.look && typeof x.look === "object" ? { bytes: num(x.look.bytes), files: num(x.look.files), modifiedAt: num(x.look.modifiedAt), more: x.look.more === true } : null }),
        }));
        return { folders, more: r?.more === true };
      },
      remove: async (id) => {
        if (!posixHost()) return "done";
        const r = await value(fs, "tmp", tmpArgs("remove", id), [root]);
        return r === "done" ? "done" : { left: maskClip(String(r?.left ?? "not removed"), 300) };
      },
      prune: async () => (posixHost() ? num(await value(fs, "tmp", tmpArgs("prune"), [root])) : 0),
    };
    // (Stage 12.3m, D629) a session's background task on the host: its keeper there, its output through the host's watch
    const bg: RemoteBg = {
      supported: posixHost,
      // (the probe of a master that comes up sweeps; one already up swept at its own start, this run's)
      sweep: async () => { if (posixHost()) await ready(hostId, false).catch(() => undefined); },
      spawn: async (argv, so) => {
        const { i } = await helperHost(hostId, interactive);
        if (i.family !== "posix") throw new Error("background tasks need a Linux or macOS host");
        let w = bgHosts.get(hostId);
        if (!w) { w = new HostBg({ host: async () => (await helperHost(hostId, false)).h, log: (l) => o.log(`[ssh ${nameOf(hostId)}] ${l}`) }); bgHosts.set(hostId, w); }
        try {
          return await bgSpawnRemote(async () => (await helperHost(hostId, false)).h, w, { argv, cwd: so.cwd !== undefined ? [so.cwd] : [], root, env: { ...i.env, ...(so.env ?? {}) }, bytes: so.bytes }, {
            log: (l) => o.log(`[${p.id}] ${l}`),
            pending: (x) => { let s = bgPending.get(hostId); if (!s) bgPending.set(hostId, (s = new Set())); s.add(x); },
          });
        } catch (e) {
          const x = toServerError(e);
          if (x instanceof ProjectError && (x.params as any)?.reason) missing.set(p.id, String((x.params as any).reason));
          throw x;
        }
      },
    };
    const b: RemoteBackend = {
      kind: "ssh", envId: `ssh:${hostId}`, root, remote: { hostId, name: nameOf(hostId) }, tmp, bg,
      // the host's path flavor (Windows: win32), from its stored platform (§4.1: a flavor change latches config_changed)
      get path() { return pathsOf(o.hosts.get(hostId)?.platform?.flavor); },
      fs,
      run,
      locate: async (lo = {}): Promise<Located> => {
        const c = [...new Set([...(lo.cwd !== undefined ? [lo.cwd] : []), root])];
        let cwdReal = root, cwdKind: unknown;
        try {
          if (lo.cwd !== undefined && lo.cwd !== root) {
            const [real, kind] = await Promise.all([value(fs, "confine", { path: lo.cwd }, [root]), value(fs, "kind", { path: lo.cwd, follow: true })]);
            cwdKind = kind;
            if (kind === "dir" && typeof real === "string") cwdReal = real;
          } else await value(fs, "kind", { path: root });
        } catch (e) {
          if (e instanceof BackendError || e instanceof SshError) throw e;
          // (a cwd outside the root: the root, as cwdInside answers)
        }
        // (Stage 11.9p, D597) a session's worktree removed behind its back: not the root instead
        const top = lo.cwd !== undefined && cwdKind === "missing" ? worktreeRootOf(root, lo.cwd, b.path) : undefined;
        if (top && (top === lo.cwd || await value(fs, "kind", { path: top, follow: true }).catch(() => undefined) === "missing")) throw new BackendError(worktreeGoneText(top));
        return { rootReal: root, cwdReal, safe: async (path: string) => value(fs, "confine", { path }, [cwdReal, ...c]) };
      },
      pathKind: async (path, ko = {}): Promise<PathKind> => value(fs, "kind", { path, ...(ko.follow ? { follow: true } : {}) }),
      repoAbove: async () => value(fs, "repoAbove", {}),
      realpath: async (path) => { const r = await fs.call("canonicalPath", [path]); return r?.ok && typeof r.value === "string" ? r.value : undefined; },
      shell,
      spawn,
      lspHost,
      lspBinary,
      batch: {
        copyNew: async (co) => value(fs, "copyNew", co),
        appendExclude: async () => { await value(fs, "appendExclude", {}); },
        countNew: async (cwd, paths) => value(fs, "countNew", { cwd, paths }, [cwd]),
        // (Stage 6.8d, D364) a session's worktree in one call: the host's helper runs the git steps with the login
        // environment run() gives them (src/ssh/remote-worktree.ts); a step's refusal becomes the error run() throws
        worktreeAdd: (wo) => oneAtATime(p.id, async () => {
          const i = await ready(hostId, interactive);
          const r = await fs.call("worktreeAdd", [{ ...wo, env: i.env, serverId: o.hosts.server(), host: hostId }], [root], { timeoutMs: WORKTREE_CALL_MS });
          if (!r?.ok) {
            if (r?.error?.code === "not_supported") return undefined; // (a Windows host: the steps one by one)
            throw failure(r);
          }
          const { refused, ...v } = r.value;
          if (!refused) return v;
          return { ...v, error: refusedError(refused) };
        }),
        // (Stage 6.9a, D368) the steps of a claimed worktreeAdd whose helper died: their pidfiles' nonces start with the
        // claim, so the reap mode kills them alone (the connection's other runs go on)
        stopSteps: async (claim) => {
          const { h } = await helperHost(hostId, interactive);
          const r = await reapRemote(h, claim);
          if (r.killed) o.log(`[${p.id}] killed ${r.killed} worktree step(s) a helper that died left`);
        },
        // (Stage 6.8e) the check's look in one call (src/worktrees.ts checkSupport decides from it; a Windows host's too,
        // Stage 6.9c, D369)
        worktreeCheck: async () => {
          const i = await ready(hostId, interactive);
          const r = await fs.call("worktreeCheck", [{ env: i.env, serverId: o.hosts.server(), host: hostId }], [root]);
          if (!r?.ok) {
            if (r?.error?.code === "not_supported") return undefined; // (a helper that cannot: the calls one by one)
            throw failure(r);
          }
          const { refused, ...v } = r.value;
          return refused ? { ...v, error: refusedError(refused) } : v;
        },
      },
    };
    (b as any).exec = exec;
    backends.set(key, { b, at: `${hostId}\0${p.path}` });
    return b;
  };

  const tilde = (path: string, home: string | undefined, flavor: "posix" | "win32") => {
    if (!home) return path;
    const P = flavor === "win32" ? win32 : posix;
    const same = (a: string, b2: string) => (flavor === "win32" ? a.toLowerCase() === b2.toLowerCase() : a === b2);
    if (same(path, home)) return "~";
    const rel = P.relative(home, path);
    return rel && !rel.startsWith("..") && !P.isAbsolute(rel) ? `~/${rel.split(P.sep).join("/")}` : path;
  };

  /** one RemoteFiles per host (its read cache and last texts); the project's file calls never wait for a login answer */
  const filesOf = new Map<string, RemoteFiles>();
  const hostFiles = (hostId: string): RemoteFiles => {
    let x = filesOf.get(hostId);
    if (!x) {
      x = createRemoteFiles({
        fs: (root) => { const p = o.projects.listAll().find((q) => q.host === hostId && q.path === root); return p ? backend(p, false).fs : { call: async () => ({ ok: false, error: { code: "invalid", message: "no such remote project" } }), openReader: async () => ({ ok: false, error: { code: "invalid", message: "no such remote project" } }) } as any; },
        flavor: () => (o.hosts.get(hostId)?.platform?.flavor ?? "posix") as "posix" | "win32",
        global: () => o.globalCommands?.() ?? { templates: [], skills: [] },
        log: (l) => o.log(l),
        hostName: () => nameOf(hostId),
        ...(o.skillModes ? { modes: o.skillModes } : {}),
      });
      filesOf.set(hostId, x);
    }
    return x;
  };

  /**
   * A row marked project_missing / project_replaced looked at again on the host (Stage 3.9n, 3.9o): the root's own kind
   * (lstat: a folder, not a link) and real path (no component swapped), as the helper's start check (rootState) — a
   * running fs helper checked the root only when it started, so any answer of it is not enough (note() clears the mark
   * on one). The mark goes only when both hold; else it stays (its reason as it was). One at a time (a caller during
   * one gets it), none sooner than `gap` after the last one started. Never a login question (not interactive); the
   * callers checked that the host is ready. Never throws.
   * (Stage 10.8a) Asked of the host's own helper (hostLook: rootState itself, the check the project's next helper
   * makes), so no helper of the project is started for a look; through the project's pool only when that one cannot be used.
   */
  const look = (p: Project, gap: number): Promise<void> => {
    const l = looked.get(p.id), t0 = Date.now();
    if (l?.p) return l.p;
    if (l && t0 - l.at < gap) return Promise.resolve();
    const run = (async () => {
      const was = missing.get(p.id);
      let there = false;
      try {
        const s = await hostLook(p);
        if (s !== undefined) there = s === "ok";
        else {
          const fs = backend(p, false).fs;
          const k = await fs.call("kind", [{ path: p.path }]);
          if (k?.ok && k.value === "dir") {
            const c = await fs.call("canonicalPath", [p.path]);
            there = !!c?.ok && c.value === p.path;
          }
        }
      } catch { /* the mark stays */ }
      if (there) missing.delete(p.id);
      else if (was) missing.set(p.id, was);
      if (missing.has(p.id)) looked.set(p.id, { at: t0 });
      else {
        looked.delete(p.id);
        o.log(`project ${p.id}: its folder on ${nameOf(p.host!)} is there again`);
      }
      tidyHostPool(p.host!);
    })();
    looked.set(p.id, { at: t0, p: run });
    return run;
  };
  const readyMarked = () => o.projects.listAll().filter((p) => p.host && missing.has(p.id) && t.state(p.host)?.state === "ready");

  const remote: SshRemote = {
    get: (p) => backend(p, true),
    backend,
    env: (p, eo) => {
      const hostId = p.host!;
      const b = backend(p, false);
      const plat = o.hosts.get(hostId)?.platform;
      const flavor = (plat?.flavor ?? "posix") as "posix" | "win32";
      return createRemoteEnv({
        hostId, name: nameOf(hostId), root: p.path, ...(eo.cwd !== undefined ? { cwd: eo.cwd } : {}), ...(eo.contextRoot !== undefined ? { contextRoot: eo.contextRoot } : {}),
        flavor, home: infos.get(hostId)?.platform.home ?? plat?.home ?? p.path, fs: b.fs, spillDir: o.spillDir, log: (l) => o.log(`[${p.id}] ${l}`),
        exec: (argv, xo) => (b as any).exec(argv, xo),
        // (Stage 12.3g, D627) the session's temporary folder on the host: its commands' TMPDIR, the prompt's line
        ...(eo.session !== undefined && NUM_ID.test(eo.session) && flavor === "posix" ? { tmp: { dir: posix.join(p.path, ".piayn", "tmp", eo.session), env: () => b.tmp!.env(eo.session!) } } : {}),
        shellArgv: (script) => {
          const i = infos.get(hostId), pl = i?.platform ?? plat;
          if (pl?.os === "windows") {
            const sh = pl.shell === "bash" || pl.shell === "pwsh" || pl.shell === "powershell" ? pl.shell : "powershell";
            if (!i?.shellPath) throw new Error("the host's shell is not known yet");
            return windowsShellArgv(sh, i.shellPath, script);
          }
          return [i?.shellPath ?? (pl?.shell === "sh" ? "/bin/sh" : "/bin/bash"), "-c", script];
        },
      });
    },
    release: (id) => {
      const e = pools.get(id);
      if (e) { e.pool.stop(); pools.delete(id); }
      const hostId = o.projects.get(id)?.host;
      missing.delete(id);
      looked.delete(id);
      for (const k of [...backends.keys()]) if (k.startsWith(`${id}\0`)) backends.delete(k);
      if (hostId) tidyHostPool(hostId); else for (const h of [...hostPools.keys()]) tidyHostPool(h);
    },
    check: (p) => {
      const hostId = p.host!;
      if (!o.enabled()) return { available: false, reason: "ssh_off" };
      if (!o.hosts.get(hostId)) return { available: false, reason: "ssh_no_host" };
      const s = t.state(hostId);
      if (!s) return { available: false, reason: "ssh_no_host" };
      if (s.state === "off") return { available: false, reason: "ssh_off" };
      if (s.state === "latched" || (s.state === "failed" && Date.now() < (s.retryAt ?? 0))) return { available: false, reason: `ssh_${s.reason as SshReason}` };
      const m = missing.get(p.id);
      if (m && s.state === "ready") void look(p, MISSING_RECHECK_MS); // (this check still refuses: the next sees the answer)
      return m ? { available: false, reason: m } : { available: true };
    },
    shown: (p) => {
      const s = o.enabled() && o.hosts.get(p.host!) ? t.state(p.host!) : undefined;
      return s?.state === "failed" ? { available: false, reason: `ssh_${s.reason as SshReason}`, retry: true } : remote.check(p);
    },
    retry: async (p) => {
      if (!o.enabled() || t.state(p.host!)?.state !== "failed") return;
      // (its refusal, resolve_rate too, is the check's after it: the host stays failed)
      try { await t.connect(p.host!, { interactive: true }); } catch {}
    },
    freshen: async () => { if (missing.size) await Promise.all(readyMarked().map((p) => look(p, MISSING_FRESHEN_MS))); },
    hostName: nameOf,
    display: (p) => {
      const h = o.hosts.get(p.host!);
      const flavor = (h?.platform?.flavor ?? "posix") as "posix" | "win32";
      return `${h?.name ?? p.host}:${tilde(p.path, h?.platform?.home, flavor)}`;
    },
    browse: async (hostId, op, path, hidden = false) => {
      const { h } = await helperHost(hostId, true);
      try { return await browseRemote(h, op, path, hidden); } catch (e) { throw toServerError(e); }
    },
    keychain,
    forgetHost: (hostId) => {
      keychain.forget(hostId);
      infos.delete(hostId);
      filesOf.delete(hostId);
      noHostLook.delete(hostId);
      dropHostPool(hostId);
      bgHosts.get(hostId)?.stop();
      bgHosts.delete(hostId);
      for (const [id, e] of [...pools]) if (e.hostId === hostId) { e.pool.stop(); pools.delete(id); }
      for (const [k, v] of [...backends]) if (v.at.startsWith(`${hostId}\0`)) backends.delete(k);
    },
    reapHost: async (hostId) => {
      if (t.state(hostId)?.state !== "ready" || !infos.has(hostId)) return;
      try {
        const r = await reapRemote((await helperHost(hostId, false)).h, undefined, { drop: true });
        if (r.killed) o.log(`[ssh ${nameOf(hostId)}] reaped ${r.killed} command(s) its connections left`);
      } catch (e) { o.log(`[ssh ${nameOf(hostId)}] what its connections left could not be reaped (${errLine(e, 200)})`); }
    },
    info: (hostId) => infos.get(hostId),
    mcpHost: (hostId, mo = {}) => {
      const at = () => helperHost(hostId, mo.interactive === true);
      return {
        info: async () => (await at()).i,
        // (Stage 7.6h) a Windows host's login environment spells it Path (any spelling: node's first in sort order)
        which: async (names) => { const { h, i } = await at(); return mcpWhich(h, names, envPath(i.env, i.family !== "posix", "")!); },
        pin: (async (paths: readonly string[], po?: { optional: true }) => (po?.optional ? mcpPin((await at()).h, paths, po) : mcpPin((await at()).h, paths))) as McpHost["pin"],
        resolve: async (name) => mcpResolve((await at()).h, name),
        prep: async (id) => {
          const { h, i } = await at();
          const r = await mcpPrep(h, id);
          // (its folders are below the home it names: on posix that is the home the probe found)
          if (i.family === "posix" && r.home !== i.platform.home) throw refuse(HelperError, "ssh_helper_failed", "remote helper: a prep answer of another home");
          return r;
        },
        spawn: async (input, so) => mcpStart((await at()).h, input, so),
        reach: async (ip, port) => mcpReach((await at()).h, ip, port),
        relay: async (ip, port, sock) => mcpRelay((await at()).h, ip, port, sock, { log: (l) => o.log(`[ssh ${nameOf(hostId)}] ${l}`) }),
        reap: async (nonce) => {
          if (!/^[0-9a-f]{32}$/.test(nonce)) throw new Error("invalid nonce");
          return reapRemote((await at()).h, nonce);
        },
        tidy: async (p) => {
          if (t.state(hostId)?.state !== "ready" || !infos.has(hostId)) return undefined;
          return mcpTidy((await at()).h, p);
        },
        homeId: () => o.hosts.server(),
        containers: async (p, co) => {
          if (co?.connected && (t.state(hostId)?.state !== "ready" || !infos.has(hostId))) return undefined;
          return mcpContainers((await at()).h, p);
        },
      };
    },
    prompt: (p) => {
      const hostId = p.host!;
      const f = hostFiles(hostId);
      return {
        hostId,
        section: () => sshHostSection(nameOf(hostId), o.hosts.get(hostId)?.platform),
        context: (cwd, root, top) => f.context(cwd, root, top),
        skills: (cwd, root, top) => f.skillsSection(cwd, root, top, p.id),
        commands: (cwd, root, top) => f.commands(cwd, root, top, p.id),
        system: (root) => f.system(root),
        tmp: () => tmpGuard(hostId), // (Stage 12.3g, D627) the session_tmp guard on this host
      };
    },
    systemFile: (p, kind) => {
      const name = SYSTEM_FILE_NAMES[kind];
      const P = (o.hosts.get(p.host!)?.platform?.flavor ?? "posix") === "win32" ? win32 : posix;
      // (the helper's answer: {state, bytes {__b64}, version} or {refused}; anything else: none there)
      const raw = (v: any): RawFile | SaveRefused => {
        if (v?.refused) return { refused: v.refused === "changed" || v.refused === "not_regular" ? v.refused : "io", ...(typeof v.detail === "string" ? { detail: v.detail.slice(0, 80) } : {}) };
        if (v?.state === "file") return { state: "file", raw: Buffer.from(String(v.bytes?.__b64 ?? ""), "base64"), version: String(v.version ?? "") };
        return v?.state === "not_regular" ? { state: "not_regular" } : { state: "none" };
      };
      const call = async (arg: object) => raw(await value(backend(p, true).fs, "systemFile", { ...arg, name }));
      return {
        path: P.join(p.path, PROJECT_SYSTEM_DIR, name),
        read: async () => (await call({ op: "read" })) as RawFile,
        save: (text, version) => call({ op: "save", text, version }),
      };
    },
    stop: () => { for (const w of bgHosts.values()) w.stop(); bgHosts.clear(); keychain.close(); for (const e of pools.values()) e.pool.stop(); pools.clear(); for (const e of hostPools.values()) e.stop(); hostPools.clear(); backends.clear(); },
  };
  return remote;
}
