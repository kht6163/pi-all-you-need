// The transcript's view (Stages 5.7s2-5.7s4, review R8 S9: moved from src/agent.ts, which exports the names it exported
// before again, so the modules importing them from there are as they were): the entry kind -> item converter table and
// the helpers the converters share, every kind's converter (a new kind registers in the kinds section below, D306), and
// the core: summarize (entries -> items, masked and cut), the meter's numbers, earlier history, a tool's full output and
// images. It imports src/agent.ts for types only (tests/src-modules.test.ts: no value-import cycle).
import { calculateContextTokens, estimateContextTokens, estimateMessageTokens } from "@earendil-works/pi-ai/utils/estimate";
import { ARCHIFY_TOOL, archifyCall } from "./archify-tool.ts";
import { ASK_TOOL, askCall } from "./ask.ts";
import { BACKGROUND_ENTRY_KIND, BG_KIND_NAME, BG_NEXT_PART, BG_STATUSES, BG_TELL_MAX } from "./background.ts";
import { CODEMODE_TOOL_NAME, codemodeCalls } from "./codemode.ts";
import { compactionPolicyFor, type CompactionSettings } from "./compaction.ts";
import { DESIGN_TOOL, designCall } from "./design/tool.ts";
import { entryViewTable, type Stamp } from "./features/entry-views.ts";
import { GOAL_CHECK_NOTES, GOAL_ENTRY_KIND, GOAL_EVENTS, GOAL_PREFIX, goalCheckNote, goalEntryText, MAX_CHECKS, type GoalEvent } from "./goals.ts";
import { TODO_ENTRY_KIND, todoNudgeIds } from "./work-gate.ts"; // the todo waking's notes (Stage 11.9x, D606)
import { WEB_TOOLS, webCall } from "./webtools/card.ts"; // the web tools' cards (Stage 12.4g, D637)
import { NUM_ID } from "./ids.ts";
import { isLimitResend } from "./limit-gate.ts";
import { parked } from "./live-now.ts";
import { clipMasked, containsKnownSecret, DISPLAY_MAX_CHARS, maskAll, maskAllClipped, maskClip, maskDeep, type MaskMemo } from "./mask.ts";
import { mcpCardOf, type McpCard } from "./mcp/tools.ts";
import { memoryCall, REMEMBER_TOOL } from "./memory.ts";
import { responseSpeed } from "./models.ts";
import { PIP_REPORT_KIND, PIP_REPORT_STATUSES, VIA_PREFIX } from "./pip.ts";
import { PR_COMMENT_ENTRY_KIND, PR_COMMENT_TOOL, prCommentCall, prCommentNote } from "./pr-comment.ts";
import { PR_REPORT_ENTRY_KIND, PR_WATCH_ENTRY_KIND, prUrlParts } from "./pr-watch.ts";
import { progressCall, PROGRESS_TOOL } from "./progress.ts";
import { TODO_TOOL } from "./todo.ts"; // (Stage 11.9r, D598) its cards draw as the progress tool's did
import { PUSH_ENTRY_KIND, pushNote } from "./push.ts";
import { COMMIT_ENTRY_KIND, commitNote } from "./commit.ts";
import { PR_CREATE_ENTRY_KIND, prCreateNote } from "./pr-create.ts";
import { TIME_GAP_ENTRY_KIND, timeGapOf } from "./time-gap.ts";
import { SCHEDULE_ENTRY_KIND, SCHEDULED_PREFIX, scheduleNoteText, scheduleSkipText, SKIP_TEXT } from "./schedules.ts";
import { context } from "./session-base.ts";
import { SHELL_ENTRY_KIND, SHELL_STATUSES, type ShellStatus } from "./shell.ts";
import { SPEND_ENTRY_KIND, spendStopText } from "./spend.ts";
import { REPORT_ENTRY_KIND, SUBAGENT_ENTRY_KIND, SUBAGENT_MESSAGE_KIND, SUBAGENT_TOOL, type ReportStatus } from "./subagents.ts";
import { FEEDBACK_ENTRY_KIND } from "./feedback.ts"; // a person's Work map feedback (Stage 12.2d, D623)
import { MEMBER_ENTRY_KIND, MESSAGE_ENTRY_KIND, STOP_ENTRY_KIND, TEAM_NOTES, teamMessageParts, teamStopText } from "./teams.ts";
import { ATTACH_ENTRY_KIND, attToken, MAX_ATTACHMENTS, sniffImage, UPLOAD_MAX_BYTES, type ImageMime } from "./upload.ts";
import { WORKFLOW_ENTRY_KIND, workflowCall } from "./workflows.ts";

/**
 * The transcript's entry kind -> item converters (Stage 3.0y, src/features/entry-views.ts): viewItems hands each entry
 * to its kind's converter. A feature registers its kind in the kinds section below, with the note codes it emits.
 */
const entryViews = entryViewTable();
/** The kinds the transcript shows (tests: the fixture covers each). */
export const entryViewKinds = (): string[] => entryViews.kinds();
/** Every note code the transcript can emit (tests: each has a `note.<code>` text in every dictionary). */
export const noteCodes = (): string[] => entryViews.noteCodes();

const textOf = (content: any) => typeof content === "string" ? content
  : (content ?? []).filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
/**
 * The session whose uploads folder holds an attachment: the <id> of its stored path <prefix>/<id>/<name> (either
 * prefix). A fork's inherited messages hold the source's files (Stage 2.3e), so the thumbnail URL names that session
 * (GET /uploads/<name>?from=<owner>, allowed for the fork's ancestors only). Nothing for a path of another shape.
 */
export const uploadOwner = (a: any): { owner?: string } => {
  const m = typeof a?.path === "string" ? /(?:^|\/)(\d{1,15})\/([^/]+)$/.exec(a.path) : null;
  return m && m[2] === a.name ? { owner: m[1] } : {};
};
/**
 * A user item for the UI. A message with attachments (entry kind piayn.user) shows only what the user typed (its first
 * text part, when userText says there was one) plus the references from the entry data: the note for the model and
 * the image parts never go into state (image base64 would be resent on every change).
 */
const userItem = (content: any, entry: any) => {
  if (entry?.kind !== ATTACH_ENTRY_KIND) return { type: "user", text: textOf(content) };
  const data = entry.data ?? {};
  const first = Array.isArray(content) ? content.find((p: any) => p?.type === "text") : undefined;
  const text = data.userText ? (typeof content === "string" ? content : String(first?.text ?? "")) : "";
  const attachments = (Array.isArray(data.attachments) ? data.attachments : []).slice(0, MAX_ATTACHMENTS).map((a: any) => ({
    name: String(a?.name ?? ""), display: String(a?.display ?? a?.name ?? ""), size: Number(a?.size) || 0, mime: String(a?.mime ?? ""), image: a?.image === true, sent: a?.sent === true,
    ...uploadOwner(a), ...attToken(a?.token),
  }));
  // a typed template / skill command (Stage 2.5e): what was typed, shown with the text it became folded below it
  const c = data.command;
  // (Stage 12.7b, D659) with the skills it expanded (an entry from before: a skill command's one name)
  const skills = c && Array.isArray(c.skills) ? c.skills.filter((x: unknown) => typeof x === "string") : c?.kind === "skill" ? [String(c.name ?? "")] : [];
  const command = c && typeof c.typed === "string" && (c.kind === "template" || c.kind === "skill") ? { command: { kind: c.kind, name: String(c.name ?? ""), typed: c.typed, skills } } : {};
  // a scheduled message (Stage 2.5k): the text without the prefix the model got, and the mark
  // (one PiP scheduled into a session, Stage 3.3h: its VIA_PREFIX after that prefix goes too, and it is marked via "pip")
  if (data.scheduled) {
    const t = text.startsWith(SCHEDULED_PREFIX) ? text.slice(SCHEDULED_PREFIX.length) : text;
    return { type: "user", text: t.startsWith(VIA_PREFIX) ? t.slice(VIA_PREFIX.length) : t, attachments, ...command, scheduled: true, ...(t.startsWith(VIA_PREFIX) ? { via: "pip" } : {}) };
  }
  // a message PiP sent (Stage 3.3h): the text without the prefix the model got, and the mark
  if (data.via === "pip") return { type: "user", text: text.startsWith(VIA_PREFIX) ? text.slice(VIA_PREFIX.length) : text, attachments, ...command, via: "pip" };
  return { type: "user", text, attachments, ...command };
};
/**
 * An item's origin (Stage 2.3c): the pi-durable entry id it came from and its time `at` (ms): the message timestamp
 * pi-durable / pi-ai stamp on every user, assistant and tool-result message (for a display-only entry without one,
 * `timed.at`), kept only when positive and within the Date range (so the browser can format it). Left out when
 * unknown, so an item without them is what it was before. The client's reconcile keys do not use them
 * (PiaynLib.itemKeys): a live answer, which has no entry yet, keeps its node when it is stored.
 */
const stamp = (entry: any, timed: any): Stamp => {
  const id = Number(entry?.id), at = timed?.timestamp ?? timed?.at;
  return { ...(entry?.id !== undefined && Number.isFinite(id) ? { entryId: id } : {}), ...(typeof at === "number" && Number.isFinite(at) && at > 0 && at <= 8.64e15 ? { at } : {}) };
};

