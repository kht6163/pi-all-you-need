// Antigravity's run view (Stage 9.5m, D451; design .wt/notes/9.5/design-agy.md §6.2; after pi-pocket's (MIT) 0.32.0
// run-view.js, #480): the lazy chunk ./open.ts fetches. A sheet (#agy-run, layer "agy-run") with the run's head (its id,
// how it stands, model · agent · mode, the conversation, its tokens, Stop while it runs, Raw), the task it was given,
// its steps (the agent's words, its model calls' thinking tokens, tool calls with what they acted on, their arguments,
// output and exit code folded, the plan, subagents, notices), the last report (agy-report) and the result, the steers
// it was sent and, while it runs, a field to steer it (9.5k's route; or why it cannot take one). Every server string
// goes in as text.
import { useLayoutEffect, useRef, useState } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { bgBadge } from "../../lib/background.ts";
import { closeRun, runLive, showEarlier, steerRun, stopRun, toggleRaw, view, type Step, type Usage } from "./store.ts";

export { closeRun, onOutput, onReopen, openRun } from "./store.ts";

type T = (k: string, p?: Record<string, unknown>) => string;
const n = (x: number | undefined) => (x ?? 0).toLocaleString();
const tokens = (t: T, u: Usage | undefined) => (u ? t("agy.run.tokens", { input: n(u.input), output: n(u.output), thinking: n(u.thinking), cache: n(u.cacheRead) }) : "");
const MAX_STEER = 4000;
/** Why a run cannot be steered (the server's AgySteerWhy) that has its own line. */
const STEER_WHY = new Set(["not_worker", "no_worker", "no_conversation", "off"]);

function StepRow({ s }: { s: Step }) {
  const t = useT();
  const head = (label: string, more?: string) => (
    <div className="agy-step-head"><span className="agy-step-kind">{label}</span>{more ? <code className="agy-step-detail">{more}</code> : null}
      {s.state === "ACTIVE" ? <span className="badge badge-warning">{t("agy.run.active")}</span> : s.state === "ERROR" ? <span className="badge badge-danger">{t("agy.run.error")}</span> : s.state === "STOPPED" ? <span className="badge badge-muted">{t("agy.run.stoppedStep")}</span> : null}
      {s.exit !== undefined ? <span className={`badge ${s.exit === 0 ? "badge-muted" : "badge-danger"}`}>{t("agy.run.exit", { code: s.exit })}</span> : null}
    </div>
  );
  if (s.kind === "text") return (
    <li className="agy-step" data-kind="text" data-state={s.state}>
      {s.text ? <div className="agy-step-text">{s.text}</div> : null}
      {s.thinking ? <div className="agy-step-note">{t("agy.run.thinking", { count: s.thinking })}</div> : null}
    </li>
  );
  if (s.kind === "tool") return (
    <li className="agy-step" data-kind="tool" data-state={s.state}>
      <details className="agy-tool">
        <summary className="agy-tool-sum">{head(s.name ?? "tool", s.detail)}</summary>
        {s.args ? <><div className="agy-step-note">{t("agy.run.args")}</div><pre className="term agy-pre">{JSON.stringify(s.args, null, 2)}</pre></> : null}
        {s.output !== undefined ? <><div className="agy-step-note">{t("agy.run.output")}</div><pre className="term agy-pre">{s.output}</pre></> : null}
        {s.error ? <p className="agy-step-error">{s.error}</p> : null}
      </details>
    </li>
  );
  if (s.kind === "plan") return (
    <li className="agy-step" data-kind="plan" data-state={s.state}>
      {head(t("agy.run.plan"))}
      <ul className="agy-plan">{(s.plan ?? []).map((p, i) => <li key={i} className="agy-plan-item" data-status={p.status}><span className="agy-plan-status">{p.status}</span> {p.title}</li>)}</ul>
    </li>
  );
  if (s.kind === "subagent") return (
    <li className="agy-step" data-kind="subagent" data-state={s.state}>
      {head(t("agy.run.subagent"), s.detail)}
      {(s.agents ?? []).map((a, i) => a.prompt ? <pre key={i} className="agy-pre">{a.prompt}</pre> : null)}
    </li>
  );
  const label = s.kind === "user" ? t(s.opening ? "agy.run.taskStep" : "agy.run.user") : s.kind === "notice" ? t("agy.run.notice") : s.kind === "checkpoint" ? t("agy.run.checkpoint") : t("agy.run.system");
  return (
    <li className="agy-step" data-kind={s.kind} data-state={s.state}>
      {head(label)}
      {s.text ? <div className="agy-step-note">{s.text}</div> : null}
    </li>
  );
}

function Report({ report }: { report: Record<string, unknown> }) {
  const t = useT();
  return (
    <section className="agy-report" aria-label={t("agy.run.report")}>
      <h3 className="agy-sub">{t("agy.run.report")}</h3>
      <dl className="agy-report-list">{Object.entries(report).slice(0, 40).map(([k, v]) => <div key={k} className="agy-report-row"><dt className="agy-report-key">{k}</dt><dd className="agy-report-val">{typeof v === "string" ? v : JSON.stringify(v)}</dd></div>)}</dl>
    </section>
  );
}

