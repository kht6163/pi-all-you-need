// ---- PiP (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js): the pure parts of the PiP panel in public/app.d/pip.js.
// PiP (Stage 3.3h, src/pip.ts) is one ordinary session that the panel streams beside the open one (App.auxStream "pip",
// docs/aux-streams.md); the panel draws its own short view of PiP's state, not the main log: pipRows folds the state's
// items into user bubbles, answers, one "steps" line per run of tool calls, PiP's report batches, notes and a working
// row (thinking left out, the last PIP_ROWS rows). pipRefs finds the session references (#12, [title](#12)) in PiP's
// text, which the panel turns into links; pipUnread says when the header button shows a dot; pipShortcut is Alt+A;
// PIP_SIZE / pipSizeRead / pipSizeStep / pipSizeKey are the window's stepped size (Stage 3.4n).
"use strict";
(function (root) {
  const api = root.PiaynLib;
  /** The most rows the panel shows (the newest). */
  const PIP_ROWS = 80;
  /** PiP's own tools (src/pip.ts), each with its label in the panel's steps line (pip.tool.<name>). */
  const PIP_TOOLS = ["sessions", "session_read", "session_start", "session_send", "session_follow", "session_stop", "session_archive", "session_schedule"];
  /** A report's statuses (src/pip.ts PIP_REPORT_STATUSES); anything else reads as answered. */
  const PIP_REPORT_STATUSES = ["answered", "finished", "stopped", "failed", "gone"];
  const ID = /^\d{1,15}$/;
  const str = (x) => (typeof x === "string" ? x : "");
  /** The label key of a tool in the steps line: PiP's own tools by name, any other its name as is (null). */
  const pipToolKey = (name) => (PIP_TOOLS.includes(name) ? `pip.tool.${name}` : null);
  /**
   * PiP's state (a session's full state from its stream) as the panel's rows, oldest first, each with a stable `key`
   * (lib.js itemKeys, so a refill keeps the nodes): { kind: "user", text, queued, mode, via, scheduled } (attachments
   * counted, not shown), { kind: "answer", text, live }, { kind: "steps", count, name (the last call's tool), running,
   * failed } for each run of tool calls (keyed by its first call), { kind: "report", reports: [{ sessionId, title,
   * status }], text }, { kind: "note", text, code, params }, and { kind: "working", compacting } while it works (before
   * the queued messages, as in the main log). Thinking is left out. Only the last `max` rows.
   */
  function pipRows(state, max = PIP_ROWS) {
    const items = state && Array.isArray(state.items) ? state.items.filter((it) => it && typeof it === "object") : [];
    const keys = api.itemKeys(items), rows = [];
    let steps = null;
    items.forEach((it, i) => {
      const key = keys[i];
      if (it.type === "thinking") return; // (a run of steps goes on through it)
      if (it.type === "tool" && !it.queued) {
        if (!steps) rows.push((steps = { kind: "steps", key: `s:${key}`, count: 0, name: "", running: false, failed: 0 }));
        steps.count++;
        steps.name = str(it.name);
        if (it.status === "pending" || it.status === "running") steps.running = true;
        if (it.status === "error") steps.failed++;
        return;
      }
      steps = null;
      if (it.type === "user") {
        const atts = Array.isArray(it.attachments) ? it.attachments.length : 0;
        rows.push({ kind: "user", key, text: str(it.text), queued: !!it.queued, mode: it.queued ? str(it.mode) : "", via: it.via === "pip", scheduled: !!it.scheduled, attachments: atts });
      } else if (it.type === "assistant") {
        if (str(it.text)) rows.push({ kind: "answer", key, text: it.text, live: !!it.live });
      } else if (it.type === "pip-report") {
        const reports = (Array.isArray(it.reports) ? it.reports : []).filter((r) => r && ID.test(String(r.sessionId)))
          .map((r) => ({ sessionId: String(r.sessionId), title: str(r.title), status: PIP_REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
        rows.push({ kind: "report", key, reports, text: str(it.text) });
      } else if (str(it.text)) {
        rows.push({ kind: "note", key, text: it.text, code: it.type === "note" ? str(it.code) : "", params: it.params && typeof it.params === "object" ? it.params : {} });
      }
    });
    if (state && (state.busy || state.compacting)) {
      const q = rows.findIndex((r) => r.kind === "user" && r.queued);
      rows.splice(q < 0 ? rows.length : q, 0, { kind: "working", key: "working", compacting: !!state.compacting });
    }
    return rows.slice(-Math.max(1, max));
  }
  /**
   * A text split at its session references: ["see ", { id: "12" }, " now"]. A reference is "#" and 1-15 digits, not
   * inside a word, a path or an entity (a#1, x/#2, &#38;) and not followed by a letter or digit; or a markdown link to
   * it, "[its title](#12)" (the form PiP's prompt and its tools' replies use, src/pip.ts; renderMarkdown leaves it as
   * text: safeHref takes only http(s)), as { id: "12", label: "its title" } (an empty label: no label).
   */
  function pipRefs(text) {
    const s = String(text ?? ""), out = [], re = /\[([^\]\n]{0,200})\]\(#(\d{1,15})\)|#(\d{1,15})(?![\w])/g;
    let at = 0, m;
    while ((m = re.exec(s))) {
      if (m[3] !== undefined) {
        const before = m.index > 0 ? s[m.index - 1] : "";
        if (before && /[\w#&/]/.test(before)) continue;
      }
      if (m.index > at) out.push(s.slice(at, m.index));
      const label = m[3] === undefined ? m[1].trim() : "";
      out.push(label ? { id: m[2], label } : { id: m[2] ?? m[3] });
      at = m.index + m[0].length;
    }
    if (at < s.length) out.push(s.slice(at));
    return out;
  }
  /** Whether PiP's last run ended after the one this browser saw (`seen`, its endedAt) while the panel was closed. */
  const pipUnread = (pip, seen, open) => !open && !!pip && !pip.busy && typeof pip.endedAt === "number" && pip.endedAt > (Number(seen) || 0);
  /**
   * GET /api/pip's answer read safely: { enabled, id (a session id or null while none exists), busy, endedAt? }. An
   * answer without `enabled` reads as off.
   */
  function pipInfo(body) {
    const b = body && typeof body === "object" ? body : {};
    const id = b.id !== undefined && ID.test(String(b.id)) ? String(b.id) : null;
    return { enabled: b.enabled === true, id, busy: !!(id && b.busy === true), ...(id && typeof b.endedAt === "number" && Number.isFinite(b.endedAt) ? { endedAt: b.endedAt } : {}) };
  }
  /** Whether a list of extension switches (GET /api/extensions, `event: extensions`) has PiP's on; undefined: not in it. */
  function pipSwitch(body) {
    const row = body && Array.isArray(body.extensions) ? body.extensions.find((e) => e && e.id === "pip") : undefined;
    return row && typeof row.on === "boolean" ? row.on : undefined;
  }
  /**
   * Is this keydown Alt+A (open or close PiP)? By e.code, like Alt+E (lib.d/files.js filesShortcut): not with AltGr,
   * Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+A types å).
   */
  function pipShortcut(e, env = {}) {
    if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
    return String(e.code || "") === "KeyA";
  }
  // ---- the window's size (Stage 3.4n, D110): stepped, so CSS can follow it (data-pip-w / data-pip-h on <body>, one
  // custom property per step in css.d/pip.css: no inline style under the CSP); remembered per browser.
  /** The steps: width 320..720 px and height 360..960 px, 40 px apart; `def` = today's 400 x 600. */
  const PIP_SIZE = Object.freeze({ w: Object.freeze({ min: 320, step: 40, steps: 11, def: 2 }), h: Object.freeze({ min: 360, step: 40, steps: 16, def: 6 }) });
  const pipSizeAxis = (axis, v) => {
    const a = PIP_SIZE[axis];
    return Number.isInteger(v) ? Math.max(0, Math.min(a.steps - 1, v)) : a.def;
  };
  /** The stored size (localStorage piayn.pip.size, `{"w":k,"h":k}`) read safely: integers clamped, anything else the default. */
  function pipSizeRead(raw) {
    let v = null;
    try { v = typeof raw === "string" ? JSON.parse(raw) : null; } catch { v = null; }
    const o = v && typeof v === "object" && !Array.isArray(v) ? v : {};
    return { w: pipSizeAxis("w", o.w), h: pipSizeAxis("h", o.h) };
  }
  /** The step nearest to `px` on an axis ("w" or "h"), clamped to its ends; not a number: the default step. */
  function pipSizeStep(axis, px) {
    const a = PIP_SIZE[axis];
    if (typeof px !== "number" || !Number.isFinite(px)) return a.def;
    return Math.max(0, Math.min(a.steps - 1, Math.round((px - a.min) / a.step)));
  }
  /**
   * A key on the grip (the window's top-left corner, anchored bottom-right): ArrowLeft / ArrowRight one width step wider
   * / narrower, ArrowUp / ArrowDown taller / shorter (the new `{ w, h }`, the same at an end), Home "reset"; anything
   * else (another key, a modifier, IME composition) null.
   */
  function pipSizeKey(e, cur) {
    if (!e || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null;
    if (e.key === "Home") return "reset";
    const c = { w: pipSizeAxis("w", cur && cur.w), h: pipSizeAxis("h", cur && cur.h) };
    const d = { ArrowLeft: ["w", 1], ArrowRight: ["w", -1], ArrowUp: ["h", 1], ArrowDown: ["h", -1] }[e.key];
    if (!d) return null;
    return { ...c, [d[0]]: pipSizeAxis(d[0], c[d[0]] + d[1]) };
  }
  api.registerShortcut("keys.general", "Alt A", "keys.pip");
  api.registerErrors({ pip_off: "err.pip_off" });
  api.registerCommand({ name: "pip", args: true }); // its runner: App.command("pip", …) in app.d/pip.js (no session needed)
  Object.assign(api, { PIP_ROWS, PIP_TOOLS, pipToolKey, pipRows, pipRefs, pipUnread, pipInfo, pipSwitch, pipShortcut, PIP_SIZE, pipSizeRead, pipSizeStep, pipSizeKey });
})(typeof window !== "undefined" ? window : globalThis);
