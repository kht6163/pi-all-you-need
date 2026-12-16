/**
 * The todo tool (Stage 11.9r, D598): the agent keeps its plan as a graph the user watches (src/shared/todo.ts: the
 * nodes, their live state, columns and the node now). It replaces the progress tool (Stage 5.2e, D275): the switch
 * "todo" (Settings > Extensions, order 52, on by default; "progress" is gone). Stored in ProgressDoc.todo
 * (src/progress.ts), which wins over the answers' checklists (D274, kept for sessions without a plan or with the switch
 * off); the list row's numbers, the session state's `progress` (with `nodes`) and Running now's pill come from it.
 *
 * todo({set?, add?, doing?, done?, blocked?, open?, drop?, by?, note?, decision?}): set replaces the plan ([] removes it), add adds
 * nodes (one already there with the same title, after and by is left as it is: replay safe; another is refused), the
 * marks take ids, by changes owners, note keeps a result line. Applied in the order the call writes its keys; a refused
 * call (an unknown or bad id, one id twice, more than TODO_NODES nodes, an `after` that is unknown, itself or goes round,
 * an id marked twice, marks without a plan) changes nothing. todo({}) lists the plan. A node is done only when the
 * parent marks it (a report from a child is a claim: "needs a check", todoLive). A handed node follows its owner (Stage
 * 12.0f, D614: a {workflow, node} follows that node): doing on it is left out and the answer says so; with none of mine
 * ready the answer names my next node and what it waits for. It changes nothing in the project:
 * plan mode and read-only sessions allow it (registerReadOnlyCheck), children get it, scripts call it. Its description
 * is fixed (D158).
 *
 * The prompt section `todo` (D599, order 21, while the tool is offered or callable in the request): the top session's
 * words ask for a plan and say what follows without one (the gate and the waking are DG.T2's); a child's (subagent, team
 * member, workflow node) is one sentence; a session without the tool gets none (design-fix §3.7, P13). Plan mode, with
 * the switch on, asks for the plan with the tool (src/plan.ts PLANNING_TODO) and the approval to keep it current
 * (PLAN_APPROVED_TOOL).
 *
 * (Stage 12.2b, D622: the Work map's detail) A node keeps what happened to it, for the server and the screen only (the
 * tool's answers and todo({}) never show it: no model bytes): its state changes (history, the newest TODO_HISTORY; a set
 * that keeps an id keeps them), its former notes (notes, TODO_NOTES), when it was first doing (startedAt). The agent may
 * log what it decided on a node: decision {id: text} (one line, the newest TODO_DECISIONS kept, each with its time; the
 * same line again is not added: replay safe). Only a person's redo reopens a done or dropped node (todoReopen,
 * reopenTodo: the feedback route's), never the agent's own call nor the server by itself (D598). A plan stored before
 * has none of these fields and reads as it did.
 *
 * (Stage 12.3a, D625: jobs, the user's decision of 2026-12-14) A session's plan is grouped by job, one per user request
 * (the Work map's bands, the conversation's chips): a node's `job` is a name the model writes; the server keeps the
 * jobs (TodoPlan.jobs: id, name, the entry that opened it, when made and ended, archived numbers). set replaces only
 * the jobs its nodes name, `after` stays within a job, job {id: name} moves a node (a person who says a node belongs
 * elsewhere: the agent moves it; no screen for it), past TODO_NODES the oldest ended job is archived. A plan without
 * named jobs (one from before, or an agent that names none) works as before. The card's details name the jobs the call
 * changed (todoCardJobs; src/progress.ts progressCall carries them to the transcript), the session state the jobs
 * (src/progress.ts progressState, src/shared/todo.ts todoJobs).
 */
import { createHash } from "node:crypto";
import { defineTool, LiveDoc } from "@earendil-works/pi-durable";
import { registerExtension } from "./features/extensions.ts";
import { registerReadOnlyCheck } from "./plan.ts";
import { ProgressDoc, stepText, type ProgressLists } from "./progress.ts";
import { Type } from "./schema.ts";
import {
  TODO_AFTER, TODO_DECISION, TODO_DECISIONS, TODO_HISTORY, TODO_ID, TODO_JOB_NAME, TODO_JOBS, TODO_NODES, TODO_NOTE, TODO_NOTES, TODO_STATES, TODO_TITLE,
  todoByName, todoCount, todoCounted, todoJobs, todoMine, todoNow, todoOrder,
  type TodoBy, type TodoJob, type TodoNode, type TodoPlan, type TodoState,
} from "./shared/todo.ts";

export const TODO_EXTENSION = "todo";
export const TODO_TOOL = "todo";
registerExtension(TODO_EXTENSION, { order: 52, default: true });
registerReadOnlyCheck((tool) => tool === TODO_TOOL);
/** A name in `by` (a child's or a run's), cut after masking. */
export const TODO_NAME = 64;
/** The node now on a card (as src/progress.ts NOW_SHOWN). */
const CARD_NOW = 80;

