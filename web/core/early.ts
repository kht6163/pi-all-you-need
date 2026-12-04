// What lib.js gives the vanilla app besides web/lib (Stage 8.5a, D421; design 8.5 §2.2): src/web-build.ts's lib entry
// puts these on window.PiaynLib after web/lib's modules, so they exist before app.js runs. pageStores: the page's one
// set of stores (app.js's STORE_VARS read and write them; the module bundle's web/core/store.ts gets the same objects);
// pageList: the sidebar's data actions over the `list` store (app.js makes it with its api); pageSession (Stage 8.6a, D424):
// the open session's actions over the `session` store (app.js makes it with its page effects). pageComposer (Stage 8.7a, D427): the composer's
// actions over the `composer` store (app.js makes it with its page effects). pageModels (Stage 8.7d, D428): the model list and the chip's model over the `me`
// store. Gone with lib.js in 8.8.
export { pageStores } from "./stores.ts";
export { pageList } from "./list.ts";
export { pageSession } from "./session.ts";
export { pageDeviceCache } from "./device-cache.ts";
export { pageComposer } from "./composer.ts";
// (Stage 8.7b) the drafts' attachments over the `composer` store (app.js makes them: the send, a paste, PiP's images)
export { pageAttachments } from "./attachments.ts";
// (Stage 8.7j) the top bar's data: app.js makes the page's one while it loads (its status word is set then)
export { pageTopbar } from "./topbar.ts";
// (Stage 8.7c) the slash commands' runners (app.js puts them on App: App.command)
export { pageCommands } from "./commands.ts";
// (Stage 8.7i) this browser's display choices: app.js applies the saved ones while it loads (prefsInit); Settings > General
// sets them through app.d/bridge.js's legacy names (setTheme …)
export { prefsInit, setTheme, setShowThinking, setFoldActivity, setAppearance } from "./prefs.ts";
// (Stage 8.7i) a menu and the page's size (legacy().onViewportResize, followOpener)
export { followOpener, onViewportResize } from "./viewport.ts";
export { pageModels } from "./models.ts";
// (Stage 8.8e, D429) the page's head: back stack, hub, SSE hub, api and the DOM helpers (app.js's first line takes them)
export { pageHead } from "./page-head.ts";
