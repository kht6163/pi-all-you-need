// PR watch's header pill (Stage 3.3j, 3.4k; React since Stage 8.3g; its own lazy chunk since Stage 9.9a, D464 — the pill is
// hidden in the top bar, the overview's PR watch row says it): drawn into its own <button id="prw-chip"> (made by
// index.ts right before #sched-chip): "PR #7", or "PR #7 +1" for several; its data-checks the checks (the worst among
// the watching ones).
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { cur, openPrWatch, prw } from "./store.ts";
import { I } from "./PrwSheet.tsx";
import { prWatchChecksKey, prWatchStatusKey, prWatchSummary } from "../../lib/pr-watch.ts";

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
