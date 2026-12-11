// (Stage 11.2a, D565) [Update] / [Restart] "when idle" (src/drain.ts, src/features/drain.ts): the server's state (GET
// /api/drain, the SSE `drain` event, so another tab and a reload show it too), what the confirmation says is at work,
// and the line under the restart card or the update block while one waits: what it waits for, [Now] and [Cancel]. Once
// it applies, this tab waits for the new process (another boot id) and reloads, as after the restart card's own POST.
import { useEffect, useState } from "react";
import type { DrainKind, DrainView } from "../../../src/shared/drain.ts";
import { drainStore, drainWhat, loadDrain } from "./drain-store.ts";
import { api } from "../../core/api.ts";
import { reloadPage } from "../../core/chunk.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { MsgLine } from "../../ui/controls.tsx";
import { restartedServer } from "../../lib/core-composer.ts";
import { requestErrorText } from "../../lib/core-errors.ts";

const clock = (ms: number) => new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });

/** The line of one kind's wait (none waits for it, and its last end is not to tell: nothing). `load`: GET /api/drain
 * when it is drawn (the restart card's: one per pane; the update block's reads what that and the SSE event set). */
export function DrainNotice({ kind, load }: { kind: DrainKind; load?: boolean }) {
  const t = useT();
  const v = useStore(drainStore, (s) => s.view);
  const [msg, setMsg] = useState<{ text: string; kind: string } | null>(null);
  const [sent, setSent] = useState(false);
  const w = v?.waiting?.kind === kind ? v.waiting : undefined;
  const applying = w?.phase === "applying";
  useEffect(() => { if (load) void loadDrain(); }, [load]);
  // applying: this process restarts once it is done — the new one answering reloads this tab
  useEffect(() => {
    if (!applying) return;
    let gone = false;
    const before = stores().me.getState().me?.boot;
    void (async () => {
      const until = Date.now() + 240_000;
      while (!gone && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 1000));
        const r = await fetch("/api/me", { credentials: "same-origin" }).catch(() => null);
        if (r && r.status === 401) { reloadPage(); return; }
        const next = r && r.ok ? await r.json().catch(() => null) : null;
        if (restartedServer(before, next)) { reloadPage(); return; }
      }
    })();
    return () => { gone = true; };
  }, [applying]);
  const act = async (action: "now" | "cancel") => {
    if (sent) return;
    setSent(true);
    setMsg(null);
    try {
      const r = (await api("/api/drain", { method: "POST", body: JSON.stringify({ action }) })) as { drain?: DrainView };
      if (r?.drain) drainStore.setState({ view: r.drain });
    } catch (e) {
      const err = e as ApiError;
      if (!loggedOut(err)) setMsg({ text: requestErrorText(err.code, err.message, err.params), kind: "error" });
    } finally { setSent(false); }
  };
  const last = !w && v?.last?.kind === kind ? v.last : undefined;
  if (!w && !last && !msg) return null;
  let line = "";
  if (w && applying) line = t(kind === "update" ? "drain.applyingUpdate" : "drain.applyingRestart");
  else if (w) line = t(kind === "update" ? "drain.waitingUpdate" : "drain.waitingRestart", { what: drainWhat(v!.counts, t) || t("drain.nothing"), until: clock(w.until) });
  else if (last?.why === "timeout") line = t("drain.timeout", { what: last.counts ? drainWhat(last.counts, t) : "" });
  else if (last?.why === "cancelled") line = t("drain.cancelled");
  else if (last?.why === "failed") line = t("drain.failed", { error: requestErrorText(last.code, last.error ?? "", {}) });
  return (
    <div id={`sg-drain-${kind}`} className="sg-drain" role="status">
      {line ? <p className="field-hint sg-drain-line">{line}</p> : null}
      {w && !applying ? (
        <div className="sg-drain-acts">
          <button id={`sg-drain-now-${kind}`} className="btn btn-outline danger" type="button" disabled={sent} onClick={() => void act("now")}>{t(kind === "update" ? "drain.updateNow" : "drain.restartNow")}</button>
          <button id={`sg-drain-cancel-${kind}`} className="btn btn-outline" type="button" disabled={sent} onClick={() => void act("cancel")}>{t("drain.cancel")}</button>
        </div>
      ) : null}
      <MsgLine id={`sg-drain-msg-${kind}`} msg={msg} />
    </div>
  );
}
