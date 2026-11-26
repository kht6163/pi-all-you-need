// Static files: content-hashed JS/CSS (immutable; index.html names them by {{NAME_EXT}} placeholders, e.g. {{APP_JS}},
// {{I18N_ZH_CN_JS}} for i18n/zh-CN.js: every non-alphanumeric character becomes "_"), index.html (no-cache), favicon,
// manifest.webmanifest (no-cache). Strong ETags + 304. br (preferred)
// or gzip for JS/CSS and index.html (Stage 5.3l: a static template, the same bytes for every request, nothing secret or
// from the request in it, so no BREACH-like guessing; 79 KB, 17.5 KB gzipped) — never SSE or API responses; Vary:
// Accept-Encoding on everything compressible. Note: browsers advertise br only over https, so plain-http clients get gzip.
// The compressed forms are made when first asked for, then kept (Stage 4.1k: brotli at 11 over every asset at startup
// cost about 3 s of CPU per server start, every test server's too), both on zlib's thread pool, never on the request
// path: gzip (level 9) for the first gzip request, whose headers go at once and whose body follows when it is made
// (Stage 5.3l: Bun.gzipSync there held the event loop about 85 ms on a server's first page load, app.js 32 ms); br in
// the background while that client gets gzip, br once it is made.
// app.js, lib.js and app.css are each served as one asset: the file followed by its fragment directory's files
// (public/app.d/*.js, lib.d/*.js, css.d/*.css; Stage 3.0h, assetBody). No fragments: the asset is the file's bytes.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { brotliCompress, constants as zc, gzip } from "node:zlib";

type Asset = Gzipped & { body: Uint8Array; zip?: boolean; br?: Uint8Array; brMaking?: boolean; etag: string; type: string; cache: string };
/** What gzipBody keeps on a served file: its bytes, their gzip form once made, the making under way. */
export type Gzipped = { body?: Uint8Array; gz?: Uint8Array; gzMaking?: Promise<Uint8Array> };
/**
 * The gzip body of `e` (its `body` read already) for a 200 answer (Stage 5.3l): the bytes once made, else a stream that
 * gives them when they are, so the answer's headers go now. Made once at `level` on zlib's thread pool, never on the
 * request path, and shared by the requests that come meanwhile; a failure (never seen) makes it here instead, so an
 * answer that said gzip always gets it. Also src/vendor.ts's (the render frame's Mermaid chunks: up to 80 ms each).
 */
export function gzipBody(e: Gzipped, level: 6 | 9): Uint8Array | ReadableStream<Uint8Array> {
  if (e.gz) return e.gz;
  const body = e.body!;
  const made = (e.gzMaking ??= new Promise((done) => gzip(body, { level }, (err, out) => done((e.gz = err ? Bun.gzipSync(body, { level }) : new Uint8Array(out))))));
  return new ReadableStream<Uint8Array>({ async start(c) { c.enqueue(await made); c.close(); } });
}
/** Is `a`'s br form made? Not yet: starts making it in the background (once; a failure leaves it gzip only). */
function brReady(a: Asset): boolean {
  if (a.br) return true;
  if (!a.brMaking) {
    a.brMaking = true;
    brotliCompress(a.body, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }, (err, out) => { if (!err) a.br = new Uint8Array(out); });
  }
  return false;
}

const SECURITY_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "no-referrer",
  "x-frame-options": "DENY",
  "content-security-policy": "default-src 'self'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};
export { SECURITY_HEADERS };
/** Locales of the web UI (public/i18n/<locale>.js); ko is the source dictionary. Same list as public/i18n.js LOCALES. */
export const I18N_LOCALES = ["ko", "en", "ja", "zh-CN"] as const;
/** index.html placeholder for a public/ file: "i18n/zh-CN.js" -> "I18N_ZH_CN_JS", "app.js" -> "APP_JS". */
export const placeholder = (name: string) => name.replace(/[^A-Za-z0-9]/g, "_").toUpperCase();
/**
 * The content-hashed assets, as public/ file names (index.html names each by its placeholder). The one list: loadStatic
 * serves these, and the source checks loop over it (tests/helpers/source.ts uiSources / pageScripts, Stage 3.0t), so a
 * new asset is linted without editing a test's list. A JS/CSS file under public/ that is neither one of these nor a
 * fragment of one fails tests/ui-sources.test.ts.
 */
