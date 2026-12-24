// A session's base (Stage 5.7s5, review R8 S9 B1: moved from src/agent.ts, which exports these names again): its meta
// document (SessionMeta and what each field means), the session lock, getSession, the title rule, the row fields read
// from the meta, the send's text check and model choice, and the background context every durable call takes. It
// imports src/agent.ts for types only, so the modules split from agent.ts (src/transcript.ts, src/fork.ts,
// src/context-ops.ts) build on it without a value-import cycle (tests/src-modules.test.ts).
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { defineDoc, LiveDoc } from "@earendil-works/pi-durable";
import type { Agent } from "./agent.ts";
import type { GoalEnd, GoalState } from "./goals.ts";
import { NUM_ID } from "./ids.ts";
import { linkKind, type SessionLink } from "./links.ts";
import { maskAll, scanExhausted } from "./mask.ts";
import type { McpGate } from "./mcp/tools.ts";
import type { PlanState } from "./plan.ts";
import type { ProgressRow } from "./progress.ts";
import type { ModelRef } from "./provider.ts";
import { Refusal, refuse } from "./refusal.ts";

export const context = BACKGROUND_CONTEXT;

// Version stays 1; later fields are optional (absent = 0/false). pi-durable checks the stored version on every read
// (documents.js:78-97): a stored version above the definition throws "has newer version", one below it without a
// migrate throws "requires migration". A bump would therefore need a migrate AND would make an older piayn binary throw
// on every session whose meta was touched since. At equal versions the stored value is returned as-is (no shape check),
// so an older binary reading this home simply ignores archivedAt/deletedAt/titleSet (those sessions reappear there).
// - archivedAt: hidden from the default list (still openable via #id); cleared by a new message.
// - deletedAt: tombstone; getSession 404s, never listed (pi-durable 1.3.0 cannot delete a conversation, see deleteSession).
// - titleSet: the title was set by the user (rename); the first-message title never overwrites it.
// - modelSet: the model (and thinking level) was picked for this session (POST /api/sessions/:id/model); the default
//   model no longer overwrites it on send. Absent (every older session): the session follows the default.
// - ownModel: that pick ({provider, modelId, thinkingLevel}), kept apart from the conversation's model because a
//   --model / PIAYN_MODEL pin is written into the conversation on send; once the pin is gone the session gets its own
//   choice back. Absent with modelSet (sessions picked before this field): the conversation's model is the pick.
// - projectId: the project the session belongs to (projects.ts), fixed at creation (the conversation's cwd is that
//   project's root); every new session stores it. Absent or "default" (sessions of the old default project, before
//   Stage 2.1i): the project marked legacy in projects.json (legacy.ts migrates at startup; AgentOptions.legacyProject).
//   An older binary ignores it and runs such a session in its workspace (GUIDE.md "Projects in the meta; downgrade").
// - worktree: the session's own git worktree (Stage 2.3b, worktrees.ts) {path, branch, source}; the conversation's cwd
//   is then its path (inside the project root). Removed (Remove worktree) or absent: the cwd is the project root.
// - worktreePending: when its worktree started to be made (Stage 6.8j, D365: POST /api/sessions {worktree: true}),
//   written with the meta's first commit (createSession) and removed by the commit that stores `worktree`
//   (attachWorktree); a failure deletes the session. Meanwhile the session's lock is held (src/server.ts newSession):
//   nothing runs in the project root. Still set when a server starts: that server stopped while it was being made, and
//   the start deletes the session (src/server.ts, pendingWorktreeSessions). Absent: not being made.
// - worktreeClaim: the nonce of the worktree make's claim (Stage 6.9a, D368, src/worktrees.ts claimPath: the file that
//   names the folder and the branch the make picked), written with worktreePending and removed with it by the attach.
//   Still set (the session deleted or not): what that make left may be on disk — the next start drops it
//   (src/features/worktree.ts sweepWorktreeClaims: a local project's at once, an SSH project's once its host is
//   ready) and then removes it. Absent: nothing to drop.
// - setupPending: its new worktree's setup command runs (Stage 10.3f; D487) {command (display-masked), at}, written as
//   it starts and removed once its entry is (src/session-folder.ts). Still set when a server starts: that server stopped
//   meanwhile (the command died with it) — the start writes its entry (killed, "the server stopped") and removes it; the
//   session stays (src/features/worktree.ts sweepWorktreeClaims).
// - forkedFrom: the session it was forked from (Stage 2.3e, forkSession) {sessionId, entryId}: its history is that
//   session's through entry entryId (0: none of it, a resend of the session's first message, Stage 2.3f). Absent: not
//   a fork.
// - resends: the forks made by POST /resend with a requestId (Stage 2.3f, resendFork) [{requestId, id}], the last
//   RESENDS_KEEP: written in the fork's own commit, so a repeated request finds its fork instead of making another.
// - stoppedTasks: the generation tasks the user stopped (stopSession; the last STOPPED_KEEP), so summarize says
//   "Stopped." only for a Stop that happened. Absent (sessions stopped before Stage 2.2a's fix): those cut-off answers
//   read as cut_off.
// - plan: plan mode (Stage 2.5f, plan.ts) {on: true, at}: while on, the plan_mode section tells the model to plan and
//   beforeTool blocks what would change something. Removed when it goes off (setPlanMode, approvePlan). A fork starts
//   with it off (fork: "initial"; forkSession copies only its own fields).
// - goal: the session's "done when" check (Stage 2.5j, goals.ts) {command, tries, max, at, counted?, checking?}: after
//   each final answer the goal hook runs it (AgentOptions.runGoalCheck). Removed when it passes, after MAX_CHECKS
//   failed checks, by Stop, or by the user (setGoal / clearGoal). A fork starts without one.
// - goalEnd: how the last goal ended (Stage 5.6h, D292, goals.ts GoalEnd {event: met | gave_up, at, tries, max}), written
//   in the commit that removes it; cleared by a new goal, clearGoal (also Stop's) and the person's next message.
// - parent: the session this one works for (src/links.ts SessionLink {sessionId, kind, name}, Stage 3.2h / 3.3f): kind
//   "subagent", one the parent's `subagent` tool made (same project and folder, no worktree of its own; left out of the
//   session list (listSessions, unless `all`); deleting the parent deletes it); kind "team", a member of the parent's
//   agent team (listed; `ended` once its lead was deleted, Stage 3.5v: its row then has no `link`). A link with no known
//   kind reads as a subagent's. Absent: a top-level session.
// - toolset: "read-only" (Stage 3.4v, D112): a subagent its parent spawned with toolset read-only (subagents.ts): the
//   read_only section says so and the read_only tool guard blocks what would change something (plan.ts, plan mode's
//   policy; a script's nested calls too). Set only at the spawn; nothing lifts it. A fork or a resend does not copy it
//   (branchSession copies only its own fields): a branch is a top-level session with every tool. Absent: every tool.
// - pip: PiP's own conversation (Stage 3.3h, src/pip.ts; one per server, its id in data/pip.json): projectId "pip" (no
//   project has it), no folder and no environment, never in the session list (also not with `all`), never code mode.
// - titleTried: when the model-written title (Stage 2.5r, titles.ts; writeTitle in openAgent) looked at the session
//   after its first answer: set once, whether it then asked the model or not, so it never asks twice (also not after a
//   restart that cut the request off). Absent: not looked at yet. A fork copies no meta field but its own (forkSession).
// - mcpGate: where the session's turns came from (Stage 3.7g; src/mcp/tools.ts) {source, at}: set by a message a person did not
//   send (a webhook, a PR watch report, a schedule, a team message, subagents' reports, PiP; since Stage 6.0g, D332, any
//   without a person's route's mark, mcp/tools.ts personRequest, as "unknown"; sendMessage's meta commit,
//   before the message is queued; pending: their request ids), opened by a person's message (onPersonMessage notes it,
//   its sendMessage opens the gate once admitted, unless one of the pending messages is still queued). ask's and a PR
//   comment's card show its source; until Stage 12.1r (D619) it also kept MCP servers without `unattended` from running.
//   A fork starts without it. Absent: a person's turns.
// - pipRelayed: the session has been sent a message PiP relayed (Stage 3.7v; src/pip.ts isPipRelay: sendPip's, or a
//   schedule whose text starts with "[via PiP] " firing, PiP's or the owner's; set in sendMessage's meta commit once
//   admitted, before its turn; never in a session with meta.parent, whose parent's raw messages could carry the prefix): the pip_relay section
//   says what "[via PiP] " means while the "pip" switch is on. Never cleared; a fork or a resend that keeps history
//   copies it (branchSession: the copied transcript may hold such messages). Absent: no PiP message yet (no section, the prompt bytes stay).
// - tags: the session's tags (Stage 3.8h, D151; src/session-tags.ts normalizeTags: lower case, sorted, at most 10), set
//   by POST /api/sessions/:id/tags (setSessionTags); list rows carry them only while the "session-tags" switch is on
//   (Agent.rowTags). Kept while the switch is off. A fork or a resend copies them (branchSession: the same work's
//   branch stays in a filtered list); a subagent or a team member starts without. Absent: no tags.
// - archify: the user has sent /skill:archify in the session (Stage 3.9h, D170; sendMessage's meta commit, a typed
//   skill command named archify, before its turn): the archify tool runs only then (src/archify-tool.ts). Never
//   cleared; a fork or a resend that keeps history copies it (branchSession, as pipRelayed); a subagent or a team
//   member starts without. Absent: the tool refuses.
// - design: design mode was opened in the session (Stage 4.0a, D189: POST /api/sessions/:id/design/open, from
//   /design-open, a card's or the viewer's "Open in Design"; Stage 4.0e: /skill:design too): the design tool runs only
//   then. Never set on PiP's conversation (markDesignOpened); never cleared; a fork or a resend that keeps history copies
//   it (branchSession, as archify; the design folder itself starts empty, Q2); a subagent or a team member starts without.
// - writes: a subagent its spawn gave writes (Stage 5.6j, D293, src/subagents.ts) {globs (normalizeGlob's, from its
//   folder), root (that folder)}: the "writes" tool guard keeps its write and edit inside them, as a workflow node's
//   (meta.workflow.writes). Never changed; a fork starts without (forkSession copies only its own fields).
// - speed: Fast / Ultra Fast (Stage 10.4s, D505, src/fast.ts), set by POST /api/sessions/:id/speed; only a model with
//   fast: true takes it (a run's requests get service_tier). A fork, a resend, a subagent and a team member start without.
//   Absent: standard.
// - checks: (Stage 12.6e, D653) the exact commands a read-only child may still run with bash, as written — its parent's
//   subagent spawn {checks} or a read-only workflow node's (src/workflow-graph.ts normalizeChecks: at most 8, trimmed,
//   each once). The read_only tool guard lets a bash command through when it is one of them (src/plan.ts
//   blockedReadOnly), the read_only section lists them. Never changed; a fork starts without.
// - madeWorktrees: (Stage 12.9a, D662) the worktrees the session's own commands made (its bash calls, a script's nested
//   ones, its background tasks, its "!cmd"), as src/worktree-track.ts saw them: not piayn's own (meta.worktree). Written
//   apart from its run, on a deleted session's meta too; a fork, a subagent and a team member start without (each child
//   records what it made itself).
export type OwnModel = { provider: string; modelId: string; thinkingLevel?: string };
/**
 * shared: not the session's own but its parent's (a subagent working in its parent's worktree, Stage 3.2h); owner: then
 * the id of the session whose worktree it is (meta.worktree is that one's).
 */
