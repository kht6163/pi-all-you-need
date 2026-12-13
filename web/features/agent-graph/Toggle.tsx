// The top bar's map button (#amap-btn, Stage 12.0c, D610): shown while the open session has something the map shows
// (or the pane is open); it opens or closes the pane (aria-pressed). In the pane's lazy chunk (fetched at the first
// idle): until then the button stays hidden.
import { useLayoutEffect } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { agm, closeAgentMap, openAgentMap } from "./store.ts";
import { mapAny } from "./auto.ts";

export function MapToggle({ el }: { el: HTMLButtonElement }) {
  const t = useT();
  const open = useStore(agm, (s) => s.open);
  const any = useStore(stores().session, (s) => !!s.sid && mapAny(s.state));
  useLayoutEffect(() => {
    el.hidden = !(any || open);
    el.setAttribute("aria-pressed", String(open));
    el.setAttribute("aria-label", t("ag.title"));
    el.title = t("ag.title");
    el.onclick = () => { if (agm.getState().open) closeAgentMap(); else { el.focus(); openAgentMap(); } };
  }, [el, any, open, t]);
  return <Icon name="map" />;
}
