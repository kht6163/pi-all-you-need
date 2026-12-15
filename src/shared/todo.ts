// The to-do graph (Stage 11.9r, D598): a session's plan as nodes with dependencies (`after`) and an owner (`by`), shared
// by the server (src/todo.ts: the tool; src/progress.ts: the stored plan) and the web (the map, the popover). Types and
// pure functions only (src/shared/ is imported by the web bundle: no node: or Bun API here).
//
// A node's stored state is what the parent marked (open, doing, done, blocked, dropped); its live state (todoLive) adds
// what its owner does now: a subagent, a team member or a workflow run working on it, or back with a report — a claim
// the parent checks ("needs a check") before it marks the node done. The server never marks a node done itself.

export type TodoState = "open" | "doing" | "done" | "blocked" | "dropped";
export const TODO_STATES: readonly TodoState[] = ["open", "doing", "done", "blocked", "dropped"];
/** Who does a node: me (also no `by`), a subagent or a team member of this session by name, or a workflow run (by name or id; one of its nodes). */
export type TodoBy =
  | { me: true }
  | { subagent: string }
  | { team: string }
  | { workflow: string; node?: string };
export type TodoNode = {
  /** As a workflow node's id: lower-case letters, digits and "-", up to 30 characters (TODO_ID). */
  id: string;
  title: string;
  state: TodoState;
  /** The nodes it waits for (its turn comes when they are done or dropped). */
  after?: string[];
  by?: TodoBy;
  /** A result line. */
  note?: string;
  /** When its owner or its doing changed last: a report after it is one about this node. */
  since?: number;
  doneAt?: number;
  // (Stage 12.2b, D622: the Work map's detail; kept by the server, never in the model's words — a node from before
  // has none of these and reads as it did)
  /** When it was first marked doing (a reopen keeps it). */
  startedAt?: number;
  /** Its state changes, oldest first (the newest TODO_HISTORY): `by: "feedback"` for a person's redo (todoReopen). */
  history?: TodoStep[];
  /** When `note` was written. */
  noteAt?: number;
  /** The notes it had before, oldest first (the newest TODO_NOTES), each with when it was written. */
  notes?: TodoFormerNote[];
  /** What the agent decided on it (the tool's `decision`), oldest first (the newest TODO_DECISIONS). */
  decisions?: TodoLine[];
  /** (Stage 12.3a, D625) The id of the job (TodoPlan.jobs) it serves; none: the plan's one unnamed job (a plan from before). */
  job?: string;
};
/**
 * (Stage 12.3a, D625) A job: the user's request a group of nodes serves. The model writes only its name; the server
 * gives the id ("j1", "j2"…: kept when nodes move, the screen's key), when it was made, the entry that opened it (the
 * turn's newest placed input: a person's message), when its every node became done or dropped (gone when one opens
 * again) and, once the TODO_NODES limit emptied it (the oldest ended job first), its numbers.
 */
export type TodoJob = { id: string; name: string; from?: string; at: number; endedAt?: number; archived?: { done: number; total: number } };
/** A state change: when, to what, and `by: "feedback"` when a person's redo reopened it (else the agent's call). */
export type TodoStep = { at: number; state: TodoState; by?: "feedback" };
/** A line with its time (a decision). */
export type TodoLine = { at: number; text: string };
/** A former note, with when it was written (unknown for one written before Stage 12.2b). */
export type TodoFormerNote = { at?: number; text: string };
/** A session's plan: its nodes (in the order given), a key of their content, and when it changed. */
export type TodoPlan = { nodes: TodoNode[]; key: string; at: number; /** (Stage 12.3a, D625) its jobs in the order made; none: one unnamed job. */ jobs?: TodoJob[] };

/** A node id (the same rule as a workflow node's, src/workflow-graph.ts WORKFLOW_NODE_ID). */
export const TODO_ID = /^[a-z0-9][a-z0-9-]{0,29}$/;
/** The most nodes in a plan, `after` ids per node, a title's and a note's length (after masking). */
export const TODO_NODES = 50;
export const TODO_AFTER = 16;
export const TODO_TITLE = 120;
export const TODO_NOTE = 300;
/** (Stage 12.2b, D622) The state changes, former notes and decisions a node keeps (the newest), a decision's length. */
export const TODO_HISTORY = 12;
export const TODO_NOTES = 5;
export const TODO_DECISIONS = 8;
export const TODO_DECISION = 200;
/** (Stage 12.3a, D625) The most jobs a plan keeps (the archived ones go first, then the oldest ended), a job name's length. */
export const TODO_JOBS = 12;
export const TODO_JOB_NAME = 40;

