// (Stage 8.9a, D437) web/lib/core.ts's tool cards, tool-call groups and the keyed list update (itemKeys). core.ts holds the i18n lookup (t).
import { t, api } from "./core";
import { langFromPath } from "./core-highlight";
/**
 * Stable keys for the state items the server sends on every change. Only tool calls carry an id, so every other item
 * is keyed by the nearest preceding tool id plus its offset and type ("t:abc/1:assistant"). Server-side windowing
 * (the last 400 items) or a live answer turning into a stored one keeps these keys. Queued inputs get "q:<submission
 * id>" (withdrawing a middle one does not shift the later keys and rebuild their bubbles); "q:<n>" without an id.
 */
export function itemKeys(items: any) {
  let anchor = "s", n = 0, q = 0;
  const seen = new Set();
  return items.map((it: any) => {
    let key;
    if (it.type === "tool" && it.id) { anchor = `t:${it.id}`; n = 0; key = anchor; }
    else if (it.queued) key = it.id ? `q:${it.id}` : `q:${q++}`;
    else key = `${anchor}/${n++}:${it.type}`;
    while (seen.has(key)) key += "'"; // never two nodes with one key
    seen.add(key);
    return key;
  });
}


// ---- tool cards ---------------------------------------------------------------------------------------------------
// (Stage 12.1t, D620) a tool's line says its own name (the one the model called), in every language; the icon per tool
export const TOOL: Record<string, any> = {
  bash: { icon: "terminal" }, read: { icon: "file" }, write: { icon: "file-plus" }, edit: { icon: "pencil" }, codemode: { icon: "code" },
};
/** A tool call's name on its line: the tool's own name, the generic word only for a call that has none. */
export const toolName = (name: unknown): string => (typeof name === "string" && name ? name : t("tool.verb.generic"));
/**
 * (Stage 12.1t, D620) The thinking line, in English in every language (not translated, as the tools' names): while it
 * thinks "Thinking…", done "Thinking · 2s" (the seconds this page saw it stream), else "Thinking". `spoken`: the
 * same for a screen reader ("Thinking 2 seconds"), "" when the shown text reads as is.
 */
export const THINKING_LIVE = "Thinking…";
export function thoughtLabel(open: boolean, secs?: number): string {
  return open ? THINKING_LIVE : secs ? `Thinking · ${secs}s` : "Thinking";
}
export const thoughtSpoken = (open: boolean, secs?: number): string => (!open && secs ? `Thinking ${secs} ${secs === 1 ? "second" : "seconds"}` : "");
/** A script's call rows: status icons (a cancelled call: stopped). */
export const CALL_STATUS: Record<string, string> = { pending: "clock", running: "loader", ok: "check", error: "alert", cancelled: "circle-stop" };
const STATUS: Record<string, any> = {
  pending: { icon: "clock" }, running: { icon: "loader" }, done: { icon: "check" },
  error: { icon: "alert", badge: "tool.badge.error", tone: "danger" },
  interrupted: { icon: "triangle-alert", badge: "tool.badge.interrupted", tone: "warning" },
  aborted: { icon: "circle-stop", badge: "tool.badge.aborted", tone: "muted" },
};
/**
 * Cards start folded in every state (Stage 10.9x, D553; before, running ones and failures opened and folded once done:
 * a quick command's card opened and closed at once). What a folded card did shows under its line (toolPeek). Only a
 * reader opens one, or a feature part that waits for the reader (memory, PR comment, Antigravity's run card). `fold`:
 * Settings > General > Thinking's "Keep activity folded" (Stage 3.9z2, D185): no preview either (the card's one line).
 */
export const toolOpen = (_status: any, _fold: any) => false;

