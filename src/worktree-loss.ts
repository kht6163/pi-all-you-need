// What deleting a session's worktree would lose (Stage 6.0k, D333; after pi-pocket (MIT) 0.30.0 6e1ba440 and a602728b:
// src/server/session-cleanup.ts hasIgnoredEnv, src/server/secrets.ts isEnvFile). The worktree goes with
// `git worktree remove --force --force` (src/worktrees.ts removeWorktree): its uncommitted changes go, and so do the
// files git ignores, env files among them (.env, prod.env: keys that are in no commit). pi-pocket keeps such a worktree
// and refuses; piayn warns instead (the user's decision, 2026-11-27): the delete confirmations say what goes, and
// Delete still deletes. Every look runs through the project's backend (git on this computer; an SSH remote
// project's on its host): the server reads none of the worktree's files itself. A look that cannot finish (git fails,
// too slow, too much to list) answers null for that part: the confirmation says it could not check (fail closed).
import type { ProjectBackend } from "./backend.ts";
import { maskClip } from "./mask.ts";
import { git } from "./project-runner.ts";

/** Each git look ends after this long; its part is then not known. */
export const LOSS_TIMEOUT_MS = 8_000;
/** Bytes read of each look's output: a longer change list counts what it read (at least that many). */
export const LOSS_MAX_BYTES = 1024 * 1024;
/** Env files listed at most: past it (a folder of thousands) the env part is not known. */
export const ENV_LIST_MAX = 1000;
/** Env file paths an answer names (the count has them all). */
export const ENV_PATHS_SHOWN = 3;
/** Characters of each path an answer names. */
const PATH_CHARS = 120;
/**
 * The names an env file may have (isEnvFile has the last word), anywhere, also inside ignored folders (git lists their
 * files one by one: no --directory), not in node_modules (a package's own files: an install puts them back, and they
 * are most of a checkout's files). Magic pathspecs: the look sets GIT_LITERAL_PATHSPECS=0 (git()'s own is 1).
 */
export const ENV_PATHSPECS = [":(glob,icase)**/.env", ":(glob,icase)**/.env.*", ":(glob,icase)**/*.env", ":(exclude,glob)**/node_modules/**"];

/**
 * Whether a file name is an env file (pi-pocket's rule): .env, .env.<anything> but the templates (.env.example,
 * .sample, .template, .dist, .defaults), and <name>.env; case does not matter.
 */
export function isEnvFile(name: string): boolean {
  const lower = name.toLowerCase();
  if (lower === ".env") return true;
  if (lower.startsWith(".env.")) return !/^\.env\.(example|sample|template|dist|defaults)$/.test(lower);
  return lower.length > 4 && lower.endsWith(".env");
}

/**
 * What a worktree's removal loses. `gone`: its folder is not there (nothing to lose). `changes`: the files
 * `git status` lists (tracked files changed, new files git does not ignore), `more` when the list was cut (at least
 * that many); null: not known. `env`: the env files git ignores, their count and the first ENV_PATHS_SHOWN paths
 * (relative to the worktree, display-masked); null: not known.
 */
export type WorktreeLoss = {
  gone?: true;
  changes: { count: number; more?: true } | null;
  env: { count: number; paths: string[] } | null;
};

/**
 * The entries of `git status --porcelain=v1 -z`: "XY path", and after a rename's or a copy's its old path as one more
 * field. What follows the last NUL ("" when whole, a piece of a field when the output was cut) does not count.
 */
export function statusEntries(out: string): number {
  const fields = out.split("\0");
  fields.pop();
  let n = 0;
  for (let i = 0; i < fields.length; i++) {
    const f = fields[i]!;
    if (f.length < 4) continue;
    n++;
    if (f[0] === "R" || f[0] === "C") i++; // its old path
  }
  return n;
}

/**
 * What removing the worktree at `path` (a session's own, inside its project) would lose, looked at through `b`, the
 * project's backend: two git commands at once in the worktree, each at most `timeoutMs`. `from` (Stage 11.9v, D604: the
 * cleanup sheet's worktrees outside the project's folder, where the backend runs nothing): run in that folder (the
 * project's root) with `git -C <path>`.
 */