const DESCRIPTION = "Your plan as a graph the user watches. set replaces the jobs its nodes name with nodes {id, title, job: the user's request it serves in a few words, after?: ids it waits for in its job, by?: {subagent|team: name} or {workflow: run name} (one node per run; node: id to follow one of its nodes), none for you}; add adds nodes; doing, done, blocked, open, drop take ids; by {id: owner} hands a node on ({} back to you); job {id: name} moves a node; note {id: text} keeps a result line; decision {id: text} logs a choice you made; {} shows the plan.";

/** The prompt section of a top session (D599). */
export const TODO_SECTION = "Keep your work as a todo plan with the todo tool. Before a job of more than two steps, set its steps as nodes; after says what a node waits for; by says who does it (you unless you hand it to a subagent, a team member or a workflow: one node per workflow). Mark a node of yours doing when you start it and done only after you checked its result: a report from someone else is a claim. When the work changes, change the plan; drop steps no longer needed. A question or a one- or two-step change needs no plan. Past two work calls in a turn (three when you start by handing work to others), piayn asks for a plan first, and while steps of yours are open, ending your answer does not end the work: you are asked to go on. If a step needs the user, mark it blocked and say why. Group the plan by job, one per user request: a request unrelated to the open jobs gets a new job, not steps mixed into one; a follow-up stays in its job.";
/** The prompt section of a child (subagent, team member, workflow node; design-fix §3.7). */
export const TODO_SECTION_CHILD = "You may keep your steps as a todo plan with the todo tool: set nodes with after and by, mark them doing and done.";
/** The section for a session: none without the tool (offered or callable), the child's for one with a parent, else the top one's. */
export function todoSection(meta: any, tools: readonly any[] | undefined, callable?: readonly any[]): string | undefined {
  const has = (list: readonly any[] | undefined) => !!list?.some((t: any) => t?.name === TODO_TOOL);
  if (!has(tools) && !has(callable)) return undefined;
  return meta?.parent ? TODO_SECTION_CHILD : TODO_SECTION;
}

// (the schema is kept small: it is in every request; applyTodoCall checks ids, lengths and counts)
/** An owner: {subagent | team: name} or {workflow: run name, node?}; {} (or "me", or none) is you (checked by byOf). */
const ByArg = { type: "object" };
const NodeArg = Type.Object({ id: Type.String(), title: Type.String(), job: Type.Optional(Type.String()), after: Type.Optional(Type.Array(Type.String())), by: Type.Optional(ByArg), state: Type.Optional(Type.String()) });
const Ids = Type.Optional(Type.Array(Type.String()));
const MARKS = ["doing", "done", "blocked", "open", "drop"] as const;
const MARK_STATE: Record<(typeof MARKS)[number], TodoState> = { doing: "doing", done: "done", blocked: "blocked", open: "open", drop: "dropped" };

/** A plan's key: its nodes' content, hashed (the times left out). */
export function todoKey(nodes: readonly TodoNode[], jobs?: readonly TodoJob[]): string {
  // (Stage 12.2b: the decisions too, so a call that only adds one is stored; not the history: it moves with the state)
  // (Stage 12.3a, D625: a node's job and the jobs' names and archives, only when there are: a plan without stays as it was)
  const list: unknown[] = nodes.map((n) => [n.id, n.title, n.state, n.after ?? [], n.by ?? null, n.note ?? "", ...(n.decisions?.length ? [n.decisions.map((d) => d.text)] : []), ...(n.job ? [{ job: n.job }] : [])]);
  if (jobs?.length) list.push({ jobs: jobs.map((j) => [j.id, j.name, j.archived ?? null]) });
  return createHash("sha256").update(JSON.stringify(list)).digest("hex").slice(0, 32);
}

/** (Stage 12.2b) The newest `max` of a list. */
const newest = <T>(list: T[], max: number): T[] => (list.length > max ? list.slice(-max) : list);
/** A node's state changed to `state` (by the agent, or a person's redo): its history and first doing. */
function stepTo(n: TodoNode, state: TodoState, now: number, by?: "feedback"): void {
  if (state === "doing" && n.startedAt === undefined) n.startedAt = now;
  n.history = newest([...(n.history ?? []), { at: now, state, ...(by ? { by } : {}) }], TODO_HISTORY);
}
/** A node's note replaced (or emptied): the one before goes to its notes. */
function noteTo(n: TodoNode, text: string, now: number): void {
  if (text === (n.note ?? "")) return;
  if (n.note) n.notes = newest([...(n.notes ?? []), { ...(n.noteAt !== undefined ? { at: n.noteAt } : {}), text: n.note }], TODO_NOTES);
  if (text) { n.note = text; n.noteAt = now; } else { delete n.note; delete n.noteAt; }
}
/** A node given again by set (`old`: the one of that id before): what happened to it stays, its note becomes a former one. */
function keepRecord(n: TodoNode, old: TodoNode, now: number): void {
  if (old.startedAt !== undefined) n.startedAt = old.startedAt;
  if (old.state === "done" && n.state === "done" && old.doneAt !== undefined) n.doneAt = old.doneAt;
  n.history = old.history ? [...old.history] : [];
  if (old.state !== n.state) stepTo(n, n.state, now); else if (!n.history.length) delete n.history;
  if (old.notes?.length) n.notes = [...old.notes];
  if (old.note) { n.note = old.note; if (old.noteAt !== undefined) n.noteAt = old.noteAt; noteTo(n, "", now); }
  if (old.decisions?.length) n.decisions = [...old.decisions];
}
export const todoPlanOf = (nodes: TodoNode[], at: number, jobs?: TodoJob[]): TodoPlan => ({ nodes, key: todoKey(nodes, jobs), at, ...(jobs?.length ? { jobs } : {}) });

