// UI source text for the source-check tests (Stage 3.0a). Every reader goes through publicSource(), which returns the
// bytes src/static.ts serves for that asset: the file as is (the fragment directories went with app.js, Stage 8.8m;
// their joining in 11.4n); (Stage 8.8l) the stylesheet is cssSource(): web/styles/ and the features'
// <f>.css in cascade order (src/web-build.ts cssFiles), before the build minifies it; index.html is the template, before its
// {{NAME_EXT}} placeholders are filled. A script's as written: the server prints it without whitespace and comments
// (Stage 5.7t1, src/static.ts minifyScript). tests/helpers.test.ts checks that the text is what the server serves.
// (Stage 8.1g) lib.js is the exception: the server serves web/lib built (src/web-build.ts), so its source text is web/lib's
// TypeScript (libText: core.ts, then the other modules in the byte order of their names; "lib.d/<x>.js" names web/lib/<x>.ts).
// loadLib() is the page's helpers (web/lib, Stage 8.1f) on one object, for the tests that read many.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { placeholder, STATIC_ASSETS } from "../../src/static.ts";
import { libObject, webLibFiles } from "./web-lib.ts";
import { cssFiles } from "../../src/web-build.ts";
import { VENDOR_PUBLIC } from "../../src/vendor.ts";
import { ROOT } from "./env.ts";

const PUBLIC = join(ROOT, "public");
const cache = new Map<string, string>();
/** A public/ file's text, as served ("theme.js", "i18n/ko.js", ...; a script before minifyScript); read once per test file. */
export function publicSource(name: string): string {
  let s = cache.get(name);
  if (s === undefined) cache.set(name, (s = name === "lib.js" ? libText() : /^lib\.d\/[^/]+\.js$/.test(name) ? libModule(name.slice(6, -3)) : readFileSync(join(PUBLIC, name), "utf8")));
  return s;
}
/** A web/lib module's source: X.ts, then its X-first.ts when it has one (Stage 8.8w2: what the first screen takes of X, apart). */
function libModule(m: string): string {
  const first = join(ROOT, "web", "lib", `${m}-first.ts`);
  return readFileSync(join(ROOT, "web", "lib", `${m}.ts`), "utf8") + (existsSync(first) ? "\n" + readFileSync(first, "utf8") : "");
}
/** web/lib's source (Stage 8.1g, lib.js's place among the sources): its modules in install order, one after another. */
export function libText(): string {
  return webLibFiles().map((f) => readFileSync(f, "utf8")).join("\n");
}
/**
 * web/lib's helpers on one object (tests/helpers/web-lib.ts libObject: every module's named exports, after the page's
 * registrations; Stage 11.4s: was web/lib/index.ts's globalThis.PiaynLib). The same object on every call. The i18n
 * runtime is the caller's to load first when the texts matter (see tests/unit-ui-lib.test.ts).
 */
export function loadLib(): any {
  return libObject();
}
let sourceDict: Record<string, unknown> | undefined;
/**
 * The keys of `keys` the source dictionary (public/i18n/ko.js, run on a root of its own: no global touched) does not
 * have as text (Stage 5.4m). A feature's test checks only that its keys are there: that every language has exactly ko's
 * keys, as text, with the same placeholders and plural forms, is the one whole-dictionary test (tests/unit-ui-lib.test.ts
 * "parity"), so the features' own loops over the languages and their placeholders went.
 */
export function missingKeys(keys: readonly string[]): string[] {
  if (!sourceDict) {
    const root: any = {};
    new Function("window", publicSource("i18n/ko.js"))(root);
    sourceDict = root.PiaynLocales.ko;
  }
  return keys.filter((k) => typeof sourceDict![k] !== "string");
}
/**
 * Runs `f` with the i18n runtime (globalThis.PiaynI18n, loaded by the caller) in locale `loc`, not persisted, and puts
 * the locale it found back afterwards, also when `f` throws (Stage 3.3k). The runtime is one global for the whole run
 * (a serial `bun test` loads every file into one process), so a test that set "en" and left it made a later file's
 * Korean texts English. Synchronous `f` only: a promise would restore the locale before its awaits ran. Nests.
 */
