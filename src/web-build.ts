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
import { isAbsolute, join, relative } from "node:path";
import { brotliCompress, constants as zc, gzip } from "node:zlib";
import type { BunPlugin } from "bun";
import { errLine } from "./mask.ts";

/** One built file: its name (hashed already: "main-h3zrq4e0.js"; "lib.js" for (2)), its bytes and compressed forms. */
export type WebFile = { name: string; body: Uint8Array; gz?: Uint8Array; br?: Uint8Array };
/** A bundle: the files, the entry, the chunks it imports statically (modulepreload), its stylesheets, (2) when built. */
export type WebBundle = { hash: string; files: WebFile[]; main: string; preload: string[]; css: WebCss; lib?: WebFile; icons?: WebFile };
/** (Stage 8.8l) The bundle's stylesheets: the page's first one (none without CSS sources) and, per feature folder with a <f>.css, the file holding its rules. */
export type WebCss = { first?: string; features: Record<string, string> };
/** What the server serves: the bundle (absent when none could be built or read), whether this source built, why not. */
export type WebBuild = { ok: boolean; error?: string; bundle?: WebBundle; from: "cache" | "build" | "last" | "none"; ms: number; compressed: Promise<void>; older?: Map<string, string> };

/** Changes when this file's output changes in a way the hash of its own bytes would not show (it is hashed too). */
const BUILD_MARK = "web2";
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
  for (const f of [...filesUnder(root, "web"), ...filesUnder(root, join("src", "shared"))]) {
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
          : `import * as m from ${JSON.stringify(join(root, "web", "lib", "index.ts"))};\nglobalThis.PiaynLib = m.default ?? { ...m };\n` + earlyPart(root),
      }));
    },
  };
}

/**
 * (Stage 8.5a, D421) The lib entry's second part when there is web/core/early.ts: its exports (the page's stores and
 * list actions) on PiaynLib, so the vanilla app has them before it runs.
 */
function earlyPart(root: string): string {
  const f = join(root, "web", "core", "early.ts");
  return existsSync(f) ? `import * as early from ${JSON.stringify(f)};\nObject.assign(globalThis.PiaynLib, early);\n` : "";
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
  const built = await Bun.build({ entrypoints: [join(root, "web", "main.tsx")], splitting: true, format: "esm", target: "browser", minify: true, naming: "[name]-[hash].[ext]", define, plugins });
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
  if (existsSync(join(root, "web", "lib", "index.ts"))) {
    const l = await Bun.build({ entrypoints: ["piayn:lib-entry"], format: "iife", target: "browser", minify: true, define, plugins });
    if (!l.success) throw new Error(l.logs.map(String).join("; ") || "the lib build failed");
    lib = { name: "lib.js", body: new Uint8Array(await l.outputs[0]!.arrayBuffer()) };
  }
  return { hash, files, main, preload: staticChunks(main, text), css, lib, icons: iconsFile(root) };
}

type Manifest = { v: 1 | 2; hash: string; main: string; preload: string[]; css: WebCss | string[]; files: string[]; lib: boolean; icons?: string };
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
    return { hash: m.hash, files: m.files.map(read), main: m.main, preload: m.preload, css: manifestCss(m.css), lib: m.lib ? read("lib.js") : undefined, icons };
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
    const m: Manifest = { v: 2, hash: b.hash, main: b.main, preload: b.preload, css: b.css, files: b.files.map((f) => f.name), lib: !!b.lib, ...(b.icons ? { icons: b.icons.name } : {}) };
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
