// Markdown, math and diagrams, and the paths in the log (Stage 8.6k; was app.js fillMarkdown, public/app.d/render.js
// and file-paths.js): markdown.ts fills a node with an answer's Markdown, render.ts draws its math (KaTeX) and diagrams
// (Mermaid in the sandboxed render frame) — both libraries load only when a node needs them — and paths.ts opens a
// path in the log in the viewer. React parts import these; the vanilla page (teams.js) and window.__piayn call them
// through what is provided here: fillMarkdown, renderRich, renderTheme, openPathFrom.
import { provide } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { fillMarkdown } from "./markdown.ts";
import { installPaths, openPathFrom } from "./paths.ts";
import { renderRich, renderTheme } from "./render.ts";

provide("fillMarkdown", fillMarkdown);
provide("renderRich", renderRich);
provide("renderTheme", renderTheme);
provide("openPathFrom", openPathFrom);

const log = typeof document !== "undefined" ? document.getElementById("log") : null;
if (page.has("on") && log) installPaths(log);
