// (Stage 8.8m, D429) The page before any feature (web/core/boot.ts imports this first): lib.js's pageApp
// (web/core/page/app.ts) makes the head, the stores' names, the lists, the open session, /api/me and the composer, and
// registers the page's own hub handlers, as app.js did while it loaded before the module bundle. Through window.PiaynLib,
// never by import: its modules' state (web/core/page/sessions.ts) is lib.js's, one copy.
(globalThis as unknown as { PiaynLib: { pageApp(): unknown } }).PiaynLib.pageApp();
