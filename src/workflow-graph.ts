/**
 * Workflow definitions (Stage 5.2f, D276): what an agent hands the `subagent` tool's workflow action, checked as a
 * whole, pure. A definition is up to MAX_WORKFLOW_NODES nodes, each a brief for a subagent that starts once every node
 * it depends on completed; `writes` names the files a node may change (globs from the session's folder: `*` and `?`
 * inside a path segment, `**` for any number of segments), and two nodes whose writes overlap never run at once.
 *
 * Ideas from oh-my-openagent (packages/senpi-task/src/dag: graph.ts, fingerprint.ts; its code is under the Sustainable
 * Use License and is not copied): every problem of a definition reported at once (nothing runs while one remains), a
 * cycle reported as a deterministic path ("a -> b -> a"), a node's wave = its longest distance from a root (display
 * only: a node starts as soon as its own dependencies completed), and a node's fingerprint (sha256 of its canonical
 * form) so an amended definition reruns only the nodes that changed or were added, and those after them.
 *
 * Glob overlap is exact (an intersection of regular languages; a pattern also covers everything under what it names,
 * as if it ended in `/**`): `src/*.ts` and `src/x/a.ts` do not overlap, `src/a` and `src/a/b.ts` do.
 */
import { createHash } from "node:crypto";
import { hostOs } from "./platform/index.ts";
import { sameKey, type KeyOs } from "./platform/path-key.ts";

/** Most nodes in one definition. */
export const MAX_WORKFLOW_NODES = 32;
/** Longest brief of one node (characters). */
export const MAX_NODE_BRIEF = 16_000;
/** Longest definition: all briefs together (characters). */
export const MAX_WORKFLOW_BRIEFS = 200_000;
/** Most write patterns of one node, and the longest pattern. */
export const MAX_NODE_WRITES = 16;
export const MAX_GLOB = 200;
/**
 * (Stage 12.6e, D653) Checks: the exact commands a read-only child (a subagent's spawn, a read-only node) may still run
 * with bash, as written (src/plan.ts blockedReadOnly). At most MAX_CHECKS, each up to MAX_CHECK (a goal's
 * MAX_GOAL_COMMAND, src/goals.ts).
 */
export const MAX_CHECKS = 8;
export const MAX_CHECK = 2000;
/** Checks trimmed, the same one once; a string: what is wrong with them (the caller's refusal says it). */
export function normalizeChecks(list: unknown): string[] | string {
  if (!Array.isArray(list) || !list.length) return "checks is a list of the exact commands it may run";
  if (list.length > MAX_CHECKS) return `checks names ${list.length} commands; at most ${MAX_CHECKS}`;
  const out: string[] = [];
  for (const c of list) {
    const t = typeof c === "string" ? c.trim() : "";
    if (!t) return "a check is a command, not empty";
    if (t.length > MAX_CHECK) return `a check is ${t.length} characters; at most ${MAX_CHECK}`;
    if (!out.includes(t)) out.push(t);
  }
  return out;
}
/** (Stage 12.0e, D613) Longest common text (characters): put before every node's brief, written once. */
export const MAX_WORKFLOW_COMMON = 8000;
/** Longest run name (longer ones are cut). */
export const MAX_WORKFLOW_NAME = 80;
/** A node id: lower-case letters, digits and "-", starting with a letter or digit, up to 30 characters. */
export const WORKFLOW_NODE_ID = /^[a-z0-9][a-z0-9-]{0,29}$/;

export type WorkflowToolset = "all" | "read-only";
export type WorkflowNodeInput = {
  id: string;
  brief: string;
  dependsOn?: string[];
  writes?: string[];
  toolset?: WorkflowToolset;
  model?: string;
  thinking?: string;
  /** (Stage 12.0g, D615) It works in a git worktree of its own, made from the session folder's HEAD (src/workflows.ts). */
  worktree?: true;
  /** (Stage 12.6e, D653) A read-only node's checks (normalizeChecks): its session's meta.checks. */
  checks?: string[];
};
/** common (Stage 12.0e, D613): the text every node's brief starts with (the rules they share, written once). */
export type WorkflowDef = { name?: string; common?: string; nodes: WorkflowNodeInput[] };

