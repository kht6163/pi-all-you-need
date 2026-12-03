// The file viewer (Stage 2.4a; React since Stage 8.3d): GET /api/sessions/:id/view?path= (src/view.ts) in a modal
// drawn into index.html's #viewer, its inside a lazy chunk. What the vanilla page calls (app.d/file-paths.js through
// bridgeCall): viewerOpen (a path in the transcript, a tool card, an Archify card, the Files tile, the Changes view,
// window.__piayn.openFileViewer), viewerClose, viewerNow (design.js's Open in Design reads the open file). The login
// form and a hash change close it (overlay "viewer", the orders app.js had).
import { mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { closeViewer, openViewer, viewer, viewerNow, viewerOpener } from "./store.ts";
import { ViewerHost } from "./ViewerHost.tsx";

registerIsland("viewer", ViewerHost);
provide("viewerOpen", openViewer);
provide("viewerClose", closeViewer);
provide("viewerNow", viewerNow);
provide("viewerOpener", viewerOpener);
provide("viewer", viewer);

const host = typeof document !== "undefined" ? document.getElementById("viewer") : null;
if (host) mount(host, "viewer", { host });
if (legacy().on) overlay("viewer", () => closeViewer(), { login: 60, hashchange: 20 });
