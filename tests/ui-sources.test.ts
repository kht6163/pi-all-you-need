// Derived source lists (Stage 3.0t): the lints over UI sources (no HTML parsing, no hard-coded Hangul, no confirm(), ...)
// loop over tests/helpers/source.ts uiSources / uiCode / uiScripts / pageScripts, which come from src/static.ts
// STATIC_ASSETS, the fragment directories and index.html, not from a list in the test. These tests keep that derivation
// honest: every JS/CSS file under public/ is served (so it is in the lists), the dictionaries on disk are the locales,
// index.html loads every script asset once, and a new fragment is picked up without editing anything. Run:
//   bun test tests/ui-sources.test.ts
import { describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { FRAGMENT_DIRS, fragmentFiles, I18N_LOCALES, STATIC_ASSETS } from "../src/static.ts";
import { cssFiles } from "../src/web-build.ts";
import { ROOT, tmpHome } from "./helpers/env.ts";
import { htmlSource, pageScripts, uiCode, uiScripts, uiSources, unservedPublicFiles } from "./helpers/source.ts";

const PUBLIC = join(ROOT, "public");
const tmp = tmpHome("piayn-uisrc-");

describe("derived UI source lists (src/static.ts STATIC_ASSETS)", () => {
  test("every JS / CSS / HTML file under public/ is served: an asset, a fragment of one, or index.html", () => {
    expect(unservedPublicFiles()).toEqual([]);
    // (Stage 8.1g) lib.js is web/lib built, not a file here: its sources are there instead
    for (const n of STATIC_ASSETS) expect([n, n === "lib.js" ? uiSources().find((u) => u.name === n)!.src.includes("export function install(") : readFileSync(join(PUBLIC, n)).length > 0]).toEqual([n, true]);
  });

  test("(Stage 8.8l, D432) every .css under web/ is a stylesheet source (src/web-build.ts cssFiles: web/styles/'s three, then a feature folder's own <f>.css): none built in silently left out", () => {
    const all = (readdirSync(join(ROOT, "web"), { recursive: true }) as string[]).filter((f) => f.endsWith(".css")).map((f) => join(ROOT, "web", f)).sort();
    const listed = cssFiles(ROOT).map((f) => f.file);
    expect([...listed].sort()).toEqual(all);
    expect(listed.slice(0, 3).map((f) => f.slice(ROOT.length + 1))).toEqual(["web/styles/tokens.css", "web/styles/base.css", "web/styles/shell.css"]);
    expect(cssFiles(ROOT).slice(3).every((f) => f.file === join(ROOT, "web/features", f.feature, `${f.feature}.css`))).toBe(true);
  });

  test("the dictionaries on disk (public/i18n/*.js) are exactly I18N_LOCALES", () => {
    const onDisk = readdirSync(join(PUBLIC, "i18n")).filter((f) => f.endsWith(".js") && !f.startsWith(".")).map((f) => f.slice(0, -3));
    expect(onDisk.sort()).toEqual([...I18N_LOCALES].sort());
    expect(STATIC_ASSETS.filter((n) => n.startsWith("i18n/"))).toEqual(I18N_LOCALES.map((l) => `i18n/${l}.js`));
  });

  test("index.html loads every script asset exactly once and the web build's first stylesheet in its head ({{WEB_CSS}}, Stage 8.8l); app.js last", () => {
    const scripts = pageScripts();
    // (the dictionaries: one per page, src/static.ts's {{I18N_DICT}} line, Stage 5.7t3 / 8.8n)
    const js = STATIC_ASSETS.filter((n) => n.endsWith(".js") && !I18N_LOCALES.some((l) => n === `i18n/${l}.js`));
    expect([...scripts].sort()).toEqual([...js].sort()); // each once (a repeated or missing one differs)
    expect(scripts[0]).toBe("theme.js");
    expect(scripts.at(-1)).toBe("app.js");
    // the dictionary registers before lib.js's runtime (web/core/i18n.ts) reads it, lib.js before app.js looks texts up
    const at = (n: string) => scripts.indexOf(n);
    const html = htmlSource();
    expect([html.indexOf("{{I18N_DICT}}\n") > 0, html.indexOf("{{I18N_DICT}}") < html.indexOf('<script src="{{LIB_JS}}"'), html.indexOf("{{I18N_META}}\n") > 0 && html.indexOf("{{I18N_META}}") < html.indexOf("</head>")]).toEqual([true, true, true]);
    expect(at("lib.js") < at("app.js")).toBe(true);
    expect([html.includes('rel="stylesheet"'), html.indexOf("{{WEB_CSS}}") > 0, html.indexOf("{{WEB_CSS}}") < html.indexOf("</head>")]).toEqual([false, true, true]);
    expect(STATIC_ASSETS.filter((n) => !n.endsWith(".js"))).toEqual([]);
    // the lists the lints use: every asset, the stylesheet (web.css: tests/helpers/source.ts cssSource) and index.html;
    // uiCode leaves only the dictionaries out
    expect(uiSources().map((s) => s.name)).toEqual([...STATIC_ASSETS, "web.css", "index.html"]);
    expect(uiCode().map((s) => s.name)).toEqual([...STATIC_ASSETS.filter((n) => !n.startsWith("i18n/")), "web.css", "index.html"]);
    expect(uiScripts().map((s) => s.name)).toEqual(STATIC_ASSETS.filter((n) => n.endsWith(".js")));
  });

  test("a new fragment is in the lists without editing them; a stray script, a fragment subdirectory and an unknown <script> are caught", () => {
    const dir = join(tmp, "public");
    cpSync(PUBLIC, dir, { recursive: true });
    for (const d of Object.values(FRAGMENT_DIRS)) mkdirSync(join(dir, d), { recursive: true });
    writeFileSync(join(dir, "app.d", "zz-new.js"), "// MARK-APP\n");
    writeFileSync(join(dir, "app.d", ".zz-swap.js"), "// MARK-DOT\n"); // an editor's file: neither served nor reported
    expect(unservedPublicFiles(dir)).toEqual([]);
    const src = (name: string) => uiSources(dir).find((s) => s.name === name)!.src;
    expect(src("app.js").endsWith("// MARK-APP\n")).toBe(true);
    expect(uiCode(dir).some((s) => s.src.includes("MARK-APP"))).toBe(true);
    expect(uiScripts(dir).filter((s) => s.src.includes("MARK-"))).toHaveLength(1);
    expect(uiSources(dir).some((s) => s.src.includes("MARK-DOT"))).toBe(false);
    expect(fragmentFiles(dir, "app.js")).toContain("app.d/zz-new.js");
    // what the server would never send (so no check would see it) is reported
    writeFileSync(join(dir, "orphan.js"), "x\n");
    mkdirSync(join(dir, "app.d", "sub"));
    writeFileSync(join(dir, "app.d", "sub", "deep.js"), "x\n");
    writeFileSync(join(dir, "i18n", "fr.js"), "x\n");
    writeFileSync(join(dir, "orphan.css"), "x\n"); // (Stage 8.8l: a stylesheet is web/'s, none under public/)
    expect(unservedPublicFiles(dir)).toEqual(["app.d/sub/deep.js", "i18n/fr.js", "orphan.css", "orphan.js"]);
    // a <script> naming no asset fails the page-order list instead of being skipped
    writeFileSync(join(dir, "index.html"), readFileSync(join(dir, "index.html"), "utf8").replace("</body>", '<script src="{{EXTRA_JS}}" defer></script>\n</body>'));
    expect(() => pageScripts(dir)).toThrow("{{EXTRA_JS}}");
  });
});