/** (Stage 11.9t, D601) `made`: the branch piayn made for it (at attach; a rename by nameBranch follows, the branch picker's switch does not) — the one its removal may delete. */
export type SessionWorktree = { path: string; branch: string; source: string; made?: string; shared?: true; owner?: string; copied?: { path: string; size: number; mtimeMs: number }[] };
export type ForkedFrom = { sessionId: string; entryId: number };
export const SessionMeta = defineDoc<{ title: string; createdAt: number; updatedAt: number; archivedAt?: number; deletedAt?: number; titleSet?: boolean; modelSet?: boolean; ownModel?: OwnModel; projectId?: string; stoppedTasks?: number[]; worktree?: SessionWorktree; worktreePending?: number; worktreeClaim?: string; setupPending?: { command: string; at: number }; forkedFrom?: ForkedFrom; resends?: { requestId: string; id: string }[]; plan?: PlanState; goal?: GoalState; goalEnd?: GoalEnd; titleTried?: number; parent?: SessionLink; pip?: true; toolset?: "read-only"; mcpGate?: McpGate; pipRelayed?: true; tags?: string[]; archify?: true; design?: true; progress?: ProgressRow; workflow?: { run: string; node: string; writes?: string[] }; writes?: { globs: string[]; root?: string }; speed?: "fast" | "ultrafast"; checks?: string[]; madeWorktrees?: import("./worktree-track.ts").MadeWorktree[] }>({
  kind: "piayn.meta",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ title: "", createdAt: 0, updatedAt: 0 }),
});
/**
 * (Stage 11.6u, D582) Session `id`'s meta read in commit `tx`, or undefined when there is no such session or it is
 * deleted. A commit that admits into a session starts with it (tests/lint-durable.test.ts): a delete's conversation
 * abort passes background tasks by (pi-durable abortConversation), so only this read keeps one out of a trashed session.
 */
