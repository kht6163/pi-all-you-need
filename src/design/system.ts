// A project's design system (Stage 4.2b, D200; after pi-pocket (MIT) 0.27.0's .pi/design/, src/server/design/tokens*.ts,
// a smaller subset): W3C Design Tokens (DTCG) files in the session's folder, checked and compiled to CSS variables that a
// design links as `ds/tokens.css` (the design tool puts the CSS in at save time: designs are self-contained, D189).
//
// Files (`.pi/design/`, the same place as pi-pocket's, so a project made there works here):
//  - tokens.json: the default mode. Groups of tokens; a token is an object with `$value`; `$type` on it or inherited
//    from a group; `$description`; a value may be a reference `{group.token}` (the whole value) to another token.
//  - tokens.<mode>.json: another mode (dark, high-contrast, a brand): the tokens whose value differs (each must exist in
//    tokens.json with the same type). At most MAX_MODES. A mode named dark also answers prefers-color-scheme: dark.
//  - guidelines.md: free text for the agent and the System view (at most GUIDE_BYTES).
// Contrast pairs: a color token's `$extensions.piayn.contrast` (or pi-pocket's `$extensions["com.pi-pocket"].contrast`)
// `{ "on": "{color.bg.surface}", "min": 4.5, "exempt"?: "disabled" | "decorative" }`, checked in every mode.
//
// Types compiled: color, dimension, number, fontFamily, fontWeight, duration, cubicBezier, shadow; any other $type is a
// warning and left out. Every value that reaches the CSS passes a closed grammar per type (cssSafe and the type's
// pattern): no `;{}<>\@`, comments, quotes outside a font name, or url() / image-set() and other functions that load
// anything, so a token file cannot break out of its declaration or make a design fetch an address.
//
// The compiled CSS: `:root { --<path joined by -> : value }`, then `[data-theme="<mode>"]` per mode (the tokens it changes
// and the ones that refer to them), and for a mode named dark `@media (prefers-color-scheme: dark) { :root:not([data-
// theme]) { … } }`. A reference becomes var(--other), so a mode's change reaches every token built on it. Pure: the
// same files give the same bytes.

export const SYSTEM_DIR = ".pi/design";
export const MAX_FILE_BYTES = 512 * 1024;
export const GUIDE_BYTES = 64 * 1024;
export const MAX_TOKENS = 3000;
export const MAX_MODES = 8;
const MAX_DEPTH = 12;
const MAX_CHAIN = 32;
const MAX_ISSUES = 100;
export const MODE = /^[a-z0-9][a-z0-9-]{0,31}$/;
export const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
export const TOKEN_TYPES = ["color", "dimension", "number", "fontFamily", "fontWeight", "duration", "cubicBezier", "shadow"] as const;
export type TokenType = (typeof TOKEN_TYPES)[number];

/** Reads the system's files: `read(name)` a file of SYSTEM_DIR (undefined: none), `list()` its file names. */
export type SystemFs = { read(name: string): Promise<string | undefined>; list(): Promise<string[] | undefined> };
export type Issue = { file: string; token?: string; message: string };
export type ModeValue = { css: string; alias?: string; rgba?: [number, number, number, number]; refs?: string[] };
export type Contrast = { on: string; min: number; exempt?: "disabled" | "decorative"; ratios: Record<string, number | null> };
export type Token = { name: string; path: string[]; type: TokenType; cssVar: string; description?: string; modes: Record<string, ModeValue>; contrast?: Contrast };
export type DesignSystem = {
  modes: string[]; tokens: Token[]; errors: Issue[]; warnings: Issue[]; css: string; guidelines?: string;
  /** Tokens left out (an unknown $type, a file past the limits). */
  skipped: number;
};

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === "object" && !Array.isArray(v);
const clip = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const REF = /^\{([A-Za-z0-9_.-]{1,400})\}$/;

// ---- values ------------------------------------------------------------------------------------------------------------