// ---- the features' entry kinds (Stage 5.7s3: moved from src/agent.ts, registered in the order agent.ts did)
// A scheduled message that could not be sent (Stage 2.5k): a note with the reason's code. A repeat's skipped turn
// (Stage 4.9m, D257): a note with its text (display-masked, SKIP_TEXT characters) and how many; the skips of one
// schedule right after each other (nothing shown between them) fold into the first one's line, counted. (Stage 5.1b)
// A skip because a Stop held its last message (`held`): its own code and line, folded with the same kind only.
entryViews.register(SCHEDULE_ENTRY_KIND, {
  notes: ["schedule_queue_full", "schedule_failed", "schedule_skipped", "schedule_skipped_held"],
  view: (entry, { items, message }) => {
    if (entry.data?.event === "skipped") {
      const id = String(entry.data.id ?? ""), text = String(entry.data.text ?? "").slice(0, SKIP_TEXT);
      const held = entry.data.held === true, code = held ? "schedule_skipped_held" : "schedule_skipped";
      const last = items[items.length - 1];
      if (last?.type === "note" && last.code === code && last.params?.id === id) {
        last.params.count += 1;
        last.text = scheduleSkipText(last.params.text, last.params.count, held);
        return;
      }
      items.push({ type: "note", code, params: { id, text, count: 1 }, text: scheduleSkipText(text, 1, held), ...stamp(entry, entry.data) });
      return;
    }
    if (entry.data?.event !== "failed") return;
    const code = String(entry.data.code ?? "send_failed");
    items.push({ type: "note", code: code === "queue_full" ? "schedule_queue_full" : "schedule_failed", params: { reason: code }, text: scheduleNoteText(code), ...stamp(entry, message ?? entry.data) });
  },
});
// A goal set, dropped, met or given up (Stage 2.5j): a note; a given-up one has the last check's output folded
entryViews.register(GOAL_ENTRY_KIND, {
  notes: GOAL_EVENTS.map((e) => `goal_${e}`),
  view: (entry, { items, message }) => {
    if (!entry.data || typeof entry.data.command !== "string") return;
    const d = entry.data, event: GoalEvent = GOAL_EVENTS.includes(d.event) ? d.event : "set";
    const params = { command: d.command, tries: Number(d.tries) || 0, max: Number(d.max) || MAX_CHECKS, code: Number(d.code ?? -1) };
    items.push({ type: "note", code: `goal_${event}`, params, text: goalEntryText(event, d.command, params.tries, params.max, params.code).replace(GOAL_PREFIX, ""), ...(typeof d.tail === "string" && d.tail ? { output: d.tail } : {}), ...stamp(entry, message ?? d) });
  },
});
// (Stage 11.9x, D606, src/work-gate.ts) the todo waking stopped: the plan did not move, or the worktree folder is gone
entryViews.register(TODO_ENTRY_KIND, {
  notes: ["todo_stalled", "todo_paused_gone"],
  view: (entry, { items, message }) => {
    const d = entry.data;
    if (d?.event !== "stalled" && d?.event !== "paused_gone") return;
    const ids = (Array.isArray(d.ids) ? d.ids : []).filter((x: unknown) => typeof x === "string").slice(0, 20).join(", ");
    const text = d.event === "stalled" ? `Steps are still open but nothing moved, so it stopped: ${ids}.` : "The worktree folder is gone, so the plan is not continued.";
    items.push({ type: "note", code: `todo_${d.event}`, params: { ids }, text, ...stamp(entry, message ?? d) });
  },
});
/**
 * The transcript note of a worktree change (Stage 2.3b): a display-only entry {event: "created" | "removed", branch,
 * skipped?} with no model message (pi-durable appends it at once, even mid-run, and it starts no run). The model learns
 * its new folder from the cwd section, which pi-durable patches into the context when it changes.
 */
export const WORKTREE_ENTRY_KIND = "piayn.worktree";
// its note: the session moved into its own worktree, or out of it (Remove worktree; the branch stays). No model message,
// so its time is the data's own (at, written since Stage 2.3c; older notes have none)
entryViews.register(WORKTREE_ENTRY_KIND, {
  notes: ["worktree_created", "worktree_created_skipped", "worktree_removed", "worktree_removed_gone", "worktree_remade", "worktree_remade_new"],
  view: (entry, { items }) => {
    if (!entry.data || typeof entry.data.branch !== "string") return;
    const d = entry.data, branch = d.branch, skipped = Number(d.skipped) || 0;
    const w = stamp(entry, d);
    // (Stage 11.9t, D601) branchGone: its branch went too (no commit of its own)
    if (d.event === "removed" && d.branchGone === true) items.push({ type: "note", code: "worktree_removed_gone", params: { branch }, text: `Removed the worktree; the branch ${branch} was deleted too (all its commits are in other branches), and the session works in the project folder again.`, ...w });
    // (Stage 11.9w, D605) its folder deleted outside piayn, made again: on its branch, or (fresh) a new one from the project's HEAD
    else if (d.event === "remade" && d.fresh === true) items.push({ type: "note", code: "worktree_remade_new", params: { branch, was: String(d.was ?? "") }, text: `Made a new worktree on branch ${branch} from the project's HEAD (the folder and its branch ${String(d.was ?? "")} were gone).`, ...w });
    else if (d.event === "remade") items.push({ type: "note", code: "worktree_remade", params: { branch }, text: `Made the worktree again from branch ${branch}; what was uncommitted in the folder is lost.`, ...w });
    else if (d.event === "removed") items.push({ type: "note", code: "worktree_removed", params: { branch }, text: `Removed the worktree; the branch ${branch} stays, and the session works in the project folder again.`, ...w });
    else if (skipped) items.push({ type: "note", code: "worktree_created_skipped", params: { branch, count: skipped }, text: `Working in its own git worktree on branch ${branch}. ${skipped} new file(s) were too big to copy.`, ...w });
    else items.push({ type: "note", code: "worktree_created", params: { branch }, text: `Working in its own git worktree on branch ${branch}.`, ...w });
  },
});
/**
 * The transcript note of a revert from the Changes view (Stage 2.5a; after pi-pocket (MIT) commands.ts note): an entry
 * {path, kind: "restored" | "deleted", at} WITH a model message ("[note] The user …"), so the agent learns it at its next
 * request (pi-durable appends a passive write at once and starts no run). The caller holds the session lock and
 * checked the session is not working.
 */
export const REVERT_ENTRY_KIND = "piayn.revert";
// its note: a file reverted from the Changes view (Stage 2.5a); its model message tells the agent
entryViews.register(REVERT_ENTRY_KIND, {
  notes: ["file_reverted", "file_reverted_deleted"],
  view: (entry, { items, src }) => {
    if (!entry.data || typeof entry.data.path !== "string") return;
    const path = entry.data.path, deleted = entry.data.kind === "deleted";
    items.push({ type: "note", code: deleted ? "file_reverted_deleted" : "file_reverted", params: { path }, text: deleted ? `Reverted ${path}: it was new since the last commit and is deleted.` : `Reverted ${path} to the last commit.`, ...src });
  },
});
/**
 * The transcript note of a branch switch from the branch picker (Stage 3.1e): an entry {from, to, created, by?, at}
 * WITH a model message ("[note] …"), like a revert's, so the model's next request sees that the folder's files are now
 * another branch's (its cwd does not change, so no prompt section would). `by`: the session that switched the shared
 * folder (the project root, or a worktree an owner shares with its subagents), on the note every other session working
 * in that folder gets. Written passively (no run starts).
 */
