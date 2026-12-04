// (Stage 8.9e, D438; was web/core/shell-start.ts, Stage 8.8t) The app's one root before anything looks for its nodes:
// web/core/boot.ts imports this right after the i18n runtime (the frame's texts are t()'s) and before the page
// (web/core/page-start.ts takes its nodes by id) and the features. Imported nowhere else.
import { drawApp } from "./app-root.tsx";

const root = typeof document !== "undefined" ? document.getElementById("root") : null;
if (root) drawApp(root);