/** No character or construct that could end a declaration, open a rule, comment or load anything. */
export function cssSafe(s: string): boolean {
  if (s.length === 0 || s.length > 300) return false;
  if (/[\u0000-\u001f\u007f;{}<>\\@!]/.test(s)) return false;
  if (s.includes("/*") || s.includes("*/")) return false;
  if (/(?:^|[^a-z0-9-])(?:-[a-z]+-)?(?:url|image|image-set|cross-fade|element|paint|expression|src|attr|env)\s*\(/i.test(s)) return false;
  return true;
}
const NUM = String.raw`-?(?:\d+(?:\.\d+)?|\.\d+)`;
const DIMENSION = new RegExp(`^${NUM}(?:px|rem|em|%|vh|vw|vmin|vmax|ch|ex|pt|cqw|cqh)?$`);
const COLOR_FN = /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\([A-Za-z0-9 .,%/+-]{1,120}\)$/;
const COLOR_HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const COLOR_WORD = /^[a-z]{3,25}$/i;
const DURATION = /^(?:\d+(?:\.\d+)?|\.\d+)(?:ms|s)$/;
const EASE_WORD = /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/;
const WEIGHTS: Record<string, number> = { thin: 100, hairline: 100, "extra-light": 200, "ultra-light": 200, light: 300, normal: 400, regular: 400, book: 400, medium: 500, "semi-bold": 600, "demi-bold": 600, bold: 700, "extra-bold": 800, "ultra-bold": 800, black: 900, heavy: 900 };
const GENERIC_FONTS = new Set(["serif", "sans-serif", "monospace", "cursive", "fantasy", "system-ui", "ui-serif", "ui-sans-serif", "ui-monospace", "ui-rounded", "emoji", "math"]);
const FONT_NAME = /^[A-Za-z0-9 _.-]{1,60}$/;

const dimObj = (v: any, units: RegExp): string | undefined =>
  isObj(v) && typeof v.value === "number" && Number.isFinite(v.value) && typeof v.unit === "string" && units.test(v.unit) ? `${v.value}${v.unit}` : undefined;

/** A literal value of `type` as CSS, or an error message. References are handled by the caller. */
function literalCss(type: TokenType, v: unknown, ref: (r: string) => string | undefined): { css: string } | { error: string } {
  const bad = (what: string) => ({ error: `${what} (got ${clip(JSON.stringify(v) ?? String(v), 50)})` });
  switch (type) {
    case "color": {
      if (isObj(v) && typeof v.hex === "string") v = v.hex;
      if (typeof v !== "string") return bad("a color is a string such as #1a73e8 or oklch(…)");
      const s = v.trim();
      if (cssSafe(s) && (COLOR_HEX.test(s) || COLOR_FN.test(s) || COLOR_WORD.test(s))) return { css: s };
      return bad("a color is #rgb, #rrggbb(aa), rgb()/hsl()/oklch()/lab()/color() or a color name");
    }
    case "dimension": {
      const o = dimObj(v, /^(?:px|rem|em|%)$/);
      if (o) return { css: o };
      if (typeof v === "number" && v === 0) return { css: "0" };
      if (typeof v === "string" && DIMENSION.test(v.trim())) return { css: v.trim() };
      return bad("a dimension is like 16px, 1.5rem or { \"value\": 16, \"unit\": \"px\" }");
    }
    case "number": {
      if (typeof v === "number" && Number.isFinite(v)) return { css: String(v) };
      if (typeof v === "string" && new RegExp(`^${NUM}$`).test(v.trim())) return { css: v.trim() };
      return bad("a number");
    }
    case "fontWeight": {
      if (typeof v === "number" && Number.isInteger(v) && v >= 1 && v <= 1000) return { css: String(v) };
      if (typeof v === "string" && Object.hasOwn(WEIGHTS, v)) return { css: String(WEIGHTS[v]) };
      return bad("a font weight is 1–1000 or a name such as bold");
    }
    case "duration": {
      const o = dimObj(v, /^(?:ms|s)$/);
      if (o) return { css: o };
      if (typeof v === "string" && DURATION.test(v.trim())) return { css: v.trim() };
      return bad("a duration is like 200ms or 0.2s");
    }
    case "cubicBezier": {
      if (Array.isArray(v) && v.length === 4 && v.every((n) => typeof n === "number" && Number.isFinite(n)) && v[0] >= 0 && v[0] <= 1 && v[2] >= 0 && v[2] <= 1) return { css: `cubic-bezier(${v.join(", ")})` };
      if (typeof v === "string" && EASE_WORD.test(v)) return { css: v };
      return bad("a cubic bezier is [x1, y1, x2, y2] (x from 0 to 1) or a keyword such as ease-out");
    }
    case "fontFamily": {
      const names = typeof v === "string" ? v.split(",").map((s) => s.trim().replace(/^(["'])(.*)\1$/, "$2")) : Array.isArray(v) ? v : undefined;
      if (!names || !names.length || names.length > 12 || !names.every((n) => typeof n === "string" && FONT_NAME.test(n))) return bad("a font family is a name or a list of names (letters, digits, space, . _ -)");
      return { css: names.map((n: string) => (GENERIC_FONTS.has(n) ? n : `"${n}"`)).join(", ") };
    }
    case "shadow": {
      const layers = Array.isArray(v) ? v : [v];
      if (!layers.length || layers.length > 8) return bad("a shadow is one layer or a list of at most 8");
      const out: string[] = [];
      for (const l of layers) {
        if (!isObj(l)) return bad("a shadow layer is { color, offsetX, offsetY, blur, spread, inset? }");
        const part = (t: TokenType, x: unknown, dflt?: string): string | undefined => {
          if (x === undefined && dflt !== undefined) return dflt;
          if (typeof x === "string" && REF.test(x)) return ref(REF.exec(x)![1]!);
          const r = literalCss(t, x, ref);
          return "css" in r ? r.css : undefined;
        };
        const bits = [part("dimension", l.offsetX, "0"), part("dimension", l.offsetY, "0"), part("dimension", l.blur, "0"), part("dimension", l.spread, "0"), part("color", l.color)];
        if (bits.some((b) => b === undefined)) return bad("a shadow layer's offsetX, offsetY, blur and spread are dimensions and color a color (or references)");
        out.push(`${l.inset === true ? "inset " : ""}${bits.join(" ")}`);
      }
      return { css: out.join(", ") };
    }
  }
}

/** A literal `$value` of `type` as its CSS, or undefined when the type's grammar refuses it (references refused too). */
export function tokenCss(type: TokenType, v: unknown): string | undefined {
  const r = literalCss(type, v, () => undefined);
  return "css" in r && cssSafe(r.css) ? r.css : undefined;
}
/**
 * A `$value` of `type` as its CSS for an edit (Stage 4.5d, D211, src/design/system-edit.ts): a reference `{a.b}` (the
 * whole value) as var(--a-b), a literal through the type's grammar with the references inside a composite (a shadow's
 * color) as var(); undefined when the grammar refuses it. Whether a reference leads to a token of the type is
 * loadSystem's to say.
 */
export function valueCss(type: TokenType, v: unknown): string | undefined {
  const varOf = (name: string) => `var(--${name.split(".").join("-")})`;
  if (typeof v === "string" && REF.test(v)) return varOf(REF.exec(v)![1]!);
  const r = literalCss(type, v, varOf);
  return "css" in r && cssSafe(r.css) ? r.css : undefined;
}

// ---- colors (contrast) ---------------------------------------------------------------------------------------------------

const NAMED: Record<string, [number, number, number, number]> = { black: [0, 0, 0, 1], white: [255, 255, 255, 1], transparent: [0, 0, 0, 0], red: [255, 0, 0, 1], green: [0, 128, 0, 1], blue: [0, 0, 255, 1], gray: [128, 128, 128, 1], grey: [128, 128, 128, 1] };
/** An sRGB color's [r, g, b (0–255), a (0–1)], or undefined for a form not parsed here (oklch, lab, color(), most names). */
export function parseColor(s: string): [number, number, number, number] | undefined {
  const t = s.trim().toLowerCase();
  if (COLOR_HEX.test(t)) {
    let h = t.slice(1);
    if (h.length <= 4) h = [...h].map((c) => c + c).join("");
    const n = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return [n(0), n(2), n(4), h.length === 8 ? Math.round((n(6) / 255) * 1000) / 1000 : 1];
  }
  if (Object.hasOwn(NAMED, t)) return NAMED[t];
  const m = /^(rgba?|hsla?)\(([^)]*)\)$/.exec(t);
  if (!m) return undefined;
  const parts = m[2]!.split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4) return undefined;
  const pct = (p: string, of: number) => (p.endsWith("%") ? (parseFloat(p) / 100) * of : parseFloat(p));
  const a = parts[3] === undefined ? 1 : pct(parts[3], 1);
  if (m[1]!.startsWith("rgb")) {
    const [r, g, b] = parts.slice(0, 3).map((p) => pct(p, 255));
    return [r, g, b, a].every((x) => Number.isFinite(x)) ? [r!, g!, b!, a] : undefined;
  }
  const h = parseFloat(parts[0]!), sat = pct(parts[1]!, 1), l = pct(parts[2]!, 1);
  if (![h, sat, l, a].every(Number.isFinite)) return undefined;
  const k = (n: number) => (n + h / 30) % 12, A = sat * Math.min(l, 1 - l);
  const f = (n: number) => 255 * (l - A * Math.max(-1, Math.min(k(n) - 3, 9 - k(n), 1)));
  return [f(0), f(8), f(4), a];
}
const lum = ([r, g, b]: number[]) => {
  const c = (x: number) => { const v = x / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
  return 0.2126 * c(r!) + 0.7152 * c(g!) + 0.0722 * c(b!);
};
/** WCAG 2 contrast of `fg` over `bg` (fg's alpha laid over bg; bg taken as opaque). */
export function contrastRatio(fg: number[], bg: number[]): number {
  const a = fg[3] ?? 1;
  const over = [0, 1, 2].map((i) => fg[i]! * a + bg[i]! * (1 - a));
  const [x, y] = [lum(over), lum(bg)];
  return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100;
}

// ---- loading -----------------------------------------------------------------------------------------------------------

type Raw = { name: string; path: string[]; type?: string; value: unknown; description?: string; ext: Record<string, any> };

function walk(node: any, path: string[], inherited: string | undefined, file: string, out: Map<string, Raw>, issues: Issue[], depth = 0): void {
  if (depth > MAX_DEPTH) { issues.push({ file, token: path.join("."), message: `nested deeper than ${MAX_DEPTH} groups` }); return; }
  const type = typeof node.$type === "string" ? node.$type : inherited;
  for (const [key, child] of Object.entries(node)) {
    if (key.startsWith("$")) continue;
    const here = [...path, key];
    if (!SEGMENT.test(key)) { issues.push({ file, token: clip(here.join(".")), message: "a group or token name is letters, digits, _ and - (at most 64)" }); continue; }
    if (!isObj(child)) { issues.push({ file, token: here.join("."), message: "is not a group or a token (an object with $value)" }); continue; }
    if ("$value" in child) {
      if (out.size >= MAX_TOKENS) { issues.push({ file, message: `more than ${MAX_TOKENS} tokens: the rest left out` }); return; }
      const ext = isObj(child.$extensions) ? (isObj(child.$extensions.piayn) ? child.$extensions.piayn : isObj(child.$extensions["com.pi-pocket"]) ? child.$extensions["com.pi-pocket"] : {}) : {};
      out.set(here.join("."), { name: here.join("."), path: here, ...(typeof child.$type === "string" || type ? { type: typeof child.$type === "string" ? child.$type : type } : {}), value: child.$value, ...(typeof child.$description === "string" ? { description: child.$description.slice(0, 300) } : {}), ext });
    } else walk(child, here, type, file, out, issues, depth + 1);
  }
}

function parseFile(text: string, file: string, issues: Issue[]): Map<string, Raw> | undefined {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch (e: any) { issues.push({ file, message: `not JSON: ${clip(String(e?.message ?? e), 120)}` }); return undefined; }
  if (!isObj(doc)) { issues.push({ file, message: "the file is one JSON object of groups" }); return undefined; }
  const out = new Map<string, Raw>();
  walk(doc, [], undefined, file, out, issues);
  return out;
}

/**
 * The system of the session's folder (SystemFs), or undefined when it has no `.pi/design/tokens.json`. Never throws for
 * the files' contents: what is wrong is in `errors` (the tokens they concern are left out of the CSS).
 */
export async function loadSystem(fs: SystemFs): Promise<DesignSystem | undefined> {
  const errors: Issue[] = [], warnings: Issue[] = [];
  const base = await fs.read("tokens.json");
  if (base === undefined) return undefined;
  const sized = (text: string, file: string) => { if (text.length > MAX_FILE_BYTES) { errors.push({ file, message: `larger than ${MAX_FILE_BYTES / 1024} KiB` }); return false; } return true; };
  const raws = sized(base, "tokens.json") ? parseFile(base, "tokens.json", errors) ?? new Map<string, Raw>() : new Map<string, Raw>();
  const names = ((await fs.list()) ?? []).filter((n) => /^tokens\.[^.]+\.json$/.test(n)).sort();
  const modes = ["default"];
  const overrides = new Map<string, Map<string, Raw>>();
  for (const n of names) {
    const mode = n.slice(7, -5);
    if (!MODE.test(mode) || mode === "default" || mode === "resolved") { warnings.push({ file: n, message: "not a mode file (a mode is lower-case letters, digits and -): left out" }); continue; }
    if (modes.length > MAX_MODES) { warnings.push({ file: n, message: `more than ${MAX_MODES} modes: left out` }); continue; }
    const text = await fs.read(n);
    if (text === undefined || !sized(text, n)) continue;
    const m = parseFile(text, n, errors);
    if (!m) continue;
    for (const [k, r] of m) {
      const b = raws.get(k);
      if (!b) { errors.push({ file: n, token: k, message: "is not in tokens.json (a mode changes tokens of the default)" }); m.delete(k); continue; }
      if (r.type !== undefined && r.type !== b.type) { errors.push({ file: n, token: k, message: `has $type ${r.type}, tokens.json ${b.type}` }); m.delete(k); }
    }
    modes.push(mode);
    overrides.set(mode, m);
  }
  let guidelines = await fs.read("guidelines.md");
  if (guidelines !== undefined && guidelines.length > GUIDE_BYTES) { warnings.push({ file: "guidelines.md", message: `cut at ${GUIDE_BYTES / 1024} KiB` }); guidelines = guidelines.slice(0, GUIDE_BYTES); }

  // types
  let skipped = 0;
  const typed = new Map<string, Raw & { type: TokenType }>();
  for (const r of raws.values()) {
    if (r.type === undefined) {
      // an untyped reference takes its target's type below; anything else is an error
      if (typeof r.value === "string" && REF.test(r.value)) { typed.set(r.name, r as any); continue; }
      errors.push({ file: "tokens.json", token: r.name, message: "has no $type (on the token or a group above it)" }); continue;
    }
    if (!(TOKEN_TYPES as readonly string[]).includes(r.type)) { warnings.push({ file: "tokens.json", token: r.name, message: `$type ${clip(r.type, 30)} is not compiled here: left out` }); skipped++; continue; }
    typed.set(r.name, r as any);
  }
  const typeOf = (name: string, seen = new Set<string>()): TokenType | undefined => {
    const r = typed.get(name);
    if (!r || seen.has(name) || seen.size > MAX_CHAIN) return undefined;
    if (r.type) return r.type;
    seen.add(name);
    return typeOf(REF.exec(String(r.value))![1]!, seen);
  };

  const cssVar = (name: string) => `--${name.split(".").join("-")}`;
  const tokens: Token[] = [];
  const bad = new Set<string>();
  // one mode's value of a token: its own raw (the mode's, else the default's), resolved for the CSS and for colors
  const valueIn = (name: string, mode: string, chain: string[] = []): ModeValue | { error: string } => {
    const r = typed.get(name)!;
    const raw = overrides.get(mode)?.get(name)?.value ?? r.value;
    if (chain.includes(name)) return { error: `a circular reference: ${[...chain, name].join(" → ")}` };
    if (chain.length > MAX_CHAIN) return { error: "a reference chain longer than 32" };
    const type = typeOf(name);
    if (!type) return { error: "a reference that does not lead to a typed token" };
    if (typeof raw === "string" && REF.test(raw)) {
      const to = REF.exec(raw)![1]!;
      if (!typed.has(to)) return { error: `refers to ${clip(to)}, which is not a token${raws.has(to) ? " that is compiled" : ""}` };
      if (typeOf(to) !== type) return { error: `refers to ${to}, a ${typeOf(to) ?? "token without a type"}, not a ${type}` };
      const t = valueIn(to, mode, [...chain, name]);
      if ("error" in t) return t;
      return { css: `var(${cssVar(to)})`, alias: to, ...(t.rgba ? { rgba: t.rgba } : {}) };
    }
    let err: string | undefined;
    const refs: string[] = [];
    const lit = literalCss(type, raw, (to) => {
      if (!typed.has(to) || chain.includes(to)) { err = `refers to ${clip(to)}, which is not a token`; return undefined; }
      const t = valueIn(to, mode, [...chain, name]);
      if ("error" in t) { err = t.error; return undefined; }
      refs.push(to);
      return `var(${cssVar(to)})`;
    });
    if (err) return { error: err };
    if ("error" in lit) return lit;
    if (!cssSafe(lit.css)) return { error: "a value that cannot go into CSS" };
    const rgba = type === "color" ? parseColor(lit.css) : undefined;
    return { css: lit.css, ...(rgba ? { rgba } : {}), ...(refs.length ? { refs } : {}) };
  };
  for (const r of typed.values()) {
    const type = typeOf(r.name);
    const t: Token = { name: r.name, path: r.path, type: type ?? "color", cssVar: cssVar(r.name), ...(r.description ? { description: r.description } : {}), modes: {} };
    for (const mode of modes) {
      const v = valueIn(r.name, mode);
      if ("error" in v) {
        if (!bad.has(r.name)) errors.push({ file: mode === "default" || !overrides.get(mode)?.has(r.name) ? "tokens.json" : `tokens.${mode}.json`, token: r.name, message: v.error });
        bad.add(r.name);
        break;
      }
      t.modes[mode] = v;
    }
    if (!bad.has(r.name)) tokens.push(t);
  }
  // a token that refers to a left-out one is left out too (its var() would be empty)
  for (let changed = true; changed;) {
    changed = false;
    for (let i = tokens.length - 1; i >= 0; i--) {
      if (Object.values(tokens[i]!.modes).some((v) => uses(v).some((n) => bad.has(n)))) { bad.add(tokens[i]!.name); tokens.splice(i, 1); changed = true; }
    }
  }

  // contrast pairs
  const byName = new Map(tokens.map((t) => [t.name, t]));
  for (const t of tokens) {
    const spec = typed.get(t.name)?.ext?.contrast;
    if (spec === undefined) continue;
    const on = isObj(spec) && typeof spec.on === "string" && REF.test(spec.on) ? REF.exec(spec.on)![1]! : undefined;
    const min = isObj(spec) && typeof spec.min === "number" && spec.min >= 1 && spec.min <= 21 ? spec.min : undefined;
    const exempt = isObj(spec) && (spec.exempt === "disabled" || spec.exempt === "decorative") ? spec.exempt : undefined;
    const bg = on ? byName.get(on) : undefined;
    if (t.type !== "color" || !bg || bg.type !== "color" || min === undefined) {
      errors.push({ file: "tokens.json", token: t.name, message: 'a contrast pair is { "on": "{color.token}", "min": 1–21, "exempt"?: "disabled" | "decorative" } on a color token' });
      continue;
    }
    const ratios: Record<string, number | null> = {};
    const low: string[] = [];
    for (const mode of modes) {
      const a = t.modes[mode]?.rgba, b = bg.modes[mode]?.rgba;
      const r = a && b ? contrastRatio(a, b) : null;
      ratios[mode] = r;
      if (r !== null && r < min) low.push(`${mode} ${r}:1`);
    }
    t.contrast = { on: on!, min, ...(exempt ? { exempt } : {}), ratios };
    if (low.length && !exempt) errors.push({ file: "tokens.json", token: t.name, message: `contrast on ${on} is below ${min}:1 (${low.join(", ")})` });
    else if (low.length) warnings.push({ file: "tokens.json", token: t.name, message: `contrast on ${on} is below ${min}:1 (${low.join(", ")}), exempt (${exempt})` });
    if (Object.values(ratios).some((x) => x === null)) warnings.push({ file: "tokens.json", token: t.name, message: "a color form whose contrast is not measured here (oklch, lab, color(), a name): use hex, rgb() or hsl()" });
  }

  return { modes, tokens, errors: errors.slice(0, MAX_ISSUES), warnings: warnings.slice(0, MAX_ISSUES), css: compileCss(modes, tokens), skipped, ...(guidelines !== undefined ? { guidelines } : {}) };
}

/** The tokens a value refers to (its alias, or the references inside a composite such as a shadow). */
const uses = (v: ModeValue): string[] => (v.alias ? [v.alias] : v.refs ?? []);

/** The CSS (see the head comment). */
export function compileCss(modes: readonly string[], tokens: readonly Token[]): string {
  const decls = (list: readonly Token[], mode: string) => list.map((t) => `  ${t.cssVar}: ${t.modes[mode]!.css};`).join("\n");
  const out = [`/* piayn design system: ${SYSTEM_DIR}/ (generated) */`, `:root {\n${decls(tokens, "default")}\n}`];
  for (const mode of modes.slice(1)) {
    // the tokens the mode changes, and every token that refers to one of them (declared again in the mode's scope)
    const changed = new Set(tokens.filter((t) => t.modes[mode]!.css !== t.modes.default!.css).map((t) => t.name));
    for (let more = true; more;) {
      more = false;
      for (const t of tokens) if (!changed.has(t.name) && Object.values(t.modes).some((v) => uses(v).some((n) => changed.has(n)))) { changed.add(t.name); more = true; }
    }
    const list = tokens.filter((t) => changed.has(t.name));
    if (!list.length) continue;
    out.push(`[data-theme="${mode}"] {\n${decls(list, mode)}\n}`);
    if (mode === "dark") out.push(`@media (prefers-color-scheme: dark) {\n  :root:not([data-theme]) {\n${decls(list, mode).replace(/^/gm, "  ")}\n  }\n}`);
  }
  return `${out.join("\n\n")}\n`;
}

/** The system as the design tool's answer says it: modes, counts by top group, the issues, how to use it. */
export function systemSummary(s: DesignSystem, max = 120): string {
  const groups = new Map<string, number>();
  for (const t of s.tokens) groups.set(t.path[0]!, (groups.get(t.path[0]!) ?? 0) + 1);
  const lines = [
    `Design system (${SYSTEM_DIR}/): ${s.tokens.length} tokens${s.skipped ? ` (${s.skipped} of a type not compiled, left out)` : ""}; modes: ${s.modes.join(", ")}.`,
    `Groups: ${[...groups].map(([g, n]) => `${g} ${n}`).join(", ") || "none"}.`,
  ];
  if (s.errors.length) lines.push(`Errors (${s.errors.length}; those tokens are left out of the CSS):`, ...s.errors.slice(0, 30).map((e) => `- ${e.file}${e.token ? ` ${e.token}` : ""}: ${e.message}`));
  if (s.warnings.length) lines.push(`Warnings (${s.warnings.length}):`, ...s.warnings.slice(0, 20).map((e) => `- ${e.file}${e.token ? ` ${e.token}` : ""}: ${e.message}`));
  lines.push("Use it: put <link rel=\"stylesheet\" href=\"ds/tokens.css\"> in the page's <head> (the save puts the CSS in) and use the variables, e.g. var(--color-bg-surface); switch a mode with data-theme=\"<mode>\" on <html>.");
  lines.push(`Variables${s.tokens.length > max ? ` (the first ${max})` : ""}:`);
  for (const t of s.tokens.slice(0, max)) {
    const v = t.modes.default!;
    const others = s.modes.slice(1).filter((m) => t.modes[m] && t.modes[m]!.css !== v.css).map((m) => `${m}: ${t.modes[m]!.css}`);
    lines.push(`- ${t.cssVar} (${t.type}) ${v.css}${others.length ? ` [${others.join("; ")}]` : ""}${t.description ? ` — ${clip(t.description, 80)}` : ""}`);
  }
  if (s.guidelines?.trim()) lines.push(`Guidelines: ${SYSTEM_DIR}/guidelines.md (${s.guidelines.length} characters) — read it before you design.`);
  return lines.join("\n");
}

/** The stylesheet link a page uses for the system (case and attribute order free; only ds/tokens.css). */
const DS_LINK = String.raw`<link\b[^>]*\bhref\s*=\s*["']?(?:\./)?ds/tokens\.css["']?[^>]*>`;
export const linksSystem = (html: string) => new RegExp(DS_LINK, "i").test(html);
/** The page with each ds/tokens.css link replaced by the CSS in a <style data-ds="tokens"> (the CSS has no "<"). */
export function inlineSystem(html: string, css: string): string {
  return html.replace(new RegExp(DS_LINK, "gi"), () => `<style data-ds="tokens">\n${css}</style>`);
}