export const BRANCH_ENTRY_KIND = "piayn.branch";
// its note: switched to another branch, a new branch made from HEAD, or the shared folder (the project root, or a
// worktree shared with subagents) switched by another session
entryViews.register(BRANCH_ENTRY_KIND, {
  notes: ["branch_switched", "branch_created", "branch_switched_by"],
  view: (entry, { items, src }) => {
    const d = entry.data;
    if (!d || typeof d.to !== "string") return;
    const from = typeof d.from === "string" ? d.from : "", to = d.to;
    if (typeof d.by === "string") items.push({ type: "note", code: "branch_switched_by", params: { from, to, session: d.by }, text: `Session ${d.by} switched this folder from ${from} to ${to}.`, ...src });
    else if (d.created) items.push({ type: "note", code: "branch_created", params: { from, to }, text: `Made the branch ${to} from ${from} and switched to it.`, ...src });
    else items.push({ type: "note", code: "branch_switched", params: { from, to }, text: `Switched the branch from ${from} to ${to}.`, ...src });
  },
});
// A command the user ran from the composer (Stage 3.1c, src/shell.ts): its card (item type "shell"). With "!" its
// model message tells the agent; "!!" has none (display-only), so its time is the data's own.
entryViews.register(SHELL_ENTRY_KIND, {
  view: (entry, { items, message }) => {
    const d = entry.data;
    if (!d || typeof d.command !== "string") return;
    const status: ShellStatus = SHELL_STATUSES.includes(d.status) ? d.status : "done";
    items.push({
      type: "shell", command: d.command, context: d.context === true, status, code: typeof d.code === "number" ? d.code : null,
      ms: Number(d.ms) || 0, output: typeof d.output === "string" ? d.output : "", ...(d.truncated ? { truncated: true } : {}),
      ...(typeof d.error === "string" && d.error ? { error: d.error } : {}), ...(d.origin === "setup" ? { origin: "setup" } : {}), ...stamp(entry, message ?? d),
    });
  },
});
// Background tasks (Stage 3.9v, D180, src/background.ts): a task's message to the agent when it ended (item type
// "background": the task, how it ended, how long it ran, the end of its output; the message's text folded under it).
// Stage 4.3a (D203): a message of several tasks that ended together (data {tasks}) is a card each, marked as one group
// (group: how many, gi: its place), each with its own part of the message's text. Stage 4.6f (D217): and how many of
// them did not exit with code 0 (groupFailed: the group's title line says so).
entryViews.register(BACKGROUND_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data;
    const list = (Array.isArray(d?.tasks) ? d.tasks.slice(0, BG_TELL_MAX) : [d]).filter((x: any) => x && typeof x.task === "string" && typeof x.command === "string");
    if (!list.length) return;
    const whole = textOf(message?.content), cut = list.length > 1 ? whole.split(BG_NEXT_PART) : [whole];
    const status = (x: any) => BG_STATUSES.includes(x.status) ? x.status : "exited", code = (x: any) => typeof x.code === "number" ? x.code : null;
    const failed = list.filter((x: any) => !(status(x) === "exited" && code(x) === 0)).length;
    list.forEach((x: any, i: number) => items.push({
      type: "background", task: x.task.slice(0, 40), command: x.command, status: status(x), ...(x.by === "person" ? { by: "person" } : {}), // (a person's stop, Stage 4.9l)
      code: code(x), ms: Number(x.ms) || 0, output: typeof x.output === "string" ? x.output : "",
      ...(x.clipped ? { clipped: true } : {}), text: cut.length === list.length ? cut[i] : i ? "" : whole,
      // (Stage 9.5i, D451) a kind's task: its kind and the kind's own data (src/background.ts bgEndParts)
      ...(typeof x.kind === "string" && BG_KIND_NAME.test(x.kind) ? { kind: x.kind, ...(x.detail && typeof x.detail === "object" && !Array.isArray(x.detail) ? { detail: x.detail } : {}) } : {}),
      ...(list.length > 1 ? { group: list.length, gi: i, groupFailed: failed } : {}), ...src,
    }));
  },
});
// Subagents (Stage 3.2h, src/subagents.ts): a spawn's card in the parent (item type "subagent": the child's name and
// session; its status comes with the state's `subagents`), display-only, so its time is the data's own; and the parent's
// batched report message (item "subagent-report": who reported what, the message's text folded under it).
const REPORT_STATUSES: readonly ReportStatus[] = ["answered", "failed", "stopped", "stalled"]; // ("stalled": the stall watch, Stage 5.0g)
/** A card's agent definition (Stage 3.9l, src/subagents.ts CardAgent), checked; undefined when there is none. */
function cardAgent(a: any): { name: string; scope: "global" | "project"; over?: string[]; by?: "person" } | undefined {
  if (!a || typeof a.name !== "string" || !/^[a-z0-9][a-z0-9-]{0,39}$/.test(a.name)) return undefined;
  const over = Array.isArray(a.over) ? a.over.filter((x: unknown) => ["model", "thinking", "toolset", "instructions", "extraInstructions"].includes(x as string)) : [];
  return { name: a.name, scope: a.scope === "global" ? "global" : "project", ...(over.length ? { over } : {}), ...(a.by === "person" ? { by: "person" as const } : {}) };
}
entryViews.register(SUBAGENT_ENTRY_KIND, {
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || typeof d.name !== "string" || typeof d.sessionId !== "string") return;
    // (Stage 3.9l, D174) the agent definition it came from, and a person's "@<agent>" call: what they wrote, before it
    // (kept cards: since Stage 12.7a, D658, an "@<agent>" is a message asking the model, src/features/messages.ts)
    const agent = cardAgent(d.agent);
    if (agent?.by === "person" && typeof d.text === "string") items.push({ type: "agent-call", agent: agent.name, text: maskAll(d.text), sessionId: d.sessionId, ...stamp(entry, d) });
    items.push({ type: "subagent", name: d.name, sessionId: d.sessionId, ...(agent ? { agent } : {}), ...stamp(entry, d) });
  },
});
entryViews.register(REPORT_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const reports = (Array.isArray(entry.data?.reports) ? entry.data.reports : []).slice(0, 50).filter((r: any) => typeof r?.name === "string")
      .map((r: any) => ({ name: r.name, sessionId: String(r.sessionId ?? ""), status: REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
    items.push({ type: "subagent-report", reports, text: textOf(message?.content), ...src });
  },
});
// a workflow run's card (Stage 5.2k, D276, src/workflows.ts; item "workflow": its run id and name; its nodes come with
// the state's `workflows`), display-only
entryViews.register(WORKFLOW_ENTRY_KIND, {
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || typeof d.run !== "string" || !/^wf\d{1,9}$/.test(d.run)) return;
    items.push({ type: "workflow", run: d.run, ...(typeof d.name === "string" && d.name ? { name: maskClip(d.name, 80) } : {}), ...(Number.isSafeInteger(d.nodes) && d.nodes > 0 ? { nodes: d.nodes } : {}), ...stamp(entry, d) });
  },
});
// the parent agent's message in a subagent (Stage 4.7n, D226; after pi-pocket (MIT) 10303069): the parent's card (item
// "subagent-message": its session, the message as sent), not a user bubble as if the person had typed it
entryViews.register(SUBAGENT_MESSAGE_KIND, {
  view: (entry, { items, message, src }) => {
    const fromId = String(entry.data?.fromId ?? "");
    items.push({ type: "subagent-message", fromId: NUM_ID.test(fromId) ? fromId : "", text: textOf(message?.content), ...src });
  },
});
// (Stage 12.2d, D623, src/feedback.ts) a person's feedback on a Work map node: in the session that gets it, its message
// (item "feedback": what the person wrote, not the frame its model reads; fromId: the parent's session when it came from
// there); in the parent, when another session got it, a display-only card (to: {kind, name, sessionId}). Both: feedback
// (its id in the parent's FeedbackDoc), step and title (the to-do node), reopened (a person's redo reopened it).
// (Stage 12.2e) A workflow's node gets it too: to {kind "workflow", name: the node, run, sessionId}.
const FEEDBACK_TO = ["subagent", "team", "workflow"];
entryViews.register(FEEDBACK_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data ?? {};
    const base = {
      type: "feedback", feedback: Number.isSafeInteger(d.feedback) ? d.feedback : 0, text: maskAll(String(d.text ?? "")),
      ...(typeof d.step === "string" && /^[a-z0-9][a-z0-9-]{0,29}$/.test(d.step) ? { step: d.step, title: maskClip(String(d.title ?? ""), 120) } : {}),
      ...(d.reopened === true ? { reopened: true } : {}),
    };
    if (message) { items.push({ ...base, ...(NUM_ID.test(String(d.fromId ?? "")) ? { fromId: String(d.fromId) } : {}), ...src }); return; }
    const to = d.to ?? {};
    if (!FEEDBACK_TO.includes(to.kind) || !NUM_ID.test(String(to.sessionId ?? ""))) return;
    items.push({ ...base, to: { kind: to.kind, name: String(to.name ?? "").slice(0, 40), sessionId: String(to.sessionId), ...(to.kind === "workflow" && /^wf\d{1,9}$/.test(String(to.run ?? "")) ? { run: String(to.run) } : {}) }, ...stamp(entry, d) });
  },
});
// PiP's reports (Stage 3.3h, src/pip.ts): the batched report message in PiP's conversation (item "pip-report": which
// sessions reported how, the message's text folded under it)
entryViews.register(PIP_REPORT_KIND, {
  view: (entry, { items, message, src }) => {
    const reports = (Array.isArray(entry.data?.reports) ? entry.data.reports : []).slice(0, 50).filter((r: any) => typeof r?.sessionId === "string")
      .map((r: any) => ({ sessionId: r.sessionId, title: String(r.title ?? ""), status: PIP_REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
    items.push({ type: "pip-report", reports, text: textOf(message?.content), ...src });
  },
});
// PR watch (Stage 3.3j, src/pr-watch.ts): a watch's start and end as notes (display-only: no model message), and its
// message to the agent (item "pr-event": the PR, what was found, the message's text folded under it).
const PR_WATCH_EVENTS = ["started", "merged", "closed", "expired", "gave_up", "failed", "stopped"];
const PR_WATCH_NOTE_TEXT: Record<string, string> = {
  started: "Watching PR #{n} on GitHub.", merged: "PR #{n} was merged: the watch ended.", closed: "PR #{n} was closed: the watch ended.",
  expired: "PR #{n}: nothing new for two weeks: the watch ended.", gave_up: "PR #{n}: more to tell than the watch may send: it ended.",
  failed: "PR #{n}: the watch kept failing for an hour: it ended.", stopped: "Stopped watching PR #{n}.",
};
entryViews.register(PR_WATCH_ENTRY_KIND, {
  notes: PR_WATCH_EVENTS.map((e) => `prw_${e}`),
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || !PR_WATCH_EVENTS.includes(d.event) || !Number.isSafeInteger(d.number) || d.number < 1) return;
    items.push({ type: "note", code: `prw_${d.event}`, params: { number: d.number }, text: PR_WATCH_NOTE_TEXT[d.event]!.replace("{n}", String(d.number)), ...stamp(entry, d) });
  },
});
entryViews.register(PR_REPORT_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data;
    if (!d || !Number.isSafeInteger(d.number) || d.number < 1) return;
    // (gh's exact address of a PR on github.com or an Enterprise host, Stage 3.4j; anything else: no link)
    const url = prUrlParts(d.url) ? (d.url as string) : "";
    items.push({
      type: "pr-event", number: d.number, url, sha: typeof d.sha === "string" ? d.sha.slice(0, 12) : "",
      failed: (Array.isArray(d.failed) ? d.failed : []).filter((x: unknown) => typeof x === "string").slice(0, 10), conflict: d.conflict === true,
      remarks: Number.isSafeInteger(d.remarks) ? d.remarks : 0, more: Number.isSafeInteger(d.more) ? d.more : 0, text: textOf(message?.content), ...src,
    });
  },
});
// PR comment (Stage 3.5b, src/pr-comment.ts): what became of a proposed comment (posted, rejected, not posted, maybe
// posted) as a note; its write entry also tells the model (a [note] message: no new turn).
entryViews.register(PR_COMMENT_ENTRY_KIND, {
  notes: ["prc_posted", "prc_rejected", "prc_failed", "prc_unknown"],
  view: (entry, { items }) => {
    const n = prCommentNote(entry.data);
    if (!n) return;
    items.push({ type: "note", code: `prc_${n.event}`, params: n.params, text: n.text, ...stamp(entry, entry.data) });
  },
});
// Agent Teams (Stage 3.3g, src/teams.ts): a start's card in the lead (item type "team-member": the member's name and
// session; its status comes with the state's `team`), display-only, so its time is the data's own; and a team message
// (item "team-message": who sent it to whom, the message as sent, without the lines around its fence).
entryViews.register(MEMBER_ENTRY_KIND, {
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || typeof d.name !== "string" || typeof d.sessionId !== "string") return;
    const agent = cardAgent(d.agent);
    items.push({ type: "team-member", name: d.name, sessionId: d.sessionId, ...(agent ? { agent } : {}), ...stamp(entry, d) });
  },
});
entryViews.register(MESSAGE_ENTRY_KIND, {
  view: (entry, { items, message, src }) => {
    const d = entry.data ?? {};
    const str = (v: unknown) => (typeof v === "string" ? v.slice(0, 80) : "");
    // (Stage 5.0h, D266) note: the end of a member's run told to its lead (its answer, a failure, a stop)
    const note = TEAM_NOTES.includes(d.note) ? { note: d.note } : {};
    // (Stage 5.8t, D319) the lines around its fence too (lead, a tail when there is one): the card's Original shows the
    // whole text as the target's model got it (display only)
    const { lead, body, tail } = teamMessageParts(textOf(message?.content));
    items.push({ type: "team-message", from: str(d.from), fromId: NUM_ID.test(String(d.fromId ?? "")) ? String(d.fromId) : "", to: str(d.to), ...note, text: body, ...(lead !== undefined ? { lead } : {}), ...(tail ? { tail } : {}), ...src });
  },
});
// (Stage 9.5e, D450) a lead's stop, in the member's transcript (a note, display-only: its time is the data's own); why:
// the lead model's words (masked when written)
entryViews.register(STOP_ENTRY_KIND, {
  notes: ["team_stopped", "team_stopped_why"],
  view: (entry, { items }) => {
    const d = entry.data;
    if (!d || d.by !== "lead") return;
    const why = typeof d.reason === "string" ? d.reason.slice(0, 200) : "";
    items.push({ type: "note", code: why ? "team_stopped_why" : "team_stopped", params: why ? { why } : {}, text: teamStopText(why), ...stamp(entry, d) });
  },
});
// Spend's token limits (Stage 3.4i, src/features/spend.ts): a run that crossed a limit was stopped (a note, display-only:
// no model message; its time is the data's own). Scope "session" (the session's limit, its subagents' usage included)
// or "daily" (today's, every session's); limit and used in tokens.
entryViews.register(SPEND_ENTRY_KIND, {
  notes: ["spend_session_stopped", "spend_daily_stopped"],
  view: (entry, { items }) => {
    const d = entry.data;
    const ok = (n: unknown) => Number.isSafeInteger(n) && (n as number) >= 0;
    if (!d || d.event !== "stopped" || (d.scope !== "session" && d.scope !== "daily") || !ok(d.limit) || !ok(d.used)) return;
    items.push({ type: "note", code: `spend_${d.scope}_stopped`, params: { limit: d.limit, used: d.used }, text: spendStopText(d.scope, d.limit, d.used), ...stamp(entry, d) });
  },
});
// Push (Stage 3.5e, D116; src/push.ts notePush): the owner pushed the folder's branch to GitHub (a note; its write entry
// also tells the model, a [note] message: no new turn). A failed or cancelled push leaves no entry.
entryViews.register(PUSH_ENTRY_KIND, {
  notes: ["push_done"],
  view: (entry, { items }) => {
    const n = pushNote(entry.data);
    if (!n) return;
    items.push({ type: "note", code: "push_done", params: n.params, text: n.text, ...stamp(entry, entry.data) });
  },
});
// A commit or its undo from the Changes view (Stage 9.9e, D476; src/features/commit.ts): a note; its write entry also
// tells the model (a [note] message: no new turn). A refused commit leaves no entry.
entryViews.register(COMMIT_ENTRY_KIND, {
  notes: ["commit_made", "commit_undone"],
  view: (entry, { items }) => {
    const n = commitNote(entry.data);
    if (!n) return;
    items.push({ type: "note", code: n.code, params: n.params, text: n.text, ...stamp(entry, entry.data) });
  },
});
// A pull request the owner opened from the Changes view (Stage 9.9f, D478; src/pr-create.ts notePrCreate): a note; its
// write entry also tells the model the number (a [note] message: no new turn). A refused or unknown create leaves none.
entryViews.register(PR_CREATE_ENTRY_KIND, {
  notes: ["pr_created"],
  view: (entry, { items }) => {
    const n = prCreateNote(entry.data);
    if (!n) return;
    items.push({ type: "note", code: "pr_created", params: n.params, text: n.text, ...stamp(entry, entry.data) });
  },
});
// The time-gap note (Stage 6.0t, D337; src/time-gap.ts): after a person's message in a session quiet for hours, its
// write entry tells the model (a [note] message, placed with the message: no new turn); the transcript shows a small note.
entryViews.register(TIME_GAP_ENTRY_KIND, {
  notes: ["time_gap_hours", "time_gap_days"],
  view: (entry, { items, message }) => {
    const g = timeGapOf(Number(entry.data?.ms));
    if (!g) return;
    items.push({ type: "note", code: `time_gap_${g.unit}`, params: { count: g.count }, text: `About ${g.count} ${g.unit} since the previous message.`, ...stamp(entry, message ?? entry.data) });
  },
});