/**
 * An owner's state now: a child (subagent or team member) or a workflow run. `waking` (Stage 12.5d, D645): one of its
 * own background tasks started with notify runs or waits for a heavy slot, or ended and its message is still to go
 * (src/features/background.ts BackgroundTasks.waking): its end wakes the child, so an idle one is still at work.
 */
export type TodoChild = { status: "working" | "queued" | "idle" | "failed" | "stopped"; answeredAt?: number; sessionId?: string; waking?: true };
/** A workflow node's state (src/workflows.ts NodeState). */
export type TodoRunNode = "pending" | "queued" | "running" | "held" | "completed" | "failed" | "stopped" | "cancelled" | "skipped";
export type TodoRun = { id: string; status: "running" | "paused" | "completed" | "failed" | "cancelled"; name?: string; nodes?: Record<string, TodoRunNode> };
/** What the owners do now, normalized (the server builds it from its docs, the web from its stores). */
export type TodoWho = { agents?: Record<string, TodoChild>; members?: Record<string, TodoChild>; runs?: Record<string, TodoRun> };

export type TodoLive = "waiting" | "ready" | "doing" | "delegated" | "reported" | "failed" | "done" | "blocked" | "dropped";

/** Whether a node is mine (no `by`, or `{me: true}`). */
export const todoMine = (n: Pick<TodoNode, "by">): boolean => !n.by || "me" in n.by;
/** The name a `by` gives (a child's or a run's), or undefined for me. */
export const todoByName = (by: TodoBy | undefined): string | undefined =>
  !by || "me" in by ? undefined : "subagent" in by ? by.subagent : "team" in by ? by.team : by.workflow;

/**
 * The owner a `by` names, in this session's own (only the kind written: a subagent and a team member of the same name
 * are two): a child, a run (the newest of that name, else the one with that id), or undefined (not there yet: "to hand
 * to"). A run's node, when named and in the run, comes with its state (Stage 12.0f, D614); else the run stands for it.
 */
export function todoOwner(by: TodoBy | undefined, who: TodoWho): { child: TodoChild } | { run: TodoRun; node?: TodoRunNode } | undefined {
  if (!by || "me" in by) return undefined;
  if ("subagent" in by) { const c = who.agents?.[by.subagent]; return c ? { child: c } : undefined; }
  if ("team" in by) { const c = who.members?.[by.team]; return c ? { child: c } : undefined; }
  const runs = Object.values(who.runs ?? {});
  const named = runs.filter((r) => r.name === by.workflow);
  const run = named.length ? named.reduce((a, b) => (runOrder(b.id) > runOrder(a.id) ? b : a)) : runs.find((r) => r.id === by.workflow);
  if (!run) return undefined;
  const node = by.node !== undefined && run.nodes && Object.hasOwn(run.nodes, by.node) ? run.nodes[by.node] : undefined;
  return node ? { run, node } : { run };
}
/** A run id's number (wf12 -> 12) for "the newest". */
const runOrder = (id: string): number => Number(/(\d+)$/.exec(id)?.[1] ?? 0);

/** Whether every node a node waits for is done or dropped (ids not in the plan count as done: the plan was checked). */
export function todoDue(n: Pick<TodoNode, "after">, plan: readonly Pick<TodoNode, "id" | "state">[]): boolean {
  if (!n.after?.length) return true;
  const state = new Map(plan.map((x) => [x.id, x.state]));
  return n.after.every((id) => { const s = state.get(id); return s === undefined || s === "done" || s === "dropped"; });
}

