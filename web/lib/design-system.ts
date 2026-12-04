// The design canvas's System view, the pure part (Stage 4.2d, D201; after pi-pocket (MIT) 0.27.0's System view, a
// smaller read-only one): the project's design system (GET /api/sessions/<id>/design/system, src/design/system.ts
// loadSystem) grouped into the view's sections, a token's value in a mode (its alias, "same as default", the value with
// every var() resolved), the contrast badge, the problems' lines, and the stylesheet text that draws the swatches,
// samples, bars and shadows. Token values come checked by the server (a closed grammar per type), but the client
// checks each again (designCssValueOk: a strict pattern per type) before it goes into the sheet, only as the value of one
// fixed property in a rule whose selector is built from an integer; anything else is left out (text only).
// Stage 4.5d (D211): the Edit mode's pure part (designEdit*: a field's text and value, the edit's changes, the system
// they make for the view, contrast measured again, the edits a save sends). public/app.d/design-system.js draws the view.
// Stage 4.6c (D214): tokens added, removed and renamed (designEditPlan and its kin). Stage 4.6d (D215): the composites
// (strokeStyle, border, transition, gradient, typography): their sections, the client's patterns, their samples, their
// CSS-like text both ways, their member fields (designEditParts / designEditJoin).
import type { LibRoot } from "./core";
import { designSystemSheet, designBarWidth, designCssValueOk, PATTERNS, FONT, NUM, DIM, COLOR, shadowLayers, DESIGN_SYSTEM_PAINT, designSystemOption, tokensOf, t, DESIGN_SYSTEM_ROW } from "./design-system-first";
export { designSystemSheet, designBarWidth, designCssValueOk, DESIGN_SYSTEM_PAINT, designSystemOption, DESIGN_SYSTEM_ROW };
let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
/** The view's token sections, in order, and the types each shows (Stage 4.6d: the composites with their kin, and Borders). */
export const DESIGN_SYSTEM_SECTIONS = Object.freeze([
  Object.freeze({ key: "colors", types: Object.freeze(["color", "gradient"]) }),
  Object.freeze({ key: "type", types: Object.freeze(["fontFamily", "fontWeight", "typography"]) }),
  Object.freeze({ key: "space", types: Object.freeze(["dimension", "number"]) }),
  Object.freeze({ key: "borders", types: Object.freeze(["border", "strokeStyle"]) }),
  Object.freeze({ key: "shadows", types: Object.freeze(["shadow"]) }),
  Object.freeze({ key: "motion", types: Object.freeze(["duration", "cubicBezier", "transition"]) }),
]);
/** The sections with their tokens (in the system's order): [{key, tokens}], every section (an empty one too). */
export function designSystemGroups(sys: any) {
  const list = tokensOf(sys);
  return DESIGN_SYSTEM_SECTIONS.map((s) => ({ key: s.key, tokens: list.filter((x: any) => s.types.includes(x.type)) }));
}
/** The system's modes ("default" first); a mode not in it: "default". */
export const designSystemModes = (sys: any) => (sys && Array.isArray(sys.modes) && sys.modes.length ? sys.modes.filter((m: any) => typeof m === "string") : ["default"]);
export const designSystemMode = (sys: any, mode: any) => (designSystemModes(sys).includes(mode) ? mode : "default");
/** The token's own value in `mode` ({css, alias?, rgba?}), the default's when the mode has none. */
const modeOf = (tok: any, mode: any) => (tok && tok.modes && tok.modes[mode] && typeof tok.modes[mode].css === "string" ? tok.modes[mode] : tok && tok.modes && tok.modes.default && typeof tok.modes.default.css === "string" ? tok.modes.default : null);
export const VAR = /var\((--[A-Za-z0-9_-]{1,400})\)/g;
// (a system's tokens by variable, made once per system object: the view resolves every token, and Stage 4.5d's edits
// resolve them again at each keystroke; a system object is never changed once made)
const byVarCache = new WeakMap();
const byVarOf = (sys: any) => {
  if (!sys || typeof sys !== "object") return new Map();
  let m = byVarCache.get(sys);
  if (!m) { m = new Map(tokensOf(sys).map((x: any) => [x.cssVar, x])); byVarCache.set(sys, m); }
  return m;
};
/**
 * The token's CSS in `mode` with every var(--x) put in by the value of the token whose variable is --x (in the same
 * mode), at most 32 deep; "" when a reference does not resolve.
 */