export async function liveMeta(tx: any, id: unknown): Promise<any> {
  const m = await tx.doc(SessionMeta, id);
  return m?.createdAt && !m.deletedAt ? m : undefined;
}

/** Whether the session runs an answer now (pi.live run): a code mode change waits for an idle session. */
async function sessionBusy(conv: any): Promise<boolean> {
  try { return await conv.commit(async (tx: any) => (await tx.doc(LiveDoc, conv.id)).run !== undefined, context); } catch { return true; }
}
/** Session titles: 1-80 characters after collapsing whitespace (the automatic first-message title uses 80 too). */
export const TITLE_MAX = 80;
/** The session was deleted (or is not a piayn session) meanwhile; the server answers 404. */
export class SessionGone extends Error {}
/** A rename with an unusable title; the server answers 400 with the message. */
/** A title refused by renameSession; code (+ params) is what the web UI shows in its own language. */
export class TitleInvalid extends Refusal {
  static override status = 400;
  static override mask = "none" as const;
}

// Per-session in-process lock (one process per home, flock): send, rename, archive and delete of the same session run
// one after another. A message that passed getSession can then never be submitted after a delete committed its flag
// and aborted the session (it would start a run in a hidden session nobody can open or stop).
const locks = new Map<string, Promise<unknown>>();
export function withSessionLock<T>(id: string, fn: () => Promise<T>): Promise<T> {
  const prev = locks.get(id) ?? Promise.resolve();
  const run = prev.catch(() => {}).then(fn);
  const tail = run.catch(() => {});
  locks.set(id, tail);
  tail.then(() => { if (locks.get(id) === tail) locks.delete(id); });
  return run;
}