/** A node's live state: its stored state, and for an open or doing node handed to someone, what that one does now. */
export function todoLive(n: TodoNode, plan: readonly TodoNode[], who: TodoWho): TodoLive {
  if (n.state === "done" || n.state === "dropped" || n.state === "blocked") return n.state;
  const due = todoDue(n, plan);
  if (todoMine(n)) return !due ? "waiting" : n.state === "doing" ? "doing" : "ready";
  const owner = todoOwner(n.by, who);
  if (!owner) return due ? "ready" : "waiting";
  if ("run" in owner) {
    // its node, when named: at work (or waiting for a slot) is handed off, not started yet is waiting, ended is its end
    const k = owner.node;
    if (k) return k === "completed" ? "reported" : k === "pending" ? "waiting" : k === "running" || k === "queued" || k === "held" ? "delegated" : "failed";
    const s = owner.run.status;
    return s === "completed" ? "reported" : s === "failed" || s === "cancelled" ? "failed" : "delegated";
  }
  const c = owner.child;
  if (c.status === "working" || c.status === "queued") return "delegated";
  if (c.status === "failed" || c.status === "stopped") return "failed";
  // idle: back with a report — one after the node was handed (no `since`, or no answer time: idle alone)
  if (n.since !== undefined && c.answeredAt !== undefined && !(c.answeredAt > n.since)) return due ? "ready" : "waiting";
  // (Stage 12.5d, D645) an answer while its own background task (notify) runs is a report on the way: that task's end
  // wakes it, so it is still at work; "reported" once it answers with none left to wake it
  return c.waking ? "delegated" : "reported";
}

/**
 * Each node's column: 1 for one that waits for none, else 1 + the highest of those it waits for (the longest path, as
 * a workflow's waves, src/workflow-graph.ts). Not trusting its input: an unknown id is left out, a cycle ends (its
 * nodes get the column they reached), every node gets one.
 */
export function todoRanks(nodes: readonly { id: string; after?: readonly string[] }[]): Record<string, number> {
  const deps = new Map<string, string[]>();
  for (const n of nodes) if (!deps.has(n.id)) deps.set(n.id, []);
  for (const n of nodes) for (const d of n.after ?? []) if (d !== n.id && deps.has(d)) deps.get(n.id)!.push(d);
  const rank: Record<string, number> = {};
  const left = new Set(deps.keys());
  let moved = true;
  while (moved && left.size) {
    moved = false;
    for (const id of [...left]) {
      const ds = deps.get(id)!;
      if (ds.some((d) => left.has(d))) continue;
      rank[id] = 1 + Math.max(0, ...ds.map((d) => rank[d]!));
      left.delete(id);
      moved = true;
    }
  }
  // a cycle (or what waits behind one): one past what they wait for that has a column
  for (const id of left) rank[id] = 1 + Math.max(0, ...deps.get(id)!.map((d) => rank[d] ?? 0));
  return rank;
}

/** The nodes in column order (stable: the order given within a column). */
export function todoOrder<T extends { id: string; after?: readonly string[] }>(nodes: readonly T[]): T[] {
  const r = todoRanks(nodes);
  return nodes.map((n, i) => [n, i] as const).sort((a, b) => (r[a[0].id]! - r[b[0].id]!) || a[1] - b[1]).map(([n]) => n);
}

/**
 * The node "now": my doing one, else my next one (ready), else one handed off (delegated); in column order. `who`
 * undefined (the server's list row, which reads no owner): a node handed to someone counts as delegated while open.
 */
export function todoNow(nodes: readonly TodoNode[], who?: TodoWho): { id: string; title: string; live: TodoLive; by?: string } | undefined {
  const order = todoOrder(nodes);
  const live = (n: TodoNode): TodoLive => who ? todoLive(n, nodes, who)
    : todoMine(n) ? todoLive(n, nodes, {}) : n.state === "done" || n.state === "dropped" || n.state === "blocked" ? n.state : todoDue(n, nodes) ? "delegated" : "waiting";
  for (const want of ["doing", "ready", "delegated"] as const) {
    const n = order.find((x) => (want === "delegated" ? !todoMine(x) : todoMine(x)) && live(x) === want);
    if (n) { const by = todoByName(n.by); return { id: n.id, title: n.title, live: want, ...(by ? { by } : {}) }; }
  }
  return undefined;
}

