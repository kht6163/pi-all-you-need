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
import { TODO_AFTER, TODO_ID, TODO_NODES, TODO_STATES, todoCount, todoLive, todoMine, todoOwner, todoRanks, type TodoBy, type TodoChild, type TodoLive, type TodoNode, type TodoRun, type TodoRunNode, type TodoState, type TodoWho } from "../../src/shared/todo.ts";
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
    });
  }
  return out;
}

/** A linked session as the map shows it: a subagent's or a team member's. */
export type MapChild = { kind: "subagent" | "team"; name: string; id: string; status: string; answeredAt?: number; asked?: string; error?: string };
const SA_STATUSES = ["working", "queued", "idle", "failed", "stopped", "deleted"];
/** The open session's children (state.subagents, with their answer's time) and team members (state.team). */
export function mapChildren(state: any): MapChild[] {
  const list = state && Array.isArray(state.subagents) ? state.subagents : [];
  const subs: MapChild[] = list.filter((s: any) => s && typeof s.name === "string" && typeof s.id === "string" && ID.test(s.id)).map((s: any) => ({
    kind: "subagent", name: s.name.slice(0, 64), id: s.id, status: SA_STATUSES.includes(s.status) ? s.status : "idle",
    ...(Number.isSafeInteger(s.answeredAt) && s.answeredAt > 0 ? { answeredAt: s.answeredAt } : {}),
    ...(typeof s.asked === "string" && s.asked ? { asked: s.asked.slice(0, 300) } : {}),
    ...(typeof s.error === "string" && s.error ? { error: s.error.slice(0, 300) } : {}),
  }));
  const team: MapChild[] = teamMembers(state).map((m: any) => ({ kind: "team", name: String(m.name).slice(0, 64), id: m.id, status: m.status, ...(m.asked ? { asked: m.asked } : {}) }));
  return [...subs, ...team];
}

/** A linked session's run so far (src/features/subagents.ts LinkedProgress, Stage 11.9s): the progress line's, and its tokens, last record, stall mark, plan row. */
export type MapProgress = NonNullable<ReturnType<typeof subagentProgress>> & { tokens?: number; ctxTokens?: number; lastAt?: number; stalled?: number; todo?: { done: number; total: number } };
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
    (c.kind === "team" ? members : agents)[c.name] = { status, sessionId: c.id, ...(c.answeredAt ? { answeredAt: c.answeredAt } : {}) };
  }
  for (const r of runs) rs[r.id] = { id: r.id, status: r.status as TodoRun["status"], ...(r.name ? { name: r.name } : {}), nodes: Object.fromEntries(r.nodes.map((n) => [n.id, n.state as TodoRunNode])) };
  return { agents, members, runs: rs };
}

// ---- the bands
/** A workflow owner: its run when there; `node` (Stage 12.0f, D614) the run's node a {workflow, node} names, when the run has it — the card is that node's too. */
export type TodoOwnerView = { kind: "me" } | { kind: "subagent" | "team"; name: string; child?: MapChild } | { kind: "workflow"; name: string; run?: MapRun; node?: MapNode };
export type TodoCard = { node: TodoNode; live: TodoLive; owner: TodoOwnerView };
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
/** Whether the map has anything to show (a plan, a run or a live child): the buttons that open it show only then. */
export const mapHas = (m: AgentMap): boolean => !!(m.todo.length || Object.keys(m.under).length || m.live.length || m.ended.length || m.agents.length);

// ---- the looks: a state's symbol and its class (the allowed words only)
export const TODO_SYMBOL: Record<TodoLive, string> = { waiting: "◌", ready: "○", doing: "●", delegated: "◐", reported: "◑", failed: "✕", done: "✓", blocked: "⏸", dropped: "⊘" };
export const AGENT_SYMBOL: Record<string, string> = { working: "●", queued: "◔", idle: "✓", failed: "✕", stopped: "■" };
const WORDS = new Set<string>([...Object.keys(TODO_SYMBOL), "pending", "queued", "running", "held", "completed", "stopped", "cancelled", "skipped", "working", "idle", "stalled"]);
/** A card's state word for its class (the sheet builds the class): an allowed word as it is, else the waiting one's. */
export const agState = (word: string): string => (WORDS.has(word) ? word : "waiting");