// ---- the transcript's core (Stage 5.7s4: moved from src/agent.ts): entries -> items, the meter's numbers, the window and
// cuts, earlier history, a tool's full output and images
/** An answer a fork may end with: one that called no tools (a fork ending in a call would wait for its results). */
const isForkable = (message: any): boolean =>
  message?.role === "assistant" && message.stopReason !== "toolUse" && !(message.content ?? []).some((p: any) => p?.type === "toolCall");
const isUserEntry = (e: any) => e?.kind === "pi.user" || e?.kind === ATTACH_ENTRY_KIND;
/**
 * Why a run ended without an answer (Stage 4.7l, D224; pi-durable 1.5 pi.live.runFailure; after pi-pocket (MIT) #248
 * 223a03d8 / e55e001d / b704f214, whose failure line piayn gets from pi-durable's own record: kept with pi.live, so a
 * restart keeps it, and removed by the commit that starts the next run). The reasons a Continue resumes
 * (continueSession): every failure but a Stop (`aborted`: the transcript says "Stopped."), a reset (its note) and
 * `nothing_to_answer` (a continue after an answer: nothing is owed).
 */
export const CONTINUABLE: ReadonlySet<string> = new Set(["model_error", "no_model", "faulted", "orphaned", "interrupted", "restart_limit", "turn_limit"]);
/** The English line of each reason the transcript shows (the UI says it in its language: runfail.<reason>). */
export const RUN_FAILURE_TEXT: Readonly<Record<string, string>> = {
  model_error: "The run ended: the model returned an error.",
  no_model: "The run ended: its model is not available.",
  faulted: "The run ended: an internal error stopped it.",
  orphaned: "The run ended: its task could not run on this server.",
  interrupted: "The run ended: the server stopped while the model was answering, too often.",
  restart_limit: "The run ended: restarts cut it off too many times.",
  turn_limit: "The run stopped at its turn limit.",
  nothing_to_answer: "Nothing to continue: the last message already has its answer.",
};
/** How much of a failure's detail the transcript line carries (after masking). */
export const RUN_FAILURE_DETAIL = 300;
/**
 * The transcript's line for an idle conversation whose last run ended without an answer (`live`: its pi.live), NOT
 * masked (summarize masks it): {type "run-failure", reason, detail?, continuable?, text}; undefined while a run goes,
 * after a Stop or a reset, or when the last run answered. A model error's detail is left out (the answer's own note
 * says it), unless that note is hidden (a request the limit gate handed back, isLimitResend).
 */
export function runFailureItem(live: any): Record<string, unknown> | undefined {
  const rf = live?.runFailure;
  if (live?.run !== undefined || !rf || typeof rf.reason !== "string" || !(rf.reason in RUN_FAILURE_TEXT)) return undefined;
  const reason: string = rf.reason;
  // (Stage 5.9n) masked whole (exec) before the 4000 cut: summarize's display masking and its clipMasked after it see no
  // part of a known value the cut split
  const raw = typeof rf.detail === "string" ? maskClip(rf.detail, 4000, { exec: true }) : "";
  const detail = reason === "model_error" && !isLimitResend({ stopReason: "error", errorMessage: raw }) ? "" : raw;
  return { type: "run-failure", reason, ...(detail ? { detail } : {}), ...(CONTINUABLE.has(reason) ? { continuable: true } : {}), text: RUN_FAILURE_TEXT[reason] };
}
/**
 * The session list's line for a failed run (agent.activity's `failed`, src/features/priority.ts), from pi.live's
 * runFailure: undefined for none, a Stop, a reset, nothing to answer, and a handed-back limit request (as the transcript
 * hides its note). The detail exec-masked and cut to 4000 (Stage 5.9n); the caller display-masks and cuts it.
 */
export function runFailureWhy(live: any): string | undefined {
  const rf = live?.runFailure;
  if (live?.run !== undefined || !rf || !CONTINUABLE.has(rf.reason)) return undefined;
  const detail = typeof rf.detail === "string" ? maskClip(rf.detail, 4000, { exec: true }) : ""; // (Stage 5.9n: masked whole before the cut)
  if (rf.reason === "model_error") return isLimitResend({ stopReason: "error", errorMessage: detail }) ? undefined : detail || "the model failed";
  const line = RUN_FAILURE_TEXT[rf.reason]!.replace(/^The run (?:ended|stopped)(?:: | )/, "").replace(/\.$/, "");
  return detail ? `${line}: ${detail}` : line;
}
/** The goal hook's next message (goalYield): one text part, never a typed message's plain string. */
const isGoalContinue = (content: any) => Array.isArray(content) && content.length === 1 && content[0]?.type === "text" && typeof content[0].text === "string";
export type SummarizeOptions = {
  contextWindow?: (provider: string, modelId: string) => number | undefined;
  /** The compaction settings now (Agent.compaction, Stage 3.9x); absent: pi-durable's defaults. */
  compaction?: () => CompactionSettings;
  /** The generation tasks the user stopped (stoppedTasks); without it no cut-off answer reads as "Stopped.". */
  stopped?: ReadonlySet<number>;
  /** When the running run's task started (runStartedAt): the elapsed timer's origin. Without it the UI counts from
   * when it first saw the run. */
  runStartedAt?: number;
  /** The server clock (tests pin it); Date.now by default. */
  now?: () => number;
  /** The whole transcript (GET /export, src/export.ts): no per-item cuts and no 400-item window. Still masked. */
  full?: boolean;
  /** Tasks with an answer (pi.assistant) newer than every entry given (historyItems: a page's later entries): a cut-off
   * answer by one of them was "resumed", as in the state, which sees both. */
  laterTasks?: ReadonlySet<unknown>;
  /**
   * (Stage 3.7m) An MCP call's card from the start (item.mcp: running, blocked by a guard, interrupted), before its
   * result's details carry it: the session's project's MCP tool index (mcpCardFor). Without it a call's card has item.mcp
   * only from its result.
   */
  mcpCard?: McpCardLookup;
  /** (Stage 4.7k, D223) The session stream's masking memo (mask.ts createMaskMemo): a tick masks only what is new. */
  maskMemo?: MaskMemo;
  /**
   * (Stage 4.7m, D225) This conversation's booked cost and the part of it the provider billed (the spend ledger's
   * costOf, micro-dollars): the meter's usage.billed. Absent (or undefined: the ledger off, not counted yet): an estimate.
   */
  billed?: () => { costMicro: number; billedMicro: number } | undefined;
  /** (Stage 4.5c) Given every item of the view, masked and clipped, before the 400-item window (the hub checks a tab's
   * cursor against them: src/state-cursor.ts stateDelta). */
  unwindowed?: (items: any[]) => void;
};
/** The card of an exposed MCP tool name in one session's project (src/mcp/tools.ts McpTools.cardOf), or undefined. */
export type McpCardLookup = (tool: string) => { mcp: McpCard } | undefined;
/** pi-durable wraps a summary in this text before it stores the compaction entry (harness/compaction.js placeSummary). */
const SUMMARY_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const SUMMARY_SUFFIX = "\n</summary>";
/** The summary a compaction entry carries, without pi-durable's wrapping (left as is when it is not wrapped). */
export function compactionSummary(entry: any): string {
  const text = textOf(entry?.model?.[0]?.content);
  return text.startsWith(SUMMARY_PREFIX) && text.endsWith(SUMMARY_SUFFIX) ? text.slice(SUMMARY_PREFIX.length, -SUMMARY_SUFFIX.length) : text;
}
/** Longest compaction summary in state (items are resent on every change): the tool output's cap. */
export const MAX_SUMMARY_SHOWN = 8000;
/** Longest retry error in state. */
export const MAX_RETRY_ERROR = 200;

