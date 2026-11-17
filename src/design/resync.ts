// Resync: a new scan of the project laid over the design system it already has (Stage 4.7t, D232; after pi-pocket (MIT)
// release/0.28.0 #213 d4de0ecc, src/server/design/tokens-resync.ts, a smaller part fitted to piayn's edits). The scan's
// draft (src/design/scan.ts: stylesheets and Figma files) is loaded as a system in memory and compared, token by token,
// with the system of .pi/design/:
//  - a token the system has is kept as it is (its value, type, description, extensions, references); when the code's
//    value differs (the CSS of the two, per mode the system has; colors by their rgba) it is listed, never changed;
//  - a token the code has and the system lacks is added: an add op of src/design/system-edit.ts (its type and default
//    value) and, for each mode the system has, an edit when the code's value there differs from its default. Not added
//    (listed with why): a name under a token of the system, a name that is a group of the system, a reference to a token
//    neither the system has (with that type) nor the resync adds. A code token whose CSS variable is a system token's
//    (a stylesheet's --color-brand-primary, the compiled variable of color.brand.primary) is that token, not a new one;
//  - a token the system has and the code does not is listed, never removed;
//  - a mode the code has and the system lacks is named: resync adds no mode (a mode file is the person's).
// The plan carries the first batch the System view can save in one PUT …/design/system {base, ops, edits} (at most
// SYSTEM_OPS_MAX adds, SYSTEM_EDITS_MAX in all; references after their targets), and how many more: the view saves
// and resyncs again. The save goes through the same route as a person's edits (the base check, the result loaded again
// and refused with any new error, written atomically): resync writes nothing itself.
// Not taken from pi-pocket: the provenance block ($extensions["com.pi-pocket"].source) — piayn's edits change the token
// files' text by position and never write root extensions; the view shows where the scan read instead.
import { loadSystem, type DesignSystem, type ModeValue, type Token, type TokenType } from "./system.ts";
import { memoryFs, SYSTEM_EDITS_MAX, SYSTEM_OPS_MAX, type SystemEdit, type SystemOp } from "./system-edit.ts";
import type { Draft } from "./scan.ts";

export type ResyncDiffer = { name: string; mode: string; system: string; code: string };
export type ResyncPlan = {
  /** Tokens in the scan's draft. */
  scanned: number;
  /** The names the resync adds (every one; the batch is `ops`). */
  added: { name: string; type: TokenType; css: string }[];
  /** The first batch: add ops and their modes' edits, ready for PUT …/design/system. */
  ops: SystemOp[]; edits: SystemEdit[];
  /** Added tokens not in this batch. */
  more: number;
  differ: ResyncDiffer[];
  /** Tokens of the system the code does not define (kept). */
  missing: string[];
  notAdded: { name: string; why: string }[];
  /** Modes of the code the system does not have (not added). */
  modes: string[];
};

const LIST_MAX = 200;
const uses = (v: ModeValue | undefined): string[] => (!v ? [] : v.alias ? [v.alias] : v.refs ?? []);
/** Two values of one mode the same: colors by their rgba (rounded), the rest by their CSS (spaces and case aside). */
function same(a: ModeValue, b: ModeValue): boolean {
  if (a.rgba && b.rgba) return a.rgba.every((x, i) => Math.abs(x - b.rgba![i]!) < (i === 3 ? 0.01 : 1));
  const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  return norm(a.css) === norm(b.css);
}

/** `v` with every reference {a} to a renamed token written {its system name} (a whole value, or a composite's member). */
function refsTo(v: unknown, renamed: ReadonlyMap<string, string>): unknown {
  if (!renamed.size) return v;
  if (typeof v === "string") { const m = /^\{([A-Za-z0-9_.-]{1,400})\}$/.exec(v); return m && renamed.has(m[1]!) ? `{${renamed.get(m[1]!)}}` : v; }
  if (Array.isArray(v)) return v.map((x) => refsTo(x, renamed));
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, refsTo(x, renamed)]));
  return v;
}

