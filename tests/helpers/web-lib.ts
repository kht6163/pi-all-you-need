// web/lib's modules (Stage 8.1g): the page's helpers, public/lib.js and lib.d before.
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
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
 * webLibFiles with its types removed (Bun's transpiler) and its top-level `export`s dropped (Stage 8.8c/8.8f: the
 * helpers are named exports), its install(root) called in order, the module's `window` being `root`. A module's
 * `import { a, b } from "./m"` (Stage 8.8f: a feature's use of core's or another feature's helper) is the named exports
 * of that module's copy here, which is run (not installed) first. `tail`: code run after the installs, with every
 * module's named exports in scope by name (Stage 8.9a: core's helpers are in core-*.ts; the tests take REQUEST_ERRORS
 * and the register functions out so; a name two modules export is the later module's).
 */
export function runLibOn(root: any, tail = ""): any {
  const tr = new Bun.Transpiler({ loader: "ts" });
  const mods = new Map<string, any>(); // file → its exports (functions and consts: a snapshot is the value)
  const run = (f: string, seen: string[]): any => {
    const done = mods.get(f);
    if (done) return done;
    if (seen.includes(f)) throw new Error(`import cycle: ${[...seen, f].join(" → ")}`);
    let js = tr.transformSync(readFileSync(f, "utf8"));
    if (js.split("export function install(").length !== 2) throw new Error(`${f}: not one export function install(`);
    const { exports, imports } = tr.scan(js);
    const deps: any[] = [];
    // (the printer puts an import on one line of its own: `import { a, b as c } from "./m";`)
    js = js.replace(/^import \{([^}]*)\} from "\.\/([\w-]+)";$/gm, (_, names: string, m: string) => {
      deps.push(run(join(dirname(f), `${m}.ts`), [...seen, f]));
      return `const {${names.replace(/\bas\b/g, ":")}} = __deps[${deps.length - 1}];`;
    });
    if (deps.length !== imports.length) throw new Error(`${f}: imports not all of the form import { … } from "./m": ${imports.map((i) => i.path)}`);
    // (the printer puts a top-level statement at a line's start; none left afterwards)
    js = js.replace(/^export (?=(?:async )?function[ *]|const |let |var |class )/gm, "");
    // (Stage 8.8w2) `export { a, b };`: X.ts handing on what it took from X-first.ts (already locals, from its import)
    js = js.replace(/^export \{[^}]*\};$/gm, "");
    const left = tr.scan(js).exports;
    if (left.length) throw new Error(`${f}: exports left: ${left}`);
    const ex = new Function("window", "__deps", `${js}\nreturn { ${exports.join(", ")} };`)(root, deps);
    mods.set(f, ex);
    return ex;
  };
  for (const f of webLibFiles()) run(f, []).install(root);
  if (tail) {
    const all: Record<string, any> = Object.assign({}, ...mods.values());
    new Function("root", ...Object.keys(all), tail)(root, ...Object.values(all));
  }
  return root.PiaynLib;
}
