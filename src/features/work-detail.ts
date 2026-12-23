/**
 * The Work map's detail route (Stage 12.2c, D622; .wt/notes/12.2/map-design.md §3.4, §4.4; the shapes in
 * src/work-detail.ts): GET /api/sessions/<parent>/work/<key>[?since=<cursor>] -> 200 WorkDetail.
 *
 * Only from the parent's path: the key names a node of its todo plan (`todo:<id>`), a node of one of its workflow runs
 * (`wf:<run>:<node>`) or one of its linked sessions (`agent:<subagent|team>:<sessionId>`), and the session read is the
 * one the parent's own documents name (ProgressDoc, SubagentsDoc, TeamDoc, WorkflowDoc) — never one the request names
 * that the parent does not have: 404 work_gone. A todo node handed to someone reads its owner's session (the child, the
 * team member, the workflow node's); my own node reads the parent's entries in the node's span (its first doing to its
 * done, src/shared/todo.ts startedAt / doneAt; nothing before it started).
 *
 * The entries are read once per span and kept in this process's memory (per harness, WORK_KEEP spans, the least
 * recently read go first): the first read goes back from the newest to the span's start, at most WORK_SCAN entries
 * (`more`: it stopped there); later reads take only the entries after the newest one read, so a request with `since` and
 * one without cost the same. `since` only filters the timeline: calls made or answered after that entry.
 * 400 bad_work_since: `since` is not an entry id. Reads only; every text display-masked and cut.
 */
import { context, type Agent } from "../agent.ts";
import { argLine, clip } from "../live-now.ts";
import { maskingOn } from "../mask.ts";
import { ProgressDoc } from "../progress.ts";
import { Refusal, refusalReply, refuse } from "../refusal.ts";
import type { TodoNode } from "../shared/todo.ts";
import { SubagentsDoc, type ChildRecord } from "../subagents.ts";
import { TeamDoc, type TeamMember } from "../teams.ts";
import { callFact, parseWorkKey, resultFact, resultText, workKeyText, WORK_ANSWERS, WORK_ASKED, WORK_COMMITS, WORK_FILES, WORK_KEY_SUB, WORK_SCAN, WORK_TEXT, WORK_TIMELINE, workText, type CallFact, type WorkCall, type WorkCommit, type WorkDecision, type WorkDetail, type WorkFile, type WorkKey, type WorkOwner, type WorkTests } from "../work-detail.ts";
import { WorkflowDefsDoc, WorkflowDoc, type WorkflowRun } from "../workflows.ts";
import type { Json, SessionRouteFn } from "./route.ts";

export type WorkDetailRouteDeps = { sessionRoute: SessionRouteFn; json: Json; agent: Agent };

/** How many spans' reads are kept per harness. */
const WORK_KEEP = 64;
/** How many calls waiting for their results are remembered (a result after them counts no fact). */
const WORK_PENDING = 400;
const PAGE = 200;

/** What the parent's documents say about a key: who, which session and span, what it was given, its decisions. */
type Target = {
  owner: WorkOwner; sessionId?: string; state?: string; asked?: { text: string; at?: number }; decisions: WorkDecision[];
  /** The span read (my own node's; 0 and none: the whole session) and the kind its answers count as (none: not kept). */
  from: number; to?: number; answers?: "report" | "output";
};
type Kept = WorkCall & { upd: number };
type Scan = {
  from: number; to?: number; answers?: "report" | "output";
  read: boolean; newest: number; more?: true;
  timeline: Kept[]; count: number;
  pending: Map<string, { name: string; fact?: CallFact; kept: Kept }>;
  files: Map<string, WorkFile>; commits: WorkCommit[]; tests?: WorkTests; said: WorkDecision[];
};

const own = <T>(o: Record<string, T> | undefined, k: string): T | undefined => (o && Object.hasOwn(o, k) ? o[k] : undefined);
const time = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) && v > 0 ? v : undefined);

/** A todo node's own lines: its decisions, its notes before, its note now. */
function nodeLines(n: TodoNode): WorkDecision[] {
  const out: WorkDecision[] = [];
  for (const d of n.decisions ?? []) out.push({ kind: "decision", text: workText(d.text, WORK_TEXT), ...(time(d.at) ? { at: d.at } : {}) });
  for (const d of n.notes ?? []) out.push({ kind: "note", text: workText(d.text, WORK_TEXT), ...(time(d.at) ? { at: d.at } : {}) });
  if (n.note) out.push({ kind: "note", text: workText(n.note, WORK_TEXT), ...(time(n.noteAt) ? { at: n.noteAt } : {}) });
  return out;
}
const childTarget = (owner: WorkOwner, r: ChildRecord | TeamMember): Omit<Target, "decisions"> => ({
  owner, sessionId: String(Number(r.sessionId)), from: 0, answers: "report",
  ...(typeof r.asked === "string" && r.asked.trim() ? { asked: { text: workText(r.asked, WORK_ASKED), ...(time(r.askedAt) ? { at: r.askedAt } : {}) } } : {}),
});

