/**
 * Workflows (Stage 5.2g, D276): the `subagent` tool's workflow action runs a definition of up to 32 nodes (src/
 * workflow-graph.ts) as subagent children of the session that started it. A node starts once every node it depends on
 * completed and no node of this session at work writes files its writes overlap (no slots since Stage 10.9t, D552: the
 * independent ones all start at once); its final answer goes to <session folder>/.piayn/workflows/<run>/<node>.md for
 * the nodes after it. The parent hears once, when a run ends or stops (one report through the subagents' courier), not
 * per node. A failed, stopped or cancelled node blocks only the nodes that depend on it; they are skipped once nothing of
 * the run works any more (a failed node could come back meanwhile).
 *
 * Ideas from oh-my-openagent (packages/senpi-task/src/dag: dependency-frontier admission, skip cascade only at
 * quiescence, one wake of the parent per run, handoff files; its code is under the Sustainable Use License and is not
 * copied). Its WAL and recovery are pi-durable's commits and task phases here.
 *
 * State: two documents of the parent conversation. WorkflowDefsDoc holds each run's definition (written at a start or
 * an amendment only: it is large); WorkflowDoc the runs' and nodes' states, which the scheduler follows. Each node's
 * child is a real subagent session (a ChildRecord named wf<k>-<node>, tagged `workflow`), so the board, the stall watch,
 * the deletes and the cards see it as any child.
 *
 * Tasks (background tasks of the parent conversation, always installed with the subagents' tasks):
 * - piayn.workflow-scheduler, one per parent while a run is active: its `admit` commit decides what starts, creates
 *   those children (conversation, configuration, meta, record, node task) and puts a run's report in the outbox; it
 *   submits nothing (pi-durable takes one submit per commit, Stage 5.0d). (Stage 10.4g, D495) Between two passes it
 *   sleeps, no invocation: woken (WorkflowWake) by what changes what it admits by (wakeWorkflows), else after
 *   WAKE_POLL_MS. Its `wait` phase (a watch of the documents until 10.4g) is left for a task made before: it admits.
 * - piayn.workflow-node, one per node attempt: checks that its dependencies' files are there, sends the brief (one
 *   submit, in its own commit), waits for the answer, writes the file (masked, at most 1 MB, overwritten) and records
 *   the outcome (ignored when a retry or an amendment replaced that attempt). Every phase may run again after a restart.
 *
 * Nothing here imports src/subagents.ts or src/agent.ts (they import this): what it needs comes in WorkflowDeps.
 */
import { defineDoc, defineTask, LiveDoc, SubmissionSettled, type JsonObject } from "@earendil-works/pi-durable";
import type { BgStopped } from "./background.ts";
import { BACKGROUND, followedOf, HeldSent, MessageGone, notifyFor, parkUntilEnded, SendStale, settledOnce, signalOf, sleepFor, submissionOf, terminal, UPDATED, withdrawStranded, WorkflowWake, wokeFor, type Notify, type Settled } from "./durable-wait.ts";
import { createLinkedSession } from "./linked-session.ts";
import { chooseLinkedModel, keyOf, type LinkedModelDeps } from "./linked-models.ts";
import { addFeedback, endFeedback, FEEDBACK_ENTRY_KIND, FEEDBACK_OPEN, noteFeedbackChanged, type FeedbackAsk } from "./feedback-doc.ts";
import { errLine, maskAll, maskClip, maskExec } from "./mask.ts";
import { pathsOf } from "./path-flavor.ts";
import type { ProjectBackend } from "./backend.ts";
import type { PendingReport, SubagentsState } from "./subagents.ts";
import { WORKFLOW_GUIDE, WORKFLOW_GUIDE_VERSION } from "./workflow-guide.ts";
import { compileWorkflow, diffFingerprints, downstream, globCovers, graphErrorsText, writesOverlap, type WorkflowDef, type WorkflowNodeInput } from "./workflow-graph.ts";
import { ONE_LINE, oneLine } from "./fence.ts";
import { Refusal, refuse } from "./refusal.ts";
import { excludePiaynData } from "./worktrees.ts";

/** Runs of one session that are not over (running or paused) at once. */
export const MAX_ACTIVE_WORKFLOWS = 4;
/** Ended runs kept (the oldest go from both documents; their files stay). */
export const MAX_ENDED_WORKFLOWS = 16;
/** Longest handoff file (bytes of its text; the rest is cut). */
export const MAX_HANDOFF = 1_000_000;
/** Longest run report (characters), and its lines. */
export const MAX_WORKFLOW_REPORT = 6000;
const MAX_REPORT_LINE = 300;
/** A node's answer kept for the status and the report (characters), and its error. */
const MAX_OUTPUT = 600;
const MAX_ERROR = 300;
/** Where a session's workflow files are, from its folder. */
export const WORKFLOWS_DIR = ".piayn/workflows";
/** A workflow node's child name: wf<k>-<node id>. A spawn may not take such a name. */
export const WORKFLOW_CHILD_NAME = /^wf\d+-/;
/** A run's card in the parent's transcript (display-only: the tool's result tells the model; Stage 5.2k). */
export const WORKFLOW_ENTRY_KIND = "piayn.workflow";
/** What a run's report starts with. */
export const WORKFLOW_REPORT_PREFIX = "[workflow ";

export type NodeState = "pending" | "queued" | "running" | "held" | "completed" | "failed" | "stopped" | "cancelled" | "skipped";
export type RunStatus = "running" | "paused" | "completed" | "failed" | "cancelled";
export type WorkflowNode = {
  state: NodeState;
  wave: number;
  /** Incremented by each new start of the node (retry, revive, amendment): a task of an older one records nothing. */
  attempt: number;
  sessionId?: string;
  /** Earlier attempts' sessions (a retry starts a new one), at most 5 (earlier ones: WorkflowDefs.pruned). */
  attempts?: string[];
  /** Why a queued node waits: a node at work writing the same files (scopeWith), plan mode, a model failure. (A document
   * from before Stage 10.9t may still hold "slot" until the scheduler's next pass: `waitOf` reads it as no reason.) */
  waitsFor?: "scope" | "plan" | "model";
  scopeWith?: string;
  /** (send, Stage 5.2h) the message a finished node is revived with when it starts again. */
  revive?: string;
  /** When it became pending or queued (its wait's clock), started and ended. */
  queuedAt?: number;
  startedAt?: number;
  endedAt?: number;
  /** Why it failed (masked, one line), or the dependency it was skipped for. */
  error?: string;
  skippedFor?: string;
  /** The start of its answer (masked); a failed node's too, when its result file could not be written (Stage 13.3c). */
  output?: string;
  modelFailed?: true;
  /** (Stage 12.0g, D615) A worktree node's branch, once its worktree was made (or taken over by a retry). */
  branch?: string;
  /** (Stage 12.0g) A retry's: the earlier attempt's session, whose worktree the new one takes over. */
  wtFrom?: string;
  /**
   * (Stage 12.2e, D623) A person's feedback the node runs again on (send's person way): its item in the parent's
   * FeedbackDoc, the attempt that answers it, the request id its message goes out with (a person's, D332) and that
   * message's entry data (until it starts). Ended with the attempt (record), or by the scheduler's pass when that
   * attempt will not answer it (cancelled, skipped, amended).
   */
  feedback?: { id: number; attempt: number; mark: string; entry?: JsonObject };
};
export type WorkflowRun = {
  name?: string;
  gen: number;
  /** Incremented by every change of plan (retry, send, amend, cancel): a report is due again at the next end. */
  round: number;
  status: RunStatus;
  pauseWhy?: "held" | "model";
  createdAt: number;
  endedAt?: number;
  /** The waves (the deepest node's). */
  waves: number;
  /** `${round}:${status}:${pauseWhy}` of the last report: never the same report twice (a restart too). */
  told?: string;
  /** A cancel of the whole run (Stage 5.2h). */
  cancelled?: true;
  /** What a person did to it since its last report (a retry, a cancel: the routes), told in the next one. */
  notes?: string[];
  /** (Stage 13.3c) How many older ones `notes` no longer has (it keeps 10). */
  notesCut?: number;
  nodes: Record<string, WorkflowNode>;
};
/** A node's model, chosen at the start (the spawn's rules: the parent's, or one of the owner's list). */
export type NodeModel = { provider: string; modelId: string; thinking: string; other?: true };
/**
 * pruned (Stage 11.4u, D575): the sessions of the nodes of ended runs no longer kept (each attempt's), which the parent's
 * delete takes along (src/features/workflows.ts): their runs and records are gone, the sessions stay until then; and
 * (Stage 11.4y, D577) the earlier attempts' sessions beyond the 5 a node keeps.
 */
export type WorkflowDefs = { runs: Record<string, { gen: number; def: WorkflowDef; fp: Record<string, string>; models: Record<string, NodeModel> }>; pruned?: string[] };
/** guide (Stage 5.2j): the guide version the session read (op guide); guideRefused: the version a start or amend was refused once for. */
export type WorkflowsState = { next: number; tick: number; scheduler?: number; runs: Record<string, WorkflowRun>; guide?: number; guideRefused?: number };

export const WorkflowDefsDoc = defineDoc<WorkflowDefs>({
  kind: "piayn.workflow-defs",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial", // a fork starts with no workflows (its children are the parent's)
  initial: () => ({ runs: {} }),
});
export const WorkflowDoc = defineDoc<WorkflowsState>({
  kind: "piayn.workflows",
  version: 1,
  scope: "conversation",
  history: "latest",
  checkpointWhen: () => false,
  fork: "initial",
  initial: () => ({ next: 0, tick: 0, runs: {} }),
});

const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const TERMINAL_NODE: readonly NodeState[] = ["completed", "failed", "stopped", "cancelled", "skipped"];
const DEAD_NODE: readonly NodeState[] = ["failed", "stopped", "cancelled", "skipped"];
const ENDED_RUN: readonly RunStatus[] = ["completed", "failed", "cancelled"];
export const nodeEnded = (s: NodeState) => TERMINAL_NODE.includes(s);
export const runActive = (r: Pick<WorkflowRun, "status">) => !ENDED_RUN.includes(r.status);
/** Run ids in start order (wf2 before wf10). */
export const runOrder = (ids: Iterable<string>) => [...ids].sort((a, b) => Number(a.slice(2)) - Number(b.slice(2)));
/** A node's child name. */
export const nodeChildName = (run: string, node: string) => `${run}-${node}`;
/** A node's handoff file, from the session's folder. */
export const handoffPath = (run: string, node: string) => `${WORKFLOWS_DIR}/${run}/${node}.md`;
/**
 * (Stage 12.0e, D613) A node's scratch folder, from the session's folder: beside its result file, made when it starts,
 * writable by its write and edit calls whatever its writes (a read-only node's too: the guards, scratchWrite), for its
 * notes, scripts and measurements. It stays as the result files do (a run kept no more leaves its files).
 */
export const scratchDir = (run: string, node: string) => `${WORKFLOWS_DIR}/${run}/${node}.scratch`;
/** A node's wait as read from its document: a known reason, or none (Stage 11.0b: an old document's "slot"). */
const waitOf = (n: WorkflowNode): WorkflowNode["waitsFor"] => (n.waitsFor === "scope" || n.waitsFor === "plan" || n.waitsFor === "model" ? n.waitsFor : undefined);
const set = <O extends object, K extends keyof O>(o: O, k: K, v: O[K]) => { if (o[k] !== v) o[k] = v; };
const unset = <O extends object>(o: O, k: keyof O) => { if (Object.hasOwn(o, k)) delete o[k]; };

/**
 * One scheduling pass over a parent's runs (pure over the documents' values; the scheduler's commit, tests). Pending and
 * queued nodes whose dependencies all completed start in order (runs in start order, nodes as defined; no slots since
 * Stage 10.9t), unless plan mode holds a writing node (or one with checks), a node at work writes overlapping files, or the run paused for a
 * model failure; each started one becomes "running" here (the caller makes its child). A run with nothing at work and nothing
 * started skips the nodes behind a dead one (the cascade), then its status follows its nodes. Returns the started nodes.
 */
export function scheduleRuns(
  runs: Record<string, WorkflowRun>,
  defs: WorkflowDefs["runs"],
  o: { planOn: boolean; now: number; overlap: (a: readonly string[] | undefined, b: readonly string[] | undefined) => boolean },
): { run: string; node: string }[] {
  const started: { run: string; node: string }[] = [];
  const nodeDef = (run: string, id: string): WorkflowNodeInput | undefined => own(defs, run)?.def.nodes.find((n) => n.id === id);
  // the writes of every node at work, across runs (read-only nodes write nothing)
  // (Stage 12.0g, D615) a worktree node's writes are in its own folder: it waits for none, and none waits for it
  const atWork: { run: string; id: string; writes?: string[] }[] = [];
  for (const [rid, r] of Object.entries(runs)) for (const [id, n] of Object.entries(r.nodes)) if ((n.state === "running" || n.state === "held") && !nodeDef(rid, id)?.worktree) atWork.push({ run: rid, id, writes: nodeDef(rid, id)?.writes });
  for (const rid of runOrder(Object.keys(runs))) {
    const run = runs[rid]!;
    if (!runActive(run)) continue;
    const def = own(defs, rid)?.def;
    if (!def) continue;
    let startedHere = 0;
    for (const nd of def.nodes) {
      const n = own(run.nodes, nd.id);
      if (!n || (n.state !== "pending" && n.state !== "queued")) continue;
      const deps = (nd.dependsOn ?? []).map((d) => own(run.nodes, d)?.state);
      if (deps.some((s) => s !== "completed")) {
        // waiting for its dependencies (or behind a dead one: skipped below once the run is quiet)
        set(n, "state", "pending");
        unset(n, "waitsFor"); unset(n, "scopeWith");
        continue;
      }
      if (n.state === "pending") n.queuedAt = o.now; // (ready from now: its wait's clock)
      const wait = (why: NonNullable<WorkflowNode["waitsFor"]>, withId?: string) => {
        set(n, "state", "queued");
        set(n, "waitsFor", why);
        if (withId) set(n, "scopeWith", withId); else unset(n, "scopeWith");
      };
      if (run.pauseWhy === "model") { wait("model"); continue; }
      // (Stage 12.6e, D653) a read-only node with checks runs commands: it waits for the plan too
      if (o.planOn && (nd.writes?.length || nd.checks?.length)) { wait("plan"); continue; }
      const clash = nd.writes?.length && !nd.worktree ? atWork.find((w) => o.overlap(w.writes, nd.writes)) : undefined;
      if (clash) { wait("scope", clash.run === rid ? clash.id : `${clash.run}/${clash.id}`); continue; }
      startedHere++;
      n.state = "running";
      unset(n, "waitsFor"); unset(n, "scopeWith");
      if (!nd.worktree) atWork.push({ run: rid, id: nd.id, writes: nd.writes });
      started.push({ run: rid, node: nd.id });
    }
    const states = () => Object.values(run.nodes).map((n) => n.state);
    const working = () => states().some((s) => s === "running");
    const holding = () => states().some((s) => s === "held");
    // quiet (nothing running or held, nothing started): the nodes behind a dead one are skipped, in a cascade
    if (!working() && !holding() && !startedHere) {
      for (let again = true; again;) {
        again = false;
        for (const nd of def.nodes) {
          const n = own(run.nodes, nd.id);
          if (!n || (n.state !== "pending" && n.state !== "queued")) continue;
          const dead = (nd.dependsOn ?? []).find((d) => DEAD_NODE.includes(own(run.nodes, d)?.state as NodeState));
          if (dead === undefined) continue;
          n.state = "skipped";
          n.skippedFor = dead;
          n.endedAt = o.now;
          unset(n, "waitsFor"); unset(n, "scopeWith");
          again = true;
        }
      }
    }
    // the run's status
    const all = states();
    let status: RunStatus = "running";
    let why: WorkflowRun["pauseWhy"];
    if (all.every((s) => nodeEnded(s))) status = run.cancelled ? "cancelled" : all.every((s) => s === "completed") ? "completed" : "failed";
    else if (!working() && !startedHere && run.pauseWhy === "model") { status = "paused"; why = "model"; }
    else if (!working() && !startedHere && holding() && def.nodes.every((nd) => {
      // nothing could start but what a held node (or one behind it) holds
      const n = own(run.nodes, nd.id)!;
      return n.state === "held" || nodeEnded(n.state) || n.state === "pending" || (n.state === "queued" && n.waitsFor === "scope" && own(run.nodes, n.scopeWith ?? "")?.state === "held");
    })) { status = "paused"; why = "held"; }
    set(run, "status", status);
    if (status === "paused") set(run, "pauseWhy", why); else if (run.pauseWhy !== "model") unset(run, "pauseWhy");
    if (ENDED_RUN.includes(status)) set(run, "endedAt", run.endedAt ?? o.now); else unset(run, "endedAt");
  }
  return started;
}

