// Fragment directories (Stage 3.0h, src/static.ts assetBody / fragmentFiles): app.js was served with public/app.d/*.js
// appended (gone with them in Stage 8.8m, D429). (Stage 8.8l) app.css and
// css.d went: the stylesheet is web/styles/ and web/features/<f>/<f>.css, built (src/web-build.ts cssFiles). (Stage 8.1g) lib.js and lib.d went: lib.js is web/lib built (tests/web-lib.test.ts, web-build.test.ts).
// The guards on the real public/: every script parses, no top-level name is declared twice across the page's scripts and
// their fragments (git merges two branches that each add one without a conflict). Run:
//   bun test tests/fragments.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fragmentFiles } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";
import { loadTimeReads } from "./helpers/load-order.ts";
import { cssSource, pageScripts } from "./helpers/source.ts";
import { cssFiles } from "../src/web-build.ts";

const PUBLIC = join(ROOT, "public");
// (Stage 8.8m, D429) the serving of fragment directories went with public/app.d (src/static.ts FRAGMENT_DIRS is empty:
// app.js is web/core/page/app.ts, in the module bundle since Stage 8.8o)

// ---- the guards
type Unit = { name: string; src: string };
/**
 * The page's scripts in index.html's order (derived: tests/helpers/source.ts pageScripts, Stage 3.0t), each followed by
 * its fragments, each fragment its own unit (tests/unit-ui-lib.test.ts pins that order; tests/ui-sources.test.ts checks
 * that it holds every script asset).
 */
function pageUnits(dir = PUBLIC): Unit[] {
  return pageScripts(dir).filter((n) => n !== "lib.js").flatMap((base) => [base, ...fragmentFiles(dir, base)]).map((f) => ({ name: f, src: readFileSync(join(dir, f), "utf8") }));
}
const FUNCTION = /^(?:async\s+)?function\s*\*?\s*([\w$]+)/gm;
const TOP_DECL = /^(?:(?:async\s+)?function\b|(?:const|let|var|class)\b)/m;
const STRICT = /^(?:\s*\/\/[^\n]*\n)*\s*"use strict";/;
/**
 * Load-time reads loadTimeReads() reports that never run (Stage 5.7a; none since Stage 8.7a: the composer's load-time
 * setBusyMode is web/core/composer.ts loadMode).
 */
const LOAD_READS_OK: RegExp[] = [];
/**
 * The problems of a list of scripts that share one global scope: one that does not parse; a let/const/class name
 * declared twice (all scripts up to it in one function body: JSC names the duplicate); a function declared twice
 * (that parses: the later one silently wins), found by the declarations at column 0 (the code's style for top-level
 * functions); a top-level var (it could shadow a function silently too); a lib.d fragment with a top-level declaration.
 * (Stage 5.1n) The scripts are parsed together once; only when that fails is every prefix parsed to name the unit: a
 * prefix for each unit is quadratic (about 165 MB of parsing for the page's 2.7 MB at 96 units, 1.6 s alone and past
 * bun's 5 s under load). `parse` is for the test that counts the work.
 */
function problems(units: Unit[], parse: (src: string) => unknown = (src) => new Function(src)): string[] {
  const out: string[] = [];
  const joined = (u: Unit) => u.src + (u.src.endsWith("\n") ? "" : "\n") + ";\n"; // joined as assetBody joins them
  const alone = units.map((u) => { try { parse(u.src); return null; } catch (e: any) { return e.message as string; } });
  // a duplicate declaration fails every prefix that holds both: when the whole parses, every prefix does
  let together = true;
  try { parse(units.filter((_, i) => alone[i] === null).map(joined).join("")); } catch { together = false; }
  let acc = "";
  const seen = new Map<string, string>();
  for (const [i, u] of units.entries()) {
    if (alone[i] !== null) { out.push(`${u.name}: ${alone[i]}`); continue; }
    if (!together) try { parse(acc + u.src); } catch (e: any) { out.push(`${u.name}: ${e.message} (with the scripts before it)`); }
    acc += joined(u);
    for (const m of u.src.matchAll(FUNCTION)) {
      const other = seen.get(m[1]!);
      if (other !== undefined) out.push(`${u.name}: function ${m[1]} is declared in ${other} too`);
      else seen.set(m[1]!, u.name);
    }
    if (/^var\s/m.test(u.src)) out.push(`${u.name}: a top-level var`);
    if (u.name.startsWith("lib.d/") && TOP_DECL.test(u.src)) out.push(`${u.name}: a top-level declaration (a lib.d fragment is one IIFE)`);
    // strict in the page (lib.js's "use strict" covers the whole asset); loadLib() runs a fragment as its own module
    if (u.name.startsWith("lib.d/") && !STRICT.test(u.src)) out.push(`${u.name}: no "use strict" at the top (loadLib would run it sloppy)`);
  }
  return out;
}

