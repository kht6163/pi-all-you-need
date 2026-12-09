// A working session's newest steps (Stage 10.8i, D536; design BL, the board's step log): GET /api/running's `steps`
// (a busy row's newest calls, oldest first) and `agentSteps` (a linked row's working children, each its name and newest
// step; src/features/running.ts stepsOf) read safely, and a step in words: its verb (the Trace row's: Read, Edited,
// Wrote, Ran, Searched; a subagent call "Agents"; else the tool's name), its target, and its result — a count when the
// result has one ("2 failed", "14 passed", "exit 1", "timed out", "48 lines", "+12 −3"), "failed", "stopped" or
// "running"; `tone` "fail" only for a failure (its colour, .st-fail), "diff" for an edit's +/− (the only other colour).
// Imported by the board (BoardView.tsx) and the home (web/features/home/Home.tsx): both lazy chunks, never the first.
import { t } from "../../core/i18n.ts";

export type Step = {
  tool: string; arg: string; at: number; s: "run" | "ok" | "fail" | "stop";
  exit?: number; timeout?: boolean; pass?: number; failed?: number; skip?: number; lines?: number; add?: number; del?: number;
};
export type AgentStep = { name: string; step: Step };
export type Steps = { steps: Step[]; agentSteps: AgentStep[] };

const ID = /^\d{1,15}$/;
const STATES = new Set(["run", "ok", "fail", "stop"]);
const n = (v: any) => (Number.isSafeInteger(v) && v >= 0 ? v : undefined);
/** A step as the server sends it, read safely (null: not one). */
export function stepOf(x: any): Step | null {
  if (!x || typeof x !== "object" || typeof x.tool !== "string" || !x.tool || !STATES.has(x.s)) return null;
  const out: Step = { tool: x.tool, arg: typeof x.arg === "string" ? x.arg : "", at: typeof x.at === "number" && Number.isFinite(x.at) ? x.at : 0, s: x.s };
  if (Number.isSafeInteger(x.exit) && x.exit !== 0) out.exit = x.exit;
  if (x.timeout === true) out.timeout = true;
  for (const k of ["pass", "failed", "skip", "lines", "add", "del"] as const) { const v = n(x[k]); if (v !== undefined) out[k] = v; }
  return out;
}
/** The answer's steps by session id: {steps (3 at most), agentSteps (3 at most)}; a session without any left out. */
export function stepsView(data: any): Map<string, Steps> {
  const out = new Map<string, Steps>();
  for (const s of Array.isArray(data && data.sessions) ? data.sessions : []) {
    const id = s && String(s.id);
    if (!s || !ID.test(id) || out.has(id)) continue;
    const steps = (Array.isArray(s.steps) ? s.steps : []).map(stepOf).filter(Boolean).slice(-3) as Step[];
    const agentSteps: AgentStep[] = [];
    for (const a of Array.isArray(s.agentSteps) ? s.agentSteps : []) {
      const step = a && typeof a.name === "string" ? stepOf(a.step) : null;
      if (step && agentSteps.length < 3) agentSteps.push({ name: a.name, step });
    }
    if (steps.length || agentSteps.length) out.set(id, { steps, agentSteps });
  }
  return out;
}

const VERB: Record<string, string> = { read: "trace.read", edit: "trace.edit", write: "trace.write", bash: "trace.bash", grep: "trace.find", find: "trace.find", ls: "trace.find", subagent: "board.v.agents" };
/** A step's verb: the Trace row's for the core tools, "Agents" for a subagent call, else the tool's name. */
export const stepVerb = (s: Step): string => (VERB[s.tool] ? t(VERB[s.tool]!) : s.tool);

export type StepResult = { text: string; tone: "" | "fail" | "diff"; title: string };
/**
 * A step's result in words: the one that matters most first (a failure, then the counts), `title` all of them (a
 * tooltip, and what a screen reader hears after the target). Passed tests and exit 0 have no colour.
 */
export function stepResult(s: Step): StepResult {
  const all: string[] = [];
  if (s.failed) all.push(t("board.r.fail", { count: s.failed }));
  if (s.pass !== undefined) all.push(t("board.r.pass", { count: s.pass }));
  if (s.skip) all.push(t("board.r.skip", { count: s.skip }));
  if (s.timeout) all.push(t("board.r.timeout"));
  if (s.exit !== undefined) all.push(t("board.r.exit", { code: s.exit }));
  if (s.lines) all.push(t("board.r.lines", { count: s.lines }));
  const title = all.join(" · ");
  if (s.s === "run") return { text: t("trace.running"), tone: "", title: t("trace.running") };
  if (s.s === "stop") return { text: t("board.r.stopped"), tone: "", title: [t("board.r.stopped"), ...all].join(" · ") };
  if (s.add !== undefined || s.del !== undefined) return { text: `+${s.add ?? 0} −${s.del ?? 0}`, tone: "diff", title: `+${s.add ?? 0} −${s.del ?? 0}` };
  const failed = s.s === "fail" || !!s.failed;
  if (all.length) return { text: all[0]!, tone: failed ? "fail" : "", title };
  return failed ? { text: t("board.r.failed"), tone: "fail", title: t("board.r.failed") } : { text: "", tone: "", title: "" };
}

/** A run's meta line: the plan's n/m, its turns and tool calls, its subagents and members by state, its workflows. */
export function metaLine(r: any): string {
  if (!r) return "";
  const out: string[] = [];
  if (r.checklist && r.checklist.total) out.push(t("board.r.plan", { done: r.checklist.done, total: r.checklist.total }));
  const p = r.progress;
  if (p && p.turns) out.push(t("board.r.turns", { turns: p.turns }));
  if (p && p.tools) out.push(t("board.r.tools", { tools: p.tools }));
  for (const a of r.agents || []) out.push(`${t("board.v.agents")} ${t(`board.agents.${a.status}`, { count: a.count })}`);
  for (const w of r.workflows || []) out.push(`${w.name || w.run} ${w.done}/${w.total}`);
  return out.join(" · ");
}
