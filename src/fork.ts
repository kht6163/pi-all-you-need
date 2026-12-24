// Fork and resend (Stage 5.7s6, review R8 S9 B2: moved from src/agent.ts, which exports these names again): where a
// fork may end, the branch session a fork or a resend makes, what a resend sends again, and a fork's source. It imports
// src/agent.ts for types only (tests/src-modules.test.ts: no value-import cycle).
import { AgentDoc, configure } from "@earendil-works/pi-durable";
import type { Agent } from "./agent.ts";
import { ScheduleDoc } from "./schedules.ts";
import { linkInstructions, withoutLinkInstructions } from "./links.ts";
import { maskAll, maskClip } from "./mask.ts";
import type { ModelRef } from "./provider.ts";
import { Refusal, refuse } from "./refusal.ts";
import { checkSendable, context, forkedField, getSession, redactions, SessionGone, SessionMeta, TITLE_MAX, type ForkedFrom } from "./session-base.ts";
import { SUBAGENT_MESSAGE_KIND } from "./subagents.ts";
import { HISTORY_PAGE, HISTORY_SCAN, isForkable, isUserEntry, uploadOwner, userItem } from "./transcript.ts";
import { ATTACH_ENTRY_KIND, attToken, MAX_ATTACHMENTS } from "./upload.ts";

/**
 * A refused fork (POST /api/sessions/:id/fork): 404 no_such_entry (not an entry of this session's history), 400
 * not_forkable (not one of the assistant's finished answers), 404 no such session (SessionGone covers it otherwise).
 */
export class ForkRefused extends Refusal {
  static override mask = "none" as const;
}
/**
 * The entry a fork of `conv` ends with: one of its visible entries (its own, or one it inherited as a fork; entries()
 * is fork-aware, so another session's entry is never found), an assistant answer that called no tools. ForkRefused
 * otherwise.
 */
export async function forkPoint(conv: any, entryId: number): Promise<any> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) throw refuse(ForkRefused, "bad_entry", "invalid entryId", { status: 400 });
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  if (!entry || Number(entry.id) !== entryId) throw refuse(ForkRefused, "no_such_entry", "no such message in this session", { status: 404 });
  if (entry.kind !== "pi.assistant" || !isForkable(entry.model?.[0])) throw refuse(ForkRefused, "not_forkable", "fork from one of the assistant's finished answers", { status: 400 });
  return entry;
}
/** The " (fork)" a fork's title ends with (a resend's: " (edit)" / " (retry)"); the source's title is cut so the whole fits TITLE_MAX. */
const FORK_SUFFIX = " (fork)";
export const forkTitle = (title: string, suffix = FORK_SUFFIX): string => `${maskClip(title || "(untitled)", TITLE_MAX - suffix.length)}${suffix}`;
/**
 * How a branch differs from its source (branchSession): its title suffix, a model of its own, the resend's request id;
 * (Stage 11.4m, AU2 #2) its worktree about to be made, as createSession's (src/session-meta.ts: meta.worktreePending and
 * meta.worktreeClaim in the creating commit).
 */
export type BranchOptions = { suffix?: string; model?: { ref: ModelRef; thinkingLevel: string }; requestId?: string; worktreePending?: boolean; worktreeClaim?: string };
/** How many resend request ids a session's meta remembers (resends). */
export const RESENDS_KEEP = 20;
/**
 * Fork session `src` at its entry `entryId` (Stage 2.3e; adapted from pi-pocket (MIT) commands.ts fork): a new
 * session of the same project whose history is the source's through that entry (pi-durable conv.fork: the entries
 * stay the parent's, the agent document as of the entry: its model, thinking level, instructions). Its meta is new
 * (SessionMeta forks "initial"): title "<title> (fork)", forkedFrom, the source's project (resolved: a session of the
 * old default project has none stored), its model choice (modelSet / ownModel: else the default would replace the
 * inherited model on the first send) and stoppedTasks (inherited stopped answers keep saying "Stopped."). Its cwd is
 * the project root `root.path`, also when the source works in a worktree: meta.worktree and a worktree cwd go together
 * (the pill, Remove worktree, the source's delete removing the folder), so a fork gets a worktree of its own or none
 * (the route makes it, attachWorktree). The caller checked the project (projects.exclusive) and forkPoint.
 */
