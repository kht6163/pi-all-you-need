// Project context files (AGENTS.md / CLAUDE.md) for the system prompt's project_context section, like Pi's
// loadProjectContextFiles (pi-coding-agent resource-loader.ts) and pi-pocket's prompt.ts: one file per folder, from the
// session's cwd up to the project root (never above it; a session in its git worktree: up to the worktree's top, with
// the root's own file when the worktree top has none), root-most first. Read on the host, not through the file helpers:
// only regular files whose real path is inside the project (checked again on the opened fd, so a path swapped for a
// link between the check and the read is not followed), size-capped (only the capped prefix is read), secrets masked
// (maskAll, before the cut so a secret across the cut is still recognized). The section text is
// cached per (root, cwd) and keyed on every file's path, mtime and size, so it is the same string between turns
// (prompt caching) until a file changes, appears or goes.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { registerExtension } from "./features/extensions.ts";
import { sameOpened } from "./fs-ops.ts";
import { knownSecretCount, longestKnownSecret, maskAll, maskCutTail } from "./mask.ts";

/**
 * The switch of the project_context section (Stage 3.1a, src/features/extensions.ts; Settings > Extensions): on by
 * default, as before the switch. Off: agent.ts leaves the section out from the next request.
 */
export const CONTEXT_FILES_EXTENSION = "context-files";
registerExtension(CONTEXT_FILES_EXTENSION, { order: 10, default: true });

/** Per folder, the first that exists wins (Pi's order and case variants). */
export const CONTEXT_FILE_NAMES = ["AGENTS.override.md", "AGENTS.md", "AGENTS.MD", "CLAUDE.md", "CLAUDE.MD"] as const;
/** Bytes kept of one file; the rest is cut with a note. */
export const CONTEXT_FILE_MAX = 64 * 1024;
/** Bytes of all files together; files past it are left out with a note. */
export const CONTEXT_TOTAL_MAX = 256 * 1024;

/**
 * `cutAt`: the byte limit applied to this file (CONTEXT_FILE_MAX, or less when the total limit had less left), set
 * when `truncated`; `byTotal`: that limit came from the total.
 */
export type ContextFile = { path: string; text: string; truncated: boolean; cutAt?: number; byTotal?: boolean };
type Found = { path: string; real: string; mtimeMs: number; size: number };

const inside = (p: string, rootReal: string) => p === rootReal || p.startsWith(rootReal.endsWith(sep) ? rootReal : rootReal + sep);

/**
 * The folders from `cwd` up to `root`, root first. A cwd outside the root (or no root) gives the root alone: the walk
 * never goes above the project.
 */
function folders(cwd: string, root: string): string[] {
  const r = resolve(root);
  let d = resolve(cwd);
  if (!inside(d, r)) return [r];
  const out: string[] = [];
  for (;;) {
    out.unshift(d);
    if (d === r) break;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return out;
}

/** The folder's context file (stat only): the first name that exists as a regular file whose real path is inside the project. */
function fileOf(dir: string, rootReal: string): Found | undefined {
  for (const name of CONTEXT_FILE_NAMES) {
    const path = join(dir, name);
    try {
      const st = statSync(path);
      if (!st.isFile()) continue;
      const real = realpathSync(path); // a link may point anywhere: only a file inside the project is read
      if (!inside(real, rootReal)) continue;
      return { path, real, mtimeMs: st.mtimeMs, size: st.size };
    } catch { /* missing or unreadable: the next name */ }
  }
  return undefined;
}

/**
 * The context file of each folder from `cwd` up to `root`. With `top` (a session's worktree folder inside the root,
 * Stage 2.3b) the walk stops at `top` instead, and the root's own file stands in for the worktree top's when the
 * worktree has none (a gitignored root AGENTS.md is never in a worktree; a tracked one is, and is not read twice).
 * The folders between (.piayn, .piayn/worktrees) are skipped.
 */
function find(cwd: string, root: string, top?: string): Found[] {
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { return []; }
  const r = resolve(root), w = top !== undefined ? resolve(top) : undefined;
  const worktree = w !== undefined && w !== r && inside(w, r) && inside(resolve(cwd), w) ? w : undefined;
  const out: Found[] = [];
  const seen = new Set<string>();
  const add = (f: Found | undefined) => { if (f && !seen.has(f.real)) { seen.add(f.real); out.push(f); } };
  const dirs = folders(cwd, worktree ?? root);
  if (worktree !== undefined && !fileOf(worktree, rootReal)) add(fileOf(r, rootReal));
  for (const dir of dirs) add(fileOf(dir, rootReal));
  return out;
}

/** Bytes read past a cut so a secret (known value or pattern) across it is still masked whole before the cut. */
const MASK_MARGIN = 512;

/**
 * Reads at most `max` bytes (plus a masking margin) of the file at `real` (BOM stripped, secrets masked), cut on a
 * character boundary. Opened without following a final link and without blocking (a FIFO swapped in), then checked on
 * the fd: a regular file that is still the one at `real`, inside the project (src/fs-ops.ts sameOpened: dev / ino, Stage
 * 10.5c, D514 — before, the fd's /proc path, which macOS has not: no context file was read there); otherwise undefined. Only the
 * bytes needed are read, whatever the file's size.
 */
export function readCapped(real: string, rootReal: string, max: number): { text: string; truncated: boolean; used: number } | undefined {
  const fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return undefined;
    if (!sameOpened(fd, real, rootReal)) return undefined; // swapped since find()'s check
    const want = Math.min(st.size, readBytesFor(max));
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) { const n = readSync(fd, buf, got, want - got, got); if (n <= 0) break; got += n; }
    return cappedText(buf.subarray(0, got), st.size, max);
  } finally { closeSync(fd); }
}
/** The bytes readCapped reads of a file for a limit of `max` (the limit plus the masking margin). */
export const readBytesFor = (max: number): number => max + Math.max(MASK_MARGIN, longestKnownSecret() * 4) + 4;
/**
 * The masked text of a file's first bytes (`all`: at most readBytesFor(max) of them; `size`: the whole file's), cut at
 * `max` bytes: readCapped's own step, also for the bytes an SSH host's helper read (Stage 3.9e2, src/ssh/remote-files.ts).
 */
