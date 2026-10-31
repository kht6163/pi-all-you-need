"use strict";
// The design canvas's System view, the pure part (Stage 4.2d, D201; after pi-pocket (MIT) 0.27.0's System view, a
// smaller read-only one): the project's design system (GET /api/sessions/<id>/design/system, src/design/system.ts
// loadSystem) grouped into the view's sections, a token's value in a mode (its alias, "same as default", the value with
// every var() resolved), the contrast badge, the problems' lines, and the stylesheet text that draws the swatches,
// samples, bars and shadows. Token values come checked by the server (a closed grammar per type), but the client
// checks each again (designCssValueOk: a strict pattern per type) before it goes into the sheet, only as the value of one
// fixed property in a rule whose selector is built from an integer; anything else is left out (text only).
// public/app.d/design-system.js draws the view.
(function (root) {
  const api = root.PiaynLib;
  const t = (key, params) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

  /** The picker's value of the "Design system" row (never a design id: those are h-<name> / a-<name>). */
  const DESIGN_SYSTEM_ROW = "@system";
  /** The view's token sections, in order, and the types each shows. */
  const DESIGN_SYSTEM_SECTIONS = Object.freeze([
    Object.freeze({ key: "colors", types: Object.freeze(["color"]) }),
    Object.freeze({ key: "type", types: Object.freeze(["fontFamily", "fontWeight"]) }),
    Object.freeze({ key: "space", types: Object.freeze(["dimension", "number"]) }),
    Object.freeze({ key: "shadows", types: Object.freeze(["shadow"]) }),
    Object.freeze({ key: "motion", types: Object.freeze(["duration", "cubicBezier"]) }),
  ]);
  const tokensOf = (sys) => (sys && Array.isArray(sys.tokens) ? sys.tokens.filter((x) => x && typeof x === "object" && typeof x.type === "string" && x.modes && typeof x.modes === "object") : []);
  /** The sections with their tokens (in the system's order): [{key, tokens}], every section (an empty one too). */
  function designSystemGroups(sys) {
    const list = tokensOf(sys);
    return DESIGN_SYSTEM_SECTIONS.map((s) => ({ key: s.key, tokens: list.filter((x) => s.types.includes(x.type)) }));
  }
  /** The system's modes ("default" first); a mode not in it: "default". */
  const designSystemModes = (sys) => (sys && Array.isArray(sys.modes) && sys.modes.length ? sys.modes.filter((m) => typeof m === "string") : ["default"]);
  const designSystemMode = (sys, mode) => (designSystemModes(sys).includes(mode) ? mode : "default");
  /** The token's own value in `mode` ({css, alias?, rgba?}), the default's when the mode has none. */
  const modeOf = (tok, mode) => (tok && tok.modes && tok.modes[mode] && typeof tok.modes[mode].css === "string" ? tok.modes[mode] : tok && tok.modes && tok.modes.default && typeof tok.modes.default.css === "string" ? tok.modes.default : null);
  const VAR = /var\((--[A-Za-z0-9_-]{1,400})\)/g;
  /**
   * The token's CSS in `mode` with every var(--x) put in by the value of the token whose variable is --x (in the same
   * mode), at most 32 deep; "" when a reference does not resolve.
   */
  function designResolve(sys, tok, mode) {
    const byVar = new Map(tokensOf(sys).map((x) => [x.cssVar, x]));
    const go = (x, depth) => {
      const v = modeOf(x, mode);
      if (!v || depth > 32) return "";
      let bad = false;
      const out = v.css.replace(VAR, (_, name) => {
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
  function designTokenValue(sys, tok, mode) {
    const m = designSystemMode(sys, mode);
    const v = modeOf(tok, m) || { css: "" };
    const resolved = designResolve(sys, tok, m);
    const same = m !== "default" && resolved !== "" && resolved === designResolve(sys, tok, "default");
    return { css: v.css, alias: typeof v.alias === "string" ? v.alias : "", resolved, same };
  }

  // ---- the client's check of a value before it goes into the sheet: a strict pattern per type (src/design/system.ts
  // has the server's; these are narrower where the view needs less).
  const NUM = String.raw`-?(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})`;
  const DIM = `${NUM}(?:px|rem|em|%|vh|vw|vmin|vmax|ch|ex|pt|cqw|cqh)?`;
  const COLOR = String.raw`#(?:[0-9a-fA-F]{3,4}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})|(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([A-Za-z0-9 .,%/+-]{1,120}\)|[a-zA-Z]{3,25}`;
  const FONT = String.raw`"[A-Za-z0-9 _.-]{1,60}"|[a-z][a-z-]{1,19}`;
  const PATTERNS = {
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
  function shadowLayers(s) {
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
  function designCssValueOk(type, css) {
    if (typeof css !== "string" || css.length === 0 || css.length > 300) return false;
    if (/[\u0000-\u001f\u007f-\u009f;{}<>\\@!`]/.test(css) || css.includes("/*") || css.includes("*/")) return false;
    if (/(?:url|image|image-set|cross-fade|element|paint|expression|src|attr|env|var)\s*\(/i.test(css)) return false;
    if (type !== "fontFamily" && /["']/.test(css)) return false;
    if (type === "shadow") {
      const layers = shadowLayers(css);
      if (!layers || !layers.length || layers.length > 8) return false;
      return layers.every((l) => { const m = SHADOW_LAYER.exec(l); return !!m && PATTERNS.color.test(m[1]); });
    }
    return Object.prototype.hasOwnProperty.call(PATTERNS, type) && PATTERNS[type].test(css);
  }
  /** A dimension the Spacing bar can draw: px or rem from 0 (to 4000px / 250rem); "" otherwise (the value only). */
  function designBarWidth(css) {
    const m = typeof css === "string" ? /^(\d{1,4}(?:\.\d{1,4})?|\.\d{1,4})(px|rem)$/.exec(css) : null;
    if (!m) return css === "0" ? "0px" : "";
    const n = Number(m[1]);
    return n <= (m[2] === "px" ? 4000 : 250) ? css : "";
  }
  /** The kinds of drawn sample: the one property each sets and the token type it takes. */
  const DESIGN_SYSTEM_PAINT = Object.freeze({
    swatch: Object.freeze({ prop: "background-color", type: "color" }),
    family: Object.freeze({ prop: "font-family", type: "fontFamily" }),
    weight: Object.freeze({ prop: "font-weight", type: "fontWeight" }),
    bar: Object.freeze({ prop: "width", type: "dimension" }),
    shadow: Object.freeze({ prop: "box-shadow", type: "shadow" }),
  });
  /**
   * The view's stylesheet text for `rows` [{i (an integer 0–9999), kind (a DESIGN_SYSTEM_PAINT key), css}]: one rule
   * per row, `.dss-p[data-dss-i="<i>"]{<the kind's property>:<css>}` (a bar: min(100%, css)); a row whose index, kind
   * or value does not pass (designCssValueOk, designBarWidth) is left out.
   */
  function designSystemSheet(rows) {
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

  /**
   * A color token's contrast badge in `mode` (its $extensions contrast pair, ratios measured by the server): null without
   * a pair; else {status: pass | fail | exempt | unknown, text}: "4.8:1 AA" (AAA from 7, AA from 4.5, AA large from 3),
   * below its minimum "3.1:1 · below 4.5:1", an exempt pair below it says so, a color form not measured "not measured".
   */
  function designContrastBadge(tok, mode) {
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
  const designIssueText = (x) => (x && typeof x === "object" ? `${String(x.file || "")}${x.token ? ` ${String(x.token)}` : ""}: ${String(x.message || "")}` : "");
  /** The picker's "Design system" row (first, then a line before the designs). */
  const designSystemOption = (sys) => ({ value: DESIGN_SYSTEM_ROW, label: t("design.sys.row"), hint: t("design.sys.rowHint", { count: tokensOf(sys).length }), icon: "sparkle" });

  Object.assign(api, {
    DESIGN_SYSTEM_ROW, DESIGN_SYSTEM_SECTIONS, DESIGN_SYSTEM_PAINT, designSystemGroups, designSystemModes, designSystemMode, designResolve, designTokenValue,
    designCssValueOk, designBarWidth, designSystemSheet, designContrastBadge, designIssueText, designSystemOption,
  });
})(typeof window !== "undefined" ? window : globalThis);
