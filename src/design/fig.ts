// A Figma `.fig` file decoded offline for the design system scan (Stage 4.7t, D232; adapted from pi-pocket (MIT)
// release/0.28.0 #212 1b91a7ba, src/server/design/scan-fig-container.ts and scan-fig-kiwi.ts). No dependency: a .fig is a
// ZIP holding canvas.fig (and images/, meta.json), or that canvas.fig itself — a header ("fig-kiwi", "fig-jam." …), a
// version and length-prefixed chunks: a kiwi schema, then the file's message, each raw deflate, zlib or zstd
// (node:zlib). The schema travels inside the file, so the message is read by an interpreter of that schema: nothing is
// compiled, evaluated or run, and no account, token or network is needed.
//
// The bytes are untrusted project data (read through the session's env like the scan's stylesheets: the sandbox helper,
// the SSH helper, or the host for a host-mode project) and decoded here, in the process that runs the scan (D207's
// place), with every read bounded (FIG_LIMITS): the file's bytes; a ZIP's entries (count, no ZIP64, method stored or
// deflate) and the claimed size of canvas.fig checked before it is inflated; every decompression with a ceiling on what
// it may produce (maxOutputLength: a bomb stops at the ceiling, it is never made whole); the sum after decompression;
// the definitions and fields of the schema; the values decoded (every field, list element and byte list counts); a
// list's length; a string's length; the nesting; the time (checked as values are read). Decoded objects have no
// prototype (a field named __proto__ is a plain key). A file that cannot be read throws FigError with a reason for a
// person; the scan turns it into a note. The scan runs this in a Bun Worker with a hard deadline (src/design/fig-run.ts,
// Stage 4.7x, D234): the limit on time here gives the reason, the worker's deadline makes it hard.
//
// pi-pocket reads an enum field as its number; here it is its name from the schema's enum (Figma's own files hold
// node types, style types and units as enums), a number only when the enum has no such value.
import { inflateRawSync, inflateSync, zstdDecompressSync } from "node:zlib";

export type Obj = Record<string, unknown>;

export type FigLimits = {
  /** Bytes of the file (the env's whole-file read is capped at 10 MiB too). */
  file: number;
  /** Bytes after decompression: canvas.fig, the schema and the message together. */
  raw: number;
  /** Values decoded. */
  values: number;
  /** Elements of one list. */
  list: number;
  /** Bytes of one string. */
  chars: number;
  /** Nesting of definitions. */
  depth: number;
  /** Milliseconds for one file. */
  ms: number;
  /** Entries of a ZIP's central directory. */
  entries: number;
};

export const FIG_LIMITS: FigLimits = { file: 10 * 1024 * 1024, raw: 48 * 1024 * 1024, values: 2_000_000, list: 500_000, chars: 65_536, depth: 32, ms: 2000, entries: 4000 };

/** A file the scan cannot read, with the reason a person needs. */
export class FigError extends Error {
  constructor(reason: string) { super(reason); this.name = "FigError"; }
}
const fail = (reason: string): never => { throw new FigError(reason); };

// ---- the schema --------------------------------------------------------------------------------------------------------

const NATIVE = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"] as const;
const KINDS = ["ENUM", "STRUCT", "MESSAGE"] as const;
export type FigField = { name: string; type: string; array: boolean; tag: number };
export type FigDef = { name: string; kind: (typeof KINDS)[number]; fields: FigField[]; values?: Map<number, string> };
export type FigSchema = { defs: FigDef[]; byName: Map<string, FigDef> };
type Budget = { limits: FigLimits; started: number; values: number };

