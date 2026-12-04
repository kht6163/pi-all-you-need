// ---- PiP (Stage 3.3i, D99; after pi-pocket (MIT) web/pip.js): the pure parts of the PiP panel in web/features/pip.
// PiP (Stage 3.3h, src/pip.ts) is one ordinary session that the panel streams beside the open one (App.auxStream "pip",
// docs/aux-streams.md); the panel draws its own short view of PiP's state, not the main log: pipRows folds the state's
// items into user bubbles, answers, one "steps" line per run of tool calls, PiP's report batches, notes and a working
// row (thinking left out, the last PIP_ROWS rows). pipRefs finds the session references (#12, [title](#12)) in PiP's
// text, which the panel turns into links; pipUnread says when the header button shows a dot; pipShortcut is Alt+A;
// PIP_GEO / pipGeoRead / pipGeoText / pipGeoCss / pipGeoDrag / pipGeoPlace / pipGeoKey are the window's geometry (Stage
// 3.6b); pipModelLabel / pipModelOptions are PiP's model chip and menu (Stage 3.4o); pipCompactCmd / pipCompactFailure /
// pipCompactNews are PiP's compaction from the panel (Stage 3.4p: "/compact" in its box, the lines its outcomes and
// failures give). Stage 3.5f (D118): PiP takes images (PIP_IMAGE_TYPES, at most PIP_MAX_IMAGES a message):
// pipImageFiles splits picked / dropped / pasted files, pipDragKind tells whether a drag may hold one, pipRows gives a
// user row its images (thumbnails).
export function install(root: any): void {
  const api = root.PiaynLib;
  /** The most rows the panel shows (the newest). */
  const PIP_ROWS = 80;
  /** PiP's own tools (src/pip.ts), each with its label in the panel's steps line (pip.tool.<name>). */
  const PIP_TOOLS = ["sessions", "session_read", "session_start", "session_send", "session_follow", "session_stop", "session_archive", "session_schedule"];
  /** A report's statuses (src/pip.ts PIP_REPORT_STATUSES); anything else reads as answered. */
  const PIP_REPORT_STATUSES = ["answered", "finished", "stopped", "failed", "gone"];
  const ID = /^\d{1,15}$/;
  /** The images PiP takes (Stage 3.5f; the server sniffs the bytes again: src/upload.ts imagesOnly) and how many a message. */
  const PIP_IMAGE_TYPES = ["image/png", "image/jpeg", "image/gif", "image/webp"];
  const PIP_MAX_IMAGES = 4;
  /** src/upload.ts STORED_NAME: a stored upload's name. */
  const STORED = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
  const str = (x: any) => (typeof x === "string" ? x : "");
  /** The label key of a tool in the steps line: PiP's own tools by name, any other its name as is (null). */
  const pipToolKey = (name: any) => (PIP_TOOLS.includes(name) ? `pip.tool.${name}` : null);
  /**
   * PiP's state (a session's full state from its stream) as the panel's rows, oldest first, each with a stable `key`
   * (lib.js itemKeys, so a refill keeps the nodes): { kind: "user", text, queued, mode, via, scheduled, attachments (how
   * many), images ([{ name, display }]: its images, Stage 3.5f), at? }, { kind: "answer", text, live, at? }, { kind: "steps", count, name (the last call's tool), running,
   * failed } for each run of tool calls (keyed by its first call), { kind: "report", reports: [{ sessionId, title,
   * status }], text }, { kind: "note", text, code, params }, and { kind: "working", compacting } while it works (before
   * the queued messages, as in the main log). Thinking is left out. Only the last `max` rows. `at` (Stage 3.4q): the
   * item's time when it has one (a number; a queued message has none), for the panel's message times.
   * `more(item, key, at)` (Stage 5.8s, D320: the preview of a subagent's session, app.d/peek.js): an item of another type
   * than those above may become a row of its own (returned; undefined: as before, a note when it has text). PiP gives none.
   */
  function pipRows(state: any, max = PIP_ROWS, more: any) {
    const items = state && Array.isArray(state.items) ? state.items.filter((it: any) => it && typeof it === "object") : [];
    const keys = api.itemKeys(items), rows: any = [];
    let steps: any = null, row;
    items.forEach((it: any, i: any) => {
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
        const list = Array.isArray(it.attachments) ? it.attachments : [];
        // (Stage 3.5f) its images, for thumbnails: stored names only, at most PIP_MAX_IMAGES
        const images = list.filter((a: any) => a && a.image === true && typeof a.name === "string" && STORED.test(a.name)).slice(0, PIP_MAX_IMAGES)
          .map((a: any) => ({ name: a.name, display: str(a.display) || a.name }));
        rows.push({ kind: "user", key, text: str(it.text), queued: !!it.queued, mode: it.queued ? str(it.mode) : "", via: it.via === "pip", scheduled: !!it.scheduled, attachments: list.length, images, ...at });
      } else if (it.type === "assistant") {
        if (str(it.text)) rows.push({ kind: "answer", key, text: it.text, live: !!it.live, ...at });
      } else if (it.type === "pip-report") {
        const reports = (Array.isArray(it.reports) ? it.reports : []).filter((r: any) => r && ID.test(String(r.sessionId)))
          .map((r: any) => ({ sessionId: String(r.sessionId), title: str(r.title), status: PIP_REPORT_STATUSES.includes(r.status) ? r.status : "answered" }));
        rows.push({ kind: "report", key, reports, text: str(it.text) });
      } else if (more && (row = more(it, key, at))) {
        rows.push(row);
      } else if (str(it.text)) {
        rows.push({ kind: "note", key, text: it.text, code: it.type === "note" ? str(it.code) : "", params: it.params && typeof it.params === "object" ? it.params : {} });
      }
    });
    if (state && (state.busy || state.compacting)) {
      const q = rows.findIndex((r: any) => r.kind === "user" && r.queued);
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
  function pipRefs(text: any) {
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
  const pipUnread = (pip: any, seen: any, open: any) => !open && !!pip && !pip.busy && typeof pip.endedAt === "number" && pip.endedAt > (Number(seen) || 0);
  /**
   * GET /api/pip's answer read safely: { enabled, id (a session id or null while none exists), busy, endedAt? }. An
   * answer without `enabled` reads as off.
   */
  function pipInfo(body: any) {
    const b = body && typeof body === "object" ? body : {};
    const id = b.id !== undefined && ID.test(String(b.id)) ? String(b.id) : null;
    return { enabled: b.enabled === true, id, busy: !!(id && b.busy === true), ...(id && typeof b.endedAt === "number" && Number.isFinite(b.endedAt) ? { endedAt: b.endedAt } : {}) };
  }
  /** Whether a list of extension switches (GET /api/extensions, `event: extensions`) has PiP's on; undefined: not in it. */
  function pipSwitch(body: any) {
    const row = body && Array.isArray(body.extensions) ? body.extensions.find((e: any) => e && e.id === "pip") : undefined;
    return row && typeof row.on === "boolean" ? row.on : undefined;
  }
  /**
   * Is this keydown Alt+A (open or close PiP)? By e.code, like Alt+E (lib.d/files.js filesShortcut): not with AltGr,
   * Ctrl, ⌘ or Shift, not on auto-repeat or during IME composition, and on a Mac not while typing (Option+A types å).
   */
  function pipShortcut(e: any, env: any = {}) {
    if (!e || e.repeat || e.isComposing || e.keyCode === 229) return false;
    if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || env.altGraph || (env.mac && env.typing)) return false;
    return String(e.code || "") === "KeyA";
  }
  // ---- the window's geometry (Stage 3.6b, D126; amends D110's steps): free px, moved by its head and resized from its
  // edges (web/features/pip); css.d/pip.css reads them as custom properties from the panel's own adopted stylesheets, written
  // only from pipGeoCss's text (integers, never other text: no inline style under the CSP). A geometry: { w?, h? } docked
  // (the bottom-right place of 3.3i / 3.4n) or { w?, h?, x, y, ax: "l"|"r", ay: "t"|"b" } floating (px from that corner).
  const PIP_GEO = Object.freeze({ minW: 320, minH: 360, defW: 400, defH: 600, max: 8192, gap: 8, topbar: 48, key: 20, slop: 4, dockSlop: 24 });
  /** An integer clamped to [lo, PIP_GEO.max]; anything else undefined. */
  const pipGeoInt = (v: any, lo: any) => (Number.isInteger(v) ? Math.max(lo, Math.min(PIP_GEO.max, v)) : undefined);
  /** A geometry from an object, field by field (never merged: a parsed "__proto__" stays out): sizes clamped, the place
   *  only when all four of x, y, ax, ay are good (else docked). Not an object: {}. */
  function pipGeoClean(o: any) {
    const g: any = {};
    if (!o || typeof o !== "object" || Array.isArray(o)) return g;
    const w = pipGeoInt(o.w, PIP_GEO.minW), h = pipGeoInt(o.h, PIP_GEO.minH);
    const x = pipGeoInt(o.x, 0), y = pipGeoInt(o.y, 0), ax = o.ax, ay = o.ay;
    if (w !== undefined) g.w = w;
    if (h !== undefined) g.h = h;
    if (x !== undefined && y !== undefined && (ax === "l" || ax === "r") && (ay === "t" || ay === "b")) {
      g.x = x;
      g.y = y;
      g.ax = ax;
      g.ay = ay;
    }
    return g;
  }
  /** JSON text to a plain object (not an array), else null. */
  function pipGeoParse(raw: any) {
    let v = null;
    try { v = typeof raw === "string" ? JSON.parse(raw) : null; } catch { v = null; }
    return v && typeof v === "object" && !Array.isArray(v) ? v : null;
  }
  /**
   * The stored geometry (localStorage piayn.pip.geo) read safely. Without one, 3.4n's stepped size (`legacy`:
   * piayn.pip.size {"w":k,"h":k}) in px: width 320 + 40k (k 0..10), height 360 + 40k (k 0..15). Anything else: {}.
   */
  function pipGeoRead(raw: any, legacy: any) {
    const o = pipGeoParse(raw);
    if (o) return pipGeoClean(o);
    const s = pipGeoParse(legacy), g: any = {};
    if (!s) return g;
    if (Number.isInteger(s.w)) g.w = PIP_GEO.minW + 40 * Math.max(0, Math.min(10, s.w));
    if (Number.isInteger(s.h)) g.h = PIP_GEO.minH + 40 * Math.max(0, Math.min(15, s.h));
    return g;
  }
  /** The text to store (keys w, h, x, y, ax, ay in that order; the default size left out), or null (the key goes). */
  function pipGeoText(geo: any) {
    const g: any = pipGeoClean(geo), out: any = {};
    if (g.w !== undefined && g.w !== PIP_GEO.defW) out.w = g.w;
    if (g.h !== undefined && g.h !== PIP_GEO.defH) out.h = g.h;
    if (g.ax) {
      out.x = g.x;
      out.y = g.y;
      out.ax = g.ax;
      out.ay = g.ay;
    }
    return Object.keys(out).length ? JSON.stringify(out) : null;
  }
  /**
   * The only CSS text the panel's stylesheets take, checked here (the sink: the caller is not trusted): each field read
   * once and kept only as an integer in [0, PIP_GEO.max]. `root`: the main column's room (`:root{--pip-pw:Npx}`, the
   * width), `box`: the window's values (`.pip{--pip-w:Npx;--pip-h:Npx;--pip-x:Npx;--pip-y:Npx;}`, those there are),
   * "" when none; `ax` / `ay`: the corner when the place is good (<body>'s data-pip-ax / data-pip-ay), else null.
   */
  function pipGeoCss(geo: any) {
    const o = geo && typeof geo === "object" ? geo : {};
    const n = (v: any) => (Number.isInteger(v) && v >= 0 && v <= PIP_GEO.max ? v : null);
    const w = n(o.w), h = n(o.h), x = n(o.x), y = n(o.y), ax = o.ax, ay = o.ay;
    const placed = x !== null && y !== null && (ax === "l" || ax === "r") && (ay === "t" || ay === "b");
    let box = "";
    if (w !== null) box += `--pip-w:${w}px;`;
    if (h !== null) box += `--pip-h:${h}px;`;
    if (placed) box += `--pip-x:${x}px;--pip-y:${y}px;`;
    return { root: w !== null ? `:root{--pip-pw:${w}px}` : "", box: box ? `.pip{${box}}` : "", ax: placed ? ax : null, ay: placed ? ay : null };
  }
  /**
   * (Stage 5.0s, #22; after pi-pocket (MIT) 83fb4e14) The docked window's lift above a grown composer, for the panel's
   * root stylesheet (the same sink as pipGeoCss): `:root{--pip-rise:Npx}` for an integer px in [0, 4000], rounded up to
   * an 8 px step (typing does not shake the window a pixel at a time); anything else "".
   */
  function pipRiseCss(px: any) {
    if (!Number.isInteger(px) || px < 0 || px > 4000) return "";
    return `:root{--pip-rise:${Math.ceil(px / 8) * 8}px}`;
  }
  /** A drawn rect's place: the corner nearest its centre (exactly in the middle: left / top) and the px from it. */
  function pipGeoPlace(rect: any, view: any) {
    const ax = rect.left + rect.width / 2 > view.w / 2 ? "r" : "l";
    const ay = rect.top + rect.height / 2 > view.h / 2 ? "b" : "t";
    const x = Math.max(0, Math.round(ax === "l" ? rect.left : view.w - (rect.left + rect.width)));
    const y = Math.max(0, Math.round(ay === "t" ? rect.top : view.h - (rect.top + rect.height)));
    return { x, y, ax, ay };
  }
  /**
   * A drag's geometry: `start` { rect (drawn at the press), geo (stored then) }, `kind` "move" or the edges it moves
   * ("n", "s", "e", "w", "ne", "nw", "se", "sw"), the pointer's (dx, dy), the screen `view` { w, h }. Kept inside the
   * screen under the top bar; at least 320 x 360 (less on a smaller screen). A move keeps the stored size (from docked:
   * the drawn one where the docked cap pressed it); a resize takes the drawn rect's new size on the axes it moves, the
   * stored one on the others, and on an axis the cap pressed (drawn smaller than stored) a drag that widens it (the pointer's
   * direction: the clamp may stop the edge) keeps the stored size.
   * Docked stays docked for its free sides (w, n, nw); anything else floats from the nearest corner.
   */
  function pipGeoDrag(start: any, kind: any, dx: any, dy: any, view: any) {
    const { minW, minH, defW, defH, gap, topbar } = PIP_GEO;
    const r = start.rect, geo = start.geo || {};
    const top0 = topbar + gap, sw = geo.w ?? defW, sh = geo.h ?? defH, docked = !geo.ax;
    const clamp = (v: any, lo: any, hi: any) => Math.max(lo, Math.min(hi, v));
    if (kind === "move") {
      const left = clamp(r.left + dx, gap, view.w - gap - r.width), top = clamp(r.top + dy, top0, view.h - gap - r.height);
      const w = docked ? Math.min(sw, Math.round(r.width)) : sw, h = docked ? Math.min(sh, Math.round(r.height)) : sh;
      return { w, h, ...pipGeoPlace({ left, top, width: r.width, height: r.height }, view) };
    }
    const minW2 = Math.min(minW, view.w - 2 * gap), minH2 = Math.min(minH, view.h - top0 - gap);
    let left = r.left, right = r.left + r.width, top = r.top, bottom = r.top + r.height;
    if (kind.includes("w")) left = clamp(left + dx, gap, right - minW2);
    if (kind.includes("e")) right = clamp(right + dx, left + minW2, view.w - gap);
    if (kind.includes("n")) top = clamp(top + dy, Math.min(top0, r.top), bottom - minH2); // (a docked top drawn above the bar's line stays)
    if (kind.includes("s")) bottom = clamp(bottom + dy, top + minH2, view.h - gap);
    // widening is the pointer's direction, not the result's: a clamped "taller" gesture on a capped axis keeps the stored size
    const keep = (widen: any, nv: any, drawn: any, stored: any) => (widen && stored > drawn ? Math.max(stored, nv) : nv);
    const w = /[ew]/.test(kind) ? keep(kind.includes("w") ? dx < 0 : dx > 0, Math.round(right - left), Math.round(r.width), sw) : sw;
    const h = /[ns]/.test(kind) ? keep(kind.includes("n") ? dy < 0 : dy > 0, Math.round(bottom - top), Math.round(r.height), sh) : sh;
    if (docked && (kind === "w" || kind === "n" || kind === "nw")) return { w, h };
    return { w, h, ...pipGeoPlace({ left, top, width: right - left, height: bottom - top }, view) };
  }
  /**
   * A key on the grip: an arrow moves the free edge 20 px (the side away from the corner it keeps: docked or ax "r" the
   * left edge, ax "l" the right one; ay "b" or docked the top, ay "t" the bottom) - { kind, dx, dy } for pipGeoDrag;
   * Shift+arrow moves the window 20 px ("move"); Home "reset". Anything else (another key, Alt / Ctrl / ⌘, IME
   * composition, Shift+Home) null: Esc goes on to the panel.
   */
  function pipGeoKey(e: any, geo: any) {
    if (!e || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return null;
    if (e.key === "Home") return e.shiftKey ? null : "reset";
    const k = PIP_GEO.key, g = geo || {};
    let dx = 0, dy = 0;
    if (e.key === "ArrowLeft") dx = -k;
    else if (e.key === "ArrowRight") dx = k;
    else if (e.key === "ArrowUp") dy = -k;
    else if (e.key === "ArrowDown") dy = k;
    else return null;
    if (e.shiftKey) return { kind: "move", dx, dy };
    if (dx) return { kind: g.ax === "l" ? "e" : "w", dx, dy: 0 };
    return { kind: g.ay === "t" ? "s" : "n", dx: 0, dy };
  }
  // ---- PiP's model (Stage 3.4o, D110): the chip under PiP's box and its own menu in the panel (web/features/pip), on PiP's
  // GET / POST /api/sessions/<id>/model like any session (the server keeps PiP out of code mode). The main #model-menu
  // stays the open session's.
  /**
   * The chip's name for PiP's model: `ref` as the stream's state has it ("provider/modelId": matched whole against the
   * rows' modelKey, never split at "/": ids may hold one) or as GET /model has it ({ provider, modelId }); its catalog
   * name when the list has it, else the id (a string: as is); nothing: "".
   */
  function pipModelLabel(ref: any, rows: any) {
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
  function pipModelOptions(rows: any, info: any, favorites: any, query: any) {
    const list = Array.isArray(rows) ? rows.filter((m) => m && typeof m.provider === "string" && typeof m.id === "string") : [];
    const i = info && typeof info === "object" ? info : {};
    const locked = i.pinned === true, own = i.modelSet === true, q = String(query ?? "");
    const cur = i.model && typeof i.model.provider === "string" && typeof i.model.modelId === "string" ? api.modelKey(i.model.provider, i.model.modelId) : "";
    const keep = api.filterModelRows(list, q), out = [];
    if (!q.trim()) out.push({ kind: "follow", key: "@follow", selected: !own, locked });
    for (const g of api.groupModelRows(list, favorites)) {
      const ms = g.models.filter((m: any) => keep.has(api.modelKey(m.provider, m.id)));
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
  function pipCompactCmd(text: any) {
    const m = /^\/compact(?:\s+([\s\S]*))?$/.exec(String(text ?? "").trim());
    return m ? { focus: (m[1] || "").trim() } : null;
  }
  /** PiP's newest failed compaction in its state: its own summary declined (pipCompact, Stage 3.4m) or pi-durable's compactionFailure, whichever task is newer; null: none. */
  function pipCompactFailure(state: any) {
    let best = null;
    for (const f of [state && state.pipCompact, state && state.compactionFailure]) {
      if (!f || typeof f !== "object" || !Number.isSafeInteger(f.taskId)) continue;
      if (!best || f.taskId > best.taskId) best = { taskId: f.taskId, error: str(f.error) };
    }
    return best;
  }
  /**
   * What the panel tells about PiP's compactions when a state comes (as web/features/ctx/flows.ts watchCompaction for the open session).
   * `seen`: the newest failed task id it knows (undefined: none learned yet - this PiP's first state only learns what
   * is there: shown before, or never the panel's; null: none); only a newer task is news (an older one comes back
   * when the server restarts: its pipCompact is memory, pi-durable's compactionFailure is kept). `pending`: a manual
   * compaction of the panel's - null (none), "post" (POST /compact not answered yet: its answer tells, so no failure
   * is told or learned meanwhile, not even by the first state), "told" (answered "failed" without its task - one
   * that carries it, Stage 3.5p, sets `seen` itself: the next newer failure is its own, learned and not told again;
   * with nothing learned before, the first failure there is) or the task id of
   * one still summarizing (answered 202: its failure or its end is told). -> { seen, pending, line: null | { key, params, kind: "info" | "error" } }.
   */
  function pipCompactNews(state: any, seen: any, pending: any) {
    const f: any = pipCompactFailure(state), fid = f ? f.taskId : null;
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
  /** Files picked, dropped or pasted on the panel (Stage 3.5f): { images (a type PiP takes), others }. */
  function pipImageFiles(files: any) {
    const images: any = [], others: any = [];
    for (const f of Array.from<any>(files || [])) (f && PIP_IMAGE_TYPES.includes(f.type) ? images : others).push(f);
    return { images, others };
  }
  /**
   * A drag over the panel (Stage 3.5f): "images" when it may hold an image PiP takes (a file of such a type, or of a
   * type the browser does not tell yet: the drop sorts them), "other" when its files are all something else, null with
   * no file (text, a link). Only "images" opens the drop: a browser fires no "drop" where the effect is "none".
   */
  function pipDragKind(dt: any) {
    if (!dt) return null;
    const items = Array.from(dt.items || []).filter((i: any) => i && i.kind === "file");
    const types = items.length ? items.map((i: any) => str(i.type)) : Array.from(dt.files || []).map((f: any) => str(f && f.type));
    if (types.length) return types.some((x) => x === "" || PIP_IMAGE_TYPES.includes(x)) ? "images" : "other";
    return Array.from(dt.types || []).includes("Files") ? "images" : null;
  }
  /**
   * (Stage 5.0u, #17, D271) A stored quote (JSON) read safely: pipQuoteItem of it, else null. Since Stage 5.6n the old
   * one-quote store (this tab's sessionStorage piayn.pip.quote) is read only to move it into the list.
   */
  function pipQuoteRead(raw: any) {
    let v = null;
    try { v = typeof raw === "string" ? JSON.parse(raw) : null; } catch { v = null; }
    return pipQuoteItem(v);
  }
  /**
   * (Stage 5.6n, D296) One quote of PiP's list read safely: { sid (1-15 digits, no leading 0), title (one line, 200 at
   * most), text (lib.d/quote-reply.js quoteCut: trimmed, 1500 at most, not blank) }, else null.
   */
  function pipQuoteItem(v: any) {
    if (!v || typeof v !== "object" || Array.isArray(v)) return null;
    const sid = v.sid, text = typeof v.text === "string" ? api.quoteCut(v.text) : "";
    if (typeof sid !== "string" || !/^[1-9]\d{0,14}$/.test(sid) || !text) return null;
    return { sid, title: typeof v.title === "string" ? v.title.replace(/\s+/g, " ").trim().slice(0, 200) : "", text };
  }
  /**
   * (Stage 5.6n, D296) PiP's quotes: one list in localStorage piayn.pip.quotes ([{sid, title, text}], QUOTES_MAX), kept
   * across reloads and tabs as the composer's per session (piayn.quotes.<id>; not that prefix: pruneDrafts would drop
   * it). The same passage of the same session once (pipQuoteKey); the list helpers are quote-reply's with that key.
   */
  const PIP_QUOTES_KEY = "piayn.pip.quotes";
  /** (Stage 5.0u) The one quote a tab kept before (sessionStorage), moved into the list once (pipQuotesMigrate). */
  const PIP_OLD_QUOTE_KEY = "piayn.pip.quote";
  const pipQuoteKey = (q: any) => (q && typeof q.sid === "string" && typeof q.text === "string" && q.text ? `${q.sid}\n${q.text}` : "");
  const pipQuotesClean = (list: any) => api.cleanQuotes((Array.isArray(list) ? list : []).map(pipQuoteItem).filter(Boolean), pipQuoteKey);
  /** PiP's quotes from `storage` ([] when none, unreadable or broken; bad items left out). */
  function readPipQuotes(storage: any) {
    try { return pipQuotesClean(JSON.parse((storage && storage.getItem(PIP_QUOTES_KEY)) || "[]")); } catch { return []; }
  }
  /** Stores them (an empty list removes the key). false: storage refused it. */
  function writePipQuotes(storage: any, list: any) {
    try {
      if (!storage) return false;
      const c = pipQuotesClean(list);
      if (c.length) storage.setItem(PIP_QUOTES_KEY, JSON.stringify(c)); else storage.removeItem(PIP_QUOTES_KEY);
      return true;
    } catch { return false; }
  }
  /** The old stored quote (its raw value) in front of `list`: { list, moved } (not a quote: the list as it is, moved false). */
  function pipQuotesMigrate(raw: any, list: any) {
    const q = pipQuoteRead(raw);
    return q ? { list: pipQuotesClean([q, ...(Array.isArray(list) ? list : [])]), moved: true } : { list: pipQuotesClean(list), moved: false };
  }
  /** POST /messages' about.sessions for the quotes sent: each one's session, in order (src/features/pip.ts). */
  const aboutSessions = (list: any) => (Array.isArray(list) ? list.map((q) => q.sid) : []);
  api.registerShortcut("keys.general", "Alt A", "keys.pip");
  api.registerCommand({ name: "pip", args: true }); // its runner: the legacy command("pip", …) in web/features/pip/index.ts (no session needed)
  Object.assign(api, { PIP_ROWS, PIP_TOOLS, PIP_IMAGE_TYPES, PIP_MAX_IMAGES, pipImageFiles, pipDragKind, pipToolKey, pipRows, pipRefs, pipUnread, pipInfo, pipSwitch, pipShortcut, PIP_GEO, pipGeoRead, pipGeoText, pipGeoCss, pipRiseCss, pipGeoDrag, pipGeoPlace, pipGeoKey, pipModelLabel, pipModelOptions, pipCompactCmd, pipCompactFailure, pipCompactNews, pipQuoteRead, pipQuoteItem, pipQuoteKey, PIP_QUOTES_KEY, PIP_OLD_QUOTE_KEY, readPipQuotes, writePipQuotes, pipQuotesMigrate, aboutSessions });
}
