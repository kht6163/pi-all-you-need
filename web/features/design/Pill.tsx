// The header's Design pill (Stage 4.0b; split from ./Cards.tsx in Stage 8.8g2, D432 — the first chunk's; the tool cards
// are a lazy chunk): its own <button id="design-btn" class="pill dsn-pill">, made by index.ts before #sched-chip
// (docs/coding-rules.md §3): shown while the switch is on and the open session has designs, or its canvas shows;
// pressed while it shows; a click opens or closes it.
import { useLayoutEffect } from "react";
import { legacy } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { close, cv, dz, openDesign, pillHidden, seen } from "./store.ts";

const cur = (): string => legacy().currentSession?.() || "";

export function Pill({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  useStore(dz, (s) => s.tick);
  useStore(dz, (s) => s.on);
  const sid = cur();
  const count = (sid && seen.get(sid)?.count) || 0;
  const open = !!cv && cv.sid === sid;
  const text = count ? t("design.pillCount", { count }) : t("design.pill");
  useLayoutEffect(() => {
    el.hidden = pillHidden();
    el.setAttribute("aria-pressed", String(open));
    const label = t(open ? "design.pillClose" : "design.pillOpen");
    el.title = label;
    el.setAttribute("aria-label", `${text}: ${label}`);
    el.onclick = () => { const s = cur(); if (!s) return; if (cv && cv.sid === s) close(true); else void openDesign(s, {}); };
  });
  return <><Icon name="panel" /><span className="dsn-pill-text">{text}</span></>;
}
