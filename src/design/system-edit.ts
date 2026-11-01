// The System view's edits of token values (Stage 4.5d, D211; after pi-pocket (MIT) 0.28.0-beta.3's System view editing
// and src/server/design/tokens-io.ts, a smaller part: values only — no tokens added, removed or renamed, no modes, no
// guidelines). A person changes a token's value for a mode in the view, sees it there, and saves; the route
// (src/features/design.ts, PUT …/design/system) writes .pi/design/tokens.json / tokens.<mode>.json through the session's
// backend. This module is the pure part: what the client read (readSystemState: the system, the sha256 of each token
// file it came from, each file's raw `$value`s), the request's edits checked, the edits applied to the files' text, and
// the problems an edit would add.
//
// An edit is {mode, path, value}: `mode` "default" (tokens.json) or one of the system's modes (tokens.<mode>.json, a file
// that exists), `path` a token's name (its segments joined by "."), `value` the new `$value` as JSON. The token must be a
// token of tokens.json (the base file) with a type compiled here ($type on it or a group above it, or the type of the
// token a typed reference leads to); the value is a reference `{a.b}` or a literal of that type: a closed shape per type
// (shapeOk) that passes system.ts's own grammar and cssSafe (valueCss). In tokens.json, or a mode file that has the
// token, the `$value`'s text is replaced; a mode file without it gets it added under its groups (made where missing,
// indented like the file). Every other byte of the file stays as it was: its formatting, its other keys and their order
// (the text is edited by position, never re-serialized). The result is parsed again and must hold the value.
import { createHash } from "node:crypto";
import { MODE, SEGMENT, TOKEN_TYPES, valueCss, loadSystem, type DesignSystem, type Issue, type SystemFs, type TokenType } from "./system.ts";

export const SYSTEM_EDITS_MAX = 200;
/** A value's JSON at most (characters). */
export const SYSTEM_EDIT_VALUE_MAX = 2048;
/** A token's segments at most (system.ts walks 12 groups deep, then the token). */
const SEGMENTS_MAX = 13;
/** A token file's name (the base's keys). */
export const SYSTEM_FILE = /^tokens(?:\.[a-z0-9][a-z0-9-]{0,31})?\.json$/;
const REF = /^\{([A-Za-z0-9_.-]{1,400})\}$/;
const HEX64 = /^[0-9a-f]{64}$/;

export type SystemEdit = { mode: string; path: string; value: unknown };
/** What the view reads and a save answers: the system, its token files' sha256 (the base of a save), their raw values. */
export type SystemState = {
  system: DesignSystem | null;
  base: Record<string, string>;
  /** Per mode, the `$value` of every token its file holds (by name). */
  raw: Record<string, Record<string, unknown>>;
  /** The files read (name -> text; guidelines.md too). */
  files: Map<string, string>;
};
/** Why an edit request is refused: the route's status, code and params. */
export class SystemEditError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly params?: Record<string, unknown>) { super(message); }
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
export const sha256Text = (s: string) => createHash("sha256").update(s).digest("hex");
export const modeFile = (mode: string) => (mode === "default" ? "tokens.json" : `tokens.${mode}.json`);

/** A SystemFs that keeps every file it read. */
export function recordingFs(fs: SystemFs): { fs: SystemFs; files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    fs: {
      read: async (name) => { const t = await fs.read(name); if (t !== undefined) files.set(name, t); return t; },
      list: () => fs.list(),
    },
  };
}
/** A SystemFs over files in memory. */
export const memoryFs = (files: Map<string, string>): SystemFs => ({ read: async (n) => files.get(n), list: async () => [...files.keys()] });

/** Each token's `$value` in a token file's text, by name (the same walk as system.ts: groups, `$`-keys skipped). */
function rawValues(text: string): Record<string, unknown> {
  const out: [string, unknown][] = [];
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return {}; }
  const walk = (node: Record<string, unknown>, path: string[], depth: number) => {
    if (depth > 12) return;
    for (const [k, child] of Object.entries(node)) {
      if (k.startsWith("$") || !SEGMENT.test(k) || !isObj(child)) continue;
      if (Object.hasOwn(child, "$value")) out.push([[...path, k].join("."), child.$value]);
      else walk(child, [...path, k], depth + 1);
    }
  };
  if (isObj(doc)) walk(doc, [], 0);
  return Object.fromEntries(out);
}

