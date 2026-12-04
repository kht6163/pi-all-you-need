// Settings > Extensions as a React settings tab (Stage 8.2b, D417): its pane fetched when the tab first shows, its data
// (store.ts) and what the page shares about the switches (shared.ts, Stage 8.7g: was app.d/extensions.js) in this chunk:
// the shared GET, an event's body parsed once, openExtension, the redraw of the cards a feature added to, and the
// streams' `event: extensions` (63) and `open` (73). "extensions" is the store itself (e2e: a card made stale by hand;
// __piayn.extBusy).
import { provide } from "../../core/bridge.ts";
import { settingsPane } from "../../core/settings.tsx";
import { extEventBody, extSwitches, extSwitchesLoad, openExtension, renderExtensions, startShared } from "./shared.ts";
import { extStore, onEvent, onStreamOpen, want } from "./store.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";

settingsPane("extensions", () => withCss("extensions", import("./ExtensionsPane.tsx")));
provide("extensions", extStore);
provide("extensionsEvent", onEvent);
provide("extensionsStreamOpen", onStreamOpen);
provide("extensionsWant", want);
provide("extensionsRedraw", renderExtensions);
provide("extSwitches", extSwitches);
provide("extSwitchesLoad", extSwitchesLoad);
provide("extEventBody", extEventBody);
provide("openExtension", openExtension);
if (page.has("onSse")) startShared();