/** (Stage 12.3a, D625) A job's name as given (masked, one line, cut), none (absent, null, "": no job), or a refusal. */
function jobNameOf(v: unknown, where: string): { name?: string } | { refuse: string } {
  if (v === undefined || v === null || v === "") return {};
  const name = typeof v === "string" ? stepText(v, TODO_JOB_NAME) : "";
  return name ? { name } : { refuse: `${where}: job is the name of the user's request it serves, a few words` };
}
/**
 * (Stage 12.3a, D625) The jobs after a call: one without nodes goes (unless archived), a node's unknown job goes, a job
 * whose every node is done or dropped has endedAt (from now when it just ended), one with an open node none.
 */
function settleJobs(nodes: TodoNode[], jobs: TodoJob[], now: number): TodoJob[] {
  const known = new Set(jobs.map((j) => j.id));
  for (const n of nodes) if (n.job !== undefined && !known.has(n.job)) delete n.job;
  return jobs.filter((j) => {
    if (j.archived) return true;
    const its = nodes.filter((n) => n.job === j.id);
    if (!its.length) return false;
    if (its.every((n) => n.state === "done" || n.state === "dropped")) j.endedAt ??= now; else delete j.endedAt;
    return true;
  });
}
const copyJob = (j: TodoJob): TodoJob => ({ ...j, ...(j.archived ? { archived: { ...j.archived } } : {}) });

const shown = (v: unknown) => JSON.stringify(v)?.slice(0, 40) ?? String(v);

/** A `by` as stored (masked names; "me" or none: undefined), or a refusal. */
function byOf(v: unknown, where: string): { by?: TodoBy } | { refuse: string } {
  if (v === undefined || v === null || v === "me") return {};
  const name = (x: unknown) => typeof x === "string" && x.trim() ? stepText(x, TODO_NAME) : undefined;
  if (typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o);
    if (!keys.length || (o.me === true && keys.length === 1)) return {};
    if (keys.length === 1 && name(o.subagent)) return { by: { subagent: name(o.subagent)! } };
    if (keys.length === 1 && name(o.team)) return { by: { team: name(o.team)! } };
    if (name(o.workflow) && keys.every((k) => k === "workflow" || k === "node") && (o.node === undefined || name(o.node))) {
      return { by: { workflow: name(o.workflow)!, ...(o.node !== undefined ? { node: name(o.node)! } : {}) } };
    }
  }
  return { refuse: `${where}: by is {subagent: name}, {team: name}, {workflow: run name, node?} or {} for you` };
}

/** A node of set or add, checked (its after ids are checked with the whole plan). */
function nodeOf(v: unknown, at: string, now: number): { node: TodoNode; job?: string } | { refuse: string } {
  if (!v || typeof v !== "object" || Array.isArray(v)) return { refuse: `${at} must be {id, title, job?, after?, by?, state?}` };
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !TODO_ID.test(o.id)) return { refuse: `${at} id ${o.id === undefined ? "missing" : shown(o.id)}: lower-case letters, digits and "-", up to 30 characters` };
  if (typeof o.title !== "string" || !o.title.trim()) return { refuse: `node ${o.id} needs a title` };
  if (o.after !== undefined && (!Array.isArray(o.after) || o.after.length > TODO_AFTER || o.after.some((x) => typeof x !== "string"))) return { refuse: `node ${o.id}: after is a list of at most ${TODO_AFTER} ids` };
  if (o.state !== undefined && !TODO_STATES.includes(o.state as TodoState)) return { refuse: `node ${o.id}: state is one of ${TODO_STATES.join(", ")}` };
  const by = byOf(o.by, `node ${o.id}`);
  if ("refuse" in by) return by;
  const job = jobNameOf(o.job, `node ${o.id}`);
  if ("refuse" in job) return job;
  const after = [...new Set((o.after as string[] | undefined) ?? [])];
  const state = (o.state as TodoState | undefined) ?? "open";
  return { ...(job.name ? { job: job.name } : {}), node: { id: o.id, title: stepText(o.title, TODO_TITLE), state, ...(after.length ? { after } : {}), ...(by.by ? { by: by.by } : {}), ...(by.by || state === "doing" ? { since: now } : {}), ...(state === "done" ? { doneAt: now } : {}), ...(state === "doing" ? { startedAt: now } : {}), history: [{ at: now, state }] } };
}

/** The first circle among the nodes' `after`, as a path ("a -> b -> a"), or undefined. */
function cycleOf(nodes: readonly TodoNode[]): string | undefined {
  const after = new Map(nodes.map((n) => [n.id, n.after ?? []]));
  const mark = new Map<string, 1 | 2>();
  const path: string[] = [];
  const visit = (id: string): string | undefined => {
    if (mark.get(id) === 2) return undefined;
    if (mark.get(id) === 1) return [...path.slice(path.indexOf(id)), id].join(" -> ");
    mark.set(id, 1); path.push(id);
    for (const d of after.get(id) ?? []) { if (!after.has(d)) continue; const c = visit(d); if (c) return c; }
    path.pop(); mark.set(id, 2);
    return undefined;
  };
  for (const n of nodes) { const c = visit(n.id); if (c) return c; }
  return undefined;
}

