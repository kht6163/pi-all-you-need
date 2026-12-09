/**
 * MCP routes (Stage 3.7b, D134-D136; docs/mcp-design.md §2.9, docs/mcp.md): Settings > MCP's API, the confirm-dialog
 * approval and the acceptance of an outside change (both auth modes), project cleanup, the config files' watch and
 * `event: mcp`. Registered by src/server.ts with route (one tree); the front checks (Host, peer, Origin, 415, 413, auth)
 * run ahead of it unchanged. The only writer of MCP config: no agent tool, no CLI and no project file writes it.
 *
 * Routes (all JSON; refusals {error, code, params?} with MCP_ERRORS's status; every answer goes through maskDeep and
 * carries no secret value, URL path or query, pid or resolved path but the approve spec's and the runtimes'):
 * - GET  /api/mcp[?project=<pid> | ?host=<hostId>] -> {enabled, auth, fileProblem?, configChanged?, limits, rev, boot,
 *        runtimes, runtimeSet?, servers: McpView[], effective?, ssh, hosts?} (Stage 10.7a, D531: runtimeSet = the runtime
 *        paths set in Settings and how many approved servers hold each); (a project's view: the global servers, (wave 7.6) its SSH
 *        host's when it is a remote project, and that project's, each with `effective`; a host's view: the global
 *        servers and the host's; `hosts` while the ssh switch is on).
 * - POST /api/mcp {name, scope, projectId?, hostId?, transport, stdio? | http?, limits?, tools?, unattended?, instructions?,
 *        maskPatterns?, protocol? ("auto" | "2026-07-28", Stage 9.6f)} -> 201 {ok, server, rev}: disabled, unapproved; stdio.resolved computed here. stdio.launch is a
 *        LaunchSpec, or stdio.line one command line (parsed as import does). (wave 7.6, D392) scope "host" with hostId, or
 *        "project" of a remote project: the server runs on that SSH host (`remote`, filled here).
 * - POST /api/mcp/<id> {...fields, rev?} -> {ok, server, rev}: an edit (409 mcp_changed for another rev, 400
 *        mcp_immutable {field} for scope / projectId / transport). Secrets: {name, secret: true, value?}: a string sets,
 *        null clears, absent keeps. DELETE /api/mcp/<id> -> {ok, rev}: stopped, its secrets, files and "off" marks gone.
 * - POST /api/mcp/<id>/enable {on} (installs nothing; Stage 3.7u: on, with the switch on and the config state ok, starts
 *        it once in the background to list its tools — manager.autoList — and the idle stop ends it), /project
 *        {projectId, on} (a global server on or off in one project, (wave 7.6, D393) or a host's in one remote project on
 *        that host — 400 mcp_not_here elsewhere; Stage 3.7z: on where it was off, the same auto-list).
 *        (Stage 3.7z) The switch turned on lists every server that is on, runnable and never listed (no tools cache).
 * - GET  /api/mcp/<id>/approve -> {hash, spec, notes}; POST {hash} approves (409 mcp_approval_stale when it is not the
 *        current hash, 409 mcp_config_changed while an outside change waits; Stage 3.7u: then the auto-list as enable's),
 *        POST {hash: null} revokes (stops it).
 * - POST /api/mcp/latest {kind: npm | pypi, package} -> {ok, latest} (Stage 3.7r: a package not saved yet; check's gate).
 * - POST /api/mcp/<id>/install (202; 409 mcp_needs_approval first), /check, /update {version}, /reinstall, /trust
 *        (install.seq + 1: approve again), /test, /start, /stop, /restart, /tools/ack {names}; GET /api/mcp/<id>/log.
 *        (Stage 7.7e, D407) A docker server of an SSH host: its docker CLI found there at a save (`which`, then where
 *        the host's OS puts it), pinned at the approval, its image installed there (pull, the repo digest); /reinstall
 *        drops that image pin, /trust keeps it (a new approval pins the CLI again).
 * - POST /api/mcp/import {text, scope, projectId?, apply, pick?, values?} (values[<text's name>]: {env?, headers?, bearer?,
 *        version?, name?} — name: created under it, Stage 3.7r), /api/mcp/ack {at}, /api/mcp/runtimes {node|uv|docker:
 *        path|null, rescan?, dry?, rev?} -> {ok, runtimes, changed: ids, rev} (Stage 10.8f: dry -> {ok, dry, changed, names, rev}: the
 *        approved servers that save would leave needing approval, nothing written) (Stage 10.7a, D531: a path set, changed or cleared takes
 *        the approval of every approved server that runs it — named in `changed` and the log; Stage 10.8n: `changed` is those
 *        only, the dry run's count; a save with the dry run's `rev` is refused 409 mcp_changed once the config changed since).
 * Logs name ids, names, scopes and what changed (launch / secrets / toggle / filters), never values or arguments.
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { errLine, maskDeep } from "../mask.ts";
import {
  applySecrets, approvalNeeded, approvalRuntimes, approvalSpec, buildServer, canonicalJson, effectiveServers, isApproved, launchHash, McpRefused,
  refuse, resolvedFor, resolveRuntime, runtimeFound, RUNTIME_NAMES, statusRefusal, packagePinned, versionOk, type ValidateCtx,
} from "../mcp/config.ts";
import { dockerProgram } from "../mcp/docker-paths.ts";
import { McpStore } from "../mcp/store.ts";
import { installFile, mcpPaths, readInstall, warningsOf } from "../mcp/host.ts";
import { classifyEnv, launchDisplay, parseImport, previewOf, type ImportCandidate } from "../mcp/import.ts";
import { carryRemoteImage, pinnedOf, remoteDockerResolved, remotePinPaths, remoteRuntimeNames, runtimeOf, sshRefusal, windowsResolved, writeRemotePin } from "../mcp/remote-env.ts";
import { dockerPinOf, remoteDockerEnv, type DockerPin } from "../mcp/remote-docker.ts";
import { createRemoteTidy, type RemoteTidy } from "../mcp/remote-tidy.ts";
import { resolvedOnHost, runtimesOnHost } from "../mcp/remote-runtimes.ts";
import { dockerOnly } from "../mcp/install.ts";
import { newNonce } from "../mcp/procs.ts";
import { writeFileAtomic } from "../home.ts";
import { installLineClient, parseLaunch, refuseInstallLine } from "../mcp/launch.ts";
import { MCP_EXTENSION, type McpManagerImpl } from "../mcp/manager.ts";
import { MCP_ERRORS, MCP_ID, MCP_LIMITS, MCP_MODERN, type ApprovalCtx, type LaunchSpec, type McpEvent, type McpHostView, type McpListResponse, type McpNet, type McpRemote, type McpServer, type McpView, type ResolvedPaths } from "../mcp/types.ts";
import type { SshFeature } from "./ssh.ts";
import { sshHttpDeps, type SshHttpFeature } from "../mcp/ssh-http-deps.ts";
import type { LookupFn } from "../addresses.ts";
import { PROJECT_ID, type ProjectStore } from "../projects.ts";
import type { ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { refusalBody } from "../refusal.ts";
import { HEX64 } from "../ids.ts";

export { McpRefused } from "../mcp/config.ts";

export type McpRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  paths: { root: string; data: string; run: string; logs: string };
  extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">;
  projects: Pick<ProjectStore, "get" | "list" | "knownIds" | "onRemoved" | "unreadable"> & Partial<Pick<ProjectStore, "listAll">>;
  auth: "off" | "token";
  manager: McpManagerImpl;
  /** Sends `data` as `event: <ev>` on every open SSE stream (src/server.ts streams). */
  notify?: (data: string, ev: string) => void;
  /** The environment runtimes are looked up in (PIAYN_MCP_<NAME>, PATH); process.env by default. */
  env?: Record<string, string | undefined>;
  /** (Stage 3.7j, tests) The name lookup of classifyTarget at a save (the system resolver by default). */
  lookup?: LookupFn;
  /**
   * (wave 7.6) The SSH feature (src/server.ts registers it after these routes: a getter, read from the next microtask
   * on); absent (tests): no SSH host, and every server of one is ssh_off or no_host.
   */
  ssh?: () => {
    hosts: Pick<SshFeature["hosts"], "list" | "get" | "knownIds" | "unreadable">;
    transport: Pick<SshFeature["transport"], "state"> & Partial<SshHttpFeature["transport"]> & Partial<Pick<SshFeature["transport"], "onState">>;
    onHostRemoved: SshFeature["onHostRemoved"];
    /** (Stage 10.7a, D531) after the owner edited a host (its runtime: the approvals of its servers); absent in older fakes */
    onHostEdited?: SshFeature["onHostEdited"];
    /** (Stage 10.8n) the owner's edit asked first (POST /api/ssh/hosts/<id> {…, dry: true}); absent in older fakes */
    onHostEditDry?: SshFeature["onHostEditDry"];
    /** (Stage 7.7c) before a connected host is removed (absent in tests' fakes) */
    onHostRemoving?: SshFeature["onHostRemoving"];
    /**
     * (Stage 7.6e, 7.6d) the host's MCP side (src/ssh/remote.ts mcpHost): the ssh-http kind's resolve, reach and (7.6i)
     * relay, a save's class; the ssh-stdio kind's runs, `which` at a save and the pin at an approval
     */
    remote?: Pick<SshFeature["remote"], "mcpHost">;
  } | undefined;
};
/** The ssh switch's id (src/features/ssh.ts SSH_EXTENSION; not imported: that module loads the whole SSH side). */
const SSH_SWITCH = "ssh";
const HOST_ID = /^h[a-z0-9]{10}$/;

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/;

