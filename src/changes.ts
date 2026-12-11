// What changed in a session's folder, to review on a phone (Stage 2.5a; adapted from pi-pocket (MIT)
// src/server/changes.ts changesIn / diffOf / revertFile / piEdits / parseStatus / parseNumstat): the files the agent
// wrote or edited in the session (read from its tool calls: nothing new is stored), and, when the folder is a git
// repository, every uncommitted change there with its +/- counts, one file's diff on request, and a per-file revert.
// The folder is the session's (its worktree, Stage 2.3b, else the project root). Every git command runs in the
// project's folder (project-runner.ts git(): no hooks, no fsmonitor, no pager, no lazy fetch, literal pathspecs) with
// --no-ext-diff --no-textconv; a revert's deletes are git's too (git clean / git rm): the server never touches the
// project's files from the host. git never looks for a repository above the session folder (GIT_CEILING_DIRECTORIES:
// its parent), so `rev-parse --show-toplevel` either is the session folder or fails (a folder that is not a repository:
// only the agent's own edits are listed): status paths are relative to the folder, as every other command reads them.
// Only the project root is mounted, but a project under /usr (mounted whole) or a worktree that lost its .git file
// (the project root's .git is above it) would otherwise find one.
// A diff or revert names a path git status lists as changed, exactly: the path cannot point anywhere else. piayn's data
// folder (.piayn/: uploads, worktrees) is never listed. Output is RAW: the routes mask it (maskDeep / maskAll).
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import { maskAll } from "./mask.ts";
import type { ProjectBackend } from "./backend.ts";
import { git, GIT_SAFE_ARGS, gitSafeEnv, type RunResult } from "./project-runner.ts";
import { Refusal, refuse } from "./refusal.ts";
import { hostOs } from "./platform/index.ts";
import { projectKeyOs, topIsKey, type KeyOs } from "./platform/path-key.ts";

/** How git sees a change: M modified, A added (in the index, not in HEAD), D deleted, R renamed / copied, ?? untracked. */
export type ChangeStatus = "M" | "A" | "D" | "R" | "??";
export type ChangedFile = {
  /** Relative to the session's folder (the repository's top). */
  path: string;
  /** A renamed file's old path. */
  from?: string;
  status: ChangeStatus;
  /** Lines added and removed; absent for a binary file, or when a count was not read (big or many new files). */
  added?: number;
  removed?: number;
  /** The agent wrote or edited it in this session. */
  byPi: boolean;
  /** An unresolved merge conflict (status UU, AA, DD, ...): not revertible here. */
  conflict?: boolean;
  /** Its path holds a known secret: shown masked, so it cannot be sent back (no diff, no revert). Set by the route. */
  masked?: boolean;
};
export type Changes = {
  /** The folder is a git repository (else `files` is empty and `piOnly` holds every file the agent edited). */
  git: boolean;
  /** The repository has no commit yet: every file is new. */
  noCommits?: boolean;
  files: ChangedFile[];
  /** Changed files left out of `files`, past MAX_FILES. */
  more: number;
  /**
   * Files the agent wrote or edited that git shows no change for (committed since, reverted, or no repository), relative
   * to the session's folder, with the entry of its newest answer that did.
   */
  piOnly: { path: string; entryId: number; masked?: boolean }[];
};
/** An edit the agent made (agent.ts sessionEdits): the path as the tool got it, and the answer's entry. */
export type Edit = { path: string; entryId: number };
/** runner: the project's backend (local or SSH, src/backend.ts); root: the project's path; cwd: the session's folder (its worktree), if not the root. */
export type ChangesTarget = { runner: ProjectBackend; root: string; cwd?: string };

/** A refused or failed request: 400 bad_path, 404 no_such_change, 409 not_revertible {reason}, 500 git_failed. */
export class ChangesError extends Refusal {
  static override mask = "message" as const;
}

/** The most changed files listed (the rest: `more`). */
export const MAX_FILES = 500;
/** The most of one diff sent (bytes of git's output; the rest: truncated). */
export const MAX_DIFF = 300_000;
/** Untracked files counted (one script in the project's folder for all of them), and the biggest one counted. */
export const MAX_COUNTED = 200;
const MAX_COUNTED_BYTES = 2_000_000;
/** The longest path taken from a request. */
export const CHANGE_PATH_MAX = 4096;
const GIT_MS = 15_000;
const LIST_BYTES = 8 * 1024 * 1024;
/**
 * piayn's data folder inside a project (uploads, worktrees): never listed. (Stage 10.5s, SR5 S5) Compared by the
 * project's path key (src/platform/path-key.ts: on macOS `.Piayn/x` is in it); a file named .piayn is not in it.
 */
