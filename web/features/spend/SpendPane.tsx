// Settings > Spend (Stage 3.4h, the limits 3.4i, the teams card 6.0q; React since Stage 8.2h, the settings tab shape
// D417). Drawn inside index.html's <section id="st-spend"> with the ids, classes, data-ssp-key, ARIA and texts of the
// vanilla tab it replaces: the range (Today / 7 days / 30 days / All), the totals (tokens first, then the estimate and
// what it leaves out), a column per day (7 and 30 days), the daily limit and cache reads, the rows by Model / Session /
// Project (a session row links to it; by session the teams' totals first), the price list (its switch, its age or
// last failure, Refresh, the models without a price). Tokens are the measure; dollars are estimates ("≈$", labelled).
// Each showing of the tab loads it (not while a limit is being typed). Text only, never markup.
import { useEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { usePaneShown } from "../../core/settings.tsx";
import { useStore } from "../../core/store.ts";
import { editing, loadSpend, pickSpend, postSpendSettings, refreshPrices, setDailyLimit, setPricesOn, spendStore, TAB } from "./store.ts";

type T = ReturnType<typeof useT>;
const L = () => pageLib();
const RANGE_KEYS: Record<string, string> = { 1: "spend.range.today", 7: "spend.range.week", 30: "spend.range.month", 0: "spend.range.all" };
const GROUP_KEYS: Record<string, string> = { model: "spend.by.model", session: "spend.by.session", project: "spend.by.project" };
const fmtTok = (n: number): string => L().fmtTokens(n);

/** A local date "YYYY-MM-DD" as the language writes it (short). */
function spendDate(ymd: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd || "");
  if (!m) return ymd || "";
  const I = (globalThis as any).PiaynI18n;
  return I ? I.dateTime(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])), { month: "short", day: "numeric" }) : ymd;
}

