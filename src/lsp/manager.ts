// The language servers of the projects (Stage 3.9p, D176; the wiki's LSP design page §2, §7): one server per
// (project, language server), shared by every session of the project and every worktree of it (the owner's choice,
// 2026-10-26): a worktree is one more workspace folder of that server (workspace/didChangeWorkspaceFolders), added the
// first time a session working there uses it and removed only when the last such session is deleted. A server is never
// stopped for memory or idleness (the owner's choice): Settings > LSP shows each one's state, memory and folders and
// can restart or stop it; a stopped or crashed one starts again on its next use (a crash backs off: 2, 4, … 60 s).
// A server starts where the project's files are, through its backend (src/backend.ts spawn / lspHost): a local
// project's on this computer (Stage 6.4a), an SSH remote project's on its host (Stage 3.9q). Documents are synced by
// content: before each use the file is read through the backend's file helper and opened, or changed when its text
// differs from what the server has (so edits by bash, by the user or by another session are seen); diagnostics are the
// server's textDocument/publishDiagnostics, kept per document.
import { createHash } from "node:crypto";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { ProjectBackend } from "../backend.ts";
import { maskAll, maskClip } from "../mask.ts";
import { rssTreesKbAsync } from "../platform/proc.ts";
import type { LongProc } from "../project-runner.ts";
import { refuse } from "../refusal.ts";
import { FILE_INFOS_MAX } from "../fs-ops.ts";
import { lspPackage, lspPackagesDir, LSP_PACKAGES, type LspPackage } from "./bundle.ts";
import { lspBinDir } from "./binaries.ts";
import { LspClient, LspError } from "./client.ts";
import { hasCargo, rustProject } from "./rust-project.ts";
import { lspRuntime, serverFor, type LspServerDef, type LspServerId } from "./servers.ts";

/** A project as the manager needs it. */
export type LspProject = { id: string; name?: string; path: string; host?: string };
/** Where a session works: its project, the project's backend and the session's folder (the root or its worktree). */
export type LspTarget = { project: LspProject; backend: ProjectBackend; folder: string; session: string };

export type LspState = "starting" | "running" | "stopped" | "failed" | "unavailable";
export type LspStatus = {
  key: string; projectId: string; projectName: string; host?: string; serverId: LspServerId; server: string; version?: string;
  state: LspState; pid?: number; memoryMB?: number; startedAt?: number; restarts: number; folders: string[]; openDocs: number;
  typescript?: "project" | "shipped"; lastError?: string; stderr?: string;
  /** (Stage 11.8a) lastError's code and values: Settings > LSP's text (lastError, English, for the model and the log) */
  error?: LspFault;
};
/** A last error's code (err.<code> on the page) and its values: detail (the program's own words), command, code (an exit code). */
export type LspFault = { code: LspErrorCode; params?: Record<string, string | number> };
/** (Stage 11.8q, D590) A last error's codes: the page's lsp.err.* (web/features/lsp/LspPane.tsx). */
export const LSP_ERRORS = {
  lsp_not_here: {}, lsp_not_installed: {}, lsp_prepare_failed: {}, lsp_start_failed: {}, lsp_protocol: {}, lsp_init_failed: {},
  lsp_not_found: {}, lsp_killed: {}, lsp_exited: {},
} as const;
export type LspErrorCode = keyof typeof LSP_ERRORS;

/** How long initialize may take (a big workspace: rust-analyzer, tsserver on a large repository). */
const INIT_TIMEOUT_MS = 120_000;
/** The end of a server's stderr kept (a ring; stderrCut: its start was cut off, so its first word is a fragment). */
const STDERR_KEEP = 8192;
/** An unavailable server (not found, nothing shipped) is tried again after this long. */
const UNAVAILABLE_RETRY_MS = 5 * 60_000;
/** A crashed server's next start waits 2^n s (n: crashes in a row), at most this long. */
const MAX_BACKOFF_MS = 60_000;
/** How long a request waits for a server still loading its workspace (rust-analyzer's serverStatus). */
const LOAD_WAIT_MS = 90_000;
/**
 * (Stage 6.6i, D357) How long a running server whose stdin refused a write (EPIPE) may take to exit by itself before it
 * is killed for that write: a server that has just exited refuses writes before this process sees its exit.
 */
export const WRITE_GRACE_MS = 1000;
/**
 * (Stage 11.4q, AU3 #7) The documents a server holds open: a new one past this closes the least recently used one
 * (didClose). Every open one is the server's to keep checking after each edit, for its whole life (it is never stopped
 * for idleness): they stayed open until then.
 */
export const MAX_OPEN_DOCS = 200;
/** How long a request sent once initialized (LspStart.after) may take. */
const AFTER_TIMEOUT_MS = 30_000;
/** (Stage 12.6j) The package folders below the workspace folders a server keeps looking at (restartOn), at most. */
export const MAX_PACKAGE_ROOTS = 32;
/** (Stage 12.6j) How many folders above a document opened are looked at for its package, at most (the nearest). */
const PACKAGE_DEPTH = 12;
/** (Stage 12.6j) What marks a package folder besides the restartOn names: one not installed yet (its first install). */
const PACKAGE_MARK = "package.json";

export const fileUri = (p: string) => pathToFileURL(p).href;
export const uriPath = (u: string): string | undefined => { try { return u.startsWith("file:") ? fileURLToPath(u) : undefined; } catch { return undefined; } };
const sha = (s: string) => createHash("sha1").update(s).digest("hex");

type Doc = { version: number; hash: string; text: string };
/**
 * (Stage 12.6j) A folder's restartOn files as last seen: `full`, every name's (lockStamp); `quick`, what a use looks at —
 * the folder's own mtime and the files of `files` (the restartOn files that were there).
 */