/** The system of `fs` with its base and raw values (what GET …/design/system answers, and a save's 409 and 200). */
export async function readSystemState(fs: SystemFs): Promise<SystemState> {
  const rec = recordingFs(fs);
  const system = (await loadSystem(rec.fs)) ?? null;
  const base: Record<string, string> = {}, raw: Record<string, Record<string, unknown>> = {};
  if (system) {
    for (const [name, text] of rec.files) if (SYSTEM_FILE.test(name)) base[name] = sha256Text(text);
    for (const mode of system.modes) { const text = rec.files.get(modeFile(mode)); if (text !== undefined) raw[mode] = rawValues(text); }
  }
  return { system, base, raw, files: rec.files };
}
/** Whether a client's base names exactly the token files of `now`, each with its sha256. */
export function sameBase(now: Record<string, string>, base: unknown): boolean {
  if (!isObj(base)) return false;
  const a = Object.keys(now).sort(), b = Object.keys(base).sort();
  return a.length === b.length && a.every((k, i) => k === b[i] && base[k] === now[k]);
}

// ---- the request ------------------------------------------------------------------------------------------------------

/** A value's JSON size and depth checked (a small tree of strings, numbers, booleans, lists and objects). */
function smallValue(v: unknown, depth = 0): boolean {
  if (typeof v === "string") return v.length <= 500;
  if (typeof v === "number") return Number.isFinite(v);
  if (typeof v === "boolean") return true;
  if (depth >= 4) return false;
  if (Array.isArray(v)) return v.length <= 12 && v.every((x) => smallValue(x, depth + 1));
  if (isObj(v)) { const e = Object.entries(v); return e.length <= 8 && e.every(([k, x]) => /^[A-Za-z$][A-Za-z0-9]{0,15}$/.test(k) && smallValue(x, depth + 1)); }
  return false;
}
/** The request's base and edits checked into new objects, or SystemEditError 400 bad_system_edit. */
export function systemEditsOf(body: any): { base: Record<string, string>; edits: SystemEdit[] } {
  const bad = (message: string, params?: Record<string, unknown>) => new SystemEditError(400, "bad_system_edit", message, params);
  if (!isObj(body)) throw bad("a JSON object {base, edits} is required");
  const b = body.base;
  if (!isObj(b) || !Object.keys(b).length || Object.keys(b).length > 9 || !Object.entries(b).every(([k, v]) => SYSTEM_FILE.test(k) && typeof v === "string" && HEX64.test(v)))
    throw bad("base is {<token file>: <its sha256>} for each token file read");
  const edits = body.edits;
  if (!Array.isArray(edits) || !edits.length || edits.length > SYSTEM_EDITS_MAX) throw bad(`edits are 1–${SYSTEM_EDITS_MAX} edits`);
  const seen = new Set<string>(), out: SystemEdit[] = [];
  for (const e of edits) {
    if (!isObj(e) || Object.keys(e).some((k) => k !== "mode" && k !== "path" && k !== "value")) throw bad("an edit is {mode, path, value}");
    if (typeof e.mode !== "string" || (e.mode !== "default" && !MODE.test(e.mode))) throw bad("an edit's mode is default or a mode of the system");
    const segs = typeof e.path === "string" ? e.path.split(".") : [];
    if (typeof e.path !== "string" || e.path.length > 400 || !segs.length || segs.length > SEGMENTS_MAX || !segs.every((s) => SEGMENT.test(s))) throw bad("an edit's path is a token's name (its segments joined by .)");
    if (!("value" in e) || !smallValue(e.value) || JSON.stringify(e.value).length > SYSTEM_EDIT_VALUE_MAX) throw bad(`an edit's value is a small JSON value (at most ${SYSTEM_EDIT_VALUE_MAX} characters)`, { token: e.path });
    const key = `${e.mode}\0${e.path}`;
    if (seen.has(key)) throw bad("a token is edited once per mode per request", { token: e.path });
    seen.add(key);
    out.push({ mode: e.mode, path: e.path, value: JSON.parse(JSON.stringify(e.value)) });
  }
  return { base: { ...b } as Record<string, string>, edits: out };
}

