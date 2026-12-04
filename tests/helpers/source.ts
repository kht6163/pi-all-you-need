// UI source text for the source-check tests (Stage 3.0a). Every reader goes through publicSource(), which returns the
// bytes src/static.ts serves for that asset: app.js with its fragment directory appended (Stage 3.0h, assetBody:
// public/app.d), every other file as is; (Stage 8.8l) the stylesheet is cssSource(): web/styles/ and the features'
// <f>.css in cascade order (src/web-build.ts cssFiles), before the build minifies it; index.html is the template, before its
// {{NAME_EXT}} placeholders are filled. A script's as written: the server prints it without whitespace and comments
// (Stage 5.7t1, src/static.ts minifyScript). tests/helpers.test.ts checks that the text is what the server serves.
// (Stage 8.1g) lib.js is the exception: the server serves web/lib built (src/web-build.ts), so its source text is web/lib's
// TypeScript (libText: core.ts, then the other modules in index.ts's order; "lib.d/<x>.js" names web/lib/<x>.ts).
// loadLib() loads the page's helpers (web/lib, Stage 8.1f) for the tests that call PiaynLib.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { assetBody, fragmentFiles, placeholder, STATIC_ASSETS } from "../../src/static.ts";
import { webLibFiles } from "./web-lib.ts";
import { cssFiles } from "../../src/web-build.ts";
import { VENDOR_PUBLIC } from "../../src/vendor.ts";
import { ROOT } from "./env.ts";

