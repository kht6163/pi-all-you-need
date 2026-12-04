// The React frontend's build (Stage 8.1b, D414): the server bundles web/ in-process with Bun.build when it starts, and
// serves what it built until it ends (pinned, like the SSH helper bundle, D172: a project at the piayn checkout that
// edits web/ changes nothing on screen before a restart). Nothing built is committed.
//   (1) web/main.tsx: ESM for the browser, split into chunks, minified, files named <name>-<hash>.js, NODE_ENV
//       "production". The page loads it as a module after app.js (src/static.ts, index.html's {{WEB_MODULES}} line),
//       with a modulepreload for each chunk it imports statically.
//   (2) web/lib/index.ts, when there is one: a classic IIFE that makes window.PiaynLib (the module's default export, or
//       a plain object of its named exports). src/static.ts serves it as lib.js in place of public/lib.js + lib.d/.
//   (3) (Stage 8.8h, D430) web/icons.svg, the icons' sprite: without its comments (the license's kept) and the white
//       space between tags, named icons.<hash>.svg; src/static.ts serves it as
//       /assets/icons.<hash>.svg and names it on the page (its preload, the markup's <use href>).
//   The virtual module "virtual:features" imports every web/features/<name>/index.ts, names in byte order (as
//   src/static.ts fragmentFiles orders fragments): a new feature adds its folder and edits no list.
//   (3) (Stage 8.8l, D432) the stylesheet: cssFiles (web/styles/tokens.css, base.css, shell.css, then every
//       web/features/<f>/<f>.css, folders in byte order: the cascade order, which was public/app.css then css.d/*.css)
//       as one minified file styles-<hash>.css (a virtual CSS entry of @import lines). Never imported from JS: Bun
//       1.4.3 puts a lazy chunk's imported CSS into the entry's CSS too. The page links `css.first` in its head
//       (src/static.ts {{WEB_CSS}}); `css.features` names the file that holds each feature's rules (all `first`
//       until Stage 8.8w's lazy CSS).
//   (4) (Stage 8.8n, D432) the UI's dictionaries (public/i18n/<locale>.js, which stay the source: the tests read them)
//       in two parts per language, dict-<l>-<hash>.js (the first part) and dict-<l>-rest-<hash>.js (the rest), classic
//       scripts that add to globalThis.PiaynLocales[<l>] (dictParts). The first part holds the keys of the first
//       screen's code (firstScreenKeys over the inputs of (1)'s entry with the chunks it imports statically and of (2)
//       (web/lib's declarations that code reaches: libReach), public/app.js with app.d/ and index.html): every string literal that is a key, every key a template literal of
//       that code makes (`x.${y}` -> x.<a name>, `x.${y}.z` -> x.<a name>.z), and DICT_FIRST (err.*: a request's error
//       right after boot, wave 8.8 decision 3; think.hint.*; lang.name). The page names its language's first part
//       (D309); the runtime fetches the rest when the page is idle, a lazy chunk waits for it (web/core/i18n.ts).
//   (Stage 8.8b, D431) `extra` (the server's PIAYN_WEB_EXTRA, read once when it starts; tests only: the e2e's fixture
//   feature tests/fixtures/web-feature) is one more feature folder, imported last; production builds have none.
// The cache: <cache root>/<source hash>/ holds the built files, their .gz (9) and .br (11) and manifest.json; the cache
// root is PIAYN_WEB_CACHE when set (the test runs: scripts/test-run.ts builds once, tests/helpers/server.ts serverEnv
// names the folder), else $PIAYN_HOME/data/cache/web. The source hash covers web/**, src/shared/**, this file, bun.lock
// and Bun's version: a restart with the same sources reads the folder (ms) and its compressed forms are already made
// (no first-request wait after a restart). A folder is made once, under a lock file (a server that finds another
// process making it waits for it), in a temporary folder renamed into place; the newest KEEP folders are kept.
// A failed build is logged; the last good bundle of the cache (its `last` file) is served then, or none (the page
// without its modules: the plain scripts still run). /api/me says which (`webBuild`).
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, openSync, closeSync, readdirSync, readFileSync, renameSync, rmSync, statSync, unlinkSync, utimesSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { brotliCompress, constants as zc, gzip } from "node:zlib";
import type { BunPlugin } from "bun";
import { errLine } from "./mask.ts";

