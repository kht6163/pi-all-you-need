// The agent map (Stage 11.9y, D607; design-dag-todo §4.7, design-dag-view §4.4): a session's agents as pure functions —
// what the map draws, read from the open session's state (no request of its own): its to-do plan (state.progress.nodes,
// the todo tool's, Stage 11.9r), its children and team members (state.subagents, state.team), their runs so far
// (state.linkedProgress, with Stage 11.9s's stall mark and plan row), its workflow runs (state.workflows, a node's model).
// The bands in order: the to-do plan, a run a node handed work to (opened under that node), the other runs at work, the
// agents no node names (folded), the ended runs (folded). A to-do node by {workflow, node} is that run node's card, left
// out of the run's band (Stage 12.0f, D614: a run each of whose nodes a to-do node stands for has no band). A band's
// levels are the longest path from its roots (todoRanks: a node's `after`, a run's `dependsOn` — the server's wave by the
// same definition), the order within a level a barycenter sweep (four times each way). (Stage 12.1o, D617) The graph
// goes top to bottom only, at every width: a level is a row of cards as wide as the band allows, wrapping onto more
// lines (centred) when it holds more; the edges are cubic curves from a card's bottom middle to the waiting card's top
// middle. Before, the levels were columns left to right (D607), the graph only in a pane of 420 px or more and a list
// under it (D610): a 480 px pane cut the third column. Only numbers go into an edge's path; a state goes into a class
// only through the allowed words (agState, D589).
import { TODO_AFTER, TODO_ID, TODO_JOB_NAME, TODO_JOBS, TODO_NODES, TODO_STATES, todoCount, todoCounted, todoLive, todoMine, todoOwner, todoRanks, type TodoBy, type TodoChild, type TodoLive, type TodoNode, type TodoRun, type TodoRunNode, type TodoState, type TodoWho } from "../../src/shared/todo.ts";
import { subagentProgress } from "./subagents";
import { teamMembers } from "./teams";
import { workflowRuns } from "./workflows-first";

// ---- the state read safely
const ID = /^\d{1,15}$/;
const whole = (v: unknown): number => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : 0);
const str = (v: unknown, n: number): string => (typeof v === "string" ? v.slice(0, n) : "");

function byOf(b: any): TodoBy | undefined {
  if (!b || typeof b !== "object") return undefined;
  if (b.me === true) return { me: true };
  if (typeof b.subagent === "string" && b.subagent) return { subagent: b.subagent.slice(0, 64) };
  if (typeof b.team === "string" && b.team) return { team: b.team.slice(0, 64) };
  if (typeof b.workflow === "string" && b.workflow) return { workflow: b.workflow.slice(0, 80), ...(typeof b.node === "string" && TODO_ID.test(b.node) ? { node: b.node } : {}) };
  return undefined;
}
/** The open session's to-do plan (state.progress.nodes, source "todo"), each node checked; [] when none. */
export function mapTodo(state: any): TodoNode[] {
  const p = state && state.progress;
  if (!p || p.source !== "todo" || !Array.isArray(p.nodes)) return [];
  const seen = new Set<string>(), out: TodoNode[] = [];
  for (const n of p.nodes) {
    if (out.length >= TODO_NODES) break;
    if (!n || typeof n.id !== "string" || !TODO_ID.test(n.id) || seen.has(n.id) || typeof n.title !== "string") continue;
    seen.add(n.id);
    const after = Array.isArray(n.after) ? n.after.filter((a: unknown) => typeof a === "string" && TODO_ID.test(a)).slice(0, TODO_AFTER) : [];
    const by = byOf(n.by);
    out.push({
      id: n.id, title: n.title.slice(0, 120), state: TODO_STATES.includes(n.state) ? (n.state as TodoState) : "open",
      ...(after.length ? { after } : {}), ...(by ? { by } : {}), ...(typeof n.note === "string" && n.note ? { note: n.note.slice(0, 300) } : {}),
      ...(Number.isSafeInteger(n.since) && n.since > 0 ? { since: n.since } : {}),
      // (Stage 12.2b, D622: the state's view carries when it was first doing and when done — the card's "took")
      ...(Number.isSafeInteger(n.startedAt) && n.startedAt > 0 ? { startedAt: n.startedAt } : {}),
      ...(Number.isSafeInteger(n.doneAt) && n.doneAt > 0 ? { doneAt: n.doneAt } : {}),
      // (Stage 12.3b, D625: the job it serves, the server's id)
      ...(typeof n.job === "string" && JOB.test(n.job) && n.job ? { job: n.job } : {}),
    });
  }
  return out;
}

/** A linked session as the map shows it: a subagent's or a team member's. */
/** `waking` (Stage 12.5d, D645): idle, but one of its own background tasks will wake it (src/shared/todo.ts TodoChild). */
export type MapChild = { kind: "subagent" | "team"; name: string; id: string; status: string; answeredAt?: number; asked?: string; error?: string; waking?: true };
const SA_STATUSES = ["working", "queued", "idle", "failed", "stopped", "deleted"];
/** The open session's children (state.subagents, with their answer's time) and team members (state.team). */
export function mapChildren(state: any): MapChild[] {
  const list = state && Array.isArray(state.subagents) ? state.subagents : [];
  const subs: MapChild[] = list.filter((s: any) => s && typeof s.name === "string" && typeof s.id === "string" && ID.test(s.id)).map((s: any) => ({
    kind: "subagent", name: s.name.slice(0, 64), id: s.id, status: SA_STATUSES.includes(s.status) ? s.status : "idle",
    ...(Number.isSafeInteger(s.answeredAt) && s.answeredAt > 0 ? { answeredAt: s.answeredAt } : {}),
    ...(typeof s.asked === "string" && s.asked ? { asked: s.asked.slice(0, 300) } : {}),
    ...(typeof s.error === "string" && s.error ? { error: s.error.slice(0, 300) } : {}),
    ...(s.waking === true && s.status === "idle" ? { waking: true as const } : {}),
  }));
  const team: MapChild[] = teamMembers(state).map((m: any) => ({ kind: "team", name: String(m.name).slice(0, 64), id: m.id, status: m.status, ...(m.asked ? { asked: m.asked } : {}), ...(m.waking === true ? { waking: true as const } : {}) }));
  return [...subs, ...team];
}

