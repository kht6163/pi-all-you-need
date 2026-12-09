// (Stage 8.9a, D437) web/lib/core.ts's find in session, the back stack (layerStack), UI hook registries and global
// shortcuts. core.ts holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts
// its names on PiaynLib (web/lib/index.ts, tests only).
import { t } from "./core";
// ---- find in session (Stage 2.5i; adapted from pi-pocket (MIT) web/sheets/find.js): the server finds the matches
// in the whole history (GET /api/sessions/:id/search); these place them in the log and mark them.
/** The query as the server matches it: trimmed, runs of white space as one space, lowercased ("" for none). */
export function findNeedle(q: any) { return String(q ?? "").trim().replace(/\s+/g, " ").toLowerCase(); }
/**
 * Where `needle` (findNeedle) occurs in `text`, ignoring case, its spaces matching any run of white space (a line
 * break in the log's text): [start, end] pairs in order, not overlapping, at most `max`.
 */
export function findRanges(text: any, needle: any, max = 1000) {
  const out: any = [];
  if (!needle || typeof text !== "string" || !text) return out;
  const re = new RegExp(needle.split(" ").map((w: any) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("\\s+"), "giu");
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
export function findStep(i: any, count: any, dir: any) {
  if (!(count > 0)) return -1;
  if (!(i >= 0 && i < count)) return dir < 0 ? count - 1 : 0;
  return (i + (dir < 0 ? -1 : 1) + count) % count;
}
/**
 * The log node of a match among those of its entry (`cands`: {type, node} in the log's order): the n-th item of the
 * entry when it has the match's type (an answer's thinking, texts and tool cards share one entry), else the first of
 * that type, else the first. undefined without any.
 */
export function findTarget(cands: any, match: any) {
  if (!Array.isArray(cands) || !cands.length || !match) return undefined;
  const nth = cands[match.n];
  if (nth && nth.type === match.type) return nth.node;
  const same = cands.find((c) => c.type === match.type);
  return (same || cands[0]).node;
}
/** (Stage 10.9c: was web/lib/peek.ts's, which re-exports it) A click the page takes (the left button, no modifier); any
 *  other is the browser's (its link's href). The session preview's link click (web/features/peek, first chunk) asks it. */
export function plainClick(e: any) {
  return !!e && e.button === 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey && !e.altKey;
}
/** Who a match is from, for its line under the find bar: the tool's name for a call, else a dictionary text. */
export function findWho(match: any) {
  const m = match || {};
  if (m.type === "tool") return typeof m.name === "string" && m.name ? m.name : t("find.tool");
  return t(m.type === "user" ? "find.you" : m.type === "assistant" ? "find.pi" : m.type === "thinking" ? "find.thinking" : "find.note");
}
/** The find bar's count: searching, nothing found, how many, or which one of how many. */
export function findCount(f: any) {
  const s = f || {};
  if (s.loading) return t("find.searching");
  if (!s.q) return "";
  if (!(s.total > 0)) return t("find.none");
  return s.i >= 0 ? t("find.count", { index: s.i + 1, total: s.total }) : t("find.total", { count: s.total });
}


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
export const LAYER_POP_MS = 1000; // a go(-n) that never lands (should not happen) stops waiting after this
export function layerStack(h: any) {
  const layers: any = []; // { key, close } oldest first
  let waiters: any = [], inflight: any = null, queued = false, idle: any = [];
  // the depth a go(-n) that timed out was to land on (a slow phone, a tab in the background): its late popstate is
  // still ours, not the person's Back, so a layer opened meanwhile is not closed by it
  let lost: any = null;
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
    whenIdle(fn: any) { if (inflight === null) fn(); else idle.push(fn); },
    /** Is the layer `key` open (registered)? */
    has: (key: any) => layers.some((l: any) => l.key === key),
    /** A layer opened (again: nothing). `close` closes it when Back lands under its entry. */
    open(key: any, close: any) {
      if (layers.some((l: any) => l.key === key)) return;
      layers.push({ key, close });
      queue();
    },
    /** The app closed the layer `key` (not open: nothing). Settles once its history entry is gone (or kept as a route). */
    close(key: any) {
      const i = layers.findIndex((l: any) => l.key === key);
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


// ---- UI hooks (Stage 3.0i): app.js's hub functions (render, openSession, relocalize; since 3.0o also the launcher,
// the session and project header menus and the composer's submit) emit a named hook and every feature registers its
// part next to its own code (App.on in app.js), so two features never edit the hub's lines.
// The handlers run by their order number, not by where they were registered (a fragment in public/app.d loads after
// app.js): ascending, equal orders in registration order. A handler that throws stops the rest, as one function's
// body did. Unknown names throw (a typo would otherwise never run).
export function hookRegistry(names: any) {
  const lists = new Map(names.map((n: any) => [n, []])); // name -> [{ fn, order }] sorted
  const list = (name: any): any => {
    const l = lists.get(name);
    if (!l) throw new Error(`unknown hook: ${name}`);
    return l;
  };
  return {
    /** Adds `fn` to the hook `name` at `order` (after the handlers with an order up to it). */
    on(name: any, fn: any, order = 50) {
      if (typeof fn !== "function") throw new TypeError(`hook ${name}: not a function`);
      if (!Number.isFinite(order)) throw new TypeError(`hook ${name}: order must be a number`);
      const l: any = list(name);
      let i = l.length;
      while (i > 0 && l[i - 1].order > order) i--;
      l.splice(i, 0, { fn, order });
    },
    /** Runs the handlers of `name` with `args`, in order; one added meanwhile runs from the next emit on. */
    emit(name: any, ...args: any[]) { for (const h of list(name).slice()) h.fn(...args); },
    /**
     * Runs the handlers of `name` with `args`, in order, until one returns a truthy value (it took the call: the rest
     * do not run), and returns that value (not awaited: a handler decides at once, then may return its promise);
     * undefined when none took it (Stage 3.0o: the composer's "submit").
     */
    first(name: any, ...args: any[]) {
      for (const h of list(name).slice()) { const r = h.fn(...args); if (r) return r; }
      return undefined;
    },
    /** The orders of `name`'s handlers, as they run (tests). */
    orders: (name: any) => list(name).map((h: any) => h.order),
    /**
     * (Stage 8.5b, D422) `name`'s handlers as they run, [{ fn, order }] (a copy): a React host merges them with its
     * own parts by order (web/core/host-slot.tsx HostSlot).
     */
    handlers: (name: any) => list(name).map((h: any) => ({ fn: h.fn, order: h.order })),
  };
}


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
export function overlayRegistry() {
  const names = new Set(), regs: any = []; // [{ name, close, occasion, order }] sorted by order
  const of = (occasion: any) => regs.filter((r: any) => r.occasion === occasion);
  return {
    overlay(name: any, { close, closeOn }: any = {}) {
      if (typeof name !== "string" || !name) throw new TypeError("overlay: the name must be a non-empty string");
      if (names.has(name)) throw new Error(`overlay ${name}: registered twice`);
      if (typeof close !== "function") throw new TypeError(`overlay ${name}: close must be a function`);
      const on = Object.entries<any>(closeOn && typeof closeOn === "object" ? closeOn : {});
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
    closeOverlays(occasion: any) { for (const r of of(occasion)) r.close(); },
    /** The overlays `occasion` closes, as their names, in the order it closes them (tests). */
    overlays: (occasion: any) => of(occasion).map((r: any) => r.name),
  };
}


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
export function commandRegistry() {
  const runs = new Map(); // name -> run
  return {
    command(name: any, run: any) {
      if (typeof name !== "string" || !name) throw new TypeError("command: the name must be a non-empty string");
      if (runs.has(name)) throw new Error(`command ${name}: registered twice`);
      if (typeof run !== "function") throw new TypeError(`command ${name}: run must be a function`);
      runs.set(name, run);
    },
    commandRun: (name: any) => runs.get(name),
    /** The registered names, in registration order (tests). */
    commandNames: () => [...runs.keys()],
  };
}


// ---- appearance, global shortcuts, the Ctrl+K launcher (Stage 2.5u) ----------------------------------------------
/**
 * Settings > General > Appearance: each kind's choices, the first being the default. Stored per browser
 * (localStorage piayn.<kind>) and applied as data-<kind> on <html> by theme.js before the first paint (only a
 * non-default choice: no attribute = the default). theme.js keeps its own copy of these lists (it runs before this
 * file); tests/ui-launcher.test.ts checks the two agree.
 */
export const APPEARANCE: Record<string, any> = { font: ["m", "s", "l"], width: ["normal", "wide", "full"], density: ["comfortable", "compact"], transparency: ["auto", "reduce"], contrast: ["auto", "more"] };
/** The stored choice of appearance `kind` when it is one of its choices, else its default. */
export function appearanceChoice(kind: any, stored: any) {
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
export function fuzzy(text: any, query: any) {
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
export const LAUNCHER_PREFIX: Record<string, string> = { ">": "action", "@": "session", "#": "project" };
export const LAUNCHER_MAX = 50, LAUNCHER_RECENT = 8;
/**
 * The launcher's rows for `query`: items are { kind: "session" | "project" | "action", label, detail?, keywords? }
 * (anything else on them is kept). Returns [{ item, hits }] (hits: matched indexes in item.label, for the marks).
 * An empty query keeps the given order, with only the first LAUNCHER_RECENT sessions; a query ranks by the label's
 * match, then (at half weight, no marks) a match in the detail or keywords; ties keep the given order.
 */
export function rankLauncher(items: any, query: any, limit = LAUNCHER_MAX) {
  let q = String(query ?? "").trimStart(), only = null;
  if (LAUNCHER_PREFIX[q[0]]) { only = LAUNCHER_PREFIX[q[0]]; q = q.slice(1); }
  q = q.trim();
  const list = (Array.isArray(items) ? items : []).filter((x) => x && typeof x.label === "string" && (!only || x.kind === only));
  if (!q) {
    let sessions = 0;
    return list.filter((x) => x.kind !== "session" || only === "session" || sessions++ < LAUNCHER_RECENT).slice(0, limit).map((item) => ({ item, hits: [] }));
  }
  const out: any = [];
  list.forEach((item, i) => {
    const m = fuzzy(item.label, q);
    if (m) { out.push({ item, hits: m.hits, score: m.score, i }); return; }
    const more = [item.detail, item.keywords].filter((x) => typeof x === "string" && x).join(" ");
    const d = more ? fuzzy(more, q) : null;
    if (d) out.push({ item, hits: [], score: d.score / 2, i });
  });
  out.sort((a: any, b: any) => b.score - a.score || a.i - b.i);
  return out.slice(0, limit).map(({ item, hits }: any) => ({ item, hits }));
}
/** Whether keys typed at `node` go into text (an input, a textarea, a select, an editable element). */
export function isTyping(node: any) {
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
export function shortcutAction(e: any, env: any = {}) {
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
export const SHORTCUTS: any[] = [
  ["keys.general", [["Mod K", "keys.launcher"], ["?", "keys.help"], ["Esc", "keys.close"]]],
  ["keys.sessions", [["Alt 1 … Alt 9", "keys.jump"], ["Alt N", "keys.new"], ["Mod F", "keys.find"]]],
  ["keys.composer", [["Mod Enter", "keys.send"], ["Enter", "keys.newline"], ["/", "keys.commands"], ["@", "keys.mention"], ["↑", "keys.history"], ["Esc Esc", "keys.stop"]]],
];
/**
 * Adds a feature's row to a SHORTCUTS section (a new section, last, when there is none of that name) next to its own
 * code (Stage 3.0e; a section below this one).
 */
export function registerShortcut(section: any, keys: any, text: any) {
  let sec = SHORTCUTS.find(([name]) => name === section);
  if (!sec) SHORTCUTS.push((sec = [section, []]));
  sec[1].push([keys, text]);
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { findNeedle, findRanges, findStep, findTarget, findWho, findCount });
  Object.assign(api, { LAYER_POP_MS, layerStack });
  Object.assign(api, { hookRegistry });
  Object.assign(api, { overlayRegistry });
  Object.assign(api, { commandRegistry });
  Object.assign(api, { APPEARANCE, appearanceChoice, fuzzy, LAUNCHER_PREFIX, LAUNCHER_MAX, LAUNCHER_RECENT,
    rankLauncher, isTyping, shortcutAction, SHORTCUTS, registerShortcut });
}