/** A plan's numbers: done of the nodes not dropped, and the blocked ones. */
export function todoCount(nodes: readonly Pick<TodoNode, "state">[]): { done: number; total: number; blocked: number } {
  const kept = nodes.filter((n) => n.state !== "dropped");
  return { done: kept.filter((n) => n.state === "done").length, total: kept.length, blocked: kept.filter((n) => n.state === "blocked").length };
}
/** Whether a plan has open work (an open, doing or blocked node). */
export const todoOpen = (nodes: readonly Pick<TodoNode, "state">[] | undefined): boolean => !!nodes?.some((n) => n.state === "open" || n.state === "doing" || n.state === "blocked");
/**
 * (Stage 12.3k, D628) The nodes a plan's numbers count (the list row, the state's, the tool's answer and card): with
 * named jobs, those of the jobs still open (the unnamed nodes as one job, as todoJobs) — an ended job stays in the plan
 * until the node limit archives it, out of the numbers; none when every job ended. Without named jobs, every node.
 */
export function todoCounted<T extends Pick<TodoNode, "state" | "job">>(nodes: readonly T[], jobs?: readonly Pick<TodoJob, "id">[]): T[] {
  if (!jobs?.length) return [...nodes];
  const known = new Set(jobs.map((j) => j.id));
  const group = (n: T): string => (n.job && known.has(n.job) ? n.job : "");
  const open = new Set(nodes.filter((n) => todoOpen([n])).map(group));
  return nodes.filter((n) => open.has(group(n)));
}

/** (Stage 12.3a, D625) A job as the screen reads it: its numbers, a state of its stored nodes, when it moved last. */
export type TodoJobView = {
  /** The job's id; "" for the unnamed nodes of a plan that has named jobs (the screen's "to-do"). */
  id: string;
  name: string;
  /** done: its every node done or dropped (or archived); blocked: one is; doing: one is; else open. */
  state: "open" | "doing" | "blocked" | "done";
  done: number;
  total: number;
  blocked?: number;
  /** When it was made, and when a node of it last changed state (its history), or ended. */
  at: number;
  lastAt: number;
  from?: string;
  endedAt?: number;
  /** Its nodes emptied by the TODO_NODES limit: only these numbers are left. */
  archived?: true;
};
/**
 * (Stage 12.3a, D625) A plan's jobs (the order made; the unnamed nodes first as id ""), or [] for a plan without named
 * jobs (one job: the screen shows it as before). Pure: the server's session state and the web compute the same.
 */
export function todoJobs(plan: { nodes: readonly TodoNode[]; jobs?: readonly TodoJob[] } | undefined): TodoJobView[] {
  if (!plan?.jobs?.length) return [];
  const known = new Set(plan.jobs.map((j) => j.id));
  const view = (id: string, name: string, nodes: readonly TodoNode[], j?: TodoJob): TodoJobView => {
    if (j?.archived) {
      const end = j.endedAt ?? j.at;
      return { id, name, state: "done", done: j.archived.done, total: j.archived.total, at: j.at, lastAt: end, ...(j.from ? { from: j.from } : {}), endedAt: end, archived: true };
    }
    const c = todoCount(nodes);
    const ended = nodes.length > 0 && nodes.every((n) => n.state === "done" || n.state === "dropped");
    const state = ended ? "done" : c.blocked ? "blocked" : nodes.some((n) => n.state === "doing") ? "doing" : "open";
    const at = j?.at ?? Math.min(...nodes.map((n) => n.history?.[0]?.at ?? Infinity));
    const lastAt = Math.max(Number.isFinite(at) ? at : 0, ...nodes.map((n) => n.history?.at(-1)?.at ?? 0), ...(j?.endedAt !== undefined ? [j.endedAt] : []));
    return {
      id, name, state, done: c.done, total: c.total, ...(c.blocked ? { blocked: c.blocked } : {}), at: Number.isFinite(at) ? at : lastAt, lastAt,
      ...(j?.from ? { from: j.from } : {}), ...(j?.endedAt !== undefined ? { endedAt: j.endedAt } : {}),
    };
  };
  const loose = plan.nodes.filter((n) => !n.job || !known.has(n.job));
  return [...(loose.length ? [view("", "", loose)] : []), ...plan.jobs.map((j) => view(j.id, j.name, plan.nodes.filter((n) => n.job === j.id), j))];
}