/** A linked session's run so far (src/features/subagents.ts LinkedProgress, Stage 11.9s): the progress line's, and its tokens, last record, stall mark, plan row. */
export type MapProgress = NonNullable<ReturnType<typeof subagentProgress>> & { tokens?: number; ctxTokens?: number; lastAt?: number; stalled?: number; todo?: { done: number; total: number }; work?: MapWork };
/** (Stage 12.2a, D621) what a linked session did so far (linkedProgress[sid].work, when the server sends it — design 12.2 §3.3, track C): files, commits, tests. */
export type MapWork = { files: number; commits: number; testsPass: number; testsFail: number };
/** state.linkedProgress read safely: {[session id]: MapProgress}. */
export function mapProgress(state: any): Record<string, MapProgress> {
  const lp = state && state.linkedProgress, out: Record<string, MapProgress> = {};
  if (!lp || typeof lp !== "object") return out;
  for (const [id, p] of Object.entries(lp as Record<string, any>)) {
    const v = ID.test(id) ? subagentProgress(p) : null;
    if (!v) continue;
    const t = p.todo;
    out[id] = {
      ...v, ...(whole(p.tokens) ? { tokens: whole(p.tokens) } : {}), ...(whole(p.ctxTokens) ? { ctxTokens: whole(p.ctxTokens) } : {}),
      ...(whole(p.lastAt) ? { lastAt: whole(p.lastAt) } : {}), ...(whole(p.stalled) ? { stalled: whole(p.stalled) } : {}),
      ...(t && whole(t.total) > 0 && Number.isSafeInteger(t.done) && t.done >= 0 ? { todo: { done: Math.min(t.done, t.total), total: t.total } } : {}),
      ...(p.work && typeof p.work === "object" ? { work: { files: whole(p.work.files), commits: whole(p.work.commits), testsPass: whole(p.work.testsPass), testsFail: whole(p.work.testsFail) } } : {}),
    };
  }
  return out;
}

export type MapNode = { id: string; state: string; wave: number; dependsOn: string[]; attempt: number; sessionId?: string; startedAt: number; endedAt: number; queuedAt: number; retryable?: boolean; error?: string; waitsFor?: string; scopeWith?: string; skippedFor?: string; toolset?: string; model?: string; branch?: string };
export type MapRun = { id: string; name?: string; status: string; createdAt: number; endedAt: number; waves: { total: number; current: number }; nodes: MapNode[] };
/** The open session's workflow runs (lib workflowRuns) with each node's model ("<provider>/<modelId>", Stage 11.9s). */
export function mapRuns(state: any): MapRun[] {
  const raw = state && Array.isArray(state.workflows) ? state.workflows : [];
  return (workflowRuns(state) as MapRun[]).map((r) => {
    const rr = raw.find((x: any) => x && x.id === r.id);
    const models = new Map<string, string>((Array.isArray(rr?.nodes) ? rr.nodes : []).filter((n: any) => n && typeof n.model === "string" && n.model).map((n: any) => [n.id, str(n.model, 120)]));
    return { ...r, nodes: r.nodes.map((n) => (models.has(n.id) ? { ...n, model: models.get(n.id)! } : n)) };
  });
}

/** What the owners do now (T1's TodoWho) from the map's children and runs: a deleted one is none. */
export function mapWho(children: MapChild[], runs: MapRun[]): TodoWho {
  const agents: Record<string, TodoChild> = {}, members: Record<string, TodoChild> = {}, rs: Record<string, TodoRun> = {};
  for (const c of children) {
    if (c.status === "deleted") continue;
    const status = (["working", "queued", "idle", "failed", "stopped"].includes(c.status) ? c.status : "idle") as TodoChild["status"];
    (c.kind === "team" ? members : agents)[c.name] = { status, sessionId: c.id, ...(c.answeredAt ? { answeredAt: c.answeredAt } : {}), ...(c.waking && status === "idle" ? { waking: true } : {}) };
  }
  for (const r of runs) rs[r.id] = { id: r.id, status: r.status as TodoRun["status"], ...(r.name ? { name: r.name } : {}), nodes: Object.fromEntries(r.nodes.map((n) => [n.id, n.state as TodoRunNode])) };
  return { agents, members, runs: rs };
}

// ---- the bands
/** A workflow owner: its run when there; `node` (Stage 12.0f, D614) the run's node a {workflow, node} names, when the run has it — the card is that node's too. */
export type TodoOwnerView = { kind: "me" } | { kind: "subagent" | "team"; name: string; child?: MapChild } | { kind: "workflow"; name: string; run?: MapRun; node?: MapNode };
/** `turn` (Stage 12.2a, D621): handed to a working child that is at another node first — it waits its turn (mapTurns). */
export type TodoCard = { node: TodoNode; live: TodoLive; owner: TodoOwnerView; turn?: true };
export type AgentMap = {
  todo: TodoCard[];
  /** The plan's numbers: done of those not dropped, handed off (delegated), back with a report (reported). */
  count: { done: number; total: number; handed: number; check: number };
  /**
   * The runs a node handed work to: by node id (the first node naming the run whole, else the first naming one of its
   * nodes), without the nodes a to-do node stands for (a run with none left is in no band: its plan is the to-do one).
   */
  under: Record<string, MapRun>;
  /** The other runs at work (running, paused), then the ended ones. */
  live: MapRun[];
  ended: MapRun[];
  /** The children no node names and no run holds (not deleted). */
  agents: MapChild[];
};
const ENDED = ["completed", "failed", "cancelled"];

