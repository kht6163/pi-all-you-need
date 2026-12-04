// web/lib's modules (Stage 8.1g): the page's helpers, public/lib.js and lib.d before.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./env.ts";

export const WEB_LIB = join(ROOT, "web", "lib");
/**
 * web/lib's modules in install order (absolute paths): core.ts, then the others in the byte order of their file names,
 * index.ts left out. tests/web-lib.test.ts checks that index.ts installs them so.
 */
export function webLibFiles(dir = WEB_LIB): string[] {
  const rest = readdirSync(dir).filter((f) => f.endsWith(".ts") && f !== "index.ts" && f !== "core.ts")
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  return ["core.ts", ...rest].map((f) => join(dir, f));
}
/**
 * Runs a fresh copy of the lib on `root` (its own PiaynLib, the page's and the tests' untouched): each module of
 * webLibFiles with its types removed (Bun's transpiler) and its top-level `export`s dropped (Stage 8.8c: core's helpers
 * are named exports), its install(root) called in order, the module's `window` being `root`. `coreTail`: code run inside
 * core's install right after it sets root.PiaynLib (it sees core's module scope: the tests take REQUEST_ERRORS and the
 * register functions out so).
 */
export function runLibOn(root: any, coreTail = ""): any {
  const tr = new Bun.Transpiler({ loader: "ts" });
  const anchor = "root.PiaynLib = api;";
  for (const f of webLibFiles()) {
    let js = tr.transformSync(readFileSync(f, "utf8"));
    if (js.split("export function install(").length !== 2) throw new Error(`${f}: not one export function install(`);
    // (the printer puts a top-level statement at a line's start; none left afterwards)
    js = js.replace(/^export (?=(?:async )?function[ *]|const |let |var |class )/gm, "");
    const left = tr.scan(js).exports;
    if (left.length) throw new Error(`${f}: exports left: ${left}`);
    if (coreTail && f.endsWith("/core.ts")) {
      if (js.split(anchor).length !== 2) throw new Error(`${f}: not one ${anchor}`);
      js = js.replace(anchor, () => `${anchor} ${coreTail}`);
    }
    new Function("window", `${js}\ninstall(window);`)(root);
  }
  return root.PiaynLib;
}
