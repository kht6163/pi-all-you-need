// Projects (pi-pocket style): every session belongs to one project, a host folder its tools are confined to.
// - data/projects.json (600, atomic writes): {v:1, projects:[{id, path (realpath), name, color, createdAt, lastUsed,
//   legacy?}]}. There is no default project: a session is always created in a project the user added. `legacy:"default"`
//   marks the one project that took over the sessions of the old default project (legacy.ts, at startup): sessions with
//   no stored projectId (or "default") belong to it. An old {id:"default", name, color} entry (the default project's
//   name / color) is read once for that takeover and dropped on the next save. A corrupt file is logged once, never
//   overwritten, and every mutation answers 503 projects_unreadable until it is fixed.
// - defaultModel (Stage 2.4d, optional): the project's default model {provider, modelId, thinkingLevel?} for its
//   sessions that follow the default (agent.ts pickModel: --model pin > the session's own model > this > the global
//   default). Read with provider.ts readDefaultModel (a malformed one is dropped); POST /api/projects/:id/model checks
//   the model before it is stored. An older binary drops it on its next write.
// - (gone) sandboxOff (Stage 4.7c, D220): an older version's host mode; nothing acted on it since Stage 6.5a (D353), and
//   since Stage 7.0d (D377) it is not read or written back either: the next write drops it.
// - A project path is ANY existing host folder the server can read and enter (no deny list, user's decision): /, $HOME,
//   credential folders (~/.ssh, ...), system folders, a folder inside or containing another project. Only validity is
//   checked: absolute, exists, a directory, readable + searchable (R_OK|X_OK); write access is not required (a
//   read-only folder is a project whose writes fail; the picker reports `writable`). Every check runs on the realpath
//   (one project per realpath), and every tool run checks again that the stored realpath still resolves to itself (a
//   component swapped for a symlink is refused).
//   One exception (Stage 6.5i, D354; with the server's $PIAYN_HOME, `home`): $PIAYN_HOME itself and a folder inside
//   piayn's own folders there (PIAYN_OWN: data, logs, homes, mcp; as written and as their realpaths, so a data/
//   linked to another disk counts there) are never added (400 project_in_piayn_home: the agent's tools run as the
//   server's user, and a project there puts piayn's sessions, keys and run files under every command, worktree and
//   cleanup of that project), and a folder that holds $PIAYN_HOME or one of them (~, /) only when the caller says so
//   (409 project_holds_piayn_home, then holdsHome: true; the picker asks). Any other folder inside $PIAYN_HOME (the old
//   default project's workspace, the owner's agents/, prompts/, skills/ or own) is a folder like any other. A project the list already has is kept
//   as it is (the start logs a warning: src/server.ts).
// - Browse / mkdir (the folder picker) run host-side, in the server's process, and may list / create in any folder the
//   server user can read / write.
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { CONTROL, displayPath, normalizeInputPath, ProjectError, realOr, within } from "./fs-browse.ts";
import { sameKey, withinKey, type KeyOs } from "./platform/path-key.ts";
import { hostOs } from "./platform/index.ts";
import { writeFileAtomic } from "./home.ts";
import { errLine, maskAll, scanExhausted } from "./mask.ts";
import { readDefaultModel, type DefaultModel } from "./provider.ts";
import { envOf, mergeWorktreeSettings, readWorktreeSettings, type WorktreeEnv, type WorktreeSettings } from "./worktree-settings.ts";
import { refuse } from "./refusal.ts";

export const PROJECT_COLORS = ["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];
export const MAX_PROJECTS = 200;
/** Route / stored id shape: "p" + 10 of [a-z0-9]. */
export const PROJECT_ID = /^p[a-z0-9]{10}$/;
/** The id sessions of the old default project may still store (and what an absent projectId meant): legacy.ts. */
export const LEGACY_DEFAULT_ID = "default";
export const PROJECT_NAME_MAX = 80;
// The picker's file-system half (normalizeInputPath, browseDirs, makeDir, displayPath, within, ProjectError) is
// src/fs-browse.ts since Stage 3.9b1, shared with the SSH remote helper; it is re-exported here unchanged.
export { BROWSE_MAX, BROWSE_MS, browseDirs, displayPath, makeDir, MAX_INPUT_PATH, normalizeInputPath, ProjectError, within, type BrowseEntry, type BrowseResult } from "./fs-browse.ts";

/** The automatic color: hash of the folder name (h = h*31 + UTF-16 unit, unsigned 32-bit) mod 8. lib.js projectColor matches. */
export function autoColor(path: string): ProjectColor {
  const s = basename(path);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return PROJECT_COLORS[h % PROJECT_COLORS.length]!;
}

/** Project names: the session-title rules (whitespace collapsed, trimmed, <= 80, scan fail-closed); "" = default name. */
export function normalizeProjectName(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 4096) throw refuse(ProjectError, "bad_name", "the name is not valid", { status: 400 });
  const t = raw.replace(/\s+/g, " ").trim();
  if (t.length > PROJECT_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(t) || scanExhausted(t)) throw refuse(ProjectError, "bad_name", "the name is not valid", { status: 400, params: { max: PROJECT_NAME_MAX } });
  return t;
}
export function normalizeColor(raw: unknown): ProjectColor | null {
  if (raw === null) return null;
  if (typeof raw === "string" && (PROJECT_COLORS as readonly string[]).includes(raw)) return raw as ProjectColor;
  throw refuse(ProjectError, "bad_color", "unknown color", { status: 400 });
}