export function cappedText(all: Uint8Array, size: number, max: number): { text: string; truncated: boolean; used: number } {
  const bytes = Buffer.from(all.buffer, all.byteOffset, all.byteLength);
  if (bytes.length <= max && size <= max) {
    const text = maskAll(bytes.toString("utf8").replace(/^\uFEFF/, ""));
    return { text, truncated: false, used: bytes.length };
  }
  // mask the margin-extended text first (a secret across the cut is whole there), then cut the masked text at
  // `max` bytes; a tail that may start a token or a known secret cut off past the margin is masked too
  const masked = Buffer.from(maskAll(bytes.toString("utf8").replace(/^\uFEFF/, "")));
  let cut = Math.min(max, masked.length);
  while (cut > 0 && cut < masked.length && (masked[cut]! & 0xc0) === 0x80) cut--; // not inside a UTF-8 sequence
  return { text: maskCutTail(masked.subarray(0, cut).toString("utf8")), truncated: true, used: max }; // a cut file uses its whole limit
}

/**
 * The context files from `cwd` up to `root` (with `top`: up to the worktree's top, the root's file standing in for a
 * missing one there; find), root-most first, each capped and masked; capped in total too.
 */
export function loadContextFiles(cwd: string, root: string, top?: string): { files: ContextFile[]; omitted: string[] } {
  const files: ContextFile[] = [];
  const omitted: string[] = [];
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { return { files, omitted }; }
  let total = 0;
  for (const f of find(cwd, root, top)) {
    const left = CONTEXT_TOTAL_MAX - total;
    if (left <= 0) { omitted.push(f.path); continue; }
    try {
      const max = Math.min(CONTEXT_FILE_MAX, left);
      const r = readCapped(f.real, rootReal, max);
      if (!r) continue;
      total += r.used;
      files.push(r.truncated ? { path: f.path, text: r.text, truncated: true, cutAt: max, byTotal: max < CONTEXT_FILE_MAX } : { path: f.path, text: r.text, truncated: false });
    } catch { /* vanished, unreadable or a link since the stat */ }
  }
  return { files, omitted };
}

const kb = (n: number) => `${Math.floor(n / 1024)} KB`;
/** The note after a cut file: the limit actually applied and which one it was. */
const cutNote = (f: ContextFile) => `\n[... cut at ${kb(f.cutAt ?? CONTEXT_FILE_MAX)} (${f.byTotal ? `the context files' total limit, ${kb(CONTEXT_TOTAL_MAX)}` : "the per-file limit"}); read the file for the rest]`;

const FRAME = "Project instructions from the project's context files (AGENTS.md / CLAUDE.md), the project root's first and a deeper folder's after it (the deeper one wins where they disagree). Follow them for work in this project unless the user says otherwise.";

/** The section text for these files, or undefined when there is none. */
export function formatContextFiles(r: { files: ContextFile[]; omitted: string[] }): string | undefined {
  if (!r.files.length && !r.omitted.length) return undefined;
  const parts = [FRAME];
  for (const f of r.files) {
    parts.push(`<file path="${f.path}">\n${f.text.trim()}${f.truncated ? cutNote(f) : ""}\n</file>`);
  }
  for (const p of r.omitted) parts.push(`[${p} left out: the context files' total limit (${CONTEXT_TOTAL_MAX / 1024} KB) was reached; read it if needed]`);
  return parts.join("\n\n");
}

/**
 * The project_context section, cached per (root, cwd, top) and recomputed only when a file's path, mtime or size (or the
 * set of known secret values) changed.
 */
export function createContextFiles() {
  const cache = new Map<string, { sig: string; text: string | undefined }>();
  return (cwd: string, root: string, top?: string): string | undefined => {
    const key = `${root}\0${cwd}\0${top ?? ""}`;
    // a newly known secret value masks the same files differently
    const sig = JSON.stringify([knownSecretCount(), find(cwd, root, top).map((f) => [f.path, f.real, f.mtimeMs, f.size])]);
    const hit = cache.get(key);
    if (hit && hit.sig === sig) return hit.text;
    const text = formatContextFiles(loadContextFiles(cwd, root, top));
    if (cache.size > 200) cache.delete(cache.keys().next().value!); // a bound: the oldest key goes
    cache.set(key, { sig, text });
    return text;
  };
}
