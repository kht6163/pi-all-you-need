// A session's temporary files (Stage 12.1v, D624; user decision 2026-12-14): <project root>/.piayn/tmp/<session id>/,
// made on first use (700 by its mode: piayn sets no umask, D571), in the project so a path the conversation names opens
// (src/view.ts confines to the root — .piayn/ included) and gone with the session (src/features/deleted.ts: when its
// finishing runs, with its uploads; a start removes the folders of sessions neither live nor in the trash). Every
// command a session runs gets TMPDIR, TMP and TEMP = that folder (the bash tool, a script's bash, a background task, a
// "!" command); write and edit under the system's temporary folders are refused (src/agent.ts guard session_tmp);
// the prompt names it (section session_tmp). The cleanup sheet's "Temporary files" (src/features/cleanup.ts
// /api/cleanup/tmp) lists and removes them.
// (Stage 12.3g, D627) A folder past the socket room (TMP_PATH_MAX) gets a short alias: a link
// <base>/<root's hash>-<id> -> the folder (aliasBases: $XDG_RUNTIME_DIR/piayn-t, else /tmp/piayn-<uid>-t — a base this
// account owns, mode 700, no link), given as TMPDIR; the files stay in the project (a socket's bind looks at the path's
// length only). The alias goes with its folder (removeSessionTmp), a dangling one at the start's sweep. An SSH
// project's host does the same in its helper (src/ssh/remote-fs.ts tmp* methods, this file's fs functions).
import { createHash, randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readlinkSync, realpathSync, renameSync, symlinkSync, unlinkSync } from "node:fs";
import { lstat, readdir, readlink, rm, stat, unlink } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { NUM_ID } from "./ids.ts";
import { errLine } from "./mask.ts";
import { stubEnv } from "./stub-env.ts";

/** The folder under a project root that holds every session's temporary folder. */
export const TMP_REL = ".piayn/tmp";
/** A session's temporary folder in project `root`. */
export const sessionTmpDir = (root: string, id: string | number): string => join(root, ".piayn", "tmp", String(id));

/**
 * The longest folder that is given as TMPDIR. A program that makes a UNIX socket under it needs room for its own names:
 * Chromium's ProcessSingleton (<TMPDIR>/.org.chromium.Chromium.XXXXXX/SingletonSocket: 46 more) is the longest seen;
 * sun_path holds 107 characters on Linux, 103 on macOS. Past it TMPDIR is the folder's short alias (makeAlias, Stage
 * 12.3g); no alias either: no TMPDIR (a log line), its folder still named in the write refusal. (tmux uses TMUX_TMPDIR, not TMPDIR.)
 */
export const TMP_PATH_MAX = process.platform === "darwin" ? 57 : 61;
/** TMP_PATH_MAX, or a tests' shorter one (PIAYN_TMP_PATH_MAX: a long folder made in a short test home). */
export function tmpPathMax(env: Readonly<Record<string, string | undefined>> = process.env): number {
  const v = Number(stubEnv("PIAYN_TMP_PATH_MAX", env));
  return Number.isInteger(v) && v > 0 ? v : TMP_PATH_MAX;
}

/**
 * (Stage 12.3g, D627) Where a session folder's short alias may go, in order: $XDG_RUNTIME_DIR/piayn-t (Linux's per-user
 * 700 folder), /tmp/piayn-<uid>-t (macOS too: /tmp is a link to /private/tmp, its string short). No uid (Windows): none.
 * A tests' PIAYN_TMP_ALIAS_BASES (":" between, "" none) replaces them (a test server never makes one in the real /tmp).
 */
export function aliasBases(o: { runtimeDir?: string; uid?: number; env?: Readonly<Record<string, string | undefined>> } = {}): string[] {
  const env = o.env ?? process.env;
  const knob = stubEnv("PIAYN_TMP_ALIAS_BASES", env);
  if (knob !== undefined) return knob.split(":").filter((b) => b !== "" && isAbsolute(b)); // (folders, not a PATH)
  const out: string[] = [];
  const x = o.runtimeDir ?? env.XDG_RUNTIME_DIR;
  if (x && isAbsolute(x) && resolve(x) !== "/" && !x.includes("\0")) out.push(join(resolve(x), "piayn-t"));
  const uid = o.uid ?? process.getuid?.();
  if (uid !== undefined && Number.isInteger(uid) && uid >= 0) out.push(`/tmp/piayn-${uid}-t`);
  return out;
}
/** An alias's name: the project root's hash (two projects' sessions of one id, two homes') and the session id. */
export const aliasName = (root: string, id: string | number) => `${createHash("sha256").update(root).digest("hex").slice(0, 8)}-${id}`;
const ALIAS_NAME = /^[0-9a-f]{8}-\d{1,15}$/;
/**
 * A base safe to hold aliases: made now (700; its parent must be there) or already a folder this account owns with mode
 * 700 and no link (a shared /tmp: another account could have made it first). "missing": its parent is not there (the
 * next base); a string: why it is not used.
 */
