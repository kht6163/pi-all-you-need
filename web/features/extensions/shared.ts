// What the page shares about the switches (Stage 3.1a, 5.3k; was public/app.d/extensions.js until Stage 8.7g): the GET
// of the switches everyone asks for while one is under way, an `event: extensions` body parsed once, openExtension, and
// the tab's stream handlers. In the first chunk. Provided (extensions/index.ts): app.d/mcp.js asks bridgeCall, the
// React features that read them through PiaynBridge.legacy get them from bridge.js's legacy (spend imports them, 8.7f).
import { api } from "../../core/api.ts";
import { sse } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { onEvent, onStreamOpen, redraw, want } from "./store.ts";

let switchesLoad: Promise<unknown> | null = null;
/**
 * GET /api/extensions for everyone who asks while one is under way (Stage 5.3k, review fe-perf §2): the features that read
 * their switch when a stream opens (push, spend, session-tags, design), ssh's first look and this tab's load, so a
 * stream's open sends one, not one each. Shared only while it runs; each caller keeps its own guard against an older
 * answer (a seq, the list's revision). The answer is read, never changed.
 */
export function extSwitches(): Promise<unknown> {
  if (!switchesLoad) {
    const p = api("/api/extensions");
    switchesLoad = p;
    const done = () => { if (switchesLoad === p) switchesLoad = null; };
    p.then(done, done);
  }
  return switchesLoad;
}
/** The GET under way (window.__piayn.extSwitchesLoad: the e2e waits for a quiet moment), else null. */
export const extSwitchesLoad = (): Promise<unknown> | null => switchesLoad;

const bodies = new WeakMap<object, unknown>();
/** An `event: extensions` body, parsed once for all its handlers (Stage 5.3k; ten features listen): null when it is not JSON. */
export function extEventBody(ev: { data?: unknown }): any {
  if (!ev || typeof ev !== "object") return null;
  if (!bodies.has(ev)) {
    let body: unknown = null;
    try { body = JSON.parse(String(ev.data)); } catch {}
    bodies.set(ev, body);
  }
  return bodies.get(ev);
}

/** Settings > Extensions with one switch's card in view and its chosen option focused (e.g. MCP's "turn it on" link). */
export function openExtension(id: string): void {
  want(id); // (the tab's store; its list, when it shows, finds the card)
  (legacy().openSettings as ((tab: string) => void) | undefined)?.("extensions");
}

/** (Stage 8.2b) The cards a feature added to (extCard) drawn again at once: background's limit after a save or a read. */
export const renderExtensions = (): void => redraw();

/** Registers the tab's stream handlers at extensions.js's numbers (once per page, the feature's index.ts). */
export function startShared(): void {
  // `event: extensions` {extensions, rev, boot} (Stage 3.2e): the list changed here or elsewhere; the store takes it when newer
  sse("extensions", (ev) => { const body = extEventBody(ev); if (body) onEvent(body); }, 63);
  // a stream opened or reconnected: an event sent while it was down is not sent again (the tab, when it shows, loads)
  sse("open", () => onStreamOpen(), 73);
}