/** Counts of a run's nodes by state. */
export function nodeCounts(run: Pick<WorkflowRun, "nodes">): Record<NodeState, number> & { total: number } {
  const c: any = { pending: 0, queued: 0, running: 0, held: 0, completed: 0, failed: 0, stopped: 0, cancelled: 0, skipped: 0, total: 0 };
  for (const n of Object.values(run.nodes)) { c[n.state]++; c.total++; }
  return c;
}
/** The wave a run is at: the smallest wave with a node not ended (all ended: the last). */
export function currentWave(run: Pick<WorkflowRun, "nodes" | "waves">): number {
  const open = Object.values(run.nodes).filter((n) => !nodeEnded(n.state)).map((n) => n.wave);
  return open.length ? Math.min(...open) : run.waves;
}

/** The key of a report: due again only when it changes. */
export const reportKey = (run: Pick<WorkflowRun, "round" | "status" | "pauseWhy">) => `${run.round}:${run.status}:${run.pauseWhy ?? ""}`;
/** Whether run `run` owes its parent a report now (it ended or paused, and not told so). */
export const reportDue = (run: WorkflowRun) => (run.status !== "running") && run.told !== reportKey(run);

/**
 * (Stage 11.9s, D600; after oh-my-openagent's "treat as false until you prove it") The last line of a completed run's
 * report: its nodes' answers are claims the parent checks before it calls the work done (the guide's last sentence says
 * so too, but it is read once per session; this comes with each run's end). A fixed text: nothing a model or a person
 * wrote is in it.
 */
export const WORKFLOW_CHECK = "Each result is a claim: read the files and check the deliverable yourself before you tell the user it is done; send or retry a node that falls short.";

/** (Stage 13.3c) A failed node's answer, when it gave one: its result file was not written, so only this says it. */
const unsaved = (n: WorkflowNode) => (n.state === "failed" && n.output ? `; its answer, saved in no file: ${oneLine(n.output, MAX_OUTPUT)}` : "");
/**
 * A run's report to its parent (one message, at most MAX_WORKFLOW_REPORT characters): the head line, the failed and
 * stopped nodes first, then what was skipped and why, then the completed ones with the start of their answers; lines
 * over the cap fold into "… N more". `modelFailed`: the text the subagents' reports add (MODEL_FAILED). A completed run's
 * ends with WORKFLOW_CHECK (Stage 11.9s: its head no longer says "no reply needed", which read as "done").
 */
export function workflowReportText(rid: string, run: WorkflowRun, order: readonly string[], modelFailed: string): string {
  const c = nodeCounts(run);
  const name = run.name ? ` "${oneLine(run.name, 80).replace(/"/g, "'")}"` : "";
  const files = `Results: ${WORKFLOWS_DIR}/${rid}/<node>.md`;
  const tally = (["completed", "failed", "stopped", "cancelled", "skipped"] as const).filter((k) => c[k]).map((k) => `${c[k]} ${k}`).join(", ");
  const nodes = order.map((id) => [id, run.nodes[id]!] as const);
  const lineOf = (id: string, n: WorkflowNode) => oneLine(
    n.state === "completed" ? `- ${id}: ${n.output ?? ""}`
      : n.state === "skipped" ? `- ${id} skipped (needs ${n.skippedFor ?? "a node that did not complete"})`
        : n.state === "held" ? `- ${id} held: the user stopped it; your brief waits there until the user sends or withdraws it`
          : `- ${id} ${n.state}${n.error ? `: ${n.error}` : ""}${n.modelFailed ? " [MODEL_FAILED]" : ""}`, MAX_REPORT_LINE) + unsaved(n);
  let head: string, tail = "";
  if (run.status === "completed") { head = `${WORKFLOW_REPORT_PREFIX}${rid}${name} completed: ${c.completed}/${c.total} nodes] ${files}`; tail = WORKFLOW_CHECK; }
  else if (run.status === "cancelled") head = `${WORKFLOW_REPORT_PREFIX}${rid}${name} cancelled: ${tally}] ${files}`;
  else if (run.status === "paused" && run.pauseWhy === "held") {
    head = `${WORKFLOW_REPORT_PREFIX}${rid}${name} paused: the user stopped ${nodes.filter(([, n]) => n.state === "held").map(([id]) => `node ${id}`).join(", ")}; the rest waits for it; the final report comes by itself] ${files}`;
  } else if (run.status === "paused") {
    head = `${WORKFLOW_REPORT_PREFIX}${rid}${name} paused: a node's model or provider failed, so no new node starts (${tally})] ${files}`;
    tail = `${modelFailed} When the user has fixed it, retry the failed nodes, or cancel the workflow.`;
  } else {
    head = `${WORKFLOW_REPORT_PREFIX}${rid}${name} ended with failures: ${tally}] ${files}`;
    tail = Object.values(run.nodes).some((n) => n.modelFailed) ? `${modelFailed} When the user has fixed it, retry the failed nodes.` : "Retry the nodes, or amend the definition.";
  }
  const rank = (s: NodeState) => (s === "failed" || s === "stopped" || s === "held" ? 0 : s === "cancelled" || s === "skipped" ? 1 : s === "completed" ? 2 : 3);
  const lines = nodes.filter(([, n]) => rank(n.state) < 3).sort((a, b) => rank(a[1].state) - rank(b[1].state)).map(([id, n]) => lineOf(id, n));
  const notes = (run.notes ?? []).map((n) => oneLine(n, MAX_REPORT_LINE)).slice(-5);
  const cut = (run.notesCut ?? 0) + (run.notes ?? []).length - notes.length;
  const noted = notes.length ? `(${cut ? `${cut} earlier note${cut === 1 ? "" : "s"} left out; ` : ""}${notes.join("; ")})` : "";
  const room = MAX_WORKFLOW_REPORT - head.length - tail.length - noted.length - 80;
  const out: string[] = [];
  let used = 0, more = 0;
  for (const l of lines) {
    if (used + l.length + 1 > room) { more++; continue; }
    out.push(l);
    used += l.length + 1;
  }
  if (more) out.push(`- … ${more} more (see their files and op status)`);
  return [head, ...out, ...(noted ? [noted] : []), ...(tail ? [tail] : [])].join("\n");
}

/**
 * The server's line after a node's brief: the files it reads first, where its answer goes, its scratch folder (12.0e).
 * `home` (Stage 12.0g, D615: a worktree node's, which works in its own folder): the session folder, the paths from it.
 */
export function nodeFooter(rid: string, node: string, deps: readonly string[], home?: (rel: string) => string): string {
  const at = home ?? ((p: string) => p);
  const reads = deps.length ? `what you depend on is in ${deps.map((d) => at(handoffPath(rid, d))).join(", ")} (read them first). Your` : "your";
  return `[workflow ${rid}, node ${node}: ${reads} final answer is saved as ${at(handoffPath(rid, node))} for the nodes after you. Notes, scripts and measurements may go in your scratch folder ${at(scratchDir(rid, node))}/ (always writable; the nodes after you do not read it).]`;
}
/**
 * (Stage 12.0g, D615) A worktree node's line after the footer: where it works, from what (`from`: the session folder's
 * branch, short HEAD, its uncommitted changes, which are not in it), and how its work comes back.
 */
export function worktreeLine(w: { path: string; branch: string; from?: { branch?: string; head: string; changes: number } }): string {
  const f = w.from ? ` from the session folder's ${w.from.branch ? `branch ${w.from.branch}` : "detached HEAD"} at ${w.from.head}${w.from.changes ? ` (its ${w.from.changes} uncommitted change${w.from.changes === 1 ? " is" : "s are"} not in it)` : ""}` : "";
  return `[You work in a git worktree of your own: ${w.path}, branch ${w.branch}${f}. Your writes are from there. Commit your work on that branch and name the branch and the commit in your final answer; nothing merges it by itself.]`;
}
/** (Stage 12.0g, D615) The line of a node whose dependencies worked in worktrees of their own: their branches and last commits. */
export function dependsBranchesLine(list: readonly { node: string; branch: string; tip?: string }[]): string {
  return `[${list.map((x) => `${x.node} worked on branch ${x.branch}${x.tip ? ` (at ${x.tip})` : ""}`).join("; ")}: that work is not in your folder; merge or cherry-pick what you need with git.]`;
}

// ---- (Stage 12.0e, D613) a refused definition kept, and a patch over it ----
/** How long a refused or checked definition is kept for a patch (or until the conversation's next start). */
export const DRAFT_MS = 30 * 60_000;
/** Most definitions kept at once (the oldest go). */
const MAX_DRAFTS = 100;
/** The last line of a refused or failed check: how to send only the fixes. */
export const FIX_PATCH = 'Fix them all: send {op: "start", patch: [{id, only the fields to change}]} with the nodes to fix; the rest of this definition is kept (30 minutes, until your next start). In a patch null removes a field, a new id adds a node, {id, remove: true} drops one; name and common may come along. op "check" takes a patch too.';
type DraftDef = { name?: unknown; common?: unknown; nodes: any[] };
/**
 * A definition from kept `draft` and patch `w` ({patch: [{id, ...fields}], name?, common?}; pure): a node named is
 * changed field by field (null removes one; {remove: true} drops the node), a new id is added at the end; name and common
 * the same (null removes). The result is checked as a whole by the caller (compileWorkflow). `draft` is not changed.
 */
export function patchDefinition(draft: DraftDef, w: any): { ok: true; def: DraftDef } | { ok: false; message: string } {
  if (w?.nodes !== undefined) return { ok: false, message: "bad_workflow: send nodes or patch, not both (a patch changes the definition kept from your last refused or checked one)." };
  const patch: unknown = w?.patch;
  if (!Array.isArray(patch) || patch.length > 64 || patch.some((p: any) => !p || typeof p !== "object" || Array.isArray(p) || typeof p.id !== "string")) {
    return { ok: false, message: "bad_workflow: patch is a list of {id, ...the fields to change} (at most 64)." };
  }
  const nodes: any[] = (Array.isArray(draft.nodes) ? draft.nodes : []).map((n) => (n && typeof n === "object" && !Array.isArray(n) ? { ...n } : n));
  const at = (id: string) => nodes.findIndex((n) => n?.id === id);
  for (const p of patch as any[]) {
    const i = at(p.id);
    if (p.remove === true) {
      if (i < 0) return { ok: false, message: `bad_workflow: the kept definition has no node ${String(p.id).slice(0, 40)} to remove.` };
      nodes.splice(i, 1);
      continue;
    }
    const n: any = i < 0 ? { id: p.id } : nodes[i];
    for (const [k, v] of Object.entries(p)) {
      if (k === "id" || k === "remove") continue;
      if (v === null) delete n[k]; else n[k] = v;
    }
    if (i < 0) nodes.push(n);
  }
  const def: DraftDef = { nodes };
  for (const k of ["name", "common"] as const) {
    const v = w?.[k] !== undefined ? w[k] : draft[k];
    if (v !== undefined && v !== null) def[k] = v;
  }
  return { ok: true, def: { ...(def.name !== undefined ? { name: def.name } : {}), ...(def.common !== undefined ? { common: def.common } : {}), nodes } };
}

/** A node's status line (op status): its state, session, wait, error or answer. */
export function nodeLine(id: string, n: WorkflowNode, nd: WorkflowNodeInput | undefined, rid: string, now: number): string {
  const sess = n.sessionId ? ` (session ${n.sessionId}${n.attempt > 1 ? `, attempt ${n.attempt}` : ""}${n.branch ? `, worktree ${n.branch}` : ""})` : "";
  const ago = (t?: number) => (t ? ` ${Math.max(0, Math.round((now - t) / 1000))} s` : "");
  if (n.state === "completed") return `- ${id}: completed${sess} -> ${handoffPath(rid, id)}`;
  if (n.state === "running") return `- ${id}: running${sess},${ago(n.startedAt)}`;
  if (n.state === "held") return `- ${id}: held${sess}: the user stopped it`;
  if (n.state === "queued") {
    // (Stage 11.0b) no reason: an old document's slot wait, until the scheduler's next pass
    const w = waitOf(n);
    return `- ${id}: queued${ago(n.queuedAt)}${w ? `: ${w === "scope" ? `after ${n.scopeWith} (same files)` : w === "plan" ? "plan mode: writes and checks wait for the plan's approval" : "the run paused for a model failure"}` : ""}`;
  }
  if (n.state === "pending") return `- ${id}: pending: needs ${(nd?.dependsOn ?? []).join(", ")}`;
  if (n.state === "skipped") return `- ${id}: skipped (needs ${n.skippedFor ?? "?"})`;
  return `- ${id}: ${n.state}${sess}${n.error ? `: ${n.error}` : ""}${n.modelFailed ? " [model or provider]" : ""}${unsaved(n)}`;
}
/** A run's head line (op status). */
export function runHead(rid: string, run: WorkflowRun): string {
  const c = nodeCounts(run);
  const parts = (["running", "held", "queued", "pending", "failed", "stopped", "cancelled", "skipped"] as const).filter((k) => c[k]).map((k) => `${c[k]} ${k}`);
  return `${rid}${run.name ? ` "${oneLine(run.name, 80)}"` : ""}: ${run.status}${run.pauseWhy ? ` (${run.pauseWhy})` : ""}, wave ${currentWave(run)}/${run.waves}, ${c.completed}/${c.total} completed${parts.length ? `, ${parts.join(", ")}` : ""}`;
}