type LockStamp = { full: string; quick: string; files: string[] };
type Info = { kind: string; size: number; mtimeMs: number } | undefined;
/** (Stage 12.6j) A quick stamp from the folder's fileInfo and its lockfiles' (LockStamp.quick). */
const quickOf = (self: Info, files: Info[]) => [self, ...files].map((v) => (v ? `${v.kind}:${v.size}:${v.mtimeMs}` : "-")).join("|");
/** (Stage 12.6j) A folder's LockStamp from its fileInfo and its restartOn names' (`info[k]`: names[k]'s). */
function stampOf(names: readonly string[], self: Info, info: Info[]): LockStamp {
  const files = names.filter((_, k) => info[k]?.kind === "file");
  const full = names.map((n, k) => { const v = info[k]; return `${n}:${!v ? "-" : v.kind === "file" ? `${v.size}:${v.mtimeMs}` : v.kind}`; }).join("|");
  return { full, files, quick: quickOf(self, files.map((n) => info[names.indexOf(n)])) };
}
type Diags = { seq: number; diags: any[] };

export class LspInstance {
  state: LspState = "stopped";
  proc: LongProc | undefined;
  client: LspClient | undefined;
  private starting: Promise<void> | undefined;
  /** absolute folder -> the sessions that work there (the root has none: always a folder) */
  readonly folders = new Map<string, Set<string>>();
  readonly docs = new Map<string, Doc>();
  readonly diags = new Map<string, Diags>();
  private publishSeq = 0;
  private waiters = new Set<() => void>();
  private chain: Promise<unknown> = Promise.resolve();
  startedAt: number | undefined;
  restarts = 0;
  crashes = 0;
  failedAt = 0;
  lastError: string | undefined;
  /** lastError's code and values (set with it) */
  fault: LspFault | undefined;
  stderrTail = "";
  stderrCut = false;
  version: string | undefined;
  typescript: "project" | "shipped" | undefined;
  /** rust-analyzer where there is no cargo (Stage 3.9s): the settings with the crates piayn described (src/lsp/rust-project.ts) */
  rustSettings: Record<string, unknown> | undefined;
  /** experimental/serverStatus (rust-analyzer): false while it loads or indexes; undefined: the server never says */
  quiescent: boolean | undefined;
  private stopping = false;
  /** (Stage 11.4q, AU3 #3) one more on every stop: a start it met kills what it spawns after it */
  private gen = 0;
  /**
   * (Stage 12.6f, D655) folder -> its restartOn files as they were when the server started (or the folder joined it, or
   * was found a package folder, Stage 12.6j)
   */
  private lockStamps = new Map<string, LockStamp>();
  private lockLook: Promise<unknown> | undefined;
  /** (Stage 12.6j) the package folders found below the workspace folders (packageRoots), kept across restarts */
  private readonly packageRoots = new Set<string>();
  /** (Stage 12.6j) a folder looked at for a package -> its mtime then (looked at again when it changed) */
  private readonly packageSeen = new Map<string, number>();

  constructor(readonly key: string, public project: LspProject, public backend: ProjectBackend, readonly def: LspServerDef, private log: (l: string) => void) {
    this.folders.set(project.path, new Set());
  }

