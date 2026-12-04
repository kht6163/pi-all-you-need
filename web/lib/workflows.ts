// Workflows (Stage 5.2k, D276; src/workflows.ts): a run's card as pure functions: the state's runs read safely, the
// head line ("wave 2/4 · 3/8 done, 2 running, 1 failed"), the node rows in order (at work first; at most WF_ROWS, every
// one at work beyond them) and each row's line. Ideas from oh-my-openagent's dag status rows (the order, the cap with
// the ones at work outside it, a wait's clock, the retry mark from the second attempt; its code is not copied). The card
// itself: public/app.d/workflows.js. A working node's line is the subagents' progress line (lib.d/subagents.js).
import type { LibRoot } from "./core";
import { fmtElapsed } from "./core";
import { subagentProgressText } from "./subagents";
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
const I18N = () => root.PiaynI18n;
const tr = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
const RUN_STATUSES = ["running", "paused", "completed", "failed", "cancelled"];
const NODE_STATES = ["pending", "queued", "running", "held", "completed", "failed", "stopped", "cancelled", "skipped"];
const WAITS = ["slot", "scope", "plan", "model"];
/** Rows a card shows before "+N more" (every node at work shows beyond them). */
export const WF_ROWS = 12;
const ID = /^[a-z0-9][a-z0-9-]{0,29}$/;
const time = (v: any) => (Number.isSafeInteger(v) && v > 0 ? v : 0);
const str = (v: any, n: any) => (typeof v === "string" ? v.slice(0, n) : "");
/** The open session's runs from its state (`workflows`), each checked; [] when none. */
export function workflowRuns(state: any) {
  const list = state && Array.isArray(state.workflows) ? state.workflows : [];
  const out = [];
  for (const r of list) {
    if (!r || typeof r.id !== "string" || !/^wf\d{1,9}$/.test(r.id)) continue;
    const nodes = (Array.isArray(r.nodes) ? r.nodes : []).filter((n: any) => n && typeof n.id === "string" && ID.test(n.id)).slice(0, 32).map((n: any) => ({
      id: n.id, state: NODE_STATES.includes(n.state) ? n.state : "pending", wave: Number.isSafeInteger(n.wave) && n.wave > 0 ? n.wave : 1,
      dependsOn: Array.isArray(n.dependsOn) ? n.dependsOn.filter((d: any) => typeof d === "string" && ID.test(d)) : [],
      attempt: Number.isSafeInteger(n.attempt) && n.attempt > 0 ? n.attempt : 1,
      ...(typeof n.sessionId === "string" && /^\d{1,15}$/.test(n.sessionId) ? { sessionId: n.sessionId } : {}),
      ...(n.toolset === "read-only" ? { toolset: "read-only" } : {}),
      ...(WAITS.includes(n.waitsFor) ? { waitsFor: n.waitsFor } : {}), ...(typeof n.scopeWith === "string" ? { scopeWith: str(n.scopeWith, 64) } : {}),
      queuedAt: time(n.queuedAt), startedAt: time(n.startedAt), endedAt: time(n.endedAt),
      ...(typeof n.error === "string" && n.error ? { error: str(n.error, 300) } : {}),
      ...(typeof n.skippedFor === "string" ? { skippedFor: str(n.skippedFor, 30) } : {}),
      ...(n.retryable === true ? { retryable: true } : {}),
    }));
    const waves = r.waves && typeof r.waves === "object" ? r.waves : {};
    out.push({
      id: r.id, ...(typeof r.name === "string" && r.name ? { name: str(r.name, 80) } : {}),
      status: RUN_STATUSES.includes(r.status) ? r.status : "running", ...(r.pauseWhy === "held" || r.pauseWhy === "model" ? { pauseWhy: r.pauseWhy } : {}),
      createdAt: time(r.createdAt), endedAt: time(r.endedAt),
      waves: { total: Number.isSafeInteger(waves.total) && waves.total > 0 ? waves.total : 1, current: Number.isSafeInteger(waves.current) && waves.current > 0 ? waves.current : 1 },
      nodes,
    });
  }
  return out;
}
/** How many of a run's nodes are in each state. */
export function wfCounts(run: any) {
  const c: Record<string, any> = { total: 0 };
  for (const s of NODE_STATES) c[s] = 0;
  for (const n of (run && run.nodes) || []) { c[n.state]++; c.total++; }
  return c;
}
/** (Stage 5.5x) "3 of 5 done, 1 running, 1 failed": the done count, then those at work and those that failed when there are. */
function wfProgress(done: any, total: any, running: any, failed: any) {
  const parts = [tr("wf.done", { done, total })];
  if (running) parts.push(tr("wf.running", { count: running }));
  if (failed) parts.push(tr("wf.failed", { count: failed }));
  return parts.join(", ");
}
/** (Stage 5.8l, D316) "wave 2/4 · 3/8 done, 2 running, 1 failed" (the wave no past the last): the card's head and Running now's line. */
export function wfProgressText({ wave, waves, done, total, running, failed }: any) {
  return `${tr("wf.wave", { current: Math.min(wave, waves), total: waves })} · ${wfProgress(done, total, running, failed)}`;
}
/** The card's head line: wfProgressText of its nodes (held counts as at work, stopped as failed). */
export function wfHead(run: any) {
  const c: any = wfCounts(run);
  return wfProgressText({ wave: run.waves.current, waves: run.waves.total, done: c.completed, total: c.total, running: c.running + c.held, failed: c.failed + c.stopped });
}
/** A node's rank in the card: at work (oldest start first), held, waiting, failed, done (newest first), then the rest. */
const RANK: Record<string, any> = { running: 0, held: 1, queued: 2, pending: 3, failed: 4, stopped: 4, completed: 5, cancelled: 6, skipped: 6 };
export function wfOrder(nodes: any) {
  const at = (n: any, i: any) => ({ n, i });
  return (nodes || []).map(at).sort((a: any, b: any) => {
    const r = RANK[a.n.state] - RANK[b.n.state];
    if (r) return r;
    if (a.n.state === "running") return (a.n.startedAt || 0) - (b.n.startedAt || 0) || a.i - b.i;
    if (a.n.state === "completed") return (b.n.endedAt || 0) - (a.n.endedAt || 0) || a.i - b.i;
    return a.i - b.i;
  }).map((x: any) => x.n);
}
/**
 * The rows a card shows: in order, at most WF_ROWS unless `all`, never fewer than those at work; `more`: how many
 * are left out.
 */
