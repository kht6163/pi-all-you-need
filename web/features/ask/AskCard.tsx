// One Ask card (Stage 4.1d, D192; React since Stage 8.6g; was public/app.d/ask.js askCardNode): each question's header
// and text, its 2 to 4 answers as buttons (one, or several: "pick any"), a line for the person's own words (Enter sends
// once every question has an answer; never during IME composition), Send answer and Decline. A lazy chunk: the dock
// above the composer (AskDock) and the Priority view's asking row draw it. Every model text is put in as text.
import { useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { askFold, askFolded, askKey, askOtherAt, askPickAt, askSend, askUi, draftOf, sendState, type AskCardData, type AskDraft, type AskHead } from "./store.ts";
import { ASK_OTHER_MAX, askReady } from "../../lib/ask.ts";


/** A question's own words: not controlled while typed (an IME composition is never written over); a draft that changed
 *  elsewhere (restored after a reload, a single pick dropped them) is put in while it is not focused. */
function Other({ sid, card, qi, d, off }: { sid: string; card: AskCardData; qi: number; d: AskDraft; off: boolean }): ReactNode {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null);
  const v = d.other[qi] ?? "";
  useLayoutEffect(() => {
    const inp = ref.current;
    if (inp && inp.value !== v && document.activeElement !== inp) inp.value = v;
  }, [v]);
  const q = card.questions[qi]!;
  // (Stage 12.1q) .ask-other-row: a single question's own words stay in sight at the foot of .ask-qs (ask.css)
  return (
    <div className="ask-other-row"><div className="ui-input ask-other">
      <input
        ref={ref} className="ui-input-field" type="text" defaultValue={v} data-ui-key={`ask-other-${qi}`}
        autoComplete="off" spellCheck={false} autoCapitalize="off" maxLength={ASK_OTHER_MAX} enterKeyHint="done"
        placeholder={t("ask.otherPlaceholder")} aria-label={t("ask.otherLabel", { header: q.header })} disabled={off}
        onInput={(e) => askOtherAt(sid, card, qi, e.currentTarget.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || e.nativeEvent.isComposing || e.keyCode === 229) return;
          e.preventDefault();
          if (askReady(card, draftOf(sid, card))) void askSend(sid, card, false);
        }}
      />
    </div></div>
  );
}

/** (Stage 10.0b, D469) `head`: the home's card — its project's dot, the session's title and its project and time.
 *  (Stage 12.1s) `fold`: the dock's card folds to its head line (a button at the head's end, or a tap on the head's
 *  empty part): the body hidden, the picks and own words kept (store.ts askFold), the chat above in sight. */
export function AskCard({ sid, card, head, fold }: { sid: string; card: AskCardData; head?: AskHead; fold?: boolean }): ReactNode {
  const t = useT();
  useStore(askUi, (s) => s.rev);
  const uid = useId().replace(/[^\w-]/g, "");
  const hid = `ask-h-${uid}`;
  const foldRef = useRef<HTMLButtonElement>(null);
  const d = draftOf(sid, card), st = sendState(sid, card.id), off = st !== "";
  const msg = st === "sent" ? t("ask.sent") : st === "sending" ? t("ask.sending") : "";
  const folded = !!fold && askFolded(sid, card.id);
  // the body the fold button controls: the source line, the questions, the .card-f band (not wrapped: 12.1q's layout)
  const ids = { auto: `ask-auto-${uid}`, qs: `ask-qs-${uid}`, acts: `ask-acts-${uid}` };
  const toggle = () => {
    askFold(sid, card.id, !folded);
    if (!folded) foldRef.current?.focus(); // folding hides what may have had the focus: it goes to (stays on) the button
  };
  const one = card.questions.length === 1 ? card.questions[0] : undefined;
  const foldLabel = t(folded ? "ask.unfold" : "ask.fold");
  return (
    <section className="ask-card" data-key={askKey(sid, card.id)} data-state={st} data-folded={folded ? "1" : undefined} aria-labelledby={hid}>
      <div className="ask-head" onClick={fold ? (e) => { if (!(e.target as Element).closest("button, a, input")) toggle(); } : undefined}>
        {head ? head.dot : <Icon name="message" />}
        <h3 className="ask-title" id={hid}>{head ? head.title : t("ask.title")}</h3>
        {head ? head.meta : null}
        {folded && one ? <span className="ask-chip ask-head-chip">{one.header}</span> : null}
        {card.questions.length > 1 ? <span className="ask-n">{t("ask.count", { count: card.questions.length })}</span> : null}
        {fold ? (
          <button ref={foldRef} type="button" className="icon-btn ask-fold" aria-expanded={!folded}
            aria-controls={[card.auto ? ids.auto : "", ids.qs, ids.acts].filter(Boolean).join(" ")}
            aria-label={foldLabel} title={foldLabel} onClick={toggle}><Icon name="chevron-down" /></button>
        ) : null}
      </div>
      {/* (Stage 10.6m, SR6 F1) asked in a turn a person did not start: where its words came from, as a PR comment's card
          says it (prc.auto.<source>, the same names) */}
      {card.auto ? <p className="ask-auto" id={ids.auto} hidden={folded}>{t("ask.auto", { source: t(`prc.auto.${card.auto}`) })}</p> : null}
      {/* (Stage 12.1q) the questions scroll inside the card when it is taller than the dock: the .card-f band (and a single
          question's own words) stay in sight (a person did not see either below a long question: ask.css) */}
      <div className="ask-qs" id={ids.qs} hidden={folded} data-one={card.questions.length === 1 ? "1" : undefined}>
      {card.questions.map((q, qi) => (
        <fieldset key={qi} className="ask-q" data-q={String(qi)}>
          <legend className="ask-legend"><span className="ask-chip">{q.header}</span><span className="ask-question">{q.question}</span></legend>
          <p className="ask-how">{t(q.multiSelect ? "ask.pickAny" : "ask.pickOne")}</p>
          <div className="ask-opts" role="group" aria-label={q.question}>
            {q.options.map((o) => (
              <button key={o.label} type="button" className="ask-opt" data-label={o.label} data-multi={q.multiSelect ? "1" : ""}
                aria-pressed={(d.picked[qi] || []).includes(o.label)} disabled={off} onClick={() => askPickAt(sid, card, qi, o.label)}>
                <span className="ask-mark" aria-hidden="true"><Icon name="check" /></span>
                <span className="ask-words">
                  <span className="ask-label">{o.label}</span>
                  {o.description ? <span className="ask-desc">{o.description}</span> : null}
                </span>
              </button>
            ))}
          </div>
          <Other sid={sid} card={card} qi={qi} d={d} off={off} />
        </fieldset>
      ))}
      </div>
      {/* (Stage 9.8e, D462) an action card: its footer band (.card-f) with one main button; Decline a glyph button */}
      <div className="ask-acts card-f" id={ids.acts} hidden={folded}>
        <p className="ask-msg" role="status">{msg}</p>
        <button type="button" className="btn btn-sm ask-decline" disabled={off} onClick={() => void askSend(sid, card, true)}>{t("ask.decline")}</button>
        <button type="button" className="btn btn-primary btn-sm ask-send" disabled={off || !askReady(card, d)} onClick={() => void askSend(sid, card, false)}>{t("ask.send")}</button>
      </div>
    </section>
  );
}
