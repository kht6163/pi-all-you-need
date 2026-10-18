// Projects (pi-pocket style): every session belongs to one project, a host folder its tools are confined to.
// - data/projects.json (600, atomic writes): {v:1, projects:[{id, path (realpath), name, color, createdAt, lastUsed}]}.
//   "default" (the 기본 프로젝트) is never stored as a path: it is always paths.workspace; an entry {id:"default"} only
//   carries its name and color. A corrupt file is logged once, never overwritten, and every mutation answers 503
//   projects_unreadable until it is fixed (the default project keeps working).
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

export const PROJECT_COLORS = ["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"] as const;
export type ProjectColor = (typeof PROJECT_COLORS)[number];
export const MAX_PROJECTS = 200;
export const DEFAULT_PROJECT_ID = "default";
/** Route / stored id shape: "default" or "p" + 10 of [a-z0-9]. */
export const PROJECT_ID = /^(default|p[a-z0-9]{10})$/;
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

export type Project = { id: string; path: string; name: string; color: ProjectColor | null; createdAt: number; lastUsed: number; isDefault: boolean };
/** A project whose folder was just checked (resolveFor / resolveChecked). */
export type ResolvedProject = Project;
export type ProjectRow = {
  id: string; name: string; defaultName: string; path: string; display: string; color: ProjectColor; colorAuto: boolean;
  createdAt: number; lastUsed: number; isDefault: boolean; available: boolean; reason?: string;
  sessions?: { active: number; archived: number };
};
type Stored = { id: string; path?: string; name?: string; color?: string | null; createdAt?: number; lastUsed?: number };