export async function forkSession(agent: Agent, src: any, entryId: number, root: { id: string; path: string }, o: Pick<BranchOptions, "worktreePending" | "worktreeClaim"> = {}) {
  return branchSession(agent, src, entryId, root, o);
}
/**
 * forkSession at any visible entry `at` (Stage 2.3f: a resend forks just before a user message, whatever entry that
 * is), or, with `at` undefined (the message was the session's first), a new session with none of its history: the
 * source's current model, thinking level and instructions, forkedFrom.entryId 0. `o.model`: the branch's own model
 * (modelSet / ownModel and the agent's model and level, all in the creating commit). `o.requestId`: recorded in the
 * source's meta (resends) in that same commit, so resendFork finds this branch for a repeated request.
 */
export async function branchSession(agent: Agent, src: any, at: number | undefined, root: { id: string; path: string }, o: BranchOptions = {}) {
  const meta: any = await agent.harness.snapshot(SessionMeta, src.id, context);
  if (!meta?.createdAt || meta.deletedAt) throw new SessionGone("no such session");
  const now = Date.now();
  const model = o.model ? { model: { provider: o.model.ref.provider, modelId: o.model.ref.modelId }, thinkingLevel: o.model.thinkingLevel as any } : {};
  const init = async (tx: any, id: any) => {
    Object.assign(await tx.doc(SessionMeta, id), {
      title: forkTitle(meta.title ?? "", o.suffix), createdAt: now, updatedAt: now,
      ...(root.id ? { projectId: root.id } : {}),
      forkedFrom: { sessionId: String(src.id), entryId: at ?? 0 },
      ...(o.model ? { modelSet: true, ownModel: { ...model.model!, thinkingLevel: o.model.thinkingLevel } }
        : { ...(meta.modelSet ? { modelSet: true } : {}), ...(meta.ownModel ? { ownModel: structuredClone(meta.ownModel) } : {}) }),
      ...(at !== undefined && Array.isArray(meta.stoppedTasks) && meta.stoppedTasks.length ? { stoppedTasks: [...meta.stoppedTasks] } : {}),
      ...(at !== undefined && meta.pipRelayed === true ? { pipRelayed: true } : {}), // (its history may hold PiP's messages, Stage 3.7v)
      ...(at !== undefined && meta.archify === true ? { archify: true } : {}), // (its history may hold the /skill:archify request, Stage 3.9h)
      ...(at !== undefined && meta.design === true ? { design: true } : {}), // (its history may hold design work, Stage 4.0a; the design folder starts empty)
      ...(Array.isArray(meta.tags) && meta.tags.length ? { tags: meta.tags.filter((x: unknown) => typeof x === "string") } : {}), // (Stage 3.8h: the same work's branch stays in a filtered list)
      ...(o.worktreePending ? { worktreePending: now } : {}), ...(o.worktreeClaim ? { worktreeClaim: o.worktreeClaim } : {}),
    });
    if (o.requestId !== undefined) {
      const sm = await tx.doc(SessionMeta, src.id);
      if (!sm.createdAt || sm.deletedAt) throw new SessionGone("no such session");
      sm.resends = [...(Array.isArray(sm.resends) ? sm.resends : []), { requestId: o.requestId, id: String(id) }].slice(-RESENDS_KEEP);
    }
  };
  // a linked session's branch is a top-level session (meta.parent is not copied): its restrictions, which live in its
  // agent document (a subagent's: no subagent tool, its instructions, subagents.ts spawn), do not come along (Stage
  // 3.2h; links.ts linkInstructions per kind, 3.3f)
  // (withoutLinkInstructions, Stage 3.3g: a team member's instructions are its own, then its lead's, which stay)
  const child = linkInstructions(meta.parent);
  if (at !== undefined) return src.fork(at, { ownership: { kind: "ownerless" }, agent: { cwd: root.path, ...model, ...(child !== undefined ? { tools: null } : {}) }, init: async (tx: any, id: any) => {
    await init(tx, id);
    // (Stage 6.0p, D335) a repeat of the source compacts now: its cut is in the settings a fork takes, so the fork gets
    // the source's own ones back (the schedules stay the source's: a fork starts with none, nothing would give them back)
    const marked = Object.values(((await tx.doc(ScheduleDoc, src.id)) as any)?.items ?? {}).find((x: any) => x?.compacting !== undefined) as any;
    if (marked) await configure(tx, id, { compaction: marked.compacting.restore ?? null });
    // the instructions as of the entry: the linked session's part dropped while it is still there (a person's own stay)
    if (child !== undefined) {
      const a: any = await tx.doc(AgentDoc, id).catch(() => undefined);
      const rest = a ? withoutLinkInstructions(meta.parent, a.instructions) : undefined;
      if (a && rest !== a.instructions) await configure(tx, id, { instructions: (rest as string | null) || null });
    }
  } }, context);
  const cur = await src.agent(context);
  const kept = withoutLinkInstructions(meta.parent, cur?.instructions);
  return agent.harness.createConversation({
    ownership: { kind: "ownerless" },
    agent: {
      ...(cur?.model ? { model: cur.model } : {}), ...(cur?.thinkingLevel ? { thinkingLevel: cur.thinkingLevel } : {}),
      ...(typeof kept === "string" && kept ? { instructions: kept } : {}),
      cwd: root.path, ...model,
    },
    init,
  }, context);
}
/** The live session a resend with this request id already made from `src` (meta.resends), else undefined. */
export async function resendFork(agent: Agent, src: any, requestId: string): Promise<any> {
  const meta: any = await agent.harness.snapshot(SessionMeta, src.id, context);
  const hit = (Array.isArray(meta?.resends) ? meta.resends : []).findLast((r: any) => r?.requestId === requestId);
  return hit ? getSession(agent, String(hit.id)) : undefined;
}
/** `command`: the message was a typed template / skill (Stage 2.5e): what was typed; `text` is then its expansion. */
export type ResendCommand = { kind: "template" | "skill"; name: string; typed: string; skills: string[] };
export type ResendPoint = { entryId: number; at?: number; text: string; attachments: { name: string; display: string }[]; owner?: string; command?: ResendCommand };
/** What a resend sends again: a user message, or a parent agent's message in a subagent (Stage 4.7n: its card; the fork is the person's). */
const isResendable = (e: any) => isUserEntry(e) || e?.kind === SUBAGENT_MESSAGE_KIND;
/**
 * The user message a resend sends again (Stage 2.3f; adapted from pi-pocket (MIT) commands.ts resend): entry
 * `entryId` when it is one (pi.user, or piayn.user with attachments); for an answer (pi.assistant: Retry on its model
 * error or cut-off note), the newest user message before it. `at`: the newest visible entry before that message (the
 * fork ends there; undefined when it was the first), `text` what the user typed as stored (execution-masked), and the
 * attachments to send again: their names and the session whose uploads folder holds them (owner). ForkRefused:
 * bad_entry 400, no_such_entry 404, not_resendable 400 (another kind, or no user message before the answer).
 */