const n0 = (x: unknown) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
const estimate = (m: any) => { try { return m && typeof m.role === "string" ? estimateMessageTokens(m) : 0; } catch { return 0; } };
/** Whether pi-ai's estimateContextTokens takes `m` as the measure: a response with usage, not ended in error or aborted. */
const measures = (m: any) => {
  if (m?.role !== "assistant" || !m.usage || m.stopReason === "error" || m.stopReason === "aborted") return false;
  try { return calculateContextTokens(m.usage) > 0; } catch { return false; }
};
/**
 * The active transcript of a view's entries (Stage 4.7j), as pi-durable 1.4's view held it: the newest head marker (a
 * compaction's summary, a reset) first, then the entries from its head on (a compaction's kept entries, older ids, and
 * everything after it), older markers left out; without a marker, the entries as they are. pi-durable 1.5's view is a
 * window over the whole transcript in id order with the markers where they were written (src/durable-views.ts).
 */
export function activeEntries(entries: unknown): any[] {
  const all: any[] = Array.isArray(entries) ? entries : [];
  const hm = all.findLastIndex((e) => e?.head !== undefined);
  if (hm < 0) return all;
  const marker = all[hm], from = marker.head === "self" ? Number(marker.id) : Number(marker.head);
  return [marker, ...all.filter((e, i) => i !== hm && e?.head === undefined && Number(e?.id) >= from)];
}
/**
 * Numbers for the top-bar meter (state is resent on every change: numbers only, never texts). Totals are the session's
 * pi.usage ledger, both buckets (models: every assistant response and compaction summary; tools: nested usage reported
 * by tools, none today); per-model keys are not sent. Context fullness (Stage 10.4e, D499) is pi-ai's
 * estimateContextTokens: the newest stored assistant response with usage that did not end in "error" or "aborted",
 * plus estimates of every message after it. After a compaction the context is [head marker (new, high id), the kept
 * entries (older, lower ids, often including the last pre-compaction responses, whose usage measured the full old
 * context), newer entries]: as pi-durable's estimateContext, responses with id <= the marker's id are never the measure
 * (only estimated), so the meter drops right after a compaction instead of waiting for the next response. A live (still
 * streaming) answer has no usage yet and is ignored.
 * Not pi-durable's rule (the owner's choice, 2026-12-07): pi-durable's estimateContext (compaction.js), which decides
 * whether a request compacts first, also takes an error or aborted response with usage as the measure; this meter
 * skips it and estimates it. So after such a response the meter (and how far it shows the context from compactAt) can
 * differ from what pi-durable compares with compactAt; the next measured response brings them together again.
 * The estimate covers only the messages from the measured response on, so this stays cheap on the 80 ms ticks.
 */
/** usageSummary's `billed` (Stage 4.7m): "all" when every booked micro-dollar was billed, "part" when some was. */
function billedMark(billed: SummarizeOptions["billed"]): { billed?: "all" | "part" } {
  let c: { costMicro: number; billedMicro: number } | undefined;
  try { c = billed?.(); } catch { c = undefined; }
  if (!c || !(c.billedMicro > 0)) return {};
  return { billed: c.billedMicro >= c.costMicro ? "all" : "part" };
}
export function usageSummary(value: any, opts: SummarizeOptions = {}) {
  const doc = value?.docs?.["pi.usage"];
  const t = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, cost: 0 };
  let unpriced = 0; // tokens of models with no cost at all (Stage 3.4f): not in the estimate
  for (const u of [...Object.values(doc?.models ?? {}), ...Object.values(doc?.tools ?? {})] as any[]) {
    t.input += n0(u?.input); t.output += n0(u?.output); t.cacheRead += n0(u?.cacheRead); t.cacheWrite += n0(u?.cacheWrite);
    t.cost += n0(u?.cost?.total);
    if (!(n0(u?.cost?.total) > 0)) unpriced += n0(u?.input) + n0(u?.output) + n0(u?.cacheRead) + n0(u?.cacheWrite);
  }
  const entries = activeEntries(value?.entries);
  // the head marker is entries[0] (activeEntries puts it in front); without one every response may measure
  const head = entries[0]?.head !== undefined ? Number(entries[0].id) : undefined;
  // the newest entry whose response pi-ai would take as the measure (kept-from-before-the-compaction ones never)
  let k = entries.length - 1;
  for (; k >= 0; k--) {
    if (head !== undefined && !(Number(entries[k]?.id) > head)) continue;
    if ((entries[k]?.model ?? []).some(measures)) break;
  }
  // pi-ai's sum over the messages from that response on (it measures with the first); k = -1: all estimated
  const msgs = entries.slice(Math.max(0, k)).flatMap((e: any) => (Array.isArray(e?.model) ? e.model : []).filter((m: any) => m && typeof m.role === "string"));
  let context = 0;
  if (k < 0) for (const m of msgs) context += n0(estimate(m)); // (a kept response's usage is not the measure either)
  else {
    const tail = msgs.slice(Math.max(0, msgs.findIndex(measures)));
    try {
      const r = estimateContextTokens(tail);
      // (pi-ai's prefix check reads timestamps: a stored response without one would not measure there)
      context = r.lastUsageIndex !== null ? n0(r.tokens) : n0(calculateContextTokens(tail[0].usage)) + tail.slice(1).reduce((s: number, m: any) => s + n0(estimate(m)), 0);
    } catch { context = 0; }
  }
  const ref = value?.docs?.["pi.agent"]?.model;
  const win = ref && opts.contextWindow ? Math.floor(n0(opts.contextWindow(ref.provider, ref.modelId))) : 0;
  // pi-durable's thresholds (generation.js): blocking compaction above window - reserveTokens, background compaction
  // from backgroundTokens below that; the policy of this model (Stage 3.9x: openAgent's settings.compaction, the same
  // reader, with its modelOverrides entry; Stage 10.4e, D493: and the conversation's own pi.agent compaction layer, as
  // pi-durable's compactionPolicy reads it)
  const P = compactionPolicyFor(opts.compaction?.(), ref, value?.docs?.["pi.agent"]?.compaction);
  const compactAt = P.enabled && win > P.reserveTokens ? win - P.reserveTokens : 0;
  const compactBackgroundAt = compactAt && P.backgroundTokens > 0 && compactAt > P.backgroundTokens ? compactAt - P.backgroundTokens : 0;
  return {
    input: t.input, output: t.output, cacheRead: t.cacheRead, cacheWrite: t.cacheWrite, cost: Math.round(t.cost * 1e6) / 1e6,
    context: Math.round(context), contextWindow: win, compactAt, compactBackgroundAt,
    // only beside an estimate (some cost known): the meter then says how many tokens it leaves out
    ...(t.cost > 0 && unpriced > 0 ? { unpriced } : {}),
    // (Stage 4.7m) "all": the provider billed the whole booked cost (the meter shows "billed", no "≈"); "part": some of it
    ...(t.cost > 0 ? billedMark(opts.billed) : {}),
  };
}

/**
 * summarize's items, NOT masked and not clipped (raw tool outputs and texts): summarize masks them; historyItems also
 * counts them per entry without masking (masking every full tool output of each scanned page was its cost). Never sent
 * as they are.
 */
