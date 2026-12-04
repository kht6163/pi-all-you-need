// Settings > Extensions > No progress (Stage 5.6d, D255 and D265 supplement; React since Stage 8.7g: was
// public/app.d/no-progress.js filling the pane's empty #np-card). One card at the top of the extensions tab, before
// #se-list, with the two times after which something counts as making no progress: subagents and team members, after
// which the stall watch tells the agent that started one once (its lead for a team member; nothing is stopped:
// src/stall.ts, GET/POST /api/subagents/settings {stalledMinutes}, 1..10080), and background tasks, stopped once they
// printed nothing that long (GET/POST /api/background {quietMinutes}; 0: never). Both are read again each time the tab
// shows; answers are taken in the order asked (an older read never undoes a save); a pick saves at once, one at a time.
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { MsgLine } from "../../ui/controls.tsx";
import { Listbox } from "../../ui/listbox.tsx";
import { bgQuietChoices } from "../../lib/background.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { stallChoices } from "../../lib/subagents-board.ts";

type T = ReturnType<typeof useT>;
type Msg = { key: string; err: ApiError } | null;
// (one card on a page: the newest request's number, kept across the pane's remounts)
let seq = 0;

/** A time's name: never (0), whole hours, else minutes. */
export function npSpan(t: T, m: number): string {
  return m === 0 ? t("np.never") : m % 60 === 0 ? t("np.hours", { count: m / 60 }) : t("np.minutes", { count: m });
}

const errOf = (e: unknown): ApiError => (e instanceof Error ? e : new Error(String(e))) as ApiError;

export function NoProgressCard() {
  const t = useT();
  const shown = usePaneShown("extensions");
  const [stall, setStall] = useState<number | null>(null);
  const [quiet, setQuiet] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<Msg>(null);
  // both times, read at once each time the tab shows; an answer a later request (a read or a save) passed is left out
  useEffect(() => {
    if (!shown) return;
    const mine = ++seq;
    void Promise.allSettled([api("/api/subagents/settings"), api("/api/background")]).then(([a, b]) => {
      if (mine !== seq) return;
      const sv = a.status === "fulfilled" ? (a.value as { stalledMinutes?: unknown }).stalledMinutes : undefined;
      const qv = b.status === "fulfilled" ? (b.value as { quietMinutes?: unknown }).quietMinutes : undefined;
      if (Number.isSafeInteger(sv)) setStall(sv as number);
      if (Number.isSafeInteger(qv)) setQuiet(qv as number);
      const bad = [a, b].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
      if (bad && loggedOut(bad.reason)) return;
      setMsg(bad ? { key: "np.loadFailed", err: errOf(bad.reason) } : null);
    });
  }, [shown]);
  /** A time picked: saved at once (one at a time); a failure says so on the card and the row keeps the saved one. */
  const save = async (path: string, body: object, take: (r: any) => void) => {
    if (busy) return;
    setBusy(true);
    ++seq;
    try {
      take(await api(path, { method: "POST", body: JSON.stringify(body) }));
      setMsg(null);
    } catch (e) {
      if (!loggedOut(e)) setMsg({ key: "np.failed", err: errOf(e) });
    }
    setBusy(false);
  };
  const saveStall = (n: number) => {
    if (!Number.isSafeInteger(n) || n === stall) return;
    void save("/api/subagents/settings", { stalledMinutes: n }, (r) => { if (Number.isSafeInteger(r?.stalledMinutes)) setStall(r.stalledMinutes); });
  };
  const saveQuiet = (n: number) => {
    if (!Number.isSafeInteger(n) || n === quiet) return;
    void save("/api/background", { quietMinutes: n }, (r) => { if (Number.isSafeInteger(r?.quietMinutes)) setQuiet(r.quietMinutes); });
  };
  const row = (key: string, label: string, hint: string, value: number | null, minutes: number[], pick: (n: number) => void) => (
    <div className="np-row" data-np={key}>
      <span className="np-label">{label}</span>
      <Listbox uiKey={key} label="" name={label} disabled={value === null} value={value === null ? "" : String(value)} onPick={(v) => pick(Number(v))}
        options={value === null ? [{ value: "", label: "…", icon: "clock" }] : minutes.map((m) => ({ value: String(m), label: npSpan(t, m), icon: "clock" }))} />
      <p className="field-hint np-hint">{hint}</p>
    </div>
  );
  const line = msg ? { text: t(msg.key, { error: requestErrorText(msg.err.code || "", msg.err.message, msg.err.params) }), kind: "error" } : null;
  return (
    <section id="np-card" className="card st-card se-card np-card" aria-labelledby="np-title">
      <h3 id="np-title" className="card-title">{t("np.title")}</h3>
      <p className="field-hint np-lede">{t("np.lede")}</p>
      <div id="np-rows" className="np-rows">
        {row("sb-stall", t("np.agents"), t("np.agentsHint"), stall, stall === null ? [] : stallChoices(stall), saveStall)}
        {row("bg-quiet", t("np.bg"), t("np.bgHint"), quiet, quiet === null ? [] : bgQuietChoices(quiet), saveQuiet)}
      </div>
      <MsgLine id="np-msg" msg={line} base="pv-meta np-msg" />
    </section>
  );
}
