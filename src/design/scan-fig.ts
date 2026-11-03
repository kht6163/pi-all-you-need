// What a Figma `.fig` file says about a design system, as the scan's draft tokens (Stage 4.7t, D232; adapted from
// pi-pocket (MIT) release/0.28.0 #212 1b91a7ba, src/server/design/scan-fig.ts and scan-fig-nodes.ts): the variables of
// its collections (the first mode of a collection is the default; a mode named for dark is "dark"; any other mode is a
// mode of its own, by its name made a mode name), the aliases between them (a reference {a.b}), and its text, effect
// and paint styles (typography, shadow, color). A name Figma nests with slashes becomes a path of safe segments:
// "Colors/Brand/Primary" is color.brand.primary. Layers, frames, components and images are not imported (the note says
// how many there were). Everything read is untrusted: a name is made a segment (SEGMENT), a value that the token
// grammar cannot hold makes no token, and the draft is checked by system.ts's loadSystem afterwards (scan.ts).
import type { FigDecoded, Obj } from "./fig.ts";
import type { TokenType } from "./system.ts";

export type FigToken = { path: string[]; type: TokenType; from: string; modes: Record<string, unknown> };
export type FigTokens = {
  /** The file, relative to the scanned folder. */
  file: string;
  tokens: FigToken[];
  /** Mode names in the order met (not "default"). */
  modes: string[];
  /** What was read and what was not: one line for the answer (untrusted text, made of counts and mode names). */
  line: string;
};

const asObj = (v: unknown): Obj | undefined => (v && typeof v === "object" && !Array.isArray(v) && !(v instanceof Uint8Array) ? (v as Obj) : undefined);
const asList = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const asText = (v: unknown): string => (typeof v === "string" ? v : "");
const asNum = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;
const enumText = (v: unknown) => asText(v).toUpperCase();

/** A GUID as session:local, how one node names another. */
function guidOf(v: unknown): string {
  const g = asObj(v), s = asNum(g?.sessionID), l = asNum(g?.localID);
  return s === undefined || l === undefined ? "" : `${s}:${l}`;
}
/** A Figma color ({r, g, b, a}, each 0–1) as #rrggbb, or #rrggbbaa with an alpha. */
export function colorOf(v: unknown): string | undefined {
  const c = asObj(v);
  const r = asNum(c?.r), g = asNum(c?.g), b = asNum(c?.b), a = asNum(c?.a) ?? 1;
  if (r === undefined || g === undefined || b === undefined) return undefined;
  const hx = (x: number) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, "0");
  return `#${hx(r)}${hx(g)}${hx(b)}${a >= 1 ? "" : hx(a)}`;
}
/** A name's part as a segment: lower case, a-z 0-9 - _, at most 40. */
export function slug(s: string): string {
  return s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/-{2,}/g, "-").replace(/^[-_]+|[-_]+$/g, "").slice(0, 40).replace(/-+$/, "");
}
/** A Figma mode name as a mode name of the system (MODE). */
export function modeNameOf(name: string): string {
  const m = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 32).replace(/-+$/, "");
  return m || "mode";
}
const isDark = (name: string) => /(?:^|[^a-z])dark(?:[^a-z]|$)/i.test(name);

// ---- names -------------------------------------------------------------------------------------------------------------

const RESERVED = new Set(["__proto__", "constructor", "prototype"]);
/** Words that name what a group holds and are not part of the name: Colors/Brand is color.brand. */
const GROUP_WORDS: Record<string, RegExp> = {
  color: /^(?:colou?rs?|palettes?|themes?|swatches)$/,
  type: /^(?:text-?styles?|typography|type-?styles?|types?)$/,
  shadow: /^(?:effects?|shadow-?styles?|shadows?|elevations?)$/,
  font: /^(?:fonts?|font-?families|families|typefaces?)$/,
};
type Measure = "length" | "number" | "duration" | "weight";
/** A group of measurements by the first part of its name, and what its numbers are. */
const MEASURES: [RegExp, string, Measure][] = [
  [/^(?:font-?sizes?|text|type-?scales?|typescale|fs)$/, "font-size", "length"],
  [/^(?:font-?weights?|weights?|fw)$/, "font-weight", "weight"],
  [/^(?:line-?heights?|leading|lh)$/, "line-height", "number"],
  [/^(?:letter-?spacings?|tracking)$/, "letter-spacing", "length"],
  [/^(?:spac(?:e|es|ing)|gaps?|gutters?|pad(?:ding)?|margins?|inset)$/, "space", "length"],
  [/^(?:radii|radius|corners?|rounded)$/, "radius", "length"],
  [/^(?:border-?widths?|borders?|strokes?|stroke-?widths?)$/, "border", "length"],
  [/^(?:sizes?|widths?|heights?|icons?|blurs?)$/, "size", "length"],
  [/^(?:opacity|opacities|alpha)$/, "opacity", "number"],
  [/^(?:durations?|times?|motion|speeds?|transitions?)$/, "duration", "duration"],
  [/^(?:breakpoints?|screens?|bps?)$/, "breakpoint", "length"],
  [/^(?:z|z-?index|layers?)$/, "z", "number"],
];
type Named = { path: string[]; measure: Measure };

