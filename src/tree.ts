// The Files tile's folder listing (Stage 3.1d; after pi-pocket (MIT) web/files-panel.js, which lists folders through its
// file view): GET /api/sessions/:id/tree?path=<folder>[&all=1] answers with one TreeFolder, a single folder of the
// session's folder (its worktree when it has one, Stage 2.3b, else the project root), read lazily as the browser opens
// folders. The "Go to file" filter uses the @ mention list (GET /files, src/files.ts), not this route.
// Confinement: `path` is relative to the session's folder ("" for it); an absolute path, "~" or a ".." part is refused
// before anything is read, and the real path (symlinks followed, workspaceConfiner: the viewer's check) must be the
// session's folder or inside it, so neither a link nor a worktree's "../.." leads out (403 outside_project). The read
// itself goes through the project's sandbox file helper (fileInfo, listDir), so a link swapped in after the check still
// cannot reach outside the project.
// Hiding (a listing default, not a refusal: with all=1 everything is listed, the hidden ones marked `ignored`): inside a
// git repository what git ignores (`git check-ignore` in the project's sandbox, project-sandbox.ts git(): no hooks, no
// fsmonitor) plus .git; outside one, hidden (dot) entries and the dependency folders the mention walk skips (files.ts
// WALK_SKIP), so the tree hides what the @ list leaves out. piayn's data folder (.piayn/ at the project root) is hidden
// too. Errors carry fixed texts (never a path). Entry names holding a known secret are masked and marked `masked`, as
// the viewer's are (no path to open them by); the route maskDeeps the whole answer too.
import { join, relative } from "node:path";
import { maskAll } from "./mask.ts";
import type { ProjectBackend } from "./backend.ts";
import { POSIX_PATHS } from "./path-flavor.ts";
import { git } from "./project-sandbox.ts";
import { WALK_SKIP } from "./files.ts";
import { Refusal } from "./refusal.ts";

/** The most entries of one folder sent (after hiding); the rest: truncated. */
export const TREE_ENTRIES = 1000;
/** The most entries of one folder looked at (sorted by name first); past it: truncated. */
export const TREE_SCAN = 20_000;
/** Longest `path` parameter taken. */
export const TREE_PATH_MAX = 4096;
/** git check-ignore: its time and output caps (past them nothing is taken as ignored, git rules kept: the tree shows more, never less). */
const IGNORE_MS = 5_000;
const IGNORE_BYTES = 4 * 1024 * 1024;

export type TreeEntry = { name: string; dir: boolean; link: boolean; ignored?: true; masked?: true };
/**
 * path: the folder, relative to the session's folder ("" for it), with "/" between parts; entries: folders first, then
 * by name; hidden: how many entries the default leaves out (0 with all=1); git: hiding followed git's ignore rules.
 */
export type TreeFolder = { path: string; entries: TreeEntry[]; truncated: boolean; hidden: number; git: boolean };

export class TreeError extends Refusal {
  constructor(status: number, code: string, message: string) { super(code, status, message); }
}
/** sb: the project's sandbox; root: the project's path; cwd: the session's folder (its worktree), if not the root. */
export type TreeTarget = { sb: ProjectBackend; root: string; cwd?: string };

/** The relative folder path the browser sent, made plain ("a/b"; "" for the session's folder). Throws TreeError 400 / 403. */
export function treePath(path: unknown): string {
  if (path === undefined || path === null) return "";
  if (typeof path !== "string" || path.length > TREE_PATH_MAX || path.includes("\0")) throw new TreeError(400, "bad_path", "invalid path");
  // only a real tilde ("~", "~/..."), as confinePath reads one: a folder named "~notes" is an ordinary name
  if (path.startsWith("/") || /^~(?=$|\/)/.test(path)) throw new TreeError(400, "bad_path", "the path must be relative to the session folder");
  const parts = path.split("/").filter((p) => p !== "" && p !== ".");
  if (parts.includes("..")) throw new TreeError(403, "outside_project", "path outside the session folder");
  return parts.join("/");
}

