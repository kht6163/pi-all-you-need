// (Stage 8.8w2, D432) What the first screen takes of design-system.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of design-system.ts (a chunk takes a module whole); design-system.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerErrors } from "./core-errors";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

/** The picker's value of the "Design system" row (never a design id: those are h-<name> / a-<name>). */
export const DESIGN_SYSTEM_ROW = "@system";
export const tokensOf = (sys: any) => (sys && Array.isArray(sys.tokens) ? sys.tokens.filter((x: any) => x && typeof x === "object" && typeof x.type === "string" && x.modes && typeof x.modes === "object") : []);

// ---- the client's check of a value before it goes into the sheet: a strict pattern per type (src/design/system.ts
// has the server's; these are narrower where the view needs less).
export const NUM = String.raw`-?(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})`;
export const DIM = `${NUM}(?:px|rem|em|%|vh|vw|vmin|vmax|ch|ex|pt|cqw|cqh)?`;
export const COLOR = String.raw`#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([A-Za-z0-9 .,%/+-]{1,120}\)|[a-zA-Z]{3,25}`;
export const FONT = String.raw`"[A-Za-z0-9 _.-]{1,60}"|[a-z][a-z-]{1,19}`;
export const PATTERNS: any = {
  color: new RegExp(`^(?:${COLOR})$`),
  dimension: new RegExp(`^(?:${DIM})$`),
  number: new RegExp(`^${NUM}$`),
  fontWeight: /^(?:[1-9]\d{0,2}|1000)$/,
  fontFamily: new RegExp(`^(?:${FONT})(?:, (?:${FONT})){0,11}$`),
  duration: /^(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})(?:ms|s)$/,
  cubicBezier: /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|cubic-bezier\(-?[\d.]{1,12}, -?[\d.]{1,12}, -?[\d.]{1,12}, -?[\d.]{1,12}\))$/,
};
const SHADOW_LAYER = new RegExp(`^(?:inset )?(?:${DIM}) (?:${DIM}) (?:${DIM}) (?:${DIM}) (.{1,140})$`);
/** The layers of a shadow (split at the commas outside parentheses); null when the parentheses do not pair. */
export function shadowLayers(s: any) {
  const out = [];
  let depth = 0, from = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "(") depth++;
    else if (c === ")") { depth--; if (depth < 0) return null; }
    else if (c === "," && depth === 0) { out.push(s.slice(from, i).trim()); from = i + 1; }
  }
  if (depth !== 0) return null;
  out.push(s.slice(from).trim());
  return out;
}
/**
 * Whether `css` may go into the view's sheet as the value of a `type` token's property: a string of at most 300
 * characters with no character or construct that could end the declaration or load anything (control characters,
 * ; { } < > \ @ !, a comment, url( and the like, a quote outside a font name), matching the type's pattern.
 */
export function designCssValueOk(type: any, css: any) {
  if (typeof css !== "string" || css.length === 0 || css.length > 300) return false;
  if (/[\u0000-\u001f\u007f-\u009f;{}<>\\@!`]/.test(css) || css.includes("/*") || css.includes("*/")) return false;
  if (/(?:url|image|image-set|cross-fade|element|paint|expression|src|attr|env|var)\s*\(/i.test(css)) return false;
  if (type !== "fontFamily" && type !== "typography" && /["']/.test(css)) return false;
  if (type === "shadow") {
    const layers = shadowLayers(css);
    if (!layers || !layers.length || layers.length > 8) return false;
    return layers.every((l) => { const m = SHADOW_LAYER.exec(l); return !!m && PATTERNS.color.test(m[1]); });
  }
  return Object.prototype.hasOwnProperty.call(PATTERNS, type) && PATTERNS[type].test(css);
}
/** A dimension the Spacing bar can draw: px or rem from 0 (to 4000px / 250rem); "" otherwise (the value only). */
export function designBarWidth(css: any) {
  const m = typeof css === "string" ? /^(\d{1,4}(?:\.\d{1,4})?|\.\d{1,4})(px|rem)$/.exec(css) : null;
  if (!m) return css === "0" ? "0px" : "";
  const n = Number(m[1]);
  return n <= (m[2] === "px" ? 4000 : 250) ? css : "";
}
/** The kinds of drawn sample: the one property each sets and the token type it takes. */
export const DESIGN_SYSTEM_PAINT: any = Object.freeze({
  swatch: Object.freeze({ prop: "background-color", type: "color" }),
  family: Object.freeze({ prop: "font-family", type: "fontFamily" }),
  weight: Object.freeze({ prop: "font-weight", type: "fontWeight" }),
  bar: Object.freeze({ prop: "width", type: "dimension" }),
  shadow: Object.freeze({ prop: "box-shadow", type: "shadow" }),
  // (Stage 4.6d) the composites' samples
  gradient: Object.freeze({ prop: "background-image", type: "gradient" }),
  font: Object.freeze({ prop: "font", type: "typography" }),
  border: Object.freeze({ prop: "border", type: "border" }),
  stroke: Object.freeze({ prop: "border-style", type: "strokeStyle" }),
});
/**
 * The view's stylesheet text for `rows` [{i (an integer 0–9999), kind (a DESIGN_SYSTEM_PAINT key), css}]: one rule
 * per row, `.dss-p[data-dss-i="<i>"]{<the kind's property>:<css>}` (a bar: min(100%, css)); a row whose index, kind
 * or value does not pass (designCssValueOk, designBarWidth) is left out.
 */
export function designSystemSheet(rows: any) {
  const out = [];
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !Number.isInteger(r.i) || r.i < 0 || r.i > 9999 || !Object.prototype.hasOwnProperty.call(DESIGN_SYSTEM_PAINT, r.kind)) continue;
    const p = DESIGN_SYSTEM_PAINT[r.kind];
    if (!designCssValueOk(p.type, r.css)) continue;
    let value = r.css;
    if (r.kind === "bar") { const w = designBarWidth(r.css); if (!w) continue; value = `min(100%, ${w})`; }
    out.push(`.dss-p[data-dss-i="${r.i}"]{${p.prop}:${value}}`);
  }
  return out.join("\n");
}
/** The picker's "Design system" row (first, then a line before the designs). */
export const designSystemOption = (sys: any) => ({ value: DESIGN_SYSTEM_ROW, label: t("design.sys.row"), hint: t("design.sys.rowHint", { count: tokensOf(sys).length }), icon: "sparkle" });

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerErrors({ bad_system_edit: "design.sys.err.bad", system_changed: "design.sys.err.changed", system_invalid: "design.sys.err.invalid", system_unwritable: "design.sys.err.unwritable", system_write_failed: "design.sys.err.writeFailed", system_token_in_use: "design.sys.err.inUse" });
}

/** (Stage 8.8w2) index.ts's install: the registrations (design-system.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
