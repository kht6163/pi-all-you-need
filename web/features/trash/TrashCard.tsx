// Settings > Projects' trash and database card (Stage 9.5g3, D449; a lazy chunk, a part of slot settingsProjects at 36,
// after the archived sessions' card): how many sessions are in the trash and the button that opens it; then the
// database line (GET /api/trash/database, src/purge.ts): its size and free space, how many deleted sessions' records
// leave it at the next start, the last clean-up (what it did, why it skipped or failed; a clean-up that took the server
// down: Try again, POST …/retry), the backup kept from before the first one, and Compact the database (POST …/compact: a
// VACUUM at the next start; above 1 GiB only this way). Read again on SSE `trash` and a stream's `open` (watchTrash).
import { useCallback, useEffect, useState } from "react";
import { api, latest } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { Icon } from "../../ui/controls.tsx";
import { formatBytes } from "../../lib/core-errors.ts";
import { fullTime, relTime } from "../../lib/core-sessions.ts";
import { trashItems } from "./items.ts";
import { openTrash, watchTrash } from "./store.ts";
import { trashErrText } from "./TrashBody.tsx";

type Db = {
  db?: { fileBytes: number; freeBytes: number; availableBytes?: number; needBytes: number; large: boolean };
  waiting?: number; failed?: boolean; compactAsked?: boolean;
  last?: { at: number; purged?: string[]; kept?: string[]; before: number; after: number; compacted?: true; compactSkipped?: string; skipped?: "version" | "older" | "backup"; error?: string };
  backup?: { at: number; kept: boolean };
  autoMax?: number; backupDays?: number;
};
type ApiError = Error & { code?: string; params?: Record<string, unknown> };
const DAY = 24 * 60 * 60 * 1000;

const Line = ({ cls, text }: { cls?: string; text: string }) => <p className={`tr-db-line${cls ? ` ${cls}` : ""}`}>{text}</p>;

/** The database's lines (pure but for the words). */
function DbLines({ d, t }: { d: Db; t: ReturnType<typeof useT> }) {
  const out = [];
  if (d.db) out.push(<Line key="size" text={t("trash.dbSize", { size: formatBytes(d.db.fileBytes), free: formatBytes(d.db.freeBytes) })} />);
  else out.push(<Line key="size" cls="cf-warn" text={t("trash.dbUnknown")} />);
  if (d.waiting) out.push(<Line key="wait" text={t("trash.dbWaiting", { count: d.waiting })} />);
  const l = d.last;
  if (l) {
    if (l.error) out.push(<Line key="last" cls="tr-error" text={t("trash.dbError", { error: l.error })} />);
    else if (l.skipped) out.push(<Line key="last" cls="cf-warn" text={t(l.skipped === "version" ? "trash.dbSkipVersion" : l.skipped === "older" ? "trash.dbSkipOlder" : "trash.dbSkipBackup")} />);
    else {
      const n = Array.isArray(l.purged) ? l.purged.length : 0;
      if (n || l.compacted) out.push(<Line key="last" text={t("trash.dbLast", { when: relTime(l.at), count: n, before: formatBytes(l.before), after: formatBytes(l.after) }) + (l.compacted ? ` ${t("trash.dbCompacted")}` : "")} />);
      if (Array.isArray(l.kept) && l.kept.length) out.push(<Line key="kept" text={t("trash.dbKept", { count: l.kept.length })} />);
    }
    if (l.compactSkipped) out.push(<Line key="skip" cls="cf-warn" text={t("trash.dbCompactSkipped", { why: l.compactSkipped })} />);
  }
  if (d.failed) out.push(<Line key="failed" cls="tr-error" text={t("trash.dbFailed")} />);
  if (d.backup?.kept) out.push(<Line key="backup" text={t("trash.dbBackup", { when: fullTime(d.backup.at + (d.backupDays ?? 7) * DAY) })} />);
  if (d.compactAsked) out.push(<Line key="asked" cls="tr-done" text={t("trash.dbCompactAsked")} />);
  else if (d.db?.large) out.push(<Line key="large" text={t("trash.dbLarge", { size: formatBytes(d.autoMax ?? 1024 ** 3) })} />);
  else out.push(<Line key="hint" text={t("trash.dbCompactHint")} />);
  return <>{out}</>;
}

export function TrashCard() {
  const t = useT();
  const [count, setCount] = useState<number | null>(null);
  const [db, setDb] = useState<Db | null | undefined>(undefined);
  const [err, setErr] = useState<ApiError | null>(null);
  const [busy, setBusy] = useState(false);
  const [retried, setRetried] = useState(false);
  const [loads] = useState(latest); // (Stage 11.6c, RV2 #10: a change's read landing after Compact's: the newest only)
  const load = useCallback(async () => {
    const fresh = loads.ask();
    const [a, b] = await Promise.allSettled([api("/api/trash"), api("/api/trash/database")]);
    if (!fresh()) return;
    if (a.status === "fulfilled") setCount(trashItems(a.value).length);
    if (b.status === "fulfilled") { setDb(b.value as Db); setErr(null); } else { setDb(null); setErr(b.reason as ApiError); }
  }, [loads]);
  useEffect(() => { void load(); return watchTrash(() => void load()); }, [load]);
  const post = async (what: "compact" | "retry") => {
    setBusy(true);
    try {
      const r = (await api(`/api/trash/database/${what}`, { method: "POST", body: "{}" })) as { retried?: boolean };
      if (what === "retry") setRetried(!!r.retried);
    } catch (e) { setErr(e as ApiError); }
    setBusy(false);
    await load();
  };
  return (
    <>
      <h3 id="tr-card-title" className="card-title">{t("trash.cardTitle")}</h3>
      <p className="field-hint tr-card-hint">{t("trash.cardHint", { days: 7 })}</p>
      {count !== null ? <p className="tr-count">{count ? t("trash.count", { count }) : t("trash.none")}</p> : null}
      <button id="tr-open" className="btn btn-outline tr-open" type="button" onClick={() => openTrash()}><Icon name="trash" /><span>{t("trash.open")}</span></button>
      <div id="tr-db" className="tr-db" aria-labelledby="tr-db-title" role="group">
        <h4 id="tr-db-title" className="tr-db-title"><Icon name="hard-drive" /><span>{t("trash.dbTitle")}</span></h4>
        {db === undefined ? null : db === null ? <Line cls="tr-error" text={t("trash.dbLoadFailed", { error: trashErrText(err) })} /> : <DbLines d={db} t={t} />}
        {retried ? <Line cls="tr-done" text={t("trash.dbRetried")} /> : null}
        {db ? (
          <div className="tr-db-acts">
            {db.failed ? <button id="tr-retry" className="btn btn-outline" type="button" disabled={busy} onClick={() => void post("retry")}><Icon name="rotate-ccw" /><span>{t("trash.dbRetry")}</span></button> : null}
            <button id="tr-compact" className="btn btn-outline" type="button" disabled={busy || !!db.compactAsked || !db.db} onClick={() => void post("compact")}>{t("trash.dbCompact")}</button>
          </div>
        ) : null}
      </div>
    </>
  );
}

/** Settings > Projects: the card (a slot part of the tab). */
export function TrashCardPart() {
  return <section id="tr-card" className="card st-card tr-card" aria-labelledby="tr-card-title"><TrashCard /></section>;
}