/** The group and name of a token from the kind it holds and its Figma name. */
export function nameFor(kind: "color" | "font" | "type" | "shadow" | "number", name: string): Named {
  const parts = name.split(/[/\\>]+/).map(slug).filter((p) => p && p !== "_" && p !== "__").map((p) => (RESERVED.has(p) ? `${p}-token` : p)).slice(0, 4);
  const first = parts[0] ?? "";
  const group = GROUP_WORDS[kind];
  if (group) return { path: [kind, ...(group.test(first) ? parts.slice(1) : parts)], measure: "length" };
  for (const [re, g, measure] of MEASURES) if (re.test(first)) return { path: [g, ...parts.slice(1)], measure };
  return { path: ["number", ...parts], measure: "number" };
}

/** A number as a token's value: a length in px, a plain number, a duration in ms, a weight. */
function numberValue(v: number, m: Measure): unknown {
  const r = Math.round(v * 1000) / 1000;
  return m === "duration" ? `${r}ms` : m === "length" ? `${r}px` : r;
}
const typeFor = (resolved: string, m: Measure, v?: number): TokenType =>
  resolved === "COLOR" ? "color" : resolved !== "FLOAT" ? "fontFamily"
    : m === "duration" ? "duration" : m === "length" ? "dimension" : m === "weight" && v !== undefined && Number.isInteger(v) && v >= 1 && v <= 1000 ? "fontWeight" : "number";