  /** The server running (started, or started again after a stop or a crash); throws LspError when it cannot be. */
  async ready(): Promise<LspClient> { return (await this.readyFor({})).client; }
  /**
   * ready(), and (Stage 12.6k) for a use: `looked`, this use's lockfiles already looked at (a sync of the same use: one
   * look a use, Stage 12.6f's relock); `path`, a document the use opens, whose package folders the look takes in its own
   * helper calls (`rooted`: it did).
   */
  private async readyFor(o: { looked?: boolean; path?: string }): Promise<{ client: LspClient; rooted: boolean }> {
    let rooted = false;
    if (this.state === "running" && this.client && !this.client.closed) {
      if (!this.def.restartOn || o.looked) return { client: this.client, rooted };
      rooted = await this.relock(o.path);
      if (this.state === "running" && this.client && !this.client.closed) return { client: this.client, rooted };
    }
    if (this.starting) { await this.starting; return this.readyFor(o); }
    const now = Date.now();
    if (this.state === "unavailable" && now - this.failedAt < UNAVAILABLE_RETRY_MS) throw refuse(LspError, "unavailable", this.lastError ?? `${this.def.name} is not available`);
    if (this.state === "failed") {
      const wait = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** Math.min(this.crashes, 6)) - (now - this.failedAt);
      if (wait > 0) throw refuse(LspError, "restarting", `${this.def.name} stopped (${this.lastError ?? "crashed"}); it starts again in ${Math.ceil(wait / 1000)} s`);
    }
    this.starting = this.start().finally(() => { this.starting = undefined; });
    await this.starting;
    if (this.state !== "running" || !this.client) throw refuse(LspError, this.state === "unavailable" ? "unavailable" : "failed", this.lastError ?? `${this.def.name} did not start`);
    return { client: this.client, rooted };
  }

  private async start(): Promise<void> {
    const gen = this.gen;
    this.state = "starting";
    this.lastError = undefined;
    this.fault = undefined;
    this.stderrTail = "";
    this.stderrCut = false;
    this.docs.clear(); this.diags.clear();
    this.quiescent = this.def.id === "rust" ? false : undefined; // (rust-analyzer reports its status: loading until it says so)
    const b = this.backend, root = this.project.path;
    let host: { bundle: string; pkg?: Partial<Record<LspPackage, string>>; env?: Record<string, string> } = { bundle: "" };
    // (Stage 7.2a, D381: bun with no .env file, for the server and the bun processes it starts; servers.ts lspRuntime)
    let runtime: { argv: string[]; env: Record<string, string> } = { argv: [], env: {} };
    if (this.def.bundled) {
      if (!b.lspHost) return this.unavailable(`${this.def.name} is not available for this project`, { code: "lsp_not_here" });
      if (b.kind === "local" && LSP_PACKAGES.some((n) => !lspPackage(n))) return this.unavailable(`${this.def.name} is not installed with piayn (run bun install in piayn's folder, or install piayn again)`, { code: "lsp_not_installed" });
      try { const h = await b.lspHost(); host = h; runtime = lspRuntime(h); } catch (e: any) { const detail = maskClip(hidePaths(String(e?.message ?? e)), 300); return this.unavailable(`${this.def.name}: ${detail}`, { code: "lsp_prepare_failed", params: { detail } }); }
    }
    if (!b.spawn) return this.unavailable(`${this.def.name} cannot run for this project`, { code: "lsp_not_here" });
    let binary: string | undefined;
    if (this.def.binary) {
      if (!b.lspBinary) return this.unavailable(`${this.def.name} cannot be installed for this project`, { code: "lsp_not_here" });
      try { binary = await b.lspBinary(this.def.binary); } catch (e: any) { const detail = maskClip(hidePaths(String(e?.message ?? e)), 300); return this.unavailable(`${this.def.name} could not be installed: ${detail}`, { code: "lsp_prepare_failed", params: { detail } }); }
    }
    let projectTs: string | undefined;
    if (this.def.id === "typescript") {
      const lib = `${root}/node_modules/typescript/lib`;
      projectTs = (await b.pathKind(`${lib}/tsserver.js`, { follow: true }).catch(() => "missing")) === "file" ? lib : undefined;
      this.typescript = projectTs ? "project" : "shipped";
    }
    let { argv, init, after } = this.def.start({ runtime: runtime.argv, bundle: host.bundle, ...(host.pkg ? { pkg: host.pkg } : {}), projectTs, binary, root });
    // (Stage 12.6f, D655: before the spawn, so a change while it starts restarts it at the next use)
    this.lockStamps = new Map();
    if (this.def.restartOn) {
      const dirs = [...this.folders.keys(), ...this.packageRoots];
      const stamps = await this.lockStampsOf(dirs);
      dirs.forEach((d, k) => this.lockStamps.set(d, stamps[k]!));
    }
    this.rustSettings = undefined;
    if (this.def.id === "rust" && !(await hasCargo(b))) {
      this.rustSettings = await this.rustConfig();
      init = { ...((init as object) ?? {}), ...this.rustSettings };
    }
    let proc: LongProc;
    // (Stage 11.6e, D579: no LANG / LC_ALL of its own — the sandbox's C.UTF-8, which macOS lacks; the backend's commands' locale)
    try { proc = await b.spawn(argv, { cwd: root, env: { ...(host.env ?? {}), ...runtime.env } }); }
    catch (e: any) { const detail = maskClip(hidePaths(String(e?.message ?? e)), 300); return this.fail(`could not start: ${detail}`, { code: "lsp_start_failed", params: { detail } }); }
    // (Stage 11.4q, AU3 #3) stopped while it started (a bundle or binary on its way, the spawn under way): the stop saw
    // no process to end, so this one would run on with no owner (a switched-off lsp, a removed project's server)
    if (gen !== this.gen) { proc.kill(); this.state = "stopped"; return; }
    this.proc = proc;
    this.startedAt = Date.now();
    this.stopping = false;
    const client = new LspClient({ write: (x) => proc.write(x), end: () => proc.end() }, {
      onNotify: (m, p) => this.notified(m, p),
      onRequest: (m, p) => this.serverRequest(m, p),
      onBroken: (why, write) => {
        // (Stage 6.6i, D357) a write the server no longer reads, while it runs: most often it has just exited (a crash)
        // and the write came before its exit was seen, so its exit code and stderr are why it stopped, not the write
        // ("protocol error: write failed: EPIPE" hid them). It gets WRITE_GRACE_MS to exit; one still there then is
        // killed for the write. A bad frame, or a failed write while it starts, kills it at once.
        if (write && this.state === "running") {
          const t = setTimeout(() => { if (this.proc === proc) this.broken(why); proc.kill(); }, WRITE_GRACE_MS);
          (t as any).unref?.();
          void proc.exited.then(() => clearTimeout(t), () => clearTimeout(t));
          return;
        }
        this.broken(why); proc.kill();
      },
    });
    this.client = client;
    void (async () => { try { for await (const c of proc.stdout as any) client.data(c); } catch {} })();
    void (async () => {
      const dec = new TextDecoder();
      // (raw: masked when shown, whole, Stage 5.6q)
      try {
        for await (const c of proc.stderr as any) {
          const t = this.stderrTail + dec.decode(c, { stream: true });
          if (t.length > STDERR_KEEP) this.stderrCut = true;
          this.stderrTail = t.slice(-STDERR_KEEP);
        }
      } catch {}
    })();
    void proc.exited.then((code) => this.exited(proc, code));
    try {
      const folders = [...this.folders.keys()].map((f) => ({ uri: fileUri(f), name: f }));
      const res: any = await client.request("initialize", {
        processId: null, clientInfo: { name: "piayn" }, locale: "en",
        rootUri: fileUri(root), rootPath: root, workspaceFolders: folders,
        initializationOptions: init,
        capabilities: {
          general: { positionEncodings: ["utf-16"] },
          workspace: { workspaceFolders: true, configuration: true, symbol: {}, workspaceEdit: { documentChanges: true }, didChangeWatchedFiles: { dynamicRegistration: false } },
          textDocument: {
            synchronization: { didSave: false, willSave: false },
            publishDiagnostics: { relatedInformation: false, versionSupport: false },
            definition: {}, implementation: {}, references: {}, rename: { prepareSupport: false },
            hover: { contentFormat: ["plaintext", "markdown"] },
            documentSymbol: { hierarchicalDocumentSymbolSupport: true },
          },
          window: { workDoneProgress: false },
          // rust-analyzer says when it has loaded the workspace (quiescent): its answers before that are empty
          experimental: { serverStatusNotification: true },
        },
      }, INIT_TIMEOUT_MS);
      client.notify("initialized", {});
      for (const r of after ?? []) {
        try { await client.request(r.method, r.params, AFTER_TIMEOUT_MS); }
        catch (e: any) { if (this.proc !== proc) return; this.log(`lsp: ${this.def.name} of project ${this.project.id}: ${r.method} failed: ${maskClip(hidePaths(String(e?.message ?? e)), 300)}`); }
      }
      this.version = [res?.serverInfo?.name, res?.serverInfo?.version].filter(Boolean).join(" ") || undefined;
      if (this.proc !== proc) return; // (stopped meanwhile)
      this.state = "running";
      this.log(`lsp: ${this.def.name} started for project ${this.project.id}${this.typescript ? ` (typescript: ${this.typescript})` : ""}`);
    } catch (e: any) {
      if (this.proc === proc) {
        if (this.lastError === undefined) {
          const detail = maskClip(hidePaths(String(e?.message ?? e)), 300);
          this.lastError = `initialize failed: ${detail}`; this.fault = { code: "lsp_init_failed", params: { detail } };
        }
        proc.kill();
        await proc.exited.catch(() => null);
      }
    }
  }

  private unavailable(why: string, fault: LspFault): void {
    this.state = "unavailable"; this.lastError = hidePaths(why); this.fault = fault; this.failedAt = Date.now();
  }
  private fail(why: string, fault: LspFault | undefined): void {
    this.state = "failed"; this.lastError = hidePaths(why); this.fault = fault; this.failedAt = Date.now(); this.crashes++;
  }
  private broken(why: string): void {
    this.lastError = `protocol error: ${why}`; this.fault = { code: "lsp_protocol", params: { detail: hidePaths(why) } };
  }
  private exited(proc: LongProc, code: number | null): void {
    if (this.proc !== proc) return;
    this.client?.close(`${this.def.name} exited`);
    this.proc = undefined;
    this.wake();
    if (this.stopping) { this.state = "stopped"; this.stopping = false; return; }
    // the last line of the ring masked whole (a credential or a known secret may run across lines; a cut ring's fragment
    // marked), then cut
    const tail = maskClip(hidePaths(maskClip(this.stderrTail.trim(), Infinity, this.stderrCut ? { cut: "start" } : {}).split("\n").at(-1) ?? ""), 300);
    const detail: { detail?: string } = tail ? { detail: tail } : {};
    if (code === 127) { this.unavailable(`${commandName(this.def)} was not found where the project is${tail ? `: ${tail}` : ""}`, { code: "lsp_not_found", params: { command: commandName(this.def), ...detail } }); return; }
    const ran = this.startedAt ? Date.now() - this.startedAt : 0;
    if (this.lastError !== undefined) this.fail(this.lastError, this.fault);
    else this.fail(`exited${code === null ? " (killed)" : ` with code ${code}`}${tail ? `: ${tail}` : ""}`, code === null ? { code: "lsp_killed", params: detail } : { code: "lsp_exited", params: { code, ...detail } });
    if (ran > 5 * 60_000) this.crashes = 1; // a long run before the crash: start again soon
    this.restarts++;
    this.log(`lsp: ${this.def.name} of project ${this.project.id} stopped: ${this.lastError}`);
  }

  /** Stops the server (a person's Stop, a removed project, the server's stop); the next use starts it again. */
  async stop(): Promise<void> {
    this.gen++;
    const proc = this.proc, client = this.client;
    if (!proc) { if (this.state !== "unavailable") this.state = "stopped"; return; }
    this.stopping = true;
    if (client && !client.closed && this.state === "running") {
      try { await client.request("shutdown", null, 3000); client.notify("exit", null); } catch {}
    }
    const t = setTimeout(() => proc.kill(), 2000);
    await proc.exited.catch(() => null);
    clearTimeout(t);
  }
  /** A person's Restart: stop, then start now (the backoff and an unavailable mark are cleared). */
  async restart(): Promise<void> {
    await this.stop();
    this.crashes = 0; this.failedAt = 0;
    if (this.state === "unavailable") this.state = "stopped";
    this.restarts++;
    await this.ready().catch(() => undefined);
  }

  /** A path's fileInfo value (undefined: none to be read). */
  private async info(path: string): Promise<Info> {
    const r: any = await this.backend.fs.call("fileInfo", [path]).catch(() => undefined);
    return r?.ok ? r.value : undefined;
  }
  /**
   * (Stage 12.6k) Paths' fileInfo values in order, in one helper call (src/fs-ops.ts fileInfos; FILE_INFOS_MAX a call):
   * one round trip on an SSH host, whose few helpers would answer one call each in turn (src/ssh/types.ts
   * SSH_LIMITS.fsHelpers). A helper that does not answer it (a fake one): one fileInfo a path, as before.
   */
  private async infos(paths: string[]): Promise<Info[]> {
    const parts: string[][] = [];
    for (let k = 0; k < paths.length; k += FILE_INFOS_MAX) parts.push(paths.slice(k, k + FILE_INFOS_MAX));
    const got = await Promise.all(parts.map(async (part): Promise<Info[]> => {
      const r: any = await this.backend.fs.call("fileInfos", [part]).catch(() => undefined);
      if (r?.ok && Array.isArray(r.value) && r.value.length === part.length) return r.value.map((v: any) => v ?? undefined);
      return Promise.all(part.map((p) => this.info(p)));
    }));
    return got.flat();
  }
  /**
   * (Stage 12.6f, D655) Folders' restartOn files: each one's kind, and a file's size and mtime ("-" when none is to be
   * read). A directory's kind only: node_modules made or removed (a fresh install that leaves the lockfile as it was),
   * not its mtime, which any tool's cache folder made in it would change. (Stage 12.6j) With the folder's own mtime, the
   * quick stamp a use compares. (Stage 12.6k) Paths of every folder in one call.
   */
  private async lockStampsOf(dirs: string[]): Promise<LockStamp[]> {
    const names = this.def.restartOn ?? [], per = 1 + names.length;
    const got = await this.infos(dirs.flatMap((d) => [d, ...names.map((n) => `${d}/${n}`)]));
    return dirs.map((_, k) => { const [self, ...info] = got.slice(k * per, (k + 1) * per); return stampOf(names, self, info); });
  }
  /**
   * (Stage 12.6j) The folders above a document (`path`) that may be its package folders: up to the workspace folder
   * holding it (not that one, a root itself; at most PACKAGE_DEPTH of them; none inside a node_modules folder), those
   * not known already.
   */
  private packageDirs(path: string): string[] {
    let folder: string | undefined;
    for (const f of this.folders.keys()) if (path.startsWith(f + "/") && (!folder || f.length > folder.length)) folder = f;
    if (!folder) return [];
    const parts = path.slice(folder.length + 1).split("/").slice(0, -1);
    const cut = parts.indexOf("node_modules");
    return (cut < 0 ? parts : parts.slice(0, cut)).map((_, k, a) => `${folder}/${a.slice(0, k + 1).join("/")}`).reverse().slice(0, PACKAGE_DEPTH)
      .filter((d) => !this.packageRoots.has(d) && !this.folders.has(d));
  }
  /** (Stage 12.6j) Of package folder candidates and their fileInfo: those not looked at with that mtime (now marked looked at). */
  private packageAnew(dirs: string[], selves: Info[]): { d: string; self: Info }[] {
    const out: { d: string; self: Info }[] = [];
    dirs.forEach((d, k) => {
      const self = selves[k];
      if (!self || self.kind !== "directory" || this.packageSeen.get(d) === self.mtimeMs) return;
      this.packageSeen.set(d, self.mtimeMs);
      out.push({ d, self });
    });
    return out;
  }
  /** The paths packageFound looks at for those folders. */
  private packageNames(): string[] { return [...(this.def.restartOn ?? []), PACKAGE_MARK]; }
  /** (Stage 12.6j) A folder holding a restartOn name or a package.json is a package folder: its files noted now. */
  private packageFound(anew: { d: string; self: Info }[], marks: Info[]): void {
    const per = this.packageNames().length;
    anew.forEach(({ d, self }, k) => {
      const m = marks.slice(k * per, (k + 1) * per);
      if (!m.some(Boolean) || this.packageRoots.has(d) || this.packageRoots.size >= MAX_PACKAGE_ROOTS) return;
      this.packageRoots.add(d);
      this.lockStamps.set(d, stampOf(this.def.restartOn ?? [], self, m)); // (the names just read)
    });
  }
  /**
   * (Stage 12.6j) The package folders of a document opened (first opened, or opened again after it was closed; packageDirs)
   * that hold a restartOn name or a package.json — a monorepo's or a project's subproject (frontend/package-lock.json)
   * whose install the server would not see otherwise. One fileInfo per folder (its mtime); a folder's names are looked at
   * only when it was not looked at with that mtime. A package folder found has its files noted now (the server reads its
   * packages when it opens the document). (Stage 12.6k) A use's relock does this in its own calls (relock's `path`); this
   * is for a document a use opens without one (a server started, a use already looked).
   */
  private async packageRootsOf(path: string): Promise<void> {
    const dirs = this.packageDirs(path);
    if (!dirs.length) return;
    const anew = this.packageAnew(dirs, await this.infos(dirs));
    if (!anew.length) return;
    const names = this.packageNames();
    this.packageFound(anew, await this.infos(anew.flatMap(({ d }) => names.map((n) => `${d}/${n}`))));
  }
  /**
   * (Stage 12.6f, D655) A running server whose restartOn files changed in one of its folders since it started (a package
   * installed, upgraded or removed: what it does not watch, servers.ts noNodeModulesWatch) is stopped, so that this use
   * starts it again. A folder that joined since has its files noted then (the server read its packages when it joined).
   * Every use looks; uses meanwhile share the look under way. (Stage 12.6j) The package folders below the workspace
   * folders too, all at once; a folder's quick stamp first, its every name only when that changed. (Stage 12.6k) In at
   * most two helper calls (infos) — the quick stamps (and a new folder's names) in one, the changed folders' names in a
   * second only when one changed — one round trip on an SSH host when nothing changed; `path`, a document the use opens:
   * its package folders looked for in the same calls (packageRootsOf). Resolves whether `path` was looked at (a shared
   * look was for another use's document).
   */
  private relock(path?: string): Promise<boolean> {
    if (this.lockLook) return this.lockLook.then(() => false);
    const gen = this.gen;
    const p = (async () => {
      let changed: string | undefined;
      const names = this.def.restartOn ?? [], marks = this.packageNames();
      const dirs = [...this.folders.keys(), ...this.packageRoots];
      const known = dirs.filter((d) => this.lockStamps.has(d)), fresh = dirs.filter((d) => !this.lockStamps.has(d));
      const cand = path ? this.packageDirs(path) : [];
      const quickPaths = known.map((d) => [d, ...this.lockStamps.get(d)!.files.map((n) => `${d}/${n}`)]);
      const freshPaths = fresh.map((d) => [d, ...names.map((n) => `${d}/${n}`)]);
      let got = await this.infos([...quickPaths.flat(), ...freshPaths.flat(), ...cand]), at = 0;
      const take = (n: number) => got.slice(at, (at += n));
      const look = known.filter((d, k) => { const [self, ...info] = take(quickPaths[k]!.length); return quickOf(self, info) !== this.lockStamps.get(d)!.quick; });
      const now = new Map<string, LockStamp>();
      fresh.forEach((d) => { const [self, ...info] = take(1 + names.length); now.set(d, stampOf(names, self, info)); });
      const anew = this.packageAnew(cand, take(cand.length));
      if (look.length || anew.length) {
        got = await this.infos([...look.flatMap((d) => [d, ...names.map((n) => `${d}/${n}`)]), ...anew.flatMap(({ d }) => marks.map((n) => `${d}/${n}`))]);
        at = 0;
        look.forEach((d) => { const [self, ...info] = take(1 + names.length); now.set(d, stampOf(names, self, info)); });
        this.packageFound(anew, take(anew.length * marks.length));
      }
      for (const [d, s] of now) {
        const was = this.lockStamps.get(d);
        if (!was || was.full === s.full) this.lockStamps.set(d, s);
        else if (changed === undefined) changed = d;
      }
      if (changed === undefined || gen !== this.gen || this.state !== "running") return;
      this.log(`lsp: ${this.def.name} of project ${this.project.id}: the packages of ${changed} changed; starting it again`);
      await this.stop();
      this.restarts++;
    })().catch(() => undefined).finally(() => { this.lockLook = undefined; });
    this.lockLook = p;
    return p.then(() => true);
  }

  /** A folder of the project (the root or a worktree) the session works in; added to a running server at once. */
  addFolder(folder: string, session: string): void {
    const users = this.folders.get(folder);
    if (users) { if (folder !== this.project.path) users.add(session); return; }
    this.folders.set(folder, new Set([session]));
    if (this.state === "running") this.client?.notify("workspace/didChangeWorkspaceFolders", { event: { added: [{ uri: fileUri(folder), name: folder }], removed: [] } });
    this.rustFoldersChanged();
  }
  /** A deleted session: the folders only it worked in are removed (their open documents closed). */
  dropSession(session: string): void {
    for (const [folder, users] of [...this.folders]) {
      if (folder === this.project.path || !users.delete(session) || users.size) continue;
      this.folders.delete(folder); this.lockStamps.delete(folder);
      for (const d of [...this.packageRoots]) if (d.startsWith(folder + "/")) { this.packageRoots.delete(d); this.lockStamps.delete(d); }
      for (const d of [...this.packageSeen.keys()]) if (d.startsWith(folder + "/")) this.packageSeen.delete(d);
      if (this.state !== "running") continue;
      for (const uri of [...this.docs.keys()]) {
        const p = uriPath(uri);
        if (p && (p === folder || p.startsWith(folder + "/"))) { this.client?.notify("textDocument/didClose", { textDocument: { uri } }); this.docs.delete(uri); this.diags.delete(uri); }
      }
      this.client?.notify("workspace/didChangeWorkspaceFolders", { event: { added: [], removed: [{ uri: fileUri(folder), name: folder }] } });
      this.rustFoldersChanged();
    }
  }
  /** The described crates (no cargo): every folder's, rust-analyzer's other settings for that case. */
  private async rustConfig(): Promise<Record<string, unknown>> {
    const proj = await rustProject(this.backend, [...this.folders.keys()]).catch(() => undefined);
    return { linkedProjects: proj ? [proj] : [], checkOnSave: false, check: { workspace: false }, diagnostics: { experimental: { enable: true } }, cargo: { buildScripts: { enable: false }, sysroot: null }, procMacro: { enable: false } };
  }
  /** A folder joined or left a cargo-less rust-analyzer: its crates described again (workspace/configuration pulls them). */
  private rustFoldersChanged(): void {
    if (!this.rustSettings || this.state !== "running") return;
    void this.rustConfig().then((c) => { this.rustSettings = c; this.client?.notify("workspace/didChangeConfiguration", { settings: {} }); });
  }

  /**
   * The document at an absolute path (inside the project) as the server should have it: read through the backend's
   * file helper, opened or changed when it differs. `seq`: the publish counter before a change (a diagnostics wait
   * takes only a publish after it); `changed`: whether anything was sent. `o.looked`: this use looked at its lockfiles
   * already (readyFor).
   */
  sync(path: string, languageId: string, o: { looked?: boolean } = {}): Promise<{ uri: string; text: string; seq: number; changed: boolean }> {
    const run = this.chain.then(async () => {
      const opens = () => !!this.def.restartOn && !this.docs.has(fileUri(path));
      const before = opens();
      const { client, rooted } = await this.readyFor({ looked: o.looked, ...(before ? { path } : {}) });
      // (Stage 12.6j) a document opened: its package folders found (Stage 12.6k: in the use's look, else meanwhile)
      const [r] = await Promise.all([
        this.backend.fs.call("readTextFile", [path]) as Promise<any>,
        opens() && !(before && rooted) ? this.packageRootsOf(path).catch(() => undefined) : undefined,
      ]);
      if (!r?.ok) throw refuse(LspError, "read_failed", `cannot read ${path}: ${String(r?.error?.message ?? r?.error?.code ?? "error")}`);
      const text = String(r.value), hash = sha(text), uri = fileUri(path);
      const seq = this.publishSeq;
      const doc = this.docs.get(uri);
      if (!doc) {
        // (Stage 11.4q, AU3 #7) the least recently used one closed for it (the Map's order: a use moves its key last)
        if (this.docs.size >= MAX_OPEN_DOCS) {
          const old = this.docs.keys().next().value!;
          client.notify("textDocument/didClose", { textDocument: { uri: old } });
          this.docs.delete(old); this.diags.delete(old);
        }
        this.docs.set(uri, { version: 1, hash, text });
        client.notify("textDocument/didOpen", { textDocument: { uri, languageId, version: 1, text } });
        return { uri, text, seq, changed: true };
      }
      this.docs.delete(uri); this.docs.set(uri, doc);
      if (doc.hash === hash) return { uri, text, seq, changed: false };
      doc.version++; doc.hash = hash; doc.text = text;
      client.notify("textDocument/didChange", { textDocument: { uri, version: doc.version }, contentChanges: [{ text }] });
      return { uri, text, seq, changed: true };
    });
    this.chain = run.catch(() => undefined);
    return run;
  }

  /** The document's diagnostics published after `seq`, waiting at most `ms` (then the newest known, or undefined). */
  async diagnostics(uri: string, seq: number, ms: number, signal?: AbortSignal): Promise<any[] | undefined> {
    const until = Date.now() + ms;
    if (this.quiescent === false) { await this.settled(ms, signal); seq = Math.min(seq, this.publishSeq - 1); }
    for (;;) {
      const d = this.diags.get(uri);
      if (d && d.seq > seq) {
        // a server may publish twice (syntax, then semantic): a short settle for a second one
        await this.waitPublish(Math.min(250, Math.max(0, until - Date.now())), signal);
        return this.diags.get(uri)?.diags ?? d.diags;
      }
      const left = until - Date.now();
      if (left <= 0 || signal?.aborted || this.state !== "running") return d?.diags;
      await this.waitPublish(left, signal);
    }
  }
  /** Whether diagnostics were ever published for the document since the server started. */
  known(uri: string): any[] | undefined { return this.diags.get(uri)?.diags; }

  private waitPublish(ms: number, signal?: AbortSignal): Promise<void> {
    return new Promise((r) => {
      const done = () => { clearTimeout(t); this.waiters.delete(done); signal?.removeEventListener("abort", done); r(); };
      const t = setTimeout(done, ms);
      this.waiters.add(done);
      signal?.addEventListener("abort", done);
    });
  }
  private wake(): void { for (const w of [...this.waiters]) w(); }

  private notified(method: string, params: any): void {
    if (method === "experimental/serverStatus") { this.quiescent = params?.quiescent === true; this.wake(); return; }
    if (method === "textDocument/publishDiagnostics" && typeof params?.uri === "string") {
      this.diags.set(params.uri, { seq: ++this.publishSeq, diags: Array.isArray(params.diagnostics) ? params.diagnostics : [] });
      this.wake();
    }
  }
  /** What a minimal client answers to a server's requests. */
  private serverRequest(method: string, params: any): unknown {
    if (method === "workspace/configuration") return (Array.isArray(params?.items) ? params.items : []).map((it: any) => (this.rustSettings && (it?.section === "rust-analyzer" || !it?.section) ? this.rustSettings : null));
    if (method === "workspace/workspaceFolders") return [...this.folders.keys()].map((f) => ({ uri: fileUri(f), name: f }));
    if (method === "client/registerCapability" || method === "client/unregisterCapability" || method === "window/workDoneProgress/create") return null;
    if (method === "window/showMessageRequest") return null;
    if (method === "workspace/applyEdit") return { applied: false, failureReason: "piayn applies edits itself (lsp_rename)" };
    throw new Error(`unsupported: ${method}`);
  }

  /** Until a server that reports its status is done loading (at most `ms`); at once for one that never reports it. */
  async settled(ms = LOAD_WAIT_MS, signal?: AbortSignal): Promise<void> {
    const until = Date.now() + ms;
    while (this.quiescent === false && Date.now() < until && !signal?.aborted && this.state === "running") await this.waitPublish(until - Date.now(), signal);
  }
  /**
   * A request to the running server (started if needed, and done loading when it reports that). `o.looked`: this use
   * looked at its lockfiles already (a sync of the same use, readyFor).
   */
  async request<T = any>(method: string, params: unknown, ms?: number, signal?: AbortSignal, o: { looked?: boolean } = {}): Promise<T> {
    const { client } = await this.readyFor({ looked: o.looked });
    await this.settled(LOAD_WAIT_MS, signal);
    return client.request<T>(method, params, ms, signal);
  }

  private mem: { at: number; mb?: number; p?: Promise<number | undefined> } = { at: 0 };
  /** The remote process tree's memory (cached 5 s; a slow host: the last answer). */
  async remoteMemory(): Promise<number | undefined> {
    const proc = this.proc;
    if (!proc?.memoryMB) return undefined;
    if (Date.now() - this.mem.at < 5000 || this.mem.p) return this.mem.mb;
    const p = proc.memoryMB().catch(() => undefined);
    this.mem.p = p;
    const mb = await Promise.race([p, new Promise<undefined>((r) => setTimeout(() => r(undefined), 5000))]);
    void p.then((v) => { this.mem = { at: Date.now(), mb: v }; });
    return mb ?? this.mem.mb;
  }

  status(): LspStatus {
    return {
      key: this.key, projectId: this.project.id, projectName: this.project.name ?? this.project.id, ...(this.project.host ? { host: this.project.host } : {}),
      serverId: this.def.id, server: this.def.name, ...(this.version ? { version: this.version } : {}), state: this.state,
      ...(this.proc?.pid !== undefined && this.state !== "stopped" ? { pid: this.proc.pid } : {}),
      ...(this.startedAt && this.proc ? { startedAt: this.startedAt } : {}),
      restarts: this.restarts, folders: [...this.folders.keys()], openDocs: this.docs.size,
      ...(this.typescript ? { typescript: this.typescript } : {}),
      ...(this.lastError ? { lastError: maskAll(this.lastError) } : {}),
      ...(this.lastError && this.fault ? { error: { code: this.fault.code, params: Object.fromEntries(Object.entries(this.fault.params ?? {}).map(([k, v]) => [k, typeof v === "string" ? maskAll(v) : v])) } } : {}),
      // (its end may be a line still being written: the start of a secret, cutTail's rule)
      ...(this.stderrTail.trim() ? { stderr: maskClip(this.stderrTail, 2000, { end: true, cut: this.stderrCut ? "both" : "end" }) } : {}),
    };
  }
}