export function withLocale<T>(loc: string, f: () => T): T {
  const I18N = (globalThis as any).PiaynI18n;
  if (!I18N) throw new Error("withLocale: load tests/helpers/i18n.ts (and the dictionaries) first");
  const prev = I18N.locale();
  if (!I18N.setLocale(loc, { persist: false })) throw new Error(`withLocale: no locale ${loc}`);
  try {
    const r = f();
    if (r && typeof (r as any).then === "function") throw new Error("withLocale: f must be synchronous");
    return r;
  } finally { I18N.setLocale(prev, { persist: false }); }
}
/** (Stage 8.8m, D429) What the page lends the React parts by name (was public/app.d/bridge.js): web/core/page/lent.ts. */
export const lentSource = () => readFileSync(join(ROOT, "web/core/page/lent.ts"), "utf8");
/** (Stage 8.8e, D429) The page's head, app.js's first names (the hook list, the hub, the back stack, api): web/core/page-head.ts. */
export const headSource = () => readFileSync(join(ROOT, "web/core/page-head.ts"), "utf8");
/** (Stage 8.8i, D429) app.js's /api/me, send gate, model chip, composer and model commands: web/core/page/{me,composer,commands}.ts, one text. */
export const pageSource = () => ["me", "composer", "commands"].map((f) => readFileSync(join(ROOT, `web/core/page/${f}.ts`), "utf8")).join("\n");
export const libSource = () => publicSource("lib.js");
let css: string | undefined;
/**
 * (Stage 8.8l, D432) The stylesheet's source: src/web-build.ts cssFiles' files one after another (a file that does not
 * end in a newline gets one), as public/app.css with css.d/*.css was (Stage 8.8l moved them here); the build minifies it into one file.
 */
export function cssSource(): string {
  if (css === undefined) {
    const parts = cssFiles(ROOT).map((f) => readFileSync(f.file, "utf8"));
    css = parts.map((p, i) => (i < parts.length - 1 && !p.endsWith("\n") ? `${p}\n` : p)).join("");
  }
  return css;
}
/** (Stage 8.8l) One stylesheet source file under web/: "styles/shell.css", "features/pip/pip.css". */
export const cssFile = (rel: string) => readFileSync(join(ROOT, "web", rel), "utf8");
/** public/index.html as written (placeholders not filled; Stage 8.8t: its body is #root and #layers). */
export const templateSource = () => publicSource("index.html");
let shell: string | undefined;
/**
 * (Stage 8.8t, D430) The page's frame as markup: web/core/Shell.tsx's ShellView drawn with its keys as its texts and
 * "{{ICONS_SVG}}" as the sprite's URL (the icons' hrefs read as index.html's did), boolean attributes bare (`hidden`).
 */