/** What a node task reports: as the subagents' reporter's outcomes (src/subagents.ts reportOf). */
export type NodeOutcome = { status: "answered" | "failed" | "stopped"; why?: string; answer?: string; answerId?: number; modelFailed?: boolean };

/**
 * (Stage 12.2e, D623) A person's feedback on a node through send (src/features/feedback.ts): what it asks (the target is
 * filled in here: the node's current session), whether an ended node may run again (redo), and how a node at work gets
 * it (src/feedback.ts start: a follower sends it — a steer, or after its current work — and follows its answer).
 */
export type PersonSend = {
  ask: Omit<FeedbackAsk, "target" | "reopened">;
  redo: boolean;
  steer: (ask: FeedbackAsk) => Promise<{ ok: true; item: { id: number }; again?: true } | { ok: false; refusal: Refusal }>;
};

export type WorkflowDeps = {
  /** agent.ts SessionMeta. */
  meta: any;
  /** src/subagents.ts SubagentsDoc. */
  subagentsDoc: any;
  log: (...a: unknown[]) => void;
  harness: () => any;
  projectOf: (meta: any) => string;
  levels: readonly string[];
  models: LinkedModelDeps;
  /** The kind of the parent agent's message in a child (src/subagents.ts SUBAGENT_MESSAGE_KIND). */
  messageKind: string;
  /** A child's instructions (src/subagents.ts childInstructions). */
  childInstructions: (name: string) => string;
  /** The tools a node's child never gets (the subagent tool, the team tool, ask). */
  removeTools: () => any[];
  /** Stops session `id`'s current work (src/subagents.ts SubagentDeps.stop). */
  stop: (id: string) => Promise<void>;
  /**
   * (Stage 10.9g; D540's way) Stops session `id`'s running background tasks, nothing told (src/features/background.ts
   * stopSession), before a cancel's `stop`: one that ends later must not start a run in a cancelled node. How many ran.
   */
  stopBackground?: (id: string) => Promise<BgStopped>;
  /** src/subagents.ts SubagentDeps.send (`how.notify`, Stage 6.1o: the node task that follows it). */
  send: (id: string, text: string, requestId: string, signal: AbortSignal | undefined, entry?: { kind: string; data: Record<string, unknown> }, how?: { notify?: Notify; still?: (tx: any) => Promise<boolean> }) => Promise<string | undefined>;
  /** (Stage 6.1o) The outcome of a settled message (src/subagents.ts reportOf). */
  reportOf: (context: any, sessionId: string, s: Settled) => Promise<NodeOutcome>;
  /** A delivery's error as an outcome (src/subagents.ts errorReport). */
  errorOutcome: (e: any, signal: AbortSignal | undefined) => NodeOutcome;
  /** Puts reports in the parent's outbox inside a commit (src/subagents.ts putReports). */
  putReports: (tx: any, parentId: any, reports: PendingReport[]) => Promise<void>;
  /** What a report says of a model failure (src/subagents.ts MODEL_FAILED). */
  modelFailed: string;
  /** A project's backend for the handoff files (absent: a bare agent; no files are written or checked). */
  files?: (projectId: string) => ProjectBackend | undefined;
  /** A parent's workflows or children changed: the server pushes its state. */
  onChange: (parentId: string) => void;
  /** (Stage 12.0g, D615) Worktree nodes' worktrees (src/server.ts nodeWorktrees). Absent: a worktree node is refused. */
  worktree?: NodeWorktreeDeps;
};
/** (Stage 12.0g, D615) What a worktree node's worktree needs from the server (src/server.ts nodeWorktrees). */
export type NodeWorktreeDeps = {
  /** Why project `projectId` cannot have worktrees (src/worktrees.ts checkWorktreeSupport), or undefined. */
  check: (projectId: string) => Promise<string | undefined>;
  /**
   * Makes session `sessionId` (a node's: no worktree yet) a worktree of its own from folder `from`'s HEAD, without its
   * uncommitted changes, and moves it there (a failure deletes the session, as a team member's: src/server.ts
   * memberWorktree). Where it is and what it came from, or why not.
   */
  make: (o: { projectId: string; sessionId: string; from: string }) => Promise<{ path: string; branch: string; from: { branch?: string; head: string; changes: number } } | { refuse: string }>;
  /** (a retry) Session `from`'s own worktree moved to session `to` (its folder there, it idle): where; undefined: none to move. */
  take: (o: { projectId: string; from: string; to: string }) => Promise<{ path: string; branch: string } | undefined>;
  /** A branch's last commit, short (undefined: not known). */
  tip: (o: { projectId: string; branch: string }) => Promise<string | undefined>;
};


// ---- (Stage 10.4g, D495) the scheduler's wake ----
/**
 * The longest a scheduler sleeps without a wake: one lost, and a piayn rolled back to one whose scheduler waits by a
 * watch (its pass then). (Stage 10.8h) A parent deleted wakes it (src/session-meta.ts deleteSessionLocked).
 */
export const WAKE_POLL_MS = 120_000;
const SCHEDULER_KIND = "piayn.workflow-scheduler";
const LIVE_TASK = ["pending", "running", "waiting", "sleeping"];
/** The scheduler `doc` names, when it is a live scheduler of conversation `parentId` (a table read). */
const liveScheduler = async (tx: any, parentId: any, doc: WorkflowsState): Promise<any> => {
  const t = doc.scheduler !== undefined ? await tx.task(doc.scheduler) : undefined;
  return t && t.kind === SCHEDULER_KIND && String(t.conversationId) === String(parentId) && LIVE_TASK.includes(t.state?.status) ? t : undefined;
};
/**
 * Something parent `parentId`'s scheduler admits by changed (inside commit `tx`, before its first table write): the tick
 * goes up and, when the scheduler `doc` names is that parent's and sleeps, it is woken under the key it sleeps on. One
 * about to admit (pending, running) reads the change in its pass's commit.
 */
const wakeDoc = async (tx: any, parentId: any, doc: WorkflowsState): Promise<{ live: boolean; woke: boolean }> => {
  doc.tick++;
  const t = await liveScheduler(tx, parentId, doc);
  const key = t?.state.status === "sleeping" ? (t.state.signals ?? []).find((s: any) => s?.signal === WorkflowWake.name)?.key : undefined;
  if (typeof key === "string") await tx.signal(doc.scheduler, WorkflowWake, key, {});
  return { live: !!t, woke: typeof key === "string" };
};
/** A node's states in which the attempt a person's feedback runs on may still answer it. */
const FEEDBACK_LIVE: readonly NodeState[] = ["pending", "queued", "running", "held"];
/**
 * (Stage 12.2e, D623) The person's feedbacks nodes ran again on that their attempt will not answer (cancelled, skipped,
 * or another attempt since: an amend, a retry), ended in the parent's FeedbackDoc (inside commit `tx`, before its first
 * table write: the scheduler's pass). Whether one was.
 */
const sweepFeedback = async (tx: any, parentId: any, doc: WorkflowsState): Promise<boolean> => {
  let any = false;
  for (const run of Object.values(doc.runs)) for (const n of Object.values(run.nodes)) {
    const f = n.feedback;
    if (!f || (n.attempt === f.attempt && FEEDBACK_LIVE.includes(n.state))) continue;
    await endFeedback(tx, parentId, f.id, n.sessionId ?? "", n.attempt !== f.attempt ? { state: "withdrawn" } : { state: "stopped", why: `the node was ${n.state}` });
    delete n.feedback;
    any = true;
  }
  return any;
};
/**
 * (Stage 10.4g, D495) Wakes parent `parentId`'s scheduler, if it has one (inside commit `tx`, before its first table
 * write): a child's record marked deleted or back (src/features/subagents.ts), plan mode changed (src/features/plan.ts),
 * the parent itself deleted (src/session-meta.ts deleteSessionLocked: its pass ends it).
 * Whether it was asleep and woken.
 */
export async function wakeWorkflows(tx: any, parentId: any): Promise<boolean> {
  const doc: WorkflowsState = await tx.doc(WorkflowDoc, parentId);
  return doc.scheduler !== undefined && (await wakeDoc(tx, parentId, doc)).woke;
}

/**
 * (Stage 13.1o) Why a message made for node `node` of run `run` while it worked in session `sessionId` is not wanted
 * there any more (inside the commit that would admit it: a send gate may have held it): the node was cancelled, or a
 * retry or an amendment gives it another session. undefined: it goes (an ended node's too, as before).
 */
export const nodeLeft = async (tx: any, parentId: any, at: { run: string; node: string; sessionId: string }): Promise<string | undefined> => {
  const n: WorkflowNode | undefined = own(own((await tx.doc(WorkflowDoc, parentId) as WorkflowsState).runs, at.run)?.nodes, at.node);
  if (n?.state === "cancelled") return "the node was cancelled";
  // (waiting to start without a message to revive it: its next attempt gets a new session)
  const anew = !n || n.sessionId !== at.sessionId || ((n.state === "pending" || n.state === "queued") && n.revive === undefined);
  return anew ? "the node was started again or removed" : undefined;
};

/** A line its next report carries (what a person did to it). */
const note = (run: WorkflowRun, line: string) => {
  const all = [...(run.notes ?? []), line];
  run.notes = all.slice(-10);
  if (all.length > 10) run.notesCut = (run.notesCut ?? 0) + all.length - 10;
};
/** The request id attempt `attempt` of a node gets its brief under (a person's feedback it runs again on: that one's). */
const briefRequest = (parentId: unknown, run: string, node: string, attempt: number) => `workflow:${parentId}:${run}:${node}:${attempt}`;
/**
 * (Stage 13.2u) Whether entry `answer` of node `at`'s session is what a brief of the node got: that is the node's result,
 * so its run's report has it. `brief`: the request id noted with the message (an old record has none: the attempts' own).
 * A brief a person's Stop held or an Interrupt moved is followed to the request id it went out with. A run's messages
 * settle in one commit, so the brief's settlement is there as soon as the feedback's is.
 */
export async function briefAnswered(harness: any, parentId: unknown, at: { run: string; node: string; sessionId: string }, brief: unknown, answer: number, context: any): Promise<boolean> {
  const conv: any = await harness.conversation(Number(at.sessionId), context);
  if (!conv) return false;
  const doc: WorkflowsState | undefined = await harness.snapshot(WorkflowDoc, Number(parentId), context);
  const attempts = own(own(doc?.runs, at.run)?.nodes, at.node)?.attempt ?? 0;
  const keys = new Set([...(typeof brief === "string" ? [brief] : []), ...Array.from({ length: attempts }, (_, i) => briefRequest(parentId, at.run, at.node, i + 1))]);
  return conv.commit(async (tx: any) => {
    for (const key of keys) { // (a request id it moved to is added at the end: each looked at once)
      const rec: any = await tx.submissionByRequest(conv.id, key);
      if (rec?.status === "done" && Number(rec.answer) === answer) return true;
      const f = rec?.status === "unanswered" ? followedOf(rec) : undefined;
      if (f?.kind === "held" || f?.kind === "moved") keys.add(f.requestId);
    }
    return false;
  }, context);
}
/**
 * (Stage 13.1p) A person's feedback to a node at work went into its session: the run's report says so (inside the
 * follower's commit after the send, src/feedback.ts). Stage 13.2d: a node that has ended meanwhile, or works in another
 * session, is not said to have been at work (false); noted: the request id of the brief it works on (Stage 13.2u).
 */
export const noteNodeFeedback = async (tx: any, parentId: any, at: { run: string; node: string; sessionId: string }): Promise<string | false> => {
  const run = own((await tx.doc(WorkflowDoc, parentId) as WorkflowsState).runs, at.run);
  const n = own(run?.nodes, at.node);
  if (!run || !n || n.sessionId !== at.sessionId || (n.state !== "running" && n.state !== "held")) return false;
  note(run, `node ${at.node} was sent the user's feedback while it worked`);
  return n.feedback?.attempt === n.attempt ? n.feedback.mark : briefRequest(parentId, at.run, at.node, n.attempt);
};

/** The node task's input. */
/** (Stage 12.0g, D615) pid: the project; wt: a worktree node's — the folder its worktree comes from, a retry's earlier session. */
/** (Stage 12.2e, D623) feedback: the person's feedback this attempt answers (its item id) and its message's entry. */
type NodeInput = { run: string; node: string; attempt: number; sessionId: string; name: string; text: string; requestId: string; deps: string[]; pid?: string; wt?: { from: string; take?: string }; feedback?: { id: number; entry: Record<string, unknown> } };
// (Stage 6.1o, D343) A node task made from 6.1o on starts at "send": its brief goes out with a notify keyed by its request
// id and the task sleeps on it (src/durable-wait.ts sleepFor; no invocation while the node works). "settle" reads what
// woke it; a person's Stop held the brief: the node is held and the task sleeps on the held brief's request id in "held",
// where the person's Send (HeldSent) makes the node run again; an Interrupt moved it: "moved" once the interrupt task
// ended. "deliver" and "follow" stay for a task made before (same name, version, phases); (Stage 10.4f, D494) they read
// the brief once instead of waiting (src/durable-wait.ts settledOnce).
type NodeCheckpoint = { phase: "deliver" } | { phase: "follow"; key: string; request: string } | { phase: "send" } | { phase: "settle"; key: string } | { phase: "moved"; key: string } | { phase: "held"; key: string };

