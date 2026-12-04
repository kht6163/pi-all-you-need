// (Stage 8.9a, D437) web/lib/core.ts's helpers of its topics that only panes and lazy chunks use (the file viewer,
// Changes hunks, path crumbs, keyed reconcile, plan / launcher bits): none of it is on the first screen (a pane's or a
// lazy chunk's; the bundle keeps a module whole in one chunk, so the first screen's helpers are in other core-*.ts
// modules). core.ts holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's install puts
// its names on PiaynLib (web/lib/index.ts, tests only).
import { t } from "./core";
import { hlLang, highlight, langFromPath } from "./core-highlight";
import { rawTitleFromState, rawTitle } from "./core-sessions";
import { parseUnifiedDiff, capHunks } from "./core-tools";
/**
 * Keyed in-place update of parent's children: nodes are matched by node.dataset.key; a node whose signature changed
 * is passed to update(node, item); new keys get make(item, key, parent); vanished keys are removed; order is fixed
 * with the fewest insertBefore calls for append-mostly lists. Unchanged nodes are not touched at all (open <details>,
 * text selection and scroll inside them survive). A vanished node that make / update moved elsewhere (a tool-call
 * group adopting its members, adoptNodes) is left where it went. Returns counts for tests.
 */
export function reconcile(parent: any, keys: any, items: any, sigs: any, make: any, update: any) {
  const old = new Map();
  for (const c of Array.from<any>(parent.children)) if (c.dataset && c.dataset.key !== undefined) old.set(c.dataset.key, c); else c.remove();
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
export function adoptNodes(from: any, keys: any, to: any) {
  if (!from || !to || from === to) return 0;
  const want = new Set(keys);
  let moved = 0;
  for (const c of Array.from<any>(from.children)) if (c.dataset && want.has(c.dataset.key)) { to.appendChild(c); moved++; }
  return moved;
}

const firstLine = (s: any) => s.replace(/\s*\n[\s\S]*$/, "");
const jsonField = (s: any, name: any) => {
  const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)`).exec(s);
  if (!m) return undefined;
  try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
};
/**
 * The short target of one of a script's calls (src/codemode.ts compactTarget is the same; the server sends it as
 * `target`): `$ command` (first line) for bash, the path for read / write / edit, else compact JSON; 200 characters.
 */
export function compactTarget(name: any, args: any) {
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

// The file viewer shows files up to 512 KiB (src/view.ts VIEW_BYTES): a bigger budget than a chat block's, as a
// viewed file is highlighted once, not on every streaming tick; above it only the first lines are highlighted.
const VIEW_HL_CHARS = 200000, VIEW_HL_LINES = 5000;
/**
 * highlight() for the file viewer: the whole file within VIEW_HL_CHARS / VIEW_HL_LINES, else the first whole lines
 * that fit, highlighted, then the rest as one plain segment; null for an unknown language.
 */
export function highlightFile(lang: any, code: any) {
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
/** "~", "~/a/b" for a path inside home, else the path itself (the server's displayPath). */
export function displayPath(path: any, home?: any) {
  const p = String(path ?? ""), h = String(home ?? "");
  if (!h || h === "/") return p;
  if (p === h) return "~";
  return p.startsWith(`${h}/`) ? `~/${p.slice(h.length + 1)}` : p;
}
/**
 * Breadcrumb buttons of the folder picker for an absolute path: from "~" when it is inside home, else from "/".
 * [{label, path}], the last one is the folder itself.
 */
export function pathCrumbs(path: any, home: any) {
  const p = String(path ?? ""), h = String(home ?? "");
  if (!p.startsWith("/")) return [];
  const inHome = h && h !== "/" && (p === h || p.startsWith(`${h}/`));
  const out = [inHome ? { label: "~", path: h } : { label: "/", path: "/" }];
  let base = inHome ? h : "";
  for (const part of (inHome ? p.slice(h.length) : p).split("/").filter(Boolean)) { base = `${base}/${part}`; out.push({ label: part, path: base }); }
  return out;
}
/** The picker's recent folders: `path` first, without duplicates, at most `max`; junk entries dropped. */
export function pushRecent(list: any, path: any, max = 8) {
  const p = String(path ?? "");
  const old = Array.isArray(list) ? list.filter((x) => typeof x === "string" && x.startsWith("/") && x.length <= 4096 && x !== p) : [];
  return p.startsWith("/") ? [p, ...old].slice(0, max) : old.slice(0, max);
}
/** Display title from a state (rawTitleFromState, or the "new session" text). */
export function titleFromState(state: any) { return rawTitleFromState(state) || t("session.new"); }
/**
 * A path written in a viewed Markdown file, as the viewer opens it: relative to that file's folder (`base`, an
 * absolute path), unless it is absolute already.
 */
export function fromBase(base: any, path: any) {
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
export const dirOf = (p: any) => { const s = String(p ?? ""); const i = s.lastIndexOf("/"); return i > 0 ? s.slice(0, i) : "/"; };
/** The viewer's highlighter for a FileView's lang (its extension): a fence id ("ts" -> "js"), else by file name. */
export function viewerLang(lang: any, path: any) { return hlLang(lang) || langFromPath(path); }
/** Whether the viewer renders the file as Markdown. */
export const isMarkdown = (lang: any) => lang === "md" || lang === "markdown" || lang === "mdx";


// ---- the Changes view (Stage 2.5a; after pi-pocket (MIT) web/diff.js DiffReview) ---------------------------------
// GET /api/sessions/:id/changes gives {git, noCommits?, files, more, piOnly} (src/changes.ts); one file's diff comes
// from GET /changes/diff?path= and is shown with parseUnifiedDiff + diffDom, capped at CHANGE_DIFF_LINES lines.
/** The most diff lines one file shows (the rest: "N more lines"). */
export const CHANGE_DIFF_LINES = 5000;
/** git's "Binary files a/x and b/x differ" (a diff without text lines). */
export const isBinaryDiff = (diff: any) => /^Binary files .* differ$/m.test(String(diff ?? "")) && !/^@@/m.test(String(diff ?? ""));
/** The hunks a file's diff shows: file headers (diff --git, index, ---, +++) dropped, at most CHANGE_DIFF_LINES lines. */
export function changeHunks(diff: any) {
  const hunks = parseUnifiedDiff(diff).map((h: any) => (h.numbered ? h : { ...h, lines: h.lines.filter((l: any) => l.t !== "meta" || /^(rename|similarity|old mode|new mode|deleted file|new file)/.test(l.s)) }))
    .filter((h: any) => h.lines.length || h.header);
  return capHunks(hunks, 0, CHANGE_DIFF_LINES);
}
/**
 * The Markdown export's file name (the same rule as src/export.ts exportFileName): the title with characters no file
 * system takes (and control characters) turned into "-", trimmed, at most 80 characters, then ".md";
 * "session-<id>.md" for an empty (or "(untitled)") title.
 */
export function exportFileName(title: any, id: any) {
  const base = rawTitle(title).replace(/[\\/:*?"<>|\u0000-\u001f\u007f]+/g, "-").replace(/\s+/g, " ").replace(/^[\s.-]+|[\s.-]+$/g, "").slice(0, 80).trim();
  return `${base || `session-${id}`}.md`;
}
/** `text` as spans with the characters at `hits` (offsets) in <mark>: built with createElement, never HTML. */
export function markedText(doc: any, text: any, hits: any) {
  const frag = doc.createDocumentFragment(), set = new Set(hits || []);
  let run = "", inHit = false;
  const flush = () => { if (!run) return; if (inHit) { const m = doc.createElement("mark"); m.textContent = run; frag.appendChild(m); } else frag.appendChild(doc.createTextNode(run)); run = ""; };
  for (let i = 0; i < text.length; i++) { const h = set.has(i); if (h !== inHit) { flush(); inHit = h; } run += text[i]; }
  flush();
  return frag;
}
/**
 * Whether the plan is there to approve: plan mode is on, the session is idle with nothing queued, and an answer came
 * after plan mode went on (state.plan.at) and after `keptAt` (the newest answer when the user chose "Keep planning").
 */
export function planProposed(state: any, keptAt: any) {
  const plan = state && state.plan;
  if (!plan || plan.on !== true || state.busy || state.compacting) return false;
  const items = Array.isArray(state.items) ? state.items : [];
  if (items.some((i: any) => i && i.queued)) return false;
  const at = latestAnswerAt(items);
  return at !== undefined && at > (Number(plan.at) || 0) && at > (Number(keptAt) || 0);
}
/**
 * When the newest stored answer came, or undefined: only when the run ended with it, i.e. the last item (thinking
 * aside) is an assistant text with a time. A run that stopped partway ends with a tool call, an error / Stopped /
 * cut-off note or the user's message: the text before its tool call is not a finished plan.
 */
export function latestAnswerAt(items: any) {
  for (let i = (items || []).length - 1; i >= 0; i--) {
    const it = items[i];
    if (it && it.type === "thinking") continue;
    return it && it.type === "assistant" && !it.queued && typeof it.at === "number" ? it.at : undefined;
  }
  return undefined;
}


/**
 * The log's item types (Stage 3.0n): what builds and fills a row of each `item.type`, registered by the feature that
 * shows it instead of a branch in app.js's makeItem / fillItem. Returns { itemType(type, spec), itemTypeOf(type),
 * itemTypes() }: spec is { fill(n, item), make?(item, key, parent) } (make returns the new node, filled; without one
 * the row is a plain <div> filled by fill). itemTypeOf gives the spec of `type`, or the `fallback` type's spec for a
 * type nobody registered (any value: a Map, so "constructor" or undefined is unknown too). Registering a type twice
 * throws: two features (branches) taking the same type would otherwise override each other silently.
 */
export function itemTypeRegistry(fallback: any) {
  const types = new Map(); // type -> { make, fill }
  return {
    itemType(type: any, spec: any) {
      if (typeof type !== "string" || !type) throw new TypeError("item type: the type must be a non-empty string");
      if (types.has(type)) throw new Error(`item type ${type}: registered twice`);
      if (!spec || typeof spec.fill !== "function") throw new TypeError(`item type ${type}: fill must be a function`);
      if (spec.make !== undefined && typeof spec.make !== "function") throw new TypeError(`item type ${type}: make must be a function`);
      types.set(type, { make: spec.make, fill: spec.fill });
    },
    itemTypeOf: (type: any) => types.get(type) || types.get(fallback),
    /** The registered types, in registration order (tests). */
    itemTypes: () => [...types.keys()],
  };
}
/** The label split at the matched indexes: [[text, matched]], adjacent letters of one kind joined. */
export function markHits(label: any, hits: any) {
  const s = String(label ?? ""), on = new Set(hits || []), out = [];
  for (let i = 0; i < s.length; i++) {
    const m = on.has(i), last: any = out[out.length - 1];
    if (last && last[1] === m) last[0] += s[i]; else out.push([s[i], m]);
  }
  return out;
}
/** A SHORTCUTS keys text as chips: [[text, isKey]] ("Mod" named for the platform; "…" plain). */
export function shortcutKeys(keys: any, mac: any) {
  return String(keys).split(" ").map((k) => (k === "…" ? [k, false] : [k === "Mod" ? (mac ? "⌘" : "Ctrl") : k, true]));
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { reconcile, adoptNodes });
  Object.assign(api, { compactTarget });
  Object.assign(api, { highlightFile });
  Object.assign(api, { displayPath, pathCrumbs, pushRecent });
  Object.assign(api, { titleFromState });
  Object.assign(api, { fromBase, dirOf, viewerLang, isMarkdown });
  Object.assign(api, { CHANGE_DIFF_LINES, isBinaryDiff, changeHunks });
  Object.assign(api, { exportFileName });
  Object.assign(api, { markedText });
  Object.assign(api, { planProposed, latestAnswerAt });
  Object.assign(api, { itemTypeRegistry });
  Object.assign(api, { markHits, shortcutKeys });
}