/** The server's title rule (public/lib.js normalizeTitle is the same, for the UI): throws TitleInvalid. */
export function normalizeTitle(raw: unknown): string {
  if (typeof raw !== "string") throw refuse(TitleInvalid, "title_required", "title must be a string");
  const t = raw.replace(/\s+/g, " ").trim();
  if (!t) throw refuse(TitleInvalid, "title_required", "title is required");
  if (t.length > TITLE_MAX) throw refuse(TitleInvalid, "title_too_long", `title is longer than ${TITLE_MAX} characters`, { params: { max: TITLE_MAX } });
  // unreachable at 80 characters; kept so every stored user text goes through the same fail-closed scan as messages
  if (scanExhausted(t)) throw refuse(TitleInvalid, "title_unscannable", "title cannot be scanned for secrets");
  return t;
}

/**
 * A session's worktree for the browser (rows, /state): the branch (masked like any repository text), or nothing; while
 * it is being made (meta.worktreePending, Stage 6.8j) worktreePending: true instead.
 */
export const worktreeField = (m: any): { worktree?: { branch: string }; worktreePending?: true } =>
  m?.worktree && typeof m.worktree.branch === "string" ? { worktree: { branch: maskAll(m.worktree.branch) } } : m?.worktreePending ? { worktreePending: true } : {};
/** A fork's source for the browser (rows): {sessionId, entryId}, or nothing. */
export const forkedField = (m: any): { forkedFrom?: ForkedFrom } => {
  const f = m?.forkedFrom;
  return f && typeof f.sessionId === "string" && Number.isSafeInteger(f.entryId) ? { forkedFrom: { sessionId: f.sessionId, entryId: f.entryId } } : {};
};
/**
 * A team member's link for its list row (Stage 3.4w, D113: the sidebar's team mark): {kind: "team", sessionId (its lead),
 * name}, or nothing (a subagent's link, which `?all=1` lists, too). A member whose lead was deleted (its link `ended`:
 * Stage 3.5v, D124) has `ended: true` too (Stage 11.3d, D570: the sidebar gathers those in one line, "sessions without a
 * parent"; it nests them under nothing and marks no team on them). From the meta the row reads anyway: no extra read.
 */
export const linkField = (m: any): { link?: { kind: "team"; sessionId: string; name: string; ended?: true } } =>
  m?.parent && linkKind(m.parent) === "team" && NUM_ID.test(String(m.parent.sessionId)) ? { link: { kind: "team", sessionId: String(Number(m.parent.sessionId)), name: maskAll(String(m.parent.name ?? "")), ...(m.parent.ended ? { ended: true as const } : {}) } } : {};
