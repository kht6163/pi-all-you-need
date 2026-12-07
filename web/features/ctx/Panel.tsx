// What fills the context (Stage 8.7e; was app.d/context-panel.js), a lazy chunk (./panel.ts drawPanel). Since Stage
// 10.4k (D501) drawn in the session overview (web/features/overview Body.tsx), not a panel of its own:
//   Panel (#ov-cx, right under the overview's context row): the total against the model's window, the bar with the two
//     compaction thresholds, its legend and estimate, the warning, what each kind takes (each with parts opens them),
//     the biggest tool outputs (a click shows that card). Its actions are the row's (Summarize, New context); the
//     instructions are the settings group's row.
//   Usage (#cxp-usage, right under the overview's usage row): the session's totals (from the state: every tick) — the
//     cost is that row's own word, not here again.
// The bars are SVG attributes (CSP). The focus stays on a control across a redraw (the same node: rows keyed by kind).
import { Fragment, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { cxp, panelJump, toggleKind } from "./panel.ts";
import { ctxUsage, ctxView } from "../../lib/context-panel.ts";


/** A bar of `parts` ([{frac, cls}], fractions of the whole) and `marks` ([{at, kind}]) as an SVG of 1000 units. */
function Bar({ cls, parts, marks }: { cls: string; parts: { frac: number; cls: string }[]; marks?: { at: number; kind: string }[] }) {
  let x = 0;
  const rects: ReactNode[] = [];
  parts.forEach((p, i) => {
    const w = Math.max(0, Math.min(1000 - x, p.frac * 1000));
    if (w <= 0) return;
    // (Stage 10.4y) a hairline (2 of 1000) between two kinds: their greys part
    const gap = x + w < 1000 && parts.length > 1 && w > 4 ? 2 : 0;
    rects.push(<rect key={i} x={x.toFixed(2)} y={0} width={(w - gap).toFixed(2)} height={10} className={p.cls} />);
    x += w;
  });
  return (
    <svg className={cls} viewBox="0 0 1000 10" preserveAspectRatio="none" aria-hidden="true">
      {rects}
      {(marks || []).map((m, i) => <rect key={`m${i}`} x={(Math.min(1, m.at) * 1000 - 3).toFixed(2)} y={0} width={6} height={10} className={`cxp-mark cxp-mark-${m.kind}`} />)}
    </svg>
  );
}

/** The session's totals (input, output, cache, hit — the cost is the usage row's word). */
export function Usage(): ReactNode {
  const t = useT();
  const usage = useStore(stores().session, (s) => (s.state ? s.state.usage : undefined));
  const cost = [t("cxp.u.cost"), t("cxp.u.billed")];
  const pairs = ctxUsage(usage), shown = pairs.filter(([k]) => !cost.includes(k));
  return (
    <section id="cxp-usage" className="cxp-usage" aria-label={t("cxp.usage")} hidden={!pairs.length}>
      <div className="cxp-grid">{shown.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
      {shown.length < pairs.length ? <p className="cxp-hint">{t("cxp.costHint")}</p> : null}
    </section>
  );
}

const toolIcon = (name: string) => (name === "bash" ? "terminal" : name === "read" || name === "write" || name === "edit" ? "file" : "wrench");

export function Panel(): ReactNode {
  const t = useT();
  const s = useStore(cxp, (x) => x);
  const v = s.sid && s.data ? ctxView(s.data) : null;
  return (
    <div className="cxp" id="ov-cx" aria-label={t("cxp.title")} role="group" data-level={v && v.level ? v.level : undefined}>
      {!v || s.error ? <p className={s.error ? "cxp-msg cxp-error" : "cxp-msg"}>{s.error ? t("cxp.failed", { error: s.error }) : t("cxp.loading")}</p> : null}
      {v ? (
        <>
          <div className="cxp-top">
            <div className="cxp-big"><b className="cxp-total">{v.total}</b><span className="cxp-of">{v.window ? t("cxp.ofWindow", { window: v.window }) : t("cxp.tokens")}</span>
              <span className="cxp-model">{[v.model, s.data.speed === "ultrafast" ? "Ultra Fast" : s.data.speed === "fast" ? "Fast" : "", v.windowShort].filter(Boolean).join(" · ")}</span></div>
            <Bar cls="cxp-bar" parts={v.rows.map((r: any) => ({ frac: r.frac, cls: `cxp-c-${r.kind}` }))} marks={v.marks} />
            {v.marks.length ? <div className="cxp-legend">{v.marks.map((m: any) => <span key={m.kind}><i className={`cxp-lg cxp-lg-${m.kind}`} />{m.text}</span>)}</div> : null}
            <p className="cxp-est">{v.estimate}</p>
          </div>
          {v.warn ? <div className="cxp-warn" role="status"><Icon name="triangle-alert" /><span>{v.warn}</span></div> : null}
          {v.rows.length ? (
            <section className="cxp-sec">
              <h5>{t("cxp.what")}</h5>
              <div className="cxp-rows">
                {v.rows.map((r: any) => {
                  const has = r.sub.length > 0, open = has && s.open.includes(r.kind);
                  const inner = <><Icon name="chevron" cls="cxp-chev" /><span className={`cxp-sw cxp-c-${r.kind}`} /><span className="cxp-name">{r.label}{r.note ? <small>{r.note}</small> : null}</span><span className="cxp-tok">{r.tokens}</span><span className="cxp-share">{r.share}</span></>;
                  // (a kind without parts is a plain line, not a button)
                  return (
                    <Fragment key={r.kind}>
                      {has ? <button type="button" className="cxp-row" data-kind={r.kind} aria-expanded={open ? "true" : "false"} onClick={() => toggleKind(r.kind)}>{inner}</button> : <div className="cxp-row cxp-flat">{inner}</div>}
                      {open ? <div className="cxp-sub">{r.sub.map((x: any, i: number) => <div key={i} className="cxp-subrow"><span className="cxp-name">{x.label}</span><span className="cxp-tok">{x.tokens}</span></div>)}</div> : null}
                    </Fragment>
                  );
                })}
              </div>
            </section>
          ) : null}
          {v.largest.length ? (
            <section className="cxp-sec cxp-largest">
              <h5>{t("cxp.largest")}<small>{t("cxp.largestHint")}</small></h5>
              <div className="cxp-rows">
                {v.largest.map((x: any, i: number) => {
                  const what = x.label ? `${x.name} ${x.label}` : x.name;
                  const inner = <><Icon name={toolIcon(x.name)} /><span className="cxp-name">{what}</span><Bar cls="cxp-mini" parts={[{ frac: x.frac, cls: "cxp-c-results" }]} /><span className="cxp-tok">{x.tokens}</span><Icon name="arrow-down" cls="cxp-go" /></>;
                  return x.entryId !== null
                    ? <button key={x.callId || i} type="button" className="cxp-row cxp-item" title={what} data-eid={String(x.entryId)} data-call={x.callId} onClick={() => panelJump(Number(x.entryId), x.callId)}>{inner}</button>
                    : <div key={x.callId || i} className="cxp-row cxp-item" title={what}>{inner}</div>;
                })}
              </div>
            </section>
          ) : null}
        </>
      ) : null}
    </div>
  );
}