export function shellMarkup(): string {
  if (shell === undefined) {
    const { renderToStaticMarkup } = require("react-dom/server");
    const { createElement } = require("react");
    const { ShellView } = require("../../web/core/Shell.tsx");
    // (Stage 8.9h) the frame alone: no feature's part a test file registered (a pill in a Place), as before the scripts run
    const { holdParts, releaseParts } = require("../../web/core/places.tsx");
    holdParts();
    try { shell = (renderToStaticMarkup(createElement(ShellView, { t: (k: string) => k, icons: "{{ICONS_SVG}}" })) as string).replace(/ (hidden|multiple)=""/g, " $1"); } finally {
      // (a web test's places draw again on the release: inside act there)
      if ((globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT) require("react").act(() => { releaseParts(); }); else releaseParts();
    }
  }
  return shell;
}
/**
 * The page as the browser builds it before the scripts run, placeholders not filled: index.html with #root holding
 * the frame (shellMarkup; was index.html's own body until Stage 8.8t). What the markup checks read.
 */
export const htmlSource = () => templateSource().replace('<div id="root"></div>', () => `<div id="root">${shellMarkup()}</div>`);
/** (Stage 8.8h, D430) The icons' sprite (web/icons.svg; the page names it as /assets/icons.<hash>.svg): its <symbol>s. */
export const spriteSource = () => readFileSync(join(ROOT, "web/icons.svg"), "utf8");
/** (Stage 8.6e) The log's basic item views (React, web/features/transcript/items.tsx). */
export const itemsSource = () => readFileSync(join(ROOT, "web/features/transcript/items.tsx"), "utf8");
/** (Stage 8.7j) The top bar: its data (web/core/topbar.ts) and its parts (web/features/topbar/Topbar.tsx), one text. */
export const topbarSource = () => ["web/core/topbar.ts", "web/features/topbar/Topbar.tsx"].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");

/**
 * Derived lists for the source checks (Stage 3.0t): a lint loops over one of these instead of naming files, so a new
 * asset is covered without editing the test, and nothing drops out of a check silently. `publicDir`: another
 * copy of public/ (tests/ui-sources.test.ts). The UI's text sources as the browser gets them: web/lib ("lib.js":
 * libText; Stage 8.8o, D433: no asset any more, the module bundle holds it, but still the lints' first source), every
 * content-hashed asset (src/static.ts STATIC_ASSETS), then the stylesheet ("web.css": cssSource, Stage 8.8l), then
 * index.html (the template).
 */
export function uiSources(publicDir = PUBLIC): { name: string; src: string }[] {
  const read = (n: string) => (n === "web.css" ? cssSource() : publicDir === PUBLIC || n === LIB_SOURCE ? publicSource(n) : readFileSync(join(publicDir, n), "utf8"));
  return [LIB_SOURCE, ...STATIC_ASSETS, "web.css", "index.html"].map((name) => ({ name, src: read(name) }));
}
/** (Stage 8.8o) web/lib's name among uiSources (its Stage 8.1g name: it was the lib.js asset). */
export const LIB_SOURCE = "lib.js";
/** A language dictionary (public/i18n/<locale>.js): the one place UI text is written. */
export const isDictionary = (name: string) => name.startsWith("i18n/");
/** uiSources without the dictionaries: the UI's code, style and markup (no hard-coded text; text comes from t()). */
export const uiCode = (publicDir = PUBLIC) => uiSources(publicDir).filter((s) => !isDictionary(s.name));
/** The scripts among uiSources (dictionaries included), in STATIC_ASSETS order. */
export const uiScripts = (publicDir = PUBLIC) => uiSources(publicDir).filter((s) => s.name.endsWith(".js"));
/**
 * The page's scripts in index.html's order: the asset names of its `<script src="{{NAME}}">` tags (placeholder of a
 * STATIC_ASSETS name). Throws on a tag naming no asset (loadStatic would refuse the page too) or on a non-placeholder src.
 */
export function pageScripts(publicDir = PUBLIC): string[] {
  const html = publicDir === PUBLIC ? templateSource() : readFileSync(join(publicDir, "index.html"), "utf8");
  const byPlaceholder = new Map(STATIC_ASSETS.map((n) => [placeholder(n), n]));
  return [...html.matchAll(/<script\b[^>]*\bsrc="([^"]*)"/g)].map((m) => {
    const name = byPlaceholder.get(/^\{\{(\w+)\}\}$/.exec(m[1]!)?.[1] ?? "");
    if (!name) throw new Error(`pageScripts: <script src="${m[1]}"> names no asset of src/static.ts STATIC_ASSETS`);
    return name;
  });
}
/**
 * The JS / CSS / HTML files under public/ (recursive; dot files and dot directories left out) that the server never
 * sends: neither a STATIC_ASSETS file, index.html, nor a
 * VENDOR_PUBLIC file (src/vendor.ts, served under /vendor/). Such a file
 * is in no check either; it must be added to STATIC_ASSETS (and index.html) or removed.
 */
