// A draft design system from the project's own styles (Stage 4.4a, D207; after pi-pocket (MIT) 0.28.0-beta.3
// src/server/design/scan*.ts, a small static part: no browser, no Tailwind evaluation, no JS run). The design tool's
// action scan (read-only, allowed in plan mode) reads the stylesheets of the session's folder through its env (the same
// reads as action system: local / remote aware), parses them as text, and answers with what it found and a draft of
// .pi/design/tokens.json (and tokens.<mode>.json). Nothing is written: Pi shows the draft and writes the files with its
// file tools once the person agrees, then runs action system.
//
// Read (readStyles): from the session's folder down, nearest folders first, names sorted; folders that start with "."
// and SKIP_DIRS are not entered, links are not followed (kind "symlink" is neither a file nor a folder here); .css,
// .scss, .less (not *.min.css), and the <style> blocks of .html, .vue, .svelte (stylesheets first). Caps: SCAN_LIMITS.
// tailwind.config.* is only noted (a JS config is never run).
//
// Collected (collect): custom properties (`--x: v`, Tailwind v4's `@theme { --color-…: … }` included), SCSS `$x` and
// Less `@x` variables, each with its mode: the default at `:root` / `html` / `:host` / `body` / `@theme`; another mode
// from `[data-theme=x]` (data-mode, data-color-scheme, data-color-mode, data-bs-theme), `.dark` (.dark-mode,
// .dark-theme, .theme-dark) and `@media (prefers-color-scheme: dark)`; "light" is the default. A custom property under
// another selector belongs to that component: counted, not taken. And literal values in ordinary declarations:
// colors (with the role their property suggests: text, bg, border), font families, font weights, font sizes, spacing
// (padding, margin, gap), radii, box shadows, durations, each with its count and the first file:line examples.
//
// Draft (inferDraft): a variable `--a-b-c` becomes the token a.b-c (the path joined by "-" is the same variable name),
// `--x` the top-level token x; its type is inferred from the value (and its name for weight, font, shadow, easing) with
// system.ts's own grammar (tokenCss); `var(--x)` / `$x` / `@x` (the whole value) becomes the reference {x's path}. With
// fewer than FEW tokens from variables, the most used literals of the default mode are suggested as tokens with neutral
// names (color.text, color.bg, color.border, color.c1…, font.sans/serif/mono, font.weight-700, font.size-1…, space.1…,
// radius.1…, shadow.1…, motion.duration-1…). The draft is then loaded by system.ts's loadSystem from memory and every
// token it reports an error for is left out (counted), so what the answer offers passes action system.
//
// Figma files (Stage 4.7t, D232; after pi-pocket (MIT) #212 1b91a7ba): the walk also finds *.fig (at most FIG_COUNT,
// nearest first, each at most FIG_LIMITS.file bytes), read as bytes through the same env (ScanFs.readBytes) and decoded
// by src/design/fig.ts (bounded, nothing run; in a Bun Worker with a hard deadline, src/design/fig-run.ts, Stage 4.7x,
// D234) into tokens by src/design/scan-fig.ts: variables (collections, modes,
// aliases) and text / effect / paint styles, with their own paths (color.brand.primary: deeper than a variable's two
// segments). A Figma file is the design itself: its tokens come first (their names win over a stylesheet's), and with
// any of them no literal is suggested. A file that cannot be read is a note, never an error of the scan.
import { FigError, FIG_LIMITS } from "./fig.ts";
import { readFigIsolated } from "./fig-run.ts";
import type { FigTokens } from "./scan-fig.ts";
import { loadSystem, SEGMENT, SYSTEM_DIR, tokenCss, MODE, MAX_MODES, type TokenType } from "./system.ts";
import { maskClip } from "../mask.ts";

export type ScanEntry = { name: string; kind: string; size?: number };
/**
 * The session's folder: `list(dir)` its entries ("" the folder itself), `read(path)` a text file, `readBytes(path)` a
 * file's bytes (a .fig; absent: .fig files are noted, not read); paths relative.
 */
export type ScanFs = { list(dir: string): Promise<ScanEntry[] | undefined>; read(path: string): Promise<string | undefined>; readBytes?(path: string): Promise<Uint8Array | undefined> };
/** Figma files read in one scan at most (each is decoded: only a few). */
export const FIG_COUNT = 4;

export const SCAN_LIMITS = { files: 200, fileBytes: 512 * 1024, totalBytes: 4 * 1024 * 1024, depth: 8, dirs: 1000, ms: 20_000, out: 24 * 1024 };
export type ScanLimits = typeof SCAN_LIMITS;
export const SKIP_DIRS = new Set(["node_modules", "bower_components", "jspm_packages", "dist", "build", "out", "coverage", "vendor", "target", "venv", "__pycache__"]);
const STYLE_EXT = /\.(css|scss|less)$/i;
const MARKUP_EXT = /\.(html?|vue|svelte)$/i;
const TAILWIND_CONFIG = /^tailwind\.config\.(?:js|cjs|mjs|ts|cts|mts)$/;
/** Fewer tokens than this from variables: the most used literals are suggested too. */
const FEW = 12;
const MAX_VARS = 1500;
const EXAMPLES = 3;

// (Stage 6.2l, D345) values from the project's files, masked whole before the cut (exec: the draft is the model's and stored)
const clip = (s: string, n = 60) => maskClip(s, n, { exec: true, more: "…" });
const okName = (n: string) => !!n && n !== "." && n !== ".." && !/[\\/\0\n\r]/.test(n);

// ---- reading -------------------------------------------------------------------------------------------------------------

export type StyleFile = { path: string; text: string };
export type ReadResult = {
  files: StyleFile[]; bytes: number; configs: string[]; capped: string[]; tooBig: number; failed: number;
  /** The .fig files found (nearest first, at most FIG_COUNT; read by scanStyles), and how many more there were. */
  figs: { path: string; size?: number }[]; figsOver: number;
};