/** Registers /api/mcp, the project cleanup, the watch and `event: mcp`; returns the store (tests, the manager has it too). */
export function registerMcpRoutes({ route, json, log, paths, extensions, projects, auth, manager, notify, env = process.env, lookup, ssh }: McpRouteDeps): McpStore {
  // (Stage 10.7a, D531) an SSH host's runtime its owner set: in the approval of its servers (hostOf, once the SSH side is there)
  let hostRuntime: (id: string) => string | undefined = () => undefined;
  const store = new McpStore({ data: paths.data, log: (l) => log(l), protectedPaths: () => [...projects.list().map((p) => p.path), paths.root], hostRuntime: (id) => hostRuntime(id) });
  store.load();
  store.watch();
  /**
   * (Stage 10.7a, D531) The upgrade's mark of approvals an older piayn recorded (McpStore.markApprovals: every one, once),
   * logged; (Stage 10.7g, SR5b O2) then those that still hold on a hash from before 10.7a (legacy "bare" / "older": the
   * count that has to reach 0 before those rules go, src/mcp/config.ts isApproved).
   */
  const markApprovals = (which: (s: McpServer) => boolean, what: string) => {
    try {
      const ids = store.markApprovals(which);
      if (ids.length) log(`mcp: ${ids.length} approval(s) recorded before 10.7a now cover ${what} as set now (${ids.join(", ")})`);
    } catch (e) { log(`mcp: the approvals recorded before 10.7a could not be marked (${e instanceof McpRefused ? e.code : String(e)})`); }
    const old = store.legacyApprovals(which);
    if (old.length) log(`mcp: ${old.length} approval(s) still hold on a hash from before 10.7a (${old.join(", ")}); a new approval of each ends it`);
  };
  markApprovals((s) => !s.remote, "Settings > MCP's runtime paths");
  /**
   * (Stage 10.7a, D531) The approved servers among `servers` that a change took out of their approval: approved as they
   * were under `before`, not as `after` has them under `ctx`. (Stage 10.8n, SR10 S1) The one count of the runtime save, its
   * dry run and an SSH host's edit (and its dry run): a server never approved is never in it, whatever moved.
   */
  const lostBy = (servers: readonly McpServer[], before: ApprovalCtx, ctx: ApprovalCtx, after: (s: McpServer) => McpServer | undefined = (s) => s): McpServer[] => {
    const held = (s: McpServer | undefined, c: ApprovalCtx): boolean => !!s && approvalNeeded(s) && isApproved(s, c);
    return servers.filter((s) => held(s, before) && !held(after(s), ctx));
  };
  /** (Stage 10.7a, D531) lostBy after a write: each server as the store has it now, under the store's context now (ids). */
  const unapproved = (servers: readonly McpServer[], before: ApprovalCtx): string[] =>
    lostBy(servers, before, store.approvalCtx(), (s) => store.get(s.id)).map((s) => s.id);
  const mp = mcpPaths(paths);
  const enabled = () => extensions.isEnabled(MCP_EXTENSION);
  // (wave 7.6) the SSH side: the switch, the hosts (a host's name for views, the prompt and the approval notes), and a
  // removed host's servers (D403: they go with it; at startup those of hosts removed meanwhile, never while the host
  // list is unreadable)
  const sshOn = () => extensions.isEnabled(SSH_SWITCH);
  let sshF: ReturnType<NonNullable<McpRouteDeps["ssh"]>>;
  /** (Stage 7.7b, D406) what deleted servers of a host left there (src/mcp/remote-tidy.ts) */
  let tidy: RemoteTidy | undefined;
  const sshFeature = () => {
    if (sshF || !ssh) return sshF;
    try { sshF = ssh(); } catch { return undefined; } // (still being registered)
    if (!sshF) return undefined;
    const f = sshF;
    hostRuntime = (id) => f.hosts.get(id)?.runtime;
    markApprovals((s) => !!s.remote, "their SSH host's runtime");
    // (Stage 10.7a, D531) the owner set, changed or cleared a host's runtime: its servers' approvals no longer hold
    f.onHostEdited?.((hid, before) => {
      const was = store.approvalCtx();
      const ids = unapproved(store.list().filter((s) => s.remote?.hostId === hid), { ...was, hostRuntime: (id) => (id === hid ? before.runtime : was.hostRuntime(id)) });
      if (ids.length) log(`mcp: SSH host ${hid}'s runtime changed; ${ids.length} server(s) need a new approval (${ids.join(", ")})`);
      return ids;
    });
    // (Stage 10.8n, SR10 O3) the owner's edit asked first (dry): the servers it would take, nothing written or logged
    f.onHostEditDry?.((hid, after) => {
      const now = store.approvalCtx();
      return lostBy(store.list().filter((s) => s.remote?.hostId === hid), now, { ...now, hostRuntime: (id) => (id === hid ? after.runtime : now.hostRuntime(id)) })
        .map((s) => ({ id: s.id, name: s.name }));
    });
    tidy = createRemoteTidy({
      servers: () => store.list(),
      // (both switches on: a host that never had an MCP server gets no mcp channel while MCP is off)
      connected: (hid) => enabled() && sshOn() && f.transport.state(hid)?.state === "ready",
      usable: () => !store.problem && !store.configChanged,
      stale: (hid) => manager.status().some((i) => i.stale && store.get(i.id)?.remote?.hostId === hid),
      stopHost: async (hid) => { await Promise.allSettled(store.list().filter((s) => s.remote?.hostId === hid).map((s) => manager.stop(s.id))); },
      tidy: async (hid, p) => {
        const mh = f.remote?.mcpHost(hid, { interactive: false });
        return typeof mh?.tidy === "function" ? mh.tidy(p) : undefined;
      },
      // (Stage 7.7e, D407) the host's docker servers' CLI pins, and the helper's sweep of its containers by each
      dockers: (hid) => dockerPinsOf(store.list().filter((s) => s.remote?.hostId === hid)),
      containers: async (hid, pins) => {
        const mh = f.remote?.mcpHost(hid, { interactive: false });
        // (both switches on, the host connected: a host removed with MCP off runs no docker there)
        if (!enabled() || !sshOn() || typeof mh?.containers !== "function" || f.transport.state(hid)?.state !== "ready") return undefined;
        const info = await mh.info();
        const prep = await mh.prep();
        const win = info.platform?.os === "windows";
        const removed: string[] = [], retry: string[] = [];
        for (const was of pins) {
          try {
            // (Stage 10.5v, D522) that docker as it is now (an update since the approval: its file now), never a stale pin
            const got = (await mh.pin([was.path], { optional: true }))[0];
            if (!got) continue;
            // (Stage 10.5x, SR5b O3) docker's own program, as a save requires (remoteDockerResolved): another file put at the
            // recorded path since is not run
            if (!dockerProgram(got.real, win)) { log(`mcp: SSH host ${hid}: ${was.path.slice(0, 200)} is not docker's own program now; its containers' sweep skipped`); continue; }
            const pin: DockerPin = { path: was.path, real: got.real, sha256: got.sha256, identity: got.identity };
            const r = await mh.containers({ docker: pin, env: remoteDockerEnv({ server: dockerOnly(pin.path), login: info.env, prep, nonce: newNonce(), win }), keep: [] }, { connected: true });
            if (!r) return undefined;
            removed.push(...r.removed);
          } catch (e) {
            const code = sshRefusal(e, "docker").code;
            if (code !== "mcp_pin_changed") retry.push(was.real);
            log(`mcp: SSH host ${hid}: the sweep of its containers by ${was.path.slice(0, 200)} failed (${code})`);
          }
        }
        return { removed, retry };
      },
      log: (l) => log(l),
    });
    f.transport.onState?.((st) => { if (st.state === "ready") tidy!.connected(st.id); });
    store.onChange(() => tidy?.retry()); // (the config usable again: what it held back)
    // every host once (what was deleted while this server was down, or by an older piayn): at its first connection
    if (!f.hosts.unreadable) for (const hid of f.hosts.knownIds()) tidy.mark(hid);
    // (Stage 7.7c, D406) a connected host being removed: its servers stopped, then MCP's whole folder there (its servers
    // go with the host right after, D403); a host not connected keeps it (never connected for this), and so does one
    // whose MCP config cannot be trusted now (its servers stay then too: removeHost refuses the write)
    f.onHostRemoving?.((hid) => tidy!.hostGoing(hid));
    sshF.onHostRemoved((hid) => {
      tidy?.forget(hid);
      try {
        const ids = store.removeHost(hid);
        dropServers(ids);
        if (ids.length) log(`ssh host ${hid}: its MCP servers were removed (${ids.join(", ")})`);
      } catch (e) {
        if (e instanceof McpRefused) log(`ssh host ${hid}: its MCP servers stay until the MCP config can be written (${e.code})`);
        else throw e;
      }
    });
    if (!sshF.hosts.unreadable) {
      // (a row the host list skipped keeps its servers: fixing the row brings the host back)
      const gone = store.sweepHosts(new Set(sshF.hosts.knownIds()));
      dropServers(gone);
      if (gone.length) log(`mcp: removed ${gone.length} server(s) of SSH hosts that are gone (${gone.join(", ")})`);
    }
    return sshF;
  };
  queueMicrotask(() => {
    try { sshFeature(); } catch (e) { log(`mcp: the SSH hosts' servers could not be checked (${e instanceof Error ? e.message : String(e)})`); }
  });
  const hostOf = (id: string) => sshFeature()?.hosts.get(id);
  const hostViews = (): McpHostView[] => (sshFeature()?.hosts.list() ?? []).map((h) => {
    const st = sshF!.transport.state(h.id);
    return { id: h.id, name: h.name, dest: h.dest, os: h.platform?.os ?? null, state: st?.state ?? "off", ...(st?.reason ? { reason: st.reason } : {}) };
  });
  /** (Stage 7.6d) A host's MCP side (a person waits for it: `interactive`); undefined without the SSH feature. */
  const mcpHostOf = (hid: string, o: { interactive: boolean }) => sshFeature()?.remote?.mcpHost(hid, o);
  manager.attach({ store, enabled, hosts: {
    sshOn,
    get: (id) => { const h = hostOf(id); return h ? { name: h.name, ...(h.platform?.os ? { os: h.platform.os } : {}) } : undefined; },
    side: (hostId, person) => {
      const f = sshFeature();
      if (!f || !sshOn() || typeof f.remote?.mcpHost !== "function") return undefined;
      const full = f as typeof f & SshHttpFeature;
      return {
        // (Stage 7.6d) the ssh-stdio kind's: the host's mcp mode (a person's start may answer a login question)
        stdio: () => f.remote!.mcpHost(hostId, { interactive: person }),
        ...(f.transport.forward && f.transport.socketFor ? { http: () => sshHttpDeps(full, hostId, person) } : {}),
      };
    },
  }, projects: {
    // (wave 7.6, D391) a remote project too, with its host: its sessions get this computer's global servers (Stage
    // 3.9b3's Q6 left it out, and with it the global servers)
    get: (id) => { const p = projects.get(id); return p ? { id: p.id, path: p.path, ...(p.host ? { host: p.host } : {}) } : undefined; },
    // every project's id (the agent's MCP tools sync each at the attach), the remote ones too
    ids: () => (projects.listAll?.() ?? projects.list()).map((p) => p.id),
    // (Stage 3.7j) the in-memory list: the projects the agent_writable_file warning reads (never projects.json; Stage 6.5k:
    // no guard compares them) and the ids the agent's MCP tools sync once the store is here (a run resumed after a restart)
    list: () => projects.list().map((p) => ({ id: p.id, path: p.path, name: p.name })),
  } });

  // event: mcp {rev, boot, config, instances, install} on every open stream (ids, states and codes only)
  const send = (config: boolean) => {
    const ev: McpEvent = {
      rev: store.rev(), boot: store.boot, config,
      instances: manager.status().map((i) => ({ id: i.id, project: i.project, state: i.state, tools: i.tools, error: i.error?.code ?? null, ...(i.retryInSec !== undefined ? { retryInSec: i.retryInSec } : {}), ...(i.closed ? { closed: true as const } : {}) })),
      install: manager.installs(),
    };
    notify?.(JSON.stringify(ev), "mcp");
  };
  store.onChange((config) => send(config));
  manager.onChange(() => send(false));
  // the switch off stops every instance; (Stage 3.7z, user decision 2026-10-23) turned on (off before: a repeat of "on"
  // lists nothing), every server that is on, can run (config state ok) and was never listed (no tools cache) lists its
  // tools once through manager.autoList, one server after another (a server listed before keeps its cache and is not
  // started; the 8-instance cap's least recently used idle stop makes room); the switch's answer does not wait.
  // One pass at a time (passes chain on `listing`), each after the last off's stops settled (`stopping`: an auto-list
  // the off ended is out of the manager's autoListing, so the new pass starts it afresh instead of joining it), and a
  // pass ends once the switch changed again (`switchGen`: off, or off and on, meanwhile; the newer pass goes on)
  let switchWasOn = enabled();
  let switchGen = 0;
  let stopping: Promise<unknown> = Promise.resolve();
  let listing: Promise<void> = Promise.resolve();
  const listNeverListed = async (gen: number) => {
    for (const s of store.list()) {
      if (gen !== switchGen || !enabled()) return; // (turned off meanwhile: the rest wait for the next "on")
      if (!s.enabled || manager.cachedTools(s.id) || manager.statusOf(s).config !== "ok") continue;
      await manager.autoList(s.id, "switch on");
    }
  };
  extensions.onChange?.((v) => {
    if (v.id !== MCP_EXTENSION) return;
    const was = switchWasOn;
    switchWasOn = v.on;
    if (v.on !== was) switchGen++;
    if (v.on) {
      if (was) return;
      const gen = switchGen, after = stopping;
      listing = listing.then(() => after).then(() => listNeverListed(gen)).catch(() => {});
      return;
    }
    stopping = Promise.allSettled(manager.status().map((i) => manager.stop(i.id)));
  });

  // a removed project's servers (secrets, files) and marks go with it; at startup those of projects removed meanwhile
  // (never while the list is unreadable; knownIds keeps an entry the list skipped for a bad path)
  function dropServers(ids: string[]) { for (const id of ids) void manager.forget(id).catch(() => {}); }
  // (wave 7.6) the ssh switch off: the servers of SSH hosts stop (their config state is ssh_off from now)
  extensions.onChange?.((v) => {
    // (Stage 7.7b) the MCP switch on: the marked hosts connected now are tidied (one connected meanwhile was not)
    if (v.id === MCP_EXTENSION && v.on) tidy?.retry();
    if (v.id !== SSH_SWITCH || v.on) return;
    for (const i of manager.status()) if (store.get(i.id)?.remote) void manager.stop(i.id).catch(() => {});
  });
  /** (Stage 7.7b, D406) the SSH hosts of the stdio servers `pick` takes (read before they go), and their tidy */
  const stdioHosts = (pick: (s: McpServer) => boolean) => [...new Set(store.list().filter((s) => pick(s) && s.transport === "stdio" && s.remote).map((s) => s.remote!.hostId))];
  /**
   * (Stage 7.7e, D407) the docker CLI pins of these servers' approvals (docker servers of SSH hosts; the record of their
   * current approval only), read before they go
   */
  function dockerPinsOf(servers: readonly McpServer[]): DockerPin[] {
    return servers.flatMap((s) => {
      if (!s.remote || s.stdio?.launch.kind !== "docker" || !isApproved(s, store.approvalCtx())) return [];
      const rec = readInstall(mp, s.id);
      const pin = rec?.seq === s.install.seq && rec?.approval === s.approval.hash ? dockerPinOf(rec) : undefined;
      return pin ? [pin] : [];
    });
  }
  const tidyHosts = (hids: readonly string[], pins: ReadonlyMap<string, DockerPin[]> = new Map()) => {
    if (hids.length && sshFeature()) for (const h of hids) { const ps = pins.get(h) ?? []; if (!ps.length) tidy?.mark(h); for (const docker of ps) tidy?.mark(h, { docker }); }
  };
  /** (Stage 7.7e) each host's docker CLI pins of the servers `pick` takes */
  const hostPins = (pick: (s: McpServer) => boolean) => {
    const out = new Map<string, DockerPin[]>();
    for (const s of store.list().filter((x) => pick(x) && x.remote)) for (const p of dockerPinsOf([s])) out.set(s.remote!.hostId, [...(out.get(s.remote!.hostId) ?? []), p]);
    return out;
  };
  projects.onRemoved((pid) => {
    void manager.stopProject(pid).catch(() => {}); // stopping needs no config write: also when the write below is refused
    try {
      const hosts = stdioHosts((s) => s.projectId === pid);
      const pins = hostPins((s) => s.projectId === pid);
      const ids = store.removeProject(pid);
      const stopped = Promise.allSettled(ids.map((id) => manager.forget(id))); // (dropServers' own, awaited here)
      // (a remote project's own servers: what they left on its host, once they stopped)
      if (hosts.length) void stopped.then(() => tidyHosts(hosts, pins));
      if (ids.length) log(`project ${pid}: its MCP servers were removed (${ids.join(", ")})`);
    } catch (e) {
      if (e instanceof McpRefused) log(`project ${pid}: its MCP servers stay until the MCP config can be written (${e.code})`);
      else throw e;
    }
  });
  if (!projects.unreadable) {
    const gone = store.sweep(new Set(projects.knownIds()));
    dropServers(gone);
    if (gone.length) log(`mcp: removed ${gone.length} server(s) of projects that are gone (${gone.join(", ")})`);
  }

  const refused = (e: McpRefused) => json(e.status, refusalBody(e, "message"));
  const ok = (status: number, body: unknown) => json(status, maskDeep(body));
  const projectMap = () => new Map(projects.list().map((p) => [p.id, p.path] as const));
  // McpView.warnings and the approve notes (Stage 3.7p): agent_writable_file reads the in-memory project list the manager's guards read
  const warnings = (s: McpServer) =>
    warningsOf(s, projects.list().map((p) => p.path), { project: s.scope === "project" && s.projectId ? projects.get(s.projectId)?.path ?? null : null, env, mp });
  const remoteProjects = () => new Map((projects.listAll?.() ?? []).flatMap((p) => (p.host ? [[p.id, { hostId: p.host, path: p.path }] as const] : [])));
  const hostMap = () => new Map((sshFeature()?.hosts.list() ?? []).map((h) => [h.id, { dest: h.dest }] as const));
  const vctx = (net?: McpNet, remoteResolved?: ResolvedPaths): ValidateCtx => ({
    doc: store.doc(), secrets: store.secretsDoc(), projects: projectMap(), home: paths.root, env, now: Date.now(), ...(net ? { net } : {}),
    hosts: hostMap(), remoteProjects: remoteProjects(), ...(remoteResolved ? { remoteResolved } : {}),
  });
  /**
   * (Stage 7.6d, D396) A remote stdio launch's realpaths on its host (the request's own launch: its `which` by the
   * account's login PATH, a person waiting): the command's, npx and node's, uvx and uv's. None found: mcp_bad_command;
   * the host cannot be used: mcp_ssh_unavailable {reason} (409). Without the SSH feature's MCP side (in-process tests):
   * none asked (buildServer then takes an absolute command as given and resolves nothing).
   */
  const resolveOnHost = async (hostId: string, l: unknown): Promise<ResolvedPaths | undefined> => {
    if (!isObj(l) || (l.kind !== "command" && l.kind !== "npm" && l.kind !== "pypi" && l.kind !== "docker")) return undefined;
    if (l.kind === "command" && (typeof l.command !== "string" || !l.command || l.command.length > MCP_LIMITS.commandChars || l.command.includes("\0"))) return undefined;
    const mh = mcpHostOf(hostId, { interactive: true });
    if (typeof mh?.which !== "function") return undefined; // (no MCP side with the stdio ops: in-process tests' fakes)
    let found: Record<string, string | null>;
    let win = false, names: string[];
    try {
      // (Stage 7.7e, D407) docker: by the login PATH, then where the host's OS puts it (its platform and login env first)
      const info = typeof mh.info === "function" ? await mh.info() : undefined;
      win = info?.platform?.os === "windows";
      names = remoteRuntimeNames(l as LaunchSpec, { os: info?.platform?.os, login: info?.env });
      found = await mh.which(names);
    } catch (e) { throw sshRefusal(e); } // (a host's code: 409)
    // (Stage 7.6h, D401) a Windows host: no batch file is started there; npm's npx.cmd is what it runs (node, npx-cli.js)
    // ((Stage 10.5v) src/mcp/remote-runtimes.ts resolvedOnHost: a start finds them the same way)
    try { return await resolvedOnHost(l as LaunchSpec, names, found, win, (n) => mh.which(n)); } catch (e) { throw sshRefusal(e); }
  };
  /**
   * (Stage 7.6d, D396) A stdio server of an SSH host's pin, taken on the host as it is approved (a person waits): the
   * program and what it runs (src/mcp/remote-env.ts remotePinPaths / pinnedOf), each file's realpath, sha256 and identity
   * into mcp/pkgs/<id>/install.json {remote: true} for this install seq and `hash`. The host cannot be used: the approval
   * is not recorded (409 mcp_ssh_unavailable). Without the SSH feature's MCP side (in-process tests): no pin (the
   * server stays needs_install).
   */
  const pinOnHost = async (s: McpServer, hash: string): Promise<void> => {
    const mh = mcpHostOf(s.remote!.hostId, { interactive: true });
    if (typeof mh?.pin !== "function" || typeof mh.prep !== "function") return; // (as resolveOnHost)
    const project = s.scope === "project" && s.projectId ? projects.get(s.projectId)?.path ?? null : null;
    let files: ReturnType<typeof pinnedOf>;
    try {
      const prep = await mh.prep(s.id);
      // (Stage 7.6h) a Windows host's paths and its node-run scripts by its platform
      const win = typeof mh.info === "function" && (await mh.info()).platform?.os === "windows";
      const cwd = s.stdio!.cwd === "project" && project ? project : prep.cwd!;
      // (Stage 10.5v, D522) an npm / PyPI / docker server: its runtimes as the host has them now (the record keys the
      // approval; every start finds and pins them again: ssh-stdio.ts)
      const now = s.stdio!.launch.kind === "command" || typeof mh.which !== "function" ? s : (await runtimesOnHost(mh, s)).server;
      const paths = remotePinPaths(now, project, cwd, win);
      if (!paths.length) throw refuse("mcp_runtime_missing", "the program's path on the SSH host is not known", { runtime: runtimeOf(s) });
      files = pinnedOf(now, await mh.pin(paths, { optional: true }), win);
    } catch (e) { throw sshRefusal(e, runtimeOf(s)); }
    writeRemotePin(mp, s, hash, files); // (this computer's own write: its error is not the host's)
  };
  /** (wave 7.6) Where a create request's server would run: its SSH host (scope host, or a remote project's), else none. */
  const remoteOfBody = (b: Record<string, any>): McpRemote | undefined => {
    const hid = b.scope === "host" && typeof b.hostId === "string" ? b.hostId : b.scope === "project" && typeof b.projectId === "string" ? projects.get(b.projectId)?.host : undefined;
    const h = hid ? hostOf(hid) : undefined;
    return hid ? { hostId: hid, dest: h?.dest ?? "" } : undefined;
  };
  /**
   * (Stage 3.7j, design §4.2) The class of an http server's new URL, fixed at the save: every address its name resolves
   * to (classifyTarget: one class, none "never"); a refusal is its code as 400. Undefined when the body sets no URL.
   */
  const classify = async (b: Record<string, any>, remote?: McpRemote): Promise<McpNet | undefined> => {
    if (!isObj(b.http) || b.http.url === undefined) return undefined;
    // (wave 7.6, D399) a server of an SSH host: its class is the host's view of the name, never this computer's lookup
    // (Stage 7.6e: the host's helper resolves it; a person saves, so a login question may go to the UI)
    if (remote) {
      const r = sshOn() ? sshFeature()?.remote : undefined;
      const mh = typeof r?.mcpHost === "function" ? r.mcpHost(remote.hostId, { interactive: true }) : undefined;
      if (!mh) throw refuse("mcp_ssh_unavailable", "SSH is turned off (Settings > Extensions)", { reason: "ssh_off" }, 409);
      const { classifyViaHost } = await import("../mcp/ssh-http.ts");
      try { return await classifyViaHost(b.http.url, (name) => mh.resolve(name)); } catch (e) {
        // (the host's refusals are 409 as the route's other SSH answers; the class's 400 as this computer's)
        if (e instanceof McpRefused) throw refuse(e.code, e.message, e.params, MCP_ERRORS[e.code]?.group === "ssh" ? 409 : 400);
        throw e;
      }
    }
    // (the http kind's module on demand: like the manager's first start, nothing of it loads at boot)
    const { classifyTarget } = await import("../mcp/fetch.ts");
    try { return (await classifyTarget(b.http.url, lookup)).net; } catch (e) {
      if (e instanceof McpRefused) throw refuse(e.code, e.message, e.params, 400);
      throw e;
    }
  };
  const runtimes = (): McpListResponse["runtimes"] => {
    const doc = store.doc(), projectPaths = [...projectMap().values()];
    return Object.fromEntries(RUNTIME_NAMES.map((n) => [n, resolveRuntime(n, { env, runtimes: doc.runtimes, projectPaths })])) as McpListResponse["runtimes"];
  };
  /**
   * (Stage 10.7a, D531) Each runtime path set in Settings > MCP and how many approved servers of this computer it is in
   * (the runtimes line's "change it and N servers need approving again").
   */
  const runtimeSet = (): Pick<McpListResponse, "runtimeSet"> => {
    const actx = store.approvalCtx(), servers = store.list();
    const out: NonNullable<McpListResponse["runtimeSet"]> = {};
    for (const k of ["node", "uv", "docker"] as const) {
      const p = actx.runtimes[k];
      if (!p) continue;
      out[k] = { path: p, servers: servers.filter((s) => !s.remote && approvalNeeded(s) && approvalRuntimes(s, actx)[k] === p && isApproved(s, actx)).length };
    }
    return Object.keys(out).length ? { runtimeSet: out } : {};
  };
  /**
   * A project id of a request. `remote` (wave 7.6, D391): an SSH remote project is one too (its view, a global server
   * turned off there); a server of its own is not made yet, so create and import take local ones only.
   */
  const projectOf = (raw: unknown): string => {
    const p = typeof raw === "string" && PROJECT_ID.test(raw) ? projects.get(raw) : undefined;
    if (!p) throw refuse("mcp_no_project", "no such project");
    return p.id;
  };

  /** The UI's view of a server (McpView): no secret value, no resolved path, no URL path or query. */
  const view = (s: McpServer, pid?: string): McpView => {
    const doc = store.doc();
    const sec = store.secretsOf(s.id);
    const missing = new Set(store.missing(s));
    const needed = approvalNeeded(s);
    const actx = store.approvalCtx();
    const hash = launchHash(s, actx), approved = isApproved(s, actx);
    const l = s.stdio?.launch;
    const v: McpView = {
      id: s.id, name: s.name, scope: s.scope, projectId: s.projectId ?? null, projectName: s.projectId ? projects.get(s.projectId)?.name ?? null : null,
      host: s.remote ? { id: s.remote.hostId, name: hostOf(s.remote.hostId)?.name ?? null, dest: s.remote.dest } : null,
      transport: s.transport, enabled: s.enabled,
      ...(l ? { launch: {
        kind: l.kind, display: launchDisplay(l), package: l.kind === "npm" || l.kind === "pypi" ? l.package : null,
        version: l.kind === "npm" || l.kind === "pypi" ? l.version : null, image: l.kind === "docker" ? l.image : null,
        tag: l.kind === "docker" ? l.tag : null, digest: l.kind === "docker" ? l.digest ?? null : null,
        args: [...l.args], cwd: s.stdio!.cwd, flags: l.kind === "docker" ? [...l.flags] : [],
        bin: (l.kind === "npm" || l.kind === "pypi") && l.bin ? l.bin : null, with: l.kind === "pypi" ? [...l.with] : [], python: l.kind === "pypi" && l.python ? l.python : null,
      } } : {}),
      ...(s.http ? { http: { origin: s.http.origin, net: s.http.net, cleartext: s.http.net === "private" && s.http.origin.startsWith("http:"), auth: s.http.auth } } : {}),
      secrets: {
        env: (s.stdio?.env ?? []).filter((e) => e.secret).map((e) => ({ name: e.name, set: !!sec.env[e.name], short: !!sec.env[e.name]?.short })),
        // a value bound to another origin (an accepted outside change) is not set (missingSecrets, T10)
        headers: (s.http?.headers ?? []).map((h) => ({ name: h.name, set: !!sec.headers[h.name] && !missing.has(h.name), short: !!sec.headers[h.name]?.short })),
        ...(s.http?.auth === "bearer" ? { bearer: { name: "bearer", set: !!sec.bearer && !missing.has("bearer"), short: !!sec.bearer?.short } } : {}),
      },
      env: (s.stdio?.env ?? []).flatMap((e) => (e.secret ? [] : [{ name: e.name, value: e.value }])),
      passEnv: [...(s.stdio?.passEnv ?? [])],
      opts: { allowInstallScripts: !!s.stdio?.allowInstallScripts, allowBuild: !!s.stdio?.allowBuild, allowRepoHooks: !!s.stdio?.allowRepoHooks, reachesHome: !!s.stdio?.reachesHome },
      warnings: warnings(s),
      // "changed": approved once, for another hash (a hashed field changed since); revoke and ack drop the record
      approval: { state: !needed ? "not_needed" : approved ? "approved" : s.approval ? "changed" : "needed", ...(needed && approved ? { at: s.approval!.at } : {}), hash12: hash.slice(0, 12) },
      status: manager.statusOf(s),
      install: manager.installView(s),
      projectsOff: Object.entries(doc.projects).filter(([, p]) => p.disabledGlobals.includes(s.id)).map(([p]) => p),
      instances: manager.instancesOf(s.id),
      // the stored filters as they are (a prefix `x*`, a tool not listed now): the UI's toggles edit these (Stage 3.7k)
      tools: { ...manager.toolsView(s.id), disabled: [...s.tools.disabled], readOnly: [...s.tools.readOnly] },
      unattended: s.unattended, instructions: s.instructions, maskPatterns: s.maskPatterns, protocol: s.protocol === MCP_MODERN ? MCP_MODERN : "auto", limits: { ...s.limits }, rev: s.rev,
    };
    if (pid) {
      if (!enabled()) v.effective = "switch-off";
      else if (!s.enabled) v.effective = "off";
      else if (s.scope !== "project" && doc.projects[pid]?.disabledGlobals.includes(s.id)) v.effective = "off-here";
      else {
        // (wave 7.6, D393) project > host > global: a server left out of the project's effective list is hidden by the
        // one of its name there
        const host = projects.get(pid)?.host;
        const eff = effectiveServers(doc, pid, true, host ? { hostId: host } : {});
        const shadow = eff.some((e) => e.server.id === s.id) ? undefined : eff.find((e) => e.server.name === s.name);
        if (shadow) { v.effective = "shadowed"; v.shadowedBy = shadow.server.id; } else v.effective = "on";
      }
    }
    return v;
  };
  const answer = (s: McpServer, extra: Record<string, unknown> = {}, pid?: string) => ({ ok: true, ...extra, server: view(store.get(s.id) ?? s, pid), rev: store.rev() });
  const getServer = (id: string): McpServer => {
    const s = MCP_ID.test(id) ? store.get(id) : undefined;
    if (!s) throw refuse("no_such_mcp", "no such MCP server");
    return s;
  };
  /**
   * A stdio line (stdio.line) as a launch (Stage 10.4c, D500: a package without an exact version too), its leading K=V words and docker -e K=V values as
   * env entries classified as import does (classifyEnv: a credential name or value, or a placeholder, is a secret entry).
   */
  const lineToLaunch = (body: Record<string, any>, scope: unknown) => {
    if (!isObj(body.stdio) || body.stdio.line === undefined) return;
    if (typeof body.stdio.line !== "string" || body.stdio.launch !== undefined) throw refuse("bad_mcp", "stdio.line is one command line (instead of stdio.launch)", { field: "stdio.line" });
    const p = parseLaunch(body.stdio.line);
    const { line: _line, ...rest } = body.stdio;
    const sc = scope === "project" ? "project" : "global";
    const env = rest.env === undefined ? p.env.map((e) => classifyEnv(e.name, e.value, sc)).map((e) => (e.secret ? (e.value === null ? { name: e.name, secret: true } : { name: e.name, secret: true, value: e.value }) : { name: e.name, secret: false, value: e.value })) : [];
    body.stdio = { ...rest, launch: p.launch, ...(env.length ? { env } : {}) };
  };
  /**
   * (Stage 3.7r) A request's structured stdio.launch is refused like a line when it would install into another MCP client
   * (launch.ts installLineClient). Only a launch given in a request: a saved one is never dropped for it.
   */
  const notInstaller = (body: Record<string, any>) => {
    const l = isObj(body.stdio) ? body.stdio.launch : undefined;
    if (!isObj(l)) return;
    const client = installLineClient({ kind: String(l.kind), command: typeof l.command === "string" ? l.command : undefined, package: typeof l.package === "string" ? l.package : undefined, args: Array.isArray(l.args) ? l.args.filter((a: unknown) => typeof a === "string") : [] });
    if (client) throw refuseInstallLine(client);
  };
  const bump = (s: McpServer) => { s.rev++; s.updatedAt = Date.now(); return s; };
  const pickProject = (url: URL) => {
    const p = url.searchParams.get("project");
    return p === null ? undefined : projectOf(p);
  };
  /** (wave 7.6) ?host=<hostId>: an SSH host's view (400 mcp_no_host for none). */
  const pickHost = (url: URL) => {
    const h = url.searchParams.get("host");
    if (h === null) return undefined;
    if (!HOST_ID.test(h) || !hostOf(h)) throw refuse("mcp_no_host", "no such SSH host");
    return h;
  };

  /**
   * A candidate from import -> a create request with its values (the text's own, then `values`; values[<text's name>].name,
   * Stage 3.7r: the name the preview gave it, so a name the text shares with a server already here can be changed
   * before the create — buildServer checks it like any name).
   */
  const fromCandidate = (c: ImportCandidate, scope: McpServer["scope"], projectId: string | undefined, values: Record<string, any>, hostId?: string) => {
    const v = isObj(values[c.name]) ? values[c.name] : {};
    const base = { name: finalName(c, values), scope, ...(projectId ? { projectId } : {}), ...(hostId ? { hostId } : {}), transport: c.transport };
    if (c.transport === "http") {
      const auth = c.bearer !== undefined || typeof v.bearer === "string" ? "bearer" : "none";
      return { ...base, http: {
        url: c.url, auth,
        ...(auth === "bearer" ? { bearer: typeof v.bearer === "string" ? v.bearer : c.bearer ?? undefined } : {}),
        headers: c.headers.map((h) => { const given = isObj(v.headers) ? v.headers[h.name] : undefined; const val = typeof given === "string" ? given : h.value; return val === null ? { name: h.name } : { name: h.name, value: val }; }),
      } };
    }
    const launch: any = { ...c.launch };
    // a package's version from values: (Stage 3.7r) one typed or found ([Find latest version]) over the text's own; empty
    // keeps the text's (Stage 10.4c, D500: none runs as written); the save checks it is a version, a tag or a range
    if ((launch.kind === "npm" || launch.kind === "pypi") && typeof v.version === "string" && v.version.trim()) launch.version = v.version.trim();
    return { ...base, stdio: {
      launch,
      env: c.env.map((e) => {
        const given = isObj(v.env) ? v.env[e.name] : undefined;
        const val = typeof given === "string" ? given : e.value;
        return e.secret ? (val === null ? { name: e.name, secret: true } : { name: e.name, secret: true, value: val }) : { name: e.name, secret: false, value: val };
      }),
    } };
  };
  /** The name a picked candidate is created under: values[<its name>].name when given (a string; the save checks it), else its own. */
  const finalName = (c: ImportCandidate, values: Record<string, any>): string => {
    const v = isObj(values[c.name]) ? values[c.name] : {};
    return typeof v.name === "string" && v.name.trim() ? v.name.trim() : c.name;
  };
  /** `net`: the import's lookup, made beside the others' (a refusal settles as its error). */
  const create = async (body: Record<string, any>, net?: Promise<{ net?: McpNet; err?: unknown }>) => {
    let cls: McpNet | undefined;
    if (body.transport === "http") {
      if (!net) cls = await classify(body, remoteOfBody(body));
      else { const r = await net; if (r.err) throw r.err; cls = r.net; }
    }
    // (Stage 7.6d) a stdio server of an SSH host: its programs' realpaths there
    const remote = body.transport === "stdio" ? remoteOfBody(body) : undefined;
    const rr = remote && isObj(body.stdio) ? await resolveOnHost(remote.hostId, body.stdio.launch) : undefined;
    const ctx = vctx(cls, rr);
    const { server, patch } = buildServer(body, ctx);
    const row = applySecrets(server, patch, ctx, undefined);
    store.create(server, row);
    log(`mcp ${server.id} (${server.name}, ${server.scope}${server.projectId ? ` ${server.projectId}` : ""}, ${server.transport}): created`);
    return server;
  };

  route("/api/mcp", { tree: true }, async ({ req, url, smallJson }) => {
    const m = req.method;
    const segs = url.pathname.slice("/api/mcp".length).split("/").slice(1);
    if (segs.some((x) => !x)) return json(404, { error: "not found" });
    const body = async (): Promise<Record<string, any>> => {
      const { body: b, error } = await smallJson(MCP_LIMITS.requestBodyBytes);
      if (error) throw error;
      if (!isObj(b)) throw refuse("bad_mcp", "a JSON object", { field: "body" });
      return b;
    };
    try {
      store.check();
      // ---- the list and create
      if (!segs.length) {
        if (m === "GET") {
          const pid = pickProject(url), hid = pickHost(url);
          if (pid && hid) throw refuse("bad_mcp", "a project's view or a host's, not both", { field: "host" });
          const doc = store.doc();
          // (wave 7.6) a remote project's view has its host's servers too; a host's view the global ones (to read) and its own
          const ph = pid ? projects.get(pid)?.host : undefined;
          const list = pid ? doc.servers.filter((s) => s.scope === "global" || (s.scope === "host" && !!ph && s.remote?.hostId === ph) || s.projectId === pid)
            : hid ? doc.servers.filter((s) => s.scope === "global" || (s.scope === "host" && s.remote?.hostId === hid))
            : doc.servers;
          const on = sshOn();
          const res: McpListResponse = {
            enabled: enabled(), auth,
            ...(store.problem ? { fileProblem: store.problem } : {}),
            ...(store.configChanged ? { configChanged: { ...store.configChanged } } : {}),
            limits: MCP_LIMITS, rev: store.rev(), boot: store.boot, runtimes: runtimes(), ...runtimeSet(),
            servers: list.map((s) => view(s, pid)),
            ...(pid ? { effective: effectiveServers(doc, pid, enabled(), ph ? { hostId: ph } : {}).map((e) => ({ id: e.server.id, source: e.source, ...(e.shadows ? { shadows: e.shadows } : {}) })) } : {}),
            ssh: on, ...(on ? { hosts: hostViews() } : {}),
          };
          return ok(200, res);
        }
        if (m !== "POST") return json(405, { error: "method not allowed" });
        const b = await body();
        lineToLaunch(b, b.scope);
        notInstaller(b);
        const s = await create(b);
        return ok(201, answer(s));
      }
      // ---- the global verbs
      if (segs.length === 1 && segs[0] === "import") {
        if (m !== "POST") return json(405, { error: "method not allowed" });
        const b = await body();
        const scope = b.scope ?? "global";
        if (scope !== "global" && scope !== "host" && scope !== "project") throw refuse("bad_mcp", "scope is global, host or project", { field: "scope" });
        const projectId = scope === "project" ? projectOf(b.projectId) : undefined;
        const hostId = scope === "host" ? (typeof b.hostId === "string" && hostOf(b.hostId) ? b.hostId : (() => { throw refuse("mcp_no_host", "no such SSH host"); })()) : undefined;
        const cands = parseImport(b.text, scope === "project" ? "project" : "global");
        if (b.apply !== true) return ok(200, { ok: true, candidates: cands.map(previewOf) });
        if (!Array.isArray(b.pick) || b.pick.some((x: unknown) => typeof x !== "string")) throw refuse("bad_mcp", "pick: the names to create", { field: "pick" });
        const values = isObj(b.values) ? b.values : {};
        const created: McpView[] = [], skipped: { name: string; from?: string; code: string; params?: Record<string, unknown> }[] = [];
        // (Stage 3.7j) the http candidates' names are looked up side by side (each up to 5 s), not one after another
        const bodies = new Map(cands.filter((c) => b.pick.includes(c.name) && !c.issues.length).map((c) => {
          const body = fromCandidate(c, scope, projectId, values, hostId);
          const net = body.transport === "http" ? classify(body, remoteOfBody(body)).then((n) => ({ net: n }), (err: unknown) => ({ err })) : undefined;
          return [c, { body, net }] as const;
        }));
        for (const c of cands) {
          if (!b.pick.includes(c.name)) continue;
          if (c.issues.length) { skipped.push({ name: c.name, code: c.issues[0]!.code, ...(c.issues[0]!.params ? { params: c.issues[0]!.params } : {}) }); continue; }
          const one = bodies.get(c)!;
          try { created.push(view(await create(one.body, one.net))); }
          catch (e) {
            if (!(e instanceof McpRefused)) throw e;
            // (Stage 3.7r) under the name it was to get (a new name taken: that name), the text's own as `from`
            const name = finalName(c, values);
            skipped.push({ name, ...(name !== c.name ? { from: c.name } : {}), code: e.code, ...(e.params ? { params: e.params } : {}) });
          }
        }
        return ok(200, { ok: true, created, skipped, rev: store.rev() });
      }
      // (Stage 3.7r) the add form's [Find latest version]: a package not saved yet, its newest exact version (one registry
      // GET, check's gate; nothing stored). The package is read as a line would read it (npm / PyPI names, no spec)
      if (segs.length === 1 && segs[0] === "latest") {
        if (m !== "POST") return json(405, { error: "method not allowed" });
        const b = await body();
        if (b.kind !== "npm" && b.kind !== "pypi") throw refuse("bad_mcp", "kind: npm or pypi", { field: "kind" });
        if (typeof b.package !== "string" || !b.package || b.package.length > MCP_LIMITS.argChars) throw refuse("bad_mcp", "package: a package name", { field: "package" });
        const p = parseLaunch(b.kind === "npm" ? ["npx", b.package] : ["uvx", b.package]).launch;
        if ((p.kind !== "npm" && p.kind !== "pypi") || p.package !== b.package || p.version !== "" || p.args.length) throw refuse("bad_mcp", "package: a package name (no version, spec or argument)", { field: "package" });
        return ok(200, { ok: true, ...(await manager.checkLaunch(p)) });
      }
      if (segs.length === 1 && segs[0] === "ack") {
        if (m !== "POST") return json(405, { error: "method not allowed" });
        const b = await body();
        if (typeof b.at !== "number") throw refuse("bad_mcp", "at: the change the dialog showed", { field: "at" });
        const { cleared } = store.ack(b.at);
        for (const i of manager.status()) await manager.stop(i.id).catch(() => {});
        log(`mcp: the outside change to the MCP config was accepted; ${cleared} approval(s) cleared`);
        return ok(200, { ok: true, cleared, rev: store.rev() });
      }
      if (segs.length === 1 && segs[0] === "runtimes") {
        if (m !== "POST") return json(405, { error: "method not allowed" });
        const b = await body();
        const doc = store.doc();
        const next = { ...doc.runtimes };
        for (const k of ["node", "uv", "docker"] as const) {
          if (b[k] === undefined) continue;
          if (b[k] === null) { delete next[k]; continue; }
          if (typeof b[k] !== "string" || !b[k].startsWith("/") || b[k].length > MCP_LIMITS.commandChars || b[k].includes("\0")) throw refuse("bad_mcp", `${k}: an absolute path`, { field: k });
          next[k] = b[k];
        }
        if (b.rescan !== undefined && typeof b.rescan !== "boolean") throw refuse("bad_mcp", "rescan: true", { field: "rescan" });
        if (b.dry !== undefined && typeof b.dry !== "boolean") throw refuse("bad_mcp", "dry: true", { field: "dry" });
        if (b.rev !== undefined && !Number.isInteger(b.rev)) throw refuse("bad_mcp", "rev: the dry run's rev", { field: "rev" });
        const projectPaths = [...projectMap().values()];
        // (a server of an SSH host keeps the host's realpaths: this computer's runtimes are not its, wave 7.6)
        // ((Stage 10.5v, D522) a command server's only: an npm, PyPI or docker server finds its runtimes at every start, so
        // its saved paths stay as they are and an approval an older piayn recorded over them still holds)
        const resolved = Object.fromEntries(doc.servers.filter((s) => s.stdio?.launch.kind === "command" && !s.remote).map((s) => [s.id, resolvedFor(s.stdio!.launch, { env, runtimes: next, projectPaths })]));
        // (Stage 10.7a, D531) a runtime path set, changed or cleared: the approved servers that run it need a new approval
        const before = store.approvalCtx(), servers = store.list();
        // (Stage 10.8f) dry: what this save would do — the servers it would leave needing approval, by id and name (Settings >
        // MCP's runtime fields ask with them first) — nothing written. (Stage 10.8n, SR10 S1) The same count as the save's
        // (lostBy): each server as the save would leave it (its resolved paths moved), under the new paths.
        if (b.dry === true) {
          const after: ApprovalCtx = { ...before, runtimes: { ...next } };
          const lost = lostBy(servers, before, after, (s) => (resolved[s.id] && canonicalJson(resolved[s.id]) !== canonicalJson(s.stdio!.resolved) ? { ...s, stdio: { ...s.stdio!, resolved: resolved[s.id]! } } : s));
          return ok(200, { ok: true, dry: true, changed: lost.map((s) => s.id), names: lost.map((s) => s.name), rev: store.rev() });
        }
        // (Stage 10.8n, SR10 O1) a save that carries the dry run's rev: refused when the config changed since (the tab asks
        // again on it); no rev (an agent, the API): saved as before — the dialog is no boundary (D348), the hash is (D531)
        if (b.rev !== undefined && b.rev !== store.rev()) throw refuse("mcp_changed", "the MCP config changed since the dry run: ask again");
        store.setRuntimes(next, resolved);
        const changed = unapproved(servers, before);
        if (changed.length) log(`mcp: runtimes found again; ${changed.length} server(s) need a new approval (${changed.map((i) => `${i} ${store.get(i)?.name ?? ""}`.trim()).join(", ")})`);
        return ok(200, { ok: true, runtimes: runtimes(), changed, rev: store.rev() });
      }

      // ---- one server
      const id = segs[0]!;
      const verb = segs.slice(1).join("/");
      const first = getServer(id); // 404 before the body is read
      // the body first, then the server: a copy taken before `await body()` may miss a revoke, an ack or an edit that
      // landed meanwhile (every check and write below runs on the stored row as it is after the read)
      const withBody = m === "POST" && (!verb || ["approve", "enable", "project", "update", "tools/ack"].includes(verb));
      const b: Record<string, any> = withBody ? await body() : {};
      // (Stage 3.7j) an edit's new URL is classified before the row is read too (the lookup is another await)
      // (a body whose rev is already stale is refused below without a lookup)
      const net = !verb && m === "POST" && first.transport === "http" && (b.rev === undefined || b.rev === first.rev) ? await classify(b, first.remote) : undefined;
      // (Stage 7.6d) an edit's new launch of a stdio server of an SSH host: its realpaths there, before the row is read
      // too (a line becomes its launch first: the scope it reads is immutable)
      if (!verb && m === "POST" && first.remote && first.transport === "stdio" && (b.rev === undefined || b.rev === first.rev)) lineToLaunch(b, first.scope);
      const rr = !verb && m === "POST" && first.remote && first.transport === "stdio" && isObj(b.stdio) && (b.rev === undefined || b.rev === first.rev)
        ? await resolveOnHost(first.remote.hostId, b.stdio.launch) : undefined;
      const s = getServer(id);
      if (!verb) {
        if (m === "DELETE") {
          // (Stage 7.7e, D407) a docker server of an SSH host: its docker CLI pin, read before its files go
          const pins = hostPins((x) => x.id === id);
          store.remove(id);
          await manager.forget(id).catch(() => {});
          log(`mcp ${id} (${s.name}, ${s.scope}): deleted`);
          // (Stage 7.7b, D406) a stdio server of an SSH host: what it left there (now, or at the host's next connection)
          if (s.remote && s.transport === "stdio") tidyHosts([s.remote.hostId], pins);
          return ok(200, { ok: true, rev: store.rev() });
        }
        if (m !== "POST") return json(405, { error: "method not allowed" });
        if (b.rev !== undefined && b.rev !== s.rev) throw refuse("mcp_changed", "the server changed since you opened it");
        lineToLaunch(b, s.scope);
        notInstaller(b);
        const ctx = vctx(net, rr);
        const { server, patch, changed } = buildServer(b, ctx, s);
        const row = applySecrets(server, patch, ctx, store.secretValues(id), s);
        store.replace(server, row);
        log(`mcp ${id} (${server.name}, ${server.scope}): edited${changed.length ? ` (${changed.join(", ")})` : ""}`);
        return ok(200, answer(server));
      }
      if (verb === "approve") {
        if (m === "GET") {
          const actx = store.approvalCtx();
          const hash = launchHash(s, actx);
          return ok(200, { hash, spec: approvalSpec(s, actx), notes: {
            projectName: s.projectId ? projects.get(s.projectId)?.name ?? null : null, warnings: warnings(s), needed: approvalNeeded(s),
            ...(s.remote ? { host: { name: hostOf(s.remote.hostId)?.name ?? null, dest: s.remote.dest } } : {}),
            // (Stage 10.5x, SR5b S1) an npm, PyPI or docker server of this computer: the runtime a start would find now and
            // where from (Settings > MCP's runtime, PIAYN_MCP_*, the PATH) — shown, never hashed (D522)
            ...(!s.remote && s.stdio ? (() => {
              const r = runtimeFound(s.stdio!.launch, { env, runtimes: store.doc().runtimes, projectPaths: [...projectMap().values()] });
              return r ? { runtime: r } : {};
            })() : {}),
          } });
        }
        if (m !== "POST") return json(405, { error: "method not allowed" });
        if (b.hash === null) {
          store.setApproval(id, null);
          await manager.stop(id).catch(() => {});
          log(`mcp ${id} (${s.name}): approval revoked`);
          return ok(200, answer(s));
        }
        if (typeof b.hash !== "string" || !HEX64.test(b.hash)) throw refuse("bad_mcp", "hash: the hash the dialog showed, or null", { field: "hash" });
        if (!approvalNeeded(s)) return ok(200, answer(s, { needed: false }));
        if (store.configChanged) throw refuse("mcp_config_changed", "the MCP config files changed outside piayn; accept the change first");
        if (b.hash !== launchHash(s, store.approvalCtx())) throw refuse("mcp_approval_stale", "the server changed since the dialog opened");
        // (Stage 7.6d, D396) a stdio server of an SSH host: its program pinned on the host first (no host: no approval),
        // and the server as it is after that wait still the one the dialog showed
        if (s.remote && s.stdio) {
          await pinOnHost(s, b.hash);
          store.check();
          if (b.hash !== launchHash(getServer(id), store.approvalCtx())) throw refuse("mcp_approval_stale", "the server changed since the dialog opened");
        }
        store.setApproval(id, b.hash);
        if (s.remote) manager.notePin(id, false); // (wave 7.6, D396: a new approval takes a new pin)
        log(`mcp ${id} (${s.name}): approved ${b.hash.slice(0, 12)}`);
        void manager.autoList(id, "approved"); // (Stage 3.7u: when it is on and needs no install; see enable)
        return ok(200, answer(s));
      }
      if (verb === "log") {
        if (m !== "GET") return json(405, { error: "method not allowed" });
        return ok(200, manager.logTail(id, pickProject(url)));
      }
      if (m !== "POST") return json(405, { error: "method not allowed" });
      switch (verb) {
        case "enable": {
          if (typeof b.on !== "boolean") throw refuse("bad_mcp", "on: true or false", { field: "on" });
          if (b.on !== s.enabled) {
            s.enabled = b.on;
            store.replace(bump(s));
            if (!b.on) await manager.stop(id).catch(() => {});
            log(`mcp ${id} (${s.name}): ${b.on ? "on" : "off"} (toggle)`);
            // (Stage 3.7u, user decision 2026-10-23) its tools now, not at the first [Test]: one start in the background
            // (the manager checks the switch, the approval and the install; the answer does not wait for it)
            if (b.on) void manager.autoList(id, "turned on");
          }
          return ok(200, answer(s));
        }
        case "project": {
          if (s.scope === "project") throw refuse("bad_mcp", "only a global or host server is turned on or off per project", { field: "projectId" });
          const pid = projectOf(b.projectId);
          // (wave 7.6, D393) a host's server: in the remote projects on that host only
          if (s.scope === "host" && projects.get(pid)?.host !== s.remote?.hostId) throw refuse("mcp_not_here", "this server belongs to another SSH host");
          if (typeof b.on !== "boolean") throw refuse("bad_mcp", "on: true or false", { field: "on" });
          const wasOff = store.doc().projects[pid]?.disabledGlobals.includes(id) ?? false;
          store.setProjectOff(id, pid, !b.on);
          log(`mcp ${id} (${s.name}): ${b.on ? "on" : "off"} in project ${pid} (toggle)`);
          // (Stage 3.7z, user decision 2026-10-23) on again in a project: the auto-list as enable's (the manager's checks;
          // the answer does not wait)
          if (b.on && wasOff) void manager.autoList(id, "turned on in a project");
          return ok(200, answer(s, {}, pid));
        }
        case "install": {
          if (!s.stdio || s.stdio.launch.kind === "command") throw refuse("bad_mcp", "only npm, PyPI and docker servers are installed", { field: "kind" });
          const st = manager.statusOf(s);
          if (st.config !== "needs_install" && st.config !== "ok") throw statusRefusal(st)!;
          await manager.install(id);
          return ok(202, { ok: true });
        }
        case "check": {
          if (!s.stdio || s.stdio.launch.kind === "command") throw refuse("bad_mcp", "only npm, PyPI and docker servers have versions to check", { field: "kind" });
          const r = await manager.check(id);
          return ok(200, { ...r, at: Date.now() });
        }
        case "update": {
          const l = s.stdio?.launch;
          if (!l || (l.kind !== "npm" && l.kind !== "pypi")) throw refuse("bad_mcp", "only npm and PyPI servers take a version", { field: "kind" });
          // (Stage 10.4c, D500) an exact version pins it (an install); "", a tag or a range runs as written
          if (typeof b.version !== "string" || !versionOk(l.kind, b.version.trim())) throw refuse("bad_mcp", "version: none, an exact version, a tag or a range", { field: "version" });
          b.version = b.version.trim();
          l.version = b.version;
          s.install.seq++;
          store.replace(bump(s));
          log(`mcp ${id} (${s.name}): version changed, needs approval (launch)`);
          return ok(200, answer(s));
        }
        case "reinstall":
        case "trust": {
          const l = s.stdio?.launch;
          // (wave 7.6) a server of an SSH host: no install (D400); its program pin (any kind's) is trusted again; (Stage
          // 7.7e, D407) a docker server's image is installed there: Reinstall drops its pin (the next install pulls),
          // Trust keeps it (a new approval pins the docker CLI again; the image is the same spec's)
          if (s.remote && verb === "reinstall" && l?.kind !== "docker") throw refuse("mcp_remote_unsupported", "a server on an SSH host is not installed", { what: "install" });
          // (Stage 10.5v, D522) here only a command server's own files are pinned (npx, uvx and docker are found at every
          // start: 10.4c's and 10.5r's runner pins are gone); a package without an exact version is never installed
          const allowed = !!l && (verb === "trust" ? l.kind === "command" : l.kind !== "command" && packagePinned(l));
          if (!l || (!s.remote && !allowed)) throw refuse("bad_mcp", verb === "trust" ? "only a command server's files are trusted" : "only npm, PyPI and docker servers with an exact version are installed", { field: "kind" });
          const before = structuredClone(s);
          s.install.seq++;
          store.replace(bump(s));
          // ((the review) once the new seq is written) Reinstall of a docker server of an SSH host drops its image pin; Trust
          // carries it to the new seq explicitly (a failure only means a new pull: logged)
          if (s.remote && l.kind === "docker") {
            try {
              const rec = readInstall(mp, s.id);
              if (verb === "reinstall" && rec?.remote === true && rec.docker) { const { docker: _image, ...rest } = rec; writeFileAtomic(installFile(mp, s.id), `${JSON.stringify(rest, null, 2)}\n`); }
              if (verb === "trust") carryRemoteImage(mp, before, s.install.seq);
            } catch (e) { log(`mcp ${id} (${s.name}): its pinned image could not be ${verb === "trust" ? "kept" : "dropped"} (${errLine(e, 120)})`); }
          }
          log(`mcp ${id} (${s.name}): ${verb}, needs approval (launch)`);
          return ok(200, answer(s));
        }
        case "test": {
          pickProject(url);
          return ok(200, await manager.test(id));
        }
        case "start":
        case "stop":
        case "restart": {
          pickProject(url);
          await manager[verb](id);
          return ok(200, { ok: true, instances: manager.instancesOf(id) });
        }
        case "tools/ack": {
          if (!Array.isArray(b.names) || b.names.length > MCP_LIMITS.toolFilters || b.names.some((n: unknown) => typeof n !== "string" || !TOOL_NAME.test(n))) {
            throw refuse("mcp_bad_tools", "names: the tools whose badge goes", { max: MCP_LIMITS.toolFilters });
          }
          await manager.ackTools(id, b.names);
          return ok(200, { ok: true });
        }
      }
      return json(404, { error: "not found" });
    } catch (e) {
      if (e instanceof Response) return e;
      if (e instanceof McpRefused) return refused(e);
      throw e;
    }
  });
  return store;
}
