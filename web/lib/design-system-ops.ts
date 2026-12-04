// (Stage 8.9a, D437) web/lib/design-system.ts's Edit mode actions on tokens (Stage 4.6c, D214): tokens added, removed
// and renamed (designEditPlan and its kin), and contrast as src/design/system.ts measures it (designParseColor and its
// kin), apart so design-system.ts stays at most 600 lines (tests/line-cap.test.ts).
import { tokensOf } from "./design-system-first";
import { REF, isObj, designEditKey, own, designEditSplit, designSystemModes, VAR, designEditCss, designResolve } from "./design-system";
// ---- Stage 4.6c (D214): tokens added, removed and renamed. The edit's `changes` are its actions, in order: a value
// {key, type, value} (key "<mode>|<id>"), or an op {op: "add", id, path, type, values: {<mode>: value}} | {op:
// "remove", id} | {op: "rename", id, to}. A token's id is its name in the files it was read from, or "+<n>" for one
// added here (a name never starts with "+"): a change keeps its token through a rename, and Undo or a row's revert
// drops actions without re-keying any. designEditPlan says what they make: each token's name now, the values, and the
// files' values as the save's renames leave them (the server rewrites every {reference} in the files).
const ADDED_ID = /^\+\d{1,6}$/;
/** `v` with every string `{a}` whose `a` the map renames written `{b}` (a value, a composite's members). */
const mapRefs = (v: any, map: any) => {
  if (typeof v === "string") { const m = REF.exec(v); return m && map.has(m[1]) ? `{${map.get(m[1])}}` : v; }
  if (Array.isArray(v)) return v.map((x): any => mapRefs(x, map));
  if (isObj(v)) { const o: Record<string, any> = {}; for (const k of Object.keys(v)) o[k] = mapRefs(v[k], map); return o; }
  return v;
};
const planCache = new WeakMap();
/**
 * What the edit's actions make: {toks: Map id -> {id, name (now), type, orig (the files' name, null: added), added,
 * removed}, in the system's order then the adds'; values: Map key -> value (the last of each, a rename's new name in
 * the references made before it); moved: [[orig, name]] of the files' tokens renamed; rawOf(mode, tok): {has, value}
 * of the token's file value as the renames leave it}. Kept per edit while its state and actions stay the same.
 */
