// A session's git branch for the header (Stage 2.5b; adapted from pi-pocket (MIT) src/server/branches.ts gitDirOf /
// headOf): what the session's folder has checked out, read from the repository's HEAD file through the project's
// file helper, without running git. The folder is the session's (its worktree when it has one, Stage 2.3b, else
// the project root), and only its own `.git` counts: a folder inside a repository is not one (the same rule as
// changes.ts, whose git never looks above the folder), so the header and the Changes view agree. `.git` is a folder,
// or a file `gitdir: <path>` (a worktree; the path may be relative to the folder); its HEAD is `ref: refs/heads/<name>`
// (a branch, also one with no commits yet) or a commit id (detached: its first 7 characters). Anything else, or a file
// that cannot be read (no access, gone), is no branch. Never throws: views ask on every update.
// Heads are kept briefly per folder and read at most once at a time; a file is sized (fileInfo) before it is read, so a
// big `.git` or HEAD never crosses the helper pipe. Text is RAW: the routes mask it (branchField).
import { join, resolve } from "node:path";
import { maskAll } from "./mask.ts";

/** What a folder has checked out: a branch (one with no commits yet included), or a commit with no branch. */
export type Head = { branch: string } | { detached: string };
type FsCall = { call(m: string, a: unknown[]): Promise<any> };
/** fs: the project's helper pool; root: the project's path; cwd: the session's folder (its worktree), if not the root. */
export type HeadTarget = { fs: FsCall; root: string; cwd?: string };

/** How long a head read is reused: the SSE hub asks on every view change (every 80 ms while a run streams). */
export const HEAD_FRESH_MS = 2_000;
/**
 * (Stage 7.8d, D409) How long a head read is reused by this server: HEAD_FRESH_MS, or PIAYN_HEAD_FRESH_MS (a whole number
 * of ms) for a stub server only (tests; `stub`: PIAYN_STUB=1) — a real server never reads the variable.
 */
export function headFreshMs(stub: boolean, env: Record<string, string | undefined> = process.env): number {
  const v = Number(stub ? env.PIAYN_HEAD_FRESH_MS : undefined);
  return Number.isInteger(v) && v > 0 ? v : HEAD_FRESH_MS;
}
/** How long a view waits for a head (/state, the SSE hub's first state): a cold or busy helper pool must not hold up
 * opening a session; a head that comes later reaches the browser with the next SSE state. */
export const HEAD_WAIT_MS = 500;
/** How many folders' heads are kept. */
const KEEP = 64;
/** The longest HEAD or .git file read (both are one short line). */
const HEAD_MAX = 4096;

/** A HEAD file's text: a branch, a detached commit (7 characters), or undefined (another ref, garbage). */
export function parseHead(text: string): Head | undefined {
  const head = text.trim();
  const ref = /^ref: refs\/heads\/(\S.*)$/.exec(head);
  if (ref) return { branch: ref[1]! };
  return /^[0-9a-f]{40}$|^[0-9a-f]{64}$/.test(head) ? { detached: head.slice(0, 7) } : undefined;
}
/** A `.git` file's pointer (`gitdir: <path>`), or undefined. */
export function parseGitDir(text: string): string | undefined {
  const m = /^gitdir: (.+)$/m.exec(text);
  const p = m?.[1]!.trim();
  return p ? p : undefined;
}

/** A small regular file's text (a link is followed), else undefined: sized first, so a big file is never read whole. */
async function readSmall(fs: FsCall, path: string): Promise<string | undefined> {
  try {
    let info = await fs.call("fileInfo", [path]);
    if (info?.ok && info.value?.kind === "symlink") {
      const real = await fs.call("canonicalPath", [path]);
      if (!real?.ok || typeof real.value !== "string") return undefined;
      path = real.value;
      info = await fs.call("fileInfo", [path]);
    }
    if (!info?.ok || info.value?.kind !== "file" || !(Number(info.value.size) <= HEAD_MAX)) return undefined;
    const r = await fs.call("readTextFile", [path]);
    return r?.ok && typeof r.value === "string" && r.value.length <= HEAD_MAX ? r.value : undefined;
  } catch { return undefined; }
}

/** What the session's folder has checked out (see the top of this file). */
export async function headOf(o: HeadTarget): Promise<Head | undefined> {
  const folder = o.cwd ?? o.root, dotGit = join(folder, ".git");
  // a .git folder (or a link to one): its HEAD; else a .git file (a worktree): the HEAD where it points
  const direct = await readSmall(o.fs, join(dotGit, "HEAD"));
  if (direct !== undefined) return parseHead(direct);
  const pointer = await readSmall(o.fs, dotGit);
  const gitDir = pointer === undefined ? undefined : parseGitDir(pointer);
  if (gitDir === undefined) return undefined;
  const head = await readSmall(o.fs, join(resolve(folder, gitDir), "HEAD"));
  return head === undefined ? undefined : parseHead(head);
}

/** Same head? (undefined = none) */
export const sameHead = (a: Head | undefined, b: Head | undefined) =>
  a === b || (!!a && !!b && (a as any).branch === (b as any).branch && (a as any).detached === (b as any).detached);

/**
 * A head for the browser (/state, the SSE state): `branch` (masked like any repository text) and `detached` for a commit.
 * known = false (the read did not finish within HEAD_WAIT_MS): `branchPending: true`, so the header keeps a worktree
 * session's own branch until the head arrives instead of hiding it; with no marker a missing `branch` means none.
 */
export const branchField = (h: Head | undefined, known = true): { branch?: string; detached?: true; branchPending?: true } =>
  !known ? { branchPending: true } : !h ? {} : "branch" in h ? { branch: maskAll(h.branch) } : { branch: maskAll(h.detached), detached: true };

/** A head read given at most `ms`: the head (known), or known = false when it is still under way. */
export async function headWithin(p: Promise<Head | undefined>, ms = HEAD_WAIT_MS): Promise<{ head?: Head; known: boolean }> {
  const late = Symbol();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const r = await Promise.race([p, new Promise<typeof late>((ok) => { timer = setTimeout(() => ok(late), ms); })]);
  clearTimeout(timer);
  return r === late ? { known: false } : { head: r as Head | undefined, known: true };
}

type Entry = { at: number; done: boolean; head: Promise<Head | undefined> };
/**
 * Heads per folder key, fresh for `freshMs` (HEAD_FRESH_MS) from when the read finished; a read under way is shared however long it
 * takes (a slow helper pool must not collect a new read on every ask, nor let an older read land after a newer one).
 */
export class HeadCache {
  private heads = new Map<string, Entry>();
  constructor(private now: () => number = Date.now, private read: (o: HeadTarget) => Promise<Head | undefined> = headOf, private freshMs = HEAD_FRESH_MS) {}

  get(key: string, o: HeadTarget): Promise<Head | undefined> {
    const kept = this.heads.get(key), now = this.now();
    if (kept && (!kept.done || now - kept.at < this.freshMs)) return kept.head;
    const entry: Entry = { at: now, done: false, head: this.read(o).catch(() => undefined) };
    this.heads.delete(key);
    this.heads.set(key, entry);
    for (const k of this.heads.keys()) { if (this.heads.size <= KEEP) break; this.heads.delete(k); }
    // fresh from when the read is done (a slow helper start does not use up the time)
    void entry.head.then(() => { entry.done = true; entry.at = this.now(); });
    return entry.head;
  }

  /** Drops the heads of every key starting with `prefix` (Stage 3.1e: a branch switch), so the next get reads again. */
  forget(prefix: string): void {
    for (const k of [...this.heads.keys()]) if (k.startsWith(prefix)) this.heads.delete(k);
  }
}
