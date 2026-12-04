// Static files: content-hashed JS/CSS (immutable; index.html names them by {{NAME_EXT}} placeholders, e.g. {{APP_JS}},
// {{I18N_ZH_CN_JS}} for i18n/zh-CN.js: every non-alphanumeric character becomes "_"), index.html (no-cache; one page
// per language, carrying that language's dictionary only, picked by the piayn-lang cookie or Accept-Language: Stage
// 5.7t3, D309, pageLocale; Vary: Cookie, Accept-Language too; Stage 8.8n, D432: with a web build the dictionary's
// first part, the bundle's dict-<l>-<hash>.js, on {{I18N_DICT}}; every part's URL on {{I18N_META}}), favicon,
// manifest.webmanifest (no-cache). Strong ETags (each page its own) + 304. br (preferred)
// or gzip for JS/CSS and index.html (Stage 5.3l: a static template, one of four fixed pages, nothing secret or
// from the request in it, so no BREACH-like guessing; 79 KB, 17.5 KB gzipped) — never SSE or API responses; Vary:
// Accept-Encoding on everything compressible. Note: browsers advertise br only over https, so plain-http clients get gzip.
// The compressed forms are made when first asked for, then kept (Stage 4.1k: brotli at 11 over every asset at startup
// cost about 3 s of CPU per server start, every test server's too), both on zlib's thread pool, never on the request
// path: gzip (level 9) for the first gzip request, whose headers go at once and whose body follows when it is made
// (Stage 5.3l: Bun.gzipSync there held the event loop about 85 ms on a server's first page load, app.js 32 ms); br in
// the background while that client gets gzip, br once it is made.
// A file with a fragment directory would be served as one asset, the file followed by its fragments (Stage 3.0h,
// assetBody); none is left since app.js and public/app.d went (Stage 8.8m, D429): an asset is the file's bytes. (Stage 8.8l, D432) The stylesheet is the web build's
// (web/styles/ and web/features/<f>/<f>.css, src/web-build.ts (3)): index.html's {{WEB_CSS}} line links its first file
// in the head (the line is empty without a build); public/app.css and css.d/ are gone.
// Every script asset (STATIC_ASSETS' .js: lib.js, theme.js, the whole dictionaries)
// is served without its whitespace and comments (Stage 5.7t1, D308; minifyScript): names kept, the same program. Made
// on its first request, off the request path (Bun.Transpiler's async transform, app.js about 30 ms), then kept, like the
// compressed forms; a script it cannot make so is served as written.
// (Stage 8.1b, D414) The web build (src/web-build.ts, given as `web`): its files under /assets/web/<name>-<hash>.<ext>
// (immutable; their gzip and br made by the build's cache, else when first asked for, as above), named on index.html's
// {{WEB_MODULES}} line (a modulepreload per chunk the entry imports statically, the entry as a module script; the line
// is empty without a build); and its lib.js (web/lib/index.ts as an IIFE) is the lib.js asset, in place
// of public/lib.js and lib.d/ (served as built: already minified).
// (Stage 8.8d, D435) A tab opened before a restart asks for its own bundle's lazy chunks later: the other bundles the
// cache keeps (`webOlder`, src/web-build.ts olderWebFiles) are served under /assets/web/ too, read when first asked for
// (with their .gz / .br when the cache made them), then kept; a folder gone meanwhile: a 404.
// (Stage 8.8h, D430) The icons' sprite (web/icons.svg): the bundle's `icons`, else (no bundle) read from the checkout
// (publicDir's ../web), served as /assets/icons.<hash>.svg (immutable, gzip / br) and named by {{ICONS_SVG}} (the
// page's preload #icons and its markup's <use href>); an older kept bundle's sprite is served too (an old tab's page).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { brotliCompress, constants as zc, gzip } from "node:zlib";
import { errLine } from "./mask.ts";
import { I18N_LOCALES, iconsFile, type WebBundle, type WebFile } from "./web-build.ts";

type Asset = Gzipped & { zip?: boolean; br?: Uint8Array; brMaking?: boolean; etag: string; type: string; cache: string };
/**
 * What gzipBody keeps on a served file: its bytes, or (Stage 5.7t1) how to make them (`bodyFrom`, called once, on the
 * first request that needs them) and that making under way; their gzip form once made, the making under way.
 */