/** (Stage 10.9x, D553) A folded card's preview: at most this many lines, each cut to PEEK_CHARS (CSS ends it at the row's edge). */
export const PEEK_LINES = 3;
const PEEK_CHARS = 240;
const PEEK_SKIP = new Set(["read", "write", "edit"]);
/** An output's lines that say something: blank ones left out (a failed command's "\n\nCommand exited with code 1"). */
const outLines = (s: unknown): string[] => (typeof s === "string" ? s.replace(/\r\n?/g, "\n").split("\n").filter((l) => l.trim() !== "") : []);
const cutLine = (s: string) => (s.length > PEEK_CHARS ? s.slice(0, PEEK_CHARS) : s);
/**
 * (Stage 10.9x, D553) What a folded tool card shows under its line, at most PEEK_LINES lines, so it says what it did
 * without opening (and its height does not jump: while it runs the lines only grow, up to PEEK_LINES; done, it keeps
 * the same output's lines; blank ones left out). A command's output follows its newest lines (bash: the last ones; a failed command's exit
 * line is last); a script shows its calls (codemode: up to 3, or "N more" and the newest 2) or, with none, its output's
 * last lines; any other tool's output comes at once: its first lines (a failure's message is its first line). A read,
 * write or edit stays one line (its +/- counts and lines say it) unless it failed: its error's first lines. null: no
 * preview (no output yet, or nothing to show). `more`: opening shows more than the preview (the chevron stays shown).
 * Returns {lines} or {calls, rest} (rest: the earlier calls left out), and more.
 */
export function toolPeek(item: any): { lines?: string[]; calls?: any[]; rest?: number; more: boolean } | null {
  if (!item || typeof item !== "object") return null;
  const failed = item.status === "error" || item.status === "interrupted";
  if (item.name === "codemode") {
    const calls = Array.isArray(item.calls) ? item.calls : [];
    const total = calls.length + (Number(item.callsDropped) || 0);
    if (total) return total <= PEEK_LINES ? { calls, rest: 0, more: true } : { calls: calls.slice(-(PEEK_LINES - 1)), rest: total - (PEEK_LINES - 1), more: true };
    const ls = outLines(item.output);
    return ls.length ? { lines: ls.slice(-PEEK_LINES).map(cutLine), more: true } : null; // (the script is in the body)
  }
  if (PEEK_SKIP.has(item.name) && !failed) return null;
  const ls = outLines(item.output);
  if (!ls.length) return null;
  const shown = item.name === "bash" ? ls.slice(-PEEK_LINES) : ls.slice(0, PEEK_LINES);
  return { lines: shown.map(cutLine), more: ls.length > PEEK_LINES || !!item.truncated || item.images > 0 };
}

/**
 * Line diff of one replacement: shared leading/trailing lines are context, the rest is removed/added.
 * Returns [{t: "ctx"|"del"|"add", s}].
 */