class Cursor {
  at = 0;
  constructor(readonly bytes: Uint8Array, readonly budget: Budget) {}
  get left() { return this.bytes.length - this.at; }
  /** Every value passes here: the count and (now and then) the time. */
  spend(n = 1) {
    const b = this.budget;
    b.values += n;
    if (b.values > b.limits.values) fail(`it holds more than ${b.limits.values} values, more than a design system needs`);
    if (b.values % 4096 < n && Date.now() - b.started > b.limits.ms) fail(`reading it took longer than ${b.limits.ms / 1000} s`);
  }
  byte(): number {
    if (this.at >= this.bytes.length) fail("it ends in the middle of a value");
    this.spend();
    return this.bytes[this.at++]!;
  }
  take(n: number): Uint8Array {
    if (n < 0 || n > this.left) fail(`a value claims ${n} bytes, more than the ${this.left} left`);
    const s = this.bytes.subarray(this.at, this.at + n);
    this.at += n;
    return s;
  }
  varUint(): number {
    let v = 0, shift = 0, b = 0;
    do { b = this.byte(); v |= (b & 127) << shift; shift += 7; } while (b & 128 && shift < 35);
    return v >>> 0;
  }
  varInt(): number { const v = this.varUint() | 0; return v & 1 ? ~(v >>> 1) : v >>> 1; }
  varUint64(): number | string {
    let v = 0n, shift = 0n, b = 0;
    do { b = this.byte(); v |= BigInt(b & 127) << shift; shift += 7n; } while (b & 128 && shift < 70n);
    return v <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(v) : v.toString();
  }
  /** kiwi's float: one zero byte is 0, else 4 bytes with the bits rotated. */
  varFloat(): number {
    if (this.at >= this.bytes.length) fail("it ends in the middle of a number");
    this.spend();
    if (this.bytes[this.at] === 0) { this.at++; return 0; }
    const f = this.take(4);
    const r = (f[0]! | (f[1]! << 8) | (f[2]! << 16) | (f[3]! << 24)) >>> 0;
    const view = new DataView(new ArrayBuffer(4));
    view.setUint32(0, ((r << 23) | (r >>> 9)) >>> 0, true);
    return view.getFloat32(0, true);
  }
  string(): string {
    const start = this.at, end = this.bytes.indexOf(0, start);
    if (end < 0) fail("it ends in the middle of a text");
    if (end - start > this.budget.limits.chars) fail(`it holds a text longer than ${this.budget.limits.chars} bytes`);
    this.at = end + 1;
    this.spend();
    return Buffer.from(this.bytes.buffer, this.bytes.byteOffset + start, end - start).toString("utf8");
  }
}

/** The schema a file carries: its definitions and their fields, each field's type resolved by name. */
export function readSchema(bytes: Uint8Array, budget: Budget): FigSchema {
  const c = new Cursor(bytes, budget);
  const count = c.varUint();
  if (count > 12_000) fail(`its schema claims ${count} definitions`);
  const defs: FigDef[] = [];
  const codes: number[][] = [];
  for (let i = 0; i < count; i++) {
    const name = c.string();
    const kind = KINDS[c.byte()];
    if (!kind) fail("its schema has a definition of an unknown kind");
    const n = c.varUint();
    if (n > 2000) fail(`its schema gives ${n} fields to one definition`);
    const fields: FigField[] = [], fc: number[] = [];
    for (let j = 0; j < n; j++) {
      const fname = c.string(), code = c.varInt(), array = (c.byte() & 1) === 1, tag = c.varUint();
      fields.push({ name: fname, type: "", array, tag });
      fc.push(code);
    }
    defs.push({ name, kind: kind!, fields });
    codes.push(fc);
  }
  defs.forEach((def, i) => {
    if (def.kind === "ENUM") { def.values = new Map(def.fields.map((f) => [f.tag, f.name])); return; }
    def.fields.forEach((f, j) => {
      const code = codes[i]![j]!;
      if (code < 0) f.type = NATIVE[~code] ?? fail(`its schema names an unknown type (${code})`);
      else {
        const target = defs[code] ?? fail(`its schema names a definition it does not have (${code})`);
        f.type = target.kind === "ENUM" ? `enum:${target.name}` : target.name;
      }
    });
  });
  return { defs, byName: new Map(defs.map((d) => [d.name, d])) };
}

// ---- the message -------------------------------------------------------------------------------------------------------

function decodeDef(c: Cursor, schema: FigSchema, def: FigDef, depth: number): Obj {
  if (depth > c.budget.limits.depth) fail(`its data nests deeper than ${c.budget.limits.depth} levels`);
  const out: Obj = Object.create(null);
  if (def.kind === "STRUCT") {
    for (const f of def.fields) out[f.name] = readField(c, schema, f, depth);
    return out;
  }
  if (def.kind !== "MESSAGE") fail(`its data reads an enum ("${def.name}") as a message`);
  for (;;) {
    const tag = c.varUint();
    if (tag === 0) return out;
    const f = def.fields.find((x) => x.tag === tag) ?? fail(`its data holds a field (${tag}) its schema does not name`);
    out[f.name] = readField(c, schema, f, depth);
  }
}

