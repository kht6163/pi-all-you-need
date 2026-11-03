// A tiny synthetic Figma .fig writer for the tests (Stage 4.7t; after pi-pocket (MIT) #212 test/design-fig.test.ts's
// encoder): a kiwi schema with the field names Figma's files use (enums for node types, style types, resolved types,
// units, effect and paint types, as Figma writes them), a message of nodes, in a bare "fig-kiwi" container (deflate or
// zstd chunks) or a ZIP holding canvas.fig. Never a downloaded file.
import { deflateRawSync, zstdCompressSync } from "node:zlib";

type Field = [name: string, type: string, array?: boolean];
export type Def = { name: string; kind: "ENUM" | "STRUCT" | "MESSAGE"; fields: Field[] };

const NATIVE = ["bool", "byte", "int", "uint", "float", "string", "int64", "uint64"];
const en = (name: string, values: string[]): Def => ({ name, kind: "ENUM", fields: values.map((v) => [v, ""]) });

export const DEFS: Def[] = [
  en("NodeType", ["NONE", "DOCUMENT", "CANVAS", "FRAME", "TEXT", "INSTANCE", "SYMBOL", "VARIABLE_SET", "VARIABLE", "STYLE"]),
  en("StyleType", ["NONE", "FILL", "TEXT", "EFFECT", "GRID"]),
  en("VariableResolvedDataType", ["BOOLEAN", "FLOAT", "STRING", "COLOR"]),
  en("NumberUnits", ["RAW", "PIXELS", "PERCENT"]),
  en("EffectType", ["INNER_SHADOW", "DROP_SHADOW", "FOREGROUND_BLUR"]),
  en("PaintType", ["SOLID", "GRADIENT_LINEAR", "IMAGE"]),
  { name: "GUID", kind: "STRUCT", fields: [["sessionID", "uint"], ["localID", "uint"]] },
  { name: "Vector", kind: "STRUCT", fields: [["x", "float"], ["y", "float"]] },
  { name: "Color", kind: "STRUCT", fields: [["r", "float"], ["g", "float"], ["b", "float"], ["a", "float"]] },
  { name: "VariableID", kind: "MESSAGE", fields: [["guid", "GUID"]] },
  { name: "VariableSetMode", kind: "MESSAGE", fields: [["id", "GUID"], ["name", "string"]] },
  { name: "VariableSetID", kind: "MESSAGE", fields: [["guid", "GUID"]] },
  { name: "VariableAnyValue", kind: "MESSAGE", fields: [["boolValue", "bool"], ["textValue", "string"], ["floatValue", "float"], ["alias", "VariableID"], ["colorValue", "Color"]] },
  { name: "VariableData", kind: "MESSAGE", fields: [["value", "VariableAnyValue"]] },
  { name: "VariableDataValuesEntry", kind: "MESSAGE", fields: [["modeID", "GUID"], ["variableData", "VariableData"]] },
  { name: "VariableDataValues", kind: "MESSAGE", fields: [["entries", "VariableDataValuesEntry", true]] },
  { name: "FontName", kind: "MESSAGE", fields: [["family", "string"], ["style", "string"]] },
  { name: "Number", kind: "MESSAGE", fields: [["value", "float"], ["units", "NumberUnits"]] },
  { name: "Effect", kind: "MESSAGE", fields: [["type", "EffectType"], ["color", "Color"], ["offset", "Vector"], ["radius", "float"], ["visible", "bool"], ["spread", "float"]] },
  { name: "Paint", kind: "MESSAGE", fields: [["type", "PaintType"], ["color", "Color"], ["opacity", "float"], ["visible", "bool"]] },
  {
    name: "NodeChange", kind: "MESSAGE", fields: [
      ["guid", "GUID"], ["type", "NodeType"], ["name", "string"], ["key", "string"],
      ["variableSetModes", "VariableSetMode", true], ["variableSetID", "VariableSetID"], ["variableDataValues", "VariableDataValues"], ["variableResolvedType", "VariableResolvedDataType"],
      ["styleType", "StyleType"], ["fontName", "FontName"], ["fontSize", "float"], ["lineHeight", "Number"], ["letterSpacing", "Number"],
      ["effects", "Effect", true], ["fillPaints", "Paint", true], ["blob", "byte", true],
    ],
  },
  { name: "Message", kind: "MESSAGE", fields: [["type", "uint"], ["nodeChanges", "NodeChange", true]] },
];

