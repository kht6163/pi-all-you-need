/**
 * The MCP manager (Stage 3.7b skeleton, docs/mcp-design.md §3.1, §3.6): the transport kind registry, the instances
 * (one per server id: a global server's one shared process, a project server's one), the config gate in front of every
 * start, and the hooks later stages fill. Its switch `mcp` (Settings > Extensions, order 47, off by default) is
 * registered here, at the module's top level.
 *
 * What runs where:
 * - Transport kinds ("stdio" Stage 3.7c, "http" Stage 3.7e) register with registerTransport(kind, factory) at the top
 *   level of their own module; src/mcp/transports.ts imports those modules (one line each) and is itself loaded with a
 *   dynamic import() on the first start, with the SDK (a failed load: mcp_sdk_missing). Nothing loads the SDK at boot.
 *   A kind nobody registered answers 409 mcp_transport_missing; install and check answer 409 mcp_installer_missing
 *   until Stage 3.7d.
 * - Every start checks the config first (configStatus: the switch, the server's own switch, the files, configChanged,
 *   secrets, the approval, the host guards, the command, the install pin) and refuses with the state's code.
 * - This skeleton starts an instance plainly (the factory's transport, an SDK Client, initialize within startSec) and
 *   stops it on stop / delete / close. Idle stop, backoff, broken, concurrency caps and the stdio process rules are
 *   Stage 3.7c's; guard() and installStatus() are 3.7c / 3.7d's (here: no guard; npm, pypi and docker need an install).
 * - reapLeftovers() (boot, after the sandbox reap) is Stage 3.7c's (here: nothing).
 * The store (src/mcp/config.ts McpStore) is attached by src/features/mcp.ts (the routes own every write); the manager
 * only reads it. Nothing here imports src/server.ts or src/agent.ts.
 */
import type { Client, Transport } from "@modelcontextprotocol/client";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { registerExtension } from "../features/extensions.ts";
import { maskAll } from "../mask.ts";
import { commandMoved, configStatus, effectiveServers, MCP_TEST_TIMEOUT_MS, refuse, statusRefusal, McpRefused, type McpStore, type SecretRow } from "./config.ts";
import { createToolCache } from "./tool-cache.ts"; // the tools cache (Stage 3.7f)
import type { McpEffectiveServer } from "./tools.ts";
import {
  MCP_ID, type McpConfigStatus, type McpErrorCode, type McpInstanceState, type McpInstanceView, type McpOrigin, type McpServer,
  type McpTestResult, type McpToolView, type McpView,
} from "./types.ts";

/** The switch (Settings > Extensions): MCP runs nothing while it is off; config can still be edited. */
export const MCP_EXTENSION = "mcp";
registerExtension(MCP_EXTENSION, { order: 47, default: false });

export type McpKind = McpServer["transport"];
/** What a transport factory gets: the server as saved, its project (project servers), its secret values, where to keep files. */
export type TransportContext = {
  server: McpServer;
  project: { id: string; path: string } | null;
  secrets: SecretRow;
  paths: ManagerPaths;
  log: (l: string) => void;
  signal?: AbortSignal;
};
/** Makes the SDK transport of one instance (Stage 3.7c: HostStdioTransport; 3.7e: StreamableHTTPClientTransport + fetch). */
export type TransportFactory = (ctx: TransportContext) => Promise<Transport>;
const kinds = new Map<McpKind, TransportFactory>();
/** Registers a transport kind (a module's top level; throws when the kind is taken). */
export function registerTransport(kind: McpKind, factory: TransportFactory): void {
  if (kinds.has(kind)) throw new Error(`mcp transport ${kind} registered twice`);
  kinds.set(kind, factory);
}

export type InstanceStatus = Omit<McpInstanceView, "project"> & { id: string; project: string | null; tools: number };
export type CachedTools = { tools: unknown[]; at: number; instructions?: string };
export type ManagerPaths = { root: string; data: string; run: string; logs: string };

