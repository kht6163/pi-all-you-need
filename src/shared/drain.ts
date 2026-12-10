// (Stage 11.2a, D565) GET /api/drain's answer and the SSE `drain` event, shared by the server (src/drain.ts) and the web
// UI (web/features/general/drain.tsx). Types only (D415): no node: or Bun API.

export type DrainKind = "update" | "restart";
/** What a restart would cut off now. */
export type DrainCounts = { sessions: number; background: number; skills: number };
/** What the drain does (GET /api/drain, the SSE `drain` event). */
export type DrainView = {
  /** Work going on now (also when nothing waits: the confirmation shows it). */
  counts: DrainCounts;
  /** An update or restart that waits for the work to end ("waiting"), or is under way now ("applying"). */
  waiting?: { kind: DrainKind; tag?: string; since: number; until: number; phase: "waiting" | "applying" };
  /** How the last one that did not restart ended: the limit passed, cancelled, or its update / check failed. */
  last?: { kind: DrainKind; tag?: string; at: number; why: "timeout" | "cancelled" | "failed"; counts?: DrainCounts; code?: string; error?: string };
};