export const guid = (sessionID: number, localID: number) => ({ sessionID, localID });
/** A color as Figma holds it: four floats 0–1. */
export const color = (hex: string) => ({ r: parseInt(hex.slice(1, 3), 16) / 255, g: parseInt(hex.slice(3, 5), 16) / 255, b: parseInt(hex.slice(5, 7), 16) / 255, a: hex.length >= 9 ? parseInt(hex.slice(7, 9), 16) / 255 : 1 });

function varUint(out: number[], v: number) { let x = v >>> 0; do { const b = x & 127; x >>>= 7; out.push(x ? b | 128 : b); } while (x); }
const varInt = (out: number[], v: number) => varUint(out, v < 0 ? (~v << 1) | 1 : v << 1);
const text = (out: number[], s: string) => out.push(...Buffer.from(s, "utf8"), 0);
function float(out: number[], v: number) {
  const b = Buffer.alloc(4);
  b.writeFloatLE(v, 0);
  const bits = b.readUInt32LE(0), r = ((bits >>> 23) | (bits << 9)) >>> 0;
  if ((r & 255) === 0) { out.push(0); return; }
  out.push(r & 255, (r >>> 8) & 255, (r >>> 16) & 255, (r >>> 24) & 255);
}

export function schemaBytes(defs: Def[] = DEFS): Buffer {
  const out: number[] = [];
  varUint(out, defs.length);
  for (const d of defs) {
    text(out, d.name);
    out.push(d.kind === "ENUM" ? 0 : d.kind === "STRUCT" ? 1 : 2);
    varUint(out, d.fields.length);
    d.fields.forEach(([name, type, array], i) => {
      text(out, name);
      varInt(out, d.kind === "ENUM" ? 0 : NATIVE.includes(type) ? ~NATIVE.indexOf(type) : defs.findIndex((x) => x.name === type));
      out.push(array ? 1 : 0);
      varUint(out, d.kind === "ENUM" ? i : i + 1);
    });
  }
  return Buffer.from(out);
}

function writeValue(out: number[], type: string, v: unknown, defs: Def[]) {
  switch (type) {
    case "bool": out.push(v ? 1 : 0); return;
    case "byte": out.push(Number(v) & 255); return;
    case "int": varInt(out, Number(v)); return;
    case "uint": varUint(out, Number(v)); return;
    case "float": float(out, Number(v)); return;
    case "string": text(out, String(v)); return;
  }
  const d = defs.find((x) => x.name === type);
  if (!d) throw new Error(`no ${type}`);
  if (d.kind === "ENUM") { const i = d.fields.findIndex(([n]) => n === v); if (i < 0) throw new Error(`no ${type}.${v}`); varUint(out, i); return; }
  writeDef(out, d, v as Record<string, unknown>, defs);
}
function writeDef(out: number[], d: Def, v: Record<string, unknown>, defs: Def[]) {
  if (d.kind === "STRUCT") { for (const [n, t] of d.fields) writeValue(out, t, v[n], defs); return; }
  d.fields.forEach(([n, t, array], i) => {
    const x = v[n];
    if (x === undefined) return;
    varUint(out, i + 1);
    if (!array) return writeValue(out, t, x, defs);
    if (t === "byte") { const b = x as Uint8Array; varUint(out, b.length); out.push(...b); return; }
    varUint(out, (x as unknown[]).length);
    for (const e of x as unknown[]) writeValue(out, t, e, defs);
  });
  out.push(0);
}
export function messageBytes(message: Record<string, unknown>, defs: Def[] = DEFS): Buffer {
  const out: number[] = [];
  writeDef(out, defs.find((d) => d.name === "Message")!, message, defs);
  return Buffer.from(out);
}

/** A bare container: header, version, the two chunks (deflate, or zstd for the data). */
export function kiwiFile(nodes: Record<string, unknown>[], o: { zstd?: boolean; header?: string; defs?: Def[]; schema?: Buffer; data?: Buffer } = {}): Buffer {
  const schema = o.schema ?? deflateRawSync(schemaBytes(o.defs));
  const data = o.data ?? (o.zstd ? zstdCompressSync(messageBytes({ type: 1, nodeChanges: nodes }, o.defs)) : deflateRawSync(messageBytes({ type: 1, nodeChanges: nodes }, o.defs)));
  const head = Buffer.alloc(12);
  head.write((o.header ?? "fig-kiwi").padEnd(8, " "), 0, "latin1");
  head.writeUInt32LE(48, 8);
  const len = (b: Buffer) => { const l = Buffer.alloc(4); l.writeUInt32LE(b.length, 0); return l; };
  return Buffer.concat([head, len(schema), schema, len(data), data]);
}