export function lineDiff(oldText: any, newText: any) {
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
const countHunk = (h: any) => Object.assign(h, { add: h.lines.filter((l: any) => l.t === "add").length, del: h.lines.filter((l: any) => l.t === "del").length });
/**
 * An edit's real diff (Stage 2.4b; adapted from pi-pocket (MIT) web/diff-parse.js parseEditDiff), as pi-durable's
 * edit tool writes it to the result's details.diff (the server sends it as the tool item's `diff`): `+12 text` added
 * at new line 12, `-12 text` removed from old line 12, ` 12 text` unchanged at old line 12 (numbers right-aligned),
 * and a line of only `...` where unchanged lines are left out. Every change is shown, so an unchanged line's new
 * number is its old one moved by the lines added and removed above it (`shift`, carried across gaps). Returns hunks
 * [{header, gap, numbered: true, lines: [{t: "ctx"|"del"|"add", s, o, n}], add, del, more: 0}], a new hunk after each
 * gap (gap: true when left-out lines come before it); [] when no line reads as the format.
 */
export function parseEditDiff(text: any) {
  const hunks = [];
  let hunk: any = null, shift = 0, gap = false;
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
export function parseUnifiedDiff(text: any) {
  const hunks: any = [];
  let hunk: any = null, oldAt = 0, newAt = 0, oldLeft = 0, newLeft = 0;
  const open = (header: any, numbered: any) => { hunk = { header, gap: false, numbered, lines: [], more: 0 }; hunks.push(hunk); };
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
export function capHunks(hunks: any, extra: any, max = MAX_DIFF_LINES) {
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
export function toolHunks(name: any, args: any, diff?: any, diffMore?: any) {
  const a = args || {};
  if (name === "edit" && typeof diff === "string") {
    const parsed = parseEditDiff(diff);
    if (parsed.length) return capHunks(parsed, diffMore);
  }
  if (name === "write" && typeof a.content === "string") {
    const lines = a.content.replace(/\n$/, "").split("\n");
    // lang: the write card's content is highlighted by file extension (hunkSegments); edit hunks get none
    return [{ header: t("tool.newFile"), lines: lines.slice(0, MAX_DIFF_LINES).map((s: any) => ({ t: "add", s })), more: Math.max(0, lines.length - MAX_DIFF_LINES), add: lines.length, del: 0, lang: langFromPath(a.path) }];
  }
  if (name !== "edit") return [];
  const edits = Array.isArray(a.edits) ? a.edits : a.oldText !== undefined || a.newText !== undefined ? [a] : [];
  return edits.map((e: any, i: any) => {
    const lines = lineDiff(e && e.oldText, e && e.newText);
    return {
      header: edits.length > 1 ? t("tool.editN", { n: i + 1, total: edits.length }) : "",
      lines: lines.slice(0, MAX_DIFF_LINES), more: Math.max(0, lines.length - MAX_DIFF_LINES),
      add: lines.filter((l) => l.t === "add").length, del: lines.filter((l) => l.t === "del").length,
    };
  });
}
/** The first line of a script that says something (not blank, not its "// @options:" line), cut to 120 characters. */
export function scriptHead(code: any) {
  for (const l of String(code ?? "").split("\n")) {
    const t = l.trim();
    if (t && !t.startsWith("// @options:")) return t.length > 120 ? `${t.slice(0, 119)}…` : t;
  }
  return "";
}
/** "350ms" / "1.2s" / (Stage 9.5b) past a minute as fmtElapsed, "2m 05s" / "1h 15m", for a call's duration; "" when unknown. */
export function fmtDuration(ms: any) {
  const v = Number(ms);
  if (ms === undefined || ms === null || !Number.isFinite(v) || v < 0) return "";
  return v < 1000 ? `${Math.round(v)}ms` : v < 60_000 ? `${(v / 1000).toFixed(1)}s` : fmtElapsed(v);
}

/** The working line's elapsed time: "7s", "2m 05s", "1h 02m" (whole seconds; "" for no time). */
export function fmtElapsed(ms: any) {
  const v = Number(ms);
  if (ms === undefined || ms === null || !Number.isFinite(v)) return "";
  const s = Math.max(0, Math.floor(v / 1000));
  if (s < 60) return `${s}s`;
  const p2 = (n: any) => String(n).padStart(2, "0");
  if (s < 3600) return `${Math.floor(s / 60)}m ${p2(s % 60)}s`;
  return `${Math.floor(s / 3600)}h ${p2(Math.floor(s / 60) % 60)}m`;
}
/**
 * The working line's clock in this browser's time: the state's live block (server ms: now, startedAt?, retry.at,
 * retry.from — the backoff's start, Pi 1.9.0's pi.live v4, Stage 11.0g)
 * moved by the offset measured when it arrived (`receivedAt`, local ms), so a skewed client clock still counts right.
 * `seenAt`: when this tab first saw the work, the start when the server sent none. null without a live block.
 */
export function liveClock(live: any, receivedAt: any, seenAt: any) {
  if (!live || typeof live !== "object" || !Number.isFinite(live.now)) return null;
  const off = receivedAt - live.now;
  const start = Number.isFinite(live.startedAt) ? Math.min(receivedAt, live.startedAt + off) : seenAt;
  const r = live.retry;
  const retry = r && Number.isFinite(r.at) ? { at: r.at + off, ...(Number.isFinite(r.from) ? { from: r.from + off } : {}), attempt: Number(r.attempt) || 0, what: r.what === "compaction" ? "compaction" : "generation", error: String(r.error || "") } : undefined;
  // speed (Stage 2.5o): the running run's newest measured answer (agent.ts runSpeed), numbers only
  const speed = live.speed && typeof live.speed === "object" ? live.speed : undefined;
  return { start, retry, ...(speed ? { speed } : {}) };
}
/**
 * How fast an answer came (Stage 2.5o; adapted from pi-pocket (MIT) web/composer.js SpeedPart), from its speed
 * (agent.ts responseSpeed: ttftMs, tokensPerSec, output): `text` short ("42 tok/s", one decimal under 10; "TTFT 450ms"
 * for an answer that came in one flush), `title` every figure. null without a usable figure.
 */
export function speedView(sp: any) {
  if (!sp || typeof sp !== "object") return null;
  const ok = (x: any) => typeof x === "number" && Number.isFinite(x) && x >= 0;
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
 * (`active`: the log shows a streaming answer or a running tool) > thinking: "" — THINKING_LIVE, not translated, D620), `wait` (seconds left of a backoff, 0 when it is over), `error` (why it retries), `elapsed` (fmtElapsed
 * since the start, "" without one). With the backoff's start (Stage 11.0g, D557; not a migrated one, from = at) also
 * `total` (its whole seconds) and `waited` (seconds of it passed, at most total): a tab that joins mid-backoff shows both;
 * then `wait` is at most `total` too (Stage 11.0h: a span not whole seconds, or a clock a moment behind, read 9 s of 8).
 */
export function liveLine(clock: any, compacting: any, now: any, active: any) {
  const r = clock && clock.retry;
  const elapsed = clock && Number.isFinite(clock.start) ? fmtElapsed(now - clock.start) : "";
  const speed = speedView(clock && clock.speed);
  if (r) {
    const span = Number.isFinite(r.from) && r.at > r.from ? r.at - r.from : 0;
    const total = Math.max(1, Math.round(span / 1000)), waited = Math.min(total, Math.max(0, Math.floor((now - r.from) / 1000)));
    const left = Math.max(0, Math.ceil((r.at - now) / 1000));
    return { key: r.what === "compaction" ? "live.retryingCompaction" : "live.retrying", wait: span ? Math.min(total, left) : left, attempt: r.attempt, error: r.error, elapsed, ...(span ? { total, waited } : {}), ...(speed ? { speed } : {}) };
  }
  return { key: compacting ? "live.compacting" : active ? "live.working" : "", wait: 0, attempt: 0, error: "", elapsed, ...(speed ? { speed } : {}) };
}

/** What a tool card's summary row shows: icons, verb (the tool's own name), target, an optional chip, +/- counts and a status badge. */
export function toolSummary(item: any) {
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
  if (!hunks.length && !item.argsClipped) hunks.push(...toolHunks(item.name, a)); // (cut arguments: no count, RV6 #2)
  const count = hunks.length ? { add: hunks.reduce((n, h) => n + h.add, 0), del: hunks.reduce((n, h) => n + h.del, 0) } : null;
  const verb = toolName(item.name);
  return { icon: tool ? tool.icon : "wrench", verb, statusIcon: st.icon, target, chip, count, badge: st.badge ? t(st.badge) : "", tone: st.tone || "" };
}


// ---- tool-call groups (Stage 2.5h; the idea and the summary line adapted from pi-pocket (MIT) web/turns.js
// summarize and transcript.js ActivityGroup) -------------------------------------------------------------------------
/** The argument that makes two calls of a tool one thing (a file's path): those tools count things, the rest calls. */
const GROUP_BY: Record<string, string> = { read: "path", edit: "path", write: "path" };
/** Between a group's parts (Stage 12.1t, D620: the same in every language). */
const GROUP_SEP = " · ";
/**
 * (Stage 12.9m, D665) The built-in tools a group's line says in words: one tool alone is a sentence of its own
 * (toolGroup.n.<tool>, "Ran 4 commands"), with others its short word and count (toolGroup.w.<tool>, "Command 1 ·
 * Todo 1"). Any other tool (an extension's, an MCP tool) by its name and count.
 */
const GROUP_WORDS = new Set([
  "bash", "read", "edit", "write", "grep", "find", "ls", "todo", "team", "subagent", "lsp", "lsp_rename", "codemode",
  "web_fetch", "web_search", "background", "session_history", "ask", "tool_search",
]);
/**
 * A group's calls in one line, in the order the model first called each tool: one built-in tool alone as a sentence
 * ("Ran 4 commands"), else each tool's short word (built-in) or own name (others, an MCP tool as its card names it)
 * and count, "Command 2 · Script 1 · myTool 1" (Stage 12.9m, D665; names in every language before, D620, and a
 * sentence of translated verbs before that). read / edit / write count a path once (reading a.ts twice is 1), any other tool per call. Also how many
 * calls failed (error), were interrupted (a stopped turn: a warning on the cards, not a failure) and still run
 * (pending, running). Only tool items count; the line carries no arguments, only counts and tool names.
 */
export function groupSummary(members: any) {
  const parts = new Map();
  let tools = 0, failed = 0, interrupted = 0, running = 0;
  for (const it of members || []) {
    if (!it || it.type !== "tool") continue;
    tools++;
    if (it.status === "error") failed++;
    if (it.status === "interrupted") interrupted++;
    if (it.status === "pending" || it.status === "running") running++;
    const name = toolName(it.name);
    const by = Object.hasOwn(GROUP_BY, name) ? GROUP_BY[name] : undefined;
    // an MCP call (item.mcp, Stage 3.7i) shows the server's own tool name as its card does (lib.d/mcp.js mcpToolBadge:
    // clipped, control characters shown), not the exposed mcp__<server>__<tool>; the group stays keyed on the name
    const mcp = !by && it.mcp && typeof api.mcpToolBadge === "function" ? api.mcpToolBadge(it) : null;
    const shown = mcp && mcp.tool ? mcp.tool : null;
    let p = parts.get(name);
    if (!p) parts.set(name, (p = { key: name, name: shown || name, things: new Set(), calls: 0 }));
    else if (shown && p.name === name) p.name = shown; // a running member came first (no item.mcp yet)
    const thing = by && it.args ? it.args[by] : undefined;
    if (typeof thing === "string" && thing) p.things.add(thing); else p.calls++;
  }
  const said = (p: any) => GROUP_WORDS.has(p.key) && p.name === p.key; // (an MCP tool is never a built-in's name)
  const all = [...parts.values()], one = all.length === 1 && said(all[0]) ? all[0] : null;
  const text = one ? t(`toolGroup.n.${one.key}`, { count: one.things.size + one.calls })
    : all.map((p) => `${said(p) ? t(`toolGroup.w.${p.key}`) : p.name} ${p.things.size + p.calls}`).join(GROUP_SEP);
  return { text, tools, failed, interrupted, running };
}
/** Fewest tool calls in a row that fold under a group's line (one card is already one line). */
export const GROUP_MIN = 2;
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
export function groupItems(items: any, keys: any, opts?: any) {
  const allowRecent = !(opts && opts.recent === false);
  let lastUser = -1;
  items.forEach((it: any, i: any) => { if (it && it.type === "user" && !it.queued) lastUser = i; });
  const inRun = (it: any) => !!it && !it.queued && (it.type === "tool" || it.type === "thinking");
  const out = [], outKeys = [];
  let i = 0;
  while (i < items.length) {
    if (!inRun(items[i])) { out.push(items[i]); outKeys.push(keys[i]); i++; continue; }
    let j = i, lastTool = -1, firstTool = -1, n = 0;
    for (; j < items.length && inRun(items[j]); j++) if (items[j].type === "tool") { lastTool = j; if (firstTool < 0) firstTool = j; n++; }
    if (n >= GROUP_MIN) {
      const after = items[j], end = !after || after.type === "working" || after.queued ? j : lastTool + 1;
      const members = items.slice(i, end), memberKeys = keys.slice(i, end);
      const live = members.some((m: any) => m.type === "tool" && (m.status === "pending" || m.status === "running"));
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
export const groupOpen = (group: any, chosen: any, fold: any) => (typeof chosen === "boolean" ? chosen : !fold && !!(group && (group.live || group.recent)));


// ---- a long group's newest steps (Stage 3.8d, D147; adapted from pi-pocket (MIT) 0.20.0 transcript.js ActivityGroup
// GROUP_STEPS / wholeGroups): a long run of the agent alone can be a hundred steps or more, and every group after the
// last person's message is open, so opening that session drew thousands of nodes (froze on a phone).
/** How many of a group's members (tool calls and the thinking between them) its body draws until it shows whole. */
export const GROUP_STEPS = 24;
/**
 * The part of a group's body that is drawn: its newest GROUP_STEPS members, or all of them when `whole` (shown in full
 * by hand or by a jump to one of its items, for as long as the page is open). hidden: how many of the oldest are left
 * out (the "Show N earlier steps" count). The keys are the members' own (memberKeys, sliced): every member is keyed as
 * before, so nothing re-keys when the rest shows and a step moving into the drawn part keeps its key while the run
 * grows. Returns {members, keys, hidden}.
 */
export function groupCut(group: any, whole: any) {
  const members = (group && Array.isArray(group.members)) ? group.members : [];
  const keys = (group && Array.isArray(group.memberKeys)) ? group.memberKeys : [];
  const hidden = whole ? 0 : Math.max(0, members.length - GROUP_STEPS);
  return { members: members.slice(hidden), keys: keys.slice(hidden), hidden };
}
/** Whether a group leaves out (groupCut) an item of stored entry `entryId`: a jump to it must show the group whole. */
export function groupHides(group: any, whole: any, entryId: any) {
  const hidden = groupCut(group, whole).hidden;
  for (let i = 0; i < hidden; i++) { const m = group.members[i]; if (m && m.entryId === entryId) return true; }
  return false;
}