/** The map of `state`: its bands' contents (see the header). */
export function agentMap(state: any): AgentMap {
  const nodes = mapTodo(state), children = mapChildren(state), runs = mapRuns(state);
  const who = mapWho(children, runs);
  const named = new Set<string>(), under: Record<string, MapRun> = {}, taken = new Set<string>();
  // (Stage 12.0f, D614) a to-do node by {workflow, node} is that run node's card: the run's band leaves the node out
  const merged = new Map<string, Set<string>>(), whole = new Map<string, string>(), first = new Map<string, string>();
  const todo: TodoCard[] = nodes.map((n) => {
    const live = todoLive(n, nodes, who);
    let owner: TodoOwnerView = { kind: "me" };
    if (!todoMine(n) && n.by) {
      const o = todoOwner(n.by, who);
      if ("workflow" in n.by) {
        const run = o && "run" in o ? runs.find((r) => r.id === o.run.id) : undefined;
        const want = n.by.node;
        const rn = run && o && "run" in o && o.node ? run.nodes.find((x) => x.id === want) : undefined;
        const joined = rn && !merged.get(run!.id)?.has(rn.id);
        owner = { kind: "workflow", name: n.by.workflow, ...(run ? { run } : {}), ...(joined ? { node: rn } : {}) };
        if (run && joined) merged.set(run.id, new Set([...(merged.get(run.id) ?? []), rn!.id]));
        if (run && !first.has(run.id)) first.set(run.id, n.id);
        if (run && !rn && !whole.has(run.id)) whole.set(run.id, n.id);
      } else {
        const kind = "team" in n.by ? "team" : "subagent", name = "team" in n.by ? n.by.team : (n.by as { subagent: string }).subagent;
        const child = children.find((c) => c.kind === kind && c.name === name && c.status !== "deleted");
        if (child) named.add(`${kind}:${child.id}`);
        owner = { kind, name, ...(child ? { child } : {}) };
      }
    }
    return { node: n, live, owner };
  });
  for (const [rid, at] of first) {
    const run = runs.find((r) => r.id === rid)!, gone = merged.get(rid);
    taken.add(rid);
    const left = gone ? { ...run, nodes: run.nodes.filter((x) => !gone.has(x.id)) } : run;
    if (left.nodes.length) under[whole.get(rid) ?? at] = left;
  }
  mapTurns(todo);
  const c = todoCount(nodes);
  const inRun = new Set(runs.flatMap((r) => r.nodes.map((n) => n.sessionId).filter(Boolean) as string[]));
  const rest = runs.filter((r) => !taken.has(r.id));
  return {
    todo,
    count: { done: c.done, total: c.total, handed: todo.filter((x) => x.live === "delegated").length, check: todo.filter((x) => x.live === "reported").length },
    under,
    live: rest.filter((r) => !ENDED.includes(r.status)),
    ended: rest.filter((r) => ENDED.includes(r.status)).sort((a, b) => (b.endedAt || 0) - (a.endedAt || 0)),
    agents: children.filter((x) => x.status !== "deleted" && !inRun.has(x.id) && !named.has(`${x.kind}:${x.id}`)),
  };
}
/**
 * (Stage 12.2a, D621; design 12.2 §3.2) Which handed-off nodes wait their turn — an estimate: a child takes its messages
 * one by one, so of the nodes handed to one working child the one handed first (`since`, then the plan's order) is at
 * work and the others are marked `turn`. (Exact once a node keeps the request id of its hand-off: design §3.9, track C.)
 */
export function mapTurns(todo: TodoCard[]): void {
  const by = new Map<string, TodoCard[]>();
  for (const c of todo) {
    const o = c.owner;
    if (c.live !== "delegated" || (o.kind !== "subagent" && o.kind !== "team") || !o.child) continue;
    const k = `${o.kind}:${o.child.id}`;
    by.set(k, [...(by.get(k) ?? []), c]);
  }
  const at = (c: TodoCard) => c.node.since ?? Number.MAX_SAFE_INTEGER;
  for (const cs of by.values()) for (const c of [...cs].sort((a, b) => at(a) - at(b)).slice(1)) c.turn = true;
}
/** A to-do card's word for the map: its live state, or queued-turn while it waits its turn. */
export const cardWord = (c: TodoCard): string => (c.turn ? "queued-turn" : c.live);

/** (Stage 12.2a, D621) The open session's feedback counts by card key (state.feedback, when the server sends it — design 12.2 §4.1, track D). */
export type MapFeedback = { open: number; answered: number };
export function mapFeedback(state: any): Record<string, MapFeedback> {
  const f = state && state.feedback, out: Record<string, MapFeedback> = {};
  if (!f || typeof f !== "object") return out;
  for (const [k, v] of Object.entries(f as Record<string, any>)) {
    if (k.length > 200 || !v || typeof v !== "object") continue;
    const open = whole(v.open), answered = whole(v.answered);
    if (open || answered) out[k] = { open, answered };
  }
  return out;
}

