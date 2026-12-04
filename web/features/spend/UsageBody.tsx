// The Usage dialog's inside (Stage 3.4h–3.4i; React since Stage 8.7f, was app.d/spend.js renderSpendDialog; a lazy
// chunk): the session's name, the off banner (the switch off) with its way to Settings > Extensions, the totals (its
// subagents' folded in), its own and its subagents' share, the token limit (its own: Set / Raise / No limit; the one of
// the session it works for, with a way to that session's dialog; today's), the rows per model, its subagents, and "All
// usage" (Settings > Spend). The rows and totals are Settings > Spend's (./parts.tsx).
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { openExtension } from "../extensions/shared.ts";
import { Btn, fmtTok, LimitField, LimitLines, Row, Tok, Totals, type T } from "./parts.tsx";
import { spendStore, usage, type Dlg } from "./store.ts";
import { closeSpendDialog, focus, openSpendDialog, openSpendTab, setSessionLimit } from "./usage.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import { raiseLimit } from "../../lib/spend.ts";

/** The session's name as the list shows it ("#<id>" when it is not listed). */
function sessionName(sid: string): string {
  const s = stores().list.getState().sessions.find((x) => x.id === sid);
  return s ? sessionTitle(s.title) : `#${sid}`;
}

/** The limit: the session's own (Set / Raise / No limit), the session it works for, today's. */
function LimitSection({ d, t }: { d: Dlg; t: T }) {
  const v = d.view, own = v.limit, over = !!own && v.limitUsed >= own;
  const ls = v.limits.session;
  const value = d.draft !== null ? d.draft : over ? fmtTok(raiseLimit(own, v.limitUsed)) : "";
  return (
    <section className="spd-limit">
      <h3 className="spd-h">{t("spend.limit.title")}</h3>
      <p className="field-hint">{t("spend.limit.lede")}</p>
      {own ? <LimitLines used={v.limitUsed} limit={own} k="spend.limit.used" levels t={t} /> : <p className="field-hint ssp-lnone">{t("spend.limit.none")}</p>}
      {ls && ls.of && ls.of !== d.sid ? (
        // its limit is raised there (this dialog's field sets this session's own): that session's Usage, in place of this one
        <>
          <LimitLines used={ls.used} limit={ls.limit} k="spend.limit.parent" levels={false} t={t} />
          <div className="ssp-actions spd-lactions"><Btn k="dlg-parent" label="spend.limit.openParent" cls="btn-outline" run={() => openSpendDialog(ls.of)} disabled={false} t={t} /></div>
        </>
      ) : null}
      {v.limits.daily ? <LimitLines used={v.limits.daily.used} limit={v.limits.daily.limit} k="spend.limit.daily" levels={false} t={t} /> : null}
      <LimitField id="spd-limit" label="spend.limit.field" value={value} disabled={d.busy} t={t} onInput={(x) => { const now = usage.getState().dlg; if (now && now.n === d.n) usage.setState({ dlg: { ...now, draft: x } }); }} onEnter={() => void setSessionLimit("set")} />
      <div className="ssp-actions spd-lactions">
        <Btn k="dlg-set" label={over ? "spend.limit.raise" : "spend.limit.set"} cls="btn-primary" run={() => void setSessionLimit("set")} disabled={d.busy} t={t} />
        {own ? <Btn k="dlg-none" label="spend.limit.remove" cls="btn-outline" run={() => void setSessionLimit("none")} disabled={d.busy} t={t} /> : null}
      </div>
      <p className={`pv-meta spd-lmsg ${d.msg ? d.msg.kind : ""}`.trim()} role="status" hidden={!d.msg}>{d.msg ? d.msg.fn() : ""}</p>
    </section>
  );
}

export default function UsageBody() {
  const t = useT();
  const d = useStore(usage, (x) => x.dlg);
  const on = useStore(usage, (x) => x.on);
  const prices = useStore(spendStore, (x) => x.prices); // (Settings > Spend's price list: a model's price source; null before the tab loaded it)
  // after a draw: Close when it opened, the limit's field (else Close) after a Set or No limit, the field after a bad value
  useLayoutEffect(() => {
    const want = focus.next;
    if (!want || !d || d.busy) return;
    focus.next = null;
    const n = want === "limit" ? document.getElementById("spd-limit") || document.getElementById("spd-close") : document.getElementById(want);
    n?.focus();
  });
  if (!d) return null;
  const v = d.view;
  return (
    <>
      <p className="spd-session">{sessionName(d.sid)}</p>
      {!v ? <p className="field-hint">{t(d.failed ? "spend.loadFailed" : "spend.loading")}</p> : (
        <>
          {on === false || !v.enabled ? (
            <>
              <p className="pv-banner ssp-off">{t("spend.offSession")}</p>
              <button className="btn btn-sm btn-outline" type="button" data-ssp-key="dlg-ext" onClick={() => { closeSpendDialog(false); openExtension("spend"); }}>{t("spend.openExtensions")}</button>
            </>
          ) : null}
          <Totals tot={{ ...v.totals, tokens: v.used }} t={t} />
          {v.own !== v.used ? <p className="field-hint">{t("spend.ownAndSub", { own: fmtTok(v.own), sub: fmtTok(v.used - v.own) })}</p> : null}
          <LimitSection d={d} t={t} />
          {v.models.length ? (
            <>
              <h3 className="spd-h">{t("spend.by.model")}</h3>
              <ul className="ssp-rows">{v.models.map((r: any) => <Row key={r.key} row={r} by="model" prices={prices} t={t} />)}</ul>
            </>
          ) : <p className="field-hint">{t("spend.sessionEmpty")}</p>}
          {v.children.length ? (
            <>
              <h3 className="spd-h">{t("spend.subagents")}</h3>
              <ul className="spd-kids">
                {v.children.map((c: any) => (
                  <li key={c.id} className="spd-kid">
                    <span className="ssp-name">{c.name || `#${c.id}`}</span>
                    {c.deleted ? <span className="ssp-mark" data-mark="deleted">{t("spend.deleted")}</span> : null}
                    <Tok cls="ssp-tok" n={c.tokens} t={t} />
                  </li>
                ))}
              </ul>
              {v.more ? <p className="field-hint">{t("spend.moreChildren", { count: v.more })}</p> : null}
            </>
          ) : null}
          <p className="field-hint spd-hint">{t("spend.lifetime")}</p>
        </>
      )}
      <div className="ssp-actions"><button className="btn btn-sm btn-outline" type="button" data-ssp-key="dlg-tab" onClick={openSpendTab}>{t("spend.openTab")}</button></div>
    </>
  );
}
