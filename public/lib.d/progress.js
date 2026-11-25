"use strict";
// Plan progress (Stage 5.2d, D274; src/progress.ts, src/features/progress.ts): the session state's progress made safe
// to draw, the list rows' numbers patched from a `sessions` event (ev.progress: {id: [done, total, blocked] | 0}), and
// Running now's pill. public/app.d/progress.js draws the head chip, its popover and the row mark.
(function (root) {
  const api = root.PiaynLib;
  api.registerErrors({ bad_progress: "progress.err.bad" });
  const n = (x) => Number.isSafeInteger(x) && x >= 0;
  const STATES = ["open", "done", "blocked"];
  /** Numbers that make a list: done and blocked within total, total over 0. */
  const counts = (p) => !!p && n(p.done) && n(p.total) && p.total > 0 && p.done <= p.total && (p.blocked === undefined || (n(p.blocked) && p.blocked + p.done <= p.total));
  /**
   * state.progress read safely, or null: {done, total, blocked (0: none), now ("" while every step is done),
   * nowBlocked, source ("answer" | "tool"), steps [{text, state}] (at most 50)}.
   */
  function progressOf(state) {
    const p = state && state.progress;
    if (!counts(p)) return null;
    const steps = (Array.isArray(p.steps) ? p.steps : []).filter((s) => s && typeof s.text === "string" && STATES.includes(s.state)).slice(0, 50).map((s) => ({ text: s.text, state: s.state }));
    return { done: p.done, total: p.total, blocked: p.blocked || 0, now: typeof p.now === "string" ? p.now : "", nowBlocked: p.nowBlocked === true, source: p.source === "tool" ? "tool" : "answer", steps };
  }
  /** A list row's numbers ({done, total, blocked}), or null. */
  function progressRowOf(row) {
    const p = row && row.progress;
    return counts(p) ? { done: p.done, total: p.total, blocked: p.blocked || 0 } : null;
  }
  /**
   * A `sessions` event's progress on the rows: each named row gets its numbers (0: none any more); rows it does not name
   * keep theirs (the event names only what changed in this server process). The ids whose numbers changed.
   */
  function applyProgress(rows, ev) {
    const got = ev && ev.progress && typeof ev.progress === "object" ? ev.progress : null;
    const changed = new Set();
    if (!got) return changed;
    for (const r of rows || []) {
      if (!r || !r.id || !Object.prototype.hasOwnProperty.call(got, r.id)) continue;
      const v = got[r.id];
      const next = Array.isArray(v) && v.length === 3 && counts({ done: v[0], total: v[1], blocked: v[2] }) ? { done: v[0], total: v[1], ...(v[2] > 0 ? { blocked: v[2] } : {}) } : undefined;
      if (JSON.stringify(next) === JSON.stringify(r.progress)) continue;
      if (next) r.progress = next; else delete r.progress;
      changed.add(r.id);
    }
    return changed;
  }
  /** Running now's session progress ({done, total, blocked, now, nowBlocked}), or null. */
  function progressRunning(p) {
    if (!counts(p)) return null;
    return { done: p.done, total: p.total, blocked: p.blocked || 0, now: typeof p.now === "string" ? p.now : "", nowBlocked: p.nowBlocked === true };
  }
  Object.assign(api, { progressOf, progressRowOf, applyProgress, progressRunning });
})(typeof window !== "undefined" ? window : globalThis);