/** legacy: this project holds the old default project's sessions (those without a stored projectId; legacy.ts). */
/** defaultModel: the project's default model (null: its sessions follow the global default). */
/**
 * host (Stage 3.9b3, D160): an SSH remote project's host id (src/ssh/types.ts SSH_HOST_ID); its path is a path on that
 * host. Absent: a folder on this machine.
 */
/** worktree (Stage 10.3a, D484): the project's worktree settings (src/worktree-settings.ts), absent = all defaults. */
export type Project = { id: string; path: string; name: string; color: ProjectColor | null; createdAt: number; lastUsed: number; legacy?: true; defaultModel: DefaultModel | null; host?: string; worktree?: WorktreeSettings };
/** A project whose folder was just checked (resolveFor / resolveChecked). */
export type ResolvedProject = Project;
export type ProjectRow = {
  id: string; name: string; defaultName: string; path: string; display: string; color: ProjectColor; colorAuto: boolean;
  createdAt: number; lastUsed: number; available: boolean; reason?: string; defaultModel: DefaultModel | null;
  /** (Stage 10.6ao) unavailable because its SSH host's last connection failed: a new session there tries it again */
  retry?: true;
  sessions?: { active: number; archived: number; trash?: number; left?: number };
  /** an SSH remote project's host (Stage 3.9b3) */
  host?: { id: string; name: string };
  /**
   * (Stage 10.3a, D484) what a new session starts in, and whether the project has worktree settings of its own (the rest:
   * GET /api/projects/:id/worktree); (Stage 12.4m, D638) chosen: env is the owner's pick, else the default (ask where a
   * worktree can be made, here elsewhere: envOf)
   */
  worktree: { env: WorktreeEnv; set: boolean; chosen: boolean };
};
type Stored = { id: string; path?: string; name?: string; color?: string | null; createdAt?: number; lastUsed?: number; legacy?: string; defaultModel?: unknown; host?: string; worktree?: unknown };

/** An SSH remote project's checks, given by the SSH feature (3.9e): availability from its host's state, never a host fs call. */
export type RemoteProjects = {
  check(p: Project): { available: true } | { available: false; reason: string };
  /** (Stage 10.6ao) a row's availability: its host's last connection (default: check) */
  shown?(p: Project): { available: true } | { available: false; reason: string; retry?: true };
  /** (Stage 10.6ao) a person's new session: a failed host dialled again first (never throws) */
  retry?(p: Project): Promise<void>;
  /** the host's name for a row (default: its id) */
  hostName?(hostId: string): string;
  /** a row's display (Stage 3.9e1: "<host name>:<path with ~ for the account's home>"; default the path) */
  display?(p: Project): string;
  /** Stage 3.9o: the rows the host said were gone looked at again now (their host ready); see ProjectStore.freshen */
  freshen?(): Promise<void>;
};

export type ProjectStoreOptions = {
  file: string;
  /**
   * The SSH remote projects' file (Stage 3.9b3, D160: data/ssh/projects.json, src/ssh/types.ts SSH_PATHS.projects): a
   * second file, so projects.json never holds a remote path an older binary would read as a local folder. Absent: no
   * remote projects (tests, the CLI).
   */
  remoteFile?: string;
  log?: (l: string) => void;
  now?: () => number;
  /**
   * $PIAYN_HOME (Stage 6.5i, D354: the server's paths.root): add() refuses it and a folder inside it, and asks before a
   * folder that holds it (piaynHomeOf). Absent: no such rule (tests of the store alone, the MCP guard's file reader).
   */
  home?: string;
};
/**
 * The state piayn keeps directly in $PIAYN_HOME (src/home.ts resolvePaths: data, logs, homes; MCP's installs and
 * caches mcp, Stage 3.7; models.json): no project may be one of them or inside one (Stage 6.5i, D354). The owner's
 * content there (agents/, prompts/, skills/, the old workspace) is not in it.
 */