function viewItems(value: any, opts: SummarizeOptions): any[] {
  const items: any[] = [];
  const tools = new Map<string, any>();
  const live = value.docs?.["pi.live"] ?? {};
  // A cut-off answer (stopReason "aborted") looks the same in every case; the task that wrote it and what follows tell
  // them apart. A fault/orphan: pi-durable's scheduler writes the entry without a task scope (no byTaskId, live.js
  // settleSchedulerOutcome) -> cut_off. Restart/crash: the resumed generation converts the partial at the start of its
  // request phase and sends the request again, so the run is still that task or a later answer by it exists ->
  // resumed. Stop: only on a positive record (opts.stopped, stopSession wrote the run's task before aborting) ->
  // aborted. Anything else (a resumed generation that ended without answering: no model, a fault before its first
  // partial; or a Stop from before the record existed) -> cut_off: never "Stopped." without a Stop. Only pi.assistant
  // entries count as "later": a Stop in a tool round adds aborted tool results by the same task.
  const lastAnswer = new Map<unknown, number>();
  (value.entries ?? []).forEach((e: any, i: number) => { if (e?.kind === "pi.assistant" && e.byTaskId !== undefined) lastAnswer.set(e.byTaskId, i); });
  const cutOff = (entry: any, i: number) => {
    const by = entry.byTaskId;
    if (by === undefined) return "cut_off";
    if (live.run?.taskId === by || (lastAnswer.get(by) ?? -1) > i || opts.laterTasks?.has(by)) return "resumed";
    return opts.stopped?.has(Number(by)) ? "aborted" : "cut_off";
  };
  const assistant = (message: any, isLive: boolean, why?: string, src: Stamp = stamp(undefined, message)) => {
    // forkable: the last text of a stored answer that called no tools (POST /fork refuses the others, forkPoint)
    const parts = message.content ?? [];
    const lastText = parts.findLastIndex((p: any) => p.type === "text" && p.text);
    const last = !isLive && src.entryId !== undefined && isForkable(message) ? lastText : -1;
    // speed (Stage 2.5o): the stored answer's TTFT and tokens/s (models.ts responseSpeed), on its last text (numbers only)
    const speed = !isLive && src.entryId !== undefined ? responseSpeed(message) : undefined;
    parts.forEach((part: any, j: number) => {
      if (part.type === "text" && part.text) items.push({ type: "assistant", text: part.text, live: isLive, ...src, ...(j === last ? { forkable: true } : {}), ...(j === lastText && speed ? { speed } : {}) });
      if (part.type === "thinking" && part.thinking) items.push({ type: "thinking", text: part.thinking, live: isLive, ...src });
      if (part.type === "toolCall") {
        const tool = { type: "tool", id: part.id, name: part.name, args: part.arguments, status: "pending", output: "", ...src };
        // (Stage 3.7m) an MCP call's badge from its start: the project's index (the result's details.mcp, below, the same)
        if (opts.mcpCard && typeof part.name === "string" && part.name.startsWith("mcp__")) Object.assign(tool, opts.mcpCard(part.name) ?? {});
        tools.set(part.id, tool);
        items.push(tool);
      }
    });
    // retryable: a stored answer's error / cut-off note offers Retry (POST /resend with the answer's entryId)
    const retry = src.entryId !== undefined ? { retryable: true } : {};
    if (message.stopReason === "error" && message.errorMessage && !isLimitResend(message)) items.push({ type: "note", code: "model_error", params: { message: message.errorMessage }, text: `Model error: ${message.errorMessage}`, ...src, ...retry });
    if (message.stopReason !== "aborted") return;
    if (why === "resumed") items.push({ type: "note", code: "resumed", text: "Answer was cut off by a server restart; it was requested again.", ...src });
    else if (why === "aborted") items.push({ type: "note", code: "aborted", text: "Stopped.", ...src });
    else items.push({ type: "note", code: "cut_off", text: "Answer was cut off; it was not retried.", ...src, ...retry });
  };
  // each entry goes to its kind's converter (entryViews; registered in the kinds section above); other kinds show nothing
  (value.entries ?? []).forEach((entry: any, i: number) => {
    const message = entry.model?.[0];
    const view = entryViews.get(entry.kind);
    if (view) view(entry, { items, tools, message, src: stamp(entry, message), index: i, assistant, cutOff });
  });
  if (live.generation?.message) assistant(live.generation.message, true);
  for (const running of live.tools ?? []) {
    const tool = tools.get(running.callId);
    // (Stage 6.1b, D339) a parked call (sleeping, waiting: an Ask card's until the person answers) is still at work:
    // shown as running, as it was while it held its invocation (the call's card, a kept Ask answer, the counts)
    if (tool && running.status !== "done") Object.assign(tool, { status: parked(running.status) ? "running" : running.status, output: String(running.output ?? "") });
  }
  // A script's card lists its tool calls (codemode.ts codemodeCalls): live slots until its result exists, then the
  // result's details.calls. Targets only, never full arguments (state is resent on every tick).
  for (const tool of tools.values()) {
    if (tool.name !== CODEMODE_TOOL_NAME) continue;
    const done = "__details" in tool;
    const r = codemodeCalls(String(tool.id), live, tool.__details, done);
    delete tool.__details;
    tool.calls = r.calls;
    if (r.callsDropped) tool.callsDropped = r.callsDropped;
  }
  // Queued inputs last (the UI relies on this to place its "working" row before them), each with its submission id (a
  // stable item key, and what DELETE /queue/<id> takes) and mode ("steer" / "followUp"; "write" for a queued compaction
  // summary or reset, which cannot be withdrawn). textOf keeps only text parts: no attachment data ever enters state.
  for (const queued of value.docs?.["pi.inbox"]?.items ?? []) {
    // (an input item's entry is {kind, data} without model: its content is queued.content; a queued write has model)
    const c = queued.entry?.model?.[0]?.content ?? queued.content;
    if (c) items.push({ ...userItem(c, queued.entry), queued: true, id: String(queued.id), mode: queued.mode });
  }
  return items;
}
// The core kinds' entry views (pi-durable's own entries and an attachment message; src/features/entry-views.ts).
// A goal check's message to the agent (goals.ts goalContinue) reads as a check note, its output folded under it. Only
// the hook's own message (content parts: goalYield); typed text is a plain string, so text that reads like one (a pasted
// check message) stays the user's message.
// (Stage 11.9x, D606) the todo waking's message (src/work-gate.ts todoNudgeText, the same one-part form) reads as a note too
entryViews.register("pi.user", {
  notes: [...GOAL_CHECK_NOTES, "todo_nudge"],
  view: (entry, { items, message, src }) => {
    const own = isGoalContinue(message?.content);
    const check = own ? goalCheckNote(message.content[0].text) : undefined;
    const nudge = own && !check ? todoNudgeIds(message.content[0].text) : undefined;
    if (check) items.push({ type: "note", ...check, ...src });
    else if (nudge) items.push({ type: "note", code: "todo_nudge", params: { ids: nudge.join(", ") }, text: `Steps are still open, so the agent goes on: ${nudge.join(", ")}.`, ...src });
    else items.push({ ...userItem(message?.content, entry), ...src });
  },
});
entryViews.register(ATTACH_ENTRY_KIND, { view: (entry, { items, message, src }) => { items.push({ ...userItem(message?.content, entry), ...src }); } });
// an answer: its text, thinking and tool cards, then its error or cut-off note (viewItems's assistant; the live answer too)
entryViews.register("pi.assistant", {
  notes: ["model_error", "resumed", "aborted", "cut_off"],
  view: (entry, { message, src, index, assistant, cutOff }) => {
    if (message) assistant(message, false, message.stopReason === "aborted" ? cutOff(entry, index) : undefined, src);
  },
});
entryViews.register("pi.tool-result", {
  view: (entry, { message, tools }) => {
    if (!message) return;
    const tool = tools.get(message.toolCallId);
    const output = textOf(message.content);
    // Status from the structured diagnostics pi-durable stores with the entry (code "interrupted"/"abandoned" after a
    // restart, "aborted" on stop); the text match is only a fallback for entries without data.
    const codes: string[] = (entry.data?.diagnostics ?? []).map((d: any) => d?.code);
    const status = !message.isError ? "done"
      : codes.includes("interrupted") || codes.includes("abandoned") ? "interrupted"
      : codes.includes("aborted") ? "aborted"
      : entry.data?.diagnostics === undefined && /was interrupted/i.test(output) ? "interrupted"
      : "error";
    // resultEntryId: the entry holding the whole result (GET /entry/<id>: the full output of a clipped card)
    const rid = Number(entry.id);
    // diff: an edit's real diff (Stage 2.4b), as pi-durable's edit tool writes it to details.diff (`+12 text` added at
    // new line 12, `-12 text` removed from old line 12, ` 12 text` unchanged, a `...` line for left-out lines; the
    // client's PiaynLib.parseEditDiff reads it). Only a successful edit has one; never details.patch (the same again).
    const diff = tool?.name === "edit" && !message.isError && typeof message.details?.diff === "string" && message.details.diff !== "" ? { diff: message.details.diff } : {};
    // images (Stage 2.5m): how many image parts the result holds (a read of a png); only the count goes into the state,
    // the bytes come from GET /image/<resultEntryId>/<n> (toolResultImage). Only with a result entry id to load them by.
    const imgs = Array.isArray(message.content) ? Math.min(MAX_TOOL_IMAGES, message.content.filter((p: any) => p?.type === "image").length) : 0;
    const ids = entry.id !== undefined && Number.isFinite(rid) ? { resultEntryId: rid, ...(imgs ? { images: imgs } : {}) } : {};
    // memory (Stage 3.2f): what a remember call proposed ({id, kind, text?}, memory.ts memoryCall): its card offers the
    // owner's decision under the call and says what became of it (public/app.d/memory.js)
    const mem = tool?.name === REMEMBER_TOOL && !message.isError ? memoryCall(message.details) : undefined;
    // PR comment (Stage 3.5b): the proposal a pr_comment call made ({id, nonce}; its card: public/app.d/pr-comment.js)
    const prc = tool?.name === PR_COMMENT_TOOL && !message.isError ? prCommentCall(message.details) : undefined;
    // mcp (Stage 3.7i): an MCP call's server, transport, scope and tool name from its details (src/mcp/tools.ts mcpCardOf;
    // the card's badge, public/app.d/mcp.js)
    // archify (Stage 3.8q): a finalize call's outcome ({status, type, artifact?, gates, diagnostics}; its card's preview:
    // public/app.d/archify.js)
    const arc = tool?.name === ARCHIFY_TOOL ? archifyCall(message.details) : undefined;
    // design (Stage 4.0e): a save's or check's outcome ({action, design, name, version, added?, check?}; its card:
    // public/app.d/design-tool.js)
    const dsg = tool?.name === DESIGN_TOOL && !message.isError ? designCall(message.details) : undefined;
    // ask (Stage 4.1d): the answers a call got, or that it was declined ({answers} | {declined}; its card: public/app.d/ask.js)
    const ask = tool?.name === ASK_TOOL && !message.isError ? askCall(message.details) : undefined;
    // progress (Stage 5.2e): the list a call left ({done, total, blocked?, now?, nowBlocked?} | {cleared}; its card: public/app.d/progress.js)
    // (Stage 11.9r) the todo tool's calls the same way (an old transcript's progress calls still draw)
    const prg = (tool?.name === PROGRESS_TOOL || tool?.name === TODO_TOOL) && !message.isError ? progressCall(message.details) : undefined;
    // workflow (Stage 5.2k): the subagent tool's workflow action ({op, run?, code?}; its card: public/app.d/workflows.js)
    const wfc = tool?.name === SUBAGENT_TOOL ? workflowCall(message.details) : undefined;
    // web tools (Stage 12.4g, D637): a call's page or results as its card shows them (src/webtools/card.ts webCall;
    // web/features/webtools)
    const web = tool && WEB_TOOLS.has(tool.name) ? webCall(message.details) : undefined;
    if (tool) Object.assign(tool, { status, output }, diff, ids, mem ? { memory: mem } : {}, prc ? { prComment: prc } : {}, arc ? { archify: arc } : {}, dsg ? { design: dsg } : {}, ask ? { ask } : {}, prg ? { progress: prg } : {}, wfc ? { workflow: wfc } : {}, web ? { webtools: web } : {}, mcpCardOf(tool.name, message.details), tool.name === CODEMODE_TOOL_NAME ? { __details: message.details ?? null } : {});
  },
});
// the summary the model now sees in place of the older messages: shown folded under the note
entryViews.register("pi.compaction", {
  notes: ["compaction"],
  view: (entry, { items, src }) => {
    const summary = compactionSummary(entry);
    items.push({ type: "note", code: "compaction", text: "Older messages were summarized.", ...(summary ? { summary } : {}), ...src });
  },
});
// a reset with a handoff note carries it as its user message (resetSession): shown under the note
entryViews.register("pi.reset", {
  notes: ["reset"],
  view: (_entry, { items, message, src }) => {
    const handoff = message ? textOf(message.content) : "";
    items.push({ type: "note", code: "reset", text: "Started a fresh context.", ...(handoff ? { handoff } : {}), ...src });
  },
});
/**
 * UI summary of a conversation view. Every string is masked before it leaves the server (display level, maskAll). Live
 * texts (the answer still streaming, a running tool's output) are execution-masked partials (known secrets never
 * appear, also not split across chunks) and get the same display masking as finished ones.
 */
