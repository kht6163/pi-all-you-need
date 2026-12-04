// What Settings > Spend and the Usage dialog both draw (Stage 3.4h–3.4i; one copy since Stage 8.7f, was SpendPane.tsx's
// and app.d/spend.js's): a token count, a cost, the totals block, a row, a limit's bar and words, a small button. Tokens
// are the measure; dollars are estimates ("≈$", labelled) shown only where the cost is known ("—": an unknown price).
// Text only, never markup.
import type { ReactNode, Ref } from "react";
import type { useT } from "../../core/i18n.ts";
import { fmtTokens } from "../../lib/core-models.ts";
import { allBilled, fmtBilled, fmtEst, limitState, pctBucket, priceSourceText, spendCost, spendCount, spendRowLabel } from "../../lib/spend.ts";

export type T = ReturnType<typeof useT>;
export const fmtTok = (n: number): string => fmtTokens(n);

/** A token count, compact ("1.2M"), with the full number as its tooltip. */
export function Tok({ cls, n, t }: { cls: string; n: number; t: T }) {
  return <span className={cls} title={t("spend.tokensFull", { tokens: spendCount(n) })}>{fmtTok(n)}</span>;
}
/** The cost of a row or total: "≈$…", "—" (unknown price) or nothing; `tip`: where the price came from. */
export function Cost({ row, tip, t }: { row: any; tip?: string; t: T }) {
  const c = spendCost(row);
  let title = tip || (c.kind === "none" ? t("spend.priceNone") : c.kind === "partial" ? t("spend.partial", { tokens: fmtTok(row.unpriced) }) : c.kind === "billed" ? t("spend.billedHint") : "");
  if (c.partBilled) title = `${title ? `${title}\n` : ""}${t("spend.billedPart", { cost: fmtBilled(row.billedMicro) })}`; // (Stage 4.7m)
  return <span className="ssp-cost" data-kind={c.kind} title={title || undefined}>{c.text}</span>;
}
/** The totals: tokens first (big), the four kinds, then the estimate with its label and what it leaves out. */
export function Totals({ tot, t }: { tot: any; t: T }) {
  const split = (f: (n: number) => string) => t("spend.split", { input: f(tot.input), output: f(tot.output), cacheRead: f(tot.cacheRead), cacheWrite: f(tot.cacheWrite) });
  const out: ReactNode[] = [
    <p key="big" className="ssp-big"><Tok cls="ssp-big-n" n={tot.tokens} t={t} /><span className="ssp-big-unit">{t("spend.tokens")}</span></p>,
    <p key="split" className="ssp-split" title={split(spendCount)}>{split(fmtTok)}</p>,
  ];
  if (tot.costMicro) {
    // (Stage 4.7m, D225) all of it billed by the provider: "$… billed"; else the estimate, with the part that was billed
    const billed = allBilled(tot) && !tot.unpriced;
    out.push(<p key="est" className="ssp-est" title={t(billed ? "spend.billedHint" : "spend.estimateHint")}><span className="ssp-est-n">{billed ? fmtBilled(tot.costMicro) : fmtEst(tot.costMicro)}</span><span className="ssp-tag">{t(billed ? "spend.billed" : "spend.estimate")}</span></p>);
    if (!billed && tot.billedMicro) out.push(<p key="bp" className="ssp-unpriced">{t("spend.billedPart", { cost: fmtBilled(tot.billedMicro) })}</p>);
    if (tot.unpriced) out.push(<p key="up" className="ssp-unpriced">{t("spend.unpriced", { tokens: fmtTok(tot.unpriced) })}</p>);
  } else if (tot.tokens) out.push(<p key="no" className="ssp-unpriced">{t("spend.noEstimate")}</p>);
  return <>{out}</>;
}
/** One row: its name (a session: a link to it), marks, tokens, cost, and a bar (its share of the largest row). `prices`: the tab's price list (a model's price source as its cost's tooltip). */
export function Row({ row, by, prices, t }: { row: any; by: string; prices: any; t: T }) {
  const lab = spendRowLabel(row, by);
  const title = by === "model" || !lab.link ? lab.label : t("spend.openSession", { title: lab.label });
  const tip = by === "model" && !row.other && prices ? priceSourceText(row.key, prices.of, spendCost(row)) : "";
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
/** used / limit as a bar (data-pct bucket) and its words, with what a level means (80 %: warn, reached: over). */
export function LimitLines({ used, limit, k, levels, t }: { used: number; limit: number; k: string; levels: boolean; t: T }) {
  const level = limitState(used, limit);
  return (
    <>
      <p className="ssp-lline" title={t(k, { used: spendCount(used), limit: spendCount(limit) })} data-level={level}>{t(k, { used: fmtTok(used), limit: fmtTok(limit) })}</p>
      <div className="ssp-bar ssp-lbar" data-level={level} aria-hidden="true"><span className="ssp-fill" data-pct={String(pctBucket(Math.min(used, limit), limit))} /></div>
      {levels && (level === "warn" || level === "over") ? <p className="ssp-lwarn" data-level={level}>{t(level === "over" ? "spend.limit.over" : "spend.limit.warn")}</p> : null}
    </>
  );
}
export function Btn({ k, label, cls, run, disabled, t }: { k: string; label: string; cls: string; run: () => void; disabled: boolean; t: T }) {
  return <button className={`btn btn-sm ${cls}`} type="button" data-ssp-key={k} disabled={disabled} onClick={run}>{t(label)}</button>;
}
/** A limit field (the tab's daily one, the dialog's session one): its draft kept by the caller, Enter sets it (not while an IME composes). */
export function LimitField({ id, label, value, disabled, onInput, onEnter, field, t }: { id: string; label: string; value: string; disabled: boolean; onInput: (v: string) => void; onEnter: () => void; field?: Ref<HTMLInputElement>; t: T }) {
  return (
    <>
      <label className="field-label" htmlFor={id}>{t(label)}</label>
      <input className="input ssp-limit-input" id={id} ref={field} type="text" inputMode="text" maxLength={24} autoComplete="off" spellCheck={false} placeholder={t("spend.limit.placeholder")} value={value} disabled={disabled} data-ssp-key={id}
        onChange={(e) => onInput((e.target as HTMLInputElement).value)}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); onEnter(); } }} />
    </>
  );
}
