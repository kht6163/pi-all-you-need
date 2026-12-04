// The order numbers in use, per registry (Stage 5.1d): what a plan for a wave reads before it hands out numbers (AGENTS.md
// 1c "order는 착수 전에", docs/coding-rules.md §5), from the registrations themselves, read the way their tests read
// them: the page's hub hooks, overlays and SSE handlers from its runtime lists (Stage 8.8k, D431: the served app.js and
// every web/features folder loaded in happy-dom, tests/helpers/web-registries.ts, tests/web-registries.test.ts; a slot
// named as a hook shares its numbering), the server's state contributors, prompt sections and
// tool guards from their register calls in src/ (tests/features.test.ts, prompt-sections, tool-guards), the extension
// switches from the process's own table (src/features/extensions.ts extensions, filled when the modules load), and the
// entry ids of tests/fixtures/view-items.json's first case (its bands). tests/orders.test.ts checks that nothing is
// missed. The command: `bun run orders [--digit N] [--registry <part of a name>] [--who]` (scripts/orders.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extensions } from "../../src/features/extensions.ts";
import { ROOT } from "./env.ts";
import { headSource } from "./source.ts";
import { pageRegistries, type PageRegistries } from "./web-registries.ts";
import "../../src/server.ts"; // (every module that registers a switch, at its top level)

/** Numbers no longer in use that are never given again (src/features/sections.ts: 78 was archify_output, D158). */
export const RETIRED: Readonly<Record<string, readonly number[]>> = { "prompt section": [78] };
/** One number in use: the order and what holds it (a handler's text, an overlay's name, a key, an id). */
export type OrderUse = { order: number; who: string };
/** A registry's numbers in use, ascending (`kind` "ids": view-items entry ids, given out in bands of ten). */
export type OrderTable = { registry: string; kind: "order" | "ids"; used: OrderUse[] };

const sorted = (u: OrderUse[]) => u.sort((a, b) => a.order - b.order || a.who.localeCompare(b.who));
/** The hook names the page declares (its hookRegistry([...]) list: web/core/page-head.ts since Stage 8.8e), in their order there. */
export function declaredHooks(head = headSource()): string[] {
  return JSON.parse(/hookRegistry\((\[[^\]]*\])\)/.exec(head)![1]!);
}
/** src/**\/*.ts with their text (relative path -> text). */
function serverFiles(): [string, string][] {
  return (readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).sort().map((f) => [`src/${f}`, readFileSync(join(ROOT, "src", f), "utf8")]);
}
/** Every `<call>("<key>", { order: N` in src/ (the option first, the object may start on the next line). */
function serverCalls(call: RegExp): OrderUse[] {
  const re = new RegExp(`${call.source}\\("([\\w-]+)", \\{\\s*order: (\\d+)`, "g"), out: OrderUse[] = [];
  for (const [f, src] of serverFiles()) for (const m of src.matchAll(re)) out.push({ order: Number(m[2]), who: `${m[1]} (${f})` });
  return sorted(out);
}
/** The call sites `<call>("` in src/, comment lines left out (what serverCalls must have parsed all of, for
 * tests/orders.test.ts). */
export function serverCallCount(call: RegExp): number {
  const re = new RegExp(`${call.source}\\("`, "g");
  let n = 0;
  for (const [, src] of serverFiles()) for (const l of src.split("\n")) if (!/^\s*(\/\/|\/\*|\*)/.test(l)) n += l.match(re)?.length ?? 0;
  return n;
}
export const STATE_CALL = /\b(?:registerState|sessionState\.register)/;
export const SECTION_CALL = /\bprompt\.register/;
export const GUARD_CALL = /\btoolGuards\.register/;

/**
 * (Stage 8.8k, D431) The page's runtime lists as order tables: each hub hook (app.js's App.on and React's hook / entry /
 * onState..., one list) with the slot of the same name (sessionRow, quoteOffer, quoteStrips: the hooks those slots
 * replaced, one numbering; who: the part's id or component, "(slot)"), each overlay occasion, each SSE stream (one order
 * per stream, whatever the event: a "both" handler takes its number on both).
 */
