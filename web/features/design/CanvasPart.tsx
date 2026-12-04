// The canvas's place (Stage 8.9g, D438; design 8.9 S1 §2.5): a part of place "main.end" (after the composer, as
// store.ts els() appended it before). #design-grip and #design are drawn from the canvas's first open on (`made`, the
// store's canvasUi); the canvas (Canvas.tsx, a lazy chunk) is drawn into #design while it shows (`open`) — a portal,
// so its handlers run when an event reaches #design, as when it had a root of its own there. Its hidden attributes
// and the Esc key on #design stay store.ts's (show / close set them; a native listener, as before).
import { createElement, lazy, Suspense, useCallback, useState } from "react";
import { createPortal } from "react-dom";
import { useStore } from "../../core/store.ts";
import { chunk } from "../../core/chunk.ts";
import { withCss } from "../../core/css.ts";
import { DESIGN_SPLIT } from "../../lib/design-first.ts";
import { canvasUi, closeOnEsc } from "./store.ts";

const Canvas = lazy(() => chunk(withCss("design", import("./Canvas.tsx"))));

export function CanvasPart() {
  const made = useStore(canvasUi, (s) => s.made);
  const open = useStore(canvasUi, (s) => s.open);
  const [grip, setGrip] = useState<HTMLElement | null>(null);
  const [box, setBox] = useState<HTMLElement | null>(null);
  const boxRef = useCallback((n: HTMLElement | null) => {
    setBox(n);
    if (n) n.addEventListener("keydown", closeOnEsc);
  }, []);
  if (!made) return null;
  const S = DESIGN_SPLIT;
  return (
    <>
      <div className="dsn-grip" id="design-grip" hidden tabIndex={0} role="separator" aria-orientation="vertical" aria-valuemin={S.min} aria-valuemax={S.max} ref={setGrip} />
      <section className="dsn" id="design" hidden tabIndex={-1} ref={boxRef} />
      {open && box && grip ? createPortal(createElement(Suspense, { fallback: null }, createElement(Canvas, { box, grip })), box) : null}
    </>
  );
}
