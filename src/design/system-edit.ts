// The System view's edits of token values (Stage 4.5d, D211; after pi-pocket (MIT) 0.28.0-beta.3's System view editing
// and src/server/design/tokens-io.ts, a smaller part: values, and from Stage 4.6c (D214) tokens added, removed and
// renamed — no modes, no guidelines). A person changes a token's value for a mode in the view, sees it there, and saves; the route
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
//
// Ops (Stage 4.6c, D214), applied in order before the edits (an edit names a token as it is after them):
//  - {op: "add", path, type, value}: a new token of tokens.json under its groups (the missing ones made, in the file's
//    indentation), `$type` on it unless the group above already says that type; the value checked as an edit's. A mode
//    gets its own value by an edit of that mode in the same request (else it uses the default's, as every token).
//  - {op: "remove", path}: the token out of tokens.json and out of every mode file that has it (each member of that
//    name, with its comma), and the groups it leaves holding nothing but `$` keys (one with a `$description` stays).
//    Refused (422 system_token_in_use {token, by}) while a token of the result still refers to it (a value, a member of
//    a composite, a contrast pair's `on`): the route checks that once every op and edit is applied.
//  - {op: "rename", path, to}: the token's object text moved to `to` (removed as above, inserted as an add, its lines
//    indented again for the new depth; `$type` written on it when it inherited a type the new place does not give), in
//    tokens.json and every mode file that has it, and every reference `{path}` in every token file (anywhere: a value, a
//    composite's member, a contrast pair) written `{to}`.
// Each op names a token of tokens.json as the ops before it left the file; a path that is not one, a new name that
// already is a token or a group or sits under a token, is 400 bad_system_edit.
// Composites (Stage 4.6d, D215: strokeStyle, border, transition, gradient, typography, as shadow before them) are edited
// and added whole: the `$value` replaced by the new one on one line (jsonInline), each member's shape closed (shapeOk)
// and the whole through system.ts's grammar (a member's reference to a token of another type: loadSystem's new error).
import { createHash } from "node:crypto";
import { MODE, SEGMENT, TOKEN_TYPES, valueCss, loadSystem, type DesignSystem, type Issue, type SystemFs, type TokenType } from "./system.ts";
import { Refusal, refuse } from "../refusal.ts";
import { HEX64 } from "../ids.ts";

export const SYSTEM_EDITS_MAX = 200;
/** Ops per request at most (Stage 4.6c); edits and ops together at most SYSTEM_EDITS_MAX. */
export const SYSTEM_OPS_MAX = 50;
/** A value's JSON at most (characters). */
export const SYSTEM_EDIT_VALUE_MAX = 2048;
/** A token's segments at most (system.ts walks 12 groups deep, then the token). */
const SEGMENTS_MAX = 13;
/** A token file's name (the base's keys). */
export const SYSTEM_FILE = /^tokens(?:\.[a-z0-9][a-z0-9-]{0,31})?\.json$/;
const REF = /^\{([A-Za-z0-9_.-]{1,400})\}$/;

export type SystemEdit = { mode: string; path: string; value: unknown };
/** A token added, removed or renamed (Stage 4.6c, D214). */
export type SystemOp =
  | { op: "add"; path: string; type: TokenType; value: unknown }
  | { op: "remove"; path: string }
  | { op: "rename"; path: string; to: string };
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
export class SystemEditError extends Refusal {}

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
/** A token's name: its segments (letters, digits, _ and -) joined by ".", at most SEGMENTS_MAX of them, 400 characters. */
const pathOk = (p: unknown): p is string => typeof p === "string" && p.length <= 400 && p.split(".").length <= SEGMENTS_MAX && p.split(".").every((s) => SEGMENT.test(s));
const valueOk = (v: unknown) => smallValue(v) && JSON.stringify(v).length <= SYSTEM_EDIT_VALUE_MAX;
/**
 * The request's base, edits and ops checked into new objects, or SystemEditError 400 bad_system_edit. Edits and ops may
 * each be left out, not both (Stage 4.6c: ops).
 */