// ---- the summary (Stage 12.2a, D621; design 12.2 §3.2)
/** A summary chip's group of states. */
export type MapCat = "working" | "queued" | "check" | "blocked" | "failed" | "done";
export const MAP_CATS: readonly MapCat[] = ["working", "queued", "check", "blocked", "failed", "done"];
const CAT: Record<string, MapCat> = {
  doing: "working", delegated: "working", running: "working", working: "working",
  "queued-turn": "queued", queued: "queued", reported: "check", stalled: "check",
  blocked: "blocked", held: "blocked", failed: "failed", stopped: "failed", done: "done", completed: "done",
};
/** A card word's group, or "" (waiting, ready, pending, idle, dropped, cancelled, skipped: counted nowhere). */
export const mapCat = (word: string): MapCat | "" => CAT[word] ?? "";
/** The runs whose nodes show as cards in a band at work: under a node, then the others running. */
const workRuns = (m: AgentMap): MapRun[] => [...Object.values(m.under), ...m.live];
/**
 * The summary line: each group's card keys (a to-do card's todo/<id>, a run node's <run>/<node>, an agent's agent/<id>;
 * the ended runs not counted) and done of total — the plan's when there is one, else the working runs' nodes.
 */
/**
 * (Stage 12.3k, D628) A plan with named jobs keeps its ended ones (no longer cleared by the person's next message): the
 * cards of the jobs still open (the unnamed ones as one job; src/shared/todo.ts todoCounted), or all of them once every
 * job ended. What the summary line and the overview's popover count and list.
 */
export function mapOpenTodo(m: AgentMap): TodoCard[] {
  const ids = [...new Set(m.todo.map((c) => c.node.job).filter((j): j is string => !!j))].map((id) => ({ id }));
  const open = new Set(todoCounted(m.todo.map((c) => c.node), ids).map((n) => n.id));
  return open.size && open.size < m.todo.length ? m.todo.filter((c) => open.has(c.node.id)) : m.todo;
}
export function mapSummary(m: AgentMap, prog: Record<string, MapProgress> = {}): { keys: Record<MapCat, string[]>; done: number; total: number } {
  const keys = Object.fromEntries(MAP_CATS.map((c) => [c, [] as string[]])) as Record<MapCat, string[]>;
  const add = (word: string, k: string) => { const c = mapCat(word); if (c) keys[c].push(k); };
  // (Stage 12.3k, D628) the line counts the open jobs' cards (each ended job has its own line below)
  const todo = mapOpenTodo(m);
  for (const c of todo) add(cardWord(c), `todo/${c.node.id}`);
  const runs = workRuns(m);
  for (const r of runs) for (const n of r.nodes) add(n.state, `${r.id}/${n.id}`);
  for (const c of m.agents) add(prog[c.id]?.stalled ? "stalled" : c.status, `agent/${c.id}`);
  if (m.todo.length) { const c = todo === m.todo ? m.count : todoCount(todo.map((x) => x.node)); return { keys, done: c.done, total: c.total }; }
  const ns = runs.flatMap((r) => r.nodes).filter((n) => n.state !== "cancelled" && n.state !== "skipped");
  return { keys, done: ns.filter((n) => n.state === "completed").length, total: ns.length };
}

/** A row of the "working now" box: what works (or waits its turn) now, its card's key. */
export type NowRow = { key: string; id: string; title: string; turn: boolean; since?: number; sid?: string; who?: string; kind: "me" | "subagent" | "team" | "workflow"; asked?: string; first?: string };
/** (Stage 12.2a, D621; design 12.2 §3.2) The "working now" box's rows: the cards at work first (mine doing, handed off, a run's running node, a working agent), then those waiting their turn. */
export function mapNow(m: AgentMap): NowRow[] {
  const work: NowRow[] = [], wait: NowRow[] = [];
  const firstOf = new Map<string, string>();
  for (const c of m.todo) {
    const o = c.owner, n = c.node;
    if (c.live !== "doing" && c.live !== "delegated") continue;
    const child = (o.kind === "subagent" || o.kind === "team") ? o.child : undefined;
    const rn = o.kind === "workflow" ? o.node : undefined;
    const row: NowRow = {
      key: `todo/${n.id}`, id: n.id, title: n.title, turn: !!c.turn, kind: o.kind,
      ...(n.since ? { since: n.since } : rn?.startedAt ? { since: rn.startedAt } : {}),
      ...(child ? { sid: child.id, ...(child.asked ? { asked: child.asked } : {}) } : rn?.sessionId ? { sid: rn.sessionId } : {}),
      ...(o.kind !== "me" ? { who: rn ? `${o.name} · ${rn.id}` : o.name } : {}),
    };
    if (child && !c.turn) firstOf.set(child.id, n.id);
    (c.turn ? wait : work).push(row);
  }
  for (const r of wait) if (r.sid && firstOf.has(r.sid)) r.first = firstOf.get(r.sid);
  for (const r of workRuns(m)) for (const n of r.nodes) {
    if (n.state !== "running" && n.state !== "queued") continue;
    const row: NowRow = { key: `${r.id}/${n.id}`, id: n.id, title: r.name || r.id, turn: n.state === "queued", kind: "workflow", who: r.name || r.id, ...(n.startedAt ? { since: n.startedAt } : {}), ...(n.sessionId ? { sid: n.sessionId } : {}) };
    (row.turn ? wait : work).push(row);
  }
  for (const c of m.agents) {
    if (c.status !== "working" && c.status !== "queued") continue;
    const row: NowRow = { key: `agent/${c.id}`, id: c.name, title: c.asked || "", turn: c.status === "queued", kind: c.kind, sid: c.id, who: c.name, ...(c.asked ? { asked: c.asked } : {}) };
    (row.turn ? wait : work).push(row);
  }
  return [...work, ...wait];
}

