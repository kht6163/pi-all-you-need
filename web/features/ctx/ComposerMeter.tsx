// (Stage 12.4o) The composer row's context gauge: a lazy chunk (the first screen's JS budget), drawn in Shell's place
// "composer.rowEnd" (web/features/ctx/index.ts). The top bar's meter (./Meter.tsx) stays.
import { useSyncExternalStore, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { asideOpen, subscribeAside } from "../aside/aside.ts";
import { meterView } from "../../lib/core-models.ts";
import { MeterFace } from "./Meter.tsx";
import { toggleOverview } from "../overview/index.ts";

/**
 * (Stage 12.4o) The composer row's gauge (its right end, before Stop / Send — Shell's place "composer.rowEnd"): the top
 * bar's ring and % and word (MeterFace, no totals) for the same meterView, its level and tooltip; its click is the top
 * meter's (the overview). Hidden with no session, before its state and while the % is unknown. The top meter stays.
 */
export function ComposerMeter(): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid);
  const usage = useStore(stores().session, (s) => (s.sid && s.state ? s.state.usage : undefined));
  const open = useSyncExternalStore(subscribeAside, () => asideOpen() === "overview");
  const v = sid ? meterView(usage) : null, on = v && v.pct !== null ? v : null;
  return (
    <button id="composer-meter" className="meter composer-meter" type="button" hidden={!on} data-level={v ? v.level : ""} title={v ? `${v.title}\n${t("meter.clickDetail")}` : ""}
      aria-label={on ? t("meter.label", { pct: on.pctText }) : ""} aria-haspopup="dialog" aria-expanded={open} onClick={toggleOverview}>
      <MeterFace v={on} />
    </button>
  );
}

