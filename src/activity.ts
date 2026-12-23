// Which sessions are working, and when each last finished (Stage 2.5c): the sidebar's row status (a spinner while a
// session works, a dot for an answer that ended since this browser last looked) and the tab title / favicon. One
// observer of pi-durable's task graph (harness.watchTaskGraph, src/durable-views.ts: every live task of the store, with its conversation) for the
// whole server: a session works while one of its non-background tasks lives (its run, a manual compaction, their tool
// calls); conversations owned by a task (subagents) are not sessions and are left out. When a session leaves that set,
// the server's clock is its endedAt (adapted from pi-pocket (MIT) src/server/app.ts #endedAt): kept in this process
// only, like pocket's, so a restart forgets it (the browser's seen marks then simply have nothing new to compare).
// No per-row reads: GET /api/sessions stays one meta snapshot per row. Ids and times only; no text leaves here.

/** The parts of TaskGraph (pi-durable harness/task-graph.d.ts) read here. */
type GraphNode = { id?: unknown; conversationId: unknown; background?: boolean; conversations?: readonly unknown[] };
type Graph = { tasks?: Readonly<Record<string, GraphNode>> } | undefined;
/** A followed task graph (src/durable-views.ts taskGraphState): the hub follows a conversation view the same way. */
type GraphState = { value: Graph; subscribe(fn: () => void): (() => void) | unknown; dispose?(): void };

/** How many sessions' endedAt are kept (oldest dropped first). */
export const ENDED_KEEP = 1000;
/** How many endedAt a stream's first `sessions` event carries (the most recent; the list rows carry their own). */
export const ENDED_FIRST = 200;
/** Pushes are coalesced: a run's tool round changes the graph many times, its busy set rarely. */
export const PUSH_DELAY_MS = 100;

/** The row fields of one session: busy only while it works, endedAt once a run ended in this process; limited while
 * its run waits for a provider's limit (Stage 3.9u, src/limit-gate.ts). */
export type RowStatus = { busy?: true; startedAt?: number; diff?: Diff; endedAt?: number; seenAt?: number; limited?: true; asking?: true; failed?: string; failedAgents?: string[]; linkedBusy?: true; stalled?: number; stalledAgents?: string[] };
/** What a `sessions` event says: every working session, the endedAt of those that ended since the last one (all
 * recent ones in a stream's first event), the server's clock, and (Stage 3.9u) the sessions whose run waits for a
 * provider's limit (absent: none; every event names them all, as `busy`), and (Stage 4.1d) the sessions whose run waits
 * for the person's answer on an Ask card (src/ask.ts; absent: none); (Stage 4.1e, src/features/priority.ts) the sessions
 * whose last run failed (why, cut short) and those with failed subagents (their names), all of them in every event;
 * (Stage 4.3b, D204, src/features/priority.ts) the sessions whose linked sessions (subagents, team members), at any
 * depth, work: they wait for their reports, so they count as at work too (absent: none; every event names them all);
 * (Stage 10.9j, D546) `seen`: the run ends a device looked at (setSeen; the ones that changed, all recent ones in a
 * stream's first event; absent: none). */
export type ActivityEvent = { busy: string[]; started?: Record<string, number>; diff?: Record<string, Diff>; ended: Record<string, number>; seen?: Record<string, number>; now: number; limited?: string[]; asking?: string[]; failed?: Record<string, string>; failedAgents?: Record<string, string[]>; linkedBusy?: string[]; stalled?: Record<string, number>; stalledAgents?: Record<string, string[]>; progress?: Record<string, ProgressNumbers> };
/**
 * (Stage 5.2d, D274, src/progress.ts) A session's plan progress as the `sessions` event carries it: [done, total, blocked],
 * or 0 for none (cleared). Numbers only. Every event carries the PROGRESS_KEEP latest changes made in this process; the
 * list rows carry the stored ones (SessionMeta.progress), so a row not named keeps what it has.
 */
export type ProgressNumbers = [number, number, number] | [number, number, number, string] | 0;
/**
 * (Stage 10.0e, D468) A session's changed lines [added, removed]: the sum of its Changes view's last answer (GET
 * /changes, src/features/changes.ts). Every event carries the DIFF_KEEP latest changes made in this process (as progress);
 * the list rows carry the known ones. Numbers only. `started` (every event, while busy): when it began working.
 */
