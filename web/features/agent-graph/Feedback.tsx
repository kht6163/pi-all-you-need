// A Work map card's feedback box (Stage 12.2g, D623 — the page's side; design 12.2 §3.4 "입력", §4.2–§4.4), at the foot
// of its detail (Detail.tsx), a lazy chunk of its own. "Feedback on <id>": the words (FEEDBACK_MAX), one sentence saying
// who gets them and when ("<name> gets it after its current tool call" — at work; "… now, in a new turn" — at rest; Stage
// 12.9y: my own step's receiver is named the main agent — its at work is the session's, not the node's —, handed
// work's its owner's name, a node with no session yet "its agent"; Stage 12.9z: the name a short one, the detail's and the
// preview's alike — the owner's, a workflow node's id —, and an owner not started yet says it cannot get it, the main
// agent can: the server refuses it, Send it to the main agent shows), at work only
// [At the next pause | When its work ends] (when "pause": a steer, "after": a followUp; Stage 12.9w: at rest no split —
// it said a pause under a line saying at once — and "pause" sent, the server's default), "Tell the main agent too"
// (handed work only; on by default, a person's decision 2026-12-14 — its answer goes to this session's agent too), and
// Send. An ended node: [Redo | Opinion only], Redo first (a person's decision: the node reopens and its owner works on it
// again in its session); a workflow's node, a dropped step: Redo only (the server takes nothing else). A decision's
// "Quote in feedback" (store quote) puts its words in the box as a quote ("> "), the focus in the box. It posts
// POST /api/sessions/<parent>/feedback (Stage 12.2d·12.2e) once per request id (lib/send-id: a retry is the same
// feedback); sent: the box empties, the live region says to whom, the list asks again. A refusal: its words
// (err.<code>; a workflow node's state named), and when another way exists — a node not started, held, cancelled,
// used by the nodes after it, an owner not started or deleted, a step handed to a whole run — "Send it to the main
// agent" (the same feedback with to: "main", this session's agent told what it is about).
// (Stage 13.0a) The line is "To <who> · <when>" (ag.f.line: no particle after the name, every language alike). Where the
// server surely refuses it — an owner not started (no child of that name, a workflow not run or its node pending), a step
// handed to a whole workflow (src/features/feedback.ts find: feedback_no_owner, feedback_target_gone,
// feedback_node_not_started, feedback_workflow_run) — the box offers the main agent at once: "To the main agent · <why>",
// Send it to the main agent its one button (the body the refusal's way sends), no split, no Tell the main agent, no Redo.
// The refusal's way stays for what the page cannot know.
import { useEffect, useRef, useState } from "react";
import { api } from "../../core/api.ts";
import type { ApiError } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { page } from "../../core/page-ref.ts";
import { stores, useStore } from "../../core/store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { sendFingerprint, sendIdDrop, sendIdFor } from "../../lib/send-id.ts";
import { agm, say } from "./store.ts";
import type { DetailTarget } from "./Detail.tsx";

/** The words' most (the server's FEEDBACK_TEXT). */
export const FEEDBACK_MAX = 4000;
/** The states a card's owner works in (its feedback waits for a pause or for its work's end). */
const AT_WORK = new Set(["doing", "delegated", "running", "working"]);
/** Ended: a to-do node's, a workflow node's. */
const ENDED = new Set(["done", "dropped", "completed", "failed", "stopped"]);
/** The refusals another way answers: the same feedback to this session's agent. */
export const TO_MAIN = new Set(["feedback_no_owner", "feedback_target_gone", "feedback_workflow_run", "feedback_node_not_started", "feedback_node_held", "feedback_node_cancelled", "node_has_dependents"]);
const storage = (): Storage | null => { try { return localStorage; } catch { return null; } };

