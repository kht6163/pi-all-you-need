// Settings > Providers' "Wait for a limit" card (Stage 3.9u, D179; React since Stage 8.7h — was the second half of
// public/app.d/limits.js): Off, 1, 6, 12 or 24 hours (GET / POST /api/limits) and, under it, "Limits seen lately"
// (Stage 3.9u2, D188: GET /api/limits/seen, the last few failed responses the gate looked at and what it decided —
// server strings, as text). Loaded each time the providers tab shows. Drawn at the end of the providers pane.
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { UiSeg } from "../../ui/controls.tsx";
import { requestErrorText } from "../../lib/core-errors.ts";
import { limitChoices, limitSeenLine } from "../../lib/limits.ts";

/** How many of the observations the card shows. */
const SHOWN = 5;
type Seen = { seen: unknown[]; off: number };

export function LimitsCard() {
  const t = useT();
  const showing = usePaneShown("providers");
  const [hours, setHours] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<{ fn: () => string; kind: string } | null>(null);
  const [seen, setSeen] = useState<Seen | null>(null);
  useEffect(() => {
    if (!showing || saving) return;
    let gone = false;
    void (async () => {
      try { const r: any = await api("/api/limits"); if (!gone && typeof r.hours === "number") setHours(r.hours); }
      catch (err) { if (!gone && !loggedOut(err)) setMsg({ fn: () => t("limits.error"), kind: "error" }); }
      try { const r: any = await api("/api/limits/seen"); if (!gone && r && Array.isArray(r.seen)) setSeen({ seen: r.seen, off: Number.isFinite(r.now) ? Date.now() - r.now : 0 }); }
      catch { /* the list stays as it was */ }
    })();
    return () => { gone = true; };
  }, [showing]);
  const save = async (h: number) => {
    if (saving || h === hours) return;
    const prev = hours;
    setHours(h); setSaving(true); setMsg(null);
    try {
      const r: any = await api("/api/limits", { method: "POST", body: JSON.stringify({ hours: h }) });
      setHours(r.hours);
      setMsg({ fn: () => t("limits.saved"), kind: "ok" });
    } catch (err) {
      setHours(prev);
      const e = err as ApiError;
      if (!loggedOut(err)) setMsg({ fn: () => requestErrorText(e.code, t("limits.error"), e.params), kind: "error" });
    } finally { setSaving(false); }
  };
  const now = Date.now();
  const rows: string[] = seen ? seen.seen.slice(0, SHOWN).map((o) => limitSeenLine(o, now, seen.off)).filter(Boolean) : [];
  const lines = rows.length ? rows : seen ? [t("limits.seenNone")] : [];
  const choices = limitChoices() as [number, string][];
  return (
    <section id="lim-card" className="card pv-sub lim-card" aria-labelledby="lim-h">
      <h3 id="lim-h" className="card-title">{t("limits.title")}</h3>
      <p className="field-hint lim-hint">{t("limits.hint")}</p>
      <div className="lim-seg">
        <UiSeg<any> uiKey="lim-hours" label={t("limits.title")} choices={choices} value={hours} onPick={(h: number) => void save(h)} disabled={hours === null || saving} />
      </div>
      <p className={`pv-meta lim-msg ${msg ? msg.kind : ""}`.trim()} role="status" hidden={!msg}>{msg ? msg.fn() : ""}</p>
      <div className="lim-seen">
        <h4 id="lim-seen-h" className="lim-seen-h">{t("limits.seenTitle")}</h4>
        <ul className="lim-seen-list" aria-labelledby="lim-seen-h">
          {lines.map((line, i) => <li key={i} className={rows.length ? "lim-seen-row" : "lim-seen-row lim-seen-none"}>{line}</li>)}
        </ul>
      </div>
    </section>
  );
}
