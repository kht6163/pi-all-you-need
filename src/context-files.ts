// Project context files (AGENTS.md / CLAUDE.md) for the system prompt's project_context section, like Pi's
// loadProjectContextFiles (pi-coding-agent resource-loader.ts) and pi-pocket's prompt.ts: one file per folder, from the
// session's cwd up to the project root (never above it), root-most first. Read on the host, not through the sandbox:
// only regular files whose real path is inside the project (checked again on the opened fd, so a path swapped for a
// link between the check and the read is not followed), size-capped (only the capped prefix is read), secrets masked
// (maskAll, before the cut so a secret across the cut is still recognized). The section text is
// cached per (root, cwd) and keyed on every file's path, mtime and size, so it is the same string between turns
// (prompt caching) until a file changes, appears or goes.
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { knownSecretCount, longestKnownSecret, maskAll, maskCutTail } from "./mask.ts";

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

/** The context file of each folder (stat only): a regular file whose real path is inside the project. */
function find(cwd: string, root: string): Found[] {
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { return []; }
  const out: Found[] = [];
  const seen = new Set<string>();
  for (const dir of folders(cwd, root)) {
    for (const name of CONTEXT_FILE_NAMES) {
      const path = join(dir, name);
      try {
        const st = statSync(path);
        if (!st.isFile()) continue;
        const real = realpathSync(path); // a link may point anywhere: only a file inside the project is read
        if (!inside(real, rootReal)) continue;
        if (!seen.has(real)) { seen.add(real); out.push({ path, real, mtimeMs: st.mtimeMs, size: st.size }); }
        break;
      } catch { /* missing or unreadable: the next name */ }
    }
  }
  return out;
}

/** Bytes read past a cut so a secret (known value or pattern) across it is still masked whole before the cut. */
const MASK_MARGIN = 512;

/**
 * Reads at most `max` bytes (plus a masking margin) of the file at `real` (BOM stripped, secrets masked), cut on a
 * character boundary. Opened without following a final link and without blocking (a FIFO swapped in), then checked on
 * the fd: a regular file whose real path (/proc/self/fd) is still inside the project; otherwise undefined. Only the
 * bytes needed are read, whatever the file's size.
 */
export function readCapped(real: string, rootReal: string, max: number): { text: string; truncated: boolean; used: number } | undefined {
  const fd = openSync(real, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) return undefined;
    if (!inside(realpathSync(`/proc/self/fd/${fd}`), rootReal)) return undefined; // swapped since find()'s check
    const want = Math.min(st.size, max + Math.max(MASK_MARGIN, longestKnownSecret() * 4) + 4);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) { const n = readSync(fd, buf, got, want - got, got); if (n <= 0) break; got += n; }
    const all = buf.subarray(0, got);
    if (all.length <= max && st.size <= max) {
      const text = maskAll(all.toString("utf8").replace(/^\uFEFF/, ""));
      return { text, truncated: false, used: all.length };
    }
    // mask the margin-extended text first (a secret across the cut is whole there), then cut the masked text at
    // `max` bytes; a tail that may start a token or a known secret cut off past the margin is masked too
    const masked = Buffer.from(maskAll(all.toString("utf8").replace(/^\uFEFF/, "")));
    let cut = Math.min(max, masked.length);
    while (cut > 0 && cut < masked.length && (masked[cut]! & 0xc0) === 0x80) cut--; // not inside a UTF-8 sequence
    return { text: maskCutTail(masked.subarray(0, cut).toString("utf8")), truncated: true, used: max }; // a cut file uses its whole limit
  } finally { closeSync(fd); }
}

/** The context files from `cwd` up to `root`, root-most first, each capped and masked; capped in total too. */
export function loadContextFiles(cwd: string, root: string): { files: ContextFile[]; omitted: string[] } {
  const files: ContextFile[] = [];
  const omitted: string[] = [];
  let rootReal: string;
  try { rootReal = realpathSync(root); } catch { return { files, omitted }; }
  let total = 0;
  for (const f of find(cwd, root)) {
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
 * The project_context section, cached per (root, cwd) and recomputed only when a file's path, mtime or size (or the
 * set of known secret values) changed.
 */
export function createContextFiles() {
  const cache = new Map<string, { sig: string; text: string | undefined }>();
  return (cwd: string, root: string): string | undefined => {
    const key = `${root}\0${cwd}`;
    // a newly known secret value masks the same files differently
    const sig = JSON.stringify([knownSecretCount(), find(cwd, root).map((f) => [f.path, f.real, f.mtimeMs, f.size])]);
    const hit = cache.get(key);
    if (hit && hit.sig === sig) return hit.text;
    const text = formatContextFiles(loadContextFiles(cwd, root));
    if (cache.size > 200) cache.delete(cache.keys().next().value!); // a bound: the oldest key goes
    cache.set(key, { sig, text });
    return text;
  };
}
