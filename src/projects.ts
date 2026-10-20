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
// - A project path is ANY existing host folder the server can read and enter (no deny list, user's decision): /, $HOME,
//   $PIAYN_HOME and its data/, credential folders (~/.ssh, ...), system folders, a folder inside or containing another
//   project. Only validity is checked: absolute, exists, a directory, readable + searchable (R_OK|X_OK); write access is
//   not required (a read-only folder is a project whose writes fail; the picker reports `writable`). Every check runs
//   on the realpath (one project per realpath), and every tool run checks again that the stored realpath still
//   resolves to itself (a component swapped for a symlink is refused).
// - Browse / mkdir (the folder picker) run host-side, outside the sandbox, and may list / create in any folder the
//   server user can read / write.
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { writeFileAtomic } from "./home.ts";
import { maskAll, scanExhausted } from "./mask.ts";
import { readDefaultModel, type DefaultModel } from "./provider.ts";

export const PROJECT_COLORS = ["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];
export const MAX_PROJECTS = 200;
/** Route / stored id shape: "p" + 10 of [a-z0-9]. */
export const PROJECT_ID = /^p[a-z0-9]{10}$/;
/** The id sessions of the old default project may still store (and what an absent projectId meant): legacy.ts. */
export const LEGACY_DEFAULT_ID = "default";
export const PROJECT_NAME_MAX = 80;
export const MAX_INPUT_PATH = 4096;
export const BROWSE_MAX = 1000;
export const BROWSE_MS = 2000;

/** A coded error for the HTTP layer: status, code (the UI's i18n key err.<code>), English message, optional params. */
export class ProjectError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly params?: Record<string, unknown>) { super(message); }
}

/** `p` is `d` or inside it (both canonical, no trailing slash except "/"). */
export const within = (p: string, d: string) => p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
const realOr = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
const expandTilde = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);
// C0 and C1 control characters (and DEL); a path never needs them
const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/**
 * The canonical folder for a typed path: string, <= 4096 characters, no NUL / control characters; "~" and "~/x"
 * expand to the home directory; absolute; realpath'd; a directory; readable and searchable (write access is not
 * required). Throws ProjectError with the picker's codes.
 */
export function normalizeInputPath(raw: unknown): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_INPUT_PATH || CONTROL.test(raw)) throw new ProjectError(400, "bad_path", "the path is not valid");
  const p = expandTilde(raw);
  if (!isAbsolute(p)) throw new ProjectError(400, "path_not_absolute", "enter an absolute path");
  let real: string;
  try { real = realpathSync(resolve(p)); } catch (e: any) { throw pathError(e); }
  let st;
  try { st = statSync(real); } catch (e: any) { throw pathError(e); }
  if (!st.isDirectory()) throw new ProjectError(400, "not_directory", "that is not a folder");
  if (!canOpen(real)) throw new ProjectError(403, "path_no_access", "permission denied");
  return real;
}
/** The server user can list and enter the folder (what a project needs; write access is optional). */
const canOpen = (real: string) => { try { accessSync(real, constants.R_OK | constants.X_OK); return true; } catch { return false; } };
const canWrite = (real: string) => { try { accessSync(real, constants.W_OK); return true; } catch { return false; } };
function pathError(e: any): ProjectError {
  switch (e?.code) {
    case "ENOENT": return new ProjectError(404, "path_missing", "that folder does not exist");
    case "ENOTDIR": return new ProjectError(400, "not_directory", "that is not a folder");
    case "ELOOP": return new ProjectError(400, "path_loop", "symbolic link loop");
    case "EACCES": case "EPERM": return new ProjectError(403, "path_no_access", "permission denied");
    default: return new ProjectError(400, "bad_path", "the path is not valid");
  }
}

/** "~/a/b" for a path inside the home directory, else the path itself. */
export function displayPath(p: string, home = realOr(homedir())): string {
  if (p === home) return "~";
  return within(p, home) ? `~/${p.slice(home.length + 1)}` : p;
}

