// (Stage 8.8t, D430) The page's frame before anything looks for it: web/core/boot.ts imports this right after the i18n
// runtime (its texts are t()'s) and before the page (web/core/page-start.ts takes its nodes by id) and the features
// (their top level mounts islands by id). Drawn into index.html's #root at once (flushSync). Imported nowhere else.
import { drawShell } from "./Shell.tsx";

const root = typeof document !== "undefined" ? document.getElementById("root") : null;
if (root) drawShell(root);