/** The plan of laying `draft` over `system` (see the head comment). */
export async function planResync(system: DesignSystem, draft: Draft): Promise<ResyncPlan> {
  const code = await loadSystem(memoryFs(new Map(Object.entries(draft.files))));
  const codeTokens = code?.tokens ?? [];
  const sys = new Map(system.tokens.map((t) => [t.name, t]));
  const sysVars = new Map(system.tokens.map((t) => [t.cssVar, t]));
  const matched = new Set<string>();
  const renamed = new Map<string, string>(); // a code token's name -> the system token it is (matched by its variable)
  const rawOf = new Map(draft.tokens.map((t) => [t.path.join("."), t.modes]));
  const differ: ResyncDiffer[] = [], notAdded: { name: string; why: string }[] = [];
  const candidates: Token[] = [];
  for (const t of codeTokens) {
    // (the same token: by its name, or by its CSS variable — a stylesheet's --color-brand-primary is the system's
    // color.brand.primary, whose compiled variable it is)
    const s = sys.get(t.name) ?? sysVars.get(t.cssVar);
    if (s) {
      matched.add(s.name);
      if (s.name !== t.name) renamed.set(t.name, s.name);
      for (const mode of system.modes) {
        const a = s.modes[mode], b = t.modes[mode]; // (a mode the code does not have: nothing to compare)
        if (!a || !b) continue;
        // (another mode where neither side gives a value of its own: the default's difference, said once)
        if (mode !== "default" && s.modes.default && t.modes.default && same(a, s.modes.default) && same(b, t.modes.default)) continue;
        if (s.type !== t.type) { differ.push({ name: s.name, mode, system: `${s.type} ${a.css}`, code: `${t.type} ${b.css}` }); break; }
        if (!same(a, b)) differ.push({ name: s.name, mode, system: a.css, code: b.css });
      }
      continue;
    }
    const above = t.path.slice(0, -1).map((_, i) => t.path.slice(0, i + 1).join(".")).find((p) => sys.has(p));
    if (above) { notAdded.push({ name: t.name, why: `under the token ${above}` }); continue; }
    if (system.tokens.some((x) => x.name.startsWith(`${t.name}.`))) { notAdded.push({ name: t.name, why: "a group of the system" }); continue; }
    if (!rawOf.has(t.name)) continue;
    candidates.push(t);
  }
  // references: to a token of the system with that type, or to one the resync adds (in turns, until none drops out)
  let adds = candidates;
  for (let changed = true; changed;) {
    changed = false;
    const names = new Map(adds.map((t) => [t.name, t]));
    adds = adds.filter((t) => {
      for (const v of Object.values(t.modes)) for (const to of uses(v)) {
        const target = codeTokens.find((x) => x.name === to);
        const inSys = sys.get(to) ?? (target ? sysVars.get(target.cssVar) : undefined);
        if (inSys ? !target || inSys.type === target.type : names.has(to)) continue;
        notAdded.push({ name: t.name, why: inSys ? `refers to ${to}, a ${inSys.type} in the system` : `refers to ${to}, which is not added` });
        changed = true;
        return false;
      }
      return true;
    });
  }
  // targets before the tokens that refer to them
  const order: Token[] = [], placed = new Set<string>();
  for (let left = adds; left.length;) {
    const ready = left.filter((t) => Object.values(t.modes).every((v) => uses(v).every((n) => sys.has(n) || placed.has(n))));
    const take = ready.length ? ready : left; // (a cycle: loadSystem refuses it at save)
    for (const t of take) { order.push(t); placed.add(t.name); }
    left = left.filter((t) => !placed.has(t.name));
  }
  const ops: SystemOp[] = [], edits: SystemEdit[] = [];
  let more = 0;
  for (const t of order) {
    const raw = rawOf.get(t.name)!;
    const mine: SystemEdit[] = [];
    for (const mode of system.modes) {
      if (mode === "default" || raw[mode] === undefined || JSON.stringify(raw[mode]) === JSON.stringify(raw.default)) continue;
      mine.push({ mode, path: t.name, value: refsTo(raw[mode], renamed) });
    }
    if (more || ops.length >= SYSTEM_OPS_MAX || ops.length + edits.length + 1 + mine.length > SYSTEM_EDITS_MAX) { more++; continue; }
    ops.push({ op: "add", path: t.name, type: t.type, value: refsTo(raw.default, renamed) });
    edits.push(...mine);
  }
  return {
    scanned: draft.tokens.length,
    added: order.map((t) => ({ name: t.name, type: t.type, css: t.modes.default?.css ?? "" })).slice(0, LIST_MAX),
    ops, edits, more,
    differ: differ.slice(0, LIST_MAX),
    missing: system.tokens.filter((t) => !matched.has(t.name)).map((t) => t.name).slice(0, LIST_MAX),
    notAdded: notAdded.slice(0, LIST_MAX),
    modes: (code?.modes ?? []).filter((m) => m !== "default" && !system.modes.includes(m)),
  };
}