export const inDataDir = (os: KeyOs, rel: string) => rel.includes("/") && topIsKey(os, rel, ".piayn");
/**
 * Diffs as the viewer reads them, whatever the repository's config says: no external diff program or text conversion,
 * no colors, git's usual a/ and b/ prefixes (diff.mnemonicPrefix / diff.noprefix change them).
 */
const DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color", "--src-prefix=a/", "--dst-prefix=b/"];

/** A porcelain code of an unresolved merge conflict. */
export const conflicted = (code: string) => code.includes("U") || code === "AA" || code === "DD";
const statusOf = (code: string): ChangeStatus =>
  code === "??" ? "??" : code.includes("R") || code.includes("C") ? "R" : code.includes("A") ? "A" : code.includes("D") ? "D" : "M";

/** `git status --porcelain=v1 -z`: each change, and the path a renamed or copied file had (`from`, its own field). */
export function parseStatus(output: string): { code: string; path: string; from?: string }[] {
  const fields = output.split("\0");
  const out: { code: string; path: string; from?: string }[] = [];
  for (let at = 0; at < fields.length; at++) {
    const f = fields[at]!;
    if (f.length < 4) continue;
    const code = f.slice(0, 2), path = f.slice(3);
    if (code.includes("R") || code.includes("C")) { at++; out.push({ code, path, ...(fields[at] ? { from: fields[at] } : {}) }); }
    else out.push({ code, path });
  }
  return out;
}

/** `git diff --numstat -z`: lines added and removed per path ({} for a binary file). */
export function parseNumstat(output: string): Map<string, { added?: number; removed?: number }> {
  const fields = output.split("\0");
  const counts = new Map<string, { added?: number; removed?: number }>();
  for (let at = 0; at < fields.length; at++) {
    const [added = "", removed = "", ...parts] = fields[at]!.split("\t");
    if (added === "" || (added !== "-" && !/^\d+$/.test(added))) continue;
    const path = parts.join("\t");
    // a rename leaves the path empty and gives the old and the new one as the next two fields
    const name = path === "" ? fields[(at += 2)] : path;
    if (name === undefined) break;
    counts.set(name, added === "-" ? {} : { added: Number(added), removed: Number(removed) });
  }
  return counts;
}

/**
 * The files the agent edited, relative to `folder` (the session's), with the newest answer that did: `edits` as the
 * tools got them (relative to the folder, or absolute), resolved lexically. A path outside the folder (another part of
 * the project, the scratch HOME) or under .piayn/ is left out (changesIn first gives a local project's edits that are
 * outside by their letters their parent folder's real path: realEdits).
 */
export function piEdits(edits: readonly Edit[], folder: string, os: KeyOs = hostOs()): Map<string, number> {
  const out = new Map<string, number>();
  for (const e of edits) {
    if (typeof e.path !== "string" || !e.path || e.path.includes("\0") || e.path.startsWith("~")) continue;
    const rel = relOf(resolve(folder, e.path), folder);
    if (outside(rel) || topIsKey(os, rel, ".piayn")) continue;
    out.delete(rel); // newest last (Map order): the list shows the agent's files in the order it last touched them
    out.set(rel, e.entryId);
  }
  return out;
}

const outside = (rel: string) => !rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel);
const relOf = (abs: string, base: string) => relative(base, abs).split("\\").join("/");

/**
 * (Stage 10.5c, D514) A local project's edits, each one outside `folder` by its letters given its parent folder's real
 * path (the backend's realpath; the name itself as written: the file may be gone, or a link): an edit written as
 * /tmp/p/x while the folder is /private/tmp/p (macOS's /tmp, /var and /etc are links), or through any linked folder on
 * Linux, is the agent's edit in the folder. The rest as they are; one realpath per parent folder.
 */
