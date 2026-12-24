// a session's row, the session list, its meta, delete (Stage 9.0d, D440: moved out of src/agent.ts, which exports the names again)
import { maskAll, maskClip, maskExec } from "./mask.ts";
import type { RowStatus } from "./activity.ts";
import { MessageGone } from "./durable-wait.ts";
import { planField, type PlanState } from "./plan.ts";
import { type ProgressRow, scanned } from "./progress.ts";
import { GOAL_ENTRY_KIND, type GoalEnd, goalEndField, type GoalEvent, goalField, GoalRefused, type GoalState, type GoalView, MAX_CHECKS } from "./goals.ts";
import { clearSchedules, sendWakes } from "./schedules.ts";
import { hiddenLink, linkKind } from "./links.ts";
import { HeldDoc } from "./held.ts";
import { wakeWorkflows } from "./workflows.ts";
import { AsyncLocalStorage } from "node:async_hooks";
import { DeletedDoc, type Deleted, finished, type GoneSpend, haltAt, mayLeave, trashState } from "./deleted-doc.ts";
import { Refusal, refuse } from "./refusal.ts";
import { context, forkedField, linkField, normalizeTitle, projectOf, redactions, SessionGone, SessionMeta, TITLE_MAX, withSessionLock, worktreeField } from "./session-base.ts";
import type { Agent } from "./agent.ts";

/**
 * Session-deleted hooks (Stage 3.1c): run by deleteSessionLocked once the tombstone is committed (new requests already
 * 404), before the session is aborted, so work of its own (a "!" command) ends before the server removes its worktree
 * folder. Every delete path goes through deleteSessionLocked (the session route, a project's delete, a new session
 * whose worktree failed). A hook's failure is ignored. Returns the unregister function.
 * `after` (Stage 3.2h): run by deleteSession once the session's lock is released (the session already aborted), before
 * it returns: for work that takes OTHER sessions' locks (a parent's delete deletes its subagents), which must never be
 * taken while this one's is held (a lock-order cycle with a caller holding several, src/features/branches.ts). A caller
 * of deleteSessionLocked itself runs none of them (a session made moments ago, whose worktree failed, has no such work).
 * `final` (Stage 9.5g1, D449): run when the deleted session is finished — its trash time up, "delete for good", or a
 * delete that skips the trash (src/features/deleted.ts) — not at the delete: for what removes files a restore would
 * want back (its design and Archify folders). The others stop what runs and stay at the delete.
 * Every hook may run twice (the next start runs again what a delete cut short did not mark done): "remove if there".
 */
