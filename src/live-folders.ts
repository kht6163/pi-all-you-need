/**
 * (Stage 12.9d–12.9f, D662·D663) The sessions that work in a folder: one check for all who remove a worktree — the
 * trash's finish (its own piayn worktree and the ones its commands made, src/features/deleted.ts) and the cleanup sheet's
 * `in_use` (src/features/cleanup.ts gitHome → src/cleanup-git.ts). Any session not deleted, of any project, linked or
 * not (one a person opened in that folder), on the same host.
 *
 * liveFolders scans every conversation once (a meta and an agent read each); the caller keeps the result for its request
 * (a finish's round, a sheet's look). It never throws: a read that threw is in `unread`, and workersIn gives those back
 * so the caller removes nothing it cannot see is free (fail closed). Not a failure: a meta not there (its `initial`,
 * createdAt 0 — a session being made, src/session-meta.ts createSession, or one whose make failed: forever so), a deleted
 * one, a conversation not there.
 *
 * Paths: this computer's by their real path (symlinks resolved: macOS's /var is /private/var); an SSH host's as text
 * (its path flavor's `within`: a symlink there is not resolved), only against the sessions of projects on that host.
 */
import { readFileSync, realpathSync } from "node:fs";
import { context, SessionMeta, type Agent } from "./agent.ts";
import { type Deleted, DeletedDoc, restorable } from "./deleted-doc.ts";
import { within } from "./fs-browse.ts";
import { hiddenLink } from "./links.ts";
import { errLine, maskAll } from "./mask.ts";
import { POSIX_PATHS, type PathFlavor } from "./path-flavor.ts";
import type { ProjectStore } from "./projects.ts";
import { refuse, type Refusal } from "./refusal.ts";
import { stubEnv } from "./stub-env.ts";

/** A folder of this computer by its real path (symlinks resolved); itself when it cannot be read. */
export const realOf = (p: string): string => { try { return realpathSync.native(p); } catch { return p; } };

/** A session not deleted, the folders it works in (its own worktree's, its cwd) and its project's host (undefined: this computer; null: not known — compared with any). `deleted`: it is one (only asked for with `deleted`). */
export type LiveFolder = { id: string; host: string | undefined | null; paths: string[]; deleted?: true };
/** A read liveFolders could not do: a session's meta or agent (its cwd), or the scan of them all (id ""). */
export type Unread = { id: string; what: "meta" | "agent" | "scan"; why: string; deleted?: true };
export type LiveFolders = { rows: LiveFolder[]; unread: Unread[] };

/**
 * (Stage 12.9e) A test's failing reads: PIAYN_LIVE_READ_FAIL names a file whose lines (`meta <id>`, `agent <id>`, `scan`;
 * Stage 12.9f: `own <id>`, the finished session's own meta, src/features/deleted.ts dropMade; Stage 12.9g: `sheet <id>`
 * and `sheet trash`, the cleanup sheet's reads of a meta and of the trash, src/features/cleanup.ts gitHome; `remove <id>`,
 * the removals of the worktrees that session made, before git is run, dropMade) make that read throw while
 * the file is there. Read on a stub server only (stubEnv).
 */
const failingReads = (): Set<string> => {
  const f = stubEnv("PIAYN_LIVE_READ_FAIL");
  if (!f) return new Set();
  try { return new Set(readFileSync(f, "utf8").split("\n").map((x) => x.trim()).filter(Boolean)); } catch { return new Set(); }
};
/** Throws when a test asked that read to fail (failingReads). */
export const failingRead = (what: string, id: unknown): void => {
  if (failingReads().has(`${what} ${id}`)) throw new Error(`no ${what} read (PIAYN_LIVE_READ_FAIL)`);
};