/** The automatic color: hash of the folder name (h = h*31 + UTF-16 unit, unsigned 32-bit) mod 8. lib.js projectColor matches. */
export function autoColor(path: string): ProjectColor {
  const s = basename(path);
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
  return PROJECT_COLORS[h % PROJECT_COLORS.length]!;
}

/** Project names: the session-title rules (whitespace collapsed, trimmed, <= 80, scan fail-closed); "" = default name. */
export function normalizeProjectName(raw: unknown): string {
  if (typeof raw !== "string" || raw.length > 4096) throw new ProjectError(400, "bad_name", "the name is not valid");
  const t = raw.replace(/\s+/g, " ").trim();
  if (t.length > PROJECT_NAME_MAX || /[\p{Cc}\p{Cf}]/u.test(t) || scanExhausted(t)) throw new ProjectError(400, "bad_name", "the name is not valid", { max: PROJECT_NAME_MAX });
  return t;
}
export function normalizeColor(raw: unknown): ProjectColor | null {
  if (raw === null) return null;
  if (typeof raw === "string" && (PROJECT_COLORS as readonly string[]).includes(raw)) return raw as ProjectColor;
  throw new ProjectError(400, "bad_color", "unknown color");
}

/** legacy: this project holds the old default project's sessions (those without a stored projectId; legacy.ts). */
/** defaultModel: the project's default model (null: its sessions follow the global default). */
export type Project = { id: string; path: string; name: string; color: ProjectColor | null; createdAt: number; lastUsed: number; legacy?: true; defaultModel: DefaultModel | null };
/** A project whose folder was just checked (resolveFor / resolveChecked). */
export type ResolvedProject = Project;
export type ProjectRow = {
  id: string; name: string; defaultName: string; path: string; display: string; color: ProjectColor; colorAuto: boolean;
  createdAt: number; lastUsed: number; available: boolean; reason?: string; defaultModel: DefaultModel | null;
  sessions?: { active: number; archived: number };
};
type Stored = { id: string; path?: string; name?: string; color?: string | null; createdAt?: number; lastUsed?: number; legacy?: string; defaultModel?: unknown };