type DeleteHook = (conversationId: string) => Promise<void>;
const deleteHooks = new Set<DeleteHook>();
const afterDeleteHooks = new Set<DeleteHook>();
const finalDeleteHooks = new Set<DeleteHook>();
export function onSessionDeleted(hook: DeleteHook, opts: { after?: boolean; final?: boolean } = {}): () => void {
  const set = opts.final ? finalDeleteHooks : opts.after ? afterDeleteHooks : deleteHooks;
  set.add(hook);
  return () => { set.delete(hook); };
}
/** (Stage 9.5g1) Run once a session is back from the trash (after its children deleted with it): undo a record's mark. */
const restoredHooks = new Set<DeleteHook>();
export function onSessionRestored(hook: DeleteHook): () => void {
  restoredHooks.add(hook);
  return () => { restoredHooks.delete(hook); };
}
/** The final hooks of a deleted session (src/features/deleted.ts finishing it). A hook's failure is ignored. */
export async function runFinalHooks(id: string): Promise<void> {
  for (const hook of finalDeleteHooks) await hook(id).catch(() => {});
}
/** The delete's own hooks again (a delete cut short, at the next start): the default ones, then the `after` ones. */
export async function runStopHooks(id: string): Promise<void> {
  for (const hook of deleteHooks) await hook(id).catch(() => {});
  await cascade.run(id, async () => { for (const hook of afterDeleteHooks) await hook(id).catch(() => {}); });
}
// (Stage 9.5g1) the session whose `after` hooks are deleting others (its children): their items get `by`
const cascade = new AsyncLocalStorage<string>();
/** src/features/deleted.ts: a delete that skips the trash is finished at once (its worktree, its uploads). */
let settle: ((ids: string[]) => Promise<void>) | undefined;
export function setDeleteSettler(fn: ((ids: string[]) => Promise<void>) | undefined): void { settle = fn; }
/** (Stage 11.4m, AU2 #3) Sessions deleted with `settle: false` (a project's), finished in one go. Never throws (what it threw: `failed`, Stage 13.1r). */
export async function settleDeleted(ids: string[], failed: (e: unknown) => void = () => {}): Promise<void> { if (ids.length) await settle?.(ids).catch(failed); }
// One list row. The title is display-masked again on the way out (cheap at <= 80 characters): a login token registered
// after the title was stored is masked too, so nothing leaves the server unmasked.
// `of` maps the meta to its project id (Agent.projectOf; without it the legacy mapping is unknown: projectOf(m)).
// `status` adds busy / endedAt (Stage 2.5c, Agent.activity): only while it works, once a run ended in this process.
type ProjectOfFn = (m: any) => string;
// `status` also adds the row's tags while the switch is on (Stage 3.8h, Agent.rowTags: it reads the meta).
type StatusFn = (id: string, m?: any) => RowStatus & { tags?: string[] };
/** (Stage 5.2d, D274) A list row's plan progress: the numbers SessionMeta.progress holds (written with the lists). */
const progressField = (m: any): { progress?: ProgressRow } => {
  const p = m?.progress, n = (x: unknown) => Number.isSafeInteger(x) && (x as number) >= 0;
  // (Stage 10.0e, D468) and the step now (display-masked on the way out, as the title)
  return p && n(p.done) && n(p.total) && p.total > 0 && p.done <= p.total ? { progress: { done: p.done, total: p.total, ...(n(p.blocked) && p.blocked > 0 ? { blocked: p.blocked } : {}), ...(typeof p.now === "string" && p.now ? { now: maskAll(p.now) } : {}) } } : {};
};
const rowOf = (of: ProjectOfFn, id: string, m: any, status?: StatusFn) => ({ id, title: maskAll(m?.title || "") || "(untitled)", createdAt: m?.createdAt ?? 0, updatedAt: m?.updatedAt ?? 0, archived: !!m?.archivedAt, projectId: of(m), ...worktreeField(m), ...forkedField(m), ...linkField(m), ...(m?.plan?.on === true ? { plan: true } : {}), ...(m?.goal?.command ? { goal: true } : {}), ...progressField(m), ...status?.(id, m) });
const statusOf = (agent?: Partial<Pick<Agent, "activity" | "rowTags">>): StatusFn | undefined => {
  const a = agent?.activity, tg = agent?.rowTags;
  return a || tg ? (id, m) => ({ ...a?.field(id), ...tg?.(m) }) : undefined;
};
/** The session's list row (as GET /api/sessions shows it). */
export async function sessionRow(agent: Agent, conv: any) {
  return rowOf(agent.projectOf, String(conv.id), await agent.harness.snapshot(SessionMeta, conv.id, context), statusOf(agent));
}
// The list holds the 200 most recently active matching sessions (updatedAt). Conversations are scanned newest made first
// in pages of 200 until the scan ends or 5000 conversations were looked at — not only until 200 rows match: one made
// before 200 others and in use again must be a row (Stage 11.9j, FX17: it fell out of the sidebar, and its #id load
// fetched its whole /state). Archived and deleted sessions (and subagent
// conversations) no longer take the active list's slots, and the cap bounds the cost (one snapshot per conversation;
// measured with a warm cache at Stage 5.3h: 5000 in about 5-11 ms, ?archived=1 of a 6000-conversation home — 0.6-1 s
// before Stage 5.3e, when every snapshot made the compaction settings again; qa.sh checks /api/sessions stays under
// 0.5 s). A per-project list
// (?project=, the sidebar's Projects view when the global list stopped short) scans without the cap: otherwise a project
// whose sessions are older than the cap would look empty. `more` (Stage 5.0b): the list stopped short (more than 200 rows
// matched, or the cap) — the page must not take it for every session (it counted rows before: 300 sessions with 5 subagents each gave
// 166 rows at the old cap of 1000, so the older sessions' drafts were pruned and their projects never loaded).
const LIST_MAX = 200, SCAN_MAX = 5000;
/** `all`: also subagents (meta.parent, Stage 3.2h; links.ts hiddenLink: every link but a team member's), which the list
 * leaves out by default (their parent shows them). {rows, more}: see above (GET /api/sessions). */