export type Diff = [number, number];
export const DIFF_KEEP = 200;
/** How many sessions' progress changes every event carries (the latest). */
export const PROGRESS_KEEP = 200;
/**
 * (Stage 5.0j, D265) A session at work the stall watch (src/features/stall-watch.ts) calls stalled: since when it made no
 * progress, and for a subagent its parent and name (the parent's row names it: stalledAgents; a team member's own row
 * is listed, so its lead's row names nobody).
 */
export type StalledSession = { id: string; since: number; parent?: string; name?: string };
/** The most subagents a parent's row names as stalled. */
export const STALLED_AGENTS = 5;
/** How many failed sessions (and sessions with failed subagents) are kept: every event carries them all. */
export const FAILED_KEEP = 200;

/** The sessions a task graph shows working: conversations with a live non-background task that no task owns. */
export function busyConversations(graph: Graph): Set<string> {
  const busy = new Set<string>(), owned = new Set<string>();
  for (const n of Object.values(graph?.tasks ?? {})) {
    for (const c of n?.conversations ?? []) owned.add(String(c));
    if (n && !n.background && n.conversationId !== undefined) busy.add(String(n.conversationId));
  }
  for (const c of owned) busy.delete(c);
  return busy;
}

/**
 * (Stage 11.2a, D565) The conversations a restart would cut off now: every one with a live non-background task, a
 * subagent's (owned) too — unlike busyConversations, which leaves those to their session's row. Background tasks are
 * durable waits (a schedule, a PR watch, a queue move) that go on after a restart.
 */
export function workingConversations(graph: Graph): Set<string> {
  const out = new Set<string>();
  for (const n of Object.values(graph?.tasks ?? {})) if (n && !n.background && n.conversationId !== undefined) out.add(String(n.conversationId));
  return out;
}

/** (Stage 10.0e) Each busy session's oldest non-background task (the graph's keys are task ids, oldest first). */
function firstTasks(graph: Graph): Map<string, unknown> {
  const busy = busyConversations(graph), out = new Map<string, unknown>();
  for (const [k, n] of Object.entries(graph?.tasks ?? {})) {
    const c = String(n?.conversationId);
    if (n && !n.background && busy.has(c) && !out.has(c)) out.set(c, n.id ?? k);
  }
  return out;
}

export class SessionActivity {
  private busy = new Set<string>();
  private since = new Map<string, number>(); // (Stage 10.0e) when each busy session began working (this server's clock)
  private diffs = new Map<string, Diff>();
  private limited = new Set<string>();
  private asking = new Set<string>();
  private linkedBusy = new Set<string>();
  private failed = new Map<string, string>();
  private failedAgents = new Map<string, string[]>();
  private stalled = new Map<string, StalledSession>();
  private progress = new Map<string, ProgressNumbers>();
  private ended = new Map<string, number>();
  private pending: Record<string, number> = {};
  /**
   * (Stage 10.9j, D546) The newest run end a device of the person looked at, per session (POST /api/sessions/<id>/seen,
   * src/features/seen.ts): every page counts a run read when its end is at or before it (web/lib rowStatus row.seenAt),
   * beside its own stored mark. In this process only, as `ended` (after pi-pocket (MIT) a085aa5e src/server/seen.ts): a
   * restart forgets both, and each browser's own marks stay. One person (auth off or one token), so one map.
   */
  private seen = new Map<string, number>();
  private pendingSeen: Record<string, number> = {};
  private listeners = new Set<(e: ActivityEvent) => void>();
  private graphFns = new Set<(graph: Graph) => void>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private state: GraphState | undefined;
  private unsubscribe: (() => void) | undefined;
  constructor(private now: () => number = Date.now) {}

