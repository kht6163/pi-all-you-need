// #confirm's inside (Stage 8.7i; index.html's markup and app.js's renderConfirm until then): the backdrop and the
// alertdialog panel with the ids the page and the e2e read (cf-backdrop, cf-title, cf-body, cf-cancel, cf-ok). The box's
// own `hidden` is confirm.ts's (open / close), so a closed dialog keeps its last texts until it opens again.
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { closeConfirm, confirmStore, renderConfirm, type ConfirmCheck } from "./confirm.ts";

export function Confirm() {
  useT(); // (the texts are functions: drawn again on a language switch)
  const o = useStore(confirmStore, (s) => s.text);
  useStore(confirmStore, (s) => s.rev); // (renderConfirm)
  return (
    <>
      <div className="cf-backdrop" id="cf-backdrop" onClick={() => closeConfirm(false)} />
      <div className="cf-panel" role="alertdialog" aria-modal="true" aria-labelledby="cf-title" aria-describedby="cf-body">
        <h2 id="cf-title" className="cf-title">{o ? o.title() : ""}</h2>
        <div id="cf-body" className="cf-body">{o ? o.body().map(([cls, text], i) => <p key={i} className={cls || undefined}>{text}</p>) : null}</div>
        {o?.check ? <Check c={o.check} /> : null}
        <div className="cf-actions">
          {/* (Stage 9.8e, D462) the way out on the left, a glyph button; a danger yes is red words on an outlined button
              (no filled button in a danger confirm), a plain yes the screen's one filled button */}
          <button id="cf-cancel" type="button" className="btn" onClick={() => closeConfirm(false)}>{o ? o.cancel() : ""}</button>
          {o?.alt ? <button id="cf-alt" type="button" className="btn btn-outline danger" onClick={() => { o.alt!.pick(); closeConfirm(false); }}>{o.alt.text()}</button> : null}
          <button id="cf-ok" type="button" className={o?.plain ? "btn btn-primary" : "btn btn-outline danger"} onClick={() => closeConfirm(true)}>{o ? o.ok() : ""}</button>
        </div>
      </div>
    </>
  );
}

/** (Stage 11.2c, D567) The confirmation's choice: a checkbox and its label, its line under it (drawn again as it changes). */
function Check({ c }: { c: ConfirmCheck }) {
  const note = c.note?.() ?? null;
  return (
    <div className="cf-check">
      <label className="ui-check cf-check-row">
        <input id="cf-check" className="ui-check-input" type="checkbox" checked={c.on} onChange={(e) => { c.on = e.currentTarget.checked; renderConfirm(); }} />
        <span className="ui-check-box" aria-hidden="true"><Icon name="check" cls="ui-check-mark" /></span>
        <span className="ui-check-label">{c.label()}</span>
      </label>
      {note ? <p id="cf-check-note" className={note[0] || undefined}>{note[1]}</p> : null}
    </div>
  );
}

/** #confirm's keys (on the box: a native listener, so stopPropagation keeps Esc from settings and the drawer). */
export function confirmKeys(e: KeyboardEvent): void {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeConfirm(false); } // not settings, not the drawer
  else if (e.key === "Tab") {
    e.preventDefault(); // the buttons in a ring: Tab the next, Shift+Tab the one before (two: the other one); (Stage 11.2c) a choice first
    const bs = ["cf-check", "cf-cancel", "cf-alt", "cf-ok"].map((id) => document.getElementById(id)).filter((b): b is HTMLElement => !!b);
    const i = bs.indexOf(document.activeElement as HTMLElement);
    bs[(i + (e.shiftKey ? bs.length - 1 : 1)) % bs.length]?.focus();
  }
}