export async function listSessionPage(agent: Agent, opts: { archived?: boolean; projectId?: string; all?: boolean; scanMax?: number } = {}): Promise<{ rows: ReturnType<typeof rowOf>[]; more: boolean }> {
  const out: ReturnType<typeof rowOf>[] = [];
  let cursor: any, scanned = 0, more = false;
  const status = statusOf(agent);
  const cap = opts.projectId !== undefined ? Infinity : opts.scanMax ?? SCAN_MAX; // (scanMax: tests)
  scan: for (;;) {
    if (scanned >= cap) { more = true; break; }
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (scanned >= cap) { more = true; break scan; }
      scanned++;
      if (c.owner) continue; // subagent conversations are not top-level sessions
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      // not created through piayn (getSession 404s these), deleted, or in the other list
      if (!meta?.createdAt || meta.deletedAt || !!meta.archivedAt !== !!opts.archived) continue;
      if (hiddenLink(meta.parent) && !opts.all) continue;
      if (meta.pip) continue; // PiP's own conversation (Stage 3.3h): never a row, also not with `all`
      if (opts.projectId !== undefined && agent.projectOf(meta) !== opts.projectId) continue;
      out.push(rowOf(agent.projectOf, String(c.id), meta, status));
    }
    if (!page.next) break;
    cursor = page.next;
  }
  out.sort((a, b) => b.updatedAt - a.updatedAt || Number(b.id) - Number(a.id));
  return { rows: out.slice(0, LIST_MAX), more: more || out.length > LIST_MAX };
}
/** listSessionPage's rows alone (PiP's sessions tool, Priority, tests). */
export async function listSessions(agent: Agent, opts: { archived?: boolean; projectId?: string; all?: boolean } = {}) {
  return (await listSessionPage(agent, opts)).rows;
}
/**
 * Sessions per project for the settings tab and remove: {active, archived} of every non-deleted session, keyed by
 * project id. One scan of every conversation, with no cap: deletes are tombstones, so a capped scan would leave every
 * remove refused forever once a home had more conversations than the cap (the scan is one snapshot per conversation;
 * remove is rare).
 */
export async function countByProject(agent: Agent): Promise<Map<string, { active: number; archived: number }>> {
  const counts = new Map<string, { active: number; archived: number }>();
  let cursor: any;
  for (;;) {
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (c.owner) continue;
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      if (!meta?.createdAt || meta.deletedAt) continue;
      const k = agent.projectOf(meta);
      const n = counts.get(k) ?? { active: 0, archived: 0 };
      if (meta.archivedAt) n.archived++; else n.active++;
      counts.set(k, n);
    }
    if (!page.next) return counts;
    cursor = page.next;
  }
}
/**
 * Every non-deleted session of a project, active and archived (project delete: the ids, and whether each is archived
 * for the expected-counts check). One scan with no cap, like countByProject: a capped scan would leave older sessions
 * behind.
 */
export async function projectSessions(agent: Agent, projectId: string): Promise<{ id: string; archived: boolean }[]> {
  const ids: { id: string; archived: boolean }[] = [];
  let cursor: any;
  for (;;) {
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (c.owner) continue;
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      if (meta?.createdAt && !meta.deletedAt && agent.projectOf(meta) === projectId) ids.push({ id: String(c.id), archived: !!meta.archivedAt });
    }
    if (!page.next) return ids;
    cursor = page.next;
  }
}
/**
 * (Stage 13.1e, D672) The deleted sessions of each project: `trash`, those in the trash (restorable: what a project's
 * delete says and checks), `open`, every one not finished (those too: what it finishes), and (Stage 13.2a) `left`, the
 * ones, finished or not, that may have something on the disk (deleted-doc.ts mayLeave). A read that failed throws.
 */