/** A node to change (its lists copied: the one given stays as it is). */
const copyNode = (n: TodoNode): TodoNode => ({
  ...n, ...(n.after ? { after: [...n.after] } : {}), ...(n.by ? { by: { ...n.by } as TodoBy } : {}),
  ...(n.history ? { history: n.history.map((s) => ({ ...s })) } : {}), ...(n.notes ? { notes: n.notes.map((s) => ({ ...s })) } : {}), ...(n.decisions ? { decisions: n.decisions.map((s) => ({ ...s })) } : {}),
});

/** (Stage 12.2b, D622) What a person's redo did: the plan with the node reopened, or why not (nothing changes). */
export type TodoReopen = { nodes: TodoNode[]; node: TodoNode; to: "doing" | "open" } | { refuse: "no_plan" | "no_node" | "not_ended" };
/**
 * A person's redo (the feedback route only; D598: the agent's call never reopens by itself): a done or dropped node
 * opens again, mine as doing (its turn: the person's message asks for the work), one handed to someone as open (it
 * follows its owner again). Its `since` is now (a report from before is not about the redo), its doneAt goes, its
 * history gets the step `by: "feedback"`; its note, decisions and startedAt stay. Another state: "not_ended".
 */
export function todoReopen(was: readonly TodoNode[] | undefined, id: string, now: number): TodoReopen {
  if (!was?.length) return { refuse: "no_plan" };
  const nodes = was.map(copyNode);
  const n = nodes.find((x) => x.id === id);
  if (!n) return { refuse: "no_node" };
  if (n.state !== "done" && n.state !== "dropped") return { refuse: "not_ended" };
  const to = todoMine(n) ? "doing" : "open";
  delete n.doneAt;
  n.since = now;
  stepTo(n, to, now, "feedback");
  n.state = to;
  return { nodes, node: n, to };
}
/**
 * todoReopen on a session's ProgressDoc (the draft of the caller's commit): its plan and time written when it reopens.
 * After the commit the caller syncs the list row and pushes, as the tool does (src/agent.ts: the todo tool's `changed`).
 */
export function reopenTodo(doc: ProgressLists, id: string, now: number): TodoReopen {
  const r = todoReopen(doc.todo?.nodes, id, now);
  if ("refuse" in r) return r;
  // (Stage 12.3a, D625: its job is open again, endedAt gone)
  doc.todo = todoPlanOf(r.nodes, now, settleJobs(r.nodes, (doc.todo?.jobs ?? []).map(copyJob), now));
  delete doc.tool;
  doc.at = now;
  return { nodes: JSON.parse(JSON.stringify(r.nodes)), node: JSON.parse(JSON.stringify(r.node)), to: r.to };
}

const sameNode = (a: TodoNode, b: TodoNode) => a.title === b.title && (a.job ?? "") === (b.job ?? "") && JSON.stringify(a.after ?? []) === JSON.stringify(b.after ?? []) && JSON.stringify(a.by ?? null) === JSON.stringify(b.by ?? null);

/** (Stage 12.3a, D625) A job a call changed: its id and name, made by this call (`new`), archived by it (`archived`). */
export type TodoJobTouch = { id: string; name: string; new?: true; archived?: true };
export type TodoCall = { nodes: TodoNode[] | null; warn: string[]; handed?: string[]; jobs?: TodoJob[]; touched?: TodoJobTouch[] };

/**
 * What a call does to the plan (`was`: its nodes, or nodes and jobs): the new nodes (null: removed), the soft warnings
 * (a node marked done before one it waits for), or why it is refused (nothing changes). `now` stamps `since` and
 * `doneAt`. (Stage 12.3a, D625) Jobs: a node's `job` is a name (the same name, blanks and case aside, is the same job;
 * a new one is made with `from`, the entry that opened the turn); set replaces only the jobs its nodes name (the
 * unnamed nodes are one of them: a plan without jobs is replaced whole, as before; set [] removes the plan); job
 * {id: name} moves a node; after stays within a job; a job left without nodes goes; past TODO_NODES the oldest ended
 * job is archived (its nodes emptied, its numbers kept), past TODO_JOBS the oldest archived (then ended) job goes.
 */
