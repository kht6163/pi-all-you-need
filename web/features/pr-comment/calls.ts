// PR comment's proposals for the cards under the agent's pr_comment calls (Stage 3.5b, D115; React since Stage 8.3g):
// GET /api/sessions/<id>/pr-comment, once per open session, again when the state's prComments.rev changes or after a
// decision; a failed load is not tried again by drawing (`failed`: the next change does). In the first chunk (small);
// the card's part itself is a lazy chunk (./CallPart.tsx), and so is web/lib/pr-comment.ts (Stage 11.4i: read once an
// answer is here — a card asked for it, so its chunk is in by then).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { chunk } from "../../core/chunk.ts";
import { masking } from "../../core/masking.ts";
import { page } from "../../core/page-ref.ts";

/** The cards' cache (mutable; each change bumps prcUi.rev). busy: the proposal id under way; msg: a request's error line for item `id`. */
export const prcCalls = { sid: "", list: null as unknown[] | null, loading: false, failed: false, seq: 0, rev: null as number | null, busy: 0, msg: null as null | { id: string; code: string; fn: () => string } };
export const prcUi = createStore<{ rev: number }>(() => ({ rev: 0 }));
export const prcRender = (): void => prcUi.setState((s) => ({ rev: s.rev + 1 }));
export const cur = (): string => page.currentSession() || "";

/** The cached proposals of session `sid` (null: not loaded yet; starts the load). */
export function prcList(sid: string): unknown[] | null {
  if (prcCalls.sid !== sid) Object.assign(prcCalls, { sid, list: null, msg: null, loading: false, failed: false, busy: 0, seq: prcCalls.seq + 1 });
  if (!prcCalls.list && !prcCalls.loading && !prcCalls.failed) void prcLoad(sid);
  return prcCalls.list;
}
export async function prcLoad(sid: string): Promise<void> {
  const seq = ++prcCalls.seq;
  prcCalls.loading = true;
  prcCalls.failed = false;
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(sid)}/pr-comment`);
    const { prCommentList } = await chunk(import("../../lib/pr-comment.ts"));
    if (seq !== prcCalls.seq || prcCalls.sid !== sid) return;
    prcCalls.list = prCommentList(r);
  } catch {
    if (seq !== prcCalls.seq) return;
    // (offline, a restart, 401: the cards keep what they show; the next state change or decision loads again)
    prcCalls.failed = true;
  }
  prcCalls.loading = false;
  prcRender();
}
/** (Stage 13.0k) The masking switch changed: the proposals (and whether one can be posted) are as before it, asked for again. */
masking.subscribe(() => {
  if (!prcCalls.sid) return;
  prcCalls.list = null;
  void prcLoad(prcCalls.sid);
  prcRender();
});
/** A decision's answer, read (lib prCommentList: the proposals after it): the cards follow at once. */
export function prcTake(sid: string, list: unknown[]): void {
  if (prcCalls.sid !== sid) return;
  Object.assign(prcCalls, { seq: prcCalls.seq + 1, loading: false, failed: false, list });
  prcRender();
}
/** The state's prComments ({pending, rev}): a change elsewhere (another tab, the agent) loads the proposals again (hook state 198). */
export function syncPrcState(state: { prComments?: { rev?: unknown } } | null): void {
  const c = cur();
  if (!c || prcCalls.sid !== c) return;
  const r = state && state.prComments;
  const rev = r && Number.isSafeInteger(r.rev) ? (r.rev as number) : 0;
  if (rev === prcCalls.rev) return;
  prcCalls.rev = rev;
  if (prcCalls.list || prcCalls.failed) void prcLoad(c);
}
/** Another session: the cache starts again with the cards that come (hook sessionOpen 198). */
export function resetPrc(): void {
  Object.assign(prcCalls, { sid: "", list: null, loading: false, failed: false, seq: prcCalls.seq + 1, busy: 0, msg: null, rev: null });
}
