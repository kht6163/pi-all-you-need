// (Stage 11.2a, D565) The "when idle" state as this page knows it (src/drain.ts): GET /api/drain and the SSE `drain`
// event (registered by ./index.ts at boot, so another tab sees a wait start), read by ./drain.tsx and the update block.
import { createStore } from "zustand/vanilla";
import type { DrainCounts, DrainView } from "../../../src/shared/drain.ts";
import { api } from "../../core/api.ts";

type T = (key: string, params?: Record<string, unknown>) => string;

export const drainStore = createStore<{ view: DrainView | null }>(() => ({ view: null }));

/** The SSE `drain` event: the whole state. */
export function onDrainEvent(ev: { data: unknown }): void {
  try { const v = JSON.parse(String(ev.data)) as DrainView; if (v && typeof v === "object" && v.counts) drainStore.setState({ view: v }); } catch {}
}
/** The server's state now (also what the confirmation shows); null when it could not be read. */
export async function loadDrain(): Promise<DrainView | null> {
  try {
    const v = (await api("/api/drain")) as DrainView;
    if (v && typeof v === "object" && v.counts) { drainStore.setState({ view: v }); return v; }
  } catch {}
  return null;
}
export const drainBusy = (c: DrainCounts | undefined): boolean => !!c && c.sessions + c.background + c.skills > 0;

/** "2 conversations at work, 1 background task running" (the parts that are not 0). */
export function drainWhat(c: DrainCounts, t: T): string {
  const parts: string[] = [];
  if (c.sessions) parts.push(t("drain.sessions", { count: c.sessions }));
  if (c.background) parts.push(t("drain.background", { count: c.background }));
  if (c.skills) parts.push(t("drain.skills"));
  return parts.join(", ");
}