export function aliasBase(base: string, uid = process.getuid?.()): true | "missing" | string {
  try { mkdirSync(base, { mode: 0o700 }); chmodSync(base, 0o700); return true; } catch (e: any) {
    if (e?.code === "ENOENT") return "missing";
    if (e?.code !== "EEXIST") return `${base}: ${e?.code ?? errLine(e)}`;
  }
  let s;
  try { s = lstatSync(base); } catch (e: any) { return `${base}: ${e?.code ?? errLine(e)}`; }
  if (s.isSymbolicLink()) return `${base} is a link`;
  if (!s.isDirectory()) return `${base} is not a folder`;
  if (uid !== undefined && s.uid !== uid) return `${base} belongs to another account`;
  if ((s.mode & 0o777) !== 0o700) return `${base} has mode ${(s.mode & 0o777).toString(8)}, not 700`;
  return true;
}
/**
 * (Stage 12.3g, D627) The short alias of session folder `dir` (project `root`, session `id`): the first base (aliasBases)
 * whose alias fits `max` and is there, safe (aliasBase), gets a link <base>/<aliasName> -> dir (one of that name to
 * elsewhere replaced, in one rename); its path, or undefined (`why`: what kept it — a base not safe, something else in
 * the link's place; nothing when no base fits).
 */
export function makeAlias(dir: string, root: string, id: string, o: { max: number; bases: readonly string[]; uid?: number }): { alias?: string; why?: string } {
  const name = aliasName(root, id);
  for (const base of o.bases) {
    const alias = join(base, name);
    if (alias.length > o.max) continue;
    const ok = aliasBase(base, o.uid ?? process.getuid?.());
    if (ok === "missing") continue;
    if (ok !== true) return { why: ok };
    let cur: string | null;
    try { cur = readlinkSync(alias); } catch (e: any) {
      if (e?.code === "ENOENT") cur = null;
      else return { why: e?.code === "EINVAL" ? `${alias} is there and is not a link` : `${alias}: ${e?.code ?? errLine(e)}` };
    }
    if (cur === dir) return { alias };
    const tmp = join(base, `.${name}.${randomBytes(6).toString("hex")}`);
    try { symlinkSync(dir, tmp); renameSync(tmp, alias); return { alias }; } catch (e: any) {
      try { unlinkSync(tmp); } catch {}
      return { why: `${alias}: ${e?.code ?? errLine(e)}` };
    }
  }
  return {};
}
/** Whether a TMPDIR is given for `dir` without making anything: it fits, or an alias would (the prompt's and refusal's words). */
export function tmpFits(dir: string, root: string, id: string, max = tmpPathMax(), bases: readonly string[] = aliasBases()): boolean {
  return dir.length <= max || bases.some((b) => join(b, aliasName(root, id)).length <= max);
}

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
 * The environment a session's command gets: tmpEnv of its folder (made now); a path too long: its alias (makeAlias,
 * Stage 12.3g); no alias either: none, logged once per session.
 */
export function sessionTmpEnv(root: string, id: string, o: { log?: (l: string) => void; exclude?: () => Promise<void>; max?: number; bases?: readonly string[] } = {}): Record<string, string> {
  const dir = ensureSessionTmp(root, id, o);
  const max = o.max ?? tmpPathMax();
  let env = tmpEnv(dir, max);
  let why: string | undefined;
  if (!env.TMPDIR) {
    const a = makeAlias(dir, root, id, { max, bases: o.bases ?? aliasBases() });
    if (a.alias) env = tmpEnv(a.alias, max);
    why = a.why;
  }
  if (!env.TMPDIR && !told.has(`${root}\0${id}`)) {
    told.add(`${root}\0${id}`);
    o.log?.(`session ${id}: no TMPDIR (its temporary folder's path is ${dir.length} characters, over ${max}: sockets under it would not fit; ${why ? `no short alias: ${why}` : "no short alias fits"})`);
  }
  return env;
}