export type Gzipped = { body?: Uint8Array; bodyFrom?: () => Promise<Uint8Array>; bodyMaking?: Promise<Uint8Array>; gz?: Uint8Array; gzMaking?: Promise<Uint8Array> };
/** `e`'s bytes: read already, or made (once: requests meanwhile share the making). */
function bytesOf(e: Gzipped): Promise<Uint8Array> {
  return e.body ? Promise.resolve(e.body) : (e.bodyMaking ??= e.bodyFrom!().then((b) => (e.body = b)));
}
/** A body that gives `made`'s bytes when they are made (the answer's headers go now). */
const later = (made: Promise<Uint8Array>) => new ReadableStream<Uint8Array>({ async start(c) { c.enqueue(await made); c.close(); } });
/** The plain body of `e` for a 200 answer: its bytes once made, else a stream that gives them when they are (Stage 5.7t1). */
function plainBody(e: Gzipped): Uint8Array | ReadableStream<Uint8Array> {
  return e.body ?? later(bytesOf(e));
}
/**
 * The gzip body of `e` for a 200 answer (Stage 5.3l): the bytes once made, else a stream that gives them when they
 * are, so the answer's headers go now. Made once at `level` on zlib's thread pool, never on the request path, and
 * shared by the requests that come meanwhile; a failure (never seen) makes it here instead, so an answer that said
 * gzip always gets it. After `e`'s own bytes when they are still to be made (Stage 5.7t1). Also src/vendor.ts's (the
 * render frame's Mermaid chunks: up to 80 ms each).
 */
export function gzipBody(e: Gzipped, level: 6 | 9): Uint8Array | ReadableStream<Uint8Array> {
  if (e.gz) return e.gz;
  const made = (e.gzMaking ??= bytesOf(e).then((body) => new Promise((done) => gzip(body, { level }, (err, out) => done((e.gz = err ? Bun.gzipSync(body, { level }) : new Uint8Array(out)))))));
  return later(made);
}
/** Is `a`'s br form made? Not yet: starts making it in the background (once, after its bytes; a failure leaves it gzip only). */
function brReady(a: Asset): boolean {
  if (a.br) return true;
  if (!a.brMaking) {
    a.brMaking = true;
    void bytesOf(a).then((body) => brotliCompress(body, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }, (err, out) => { if (!err) a.br = new Uint8Array(out); }));
  }
  return false;
}

/**
 * (Stage 5.7t1, D308) Bun's transpiler printing a script without whitespace or comments. No dead-code elimination (it
 * would empty an `if (false)` block), no renaming, no syntax minifying: the program is the same, its literals printed
 * the printer's way (0x10 as 16, "\x41" as "A"; a lone surrogate stays an escape).
 */