export function designEditPlan(ed: any) {
  const st = ed && ed.state ? ed.state : {}, changes = ed && Array.isArray(ed.changes) ? ed.changes : [];
  const sig = JSON.stringify(changes), hit = ed && typeof ed === "object" ? planCache.get(ed) : null;
  if (hit && hit.state === st && hit.sig === sig) return hit.plan;
  const raw = isObj(st.raw) ? st.raw : {};
  const toks = new Map();
  for (const x of tokensOf(st.system)) toks.set(x.name, { id: x.name, name: x.name, type: x.type, orig: x.name, added: false, removed: false });
  const values = new Map();
  for (const c of changes) {
    if (!c || typeof c !== "object") continue;
    if (c.op === "add" && ADDED_ID.test(c.id) && !toks.has(c.id)) {
      toks.set(c.id, { id: c.id, name: String(c.path), type: c.type, orig: null, added: true, removed: false });
      for (const m of Object.keys(isObj(c.values) ? c.values : {})) values.set(designEditKey(m, c.id), c.values[m]);
    } else if (c.op === "remove") { const x = toks.get(c.id); if (x) x.removed = true; }
    else if (c.op === "rename") {
      const x = toks.get(c.id);
      if (!x || x.removed || typeof c.to !== "string") continue;
      const one = new Map([[x.name, c.to]]);
      for (const [k, v] of values) values.set(k, mapRefs(v, one));
      x.name = c.to;
    } else if (typeof c.key === "string" && !c.op) values.set(c.key, c.value);
  }
  const moved: any = [...toks.values()].filter((x) => x.orig !== null && !x.removed && x.name !== x.orig).map((x) => [x.orig, x.name]);
  const map = new Map(moved);
  const rawOf = (mode: any, x: any) => (x && x.orig !== null && own(raw, mode) && own(raw[mode], x.orig) ? { has: true, value: mapRefs(raw[mode][x.orig], map) } : { has: false, value: undefined });
  const plan = { toks, values, moved, rawOf };
  if (ed && typeof ed === "object") planCache.set(ed, { state: st, sig, plan });
  return plan;
}
/** A key's value now: its last change, else the file's; a mode without its own value: the default's (as the CSS does). */
export function designEditValueOf(ed: any, key: any) {
  const p = designEditPlan(ed);
  if (p.values.has(key)) return { has: true, value: p.values.get(key) };
  const { mode, path: id } = designEditSplit(key);
  const x = p.toks.get(id);
  if (!x) return { has: false, value: undefined };
  const r = p.rawOf(mode, x);
  if (r.has || mode === "default") return r;
  const dk = designEditKey("default", id);
  return p.values.has(dk) ? { has: true, value: p.values.get(dk) } : p.rawOf("default", x);
}
/** A field's new value for `key` (its keystrokes change one change while it stays open); the edit state, changed. */
export function designEditPut(ed: any, key: any, type: any, value: any) {
  const last = ed.changes[ed.changes.length - 1];
  if (ed.open === key && last && last.key === key) last.value = value;
  else ed.changes.push({ key, type, value });
  ed.open = key;
  ed.problems = [];
  return ed;
}
/** The key of a field's text or mark: "<mode>|<id>", or a composite's sub-field "<mode>|<id>#<part>" (Stage 4.6d). */
const keyOf = (k: any) => String(k).split("#")[0];
/** A key's texts and invalid marks gone, its sub-fields' too. */
const forgetKey = (ed: any, key: any) => { for (const set of [ed.text, ed.bad]) if (set) for (const k of [...set.keys()]) if (keyOf(k) === key) set.delete(k); };
/** The text and invalid marks of tokens the actions no longer have (after an Undo, a revert, a rebase). */
export function designEditTidy(ed: any) {
  const p = designEditPlan(ed);
  for (const set of [ed.text, ed.bad]) if (set) for (const k of [...set.keys()]) if (!p.toks.has(designEditSplit(keyOf(k)).path)) set.delete(k);
  return ed;
}
/** Undo: the last action goes (a value's field shows the value before it); a value's key, or null for an op. */
export function designEditUndo(ed: any) {
  const c = ed.changes.pop();
  ed.open = null;
  ed.problems = [];
  if (c && typeof c.key === "string" && !c.op) { forgetKey(ed, c.key); return c.key; }
  designEditTidy(ed);
  return null;
}
/** A token's changes in a mode and its ops (an added token: everything about it), all gone. */
export function designEditRevert(ed: any, key: any) {
  const id = designEditSplit(key).path, added = ADDED_ID.test(id);
  ed.changes = ed.changes.filter((c: any) => (c.op ? c.id !== id : c.key !== key && !(added && designEditSplit(c.key).path === id)));
  forgetKey(ed, key);
  ed.open = null;
  ed.problems = [];
  designEditTidy(ed);
  return ed;
}
/** A new token (Stage 4.6c): its id ("+<n>"); `values` {default: value, <mode>?: value}. */
export function designEditAdd(ed: any, path: any, type: any, values: any) {
  ed.next = (Number.isInteger(ed.next) ? ed.next : 0) + 1;
  const id = `+${ed.next}`;
  ed.changes.push({ op: "add", id, path, type, values: { ...values } });
  ed.open = null;
  ed.problems = [];
  return id;
}
/** A token removed or renamed (Stage 4.6c). */
export function designEditOp(ed: any, op: any, id: any, to?: any) {
  ed.changes.push(op === "rename" ? { op, id, to } : { op: "remove", id });
  ed.open = null;
  ed.problems = [];
  return ed;
}
const sameValue = (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b);
/**
 * The edits a save sends ([{mode, path, value}], the changes' order; a token by its name after the ops): each key
 * whose value now is not what its file holds (as the renames leave it); a mode's value the same as its default's,
 * where the mode file has none, is no edit; an added token's default goes with its add, a removed token's nowhere.
 */