export type ProjectTrash = { trash: string[]; open: [string, Deleted][]; left: string[] };
export async function trashByProject(agent: Agent): Promise<Map<string, ProjectTrash>> {
  const out = new Map<string, ProjectTrash>(), now = Date.now();
  const items = ((await agent.harness.snapshot(DeletedDoc, context)) as any)?.items as Record<string, Deleted> | undefined;
  for (const [id, it] of Object.entries(items ?? {})) {
    const k = agent.projectOf({ projectId: it.projectId }), e = out.get(k) ?? { trash: [], open: [], left: [] };
    if (!finished(it)) e.open.push([id, it]);
    if (mayLeave(it)) e.left.push(id);
    if (trashState(it, now) === "trash") e.trash.push(id);
    out.set(k, e);
  }
  return out;
}
/** (Stage 13.3a, D674) The project at `p` is about to leave the list: its folder in `removed` (deleted-doc.ts), while a session deleted before is not finished. */
export async function noteRemoved(agent: Agent, p: { path: string; host?: string }): Promise<void> {
  await agent.harness.commit(async (tx: any) => {
    const doc = await tx.doc(DeletedDoc), open = Object.values(doc.items as Record<string, Deleted>).filter((it) => !finished(it));
    const first = open.reduce((n, it) => Math.min(n, it.at), Infinity);
    const list = [...(doc.removed ?? []), { path: p.path, ...(p.host ? { host: p.host } : {}), at: Date.now() }].filter((x) => x.at >= first);
    if (list.length || doc.removed) doc.removed = list;
  }, context);
}
/**
 * A new session in a project: the conversation's cwd is the project's root (realpath) and meta.projectId its id. A
 * plain path (tests of a bare agent) stores no projectId: the shape of a session of the old default project. It starts
 * with the default it follows (defaultFor: --model > the project's default > the global one); every send picks again.
 * `o.worktreePending` (Stage 6.8j, D365): its worktree is about to be made (meta.worktreePending, in the same commit);
 * `o.worktreeClaim` (Stage 6.9a, D368): that make's claim (meta.worktreeClaim, src/worktrees.ts claimPath).
 */
export async function createSession(agent: Agent, project: string | { id: string; path: string }, o: { worktreePending?: boolean; worktreeClaim?: string } = {}) {
  const p = typeof project === "string" ? { id: "", path: project } : project;
  const d = agent.defaultFor(p.id || undefined);
  const model = d.model ?? agent.model;
  // the project's MCP extension (Stage 3.7f) selected from the start, whether it has tools now or later
  const mcp = agent.mcpSelection(p.id || undefined);
  if (mcp.length) agent.mcp?.installed(p.id);
  const conv = await agent.harness.createConversation({ ownership: { kind: "ownerless" }, agent: { model, thinkingLevel: (d.thinkingLevel ?? agent.defaultThinking(model)) as any, cwd: p.path, ...(mcp.length ? { extensions: { add: mcp } } : {}) } }, context);
  const now = Date.now();
  const own = p.id ? { projectId: p.id } : {};
  await conv.commit(async (tx: any) => { Object.assign(await tx.doc(SessionMeta, conv.id), { title: "", createdAt: now, updatedAt: now, ...own, ...(o.worktreePending ? { worktreePending: now } : {}), ...(o.worktreeClaim ? { worktreeClaim: o.worktreeClaim } : {}) }); }, context);
  return conv;
}
/**
 * (Stage 6.8j, D365) The sessions whose worktree was being made (meta.worktreePending), not deleted, among the newest
 * `cap` conversations: at a server's start, the ones its previous run stopped making (it held their lock, so nothing
 * ran in them). Made just before the run stopped, they are among the newest: every conversation made after one was
 * made in that run's last minutes (a worktree takes at most a few).
 * (Stage 6.9a, D368) Also the sessions, deleted or not, whose make's claim is still set (meta.worktreeClaim: what it
 * left not dropped yet): `pending` for the first kind, `claim`, the project and the conversation (a deleted one's too).
 */