/** The session folder as the bash tool reads it from its env (src/confined-env.ts piaynTmp). */
export type SessionTmp = { dir: string; env: () => Record<string, string>; /** (Stage 12.3g) a TMPDIR is given (tmpFits) */ fits?: boolean };

/** The system's temporary folders: /tmp, /var/tmp, macOS's /private ones and per-user /var/folders, the server's os.tmpdir(). */
export function systemTmpRoots(): string[] {
  const out = ["/tmp", "/var/tmp", "/private/tmp", "/private/var/tmp", "/var/folders", "/private/var/folders"];
  try { const t = resolve(tmpdir()); if (t !== "/" && !out.includes(t)) out.push(t); } catch {}
  return out;
}
const under = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith("/") ? dir : `${dir}/`);

/** The real path of `p` (its deepest existing folder's, the rest as written), or undefined. */
function realOf(p: string): string | undefined {
  let at = p;
  const rest: string[] = [];
  for (let i = 0; i < 256; i++) {
    try { return join(realpathSync(at), ...rest); } catch (e: any) {
      if (e?.code !== "ENOENT" && e?.code !== "ENOTDIR") return undefined;
      const up = dirname(at);
      if (up === at) return undefined;
      rest.unshift(basename(at));
      at = up;
    }
  }
  return undefined;
}
/**
 * The session_tmp guard (src/agent.ts, order 37): a write or edit call whose path is under a system temporary folder
 * (systemTmpRoots) and inside none of the projects (`projects`: their roots — a project may live under /tmp, a test's
 * under its TMPDIR) nor the commands' HOME (`home`, default the server's: a test server's is under its TMPDIR) is refused
 * with the session's folder (`dir`; undefined: its project is not known). A relative path is the session folder's
 * (never refused); "~" is that HOME. read is never refused. (Stage 12.3g, D627) A path whose real path is in one of the
 * projects is not refused (an alias of a session folder: any session's of that project). `remote`: an SSH project's
 * host (no real path here): `roots` are its temporary folders, and a path inside one of its alias folders `aliases`
 * whose name is this project's (aliasName) is not refused.
 */
export function tmpWriteRefusal(name: string, args: any, o: { dir?: string; projects: readonly string[]; roots?: readonly string[]; home?: string; fits?: boolean; remote?: { aliases: readonly string[] } }): string | undefined {
  if (name !== "write" && name !== "edit") return undefined;
  const raw = typeof args?.path === "string" ? args.path : typeof args?.file_path === "string" ? args.file_path : "";
  const t = raw.trim();
  const home = resolve(o.home ?? homedir()), roots = o.roots ?? systemTmpRoots();
  const abs = /^~(?=$|\/)/.test(t) ? resolve(t.replace(/^~/, home)) : isAbsolute(t) ? resolve(t) : "";
  if (!abs) return undefined;
  if (!roots.some((r) => under(abs, r))) return undefined;
  if (o.projects.some((r) => r && under(abs, resolve(r)))) return undefined;
  if (home !== "/" && !roots.includes(home) && under(abs, home)) return undefined;
  if (o.remote) {
    const names = new Set(o.projects.map((r) => aliasName(r, "").slice(0, 9)));
    if (o.remote.aliases.some((b) => { if (!under(abs, b) || abs === b) return false; const n = abs.slice(b.length + 1).split("/")[0]!; return ALIAS_NAME.test(n) && names.has(n.slice(0, 9)); })) return undefined;
  } else {
    const real = realOf(abs);
    if (real && o.projects.some((r) => { if (!r) return false; const rr = realOf(resolve(r)) ?? resolve(r); return under(real, rr); })) return undefined;
  }
  const dir = o.dir ?? `${TMP_REL}/<session id> in the project`;
  return o.dir && !(o.fits ?? tmpEnv(o.dir).TMPDIR) ? `Write temporary files under ${dir}, not /tmp.` : `Write temporary files under $TMPDIR (${dir}), not /tmp.`;
}

/**
 * The prompt's line (section session_tmp) for the session folder `dir`: no path in it (D158: every session of a project
 * gets the same system prompt — the provider's cache is shared); its commands' $TMPDIR is the path, and the write
 * refusal names it. A folder too long for TMPDIR: where it is.
 */