export function designEditList(ed: any) {
  const p = designEditPlan(ed), out = [];
  for (const [key, value] of p.values) {
    const { mode, path: id } = designEditSplit(key);
    const x = p.toks.get(id);
    if (!x || x.removed || (x.added && mode === "default")) continue;
    const r = p.rawOf(mode, x), dk = designEditKey("default", id);
    const was = r.has || mode === "default" ? r.value : p.values.has(dk) ? p.values.get(dk) : p.rawOf("default", x).value;
    if (!sameValue(value, was)) out.push({ mode, path: x.name, value });
  }
  return out;
}
/**
 * The ops a save sends (Stage 4.6c; applied before the edits): the removes, the renames (one whose new name another
 * rename frees after that one), the adds (with their default value now).
 */
export function designEditOps(ed: any) {
  const p = designEditPlan(ed), removes = [], adds = [];
  let renames: any = [];
  for (const x of p.toks.values()) {
    if (x.added) { if (!x.removed) adds.push({ op: "add", path: x.name, type: x.type, value: p.values.get(designEditKey("default", x.id)) }); }
    else if (x.removed) removes.push({ op: "remove", path: x.orig });
    else if (x.name !== x.orig) renames.push({ op: "rename", path: x.orig, to: x.name });
  }
  const ordered = [];
  while (renames.length) {
    const ready: any = renames.filter((r: any) => !renames.some((o: any) => o !== r && o.path === r.to));
    const take: any = ready.length ? ready : renames;
    ordered.push(...take);
    renames = renames.filter((r: any) => !take.includes(r));
  }
  return [...removes, ...ordered, ...adds];
}
/** How many things a save would change: the edits and the ops. */
export const designEditCount = (ed: any) => designEditList(ed).length + designEditOps(ed).length;
/** A token name as typed (segments of letters, digits, _ and - joined by ".", at most 13, 400 characters), or null. */
export function designEditName(s: any) {
  const n = typeof s === "string" ? s.trim() : "";
  const segs = n.split(".");
  return n && n.length <= 400 && segs.length <= 13 && segs.every((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x)) ? n : null;
}
/**
 * Why `name` cannot be a token of `sys` (the view's system, its removed tokens free): {why: "taken" | "group" |
 * "under", token?}, or null when it can (`id`: the token being renamed).
 */