  /** Follow the task graph (taskGraphState); its current value counts at once (runs resumed at start). (Stage 10.0e)
   * `startOf`: a task's first start (pi-durable's task record, as runStartedAt): a run resumed at start counts from it. */
  follow(state: GraphState, startOf?: (taskId: unknown) => Promise<number | undefined>) {
    this.state = state;
    this.update(state.value);
    if (startOf) for (const [id, task] of firstTasks(state.value)) {
      const at0 = this.since.get(id);
      void startOf(task).then((at) => {
        if (typeof at === "number" && Number.isFinite(at) && at < at0! && this.since.get(id) === at0) { this.since.set(id, at); this.kick(); }
      }, () => {});
    }
    const off = state.subscribe(() => this.update(state.value));
    this.unsubscribe = typeof off === "function" ? (off as () => void) : undefined;
  }
  /** (Stage 11.2a, D565) How many conversations work now, subagents too (workingConversations of the followed graph). */
  working(): number { return workingConversations(this.state?.value).size; }
  /** Stop following (shutdown). */
  close() {
    clearTimeout(this.timer);
    this.timer = undefined;
    this.unsubscribe?.();
    this.state?.dispose?.();
    this.state = undefined;
    this.listeners.clear();
    this.graphFns.clear();
  }

  /**
   * (Stage 6.1d) `fn` gets every task graph value this follows, at once the current one (src/features/ask.ts: the
   * sessions whose Ask calls are parked). A listener's failure is its own. Returns the unsubscribe.
   */
  watchGraph(fn: (graph: Graph) => void): () => void {
    this.graphFns.add(fn);
    if (this.state) { try { fn(this.state.value); } catch { /* its own */ } }
    return () => { this.graphFns.delete(fn); };
  }

  /** A new graph value: sessions that left the busy set ended now; a changed set is pushed (coalesced). */
  update(graph: Graph) {
    for (const fn of this.graphFns) { try { fn(graph); } catch { /* its own */ } }
    const next = busyConversations(graph);
    let changed = next.size !== this.busy.size;
    const at = this.now();
    for (const id of this.busy) {
      if (next.has(id)) continue;
      changed = true;
      if (this.stalled.delete(id)) this.agentsOf = undefined; // (Stage 5.0j) a session that stops working is no longer stalled, at once
      this.ended.delete(id); // re-inserted last: the Map's order is the drop order
      this.ended.set(id, at);
      this.pending[id] = at;
    }
    for (const id of this.busy) if (!next.has(id)) this.since.delete(id);
    for (const id of next) if (!this.busy.has(id)) { changed = true; this.since.set(id, at); }
    while (this.ended.size > ENDED_KEEP) this.ended.delete(this.ended.keys().next().value!);
    this.busy = next;
    if (changed && this.listeners.size) this.timer ??= setTimeout(() => this.flush(), PUSH_DELAY_MS);
    else if (changed) this.pending = {};
  }

