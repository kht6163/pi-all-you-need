// Workflows (Stage 5.2k, D276; src/workflows.ts): a run's card as pure functions: the state's runs read safely, the
// head line ("wave 2/4 · 3/8 done, 2 running, 1 failed"), the node rows in order (at work first; at most WF_ROWS, every
// one at work beyond them) and each row's line. Ideas from oh-my-openagent's dag status rows (the order, the cap with
// the ones at work outside it, a wait's clock, the retry mark from the second attempt; its code is not copied). The card
// itself: public/app.d/workflows.js. A working node's line is the subagents' progress line (lib.d/subagents.js).
import type { LibRoot } from "./core";
import { fmtElapsed } from "./core-tools";
import { subagentProgressText } from "./subagents";
import { boardWorkflow, runningWorkflows, workflowRuns, wfHead, wfProgressText, tr, wfCounts } from "./workflows-first";
export { boardWorkflow, runningWorkflows, workflowRuns, wfHead, wfProgressText, wfCounts };
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
/** Rows a card shows before "+N more" (every node at work shows beyond them). */
export const WF_ROWS = 12;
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
    const why = node.waitsFor === "scope" ? tr("wf.afterScope", { id: node.scopeWith || "?" }) : node.waitsFor === "plan" ? tr("wf.plan") : node.waitsFor === "model" ? tr("wf.model") : "";
    return [...(w ? [{ ...w, text: tr("wf.waiting", { time: w.text }), wrap: "wf.waiting" }] : []), ...(why ? [{ kind: "why", text: why }] : [])];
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
/** Its line: "Workflow auth · wave 2/4 · 3/8 done, 2 running, 1 failed". */
export function runningWorkflowText(w: any) {
  return `${w.name ? tr("wf.card", { name: w.name }) : tr("wf.cardRun", { run: w.run })} · ${wfProgressText(w)}`;
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { runningWorkflows, runningWorkflowText, boardWorkflow, workflowRuns, wfCounts, wfProgressText, wfHead, wfOrder, wfRows, wfNodeLine, wfAttempt, wfEnded, WF_ROWS, WF_SYMBOL });
}
