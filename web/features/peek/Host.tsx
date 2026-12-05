// The session preview's frame (Stage 8.4a; D418's Sheet): always in the page (#peek, hidden while closed), what it shows a
// lazy chunk (Body.tsx). The frame shows once that chunk is there (the first opening fetches it): a step or a part that
// sees #peek shown finds its head, log and box in it.
import { useEffect, useState, type ComponentType } from "react";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { peekClose, peekStore, underShows } from "./store.ts";
import { withCss } from "../../core/css.ts";
import { chunk } from "../../core/chunk.ts";

let Body: ComponentType | null = null;
const load = (): Promise<void> => chunk(withCss("peek", import("./Body.tsx"))).then((m) => { Body = m.default; });
// the preview's Tab stops (the log scrolls from the keyboard: tabindex 0)
const STOPS = 'a[href], button:not([disabled]), textarea:not([disabled]), [tabindex="0"]';

export function PeekSheet() {
  const s = useStore(peekStore, (x) => x);
  const [, loaded] = useState(0);
  useEffect(() => { if (s.open && !Body) void load().then(() => loaded((n) => n + 1)); }, [s.open]);
  const B = Body;
  return (
    <Sheet
      id="peek" box="peek" panel="peek-panel" title="peek-title" backdrop="peek-backdrop" layer="peek" state={B ? s : { ...s, open: false }} stops={STOPS}
      onBack={() => peekClose(true)} onBackdrop={() => peekClose(true)} keepInert={underShows}
    >
      {B ? <B /> : null}
    </Sheet>
  );
}
