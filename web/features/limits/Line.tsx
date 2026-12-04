// The waiting line and its data (see index.ts).
import { type ReactNode } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { mountComponentNow } from "../../core/bridge.ts";
import { legacy, loggedOut, pageLib, type ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";

const L = () => pageLib() as Record<string, any>;
const V = () => legacy() as Record<string, any>;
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
    if (stores().session.getState().sid === id && r && r.limit && now) limUi.setState({ lim: { ...r.limit, off: Number.isFinite(r.limit.now) ? Date.now() - r.limit.now : now.off } });
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e)) V().notice?.(() => L().requestErrorText(e.code, e.message, e.params), "info");
  } finally { limUi.setState({ busy: false }); }
}

/** The waiting line's inside (its box, div.live-limit, is the working row's child). */
export function LimitLine(): ReactNode {
  const t = useT();
  const lim = useStore(limUi, (s) => s.lim), busy = useStore(limUi, (s) => s.busy);
  const now = useNow();
  const v = lim ? L().limitLine(lim, now, lim.off) : null;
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
      <button type="button" className="btn btn-outline live-retry live-stop" title={t("limits.stopHint")} onClick={() => V().stop?.()}>
        <Icon name="square" /><span>{t("limits.stop")}</span>
      </button>
    </>
  );
}

/** The line in the working row (made once per row; the row's own parts are app.js fillWorking's), or none. */
function limPlace(): void {
  const col = document.getElementById("col");
  const row = col?.querySelector('[data-key="working"]') ?? null;
  let box = col?.querySelector<HTMLElement>(".live-limit") ?? null;
  const on = !!limUi.getState().lim;
  if (box && (!on || !row || box.parentNode !== row)) { box.remove(); box = null; }
  if (!on || !row) return;
  if (!box) {
    box = document.createElement("div");
    box.className = "live-limit";
    row.appendChild(box);
    mountComponentNow(box, LimitLine);
  }
}

/** The open session's live state (state 62): its limit kept and placed; its own row's mark at once (as syncOwnRow for busy). */
export function limState(state: any): void {
  const l = state && state.limit;
  limUi.setState({ lim: l && typeof l === "object" && Number.isFinite(l.until) ? { ...l, off: Number.isFinite(l.now) ? Date.now() - l.now : 0 } : null });
  limPlace();
  const sid = stores().session.getState().sid;
  const on = !!limUi.getState().lim && !!(state && state.busy);
  let moved = false;
  for (const r of pageList().knownSessions() as any[]) if (r.id === sid && !!r.limited !== on) { if (on) r.limited = true; else delete r.limited; moved = true; }
  if (moved) V().syncRowStates?.();
}

/** A long wait began somewhere (event: limit): one notice in this tab. */
export function onLimitEvent(ev: { data: unknown }): void {
  let d: any;
  try { d = JSON.parse(String(ev.data)); } catch { return; }
  if (!d || typeof d.id !== "string") return;
  const row = (pageList().knownSessions() as any[]).find((s) => s.id === d.id);
  const title = row ? L().sessionTitle(row.title) : `#${d.id}`;
  V().notice?.(() => L().limitNotice(d, title, Date.now()), "info");
}