const PUBLIC = join(ROOT, "public");
const cache = new Map<string, string>();
/** A public/ file's text, as served ("app.js" with public/app.d/*.js, "i18n/ko.js", ...; a script before minifyScript); read once per test file. */
export function publicSource(name: string): string {
  let s = cache.get(name);
  if (s === undefined) cache.set(name, (s = name === "lib.js" ? libText() : /^lib\.d\/[^/]+\.js$/.test(name) ? libModule(name.slice(6, -3)) : assetBody(PUBLIC, name).toString("utf8")));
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
 * Loads web/lib/index.ts (Stage 8.1f: lib.js and its lib.d fragments as TypeScript, installed in the old order on
 * globalThis.PiaynLib) and returns globalThis.PiaynLib. Once per test file (require's cache): a second call returns the
 * same object. The i18n runtime is the caller's to load first when the texts matter (see tests/unit-ui-lib.test.ts).
 */
export function loadLib(): any {
  require(join(ROOT, "web", "lib", "index.ts"));
  return (globalThis as any).PiaynLib;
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
/**
 * (Stage 8.8m, D429) What was app.js with its app.d fragments, for the source checks: a shim over the page's TypeScript —
 * the page itself (web/core/page/app.ts), what it lends (lent.ts), the head (web/core/page-head.ts: the hub, the hook
 * list), the other page modules (web/core/page/*.ts) the boot (web/core/boot.ts) and window.__piayn (web/core/test-window.ts), one text. Wave 8.9
 * (R2b) turns its readers into runtime checks.
 */
export const appSource = () => {
  let s = cache.get("@app");
  if (s === undefined) {
    const page = readdirSync(join(ROOT, "web/core/page")).filter((f) => f.endsWith(".ts") && !["app.ts", "lent.ts"].includes(f)).sort().map((f) => `web/core/page/${f}`);
    cache.set("@app", (s = ["web/core/page/app.ts", "web/core/page/lent.ts", "web/core/page-head.ts", ...page, "web/core/boot.ts", "web/core/test-window.ts"].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n")));
  }
  return s;
};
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
    shell = (renderToStaticMarkup(createElement(ShellView, { t: (k: string) => k, icons: "{{ICONS_SVG}}" })) as string).replace(/ (hidden|multiple)=""/g, " $1");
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
 * asset or fragment is covered without editing the test, and nothing drops out of a check silently. `publicDir`: another
 * copy of public/ (tests/ui-sources.test.ts). The UI's text sources as the browser gets them: web/lib ("lib.js":
 * libText; Stage 8.8o, D433: no asset any more, the module bundle holds it, but still the lints' first source), every
 * content-hashed asset (src/static.ts STATIC_ASSETS), then the stylesheet ("web.css": cssSource, Stage 8.8l), then
 * index.html (the template).
 */
export function uiSources(publicDir = PUBLIC): { name: string; src: string }[] {
  const read = (n: string) => (n === "web.css" ? cssSource() : publicDir === PUBLIC || n === LIB_SOURCE ? publicSource(n) : assetBody(publicDir, n).toString("utf8"));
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
 * The JS / CSS / HTML files under public/ (recursive; dot files and dot directories left out, as fragmentFiles leaves
 * them out) that the server never sends: neither a STATIC_ASSETS file, a fragment of one, index.html, nor a
 * VENDOR_PUBLIC file (src/vendor.ts, served under /vendor/). Such a file
 * is in no check either; it must be added to STATIC_ASSETS (and index.html) or removed.
 */
export function unservedPublicFiles(publicDir = PUBLIC): string[] {
  const served = new Set<string>(["index.html", ...VENDOR_PUBLIC]); // (VENDOR_PUBLIC: the render frame under /vendor/render/, Stage 4.7p)
  for (const n of STATIC_ASSETS) { served.add(n); for (const f of fragmentFiles(publicDir, n)) served.add(f); }
  return (readdirSync(publicDir, { recursive: true }) as string[])
    .filter((f) => /\.(js|css|html)$/.test(f) && !f.split("/").some((part) => part.startsWith(".")) && !served.has(f)).sort();
}

/** The server feature modules (Stage 3.0m / 3.0v), "src/features/<x>.ts", in name order: a new one is included. */
export const serverFeatureFiles = (): string[] => readdirSync(join(ROOT, "src", "features")).filter((f) => f.endsWith(".ts")).sort().map((f) => `src/features/${f}`);
/**
 * src/server.ts followed by every src/features/*.ts: for a check of server code that may sit in fetch() or in a feature
 * module a route moved to (a string check then survives the move).
 */
export const serverSource = (): string => ["src/server.ts", ...serverFeatureFiles()].map((f) => readFileSync(join(ROOT, f), "utf8")).join("\n");

/**
 * The text of `function name(` (or `async function name(`) up to, not including, its closing brace. A function that
 * opens and closes on its own line (Stage 3.5x: `function f(x) { return x; }`, maybe with a trailing `;` and/or
 * `// comment`) is that line up to the `}` where its braces balance; any other function ends at the next "\n}\n" (a
 * top-level function: the brace at column 0). Either way the text has no closing brace, so `${fnBody(...)}\n}\n` is
 * the whole function. Throws when there is no such function, so a renamed function fails the test instead of checking
 * "", and when a multi-line one has no closing brace after it (an indented function), so it never checks the whole rest
 * of the file instead.
 */
export function fnBody(src: string, name: string): string {
  const m = new RegExp(`(async )?function ${name.replace(/[$]/g, "\\$")}\\(`).exec(src);
  if (!m) throw new Error(`fnBody: no function ${name}( in the source`);
  const eol = src.indexOf("\n", m.index);
  const line = src.slice(m.index, eol < 0 ? src.length : eol);
  // A one-line function: the first "}" on the line that balances the braces before it and is followed only by ";" and/or
  // a comment. A line that never balances (it opens a block, or a brace sits in a string) takes the column-0 cut below.
  for (let i = 0, depth = 0; i < line.length && depth >= 0; i++) {
    if (line[i] === "{") depth++;
    else if (line[i] === "}" && --depth === 0 && /^\s*;?\s*(\/\/.*)?$/.test(line.slice(i + 1))) return line.slice(0, i).trimEnd();
  }
  const j = src.indexOf("\n}\n", m.index);
  if (j < 0) throw new Error(`fnBody: function ${name}( has no closing brace at column 0`);
  return src.slice(m.index, j);
}

/** (Stage 5.5o) app.js's shared UI helpers a fragment calls (the modal sheets'; 5.5q lineFocus; 5.5u msgLine, errLine; 5.5v loggedOut), in the order they are defined (sheetFrame, sheetShow, sheetHide, trapTab and keepFocus went with the last vanilla sheet, Stage 8.7f). */
/** The text from the first `start` up to the next `end` (not included). Throws when `start` or that `end` is missing. */
export function between(src: string, start: string, end = "\n}\n"): string {
  const i = src.indexOf(start);
  if (i < 0) throw new Error(`between: ${JSON.stringify(start.slice(0, 60))} not in the source`);
  const j = src.indexOf(end, i);
  if (j < 0) throw new Error(`between: no ${JSON.stringify(end.slice(0, 60))} after ${JSON.stringify(start.slice(0, 60))}`);
  return src.slice(i, j);
}

/**
 * The top-level `App.on("<hook>", <fn>, <order>);` registrations in app.js's served text (Stage 3.0i hooks), in the order
 * they run (ascending order, equal ones in source order): [{ fn: its source text, order }]. A registration must be one
 * line at column 0 to be read here (the hub's whole list, these and React's, at runtime: tests/helpers/web-registries.ts,
 * Stage 8.8k).
 */
export const HOOK_LINE = /^(?:  )?App\.on\("(\w+)", (.+?), (\d+)\);(?: \/\/.*)?$/gm;
export function hooks(src: string, hook: string): { fn: string; order: number }[] {
  const out = [...src.matchAll(HOOK_LINE)].filter((m) => m[1] === hook).map((m) => ({ fn: m[2], order: Number(m[3]) }));
  return out.sort((a, b) => a.order - b.order);
}
/** The handlers' source texts of `hook`, as they run. */
export const hookFns = (src: string, hook: string) => hooks(src, hook).map((h) => h.fn);


/**
 * The top-level `App.onSse("<event>", <fn>, { stream: "<session|list|both>", order: <n> });` registrations in app.js's
 * served text (Stage 3.0r server-sent events), in source order: [{ event, fn (its source text), stream, order, line }].
 * One line at column 0 each, every option written out (tests/ui-sse.test.ts checks that every App.onSse( is one).
 */
export const SSE_LINE = /^(?:  )?App\.onSse\("([\w-]+)", (.+?), \{ stream: "(session|list|both)", order: (\d+) \}\);(?: \/\/.*)?$/gm;
export function sseRegs(src: string): { event: string; fn: string; stream: string; order: number; line: string }[] {
  return [...src.matchAll(SSE_LINE)].map((m) => ({ event: m[1]!, fn: m[2]!, stream: m[3]!, order: Number(m[4]), line: m[0] }));
}
/**
 * What `stream` ("session" or "list") takes, in order, as the SSE hub (web/core/sse.ts, Stage 8.5c) does it with app.js's registrations:
 * [{ event, fn (source text) }]. `event` given: only that event's handlers' texts.
 */
export function sseAttached(src: string, stream: "session" | "list"): { event: string; fn: string }[] {
  const hub = loadLib().sseHub({});
  for (const r of sseRegs(src)) hub.on(r.event, Object.assign(() => {}, { src: r.fn }), { stream: r.stream, order: r.order });
  return hub.handlers(stream).map((h: { event: string; fn: { src: string } }) => ({ event: h.event, fn: h.fn.src }));
}
/** The source texts of `event`'s handlers on `stream`, in the order they are attached (and run). */
export const sseFns = (src: string, stream: "session" | "list", event: string) => sseAttached(src, stream).filter((h) => h.event === event).map((h) => h.fn);

/**
 * The top-level `App.overlay("<name>", { close: <fn>, closeOn: { <occasion>: <order>, ... } });` registrations in
 * app.js's served text (Stage 3.0s overlays), in source order: [{ name, close (its source text), closeOn, line }]. An
 * occasion is written bare (`login`) or quoted (`"open:overlay"`). One line at column 0 each (tests/ui-overlays.test.ts
 * checks that every App.overlay( is one).
 */
export const OVERLAY_LINE = /^(?:  )?App\.overlay\("([\w-]+)", \{ close: (.+?), closeOn: \{ ((?:(?:\w+|"[\w:-]+"): \d+(?:, )?)+) \} \}\);(?: \/\/.*)?$/gm;
export function overlayRegs(src: string): { name: string; close: string; closeOn: Record<string, number>; line: string }[] {
  return [...src.matchAll(OVERLAY_LINE)].map((m) => ({
    name: m[1]!, close: m[2]!, line: m[0],
    closeOn: Object.fromEntries([...m[3]!.matchAll(/(\w+|"[\w:-]+"): (\d+)/g)].map((o) => [o[1]!.replace(/"/g, ""), Number(o[2])])),
  }));
}
/**
 * What `App.closeOverlays(occasion)` closes, in order, as lib.js overlayRegistry does it with app.js's registrations:
 * [{ name, close (source text) }].
 */
export function overlayCloses(src: string, occasion: string): { name: string; close: string }[] {
  const reg = loadLib().overlayRegistry(), regs = [...overlayRegs(src), ...webOverlays()];
  for (const r of regs) reg.overlay(r.name, { close: () => {}, closeOn: r.closeOn });
  return reg.overlays(occasion).map((name: string) => ({ name, close: regs.find((r) => r.name === name)!.close }));
}
/**
 * (Stage 8.5g) The React layers' overlay registrations (web/features/<f>/index.ts, one line each: `overlay("name", close,
 * { occasion: order, ... });`, web/core/bridge.ts overlay: the same vanilla registry) as overlayRegs gives app.js's.
 */
export function webOverlays(): { name: string; close: string; closeOn: Record<string, number>; line: string }[] {
  const dir = join(ROOT, "web", "features"), out: { name: string; close: string; closeOn: Record<string, number>; line: string }[] = [];
  for (const f of readdirSync(dir).sort()) {
    let code = "";
    try { code = readFileSync(join(dir, f, "index.ts"), "utf8"); } catch { continue; }
    for (const m of code.matchAll(/^\s*overlay\("([\w-]+)", (.+?), \{ ((?:(?:\w+|"[\w:-]+"): \d+(?:, )?)+) \}\);/gm)) {
      out.push({ name: m[1]!, close: m[2]!, line: m[0].trim(), closeOn: Object.fromEntries([...m[3]!.matchAll(/(\w+|"[\w:-]+"): (\d+)/g)].map((o) => [o[1]!.replace(/"/g, ""), Number(o[2])])) });
    }
  }
  return out;
}
/** The names of the overlays `occasion` closes, in order (app.js's and, since Stage 8.5g, the React layers'). */
export const overlayNames = (src: string, occasion: string) => overlayCloses(src, occasion).map((o) => o.name);

/**
 * The top-level `App.command("<name>", <run>` registrations in app.js's served text, fragments too (Stage 3.2b slash
 * command runners, lib.js commandRegistry), in source order: [{ name, line }] (line: the registration's first line; a
 * runner's body may go on over more lines). Each starts at column 0 (tests/ui-commands.test.ts checks that every
 * App.command( is one of these and pairs them with lib's COMMANDS).
 */
export const COMMAND_LINE = /^App\.command\("([\w-]+)", .*$/gm;
export function commandRegs(src: string): { name: string; line: string }[] {
  return [...src.matchAll(COMMAND_LINE)].map((m) => ({ name: m[1]!, line: m[0] }));
}
/**
 * The source text of command `name`'s registration: its first line when that closes it (no `{` left open outside strings
 * and comments, and it ends with `);`, a trailing `// comment` allowed), else up to the end of the first line after it
 * that starts with `});` (or the end of `src`). Throws when there is none, or a multi-line one has no `});`.
 */
export function commandRunner(src: string, name: string): string {
  const m = [...src.matchAll(COMMAND_LINE)].find((x) => x[1] === name);
  if (!m) throw new Error(`commandRunner: no App.command ${name}`);
  const line = m[0], at = m.index!;
  const code = codeOf(line).trimEnd();
  if (openBraces(code) === 0 && code.endsWith(");")) return line;
  const end = src.indexOf("\n});", at);
  if (end < 0) throw new Error(`commandRunner: App.command ${name} has no closing });`);
  const eol = src.indexOf("\n", end + 1);
  return src.slice(at, eol < 0 ? src.length : eol);
}
/** `line` up to a `//` comment outside string literals (template literals counted as one string). */
function codeOf(line: string): string {
  let q = "";
  for (let i = 0; i < line.length; i++) {
    const c = line[i]!;
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "/" && line[i + 1] === "/") return line.slice(0, i);
  }
  return line;
}
/** `{` minus `}` in `code`, string literals left out. */
function openBraces(code: string): number {
  let n = 0, q = "";
  for (let i = 0; i < code.length; i++) {
    const c = code[i]!;
    if (q) { if (c === "\\") i++; else if (c === q) q = ""; continue; }
    if (c === '"' || c === "'" || c === "`") q = c;
    else if (c === "{") n++;
    else if (c === "}") n--;
  }
  return n;
}

/**
 * A shared menu's entries (Stage 3.0o: openMenu / openHeadMenu build #session-menu / #project-head-menu from the
 * "sessionMenu" / "headMenu" hooks): the registrations of `hook` as they run, [{ act ("-" for a menu.sep() line), fn
 * (the handler's source text), order }]. tests/hooks.test.ts pins today's order; a feature's test checks its own entry.
 */
export function menuEntries(src: string, hook: "sessionMenu" | "headMenu"): { act: string; fn: string; order: number }[] {
  const all = [...hooks(src, hook), ...webEntries(hook)].sort((a, b) => a.order - b.order);
  return all.map((h) => ({ ...h, act: /menu\.sep\(\)/.test(h.fn) ? "-" : (/menu\.item\(\{ act: "([\w-]+)"/.exec(h.fn) ?? [, "?"])[1]! }));
}
/**
 * (Stage 8.5g) A React feature's entries of `hook` (web/features/<f>/index.ts, one line each: `entry("hook", N, fn);`, the
 * same registry and numbering as app.js's App.on lines, web/core/entries.ts): [{ fn, order }].
 */
export function webEntries(hook: string): { fn: string; order: number }[] {
  const dir = join(ROOT, "web", "features"), out: { fn: string; order: number }[] = [];
  for (const f of readdirSync(dir).sort()) {
    let code = "";
    try { code = readFileSync(join(dir, f, "index.ts"), "utf8"); } catch { continue; }
    for (const m of code.matchAll(/^\s*entry\("(\w+)", (\d+), (.+)\);(?: \/\/.*)?$/gm)) if (m[1] === hook) out.push({ fn: m[3]!, order: Number(m[2]) });
  }
  return out;
}
/** The source text of the `hook` handler that adds the entry `act` (menuEntries); throws when there is none. */
export function menuEntry(src: string, hook: "sessionMenu" | "headMenu", act: string): string {
  const e = menuEntries(src, hook).find((x) => x.act === act);
  if (!e) throw new Error(`menuEntry: no ${hook} entry ${act}`);
  return e.fn;
}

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