/** The workflow node `nid` of run `rid` (its session, state, brief), or undefined when the run has no such node. */
async function wfTarget(agent: Agent, conv: any, rid: string, nid: string | undefined, owner: WorkOwner, run?: WorkflowRun): Promise<Omit<Target, "decisions"> | undefined> {
  run ??= own((await agent.harness.snapshot(WorkflowDoc, conv.id, context).catch(() => undefined))?.runs, rid);
  if (!run) return undefined;
  if (nid === undefined) return { owner, state: run.status, from: 0 }; // (the run as a whole: no one session)
  const n = own(run.nodes, nid);
  if (!n) return undefined;
  const defs: any = await agent.harness.snapshot(WorkflowDefsDoc, conv.id, context).catch(() => undefined);
  const brief = (own<any>(defs?.runs, rid)?.def?.nodes as any[] | undefined)?.find((d) => d?.id === nid)?.brief;
  return {
    owner, state: n.state, from: 0, answers: "output", ...(n.sessionId ? { sessionId: String(Number(n.sessionId)) } : {}),
    ...(typeof brief === "string" && brief.trim() ? { asked: { text: workText(brief, WORK_ASKED), ...(time(n.startedAt) ? { at: n.startedAt } : {}) } } : {}),
  };
}

/** The target of `key` in the parent `conv`'s documents, or undefined (not there: 404). */
export async function workTarget(agent: Agent, conv: any, key: WorkKey): Promise<Target | undefined> {
  const snap = (doc: any) => agent.harness.snapshot(doc, conv.id, context).catch(() => undefined) as Promise<any>;
  if ("agent" in key) {
    if (key.agent === "subagent") {
      const hit = Object.entries((await snap(SubagentsDoc))?.agents ?? {}).find(([, r]: [string, any]) => String(Number(r?.sessionId)) === key.sessionId) as [string, ChildRecord] | undefined;
      return hit ? { ...childTarget({ subagent: hit[0] }, hit[1]), decisions: [] } : undefined;
    }
    const hit = Object.entries((await snap(TeamDoc))?.members ?? {}).find(([, r]: [string, any]) => String(Number(r?.sessionId)) === key.sessionId) as [string, TeamMember] | undefined;
    return hit ? { ...childTarget({ team: hit[0] }, hit[1]), decisions: [] } : undefined;
  }
  if ("wf" in key) {
    const t = await wfTarget(agent, conv, key.wf, key.node, { workflow: key.wf, run: key.wf, node: key.node });
    return t && { ...t, decisions: [] };
  }
  const nodes: TodoNode[] = (await snap(ProgressDoc))?.todo?.nodes ?? [];
  const n = nodes.find((x) => x?.id === key.todo);
  if (!n) return undefined;
  const decisions = nodeLines(n);
  const by: any = n.by;
  if (!by || "me" in by) {
    // my own node: the parent's entries from its first doing (none before it started) to its end
    const doing = n.history?.find((s) => s.state === "doing")?.at;
    const from = time(n.startedAt) ?? time(doing);
    const ended = n.state === "done" || n.state === "dropped";
    const to = ended ? time(n.doneAt) ?? time(n.history?.[n.history.length - 1]?.at) : undefined;
    return { owner: { me: true }, state: n.state, decisions, from: from ?? 0, ...(to !== undefined ? { to } : {}), ...(from !== undefined ? { sessionId: String(Number(conv.id)) } : {}) };
  }
  const base = { state: n.state, decisions, from: 0 };
  if ("subagent" in by || "team" in by) {
    const name = String(by.subagent ?? by.team);
    const r = "subagent" in by ? own<ChildRecord>((await snap(SubagentsDoc))?.agents, name) : own<TeamMember>((await snap(TeamDoc))?.members, name);
    const owner: WorkOwner = "subagent" in by ? { subagent: name } : { team: name };
    return r ? { ...childTarget(owner, r), ...base } : { owner, ...base }; // (not handed out yet: its plan's lines only)
  }
  // a workflow run by name (the newest of that name) or id, and its node when the plan names one
  const runs: Record<string, WorkflowRun> = (await snap(WorkflowDoc))?.runs ?? {};
  const num = (id: string) => Number(/(\d+)$/.exec(id)?.[1] ?? 0);
  const named = Object.keys(runs).filter((rid) => runs[rid]!.name === by.workflow).sort((a, b) => num(a) - num(b));
  const rid = named.length ? named[named.length - 1]! : own(runs, String(by.workflow)) ? String(by.workflow) : undefined;
  const owner: WorkOwner = { workflow: String(by.workflow), ...(rid ? { run: rid } : {}), ...(typeof by.node === "string" ? { node: by.node } : {}) };
  const t = rid ? await wfTarget(agent, conv, rid, typeof by.node === "string" ? by.node : undefined, owner, runs[rid]) : undefined;
  return t ? { ...t, ...base, state: n.state } : { owner, ...base };
}