// ---- the jobs (Stage 12.3b, D625; design jobs §1): a plan of more than one job is a band per job
/** A job's word for its head's pill: a failed, to-check or blocked node first (attention), else at work, waiting, done. */
export type MapJobState = "failed" | "reported" | "blocked" | "doing" | "waiting" | "done";
export type MapOwner = { kind: "me" | "subagent" | "team" | "workflow"; name: string };
export type MapJob = {
  /** The server's id ("": the nodes no job names — the plan's "To-do"), its name, numbers, times, the entry that opened it. */
  id: string; name: string; done: number; total: number; at: number; lastAt: number; from?: string; endedAt?: number;
  /** Its nodes emptied by the plan's 50-node limit: a summary line only. */
  archived?: true;
  state: MapJobState;
  /** attn: a node failed, to check or blocked (the first group); ended: every node done or dropped (the last group, folded). */
  attn: boolean; ended: boolean;
  /**
   * This browser's keys: the job's (`<id>@<at>` — a plan made again reuses j1) for the filter, its fold's (an ended
   * one's with when it ended: reopened, the key changes and it unfolds).
   */
  key: string; fold: string;
  /** Its cards in the plan's order, its owners (by first card: mine, a subagent, a team member, a workflow). */
  todo: TodoCard[]; owners: MapOwner[];
};
const JOB = /^(?:j\d{1,9})?$/;
const JOB_STATES = ["open", "doing", "blocked", "done"];
type JobRow = Pick<MapJob, "id" | "name" | "done" | "total" | "at" | "lastAt" | "from" | "endedAt" | "archived"> & { state: string };
/** state.progress.jobs read safely (Stage 12.3a's TodoJobView; sent only when a job has a name), [] when none. */
export function mapJobList(state: any): JobRow[] {
  const p = state && state.progress, out: JobRow[] = [], seen = new Set<string>();
  if (!p || p.source !== "todo" || !Array.isArray(p.jobs)) return out;
  for (const j of p.jobs) {
    if (out.length > TODO_JOBS) break;
    if (!j || typeof j.id !== "string" || !JOB.test(j.id) || seen.has(j.id)) continue;
    seen.add(j.id);
    const total = whole(j.total), at = whole(j.at);
    out.push({
      id: j.id, name: str(j.name, TODO_JOB_NAME), state: JOB_STATES.includes(j.state) ? j.state : "open", done: Math.min(whole(j.done), total), total, at, lastAt: Math.max(at, whole(j.lastAt)),
      ...(typeof j.from === "string" && ID.test(j.from) ? { from: j.from } : {}), ...(whole(j.endedAt) ? { endedAt: whole(j.endedAt) } : {}), ...(j.archived === true ? { archived: true as const } : {}),
    });
  }
  return out;
}
/**
 * The map's jobs (design jobs §1), or null when the plan has one job or none (the map as before: one "To-do" band, no
 * filter, no job heads). Each job: its cards (a node naming no known job is the unnamed one's), its state (a failed node,
 * one to check, a blocked one — attention — else at work, waiting, done), its owners. In order: the jobs needing
 * attention, then those at work or waiting, by their last activity (newest first), then the ended ones by when they
 * ended (newest first).
 */
export function mapJobs(state: any, m: AgentMap): MapJob[] | null {
  const rows = mapJobList(state);
  if (rows.length < 2) return null;
  const known = new Set(rows.map((j) => j.id));
  const of = (c: TodoCard) => (c.node.job && known.has(c.node.job) ? c.node.job : "");
  const jobs = rows.map((j): MapJob => {
    const todo = j.archived ? [] : m.todo.filter((c) => of(c) === j.id);
    const has = (w: TodoLive) => todo.some((c) => c.live === w);
    const ended = !!j.archived || j.state === "done" || (todo.length > 0 && todo.every((c) => c.live === "done" || c.live === "dropped"));
    const state: MapJobState = has("failed") ? "failed" : has("reported") ? "reported" : has("blocked") || (!ended && j.state === "blocked") ? "blocked"
      : ended ? "done" : has("doing") || has("delegated") ? "doing" : "waiting";
    const owners: MapOwner[] = [];
    for (const c of todo) {
      const o = c.owner, w: MapOwner = o.kind === "me" ? { kind: "me", name: "" } : { kind: o.kind, name: o.name };
      if (!owners.some((x) => x.kind === w.kind && x.name === w.name)) owners.push(w);
    }
    const key = `${j.id || "-"}@${j.at}`;
    return { ...j, state, attn: state === "failed" || state === "reported" || state === "blocked", ended, key, fold: ended ? `job:${key}:${j.endedAt ?? 0}` : `job:${key}`, todo, owners };
  });
  const group = (j: MapJob) => (j.attn ? 0 : j.ended ? 2 : 1);
  return jobs.sort((a, b) => group(a) - group(b) || (group(a) === 2 ? (b.endedAt ?? b.lastAt) - (a.endedAt ?? a.lastAt) : b.lastAt - a.lastAt));
}
/** The job filter's choices: all, the jobs not ended ("live"), or one job's key. */
export type JobPick = "all" | "live" | string;
/** The jobs a filter shows (a job's key no job has any more: all) and how many it hides. */
export function jobsShown(jobs: readonly MapJob[], pick: JobPick): { shown: MapJob[]; hidden: number; pick: JobPick } {
  const p = pick === "live" || jobs.some((j) => j.key === pick) ? pick : "all";
  const shown = p === "all" ? [...jobs] : p === "live" ? jobs.filter((j) => !j.ended) : jobs.filter((j) => j.key === p);
  return { shown, hidden: jobs.length - shown.length, pick: p };
}
/** The job a card (its data-f key) or a run (by its id, handed by a node) is in, or undefined. */
export function jobOfKey(jobs: readonly MapJob[], m: AgentMap, k: { card?: string; run?: string }): MapJob | undefined {
  const node = k.card?.startsWith("todo/") ? k.card.slice(5) : k.run ? Object.entries(m.under).find(([, r]) => r.id === k.run)?.[0] : undefined;
  return node ? jobs.find((j) => j.todo.some((c) => c.node.id === node)) : undefined;
}