/** One built file: its name (hashed already: "main-h3zrq4e0.js"; "lib.js" for (2)), its bytes and compressed forms. */
export type WebFile = { name: string; body: Uint8Array; gz?: Uint8Array; br?: Uint8Array };
/** A bundle: the files, the entry, the chunks it imports statically (modulepreload), its stylesheets, (2) when built. */
export type WebBundle = { hash: string; files: WebFile[]; main: string; preload: string[]; css: WebCss; lib?: WebFile; icons?: WebFile; dict?: WebDict };
/** (Stage 8.8n) Each language's dictionary parts: file names of the bundle's `files`. */
export type WebDict = Record<string, { first: string; rest: string }>;
/** (Stage 8.8l) The bundle's stylesheets: the page's first one (none without CSS sources) and, per feature folder with a <f>.css, the file holding its rules. */
export type WebCss = { first?: string; features: Record<string, string> };
/** What the server serves: the bundle (absent when none could be built or read), whether this source built, why not. */
export type WebBuild = { ok: boolean; error?: string; bundle?: WebBundle; from: "cache" | "build" | "last" | "none"; ms: number; compressed: Promise<void>; older?: Map<string, string> };

/** Changes when this file's output changes in a way the hash of its own bytes would not show (it is hashed too). */
const BUILD_MARK = "web3";
/** Cache folders kept (the newest by use). */
export const KEEP = 3;
/** How long a server waits for another process making the same folder, ms. */
const LOCK_WAIT_MS = 120_000;

/** Every file under `dir` (relative to `root`), dot files and node_modules left out, sorted by bytes. */
function filesUnder(root: string, dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let names: string[];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      if (n.startsWith(".") || n === "node_modules") continue;
      const p = join(d, n);
      const st = statSync(p, { throwIfNoEntry: false });
      if (st?.isDirectory()) walk(p);
      else if (st?.isFile()) out.push(relative(root, p));
    }
  };
  walk(join(root, dir));
  return out.sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
}

/**
 * (Stage 8.8b, D431) An extra feature folder's entry: `dir` must be an absolute path holding an index.ts. Throws
 * otherwise (a server given a wrong PIAYN_WEB_EXTRA serves no bundle rather than one without the folder).
 */
export function extraEntry(dir: string): string {
  if (!isAbsolute(dir)) throw new Error(`PIAYN_WEB_EXTRA must be an absolute path: ${dir}`);
  const f = join(dir, "index.ts");
  if (!existsSync(f)) throw new Error(`PIAYN_WEB_EXTRA has no index.ts: ${dir}`);
  return f;
}

/**
 * The source hash (24 hex) of checkout `root`'s web build: web/**, src/shared/**, this file, bun.lock, Bun's version;
 * with `extra`, its folder's path and files too.
 */
export function webSourceHash(root: string, extra?: string): string {
  const h = createHash("sha256").update(`${BUILD_MARK}\0${Bun.version}\0`);
  if (extra) {
    extraEntry(extra);
    h.update(`extra\0${extra}\0`);
    for (const f of filesUnder(extra, ".")) { const b = readFileSync(join(extra, f)); h.update(`${f}\0${b.length}\0`).update(b); }
  }
  h.update(readFileSync(import.meta.path)).update("\0");
  for (const f of ["bun.lock"]) if (existsSync(join(root, f))) h.update(f).update("\0").update(readFileSync(join(root, f))).update("\0");
  // (Stage 8.8n) (4)'s sources: the dictionaries and the page's classic scripts and markup it scans for keys
  const page = PAGE_SOURCES.filter((f) => existsSync(join(root, f)));
  for (const f of [...filesUnder(root, "web"), ...filesUnder(root, join("src", "shared")), ...filesUnder(root, join("public", "i18n")), ...filesUnder(root, join("public", "app.d")), ...page]) {
    const b = readFileSync(join(root, f));
    h.update(`${f}\0${b.length}\0`).update(b);
  }
  return h.digest("hex").slice(0, 24);
}

/** The web/features/<name>/index.ts files of `root`, names in byte order (the "virtual:features" module's imports). */
export function featureEntries(root: string): string[] {
  const dir = join(root, "web", "features");
  if (!existsSync(dir)) return [];
  return readdirSync(dir).filter((n) => !n.startsWith(".") && existsSync(join(dir, n, "index.ts")))
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((n) => join(dir, n, "index.ts"));
}

/** web/styles/ in cascade order (Stage 8.8l): the tokens (the three theme blocks), the reset, the app's frame and shared parts. */
export const STYLE_FILES = ["tokens.css", "base.css", "shell.css"] as const;

/**
 * (Stage 8.8l, D432) The stylesheet's sources in cascade order: web/styles/STYLE_FILES (feature ""), then each
 * web/features/<f>/<f>.css (folders in byte order, with or without an index.ts), then `extra`'s *.css (feature: its
 * folder's name; names in byte order). A rule later in this list wins over an earlier one of equal specificity.
 */