async function realEdits(b: Pick<ProjectBackend, "realpath">, folder: string, edits: readonly Edit[]): Promise<Edit[]> {
  const parents = new Map<string, Promise<string | undefined>>();
  return Promise.all(edits.map(async (e) => {
    if (typeof e.path !== "string" || !e.path || e.path.includes("\0") || e.path.startsWith("~")) return e;
    const abs = resolve(folder, e.path);
    if (!outside(relOf(abs, folder))) return e;
    const up = dirname(abs);
    if (!parents.has(up)) parents.set(up, b.realpath(up).catch(() => undefined));
    const real = await parents.get(up);
    return real === undefined ? e : { ...e, path: join(real, basename(abs)) };
  }));
}

/** No repository above the session's folder: its parent is a ceiling (none for "/"). */
const ceiling = (o: ChangesTarget): Record<string, string> => {
  const folder = o.cwd ?? o.root, up = dirname(folder);
  return up === folder ? {} : { GIT_CEILING_DIRECTORIES: up };
};
const gitIn = (o: ChangesTarget, args: readonly string[], maxBytes = LIST_BYTES): Promise<RunResult> =>
  git(o.runner, o.cwd ?? o.root, args, { timeoutMs: GIT_MS, maxBytes, env: ceiling(o) });
const failed = (what: string, r: RunResult) =>
  refuse(ChangesError, "git_failed", `git ${what} failed${r.timedOut ? " (timed out)" : `: ${r.stderr.trim().split("\n").pop() ?? ""}`}`, { status: 500 });
/** Records of a -z output: a cut one at the end (the output was truncated) left out. */
const records = (r: RunResult) => { const s = r.stdout; if (!r.truncated) return s; const i = s.lastIndexOf("\0"); return i < 0 ? "" : s.slice(0, i + 1); };

/** Is the session's folder a repository (its top: the folder), and does it have a commit? undefined: not a repository. */
async function repoOf(o: ChangesTarget): Promise<{ head: boolean } | undefined> {
  let r: RunResult;
  try { r = await gitIn(o, ["rev-parse", "--show-toplevel"], 64 * 1024); } catch { return undefined; }
  if (r.code !== 0 || !r.stdout.trim()) return undefined;
  const h = await gitIn(o, ["rev-parse", "--verify", "--quiet", "HEAD"], 4096);
  return { head: h.code === 0 && !!h.stdout.trim() };
}

