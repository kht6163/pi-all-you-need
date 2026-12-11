// The waiting line and its data (see index.ts).
import { type ReactNode, useEffect, useReducer } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { stores, useStore } from "../../core/store.ts";
import { clockNow, useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import { limitLine, limitNotice } from "../../lib/limits.ts";

/** The open session's limit (with the offset of this browser's clock), and Retry on its way. */
export const limUi = createStore(() => ({ lim: null as any, busy: false }));

/** Retry now: the run's next look sends the request at once. */
async function limRetry(): Promise<void> {
  const id = stores().session.getState().sid;
  if (!id || limUi.getState().busy) return;
  limUi.setState({ busy: true });
  try {
    const r = (await api(`/api/sessions/${encodeURIComponent(id)}/limit`, { method: "POST", body: "{}" })) as any;
    const now = limUi.getState().lim;
    if (stores().session.getState().sid === id && r && r.limit && now) limUi.setState({ lim: { ...r.limit, off: Number.isFinite(r.limit.now) ? clockNow() - r.limit.now : now.off } });
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e)) page.notice(() => requestErrorText(e.code, e.message, e.params), "info");
  } finally { limUi.setState({ busy: false }); }
}

/** The waiting line's inside (its box, div.live-limit, is the working row's child). */
export function LimitLine(): ReactNode {
  const t = useT();
  const lim = useStore(limUi, (s) => s.lim), busy = useStore(limUi, (s) => s.busy);
  // (Stage 11.0i) the shared tick's time can be up to a second old when a new limit comes between its ticks: the
  // later of it and the clock now, so the seconds left are never more than the real ones
  const now = Math.max(useNow(), clockNow());
  const v = lim ? limitLine(lim, now, lim.off) : null;
  // Retry free the moment its wait ends (the tick is not on that edge: up to a second late)
  const [, redraw] = useReducer((n: number) => n + 1, 0);
  const freeAt = v && v.retryIn > 0 ? lim.retryAt + (Number.isFinite(lim.off) ? lim.off : 0) : 0;
  useEffect(() => {
    if (!freeAt) return;
    const id = setTimeout(redraw, Math.max(0, freeAt - clockNow()));
    return () => clearTimeout(id);
  }, [freeAt]);
  if (!v) return null;
  return (
    <>
      <Icon name="clock" />
      <span className="live-limit-what" role="status">{v.what}</span>
      <span className="live-limit-next" aria-hidden="true">{v.next}</span>
      <button type="button" className="btn btn-outline live-retry" disabled={busy || v.probing || v.retryIn > 0}
        title={v.retryIn > 0 ? t("limits.retryIn", { seconds: v.retryIn }) : t("limits.retryHint")} onClick={() => void limRetry()}>
        <Icon name="rotate-ccw" /><span>{t("limits.retry")}</span>
      </button>
      <button type="button" className="btn btn-outline live-retry live-stop" title={t("limits.stopHint")} onClick={() => page.stop()}>
        <Icon name="square" /><span>{t("limits.stop")}</span>
      </button>
    </>
  );
}

/** (Stage 8.6f) The line's box in the working row (its slot "workingRow", web/features/transcript/more.tsx), or none. */
export function LimitBox(): ReactNode {
  const on = useStore(limUi, (s) => !!s.lim);
  return on ? <div className="live-limit"><LimitLine /></div> : null;
}

/** The open session's live state (state 62): its limit kept and placed; its own row's mark at once (as syncOwnRow for busy). */
export function limState(state: any): void {
  const l = state && state.limit;
  limUi.setState({ lim: l && typeof l === "object" && Number.isFinite(l.until) ? { ...l, off: Number.isFinite(l.now) ? clockNow() - l.now : 0 } : null });
  const sid = stores().session.getState().sid;
  const on = !!limUi.getState().lim && !!(state && state.busy);
  let moved = false;
  for (const r of pageList().knownSessions() as any[]) if (r.id === sid && !!r.limited !== on) { if (on) r.limited = true; else delete r.limited; moved = true; }
  if (moved) { pageList().touch(); page.syncRowStates(); } // (the row drawn now: a `sessions` event that finds it so changes nothing, RV6 #3)
}

/** A long wait began somewhere (event: limit): one notice in this tab. */
export function onLimitEvent(ev: { data: unknown }): void {
  let d: any;
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  if (!d || typeof d.id !== "string") return;
  const row = (pageList().knownSessions() as any[]).find((s) => s.id === d.id);
  const title = row ? sessionTitle(row.title) : `#${d.id}`;
  page.notice(() => limitNotice(d, title, clockNow()), "info");
}