export function designResolve(sys: any, tok: any, mode: any) {
  const byVar = byVarOf(sys);
  const go = (x: any, depth: any) => {
    const v = modeOf(x, mode);
    if (!v || depth > 32) return "";
    let bad = false;
    const out = v.css.replace(VAR, (_: any, name: any) => {
      const to = byVar.get(name);
      const r = to ? go(to, depth + 1) : "";
      if (!r) bad = true;
      return r;
    });
    return bad ? "" : out;
  };
  return go(tok, 0);
}
/**
 * What the view shows of a token in `mode`: {css (as the file says it: var(--x) for an alias), alias (the token it
 * refers to, or ""), resolved (designResolve), same (another mode whose value is the default's)}.
 */
export function designTokenValue(sys: any, tok: any, mode: any) {
  const m = designSystemMode(sys, mode);
  const v = modeOf(tok, m) || { css: "" };
  const resolved = designResolve(sys, tok, m);
  const same = m !== "default" && resolved !== "" && resolved === designResolve(sys, tok, "default");
  return { css: v.css, alias: typeof v.alias === "string" ? v.alias : "", resolved, same };
}
// (Stage 4.6d, D215) the composites, as src/design/system.ts writes them: border "width style color", transition
// "<duration> <timing> [<delay>]", the typography's `font` shorthand "[<weight>] <size>[/<line height>] <families>", a
// gradient's function with plain characters and color functions only
const STROKE = "solid|dashed|dotted|double|groove|ridge|outset|inset|none|hidden";
const DUR = String.raw`(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})(?:ms|s)`;
const EASE = String.raw`linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|cubic-bezier\(-?[\d.]{1,12}, -?[\d.]{1,12}, -?[\d.]{1,12}, -?[\d.]{1,12}\)`;
PATTERNS.strokeStyle = new RegExp(`^(?:${STROKE})$`);
PATTERNS.border = new RegExp(`^(?:${DIM}) (?:${STROKE}) (?:${COLOR})$`);
PATTERNS.transition = new RegExp(`^${DUR} (?:${EASE})(?: ${DUR})?$`);
PATTERNS.typography = new RegExp(`^(?:(?:[1-9]\\d{0,2}|1000) )?(?:${DIM})(?:/(?:${DIM}))? (?:${FONT})(?:, (?:${FONT})){0,11}$`);
PATTERNS.gradient = /^(?:repeating-)?(?:linear|radial|conic)-gradient\((?:[A-Za-z0-9 .,%#/+-]|(?<![A-Za-z0-9-])(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([A-Za-z0-9 .,%/+-]{1,120}\))+\)$/i;

/**
 * A color token's contrast badge in `mode` (its $extensions contrast pair, ratios measured by the server): null without
 * a pair; else {status: pass | fail | exempt | unknown, text}: "4.8:1 AA" (AAA from 7, AA from 4.5, AA large from 3),
 * below its minimum "3.1:1 · below 4.5:1", an exempt pair below it says so, a color form not measured "not measured".
 */
export function designContrastBadge(tok: any, mode: any) {
  const c = tok && tok.contrast && typeof tok.contrast === "object" ? tok.contrast : null;
  if (!c || typeof c.min !== "number") return null;
  const r = c.ratios && typeof c.ratios === "object" && typeof c.ratios[mode] === "number" ? c.ratios[mode] : null;
  if (r === null || !Number.isFinite(r)) return { status: "unknown", text: t("design.sys.unmeasured") };
  const ratio = String(Math.round(r * 100) / 100);
  if (r < c.min) {
    if (c.exempt === "disabled" || c.exempt === "decorative") return { status: "exempt", text: t("design.sys.exempt", { ratio, why: t(`design.sys.why.${c.exempt}`) }) };
    return { status: "fail", text: t("design.sys.fail", { ratio, min: String(c.min) }) };
  }
  const level = r >= 7 ? "AAA" : r >= 4.5 ? "AA" : r >= 3 ? t("design.sys.aaLarge") : "";
  return { status: "pass", text: level ? t("design.sys.pass", { ratio, level }) : `${ratio}:1` };
}
/** A problem's line: "tokens.json color.x: message". */
export const designIssueText = (x: any) => (x && typeof x === "object" ? `${String(x.file || "")}${x.token ? ` ${String(x.token)}` : ""}: ${String(x.message || "")}` : "");

// ---- Edit mode (Stage 4.5d, D211): a person changes a token's value for the chosen mode, sees it in the view, and
// saves (PUT …/design/system; the server is src/design/system-edit.ts). The edit's state (the session's canvas memory,
// app.d/design-system.js): {state: {system, base, raw} (what was read: GET's answer), changes: [{key, type, value}]
// (in order; Undo takes the last), open (the key a field is typing into: its keystrokes change one change), text
// (Map key -> what a field shows, an invalid one too), problems (a refused save's), saving}. A key is "<mode>|<path>".
// The values are DTCG `$value`s as the files hold them (a field's text parsed by designEditValue, in the token's own
// form where it had one: {value, unit}, a list of fonts, a list of layers); the server checks each again.

export const REF = /^\{([A-Za-z0-9_.-]{1,400})\}$/;
export const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
export const own = (o: any, k: any) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
export const designEditKey = (mode: any, path: any) => `${mode}|${path}`;
export const designEditSplit = (key: any) => { const i = String(key).indexOf("|"); return { mode: String(key).slice(0, i), path: String(key).slice(i + 1) }; };
/** The weights the fontWeight list offers. */
export const DESIGN_EDIT_WEIGHTS = Object.freeze([100, 200, 300, 400, 500, 600, 700, 800, 900]);
/** The types a new token can have (Stage 4.6c; src/design/system.ts TOKEN_TYPES). */
export const DESIGN_EDIT_TYPES = Object.freeze(["color", "dimension", "number", "fontFamily", "fontWeight", "duration", "cubicBezier", "shadow", "strokeStyle", "border", "transition", "gradient", "typography"]);
const WEIGHT_NAMES = ["thin", "hairline", "extra-light", "ultra-light", "light", "normal", "regular", "book", "medium", "semi-bold", "demi-bold", "bold", "extra-bold", "ultra-bold", "black", "heavy"];
const EASE_WORDS = ["linear", "ease", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end"];
const FONT_NAME = /^[A-Za-z0-9 _.-]{1,60}$/;
const GENERIC_FONTS = ["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math"];
const NUMBER = new RegExp(`^${NUM}$`);
const DIM_PART = new RegExp(`^(?:${DIM})$`);
const dimText = (x: any) => (typeof x === "string" ? x : typeof x === "number" && Number.isFinite(x) ? String(x) : isObj(x) && typeof x.value === "number" && typeof x.unit === "string" ? `${x.value}${x.unit}` : null);
/** Words split at the spaces outside parentheses (a shadow layer's parts). */
const words = (s: any) => { const out = []; let depth = 0, cur = ""; for (const c of s) { if (c === "(") depth++; else if (c === ")") depth--; if (c === " " && depth === 0) { if (cur) out.push(cur); cur = ""; } else cur += c; } if (cur) out.push(cur); return out; };
/** What a field shows of a `$value` (`fallback`, e.g. the token's CSS, for a form not written here). */
export function designEditText(type: any, v: any, fallback: any): any {
  const none = typeof fallback === "string" ? fallback : "";
  if (typeof v === "string") return v;
  if (typeof v === "number" && Number.isFinite(v)) return String(v);
  switch (type) {
    case "dimension": case "duration": return dimText(v) ?? none;
    case "color": return isObj(v) && typeof v.hex === "string" ? v.hex : none;
    case "fontFamily": return Array.isArray(v) && v.length && v.every((x) => typeof x === "string") ? v.join(", ") : none;
    case "cubicBezier": return Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === "number") ? `cubic-bezier(${v.join(", ")})` : none;
    case "shadow": {
      const layers = (Array.isArray(v) ? v : [v]).map((l) => {
        if (!isObj(l) || typeof l.color !== "string") return null;
        const xs = [l.offsetX, l.offsetY, l.blur, l.spread].map((x) => (x === undefined ? "0" : dimText(x)));
        return xs.some((x) => x === null) ? null : `${l.inset === true ? "inset " : ""}${xs.join(" ")} ${l.color}`;
      });
      return layers.length && layers.every((x) => x !== null) ? layers.join(", ") : none;
    }
    // (Stage 4.6d) the composites as CSS-like text (designEditValue reads it back; a typography's letterSpacing is not
    // in it: designEditValue keeps the old one, its own sub-field edits it)
    case "strokeStyle": return isObj(v) && Array.isArray(v.dashArray) ? "dashed" : none;
    case "border": {
      if (!isObj(v)) return none;
      // (a border's members by name: "style" is a DTCG member here, never an element's style)
      const w: any = memberText("dimension", v.width), st = memberText("strokeStyle", v["style"]), c = memberText("color", v.color);
      return w && c ? [w, st, c].filter(Boolean).join(" ") : none;
    }
    case "transition": {
      const d = isObj(v) ? memberText("duration", v.duration) : "";
      return d ? [d, memberText("cubicBezier", v.timingFunction), memberText("duration", v.delay)].filter(Boolean).join(" ") : none;
    }
    case "gradient": return Array.isArray(v) && v.length && v.every((s) => isObj(s) && typeof s.position === "number" && memberText("color", s.color)) ? v.map((s) => `${memberText("color", s.color)} ${Number((s.position * 100).toFixed(2))}%`).join(", ") : none;
    case "typography": {
      if (!isObj(v)) return none;
      const f = memberText("fontFamily", v.fontFamily), sz = memberText("dimension", v.fontSize), w = memberText("fontWeight", v.fontWeight), lh = memberText("dimension", v.lineHeight);
      return f && sz ? `${w ? `${w} ` : ""}${sz}${lh ? `/${lh}` : ""} ${f}` : none;
    }
  }
  return none;
}
/** A composite member's text ("" for none, or one not written here). */
const memberText = (type: any, x: any) => (x === undefined ? "" : designEditText(type, x, ""));
const STROKE_WORDS = STROKE.split("|");
/** The stroke styles (the strokeStyle list's choices). */
export const DESIGN_EDIT_STROKES = Object.freeze([...STROKE_WORDS]);
/** `fresh`'s keys in the order `old` had them, then the rest in its own order (a composite's file form kept). */
const keepOrder = (old: any, fresh: any) => {
  const out: Record<string, any> = {};
  for (const k of isObj(old) ? Object.keys(old) : []) if (own(fresh, k)) out[k] = fresh[k];
  for (const k of Object.keys(fresh)) if (!own(out, k)) out[k] = fresh[k];
  return out;
};
/**
 * A field's text as a `$value` of `type` ({value}), or null when it is not one: a reference {group.token}, or the
 * type's literal (the narrow forms the view checks; the server's grammar has the last word) — in the form `old` had
 * where it had one (a dimension's {value, unit}, a list of font names or of shadow layers).
 */
export function designEditValue(type: any, text: any, old?: any): any {
  const s = typeof text === "string" ? text.trim() : "";
  if (!s || s.length > 300 || /[\u0000-\u001f\u007f;{}<>\\@!`]/.test(s.replace(/\{[A-Za-z0-9_.-]{1,400}\}/g, "x"))) return null;
  if (REF.test(s)) return { value: s };
  switch (type) {
    case "color": return PATTERNS.color.test(s) && designCssValueOk("color", s) ? { value: s } : null;
    case "dimension": case "duration": {
      if (!PATTERNS[type].test(s)) return null;
      const m = /^(-?[\d.]+)([a-z%]+)$/.exec(s);
      const units = type === "duration" ? /^(?:ms|s)$/ : /^(?:px|rem|em|%)$/;
      if (m && isObj(old) && typeof old.value === "number" && typeof old.unit === "string" && units.test(m[2])) return { value: { value: Number(m[1]), unit: m[2] } };
      return { value: s };
    }
    case "number": return NUMBER.test(s) ? { value: typeof old === "string" ? s : Number(s) } : null;
    case "fontWeight": {
      if (/^\d{1,4}$/.test(s)) { const n = Number(s); return n >= 1 && n <= 1000 ? { value: n } : null; }
      return WEIGHT_NAMES.includes(s) ? { value: s } : null;
    }
    case "fontFamily": {
      const names = s.split(",").map((x) => x.trim().replace(/^(["'])(.*)\1$/, "$2"));
      if (!names.length || names.length > 12 || !names.every((n) => FONT_NAME.test(n))) return null;
      return { value: Array.isArray(old) || (typeof old !== "string" && names.length > 1) ? names : names.join(", ") };
    }
    case "cubicBezier": {
      if (EASE_WORDS.includes(s)) return { value: s };
      const inner = /^cubic-bezier\((.*)\)$/i.exec(s);
      const parts = (inner ? inner[1] : s).split(",").map((x) => x.trim());
      if (parts.length !== 4 || !parts.every((p) => NUMBER.test(p))) return null;
      const n = parts.map(Number);
      return n[0] >= 0 && n[0] <= 1 && n[2] >= 0 && n[2] <= 1 ? { value: n } : null;
    }
    case "shadow": {
      const layers = shadowLayers(s);
      if (!layers || !layers.length || layers.length > 8) return null;
      const out = [];
      for (const l of layers) {
        const w = words(l);
        const inset = w[0] === "inset";
        if (inset) w.shift();
        if (w.length < 3 || w.length > 5) return null;
        const color = w.pop()!;
        if (!REF.test(color) && !(PATTERNS.color.test(color) && designCssValueOk("color", color))) return null;
        if (!w.every((x) => REF.test(x) || DIM_PART.test(x))) return null;
        while (w.length < 4) w.push("0");
        out.push({ color, offsetX: w[0], offsetY: w[1], blur: w[2], spread: w[3], ...(inset ? { inset: true } : {}) });
      }
      return { value: Array.isArray(old) || (!isObj(old) && out.length > 1) ? out : out.length === 1 ? out[0] : out };
    }
    // (Stage 4.6d) the composites from designEditText's CSS-like text, each member read as its own type (a reference too)
    case "strokeStyle": return STROKE_WORDS.includes(s.toLowerCase()) ? { value: s.toLowerCase() } : null;
    case "border": {
      const w = words(s), o = isObj(old) ? old : {};
      if (w.length < 2 || w.length > 3) return null;
      const width: any = designEditValue("dimension", w[0], o.width), color: any = designEditValue("color", w[w.length - 1]), style: any = w.length === 3 ? designEditValue("strokeStyle", w[1]) : null;
      if (!width || !color || (w.length === 3 && !style)) return null;
      return { value: keepOrder(old, { width: width.value, ...(style ? { style: style.value } : {}), color: color.value }) };
    }
    case "transition": {
      const w = words(s), o = isObj(old) ? old : {};
      if (w.length < 1 || w.length > 3) return null;
      const d: any = designEditValue("duration", w[0], o.duration);
      if (!d) return null;
      const out: any = { duration: d.value };
      let rest = w.slice(1);
      // (a reference alone after the duration: a delay when that is what the old value had, else the timing)
      const delayRef = rest.length === 1 && REF.test(rest[0]) && own(o, "delay") && !own(o, "timingFunction");
      const e = rest.length && !delayRef ? designEditValue("cubicBezier", rest[0], o.timingFunction) : null;
      if (e) { out.timingFunction = e.value; rest = rest.slice(1); }
      if (rest.length > 1) return null;
      if (rest.length) { const l = designEditValue("duration", rest[0], o.delay); if (!l) return null; out.delay = l.value; }
      return { value: keepOrder(old, out) };
    }
    case "gradient": {
      if (/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(s)) return PATTERNS.gradient.test(s) && designCssValueOk("gradient", s) ? { value: s } : null;
      const stops = shadowLayers(s); // (split at the commas outside parentheses)
      if (!stops || stops.length < 2 || stops.length > 12) return null;
      const out = [];
      for (const x of stops) {
        const w = words(x);
        const c: any = w.length === 2 ? designEditValue("color", w[0]) : null, m = w.length === 2 ? /^(\d{1,3}(?:\.\d{1,4})?)%$/.exec(w[1]) : null;
        const pos = m ? Number(m[1]) / 100 : w.length === 2 && NUMBER.test(w[1]) ? Number(w[1]) : NaN;
        if (!c || !(pos >= 0 && pos <= 1)) return null;
        out.push({ color: c.value, position: Math.round(pos * 1e6) / 1e6 });
      }
      return { value: out };
    }
    case "typography": {
      const w = words(s), o = isObj(old) ? old : {};
      const sizeLike = (x: any) => { const a = x.split("/")[0]; return REF.test(a) || DIM_PART.test(a); };
      const weight: any = w.length >= 3 && sizeLike(w[1]) && (REF.test(w[0]) || /^\d{1,4}$/.test(w[0]) || WEIGHT_NAMES.includes(w[0])) ? designEditValue("fontWeight", w[0], o.fontWeight) : null;
      const i = weight ? 1 : 0;
      if (w.length < i + 2) return null;
      const [sizeText, lhText = ""] = w[i].split("/");
      const size: any = designEditValue("dimension", sizeText, o.fontSize);
      const lh: any = lhText ? designEditValue("number", lhText, o.lineHeight) || designEditValue("dimension", lhText, o.lineHeight) : null;
      const family: any = designEditValue("fontFamily", w.slice(i + 1).join(" "), o.fontFamily);
      if (!size || !family || (lhText && !lh) || w[i].split("/").length > 2) return null;
      return { value: keepOrder(old, { fontFamily: family.value, fontSize: size.value, ...(weight ? { fontWeight: weight.value } : {}), ...(lh ? { lineHeight: lh.value } : {}), ...(own(o, "letterSpacing") ? { letterSpacing: o.letterSpacing } : {}) }) };
    }
  }
  return null;
}
/**
 * (Stage 4.6d, D215) A composite's sub-fields, as the editor shows them: [part, the part's type, optional?] (lineHeight
 * takes a number or a dimension; a gradient's are its stops' color and position, designEditParts).
 */
export const DESIGN_EDIT_PARTS: any = Object.freeze({
  border: Object.freeze([Object.freeze(["width", "dimension"]), Object.freeze(["style", "strokeStyle", true]), Object.freeze(["color", "color"])]),
  transition: Object.freeze([Object.freeze(["duration", "duration"]), Object.freeze(["timingFunction", "cubicBezier", true]), Object.freeze(["delay", "duration", true])]),
  typography: Object.freeze([Object.freeze(["fontFamily", "fontFamily"]), Object.freeze(["fontSize", "dimension"]), Object.freeze(["fontWeight", "fontWeight", true]), Object.freeze(["lineHeight", "lineHeight", true]), Object.freeze(["letterSpacing", "dimension", true])]),
});
/**
 * The sub-fields of a composite value: [{part, type, optional, text}] (a gradient's: "stops.<i>.color" and
 * "stops.<i>.position", 0–1, per stop), or null for a value edited as one text (a reference, a gradient's CSS text,
 * a type without parts). `stops`: a gradient's stop count to show (its texts' own, after a stop added or removed).
 */
export function designEditParts(type: any, v: any, stops: any) {
  if (typeof v === "string" && REF.test(v)) return null;
  if (type === "gradient") {
    if (typeof v === "string") return null;
    const list = Array.isArray(v) ? v : [];
    const n = Number.isInteger(stops) ? Math.max(2, Math.min(12, stops)) : Math.max(2, Math.min(12, list.length));
    const out = [];
    for (let i = 0; i < n; i++) {
      const s = isObj(list[i]) ? list[i] : {};
      out.push({ part: `stops.${i}.color`, type: "color", optional: false, text: memberText("color", s.color) }, { part: `stops.${i}.position`, type: "position", optional: false, text: typeof s.position === "number" ? String(s.position) : "" });
    }
    return out;
  }
  if (!own(DESIGN_EDIT_PARTS, type)) return null;
  const o = isObj(v) ? v : {};
  return DESIGN_EDIT_PARTS[type].map(([part, t, optional]: any) => ({ part, type: t, optional: !!optional, text: own(o, part) ? memberText(t === "lineHeight" ? "dimension" : t, o[part]) : "" }));
}
/**
 * A composite value from its sub-fields' texts ({part: text}; `old`: the value they started from, whose key order is
 * kept): {value}, or {bad: [the parts that are not one]} (an optional part may be empty: left out).
 */
export function designEditJoin(type: any, texts: any, old: any) {
  const tx = isObj(texts) ? texts : {}, bad = [];
  const read = (t: any, s: any, was?: any) => {
    if (t === "position") { const x = s.trim(); return NUMBER.test(x) && Number(x) >= 0 && Number(x) <= 1 ? { value: Number(x) } : null; }
    if (t === "lineHeight") return designEditValue("number", s, was) || designEditValue("dimension", s, was);
    return designEditValue(t, s, was);
  };
  if (type === "gradient") {
    const n = Object.keys(tx).reduce((m, k) => { const x = /^stops\.(\d{1,2})\./.exec(k); return x ? Math.max(m, Number(x[1]) + 1) : m; }, 0);
    const out = [];
    for (let i = 0; i < n; i++) {
      const c = read("color", String(tx[`stops.${i}.color`] ?? "")), p = read("position", String(tx[`stops.${i}.position`] ?? ""));
      if (!c) bad.push(`stops.${i}.color`);
      if (!p) bad.push(`stops.${i}.position`);
      if (c && p) out.push({ color: c.value, position: p.value });
    }
    if (n < 2 || n > 12) bad.push("stops");
    return bad.length ? { bad } : { value: out };
  }
  if (!own(DESIGN_EDIT_PARTS, type)) return { bad: [""] };
  const o = isObj(old) ? old : {}, got: Record<string, any> = {};
  for (const [part, t, optional] of DESIGN_EDIT_PARTS[type]) {
    const s = String(tx[part] ?? "").trim();
    if (!s) { if (!optional) bad.push(part); continue; }
    const v = read(t, s, o[part]);
    if (v) got[part] = v.value; else bad.push(part);
  }
  return bad.length ? { bad } : { value: keepOrder(old, got) };
}
/** An example value per type (the Add form's placeholder). */
export const DESIGN_EDIT_EXAMPLES: Readonly<Record<string, string>> = Object.freeze({ color: "#1a73e8", dimension: "16px", number: "1.5", fontFamily: "Inter, sans-serif", fontWeight: "600", duration: "200ms", cubicBezier: "cubic-bezier(0.2, 0, 0, 1)", shadow: "0 2px 8px 0 #00000033", strokeStyle: "dashed", border: "1px solid #d0d7de", transition: "200ms ease-out", gradient: "#1a73e8 0%, #7c3aed 100%", typography: "600 16px/1.5 Inter, sans-serif" });
/**
 * A `$value`'s CSS as the system holds it ({css, alias?}): a reference as var(--its-variable) with the alias, a
 * composite's references inside it the same way; "" for a value that does not resolve or is not CSS here.
 */
export function designEditCss(sys: any, type: any, v: any): any {
  const byName = new Map(tokensOf(sys).map((x: any) => [x.name, x]));
  const ref = (s: any) => { const m = REF.exec(s); const to: any = m && byName.get(m[1]); return to ? `var(${to.cssVar})` : null; };
  if (typeof v === "string" && REF.test(v)) { const css = ref(v); return css ? { css, alias: REF.exec(v)![1] } : { css: "" }; }
  const part = (x: any) => (typeof x === "string" && REF.test(x) ? ref(x) : dimText(x));
  // (a composite's member: a reference's var(), or its type's CSS; null when neither)
  const mem = (t: any, x: any) => (typeof x === "string" && REF.test(x) ? ref(x) : designEditCss(sys, t, x).css || null);
  let css = null;
  switch (type) {
    case "color": css = typeof v === "string" ? v : isObj(v) && typeof v.hex === "string" ? v.hex : null; break;
    case "dimension": case "duration": css = dimText(v); break;
    case "number": css = typeof v === "number" || typeof v === "string" ? String(v) : null; break;
    case "fontWeight": css = typeof v === "number" ? String(v) : null; break;
    case "fontFamily": { const n = Array.isArray(v) ? v : typeof v === "string" ? v.split(",").map((x) => x.trim().replace(/^(["'])(.*)\1$/, "$2")) : null; css = n && n.every((x) => typeof x === "string" && FONT_NAME.test(x)) ? n.map((x) => (GENERIC_FONTS.includes(x) ? x : `"${x}"`)).join(", ") : null; break; }
    case "cubicBezier": css = Array.isArray(v) && v.length === 4 ? `cubic-bezier(${v.join(", ")})` : typeof v === "string" ? v : null; break;
    case "shadow": {
      const ls = (Array.isArray(v) ? v : [v]).map((l) => {
        if (!isObj(l)) return null;
        const xs = [l.offsetX, l.offsetY, l.blur, l.spread].map((x) => (x === undefined ? "0" : part(x)));
        const c = typeof l.color === "string" ? (REF.test(l.color) ? ref(l.color) : l.color) : null;
        return xs.some((x) => x === null) || !c ? null : `${l.inset === true ? "inset " : ""}${xs.join(" ")} ${c}`;
      });
      css = ls.length && ls.every((x) => x !== null) ? ls.join(", ") : null;
      break;
    }
    // (Stage 4.6d) the composites, as src/design/system.ts writes them (each member its type's CSS or a reference's var())
    case "strokeStyle": css = typeof v === "string" && STROKE_WORDS.includes(v) ? v : isObj(v) && Array.isArray(v.dashArray) ? "dashed" : null; break;
    case "border": {
      const st = isObj(v) ? (v["style"] === undefined ? "solid" : mem("strokeStyle", v["style"])) : null;
      const w: any = isObj(v) ? mem("dimension", v.width) : null, c = isObj(v) ? mem("color", v.color) : null;
      css = w && st && c ? `${w} ${st} ${c}` : null;
      break;
    }
    case "transition": {
      const d = isObj(v) ? mem("duration", v.duration) : null, e = isObj(v) ? (v.timingFunction === undefined ? "ease" : mem("cubicBezier", v.timingFunction)) : null, l = isObj(v) && v.delay !== undefined ? mem("duration", v.delay) : "";
      css = d && e && l !== null ? `${d} ${e}${l ? ` ${l}` : ""}` : null;
      break;
    }
    case "gradient": {
      if (typeof v === "string") { css = v; break; }
      const st = Array.isArray(v) ? v.map((s) => { const c = isObj(s) ? mem("color", s.color) : null; return c && typeof s.position === "number" ? `${c} ${Number((s.position * 100).toFixed(2))}%` : null; }) : [];
      css = st.length >= 2 && st.every(Boolean) ? `linear-gradient(to right, ${st.join(", ")})` : null;
      break;
    }
    case "typography": {
      if (!isObj(v)) break;
      const f = mem("fontFamily", v.fontFamily), s = mem("dimension", v.fontSize), w = v.fontWeight === undefined ? "" : mem("fontWeight", v.fontWeight), lh = v.lineHeight === undefined ? "" : mem("dimension", v.lineHeight);
      css = f && s && w !== null && lh !== null ? `${w ? `${w} ` : ""}${s}${lh ? `/${lh}` : ""} ${f}` : null;
      break;
    }
  }
  // (a weight's name: the number the server compiles it to)
  if (type === "fontWeight" && css === null && typeof v === "string") { const w = { thin: 100, hairline: 100, "extra-light": 200, "ultra-light": 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500, "semi-bold": 600, "demi-bold": 600, bold: 700, "extra-bold": 800, "ultra-bold": 800, black: 900, heavy: 900 }[v]; css = w ? String(w) : null; }
  return { css: css || "" };
}

export function install(r: any): void {
  root = r;
  const api = root.PiaynLib;
  Object.assign(api, { DESIGN_SYSTEM_ROW, DESIGN_SYSTEM_PAINT, designCssValueOk, designBarWidth, designSystemSheet, designSystemOption });
  Object.assign(api, { DESIGN_SYSTEM_SECTIONS, designSystemGroups, designSystemModes, designSystemMode, designResolve,
    designTokenValue, designContrastBadge, designIssueText, DESIGN_EDIT_WEIGHTS, designEditKey, designEditSplit,
    designEditText, designEditValue, designEditCss, DESIGN_EDIT_TYPES, DESIGN_EDIT_PARTS, DESIGN_EDIT_EXAMPLES,
    DESIGN_EDIT_STROKES, designEditParts, designEditJoin });
}