const MINIFIER = new Bun.Transpiler({ loader: "js", minifyWhitespace: true, deadCodeElimination: false });
/** A script whose first statement (after comments) is the "use strict" directive: strict as a whole. */
const STRICT_PROLOGUE = /^(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*(["'])use strict\1/;
const count = (s: string, re: RegExp) => s.match(re)?.length ?? 0;
/** What the hash of a script asset covers besides its source: the printer that makes its bytes (a Bun upgrade may print otherwise). */
export const MINIFY_MARK = `min1 ${Bun.version}\0`;
/**
 * `src` without its whitespace and comments (Stage 5.7t1, D308; MINIFIER), on the transpiler's thread, not the
 * caller's. The printer reads the script as a module: it drops every "use strict" directive and prints a top-level
 * `this` as `exports`. So a script strict as a whole gets its directive back in front; one that has a "use strict"
 * elsewhere but not in its prologue (a function made strict would lose it), or whose output has an `exports` the
 * source does not, throws (its caller serves it as written), as does one that does not parse.
 */
export async function minifyScript(src: string): Promise<string> {
  const strict = STRICT_PROLOGUE.test(src);
  if (!strict && /(["'])use strict\1/.test(src)) throw new Error('a "use strict" not in the prologue');
  const out = await MINIFIER.transform(src);
  if (count(out, /\bexports\b/g) > count(src, /\bexports\b/g)) throw new Error("a top-level this");
  return strict ? `"use strict";${out}` : out;
}
/** The served hash (12 hex) of asset `name` from its source bytes (Stage 5.7t1: a script's covers MINIFY_MARK too). */
export function assetHash(name: string, src: Uint8Array): string {
  const h = createHash("sha256");
  if (name.endsWith(".js")) h.update(MINIFY_MARK);
  return h.update(src).digest("hex").slice(0, 12);
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
export { SECURITY_HEADERS };
/** Locales of the web UI (public/i18n/<locale>.js); ko is the source dictionary. Same list as web/core/i18n.ts LOCALES. */
export { I18N_LOCALES };
export type I18nLocale = (typeof I18N_LOCALES)[number];
/** One locale for a BCP 47 tag, as web/core/i18n.ts normalize ("ko-KR" -> "ko", "zh-TW" -> "zh-CN"), or "" (Stage 5.7t3). */
export function normalizeLocale(tag: string): I18nLocale | "" {
  const base = String(tag || "").trim().toLowerCase().split(/[-_]/)[0];
  return base === "ko" || base === "en" || base === "ja" ? base : base === "zh" ? "zh-CN" : "";
}
/**
 * The language of the page (Stage 5.7t3, D309): the piayn-lang cookie when it names one (web/core/i18n.ts writes it on a
 * pick and at load), else the first of the Accept-Language tags by q (a q of 0, a bad one and "*" skipped; the first 32
 * tags) that maps to one, else ko. The page then carries that dictionary only; web/core/i18n.ts fetches another one when
 * it is wanted.
 */
export function pageLocale(cookie: string | null, acceptLanguage: string | null): I18nLocale {
  for (const c of (cookie ?? "").split(";")) {
    const [k, v] = c.trim().split("=");
    if (k === "piayn-lang" && (I18N_LOCALES as readonly string[]).includes(v ?? "")) return v as I18nLocale;
  }
  const tags = (acceptLanguage ?? "").split(",").slice(0, 32).map((part, i) => {
    const [tag, ...params] = part.trim().split(";");
    const q = params.find((p) => /^\s*q\s*=/i.test(p));
    return { tag: tag!.trim(), q: q === undefined ? 1 : Number(/^\s*q\s*=\s*([0-9.]+)\s*$/i.exec(q)?.[1] ?? NaN), i };
  }).filter((x) => x.tag && x.tag !== "*" && Number.isFinite(x.q) && x.q > 0 && x.q <= 1).sort((a, b) => b.q - a.q || a.i - b.i);
  for (const x of tags) { const l = normalizeLocale(x.tag); if (l) return l; }
  return "ko";
}
/** index.html placeholder for a public/ file: "i18n/zh-CN.js" -> "I18N_ZH_CN_JS", "app.js" -> "APP_JS". */
export const placeholder = (name: string) => name.replace(/[^A-Za-z0-9]/g, "_").toUpperCase();
/**
 * The content-hashed assets, as public/ file names (index.html names each by its placeholder). The one list: loadStatic
 * serves these, and the source checks loop over it (tests/helpers/source.ts uiSources / pageScripts, Stage 3.0t), so a
 * new asset is linted without editing a test's list. A JS/CSS file under public/ that is neither one of these nor a
 * fragment of one fails tests/ui-sources.test.ts.
 */
export const STATIC_ASSETS: readonly string[] = ["lib.js", "theme.js", ...I18N_LOCALES.map((l) => `i18n/${l}.js`)];

/**
 * Fragment directories (Stage 3.0h): a feature can live in its own file, appended to the base file's asset, so two
 * branches that add features do not edit the same lines. Rules (public/app.d/README.md): a fragment shares the base
 * script's top-level scope (no top-level name declared twice: tests/fragments.test.ts); load-time references across
 * fragments only through function calls. (Stage 8.1g) lib.js has none: it is web/lib, built (src/web-build.ts).
 */
export const FRAGMENT_DIRS: Readonly<Record<string, string>> = {}; // (Stage 8.8m, D429: app.js and its app.d went; the page is web/core/page/app.ts)
/**
 * The lib.js served when there is no web/lib build (Stage 8.1g: public/lib.js is gone; the build failed with no good one
 * kept, or a caller gave none): a line in the browser's console instead of a 404, the server's log says why.
 */
export const LIB_UNBUILT = '"use strict";\nconsole.error("piayn: the page\'s helpers (web/lib) were not built; see the server log");\n';
/**
 * The fragments of a public/ file, as paths relative to publicDir ("app.d/plan.js"): the regular files (or links to
 * one) in its fragment directory with its extension, dot files left out (an editor's lock or swap file), sorted by the
 * bytes of their names (locale-independent: "B.js" < "a.js", "10-x.js" < "9-y.js"). A directory or a dangling link
 * named like one is skipped (reading it would stop the server at start). No directory: none.
 */
export function fragmentFiles(publicDir: string, name: string): string[] {
  const dir = FRAGMENT_DIRS[name];
  if (!dir || !existsSync(join(publicDir, dir))) return [];
  const ext = name.slice(name.lastIndexOf("."));
  return readdirSync(join(publicDir, dir)).filter((f) => f.endsWith(ext) && !f.startsWith(".")
    && statSync(join(publicDir, dir, f), { throwIfNoEntry: false })?.isFile() === true)
    .sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))).map((f) => `${dir}/${f}`);
}
/**
 * The bytes served for a public/ file: the file, then its fragments in order (fragmentFiles). A part that does not end
 * in a newline gets one before the next part (a trailing line comment never swallows the next file's first line); in a
 * script, a ";" line follows, so a part whose last statement has no semicolon never runs into the next one's leading
 * "(" / "[" / "`" (no ASI there: `featA()\n(function () {})()` would call featA's result).
 */
export function assetBody(publicDir: string, name: string): Buffer {
  const base = readFileSync(join(publicDir, name));
  const frags = fragmentFiles(publicDir, name);
  if (!frags.length) return base;
  const parts: Buffer[] = [base];
  const js = name.endsWith(".js");
  for (const f of frags) {
    if (parts[parts.length - 1]!.at(-1) !== 0x0a) parts.push(Buffer.from("\n"));
    if (js) parts.push(Buffer.from(";\n"));
    parts.push(readFileSync(join(publicDir, f)));
  }
  return Buffer.concat(parts);
}

/** index.html's line for the web build's modules (Stage 8.1b): its tags, or nothing without a build. */
export const WEB_MODULES = "{{WEB_MODULES}}";
/** (Stage 8.8l) index.html's line in its head for the web build's first stylesheet: its link, or nothing without one. */
export const WEB_CSS = "{{WEB_CSS}}";
/** The URL of a web build file. */
export const webUrl = (name: string) => `/assets/web/${name}`;
/** (Stage 8.8n) index.html's lines for the page's dictionary script and for every dictionary part's URL. */
export const I18N_DICT = "{{I18N_DICT}}", I18N_META = "{{I18N_META}}";
/** index.html's placeholder for the icons' sprite URL (Stage 8.8h). */
export const ICONS_SVG = "{{ICONS_SVG}}";
const SVG = "image/svg+xml";

export function loadStatic(publicDir: string, o: { log?: (line: string) => void; web?: WebBundle; webOlder?: Map<string, string> } = {}) {
  const assets = new Map<string, Asset>();
  const hashed: Record<string, string> = {};
  const JS = "text/javascript; charset=utf-8";
  const IMMUTABLE = "public, max-age=31536000, immutable";
  const web = o.web;
  for (const f of web?.files ?? []) {
    const type = f.name.endsWith(".css") ? "text/css; charset=utf-8" : f.name.endsWith(".js") ? JS : "application/octet-stream";
    // (the build's file is the asset: a compressed form the cache makes later is seen here, one made here is kept there)
    assets.set(webUrl(f.name), Object.assign(f, { zip: true, etag: `"${createHash("sha256").update(f.body).digest("hex").slice(0, 16)}"`, type, cache: IMMUTABLE }));
  }
  // (Stage 8.8h) the icons' sprite: the bundle's, else the checkout's own; none (a test's public/ copy): a URL that is a 404
  const icons: WebFile | undefined = web?.icons ?? iconsFile(join(publicDir, ".."));
  const iconsUrl = `/assets/${icons?.name ?? "icons.svg"}`;
  if (icons) assets.set(iconsUrl, Object.assign(icons, { zip: true, etag: `"${createHash("sha256").update(icons.body).digest("hex").slice(0, 16)}"`, type: SVG, cache: IMMUTABLE }));
  const webTags = web ? [...web.preload.map((n) => `<link rel="modulepreload" href="${webUrl(n)}">`), `<script type="module" src="${webUrl(web.main)}"></script>`].join("\n") : "";
  const cssTag = web?.css.first ? `<link rel="stylesheet" href="${webUrl(web.css.first)}">` : "";
  // the UI's language dictionaries (public/i18n/<locale>.js, see public/i18n/ko.js) are served like the other scripts
  for (const name of STATIC_ASSETS) {
    const js = name.endsWith(".js");
    const type = js ? JS : "text/css; charset=utf-8";
    if (name === "lib.js" && web?.lib) {
      // (Stage 8.1b) web/lib's IIFE: built and minified already
      const hash = assetHash(name, web.lib.body);
      hashed[name] = `/assets/lib.${hash}.js`;
      assets.set(hashed[name], Object.assign(web.lib, { zip: true, etag: `"${hash}"`, type, cache: IMMUTABLE }));
      continue;
    }
    const src = name === "lib.js" && !existsSync(join(publicDir, name)) ? Buffer.from(LIB_UNBUILT) : assetBody(publicDir, name);
    // (Stage 5.7t1, D308) a script's bytes are made on its first request: hashed by its source (and the printer), so
    // the page names it without making it at start (Stage 4.1k: nothing costly per server start)
    const hash = assetHash(name, src);
    const dot = name.lastIndexOf(".");
    const url = `/assets/${name.slice(0, dot)}.${hash}${name.slice(dot)}`;
    hashed[name] = url;
    const bodyFrom = () => minifyScript(src.toString("utf8")).then((out) => new TextEncoder().encode(out), (e) => {
      o.log?.(`static: ${name} served as written (not minified: ${errLine(e)})`);
      return new Uint8Array(src);
    });
    assets.set(url, { ...(js ? { bodyFrom } : { body: src }), zip: true, etag: `"${hash}"`, type, cache: "public, max-age=31536000, immutable" });
  }
  const page = readFileSync(join(publicDir, "index.html"), "utf8");
  if (web && !page.includes(WEB_MODULES)) throw new Error(`public/index.html: no ${WEB_MODULES} line`);
  if (!page.includes(WEB_CSS)) throw new Error(`public/index.html: no ${WEB_CSS} line`);
  const template = page.replace(`${WEB_MODULES}\n`, webTags ? `${webTags}\n` : "").replaceAll(WEB_MODULES, webTags)
    .replace(`${WEB_CSS}\n`, cssTag ? `${cssTag}\n` : "").replaceAll(WEB_CSS, cssTag);
  // (Stage 5.7t3, D309) one page per language: that language's dictionary script only (Stage 8.8n, D432: with a web
  // build its first part), every part named on the meta (data-<locale>, data-<locale>-rest) for a later pick and the rest
  const dictUrl = (l: I18nLocale) => (web?.dict ? webUrl(web.dict[l]!.first) : hashed[`i18n/${l}.js`]!);
  const meta = `<meta id="i18n" ${I18N_LOCALES.map((l) => `data-${l.toLowerCase()}="${dictUrl(l)}"${web?.dict ? ` data-${l.toLowerCase()}-rest="${webUrl(web.dict[l]!.rest)}"` : ""}`).join(" ")}>`;
  for (const m of [I18N_DICT, I18N_META]) if (!template.includes(`${m}\n`)) throw new Error(`public/index.html: no ${m} line`);
  const pages = new Map<I18nLocale, Asset>();
  for (const l of I18N_LOCALES) {
    let html = template.replace(I18N_DICT, `<script src="${dictUrl(l)}" defer></script>`).replace(I18N_META, meta);
    for (const [name, url] of Object.entries(hashed)) html = html.replaceAll(`{{${placeholder(name)}}}`, url);
    html = html.replaceAll(ICONS_SVG, iconsUrl);
    const left = /\{\{[A-Z0-9_]+\}\}/.exec(html);
    if (left) throw new Error(`public/index.html: no asset for ${left[0]}`);
    const htmlBody = new TextEncoder().encode(html);
    const htmlEtag = `"${createHash("sha256").update(htmlBody).digest("hex").slice(0, 16)}"`;
    pages.set(l, { body: htmlBody, zip: true, etag: htmlEtag, type: "text/html; charset=utf-8", cache: "no-cache" });
  }
  const icon = readFileSync(join(publicDir, "favicon.svg"));
  const iconAsset = { body: icon, etag: `"${createHash("sha256").update(icon).digest("hex").slice(0, 16)}"`, type: "image/svg+xml", cache: "public, max-age=86400" };
  assets.set("/favicon.svg", iconAsset);
  assets.set("/favicon.ico", iconAsset); // browsers probe /favicon.ico; an SVG body is accepted
  // the tab's status icons (Stage 2.5c, public/lib.js faviconFor): a dot while a session works, another for an unread answer
  for (const name of ["favicon-busy.svg", "favicon-unread.svg"]) {
    const body = readFileSync(join(publicDir, name));
    assets.set(`/${name}`, { body, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`, type: "image/svg+xml", cache: "public, max-age=86400" });
  }
  // home-screen icons (Stage 2.5t): favicon.svg drawn at 180/192/512 px (square: iOS and launchers round it). iOS takes
  // only a PNG apple-touch-icon; the manifest lists the PNGs next to the SVG for launchers that want a raster one.
  for (const name of ["apple-touch-icon.png", "icon-192.png", "icon-512.png"]) {
    const body = readFileSync(join(publicDir, name));
    assets.set(`/${name}`, { body, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`, type: "image/png", cache: "public, max-age=86400" });
  }
  // the web app manifest (Stage 2.5t, linked from index.html): name, standalone display, theme colors, favicon.svg and the PNGs as icons.
  // Not hashed (its URL is what an installed app keeps); no-cache, so a changed one is seen at the next check.
  const manifest = readFileSync(join(publicDir, "manifest.webmanifest"));
  assets.set("/manifest.webmanifest", { body: manifest, etag: `"${createHash("sha256").update(manifest).digest("hex").slice(0, 16)}"`, type: "application/manifest+json; charset=utf-8", cache: "no-cache" });

  /** (D435) An older bundle's file (none: undefined), read once and kept. */
  const older = (pathname: string): Asset | undefined => {
    const name = pathname.startsWith("/assets/web/") ? pathname.slice(12) : /^\/assets\/icons\.[0-9a-f]{12}\.svg$/.test(pathname) ? pathname.slice(8) : "";
    const dir = name ? o.webOlder?.get(name) : undefined;
    if (!dir) return undefined;
    try {
      const body = new Uint8Array(readFileSync(join(dir, name)));
      const z = (ext: string) => { try { return new Uint8Array(readFileSync(join(dir, `${name}.${ext}`))); } catch { return undefined; } };
      const a: Asset = { body, gz: z("gz"), br: z("br"), zip: true, etag: `"${createHash("sha256").update(body).digest("hex").slice(0, 16)}"`, type: name.endsWith(".css") ? "text/css; charset=utf-8" : name.endsWith(".svg") ? SVG : JS, cache: IMMUTABLE };
      assets.set(pathname, a);
      return a;
    } catch {
      return undefined;
    }
  };
  return function serveStatic(req: Request, pathname: string): Response | undefined {
    const page = pathname === "/" || pathname === "/index.html";
    const a = page ? pages.get(pageLocale(req.headers.get("cookie"), req.headers.get("accept-language"))) : assets.get(pathname) ?? older(pathname);
    if (!a || (req.method !== "GET" && req.method !== "HEAD")) return undefined;
    const ae = req.headers.get("accept-encoding") ?? "";
    const enc = a.zip && /\bbr\b/.test(ae) && brReady(a) ? "br" : a.zip && /\bgzip\b/.test(ae) ? "gzip" : undefined;
    const etag = enc ? `${a.etag.slice(0, -1)}-${enc === "br" ? "br" : "gz"}"` : a.etag;
    const headers: Record<string, string> = { ...SECURITY_HEADERS, etag, "cache-control": a.cache, "content-type": a.type };
    if (a.zip) headers.vary = page ? "Accept-Encoding, Cookie, Accept-Language" : "Accept-Encoding";
    const inm = req.headers.get("if-none-match");
    if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag)) return new Response(null, { status: 304, headers });
    if (enc) headers["content-encoding"] = enc;
    if (req.method === "HEAD") return new Response(null, { status: 200, headers });
    return new Response(enc === "br" ? a.br! : enc === "gzip" ? gzipBody(a, 9) : plainBody(a), { status: 200, headers });
  };
}