/**
 * The interface the routes (src/features/mcp.ts) and the agent (Stage 3.7f; its tests give a fake) use. Stage 3.7c-3.7e
 * fill the runtime parts without changing these signatures.
 */
export interface McpManager {
  /** A kind for this manager only (tests; it comes before the module-level registry's). */
  registerTransport(kind: McpKind, factory: TransportFactory): void;
  /** The running instance's client, started when needed (lazy start: the first tool call, Test or Start). */
  acquire(id: string, o: { project?: string; signal?: AbortSignal; origin: McpOrigin }): Promise<Client>;
  /** The last tools/list of a server (mcp/pkgs/<id>/tools.json, Stage 3.7c/3.7f); undefined when none was taken. */
  cachedTools(id: string): CachedTools | undefined;
  status(): InstanceStatus[];
  /** Calls fn after an instance's state changed; returns the unsubscribe. */
  onChange(fn: () => void): () => void;
  /** Calls fn(id) after a server's tool list changed (Stage 3.7f reinstalls the project extensions). */
  onToolsChanged(fn: (id: string) => void): () => void;
  test(id: string, project?: string): Promise<McpTestResult>;
  start(id: string, project?: string): Promise<void>;
  stop(id: string, project?: string): Promise<void>;
  restart(id: string, project?: string): Promise<void>;
  /** Stops a project's instances (a removed project). */
  stopProject(projectId: string): Promise<void>;
  install(id: string): Promise<void>;
  check(id: string): Promise<{ latest: string }>;
  close(): Promise<void>;
  reapLeftovers(): void;
  /** The config state of a server (configStatus with this manager's hooks). */
  statusOf(server: McpServer): McpConfigStatus;
  /** The host guards (Stage 3.7c): unsafe_project / unsafe_arg, or null. */
  guard(server: McpServer): McpConfigStatus | null;
  /** The install pin (Stage 3.7d; command files 3.7c). */
  installStatus(server: McpServer): "needs_install" | "pin_changed" | null;
  /** The server-wide unsafe project (GET /api/mcp `unsafe`; Stage 3.7c), names only. */
  unsafe(): { project: string; what: string } | undefined;
  installView(server: McpServer): McpView["install"];
  toolsView(id: string): McpView["tools"];
  instancesOf(id: string): McpInstanceView[];
  /** Clears the "changed" / "new" badges of these tools (Stage 3.7f): the current definitions become the acked ones. */
  ackTools(id: string, names: string[]): Promise<void>;
  /** The stderr tail (masked) and the last install output's tail (Stage 3.7c/3.7d). */
  logTail(id: string, project?: string): { stderr: string[]; install: string };
  /** A deleted server: stops it and removes its files (install folder, tools cache, neutral cwd, log). */
  forget(id: string): Promise<void>;
  /** The servers a project's sessions get (config.ts effectiveServers) with their config state; [] before attach (Stage 3.7f). */
  effective(projectId: string): McpEffectiveServer[];
  /** Calls fn after the MCP config changed (the store's writes and outside changes; Stage 3.7f rebuilds the tools). */
  onConfigChange(fn: () => void): () => void;
  /** Lists a ready instance's tools again into the cache (Stage 3.7f: a call to a tool the server no longer has). */
  refreshTools(id: string): Promise<void>;
}

export type Attached = {
  store: McpStore;
  enabled: () => boolean;
  projects: { get: (id: string) => { id: string; path: string } | undefined };
};

type Inst = {
  id: string; project: string | null; state: McpInstanceState; since: number; lastUsedAt: number | null;
  client?: Client; transport?: Transport; error: McpInstanceView["error"]; serverInfo: McpInstanceView["serverInfo"];
  hash: string; starting?: Promise<void>;
  /** A tools/list into the cache running now (Stage 3.7f). */
  listing?: Promise<void>;
  /** Set by stopInst: a start still running closes what it made and does not report ready. */
  stopped?: boolean;
};