export function designEditNameTaken(sys: any, name: any, id?: any) {
  for (const x of tokensOf(sys)) {
    if (x.removed || (id !== undefined && (x.id || x.name) === id)) continue;
    if (x.name === name) return { why: "taken" };
    if (x.name.startsWith(`${name}.`)) return { why: "group" };
    if (name.startsWith(`${x.name}.`)) return { why: "under", token: x.name };
  }
  return null;
}
/** The tokens of `sys` (the view's) that refer to `name`: an alias, a reference in a composite, a contrast pair. */
export function designEditUsers(sys: any, name: any) {
  const list = tokensOf(sys), target = list.find((x: any) => x.name === name && !x.removed);
  if (!target) return [];
  const needle = `var(${target.cssVar})`;
  return list.filter((x: any) => x !== target && !x.removed && (Object.values(x.modes).some((v: any) => v && (v.alias === name || (typeof v.css === "string" && v.css.includes(needle)))) || (x.contrast && x.contrast.on === name))).map((x: any) => x.name);
}
// ---- contrast, as src/design/system.ts measures it (sRGB: hex, rgb(), hsl(), a few names; others not measured)
const NAMED: Record<string, any> = { black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0], red: [255, 0, 0, 1], green: [0, 128, 0, 1], blue: [0, 0, 255, 1], gray: [128, 128, 128, 1], grey: [128, 128, 128, 1] };
/** An sRGB color's [r, g, b (0–255), a (0–1)], or null. */
export function designParseColor(s: any) {
  const c = typeof s === "string" ? s.trim().toLowerCase() : "";
  if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(c)) {
    let h = c.slice(1);
    if (h.length <= 4) h = [...h].map((x) => x + x).join("");
    const n = (i: any) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1];
  }
  if (Object.prototype.hasOwnProperty.call(NAMED, c)) return NAMED[c];
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(c);
  if (!m) return null;
  const parts = m[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return null;
  const pct = (p: any, of: any) => (p.endsWith("%") ? (parseFloat(p) / 100) * of : parseFloat(p));
  const a = parts[3] === undefined ? 1 : pct(parts[3], 1);
  if (m[1].startsWith("rgb")) { const [r, g, b] = parts.slice(0, 3).map((p) => pct(p, 255)); return [r, g, b, a].every(Number.isFinite) ? [r, g, b, a] : null; }
  const h = parseFloat(parts[0]), sat = pct(parts[1], 1), l = pct(parts[2], 1);
  if (![h, sat, l, a].every(Number.isFinite)) return null;
  const k = (n: any) => (n + h / 30) % 12, A = sat * Math.min(l, 1 - l);
  const f = (n: any) => 255 * (l - A * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4), a];
}
const lum = ([r, g, b]: any) => { const c = (x: any) => { const v = x / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
/** The WCAG 2 contrast of `fg` over `bg` (CSS colors), rounded to 0.01; null when either is not measured here. */
export function designContrast(fg: any, bg: any) {
  const x = designParseColor(fg), y = designParseColor(bg);
  if (!x || !y) return null;
  const a = x[3];
  const over = [0, 1, 2].map((i) => x[i] * a + y[i] * (1 - a));
  const [p, q] = [lum(over), lum(y)];
  return Math.round(((Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05)) * 100) / 100;
}
/** A CSS color as the native color input takes it (#rrggbb, its alpha dropped), or "" for one not measured here. */
export function designColorHex(css: any) {
  const c = designParseColor(css);
  return c ? `#${c.slice(0, 3).map((x: any) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}` : "";
}
/**
 * The system as the edits make it, for the view (a new object; `sys` unchanged): each edited token's value in its
 * mode, an edit of the default in the modes whose file has none of their own, every contrast pair measured again.
 * No edits: `sys` itself.
 */
export function designEditPreview(sys: any, ed: any) {
  if (!sys || !ed || !Array.isArray(ed.changes) || !ed.changes.length) return sys;
  const p = designEditPlan(ed);
  const modes = designSystemModes(sys);
  // (Stage 4.6c) each token by its id under its name now: a renamed one's variable, and every var() and alias of it,
  // under the new name; an added one empty until its values; a removed one kept (marked: the view shows it struck)
  const varOf = (name: any) => `--${String(name).split(".").join("-")}`;
  const names = new Map(p.moved), vars = new Map(p.moved.map(([a, b]: any) => [varOf(a), varOf(b)]));
  const swap = (css: any) => (typeof css === "string" && vars.size ? css.replace(VAR, (all, n) => (vars.has(n) ? `var(${vars.get(n)})` : all)) : css);
  const src = new Map(tokensOf(sys).map((x: any) => [x.name, x]));
  const byId = new Map(), tokens: any[] = [];
  for (const x of p.toks.values()) {
    const from: any = x.orig !== null ? src.get(x.orig) : null;
    const modesNow: Record<string, any> = {};
    if (from) for (const m of Object.keys(from.modes)) { const v = from.modes[m]; modesNow[m] = { ...v, css: swap(v.css), ...(typeof v.alias === "string" ? { alias: names.get(v.alias) || v.alias } : {}) }; }
    const tok: any = { ...(from || {}), id: x.id, name: x.name, path: x.name.split("."), type: x.type, cssVar: varOf(x.name), modes: modesNow };
    if (from && from.contrast) tok.contrast = { ...from.contrast, on: names.get(from.contrast.on) || from.contrast.on };
    if (x.added) tok.added = true;
    if (x.removed) tok.removed = true;
    if (x.orig !== null && x.name !== x.orig) tok.was = x.orig;
    byId.set(x.id, tok);
    tokens.push(tok);
  }
  const out = { ...sys, tokens };
  for (const [key, value] of p.values) {
    const { mode, path: id } = designEditSplit(key);
    const tok = byId.get(id), x = p.toks.get(id);
    if (!tok || !modes.includes(mode)) continue;
    const mv = designEditCss(out, tok.type, value);
    tok.modes[mode] = mv;
    if (mode === "default") for (const m of modes) if (m !== "default" && !p.rawOf(m, x).has && !p.values.has(designEditKey(m, id))) tok.modes[m] = mv;
  }
  const byName = new Map(tokens.map((x) => [x.name, x]));
  for (const x of tokens) {
    const c = x.contrast;
    const bg = c && typeof c === "object" ? byName.get(c.on) : null;
    if (!bg) continue;
    const ratios: Record<string, any> = {};
    for (const m of modes) ratios[m] = designContrast(designResolve(out, x, m), designResolve(out, bg, m));
    x.contrast = { ...c, ratios };
  }
  return out;
}
/**
 * The edit moved onto a new state (a save answered 409 system_changed: the files changed since they were read): the
 * changes whose token is still there with the same type, in a mode it still has, are kept; the number dropped.
 */
export function designEditRebase(ed: any, state: any) {
  const toks = new Map(tokensOf(state && state.system).map((x: any) => [x.name, x]));
  const modes = designSystemModes(state && state.system);
  const before = designEditPlan(ed), adds = new Set();
  // (a token of the files still there with its type; an added one whose add is kept: its name still free)
  const keep = ed.changes.filter((c: any) => {
    if (c.op === "add") { const ok = !toks.has(c.path) && Object.keys(c.values || {}).every((m) => modes.includes(m)); if (ok) adds.add(c.id); return ok; }
    const id = c.op ? c.id : designEditSplit(c.key).path, was = before.toks.get(id);
    if (ADDED_ID.test(id)) return adds.has(id) && (c.op || modes.includes(designEditSplit(c.key).mode));
    const x: any = toks.get(id);
    return !!x && !!was && x.type === was.type && (c.op ? true : x.type === c.type && modes.includes(designEditSplit(c.key).mode));
  });
  const dropped = ed.changes.length - keep.length;
  ed.state = state;
  ed.changes = keep;
  for (const k of [...ed.text.keys()]) if (!keep.some((c: any) => c.key === keyOf(k))) ed.text.delete(k);
  ed.open = null;
  ed.problems = [];
  return dropped;
}

/**
 * (Stage 5.0o; 4.9h's remainder, D250) A resync that compared nothing, as the panel says it instead of its lists: "none"
 * (no style file and no Figma file it could read in the session's folder: every system token would show as "not in
 * the code"), "noTokens" (files read, but no token found in them), else null. `read` {files, figs: [{line?}]}, `plan`
 * {scanned}, as POST …/design/system/resync answers.
 */
export function designResyncEmpty(read: any, plan: any) {
  const files = read ? Number(read.files) || 0 : 0;
  const figs = read && Array.isArray(read.figs) ? read.figs.filter((f: any) => f && typeof f.line === "string").length : 0;
  if (!files && !figs) return "none";
  return plan && plan.scanned === 0 ? "noTokens" : null;
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { designResyncEmpty, designEditValueOf, designEditPut, designEditUndo, designEditRevert,
    designEditList, designParseColor, designContrast, designColorHex, designEditPreview, designEditRebase,
    designEditPlan, designEditTidy, designEditAdd, designEditOp, designEditOps, designEditCount, designEditName,
    designEditNameTaken, designEditUsers });
}
