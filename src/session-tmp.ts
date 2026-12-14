// A session's temporary files (Stage 12.1v, D624; user decision 2026-12-14): <project root>/.piayn/tmp/<session id>/,
// made on first use (700 by its mode: piayn sets no umask, D571), in the project so a path the conversation names opens
// (src/view.ts confines to the root — .piayn/ included) and gone with the session (src/features/deleted.ts: when its
// finishing runs, with its uploads; a start removes the folders of sessions neither live nor in the trash). Every
// command a session runs gets TMPDIR, TMP and TEMP = that folder (the bash tool, a script's bash, a background task, a
// "!" command); write and edit under the system's temporary folders are refused (src/agent.ts guard session_tmp);
// the prompt names it (section session_tmp). The cleanup sheet's "Temporary files" (src/features/cleanup.ts
// /api/cleanup/tmp) lists and removes them. Local projects only: an SSH project's commands, files and prompt stay as
// they were (the host's own folders and helper — not in this first version).
import { mkdirSync } from "node:fs";
import { lstat, readdir, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { NUM_ID } from "./ids.ts";
import { errLine } from "./mask.ts";

/** The folder under a project root that holds every session's temporary folder. */
export const TMP_REL = ".piayn/tmp";
/** A session's temporary folder in project `root`. */
export const sessionTmpDir = (root: string, id: string | number): string => join(root, ".piayn", "tmp", String(id));

/**
 * The longest folder that is given as TMPDIR. A program that makes a UNIX socket under it needs room for its own names:
 * Chromium's ProcessSingleton (<TMPDIR>/.org.chromium.Chromium.XXXXXX/SingletonSocket: 46 more) is the longest seen;
 * sun_path holds 107 characters on Linux, 103 on macOS. Past it the session runs without TMPDIR (a log line), its
 * folder still named in the prompt and the write refusal. (tmux uses TMUX_TMPDIR, not TMPDIR.)
 */
export const TMP_PATH_MAX = process.platform === "darwin" ? 57 : 61;

/** The environment that points a command's temporary files at `dir` (none when the path is too long for sockets). */
export function tmpEnv(dir: string, max = TMP_PATH_MAX): Record<string, string> {
  return dir.length > max ? {} : { TMPDIR: dir, TMP: dir, TEMP: dir };
}

const told = new Set<string>();
const excluded = new Set<string>();
/**
 * The session's folder made (700; its parents too when missing — `.piayn/tmp` 700 as well), and once per project root
 * `exclude` (worktrees.ts excludePiaynData: /.piayn/ in .git/info/exclude). Never throws: a folder that cannot be made
 * is logged; the command runs (its TMPDIR then fails as a missing folder would).
 */
export function ensureSessionTmp(root: string, id: string, o: { log?: (l: string) => void; exclude?: () => Promise<void> } = {}): string {
  const dir = sessionTmpDir(root, id);
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }); } catch (e: any) { o.log?.(`session ${id}: its temporary folder was not made: ${e?.code ?? errLine(e)}`); }
  if (o.exclude && !excluded.has(root)) {
    excluded.add(root);
    o.exclude().catch((e: any) => { excluded.delete(root); o.log?.(`session ${id}: /.piayn/ not put in .git/info/exclude: ${errLine(e)}`); });
  }
  return dir;
}

/**
 * The environment a session's command gets: tmpEnv of its folder (made now). Too long a path: none, logged once per
 * session.
 */
export function sessionTmpEnv(root: string, id: string, o: { log?: (l: string) => void; exclude?: () => Promise<void>; max?: number } = {}): Record<string, string> {
  const dir = ensureSessionTmp(root, id, o);
  const env = tmpEnv(dir, o.max);
  if (!env.TMPDIR && !told.has(`${root}\0${id}`)) {
    told.add(`${root}\0${id}`);
    o.log?.(`session ${id}: no TMPDIR (its temporary folder's path is ${dir.length} characters, over ${o.max ?? TMP_PATH_MAX}: sockets under it would not fit)`);
  }
  return env;
}

/** The session folder as the bash tool reads it from its env (src/confined-env.ts piaynTmp). */
export type SessionTmp = { dir: string; env: () => Record<string, string> };

