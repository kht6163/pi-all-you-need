// The incoming sheet's inside (Stage 5.6l, D295; React since Stage 8.5i; a lazy chunk): its head, lead and the three
// groups lib incomingView makes of what it has (scheduled messages, PR watches, webhooks). Read only: each group's
// buttons go where it is changed — the schedules sheet (a line: its card focused), the PR watch dialog (the open
// session's, not a subagent's), Settings > Webhooks at the hook's card or its create form set to this session, Settings >
// Extensions at a switch that is off. A focused button keeps the focus across a redraw (its key); one that went hands it
// to the panel, never the page behind.
import { useLayoutEffect, useRef, type ReactNode } from "react";
import { i18nApi, legacy, pageLib, type ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeIncoming, inc, incGo, provided } from "./store.ts";

type Lent = { sessionName?: (id: string) => string; currentSession?: () => string; openExtension?: (id: string) => void };
const L = () => legacy() as Lent;
const lib = () => pageLib() as {
  incomingView: (o: object) => any; fullTime: (at: unknown) => string; requestErrorText: (c?: string, m?: string, p?: unknown) => string;
  prWatchStatusKey: (s: unknown) => string; prWatchChecksKey: (c: unknown) => string;
};

function Group({ kind, icon, title, children }: { kind: string; icon: string; title: string; children: ReactNode }): ReactNode {
  const t = useT();
  return (
    <section className="inc-group" data-inc={kind} aria-labelledby={`inc-h-${kind}`}>
      <h3 className="inc-group-title" id={`inc-h-${kind}`}><Icon name={icon} /><span>{t(title)}</span></h3>
      {children}
    </section>
  );
}
const Btn = ({ k, text, run, cls = "btn btn-outline btn-sm" }: { k: string; text: string; run: () => void; cls?: string }) =>
  <button type="button" className={`${cls} inc-act`} data-inc-key={k} onClick={run}>{text}</button>;
const Line = ({ text, cls = "" }: { text: string; cls?: string }) => <p className={`inc-note${cls ? ` ${cls}` : ""}`}>{text}</p>;

