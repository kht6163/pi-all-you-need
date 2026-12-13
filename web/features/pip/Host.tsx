// The PiP parts (Stage 8.3a, D419; a lazy chunk since Stage 12.1e, index.ts registers them): the header button
// (#pip-btn, before the status pill: hidden while the "pip" switch is off; data-state busy / unread its dot) and the
// panel's host in #app, which fetches the panel's chunk (Panel.tsx) the first time it opens and keeps it drawn (hidden) after it closed.
import { lazy, Suspense, useState } from "react";
import { useT } from "../../core/i18n.ts";
import { useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { buttonState, pipStore, togglePip } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";

/** The header's PiP button: it follows the switch, the panel and PiP's work. */
export function PipButton() {
  const t = useT();
  const enabled = useStore(pipStore, (s) => s.now.enabled);
  const open = useStore(pipStore, (s) => !!s.shown);
  const st = useStore(pipStore, buttonState);
  const label = t(open ? "pip.close" : "pip.open") + (st ? ` · ${t(st === "busy" ? "pip.working" : "pip.unread")}` : "");
  return (
    <button
      className="icon-btn pip-btn" id="pip-btn" type="button" hidden={!enabled} aria-haspopup="dialog" aria-controls="pip"
      aria-expanded={open ? "true" : "false"} data-state={st || undefined} title={label} aria-label={label} onClick={togglePip}
    >
      <Icon name="message" />
      <span className="pip-dot" />
    </button>
  );
}

const Panel = lazy(() => chunk(withCss("pip", import("./Panel.tsx"))));

/** The panel's box while its chunk is not drawn yet: hidden (a step or a part that reads #pip finds it closed). */
const Closed = () => <aside className="pip" id="pip" hidden />;

/** The panel's place in #app: its closed box until the first open, then the lazy panel. */
export function PipHost() {
  const shown = useStore(pipStore, (s) => !!s.shown);
  const [seen, setSeen] = useState(false);
  if (shown && !seen) setSeen(true);
  if (!seen && !shown) return <Closed />;
  return (
    <Suspense fallback={<Closed />}>
      <Panel />
    </Suspense>
  );
}
