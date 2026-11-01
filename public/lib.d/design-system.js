"use strict";
// The design canvas's System view, the pure part (Stage 4.2d, D201; after pi-pocket (MIT) 0.27.0's System view, a
// smaller read-only one): the project's design system (GET /api/sessions/<id>/design/system, src/design/system.ts
// loadSystem) grouped into the view's sections, a token's value in a mode (its alias, "same as default", the value with
// every var() resolved), the contrast badge, the problems' lines, and the stylesheet text that draws the swatches,
// samples, bars and shadows. Token values come checked by the server (a closed grammar per type), but the client
// checks each again (designCssValueOk: a strict pattern per type) before it goes into the sheet, only as the value of one
// fixed property in a rule whose selector is built from an integer; anything else is left out (text only).
// Stage 4.5d (D211): the Edit mode's pure part (designEdit*: a field's text and value, the edit's changes, the system
// they make for the view, contrast measured again, the edits a save sends). public/app.d/design-system.js draws the view.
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
  // (a system's tokens by variable, made once per system object: the view resolves every token, and Stage 4.5d's edits
  // resolve them again at each keystroke; a system object is never changed once made)
  const byVarCache = new WeakMap();
  const byVarOf = (sys) => {
    if (!sys || typeof sys !== "object") return new Map();
    let m = byVarCache.get(sys);
    if (!m) { m = new Map(tokensOf(sys).map((x) => [x.cssVar, x])); byVarCache.set(sys, m); }
    return m;
  };
  /**
   * The token's CSS in `mode` with every var(--x) put in by the value of the token whose variable is --x (in the same
   * mode), at most 32 deep; "" when a reference does not resolve.
   */
  function designResolve(sys, tok, mode) {
    const byVar = byVarOf(sys);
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

  // ---- Edit mode (Stage 4.5d, D211): a person changes a token's value for the chosen mode, sees it in the view, and
  // saves (PUT …/design/system; the server is src/design/system-edit.ts). The edit's state (the session's canvas memory,
  // app.d/design-system.js): {state: {system, base, raw} (what was read: GET's answer), changes: [{key, type, value}]
  // (in order; Undo takes the last), open (the key a field is typing into: its keystrokes change one change), text
  // (Map key -> what a field shows, an invalid one too), problems (a refused save's), saving}. A key is "<mode>|<path>".
  // The values are DTCG `$value`s as the files hold them (a field's text parsed by designEditValue, in the token's own
  // form where it had one: {value, unit}, a list of fonts, a list of layers); the server checks each again.
  api.registerErrors({ bad_system_edit: "design.sys.err.bad", system_changed: "design.sys.err.changed", system_invalid: "design.sys.err.invalid", system_unwritable: "design.sys.err.unwritable", system_write_failed: "design.sys.err.writeFailed" });
  const REF = /^\{([A-Za-z0-9_.-]{1,400})\}$/;
  const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
  const own = (o, k) => isObj(o) && Object.prototype.hasOwnProperty.call(o, k);
  const designEditKey = (mode, path) => `${mode}|${path}`;
  const designEditSplit = (key) => { const i = String(key).indexOf("|"); return { mode: String(key).slice(0, i), path: String(key).slice(i + 1) }; };
  /** The weights the fontWeight list offers. */
  const DESIGN_EDIT_WEIGHTS = Object.freeze([100, 200, 300, 400, 500, 600, 700, 800, 900]);
  const WEIGHT_NAMES = ["thin", "hairline", "extra-light", "ultra-light", "light", "normal", "regular", "book", "medium", "semi-bold", "demi-bold", "bold", "extra-bold", "ultra-bold", "black", "heavy"];
  const EASE_WORDS = ["linear", "ease", "ease-in", "ease-out", "ease-in-out", "step-start", "step-end"];
  const FONT_NAME = /^[A-Za-z0-9 _.-]{1,60}$/;
  const GENERIC_FONTS = ["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math"];
  const NUMBER = new RegExp(`^${NUM}$`);
  const DIM_PART = new RegExp(`^(?:${DIM})$`);
  const dimText = (x) => (typeof x === "string" ? x : typeof x === "number" && Number.isFinite(x) ? String(x) : isObj(x) && typeof x.value === "number" && typeof x.unit === "string" ? `${x.value}${x.unit}` : null);
  /** Words split at the spaces outside parentheses (a shadow layer's parts). */
  const words = (s) => { const out = []; let depth = 0, cur = ""; for (const c of s) { if (c === "(") depth++; else if (c === ")") depth--; if (c === " " && depth === 0) { if (cur) out.push(cur); cur = ""; } else cur += c; } if (cur) out.push(cur); return out; };
  /** What a field shows of a `$value` (`fallback`, e.g. the token's CSS, for a form not written here). */
  function designEditText(type, v, fallback) {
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
    }
    return none;
  }
  /**
   * A field's text as a `$value` of `type` ({value}), or null when it is not one: a reference {group.token}, or the
   * type's literal (the narrow forms the view checks; the server's grammar has the last word) — in the form `old` had
   * where it had one (a dimension's {value, unit}, a list of font names or of shadow layers).
   */
  function designEditValue(type, text, old) {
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
          const color = w.pop();
          if (!REF.test(color) && !(PATTERNS.color.test(color) && designCssValueOk("color", color))) return null;
          if (!w.every((x) => REF.test(x) || DIM_PART.test(x))) return null;
          while (w.length < 4) w.push("0");
          out.push({ color, offsetX: w[0], offsetY: w[1], blur: w[2], spread: w[3], ...(inset ? { inset: true } : {}) });
        }
        return { value: Array.isArray(old) || (!isObj(old) && out.length > 1) ? out : out.length === 1 ? out[0] : out };
      }
    }
    return null;
  }
  /**
   * A `$value`'s CSS as the system holds it ({css, alias?}): a reference as var(--its-variable) with the alias, a
   * composite's references inside it the same way; "" for a value that does not resolve or is not CSS here.
   */
  function designEditCss(sys, type, v) {
    const byName = new Map(tokensOf(sys).map((x) => [x.name, x]));
    const ref = (s) => { const m = REF.exec(s); const to = m && byName.get(m[1]); return to ? `var(${to.cssVar})` : null; };
    if (typeof v === "string" && REF.test(v)) { const css = ref(v); return css ? { css, alias: REF.exec(v)[1] } : { css: "" }; }
    const part = (x) => (typeof x === "string" && REF.test(x) ? ref(x) : dimText(x));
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
    }
    // (a weight's name: the number the server compiles it to)
    if (type === "fontWeight" && css === null && typeof v === "string") { const w = { thin: 100, hairline: 100, "extra-light": 200, "ultra-light": 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500, "semi-bold": 600, "demi-bold": 600, bold: 700, "extra-bold": 800, "ultra-bold": 800, black: 900, heavy: 900 }[v]; css = w ? String(w) : null; }
    return { css: css || "" };
  }
  /** A raw value of the files: {has, value} (own keys only: a token named like an Object member is never inherited). */
  const rawOf = (raw, mode, path) => (own(raw, mode) && own(raw[mode], path) ? { has: true, value: raw[mode][path] } : { has: false, value: undefined });
  /** The last change of each key (Map key -> value). */
  const designEditEffective = (ed) => { const m = new Map(); for (const c of ed && Array.isArray(ed.changes) ? ed.changes : []) m.set(c.key, c.value); return m; };
  /** A key's value now: its last change, else the file's; a mode without its own value: the default's (as the CSS does). */
  function designEditValueOf(ed, key) {
    const eff = designEditEffective(ed), raw = ed && ed.state ? ed.state.raw : null;
    if (eff.has(key)) return { has: true, value: eff.get(key) };
    const { mode, path } = designEditSplit(key);
    const r = rawOf(raw, mode, path);
    if (r.has || mode === "default") return r;
    const dk = designEditKey("default", path);
    return eff.has(dk) ? { has: true, value: eff.get(dk) } : rawOf(raw, "default", path);
  }
  /** A field's new value for `key` (its keystrokes change one change while it stays open); the edit state, changed. */
  function designEditPut(ed, key, type, value) {
    const last = ed.changes[ed.changes.length - 1];
    if (ed.open === key && last && last.key === key) last.value = value;
    else ed.changes.push({ key, type, value });
    ed.open = key;
    ed.problems = [];
    return ed;
  }
  /** Undo: the last change goes (its field shows the value before it); its key, or null. */
  function designEditUndo(ed) {
    const c = ed.changes.pop();
    ed.open = null;
    ed.problems = [];
    if (c) ed.text.delete(c.key);
    return c ? c.key : null;
  }
  /** A token's changes in a mode, all gone. */
  function designEditRevert(ed, key) {
    ed.changes = ed.changes.filter((c) => c.key !== key);
    ed.text.delete(key);
    ed.open = null;
    ed.problems = [];
    return ed;
  }
  const sameValue = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  /**
   * The edits a save sends ([{mode, path, value}], the changes' order): each key whose value now is not what its file
   * holds; a mode's value the same as its default's, where the mode file has none, is no edit.
   */
  function designEditList(ed) {
    const raw = ed && ed.state ? ed.state.raw : null, out = [];
    for (const [key, value] of designEditEffective(ed)) {
      const { mode, path } = designEditSplit(key);
      const r = rawOf(raw, mode, path);
      const was = r.has || mode === "default" ? r.value : designEditValueOf({ ...ed, changes: ed.changes.filter((c) => c.key !== key) }, key).value;
      if (!sameValue(value, was)) out.push({ mode, path, value });
    }
    return out;
  }
  // ---- contrast, as src/design/system.ts measures it (sRGB: hex, rgb(), hsl(), a few names; others not measured)
  const NAMED = { black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0], red: [255, 0, 0, 1], green: [0, 128, 0, 1], blue: [0, 0, 255, 1], gray: [128, 128, 128, 1], grey: [128, 128, 128, 1] };
  /** An sRGB color's [r, g, b (0–255), a (0–1)], or null. */
  function designParseColor(s) {
    const c = typeof s === "string" ? s.trim().toLowerCase() : "";
    if (/^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(c)) {
      let h = c.slice(1);
      if (h.length <= 4) h = [...h].map((x) => x + x).join("");
      const n = (i) => parseInt(h.slice(i, i + 2), 16);
      return [n(0), n(2), n(4), h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1];
    }
    if (Object.prototype.hasOwnProperty.call(NAMED, c)) return NAMED[c];
    const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(c);
    if (!m) return null;
    const parts = m[2].split(/[\s,/]+/).filter(Boolean);
    if (parts.length < 3 || parts.length > 4) return null;
    const pct = (p, of) => (p.endsWith("%") ? (parseFloat(p) / 100) * of : parseFloat(p));
    const a = parts[3] === undefined ? 1 : pct(parts[3], 1);
    if (m[1].startsWith("rgb")) { const [r, g, b] = parts.slice(0, 3).map((p) => pct(p, 255)); return [r, g, b, a].every(Number.isFinite) ? [r, g, b, a] : null; }
    const h = parseFloat(parts[0]), sat = pct(parts[1], 1), l = pct(parts[2], 1);
    if (![h, sat, l, a].every(Number.isFinite)) return null;
    const k = (n) => (n + h / 30) % 12, A = sat * Math.min(l, 1 - l);
    const f = (n) => 255 * (l - A * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
    return [f(0), f(8), f(4), a];
  }
  const lum = ([r, g, b]) => { const c = (x) => { const v = x / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * c(r) + 0.7152 * c(g) + 0.0722 * c(b); };
  /** The WCAG 2 contrast of `fg` over `bg` (CSS colors), rounded to 0.01; null when either is not measured here. */
  function designContrast(fg, bg) {
    const x = designParseColor(fg), y = designParseColor(bg);
    if (!x || !y) return null;
    const a = x[3];
    const over = [0, 1, 2].map((i) => x[i] * a + y[i] * (1 - a));
    const [p, q] = [lum(over), lum(y)];
    return Math.round(((Math.max(p, q) + 0.05) / (Math.min(p, q) + 0.05)) * 100) / 100;
  }
  /** A CSS color as the native color input takes it (#rrggbb, its alpha dropped), or "" for one not measured here. */
  function designColorHex(css) {
    const c = designParseColor(css);
    return c ? `#${c.slice(0, 3).map((x) => Math.max(0, Math.min(255, Math.round(x))).toString(16).padStart(2, "0")).join("")}` : "";
  }
  /**
   * The system as the edits make it, for the view (a new object; `sys` unchanged): each edited token's value in its
   * mode, an edit of the default in the modes whose file has none of their own, every contrast pair measured again.
   * No edits: `sys` itself.
   */
  function designEditPreview(sys, ed) {
    const eff = designEditEffective(ed);
    if (!sys || !eff.size) return sys;
    const raw = ed.state ? ed.state.raw : null;
    const tokens = tokensOf(sys).map((x) => ({ ...x, modes: { ...x.modes } }));
    const byName = new Map(tokens.map((x) => [x.name, x]));
    const modes = designSystemModes(sys);
    for (const [key, value] of eff) {
      const { mode, path } = designEditSplit(key);
      const tok = byName.get(path);
      if (!tok || !modes.includes(mode)) continue;
      const mv = designEditCss(sys, tok.type, value);
      tok.modes[mode] = mv;
      if (mode === "default") for (const m of modes) if (m !== "default" && !rawOf(raw, m, path).has && !eff.has(designEditKey(m, path))) tok.modes[m] = mv;
    }
    const out = { ...sys, tokens };
    for (const x of tokens) {
      const c = x.contrast;
      const bg = c && typeof c === "object" ? byName.get(c.on) : null;
      if (!bg) continue;
      const ratios = {};
      for (const m of modes) ratios[m] = designContrast(designResolve(out, x, m), designResolve(out, bg, m));
      x.contrast = { ...c, ratios };
    }
    return out;
  }
  /**
   * The edit moved onto a new state (a save answered 409 system_changed: the files changed since they were read): the
   * changes whose token is still there with the same type, in a mode it still has, are kept; the number dropped.
   */
  function designEditRebase(ed, state) {
    const toks = new Map(tokensOf(state && state.system).map((x) => [x.name, x]));
    const modes = designSystemModes(state && state.system);
    const keep = ed.changes.filter((c) => { const { mode, path } = designEditSplit(c.key); const x = toks.get(path); return !!x && x.type === c.type && modes.includes(mode); });
    const dropped = ed.changes.length - keep.length;
    ed.state = state;
    ed.changes = keep;
    for (const k of [...ed.text.keys()]) if (!keep.some((c) => c.key === k)) ed.text.delete(k);
    ed.open = null;
    ed.problems = [];
    return dropped;
  }

  Object.assign(api, {
    DESIGN_SYSTEM_ROW, DESIGN_SYSTEM_SECTIONS, DESIGN_SYSTEM_PAINT, designSystemGroups, designSystemModes, designSystemMode, designResolve, designTokenValue,
    designCssValueOk, designBarWidth, designSystemSheet, designContrastBadge, designIssueText, designSystemOption,
    DESIGN_EDIT_WEIGHTS, designEditKey, designEditSplit, designEditText, designEditValue, designEditCss, designEditEffective, designEditValueOf, designEditPut,
    designEditUndo, designEditRevert, designEditList, designParseColor, designContrast, designColorHex, designEditPreview, designEditRebase,
  });
})(typeof window !== "undefined" ? window : globalThis);
