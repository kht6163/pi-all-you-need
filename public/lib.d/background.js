"use strict";
// Background tasks (Stage 3.9v, D180; src/background.ts, src/features/background.ts): a task's badge and duration, a
// group's title line (Stage 4.6f), the live output buffer a viewer keeps (merging `event: bg-output` pieces by their
// byte offsets, bounded) and the running counts by session. The pill, the panel, the row marks and the card:
// public/app.d/background.js.
(function (root) {
  const api = root.PiaynLib;
  /** Characters of output a viewer keeps (the oldest lines go first). */
  const BG_VIEW_MAX = 256 * 1024;
  /** The badge of a task: the i18n key and params, and its tone (running, done, error, interrupted). */
  function bgBadge(task) {
    const st = task && task.status;
    if (st === "running" || st === "starting") return { key: "bg.status.running", params: {}, tone: "running" };
    if (st === "exited") {
      const code = typeof task.code === "number" ? task.code : null;
      return { key: "bg.status.exited", params: { code: code === null ? "?" : code }, tone: code === 0 ? "done" : "error" };
    }
    if (st === "runaway" || st === "failed") return { key: `bg.status.${st}`, params: {}, tone: "error" };
    // (Stage 4.9l: a person's stop says so)
    if (st === "stopped" && task.by === "person") return { key: "bg.status.stoppedByPerson", params: {}, tone: "interrupted" };
    // (Stage 4.9k: quiet, stopped for printing nothing for its quiet limit)
    if (st === "stopped" || st === "killed" || st === "lost" || st === "quiet") return { key: `bg.status.${st}`, params: {}, tone: "interrupted" };
    return { key: "bg.status.exited", params: { code: "?" }, tone: "error" };
  }
  /**
   * The title line over tasks that ended together (Stage 4.6f, D217): on the first card of a group (item.group > 1,
   * gi 0) {count, failed} (failed: the server's groupFailed, those that did not exit with code 0), else null: a lone
   * card, or a later one of its group, has none.
   */
  function bgGroupHead(item) {
    if (!item || !Number.isSafeInteger(item.group) || item.group < 2 || item.gi) return null;
    const failed = Number.isSafeInteger(item.groupFailed) && item.groupFailed > 0 ? Math.min(item.groupFailed, item.group) : 0;
    return { count: item.group, failed };
  }
  /** "7s", "2m 05s", "10m 00s", "1h 02m 03s" (as the server's texts; pi-pocket 0.26). */
  function bgDuration(ms) {
    const s = Math.max(0, Math.floor((Number(ms) || 0) / 1000));
    const p2 = (n) => String(n).padStart(2, "0");
    if (s < 60) return `${s}s`;
    if (s < 3600) return `${Math.floor(s / 60)}m ${p2(s % 60)}s`;
    return `${Math.floor(s / 3600)}h ${p2(Math.floor(s / 60) % 60)}m ${p2(s % 60)}s`;
  }
  /** How long a task ran (or runs, at `now`). */
  const bgRan = (task, now = Date.now()) => bgDuration((task && task.endedAt ? task.endedAt : now) - (Number(task && task.startedAt) || now));
  /** Keeps at most `max` characters: whole lines from the end; `trimmed` says lines went. */
  function bgBound(buf, max = BG_VIEW_MAX) {
    if (buf.text.length <= max) return buf;
    let cut = buf.text.length - max;
    const nl = buf.text.indexOf("\n", cut);
    if (nl >= 0 && nl < buf.text.length - 1) cut = nl + 1;
    return { ...buf, text: buf.text.slice(cut), trimmed: true, cut: true };
  }
  /**
   * A viewer's buffer {from, to, text, trimmed} after a piece {from, to, text} of the log: appended when it starts where
   * the buffer ends; the same buffer when it is all older (seen already); null when it leaves a gap or overlaps part of
   * what is there (the viewer reads from its end instead). `add` is what was appended (the DOM appends only that), `cut`
   * that old lines went (the DOM is drawn again).
   */
  function bgMerge(buf, piece, max = BG_VIEW_MAX) {
    if (!piece || typeof piece.from !== "number" || typeof piece.to !== "number" || typeof piece.text !== "string") return buf;
    if (piece.to <= buf.to) return { ...buf, add: "", cut: false };
    if (piece.from !== buf.to) return null;
    return { ...bgBound({ ...buf, to: piece.to, text: buf.text + piece.text, cut: false }, max), add: piece.text };
  }
  /** The running counts by session after `event: background` {id, running}. */
  function bgCountsApply(counts, ev) {
    if (!ev || typeof ev.id !== "string" || !Number.isSafeInteger(ev.running) || ev.running < 0) return counts;
    const next = { ...counts };
    if (ev.running) next[ev.id] = ev.running; else delete next[ev.id];
    return next;
  }
  /** The counts from GET /api/background's running list. */
  function bgCountsOf(running) {
    const out = {};
    for (const t of Array.isArray(running) ? running : []) if (t && typeof t.sessionId === "string") out[t.sessionId] = (out[t.sessionId] || 0) + 1;
    return out;
  }
  api.registerErrors({
    bad_background: "err.bad_background", background_limit: "err.background_limit", no_such_task: "err.no_such_task",
    bad_background_limit: "err.bad_background_limit", bad_background_quiet: "err.bad_background_quiet", background_off: "err.background_off", background_remote: "err.background_remote",
  });
  /** (Stage 4.9k, D255) Settings > Extensions > Background "stopped after no output for" (minutes; 0: never), the saved one too. */
  const BG_QUIET_CHOICES = [0, 15, 30, 60, 120, 240, 480];
  function bgQuietChoices(saved) {
    const n = Number(saved);
    return Number.isSafeInteger(n) && n >= 0 && n <= 10080 && !BG_QUIET_CHOICES.includes(n) ? [...BG_QUIET_CHOICES, n].sort((a, b) => a - b) : BG_QUIET_CHOICES.slice();
  }
  Object.assign(api, { BG_QUIET_CHOICES, bgQuietChoices, BG_VIEW_MAX, bgBadge, bgGroupHead, bgDuration, bgRan, bgBound, bgMerge, bgCountsApply, bgCountsOf });
})(typeof window !== "undefined" ? window : globalThis);
