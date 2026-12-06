// PR watch's dialog frame and header pill (Stage 3.3j, 3.4k; React since Stage 8.3g; the sheet island of D418).
// #prw-dialog (always in the page, hidden while closed): its head (the title, Close: focused when it opens), #prw-body
// (its inside the lazy chunk ./Body.tsx) and the message line #prw-msg. Esc, Back, the backdrop and Close close it (the
// focus back); Enter in the PR field starts a watch; Tab stays in the panel. (The pill: ./PrwChip.tsx, a lazy chunk since
// Stage 9.9a.)
import { lazy, Suspense, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { closePrWatch, prw } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { iconHref } from "../../core/icons.ts";
import { withCss } from "../../core/css.ts";

const Body = lazy(() => chunk(withCss("pr-watch", import("./Body.tsx"))));
export const I = ({ n }: { n: string }) => <svg className="i" aria-hidden="true"><use href={iconHref(n)} /></svg>;

export function PrwSheet() {
  const t = useT();
  const s = useStore(prw, (x) => x);
  useLayoutEffect(() => { if (s.open) document.getElementById("prw-close")?.focus(); }, [s.open]);
  const m = s.dlg ? s.dlg.msg : null;
  return (
    <Sheet id="prw-dialog" box="prw-dialog" panel="prw-panel" title="prw-title" layer="pr-watch" tag="div" state={s}
      stops="button:not([disabled]), a[href], input:not([disabled])"
      onBack={() => closePrWatch(true)} onBackdrop={() => closePrWatch(true)}
      onKey={(e) => { if (e.key === "Enter" && (e.target as HTMLElement).id === "prw-pr") { e.preventDefault(); void chunk(import("./actions.ts")).then((m) => m.prwDo("start")); } }}>
      <div className="bp-head prw-head">
        <h2 className="cf-title bp-title" id="prw-title"><I n="git-pull-request" /><span className="prw-title-text">{t("prw.title")}</span></h2>
        <button className="icon-btn bp-close" id="prw-close" type="button" aria-label={t("prw.close")} title={t("prw.close")} onClick={() => closePrWatch(true)}><I n="x" /></button>
      </div>
      <div className="prw-body" id="prw-body"><Suspense fallback={null}><Body /></Suspense></div>
      <p className={`pv-meta prw-msg ${m ? m.kind || "" : ""}`.trim()} id="prw-msg" role="status" hidden={!m}>{m ? m.fn() : ""}</p>
    </Sheet>
  );
}