export const PIAYN_OWN = ["data", "logs", "homes", "mcp", "models.json"] as const;
/**
 * Where a local folder (a realpath) lies against $PIAYN_HOME (Stage 6.5i, D354), compared with $PIAYN_HOME and its
 * PIAYN_OWN entries as written and as their realpaths: "inside" (it is $PIAYN_HOME, or one of those entries or inside
 * one), "holds" ($PIAYN_HOME or one of those entries is inside it: ~, /, the disk a linked data/ lives on), undefined
 * (neither: also any other folder inside $PIAYN_HOME, the old default project's workspace or the owner's own; a
 * $PIAYN_HOME of ~ refuses none of ~'s projects that way). Both are refusals: compared by the OS's path key (Stage
 * 10.5c, D514 — on macOS ~/.PIAYN/data is ~/.piayn/data).
 */
export function piaynHomeOf(path: string, home: string, os: KeyOs = hostOs()): "inside" | "holds" | undefined {
  const homes = [...new Set([resolve(home), realOr(home)])];
  const own = [...new Set(homes.flatMap((h) => PIAYN_OWN.flatMap((n) => [join(h, n), realOr(join(h, n))])))];
  if (homes.some((h) => sameKey(os, path, h)) || own.some((d) => withinKey(os, path, d))) return "inside";
  return [...homes, ...own].some((d) => withinKey(os, d, path)) ? "holds" : undefined;
}
/** An SSH host id (src/ssh/types.ts SSH_HOST_ID; the store keeps no import of the SSH contract). */
const HOST_ID = /^h[a-z0-9]{10}$/;

const newId = () => {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  const b = crypto.getRandomValues(new Uint8Array(10));
  // 36 does not divide 256: the slight bias is irrelevant for an id that only has to be unique
  return `p${[...b].map((x) => a[x % 36]).join("")}`;
};

export class ProjectStore {
  private stored: Project[] = [];
  /** Ids of entries load() skipped for a bad path (still in projects.json until the next save writes the list): knownIds. */
  private skipped = new Set<string>();
  /** The name / color an old {id:"default"} entry gave the default project (carried over by adoptLegacy, never saved). */
  private oldDefault: { name: string; color: ProjectColor | null } = { name: "", color: null };
  /** projects.json exists but cannot be used: no projects are listed, every mutation is refused (503). */
  unreadable = false;
  /** The remote projects' file exists but cannot be used: no remote project is listed and the file is never written over. */
  remoteUnreadable = false;
  /**
   * (Stage 12.4m, D638) Whether each project can have a worktree, as last found (src/worktree-capable.ts fills it): a row's
   * env when none was picked (envOf). Not known: here.
   */
  readonly capable = new Map<string, boolean>();
  private remote: RemoteProjects | undefined;
  private chain: Promise<unknown> = Promise.resolve();
  private loggedCwd = new Set<string>();
  private removedFns = new Set<(id: string) => void>();
  constructor(private o: ProjectStoreOptions) {}
  /**
   * Calls `fn(id)` after a project was removed from the list (Stage 3.1b: its memory notes go, src/features/memory.ts).
   * A feature registers next to its own code instead of the remove route growing a line per feature; a listener that
   * throws is logged and does not undo the removal.
   */
  onRemoved(fn: (id: string) => void): void { this.removedFns.add(fn); }
  /** The SSH feature's checks of remote projects (3.9e); without them a remote project is unavailable (ssh_off). */
  setRemote(r: RemoteProjects | undefined): void { this.remote = r; }
  /**
   * Before a request's checks (Stage 3.9o): a remote project its host once answered project_missing / project_replaced
   * for is looked at on the host again, so a folder made again is usable from the first request (check() is sync and
   * would refuse the mark). Nothing to do (no remote project marked): resolves at once. Never throws.
   */
  freshen(): Promise<void> { return this.remote?.freshen?.().catch(() => undefined) ?? Promise.resolve(); }
  /**
   * (Stage 10.6ao) Before a person's new session in project `id`: a remote one whose host's last connection failed is
   * tried again (its backoff no bar; resolveChecked then says how it went). Nothing else: resolves at once. Never throws.
   */
  async retry(id: string): Promise<void> {
    const p = PROJECT_ID.test(id) ? this.get(id) : undefined;
    if (p?.host) await this.remote?.retry?.(p).catch(() => undefined);
  }
  private now() { return this.o.now?.() ?? Date.now(); }

