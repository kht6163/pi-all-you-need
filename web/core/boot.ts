// The page's boot (Stage 8.1d, D415; the boot itself since Stage 8.8m, D429, was app.js's last microtask): web/main.tsx
// imports this. The order (Stage 8.9e, D438; design 8.9 S1 §2.7):
//   the i18n runtime (web/core/i18n-page.ts: window.PiaynI18n, its locale; Stage 8.8o, D433)
//   -> the app's one root (web/core/app-root.tsx drawApp: the frame into #root, its places empty; the page and the
//      features find its nodes by id)
//   -> the page (web/core/page-start.ts: pageApp, one copy of the page modules' state)
//   -> every feature (virtual:features, web/features/*/index.ts by name; their top level registers: parts, entries,
//      hooks, SSE handlers, overlays, commands, ports, exposed names)
//   -> drawParts (one commit: every place's parts) -> the highlighting grammars' import starts (web/core/highlight.ts) -> window.PiaynBridge ({ provided }: the exposed names) and
//      window.__piayn (web/core/test-window-late.ts: its own lazy chunk since Stage 11.4i, put on once it is here)
//   -> the boot run (web/core/boot-run.ts): only once everything registered (the SSE hub takes a stream's handlers
//      when it opens, Stage 8.5c).
import "./i18n-page.ts";
import "./app-start.ts"; // (drawApp: the frame, drawn before the page and the features look for it)
import "./page-start.ts";
import { chunk } from "./chunk.ts"; // (Stage 8.8d, D435) a failed chunk import: "a new version" (its listener before any feature)
import "virtual:features";
import { bootRun } from "./boot-run.ts";
import { drawParts } from "./app-root.tsx";
import { loadHighlight } from "./highlight.ts";

drawParts();
void loadHighlight(); // (Stage 9.1h, D442) the highlighting grammars: code is drawn plain until they are here
void chunk(import("./test-window-late.ts")).then((m) => m.installTestWindow());
void bootRun((globalThis as any).__piaynPage);