export type ProjectStoreOptions = {
  file: string;
  log?: (l: string) => void;
  now?: () => number;
};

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
  private now() { return this.o.now?.() ?? Date.now(); }

  /** Reads projects.json (missing = no projects). A corrupt file is logged once and never overwritten. */
  load(): void {
    this.stored = [];
    this.skipped = new Set();
    this.oldDefault = { name: "", color: null };
    this.unreadable = false;
    if (!existsSync(this.o.file)) return;
    let doc: any;
    try { doc = JSON.parse(readFileSync(this.o.file, "utf8")); } catch {
      this.unreadable = true;
      this.o.log?.(`${this.o.file} cannot be read (invalid JSON); no project is available and nothing is written over it until it is fixed`);
      return;
    }
    if (!doc || typeof doc !== "object" || doc.v !== 1 || !Array.isArray(doc.projects)) {
      this.unreadable = true;
      this.o.log?.(`${this.o.file} has an unknown format; no project is available and nothing is written over it until it is fixed`);
      return;
    }
    const seen = new Set<string>();
    for (const s of doc.projects as Stored[]) {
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
      this.stored.push({ id: s.id, path: s.path, name, color, createdAt: Number(s.createdAt) || 0, lastUsed: Number(s.lastUsed) || 0, ...(legacy ? { legacy: true as const } : {}), defaultModel });
    }
  }

  private save(): void {
    const projects: Stored[] = [];
    for (const p of this.stored) projects.push({ id: p.id, path: p.path, name: p.name, color: p.color, createdAt: p.createdAt, lastUsed: p.lastUsed, ...(p.legacy ? { legacy: LEGACY_DEFAULT_ID } : {}), ...(p.defaultModel ? { defaultModel: { ...p.defaultModel } } : {}) });
    writeFileAtomic(this.o.file, `${JSON.stringify({ v: 1, projects }, null, 2)}\n`);
    this.skipped.clear(); // the file holds the listed projects only now
  }
  private writable(): void {
    if (this.unreadable) throw new ProjectError(503, "projects_unreadable", "the project list file cannot be read; fix or remove data/projects.json");
  }

  /** Runs fn after every earlier exclusive section (add/remove/session create): no check-then-act race between them. */
  exclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.chain.catch(() => {}).then(fn);
    this.chain = run.catch(() => {});
    return run;
  }

  /** The stored projects in stored order. */
  list(): Project[] { return this.stored.map(copy); }
  /**
   * Every project id projects.json holds: the listed ones and the entries load() skipped for a bad path (a hand edit the
   * owner may still fix). Stage 3.1b's startup sweep keeps their memory notes (src/features/memory.ts).
   */
  knownIds(): string[] { return [...this.stored.map((p) => p.id), ...this.skipped]; }
  get(id: string): Project | undefined {
    const p = this.stored.find((x) => x.id === id);
    return p && copy(p);
  }
  /** Project id by realpath (the picker marks folders that already are a project). */
  byPath(): Map<string, string> { return new Map(this.list().map((p) => [p.path, p.id])); }

  /**
   * Is the project's folder usable right now: its stored realpath still resolves to itself (no component swapped for a
   * symlink) and is a directory. Returns the reason code when not.
   */
  check(p: Project): { available: true } | { available: false; reason: string } {
    let real: string;
    try { real = realpathSync(p.path); } catch { return { available: false, reason: "project_missing" }; }
    if (real !== p.path) return { available: false, reason: "project_replaced" };
    try { if (!statSync(real).isDirectory()) return { available: false, reason: "project_missing" }; } catch { return { available: false, reason: "project_missing" }; }
    return { available: true };
  }

  /** The project by id, checked: 404 no_such_project, 409 project_unavailable {reason}. */
  resolveChecked(id: string): ResolvedProject {
    const p = PROJECT_ID.test(id) ? this.get(id) : undefined;
    if (!p) throw new ProjectError(404, "no_such_project", "no such project");
    const c = this.check(p);
    if (!c.available) throw new ProjectError(409, "project_unavailable", `the project folder cannot be used (${c.reason})`, { reason: c.reason });
    return p;
  }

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
    let p: Project | undefined;
    if (t.projectId !== undefined) {
      p = t.projectId ? this.get(t.projectId) : undefined;
      if (!p) throw new ProjectError(409, "project_unavailable", "the session's project was removed (project_removed)", { reason: "project_removed" });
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
      throw new ProjectError(409, "project_unavailable", "the conversation belongs to no project (project_removed)", { reason: "project_removed" });
    }
    const c = this.check(p);
    if (!c.available) throw new ProjectError(409, "project_unavailable", `the project folder ${p.path} cannot be used (${c.reason})`, { reason: c.reason });
    return p;
  }

  /** A public row (name display-masked by the caller's maskDeep; also here, like titles). */
  row(p: Project, sessions?: { active: number; archived: number }): ProjectRow {
    const c = this.check(p);
    return {
      id: p.id, name: maskAll(p.name), defaultName: basename(p.path) || p.path, path: p.path, display: displayPath(p.path),
      color: p.color ?? autoColor(p.path), colorAuto: p.color === null, createdAt: p.createdAt, lastUsed: p.lastUsed,
      available: c.available, ...(c.available ? {} : { reason: c.reason }), defaultModel: p.defaultModel ? { ...p.defaultModel } : null,
      ...(sessions ? { sessions } : {}),
    };
  }

  /** Adds a folder: normalize (any readable folder), duplicate check by realpath (409 project_exists {id}), cap. */
  add(input: { path?: unknown; name?: unknown; color?: unknown }): Promise<Project> {
    return this.exclusive(async () => {
      this.writable();
      const name = input.name === undefined ? "" : normalizeProjectName(input.name);
      const color = input.color === undefined ? null : normalizeColor(input.color);
      const real = normalizeInputPath(input.path);
      const dup = this.list().find((p) => p.path === real);
      if (dup) throw new ProjectError(409, "project_exists", "that folder is already a project", { id: dup.id });
      if (this.stored.length >= MAX_PROJECTS) throw new ProjectError(409, "too_many_projects", `too many projects (max ${MAX_PROJECTS})`, { max: MAX_PROJECTS });
      let id = newId();
      while (this.get(id)) id = newId();
      const now = this.now();
      const p: Project = { id, path: real, name, color, createdAt: now, lastUsed: now, defaultModel: null };
      this.stored.push(p);
      try { this.save(); } catch (e) { this.stored.pop(); throw e; }
      return { ...p };
    });
  }

  private mutate(id: string, fn: (p: { name: string; color: ProjectColor | null; defaultModel: DefaultModel | null }) => void): Project {
    this.writable();
    const p = PROJECT_ID.test(id) ? this.stored.find((x) => x.id === id) : undefined;
    if (!p) throw new ProjectError(404, "no_such_project", "no such project");
    const before = { name: p.name, color: p.color, defaultModel: p.defaultModel };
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
    if (model !== null && (!d || (model.thinkingLevel !== undefined && d.thinkingLevel !== model.thinkingLevel))) throw new ProjectError(400, "bad_model", "the model is not valid");
    return this.mutate(id, (p) => { p.defaultModel = d ?? null; });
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
      if (!PROJECT_ID.test(id) || !this.stored.some((x) => x.id === id)) throw new ProjectError(404, "no_such_project", "no such project");
      const out = purge ? await purge(id) : undefined;
      const n = await count(id);
      if (!n) throw new ProjectError(409, "project_in_use_unknown", "could not count the project's sessions; not removed");
      if (n.active || n.archived) throw new ProjectError(409, "project_in_use", "the project still has sessions", { active: n.active, archived: n.archived });
      // looked up again after the awaits (the index is only used here)
      const i = this.stored.findIndex((x) => x.id === id);
      if (i < 0) throw new ProjectError(404, "no_such_project", "no such project");
      const [gone] = this.stored.splice(i, 1);
      try { this.save(); } catch (e) { this.stored.splice(i, 0, gone!); throw e; }
      for (const fn of this.removedFns) {
        try { fn(id); } catch (e: any) { this.o.log?.(`project ${id}: cleanup after its removal failed: ${maskAll(String(e?.message ?? e)).slice(0, 200)}`); }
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
      if (!isAbsolute(folder) || CONTROL.test(folder)) throw new ProjectError(400, "bad_path", "the path is not valid");
      const real = realOr(folder);
      const same = this.stored.find((x) => x.path === real);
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
const copy = (p: Project): Project => ({ ...p, defaultModel: p.defaultModel ? { ...p.defaultModel } : null });
const safeName = (s: string) => { try { return normalizeProjectName(s); } catch { return ""; } };

// ---- folder browse / mkdir (the picker; host-side) -------------------------------------------------------------------

export type BrowseEntry = { name: string; path: string; link?: true; writable: boolean; projectId?: string };
export type BrowseResult = { path: string; display: string; parent: string | null; home: string; writable: boolean; projectId?: string; dirs: BrowseEntry[]; truncated?: true };

/**
 * Lists the subfolders of a folder (default: the home directory). Any folder the server user can read may be listed
 * (no deny list). Directories and symlinks to directories only; dot folders only with `hidden`; natural sort; at most
 * 1000 entries and 2 s (then truncated). Each entry says whether the server user can write to it (a hint only: every
 * listed folder can be opened as a project) and which project it already is (`byPath`: realpath -> project id).
 */
export function browseDirs(raw: unknown, hidden: boolean, byPath: ReadonlyMap<string, string> = new Map(), opts: { now?: () => number } = {}): BrowseResult {
  const real = normalizeInputPath(raw === undefined || raw === null || raw === "" ? homedir() : raw);
  const now = opts.now ?? Date.now;
  const start = now();
  let ents: import("node:fs").Dirent[];
  try { ents = readdirSync(real, { withFileTypes: true }); } catch (e: any) { throw pathError(e); }
  const cands = ents.filter((d) => (hidden || !d.name.startsWith(".")) && (d.isDirectory() || d.isSymbolicLink()));
  cands.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const dirs: BrowseEntry[] = [];
  let truncated = false;
  for (const d of cands) {
    if (dirs.length >= BROWSE_MAX || now() - start > BROWSE_MS) { truncated = true; break; }
    const full = join(real, d.name);
    try {
      let target = full;
      if (d.isSymbolicLink()) {
        if (!statSync(full).isDirectory()) continue;
        target = realpathSync(full);
      }
      const pid = byPath.get(target);
      dirs.push({ name: d.name, path: full, ...(d.isSymbolicLink() ? { link: true as const } : {}), writable: canWrite(target), ...(pid ? { projectId: pid } : {}) });
    } catch { /* an entry that cannot be checked is skipped */ }
  }
  const home = realOr(homedir());
  const pid = byPath.get(real);
  return {
    path: real, display: displayPath(real, home), parent: real === "/" ? null : dirname(real), home,
    writable: canWrite(real), ...(pid ? { projectId: pid } : {}), dirs, ...(truncated ? { truncated: true as const } : {}),
  };
}

/**
 * Creates a folder and any missing folders above it (mkdir -p) under its deepest existing, readable ancestor (no deny
 * list). Each folder to create must be a plain name (not "." / "..", <= 255 UTF-8 bytes (NAME_MAX), no control
 * characters), all checked before anything is created; the existing part is normalised like a typed path (realpath,
 * a directory, readable: 404 / 400 not_directory / 403).
 * 409 path_exists when the folder itself already exists; a failed create is reported like a browse (EACCES -> 403
 * path_no_access; folders already made above it stay). Returns the browse of the new folder.
 */
export function makeDir(raw: unknown, byPath: ReadonlyMap<string, string> = new Map()): BrowseResult {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_INPUT_PATH || CONTROL.test(raw)) throw new ProjectError(400, "bad_path", "the path is not valid");
  const abs = expandTilde(raw);
  if (!isAbsolute(abs)) throw new ProjectError(400, "path_not_absolute", "enter an absolute path");
  const parts = abs.split("/").filter((x) => x !== "");
  const last = parts[parts.length - 1];
  if (last === undefined || last === "." || last === "..") throw new ProjectError(400, "bad_path", "the folder name is not valid");
  // the deepest existing prefix (followed as the kernel would: "..", symlinks); the rest is created
  let k = parts.length;
  while (k > 0) {
    try { statSync(`/${parts.slice(0, k).join("/")}`); break; } catch { k--; }
  }
  const missing = parts.slice(k);
  if (!missing.length) throw new ProjectError(409, "path_exists", "something with that name already exists");
  for (const name of missing) { // every new name checked first, so a refusal never leaves a parent folder behind
    if (name === "." || name === ".." || Buffer.byteLength(name) > 255) throw new ProjectError(400, "bad_path", "the folder name is not valid");
  }
  const parent = normalizeInputPath(`/${parts.slice(0, k).join("/")}`);
  const target = join(parent, ...missing);
  try {
    // the first missing folder alone (EEXIST: made meanwhile, or a dangling symlink), then the rest recursively
    mkdirSync(join(parent, missing[0]!));
    if (missing.length > 1) mkdirSync(target, { recursive: true });
  } catch (e: any) {
    if (e?.code === "EEXIST") throw new ProjectError(409, "path_exists", "something with that name already exists");
    throw pathError(e);
  }
  return browseDirs(target, false, byPath);
}
