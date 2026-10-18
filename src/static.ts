// Static files: content-hashed JS/CSS (immutable; index.html names them by {{NAME_EXT}} placeholders, e.g. {{APP_JS}}), index.html (no-cache), favicon. Strong ETags + 304. br (preferred)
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

export function loadStatic(publicDir: string) {
  const assets = new Map<string, Asset>();
  const hashed: Record<string, string> = {};
  const JS = "text/javascript; charset=utf-8";
  for (const [name, type] of [["app.js", JS], ["lib.js", JS], ["theme.js", JS], ["app.css", "text/css; charset=utf-8"]] as const) {
    const body = readFileSync(join(publicDir, name));
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 12);
    const [base, ext] = name.split(".");
    const url = `/assets/${base}.${hash}.${ext}`;
    hashed[name] = url;
    const br = new Uint8Array(brotliCompressSync(body, { params: { [zc.BROTLI_PARAM_QUALITY]: 11 } }));
    assets.set(url, { body, gz: Bun.gzipSync(body, { level: 9 }), br, etag: `"${hash}"`, type, cache: "public, max-age=31536000, immutable" });
  }
  let html = readFileSync(join(publicDir, "index.html"), "utf8");
  for (const [name, url] of Object.entries(hashed)) html = html.replace(`{{${name.replace(".", "_").toUpperCase()}}}`, url);
  const htmlBody = new TextEncoder().encode(html);
  const htmlEtag = `"${createHash("sha256").update(htmlBody).digest("hex").slice(0, 16)}"`;
  assets.set("/", { body: htmlBody, etag: htmlEtag, type: "text/html; charset=utf-8", cache: "no-cache" });
  assets.set("/index.html", assets.get("/")!);
  const icon = readFileSync(join(publicDir, "favicon.svg"));
  const iconAsset = { body: icon, etag: `"${createHash("sha256").update(icon).digest("hex").slice(0, 16)}"`, type: "image/svg+xml", cache: "public, max-age=86400" };
  assets.set("/favicon.svg", iconAsset);
  assets.set("/favicon.ico", iconAsset); // browsers probe /favicon.ico; an SVG body is accepted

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
