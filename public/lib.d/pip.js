// ---- PiP (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js): the pure parts of the PiP panel in public/app.d/pip.js.
// PiP (Stage 3.3h, src/pip.ts) is one ordinary session that the panel streams beside the open one (App.auxStream "pip",
// docs/aux-streams.md); the panel draws its own short view of PiP's state, not the main log: pipRows folds the state's
// items into user bubbles, answers, one "steps" line per run of tool calls, PiP's report batches, notes and a working
// row (thinking left out, the last PIP_ROWS rows). pipRefs finds the session references (#12, [title](#12)) in PiP's
// text, which the panel turns into links; pipUnread says when the header button shows a dot; pipShortcut is Alt+A;
// PIP_SIZE / pipSizeRead / pipSizeStep / pipSizeKey are the window's stepped size (Stage 3.4n); pipModelLabel /
// pipModelOptions are PiP's model chip and menu (Stage 3.4o); pipCompactCmd / pipCompactFailure / pipCompactNews are
// PiP's compaction from the panel (Stage 3.4p: "/compact" in its box, the lines its outcomes and failures give).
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
   * (lib.js itemKeys, so a refill keeps the nodes): { kind: "user", text, queued, mode, via, scheduled, at? } (attachments
   * counted, not shown), { kind: "answer", text, live, at? }, { kind: "steps", count, name (the last call's tool), running,
   * failed } for each run of tool calls (keyed by its first call), { kind: "report", reports: [{ sessionId, title,
   * status }], text }, { kind: "note", text, code, params }, and { kind: "working", compacting } while it works (before
   * the queued messages, as in the main log). Thinking is left out. Only the last `max` rows. `at` (Stage 3.4q): the
   * item's time when it has one (a number; a queued message has none), for the panel's message times.
   */
  function pipRows(state, max = PIP_ROWS) {
    const items = state && Array.isArray(state.items) ? state.items.filter((it) => it && typeof it === "object") : [];
    const keys = api.itemKeys(items), rows = [];
    let steps = null;
    items.forEach((it, i) => {
      const key = keys[i], at = typeof it.at === "number" && Number.isFinite(it.at) && !it.queued ? { at: it.at } : {};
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
        rows.push({ kind: "user", key, text: str(it.text), queued: !!it.queued, mode: it.queued ? str(it.mode) : "", via: it.via === "pip", scheduled: !!it.scheduled, attachments: atts, ...at });
      } else if (it.type === "assistant") {
        if (str(it.text)) rows.push({ kind: "answer", key, text: it.text, live: !!it.live, ...at });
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
  // ---- PiP's model (Stage 3.4o, D110): the chip under PiP's box and its own menu in the panel (app.d/pip.js), on PiP's
  // GET / POST /api/sessions/<id>/model like any session (the server keeps PiP out of code mode). The main #model-menu
  // stays the open session's.
  /**
   * The chip's name for PiP's model: `ref` as the stream's state has it ("provider/modelId": matched whole against the
   * rows' modelKey, never split at "/": ids may hold one) or as GET /model has it ({ provider, modelId }); its catalog
   * name when the list has it, else the id (a string: as is); nothing: "".
   */
  function pipModelLabel(ref, rows) {
    const key = typeof ref === "string" ? ref : ref && typeof ref.provider === "string" && typeof ref.modelId === "string" ? api.modelKey(ref.provider, ref.modelId) : "";
    if (!key) return "";
    const m = (Array.isArray(rows) ? rows : []).find((x) => x && api.modelKey(x.provider, x.id) === key);
    return m ? m.name || m.id : typeof ref === "string" ? ref : ref.modelId;
  }
  /**
   * The rows of PiP's model menu from /api/models' `rows`, GET /model's `info` ({ model, thinkingLevel, modelSet,
   * pinned }), the starred keys and the search text: { kind: "follow", key: "@follow", selected } first (not while
   * searching), then per group (lib groupModelRows: favorites first) { kind: "group", key, label } and its matching
   * models { kind: "model", key (modelKey), provider, modelId, label, sub, selected (PiP's own pick), current (the model
   * its next message uses), levels (the current reasoning model's thinking levels, else []), needsSignIn }. Everything
   * `locked` while --model pins the model.
   */
  function pipModelOptions(rows, info, favorites, query) {
    const list = Array.isArray(rows) ? rows.filter((m) => m && typeof m.provider === "string" && typeof m.id === "string") : [];
    const i = info && typeof info === "object" ? info : {};
    const locked = i.pinned === true, own = i.modelSet === true, q = String(query ?? "");
    const cur = i.model && typeof i.model.provider === "string" && typeof i.model.modelId === "string" ? api.modelKey(i.model.provider, i.model.modelId) : "";
    const keep = api.filterModelRows(list, q), out = [];
    if (!q.trim()) out.push({ kind: "follow", key: "@follow", selected: !own, locked });
    for (const g of api.groupModelRows(list, favorites)) {
      const ms = g.models.filter((m) => keep.has(api.modelKey(m.provider, m.id)));
      if (!ms.length) continue;
      out.push({ kind: "group", key: `g:${g.favorites ? "@favorites" : g.provider}`, label: g.label });
      for (const m of ms) {
        const key = api.modelKey(m.provider, m.id), txt = api.modelRowText(m, g.favorites);
        const levels = key === cur && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.length > 1 ? m.thinkingLevels.map(String) : [];
        out.push({ kind: "model", key, provider: m.provider, modelId: m.id, label: txt.label, sub: txt.sub, selected: own && key === cur, current: key === cur, levels, needsSignIn: !!m.needsSignIn, locked });
      }
    }
    return out;
  }
  /**
   * "/compact" typed in PiP's box (Stage 3.4p): PiP's own context is compacted, not the open session's, with the rest of
   * the line as what the summary should keep: { focus } (trimmed; "" for none; its length is the server's to refuse:
   * 413 text_too_long), or null (any other text: a message to PiP). Only the whole command: "/compacts" is a message.
   */
  function pipCompactCmd(text) {
    const m = /^\/compact(?:\s+([\s\S]*))?$/.exec(String(text ?? "").trim());
    return m ? { focus: (m[1] || "").trim() } : null;
  }
  /** PiP's newest failed compaction in its state: its own summary declined (pipCompact, Stage 3.4m) or pi-durable's compactionFailure, whichever task is newer; null: none. */
  function pipCompactFailure(state) {
    let best = null;
    for (const f of [state && state.pipCompact, state && state.compactionFailure]) {
      if (!f || typeof f !== "object" || !Number.isSafeInteger(f.taskId)) continue;
      if (!best || f.taskId > best.taskId) best = { taskId: f.taskId, error: str(f.error) };
    }
    return best;
  }
  /**
   * What the panel tells about PiP's compactions when a state comes (as app.js watchCompaction for the open session).
   * `seen`: the newest failed task id it knows (undefined: none learned yet - this PiP's first state only learns what
   * is there: shown before, or never the panel's; null: none); only a newer task is news (an older one comes back
   * when the server restarts: its pipCompact is memory, pi-durable's compactionFailure is kept). `pending`: a manual
   * compaction of the panel's - null (none), "post" (POST /compact not answered yet: its answer tells, so no failure
   * is told or learned meanwhile, not even by the first state), "told" (answered "failed" without its task - one
   * that carries it, Stage 3.5p, sets `seen` itself: the next newer failure is its own, learned and not told again;
   * with nothing learned before, the first failure there is) or the task id of
   * one still summarizing (answered 202: its failure or its end is told). -> { seen, pending, line: null | { key, params, kind: "info" | "error" } }.
   */
  function pipCompactNews(state, seen, pending) {
    const f = pipCompactFailure(state), fid = f ? f.taskId : null;
    let line = null;
    if (typeof pending === "number") {
      if (f && fid === pending) { line = { key: "ctx.compactFailed", params: { error: f.error }, kind: "error" }; seen = fid; pending = null; }
      else if (!(state && state.compacting)) { line = { key: "ctx.compacted", params: {}, kind: "info" }; pending = null; }
    }
    if (seen === undefined) {
      // (while the panel's request runs, not even the first state learns: the failure it shows may be the request's own)
      if (pending !== "post") { seen = fid; if (pending === "told" && fid !== null) pending = null; }
    } else if (fid !== null && (seen === null || fid > seen)) { // (only a newer task: pipCompact is the server's memory, compactionFailure outlives a restart)
      if (pending === "told") pending = null;
      else if (pending !== "post") line = { key: "pip.compactAutoFailed", params: { error: f.error }, kind: "error" };
      if (pending !== "post") seen = fid;
    }
    return { seen, pending, line };
  }
  api.registerShortcut("keys.general", "Alt A", "keys.pip");
  api.registerErrors({ pip_off: "err.pip_off" });
  api.registerCommand({ name: "pip", args: true }); // its runner: App.command("pip", …) in app.d/pip.js (no session needed)
  Object.assign(api, { PIP_ROWS, PIP_TOOLS, pipToolKey, pipRows, pipRefs, pipUnread, pipInfo, pipSwitch, pipShortcut, PIP_SIZE, pipSizeRead, pipSizeStep, pipSizeKey, pipModelLabel, pipModelOptions, pipCompactCmd, pipCompactFailure, pipCompactNews });
})(typeof window !== "undefined" ? window : globalThis);