export async function resendPoint(conv: any, entryId: number): Promise<ResendPoint> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) throw refuse(ForkRefused, "bad_entry", "invalid entryId", { status: 400 });
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  let entry = page.items?.[0];
  if (!entry || Number(entry.id) !== entryId) throw refuse(ForkRefused, "no_such_entry", "no such message in this session", { status: 404 });
  if (entry.kind === "pi.assistant") {
    // the answer's prompt: the newest user message before it (pages newest first, at most HISTORY_SCAN entries)
    let cursor: unknown, seen = 0, found: any;
    do {
      const p = await conv.entries({ maxEntryId: entryId - 1 }, HISTORY_PAGE, cursor, context);
      found = (p.items ?? []).find(isResendable);
      seen += (p.items ?? []).length;
      cursor = p.next;
    } while (!found && cursor !== undefined && seen < HISTORY_SCAN);
    if (!found) throw refuse(ForkRefused, "not_resendable", "no message of yours before this answer", { status: 400 });
    entry = found;
  } else if (!isResendable(entry)) throw refuse(ForkRefused, "not_resendable", "send one of your messages again", { status: 400 });
  const id = Number(entry.id);
  const prev = (await conv.entries({ maxEntryId: id - 1 }, 1, undefined, context)).items?.[0];
  const item: any = userItem(entry.model?.[0]?.content, entry);
  const refs = entry.kind === ATTACH_ENTRY_KIND && Array.isArray(entry.data?.attachments) ? entry.data.attachments.slice(0, MAX_ATTACHMENTS) : [];
  const owner = refs.map((a: any) => uploadOwner(a).owner).find((x: any) => x !== undefined);
  return {
    entryId: id, ...(prev ? { at: Number(prev.id) } : {}), text: String(item.text ?? ""),
    attachments: refs.filter((a: any) => typeof a?.name === "string").map((a: any) => ({ name: a.name, display: String(a.display ?? a.name), ...attToken(a.token) })),
    ...(owner ? { owner } : {}), ...(item.command ? { command: item.command } : {}),
  };
}
/**
 * The text a resend sends: the stored one when `edited` is absent or what the user saw of it (the display-masked text,
 * ends trimmed): an edit that changes nothing is the same as sending the message again, and keeps the stored values
 * behind its [REDACTED] parts. An edit that keeps a display-masked part (more [REDACTED] than stored) is refused
 * (text_masked), as for instructions: the literal would replace the real value. Empty with no attachments:
 * text_required. An edit sendMessage would refuse (checkSendable: InputRejected) is refused here already.
 * A typed template / skill (point.command, Stage 2.5e): the Edit dialog shows what was typed, so that (display-masked)
 * is unchanged too, and the stored expansion is sent again with its command; an edit is checked against what was typed
 * (the caller expands an edited "/name ..." again).
 */
