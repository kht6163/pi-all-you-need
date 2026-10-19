// Static files: content-hashed JS/CSS (immutable; index.html names them by {{NAME_EXT}} placeholders, e.g. {{APP_JS}},
// {{I18N_ZH_CN_JS}} for i18n/zh-CN.js: every non-alphanumeric character becomes "_"), index.html (no-cache), favicon,
// manifest.webmanifest (no-cache). Strong ETags + 304. br (preferred)
// or gzip only for JS/CSS (never HTML, SSE, or API responses); Vary: Accept-Encoding on everything compressible.
// Note: browsers advertise br only over https, so plain-http clients get gzip.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { brotliCompressSync, constants as zc } from "node:zlib";

type Asset = { body: Uint8Array; gz?: Uint8Array; br?: Uint8Array; etag: string; type: string; cache: string };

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

export function loadStatic(publicDir: string) {
  const assets = new Map<string, Asset>();
  const hashed: Record<string, string> = {};
  const JS = "text/javascript; charset=utf-8";
  // the UI's language dictionaries (public/i18n/<locale>.js, see public/i18n/ko.js) are served like the other scripts
  const files: [string, string][] = [["app.js", JS], ["lib.js", JS], ["theme.js", JS], ["i18n.js", JS], ["app.css", "text/css; charset=utf-8"]];
  for (const l of I18N_LOCALES) files.push([`i18n/${l}.js`, JS]);
  for (const [name, type] of files) {
    const body = readFileSync(join(publicDir, name));
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 12);
    const dot = name.lastIndexOf(".");
    const url = `/assets/${name.slice(0, dot)}.${hash}${name.slice(dot)}`;
    hashed[name] = url;
    const br = new Uint8Array(brotliCompressSync(body, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }));
    assets.set(url, { body, gz: Bun.gzipSync(body, { level: 9 }), br, etag: `"${hash}"`, type, cache: "public, max-age=31536000, immutable" });
  }
  let html = readFileSync(join(publicDir, "index.html"), "utf8");
  for (const [name, url] of Object.entries(hashed)) html = html.replace(`{{${placeholder(name)}}}`, url);
  const left = /\{\{[A-Z0-9_]+\}\}/.exec(html);
  if (left) throw new Error(`public/index.html: no asset for ${left[0]}`);
  const htmlBody = new TextEncoder().encode(html);
  const htmlEtag = `"${createHash("sha256").update(htmlBody).digest("hex").slice(0, 16)}"`;
  assets.set("/", { body: htmlBody, etag: htmlEtag, type: "text/html; charset=utf-8", cache: "no-cache" });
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
    const enc = a.br !== undefined && /\bbr\b/.test(ae) ? "br" : a.gz !== undefined && /\bgzip\b/.test(ae) ? "gzip" : undefined;
    const etag = enc ? `${a.etag.slice(0, -1)}-${enc === "br" ? "br" : "gz"}"` : a.etag;
    const headers: Record<string, string> = { ...SECURITY_HEADERS, etag, "cache-control": a.cache, "content-type": a.type };
    if (a.gz) headers.vary = "Accept-Encoding";
    const inm = req.headers.get("if-none-match");
    if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag)) return new Response(null, { status: 304, headers });
    if (enc) headers["content-encoding"] = enc;
    const body = enc === "br" ? a.br! : enc === "gzip" ? a.gz! : a.body;
    return new Response(req.method === "HEAD" ? null : body, { status: 200, headers });
  };
}
