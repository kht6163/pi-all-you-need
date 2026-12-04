// The context panel (Stage 8.7e; was app.d/context-panel.js), a lazy chunk (./panel.ts drawPanel, at the first
// opening; the meter that opens it: ./Meter.tsx):
//   Panel (#cxp, made in #app: a modal's inert covers it): a popover under the top bar, under 900 px a bottom sheet over a
//     scrim — the total against the model's window with the two compaction thresholds, a bar of what each kind takes
//     (each with parts opens them), the biggest tool outputs (a click shows that card), the session's totals (from the
//     state: every tick) and the actions (compact, new context, instructions). The bars are SVG attributes (CSP).
// The focus stays on a control across a redraw (the same node: rows keyed by kind and call).
import { Fragment, useLayoutEffect, useRef, type KeyboardEvent, type ReactNode } from "react";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeCtxPanel, cxp, panelAct, panelJump, toggleKind } from "./panel.ts";

const lib = () => pageLib() as { ctxView: (d: unknown) => any; ctxUsage: (u: unknown) => [string, string][] };

/** A bar of `parts` ([{frac, cls}], fractions of the whole) and `marks` ([{at, kind}]) as an SVG of 1000 units. */
function Bar({ cls, parts, marks }: { cls: string; parts: { frac: number; cls: string }[]; marks?: { at: number; kind: string }[] }) {
  let x = 0;
  const rects: ReactNode[] = [];
  parts.forEach((p, i) => {
    const w = Math.max(0, Math.min(1000 - x, p.frac * 1000));
    if (w <= 0) return;
    rects.push(<rect key={i} x={x.toFixed(2)} y={0} width={w.toFixed(2)} height={10} className={p.cls} />);
    x += w;
  });
  return (
    <svg className={cls} viewBox="0 0 1000 10" preserveAspectRatio="none" aria-hidden="true">
      {rects}
      {(marks || []).map((m, i) => <rect key={`m${i}`} x={(Math.min(1, m.at) * 1000 - 3).toFixed(2)} y={0} width={6} height={10} className={`cxp-mark cxp-mark-${m.kind}`} />)}
    </svg>
  );
}

function Usage() {
  const t = useT();
  const usage = useStore(stores().session, (s) => (s.state ? s.state.usage : undefined));
  const pairs = lib().ctxUsage(usage);
  return (
    <section id="cxp-usage" className="cxp-sec cxp-usage" hidden={!pairs.length}>
      <h3>{t("cxp.usage")}</h3>
      <div className="cxp-grid">{pairs.map(([k, v]) => <div key={k}><span>{k}</span><b>{v}</b></div>)}</div>
      <p className="cxp-hint">{t("cxp.costHint")}</p>
    </section>
  );
}

const toolIcon = (name: string) => (name === "bash" ? "terminal" : name === "read" || name === "write" || name === "edit" ? "file" : "wrench");

export function Panel(): ReactNode {
  const t = useT();
  const s = useStore(cxp, (x) => x);
  const v = s.sid && s.data ? lib().ctxView(s.data) : null;
  const ref = useRef<HTMLElement>(null), seen = useRef(0);
  useLayoutEffect(() => {
    if (s.sid && seen.current !== s.n) { seen.current = s.n; ref.current?.focus({ preventScroll: true }); }
  }, [s.sid, s.n]);
  const keys = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !e.nativeEvent.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closeCtxPanel(true); }
  };
  const btn = (act: string, ic: string, key: string, cls: string) => (
    <button type="button" className={`btn btn-sm ${cls}`} data-act={act} onClick={() => panelAct(act)}><Icon name={ic} /><span>{t(key)}</span></button>
  );
  return (
    <>
      <div className="cxp-scrim" onClick={() => closeCtxPanel(true)} />
      <section ref={ref} className="cxp" id="cxp-box" role="dialog" aria-labelledby="cxp-title" tabIndex={-1} data-level={v && v.level ? v.level : undefined} onKeyDown={keys}>
        {s.sid ? (
          <>
            <header className="cxp-head">
              <h2 className="cxp-title" id="cxp-title">{t("cxp.title")}</h2>
              <span className="cxp-model">{v ? [v.model, v.windowShort].filter(Boolean).join(" · ") : ""}</span>
              <button type="button" className="icon-btn cxp-close" data-act="close" aria-label={t("cxp.close")} title={t("cxp.close")} onClick={() => panelAct("close")}><Icon name="x" /></button>
            </header>
            <div className="cxp-body">
              {!v ? <p className={s.error ? "cxp-msg cxp-error" : "cxp-msg"}>{s.error ? t("cxp.failed", { error: s.error }) : t("cxp.loading")}</p> : (
                <>
                  <div className="cxp-top">
                    <div className="cxp-big"><b>{v.total}</b><span className="cxp-of">{v.window ? t("cxp.ofWindow", { window: v.window }) : t("cxp.tokens")}</span><span className="cxp-pct">{v.pctText}</span></div>
                    <Bar cls="cxp-bar" parts={v.rows.map((r: any) => ({ frac: r.frac, cls: `cxp-c-${r.kind}` }))} marks={v.marks} />
                    {v.marks.length ? <div className="cxp-legend">{v.marks.map((m: any) => <span key={m.kind}><i className={`cxp-lg cxp-lg-${m.kind}`} />{m.text}</span>)}</div> : null}
                    <p className="cxp-est">{v.estimate}</p>
                  </div>
                  {v.warn ? <div className="cxp-warn" role="status"><Icon name="triangle-alert" /><span>{v.warn}</span></div> : null}
                  {v.rows.length ? (
                    <section className="cxp-sec">
                      <h3>{t("cxp.what")}</h3>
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
                      <h3>{t("cxp.largest")}<small>{t("cxp.largestHint")}</small></h3>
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
              )}
              <Usage />
            </div>
            <footer className="cxp-foot">
              {btn("compact", "shrink", "cxp.compact", "btn-outline")}{btn("reset", "rotate-ccw", "cxp.reset", "btn-outline")}<span className="cxp-grow" />{btn("instructions", "pencil", "cxp.instructions", "btn-ghost")}
            </footer>
          </>
        ) : null}
      </section>
    </>
  );
}

