// Plan progress (Stage 5.2d, D274; src/progress.ts, src/features/progress.ts): the session state's progress made safe
// to draw, the list rows' numbers patched from a `sessions` event (ev.progress: {id: [done, total, blocked] | 0}), and
// Running now's pill, (Stage 5.6i) the head's work chip's parts (workChipOf: progress and goal). public/app.d/progress.js
// draws the head chip, its popover and the row mark.
import { goalChip } from "./core-composer";
import { registerErrors } from "./core-errors";
const n = (x: any) => Number.isSafeInteger(x) && x >= 0;
const STATES = ["open", "done", "blocked"];
/** Numbers that make a list: done and blocked within total, total over 0. */
const counts = (p: any) => !!p && n(p.done) && n(p.total) && p.total > 0 && p.done <= p.total && (p.blocked === undefined || (n(p.blocked) && p.blocked + p.done <= p.total));
/**
 * state.progress read safely, or null: {done, total, blocked (0: none), now ("" while every step is done),
 * nowBlocked, source ("answer" | "tool"), steps [{text, state}] (at most 50)}.
 */
export function progressOf(state: any) {
  const p = state && state.progress;
  if (!counts(p)) return null;
  const steps = (Array.isArray(p.steps) ? p.steps : []).filter((s: any) => s && typeof s.text === "string" && STATES.includes(s.state)).slice(0, 50).map((s: any) => ({ text: s.text, state: s.state }));
  return { done: p.done, total: p.total, blocked: p.blocked || 0, now: typeof p.now === "string" ? p.now : "", nowBlocked: p.nowBlocked === true, source: p.source === "tool" ? "tool" : "answer", steps };
}
/** A list row's numbers ({done, total, blocked}), or null. */
export function progressRowOf(row: any) {
  const p = row && row.progress;
  return counts(p) ? { done: p.done, total: p.total, blocked: p.blocked || 0 } : null;
}
/**
 * A `sessions` event's progress on the rows: each named row gets its numbers (0: none any more); rows it does not name
 * keep theirs (the event names only what changed in this server process). The ids whose numbers changed.
 */
export function applyProgress(rows: any, ev: any) {
  const got = ev && ev.progress && typeof ev.progress === "object" ? ev.progress : null;
  const changed = new Set<string>();
  if (!got) return changed;
  for (const r of rows || []) {
    if (!r || !r.id || !Object.prototype.hasOwnProperty.call(got, r.id)) continue;
    const v = got[r.id];
    // (Stage 10.0e, D468) [done, total, blocked, now?]: the step now, the sidebar row's "what it does"
    const next = Array.isArray(v) && (v.length === 3 || (v.length === 4 && typeof v[3] === "string")) && counts({ done: v[0], total: v[1], blocked: v[2] }) ? { done: v[0], total: v[1], ...(v[2] > 0 ? { blocked: v[2] } : {}), ...(v[3] ? { now: v[3] } : {}) } : undefined;
    if (JSON.stringify(next) === JSON.stringify(r.progress)) continue;
    if (next) r.progress = next; else delete r.progress;
    changed.add(r.id);
  }
  return changed;
}
/** Running now's session progress ({done, total, blocked, now, nowBlocked}), or null. */
export function progressRunning(p: any) {
  if (!counts(p)) return null;
  return { done: p.done, total: p.total, blocked: p.blocked || 0, now: typeof p.now === "string" ? p.now : "", nowBlocked: p.nowBlocked === true };
}
/**
 * (Stage 5.6i, D292) The head's work chip from a session state: {progress (progressOf), goal (the goal set, as lib.js
 * goalChip reads it: its command, checks used of max, checking while the session works, `key` its own chip text's),
 * end (how the last goal ended: met | gave_up, its checks, while no goal is set)}, or null when there is none of them.
 */
export function workChipOf(state: any) {
  const progress = progressOf(state);
  const c = goalChip(state);
  const goal = c ? { command: c.params.command, tries: c.params.tries, max: c.params.max, checking: c.key === "goal.chipChecking", key: c.key } : null;
  const e = !goal && state && state.goalEnd;
  const end = e && (e.event === "met" || e.event === "gave_up") ? { event: e.event, tries: n(e.tries) ? e.tries : 0, max: n(e.max) && e.max > 0 ? e.max : 5 } : null;
  return progress || goal || end ? { progress, goal, end } : null;
}
/** The goal part's state word (the chip's data-goal): set, checking, met, gave_up; "" without one. */
export function workGoalState(w: any) {
  if (!w) return "";
  if (w.goal) return w.goal.checking ? "checking" : "set";
  return w.end ? w.end.event : "";
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerErrors({ bad_progress: "progress.err.bad" });
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { progressOf, progressRowOf, applyProgress, progressRunning, workChipOf, workGoalState });
}
