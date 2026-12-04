// Settings > Extensions as a React settings tab (Stage 8.2b, D417): its pane fetched when the tab first shows, its data
// (store.ts) and what the page shares about the switches (shared.ts, Stage 8.7g: was app.d/extensions.js) in this chunk:
// the shared GET, an event's body parsed once, openExtension, the redraw of the cards a feature added to, and the
// streams' `event: extensions` (63) and `open` (73). "extensions" is the store itself (e2e: a card made stale by hand;
// __piayn.extBusy).
import { fill } from "../../core/ports.ts";
import { expose } from "../../core/test-window.ts";
import { settingsPane } from "../../core/settings.tsx";
import { extEventBody, extSwitches, extSwitchesLoad, openExtension, startShared } from "./shared.ts";
import { extStore } from "./store.ts";
import { withCss } from "../../core/css.ts";
import { page } from "../../core/page-ref.ts";

settingsPane("extensions", () => withCss("extensions", import("./ExtensionsPane.tsx")));
// (Stage 8.9g, D438) the page lends these to the features (web/core/page/lent.ts); the e2e reads the store, the GET under way and openExtension
fill({ extEventBody, extSwitches, openExtension });
expose("extensions", extStore);
expose("extSwitchesLoad", extSwitchesLoad);
expose("openExtension", openExtension);
if (page.has("onSse")) startShared();