/** A token count, compact ("1.2M"), with the full number as its tooltip. */
function Tok({ cls, n, t }: { cls: string; n: number; t: T }) {
  return <span className={cls} title={t("spend.tokensFull", { tokens: L().spendCount(n) })}>{fmtTok(n)}</span>;
}
/** The cost of a row or total: "≈$…", "—" (unknown price) or nothing; `tip`: where the price came from. */
function Cost({ row, tip, t }: { row: any; tip?: string; t: T }) {
  const c = L().spendCost(row);
  let title = tip || (c.kind === "none" ? t("spend.priceNone") : c.kind === "partial" ? t("spend.partial", { tokens: fmtTok(row.unpriced) }) : c.kind === "billed" ? t("spend.billedHint") : "");
  if (c.partBilled) title = `${title ? `${title}\n` : ""}${t("spend.billedPart", { cost: L().fmtBilled(row.billedMicro) })}`; // (Stage 4.7m)
  return <span className="ssp-cost" data-kind={c.kind} title={title || undefined}>{c.text}</span>;
}
/** The totals: tokens first (big), the four kinds, then the estimate with its label and what it leaves out. */
function Totals({ tot, t }: { tot: any; t: T }) {
  const split = (f: (n: number) => string) => t("spend.split", { input: f(tot.input), output: f(tot.output), cacheRead: f(tot.cacheRead), cacheWrite: f(tot.cacheWrite) });
  const out: ReactNode[] = [
    <p key="big" className="ssp-big"><Tok cls="ssp-big-n" n={tot.tokens} t={t} /><span className="ssp-big-unit">{t("spend.tokens")}</span></p>,
    <p key="split" className="ssp-split" title={split(L().spendCount)}>{split(fmtTok)}</p>,
  ];
  if (tot.costMicro) {
    // (Stage 4.7m, D225) all of it billed by the provider: "$… billed"; else the estimate, with the part that was billed
    const billed = L().allBilled(tot) && !tot.unpriced;
    out.push(<p key="est" className="ssp-est" title={t(billed ? "spend.billedHint" : "spend.estimateHint")}><span className="ssp-est-n">{billed ? L().fmtBilled(tot.costMicro) : L().fmtEst(tot.costMicro)}</span><span className="ssp-tag">{t(billed ? "spend.billed" : "spend.estimate")}</span></p>);
    if (!billed && tot.billedMicro) out.push(<p key="bp" className="ssp-unpriced">{t("spend.billedPart", { cost: L().fmtBilled(tot.billedMicro) })}</p>);
    if (tot.unpriced) out.push(<p key="up" className="ssp-unpriced">{t("spend.unpriced", { tokens: fmtTok(tot.unpriced) })}</p>);
  } else if (tot.tokens) out.push(<p key="no" className="ssp-unpriced">{t("spend.noEstimate")}</p>);
  return <>{out}</>;
}
/** One row: its name (a session: a link to it), marks, tokens, cost, and a bar (its share of the largest row). */
function Row({ row, by, prices, t }: { row: any; by: string; prices: any; t: T }) {
  const lab = L().spendRowLabel(row, by);
  const title = by === "model" || !lab.link ? lab.label : t("spend.openSession", { title: lab.label });
  const tip = by === "model" && !row.other && prices ? L().priceSourceText(row.key, prices.of, L().spendCost(row)) : "";
  return (
    <li className="ssp-row" data-key={row.key}>
      <div className="ssp-row-head">
        {lab.link ? <a className="ssp-name" href={`#${lab.link}`} data-ssp-key={`row-${lab.link}`} title={title}>{lab.label}</a> : <span className="ssp-name" title={title}>{lab.label}</span>}
        {lab.marks.map((m: string) => <span key={m} className="ssp-mark" data-mark={m.slice(6)}>{t(m)}</span>)}
        {lab.folded ? <span className="ssp-mark">{t("spend.folded", { count: lab.folded })}</span> : null}
        <Tok cls="ssp-tok" n={row.tokens} t={t} />
        <Cost row={row} tip={tip} t={t} />
      </div>
      <div className="ssp-bar" aria-hidden="true"><span className="ssp-fill" data-pct={String(row.pct || 0)} /></div>
    </li>
  );
}
/** (Stage 6.0q, D336) By session, the teams: each team's total (its lead and members, each once) and its rows. */
function Teams({ teams, prices, t }: { teams: any[]; prices: any; t: T }) {
  return (
    <section className="card st-card ssp-teams" aria-labelledby="ssp-teams-h">
      <h3 className="card-title" id="ssp-teams-h">{t("spend.teams")}</h3>
      <p className="field-hint">{t("spend.teamsHint")}</p>
      {teams.map((team) => {
        const name = t("spend.teamOf", { title: team.title || t("spend.untitled") });
        return (
          <div key={team.lead} className="ssp-team" data-key={team.lead}>
            <div className="ssp-row-head ssp-team-head">
              <span className="ssp-name">{name}</span>
              <span className="ssp-mark">{t("spend.teamCount", { count: team.members.length - 1 + team.more })}</span>
              <Tok cls="ssp-tok" n={team.tokens} t={t} />
              <Cost row={team} t={t} />
            </div>
            <ul className="ssp-rows ssp-team-rows" aria-label={name}>
              {team.members.map((r: any) => <Row key={r.key} row={r} by="session" prices={prices} t={t} />)}
              {team.more ? <li className="field-hint ssp-empty">{t("spend.otherRows", { count: team.more })}</li> : null}
            </ul>
          </div>
        );
      })}
    </section>
  );
}
/** A row of role="radio" buttons (`opts`: [value, i18n key]): arrows move and choose (app.js radioGroup). */
function Seg({ label, opts, chosen, k, pick, disabled, t }: { label: string; opts: [string, string][]; chosen: string; k: string; pick: (v: string) => void; disabled: boolean; t: T }) {
  const onKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
    const bs = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled);
    const i = bs.indexOf(document.activeElement as HTMLButtonElement);
    if (i < 0 || !step || e.altKey || e.ctrlKey || e.metaKey) return;
    e.preventDefault();
    const b = bs[L().stepIndex(bs.length, i, step)]!;
    b.focus();
    pick(b.dataset.v!);
  };
  return (
    <div className="seg st-seg ssp-seg" role="radiogroup" aria-label={t(label)} onKeyDown={onKey}>
      {opts.map(([v, key]) => (
        <button key={v} className="seg-btn" type="button" role="radio" data-ssp-key={`${k}-${v}`} data-v={v} aria-checked={v === chosen} tabIndex={v === chosen ? 0 : -1} disabled={disabled} onClick={() => pick(v)}>
          <span>{t(key)}</span>
        </button>
      ))}
    </div>
  );
}
/** used / limit as a bar (data-pct bucket) and its words, with what a level means (80 %: warn, reached: over). */
function LimitLines({ used, limit, k, levels, t }: { used: number; limit: number; k: string; levels: boolean; t: T }) {
  const level = L().limitState(used, limit);
  return (
    <>
      <p className="ssp-lline" title={t(k, { used: L().spendCount(used), limit: L().spendCount(limit) })} data-level={level}>{t(k, { used: fmtTok(used), limit: fmtTok(limit) })}</p>
      <div className="ssp-bar ssp-lbar" data-level={level} aria-hidden="true"><span className="ssp-fill" data-pct={String(L().pctBucket(Math.min(used, limit), limit))} /></div>
      {levels && (level === "warn" || level === "over") ? <p className="ssp-lwarn" data-level={level}>{t(level === "over" ? "spend.limit.over" : "spend.limit.warn")}</p> : null}
    </>
  );
}
function Btn({ k, label, cls, run, disabled, t }: { k: string; label: string; cls: string; run: () => void; disabled: boolean; t: T }) {
  return <button className={`btn btn-sm ${cls}`} type="button" data-ssp-key={k} disabled={disabled} onClick={run}>{t(label)}</button>;
}
/** The daily limit and whether cache reads count. */
function LimitsCard({ v, busy, draft, t }: { v: any; busy: boolean; draft: string | null; t: T }) {
  const daily = v.limits.daily, over = !!daily && v.limits.todayUsed >= daily;
  const value = draft !== null ? draft : over ? fmtTok(L().raiseLimit(daily, v.limits.todayUsed)) : "";
  const field = useRef<HTMLInputElement>(null);
  const set = () => void setDailyLimit("set", field.current?.value ?? draft ?? "");
  return (
    <section className="card st-card ssp-limits" aria-labelledby="ssp-limits-h">
      <h3 className="card-title" id="ssp-limits-h">{t("spend.daily.title")}</h3>
      <p className="field-hint">{t("spend.daily.lede")}</p>
      {daily ? <LimitLines used={v.limits.todayUsed} limit={daily} k="spend.daily.used" levels t={t} /> : <p className="field-hint ssp-lnone">{t("spend.daily.none")}</p>}
      <label className="field-label" htmlFor="ssp-daily">{t("spend.daily.field")}</label>
      <input className="input ssp-limit-input" id="ssp-daily" ref={field} type="text" inputMode="text" maxLength={24} autoComplete="off" spellCheck={false} placeholder={t("spend.limit.placeholder")} value={value} disabled={busy} data-ssp-key="ssp-daily"
        onChange={(e) => spendStore.setState({ dailyDraft: (e.target as HTMLInputElement).value })}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); set(); } }} />
      <div className="ssp-actions">
        <Btn k="daily-set" label={over ? "spend.limit.raise" : "spend.limit.set"} cls="btn-primary" run={set} disabled={busy} t={t} />
        {daily ? <Btn k="daily-none" label="spend.limit.remove" cls="btn-outline" run={() => void setDailyLimit("none", "")} disabled={busy} t={t} /> : null}
      </div>
      <p className="field-label ssp-cache-label">{t("spend.cacheReads")}</p>
      <Seg label="spend.cacheReads" opts={[["count", "spend.cacheReads.count"], ["exclude", "spend.cacheReads.exclude"]]} chosen={v.settings.cacheReads} k="cache" disabled={busy} t={t}
        pick={(x) => void postSpendSettings({ cacheReads: x }, () => t("spend.cacheReads.saved"), `cache-${x}`)} />
      <p className="field-hint">{t("spend.cacheReads.hint")}</p>
    </section>
  );
}
/** The price list: its switch, its age or last failure, Refresh, how many models it priced, the ones without a price. */
function PricesCard({ t }: { t: T }) {
  const s = useStore(spendStore, (x) => x);
  const st = s.status || (s.prices && s.prices.status) || (s.view && s.view.prices);
  const sv = L().priceStatusView(st, (ms: number) => L().relTime(ms));
  const pl = s.prices;
  return (
    <section className="card st-card ssp-prices" aria-labelledby="ssp-prices-h">
      <h3 className="card-title" id="ssp-prices-h">{t("spend.prices.title")}</h3>
      <p className="field-hint">{t("spend.prices.lede")}</p>
      {st ? <Seg label="spend.prices.title" opts={[["off", "spend.prices.switchOff"], ["on", "spend.prices.switchOn"]]} chosen={sv.on ? "on" : "off"} k="price" disabled={s.busy} t={t} pick={(x) => void setPricesOn(x === "on")} /> : null}
      {sv.lines.map((l: any, i: number) => <p key={i} className="field-hint ssp-pline">{t(l.key, l.params)}</p>)}
      <div className="ssp-actions">
        <button className="btn btn-sm btn-outline" type="button" data-ssp-key="refresh" disabled={s.busy || !sv.canRefresh} onClick={() => void refreshPrices()}>{t("spend.prices.refresh")}</button>
      </div>
      {pl && pl.counts.cliproxy ? <p className="field-hint ssp-matched">{t("spend.prices.matched", { priced: pl.counts.cliproxyPriced, total: pl.counts.cliproxy })}</p> : null}
      {pl && pl.unmatched.length ? (
        <details className="ssp-unmatched" open={s.unmatched} onToggle={(e) => spendStore.setState({ unmatched: (e.currentTarget as HTMLDetailsElement).open })}>
          <summary data-ssp-key="unmatched">{t("spend.prices.unmatched", { count: pl.unmatched.length })}</summary>
          <ul className="ssp-ids">{pl.unmatched.slice(0, 300).map((id: string) => <li key={id}>{id}</li>)}</ul>
        </details>
      ) : null}
    </section>
  );
}

