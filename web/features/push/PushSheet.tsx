// The push dialog's frame (Stage 3.5e, D116; React since Stage 8.3g, the sheet island of D418): #psh-dialog (always in
// the page, hidden while closed), its head (the title, Close: focused when it opens) and #psh-body with its phase;
// what the body shows is the lazy chunk (./Body.tsx with ./dialog.ts). Esc, Back, the backdrop and Close close it (the
// focus back); Enter in a field does nothing (no Enter pushes or goes on); Tab stays in the panel.
import { lazy, Suspense, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { closePush, push } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { iconHref } from "../../core/icons.ts";
import { withCss } from "../../core/css.ts";

const Body = lazy(() => chunk(withCss("push", import("./Body.tsx"))));
const I = ({ n }: { n: string }) => <svg className="i" aria-hidden="true"><use href={iconHref(n)} /></svg>;

export function PushSheet() {
  const t = useT();
  const s = useStore(push, (x) => x);
  useLayoutEffect(() => { if (s.open) document.getElementById("psh-close")?.focus(); }, [s.open]);
  return (
    <Sheet id="psh-dialog" box="psh-dialog" panel="psh-panel" title="psh-title" layer="push" tag="div" state={s}
      stops="button:not([disabled]), a[href], input:not([disabled])"
      onBack={() => closePush(true)} onBackdrop={() => closePush(true)}
      onKey={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).tagName === "INPUT") e.preventDefault(); }}>
      <div className="bp-head psh-head">
        <h2 className="cf-title bp-title" id="psh-title"><I n="upload" /><span className="psh-title-text">{t("push.title")}</span></h2>
        <button className="icon-btn bp-close" id="psh-close" type="button" aria-label={t("push.close")} title={t("push.close")} onClick={() => closePush(true)}><I n="x" /></button>
      </div>
      <div className="psh-body" id="psh-body" data-phase={s.phase}><Suspense fallback={null}><Body /></Suspense></div>
    </Sheet>
  );
}