/** Every session not deleted with its folders (above). `deleted` (Stage 13.2v): the deleted ones too, marked (keptFolders). */
export async function liveFolders(agent: Agent, projects: Pick<ProjectStore, "resolveFor">, o: { deleted?: boolean } = {}): Promise<LiveFolders> {
  const h = agent.harness;
  const rows: LiveFolder[] = [], unread: Unread[] = [];
  const fail = failingReads();
  const test = (what: string, id: unknown) => { if (fail.has(id === undefined ? what : `${what} ${id}`)) throw new Error(`no ${what} read (PIAYN_LIVE_READ_FAIL)`); };
  let cursor: any;
  try {
    for (let pages = 0; pages < 100_000; pages++) {
      const c0 = cursor;
      test("scan", undefined);
      const page: any = await h.commit((tx: any) => tx.scanConversations({}, 200, c0), context);
      for (const c of page.items as any[]) {
        let m: any, cwd: unknown;
        try { test("meta", c.id); m = await h.snapshot(SessionMeta, c.id, context); } catch (e: any) { unread.push({ id: String(c.id), what: "meta", why: errLine(e, 200) }); continue; }
        if (!m?.createdAt || (m.deletedAt && !o.deleted)) continue;
        const deleted = m.deletedAt ? { deleted: true as const } : {};
        try {
          test("agent", c.id);
          const conv = await h.conversation(c.id, context);
          cwd = conv ? (await conv.agent(context))?.cwd : undefined;
        } catch (e: any) { unread.push({ id: String(c.id), what: "agent", why: errLine(e, 200), ...deleted }); continue; }
        const paths = [m.worktree?.path, cwd].filter((x): x is string => typeof x === "string" && x.length > 0);
        if (!paths.length) continue;
        let host: string | undefined | null;
        try { host = projects.resolveFor({ conversationId: c.id, projectId: agent.projectOf(m) || null } as any).host || undefined; } catch { host = null; }
        rows.push({ id: String(c.id), host, paths: host ? paths : paths.map(realOf), ...deleted });
      }
      if (!page.next) break;
      cursor = page.next;
    }
  } catch (e: any) { unread.push({ id: "", what: "scan", why: errLine(e, 200) }); }
  return { rows, unread };
}

/**
 * (Stage 13.2v; here since 13.3a) Of a scan with the deleted ones: the live ones and those in the trash (`items`, read
 * after the scan: one deleted meanwhile was scanned as live, or is in it) that may still be restored while `going` are
 * finished. (Stage 13.3a) One scanned as deleted and not in it is read again: restored meanwhile (live now: no `deleted`),
 * or a tombstone that never got an item (deleted by an older piayn, not read by the backfill), which holds nothing.
 */
export async function keptFolders(agent: Agent, f: LiveFolders, items: Record<string, Deleted>, going: ReadonlySet<string> = new Set()): Promise<LiveFolders> {
  const now = Date.now(), out: LiveFolders = { rows: [], unread: [] };
  const keep = async <T extends { id: string; deleted?: true }>(x: T, to: T[]): Promise<void> => {
    if (!x.deleted || items[x.id]) { if (!x.deleted || restorable(items, x.id, going, now)) to.push(x); return; }
    try {
      const m: any = await agent.harness.snapshot(SessionMeta, Number(x.id) as any, context);
      if (m?.createdAt && !m.deletedAt) to.push({ ...x, deleted: undefined });
    } catch (e: any) { out.unread.push({ id: x.id, what: "meta", why: errLine(e, 200) }); }
  };
  for (const r of f.rows) await keep(r, out.rows);
  for (const u of f.unread) await keep(u, out.unread);
  return out;
}

/**
 * The sessions that work in `path` (a folder of `host`'s — undefined: this computer): their ids (one whose folder is it
 * or inside it), and the reads that failed (fail closed: any of them may). `except`: sessions not counted (the one being
 * finished; its own failed reads are not the others').
 */
export function workersIn(f: LiveFolders, path: string, o: { host?: string; P?: PathFlavor; except?: string } = {}): { ids: string[]; unread: Unread[] } {
  const P = o.P ?? POSIX_PATHS;
  const at = o.host ? path : realOf(path);
  const ids: string[] = [];
  for (const r of f.rows) {
    if (r.id === o.except || (r.host !== null && r.host !== (o.host || undefined))) continue;
    if (r.paths.some((x) => (o.host ? P.within(x, at) : within(x, at)))) ids.push(r.id);
  }
  return { ids, unread: f.unread.filter((x) => x.id !== o.except) };
}

