// A run that ended without an answer (Stage 4.7l, D224; after pi-pocket (MIT) #248; was more.tsx — a lazy chunk with
// the transcript's lazy rules since Stage 10.1c: only a failed, idle session draws it): why (the server's masked detail
// as text) and, for a reason that can go on, Send again: POST /continue (one requestId per press).
// (Stage 10.1c, mock d2's failure card, the home's words) a card: one sentence, the cause in mono, one button in its band
// — Send again, or for a context overflow Summarize and send again (POST /compact, then /continue). A model error's
// cause is the answer's error note just before (the server leaves it out of the detail): its message goes in the card
// and the note hides (transcript.css), so one retry word shows, not three.
import { useRef, useSyncExternalStore } from "react";
import { createStore } from "zustand/vanilla";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { t, useLocale } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import type { RowView } from "./rows.tsx";
import { useScope } from "./items.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";

const rfStore = createStore(() => ({ busy: "" }));
async function runContinue(id: string | null, here: () => boolean, compact = false): Promise<void> {
  if (!id || rfStore.getState().busy === id) return;
  rfStore.setState({ busy: id });
  const url = (verb: string) => `/api/sessions/${encodeURIComponent(id)}/${verb}`;
  try {
    if (compact) {
      const r = (await api(url("compact"), { method: "POST", body: "{}" })) as { outcome?: string; error?: string };
      if (r.outcome === "started") { page.notice(() => t("ctx.compacting"), "info"); return; }
      if (r.outcome !== "done" && r.outcome !== "nothing") { const error = String(r.error || ""); page.notice(() => t("ctx.compactFailed", { error })); return; }
    }
    await api(url("continue"), { method: "POST", body: JSON.stringify({ requestId: `continue:${page.uuid() ?? crypto.randomUUID()}` }) });
  } catch (err) {
    const e = err as ApiError;
    if (!loggedOut(e) && here()) page.notice(() => t("runfail.failed", { error: requestErrorText(e.code, e.message, e.params) }));
  } finally {
    if (rfStore.getState().busy === id) rfStore.setState({ busy: "" });
  }
}

const RunFailureView: RowView = ({ item, rowKey, rowRef }) => {
  useLocale();
  const busy = useSyncExternalStore(rfStore.subscribe, () => rfStore.getState().busy);
  // (Stage 11.3j, D574) in a session preview: that session's (its Send again continues it)
  const sc = useScope(), mine = useStore(stores().session, (s) => s.sid), drawn: any[] | undefined = useStore(stores().session, (s) => s.drawn?.items);
  const sid = sc ? sc.sid : mine, items: any[] = (sc ? sc.state?.items : drawn) ?? [];
  const rowEl = useRef<HTMLDivElement | null>(null);
  const here = () => (sc ? !!rowEl.current?.isConnected : stores().session.getState().sid === sid);
  const ref = (n: HTMLDivElement | null) => { rowEl.current = n; rowRef(n); };
  const key = `runfail.${item.reason}`;
  const I = (globalThis as any).PiaynI18n;
  const i = items.findIndex((x) => x && x.type === "run-failure"), prev = i > 0 ? items[i - 1] : null;
  const cause = typeof item.detail === "string" && item.detail ? item.detail
    : prev && prev.type === "note" && prev.code === "model_error" ? String(prev.params?.message ?? "") : "";
  const compact = /context|too long|tokens?\b/i.test(cause), off = !!busy && busy === sid;
  const eid = typeof item.entryId === "number" ? { "data-eid": String(item.entryId), "data-itype": item.type } : {};
  return <div ref={ref} className="run-failure rf-card" data-key={rowKey} {...eid}>
    <p className="rf-text"><Icon name="triangle-alert" /><span>{I?.has?.(key) ? t(key) : String(item.text || "")}</span></p>
    {cause ? <p className="rf-detail"><code>{cause}</code></p> : null}
    {item.continuable ? <div className="card-f">{compact
      ? <button type="button" className="btn btn-outline btn-sm rf-compact" disabled={off} onClick={() => void runContinue(sid, here, true)}>{t("runfail.compactRetry")}</button>
      : <button type="button" className="btn btn-outline btn-sm rf-continue" title={t("runfail.continueHint")} disabled={off} onClick={() => void runContinue(sid, here)}>{t("runfail.continue")}</button>}</div> : null}
  </div>;
};
export default RunFailureView;