/** The command a "not found" names: a shipped server's name, else its argv[0]. */
const commandName = (d: LspServerDef) => d.bundled ? d.name : d.start({ runtime: [], bundle: "" }).argv[0]!;

export type LspManagerOptions = {
  log: (l: string) => void;
  /** The lsp switch (Settings > Extensions). */
  enabled: () => boolean;
};

export class LspManager {
  private insts = new Map<string, LspInstance>();
  constructor(private o: LspManagerOptions) {}

  get enabled(): boolean { return this.o.enabled(); }

  /** The instance serving a path of the target's project (created stopped; the session's folder recorded), or why none. */
  forPath(t: LspTarget, path: string): { inst: LspInstance; languageId: string } | { why: string } {
    const s = serverFor(path);
    if (!s) return { why: `no language server for ${path.split("/").pop()} (piayn has TypeScript / JavaScript, Python and Rust)` };
    return { inst: this.instance(t, s.def), languageId: s.languageId };
  }
  /** The instance of a server for the target's project, without starting it. */
  instance(t: LspTarget, def: LspServerDef): LspInstance {
    const key = `${t.project.id}:${def.id}`;
    let inst = this.insts.get(key);
    if (inst && (inst.project.path !== t.project.path || inst.project.host !== t.project.host)) { void inst.stop(); this.insts.delete(key); inst = undefined; }
    if (!inst) { inst = new LspInstance(key, t.project, t.backend, def, this.o.log); this.insts.set(key, inst); }
    inst.backend = t.backend;
    if (t.project.name) inst.project = { ...inst.project, name: t.project.name };
    inst.addFolder(t.folder, t.session);
    return inst;
  }
  get(key: string): LspInstance | undefined { return this.insts.get(key); }
  /** A deleted session: its worktree folders leave the servers (when no other session works there). */
  dropSession(session: string): void { for (const i of this.insts.values()) i.dropSession(session); }
  /** A removed project: its servers stop and go. */
  async release(projectId: string): Promise<void> {
    for (const [k, i] of [...this.insts]) if (i.project.id === projectId) { this.insts.delete(k); await i.stop(); }
  }
  /** The switch turned off, or the server stopping: every server stops (they start again on use while the switch is on). */
  async stopAll(): Promise<void> { await Promise.all([...this.insts.values()].map((i) => i.stop())); }