function readField(c: Cursor, schema: FigSchema, f: FigField, depth: number): unknown {
  if (!f.array) return readValue(c, schema, f.type, depth);
  const n = c.varUint();
  if (f.type === "byte") { c.spend(); return c.take(n); }
  if (n > c.budget.limits.list) fail(`its data claims a list of ${n} values`);
  c.spend(n);
  const out: unknown[] = [];
  for (let i = 0; i < n; i++) out.push(readValue(c, schema, f.type, depth));
  return out;
}

function readValue(c: Cursor, schema: FigSchema, type: string, depth: number): unknown {
  switch (type) {
    case "bool": return c.byte() !== 0;
    case "byte": return c.byte();
    case "int": return c.varInt();
    case "uint": return c.varUint();
    case "float": return c.varFloat();
    case "string": return c.string();
    case "int64": case "uint64": return c.varUint64();
  }
  if (type.startsWith("enum:")) {
    const v = c.varUint();
    return schema.byName.get(type.slice(5))?.values?.get(v) ?? v;
  }
  const def = schema.byName.get(type) ?? fail(`its schema names a type it does not have ("${type.slice(0, 40)}")`);
  return decodeDef(c, schema, def, depth + 1);
}

/** The schema's root: Figma names it Message; else its last message. */
const rootOf = (s: FigSchema) => s.byName.get("Message") ?? [...s.defs].reverse().find((d) => d.kind === "MESSAGE");

// ---- the container -----------------------------------------------------------------------------------------------------

const HEADERS = new Set(["fig-kiwi", "fig-jam.", "fig-deck", "fig-make", "fig-site", "fig-buzz"]);
const EOCD = 0x06054b50, CENTRAL = 0x02014b50, LOCAL = 0x04034b50;
type ZipEntry = { name: string; method: number; compressed: number; uncompressed: number; offset: number };

/** A bare container's chunks (the schema, then the message, then whatever follows). */
function kiwiChunks(b: Buffer, limits: FigLimits): Buffer[] {
  const header = b.subarray(0, 8).toString("latin1");
  if (!HEADERS.has(header)) fail(`it is not a Figma file (it starts "${header.slice(0, 8).replace(/[^\x20-\x7e]/g, "?")}", not "fig-kiwi")`);
  if (b.length < 12) fail("it ends before its chunks");
  const chunks: Buffer[] = [];
  let at = 12, total = 0;
  while (at + 4 <= b.length && chunks.length < 8) {
    const n = b.readUInt32LE(at);
    at += 4;
    if (n > b.length - at) fail(`a chunk claims ${n} bytes, more than the ${b.length - at} left`);
    if ((total += n) > limits.raw) fail(`its chunks claim more than ${limits.raw} bytes`);
    chunks.push(b.subarray(at, at + n));
    at += n;
  }
  if (chunks.length < 2) fail(`it holds ${chunks.length} chunk${chunks.length === 1 ? "" : "s"}, not the schema and the data a .fig has`);
  return chunks;
}

function zipEntries(b: Buffer, limits: FigLimits): ZipEntry[] {
  let end = -1;
  for (let at = b.length - 22, floor = Math.max(0, b.length - 65_557); at >= floor; at--) if (b.readUInt32LE(at) === EOCD) { end = at; break; }
  if (end < 0) fail("it is a ZIP without a central directory");
  const count = b.readUInt16LE(end + 10), start = b.readUInt32LE(end + 16);
  if (count === 0xffff || start === 0xffffffff) fail("it is a ZIP64 file, which the scan does not read");
  if (count > limits.entries) fail(`it is a ZIP of ${count} files, more than the ${limits.entries} a .fig has`);
  const out: ZipEntry[] = [];
  let at = start;
  for (let i = 0; i < count; i++) {
    if (at + 46 > b.length || b.readUInt32LE(at) !== CENTRAL) fail("its ZIP central directory is broken");
    const nameLen = b.readUInt16LE(at + 28), extra = b.readUInt16LE(at + 30), comment = b.readUInt16LE(at + 32);
    if (at + 46 + nameLen > b.length) fail("its ZIP central directory ends in a name");
    out.push({ name: b.subarray(at + 46, at + 46 + nameLen).toString("utf8"), method: b.readUInt16LE(at + 10), compressed: b.readUInt32LE(at + 20), uncompressed: b.readUInt32LE(at + 24), offset: b.readUInt32LE(at + 42) });
    at += 46 + nameLen + extra + comment;
  }
  return out;
}

