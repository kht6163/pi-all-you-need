// (Stage 8.8n, D432) The page's i18n runtime: lib.js's entry imports this first (src/web-build.ts webPlugin), so
// window.PiaynI18n is made, its locale picked and the page's static texts applied before web/lib, app.js and the module
// bundle run (they read the global; web/core/i18n.ts). Not imported by the module bundle: one runtime per page.
import { installI18n } from "./i18n.ts";

if (typeof window !== "undefined" && window.document) installI18n(window as never);
