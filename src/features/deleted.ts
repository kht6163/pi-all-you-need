/**
 * The trash and the finishing of deleted sessions (Stage 9.5g1, D449; design .wt/notes/9.5/design-purge.md §9).
 *
 * A delete (src/session-meta.ts deleteSession) hides the session at once (tombstone) and stops what runs in it; its item
 * in `piayn.deleted` (src/deleted-doc.ts) keeps it in the trash for TRASH_DAYS, restorable. Then it is finished — its
 * time up (looked at when the server starts and every hour), "delete for good" (POST /api/trash/<id>/purge), or at once
 * for a delete that skips the trash (a project's, a session that failed to be made, PiP's): the final hooks (its design
 * and Archify folders), its worktree folder (with its uncommitted changes; the branch piayn made for it too when it has
 * no commit of its own, D601), its uploads. Each step is written to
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
 *   GET  /api/trash                -> {ok, days, items: [{id, title, projectId?, at, expiresAt, state, archived?, by?, link?, restorable, worktree?}]}
 *     (Stage 13.2k) worktree {left?: [why]}: its own not removed yet, or one it made that stayed; `left`: why it was not
 *     removed (LeftWhy: never git's words or a path)
 *   POST /api/trash/<id>/restore   -> {ok, restored: [ids]}; 404 not_in_trash, 409 restore_too_late | restore_parent_deleted | restore_project_gone
 *   POST /api/trash/<id>/purge     -> {ok, purged: [ids], left?: [why]} (finished now, with the sessions deleted with it;
 *     left: a worktree of theirs was not removed); 404 not_in_trash
 *   POST /api/trash/purge          -> {ok, purged: [ids], left?} (every session in the trash)
 *   GET  /api/trash/database, POST /api/trash/database/compact | retry (Stage 9.5g3: Settings > Projects' database line)
 * Each change goes to the open streams as `event: trash` {id, restored | purging}.
 */
import { context, getSession, SessionMeta, type Agent } from "../agent.ts";
import type { Backends, ProjectBackend } from "../backend.ts";
import { DeletedDoc, type Deleted, type DeletedState, dueOf, finished, haltAt, type LeftWhy, stepEnded, type StepEnd, stepKept, TRASH_DAYS, TRASH_MS, trashState } from "../deleted-doc.ts";
import { errLine, maskAll } from "../mask.ts";
import type { Project, ProjectStore } from "../projects.ts";
import { refusalReply, refuse } from "../refusal.ts";
import { AUTO_COMPACT_MAX, BACKUP_DAYS, currentNextSeq, databaseStats, purgeStatus, readLast, requestCompact, retryPurge, writeLast, writePlan } from "../purge.ts";
import { deletedItem, RestoreRefused, restoreSession, runFinalHooks, runStopHooks, setDeleteSettler } from "../session-meta.ts";
import { SpendDoc } from "../spend.ts";
import { failingRead, keptFolders, liveFolders, type LiveFolders, placeIn, realOf, type Unread, unreadText, workersIn } from "../live-folders.ts";
import { within } from "../fs-browse.ts";
import { type PathFlavor, POSIX_PATHS } from "../path-flavor.ts";
import type { Uploads } from "../upload.ts";
import { ORPHAN_MIN_AGE_MS, removeSessionTmp, sweepOrphanTmp } from "../session-tmp.ts";
import { removeWorktree } from "../worktrees.ts";
import { branchText, depth, keptText, madeBranch } from "../worktree-life.ts";
import { lookRecorded, markMadeGone, type MadeWorktree } from "../worktree-track.ts";
import type { Json, Log, RouteFn, SmallJson } from "./route.ts";

