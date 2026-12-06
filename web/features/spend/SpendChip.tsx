// The header chip (Stage 3.4i; React since Stage 8.7f; its own lazy chunk since Stage 9.9a, D464 — the chip is hidden in
// the top bar, the overview's cost row says the usage): drawn into its own <button id="spend-chip"> (made by index.ts
// where app.d/spend.js put it): the open session's limit while one applies ("1.2M / 2M", data-level warn from 80 %, over
// when reached; data-scope session or daily); a press opens the open session's dialog.
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { usage } from "./store.ts";
import { openSpendDialog } from "./dialog.ts";
import { iconHref } from "../../core/icons.ts";
import { fmtTokens } from "../../lib/core-models.ts";
import { spendCount } from "../../lib/spend-first.ts";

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
  return <><svg className="i" aria-hidden="true"><use href={iconHref("gauge")} /></svg><span className="spend-chip-text">{txt}</span></>;
}