export function applyTodoCall(was: readonly TodoNode[] | { nodes?: readonly TodoNode[]; jobs?: readonly TodoJob[] } | undefined, args: unknown, now: number, from?: string): TodoCall | { refuse: string } {
  const a = args && typeof args === "object" && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
  const wasNodes = Array.isArray(was) ? was as readonly TodoNode[] : (was as { nodes?: readonly TodoNode[] } | undefined)?.nodes;
  let nodes: TodoNode[] | undefined = wasNodes?.length ? wasNodes.map(copyNode) : undefined;
  let jobs: TodoJob[] = (Array.isArray(was) ? [] : (was as { jobs?: readonly TodoJob[] } | undefined)?.jobs ?? []).map(copyJob);
  const touched = new Set<string>(), made = new Set<string>();
  /** A job's id by its name (blanks and case aside), made when new; one archived takes nodes again. */
  const jobOf = (name: string): string => {
    const k = name.toLowerCase();
    let j = jobs.find((x) => x.name.toLowerCase() === k);
    if (!j) {
      j = { id: `j${1 + Math.max(0, ...jobs.map((x) => Number(x.id.slice(1)) || 0))}`, name, at: now, ...(from ? { from } : {}) };
      jobs.push(j); made.add(j.id);
    } else if (j.archived) { delete j.archived; delete j.endedAt; }
    touched.add(j.id);
    return j.id;
  };
  const touch = (n: TodoNode) => { if (n.job) touched.add(n.job); };
  /** The nodes marked by this call, with the mark (for the refusal of a second one). */
  const marked = new Map<string, string>();
  const warn: string[] = [];
  // (Stage 12.0f, D614) doing on a node handed to someone: its live state follows its owner, so it stays as it is
  const handed: string[] = [];
  const find = (id: unknown, what: string): TodoNode | { refuse: string } => {
    if (!nodes?.length) return { refuse: "there is no plan yet: call with set first" };
    const n = typeof id === "string" ? nodes.find((x) => x.id === id) : undefined;
    // (Stage 12.6b, D650) a failure of the plan's state: the ids it has (at most 15), and how to see it all
    const all = nodes ?? [];
    const ids = all.slice(0, 15).map((x) => x.id).join(", ") + (all.length > 15 ? ", …" : "");
    return n ?? { refuse: `${what}: ${shown(id)} is not a node of the plan (its nodes: ${ids}; {} shows the plan)` };
  };
  for (const key of Object.keys(a)) {
    const v = a[key];
    if (v === undefined) continue;
    if (key === "set" || key === "add") {
      if (!Array.isArray(v) || v.length > TODO_NODES) return { refuse: `${key} must be a list of at most ${TODO_NODES} nodes` };
      const got: TodoNode[] = [];
      for (const [i, x] of v.entries()) {
        const r = nodeOf(x, `${key} node ${i + 1}`, now);
        if ("refuse" in r) return r;
        if (got.some((g) => g.id === r.node.id)) return { refuse: `node ${r.node.id} is given twice` };
        if (r.job) r.node.job = jobOf(r.job);
        got.push(r.node);
      }
      if (key === "set") {
        // (Stage 12.2b) a node that keeps its id keeps what happened to it
        for (const n of got) { const old = nodes?.find((x) => x.id === n.id); if (old) { keepRecord(n, old, now); touch(old); } }
        // (Stage 12.3a, D625) only the jobs it names (the unnamed nodes one of them) and the ids it gives; [] the whole plan
        const named = new Set(got.map((n) => n.job ?? "")), given = new Set(got.map((n) => n.id));
        if (!got.length) jobs = [];
        nodes = [...(got.length ? (nodes ?? []).filter((n) => !named.has(n.job ?? "") && !given.has(n.id)) : []), ...got]; marked.clear(); continue;
      }
      nodes ??= [];
      for (const n of got) {
        const old = nodes.find((x) => x.id === n.id);
        if (old) { if (!sameNode(old, n)) return { refuse: `node ${n.id} is already in the plan with other content: use by, note or a mark, or set the plan again` }; continue; }
        nodes.push(n);
      }
    } else if ((MARKS as readonly string[]).includes(key)) {
      if (!Array.isArray(v)) return { refuse: `${key} is a list of node ids` };
      for (const id of v) {
        const n = find(id, key);
        if ("refuse" in n) return n;
        if (marked.has(n.id)) return { refuse: `node ${n.id} is marked twice (${marked.get(n.id)} and ${key}): name it in one of them` };
        marked.set(n.id, key);
        touch(n);
        const state = MARK_STATE[key as (typeof MARKS)[number]];
        if (state === "doing" && !todoMine(n)) { handed.push(n.id); continue; }
        if (state === "doing" && n.state !== "doing") n.since = now;
        if (state === "done") n.doneAt = n.state === "done" ? n.doneAt ?? now : now; else delete n.doneAt;
        if (n.state !== state) stepTo(n, state, now);
        n.state = state;
      }
    } else if (key === "by" || key === "note" || key === "decision" || key === "job") {
      if (!v || typeof v !== "object" || Array.isArray(v)) return { refuse: `${key} is {id: ${key === "by" ? "owner" : key === "job" ? "name" : "text"}}` };
      for (const [id, x] of Object.entries(v as Record<string, unknown>)) {
        const n = find(id, key);
        if ("refuse" in n) return n;
        touch(n);
        if (key === "job") {
          // (Stage 12.3a, D625) moved to the job of that name (made when new); "" or null: to no job
          const j = jobNameOf(x, `node ${n.id}`);
          if ("refuse" in j) return j;
          if (j.name) n.job = jobOf(j.name); else delete n.job;
        } else if (key === "by") {
          const b = byOf(x, `node ${n.id}`);
          if ("refuse" in b) return b;
          if (JSON.stringify(b.by ?? null) !== JSON.stringify(n.by ?? null)) { if (b.by) n.by = b.by; else delete n.by; n.since = now; }
        } else if (key === "decision") {
          if (typeof x !== "string") return { refuse: `the decision on ${n.id} must be text` };
          const t = stepText(x, TODO_DECISION);
          // (the same line as the last one again: a replayed call, not added)
          if (t && n.decisions?.at(-1)?.text !== t) n.decisions = newest([...(n.decisions ?? []), { at: now, text: t }], TODO_DECISIONS);
        } else {
          if (typeof x !== "string") return { refuse: `the note of ${n.id} must be text` };
          noteTo(n, stepText(x, TODO_NOTE), now);
        }
      }
    }
    // (other keys: left alone, as a schema's extra properties)
  }
  if (!nodes) return { refuse: "there is no plan yet: call with set first" };
  if (!nodes.length) return { nodes: null, warn };
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) for (const d of n.after ?? []) {
    if (d === n.id) return { refuse: `node ${n.id} waits for itself` };
    const w = byId.get(d);
    if (!w) return { refuse: `node ${n.id} waits for ${shown(d)}, which is not a node: add it in the same call, or take it out of after` };
    if ((w.job ?? "") !== (n.job ?? "")) {
      const name = jobs.find((j) => j.id === w.job)?.name;
      return { refuse: `node ${n.id} waits for ${d} of another job: after stays within a job: give ${n.id} the job of ${d} (${name === undefined ? "none" : JSON.stringify(name)}), or take ${d} out of its after` };
    }
  }
  const cycle = cycleOf(nodes);
  if (cycle) return { refuse: `the nodes wait for each other in a circle: ${cycle}` };
  jobs = settleJobs(nodes, jobs, now);
  // (Stage 12.3a, D625) the limits: past TODO_NODES the oldest ended job is archived (nothing waits across jobs), past
  // TODO_JOBS the oldest archived job goes, else the oldest ended one with its nodes
  const ended = () => jobs.filter((j) => j.endedAt !== undefined).sort((x, y) => x.endedAt! - y.endedAt!);
  const archived = new Set<string>();
  while (nodes.length > TODO_NODES) {
    const j = ended().find((x) => !x.archived);
    if (!j) break;
    const c = todoCount(nodes.filter((n) => n.job === j.id));
    j.archived = { done: c.done, total: c.total };
    nodes = nodes.filter((n) => n.job !== j.id);
    archived.add(j.id);
  }
  if (nodes.length > TODO_NODES) return { refuse: `a plan holds at most ${TODO_NODES} nodes (no ended job is left to archive): mark finished nodes done or drop them — a job whose nodes all ended is archived and frees its nodes` };
  while (jobs.length > TODO_JOBS) {
    const e = ended(), j = e.find((x) => x.archived) ?? e[0];
    if (!j) return { refuse: `a plan holds at most ${TODO_JOBS} jobs: finish or drop the nodes of one` };
    jobs = jobs.filter((x) => x !== j);
    nodes = nodes.filter((n) => n.job !== j.id);
  }
  if (!nodes.length) return { nodes: null, warn };
  for (const n of nodes) if (marked.has(n.id) && n.state === "done") {
    const before = (n.after ?? []).filter((d) => { const s = nodes!.find((x) => x.id === d)!.state; return s !== "done" && s !== "dropped"; });
    if (before.length) warn.push(`${n.id} done before ${before.join(", ")}`);
  }
  // (one handed back to me later in the call, by: its doing was left out; the parent marks it again)
  const still = handed.filter((id) => nodes!.some((n) => n.id === id && !todoMine(n)));
  const touches: TodoJobTouch[] = jobs.filter((j) => touched.has(j.id) || archived.has(j.id))
    .map((j) => ({ id: j.id, name: j.name, ...(made.has(j.id) ? { new: true as const } : {}), ...(archived.has(j.id) ? { archived: true as const } : {}) }));
  return { nodes, warn, ...(still.length ? { handed: still } : {}), ...(jobs.length ? { jobs } : {}), ...(touches.length ? { touched: touches } : {}) };
}

