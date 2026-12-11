// related: whole-tree web/ public/
// Derived source lists (Stage 3.0t): the lints over UI sources (no HTML parsing, no hard-coded Hangul, no confirm(), ...)
// loop over tests/helpers/source.ts uiSources / uiCode / uiScripts / pageScripts, which come from src/static.ts
// STATIC_ASSETS, the fragment directories and index.html, not from a list in the test. These tests keep that derivation
// honest: every JS/CSS file under public/ is served (so it is in the lists), the dictionaries on disk are the locales,
// index.html loads every script asset once, and a new fragment is picked up without editing anything. Run:
//   bun test tests/ui-sources.test.ts
import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { I18N_LOCALES, STATIC_ASSETS } from "../src/static.ts";
import { cssFiles } from "../src/web-build.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { libText, pageScripts, uiCode, uiScripts, uiSources, unservedPublicFiles } from "./helpers/source.ts";

const PUBLIC = join(ROOT, "public");
const tmp = tmpHome("piayn-uisrc-");
/** The lists' names (what the lints call each source; not its text): uiSources, uiCode, uiScripts. */
function listNames(): string[][] {
  const out: string[][] = [];
  for (const list of [uiSources(), uiCode(), uiScripts()]) { const n: string[] = []; for (const { name } of list) n.push(name); out.push(n); }
  return out;
}

describe("derived UI source lists (src/static.ts STATIC_ASSETS)", () => {
  test("every JS / CSS / HTML file under public/ is served: an asset, a fragment of one, or index.html", () => {
    expect(unservedPublicFiles()).toEqual([]);
    for (const n of STATIC_ASSETS) expect([n, readFileSync(join(PUBLIC, n)).length > 0]).toEqual([n, true]);
    // (Stage 8.8o, D433) web/lib is in the module bundle (no lib.js asset); its sources stay the lints' first source
    expect([STATIC_ASSETS.includes("lib.js"), listNames()[0]![0]]).toEqual([false, "lib.js"]);
    expect(uiSources()[0]!.src.length).toBe(libText().length); // (its text: web/lib's)
  });

  test("(Stage 8.8l, D432) every .css under web/ is a stylesheet source (src/web-build.ts cssFiles: web/styles/'s five (parts.css: Stage 9.8b, glass.css: Stage 9.8d), then a feature folder's own <f>.css): none built in silently left out", () => {
    const all = (readdirSync(join(ROOT, "web"), { recursive: true }) as string[]).filter((f) => f.endsWith(".css")).map((f) => join(ROOT, "web", f)).sort();
    const listed = cssFiles(ROOT).map((f) => f.file);
    expect([...listed].sort()).toEqual(all);
    expect(listed.slice(0, 5).map((f) => f.slice(ROOT.length + 1))).toEqual(["web/styles/tokens.css", "web/styles/base.css", "web/styles/shell.css", "web/styles/parts.css", "web/styles/glass.css"]);
    expect(cssFiles(ROOT).slice(5).every((f) => f.file === join(ROOT, "web/features", f.feature, `${f.feature}.css`))).toBe(true);
  });

  test("the dictionaries on disk (public/i18n/*.js) are exactly I18N_LOCALES", () => {
    const onDisk = readdirSync(join(PUBLIC, "i18n")).filter((f) => f.endsWith(".js") && !f.startsWith(".")).map((f) => f.slice(0, -3));
    expect(onDisk.sort()).toEqual([...I18N_LOCALES].sort());
    expect(STATIC_ASSETS.filter((n) => n.startsWith("i18n/"))).toEqual(I18N_LOCALES.map((l) => `i18n/${l}.js`));
  });

  test("index.html loads every script asset exactly once and the web build's first stylesheet in its head ({{WEB_CSS}}, Stage 8.8l); theme.js the only one (app.js went in Stage 8.8m, lib.js in 8.8o)", () => {
    const scripts = pageScripts();
    // (the dictionaries: one per page, src/static.ts's {{I18N_DICT}} line, Stage 5.7t3 / 8.8n)
    const js = STATIC_ASSETS.filter((n) => n.endsWith(".js") && !I18N_LOCALES.some((l) => n === `i18n/${l}.js`));
    expect([...scripts].sort()).toEqual([...js].sort()); // each once (a repeated or missing one differs)
    expect(scripts[0]).toBe("theme.js");
    expect(scripts).toEqual(["theme.js"]);
    // (Stage 11.7f, D585) the page as served: the dictionary registers before the module bundle's runtime (web/core/i18n.ts,
    // its first import) reads it — tests/web-build.test.ts "the page names the entry as a module after the dictionary …";
    // the build's first stylesheet in the head, the page's only one — web-build's "(Stage 8.8l) the stylesheet: …"; the
    // dictionaries' meta in the head, no link of its own, no placeholder left: tests/web-ui-css.test.tsx "ui-sources"
    expect(STATIC_ASSETS.filter((n) => !n.endsWith(".js"))).toEqual([]);
    // the lists the lints use: every asset, the stylesheet (web.css: tests/helpers/source.ts cssSource) and index.html;
    // uiCode leaves only the dictionaries out
    expect(listNames()).toEqual([["lib.js", ...STATIC_ASSETS, "web.css", "index.html"], ["lib.js", ...STATIC_ASSETS.filter((n) => !n.startsWith("i18n/")), "web.css", "index.html"], ["lib.js", ...STATIC_ASSETS.filter((n) => n.endsWith(".js"))]]);
  });

  test("a stray script (an old app.js or app.d fragment too: Stage 8.8m) and an unknown <script> are caught", () => {
    const dir = join(tmp, "public");
    cpSync(PUBLIC, dir, { recursive: true });
    expect(unservedPublicFiles(dir)).toEqual([]);
    // what the server would never send (so no check would see it) is reported
    writeFileSync(join(dir, "orphan.js"), "x\n");
    writeFileSync(join(dir, "app.js"), "x\n");
    mkdirSync(join(dir, "app.d"));
    writeFileSync(join(dir, "app.d", "deep.js"), "x\n");
    writeFileSync(join(dir, "i18n", "fr.js"), "x\n");
    writeFileSync(join(dir, "orphan.css"), "x\n"); // (Stage 8.8l: a stylesheet is web/'s, none under public/)
    expect(unservedPublicFiles(dir)).toEqual(["app.d/deep.js", "app.js", "i18n/fr.js", "orphan.css", "orphan.js"]);
    // a <script> naming no asset fails the page-order list instead of being skipped
    writeFileSync(join(dir, "index.html"), readFileSync(join(dir, "index.html"), "utf8").replace("</body>", '<script src="{{EXTRA_JS}}" defer></script>\n</body>'));
    expect(() => pageScripts(dir)).toThrow("{{EXTRA_JS}}");
  });
});
