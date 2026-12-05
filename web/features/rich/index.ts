// Markdown, math and diagrams, and the paths in the log (Stage 8.6k; was app.js fillMarkdown, public/app.d/render.js
// and file-paths.js): markdown.ts fills a node with an answer's Markdown, render.ts draws its math (KaTeX) and diagrams
// (Mermaid in the sandboxed render frame) — both libraries load only when a node needs them — and paths.ts opens a
// path in the log in the viewer. React parts import these; window.__piayn calls renderTheme (exposed; Stage 8.9h:
// fillMarkdown, renderRich and openPathFrom had no reader left).
import { expose } from "../../core/test-window.ts";
import { page } from "../../core/page-ref.ts";
import { installPaths } from "./paths.ts";
import { renderTheme } from "./render.ts";

expose("renderTheme", renderTheme);

const log = typeof document !== "undefined" ? document.getElementById("log") : null;
if (page.has("on") && log) installPaths(log);