/** A text variable that names a font (the only text a token holds). */
const FONT_NAME = /(?:^|[/\s_-])(?:font|fonts|family|families|typeface)s?(?:[/\s_-]|$)/i;
/** A font family as a value: letters, digits, space, . _ - (system.ts's grammar), at most 60. */
function familyOf(text: string): string | undefined {
  const s = text.replace(/[^\w .-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60).trim();
  return s || undefined;
}
const WEIGHT_WORDS: [RegExp, number][] = [[/thin|hairline/, 100], [/extra-?light|ultra-?light/, 200], [/light/, 300], [/medium/, 500], [/semi-?bold|demi-?bold/, 600], [/extra-?bold|ultra-?bold/, 800], [/black|heavy/, 900], [/bold/, 700], [/regular|normal|book|roman/, 400]];
/** A font style's weight ("Semi Bold Italic" is 600). */
function weightOf(style: string): number | undefined {
  const s = style.toLowerCase().replace(/\s+/g, "-");
  for (const [re, w] of WEIGHT_WORDS) if (re.test(s)) return w;
  return undefined;
}

// ---- the file ----------------------------------------------------------------------------------------------------------

type FigValue = { kind: "color"; value: string } | { kind: "number"; value: number } | { kind: "text"; value: string } | { kind: "alias"; target: string };
type FigVariable = { id: string; name: string; resolved: string; collection: string; values: Map<string, FigValue> };

function valuesOf(node: Obj): Map<string, FigValue> {
  const out = new Map<string, FigValue>();
  for (const item of asList(asObj(node.variableDataValues)?.entries).slice(0, 400)) {
    const e = asObj(item), mode = guidOf(e?.modeID), d = asObj(asObj(e?.variableData)?.value);
    if (!mode || !d) continue;
    const color = colorOf(d.colorValue), num = asNum(d.floatValue), alias = asObj(d.alias);
    const target = alias ? guidOf(alias.guid) || asText(asObj(alias.assetRef)?.key) : "";
    if (color !== undefined) out.set(mode, { kind: "color", value: color });
    else if (num !== undefined) out.set(mode, { kind: "number", value: num });
    else if (typeof d.textValue === "string") out.set(mode, { kind: "text", value: d.textValue });
    else if (target) out.set(mode, { kind: "alias", target });
  }
  return out;
}

function typographyOf(node: Obj): unknown {
  const font = asObj(node.fontName), family = familyOf(asText(font?.family)), size = asNum(node.fontSize);
  if (!family || size === undefined || size <= 0) return undefined;
  const v: Obj = { fontFamily: family, fontSize: numberValue(size, "length") };
  const w = weightOf(asText(font?.style));
  if (w) v.fontWeight = w;
  const lh = asObj(node.lineHeight), lhv = asNum(lh?.value), lhu = enumText(lh?.units);
  if (lhv !== undefined && lhv > 0 && lhu === "PERCENT") v.lineHeight = Math.round(lhv * 10) / 1000;
  else if (lhv !== undefined && lhv > 0 && (lhu === "PIXELS" || lhu === "PIXEL")) v.lineHeight = numberValue(lhv, "length");
  const ls = asObj(node.letterSpacing), lsv = asNum(ls?.value), lsu = enumText(ls?.units);
  if (lsv && lsu === "PERCENT") v.letterSpacing = `${Math.round(lsv * 10) / 1000}em`;
  else if (lsv && (lsu === "PIXELS" || lsu === "PIXEL")) v.letterSpacing = numberValue(lsv, "length");
  return v;
}
function shadowOf(node: Obj): unknown {
  const layers: Obj[] = [];
  for (const item of asList(node.effects).slice(0, 8)) {
    const e = asObj(item), kind = enumText(e?.type), color = colorOf(e?.color), off = asObj(e?.offset);
    const x = asNum(off?.x), y = asNum(off?.y);
    if (!e || !color || x === undefined || y === undefined || e.visible === false || (kind !== "DROP_SHADOW" && kind !== "INNER_SHADOW")) continue;
    layers.push({ color, offsetX: numberValue(x, "length"), offsetY: numberValue(y, "length"), blur: numberValue(Math.max(0, asNum(e.radius) ?? 0), "length"), spread: numberValue(asNum(e.spread) ?? 0, "length"), ...(kind === "INNER_SHADOW" ? { inset: true } : {}) });
  }
  return !layers.length ? undefined : layers.length === 1 ? layers[0] : layers;
}
function paintOf(node: Obj): unknown {
  let color: string | undefined;
  for (const item of asList(node.fillPaints).slice(0, 8)) {
    const p = asObj(item);
    const c = enumText(p?.type) === "SOLID" ? colorOf(p?.color) : undefined;
    // (a paint's opacity multiplies its color's alpha)
    if (c && p?.visible !== false) { const op = asNum(p?.opacity); color = op !== undefined && op < 1 ? colorOf({ ...asObj(p?.color), a: (asNum(asObj(p?.color)?.a) ?? 1) * Math.max(0, op) }) : c; }
  }
  return color;
}

/** Tokens taken from one file at most (Stage 4.7x; a design system has hundreds, the draft keeps fewer). */
export const FIG_TOKENS = 4000;

/** The draft tokens of a decoded .fig, with its line for the answer. */
export function figTokens(decoded: FigDecoded, file: string): FigTokens {
  const nodes = decoded.nodes;
  // collections: their modes in order (the first is the default)
  const collections = new Map<string, { id: string; name: string }[]>();
  for (const n of nodes) {
    const id = guidOf(n.guid);
    if (enumText(n.type) !== "VARIABLE_SET" || !id) continue;
    collections.set(id, asList(n.variableSetModes).flatMap((m) => { const e = asObj(m), mid = guidOf(e?.id); return mid ? [{ id: mid, name: asText(e?.name) }] : []; }));
  }
  const vars: FigVariable[] = [], byKey = new Map<string, string>();
  const tally = { frames: 0, components: 0, instances: 0, layers: 0, text: 0, switches: 0, missing: 0, sameAsDefault: 0, colors: 0, numbers: 0, alias: 0, typography: 0, shadows: 0, paints: 0, unknown: 0 };
  const styleLeft = new Map<string, number>();
  for (const n of nodes) {
    const type = enumText(n.type);
    if (type === "FRAME") tally.frames++;
    else if (type === "SYMBOL" || type === "COMPONENT" || type === "COMPONENT_SET") tally.components++;
    else if (type === "INSTANCE") tally.instances++;
    if (type !== "VARIABLE" && type !== "VARIABLE_SET" && type !== "STYLE") tally.layers++;
    if (type !== "VARIABLE") continue;
    const id = guidOf(n.guid);
    if (!id) continue;
    const set = asObj(n.variableSetID);
    vars.push({ id, name: asText(n.name), resolved: enumText(n.variableResolvedType) || "STRING", collection: set ? guidOf(set.guid) || asText(asObj(set.assetRef)?.key) : "", values: valuesOf(n) });
    if (asText(n.key)) byKey.set(asText(n.key), id);
  }

  // every variable's path first (an alias names another's path)
  const named = new Map<string, Named & { type: TokenType }>();
  const taken = new Set<string>();
  // (Stage 4.7x) a name met again goes on from the last suffix it got: the same answer as counting from -2 each time,
  // without the count growing with every repeat (20,000 variables of one name blocked for 100 s)
  const nextOf = new Map<string, number>();
  const unique = (p: string[]) => {
    const key = p.join(".");
    if (!taken.has(key)) { taken.add(key); return p; }
    let i = nextOf.get(key) ?? 2, q = p;
    for (;; i++) { q = [...p.slice(0, -1), `${p.at(-1)}-${i}`]; if (!taken.has(q.join("."))) break; }
    nextOf.set(key, i + 1);
    taken.add(q.join("."));
    return q;
  };
  for (const v of vars) {
    if (v.resolved === "STRING") tally.text++;
    else if (v.resolved === "BOOLEAN") tally.switches++;
    if (v.resolved !== "COLOR" && v.resolved !== "FLOAT" && !(v.resolved === "STRING" && FONT_NAME.test(v.name))) continue;
    const shape = nameFor(v.resolved === "COLOR" ? "color" : v.resolved === "FLOAT" ? "number" : "font", v.name);
    if (shape.path.length < 2) shape.path.push("base");
    const first = [...v.values.values()][0];
    named.set(v.id, { measure: shape.measure, path: unique(shape.path), type: typeFor(v.resolved, shape.measure, first?.kind === "number" ? first.value : undefined) });
  }
  // a token that is also another token's group moves to <path>.base
  const styles: { kind: string; path: string[]; type: TokenType; value: unknown; name: string }[] = [];
  for (const n of nodes) {
    if (enumText(n.type) !== "STYLE") continue;
    const kind = enumText(n.styleType);
    const value = kind === "TEXT" ? typographyOf(n) : kind === "EFFECT" ? shadowOf(n) : kind === "FILL" ? paintOf(n) : undefined;
    if (value === undefined) { const k = kind.toLowerCase() || "other"; styleLeft.set(k, (styleLeft.get(k) ?? 0) + 1); continue; }
    const shape = nameFor(kind === "TEXT" ? "type" : kind === "EFFECT" ? "shadow" : "color", asText(n.name));
    if (shape.path.length < 2) shape.path.push("base");
    styles.push({ kind, path: unique(shape.path), type: kind === "TEXT" ? "typography" : kind === "EFFECT" ? "shadow" : "color", value, name: asText(n.name) });
  }
  // (every shorter prefix of every path, looked up once per path, Stage 4.7x: was a scan of all paths for each)
  const groupsOf = new Set<string>();
  for (const q of [...[...named.values()].map((x) => x.path), ...styles.map((s) => s.path)]) for (let i = 1; i < q.length; i++) groupsOf.add(q.slice(0, i).join("."));
  const moved = (p: string[]) => (groupsOf.has(p.join(".")) ? [...p, "base"] : p);
  for (const x of named.values()) x.path = moved(x.path);
  for (const s of styles) s.path = moved(s.path);

  const aliasTarget = (t: string) => { const id = byKey.get(t) ?? t; return named.has(id) ? id : undefined; };
  const valueOf = (v: FigVariable, mode: string): unknown => {
    const f = v.values.get(mode), shape = named.get(v.id);
    if (!f || !shape) return undefined;
    if (f.kind === "alias") { const id = aliasTarget(f.target); const to = id ? named.get(id) : undefined; return to && to.type === shape.type ? `{${to.path.join(".")}}` : undefined; }
    if (f.kind === "color") return shape.type === "color" ? f.value : undefined;
    if (f.kind === "number") return shape.type === "fontWeight" ? (Number.isInteger(f.value) && f.value >= 1 && f.value <= 1000 ? f.value : undefined) : shape.type === "color" || shape.type === "fontFamily" ? undefined : numberValue(f.value, shape.measure);
    return shape.type === "fontFamily" ? ((s) => (s ? [s] : undefined))(familyOf(f.value)) : undefined;
  };

  const firstNames = new Set([...collections.values()].map((ms) => (ms[0] ? modeNameOf(ms[0].name) : "")).filter(Boolean));
  const tokens: FigToken[] = [];
  const modes: string[] = [];
  let dark = false;
  for (const v of vars) {
    const shape = named.get(v.id);
    if (!shape) continue;
    const ms = collections.get(v.collection);
    const first = ms?.[0]?.id ?? [...v.values.keys()][0] ?? "";
    const value = valueOf(v, first);
    if (value === undefined) { tally.missing++; continue; }
    if (v.resolved === "COLOR") tally.colors++; else if (v.resolved === "FLOAT") tally.numbers++;
    if (v.values.get(first)?.kind === "alias") tally.alias++;
    const tok: FigToken = { path: shape.path, type: shape.type, from: `${file}: ${v.name.slice(0, 80)}`, modes: { default: value } };
    for (const m of ms?.slice(1) ?? []) {
      const mv = valueOf(v, m.id);
      if (mv === undefined || JSON.stringify(mv) === JSON.stringify(value)) continue;
      const name = isDark(m.name) ? "dark" : modeNameOf(m.name);
      // a mode named as a default mode (or "default") is that mode: its file would be refused
      if (name === "default" || (name !== "dark" && firstNames.has(name))) { tally.sameAsDefault++; continue; }
      if (name === "dark") dark = true;
      tok.modes[name] ??= mv;
      if (!modes.includes(name)) modes.push(name);
    }
    tokens.push(tok);
  }
  for (const s of styles) {
    tokens.push({ path: s.path, type: s.type, from: `${file}: ${s.name.slice(0, 80)} (style)`, modes: { default: s.value } });
    if (s.kind === "TEXT") tally.typography++; else if (s.kind === "EFFECT") tally.shadows++; else tally.paints++;
  }

  // (Stage 4.7x) at most FIG_TOKENS, in the order met: the draft keeps far fewer, and they cross from the reader's worker
  const over = Math.max(0, tokens.length - FIG_TOKENS);
  if (over) tokens.length = FIG_TOKENS;
  const kinds = (pairs: [number, string][]) => { const s = pairs.filter(([n]) => n > 0).map(([n, w]) => plural(n, w)); return s.length ? ` (${s.join(", ")})` : ""; };
  const notes = [`Figma: read ${file}: ${plural(collections.size, "collection")}, ${plural(vars.length, "variable")}${kinds([[tally.colors, "color"], [tally.numbers, "number"], [tally.text, "text"]])}, ${plural(styles.length, "style")}${kinds([[tally.typography, "typography"], [tally.shadows, "shadow"], [tally.paints, "color"]])}.`];
  const modeNames = [...new Set([...collections.values()].flatMap((ms) => ms.map((m) => m.name)))].filter(Boolean);
  if (modeNames.length) notes.push(`Modes: ${modeNames.slice(0, 6).map((n) => n.slice(0, 30)).join(", ")}${modeNames.length > 6 ? ", …" : ""}; the first mode of each collection is the default${dark ? ", a mode named for dark is dark" : ""}${modes.filter((m) => m !== "dark").length ? `; ${modes.filter((m) => m !== "dark").join(", ")} as modes of their own` : ""}.`);
  if (collections.size && [...collections.values()].every((ms) => isDark(ms[0]?.name ?? ""))) notes.push("The file's default modes are dark: tokens.json holds the dark values.");
  const images = decoded.entries.filter((e) => e.startsWith("images/")).length;
  const parts = [tally.frames ? plural(tally.frames, "frame") : "", tally.components ? plural(tally.components, "component") : "", tally.instances ? plural(tally.instances, "instance") : ""].filter(Boolean);
  notes.push(`Not imported: ${plural(tally.layers, "layer")}${parts.length ? ` (${parts.join(", ")})` : ""} and ${images ? plural(images, "image") : "no images"}.`);
  if (tally.alias) notes.push(`${plural(tally.alias, "token")} ${tally.alias === 1 ? "is a reference" : "are references"} to another variable.`);
  const families = [...named.values()].filter((x) => x.type === "fontFamily").length;
  if (tally.text + tally.switches - families > 0) notes.push(`${plural(tally.text + tally.switches - families, "text or boolean variable")} made no token (only a font's name makes a family).`);
  if (tally.sameAsDefault) notes.push(`${plural(tally.sameAsDefault, "mode value")} left out: its mode has a default mode's name.`);
  if (tally.missing) notes.push(`${plural(tally.missing, "variable")} had no value the system takes in the default mode (or named a variable not in the file).`);
  if (over) notes.push(`${plural(over, "more token")} left out (at most ${FIG_TOKENS} from one file).`);
  for (const [k, n] of styleLeft) notes.push(`${plural(n, `${k} style`)} made no token (no solid color, shadow or font).`);
  return { file, tokens, modes, line: notes.join(" ").slice(0, 1200) };
}
