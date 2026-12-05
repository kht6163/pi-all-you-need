// PR watch's dialog frame and header pill (Stage 3.3j, 3.4k; React since Stage 8.3g; the sheet island of D418).
// #prw-dialog (always in the page, hidden while closed): its head (the title, Close: focused when it opens), #prw-body
// (its inside the lazy chunk ./Body.tsx) and the message line #prw-msg. Esc, Back, the backdrop and Close close it (the
// focus back); Enter in the PR field starts a watch; Tab stays in the panel. The pill is drawn into its own <button
// id="prw-chip"> (made by index.ts right before #sched-chip): "PR #7", or "PR #7 +1" for several; its dot says the
// checks (the worst among the watching ones).
import { lazy, Suspense, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { closePrWatch, cur, openPrWatch, prw } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { iconHref } from "../../core/icons.ts";
import { withCss } from "../../core/css.ts";
import { prWatchChecksKey, prWatchStatusKey, prWatchSummary } from "../../lib/pr-watch.ts";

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

export function PrwChip({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  const ws = useStore(prw, (x) => x.ws);
  const shown = cur() ? ws : [];
  const sum = prWatchSummary?.(shown);
  // one: "PR #7"; several (Stage 3.4k): the first watching one and how many more, the worst checks among the watching
  const checks = sum ? (sum.more ? sum.checks : shown[0]!.checks) : "";
  const txt = !sum ? "" : sum.more ? t("prw.chipMore", { number: sum.number, more: sum.more }) : t("prw.chip", { number: sum.number });
  useLayoutEffect(() => {
    el.hidden = !sum;
    el.onclick = () => openPrWatch();
    if (!sum) return;
    el.dataset.status = sum.status;
    el.dataset.checks = checks || "unknown";
    el.title = sum.more ? t("prw.chipTitleMany", { count: shown.length }) : t("prw.chipTitle", { number: sum.number, status: t(prWatchStatusKey(sum.status)), checks: t(prWatchChecksKey(checks)) });
    el.setAttribute("aria-label", el.title);
  });
  return <><I n="git-pull-request" /><span className="prw-chip-text">{txt}</span></>;
}