export function cssFiles(root: string, extra?: string): { feature: string; file: string }[] {
  const out: { feature: string; file: string }[] = [];
  for (const n of STYLE_FILES) { const f = join(root, "web", "styles", n); if (existsSync(f)) out.push({ feature: "", file: f }); }
  const dir = join(root, "web", "features");
  const names = existsSync(dir) ? readdirSync(dir).filter((n) => !n.startsWith(".")).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))) : [];
  for (const n of names) { const f = join(dir, n, `${n}.css`); if (existsSync(f)) out.push({ feature: n, file: f }); }
  if (extra) for (const f of filesUnder(extra, ".")) if (f.endsWith(".css") && !f.includes("/")) out.push({ feature: extra.split("/").filter(Boolean).at(-1)!, file: join(extra, f) });
  return out;
}

/**
 * The Bun plugin of the virtual modules: "virtual:features" (with `extra`'s index.ts last) and (2)'s entry
 * "piayn:lib-entry". Also for a test's Bun.plugin.
 */
export function webPlugin(root: string, extra?: string): BunPlugin {
  const extraFile = extra ? extraEntry(extra) : undefined;
  return {
    name: "piayn-web",
    setup(b) {
      b.onResolve({ filter: /^virtual:features$/ }, () => ({ path: "features", namespace: "piayn-virtual" }));
      b.onResolve({ filter: /^piayn:lib-entry$/ }, () => ({ path: "lib-entry", namespace: "piayn-virtual" }));
      b.onResolve({ filter: /^piayn:styles$/ }, () => ({ path: "styles", namespace: "piayn-virtual" }));
      b.onLoad({ filter: /.*/, namespace: "piayn-virtual" }, (a) => a.path === "styles" ? {
        loader: "css",
        contents: cssFiles(root, extra).map((f) => `@import ${JSON.stringify(f.file)};\n`).join(""),
      } : ({
        loader: "js",
        contents: a.path === "features"
          ? [...featureEntries(root), ...(extraFile ? [extraFile] : [])].map((f) => `import ${JSON.stringify(f)};\n`).join("") || "export {};\n"
          : i18nPart(root) + `import * as m from ${JSON.stringify(join(root, "web", "lib", "index.ts"))};\nglobalThis.PiaynLib = m.default ?? { ...m };\n` + earlyPart(root),
      }));
    },
  };
}

/**
 * (Stage 8.8n, D432) The lib entry's first import when there is web/core/i18n-page.ts: the page's i18n runtime
 * (window.PiaynI18n) is made before web/lib, app.js and the module bundle run.
 */
function i18nPart(root: string): string {
  const f = join(root, "web", "core", "i18n-page.ts");
  return existsSync(f) ? `import ${JSON.stringify(f)};\n` : "";
}

/**
 * (Stage 8.5a, D421) The lib entry's second part when there is web/core/early.ts: its exports (the page's stores and
 * list actions) on PiaynLib, so the vanilla app has them before it runs.
 */
function earlyPart(root: string): string {
  const f = join(root, "web", "core", "early.ts");
  return existsSync(f) ? `import * as early from ${JSON.stringify(f)};\nObject.assign(globalThis.PiaynLib, early);\n` : "";
}

/** The web UI's locales (public/i18n/<locale>.js; ko is the source dictionary), in picker order (= web/core/i18n.ts LOCALES). */
export const I18N_LOCALES = ["ko", "en", "ja", "zh-CN"] as const;
/** (Stage 8.8n) The page's own files (4) scans besides the builds' inputs: the vanilla app and the markup. */
const PAGE_SOURCES = [join("public", "app.js"), join("public", "index.html")];
/** (Stage 8.8n) Keys always in a dictionary's first part: request errors (wave 8.8 decision 3), the thinking hints, the language's own name. */
export const DICT_FIRST = [/^err\./, /^think\.hint\./, /^lang\.name$/];
/** Checkout `root`'s dictionary of locale `l` (public/i18n/<l>.js run on an object of its own), keys in file order. */
export function readDict(root: string, l: string): Record<string, string> {
  const r: { PiaynLocales?: Record<string, Record<string, string>> } = {};
  new Function("window", readFileSync(join(root, "public", "i18n", `${l}.js`), "utf8"))(r);
  const d = r.PiaynLocales?.[l];
  if (!d) throw new Error(`public/i18n/${l}.js registers no dictionary ${l}`);
  return d;
}
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/**
 * (Stage 8.8n, D432) The keys of `keys` the code `sources` (their texts) names: a string literal ('k', "k", `k`)
 * that is a key, and a template literal whose text before its first ${...} starts like a key ("x.") made into a
 * pattern (each ${...} one name: letters, digits, "_", "-"), plus DICT_FIRST.
 */