/** One entry into a span's read (entries come in rising ids; one at or before the newest read is skipped). */
function apply(s: Scan, e: any): void {
  const eid = Number(e?.id);
  if (!Number.isSafeInteger(eid) || eid <= s.newest) return;
  s.newest = eid;
  const m = Array.isArray(e.model) ? e.model[0] : undefined;
  if (!m) return;
  const at = time(m.timestamp);
  if (at !== undefined && (at < s.from || (s.to !== undefined && at > s.to))) return;
  if (m.role === "assistant") {
    let calls = 0;
    for (const p of Array.isArray(m.content) ? m.content : []) {
      if (p?.type !== "toolCall" || typeof p.id !== "string") continue;
      calls++;
      s.count++;
      const name = String(p.name ?? "");
      const fact = callFact(name, p.arguments);
      const arg = argLine(p.arguments);
      const k: Kept = { id: p.id, entry: eid, ...(at ? { at } : {}), tool: clip(name, 60), ...(arg ? { arg } : {}), state: "running", ...(fact?.file ? { file: fact.file } : {}), upd: eid };
      s.timeline.push(k);
      if (s.timeline.length > WORK_TIMELINE) s.timeline.splice(0, s.timeline.length - WORK_TIMELINE);
      s.pending.set(p.id, { name, ...(fact ? { fact } : {}), kept: k });
      if (s.pending.size > WORK_PENDING) s.pending.delete(s.pending.keys().next().value!);
    }
    // an answer with no calls ends a run: a linked session's report (a workflow node's output)
    const text = (Array.isArray(m.content) ? m.content : []).filter((p: any) => p?.type === "text" && typeof p.text === "string").map((p: any) => p.text).join("\n");
    if (!calls && s.answers && text.trim()) say(s, { kind: s.answers, text: workText(text, WORK_TEXT), ...(at ? { at } : {}) });
    return;
  }
  if (m.role !== "toolResult" || typeof m.toolCallId !== "string") return;
  const p = s.pending.get(m.toolCallId);
  if (!p) return;
  s.pending.delete(m.toolCallId);
  const k = p.kept;
  k.state = m.isError ? "error" : "ok";
  if (at) k.endAt = at;
  k.upd = eid;
  if (p.fact) {
    const r = resultFact(p.fact, m);
    for (const f of r.files ?? []) {
      const was = s.files.get(f.path);
      s.files.delete(f.path); // (the newest last)
      s.files.set(f.path, { path: f.path, added: (was?.added ?? 0) + f.added, removed: (was?.removed ?? 0) + f.removed });
    }
    if (r.calls) k.calls = r.calls;
    if (r.tests) { k.tests = r.tests; s.tests = { ...r.tests, ...(at ? { at } : {}), command: p.fact.test ?? "" }; }
    if (r.commit) {
      k.commit = r.commit;
      s.commits.push({ ...r.commit, ...(at ? { at } : {}) });
      if (s.commits.length > WORK_COMMITS) s.commits.splice(0, s.commits.length - WORK_COMMITS);
    }
  }
  // a person's answer on an Ask card
  if (p.name === "ask" && !m.isError) { const t = resultText(m); if (t.trim()) say(s, { kind: "answer", text: workText(t, WORK_TEXT), ...(at ? { at } : {}) }); }
}
const say = (s: Scan, d: WorkDecision) => { s.said.push(d); if (s.said.length > WORK_ANSWERS) s.said.splice(0, s.said.length - WORK_ANSWERS); };

