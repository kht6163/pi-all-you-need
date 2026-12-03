// Settings > Extensions as a React settings tab (Stage 8.2b, D417): drawn into index.html's #st-extensions, its pane
// fetched when the tab first shows; its data (store.ts) in this chunk. What the vanilla page calls (app.d/extensions.js
// bridgeCall): the stream's `event: extensions` and `open`, openExtension's card, renderExtensions' redraw of the cards
// a vanilla feature added to. "extensions" is the store itself (e2e: a card made stale by hand; __piayn.extBusy).
import { provide } from "../../core/bridge.ts";
import { settingsPane } from "../../core/settings.tsx";
import { extStore, onEvent, onStreamOpen, redraw, want } from "./store.ts";

settingsPane("extensions", () => import("./ExtensionsPane.tsx"));
provide("extensions", extStore);
provide("extensionsEvent", onEvent);
provide("extensionsStreamOpen", onStreamOpen);
provide("extensionsWant", want);
provide("extensionsRedraw", redraw);
