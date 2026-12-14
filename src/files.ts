// The files of a session's folder, for @ mentions in the composer (Stage 2.4c; adapted from pi-pocket (MIT)
// src/server/files.ts listFiles / FileLists). GET /api/sessions/:id/files answers with one FileList; the browser
// matches it itself as people type (public/lib.js suggestFiles), so typing never waits on the network.
// The folder is the session's (its worktree when it has one, Stage 2.3b, else the project root). In a git repository
// the list is git's, run in the project's folder (project-runner.ts git(): no hooks, no fsmonitor, no lazy fetch): the
// tracked files and the untracked ones it does not ignore. Elsewhere (or when git fails or lists nothing) it is a
// walk through the project's file helper (listDir), nearest folders first, with caps on files and time; the
// walk skips hidden folders and dependency folders (a listing heuristic, not a refusal: nothing is denied by name, and
// the git list keeps whatever git lists). piayn's own data folder (.piayn/: uploads, worktrees) is never listed.
// A path whose text holds a known secret is left out (its masked text could not name the file); the route maskDeeps the
// answer too. Lists are kept briefly per folder and made at most once at a time.
import { createHash } from "node:crypto";
import { maskAll } from "./mask.ts";
import type { ProjectBackend } from "./backend.ts";
import { mapInto, POSIX_PATHS } from "./path-flavor.ts";
import { git } from "./project-runner.ts";
import { projectKeyOs, topIsKey, type KeyOs } from "./platform/path-key.ts";

/** The most files a list holds. Past it, the files nearest the folder's top are kept. */
export const MAX_FILES = 50_000;
/** The most files a walk outside git finds, and how long it may take (checked between folders). */
export const WALK_FILES = 20_000;
export const WALK_MS = 3_000;
/** git ls-files: its time and output caps (past the bytes the list is cut, and truncated). */
const GIT_MS = 10_000;
const GIT_BYTES = 16 * 1024 * 1024;
/**
 * A list is fresh for ten times what the folder's quickest make took, within these bounds: a slow walk is not repeated
 * every keystroke. (Stage 12.3s) The quickest of the makes kept for the folder, and none for its first (FRESH_MIN_MS):
 * a make the machine slowed (its load, a first start of git or the file helper) says nothing of what the next one costs,
 * and kept a small folder's list for up to a minute without a file made since (the Files tile's Go to file, the @ list).
 */
const FRESH_MIN_MS = 2_000;
const FRESH_MAX_MS = 60_000;
/**
 * (Stage 11.1s) A list asked for fresh (GET /files?fresh=1: a bare name in an answer looked for, which the agent may have
 * just written) is made again unless another fresh ask started one this long ago at most (asks at once share it).
 */
export const FRESH_ASKED_MS = 500;
/** How many folders' lists are kept. */
const KEEP = 16;
/** The longest ?q= taken. */
export const FILES_QUERY_MAX = 256;
/** Folders a walk outside git skips (besides hidden ones): dependencies and build caches. */
const SKIP = new Set(["node_modules", "__pycache__", "bower_components", "venv", "site-packages", "target", "dist-newstyle"]);
/** (Stage 3.1d: the Files tree hides them by default outside git: src/tree.ts.) */
export const WALK_SKIP: ReadonlySet<string> = SKIP;
/** piayn's data folder inside a project (uploads, worktrees): never listed. */

export type FileList = {
  /** Paths relative to the session's folder, with "/" between parts. */
  files: string[];
  /** True when the folder has more files than the list holds (or a walk stopped at its time cap). */
  truncated: boolean;
  /** Changes whenever the list does (a browser that has it hears only {same: true}). */
  version: string;
  /** Where the list came from. */
  source: "git" | "walk";
};
/** runner: the project's backend; root: the project's path; cwd: the session's folder (its worktree), if not the root. */
export type FilesTarget = { runner: ProjectBackend; root: string; cwd?: string };

/**
 * Paths worth listing: not empty, not under .piayn/ (Stage 10.5s, SR5 S5: by `os`'s path key, `.Piayn/x` on macOS),
 * no known secret in them.
 */
export const keepPath = (os: KeyOs, p: string) => p !== "" && !(p.includes("/") && topIsKey(os, p, ".piayn")) && maskAll(p) === p;

/** The files git lists in `cwd` (a real path), or undefined when it is not a repository there (or git failed). */
async function gitFiles(runner: ProjectBackend, cwd: string): Promise<{ files: string[]; truncated: boolean } | undefined> {
  const os = projectKeyOs(runner.kind);
  let r;
  try { r = await git(runner, cwd, ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], { timeoutMs: GIT_MS, maxBytes: GIT_BYTES }); } catch { return undefined; }
  if (r.code !== 0) return undefined;
  const parts = r.stdout.split("\0");
  // the last part is "" after a whole list; cut short, it is a partial path
  parts.pop();
  // (a conflicted file is listed once per stage)
  const files = [...new Set(parts)].filter((p) => keepPath(os, p));
  // a folder git ignores entirely, inside a repository, is still worth a walk
  return files.length ? { files, truncated: r.truncated } : undefined;
}