/** A definition's problem codes (the tool's answer and the routes use the same words). */
/** (Stage 11.8q, D590) A definition's problems: the workflow tool's text for the model (graphErrorsText), never the page's. */
export const GRAPH_ERRORS = {
  bad_workflow: {}, empty_workflow: {}, too_many_nodes: {}, bad_node_id: {}, duplicate_node: {}, unknown_dependency: {},
  self_dependency: {}, cycle: {}, brief_too_long: {}, definition_too_long: {}, writes_required: {}, writes_on_read_only: {},
  bad_glob: {}, bad_toolset: {}, bad_model: {}, bad_thinking: {}, common_too_long: {}, bad_worktree: {},
  bad_checks: {},
} as const;
export type GraphErrorCode = keyof typeof GRAPH_ERRORS;
export type GraphError = { code: GraphErrorCode; node?: string; message: string };

/** A checked definition: its nodes (normalized, in the order given), their waves, fingerprints and dependents. */
export type WorkflowGraph = {
  name?: string;
  common?: string;
  nodes: WorkflowNodeInput[];
  /** id → wave (1 for a node that depends on none). */
  waves: Record<string, number>;
  /** The highest wave. */
  depth: number;
  /** id → fingerprint (sha256 hex of the node's canonical form). */
  fp: Record<string, string>;
  /** id → the nodes that depend on it directly. */
  dependents: Record<string, string[]>;
};

export type CompileOptions = {
  /** The thinking levels a node may name (agent.ts THINKING_LEVELS). */
  levels: readonly string[];
};

const own = <T>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
const short = (s: string, n = 40) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const shown = (v: unknown) => JSON.stringify(short(String(v)).replace(/[\u0000-\u001f\u007f]/g, "?"));

/**
 * A write pattern as it is compared: "./" and doubled or trailing slashes dropped; undefined when it is not one
 * (absolute, "~", "..", braces, brackets, "!", a backslash, a control character, or inside .piayn/ where the server
 * keeps the workflow's own files).
 */
export function normalizeGlob(p: unknown, os: KeyOs = hostOs()): string | undefined {
  if (typeof p !== "string") return undefined;
  const t = p.trim();
  if (!t || t.length > MAX_GLOB) return undefined;
  if (/[\u0000-\u001f\u007f\\{}[\]!]/.test(t) || t.startsWith("/") || t.startsWith("~") || /^[A-Za-z]:/.test(t)) return undefined;
  const segs = t.split("/").filter((s) => s !== "" && s !== ".");
  if (!segs.length || segs.includes("..")) return undefined;
  if (sameKey(os, segs[0]!, ".piayn")) return undefined; // (D514: ".Piayn/x" on macOS)
  // "**" only as a whole segment
  if (segs.some((s) => s !== "**" && s.includes("**"))) return undefined;
  return segs.join("/");
}

// ---- glob overlap: two levels of product automata (segments, then the characters of two segment patterns) ----

/** Most automaton states one overlap question may visit; past it the answer is "they overlap" (the safe side). */
const OVERLAP_STEPS = 50_000;
type Budget = { left: number };

