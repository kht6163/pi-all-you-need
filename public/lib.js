// piayn UI helpers without page side effects (loaded before app.js; unit-tested under bun with a tiny fake DOM).
// Exposes globalThis.PiaynLib. Nothing here ever parses HTML: every node is built with createElement/createTextNode.
"use strict";
(function (root) {
  // The exports (globalThis.PiaynLib). Each section adds its own names with Object.assign(api, {…}) right after its code,
  // so a new feature adds a line next to its code instead of editing one shared export list (Stage 3.0e). A new
  // feature's section goes next to its nearest related section (below the registry declarations it calls), not at the
  // end of the file: two branches that both append there conflict. Or it goes in a fragment of its own, public/lib.d/*.js
  // (Stage 3.0h, appended after this file; see public/lib.d/README.md): the register* functions are exported for it.
  const api = {};
  // UI texts come from the i18n runtime (public/i18n.js + public/i18n/*.js), looked up at call time so a language
  // switch applies to everything built afterwards. Without the runtime (never in the page) a key shows as itself.
  const t = (key, params) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);
  const I18N = () => root.PiaynI18n;
  /**
   * Stable keys for the state items the server sends on every change. Only tool calls carry an id, so every other item
   * is keyed by the nearest preceding tool id plus its offset and type ("t:abc/1:assistant"). Server-side windowing
   * (the last 400 items) or a live answer turning into a stored one keeps these keys. Queued inputs get "q:<submission
   * id>" (withdrawing a middle one does not shift the later keys and rebuild their bubbles); "q:<n>" without an id.
   */
  function itemKeys(items) {
    let anchor = "s", n = 0, q = 0;
    const seen = new Set();
    return items.map((it) => {
      let key;
      if (it.type === "tool" && it.id) { anchor = `t:${it.id}`; n = 0; key = anchor; }
      else if (it.queued) key = it.id ? `q:${it.id}` : `q:${q++}`;
      else key = `${anchor}/${n++}:${it.type}`;
      while (seen.has(key)) key += "'"; // never two nodes with one key
      seen.add(key);
      return key;
    });
  }

  /**
   * Keyed in-place update of parent's children: nodes are matched by node.dataset.key; a node whose signature changed
   * is passed to update(node, item); new keys get make(item, key, parent); vanished keys are removed; order is fixed
   * with the fewest insertBefore calls for append-mostly lists. Unchanged nodes are not touched at all (open <details>,
   * text selection and scroll inside them survive). A vanished node that make / update moved elsewhere (a tool-call
   * group adopting its members, adoptNodes) is left where it went. Returns counts for tests.
   */
  function reconcile(parent, keys, items, sigs, make, update) {
    const old = new Map();
    for (const c of Array.from(parent.children)) if (c.dataset && c.dataset.key !== undefined) old.set(c.dataset.key, c); else c.remove();
    const want = [];
    const stats = { created: 0, updated: 0, removed: 0, kept: 0, placed: 0 };
    for (let i = 0; i < keys.length; i++) {
      let node = old.get(keys[i]);
      if (node) {
        old.delete(keys[i]);
        if (node.__sig !== sigs[i]) { update(node, items[i]); stats.updated++; } else stats.kept++;
      } else {
        node = make(items[i], keys[i], parent);
        node.dataset.key = keys[i];
        stats.created++;
      }
      node.__sig = sigs[i];
      want.push(node);
    }
    for (const n of old.values()) if (n.parentNode === parent) { n.remove(); stats.removed++; }
    let cur = parent.firstChild;
    for (const n of want) {
      if (n === cur) cur = n.nextSibling;
      else { parent.insertBefore(n, cur); stats.placed++; }
    }
    return stats;
  }
  /**
   * Moves `from`'s children keyed by one of `keys` (dataset.key) into `to`, the same node objects: a card that joins a
   * tool-call group keeps what lives only on its node (opened by hand, a folded code block, scroll inside it). Order
   * is left to the reconcile of `to` that follows. Returns how many moved.
   */
  function adoptNodes(from, keys, to) {
    if (!from || !to || from === to) return 0;
    const want = new Set(keys);
    let moved = 0;
    for (const c of Array.from(from.children)) if (c.dataset && want.has(c.dataset.key)) { to.appendChild(c); moved++; }
    return moved;
  }
  Object.assign(api, { itemKeys, reconcile, adoptNodes });


  // ---- tool cards ---------------------------------------------------------------------------------------------------
  // verb / badge are dictionary keys (translated when a card is filled, not here at load time)
  const TOOL = {
    bash: { icon: "terminal", verb: "tool.verb.bash" }, read: { icon: "file", verb: "tool.verb.read" },
    write: { icon: "file-plus", verb: "tool.verb.write" }, edit: { icon: "pencil", verb: "tool.verb.edit" },
    codemode: { icon: "code", verb: "tool.verb.codemode" },
  };
  /** A script's call rows: status icons (a cancelled call: stopped). */
  const CALL_STATUS = { pending: "clock", running: "loader", ok: "check", error: "alert", cancelled: "circle-stop" };
  const STATUS = {
    pending: { icon: "clock" }, running: { icon: "loader" }, done: { icon: "check" },
    error: { icon: "alert", badge: "tool.badge.error", tone: "danger" },
    interrupted: { icon: "triangle-alert", badge: "tool.badge.interrupted", tone: "warning" },
    aborted: { icon: "circle-stop", badge: "tool.badge.aborted", tone: "muted" },
  };
  /**
   * Cards start collapsed once completed; running ones and failures (error, interrupted) are expanded. `fold`: Settings
   * > General > Thinking's "Keep activity folded" (Stage 3.9z2, D185, foldActivityChoice): every card starts folded.
   */
  const toolOpen = (status, fold) => !fold && (status === "running" || status === "error" || status === "interrupted");

  /**
   * Line diff of one replacement: shared leading/trailing lines are context, the rest is removed/added.
   * Returns [{t: "ctx"|"del"|"add", s}].
   */
  function lineDiff(oldText, newText) {
    const a = String(oldText ?? "").split("\n"), b = String(newText ?? "").split("\n");
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let q = 0;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const out = [];
    for (let i = 0; i < p; i++) out.push({ t: "ctx", s: a[i] });
    for (let i = p; i < a.length - q; i++) out.push({ t: "del", s: a[i] });
    for (let i = p; i < b.length - q; i++) out.push({ t: "add", s: b[i] });
    for (let i = a.length - q; i < a.length; i++) out.push({ t: "ctx", s: a[i] });
    return out;
  }

  const MAX_DIFF_LINES = 400;
  /** Counts a hunk's added and removed lines (add / del). */
  const countHunk = (h) => Object.assign(h, { add: h.lines.filter((l) => l.t === "add").length, del: h.lines.filter((l) => l.t === "del").length });
  /**
   * An edit's real diff (Stage 2.4b; adapted from pi-pocket (MIT) web/diff-parse.js parseEditDiff), as pi-durable's
   * edit tool writes it to the result's details.diff (the server sends it as the tool item's `diff`): `+12 text` added
   * at new line 12, `-12 text` removed from old line 12, ` 12 text` unchanged at old line 12 (numbers right-aligned),
   * and a line of only `...` where unchanged lines are left out. Every change is shown, so an unchanged line's new
   * number is its old one moved by the lines added and removed above it (`shift`, carried across gaps). Returns hunks
   * [{header, gap, numbered: true, lines: [{t: "ctx"|"del"|"add", s, o, n}], add, del, more: 0}], a new hunk after each
   * gap (gap: true when left-out lines come before it); [] when no line reads as the format.
   */
  function parseEditDiff(text) {
    const hunks = [];
    let hunk = null, shift = 0, gap = false;
    for (const line of String(text ?? "").replace(/\r\n/g, "\n").split("\n")) {
      // (s flag: `.` must also take U+2028 / U+2029, which pi-durable leaves inside a line)
      const m = /^([+\- ])\s*(\d+) (.*)$/s.exec(line) || /^([+\- ])\s*(\d+)$/.exec(line);
      if (!m) {
        // a line of `...` is a gap: the next line starts a new hunk. Any other line is not part of the diff.
        if (/^\s*\.\.\.\s*$/.test(line)) { hunk = null; gap = true; }
        continue;
      }
      const at = Number(m[2]), s = m[3] ?? "";
      let l;
      if (m[1] === "+") { l = { t: "add", s, n: at }; shift++; }
      else if (m[1] === "-") { l = { t: "del", s, o: at }; shift--; }
      else l = { t: "ctx", s, o: at, n: at + shift };
      if (!hunk) { hunk = { header: "", gap, numbered: true, lines: [], more: 0 }; hunks.push(hunk); gap = false; }
      hunk.lines.push(l);
    }
    return hunks.map(countHunk);
  }
  /**
   * A unified diff as a model writes it in a ```diff fence (Stage 2.4b; after pi-pocket (MIT) web/diff-parse.js
   * parseUnified): `@@ -a,b +c,d @@` starts a numbered hunk (its header the @@ line) whose lines count down b and d;
   * file headers (`diff --git`, `index`, `---`, `+++`, and modes / renames) and `\ No newline` are "meta" lines. Before
   * any @@ (a bare list of +/- lines) and after a bare `@@` / `@@ context @@` nothing is numbered: no numbers are made
   * up. `---` / `+++` inside a counted hunk are a removed `--` / added `++` line. Same hunk shape as parseEditDiff (lines may also be {t: "meta", s}).
   */
  function parseUnifiedDiff(text) {
    const hunks = [];
    let hunk = null, oldAt = 0, newAt = 0, oldLeft = 0, newLeft = 0;
    const open = (header, numbered) => { hunk = { header, gap: false, numbered, lines: [], more: 0 }; hunks.push(hunk); };
    const HUNK = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
    for (const line of String(text ?? "").replace(/\r\n/g, "\n").replace(/\n$/, "").split("\n")) {
      if (hunk && hunk.numbered && (oldLeft > 0 || newLeft > 0)) {
        // (tools that trim trailing spaces leave an unchanged empty line with no space at all)
        if (line[0] === " " || line === "") { hunk.lines.push({ t: "ctx", s: line.slice(1), o: oldAt++, n: newAt++ }); oldLeft--; newLeft--; continue; }
        if (line[0] === "+") { hunk.lines.push({ t: "add", s: line.slice(1), n: newAt++ }); newLeft--; continue; }
        if (line[0] === "-") { hunk.lines.push({ t: "del", s: line.slice(1), o: oldAt++ }); oldLeft--; continue; }
        // `\ No newline` after one side's last line: the hunk goes on (and the marker counts no line)
        if (line[0] === "\\") { hunk.lines.push({ t: "meta", s: line }); continue; }
      }
      const h = HUNK.exec(line);
      if (h) {
        oldLeft = h[2] === undefined ? 1 : Number(h[2]); newLeft = h[4] === undefined ? 1 : Number(h[4]);
        // a side with no lines (-4,0) names the line it comes after
        oldAt = oldLeft === 0 ? Number(h[1]) + 1 : Number(h[1]); newAt = newLeft === 0 ? Number(h[3]) + 1 : Number(h[3]);
        open(line, true);
        continue;
      }
      // a bare `@@` or `@@ context @@` (no numbers, as apply_patch-style fences write it) starts an unnumbered hunk
      if (/^@@(?:\s.*)?$/.test(line)) { open(line, false); continue; }
      if (line[0] === "\\" || /^(diff |index |--- |\+\+\+ |(old|new|deleted file|new file) mode |rename (from|to) |similarity index |Binary files )/.test(line)) {
        if (!hunk || hunk.numbered) open("", false);
        hunk.lines.push({ t: "meta", s: line });
        continue;
      }
      if (!hunk || (hunk.numbered && !(oldLeft > 0 || newLeft > 0))) open("", false);
      hunk.lines.push(line[0] === "+" ? { t: "add", s: line.slice(1) } : line[0] === "-" ? { t: "del", s: line.slice(1) } : { t: "ctx", s: line[0] === " " ? line.slice(1) : line });
    }
    return hunks.map(countHunk);
  }
  /** Hunks cut to `max` (MAX_DIFF_LINES) lines in all; `more` on the last one kept counts the rest (and `extra` more). */
  function capHunks(hunks, extra, max = MAX_DIFF_LINES) {
    const out = [];
    let left = max, dropped = 0;
    for (const h of hunks) {
      if (left <= 0) { dropped += h.lines.length; continue; }
      const kept = h.lines.length > left ? Object.assign({}, h, { lines: h.lines.slice(0, left) }) : h;
      dropped += h.lines.length - kept.lines.length;
      left -= kept.lines.length;
      out.push(kept);
    }
    const more = dropped + (Number(extra) || 0);
    if (more > 0 && out.length) out[out.length - 1] = Object.assign({}, out[out.length - 1], { more });
    return out;
  }
  /**
   * Hunks for edit ({edits: [{oldText, newText}]} or a single {oldText, newText}) and write ({content}) calls. An edit
   * whose result carries its real diff (the tool item's diff / diffMore, Stage 2.4b) shows that, with line numbers;
   * else (still running, failed, or stored before) the arguments' replacements.
   */
  function toolHunks(name, args, diff, diffMore) {
    const a = args || {};
    if (name === "edit" && typeof diff === "string") {
      const parsed = parseEditDiff(diff);
      if (parsed.length) return capHunks(parsed, diffMore);
    }
    if (name === "write" && typeof a.content === "string") {
      const lines = a.content.replace(/\n$/, "").split("\n");
      // lang: the write card's content is highlighted by file extension (hunkSegments); edit hunks get none
      return [{ header: t("tool.newFile"), lines: lines.slice(0, MAX_DIFF_LINES).map((s) => ({ t: "add", s })), more: Math.max(0, lines.length - MAX_DIFF_LINES), add: lines.length, del: 0, lang: langFromPath(a.path) }];
    }
    if (name !== "edit") return [];
    const edits = Array.isArray(a.edits) ? a.edits : a.oldText !== undefined || a.newText !== undefined ? [a] : [];
    return edits.map((e, i) => {
      const lines = lineDiff(e && e.oldText, e && e.newText);
      return {
        header: edits.length > 1 ? t("tool.editN", { n: i + 1, total: edits.length }) : "",
        lines: lines.slice(0, MAX_DIFF_LINES), more: Math.max(0, lines.length - MAX_DIFF_LINES),
        add: lines.filter((l) => l.t === "add").length, del: lines.filter((l) => l.t === "del").length,
      };
    });
  }

  const firstLine = (s) => s.replace(/\s*\n[\s\S]*$/, "");
  const jsonField = (s, name) => {
    const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)`).exec(s);
    if (!m) return undefined;
    try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
  };
  /**
   * The short target of one of a script's calls (src/codemode.ts compactTarget is the same; the server sends it as
   * `target`): `$ command` (first line) for bash, the path for read / write / edit, else compact JSON; 200 characters.
   */
  function compactTarget(name, args) {
    let a = args;
    if (typeof a === "string") {
      try { a = JSON.parse(a); } catch {
        const cmd = name === "bash" ? jsonField(a, "command") : undefined;
        const path = name !== "bash" ? jsonField(a, "path") : undefined;
        if (cmd !== undefined) return `$ ${firstLine(cmd)}`.slice(0, 200);
        if (path !== undefined) return path.slice(0, 200);
        return a.slice(0, 200);
      }
    }
    if (!a || typeof a !== "object") return a === undefined || a === null ? "" : String(a).slice(0, 200);
    if (name === "bash" && typeof a.command === "string") return `$ ${firstLine(a.command)}`.slice(0, 200);
    if ((name === "read" || name === "write" || name === "edit") && typeof a.path === "string") {
      return (name === "read" && a.offset !== undefined ? `${a.path} L${Number(a.offset) || 1}–` : a.path).slice(0, 200);
    }
    const s = JSON.stringify(a) || "";
    return s === "{}" ? "" : s.slice(0, 200);
  }
  /** The first line of a script that says something (not blank, not its "// @options:" line), cut to 120 characters. */
  function scriptHead(code) {
    for (const l of String(code ?? "").split("\n")) {
      const t = l.trim();
      if (t && !t.startsWith("// @options:")) return t.length > 120 ? `${t.slice(0, 119)}…` : t;
    }
    return "";
  }
  /** "1.2s" / "350ms" for a call's duration; "" when unknown. */
  function fmtDuration(ms) {
    const v = Number(ms);
    if (ms === undefined || ms === null || !Number.isFinite(v) || v < 0) return "";
    return v < 1000 ? `${Math.round(v)}ms` : `${(v / 1000).toFixed(1)}s`;
  }

  /** The working line's elapsed time: "7s", "2m 05s", "1h 02m" (whole seconds; "" for no time). */
  function fmtElapsed(ms) {
    const v = Number(ms);
    if (ms === undefined || ms === null || !Number.isFinite(v)) return "";
    const s = Math.max(0, Math.floor(v / 1000));
    if (s < 60) return `${s}s`;
    const p2 = (n) => String(n).padStart(2, "0");
    if (s < 3600) return `${Math.floor(s / 60)}m ${p2(s % 60)}s`;
    return `${Math.floor(s / 3600)}h ${p2(Math.floor(s / 60) % 60)}m`;
  }
  /**
   * The working line's clock in this browser's time: the state's live block (server ms: now, startedAt?, retry.at)
   * moved by the offset measured when it arrived (`receivedAt`, local ms), so a skewed client clock still counts right.
   * `seenAt`: when this tab first saw the work, the start when the server sent none. null without a live block.
   */
  function liveClock(live, receivedAt, seenAt) {
    if (!live || typeof live !== "object" || !Number.isFinite(live.now)) return null;
    const off = receivedAt - live.now;
    const start = Number.isFinite(live.startedAt) ? Math.min(receivedAt, live.startedAt + off) : seenAt;
    const r = live.retry;
    const retry = r && Number.isFinite(r.at) ? { at: r.at + off, attempt: Number(r.attempt) || 0, what: r.what === "compaction" ? "compaction" : "generation", error: String(r.error || "") } : undefined;
    // speed (Stage 2.5o): the running run's newest measured answer (agent.ts runSpeed), numbers only
    const speed = live.speed && typeof live.speed === "object" ? live.speed : undefined;
    return { start, retry, ...(speed ? { speed } : {}) };
  }
  /**
   * How fast an answer came (Stage 2.5o; adapted from pi-pocket (MIT) web/composer.js SpeedPart), from its speed
   * (agent.ts responseSpeed: ttftMs, tokensPerSec, output): `text` short ("42 tok/s", one decimal under 10; "TTFT 450ms"
   * for an answer that came in one flush), `title` every figure. null without a usable figure.
   */
  function speedView(sp) {
    if (!sp || typeof sp !== "object") return null;
    const ok = (x) => typeof x === "number" && Number.isFinite(x) && x >= 0;
    const tps = ok(sp.tokensPerSec) && sp.tokensPerSec > 0 ? sp.tokensPerSec : undefined;
    const ttft = ok(sp.ttftMs) ? sp.ttftMs : undefined;
    const out = ok(sp.output) && sp.output > 0 ? Math.round(sp.output) : undefined;
    if (tps === undefined && ttft === undefined) return null;
    const text = tps !== undefined ? t("answer.speedTps", { tps: tps < 9.95 ? tps.toFixed(1) : String(Math.round(tps)) }) : t("answer.speedTtft", { time: fmtDuration(ttft) });
    const title = [
      tps !== undefined ? t("answer.speedTitleTps", { tps: tps.toFixed(1) }) : "",
      ttft !== undefined ? t("answer.speedTitleTtft", { time: fmtDuration(ttft) }) : "",
      out !== undefined ? t("answer.speedTitleOutput", { count: out }) : "",
    ].filter(Boolean).join(" · ");
    return { text, title };
  }
  /**
   * What the working line says at local time `now`: `key` (the state, dictionary key: retrying > compacting > working
   * (`active`: the log shows a streaming answer or a running tool) > thinking), `wait` (seconds left of a backoff, 0 when it is over), `error` (why it retries), `elapsed` (fmtElapsed
   * since the start, "" without one).
   */
  function liveLine(clock, compacting, now, active) {
    const r = clock && clock.retry;
    const elapsed = clock && Number.isFinite(clock.start) ? fmtElapsed(now - clock.start) : "";
    const speed = speedView(clock && clock.speed);
    if (r) return { key: r.what === "compaction" ? "live.retryingCompaction" : "live.retrying", wait: Math.max(0, Math.ceil((r.at - now) / 1000)), attempt: r.attempt, error: r.error, elapsed, ...(speed ? { speed } : {}) };
    return { key: compacting ? "live.compacting" : active ? "live.working" : "chat.thinking", wait: 0, attempt: 0, error: "", elapsed, ...(speed ? { speed } : {}) };
  }

  /** What a tool card's summary row shows: icons, verb, target, an optional chip, +/- counts and a status badge. */
  function toolSummary(item) {
    const a = item.args || {};
    const tool = TOOL[item.name];
    const st = STATUS[item.status] || STATUS.pending;
    let target;
    if (item.name === "codemode") target = scriptHead(a.code);
    else if (item.name === "bash" && typeof a.command === "string") target = `$ ${a.command.replace(/\s*\n\s*/g, " ⏎ ")}`;
    else if (typeof a.path === "string") target = a.path;
    else target = JSON.stringify(a) === "{}" ? "" : JSON.stringify(a);
    let chip = "";
    if (item.name === "codemode" && Array.isArray(item.calls) && item.calls.length) chip = t("tool.calls", { count: item.calls.length + (Number(item.callsDropped) || 0) });
    if (item.name === "read" && (a.offset !== undefined || a.limit !== undefined)) {
      const from = Number(a.offset) || 1;
      chip = a.limit !== undefined ? `L${from}–${from + Number(a.limit) - 1}` : `L${from}–`;
    }
    // (the count is of the whole diff, also past what the card shows; the server's cut (diffMore) is not counted)
    const hunks = item.name === "edit" && typeof item.diff === "string" && item.diff ? parseEditDiff(item.diff) : [];
    if (!hunks.length) hunks.push(...toolHunks(item.name, a));
    const count = hunks.length ? { add: hunks.reduce((n, h) => n + h.add, 0), del: hunks.reduce((n, h) => n + h.del, 0) } : null;
    const verb = tool ? t(tool.verb) : item.name || t("tool.verb.generic");
    return { icon: tool ? tool.icon : "wrench", verb, statusIcon: st.icon, target, chip, count, badge: st.badge ? t(st.badge) : "", tone: st.tone || "" };
  }
  Object.assign(api, { TOOL, CALL_STATUS, toolOpen, lineDiff, parseEditDiff, parseUnifiedDiff, capHunks, toolHunks, compactTarget, scriptHead,
    fmtDuration, fmtElapsed, liveClock, speedView, liveLine, toolSummary });

  // ---- tool-call groups (Stage 2.5h; the idea and the summary line adapted from pi-pocket (MIT) web/turns.js
  // summarize and transcript.js ActivityGroup) -------------------------------------------------------------------------
  /** How a group's line counts a kind of call: its dictionary key, and the argument that makes two calls one thing. */
  const GROUP_KINDS = {
    read: { key: "toolGroup.read", by: "path" }, edit: { key: "toolGroup.edit", by: "path" }, write: { key: "toolGroup.write", by: "path" },
    bash: { key: "toolGroup.bash" }, codemode: { key: "toolGroup.codemode" },
  };
  /**
   * A group's calls in one line, in the order the model first did each kind: "Read 5 files, edited 2 files, ran 3
   * commands". Files are counted once per path (reading a.ts twice is one file), commands and scripts per call, any
   * other tool as "used <name> N times". Also how many calls failed (error), were interrupted (a stopped turn: a
   * warning on the cards, not a failure) and still run (pending, running). Only tool items count; the line carries no
   * arguments, only counts and tool names.
   */
  function groupSummary(members) {
    const parts = new Map();
    let tools = 0, failed = 0, interrupted = 0, running = 0;
    for (const it of members || []) {
      if (!it || it.type !== "tool") continue;
      tools++;
      if (it.status === "error") failed++;
      if (it.status === "interrupted") interrupted++;
      if (it.status === "pending" || it.status === "running") running++;
      const name = typeof it.name === "string" && it.name ? it.name : t("tool.verb.generic");
      const kind = Object.hasOwn(GROUP_KINDS, name) ? GROUP_KINDS[name] : null;
      const id = kind ? kind.key : `other:${name}`;
      // an MCP call (item.mcp, Stage 3.7i) shows the server's own tool name as its card does (lib.d/mcp.js mcpToolBadge:
      // clipped, control characters shown), not the exposed mcp__<server>__<tool>; the group stays keyed on the name
      const mcp = !kind && it.mcp && typeof api.mcpToolBadge === "function" ? api.mcpToolBadge(it) : null;
      const shown = mcp && mcp.tool ? mcp.tool : null;
      let p = parts.get(id);
      if (!p) parts.set(id, (p = { key: kind ? kind.key : "toolGroup.other", name: shown || name, things: new Set(), calls: 0 }));
      else if (shown && p.name === name) p.name = shown; // a running member came first (no item.mcp yet)
      const by = kind && kind.by && it.args ? it.args[kind.by] : undefined;
      if (typeof by === "string" && by) p.things.add(by); else p.calls++;
    }
    const list = [...parts.values()];
    let text = list.map((p) => t(p.key, { count: p.things.size + p.calls, name: p.name })).join(t("toolGroup.sep"));
    // a sentence's first letter ("Read 2 files"; a no-op in Korean, Japanese and Chinese), but never a tool's own name
    if (list.length && !(list[0].key === "toolGroup.other" && text.startsWith(list[0].name))) text = text.charAt(0).toUpperCase() + text.slice(1);
    return { text, tools, failed, interrupted, running };
  }
  /** Fewest tool calls in a row that fold under a group's line (one card is already one line). */
  const GROUP_MIN = 2;
  /**
   * The log's items with each run of GROUP_MIN or more tool calls in a row (thinking between and just before them
   * included) replaced by one group item {type: "group",
   * members, memberKeys, live, recent}. `keys` are the flat items' keys (itemKeys): the members keep them (the group's
   * body is reconciled with them), and the group is keyed "g:" + its first call's key, which stays the same while the
   * group grows and when a live answer is stored. live: a call is still pending or running. recent: after the last
   * (not queued) user message (`recent: false`: never, for earlier messages). Anything else (text, a note, a user
   * message, the working row, queued inputs) ends a run. Thinking after the run's last call stays in the group while
   * nothing but the working row, queued inputs or the end follows (the model is still between steps: a next call
   * would take it in anyway), and goes on alone once text or a note follows (it leads into the answer); so it leaves
   * the group's body once per run, not once per step. Returns {items, keys}.
   */
  function groupItems(items, keys, opts) {
    const allowRecent = !(opts && opts.recent === false);
    let lastUser = -1;
    items.forEach((it, i) => { if (it && it.type === "user" && !it.queued) lastUser = i; });
    const inRun = (it) => !!it && !it.queued && (it.type === "tool" || it.type === "thinking");
    const out = [], outKeys = [];
    let i = 0;
    while (i < items.length) {
      if (!inRun(items[i])) { out.push(items[i]); outKeys.push(keys[i]); i++; continue; }
      let j = i, lastTool = -1, firstTool = -1, n = 0;
      for (; j < items.length && inRun(items[j]); j++) if (items[j].type === "tool") { lastTool = j; if (firstTool < 0) firstTool = j; n++; }
      if (n >= GROUP_MIN) {
        const after = items[j], end = !after || after.type === "working" || after.queued ? j : lastTool + 1;
        const members = items.slice(i, end), memberKeys = keys.slice(i, end);
        const live = members.some((m) => m.type === "tool" && (m.status === "pending" || m.status === "running"));
        out.push({ type: "group", members, memberKeys, live, recent: allowRecent && i > lastUser });
        outKeys.push(`g:${keys[firstTool]}`);
        i = end; // (a trailing thinking item before the answer goes on alone)
      } else {
        for (; i < j; i++) { out.push(items[i]); outKeys.push(keys[i]); }
      }
    }
    return { items: out, keys: outKeys };
  }
  /**
   * Whether a group shows its calls: while it runs and in the newest turn, unless toggled by hand (`chosen`); `fold`
   * ("Keep activity folded", Stage 3.9z2): folded until opened by hand, also while it runs.
   */
  const groupOpen = (group, chosen, fold) => (typeof chosen === "boolean" ? chosen : !fold && !!(group && (group.live || group.recent)));
  Object.assign(api, { groupSummary, GROUP_MIN, groupItems, groupOpen });

  // ---- a long group's newest steps (Stage 3.8d, D147; adapted from pi-pocket (MIT) 0.20.0 transcript.js ActivityGroup
  // GROUP_STEPS / wholeGroups): a long run of the agent alone can be a hundred steps or more, and every group after the
  // last person's message is open, so opening that session drew thousands of nodes (froze on a phone).
  /** How many of a group's members (tool calls and the thinking between them) its body draws until it shows whole. */
  const GROUP_STEPS = 24;
  /**
   * The part of a group's body that is drawn: its newest GROUP_STEPS members, or all of them when `whole` (shown in full
   * by hand or by a jump to one of its items, for as long as the page is open). hidden: how many of the oldest are left
   * out (the "Show N earlier steps" count). The keys are the members' own (memberKeys, sliced): every member is keyed as
   * before, so nothing re-keys when the rest shows and a step moving into the drawn part keeps its key while the run
   * grows. Returns {members, keys, hidden}.
   */
  function groupCut(group, whole) {
    const members = (group && Array.isArray(group.members)) ? group.members : [];
    const keys = (group && Array.isArray(group.memberKeys)) ? group.memberKeys : [];
    const hidden = whole ? 0 : Math.max(0, members.length - GROUP_STEPS);
    return { members: members.slice(hidden), keys: keys.slice(hidden), hidden };
  }
  /** Whether a group leaves out (groupCut) an item of stored entry `entryId`: a jump to it must show the group whole. */
  function groupHides(group, whole, entryId) {
    const hidden = groupCut(group, whole).hidden;
    for (let i = 0; i < hidden; i++) { const m = group.members[i]; if (m && m.entryId === entryId) return true; }
    return false;
  }
  Object.assign(api, { GROUP_STEPS, groupCut, groupHides });

  // ---- syntax highlighting ------------------------------------------------------------------------------------------
  // Offline, no library. One forward scan per block, no backtracking: every rule either consumes at least one character
  // or falls through to "plain"; closers are found with indexOf / sticky regexes from the current position, so a run of
  // unterminated openers ('"' x 20K, "/*" x 10K) is consumed once (an unterminated block comment or multi-line string
  // runs to the end, a single-line string to the end of its line). Output: [cls, text] segments, cls one of the fixed
  // classes below ("" = plain); appendSegs maps cls through HL_CLASS, never to anything taken from the input.
  // A streaming (still open) fence changes its source on every tick and is re-highlighted each time, so the caps bound
  // that per-tick cost (about 1-2 ms of lexing for 20K characters). Finished blocks are not re-highlighted: fillMarkdown
  // passes the shown sources and blocks() skips a fence whose source is unchanged. Accepted limits: js regex literals are not
  // recognized (a /"/ starts a string that ends at the newline, so the damage stays on that line), template ${} is not
  // parsed, nested rust block comments are not tracked.
  const HL_MAX_CHARS = 20000, HL_MAX_LINES = 1000; // above either: one plain text node (no highlighting)
  const words = (s) => new Set(s.split(" "));
  const JS_KW = words("break case catch class const continue debugger default delete do else export extends finally for from function if import in instanceof let new of return static super switch this throw try typeof var void while with yield async await as interface type enum implements declare readonly private protected public abstract namespace keyof infer satisfies is asserts");
  const LANGS = {
    js: { line: "//", block: true, q: "\"'`", multi: "`", kw: JS_KW, lit: words("true false null undefined NaN Infinity"), caps: true, fn: true, at: true },
    json: { line: "//", block: true, q: "\"", kw: new Set(), lit: words("true false null"), key: true },
    py: { hash: true, q: "\"'", triple: true, kw: words("and as assert async await break class continue def del elif else except finally for from global if import in is lambda nonlocal not or pass raise return try while with yield match case"), lit: words("True False None"), caps: true, fn: true, at: true },
    sh: { hash: true, q: "\"'", multi: "\"'", noesc: "'", kw: words("if then else elif fi for while until do done case esac function in return export local readonly declare select time unset shift exit break continue"), lit: new Set(), dollar: true },
    go: { line: "//", block: true, q: "\"'`", multi: "`", noesc: "`", kw: words("break case chan const continue default defer else fallthrough for func go goto if import interface map package range return select struct switch type var"), lit: words("true false nil iota"), types: words("bool byte complex64 complex128 error float32 float64 int int8 int16 int32 int64 rune string uint uint8 uint16 uint32 uint64 uintptr any"), caps: true, fn: true },
    rust: { line: "//", block: true, q: "\"", multi: "\"", rustq: true, kw: words("as async await break const continue crate dyn else enum extern fn for if impl in let loop match mod move mut pub ref return self Self static struct super trait type unsafe use where while"), lit: words("true false"), types: words("i8 i16 i32 i64 i128 isize u8 u16 u32 u64 u128 usize f32 f64 bool char str String Vec Option Result Box"), caps: true, fn: true, macro: true },
    css: { block: true, q: "\"'", kw: new Set(), lit: new Set(), css: true },
    sql: { line: "--", block: true, q: "'\"", ci: true, kw: words("select from where insert into values update set delete create table drop alter add column join left right inner outer full cross on as and or not is in exists like ilike between group by order having limit offset union all distinct case when then else end primary key foreign references index view returning with begin commit rollback default unique check if asc desc trigger function procedure replace temporary"), lit: words("true false null") },
    yaml: { hash: true, q: "\"'", kw: new Set(), lit: words("true false null yes no on off ~"), yaml: true },
    // Stage 2.5p: the keyword lists below are adapted from pi-pocket (MIT) web/highlight.js. Flags: pre ("#include" at
    // a line's start is meta), mkvar ($(VAR) / $@), lineKey ("key =" / "target:" at a line's start, toml / makefile),
    // kwStart (keywords only as a line's first word: Dockerfile instructions), longCom (lua --[[ ]] and [[ ]]).
    // Accepted limits: lua long brackets with "=" levels, C# verbatim / interpolated strings, kotlin / swift / ruby / php
    // string interpolation, ruby heredocs and %w() literals are not recognized; swift block comments do not nest.
    java: { line: "//", block: true, q: "\"'", triple: true, kw: words("abstract assert break case catch class const continue default do else enum extends final finally for goto if implements import instanceof interface native new package private protected public return static strictfp super switch synchronized this throw throws transient try volatile while record sealed permits var yield"), lit: words("true false null"), types: words("boolean byte char short int long float double void String Object Integer Long Double Boolean List Map Set"), caps: true, fn: true, at: true },
    kotlin: { line: "//", block: true, q: "\"'", triple: true, kw: words("abstract actual annotation as break by catch class companion const constructor continue crossinline data delegate do dynamic else enum expect external final finally for fun get if import in infix init inline inner interface internal is lateinit noinline object open operator out override package private protected public reified return sealed set super suspend tailrec this throw try typealias val var vararg when where while"), lit: words("true false null"), types: words("Int Long Short Byte Double Float Boolean Char String Unit Any Nothing List Map Set Array"), caps: true, fn: true, at: true },
    c: { line: "//", block: true, q: "\"'", pre: true, kw: words("auto break case const continue default do else enum extern for goto if inline register restrict return sizeof static struct switch typedef union volatile while _Alignas _Alignof _Atomic _Generic _Noreturn _Static_assert _Thread_local"), lit: words("true false NULL"), types: words("char double float int long short signed unsigned void bool _Bool _Complex size_t ssize_t ptrdiff_t int8_t int16_t int32_t int64_t uint8_t uint16_t uint32_t uint64_t FILE"), fn: true },
    cpp: { line: "//", block: true, q: "\"'", pre: true, kw: words("alignas alignof and asm auto bitand bitor break case catch class concept const consteval constexpr constinit const_cast continue co_await co_return co_yield decltype default delete do dynamic_cast else enum explicit export extern for friend goto if inline mutable namespace new noexcept not operator or private protected public register reinterpret_cast requires return sizeof static static_assert static_cast struct switch template this thread_local throw try typedef typeid typename union using virtual volatile while xor override final"), lit: words("true false nullptr NULL"), types: words("bool char char8_t char16_t char32_t double float int long short signed unsigned void wchar_t size_t string vector map set unique_ptr shared_ptr std"), caps: true, fn: true },
    csharp: { line: "//", block: true, q: "\"'", pre: true, kw: words("abstract as async await base break case catch checked class const continue default delegate do else enum event explicit extern finally fixed for foreach goto if implicit in interface internal is lock namespace new operator out override params private protected public readonly record ref return sealed sizeof stackalloc static struct switch this throw try typeof unchecked unsafe using virtual volatile while yield var get set init required"), lit: words("true false null"), types: words("bool byte sbyte char decimal double float int uint long ulong short ushort object string void dynamic nint nuint"), caps: true, fn: true },
    php: { line: "//", hash: true, block: true, q: "\"'", multi: "\"'", ci: true, dollar: true, kw: words("abstract and array as break callable case catch class clone const continue declare default do echo else elseif empty enddeclare endfor endforeach endif endswitch endwhile enum eval exit extends final finally fn for foreach function global goto if implements include include_once instanceof insteadof interface isset list match namespace new or print private protected public readonly require require_once return static switch throw trait try unset use var while xor yield"), lit: words("true false null") , fn: true },
    ruby: { hash: true, q: "\"'`", multi: "\"'`", kw: words("alias and begin break case class def defined do else elsif end ensure for if in module next not or redo rescue retry return self super then undef unless until when while yield require require_relative attr_reader attr_writer attr_accessor private protected public raise"), lit: words("true false nil"), caps: true, fn: true, at: true },
    toml: { hash: true, q: "\"'", triple: true, noesc: "'", kw: new Set(), lit: words("true false inf nan"), lineKey: "=" },
    swift: { line: "//", block: true, q: "\"", triple: true, kw: words("actor as associatedtype async await break case catch class continue convenience default defer deinit didSet do else enum extension fallthrough fileprivate final for func get guard if import in indirect infix init inout internal is lazy let mutating nonmutating open operator optional override postfix precedencegroup prefix private protocol public repeat required rethrows return self Self set some static struct subscript super switch throws throw try typealias unowned var weak where while willSet"), lit: words("true false nil"), types: words("Int Int8 Int16 Int32 Int64 UInt UInt8 UInt16 UInt32 UInt64 Double Float Bool String Character Array Dictionary Set Optional Any AnyObject Void"), caps: true, fn: true, at: true },
    lua: { line: "--", longCom: true, q: "\"'", kw: words("and break do else elseif end for function goto if in local not or repeat return then until while"), lit: words("true false nil"), fn: true },
    dockerfile: { hash: true, q: "\"'", ci: true, dollar: true, kwStart: true, kw: words("from run cmd label maintainer expose env add copy entrypoint volume user workdir arg onbuild stopsignal healthcheck shell"), lit: new Set() },
    makefile: { hash: true, mkvar: true, lineKey: ":", kw: words("ifeq ifneq ifdef ifndef else endif include -include sinclude define endef export unexport override private vpath"), lit: new Set(), q: "" },
  };
  const ALIAS = { javascript: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", typescript: "js", tsx: "js", mts: "js", cts: "js", jsonc: "json", json5: "json", python: "py", py3: "py", bash: "sh", shell: "sh", zsh: "sh", console: "sh", shellscript: "sh", golang: "go", rs: "rust", scss: "css", less: "css", yml: "yaml", htm: "html", xml: "html", svg: "html", vue: "html", patch: "diff",
    kt: "kotlin", kts: "kotlin", h: "c", "c++": "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cs: "csharp", "c#": "csharp", rb: "ruby", docker: "dockerfile", containerfile: "dockerfile", make: "makefile", mk: "makefile", mak: "makefile", gnumakefile: "makefile", psql: "sql", mysql: "sql", sqlite: "sql", postgresql: "sql", plsql: "sql" };
  /** Canonical highlighter id for a fence info string ("TS" -> "js"), or "" (no highlighting). Own keys only. */
  function hlLang(name) {
    const n = String(name || "").toLowerCase();
    const id = Object.hasOwn(ALIAS, n) ? ALIAS[n] : n;
    return Object.hasOwn(LANGS, id) || id === "html" || id === "diff" ? id : "";
  }
  const EXT = { js: "js", jsx: "js", mjs: "js", cjs: "js", ts: "js", tsx: "js", mts: "js", cts: "js", json: "json", jsonc: "json", py: "py", sh: "sh", bash: "sh", zsh: "sh", go: "go", rs: "rust", css: "css", scss: "css", less: "css", html: "html", htm: "html", xml: "html", svg: "html", vue: "html", diff: "diff", patch: "diff", yaml: "yaml", yml: "yaml", sql: "sql",
    java: "java", kt: "kotlin", kts: "kotlin", c: "c", h: "c", cpp: "cpp", cc: "cpp", cxx: "cpp", hpp: "cpp", hh: "cpp", hxx: "cpp", cs: "csharp", php: "php", rb: "ruby", rake: "ruby", gemspec: "ruby", toml: "toml", swift: "swift", lua: "lua", dockerfile: "dockerfile", mk: "makefile", mak: "makefile" };
  // files known by their name, not an extension (pi-pocket (MIT) web/highlight.js matches dockerfile the same way)
  const NAMED = [[/^(?:docker|container)file(?:\.[\w.-]+)?$/i, "dockerfile"], [/^(?:gnu)?makefile$/i, "makefile"], [/^(?:gemfile|rakefile|podfile|vagrantfile)$/i, "ruby"]];
  /** Highlighter id for a file path by its extension ("src/a.ts" -> "js") or its name ("Makefile"), or "". */
  function langFromPath(path) {
    const s = String(path || ""), name = s.slice(s.lastIndexOf("/") + 1);
    for (const [re, id] of NAMED) if (re.test(name)) return id;
    const m = /\.([A-Za-z0-9]{1,10})$/.exec(name);
    return m && Object.hasOwn(EXT, m[1].toLowerCase()) ? EXT[m[1].toLowerCase()] : "";
  }
  const IDENT = /[A-Za-z_$][\w$]*/y, IDENT_NO$ = /[A-Za-z_]\w*/y, WORD_DASH = /[A-Za-z_][\w-]*/y, HEX = /#[\da-fA-F]{3,8}\b/y;
  const NUM = /0[xX][\da-fA-F_]+[a-zA-Z]*|0[bBoO][\d_]+[a-zA-Z]*|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d[\d_]*)(?:[eE][+-]?\d+)?[a-zA-Z%]*/y;
  const RUST_CHAR = /'(?:\\(?:x[\da-fA-F]{2}|u\{[\da-fA-F]{1,6}\}|.)|[^\\'\n])'/y, LIFETIME = /'[A-Za-z_]\w*/y;
  const SH_VAR = /\$(?:\{[^}\n]{0,256}\}|[A-Za-z_]\w*|[0-9@#?*!$-])/y;
  const MK_PREFIX = /(?:export|unexport|override|private)(?=[ \t])/y; // makefile: before "VAR = x" (highlight)
  const MK_VAR = /\$(?:\([^)\n]{0,256}\)|\{[^}\n]{0,256}\}|[^\s])/y; // $(VAR) ${VAR} $@ $< $$
  /** Whether the indentation before position i (on its line) has a tab. */
  const tabIndented = (code, i) => { let b = i; while (b > 0 && (code[b - 1] === " " || code[b - 1] === "\t")) { if (code[b - 1] === "\t") return true; b--; } return false; };
  const isIdStart = (c) => (c >= "a" && c <= "z") || (c >= "A" && c <= "Z") || c === "_";
  const isDigit = (c) => c >= "0" && c <= "9";

  // The file viewer shows files up to 512 KiB (src/view.ts VIEW_BYTES): a bigger budget than a chat block's, as a
  // viewed file is highlighted once, not on every streaming tick; above it only the first lines are highlighted.
  const VIEW_HL_CHARS = 200000, VIEW_HL_LINES = 5000;
  /**
   * highlight() for the file viewer: the whole file within VIEW_HL_CHARS / VIEW_HL_LINES, else the first whole lines
   * that fit, highlighted, then the rest as one plain segment; null for an unknown language.
   */
  function highlightFile(lang, code) {
    code = String(code ?? "");
    if (!hlLang(lang)) return null;
    let cut = Math.min(code.length, VIEW_HL_CHARS), lines = 0;
    for (let k = code.indexOf("\n"); k >= 0 && k < cut; k = code.indexOf("\n", k + 1)) if (++lines >= VIEW_HL_LINES) { cut = k + 1; break; }
    if (cut < code.length) { const nl = code.lastIndexOf("\n", cut - 1); if (nl >= 0) cut = nl + 1; } // not mid-line
    const segs = highlight(lang, code.slice(0, cut), { maxChars: VIEW_HL_CHARS, maxLines: VIEW_HL_LINES + 1 });
    if (!segs || cut >= code.length) return segs;
    const last = segs[segs.length - 1];
    if (last && last[0] === "") last[1] += code.slice(cut); else segs.push(["", code.slice(cut)]);
    return segs;
  }
  /**
   * [cls, text] segments of `code` in language `lang` (a fence info / hlLang id), or null: unknown language or over the
   * caps (HL_MAX_*, a chat block's; `caps` {maxChars, maxLines} sets others: the file viewer's, highlightFile).
   */
  function highlight(lang, code, caps) {
    const id = hlLang(lang);
    code = String(code ?? "");
    const maxChars = caps && caps.maxChars > 0 ? caps.maxChars : HL_MAX_CHARS, maxLines = caps && caps.maxLines > 0 ? caps.maxLines : HL_MAX_LINES;
    if (!id || code.length > maxChars) return null;
    let lines = 1;
    for (let k = code.indexOf("\n"); k >= 0; k = code.indexOf("\n", k + 1)) if (++lines > maxLines) return null;
    const out = [];
    const emit = (cls, s) => {
      if (!s) return;
      const last = out[out.length - 1];
      if (last && last[0] === cls) last[1] += s; else out.push([cls, s]);
    };
    if (id === "diff") return diffSegs(code, emit, out);
    if (id === "html") return htmlSegs(code, emit, out);
    const L = LANGS[id], n = code.length;
    let i = 0, depth = 0, lineStart = true; // depth: css braces / toml's open array "["s; lineStart: only spaces / "- " since the last newline (yaml, pre, lineKey, kwStart)
    const toEol = (from) => { const e = code.indexOf("\n", from); return e < 0 ? n : e; };
    while (i < n) {
      const c = code[i];
      if (c === "\n") { emit("", c); i++; lineStart = true; continue; }
      if (c === " " || c === "\t") { emit("", c); i++; continue; }
      // a C preprocessor line / a toml [table] header (both only as a line's first token, the rest of the line at most).
      // A toml header: outside any array value (depth 0: "  [1, 2]," inside "a = [ ... ]" is a row) with only spaces or a
      // comment after its "]" / "]]"; anything else falls through to plain punctuation.
      if (L.pre && c === "#" && lineStart) { const e = toEol(i); emit("meta", code.slice(i, e)); i = e; lineStart = false; continue; }
      if (L.lineKey === "=" && c === "[" && lineStart && depth === 0) {
        const e = toEol(i); let r = i + 1;
        while (r < e && code[r] !== "]") r++;
        const end = r >= e ? e : code[r + 1] === "]" ? r + 2 : r + 1;
        if (/^[ \t]*(#|$)/.test(code.slice(end, e))) { emit("meta", code.slice(i, end)); i = end; lineStart = false; continue; }
      }
      // makefile: "export" / "unexport" / "override" / "private" before an assignment is a keyword; lineStart stays set so
      // the rest of the line is scanned as a "VAR :=" / "target:" line below
      if (L.mkvar && lineStart && !tabIndented(code, i)) { MK_PREFIX.lastIndex = i; const m = MK_PREFIX.exec(code); if (m) { emit("kw", m[0]); i += m[0].length; continue; } }
      // "key =" (toml) / "target:" or "VAR :=" (makefile) at a line's start: one scan of this line, as yaml's keys below
      if (L.lineKey && lineStart && /[\w.-]/.test(c) && !(L.mkvar && tabIndented(code, i))) { // a tab: a recipe line
        let k = i;
        while (k < n && /[\w.\-/% ]/.test(code[k])) k++;
        const d = code[k], d1 = code[k + 1];
        const cls = L.lineKey === "=" ? (d === "=" ? "prop" : "")
          : d === ":" && d1 !== "=" && !(d1 === ":" && code[k + 2] === "=") ? "fn" : d === "=" || ("?+:!".includes(d || "x") && (d1 === "=" || (d1 === ":" && code[k + 2] === "="))) ? "var" : "";
        let e = k; while (e > i && code[e - 1] === " ") e--;
        if (cls && e > i) { emit(cls, code.slice(i, e)); emit("", code.slice(e, k)); i = k; lineStart = false; continue; }
      }
      // lua: --[[ block ]] comments and [[ long ]] strings (no "=" levels)
      if (L.longCom && c === "-" && code.startsWith("--[[", i)) { const e = code.indexOf("]]", i + 4); const end = e < 0 ? n : e + 2; emit("com", code.slice(i, end)); i = end; continue; }
      if (L.longCom && c === "[" && code[i + 1] === "[") { const e = code.indexOf("]]", i + 2); const end = e < 0 ? n : e + 2; emit("str", code.slice(i, end)); i = end; lineStart = false; continue; }
      // comments ("#" only at the start or after whitespace: "a#b" and URLs' fragments are not comments)
      if (L.line && code.startsWith(L.line, i)) { const e = toEol(i); emit("com", code.slice(i, e)); i = e; continue; }
      if (L.hash && c === "#" && id === "php" && code[i + 1] === "[") { emit("meta", "#["); i += 2; lineStart = false; continue; } // a PHP 8 #[Attribute]
      if (L.hash && c === "#" && (i === 0 || /\s/.test(code[i - 1]) || (id === "sh" && ";|&(".includes(code[i - 1])))) { const e = toEol(i); emit("com", code.slice(i, e)); i = e; continue; }
      if (L.block && c === "/" && code[i + 1] === "*") { const e = code.indexOf("*/", i + 2); const end = e < 0 ? n : e + 2; emit("com", code.slice(i, end)); i = end; continue; }
      // strings
      if (L.q.includes(c) && !(L.rustq && c === "'")) {
        let end;
        if (L.triple && code.startsWith(c + c + c, i)) { const e = code.indexOf(c + c + c, i + 3); end = e < 0 ? n : e + 3; }
        else {
          const multi = L.multi && L.multi.includes(c), esc = !(L.noesc && L.noesc.includes(c));
          let k = i + 1;
          for (; k < n; k++) {
            const d = code[k];
            if (esc && d === "\\") { k++; continue; }
            if (d === c) { k++; break; }
            if (d === "\n" && !multi) break;
          }
          end = Math.min(k, n);
        }
        const s = code.slice(i, end), first = lineStart;
        lineStart = false;
        // a JSON / YAML key: the string followed by ":" (the whitespace between is peeked, not consumed: scanned at most twice)
        let j = end; while (j < n && (code[j] === " " || code[j] === "\t")) j++;
        emit(((L.key || L.yaml) && code[j] === ":") || (first && L.lineKey === "=" && code[j] === "=") ? "prop" : "str", s); i = end; continue;
      }
      if (L.rustq && c === "'") { // 'x' / '\n' is a char, 'a a lifetime
        RUST_CHAR.lastIndex = i; let m = RUST_CHAR.exec(code);
        if (m) { emit("str", m[0]); i += m[0].length; continue; }
        LIFETIME.lastIndex = i; m = LIFETIME.exec(code);
        if (m) { emit("meta", m[0]); i += m[0].length; continue; }
        emit("", c); i++; continue;
      }
      if (L.mkvar && c === "$") { MK_VAR.lastIndex = i; const m = MK_VAR.exec(code); if (m) { emit("var", m[0]); i += m[0].length; lineStart = false; continue; } }
      if (L.dollar && c === "$") { SH_VAR.lastIndex = i; const m = SH_VAR.exec(code); if (m) { emit("var", m[0]); i += m[0].length; lineStart = false; continue; } }
      if (L.css) {
        if (c === "{") depth++; else if (c === "}") depth = Math.max(0, depth - 1);
        if (c === "@") { IDENT.lastIndex = i + 1; const m = IDENT.exec(code); if (m) { emit("kw", "@" + m[0]); i += 1 + m[0].length; continue; } }
        if (c === "#" && depth > 0) { HEX.lastIndex = i; const r = HEX.exec(code); if (r) { emit("num", r[0]); i += r[0].length; continue; } }
      }
      if (L.at && c === "@" && isIdStart(code[i + 1] || "")) { IDENT.lastIndex = i + 1; const m = IDENT.exec(code); emit("meta", "@" + m[0]); i += 1 + m[0].length; continue; }
      // numbers (an identifier is consumed whole below, so a digit here never sits inside one)
      if (isDigit(c) || (c === "." && isDigit(code[i + 1] || ""))) { NUM.lastIndex = i; const m = NUM.exec(code); emit("num", m[0]); i += m[0].length; lineStart = false; continue; }
      // identifiers / words
      if (isIdStart(c) || (c === "$" && !L.dollar && !L.css)) {
        const re = L.css || L.yaml ? WORD_DASH : L.dollar ? IDENT_NO$ : IDENT;
        re.lastIndex = i; const m = re.exec(code);
        if (!m) { emit("", c); i++; lineStart = false; continue; } // "$" in yaml: WORD_DASH cannot start with it
        const w = m[0], key = L.ci ? w.toLowerCase() : w, after = code[i + w.length];
        let cls = "";
        if (L.yaml && lineStart) {
          // "key:" / "key two:" at the start of a line: scan this line only, once (lineStart is cleared below). Never
          // indexOf(":") here: on a line without a colon that scans to the end of the document (quadratic).
          let k = i + w.length;
          while (k < n && code[k] !== ":" && code[k] !== "\n" && (code[k] === " " || code[k] === "." || code[k] === "-" || /\w/.test(code[k]))) k++;
          if (code[k] === ":" && (k + 1 === n || code[k + 1] === " " || code[k + 1] === "\n")) { emit("prop", code.slice(i, k)); i = k; lineStart = false; continue; }
        }
        if (L.css) cls = depth > 0 ? (after === ":" || (after === " " && code[i + w.length + 1] === ":") ? "prop" : "") : "tag";
        else if (L.kw.has(key) && (!L.kwStart || lineStart)) cls = "kw";
        else if (L.lit.has(key)) cls = "lit";
        else if (L.types && L.types.has(w)) cls = "type";
        else if (L.macro && after === "!") cls = "fn";
        else if (L.fn && after === "(") cls = "fn";
        else if (L.caps && c >= "A" && c <= "Z") cls = "type";
        emit(cls, w); i += w.length; lineStart = false; continue;
      }
      if (L.yaml && c === "-" && lineStart) { emit("", c); i++; continue; } // "- key: value" keeps lineStart
      if (L.lineKey === "=") { if (c === "[") depth++; else if (c === "]") depth = Math.max(0, depth - 1); } // toml arrays
      emit("", c); i++; lineStart = false;
    }
    return out;
  }
  /** diff / patch: one class per line (file headers and @@ meta, + ins, - del). */
  function diffSegs(code, emit, out) {
    let i = 0;
    while (i <= code.length) {
      const e0 = code.indexOf("\n", i), e = e0 < 0 ? code.length : e0;
      const line = code.slice(i, e);
      const cls = /^(\+\+\+ |--- |diff |index )/.test(line) || line.startsWith("@@") ? "meta" : line[0] === "+" ? "ins" : line[0] === "-" ? "del" : "";
      emit(cls, line);
      if (e0 < 0) break;
      emit("", "\n"); i = e + 1;
    }
    return out;
  }
  const TAG = /<\/?[A-Za-z][\w:.-]*/y, ATTR = /[^\s"'<>\/=]+/y;
  /** html / xml: comments, <!…> / <?…>, tag names, attribute names and quoted values; text and script/style bodies plain. */
  function htmlSegs(code, emit, out) {
    const n = code.length;
    let i = 0;
    while (i < n) {
      const lt = code.indexOf("<", i);
      if (lt < 0) { emit("", code.slice(i)); break; }
      emit("", code.slice(i, lt)); i = lt;
      if (code.startsWith("<!--", i)) { const e = code.indexOf("-->", i + 4); const end = e < 0 ? n : e + 3; emit("com", code.slice(i, end)); i = end; continue; }
      if (code[i + 1] === "!" || code[i + 1] === "?") { const e = code.indexOf(">", i); const end = e < 0 ? n : e + 1; emit("meta", code.slice(i, end)); i = end; continue; }
      TAG.lastIndex = i; const t = TAG.exec(code);
      if (!t) { emit("", "<"); i++; continue; }
      emit("tag", t[0]); i += t[0].length;
      while (i < n && code[i] !== ">" && code[i] !== "<") { // attributes, until ">" (or a stray "<": a new tag)
        const c = code[i];
        if (c === "\"" || c === "'") { const e = code.indexOf(c, i + 1); const end = e < 0 ? n : e + 1; emit("str", code.slice(i, end)); i = end; continue; }
        ATTR.lastIndex = i; const a = ATTR.exec(code);
        if (a) { emit("attr", a[0]); i += a[0].length; continue; }
        emit("", c); i++;
      }
      if (code[i] === ">") { emit("tag", ">"); i++; }
    }
    return out;
  }
  /** Segments split at newlines: one segment array per line (N-1 newlines give N arrays, like text.split("\n")). */
  function splitLines(segs) {
    const lines = [[]];
    for (const [cls, s] of segs) {
      let a = 0;
      for (let k = s.indexOf("\n"); k >= 0; k = s.indexOf("\n", a)) { if (k > a) lines[lines.length - 1].push([cls, s.slice(a, k)]); lines.push([]); a = k + 1; }
      if (a < s.length) lines[lines.length - 1].push([cls, s.slice(a)]);
    }
    return lines;
  }
  // The only class names highlighting ever produces: fixed, never derived from the input.
  const HL_CLASS = { kw: "hl-kw", str: "hl-str", com: "hl-com", num: "hl-num", lit: "hl-lit", fn: "hl-fn", type: "hl-type", prop: "hl-prop", tag: "hl-tag", attr: "hl-attr", var: "hl-var", meta: "hl-meta", ins: "hl-ins", del: "hl-del" };
  /** Appends segments to parent: plain text as text nodes, the rest as <span class="hl-…"> with textContent. */
  function appendSegs(doc, parent, segs) {
    for (const [cls, s] of segs) {
      if (!cls || !Object.hasOwn(HL_CLASS, cls)) { parent.appendChild(doc.createTextNode(s)); continue; }
      const sp = doc.createElement("span"); sp.className = HL_CLASS[cls]; sp.textContent = s; parent.appendChild(sp);
    }
    return parent;
  }
  /**
   * Per-line segments for a write card's hunk (hunk.lang from the path), or null: one highlight pass over the shown
   * lines (at most MAX_DIFF_LINES), so strings and comments spanning lines are colored right. Edit hunks have no lang:
   * they join removed and added fragments, and a string opened in a removed line would color the added ones.
   */
  function hunkSegments(h) {
    if (!h || !h.lang) return null;
    const segs = highlight(h.lang, h.lines.map((l) => l.s).join("\n"));
    return segs ? splitLines(segs) : null;
  }

  /**
   * The diff view of tool cards and ```diff fences (Stage 2.4b): a .diff of rows, a hunk's header (or ⋯ where an edit
   * diff leaves lines out) above its lines. Each line is .ln.add / .del / .ctx / .meta with its old and new line numbers
   * (.no, empty on the side a line is not on; only in numbered hunks), a +/− gutter and its text (highlighted for a
   * write card: hunkSegments). Text only (textContent / appendSegs), never parsed.
   */
  function diffDom(doc, hunks) {
    const el = (tag, cls, text) => { const e = doc.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
    const d = el("div", "diff");
    d.setAttribute("role", "table");
    d.setAttribute("aria-label", t("diff.label"));
    for (const h of hunks) {
      if (h.gap) d.appendChild(el("div", "hunk", "⋯"));
      if (h.header) d.appendChild(el("div", "hunk", h.header));
      const segLines = hunkSegments(h); // write cards: highlighted by file extension (one pass per card); edits: plain
      h.lines.forEach((l, k) => {
        const ln = el("div", `ln ${l.t}`);
        if (h.numbered) {
          for (const v of [l.o, l.n]) { const no = el("span", "no", v === undefined ? "" : String(v)); no.setAttribute("aria-hidden", "true"); ln.appendChild(no); }
        }
        const body = el("span");
        if (segLines) appendSegs(doc, body, segLines[k] || []); else body.textContent = l.s;
        ln.appendChild(el("span", "g", l.t === "add" ? "+" : l.t === "del" ? "−" : " "));
        ln.appendChild(body);
        d.appendChild(ln);
      });
      if (h.more) d.appendChild(el("div", "hunk", t("diff.more", { count: h.more })));
    }
    return d;
  }
  Object.assign(api, { hlLang, langFromPath, highlightFile, highlight, splitLines, appendSegs, hunkSegments, diffDom });

  // ---- markdown ------------------------------------------------------------------------------------------------------
  // A deliberately small renderer for model answers: paragraphs, headings, **bold**/*italic*/~~strike~~, `code`, fenced
  // code blocks (with a copy button and syntax highlighting; longer than FOLD_OVER lines folded behind a "show all N lines" button; an
  // unclosed fence while streaming runs to the end), lists, links, blockquotes, hr.
  // It only ever creates elements and text nodes (no HTML string is ever parsed), and links are http(s) only. Display-masked text
  // such as "[REDACTED]" is plain text like any other: brackets form a link only as "[label](http(s)://…)".
  const SVG_NS = "http://www.w3.org/2000/svg";
  /** A Lucide icon from the inline sprite in index.html, built as DOM nodes (<svg class="i"><use href="#i-name">). */
  function icon(doc, name, cls) {
    const s = doc.createElementNS(SVG_NS, "svg");
    s.setAttribute("class", cls ? `i ${cls}` : "i");
    s.setAttribute("aria-hidden", "true");
    const u = doc.createElementNS(SVG_NS, "use");
    u.setAttribute("href", `#i-${name}`);
    s.appendChild(u);
    return s;
  }
  /** The URL as a string if it is an absolute http(s) URL without whitespace/control characters, else undefined. */
  function safeHref(u) {
    if (!/^https?:\/\/[^\s\x00-\x1f\x7f<>"]+$/i.test(u)) return undefined;
    try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:" ? p.href : undefined; } catch { return undefined; }
  }
  const PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  const isWord = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const isSpace = (c) => c === undefined || /\s/.test(c);
  const AUTO = /https?:\/\/[^\s<>"]{1,2048}/iy, ANGLE = /<(https?:\/\/[^\s<>]+)>/iy; // a bare URL links at most 2048 characters
  const URL_TRAIL = ".,;:!?'\"*_~";
  /**
   * A bare URL without trailing sentence punctuation or an unbalanced closing parenthesis. Linear: the parentheses are
   * counted once and the end only moves left (re-counting per trimmed ")" was quadratic on "x))))…").
   */
  function trimUrl(u) {
    let open = 0, close = 0;
    for (let k = 0; k < u.length; k++) { if (u[k] === "(") open++; else if (u[k] === ")") close++; }
    let end = u.length;
    for (;;) {
      while (end > 0 && URL_TRAIL.includes(u[end - 1])) end--;
      if (end > 0 && u[end - 1] === ")" && open < close) { end--; close--; continue; }
      return u.slice(0, end);
    }
  }
  /** <a href target=_blank rel="noopener noreferrer"> around kids; href must already have passed safeHref. */
  function link(doc, href, kids) {
    const a = doc.createElement("a");
    a.setAttribute("href", href);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
    for (const k of kids) a.appendChild(k);
    return a;
  }
  const SEARCH_WINDOW = 4000, MAX_CANDIDATES = 64; // bounded closer search: no quadratic blowup on stray * or _

  function findCloser(text, delim, from) {
    let at = from, tries = 0;
    while (tries++ < MAX_CANDIDATES) {
      const j = text.indexOf(delim, at);
      if (j < 0 || j - from > SEARCH_WINDOW) return -1;
      const before = text[j - 1], after = text[j + delim.length];
      const ok = j > from && !isSpace(before) && !(delim[0] === "_" && isWord(after)) && after !== delim[0];
      if (ok) return j;
      at = j + 1;
    }
    return -1;
  }

  function inline(doc, text, depth = 0) {
    const out = [];
    let buf = "";
    const flush = () => { if (buf) { out.push(doc.createTextNode(buf)); buf = ""; } };
    const el = (tag, kids) => { const n = doc.createElement(tag); for (const k of kids) n.appendChild(k); return n; };
    let i = 0;
    // Link search results cached across "[" positions (-2 = not searched yet, -1 = none ahead): rescanning for "](",
    // the newline and ")" from every "[" was quadratic on "[[[[…" (400K "[" took seconds).
    let closeAt = -2, nlAt = -2, parenAt = -2, openAt = -2;
    const ahead = (cached, needle, from) => (cached !== -1 && cached < from ? text.indexOf(needle, from) : cached);
    const mathCache = {}; // (Stage 4.7p: where the next "\)" / "\]" is, lib.d/math.js mathAt)
    while (i < text.length) {
      const c = text[i];
      // math (Stage 4.7p, D228): $…$, $$…$$, \(…\), \[…\] (lib.d/math.js mathAt), before "\(" is read as an escaped "("
      if ((c === "$" || (c === "\\" && (text[i + 1] === "(" || text[i + 1] === "["))) && api.mathAt) {
        const m = api.mathAt(text, i, mathCache);
        if (m) { flush(); out.push(mathNode(doc, m.text, m.display, m.raw)); i += m.raw.length; continue; }
      }
      if (c === "\\" && i + 1 < text.length && PUNCT.includes(text[i + 1])) { buf += text[i + 1]; i += 2; continue; }
      if (c === "`") {
        let n = 1; while (text[i + n] === "`") n++;
        const ticks = "`".repeat(n);
        let j = text.indexOf(ticks, i + n);
        while (j >= 0 && text[j + n] === "`") { let k = j; while (text[k] === "`") k++; j = text.indexOf(ticks, k); }
        if (j < 0) { buf += ticks; i += n; continue; }
        let code = text.slice(i + n, j).replace(/\n/g, " ");
        if (code.length > 2 && code[0] === " " && code[code.length - 1] === " " && code.trim()) code = code.slice(1, -1);
        flush();
        const k = doc.createElement("code"); k.textContent = code;
        if (looksLikePath(code)) markPath(k, code); // a file name opens the viewer (app.js: delegated click on #log)
        out.push(k);
        i = j + n; continue;
      }
      // ![alt](src) (Stage 2.5m): a local image path renders inline (mdImage), anything else as a link or text
      if (c === "!" && text[i + 1] === "[" && depth < 4) {
        const close = closeAt = ahead(closeAt, "](", i + 2);
        const nl = nlAt = ahead(nlAt, "\n", i);
        const open = openAt = ahead(openAt, "[", i + 2);
        if (close > i && (nl < 0 || nl > close) && (open < 0 || open >= close)) {
          const end = parenAt = ahead(parenAt, ")", close + 2);
          if (end > 0 && (nl < 0 || nl > end)) {
            flush();
            out.push(mdImage(doc, text.slice(i + 2, close), text.slice(close + 2, end).trim().replace(/\s+"[^"]*"$/, "").replace(/^<|>$/g, "")));
            i = end + 1; continue;
          }
        }
      }
      if (c === "[" && depth < 4) {
        const close = closeAt = ahead(closeAt, "](", i + 1);
        const nl = nlAt = ahead(nlAt, "\n", i);
        if (close > i && (nl < 0 || nl > close)) {
          const end = parenAt = ahead(parenAt, ")", close + 2);
          const raw = end > 0 ? text.slice(close + 2, end).trim().replace(/\s+"[^"]*"$/, "") : "";
          const href = end > 0 ? safeHref(raw.replace(/^<|>$/g, "")) : undefined;
          // [title](/abs/page.html) (Stage 3.8o; Archify answers so): a local path opens the viewer, as a path chip
          const local = end > 0 && !href ? localLinkPath(raw.replace(/^<|>$/g, "")) : undefined;
          const open = openAt = ahead(openAt, "[", i + 1); // a "[" inside the label: not a link (checked without slicing)
          const label = (href || local) && close > i + 1 && (open < 0 || open >= close) ? text.slice(i + 1, close) : "";
          if ((href || local) && label) {
            flush();
            out.push(href ? link(doc, href, inline(doc, label, depth + 1)) : pathChip(doc, label, local));
            i = end + 1; continue;
          }
        }
      }
      if (depth < 4 && (((c === "h" || c === "H") && !isWord(text[i - 1])) || c === "<")) {
        const re = c === "<" ? ANGLE : AUTO;
        re.lastIndex = i;
        const m = re.exec(text);
        if (m) {
          const url = c === "<" ? m[1] : trimUrl(m[0]);
          const href = safeHref(url);
          if (href) {
            flush();
            out.push(link(doc, href, [doc.createTextNode(url)]));
            i += c === "<" ? m[0].length : url.length;
            continue;
          }
        }
      }
      if ((c === "*" || c === "_" || c === "~") && depth < 6) {
        const two = text[i + 1] === c;
        if (c === "~" && !two) { buf += c; i++; continue; }
        const delim = two ? c + c : c;
        const after = text[i + delim.length];
        const leftOk = !isSpace(after) && !(c === "_" && isWord(text[i - 1]));
        if (leftOk) {
          const j = findCloser(text, delim, i + delim.length);
          if (j > 0) {
            flush();
            const tag = c === "~" ? "del" : two ? "strong" : "em";
            out.push(el(tag, inline(doc, text.slice(i + delim.length, j), depth + 1)));
            i = j + delim.length; continue;
          }
        }
        buf += delim; i += delim.length; continue;
      }
      if (c === "\n") { flush(); out.push(doc.createElement("br")); i++; continue; }
      buf += c; i++;
    }
    flush();
    return out;
  }
  /**
   * Math in an answer (Stage 4.7p, D228): <span class="md-math" data-tex> (a <div> for display math on lines of its own,
   * `block`) showing its source as written (`raw`) until app.d/render.js sets it with KaTeX; also what stays when it
   * cannot.
   */
  function mathNode(doc, tex, display, raw, block) {
    const n = doc.createElement(block ? "div" : "span");
    n.className = display ? "md-math md-math-display" : "md-math";
    n.setAttribute("data-tex", tex);
    if (display) n.setAttribute("data-display", "1");
    n.textContent = raw;
    return n;
  }
  Object.assign(api, { icon, safeHref });

  // ---- images in Markdown (Stage 2.5m; after pi-pocket (MIT) web/ui.js imageSource / Thumb) --------------------------
  // Only a local file of the project shows inline, through the viewer's raw route (GET /raw?path=: confined to the project,
  // sniffed png/jpeg/gif/webp, never SVG): the page's CSP (img-src 'self' data:) would block a web image anyway, and an
  // answer must not make the browser fetch a URL (no tracking pixel, no data sent out in a query). A web image shows as a
  // link, a data: or other URL as its alt text. renderMarkdown's opts.image maps a path to the URL (answers: the session's
  // folder; a viewed Markdown file: its own folder); without it an image path shows as a path chip that opens the viewer.
  /** Extensions shown as an inline image (the raw route's types). */
  const MD_IMAGE_EXTS = new Set(["png", "jpg", "jpeg", "gif", "webp"]);
  /** The path of a local image source (relative, absolute or file://), decoded; undefined for a URL, "~", "" or junk. */
  function localImagePath(src) {
    let v = String(src ?? "").trim();
    if (/^file:\/\//i.test(v)) v = v.replace(/^file:\/\/(localhost)?/i, "");
    else if (/^([a-z][a-z0-9+.-]*:|\/\/)/i.test(v)) return undefined;
    try { v = decodeURIComponent(v); } catch { /* keep it as written */ }
    if (!v || v.length > 1024 || v.startsWith("~") || /[\x00-\x1f\x7f]/.test(v) || !/[^/]/.test(v)) return undefined;
    return v;
  }
  /**
   * A link target that names a local file (Stage 3.8o): as localImagePath, and absolute, ./ or ../, path-like, or a
   * folder path with an extension (spaces allowed: [t](<.archify/a b/d.html>)).
   */
  function localLinkPath(src) {
    const v = localImagePath(src);
    return v && (/^(\/|\.\.?\/)/.test(v) || looksLikePath(v) || /^[^/]+(\/[^/]+)+\.[A-Za-z0-9]{1,10}$/.test(v)) ? v : undefined;
  }
  let mdImageUrl; // renderMarkdown's opts.image while it renders (synchronous)
  /** One ![alt](src): <img data-path> (a click opens the viewer), a path chip if it cannot load, else a link / text. */
  function mdImage(doc, alt, src) {
    const path = localImagePath(src);
    const ext = path ? (/\.([A-Za-z0-9]+)$/.exec(path)?.[1] ?? "").toLowerCase() : "";
    const url = path && MD_IMAGE_EXTS.has(ext) && mdImageUrl ? mdImageUrl(path) : undefined;
    const label = alt.trim();
    if (url) {
      const img = doc.createElement("img");
      img.className = "md-img";
      img.setAttribute("src", url);
      img.setAttribute("alt", label || path);
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      markPath(img, path);
      // a file that is gone or not an image: its path instead, still opening the viewer (which says what it is)
      img.addEventListener("error", () => { if (!img.parentNode) return; const chip = pathChip(doc, label || path, path); chip.__imgSrc = url; img.replaceWith(chip); }, { once: true });
      return img;
    }
    if (path) return pathChip(doc, label || path, path);
    const href = safeHref(String(src ?? "").trim().replace(/^<|>$/g, ""));
    if (href) return link(doc, href, [doc.createTextNode(label || href)]);
    return doc.createTextNode(label);
  }
  function pathChip(doc, label, path) {
    const k = doc.createElement("code");
    k.className = "md-img-path";
    k.textContent = label;
    markPath(k, path);
    return k;
  }

  const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
  const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const QUOTE = /^ {0,3}> ?/;
  const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
  const startsBlock = (l) => FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || ITEM.test(l);
  Object.assign(api, { localImagePath });

  // ---- GFM tables: a header row, a delimiter row (---, :---, ---:, :---:) with the same cell count, then body rows up
  // to a blank line or another block. Linear: every row is split once by a single scan (capped at MAX_COLS + 1 cells).
  const MAX_COLS = 128; // wider "tables" (e.g. a 1 MB line of pipes) stay paragraphs
  const DELIM_CHARS = /^[ \t|:-]+$/, DELIM_CELL = /^:?-+:?$/;
  /** Cells of one row: optional leading/trailing pipe, split at unescaped "|", "\|" kept as a literal "|", trimmed. */
  function splitRow(line, max = MAX_COLS + 1) {
    let a = 0, b = line.length;
    while (a < b && (line[a] === " " || line[a] === "\t")) a++;
    while (b > a && (line[b - 1] === " " || line[b - 1] === "\t")) b--;
    if (line[a] === "|") a++;
    if (b > a && line[b - 1] === "|" && line[b - 2] !== "\\") b--;
    const cells = [];
    let start = a;
    for (let k = a; k < b; k++) {
      if (line[k] === "\\") { k++; continue; } // an escaped character (incl. "\|") never splits
      if (line[k] === "|") { cells.push(line.slice(start, k)); start = k + 1; if (cells.length >= max) return cells.map(cleanCell); }
    }
    cells.push(line.slice(start, b));
    return cells.map(cleanCell);
  }
  const cleanCell = (c) => c.replace(/\\\|/g, "|").trim();
  /** Alignments if lines[i] / lines[i + 1] start a table (header with a "|", matching delimiter row), else null. */
  function tableStart(lines, i) {
    const head = lines[i], delim = lines[i + 1];
    if (delim === undefined || head.indexOf("|") < 0 || delim.indexOf("-") < 0 || !DELIM_CHARS.test(delim)) return null;
    if (delim.indexOf("|") < 0 && !/^\s*\|/.test(head)) return null;
    const d = splitRow(delim);
    if (d.length > MAX_COLS || !d.every((c) => DELIM_CELL.test(c))) return null;
    const h = splitRow(head);
    if (h.length !== d.length) return null;
    return { head: h, align: d.map((c) => (c[0] === ":" ? (c[c.length - 1] === ":" ? "center" : "left") : c[c.length - 1] === ":" ? "right" : "")) };
  }
  /** <div class="table-wrap"><table> (horizontally scrollable); body rows padded/truncated to the header's cell count. */
  function tableBlock(doc, t, rows) {
    const wrap = doc.createElement("div"); wrap.className = "table-wrap";
    const table = doc.createElement("table");
    const row = (cells, tag) => {
      const tr = doc.createElement("tr");
      for (let c = 0; c < t.head.length; c++) {
        const cell = doc.createElement(tag);
        if (t.align[c]) cell.className = `ta-${t.align[c]}`;
        for (const k of inline(doc, cells[c] ?? "")) cell.appendChild(k);
        tr.appendChild(cell);
      }
      return tr;
    };
    const thead = doc.createElement("thead"); thead.appendChild(row(t.head, "th")); table.appendChild(thead);
    if (rows.length) { const tbody = doc.createElement("tbody"); for (const r of rows) tbody.appendChild(row(splitRow(r, t.head.length), "td")); table.appendChild(tbody); }
    wrap.appendChild(table);
    return wrap;
  }

  // Code blocks longer than FOLD_OVER lines show their first 20 lines (the height is CSS: .codeblock[data-fold=closed]
  // pre, 20 x 13px x 1.6) behind a "show all N lines" button. A streaming (unclosed) block is NOT folded: folded, it would jump
  // from 40 visible lines to 20 at line 41 and then show no progress while the model keeps writing (only the label's
  // number would change). It gets the button in its open state ("collapse"), and folds once when its fence closes. A fold the
  // user set by hand (f.user, set by the click handler) wins: carryFold keeps it through every tick and the close.
  const FOLD_OVER = 40;
  /** Longest ```diff fence drawn as a diff view (lines); a longer one is a highlighted code block. */
  const MAX_FENCE_DIFF = 2000;
  /**
   * Opens / closes a folded code block (wrap.__fold set by codeBlock); false for a block that does not fold. Only
   * dataset, setAttribute, textContent and expandos: testable with the fake DOM, and no layout read.
   */
  function setFold(wrap, open, user) {
    const f = wrap && wrap.__fold;
    if (!f) return false;
    if (user) f.user = true;
    wrap.dataset.fold = open ? "open" : "closed";
    f.button.setAttribute("aria-expanded", String(open));
    f.label.textContent = open ? t("code.fold") : t("code.expand", { count: f.lines });
    return true;
  }
  /** A block replaced by a re-render (its source changed) keeps a fold the user set by hand (open or closed). */
  function carryFold(oldNode, newNode) {
    if (oldNode && newNode && oldNode.__fold && oldNode.__fold.user && newNode.__fold && oldNode.dataset) setFold(newNode, oldNode.dataset.fold === "open", true);
  }
  /**
   * A rebuilt Markdown block (a streaming answer's paragraph, every tick) keeps the images it already showed (Stage
   * 2.5m): each new img.md-img whose src an image of the old block had takes that node's place (loaded, loading, or the
   * path chip it became when it failed: `__imgSrc`), so the image is neither requested again (the raw route is no-store)
   * nor flickers.
   */
  function carryImages(oldNode, newNode) {
    if (!oldNode || !newNode || !oldNode.querySelectorAll || !newNode.querySelectorAll) return;
    const had = new Map();
    for (const n of oldNode.querySelectorAll("img.md-img, code.md-img-path")) {
      const src = n.nodeName === "IMG" ? n.getAttribute("src") : n.__imgSrc;
      if (src && !had.has(src)) had.set(src, n);
    }
    if (!had.size) return;
    for (const img of newNode.querySelectorAll("img.md-img")) {
      const src = img.getAttribute("src"), keep = had.get(src);
      if (keep) { had.delete(src); img.replaceWith(keep); }
    }
  }
  /**
   * Code block: header with the language and a copy button (app.js handles .cb-copy clicks), then <pre><code> with
   * highlight() spans (plain text for unknown languages or above the caps; copy uses textContent = the source exactly),
   * then a fold button for long blocks (open while the block still streams). A diff fence has a .cb-diff (diffDom) in
   * place of the <pre>, and its source as wrap.__code.
   */
  function codeBlock(doc, lang, code, streaming) {
    const wrap = doc.createElement("div"); wrap.className = "codeblock";
    const head = doc.createElement("div"); head.className = "cb-head";
    const l = doc.createElement("span"); l.className = "cb-lang"; l.textContent = lang || "text";
    const b = doc.createElement("button"); b.className = "cb-copy"; b.setAttribute("type", "button"); b.setAttribute("aria-label", t("code.copyLabel"));
    b.appendChild(icon(doc, "copy")); const lbl = doc.createElement("span"); lbl.textContent = t("code.copy"); b.appendChild(lbl);
    head.appendChild(l); head.appendChild(b);
    // a ```diff / ```patch fence is drawn as the tool cards' diff view (Stage 2.4b), up to MAX_FENCE_DIFF lines (it is
    // rebuilt on every tick while it streams); the source stays on wrap.__code for the copy button
    const hunks = hlLang(lang) === "diff" && code.split("\n").length <= MAX_FENCE_DIFF ? parseUnifiedDiff(code) : [];
    if (hunks.length) {
      const body = doc.createElement("div"); body.className = "cb-diff";
      body.appendChild(diffDom(doc, hunks));
      wrap.__code = code;
      wrap.appendChild(head); wrap.appendChild(body);
    } else {
      const pre = doc.createElement("pre"); const c = doc.createElement("code");
      const segs = highlight(lang, code);
      if (segs) appendSegs(doc, c, segs); else c.textContent = code;
      pre.appendChild(c);
      wrap.appendChild(head); wrap.appendChild(pre);
    }
    const lines = code.split("\n").length;
    if (lines > FOLD_OVER) {
      const fb = doc.createElement("button"); fb.className = "cb-fold"; fb.setAttribute("type", "button");
      const label = doc.createElement("span");
      fb.appendChild(icon(doc, "chevron")); fb.appendChild(label);
      wrap.appendChild(fb);
      wrap.__fold = { button: fb, label, lines }; // an expando like __src
      setFold(wrap, !!streaming);
    }
    return wrap;
  }

  /**
   * Block-level parse of lines -> array of top-level nodes; each carries __src (its source) for in-place updates.
   * prev (top level only): the __src of the blocks already shown, by index. A code block whose source equals the shown
   * one at its index is not built at all (no highlight(), no spans): a {__src, __same: true} stand-in is returned, which
   * the caller keeps the shown node for. Without this, every 80 ms tick of a streaming answer re-lexed and rebuilt every
   * FINISHED code block in it (thousands of nodes thrown away per tick); now only the open (streaming) fence is.
   */
  function blocks(doc, lines, depth, prev) {
    const out = [];
    const push = (node, src) => { node.__src = src; out.push(node); };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = FENCE.exec(line))) {
        const fence = m[1], body = [];
        const closing = new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`);
        let j = i + 1;
        while (j < lines.length && !closing.test(lines[j])) body.push(lines[j++]);
        const closed = j < lines.length;
        const src = lines.slice(i, closed ? j + 1 : j).join("\n") + (closed ? "" : "\u0000open");
        if (prev && prev[out.length] === src) out.push({ __src: src, __same: true });
        else {
          const cb = codeBlock(doc, m[2], body.join("\n"), !closed);
          // a closed ```mermaid / ```math fence (Stage 4.7p, D228) is drawn by app.d/render.js; it stays this code block
          // while it streams, and when drawing it fails
          const kind = closed && api.renderKind ? api.renderKind(m[2]) : "";
          if (kind) cb.setAttribute("data-render", kind);
          push(cb, src);
        }
        i = closed ? j + 1 : j; continue;
      }
      const bm = api.blockMath ? api.blockMath(lines, i) : null; // $$ … $$ / \[ … \] on lines of their own (Stage 4.7p)
      if (bm) { push(mathNode(doc, bm.text, true, lines.slice(i, bm.end).join("\n"), true), lines.slice(i, bm.end).join("\n")); i = bm.end; continue; }
      if ((m = HEADING.exec(line)) && (m[2] !== undefined || /^ {0,3}#{1,6}\s*$/.test(line))) {
        const h = doc.createElement(`h${m[1].length}`);
        for (const k of inline(doc, (m[2] || "").trim())) h.appendChild(k);
        push(h, line); i++; continue;
      }
      if (HR.test(line)) { push(doc.createElement("hr"), line); i++; continue; }
      if (QUOTE.test(line) && depth < 8) {
        const body = [];
        let j = i;
        while (j < lines.length && QUOTE.test(lines[j])) body.push(lines[j++].replace(QUOTE, ""));
        const q = doc.createElement("blockquote");
        for (const k of blocks(doc, body, depth + 1)) q.appendChild(k);
        push(q, lines.slice(i, j).join("\n")); i = j; continue;
      }
      if ((m = ITEM.exec(line)) && depth < 8) {
        const ordered = /\d/.test(m[2]);
        const list = doc.createElement(ordered ? "ol" : "ul");
        if (ordered && parseInt(m[2], 10) !== 1) list.setAttribute("start", String(parseInt(m[2], 10)));
        const baseIndent = m[1].length;
        let j = i, loose = false;
        const items = [];
        while (j < lines.length) {
          const im = ITEM.exec(lines[j]);
          if (!im || im[1].length !== baseIndent || /\d/.test(im[2]) !== ordered) break;
          const contentIndent = im[1].length + im[2].length + Math.max(1, Math.min(4, im[3].length || 1));
          const body = [im[4]];
          j++;
          while (j < lines.length) {
            const l = lines[j];
            if (!l.trim()) {
              // a blank line continues the item only if indented content follows
              let k = j; while (k < lines.length && !lines[k].trim()) k++;
              if (k < lines.length && /^\s+/.test(lines[k]) && lines[k].search(/\S/) >= Math.min(contentIndent, baseIndent + 2)) { for (; j < k; j++) body.push(""); loose = true; continue; }
              const next = k < lines.length ? ITEM.exec(lines[k]) : null;
              if (next && next[1].length === baseIndent && /\d/.test(next[2]) === ordered) { loose = true; j = k; }
              break;
            }
            const ind = l.search(/\S/);
            if (ind >= Math.min(contentIndent, baseIndent + 2)) { body.push(l.slice(Math.min(ind, contentIndent))); j++; continue; }
            if (startsBlock(l)) break;
            body.push(l.trim()); j++; // lazy continuation of the item's paragraph
          }
          items.push(body);
        }
        for (const body of items) {
          const li = doc.createElement("li");
          const kids = blocks(doc, body, depth + 1);
          if (!loose && kids.length && kids[0].nodeName === "P") { // tight list: the first paragraph's inline content directly in <li>
            for (const k of Array.from(kids[0].childNodes)) li.appendChild(k);
            kids.shift();
          }
          for (const k of kids) li.appendChild(k);
          list.appendChild(li);
        }
        push(list, lines.slice(i, j).join("\n")); i = j; continue;
      }
      const table = tableStart(lines, i);
      if (table) {
        let j = i + 2;
        while (j < lines.length && lines[j].trim() && !startsBlock(lines[j])) j++;
        push(tableBlock(doc, table, lines.slice(i + 2, j)), lines.slice(i, j).join("\n")); i = j; continue;
      }
      const para = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !startsBlock(lines[j]) && !tableStart(lines, j)) para.push(lines[j++]);
      const p = doc.createElement("p");
      for (const k of inline(doc, para.map((l) => l.trim()).join("\n"))) p.appendChild(k);
      push(p, para.join("\n")); i = j;
    }
    return out;
  }
  /**
   * Markdown text -> array of block nodes (each with __src). prev: optional array of the __src values already shown
   * (fillMarkdown); an entry {__src, __same: true} then means "keep the shown node at this index" (see blocks()).
   */
  function renderMarkdown(doc, text, prev, opts) {
    // opts.image(path) -> the URL an image path loads from (see mdImage); set only while this call renders
    const was = mdImageUrl;
    mdImageUrl = typeof opts?.image === "function" ? opts.image : undefined;
    try { return blocks(doc, String(text ?? "").replace(/\r\n?/g, "\n").split("\n"), 0, Array.isArray(prev) ? prev : undefined); }
    finally { mdImageUrl = was; }
  }
  Object.assign(api, { setFold, carryFold, carryImages, codeBlock, renderMarkdown });

  // ---- session list ----------------------------------------------------------------------------------------------------
  /** A session's own title on one line, or "" while it has none (the server's "(untitled)" counts as none). */
  function rawTitle(raw) {
    const s = String(raw ?? "").replace(/\s+/g, " ").trim();
    return s === "(untitled)" ? "" : s;
  }
  /** What the list and the top bar show for a session: its title on one line, or the "new session" text while it has none. */
  function sessionTitle(raw) { return rawTitle(raw) || t("session.new"); }
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  /** Calendar days between ts and now in local time (0 = today, 1 = yesterday; DST-safe via Math.round). */
  function daysAgo(ts, now) { return Math.round((startOfDay(new Date(now)) - startOfDay(new Date(ts))) / 86400000); }
  // Dates and times go through Intl for the active locale (formatters cached by PiaynI18n); for ko the output is the
  // pre-i18n one (afternoon clock times, "month day" dates, dotted dates in other years, "N minutes ago").
  const fmtDate = (d, opts) => (I18N() ? I18N().dateTime(d, opts) : d.toISOString());
  const clock = (d) => fmtDate(d, { hour: "numeric", minute: "2-digit" });
  const relUnit = (n, unit) => (I18N() ? I18N().relative(-n, unit) : `-${n} ${unit}`);
  /**
   * Relative time for the list, in local time: today "just now" / N minutes / N hours ago; yesterday with the clock
   * time; older the date (without the year in this year); no or future-by-more-than-a-minute timestamps fall back sensibly.
   */
  function relTime(ts, now = Date.now()) {
    if (!ts) return "";
    const d = new Date(ts), days = daysAgo(ts, now), diff = now - ts;
    if (days <= 0) {
      if (diff < 60000) return t("time.justNow");
      if (diff < 3600000) return relUnit(Math.floor(diff / 60000), "minute");
      return relUnit(Math.floor(diff / 3600000), "hour");
    }
    if (days === 1) return t("time.yesterdayAt", { time: clock(d) });
    if (d.getFullYear() === new Date(now).getFullYear()) return fmtDate(d, { month: "long", day: "numeric" });
    return fmtDate(d, { year: "numeric", month: "numeric", day: "numeric" });
  }
  /** Full local date and time (the list rows' tooltips). */
  function fullTime(ts) { return ts ? fmtDate(new Date(ts), { dateStyle: "medium", timeStyle: "short" }) : ""; }
  /** (Stage 5.5x, review F5) A short time of day in the locale's form ("14:32", "2:32 PM"; "stops at …", "next try …"): its timeStyle short, else the UTC clock. */
  function fmtClock(ms) {
    const d = new Date(ms);
    try { return I18N() && I18N().dateTime ? I18N().dateTime(d, { timeStyle: "short" }) : d.toISOString().slice(11, 16); } catch { return d.toISOString().slice(11, 16); }
  }
  /**
   * A transcript message's time (its item's `at`, Stage 2.3c), shown small under the message with fullTime as its
   * tooltip: today the clock time, yesterday "yesterday at" it, then the date and time (with the year when not this
   * year). The today / yesterday forms depend on `now`, so the log re-renders at local midnight (app.js render: the
   * day is part of every item's signature). "" without a time.
   */
  function msgTime(ts, now = Date.now()) {
    if (!ts) return "";
    const d = new Date(ts), days = daysAgo(ts, now);
    if (days <= 0) return clock(d);
    if (days === 1) return t("time.yesterdayAt", { time: clock(d) });
    const sameYear = d.getFullYear() === new Date(now).getFullYear();
    return fmtDate(d, { ...(sameYear ? {} : { year: "numeric" }), month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
  }
  /** List group heading: today, yesterday, previous 7 days, older. */
  function dayGroup(ts, now = Date.now()) {
    const days = ts ? daysAgo(ts, now) : Infinity;
    return t(days <= 0 ? "group.today" : days === 1 ? "group.yesterday" : days < 7 ? "group.week" : "group.older");
  }
  /**
   * (Stage 3.8h, D151) Words a feature adds to a session for the list's search and the launcher (session tags: its
   * tags): registerSessionWords(fn), fn(session) -> a string (or nothing). sessionWords(session) joins what they give,
   * each after a newline ("" when none); a function that throws adds nothing.
   */
  const SESSION_WORDS = [];
  const registerSessionWords = (fn) => { if (typeof fn === "function") SESSION_WORDS.push(fn); };
  function sessionWords(s) {
    let out = "";
    for (const fn of SESSION_WORDS) { try { const w = fn(s); if (typeof w === "string" && w) out += `\n${w}`; } catch {} }
    return out;
  }
  /**
   * Sessions whose title (plus, with `projectOf`, its project's name and path; and the words features add, sessionWords)
   * contains every whitespace-separated word of the query (case-insensitive); "" keeps all. projectOf(session) returns
   * the session's project row or undefined.
   */
  function filterSessions(sessions, query, projectOf) {
    const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    if (!words.length) return sessions;
    return sessions.filter((s) => {
      const p = projectOf ? projectOf(s) : undefined;
      const hay = (sessionTitle(s.title) + (p ? `\n${projectLabel(p)}\n${p.path || ""}\n${p.display || ""}` : "") + sessionWords(s)).toLowerCase();
      return words.every((w) => hay.includes(w));
    });
  }
  Object.assign(api, { rawTitle, sessionTitle, relTime, fullTime, fmtClock, msgTime, dayGroup, filterSessions, registerSessionWords, sessionWords });

  // ---- projects (GET /api/projects rows: {id, name, defaultName, path, display, color, colorAuto, available, reason?,
  // lastUsed, createdAt}). There is no default project: every session is created in a project the user added. ---------
  /** The server's PROJECT_COLORS (src/projects.ts), in its order; app.css has a --proj-<name> token for each. */
  const PROJECT_COLORS = ["blue", "green", "magenta", "cyan", "orange", "red", "yellow", "gray"];
  /** Last path segment, like node's basename (trailing slashes ignored; "/" gives ""). */
  function baseName(p) { const s = String(p ?? "").replace(/\/+$/, ""); return s.slice(s.lastIndexOf("/") + 1); }
  /**
   * A project's color name: its own (one of PROJECT_COLORS), else the automatic one, which is exactly the server's
   * autoColor: h = h*31 + UTF-16 unit (unsigned 32-bit) over the folder's basename, mod 8.
   */
  function projectColor(project) {
    const c = project && project.color;
    if (typeof c === "string" && PROJECT_COLORS.includes(c)) return c;
    const s = baseName(project && project.path);
    let h = 0;
    for (let i = 0; i < s.length; i++) h = (Math.imul(h, 31) + s.charCodeAt(i)) >>> 0;
    return PROJECT_COLORS[h % PROJECT_COLORS.length];
  }
  /** "~", "~/a/b" for a path inside home, else the path itself (the server's displayPath). */
  function displayPath(path, home) {
    const p = String(path ?? ""), h = String(home ?? "");
    if (!h || h === "/") return p;
    if (p === h) return "~";
    return p.startsWith(`${h}/`) ? `~/${p.slice(h.length + 1)}` : p;
  }
  /** What a project is called: its own name, else the folder name (a stand-in group of no project: project.none). */
  function projectLabel(project) {
    if (!project) return "";
    const n = String(project.name ?? "").trim();
    if (n) return n;
    return String(project.defaultName || baseName(project.path) || project.id || t("project.none"));
  }
  /**
   * Where a project's folder is, as a row shows it (Stage 3.9f): an SSH remote project's (row.host {id, name}, Stage
   * 3.9b3) is "devbox:~/proj" — its host's name before the server's display, never taken for a folder on this machine —
   * else the display ("~/proj") or the path.
   */
  function projectPlace(project) {
    if (!project) return "";
    const disp = String(project.display || project.path || "");
    const host = project.host && typeof project.host.name === "string" ? project.host.name : "";
    return !host || disp.startsWith(`${host}:`) ? disp : `${host}:${disp}`;
  }
  /** The session's project id ("" for a session that belongs to no project). */
  const sessionProject = (s) => (s && typeof s.projectId === "string" ? s.projectId : "");
  /**
   * The Projects view: one group per project, [{project, sessions, last}], in the order of `projects` (the server's list:
   * the order they were added; Stage 4.7a, D218: a session made, sent to, deleted or archived never moves a project), a
   * group's sessions newest first (by updatedAt). A session whose project is not in the list (removed meanwhile, or a
   * stale list) gets a stand-in group, unavailable, after the listed projects (newest session first).
   */
  function groupByProject(sessions, projects) {
    const groups = new Map();
    for (const p of Array.isArray(projects) ? projects : []) if (p && p.id) groups.set(p.id, { project: p, sessions: [], last: 0 });
    const listed = groups.size;
    for (const s of Array.isArray(sessions) ? sessions : []) {
      const id = sessionProject(s);
      let g = groups.get(id);
      if (!g) { g = { project: { id, name: "", defaultName: id, path: "", display: "", color: "gray", available: false, reason: "project_removed" }, sessions: [], last: 0 }; groups.set(id, g); }
      g.sessions.push(s);
      g.last = Math.max(g.last, Number(s.updatedAt) || 0);
    }
    for (const g of groups.values()) g.sessions.sort((a, b) => (Number(b.updatedAt) || 0) - (Number(a.updatedAt) || 0));
    const all = [...groups.values()]; // (a Map keeps insertion order: the listed projects, then the stand-ins)
    return [...all.slice(0, listed), ...all.slice(listed).sort((a, b) => b.last - a.last)];
  }
  /** The active list is capped at 200 rows on the server: a list this long may be missing older sessions. `more`
   * (Stage 5.0b, GET /api/sessions): the server's own word, which wins — its scan cap can stop a list short of 200 rows
   * (many subagent, archived or deleted conversations); without it (an older server) the rows are counted. */
  const SESSION_LIST_MAX = 200;
  const sessionListFull = (list, more) => (typeof more === "boolean" ? more : Array.isArray(list) && list.length >= SESSION_LIST_MAX);
  /**
   * The Projects view's rows: the global list plus every loaded per-project list (?project=<id>, loaded when the global
   * list is full), one row per id, the global list's row winning (it is the fresher one).
   */
  function mergeSessionLists(base, extras) {
    const byId = new Map();
    for (const s of Array.isArray(base) ? base : []) if (s && s.id && !byId.has(s.id)) byId.set(s.id, s);
    for (const list of Array.isArray(extras) ? extras : []) for (const s of Array.isArray(list) ? list : []) if (s && s.id && !byId.has(s.id)) byId.set(s.id, s);
    return [...byId.values()];
  }
  /**
   * What an expanded project group with no rows says: "none" (project.noSessions) only when that is known: the global
   * list is not full, or the project's own list has loaded; else "loading", or "failed" when its load failed.
   * entry: { rows: array|null, loading, failed } or undefined (not requested yet).
   */
  function projectEmptyState(full, entry) {
    if (!full) return "none";
    if (entry && Array.isArray(entry.rows)) return "none";
    if (entry && entry.failed && !entry.loading) return "failed";
    return "loading";
  }
  /**
   * Where "New session" creates one: the open session's project when it can be used, else the most recently used
   * usable project (its newest session or its lastUsed), else null: no project can take one (none added, or none
   * usable), and the UI asks for a project first.
   */
  function newSessionTarget(currentProjectId, projects, sessions) {
    const list = Array.isArray(projects) ? projects : [];
    const ok = (id) => list.some((p) => p.id === id && p.available !== false);
    if (currentProjectId && ok(currentProjectId)) return currentProjectId;
    let best = null, bestAt = -1;
    const seen = new Map();
    for (const s of Array.isArray(sessions) ? sessions : []) { const id = sessionProject(s); seen.set(id, Math.max(seen.get(id) || 0, Number(s.updatedAt) || 0)); }
    for (const p of list) {
      if (p.available === false) continue;
      const at = Math.max(Number(p.lastUsed) || 0, seen.get(p.id) || 0);
      if (at > bestAt) { best = p.id; bestAt = at; }
    }
    return best !== null && ok(best) ? best : null;
  }
  /**
   * Why no project can take a new session (newSessionTarget gave null): "unreadable" (projects.json cannot be read:
   * adding one fails too), "noneUsable" (projects exist, none available) or "addFirst" (none added yet).
   */
  function projectAskReason(projects, unreadable) {
    if (unreadable) return "unreadable";
    return Array.isArray(projects) && projects.length ? "noneUsable" : "addFirst";
  }
  /** Why a project cannot be used, as text ("" when it can). */
  function projectReasonText(project) {
    if (!project || project.available !== false) return "";
    const r = typeof project.reason === "string" && /^[a-z_]{1,40}$/.test(project.reason) ? project.reason : "project_missing";
    return I18N() && !I18N().has(`deny.${r}`) ? t("project.missing") : t(`deny.${r}`);
  }
  /**
   * Breadcrumb buttons of the folder picker for an absolute path: from "~" when it is inside home, else from "/".
   * [{label, path}], the last one is the folder itself.
   */
  function pathCrumbs(path, home) {
    const p = String(path ?? ""), h = String(home ?? "");
    if (!p.startsWith("/")) return [];
    const inHome = h && h !== "/" && (p === h || p.startsWith(`${h}/`));
    const out = [inHome ? { label: "~", path: h } : { label: "/", path: "/" }];
    let base = inHome ? h : "";
    for (const part of (inHome ? p.slice(h.length) : p).split("/").filter(Boolean)) { base = `${base}/${part}`; out.push({ label: part, path: base }); }
    return out;
  }
  /** The picker's recent folders: `path` first, without duplicates, at most `max`; junk entries dropped. */
  function pushRecent(list, path, max = 8) {
    const p = String(path ?? "");
    const old = Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.startsWith("/") && x.length <= 4096 && x !== p) : [];
    return p.startsWith("/") ? [p, ...old].slice(0, max) : old.slice(0, max);
  }
  /** The sidebar view remembered in localStorage: "recent" or "projects" (Archived is never remembered). */
  const sideViewChoice = (stored) => (stored === "projects" || stored === "priority" ? stored : "recent"); // (Stage 4.1e: priority)
  Object.assign(api, { PROJECT_COLORS, projectColor, displayPath, projectLabel, projectPlace, sessionProject, groupByProject, SESSION_LIST_MAX, sessionListFull,
    mergeSessionLists, projectEmptyState, newSessionTarget, projectAskReason, projectReasonText, pathCrumbs, pushRecent, sideViewChoice });

  /**
   * Whether a session named by the URL #id can be opened. The list only holds the most recent 200 sessions, so an id
   * missing from it is asked about directly (GET /api/sessions/<id>/state): "ok" (200; its state is returned, e.g. for
   * a title), "missing" (404: deleted, another home, typo: the only case in which the #id is dropped),
   * "login" (401: not signed in; the caller shows the login form and keeps the #id), or "error" (anything else, network failure included: keep the id, show an error).
   */
  async function checkSession(id, list, fetchFn) {
    if (list.some((s) => s.id === id)) return { status: "ok" };
    let r;
    try { r = await fetchFn(`/api/sessions/${id}/state`); } catch (e) { return { status: "error", error: (e && e.message) || "network error" }; }
    if (r.status === 404) return { status: "missing" };
    if (r.status === 401) return { status: "login" };
    if (!r.ok) return { status: "error", error: `HTTP ${r.status}` };
    const state = await r.json().catch(() => null);
    return { status: "ok", state };
  }
  /**
   * Opening the session a changed #hash names: refresh the list, then check the id. Both steps await the network, and
   * the hash may change again meanwhile (fast back/forward, edited URL): if it no longer names `h` after either step the
   * result is "stale" and the caller does nothing, so an earlier, slower change can never open its session over a
   * later one. Otherwise the check's result: "ok" | "missing" | "login".
   */
  async function resolveHash(h, refresh, check, hashNow) {
    await refresh();
    if (hashNow() !== h) return "stale";
    const r = await check(h);
    if (hashNow() !== h) return "stale";
    return r;
  }
  /** Own title of a session known only from its state (outside the list): its first user message, like the server's; "" if none. */
  function rawTitleFromState(state) {
    const first = state && Array.isArray(state.items) ? state.items.find((it) => it.type === "user" && !it.queued) : undefined;
    // an attachment-only message: its file names (as the server titles it)
    const s = first ? String(first.text || (Array.isArray(first.attachments) ? first.attachments.map((a) => a && a.display).filter(Boolean).join(", ") : "")) : "";
    return rawTitle(s.slice(0, 80));
  }
  /** Display title from a state (rawTitleFromState, or the "new session" text). */
  function titleFromState(state) { return rawTitleFromState(state) || t("session.new"); }

  /**
   * The header title of the open session, from whatever is known: its list entry (the server's title), else a title
   * kept for a session outside the lists (a rename, the model's title: Stage 2.5r; or its first message, found when it
   * was opened), else its state (first user message, e.g. right after the first send, before the list is refreshed).
   */
  function headerTitle(entry, state, extra) {
    return (entry && rawTitle(entry.title)) || rawTitle(extra) || rawTitleFromState(state) || t("session.new");
  }
  Object.assign(api, { checkSession, resolveHash, rawTitleFromState, titleFromState, headerTitle });

  // ---- session actions (rename / archive) ---------------------------------------------------------------------------
  /** Longest session title, the server's TITLE_MAX (src/agent.ts). */
  const TITLE_MAX = 80;
  /**
   * The server's title rule (normalizeTitle in src/agent.ts): whitespace runs become one space, trimmed; "" when nothing
   * is left or it is longer than TITLE_MAX (the server would answer 400, so the UI does not send it). One linear regex.
   */
  function normalizeTitle(raw) {
    const t = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
    return t.length > TITLE_MAX ? "" : t;
  }
  /**
   * `event: title` {id, title} (Stage 2.5r: the model wrote a session's title): sets that session's title in the rows of
   * `lists` (the active and the archived list). Whether a row changed (then the list is drawn again).
   */
  function applyTitle(lists, ev) {
    if (!ev || typeof ev.id !== "string" || typeof ev.title !== "string" || !ev.title) return false;
    let changed = false;
    for (const list of lists || []) for (const r of Array.isArray(list) ? list : []) if (r && r.id === ev.id && r.title !== ev.title) { r.title = ev.title; changed = true; }
    return changed;
  }
  /** Whether a list entry is an archived session (GET /api/sessions?archived=1 rows carry archived: true). */
  function isArchived(entry) { return !!(entry && entry.archived); }
  Object.assign(api, { TITLE_MAX, normalizeTitle, applyTitle, isArchived });

  // ---- usage meter --------------------------------------------------------------------------------------------------
  /** Compact token count: 999, 1.2k, 12k, 1.2M. */
  function fmtTokens(n) {
    const v = Math.max(0, Math.round(Number(n) || 0));
    if (v < 1000) return String(v);
    if (v < 10000) return `${(v / 1000).toFixed(1).replace(/\.0$/, "")}k`;
    if (v < 999500) return `${Math.round(v / 1000)}k`;
    return `${(v / 1e6).toFixed(1).replace(/\.0$/, "")}M`;
  }
  /** Cost in dollars: two decimals from a cent, four below ("$1.23", "$0.0042"). */
  function fmtCost(c) { const v = Number(c) || 0; return `$${v >= 0.01 ? v.toFixed(2) : v.toFixed(4)}`; }
  /** 1234567 -> "1,234,567" (Intl.NumberFormat of the active locale; plain comma grouping without the runtime). */
  const group = (n) => { const v = Math.round(Number(n) || 0); return I18N() ? I18N().number(v) : String(v).replace(/\B(?=(\d{3})+(?!\d))/g, ","); };
  /**
   * What the top-bar meter shows for state.usage (usageSummary in src/agent.ts), or null: nothing to show (an older
   * server without usage, or a fresh session). text: token totals (the estimated cost "≈$…" only when > 0); pct: context fullness against
   * the model's window (null when unknown); level: "warn" from the background-compaction threshold, "high" from the
   * blocking one; title: the full numbers for the tooltip.
   */
  function meterView(u) {
    if (!u || typeof u !== "object") return null;
    const num = (x) => (typeof x === "number" && Number.isFinite(x) && x > 0 ? x : 0);
    const input = num(u.input), output = num(u.output), cacheRead = num(u.cacheRead), cacheWrite = num(u.cacheWrite), cost = num(u.cost);
    const context = num(u.context), win = num(u.contextWindow), compactAt = num(u.compactAt), compactBackgroundAt = num(u.compactBackgroundAt);
    if (input + output + cacheRead + cacheWrite === 0 && !context) return null;
    const text = t("meter.text", { input: fmtTokens(input), output: fmtTokens(output) }) + (cacheRead > 0 ? ` · ${t("meter.cache", { tokens: fmtTokens(cacheRead) })}` : "") + (cost > 0 ? ` · ${u.billed === "all" ? "" : "≈"}${fmtCost(cost)}` : "");
    const pct = win > 0 ? Math.min(100, Math.round((context * 100) / win)) : null;
    const pctText = pct === 0 && context > 0 ? "<1%" : `${pct}%`;
    const level = compactAt && context >= compactAt ? "high" : compactBackgroundAt && context >= compactBackgroundAt ? "warn" : "";
    // numbers pre-formatted as strings (group): t() would otherwise format them again
    let title = win > 0
      ? t("meter.ctx", { used: group(context), window: group(win), pct: pctText })
      : t("meter.ctxUnknown", { used: group(context) });
    if (compactAt) title += `\n${t("meter.compact", { tokens: group(compactAt) })}`;
    title += `\n${t("meter.detail", { input: group(input), output: group(output), cacheRead: group(cacheRead), cacheWrite: group(cacheWrite) })}`;
    // cache hit rate (Stage 2.5o, tooltip only: D5/D5b): cache reads among all input tokens (pi-ai's input excludes them)
    const prompt = input + cacheRead + cacheWrite;
    if (prompt > 0) {
      const hit = (cacheRead * 100) / prompt, r = Math.round(hit);
      title += `\n${t("meter.cacheHit", { pct: hit > 0 && r === 0 ? "<1%" : hit < 100 && r === 100 ? ">99%" : `${r}%` })}`;
    }
    // an estimate at list prices (Stage 3.4f: models.dev prices, src/prices.ts), and the tokens it leaves out
    // (Stage 4.7m, D225) billed: the provider reported the cost (OpenRouter), "all" of it or a "part"
    if (cost > 0) title += `\n${t(u.billed === "all" ? "meter.billed" : "meter.cost", { cost: fmtCost(cost) })}`;
    if (cost > 0 && u.billed === "part") title += `\n${t("meter.billedPart")}`;
    if (cost > 0 && num(u.unpriced) > 0) title += `\n${t("meter.unpriced", { tokens: group(u.unpriced) })}`;
    return { text, pct, pctText, level, title };
  }
  Object.assign(api, { fmtTokens, fmtCost, meterView });

  // ---- attachments (uploads) ----------------------------------------------------------------------------------------
  /** "0 B", "512 B", "1.0 KB", "12.3 KB", "1.5 MB" (base 1024, one decimal). */
  function formatBytes(n) {
    n = Number(n) || 0;
    if (n < 1024) return `${Math.max(0, Math.round(n))} B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
    if (n < 1024 * 1024 * 1024) return `${(n / 1048576).toFixed(1)} MB`;
    return `${(n / 1073741824).toFixed(1)} GB`;
  }
  /** The server's stored-name rule (STORED_NAME in src/upload.ts): an ASCII slug, safe in a URL path as it is. */
  const STORED_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
  /**
   * The thumbnail URL of a stored upload; undefined unless the id and the name pass the server's rules (a URL is never
   * built from unchecked text). `owner`: the session whose folder holds the file (state items: a fork's inherited
   * messages hold the source's files), as ?from=<owner> when it is another session (the server allows ancestors only).
   */
  function uploadUrl(sessionId, name, owner) {
    const id = String(sessionId ?? "");
    if (!/^\d+$/.test(id) || typeof name !== "string" || !STORED_NAME.test(name)) return undefined;
    const from = typeof owner === "string" && /^\d{1,15}$/.test(owner) && owner !== id ? `?from=${owner}` : "";
    return `/api/sessions/${id}/uploads/${name}${from}`;
  }
  /**
   * The attachments of a sent user message (state item.attachments): images as thumbnails linking to the full image
   * (served by the server, same origin), other files as a chip with name and size. Elements and text nodes only.
   */
  function attachmentList(doc, sessionId, atts) {
    const row = doc.createElement("div");
    row.className = "attach-row";
    for (const a of Array.isArray(atts) ? atts : []) {
      const display = String(a?.display || a?.name || "");
      const url = a?.image ? uploadUrl(sessionId, a.name, a.owner) : undefined;
      if (url) {
        const link = doc.createElement("a");
        link.className = a.sent ? "att-img" : "att-img unsent";
        link.setAttribute("href", url);
        link.setAttribute("target", "_blank");
        link.setAttribute("rel", "noopener noreferrer");
        link.setAttribute("title", a.sent ? display : t("att.notSent", { name: display }));
        const img = doc.createElement("img");
        img.setAttribute("src", url);
        img.setAttribute("alt", display);
        img.setAttribute("loading", "lazy");
        img.setAttribute("decoding", "async");
        link.appendChild(img);
        row.appendChild(link);
        continue;
      }
      const chip = doc.createElement("span");
      chip.className = "att-file";
      chip.setAttribute("title", `${display} · ${formatBytes(a?.size)}`);
      const name = doc.createElement("span");
      name.className = "att-name";
      name.textContent = display;
      const size = doc.createElement("span");
      size.className = "att-size";
      size.textContent = formatBytes(a?.size);
      chip.append(icon(doc, "file"), name, size);
      row.appendChild(chip);
    }
    return row;
  }
  /** An image a tool returned (Stage 2.5m): the n-th image part of the stored tool result `entryId`. */
  function entryImageUrl(sessionId, entryId, n) {
    const id = String(sessionId ?? "");
    if (!/^\d+$/.test(id) || !Number.isSafeInteger(entryId) || entryId < 1 || !Number.isSafeInteger(n) || n < 0) return undefined;
    return `/api/sessions/${id}/image/${entryId}/${n}`;
  }
  /**
   * The images a tool returned (state item.images: how many; item.resultEntryId: its result entry), as thumbnails like a
   * message's attached images: each links to the full image (a new tab), served by GET /image/<entryId>/<n>. null when
   * there are none. A thumbnail that cannot load (a refused image) shows its label instead.
   */
  function toolImages(doc, sessionId, item) {
    const count = Math.min(Number(item?.images) || 0, 8), rid = item?.resultEntryId;
    if (count < 1 || typeof rid !== "number") return null;
    const row = doc.createElement("div");
    row.className = "attach-row tool-images";
    for (let n = 0; n < count; n++) {
      const url = entryImageUrl(sessionId, rid, n);
      if (!url) return null;
      const label = t("tool.image", { n: n + 1 });
      const a = doc.createElement("a");
      a.className = "att-img";
      a.setAttribute("href", url);
      a.setAttribute("target", "_blank");
      a.setAttribute("rel", "noopener noreferrer");
      a.setAttribute("title", label);
      const img = doc.createElement("img");
      img.setAttribute("src", url);
      img.setAttribute("alt", label);
      img.setAttribute("loading", "lazy");
      img.setAttribute("decoding", "async");
      // broken: the label only, no longer a link (the route would answer a 404 JSON in the new tab)
      img.addEventListener("error", () => {
        a.replaceChildren(doc.createTextNode(t("tool.imageFailed", { n: n + 1 })));
        a.className = "att-img broken";
        for (const k of ["href", "target", "rel"]) a.removeAttribute(k);
      }, { once: true });
      a.appendChild(img);
      row.appendChild(a);
    }
    return row;
  }
  // Upload/attachment error codes with a text of their own ("upload.err.<code>" in the dictionaries).
  const UPLOAD_ERRORS = new Set(["too_large", "secret", "unscannable", "too_many", "too_many_attachments", "busy", "not_found", "not_plain", "bad_data", "bad_attachment", "exists", "network", "fs"]);
  /** Localized text for an upload/attachment error code from the server (or "network"); otherwise the server's message. */
  function uploadErrorText(code, fallback) {
    return typeof code === "string" && UPLOAD_ERRORS.has(code) ? t(`upload.err.${code}`) : t("upload.failed", { detail: fallback || code || t("error.unknown") });
  }
  // Errors of a message send, rename or archive with a text of their own (code -> dictionary key; params pass through).
  // "too_large" here is the request-size cap answering a message POST: the message is too long, not a file.
  const REQUEST_ERRORS = {
    message_too_large: "send.err.message_too_large", too_large: "send.err.message_too_large", text_required: "send.err.text_required",
    bad_json_body: "send.err.bad_json_body", input_unscannable: "send.err.input_unscannable", queue_full: "send.err.queue_full",
    title_required: "rename.err.title_required", title_too_long: "rename.err.title_too_long", title_unscannable: "rename.err.title_unscannable",
    // the session's model: its provider needs a new sign-in (send gate), or a model choice was refused
    needs_sign_in: "err.needs_sign_in", unknown_model: "err.unknown_model", bad_thinking: "err.bad_thinking", model_pinned: "err.model_pinned",
    // the session's context (POST /compact, /reset, /instructions): text caps (params.max), a compaction already running,
    // and the send gate on compact (a summary is a model request)
    text_too_long: "err.text_too_long", bad_text: "err.bad_text", compacting: "err.compacting", instructions_masked: "err.instructions_masked",
    provider_unconfigured: "err.provider_unconfigured", model_unavailable: "err.model_unavailable",
    // projects and the folder picker (/api/projects*, /api/fs*, POST /api/sessions {projectId}); params.reason
    // (project_unavailable) is a deny.<code> key (requestErrorText localizes it)
    no_such_project: "err.no_such_project", project_exists: "err.project_exists", project_in_use: "err.project_in_use",
    project_in_use_unknown: "err.project_in_use_unknown", project_required: "err.project_required", project_unavailable: "err.project_unavailable",
    // project delete ({sessions: "delete"}): params.busy / params.deleted + total / params.active + archived (the fresh counts)
    project_busy: "err.project_busy", project_delete_failed: "err.project_delete_failed", bad_remove_mode: "err.bad_remove_mode",
    project_changed: "err.project_changed",
    projects_unreadable: "err.projects_unreadable", too_many_projects: "err.too_many_projects", path_missing: "err.path_missing",
    path_exists: "err.path_exists", path_not_absolute: "err.path_not_absolute", not_directory: "err.not_directory", path_loop: "err.path_loop",
    path_no_access: "err.path_no_access", bad_name: "err.bad_name", bad_color: "err.bad_color", bad_path: "err.bad_path",
    // per-session worktrees (POST /api/sessions {worktree: true}, DELETE /api/sessions/:id/worktree); params.reason of
    // worktree_unavailable is a deny.<code> key too (not_git, not_toplevel, not_main, no_commits)
    worktree_unavailable: "err.worktree_unavailable", worktree_failed: "err.worktree_failed", worktree_remove_failed: "err.worktree_remove_failed",
    no_worktree: "err.no_worktree", session_busy: "err.session_busy", bad_worktree: "err.bad_worktree",
    // fork from an answer (POST /api/sessions/:id/fork)
    not_forkable: "err.not_forkable", no_such_entry: "err.no_such_entry", bad_entry: "err.bad_entry",
    // send a message again (POST /api/sessions/:id/resend)
    not_resendable: "err.not_resendable", text_masked: "err.text_masked", bad_request_id: "err.bad_request_id",
    // move a queued message (POST /api/sessions/:id/queue/<id>, Stage 3.8c)
    queue_already_sent: "queue.moveGone", queue_changing: "queue.moveChanging", queue_not_movable: "queue.moveNotMovable", bad_queue_move: "queue.moveBad",
    interrupt_not_sent: "queue.interruptNotSent", // (the composer's Interrupt sent nothing, Stage 5.0a)
    queue_not_editable: "queue.editNotEditable", queue_text_masked: "queue.editMasked", // (Stage 4.1g)
  };
  /** Adds a feature's request error codes next to its own code (Stage 3.0e; a section below this one). */
  const registerErrors = (codes) => Object.assign(REQUEST_ERRORS, codes);
  /**
   * Localized text for a failed request's error code: a registered code's key, then an attachment code's, then the
   * code's own "err.<code>" when the dictionaries have it (Stage 5.8k, D315: as errText reads it; an entry is needed
   * only for a code whose text is another key), else the server's message. params pass through; params.reason (a
   * deny.<code> key) is localized.
   */
  function requestErrorText(code, message, params) {
    const own = typeof code === "string" && Object.prototype.hasOwnProperty.call(REQUEST_ERRORS, code);
    if (!own && typeof code === "string" && UPLOAD_ERRORS.has(code)) return t(`upload.err.${code}`);
    const key = own ? REQUEST_ERRORS[code] : typeof code === "string" && /^[a-z_]{1,40}$/.test(code) && I18N() && I18N().has(`err.${code}`) ? `err.${code}` : "";
    if (key) {
      const p = params && typeof params === "object" ? { ...params } : {};
      if (typeof p.reason === "string" && /^[a-z_]{1,40}$/.test(p.reason)) p.reason = t(`deny.${p.reason}`);
      return t(key, p);
    }
    return message || code || t("error.unknown");
  }
  /** Errors worth a retry button (the same file may succeed later). */
  const RETRYABLE = new Set(["busy", "network", "fs"]);
  const PASTE_EXT = { "image/png": "png", "image/jpeg": "jpg", "image/gif": "gif", "image/webp": "webp" };
  /**
   * A pasted screenshot arrives as "image.png" (or "blob") every time: name it by local time instead
   * ("paste-20261018-142233.png"), so pasted files are told apart. Any other name is kept.
   */
  function pasteName(name, mime, date) {
    const n = String(name || "");
    if (n && !/^(image\.(png|jpe?g|gif|webp)|blob)$/i.test(n)) return n;
    const d = date instanceof Date ? date : new Date();
    const p = (x) => String(x).padStart(2, "0");
    return `paste-${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}.${PASTE_EXT[mime] || "png"}`;
  }
  Object.assign(api, { formatBytes, uploadUrl, attachmentList, entryImageUrl, toolImages, uploadErrorText, requestErrorText, RETRYABLE, pasteName,
    registerErrors });


  // ---- provider page ---------------------------------------------------------------------------------------------------
  /**
   * The CLIProxyAPI base address as the server stores it (src/provider.ts normalizeBaseUrl, same rule): http(s) only,
   * no user:pass@, query or fragment; trailing "/" and "/v1" dropped. -> {ok:true, url} | {ok:false, code:"invalid_url"}.
   */
  function normalizeBaseUrl(raw) {
    const bad = { ok: false, code: "invalid_url" };
    const t = String(raw ?? "").trim();
    if (!t || t.length > 2048 || /\s/.test(t) || t.includes("?") || t.includes("#")) return bad;
    let u;
    try { u = new URL(t); } catch { return bad; }
    if ((u.protocol !== "http:" && u.protocol !== "https:") || !u.hostname || u.username || u.password || u.search || u.hash) return bad;
    let path = u.pathname.replace(/\/+$/, "");
    if (path.endsWith("/v1")) path = path.slice(0, -3).replace(/\/+$/, "");
    return { ok: true, url: `${u.origin}${path}` };
  }
  // Provider error codes with a text of their own ("pv.err.<code>"). The server sends a stable code (plus params where
  // the text needs them) and an English message; the code's localized text wins, the message is only for unknown codes.
  const PROVIDER_ERRORS = new Set(["invalid_url", "key_required", "bad_key", "unreachable", "timeout", "unauthorized", "redirect", "http_error", "too_large", "bad_json", "bad_shape", "empty", "busy", "unconfigured", "managed_externally", "model_pinned", "unknown_model", "fs", "network"]);
  /**
   * Text for a provider error: the code's localized text (params: {status} for http_error, {seconds} for timeout,
   * {baseChanged} for key_required, {model} for model_pinned), else the server's message, else a generic line naming the code.
   */
  function providerErrorText(code, message, params) {
    const p = params && typeof params === "object" ? params : {};
    if (typeof code === "string" && PROVIDER_ERRORS.has(code)) {
      if (code === "http_error" && p.status) return t("pv.err.http_error_status", { status: String(p.status) });
      if (code === "key_required" && p.baseChanged) return t("pv.err.key_required_base");
      if (code === "model_pinned" && p.model) return t("pv.err.model_pinned_to", { model: String(p.model) });
      if (code === "timeout") return t("pv.err.timeout", { seconds: Number(p.seconds) > 0 ? Number(p.seconds) : 15 });
      return t(`pv.err.${code}`);
    }
    if (message) return String(message);
    return t("pv.err.generic", { code: code || t("error.unknown") });
  }
  /** Localized text of a success warning ({warningCode, warningParams} from the server), else its English warning. */
  function providerWarningText(res) {
    if (!res) return "";
    const code = res.warningCode, p = res.warningParams || {};
    if (code === "short_key") return t("pv.warn.short_key", { min: Number(p.min) || 0 });
    if (code === "thinking_unused") return t("pv.warn.thinking_unused", { level: String(p.level || "") });
    return res.warning ? String(res.warning) : "";
  }
  /**
   * What a list fetch changed (POST /api/provider[/refresh] added / removed, Stage 2.5v): "2 added, 1 removed", "no
   * changes", or "" when the response has no counts (a first save, an older server).
   */
  function listChangesText(res) {
    const n = (v) => (Number.isInteger(v) && v >= 0 ? v : undefined);
    const added = n(res && res.added), removed = n(res && res.removed);
    if (added === undefined || removed === undefined) return "";
    return added || removed ? t("pv.changes", { added, removed }) : t("pv.noChanges");
  }
  /**
   * Settings > General > About rows from GET /api/version: [text key, value, muted]. A missing commit shows
   * about.noCommit (muted); values are short strings (anything else is dropped).
   */
  function aboutRows(v) {
    const s = (x) => (typeof x === "string" && x && x.length <= 80 ? x : "");
    if (!v || !s(v.version)) return [];
    return [
      ["about.version", s(v.version), false],
      ["about.commit", s(v.commit) || t("about.noCommit"), !s(v.commit)],
      ...(s(v.bun) ? [["about.bun", s(v.bun), false]] : []),
    ];
  }
  /** Context window for a tag: 1000000 -> "1M", 1500000 -> "1.5M", 272000 -> "272K"; nothing for 0 / missing. */
  function fmtContext(n) {
    const v = Number(n) || 0;
    if (v <= 0) return "";
    if (v >= 1e6) return `${Math.round(v / 1e5) / 10}M`;
    if (v >= 1e3) return `${Math.round(v / 1e3)}K`;
    return String(v);
  }
  function modelTags(m) {
    return [fmtContext(m.contextWindow), m.vision ? t("pv.tag.vision") : "", m.reasoning ? t("pv.tag.reasoning") : "", hasCodeTag(m) ? t("model.tag.codeMode") : "", m.hidden ? t("pv.tag.hidden") : ""].filter(Boolean);
  }
  /** The model's provider marks it for code mode (CLIProxyAPI's tool_mode: code_mode or code_mode_only). */
  const hasCodeTag = (m) => !!m && (m.toolMode === "code_mode" || m.toolMode === "code_mode_only");
  /** Settings > Models' code mode values (src/codemode.ts CODE_MODES). */
  const CODE_MODES = ["off", "on", "only", "auto"];
  /**
   * Groups by owner (alphabetical; "other" for none, last), server order inside each; models marked hidden (image / voice /
   * video, not for chat) go into one last group, omitted when empty.
   */
  function groupModels(models) {
    const by = new Map(), hidden = [];
    for (const m of models || []) {
      if (m.hidden) { hidden.push(m); continue; }
      const o = m.ownedBy && m.ownedBy !== "unknown" ? m.ownedBy : "";
      if (!by.has(o)) by.set(o, []);
      by.get(o).push(m);
    }
    const owners = [...by.keys()].filter((o) => o).sort();
    if (by.has("")) owners.push("");
    const out = owners.map((o) => ({ owner: o, label: o || t("pv.group.other"), models: by.get(o), hidden: false }));
    if (hidden.length) out.push({ owner: "", label: t("pv.group.hidden"), models: hidden, hidden: true });
    return out;
  }
  /** Ids of the models matching every word of the query (id, name, owner; case-insensitive); "" keeps all. Linear. */
  function filterModels(models, query) {
    const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const keep = new Set();
    for (const m of models || []) {
      const hay = `${m.id} ${m.name || ""} ${m.ownedBy || ""}`.toLowerCase();
      if (words.every((w) => hay.includes(w))) keep.add(m.id);
    }
    return keep;
  }
  function modelLabel(id, models) {
    if (!id) return t("model.unset");
    const m = (models || []).find((x) => x.id === id);
    return (m && m.name) || id;
  }
  /** Changes only when the list itself changes (then the rows are rebuilt; otherwise only filtered / re-marked). */
  function modelsSig(models) {
    return `${(models || []).length}:${(models || []).map((m) => `${m.id}\u0000${m.name}\u0000${m.ownedBy}\u0000${m.hidden ? 1 : 0}`).join("\u0001")}`;
  }
  /** Status lines of the page from GET /api/provider (which never holds the key, only whether one is stored). */
  function providerStatus(p, now = Date.now()) {
    p = p || {};
    const count = Number(p.modelCount) || 0;
    let meta, level = "ok";
    if (!count) { meta = t("pv.notFetched"); level = p.status === "error" ? "error" : "warn"; }
    else {
      const when = p.fetchedAt ? relTime(p.fetchedAt, now) : "";
      // yesterday has its own wording ("loaded yesterday at 11:20 PM", not "loaded Yesterday 11:20 PM")
      const fetched = !when ? "" : when === t("time.justNow") ? t("pv.fetchedJustNow")
        : daysAgo(p.fetchedAt, now) === 1 ? t("pv.fetchedYesterday", { time: clock(new Date(p.fetchedAt)) })
        : t("pv.fetchedAgo", { time: when });
      meta = t("pv.count", { count }) + (fetched ? ` · ${fetched}` : "");
      if (p.lastError) { meta += ` · ${t("pv.usingLastGood")}`; level = "warn"; }
      if (p.status === "error") level = "error";
    }
    const keyHint = p.source === "env" ? t("pv.keyHintEnv", { name: p.envVar || "" }) : p.keyStored ? t("pv.keyHintStored") : t("pv.keyHintNew");
    return { level, meta, keyHint, keyPlaceholder: p.keyStored ? t("pv.keyPlaceholderStored") : t("pv.keyPlaceholder") };
  }
  function lockText(source, model) {
    if (source === "flag") return t("pv.lockFlag", { model: String(model) });
    if (source === "env") return t("pv.lockEnv", { model: String(model) });
    return "";
  }
  function sendBlockReason(ready) { return ready ? "" : t("send.blockReason"); }
  /**
   * The model list: one radio row per model, grouped (groupModels); the hidden group is a collapsed <details>. Every
   * server string goes in as a text node or attribute value (model names come from upstream and are untrusted).
   */
  function modelListDom(doc, groups, selectedId) {
    const frag = doc.createDocumentFragment();
    for (const g of groups) {
      let box, head;
      if (g.hidden) {
        box = doc.createElement("details");
        box.className = "pv-group pv-hidden";
        head = doc.createElement("summary");
      } else {
        box = doc.createElement("div");
        box.className = "pv-group";
        box.setAttribute("role", "group");
        box.setAttribute("aria-label", t("pv.group.label", { label: g.label, count: g.models.length }));
        head = doc.createElement("div");
        head.className = "pv-group-h";
      }
      head.appendChild(doc.createTextNode(g.hidden ? t("pv.group.hiddenFull") : g.label));
      const count = doc.createElement("span");
      count.className = "pv-count";
      count.textContent = String(g.models.length);
      head.appendChild(count);
      box.appendChild(head);
      for (const m of g.models) {
        const row = doc.createElement("label");
        row.className = m.id === selectedId ? "pv-model selected" : "pv-model";
        row.dataset.id = m.id;
        row.setAttribute("title", m.api === "anthropic-messages" ? "Anthropic Messages API" : "OpenAI Chat Completions API");
        const input = doc.createElement("input");
        input.type = "radio";
        input.name = "pv-model";
        input.value = m.id;
        if (m.id === selectedId) { input.checked = true; input.setAttribute("checked", ""); }
        const text = doc.createElement("span");
        text.className = "pv-text";
        const name = doc.createElement("span");
        name.className = "pv-name";
        name.textContent = m.name || m.id;
        const id = doc.createElement("span");
        id.className = "pv-id";
        id.textContent = m.id;
        text.appendChild(name);
        text.appendChild(id);
        const tags = doc.createElement("span");
        tags.className = "pv-tags";
        for (const tg of modelTags(m)) { const tag = doc.createElement("span"); tag.className = "tag"; tag.textContent = tg; tags.appendChild(tag); }
        row.appendChild(input);
        row.appendChild(text);
        row.appendChild(tags);
        box.appendChild(row);
      }
      frag.appendChild(box);
    }
    return frag;
  }
  Object.assign(api, { normalizeBaseUrl, providerErrorText, providerWarningText, listChangesText, aboutRows, fmtContext, modelTags, hasCodeTag,
    CODE_MODES, groupModels, filterModels, modelLabel, modelsSig, providerStatus, lockText, sendBlockReason, modelListDom });

  // ---- providers page (built-in providers, sign-in flows) and the composer's model picker ------------------------------
  // Rows come from GET /api/providers, models from GET /api/models (src/registry.ts ProviderDirectory). Every server
  // string goes in as text or an attribute value; links only after safeHref.
  const has = (k) => !!(I18N() && I18N().has && I18N().has(k));
  /** Text for a sign-in / model error code ("err.<code>", params pass through), else the server's message. */
  function errText(code, message, params) {
    if (typeof code === "string" && /^[a-z_]{1,40}$/.test(code) && has(`err.${code}`)) return t(`err.${code}`, params && typeof params === "object" ? params : {});
    return message ? String(message) : code ? String(code) : t("error.unknown");
  }
  const lower = (s) => String(s ?? "").toLowerCase();
  /** CLIProxyAPI (kind custom) first, then needs sign-in, then configured, then by name. A sorted copy. */
  function sortProviders(rows) {
    const rank = (r) => (r.kind === "custom" ? 0 : r.needsSignIn ? 1 : r.configured ? 2 : 3);
    return [...(rows || [])].sort((a, b) => rank(a) - rank(b) || (lower(a.name) < lower(b.name) ? -1 : lower(a.name) > lower(b.name) ? 1 : 0));
  }
  /** Rows matching every word of the query (id, name, sign-in label; case-insensitive); "" keeps all. Linear. */
  function filterProviders(rows, query) {
    const words = lower(query).split(/\s+/).filter(Boolean);
    return (rows || []).filter((r) => {
      const hay = lower(`${r.id} ${r.name} ${r.oauth ? r.oauth.label : ""} ${r.kind === "custom" ? "custom proxy" : ""}`);
      return words.every((w) => hay.includes(w));
    });
  }
  /** Where a configured provider's credential comes from, as shown text (a variable NAME at most, never a value). */
  function providerSourceText(row) {
    if (!row) return "";
    if (row.source === "stored") return t(row.authType === "oauth" ? "prov.source_oauth" : "prov.source_stored");
    if (row.source === "env") return t("prov.source_env", { name: String(row.sourceLabel || "") });
    if (row.source === "ambient") return t("prov.source_ambient");
    return "";
  }
  /** Status of a row: tone ok | warn | none, its text, and whether this page can log it out (stored here only). */
  function providerRowStatus(row) {
    row = row || {};
    const stored = row.source === "stored";
    const envManaged = !!row.configured && (row.source === "env" || row.source === "ambient");
    if (row.needsSignIn) return { tone: "warn", text: t("prov.needs_sign_in"), canLogout: stored, envManaged };
    if (row.configured) {
      const src = providerSourceText(row);
      return { tone: "ok", text: src ? t("prov.signed_in", { source: src }) : t("prov.configured"), canLogout: stored, envManaged };
    }
    return { tone: "none", text: t("prov.not_configured"), canLogout: false, envManaged: false };
  }
  /**
   * The subscription's own name for the sign-in button: pi-ai labels are "Sign in with ChatGPT", "Anthropic (Claude
   * Pro/Max)" or plain names; the button text supplies "Sign in with" in the UI language.
   */
  function oauthLabel(row) {
    let l = String((row && row.oauth && row.oauth.label) || (row && row.name) || "").trim();
    l = l.replace(/^sign in with\s+/i, "");
    const name = String((row && row.name) || "");
    if (name && l.startsWith(`${name} (`) && l.endsWith(")")) l = l.slice(name.length + 2, -1);
    return l || name;
  }
  const signInText = (row) => t("prov.sign_in", { label: oauthLabel(row) });
  /** "think.<level>" in the UI language; an unknown level as is. */
  /** A thinking level as shown: its id as the provider names it ("low", "xhigh"), in every UI language (Stage 3.6k, D132). */
  function thinkingLabel(level) { return String(level ?? ""); }
  /** One key per model across providers ("provider/id"; ids may hold "/", provider ids never do). */
  const modelKey = (provider, id) => `${provider}/${id}`;
  /**
   * Groups /api/models rows by provider (by provider name; server order inside a group). `favorites` (modelKey keys,
   * GET /api/models favorites, Stage 2.5s): those models move to a first "Favorites" group ({favorites: true}), in the
   * order the provider groups list them; a model shows once (a radio list cannot hold the same value twice). A key the
   * list does not have is skipped.
   */
  function groupModelRows(models, favorites) {
    const fav = new Set(Array.isArray(favorites) ? favorites : []);
    const by = new Map();
    for (const m of models || []) {
      if (!by.has(m.provider)) by.set(m.provider, { provider: m.provider, label: m.providerName || m.provider, models: [] });
      by.get(m.provider).models.push(m);
    }
    const groups = [...by.values()].sort((a, b) => (lower(a.label) < lower(b.label) ? -1 : lower(a.label) > lower(b.label) ? 1 : 0));
    if (!fav.size) return groups;
    const starred = { provider: "", label: t("model.favorites"), favorites: true, models: [] };
    for (const g of groups) {
      starred.models.push(...g.models.filter((m) => fav.has(modelKey(m.provider, m.id))));
      g.models = g.models.filter((m) => !fav.has(modelKey(m.provider, m.id)));
    }
    return [...(starred.models.length ? [starred] : []), ...groups.filter((g) => g.models.length)];
  }
  /**
   * The chip menu's text for one model row: `label` (name, else id), `sub` (the id when it differs) and `star` (the
   * star's {model}). In the Favorites group (`favorites`) no group header names the provider, so `sub` leads with it
   * and the same model starred under two providers stays apart; `star` always names the provider.
   */
  function modelRowText(m, favorites) {
    const label = m.name || m.id, prov = m.providerName || m.provider;
    const sub = favorites ? `${prov} · ${m.id}` : m.name && m.name !== m.id ? m.id : "";
    return { label, sub, star: `${prov}/${label}` };
  }
  /**
   * The starred list once a burst of star clicks has all answered (Stage 2.5s): `last` is the server list from the
   * newest successful request (by send order), `done` maps each key saved in the burst to {on, seq} (its newest
   * success). Those saves win over `last`, which the server may have built before an earlier-sent request landed.
   */
  function mergeFavorites(last, done) {
    const list = (Array.isArray(last) ? last : []).filter((k) => !(done && done.has(k) && !done.get(k).on));
    for (const [k, v] of done || []) if (v.on && !list.includes(k)) list.push(k);
    return list;
  }
  /** A search word or field with only its letters and digits (Stage 3.8l): "opus 5.5" / "claude-opus-5-5" -> "opus55". */
  const compactWord = (s) => String(s).replace(/[^\p{L}\p{N}]+/gu, "");
  /**
   * Keys (modelKey) of the rows matching every word of the query (provider, provider name, id, name). A word matches
   * as typed, or with the punctuation left out on both sides (Stage 3.8l): "opus 55" and "opus55" find "Claude Opus 5.5"
   * (claude-opus-5-5), "gpt55" finds GPT-5.5. Each field is compacted on its own, so a compacted word never spans two
   * fields ("icclaude" does not match "anthropic" + "claude-..."). Linear.
   */
  function filterModelRows(models, query) {
    const words = lower(query).split(/\s+/).filter(Boolean).map((w) => [w, compactWord(w)]);
    const keep = new Set();
    for (const m of models || []) {
      const fields = [m.provider, m.providerName || "", m.id, m.name || ""].map(lower);
      const hay = fields.join(" "), tight = fields.map(compactWord).join(" ");
      if (words.every(([w, c]) => hay.includes(w) || (c !== "" && tight.includes(c)))) keep.add(modelKey(m.provider, m.id));
    }
    return keep;
  }
  /** Short name of a model reference {provider, modelId}: its catalog name when the list has it, else the id. */
  function modelRefLabel(ref, models) {
    if (!ref || !ref.modelId) return t("model.unset");
    const m = (models || []).find((x) => x.provider === ref.provider && x.id === ref.modelId);
    return (m && m.name) || ref.modelId;
  }
  /**
   * A project's default model (Stage 2.4d) as its sessions that follow the default use it: the stored {provider,
   * modelId, thinkingLevel?}, or null when it has none or the server's registry does not know it (defaultModelState
   * "model_unavailable": those sessions follow the global default, as agent.ts projectRef does).
   */
  function projectModelRef(p) {
    const d = p && p.defaultModel;
    return d && typeof d.provider === "string" && typeof d.modelId === "string" && p.defaultModelState !== "model_unavailable" ? d : null;
  }
  /**
   * What settings > projects and the project menu show for a project's default model: the global default's text when
   * it has none, the model's name, or the name with why it cannot be used now (the send gate's code: errText).
   */
  function projectModelText(p, models) {
    const d = p && p.defaultModel;
    if (!d || !d.modelId) return t("project.model.global");
    const model = modelRefLabel(d, models), st = p.defaultModelState;
    if (st === "model_unavailable") return t("project.model.unavailable", { model });
    if (st && st !== "ok") return t("project.model.problem", { model, problem: errText(st, st) });
    return model;
  }
  /** Next / previous index in a list of n with wrap-around (arrow keys); Home / End; -1 for an empty list. */
  function stepIndex(n, i, key) {
    if (!(n > 0)) return -1;
    if (key === "Home") return 0;
    if (key === "End") return n - 1;
    const step = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
    if (i < 0) return step < 0 ? n - 1 : 0;
    return (i + step + n) % n;
  }
  /** How long typed letters keep adding to a type-ahead jump (ms; pi-pocket (MIT) web/sheets/folder.js uses 800). */
  const TYPE_AHEAD_MS = 800;
  /**
   * Type-ahead in a list (the folder picker): `key` added to the text typed within TYPE_AHEAD_MS (prev: the last
   * result, or null), case-insensitive; index is the first name starting with the text, -1 for none.
   * Returns { text, at, index } (keep it as the next prev).
   */
  function typeAhead(prev, key, now, names) {
    const text = (prev && now - prev.at >= 0 && now - prev.at < TYPE_AHEAD_MS ? prev.text : "") + String(key).toLowerCase();
    const index = (names || []).findIndex((n) => String(n).toLowerCase().startsWith(text));
    return { text, at: now, index };
  }
  /**
   * Why a message cannot be sent, from the next model's state (/api/me provider.modelState or the session's
   * /model state), the number of configured providers and whether there is a model at all (a default whose provider was
   * logged out is still a model): "" when it can.
   */
  function blockReason(state, configured, hasModel) {
    if (!state || state === "ok") return "";
    if (state === "needs_sign_in") return t("err.needs_sign_in");
    if (state === "model_unavailable") return t("err.model_unavailable");
    if (hasModel) return t("err.provider_unconfigured");
    return Number(configured) > 0 ? t("model.choose") : t("send.blockReason");
  }
  /**
   * An `event: providers` payload (Stage 2.5l: a provider's needs-sign-in mark came or went, server.ts) as
   * {id, name, needsSignIn, count}, or null when it is not one. The name falls back to the id.
   */
  function signInChange(data) {
    let v = data;
    if (typeof v === "string") { try { v = JSON.parse(v); } catch { return null; } }
    const p = v && typeof v === "object" ? v.provider : null;
    if (!p || typeof p.id !== "string" || !p.id || typeof v.needsSignIn !== "boolean") return null;
    const count = Number(v.count);
    return { id: p.id, name: typeof p.name === "string" && p.name ? p.name : p.id, needsSignIn: v.needsSignIn, count: Number.isFinite(count) && count > 0 ? Math.floor(count) : 0 };
  }
  /**
   * Keeps `marks` (a Map of provider id -> name: the needs-sign-in marks this page has seen) in step with one
   * signInChange() and returns the provider the expired sign-in notice should name next, {id, name}, or null when no
   * mark is left: a new mark names itself; a cleared one hands the notice to the most recent mark still standing.
   */
  function signInNext(marks, c) {
    if (c.needsSignIn) { marks.delete(c.id); marks.set(c.id, c.name); return { id: c.id, name: c.name }; }
    marks.delete(c.id);
    let last = null;
    for (const [id, name] of marks) last = { id, name };
    return last;
  }
  /** The flow card's text for a finished-with-error sign-in: the code's text, else the generic failure. */
  function flowErrorText(code) { return typeof code === "string" && has(`err.${code}`) ? t(`err.${code}`) : t("err.login_failed"); }
  /**
   * A sign-in notice (auth_url, device_code, info, progress) as DOM: links are https (or loopback http) from the server,
   * re-checked with safeHref; device codes carry data-copy for the page's copy handler. Unknown types give null.
   */
  function flowNoticeDom(doc, ev) {
    const div = (cls, text) => { const n = doc.createElement("div"); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
    const linkBtn = (href, label) => {
      const a = link(doc, href, [icon(doc, "external"), doc.createTextNode(label)]);
      a.setAttribute("class", "btn btn-outline flow-link");
      return a;
    };
    if (!ev || ev.kind !== "event") return null;
    const box = div(`flow-ev flow-${ev.type}`);
    if (ev.type === "auth_url") {
      const href = safeHref(ev.url);
      if (href) box.appendChild(linkBtn(href, t("flow.open_page")));
      if (ev.instructions) box.appendChild(div("flow-msg", String(ev.instructions)));
      return box;
    }
    if (ev.type === "device_code") {
      const href = safeHref(ev.verificationUri);
      let shown = String(ev.verificationUri || "");
      try { if (href) { const u = new URL(href); shown = u.host + (u.pathname === "/" ? "" : u.pathname); } } catch {}
      box.appendChild(div("flow-msg", t("flow.device_code", { uri: shown })));
      const row = div("flow-code-row");
      const code = doc.createElement("code");
      code.className = "flow-code";
      code.textContent = String(ev.userCode || "");
      const copy = doc.createElement("button");
      copy.setAttribute("type", "button");
      copy.className = "btn btn-outline flow-copy";
      copy.setAttribute("data-copy", String(ev.userCode || ""));
      copy.appendChild(icon(doc, "copy"));
      const label = doc.createElement("span");
      label.textContent = t("flow.copy_code");
      copy.appendChild(label);
      row.appendChild(code);
      row.appendChild(copy);
      box.appendChild(row);
      if (href) box.appendChild(linkBtn(href, t("flow.open_page")));
      return box;
    }
    if (ev.type === "info" || ev.type === "progress") {
      box.appendChild(div("flow-msg", String(ev.message || "")));
      for (const l of Array.isArray(ev.links) ? ev.links : []) {
        const href = safeHref(l && l.url);
        if (href) box.appendChild(linkBtn(href, String((l && l.label) || href)));
      }
      return box;
    }
    return null;
  }
  Object.assign(api, { errText, sortProviders, filterProviders, providerSourceText, providerRowStatus, oauthLabel, signInText, thinkingLabel,
    modelKey, groupModelRows, modelRowText, mergeFavorites, filterModelRows, modelRefLabel, projectModelRef, projectModelText, stepIndex,
    TYPE_AHEAD_MS, typeAhead, blockReason, signInChange, signInNext, flowErrorText, flowNoticeDom });

  // ---- settings view (#settings/<tab>) ---------------------------------------------------------------------------
  const SETTINGS_TABS = ["providers", "models", "projects", "general"];
  /**
   * Adds a feature's settings tab (its name is t(`settings.<tab>`)) next to its own code (Stage 3.0e; a section below
   * this one): before "general", always the last. `after` (Stage 3.8k, optional): right after that tab instead, when it
   * is listed (the Subagents & team tab after "models"); never after "general".
   */
  function registerSettingsTab(tab, after) {
    if (SETTINGS_TABS.includes(tab)) return;
    const a = after && after !== "general" ? SETTINGS_TABS.indexOf(after) : -1;
    const i = a >= 0 ? a + 1 : SETTINGS_TABS.indexOf("general");
    SETTINGS_TABS.splice(i < 0 ? SETTINGS_TABS.length : i, 0, tab);
  }
  /**
   * The settings tab a URL hash (without "#") names, or null when it names none: "settings" alone is the first tab,
   * "settings/<tab>" that tab (an unknown one: the first), and the old "provider" page is the providers tab.
   */
  function settingsRoute(h) {
    h = String(h ?? "");
    if (h === "provider" || h === "settings") return "providers";
    if (!h.startsWith("settings/")) return null;
    const tab = h.slice(9);
    return SETTINGS_TABS.includes(tab) ? tab : "providers";
  }
  /** Theme choice: "light" | "dark" | "system" from the stored value (nothing stored, or junk: dark, the default). */
  const themeChoice = (stored) => (stored === "light" || stored === "system" ? stored : "dark");
  /** Settings > General > Thinking: shown unless "0" is stored (nothing stored, or junk: shown, the default). */
  const thinkingChoice = (stored) => stored !== "0";
  /**
   * Settings > General > Thinking > Keep activity folded (Stage 3.9z2, D185; pi-pocket 0.26.0 #175): thinking, tool
   * cards and tool groups stay on their one line until opened by hand, also while the agent works. Off unless "1" is
   * stored (this browser: localStorage piayn.foldActivity).
   */
  const foldActivityChoice = (stored) => stored === "1";
  /** Whether a thinking block shows open: `auto` (thinkingOpen: it streams with nothing after it) unless kept folded. */
  const thinkingShown = (auto, fold) => !fold && !!auto;
  Object.assign(api, { SETTINGS_TABS, registerSettingsTab, settingsRoute, themeChoice, thinkingChoice, foldActivityChoice, thinkingShown });

  // ---- reading conveniences (Stage 2.2f) ------------------------------------------------------------------------
  /**
   * Whether the thinking item at items[i] is shown open: only while it streams and nothing follows it yet (its answer
   * or a tool call has not started). Queued inputs (always last) do not count. Once the answer starts it folds.
   */
  function thinkingOpen(items, i) {
    const it = items[i];
    if (!it || it.type !== "thinking" || !it.live) return false;
    for (let k = i + 1; k < items.length; k++) if (!items[k].queued) return false;
    return true;
  }
  Object.assign(api, { thinkingOpen });
  // ---- file paths (Stage 2.4a; looksLikePath adapted from pi-pocket (MIT) web/ui.js) --------------------------------
  /** File types common enough that `name.ext` alone is surely a file, not code like `store.state`. */
  const FILE_TYPES = new Set("ts tsx js jsx mjs cjs json jsonc md mdx txt css scss html htm py rs go java kt rb php cs c h cc cpp hpp swift sh bash zsh fish yml yaml toml ini cfg conf env lock sql xml svg png jpg jpeg gif webp pdf vue svelte astro lua zig dart ex exs erl hs ml nix gradle csv log diff patch".split(" "));
  /**
   * Whether inline code names a file: `src/app.ts`, `./run.sh`, `/etc/hosts`, `app.ts:42`, `package.json`. A path with
   * folders needs an extension of some kind; a bare name needs a common one. Never a URL (no ":" but a trailing line
   * number), a command (no spaces), "~/..." (the project's HOME is a scratch folder the viewer cannot open) or "/".
   */
  function looksLikePath(text) {
    const s = String(text ?? "");
    if (s.length > 300) return false;
    if (/^(?:\.{1,2}|)\/[\w@.+-]+(?:\/[\w@.+-]+)*\/?(?::\d+(?:-\d+)?)?$/.test(s) && !/^\/+$/.test(s)) return true;
    if (/^(?:Makefile|Dockerfile|LICENSE|README|\.gitignore|\.env(?:\.\w+)?)$/.test(s)) return true;
    const m = /^((?:[\w@.+-]+\/)*)([\w@+-][\w@.+-]*\.([A-Za-z0-9]{1,10}))(?::\d+(?:-\d+)?)?$/.exec(s);
    return m !== null && (m[1] !== "" || FILE_TYPES.has(m[3].toLowerCase()));
  }
  /** A path node: data-path (what the viewer opens), a button for keys and screen readers. */
  function markPath(node, path) {
    node.setAttribute("data-path", path);
    node.setAttribute("role", "button");
    node.setAttribute("tabindex", "0");
    node.setAttribute("title", t("viewer.open", { path }));
  }
  /** "src/a.ts:42-50" -> {path: "src/a.ts", line: 42}; no line suffix -> {path, line: 0}. */
  function splitLine(text) {
    const m = /^(.*?):(\d+)(?:-\d+)?$/.exec(String(text ?? ""));
    return m && m[1] ? { path: m[1], line: Number(m[2]) } : { path: String(text ?? ""), line: 0 };
  }
  /**
   * A path written in a viewed Markdown file, as the viewer opens it: relative to that file's folder (`base`, an
   * absolute path), unless it is absolute already.
   */
  function fromBase(base, path) {
    const p = String(path ?? "");
    if (!base || p.startsWith("/")) return p;
    const parts = String(base).replace(/\/+$/, "").split("/");
    for (const part of p.split("/")) {
      if (part === "..") { if (parts.length > 1) parts.pop(); }
      else if (part !== "." && part !== "") parts.push(part);
    }
    return parts.join("/") || "/";
  }
  /** The folder of an absolute path ("/p/src/a.ts" -> "/p/src"). */
  const dirOf = (p) => { const s = String(p ?? ""); const i = s.lastIndexOf("/"); return i > 0 ? s.slice(0, i) : "/"; };
  /** The viewer's highlighter for a FileView's lang (its extension): a fence id ("ts" -> "js"), else by file name. */
  function viewerLang(lang, path) { return hlLang(lang) || langFromPath(path); }
  /** Whether the viewer renders the file as Markdown. */
  const isMarkdown = (lang) => lang === "md" || lang === "markdown" || lang === "mdx";
  /** The viewer's GET /view and /raw URLs for a path. */
  // raw: true -> an image's bytes (/raw); "html" -> an HTML file for the sandboxed preview frame (/html, Stage 3.8o)
  // (Stage 5.0p) "download" -> the file's bytes as an attachment (/download, D269)
  const viewUrl = (sid, path, raw) => `/api/sessions/${encodeURIComponent(sid)}/${raw === "html" ? "html" : raw === "download" ? "download" : raw ? "raw" : "view"}?path=${encodeURIComponent(path)}`;
  // the file viewer (GET /api/sessions/:id/view; bad_path is the projects')
  registerErrors({ outside_project: "err.outside_project", no_such_file: "err.no_such_file" });
  // a folder or file the server may not read (403, Stage 4.7r, D230): the Files tree and the viewer say so
  registerErrors({ folder_no_access: "err.folder_no_access", file_no_access: "err.file_no_access" });
  // the viewer's Download (Stage 5.0p, D269): not a regular file, over 512 MiB, two downloads of the project under way
  registerErrors({ not_a_file: "err.not_a_file", download_too_large: "err.download_too_large", download_busy: "err.download_busy" });
  Object.assign(api, { looksLikePath, markPath, splitLine, fromBase, dirOf, viewerLang, isMarkdown, viewUrl });

  // ---- the Changes view (Stage 2.5a; after pi-pocket (MIT) web/diff.js DiffReview) ---------------------------------
  // GET /api/sessions/:id/changes gives {git, noCommits?, files, more, piOnly} (src/changes.ts); one file's diff comes
  // from GET /changes/diff?path= and is shown with parseUnifiedDiff + diffDom, capped at CHANGE_DIFF_LINES lines.
  /** The most diff lines one file shows (the rest: "N more lines"). */
  const CHANGE_DIFF_LINES = 5000;
  /** The list (no path) or one file's diff URL. */
  const changesUrl = (sid, path) => `/api/sessions/${encodeURIComponent(sid)}/changes${path === undefined ? "" : `/diff?path=${encodeURIComponent(path)}`}`;
  /** A git status letter's label key; "" for a file the agent edited that has no uncommitted change (piOnly). */
  const CHANGE_STATUS = { M: "changes.status.M", A: "changes.status.A", D: "changes.status.D", R: "changes.status.R", "??": "changes.status.new" };
  /**
   * The rows the list shows: the changed files (only the agent's with `piOnly`), then the files the agent edited that
   * have no uncommitted change (status "", noChange: true; in both views: they are the agent's by definition).
   */
  function changeRows(c, piOnly) {
    const files = Array.isArray(c && c.files) ? c.files : [], mine = Array.isArray(c && c.piOnly) ? c.piOnly : [];
    return [
      ...files.filter((f) => !piOnly || f.byPi).map((f) => ({ ...f, status: Object.prototype.hasOwnProperty.call(CHANGE_STATUS, f.status) ? f.status : "M" })),
      ...mine.map((f) => ({ path: f.path, status: "", byPi: true, noChange: true, entryId: f.entryId, ...(f.masked ? { masked: true } : {}) })),
    ];
  }
  /** The header badge's count: the uncommitted changes in git (listed and not), else the files the agent edited. */
  const changeCount = (c) => !c ? 0 : c.git ? (Array.isArray(c.files) ? c.files.length : 0) + (Number(c.more) || 0) : Array.isArray(c.piOnly) ? c.piOnly.length : 0;
  /** git's "Binary files a/x and b/x differ" (a diff without text lines). */
  const isBinaryDiff = (diff) => /^Binary files .* differ$/m.test(String(diff ?? "")) && !/^@@/m.test(String(diff ?? ""));
  /** The hunks a file's diff shows: file headers (diff --git, index, ---, +++) dropped, at most CHANGE_DIFF_LINES lines. */
  function changeHunks(diff) {
    const hunks = parseUnifiedDiff(diff).map((h) => (h.numbered ? h : { ...h, lines: h.lines.filter((l) => l.t !== "meta" || /^(rename|similarity|old mode|new mode|deleted file|new file)/.test(l.s)) }))
      .filter((h) => h.lines.length || h.header);
    return capHunks(hunks, 0, CHANGE_DIFF_LINES);
  }
  // GET /api/sessions/:id/changes*, POST /changes/revert (session_busy is the worktrees'); params.reason of not_revertible
  // is a deny.<code> key (renamed, conflict, folder)
  registerErrors({ no_such_change: "err.no_such_change", not_revertible: "err.not_revertible", git_failed: "err.git_failed" });
  Object.assign(api, { CHANGE_DIFF_LINES, changesUrl, CHANGE_STATUS, changeRows, changeCount, isBinaryDiff, changeHunks });

  // ---- earlier history (Stage 2.3d; adapted from pi-pocket (MIT) transcript.js History) ---------------------------
  // The state holds the newest 400 items of the view, which starts at the last compaction or reset. "Load earlier
  // messages" pages through the rest (GET /api/sessions/:id/history?before=<entryId>) into a list of its own above the
  // live one.
  /** The oldest stored entry the items show (their smallest entryId; live and queued items have none), or undefined. */
  function oldestEntryId(items) {
    let min;
    for (const it of items || []) if (!it.queued && typeof it.entryId === "number" && Number.isFinite(it.entryId) && (min === undefined || it.entryId < min)) min = it.entryId;
    return min;
  }
  /**
   * The loaded earlier items to show above the live ones: without those whose entry the live items already show (after
   * a compaction the view keeps some older entries), keyed "h:<key>" so they never take a live item's node.
   */
  function earlierView(hist, live) {
    const ids = new Set();
    for (const it of live || []) if (typeof it.entryId === "number") ids.add(it.entryId);
    const items = (hist || []).filter((it) => typeof it.entryId !== "number" || !ids.has(it.entryId));
    return { items, keys: itemKeys(items).map((k) => `h:${k}`) };
  }
  /**
   * When the live window moved on (its oldest entry liveMin is newer than `anchor`, the live start the loaded items
   * end at), the items it dropped come back from GET /history?before=<liveMin> (`page`): those of entries from the
   * anchor on are appended. null when the page did not reach back to the anchor (a gap would remain): start over.
   */
  function mergeEarlier(hist, anchor, liveMin, page) {
    const got = (page && page.items) || [];
    const reached = !page.hasMore || got.some((it) => typeof it.entryId === "number" && it.entryId <= anchor);
    if (!reached) return null;
    return { items: [...hist, ...got.filter((it) => typeof it.entryId === "number" && it.entryId >= anchor)], anchor: liveMin };
  }
  /** Whether the log is scrolled to (near) its end: auto-scroll stays on, the jump-to-latest button hides. */
  const atBottom = (scrollHeight, scrollTop, clientHeight, slack = 80) => scrollHeight - scrollTop - clientHeight < slack;
  /**
   * The Markdown export's file name (the same rule as src/export.ts exportFileName): the title with characters no file
   * system takes (and control characters) turned into "-", trimmed, at most 80 characters, then ".md";
   * "session-<id>.md" for an empty (or "(untitled)") title.
   */
  function exportFileName(title, id) {
    const base = rawTitle(title).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-").replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "").slice(0, 80).trim();
    return `${base || `session-${id}`}.md`;
  }
  Object.assign(api, { oldestEntryId, earlierView, mergeEarlier, atBottom, exportFileName });

  // ---- @ file mentions (Stage 2.4c; adapted from pi-pocket (MIT) web/files.js) ------------------------------------
  // The session folder's file list comes once from GET /api/sessions/:id/files; matching happens here as people type, so
  // suggestions never wait on the network. The agent gets the text as written (@src/app.ts) and reads what it names.
  /** How many suggestions show. */
  const MENTION_SHOWN = 50;
  /**
   * A list made ready for matching: `paths` has the folders first (ending in "/"; every folder that holds a file is
   * one), then the files; `lower` the same in lower case; `bases` where each name starts; `dirs` how many folders.
   * `last` (the previous query's matches, so each letter typed narrows them) and `memo` are kept on it by suggestFiles.
   */
  function prepareFiles(files) {
    // a path with a quote or a line break cannot be written as an @mention (mentionAt reads @"a"b as @"a"): left out
    files = files.filter((f) => !/["\n\r]/.test(f));
    const dirs = new Set();
    for (const file of files) for (let at = file.indexOf("/"); at !== -1; at = file.indexOf("/", at + 1)) dirs.add(file.slice(0, at + 1));
    const paths = [...dirs, ...files];
    const lower = paths.map((p) => p.toLowerCase());
    const bases = new Uint32Array(paths.length);
    for (let i = 0; i < paths.length; i++) bases[i] = lower[i].lastIndexOf("/", lower[i].length - 2) + 1;
    return { paths, lower, bases, dirs: dirs.size, last: null, memo: null };
  }
  /**
   * The `@path` being typed at the caret: { start, end, query } (start at the "@", end past the caret to the end of the
   * word or the closing quote), or null. An @ counts at the start or after a space or an opening bracket (not in
   * a@b.c); `@"my dir/fi` is a quoted one.
   */
  function mentionAt(text, caret) {
    // only the caret's line: a mention never spans a line break (a long text costs no more per keystroke)
    const m = /(?:^|[\s([{])@(?:"([^"\n]*)|([^\s"]*))$/.exec(text.slice(text.lastIndexOf("\n", caret - 1) + 1, caret));
    if (!m) return null;
    const quoted = m[1] !== undefined, query = quoted ? m[1] : m[2];
    const rest = (quoted ? /^[^"\n]*"?/ : /^\S*/).exec(text.slice(caret))[0];
    return { start: caret - query.length - (quoted ? 2 : 1), end: caret + rest.length, query };
  }
  /** How a path goes into a message: quoted when it has a space (prepareFiles leaves out paths with a quote). */
  const mentionText = (path) => (/\s/.test(path) ? `@"${path}"` : `@${path}`);
  /**
   * The text after picking `item` ({path, dir}) for the mention `m` of `text`: { text, caret }. A file goes in with a
   * space after it (none when one follows already: the caret goes past it); a folder goes in with its "/" and the caret stays inside it (before
   * the closing quote of a quoted one), so its own files show next.
   */
  function insertMention(text, m, item) {
    const written = mentionText(item.path), rest = text.slice(m.end);
    const space = item.dir || /^\s/.test(rest) ? "" : " ";
    const caret = m.start + written.length + (item.dir ? (written.endsWith('"') ? -1 : 0) : 1);
    return { text: `${text.slice(0, m.start)}${written}${space}${rest}`, caret };
  }
  const isBreak = (c) => c === 47 || c === 95 || c === 45 || c === 46 || c === 32; // / _ - . space
  /**
   * How well a lower-case path (whose name starts at `base`) matches the lower-case query: -1 for no match, else higher
   * is better. The name before the folders, whole words before parts, and a substring before scattered letters. Every
   * match is also a match of each shorter query, which lets typing narrow the last matches instead of the whole list.
   */
  function mentionScore(lower, base, query) {
    const end = lower.charCodeAt(lower.length - 1) === 47 ? lower.length - 1 : lower.length;
    let at = lower.indexOf(query, base);
    if (at !== -1 && at < end) {
      if (at === base) return end - base === query.length ? 1000 : 900;
      return isBreak(lower.charCodeAt(at - 1)) ? 800 : 700;
    }
    at = lower.indexOf(query);
    if (at !== -1) return at === 0 || lower.charCodeAt(at - 1) === 47 ? 600 : isBreak(lower.charCodeAt(at - 1)) ? 550 : 500;
    // scattered letters: forward to the earliest end, then back to the tightest start (fzf's first algorithm)
    let next = 0, stop = 0;
    for (; stop < lower.length && next < query.length; stop++) if (lower.charCodeAt(stop) === query.charCodeAt(next)) next++;
    if (next < query.length) return -1;
    let bonus = 0, start = stop - 1;
    for (next = query.length - 1; start >= 0; start--) {
      if (lower.charCodeAt(start) !== query.charCodeAt(next)) continue;
      if (start === 0 || isBreak(lower.charCodeAt(start - 1))) bonus += 12;
      if (--next < 0) break;
    }
    return Math.max(1, Math.min(399, 250 + bonus + (start >= base ? 100 : 0) - (stop - start - query.length) * 3));
  }
  /** Where the query shows in a path, for marking: the same places mentionScore found. */
  function mentionHits(lower, base, query) {
    const end = lower.charCodeAt(lower.length - 1) === 47 ? lower.length - 1 : lower.length;
    let at = lower.indexOf(query, base);
    if (at === -1 || at >= end) at = lower.indexOf(query);
    if (at !== -1) return Array.from({ length: query.length }, (_, i) => at + i);
    const hits = [];
    let next = 0, stop = 0;
    for (; stop < lower.length && next < query.length; stop++) if (lower.charCodeAt(stop) === query.charCodeAt(next)) next++;
    for (let i = stop - 1, want = query.length - 1; i >= 0 && want >= 0; i--) if (lower.charCodeAt(i) === query.charCodeAt(want)) { hits.unshift(i); want--; }
    return hits;
  }
  /** Better first: score, then shorter names (app.ts before app.test.ts), then shorter paths, then by path. */
  function mentionBetter(list, a, as, b, bs) {
    if (as !== bs) return as > bs;
    const pa = list.paths[a], pb = list.paths[b];
    const names = pa.length - list.bases[a] - (pb.length - list.bases[b]);
    if (names !== 0) return names < 0;
    return pa.length !== pb.length ? pa.length < pb.length : pa < pb;
  }
  /**
   * Suggestions for an @ query from a prepareFiles list: [{ path, dir, name, parent, nameHits, parentHits }] (hits:
   * offsets into name / parent to mark). An empty query, or one ending in "/", lists that folder's own entries (folders
   * first, then by name); any other matches the whole list, best first. At most `max`.
   */
  function suggestFiles(list, query, max = MENTION_SHOWN) {
    if (!list) return [];
    const needle = String(query || "").toLowerCase();
    if (list.memo && list.memo.needle === needle && list.memo.max === max) return list.memo.items;
    let picked;
    const folder = needle === "" || needle.endsWith("/");
    if (folder) {
      picked = [];
      for (let i = 0; i < list.paths.length; i++) {
        const l = list.lower[i];
        if (l.length > needle.length && l.startsWith(needle) && list.bases[i] === needle.length) picked.push(i);
      }
      picked.sort((a, b) => {
        const ad = a < list.dirs, bd = b < list.dirs;
        return ad !== bd ? (ad ? -1 : 1) : list.lower[a] < list.lower[b] ? -1 : list.lower[a] > list.lower[b] ? 1 : 0;
      });
      picked.splice(max);
    } else {
      // each letter typed narrows the last matches
      const from = list.last && needle.startsWith(list.last.needle) ? list.last.matches : null;
      const matches = [], top = [], scores = [];
      const count = from ? from.length : list.paths.length;
      for (let k = 0; k < count; k++) {
        const i = from ? from[k] : k;
        const v = mentionScore(list.lower[i], list.bases[i], needle);
        if (v < 0) continue;
        matches.push(i);
        if (top.length === max && !mentionBetter(list, i, v, top[max - 1], scores[max - 1])) continue;
        let place = Math.min(top.length, max - 1);
        while (place > 0 && mentionBetter(list, i, v, top[place - 1], scores[place - 1])) place--;
        top.splice(place, 0, i);
        scores.splice(place, 0, v);
        if (top.length > max) { top.pop(); scores.pop(); }
      }
      list.last = { needle, matches };
      picked = top;
    }
    const items = picked.map((i) => {
      const path = list.paths[i], dir = i < list.dirs, base = list.bases[i];
      const hits = folder ? [] : mentionHits(list.lower[i], base, needle);
      return { path, dir, name: path.slice(base, dir ? -1 : undefined), parent: path.slice(0, base),
        nameHits: hits.filter((h) => h >= base).map((h) => h - base), parentHits: hits.filter((h) => h < base) };
    });
    list.memo = { needle, max, items };
    return items;
  }
  /** `text` as spans with the characters at `hits` (offsets) in <mark>: built with createElement, never HTML. */
  function markedText(doc, text, hits) {
    const frag = doc.createDocumentFragment(), set = new Set(hits || []);
    let run = "", inHit = false;
    const flush = () => { if (!run) return; if (inHit) { const m = doc.createElement("mark"); m.textContent = run; frag.appendChild(m); } else frag.appendChild(doc.createTextNode(run)); run = ""; };
    for (let i = 0; i < text.length; i++) { const h = set.has(i); if (h !== inHit) { flush(); inHit = h; } run += text[i]; }
    flush();
    return frag;
  }
  Object.assign(api, { MENTION_SHOWN, prepareFiles, mentionAt, mentionText, insertMention, mentionScore, suggestFiles, markedText });


  // ---- slash commands (Stage 2.5d): "/name [text]" typed into the composer runs a command of the app instead of
  // going to the model (adapted from pi-pocket (MIT) web/commands.js COMMANDS / parseCommand / suggestCommands). Only
  // these names are taken, so "/usr/bin/foo is broken" or "/etc is odd" is still a message; a command without `args`
  // is taken only when nothing follows its name ("/stop the server first" is a message too; /instructions takes none
  // either: it opens the editor, so "/instructions are unclear" is a message, not a silent overwrite). Every entry's
  // description is t(`cmd.<name>`), the argument hint of one with `args` t(`cmd.<name>.args`). session: it needs an
  // open session (the popup leaves it out without one). What each one does is its App.command runner (app.js or an
  // app.d fragment; commandRegistry, Stage 3.2b).
  const COMMANDS = [
    { name: "compact", args: true, session: true },
    { name: "reset", args: true, session: true },
    { name: "instructions", session: true },
    { name: "model", args: true, session: true },
    { name: "thinking", args: true, session: true },
    { name: "stop", session: true },
    { name: "changes", session: true },
    { name: "export", session: true },
    { name: "help" },
  ];
  /** Adds a feature's commands next to its own code (Stage 3.0e): in call order, before "help" (always the last one). */
  function registerCommand(...cmds) {
    const i = COMMANDS.findIndex((c) => c.name === "help");
    COMMANDS.splice(i < 0 ? COMMANDS.length : i, 0, ...cmds);
  }
  /** The command a composer text runs, { name, arg, command }, or null for a message to the model. */
  function parseCommand(text, list = COMMANDS) {
    const m = /^\/([a-z][\w-]*)(?:\s+([\s\S]*))?$/i.exec(String(text ?? "").trim());
    if (!m) return null;
    const command = list.find((c) => c.name === m[1].toLowerCase());
    const arg = (m[2] || "").trim();
    return command && (command.args || !arg) ? { name: command.name, arg, command } : null;
  }
  /** What the popup filters by: the name typed after a leading "/" while the whole text is just that, else null. */
  function commandQuery(text) {
    const m = /^\/([\w:.-]*)$/.exec(String(text ?? ""));
    return m ? m[1].toLowerCase() : null;
  }
  /**
   * The commands of `list` matching a commandQuery, best first: [{ ...command, hits }] (hits: offsets into the name to
   * mark). Names that start with the query, then (two letters or more) names that hold it, then names with its letters
   * in order ("/cmp" finds /compact); the registry's order inside each. "" lists them all.
   */
  function suggestCommands(query, list = COMMANDS) {
    const q = String(query ?? "").toLowerCase(), found = [];
    for (const c of list) {
      const name = lower(c.name); // (a template's name may have capitals)
      let rank = -1, hits = [];
      if (name.startsWith(q)) { rank = 0; hits = Array.from({ length: q.length }, (_, i) => i); }
      else if (q.length >= 2 && name.includes(q)) { const at = name.indexOf(q); rank = 1; hits = Array.from({ length: q.length }, (_, i) => at + i); }
      else if (q.length >= 2) {
        let at = 0;
        for (let i = 0; i < name.length && at < q.length; i++) if (name[i] === q[at]) { hits.push(i); at++; }
        if (at === q.length) rank = 2;
      }
      if (rank >= 0) found.push({ rank, c: { ...c, hits } });
    }
    return found.sort((a, b) => a.rank - b.rank).map((x) => x.c);
  }
  /** The text a picked command puts into the composer: "/name", with a space after it when it takes an argument. */
  const commandText = (command) => `/${command.name}${command.args ? " " : ""}`;
  /**
   * The session's (or, before one exists, the project's) prompt templates and skills (GET /api/sessions/:id/commands,
   * /api/projects/:id/commands rows, Stage 2.5e) as popup entries after the built-in ones: { name ("review",
   * "skill:fix"), kind, description, argumentHint, server: true, args: true, session: false (a first message may be
   * one: sending it creates the session) }. A row with a built-in's name is left out (the built-in runs); so are malformed rows. They are not
   * parseCommand's: their text is sent, and the server expands it.
   */
  function serverCommands(rows, builtins = COMMANDS) {
    const taken = new Set(builtins.map((c) => c.name));
    const out = [];
    for (const r of Array.isArray(rows) ? rows : []) {
      if (!r || typeof r.name !== "string" || !/^(?:skill:)?[\w.-]+$/.test(r.name) || taken.has(r.name) || taken.has(lower(r.name))) continue;
      if (r.kind !== "template" && r.kind !== "skill") continue;
      taken.add(r.name);
      out.push({ name: r.name, kind: r.kind, description: String(r.description ?? ""), argumentHint: typeof r.argumentHint === "string" ? r.argumentHint : "", source: r.source === "global" ? "global" : "project", server: true, args: true, session: false });
    }
    return out;
  }
  Object.assign(api, { COMMANDS, registerCommand, parseCommand, commandQuery, suggestCommands, commandText, serverCommands });
  // ---- plan mode (Stage 2.5f): the state's plan {on, at} (absent: off; POST /api/sessions/:id/plan) ---------------------
  /** What "/plan <arg>" asks for: "" toggles `on`, on / off (any case) set it; null for anything else. */
  function planToggle(arg, on) {
    const a = lower(String(arg ?? "").trim());
    return a === "" ? !on : a === "on" ? true : a === "off" ? false : null;
  }
  /**
   * Whether the plan is there to approve: plan mode is on, the session is idle with nothing queued, and an answer came
   * after plan mode went on (state.plan.at) and after `keptAt` (the newest answer when the user chose "Keep planning").
   */
  function planProposed(state, keptAt) {
    const plan = state && state.plan;
    if (!plan || plan.on !== true || state.busy || state.compacting) return false;
    const items = Array.isArray(state.items) ? state.items : [];
    if (items.some((i) => i && i.queued)) return false;
    const at = latestAnswerAt(items);
    return at !== undefined && at > (Number(plan.at) || 0) && at > (Number(keptAt) || 0);
  }
  /**
   * When the newest stored answer came, or undefined: only when the run ended with it, i.e. the last item (thinking
   * aside) is an assistant text with a time. A run that stopped partway ends with a tool call, an error / Stopped /
   * cut-off note or the user's message: the text before its tool call is not a finished plan.
   */
  function latestAnswerAt(items) {
    for (let i = (items || []).length - 1; i >= 0; i--) {
      const it = items[i];
      if (it && it.type === "thinking") continue;
      return it && it.type === "assistant" && !it.queued && typeof it.at === "number" ? it.at : undefined;
    }
    return undefined;
  }
  registerCommand({ name: "plan", args: true, session: true });
  // POST /api/sessions/:id/plan {approve} (session_busy is the worktrees')
  registerErrors({ plan_off: "err.plan_off" });
  Object.assign(api, { planToggle, planProposed, latestAnswerAt });
  // ---- "done when" goals (Stage 2.5j): the state's goal {command, tries, max, at, checking?} (absent: none) ------------
  /**
   * What the goal chip says: {key, params} of its text (goal.chipChecking while a check runs in a working session,
   * goal.chipTries once a check failed, else goal.chip), or null without a goal.
   */
  function goalChip(state) {
    const g = state && state.goal;
    if (!g || typeof g.command !== "string" || !g.command) return null;
    const params = { command: g.command, tries: Number(g.tries) || 0, max: Number(g.max) || 5 };
    if (state.busy && typeof g.checking === "number") return { key: "goal.chipChecking", params };
    return { key: params.tries > 0 ? "goal.chipTries" : "goal.chip", params };
  }
  registerCommand({ name: "until", args: true, session: true });
  // POST /api/sessions/:id/goal (text_too_long is the context's, input_unscannable the send's)
  registerErrors({ bad_goal: "err.bad_goal", goal_secret: "err.goal_secret", goal_masked: "err.goal_masked" });
  Object.assign(api, { goalChip });
  // ---- scheduled messages (Stage 2.5k): the state's schedules [{id, text, next, every?, zone, createdAt, runs}] ---------
  /** The day names of `lang` (0 Sunday … 6 Saturday), short. */
  function dayNames(lang) {
    // 2026-10-04 was a Sunday
    try { const f = new Intl.DateTimeFormat(lang, { weekday: "short", timeZone: "UTC" }); return [0, 1, 2, 3, 4, 5, 6].map((d) => f.format(new Date(Date.UTC(2026, 9, 4 + d)))); }
    catch { return ["sun", "mon", "tue", "wed", "thu", "fri", "sat"]; }
  }
  /**
   * How a schedule reads in the list: `next` (when it goes out next, in its time zone and `lang`: weekday, date, time)
   * and, for a repeat, `repeat` {key, params} (sched.every* / sched.daily / sched.weekdays / sched.weekends / sched.days;
   * one with a time window, Stage 4.9n: sched.windowed {repeat, window});
   * once a repeat skipped turns (Stage 4.9m, D257: its last message still waited), `skipped` {count, at} (at: the last
   * skip, formatted as `next`).
   */
  function scheduleWhen(s, lang) {
    const o = { weekday: "short", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", hourCycle: "h23" };
    const when = (at) => {
      try { return new Intl.DateTimeFormat(lang, { ...o, timeZone: s.zone || undefined }).format(new Date(at)); }
      catch { try { return new Intl.DateTimeFormat(lang, o).format(new Date(at)); } catch { const d = new Date(at); return Number.isFinite(d.getTime()) ? d.toISOString() : String(at); } }
    };
    const next = when(s.next);
    const e = s && s.every;
    if (!e || typeof e !== "object") return { next };
    const n = s.skipped;
    if (Number.isSafeInteger(n) && n > 0) return { ...scheduleRepeat(e, lang, next), skipped: { count: n, at: typeof s.skippedAt === "number" && s.skippedAt > 0 ? when(s.skippedAt) : "" } };
    return scheduleRepeat(e, lang, next);
  }
  /** scheduleWhen's {next, repeat} of a repeat `e`. */
  function scheduleRepeat(e, lang, next) {
    if (typeof e.minutes === "number") {
      const m = e.minutes;
      const repeat = m % 1440 === 0 ? { key: "sched.everyDays", params: { count: m / 1440 } } : m % 60 === 0 ? { key: "sched.everyHours", params: { count: m / 60 } } : { key: "sched.everyMinutes", params: { count: m } };
      // (Stage 4.9n, D258) only inside a time window: sched.windowed {repeat, window} (both worded in the UI language now)
      const w = e.window;
      if (!w || typeof w !== "object" || typeof w.from !== "string" || typeof w.to !== "string") return { next, repeat };
      const p = { from: w.from, to: w.to }, wd = Array.isArray(w.days) ? w.days : undefined;
      const win = !wd ? t("sched.window", p) : wd.join() === "1,2,3,4,5" ? t("sched.windowWeekdays", p) : wd.join() === "0,6" ? t("sched.windowWeekends", p)
        : t("sched.windowDays", { ...p, days: wd.map((d) => dayNames(lang)[d] || String(d)).join(", ") });
      return { next, repeat: { key: "sched.windowed", params: { repeat: t(repeat.key, repeat.params), window: win } } };
    }
    const at = String(e.at || "");
    const days = Array.isArray(e.days) ? e.days : undefined;
    if (!days) return { next, repeat: { key: "sched.daily", params: { at } } };
    if (days.join() === "1,2,3,4,5") return { next, repeat: { key: "sched.weekdays", params: { at } } };
    if (days.join() === "0,6") return { next, repeat: { key: "sched.weekends", params: { at } } };
    const names = dayNames(lang);
    return { next, repeat: { key: "sched.days", params: { days: days.map((d) => names[d] || String(d)).join(", "), at } } };
  }
  /** How many scheduled messages the state has (the header chip: hidden at 0). */
  function scheduleCount(state) {
    return state && Array.isArray(state.schedules) ? state.schedules.length : 0;
  }
  registerCommand({ name: "schedule", args: true, session: true });
  // POST /api/sessions/:id/schedules, DELETE /schedules/<id> (text_too_long is the context's, input_unscannable the send's)
  registerErrors({
    bad_schedule: "err.bad_schedule", bad_zone: "err.bad_zone", bad_when: "err.bad_when", when_too_often: "err.when_too_often", when_too_far: "err.when_too_far",
    when_passed: "err.when_passed", when_ambiguous: "err.when_ambiguous", schedule_text_required: "err.schedule_text_required",
    too_many_schedules: "err.too_many_schedules", no_such_schedule: "err.no_such_schedule", schedule_changed: "err.schedule_changed",
    // (Stage 4.9n) a time window
    when_window_bad: "err.when_window_bad", when_window_same: "err.when_window_same", when_window_days: "err.when_window_days",
    when_window_clock: "err.when_window_clock", when_window_long: "err.when_window_long",
  });
  Object.assign(api, { scheduleWhen, scheduleCount, dayNames });
  /**
   * Settings > General > Restart server (Stage 2.5g): whether an /api/me answer comes from a new server process (its
   * boot id differs from the one before the restart; the old process may still answer for a moment).
   */
  function restartedServer(beforeBoot, me) {
    return !!me && me.ok === true && typeof me.boot === "string" && me.boot !== "" && me.boot !== beforeBoot;
  }
  Object.assign(api, { restartedServer });
  /** Whether the composer's text is the picked command's name typed out ("/name"): a built-in's in any case, a template's exactly. */
  const commandTyped = (text, c) => { const v = String(text ?? "").trim(); return c.server ? v === `/${c.name}` : lower(v) === `/${c.name}`; };
  /**
   * A message that is a typed template or skill command (the user item's `command`, Stage 2.5e): {label, typed}:
   * label "/name" or "skill:name", typed what was typed (the bubble shows it, the expanded text folded below). null else.
   */
  function commandOfItem(item) {
    const c = item && item.command;
    if (!c || typeof c.typed !== "string" || (c.kind !== "template" && c.kind !== "skill")) return null;
    return { kind: c.kind, name: String(c.name || ""), typed: c.typed };
  }
  /**
   * Models (GET /api/models rows) a "/model <query>" means: the ones whose "provider/id", id or name is the query (any
   * case), else those with every word of it in provider, id or name. The same id from several providers: `provider`'s.
   */
  function matchModels(rows, query, provider) {
    const q = lower(query).trim();
    if (!q) return [];
    const list = rows || [];
    let found = list.filter((m) => [`${m.provider}/${m.id}`, m.id, m.name || ""].some((s) => lower(s) === q));
    if (!found.length) { const keep = filterModelRows(list, q); found = list.filter((m) => keep.has(modelKey(m.provider, m.id))); }
    if (found.length > 1 && found.every((m) => m.id === found[0].id)) {
      const mine = found.find((m) => m.provider === provider);
      if (mine) found = [mine];
    }
    return found;
  }
  /** The thinking level of `levels` a "/thinking <arg>" names: its id or its label in the UI language (any case), else null. */
  function thinkingFor(levels, arg) {
    const a = lower(arg).trim();
    return (levels || []).find((lv) => lower(lv) === a || lower(thinkingLabel(lv)) === a) ?? null;
  }
  /**
   * The level being typed after "/thinking " (Stage 3.6h): the word so far ("" right after the space), lowercased, or
   * null when the text is anything else (another command, a second word, text after it).
   */
  function thinkingArgQuery(text) {
    const m = /^\/thinking[ \t]+(\S*)$/i.exec(String(text ?? ""));
    return m ? m[1].toLowerCase() : null;
  }
  /** The levels of `levels` that start with `partial` (by id or by the label in the UI language); all of them for "" or no match. */
  function thinkingOptions(levels, partial) {
    const list = Array.isArray(levels) ? levels.filter((lv) => typeof lv === "string" && lv) : [];
    const q = lower(partial).trim();
    if (!q) return list;
    const hit = list.filter((lv) => lower(lv).startsWith(q) || lower(thinkingLabel(lv)).startsWith(q));
    return hit.length ? hit : list;
  }
  /**
   * Models whose thinking level can be chosen (reasoning and two levels or more), for "/thinking" on a model without
   * them: the starred ones first (favorites: "provider/id" keys), then the rest in the list's order, at most `limit`.
   */
  function reasoningModels(rows, favorites, limit = 4) {
    const ok = (Array.isArray(rows) ? rows : []).filter((m) => m && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.length > 1);
    const fav = new Set(Array.isArray(favorites) ? favorites : []);
    const starred = ok.filter((m) => fav.has(`${m.provider}/${m.id}`));
    return [...starred, ...ok.filter((m) => !fav.has(`${m.provider}/${m.id}`))].slice(0, Math.max(0, limit));
  }
  Object.assign(api, { commandTyped, commandOfItem, matchModels, thinkingFor, thinkingArgQuery, thinkingOptions, reasoningModels });

  // ---- composer drafts and sent-message history (Stage 2.4e). Storage is passed in (the page gives localStorage) and
  // every access is in try/catch: a private window, blocked site data or a full quota only loses the stored copy.
  const DRAFT_MAX = 50000; // characters kept per stored draft (the composer itself keeps all of it in memory)
  const SENT_KEY = "piayn.sent", SENT_MAX = 50, SENT_TEXT_MAX = 4000;
  /** The localStorage key of a session's unsent composer text; no session (the new-session composer): "new". */
  function draftKey(sid) { return `piayn.draft.${sid ? String(sid) : "new"}`; }
  function readDraft(storage, sid) {
    try { const v = storage ? storage.getItem(draftKey(sid)) : null; return typeof v === "string" ? v : ""; } catch { return ""; }
  }
  /** Store (a blank text removes the key; a long one is cut at DRAFT_MAX). false: storage refused it. */
  function writeDraft(storage, sid, text) {
    try {
      if (!storage) return false;
      const v = String(text ?? "");
      if (!v.trim()) storage.removeItem(draftKey(sid)); else storage.setItem(draftKey(sid), v.slice(0, DRAFT_MAX));
      return true;
    } catch { return false; }
  }
  /**
   * Remove stored drafts (and their pastes, Stage 2.5n, kept uploads, Stage 4.6b, Ask cards' kept answers, Stage 4.9p, lib.d askStoreKey, waiting quotes, Stage 5.0t, lib.d quotesKey, and the Files tile's open folders, Stage 5.0w, piayn.files.open.<id>) of sessions not in `keepIds` (deleted elsewhere: another tab,
   * browser or the CLI, while this page was closed), so piayn.draft.* / piayn.pastes.* / piayn.attached.* keys do not pile up toward the
   * quota. The caller passes complete lists only (neither list at the server's cap). The "new" ones always stay. Returns how many were removed.
   */
  function pruneDrafts(storage, keepIds) {
    try {
      if (!storage || typeof storage.key !== "function") return 0;
      const ids = [...(keepIds || [])].filter(Boolean);
      const keep = new Set([...ids.map((id) => draftKey(id)), ...ids.map((id) => pastesKey(id)), ...ids.map((id) => attachedKey(id)), ...ids.map((id) => `piayn.ask.${id}`), ...ids.map((id) => `piayn.quotes.${id}`), ...ids.map((id) => `piayn.files.open.${id}`)]);
      keep.add(draftKey(null)); keep.add(pastesKey(null));
      const stale = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (typeof k === "string" && (k.startsWith("piayn.draft.") || k.startsWith("piayn.pastes.") || k.startsWith("piayn.attached.") || k.startsWith("piayn.ask.") || k.startsWith("piayn.quotes.") || k.startsWith("piayn.files.open.")) && !keep.has(k)) stale.push(k);
      }
      for (const k of stale) storage.removeItem(k);
      return stale.length;
    } catch { return 0; }
  }
  /** What this browser sent (any session), oldest first: the fallback after the open session's own messages. */
  function readSent(storage) {
    try {
      const list = JSON.parse((storage && storage.getItem(SENT_KEY)) || "[]");
      return Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.trim()) : [];
    } catch { return []; }
  }
  /** Remember a sent text as the newest (an identical one moves up); blank or longer than SENT_TEXT_MAX: not kept. */
  function rememberSent(storage, text) {
    const v = String(text ?? "");
    if (!v.trim() || v.length > SENT_TEXT_MAX) return;
    const list = readSent(storage).filter((x) => x !== v);
    list.push(v);
    try { storage.setItem(SENT_KEY, JSON.stringify(list.slice(-SENT_MAX))); } catch { /* the ring stays as it was */ }
  }
  /** ↑'s list, newest first: the session's own messages (oldest first in), then the ring's others; blanks and repeats out. */
  function historyList(sessionTexts, sent) {
    const out = [], seen = new Set();
    for (const src of [sessionTexts || [], sent || []]) {
      for (let i = src.length - 1; i >= 0; i--) {
        const v = src[i];
        if (typeof v !== "string" || !v.trim() || seen.has(v)) continue;
        seen.add(v);
        out.push(v);
      }
    }
    return out;
  }
  /**
   * One ↑/↓ press through `list` (newest first; adapted from pi-pocket (MIT) composer.js browseHistory). state: null
   * (not browsing) or { index, draft }. ↑ starts in an empty box or with the caret at 0 (as pi-pocket: in a long line that
   * wraps, ↑ first moves the caret up the visual rows, which a "\n" check cannot see), then goes further back from the
   * first line; ↓ on the last line comes forward and finally back to the draft. Returns
   * { state, text } (put text in the box) or null (the key is the caret's own).
   */
  function browseHistory(state, key, value, caret, list) {
    const v = String(value ?? ""), at = Math.max(0, Math.min(v.length, caret | 0)), n = (list || []).length;
    if (key === "ArrowUp") {
      if (state ? v.slice(0, at).includes("\n") : v && at > 0) return null;
      const index = state ? state.index + 1 : 0;
      if (index >= n) return null;
      return { state: { index, draft: state ? state.draft : v }, text: list[index] };
    }
    if (key !== "ArrowDown" || !state || v.slice(at).includes("\n")) return null;
    const index = state.index - 1;
    return index < 0 ? { state: null, text: state.draft } : { state: { index, draft: state.draft }, text: list[index] };
  }
  /**
   * Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): a session's finished uploads, kept with its stored draft so a
   * reload keeps them (piayn.attached.<sid>; a session only: a file needs one). References only, never bytes:
   * [{name, display, size, image}], at most ATTACHED_MAX (the composer's MAX_ATTACH).
   */
  const ATTACHED_MAX = 10;
  function attachedKey(sid) { return `piayn.attached.${String(sid)}`; }
  /** One kept reference as it may be stored: a stored upload name, a display (200 characters at most; else the name), a size. */
  function attachedRef(a) {
    if (!a || typeof a !== "object" || typeof a.name !== "string" || !STORED_NAME.test(a.name)) return undefined;
    const display = typeof a.display === "string" && a.display && a.display.length <= 200 ? a.display : a.name;
    const size = Number(a.size);
    return { name: a.name, display, size: Number.isFinite(size) && size >= 0 ? size : 0, image: a.image === true };
  }
  /** A session's kept references, each checked (attachedRef; a name once); garbage, a missing key or no session: none. */
  function readAttached(storage, sid) {
    try {
      if (!storage || !sid) return [];
      const v = JSON.parse(storage.getItem(attachedKey(sid)) || "[]");
      const out = [], seen = new Set();
      for (const x of Array.isArray(v) ? v : []) {
        const r = attachedRef(x);
        if (!r || seen.has(r.name)) continue;
        seen.add(r.name);
        out.push(r);
        if (out.length >= ATTACHED_MAX) break;
      }
      return out;
    } catch { return []; }
  }
  /** Store a session's finished uploads (anything holding name / display / size / image; none removes the key). false: storage refused it. */
  function writeAttached(storage, sid, list) {
    try {
      if (!storage || !sid) return false;
      const refs = [], seen = new Set();
      for (const x of Array.isArray(list) ? list : []) {
        const r = attachedRef(x);
        if (r && !seen.has(r.name) && refs.length < ATTACHED_MAX) { seen.add(r.name); refs.push(r); }
      }
      if (!refs.length) storage.removeItem(attachedKey(sid)); else storage.setItem(attachedKey(sid), JSON.stringify(refs));
      return true;
    } catch { return false; }
  }
  /**
   * Of a reload's kept references, the ones to put back: not sent or queued already (a message the session's state
   * shows with that file of its own folder: a reload while it was on its way) and still stored on the server
   * (`present`: GET /uploads?names= {files: [{name, size}]}, its size taken).
   */
  function attachedBack(kept, items, present, sid) {
    const sent = new Set();
    for (const it of Array.isArray(items) ? items : []) {
      if (!it || it.type !== "user" || !Array.isArray(it.attachments)) continue;
      for (const a of it.attachments) if (a && typeof a.name === "string" && (a.owner === undefined || String(a.owner) === String(sid))) sent.add(a.name);
    }
    const there = new Map((Array.isArray(present) ? present : []).filter((f) => f && typeof f.name === "string").map((f) => [f.name, f]));
    return (Array.isArray(kept) ? kept : []).filter((a) => a && !sent.has(a.name) && there.has(a.name))
      .map((a) => ({ ...a, size: Number(there.get(a.name).size) >= 0 ? Number(there.get(a.name).size) : a.size }));
  }
  Object.assign(api, { DRAFT_MAX, SENT_MAX, SENT_TEXT_MAX, draftKey, readDraft, writeDraft, pruneDrafts, readSent, rememberSent, historyList,
    browseHistory, ATTACHED_MAX, attachedKey, readAttached, writeAttached, attachedBack });

  // ---- long pastes and long messages (Stage 2.5n; adapted from pi-pocket (MIT) composer.js expandPastes and
  // transcript.js Collapsible). A paste over PASTE_LINES lines or PASTE_CHARS characters goes into the composer as a
  // "[Pasted #n: 300 lines]" token; the text itself is kept per session (memory + piayn.pastes.<sid|new>) and put back
  // in the token's place when the message is sent. The token is ASCII English in every UI language, so it still
  // matches after a language switch (and a typed "[Pasted #n]" of a known n expands too, as in pi-pocket).
  const PASTE_LINES = 20, PASTE_CHARS = 1000;
  const PASTED = /\[Pasted #(\d+)(?::[^\]\n]*)?\]/g;
  /** Long enough to go in as a placeholder (a trailing newline is not a line of its own). */
  function isLongPaste(value) {
    const v = String(value ?? "");
    return v.length > PASTE_CHARS || v.replace(/\n$/, "").split("\n").length > PASTE_LINES;
  }
  /** The composer token for paste `n`: its line count, or its length when it is one long line. */
  function pasteLabel(n, value) {
    const v = String(value ?? ""), lines = v.replace(/\n$/, "").split("\n").length;
    return `[Pasted #${n}: ${lines > 1 ? `${lines} lines` : `${v.length} chars`}]`;
  }
  /** The next free paste number of a session's pastes ({n: text}). */
  function nextPasteId(pastes) {
    return Math.max(0, ...Object.keys(pastes || {}).map(Number).filter((n) => Number.isInteger(n))) + 1;
  }
  /** The message with each known token replaced by its paste; an unknown number stays as typed. */
  function expandPastes(text, pastes) {
    const have = pastes || {};
    return String(text ?? "").replace(PASTED, (whole, n) => (Object.hasOwn(have, n) && typeof have[n] === "string" ? have[n] : whole));
  }
  /** The pastes whose token is still in `text` (a deleted token drops its paste). Same object when nothing went. */
  function keptPastes(pastes, text) {
    const have = pastes || {}, keys = Object.keys(have);
    if (!keys.length) return have;
    const used = new Set([...String(text ?? "").matchAll(PASTED)].map((m) => m[1]));
    if (keys.every((k) => used.has(k))) return have;
    const out = {};
    for (const k of keys) if (used.has(k)) out[k] = have[k];
    return out;
  }
  /** Some token in `text` stands for a known paste (the composer's hint line). */
  function hasPastes(text, pastes) {
    const have = pastes || {};
    if (!Object.keys(have).length) return false;
    for (const m of String(text ?? "").matchAll(PASTED)) if (Object.hasOwn(have, m[1])) return true;
    return false;
  }
  /** The localStorage key of a session's pastes; no session: "new" (as draftKey). */
  function pastesKey(sid) { return `piayn.pastes.${sid ? String(sid) : "new"}`; }
  function readPastes(storage, sid) {
    try {
      const v = JSON.parse((storage && storage.getItem(pastesKey(sid))) || "{}");
      const out = {};
      if (v && typeof v === "object" && !Array.isArray(v)) for (const [k, s] of Object.entries(v)) if (/^\d+$/.test(k) && typeof s === "string") out[k] = s;
      return out;
    } catch { return {}; }
  }
  /** Store a session's pastes (none removes the key). false: storage refused it (the composer still has them in memory). */
  function writePastes(storage, sid, pastes) {
    try {
      if (!storage) return false;
      if (!Object.keys(pastes || {}).length) storage.removeItem(pastesKey(sid)); else storage.setItem(pastesKey(sid), JSON.stringify(pastes));
      return true;
    } catch { return false; }
  }
  /** A user message this long shows folded, with "Show more" (pi-pocket folds at 600 characters). */
  const FOLD_CHARS = 600, FOLD_LINES = 15;
  function longMessage(text) {
    const v = String(text ?? "");
    return v.length > FOLD_CHARS || v.split("\n").length > FOLD_LINES;
  }
  Object.assign(api, { PASTE_LINES, PASTE_CHARS, isLongPaste, pasteLabel, nextPasteId, expandPastes, keptPastes, hasPastes, pastesKey, readPastes,
    writePastes, FOLD_CHARS, FOLD_LINES, longMessage });

  /**
   * The header's branch pill (Stage 2.5b): the session's git head as the server read it (state.branch, state.detached),
   * else, while the head is not known yet (no state, or one with branchPending: the server's read was still under way),
   * the branch its worktree was made on (`worktree`, its list row or /state). A state without branchPending and without
   * branch means no head (not in git, or a worktree that lost its .git): no pill, not the stale worktree branch. Returns
   * { text, title, detached } or null. A worktree session keeps the worktree wording.
   */
  function branchPill(state, worktree) {
    const own = worktree && typeof worktree.branch === "string" && worktree.branch ? worktree.branch : "";
    const live = state && typeof state.branch === "string" && state.branch ? state.branch : "";
    const text = state && !state.branchPending ? live : live || own;
    if (!text) return null;
    const detached = !!(live && state.detached);
    const title = detached ? t("worktree.detachedTitle", { sha: text }) : own ? t("worktree.pillTitle", { branch: text }) : t("worktree.branchTitle", { branch: text });
    return { text, title, detached };
  }
  Object.assign(api, { branchPill });

  // ---- Sidebar row status, tab title and favicon (Stage 2.5c; the seen marks are adapted from pi-pocket (MIT) web/seen.js)
  // The server's list rows carry busy (while a session works) and endedAt (when its last run ended, the server's clock,
  // kept by the running process only); `sessions` SSE events patch them. A session is unread when its run ended after
  // this browser last looked at it: piayn.seen.<id> holds the endedAt it saw, piayn.seenSince the server's clock when
  // this browser first asked (runs that ended before count as seen). Every mark is a server time, so no clock offset is
  // needed. Storage may refuse (private mode, quota): every access is guarded, and without it nothing is ever unread.
  const SEEN_PREFIX = "piayn.seen.", SEEN_SINCE = "piayn.seenSince";
  /** The seen marks: { id: endedAt }. */
  function readSeen(storage) {
    const seen = {};
    try {
      if (!storage || typeof storage.key !== "function") return seen;
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        const at = typeof k === "string" && k.startsWith(SEEN_PREFIX) ? Number(storage.getItem(k)) : 0;
        if (at > 0) seen[k.slice(SEEN_PREFIX.length)] = at;
      }
    } catch {}
    return seen;
  }
  /** Since when runs count (the server's clock): the stored value, else `now` stored as it (once per browser); null when
   * neither is known (storage refused and no `now`): then nothing is unread. */
  function seenSince(storage, now) {
    try {
      const v = Number(storage && storage.getItem(SEEN_SINCE));
      if (v > 0) return v;
      if (typeof now === "number" && now > 0) { storage.setItem(SEEN_SINCE, String(now)); return now; }
    } catch {}
    return typeof now === "number" && now > 0 ? now : null;
  }
  /** Mark a session's finished run seen (`at`: its endedAt): kept in `seen` and stored. Only a later mark counts (another
   * tab may have stored one already). Returns whether the mark moved. */
  function markSeen(storage, seen, id, at) {
    if (!id || typeof at !== "number" || !(at > 0)) return false;
    let stored = 0;
    try { stored = Number(storage && storage.getItem(SEEN_PREFIX + id)) || 0; } catch {}
    const next = Math.max(stored, at);
    const moved = next > (seen[id] || 0);
    seen[id] = next;
    if (next > stored) { try { storage.setItem(SEEN_PREFIX + id, String(next)); } catch {} }
    return moved;
  }
  // Marked unread by hand (Stage 4.1f, D194: the session menu's Mark unread): piayn.unread.<id> = "1" in this browser,
  // until the session is opened again or marked read. Unread whatever its runs say (a session with no ended run too).
  const UNREAD_PREFIX = "piayn.unread.";
  /** The sessions marked unread by hand: a Set of ids. */
  function readUnread(storage) {
    const out = new Set();
    try {
      if (!storage || typeof storage.key !== "function") return out;
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (typeof k === "string" && k.startsWith(UNREAD_PREFIX) && k.length > UNREAD_PREFIX.length) out.add(k.slice(UNREAD_PREFIX.length));
      }
    } catch {}
    return out;
  }
  /** Mark session `id` unread (`on`) or not, in `marked` and stored. Returns whether it changed. */
  function markUnread(storage, marked, id, on) {
    if (!id) return false;
    const key = String(id), had = marked.has(key);
    if (on) marked.add(key); else marked.delete(key);
    try { if (on) storage.setItem(UNREAD_PREFIX + key, "1"); else storage.removeItem(UNREAD_PREFIX + key); } catch {}
    return had !== !!on;
  }
  /** Remove the marks of sessions not in `keepIds` (deleted ones; the unread marks too); returns how many went. */
  function pruneSeen(storage, keepIds) {
    try {
      if (!storage || typeof storage.key !== "function") return 0;
      const keep = new Set([...(keepIds || [])].filter(Boolean).map(String));
      const stale = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        const p = typeof k !== "string" ? "" : k.startsWith(SEEN_PREFIX) ? SEEN_PREFIX : k.startsWith(UNREAD_PREFIX) ? UNREAD_PREFIX : "";
        if (p && !keep.has(k.slice(p.length))) stale.push(k);
      }
      for (const k of stale) storage.removeItem(k);
      return stale.length;
    } catch { return 0; }
  }
  /** A row's status: "asking" while its run waits for the person's answer on an Ask card (Stage 4.1d), "busy" while it
   * works ("limited" while its run waits for a provider's limit, Stage 3.9u), "unread" for a run that ended since it was
   * last seen or one marked unread by hand (`marked`, a Set of ids), else "". */
  function rowStatus(row, seen, since, marked) {
    if (!row) return "";
    if (row.asking) return "asking";
    if (row.busy) return row.limited ? "limited" : "busy";
    if (marked && marked.has(String(row.id))) return "unread";
    const at = row.endedAt;
    return since !== null && since !== undefined && typeof at === "number" && at > Math.max(since, (seen && seen[row.id]) || 0) ? "unread" : "";
  }
  /** A row's status mark (Stage 4.3b, D204; after pi-pocket (MIT) 71416647): rowStatus, but "linked" over "unread" and
   * "" while its linked sessions (subagents, team members), at any depth, work (row.linkedBusy, src/features/priority.ts):
   * it waits for their reports. The menu's read / unread stays rowStatus's (it is about the session's own answer); the
   * counts (activityCounts) take linkedBusy as working since Stage 4.6e (D216). */
  function rowMark(row, seen, since, marked) {
    const st = rowStatus(row, seen, since, marked);
    return (st === "" || st === "unread") && row && row.linkedBusy ? "linked" : st;
  }
  /**
   * Apply a `sessions` event ({busy: [ids], ended: {id: endedAt}, limited?: [ids], asking?: [ids]}) to list rows (the same session may sit in more than one
   * list): busy set or dropped, endedAt raised. Returns { changed, unknown }: whether a row changed, and the working
   * ids no row holds (a session started elsewhere: the list is fetched again).
   */
  function applyActivity(rows, ev) {
    const busy = new Set(ev && Array.isArray(ev.busy) ? ev.busy.map(String) : []);
    const ended = (ev && ev.ended && typeof ev.ended === "object") ? ev.ended : {};
    const limited = new Set(ev && Array.isArray(ev.limited) ? ev.limited.map(String) : []); // (Stage 3.9u; absent: none)
    const asking = new Set(ev && Array.isArray(ev.asking) ? ev.asking.map(String) : []); // (Stage 4.1d; absent: none)
    const linked = new Set(ev && Array.isArray(ev.linkedBusy) ? ev.linkedBusy.map(String) : []); // (Stage 4.3b; absent: none)
    // (Stage 4.1e) failed runs {id: why} and failed subagents {id: [names]}: every event names them all (absent: none)
    const failed = ev && ev.failed && typeof ev.failed === "object" ? ev.failed : {};
    const failedAgents = ev && ev.failedAgents && typeof ev.failedAgents === "object" ? ev.failedAgents : {};
    const seenIds = new Set();
    let changed = false;
    for (const r of rows || []) {
      if (!r || !r.id) continue;
      seenIds.add(r.id);
      if (busy.has(r.id) !== !!r.busy) { if (busy.has(r.id)) r.busy = true; else delete r.busy; changed = true; }
      if (limited.has(r.id) !== !!r.limited) { if (limited.has(r.id)) r.limited = true; else delete r.limited; changed = true; }
      if (asking.has(r.id) !== !!r.asking) { if (asking.has(r.id)) r.asking = true; else delete r.asking; changed = true; }
      if (linked.has(r.id) !== !!r.linkedBusy) { if (linked.has(r.id)) r.linkedBusy = true; else delete r.linkedBusy; changed = true; }
      const why = typeof failed[r.id] === "string" ? failed[r.id] : undefined;
      if (why !== r.failed) { if (why !== undefined) r.failed = why; else delete r.failed; changed = true; }
      const kids = Array.isArray(failedAgents[r.id]) ? failedAgents[r.id].filter((n) => typeof n === "string") : [];
      if (kids.join("\u0000") !== (r.failedAgents || []).join("\u0000")) { if (kids.length) r.failedAgents = kids; else delete r.failedAgents; changed = true; }
      const at = ended[r.id];
      if (typeof at === "number" && !(r.endedAt >= at)) { r.endedAt = at; changed = true; }
    }
    return { changed, unknown: [...busy].filter((id) => !seenIds.has(id)) };
  }
  /**
   * How many listed sessions work, how many are unread and (Stage 4.1d) how many wait for an answer (each session once in
   * each count). (Stage 4.6e, D216) A session whose linked sessions work (row.linkedBusy) works too, as its row's mark
   * (rowMark "linked") and the Priority view's Working say; an unread answer of it stays unread as well, as the Priority
   * view's Ready to read says: such a session is in both counts (the title's "(N)" and its "●"; the favicon's unread dot
   * wins as before). One that asks is asking only, as its mark and Needs you.
   */
  function activityCounts(rows, seen, since, marked) {
    const by = new Map();
    for (const r of rows || []) if (r && r.id && !by.has(r.id)) by.set(r.id, r);
    let working = 0, unread = 0, asking = 0;
    for (const r of by.values()) {
      const s = rowStatus(r, seen, since, marked);
      if (s === "asking") { asking++; continue; }
      if (s === "busy" || s === "limited" || r.linkedBusy) working++;
      if (s === "unread") unread++;
    }
    return { working, unread, asking };
  }
  /** The tab's title: "? " while Pi waits for an answer (Stage 4.1d), "(N) " for unread sessions, "● " while any works
   * (or, Stage 4.6e, its linked sessions do), then the open session's title (else piayn). */
  function tabTitle(title, counts) {
    const c = counts || {};
    return `${c.asking > 0 ? "? " : ""}${c.unread > 0 ? `(${c.unread}) ` : ""}${c.working > 0 ? "● " : ""}${title || "piayn"}`;
  }
  /** The favicon: a dot for an unread answer or a question waiting (before working), another while a session works. */
  function faviconFor(counts) {
    const c = counts || {};
    return c.unread > 0 || c.asking > 0 ? "/favicon-unread.svg" : c.working > 0 ? "/favicon-busy.svg" : "/favicon.svg";
  }
  Object.assign(api, { readSeen, seenSince, markSeen, readUnread, markUnread, pruneSeen, rowStatus, rowMark, applyActivity, activityCounts, tabTitle, faviconFor });

  // ---- find in session (Stage 2.5i; adapted from pi-pocket (MIT) web/sheets/find.js): the server finds the matches
  // in the whole history (GET /api/sessions/:id/search); these place them in the log and mark them.
  /** The query as the server matches it: trimmed, runs of white space as one space, lowercased ("" for none). */
  function findNeedle(q) { return String(q ?? "").trim().replace(/\s+/g, " ").toLowerCase(); }
  /**
   * Where `needle` (findNeedle) occurs in `text`, ignoring case, its spaces matching any run of white space (a line
   * break in the log's text): [start, end] pairs in order, not overlapping, at most `max`.
   */
  function findRanges(text, needle, max = 1000) {
    const out = [];
    if (!needle || typeof text !== "string" || !text) return out;
    const re = new RegExp(needle.split(" ").map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "giu");
    for (let m; out.length < max && (m = re.exec(text));) {
      if (!m[0]) { re.lastIndex++; continue; }
      out.push([m.index, m.index + m[0].length]);
    }
    return out;
  }
  /**
   * The match to show after `i` of `count` (newest first): dir 1 an older one (Enter, the up arrow), -1 a newer one
   * (Shift+Enter, the down arrow), wrapping around; none chosen yet (-1) starts at the newest (or the oldest going
   * newer). -1 without matches.
   */
  function findStep(i, count, dir) {
    if (!(count > 0)) return -1;
    if (!(i >= 0 && i < count)) return dir < 0 ? count - 1 : 0;
    return (i + (dir < 0 ? -1 : 1) + count) % count;
  }
  /**
   * The log node of a match among those of its entry (`cands`: {type, node} in the log's order): the n-th item of the
   * entry when it has the match's type (an answer's thinking, texts and tool cards share one entry), else the first of
   * that type, else the first. undefined without any.
   */
  function findTarget(cands, match) {
    if (!Array.isArray(cands) || !cands.length || !match) return undefined;
    const nth = cands[match.n];
    if (nth && nth.type === match.type) return nth.node;
    const same = cands.find((c) => c.type === match.type);
    return (same || cands[0]).node;
  }
  /** Who a match is from, for its line under the find bar: the tool's name for a call, else a dictionary text. */
  function findWho(match) {
    const m = match || {};
    if (m.type === "tool") return typeof m.name === "string" && m.name ? m.name : t("find.tool");
    return t(m.type === "user" ? "find.you" : m.type === "assistant" ? "find.pi" : m.type === "thinking" ? "find.thinking" : "find.note");
  }
  /** The find bar's count: searching, nothing found, how many, or which one of how many. */
  function findCount(f) {
    const s = f || {};
    if (s.loading) return t("find.searching");
    if (!s.q) return "";
    if (!(s.total > 0)) return t("find.none");
    return s.i >= 0 ? t("find.count", { index: s.i + 1, total: s.total }) : t("find.total", { count: s.total });
  }
  // GET /api/sessions/:id/search (params.max)
  registerErrors({ bad_find_query: "find.badQuery" });
  Object.assign(api, { findNeedle, findRanges, findStep, findTarget, findWho, findCount });

  // ---- the back stack (Stage 2.5t; the idea adapted from pi-pocket (MIT) web/back.js): every layer over the chat (the
  // drawer, a menu, a dialog, the file viewer, the Changes view, the find bar, the folder picker) is a history entry of
  // its own, so Back (a phone's back gesture or button, the browser's) closes the newest layer instead of leaving the
  // session. Each entry this writes carries its depth (history.state.piaynLayers: how many layers stand at it) and the
  // URL it was written with (piaynUrl). A popstate closes the layers above the depth it lands on. The app closing a
  // layer itself (a tap, Esc) takes its entry back off with go(-n) - unless the route changed meanwhile (a session
  // opened from the drawer: syncHash replaced the entry's URL), then the entry stays as the new route's, its depth
  // lowered, so Back goes to the previous session and not to the drawer. History writes wait for the end of the task
  // (h.defer), so a layer swapped for another (a menu item that opens a dialog) writes nothing and several closes net
  // into one go(-n). Settings is a route (#settings/<tab>, pushed by app.js openSettings) and not a layer.
  // h: { state(), href(), push(state, url), replace(state, url), go(n), defer(fn), later(fn, ms) -> id, clear(id) }.
  const LAYER_POP_MS = 1000; // a go(-n) that never lands (should not happen) stops waiting after this
  function layerStack(h) {
    const layers = []; // { key, close } oldest first
    let waiters = [], inflight = null, queued = false, idle = [];
    // the depth a go(-n) that timed out was to land on (a slow phone, a tab in the background): its late popstate is
    // still ours, not the person's Back, so a layer opened meanwhile is not closed by it
    let lost = null;
    const depth = () => { const s = h.state(); return s && Number.isInteger(s.piaynLayers) && s.piaynLayers > 0 ? s.piaynLayers : 0; };
    const settle = () => { const w = waiters; waiters = []; for (const f of w) f(); };
    const landed = () => { const w = idle; idle = []; for (const f of w) { try { f(); } catch {} } };
    const queue = () => { if (!queued) { queued = true; h.defer(() => { queued = false; flush(); }); } };
    function flush() {
      if (inflight !== null) return; // our own go(-n) is under way: onPop writes again once it lands
      const d = depth(), n = layers.length, url = h.href();
      try {
        if (n > d) for (let k = d + 1; k <= n; k++) h.push({ piaynLayers: k, piaynUrl: url }, url);
        else if (n < d) {
          const s = h.state() || {};
          if (s.piaynUrl === url) { // the route is the one under the closed layers: step back to it
            // (lost: stop waiting, never step again; only a layer opened meanwhile is still written)
            inflight = h.later(() => { inflight = null; lost = n; landed(); settle(); if (layers.length > depth()) flush(); }, LAYER_POP_MS);
            lost = null;
            h.go(n - d);
            return;
          }
          h.replace({ ...s, piaynLayers: n, piaynUrl: url }, url); // the route moved: this entry is the new route's
        }
      } catch {} // (a browser that refuses a history write: the layers still work, Back just leaves)
      settle();
    }
    return {
      /** How many layers are open. */
      size: () => layers.length,
      /** No go(-n) of ours under way (the current entry is the one the app sees). */
      idle: () => inflight === null,
      /**
       * Runs `fn` now, or once our go(-n) has landed: a route write (syncHash's replaceState) made while it is under way
       * would rename the layer entry being left, and the landing would then read the old route (a session opened from
       * the drawer after an awaited request: hashchange back to the old one).
       */
      whenIdle(fn) { if (inflight === null) fn(); else idle.push(fn); },
      /** Is the layer `key` open (registered)? */
      has: (key) => layers.some((l) => l.key === key),
      /** A layer opened (again: nothing). `close` closes it when Back lands under its entry. */
      open(key, close) {
        if (layers.some((l) => l.key === key)) return;
        layers.push({ key, close });
        queue();
      },
      /** The app closed the layer `key` (not open: nothing). Settles once its history entry is gone (or kept as a route). */
      close(key) {
        const i = layers.findIndex((l) => l.key === key);
        if (i < 0) return Promise.resolve();
        layers.splice(i, 1);
        return new Promise((res) => { waiters.push(res); queue(); });
      },
      /** popstate: close the layers above the depth the person's Back landed on (newest first), write what is owed. */
      onPop() {
        // our own go(-n) landed: nothing to close (a layer opened meanwhile stays and is written now)
        if (inflight !== null) { h.clear(inflight); inflight = null; landed(); flush(); return; }
        const d = depth(), late = lost;
        lost = null;
        if (late !== null && d === late) { flush(); return; } // the timed-out go(-n) landed after all: the same
        while (layers.length > d) { const l = layers.pop(); try { l.close(); } catch {} }
        flush();
      },
    };
  }
  Object.assign(api, { LAYER_POP_MS, layerStack });

  // ---- UI hooks (Stage 3.0i): app.js's hub functions (render, openSession, relocalize; since 3.0o also the launcher,
  // the session and project header menus and the composer's submit) emit a named hook and every feature registers its
  // part next to its own code (App.on in app.js), so two features never edit the hub's lines.
  // The handlers run by their order number, not by where they were registered (a fragment in public/app.d loads after
  // app.js): ascending, equal orders in registration order. A handler that throws stops the rest, as one function's
  // body did. Unknown names throw (a typo would otherwise never run).
  function hookRegistry(names) {
    const lists = new Map(names.map((n) => [n, []])); // name -> [{ fn, order }] sorted
    const list = (name) => {
      const l = lists.get(name);
      if (!l) throw new Error(`unknown hook: ${name}`);
      return l;
    };
    return {
      /** Adds `fn` to the hook `name` at `order` (after the handlers with an order up to it). */
      on(name, fn, order = 50) {
        if (typeof fn !== "function") throw new TypeError(`hook ${name}: not a function`);
        if (!Number.isFinite(order)) throw new TypeError(`hook ${name}: order must be a number`);
        const l = list(name);
        let i = l.length;
        while (i > 0 && l[i - 1].order > order) i--;
        l.splice(i, 0, { fn, order });
      },
      /** Runs the handlers of `name` with `args`, in order; one added meanwhile runs from the next emit on. */
      emit(name, ...args) { for (const h of list(name).slice()) h.fn(...args); },
      /**
       * Runs the handlers of `name` with `args`, in order, until one returns a truthy value (it took the call: the rest
       * do not run), and returns that value (not awaited: a handler decides at once, then may return its promise);
       * undefined when none took it (Stage 3.0o: the composer's "submit").
       */
      first(name, ...args) {
        for (const h of list(name).slice()) { const r = h.fn(...args); if (r) return r; }
        return undefined;
      },
      /** The orders of `name`'s handlers, as they run (tests). */
      orders: (name) => list(name).map((h) => h.order),
    };
  }
  Object.assign(api, { hookRegistry });

  /**
   * The log's item types (Stage 3.0n): what builds and fills a row of each `item.type`, registered by the feature that
   * shows it instead of a branch in app.js's makeItem / fillItem. Returns { itemType(type, spec), itemTypeOf(type),
   * itemTypes() }: spec is { fill(n, item), make?(item, key, parent) } (make returns the new node, filled; without one
   * the row is a plain <div> filled by fill). itemTypeOf gives the spec of `type`, or the `fallback` type's spec for a
   * type nobody registered (any value: a Map, so "constructor" or undefined is unknown too). Registering a type twice
   * throws: two features (branches) taking the same type would otherwise override each other silently.
   */
  function itemTypeRegistry(fallback) {
    const types = new Map(); // type -> { make, fill }
    return {
      itemType(type, spec) {
        if (typeof type !== "string" || !type) throw new TypeError("item type: the type must be a non-empty string");
        if (types.has(type)) throw new Error(`item type ${type}: registered twice`);
        if (!spec || typeof spec.fill !== "function") throw new TypeError(`item type ${type}: fill must be a function`);
        if (spec.make !== undefined && typeof spec.make !== "function") throw new TypeError(`item type ${type}: make must be a function`);
        types.set(type, { make: spec.make, fill: spec.fill });
      },
      itemTypeOf: (type) => types.get(type) || types.get(fallback),
      /** The registered types, in registration order (tests). */
      itemTypes: () => [...types.keys()],
    };
  }
  Object.assign(api, { itemTypeRegistry });

  /**
   * The server-sent events the app listens to (Stage 3.0r): a feature registers its handler for an `event: <name>` of
   * the app's streams once, next to its own code, instead of an addEventListener line in each place a stream opens.
   * Returns { onSse(event, fn, { stream, order }), attachSse(source, stream), sseHandlers(stream) }. `stream` is which
   * stream the handler listens on: "session" (an open session's GET /api/sessions/<id>/events), "list" (the list's own
   * feed, GET /api/sessions/events, open while no session is) or "both" (the default); `order` (default 50) places it
   * among the handlers (ascending; equal ones in registration order), which is the order they are attached in, so the
   * order handlers of one event run in. attachSse(source, stream) adds the stream's handlers to an EventSource (each its
   * own addEventListener(event, fn): fn(ev), ev.data the event's data as text). A stream attaches what is registered
   * when it opens: register at load (the top level of app.js or a fragment), not later.
   */
  const SSE_STREAMS = ["session", "list"];
  function sseRegistry() {
    const regs = []; // [{ event, fn, streams, order }] sorted by order
    const handlers = (stream) => {
      if (!SSE_STREAMS.includes(stream)) throw new TypeError(`sse: unknown stream ${stream}`);
      return regs.filter((r) => r.streams.includes(stream));
    };
    return {
      onSse(event, fn, { stream = "both", order = 50 } = {}) {
        if (typeof event !== "string" || !event) throw new TypeError("sse: the event must be a non-empty string");
        if (typeof fn !== "function") throw new TypeError(`sse ${event}: not a function`);
        if (stream !== "both" && !SSE_STREAMS.includes(stream)) throw new TypeError(`sse ${event}: unknown stream ${stream}`);
        if (!Number.isFinite(order)) throw new TypeError(`sse ${event}: order must be a number`);
        let i = regs.length;
        while (i > 0 && regs[i - 1].order > order) i--;
        regs.splice(i, 0, { event, fn, streams: stream === "both" ? SSE_STREAMS : [stream], order });
      },
      attachSse(source, stream) { for (const r of handlers(stream)) source.addEventListener(r.event, r.fn); },
      /** The handlers `stream` attaches, as { event, fn, order }, in the order it attaches them (tests). */
      sseHandlers: (stream) => handlers(stream).map(({ event, fn, order }) => ({ event, fn, order })),
    };
  }
  Object.assign(api, { sseRegistry });

  /**
   * The overlays the app closes together (Stage 3.0s): a dialog, sheet, menu or bar registers once, next to its own
   * code, with the occasions that close it, instead of a close call in each place that closes "everything that must
   * not stay". Returns { overlay(name, { close, closeOn }), closeOverlays(occasion), overlays(occasion) }. `close` is
   * called with no arguments (the overlay's quiet close: no focus moved); `closeOn` maps each occasion to the overlay's
   * order in it ({ login: 80, "open:overlay": 20 }): closeOverlays(occasion) calls the closes of that occasion's
   * overlays in ascending order (equal ones in registration order). An occasion is any non-empty string, named by
   * whoever calls closeOverlays (an occasion nobody registered for closes nothing), so a new opener and a new overlay
   * add no line to a shared list. A name registered twice throws. A close that throws stops the rest (as one function
   * body of close calls did). Back and Esc are not occasions: the back stack (layerStack) closes the newest layer.
   */
  function overlayRegistry() {
    const names = new Set(), regs = []; // [{ name, close, occasion, order }] sorted by order
    const of = (occasion) => regs.filter((r) => r.occasion === occasion);
    return {
      overlay(name, { close, closeOn } = {}) {
        if (typeof name !== "string" || !name) throw new TypeError("overlay: the name must be a non-empty string");
        if (names.has(name)) throw new Error(`overlay ${name}: registered twice`);
        if (typeof close !== "function") throw new TypeError(`overlay ${name}: close must be a function`);
        const on = Object.entries(closeOn && typeof closeOn === "object" ? closeOn : {});
        if (!on.length) throw new TypeError(`overlay ${name}: closeOn must name an occasion`);
        for (const [occasion, order] of on) {
          if (!occasion) throw new TypeError(`overlay ${name}: an occasion must be a non-empty string`);
          if (!Number.isFinite(order)) throw new TypeError(`overlay ${name}: the order of ${occasion} must be a number`);
        }
        names.add(name);
        for (const [occasion, order] of on) {
          let i = regs.length;
          while (i > 0 && regs[i - 1].order > order) i--;
          regs.splice(i, 0, { name, close, occasion, order });
        }
      },
      closeOverlays(occasion) { for (const r of of(occasion)) r.close(); },
      /** The overlays `occasion` closes, as their names, in the order it closes them (tests). */
      overlays: (occasion) => of(occasion).map((r) => r.name),
    };
  }
  Object.assign(api, { overlayRegistry });

  /**
   * What the slash commands do (Stage 3.2b): the command's runner, registered once next to its code with
   * App.command("<name>", (arg, sid) => ...) at the top level of app.js or a public/app.d fragment, instead of a line in
   * one shared table (app.js's COMMAND_RUN before). The command itself (its name, args, session) is lib's COMMANDS entry
   * (registerCommand); tests/ui-commands.test.ts checks that every entry has exactly one runner and every runner an
   * entry. Returns { command(name, run), commandRun(name), commandNames() }: run(arg, sid) gets the command's argument
   * ("" for none) and the open session's id, and returns nothing when done, a function giving the text of why it did
   * nothing, or throws (runCommand in app.js). commandRun gives `name`'s runner, undefined for one nobody registered (a
   * Map: "constructor" is unknown too). Registering a name twice throws: two features (branches) taking the same command
   * would otherwise override each other silently.
   */
  function commandRegistry() {
    const runs = new Map(); // name -> run
    return {
      command(name, run) {
        if (typeof name !== "string" || !name) throw new TypeError("command: the name must be a non-empty string");
        if (runs.has(name)) throw new Error(`command ${name}: registered twice`);
        if (typeof run !== "function") throw new TypeError(`command ${name}: run must be a function`);
        runs.set(name, run);
      },
      commandRun: (name) => runs.get(name),
      /** The registered names, in registration order (tests). */
      commandNames: () => [...runs.keys()],
    };
  }
  Object.assign(api, { commandRegistry });

  // ---- appearance, global shortcuts, the Ctrl+K launcher (Stage 2.5u) ----------------------------------------------
  /**
   * Settings > General > Appearance: each kind's choices, the first being the default. Stored per browser
   * (localStorage piayn.<kind>) and applied as data-<kind> on <html> by theme.js before the first paint (only a
   * non-default choice: no attribute = the default). theme.js keeps its own copy of these lists (it runs before this
   * file); tests/ui-launcher.test.ts checks the two agree.
   */
  const APPEARANCE = { font: ["m", "s", "l"], width: ["normal", "wide", "full"], density: ["comfortable", "compact"] };
  /** The stored choice of appearance `kind` when it is one of its choices, else its default. */
  function appearanceChoice(kind, stored) {
    const opts = APPEARANCE[kind];
    if (!opts) return undefined;
    return opts.includes(stored) ? stored : opts[0];
  }

  /** How far a letter that does not begin a word may be from the one before it, in a match that is not contiguous. */
  const FUZZY_GAP = 3;
  /**
   * How well `query` matches `text` as a subsequence (adapted from pi-pocket (MIT) web/launcher.js fuzzy): null for no
   * match, else { score (higher is better), hits (matched indexes in text) }. A contiguous match beats a scattered one;
   * runs, word starts and an early first letter count for more. Scattered letters must stay close (FUZZY_GAP) or begin
   * a word, so "files" does not match "fix the login loop". Case-insensitive; spaces in the query are skipped.
   */
  function fuzzy(text, query) {
    const q = String(query ?? "").toLowerCase().trim();
    if (q === "") return { score: 0, hits: [] };
    const hay = String(text ?? "").toLowerCase();
    // (toLowerCase keeps the length for the texts met here; a rare letter that grows only shifts the marks)
    const plain = hay.indexOf(q);
    if (plain !== -1) {
      const start = plain === 0 || /[\s/._-]/.test(hay[plain - 1]);
      return { score: 100 + q.length * 4 - Math.min(plain, 50) + (start ? 30 : 0), hits: Array.from({ length: q.length }, (_, i) => plain + i) };
    }
    const hits = [];
    let score = 0, from = 0;
    for (const ch of q) {
      if (/\s/.test(ch)) continue;
      const at = hay.indexOf(ch, from);
      if (at === -1) return null;
      const run = hits.length > 0 && hits[hits.length - 1] === at - 1;
      const start = at === 0 || /[\s/._-]/.test(hay[at - 1]);
      if (hits.length > 0 && !start && at - from > FUZZY_GAP) return null;
      score += 1 + (run ? 5 : 0) + (start ? 8 : 0) - Math.min(at - from, 10) * 0.3;
      hits.push(at);
      from = at + 1;
    }
    return { score, hits };
  }
  /** Launcher query prefixes: only that kind of item ("> new" actions, "@ fix" sessions, "# web" projects). */
  const LAUNCHER_PREFIX = { ">": "action", "@": "session", "#": "project" };
  const LAUNCHER_MAX = 50, LAUNCHER_RECENT = 8;
  /**
   * The launcher's rows for `query`: items are { kind: "session" | "project" | "action", label, detail?, keywords? }
   * (anything else on them is kept). Returns [{ item, hits }] (hits: matched indexes in item.label, for the marks).
   * An empty query keeps the given order, with only the first LAUNCHER_RECENT sessions; a query ranks by the label's
   * match, then (at half weight, no marks) a match in the detail or keywords; ties keep the given order.
   */
  function rankLauncher(items, query, limit = LAUNCHER_MAX) {
    let q = String(query ?? "").trimStart(), only = null;
    if (LAUNCHER_PREFIX[q[0]]) { only = LAUNCHER_PREFIX[q[0]]; q = q.slice(1); }
    q = q.trim();
    const list = (Array.isArray(items) ? items : []).filter((x) => x && typeof x.label === "string" && (!only || x.kind === only));
    if (!q) {
      let sessions = 0;
      return list.filter((x) => x.kind !== "session" || only === "session" || sessions++ < LAUNCHER_RECENT).slice(0, limit).map((item) => ({ item, hits: [] }));
    }
    const out = [];
    list.forEach((item, i) => {
      const m = fuzzy(item.label, q);
      if (m) { out.push({ item, hits: m.hits, score: m.score, i }); return; }
      const more = [item.detail, item.keywords].filter((x) => typeof x === "string" && x).join(" ");
      const d = more ? fuzzy(more, q) : null;
      if (d) out.push({ item, hits: [], score: d.score / 2, i });
    });
    out.sort((a, b) => b.score - a.score || a.i - b.i);
    return out.slice(0, limit).map(({ item, hits }) => ({ item, hits }));
  }
  /** The label split at the matched indexes: [[text, matched]], adjacent letters of one kind joined. */
  function markHits(label, hits) {
    const s = String(label ?? ""), on = new Set(hits || []), out = [];
    for (let i = 0; i < s.length; i++) {
      const m = on.has(i), last = out[out.length - 1];
      if (last && last[1] === m) last[0] += s[i]; else out.push([s[i], m]);
    }
    return out;
  }
  /** Whether keys typed at `node` go into text (an input, a textarea, a select, an editable element). */
  function isTyping(node) {
    if (!node || node.nodeType !== 1) return false;
    const tag = String(node.tagName || "").toUpperCase();
    if (tag === "TEXTAREA" || tag === "SELECT") return true;
    if (tag === "INPUT") return !/^(button|checkbox|radio|submit|reset|range|color|file|image)$/i.test(node.type || "");
    return !!node.isContentEditable;
  }
  /**
   * The global shortcut a keydown is, or null: "launcher" (Ctrl+K, ⌘K on a Mac: by the letter the key types, as the
   * browser's own Ctrl shortcuts are, so Dvorak's Ctrl+T stays a new tab; by e.code only when the key is no Latin letter,
   * a Hangul or Cyrillic layout), { session: n } (Alt+1…9: the n-th session in the sidebar), "new"
   * (Alt+N) - the Alt ones judged by e.code, so the layout and the Alt/Option characters do not matter - and "help"
   * ("?" while not typing). env: { mac, typing (isTyping of the target), altGraph }. Never during IME
   * composition; no Alt shortcut with AltGr (it types characters on many layouts) nor, on a Mac, while typing (Option
   * types characters there). Never on auto-repeat: a held Alt+N would make a session per repeat, a held Ctrl+K would
   * open and close the launcher.
   */
  function shortcutAction(e, env = {}) {
    if (!e || e.repeat || e.isComposing || e.keyCode === 229) return null;
    const key = String(e.key || ""), code = String(e.code || "");
    const mod = env.mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey;
    const letter = /^[a-z]$/i.test(key) ? key.toLowerCase() : null;
    if (mod && !e.altKey && !e.shiftKey && (letter ? letter === "k" : code === "KeyK")) return "launcher";
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && !env.altGraph && !(env.mac && env.typing)) {
      const d = /^Digit([1-9])$/.exec(code);
      if (d) return { session: Number(d[1]) };
      if (code === "KeyN") return "new";
      return null;
    }
    if (key === "?" && !e.ctrlKey && !e.metaKey && !e.altKey && !env.typing) return "help";
    return null;
  }
  /**
   * The "?" list: [section text key, [[keys, text key]]]. Keys are space-separated chips; "Mod" is ⌘ on a Mac, Ctrl
   * elsewhere (shortcutKeys); "…" and "/" between chips stay plain. Every row is handled in app.js.
   */
  const SHORTCUTS = [
    ["keys.general", [["Mod K", "keys.launcher"], ["?", "keys.help"], ["Esc", "keys.close"]]],
    ["keys.sessions", [["Alt 1 … Alt 9", "keys.jump"], ["Alt N", "keys.new"], ["Mod F", "keys.find"]]],
    ["keys.composer", [["Mod Enter", "keys.send"], ["Enter", "keys.newline"], ["/", "keys.commands"], ["@", "keys.mention"], ["↑", "keys.history"], ["Esc Esc", "keys.stop"]]],
  ];
  /**
   * Adds a feature's row to a SHORTCUTS section (a new section, last, when there is none of that name) next to its own
   * code (Stage 3.0e; a section below this one).
   */
  function registerShortcut(section, keys, text) {
    let sec = SHORTCUTS.find(([name]) => name === section);
    if (!sec) SHORTCUTS.push((sec = [section, []]));
    sec[1].push([keys, text]);
  }
  /** A SHORTCUTS keys text as chips: [[text, isKey]] ("Mod" named for the platform; "…" plain). */
  function shortcutKeys(keys, mac) {
    return String(keys).split(" ").map((k) => (k === "…" ? [k, false] : [k === "Mod" ? (mac ? "⌘" : "Ctrl") : k, true]));
  }
  Object.assign(api, { APPEARANCE, appearanceChoice, fuzzy, LAUNCHER_PREFIX, LAUNCHER_MAX, LAUNCHER_RECENT, rankLauncher, markHits, isTyping,
    shortcutAction, SHORTCUTS, registerShortcut, shortcutKeys });

  root.PiaynLib = api;
})(typeof window !== "undefined" ? window : globalThis);
