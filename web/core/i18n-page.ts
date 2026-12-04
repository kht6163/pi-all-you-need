// (Stage 8.8n, D432) The page's i18n runtime: web/core/boot.ts imports this first (Stage 8.8o, D433: was lib.js's
// entry's first import), so window.PiaynI18n is made, its locale picked and the page's static texts applied before
// web/lib, the page (web/core/page-start.ts) and the features run (they read the global; web/core/i18n.ts). Imported
// nowhere else: one runtime per page.
import { installI18n } from "./i18n.ts";

if (typeof window !== "undefined" && window.document) installI18n(window as never);