export const tmpPromptLine = (dir: string, fits: boolean = !!tmpEnv(dir).TMPDIR) => (fits ? "Temporary files: $TMPDIR (.piayn/tmp/<session id>), never /tmp." : "Temporary files: .piayn/tmp/<session id> in the project (no $TMPDIR), never /tmp.");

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

/** (Stage 12.3g) The session folder's aliases in `bases` removed (a link to that folder only). */
export async function removeAliases(root: string, id: string, bases: readonly string[]): Promise<void> {
  const dir = sessionTmpDir(root, id);
  for (const b of bases) {
    const a = join(b, aliasName(root, id));
    if ((await readlink(a).catch(() => undefined)) === dir) await unlink(a).catch(() => {});
  }
}
/** (Stage 12.3g) The links in `bases` (a safe base's: aliasBase) whose folder is gone; how many. */
export async function pruneAliases(bases: readonly string[]): Promise<number> {
  let n = 0;
  for (const b of bases) {
    try { const s = lstatSync(b); if (s.isSymbolicLink() || !s.isDirectory() || s.uid !== process.getuid?.() || (s.mode & 0o777) !== 0o700) continue; } catch { continue; }
    let names: string[];
    try { names = await readdir(b); } catch { continue; }
    for (const name of names.slice(0, 10_000)) {
      if (!ALIAS_NAME.test(name)) continue;
      const a = join(b, name);
      if ((await lstat(a).catch(() => undefined))?.isSymbolicLink() !== true) continue;
      if (await stat(a).then(() => true, (e: any) => e?.code !== "ENOENT" && e?.code !== "ENOTDIR")) continue;
      if (await unlink(a).then(() => true, () => false)) n++;
    }
  }
  return n;
}
/** Removes a session's folder (a real folder only: a link in its place is left), its aliases too. "done" or why it is left. */
export async function removeSessionTmp(root: string, id: string, bases: readonly string[] = aliasBases()): Promise<"done" | { left: string }> {
  if (!NUM_ID.test(id)) return { left: "not a session id" };
  const dir = sessionTmpDir(root, id);
  await removeAliases(root, id, bases);
  let s;
  try { s = await lstat(dir); } catch (e: any) { return e?.code === "ENOENT" ? "done" : { left: String(e?.code ?? errLine(e)) }; }
  if (!s.isDirectory()) return { left: "not a folder" };
  try { await rm(dir, { recursive: true, force: true }); return "done"; } catch (e: any) { return { left: String(e?.code ?? errLine(e)) }; }
}

/** A folder's newest change: its own and its top entries' (at most 1000); undefined: it cannot be read. */
export async function folderNewest(dir: string): Promise<number | undefined> {
  try {
    let newest = (await stat(dir)).mtimeMs;
    for (const n of (await readdir(dir)).slice(0, 1000)) { const s = await lstat(join(dir, n)).catch(() => undefined); if (s && s.mtimeMs > newest) newest = s.mtimeMs; }
    return Math.round(newest);
  } catch { return undefined; }
}

/**
 * (Stage 12.3g, D627) What an SSH project's host is sent for its session folders (src/ssh/remote-fs.ts tmp, run by its
 * helper with this file's functions): the session id, the socket room (the host's OS's), its XDG_RUNTIME_DIR (its login
 * environment's), a tests' bases (else aliasBases of the host: its uid), a look's limits.
 */
export type HostTmpArgs = { op?: string; id?: string; max?: number; runtimeDir?: string; bases?: string[]; look?: { maxFiles?: number; ms?: number } };
/** One folder of a host's list: its session, newest change, a look when asked (null: past the budget). */
export type HostTmpFolder = { id: string; newest: number | null; look?: TmpLook | null };
/** At most this many session folders listed from one host. */
export const HOST_TMP_LIST_MAX = 1000;
/**
 * (Stage 12.3g, D627) The host side of an SSH project's session folders, in its helper (root: the confined project root):
 * make (the folder 700, /.piayn/ excluded when it is a git checkout — `exclude` —, its TMPDIR: the folder or its alias;
 * {tmpdir?, why?, bases}), list ({folders: HostTmpFolder[], more}), remove (the folder and its alias: "done" | {left}),
 * prune (dangling aliases: a count). A bad id: an "invalid" error.
 */