/** A value of the shape `type` takes in a file (system.ts's forms; a reference `{a.b}` for any type). */
function shapeOk(type: TokenType, v: unknown): boolean {
  if (typeof v === "string" && REF.test(v)) return true;
  const dim = (x: unknown) => typeof x === "string" || typeof x === "number" || (isObj(x) && Object.keys(x).length === 2 && typeof x.value === "number" && typeof x.unit === "string");
  switch (type) {
    case "color": return typeof v === "string";
    case "dimension": case "duration": return dim(v);
    case "number": case "fontWeight": return typeof v === "number" || typeof v === "string";
    case "fontFamily": return typeof v === "string" || (Array.isArray(v) && v.every((x) => typeof x === "string"));
    case "cubicBezier": return typeof v === "string" || (Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === "number"));
    case "shadow": {
      const layer = (l: unknown) => isObj(l) && Object.entries(l).every(([k, x]) => (k === "inset" ? typeof x === "boolean" : ["color", "offsetX", "offsetY", "blur", "spread"].includes(k) && (k === "color" ? typeof x === "string" : dim(x))));
      return Array.isArray(v) ? v.length >= 1 && v.length <= 8 && v.every(layer) : layer(v);
    }
  }
}

// ---- the files' text, by position --------------------------------------------------------------------------------------

type Member = { key: string; keyStart: number; value: JNode };
type JNode = { kind: "object"; start: number; end: number; members: Member[] } | { kind: "array" | "value"; start: number; end: number };

/** The positions of a JSON text's values (the text is valid JSON: JSON.parse read it first). */
function spans(text: string): JNode {
  let i = 0;
  const ws = () => { while (i < text.length && " \t\r\n".includes(text[i]!)) i++; };
  const str = (): string => {
    const s = i++;
    while (i < text.length && text[i] !== "\"") i += text[i] === "\\" ? 2 : 1;
    i++;
    return JSON.parse(text.slice(s, i));
  };
  const value = (): JNode => {
    ws();
    const start = i, c = text[i];
    if (c === "{") {
      i++;
      const members: Member[] = [];
      ws();
      if (text[i] === "}") { i++; return { kind: "object", start, end: i, members }; }
      for (;;) {
        ws();
        const keyStart = i, key = str();
        ws();
        if (text[i++] !== ":") throw new Error("bad JSON");
        members.push({ key, keyStart, value: value() });
        ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "}") { i++; return { kind: "object", start, end: i, members }; }
        throw new Error("bad JSON");
      }
    }
    if (c === "[") {
      i++;
      ws();
      if (text[i] === "]") { i++; return { kind: "array", start, end: i }; }
      for (;;) {
        value();
        ws();
        if (text[i] === ",") { i++; continue; }
        if (text[i] === "]") { i++; return { kind: "array", start, end: i }; }
        throw new Error("bad JSON");
      }
    }
    if (c === "\"") { str(); return { kind: "value", start, end: i }; }
    while (i < text.length && !",}] \t\r\n".includes(text[i]!)) i++;
    if (i === start) throw new Error("bad JSON");
    return { kind: "value", start, end: i };
  };
  return value();
}
/** An object's member `key` (the last one: JSON.parse keeps the last of a repeated key). */
const memberOf = (o: JNode, key: string): Member | undefined => (o.kind === "object" ? o.members.findLast((m) => m.key === key) : undefined);
const literal = (text: string, n: JNode): unknown => JSON.parse(text.slice(n.start, n.end));

/** The value as JSON on one line: {"value": 16, "unit": "px"}, [0.2, 0, 0, 1]. */
export function jsonInline(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(jsonInline).join(", ")}]`;
  if (isObj(v)) return `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${jsonInline(x)}`).join(", ")} }`;
  return JSON.stringify(v);
}