export async function pendingWorktreeSessions(agent: Agent, cap = 500): Promise<{ conv: any; id: string; pending: boolean; claim?: string; setup?: { command: string; at: number }; projectId: string }[]> {
  const out: { conv: any; id: string; pending: boolean; claim?: string; setup?: { command: string; at: number }; projectId: string }[] = [];
  let cursor: any, scanned = 0;
  for (;;) {
    const c0 = cursor;
    const page: any = await agent.harness.commit((tx: any) => tx.scanConversations({ order: "descending" }, LIST_MAX, c0), context);
    for (const c of page.items as any[]) {
      if (scanned++ >= cap) return out;
      if (c.owner) continue;
      const meta = await agent.harness.snapshot(SessionMeta, c.id, context);
      const pending = !!(meta?.createdAt && !meta.deletedAt && meta.worktreePending);
      const claim = meta?.createdAt && typeof meta.worktreeClaim === "string" ? meta.worktreeClaim : undefined;
      // (Stage 10.3f) a setup command a stop cut short (meta.setupPending)
      const sp = meta?.createdAt && !meta.deletedAt && meta.setupPending && typeof meta.setupPending.command === "string" ? { command: meta.setupPending.command, at: Number(meta.setupPending.at) || 0 } : undefined;
      if (!pending && !claim && !sp) continue;
      const conv = await agent.harness.conversation(c.id, context).catch(() => undefined);
      if (conv) out.push({ conv, id: String(c.id), pending, ...(claim ? { claim } : {}), ...(sp ? { setup: sp } : {}), projectId: agent.projectOf(meta) });
    }
    if (!page.next) return out;
    cursor = page.next;
  }
}
/** The session's project id (agent.projectOf: "" when it belongs to none). */
export async function sessionProject(agent: Agent, conv: any): Promise<string> {
  return agent.projectOf(await agent.harness.snapshot(SessionMeta, conv.id, context));
}
// Meta change of one live session under its lock; SessionGone if it was deleted meanwhile. Returns the row after it.
// The meta document is not part of the conversation view (pi-durable mounts only its own documents, view.js), so
// these changes fire no SSE update: the UI updates its own list, other tabs on their next list refresh.
async function changeMeta(conv: any, change: (m: any) => void, of: ProjectOfFn = (m) => projectOf(m), status?: StatusFn, locked = false) {
  const run = () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    change(m);
    return rowOf(of, String(conv.id), m, status); // plain values read from the draft after the change
  }, context);
  // `locked`: the caller holds the session lock already (it is not reentrant)
  return locked ? run() : withSessionLock(String(conv.id), run);
}
/**
 * Rename: the title is checked first (TitleInvalid, before any write), stored display-masked (mask, then cut, as in
 * summarize: a cut must never split a secret so that it no longer matches) and marked user-set. updatedAt is not
 * touched: renaming must not reorder the list.
 */
export async function renameSession(conv: any, raw: unknown, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity" | "rowTags">>) {
  const t = normalizeTitle(raw);
  return changeMeta(conv, (m) => { m.title = maskClip(t, TITLE_MAX); m.titleSet = true; }, agent?.projectOf, statusOf(agent));
}
/**
 * Set the session's tags (Stage 3.8h, D151): `tags` already normalized (src/session-tags.ts normalizeTags); [] removes
 * them. Replaces the whole list in one commit under the session's lock; updatedAt is not touched (the list keeps its
 * order). PiP's own conversation has none (TagsRefused). Returns the row after it.
 */
export async function setSessionTags(conv: any, tags: readonly string[], agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity" | "rowTags">>) {
  return changeMeta(conv, (m) => {
    if (m.pip) throw refuse(TagsRefused, "tags_not_here", "PiP's conversation has no tags");
    if (tags.length) m.tags = [...tags]; else delete m.tags;
  }, agent?.projectOf, statusOf(agent));
}
/**
 * Design mode opened in the session (Stage 4.0a, D189: meta.design, see SessionMeta): set once, kept; PiP's own
 * conversation never gets it. Answers whether the session has it now. updatedAt is not touched.
 */
export async function markDesignOpened(conv: any): Promise<boolean> {
  let on = false;
  await changeMeta(conv, (m) => { if (!m.pip && m.design !== true) m.design = true; on = m.design === true; });
  return on;
}
/** setSessionTags on a session that cannot have tags (PiP's): 409 tags_not_here. */
export class TagsRefused extends Refusal {
  static override status = 409;
  static override mask = "none" as const;
}
/**
 * The id of the submission admitted with `requestId` in this session, or undefined (an approval sent again with the
 * same requestId after the first one went through: POST /plan answers as it did then).
 */
export async function submittedRequest(conv: any, requestId: string): Promise<string | undefined> {
  const sub = await conv.commit((tx: any) => tx.submissionByRequest(conv.id, requestId), context); // reads only (as sendMessage's check)
  return sub ? String(sub.id) : undefined;
}
/** The session's plan mode for the browser (/state, the SSE state): {plan: {on, at}} while on, nothing while off. */
export async function sessionPlan(agent: Pick<Agent, "harness">, conv: any): Promise<{ plan?: PlanState }> {
  return planField((await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined) as any)?.plan);
}
/**
 * Turn plan mode on or off (Stage 2.5f, plan.ts). {changed, row, plan}: changed false when it already was so (nothing
 * written; `at` stays when it went on). Turning it on stamps `at`: an answer after it is the plan to approve (the UI's
 * planProposed). `at`: put back an earlier state's time instead (an approval whose send failed restores the plan mode
 * it turned off, so the answer before it is still the plan to approve). Under the session lock like every meta change.
 */
