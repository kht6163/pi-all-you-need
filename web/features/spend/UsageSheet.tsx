// The Usage dialog's frame and the header chip (Stage 3.4h–3.4i; React since Stage 8.7f, was app.d/spend.js). #spend-dialog
// (always in the page, hidden while closed; the sheet of D418): its head (the gauge, the title, Close: focused when it
// opens) and #spd-body (its inside the lazy chunk ./UsageBody.tsx). Esc, Back, the backdrop and Close close it (the
// focus back); Tab stays in the panel. The chip is drawn into its own <button id="spend-chip"> (made by index.ts where
// app.d/spend.js put it): the open session's limit while one applies ("1.2M / 2M", data-level warn from 80 %, over when
// reached; data-scope session or daily); a press opens the open session's dialog.
import { lazy, Suspense, useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { stores, useStore } from "../../core/store.ts";
import { usage } from "./store.ts";
import { closeSpendDialog, openSpendDialog } from "./dialog.ts";
import { chunk } from "../../core/chunk.ts";
import { iconHref } from "../../core/icons.ts";
import { withCss } from "../../core/css.ts";
import { fmtTokens } from "../../lib/core-models.ts";
import { spendCount } from "../../lib/spend-first.ts";

const Body = lazy(() => chunk(withCss("spend", import("./UsageBody.tsx"))));
const I = ({ n }: { n: string }) => <svg className="i" aria-hidden="true"><use href={iconHref(n)} /></svg>;

export function UsageSheet() {
  const t = useT();
  const s = useStore(usage, (x) => x);
  useLayoutEffect(() => { if (s.open) document.getElementById("spd-close")?.focus(); }, [s.open]);
  return (
    <Sheet id="spend-dialog" box="spend-dialog" panel="spd-panel" title="spd-title" backdrop="spend-backdrop" layer="spend" tag="div" state={s}
      stops="button:not([disabled]), a[href], summary, input:not([disabled])"
      onBack={() => closeSpendDialog(true)} onBackdrop={() => closeSpendDialog(true)}>
      <div className="bp-head spd-head">
        <h2 className="cf-title bp-title" id="spd-title"><I n="gauge" /><span className="spd-title-text">{t("spend.dialogTitle")}</span></h2>
        <button className="icon-btn bp-close" id="spd-close" type="button" aria-label={t("spend.close")} title={t("spend.close")} onClick={() => closeSpendDialog(true)}><I n="x" /></button>
      </div>
      <div className="spd-body" id="spd-body"><Suspense fallback={null}><Body /></Suspense></div>
    </Sheet>
  );
}

export function SpendChip({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  const on = useStore(usage, (x) => x.on);
  const lim = useStore(usage, (x) => x.limit);
  const v = on !== false ? lim : null;
  const txt = v ? t("spend.chip", { used: fmtTokens(v.used), limit: fmtTokens(v.limit) }) : "";
  useLayoutEffect(() => {
    el.hidden = !v;
    el.onclick = () => { const sid = stores().session.getState().sid || ""; if (sid) openSpendDialog(sid); };
    if (!v) return;
    el.dataset.level = v.level;
    el.dataset.scope = v.scope;
    const key = v.scope === "daily" ? "spend.chipDaily" : v.of ? "spend.chipParent" : "spend.chipSession";
    el.title = t(key, { used: spendCount(v.used), limit: spendCount(v.limit) }) + (v.level === "over" ? ` ${t("spend.chipOver")}` : "");
    el.setAttribute("aria-label", el.title);
  });
  return <><I n="gauge" /><span className="spend-chip-text">{txt}</span></>;
}