/**
 * (Stage 13.1d, D663 widened) Refuses (`Cls`) a change of the worktree `path` of session `owner` under another session's
 * work: 409 sessions_in_folder {count, title, project, archived, more} while a session not deleted, of any project, works in it (one a person opened
 * there), 409 sessions_unread while one cannot be read. Not counted: the owner and its linked sessions (meta.parent),
 * which the callers check themselves (src/session-folder.ts worktreeSharers) — a workflow node's earlier attempt is
 * hidden and in no such list, so a refusal for it could not be acted on. (Stage 13.2i) The params say which (namedWorkers).
 * (Stage 13.3a, D674) `trash` (a removal, not a change): 409 trash_in_folder {count, title, project, more} too while one in
 * the trash that can still be restored worked there — the person restores it, or deletes it for good (namedTrashed).
 */
export async function refuseOthersIn(Cls: typeof Refusal, agent: Agent, projects: Pick<ProjectStore, "resolveFor" | "lookupFor">, path: string, owner: string, o: { host?: string; P?: PathFlavor; trash?: boolean } = {}): Promise<void> {
  const all = await liveFolders(agent, projects, { deleted: !!o.trash });
  const items = o.trash ? ((await agent.harness.snapshot(DeletedDoc, context)) as any)?.items ?? {} : {};
  const f = await keptFolders(agent, all, items), trashed = new Set(f.rows.filter((r) => r.deleted).map((r) => r.id));
  const w = workersIn(f, path, { ...o, except: owner });
  const n = await namedWorkers(agent, projects, w.ids.filter((x) => !trashed.has(x)), owner);
  w.unread.push(...n.unread);
  if (n.count) throw refuse(Cls, "sessions_in_folder", `another session works in this worktree's folder (${workerText(n.named!)}): delete it first, nothing changed`, { status: 409, params: { count: n.count, ...n.named } });
  if (w.unread.length) throw refuse(Cls, "sessions_unread", `could not check whether another session works in this folder (${unreadText(w.unread)}): nothing changed, try again`, { status: 409 });
  const t = namedTrashed(items, projects, w.ids.filter((x) => trashed.has(x)), owner);
  if (t) throw refuse(Cls, "trash_in_folder", `a session in the trash worked in this worktree's folder (${workerText({ ...t, archived: 0 })}): restore it to keep its work, or delete it for good, nothing changed`, { status: 409, params: { ...t } });
}

/** The sessions in the trash something is about, as its list shows them (display-masked): how many, the first one, `more` beside it. */
export type NamedTrashed = { count: number; title: string; project: string; more: number };
/**
 * (Stage 13.3a, D674) `ids` of the trash as its list shows them: one deleted with another (`by`) is under that one, which
 * brings it back or takes it along. `except`: that session's hidden ones (its subagents) are its own work, not counted.
 */
export function namedTrashed(items: Record<string, Deleted>, projects: Pick<ProjectStore, "lookupFor">, ids: readonly string[], except?: string): NamedTrashed | undefined {
  const shown = new Set<string>();
  for (const id of ids) {
    if (except !== undefined && items[id]?.spend?.parent === except) continue;
    let top = id;
    for (let i = 0, by = items[id]?.by; by !== undefined && items[by] && i < 64; i++, by = items[by]!.by) top = by;
    shown.add(top);
  }
  const first = [...shown][0];
  if (first === undefined) return undefined;
  const it = items[first];
  return { count: shown.size, title: maskAll(it?.spend?.t || "") || "(untitled)", project: projectName(projects, first, it?.projectId), more: shown.size - 1 };
}
/** A session's project as the project list names it ("?" when it is gone). */
function projectName(projects: Pick<ProjectStore, "lookupFor">, id: string, projectId: string | undefined): string {
  try { return shownName(projects.lookupFor({ conversationId: Number(id), projectId: projectId || null })); } catch { return "?"; }
}
/** A project's name, display-masked (no name of its own: its folder's). */
export const shownName = (p: { name: string; path: string }): string => maskAll(p.name || p.path.split(/[\\/]/).filter(Boolean).pop() || p.path);

