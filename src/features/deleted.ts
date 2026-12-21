/**
 * The trash and the finishing of deleted sessions (Stage 9.5g1, D449; design .wt/notes/9.5/design-purge.md §9).
 *
 * A delete (src/session-meta.ts deleteSession) hides the session at once (tombstone) and stops what runs in it; its item
 * in `piayn.deleted` (src/deleted-doc.ts) keeps it in the trash for TRASH_DAYS, restorable. Then it is finished — its
 * time up (looked at when the server starts and every hour), "delete for good" (POST /api/trash/<id>/purge), or at once
 * for a delete that skips the trash (a project's, a session that failed to be made, PiP's): the final hooks (its design
 * and Archify folders), its worktree folder (the branch stays), its uploads. Each step is written to
 * the item when it ends, so a server that stops in the middle goes on from there at its next start (#34), as it runs
 * again the delete's own hooks of an item without `stop`. Its rows go at a later start (Stage 9.5g2): once finished
 * (and no live or trashed session reads it through its fork chain) it is in data/purge-plan.json (planRows), which the
 * next start runs before the Harness opens (src/purge.ts startupPurge); syncPurged then takes its item away (Spend keeps
 * its label in `gone`). The sessions deleted before the trash get an `old` item once (backfill).
 *
 * (Stage 12.9b, D662) The worktrees its own commands made (meta.madeWorktrees, src/worktree-track.ts) go with the
 * finishing too, before its own worktree, as that one does (dropMade); a restore keeps them.
 *
 * (Stage 12.1v, D624) Its temporary folder (<root>/.piayn/tmp/<id>, src/session-tmp.ts) goes with the finishing too;
 * a restore keeps it. A start removes the folders of sessions neither live nor in the trash (sweepTmp).
 *
 * Uploads (user decision 2026-12-05): the folder goes unless a session that may still read it — a live one, or one in
 * the trash (a restore brings it back) — has it in its meta.forkedFrom chain (a fork shows its ancestor's attachments):
 * then "kept", looked at again whenever finishing runs. A folder holding anything but plain files stays whole (logged).
 *
 * Routes (a person's: fetch()'s Origin, JSON and size checks apply to the POSTs):
 *   GET  /api/trash                -> {ok, days, items: [{id, title, projectId?, at, expiresAt, state, archived?, by?, link?, restorable}]}
 *   POST /api/trash/<id>/restore   -> {ok, restored: [ids]}; 404 not_in_trash, 409 restore_too_late | restore_parent_deleted | restore_project_gone
 *   POST /api/trash/<id>/purge     -> {ok, purged: [ids]} (finished now, with the sessions deleted with it); 404 not_in_trash
 *   POST /api/trash/purge          -> {ok, purged: [ids]} (every session in the trash)
 *   GET  /api/trash/database, POST /api/trash/database/compact | retry (Stage 9.5g3: Settings > Projects' database line)
 * Each change goes to the open streams as `event: trash` {id, restored | purging}.
 */
import { context, getSession, SessionMeta, type Agent } from "../agent.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { DeletedDoc, type Deleted, type DeletedState, dueOf, finished, haltAt, stepEnded, type StepEnd, TRASH_DAYS, TRASH_MS, trashState } from "../deleted-doc.ts";
import { errLine, maskAll } from "../mask.ts";
import type { Project, ProjectStore } from "../projects.ts";
import { refusalReply, refuse } from "../refusal.ts";
import { AUTO_COMPACT_MAX, BACKUP_DAYS, currentNextSeq, databaseStats, purgeStatus, readLast, requestCompact, retryPurge, writeLast, writePlan } from "../purge.ts";
import { deletedItem, RestoreRefused, restoreSession, runFinalHooks, runStopHooks, setDeleteSettler } from "../session-meta.ts";
import { SpendDoc } from "../spend.ts";
import { worktreeSharers } from "../session-folder.ts";
import { readFileSync, realpathSync } from "node:fs";
import { stubEnv } from "../stub-env.ts";
import { within } from "../fs-browse.ts";
import { POSIX_PATHS } from "../path-flavor.ts";
import type { Uploads } from "../upload.ts";
import { ORPHAN_MIN_AGE_MS, removeSessionTmp, sweepOrphanTmp } from "../session-tmp.ts";
import { removeWorktree } from "../worktrees.ts";
import { branchText, madeBranch } from "../worktree-life.ts";
import { lookRecorded, markMadeGone, type MadeWorktree } from "../worktree-track.ts";
import type { Json, Log, RouteFn, SmallJson } from "./route.ts";

const ID = /^[1-9]\d{0,15}$/;
const FORK_WALK = 64;
const HOUR = 60 * 60 * 1000;
const LIST_MAX = 500;
/** A folder of this computer by its real path (symlinks resolved: macOS's /var is /private/var); itself when it cannot be read. */
const realOf = (p: string): string => { try { return realpathSync.native(p); } catch { return p; } };
/**
 * (Stage 12.9e) A test's failing reads of liveFolders: PIAYN_LIVE_READ_FAIL names a file whose lines (`meta <id>`,
 * `agent <id>`, `scan`) make that read throw while the file is there. Read on a stub server only (stubEnv).
 */
