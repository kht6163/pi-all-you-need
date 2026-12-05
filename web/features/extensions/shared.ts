// What the page shares about the switches (Stage 3.1a, 5.3k; was public/app.d/extensions.js until Stage 8.7g): the GET
// of the switches everyone asks for while one is under way and an `event: extensions` body parsed once (./switches.ts),
// openExtension, and the tab's stream handlers. In the first chunk. The features import them (Stage 9.0b; the page lent
// them as page.x until then).
import { sse } from "../../core/sse.ts";
import { extEventBody, extSwitches, extSwitchesLoad, setSwitchesStandIn } from "./switches.ts";
import { onEvent, onStreamOpen, redraw, want } from "./store.ts";
import { page } from "../../core/page-ref.ts";

export { extEventBody, extSwitches, extSwitchesLoad, setSwitchesStandIn };

/** Settings > Extensions with one switch's card in view and its chosen option focused (e.g. MCP's "turn it on" link). */
export let openExtension = (id: string): void => {
  want(id); // (the tab's store; its list, when it shows, finds the card)
  page.openSettings("extensions");
};
let real: typeof openExtension | undefined;
/** A test's stand-in for openExtension (null: back to the real one; the binding reassigned, the setter not in the bundle). */
export function setOpenExtensionStandIn(f: typeof openExtension | null): void { real ??= openExtension; openExtension = f ?? real; }

/** (Stage 8.2b) The cards a feature added to (extCard) drawn again at once: background's limit after a save or a read. */
export const renderExtensions = (): void => redraw();

/** Registers the tab's stream handlers at extensions.js's numbers (once per page, the feature's index.ts). */
export function startShared(): void {
  // `event: extensions` {extensions, rev, boot} (Stage 3.2e): the list changed here or elsewhere; the store takes it when newer
  sse("extensions", (ev) => { const body = extEventBody(ev); if (body) onEvent(body); }, 63);
  // a stream opened or reconnected: an event sent while it was down is not sent again (the tab, when it shows, loads)
  sse("open", () => onStreamOpen(), 73);
}