export function systemEditsOf(body: any): { base: Record<string, string>; edits: SystemEdit[]; ops: SystemOp[] } {
  const bad = (message: string, params?: Record<string, unknown>) => refuse(SystemEditError, "bad_system_edit", message, { status: 400, params: params });
  if (!isObj(body)) throw bad("a JSON object {base, edits, ops} is required");
  if (Object.keys(body).some((k) => k !== "base" && k !== "edits" && k !== "ops")) throw bad("a save is {base, edits?, ops?}");
  const b = body.base;
  if (!isObj(b) || !Object.keys(b).length || Object.keys(b).length > 9 || !Object.entries(b).every(([k, v]) => SYSTEM_FILE.test(k) && typeof v === "string" && HEX64.test(v)))
    throw bad("base is {<token file>: <its sha256>} for each token file read");
  const edits = body.edits === undefined ? [] : body.edits, ops = body.ops === undefined ? [] : body.ops;
  if (!Array.isArray(edits) || edits.length > SYSTEM_EDITS_MAX) throw bad(`edits are 1–${SYSTEM_EDITS_MAX} edits`);
  if (!Array.isArray(ops) || ops.length > SYSTEM_OPS_MAX) throw bad(`ops are at most ${SYSTEM_OPS_MAX}`);
  if (!edits.length && !ops.length) throw bad(`edits are 1–${SYSTEM_EDITS_MAX} edits (or ops, 1–${SYSTEM_OPS_MAX})`);
  if (edits.length + ops.length > SYSTEM_EDITS_MAX) throw bad(`edits and ops are at most ${SYSTEM_EDITS_MAX} together`);
  const seen = new Set<string>(), out: SystemEdit[] = [];
  for (const e of edits) {
    if (!isObj(e) || Object.keys(e).some((k) => k !== "mode" && k !== "path" && k !== "value")) throw bad("an edit is {mode, path, value}");
    if (typeof e.mode !== "string" || (e.mode !== "default" && !MODE.test(e.mode))) throw bad("an edit's mode is default or a mode of the system");
    if (!pathOk(e.path)) throw bad("an edit's path is a token's name (its segments joined by .)");
    if (!("value" in e) || !valueOk(e.value)) throw bad(`an edit's value is a small JSON value (at most ${SYSTEM_EDIT_VALUE_MAX} characters)`, { token: e.path });
    const key = `${e.mode}\0${e.path}`;
    if (seen.has(key)) throw bad("a token is edited once per mode per request", { token: e.path });
    seen.add(key);
    out.push({ mode: e.mode, path: e.path, value: JSON.parse(JSON.stringify(e.value)) });
  }
  const opsOut: SystemOp[] = [];
  for (const o of ops) {
    const only = (...keys: string[]) => isObj(o) && Object.keys(o).every((k) => keys.includes(k));
    if (!isObj(o) || !pathOk(o.path)) throw bad("an op is {op: add | remove | rename, path: a token's name, …}");
    if (o.op === "add") {
      if (!only("op", "path", "type", "value")) throw bad("an add is {op, path, type, value}", { token: o.path });
      if (typeof o.type !== "string" || !(TOKEN_TYPES as readonly string[]).includes(o.type)) throw bad(`an add's type is one of ${TOKEN_TYPES.join(", ")}`, { token: o.path });
      if (!("value" in o) || !valueOk(o.value)) throw bad(`an add's value is a small JSON value (at most ${SYSTEM_EDIT_VALUE_MAX} characters)`, { token: o.path });
      opsOut.push({ op: "add", path: o.path, type: o.type as TokenType, value: JSON.parse(JSON.stringify(o.value)) });
    } else if (o.op === "remove") {
      if (!only("op", "path")) throw bad("a remove is {op, path}", { token: o.path });
      opsOut.push({ op: "remove", path: o.path });
    } else if (o.op === "rename") {
      if (!only("op", "path", "to") || !pathOk(o.to) || o.to === o.path) throw bad("a rename is {op, path, to: another token name}", { token: o.path });
      opsOut.push({ op: "rename", path: o.path, to: o.to as string });
    } else throw bad("an op is add, remove or rename", { token: o.path });
  }
  return { base: { ...b } as Record<string, string>, edits: out, ops: opsOut };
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
    // (Stage 4.6d, D215) the composites: each member's shape (system.ts's grammar has the last word)
    case "strokeStyle": return typeof v === "string" || (isObj(v) && Object.keys(v).length === 2 && Array.isArray(v.dashArray) && v.dashArray.every(dim) && typeof v.lineCap === "string");
    case "border": return isObj(v) && Object.entries(v).every(([k, x]) => (k === "width" ? dim(x) : k === "style" ? typeof x === "string" || shapeOk("strokeStyle", x) : k === "color" && typeof x === "string"));
    case "transition": return isObj(v) && Object.entries(v).every(([k, x]) => (k === "duration" || k === "delay" ? dim(x) : k === "timingFunction" && shapeOk("cubicBezier", x)));
    case "gradient": return typeof v === "string" || (Array.isArray(v) && v.length >= 2 && v.length <= 12 && v.every((s) => isObj(s) && Object.keys(s).length === 2 && typeof s.color === "string" && typeof s.position === "number"));
    case "typography": return isObj(v) && Object.entries(v).every(([k, x]) => (k === "fontFamily" ? shapeOk("fontFamily", x) : k === "fontSize" || k === "letterSpacing" ? dim(x) : k === "fontWeight" ? typeof x === "number" || typeof x === "string" : k === "lineHeight" && dim(x)));
  }
}