export async function setPlanMode(conv: any, on: boolean, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>, at?: number): Promise<{ changed: boolean; row: any; plan?: PlanState }> {
  let changed = false, plan: { plan?: PlanState } = {};
  const row = await changeMeta(conv, (m) => {
    if ((m.plan?.on === true) !== on) {
      changed = true;
      if (on) m.plan = { on: true, at: at ?? Date.now() }; else delete m.plan;
    }
    plan = planField(m.plan);
  }, agent?.projectOf, statusOf(agent));
  return { changed, row, ...plan };
}
/**
 * The session's goal for the browser (/state, the SSE state): {goal: {command (display-masked), tries, max, at,
 * checking?}} or nothing, and (Stage 5.6h, D292) {goalEnd: {event, at, tries, max}} while how the last one ended is kept.
 */
export async function sessionGoal(agent: Pick<Agent, "harness">, conv: any): Promise<{ goal?: GoalView; goalEnd?: GoalEnd }> {
  const m: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  return { ...goalField(m?.goal, maskAll), ...goalEndField(m?.goalEnd) };
}
/** A goal set / dropped note (display-only: the goal section tells the model). */
async function goalNote(conv: any, event: GoalEvent, g: GoalState): Promise<void> {
  await conv.submit({ type: "write", entry: { kind: GOAL_ENTRY_KIND, data: { event, command: maskExec(g.command), tries: g.tries, max: g.max, at: Date.now() } } }, context);
}
/**
 * Set the session's goal (Stage 2.5j; `command` checked by goals.ts goalCommand): replaces any goal, its checks start at
 * 0. The check runs after the agent's next final answer (not now). A transcript note says so. Under the session lock.
 * The display-masked command sent back unchanged keeps the stored one; an edit keeping [REDACTED] parts: goal_masked.
 * `replaced` (Stage 5.6h, for the server only: never sent out): the stored command of the goal it replaced.
 */
export async function setGoal(conv: any, command: string, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>): Promise<{ row: any; goal?: GoalView; replaced?: string }> {
  const g: GoalState = { command, tries: 0, max: MAX_CHECKS, at: Date.now() };
  let replaced = "";
  const row = await changeMeta(conv, (m) => {
    // The editor gets the command display-masked (sessionGoal), as the instructions: that text sent back unchanged keeps
    // the stored command; an edit that keeps a display-masked part (more [REDACTED] than stored) is refused
    // (goal_masked): the literal would run in place of the real value.
    const before = typeof m.goal?.command === "string" ? m.goal.command : "";
    const shown = maskAll(before);
    if (before && command === shown) g.command = before;
    else if (shown !== before && redactions(command) > redactions(before)) throw refuse(GoalRefused, "goal_masked", "the command keeps hidden ([REDACTED]) parts", { status: 400 });
    replaced = before;
    m.goal = g;
    delete m.goalEnd; // (Stage 5.6h: a new goal, no old end shown)
  }, agent?.projectOf, statusOf(agent));
  await goalNote(conv, "set", g).catch(() => {});
  return { row, ...goalField(g, maskAll), ...(replaced ? { replaced } : {}) };
}
/**
 * Drop the session's goal and how the last one ended (Stage 5.6h): {changed} false when it had neither; {dropped}: it
 * had a goal, which a transcript note says was dropped. Under the session lock (`locked`: the caller holds it, Stage
 * 3.8b: an Interrupt's Stop inside sendMessage). `only` (Stage 5.6h, a plan approval's send that failed): only the goal
 * set at that time (its `at`), else nothing.
 */
export async function clearGoal(conv: any, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>, locked = false, only?: number): Promise<{ changed: boolean; dropped: boolean; row: any }> {
  let old: GoalState | undefined, end = false;
  const row = await changeMeta(conv, (m) => {
    if (only !== undefined && m.goal?.at !== only) return;
    old = m.goal ? { ...m.goal } : undefined;
    end = !!m.goalEnd;
    delete m.goal;
    delete m.goalEnd;
  }, agent?.projectOf, statusOf(agent), locked);
  if (old?.command) await goalNote(conv, "dropped", old).catch(() => {});
  return { changed: !!old?.command || end, dropped: !!old?.command, row };
}
/**
 * Archive / unarchive: only organizes the list (updatedAt untouched). A running session is NOT stopped: it keeps going
 * and stays visible via #id.
 */
