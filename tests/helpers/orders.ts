// The order numbers in use, per registry (Stage 5.1d): what a plan for a wave reads before it hands out numbers (AGENTS.md
// 1c "order는 착수 전에", docs/coding-rules.md §5), from the registrations themselves, read the way their tests read
// them: the UI's one-line App.on / App.overlay / App.onSse lines in the served app.js (tests/helpers/source.ts hooks,
// overlayRegs, sseRegs: tests/hooks.test.ts, ui-overlays, ui-sse), the server's state contributors, prompt sections and
// tool guards from their register calls in src/ (tests/features.test.ts, prompt-sections, tool-guards), the extension
// switches from the process's own table (src/features/extensions.ts extensions, filled when the modules load), and the
// entry ids of tests/fixtures/view-items.json's first case (its bands). tests/orders.test.ts checks that nothing is
// missed. The command: `bun run orders [--digit N] [--registry <part of a name>] [--who]` (scripts/orders.ts).
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extensions } from "../../src/features/extensions.ts";
import { ROOT } from "./env.ts";
import { appSource, headSource, hooks, overlayRegs, sseRegs } from "./source.ts";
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
 * (Stage 8.5b, D422) The React features' registrations on the vanilla hub's hooks and slots (web/features/**: one line
 * each, `hook("<name>", N,`, `entry("<name>", N,`, `contribute("<name>", { order: N`), comment lines left out: they
 * share the hooks' numbering with app.js's App.on lines (one list while the bridge lives, design 8.5 §3.5).
 */
export function webRegs(): { hook: string; order: number; who: string }[] {
  const dir = join(ROOT, "web", "features"), out: { hook: string; order: number; who: string }[] = [];
  // (Stage 8.6a, D424: web/core/lifecycle.ts onState / onOpen / onClose / onForget(N, fn) are the hooks state,
  // sessionOpen, sessionClose, sessionForget)
  const life: Record<string, string> = { onState: "state", onOpen: "sessionOpen", onClose: "sessionClose", onForget: "sessionForget" };
  const re = /\b(?:hook|entry)\("(\w+)", (\d+),|\bcontribute\("(\w+)", \{ order: (\d+)|\b(onState|onOpen|onClose|onForget)\((\d+),/g;
  for (const f of (readdirSync(dir, { recursive: true }) as string[]).filter((x) => /\.tsx?$/.test(x)).sort()) {
    for (const l of readFileSync(join(dir, f), "utf8").split("\n")) {
      if (/^\s*(\/\/|\/\*|\*)/.test(l)) continue;
      for (const m of l.matchAll(re)) out.push({ hook: m[1] ?? m[3] ?? life[m[5]!]!, order: Number(m[2] ?? m[4] ?? m[6]), who: `web/features/${f}` });
    }
  }
  return out;
}

/** Every registry's numbers in use (the UI's from the served app.js `app` and, since Stage 8.5b, web/features). */
export function orderTables(app = appSource()): OrderTable[] {
  const out: OrderTable[] = [];
  const web = webRegs();
  for (const h of declaredHooks()) out.push({ registry: `hook ${h}`, kind: "order", used: sorted([...hooks(app, h).map((x) => ({ order: x.order, who: x.fn })), ...web.filter((w) => w.hook === h).map((w) => ({ order: w.order, who: w.who }))]) });
  const occasions = new Map<string, OrderUse[]>();
  for (const r of overlayRegs(app)) for (const [occ, n] of Object.entries(r.closeOn)) {
    if (!occasions.has(occ)) occasions.set(occ, []);
    occasions.get(occ)!.push({ order: n, who: r.name });
  }
  for (const occ of [...occasions.keys()].sort()) out.push({ registry: `overlay ${occ}`, kind: "order", used: sorted(occasions.get(occ)!) });
  // (one order per stream, whatever the event: a "both" handler takes its number on both, tests/ui-sse.test.ts)
  for (const stream of ["session", "list"]) {
    out.push({ registry: `sse ${stream}`, kind: "order", used: sorted(sseRegs(app).filter((r) => r.stream === stream || r.stream === "both").map((r) => ({ order: r.order, who: `${r.event} ${r.fn}${r.stream === "both" ? " (both)" : ""}` }))) });
  }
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