const NOOP_VALIDATOR = { getValidator: () => (input: unknown) => ({ valid: true as const, data: input as any, errorMessage: undefined }) };
const withTimeout = <T>(p: Promise<T>, ms: number, code: McpErrorCode): Promise<T> =>
  new Promise<T>((res, rej) => {
    const t = setTimeout(() => rej(refuse(code, "timed out")), ms);
    p.then((v) => { clearTimeout(t); res(v); }, (e) => { clearTimeout(t); rej(e); });
  });

/** The manager as server.ts makes it: attach() is for src/features/mcp.ts (the store is never reachable through the manager). */
export type McpManagerImpl = McpManager & { attach(a: Attached): void };

/** The manager: made at boot from the paths alone (the store comes later through attach). */
export function createMcpManager(o: { paths: ManagerPaths; log: (l: string) => void }): McpManagerImpl {
  let a: Attached | undefined;
  const insts = new Map<string, Inst>();
  const changeFns = new Set<() => void>();
  const toolFns = new Set<(id: string) => void>();
  const configFns = new Set<() => void>();
  const cache = createToolCache({ root: o.paths.root, log: o.log }); // mcp/pkgs/<id>/tools.json (Stage 3.7f)
  const changed = () => { for (const f of changeFns) { try { f(); } catch {} } };
  const need = (): Attached => {
    if (!a) throw refuse("mcp_file_unusable", "MCP is not ready");
    return a;
  };
  let loaded: Promise<void> | undefined;
  /** The transports module and the SDK, on the first start only. */
  const load = () => (loaded ??= (async () => {
    await import("@modelcontextprotocol/client");
    await import("./transports.ts");
  })().catch((e) => { loaded = undefined; o.log(`mcp: the MCP SDK could not be loaded (${maskAll(String(e?.message ?? e)).slice(0, 200)})`); throw refuse("mcp_sdk_missing", "the MCP SDK is not installed (bun install)"); }));

  const own = new Map<McpKind, TransportFactory>();
  const self: McpManagerImpl = {
    attach(x) {
      a = x;
      // (Stage 3.7f) config changes reach the agent's MCP tools; once now too: the agent opened before the store came
      const told = () => { for (const f of configFns) { try { f(); } catch {} } };
      x.store.onChange(told);
      told();
    },
    registerTransport(kind, factory) {
      if (own.has(kind)) throw new Error(`mcp transport ${kind} registered twice on this manager`);
      own.set(kind, factory);
    },
    guard: () => null,
    installStatus: (s) => (s.stdio && s.stdio.launch.kind !== "command" ? "needs_install" : null),
    unsafe: () => undefined,
    statusOf(server) {
      const { store, enabled } = need();
      return configStatus(server, {
        switchOn: enabled(), fileUnusable: !!store.problem, configChanged: !!store.configChanged,
        missing: (s) => store.missing(s), guard: (s) => self.guard(s), moved: commandMoved, install: (s) => self.installStatus(s),
      });
    },
    installView: (s) => ({ state: s.stdio && s.stdio.launch.kind !== "command" ? "needed" : "none", version: null, digest12: null, at: null, error: null, check: null }),
    toolsView: (id) => { const s = a?.store.get(id); return s ? cache.view(s) : { list: [], at: null }; },
    instancesOf: (id) => [...insts.values()].filter((i) => i.id === id).map(viewOf),
    ackTools: async (id, names) => { cache.ack(id, names, a?.store.get(id)?.name); changed(); },
    logTail: () => ({ stderr: [], install: "" }),
    cachedTools: (id) => cache.get(id),
    status: () => [...insts.values()].map((i) => ({ ...viewOf(i), id: i.id, tools: cache.get(i.id)?.tools.length ?? 0 })),
    onChange(fn) { changeFns.add(fn); return () => changeFns.delete(fn); },
    onToolsChanged(fn) { toolFns.add(fn); return () => toolFns.delete(fn); },
    onConfigChange(fn) { configFns.add(fn); return () => configFns.delete(fn); },
    effective(pid) {
      if (!a || !a.projects.get(pid)) return []; // (a removed project: nothing)
      const { store, enabled } = a;
      return effectiveServers(store.doc(), pid, enabled()).map((e) => ({ ...e, status: self.statusOf(e.server) }));
    },
    async refreshTools(id) { const i = insts.get(id); if (i?.state === "ready" && i.client) await listInst(i); },

    async start(id) { await startInst(id); },
    async acquire(id) {
      const i = await startInst(id);
      i.lastUsedAt = Date.now();
      return i.client!;
    },
    async test(id) {
      const t0 = Date.now();
      const i = await startInst(id);
      const s = need().store.get(id)!;
      await (i.listing ?? listInst(i, true)); // the list into the cache (Stage 3.7f): the first one is the acked one
      const tools: McpToolView[] = cache.view(s).list;
      return { ok: true, serverInfo: i.serverInfo, tools, ms: Date.now() - t0 };
    },
    async stop(id) { await stopInst(id); },
    async restart(id) { await stopInst(id); await startInst(id); },
    async stopProject(pid) {
      const ids = [...insts.values()].filter((i) => i.project === pid).map((i) => i.id);
      await Promise.all(ids.map(stopInst));
    },
    install: async () => { throw refuse("mcp_installer_missing", "installing is not available in this build"); },
    check: async () => { throw refuse("mcp_installer_missing", "checking for updates is not available in this build"); },
    async close() {
      await Promise.race([Promise.all([...insts.keys()].map(stopInst)), Bun.sleep(4000)]);
      a?.store.close?.();
    },
    reapLeftovers() {},
    async forget(id) {
      await stopInst(id);
      if (!MCP_ID.test(id)) return;
      for (const p of [join(o.paths.root, "mcp", "pkgs", id), join(o.paths.run, "mcp", "cwd", id), join(o.paths.logs, "mcp", `${id}.log`)]) rmSync(p, { recursive: true, force: true });
      cache.forget(id);
    },
  };

  /**
   * The instance's tools/list into the cache (Stage 3.7f, src/mcp/tool-cache.ts): when it becomes ready, on Test, on the
   * server's tools/list_changed. A changed list tells onToolsChanged (the agent rebuilds the project extensions).
   * `strict`: a failure throws (Test); otherwise it is logged and the cache stays.
   */
  function listInst(i: Inst, strict = false): Promise<void> {
    const client = i.client;
    if (!client) return Promise.resolve();
    const run = (async () => {
      const r: any = await withTimeout(client.listTools(), MCP_TEST_TIMEOUT_MS, "mcp_timeout");
      takeList(i.id, r?.tools, client);
    })();
    i.listing = run;
    void run.finally(() => { if (i.listing === run) i.listing = undefined; }).catch(() => {});
    return strict ? run : run.catch((e: any) => { if (!i.stopped) o.log(`mcp ${i.id}: tools/list failed (${maskAll(String(e?.code ?? e?.message ?? e)).slice(0, 120)})`); });
  }
  function takeList(id: string, tools: unknown, client?: Client) {
    const s = a?.store.get(id);
    if (!s) return;
    const d = cache.record(id, s.name, tools, client?.getInstructions?.());
    if (d.first || d.added.length || d.changed.length || d.removed.length) for (const f of toolFns) { try { f(id); } catch {} }
  }
  function viewOf(i: Inst): McpInstanceView {
    return { project: i.project, state: i.state, since: i.since, lastUsedAt: i.lastUsedAt, idleStopAt: null, error: i.error, serverInfo: i.serverInfo, stale: false };
  }
  /** The config gate (the state's refusal) for a server as stored now. */
  function gate(id: string): McpServer {
    const { store } = need();
    store.check();
    const server = store.get(id);
    if (!server) throw refuse("no_such_mcp", "no such MCP server");
    const r = statusRefusal(self.statusOf(server));
    if (r) throw r;
    return server;
  }
  /**
   * Starts an instance or joins the one running or starting (§3.6: concurrent starts of one id share one start). After
   * the SDK's load (the only await before the instance is in the map) the gate and the map are read again, so two starts
   * that both passed the first check make one transport.
   */
  async function startInst(id: string): Promise<Inst> {
    gate(id);
    await load();
    const server = gate(id);
    const cur = insts.get(id);
    if (cur?.state === "ready" && cur.client) return cur;
    if (cur?.starting) { await cur.starting; return startInst(id); }
    const factory = own.get(server.transport) ?? kinds.get(server.transport);
    if (!factory) throw refuse("mcp_transport_missing", `the ${server.transport} transport is not available in this build`);
    const { store, projects } = need();
    const project = server.scope === "project" ? projects.get(server.projectId!) ?? null : null;
    const inst: Inst = { id, project: server.projectId ?? null, state: "starting", since: Date.now(), lastUsedAt: null, error: null, serverInfo: null, hash: "" };
    insts.set(id, inst);
    changed();
    const stoppedMeanwhile = () => refuse("mcp_spawn_failed", "the MCP server was stopped while it started");
    inst.starting = (async () => {
      try {
        const { Client: ClientCtor } = await import("@modelcontextprotocol/client");
        const transport = await factory({ server, project, secrets: store.secretValues(id), paths: o.paths, log: o.log });
        inst.transport = transport;
        if (inst.stopped) throw stoppedMeanwhile();
        const client = new ClientCtor({ name: "piayn", version: "1" }, {
          capabilities: {}, jsonSchemaValidator: NOOP_VALIDATOR as any,
          // a server that advertises tools.listChanged: its new list into the cache (Stage 3.7f)
          listChanged: { tools: { debounceMs: 500, onChanged: (err: unknown, tools: unknown) => { if (!err && tools && insts.get(id) === inst) takeList(id, tools, client); } } },
        });
        inst.client = client; // before connect: a stop meanwhile closes it (the connect then fails)
        await withTimeout(client.connect(transport), server.limits.startSec * 1000, "mcp_start_timeout");
        if (inst.stopped || insts.get(id) !== inst) throw stoppedMeanwhile();
        const info: any = client.getServerVersion?.() ?? null;
        inst.serverInfo = info ? { name: maskAll(String(info.name ?? "")).slice(0, 100), version: maskAll(String(info.version ?? "")).slice(0, 50), protocol: "" } : null;
        inst.state = "ready";
        inst.since = Date.now();
        void listInst(inst); // the tools into the cache (Stage 3.7f)
      } catch (e: any) {
        const err = inst.stopped ? stoppedMeanwhile() : e;
        const code: McpErrorCode = err instanceof McpRefused ? err.code : "mcp_spawn_failed";
        inst.state = "error";
        inst.error = { code, text: maskAll(String(err?.message ?? err)).slice(0, 300), at: Date.now() };
        try { await inst.client?.close(); } catch {}
        try { await inst.transport?.close(); } catch {}
        inst.client = undefined;
        throw err instanceof McpRefused ? err : refuse(code, "the MCP server did not start");
      } finally {
        inst.starting = undefined;
        changed();
      }
    })();
    await inst.starting;
    return inst;
  }
  /** Stops an instance (a running one, or one still starting: its start closes what it made and fails). */
  async function stopInst(id: string): Promise<void> {
    const i = insts.get(id);
    if (!i) return;
    insts.delete(id);
    i.stopped = true;
    i.state = "stopping";
    const starting = i.starting;
    try { await i.client?.close(); } catch {}
    try { await i.transport?.close(); } catch {}
    // a start in flight settles (closing what it made) before the stop answers; a factory that hangs is not waited for long
    if (starting) await Promise.race([starting.catch(() => {}), Bun.sleep(5000)]);
    changed();
  }
  return self;
}