export function pageTables(reg: PageRegistries = pageRegistries()): OrderTable[] {
  const out: OrderTable[] = [];
  for (const h of reg.declared) out.push({ registry: `hook ${h}`, kind: "order", used: sorted([...reg.hooks[h]!, ...(reg.slots[h] ?? []).map((s) => ({ order: s.order, who: `${s.who} (slot)` }))]) });
  for (const occ of Object.keys(reg.overlays).sort()) out.push({ registry: `overlay ${occ}`, kind: "order", used: sorted([...reg.overlays[occ]!]) });
  for (const stream of ["session", "list"] as const) out.push({ registry: `sse ${stream}`, kind: "order", used: sorted([...reg.sse[stream]]) });
  return out;
}

/** Every registry's numbers in use (the page's from its runtime lists, Stage 8.8k). */
export function orderTables(reg?: PageRegistries): OrderTable[] {
  const out: OrderTable[] = pageTables(reg);
  out.push({ registry: "state contributor", kind: "order", used: serverCalls(STATE_CALL) });
  out.push({ registry: "prompt section", kind: "order", used: serverCalls(SECTION_CALL) });
  out.push({ registry: "tool guard", kind: "order", used: serverCalls(GUARD_CALL) });
  out.push({ registry: "extension switch", kind: "order", used: sorted(extensions.list().map((e) => ({ order: e.order, who: e.id }))) });
  const cases = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/view-items.json"), "utf8"));
  const ids = new Map<number, string>();
  for (const e of cases[0].value.entries) if (typeof e.id === "number" && !ids.has(e.id)) ids.set(e.id, String(e.kind));
  out.push({ registry: "view-items id", kind: "ids", used: sorted([...ids].map(([order, who]) => ({ order, who }))) });
  return out;
}

/** The numbers 1..`upTo` ending in `digit` (0-9) that `used` does not hold. */
export function freeOrders(used: readonly number[], digit: number, upTo: number): number[] {
  const taken = new Set(used), out: number[] = [];
  for (let n = digit === 0 ? 10 : digit; n <= upTo; n += 10) if (!taken.has(n)) out.push(n);
  return out;
}
/** Where free numbers are looked for: ten past the highest in use, at least 100, a multiple of ten. */
export const searchEnd = (used: readonly number[]) => Math.max(100, Math.ceil((Math.max(0, ...used) + 10) / 10) * 10);
/** "1-3, 7, 9-10" for ascending numbers. */
export function ranges(ns: readonly number[]): string {
  const out: string[] = [];
  for (let i = 0; i < ns.length; i++) {
    let j = i;
    while (j + 1 < ns.length && ns[j + 1] === ns[j]! + 1) j++;
    out.push(i === j ? String(ns[i]) : `${ns[i]}-${ns[j]}`);
    i = j;
  }
  return out.join(", ");
}
/** The bands of ten (their first id) no view-items id falls in, up to `upTo`. */
export function freeBands(used: readonly number[], upTo: number): number[] {
  const taken = new Set(used.map((n) => Math.floor(n / 10) * 10)), out: number[] = [];
  for (let b = 10; b < upTo; b += 10) if (!taken.has(b)) out.push(b);
  return out;
}

/** The command's text: each registry with its numbers in use (and what holds them with `who`), and, given `digit`,
 * the free ones ending in it (view-items: the free bands of ten). `only`: registries whose name contains it. */
export function ordersReport(o: { digit?: number; only?: string; who?: boolean } = {}, tables = orderTables()): string {
  const lines: string[] = [];
  for (const t of tables) {
    if (o.only && !t.registry.includes(o.only)) continue;
    const nums = [...new Set(t.used.map((u) => u.order))];
    lines.push(`${t.registry}: ${t.kind === "ids" ? ranges(nums) : nums.join(" ") || "(none)"}`);
    if (o.who) for (const u of t.used) lines.push(`  ${u.order}  ${u.who.replace(/\s+/g, " ").slice(0, 100)}`);
    const retired = RETIRED[t.registry] ?? [];
    if (retired.length) lines.push(`  retired (never given again): ${retired.join(" ")}`);
    if (o.digit !== undefined) {
      const end = searchEnd(nums);
      lines.push(t.kind === "ids" ? `  free bands of ten below ${end + 100}: ${freeBands(nums, end + 100).map((b) => `${b}-${b + 9}`).join(", ")}` : `  free ending in ${o.digit} (to ${end}): ${freeOrders([...nums, ...retired], o.digit, end).join(" ")}`);
    }
  }
  return lines.join("\n");
}