/** The files under `cwd` (a real path), nearest folders first: at most `max`, found within `ms`. */
async function walkFiles(fs: ProjectBackend["fs"], at: (real: string) => string, cwd: string, max: number, ms: number, os: KeyOs): Promise<{ files: string[]; truncated: boolean }> {
  const deadline = Date.now() + ms;
  const files: string[] = [];
  const queue = [""];
  for (let i = 0; i < queue.length; i++) {
    if (files.length >= max || Date.now() > deadline) return { files, truncated: true };
    const dir = queue[i]!;
    let r;
    try { r = await fs.call("listDir", [at(dir === "" ? cwd : `${cwd}/${dir}`)]); } catch { continue; }
    if (!r?.ok || !Array.isArray(r.value)) continue;
    const entries = r.value.map((e: any) => ({ name: String(e?.name ?? ""), kind: String(e?.kind ?? "") }))
      .filter((e: { name: string }) => e.name && e.name !== "." && e.name !== ".." && !e.name.includes("/"));
    entries.sort((a: { name: string }, b: { name: string }) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const path = dir === "" ? e.name : `${dir}/${e.name}`;
      // linked folders are not followed (kind "symlink": listed as a file): they can lead back up
      if (e.kind === "directory") {
        if (!e.name.startsWith(".") && !SKIP.has(e.name) && queue.length - i <= max) queue.push(path);
      } else if (!keepPath(os, path)) continue;
      else if (files.length < max) files.push(path);
      else return { files, truncated: true };
    }
  }
  return { files, truncated: false };
}

/** At most `max` of `files`, the ones nearest the top first when some must go (then sorted again). */
function nearest(files: string[], max: number): { files: string[]; truncated: boolean } {
  if (files.length <= max) return { files, truncated: false };
  const depth = (p: string) => { let n = 0; for (let i = p.indexOf("/"); i !== -1; i = p.indexOf("/", i + 1)) n++; return n; };
  const kept = files.map((p) => ({ p, d: depth(p) })).sort((a, b) => a.d - b.d || (a.p < b.p ? -1 : 1)).slice(0, max).map((x) => x.p).sort();
  return { files: kept, truncated: true };
}

/** The files of the session's folder, as FileList says. */
export async function listFiles(o: FilesTarget, max = MAX_FILES): Promise<FileList> {
  let rootReal: string, cwd: string;
  try { ({ rootReal, cwdReal: cwd } = await o.runner.locate({ cwd: o.cwd, tilde: false })); } catch { throw new Error("the project folder is gone"); }
  // the folder named under the project's path as given (the same as the real one unless that path has a symlink)
  const P = o.runner.path ?? POSIX_PATHS; // (an SSH remote project on Windows: Windows paths, Stage 3.9e2)
  const at = mapInto(P, rootReal, o.root);
  const listed = await gitFiles(o.runner, at(cwd));
  let source: FileList["source"] = "git", got: { files: string[]; truncated: boolean };
  if (listed) { const n = nearest(listed.files, max); got = { files: n.files, truncated: n.truncated || listed.truncated }; }
  else { source = "walk"; got = await walkFiles(o.runner.fs, at, cwd, Math.min(max, WALK_FILES), WALK_MS, projectKeyOs(o.runner.kind)); }
  const version = createHash("sha1").update(got.files.join("\0")).update(got.truncated ? "+" : "").digest("base64url").slice(0, 16);
  return { ...got, version, source };
}

/** The files of `list` whose path holds `q` (any case): the optional server-side prefilter of GET /files?q=. */
export function filterFiles(list: FileList, q: string): FileList {
  const needle = q.toLowerCase();
  return needle ? { ...list, files: list.files.filter((p) => p.toLowerCase().includes(needle)) } : list;
}

/** quickest: the fewest ms a make of this folder took (this entry's and the ones kept before it), once one is done. */
type Entry = { at: number; started: number; asked: boolean; freshFor: number; quickest?: number; list: Promise<FileList> };

/**
 * Lists by folder (key: project id + folder), made at most once at a time per folder and kept while fresh. `fresh`
 * (Stage 11.1s): a kept one only if a fresh ask started it FRESH_ASKED_MS ago at most — a list kept for seconds (10x
 * the folder's quickest make: up to a minute in a large repository; the composer's, made as the session opened) lacks a file made
 * since, which a bare name the agent just wrote needs. The list made is kept for the plain asks too.
 */
export class FileLists {
  private lists = new Map<string, Entry>();
  constructor(private now: () => number = Date.now, private make: (o: FilesTarget) => Promise<FileList> = listFiles) {}

  get(key: string, o: FilesTarget, fresh = false): Promise<FileList> {
    const kept = this.lists.get(key), now = this.now();
    if (kept && (fresh ? kept.asked && now - kept.started <= FRESH_ASKED_MS : now - kept.at < kept.freshFor)) return kept.list;
    const before = kept?.quickest;
    const entry: Entry = { at: now, started: now, asked: fresh, freshFor: Number.POSITIVE_INFINITY, quickest: before, list: this.make(o) };
    this.lists.delete(key);
    this.lists.set(key, entry);
    for (const k of this.lists.keys()) { if (this.lists.size <= KEEP) break; this.lists.delete(k); }
    // fresh from when it is done, for ten times the folder's quickest make (the first: FRESH_MIN_MS); a failure is not kept
    entry.list.then(() => {
      const took = this.now() - now;
      entry.quickest = before === undefined ? took : Math.min(before, took);
      entry.freshFor = Math.min(FRESH_MAX_MS, Math.max(FRESH_MIN_MS, before === undefined ? 0 : entry.quickest * 10));
      entry.at = this.now();
    }, () => { if (this.lists.get(key) === entry) this.lists.delete(key); });
    return entry.list;
  }
}