function zipBytes(b: Buffer, e: ZipEntry, limits: FigLimits): Buffer {
  if (e.uncompressed > limits.raw) fail(`its ${e.name} claims ${e.uncompressed} bytes, more than the ${limits.raw} the scan reads`);
  if (e.offset + 30 > b.length || b.readUInt32LE(e.offset) !== LOCAL) fail(`its ZIP entry ${e.name} has no local header`);
  const start = e.offset + 30 + b.readUInt16LE(e.offset + 26) + b.readUInt16LE(e.offset + 28);
  if (start > b.length || e.compressed > b.length - start) fail(`its ZIP entry ${e.name} is cut short`);
  const data = b.subarray(start, start + e.compressed);
  if (e.method === 0) return data;
  if (e.method !== 8) fail(`its ZIP entry ${e.name} uses compression ${e.method}, not deflate`);
  // (the claim is the ceiling: an entry that inflates past what it claims is refused, not inflated further)
  return inflate(data, Math.min(limits.raw, e.uncompressed), e.name);
}

/** zstd, raw deflate or zlib, whichever the chunk is, never past `ceiling` bytes. */
function inflate(data: Buffer, ceiling: number, what: string): Buffer {
  if (data.length >= 4 && data[0] === 0x28 && data[1] === 0xb5 && data[2] === 0x2f && data[3] === 0xfd) {
    try { return zstdDecompressSync(data, { maxOutputLength: Math.max(1, ceiling) }) as Buffer; }
    catch { return fail(`its ${what} is zstd that does not decompress within ${ceiling} bytes`); }
  }
  for (const f of [inflateRawSync, inflateSync]) {
    try { return f(data, { maxOutputLength: Math.max(1, ceiling) }) as Buffer; } catch {}
  }
  return fail(`its ${what} is not deflate or zstd, or it is bigger than ${ceiling} bytes`);
}

export type FigDecoded = {
  container: "zip" | "kiwi";
  /** The message's nodes (nodeChanges): layers, variable collections, variables, styles. */
  nodes: Obj[];
  /** The names of a ZIP's entries (not read). */
  entries: string[];
};

/** Decodes a .fig's bytes (see the head comment); throws FigError. */
export function decodeFig(input: Uint8Array, limits: FigLimits = FIG_LIMITS): FigDecoded {
  const b = Buffer.from(input.buffer, input.byteOffset, input.byteLength);
  if (!b.length) fail("the file is empty");
  if (b.length > limits.file) fail(`it is ${b.length} bytes, more than the ${limits.file} the scan reads`);
  const budget: Budget = { limits, started: Date.now(), values: 0 };
  let inner = b, entries: string[] = [], container: "zip" | "kiwi" = "kiwi";
  if (b.length >= 4 && b[0] === 0x50 && b[1] === 0x4b) {
    container = "zip";
    const list = zipEntries(b, limits);
    entries = list.map((e) => e.name).slice(0, 200);
    const canvas = list.find((e) => e.name.toLowerCase() === "canvas.fig") ?? list.filter((e) => /\.fig$/i.test(e.name)).at(-1) ?? fail("it is a ZIP with no canvas.fig in it");
    inner = zipBytes(b, canvas, limits);
  }
  const chunks = kiwiChunks(inner, limits);
  let left = limits.raw - (container === "zip" ? inner.length : 0);
  const schemaBytes = inflate(chunks[0]!, Math.max(0, left), "schema");
  left -= schemaBytes.length;
  const dataBytes = inflate(chunks[1]!, Math.max(0, left), "data");
  if (Date.now() - budget.started > limits.ms) fail(`reading it took longer than ${limits.ms / 1000} s`);
  const schema = readSchema(schemaBytes, budget);
  const root = rootOf(schema) ?? fail("its schema has no message to read");
  const message = decodeDef(new Cursor(dataBytes, budget), schema, root, 0);
  const changes = message.nodeChanges;
  const nodes = Array.isArray(changes) ? changes.filter((n): n is Obj => !!n && typeof n === "object" && !Array.isArray(n) && !(n instanceof Uint8Array)) : [];
  return { container, nodes, entries };
}