/** The system's temporary folders: /tmp, /var/tmp, macOS's /private ones and per-user /var/folders, the server's os.tmpdir(). */
export function systemTmpRoots(): string[] {
  const out = ["/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"];
  try { const t = resolve(tmpdir()); if (t !== "/" && !out.includes(t)) out.push(t); } catch {}
  return out;
}
const under = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`);

/**
 * The session_tmp guard (src/agent.ts, order 37): a write or edit call whose path is under a system temporary folder
 * (systemTmpRoots) and inside none of the projects (`projects`: their roots — a project may live under /tmp, a test's
 * under its TMPDIR) nor the commands' HOME (`home`, default the server's: a test server's is under its TMPDIR) is refused
 * with the session's folder (`dir`; undefined: its project is not known). A relative path is the session folder's
 * (never refused); "~" is that HOME. read is never refused.
 */
export function tmpWriteRefusal(name: string, args: any, o: { dir?: string; projects: readonly string[]; roots?: readonly string[]; home?: string }): string | undefined {
  if (name !== "write" && name !== "edit") return undefined;
  const raw = typeof args?.path === "string" ? args.path : typeof args?.file_path === "string" ? args.file_path : "";
  const t = raw.trim();
  const home = resolve(o.home ?? homedir()), roots = o.roots ?? systemTmpRoots();
  const abs = /^~(?=$|\/)/.test(t) ? resolve(t.replace(/^~/, home)) : isAbsolute(t) ? resolve(t) : "";
  if (!abs) return undefined;
  if (!roots.some((r) => under(abs, r))) return undefined;
  if (o.projects.some((r) => r && under(abs, resolve(r)))) return undefined;
  if (home !== "/" && !roots.includes(home) && under(abs, home)) return undefined;
  const dir = o.dir ?? `${TMP_REL}/<session id> in the project`;
  return o.dir && !tmpEnv(o.dir).TMPDIR ? `Write temporary files under ${dir}, not /tmp.` : `Write temporary files under $TMPDIR (${dir}), not /tmp.`;
}

/**
 * The prompt's line (section session_tmp) for the session folder `dir`: no path in it (D158: every session of a project
 * gets the same system prompt — the provider's cache is shared); its commands' $TMPDIR is the path, and the write
 * refusal names it. A folder too long for TMPDIR: where it is.
 */
export const tmpPromptLine = (dir: string) => (tmpEnv(dir).TMPDIR ? "Temporary files: $TMPDIR (.piayn/tmp/<session id>), never /tmp." : "Temporary files: .piayn/tmp/<session id> in the project (no $TMPDIR), never /tmp.");

/** What a folder holds, looked at within limits: its size (bytes of its files), files counted, newest change; `more`: a limit cut the look (the numbers are at least these). */
export type TmpLook = { bytes: number; files: number; modifiedAt: number; more: boolean };
export const TMP_LOOK_FILES = 20_000;
export const TMP_LOOK_MS = 3_000;
/** A walk of `dir` (links not followed), at most `maxFiles` entries and `budgetMs`. */
export async function lookTmp(dir: string, o: { maxFiles?: number; budgetMs?: number } = {}): Promise<TmpLook> {
  const maxFiles = o.maxFiles ?? TMP_LOOK_FILES, until = Date.now() + (o.budgetMs ?? TMP_LOOK_MS);
  const out: TmpLook = { bytes: 0, files: 0, modifiedAt: 0, more: false };
  try { out.modifiedAt = (await lstat(dir)).mtimeMs; } catch { return out; }
  const stack = [dir];
  let seen = 0;
  while (stack.length) {
    if (seen >= maxFiles || Date.now() > until) { out.more = true; break; }
    const d = stack.pop()!;
    let names: string[];
    try { names = await readdir(d); } catch { continue; }
    for (const n of names) {
      if (seen >= maxFiles) { out.more = true; break; }
      seen++;
      const p = join(d, n);
      const s = await lstat(p).catch(() => undefined);
      if (!s) continue;
      if (s.mtimeMs > out.modifiedAt) out.modifiedAt = s.mtimeMs;
      if (s.isDirectory()) stack.push(p);
      else { out.files++; out.bytes += s.size; }
    }
  }
  out.modifiedAt = Math.round(out.modifiedAt);
  return out;
}

/** The session ids that have a folder in project `root`'s tmp folder (numeric names only; a link is not one). */
export async function tmpSessionIds(root: string): Promise<string[]> {
  let names: string[];
  try { names = await readdir(join(root, ".piayn", "tmp")); } catch { return []; }
  const out: string[] = [];
  for (const n of names) {
    if (!NUM_ID.test(n)) continue;
    const s = await lstat(sessionTmpDir(root, n)).catch(() => undefined);
    if (s?.isDirectory()) out.push(n);
  }
  return out.sort((a, b) => Number(a) - Number(b));
}

/** Removes a session's folder (a real folder only: a link in its place is left). "done" or why it is left. */
export async function removeSessionTmp(root: string, id: string): Promise<"done" | { left: string }> {
  if (!NUM_ID.test(id)) return { left: "not a session id" };
  const dir = sessionTmpDir(root, id);
  let s;
  try { s = await lstat(dir); } catch (e: any) { return e?.code === "ENOENT" ? "done" : { left: String(e?.code ?? errLine(e)) }; }
  if (!s.isDirectory()) return { left: "not a folder" };
  try { await rm(dir, { recursive: true, force: true }); return "done"; } catch (e: any) { return { left: String(e?.code ?? errLine(e)) }; }
}

/** A folder newer than this (its own or a top entry's change) is left by the start's sweep: another home using the same project may own it. */
export const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;
/**
 * The start's sweep: in each root, the folders of sessions `keep` says no to (neither live nor in the trash) and not
 * changed for ORPHAN_MIN_AGE_MS are removed. One log line for what it did; a failure is left for the next start.
 */
export async function sweepOrphanTmp(roots: readonly string[], keep: (id: string) => Promise<boolean>, o: { log: (l: string) => void; now?: number; minAgeMs?: number }): Promise<string[]> {
  const now = o.now ?? Date.now(), minAge = o.minAgeMs ?? ORPHAN_MIN_AGE_MS;
  const gone: string[] = [];
  let failed = 0;
  for (const root of roots) {
    for (const id of await tmpSessionIds(root)) {
      if (await keep(id).catch(() => true)) continue;
      const dir = sessionTmpDir(root, id);
      let newest = 0;
      try {
        newest = (await stat(dir)).mtimeMs;
        for (const n of (await readdir(dir)).slice(0, 1000)) { const s = await lstat(join(dir, n)).catch(() => undefined); if (s && s.mtimeMs > newest) newest = s.mtimeMs; }
      } catch { continue; }
      if (now - newest < minAge) continue;
      const r = await removeSessionTmp(root, id);
      if (r === "done") gone.push(dir); else failed++;
    }
  }
  if (gone.length || failed) o.log(`temporary folders of sessions that are gone: ${gone.length} removed${failed ? `, ${failed} left (tried again at the next start)` : ""}`);
  return gone;
}
