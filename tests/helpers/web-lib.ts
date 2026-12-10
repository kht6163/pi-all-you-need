// web/lib's modules (Stage 8.1g): the page's helpers, public/lib.js and lib.d before.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

export const WEB_LIB = join(ROOT, "web", "lib");
/**
 * web/lib's modules (absolute paths): core.ts, then the others in the byte order of their file names (web/core/lib-setup.ts
 * registers in that order).
 */
export function webLibFiles(dir = WEB_LIB): string[] {
  const rest = readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "core.ts")
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return ["core.ts", ...rest].map((f) => join(dir, f));
}
let lib: any;
/**
 * (Stage 11.4s) web/lib's helpers on one object, for the tests that read many (was web/lib/index.ts's PiaynLib): every
 * module's named exports (webLibFiles' order; a name two modules export is one value, tests/lib-exports.test.ts), after
 * the page's registrations (web/core/lib-setup.ts). The modules are the page's (one copy per process: require's cache).
 */
export function libObject(): any {
  if (lib) return lib;
  require(join(ROOT, "web", "core", "lib-setup.ts"));
  lib = Object.assign({}, ...webLibFiles().map((f) => require(f)));
  for (const k of ["api", "lateLib", "register"]) delete lib[k];
  return lib;
}
