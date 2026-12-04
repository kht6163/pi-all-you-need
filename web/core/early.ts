// The page's modules besides web/lib (Stage 8.5a, D421; design 8.5 §2.2). Stage 8.8o (D433) put these on window.PiaynLib
// (was lib.js's entry); since 8.8v nothing in the page reads them there (each part imports them): the tests' list of them. pageStores: the page's one
// set of stores (app.js's STORE_VARS read and write them; the module bundle's web/core/store.ts gets the same objects);
// pageList: the sidebar's data actions over the `list` store (app.js makes it with its api); pageSession (Stage 8.6a, D424):
// the open session's actions over the `session` store (app.js makes it with its page effects). The composer's actions
// (Stage 8.7a, D427), the attachments (8.7b) and the model list (8.7d, D428): web/core/page/composer.ts and me.ts make the
// page's ones since Stage 8.8i. Gone with lib.js in 8.8.
export { pageStores } from "./stores.ts";
export { pageList } from "./list.ts";
export { pageSession } from "./session.ts";
export { pageDeviceCache } from "./device-cache.ts";
// (Stage 8.7j) the top bar's data: app.js makes the page's one while it loads (its status word is set then)
export { pageTopbar } from "./topbar.ts";
// (Stage 8.7c) the slash commands' runners (app.js puts them on App: App.command)
export { pageCommands } from "./commands.ts";
// (Stage 8.7i) this browser's display choices: app.js applies the saved ones while it loads (prefsInit); Settings > General
// sets them through the page's lent names (setTheme …; web/core/page-ref.ts)
export { prefsInit, setTheme, setShowThinking, setFoldActivity, setAppearance } from "./prefs.ts";
// (Stage 8.7i) a menu and the page's size (page-ref page.onViewportResize, followOpener; Stage 8.8p)
export { followOpener, onViewportResize } from "./viewport.ts";
// (Stage 8.8e, D429) the page's head: back stack, hub, SSE hub, api and the DOM helpers (app.js's first line takes them)
export { pageHead } from "./page-head.ts";
// (Stage 8.8i, D429) /api/me, the send gate, the sign-in marks, the model chip's names (pageMe); the composer and the
// attachments with their page listeners (pageComposerPart); the slash commands that read the model state (pageModelCommands)
export { pageMe } from "./page/me.ts";
export { pageComposerPart } from "./page/composer.ts";
export { pageModelCommands } from "./page/commands.ts";
// (Stage 8.8j, D429) the session lists, opening a session, the #hash route and a state's way (app.js takes them from one call)
export { pageSessions } from "./page/sessions.ts";
// (Stage 8.8m, D429) the page itself (was app.js): web/core/page-start.ts calls it before the features
export { pageApp } from "./page/app.ts";