/** Where a token is in a token file's text: its object, the `$type` it has or inherits, or why it is not there. */
type Found = { token: JNode; type?: string } | { missing: number; at: JNode } | { blocked: string };
function find(text: string, root: JNode, segs: string[]): Found {
  let node = root, type: string | undefined;
  for (let k = 0; k < segs.length; k++) {
    if (node.kind !== "object") return { blocked: segs.slice(0, k).join(".") };
    const t = memberOf(node, "$type");
    if (t && t.value.kind === "value") { const v = literal(text, t.value); if (typeof v === "string") type = v; }
    const m = memberOf(node, segs[k]!);
    if (!m) return { missing: k, at: node };
    if (m.value.kind !== "object") return { blocked: segs.slice(0, k + 1).join(".") };
    const isToken = !!memberOf(m.value, "$value");
    if (k === segs.length - 1) {
      if (!isToken) return { blocked: segs.join(".") };
      const own = memberOf(m.value, "$type");
      if (own && own.value.kind === "value") { const v = literal(text, own.value); if (typeof v === "string") type = v; }
      return { token: m.value, ...(type !== undefined ? { type } : {}) };
    }
    if (isToken) return { blocked: segs.slice(0, k + 1).join(".") };
    node = m.value;
  }
  return { blocked: "" };
}
/** The indentation of the line `pos` is on. */
const lineIndent = (text: string, pos: number) => { const s = text.lastIndexOf("\n", pos - 1) + 1; let e = s; while (text[e] === " " || text[e] === "\t") e++; return text.slice(s, e); };
/** One step of the file's indentation (its first indented line's), two spaces when it has none. */
const indentUnit = (text: string) => /\n([ \t]+)\S/.exec(text)?.[1] ?? "  ";

/** `text` with `$value` of the token at `segs` set to `value` (added under its groups when `add`), or why not. */
function setValue(text: string, segs: string[], value: unknown, add: boolean): { text: string } | { error: string } {
  let root: JNode;
  try { root = spans(text); } catch { return { error: "the file is not JSON" }; }
  if (root.kind !== "object") return { error: "the file is not one JSON object" };
  const f = find(text, root, segs);
  if ("token" in f) {
    const v = memberOf(f.token, "$value")!.value;
    return { text: text.slice(0, v.start) + jsonInline(value) + text.slice(v.end) };
  }
  if ("blocked" in f) return { error: `${f.blocked || "the file"} is a value where a group or ${segs.join(".")} should be` };
  if (!add) return { error: `${segs.join(".")} is not a token of this file` };
  // added under the deepest group the file has: the missing groups made, in the file's own indentation
  const o = f.at as Extract<JNode, { kind: "object" }>, rest = segs.slice(f.missing);
  const pretty = text.slice(o.start, o.end).includes("\n") || (o === root && text.includes("\n"));
  const nest = (keys: string[], ind: string, unit: string): string => {
    const [k, ...more] = keys;
    if (!pretty) return `${JSON.stringify(k)}: { ${more.length ? nest(more, "", "") : `"$value": ${jsonInline(value)}`} }`;
    const inner = more.length ? nest(more, ind + unit, unit) : `"$value": ${jsonInline(value)}`;
    return `${JSON.stringify(k)}: {\n${ind}${unit}${inner}\n${ind}}`;
  };
  if (!pretty) {
    const member = nest(rest, "", "");
    if (o.members.length) { const at = o.members.at(-1)!.value.end; return { text: `${text.slice(0, at)}, ${member}${text.slice(at)}` }; }
    return { text: `${text.slice(0, o.start + 1)}${member}${text.slice(o.end - 1)}` };
  }
  const unit = indentUnit(text), oi = lineIndent(text, o.start);
  const mi = o.members.length ? lineIndent(text, o.members[0]!.keyStart) : oi + unit;
  const member = nest(rest, mi, unit);
  if (o.members.length) { const at = o.members.at(-1)!.value.end; return { text: `${text.slice(0, at)},\n${mi}${member}${text.slice(at)}` }; }
  return { text: `${text.slice(0, o.start + 1)}\n${mi}${member}\n${oi}${text.slice(o.end - 1)}` };
}
/** The parsed value at `segs` of a JSON text (hasOwn: no inherited names), or undefined. */
function valueAt(text: string, segs: string[]): unknown {
  let node: unknown = JSON.parse(text);
  for (const s of segs) { if (!isObj(node) || !Object.hasOwn(node, s)) return undefined; node = node[s]; }
  return isObj(node) && Object.hasOwn(node, "$value") ? node.$value : undefined;
}