/** Which of `names` (entries of the folder `dirAt`, folders with a trailing "/") git ignores; undefined outside git. */
async function ignoredNames(sb: ProjectBackend, dirAt: string, names: string[]): Promise<Set<string> | undefined> {
  let r;
  try {
    // check-ignore refuses the literal-pathspec mode git() sets ("pathspec magic not supported"): off for this read,
    // with every name written "./<name>" so none is read as magic (":(top)..."); git echoes each ignored one as given
    r = await git(sb, dirAt, ["check-ignore", "-z", "--stdin"], { stdin: names.map((n) => `./${n}\0`).join(""), env: { GIT_LITERAL_PATHSPECS: "0" }, timeoutMs: IGNORE_MS, maxBytes: IGNORE_BYTES });
  } catch { return undefined; }
  // cut short (out of time, or more output than kept): git was reading the names, so this is a repository; nothing is
  // taken as ignored (git rules, only .git hidden), rather than the non-git rule that would hide dot entries as well
  if (r.timedOut || r.truncated) return new Set();
  // 0: some ignored, 1: none; anything else: no git rules (128 is mostly "not a repository", but also e.g. git's
  // "dubious ownership" refusal inside one: the non-git rule then applies)
  if (r.code !== 0 && r.code !== 1) return undefined;
  const out = new Set<string>();
  for (const p of r.stdout.split("\0")) if (p) out.add(p.replace(/^\.\//, "").replace(/\/+$/, ""));
  return out;
}

/** One folder of the session's folder, as TreeFolder says. `all`: list the hidden entries too (marked `ignored`). */
export async function listTree(o: TreeTarget, path: unknown, all = false): Promise<TreeFolder> {
  const rel = treePath(path);
  let rootReal: string, cwdReal: string, safe: (p: string) => Promise<string>;
  try { ({ rootReal, cwdReal, safe } = await o.sb.locate({ cwd: o.cwd, tilde: false })); } catch { throw new TreeError(404, "no_such_file", "the project folder is gone"); }
  let real: string;
  try { real = await safe(rel === "" ? "." : rel); } catch (e: any) {
    if (String(e?.message ?? "").startsWith("path outside")) throw new TreeError(403, "outside_project", "path outside the session folder");
    throw new TreeError(404, "no_such_file", "no such folder");
  }
  // the session's folder or below it: a link (or a worktree's own "..") into the rest of the project is refused too
  // (the project's path flavor: an SSH remote project on Windows has Windows paths, Stage 3.9e2)
  const P = o.sb.path ?? POSIX_PATHS;
  if (P === POSIX_PATHS ? real !== cwdReal && !real.startsWith(cwdReal + "/") : !P.within(real, cwdReal)) throw new TreeError(403, "outside_project", "path outside the session folder");
  // the root is bound at its own path inside the sandbox (the same as the real one unless that path has a symlink)
  const at = P === POSIX_PATHS ? (r: string) => { const x = relative(rootReal, r); return x ? join(o.root, x) : o.root; } : (r: string) => { const x = P.relative(rootReal, r); return x ? P.join(o.root, x) : o.root; };
  const st = await o.sb.fs.call("fileInfo", [at(real)]);
  if (!st?.ok) throw new TreeError(404, "no_such_file", "no such folder");
  if (st.value?.kind !== "directory") throw new TreeError(400, "not_a_folder", "not a folder");
  const r = await o.sb.fs.call("listDir", [at(real)]);
  // a folder the server may not read (EACCES / EPERM: the helper's permission_denied) is a 403 with its own code, not a
  // missing folder: the tree shows why instead of forgetting it (Stage 4.7r, D230; after pi-pocket (MIT) cd013d55)
  if (r?.error?.code === "permission_denied") throw new TreeError(403, "folder_no_access", "the server cannot read this folder");
  if (!r?.ok || !Array.isArray(r.value)) throw new TreeError(404, "no_such_file", "cannot list the folder");
  let raw: TreeEntry[] = r.value.map((e: any) => ({ name: String(e?.name ?? ""), dir: e?.kind === "directory", link: e?.kind === "symlink" }))
    .filter((e: TreeEntry) => e.name && e.name !== "." && e.name !== ".." && !e.name.includes("/"));
  raw.sort((a, b) => Number(b.dir) - Number(a.dir) || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  let truncated = false;
  if (raw.length > TREE_SCAN) { raw = raw.slice(0, TREE_SCAN); truncated = true; }
  const atTop = real === rootReal;
  const ignored = raw.length ? await ignoredNames(o.sb, at(real), raw.map((e) => (e.dir ? `${e.name}/` : e.name))) : undefined;
  const gitRules = ignored !== undefined;
  const hide = (e: TreeEntry) => e.name === ".git" || (atTop && e.name === ".piayn")
    || (gitRules ? ignored!.has(e.name) : e.name.startsWith(".") || (e.dir && WALK_SKIP.has(e.name)));
  const out: TreeEntry[] = [];
  let hidden = 0;
  for (const e of raw) {
    if (hide(e)) { if (!all) { hidden++; continue; } e.ignored = true; }
    // masked here, not only by the route's maskDeep: the browser must know the name it got is not the real one
    const m = maskAll(e.name);
    if (m !== e.name) { e.name = m; e.masked = true; }
    out.push(e);
  }
  if (out.length > TREE_ENTRIES) { out.length = TREE_ENTRIES; truncated = true; }
  return { path: P === POSIX_PATHS ? relative(cwdReal, real) : P.rel(cwdReal, real), entries: out, truncated, hidden, git: gitRules };
}

/** The most changed paths sent with marks (Stage 3.2d; the rest: `more`), and the most folders marked as holding a change. */
export const TREE_MARKS = 5000;
/** A change's mark as the Changes view shows it: M modified, A added, D deleted, R renamed / copied, ?? untracked. */
export type TreeMarkStatus = "M" | "A" | "D" | "R" | "??";
/**
 * The Files tree's marks (Stage 3.2d), from one `git status` of the session's folder (changes.ts changedPaths):
 * files: each changed path that is in the tree, with its status (a nested repository's "sub/" as the folder "sub");
 * dirs: every folder that holds a change (a deleted file's folders too), so a closed folder shows a dot; deleted: the
 * deleted files, which the tree has no row for (counted, see the Changes view); more: changed paths left out past
 * TREE_MARKS (folders past it get no dot). Paths relative to the session's folder, as the tree's.
 */
export type TreeMarks = { git: boolean; files: { path: string; status: TreeMarkStatus }[]; dirs: string[]; deleted: number; more: number };
export function treeMarks(git: boolean, changes: readonly { path: string; status: TreeMarkStatus }[], cap = TREE_MARKS): TreeMarks {
  const files: TreeMarks["files"] = [], dirs = new Set<string>();
  let deleted = 0, more = 0;
  for (const c of changes) {
    const path = c.path.replace(/\/+$/, "");
    if (!path) continue;
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++) {
      const d = parts.slice(0, i).join("/");
      if (dirs.size < cap) dirs.add(d);
    }
    if (c.status === "D") { deleted++; continue; }
    if (files.length < cap) files.push({ path, status: c.status }); else more++;
  }
  return { git, files, dirs: [...dirs], deleted, more };
}