/** The style sources of the folder (see the head comment), within `limits`; what was capped is named in `capped`. */
export async function readStyles(fs: ScanFs, limits: ScanLimits = SCAN_LIMITS): Promise<ReadResult> {
  const deadline = Date.now() + limits.ms;
  const capped = new Set<string>();
  const found: { path: string; size?: number; markup: boolean }[] = [];
  const configs: string[] = [];
  const figs: { path: string; size?: number }[] = [];
  let figsOver = 0;
  const queue: { dir: string; depth: number }[] = [{ dir: "", depth: 0 }];
  for (let i = 0; i < queue.length; i++) {
    if (i >= limits.dirs) { capped.add(`folders (at most ${limits.dirs})`); break; }
    if (Date.now() > deadline) { capped.add(`time (${limits.ms / 1000} s)`); break; }
    const { dir, depth } = queue[i]!;
    const list = await fs.list(dir).catch(() => undefined);
    if (!Array.isArray(list)) continue;
    const entries = list.filter((e) => okName(String(e?.name ?? ""))).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    for (const e of entries) {
      const path = dir ? `${dir}/${e.name}` : e.name;
      if (e.kind === "directory") {
        if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) continue;
        if (depth + 1 > limits.depth) { capped.add(`depth (at most ${limits.depth} folders down)`); continue; }
        queue.push({ dir: path, depth: depth + 1 });
      } else if (e.kind === "file") {
        if (TAILWIND_CONFIG.test(e.name)) configs.push(path);
        else if (/\.fig$/i.test(e.name)) { if (figs.length < FIG_COUNT) figs.push({ path, ...(typeof e.size === "number" ? { size: e.size } : {}) }); else figsOver++; }
        else if (STYLE_EXT.test(e.name) && !/\.min\.css$/i.test(e.name)) found.push({ path, ...(typeof e.size === "number" ? { size: e.size } : {}), markup: false });
        else if (MARKUP_EXT.test(e.name)) found.push({ path, ...(typeof e.size === "number" ? { size: e.size } : {}), markup: true });
      }
    }
  }
  // stylesheets first, then the markup that may carry <style> blocks (each in the order found: nearest first)
  const order = [...found.filter((f) => !f.markup), ...found.filter((f) => f.markup)];
  const files: StyleFile[] = [];
  let bytes = 0, tooBig = 0, failed = 0;
  for (const f of order) {
    if (files.length >= limits.files) { capped.add(`files (at most ${limits.files})`); break; }
    if (Date.now() > deadline) { capped.add(`time (${limits.ms / 1000} s)`); break; }
    if (f.size !== undefined && f.size > limits.fileBytes) { tooBig++; continue; }
    if (f.size !== undefined && bytes + f.size > limits.totalBytes) { capped.add(`bytes (at most ${limits.totalBytes / 1024 / 1024} MiB)`); break; }
    const text = await fs.read(f.path).catch(() => undefined);
    if (typeof text !== "string") { failed++; continue; }
    if (text.length > limits.fileBytes) { tooBig++; continue; }
    if (bytes + text.length > limits.totalBytes) { capped.add(`bytes (at most ${limits.totalBytes / 1024 / 1024} MiB)`); break; }
    bytes += text.length;
    files.push({ path: f.path, text });
  }
  return { files, bytes, configs, capped: [...capped], tooBig, failed, figs, figsOver };
}

// ---- parsing -------------------------------------------------------------------------------------------------------------

export type Decl = { prop: string; value: string; line: number; context: string[] };

/** Comments blanked (newlines kept, so lines still count); `//` line comments too for SCSS / Less (not inside parentheses or strings). */
function blankComments(s: string, lineComments: boolean): string {
  const out = s.split("");
  let q = "", depth = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) { if (c === "\\") i++; else if (c === q || c === "\n") q = ""; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === "(") depth++;
    else if (c === ")") depth = Math.max(0, depth - 1);
    else if (c === "/" && s[i + 1] === "*") {
      const end = s.indexOf("*/", i + 2), stop = end === -1 ? s.length : end + 2;
      for (let j = i; j < stop; j++) if (out[j] !== "\n") out[j] = " ";
      i = stop - 1;
    } else if (lineComments && depth === 0 && c === "/" && s[i + 1] === "/") {
      let j = i;
      for (; j < s.length && s[j] !== "\n"; j++) out[j] = " ";
      i = j - 1;
    }
  }
  return out.join("");
}

const DECL = /^(--[A-Za-z0-9_-]+|\$[A-Za-z_][\w-]*|@[A-Za-z_][\w-]*|-?[A-Za-z][A-Za-z-]*)\s*:\s*([\s\S]*)$/;

/** The declarations of a stylesheet with their line and the preludes of the blocks around them (outermost first). */
export function parseStyles(text: string, lang: "css" | "scss" | "less" = "css", firstLine = 1): Decl[] {
  const s = blankComments(text, lang !== "css");
  const out: Decl[] = [];
  const stack: string[] = [];
  let start = 0, line = firstLine, at = -1, q = "", depth = 0;
  const flush = (end: number) => {
    const raw = s.slice(start, end).trim();
    if (raw && at !== -1) {
      const m = DECL.exec(raw);
      const isVar = !!m && (m[1]!.startsWith("$") || m[1]!.startsWith("@"));
      if (m && (stack.length || isVar)) {
        const value = m[2]!.replace(/\s+/g, " ").replace(/\s*!(?:important|default|global)\s*$/i, "").trim();
        if (value && value.length <= 400) out.push({ prop: m[1]!, value, line: at, context: [...stack] });
      }
    }
    at = -1;
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c === "\n") { line++; continue; }
    if (at === -1 && !/\s/.test(c)) at = line;
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'") { q = c; continue; }
    if (c === "(") { depth++; continue; }
    if (c === ")") { depth = Math.max(0, depth - 1); continue; }
    if (depth) continue;
    if ((c === "#" || c === "@") && s[i + 1] === "{") {
      // an interpolation (#{…} / @{…}): part of the text, not a block
      let d = 0, j = i + 1;
      for (; j < s.length; j++) { if (s[j] === "\n") line++; if (s[j] === "{") d++; else if (s[j] === "}" && --d === 0) break; }
      i = j;
      continue;
    }
    if (c === "{") {
      if (stack.length < 32) stack.push(s.slice(start, i).replace(/\s+/g, " ").trim());
      else stack.push("");
      start = i + 1; at = -1;
    } else if (c === ";") { flush(i); start = i + 1; }
    else if (c === "}") { flush(i); stack.pop(); start = i + 1; }
  }
  flush(s.length);
  return out;
}

