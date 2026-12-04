// Plan mode's data side (Stage 2.5f; POST /api/sessions/:id/plan {on} | {approve}, src/plan.ts; React side since Stage
// 8.6h: was public/app.d/plan.js). The state's plan {on, at} (absent: off) comes with /state and the SSE state; the
// list row has plan: true. Keep planning's mark per session (planKept, this tab only), the approval on its way, the
// goal row's box and words (one session's at a time).
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { pageList } from "../../core/list.ts";
import { t } from "../../core/i18n.ts";
import { stores } from "../../core/store.ts";
import { patchState } from "./goal.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

export const planUi = createStore(() => ({ kept: {} as Record<string, number | undefined>, approving: false }));
/** The goal row's box and words (Stage 5.6i, D292), for session `sid`. */
export const planGoal = { sid: null as string | null, on: false, text: "" };

/** Whether plan mode is on in session `sid`: the open session's state, else its list row. */
export function planOn(sid: string): boolean {
  const s = stores().session.getState();
  if (sid === s.sid && s.state) return !!(s.state.plan && s.state.plan.on);
  const row = (pageList().knownSessions() as any[]).find((r) => r.id === sid);
  return !!(row && row.plan);
}
/** Turn plan mode on or off; a notice says how it went (throws the request's error after showing it). */
export async function setPlan(sid: string, on: boolean): Promise<void> {
  let r: any;
  try { r = await api(`/api/sessions/${sid}/plan`, { method: "POST", body: JSON.stringify({ on }) }); }
  catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e)) page.notice(() => t("plan.failed", { error: requestErrorText(e.code, e.message, e.params) }));
    throw err;
  }
  // the answer's plan until the stream's state brings it (the server's time: answers are compared with it)
  patchState(sid, ["plan"], r.plan ? { plan: r.plan } : {});
  page.notice(() => t(on ? "plan.turnedOn" : "plan.turnedOff"), "info");
  page.refreshSessions().catch?.(() => {});
}