export function createWorkflows(deps: WorkflowDeps) {
  const changed = (id: unknown) => { try { deps.onChange(String(id)); } catch {} };

  // ---- the handoff files (through the project's backend: a local project's runner, an SSH host alike) ----
  type Place = { b: ProjectBackend; folder: string | undefined };
  /** Where the parent's files go: its project's backend and its folder (its conversation's cwd; else the root). */
  const placeOf = async (parentId: any, context: any): Promise<Place | undefined> => {
    const m: any = await deps.harness().snapshot(deps.meta, Number(parentId), context).catch(() => undefined);
    const b = deps.files?.(deps.projectOf(m));
    if (!b) return undefined;
    const c: any = await deps.harness().conversation(Number(parentId), context).catch(() => undefined);
    const cwd = c ? (await c.agent(context).catch(() => undefined))?.cwd : undefined;
    return { b, folder: typeof cwd === "string" ? cwd : undefined };
  };
  const okValue = (r: any) => (r && r.ok ? r.value : undefined);
  /**
   * (Stage 12.0g, brief-dagfix DF3 7) /.piayn/ in the project's .git/info/exclude the first time this server makes a
   * run's folder there (until then only a worktree's make wrote it: the results and scratch folders showed in git
   * status); once per project root, a failure logged only.
   */
  const excluded = new Set<string>();
  const excludeOnce = async (b: ProjectBackend) => {
    const key = `${b.envId}\u0000${b.root}`;
    if (excluded.has(key)) return;
    excluded.add(key);
    await excludePiaynData(b).catch((e: any) => { excluded.delete(key); deps.log(`workflows: /.piayn/ not put in ${maskAll(b.root)}'s .git/info/exclude: ${errLine(e)}`); });
  };
  /** A run's folder of handoff files (made when `create`), confined to the project by real path. */
  const runDir = async (p: Place, rid: string, create: boolean) => {
    const P = p.b.path ?? pathsOf("posix");
    const loc = await p.b.locate(p.folder ? { cwd: p.folder } : {});
    const dir = P.join(loc.cwdReal, ...WORKFLOWS_DIR.split("/"), rid);
    if (create) {
      const r: any = await p.b.fs.call("createDir", [dir, { recursive: true }]);
      if (!r?.ok) throw new Error(`cannot make ${WORKFLOWS_DIR}/${rid}: ${maskClip(String(r?.error?.message ?? r?.error?.code ?? "failed"), 120, { exec: true })}`);
      await excludeOnce(p.b);
    }
    const real = await loc.safe(dir);
    return { P, dir: real, safe: loc.safe };
  };
  /** Whether node `node`'s file of run `rid` is there (a plain file inside the project). */
  const handoffThere = async (p: Place, rid: string, node: string): Promise<boolean> => {
    try {
      const { P, dir, safe } = await runDir(p, rid, false);
      const target = P.join(dir, `${node}.md`);
      return (await safe(target)) === target && (await p.b.pathKind(target)) === "file";
    } catch { return false; }
  };
  /** Writes node `node`'s file of run `rid` (overwritten; a link at its name is refused, not followed). */
  const writeHandoff = async (p: Place, rid: string, node: string, text: string): Promise<void> => {
    const { P, dir, safe } = await runDir(p, rid, true);
    const target = P.join(dir, `${node}.md`);
    const kind = await p.b.pathKind(target);
    if (kind !== "missing" && kind !== "file") throw new Error(`${node}.md is not a plain file`);
    if (kind === "file" && (await safe(target)) !== target) throw new Error(`${node}.md is not a plain file`);
    let body = text;
    if (Buffer.byteLength(body) > MAX_HANDOFF) body = `${Buffer.from(body).subarray(0, MAX_HANDOFF).toString("utf8").replace(/\uFFFD$/, "")}\n… (cut: the rest is in the node's session)`;
    const r: any = await p.b.fs.call("writeFile", [target, body]);
    if (!r?.ok) throw new Error(`cannot write ${node}.md: ${maskClip(String(r?.error?.message ?? r?.error?.code ?? "failed"), 120, { exec: true })}`);
  };

  // ---- (Stage 12.0g, D615) a worktree node's worktree, before its brief goes ----
  /**
   * Node `input`'s worktree: the one its session has (a revive, a restart's rerun), the earlier attempt's (a retry:
   * moved to it, when its folder is there), or a new one from the session folder's HEAD. Its meta's workflow root
   * becomes the worktree (its writes), home the session folder (its scratch); the run's node gets its branch. The line
   * its brief ends with, or why there is none (the node fails).
   */
  const nodeWorktree = async (runtime: any, context: any, input: NodeInput): Promise<{ line: string } | { why: string }> => {
    const W = deps.worktree, pid = input.pid ?? "";
    if (!W || !input.wt || !pid) return { why: "worktrees are not available here" };
    const m: any = await runtime.snapshot(deps.meta, Number(input.sessionId), context).catch(() => undefined);
    let got: { path: string; branch: string; from?: { branch?: string; head: string; changes: number } } | undefined;
    if (m?.worktree && !m.worktree.shared && typeof m.worktree.path === "string") got = { path: m.worktree.path, branch: String(m.worktree.branch) };
    if (!got && !input.wt.from) return { why: "the session has no folder" };
    if (!got && input.wt.take) got = await W.take({ projectId: pid, from: input.wt.take, to: input.sessionId }).catch(() => undefined);
    if (!got) {
      const r = await W.make({ projectId: pid, sessionId: input.sessionId, from: input.wt.from }).catch((e: any) => ({ refuse: maskAll(String(e?.message ?? e)) }));
      if ("refuse" in r) return { why: r.refuse };
      got = r;
    }
    const at = got;
    const conv: any = await deps.harness().conversation(Number(input.sessionId), context);
    await conv.commit(async (tx: any) => {
      const mm = await tx.doc(deps.meta, conv.id);
      if (mm.workflow && mm.workflow.root !== at.path) mm.workflow = { ...mm.workflow, home: mm.workflow.home ?? mm.workflow.root ?? input.wt!.from, root: at.path };
    }, context);
    await runtime.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, runtime.conversationId);
      const n = own(own(doc.runs, input.run)?.nodes, input.node);
      if (n && n.attempt === input.attempt && n.sessionId === input.sessionId && n.branch !== at.branch) n.branch = maskClip(at.branch, 200);
      return undefined;
    }, context);
    changed(runtime.conversationId);
    return { line: worktreeLine({ path: maskExec(at.path), branch: maskExec(at.branch), ...(at.from ? { from: { ...at.from, ...(at.from.branch ? { branch: maskExec(at.from.branch) } : {}) } } : {}) }) };
  };
  /** (Stage 12.0g) The branches of the nodes `input` depends on that worked in worktrees of their own: a line, or "". */
  const dependsBranches = async (runtime: any, context: any, input: NodeInput): Promise<string> => {
    if (!input.deps.length) return "";
    const doc: WorkflowsState | undefined = await runtime.snapshot(WorkflowDoc, runtime.conversationId, context).catch(() => undefined);
    const run = own(doc?.runs, input.run);
    const list: { node: string; branch: string; tip?: string }[] = [];
    for (const d of input.deps) {
      const b = own(run?.nodes, d)?.branch;
      if (!b) continue;
      const tip = input.pid && deps.worktree ? await deps.worktree.tip({ projectId: input.pid, branch: b }).catch(() => undefined) : undefined;
      list.push({ node: d, branch: maskExec(b), ...(tip ? { tip } : {}) });
    }
    return list.length ? dependsBranchesLine(list) : "";
  };

  /** (Stage 12.0e, D613) Makes node `node`'s scratch folder of run `rid` (there already: nothing; a failure logged only). */
  const makeScratch = async (p: Place, parentId: unknown, rid: string, node: string): Promise<void> => {
    try {
      const { P, dir } = await runDir(p, rid, true);
      const r: any = await p.b.fs.call("createDir", [P.join(dir, `${node}.scratch`), { recursive: true }]);
      if (!r?.ok) throw new Error(String(r?.error?.message ?? r?.error?.code ?? "failed"));
    } catch (e: any) { deps.log(`session ${parentId}: workflow ${rid} node ${node}: no scratch folder: ${maskClip(String(e?.message ?? e), 160, { exec: true })}`); }
  };

  // ---- the node task: one attempt of one node ----
  /** Whether node `n` is still at work on the attempt `input` (not cancelled, retried or gone). */
  const atWork = (n: WorkflowNode | undefined, input: NodeInput): n is WorkflowNode => !!n && n.attempt === input.attempt && n.sessionId === input.sessionId && (n.state === "running" || n.state === "held");
  /** Records an attempt's outcome and ends the task (nothing recorded when the attempt was replaced, the node is no longer
   * at work, or the parent is gone). */
  const record = async (runtime: any, context: any, input: NodeInput, o: NodeOutcome & { why?: string }) => {
    const parentId = runtime.conversationId;
    const now = Date.now();
    let wrote = false, fed = false;
    await runtime.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, parentId);
      const sa: SubagentsState = await tx.doc(deps.subagentsDoc, parentId);
      const meta = await tx.doc(deps.meta, parentId);
      if (!meta.createdAt || meta.deletedAt) return terminal;
      const run = own(doc.runs, input.run);
      const n = run ? own(run.nodes, input.node) : undefined;
      if (!run || !atWork(n, input)) return terminal;
      n.state = o.status === "answered" ? "completed" : o.status === "stopped" ? "stopped" : "failed";
      n.endedAt = now;
      if (o.answer !== undefined || o.status === "answered") n.output = maskClip(o.answer ?? "", MAX_OUTPUT, { ...ONE_LINE, exec: true });
      if (o.status === "answered") delete n.error;
      else if (o.status === "failed") n.error = maskClip(o.why ?? "it failed", MAX_ERROR, { ...ONE_LINE, exec: true });
      else n.error = oneLine(o.why ?? "it was stopped", MAX_ERROR);
      if (o.modelFailed) { n.modelFailed = true; run.pauseWhy = "model"; }
      const rec = own(sa.agents, input.name);
      if (rec && rec.sessionId === input.sessionId) {
        rec.answeredAt = now;
        rec.status = o.status;
        if (o.answerId !== undefined && !rec.reported.includes(o.answerId)) rec.reported = [...rec.reported, o.answerId].slice(-50);
        if (o.status === "failed") rec.error = n.error; else delete rec.error;
      }
      // (Stage 12.2e, D623) the person's feedback this attempt answered (its table read before wakeDoc's)
      if (input.feedback && n.feedback?.id === input.feedback.id) {
        await endFeedback(tx, parentId, input.feedback.id, input.sessionId, o.status === "answered" ? { state: "answered", answer: o.answer ?? "", ...(o.answerId !== undefined ? { entryId: o.answerId } : {}) } : o.status === "stopped" ? { state: "stopped" } : { state: "failed", why: oneLine(o.why ?? "it failed", MAX_ERROR) });
        delete n.feedback;
        fed = true;
      }
      await wakeDoc(tx, parentId, doc);
      wrote = true;
      return terminal;
    }, context);
    if (wrote) changed(parentId);
    if (fed) noteFeedbackChanged(parentId);
    if (o.status === "failed") deps.log(`session ${parentId}: workflow ${input.run} node ${input.node} (session ${input.sessionId}) failed: ${maskClip(o.why ?? "", 200)}`);
  };
  /** The node at work again (a held brief the person sent): running, the run follows. */
  const resumed = (runtime: any, context: any, input: NodeInput) => runtime.commit(async (tx: any) => {
    const doc: WorkflowsState = await tx.doc(WorkflowDoc, runtime.conversationId);
    const n = own(own(doc.runs, input.run)?.nodes, input.node);
    if (!n || n.attempt !== input.attempt || n.sessionId !== input.sessionId || n.state !== "held") return undefined;
    n.state = "running";
    await wakeDoc(tx, runtime.conversationId, doc);
    return undefined;
  }, context);
  /** An outcome recorded (a terminal end of the task). */
  const settle = async (runtime: any, context: any, input: NodeInput, o: NodeOutcome, place: Place | undefined) => {
    let out: NodeOutcome = o;
    // (Stage 5.2i) a node whose session was deleted failed (its work is gone with it)
    const m: any = await runtime.snapshot(deps.meta, Number(input.sessionId), context).catch(() => undefined);
    if (!m?.createdAt || m.deletedAt) out = { status: "failed", why: "its session was deleted" };
    else if (o.status === "answered" && place) {
      try { await writeHandoff(place, input.run, input.node, maskExec(o.answer ?? "")); }
      // (Stage 13.3c) its answer stays with it: a feedback that joined it is told by the run's report alone (briefAnswered)
      catch (e: any) { out = { ...o, status: "failed", why: `handoff_write_failed: ${String(e?.message ?? e)}` }; }
    }
    await record(runtime, context, input, out);
  };
  /** What it depends on must be there (a person or an agent may have removed a file): recorded failed when not. */
  const depsThere = async (runtime: any, context: any, input: NodeInput, place: Place | undefined): Promise<boolean> => {
    if (!place) return true;
    for (const d of input.deps) {
      if (!(await handoffThere(place, input.run, d))) {
        await record(runtime, context, input, { status: "failed", why: `handoff_missing: ${handoffPath(input.run, d)} is not there` });
        return false;
      }
    }
    return true;
  };
  // ---- (Stage 6.1o, D343) the brief followed by notify ----
  const settleOn = (key: string) => sleepFor<NodeCheckpoint>({ phase: "settle", key }, key);
  /** Held by a person's Stop: also woken by its Send, which makes the node run again. */
  const heldOn = (key: string) => ({ status: "sleeping" as const, checkpoint: { phase: "held" as const, key }, signals: [SubmissionSettled.key(key), MessageGone.key(key), HeldSent.key(key)] });
  /** What woke a sleep on `key`, to its end: an outcome recorded, or the next sleep or wait. */
  const woke = async (runtime: any, context: any, input: NodeInput, key: string, again: (key: string) => any) => {
    const signal = signalOf(runtime, context);
    let o: NodeOutcome;
    try {
      const w = await wokeFor(runtime, key, context);
      if (!w) { await runtime.commit(() => again(key), context); return; } // (nothing came for it yet)
      if (w.kind === "moved") {
        if (await parkUntilEnded<NodeCheckpoint>(runtime, deps.harness(), { phase: "moved", key: w.requestId }, w.by, context)) return;
        return await afterMove(runtime, context, input, w.requestId); // (Stage 11.4y, D577: what it throws, caught below)
      }
      if (w.kind === "held") {
        // the node held, as the old follow did, in the commit that puts the task to sleep on the held brief
        await runtime.commit(async (tx: any) => {
          const doc: WorkflowsState = await tx.doc(WorkflowDoc, runtime.conversationId);
          const n = own(own(doc.runs, input.run)?.nodes, input.node);
          if (n && n.attempt === input.attempt && n.sessionId === input.sessionId && n.state === "running") { n.state = "held"; await wakeDoc(tx, runtime.conversationId, doc); }
          return heldOn(w.requestId);
        }, context);
        changed(runtime.conversationId);
        return;
      }
      o = w.kind === "gone" ? { status: "stopped", why: w.why === "gone" ? "its session was deleted" : "the user withdrew its brief" } : await deps.reportOf(context, input.sessionId, w.s);
    } catch (e: any) { o = deps.errorOutcome(e, signal); }
    await settle(runtime, context, input, o, await placeOf(runtime.conversationId, context));
  };
  /** The submission a moved brief went out as: slept on; none (its task never sent it): stopped, as 6.1k. */
  const afterMove = async (runtime: any, context: any, input: NodeInput, key: string) => {
    let sub: number | undefined;
    try { sub = await submissionOf(deps.harness(), input.sessionId, key, context); }
    catch (e: any) { return settle(runtime, context, input, deps.errorOutcome(e, signalOf(runtime, context)), await placeOf(runtime.conversationId, context)); }
    if (sub === undefined) return settle(runtime, context, input, { status: "stopped" }, await placeOf(runtime.conversationId, context));
    await woke(runtime, context, input, key, settleOn); // (settled already: recorded now, without a sleep)
  };
  /** (Stage 10.4f, D494) An old phase's end: the message under `requestId`, read once (not settled: UPDATED). */
  const settleOnce = async (runtime: any, context: any, input: NodeInput, requestId: string) => {
    let o: NodeOutcome;
    try {
      const s = await settledOnce(deps.harness(), runtime, input.sessionId, { requestId }, context);
      o = s ? await deps.reportOf(context, input.sessionId, s) : { status: "failed", why: UPDATED };
    } catch (e: any) { o = deps.errorOutcome(e, signalOf(runtime, context)); }
    await settle(runtime, context, input, o, await placeOf(runtime.conversationId, context));
  };
  const NodeTask = defineTask<NodeInput, NodeCheckpoint, null>({
    name: "piayn.workflow-node",
    version: 1,
    initial: () => ({ phase: "send" }),
    phases: {
      // (Stage 6.1o) the brief with this task's notify; then a sleep until it settles
      send: async (task, runtime, context) => {
        const input = task.input;
        const signal = signalOf(runtime, context);
        const place = await placeOf(runtime.conversationId, context);
        if (!(await depsThere(runtime, context, input, place))) return;
        // (Stage 12.0g, D615) a worktree node's worktree first (its brief says where), the branches of those it depends on
        let text = input.text;
        if (input.wt) {
          const w = await nodeWorktree(runtime, context, input).catch((e: any) => ({ why: maskAll(String(e?.message ?? e)) }));
          if ("why" in w) return record(runtime, context, input, { status: "failed", why: `worktree_failed: ${w.why}` }); // (a failed make deleted the session)
          text += `\n\n${w.line}`;
        }
        const branches = await dependsBranches(runtime, context, input).catch(() => "");
        if (branches) text += `\n\n${branches}`;
        // (beside the send, not before it: the brief goes out as soon as it did; a failure is logged only)
        const made = place ? makeScratch(place, runtime.conversationId, input.run, input.node) : undefined;
        let subId: string | undefined;
        // (Stage 12.2e) run again on a person's feedback: its message is the feedback's card in the node's session
        const entry = input.feedback ? { kind: FEEDBACK_ENTRY_KIND, data: input.feedback.entry } : { kind: deps.messageKind, data: { fromId: String(runtime.conversationId) } };
        // (Stage 13.1j) cancelled while its worktree was made or a send gate held the brief: it does not go (SendStale; the
        // outcome is not recorded, atWork)
        const still = async (tx: any) => atWork(own(own((await tx.doc(WorkflowDoc, runtime.conversationId) as WorkflowsState).runs, input.run)?.nodes, input.node), input);
        try { subId = await deps.send(input.sessionId, text, input.requestId, signal, entry, { notify: notifyFor(runtime, input.requestId), still }); }
        catch (e: any) { await made; return settle(runtime, context, input, deps.errorOutcome(e, signal), place); }
        await made;
        if (subId === undefined) return settle(runtime, context, input, { status: "stopped", why: "its session was deleted" }, place);
        // (queued behind what a failed run left in an idle session: taken back now)
        await withdrawStranded(deps.harness(), Number(input.sessionId), context, Number(subId)).catch((e) => { if (signal?.aborted) throw e; });
        await woke(runtime, context, input, input.requestId, settleOn); // (settled already: recorded now, without a sleep)
      },
      settle: async (task, runtime, context) => woke(runtime, context, task.input, (task.state.checkpoint as { key: string }).key, settleOn),
      // (held by a person's Stop) sent: the node runs again and the task sleeps on the brief's settle; else as settle
      held: async (task, runtime, context) => {
        const input = task.input;
        const { key } = task.state.checkpoint as { key: string };
        const sent = await runtime.readSignal(HeldSent, key, context);
        if (sent?.kind === "value" && !(await runtime.readSignal(SubmissionSettled, key, context))) {
          await resumed(runtime, context, input);
          changed(runtime.conversationId);
          await runtime.commit(() => sleepFor<NodeCheckpoint>({ phase: "settle", key }, key), context);
          return;
        }
        return woke(runtime, context, input, key, heldOn);
      },
      moved: async (task, runtime, context) => afterMove(runtime, context, task.input, (task.state.checkpoint as { key: string }).key),
      // (Stage 10.4f, D494) a node task made before 6.1o: its brief (sent by then), read once
      deliver: async (task, runtime, context) => settleOnce(runtime, context, task.input, task.input.requestId),
      // (Stage 10.4f, D494) a brief a person's Stop held, followed before 6.1o: the submission it went out as, read once
      follow: async (task, runtime, context) => settleOnce(runtime, context, task.input, String((task.state.checkpoint as { request: string }).request)),
    },
    abort: (_t, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
  });

  // ---- the scheduler: one per parent while a run is active ----
  // ("wait": a scheduler made before 10.4g, between two passes; its key is not read any more)
  type SchedulerCheckpoint = { phase: "admit" } | { phase: "wait"; key: string };
  const Scheduler = defineTask<null, SchedulerCheckpoint, null>({
    name: SCHEDULER_KIND,
    version: 1,
    initial: () => ({ phase: "admit" }),
    phases: {
      admit: async (_task, runtime, context) => {
        const parentId = runtime.conversationId;
        // outside the commit: the parent's folder, which its nodes' children work in
        const pconv: any = await deps.harness().conversation(Number(parentId), context).catch(() => undefined);
        const pagent: any = pconv ? await pconv.agent(context).catch(() => undefined) : undefined;
        const cwd = typeof pagent?.cwd === "string" ? pagent.cwd : undefined;
        let touched = false, fed = false;
        const started: string[] = [];
        await runtime.commit(async (tx: any) => {
          const doc: WorkflowsState = await tx.doc(WorkflowDoc, parentId);
          const defs: WorkflowDefs = await tx.doc(WorkflowDefsDoc, parentId);
          const sa: SubagentsState = await tx.doc(deps.subagentsDoc, parentId);
          const meta = await tx.doc(deps.meta, parentId);
          if (!meta.createdAt || meta.deletedAt) { delete doc.scheduler; return terminal; }
          const before = JSON.stringify(doc.runs);
          const admit = scheduleRuns(doc.runs, defs.runs, { planOn: meta.plan?.on === true, now: Date.now(), overlap: writesOverlap });
          if (await sweepFeedback(tx, parentId, doc)) fed = true;
          // the reports due (table reads: before any table write)
          const reports: PendingReport[] = [];
          for (const rid of runOrder(Object.keys(doc.runs))) {
            const run = doc.runs[rid]!;
            if (!reportDue(run)) continue;
            const order = own(defs.runs, rid)?.def.nodes.map((n) => n.id) ?? Object.keys(run.nodes);
            reports.push({ name: rid, sessionId: String(parentId), status: run.status === "completed" ? "answered" : run.status === "failed" ? "failed" : "stopped", text: workflowReportText(rid, run, order, deps.modelFailed), workflow: rid });
            run.told = reportKey(run);
            delete run.notes; delete run.notesCut;
          }
          if (reports.length) await deps.putReports(tx, parentId, reports);
          // the started nodes' children: as a spawn's (src/subagents.ts spawnChild), in this one commit
          const pid = deps.projectOf(meta);
          for (const { run: rid, node: id } of admit) {
            const run = doc.runs[rid]!;
            const n = run.nodes[id]!;
            const d = own(defs.runs, rid)!;
            const nd = d.def.nodes.find((x) => x.id === id)!;
            const name = nodeChildName(rid, id);
            const now = Date.now();
            n.startedAt = now;
            delete n.endedAt; delete n.error; delete n.output; delete n.modelFailed; delete n.skippedFor;
            // (Stage 12.0g, D615) a worktree node works elsewhere: its paths from the session folder, which its worktree comes from
            const P = deps.files?.(pid)?.path ?? pathsOf("posix");
            const wt = nd.worktree ? { from: cwd ?? "", ...(n.wtFrom ? { take: n.wtFrom } : {}) } : undefined;
            delete n.wtFrom;
            const footer = nodeFooter(rid, id, nd.dependsOn ?? [], wt && cwd ? (rel) => P.join(cwd, ...rel.split("/")) : undefined);
            const more = { pid, ...(wt ? { wt } : {}) };
            if (n.sessionId && n.revive !== undefined) {
              // a revived node (send to a finished one, Stage 5.2h): the same child, the message as its work; (Stage
              // 12.2e, D623) a person's feedback: under its request id (a person's), its card, its item ended by record
              const text = n.revive;
              delete n.revive;
              const fb = n.feedback?.attempt === n.attempt ? n.feedback : undefined;
              const person = fb ? { requestId: fb.mark, feedback: { id: fb.id, entry: fb.entry ?? {} } } : { requestId: briefRequest(parentId, rid, id, n.attempt) };
              if (fb) delete fb.entry;
              await tx.createTask(NodeTask, { run: rid, node: id, attempt: n.attempt, sessionId: n.sessionId, name, text: `${text}\n\n${footer}`, deps: nd.dependsOn ?? [], ...person, ...more }, BACKGROUND(parentId));
              const rec = own(sa.agents, name);
              if (rec) { rec.asked = maskClip(text.trim(), 300, { exec: true }); rec.askedAt = now; }
              started.push(name);
              continue;
            }
            const model = own(d.models, id);
            const cid = await createLinkedSession(tx, {
              meta: deps.meta, parent: { sessionId: String(parentId), kind: "subagent", name }, projectId: pid, now,
              ...(model ? { model } : {}), cwd: cwd || undefined, instructions: deps.childInstructions(name), removeTools: deps.removeTools(),
              ...(nd.toolset === "read-only" ? { toolset: "read-only" as const } : {}),
              // (Stage 12.6e, D653) a read-only node's checks: the commands its read_only guard lets through
              extraMeta: { workflow: { run: rid, node: id, ...(nd.writes?.length ? { writes: [...nd.writes] } : {}), ...(cwd ? { root: cwd } : {}) }, ...(nd.toolset === "read-only" && nd.checks?.length ? { checks: [...nd.checks] } : {}) },
            });
            if (n.sessionId) {
              // (Stage 11.4y, D577) the earliest beyond the 5 kept named in defs.pruned, for the parent's delete
              const all = [...(n.attempts ?? []), n.sessionId];
              if (all.length > 5) defs.pruned = [...(defs.pruned ?? []), ...all.slice(0, -5)];
              n.attempts = all.slice(-5);
            }
            n.sessionId = cid;
            sa.agents[name] = {
              sessionId: cid, reported: [], spawnedAt: now, asked: maskClip(nd.brief.trim(), 300, { exec: true }), askedAt: now,
              ...(model?.other ? { model: keyOf(model) } : {}), ...(nd.toolset === "read-only" ? { toolset: "read-only" as const } : {}),
              workflow: { run: rid, node: id, attempt: n.attempt },
            };
            // (Stage 12.0e, D613) the definition's common text first, the brief, the server's line
            const common = d.def.common ? `${d.def.common}\n\n` : "";
            await tx.createTask(NodeTask, { run: rid, node: id, attempt: n.attempt, sessionId: cid, name, text: `${common}${nd.brief}\n\n${footer}`, requestId: briefRequest(parentId, rid, id, n.attempt), deps: nd.dependsOn ?? [], ...more }, BACKGROUND(parentId));
            started.push(name);
          }
          touched = started.length > 0 || reports.length > 0 || JSON.stringify(doc.runs) !== before;
          if (!Object.values(doc.runs).some(runActive)) { delete doc.scheduler; return terminal; }
          // (Stage 10.4g, D495) asleep until a wake (wakeDoc reads this key from the state) or WAKE_POLL_MS: a key per
          // sleep (a key serves one wait, and one a sleep's deadline passed is closed), the tick and the time
          const now = runtime.now();
          return { status: "sleeping", checkpoint: { phase: "admit" }, signals: [WorkflowWake.key(`tick:${doc.tick}:${now}`)], until: now + WAKE_POLL_MS };
        }, context);
        if (started.length) deps.log(`session ${parentId}: workflow nodes started: ${started.join(", ")}`);
        if (touched) changed(parentId);
        if (fed) noteFeedbackChanged(parentId);
      },
      // (Stage 10.4g) a scheduler made before, waiting: it admits now
      wait: (_task, runtime, context) => runtime.commit(() => ({ status: "running", checkpoint: { phase: "admit" } }), context),
    },
    // stopped with its conversation (a background abort): the next start (or retry) makes another
    abort: (_t, runtime, context) => runtime.commit(async (tx: any) => {
      delete (await tx.doc(WorkflowDoc, runtime.conversationId)).scheduler;
      return { status: "terminal", outcome: { status: "aborted" } };
    }, context),
  });
  /**
   * A change of plan (a start, retry, cancel, send, amend; inside commit `tx`, before its first table write): the
   * parent's scheduler woken (wakeDoc), or made when it has none live.
   */
  const poke = async (tx: any, parentId: any, doc: WorkflowsState) => {
    if (!(await wakeDoc(tx, parentId, doc)).live) doc.scheduler = Number(await tx.createTask(Scheduler, null, BACKGROUND(parentId)));
  };

  // ---- the operations (the tool's, and a person's through the routes) ----
  /** What an operation reads and commits through: the tool's api, or the parent's conversation (a route). */
  type Io = { parentId: any; commit: <T>(fn: (tx: any) => Promise<T>) => Promise<T>; snapshot: (doc: any, id: any) => Promise<any> };
  const toolIo = (api: any, context: any): Io => ({ parentId: api.conversationId, commit: (fn) => api.commit(fn, context), snapshot: (doc, id) => api.snapshot(doc, id, context).catch(() => undefined) });
  const convIo = (conv: any, context: any): Io => ({ parentId: conv.id, commit: (fn) => conv.commit(fn, context), snapshot: (doc, id) => deps.harness().snapshot(doc, id, context).catch(() => undefined) });
  /** An operation's result: done (its text for the model), or refused with a code (the routes' status). */
  type OpResult = { ok: true; text: string } | { ok: false; refusal: Refusal };
  /** (Stage 12.2e) send's, a person's: the feedback it made (its id, how it goes; again: a retry of the same request). */
  type SendResult = OpResult & { made?: { id: number; delivery: "steer" | "followUp" | "rerun"; again?: true } };
  const done = (text: string): OpResult => ({ ok: true, text });
  const no = (refusal: Refusal): OpResult => ({ ok: false, refusal });
  const noRun = (rid: string) => no(refuse(Refusal, "no_such_workflow", `no_such_workflow: no workflow ${String(rid).slice(0, 40)} (op status lists them).`, { status: 404 }));
  const noNode = (rid: string, id: string) => no(refuse(Refusal, "no_such_node", `no_such_node: workflow ${rid} has no node ${String(id).slice(0, 40)}.`, { status: 404 }));
  const nodeList = (v: unknown): string[] | undefined | false => (v === undefined ? undefined : Array.isArray(v) && v.length <= 64 && v.every((x) => typeof x === "string") ? [...new Set(v as string[])] : false);
  /** A node ready to start again: a new attempt, pending (a retry's new session, or a revive's message in the same). */
  const restart = (n: WorkflowNode, now: number) => {
    n.attempt++;
    n.state = "pending";
    n.queuedAt = now;
    for (const k of ["error", "output", "modelFailed", "skippedFor", "endedAt", "startedAt", "revive", "waitsFor", "scopeWith", "wtFrom"] as const) delete n[k];
  };
  /** A run going again (its next end is reported). */
  const reopen = (run: WorkflowRun) => {
    run.round++;
    run.status = "running";
    delete run.cancelled; delete run.pauseWhy; delete run.endedAt;
  };
  const graphOf = (def: WorkflowDef) => {
    const dependents: Record<string, string[]> = {};
    for (const n of def.nodes) dependents[n.id] = [];
    for (const n of def.nodes) for (const d of n.dependsOn ?? []) (dependents[d] ??= []).push(n.id);
    return { nodes: def.nodes, dependents };
  };
  const chooseModels = async (parent: any, nodes: readonly WorkflowNodeInput[]) => {
    const models: Record<string, NodeModel> = {};
    const bad: string[] = [];
    for (const n of nodes) {
      const pick = await chooseLinkedModel(deps.models, { asked: n.model, askedThinking: n.thinking, parent: { provider: parent.model.provider, modelId: parent.model.modelId }, parentThinking: String(parent.thinkingLevel ?? "off") });
      if ("refuse" in pick) bad.push(`- bad_model: node ${n.id}: ${pick.refuse}`);
      else models[n.id] = { provider: pick.model.provider, modelId: pick.model.modelId, thinking: pick.thinking, ...(pick.other ? { other: true as const } : {}) };
    }
    return { models, bad };
  };
  const OPS_LINE = "Operations: send, retry, cancel, amend (op guide has their form).";
  const FIX = "Fix them all and send the whole definition again (op guide's Definition paragraph tells the form).";
  /** Plan mode (D182): a workflow explores only until the plan is approved (src/plan.ts; the scheduler holds writing nodes too). */
  // (Stage 12.6e, D653) a read-only node with checks runs commands: not in plan mode either
  const planBlocks = (meta: any, nodes: readonly WorkflowNodeInput[]) => meta?.plan?.on === true && nodes.some((n) => n.toolset !== "read-only" || n.checks?.length);
  const PLAN_MODE = "plan_mode: plan mode is on: every node must be toolset read-only, without checks, until the user approves the plan.";
  /** (Stage 12.0g, D615) Why the worktree nodes of `nodes` cannot have worktrees in the session's project (a line), or "". */
  const worktreesRefused = async (meta: any, nodes: readonly WorkflowNodeInput[]): Promise<string> => {
    const ids = nodes.filter((n) => n.worktree).map((n) => n.id);
    if (!ids.length) return "";
    const why = !deps.worktree ? "worktrees are not available here" : await deps.worktree.check(deps.projectOf(meta)).catch((e: any) => maskAll(String(e?.message ?? e)));
    return why ? `- bad_worktree: ${ids.join(", ")}: this project cannot have worktrees (${oneLine(why, 200)}); leave worktree out` : "";
  };

  // ---- (Stage 12.0e, D613) the definitions kept for a patch: one per conversation, in memory, DRAFT_MS or its next start ----
  const drafts = new Map<string, { def: DraftDef; at: number }>();
  const keep = (parentId: unknown, def: DraftDef) => {
    const now = Date.now();
    for (const [k, v] of drafts) if (now - v.at > DRAFT_MS) drafts.delete(k);
    drafts.delete(String(parentId));
    drafts.set(String(parentId), { def: structuredClone(def), at: now });
    while (drafts.size > MAX_DRAFTS) drafts.delete(drafts.keys().next().value!);
  };
  const kept = (parentId: unknown): DraftDef | undefined => {
    const d = drafts.get(String(parentId));
    if (d && Date.now() - d.at > DRAFT_MS) { drafts.delete(String(parentId)); return undefined; }
    return d?.def;
  };
  /** The definition a start or check sends: its nodes as given, or its patch over the kept one. */
  const definitionOf = (w: any, io: Io): { ok: true; def: DraftDef } | { ok: false; result: OpResult } => {
    if (w?.patch === undefined) return { ok: true, def: { ...(w?.name !== undefined ? { name: w.name } : {}), ...(w?.common !== undefined ? { common: w.common } : {}), nodes: w?.nodes } };
    const draft = kept(io.parentId);
    if (!draft && w?.nodes === undefined) return { ok: false, result: no(refuse(Refusal, "no_draft", "no_draft: no refused or checked definition is kept (one is kept 30 minutes, until a start): send the whole definition.", { status: 409 })) };
    const p = patchDefinition(draft ?? { nodes: [] }, w);
    return p.ok ? p : { ok: false, result: no(refuse(Refusal, "bad_workflow", p.message, { status: 400 })) };
  };

  /**
   * op start, and op check (Stage 12.0e, D613: the same checks, nothing started): checks the whole definition (its nodes,
   * or a patch over the kept one), chooses the nodes' models, and starts the run (one commit). A definition refused for
   * itself (its problems, plan mode, a model), or checked, is kept for a patch; a start drops it.
   */
  const start = async (w: any, io: Io, parent: any, meta: any, only?: "check"): Promise<OpResult & { run?: string }> => {
    const got = definitionOf(w, io);
    if (!got.ok) return got.result;
    const def = got.def;
    const notStarted = only ? "The workflow would not start" : "The workflow was not started";
    const refused = (r: OpResult) => { keep(io.parentId, def); return r; };
    const r = compileWorkflow(def, { levels: deps.levels });
    if (!r.ok) return refused(no(refuse(Refusal, "bad_workflow", `${notStarted}:\n${graphErrorsText(r.errors)}\n${FIX_PATCH}`, { status: 400 })));
    const g = r.graph;
    if (planBlocks(meta, g.nodes)) return refused(no(refuse(Refusal, "plan_mode", PLAN_MODE, { status: 409 })));
    if (!deps.projectOf(meta)) return no(refuse(Refusal, "bad_workflow", "This session belongs to no project: a workflow could not work.", { status: 400 }));
    const noWt = await worktreesRefused(meta, g.nodes);
    if (noWt) return refused(no(refuse(Refusal, "bad_workflow", `${notStarted}:\n${noWt}\n${FIX_PATCH}`, { status: 400 })));
    if (!parent?.model) return no(refuse(Refusal, "bad_workflow", "This session has no model yet: a workflow could not run.", { status: 400 }));
    const { models, bad } = await chooseModels(parent, g.nodes);
    if (bad.length) return refused(no(refuse(Refusal, "bad_model", `${notStarted}:\n${bad.join("\n")}\n${FIX_PATCH}`, { status: 400 })));
    const first = g.nodes.filter((n) => g.waves[n.id] === 1).map((n) => n.id);
    const shape = `${g.nodes.length} nodes in ${g.depth} wave${g.depth === 1 ? "" : "s"} (${first.join(", ")} first)`;
    if (only) {
      keep(io.parentId, def);
      return done(`ok: workflow${g.name ? ` "${g.name}"` : ""} would start: ${shape}. Nothing started: {op: "start", patch: []} starts it as checked (kept 30 minutes).`);
    }
    const now = Date.now();
    const rid: string = await io.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId);
      const defs: WorkflowDefs = await tx.doc(WorkflowDefsDoc, io.parentId);
      const sa: SubagentsState = await tx.doc(deps.subagentsDoc, io.parentId);
      if (Object.values(doc.runs).filter(runActive).length >= MAX_ACTIVE_WORKFLOWS) return "";
      await poke(tx, io.parentId, doc);
      const k = (doc.next ?? 0) + 1;
      doc.next = k;
      const id = `wf${k}`;
      defs.runs[id] = { gen: 1, def: { ...(g.name ? { name: g.name } : {}), ...(g.common ? { common: g.common } : {}), nodes: g.nodes }, fp: g.fp, models };
      const nodes: Record<string, WorkflowNode> = {};
      for (const n of g.nodes) nodes[n.id] = { state: "pending", wave: g.waves[n.id]!, attempt: 1, queuedAt: now };
      doc.runs[id] = { ...(g.name ? { name: g.name } : {}), gen: 1, round: 1, status: "running", createdAt: now, waves: g.depth, nodes };
      // (Stage 5.2k) its card: the browser fills it from the state's workflows
      await tx.appendEntry(io.parentId, { kind: WORKFLOW_ENTRY_KIND, data: { run: id, ...(g.name ? { name: maskExec(g.name) } : {}), nodes: g.nodes.length, at: now } });
      // the oldest ended runs beyond the kept ones go (their files stay), and their nodes' records (D575: their sessions
      // stay, each attempt's named in defs.pruned for the parent's delete)
      const ended = runOrder(Object.keys(doc.runs)).filter((x) => !runActive(doc.runs[x]!));
      for (const x of ended.slice(0, Math.max(0, ended.length - MAX_ENDED_WORKFLOWS))) {
        for (const [nid, n] of Object.entries(doc.runs[x]!.nodes)) {
          defs.pruned = [...(defs.pruned ?? []), ...(n.attempts ?? []), ...(n.sessionId ? [n.sessionId] : [])];
          delete sa.agents[nodeChildName(x, nid)];
        }
        delete doc.runs[x]; delete defs.runs[x];
      }
      return id;
    });
    if (rid) drafts.delete(String(io.parentId)); else keep(io.parentId, def);
    if (!rid) return no(refuse(Refusal, "too_many_workflows", `too_many_workflows: ${MAX_ACTIVE_WORKFLOWS} workflows of yours are not over yet, the most at once: wait for one, or cancel one.`, { status: 409 }));
    changed(io.parentId);
    deps.log(`session ${io.parentId}: workflow ${rid} started (${g.nodes.length} nodes, ${g.depth} waves)`);
    return { ...done(`Started workflow ${rid}${g.name ? ` "${g.name}"` : ""}: ${shape}. Each node's answer is saved as ${WORKFLOWS_DIR}/${rid}/<node>.md. One report comes back by itself when it ends or stops: carry on, or finish your reply; do not poll (op status shows where it is).`), run: rid };
  };

  /** op status: one run's nodes, or every run's head line. */
  const status = async (w: any, io: Io): Promise<OpResult> => {
    const doc: WorkflowsState | undefined = await io.snapshot(WorkflowDoc, io.parentId);
    const defs: WorkflowDefs | undefined = await io.snapshot(WorkflowDefsDoc, io.parentId);
    const runs = doc?.runs ?? {};
    const want = typeof w?.run === "string" ? w.run.trim() : "";
    if (!want) {
      const ids = runOrder(Object.keys(runs));
      return done(ids.length ? [...ids.map((id) => runHead(id, runs[id]!)), OPS_LINE].join("\n") : "No workflows.");
    }
    const run = own(runs, want);
    if (!run) return noRun(want);
    const order = own(defs?.runs, want)?.def.nodes ?? [];
    const now = Date.now();
    const lines = order.map((nd) => (run.nodes[nd.id] ? nodeLine(nd.id, run.nodes[nd.id]!, nd, want, now) : ""));
    return done([runHead(want, run), ...lines.filter(Boolean), ...(runActive(run) ? [OPS_LINE] : ["Operations: retry, send, amend (op guide has their form)."])].join("\n"));
  };

  /**
   * retry (Stage 5.2h): failed, stopped, cancelled or skipped nodes (none named: every failed, stopped and cancelled
   * one) start again as new attempts, each in a new session (the earlier ones kept, at most 5); the nodes skipped
   * behind them come back. An ended run goes again.
   */
  const retry = async (io: Io, rid: string, nodes: unknown, by?: "user"): Promise<OpResult> => {
    const list = nodeList(nodes);
    if (list === false) return no(refuse(Refusal, "bad_workflow", "nodes is a list of node ids.", { status: 400 }));
    let out: OpResult = noRun(rid);
    await io.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId);
      const defs: WorkflowDefs = await tx.doc(WorkflowDefsDoc, io.parentId);
      const run = own(doc.runs, rid), d = own(defs.runs, rid);
      if (!run || !d) return;
      const pick = list ?? Object.entries(run.nodes).filter(([, n]) => n.state === "failed" || n.state === "stopped" || n.state === "cancelled").map(([id]) => id);
      if (!pick.length) { out = no(refuse(Refusal, "node_not_retryable", `node_not_retryable: no node of ${rid} failed, stopped or was cancelled.`, { status: 409 })); return; }
      for (const id of pick) {
        const n = own(run.nodes, id);
        if (!n) { out = noNode(rid, id); return; }
        if (!["failed", "stopped", "cancelled", "skipped"].includes(n.state)) { out = no(refuse(Refusal, "node_not_retryable", `node_not_retryable: node ${id} is ${n.state}; only failed, stopped, cancelled or skipped nodes are retried${n.state === "completed" ? " (send it more work, or amend it)" : ""}.`, { status: 409 })); return; }
      }
      await poke(tx, io.parentId, doc);
      const now = Date.now();
      for (const id of pick) {
        // (Stage 12.0g, D615) a worktree node's new session takes over the earlier one's worktree (what it left stays)
        const n = run.nodes[id]!, prev = n.sessionId;
        restart(n, now);
        if (prev && d.def.nodes.find((x) => x.id === id)?.worktree) n.wtFrom = prev;
      }
      for (const id of downstream(graphOf(d.def), pick)) if (!pick.includes(id) && run.nodes[id]?.state === "skipped") restart(run.nodes[id]!, now);
      reopen(run);
      if (by) note(run, `retried by the user: ${pick.join(", ")}`);
      out = done(`Retrying ${pick.join(", ")} of ${rid}${by ? "" : ": each in a new session"}. The report comes by itself when the run ends or stops; do not poll.`);
    });
    if (out.ok) { changed(io.parentId); deps.log(`session ${io.parentId}: workflow ${rid} retry${by ? " by the user" : ""}`); }
    return out;
  };

  /**
   * cancel (Stage 5.2h): the named nodes (none: the whole run) that have not ended are cancelled; those at work are
   * stopped (Stage 10.9g: their background tasks first, nothing told, as a subagent stop does, D540). The run's report
   * says so once it is over.
   */
  const cancel = async (io: Io, rid: string, nodes: unknown, by?: "user"): Promise<OpResult> => {
    const list = nodeList(nodes);
    if (list === false) return no(refuse(Refusal, "bad_workflow", "nodes is a list of node ids.", { status: 400 }));
    let out: OpResult = noRun(rid);
    const stop: string[] = [];
    await io.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId);
      const run = own(doc.runs, rid);
      if (!run) return;
      if (!runActive(run)) { out = no(refuse(Refusal, "workflow_ended", `workflow_ended: ${rid} is over (${run.status}).`, { status: 409 })); return; }
      const ids = list ?? Object.keys(run.nodes);
      for (const id of ids) if (!own(run.nodes, id)) { out = noNode(rid, id); return; }
      await poke(tx, io.parentId, doc);
      const now = Date.now();
      const hit: string[] = [];
      for (const id of ids) {
        const n = run.nodes[id]!;
        if (nodeEnded(n.state)) continue;
        if ((n.state === "running" || n.state === "held") && n.sessionId) stop.push(n.sessionId);
        n.state = "cancelled";
        n.endedAt = now;
        for (const k of ["waitsFor", "scopeWith", "revive"] as const) delete n[k];
        hit.push(id);
      }
      if (!list) run.cancelled = true;
      if (by) note(run, `cancelled by the user: ${list ? hit.join(", ") || "nothing left to cancel" : "the whole workflow"}`);
      out = done(list ? `Cancelled ${hit.join(", ") || "nothing (those nodes had ended)"} of ${rid}. The nodes after them will be skipped; the report comes by itself.` : `Cancelled workflow ${rid}${stop.length ? `; ${stop.length} node${stop.length === 1 ? "" : "s"} at work stopped` : ""}. Finished nodes keep their results; the report comes by itself.`);
    });
    for (const sid of stop) {
      const jobs = (await deps.stopBackground?.(sid).catch(() => undefined))?.stopped ?? 0;
      if (jobs) deps.log(`workflow ${rid}: session ${sid}: ${jobs} background task(s) stopped with the cancel`);
      await deps.stop(sid).catch((e: any) => deps.log(`workflow ${rid}: session ${sid} not stopped: ${errLine(e)}`));
    }
    if (out.ok) { changed(io.parentId); deps.log(`session ${io.parentId}: workflow ${rid} cancel${list ? ` (${list.join(", ")})` : ""}${by ? " by the user" : ""}`); }
    return out;
  };

  /** Whether a node after `id` started (its result is in use: a revive or retry would leave them on the old one). */
  const usedAfter = (run: WorkflowRun, def: WorkflowDef, id: string) => downstream(graphOf(def), [id]).some((x) => x !== id && !["pending", "queued", "skipped", "cancelled"].includes(run.nodes[x]?.state as string));
  /**
   * send (Stage 5.2h): more for a node. At work: steered in at its next pause. Ended (completed, failed, stopped):
   * revived in its own session with the message as its work, unless a node after it already started
   * (node_has_dependents: amend it instead). A node that just finished is waited for a moment, then revived.
   */
  const send = async (io: Io, rid: string, id: unknown, message: unknown, steerId: string, context: any, person?: PersonSend): Promise<SendResult> => {
    if (typeof id !== "string" || !id) return no(refuse(Refusal, "bad_workflow", "send needs node and message.", { status: 400 }));
    if (typeof message !== "string" || !message.trim()) return no(refuse(Refusal, "bad_workflow", "send needs a message.", { status: 400 }));
    if (message.length > 100_000) return no(refuse(Refusal, "bad_workflow", "The message is longer than 100000 characters; send less.", { status: 400 }));
    // (Stage 12.2e, D623) a person's refusals have codes of their own (the page says each; the alternative: this session's agent)
    const at409 = (params?: Record<string, string>) => ({ status: 409, ...(person && params ? { params } : {}) });
    for (let look = 0; look < 2; look++) {
      const doc: WorkflowsState | undefined = await io.snapshot(WorkflowDoc, io.parentId);
      const run = own(doc?.runs, rid);
      if (!run) return noRun(rid);
      const n = own(run.nodes, id);
      if (!n) return noNode(rid, id);
      if (n.state === "running" && n.sessionId) {
        const live: any = await io.snapshot(LiveDoc, Number(n.sessionId));
        if (live?.run !== undefined) {
          if (person) {
            // a person's: its follower sends it (a steer, or after the current work), notes it for the run's report once it went,
            // and follows the answer (src/feedback.ts)
            const r = await person.steer({ ...person.ask, target: { workflow: rid, node: id, sessionId: n.sessionId }, reopened: false });
            if (!r.ok) return r;
            return { ...done(`Sent to node ${id} of ${rid}: it takes it ${person.ask.when === "after" ? "after its current work" : "at its next pause"}.`), made: { id: r.item.id, delivery: person.ask.when === "after" ? "followUp" : "steer", ...(r.again ? { again: true as const } : {}) } };
          }
          let left: string | undefined; // (Stage 13.1o)
          const at = { run: rid, node: id, sessionId: n.sessionId };
          try {
            await deps.send(n.sessionId, message, steerId, undefined, { kind: deps.messageKind, data: { fromId: String(io.parentId) } }, { still: async (tx) => !(left = await nodeLeft(tx, io.parentId, at)) });
          } catch (e: any) {
            if (e instanceof SendStale) return no(refuse(Refusal, "node_not_retryable", `The message to node ${id} did not go: ${left}.`, { status: 409 }));
            // a refusal as the tool's text, as a team send's (src/teams.ts deliver)
            const code = typeof e?.code === "string" ? e.code : "";
            if (code === "queue_full") return no(refuse(Refusal, "queue_full", `Node ${id}'s queue of messages is full; wait for it, then send again.`, { status: 409 }));
            if (code === "shell_running") return no(refuse(Refusal, "shell_running", `A command runs in node ${id}'s session; send again once it is done.`, { status: 409 }));
            deps.log(`session ${io.parentId}: workflow ${rid} message to node ${id} not sent: ${errLine(e)}`);
            return no(refuse(Refusal, code || "send_failed", `The message to node ${id} could not be sent (${code || "error"}).`, { status: 409 }));
          }
          return done(`Sent to node ${id} of ${rid}: it takes it at its next pause. Its answer stays the node's; the run's report comes by itself.`);
        }
        // it just finished: its outcome is on its way
        for (const end = Date.now() + 3000; Date.now() < end;) {
          await new Promise((r) => setTimeout(r, 100));
          const again: WorkflowsState | undefined = await io.snapshot(WorkflowDoc, io.parentId);
          if (own(own(again?.runs, rid)?.nodes, id)?.state !== "running") break;
        }
        continue;
      }
      if (n.state === "held") return no(refuse(Refusal, person ? "feedback_node_held" : "node_not_retryable", `The user stopped node ${id}: its brief waits in its session, held, until the user sends or withdraws it.`, at409()));
      if (n.state === "pending" || n.state === "queued") return no(refuse(Refusal, person ? "feedback_node_not_started" : "node_not_retryable", `Node ${id} has not started yet: amend its brief instead.`, at409()));
      if (n.state === "cancelled" || n.state === "skipped") return no(refuse(Refusal, person ? "feedback_node_cancelled" : "node_not_retryable", `Node ${id} was ${n.state}: retry it instead.`, at409({ state: n.state })));
      // (a person's: run again in its own session only — an opinion alone would start a run the workflow does not follow)
      if (person && !person.redo) return no(refuse(Refusal, "feedback_node_redo_only", `Node ${id} has ended: feedback on it runs it again.`, at409()));
      if (person && !n.sessionId) return no(refuse(Refusal, "feedback_node_cancelled", `Node ${id} has no session to run again in: retry it instead.`, at409({ state: n.state })));
      let out: SendResult = noRun(rid);
      let fed = false, made: SendResult["made"];
      await io.commit(async (tx: any) => {
        const doc2: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId);
        const defs: WorkflowDefs = await tx.doc(WorkflowDefsDoc, io.parentId);
        const r2 = own(doc2.runs, rid), d = own(defs.runs, rid), m = r2 ? own(r2.nodes, id) : undefined;
        if (!r2 || !d || !m) return;
        if (m.state !== n.state || m.attempt !== n.attempt) { out = no(refuse(Refusal, "node_not_retryable", `Node ${id} changed meanwhile (${m.state}): look at op status and send again.`, { status: 409 })); return; }
        if (usedAfter(r2, d.def, id)) { out = no(refuse(Refusal, "node_has_dependents", `node_has_dependents: nodes after ${id} already used its result. Amend the workflow instead (the changed node and those after it run again).`, { status: 409 })); return; }
        // (Stage 12.2e, D623) a person's: its item in the parent's FeedbackDoc first (a table read before poke's), its card after
        let card: { kind: string; data: JsonObject } | undefined, fb: WorkflowNode["feedback"], text = message;
        if (person) {
          const got = await addFeedback(tx, io.parentId, { ...person.ask, target: { workflow: rid, node: id, sessionId: m.sessionId! }, reopened: true }, undefined, true);
          if ("refuse" in got) { out = no(refuse(Refusal, "feedback_too_many", `${FEEDBACK_OPEN} feedbacks wait for their answers here: wait for them first`, { status: 409, params: { max: FEEDBACK_OPEN } })); return; }
          if (got.again) { out = { ...done(`Node ${id} of ${rid} runs again on that feedback already.`), made: { id: got.item.id, delivery: "rerun", again: true } }; return; }
          made = { id: got.item.id, delivery: "rerun" };
          if (m.feedback) await endFeedback(tx, io.parentId, m.feedback.id, m.sessionId ?? "", { state: "withdrawn" });
          card = got.card;
          text = got.send.modelText;
          fb = { id: got.item.id, attempt: m.attempt + 1, mark: person.ask.mark, entry: got.send.entry as JsonObject };
          fed = true;
        }
        await poke(tx, io.parentId, doc2);
        const now = Date.now();
        restart(m, now);
        m.revive = text;
        if (fb) { m.feedback = fb; if (person!.ask.tellParent) note(r2, `node ${id} ran again on the user's feedback`); }
        for (const x of downstream(graphOf(d.def), [id])) if (x !== id && r2.nodes[x]?.state === "skipped") restart(r2.nodes[x]!, now);
        reopen(r2);
        if (card) await tx.appendEntry(io.parentId, card);
        const said = `Node ${id} of ${rid} starts again in its session (${m.sessionId ? `session ${m.sessionId}` : "a new one"}) with your message as its work. The run's report comes by itself.`;
        out = { ...done(said), ...(made ? { made } : {}) };
      });
      if (out.ok) changed(io.parentId);
      if (fed) noteFeedbackChanged(io.parentId);
      return out;
    }
    return no(refuse(Refusal, "node_not_retryable", `Node ${id} is finishing: look at op status in a moment.`, { status: 409 }));
  };

  /**
   * amend (Stage 5.2h): a new definition for a run (all of it, checked as at a start). The nodes whose definition
   * changed, the new ones, and every node after them run again; the others keep their state and results; removed nodes
   * go. Refused (amend_running_node) while one of those is at work. An ended run goes again.
   */
  const amend = async (w: any, io: Io, parent: any, meta: any): Promise<OpResult> => {
    const rid = typeof w?.run === "string" ? w.run.trim() : "";
    const snapDoc: WorkflowsState | undefined = await io.snapshot(WorkflowDoc, io.parentId);
    const snapDefs: WorkflowDefs | undefined = await io.snapshot(WorkflowDefsDoc, io.parentId);
    const old = own(snapDefs?.runs, rid);
    if (!old || !own(snapDoc?.runs, rid)) return noRun(rid);
    // (Stage 12.0e) common as name: the run's own unless the amendment names it (null: none)
    const r = compileWorkflow({ name: w?.name ?? old.def.name, common: w?.common === undefined ? old.def.common : w.common, nodes: w?.nodes }, { levels: deps.levels });
    if (!r.ok) return no(refuse(Refusal, "bad_workflow", `The workflow was not amended:\n${graphErrorsText(r.errors)}\n${FIX}`, { status: 400 }));
    const g = r.graph;
    if (planBlocks(meta, g.nodes)) return no(refuse(Refusal, "plan_mode", PLAN_MODE, { status: 409 }));
    const noWt = await worktreesRefused(meta, g.nodes);
    if (noWt) return no(refuse(Refusal, "bad_workflow", `The workflow was not amended:\n${noWt}\n${FIX}`, { status: 400 }));
    const diff = diffFingerprints(old.fp, g.fp);
    const scope = downstream(g, [...diff.changed, ...diff.added]);
    if (!parent?.model) return no(refuse(Refusal, "bad_workflow", "This session has no model yet: a workflow could not run.", { status: 400 }));
    const fresh = await chooseModels(parent, g.nodes.filter((n) => scope.includes(n.id) || !own(old.models, n.id)));
    if (fresh.bad.length) return no(refuse(Refusal, "bad_model", `The workflow was not amended:\n${fresh.bad.join("\n")}\n${FIX}`, { status: 400 }));
    let out: OpResult = noRun(rid);
    await io.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId);
      const defs: WorkflowDefs = await tx.doc(WorkflowDefsDoc, io.parentId);
      const run = own(doc.runs, rid), d = own(defs.runs, rid);
      if (!run || !d) return;
      if (d.gen !== old.gen) { out = no(refuse(Refusal, "bad_workflow", `${rid} was amended meanwhile: look at op status and amend again.`, { status: 409 })); return; }
      const busy = [...scope, ...diff.removed].filter((id) => run.nodes[id]?.state === "running" || run.nodes[id]?.state === "held");
      if (busy.length) { out = no(refuse(Refusal, "amend_running_node", `amend_running_node: ${busy.join(", ")} ${busy.length === 1 ? "is" : "are"} at work and would change. Wait for ${busy.length === 1 ? "it" : "them"}, or cancel ${busy.length === 1 ? "it" : "them"} first.`, { status: 409 })); return; }
      await poke(tx, io.parentId, doc);
      const models: Record<string, NodeModel> = {};
      for (const n of g.nodes) models[n.id] = own(fresh.models, n.id) ?? own(d.models, n.id)!;
      defs.runs[rid] = { gen: d.gen + 1, def: { ...(g.name ? { name: g.name } : {}), ...(g.common ? { common: g.common } : {}), nodes: g.nodes }, fp: g.fp, models };
      for (const id of diff.removed) delete run.nodes[id];
      const now = Date.now();
      for (const n of g.nodes) {
        const cur = own(run.nodes, n.id);
        if (!cur) run.nodes[n.id] = { state: "pending", wave: g.waves[n.id]!, attempt: 1, queuedAt: now };
        else {
          if (scope.includes(n.id)) restart(cur, now);
          cur.wave = g.waves[n.id]!;
        }
      }
      run.waves = g.depth;
      run.gen++;
      if (g.name) run.name = g.name;
      reopen(run);
      const kept = g.nodes.length - scope.length;
      out = done(`Amended ${rid}: ${scope.length ? `${scope.join(", ")} run${scope.length === 1 ? "s" : ""} again` : "nothing runs again"}${diff.removed.length ? `; removed ${diff.removed.join(", ")}` : ""}; ${kept} unchanged node${kept === 1 ? " keeps its" : "s keep their"} state. The report comes by itself; do not poll.`);
    });
    if (out.ok) { changed(io.parentId); deps.log(`session ${io.parentId}: workflow ${rid} amended (${scope.length} to run again)`); }
    return out;
  };

  // ---- the tool's workflow action ----
  const reply = (text: string, isError = false, details?: JsonObject) => ({ output: [{ type: "text" as const, text }], ...(isError ? { isError: true } : {}), ...(details ? { details } : {}) });
  /** The tool's workflow action (src/subagents.ts: the caller is a top-level piayn session). */
  const act = async (w: any, api: any, context: any, meta: any) => {
    const op = typeof w?.op === "string" ? w.op : "";
    const io = toolIo(api, context);
    const rid = typeof w?.run === "string" ? w.run.trim() : "";
    let r: OpResult & { run?: string };
    if (op === "guide") {
      // (Stage 5.2j, D277) the guide, as the tool's result; the session has read this version
      await io.commit(async (tx: any) => { const doc: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId); if (doc.guide !== WORKFLOW_GUIDE_VERSION) doc.guide = WORKFLOW_GUIDE_VERSION; });
      return reply(WORKFLOW_GUIDE, false, { action: "workflow", workflow: { op: "guide", version: WORKFLOW_GUIDE_VERSION } });
    }
    if ((op === "start" || op === "amend" || op === "check") && await guideFirst(io)) {
      // (Stage 12.0e) a start's definition is kept: a patch of nothing sends it as it was
      const own = op !== "amend" && w?.patch === undefined && Array.isArray(w?.nodes);
      if (own) keep(io.parentId, { ...(w.name !== undefined ? { name: w.name } : {}), ...(w.common !== undefined ? { common: w.common } : {}), nodes: w.nodes });
      r = no(refuse(Refusal, "guide_first", `guide_first: read the workflow guide first (op guide), then send this again${own ? `, or {op: "${op}", patch: []} to ${op === "check" ? "check" : "start"} what you sent (it is kept 30 minutes)` : ""}.`, { status: 409 }));
    } else if (op === "start") r = await start(w, io, await api.agent(context), meta);
    else if (op === "check") r = await start(w, io, await api.agent(context), meta, "check");
    else if (op === "status") r = await status(w, io);
    else if (op === "retry") r = await retry(io, rid, w?.nodeIds ?? w?.nodes);
    else if (op === "cancel") r = await cancel(io, rid, w?.nodeIds ?? w?.nodes);
    else if (op === "send") r = await send(io, rid, w?.node, w?.message, `workflow:${String(api.conversationId)}:${rid}:${String(w?.node ?? "")}:steer:${String(api.taskId)}`, context);
    else if (op === "amend") r = await amend(w, io, await api.agent(context), meta);
    else return reply(`Unknown workflow op ${String(op).slice(0, 20) || "(none)"}: guide, check, start, status, send, retry, cancel or amend.`, true);
    return reply(r.ok ? r.text : r.refusal.message, !r.ok, { action: "workflow", workflow: { op, ...(r.run ?? rid ? { run: r.run ?? rid } : {}), ...(r.ok ? {} : { code: r.refusal.code }) } });
  };
  /** Whether a start or amend is refused once: the session never read this version of the guide (the refusal is kept). */
  const guideFirst = async (io: Io): Promise<boolean> => {
    let refuse = false;
    await io.commit(async (tx: any) => {
      const doc: WorkflowsState = await tx.doc(WorkflowDoc, io.parentId);
      if (doc.guide === WORKFLOW_GUIDE_VERSION || doc.guideRefused === WORKFLOW_GUIDE_VERSION) return;
      doc.guideRefused = WORKFLOW_GUIDE_VERSION;
      refuse = true;
    });
    return refuse;
  };
  /** A person's retry and cancel (the routes, src/features/workflows.ts): the parent's conversation `conv`. */
  const byPerson = {
    retry: (conv: any, context: any, rid: string, nodes: unknown) => retry(convIo(conv, context), rid, nodes, "user"),
    cancel: (conv: any, context: any, rid: string, nodes: unknown) => cancel(convIo(conv, context), rid, nodes, "user"),
    /** (Stage 12.2e, D623) A person's feedback on node `node` (src/features/feedback.ts): the op's send under a person's request id. */
    send: (conv: any, context: any, rid: string, node: string, person: PersonSend) => send(convIo(conv, context), rid, node, person.ask.text, person.ask.mark, context, person),
  };
  return { tasks: [Scheduler, NodeTask], act, byPerson, Scheduler, NodeTask };
}