const failingReads = (): Set<string> => {
  const f = stubEnv("PIAYN_LIVE_READ_FAIL");
  if (!f) return new Set();
  try { return new Set(readFileSync(f, "utf8").split("\n").map((x) => x.trim()).filter(Boolean)); } catch { return new Set(); }
};

/** (Stage 12.9d) A session not deleted, the folders it works in and its project's host (liveFolders). */
type LiveFolder = { id: string; host: string | undefined | null; paths: string[] };
/** (Stage 12.9e) A read liveFolders could not do: a session's meta or agent (its cwd), or the scan of them all (id ""). */
type Unread = { id: string; what: "meta" | "agent" | "scan"; why: string };
type LiveFolders = { rows: LiveFolder[]; unread: Unread[] };

export type DeletedDeps = {
  route: RouteFn; json: Json; log: Log; agent: Agent;
  projects: ProjectStore; backends: Backends;
  /** an SSH project's backend once its host is ready (no login question), a local one's always (src/server.ts quietBackend) */
  quietBackend: (p: Project) => ProjectBackend | undefined;
  /** the project's Uploads (src/server.ts uploadsOf) */
  uploadsOf: (p: Project) => Uploads;
  notify: (data: string, event: string) => void;
  /** a restored session's streams may open again (src/server.ts goneIds) */
  revive: (id: string) => void;
  /** run `fn` when an SSH host gets ready (what waited for it is tried again) */
  onHostReady?: (fn: (hostId?: string) => void) => void;
  /** (Stage 9.5g2) the home's data folder (the purge's plan and result, src/purge.ts) and its database */
  dataDir: string;
  dbPath: string;
};