/** A session of the old default project: no stored projectId, or "default" (legacy.ts). */
export const isLegacySession = (m: any): boolean => !(typeof m?.projectId === "string" && m.projectId && m.projectId !== "default");
/**
 * The session's project id: its stored projectId; for a session of the old default project, `legacy` (the project that
 * took it over, legacy.ts), else "" (it belongs to no project: listed under a stand-in group, its tools refused).
 */
export const projectOf = (m: any, legacy?: string): string => (isLegacySession(m) ? legacy ?? "" : m.projectId);

/** `strict` (Stage 13.2w): a storage that cannot be read throws; else the session counts as none, as an unknown id does. */
export async function getSession(agent: Agent, id: string, strict = false) {
  const n = Number(id);
  if (!Number.isSafeInteger(n) || n <= 0) return undefined;
  const conv = await agent.harness.conversation(n as any, context).catch((e) => { if (strict) throw e; return undefined; });
  if (!conv) return undefined;
  const meta = await agent.harness.snapshot(SessionMeta, conv.id, context);
  // Only sessions created through piayn and not deleted: the single predicate, so every per-session route answers 404
  // for a deleted one. Archived sessions are returned (they stay openable via #id).
  return meta?.createdAt && !meta.deletedAt ? conv : undefined;
}

/**
 * Input the server refuses to store (the login-token scan could not cover it; see mask.ts, fail closed). Over HTTP this
 * is unreachable in practice: a message body over 200 KB gets 413 first, and 200 KB cannot exhaust the 1.5 M-hash
 * budget (at most ~200 K windows). It guards direct callers and any future larger limit.
 */
export class InputRejected extends Refusal {
  static override status = 400;
  static override mask = "none" as const;
}

const ownOf = (m: any): OwnModel | undefined => {
  const o = m?.ownModel;
  return o && typeof o.provider === "string" && typeof o.modelId === "string" ? { provider: o.provider, modelId: o.modelId, ...(typeof o.thinkingLevel === "string" ? { thinkingLevel: o.thinkingLevel } : {}) } : undefined;
};

/**
 * The session's meta.modelSet (false for a session without one), its own pick and its project fields (`meta`: what
 * chooseNext needs to find the project's default). `cur` (the conversation's model and level) is stored as the pick
 * when the session has its own model but no stored pick yet: done before a send may write a pin over the
 * conversation's model.
 */
async function readModelChoice(conv: any, cur?: { model?: ModelRef; thinkingLevel?: string }): Promise<{ modelSet: boolean; own?: OwnModel; meta: { createdAt: number; projectId?: string; pip?: true; archify?: true } }> {
  return conv.commit(async (tx: any) => {
    const m = await tx.doc(SessionMeta, conv.id);
    if (!m.createdAt || m.deletedAt) throw new SessionGone("no such session");
    const modelSet = m.modelSet === true;
    if (modelSet && !ownOf(m) && cur?.model) m.ownModel = { provider: cur.model.provider, modelId: cur.model.modelId, ...(cur.thinkingLevel ? { thinkingLevel: cur.thinkingLevel } : {}) };
    return { modelSet, own: modelSet ? ownOf(m) : undefined, meta: { createdAt: m.createdAt, ...(m.projectId !== undefined ? { projectId: m.projectId } : {}), ...(m.pip ? { pip: true as const } : {}), ...(m.archify === true ? { archify: true as const } : {}) } };
  }, context);
}

/** sendMessage's check of the text alone (InputRejected), also run by a resend before its fork exists (resendText). */
export function checkSendable(text: string): void {
  if (scanExhausted(text)) throw refuse(InputRejected, "input_unscannable", `message refused: ${text.length} characters cannot be fully scanned for secrets (token scan budget); send it in smaller parts`);
}
const redactions = (s: string) => s.split("[REDACTED]").length - 1;

// used by src/agent.ts and the modules split from it (agent.ts does not export them)
export { ownOf, readModelChoice, redactions, sessionBusy };

/** Every entry of the session's history (fork-aware: inherited ones too), oldest first; from entry id `from` on when given. */
export async function allEntries(conv: any, from?: number): Promise<any[]> {
  const entries: any[] = [];
  let cursor: unknown;
  do {
    const page = await conv.entries({ order: "ascending", ...(from !== undefined ? { minEntryId: from } : {}) }, EXPORT_PAGE, cursor, context);
    entries.push(...page.items);
    cursor = page.next;
  } while (cursor !== undefined);
  return entries;
}
/** Entries per page when the export reads the whole history (pi-pocket's allEntries uses the same). */
const EXPORT_PAGE = 256;
