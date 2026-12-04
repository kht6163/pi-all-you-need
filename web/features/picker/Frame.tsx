// The folder picker's frame (Stage 8.5j): React draws the inside of index.html's <div id="picker" class="picker">
// (outside #app, so #app can be inert behind it). The host's `hidden` follows the store; #app is inert while it shows;
// closing gives #app back (app.js syncInert) and the focus back to where it was opened from (app.js focusBack), else to
// the settings tab or the composer. The panel is the lazy chunk (Body.tsx), drawn only while open.
import { lazy, Suspense, useLayoutEffect, useRef } from "react";
import { legacy } from "../../core/globals.ts";
import { stores, useStore } from "../../core/store.ts";
import { closePicker, pk } from "./store.ts";
import { chunk } from "../../core/chunk.ts";

const Body = lazy(() => chunk(import("./Body.tsx")));
type Lent = { focusBack?: (n: Element | null) => boolean; syncInert?: () => void };

export function PickerFrame({ el }: { el: HTMLElement }) {
  const open = useStore(pk, (s) => s.open);
  const was = useRef(false);
  useLayoutEffect(() => {
    el.hidden = !open;
    const app = document.getElementById("app");
    if (open) { if (app) app.inert = true; was.current = true; return; }
    if (!was.current) return;
    was.current = false;
    if (app) app.inert = false;
    const lent = legacy() as Lent;
    lent.syncInert?.(); // the drawer / settings state of the sidebar and the chat
    if (lent.focusBack?.(pk.getState().opener)) return;
    const ui = stores().ui.getState();
    if (ui.page === "settings") document.getElementById(`st-tab-${ui.settingsTab}`)?.focus();
    else if (!matchMedia("(max-width: 899px)").matches) document.getElementById("text")?.focus(); // (app.js mobile)
  }, [open]);
  if (!open) return null;
  return (
    <>
      <div className="pk-backdrop" id="pk-backdrop" onClick={() => { void closePicker(); }} />
      <Suspense fallback={null}><Body /></Suspense>
    </>
  );
}