const ID = /^[1-9]\d{0,15}$/;
const FORK_WALK = 64;
const HOUR = 60 * 60 * 1000;
const LIST_MAX = 500;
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
  // (Stage 13.2b: a read that failed throws, it is not an empty trash: a session in it would count as gone)
  const read = async (): Promise<Record<string, Deleted>> => ((await h.snapshot(DeletedDoc, context)) as DeletedState | undefined)?.items ?? {};
  const write = (id: string, fn: (it: Deleted) => void): Promise<void> =>
    h.commit(async (tx: any) => { const doc = await tx.doc(DeletedDoc), it = doc.items[id]; if (it) fn(it); }, context).catch((e: any) => log(`session ${id}: its delete record not written: ${errLine(e)}`));
  // one finishing (or restore) at a time: a restore never meets a half-finished item
  let chain: Promise<unknown> = Promise.resolve();
  const serial = <T>(fn: () => Promise<T>): Promise<T> => { const r = chain.then(fn); chain = r.catch(() => {}); return r; };
  const tell = (body: Record<string, unknown>) => d.notify(JSON.stringify(body), "trash");

  /**
   * The ids whose uploads a session that may still read them has in its fork chain (live, or in the trash): `reads`.
   * (Stage 13.2b) A meta not read is not "no session" (the uploads a live fork shows would go). (Stage 13.3b) It holds what
   * it may read, not everything (before: nothing went, in any project, while one could not be read): its trash item says
   * its source, or pi-durable's own fork parent is it; with neither it may be a resend of a first message (a source, no
   * parent: src/fork.ts branchSession) — any older session's: every id under `below` waits (ids only grow).
   */
  type Readers = { reads: Set<string>; below: number };
  const forkReaders = async (items: Record<string, Deleted>, now: number): Promise<Readers> => {
    const metas = new Map<string, any>(), parents = new Map<string, string>();
    let below = 0, why = "";
    const unread: string[] = [];
    const metaOf = async (id: string) => {
      if (!metas.has(id)) metas.set(id, await h.snapshot(SessionMeta, Number(id) as any, context).catch((e: any) => { unread.push(id); why ||= errLine(e, 200); return null; }));
      return metas.get(id);
    };
    const from = (m: any, id: string): unknown => {
      const f = m?.forkedFrom?.sessionId ?? items[id]?.forkedFrom ?? (m === null ? parents.get(id) : undefined);
      if (f === undefined && m === null && !items[id]) below = Math.max(below, Number(id));
      return f;
    };
    const out = new Set<string>(), found: string[] = [];
    let cursor: any;
    for (let pages = 0; pages < 100_000; pages++) {
      const c0 = cursor;
      const page: any = await h.commit((tx: any) => tx.scanConversations({}, 200, c0), context);
      for (const c of page.items as any[]) {
        const id = String(c.id), m = await metaOf(id), it = items[id];
        if (c.parent) parents.set(id, String(c.parent.conversationId));
        if (m === null ? it && trashState(it, now) !== "trash" : !m?.createdAt || (m.deletedAt && (!it || trashState(it, now) !== "trash"))) continue;
        found.push(id);
      }
      if (!page.next) break;
      cursor = page.next;
    }
    for (const id of found) {
      let f = from(await metaOf(id), id);
      for (let i = 0; i < FORK_WALK && typeof f === "string" && ID.test(f) && !out.has(f); i++) { out.add(f); f = from(await metaOf(f), f); }
    }
    if (unread.length) log(`trash: session(s) ${unread.slice(0, 5).join(", ")}${unread.length > 5 ? ` and ${unread.length - 5} more` : ""} not read (${why}): the uploads and rows of what they were forked from${below ? `, and of every session before ${below},` : ""} stay; looked at again at the next finish`);
    return { reads: out, below };
  };
  /** Whether a session may still read `id` (undefined: not known). */
  const readBy = (r: Readers | null, id: string): boolean | undefined => (!r ? undefined : r.reads.has(id) ? true : Number(id) < r.below ? undefined : false);

  /**
   * (Stage 12.9e) The sessions whose made worktrees (Stage 12.9f: or own worktree) waited for a read (dropMade,
   * dropWorktree): looked at again by the next finish's look again (after a restart: dueOf's, the step not written).
   * (Stage 13.2k) With why its worktree waits (null: its uploads only).
   */
  const waiting = new Map<string, LeftWhy | null>();
  /** The made worktrees that stayed this time, for its own worktree's step (dropWorktree's `helds`). */
  type Held = { end: "kept" | "wait"; paths: string[] | null; left?: LeftWhy; host?: string };
  /** (Stage 13.2b) Each session's at its last look: they hold the own worktree of another they are inside, too (a parent's). */
  const heldBy = new Map<string, Held>();
  /** Whether folder `x` is `outer` or in it (this computer's by their real paths). */
  const insideOf = (host: string | undefined, P: PathFlavor, x: string, outer: string) => (host ? P.within(x, outer) : within(realOf(x), realOf(outer)));

  /**
   * Its project; undefined: gone. (Stage 13.3b) "away": in the list but not usable now (its SSH host failed or waits for
   * its next try, its folder is not there, the list not read): its steps wait, not written (before: taken for gone, given
   * up for good).
   */
  const projectOf = (id: string, it: Deleted): Project | "away" | undefined => {
    try { return d.projects.resolveFor({ conversationId: id, projectId: it.projectId || null } as any); } catch { return it.projectId && d.projects.mayHold(it.projectId) ? "away" : undefined; }
  };
  /**
   * (Stage 13.3a, D674) Whether its worktree `path` is a project's folder or holds one, on its host: one in the list, or one
   * taken off it since the session was deleted. It is the person's now, and that project's window says its folder stays: the
   * finish lets go of it for good (before: removed, forced, once the sessions there were gone — in the very request that
   * deleted the project).
   */
  const holdsProject = async (it: Deleted, path: string, host: string | undefined, P: PathFlavor): Promise<boolean> => {
    const removed = ((await h.snapshot(DeletedDoc, context)) as DeletedState | undefined)?.removed ?? [];
    return !!placeIn([...d.projects.listAll(), ...removed.filter((x) => x.at >= it.at)], path, { ...(host ? { host } : {}), P });
  };
  /**
   * (Stage 13.2k) Why worktrees of a session deleted for good were not removed (its own, those it made); none: all are
   * gone, or its finishing has not come to them yet.
   */
  const leftOf = (id: string, it: Deleted): LeftWhy[] => {
    if (it.final === undefined) return [];
    const own = !!it.worktree && !it.worktree.shared, out = new Set<LeftWhy>();
    for (const x of [it.mw, own ? it.wt : undefined]) {
      if (stepKept(x)) out.add("in_use");
      if (typeof x === "object") out.add(x.why ?? "failed");
    }
    const why = waiting.get(id);
    if (why) out.add(why);
    // (a step not written that waits for no read: the host's; heldBy: it has some it made)
    else if ((own && it.wt === undefined) || (it.mw === undefined && heldBy.has(id))) {
      const p = projectOf(id, it), at = p === "away" ? d.projects.get(it.projectId!) : p;
      if (at?.host && !d.quietBackend(at)) out.add("offline");
      else if (!p || p === "away") out.add("no_project");
    }
    return [...out];
  };
  /**
   * Its worktree folder: the step's end, "wait" (not written: looked at again) or undefined to try again later (the SSH
   * host not ready). (Stage 12.9f, D663) Kept while any session not deleted works in it — linked or not, of any project
   * (one a person opened in that folder), on the same host (src/live-folders.ts workersIn; before: its linked sessions
   * only, src/session-folder.ts worktreeSharers); "wait" while one cannot be read (fail closed). Kept or waiting too
   * when a worktree its commands made inside it stayed this time (`helds`: their folders; null: not known — all; Stage
   * 12.9g: `left`, one whose removal failed — it waits, as the made one is tried again), or (Stage 13.2b) one another
   * deleted session made there (a subagent's) that is still to be removed.
   */
  const dropWorktree = async (id: string, it: Deleted, folders: () => Promise<LiveFolders>, helds: Held[]): Promise<StepEnd | { wait: LeftWhy } | undefined> => {
    const wt = it.worktree!;
    const p = projectOf(id, it);
    if (p === "away") return undefined;
    if (!p) { log(`session ${id}: its worktree ${maskAll(wt.path)} left: its project is gone`); return { left: "its project is gone", tries: 3, why: "no_project" }; }
    const b = p.host ? d.quietBackend(p) : d.backends.get(p);
    if (!b) return undefined;
    const P = b.path ?? POSIX_PATHS;
    if (await holdsProject(it, wt.path, p.host, P)) { log(`session ${id}: its worktree ${maskAll(wt.path)} left where it is: a project's folder`); return { left: "a project's folder", tries: 3, why: "project" }; }
    const holds = helds.filter((x) => x.paths === null || (x.host === (p.host || undefined) && x.paths.some((y) => insideOf(p.host, P, y, wt.path))));
    const held = holds.find((x) => x.end === "wait") ?? holds[0];
    if (held) {
      if (held.end === "wait") { log(`session ${id}: its worktree ${maskAll(wt.path)} waits: a worktree it made inside it ${held.left ? "was not removed" : "waits"}; looked at again at the next finish`); return { wait: held.left ?? "unread" }; }
      if (it.wt !== "kept") log(`session ${id}: its worktree ${maskAll(wt.path)} kept: a worktree it made inside it is kept`);
      return "kept";
    }
    // a session its delete did not take still works in it (any, on the same host): the folder stays with it
    const w = workersIn(await folders(), wt.path, { host: p.host, P, except: id });
    if (w.unread.length) { log(`session ${id}: its worktree ${maskAll(wt.path)} waits, not removed: ${unreadText(w.unread)}; looked at again at the next finish`); return { wait: "unread" }; }
    if (w.ids.length) { if (it.wt !== "kept") log(`session ${id}: its worktree ${maskAll(wt.path)} kept: ${w.ids.length} session(s) still work in it`); return "kept"; }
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
      log(`session ${id}: removed its worktree (${branchText(wt.branch, done)}${keptText(done.kept)})`);
      return "done";
    } catch (e: any) {
      // (Stage 11.9z, D604) worktrees inside it that would lose work: not tried again — the cleanup sheet shows them
      // (Settings > Projects > Worktrees & branches), where the person sees the loss and decides (design-fix §4.2)
      if (e?.code === "nested_worktrees") {
        log(`session ${id}: its worktree ${maskAll(wt.path)} was not removed: ${errLine(e)}; left for the cleanup sheet`);
        return { left: errLine(e, 300), tries: 3, why: "nested" };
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
   * meta or agent, or the scan, not read: none removed this time — any of them may work in one — logged, "wait": in
   * `waiting`; Stage 12.9f: its own meta not read too). `held`: the folders of the ones kept or waiting (null: not known),
   * which its own worktree's step keeps or waits for when they are inside it (Stage 12.9f, D663); (Stage 12.9g) with a
   * `left` end, the folders whose removal failed (its own waits for them: removed with it, they were not looked at).
   * (Stage 13.2a) Some kept and some not removed: `left` with `kept`, so the failure is not hidden behind the kept one.
   * (Stage 13.2b) The deepest first (one inside another it made); one holding a folder whose removal failed stays too.
   * (Stage 13.2v) One whose git record was not read (its host lost for a moment) is not gone: its record stays, "wait".
   */
  const dropMade = async (id: string, it: Deleted, folders: () => Promise<LiveFolders>): Promise<{ end: StepEnd | "wait" | undefined; held: string[] | null }> => {
    // (Stage 12.9f, D663) its own meta not read: not "done" (its records would be lost with its rows) — it waits
    let meta: any;
    try { failingRead("own", id); meta = await h.snapshot(SessionMeta, Number(id) as any, context); } catch (e: any) {
      log(`session ${id}: the worktrees it made wait: its meta not read (${errLine(e, 200)}); looked at again at the next finish`);
      return { end: "wait", held: null };
    }
    const recs: MadeWorktree[] = (Array.isArray(meta?.madeWorktrees) ? meta.madeWorktrees : []).filter((x: any) => x && x.gone === undefined && typeof x.path === "string" && typeof x.common === "string" && typeof x.admin === "string");
    if (!recs.length) return { end: "done", held: [] };
    const p = projectOf(id, it);
    if (p === "away") return { end: undefined, held: null };
    if (!p) { log(`session ${id}: the ${recs.length} worktree(s) it made left: its project is gone`); return { end: { left: "its project is gone", tries: 3, why: "no_project" }, held: [] }; }
    const b = p.host ? d.quietBackend(p) : d.backends.get(p);
    if (!b) return { end: undefined, held: null };
    // (Stage 12.9d) any session not deleted whose folder is in it, linked or not (one a person opened there), on the same
    // host; this one and the sessions its delete took (deleted too) do not count (Stage 12.9f: src/live-folders.ts)
    const P = b.path ?? POSIX_PATHS;
    recs.sort((x, y) => depth(P, y.path) - depth(P, x.path));
    const done: MadeWorktree[] = [], branchGone: string[] = [], branchKept: { name: string; why: string; unique?: number }[] = [], left: string[] = [], failed: string[] = [];
    let nestedOnly = true, theirs = 0, unread: Unread[] = [], waits = false;
    const held: string[] = [];
    for (const [i, rec] of recs.entries()) {
      const look = await lookRecorded(b, !!p.host, rec);
      if ("not" in look) {
        log(`session ${id}: the worktree ${maskAll(rec.path)} it made left alone: ${look.not === "admin_gone" ? "git has no such worktree any more" : "another worktree is there now"}`);
        done.push(rec);
        continue;
      }
      if ("unread" in look) {
        log(`session ${id}: the worktree ${maskAll(rec.path)} it made waits: its git record not read (${look.unread}); looked at again at the next finish`);
        waits = true;
        failed.push(rec.path);
        continue;
      }
      if (await holdsProject(it, look.path, p.host, P)) {
        log(`session ${id}: the worktree ${maskAll(look.path)} it made left where it is: a project's folder`);
        left.push(`${maskAll(look.path)}: a project's folder`);
        theirs++;
        continue;
      }
      // (Stage 12.9e) fail closed: a read that failed (not this session's own) holds every removal of this time
      const w = workersIn(await folders(), look.path, { host: p.host, P, except: id });
      unread = w.unread;
      if (unread.length) { held.push(...recs.slice(i).map((x) => x.path)); break; }
      if (w.ids.length) { if (!stepKept(it.mw)) log(`session ${id}: the worktree ${maskAll(look.path)} it made kept: ${w.ids.length} session(s) still work in it`); held.push(look.path); continue; }
      if (failed.some((x) => insideOf(p.host, P, x, look.path))) {
        log(`session ${id}: the worktree ${maskAll(look.path)} it made not removed: one it made inside it was not`);
        failed.push(look.path);
        continue;
      }
      try {
        failingRead("remove", id); // (Stage 12.9g: a test's removal that fails, nothing touched)
        const r = await removeWorktree(b, p.path, { path: look.path, ...(rec.made ? { made: rec.made } : {}) });
        for (const x of r.nested) if (x.branch && x.branchGone) branchGone.push(x.branch);
        if (r.branch?.gone) branchGone.push(r.branch.name);
        else if (r.branch) branchKept.push({ name: r.branch.name, why: r.branch.why, ...(r.branch.unique !== undefined ? { unique: r.branch.unique } : {}) });
        log(`session ${id}: removed the worktree ${maskAll(look.path)} it made (${rec.branch ? branchText(rec.branch, r) : "detached"}${keptText(r.kept)})`);
        done.push(rec);
      } catch (e: any) {
        if (e?.code !== "nested_worktrees") nestedOnly = false;
        log(`session ${id}: the worktree ${maskAll(look.path)} it made was not removed: ${errLine(e)}${e?.code === "nested_worktrees" ? "; left for the cleanup sheet" : ""}`);
        left.push(`${maskAll(look.path)}: ${errLine(e, 200)}`);
        failed.push(look.path);
      }
    }
    if (done.length) await markMadeGone(h, id, done, log);
    if (unread.length) {
      log(`session ${id}: the worktrees it made wait, none removed: ${unreadText(unread)}; looked at again at the next finish`);
      return { end: "wait", held: [...held, ...failed] };
    }
    if (branchGone.length || branchKept.length) await write(id, (x) => {
      const was = x.mbr ?? {};
      x.mbr = {
        ...(branchGone.length || was.gone ? { gone: [...(was.gone ?? []), ...branchGone] } : {}),
        ...(branchKept.length || was.kept ? { kept: [...(was.kept ?? []), ...branchKept] } : {}),
      };
    });
    if (waits) return { end: "wait", held: [...held, ...failed] };
    if (!left.length) return { end: held.length ? "kept" : "done", held };
    const tries = nestedOnly ? 3 : (typeof it.mw === "object" ? it.mw.tries ?? 0 : 0) + 1;
    return { end: { left: left.join("; ").slice(0, 300), tries, ...(held.length ? { kept: true as const } : {}), ...(nestedOnly ? { why: left.length > theirs ? "nested" as const : "project" as const } : {}) }, held: [...held, ...failed] };
  };
  /** Its uploads: the step's end, or undefined to try again later (`read`: whether a session may still read them; undefined: not known). */
  const dropUploads = async (id: string, it: Deleted, read: boolean | undefined): Promise<StepEnd | undefined> => {
    if (it.pip) return "done"; // (PiP's own folder, data/pip/uploads: its delete hook)
    if (read === undefined) return undefined;
    if (read) { if (it.up !== "kept") log(`session ${id}: its uploads kept: a fork still reads them`); return "kept"; }
    const p = projectOf(id, it);
    // (Stage 13.3b) away: they wait with its worktrees, or for its host. A folder of this computer not there has them in it:
    // alone they end as before (else no session of a project whose folder was deleted would ever leave the database)
    if (p === "away") {
      const waits = it.mw === undefined || (!!it.worktree && !it.worktree.shared && it.wt === undefined);
      if (waits || d.projects.get(it.projectId!)?.host) return undefined;
      log(`session ${id}: its uploads left: its project's folder is not there`);
      return { left: "its project's folder is not there" };
    }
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
    if (p === "away") return undefined;
    if (!p) return "done";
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

  /**
   * Finishes one (inside serial): begun, its final hooks, the worktrees it made; then finishOwn. (Stage 13.2b) Two parts,
   * so those finished together remove what each made before any own folder (finishMany): a parent's holding one its
   * subagent made there, with changes, was refused and stayed for good.
   */
  const finishMade = async (id: string, folders: () => Promise<LiveFolders>): Promise<void> => {
    let it = (await read())[id];
    if (!it) return;
    failingRead("finish", id); // (Stage 13.1r: a test's finishing that throws)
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
    // (Stage 12.9e) a step that waited for a read is not written: looked at again (`waiting`; after a restart: dueOf's)
    waiting.delete(id);
    heldBy.delete(id);
    if (!stepEnded(it.mw)) {
      const r = await dropMade(id, it, folders), p = projectOf(id, it), host = (p !== "away" && p?.host) || undefined;
      const hold = (x: Held) => heldBy.set(id, { ...x, ...(host ? { host } : {}) });
      if (r.end === "wait") waiting.set(id, "unread");
      else if (r.end) await write(id, (x) => { x.mw = r.end as StepEnd; });
      // (Stage 12.9f, D663) one kept or waiting inside its own worktree keeps that one (or it waits) this time too
      if (r.end === "kept" || r.end === "wait" || r.end === undefined) hold({ end: r.end === "kept" ? "kept" : "wait", paths: r.held });
      // (Stage 12.9g) one whose removal failed inside it: its own waits this time (not left to removeWorktree's look at
      // what is inside — a failed forced removal may have left what it would not see)
      else if (typeof r.end === "object" && "left" in r.end && r.held?.length) hold({ end: "wait", paths: r.held, left: r.end.why ?? "failed" });
    }
  };
  /** The rest: its own worktree folder, its uploads, its temporary folder. */
  const finishOwn = async (id: string, readers: () => Promise<Readers | null>, folders: () => Promise<LiveFolders>): Promise<void> => {
    const items = await read(), it = items[id];
    if (!it || it.final === undefined) return;
    if (it.worktree && !it.worktree.shared && !stepEnded(it.wt)) {
      // (its own too when its step just ended, given up: this time it waits; another's only while it is tried again)
      const helds = [...heldBy].filter(([x, y]) => x === id || (y.paths !== null && items[x] && !stepEnded(items[x]!.mw))).map(([, y]) => y);
      const r = await dropWorktree(id, it, folders, helds);
      if (typeof r === "object" && "wait" in r) waiting.set(id, waiting.get(id) ?? r.wait);
      else if (r) await write(id, (x) => { x.wt = r; });
    }
    if (!stepEnded(it.up, 1)) {
      const by = readBy(await readers(), id), r = await dropUploads(id, it, by);
      if (r) await write(id, (x) => { x.up = r; });
      else if (by === undefined && !waiting.has(id)) waiting.set(id, null);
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
    let cache: Readers | null | undefined;
    const readers = async () => {
      if (cache === undefined) cache = await forkReaders(await read(), Date.now()).catch((e: any) => { log(`trash: uploads wait, none removed: the sessions that may read them not read (${errLine(e, 200)}); looked at again at the next finish`); return null; });
      return cache;
    };
    // (Stage 12.9d) the sessions' folders: scanned once for `ids`, once for the look again, only when a worktree (one it
    // made; Stage 12.9f: its own too) is looked at
    // (Stage 13.2v) with those in the trash that may still be restored (before: the folder one worked in went, with its
    // changes); not the ones finished here or what goes with them
    let seen: LiveFolders | undefined;
    const going = new Set(ids);
    const folders = async () => (seen ??= await keptFolders(d.agent, await liveFolders(d.agent, d.projects, { deleted: true }), await read(), going));
    const finishAll = async (l: string[]) => {
      for (const id of l) await finishMade(id, folders);
      for (const id of l) await finishOwn(id, readers, folders);
    };
    await finishAll(ids);
    cache = undefined;
    seen = undefined;
    // (Stage 12.9e) and the worktrees that waited for a read (`waiting`; after a restart: dueOf's)
    await finishAll(Object.entries(await read()).filter(([id, it]) => it.final !== undefined && (it.wt === "kept" || stepKept(it.mw) || it.up === "kept" || waiting.has(id))).map(([id]) => id));
    await planRows(readers);
  };
  /**
   * (Stage 9.5g2) data/purge-plan.json: the finished sessions whose rows the next start removes (src/purge.ts) — not
   * one a live or trashed session reads through its fork chain (the SQL checks pi-durable's own links again).
   */
  const planRows = async (readers: () => Promise<Readers | null> = async () => forkReaders(await read(), Date.now())): Promise<void> => {
    try {
      const items = await read();
      const ready = Object.entries(items).filter(([, it]) => finished(it) && it.rows !== "purged");
      const held = ready.length ? await readers() : { reads: new Set<string>(), below: 0 };
      if (!held) throw new Error("the sessions that may read them not read");
      const sessions: Record<string, number[]> = {};
      for (const [id] of ready) if (readBy(held, id) === false) sessions[id] = [Number(id)];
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
  /** (Stage 13.2k) A purge's answer: why worktrees of those it finished were not removed, when some were not. */
  const purgedOf = async (purged: string[]) => {
    const items = await read(), left = [...new Set(purged.flatMap((id) => (items[id] ? leftOf(id, items[id]!) : [])))];
    return { ok: true, purged, ...(left.length ? { left } : {}) };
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
    if (it.projectId && !d.projects.get(it.projectId)) throw refuse(RestoreRefused, "restore_project_gone", "its project was deleted; it cannot be restored (the folder added again is another project)");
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
  /** Whether a session's temporary folder stays at a sweep: the session is live or in the trash. Its meta not read throws (Stage 13.2b): the sweeps keep the folder. */
  const keepTmp = async () => {
    const items = await read(), now = Date.now();
    return async (id: string) => {
      const m: any = await h.snapshot(SessionMeta, Number(id) as any, context);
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
        const state = trashState(it, now), left = leftOf(id, it), own = !!it.worktree && !it.worktree.shared && it.wt !== "done";
        return {
          id, title: maskAll(it.spend?.t || "") || "(untitled)", ...(it.projectId ? { projectId: it.projectId } : {}),
          at: it.at, expiresAt: it.at + TRASH_MS, state,
          ...(it.archived ? { archived: true } : {}), ...(it.by ? { by: it.by } : {}), ...(it.link ? { link: it.link } : {}), ...(it.old ? { old: true } : {}),
          restorable: state === "trash", ...(own || left.length ? { worktree: left.length ? { left } : {} } : {}),
        };
      });
      return d.json(200, { ok: true, days: TRASH_DAYS, items: rows });
    }
    if (parts[0] === "database") return database(req.method, parts.slice(1), smallJson);
    if (req.method !== "POST") return d.json(405, { error: "method not allowed" });
    const { error } = await smallJson(1024);
    if (error) return error;
    try {
      if (parts.length === 1 && parts[0] === "purge") return d.json(200, await purgedOf(await purgeNow()));
      if (parts.length === 2 && ID.test(parts[0]!) && parts[1] === "restore") {
        const restored = await restore(parts[0]!);
        return d.json(200, { ok: true, restored });
      }
      if (parts.length === 2 && ID.test(parts[0]!) && parts[1] === "purge") return d.json(200, await purgedOf(await purgeNow(parts[0]!)));
      return d.json(404, { error: "not found" });
    } catch (e) { return refused(e); }
  });

  return { resume, finishDue, restore, purgeNow, items: read, syncPurged, planRows };
}
