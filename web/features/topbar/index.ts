// The top bar as React (Stage 8.7j; design 8.5 §4.4 C3): the project chip, the title button, the archived and branch
// pills and the status word, each drawn at once (mountComponentNow: app.js's boot and the e2e read them as soon as the
// page shows) in its place in index.html's static header (Topbar.tsx). Their data is the `topbar` store, written by
// web/core/topbar.ts (lib.js; app.js makes the page's one: setStatus, syncHeader are one-line adapters). Gone from the
// hooks: relocalize 40 (the status word), 80 (the title's "New session") and 275 (the branch pill's hint): useT.
import { part } from "../../core/places.tsx";
import { fill } from "../../core/ports.ts";
import { showProject } from "./actions.ts";
import { Pills, ProjectChip, Status, TitleButton } from "./Topbar.tsx";

fill({ showProject });
// (Stage 8.9e, D438) the frame's hosts; no props, as before
const none = () => ({});
part("proj-chip-host", ProjectChip, { props: none });
part("title-host", TitleButton, { props: none });
part("tb-pills", Pills, { props: none });
part("status-pill", Status, { props: none });