export async function worktreeLoss(b: Pick<ProjectBackend, "run" | "kind" | "pathKind"> & Partial<Pick<ProjectBackend, "fs">>, path: string, o: { timeoutMs?: number; copied?: readonly { path: string; size: number; mtimeMs: number }[]; source?: string; from?: string } = {}): Promise<WorktreeLoss> {
  const timeoutMs = o.timeoutMs ?? LOSS_TIMEOUT_MS;
  let kind;
  try { kind = await b.pathKind(path, { follow: true }); } catch { return { changes: null, env: null }; }
  if (kind === "missing") return { gone: true, changes: { count: 0 }, env: { count: 0, paths: [] } };
  if (kind !== "dir") return { changes: null, env: null };
  const opts = { timeoutMs, maxBytes: LOSS_MAX_BYTES };
  const [st, ls] = await Promise.all([
    git(b, o.from ?? path, [...(o.from ? ["-C", path] : []), "status", "--porcelain=v1", "-z", "--untracked-files=all"], opts).catch(() => undefined),
    git(b, o.from ?? path, [...(o.from ? ["-C", path] : []), "ls-files", "-z", "--others", "--ignored", "--exclude-standard", "--", ...ENV_PATHSPECS], { ...opts, env: { GIT_LITERAL_PATHSPECS: "0" } }).catch(() => undefined),
  ]);
  let changes: WorktreeLoss["changes"] = null;
  if (st && st.code === 0 && !st.timedOut) {
    const count = statusEntries(st.stdout);
    changes = st.truncated ? { count, more: true } : { count };
  }
  let env: WorktreeLoss["env"] = null;
  if (ls && ls.code === 0 && !ls.timedOut && !ls.truncated) {
    const listed = ls.stdout.split("\0").filter(Boolean);
    if (listed.length <= ENV_LIST_MAX) {
      let found = listed.filter((p) => isEnvFile(p.slice(p.lastIndexOf("/") + 1)));
      // (Stage 10.3b, D486) a copy the make put there (meta.worktree.copied) whose size and time are as it left them is
      // the root's file still: not lost (the backend's look; one it cannot make counts the file). (Stage 10.3s, SR3 O9)
      // only while the source's file is there as it was too: one removed or changed there since leaves the copy the
      // only one (the copy kept the source's time: within a millisecond, the float a utimes takes)
      const copies = new Map((o.copied ?? []).map((x) => [x.path, x]));
      if (copies.size && b.fs && o.source) {
        const as = (r: any, was: { size: number; mtimeMs: number }) => r?.ok === true && r.value?.kind === "file" && r.value.size === was.size && Math.abs(Number(r.value.mtimeMs) - was.mtimeMs) < 1;
        const same = await Promise.all(found.map(async (p) => {
          const was = copies.get(p);
          if (!was) return false;
          const [here, there]: any[] = await Promise.all([b.fs!.call("fileInfo", [`${path}/${p}`]).catch(() => undefined), b.fs!.call("fileInfo", [`${o.source}/${p}`]).catch(() => undefined)]);
          return here?.ok === true && here.value?.kind === "file" && here.value.size === was.size && here.value.mtimeMs === was.mtimeMs && as(there, was);
        }));
        found = found.filter((_, i) => !same[i]);
      }
      env = { count: found.length, paths: found.slice(0, ENV_PATHS_SHOWN).map((p) => maskClip(p, PATH_CHARS)) };
    }
  }
  return { changes, env };
}

/** A size look ends after this long (Stage 6.0l): its size is then not known. */
export const SIZE_TIMEOUT_MS = 5_000;
/**
 * The disk space the folder `path` takes, in bytes (Stage 6.0l, D334: what the archived sessions' cleanup frees): `du
 * -sk .` in that folder through the backend (this computer; an SSH project's host), at most `timeoutMs`; links
 * not followed. null when not known: no du (a Windows host), a failure, too slow. `from` (Stage 11.9v): `du -sk <path>`
 * in that folder instead (a folder outside the project's).
 */
export async function folderBytes(b: Pick<ProjectBackend, "run" | "path">, path: string, o: { timeoutMs?: number; from?: string } = {}): Promise<number | null> {
  if (b.path?.flavor === "win32") return null;
  const r = await b.run(["du", "-sk", o.from ? path : "."], { cwd: o.from ?? path, timeoutMs: o.timeoutMs ?? SIZE_TIMEOUT_MS, maxBytes: 4096 }).catch(() => undefined);
  const m = r && r.code === 0 && !r.timedOut ? /^(\d+)\s/.exec(r.stdout) : null;
  return m ? Number(m[1]) * 1024 : null;
}

/**
 * Several worktrees' looks (a project delete, the archived sessions' cleanup): at most `parallel` at once, none started
 * after `budgetMs` (those answer undefined: not known), each one's failure undefined too. In the order of `jobs`.
 */
export async function lossesWithin<T = WorktreeLoss>(jobs: readonly (() => Promise<T>)[], o: { budgetMs: number; parallel: number }): Promise<(T | undefined)[]> {
  const out: (T | undefined)[] = jobs.map(() => undefined);
  const until = Date.now() + o.budgetMs;
  let next = 0;
  const worker = async () => {
    for (let i = next++; i < jobs.length && Date.now() < until; i = next++) out[i] = await jobs[i]!().catch(() => undefined);
  };
  await Promise.all(Array.from({ length: Math.max(1, Math.min(o.parallel, jobs.length)) }, worker));
  return out;
}

/** Losses added up (a project delete, the archived sessions' cleanup): what is not known counts in `unknown`. */
export type LossTotals = { worktrees: number; changes: number; changesMore?: true; env: number; unknown: number };
export function addLosses(list: readonly (WorktreeLoss | undefined)[]): LossTotals {
  const t: LossTotals = { worktrees: 0, changes: 0, env: 0, unknown: 0 };
  for (const l of list) {
    t.worktrees++;
    if (!l || !l.changes || !l.env) t.unknown++;
    if (l?.changes) { t.changes += l.changes.count; if (l.changes.more) t.changesMore = true; }
    if (l?.env) t.env += l.env.count;
  }
  return t;
}