/** A node as the browser gets it (the state's workflows, src/features/workflows.ts). */
export type NodeView = {
  id: string; state: NodeState; wave: number; dependsOn: string[]; writes: string[]; toolset?: "read-only"; attempt: number;
  sessionId?: string; waitsFor?: WorkflowNode["waitsFor"]; scopeWith?: string; queuedAt?: number; startedAt?: number; endedAt?: number;
  error?: string; output?: string; skippedFor?: string; modelFailed?: true; retryable?: true;
  /** (Stage 11.9s, D600) the model chosen for it at the start, "<provider>/<modelId>" (display-masked); none before. */
  model?: string;
  /** (Stage 12.0g, D615) a worktree node's branch (display-masked), once its worktree is there. */
  branch?: string;
  /** (Stage 12.2c, D622) its brief (display-masked, the first NODE_BRIEF characters; the whole: GET …/work/wf:<run>:<node>). */
  brief?: string;
};
/** How much of a node's brief the state carries (the Work map's card detail). */
export const NODE_BRIEF = 600;
export type RunView = {
  id: string; name?: string; status: RunStatus; pauseWhy?: WorkflowRun["pauseWhy"]; gen: number; createdAt: number; endedAt?: number;
  counts: ReturnType<typeof nodeCounts>; waves: { total: number; current: number }; nodes: NodeView[];
};
const modelOf = (m: NodeModel | undefined): { model?: string } =>
  m && typeof m.provider === "string" && typeof m.modelId === "string" ? { model: maskClip(`${m.provider}/${m.modelId}`, 120) } : {};