export async function archiveSession(conv: any, archived: boolean, agent?: Pick<Agent, "projectOf"> & Partial<Pick<Agent, "activity">>) {
  return changeMeta(conv, (m) => { if (archived) m.archivedAt = Date.now(); else delete m.archivedAt; }, agent?.projectOf, statusOf(agent));
}
/**
 * Delete. pi-durable 1.3.0 has no hard delete for a conversation or its entries (Tx in types.d.ts has no removal for
 * them; the sqlite storage only INSERTs conversations and entries, storage.js), and removing rows with SQL would break
 * invariants it relies on (id order, fork ancestry, task ownership). So delete is a tombstone: deletedAt in the meta,
 * and the transcript stays in data/piayn.sqlite. retireDoc(SessionMeta) is not used: the conversation would still be
 * listed, and the next tx.doc() would silently recreate an empty meta.
 * Flag first, then abort, both under the lock: new requests 404 at once and no concurrent send can slip in; abort
 * withdraws steered/queued inputs and resolves once idle. Should abort throw, the session is already hidden and a run
 * still going ends harmlessly in a session nobody can open. The title stays.
 * (Stage 9.5g1, D449) The same commit writes its item in `piayn.deleted` (src/deleted-doc.ts): it is in the trash for
 * TRASH_DAYS (restoreSession), then finished (src/features/deleted.ts). `trash: false` (a project's delete, a session
 * that failed to be made, PiP's): finished at once, no restore.
 * `members` (Stage 11.2c, D567): a lead's delete takes its team members outside its worktree along too (its item says
 * so: src/features/teams.ts). `by` (Stage 11.2d, D568): deleted as that session's linked one (the orphans' cleanup,
 * src/features/cleanup.ts: its item's `by` is the parent it was left by, so the parent's restore brings it back), as a
 * cascade's own deletes are; its own `after` hooks run under its own id as always.
 * `settle: false` (Stage 11.4m: a project's sessions): one without the trash is not finished here; the caller passes
 * them all to settleDeleted.
 */
