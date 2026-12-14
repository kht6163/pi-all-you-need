// A person's Work map feedback in the log (Stage 12.2g, D623 — the page's side; design 12.2 §4.1, §4.3), the row view of
// log item "feedback" (src/transcript.ts, entry kind piayn.feedback; ./index.ts registers it, this file a lazy chunk).
// Two forms: in the session that got it, the person's words with the step they are about ("User feedback · do <title>",
// from the main session — a link — when it came from there, "redo" when it reopened the step); in the session it was
// sent from, when another session got it, a display-only card "User feedback → do (worker)" with a link to that
// session. Both say where it is: sent → taken → answered (or failed, stopped, withdrawn), read from the FeedbackDoc's
// session (GET /api/sessions/<it>/feedback: the sender's — this session, or the one it came from), asked again when
// the open session's feedback counts change. (Stage 12.3e) In the session that got it, open: asked again when its
// state's `feedbackGot` (its mirror of the sender's items: states and times) changes, and drawn over the list with
// that mirror's entry — it follows while the receiver is open, and keeps its last step when the sender is gone (its GET
// fails). Text only (masked by the server).
import { useEffect, useState } from "react";
import { api } from "../../core/api.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { TimeNode } from "../../ui/pip-rows.tsx";
import { fmtClock } from "../../lib/core-sessions.ts";
import { eidOf, useRow, useSid } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";

type Step = { state: string; at: number; takenAt?: number; takenAfter?: string; answeredAt?: number };
/** One request per session and mark (the open session's feedback counts; another session's: once). */
const asked = new Map<string, Promise<Map<number, Step>>>();
const ok = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) > 0 ? (v as number) : undefined);
function stepsOf(sid: string, mark: string): Promise<Map<number, Step>> {
  const k = `${sid}|${mark}`;
  let p = asked.get(k);
  if (!p) {
    p = api(`/api/sessions/${encodeURIComponent(sid)}/feedback`).then((x: any) => {
      const out = new Map<number, Step>();
      for (const i of Array.isArray(x?.items) ? x.items : []) {
        const id = ok(i?.id);
        if (!id) continue;
        out.set(id, { state: typeof i.state === "string" ? i.state.slice(0, 20) : "sent", at: ok(i.at) ?? 0, ...(ok(i.takenAt) ? { takenAt: i.takenAt } : {}), ...(typeof i.takenAfter === "string" ? { takenAfter: i.takenAfter.slice(0, 64) } : {}), ...(ok(i.answer?.at) ? { answeredAt: i.answer.at } : {}) });
      }
      return out;
    }).catch(() => new Map());
    for (const old of [...asked.keys()].filter((x) => x.startsWith(`${sid}|`) && x !== k)) asked.delete(old);
    asked.set(k, p);
  }
  return p;
}
/** (Stage 12.3e) A receiver's mirror: the entries of sender `doc` (the mark: they changed, ask again). */
function gotMark(got: unknown, doc: string): string {
  if (!got || typeof got !== "object") return "";
  return JSON.stringify(Object.entries(got).filter(([k]) => k.startsWith(`${doc}:`)));
}
/** Feedback `id` of sender `doc` in a receiver's mirror, as a (partial) Step's JSON ("": none). */
function gotOf(got: unknown, doc: string, id: unknown): string {
  const g = got && typeof got === "object" ? (got as Record<string, any>)[`${doc}:${Number(id)}`] : undefined;
  if (!g || typeof g !== "object" || typeof g.state !== "string") return "";
  return JSON.stringify({ state: g.state.slice(0, 20), ...(ok(g.at) ? { at: g.at } : {}), ...(ok(g.takenAt) ? { takenAt: g.takenAt } : {}), ...(ok(g.answeredAt) ? { answeredAt: g.answeredAt } : {}) } satisfies Partial<Step>);
}
/** A feedback's state: its word (the detail's). */
const WORD: Record<string, string> = { sent: "ag.d.fb.sentState", held: "ag.d.fb.heldState", answered: "ag.d.fb.answeredState", failed: "ag.d.fb.failedState", stopped: "ag.d.fb.stoppedState", withdrawn: "ag.d.fb.withdrawnState" };
const NUM = /^\d{1,12}$/;

export const FeedbackRow: RowView = ({ item, rowKey, rowRef }) => {
  const t = useT();
  const sid = useSid();
  const [, cb] = useRow<HTMLDivElement>(rowRef, {});
  const to = item.to && typeof item.to === "object" && NUM.test(String(item.to.sessionId ?? "")) ? item.to : null;
  const from = typeof item.fromId === "string" && NUM.test(item.fromId) ? item.fromId : "";
  // the FeedbackDoc is the sender's: this session (a card here, or my own step's), or the one it came from
  const doc = to || !from ? sid || "" : from;
  // the sender open: its counts; the receiver open (this row's session, not the sender): its mirror of that sender's
  const mark = useStore(stores().session, (s) => (doc === s.sid ? JSON.stringify((s.state as any)?.feedback ?? null) : doc && sid === s.sid ? gotMark((s.state as any)?.feedbackGot, doc) : ""));
  const got = useStore(stores().session, (s) => (doc && doc !== s.sid && sid === s.sid ? gotOf((s.state as any)?.feedbackGot, doc, item.feedback) : ""));
  const [fetched, setStep] = useState<Step | undefined>();
  const step: Step | undefined = got ? { at: 0, ...fetched, ...(JSON.parse(got) as Partial<Step>) } as Step : fetched;
  useEffect(() => {
    let live = true;
    const id = Number(item.feedback);
    if (!doc || !Number.isSafeInteger(id) || id <= 0) return;
    void stepsOf(doc, mark).then((m) => { if (live) setStep(m.get(id)); });
    return () => { live = false; };
  }, [doc, mark, item.feedback]);
  const about = typeof item.step === "string" ? `${item.step}${item.title ? ` ${item.title}` : ""}` : "";
  const clock = (ms?: number) => (ms ? fmtClock(ms) : "");
  const steps = step ? [
    t("ag.d.fb.sent", { time: clock(step.at) }),
    step.takenAt ? (step.takenAfter ? t("ag.d.fb.takenAfter", { time: clock(step.takenAt), tool: step.takenAfter }) : t("ag.d.fb.taken", { time: clock(step.takenAt) })) : "",
  ].filter(Boolean) : [];
  const state = step ? (WORD[step.state] ? step.state : "sent") : "";
  return (
    <div ref={cb} className={`tm-msg amap-fr${state ? ` amap-fr--${state}` : ""}`} data-from="feedback" data-key={rowKey} {...eidOf(item)}>
      <div className="tm-head amap-fr-h">
        <Icon name="message" />
        {to ? (
          <a className="tm-from" href={`#${to.sessionId}`}>{item.step ? t("ag.fr.toStep", { step: item.step, name: to.name || `#${to.sessionId}` }) : t("ag.fr.to", { name: to.name || `#${to.sessionId}` })}</a>
        ) : <span className="tm-from">{about ? t("ag.fr.about", { about }) : t("ag.fr.title")}</span>}
        {!to && from ? <a className="amap-fr-src" href={`#${from}`}>{t("ag.fr.fromMain")}</a> : null}
        {item.reopened ? <span className="amap-fr-redo">{t("ag.fr.reopened")}</span> : null}
        <TimeNode at={item.at} />
      </div>
      <p className="amap-fr-t">{String(item.text || "")}</p>
      {step ? <p className="amap-fr-st">{steps.map((s, i) => <span key={i}>{s}</span>)}<b>{t(WORD[state]!)}</b></p> : null}
    </div>
  );
};