export default function SpendPane() {
  const t = useT();
  const shown = usePaneShown(TAB);
  const s = useStore(spendStore, (x) => x);
  const body = useRef<HTMLDivElement>(null);
  // each showing (and a catch-up on focus): not while a limit is typed
  useEffect(() => { if (shown && !editing()) void loadSpend(true); }, [shown]);
  // after a save or a refresh: the control it names gets the focus back
  useEffect(() => {
    if (!s.focus || s.busy) return;
    const sel = s.focus === "price-checked" ? '[data-ssp-key^="price-"][aria-checked="true"]' : `[data-ssp-key="${CSS.escape(s.focus)}"]`;
    spendStore.setState({ focus: null });
    if (paneVisible()) body.current?.querySelector<HTMLElement>(sel)?.focus();
  }, [s.focus, s.busy]);
  const v = s.view;
  const spendOn = (legacy() as { spendOn?: boolean | null }).spendOn;
  let content: ReactNode;
  if (!v) content = <p className="field-hint">{t(s.failed ? "spend.loadFailed" : "spend.loading")}</p>;
  else {
    const range = v.days === 1 ? t("spend.today", { date: spendDate(v.to) }) : v.days ? t("spend.dates", { from: spendDate(v.from), to: spendDate(v.to) }) : t("spend.allSince", { date: spendDate(v.from) });
    content = (
      <>
        {spendOn === false || !v.enabled ? (
          <>
            <p className="pv-banner ssp-off">{t("spend.off")}</p>
            <button className="btn btn-sm btn-outline" type="button" data-ssp-key="ext" onClick={() => (legacy().openExtension as ((id: string) => void) | undefined)?.("spend")}>{t("spend.openExtensions")}</button>
          </>
        ) : null}
        <Seg label="spend.range" opts={L().SPEND_RANGES.map((d: number) => [String(d), RANGE_KEYS[d]])} chosen={String(s.days)} k="days" disabled={false} t={t} pick={(d) => pickSpend({ days: Number(d) })} />
        <section className="card st-card ssp-totals">
          <h3 className="card-title">{range}</h3>
          <Totals tot={v.totals} t={t} />
          {v.before ? <p className="field-hint ssp-before">{t("spend.before", { date: v.before.since ? L().fullTime(v.before.since) : "", tokens: fmtTok(v.before.tokens) })}</p> : null}
          {!v.loaded ? <p className="field-hint">{t("spend.counting")}</p> : null}
          {(v.days === 7 || v.days === 30) && v.series.length > 1 ? (
            <ol className="ssp-days" aria-label={t("spend.perDay")}>
              {v.series.map((d: any) => {
                const est = L().allBilled(d) ? L().fmtBilled(d.costMicro) : L().fmtEst(d.costMicro);
                const title = t(est ? "spend.dayCost" : "spend.day", { date: spendDate(d.date), tokens: fmtTok(d.tokens), cost: est });
                return <li key={d.date} className="ssp-day" title={title} aria-label={title}><span className="ssp-col" data-pct={String(d.pct || 0)} /></li>;
              })}
            </ol>
          ) : null}
        </section>
        <LimitsCard v={v} busy={s.busy} draft={s.dailyDraft} t={t} />
        <Seg label="spend.by" opts={L().SPEND_GROUPS.map((g: string) => [g, GROUP_KEYS[g]])} chosen={s.by} k="by" disabled={false} t={t} pick={(g) => pickSpend({ by: g })} />
        {v.by === "session" && v.teams.length ? <Teams teams={v.teams} prices={s.prices} t={t} /> : null}
        <ul className="ssp-rows" aria-label={t(GROUP_KEYS[v.by]!)}>
          {v.rows.length ? v.rows.map((r: any) => <Row key={r.key} row={r} by={v.by} prices={s.prices} t={t} />) : <li className="field-hint ssp-empty">{t("spend.empty")}</li>}
        </ul>
        <PricesCard t={t} />
      </>
    );
  }
  return (
    <div className="pv-col">
      <p className="pv-lede">{t("settings.spend.lede")}</p>
      <div id="ssp-body" className="ssp-body" ref={body}>{content}</div>
      <p id="ssp-msg" className={`pv-meta ${s.msg ? s.msg.kind : ""}`.trim()} role="status" hidden={!s.msg}>{s.msg ? s.msg.fn() : ""}</p>
    </div>
  );
}

/** The tab shows (the settings dialog on it): a focus is given back only then. */
function paneVisible(): boolean {
  const pane = typeof document !== "undefined" ? document.getElementById("st-spend") : null;
  return !pane || !pane.hidden;
}