/** A parent's runs for the browser, oldest first: display-masked, cut (an error 300 characters, an answer 200). */
export function workflowsView(doc: WorkflowsState | undefined, defs: WorkflowDefs | undefined): RunView[] {
  const out: RunView[] = [];
  for (const rid of runOrder(Object.keys(doc?.runs ?? {}))) {
    const run = doc!.runs[rid]!;
    const order = own(defs?.runs, rid)?.def.nodes ?? Object.keys(run.nodes).map((id) => ({ id, brief: "" }) as WorkflowNodeInput);
    const models = own(defs?.runs, rid)?.models;
    const nodes: NodeView[] = [];
    for (const nd of order) {
      const n = own(run.nodes, nd.id);
      if (!n) continue;
      nodes.push({
        id: nd.id, state: n.state, wave: n.wave, dependsOn: [...(nd.dependsOn ?? [])], writes: [...(nd.writes ?? [])].map((w) => maskAll(w)),
        ...(nd.toolset === "read-only" ? { toolset: "read-only" as const } : {}), attempt: n.attempt,
        ...(n.sessionId ? { sessionId: n.sessionId } : {}), ...(waitOf(n) ? { waitsFor: waitOf(n) } : {}), ...(n.scopeWith ? { scopeWith: n.scopeWith } : {}),
        ...(n.queuedAt ? { queuedAt: n.queuedAt } : {}), ...(n.startedAt ? { startedAt: n.startedAt } : {}), ...(n.endedAt ? { endedAt: n.endedAt } : {}),
        ...(n.error ? { error: maskClip(n.error, MAX_ERROR) } : {}), ...(n.output ? { output: maskClip(n.output, 200) } : {}),
        ...(n.skippedFor ? { skippedFor: n.skippedFor } : {}), ...(n.modelFailed ? { modelFailed: true as const } : {}),
        ...(["failed", "stopped", "cancelled", "skipped"].includes(n.state) ? { retryable: true as const } : {}),
        ...modelOf(models ? own(models, nd.id) : undefined), ...(n.branch ? { branch: maskClip(n.branch, 200) } : {}),
        ...(typeof nd.brief === "string" && nd.brief.trim() ? { brief: maskClip(nd.brief.trim(), NODE_BRIEF, { more: "…" }) } : {}),
      });
    }
    out.push({
      id: rid, ...(run.name ? { name: maskAll(run.name) } : {}), status: run.status, ...(run.pauseWhy && run.status === "paused" ? { pauseWhy: run.pauseWhy } : {}),
      gen: run.gen, createdAt: run.createdAt, ...(run.endedAt ? { endedAt: run.endedAt } : {}), counts: nodeCounts(run),
      waves: { total: run.waves, current: currentWave(run) }, nodes,
    });
  }
  return out;
}