/** The design tool's answer of a resync (a dry run: the tool writes nothing). */
export function resyncSummary(plan: ResyncPlan, read: { files: number; figs: number }, scanSummaryLines: string[] = []): string {
  const n = (k: number, w: string) => `${k} ${w}${k === 1 ? "" : "s"}`;
  const head = `Resync of the design system with the project's code (a static read of ${n(read.files, "style file")}${read.figs ? ` and ${n(read.figs, "Figma file")}` : ""}; nothing was written).`;
  // (Stage 4.9h, after pi-pocket (MIT) 41bd3877) no style file read: nothing to compare, and not "up to date" (every token
  // of the system would be listed as not in the code)
  if (!read.files && !read.figs) return [head, ...scanSummaryLines,
    "The scan read no style files (.css, .scss, .less, <style> blocks of .html, .vue, .svelte) and no Figma file it could read in this session's folder, so there is nothing to compare: the system was not checked against the code.",
    "Next: tell the user the resync read no style files, and check the folder: the session must work in the project's folder, where its styles (or its .fig files) are."].join("\n");
  const lines = [head, ...scanSummaryLines,
    `The scan has ${n(plan.scanned, "token")}: ${plan.added.length + plan.more ? `${n(plan.added.length, "token")} to add` : "nothing to add"}, ${n(plan.differ.length, "value")} that differ${plan.differ.length === 1 ? "s" : ""}, ${n(plan.missing.length, "system token")} the code does not define (kept), ${n(plan.notAdded.length, "token")} not added.`];
  const list = (title: string, items: string[]) => { if (items.length) lines.push(`${title}:`, ...items.slice(0, 40).map((x) => `- ${x}`), ...(items.length > 40 ? [`- … ${items.length - 40} more`] : [])); };
  list("To add", plan.added.map((a) => `${a.name} (${a.type}): ${a.css}`));
  list("Differ (the system's value is kept)", plan.differ.map((d) => `${d.name}${d.mode === "default" ? "" : ` in ${d.mode}`}: system ${d.system}, code ${d.code}`));
  list("Not in the code (kept)", plan.missing);
  list("Not added", plan.notAdded.map((x) => `${x.name}: ${x.why}`));
  if (plan.modes.length) lines.push(`Modes the code has and the system does not (not added): ${plan.modes.join(", ")}.`);
  lines.push(plan.added.length
    ? "Next: tell the user what the resync would add and what differs. They add the tokens with Resync in the design canvas's System view (it saves them through the same checks as an edit), or, once they agree, you add them to .pi/design/tokens.json with your file tools and call design({action: \"system\"}). Never overwrite the system's values or remove its tokens because the code differs."
    : "Next: tell the user the system is up to date with the code (or what differs: the system's values are kept unless they ask).");
  return lines.join("\n");
}