export async function deleteSession(conv: any, o: { trash?: boolean; members?: boolean; by?: string; settle?: false } = {}): Promise<void> {
  const id = String(conv.id);
  const own = () => withSessionLock(id, () => deleteSessionLocked(conv, o));
  await (o.by !== undefined && o.by !== id ? cascade.run(o.by, own) : own());
  // (outside the lock: onSessionDeleted's `after` hooks take other sessions' locks)
  await cascade.run(id, async () => { for (const hook of afterDeleteHooks) await hook(id).catch(() => {}); });
  const it = await markStopped(conv);
  if (it?.final !== undefined && o.settle !== false) await settleDeleted([id]);
}
/** The item's `stop` (the delete's hooks ended); the item after. Never throws. */
async function markStopped(conv: any): Promise<Deleted | undefined> {
  return conv.commit(async (tx: any) => {
    const d = await tx.doc(DeletedDoc), it = d.items[String(conv.id)];
    if (it && it.stop === undefined) it.stop = Date.now();
    return it ? { ...it } : undefined;
  }, context).catch(() => undefined);
}
/** deleteSession's work, for a caller that already holds the session's lock (a new session whose worktree failed). */
export async function deleteSessionLocked(conv: any, o: { trash?: boolean; members?: boolean } = {}): Promise<void> {
  const by = cascade.getStore();
  await conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const at = Date.now();
    m.deletedAt = at;
    const d = await tx.doc(DeletedDoc);
    d.items[String(conv.id)] = { ...deletedItem(m, at, o.trash === false, by !== undefined && by !== String(conv.id) ? by : undefined), ...(o.members ? { members: true as const } : {}) };
    delete m.archivedAt;
    // its schedules end (Stage 2.5k): (Stage 6.1g, D341) a paused one's task is woken here (it sleeps with no time), the
    // others are aborted by openAgent's delete hook (schedules.ts endScheduleTasks), or after a crash at their next look.
    // Their tasks are read now, their signals started below with the held messages' (a signal is a table write: every
    // read of this commit first, then all its deliveries at once)
    const wakes = await clearSchedules(tx, conv.id);
    // what a Stop held goes with it (Stage 5.0d): a reporter following one hears it withdrawn (Stage 6.1m, D343: one
    // following by notify is told it is gone, before this commit's first table write)
    const held = await tx.doc(HeldDoc, conv.id);
    // (Stage 10.8h) its workflows' scheduler, asleep, passes now: it reads the session gone and ends (WAKE_POLL_MS later
    // before; its children's deletes woke it only while it had some). Its reads (the workflow doc, the task) and its signal
    // come after this commit's other reads, before the deliveries below (each a table write)
    await wakeWorkflows(tx, conv.id);
    await Promise.all([sendWakes(tx, wakes, "deleted"), ...held.items.filter((it: any) => it.notify).map((it: any) => tx.signal(it.notify.taskId, MessageGone, it.notify.key, { why: "gone" }))]);
    if (held.items.length) held.items = [];
  }, context);
  haltAt("after-tombstone");
  for (const hook of deleteHooks) await hook(String(conv.id)).catch(() => {});
  // (Stage 9.5g1) its uploads (<project>/.piayn/uploads/<id>) and worktree folder go when it is finished, not now: a
  // restore wants them back; a fork's chain keeps an ancestor's uploads (src/features/deleted.ts)
  await conv.abort(context);
}
/** What Spend shows for a session once its rows are gone (Stage 9.5g2; as src/spend.ts noteMeta reads its meta). */
export function goneSpend(m: any): GoneSpend {
  const p = m?.parent, out: GoneSpend = { t: typeof m?.title === "string" ? m.title.slice(0, 200) : "" };
  if (typeof m?.projectId === "string") out.p = m.projectId;
  if (m?.pip) out.pip = true;
  if (p && typeof p.sessionId === "string") {
    if (typeof p.name === "string") out.name = p.name.slice(0, 60);
    if (hiddenLink(p)) out.parent = p.sessionId;
    else if (linkKind(p) === "team") { out.team = true; out.lead = p.sessionId; }
  }
  return out;
}
/** A deleted session's item (in the tombstone's commit; `m`: its meta before the delete). */
export function deletedItem(m: any, at: number, now: boolean, by: string | undefined): Deleted {
  const wt = m.worktree, f = m.forkedFrom?.sessionId, link = m.parent?.sessionId;
  return {
    at,
    ...(typeof m.projectId === "string" ? { projectId: m.projectId } : {}),
    ...(typeof f === "string" && /^\d+$/.test(f) ? { forkedFrom: f } : {}),
    ...(wt && typeof wt.path === "string" ? { worktree: { path: wt.path, branch: String(wt.branch ?? ""), ...(typeof wt.made === "string" ? { made: wt.made } : {}), ...(wt.shared ? { shared: true as const } : {}) } } : {}),
    ...(typeof m.archivedAt === "number" ? { archived: m.archivedAt } : {}),
    ...(by ? { by } : {}),
    ...(typeof link === "string" && /^\d+$/.test(link) ? { link: String(Number(link)) } : {}),
    ...(m.pip ? { pip: true as const } : {}),
    spend: goneSpend(m),
    // PiP's session is never in the trash (PiP makes a new one; its uploads go at once, src/features/pip.ts)
    ...(now || m.pip ? { final: at } : {}),
  };
}

/** A restore refused (409; not_in_trash 404): why. */
export class RestoreRefused extends Refusal {
  static override statuses = { not_in_trash: { status: 404 }, restore_too_late: {}, restore_parent_deleted: {}, restore_project_gone: {} };
  static override status = 409;
  static override mask = "none" as const;
  declare readonly code: "restore_too_late" | "restore_parent_deleted" | "restore_project_gone" | "not_in_trash";
}
/**
 * (Stage 9.5g1, D449) Back from the trash: under its lock, one commit takes the tombstone and the item away (archived
 * again when it was). `check` (inside the commit, with the item) throws a RestoreRefused to refuse. Then the restored
 * hooks. Returns the item it had. Throws RestoreRefused not_in_trash when it has none (or is not deleted).
 */
export async function restoreSession(conv: any, check: (it: Deleted) => void | Promise<void>): Promise<Deleted> {
  const id = String(conv.id);
  const it = await withSessionLock(id, () => conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    const d = await tx.doc(DeletedDoc), it: Deleted | undefined = d.items[id];
    if (!m.createdAt || !m.deletedAt || !it) throw refuse(RestoreRefused, "not_in_trash", "the session is not in the trash");
    await check({ ...it });
    delete m.deletedAt;
    if (it.archived) m.archivedAt = it.archived;
    delete d.items[id];
    return { ...it };
  }, context)) as Deleted;
  for (const hook of restoredHooks) await hook(id).catch(() => {});
  return it;
}