/** What the box says and sends for a card: who gets it, at work or not, ended, whether Opinion only may be chosen. */
export function boxFacts(target: Pick<DetailTarget, "work" | "w" | "mine" | "who" | "unstarted" | "whole" | "peekKind">, sessionBusy: boolean) {
  const wfNode = target.work.startsWith("wf:") || target.peekKind === "workflow";
  const agent = target.work.startsWith("agent:");
  const ended = !agent && ENDED.has(target.w);
  const atWork = target.mine ? sessionBusy : AT_WORK.has(target.w);
  // (Stage 12.9z) the receiver's short name, the detail's and the preview's alike (Body.tsx detailOf: not the preview's title)
  const unstarted = !ended && !target.mine && !!target.unstarted, whole = !target.mine && !!target.whole;
  // (Stage 13.0a) `toMain`: the server refuses it surely — only the main agent can take it
  return { ended, atWork, opinion: ended && !wfNode && target.w !== "dropped", name: target.mine ? "" : target.who || "", unstarted, whole, toMain: unstarted || whole };
}

export function FeedbackBox({ target, parent, onSent }: { target: DetailTarget; parent: string; onSent: () => void }) {
  const t = useT();
  const key = target.work;
  const busy = useStore(stores().session, (s) => !!s.busy);
  const f = boxFacts(target, busy);
  const [text, setText] = useState("");
  const [whenAtWork, setWhen] = useState<"pause" | "after">("pause");
  const [redo, setRedo] = useState(true);
  const [tell, setTell] = useState(true);
  const [sending, setSending] = useState(false);
  const [err, setErr] = useState<{ text: string; alt: boolean } | null>(null);
  const box = useRef<HTMLTextAreaElement | null>(null);
  // another card: a clean box
  useEffect(() => { setText(""); setErr(null); setWhen("pause"); setRedo(true); setTell(true); }, [key]);
  // (Stage 12.9w) at rest the split is gone: at work again (the box open) it shows After the tool call first
  useEffect(() => { if (!f.atWork) setWhen("pause"); }, [f.atWork]);
  // a decision's "Quote in feedback": its words as a quote at the box's end (taken once: the store keeps no words after)
  const quote = useStore(agm, (s) => s.quote);
  useEffect(() => {
    if (!quote.text || quote.key !== key) return;
    const q = quote.text.split("\n").map((l) => `> ${l}`).join("\n");
    agm.setState({ quote: { ...quote, text: "" } });
    setText((was) => `${was && !was.endsWith("\n") ? `${was}\n` : was}${q}\n\n`.slice(0, FEEDBACK_MAX));
    const el = box.current;
    if (el) { el.focus({ preventScroll: true }); el.scrollIntoView?.({ block: "nearest" }); }
  }, [quote, key]);

  const name = f.name || target.id || target.title;
  const who = target.mine || f.toMain ? t("ag.f.main") : name;
  const why = f.whole ? t("ag.f.atWhole", { name }) : f.unstarted ? t("ag.f.atUnstarted", { name })
    : t(f.ended ? (redo || !f.opinion ? "ag.f.atRedo" : "ag.f.atOpinion") : f.atWork ? (whenAtWork === "pause" ? "ag.f.atPause" : "ag.f.atAfter") : "ag.f.atNow");
  const at = t("ag.f.line", { who, at: why });
  const send = async (main: boolean) => {
    const words = text.trim();
    if (!words || sending || !parent) return;
    // (Stage 12.9w) the split's choice only while it shows (not ended, at work, not the main agent's at once)
    const when = !f.ended && f.atWork && !f.toMain ? whenAtWork : "pause";
    const body: Record<string, unknown> = { key, text: words, when, ...(target.mine ? {} : { tellParent: tell }), ...(f.ended && !main ? { redo: redo || !f.opinion } : {}), ...(main ? { to: "main" } : {}) };
    const slot = `feedback:${parent}`;
    body.requestId = sendIdFor(storage(), slot, sendFingerprint(["feedback", key, words, when, body.redo ?? null, body.tellParent ?? null, main]), () => page.uuid() ?? crypto.randomUUID());
    setSending(true); setErr(null);
    try {
      await api(`/api/sessions/${encodeURIComponent(parent)}/feedback`, { method: "POST", body: JSON.stringify(body) });
      sendIdDrop(storage(), slot, body.requestId);
      setText((x) => (x.trim() === words ? "" : x));
      say(main ? t("ag.f.saidMain") : t("ag.f.said", { at }));
      onSent();
    } catch (e) {
      const x = e as ApiError & { params?: Record<string, unknown> };
      const params = x.params && typeof x.params === "object" ? { ...x.params } : {};
      if (typeof params.state === "string" && /^[a-z]{1,20}$/.test(params.state)) params.state = t(`wf.state.${params.state}`);
      setErr({ text: requestErrorText(x.code, x.message, params), alt: !main && typeof x.code === "string" && TO_MAIN.has(x.code) });
    } finally {
      setSending(false);
    }
  };
  const label = t("ag.f.label", { id: target.id || target.title });
  return (
    <form className="amap-f" data-part="feedback-box" onSubmit={(e) => { e.preventDefault(); void send(f.toMain); }}>
      <label className="amap-f-l" htmlFor="amap-f-text">{label}</label>
      <textarea id="amap-f-text" className="amap-f-t" ref={box} rows={3} maxLength={FEEDBACK_MAX} value={text} onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void send(f.toMain); } }} />
      <p className="amap-f-line">{at}</p>
      {target.toolset === "read-only" ? <p className="amap-f-note">{t("ag.f.readOnly")}</p> : null}
      {target.fb?.open ? <p className="amap-f-note">{t("ag.f.waiting")}</p> : null}
      {f.toMain ? null : f.ended ? (
        <>
          {f.opinion ? (
            <div className="amap-seg amap-f-seg" role="group" aria-label={t("ag.f.endedLabel")}>
              <button type="button" className={redo ? "amap-seg-b amap-seg-b--on" : "amap-seg-b"} aria-pressed={redo} data-v="redo" onClick={() => setRedo(true)}>{t("ag.f.redo")}</button>
              <button type="button" className={redo ? "amap-seg-b" : "amap-seg-b amap-seg-b--on"} aria-pressed={!redo} data-v="opinion" onClick={() => setRedo(false)}>{t("ag.f.opinion")}</button>
            </div>
          ) : null}
          {redo || !f.opinion ? <p className="amap-f-warn">{t("ag.f.redoWarn")}</p> : null}
        </>
      ) : f.atWork ? (
        <div className="amap-seg amap-f-seg" role="group" aria-label={t("ag.f.whenLabel")}>
          <button type="button" className={whenAtWork === "pause" ? "amap-seg-b amap-seg-b--on" : "amap-seg-b"} aria-pressed={whenAtWork === "pause"} data-v="pause" onClick={() => setWhen("pause")}>{t("ag.f.pause")}</button>
          <button type="button" className={whenAtWork === "after" ? "amap-seg-b amap-seg-b--on" : "amap-seg-b"} aria-pressed={whenAtWork === "after"} data-v="after" onClick={() => setWhen("after")}>{t("ag.f.after")}</button>
        </div>
      ) : null}
      <div className="amap-f-row">
        {target.mine || f.toMain ? null : <label className="amap-f-tell"><input type="checkbox" checked={tell} onChange={(e) => setTell(e.target.checked)} />{t("ag.f.tell")}</label>}
        <button type="submit" className={f.toMain ? "btn btn-primary amap-f-send amap-f-send--main" : "btn btn-primary amap-f-send"} disabled={sending || !text.trim()}>{t(f.toMain ? "ag.f.toMain" : f.ended && (redo || !f.opinion) ? "ag.f.sendRedo" : "ag.f.send")}</button>
      </div>
      {err ? (
        <div className="amap-f-err" role="alert">
          <p>{err.text}</p>
          {err.alt ? <button type="button" className="chip-btn amap-f-main" disabled={sending} onClick={() => void send(true)}>{t("ag.f.toMain")}</button> : null}
        </div>
      ) : null}
    </form>
  );
}