export function resendText(point: ResendPoint, edited: unknown): { text: string; edited: boolean; command?: ResendCommand } {
  if (edited !== undefined && typeof edited !== "string") throw refuse(ForkRefused, "bad_text", "text must be text", { status: 400 });
  const shown = maskAll(point.text), typed = point.command?.typed;
  const same = { text: point.text, edited: false, ...(point.command ? { command: point.command } : {}) };
  if (edited === undefined || edited.trim() === shown.trim()) return same;
  if (typed !== undefined && edited.trim() === maskAll(typed).trim()) return same;
  const base = typed ?? point.text; // what the user edited
  if (maskAll(base) !== base && redactions(edited) > redactions(base)) throw refuse(ForkRefused, "text_masked", "the message keeps hidden ([REDACTED]) parts", { status: 400 });
  if (!edited.trim() && !point.attachments.length) throw refuse(ForkRefused, "text_required", "text is required", { status: 400 });
  checkSendable(edited); // as sendMessage, before the fork exists (InputRejected: 400 input_unscannable)
  return { text: edited, edited: true };
}
/**
 * A fork's source for /state: {sessionId, entryId, title (display-masked; "" when untitled), gone (deleted, or no
 * longer a piayn session)}; undefined when the session is not a fork.
 */
export async function forkedFromInfo(agent: Agent, conv: any): Promise<(ForkedFrom & { title: string; gone: boolean }) | undefined> {
  const meta: any = await agent.harness.snapshot(SessionMeta, conv.id, context).catch(() => undefined);
  const f = forkedField(meta).forkedFrom;
  if (!f) return undefined;
  const src = await getSession(agent, f.sessionId).catch(() => undefined);
  const sm: any = src ? await agent.harness.snapshot(SessionMeta, src.id, context).catch(() => undefined) : undefined;
  return { ...f, title: sm ? maskAll(sm.title || "") : "", gone: !src };
}

/**
 * `id` is one of the sessions `conv` was forked from (its source, the source's source, ...), deleted ones included (a
 * delete is a tombstone: the meta stays). At most FORK_WALK_MAX steps, so a broken chain cannot loop.
 */
const FORK_WALK_MAX = 64;
export async function isForkAncestor(agent: Agent, conv: any, id: string): Promise<boolean> {
  let at = String(conv.id);
  for (let i = 0; i < FORK_WALK_MAX; i++) {
    const meta: any = await agent.harness.snapshot(SessionMeta, Number(at) as any, context); // (Stage 13.3g: a storage that cannot be read throws; a session no longer stored has none)
    const f = forkedField(meta).forkedFrom;
    if (!f || !/^\d+$/.test(f.sessionId)) return false;
    if (f.sessionId === id) return true;
    at = f.sessionId;
  }
  return false;
}