// ---- the files' text, by position --------------------------------------------------------------------------------------

type Member = { key: string; keyStart: number; keyEnd: number; value: JNode };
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
        const keyStart = i, key = str(), keyEnd = i;
        ws();
        if (text[i++] !== ":") throw new Error("bad JSON");
        members.push({ key, keyStart, keyEnd, value: value() });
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

/**
 * Where a token is in a token file's text: its object, the `$type` it has or inherits, or why it is not there (missing:
 * the deepest group on its way, how many segments it has, and the `$type` a new member there would inherit).
 */
type Found = { token: JNode; type?: string } | { missing: number; at: JNode; type?: string } | { blocked: string };
function find(text: string, root: JNode, segs: string[]): Found {
  let node = root, type: string | undefined;
  for (let k = 0; k < segs.length; k++) {
    if (node.kind !== "object") return { blocked: segs.slice(0, k).join(".") };
    const t = memberOf(node, "$type");
    if (t && t.value.kind === "value") { const v = literal(text, t.value); if (typeof v === "string") type = v; }
    const m = memberOf(node, segs[k]!);
    if (!m) return { missing: k, at: node, ...(type !== undefined ? { type } : {}) };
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

type Obj = Extract<JNode, { kind: "object" }>;
/** A token's object text for a new member: `ind` the indentation of the member's own line, `unit` one step of the file's. */
type ObjText = (ind: string, unit: string, pretty: boolean) => string;
/** A new token's object of `members` (`$type`, `$value`): on lines of its own in a pretty file, else on one line. */
const tokenObj = (members: [string, unknown][]): ObjText => (ind, unit, pretty) =>
  pretty ? `{\n${members.map(([k, v]) => `${ind}${unit}${JSON.stringify(k)}: ${jsonInline(v)}`).join(",\n")}\n${ind}}` : `{ ${members.map(([k, v]) => `${JSON.stringify(k)}: ${jsonInline(v)}`).join(", ")} }`;
/**
 * `text` with a new member `segs` whose object is `obj`, under the deepest group the file has on its way (`f`: find's
 * missing answer): the missing groups made, in the file's own indentation (one line stays one line).
 */
function insertAt(text: string, root: JNode, segs: string[], f: Extract<Found, { missing: number }>, obj: ObjText): string {
  const o = f.at as Obj, rest = segs.slice(f.missing);
  const pretty = text.slice(o.start, o.end).includes("\n") || (o === root && text.includes("\n"));
  const unit = pretty ? indentUnit(text) : "";
  const nest = (keys: string[], ind: string): string => {
    const [k, ...more] = keys;
    if (!more.length) return `${JSON.stringify(k)}: ${obj(ind, unit, pretty)}`;
    if (!pretty) return `${JSON.stringify(k)}: { ${nest(more, "")} }`;
    return `${JSON.stringify(k)}: {\n${ind}${unit}${nest(more, ind + unit)}\n${ind}}`;
  };
  if (!pretty) {
    const member = nest(rest, "");
    if (o.members.length) { const at = o.members.at(-1)!.value.end; return `${text.slice(0, at)}, ${member}${text.slice(at)}`; }
    return `${text.slice(0, o.start + 1)}${member}${text.slice(o.end - 1)}`;
  }
  const oi = lineIndent(text, o.start);
  const mi = o.members.length ? lineIndent(text, o.members[0]!.keyStart) : oi + unit;
  const member = nest(rest, mi);
  if (o.members.length) { const at = o.members.at(-1)!.value.end; return `${text.slice(0, at)},\n${mi}${member}${text.slice(at)}`; }
  return `${text.slice(0, o.start + 1)}\n${mi}${member}\n${oi}${text.slice(o.end - 1)}`;
}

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
  return { text: insertAt(text, root, segs, f, tokenObj([["$value", value]])) };
}

// ---- ops (Stage 4.6c, D214): remove, move, references ------------------------------------------------------------------

/** The group object at `segs` (each segment the last member of that name), or undefined. */
function groupAt(root: JNode, segs: readonly string[]): Obj | undefined {
  let node: JNode | undefined = root;
  for (const s of segs) node = node && node.kind === "object" ? memberOf(node, s)?.value : undefined;
  return node && node.kind === "object" ? node : undefined;
}
/** `text` without the member `m` of object `o`, and the comma and white space that went with it (an only member: up to the brace's line). */
function cut(text: string, o: Obj, m: Member): string {
  const i = o.members.indexOf(m);
  if (o.members.length === 1) return text.slice(0, o.start + 1) + text.slice(m.value.end);
  if (i < o.members.length - 1) return text.slice(0, m.keyStart) + text.slice(o.members[i + 1]!.keyStart);
  return text.slice(0, o.members[i - 1]!.value.end) + text.slice(m.value.end);
}
/** `text` without the groups on `up` (deepest first) that hold nothing but `$` keys (a group with a `$description` stays). */
function pruneGroups(text: string, up: readonly string[]): string {
  let root = spans(text);
  for (let k = up.length; k >= 1; k--) {
    const g = groupAt(root, up.slice(0, k)), parent = groupAt(root, up.slice(0, k - 1));
    if (!g || !parent || g.members.some((x) => !x.key.startsWith("$") || x.key === "$description")) break;
    text = cut(text, parent, memberOf(parent, up[k - 1]!)!);
    root = spans(text);
  }
  return text;
}
/**
 * `text` without the token at `segs` (every member of that name: JSON.parse keeps the last), and (`prune`) without the
 * groups it leaves empty (pruneGroups); undefined when the file has no such token.
 */
function removeToken(text: string, segs: string[], prune = true): string | undefined {
  let root = spans(text);
  if (!("token" in find(text, root, segs))) return undefined;
  const key = segs.at(-1)!, up = segs.slice(0, -1);
  for (let n = 0; n < 64; n++) {
    const g = groupAt(root, up), m = g && memberOf(g, key);
    if (!g || !m) break;
    text = cut(text, g, m);
    root = spans(text);
  }
  return prune ? pruneGroups(text, up) : text;
}
/** An object's text with its lines after the first indented for `to` instead of `from` (a member moved to another depth). */
const reindent = (obj: string, from: string, to: string) => (from === to ? obj : obj.split("\n").map((l, i) => (i && l.startsWith(from) ? to + l.slice(from.length) : l)).join("\n"));
/** An object's text with `"$type": type` as its first member, in the object's own layout. */
const withType = (obj: string, type: string) =>
  /^\{\r?\n/.test(obj) ? obj.replace(/^\{(\r?\n[ \t]*)/, (_, nl: string) => `{${nl}"$type": ${JSON.stringify(type)},${nl}`) : obj.replace(/^\{\s*/, (all) => `${all}"$type": ${JSON.stringify(type)}, `);
/**
 * `text` with the token at `from` moved to `to` (its object's text kept, indented again for its new depth; `$type`
 * written on it when `keepType` and it inherited a type that the new place does not give); undefined when the file has
 * no token at `from`, an error when `to` is taken.
 */
function moveToken(text: string, from: string[], to: string[], keepType: boolean): { text: string } | { error: string } | undefined {
  const root = spans(text), f = find(text, root, from);
  if (!("token" in f)) return undefined;
  const group = groupAt(root, from.slice(0, -1))!, m = memberOf(group, from.at(-1)!)!;
  if (from.length === to.length && from.slice(0, -1).every((s, i) => s === to[i])) {
    // (the same group: the key renamed where it is, the token keeps its place among the others)
    const other = memberOf(group, to.at(-1)!);
    if (other) return { error: other.value.kind === "object" && !memberOf(other.value, "$value") ? `${to.join(".")} is a group of tokens` : `${to.join(".")} is already a token` };
    return { text: text.slice(0, m.keyStart) + JSON.stringify(to.at(-1)) + text.slice(m.keyEnd) };
  }
  const obj = text.slice(m.value.start, m.value.end), was = lineIndent(text, m.keyStart), own = !!memberOf(m.value, "$type");
  // (the groups it leaves are pruned after the insert: a rename within its group keeps the group and its $type)
  const rest = removeToken(text, from, false)!, root2 = spans(rest), g = find(rest, root2, to);
  if ("token" in g) return { error: `${to.join(".")} is already a token` };
  if ("blocked" in g) return { error: g.blocked === to.join(".") ? `${to.join(".")} is a group of tokens` : `${g.blocked} is a token: ${to.join(".")} cannot go under it` };
  const type = keepType && !own && f.type !== undefined && g.type !== f.type ? f.type : undefined;
  const moved = insertAt(rest, root2, to, g, (ind) => { const o = reindent(obj, was, ind); return type ? withType(o, type) : o; });
  return { text: pruneGroups(moved, from.slice(0, -1)) };
}
/** `text` with every string value `{from}` (a reference anywhere: a value, a composite's member, a contrast pair's `on`) written `{to}`; keys are left alone. */
function rewriteRefs(text: string, from: string, to: string): string {
  const want = `{${from}}`, out: string[] = [];
  let last = 0, i = 0;
  while (i < text.length) {
    if (text[i] !== "\"") { i++; continue; }
    const s = i++;
    while (i < text.length && text[i] !== "\"") i += text[i] === "\\" ? 2 : 1;
    const e = ++i;
    let j = e;
    while (j < text.length && " \t\r\n".includes(text[j]!)) j++;
    if (text[j] === ":") continue; // (a key)
    let v: unknown;
    try { v = JSON.parse(text.slice(s, e)); } catch { continue; }
    if (v === want) { out.push(text.slice(last, s), JSON.stringify(`{${to}}`)); last = e; }
  }
  out.push(text.slice(last));
  return out.join("");
}
/** Each token of a token file's parsed document with its whole object, by name (the walk of rawValues). */
function tokenObjects(text: string): [string, Record<string, unknown>][] {
  const out: [string, Record<string, unknown>][] = [];
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return out; }
  const walk = (node: Record<string, unknown>, path: string[], depth: number) => {
    if (depth > 12) return;
    for (const [k, child] of Object.entries(node)) {
      if (k.startsWith("$") || !SEGMENT.test(k) || !isObj(child)) continue;
      if (Object.hasOwn(child, "$value")) out.push([[...path, k].join("."), child]);
      else walk(child, [...path, k], depth + 1);
    }
  };
  if (isObj(doc)) walk(doc, [], 0);
  return out;
}
/** The tokens of the token files (every mode's) that refer to `name`: in their value, a composite's member or a contrast pair. */
export function tokensReferring(files: ReadonlyMap<string, string>, name: string): string[] {
  const want = `{${name}}`, out = new Set<string>();
  const has = (v: unknown, depth = 0): boolean => (typeof v === "string" ? v === want : depth < 8 && (Array.isArray(v) ? v.some((x) => has(x, depth + 1)) : isObj(v) && Object.values(v).some((x) => has(x, depth + 1))));
  for (const [file, text] of files) if (SYSTEM_FILE.test(file)) for (const [n, obj] of tokenObjects(text)) if (n !== name && has(obj)) out.add(n);
  return [...out].sort();
}
/** Whether tokens.json of `files` has a token `name`. */
export function hasToken(files: ReadonlyMap<string, string>, name: string): boolean {
  const text = files.get("tokens.json");
  if (text === undefined) return false;
  try { return "token" in find(text, spans(text), name.split(".")); } catch { return false; }
}

/**
 * The files with the ops applied in order (every file: the changed ones and the rest), the renames ([from, to]) and the
 * tokens removed; or SystemEditError 400 bad_system_edit (a path that is not a token of tokens.json, a new name taken,
 * a value not of its type), 409 system_unwritable (a mode file where a moved token cannot go), 422 system_invalid
 * (tokens.json is not JSON). `before`: the system of `files`.
 */
export function applySystemOps(files: ReadonlyMap<string, string>, before: DesignSystem, ops: readonly SystemOp[]): { files: Map<string, string>; renamed: [string, string][]; removed: string[] } {
  const bad = (message: string, token: string) => refuse(SystemEditError, "bad_system_edit", message, { status: 400, params: { token } });
  const now = new Map(files), renamed: [string, string][] = [], removed: string[] = [];
  const modeFiles = before.modes.filter((m) => m !== "default").map(modeFile).filter((n) => now.has(n));
  // (a mode file that is not JSON is left as it is: the system already says so)
  const parses = (t: string) => { try { JSON.parse(t); spans(t); return true; } catch { return false; } };
  for (const op of ops) {
    const base = now.get("tokens.json");
    if (base === undefined) throw refuse(SystemEditError, "system_changed", "the folder has no .pi/design/tokens.json", { status: 409 });
    if (!parses(base)) throw refuse(SystemEditError, "system_invalid", "tokens.json is not JSON: fix it first", { status: 422, params: { problems: [{ file: "tokens.json", message: "not JSON" }] } });
    const root = spans(base), segs = op.path.split("."), f = find(base, root, segs);
    if (op.op === "add") {
      if ("token" in f) throw bad(`${op.path} is already a token`, op.path);
      if ("blocked" in f) throw bad(f.blocked === op.path ? `${op.path} is a group of tokens` : `${f.blocked || "the file"} is a token: ${op.path} cannot go under it`, op.path);
      if (!shapeOk(op.type, op.value) || valueCss(op.type, op.value) === undefined) throw bad(`the value of ${op.path} is not a ${op.type}`, op.path);
      now.set("tokens.json", insertAt(base, root, segs, f, tokenObj([...(f.type === op.type ? [] : [["$type", op.type] as [string, unknown]]), ["$value", op.value]])));
      continue;
    }
    if (!("token" in f)) throw bad(`${op.path} is not a token of tokens.json`, op.path);
    if (op.op === "remove") {
      now.set("tokens.json", removeToken(base, segs)!);
      for (const n of modeFiles) { const t = now.get(n)!; const r = parses(t) ? removeToken(t, segs) : undefined; if (r !== undefined) now.set(n, r); }
      removed.push(op.path);
      continue;
    }
    const to = op.to.split(".");
    const r = moveToken(base, segs, to, true)!;
    if ("error" in r) throw bad(r.error, op.path);
    now.set("tokens.json", r.text);
    for (const n of modeFiles) {
      const t = now.get(n)!;
      const m = parses(t) ? moveToken(t, segs, to, false) : undefined;
      if (m && "error" in m) throw refuse(SystemEditError, "system_unwritable", `${n}: ${m.error}`, { status: 409, params: { file: n, token: op.path } });
      if (m) now.set(n, m.text);
    }
    for (const n of ["tokens.json", ...modeFiles]) { const t = now.get(n)!; if (parses(t)) now.set(n, rewriteRefs(t, op.path, op.to)); }
    renamed.push([op.path, op.to]);
  }
  // (every file changed must parse: anything else is a bug here, never written)
  for (const [n, t] of now) if (t !== files.get(n) && !parses(t)) throw refuse(SystemEditError, "system_write_failed", `${n}: the token changes did not hold`, { status: 500, params: { file: n } });
  return { files: now, renamed, removed };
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
  const bad = (message: string, token: string) => refuse(SystemEditError, "bad_system_edit", message, { status: 400, params: { token } });
  const baseText = files.get("tokens.json");
  if (baseText === undefined) throw refuse(SystemEditError, "system_changed", "the folder has no .pi/design/tokens.json", { status: 409 });
  let baseRoot: JNode;
  try { baseRoot = spans(baseText); JSON.parse(baseText); } catch { throw refuse(SystemEditError, "system_invalid", "tokens.json is not JSON: fix it first", { status: 422, params: { problems: [{ file: "tokens.json", message: "not JSON" }] } }); }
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
    if ("error" in r) throw refuse(SystemEditError, "system_unwritable", `${file}: ${r.error}`, { status: 409, params: { file, token: e.path } });
    // (the result must parse and hold the value: anything else is a bug here, never written)
    let held: unknown;
    try { held = valueAt(r.text, segs); } catch { held = undefined; }
    if (JSON.stringify(held) !== JSON.stringify(e.value)) throw refuse(SystemEditError, "system_write_failed", `${file}: the edit of ${e.path} did not hold`, { status: 500, params: { file, token: e.path } });
    out.set(file, r.text);
  }
  return out;
}

/** An issue's identity across an edit (numbers aside: a contrast pair already below its minimum says another ratio). */
const issueKey = (x: Issue) => `${x.file}\0${x.token ?? ""}\0${x.message.replace(/\d+(?:\.\d+)?/g, "#")}`;
/**
 * The errors of `after` that `before` did not have; `renamed` ([from, to], in order: Stage 4.6c's ops) names `before`'s
 * tokens as `after` does (an error a renamed token already had is not new).
 */
export function newErrors(before: DesignSystem, after: DesignSystem | undefined, renamed: readonly (readonly [string, string])[] = []): Issue[] {
  if (!after) return [{ file: "tokens.json", message: "the design system would be gone" }];
  const swaps = renamed.map(([a, b]) => [new RegExp(`(?<![A-Za-z0-9_.-])${a.replace(/[.\-]/g, "\\$&")}(?![A-Za-z0-9_-]|\\.[A-Za-z0-9_-])`, "g"), b] as const);
  const named = (s: string) => swaps.reduce((x, [re, b]) => x.replace(re, b), s);
  const had = new Set(before.errors.map((x) => issueKey({ ...x, ...(x.token ? { token: named(x.token) } : {}), message: named(x.message) })));
  return after.errors.filter((x) => !had.has(issueKey(x)));
}