/** The status entries, .piayn/ left out (a project that never had a worktree has no exclude line for it). */
export async function statusList(o: ChangesTarget) {
  const r = await gitIn(o, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
  if (r.code !== 0) throw failed("status", r);
  return withoutData(parseStatus(records(r)), projectKeyOs(o.runner.kind));
}
/** Status entries neither of whose paths is under .piayn/ on `os`. */
export const withoutData = <T extends { path: string; from?: string }>(list: T[], os: KeyOs): T[] =>
  list.filter((c) => !inDataDir(os, c.path) && !(c.from !== undefined && inDataDir(os, c.from)));

/**
 * Counts of untracked files: one script in the folder runs `git diff --no-index --numstat` against /dev/null for each
 * (git's own binary / attributes handling, the same as the file's diff), skipping files over MAX_COUNTED_BYTES. The
 * server picks the files (the file helper's fileInfo, an lstat: a regular file or a link, at most MAX_COUNTED_BYTES),
 * the script only runs git (Stage 10.5c, D514: before, the script sized them with GNU stat's -c, which BSD stat
 * refuses: no counts on macOS).
 */
async function countNew(o: ChangesTarget, paths: string[]): Promise<Map<string, { added?: number; removed?: number }>> {
  if (!paths.length) return new Map();
  if (o.runner.batch) {
    // an SSH remote project (Stage 3.9e1): the host's helper counts (lines of a new file, binary ones without counts)
    try {
      const out = new Map<string, { added?: number; removed?: number }>();
      for (const x of await o.runner.batch.countNew(o.cwd ?? o.root, paths)) out.set(x.path, "binary" in x ? {} : { added: x.added, removed: x.removed });
      return out;
    } catch { return new Map(); }
  }
  const folder = o.cwd ?? o.root;
  const sized = await Promise.all(paths.map(async (p) => {
    const r: any = await o.runner.fs.call("fileInfo", [join(folder, p)]).catch(() => undefined);
    return r?.ok === true && (r.value?.kind === "file" || r.value?.kind === "symlink") && Number(r.value?.size) <= MAX_COUNTED_BYTES;
  }));
  const small = paths.filter((_, i) => sized[i]);
  if (!small.length) return new Map();
  const script = 'a=(); while [ "$1" != "--" ]; do a+=("$1"); shift; done; shift; ' +
    'for f; do git "${a[@]}" diff --no-index --numstat -z ' + DIFF_FLAGS.join(" ") + ' -- /dev/null "$f"; done; exit 0';
  try {
    const r = await o.runner.run(["/bin/bash", "-c", script, "piayn-count", ...GIT_SAFE_ARGS, "--", ...small],
      { cwd: o.cwd ?? o.root, env: { ...gitSafeEnv(o.runner), ...ceiling(o) }, timeoutMs: GIT_MS, maxBytes: LIST_BYTES });
    return parseNumstat(records(r));
  } catch { return new Map(); }
}

/** What changed in the session's folder (see Changes); `edits`: the agent's (agent.ts sessionEdits). */
export async function changesIn(o: ChangesTarget, edits: readonly Edit[]): Promise<Changes> {
  const folder = o.cwd ?? o.root;
  const mine = piEdits(o.runner.kind === "local" ? await realEdits(o.runner, folder, edits) : edits, folder, projectKeyOs(o.runner.kind));
  const repo = await repoOf(o);
  if (!repo) return { git: false, files: [], more: 0, piOnly: [...mine].map(([path, entryId]) => ({ path, entryId })) };
  const changed = await statusList(o);
  const shown = changed.slice(0, MAX_FILES);
  const counts = new Map<string, { added?: number; removed?: number }>();
  if (repo.head) {
    const r = await gitIn(o, ["diff", "HEAD", "--numstat", "-z", "-M", ...DIFF_FLAGS]);
    if (r.code === 0) for (const [k, v] of parseNumstat(records(r))) counts.set(k, v);
  }
  // HEAD diffs leave untracked files out (and without a commit every file is new)
  const fresh = shown.filter((c) => c.code === "??" || !repo.head).map((c) => c.path).filter((p) => !p.endsWith("/")).slice(0, MAX_COUNTED);
  for (const [k, v] of await countNew(o, fresh)) counts.set(k, v);
  const files = shown.map((c): ChangedFile => ({
    path: c.path, ...(c.from !== undefined ? { from: c.from } : {}), status: statusOf(c.code),
    ...counts.get(c.path), byPi: mine.has(c.path), ...(conflicted(c.code) ? { conflict: true } : {}),
  }));
  const listed = new Set(changed.map((c) => c.path));
  const piOnly = [...mine].filter(([p]) => !listed.has(p)).map(([path, entryId]) => ({ path, entryId }));
  return { git: true, ...(repo.head ? {} : { noCommits: true }), files, more: changed.length - shown.length, piOnly };
}

/**
 * The changed paths only (Stage 3.2d, the Files tree's marks, src/tree.ts treeMarks): the same repository check and the
 * same one `git status` as changesIn, without the +/- counts (no diff --numstat, no per-file count script). git: false
 * (and nothing) when the session's folder is not a repository. Raw: the route masks it.
 */
export async function changedPaths(o: ChangesTarget): Promise<{ git: boolean; changes: { path: string; status: ChangeStatus }[] }> {
  if (!await repoOf(o)) return { git: false, changes: [] };
  return { git: true, changes: (await statusList(o)).map((c) => ({ path: c.path, status: statusOf(c.code) })) };
}

/** A path from a request: a non-empty string without NUL, at most CHANGE_PATH_MAX characters. 400 bad_path otherwise. */
function checkPath(path: unknown): string {
  if (typeof path !== "string" || !path || path.length > CHANGE_PATH_MAX || path.includes("\0")) throw refuse(ChangesError, "bad_path", "invalid path", { status: 400 });
  return path;
}
/** The change git status lists for `path` (exactly), else 404 no_such_change. */
async function changeOf(o: ChangesTarget, path: string) {
  const repo = await repoOf(o);
  if (!repo) throw refuse(ChangesError, "no_such_change", "the session's folder is not a git repository", { status: 404 });
  const change = (await statusList(o)).find((c) => c.path === path);
  if (!change) throw refuse(ChangesError, "no_such_change", "that file has no uncommitted changes", { status: 404 });
  return { repo, change };
}

/**
 * The diff of one changed file against the last commit (a new file: its whole content). At most MAX_DIFF bytes, cut at
 * a line's end (truncated). Raw: the route masks it.
 */
export async function diffOf(o: ChangesTarget, pathIn: unknown): Promise<{ path: string; status: ChangeStatus; diff: string; truncated: boolean }> {
  const path = checkPath(pathIn);
  const { repo, change } = await changeOf(o, path);
  if (path.endsWith("/")) return { path, status: "??", diff: "", truncated: false }; // a nested repository: no diff of its own
  const fresh = change.code === "??" || !repo.head;
  // a renamed file is both its paths: given both, git shows what changed in it, not a whole new file
  const args = fresh ? ["diff", "--no-index", "-U3", ...DIFF_FLAGS, "--", "/dev/null", path]
    : ["diff", "HEAD", "-M", "-U3", ...DIFF_FLAGS, "--", ...(change.from !== undefined ? [change.from] : []), path];
  const r = await gitIn(o, args, MAX_DIFF);
  // --no-index exits 1 when the files differ, which is the point
  if (r.code !== 0 && !(fresh && r.code === 1)) throw failed("diff", r);
  let diff = r.stdout;
  if (r.truncated) { const nl = diff.lastIndexOf("\n"); diff = nl > 0 ? diff.slice(0, nl + 1) : ""; }
  return { path, status: statusOf(change.code), diff, truncated: r.truncated };
}

/** How a revert went: "restored" (back as the last commit has it) or "deleted" (it was new since the last commit). */
export type RevertKind = "restored" | "deleted";
/**
 * Put one changed file back as the last commit has it: edits undone, a deleted file back, a new file (untracked, or
 * added since the last commit) gone. Only a file git lists as changed. Refused (409 not_revertible {reason}): a renamed
 * or copied file (it changes two paths), a merge conflict (git is the place to choose), a nested repository (a folder).
 */
export async function revertFile(o: ChangesTarget, pathIn: unknown): Promise<RevertKind> {
  const path = checkPath(pathIn);
  const { repo, change } = await changeOf(o, path);
  const notRevertible = (reason: string) => refuse(ChangesError, "not_revertible", `this file cannot be reverted here (${reason}): use git`, { status: 409, params: { reason } });
  if (conflicted(change.code)) throw notRevertible("conflict");
  if (path.endsWith("/")) throw notRevertible("folder");
  if (change.code.includes("R") || change.code.includes("C")) throw notRevertible("renamed");
  const step = async (what: string, args: string[]) => { const r = await gitIn(o, args, 64 * 1024); if (r.code !== 0) throw failed(what, r); };
  // -f once: the file only (no folders, never a nested repository); pathspecs are literal (GIT_SAFE_ENV). -x: a file
  // added with `git add -f` is ignored once out of the index, and clean without -x would keep it (the pathspec is
  // one exact file, so -x reaches nothing else). Then the folders it leaves empty go too, up to the session's folder
  // (rmdir -p on the relative parent: it stops at the first folder that is not empty); git does not list empty
  // folders, so the view could not show them.
  const clean = async () => {
    await step("clean", ["clean", "-f", "-x", "-q", "--", path]);
    const up = dirname(path);
    if (up !== ".") await o.runner.run(["rmdir", "-p", "--", up], { cwd: o.cwd ?? o.root, timeoutMs: GIT_MS, maxBytes: 64 * 1024 }).catch(() => {});
  };
  if (change.code === "??") { await clean(); return "deleted"; }
  const inHead = repo.head && (await gitIn(o, ["cat-file", "-e", `HEAD:${path}`], 4096)).code === 0;
  if (!inHead) {
    // added since the last commit (or no commit at all): out of the index, then gone
    await step("rm", ["rm", "--cached", "--quiet", "--force", "--", path]);
    await clean();
    return "deleted";
  }
  // (Stage 11.6f) checkout, not restore (git 2.23's): one file in HEAD, its index entry and file as HEAD has them
  await step("restore", ["checkout", "HEAD", "--", path]);
  return "restored";
}

/** maskAll on the list's paths; a path it changes is marked `masked` (it cannot be sent back). */
export function maskChanges(c: Changes): Changes {
  const m = <T extends { path: string; from?: string; masked?: boolean }>(f: T): T => {
    const path = maskAll(f.path), from = f.from === undefined ? undefined : maskAll(f.from);
    return { ...f, path, ...(from !== undefined ? { from } : {}), ...(path !== f.path ? { masked: true } : {}) };
  };
  return { ...c, files: c.files.map(m), piOnly: c.piOnly.map(m) };
}