export const STATIC_ASSETS: readonly string[] = ["app.js", "lib.js", "theme.js", "i18n.js", "app.css", ...I18N_LOCALES.map((l) => `i18n/${l}.js`)];

/**
 * Fragment directories (Stage 3.0h): a feature can live in its own file, appended to the base file's asset, so two
 * branches that add features do not edit the same lines. Rules (public/app.d/README.md): a fragment shares the base
 * script's top-level scope (no top-level name declared twice: tests/fragments.test.ts); load-time references across
 * fragments only through function calls; a lib.d fragment declares no top-level names (one IIFE adding to PiaynLib).
 */
export const FRAGMENT_DIRS: Readonly<Record<string, string>> = { "app.js": "app.d", "lib.js": "lib.d", "app.css": "css.d" };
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

export function loadStatic(publicDir: string) {
  const assets = new Map<string, Asset>();
  const hashed: Record<string, string> = {};
  const JS = "text/javascript; charset=utf-8";
  // the UI's language dictionaries (public/i18n/<locale>.js, see public/i18n/ko.js) are served like the other scripts
  for (const name of STATIC_ASSETS) {
    const type = name.endsWith(".css") ? "text/css; charset=utf-8" : JS;
    const body = assetBody(publicDir, name);
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 12);
    const dot = name.lastIndexOf(".");
    const url = `/assets/${name.slice(0, dot)}.${hash}${name.slice(dot)}`;
    hashed[name] = url;
    assets.set(url, { body, zip: true, etag: `"${hash}"`, type, cache: "public, max-age=31536000, immutable" });
  }
  let html = readFileSync(join(publicDir, "index.html"), "utf8");
  for (const [name, url] of Object.entries(hashed)) html = html.replace(`{{${placeholder(name)}}}`, url);
  const left = /\{\{[A-Z0-9_]+\}\}/.exec(html);
  if (left) throw new Error(`public/index.html: no asset for ${left[0]}`);
  const htmlBody = new TextEncoder().encode(html);
  const htmlEtag = `"${createHash("sha256").update(htmlBody).digest("hex").slice(0, 16)}"`;
  assets.set("/", { body: htmlBody, zip: true, etag: htmlEtag, type: "text/html; charset=utf-8", cache: "no-cache" });
  assets.set("/index.html", assets.get("/")!);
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

  return function serveStatic(req: Request, pathname: string): Response | undefined {
    const a = assets.get(pathname);
    if (!a || (req.method !== "GET" && req.method !== "HEAD")) return undefined;
    const ae = req.headers.get("accept-encoding") ?? "";
    const enc = a.zip && /\bbr\b/.test(ae) && brReady(a) ? "br" : a.zip && /\bgzip\b/.test(ae) ? "gzip" : undefined;
    const etag = enc ? `${a.etag.slice(0, -1)}-${enc === "br" ? "br" : "gz"}"` : a.etag;
    const headers: Record<string, string> = { ...SECURITY_HEADERS, etag, "cache-control": a.cache, "content-type": a.type };
    if (a.zip) headers.vary = "Accept-Encoding";
    const inm = req.headers.get("if-none-match");
    if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag)) return new Response(null, { status: 304, headers });
    if (enc) headers["content-encoding"] = enc;
    if (req.method === "HEAD") return new Response(null, { status: 200, headers });
    return new Response(enc === "br" ? a.br! : enc === "gzip" ? gzipBody(a, 9) : a.body, { status: 200, headers });
  };
}