/** Whether segment patterns `a` and `b` (`*`, `?`, literal characters) both match some non-empty segment. */
function segmentsMeet(a: string, b: string, budget: Budget): boolean {
  // states (i, j, consumed); `*` may be skipped (epsilon) or eat a character and stay
  const seen = new Set<string>();
  const stack: [number, number, boolean][] = [[0, 0, false]];
  while (stack.length) {
    const [i, j, c] = stack.pop()!;
    const key = `${i},${j},${c}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (--budget.left < 0) return true;
    if (i === a.length && j === b.length) { if (c) return true; continue; }
    if (a[i] === "*") stack.push([i + 1, j, c]);
    if (b[j] === "*") stack.push([i, j + 1, c]);
    if (i < a.length && j < b.length) {
      const x = a[i]!, y = b[j]!;
      const wildX = x === "*" || x === "?", wildY = y === "*" || y === "?";
      if (wildX || wildY || x === y) stack.push([x === "*" ? i : i + 1, y === "*" ? j : j + 1, true]);
    }
  }
  return false;
}

/** Whether patterns `p` and `q` (normalized) can name a common path, each also covering everything under it. */
export function globsOverlap(p: string, q: string): boolean {
  const a = [...p.split("/"), "**"], b = [...q.split("/"), "**"];
  const budget: Budget = { left: OVERLAP_STEPS };
  const seen = new Set<string>();
  const stack: [number, number][] = [[0, 0]];
  while (stack.length) {
    const [i, j] = stack.pop()!;
    const key = `${i},${j}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (--budget.left < 0) return true;
    if (i === a.length && j === b.length) return true;
    const x = a[i], y = b[j];
    if (x === "**") stack.push([i + 1, j]);
    if (y === "**") stack.push([i, j + 1]);
    if (x === undefined || y === undefined) continue;
    // one segment eaten by both
    if (x === "**" && y === "**") continue; // (staying in both eats nothing new)
    if (x === "**") stack.push([i, j + 1]);
    else if (y === "**") stack.push([i + 1, j]);
    else if (segmentsMeet(x, y, budget)) stack.push([i + 1, j + 1]);
  }
  return false;
}

/** Whether segment pattern `g` matches literal segment `s` (`*`: any run of characters, `?`: one). */
function segmentMatches(g: string, s: string): boolean {
  let gi = 0, si = 0, star = -1, back = 0;
  while (si < s.length) {
    if (gi < g.length && (g[gi] === "?" || g[gi] === s[si])) { gi++; si++; }
    else if (gi < g.length && g[gi] === "*") { star = gi++; back = si; }
    else if (star !== -1) { gi = star + 1; si = ++back; }
    else return false;
  }
  while (gi < g.length && g[gi] === "*") gi++;
  return gi === g.length;
}
/**
 * Whether pattern `glob` (normalized) covers `path` (relative, normalized: no ".", "..", or doubled slashes): it names
 * the path or a folder above it (the workflow_writes guard, Stage 5.2i).
 */
export function globCovers(glob: string, path: string): boolean {
  const g = glob.split("/"), p = path.split("/");
  // (i, j): glob segments from i cover path segments from j; past the glob's end everything under is covered
  const memo = new Map<string, boolean>();
  const go = (i: number, j: number): boolean => {
    if (i === g.length) return true;
    const key = `${i},${j}`;
    const seen = memo.get(key);
    if (seen !== undefined) return seen;
    let ok: boolean;
    if (g[i] === "**") ok = go(i + 1, j) || (j < p.length && go(i, j + 1));
    else ok = j < p.length && segmentMatches(g[i]!, p[j]!) && go(i + 1, j + 1);
    memo.set(key, ok);
    return ok;
  };
  return go(0, 0);
}

/** Whether two nodes' write lists overlap (an empty list, a read-only node's, overlaps nothing). */
export function writesOverlap(a: readonly string[] | undefined, b: readonly string[] | undefined): boolean {
  for (const p of a ?? []) for (const q of b ?? []) if (globsOverlap(p, q)) return true;
  return false;
}

// ---- fingerprints ----

/**
 * A node's fingerprint: its canonical form (sorted dependencies and writes, defaults filled in) hashed. (Stage 12.0e,
 * D613) With the definition's common text, which its brief starts with (none: the form as before, so a run started
 * before keeps its fingerprints).
 */
export function nodeFingerprint(n: WorkflowNodeInput, common?: string): string {
  const canon = {
    id: n.id, brief: n.brief,
    dependsOn: [...new Set(n.dependsOn ?? [])].sort(),
    writes: [...new Set(n.writes ?? [])].sort(),
    toolset: n.toolset ?? "all", model: n.model ?? null, thinking: n.thinking ?? null,
    ...(common ? { common } : {}), ...(n.worktree ? { worktree: true } : {}), ...(n.checks?.length ? { checks: n.checks } : {}),
  };
  return createHash("sha256").update(JSON.stringify(canon)).digest("hex");
}