/**
 * The tool's short answer: the numbers, the next node of mine, how many are with others; no list (the user sees it).
 * With none of mine ready (Stage 12.0f, D614): my next one and what it waits for (whose, when it is someone else's);
 * `handed`: the nodes a doing mark left as they are (handed to someone: they follow their owner).
 */
export function todoReply(all: readonly TodoNode[] | undefined, warn: readonly string[] = [], handed: readonly string[] = [], touched: readonly TodoJobTouch[] = [], jobs?: readonly TodoJob[]): string {
  if (!all?.length) return "Plan cleared.";
  const nodes = openOf(all, jobs);
  const c = todoCount(nodes);
  const others = nodes.filter((n) => !todoMine(n) && (n.state === "open" || n.state === "doing")).length;
  const mine = todoNow(nodes, {});
  const parts = [`Plan ${c.done}/${c.total}${others ? ` (${others} with others)` : ""}${c.blocked ? `, ${c.blocked} blocked` : ""}.`];
  parts.push(mine && mine.live !== "delegated" ? `Next for you: ${mine.id} "${mine.title}".` : c.done === c.total ? "Every node is done." : "None of yours is ready.");
  if (!mine && c.done < c.total) {
    const next = todoOrder(nodes).find((n) => todoMine(n) && n.state === "open");
    const waits = (next?.after ?? []).map((id) => nodes.find((x) => x.id === id)).filter((x): x is TodoNode => !!x && x.state !== "done" && x.state !== "dropped");
    if (next && waits.length) parts.push(`Next of yours: ${next.id} — waits for ${waits.map((x) => { const by = todoByName(x.by); return by ? `${x.id} (${by})` : x.id; }).join(", ")}.`);
  }
  for (const [by, ids] of handedBy(nodes, handed)) {
    const one = ids.length === 1;
    parts.push(`${ids.join(", ")} ${one ? "is" : "are"} handed to ${by}: ${one ? "its" : "their"} state follows it; mark ${one ? "it" : "them"} done after you check the report.`);
  }
  // (Stage 12.3a, D625) the jobs this call made, and those the node limit archived
  const said = (list: TodoJobTouch[]) => list.map((t) => `"${t.name}"`).join(", ");
  const made = touched.filter((t) => t.new), gone = touched.filter((t) => t.archived);
  if (made.length) parts.push(`New job${made.length > 1 ? "s" : ""} ${said(made)}.`);
  if (gone.length) parts.push(`Ended job${gone.length > 1 ? "s" : ""} ${said(gone)} archived (the plan's ${TODO_NODES}-node limit).`);
  if (warn.length) parts.push(`Note: ${warn.join("; ")}.`);
  return parts.join(" ");
}

