// A DOM island (Stage 8.3d; design 8.0 §3.9): a part a lib DOM builder makes (renderMarkdown, diffDom, appendSegs,
// markedText: they take `document` and return nodes) drawn inside a React element, not written again as JSX. The
// builder's nodes replace the element's children after each render whose deps changed (a layout effect: no frame
// shows the old ones). The builders put text as text (no HTML parsed), as the vanilla page had them.
//   const ref = useDomIsland<HTMLDivElement>(() => renderMarkdown(document, text), [text]);   <div ref={ref} />
import { useLayoutEffect, useRef, type DependencyList, type RefObject } from "react";

/** A ref for the island's element; `build` (its nodes; `after`: once they are in the page) runs when `deps` change. */
export function useDomIsland<E extends HTMLElement>(build: (el: E) => Node[], deps: DependencyList, after?: (el: E) => void): RefObject<E | null> {
  const ref = useRef<E | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.replaceChildren(...build(el));
    after?.(el);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return ref;
}
