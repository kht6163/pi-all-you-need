/**
 * The MCP config store (Stage 3.7b, D134-D136; docs/mcp-design.md §2.3; moved out of src/mcp/config.ts in Stage 9.0i,
 * D440): data/mcp.json, data/mcp-secrets.json, data/mcp-state.json — read fail closed, written atomically 600, the
 * files' sha256 recorded so a change from outside is seen (configChanged). What a server is (validation, the approval
 * spec, secrets) is src/mcp/config.ts's; this file only keeps it on disk.
 *
 * Only src/features/mcp.ts (the routes) calls the store's write methods (tests/mcp-sources.test.ts).
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { chmodSync, copyFileSync, existsSync, readdirSync, readFileSync, rmSync, watch } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { errLine, MIN_SECRET_LENGTH } from "../mask.ts";
import {
  approvalLegacy, approvalRuntimes, canonicalJson, ENV_NAME, isObj, missingSecrets, PROJECT_ID_SHAPE, protectedLike, refuse, registerMcpSecret, sha256hex, urlSecrets, validateLaunch,
  type SecretRow,
} from "./config.ts";
import { APPROVAL_LEGACY, MCP_DOC_VERSION, MCP_ID, MCP_LIMITS, MCP_NAME, MCP_NAME_MAX, type ApprovalCtx, type McpDoc, type McpSecretsDoc, type McpServer, type ResolvedPaths } from "./types.ts";
import { destOk } from "../ssh/argv.ts";
import { SSH_HOST_ID } from "../ssh/types.ts";

const EMPTY_DOC = (): McpDoc => ({ version: 1, servers: [], projects: {}, runtimes: {} });
const EMPTY_SECRETS = (): McpSecretsDoc => ({ version: 1, servers: {} });
const NONE = "none";
const fileSha = (p: string) => { try { return sha256hex(readFileSync(p)); } catch { return NONE; } };
const clone = <T>(x: T): T => structuredClone(x);

export type StoreOptions = {
  data: string; log: (l: string) => void; now?: () => number;
  /** The registered projects' paths and $PIAYN_HOME ($HOME is added here): stored values that are or are part of one are never registered for masking (T17). */
  protectedPaths?: () => readonly string[];
  /**
   * (Stage 10.7a, D531) An SSH host's runtime path its owner set (SshHost.runtime), for approvalCtx; undefined: none set or
   * no such host. Absent (tests without SSH hosts): none.
   */
  hostRuntime?: (hostId: string) => string | undefined;
};
export type FileProblem = "unreadable" | "newer";

/** One server row's shape check (an entry that fails is dropped on load: `dropped N` in the log). */
function serverOk(s: any): s is McpServer {
  try {
    if (!isObj(s) || typeof s.id !== "string" || !MCP_ID.test(s.id) || typeof s.name !== "string" || !MCP_NAME.test(s.name) || s.name.length > MCP_NAME_MAX) return false;
    if ((s.scope !== "global" && s.scope !== "host" && s.scope !== "project") || (s.scope === "project") !== (typeof s.projectId === "string" && PROJECT_ID_SHAPE.test(s.projectId))) return false;
    // (wave 7.6) remote: a host server's always, a remote project server's, never a global one's
    if (s.remote !== undefined && (!isObj(s.remote) || typeof s.remote.hostId !== "string" || !SSH_HOST_ID.test(s.remote.hostId) || !destOk(s.remote.dest) || Object.keys(s.remote).length !== 2)) return false;
    if ((s.scope === "host") !== (s.remote !== undefined) && s.scope !== "project") return false;
    if (typeof s.enabled !== "boolean" || !isObj(s.install) || !Number.isInteger(s.install.seq) || !isObj(s.limits) || !isObj(s.tools)) return false;
    if (typeof s.rev !== "number" || typeof s.createdAt !== "number" || typeof s.updatedAt !== "number") return false;
    if (s.approval !== undefined && (!isObj(s.approval) || typeof s.approval.hash !== "string" || typeof s.approval.at !== "number")) return false;
    // (Stage 10.7a, D531) the runtime paths it covers: a map of paths, or absent (an older piayn's)
    if (s.approval?.runtimes !== undefined && (!isObj(s.approval.runtimes) || Object.values(s.approval.runtimes).some((v) => typeof v !== "string"))) return false;
    // (Stage 10.7g) the upgrade's mark of the rule it was under: one of APPROVAL_LEGACY, only with `runtimes`
    if (s.approval?.legacy !== undefined && (!(APPROVAL_LEGACY as readonly unknown[]).includes(s.approval.legacy) || s.approval.runtimes === undefined)) return false;
    if (s.transport === "stdio") {
      if (!isObj(s.stdio) || s.http !== undefined) return false;
      validateLaunch(s.stdio.launch);
      if (s.remote && s.stdio.reachesHome !== false) return false; // (wave 7.6; Stage 7.7e, D407: a docker one is taken now)
      if (!Array.isArray(s.stdio.env) || !Array.isArray(s.stdio.passEnv) || !isObj(s.stdio.resolved)) return false;
      if (s.stdio.env.some((e: any) => !isObj(e) || typeof e.name !== "string" || !ENV_NAME.test(e.name) || (e.secret !== true && (e.secret !== false || typeof e.value !== "string")))) return false;
      for (const k of ["allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"]) if (typeof s.stdio[k] !== "boolean") return false;
      if (s.stdio.cwd !== "neutral" && s.stdio.cwd !== "project") return false;
    } else if (s.transport === "http") {
      if (!isObj(s.http) || s.stdio !== undefined || typeof s.http.origin !== "string" || !["public", "loopback", "tailnet", "private"].includes(s.http.net)) return false;
      if (!["none", "bearer"].includes(s.http.auth) || !Array.isArray(s.http.headers)) return false;
    } else return false;
    return true;
  } catch { return false; }
}