export function firstScreenKeys(keys: Iterable<string>, sources: Iterable<string>): Set<string> {
  const all = [...keys], known = new Set(all), out = new Set<string>(), made: RegExp[] = [...DICT_FIRST];
  const seen = new Set<string>();
  for (const src of sources) {
    for (const m of src.matchAll(/["'`]([\w.-]+)["'`]/g)) if (known.has(m[1]!)) out.add(m[1]!);
    for (const m of src.matchAll(/`((?:[\w.-]|\$\{[^`{}]*\})*\$\{[^`{}]*\}(?:[\w.-]|\$\{[^`{}]*\})*)`|`([\w.-]*)\$\{/g)) {
      const parts = m[1] !== undefined ? m[1].split(/\$\{[^`{}]*\}/) : [m[2]!];
      if (!/^[A-Za-z][\w-]*\./.test(parts[0]!)) continue;
      // (a whole template: its pattern; one this cannot read to its end (a ${...} with braces): what starts like it)
      const re = parts.map(escapeRe).join("[\\w-]+") + (m[1] !== undefined ? "$" : "");
      if (!seen.has(re)) { seen.add(re); made.push(new RegExp(`^${re}`)); }
    }
  }
  for (const k of all) if (!out.has(k) && made.some((r) => r.test(k))) out.add(k);
  return out;
}
/** A dictionary part as a classic script: adds `entries` to globalThis.PiaynLocales[l]. */
export function dictScript(l: string, entries: [string, string][]): string {
  return `"use strict";(function(r){var L=r.PiaynLocales=r.PiaynLocales||{};L[${JSON.stringify(l)}]=Object.assign(L[${JSON.stringify(l)}]||{},${JSON.stringify(Object.fromEntries(entries))})})(typeof window!=="undefined"?window:globalThis);\n`;
}
/** The source files of `outputs` (a build's metafile outputs, by name) `names` (paths relative to the build's cwd), virtual modules and packages left out. */
function inputsOf(outputs: Record<string, { inputs: Record<string, unknown> }>, names: Iterable<string>): string[] {
  const out = new Set<string>();
  for (const n of names) for (const i of Object.keys(outputs[n]?.inputs ?? {})) if (!i.includes(":") && !i.includes("node_modules")) out.add(resolve(i));
  return [...out];
}
/**
 * (Stage 8.8n) The parts of web/lib's modules (`files`; lib.js holds them all) the first screen's code `others` can
 * reach: a top-level declaration whose name that code or a module's top-level statements (install: its registrations,
 * its Object.assign(api, { ... }) lists left out) name, then every declaration a reached one names (names across
 * modules, by identifier: more is kept, never less); plus the top-level statements. A helper only a lazy chunk calls
 * (a settings pane's) is not reached: its keys go to the rest, which the chunk waits for. TypeScript's parser; without
 * it (never: a dependency) the whole files.
 */
async function libReach(files: string[], others: string[]): Promise<string[]> {
  let ts: typeof import("typescript");
  try { ts = (await import("typescript")).default; } catch { return files.map((f) => readFileSync(f, "utf8")); }
  const ASSIGN = /Object\.assign\(api,\s*\{[^}]*\}\)/g;
  const ident = (s: string) => s.match(/[A-Za-z_$][\w$]*/g) ?? [];
  const decls = new Map<string, string[]>(), tops: string[] = [];
  for (const f of files) {
    const sf = ts.createSourceFile(f, readFileSync(f, "utf8"), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    for (const st of sf.statements) {
      const names: string[] = [];
      if ((ts.isFunctionDeclaration(st) || ts.isClassDeclaration(st)) && st.name && st.name.text !== "install") names.push(st.name.text);
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) names.push(d.name.text);
      const text = st.getText(sf);
      if (!names.length) { tops.push(text.replace(ASSIGN, "")); continue; }
      for (const n of names) decls.set(n, [...(decls.get(n) ?? []), text]);
    }
  }
  const out = [...tops], done = new Set<string>();
  const queue = [...new Set([...others, ...tops].flatMap(ident))].filter((n) => decls.has(n));
  for (let n = queue.pop(); n !== undefined; n = queue.pop()) {
    if (done.has(n)) continue;
    done.add(n);
    for (const text of decls.get(n)!) { out.push(text); for (const m of ident(text)) if (decls.has(m) && !done.has(m)) queue.push(m); }
  }
  return out;
}
/**
 * (Stage 8.8n, D432) (4): each locale's dictionary split by firstScreenKeys over the first screen's code: the files
 * `code` (the builds' inputs; web/lib's through libReach) and PAGE_SOURCES with app.d/*.js; the parts as bundle files.
 * None without public/i18n/ko.js.
 */
export async function dictParts(root: string, code: string[]): Promise<{ files: WebFile[]; dict: WebDict } | undefined> {
  if (!existsSync(join(root, "public", "i18n", "ko.js"))) return undefined;
  const page = [...PAGE_SOURCES, ...filesUnder(root, join("public", "app.d")).filter((f) => f.endsWith(".js"))].map((f) => join(root, f));
  const libDir = join(root, "web", "lib") + "/";
  const all = [...new Set([...code, ...page])].filter((f) => existsSync(f));
  const others = all.filter((f) => !f.startsWith(libDir)).map((f) => readFileSync(f, "utf8"));
  const texts = [...others, ...(await libReach(all.filter((f) => f.startsWith(libDir)), others))];
  const source = readDict(root, "ko");
  const first = firstScreenKeys(Object.keys(source), texts);
  const files: WebFile[] = [], dict: WebDict = {};
  const file = (stem: string, s: string): string => {
    const body = new TextEncoder().encode(s);
    const name = `${stem}-${createHash("sha256").update(body).digest("hex").slice(0, 10)}.js`;
    files.push({ name, body });
    return name;
  };
  for (const l of I18N_LOCALES) {
    const entries = Object.entries(l === "ko" ? source : readDict(root, l));
    dict[l] = { first: file(`dict-${l}`, dictScript(l, entries.filter(([k]) => first.has(k)))), rest: file(`dict-${l}-rest`, dictScript(l, entries.filter(([k]) => !first.has(k)))) };
  }
  return { files, dict };
}

/** The icons' sprite file name of `body` (Stage 8.8h): icons.<sha256, 12 hex>.svg. */
export const iconsName = (body: Uint8Array) => `icons.${createHash("sha256").update(body).digest("hex").slice(0, 12)}.svg`;
/** The sprite as served: its comments but the license's ("License" in it) and the white space between tags left out. */
export const iconsMin = (svg: string) => svg.replace(/<!--[\s\S]*?-->/g, (c) => (c.includes("License") ? c : "")).replace(/>\s+</g, "><").trim() + "\n";
/** Checkout `root`'s web/icons.svg as a built file (iconsMin; none: undefined). Also src/static.ts's when there is no bundle. */
export function iconsFile(root: string): WebFile | undefined {
  const p = join(root, "web", "icons.svg");
  if (!existsSync(p)) return undefined;
  const body = new TextEncoder().encode(iconsMin(readFileSync(p, "utf8")));
  return { name: iconsName(body), body };
}

/** A failed build's error, masked whole and cut (its first three messages: Bun.build throws an AggregateError). */
const errText = (e: any) => errLine(Array.isArray(e?.errors) && e.errors.length ? e.errors.slice(0, 3).map(String).join("; ") : e, 600);

/** The chunks `entry` imports statically, transitively (not itself, not the dynamic ones), in first-seen order. */
function staticChunks(entry: string, text: Map<string, string>): string[] {
  const scan = new Bun.Transpiler({ loader: "js" });
  const seen = new Set<string>([entry]);
  const out: string[] = [];
  const visit = (name: string) => {
    for (const i of scan.scanImports(text.get(name) ?? "")) {
      if (i.kind !== "import-statement") continue;
      const n = i.path.replace(/^\.\//, "");
      if (seen.has(n) || !text.has(n)) continue;
      seen.add(n);
      out.push(n);
      visit(n);
    }
  };
  visit(entry);
  return out;
}

/** Builds checkout `root`'s web/ (and `extra`'s feature) in memory (no compressed forms). Throws when a build fails. */
export async function buildWeb(root: string, hash = webSourceHash(root), extra?: string): Promise<WebBundle> {
  const plugins = [webPlugin(root, extra)];
  const define = { "process.env.NODE_ENV": '"production"' };
  const built = await Bun.build({ entrypoints: [join(root, "web", "main.tsx")], splitting: true, format: "esm", target: "browser", minify: true, naming: "[name]-[hash].[ext]", define, plugins, metafile: true } as Parameters<typeof Bun.build>[0]);
  if (!built.success) throw new Error(built.logs.map(String).join("; ") || "the build failed");
  const files: WebFile[] = [];
  const text = new Map<string, string>();
  let main = "";
  for (const o of built.outputs) {
    const name = o.path.replace(/^\.\//, "");
    if (name.includes("/") || !/^[\w.-]+$/.test(name)) throw new Error(`unexpected output name ${o.path}`);
    const body = new Uint8Array(await o.arrayBuffer());
    files.push({ name, body });
    if (name.endsWith(".js")) text.set(name, new TextDecoder().decode(body));
    if (o.kind === "entry-point" && name.endsWith(".js")) main = name;
  }
  if (!main) throw new Error("no entry in the build's output");
  if (files.some((f) => f.name.endsWith(".css"))) throw new Error("a web/ module imports CSS (a feature's <f>.css is the stylesheet's, never imported: src/web-build.ts (3))");
  const css: WebCss = { features: {} };
  const sources = cssFiles(root, extra);
  if (sources.length) {
    const s = await Bun.build({ entrypoints: ["piayn:styles"], target: "browser", minify: true, naming: "styles-[hash].[ext]", plugins });
    if (!s.success) throw new Error(s.logs.map(String).join("; ") || "the stylesheet's build failed");
    const o = s.outputs.find((x) => x.path.endsWith(".css"));
    const name = o?.path.replace(/^\.\//, "") ?? "";
    if (!o || !/^styles-[0-9a-z]+\.css$/.test(name)) throw new Error(`unexpected stylesheet output ${o?.path}`);
    files.push({ name, body: new Uint8Array(await o.arrayBuffer()) });
    css.first = name;
    for (const f of sources) if (f.feature) css.features[f.feature] = name;
  }
  let lib: WebFile | undefined;
  type Meta = { metafile?: { outputs: Record<string, { inputs: Record<string, unknown> }> } };
  const preload = staticChunks(main, text);
  // (Stage 8.8n) the first screen's code: the entry's and its static chunks' inputs (the metafile names outputs as the build's cwd sees them), then (2)'s
  const outs = (built as Meta).metafile?.outputs ?? {};
  const firstNames = new Set([main, ...preload]);
  const code = inputsOf(outs, Object.keys(outs).filter((o) => firstNames.has(o.replace(/^.*\//, ""))));
  if (existsSync(join(root, "web", "lib", "index.ts"))) {
    const l = await Bun.build({ entrypoints: ["piayn:lib-entry"], format: "iife", target: "browser", minify: true, define, plugins, metafile: true } as Parameters<typeof Bun.build>[0]);
    if (!l.success) throw new Error(l.logs.map(String).join("; ") || "the lib build failed");
    lib = { name: "lib.js", body: new Uint8Array(await l.outputs[0]!.arrayBuffer()) };
    const lo = (l as Meta).metafile?.outputs ?? {};
    code.push(...inputsOf(lo, Object.keys(lo)));
  }
  const parts = await dictParts(root, code);
  if (parts) files.push(...parts.files);
  return { hash, files, main, preload, css, lib, icons: iconsFile(root), ...(parts ? { dict: parts.dict } : {}) };
}

type Manifest = { v: 1 | 2; hash: string; main: string; preload: string[]; css: WebCss | string[]; files: string[]; lib: boolean; icons?: string; dict?: WebDict };
/** (Stage 8.8n) A manifest's dictionary parts when every one names a file of its list (else none: the page carries the whole dictionaries). */
function manifestDict(m: Manifest): WebDict | undefined {
  const d = m.dict;
  if (!d || typeof d !== "object") return undefined;
  const ok = I18N_LOCALES.every((l) => typeof d[l]?.first === "string" && typeof d[l]?.rest === "string" && m.files.includes(d[l].first) && m.files.includes(d[l].rest));
  return ok ? Object.fromEntries(I18N_LOCALES.map((l) => [l, { first: d[l]!.first, rest: d[l]!.rest }])) : undefined;
}
/** A manifest's css (v1, before Stage 8.8l: the entry's imported stylesheets, a list). */
const manifestCss = (c: Manifest["css"]): WebCss => Array.isArray(c) ? { first: c[0], features: {} } : { first: c?.first, features: { ...(c?.features ?? {}) } };
/** A sprite file name of a manifest (anything else: none). */
const ICONS_NAME = /^icons\.[0-9a-f]{12}\.svg$/;

/** Reads the cache folder `dir` (undefined when it is not a whole one). Its compressed forms as far as they are made. */
function readCached(dir: string): WebBundle | undefined {
  try {
    const m = JSON.parse(readFileSync(join(dir, "manifest.json"), "utf8")) as Manifest;
    if (m.v !== 1 && m.v !== 2) return undefined;
    const read = (name: string): WebFile => {
      const f: WebFile = { name, body: new Uint8Array(readFileSync(join(dir, name))) };
      for (const z of ["gz", "br"] as const) if (existsSync(join(dir, `${name}.${z}`))) f[z] = new Uint8Array(readFileSync(join(dir, `${name}.${z}`)));
      return f;
    };
    const now = new Date();
    try { utimesSync(dir, now, now); } catch {} // (in use: pruned last)
    const icons = typeof m.icons === "string" && ICONS_NAME.test(m.icons) ? read(m.icons) : undefined;
    const dict = manifestDict(m);
    return { hash: m.hash, files: m.files.map(read), main: m.main, preload: m.preload, css: manifestCss(m.css), lib: m.lib ? read("lib.js") : undefined, icons, ...(dict ? { dict } : {}) };
  } catch {
    return undefined;
  }
}

/** Writes `b` as cache folder `dir` (a temporary folder renamed into place; a folder there already wins). */
function writeCached(cacheRoot: string, dir: string, b: WebBundle): void {
  const tmp = join(cacheRoot, `.tmp-${b.hash}-${process.pid}-${randomBytes(4).toString("hex")}`);
  try {
    mkdirSync(tmp, { recursive: true, mode: 0o700 });
    for (const f of extras(b)) writeFileSync(join(tmp, f.name), f.body);
    const m: Manifest = { v: 2, hash: b.hash, main: b.main, preload: b.preload, css: b.css, files: b.files.map((f) => f.name), lib: !!b.lib, ...(b.icons ? { icons: b.icons.name } : {}), ...(b.dict ? { dict: b.dict } : {}) };
    writeFileSync(join(tmp, "manifest.json"), JSON.stringify(m));
    try { renameSync(tmp, dir); } catch { /* another process put it there first */ }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** All of a bundle's files: the build's, lib.js, the sprite. */
const extras = (b: WebBundle): WebFile[] => [...b.files, ...(b.lib ? [b.lib] : []), ...(b.icons ? [b.icons] : [])];

/** The bundle's files without a compressed form get them (zlib's thread pool), each written next to its file. */
async function compressMissing(dir: string, b: WebBundle): Promise<void> {
  const z = (f: (cb: (e: Error | null, out: Buffer) => void) => void) => new Promise<Uint8Array | undefined>((done) => f((e, out) => done(e ? undefined : new Uint8Array(out))));
  const put = (name: string, bytes: Uint8Array) => {
    const tmp = join(dir, `.${name}.${process.pid}.tmp`);
    try { writeFileSync(tmp, bytes); renameSync(tmp, join(dir, name)); } catch { rmSync(tmp, { force: true }); }
  };
  for (const f of extras(b)) {
    if (!f.gz) { const g = await z((cb) => gzip(f.body, { level: 9 }, cb)); if (g && !f.gz) { f.gz = g; put(`${f.name}.gz`, g); } }
    if (!f.br) { const r = await z((cb) => brotliCompress(f.body, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }, cb)); if (r && !f.br) { f.br = r; put(`${f.name}.br`, r); } }
  }
}

/** Keeps the newest KEEP cache folders (and `keep`); removes the others and temporary folders over an hour old. */
function prune(cacheRoot: string, keep: string): void {
  let names: string[];
  try { names = readdirSync(cacheRoot); } catch { return; }
  const hour = Date.now() - 3_600_000;
  const dirs: { n: string; t: number }[] = [];
  for (const n of names) {
    const st = statSync(join(cacheRoot, n), { throwIfNoEntry: false });
    if (!st?.isDirectory()) continue;
    if (n.startsWith(".tmp-")) { if (st.mtimeMs < hour) rmSync(join(cacheRoot, n), { recursive: true, force: true }); continue; }
    if (/^[0-9a-f]{24}$/.test(n)) dirs.push({ n, t: st.mtimeMs });
  }
  dirs.sort((a, b) => b.t - a.t);
  for (const d of dirs.slice(KEEP)) if (d.n !== keep) rmSync(join(cacheRoot, d.n), { recursive: true, force: true });
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };

/**
 * Takes the lock file `path` (its content: this pid): true; false when a live process holds it. A lock whose process
 * is gone is taken over.
 */
function takeLock(path: string): boolean {
  for (let i = 0; i < 3; i++) {
    try { const fd = openSync(path, "wx", 0o600); writeFileSync(fd, String(process.pid)); closeSync(fd); return true; } catch (e: any) { if (e?.code !== "EEXIST") throw e; }
    const pid = Number(readFileSync(path, "utf8").trim() || NaN);
    if (Number.isInteger(pid) && pid > 0 && alive(pid)) return false;
    try { unlinkSync(path); } catch {}
  }
  return false;
}

export type WebBundleOptions = {
  /** The checkout (web/, src/shared/, bun.lock). */
  root: string;
  /** The cache root (PIAYN_WEB_CACHE, else $PIAYN_HOME/data/cache/web). */
  cacheRoot: string;
  /** (Stage 8.8b, D431; tests only) One more feature folder (absolute, with an index.ts): PIAYN_WEB_EXTRA. */
  extra?: string;
  log?: (line: string) => void;
  /** (tests) The build in place of buildWeb. */
  build?: (root: string, hash: string, extra?: string) => Promise<WebBundle>;
};

/**
 * The server's bundle for `root` (see the file's head): the cache folder of its source hash, else a build written
 * there (under its lock), else the last good one, else none. `compressed`: the compressed forms still to make, made
 * after (never awaited by the server; the test run's build waits for it).
 */
export async function webBundle(o: WebBundleOptions): Promise<WebBuild> {
  const t0 = performance.now();
  const log = o.log ?? (() => {});
  const done = (r: Omit<WebBuild, "ms" | "compressed">, dir?: string): WebBuild => {
    const ms = Math.round(performance.now() - t0);
    const compressed = r.bundle && dir ? compressMissing(dir, r.bundle).catch(() => {}) : Promise.resolve();
    return { ...r, ms, compressed, ...(r.bundle ? { older: olderWebFiles(o.cacheRoot, r.bundle) } : {}) };
  };
  if (!existsSync(join(o.root, "web", "main.tsx"))) return done({ ok: true, from: "none" });
  let hash: string;
  try { hash = webSourceHash(o.root, o.extra); } catch (e) { log(`web: cannot read the sources: ${errText(e)}`); return done({ ok: false, error: errText(e), from: "none" }); }
  const dir = join(o.cacheRoot, hash);
  mkdirSync(o.cacheRoot, { recursive: true, mode: 0o700 });
  let cached = readCached(dir);
  if (cached) return done({ ok: true, bundle: cached, from: "cache" }, dir);
  const lock = `${dir}.lock`;
  let mine = takeLock(lock);
  if (!mine) {
    const until = Date.now() + LOCK_WAIT_MS;
    while (!(cached = readCached(dir)) && Date.now() < until && existsSync(lock)) await Bun.sleep(50);
    if (cached) return done({ ok: true, bundle: cached, from: "cache" }, dir);
    mine = takeLock(lock);
  }
  try {
    if ((cached = readCached(dir))) return done({ ok: true, bundle: cached, from: "cache" }, dir);
    let b: WebBundle;
    try {
      b = await (o.build ?? buildWeb)(o.root, hash, o.extra);
    } catch (e) {
      const error = errText(e);
      log(`web: the build failed: ${error}`);
      let last: string | undefined;
      try { last = readFileSync(join(o.cacheRoot, "last"), "utf8").trim(); } catch {}
      const prev = last && /^[0-9a-f]{24}$/.test(last) ? readCached(join(o.cacheRoot, last)) : undefined;
      if (prev) log(`web: serving the last good build (${last})`);
      return done({ ok: false, error, bundle: prev, from: prev ? "last" : "none" }, prev ? join(o.cacheRoot, last!) : undefined);
    }
    writeCached(o.cacheRoot, dir, b);
    const kept = readCached(dir) ?? b;
    try { writeFileSync(join(o.cacheRoot, `.last.${process.pid}`), hash); renameSync(join(o.cacheRoot, `.last.${process.pid}`), join(o.cacheRoot, "last")); } catch {}
    prune(o.cacheRoot, hash);
    log(`web: built ${hash} in ${Math.round(performance.now() - t0)} ms (${kept.files.length} file(s)${kept.lib ? " and lib.js" : ""})`);
    return done({ ok: true, bundle: kept, from: "build" }, existsSync(dir) ? dir : undefined);
  } finally {
    if (mine) try { unlinkSync(lock); } catch {}
  }
}

/**
 * (Stage 8.8d, D435) The files of the other bundles the cache keeps (at most KEEP - 1 of them): a name not in `b`'s own
 * list -> the folder that has it. A tab opened before a restart (its page names the old hash's files) asks for a lazy
 * chunk of its own bundle later; src/static.ts serves it from here under /assets/web/ (the names carry their hash: no
 * two bundles share a name with other bytes). A folder pruned meanwhile: that request is a 404, the page's import
 * failure says "a new version" (web/core/chunk.ts). (Stage 8.8h) Their icons' sprites too (icons.<hash>.svg: the old
 * page's markup and preload name it; src/static.ts serves it under /assets/).
 */
export function olderWebFiles(cacheRoot: string, b: WebBundle): Map<string, string> {
  const out = new Map<string, string>();
  const own = new Set(b.files.map((f) => f.name));
  let names: string[];
  try { names = readdirSync(cacheRoot); } catch { return out; }
  for (const n of names.sort()) {
    if (!/^[0-9a-f]{24}$/.test(n) || n === b.hash) continue;
    try {
      const m = JSON.parse(readFileSync(join(cacheRoot, n, "manifest.json"), "utf8")) as Manifest;
      if ((m.v !== 1 && m.v !== 2) || !Array.isArray(m.files)) continue;
      for (const f of m.files) if (typeof f === "string" && /^[\w-]+-[0-9a-z]+\.(?:js|css)$/.test(f) && !own.has(f) && !out.has(f)) out.set(f, join(cacheRoot, n));
      if (typeof m.icons === "string" && ICONS_NAME.test(m.icons) && m.icons !== b.icons?.name && !out.has(m.icons)) out.set(m.icons, join(cacheRoot, n));
    } catch {}
  }
  return out;
}

/** The cache root of a server: PIAYN_WEB_CACHE when set, else <data>/cache/web. */
export function webCacheRoot(data: string, env: Record<string, string | undefined> = process.env): string {
  return env.PIAYN_WEB_CACHE ? env.PIAYN_WEB_CACHE : join(data, "cache", "web");
}