export function summarize(value: any, opts: SummarizeOptions = {}) {
  // the state shows the active transcript (activeEntries); the export, search and history (opts.full) all they are given
  if (!opts.full && value?.entries !== undefined) value = { ...value, entries: activeEntries(value.entries) };
  const items = viewItems(value, opts);
  const live = value.docs?.["pi.live"] ?? {};
  // (Stage 4.7l, D224) why the idle session's last run ended without an answer, after its entries (before the queue);
  // the state only (not the export, the history or search)
  const failed = opts.full ? undefined : runFailureItem(live);
  if (failed) { const qi = items.findIndex((i) => i.queued); items.splice(qi < 0 ? items.length : qi, 0, failed); }
  const agent = value.docs?.["pi.agent"]?.model;
  const thinking = String(value.docs?.["pi.agent"]?.thinkingLevel ?? "off");
  // Mask first, then truncate: a cut must never split a secret so that the pattern no longer matches.
  // usage: numbers only (maskDeep leaves them alone), see usageSummary.
  // compacting: a compaction runs (manual or automatic); compactionFailure: the newest failed one, kept by pi-durable
  // until a compaction succeeds (the UI shows each task's once). instructions: whether the session has its own (never
  // the text: state is resent on every change; GET /instructions has it).
  const failure = live.compactionFailure;
  // live: the working line's clock and backoff, only while something runs (busy, a compaction, a backoff). `now` is the
  // server clock for the client's offset; it is left out when idle so an idle state stays the same string (the hub only
  // resends a changed state). retry: the provider backs off before attempt `attempt` (the generation's, else a
  // compaction's summarization request); error masked, then cut to MAX_RETRY_ERROR. from (Stage 11.0g, D557): when the
  // backoff began (pi.live v4, Pi 1.9.0), only when pi-durable gives one, so the UI can show how much of it has passed.
  // Pi 1.8.0 has none: the block as before.
  const compactions: any[] = live.compactions ?? [];
  const backoff = live.generation?.retry ? { ...live.generation.retry, attempt: live.generation.attempt, what: "generation" }
    : (() => { const c = compactions.find((x) => x?.retry); return c ? { ...c.retry, attempt: c.attempt, what: "compaction" } : undefined; })();
  const running = live.run !== undefined || compactions.length > 0 || backoff !== undefined;
  const speed = runSpeed(value);
  const liveLine = running ? {
    now: (opts.now ?? Date.now)(),
    ...(live.run !== undefined && opts.runStartedAt !== undefined ? { startedAt: opts.runStartedAt } : {}),
    ...(speed ? { speed } : {}),
    ...(backoff ? { retry: { at: Number(backoff.at) || 0, ...(Number.isFinite(backoff.from) ? { from: backoff.from } : {}), attempt: (Number(backoff.attempt) || 0) + 1, what: backoff.what, error: String(backoff.error ?? "") } } : {}),
  } : undefined;
  const masked = (opts.maskMemo?.deep ?? maskDeep)({
    busy: live.run !== undefined, model: agent ? `${agent.provider}/${agent.modelId}` : "", thinking, items, usage: usageSummary(value, opts),
    compacting: (live.compactions ?? []).length > 0,
    ...(failure ? { compactionFailure: { taskId: Number(failure.taskId), reason: String(failure.trigger ?? failure.reason ?? ""), error: String(failure.error ?? "") } } : {}),
    instructions: typeof value.docs?.["pi.agent"]?.instructions === "string" && value.docs["pi.agent"].instructions !== "",
    ...(liveLine ? { live: liveLine } : {}),
  });
  if (masked.compactionFailure) masked.compactionFailure.error = clipMasked(masked.compactionFailure.error, 300);
  if (masked.live?.retry) masked.live.retry.error = clipMasked(masked.live.retry.error, MAX_RETRY_ERROR);
  if (opts.full) return masked;
  for (const it of masked.items) if (it.type === "run-failure" && typeof it.detail === "string") it.detail = clipMasked(it.detail, RUN_FAILURE_DETAIL);
  clipItems(masked.items);
  // earlier: the conversation has entries this state does not show (cut by the window: MAX_ITEMS, or before the view's
  // window, pi-durable 1.5's `before`; or before a compaction's or a reset's head marker, which activeEntries puts
  // first): the UI offers "Load earlier messages" (GET /history). Only when true, so a session without either sends what
  // it sent before.
  if (masked.items.length > MAX_ITEMS || value.before !== undefined || value.entries?.[0]?.head !== undefined) Object.assign(masked, { earlier: true });
  opts.unwindowed?.(masked.items);
  masked.items = windowItems(masked.items);
  return masked;
}
/**
 * The working line's speed (Stage 2.5o): the newest measured answer (models.ts responseSpeed) of the running run, i.e. a
 * pi.assistant entry written by the run's task (pi.live run.taskId); undefined when idle or before its first answer (an
 * older run's speed would read as this one's).
 */
export function runSpeed(value: any) {
  const task = value?.docs?.["pi.live"]?.run?.taskId;
  if (task === undefined) return undefined;
  const entries: any[] = Array.isArray(value?.entries) ? value.entries : [];
  for (let k = entries.length - 1; k >= 0; k--) {
    const e = entries[k];
    if (e?.kind !== "pi.assistant" || e.byTaskId !== task) continue;
    const s = responseSpeed(e.model?.[0]);
    if (s) return s;
  }
  return undefined;
}
/** Items the state holds (the newest; GET /history pages through the rest). */
export const MAX_ITEMS = 400;
/**
 * The newest MAX_ITEMS items, cut at an entry boundary: an entry's items (an answer's thinking, text and tool cards
 * share its entryId) are all shown or none, since "Load earlier messages" asks for the entries older than the oldest
 * one shown (before = its entryId) and the client drops history items of entries the live list shows. So when the cut
 * falls inside an entry, its kept items go too (GET /history returns it whole). One entry wider than the window keeps
 * the plain cut (never an empty list).
 */
export function windowItems(items: any[], max = MAX_ITEMS): any[] {
  let cut = items.length - max;
  if (cut <= 0) return items;
  const id = items[cut - 1].entryId;
  if (typeof id === "number") while (cut < items.length && items[cut].entryId === id) cut++;
  return items.slice(cut < items.length ? cut : items.length - max);
}
/**
 * (Stage 8.6b, D425) A stream's own window (`?win=N`, state-cursor.ts streamWindow): the state `out` with only its newest
 * `n` items, cut at an entry boundary as the state's own window (windowItems), and `earlier` (the rest is GET /history's,
 * "Load earlier messages"); `out` itself when it has no more. Its `cursor` is not the cut state's: the caller makes it
 * again (cursorState). Nothing else changes: the items left are the state's own objects, the end of `out.items`.
 */
export function windowState(out: Record<string, any>, n: number): Record<string, any> {
  const items: any[] = Array.isArray(out.items) ? out.items : [];
  const kept = windowItems(items, n);
  if (kept.length === items.length) return out;
  const { cursor: _, ...rest } = out;
  return { ...rest, items: kept, earlier: true };
}
/** Longest tool output on a card (the end is kept); calls' running output in a script card. */
export const MAX_TOOL_OUTPUT = 8000;
export const MAX_CALL_OUTPUT = 2000;
/** Longest edit diff on a card (the start is kept, cut at a line end; diffMore counts the lines left out). */
export const MAX_EDIT_DIFF = 16000;
/** Longest string in a call's arguments on a card (its start kept; argsClipped: GET /entry/<entryId>?call=<id> has them). */
export const MAX_ARG_SHOWN = 4000;
/** `v` with every string over `max` cut to its start (clipMasked) and "…"; `v` itself when none is. */
const clipArgs = (v: any, max: number): any => {
  if (typeof v === "string") return v.length > max ? `${clipMasked(v, max)}…` : v;
  if (!v || typeof v !== "object") return v;
  const pairs = Object.entries(v).map(([k, x]) => [k, clipArgs(x, max)] as const);
  if (pairs.every(([k, y]) => y === v[k])) return v;
  return Array.isArray(v) ? pairs.map(([, y]) => y) : Object.fromEntries(pairs);
};
/**
 * The per-item cuts of masked items (state and history: they are resent / paged, never the export): a long tool output
 * keeps its end and is marked truncated (with its resultEntryId the UI loads the whole of it, GET /entry/<id>); long
 * notes and queued texts keep their start. (Stage 5.9n, D327) Cut by clipMasked: the items are masked whole already
 * (through the memo), and a cut there splits no marker ([REDACTED]) and no surrogate pair.
 */