/**
 * The writes guard (Stage 5.2i, D276; src/agent.ts toolGuards "writes", order 43): a workflow node's write and edit
 * calls stay inside its writes (paths from its session folder, meta.workflow.root); (Stage 5.6j, D293) so do a
 * subagent's that its spawn gave writes (meta.writes {globs, root}). Soft: a bash command is not checked.
 * The block text, or undefined.
 */
export function blockedWrite(name: string, args: any, meta: any): string | undefined {
  const wf = meta?.workflow, own = wf ? undefined : meta?.writes;
  const writes = wf ? wf.writes : own?.globs;
  if (!Array.isArray(writes) || (name !== "write" && name !== "edit")) return undefined;
  const raw = pathArg(args);
  const norm = relPath(raw, wf ? wf.root : own.root);
  const ok = (norm !== undefined && writes.some((g: unknown) => typeof g === "string" && globCovers(g, norm))) || scratchWrite(name, args, meta);
  if (ok) return undefined;
  const what = `${String(raw).slice(0, 200) || "That path"} is not one of them; leave it as it is and say in your answer what else should change.`;
  // (Stage 12.6b, D650) a path outside its folder (a /tmp/… scratch file, as every one measured): where such a file goes;
  // not for one inside (it may be the work itself: a policy refusal names no other way to it, design-tools.md §9 S13)
  if (wf && norm === undefined && String(raw).trim() !== "" && typeof wf.run === "string" && typeof wf.node === "string") {
    const scratch = `${typeof wf.home === "string" ? `${wf.home.replace(/\/+$/, "")}/` : ""}${scratchDir(wf.run, wf.node)}/`;
    return `This is node ${wf.node} of workflow ${wf.run}: it changes only its writes (${writes.join(", ")}), from its folder. ${String(raw).slice(0, 200)} is not one of them. A scratch file (notes, a script) goes in its scratch folder ${scratch}; anything else: leave it as it is and say in your answer what should change.`;
  }
  if (wf) return `This is node ${wf.node} of workflow ${wf.run}: it changes only its writes (${writes.join(", ")}), from its folder. ${what}`;
  const name0 = typeof meta?.parent?.name === "string" ? ` ${meta.parent.name}` : "";
  return `You are subagent${name0}: you change only your writes (${writes.join(", ")}), from your folder. ${what}`;
}