export function registerDeleted(d: DeletedDeps) {
  const h = d.agent.harness;
  const { log } = d;
  const read = async (): Promise<Record<string, Deleted>> => ((await h.snapshot(DeletedDoc, context).catch(() => undefined)) as DeletedState | undefined)?.items ?? {};
  const write = (id: string, fn: (it: Deleted) => void): Promise<void> =>
    h.commit(async (tx: any) => { const doc = await tx.doc(DeletedDoc), it = doc.items[id]; if (it) fn(it); }, context).catch((e: any) => log(`session ${id}: its delete record not written: ${errLine(e)}`));
  // one finishing (or restore) at a time: a restore never meets a half-finished item
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const r = chain.then(fn); chain = r.catch(() => {}); return r; };
  const tell = (body: Record<string, unknown>) => d.notify(JSON.stringify(body), "trash");

  /** The ids whose uploads a session that may still read them has in its fork chain (live, or in the trash). */
  const forkReaders = async (items: Record<string, Deleted>, now: number): Promise<Set<string>> => {
    const metas = new Map<string, any>();
    const metaOf = async (id: string) => { if (!metas.has(id)) metas.set(id, await h.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined)); return metas.get(id); };
    const from = (m: any, id: string): unknown => m?.forkedFrom?.sessionId ?? items[id]?.forkedFrom;
    const out = new Set<string>();
    let cursor: any;
    for (let pages = 0; pages < 100_000; pages++) {
      const c0 = cursor;
      const page: any = await h.commit((tx: any) => tx.scanConversations({}, 200, c0), context);
      for (const c of page.items as any[]) {
        const id = String(c.id), m = await metaOf(id);
        if (!m?.createdAt) continue;
        if (m.deletedAt) { const it = items[id]; if (!it || trashState(it, now) !== "trash") continue; }
        let f = from(m, id);
        for (let i = 0; i < FORK_WALK && typeof f === "string" && ID.test(f) && !out.has(f); i++) { out.add(f); f = from(await metaOf(f), f); }
      }
      if (!page.next) break;
      cursor = page.next;
    }
    return out;
  };

  /**
   * (Stage 12.9d, D662) Every session not deleted, with the folders it works in (its own worktree's, its cwd) and its
   * project's host (undefined: this computer; null: its project not known — compared with any). This computer's folders
   * by their real path (a symlink resolved). One scan of every conversation: a meta and an agent read each.
   * (Stage 12.9e) Never throws: a read that threw is in `unread` (the scan's: id ""), so the caller removes nothing it
   * cannot see is free (fail closed). Not a failure: a meta not there (its `initial`, createdAt 0 — a session being made,
   * src/session-meta.ts createSession, or one whose make failed: forever so), a deleted one, a conversation not there.
   */
  const liveFolders = async (): Promise<LiveFolders> => {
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
          if (!m?.createdAt || m.deletedAt) continue;
          try {
            test("agent", c.id);
            const conv = await h.conversation(c.id, context);
            cwd = conv ? (await conv.agent(context))?.cwd : undefined;
          } catch (e: any) { unread.push({ id: String(c.id), what: "agent", why: errLine(e, 200) }); continue; }
          const paths = [m.worktree?.path, cwd].filter((x): x is string => typeof x === "string" && x.length > 0);
          if (!paths.length) continue;
          let host: string | undefined | null;
          try { host = d.projects.resolveFor({ conversationId: c.id, projectId: d.agent.projectOf(m) || null } as any).host || undefined; } catch { host = null; }
          rows.push({ id: String(c.id), host, paths: host ? paths : paths.map(realOf) });
        }
        if (!page.next) break;
        cursor = page.next;
      }
    } catch (e: any) { unread.push({ id: "", what: "scan", why: errLine(e, 200) }); }
    return { rows, unread };
  };
  /** (Stage 12.9e) The sessions whose made worktrees waited for a read (dropMade): looked at again by the next finish's look again. */
  const waiting = new Set<string>();

  const projectOf = (id: string, it: Deleted): Project | undefined => {
    try { return d.projects.resolveFor({ conversationId: id, projectId: it.projectId || null } as any); } catch { return undefined; }
  };
  /** Its worktree folder: the step's end, or undefined to try again later (the SSH host not ready). */
  const dropWorktree = async (id: string, it: Deleted): Promise<StepEnd | undefined> => {
    const wt = it.worktree!;
    // a linked session its delete did not take still works in it: the folder stays with it
    const left = (await worktreeSharers(d.agent, id, wt.path).catch(() => [])).length;
    if (left) { if (it.wt !== "kept") log(`session ${id}: its worktree ${maskAll(wt.path)} kept: ${left} linked session(s) still work in it`); return "kept"; }
    const p = projectOf(id, it);
    if (!p) { log(`session ${id}: its worktree ${maskAll(wt.path)} left: its project is gone`); return { left: "its project is gone", tries: 3 }; }
    const b = p.host ? d.quietBackend(p) : d.backends.get(p);
    if (!b) return undefined;
    try {
      // (Stage 11.9t, D601) the branch piayn made for it goes too when none of its commits is its own (`br` says)
      const made = madeBranch(wt, id);
      const done = await removeWorktree(b, p.path, { path: wt.path, ...(made ? { made } : {}) });
      const ends = [...done.nested.filter((x) => x.branch).map((x) => ({ name: x.branch!, gone: x.branchGone })), ...(done.branch ? [done.branch] : [])];
      if (ends.length) await write(id, (x) => {
        x.br = {
          ...(ends.some((e) => e.gone) ? { gone: ends.filter((e) => e.gone).map((e) => e.name) } : {}),
          ...(done.branch && !done.branch.gone ? { kept: [{ name: done.branch.name, why: done.branch.why, ...(done.branch.unique !== undefined ? { unique: done.branch.unique } : {}) }] } : {}),
        };
      });
      log(`session ${id}: removed its worktree (${branchText(wt.branch, done)})`);
      return "done";
    } catch (e: any) {
      // (Stage 11.9z, D604) worktrees inside it that would lose work: not tried again — the cleanup sheet shows them
      // (Settings > Projects > Worktrees & branches), where the person sees the loss and decides (design-fix §4.2)
      if (e?.code === "nested_worktrees") {
        log(`session ${id}: its worktree ${maskAll(wt.path)} was not removed: ${errLine(e)}; left for the cleanup sheet`);
        return { left: errLine(e, 300), tries: 3 };
      }
      const tries = (typeof it.wt === "object" ? it.wt.tries ?? 0 : 0) + 1;
      log(`session ${id}: its worktree ${maskAll(wt.path)} was not removed: ${errLine(e)}${tries < 3 ? "; tried again later" : ""}`);
      return { left: errLine(e, 300), tries };
    }
  };
  /**
   * (Stage 12.9b, D662; user decision Q1 2026-12-21) The worktrees its own commands made (meta.madeWorktrees, src/
   * worktree-track.ts), not seen gone: each one removed as piayn's own worktree is (removeWorktree: forced, its
   * uncommitted changes go; inner ones with something to lose keep it all, for the cleanup sheet) and its branch with it
   * when its window made it (`made`, P1: D601's rule — no commit of its own, not checked out) — one it only checked out
   * is not looked at. Left alone (its record marked gone): one that is not the recorded one any more (its admin folder
   * gone, another fingerprint: lookRecorded). Kept (looked at again, as its own worktree's sharers): one a session not
   * deleted still works in (Stage 12.9d: any session on the same host, linked or not — liveFolders). Before its own worktree: one made inside that
   * one goes first. The step's end, or undefined to try again later (the SSH host not ready; (Stage 12.9e) a session's
   * meta or agent, or the scan, not read: none removed this time — any of them may work in one — logged, in `waiting`).
   */
  const dropMade = async (id: string, it: Deleted, folders: () => Promise<LiveFolders>): Promise<StepEnd | undefined> => {
    const r = await dropMadeOnce(id, it, folders);
    if (r === "wait") { waiting.add(id); return undefined; }
    waiting.delete(id);
    return r;
  };
  const dropMadeOnce = async (id: string, it: Deleted, folders: () => Promise<LiveFolders>): Promise<StepEnd | "wait" | undefined> => {
    const meta: any = await h.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
    const recs: MadeWorktree[] = (Array.isArray(meta?.madeWorktrees) ? meta.madeWorktrees : []).filter((x: any) => x && x.gone === undefined && typeof x.path === "string" && typeof x.common === "string" && typeof x.admin === "string");
    if (!recs.length) return "done";
    const p = projectOf(id, it);
    if (!p) { log(`session ${id}: the ${recs.length} worktree(s) it made left: its project is gone`); return { left: "its project is gone", tries: 3 }; }
    const b = p.host ? d.quietBackend(p) : d.backends.get(p);
    if (!b) return undefined;
    // (Stage 12.9d) any session not deleted whose folder is in it, linked or not (one a person opened there), on the same
    // host; this one and the sessions its delete took (deleted too) do not count
    const P = b.path ?? POSIX_PATHS;
    // (Stage 12.9e) fail closed: a read that failed (not this session's own) holds every removal of this time
    const unreadOf = async () => (await folders()).unread.filter((x) => x.id !== id);
    const sharers = async (path: string) => {
      const at = p.host ? path : realOf(path);
      let n = 0;
      for (const f of (await folders()).rows) {
        if (f.id === id || (f.host !== null && f.host !== (p.host || undefined))) continue;
        if (f.paths.some((x) => (p.host ? P.within(x, at) : within(x, at)))) n++;
      }
      return n;
    };
    const done: MadeWorktree[] = [], branchGone: string[] = [], branchKept: { name: string; why: string; unique?: number }[] = [], left: string[] = [];
    let kept = 0, nestedOnly = true, unread: Unread[] = [];
    for (const rec of recs) {
      const look = await lookRecorded(b, !!p.host, rec);
      if ("not" in look) {
        log(`session ${id}: the worktree ${maskAll(rec.path)} it made left alone: ${look.not === "admin_gone" ? "git has no such worktree any more" : "another worktree is there now"}`);
        done.push(rec);
        continue;
      }
      unread = await unreadOf();
      if (unread.length) break;
      const n = await sharers(look.path);
      if (n) { if (it.mw !== "kept") log(`session ${id}: the worktree ${maskAll(look.path)} it made kept: ${n} session(s) still work in it`); kept++; continue; }
      try {
        const r = await removeWorktree(b, p.path, { path: look.path, ...(rec.made ? { made: rec.made } : {}) });
        for (const x of r.nested) if (x.branch && x.branchGone) branchGone.push(x.branch);
        if (r.branch?.gone) branchGone.push(r.branch.name);
        else if (r.branch) branchKept.push({ name: r.branch.name, why: r.branch.why, ...(r.branch.unique !== undefined ? { unique: r.branch.unique } : {}) });
        log(`session ${id}: removed the worktree ${maskAll(look.path)} it made (${rec.branch ? branchText(rec.branch, r) : "detached"})`);
        done.push(rec);
      } catch (e: any) {
        if (e?.code !== "nested_worktrees") nestedOnly = false;
        log(`session ${id}: the worktree ${maskAll(look.path)} it made was not removed: ${errLine(e)}${e?.code === "nested_worktrees" ? "; left for the cleanup sheet" : ""}`);
        left.push(`${maskAll(look.path)}: ${errLine(e, 200)}`);
      }
    }
    if (done.length) await markMadeGone(h, id, done, log);
    if (unread.length) {
      const what = unread.map((x) => (x.what === "scan" ? `the sessions not scanned (${x.why})` : `session ${x.id}'s ${x.what} not read (${x.why})`));
      log(`session ${id}: the worktrees it made wait, none removed: ${what.slice(0, 5).join("; ")}${what.length > 5 ? `; ${what.length - 5} more` : ""}; looked at again at the next finish`);
      return "wait";
    }
    if (branchGone.length || branchKept.length) await write(id, (x) => {
      const was = x.mbr ?? {};
      x.mbr = {
        ...(branchGone.length || was.gone ? { gone: [...(was.gone ?? []), ...branchGone] } : {}),
        ...(branchKept.length || was.kept ? { kept: [...(was.kept ?? []), ...branchKept] } : {}),
      };
    });
    if (kept) return "kept";
    if (!left.length) return "done";
    const tries = nestedOnly ? 3 : (typeof it.mw === "object" ? it.mw.tries ?? 0 : 0) + 1;
    return { left: left.join("; ").slice(0, 300), tries };
  };
  /** Its uploads: the step's end, or undefined to try again later. */
  const dropUploads = async (id: string, it: Deleted, readers: Set<string>): Promise<StepEnd | undefined> => {
    if (it.pip) return "done"; // (PiP's own folder, data/pip/uploads: its delete hook)
    if (readers.has(id)) { if (it.up !== "kept") log(`session ${id}: its uploads kept: a fork still reads them`); return "kept"; }
    const p = projectOf(id, it);
    if (!p) { log(`session ${id}: its uploads left: its project is gone`); return { left: "its project is gone" }; }
    if (p.host && !d.quietBackend(p)) return undefined;
    try {
      const r = await d.uploadsOf(p).removeSession(id);
      if (r === "done") log(`session ${id}: removed its uploads`);
      else log(`session ${id}: its uploads left: ${r.left}`);
      return r;
    } catch (e: any) { log(`session ${id}: its uploads left: ${errLine(e)}`); return { left: errLine(e, 300) }; }
  };

  /**
   * (Stage 12.1v, D624) Its temporary folder (src/session-tmp.ts): no fork reads it, so it goes with the finishing. The
   * step's end ("done" too when there is nothing). (Stage 12.3g, D627) An SSH project's on its host, by its helper (the
   * alias too); its host not ready: undefined — tried again when it is (retryTmp).
   */
  const dropTmp = async (id: string, it: Deleted): Promise<StepEnd | undefined> => {
    if (it.pip) return "done";
    const p = projectOf(id, it);
    // (an SSH project whose host is down does not resolve: not gone — its folder waits for the host)
    if (!p) return it.projectId && d.projects.get(it.projectId)?.host ? undefined : "done";
    let r: StepEnd;
    if (p.host) {
      const b = d.quietBackend(p);
      if (!b) return undefined;
      if (!b.tmp) return "done";
      try { r = await b.tmp.remove(id); } catch (e: any) { log(`session ${id}: its temporary folder on the host left: ${errLine(e)}`); return undefined; }
    } else r = await removeSessionTmp(p.path, id);
    if (r !== "done") log(`session ${id}: its temporary folder left: ${r.left}`);
    return r;
  };
  /** (Stage 12.3g) The finished sessions whose temporary folder waited for their host (dropTmp's undefined). */
  const retryTmp = () => serial(async () => {
    for (const [id, it] of Object.entries(await read())) {
      if (it.final === undefined || it.tmp !== undefined || !finished(it)) continue;
      const r = await dropTmp(id, it);
      if (r) await write(id, (x) => { x.tmp = r; });
    }
  });

  /** Finishes one (inside serial). */
  const finishOne = async (id: string, readers: () => Promise<Set<string>>, folders: () => Promise<LiveFolders>): Promise<void> => {
    let it = (await read())[id];
    if (!it) return;
    if (it.final === undefined) {
      await write(id, (x) => { x.final ??= Date.now(); });
      log(`session ${id}: deleted for good${Date.now() >= it.at + TRASH_MS ? ` (in the trash ${TRASH_DAYS} days)` : ""}`);
      tell({ id, purging: true });
    }
    haltAt("after-final");
    if (it.hooks === undefined) {
      await runFinalHooks(id);
      await write(id, (x) => { x.hooks = Date.now(); });
    }
    haltAt("after-hooks");
    it = (await read())[id];
    if (!it) return;
    if (!stepEnded(it.mw)) {
      const r = await dropMade(id, it, folders);
      if (r) await write(id, (x) => { x.mw = r; });
    }
    if (it.worktree && !it.worktree.shared && !stepEnded(it.wt)) {
      const r = await dropWorktree(id, it);
      if (r) await write(id, (x) => { x.wt = r; });
    }
    if (!stepEnded(it.up, 1)) {
      const r = await dropUploads(id, it, await readers());
      if (r) await write(id, (x) => { x.up = r; });
    }
    if (it.tmp === undefined) { const r = await dropTmp(id, it); if (r) await write(id, (x) => { x.tmp = r; }); }
  };
  /**
   * Finishes `ids` (in order), then looks again at what was kept (a fork or a sharer may be gone now, one of `ids` too);
   * the plan after. (Stage 11.4m, AU2 #3) The fork readers are walked once for `ids` and once after (the look again
   * and the plan): `ids` read with the readers as they were before (one of them finished meanwhile still counts —
   * kept, then looked at again), not walked again for each (a project's or the trash's N sessions: 2N whole scans).
   */
  const finishMany = async (ids: string[]): Promise<void> => {
    let cache: Set<string> | undefined;
    const readers = async () => (cache ??= await forkReaders(await read(), Date.now()));
    // (Stage 12.9d) the sessions' folders: scanned once for `ids`, once for the look again, only when a made one is looked at
    let seen: LiveFolders | undefined;
    const folders = async () => (seen ??= await liveFolders());
    for (const id of ids) await finishOne(id, readers, folders);
    cache = undefined;
    seen = undefined;
    for (const [id, it] of Object.entries(await read())) {
      // (Stage 12.9e) and the made worktrees that waited for a read (dropMade's `waiting`; after a restart: dueOf's)
      if (it.final !== undefined && (it.wt === "kept" || it.mw === "kept" || it.up === "kept" || waiting.has(id))) await finishOne(id, readers, folders);
    }
    await planRows(readers);
  };
  /**
   * (Stage 9.5g2) data/purge-plan.json: the finished sessions whose rows the next start removes (src/purge.ts) — not
   * one a live or trashed session reads through its fork chain (the SQL checks pi-durable's own links again).
   */
  const planRows = async (readers = async () => forkReaders(await read(), Date.now())): Promise<void> => {
    try {
      const items = await read();
      const ready = Object.entries(items).filter(([, it]) => finished(it) && it.rows !== "purged");
      const held = ready.length ? await readers() : new Set<string>();
      const sessions: Record<string, number[]> = {};
      for (const [id] of ready) if (!held.has(id)) sessions[id] = [Number(id)];
      writePlan(d.dataDir, sessions, Object.keys(sessions).length ? await currentNextSeq(d.dbPath) : 0);
    } catch (e: any) { log(`purge: its plan was not written: ${errLine(e)}`); }
  };
  /** Its time up, or begun and not done: finished now. */
  const finishDue = () => serial(async () => finishMany(dueOf(await read(), Date.now())));

  /** The session and those deleted with it (`by`, all the way down) that are still in `items`. */
  const withChildren = (items: Record<string, Deleted>, id: string, pick: (it: Deleted) => boolean): string[] => {
    const out = [id];
    for (let i = 0; i < out.length && out.length < 10_000; i++) for (const [cid, c] of Object.entries(items)) if (c.by === out[i] && !out.includes(cid) && pick(c)) out.push(cid);
    return out;
  };
  /** "Delete for good": `ids` and what was deleted with them, finished now. */
  const purgeNow = (only?: string) => serial(async () => {
    const items = await read(), now = Date.now();
    if (only !== undefined && !items[only]) throw refuse(RestoreRefused, "not_in_trash", "the session is not in the trash");
    const ids = only !== undefined ? withChildren(items, only, () => true) : Object.keys(items).filter((id) => trashState(items[id]!, now) === "trash");
    await finishMany(ids);
    return ids;
  });

  const restoreOne = async (id: string): Promise<void> => {
    const it = (await read())[id];
    if (!it) throw refuse(RestoreRefused, "not_in_trash", "the session is not in the trash");
    const late = (x: Deleted) => { if (trashState(x, Date.now()) !== "trash") throw refuse(RestoreRefused, "restore_too_late", "the session is being deleted for good; it cannot be restored"); };
    late(it);
    if (it.link) {
      const pm: any = await h.snapshot(SessionMeta, Number(it.link) as any, context).catch(() => undefined);
      if (!pm?.createdAt || pm.deletedAt) throw refuse(RestoreRefused, "restore_parent_deleted", `the session it belongs to (${it.link}) is deleted; restore that one`);
    }
    if (it.projectId && !d.projects.get(it.projectId)) throw refuse(RestoreRefused, "restore_project_gone", "its project is no longer in the list");
    const conv = await h.conversation(Number(id) as any, context).catch(() => undefined);
    if (!conv) throw refuse(RestoreRefused, "not_in_trash", "the session is not in the trash");
    await restoreSession(conv, late);
    d.revive(id);
    log(`session ${id} restored from the trash`);
  };
  /** Restores `id`, then the sessions deleted with it (`by`) still in the trash. */
  const restore = (id: string) => serial(async () => {
    await restoreOne(id);
    const done = [id];
    const now = Date.now(), items = await read();
    for (const cid of withChildren(items, id, (c) => trashState(c, now) === "trash").slice(1)) {
      try { await restoreOne(cid); done.push(cid); } catch (e: any) { log(`session ${cid} (deleted with ${id}) not restored: ${errLine(e)}`); }
    }
    for (const x of done) tell({ id: x, restored: true });
    return done;
  });

  /**
   * (Stage 9.5g2) Once at the start, after the Harness opened: what the start's purge (src/purge.ts startupPurge) did —
   * the purged sessions' items go (their labels into Spend's `gone`, while Spend counts them), the kept ones say so.
   */
  const syncPurged = async (): Promise<void> => {
    const last = readLast(d.dataDir);
    if (!last || last.synced) return;
    try {
      await h.commit(async (tx: any) => {
        const doc = await tx.doc(DeletedDoc), spend = await tx.doc(SpendDoc);
        for (const id of last.purged) {
          const it: Deleted | undefined = doc.items[id];
          if (!it) continue;
          // (set, then read back through the doc: a write into the value `??=` returns would not be recorded)
          if (spend.counted?.[id]) { if (!spend.gone) spend.gone = {}; spend.gone[id] = { ...it.spend }; }
          delete doc.items[id];
        }
        for (const id of last.kept) { const it = doc.items[id]; if (it && it.rows !== "kept") it.rows = "kept"; }
        for (const id of Object.keys(spend.gone ?? {})) if (!spend.counted?.[id]) delete spend.gone[id];
      }, context);
      writeLast(d.dataDir, { ...last, synced: true });
    } catch (e: any) { log(`purge: its result was not taken in: ${errLine(e)}; tried again at the next start`); }
  };
  /**
   * (Stage 9.5g2) Once: the sessions deleted before the trash (a tombstone without an item) get one, `old` (not
   * restorable; their hooks and worktree went at their delete): their uploads and rows go as any other's.
   */
  const backfill = async (): Promise<void> => {
    const st = (await h.snapshot(DeletedDoc, context).catch(() => undefined)) as DeletedState | undefined;
    if (st?.backfilled) return;
    const items = st?.items ?? {}, found: Record<string, Deleted> = {};
    let cursor: any;
    for (let pages = 0; pages < 100_000; pages++) {
      const c0 = cursor;
      const page: any = await h.commit((tx: any) => tx.scanConversations({}, 200, c0), context);
      for (const c of page.items as any[]) {
        const id = String(c.id);
        if (items[id]) continue;
        const m: any = await h.snapshot(SessionMeta, c.id, context).catch(() => undefined);
        if (!m?.createdAt || !m.deletedAt) continue;
        const at = Number(m.deletedAt) || Date.now();
        found[id] = { ...deletedItem(m, at, false, undefined), old: true, stop: at, hooks: at, wt: "done" };
      }
      if (!page.next) break;
      cursor = page.next;
    }
    await h.commit(async (tx: any) => {
      const doc = await tx.doc(DeletedDoc);
      for (const [id, it] of Object.entries(found)) doc.items[id] ??= it;
      doc.backfilled = Date.now();
    }, context);
    if (Object.keys(found).length) log(`trash: ${Object.keys(found).length} session(s) deleted before the trash added (their rows and uploads go)`);
  };

  /** At the start (after the Harness opened and its runs resumed): a delete cut short goes on, then what is due. */
  const resume = async (): Promise<void> => {
    await backfill().catch((e: any) => log(`trash: the earlier deletes were not added: ${errLine(e)}`));
    const items = await read();
    for (const [id, it] of Object.entries(items)) {
      if (it.stop !== undefined) continue;
      log(`session ${id}: its delete was cut short; it goes on`);
      const conv = await h.conversation(Number(id) as any, context).catch(() => undefined);
      await conv?.abort(context).catch(() => {});
      await runStopHooks(id);
      await write(id, (x) => { x.stop ??= Date.now(); });
    }
    await finishDue();
    await sweepTmp().catch((e: any) => log(`temporary folders: ${errLine(e)}`));
  };
  /**
   * (Stage 12.1v, D624) At the start, after the finishing: in every local project, the temporary folders of sessions
   * neither live nor in the trash (src/session-tmp.ts sweepOrphanTmp: one log line; what fails is tried at the next start).
   */
  const sweepTmp = async (): Promise<void> => {
    const roots = d.projects.list().filter((p) => !p.host).map((p) => p.path);
    await sweepOrphanTmp(roots, await keepTmp(), { log });
  };
  /** Whether a session's temporary folder stays at a sweep: the session is live or in the trash. */
  const keepTmp = async () => {
    const items = await read(), now = Date.now();
    return async (id: string) => {
      const m: any = await h.snapshot(SessionMeta, Number(id) as any, context).catch(() => undefined);
      if (m?.createdAt && !m.deletedAt) return true;
      const it = items[id];
      return !!it && trashState(it, now) === "trash";
    };
  };
  /**
   * (Stage 12.3g, D627) The first time a host is ready in this run (for each of its projects: one added later, at the
   * next time): the start's sweep on it — in each of its projects
   * the folders of sessions neither live nor in the trash, unchanged for ORPHAN_MIN_AGE_MS, and the host's dangling
   * aliases (its helper: src/session-tmp.ts hostTmp). One log line; what fails is tried at the next run.
   */
  const sweptProjects = new Set<string>();
  const sweepHostTmp = async (hostId: string): Promise<void> => {
    const todo = d.projects.listAll().filter((x) => x.host === hostId && !sweptProjects.has(x.id));
    if (!todo.length) return;
    const keep = await keepTmp(), now = Date.now();
    let gone = 0, failed = 0, links = 0, pruned = false;
    for (const p of todo) {
      const b = d.quietBackend(p);
      if (!b?.tmp) continue;
      sweptProjects.add(p.id);
      try {
        for (const f of (await b.tmp.list()).folders) {
          if (f.newest === null || now - f.newest < ORPHAN_MIN_AGE_MS || await keep(f.id).catch(() => true)) continue;
          if ((await b.tmp.remove(f.id)) === "done") gone++; else failed++;
        }
        if (!pruned) { links = await b.tmp.prune(); pruned = true; }
      } catch (e: any) { failed++; log(`temporary folders on the host of project ${p.id}: ${errLine(e)}`); }
    }
    if (gone || failed || links) log(`temporary folders of sessions that are gone, on host ${hostId}: ${gone} removed${failed ? `, ${failed} left (tried again at the next start)` : ""}${links ? `, ${links} dangling short aliases removed` : ""}`);
  };

  // a delete that skips the trash is finished as part of it, with what its delete took along (a project's session's
  // subagents); a project's sessions all at once (src/session-meta.ts settleDeleted)
  setDeleteSettler((ids) => serial(async () => { const items = await read(); await finishMany([...new Set(ids.flatMap((id) => withChildren(items, id, () => true)))]); }));
  const timer = setInterval(() => { void finishDue().catch((e) => log(`trash: ${errLine(e)}`)); }, HOUR);
  (timer as any).unref?.();
  h.subscribeClose?.(() => { clearInterval(timer); setDeleteSettler(undefined); });
  d.onHostReady?.((hostId) => {
    void finishDue().then(() => retryTmp()).then(() => (hostId ? sweepHostTmp(hostId) : undefined)).catch((e: any) => log(`trash: ${errLine(e)}`));
  });

  /**
   * (Stage 9.5g3) Settings > Projects' database line: GET /api/trash/database -> {ok, db?: {fileBytes, freeBytes,
   * availableBytes?, needBytes, large}, waiting, failed, compactAsked, last?, backup?, autoMax, backupDays}; POST
   * …/compact (a VACUUM at the next start, whatever the size) -> {ok}; POST …/retry (a purge that took the server down,
   * tried again at the next start) -> {ok, retried}.
   */
  const database = async (method: string, rest: string[], smallJson: SmallJson): Promise<Response> => {
    if (rest.length === 0) {
      if (method !== "GET") return d.json(405, { error: "method not allowed" });
      const db = await databaseStats(d.dbPath).catch((e: any) => { log(`purge: the database could not be looked at: ${errLine(e)}`); return undefined; });
      return d.json(200, { ok: true, ...(db ? { db } : {}), ...purgeStatus(d.dataDir), autoMax: AUTO_COMPACT_MAX, backupDays: BACKUP_DAYS });
    }
    if (method !== "POST") return d.json(405, { error: "method not allowed" });
    const { error } = await smallJson(1024);
    if (error) return error;
    if (rest.length === 1 && rest[0] === "compact") { requestCompact(d.dataDir); log("purge: the database is compacted at the next start (asked in Settings)"); return d.json(200, { ok: true }); }
    if (rest.length === 1 && rest[0] === "retry") { const retried = retryPurge(d.dataDir); if (retried) log("purge: tried again at the next start (asked in Settings)"); return d.json(200, { ok: true, retried }); }
    return d.json(404, { error: "not found" });
  };

  const refused = (e: unknown) => {
    if (e instanceof RestoreRefused) return d.json(...refusalReply(e));
    throw e;
  };
  d.route("/api/trash", { tree: true }, async ({ req, url, smallJson }) => {
    const parts = url.pathname.split("/").slice(3); // after /api/trash
    if (parts.length === 0) {
      if (req.method !== "GET") return d.json(405, { error: "method not allowed" });
      const items = await read(), now = Date.now();
      const rows = Object.entries(items).sort((a, b) => b[1].at - a[1].at).slice(0, LIST_MAX).map(([id, it]) => {
        const state = trashState(it, now);
        return {
          id, title: maskAll(it.spend?.t || "") || "(untitled)", ...(it.projectId ? { projectId: it.projectId } : {}),
          at: it.at, expiresAt: it.at + TRASH_MS, state,
          ...(it.archived ? { archived: true } : {}), ...(it.by ? { by: it.by } : {}), ...(it.link ? { link: it.link } : {}), ...(it.old ? { old: true } : {}),
          restorable: state === "trash",
        };
      });
      return d.json(200, { ok: true, days: TRASH_DAYS, items: rows });
    }
    if (parts[0] === "database") return database(req.method, parts.slice(1), smallJson);
    if (req.method !== "POST") return d.json(405, { error: "method not allowed" });
    const { error } = await smallJson(1024);
    if (error) return error;
    try {
      if (parts.length === 1 && parts[0] === "purge") return d.json(200, { ok: true, purged: await purgeNow() });
      if (parts.length === 2 && ID.test(parts[0]!) && parts[1] === "restore") {
        const restored = await restore(parts[0]!);
        return d.json(200, { ok: true, restored });
      }
      if (parts.length === 2 && ID.test(parts[0]!) && parts[1] === "purge") return d.json(200, { ok: true, purged: await purgeNow(parts[0]!) });
      return d.json(404, { error: "not found" });
    } catch (e) { return refused(e); }
  });

  return { resume, finishDue, restore, purgeNow, items: read, syncPurged, planRows };
}
