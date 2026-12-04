// The header's scheduled messages chip (Stage 2.5k; Stage 5.0n: the countdown; React since Stage 8.2k): drawn into
// index.html's <button id="sched-chip">, which it shows, names and labels. "3 scheduled · 12:04" to the soonest one not
// paused (a phone: the countdown only, css); all paused: "3 paused", no countdown. It ticks each second while it counts.
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { chip, serverNow } from "./store.ts";
import { schedCountdown, schedSoonest } from "../../lib/schedules-first.ts";

function Count({ soon }: { soon: number }) {
  useNow();
  return <span id="sched-chip-count" className="sched-chip-count">{schedCountdown(soon - serverNow())}</span>;
}

export function SchedChip({ host }: { host: HTMLElement }) {
  const t = useT();
  const list = useStore(chip, (c) => c.list);
  const n = list.length;
  const soon: number | null = n ? schedSoonest(list) : null;
  const title = n ? t("sched.chipTitle", { count: n }) : "";
  useLayoutEffect(() => {
    host.hidden = !n;
    if (n) { host.title = title; host.setAttribute("aria-label", title); }
  }, [host, n, title]);
  return (
    <>
      <Icon name="clock" />
      <span id="sched-chip-text" className="sched-chip-text">{n ? t(soon === null ? "sched.chipPaused" : "sched.chip", { count: n }) : ""}</span>
      {soon === null ? <span id="sched-chip-count" className="sched-chip-count" hidden /> : <Count soon={soon} />}
    </>
  );
}
