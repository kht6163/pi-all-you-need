// ---- paths in the log open the file viewer (Stage 2.4a; TS since Stage 8.6k, was public/app.d/file-paths.js and the
// first branch of app.js's delegated click on #log; the viewer itself: web/features/viewer). Inline code in an answer
// that looksLikePath (marked by lib renderMarkdown: code[data-path], an image's img[data-path]) and the read / write /
// edit cards' paths (web/features/transcript items.tsx Target, lib markPath) open it, relative to the session's folder:
// a click or Enter / Space. Inside a link, the link wins. Delegated on #log (the live rows in #col and the earlier ones
// in #hist).
import { openViewer } from "../viewer/store.ts";
import { splitLine } from "../../lib/core-paths.ts";

/** A path in the log (an answer's inline code or image, a tool card's path): opened in the viewer. */
export function openPathFrom(e: Event, p: HTMLElement): void {
  e.preventDefault(); // a tool card's path is inside its <summary>: no toggle
  const sel = getSelection();
  if (sel && sel.toString() && sel.containsNode(p, true)) return; // selecting the text, not opening it
  e.stopPropagation();
  const { path, line } = splitLine(p.dataset.path) as { path: string; line: number };
  openViewer(path, line, nearFolders(p));
}

/** How many folders a bare name is looked for in (one GET /view each). */
const NEAR_MAX = 8;

/**
 * (Stage 11.1n) The folders the other paths of `p`'s row (an answer, a tool card) name, where a bare name (no "/") of
 * it may be: a folder's path (`docs/plan/`) or a file's folder (`docs/plan/a.md`), the nearest before `p` first, then
 * the ones after it; no line suffix, no repeats, not the top ("", "/", ".": the name as written is looked for there).
 */
export function nearFolders(p: HTMLElement): string[] {
  const row = p.closest("[data-key]") ?? p.parentElement;
  if (!row) return [];
  const all = [...row.querySelectorAll<HTMLElement>("[data-path]")];
  const i = all.indexOf(p);
  const out: string[] = [];
  for (const n of [...all.slice(0, Math.max(i, 0)).reverse(), ...all.slice(i + 1)]) {
    const { path } = splitLine(n.dataset.path) as { path: string; line: number };
    const dir = path.endsWith("/") ? path.replace(/\/+$/, "") : path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    if (dir && dir !== "." && !out.includes(dir)) out.push(dir);
    if (out.length >= NEAR_MAX) break;
  }
  return out;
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
