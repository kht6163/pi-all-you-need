// ---- paths in the log open the file viewer (Stage 2.4a; TS since Stage 8.6k, was public/app.d/file-paths.js and the
// first branch of app.js's delegated click on #log; the viewer itself: web/features/viewer). Inline code in an answer
// that looksLikePath (marked by lib renderMarkdown: code[data-path], an image's img[data-path]) and the read / write /
// edit cards' paths (web/features/transcript items.tsx Target, lib markPath) open it, relative to the session's folder:
// a click or Enter / Space. Inside a link, the link wins. Delegated on #log (the live rows in #col and the earlier ones
// in #hist, React rows and the vanilla islands alike).
import { pageLib } from "../../core/globals.ts";
import { openViewer } from "../viewer/store.ts";

/** A path in the log (an answer's inline code or image, a tool card's path): opened in the viewer. */
export function openPathFrom(e: Event, p: HTMLElement): void {
  e.preventDefault(); // a tool card's path is inside its <summary>: no toggle
  const sel = getSelection();
  if (sel && sel.toString() && sel.containsNode(p, true)) return; // selecting the text, not opening it
  e.stopPropagation();
  const { path, line } = pageLib().splitLine(p.dataset.path) as { path: string; line: number };
  openViewer(path, line);
}

/** The log's click (any [data-path]) and Enter / Space (a path's code or image) open the path. */
export function installPaths(log: HTMLElement): void {
  log.addEventListener("click", (e) => {
    const fp = (e.target as Element | null)?.closest?.<HTMLElement>("[data-path]");
    if (fp && !fp.closest("a")) openPathFrom(e, fp);
  });
  log.addEventListener("keydown", (e) => {
    if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.isComposing) return;
    const p = (e.target as Element | null)?.closest?.<HTMLElement>("code[data-path], img[data-path]");
    if (p && !p.closest("a")) openPathFrom(e, p);
  });
}
