// The top bar's Work map button (#amap-btn, Stage 12.0c, D610; Stage 12.2a, D621: its icon and the name "Work map", the
// icon alone in a narrow top bar): shown on a desktop while the open session has something the
// map shows (or the pane is open); it opens or closes the pane (aria-pressed). In the pane's lazy chunk (fetched at the
// first idle): until then the button stays hidden.
// (Stage 12.0d, D611) A phone's switch instead (#amap-sw, under 900 px, on the same terms): [Chat | Work map], two
// 44 px buttons (aria-pressed): Map shows the map screen in the log's and the composer's place (Pane.tsx — one history
// step: Back, Esc or Conversation return), Conversation the conversation again. A plan that changed while the
// conversation showed: a dot on Map (store `dot`, ./auto.ts) — no automatic switch. (Stage 12.2g) A feedback's answer
// that came meanwhile: the dot too, its label saying so (store `dotAnswer`).
import { useLayoutEffect, useSyncExternalStore } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { agm, closeAgentMap, openAgentMap } from "./store.ts";
import { desktop, mapAny, subWide } from "./auto.ts";

const useWide = () => useSyncExternalStore(subWide, desktop, () => true);

export function MapToggle({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  const open = useStore(agm, (s) => s.open);
  const any = useStore(stores().session, (s) => !!s.sid && mapAny(s.state));
  const wide = useWide();
  useLayoutEffect(() => {
    el.hidden = !wide || !(any || open);
    el.setAttribute("aria-pressed", String(open));
    el.setAttribute("aria-label", t("ag.title"));
    el.title = t("ag.title");
    el.onclick = () => { if (agm.getState().open) closeAgentMap(); else { el.focus(); openAgentMap(); } };
  }, [el, any, open, wide, t]);
  return <><Icon name="map" /><span className="amap-btn-t" aria-hidden="true">{t("ag.title")}</span></>;
}

export function MapSwitch({ el }: { el: HTMLElement }) {
  const t = useT();
  const open = useStore(agm, (s) => s.open), dot = useStore(agm, (s) => s.dot), dotAnswer = useStore(agm, (s) => s.dotAnswer);
  const any = useStore(stores().session, (s) => !!s.sid && mapAny(s.state));
  const wide = useWide();
  useLayoutEffect(() => {
    el.hidden = wide || !(any || open);
    el.setAttribute("aria-label", t("ag.switch"));
    // Esc on the switch: the conversation again (in the map its own keys do it)
    el.onkeydown = (e) => { if (e.key === "Escape" && agm.getState().open && !e.defaultPrevented) { e.preventDefault(); closeAgentMap(); el.querySelector<HTMLElement>(".amap-sw-chat")?.focus(); } };
  }, [el, any, open, wide, t]);
  return (
    <>
      <button type="button" className="amap-sw-b amap-sw-chat" aria-pressed={!open} onClick={() => { if (agm.getState().open) closeAgentMap(); }}>{t("ag.chat")}</button>
      <button type="button" className="amap-sw-b amap-sw-map" aria-pressed={open} aria-controls="amap-map" aria-label={dot ? t(dotAnswer ? "ag.mapAnswer" : "ag.mapChanged") : undefined}
        onClick={() => { if (!agm.getState().open) openAgentMap(); }}>
        {t("ag.map")}{dot ? <span className="amap-dot" aria-hidden="true" /> : null}
      </button>
    </>
  );
}