  /**
   * Settings > LSP: every server, with its memory: the local ones' process trees from one ps table read without blocking
   * (Stage 10.5l: a synchronous ps per server stopped the event loop 20-50 ms each; treeRssMB), an SSH host's from its ps
   * (Stage 3.9q), asked at most every 5 s per server and at most 5 s long (the last answer meanwhile).
   */
  async list(): Promise<LspStatus[]> {
    const insts = [...this.insts.values()].map((i) => ({ i, s: i.status() }));
    const local = insts.filter(({ i, s }) => s.pid !== undefined && i.backend.kind === "local").map(({ s }) => s.pid!);
    const mem = local.length ? await treeRssMB(local) : new Map<number, number | undefined>();
    return Promise.all(insts.map(async ({ i, s }) => {
      if (s.pid !== undefined && i.backend.kind === "local") s.memoryMB = mem.get(s.pid);
      else if (i.proc?.memoryMB && i.state === "running") s.memoryMB = await i.remoteMemory();
      return s;
    }));
  }
}

let rssLook: { at: number; pids: string; p: Promise<Map<number, number | undefined>> } | undefined;
/**
 * The resident memory of processes and their descendants (MB), from one ps table read without blocking (Stage 10.5l,
 * src/platform/proc.ts rssTreesKbAsync; Stage 10.5a: rssTreeKb, Linux and macOS alike); undefined when it cannot be read.
 * A look for the same servers within 1 s (or still under way) is shared: pages asking together pay one ps.
 */