export function unservedPublicFiles(publicDir = PUBLIC): string[] {
  const served = new Set<string>(["index.html", ...VENDOR_PUBLIC]); // (VENDOR_PUBLIC: the render frame under /vendor/render/, Stage 4.7p)
  for (const n of STATIC_ASSETS) served.add(n);
  return (readdirSync(publicDir, { recursive: true }) as string[])
    .filter((f) => /\.(js|css|html)$/.test(f) && !f.split("/").some((part) => part.startsWith(".")) && !served.has(f)).sort();
}

/** The server feature modules (Stage 3.0m / 3.0v), "src/features/<x>.ts", in name order: a new one is included. */
export const serverFeatureFiles = (): string[] => readdirSync(join(ROOT, "src", "features")).filter((f) => f.endsWith(".ts")).sort().map((f) => `src/features/${f}`);
/**
 * src/server.ts followed by src/session-hub.ts (the sessions' SSE hub, out of serve() since Stage 9.0g) and every
 * src/features/*.ts: for a check of server code that may sit in fetch() or in a feature module a route moved to (a string
 * check then survives the move).
 */
export const serverSource = (): string => ["src/server.ts", "src/session-hub.ts", ...serverFeatureFiles()].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");

// (Stage 8.9c, D439) The source-text shims (the page's whole text, a function's body, the text between two marks) went
// with their last readers (wave 8.9 R2b): the page's checks run it (tests/web-page-*.test.ts,
// tests/helpers/web-registries.ts) or parse it (tests/helpers/ast-names.ts); tests/helpers.test.ts keeps them out.
// (Stage 11.5c) So did the readers of app.js's registration lines (hookFns, sseFns, overlayRegs, menuEntry / menuEntries):
// no caller since Stage 8.9b–8.9c, the hub's runtime lists read instead (tests/helpers/web-registries.ts).

/**
 * `want` is an ordered subsequence of `got` (by `same`): what is not found, in order (empty when it is). Stage 3.0k: the
 * append-only lists (COMMANDS, SETTINGS_TABS, SHORTCUTS, REQUEST_ERRORS, hook handlers, exports) are pinned this way, so
 * a feature that adds an entry keeps every pinned entry and its relative order without editing the shared test line.
 */
export function missingFrom<T>(got: readonly T[], want: readonly T[], same: (a: T, b: T) => boolean = (a, b) => a === b): T[] {
  let i = 0;
  for (const g of got) if (i < want.length && same(g, want[i]!)) i++;
  return want.slice(i);
}

/** (Stage 8.7g, D426) The settings tabs in their order (lib SETTINGS_TABS: the built-in ones and those registered). */
export function settingsTabs(): string[] { return [...loadLib().SETTINGS_TABS]; }
/** (Stage 8.7g, D426) A settings tab's icon in the dialog (web/features/settings/Frame.tsx ICONS), or undefined. */
export function settingsTabIcon(tab: string): string | undefined {
  const src = readFileSync(join(ROOT, "web", "features", "settings", "Frame.tsx"), "utf8");
  const icons = src.slice(src.indexOf("const ICONS"), src.indexOf("};", src.indexOf("const ICONS")));
  const m = new RegExp(`(?:^|[\\s{,])"?${tab.replace(/-/g, "\\-")}"?: "([\\w-]+)"`).exec(icons);
  return m ? m[1] : undefined;
}
/** (Stage 8.8j, D429) The session lists, opening a session, the #hash route and a state's way: web/core/page/sessions.ts. */
export const sessionsSource = () => readFileSync(join(ROOT, "web/core/page/sessions.ts"), "utf8");