/** The handed ids by their owner's name, in the order first named. */
function handedBy(nodes: readonly TodoNode[], handed: readonly string[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const id of handed) {
    const by = todoByName(nodes.find((n) => n.id === id)?.by);
    if (by) out.set(by, [...(out.get(by) ?? []), id]);
  }
  return out;
}

/**
 * (Stage 12.3k, D628) The nodes the answers and the card count: the open jobs' (todoCounted), or every node once all
 * ended ("Every node is done." as before: a plan with named jobs is no longer cleared, so it can be one).
 */
function openOf(nodes: readonly TodoNode[], jobs: readonly TodoJob[] | undefined): readonly TodoNode[] {
  const open = todoCounted(nodes, jobs);
  return open.length ? open : nodes;
}

/**
 * todo({}): the plan, one line a node in column order (id, state, title, owner, what it waits for, note). (Stage 12.3k,
 * D628) An ended job is its head line alone (its name and numbers): it stays in the plan, its nodes not listed again.
 */
export function todoList(nodes: readonly TodoNode[] | undefined, jobs?: readonly TodoJob[]): string {
  if (!nodes?.length) return "There is no plan: set one with todo {set: [{id, title, job, after?, by?}]}.";
  const c = todoCount(openOf(nodes, jobs));
  const line = (n: TodoNode) => {
    const by = todoByName(n.by), kind = !n.by || "me" in n.by ? "" : "subagent" in n.by ? "subagent" : "team" in n.by ? "team member" : "workflow";
    return `- ${n.id} [${n.state}] "${n.title}"${by ? ` by ${kind} ${by}` : ""}${n.after?.length ? ` after ${n.after.join(", ")}` : ""}${n.note ? ` — ${n.note}` : ""}`;
  };
  const views = todoJobs({ nodes, ...(jobs ? { jobs } : {}) });
  if (!views.length) return [`Plan ${c.done}/${c.total}:`, ...todoOrder(nodes).map(line)].join("\n");
  // (Stage 12.3a, D625) under each job's head (the unnamed nodes first); an archived job is its head alone
  const known = new Set(views.map((v) => v.id));
  const out = [`Plan ${c.done}/${c.total}, ${views.length} jobs:`];
  for (const v of views) {
    const ended = v.archived || v.state === "done";
    out.push(`${v.id ? `Job "${v.name}"` : "No job"} ${v.done}/${v.total}${v.archived ? " (ended; its nodes archived)" : v.state === "done" ? " (ended)" : ""}${ended ? "" : ":"}`);
    if (!ended) out.push(...todoOrder(nodes.filter((n) => (v.id ? n.job === v.id : !n.job || !known.has(n.job)))).map(line));
  }
  return out.join("\n");
}

/** A plan's card numbers (the tool card's line, as the progress tool's: {done, total, blocked?, now?}), or null for none. */
export function todoCardOf(all: readonly TodoNode[] | undefined, jobs?: readonly TodoJob[]): { done: number; total: number; blocked?: number; now?: string } | null {
  if (!all?.length) return null;
  const nodes = openOf(all, jobs);
  const c = todoCount(nodes);
  if (!(c.total > 0)) return null;
  const now = todoNow(nodes);
  return { done: c.done, total: c.total, ...(c.blocked ? { blocked: c.blocked } : {}), ...(now ? { now: stepText(now.title, CARD_NOW) } : {}) };
}
/** (Stage 12.3a, D625) A todo card's jobs: those the call changed, each with its numbers (the conversation's chips, the card's line). */
export type TodoCardJob = TodoJobTouch & { done: number; total: number };
export function todoCardJobs(nodes: readonly TodoNode[] | undefined, jobs: readonly TodoJob[] | undefined, touched: readonly TodoJobTouch[] | undefined): TodoCardJob[] | undefined {
  if (!touched?.length) return undefined;
  const views = new Map(todoJobs({ nodes: nodes ?? [], ...(jobs ? { jobs } : {}) }).map((v) => [v.id, v]));
  const out = touched.flatMap((t) => { const v = views.get(t.id); return v ? [{ ...t, done: v.done, total: v.total }] : []; });
  return out.length ? out : undefined;
}

