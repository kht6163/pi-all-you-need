// PR watch's dialog body (Stage 3.3j, 3.4k; adapted from pi-pocket (MIT) web/ composer.js WatchBar; React since Stage
// 8.3g; a lazy chunk): the open session's watches, one row each (its PR as a link that opens GitHub in a new tab
// without an opener, its title, the facts: status, checks, messages sent, branch, by the agent, notes; Stop asks first
// in the row itself — a confirmation over the dialog would close it —, Dismiss for an ended one), then starting another
// (a number, an address, or empty: the branch's PR) while the session has room, or why not (loading, failed, a
// subagent's session, the switch off with a button to it, full). Every server string is text.
import { useLayoutEffect, useState } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { prwDo } from "./actions.ts";
import { cur, field, focus, prw, type Dlg, type View } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { prWatchChecksKey, prWatchStatusKey } from "../../lib/pr-watch.ts";


function Btn({ act, k, cls, id, d }: { act: string; k: string; cls: string; id?: number; d: Dlg }) {
  const t = useT();
  return <button type="button" className={`btn ${cls}`} data-prw-act={act} data-prw-id={id ? String(id) : undefined} disabled={d.busy} onClick={() => { void prwDo(act, id || 0); }}>{t(k)}</button>;
}
const Fact = ({ cls, text, data }: { cls: string; text: string; data?: Record<string, string> }) => (
  <li className={`prw-fact ${cls}`} {...Object.fromEntries(Object.entries(data ?? {}).map(([k, v]) => [`data-${k}`, v]))}>{text}</li>
);

/** One watch's row: its PR (a link), title, facts, and its own actions (Stop asks first, in the row). */
function Row({ w, d }: { w: View; d: Dlg }) {
  const t = useT();
  const label = t("prw.pr", { number: w.number, repo: w.host ? `${w.host}/${w.repo}` : w.repo }); // (Stage 3.4j: an Enterprise host before o/n)
  const asking = w.status === "watching" && d.asking === w.id;
  return (
    <li className="prw-row" data-prw-id={String(w.id)} data-status={w.status}>
      <div className="prw-pr-head">{w.url ? <a className="prw-link" href={w.url} target="_blank" rel="noopener noreferrer" title={t("prw.openPr")}>{label}</a> : <span className="prw-link">{label}</span>}</div>
      {w.title ? <p className="prw-pr-title">{w.title}</p> : null}
      <ul className="prw-facts">
        <Fact cls="prw-status" text={t(prWatchStatusKey(w.status))} data={{ status: w.status }} />
        {w.status === "watching" ? <Fact cls="prw-checks" text={t(prWatchChecksKey(w.checks))} data={{ checks: w.checks || "unknown" }} /> : null}
        <Fact cls="prw-sent" text={t("prw.sent", { sent: w.sent, max: w.max })} />
        {w.branch ? <Fact cls="prw-branch" text={t("prw.branch", { branch: w.branch })} /> : null}
        {w.by === "agent" ? <Fact cls="prw-by" text={t("prw.byAgent")} /> : null}
        {w.unchecked ? <Fact cls="prw-unchecked" text={t("prw.unchecked")} /> : null}
        {w.ignored ? <Fact cls="prw-ignored" text={t("prw.ignored", { count: w.ignored })} /> : null}
        {w.note ? <Fact cls="prw-note" text={t("prw.note", { note: w.note })} /> : null}
      </ul>
      {asking ? <><p className="prw-ask" id="prw-ask">{t("prw.stopTitle", { number: w.number })}</p><p className="field-hint">{t("prw.stopBody")}</p></> : null}
      <div className="prw-actions">
        {asking ? <><Btn act="keep" k="prw.cancel" cls="btn-outline" id={w.id} d={d} /><Btn act="stop-yes" k="prw.stop" cls="btn-outline danger" id={w.id} d={d} /></>
          : w.status === "watching" ? <Btn act="stop" k="prw.stop" cls="btn-outline danger" id={w.id} d={d} /> : <Btn act="dismiss" k="prw.dismiss" cls="btn-outline" id={w.id} d={d} />}
      </div>
    </li>
  );
}

/** Below the list: starting another (or why not). */
function Start({ d, ws }: { d: Dlg; ws: View[] }) {
  const t = useT();
  const [, typed] = useState(0); // (Stage 10.2c) Watch is filled once something is typed, an outline beside an empty field
  if (d.loading) return ws.length ? null : <p className="field-hint">{t("prw.loading")}</p>;
  if (d.failed) return ws.length ? null : <p className="field-hint">{t("prw.loadFailed")}</p>;
  if (d.refused) return <p className="prw-off">{requestErrorText(d.refused, "")}</p>;
  if (!d.enabled) return <><p className="prw-off">{t("prw.off")}</p><div className="prw-actions"><Btn act="extensions" k="prw.openExtensions" cls="btn-outline" d={d} /></div></>;
  if (ws.filter((w) => w.status === "watching").length >= d.maxPerSession) return <p className="field-hint prw-full">{t("prw.sessionFull", { max: d.maxPerSession })}</p>;
  return (
    <>
      {!ws.length ? <p className="field-hint prw-lede">{t("prw.lede", { max: d.maxSent, per: d.maxPerSession })}</p> : null}
      <label className="field-label" htmlFor="prw-pr">{t(ws.length ? "prw.another" : "prw.prLabel")}</label>
      <input className="input prw-input" id="prw-pr" type="text" maxLength={300} autoComplete="off" spellCheck={false} placeholder={t("prw.prPlaceholder")}
        defaultValue={field.typed} disabled={d.busy} onInput={(e) => { field.typed = e.currentTarget.value; typed((n) => n + 1); }} />
      <div className="prw-actions"><Btn act="start" k="prw.start" cls={field.typed.trim() ? "btn-primary" : "btn-outline"} d={d} /></div>
    </>
  );
}

/** The first thing to use in the dialog (the field, the action, else Close). */
function prwFocus(): void {
  const body = document.getElementById("prw-body");
  (document.getElementById("prw-pr") || body?.querySelector<HTMLElement>("button:not([disabled]), a[href]") || document.getElementById("prw-close"))?.focus();
}

export default function Body() {
  const d = useStore(prw, (s) => s.dlg);
  const all = useStore(prw, (s) => s.ws);
  const body = () => document.getElementById("prw-body");
  // (read while the old body is still in the page: did the focus sit in it before this draw)
  const had = !!body()?.contains(document.activeElement);
  useLayoutEffect(() => {
    const b = body();
    if (!b) return;
    const want = focus.next;
    focus.next = null;
    const a = document.activeElement as HTMLButtonElement | null;
    const target = want && want !== "first" ? document.querySelector<HTMLElement>(want) : null;
    if (target) target.focus();
    else if (want === "first" || (had && (!a || !b.contains(a) || a.disabled))) prwFocus();
  });
  if (!d) return null;
  const ws = d.sid === cur() ? all : [];
  return (
    <>
      {ws.length ? <ul className="prw-list">{ws.map((w) => <Row key={w.id} w={w} d={d} />)}</ul> : null}
      <Start d={d} ws={ws} />
    </>
  );
}