/** Whether the map has anything to show (a plan, a run or a live child): the buttons that open it show only then. */
export const mapHas = (m: AgentMap): boolean => !!(m.todo.length || Object.keys(m.under).length || m.live.length || m.ended.length || m.agents.length);

// ---- the looks: a state's symbol and its class (the allowed words only)
export const TODO_SYMBOL: Record<TodoLive, string> = { waiting: "◌", ready: "○", doing: "●", delegated: "◐", reported: "◑", failed: "✕", done: "✓", blocked: "⏸", dropped: "⊘" };
export const AGENT_SYMBOL: Record<string, string> = { working: "●", queued: "◔", idle: "✓", failed: "✕", stopped: "■" };
const WORDS = new Set<string>([...Object.keys(TODO_SYMBOL), "queued-turn", "pending", "queued", "running", "held", "completed", "stopped", "cancelled", "skipped", "working", "idle", "stalled"]);
/** A card's state word for its class (the sheet builds the class): an allowed word as it is, else the waiting one's. */
export const agState = (word: string): string => (WORDS.has(word) ? word : "waiting");

// ---- the layout (top to bottom, Stage 12.1o, D617; Stage 12.2a, D621: measured heights, the cards with something
// waiting for them on a level's last line, a one-card-a-line band's edges as arcs in its left margin, arrowheads)
export type Layout = {
  /** Each node's level (1 = a root) and the levels' ids in their drawn order (a wrapping level: its lines in order). */
  level: Record<string, number>;
  levels: string[][];
  /** Each card's top left, the cards' width (every card the same), each level's head line's top. */
  pos: Record<string, { x: number; y: number }>;
  card: number;
  heads: number[];
  width: number;
  height: number;
  edges: { from: string; to: string; d: string }[];
  /** The left margin the arcs take (a band of one card a line whose edges would pass behind a card), else 0. */
  lane: number;
};
/**
 * w: a card's least width (more fit a line once each can have it); h: its height when not measured; gapX: between the
 * cards of a line; gapY: between the lines of one level; levelGap: between two levels (the edges' room); head: a
 * level's head line; lane: the left margin of a one-card-a-line band's arcs.
 */
export type Box = { w: number; h: number; gapX: number; gapY: number; levelGap: number; head: number; lane: number };
export const BOX: Box = { w: 240, h: 116, gapX: 12, gapY: 12, levelGap: 36, head: 24, lane: 22 };
/** (Stage 12.4b, D632) A chain's small graph: no level head lines (its edges say the order). */
export const BOX_CHAIN: Box = { ...BOX, head: 0 };
/** The band's width when it is not measured (a test without layout; the first drawing): a 480 px pane's inside. */
export const GRAPH_WIDTH = 446;

/** How many pairs of edges between two next levels cross (an edge over more levels is not counted). */
export function crossings(levels: string[][], edges: { from: string; to: string }[]): number {
  const at = new Map<string, [number, number]>();
  levels.forEach((c, i) => c.forEach((id, j) => at.set(id, [i, j])));
  const near = edges.map((e) => [at.get(e.from), at.get(e.to)] as const).filter(([a, b]) => a && b && b[0] === a[0] + 1) as [[number, number], [number, number]][];
  let n = 0;
  for (let i = 0; i < near.length; i++) for (let j = i + 1; j < near.length; j++) {
    const [a, b] = near[i]!, [c, d] = near[j]!;
    if (a[0] === c[0] && (a[1] - c[1]) * (b[1] - d[1]) < 0) n++;
  }
  return n;
}

/**
 * The layout of a graph's nodes ({id, deps}: what each waits for; an unknown id or itself is left out, a cycle ends) in
 * a band `width` px wide: the levels (todoRanks) from the top, the order in each (the given order, then four barycenter
 * sweeps each way: a node goes by the mean place of what it waits for, then of what waits for it; a node with none
 * keeps its place), the cards' width (as many of at least box.w as fit a line, sharing it), each card's place, the
 * edges' paths. A level wider than a line wraps: its fuller lines at the bottom, the cards something waits for on the
 * last line (an edge leaving the level does not pass the level's other cards), each line centred and as tall as its
 * tallest card (`heights`: the measured ones, by id; else box.h). One card a line: when an edge would pass behind a
 * card (it skips one), the cards move right by box.lane and those edges go round in that margin. The same input gives
 * the same layout.
 */