  /** The sessions whose run waits for a provider's limit now (Stage 3.9u): a change is pushed (coalesced). */
  setLimited(ids: Iterable<string>) {
    const next = new Set([...ids].map(String));
    if (next.size === this.limited.size && [...next].every((id) => this.limited.has(id))) return;
    this.limited = next;
    if (this.listeners.size) this.timer ??= setTimeout(() => this.flush(), PUSH_DELAY_MS);
  }
  /** The sessions whose run waits for an answer on an Ask card now (Stage 4.1d): a change is pushed (coalesced). */
  setAsking(ids: Iterable<string>) {
    const next = new Set([...ids].map(String));
    if (next.size === this.asking.size && [...next].every((id) => this.asking.has(id))) return;
    this.asking = next;
    if (this.listeners.size) this.timer ??= setTimeout(() => this.flush(), PUSH_DELAY_MS);
  }
  /** (Stage 4.3b, D204) The sessions whose linked sessions work now: a change is pushed (coalesced). */
  setLinkedBusy(ids: Iterable<string>) {
    const next = new Set([...ids].map(String));
    if (next.size === this.linkedBusy.size && [...next].every((id) => this.linkedBusy.has(id))) return;
    this.linkedBusy = next;
    this.kick();
  }
  /** (Stage 4.1e) A session's last run failed (`why`, a short fixed-size text) or did not (undefined): pushed when it changes. */
  setFailed(id: string, why: string | undefined) {
    if ((this.failed.get(id) ?? undefined) === why) return;
    this.failed.delete(id);
    if (why !== undefined) this.failed.set(id, why);
    while (this.failed.size > FAILED_KEEP) this.failed.delete(this.failed.keys().next().value!);
    this.kick();
  }
  /** (Stage 4.1e) A session's failed subagents by name ([]: none): pushed when it changes. */
  setFailedAgents(id: string, names: string[]) {
    const was = this.failedAgents.get(id) ?? [];
    if (was.length === names.length && was.every((n, i) => n === names[i])) return;
    this.failedAgents.delete(id);
    if (names.length) this.failedAgents.set(id, [...names]);
    while (this.failedAgents.size > FAILED_KEEP) this.failedAgents.delete(this.failedAgents.keys().next().value!);
    this.kick();
  }
  /** (Stage 5.0j) The sessions stalled now (the watch's look, every one): a change is pushed (coalesced). */
  setStalled(list: readonly StalledSession[]) {
    const next = new Map<string, StalledSession>();
    for (const s of list) if (this.busy.has(String(s.id))) next.set(String(s.id), { id: String(s.id), since: s.since, ...(s.parent ? { parent: String(s.parent), name: String(s.name ?? "") } : {}) });
    const key = (m: Map<string, StalledSession>) => JSON.stringify([...m.values()].sort((a, b) => a.id.localeCompare(b.id)));
    if (key(next) === key(this.stalled)) return;
    this.stalled = next;
    this.agentsOf = undefined;
    this.kick();
  }
  /**
   * A parent's stalled subagents by name (the newest STALLED_AGENTS). (Stage 5.3h) Made once per change of `stalled`
   * (agentsOf, dropped where it changes): field() asked for it once per row, so a list made it rows x stalled times.
   */
  private agentsOf?: Map<string, string[]>;
  private stalledAgentsMap(): Map<string, string[]> {
    if (this.agentsOf) return this.agentsOf;
    const m = new Map<string, string[]>();
    for (const s of this.stalled.values()) if (s.parent) m.set(s.parent, [...(m.get(s.parent) ?? []), s.name ?? ""].slice(-STALLED_AGENTS));
    return (this.agentsOf = m);
  }
  /** (Stage 5.2d) A session's plan progress changed (undefined: none now): pushed (coalesced). */
  setProgress(id: string, row: { done: number; total: number; blocked?: number; now?: string } | undefined) {
    const v: ProgressNumbers = row && row.total > 0 ? (row.now ? [row.done, row.total, row.blocked ?? 0, row.now] : [row.done, row.total, row.blocked ?? 0]) : 0;
    const was = this.progress.get(id);
    if (was !== undefined && JSON.stringify(was) === JSON.stringify(v)) return;
    this.progress.delete(id); // re-inserted last: the Map's order is the drop order
    this.progress.set(id, v);
    while (this.progress.size > PROGRESS_KEEP) this.progress.delete(this.progress.keys().next().value!);
    this.kick();
  }
  /** (Stage 10.0e) A session's changed lines (undefined: not known): pushed when they change (coalesced). */
  setDiff(id: string, d: Diff | undefined) {
    const was = this.diffs.get(id);
    if (was === d || (was && d && was[0] === d[0] && was[1] === d[1])) return;
    this.diffs.delete(id);
    if (d) this.diffs.set(id, [d[0], d[1]]);
    while (this.diffs.size > DIFF_KEEP) this.diffs.delete(this.diffs.keys().next().value!);
    this.pendingDiff.add(id);
    this.kick();
  }
  /**
   * (Stage 10.9j, D546) A device looked at session `id`'s run that ended at `at`: kept when later than the look kept, and
   * never past the session's last run end in this process (a later run stays new; none ended: nothing to keep). Pushed
   * (coalesced). Whether it moved.
   */
  setSeen(id: string, at: number): boolean {
    const end = this.ended.get(id), v = Math.min(at, end ?? 0);
    if (end === undefined || !(v > (this.seen.get(id) ?? 0))) return false;
    this.seen.delete(id); // re-inserted last: the Map's order is the drop order
    this.seen.set(id, v);
    while (this.seen.size > ENDED_KEEP) this.seen.delete(this.seen.keys().next().value!);
    if (this.listeners.size) { this.pendingSeen[id] = v; this.kick(); }
    return true;
  }
  /** (Stage 10.9j) A deleted session's look goes. */
  forgetSeen(id: string) { this.seen.delete(id); delete this.pendingSeen[id]; }
  /** Whether a session's changed lines are known (src/features/changes.ts counts them again when its run ends). */
  hasDiff(id: string): boolean { return this.diffs.has(id); }
  private pendingDiff = new Set<string>();
  private startedField(): Pick<ActivityEvent, "started"> {
    return this.since.size ? { started: Object.fromEntries(this.since) } : {};
  }
  private kick() { if (this.listeners.size) this.timer ??= setTimeout(() => this.flush(), PUSH_DELAY_MS); }
  private limitedField(): Pick<ActivityEvent, "limited" | "asking" | "failed" | "failedAgents" | "linkedBusy" | "stalled" | "stalledAgents" | "progress"> {
    const agents = this.stalledAgentsMap();
    return {
      ...(this.stalled.size ? { stalled: Object.fromEntries([...this.stalled.values()].map((s) => [s.id, s.since])) } : {}),
      ...(agents.size ? { stalledAgents: Object.fromEntries([...agents].map(([k, v]) => [k, [...v]])) } : {}),
      ...(this.limited.size ? { limited: [...this.limited] } : {}), ...(this.asking.size ? { asking: [...this.asking] } : {}),
      ...(this.linkedBusy.size ? { linkedBusy: [...this.linkedBusy] } : {}),
      ...(this.failed.size ? { failed: Object.fromEntries(this.failed) } : {}), ...(this.failedAgents.size ? { failedAgents: Object.fromEntries(this.failedAgents) } : {}),
      ...(this.progress.size ? { progress: Object.fromEntries(this.progress) } : {}),
    };
  }
  /** (Stage 13.0i) An event to every listener though nothing here changed (its texts are masked as they go out: src/server.ts). */
  again() { this.kick(); }
  /** One session's row fields. */
  field(id: string): RowStatus {
    const at = this.ended.get(id), sa = this.seen.get(id);
    const st = this.stalled.get(id), kids = this.stalled.size ? this.stalledAgentsMap().get(id) : undefined;
    const since = this.since.get(id), d = this.diffs.get(id);
    return {
      ...(st ? { stalled: st.since } : {}), ...(kids?.length ? { stalledAgents: [...kids] } : {}), ...(this.busy.has(id) ? { busy: true as const, ...(since !== undefined ? { startedAt: since } : {}) } : {}), ...(d ? { diff: [d[0], d[1]] as Diff } : {}), ...(at !== undefined ? { endedAt: at } : {}), ...(sa !== undefined ? { seenAt: sa } : {}), ...(this.limited.has(id) ? { limited: true as const } : {}), ...(this.asking.has(id) ? { asking: true as const } : {}),
      ...(this.linkedBusy.has(id) ? { linkedBusy: true as const } : {}),
      ...(this.failed.has(id) ? { failed: this.failed.get(id)! } : {}), ...(this.failedAgents.has(id) ? { failedAgents: [...this.failedAgents.get(id)!] } : {}) };
  }
  /** The working sessions' ids (snapshot's busy, without the rest). */
  busyIds(): string[] { return [...this.busy]; }
  /** A stream's first event: every working session and the most recent endedAt. */
  snapshot(): ActivityEvent {
    const recent = [...this.ended].slice(-ENDED_FIRST);
    const diff = [...this.diffs].slice(-DIFF_KEEP), seen = [...this.seen].slice(-ENDED_FIRST);
    return { busy: [...this.busy], ...this.startedField(), ...(diff.length ? { diff: Object.fromEntries(diff) } : {}), ended: Object.fromEntries(recent), ...(seen.length ? { seen: Object.fromEntries(seen) } : {}), now: this.now(), ...this.limitedField() };
  }
  /** Called with each change (busy set, ended sessions); returns the unsubscribe. */
  onChange(fn: (e: ActivityEvent) => void): () => void {
    this.listeners.add(fn);
    return () => { this.listeners.delete(fn); };
  }
  private flush() {
    this.timer = undefined;
    const diff = Object.fromEntries([...this.pendingDiff].map((id) => [id, this.diffs.get(id) ?? ([0, 0] as Diff)]));
    const seen = this.pendingSeen;
    const e: ActivityEvent = { busy: [...this.busy], ...this.startedField(), ...(this.pendingDiff.size ? { diff } : {}), ended: this.pending, ...(Object.keys(seen).length ? { seen } : {}), now: this.now(), ...this.limitedField() };
    this.pending = {};
    this.pendingSeen = {};
    this.pendingDiff.clear();
    for (const fn of this.listeners) { try { fn(e); } catch {} }
  }
}
