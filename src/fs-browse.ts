// The folder picker's file-system half (Stage 3.9b1, D164; moved out of src/projects.ts without a change): a typed
// path made canonical, a folder's subfolders, mkdir -p — one implementation for the server's own picker (a local
// project) and the SSH remote helper's browse mode (3.9d, a remote project: "~" is the remote account's home there).
// Only node built-ins: it bundles for bun and node alike. src/projects.ts re-exports everything here; ProjectError is
// defined here so that both throw the one class the HTTP layer knows.
import { accessSync, constants, mkdirSync, readdirSync, realpathSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve, sep } from "node:path";
import { Refusal, refuse } from "./refusal.ts";

export const MAX_INPUT_PATH = 4096;
export const BROWSE_MAX = 1000;
export const BROWSE_MS = 2000;

/** A coded error for the HTTP layer: status, code (the UI's i18n key err.<code>), English message, optional params. */
export class ProjectError extends Refusal {}

/** `p` is `d` or inside it (both canonical, no trailing slash except "/"). */
export const within = (p: string, d: string) => p === d || p.startsWith(d.endsWith(sep) ? d : d + sep);
/** The realpath of `p`, or `p` resolved when it cannot be followed. */
export const realOr = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
const expandTilde = (p: string, home: string) => (p === "~" ? home : p.startsWith("~/") ? join(home, p.slice(2)) : p);
// C0 and C1 control characters (and DEL); a path never needs them
export const CONTROL = /[\u0000-\u001f\u007f-\u009f]/;

/** Where "~" points and what the picker starts in: the server user's home, or (the remote helper) the remote account's. */
export type BrowseHome = { home?: string };

/**
 * The canonical folder for a typed path: string, <= 4096 characters, no NUL / control characters; "~" and "~/x"
 * expand to the home directory; absolute; realpath'd; a directory; readable and searchable (write access is not
 * required). Throws ProjectError with the picker's codes.
 */
export function normalizeInputPath(raw: unknown, o: BrowseHome = {}): string {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_INPUT_PATH || CONTROL.test(raw)) throw refuse(ProjectError, "bad_path", "the path is not valid", { status: 400 });
  const p = expandTilde(raw, o.home ?? homedir());
  if (!isAbsolute(p)) throw refuse(ProjectError, "path_not_absolute", "enter an absolute path", { status: 400 });
  let real: string;
  try { real = realpathSync(resolve(p)); } catch (e: any) { throw pathError(e); }
  let st;
  try { st = statSync(real); } catch (e: any) { throw pathError(e); }
  if (!st.isDirectory()) throw refuse(ProjectError, "not_directory", "that is not a folder", { status: 400 });
  if (!canOpen(real)) throw refuse(ProjectError, "path_no_access", "permission denied", { status: 403 });
  return real;
}
/** The server user can list and enter the folder (what a project needs; write access is optional). */
export const canOpen = (real: string) => { try { accessSync(real, constants.R_OK | constants.X_OK); return true; } catch { return false; } };
const canWrite = (real: string) => { try { accessSync(real, constants.W_OK); return true; } catch { return false; } };
function pathError(e: any): ProjectError {
  switch (e?.code) {
    case "ENOENT": return refuse(ProjectError, "path_missing", "that folder does not exist", { status: 404 });
    case "ENOTDIR": return refuse(ProjectError, "not_directory", "that is not a folder", { status: 400 });
    case "ELOOP": return refuse(ProjectError, "path_loop", "symbolic link loop", { status: 400 });
    case "EACCES": case "EPERM": return refuse(ProjectError, "path_no_access", "permission denied", { status: 403 });
    default: return refuse(ProjectError, "bad_path", "the path is not valid", { status: 400 });
  }
}

/** "~/a/b" for a path inside the home directory, else the path itself. */
export function displayPath(p: string, home = realOr(homedir())): string {
  if (p === home) return "~";
  return within(p, home) ? `~/${p.slice(home.length + 1)}` : p;
}

export type BrowseEntry = { name: string; path: string; link?: true; writable: boolean; projectId?: string };
export type BrowseResult = { path: string; display: string; parent: string | null; home: string; writable: boolean; projectId?: string; dirs: BrowseEntry[]; truncated?: true };

/**
 * Lists the subfolders of a folder (default: the home directory). Any folder the server user can read may be listed
 * (no deny list). Directories and symlinks to directories only; dot folders only with `hidden`; natural sort; at most
 * 1000 entries and 2 s (then truncated). Each entry says whether the server user can write to it (a hint only: every
 * listed folder can be opened as a project) and which project it already is (`byPath`: realpath -> project id).
 */
export function browseDirs(raw: unknown, hidden: boolean, byPath: ReadonlyMap<string, string> = new Map(), opts: { now?: () => number } & BrowseHome = {}): BrowseResult {
  const real = normalizeInputPath(raw === undefined || raw === null || raw === "" ? opts.home ?? homedir() : raw, opts);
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
  const home = realOr(opts.home ?? homedir());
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
export function makeDir(raw: unknown, byPath: ReadonlyMap<string, string> = new Map(), o: BrowseHome = {}): BrowseResult {
  if (typeof raw !== "string" || raw.length === 0 || raw.length > MAX_INPUT_PATH || CONTROL.test(raw)) throw refuse(ProjectError, "bad_path", "the path is not valid", { status: 400 });
  const abs = expandTilde(raw, o.home ?? homedir());
  if (!isAbsolute(abs)) throw refuse(ProjectError, "path_not_absolute", "enter an absolute path", { status: 400 });
  const parts = abs.split("/").filter((x) => x !== "");
  const last = parts[parts.length - 1];
  if (last === undefined || last === "." || last === "..") throw refuse(ProjectError, "bad_path", "the folder name is not valid", { status: 400 });
  // the deepest existing prefix (followed as the kernel would: "..", symlinks); the rest is created
  let k = parts.length;
  while (k > 0) {
    try { statSync(`/${parts.slice(0, k).join("/")}`); break; } catch { k--; }
  }
  const missing = parts.slice(k);
  if (!missing.length) throw refuse(ProjectError, "path_exists", "something with that name already exists", { status: 409 });
  for (const name of missing) { // every new name checked first, so a refusal never leaves a parent folder behind
    if (name === "." || name === ".." || Buffer.byteLength(name) > 255) throw refuse(ProjectError, "bad_path", "the folder name is not valid", { status: 400 });
  }
  const parent = normalizeInputPath(`/${parts.slice(0, k).join("/")}`, o);
  const target = join(parent, ...missing);
  try {
    // the first missing folder alone (EEXIST: made meanwhile, or a dangling symlink), then the rest recursively
    mkdirSync(join(parent, missing[0]!));
    if (missing.length > 1) mkdirSync(target, { recursive: true });
  } catch (e: any) {
    if (e?.code === "EEXIST") throw refuse(ProjectError, "path_exists", "something with that name already exists", { status: 409 });
    throw pathError(e);
  }
  return browseDirs(target, false, byPath, o);
}