/**
 * data/mcp.json + data/mcp-secrets.json + data/mcp-state.json. Reads fail closed: no file = no server; a file that is
 * not JSON, not version 1 or not the right shape is logged, nothing runs and every write is refused (409
 * mcp_file_unusable) until it is fixed or removed and the server restarted; one bad entry is dropped (logged) and the
 * original mcp.json is copied once to mcp.json.bak-<ts> before the first write (one kept; the secrets file is never
 * copied). Every write is atomic and 600, and records both files' sha256 (mcp-state.json and memory) so a change from
 * outside is seen (configChanged, checked on the data folder's watch and before every run, test, install and read).
 * The write methods are for src/features/mcp.ts only.
 */
export class McpStore {
  private d: McpDoc = EMPTY_DOC();
  private sec: McpSecretsDoc = EMPTY_SECRETS();
  problem: FileProblem | null = null;
  configChanged: { at: number } | null = null;
  /** The shas the server wrote or accepted (persisted in mcp-state.json). */
  private expected = { mcpSha: NONE, secretsSha: NONE };
  /** The shas last seen on disk (or written while a change waits for its ack). */
  private lastDisk = { mcpSha: NONE, secretsSha: NONE };
  private dropped = false;
  private revN = 1;
  readonly boot = crypto.randomUUID();
  private listeners = new Set<(config: boolean) => void>();
  private watcher?: { close: () => void };
  private watchTimer?: ReturnType<typeof setTimeout>;
  readonly files: { mcp: string; secrets: string; state: string };
  constructor(private o: StoreOptions) {
    this.files = { mcp: join(o.data, "mcp.json"), secrets: join(o.data, "mcp-secrets.json"), state: join(o.data, "mcp-state.json") };
  }
  private now() { return this.o.now?.() ?? Date.now(); }
  /** The config's revision in this process (+1 on every change, the server's own or one seen on disk). */
  rev(): number { return this.revN; }
  /** Calls fn(config) after every change (config: true when the config itself changed). */
  onChange(fn: (config: boolean) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changedNow(config = true) {
    this.revN++;
    for (const f of this.listeners) { try { f(config); } catch {} }
  }

  /** Reads the three files (boot). */
  load(): void {
    this.readFiles();
    let state: any;
    try { state = JSON.parse(readFileSync(this.files.state, "utf8")); } catch { state = undefined; }
    const ok = isObj(state) && typeof state.mcpSha === "string" && typeof state.secretsSha === "string";
    this.expected = ok ? { mcpSha: state.mcpSha, secretsSha: state.secretsSha } : { mcpSha: NONE, secretsSha: NONE };
    this.lastDisk = { mcpSha: fileSha(this.files.mcp), secretsSha: fileSha(this.files.secrets) };
    if (this.lastDisk.mcpSha !== this.expected.mcpSha || this.lastDisk.secretsSha !== this.expected.secretsSha) {
      this.configChanged = { at: this.now() };
      this.o.log(`mcp: the MCP config files changed outside piayn (or have no record); nothing runs until the change is accepted in Settings > MCP`);
    }
  }
  private readFiles(): void {
    this.problem = null;
    this.dropped = false;
    this.d = EMPTY_DOC();
    this.sec = EMPTY_SECRETS();
    const read = (file: string, what: string, secret = false): any => {
      if (!existsSync(file)) return undefined;
      let raw: any;
      try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) {
        this.problem ??= "unreadable";
        // the secrets file's parser message can repeat an unquoted value: none is logged for it
        const why = secret ? "not valid JSON" : errLine(e);
        this.o.log(`mcp: ${file} cannot be used (${why}); no MCP server runs and nothing is written until it is fixed or removed`);
        return null;
      }
      if (isObj(raw) && typeof raw.version === "number" && raw.version > MCP_DOC_VERSION) {
        this.problem = "newer";
        this.o.log(`mcp: ${file} is from a newer piayn (version ${raw.version}); nothing is written over it`);
        return null;
      }
      if (!isObj(raw) || raw.version !== MCP_DOC_VERSION) {
        this.problem ??= "unreadable";
        this.o.log(`mcp: ${file} has an unknown format (${what}); no MCP server runs and nothing is written until it is fixed or removed`);
        return null;
      }
      return raw;
    };
    const m = read(this.files.mcp, "mcp.json");
    const s = read(this.files.secrets, "mcp-secrets.json", true);
    if (m) {
      if (!Array.isArray(m.servers) || !isObj(m.projects ?? {}) || !isObj(m.runtimes ?? {})) {
        this.problem ??= "unreadable";
        this.o.log(`mcp: ${this.files.mcp} has an unknown format; no MCP server runs and nothing is written until it is fixed or removed`);
      } else {
        const servers = m.servers.filter(serverOk) as McpServer[];
        const ids = new Set<string>();
        const unique = servers.filter((x) => !ids.has(x.id) && ids.add(x.id));
        const drop = m.servers.length - unique.length;
        if (drop) { this.dropped = true; this.o.log(`mcp: ${this.files.mcp}: dropped ${drop} entr${drop === 1 ? "y" : "ies"} that cannot be used`); }
        const projects: McpDoc["projects"] = {};
        for (const [pid, p] of Object.entries(m.projects ?? {})) {
          if (PROJECT_ID_SHAPE.test(pid) && isObj(p) && Array.isArray((p as any).disabledGlobals)) projects[pid] = { disabledGlobals: (p as any).disabledGlobals.filter((x: unknown) => typeof x === "string" && MCP_ID.test(x)) };
        }
        const runtimes: McpDoc["runtimes"] = {};
        for (const k of ["node", "uv", "docker"] as const) if (typeof m.runtimes?.[k] === "string" && isAbsolute(m.runtimes[k])) runtimes[k] = m.runtimes[k];
        this.d = { version: 1, servers: unique, projects, runtimes };
      }
    }
    if (s) {
      if (!isObj(s.servers)) {
        this.problem ??= "unreadable";
        this.o.log(`mcp: ${this.files.secrets} has an unknown format; no MCP server runs and nothing is written until it is fixed or removed`);
      } else {
        for (const [id, r] of Object.entries(s.servers)) {
          if (!MCP_ID.test(id) || !isObj(r)) continue;
          const row: SecretRow = {};
          const strMap = (x: unknown) => isObj(x) ? Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === "string" && v)) as Record<string, string> : undefined;
          const env = strMap(r.env), headers = strMap(r.headers);
          if (env && Object.keys(env).length) row.env = env;
          if (headers && Object.keys(headers).length) row.headers = headers;
          for (const k of ["bearer", "url", "origin"] as const) if (typeof r[k] === "string" && r[k]) row[k] = r[k];
          this.sec.servers[id] = row;
        }
      }
    }
    if (this.problem) { this.d = EMPTY_DOC(); this.sec = EMPTY_SECRETS(); }
    this.registerAll();
  }
  private registerAll(): void {
    for (const [id, r] of Object.entries(this.sec.servers)) this.registerRow(id, r);
  }
  /** Registers a row's values for masking, skipping any value or form that is a protected path or a part of one (T17; a row from disk never went through applySecrets). */
  private registerRow(id: string, r: SecretRow): void {
    const paths = [...(this.o.protectedPaths?.() ?? []), homedir()];
    const isProtected = (v: string) => protectedLike(v, paths);
    const skipped: string[] = [];
    for (const [n, v] of Object.entries(r.env ?? {})) skipped.push(...registerMcpSecret(v, `mcp ${id} env ${n}`, isProtected));
    for (const [n, v] of Object.entries(r.headers ?? {})) skipped.push(...registerMcpSecret(v, `mcp ${id} header ${n}`, isProtected));
    if (r.bearer) skipped.push(...registerMcpSecret(r.bearer, `mcp ${id} bearer`, isProtected));
    if (r.url) for (const v of urlSecrets(r.url)) skipped.push(...registerMcpSecret(v, `mcp ${id} url`, isProtected));
    if (skipped.length) this.o.log(`mcp: not masked (a path or a part of one): ${[...new Set(skipped)].join(", ")}`);
  }

  /**
   * Compares the files on disk with what the server wrote: a difference is a change from outside (configChanged {at},
   * the files read again so the confirm dialog shows what is on disk now). Answers whether the state changed.
   */
  check(): boolean {
    const disk = { mcpSha: fileSha(this.files.mcp), secretsSha: fileSha(this.files.secrets) };
    if (disk.mcpSha === this.expected.mcpSha && disk.secretsSha === this.expected.secretsSha) {
      if (!this.configChanged) return false;
      // put back exactly as accepted (someone undid the change): nothing waits any more
      this.configChanged = null;
      this.lastDisk = disk;
      this.readFiles();
      // (Stage 10.7g, SR8 F1) the upgrade's mark, held back while the change waited, is made now: this computer's with the
      // paths set (setRuntimes refused meanwhile: the ones of the upgrade), an SSH host's with none (an SSH host's edit
      // was not held back: its runtime may have changed meanwhile — closed, one approval if one is set)
      try {
        const local = this.markApprovals((s) => !s.remote, "now"), remote = this.markApprovals((s) => !!s.remote, "none");
        if (local.length + remote.length) this.o.log(`mcp: the MCP config was put back; ${local.length + remote.length} approval(s) recorded before 10.7a marked now (${[...local, ...remote].join(", ")}; an SSH host's with no runtime)`);
      } catch (e) { this.o.log(`mcp: the approvals recorded before 10.7a could not be marked (${errLine(e)})`); }
      this.changedNow();
      return true;
    }
    if (this.configChanged && disk.mcpSha === this.lastDisk.mcpSha && disk.secretsSha === this.lastDisk.secretsSha) return false;
    let at = this.now();
    if (this.configChanged && at <= this.configChanged.at) at = this.configChanged.at + 1;
    this.configChanged = { at };
    this.lastDisk = disk;
    this.readFiles();
    this.o.log("mcp: the MCP config files changed outside piayn; nothing runs until the change is accepted in Settings > MCP");
    this.changedNow();
    return true;
  }

  /**
   * Watches the data folder (as server.ts watches auth.json): an event on mcp.json or mcp-secrets.json runs check()
   * shortly after (the sha decides, never the event; events for the server's own writes find the shas it recorded).
   */
  watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.o.data, (_ev, f) => {
        if (f !== "mcp.json" && f !== "mcp-secrets.json") return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => { try { this.check(); } catch {} }, 50);
      });
    } catch {}
  }
  /** Stops the watch (the manager's close at teardown). */
  close(): void {
    clearTimeout(this.watchTimer);
    try { this.watcher?.close(); } catch {}
    this.watcher = undefined;
  }

  // reads (copies)
  doc(): McpDoc { return clone(this.d); }
  list(): McpServer[] { return clone(this.d.servers); }
  get(id: string): McpServer | undefined { const s = this.d.servers.find((x) => x.id === id); return s && clone(s); }
  /** Which secrets are stored for a server (no value): env names, header names, bearer, url, and the short ones. */
  secretsOf(id: string): { env: Record<string, { short: boolean }>; headers: Record<string, { short: boolean }>; bearer?: { short: boolean }; url: boolean } {
    const r = this.sec.servers[id] ?? {};
    const sh = (v: string) => ({ short: v.length < MIN_SECRET_LENGTH });
    return {
      env: Object.fromEntries(Object.entries(r.env ?? {}).map(([k, v]) => [k, sh(v)])),
      headers: Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k, sh(v)])),
      ...(r.bearer ? { bearer: sh(r.bearer) } : {}),
      url: !!r.url,
    };
  }
  missing(s: McpServer): string[] { return missingSecrets(s, this.sec.servers[s.id]); }
  /** The stored values of one server (for the transports that start it: Stage 3.7c env, 3.7e URL and headers). Never sent anywhere else. */
  secretValues(id: string): SecretRow { return clone(this.sec.servers[id] ?? {}); }
  /** For validation (a copy). */
  secretsDoc(): McpSecretsDoc { return clone(this.sec); }

  // writes (src/features/mcp.ts only)
  private writable(allowChanged = false): void {
    if (this.problem) throw refuse("mcp_file_unusable", "the MCP config file cannot be used; fix or remove it and restart");
    if (this.configChanged && !allowChanged) throw refuse("mcp_config_changed", "the MCP config files changed outside piayn; accept the change first");
  }
  /** Writes both files (atomic, 600) and records their sha (not while a change waits for its ack: the record stays the accepted one). */
  private commit(doc: McpDoc, sec: McpSecretsDoc, regs: [string, SecretRow][] = []): void {
    const mcpText = `${JSON.stringify(doc, null, 2)}\n`;
    const secText = `${JSON.stringify(sec, null, 2)}\n`;
    const next = { mcpSha: sha256hex(mcpText), secretsSha: sha256hex(secText) };
    if (this.dropped && existsSync(this.files.mcp)) {
      for (const f of readdirSync(this.o.data)) if (f.startsWith("mcp.json.bak-")) rmSync(join(this.o.data, f), { force: true });
      const bak = `${this.files.mcp}.bak-${this.now()}`;
      copyFileSync(this.files.mcp, bak);
      chmodSync(bak, 0o600);
      this.dropped = false;
    }
    // the in-memory record first: a watch event that arrives for these writes compares against it
    this.lastDisk = next;
    if (!this.configChanged) this.expected = next;
    writeFileAtomic(this.files.secrets, secText);
    writeFileAtomic(this.files.mcp, mcpText);
    if (!this.configChanged) writeFileAtomic(this.files.state, `${JSON.stringify(this.expected)}\n`);
    this.d = doc;
    this.sec = sec;
    for (const [id, r] of regs) this.registerRow(id, r);
    this.changedNow();
  }

  /** Adds a server built by buildServer with its secret row (checked by applySecrets). */
  create(server: McpServer, row: SecretRow): void {
    this.writable();
    if (this.d.servers.length >= MCP_LIMITS.servers) throw refuse("mcp_too_many", `at most ${MCP_LIMITS.servers} servers`, { max: MCP_LIMITS.servers });
    const doc = clone(this.d), sec = clone(this.sec);
    doc.servers.push(server);
    if (Object.keys(row).length) sec.servers[server.id] = row; else delete sec.servers[server.id];
    this.commit(doc, sec, [[server.id, row]]);
  }
  /**
   * Replaces a server (an edit built by buildServer, or a route's own change) and, when given, its secret row. The
   * approval is always the stored row's (a caller's copy may be stale: a revoke or an ack in between); only
   * setApproval changes it.
   */
  replace(server: McpServer, row?: SecretRow, opts: { allowChanged?: boolean; approval?: true } = {}): void {
    this.writable(opts.allowChanged);
    const doc = clone(this.d), sec = clone(this.sec);
    const i = doc.servers.findIndex((s) => s.id === server.id);
    if (i < 0) throw refuse("no_such_mcp", "no such MCP server");
    server = clone(server);
    if (!opts.approval) { const stored = doc.servers[i]!.approval; if (stored) server.approval = { ...stored }; else delete server.approval; }
    doc.servers[i] = server;
    if (row) { if (Object.keys(row).length) sec.servers[server.id] = row; else delete sec.servers[server.id]; }
    this.commit(doc, sec, row ? [[server.id, row]] : []);
  }
  /** Removes a server, its secrets and every project's "off" mark for it. */
  remove(id: string): void {
    this.writable();
    const doc = clone(this.d), sec = clone(this.sec);
    if (!doc.servers.some((s) => s.id === id)) throw refuse("no_such_mcp", "no such MCP server");
    doc.servers = doc.servers.filter((s) => s.id !== id);
    delete sec.servers[id];
    for (const p of Object.values(doc.projects)) p.disabledGlobals = p.disabledGlobals.filter((x) => x !== id);
    for (const [pid, p] of Object.entries(doc.projects)) if (!p.disabledGlobals.length) delete doc.projects[pid];
    this.commit(doc, sec);
  }
  /**
   * protectedPaths() as the store was given it (src/features/mcp.ts: the registered projects' folders from the routes'
   * in-memory ProjectStore, then $PIAYN_HOME), or undefined without it. Stage 3.7c: the manager's host guards read the
   * projects from it while its attach has no `list` (projects.json is a file a project holding $PIAYN_HOME can write).
   */
  protectedFolders(): readonly string[] | undefined { return this.o.protectedPaths?.(); }
  /**
   * (Stage 10.7a, D531) What an approval reads besides the server: Settings > MCP's runtime paths as stored now and the
   * SSH hosts' (StoreOptions.hostRuntime). Every hash and approval check takes this one.
   */
  approvalCtx(): ApprovalCtx {
    const rt = this.d.runtimes, host = this.o.hostRuntime;
    return { runtimes: { ...rt }, hostRuntime: (id) => host?.(id) };
  }
  /**
   * The approval record: the hash the confirm dialog showed, or null to revoke (revoking is allowed while a change waits).
   * (Stage 10.7a, D531) with the runtime paths a person set that it covers now (approvalRuntimes; {} when none): the mark
   * of an approval made since 10.7a.
   */
  setApproval(id: string, hash: string | null): McpServer {
    const s = this.get(id);
    if (!s) throw refuse("no_such_mcp", "no such MCP server");
    if (hash === null) delete s.approval; else s.approval = { hash, at: this.now(), runtimes: approvalRuntimes(s, this.approvalCtx()) };
    this.replace(s, undefined, { allowChanged: hash === null, approval: true });
    return s;
  }
  /**
   * (Stage 10.7a, D531; Stage 10.7g, SR8 F1) The upgrade, once per approval, at the first moment the config can be written:
   * every record an older piayn wrote (no `runtimes`) among the servers `which` picks gets `runtimes` — the paths set now
   * (`take` "now": this computer's at the boot, an SSH host's once the SSH side is there to say its runtime, before any
   * request) or none ("none": an SSH host's after a put-back, check()) — and `legacy`, the rule its hash is under then
   * (approvalLegacy: "bare" / "older" keep it approved while those paths stay; "changed": no rule held, so undoing an edit
   * later never takes the paths of that later time). An upgrade alone needs no new approval; a change after it does, a
   * restart after it too (nothing is left unmarked to take a later path). (Stage 10.7g, SR5b O2) A record 10.7a marked
   * (`runtimes`, no `legacy`, its hash not the one of now with its runtimes) gets its `legacy` the same way, once.
   * Nothing while the config cannot be written (an outside change: its ack clears every approval; a put-back marks).
   * Returns the ids given `runtimes` now.
   */
  markApprovals(which: (s: McpServer) => boolean, take: "now" | "none" = "now"): string[] {
    if (this.problem || this.configChanged) return [];
    const ctx = this.approvalCtx();
    const doc = clone(this.d);
    const marked: string[] = [];
    let changed = false;
    for (const s of doc.servers) {
      const a = s.approval;
      if (!a || a.legacy !== undefined || !which(s)) continue;
      const runtimes = a.runtimes ?? (take === "now" ? approvalRuntimes(s, ctx) : {});
      const legacy = approvalLegacy({ ...s, approval: a }, runtimes, ctx);
      if (a.runtimes === undefined) marked.push(s.id);
      else if (legacy === undefined) continue; // (an approval since 10.7a: the hash of now with its runtimes)
      a.runtimes = runtimes;
      if (legacy) a.legacy = legacy;
      changed = true;
    }
    if (changed) this.commit(doc, clone(this.sec));
    return marked;
  }
  /** (Stage 10.7g, SR5b O2) The approvals that still hold on a hash from before 10.7a (legacy "bare" / "older") among `which`'s. */
  legacyApprovals(which: (s: McpServer) => boolean): string[] {
    return this.d.servers.filter((s) => which(s) && (s.approval?.legacy === "bare" || s.approval?.legacy === "older")).map((s) => s.id);
  }
  /** A global server on or off in one project. */
  setProjectOff(id: string, projectId: string, off: boolean): void {
    this.writable();
    const doc = clone(this.d);
    const cur = doc.projects[projectId]?.disabledGlobals ?? [];
    const next = off ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    if (next.length === cur.length && next.every((x, i) => x === cur[i])) return;
    if (next.length) doc.projects[projectId] = { disabledGlobals: next }; else delete doc.projects[projectId];
    this.commit(doc, clone(this.sec));
  }
  /** The UI's runtime paths and every stdio server's resolved paths after a rescan (the caller computes them). */
  setRuntimes(runtimes: McpDoc["runtimes"], resolved: Record<string, ResolvedPaths>): string[] {
    this.writable();
    const doc = clone(this.d);
    doc.runtimes = runtimes;
    const changed: string[] = [];
    for (const s of doc.servers) {
      const r = resolved[s.id];
      if (!s.stdio || !r || canonicalJson(r) === canonicalJson(s.stdio.resolved)) continue;
      s.stdio.resolved = r;
      s.rev++;
      s.updatedAt = this.now();
      changed.push(s.id);
    }
    if (canonicalJson(doc) !== canonicalJson(this.d)) this.commit(doc, clone(this.sec));
    return changed;
  }
  /** A removed project: its servers (and secrets) and its "off" marks go. Returns the removed server ids. */
  removeProject(projectId: string): string[] {
    const ids = this.d.servers.filter((s) => s.scope === "project" && s.projectId === projectId).map((s) => s.id);
    if (!ids.length && !this.d.projects[projectId]) return [];
    this.writable();
    const doc = clone(this.d), sec = clone(this.sec);
    doc.servers = doc.servers.filter((s) => !ids.includes(s.id));
    for (const id of ids) delete sec.servers[id];
    delete doc.projects[projectId];
    this.commit(doc, sec);
    return ids;
  }
  /**
   * (wave 7.6, D403) A removed SSH host: its host servers (and secrets) go, and every project's "off" mark of them.
   * Returns the removed server ids.
   */
  removeHost(hostId: string): string[] {
    const ids = this.d.servers.filter((s) => s.scope === "host" && s.remote?.hostId === hostId).map((s) => s.id);
    if (!ids.length) return [];
    this.writable();
    const doc = clone(this.d), sec = clone(this.sec);
    doc.servers = doc.servers.filter((s) => !ids.includes(s.id));
    for (const id of ids) delete sec.servers[id];
    for (const [pid, p] of Object.entries(doc.projects)) {
      p.disabledGlobals = p.disabledGlobals.filter((x) => !ids.includes(x));
      if (!p.disabledGlobals.length) delete doc.projects[pid];
    }
    this.commit(doc, sec);
    return ids;
  }
  /** (wave 7.6) At startup: the host servers of SSH hosts that are gone (`known`: the host list's ids). Returns the removed ids. */
  sweepHosts(known: ReadonlySet<string>): string[] {
    if (this.problem || this.configChanged) return [];
    const gone = new Set(this.d.servers.filter((s) => s.scope === "host" && s.remote && !known.has(s.remote.hostId)).map((s) => s.remote!.hostId));
    return [...gone].flatMap((h) => this.removeHost(h));
  }
  /** At startup: the servers and marks of projects that are gone (kept: every id projects.json holds). Returns the removed server ids. */
  sweep(known: ReadonlySet<string>): string[] {
    if (this.problem || this.configChanged) return [];
    const gone = new Set([
      ...this.d.servers.filter((s) => s.scope === "project" && !known.has(s.projectId!)).map((s) => s.projectId!),
      ...Object.keys(this.d.projects).filter((p) => !known.has(p)),
    ]);
    return [...gone].flatMap((p) => this.removeProject(p));
  }
  /**
   * Accepts the files on disk (the confirm dialog showed `at`'s change): records both shas and clears every server's
   * approval, since an approval the server did not write cannot be trusted. 409 mcp_approval_stale for another `at`.
   */
  ack(at: number): { cleared: number } {
    this.check();
    if (!this.configChanged) return { cleared: 0 };
    if (at !== this.configChanged.at) throw refuse("mcp_approval_stale", "the files changed again since the dialog opened");
    const disk = { mcpSha: fileSha(this.files.mcp), secretsSha: fileSha(this.files.secrets) };
    this.configChanged = null;
    this.expected = disk;
    this.lastDisk = disk;
    if (this.problem) {
      writeFileAtomic(this.files.state, `${JSON.stringify(this.expected)}\n`);
      this.changedNow();
      return { cleared: 0 };
    }
    const doc = clone(this.d);
    let cleared = 0;
    for (const s of doc.servers) if (s.approval) { delete s.approval; cleared++; }
    this.commit(doc, clone(this.sec));
    return { cleared };
  }
}