export type FingerprintDiff = { unchanged: string[]; changed: string[]; added: string[]; removed: string[] };
/** How fingerprints `next` differ from `prev` (ids sorted in each list). */
export function diffFingerprints(prev: Record<string, string>, next: Record<string, string>): FingerprintDiff {
  const d: FingerprintDiff = { unchanged: [], changed: [], added: [], removed: [] };
  for (const id of Object.keys(next).sort()) {
    const was = own(prev, id);
    if (was === undefined) d.added.push(id);
    else if (was === next[id]) d.unchanged.push(id);
    else d.changed.push(id);
  }
  for (const id of Object.keys(prev).sort()) if (own(next, id) === undefined) d.removed.push(id);
  return d;
}

/** `ids` and every node after them (transitively dependent on one) in `g`, in `g`'s node order. */
export function downstream(g: Pick<WorkflowGraph, "nodes" | "dependents">, ids: Iterable<string>): string[] {
  const out = new Set<string>();
  const stack = [...ids];
  while (stack.length) {
    const id = stack.pop()!;
    if (out.has(id)) continue;
    out.add(id);
    for (const d of own(g.dependents, id) ?? []) stack.push(d);
  }
  return g.nodes.map((n) => n.id).filter((id) => out.has(id));
}

/** The nodes an amendment from `prev` to `next` runs again: the changed and added ones and those after them. */
export function amendScope(prev: Record<string, string>, next: WorkflowGraph): string[] {
  const d = diffFingerprints(prev, next.fp);
  return downstream(next, [...d.changed, ...d.added]);
}

// ---- the check ----

/** A deterministic cycle among `left` (the nodes a topological sort could not take): from the smallest id, following
 * the smallest dependency still in `left`, until a node repeats. */
function cyclePath(left: Set<string>, deps: Map<string, string[]>): string[] {
  const start = [...left].sort()[0]!;
  const path: string[] = [];
  const at = new Map<string, number>();
  let cur = start;
  while (!at.has(cur)) {
    at.set(cur, path.length);
    path.push(cur);
    const next = (deps.get(cur) ?? []).filter((d) => left.has(d)).sort()[0];
    if (next === undefined) return path; // (cannot happen: every node left has a dependency left)
    cur = next;
  }
  return [...path.slice(at.get(cur)!), cur];
}

/**
 * Checks definition `input` (as the tool got it): every problem at once, or the graph. `opts.levels`: the thinking
 * levels a node may name. A model is checked for its form only ("provider/modelId"); whether the user allows it is the
 * start's check, as a spawn's.
 */