export async function hostTmp(root: string, o: HostTmpArgs, exclude?: () => Promise<unknown>): Promise<unknown> {
  const bases = Array.isArray(o?.bases) ? o.bases.filter((b) => typeof b === "string" && isAbsolute(b) && !b.includes("\0")).slice(0, 4)
    : aliasBases({ ...(typeof o?.runtimeDir === "string" ? { runtimeDir: o.runtimeDir } : {}), env: {} });
  const idOf = () => { const id = String(o?.id ?? ""); if (!NUM_ID.test(id)) throw Object.assign(new Error("not a session id"), { code: "invalid" }); return id; };
  switch (o?.op) {
    case "make": {
      const id = idOf(), dir = sessionTmpDir(root, id);
      // (never the root itself: a project folder removed behind the server's back stays gone)
      if (!(await stat(root).catch(() => undefined))?.isDirectory()) throw Object.assign(new Error("the project folder is gone"), { code: "ENOENT" });
      mkdirSync(dir, { recursive: true, mode: 0o700 });
      if (exclude && (await stat(join(root, ".git")).catch(() => undefined))?.isDirectory()) await exclude().catch(() => {});
      const max = Number.isInteger(o.max) && o.max! > 0 && o.max! <= 4096 ? o.max! : TMP_PATH_MAX;
      if (dir.length <= max) return { tmpdir: dir, bases };
      const a = makeAlias(dir, root, id, { max, bases });
      return { ...(a.alias ? { tmpdir: a.alias } : {}), ...(a.why ? { why: a.why } : {}), bases };
    }
    case "list": {
      const ids = await tmpSessionIds(root);
      const ms = Math.min(10_000, Math.max(1, Number(o.look?.ms) || TMP_LOOK_MS)), until = Date.now() + ms;
      const maxFiles = Math.min(TMP_LOOK_FILES, Math.max(1, Number(o.look?.maxFiles) || TMP_LOOK_FILES));
      const folders: HostTmpFolder[] = [];
      for (const id of ids.slice(0, HOST_TMP_LIST_MAX)) {
        const dir = sessionTmpDir(root, id);
        const left = until - Date.now();
        folders.push({ id, newest: (await folderNewest(dir)) ?? null, ...(o.look ? { look: left > 0 ? await lookTmp(dir, { maxFiles, budgetMs: left }) : null } : {}) });
      }
      return { folders, more: ids.length > HOST_TMP_LIST_MAX };
    }
    case "remove": return removeSessionTmp(root, idOf(), bases);
    case "prune": return pruneAliases(bases);
  }
  throw Object.assign(new Error(`unknown tmp op: ${String(o?.op)}`), { code: "invalid" });
}

/** A folder newer than this (its own or a top entry's change) is left by the start's sweep: another home using the same project may own it. */
export const ORPHAN_MIN_AGE_MS = 24 * 60 * 60 * 1000;
/**
 * The start's sweep: in each root, the folders of sessions `keep` says no to (neither live nor in the trash) and not
 * changed for ORPHAN_MIN_AGE_MS are removed. One log line for what it did; a failure is left for the next start.
 */
export async function sweepOrphanTmp(roots: readonly string[], keep: (id: string) => Promise<boolean>, o: { log: (l: string) => void; now?: number; minAgeMs?: number; bases?: readonly string[] }): Promise<string[]> {
  const now = o.now ?? Date.now(), minAge = o.minAgeMs ?? ORPHAN_MIN_AGE_MS, bases = o.bases ?? aliasBases();
  const gone: string[] = [];
  let failed = 0;
  for (const root of roots) {
    for (const id of await tmpSessionIds(root)) {
      if (await keep(id).catch(() => true)) continue;
      const dir = sessionTmpDir(root, id);
      const newest = await folderNewest(dir);
      if (newest === undefined || now - newest < minAge) continue;
      const r = await removeSessionTmp(root, id, bases);
      if (r === "done") gone.push(dir); else failed++;
    }
  }
  const links = await pruneAliases(bases); // (Stage 12.3g) aliases whose folder is gone (any project's, any home's)
  if (links) o.log(`short aliases of temporary folders that are gone: ${links} removed`);
  if (gone.length || failed) o.log(`temporary folders of sessions that are gone: ${gone.length} removed${failed ? `, ${failed} left (tried again at the next start)` : ""}`);
  return gone;
}
