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
export function install(root: any): void {
  const api = root.PiaynLib;
  const t = (key: any, params?: any) => (root.PiaynI18n ? root.PiaynI18n.t(key, params) : key);

  /** The picker's value of the "Design system" row (never a design id: those are h-<name> / a-<name>). */
  const DESIGN_SYSTEM_ROW = "@system";
  /** The view's token sections, in order, and the types each shows (Stage 4.6d: the composites with their kin, and Borders). */
  const DESIGN_SYSTEM_SECTIONS = Object.freeze([
    Object.freeze({ key: "colors", types: Object.freeze(["color", "gradient"]) }),
    Object.freeze({ key: "type", types: Object.freeze(["fontFamily", "fontWeight", "typography"]) }),
    Object.freeze({ key: "space", types: Object.freeze(["dimension", "number"]) }),
    Object.freeze({ key: "borders", types: Object.freeze(["border", "strokeStyle"]) }),
    Object.freeze({ key: "shadows", types: Object.freeze(["shadow"]) }),
    Object.freeze({ key: "motion", types: Object.freeze(["duration", "cubicBezier", "transition"]) }),
  ]);
  const tokensOf = (sys: any) => (sys && Array.isArray(sys.tokens) ? sys.tokens.filter((x: any) => x && typeof x === "object" && typeof x.type === "string" && x.modes && typeof x.modes === "object") : []);
  /** The sections with their tokens (in the system's order): [{key, tokens}], every section (an empty one too). */
  function designSystemGroups(sys: any) {
    const list = tokensOf(sys);
    return DESIGN_SYSTEM_SECTIONS.map((s) => ({ key: s.key, tokens: list.filter((x: any) => s.types.includes(x.type)) }));
  }
  /** The system's modes ("default" first); a mode not in it: "default". */
  const designSystemModes = (sys: any) => (sys && Array.isArray(sys.modes) && sys.modes.length ? sys.modes.filter((m: any) => typeof m === "string") : ["default"]);
  const designSystemMode = (sys: any, mode: any) => (designSystemModes(sys).includes(mode) ? mode : "default");
  /** The token's own value in `mode` ({css, alias?, rgba?}), the default's when the mode has none. */
  const modeOf = (tok: any, mode: any) => (tok && tok.modes && tok.modes[mode] && typeof tok.modes[mode].css === "string" ? tok.modes[mode] : tok && tok.modes && tok.modes.default && typeof tok.modes.default.css === "string" ? tok.modes.default : null);
  const VAR = /var\((--[A-Za-z0-9_-]{1,400})\)/g;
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
  function designResolve(sys: any, tok: any, mode: any) {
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
  function designTokenValue(sys: any, tok: any, mode: any) {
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
  const PATTERNS: any = {
    color: new RegExp(`^(?:${COLOR})$`),
    dimension: new RegExp(`^(?:${DIM})$`),
    number: new RegExp(`^${NUM}$`),
    fontWeight: /^(?:[1-9]\d{0,2}|1000)$/,
    fontFamily: new RegExp(`^(?:${FONT})(?:, (?:${FONT})){0,11}$`),
    duration: /^(?:\d{1,6}(?:\.\d{1,6})?|\.\d{1,6})(?:ms|s)$/,
    cubicBezier: /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|cubic-bezier\(-?[\d.]{1,12}, -?[\d.]{1,12}, -?[\d.]{1,12}, -?[\d.]{1,12}\))$/,
  };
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
  const SHADOW_LAYER = new RegExp(`^(?:inset )?(?:${DIM}) (?:${DIM}) (?:${DIM}) (?:${DIM}) (.{1,140})$`);
  /** The layers of a shadow (split at the commas outside parentheses); null when the parentheses do not pair. */
  function shadowLayers(s: any) {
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
  function designCssValueOk(type: any, css: any) {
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
  function designBarWidth(css: any) {
    const m = typeof css === "string" ? /^(\d{1,4}(?:\.\d{1,4})?|\.\d{1,4})(px|rem)$/.exec(css) : null;
    if (!m) return css === "0" ? "0px" : "";
    const n = Number(m[1]);
    return n <= (m[2] === "px" ? 4000 : 250) ? css : "";
  }
  /** The kinds of drawn sample: the one property each sets and the token type it takes. */
  const DESIGN_SYSTEM_PAINT: any = Object.freeze({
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
  function designSystemSheet(rows: any) {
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
  function designContrastBadge(tok: any, mode: any) {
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
  const designIssueText = (x: any) => (x && typeof x === "object" ? `${String(x.file || "")}${x.token ? ` ${String(x.token)}` : ""}: ${String(x.message || "")}` : "");
  /** The picker's "Design system" row (first, then a line before the designs). */
  const designSystemOption = (sys: any) => ({ value: DESIGN_SYSTEM_ROW, label: t("design.sys.row"), hint: t("design.sys.rowHint", { count: tokensOf(sys).length }), icon: "sparkle" });

  // ---- Edit mode (Stage 4.5d, D211): a person changes a token's value for the chosen mode, sees it in the view, and
  // saves (PUT …/design/system; the server is src/design/system-edit.ts). The edit's state (the session's canvas memory,
  // app.d/design-system.js): {state: {system, base, raw} (what was read: GET's answer), changes: [{key, type, value}]
  // (in order; Undo takes the last), open (the key a field is typing into: its keystrokes change one change), text
  // (Map key -> what a field shows, an invalid one too), problems (a refused save's), saving}. A key is "<mode>|<path>".
  // The values are DTCG `$value`s as the files hold them (a field's text parsed by designEditValue, in the token's own
  // form where it had one: {value, unit}, a list of fonts, a list of layers); the server checks each again.
  api.registerErrors({ bad_system_edit: "design.sys.err.bad", system_changed: "design.sys.err.changed", system_invalid: "design.sys.err.invalid", system_unwritable: "design.sys.err.unwritable", system_write_failed: "design.sys.err.writeFailed", system_token_in_use: "design.sys.err.inUse" });
  const REF = /^\{([A-Za-z0-9_.-]{1,400})\}$/;
  const isObj = (v: any) => !!v && typeof v === "object" && !Array.isArray(v);
  const own = (o: any, k: any) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
  const designEditKey = (mode: any, path: any) => `${mode}|${path}`;
  const designEditSplit = (key: any) => { const i = String(key).indexOf("|"); return { mode: String(key).slice(0, i), path: String(key).slice(i + 1) }; };
  /** The weights the fontWeight list offers. */
  const DESIGN_EDIT_WEIGHTS = Object.freeze([100, 200, 300, 400, 500, 600, 700, 800, 900]);
  /** The types a new token can have (Stage 4.6c; src/design/system.ts TOKEN_TYPES). */
  const DESIGN_EDIT_TYPES = Object.freeze(["color", "dimension", "number", "fontFamily", "fontWeight", "duration", "cubicBezier", "shadow", "strokeStyle", "border", "transition", "gradient", "typography"]);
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
  function designEditText(type: any, v: any, fallback: any): any {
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
  const DESIGN_EDIT_STROKES = Object.freeze([...STROKE_WORDS]);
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
  function designEditValue(type: any, text: any, old?: any): any {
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
  const DESIGN_EDIT_PARTS: any = Object.freeze({
    border: Object.freeze([Object.freeze(["width", "dimension"]), Object.freeze(["style", "strokeStyle", true]), Object.freeze(["color", "color"])]),
    transition: Object.freeze([Object.freeze(["duration", "duration"]), Object.freeze(["timingFunction", "cubicBezier", true]), Object.freeze(["delay", "duration", true])]),
    typography: Object.freeze([Object.freeze(["fontFamily", "fontFamily"]), Object.freeze(["fontSize", "dimension"]), Object.freeze(["fontWeight", "fontWeight", true]), Object.freeze(["lineHeight", "lineHeight", true]), Object.freeze(["letterSpacing", "dimension", true])]),
  });
  /**
   * The sub-fields of a composite value: [{part, type, optional, text}] (a gradient's: "stops.<i>.color" and
   * "stops.<i>.position", 0–1, per stop), or null for a value edited as one text (a reference, a gradient's CSS text,
   * a type without parts). `stops`: a gradient's stop count to show (its texts' own, after a stop added or removed).
   */
  function designEditParts(type: any, v: any, stops: any) {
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
  function designEditJoin(type: any, texts: any, old: any) {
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
  const DESIGN_EDIT_EXAMPLES = Object.freeze({ color: "#1a73e8", dimension: "16px", number: "1.5", fontFamily: "Inter, sans-serif", fontWeight: "600", duration: "200ms", cubicBezier: "cubic-bezier(0.2, 0, 0, 1)", shadow: "0 2px 8px 0 #00000033", strokeStyle: "dashed", border: "1px solid #d0d7de", transition: "200ms ease-out", gradient: "#1a73e8 0%, #7c3aed 100%", typography: "600 16px/1.5 Inter, sans-serif" });
  /**
   * A `$value`'s CSS as the system holds it ({css, alias?}): a reference as var(--its-variable) with the alias, a
   * composite's references inside it the same way; "" for a value that does not resolve or is not CSS here.
   */
  function designEditCss(sys: any, type: any, v: any): any {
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
  function designEditPlan(ed: any) {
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
  function designEditValueOf(ed: any, key: any) {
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
  function designEditPut(ed: any, key: any, type: any, value: any) {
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
  function designEditTidy(ed: any) {
    const p = designEditPlan(ed);
    for (const set of [ed.text, ed.bad]) if (set) for (const k of [...set.keys()]) if (!p.toks.has(designEditSplit(keyOf(k)).path)) set.delete(k);
    return ed;
  }
  /** Undo: the last action goes (a value's field shows the value before it); a value's key, or null for an op. */
  function designEditUndo(ed: any) {
    const c = ed.changes.pop();
    ed.open = null;
    ed.problems = [];
    if (c && typeof c.key === "string" && !c.op) { forgetKey(ed, c.key); return c.key; }
    designEditTidy(ed);
    return null;
  }
  /** A token's changes in a mode and its ops (an added token: everything about it), all gone. */
  function designEditRevert(ed: any, key: any) {
    const id = designEditSplit(key).path, added = ADDED_ID.test(id);
    ed.changes = ed.changes.filter((c: any) => (c.op ? c.id !== id : c.key !== key && !(added && designEditSplit(c.key).path === id)));
    forgetKey(ed, key);
    ed.open = null;
    ed.problems = [];
    designEditTidy(ed);
    return ed;
  }
  /** A new token (Stage 4.6c): its id ("+<n>"); `values` {default: value, <mode>?: value}. */
  function designEditAdd(ed: any, path: any, type: any, values: any) {
    ed.next = (Number.isInteger(ed.next) ? ed.next : 0) + 1;
    const id = `+${ed.next}`;
    ed.changes.push({ op: "add", id, path, type, values: { ...values } });
    ed.open = null;
    ed.problems = [];
    return id;
  }
  /** A token removed or renamed (Stage 4.6c). */
  function designEditOp(ed: any, op: any, id: any, to: any) {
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
  function designEditList(ed: any) {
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
  function designEditOps(ed: any) {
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
  const designEditCount = (ed: any) => designEditList(ed).length + designEditOps(ed).length;
  /** A token name as typed (segments of letters, digits, _ and - joined by ".", at most 13, 400 characters), or null. */
  function designEditName(s: any) {
    const n = typeof s === "string" ? s.trim() : "";
    const segs = n.split(".");
    return n && n.length <= 400 && segs.length <= 13 && segs.every((x) => /^[A-Za-z0-9_-]{1,64}$/.test(x)) ? n : null;
  }
  /**
   * Why `name` cannot be a token of `sys` (the view's system, its removed tokens free): {why: "taken" | "group" |
   * "under", token?}, or null when it can (`id`: the token being renamed).
   */
  function designEditNameTaken(sys: any, name: any, id: any) {
    for (const x of tokensOf(sys)) {
      if (x.removed || (id !== undefined && (x.id || x.name) === id)) continue;
      if (x.name === name) return { why: "taken" };
      if (x.name.startsWith(`${name}.`)) return { why: "group" };
      if (name.startsWith(`${x.name}.`)) return { why: "under", token: x.name };
    }
    return null;
  }
  /** The tokens of `sys` (the view's) that refer to `name`: an alias, a reference in a composite, a contrast pair. */
  function designEditUsers(sys: any, name: any) {
    const list = tokensOf(sys), target = list.find((x: any) => x.name === name && !x.removed);
    if (!target) return [];
    const needle = `var(${target.cssVar})`;
    return list.filter((x: any) => x !== target && !x.removed && (Object.values(x.modes).some((v: any) => v && (v.alias === name || (typeof v.css === "string" && v.css.includes(needle)))) || (x.contrast && x.contrast.on === name))).map((x: any) => x.name);
  }
  // ---- contrast, as src/design/system.ts measures it (sRGB: hex, rgb(), hsl(), a few names; others not measured)
  const NAMED: Record<string, any> = { black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0], red: [255, 0, 0, 1], green: [0, 128, 0, 1], blue: [0, 0, 255, 1], gray: [128, 128, 128, 1], grey: [128, 128, 128, 1] };
  /** An sRGB color's [r, g, b (0–255), a (0–1)], or null. */
  function designParseColor(s: any) {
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
  function designContrast(fg: any, bg: any) {
    const x = designParseColor(fg), y = designParseColor(bg);
    if (!x || !y) return null;
    const a = x[3];
    const over = [0, 1, 2].map((i) => x[i] * a + y[i] * (1 - a));
    const [p, q] = [lum(over), lum(y)];
    return Math.round(((Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05)) * 100) / 100;
  }
  /** A CSS color as the native color input takes it (#rrggbb, its alpha dropped), or "" for one not measured here. */
  function designColorHex(css: any) {
    const c = designParseColor(css);
    return c ? `#${c.slice(0, 3).map((x: any) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}` : "";
  }
  /**
   * The system as the edits make it, for the view (a new object; `sys` unchanged): each edited token's value in its
   * mode, an edit of the default in the modes whose file has none of their own, every contrast pair measured again.
   * No edits: `sys` itself.
   */
  function designEditPreview(sys: any, ed: any) {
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
  function designEditRebase(ed: any, state: any) {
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
  function designResyncEmpty(read: any, plan: any) {
    const files = read ? Number(read.files) || 0 : 0;
    const figs = read && Array.isArray(read.figs) ? read.figs.filter((f: any) => f && typeof f.line === "string").length : 0;
    if (!files && !figs) return "none";
    return plan && plan.scanned === 0 ? "noTokens" : null;
  }

  Object.assign(api, {
    designResyncEmpty,
    DESIGN_SYSTEM_ROW, DESIGN_SYSTEM_SECTIONS, DESIGN_SYSTEM_PAINT, designSystemGroups, designSystemModes, designSystemMode, designResolve, designTokenValue,
    designCssValueOk, designBarWidth, designSystemSheet, designContrastBadge, designIssueText, designSystemOption,
    DESIGN_EDIT_WEIGHTS, designEditKey, designEditSplit, designEditText, designEditValue, designEditCss, designEditValueOf, designEditPut,
    designEditUndo, designEditRevert, designEditList, designParseColor, designContrast, designColorHex, designEditPreview, designEditRebase,
    DESIGN_EDIT_TYPES, designEditPlan, designEditTidy, designEditAdd, designEditOp, designEditOps, designEditCount, designEditName, designEditNameTaken, designEditUsers,
    DESIGN_EDIT_PARTS, DESIGN_EDIT_EXAMPLES, DESIGN_EDIT_STROKES, designEditParts, designEditJoin,
  });
}