/** Reads what is new of session `sid` into `s` (see the header): the first read back from the newest, later ones on. */
async function readScan(agent: Agent, sid: string, s: Scan): Promise<void> {
  const conv: any = await agent.harness.conversation(Number(sid) as any, context).catch(() => undefined);
  if (!conv) return;
  if (!s.read) {
    const got: any[] = [];
    let cursor: unknown, top = 0, left = false;
    for (;;) {
      const page: any = await conv.entries({ order: "descending" }, Math.min(PAGE, WORK_SCAN - got.length), cursor, context).catch(() => undefined);
      const items: any[] = page?.items ?? [];
      let before = false;
      for (const e of items) {
        top = Math.max(top, Number(e?.id) || 0);
        const ts = time(e?.model?.[0]?.timestamp);
        if (s.from > 0 && ts !== undefined && ts < s.from) { before = true; break; }
        got.push(e);
      }
      left = !before && !!page?.next && items.length > 0;
      if (!left || got.length >= WORK_SCAN) break;
      cursor = page.next;
    }
    if (left) s.more = true;
    for (const e of got.reverse()) apply(s, e);
    s.newest = Math.max(s.newest, top);
    s.read = true;
    return;
  }
  let cursor: unknown, seen = 0;
  while (seen < WORK_SCAN) {
    const page: any = await conv.entries({ minEntryId: s.newest + 1, order: "ascending" }, Math.min(PAGE, WORK_SCAN - seen), cursor, context).catch(() => undefined);
    const items: any[] = page?.items ?? [];
    for (const e of items) apply(s, e);
    seen += items.length;
    if (!page?.next || !items.length) break;
    cursor = page.next;
  }
}

const scans = new WeakMap<object, Map<string, Scan>>();
const reading = new WeakMap<object, Map<string, Promise<unknown>>>();
/** The span's read of session `sid`, brought up to date (one read at a time per span: two looks never apply an entry twice). */
async function scanOf(agent: Agent, sid: string, t: Target): Promise<Scan> {
  const harness = agent.harness as object;
  let keep = scans.get(harness);
  if (!keep) scans.set(harness, (keep = new Map()));
  let locks = reading.get(harness);
  if (!locks) reading.set(harness, (locks = new Map()));
  const k = `${sid}|${t.from}|${t.to ?? ""}|${t.answers ?? ""}|${maskingOn()}`; // (Stage 13.0i: its texts are masked as they are read)
  const before = locks.get(k);
  const mine = (async () => {
    await before?.catch(() => {});
    const s: Scan = keep.get(k) ?? { from: t.from, ...(t.to !== undefined ? { to: t.to } : {}), ...(t.answers ? { answers: t.answers } : {}), read: false, newest: 0, timeline: [], count: 0, pending: new Map(), files: new Map(), commits: [], said: [] };
    await readScan(agent, sid, s);
    keep.delete(k);
    keep.set(k, s);
    while (keep.size > WORK_KEEP) keep.delete(keep.keys().next().value!);
    return s;
  })();
  locks.set(k, mine);
  try { return await mine; } finally { if (locks.get(k) === mine) locks.delete(k); }
}

/** The detail of `key` in the parent `conv` (see the header), the timeline after entry `since`; undefined: no such key. */
export async function workDetail(agent: Agent, conv: any, key: WorkKey, since = 0): Promise<WorkDetail | undefined> {
  const t = await workTarget(agent, conv, key);
  if (!t) return undefined;
  const s = t.sessionId ? await scanOf(agent, t.sessionId, t) : undefined;
  const decisions = [...t.decisions, ...(s?.said ?? [])].map((d, i) => [d, i] as const).sort((a, b) => (a[0].at ?? 0) - (b[0].at ?? 0) || a[1] - b[1]).map(([d]) => d);
  const files = s ? [...s.files.values()] : [];
  return {
    key: workKeyText(key), owner: t.owner, ...(t.sessionId ? { sessionId: t.sessionId } : {}), ...(t.state ? { state: t.state } : {}),
    ...(t.asked ? { asked: t.asked } : {}), decisions,
    timeline: (s?.timeline ?? []).filter((c) => c.upd > since).map(({ upd: _, ...c }) => c), earlier: s ? s.count - s.timeline.length : 0,
    changes: { files: files.slice(-WORK_FILES), filesTotal: files.length, commits: s ? [...s.commits] : [], ...(s?.tests ? { tests: s.tests } : {}) },
    cursor: s?.newest ?? 0, ...(s?.more ? { more: true as const } : {}),
  };
}

export function registerWorkDetailRoutes({ sessionRoute, json, agent }: WorkDetailRouteDeps): void {
  // (Stage 12.2c, D622) a Work map card's detail, from the parent's path only (see the header)
  sessionRoute("work", { sub: WORK_KEY_SUB, subRequired: true }, async ({ req, url, conv, sub }) => {
    if (req.method !== "GET") return;
    const key = parseWorkKey(sub!)!;
    const raw = url.searchParams.get("since");
    if (raw !== null && !/^(?:0|[1-9]\d{0,15})$/.test(raw)) return json(...refusalReply(refuse(Refusal, "bad_work_since", "since is an entry id: the cursor of an earlier answer", { status: 400 }), "none"));
    const d = await workDetail(agent, conv, key, raw === null ? 0 : Number(raw));
    if (!d) return json(...refusalReply(refuse(Refusal, "work_gone", `${workKeyText(key)} is not in this session's plan, workflows or linked sessions`, { status: 404 }), "none"));
    return json(200, d);
  });
}
