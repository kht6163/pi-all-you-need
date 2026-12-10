// The guards on the real public/ and the features' stylesheets. Fragment directories (Stage 3.0h) went with app.js and
// public/app.d (Stage 8.8m, D429); their joining (src/static.ts assetBody / fragmentFiles) and this file's checks of
// names declared twice across fragments (tests/helpers/load-order.ts) went in Stage 11.4n (AU2 #9): the page has one
// classic script, theme.js. (Stage 8.8l) app.css and css.d went: the stylesheet is web/styles/ and
// web/features/<f>/<f>.css, built (src/web-build.ts cssFiles). (Stage 8.1g) lib.js and lib.d went: web/lib, built. Run:
//   bun run t tests/fragments.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";
import { cssSource, pageScripts } from "./helpers/source.ts";
import { cssFiles } from "../src/web-build.ts";

const PUBLIC = join(ROOT, "public");

describe("guards", () => {
  test("public/: the page's scripts parse, none declares a top-level var (lib.js: web/lib, Stage 8.1g)", () => {
    const names = pageScripts().filter((n) => n !== "lib.js");
    expect(names).toEqual(["theme.js"]); // (the dictionaries: {{I18N_DICT}}, not a tag of the template)
    for (const n of names) {
      const src = readFileSync(join(PUBLIC, n), "utf8");
      expect(() => new Function(src)).not.toThrow();
      expect([n, /^var\s/m.test(src)]).toEqual([n, false]);
    }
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
});
