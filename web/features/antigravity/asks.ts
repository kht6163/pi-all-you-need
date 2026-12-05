// Antigravity's run cards waiting in the open session (Stage 9.5l, D451; design .wt/notes/9.5/design-agy.md §1.4): the
// session state's `agyAsks` (src/features/antigravity.ts, state order 74: one per antigravity call parked on its card)
// kept here by the state hook (204, ./index.ts: handed to this lazy chunk once a state has a card, and every state
// after that). The tool card's part (./Card.tsx) reads it; the answers' requests are the card's.
import { createStore } from "zustand/vanilla";
import { stores } from "../../core/store.ts";

/** A waiting card (masked by the server: the task's first 2,000 characters, the folder). */
export type AgyAsk = {
  id: string; callId: string; createdAt: number; action: "start" | "resume"; task: string; taskChars: number; folder: string;
  mode: string; sandbox: boolean; model: string; agent: string; conversation?: string; resumes?: string;
};
export const agyAsks = createStore<{ sid: string | null; cards: AgyAsk[] }>(() => ({ sid: null, cards: [] }));

/** The open session's live state (hook state 204): its waiting cards (well-formed ones). */
export function agyAsksState(state: any): void {
  const sid = stores().session.getState().sid ?? null;
  const cards = state && Array.isArray(state.agyAsks) ? state.agyAsks.filter((c: any) => c && typeof c.id === "string" && typeof c.callId === "string") : [];
  const now = agyAsks.getState();
  if (now.sid === sid && now.cards.length === 0 && cards.length === 0) return;
  agyAsks.setState({ sid, cards });
}