export function layoutGraph(nodes: readonly { id: string; deps: readonly string[] }[], width: number = GRAPH_WIDTH, box: Box = BOX, heights: Readonly<Record<string, number>> = {}): Layout {
  const ids = new Set(nodes.map((n) => n.id));
  const deps = new Map(nodes.map((n) => [n.id, [...new Set(n.deps.filter((d) => d !== n.id && ids.has(d)))]]));
  const level = todoRanks(nodes.map((n) => ({ id: n.id, after: deps.get(n.id)! })));
  const max = Math.max(0, ...Object.values(level));
  const cols: string[][] = Array.from({ length: max }, () => []);
  for (const n of nodes) if (!cols[level[n.id]! - 1]!.includes(n.id)) cols[level[n.id]! - 1]!.push(n.id);
  const next = new Map<string, string[]>();
  for (const [id, ds] of deps) for (const d of ds) next.set(d, [...(next.get(d) ?? []), id]);
  const place = () => { const m = new Map<string, number>(); for (const c of cols) c.forEach((id, i) => m.set(id, i)); return m; };
  const sweep = (c: string[], by: Map<string, string[]>) => {
    const p = place();
    const key = (id: string, i: number) => { const ns = (by.get(id) ?? []).filter((x) => p.has(x)); return ns.length ? ns.reduce((s, x) => s + p.get(x)!, 0) / ns.length : i; };
    const keyed = c.map((id, i) => ({ id, i, k: key(id, i) }));
    keyed.sort((a, b) => a.k - b.k || a.i - b.i);
    c.splice(0, c.length, ...keyed.map((x) => x.id));
  };
  const edgesOf = () => nodes.flatMap((n) => deps.get(n.id)!.map((d) => ({ from: d, to: n.id })));
  let best = cols.map((c) => [...c]), least = crossings(cols, edgesOf());
  for (let r = 0; r < 4 && least > 0; r++) {
    for (let i = 1; i < cols.length; i++) sweep(cols[i]!, deps);
    for (let i = cols.length - 2; i >= 0; i--) sweep(cols[i]!, next);
    const n = crossings(cols, edgesOf());
    if (n < least) { least = n; best = cols.map((c) => [...c]); }
  }
  // the cards' width: as many lines' places of at least box.w as the band has, sharing its width (one card: all of it)
  const room = Math.max(1, Math.floor(width));
  const per = Math.max(1, Math.floor((room + box.gapX) / (box.w + box.gapX)));
  // a wrapping level: the cards nothing waits for first (the stable order otherwise), the lines filled from the bottom
  const lines: string[][][] = best.map((c) => {
    if (c.length <= per) return [c];
    const o = [...c.filter((id) => !next.has(id)), ...c.filter((id) => next.has(id))];
    c.splice(0, c.length, ...o);
    const n = Math.ceil(o.length / per), top = o.length - per * (n - 1), out = [o.slice(0, top)];
    for (let s = top; s < o.length; s += per) out.push(o.slice(s, s + per));
    return out;
  });
  const flat = best.flat(), at = new Map(flat.map((id, i) => [id, i]));
  const lane = per === 1 && edgesOf().some((e) => at.get(e.to)! > at.get(e.from)! + 1) ? box.lane : 0;
  const card = Math.max(1, lane ? room - lane : Math.floor((room - (per - 1) * box.gapX) / per));
  const hOf = (id: string) => { const h = heights[id]; return h && h > 0 ? Math.ceil(h) : box.h; };
  const pos: Layout["pos"] = {}, heads: number[] = [];
  let y = 0;
  lines.forEach((ls, i) => {
    if (i) y += box.levelGap - box.gapY;
    heads.push(y);
    y += box.head;
    for (const line of ls) {
      const x0 = lane || Math.floor((room - (line.length * card + (line.length - 1) * box.gapX)) / 2);
      line.forEach((id, j) => { pos[id] = { x: x0 + j * (card + box.gapX), y }; });
      y += Math.max(...line.map(hOf)) + box.gapY;
    }
  });
  const r = (v: number) => Math.round(v * 10) / 10;
  let k = 0;
  const edges = edgesOf().map(({ from, to }) => {
    const a = pos[from]!, b = pos[to]!;
    if (lane && at.get(to)! > at.get(from)! + 1) {
      // round the cards between: out of a's left side near its bottom, down the margin, into b's left side near its top
      const lx = 4 + (k++ % 3) * 5, x0 = lane - 1, y1 = a.y + hOf(from) - 16, y2 = b.y + 18, c = 6;
      return { from, to, d: `M${r(x0)} ${r(y1)}H${r(lx + c)}Q${r(lx)} ${r(y1)} ${r(lx)} ${r(y1 + c)}V${r(y2 - c)}Q${r(lx)} ${r(y2)} ${r(lx + c)} ${r(y2)}H${r(x0)}` };
    }
    const x1 = a.x + card / 2, y1 = a.y + hOf(from), x2 = b.x + card / 2, y2 = b.y, dy = Math.max(12, (y2 - y1) / 2);
    return { from, to, d: `M${r(x1)} ${r(y1)}C${r(x1)} ${r(y1 + dy)} ${r(x2)} ${r(y2 - dy)} ${r(x2)} ${r(y2)}` };
  });
  return { level, levels: best, pos, card, heads, width: max ? room : 0, height: max ? y - box.gapY : 0, edges, lane };
}

/** The ids a node waits for that are not done (a to-do node's: not done or dropped), for its "← a, b". */
export function todoWaits(n: TodoNode, plan: readonly TodoNode[]): string[] {
  const s = new Map(plan.map((x) => [x.id, x.state]));
  return (n.after ?? []).filter((id) => s.has(id) && s.get(id) !== "done" && s.get(id) !== "dropped");
}
// ---- (Stage 12.4b, D632; mock .wt/notes/12.3/mocks/amap-layout, 2nd) a to-do band's groups: what is linked drawn together
/** A chain: nodes linked by `after` (either way); its ids in the plan's order, its state, its levels' ids (flow), its done head (the done nodes all of whose waits are done too, folded). */
export type TodoChain = { ids: string[]; state: MapJobState; flow: string[][]; head: string[] };
/**
 * A band's groups in the order drawn: Tasks (the open nodes linked to none), the chains (most urgent first), then the
 * folded lines — done (the done nodes linked to none, then the chains all done) and dropped.
 */
export type TodoGroups = { tasks: string[]; chains: TodoChain[]; done: string[]; doneChains: TodoChain[]; dropped: string[] };
const URGENT: Record<MapJobState, number> = { failed: 0, reported: 0, blocked: 0, doing: 1, waiting: 2, done: 3 };
/** A group's word (as a job's, mapJobs): a failed, to-check or blocked card first, else at work, waiting; all done: done. */
export function groupState(cs: readonly TodoCard[]): MapJobState {
  const open = cs.filter((c) => c.live !== "done" && c.live !== "dropped");
  const has = (w: TodoLive) => open.some((c) => c.live === w);
  return !open.length ? "done" : has("failed") ? "failed" : has("reported") ? "reported" : has("blocked") ? "blocked" : has("doing") || has("delegated") ? "doing" : "waiting";
}
/**
 * A band's groups (design: the mock's rules 1–5): the dropped nodes out first (with every edge through them), the rest
 * joined by `after` within the band (union-find, either way); a node linked to none is a task (open) or done; two or
 * more linked are a chain — all done: a done chain; else its done head folded and the chains sorted most urgent first
 * (failed, to check, blocked; at work; waiting), then by the plan's order. The same input gives the same groups.
 */