export function compileWorkflow(input: unknown, opts: CompileOptions): { ok: true; graph: WorkflowGraph } | { ok: false; errors: GraphError[] } {
  const errors: GraphError[] = [];
  const err = (code: GraphErrorCode, message: string, node?: string) => errors.push({ code, message, ...(node !== undefined ? { node } : {}) });
  if (!input || typeof input !== "object" || Array.isArray(input)) return { ok: false, errors: [{ code: "bad_workflow", message: "a workflow is an object with nodes: [{id, brief, ...}]" }] };
  const raw: any = input;
  if (raw.nodes !== undefined && !Array.isArray(raw.nodes)) return { ok: false, errors: [{ code: "bad_workflow", message: "nodes is a list of {id, brief, ...}" }] };
  const list: unknown[] = raw.nodes ?? [];
  const name = typeof raw.name === "string" && raw.name.trim() ? raw.name.trim().replace(/\s+/g, " ").slice(0, MAX_WORKFLOW_NAME) : undefined;
  let common: string | undefined;
  if (raw.common !== undefined && raw.common !== null) {
    if (typeof raw.common !== "string") err("bad_workflow", "common is a text");
    else if (raw.common.trim().length > MAX_WORKFLOW_COMMON) err("common_too_long", `common is ${raw.common.trim().length} characters; at most ${MAX_WORKFLOW_COMMON}`);
    else if (raw.common.trim()) common = raw.common.trim();
  }
  if (!list.length) err("empty_workflow", "the workflow has no nodes");
  if (list.length > MAX_WORKFLOW_NODES) err("too_many_nodes", `${list.length} nodes; at most ${MAX_WORKFLOW_NODES}`);
  const nodes: WorkflowNodeInput[] = [];
  const ids = new Set<string>();
  let briefs = 0;
  list.slice(0, MAX_WORKFLOW_NODES).forEach((n: any, at) => {
    if (!n || typeof n !== "object" || Array.isArray(n)) { err("bad_workflow", `node ${at + 1} is not an object {id, brief, ...}`); return; }
    const id = typeof n.id === "string" ? n.id : "";
    const who = id || `#${at + 1}`;
    if (!WORKFLOW_NODE_ID.test(id)) { err("bad_node_id", `node ${at + 1} id ${n.id === undefined ? "missing" : shown(n.id)}: lower-case letters, digits and "-", up to 30 characters`); }
    else if (ids.has(id)) err("duplicate_node", `node id ${id} twice`, id);
    else ids.add(id);
    const brief = typeof n.brief === "string" ? n.brief : "";
    if (!brief.trim()) err("bad_workflow", `node ${who} has no brief`, id || undefined);
    if (brief.length > MAX_NODE_BRIEF) err("brief_too_long", `node ${who}'s brief is ${brief.length} characters; at most ${MAX_NODE_BRIEF}`, id || undefined);
    briefs += brief.length;
    let dependsOn: string[] = [];
    if (n.dependsOn !== undefined) {
      if (!Array.isArray(n.dependsOn) || n.dependsOn.some((d: unknown) => typeof d !== "string")) err("bad_workflow", `node ${who}'s dependsOn is a list of node ids`, id || undefined);
      else dependsOn = [...new Set(n.dependsOn as string[])];
    }
    let toolset: WorkflowToolset = "all";
    if (n.toolset !== undefined) {
      if (n.toolset === "all" || n.toolset === "read-only") toolset = n.toolset;
      else err("bad_toolset", `node ${who}'s toolset ${shown(n.toolset)}: all or read-only`, id || undefined);
    }
    let writes: string[] = [];
    if (n.writes !== undefined) {
      if (!Array.isArray(n.writes)) err("bad_glob", `node ${who}'s writes is a list of paths or globs`, id || undefined);
      else {
        if (n.writes.length > MAX_NODE_WRITES) err("bad_glob", `node ${who} has ${n.writes.length} writes; at most ${MAX_NODE_WRITES}`, id || undefined);
        for (const w of n.writes.slice(0, MAX_NODE_WRITES)) {
          const g = normalizeGlob(w);
          // (Stage 12.0e, D613) a write under .piayn/ is most often a place for notes: the node's scratch folder is that
          if (g === undefined && typeof w === "string" && /^(\.\/)*\.piayn(\/|$)/i.test(w.trim())) err("bad_glob", `node ${who}'s write ${shown(w)}: .piayn/ is the server's; a node's notes and scripts go in its scratch folder (.piayn/workflows/<run>/<node>.scratch/), writable without writes`, id || undefined);
          else if (g === undefined) err("bad_glob", `node ${who}'s write ${shown(w)}: a path or glob inside the folder (* ? **; no /, ~, .., {}, [], !, or .piayn/)`, id || undefined);
          else if (!writes.includes(g)) writes.push(g);
        }
      }
    }
    if (toolset === "read-only" && Array.isArray(n.writes) && n.writes.length) err("writes_on_read_only", `node ${who} is read-only: it writes nothing, so it has no writes`, id || undefined);
    if (toolset === "all" && !(Array.isArray(n.writes) && n.writes.length)) err("writes_required", `node ${who} may change files: name them in writes, or make it toolset read-only (its scratch folder stays writable)`, id || undefined);
    let model: string | undefined;
    if (n.model !== undefined) {
      if (typeof n.model === "string" && /^[^/\s]+\/\S+$/.test(n.model.trim()) && n.model.length <= 200) model = n.model.trim();
      else err("bad_model", `node ${who}'s model ${shown(n.model)}: provider/modelId`, id || undefined);
    }
    let thinking: string | undefined;
    if (n.thinking !== undefined) {
      if (typeof n.thinking === "string" && opts.levels.includes(n.thinking)) thinking = n.thinking;
      else err("bad_thinking", `node ${who}'s thinking ${shown(n.thinking)}: one of ${opts.levels.join(", ")}`, id || undefined);
    }
    // (Stage 12.0g, D615) its own worktree: a node that changes files
    let worktree = false;
    if (n.worktree !== undefined && n.worktree !== false) {
      if (n.worktree !== true) err("bad_worktree", `node ${who}'s worktree ${shown(n.worktree)}: true or false`, id || undefined);
      else if (toolset === "read-only") err("bad_worktree", `node ${who} is read-only: a worktree is for a node that changes files (a read-only node reads your folder)`, id || undefined);
      else worktree = true;
    }
    // (Stage 12.6e, D653) checks: a read-only node's only
    let checks: string[] | undefined;
    if (n.checks !== undefined) {
      const c = normalizeChecks(n.checks);
      if (typeof c === "string") err("bad_checks", `node ${who}: ${c}`, id || undefined);
      else if (toolset !== "read-only") err("bad_checks", `node ${who} has checks: they go with toolset read-only, the exact commands a read-only node may still run`, id || undefined);
      else checks = c;
    }
    nodes.push({ id, brief, ...(dependsOn.length ? { dependsOn } : {}), ...(writes.length && toolset === "all" ? { writes } : {}), ...(toolset !== "all" ? { toolset } : {}), ...(model ? { model } : {}), ...(thinking ? { thinking } : {}), ...(worktree ? { worktree: true as const } : {}), ...(checks ? { checks } : {}) });
  });
  briefs += common?.length ?? 0;
  if (briefs > MAX_WORKFLOW_BRIEFS) err("definition_too_long", `the briefs are ${briefs} characters together; at most ${MAX_WORKFLOW_BRIEFS}`);
  // dependencies (only among nodes with a good, unique id)
  const good = nodes.filter((n) => ids.has(n.id));
  const deps = new Map<string, string[]>();
  for (const n of good) {
    const ok: string[] = [];
    for (const d of n.dependsOn ?? []) {
      if (d === n.id) err("self_dependency", `node ${n.id} depends on itself`, n.id);
      else if (!ids.has(d)) err("unknown_dependency", `node ${n.id} depends on ${shown(d)}, which is not a node`, n.id);
      else ok.push(d);
    }
    deps.set(n.id, ok);
  }
  // waves by a topological sort (Kahn); what it cannot take is in a cycle (or after one)
  const waves: Record<string, number> = {};
  const left = new Set(good.map((n) => n.id));
  let progress = true;
  while (progress && left.size) {
    progress = false;
    for (const n of good) {
      if (!left.has(n.id)) continue;
      const ds = deps.get(n.id) ?? [];
      if (ds.some((d) => left.has(d))) continue;
      waves[n.id] = 1 + Math.max(0, ...ds.map((d) => waves[d]!));
      left.delete(n.id);
      progress = true;
    }
  }
  if (left.size) {
    // the nodes only after a cycle are not in one: keep those whose dependencies lead back to themselves
    const inCycle = new Set<string>();
    for (const id of left) {
      const seen = new Set<string>();
      const stack = [...(deps.get(id) ?? [])].filter((d) => left.has(d));
      while (stack.length) {
        const x = stack.pop()!;
        if (x === id) { inCycle.add(id); break; }
        if (seen.has(x)) continue;
        seen.add(x);
        for (const d of deps.get(x) ?? []) if (left.has(d)) stack.push(d);
      }
    }
    err("cycle", `the dependencies go round: ${cyclePath(inCycle.size ? inCycle : left, deps).join(" -> ")}`);
  }
  if (errors.length) return { ok: false, errors };
  const dependents: Record<string, string[]> = {};
  for (const n of nodes) dependents[n.id] = [];
  for (const n of nodes) for (const d of n.dependsOn ?? []) dependents[d]!.push(n.id);
  const fp: Record<string, string> = {};
  for (const n of nodes) fp[n.id] = nodeFingerprint(n, common);
  return { ok: true, graph: { ...(name ? { name } : {}), ...(common ? { common } : {}), nodes, waves, depth: Math.max(...Object.values(waves)), fp, dependents } };
}

/** A definition's problems as the tool's answer says them: one line each, the code first. */
export function graphErrorsText(errors: readonly GraphError[]): string {
  return errors.map((e) => `- ${e.code}: ${e.message}`).join("\n");
}