export function treeRssMB(pids: readonly number[]): Promise<Map<number, number | undefined>> {
  const key = [...pids].sort((a, b) => a - b).join(",");
  if (rssLook && rssLook.pids === key && Date.now() - rssLook.at < 1000) return rssLook.p;
  const p = rssTreesKbAsync(pids).then((kb) => new Map([...kb].map(([pid, k]) => [pid, k === undefined ? undefined : Math.round(k / 1024)])));
  rssLook = { at: Date.now(), pids: key, p };
  return p;
}

/**
 * (Stage 6.4i, D351) The server's own folders a local language server runs from, named instead of shown in a failure
 * the model and the page read (LspError, lastError): piayn's packages (lspPackagesDir: piayn's node_modules) and the
 * binaries it installed (lspBinDir: $PIAYN_HOME/data/lsp/bin). Until Stage 6.4a a sandbox saw them at /run/piayn/lsp and
 * /run/piayn/lsp-bin, so no server path reached those texts. Applied to the raw text before its cut, and once more to
 * the whole message.
 */
export function hidePaths(text: string): string {
  let out = text;
  // (Stage 10.9s) each package's parent too: node's lookup can find them apart (a bun global install)
  const pkgDirs = [lspPackagesDir(), ...LSP_PACKAGES.map((n) => { const p = lspPackage(n); return p ? p.slice(0, p.lastIndexOf("/")) : undefined; })];
  for (const [dir, name] of [[lspBinDir(), "<piayn's language server binaries>"], ...[...new Set(pkgDirs)].map((d) => [d, "<piayn's language server packages>"] as const)] as const) {
    if (dir && dir.length > 1) out = out.split(dir).join(name);
  }
  return out;
}