// ---- the layout (top to bottom, Stage 12.1o, D617)
export type Layout = {
  /** Each node's level (1 = a root) and the levels' ids in their drawn order. */
  level: Record<string, number>;
  levels: string[][];
  /** Each card's top left, the cards' width (every card the same), each level's head line's top. */
  pos: Record<string, { x: number; y: number }>;
  card: number;
  heads: number[];
  width: number;
  height: number;
  edges: { from: string; to: string; d: string }[];
};
/**
 * w: a card's least width (more fit a line once each can have it); h: its height; gapX: between the cards of a line;
 * gapY: between the lines of one level; levelGap: between two levels (the edges' room); head: a level's head line.
 */
export type Box = { w: number; h: number; gapX: number; gapY: number; levelGap: number; head: number };
export const BOX: Box = { w: 180, h: 76, gapX: 12, gapY: 12, levelGap: 28, head: 20 };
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
 * keeps its place), the cards' width (as many of at least box.w as fit a line, sharing it), each card's place (a level
 * wraps onto more lines, each line centred), the edges' curves. The same input gives the same layout.
 */
export function layoutGraph(nodes: readonly { id: string; deps: readonly string[] }[], width: number = GRAPH_WIDTH, box: Box = BOX): Layout {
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
  const card = Math.max(1, Math.floor((room - (per - 1) * box.gapX) / per));
  const pos: Layout["pos"] = {}, heads: number[] = [];
  let y = 0;
  best.forEach((c, i) => {
    if (i) y += box.levelGap - box.gapY;
    heads.push(y);
    y += box.head;
    for (let s = 0; s < c.length; s += per) {
      const line = c.slice(s, s + per), x0 = Math.floor((room - (line.length * card + (line.length - 1) * box.gapX)) / 2);
      line.forEach((id, j) => { pos[id] = { x: x0 + j * (card + box.gapX), y }; });
      y += box.h + box.gapY;
    }
  });
  const r = (v: number) => Math.round(v * 10) / 10;
  const edges = edgesOf().map(({ from, to }) => {
    const a = pos[from]!, b = pos[to]!;
    const x1 = a.x + card / 2, y1 = a.y + box.h, x2 = b.x + card / 2, y2 = b.y, dy = Math.max(12, (y2 - y1) / 2);
    return { from, to, d: `M${r(x1)} ${r(y1)}C${r(x1)} ${r(y1 + dy)} ${r(x2)} ${r(y2 - dy)} ${r(x2)} ${r(y2)}` };
  });
  return { level, levels: best, pos, card, heads, width: max ? room : 0, height: max ? y - box.gapY : 0, edges };
}

/** The ids a node waits for that are not done (a to-do node's: not done or dropped), for its "← a, b". */
export function todoWaits(n: TodoNode, plan: readonly TodoNode[]): string[] {
  const s = new Map(plan.map((x) => [x.id, x.state]));
  return (n.after ?? []).filter((id) => s.has(id) && s.get(id) !== "done" && s.get(id) !== "dropped");
}
/** What the map follows while it shows: the first to-do card at work (mine doing, handed off), else a run's oldest running node ("<run>/<node>"). */
export function mapFollow(m: AgentMap): string {
  const t = m.todo.find((c) => c.live === "doing" || c.live === "delegated");
  if (t) return `todo/${t.node.id}`;
  for (const r of [...Object.values(m.under), ...m.live]) {
    const n = r.nodes.filter((x) => x.state === "running").sort((a, b) => (a.startedAt || 0) - (b.startedAt || 0))[0];
    if (n) return `${r.id}/${n.id}`;
  }
  return "";
}
