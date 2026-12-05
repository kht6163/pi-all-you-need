// The switches as everyone reads them (Stage 3.1a, 5.3k; Stage 9.0b: out of shared.ts so that ./store.ts can import it
// without a cycle): the GET of the switches everyone asks for while one is under way, and an `event: extensions` body
// parsed once. In the first chunk. The features import these (until Stage 9.0b the page lent them: page.extSwitches).
// A test puts its own with setSwitchesStandIn (null: the real ones): the exported bindings are reassigned, so the page's
// code has no check (the setter is not in the bundle).
import { api } from "../../core/api.ts";

let switchesLoad: Promise<unknown> | null = null;
/**
 * GET /api/extensions for everyone who asks while one is under way (Stage 5.3k, review fe-perf §2): the features that read
 * their switch when a stream opens (push, spend, session-tags, design), ssh's first look and this tab's load, so a
 * stream's open sends one, not one each. Shared only while it runs; each caller keeps its own guard against an older
 * answer (a seq, the list's revision). The answer is read, never changed.
 */
export let extSwitches = (): Promise<any> => {
  if (!switchesLoad) {
    const p = api("/api/extensions");
    switchesLoad = p;
    const done = () => { if (switchesLoad === p) switchesLoad = null; };
    p.then(done, done);
  }
  return switchesLoad;
};
/** The GET under way (window.__piayn.extSwitchesLoad: the e2e waits for a quiet moment), else null. */
export const extSwitchesLoad = (): Promise<unknown> | null => switchesLoad;

const bodies = new WeakMap<object, unknown>();
/** An `event: extensions` body, parsed once for all its handlers (Stage 5.3k; ten features listen): null when it is not JSON. */
export let extEventBody = (ev: unknown): any => {
  if (!ev || typeof ev !== "object") return null;
  if (!bodies.has(ev)) {
    let body: unknown = null;
    try { body = JSON.parse(String((ev as { data?: unknown }).data)); } catch {}
    bodies.set(ev, body);
  }
  return bodies.get(ev);
};

/** A test's stand-ins for extSwitches / extEventBody (null: back to the real ones; a name not given: the real one). */
export function setSwitchesStandIn(o: { extSwitches?: () => Promise<any>; extEventBody?: (ev: unknown) => any } | null): void {
  real ??= { extSwitches, extEventBody };
  extSwitches = o?.extSwitches ?? real.extSwitches;
  extEventBody = o?.extEventBody ?? real.extEventBody;
}
let real: { extSwitches: typeof extSwitches; extEventBody: typeof extEventBody } | undefined;