export function wfRows(run: any, all: any) {
  const ordered = wfOrder(run.nodes);
  const working = ordered.filter((n: any) => n.state === "running").length;
  const cap = all ? ordered.length : Math.max(WF_ROWS, working);
  return { rows: ordered.slice(0, cap), more: Math.max(0, ordered.length - cap) };
}
/** The symbol before a row (hidden from screen readers; the state's word goes with it). */
export const WF_SYMBOL: Record<string, string> = { pending: "◌", queued: "◔", running: "●", held: "⏸", completed: "✓", failed: "✕", stopped: "■", cancelled: "⊘", skipped: "↷" };
/**
 * A row's line parts after its id, in order ([{kind, text}]): a working node's progress (the subagents' line, from
 * `progress`; else its time from its start), a wait (what for, and for how long by `now`), why it failed or was
 * skipped, how long a finished one took. Times come with kind "elapsed" and their start in `since` (the card ticks them).
 */
export function wfNodeLine(node: any, run: any, now: any, progress: any) {
  const since = (t: any) => (t ? { kind: "elapsed", since: t, text: fmtElapsed(Math.max(0, now - t)) } : null);
  const took = () => (node.startedAt && node.endedAt ? [{ kind: "took", text: fmtElapsed(Math.max(0, node.endedAt - node.startedAt)) }] : []);
  if (node.state === "running") {
    const parts = progress ? subagentProgressText(progress, now).map((p: any) => (p.kind === "elapsed" ? { ...p, since: progress.since } : p)) : [];
    if (!parts.some((p: any) => p.kind === "elapsed")) { const s = since(node.startedAt); if (s) parts.push(s); }
    return parts;
  }
  if (node.state === "held") return [{ kind: "why", text: tr("wf.held") }];
  if (node.state === "pending") {
    const open = node.dependsOn.filter((d: any) => { const x = run.nodes.find((m: any) => m.id === d); return !x || x.state !== "completed"; });
    return [{ kind: "why", text: tr("wf.needs", { ids: open.join(", ") || "…" }) }];
  }
  if (node.state === "queued") {
    const w = since(node.queuedAt);
    const why = node.waitsFor === "scope" ? tr("wf.afterScope", { id: node.scopeWith || "?" }) : node.waitsFor === "plan" ? tr("wf.plan") : node.waitsFor === "model" ? tr("wf.model") : tr("wf.slot");
    return [...(w ? [{ ...w, text: tr("wf.waiting", { time: w.text }), wrap: "wf.waiting" }] : []), { kind: "why", text: why }];
  }
  if (node.state === "failed" || node.state === "stopped") return [{ kind: "why", text: node.error || tr(`wf.state.${node.state}`) }, ...took()];
  if (node.state === "skipped") return [{ kind: "why", text: tr("wf.skipped", { id: node.skippedFor || "?" }) }];
  if (node.state === "completed") return took();
  return [];
}
/** The retry mark: "x2" from a node's second attempt on ("" for the first). */
export const wfAttempt = (node: any) => (node && node.attempt > 1 ? `x${node.attempt}` : "");
/** Whether a run is over (its card folds to its head and its failed rows). */
export const wfEnded = (run: any) => ["completed", "failed", "cancelled"].includes(run && run.status);

/** (Stage 5.2l) A Running now row's workflows as the server sent them: [{run, name, wave, waves, done, total, running, failed}]. */
export function runningWorkflows(list: any) {
  const n = (v: any) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  return (Array.isArray(list) ? list : []).filter((w) => w && typeof w.run === "string" && /^wf\d{1,9}$/.test(w.run)).slice(0, 3)
    .map((w) => ({ run: w.run, name: str(w.name, 80), wave: Math.max(1, n(w.wave)), waves: Math.max(1, n(w.waves)), done: n(w.done), total: n(w.total), running: n(w.running), failed: n(w.failed) }));
}
/** Its line: "Workflow auth · wave 2/4 · 3/8 done, 2 running, 1 failed". */
export function runningWorkflowText(w: any) {
  return `${w.name ? tr("wf.card", { name: w.name }) : tr("wf.cardRun", { run: w.run })} · ${wfProgressText(w)}`;
}
/** (Stage 5.2l) A board subagent's workflow node ({run, node, attempt}), or null. */
export function boardWorkflow(w: any) {
  return w && typeof w.run === "string" && /^wf\d{1,9}$/.test(w.run) && typeof w.node === "string" && ID.test(w.node) ? { run: w.run, node: w.node, attempt: Number.isSafeInteger(w.attempt) && w.attempt > 0 ? w.attempt : 1 } : null;
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { runningWorkflows, runningWorkflowText, boardWorkflow, workflowRuns, wfCounts, wfProgressText, wfHead, wfOrder, wfRows, wfNodeLine, wfAttempt, wfEnded, WF_ROWS, WF_SYMBOL });
}