/** A ZIP of `entries` (stored, or deflate with `deflate`); `claim` overrides an entry's claimed size. */
export function zipFile(entries: Record<string, Buffer>, o: { deflate?: boolean; claim?: Record<string, number> } = {}): Buffer {
  const locals: Buffer[] = [], centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, raw] of Object.entries(entries)) {
    const data = o.deflate ? deflateRawSync(raw) : raw, nm = Buffer.from(name, "utf8"), size = o.claim?.[name] ?? raw.length;
    const l = Buffer.alloc(30);
    l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(20, 4); l.writeUInt16LE(o.deflate ? 8 : 0, 8);
    l.writeUInt32LE(data.length, 18); l.writeUInt32LE(size, 22); l.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(o.deflate ? 8 : 0, 10);
    c.writeUInt32LE(data.length, 20); c.writeUInt32LE(size, 24); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(offset, 42);
    locals.push(l, nm, data);
    centrals.push(c, nm);
    offset += 30 + nm.length + data.length;
  }
  const cd = Buffer.concat(centrals), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(Object.keys(entries).length, 8); end.writeUInt16LE(Object.keys(entries).length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

/** A design system file: a collection with Light / Dark / Brand modes, colors, an alias, numbers, a font, and styles. */
export function designNodes(): Record<string, unknown>[] {
  const L = guid(1, 1), D = guid(1, 2), B = guid(1, 3), set = { guid: guid(1, 10) };
  const v = (local: number, name: string, resolved: string, values: [ReturnType<typeof guid>, Record<string, unknown>][], key?: string) => ({
    guid: guid(2, local), type: "VARIABLE", name, ...(key ? { key } : {}), variableSetID: set, variableResolvedType: resolved,
    variableDataValues: { entries: values.map(([modeID, value]) => ({ modeID, variableData: { value } })) },
  });
  return [
    { guid: guid(0, 1), type: "DOCUMENT", name: "Document" },
    { guid: guid(0, 2), type: "FRAME", name: "Frame 1" },
    { guid: guid(0, 3), type: "SYMBOL", name: "Button" },
    { guid: guid(1, 10), type: "VARIABLE_SET", name: "Tokens", variableSetModes: [{ id: L, name: "Light" }, { id: D, name: "Dark" }, { id: B, name: "Brand X" }] },
    v(1, "Colors/Brand/Primary", "COLOR", [[L, { colorValue: color("#1a73e8") }], [D, { colorValue: color("#8ab4f8") }], [B, { colorValue: color("#ff0066") }]], "k-primary"),
    v(2, "Colors/Text/Default", "COLOR", [[L, { colorValue: color("#1f2328") }], [D, { colorValue: color("#f0f0f0") }]]),
    v(3, "Colors/Link", "COLOR", [[L, { alias: { guid: guid(2, 1) } }], [D, { alias: { guid: guid(2, 1) } }]]),
    v(4, "Spacing/sm", "FLOAT", [[L, { floatValue: 8 }]]),
    v(5, "Radius/Card", "FLOAT", [[L, { floatValue: 12 }]]),
    v(6, "Font/Body", "STRING", [[L, { textValue: "Inter" }]]),
    v(7, "Flags/Beta", "BOOLEAN", [[L, { boolValue: true }]]),
    v(8, "Copy/Hello", "STRING", [[L, { textValue: "Hello" }]]),
    v(9, "Colors/Overlay", "COLOR", [[L, { colorValue: color("#00000080") }]]),
    { guid: guid(3, 1), type: "STYLE", styleType: "TEXT", name: "Typography/Heading/H1", fontName: { family: "Inter", style: "Semi Bold" }, fontSize: 32, lineHeight: { value: 120, units: "PERCENT" }, letterSpacing: { value: -2, units: "PERCENT" } },
    { guid: guid(3, 2), type: "STYLE", styleType: "EFFECT", name: "Effects/Card", effects: [{ type: "DROP_SHADOW", color: color("#00000033"), offset: { x: 0, y: 2 }, radius: 8, visible: true, spread: 0 }] },
    { guid: guid(3, 3), type: "STYLE", styleType: "FILL", name: "Palette/Surface", fillPaints: [{ type: "SOLID", color: color("#ffffff"), visible: true }] },
    { guid: guid(3, 4), type: "STYLE", styleType: "FILL", name: "Gradient", fillPaints: [{ type: "GRADIENT_LINEAR", color: color("#ffffff"), visible: true }] },
  ];
}