describe("guards", () => {
  test("public/: the page's scripts and their fragments parse, no top-level name twice (lib.js: web/lib, Stage 8.1g)", () => {
    const units = pageUnits();
    expect(units.map((u) => u.name)).toEqual(["theme.js"]); // (the dictionaries: {{I18N_DICT}}, not a tag of the template; app.js and app.d went in Stage 8.8m)
    expect(problems(units)).toEqual([]);
    expect(cssSource().length).toBeGreaterThan(0);
  });

  test("the features' stylesheets (Stage 5.3a; web/features/<f>/<f>.css since 8.8l): a class's own rule (\".x{\" at the line's start) is in one feature's file only (think-chip's .tm-head won over teams' and stacked a team message's head)", () => {
    // the files come in the folders' order (src/web-build.ts cssFiles), so a later one's rule for the same class wins property by property
    const owner = new Map<string, string[]>();
    for (const { feature: f, file } of cssFiles(ROOT).filter((x) => x.feature)) {
      for (const line of readFileSync(file, "utf8").split("\n")) {
        const m = /^([^@/{}\s][^{]*)\{/.exec(line);
        if (!m) continue;
        for (const sel of m[1]!.split(",")) {
          const c = /^\.([\w-]+)$/.exec(sel.trim())?.[1];
          if (c && !(owner.get(c) ?? []).includes(f)) owner.set(c, [...(owner.get(c) ?? []), f]);
        }
      }
    }
    expect(owner.size).toBeGreaterThan(100);
    expect([...owner].filter(([, fs]) => fs.length > 1).map(([c, fs]) => `.${c}: ${fs.join(", ")}`)).toEqual([]);
  });

  test("problems(): catches a name declared twice across a base file and a fragment, across fragments, and across lib and app", () => {
    const app = { name: "app.js", src: '"use strict";\nlet current = null;\nconst { a, b } = window.PiaynLib;\nfunction render() {}\n' };
    expect(problems([app, { name: "app.d/x.js", src: "function helper() {}\n" }])).toEqual([]);
    expect(problems([app, { name: "app.d/x.js", src: "let current;\n" }])).toEqual(["app.d/x.js: Cannot declare a let variable twice: 'current'. (with the scripts before it)"]);
    expect(problems([app, { name: "app.d/x.js", src: "const { b } = window.PiaynLib;\n" }])[0]).toContain("'b'");
    expect(problems([app, { name: "app.d/x.js", src: "function current() {}\n" }])[0]).toContain("'current'");
    expect(problems([app, { name: "app.d/x.js", src: "async function render() {}\n" }])).toEqual(["app.d/x.js: function render is declared in app.js too"]);
    expect(problems([app, { name: "app.d/x.js", src: "function f() {}\n" }, { name: "app.d/y.js", src: "function f() {}\n" }])).toEqual(["app.d/y.js: function f is declared in app.d/x.js too"]);
    expect(problems([{ name: "lib.d/x.js", src: '"use strict";\nconst shared = 1;\n' }, app, { name: "app.d/z.js", src: "const shared = 2;\n" }]))
      .toEqual(["lib.d/x.js: a top-level declaration (a lib.d fragment is one IIFE)", "app.d/z.js: Cannot declare a const variable twice: 'shared'. (with the scripts before it)"]);
    const iife = '(function (root) {\n  const api = root.PiaynLib;\n  function inner() {}\n})(globalThis);\n';
    expect(problems([{ name: "lib.d/x.js", src: `// x: a feature\n"use strict";\n${iife}` }])).toEqual([]);
    expect(problems([{ name: "lib.d/x.js", src: iife }])).toEqual(['lib.d/x.js: no "use strict" at the top (loadLib would run it sloppy)']);
    expect(problems([app, { name: "app.d/v.js", src: "var render;\n" }])).toEqual(["app.d/v.js: a top-level var"]);
    expect(problems([app, { name: "app.d/bad.js", src: "function (\n" }])[0]).toStartWith("app.d/bad.js: ");
    // a duplicate after a script that does not parse: still named, the broken one left out of the prefix
    expect(problems([app, { name: "app.d/bad.js", src: "function (\n" }, { name: "app.d/x.js", src: "let current;\n" }]).slice(1))
      .toEqual(["app.d/x.js: Cannot declare a let variable twice: 'current'. (with the scripts before it)"]);
  });

  test("loadTimeReads(): direct reads and the calls made at load, followed; what only defines a function, a local of the same name and a read after the declaration are not reads", () => {
    const app = (src: string) => ({ name: "app.js", src });
    const frag = (src: string) => ({ name: "app.d/y.js", src });
    expect(loadTimeReads([app("syncY();\nfunction syncY() { return y + 1; }\n"), frag("const y = 2;\n")])).toEqual(["app.js: syncY() -> y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("const a = y;\n"), frag("let y = 2;\n")])).toEqual(["app.js: y (declared in app.d/y.js)"]);
    // transitively, through a const bound to a function, an immediately invoked one, a callback run at once, a class
    expect(loadTimeReads([app("const h = () => g();\nfunction g() { return [y]; }\nh();\n"), frag("const y = 2;\n")])).toEqual(["app.js: h() -> g() -> y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("(() => { y; })();\n"), frag("const y = 2;\n")])).toEqual(["app.js: y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("[1].forEach(() => y);\nconst m = new Promise(() => Y);\n"), frag("const y = 2;\nclass Y {}\n")])).toEqual(["app.js: y (declared in app.d/y.js)", "app.js: Y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("const o = { y };\n"), frag("const y = 2;\n")])).toEqual(["app.js: y (declared in app.d/y.js)"]);
    expect(loadTimeReads([app("const a = a + 1;\n")])).toEqual(["app.js: a (declared in app.js)"]);
    // not reads at load: a function defined, a callback for later, a local or a parameter named the same, a property
    expect(loadTimeReads([app([
      "function later() { return y; }", "const f = () => y;", "addEventListener(\"load\", () => y);", "setTimeout(later);",
      "function own(y) { const z = y; return z; }", "function local() { const y = 1; return y; }", "own(1); local();",
      "const p = { y: 1 }; p.y; queueMicrotask(async () => { y; });", "",
    ].join("\n")), frag("const y = 2;\nlater(); f();\n")])).toEqual([]);
    // the boot's order: a fragment reads what app.js declared, after it
    expect(loadTimeReads([app("const x = 1;\n"), frag("const y = x;\n")])).toEqual([]);
  });

  // (the real-page example of a cut section caught by loadTimeReads - app.js's composer section and its const text, read
  // while the scripts before it load - went with that section, Stage 8.7a, D427; no section of app.js is read at load by
  // the scripts before it any more after Stage 8.7g: the guard's own cases are the synthetic ones above)

  test("problems(): the parsing grows with the page, not with its square (Stage 5.1n: the public/ guard ran past 5 s under load)", () => {
    const units: Unit[] = Array.from({ length: 100 }, (_, i) => ({ name: `app.d/f${i}.js`, src: `function f${i}() { return ${"1 + ".repeat(200)}1; }\n` }));
    const total = units.reduce((n, u) => n + u.src.length, 0);
    let parsed = 0;
    const counting = (src: string) => { parsed += src.length; return new Function(src); };
    expect(problems(units, counting)).toEqual([]);
    expect(parsed / total).toBeLessThan(3); // each alone, then all together once (a prefix per unit: about 50 times)
    // a duplicate still costs the prefixes, and is named
    parsed = 0;
    expect(problems([...units, { name: "app.d/dup.js", src: "function g() {}\nlet f0;\n" }], counting)).toEqual(["app.d/dup.js: Cannot declare a let variable twice: 'f0'. (with the scripts before it)"]);
  });
});
