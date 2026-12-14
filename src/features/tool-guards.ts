/**
 * The tool guard table (Stage 3.4u, D112). src/agent.ts beforeTool runs, for every tool call (a codemode script's
 * nested tools.* calls too: they carry the session's conversation id), two checks inline FIRST and in this order: the
 * secret refusal (exact known secret values in the arguments) and the nested-call cap. Those two stay out of the table,
 * so no registration can ever come before them. Then it reads the session's meta once and asks each guard, in
 * ascending order; the first that answers a text blocks the call with that text (logged as
 * "tool call blocked: <tool> in session <id>: <reason>").
 *
 * A feature registers its guard next to its own code in src/agent.ts openAgent (`toolGuards.register(...)`, one line)
 * with an explicit order, instead of adding lines to beforeTool. A guard is synchronous and reads only the call and the
 * meta (undefined for a subagent without piayn meta, or when the read failed: a guard then lets the call pass unless its
 * rule needs no meta). One exception (Stage 11.9x, D606): first_steps reads per-turn counters kept in memory
 * (src/work-gate.ts), counted after a call ran, which beforeTool prepares (async reads) right before the guards.
 *
 * Orders (a new guard takes a free number):
 *   plan 30 (plan mode, src/plan.ts blockedInPlanMode), read_only 33 (Stage 3.4v, a read-only subagent),
 *   (37 was mcp_turn, Stage 3.7g D141 - gone in Stage 12.1r, D619), session_tmp 37 (Stage 12.1v, D624: write and
 *   edit under the system's temporary folders, outside the session's project, src/session-tmp.ts tmpWriteRefusal),
 *   writes 43 (Stage 5.2i, D276: a workflow node's write and edit outside its writes, src/workflows.ts blockedWrite;
 *   Stage 5.6j, D293: also a subagent's that its spawn gave writes; was workflow_writes),
 *   first_steps 92 (Stage 11.9x, D606: plan first, src/work-gate.ts; the table's last, so a call an earlier guard
 *   blocked never counts).
 * tests/tool-guards.test.ts pins the texts, the log lines and the order of the checks.
 */

/** The block text for this call, or undefined to let it pass (to the next guard). */
export type ToolGuardCheck = (call: any, meta: any | undefined, conversationId?: string) => string | undefined;
export type ToolGuardOpts = {
  /** Its place among the guards (ascending; a positive integer; two guards never share one). */
  order: number;
  /** The log line's reason: "plan mode". */
  reason: string;
  check: ToolGuardCheck;
};
export type ToolGuardEntry = { key: string } & ToolGuardOpts;
/** Registers a guard (throws on a key or an order taken twice, or an order that is not a positive integer). */
export type RegisterToolGuardFn = (key: string, opts: ToolGuardOpts) => void;

/** The guard table (src/agent.ts makes one per openAgent): register, and the guards in ascending order. */
export function toolGuardTable(): { register: RegisterToolGuardFn; list: () => readonly ToolGuardEntry[] } {
  const all: ToolGuardEntry[] = [];
  const register: RegisterToolGuardFn = (key, opts) => {
    if (!Number.isInteger(opts.order) || opts.order <= 0) throw new Error(`tool guard ${key}: order ${opts.order} is not a positive integer`);
    if (all.some((g) => g.key === key || g.order === opts.order)) throw new Error(`tool guard ${key}: key or order ${opts.order} registered twice`);
    all.push({ key, ...opts });
    all.sort((x, y) => x.order - y.order);
  };
  return { register, list: () => all };
}