/** The <style> blocks of a markup file, with the line each starts on and its language. */
export function styleBlocks(text: string): { css: string; line: number; lang: "css" | "scss" | "less" }[] {
  const out: { css: string; line: number; lang: "css" | "scss" | "less" }[] = [];
  const re = /<style\b([^>]*)>([\s\S]*?)<\/style\s*>/gi;
  for (let m; (m = re.exec(text));) {
    const lang = /\blang\s*=\s*["']?(scss|sass|less)/i.exec(m[1]!)?.[1]?.toLowerCase();
    const before = text.slice(0, m.index + m[0].indexOf(">") + 1);
    out.push({ css: m[2]!, line: before.split("\n").length, lang: lang === "less" ? "less" : lang ? "scss" : "css" });
  }
  return out;
}

const MODE_ATTR = /\[\s*data-(?:theme|mode|color-scheme|color-mode|bs-theme)\s*=\s*["']?([A-Za-z0-9_-]+)["']?\s*\]/gi;
const DARK_CLASS = /\.(?:dark|dark-mode|dark-theme|theme-dark)(?![\w-])/gi;
const LIGHT_CLASS = /\.(?:light|light-mode|light-theme|theme-light)(?![\w-])/gi;
const ROOTISH = /^(?::root|html|:host|body|\*|&|)$/i;
const modeName = (m: string) => { const n = m.toLowerCase(); return n === "light" || n === "default" ? "default" : n; };

/** A declaration's place: its mode, whether it is global (root-like), or undefined where values are not styles (@font-face, @keyframes). */
export function placeOf(context: readonly string[]): { mode: string; global: boolean } | undefined {
  let mode = "default", global = true;
  for (const p of context) {
    if (p.startsWith("@")) {
      if (/^@(?:font-face|keyframes|-[a-z]+-keyframes|counter-style|property|page|mixin|function)\b/i.test(p)) return undefined;
      if (/^@media\b/i.test(p)) { const m = /prefers-color-scheme\s*:\s*(dark|light)/i.exec(p); if (m) mode = modeName(m[1]!); }
      else if (/^@variant\s+(dark|light)\b/i.test(p)) mode = modeName(/^@variant\s+(\w+)/i.exec(p)![1]!);
      else if (!/^@(?:theme|layer|supports|container|media)\b/i.test(p)) global = false; // (@include …, @each …: not known to be global)
      continue; // @theme, @layer, @supports, @container, @media: no selector of their own
    }
    let sel = p;
    sel = sel.replace(MODE_ATTR, (_, m: string) => { mode = modeName(m); return ""; });
    sel = sel.replace(DARK_CLASS, () => { mode = "dark"; return ""; });
    sel = sel.replace(LIGHT_CLASS, () => { mode = "default"; return ""; });
    if (!sel.split(",").every((part) => ROOTISH.test(part.trim()))) global = false;
  }
  return { mode, global };
}

// ---- collecting ----------------------------------------------------------------------------------------------------------

export type Use = { value: string; count: number; at: string[]; roles: Record<string, number> };
export type VarFact = { name: string; kind: "css" | "scss" | "less"; values: Record<string, { value: string; at: string; global: boolean }> };
export type Facts = {
  files: number; decls: number;
  vars: Map<string, VarFact>;
  /** Declarations of variables by place. */
  varDecls: { global: number; scoped: number; modes: Record<string, number> };
  colors: Map<string, Use>; fonts: Map<string, Use>; weights: Map<string, Use>; fontSizes: Map<string, Use>;
  spaces: Map<string, Use>; radii: Map<string, Use>; shadows: Map<string, Use>; durations: Map<string, Use>;
  /** Literal colors seen in another mode's context (not suggested). */
  modeColors: number;
};

const HEX = /#[0-9a-fA-F]{3,8}(?![0-9a-zA-Z_-])/g;
const COLOR_FN = /\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch)\([^()]*\)/gi;
const NAMED_COLORS = new Set(["white", "black", "transparent", "red", "green", "blue", "gray", "grey", "orange", "yellow", "purple", "pink", "silver", "navy", "teal", "maroon", "olive", "lime", "aqua", "fuchsia", "whitesmoke", "gainsboro", "lightgray", "lightgrey", "darkgray", "darkgrey", "dimgray", "slategray", "tomato", "crimson", "gold", "indigo", "coral"]);
const LENGTH = /(?:^|[\s(,])(-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem))(?=$|[\s),])/g;
const TIME = /(?:^|[\s,])((?:\d+(?:\.\d+)?|\.\d+)m?s)(?=$|[\s,])/g;

/** A color literal in one spelling: hex lower-case and 6 or 8 digits, functions without extra spaces. */
export function normColor(c: string): string {
  const t = c.trim().toLowerCase();
  if (/^#[0-9a-f]{3,4}$/.test(t)) return `#${[...t.slice(1)].map((x) => x + x).join("")}`;
  if (t.startsWith("#")) return t;
  return t.replace(/\s*([(),/])\s*/g, "$1").replace(/,/g, ", ").replace(/\s+/g, " ");
}
const withoutVars = (v: string) => { let s = v; for (let i = 0; i < 8 && /var\(/i.test(s); i++) s = s.replace(/var\([^()]*\)/gi, " "); return s; };
const colorsIn = (v: string): string[] => {
  const s = withoutVars(v);
  const found = [...(s.match(HEX) ?? []), ...(s.match(COLOR_FN) ?? [])].filter((c) => !/^#[0-9a-f]{5}$|^#[0-9a-f]{7}$/i.test(c));
  for (const w of s.toLowerCase().split(/[\s,()/]+/)) if (NAMED_COLORS.has(w) && w !== "transparent") found.push(w);
  return found;
};
const roleOf = (prop: string) => /^(?:color|-webkit-text-fill-color|caret-color)$/.test(prop) ? "text"
  : /^background(?:-color)?$/.test(prop) ? "bg" : /^(?:border|outline)(?:-|$)/.test(prop) ? "border" : "other";

export function newFacts(): Facts {
  return {
    files: 0, decls: 0, vars: new Map(), varDecls: { global: 0, scoped: 0, modes: {} },
    colors: new Map(), fonts: new Map(), weights: new Map(), fontSizes: new Map(), spaces: new Map(), radii: new Map(), shadows: new Map(), durations: new Map(), modeColors: 0,
  };
}
function bump(map: Map<string, Use>, value: string, at: string, role?: string) {
  let u = map.get(value);
  if (!u) { if (map.size >= 5000) return; u = { value, count: 0, at: [], roles: {} }; map.set(value, u); }
  u.count++;
  if (u.at.length < EXAMPLES) u.at.push(at);
  if (role) u.roles[role] = (u.roles[role] ?? 0) + 1;
}

/** One file's declarations into `facts`. */
export function collectFile(facts: Facts, path: string, text: string): void {
  facts.files++;
  const parts = STYLE_EXT.test(path)
    ? [{ css: text, line: 1, lang: (/\.scss$/i.test(path) ? "scss" : /\.less$/i.test(path) ? "less" : "css") as "css" | "scss" | "less" }]
    : styleBlocks(text);
  for (const part of parts) for (const d of parseStyles(part.css, part.lang, part.line)) {
    facts.decls++;
    const place = placeOf(d.context);
    if (!place) continue;
    const at = `${path}:${d.line}`;
    const kind = d.prop.startsWith("--") ? "css" : d.prop.startsWith("$") ? "scss" : d.prop.startsWith("@") ? "less" : undefined;
    if (kind) {
      const name = d.prop.replace(/^(?:--|\$|@)/, "");
      const key = `${kind}:${name}`;
      // a custom property under another selector belongs to that component: counted, not a token (preprocessor
      // variables have no selector scope worth keeping)
      if (kind === "css" && !place.global) { facts.varDecls.scoped++; continue; }
      let v = facts.vars.get(key);
      if (!v) { if (facts.vars.size >= MAX_VARS) continue; v = { name, kind, values: {} }; facts.vars.set(key, v); }
      facts.varDecls.global++;
      if (place.mode !== "default") facts.varDecls.modes[place.mode] = (facts.varDecls.modes[place.mode] ?? 0) + 1;
      v.values[place.mode] ??= { value: d.value, at, global: true };
      continue;
    }
    const prop = d.prop.toLowerCase(), value = d.value;
    if (/var\(\s*--|[$@]\{?[A-Za-z_]/.test(value) && !/^(?:color|background|border|outline|fill|stroke|box-shadow)/.test(prop)) continue;
    const dflt = place.mode === "default";
    if (/^(?:color|background|background-color|border|border-(?:top|right|bottom|left)(?:-color)?|border-color|outline|outline-color|fill|stroke|text-decoration-color|caret-color|accent-color|-webkit-text-fill-color|column-rule-color)$/.test(prop)) {
      for (const c of colorsIn(value)) { if (dflt) bump(facts.colors, normColor(c), at, roleOf(prop)); else facts.modeColors++; }
    }
    if (!dflt) continue;
    if (prop === "font-family" && !/var\(/i.test(value)) bump(facts.fonts, value.replace(/\s*,\s*/g, ", "), at);
    else if (prop === "font-weight" && /^(?:\d{3}|bold|normal)$/i.test(value)) bump(facts.weights, value.toLowerCase() === "bold" ? "700" : value.toLowerCase() === "normal" ? "400" : value, at);
    else if (prop === "font-size") { const m = /^(-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem))$/.exec(value); if (m) bump(facts.fontSizes, m[1]!, at); }
    else if (/^(?:padding|margin|gap|row-gap|column-gap)(?:-(?:top|right|bottom|left|inline|block)(?:-start|-end)?)?$/.test(prop)) {
      for (const m of withoutVars(value).matchAll(LENGTH)) if (!m[1]!.startsWith("-") && parseFloat(m[1]!) !== 0) bump(facts.spaces, m[1]!, at);
    } else if (/^border(?:-(?:top|bottom)-(?:left|right))?-radius$/.test(prop)) {
      for (const m of withoutVars(value).matchAll(LENGTH)) if (parseFloat(m[1]!) !== 0) bump(facts.radii, m[1]!, at);
    } else if (prop === "box-shadow" && !/var\(|^none$/i.test(value)) bump(facts.shadows, value, at);
    else if (/^(?:transition|transition-duration|animation|animation-duration)$/.test(prop)) {
      for (const m of value.matchAll(TIME)) if (parseFloat(m[1]!) !== 0) bump(facts.durations, m[1]!, at);
    }
  }
}

export function collect(files: readonly StyleFile[]): Facts {
  const facts = newFacts();
  for (const f of files) collectFile(facts, f.path, f.text);
  return facts;
}

// ---- inferring -----------------------------------------------------------------------------------------------------------

const NUMBER = /^-?(?:\d+(?:\.\d+)?|\.\d+)$/;
const GENERIC_FONT = /(?:^|,\s*)(?:serif|sans-serif|monospace|cursive|fantasy|system-ui|ui-serif|ui-sans-serif|ui-monospace|ui-rounded)\s*(?:,|$)/i;
const EASE_WORD = /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end)$/;

/** Split at commas outside parentheses. */
const topCommas = (v: string): string[] => {
  const out: string[] = []; let d = 0, start = 0;
  for (let i = 0; i < v.length; i++) { const c = v[i]; if (c === "(") d++; else if (c === ")") d--; else if (c === "," && d === 0) { out.push(v.slice(start, i)); start = i + 1; } }
  out.push(v.slice(start));
  return out.map((s) => s.trim());
};

/** A CSS value as the `$value` of `type`, when system.ts's grammar accepts it. */
export function asType(type: TokenType, raw: string): unknown {
  const v = raw.trim();
  let out: unknown;
  switch (type) {
    case "color": out = v; break;
    case "dimension": out = v; break;
    case "duration": out = v; break;
    case "number": out = NUMBER.test(v) ? Number(v) : undefined; break;
    case "fontWeight": out = /^\d+$/.test(v) ? Number(v) : v.toLowerCase(); break;
    case "fontFamily": out = topCommas(v).map((n) => n.replace(/^(["'])(.*)\1$/, "$2").trim()); break;
    case "gradient": out = v; break; // (Stage 4.6d: system.ts's gradient grammar decides)
    case "cubicBezier": {
      const m = /^cubic-bezier\(([^()]*)\)$/i.exec(v);
      out = m ? m[1]!.split(",").map((n) => (NUMBER.test(n.trim()) ? Number(n) : NaN)) : v;
      break;
    }
    case "shadow": {
      const layers = topCommas(v).map((l) => {
        const bits: string[] = l.match(/[a-z-]+\([^()]*\)|[^\s]+/gi) ?? [];
        const inset = bits.includes("inset");
        const rest = bits.filter((b) => b !== "inset");
        const lens = rest.filter((b) => /^-?(?:\d+(?:\.\d+)?|\.\d+)(?:px|rem|em)?$/.test(b));
        const colors = rest.filter((b) => !lens.includes(b));
        if (lens.length < 2 || lens.length > 4 || colors.length !== 1) return undefined;
        const [offsetX, offsetY, blur = "0", spread = "0"] = lens;
        return { color: colors[0], offsetX, offsetY, blur, spread, ...(inset ? { inset: true } : {}) };
      });
      out = layers.every(Boolean) ? (layers.length === 1 ? layers[0] : layers) : undefined;
      break;
    }
  }
  return out !== undefined && tokenCss(type, out) !== undefined ? out : undefined;
}

/** The type of a variable's value (its name helps), with the `$value`; undefined when no type of the system fits. */
export function inferType(name: string, raw: string): { type: TokenType; value: unknown } | undefined {
  const n = name.toLowerCase(), v = raw.trim();
  const tries: TokenType[] = [];
  if (/weight/.test(n)) tries.push("fontWeight");
  if (/font|family|typeface/.test(n) && !/size|weight|height|spacing|leading|tracking/.test(n)) tries.push("fontFamily");
  if (/shadow|elevation/.test(n)) tries.push("shadow");
  if (/ease|easing|timing|bezier|curve/.test(n) || /^cubic-bezier\(/i.test(v) || EASE_WORD.test(v)) tries.push("cubicBezier");
  if (/^(?:\d+(?:\.\d+)?|\.\d+)m?s$/.test(v)) tries.push("duration");
  if (/^(?:repeating-)?(?:linear|radial|conic)-gradient\(/i.test(v)) tries.push("gradient");
  if (/^#[0-9a-f]+$/i.test(v) || /^(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\(/i.test(v) || NAMED_COLORS.has(v.toLowerCase())) tries.push("color");
  if (NUMBER.test(v)) tries.push("number");
  else if (/^-?(?:\d+(?:\.\d+)?|\.\d+)[a-z%]+$/i.test(v)) tries.push("dimension");
  if (/["',]/.test(v) && GENERIC_FONT.test(v)) tries.push("fontFamily");
  for (const type of tries) {
    const value = asType(type, v);
    if (value !== undefined) return { type, value };
  }
  return undefined;
}

/** A variable's path: `a-b-c` → [a, b-c] (joined by "-" it is the same variable name), `x` → [x]. */
export function pathOf(name: string): string[] | undefined {
  const i = name.indexOf("-");
  const path = i > 0 && i < name.length - 1 ? [name.slice(0, i), name.slice(i + 1)] : [name];
  return path.every((s) => SEGMENT.test(s)) ? path : undefined;
}

export type DraftToken = { path: string[]; type: TokenType; from: string; modes: Record<string, unknown> };
export type Draft = {
  tokens: DraftToken[];
  /** tokens.json and tokens.<mode>.json as text (after the size cut). */
  files: Record<string, string>;
  modes: string[];
  fromVars: number; suggested: number;
  /** Tokens from Figma files (Stage 4.7t). */
  fromFig: number;
  dropped: { count: number; first: string[] };
  /** Tokens left out to keep the answer within its size. */
  cut: number;
};

const REF_CSS = /^var\(\s*--([A-Za-z0-9_-]+)\s*\)$/;
const REF_PRE = /^[$@]([A-Za-z_][\w-]*)$/;

/** The draft from the facts and the Figma files' tokens (see the head comment). */
export async function inferDraft(facts: Facts, outMax = SCAN_LIMITS.out, figs: readonly FigTokens[] = []): Promise<Draft> {
  const dropped = { count: 0, first: [] as string[] };
  const drop = (what: string) => { dropped.count++; if (dropped.first.length < 6) dropped.first.push(clip(what, 90)); };
  const tokens: DraftToken[] = [];
  const byKey = new Map<string, DraftToken>(); // `${kind}:${name}` → token
  const taken = new Set<string>(); // the cssVar names (path joined by "-")
  const groups = new Set<string>(), leaves = new Set<string>(); // dotted: every group (each prefix of a token) and token
  const leafAbove = (path: string[]) => { for (let i = 1; i < path.length; i++) { const p = path.slice(0, i).join("."); if (leaves.has(p)) return p; } return undefined; };
  const claim = (path: string[]) => {
    const flat = path.join("-"), dotted = path.join(".");
    if (taken.has(flat) || groups.has(dotted) || leafAbove(path)) return false;
    taken.add(flat);
    leaves.add(dotted);
    for (let i = 1; i < path.length; i++) groups.add(path.slice(0, i).join("."));
    return true;
  };
  const clash = (path: string[]) => taken.has(path.join("-")) ? "the name is taken"
    : groups.has(path.join(".")) ? `clashes with the group ${path.join(".")} (a token cannot also be a group)`
    : `clashes with the token ${leafAbove(path)} (a token cannot also be a group)`;
  const modeCount = new Map<string, number>();
  // (Stage 4.7t) the Figma files' tokens first: the design's own names
  for (const f of figs) for (const t of f.tokens) {
    const shown = `${t.path.join(".")} (${clip(t.from, 60)})`;
    if (!t.path.length || t.path.length > 13 || !t.path.every((s) => SEGMENT.test(s))) { drop(`${shown}: a name the system does not take`); continue; }
    if (!claim(t.path)) { drop(`${shown}: ${clash(t.path)}`); continue; }
    const modes: Record<string, unknown> = { default: t.modes.default };
    for (const [m, v] of Object.entries(t.modes)) {
      if (m === "default") continue;
      if (!MODE.test(m)) { drop(`${t.path.join(".")} in mode ${clip(m, 30)}: not a mode name`); continue; }
      modes[m] = v;
      modeCount.set(m, (modeCount.get(m) ?? 0) + 1);
    }
    tokens.push({ path: t.path, type: t.type, from: t.from, modes });
  }
  const fromFig = tokens.length;
  // custom properties first, then SCSS / Less variables whose name is not taken
  const vars = [...facts.vars.values()].sort((a, b) => (a.kind === "css" ? 0 : 1) - (b.kind === "css" ? 0 : 1));
  const aliases: { v: VarFact; path: string[]; to: string }[] = [];
  for (const v of vars) {
    const shown = `${v.kind === "css" ? "--" : v.kind === "scss" ? "$" : "@"}${v.name}`;
    const d = v.values.default;
    if (!d) { drop(`${shown}: only in a mode (${Object.keys(v.values).join(", ")}), not in the default`); continue; }
    const path = pathOf(v.name);
    if (!path) { drop(`${shown}: a name the system does not take`); continue; }
    const ref = (v.kind === "css" ? REF_CSS : REF_PRE).exec(d.value);
    if (ref) {
      if (!claim(path)) { drop(`${shown}: ${clash(path)}`); continue; }
      aliases.push({ v, path, to: `${v.kind}:${ref[1]}` });
      continue;
    }
    const t = inferType(v.name, d.value);
    if (!t) { drop(`${shown}: ${d.value} (not a value the system takes)`); continue; }
    if (!claim(path)) { drop(`${shown}: ${clash(path)}`); continue; }
    const tok: DraftToken = { path, type: t.type, from: d.at, modes: { default: t.value } };
    tokens.push(tok);
    byKey.set(`${v.kind}:${v.name}`, tok);
  }
  // references: their target's type (chains resolved in turns)
  for (let turn = 0, more = true; more && turn < 32; turn++) {
    more = false;
    for (let i = aliases.length - 1; i >= 0; i--) {
      const a = aliases[i]!, target = byKey.get(a.to);
      if (!target) continue;
      const tok: DraftToken = { path: a.path, type: target.type, from: a.v.values.default!.at, modes: { default: `{${target.path.join(".")}}` } };
      tokens.push(tok);
      byKey.set(`${a.v.kind}:${a.v.name}`, tok);
      aliases.splice(i, 1);
      more = true;
    }
  }
  for (const a of aliases) drop(`${a.v.kind === "css" ? "--" : "$"}${a.v.name}: refers to ${a.to.slice(a.to.indexOf(":") + 1)}, which is not a token here`);
  // the other modes' values
  for (const v of vars) {
    const tok = byKey.get(`${v.kind}:${v.name}`);
    if (!tok) continue;
    for (const [mode, mv] of Object.entries(v.values)) {
      if (mode === "default") continue;
      if (!MODE.test(mode)) { drop(`${v.name} in mode ${clip(mode, 30)}: not a mode name`); continue; }
      const ref = (v.kind === "css" ? REF_CSS : REF_PRE).exec(mv.value);
      const target = ref ? byKey.get(`${v.kind}:${ref[1]}`) : undefined;
      const value = ref ? (target && target.type === tok.type ? `{${target.path.join(".")}}` : undefined) : asType(tok.type, mv.value);
      if (value === undefined) { drop(`${v.name} in mode ${mode}: ${mv.value} (not a ${tok.type})`); continue; }
      if (JSON.stringify(value) === JSON.stringify(tok.modes.default)) continue;
      tok.modes[mode] = value;
      modeCount.set(mode, (modeCount.get(mode) ?? 0) + 1);
    }
  }
  const fromVars = tokens.length;

  // few variables: the most used literals as suggestions (not with a Figma file's tokens: they are the design)
  let suggested = 0;
  if (fromVars - fromFig < FEW && !fromFig) {
    // a value some token already has is not suggested again
    const sig = (type: TokenType, value: unknown) => { const css = tokenCss(type, value) ?? ""; return `${type}:${type === "color" ? normColor(css) : css.toLowerCase()}`; };
    const known = new Set(tokens.map((t) => sig(t.type, t.modes.default)));
    const top = (m: Map<string, Use>, n: number) => [...m.values()].sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1)).slice(0, n);
    /** `name(k)` the k-th candidate name (k = 1, 2, …): the first free one is used. */
    const add = (group: string, name: (k: number) => string, type: TokenType, u: Use) => {
      const value = asType(type, u.value);
      if (value === undefined) { drop(`${clip(u.value, 50)}: not a ${type}`); return; }
      if (known.has(sig(type, value))) return;
      for (let k = 1; k < 100; k++) {
        const nm = name(k);
        if (!claim([group, nm])) continue;
        tokens.push({ path: [group, nm], type, from: u.at[0] ?? "", modes: { default: value } });
        known.add(sig(type, value));
        suggested++;
        return;
      }
    };
    for (const u of top(facts.colors, 16)) {
      const role = Object.entries(u.roles).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "other";
      add("color", role === "other" ? (k) => `c${k}` : (k) => (k === 1 ? role : `${role}-${k}`), "color", u);
    }
    for (const u of top(facts.fonts, 3)) {
      const kind = /monospace|mono\b|courier|consolas|menlo/i.test(u.value) ? "mono" : /(?:^|,\s*)serif\s*(?:,|$)|georgia|times/i.test(u.value) ? "serif" : "sans";
      add("font", (k) => (k === 1 ? kind : `${kind}-${k}`), "fontFamily", u);
    }
    for (const u of top(facts.weights, 6).sort((a, b) => Number(a.value) - Number(b.value))) add("font", (k) => (k === 1 ? `weight-${u.value}` : `weight-${u.value}-${k}`), "fontWeight", u);
    const px = (s: string) => parseFloat(s) * (s.endsWith("rem") ? 16 : 1);
    const ms = (s: string) => parseFloat(s) * (s.endsWith("ms") ? 1 : 1000);
    // a scale: numbered from the smallest (the next free numbers when some are taken)
    const scale = (list: Use[], group: string, prefix: string, type: TokenType) => { let n = 0; for (const u of list) add(group, () => `${prefix}${++n}`, type, u); };
    scale(top(facts.fontSizes, 8).sort((a, b) => px(a.value) - px(b.value)), "font", "size-", "dimension");
    scale(top(facts.spaces, 10).sort((a, b) => px(a.value) - px(b.value)), "space", "", "dimension");
    scale(top(facts.radii, 5).sort((a, b) => px(a.value) - px(b.value)), "radius", "", "dimension");
    scale(top(facts.shadows, 4), "shadow", "", "shadow");
    scale(top(facts.durations, 4).sort((a, b) => ms(a.value) - ms(b.value)), "motion", "duration-", "duration");
  }

  // modes: the most used first, at most MAX_MODES with the default
  const modes = ["default", ...[...modeCount].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, MAX_MODES - 1).map(([m]) => m)];
  for (const [m] of modeCount) if (!modes.includes(m)) drop(`mode ${m}: more than ${MAX_MODES} modes`);

  // what system.ts says of it, left out until it says nothing; then within the answer's size
  let kept = tokens, cut = 0;
  let files = render(kept, modes);
  for (let turn = 0; turn < 6; turn++) {
    const bad = await problems(files);
    if (!bad.size) break;
    for (const [name, why] of bad) { const t = kept.find((x) => x.path.join(".") === name); if (t) drop(`${t.path.join("-")}: ${clip(why, 70)}`); }
    kept = kept.filter((t) => !bad.has(t.path.join(".")));
    files = render(kept, modes);
  }
  const size = (f: Record<string, string>) => Object.values(f).reduce((s, x) => s + x.length, 0);
  for (let turn = 0; size(files) > outMax && kept.length && turn < 40; turn++) {
    const keep = Math.floor(kept.length * Math.min(0.9, outMax / size(files)));
    cut += kept.length - keep;
    kept = kept.slice(0, keep);
    files = render(kept, modes);
    const bad = await problems(files);
    if (bad.size) { cut += bad.size; kept = kept.filter((t) => !bad.has(t.path.join("."))); files = render(kept, modes); }
  }
  const usedModes = modes.filter((m) => m === "default" || files[`tokens.${m}.json`]);
  const idx = (t: DraftToken) => tokens.indexOf(t);
  return {
    tokens: kept, files, modes: usedModes, fromFig: kept.filter((t) => idx(t) < fromFig).length,
    fromVars: kept.filter((t) => idx(t) >= fromFig && idx(t) < fromVars).length, suggested: kept.filter((t) => idx(t) >= fromVars).length, dropped, cut,
  };
}

type Tree = Map<string, Tree | string>;
/** The draft's files: groups over several lines (each level indented two more), one token per line. */
function render(tokens: readonly DraftToken[], modes: readonly string[]): Record<string, string> {
  const files: Record<string, string> = {};
  for (const mode of modes) {
    const list = tokens.filter((t) => mode === "default" || t.modes[mode] !== undefined);
    if (!list.length) continue;
    const tree: Tree = new Map();
    for (const t of list) {
      const tok = JSON.stringify(mode === "default" ? { $type: t.type, $value: t.modes.default } : { $value: t.modes[mode] });
      let at = tree;
      for (const seg of t.path.slice(0, -1)) {
        let g = at.get(seg);
        if (typeof g !== "object") { g = new Map(); at.set(seg, g); }
        at = g;
      }
      at.set(t.path.at(-1)!, tok);
    }
    const write = (t: Tree, pad: string): string => [...t].map(([k, v]) => typeof v === "string" ? `${pad}${JSON.stringify(k)}: ${v}`
      : `${pad}${JSON.stringify(k)}: {\n${write(v, `${pad}  `)}\n${pad}}`).join(",\n");
    files[mode === "default" ? "tokens.json" : `tokens.${mode}.json`] = `{\n${write(tree, "  ")}\n}\n`;
  }
  return files;
}

/** The tokens system.ts reports an error for (name → message), loading the draft from memory. */
async function problems(files: Record<string, string>): Promise<Map<string, string>> {
  const sys = await loadSystem({ read: async (n) => files[n], list: async () => Object.keys(files) });
  const out = new Map<string, string>();
  for (const e of sys?.errors ?? []) if (e.token && !out.has(e.token)) out.set(e.token, e.message);
  return out;
}

// ---- the answer ----------------------------------------------------------------------------------------------------------

/** A Figma file the scan found: its line for the answer, or why it could not be read. */
export type FigRead = { path: string; line?: string; error?: string; tokens: number };
export type ScanResult = { read: ReadResult; facts: Facts; draft: Draft; figs: FigRead[] };

/**
 * The .fig files of `read` through `fs.readBytes`, decoded (src/design/fig.ts; one at a time, each bounded) in a worker
 * with a hard deadline (src/design/fig-run.ts, Stage 4.7x): the server's main thread never runs the decoder.
 */
export async function readFigs(fs: ScanFs, read: ReadResult, limits = FIG_LIMITS): Promise<{ figs: FigRead[]; tokens: FigTokens[] }> {
  const figs: FigRead[] = [], tokens: FigTokens[] = [];
  for (const f of read.figs) {
    if (f.size !== undefined && f.size > limits.file) { figs.push({ path: f.path, error: `it is ${f.size} bytes, more than the ${limits.file} the scan reads`, tokens: 0 }); continue; }
    if (!fs.readBytes) { figs.push({ path: f.path, error: "not read here", tokens: 0 }); continue; }
    const bytes = await fs.readBytes(f.path).catch(() => undefined);
    if (!bytes) { figs.push({ path: f.path, error: "it could not be read", tokens: 0 }); continue; }
    try {
      const t = await readFigIsolated(bytes, f.path, limits);
      tokens.push(t);
      figs.push({ path: f.path, line: t.line, tokens: t.tokens.length });
    } catch (e: any) {
      figs.push({ path: f.path, error: e instanceof FigError ? e.message : clip(String(e?.message ?? e).replace(/\s+/g, " "), 160), tokens: 0 });
    }
  }
  return { figs, tokens };
}

export async function scanStyles(fs: ScanFs, limits: ScanLimits = SCAN_LIMITS): Promise<ScanResult> {
  const read = await readStyles(fs, limits);
  const facts = collect(read.files);
  const { figs, tokens } = await readFigs(fs, read);
  return { read, facts, figs, draft: await inferDraft(facts, limits.out, tokens) };
}

const top = (m: Map<string, Use>, n: number) => [...m.values()].sort((a, b) => b.count - a.count || (a.value < b.value ? -1 : 1)).slice(0, n);
const useText = (u: Use) => {
  const role = Object.entries(u.roles).sort((a, b) => b[1] - a[1])[0]?.[0];
  return `${clip(u.value, 50)} (${u.count}×${role && role !== "other" ? `, ${role}` : ""}${u.at[0] ? `, e.g. ${u.at[0]}` : ""})`;
};

/** The design tool's answer (see the head comment); `existing`: the folder already has a system. */
export function scanSummary(r: ScanResult, existing = false): string {
  const { read, facts: f, draft: d } = r;
  const kinds = new Map<string, number>();
  for (const x of read.files) { const e = /\.([a-z]+)$/i.exec(x.path)?.[1]?.toLowerCase() ?? "?"; kinds.set(e, (kinds.get(e) ?? 0) + 1); }
  const kb = (n: number) => (n < 1024 ? `${n} B` : `${(n / 1024).toFixed(1)} KB`);
  const lines = [`Design system draft from the project's styles (a static read of the files; nothing was written).`];
  if (existing) lines.push(`Note: ${SYSTEM_DIR}/tokens.json already exists; this draft is for comparison. Do not replace it without the user's word.`);
  lines.push(`Read: ${read.files.length} files${kinds.size ? ` (${[...kinds].map(([k, n]) => `${n} .${k}`).join(", ")})` : ""}, ${kb(read.bytes)}.${read.capped.length ? ` Capped: ${read.capped.join(", ")} — the rest was not read.` : ""}${read.tooBig ? ` ${read.tooBig} larger than ${SCAN_LIMITS.fileBytes / 1024} KiB skipped.` : ""}${read.failed ? ` ${read.failed} could not be read.` : ""}`);
  for (const f of r.figs ?? []) lines.push(f.line ?? `Figma: ${f.path} could not be read: ${f.error}.`);
  if (read.figsOver) lines.push(`Figma: ${read.figsOver} more .fig files not read (at most ${FIG_COUNT}, nearest first).`);
  if (read.configs.length) lines.push(`Tailwind config (not read: a JS config is not run): ${read.configs.slice(0, 5).join(", ")}. Its theme is in the draft only where a stylesheet declares it (Tailwind v4 @theme).`);
  if (!read.files.length && !d.tokens.length) { lines.push("No stylesheets (.css, .scss, .less), <style> blocks (.html, .vue, .svelte) or Figma files with tokens (.fig) were found: there is nothing to draft from. Ask the user for the colors, type and spacing they want, or write the system from the design skill's references/design-system.md."); return lines.join("\n"); }
  const vd = f.varDecls;
  const modeDecls = Object.entries(vd.modes).map(([m, n]) => `${m} ${n}`).join(", ");
  lines.push(`Found: ${f.vars.size} variables (${vd.global} global declarations, ${vd.scoped} under other selectors, not taken${modeDecls ? `; in modes: ${modeDecls}` : ""}); literal values: ${f.colors.size} colors, ${f.fonts.size} font families, ${f.weights.size} weights, ${f.fontSizes.size} font sizes, ${f.spaces.size} spacings, ${f.radii.size} radii, ${f.shadows.size} shadows, ${f.durations.size} durations${f.modeColors ? ` (and ${f.modeColors} colors in other modes)` : ""}.`);
  const cs = top(f.colors, 8);
  if (cs.length) lines.push(`Most used colors: ${cs.map(useText).join("; ")}.`);
  const fs = top(f.fonts, 3);
  if (fs.length) lines.push(`Fonts: ${fs.map(useText).join("; ")}.`);
  const total = d.tokens.length;
  lines.push(`Draft: ${total} tokens (${d.fromFig ? `${d.fromFig} from Figma, ` : ""}${d.fromVars} from variables${d.suggested ? `, ${d.suggested} suggested from the most used literal values` : ""}); modes: ${d.modes.join(", ")}.${d.dropped.count ? ` Left out: ${d.dropped.count} (values the system does not take, such as calc() or a gradient with var(), or references to them).` : ""}${d.cut ? ` Truncated: ${d.cut} more tokens left out to keep this answer short.` : ""}`);
  if (d.dropped.first.length) lines.push(...d.dropped.first.map((x) => `- left out: ${x}`));
  if (!total) { lines.push("Nothing in the styles makes a token. Ask the user for the colors, type and spacing they want."); return lines.join("\n"); }
  for (const [name, text] of Object.entries(d.files)) lines.push(`${SYSTEM_DIR}/${name}:`, "```json", text.trimEnd(), "```");
  if (d.suggested) lines.push("The suggested tokens have neutral names (color.c1, space.1, …): rename them by their role (color.text.default, color.bg.surface, space.sm) when you show the draft.");
  lines.push(`Next: show the user this draft (what it took from where, what you would rename or merge) and ask. Only after they agree, write ${SYSTEM_DIR}/tokens.json${Object.keys(d.files).length > 1 ? ` and ${Object.keys(d.files).filter((n) => n !== "tokens.json").join(", ")}` : ""} with your file tools, then call design({action: "system"}) and fix what it reports.`);
  return lines.join("\n");
}
