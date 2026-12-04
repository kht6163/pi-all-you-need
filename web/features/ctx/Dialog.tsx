// #ctx-dialog's inside (Stage 8.7e; index.html's markup until then): the backdrop and the dialog form with the ids the
// page, its openers and the e2e read (cx-backdrop, cx-form, cx-title, cx-lead, cx-list, cx-label, cx-text, cx-count,
// cx-msg, cx-opt, cx-opt-box, cx-cancel, cx-ok). The box's own `hidden` is dialog.ts's. The field is uncontrolled (an
// IME composes in it undisturbed): each opening draws a new one with the opener's text.
import { useLayoutEffect, useRef } from "react";
import { useLocale, useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { closeCtxDialog, ctxDialog, ctxInput, submitCtxDialog } from "./dialog.ts";

export function CtxDialog() {
  const t = useT(), locale = useLocale();
  const o = useStore(ctxDialog, (s) => s.o), n = useStore(ctxDialog, (s) => s.n), rev = useStore(ctxDialog, (s) => s.rev);
  const busy = useStore(ctxDialog, (s) => s.busy), msg = useStore(ctxDialog, (s) => s.msg), count = useStore(ctxDialog, (s) => s.count);
  const open = useStore(ctxDialog, (s) => !!s.open);
  const list = useRef<HTMLUListElement>(null), sig = useRef<string | undefined>(undefined), seen = useRef(0);
  // the opener's list rows (DOM), refilled only when they change (a focused Remove / Cancel stays)
  useLayoutEffect(() => {
    const ul = list.current;
    if (!ul) return;
    if (seen.current !== n) { seen.current = n; sig.current = undefined; }
    if (!o || !o.list || !open) return;
    const s = `${locale}|${JSON.stringify(o.listSig ? o.listSig() : null)}`;
    if (sig.current === s) return;
    sig.current = s;
    ul.replaceChildren(...o.list());
  });
  void rev;
  const max = o ? o.max : 0, over = count > max;
  return (
    <>
      <div className="cf-backdrop" id="cx-backdrop" onClick={() => { if (!ctxDialog.getState().busy) closeCtxDialog(); }} />
      <form id="cx-form" className="cf-panel cx-panel" role="dialog" aria-modal="true" aria-labelledby="cx-title" aria-describedby="cx-lead"
        onSubmit={(e) => { e.preventDefault(); void submitCtxDialog(); }}>
        <h2 id="cx-title" className="cf-title">{o ? o.title() : ""}</h2>
        <div id="cx-lead" className="cf-body">{o ? o.lead().map(([cls, text], i) => <p key={i} className={cls || undefined}>{text}</p>) : null}</div>
        <ul ref={list} id="cx-list" className="cx-list" hidden={!o || !o.list} />
        <label id="cx-label" className="cx-label" htmlFor="cx-text">{o ? o.label() : ""}</label>
        <textarea key={n} id="cx-text" className="cx-text" rows={6} autoComplete="off" spellCheck={false} defaultValue={o ? o.text || "" : ""}
          placeholder={o && o.placeholder ? o.placeholder() : ""} onInput={(e) => ctxInput(e.currentTarget.value)} />
        <div className="cx-foot">
          <span id="cx-count" className={over ? "cx-count over" : "cx-count"} aria-live="polite">{o ? t("ctx.count", { count, max }) : ""}</span>
          <span id="cx-msg" className="cx-msg" role="alert">{msg ? msg() : ""}</span>
        </div>
        <label id="cx-opt" className="cx-opt" hidden={!o || !o.option} title={o && o.option && o.option.hint ? o.option.hint() : undefined}>
          <input key={n} id="cx-opt-box" type="checkbox" defaultChecked={!!(o && o.option && o.option.checked)} />
          <span id="cx-opt-text">{o && o.option ? o.option.label() : ""}</span>
        </label>
        <div className="cf-actions">
          <button id="cx-cancel" type="button" className="btn btn-outline" onClick={() => closeCtxDialog()}>{t("ctx.cancel")}</button>
          <button id="cx-ok" type="submit" className="btn btn-primary" disabled={busy || over}>{o ? o.ok() : ""}</button>
        </div>
      </form>
    </>
  );
}