/**
 * The files with the edits applied (only the changed ones), or SystemEditError: 400 bad_system_edit (a mode the system
 * does not have, a path that is not a token of tokens.json, a token of a type not edited here, a value not of the
 * token's type), 409 system_unwritable (a mode file whose groups are in the way). `before`: the system of `files`.
 */
export function applySystemEdits(files: ReadonlyMap<string, string>, before: DesignSystem, edits: readonly SystemEdit[]): Map<string, string> {
  const bad = (message: string, token: string) => new SystemEditError(400, "bad_system_edit", message, { token });
  const baseText = files.get("tokens.json");
  if (baseText === undefined) throw new SystemEditError(409, "system_changed", "the folder has no .pi/design/tokens.json");
  let baseRoot: JNode;
  try { baseRoot = spans(baseText); JSON.parse(baseText); } catch { throw new SystemEditError(422, "system_invalid", "tokens.json is not JSON: fix it first", { problems: [{ file: "tokens.json", message: "not JSON" }] }); }
  const out = new Map<string, string>();
  for (const e of edits) {
    if (!before.modes.includes(e.mode)) throw bad(`the system has no mode ${e.mode}`, e.path);
    const segs = e.path.split(".");
    const f = find(baseText, baseRoot, segs);
    if (!("token" in f)) throw bad(`${e.path} is not a token of tokens.json`, e.path);
    let type = f.type;
    if (type === undefined) {
      // an untyped reference takes its target's type (system.ts typeOf); the system says which
      const v = literal(baseText, memberOf(f.token, "$value")!.value);
      if (typeof v === "string" && REF.test(v)) type = before.tokens.find((t) => t.name === e.path)?.type;
      if (type === undefined) throw bad(`${e.path} has no $type`, e.path);
    }
    if (!(TOKEN_TYPES as readonly string[]).includes(type)) throw bad(`${e.path} is a ${type.slice(0, 30)} token, not edited here`, e.path);
    const t = type as TokenType;
    if (!shapeOk(t, e.value) || valueCss(t, e.value) === undefined) throw bad(`the value of ${e.path} is not a ${t}`, e.path);
    const file = modeFile(e.mode), text = out.get(file) ?? files.get(file);
    if (text === undefined) throw bad(`the system has no ${file}`, e.path);
    const r = setValue(text, segs, e.value, e.mode !== "default");
    if ("error" in r) throw new SystemEditError(409, "system_unwritable", `${file}: ${r.error}`, { file, token: e.path });
    // (the result must parse and hold the value: anything else is a bug here, never written)
    let held: unknown;
    try { held = valueAt(r.text, segs); } catch { held = undefined; }
    if (JSON.stringify(held) !== JSON.stringify(e.value)) throw new SystemEditError(500, "system_write_failed", `${file}: the edit of ${e.path} did not hold`, { file, token: e.path });
    out.set(file, r.text);
  }
  return out;
}

/** An issue's identity across an edit (numbers aside: a contrast pair already below its minimum says another ratio). */
const issueKey = (x: Issue) => `${x.file}\0${x.token ?? ""}\0${x.message.replace(/\d+(?:\.\d+)?/g, "#")}`;
/** The errors of `after` that `before` did not have. */
export function newErrors(before: DesignSystem, after: DesignSystem | undefined): Issue[] {
  if (!after) return [{ file: "tokens.json", message: "the design system would be gone" }];
  const had = new Set(before.errors.map(issueKey));
  return after.errors.filter((x) => !had.has(issueKey(x)));
}
