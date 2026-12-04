// (Stage 8.8m, D429) The page before any feature (web/core/boot.ts imports this right after the i18n runtime): pageApp
// (web/core/page/app.ts) makes the head, the stores' names, the lists, the open session, /api/me and the composer, and
// registers the page's own hub handlers, as app.js did while it loaded before the module bundle.
// (Stage 8.8o, D433) lib.js (web/lib's classic IIFE with early.ts) is gone: web/lib and the page modules are this
// bundle's, one copy each (web/core/page/sessions.ts's module state, lib's registries and layerStack).
// (Stage 8.8v, D433) Every part imports the web/lib names it reads, so the page no longer loads web/lib/index.ts (the
// object of every helper, window.PiaynLib): first web/lib's registrations (./lib-setup.ts), then the page. The e2e's
// window.PiaynLib is web/core/test-window.ts's (the names the steps read).
import "./lib-setup.ts";
import { pageApp } from "./page/app.ts";

pageApp();
