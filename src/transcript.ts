// The transcript's view (Stage 5.7s2, review R8 S9: moved from src/agent.ts, which exports these names again for the
// modules that import them from there): the entry kind -> item converter table and the helpers the converters share.
// It imports src/agent.ts for types only (tests/src-modules.test.ts: no value-import cycle).
import { BACKGROUND_ENTRY_KIND, BG_NEXT_PART, BG_STATUSES, BG_TELL_MAX } from "./background.ts";
import { entryViewTable, type Stamp } from "./features/entry-views.ts";
import { GOAL_ENTRY_KIND, GOAL_EVENTS, GOAL_PREFIX, goalEntryText, MAX_CHECKS, type GoalEvent } from "./goals.ts";
import { NUM_ID } from "./ids.ts";
import { maskAll, maskClip } from "./mask.ts";
import { PIP_REPORT_KIND, PIP_REPORT_STATUSES, VIA_PREFIX } from "./pip.ts";
import { PR_COMMENT_ENTRY_KIND, prCommentNote } from "./pr-comment.ts";
import { PR_REPORT_ENTRY_KIND, PR_WATCH_ENTRY_KIND, prUrlParts } from "./pr-watch.ts";
import { PUSH_ENTRY_KIND, pushNote } from "./push.ts";
import { SCHEDULE_ENTRY_KIND, SCHEDULED_PREFIX, scheduleNoteText, scheduleSkipText, SKIP_TEXT } from "./schedules.ts";
import { SHELL_ENTRY_KIND, SHELL_STATUSES, type ShellStatus } from "./shell.ts";
import { SPEND_ENTRY_KIND, spendStopText } from "./spend.ts";
import { REPORT_ENTRY_KIND, SUBAGENT_ENTRY_KIND, SUBAGENT_MESSAGE_KIND, type ReportStatus } from "./subagents.ts";
import { MEMBER_ENTRY_KIND, MESSAGE_ENTRY_KIND, TEAM_NOTES, teamMessageBody } from "./teams.ts";
import { ATTACH_ENTRY_KIND, MAX_ATTACHMENTS } from "./upload.ts";
import { WORKFLOW_ENTRY_KIND } from "./workflows.ts";

/**
 * The transcript's entry kind -> item converters (Stage 3.0y, src/features/entry-views.ts): viewItems hands each entry
 * to its kind's converter. A feature registers its kind beside its own code below, with the note codes it emits.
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
    ...uploadOwner(a),
  }));
  // a typed template / skill command (Stage 2.5e): what was typed, shown with the text it became folded below it
  const c = data.command;
  const command = c && typeof c.typed === "string" && (c.kind === "template" || c.kind === "skill") ? { command: { kind: c.kind, name: String(c.name ?? ""), typed: c.typed } } : {};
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
/**
 * The transcript note of a worktree change (Stage 2.3b): a display-only entry {event: "created" | "removed", branch,
 * skipped?} with no model message (pi-durable appends it at once, even mid-run, and it starts no run). The model learns
 * its new folder from the cwd section, which pi-durable patches into the context when it changes.
 */
export const WORKTREE_ENTRY_KIND = "piayn.worktree";
// its note: the session moved into its own worktree, or out of it (Remove worktree; the branch stays). No model message,
// so its time is the data's own (at, written since Stage 2.3c; older notes have none)
entryViews.register(WORKTREE_ENTRY_KIND, {
  notes: ["worktree_created", "worktree_created_skipped", "worktree_removed"],
  view: (entry, { items }) => {
    if (!entry.data || typeof entry.data.branch !== "string") return;
    const d = entry.data, branch = d.branch, skipped = Number(d.skipped) || 0;
    const w = stamp(entry, d);
    if (d.event === "removed") items.push({ type: "note", code: "worktree_removed", params: { branch }, text: `Removed the worktree; the branch ${branch} stays, and the session works in the project folder again.`, ...w });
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
      ...(typeof d.error === "string" && d.error ? { error: d.error } : {}), ...stamp(entry, message ?? d),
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
    items.push({ type: "team-message", from: str(d.from), fromId: NUM_ID.test(String(d.fromId ?? "")) ? String(d.fromId) : "", to: str(d.to), ...note, text: teamMessageBody(textOf(message?.content)), ...src });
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

// used by src/agent.ts's transcript code (not exported from there)
export { entryViews, stamp, textOf, userItem };