export type ProjectStoreOptions = {
  file: string;
  /** paths.workspace (realpath, after ensureDirs). */
  defaultPath: string;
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
  private defaultMeta: { name: string; color: ProjectColor | null } = { name: "", color: null };
  /** projects.json exists but cannot be used: list the default only, refuse every mutation (503). */
  unreadable = false;
  private chain: Promise<unknown> = Promise.resolve();
  private loggedCwd = new Set<string>();
  constructor(private o: ProjectStoreOptions) {}
  private now() { return this.o.now?.() ?? Date.now(); }

  /** Reads projects.json (missing = no projects). A corrupt file is logged once and never overwritten. */
  load(): void {
    this.stored = [];
    this.defaultMeta = { name: "", color: null };
    this.unreadable = false;
    if (!existsSync(this.o.file)) return;
    let doc: any;
    try { doc = JSON.parse(readFileSync(this.o.file, "utf8")); } catch {
      this.unreadable = true;
      this.o.log?.(`${this.o.file} cannot be read (invalid JSON); only the default project is available and nothing is written over it until it is fixed`);
      return;
    }
    if (!doc || typeof doc !== "object" || doc.v !== 1 || !Array.isArray(doc.projects)) {
      this.unreadable = true;
      this.o.log?.(`${this.o.file} has an unknown format; only the default project is available and nothing is written over it until it is fixed`);
      return;
    }
    const seen = new Set<string>();
    for (const s of doc.projects as Stored[]) {
      if (!s || typeof s.id !== "string" || !PROJECT_ID.test(s.id) || seen.has(s.id)) continue;
      seen.add(s.id);
      const name = typeof s.name === "string" ? safeName(s.name) : "";
      const color = typeof s.color === "string" && (PROJECT_COLORS as readonly string[]).includes(s.color) ? s.color as ProjectColor : null;
      if (s.id === DEFAULT_PROJECT_ID) { this.defaultMeta = { name, color }; continue; }
      if (typeof s.path !== "string" || !isAbsolute(s.path) || CONTROL.test(s.path)) continue;
      this.stored.push({ id: s.id, path: s.path, name, color, createdAt: Number(s.createdAt) || 0, lastUsed: Number(s.lastUsed) || 0, isDefault: false });
    }
  }

  private save(): void {
    const projects: Stored[] = [];
    if (this.defaultMeta.name || this.defaultMeta.color) projects.push({ id: DEFAULT_PROJECT_ID, name: this.defaultMeta.name, color: this.defaultMeta.color });
    for (const p of this.stored) projects.push({ id: p.id, path: p.path, name: p.name, color: p.color, createdAt: p.createdAt, lastUsed: p.lastUsed });
    writeFileAtomic(this.o.file, `${JSON.stringify({ v: 1, projects }, null, 2)}\n`);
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

  get defaultProject(): Project {
    return { id: DEFAULT_PROJECT_ID, path: this.o.defaultPath, name: this.defaultMeta.name, color: this.defaultMeta.color, createdAt: 0, lastUsed: 0, isDefault: true };
  }
  /** The default project first, then the stored ones in stored order. */
  list(): Project[] { return [this.defaultProject, ...this.stored.map((p) => ({ ...p }))]; }
  get(id: string): Project | undefined {
    if (id === DEFAULT_PROJECT_ID) return this.defaultProject;
    const p = this.stored.find((x) => x.id === id);
    return p && { ...p };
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

  /**
   * The project a conversation's tools run in (the env factory, agent.ts): `projectId` when given (unknown id: removed,
   * refused). agent.ts passes "default" for every piayn session without meta.projectId (sessions from before projects,
   * default-project sessions), so such a session is never captured by a folder added later. Only a conversation with no
   * piayn meta (a subagent, which inherits its parent's cwd) gets no projectId: then the project whose path equals the
   * conversation's cwd, else the default (a cwd matching nothing is logged once).
   * Checked on every call; throws ProjectError project_unavailable with the reason.
   */
  resolveFor(t: { conversationId: unknown; projectId?: string; cwd?: string }): ResolvedProject {
    let p: Project | undefined;
    if (t.projectId) {
      p = this.get(t.projectId);
      if (!p) throw new ProjectError(409, "project_unavailable", "the session's project was removed", { reason: "project_removed" });
    } else if (t.cwd !== undefined) {
      p = this.list().find((x) => x.path === t.cwd);
    }
    if (!p) {
      const key = String(t.conversationId);
      if (t.cwd !== undefined && t.cwd !== this.o.defaultPath && !this.loggedCwd.has(key)) {
        this.loggedCwd.add(key);
        this.o.log?.(`session ${key}: cwd ${t.cwd} matches no project; using the default project`);
      }
      p = this.defaultProject;
    }
    const c = this.check(p);
    if (!c.available) throw new ProjectError(409, "project_unavailable", `the project folder ${p.path} cannot be used (${c.reason})`, { reason: c.reason });
    return p;
  }

  /** A public row (name display-masked by the caller's maskDeep; also here, like titles). */
  row(p: Project, sessions?: { active: number; archived: number }): ProjectRow {
    const c = this.check(p);
    return {
      id: p.id, name: maskAll(p.name), defaultName: p.isDefault ? "Default project" : basename(p.path) || p.path, path: p.path, display: displayPath(p.path),
      color: p.color ?? autoColor(p.path), colorAuto: p.color === null, createdAt: p.createdAt, lastUsed: p.lastUsed, isDefault: p.isDefault,
      available: c.available, ...(c.available ? {} : { reason: c.reason }), ...(sessions ? { sessions } : {}),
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
      const p: Project = { id, path: real, name, color, createdAt: now, lastUsed: now, isDefault: false };
      this.stored.push(p);
      try { this.save(); } catch (e) { this.stored.pop(); throw e; }
      return { ...p };
    });
  }

  private mutate(id: string, fn: (p: { name: string; color: ProjectColor | null }) => void): Project {
    this.writable();
    const p = PROJECT_ID.test(id) ? (id === DEFAULT_PROJECT_ID ? this.defaultMeta : this.stored.find((x) => x.id === id)) : undefined;
    if (!p) throw new ProjectError(404, "no_such_project", "no such project");
    const before = { name: p.name, color: p.color };
    fn(p);
    try { this.save(); } catch (e) { Object.assign(p, before); throw e; }
    return this.get(id)!;
  }
  rename(id: string, raw: unknown): Project { const name = normalizeProjectName(raw); return this.mutate(id, (p) => { p.name = name; }); }
  recolor(id: string, raw: unknown): Project { const color = normalizeColor(raw); return this.mutate(id, (p) => { p.color = color; }); }

  /**
   * Removes a project from the list (nothing on disk is deleted). Refused for the default (400 project_default), while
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
      if (id === DEFAULT_PROJECT_ID) throw new ProjectError(400, "project_default", "the default project cannot be removed");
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
      return out;
    });
  }

  /** lastUsed = now (a session was created in it). Best effort: a write error is logged, never fails the create. */
  touch(id: string): void {
    if (this.unreadable || id === DEFAULT_PROJECT_ID) return;
    const p = this.stored.find((x) => x.id === id);
    if (!p) return;
    p.lastUsed = this.now();
    try { this.save(); } catch (e: any) { this.o.log?.(`projects.json: cannot record lastUsed: ${String(e?.message ?? e)}`); }
  }
}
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
 * Creates one new folder (non-recursive) inside an existing, readable folder (no deny list). 409 path_exists,
 * 404 path_missing (parent), 403 path_no_access. Returns the browse of the new folder.
 */
export function makeDir(raw: unknown, byPath: ReadonlyMap<string, string> = new Map()): BrowseResult {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_INPUT_PATH || CONTROL.test(raw)) throw new ProjectError(400, "bad_path", "the path is not valid");
  const abs = expandTilde(raw);
  if (!isAbsolute(abs)) throw new ProjectError(400, "path_not_absolute", "enter an absolute path");
  const trimmed = abs.length > 1 ? abs.replace(/\/+$/, "") : abs;
  const name = basename(trimmed);
  if (!name || name === "." || name === ".." || name.length > 255 || name.includes("/") || CONTROL.test(name)) throw new ProjectError(400, "bad_path", "the folder name is not valid");
  const parent = normalizeInputPath(dirname(trimmed));
  const target = join(parent, name);
  try { mkdirSync(target); } catch (e: any) {
    if (e?.code === "EEXIST") throw new ProjectError(409, "path_exists", "something with that name already exists");
    throw pathError(e);
  }
  return browseDirs(target, false, byPath);
}