export function clipItems(items: any[]) {
  for (const item of items) {
    // (a call's output is only its running tail: codemode.ts keeps none once it is done, so there is no full one to load)
    if (item.type === "tool" && Array.isArray(item.calls)) for (const c of item.calls) if (typeof c.output === "string" && c.output.length > MAX_CALL_OUTPUT) { c.output = clipMasked(c.output, MAX_CALL_OUTPUT, { end: true }); c.truncated = true; }
    // an edit's diff keeps its start, whole lines only: a line cut in half would read as a line of its own
    if (item.type === "tool" && typeof item.diff === "string" && item.diff.length > MAX_EDIT_DIFF) {
      const end = item.diff.lastIndexOf("\n", MAX_EDIT_DIFF);
      // (a first line longer than the cap leaves nothing: the card falls back to the arguments' oldText/newText)
      if (end <= 0) delete item.diff;
      else { item.diffMore = item.diff.split("\n").length - item.diff.slice(0, end).split("\n").length; item.diff = item.diff.slice(0, end); }
    }
    // (RV6 #2) a call's arguments the same way (a write's content, an edit's texts: tens of KB each in the state resent
    // on every tick, and signed again by the page); a copy, never the masked items' own objects changed in place
    if (item.type === "tool" && item.args && typeof item.args === "object") {
      const args = clipArgs(item.args, MAX_ARG_SHOWN);
      if (args !== item.args) { item.args = args; item.argsClipped = true; }
    }
    if (item.type === "tool" && typeof item.output === "string") {
      if (item.output.length > MAX_TOOL_OUTPUT) { item.output = clipMasked(item.output, MAX_TOOL_OUTPUT, { end: true }); item.truncated = true; }
    }
    // a command's card (Stage 3.1c) the same way, marked clipped (its own truncated: run() kept only the end); GET
    // /shell/<entryId> has all that was kept
    else if (item.type === "shell" && typeof item.output === "string" && item.output.length > MAX_TOOL_OUTPUT) { item.output = clipMasked(item.output, MAX_TOOL_OUTPUT, { end: true }); item.clipped = true; }
    // subagents' reports (Stage 3.2h) keep their start: the children's sessions hold the whole answers
    else if (item.type === "subagent-report" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${clipMasked(item.text, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // PiP's reports (Stage 3.3h) the same way: the sessions hold the whole answers
    else if (item.type === "pip-report" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${clipMasked(item.text, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // a PR watch's message (Stage 3.3j) the same way: its start (the GitHub page has the rest)
    else if (item.type === "pr-event" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${clipMasked(item.text, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // a team message (Stage 3.3g) the same way: the sender's tool call and the target's session hold all of it
    else if (item.type === "team-message" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${clipMasked(item.text, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    // a parent's message in a subagent (Stage 4.7n) the same way: the parent's tool call holds all of it
    else if (item.type === "subagent-message" && typeof item.text === "string" && item.text.length > MAX_TOOL_OUTPUT) { item.text = `${clipMasked(item.text, MAX_TOOL_OUTPUT)}…`; item.clipped = true; }
    else if (item.type === "note" && typeof item.handoff === "string" && item.handoff.length > 4000) item.handoff = `${clipMasked(item.handoff, 4000)}…`;
    else if (item.type === "note" && typeof item.summary === "string" && item.summary.length > MAX_SUMMARY_SHOWN) item.summary = `${clipMasked(item.summary, MAX_SUMMARY_SHOWN)}…`;
    // up to 10 queued messages of up to 200 KB each would otherwise go out in full on every state change
    else if (item.queued && typeof item.text === "string" && item.text.length > 4000) item.text = `${clipMasked(item.text, 4000)}…`;
  }
  return items;
}

// ---- earlier history and full tool output (Stage 2.3d; adapted from pi-pocket (MIT) transcripts.ts history /
// fullEntry). The state holds the view's newest MAX_ITEMS items, and the view starts at the last compaction or reset;
// these read the conversation's whole stored history (Conversation.entries, fork-aware, this conversation only).

/** Entries per scanned page; the most a history request scans before it answers with what it has (hasMore), once it
 * has at least one item. */
const HISTORY_PAGE = 256;
const HISTORY_SCAN = 4096;
/** Items per history page: default and most. */
export const HISTORY_LIMIT = 200;
export const MAX_HISTORY_LIMIT = 400;
/** Most of a tool result GET /entry/<id> returns (characters): the display masking's own cap (mask.ts DISPLAY_MAX_CHARS). */
export const MAX_FULL_OUTPUT = DISPLAY_MAX_CHARS;

/**
 * Items older than entry `before` (GET /api/sessions/:id/history): the entries with smaller ids, newest pages first,
 * converted oldest first by summarize (so a call and its result pair up), masked and clipped like the state. Whole
 * entries only: items are counted per entry and the oldest entries are dropped past `limit` (always at least one
 * entry's items). A result whose call is older than the page shows nothing here: it has no item of its own, so the
 * next page (before = the oldest item's entryId) reads it again, with its call. The
 * live run (pi.live run) is passed so a resumed answer is told apart; no live answer, tools or queue are added.
 * hasMore: older entries remain. `before` undefined: from the newest entry. The client drops items it already shows.
 *
 * Cost: the scan counts each page's items unmasked (viewItems; an entry's count depends on that entry alone: a result
 * adds none), and only the kept entries are converted and masked, once. It stops at the limit, or after HISTORY_SCAN
 * entries once it has an item: a run of entries without items (results whose calls are older) never gives an empty
 * page with hasMore, which the client could not page past (its next `before` would be the same).
 */
export async function historyItems(conv: any, before: number | undefined, limit = HISTORY_LIMIT, stopped: ReadonlySet<number> = new Set(), live?: any, mcpCard?: McpCardLookup): Promise<{ items: any[]; hasMore: boolean }> {
  limit = Math.max(1, Math.min(MAX_HISTORY_LIMIT, Math.floor(limit) || HISTORY_LIMIT));
  const desc: any[] = [];
  const count = new Map<number, number>();
  let cursor: unknown, more = false, total = 0;
  const query = before === undefined ? {} : { maxEntryId: before - 1 };
  const docs = live?.run !== undefined ? { "pi.live": { run: live.run } } : {};
  for (;;) {
    if (before !== undefined && before <= 1) break;
    const page = await conv.entries(query, HISTORY_PAGE, cursor, context);
    desc.push(...page.items);
    cursor = page.next;
    more = cursor !== undefined;
    for (const it of viewItems({ entries: [...page.items].reverse(), docs }, {})) {
      if (typeof it.entryId === "number") { count.set(it.entryId, (count.get(it.entryId) ?? 0) + 1); total++; }
    }
    if (!more || total > limit || (desc.length >= HISTORY_SCAN && total > 0)) break;
  }
  // whole entries, newest first, until the limit: an entry's items are those stamped with its id (a tool result has
  // none of its own: its output is on its call's card)
  let keep = desc.length, n = 0;
  for (let i = 0; i < desc.length; i++) {
    const c = count.get(Number(desc[i].id)) ?? 0;
    if (n > 0 && n + c > limit) { keep = i; break; }
    n += c;
  }
  const kept = desc.slice(0, keep);
  // a cut-off answer whose retry (an answer by the same task) is newer than this page: one look at the entries from
  // `before` on (a retry follows its cut-off answer closely), only when the page has such an answer
  const laterTasks = new Set<unknown>();
  const cut = kept.filter((e) => e?.kind === "pi.assistant" && e.byTaskId !== undefined && e.model?.[0]?.stopReason === "aborted");
  if (before !== undefined && cut.length && !cut.every((e) => kept.some((x) => x.kind === "pi.assistant" && x.byTaskId === e.byTaskId && Number(x.id) > Number(e.id)))) {
    const after = await conv.entries({ minEntryId: before, order: "ascending" }, HISTORY_PAGE, undefined, context);
    for (const e of after.items ?? []) if (e?.kind === "pi.assistant" && e.byTaskId !== undefined) laterTasks.add(e.byTaskId);
  }
  const items = summarize({ entries: [...kept].reverse(), docs }, { stopped, full: true, laterTasks, mcpCard }).items;
  return { items: clipItems(items), hasMore: more || keep < desc.length };
}

/**
 * The whole output of one stored tool result (GET /api/sessions/:id/entry/:entryId): its text parts, masked (display
 * level) and cut at MAX_FULL_OUTPUT (truncated; maskAllClipped never splits a possible token). undefined for an id that is not one of this conversation's tool
 * results (another session's entry, another kind, none).
 */
export async function toolResultText(conv: any, entryId: number): Promise<{ entryId: number; toolCallId: string; text: string; truncated: boolean } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  const message = entry?.model?.[0];
  if (!entry || Number(entry.id) !== entryId || entry.kind !== "pi.tool-result" || !message) return undefined;
  const { text, truncated } = maskAllClipped(textOf(message.content));
  return { entryId, toolCallId: maskAll(String(message.toolCallId ?? "")), text, truncated };
}

/**
 * (RV6 #2) A stored call's whole arguments (GET /api/sessions/:id/entry/:entryId?call=<id>: a card whose arguments
 * clipItems cut), masked (display level) as the state's. undefined for an entry that is not one of this conversation's
 * answers holding call `callId`. shortcut: no size cap — a call's arguments are the model's own output (its output
 * tokens bound them); add one if a provider's grows past the 1 MiB GET /entry/<id> gives a tool result.
 */
export async function toolCallArgs(conv: any, entryId: number, callId: string): Promise<{ entryId: number; args: unknown } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1 || !callId) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  const parts = entry && Number(entry.id) === entryId && entry.kind === "pi.assistant" ? entry.model?.[0]?.content : undefined;
  const part = Array.isArray(parts) ? parts.find((p: any) => p?.type === "toolCall" && p.id === callId) : undefined;
  return part ? { entryId, args: maskDeep(part.arguments ?? {}) } : undefined;
}

// ---- images a tool returned (Stage 2.5m; adapted from pi-pocket (MIT) transcripts.ts entryImage and the
// GET /api/c/:id/image/:entry/:index route): a tool result's image parts (pi-durable's read of a png/jpeg/gif/webp
// returns one) are shown as thumbnails; the state only says how many (item.images), the bytes come from here.
/** Image parts shown per tool result (the rest are not linked). */
export const MAX_TOOL_IMAGES = 8;
/** Largest image served (decoded bytes): the upload cap, as the raw route's. */
export const TOOL_IMAGE_MAX_BYTES = UPLOAD_MAX_BYTES;

/**
 * The `n`th image part of one stored tool result (GET /api/sessions/:id/image/:entryId/:n), as bytes and the type its
 * magic number says (png/jpeg/gif/webp; never SVG, whatever mimeType the part claims). undefined for an id that is not
 * one of this conversation's tool results, an index past its images (or MAX_TOOL_IMAGES), data that is not strict
 * base64, an image over TOOL_IMAGE_MAX_BYTES, bytes that are no known image, or bytes holding a known secret (image
 * bytes cannot be masked: refused, as the raw route does).
 */
export async function toolResultImage(conv: any, entryId: number, n: number, log?: (l: string) => void): Promise<{ bytes: Uint8Array; mime: ImageMime } | undefined> {
  if (!Number.isSafeInteger(entryId) || entryId < 1 || !Number.isSafeInteger(n) || n < 0 || n >= MAX_TOOL_IMAGES) return undefined;
  const page = await conv.entries({ minEntryId: entryId, maxEntryId: entryId }, 1, undefined, context);
  const entry = page.items?.[0];
  const message = entry?.model?.[0];
  if (!entry || Number(entry.id) !== entryId || entry.kind !== "pi.tool-result" || !Array.isArray(message?.content)) return undefined;
  const part = message.content.filter((p: any) => p?.type === "image")[n];
  const data = part?.data;
  // strict base64 (Buffer.from would skip anything else), its length checked before decoding
  if (typeof data !== "string" || data.length % 4 !== 0 || data.length > Math.ceil(TOOL_IMAGE_MAX_BYTES / 3) * 4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) return undefined;
  const bytes = new Uint8Array(Buffer.from(data, "base64"));
  const mime = sniffImage(bytes);
  if (!mime || bytes.length > TOOL_IMAGE_MAX_BYTES) return undefined;
  if (containsKnownSecret(Buffer.from(bytes).toString("utf8"))) {
    log?.(`tool image refused: contains a known secret (${bytes.length} bytes)`);
    return undefined;
  }
  return { bytes, mime };
}

// used by src/agent.ts and src/fork.ts (agent.ts does not export them)
export { HISTORY_PAGE, HISTORY_SCAN, isForkable, isUserEntry, textOf, userItem };