function SteerBox() {
  const t = useT();
  const v = useStore(view, (x) => x);
  const [text, setText] = useState("");
  if (!v.steer?.route) return null;
  const sent = v.steers.length ? (
    <ul className="agy-steers" aria-label={t("agy.run.steers")}>
      {v.steers.map((x, i) => <li key={i} className="agy-steers-item" data-delivered={x.delivered ? "1" : undefined}><span className="agy-step-note">{t(x.from === "owner" ? "agy.run.steerYou" : "agy.run.steerAgent")} · {t(x.delivered ? "agy.run.steerDelivered" : "agy.run.steerQueued")}</span> {x.message}</li>)}
    </ul>
  ) : null;
  if (!runLive(v.run)) return sent;
  const why = v.steer.reason && STEER_WHY.has(v.steer.reason) ? `agy.run.steerWhy.${v.steer.reason}` : "agy.run.steerOff";
  if (!v.steer.can) return <>{sent}<p className="agy-steer-off">{t(why)}</p></>;
  return (
    <>{sent}<form className="agy-steer" onSubmit={(e) => { e.preventDefault(); void steerRun(text).then((ok) => { if (ok) setText(""); }); }}>
      <label className="agy-sub" htmlFor="agy-steer-text">{t("agy.run.steer")}</label>
      <textarea id="agy-steer-text" className="input agy-steer-text" rows={2} maxLength={MAX_STEER} value={text} onChange={(e) => setText(e.target.value)} />
      <button className="btn btn-sm" type="submit" disabled={!text.trim()}>{t("agy.run.steerSend")}</button>
    </form></>
  );
}

function Body() {
  const t = useT();
  const v = useStore(view, (x) => x);
  const list = useRef<HTMLOListElement>(null);
  const stop = useRef<HTMLButtonElement>(null);
  const follow = useRef(true);
  useLayoutEffect(() => { const l = list.current; if (l && follow.current) l.scrollTop = l.scrollHeight; }, [v.steps]);
  const r = v.run, m = v.meta, going = runLive(r);
  // Close takes the focus when a run opens, and when Stop, which had it, goes (Esc and Tab stay with the sheet)
  useLayoutEffect(() => { document.getElementById("agy-run-close")?.focus(); }, [v.sid, v.id]);
  useLayoutEffect(() => {
    const a = document.activeElement;
    if (!going && (a === stop.current || a === document.body || !a)) document.getElementById("agy-run-close")?.focus();
  }, [going]);
  const badge = r ? (r.status === "gone" ? { key: "agy.run.gone", params: {}, tone: "muted" } : bgBadge(r)) : null;
  const tone = badge ? (badge.tone === "done" || badge.tone === "muted" ? "muted" : badge.tone === "error" ? "danger" : "warning") : "muted";
  const facts = [m?.model ?? r?.model, m?.agent ?? r?.agent, m?.mode ?? r?.mode].filter(Boolean).join(" · ");
  return (
    <>
      <div className="agy-run-head">
        <h2 id="agy-run-title" className="cf-title agy-run-title"><Icon name="terminal" /><span className="agy-run-title-text">{t("agy.run.title", { id: v.id ?? "" })}</span></h2>
        {badge ? <span className={`badge badge-${tone}`}>{t(badge.key, badge.params)}</span> : null}
        <button ref={stop} className="btn btn-outline btn-sm agy-run-stop" type="button" hidden={!going} onClick={() => void stopRun(stop.current)}><Icon name="square" /><span>{t("agy.run.stop")}</span></button>
        <button className="btn btn-outline btn-sm agy-run-raw" type="button" aria-pressed={v.raw !== null ? "true" : "false"} onClick={() => void toggleRaw()}><span>{t("agy.run.raw")}</span></button>
        <button id="agy-run-close" className="icon-btn" type="button" aria-label={t("agy.run.close")} title={t("agy.run.close")} onClick={() => closeRun(true)}><Icon name="x" /></button>
      </div>
      <p className="agy-run-meta">
        {facts ? <span>{facts}</span> : null}
        {m?.conversationId ? <span title={m.conversationId}>{t("agy.run.conversation", { id: m.conversationId.slice(0, 8) })}</span> : null}
        {m?.usage?.total || m?.usage?.input ? <span>{tokens(t, m.usage)}</span> : null}
        {v.summary ? <span>{v.summary}</span> : null}
      </p>
      {v.brief ? <details className="agy-run-brief"><summary className="agy-run-brief-sum">{t("agy.run.task")}</summary><pre className="agy-pre">{v.brief}</pre></details> : null}
      {v.raw !== null ? <pre className="term agy-pre agy-run-rawtext">{v.raw}</pre> : (
        <ol ref={list} className="agy-run-steps" aria-label={t("agy.run.steps")} onScroll={(e) => { const l = e.currentTarget; follow.current = l.scrollTop + l.clientHeight >= l.scrollHeight - 24; }}>
          {v.gone ? <li className="agy-step-note">{t("agy.run.goneStart")}</li> : null}
          {v.earlier ? <li><button className="btn btn-outline btn-sm agy-run-earlier" type="button" onClick={showEarlier}>{t("agy.run.earlier", { count: v.earlier })}</button></li> : null}
          {!v.loaded ? <li className="agy-step-note">{t("agy.run.loading")}</li> : !v.steps.length ? <li className="agy-step-note">{t("agy.run.noSteps")}</li> : null}
          {v.steps.map((s) => <StepRow key={s.key} s={s} />)}
        </ol>
      )}
      {m?.report ? <Report report={m.report} /> : null}
      {m?.result ? (
        <p className="agy-run-result" data-status={m.result.status}>
          {t("agy.run.result", { status: m.result.status ?? "?", turns: m.result.turns ?? 0 })}{m.result.error ? ` · ${m.result.error}` : ""}
        </p>
      ) : null}
      <SteerBox />
      <p className="agy-run-msg" role="status">{v.msg}</p>
    </>
  );
}

export function AgyRunSheet() {
  const s = useStore(view, (x) => x);
  return (
    <Sheet id="agy-run" box="agy-run-box" panel="agy-run-pnl" title="agy-run-title" layer="agy-run" state={s}
      onBack={() => closeRun(true)} onBackdrop={() => closeRun(true)} onEscape={() => closeRun(true)}>
      <Body />
    </Sheet>
  );
}
