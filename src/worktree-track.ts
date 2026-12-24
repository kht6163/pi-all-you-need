/**
 * (Stage 12.9a, D662) The worktrees an agent made itself (`git worktree add` in its bash, a background task, a person's
 * "!cmd"), recorded on the session that made them (SessionMeta.madeWorktrees) so that its end can remove them (12.9b)
 * and the cleanup sheet can name their owner (12.9c). piayn's own worktrees (<root>/.piayn/worktrees/<id>,
 * meta.worktree) are not this: they are left out here.
 *
 * How: a command's run is a window (open … close). A repository's linked worktrees each have an admin folder
 * <common dir>/worktrees/<name>; at each window's open and close the names there are compared with the ones seen at the
 * last look (a readdir: no git runs). A new name is owned by the session of the windows open (or closed) since that last
 * look: one session, it is; several, the one whose command says `worktree` and `add`/`move` when exactly one does; else
 * nobody (not recorded: the cleanup sheet keeps showing it as outside piayn). A name that went away marks the record it
 * had `gone`. A name made and removed within one window is never seen.
 * A record holds its path (the admin folder's gitdir), its admin name, when, a fingerprint (the first line of the admin
 * folder's logs/HEAD: the same path made again later has another), the branch it had and, when that branch's reflog
 * starts "branch: Created from" within the window, `made` (the branch the agent made with -b: the one 12.9b may delete
 * when it holds no commit of its own, as D601's rule for piayn's branches).
 * An SSH host's project is looked at only by windows whose command says `worktree` (open and close) and at the end of a
 * run (settle): a look there is a round trip to its file helper (listDir, readTextFile: inside the project root only, so a
 * repository whose common dir is outside its root is not followed there).
 * The tables are in memory: a server start looks afresh (its first look is a baseline, nothing recorded); a window a
 * restart cut off is lost (what it made stays outside piayn). The records are written apart from the run (a queue per
 * session, under the session lock), on a deleted session's meta too (the trash's end reads them there).
 */
import { readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import type { Agent } from "./agent.ts";
import type { ProjectBackend } from "./backend.ts";
import { errLine, maskAll } from "./mask.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import { git } from "./project-runner.ts";
import type { Project } from "./projects.ts";
import { context, SessionMeta, withSessionLock } from "./session-base.ts";
import { WORKTREES_DIR } from "./worktree-gone.ts";

/** How the window that made it ran. */
export type MadeHow = "bash" | "background" | "shell";
/**
 * One worktree a session made (SessionMeta.madeWorktrees). path: its folder (from <common>/worktrees/<admin>/gitdir);
 * common: the repository's common dir; admin: the admin folder's name there; at: when it was seen (ms); mark: the
 * fingerprint (logs/HEAD's first line: "<sha> <seconds>"; "seen <at>" without a reflog); branch: what it had checked
 * out then (absent: detached); made: that branch, when the same window created it (its reflog's first line);
 * gone: when its admin folder was seen gone (removed by anyone).
 */
export type MadeWorktree = { path: string; common: string; admin: string; at: number; mark: string; branch?: string; made?: string; how: MadeHow; gone?: number };
/** At most this many records a session (the oldest gone ones go first, then the oldest). */
export const MADE_WORKTREES_MAX = 50;

// ---- the pure parts ----

/** A gitdir file's worktree folder ("<folder>/.git"), or undefined. */
export function gitdirFolder(text: string | undefined, P: PathFlavor = POSIX_PATHS): string | undefined {
  const line = text?.split(/\r?\n/)[0]?.trim();
  if (!line || !P.isAbsolute(line)) return undefined;
  return P.basename(line) === ".git" ? P.dirname(line) : line;
}
/** A reflog's first line: its new sha, its time (seconds) and its message, or undefined. */
export function reflogHead(text: string | undefined): { sha: string; sec: number; msg: string } | undefined {
  const line = text?.split("\n")[0];
  const m = line ? /^[0-9a-f]{40,64} ([0-9a-f]{40,64}) [^\t]*? (\d+) [+-]\d{4}\t?(.*)$/.exec(line) : null;
  return m ? { sha: m[1]!, sec: Number(m[2]), msg: m[3] ?? "" } : undefined;
}
/** The fingerprint of a worktree: its logs/HEAD's first line's sha and time; else "seen <at>". */
export const markOf = (logsHead: string | undefined, at: number): string => {
  const r = reflogHead(logsHead);
  return r ? `${r.sha} ${r.sec}` : `seen ${at}`;
};
/** A HEAD file's branch (refs/heads/<name>), or undefined (detached, unreadable). */
export function headBranch(text: string | undefined): string | undefined {
  const m = /^ref: refs\/heads\/(\S+)\s*$/.exec(text?.split("\n")[0] ?? "");
  return m?.[1];
}
/** Whether a branch's reflog says it was created (-b, `git branch`) at `since` (ms) or later: in its second or after (git's clock is seconds). */
export function createdSince(reflog: string | undefined, since: number): boolean {
  const r = reflogHead(reflog);
  return !!r && r.msg.startsWith("branch: Created from") && r.sec >= Math.floor(since / 1000);
}
/** Whether a path is one of piayn's own worktrees (<any root>/.piayn/worktrees/<name>): left out. */
export function piaynOwn(path: string, P: PathFlavor = POSIX_PATHS): boolean {
  const parts = WORKTREES_DIR.split("/");
  let d = P.dirname(path);
  for (let i = parts.length - 1; i >= 0; i--) {
    if (P.basename(d) !== parts[i]) return false;
    d = P.dirname(d);
  }
  return true;
}
/** A command that says it makes or moves a worktree (an owner's tie-break). */
export const saysWorktree = (command: string): boolean => /\bworktree\b/.test(command) && /\b(?:add|move)\b/.test(command);
/** A command that names worktrees at all (an SSH host's project is looked at only for those). */
export const namesWorktree = (command: string): boolean => /\bworktree\b/.test(command);
/** A window as the owner's choice sees it. */
export type WindowSeen = { sid: string; says: boolean; at: number };
/** The session that made what a look found new: the only session of `windows`, else the only one whose command says so, else none. */
export function ownerOf(windows: readonly WindowSeen[]): string | undefined {
  const all = new Set(windows.map((w) => w.sid));
  if (all.size === 1) return [...all][0];
  const says = new Set(windows.filter((w) => w.says).map((w) => w.sid));
  return says.size === 1 ? [...says][0] : undefined;
}
/** `list` with `item` added (one per common dir + admin + mark), kept to MADE_WORKTREES_MAX. */
export function withMade(list: readonly MadeWorktree[], item: MadeWorktree): MadeWorktree[] {
  const out = list.filter((x) => !(x.common === item.common && x.admin === item.admin && x.mark === item.mark));
  out.push(item);
  while (out.length > MADE_WORKTREES_MAX) {
    const g = out.findIndex((x) => x.gone !== undefined);
    out.splice(g >= 0 ? g : 0, 1);
  }
  return out;
}

// ---- the tables ----

/** Where a session's commands run, as a look needs it (undefined: no project, not ready, not followed). */
export type TrackPlace = { root: string; backend: Pick<ProjectBackend, "run" | "kind" | "fs" | "path">; remote: boolean };
/** A repository's admin folders, read where it is. `read`: undefined when there is no such file; one not read throws (Stage 13.2v). */
type RepoIo = { list(): Promise<string[] | undefined>; read(path: string): Promise<string | undefined> };
type Win = WindowSeen & { key: string; how: MadeHow; names: boolean };
type Table = { common: string; P: PathFlavor; io: RepoIo; remote: boolean; known: Set<string> | undefined; open: Map<string, Win>; closed: Win[]; recorded: Map<string, string>; chain: Promise<void> };
/** What the hooks call (src/agent.ts bash, src/features/background.ts, src/features/shell.ts). */
export type WorktreeWindows = {
  /** A command of session `sid` starts (`key`: the window's, unique while it runs). Never throws. */
  open(key: string, sid: string, how: MadeHow, command: string): Promise<void>;
  /** It ended. Never throws. */
  close(key: string): Promise<void>;
  /** A run of `sid` ended: an SSH host's repository it worked in is looked at once. Never throws. */
  settle(sid: string): Promise<void>;
};
export type WorktreeTrackDeps = {
  place(sid: string): Promise<TrackPlace | undefined>;
  /** Writes a change of the session's records (see madeWriter). */
  write(sid: string, change: (list: MadeWorktree[]) => MadeWorktree[] | undefined, what: string): void;
  log(line: string): void;
  now?: () => number;
};
/** A repository's common dir a while unknown (not a repository, git failed) before it is asked again. */
const COMMON_RETRY_MS = 60_000;
type CommonDir = { at: number; found: boolean; common: Promise<string | undefined> };
/** At most this many ended windows wait for an SSH host's next look. */
const CLOSED_MAX = 200;

export class WorktreeTrack implements WorktreeWindows {
  private tables = new Map<string, Table>();
  private commons = new Map<string, CommonDir>();
  private where = new Map<string, Table>();
  private now: () => number;
  constructor(private deps: WorktreeTrackDeps) { this.now = deps.now ?? Date.now; }

  async open(key: string, sid: string, how: MadeHow, command: string): Promise<void> {
    try {
      const t = await this.tableOf(sid);
      if (!t) return;
      const w: Win = { key, sid, how, says: saysWorktree(command), names: namesWorktree(command), at: this.now() };
      if (!t.remote || w.names) await this.look(t);
      t.open.set(key, w);
      this.where.set(key, t);
    } catch (e: any) { this.deps.log(`worktree tracking: a window not opened: ${maskAll(String(e?.message ?? e))}`); }
  }
  async close(key: string): Promise<void> {
    const t = this.where.get(key);
    if (!t) return;
    this.where.delete(key);
    const w = t.open.get(key);
    if (!w) return;
    t.open.delete(key);
    t.closed.push(w);
    if (t.closed.length > CLOSED_MAX) t.closed.splice(0, t.closed.length - CLOSED_MAX);
    if (!t.remote || w.names) await this.look(t);
  }
  async settle(sid: string): Promise<void> {
    for (const t of this.tables.values()) if (t.remote && t.closed.some((w) => w.sid === sid)) await this.look(t);
  }

  /** The table of the repository session `sid` works in (made with its baseline on first use). */
  private async tableOf(sid: string): Promise<Table | undefined> {
    const place = await this.deps.place(sid);
    if (!place) return undefined;
    const common = await this.commonOf(place);
    if (!common) return undefined;
    const P = place.backend.path ?? POSIX_PATHS;
    let t = this.tables.get(common);
    if (!t) {
      t = { common, P, io: ioOf(place, common, P), remote: place.remote, known: undefined, open: new Map(), closed: [], recorded: new Map(), chain: Promise.resolve() };
      this.tables.set(common, t);
    }
    return t;
  }
  private commonOf(place: TrackPlace): Promise<string | undefined> {
    const key = `${place.remote ? "r" : "l"}\0${place.root}`;
    const had = this.commons.get(key);
    if (had && (had.found || this.now() - had.at < COMMON_RETRY_MS)) return had.common;
    const entry: CommonDir = { at: this.now(), found: false, common: Promise.resolve(undefined) };
    // (this computer's: read from the files, no process — a git run would be one of the project's commands beside the
    // agent's; an SSH host's: one git run, kept)
    entry.common = !place.remote ? Promise.resolve(localCommonDir(place.root)).then((c) => { entry.found = c !== undefined; return c; }) : git(place.backend, place.root, ["rev-parse", "--path-format=absolute", "--git-common-dir"], { timeoutMs: 10_000 })
      .then((r) => {
        const out = r.code === 0 ? r.stdout.trim() : "";
        return out && !out.includes("\n") ? out : undefined;
      })
      .catch(() => undefined)
      .then((c) => { entry.found = c !== undefined; return c; });
    this.commons.set(key, entry);
    return entry.common;
  }
  /** One look at the table's repository, after the ones queued before it. */
  private look(t: Table): Promise<void> {
    const job = t.chain.then(() => this.lookNow(t)).catch((e: any) => this.deps.log(`worktree tracking: a look failed: ${maskAll(String(e?.message ?? e))}`));
    t.chain = job;
    return job;
  }
  private async lookNow(t: Table): Promise<void> {
    const names = await t.io.list();
    if (!names) return; // (unreadable now: the next look compares with the same names)
    const now = new Set(names);
    if (!t.known) { t.known = now; t.closed = []; return; } // (the baseline: what was there before piayn looked is no one's)
    const windows: Win[] = [...t.open.values(), ...t.closed];
    t.closed = [];
    const fresh = names.filter((n) => !t.known!.has(n));
    const went = [...t.known].filter((n) => !now.has(n));
    t.known = now;
    const at = this.now();
    const read = (path: string) => t.io.read(path).catch(() => undefined);
    for (const admin of went) {
      const sid = t.recorded.get(admin);
      if (sid === undefined) continue;
      t.recorded.delete(admin);
      this.deps.write(sid, (list) => {
        let changed = false;
        const out = list.map((x) => (x.common === t.common && x.admin === admin && x.gone === undefined ? (changed = true, { ...x, gone: at }) : x));
        return changed ? out : undefined;
      }, `worktree ${maskAll(admin)} gone`);
    }
    for (const admin of fresh) {
      const dir = t.P.join(t.common, "worktrees", admin);
      const path = gitdirFolder(await read(t.P.join(dir, "gitdir")), t.P);
      if (!path || piaynOwn(path, t.P)) continue;
      const sid = ownerOf(windows);
      if (sid === undefined) {
        this.deps.log(`worktree tracking: worktree ${maskAll(admin)} made while ${new Set(windows.map((w) => w.sid)).size} sessions ran commands: no single owner, not recorded`);
        continue;
      }
      const branch = headBranch(await read(t.P.join(dir, "HEAD")));
      const since = Math.min(...windows.filter((w) => w.sid === sid).map((w) => w.at));
      const made = branch && createdSince(await read(t.P.join(t.common, "logs", "refs", "heads", ...branch.split("/"))), since) ? branch : undefined;
      const how = (windows.find((w) => w.sid === sid && w.says) ?? windows.find((w) => w.sid === sid))?.how ?? "bash";
      const item: MadeWorktree = { path, common: t.common, admin, at, mark: markOf(await read(t.P.join(dir, "logs", "HEAD")), at), ...(branch ? { branch } : {}), ...(made ? { made } : {}), how };
      t.recorded.set(admin, sid);
      this.deps.write(sid, (list) => withMade(list, item), `made worktree ${maskAll(admin)}${made ? " with its branch" : ""} (${how})`);
    }
  }
}

/**
 * The common dir of the repository at or above `root` on this computer, read as git finds it: a .git folder, or a
 * .git file's "gitdir: <dir>" (a linked worktree) whose `commondir` file names the common dir (relative to <dir>).
 */
export function localCommonDir(root: string): string | undefined {
  let d = root;
  for (let i = 0; i < 64; i++) {
    const dot = join(d, ".git");
    try {
      const st = statSync(dot);
      if (st.isDirectory()) return realpathSync(dot);
      const m = /^gitdir: (.+)$/m.exec(readFileSync(dot, "utf8").slice(0, 4096));
      if (!m) return undefined;
      const gitDir = resolve(d, m[1]!.trim());
      let common = gitDir;
      try { common = resolve(gitDir, readFileSync(join(gitDir, "commondir"), "utf8").trim()); } catch {}
      return realpathSync(common);
    } catch (e: any) {
      if (e?.code !== "ENOENT") return undefined;
    }
    const up = dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

/** How a table reads its repository: this computer's files, or an SSH host's through its file helper. */
function ioOf(place: TrackPlace, common: string, P: PathFlavor): RepoIo {
  const dir = P.join(common, "worktrees");
  if (!place.remote) return {
    list: async () => {
      try { return readdirSync(dir); } catch (e: any) { return e?.code === "ENOENT" ? [] : undefined; }
    },
    read: async (path) => {
      try { return readFileSync(path, "utf8").slice(0, 4096); } catch (e: any) { if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return undefined; throw e; }
    },
  };
  const fs = place.backend.fs;
  return {
    list: async () => {
      const r: any = await fs.call("listDir", [dir]).catch(() => undefined);
      if (r?.ok && Array.isArray(r.value)) return r.value.map((e: any) => String(e?.name ?? "")).filter((n: string) => n && n !== "." && n !== "..");
      return r?.error?.code === "not_found" ? [] : undefined;
    },
    read: async (path) => {
      const r: any = await fs.call("readTextFile", [path]);
      if (r?.ok && typeof r.value === "string") return r.value.slice(0, 4096);
      if (r?.error?.code === "not_found" || r?.error?.code === "not_directory") return undefined;
      throw new Error(String(r?.error?.message ?? r?.error?.code ?? "not read"));
    },
  };
}

/**
 * (Stage 12.9b, D662) A record as its repository has it now, read again where it is (this computer's files, or an SSH
 * host's file helper): its folder from the admin folder's gitdir (a `git worktree move` changed it), and whether it is
 * still the one recorded — the fingerprint made again the same way (markOf); without a reflog ("seen <at>") also its
 * folder and its branch as recorded. `{ not }` when it is not (its admin folder gone: removed by anyone, or made again
 * by something else with another fingerprint): the caller leaves it be. `{ unread }` (Stage 13.2v; before: `not`, so a
 * connection lost for a moment took the record for gone): one of its files is there or not known, but was not read — why.
 * Never throws.
 */
export async function lookRecorded(b: Pick<ProjectBackend, "fs" | "path">, remote: boolean, rec: MadeWorktree): Promise<{ path: string } | { not: "admin_gone" | "other" } | { unread: string }> {
  try { return await readRecorded(b, remote, rec); } catch (e: any) { return { unread: errLine(e, 200) }; }
}
async function readRecorded(b: Pick<ProjectBackend, "fs" | "path">, remote: boolean, rec: MadeWorktree): Promise<{ path: string } | { not: "admin_gone" | "other" }> {
  const P = b.path ?? POSIX_PATHS;
  const io = ioOf({ root: "", backend: b as TrackPlace["backend"], remote }, rec.common, P);
  const dir = P.join(rec.common, "worktrees", rec.admin);
  const path = gitdirFolder(await io.read(P.join(dir, "gitdir")), P);
  if (!path) return { not: "admin_gone" };
  const mark = markOf(await io.read(P.join(dir, "logs", "HEAD")), rec.at);
  if (mark !== rec.mark) return { not: "other" };
  if (mark.startsWith("seen ") && (path !== rec.path || headBranch(await io.read(P.join(dir, "HEAD"))) !== rec.branch)) return { not: "other" };
  return { path };
}

/** (Stage 13.1n) The folders of the worktrees a session made (`meta`'s records not gone, still the ones recorded), in their order. One not read throws (Stage 13.2v). */
export async function recordedPaths(b: Pick<ProjectBackend, "fs" | "path">, remote: boolean, meta: any): Promise<string[]> {
  const recs: MadeWorktree[] = (Array.isArray(meta?.madeWorktrees) ? meta.madeWorktrees : []).filter((x: any) => x && x.gone === undefined && typeof x.path === "string" && typeof x.common === "string" && typeof x.admin === "string");
  return (await Promise.all(recs.map((rec) => lookRecorded(b, remote, rec)))).flatMap((l) => {
    if ("unread" in l) throw new Error(`a worktree's record not read: ${l.unread}`);
    return "path" in l ? [l.path] : [];
  });
}

/**
 * The writes of the records: one queue per session, apart from any run; each one commit under the session lock on its
 * meta (a deleted session's too: the trash's end reads them; a purged one's: nothing). Logs what it wrote.
 */
export function madeWriter(o: { harness: () => any; log: (line: string) => void }): WorktreeTrackDeps["write"] {
  const jobs = new Map<string, Promise<void>>();
  return (sid, change, what) => {
    const job: Promise<void> = (jobs.get(sid) ?? Promise.resolve()).then(async () => {
      const h = o.harness();
      const conv = await h?.conversation(Number(sid), context).catch(() => undefined);
      if (!conv) return;
      const done = await withSessionLock(sid, () => conv.commit(async (tx: any) => {
        const m = await tx.doc(SessionMeta, conv.id);
        if (!m?.createdAt) return false;
        const was: MadeWorktree[] = Array.isArray(m.madeWorktrees) ? JSON.parse(JSON.stringify(m.madeWorktrees)) : [];
        const next = change(was);
        if (!next) return false;
        m.madeWorktrees = next;
        return true;
      }, context));
      if (done) o.log(`session ${sid} ${what}`);
    }).catch((e: any) => o.log(`session ${sid}: worktree record not written: ${maskAll(String(e?.message ?? e))}`))
      .finally(() => { if (jobs.get(sid) === job) jobs.delete(sid); });
    jobs.set(sid, job);
  };
}

/**
 * (Stage 12.9b, D662; moved here in 12.9e) Marks `recs` gone on session `id`'s meta (a record by its common folder, admin
 * name and fingerprint), under its lock as madeWriter writes — a deleted session's too (its meta stays until its rows
 * are purged). The trash's finish (src/features/deleted.ts dropMade) and the cleanup sheet's removal (src/features/
 * cleanup.ts, Stage 12.9e) write it. Never throws: a failure is logged.
 */
export async function markMadeGone(h: any, id: string, recs: readonly Pick<MadeWorktree, "common" | "admin" | "mark">[], log: (line: string) => void): Promise<void> {
  if (!recs.length) return;
  const conv = await h.conversation(Number(id), context).catch(() => undefined);
  if (!conv) return;
  const at = Date.now();
  const same = (a: Pick<MadeWorktree, "common" | "admin" | "mark">, b: MadeWorktree) => a.common === b.common && a.admin === b.admin && a.mark === b.mark;
  await withSessionLock(id, () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m?.createdAt || !Array.isArray(m.madeWorktrees)) return;
    m.madeWorktrees = m.madeWorktrees.map((x: MadeWorktree) => (x.gone === undefined && recs.some((r) => same(r, x)) ? { ...x, gone: at } : x));
  }, context)).catch((e: any) => log(`session ${id}: its worktree records not written: ${maskAll(String(e?.message ?? e))}`));
}

/** The server's tracker: a session's project (its meta) and that project's backend (an SSH host's when it is ready). */
export function serverTrack(o: {
  agent: () => Agent | undefined; project: (id: string) => Project | undefined;
  backend: (p: Project) => Pick<ProjectBackend, "run" | "kind" | "fs" | "path"> | undefined; log: (line: string) => void;
}): WorktreeTrack {
  return new WorktreeTrack({
    log: o.log,
    write: madeWriter({ harness: () => (o.agent() as any)?.harness, log: o.log }),
    place: async (sid) => {
      const a = o.agent();
      if (!a) return undefined;
      const meta: any = await a.harness.snapshot(SessionMeta, Number(sid) as any, context).catch(() => undefined);
      if (!meta?.createdAt || meta.deletedAt) return undefined;
      const pid = a.projectOf(meta);
      const p = pid ? o.project(pid) : undefined;
      const b = p ? o.backend(p) : undefined;
      return p && b ? { root: p.path, backend: b, remote: !!p.host } : undefined;
    },
  });
}
