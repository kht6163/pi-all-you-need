// The file viewer's frame (Stage 2.4a; React since Stage 8.3d): drawn into index.html's #viewer (its place in the page
// keeps it over #confirm and the Changes view), the frame's behaviour from useHostModal (layer "viewer", #app inert,
// Esc, the Tab ring, the focus back). Its inside (ViewerPanel) is a lazy chunk, drawn only while it is open. Enter or
// Space on a path in a viewed Markdown file (code / img with data-path) opens it as a click does.
import { lazy, Suspense } from "react";
import { useHostModal } from "../../core/host-modal.ts";
import { useStore } from "../../core/store.ts";
import { closeViewer, viewer } from "./store.ts";
import { chunk } from "../../core/chunk.ts";
import { withHighlight } from "../../core/highlight.ts";
import { withCss } from "../../core/css.ts";

// (Stage 9.1h) drawn once the grammars are here; (Stage 10.2a) and its own rules (viewer.css: lazy, the panel's inside)
const Panel = lazy(() => chunk(withCss("viewer", import("./ViewerPanel.tsx"))).then(withHighlight));

export function ViewerHost({ host }: { host: HTMLElement }) {
  const open = useStore(viewer, (s) => s.open);
  const opener = useStore(viewer, (s) => s.opener);
  useHostModal(host, {
    open, opener, layer: "viewer", close: closeViewer, reveal: "drawn",
    panel: () => host.querySelector("#fv-panel"),
    onKey: (e) => {
      const n = e.target as HTMLElement;
      if ((e.key === "Enter" || e.key === " ") && !e.repeat && n.matches?.("code[data-path], img[data-path]")) { e.preventDefault(); n.click(); }
    },
  });
  return open ? <Suspense fallback={null}><Panel /></Suspense> : null;
}