  /** Reads projects.json (missing = no projects). A corrupt file is logged once and never overwritten. */
  load(): void {
    this.stored = [];
    this.skipped = new Set();
    this.oldDefault = { name: "", color: null };
    this.unreadable = false;
    this.remoteUnreadable = false;
    const seen = new Set<string>();
    const local = this.readDoc(this.o.file);
    if (local === "unreadable") this.unreadable = true;
    else if (local) this.loadLocal(local, seen);
    // the remote projects after the local ones: an id already taken locally is skipped (one id space, D160)
    if (this.o.remoteFile) {
      const remote = this.readDoc(this.o.remoteFile);
      if (remote === "unreadable") this.remoteUnreadable = true;
      else if (remote) this.loadRemote(remote, seen);
    }
  }
  /** A projects file's {v:1, projects:[...]}; undefined when missing; "unreadable" (logged) when it cannot be used. */
  private readDoc(file: string): { projects: Stored[] } | undefined | "unreadable" {
    if (!existsSync(file)) return undefined;
    let doc: any;
    try { doc = JSON.parse(readFileSync(file, "utf8")); } catch {
      this.o.log?.(`${file} cannot be read (invalid JSON); no project is available and nothing is written over it until it is fixed`);
      return "unreadable";
    }
    if (!doc || typeof doc !== "object" || doc.v !== 1 || !Array.isArray(doc.projects)) {
      this.o.log?.(`${file} has an unknown format; no project is available and nothing is written over it until it is fixed`);
      return "unreadable";
    }
    return doc;
  }
  private loadRemote(doc: { projects: Stored[] }, seen: Set<string>): void {
    for (const s of doc.projects) {
      if (!s || typeof s.id !== "string" || !PROJECT_ID.test(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      // a remote path is checked on its host; here only its shape (absolute posix or Windows, no control characters)
      if (typeof s.host !== "string" || !HOST_ID.test(s.host) || typeof s.path !== "string" || !(s.path.startsWith("/") || /^[A-Za-z]:\\/.test(s.path)) || CONTROL.test(s.path) || s.path.length > 4096) { this.skipped.add(s.id); continue; }
      const name = typeof s.name === "string" ? safeName(s.name) : "";
      const color = typeof s.color === "string" && (PROJECT_COLORS as readonly string[]).includes(s.color) ? s.color as ProjectColor : null;
      const worktree = this.readWorktree(s);
      this.stored.push({ id: s.id, path: s.path, name, color, createdAt: Number(s.createdAt) || 0, lastUsed: Number(s.lastUsed) || 0, defaultModel: readDefaultModel(s.defaultModel) ?? null, host: s.host, ...(worktree ? { worktree } : {}) });
    }
  }
  private loadLocal(doc: { projects: Stored[] }, seen: Set<string>): void {
    for (const s of doc.projects) {
      if (!s || typeof s.id !== "string" || seen.has(s.id)) continue;
      const name = typeof s.name === "string" ? safeName(s.name) : "";
      const color = typeof s.color === "string" && (PROJECT_COLORS as readonly string[]).includes(s.color) ? s.color as ProjectColor : null;
      if (s.id === LEGACY_DEFAULT_ID) { seen.add(s.id); this.oldDefault = { name, color }; continue; }
      if (!PROJECT_ID.test(s.id)) continue;
      seen.add(s.id);
      if (typeof s.path !== "string" || !isAbsolute(s.path) || CONTROL.test(s.path)) { this.skipped.add(s.id); continue; }
      // at most one project holds the old default's sessions (the first marked one)
      const legacy = s.legacy === LEGACY_DEFAULT_ID && !this.stored.some((x) => x.legacy);
      const defaultModel = readDefaultModel(s.defaultModel) ?? null;
      const worktree = this.readWorktree(s);
      this.stored.push({ id: s.id, path: s.path, name, color, createdAt: Number(s.createdAt) || 0, lastUsed: Number(s.lastUsed) || 0, ...(legacy ? { legacy: true as const } : {}), defaultModel, ...(worktree ? { worktree } : {}) });
    }
  }
  /** A stored entry's worktree settings (Stage 10.3a): broken fields dropped, logged with the project's id. */
  private readWorktree(s: Stored): WorktreeSettings | undefined {
    return s.worktree === undefined ? undefined : readWorktreeSettings(s.worktree, (l) => this.o.log?.(`project ${s.id}: ${l}`));
  }

  /**
   * Writes projects.json (the local projects, byte for byte the shape it always had) and, when there is a remote file
   * or a remote project, data/ssh/projects.json (the remote ones, with their host).
   */
  private save(): void {
    const local: Stored[] = [], remote: Stored[] = [];
    for (const p of this.stored) {
      const row: Stored = { id: p.id, ...(p.host ? { host: p.host } : {}), path: p.path, name: p.name, color: p.color, createdAt: p.createdAt, lastUsed: p.lastUsed, ...(p.legacy ? { legacy: LEGACY_DEFAULT_ID } : {}), ...(p.defaultModel ? { defaultModel: { ...p.defaultModel } } : {}), ...(p.worktree ? { worktree: p.worktree } : {}) };
      (p.host ? remote : local).push(row);
    }
    writeFileAtomic(this.o.file, `${JSON.stringify({ v: 1, projects: local }, null, 2)}\n`);
    const rf = this.o.remoteFile;
    // (an unreadable remote file is never written over: its projects are not loaded, so none could be lost by a local change)
    if (rf && !this.remoteUnreadable && (remote.length || existsSync(rf))) {
      mkdirSync(dirname(rf), { recursive: true, mode: 0o700 });
      writeFileAtomic(rf, `${JSON.stringify({ v: 1, projects: remote }, null, 2)}\n`);
    }
    this.skipped.clear(); // the files hold the listed projects only now
  }
  private writable(): void {
    if (this.unreadable) throw refuse(ProjectError, "projects_unreadable", "the project list file cannot be read; fix or remove data/projects.json", { status: 503 });
  }

  /** Runs fn after every earlier exclusive section (add/remove/session create): no check-then-act race between them. */
  exclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.chain.catch(() => {}).then(fn);
    this.chain = run.catch(() => {});
    return run;
  }

  /**
   * The LOCAL projects in stored order (Stage 3.9b3, D160: the safe default — every caller that walks the projects and
   * treats a path as this machine's (the host guards, the startup check, Archify, MCP) gets only folders on this
   * machine). The list the user sees (rows, counts, pickers) is listAll().
   */
  list(): Project[] { return this.stored.filter((p) => !p.host).map(copy); }
  /** Every project, the SSH remote ones too, in stored order. */
  listAll(): Project[] { return this.stored.map(copy); }
  /**
   * Every project id projects.json holds: the listed ones and the entries load() skipped for a bad path (a hand edit the
   * owner may still fix). Stage 3.1b's startup sweep keeps their memory notes (src/features/memory.ts).
   */
  knownIds(): string[] { return [...this.stored.map((p) => p.id), ...this.skipped]; }
  /** (Stage 13.3b) Whether project `id` is in the list, or may be (one of its files could not be read): only one that is not is gone for good. */
  mayHold(id: string): boolean { return this.unreadable || this.remoteUnreadable || this.knownIds().includes(id); }
  get(id: string): Project | undefined {
    const p = this.stored.find((x) => x.id === id);
    return p && copy(p);
  }
  /** Project id by path among the projects on `host` (absent: this machine's): the picker marks folders that already are a project. */
  byPath(host?: string): Map<string, string> { return new Map(this.listAll().filter((p) => (p.host ?? "") === (host ?? "")).map((p) => [p.path, p.id])); }

  /**
   * Is the project's folder usable right now: its stored realpath still resolves to itself (no component swapped for a
   * symlink) and is a directory. Returns the reason code when not.
   */
  check(p: Project): { available: true } | { available: false; reason: string } {
    // a remote project: its host's state (never a host fs call on a remote path); none without the SSH feature
    if (p.host) return this.remote?.check(p) ?? { available: false, reason: "ssh_off" };
    let real: string;
    try { real = realpathSync(p.path); } catch { return { available: false, reason: "project_missing" }; }
    if (real !== p.path) return { available: false, reason: "project_replaced" };
    try { if (!statSync(real).isDirectory()) return { available: false, reason: "project_missing" }; } catch { return { available: false, reason: "project_missing" }; }
    return { available: true };
  }

  /** The project by id, checked: 404 no_such_project, 409 project_unavailable {reason}. */
  resolveChecked(id: string): ResolvedProject {
    const p = PROJECT_ID.test(id) ? this.get(id) : undefined;
    if (!p) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
    const c = this.check(p);
    if (!c.available) throw refuse(ProjectError, "project_unavailable", `the project folder cannot be used (${c.reason})`, { status: 409, params: { reason: c.reason } });
    return p;
  }

  /** Where a local folder (a realpath) lies against the server's $PIAYN_HOME (piaynHomeOf; no `home`: undefined). */
  nearHome(path: string): "inside" | "holds" | undefined { return this.o.home ? piaynHomeOf(path, this.o.home) : undefined; }

  /** The project holding the old default project's sessions (legacy.ts), if any. */
  get legacyId(): string | undefined { return this.stored.find((x) => x.legacy)?.id; }

  /**
   * The project a conversation's tools run in (the env factory, agent.ts): `projectId` when given (a string: its stored
   * project, an unknown id is removed and refused; null: a piayn session that belongs to no project, refused the same
   * way). agent.ts passes the session's project for every piayn session, so a session is never captured by a folder
   * added later. Only a conversation with no piayn meta (a subagent, which inherits its parent's cwd) gets no projectId:
   * then the project whose path equals the conversation's cwd, or whose session worktree folder (.piayn/worktrees/<id>)
   * holds it; a cwd matching nothing is refused (logged once).
   * Checked on every call; throws ProjectError project_unavailable with the reason.
   */
  resolveFor(t: { conversationId: unknown; projectId?: string | null; cwd?: string }): ResolvedProject {
    const p = this.lookupFor(t);
    const c = this.check(p);
    if (!c.available) throw refuse(ProjectError, "project_unavailable", `the project folder ${p.path} cannot be used (${c.reason})`, { status: 409, params: { reason: c.reason } });
    return p;
  }
  /**
   * resolveFor without the check: the conversation's project, or ProjectError project_unavailable {reason:
   * project_removed}. The tools' env of an SSH remote project is built from this (Stage 3.9e1, §5.5: never refused for
   * its host's state — each operation fails on the host instead, and the prompt sections never fall back to a read of
   * this machine's folder of the same path).
   */
  lookupFor(t: { conversationId: unknown; projectId?: string | null; cwd?: string }): ResolvedProject {
    let p: Project | undefined;
    if (t.projectId !== undefined) {
      p = t.projectId ? this.get(t.projectId) : undefined;
      if (!p) throw refuse(ProjectError, "project_unavailable", "the session's project was removed (project_removed)", { status: 409, params: { reason: "project_removed" } });
    } else if (t.cwd !== undefined) {
      // the project whose folder is the cwd; else the one whose session worktree folder holds it (a subagent of a
      // session in its worktree, <root>/.piayn/worktrees/<id>: worktrees.ts WORKTREES_DIR). Any other folder inside a
      // project is refused as before: a subagent of a removed project must not fall into an enclosing one.
      const cwd = t.cwd;
      p = this.list().find((x) => x.path === cwd)
        ?? this.list().find((x) => { const base = join(x.path, ".piayn", "worktrees"); return cwd !== base && within(cwd, base); });
    }
    if (!p) {
      const key = String(t.conversationId);
      if (!this.loggedCwd.has(key)) {
        this.loggedCwd.add(key);
        this.o.log?.(`session ${key}: cwd ${t.cwd ?? "(none)"} matches no project; its tools are refused`);
      }
      throw refuse(ProjectError, "project_unavailable", "the conversation belongs to no project (project_removed)", { status: 409, params: { reason: "project_removed" } });
    }
    return p;
  }

  /** A public row (name display-masked by the caller's maskDeep; also here, like titles). */
  row(p: Project, sessions?: { active: number; archived: number; trash?: number; left?: number }): ProjectRow {
    const c = p.host && this.remote?.shown ? this.remote.shown(p) : this.check(p);
    return {
      id: p.id, name: maskAll(p.name), defaultName: basename(p.path) || p.path, path: p.path, display: p.host ? (this.remote?.display?.(p) ?? p.path) : displayPath(p.path),
      color: p.color ?? autoColor(p.path), colorAuto: p.color === null, createdAt: p.createdAt, lastUsed: p.lastUsed,
      available: c.available, ...(c.available ? {} : { reason: c.reason, ...("retry" in c && c.retry ? { retry: true as const } : {}) }), defaultModel: p.defaultModel ? { ...p.defaultModel } : null,
      ...(sessions ? { sessions } : {}),
      ...(p.host ? { host: { id: p.host, name: maskAll(this.remote?.hostName?.(p.host) ?? p.host) } } : {}),
      worktree: { env: envOf(p.worktree, this.capable.get(p.id)), set: !!p.worktree, chosen: p.worktree?.env !== undefined },
    };
  }

  /**
   * Adds a folder: normalize (any readable folder), duplicate check by realpath (409 project_exists {id}), $PIAYN_HOME
   * (Stage 6.5i, D354, with `home`: 400 project_in_piayn_home; 409 project_holds_piayn_home unless `holdsHome`), cap.
   */
  add(input: { path?: unknown; name?: unknown; color?: unknown; holdsHome?: boolean }): Promise<Project> {
    return this.exclusive(async () => {
      this.writable();
      const name = input.name === undefined ? "" : normalizeProjectName(input.name);
      const color = input.color === undefined ? null : normalizeColor(input.color);
      const real = normalizeInputPath(input.path);
      // (a local folder: the local projects only; by the path key, D514: on macOS /x/Repo is /x/repo)
      const dup = this.list().find((p) => sameKey(hostOs(), p.path, real));
      if (dup) throw refuse(ProjectError, "project_exists", "that folder is already a project", { status: 409, params: { id: dup.id } });
      const near = this.nearHome(real);
      if (near === "inside") throw refuse(ProjectError, "project_in_piayn_home", "piayn's own data folder ($PIAYN_HOME) and its folders there (data, logs, homes, mcp) cannot be a project", { status: 400 });
      if (near === "holds" && input.holdsHome !== true) throw refuse(ProjectError, "project_holds_piayn_home", "this folder holds piayn's own data folder ($PIAYN_HOME): the agent's commands in it reach piayn's sessions and settings; send holdsHome: true to add it anyway", { status: 409 });
      if (this.stored.length >= MAX_PROJECTS) throw refuse(ProjectError, "too_many_projects", `too many projects (max ${MAX_PROJECTS})`, { status: 409, params: { max: MAX_PROJECTS } });
      let id = newId();
      while (this.get(id)) id = newId();
      const now = this.now();
      const p: Project = { id, path: real, name, color, createdAt: now, lastUsed: now, defaultModel: null };
      this.stored.push(p);
      try { this.save(); } catch (e) { this.stored.pop(); throw e; }
      return { ...p };
    });
  }

  /**
   * Adds a folder on an SSH host (Stage 3.9e1): `path` is what the host's helper normalized (its real path); the
   * duplicate check is by (host, path) (409 project_exists {id}), the cap counts every project. Nothing here reads a
   * path: it is another machine's.
   */
  addRemote(input: { host: string; path: string; name?: unknown; color?: unknown }): Promise<Project> {
    return this.exclusive(async () => {
      this.writable();
      if (!this.o.remoteFile || this.remoteUnreadable) throw refuse(ProjectError, "projects_unreadable", "the remote projects' file cannot be used; fix or remove it", { status: 503 });
      const name = input.name === undefined ? "" : normalizeProjectName(input.name);
      const color = input.color === undefined ? null : normalizeColor(input.color);
      const path = input.path;
      if (!HOST_ID.test(input.host) || typeof path !== "string" || !(path.startsWith("/") || /^[A-Za-z]:\\/.test(path)) || CONTROL.test(path) || path.length > 4096) throw refuse(ProjectError, "bad_path", "the path is not valid", { status: 400 });
      const dup = this.stored.find((p) => p.host === input.host && p.path === path);
      if (dup) throw refuse(ProjectError, "project_exists", "that folder is already a project", { status: 409, params: { id: dup.id } });
      if (this.stored.length >= MAX_PROJECTS) throw refuse(ProjectError, "too_many_projects", `too many projects (max ${MAX_PROJECTS})`, { status: 409, params: { max: MAX_PROJECTS } });
      let id = newId();
      while (this.get(id) || this.skipped.has(id)) id = newId();
      const now = this.now();
      const p: Project = { id, path, name, color, createdAt: now, lastUsed: now, defaultModel: null, host: input.host };
      this.stored.push(p);
      try { this.save(); } catch (e) { this.stored.pop(); throw e; }
      return copy(p);
    });
  }

  private mutate(id: string, fn: (p: { name: string; color: ProjectColor | null; defaultModel: DefaultModel | null; worktree?: WorktreeSettings }) => void): Project {
    this.writable();
    const p = PROJECT_ID.test(id) ? this.stored.find((x) => x.id === id) : undefined;
    if (!p) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
    const before = { name: p.name, color: p.color, defaultModel: p.defaultModel, worktree: p.worktree };
    fn(p);
    try { this.save(); } catch (e) { Object.assign(p, before); throw e; }
    return this.get(id)!;
  }
  rename(id: string, raw: unknown): Project { const name = normalizeProjectName(raw); return this.mutate(id, (p) => { p.name = name; }); }
  recolor(id: string, raw: unknown): Project { const color = normalizeColor(raw); return this.mutate(id, (p) => { p.color = color; }); }
  /**
   * The project's default model, or null (its sessions follow the global default). Only the shape is checked here
   * (readDefaultModel: 400 bad_model); the route checks the model exists and its provider is set up (checkModelChoice).
   */
  setDefaultModel(id: string, model: { provider: string; modelId: string; thinkingLevel?: string } | null): Project {
    const d = model === null ? null : readDefaultModel(model);
    if (model !== null && (!d || (model.thinkingLevel !== undefined && d.thinkingLevel !== model.thinkingLevel))) throw refuse(ProjectError, "bad_model", "the model is not valid", { status: 400 });
    return this.mutate(id, (p) => { p.defaultModel = d ?? null; });
  }
  /**
   * (Stage 10.3a, D484) The project's worktree settings with `patch` over them (src/worktree-settings.ts
   * mergeWorktreeSettings: null = back to the default; 400 bad_worktree_settings {field}). Stored compact.
   */
  setWorktree(id: string, patch: unknown): Project {
    const cur = PROJECT_ID.test(id) ? this.stored.find((x) => x.id === id) : undefined;
    if (!cur) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
    const next = mergeWorktreeSettings(cur.worktree, patch);
    return this.mutate(id, (p) => { if (next) p.worktree = next; else delete p.worktree; });
  }

  /**
   * Removes a project from the list (nothing on disk is deleted; a legacy project's mark goes with it). Refused while
   * any non-deleted session references it (409 project_in_use {active, archived}), or when the sessions could not all
   * be counted (409 project_in_use_unknown, fail closed). `count` runs inside the exclusive section, so no session can
   * be created in the project between the count and the removal.
   * `purge` (delete the project together with its sessions): runs first, in the same exclusive section, and deletes
   * every session of the project (it refuses with project_busy while one is working, before deleting anything). The
   * count afterwards must then be zero; anything left (or a purge that throws) keeps the project. Its result is returned.
   */
  remove<T = void>(id: string, count: (id: string) => Promise<{ active: number; archived: number } | undefined>, purge?: (id: string) => Promise<T>): Promise<T | undefined> {
    return this.exclusive(async () => {
      this.writable();
      if (!PROJECT_ID.test(id) || !this.stored.some((x) => x.id === id)) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
      const out = purge ? await purge(id) : undefined;
      const n = await count(id);
      if (!n) throw refuse(ProjectError, "project_in_use_unknown", "could not count the project's sessions; not removed", { status: 409 });
      if (n.active || n.archived) throw refuse(ProjectError, "project_in_use", "the project still has sessions", { status: 409, params: { active: n.active, archived: n.archived } });
      // looked up again after the awaits (the index is only used here)
      const i = this.stored.findIndex((x) => x.id === id);
      if (i < 0) throw refuse(ProjectError, "no_such_project", "no such project", { status: 404 });
      const [gone] = this.stored.splice(i, 1);
      try { this.save(); } catch (e) { this.stored.splice(i, 0, gone!); throw e; }
      for (const fn of this.removedFns) {
        try { fn(id); } catch (e: any) { this.o.log?.(`project ${id}: cleanup after its removal failed: ${errLine(e)}`); }
      }
      return out;
    });
  }

  /**
   * The old default project's folder becomes a normal project holding its sessions (legacy.ts; startup only): the
   * project already marked legacy wins; else a stored project with the same realpath is marked (one project per
   * realpath); else a new project (regular id, the old default's name / color when it had them, else automatic) is
   * added, also when the folder no longer exists (it is then listed unavailable, project_missing). No folder check, no
   * cap: the sessions must stay reachable. One atomic write; returns the id and whether a project was created.
   */
  adoptLegacy(folder: string): Promise<{ id: string; created: boolean }> {
    return this.exclusive(async () => {
      this.writable();
      const have = this.legacyId;
      if (have) return { id: have, created: false };
      if (!isAbsolute(folder) || CONTROL.test(folder)) throw refuse(ProjectError, "bad_path", "the path is not valid", { status: 400 });
      const real = realOr(folder);
      const same = this.stored.find((x) => !x.host && x.path === real); // (the old default was always on this machine)
      if (same) {
        same.legacy = true;
        try { this.save(); } catch (e) { delete same.legacy; throw e; }
        return { id: same.id, created: false };
      }
      let id = newId();
      while (this.get(id)) id = newId();
      const now = this.now();
      this.stored.push({ id, path: real, name: this.oldDefault.name, color: this.oldDefault.color, createdAt: now, lastUsed: now, legacy: true, defaultModel: null });
      try { this.save(); } catch (e) { this.stored.pop(); throw e; }
      return { id, created: true };
    });
  }

  /** lastUsed = now (a session was created in it). Best effort: a write error is logged, never fails the create. */
  touch(id: string): void {
    if (this.unreadable) return;
    const p = this.stored.find((x) => x.id === id);
    if (!p) return;
    p.lastUsed = this.now();
    try { this.save(); } catch (e: any) { this.o.log?.(`projects.json: cannot record lastUsed: ${String(e?.message ?? e)}`); }
  }
}
const copy = (p: Project): Project => ({ ...p, defaultModel: p.defaultModel ? { ...p.defaultModel } : null, ...(p.worktree ? { worktree: structuredClone(p.worktree) } : {}) });
const safeName = (s: string) => { try { return normalizeProjectName(s); } catch { return ""; } };