/** (Stage 12.3a, D625) Whether a call names a job (a node's job, or the job key). */
const namesJob = (args: any): boolean => !!args && typeof args === "object" && (args.job !== undefined
  || ["set", "add"].some((k) => Array.isArray(args[k]) && args[k].some((n: any) => typeof n?.job === "string" && n.job.trim())));
/**
 * (Stage 12.3a, D625) The entry that opened the turn, as a string: the run's first placed input's transcript entry (a
 * person's message, a schedule's, a child's report; a steer goes into the run after it), read in the call's commit.
 */
async function turnInput(tx: any, cid: number): Promise<string | undefined> {
  const first = (await tx.doc(LiveDoc, cid))?.run?.inputs?.[0];
  const entry = first === undefined ? undefined : (await tx.submission(first))?.entry;
  return entry === undefined || entry === null ? undefined : String(entry);
}

export type TodoToolDeps = {
  /** The session's meta in the call's commit (SessionMeta), to leave out PiP and what is not a session. */
  meta: unknown;
  now?: () => number;
  /** The tool changed a session's plan (the server syncs the row's numbers and pushes). */
  changed: (conversationId: string) => void;
};
export function createTodoTool(deps: TodoToolDeps) {
  const text = (t: string, more: Record<string, unknown> = {}) => ({ output: [{ type: "text" as const, text: t }], ...more });
  return defineTool({
    name: TODO_TOOL,
    description: DESCRIPTION,
    parameters: Type.Object({
      set: Type.Optional(Type.Array(NodeArg)),
      add: Type.Optional(Type.Array(NodeArg)),
      doing: Ids, done: Ids, blocked: Ids, open: Ids, drop: Ids,
      by: Type.Optional({ type: "object", additionalProperties: ByArg }),
      note: Type.Optional({ type: "object", additionalProperties: Type.String() }),
      decision: Type.Optional({ type: "object", additionalProperties: Type.String() }),
      job: Type.Optional({ type: "object", additionalProperties: Type.String() }),
    }),
    replay: "safe",
    execute: async (args: any, api: any, context: any) => {
      const cid = Number(api.conversationId);
      const now = (deps.now ?? Date.now)();
      const list = !args || typeof args !== "object" || !Object.values(args).some((v) => v !== undefined);
      const r: { refuse?: string; nodes?: TodoNode[] | null; jobs?: TodoJob[]; touched?: TodoJobTouch[]; warn?: string[]; handed?: string[]; session?: boolean; changed?: boolean } = await api.commit(async (tx: any) => {
        const m = await tx.doc(deps.meta, cid);
        if (!m?.createdAt || m.deletedAt || m.pip) return { session: false };
        const d = await tx.doc(ProgressDoc, cid);
        const was: TodoNode[] | undefined = d.todo?.nodes;
        // (the commit's answer: plain values only, never a draft: docs/coding-rules.md §4)
        if (list) return { nodes: was ? JSON.parse(JSON.stringify(was)) : null, ...(d.todo?.jobs ? { jobs: JSON.parse(JSON.stringify(d.todo.jobs)) } : {}) };
        // (Stage 12.3a, D625) a call that names a job: the entry that opened the turn, for a job it makes
        const from = namesJob(args) ? await turnInput(tx, cid).catch(() => undefined) : undefined;
        const got = applyTodoCall({ nodes: was ?? [], jobs: d.todo?.jobs ?? [] }, args, now, from);
        if ("refuse" in got) return { refuse: got.refuse };
        if (!got.nodes) {
          const had = !!d.todo || !!d.tool;
          delete d.todo; delete d.tool;
          if (had) d.at = now;
          return { nodes: null, changed: had };
        }
        const plan = todoPlanOf(got.nodes, now, got.jobs);
        // (Stage 12.3a: a job's endedAt alone — a reopen's, then the same call again — is not in the key)
        const changed = d.todo?.key !== plan.key || !!d.tool || JSON.stringify(d.todo?.jobs ?? []) !== JSON.stringify(plan.jobs ?? []);
        if (changed) { d.todo = plan; delete d.tool; d.at = now; }
        return { ...JSON.parse(JSON.stringify({ nodes: got.nodes, jobs: got.jobs, touched: got.touched })), warn: got.warn, ...(got.handed ? { handed: [...got.handed] } : {}), changed };
      }, context);
      if (r.session === false) return text("There is no session plan to keep.", { isError: true });
      if (r.refuse) return text(`Plan not changed: ${r.refuse}.`, { isError: true });
      if (r.changed) deps.changed(String(cid));
      const nodes = r.nodes ?? undefined;
      const jobs = list ? undefined : todoCardJobs(nodes, r.jobs, r.touched);
      return text(list ? todoList(nodes, r.jobs) : todoReply(nodes, r.warn, r.handed, r.touched, r.jobs), { details: { progress: todoCardOf(nodes, r.jobs), todo: true, ...(jobs ? { jobs } : {}) } });
    },
  });
}
