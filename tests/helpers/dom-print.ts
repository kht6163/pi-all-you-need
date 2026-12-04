// (Stage 8.8y6) A failed expect with a happy-dom node inside must print short and end. Unchanged, bun prints the
// node's whole graph (its window, document and every other node, by their own symbol fields): the 2026-12-04 22:03
// OOM (.wt/notes/8.8/oom-incident.md) was `expect([..., el]).toEqual([..., other])` growing to 67 GiB, a failed
// `expect(document.activeElement).toBe(el)` writes about 66 MB, `expect(el).toBeNull()` about 25 MB (tests/
// dom-print.serial.test.ts measures them). Two parts, put on by tests/helpers/web.ts webEnv while happy-dom is the page:
// - toBe / toBeNull / any message that inspects a value: bun calls the value's Bun.inspect.custom (the same symbol as
//   Symbol.for("nodejs.util.inspect.custom")), so Node.prototype and the window's prototype get one that says
//   `<button#ok.btn.primary>`, `#text "…"`, `#document`, `[Window]`. Taken off with happy-dom (domPrintOff).
// - toEqual / toStrictEqual: bun's diff does not ask the custom inspect; it walks the objects' own fields. So these
//   two matchers are replaced (expect.extend replaces a built-in one) by a wrapper: a value with no node in it (arrays,
//   plain objects, Maps and Sets, 8 levels) goes to bun's own matcher as before (its diff, its asymmetric matchers);
//   one with a node is compared the same way (the matcher context's equals, Bun.deepEquals strict) and a failure says
//   both sides through the short inspect. Outside webEnv's happy-dom the wrapper is bun's own matcher.
import { expect } from "bun:test";

const CUSTOM = Bun.inspect.custom;
let on = false;
const patched: { proto: any; had: boolean; old: unknown }[] = [];

/** A node as a short line: `<tag#id.class>` for an element, nodeName otherwise (text: its first 40 characters). */
export function shortNode(n: any): string {
  if (!n || typeof n !== "object") return String(n);
  if (n.nodeType === 1) {
    const tag = String(n.tagName ?? n.nodeName ?? "?").toLowerCase();
    const id = n.id ? `#${n.id}` : "";
    const cls = typeof n.className === "string" && n.className.trim() ? "." + n.className.trim().split(/\s+/).join(".") : "";
    return `<${tag}${id}${cls}>`;
  }
  if (n.nodeType === 3) {
    const t = String(n.data ?? "");
    return `#text ${JSON.stringify(t.length > 40 ? t.slice(0, 40) + "…" : t)}`;
  }
  return String(n.nodeName ?? "[node]");
}

function hasNode(v: unknown, depth: number, seen: Set<object>): boolean {
  if (!v || typeof v !== "object" || depth > 8 || seen.has(v)) return false;
  const Node = (globalThis as any).Node;
  if (Node && v instanceof Node) return true;
  if (v === (globalThis as any).window) return true;
  seen.add(v);
  if (Array.isArray(v)) return v.some((x) => hasNode(x, depth + 1, seen));
  if (v instanceof Map) return [...v].some(([k, x]) => hasNode(k, depth + 1, seen) || hasNode(x, depth + 1, seen));
  if (v instanceof Set) return [...v].some((x) => hasNode(x, depth + 1, seen));
  const p = Object.getPrototypeOf(v);
  if (p !== Object.prototype && p !== null) return false;
  return Object.values(v).some((x) => hasNode(x, depth + 1, seen));
}

/** Whether a value has a happy-dom node (or the window) in it: arrays, plain objects, Maps, Sets. */
export function containsNode(v: unknown): boolean {
  return on && hasNode(v, 0, new Set());
}

const proto = Object.getPrototypeOf(expect(0));
const builtin = { toEqual: proto.toEqual as Function, toStrictEqual: proto.toStrictEqual as Function };

function wrap(name: "toEqual" | "toStrictEqual") {
  return function (this: any, received: unknown, expected: unknown) {
    if (!containsNode(received) && !containsNode(expected)) {
      // bun's own matcher, as without this wrapper (it throws its own message when the expect fails)
      builtin[name].call(this.isNot ? expect(received).not : expect(received), expected);
      return { pass: !this.isNot, message: () => "" };
    }
    const pass = name === "toEqual" ? this.equals(received, expected) : Bun.deepEquals(received, expected, true);
    const show = (v: unknown) => Bun.inspect(v, { depth: 4 });
    return {
      pass,
      message: () => `expect(received)${this.isNot ? ".not" : ""}.${name}(expected) — a happy-dom node inside, printed short (tests/helpers/dom-print.ts)\n\n`
        + `Expected: ${this.isNot ? "not " : ""}${show(expected)}\nReceived: ${show(received)}\n`,
    };
  };
}
let extended = false;

/** Short prints for happy-dom's nodes and window, and the node-aware toEqual / toStrictEqual: after register. */
export function domPrintOn(): void {
  const g = globalThis as any;
  if (!extended) { expect.extend({ toEqual: wrap("toEqual"), toStrictEqual: wrap("toStrictEqual") } as any); extended = true; }
  const short = function (this: any) { return shortNode(this); };
  const protos = [g.Node?.prototype, g.window ? Object.getPrototypeOf(g.window) : null].filter(Boolean);
  for (const p of protos) {
    if (patched.some((x) => x.proto === p)) continue;
    patched.push({ proto: p, had: Object.prototype.hasOwnProperty.call(p, CUSTOM), old: p[CUSTOM] });
    Object.defineProperty(p, CUSTOM, { value: p === protos[0] ? short : () => "[Window]", configurable: true, writable: true });
  }
  on = true;
}

/** Takes the short prints off again (before happy-dom is unregistered); the matchers go back to bun's own. */
export function domPrintOff(): void {
  for (const { proto: p, had, old } of patched.splice(0)) {
    if (had) Object.defineProperty(p, CUSTOM, { value: old, configurable: true, writable: true });
    else delete p[CUSTOM];
  }
  on = false;
}