export function todoGroups(cards: readonly TodoCard[]): TodoGroups {
  const dropped = cards.filter((c) => c.live === "dropped").map((c) => c.node.id);
  const kept = cards.filter((c) => c.live !== "dropped");
  const at = new Map(kept.map((c, i) => [c.node.id, i]));
  const up = kept.map((_, i) => i);
  const root = (i: number): number => { while (up[i] !== i) { up[i] = up[up[i]!]!; i = up[i]!; } return i; };
  const linked = new Set<number>();
  kept.forEach((c, i) => {
    for (const d of c.node.after ?? []) {
      const j = at.get(d);
      if (j === undefined || j === i) continue;
      linked.add(i); linked.add(j);
      up[root(i)] = root(j);
    }
  });
  const comps = new Map<number, TodoCard[]>();
  kept.forEach((c, i) => { if (linked.has(i)) { const r = root(i); comps.set(r, [...(comps.get(r) ?? []), c]); } });
  const tasks: string[] = [], done: string[] = [], chains: (TodoChain & { first: number })[] = [], doneChains: TodoChain[] = [];
  kept.forEach((c, i) => { if (!linked.has(i)) (c.live === "done" ? done : tasks).push(c.node.id); });
  for (const cs of [...comps.values()].sort((a, b) => at.get(a[0]!.node.id)! - at.get(b[0]!.node.id)!)) {
    const ids = cs.map((c) => c.node.id), inChain = new Set(ids);
    const rank = todoRanks(cs.map((c) => ({ id: c.node.id, after: (c.node.after ?? []).filter((d) => inChain.has(d)) })));
    const flow: string[][] = [];
    for (const id of ids) (flow[rank[id]! - 1] ??= []).push(id);
    const state = groupState(cs);
    const chain = { ids, state, flow: flow.filter(Boolean), head: [] as string[] };
    if (state === "done") { doneChains.push(chain); continue; }
    // the done head: a done node whose waits (in the chain) are all in the head, by level
    const head = new Set<string>();
    for (const id of [...ids].sort((a, b) => rank[a]! - rank[b]!)) {
      const c = cs.find((x) => x.node.id === id)!;
      if (c.live === "done" && (c.node.after ?? []).filter((d) => inChain.has(d)).every((d) => head.has(d))) head.add(id);
    }
    chains.push({ ...chain, head: ids.filter((id) => head.has(id)), first: at.get(ids[0]!)! });
  }
  chains.sort((a, b) => URGENT[a.state] - URGENT[b.state] || a.first - b.first);
  return { tasks, chains: chains.map(({ first: _, ...c }) => c), done, doneChains, dropped };
}
/** A chain's flow as words: its levels by " → ", a level of three or more as its first and "+n" ("a +3 → b → c"). */
export const flowText = (flow: readonly string[][]): string => flow.map((l) => (l.length >= 3 ? `${l[0]} +${l.length - 1}` : l.join(" · "))).join(" → ");
/**
 * The order a band's cards are drawn in with every fold open (a detail's ↑ ↓ and its level): the tasks, each chain's
 * levels (a small graph's order), the done tasks, the done chains, the dropped; `level`: a chain node's level in its
 * chain (a task, a dropped one: none).
 */
export function groupsOrder(cards: readonly TodoCard[], g: TodoGroups = todoGroups(cards)): { ids: string[]; level: Record<string, number> } {
  const by = new Map(cards.map((c) => [c.node.id, c]));
  const ids: string[] = [...g.tasks], level: Record<string, number> = {};
  const chain = (ch: TodoChain) => {
    const lay = layoutGraph(ch.ids.map((id) => ({ id, deps: by.get(id)!.node.after ?? [] })), GRAPH_WIDTH, BOX_CHAIN);
    lay.levels.forEach((l, i) => { for (const id of l) { ids.push(id); level[id] = i + 1; } });
  };
  g.chains.forEach(chain);
  ids.push(...g.done);
  g.doneChains.forEach(chain);
  ids.push(...g.dropped);
  return { ids, level };
}
/**
 * (the mock's line B) A chain card's links within its band, the dropped left out: what it waits for — the open ones
 * first, then the done ones — and what waits for it.
 */
export function todoRels(n: TodoNode, band: readonly TodoCard[]): { waits: { id: string; done: boolean }[]; next: string[] } {
  const live = new Map(band.map((c) => [c.node.id, c.live]));
  const ws = (n.after ?? []).filter((d) => d !== n.id && live.has(d) && live.get(d) !== "dropped");
  return {
    waits: [...ws.filter((d) => live.get(d) !== "done").map((id) => ({ id, done: false })), ...ws.filter((d) => live.get(d) === "done").map((id) => ({ id, done: true }))],
    next: band.filter((c) => c.live !== "dropped" && c.node.id !== n.id && (c.node.after ?? []).includes(n.id)).map((c) => c.node.id),
  };
}

/** What the map follows while it shows: the first to-do card at work (mine doing, handed off), else a run's oldest running node ("<run>/<node>"). */
export function mapFollow(m: AgentMap): string {
  const t = m.todo.find((c) => c.live === "doing" || (c.live === "delegated" && !c.turn));
  if (t) return `todo/${t.node.id}`;
  for (const r of [...Object.values(m.under), ...m.live]) {
    const n = r.nodes.filter((x) => x.state === "running").sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0))[0];
    if (n) return `${r.id}/${n.id}`;
  }
  return "";
}