/** (Stage 13.3a, D674) The one of `places` (projects' folders, each on its host) that is the folder `path` of `host`'s, or is in it. */
export function placeIn<T extends { path: string; host?: string }>(places: readonly T[], path: string, o: { host?: string; P?: PathFlavor } = {}): T | undefined {
  const P = o.P ?? POSIX_PATHS, at = o.host ? path : realOf(path);
  return places.find((p) => (p.host || undefined) === (o.host || undefined) && (o.host ? P.within(p.path, at) : within(realOf(p.path), at)));
}

/** One of the sessions a refusal is about, as its text names it (display-masked): `more` others beside it. */
export type NamedWorker = { title: string; project: string; archived: 0 | 1; more: number };
/**
 * (Stage 13.2i) The sessions `ids` as a person finds them: a hidden one (a subagent, a workflow node) is its owner's work,
 * counted and named as the owner — itself when the owner is deleted (the cleanup sheet lists it, "Without their parent").
 * `except`: that session's own and its linked ones' are left out. (Stage 13.2t) `self`: the session that asks; its hidden
 * ones are left out beside another session's, and with nothing else `own` says so (nobody else to name).
 */
export async function namedWorkers(agent: Agent, projects: Pick<ProjectStore, "lookupFor">, ids: readonly string[], except?: string, self?: string): Promise<{ count: number; own?: true; named?: NamedWorker; unread: Unread[] }> {
  const read = (id: string): Promise<any> => agent.harness.snapshot(SessionMeta, Number(id) as any, context);
  const shown = new Map<string, any>(), unread: Unread[] = [];
  for (const id of ids) {
    try {
      const m = await read(id), parent = m?.parent ? String(Number(m.parent.sessionId)) : undefined;
      if (except !== undefined && (id === except || parent === except)) continue;
      const pm = parent && hiddenLink(m.parent) ? await read(parent) : undefined;
      if (pm?.createdAt && !pm.deletedAt) shown.set(parent!, pm); else shown.set(id, m);
    } catch (e: any) { unread.push({ id, what: "meta", why: errLine(e, 200) }); }
  }
  if (self !== undefined && shown.has(self)) {
    if (shown.size === 1 && !unread.length) return { count: 1, own: true, unread };
    if (shown.size > 1) shown.delete(self);
  }
  const first = [...shown][0];
  if (!first) return { count: 0, unread };
  const [id, m] = first;
  return { count: shown.size, named: { title: maskAll(m.title || `#${id}`), project: projectName(projects, id, agent.projectOf(m)), archived: m.archivedAt ? 1 : 0, more: shown.size - 1 }, unread };
}
/**
 * (Stage 13.2i, 13.2t; 13.3d: one for a commit, a revert and a branch switch) Refuses (`Cls`) a change of a folder where
 * the sessions `busy` are at work, asked by session `self`: 409 sessions_busy {busy, title, project, archived, more} names
 * one (namedWorkers); only its own subagents: 409 subagents_busy {busy}. None: nothing.
 */
export async function refuseBusy(Cls: typeof Refusal, agent: Agent, projects: Pick<ProjectStore, "lookupFor">, busy: readonly string[], self: string): Promise<void> {
  if (!busy.length) return;
  const n = await namedWorkers(agent, projects, busy, undefined, self);
  if (n.own) throw refuse(Cls, "subagents_busy", "this session's subagents are working in this folder: stop them first", { status: 409, params: { busy: busy.length } });
  const named = n.named ?? { title: `#${busy[0]}`, project: "?", archived: 0 as const, more: busy.length - 1 };
  throw refuse(Cls, "sessions_busy", `another session working in this folder is busy (${workerText(named)}): stop it first`, { status: 409, params: { busy: n.count || busy.length, ...named } });
}
/** A refusal's English words for it. */
export const workerText = (n: NamedWorker): string => `"${n.title}", project ${n.project}${n.archived ? ", archived" : ""}${n.more ? `, and ${n.more} more` : ""}`;

/** The log's words for reads that failed. */
export const unreadText = (unread: readonly Unread[]): string => {
  const what = unread.map((x) => (x.what === "scan" ? `the sessions not scanned (${x.why})` : `session ${x.id}'s ${x.what} not read (${x.why})`));
  return `${what.slice(0, 5).join("; ")}${what.length > 5 ? `; ${what.length - 5} more` : ""}`;
};
