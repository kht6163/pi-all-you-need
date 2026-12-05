// (Stage 8.9i, D438) A test's stand-in features behind the page's ports (web/core/ports.ts): what a test put on
// window.PiaynBridge.provided until web/core/bridge.ts went. Each name of `names` is filled with a forwarder that reads
// `obj` when called (a test may set or swap obj[name] later; none: undefined, as an unfilled port). resetPorts() ends them.
import { fill, resetPorts } from "../../web/core/ports.ts";

export function standInPorts<T extends Record<string, any>>(obj: T, names: string[] = Object.keys(obj)): T {
  const p: Record<string, unknown> = {};
  for (const n of names) p[n] = (...a: unknown[]) => (typeof obj[n] === "function" ? obj[n](...a) : undefined);
  fill(p as never);
  return obj;
}
export { resetPorts };
