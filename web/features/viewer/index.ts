// The file viewer (Stage 2.4a; React since Stage 8.3d): GET /api/sessions/:id/view?path= (src/view.ts) in a modal
// drawn into index.html's #viewer, its inside a lazy chunk. What the vanilla page calls through bridgeCall: viewerOpen
// (an Archify card, window.__piayn.openFileViewer; a path in the log: web/features/rich, the Files tile, the Changes view
// import openViewer), viewerClose, viewerNow (web/features/design's Open in Design reads the open file). The login
// form and a hash change close it (overlay "viewer", the orders app.js had).
import { mount, overlay, provide, registerIsland } from "../../core/bridge.ts";
import { page } from "../../core/page-ref.ts";
import { closeViewer, openViewer, viewer, viewerNow } from "./store.ts";
import { ViewerHost } from "./ViewerHost.tsx";

registerIsland("viewer", ViewerHost);
provide("viewerOpen", openViewer);
provide("viewerClose", closeViewer);
provide("viewerNow", viewerNow);
provide("viewer", viewer);

const host = typeof document !== "undefined" ? document.getElementById("viewer") : null;
if (host) mount(host, "viewer", { host });
if (page.has("on")) overlay("viewer", () => closeViewer(), { login: 60, hashchange: 20 });