export default function IncomingBody(): ReactNode {
  const t = useT();
  const s = useStore(inc, (x) => x);
  const body = useRef<HTMLDivElement>(null);
  const sid = s.sid;
  const v = lib().incomingView({ state: s.state, hooks: s.hooks, switches: s.switches, sid, lang: i18nApi()?.locale() ?? "en", when: lib().fullTime });
  // (a focused button that went: the sheet keeps the focus, never the page behind)
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (s.open && (!a || a === document.body)) document.querySelector<HTMLElement>("#inc-sheet .inc-pnl")?.focus({ preventScroll: true });
  });
  const err = s.stateErr as ApiError | null;
  const stateLine = err ? <Line text={t("inc.stateFailed", { error: lib().requestErrorText(err.code, err.message, err.params) })} cls="inc-error" /> : <Line text={t("inc.loading")} />;
  const sch = v.schedules, prw = v.prw, hk = v.hooks;
  return (
    <>
      <div className="inc-head">
        <h2 className="cf-title inc-title" id="inc-title"><Icon name="log-in" /><span className="inc-title-text">{t("inc.title", { title: L().sessionName?.(sid) ?? `#${sid}` })}</span></h2>
        <button type="button" className="icon-btn inc-close" id="inc-close" aria-label={t("inc.close")} title={t("inc.close")} onClick={() => closeIncoming(true)}><Icon name="x" /></button>
      </div>
      <p className="inc-lead" id="inc-lead">{t("inc.lead")}</p>
      <div className="inc-body" id="inc-body" ref={body}>
        <Group kind="schedules" icon="clock" title="inc.sched.title">
          {!s.state ? stateLine : (
            <>
              {sch.items.length ? (
                <ul className="inc-list">
                  {sch.items.map((x: any) => (
                    <li key={x.id} className="inc-item">
                      <button type="button" className="inc-row inc-sched" data-inc-key={`sched:${x.id}`} data-paused={x.paused ? "" : undefined} onClick={() => incGo(true, () => provided("openSchedules", sid, x.id))}>
                        <span className="inc-when-line">
                          <span className="inc-when">{x.when}</span>
                          {x.paused ? <span className="inc-badge">{t("sched.paused")}</span> : null}
                          {x.skipped ? <span className="inc-badge inc-warn">{t("inc.sched.skipped")}</span> : null}
                        </span>
                        <span className="inc-text">{x.text}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : <Line text={t("inc.sched.none")} />}
              {sch.items.length && sch.more ? <Line text={t("inc.sched.more", { count: sch.more })} /> : null}
              <div className="inc-acts"><Btn k="sched-open" text={t(sch.items.length ? "inc.sched.open" : "inc.sched.add")} run={() => incGo(true, () => provided("openSchedules", sid))} /></div>
            </>
          )}
        </Group>
        <Group kind="prw" icon="git-pull-request" title="inc.prw.title">
          {!s.state ? stateLine : prw.mode === "sub" ? <Line text={t("inc.prw.sub")} /> : (
            <>
              {prw.items.length ? (
                <ul className="inc-list">
                  {prw.items.map((w: any, i: number) => (
                    <li key={`${w.host ?? ""}/${w.repo}#${w.number}:${i}`} className="inc-item inc-prw" data-status={w.status}>
                      <span className="inc-name">{t("prw.pr", { number: w.number, repo: w.host ? `${w.host}/${w.repo}` : w.repo })}</span>
                      <span className="inc-meta">{[t(lib().prWatchStatusKey(w.status)), ...(w.status === "watching" ? [t(lib().prWatchChecksKey(w.checks))] : [])].join(" · ")}</span>
                    </li>
                  ))}
                </ul>
              ) : null}
              {prw.mode === "wait" ? <Line text={t("inc.loading")} />
                : prw.mode === "off" ? (
                  <>
                    <Line text={t("inc.prw.off")} />
                    <div className="inc-acts"><Btn k="prw-ext" text={t("inc.openExtensions")} run={() => incGo(false, () => L().openExtension?.("pr-watch"))} /></div>
                  </>
                ) : (
                  <>
                    {!prw.items.length ? <Line text={t("inc.prw.none")} /> : null}
                    {/* (the dialog is the open session's: another session's watches are changed from it) */}
                    {sid === L().currentSession?.()
                      ? <div className="inc-acts"><Btn k="prw-open" text={t(prw.items.length ? "inc.prw.manage" : "prw.menu")} run={() => incGo(true, () => provided("openPrWatch"))} /></div>
                      : <Line text={t("inc.prw.elsewhere")} />}
                  </>
                )}
            </>
          )}
        </Group>
        <Group kind="hooks" icon="link" title="inc.hooks.title">
          {hk.mode === "loading" ? <Line text={t("inc.loading")} /> : hk.mode === "failed" ? <Line text={t("inc.hooks.failed")} cls="inc-error" /> : (
            <>
              {hk.items.length ? (
                <ul className="inc-list">
                  {hk.items.map((h: any) => (
                    <li key={h.id} className="inc-item inc-hook" data-hook={h.id}>
                      <span className="inc-hook-text"><span className="inc-name">{h.name}</span><span className="inc-meta">{h.meta}</span></span>
                      <Btn k={`hook:${h.id}`} text={t("inc.hooks.show")} run={() => incGo(false, () => provided("openWebhook", h.id))} />
                    </li>
                  ))}
                </ul>
              ) : <Line text={t("inc.hooks.none")} />}
              {hk.mode === "off" ? <Line text={t("inc.hooks.off")} /> : null}
              {hk.mode === "off" || !hk.items.length ? (
                <div className="inc-acts">
                  {hk.mode === "off" ? <Btn k="hooks-ext" text={t("inc.openExtensions")} run={() => incGo(false, () => L().openExtension?.("webhooks"))} /> : null}
                  {!hk.items.length ? <Btn k="hooks-new" text={t("inc.hooks.make")} run={() => incGo(false, () => provided("openWebhookNew", sid))} /> : null}
                </div>
              ) : null}
            </>
          )}
        </Group>
      </div>
    </>
  );
}