/** A write or edit call's path argument. */
const pathArg = (args: any): string => (typeof args?.path === "string" ? args.path : typeof args?.file_path === "string" ? args.file_path : "");
/** Path `raw` from folder `top` (an absolute one only under it): normalized, or undefined ("..", outside, empty). */
function relPath(raw: string, top: unknown): string | undefined {
  const root = typeof top === "string" ? top.replace(/\/+$/, "") : "";
  let rel = raw.trim();
  if (rel.startsWith("/")) rel = root && (rel === root || rel.startsWith(`${root}/`)) ? rel.slice(root.length + 1) : "";
  const segs = rel.split("/").filter((x: string) => x !== "" && x !== ".");
  return segs.length && !segs.includes("..") ? segs.join("/") : undefined;
}
/**
 * (Stage 12.0e, D613) Whether a write or edit call of a workflow node's session goes into its own scratch folder
 * (scratchDir, under it; from meta.workflow.root): the writes guard lets it through, and so does a read-only node's
 * (src/agent.ts read_only, order 33). Its commands stay as its toolset has them (a read-only node's bash only reads).
 */
export function scratchWrite(name: string, args: any, meta: any): boolean {
  const wf = meta?.workflow;
  if ((name !== "write" && name !== "edit") || typeof wf?.run !== "string" || typeof wf?.node !== "string") return false;
  // (Stage 12.0g, D615) a worktree node's is in the session folder (home), named by its full path (a relative one is in the worktree)
  if (typeof wf.home === "string" && !pathArg(args).trim().startsWith("/")) return false;
  const norm = relPath(pathArg(args), wf.home ?? wf.root);
  return norm !== undefined && norm.startsWith(`${scratchDir(wf.run, wf.node)}/`);
}

/** What a workflow action's card shows (Stage 5.2k; the tool card's item.workflow, public/app.d/workflows.js): its op, run, refusal code. */
export function workflowCall(details: any): { op: string; run?: string; code?: string } | undefined {
  const w = details?.action === "workflow" ? details.workflow : undefined;
  if (!w || typeof w.op !== "string" || !["guide", "check", "start", "status", "send", "retry", "cancel", "amend"].includes(w.op)) return undefined;
  return { op: w.op, ...(typeof w.run === "string" && /^wf\d{1,9}$/.test(w.run) ? { run: w.run } : {}), ...(typeof w.code === "string" && /^[a-z_]{1,40}$/.test(w.code) ? { code: w.code } : {}) };
}

/** A session's runs not over, for Running now (Stage 5.2l): at most `max`, newest last; names display-masked. */
export type RunLine = { run: string; name?: string; wave: number; waves: number; done: number; total: number; running: number; failed: number; status: RunStatus };
export function runLines(doc: WorkflowsState | undefined, max = 3): RunLine[] {
  const ids = runOrder(Object.keys(doc?.runs ?? {})).filter((id) => runActive(doc!.runs[id]!));
  return ids.slice(-max).map((id) => {
    const r = doc!.runs[id]!, c = nodeCounts(r);
    return { run: id, ...(r.name ? { name: maskClip(r.name, 80) } : {}), wave: currentWave(r), waves: r.waves, done: c.completed, total: c.total, running: c.running + c.held, failed: c.failed + c.stopped, status: r.status };
  });
}
