// Static files: content-hashed JS/CSS (immutable), index.html (no-cache). Strong ETags + 304. gzip only for JS/CSS
// (never HTML, SSE, or API responses); Vary: Accept-Encoding on everything compressible.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";

type Asset = { body: Uint8Array; gz?: Uint8Array; etag: string; type: string; cache: string };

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
  for (const [name, type] of [["app.js", "text/javascript; charset=utf-8"], ["app.css", "text/css; charset=utf-8"]] as const) {
    const body = readFileSync(join(publicDir, name));
    const hash = createHash("sha256").update(body).digest("hex").slice(0, 12);
    const [base, ext] = name.split(".");
    const url = `/assets/${base}.${hash}.${ext}`;
    hashed[name] = url;
    assets.set(url, { body, gz: Bun.gzipSync(body, { level: 9 }), etag: `"${hash}"`, type, cache: "public, max-age=31536000, immutable" });
  }
  let html = readFileSync(join(publicDir, "index.html"), "utf8");
  html = html.replace("{{APP_JS}}", hashed["app.js"]).replace("{{APP_CSS}}", hashed["app.css"]);
  const htmlBody = new TextEncoder().encode(html);
  const htmlEtag = `"${createHash("sha256").update(htmlBody).digest("hex").slice(0, 16)}"`;
  assets.set("/", { body: htmlBody, etag: htmlEtag, type: "text/html; charset=utf-8", cache: "no-cache" });
  assets.set("/index.html", assets.get("/")!);

  return function serveStatic(req: Request, pathname: string): Response | undefined {
    const a = assets.get(pathname);
    if (!a || (req.method !== "GET" && req.method !== "HEAD")) return undefined;
    const gzip = a.gz !== undefined && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "");
    const etag = gzip ? `${a.etag.slice(0, -1)}-gz"` : a.etag;
    const headers: Record<string, string> = { ...SECURITY_HEADERS, etag, "cache-control": a.cache, "content-type": a.type };
    if (a.gz) headers.vary = "Accept-Encoding";
    const inm = req.headers.get("if-none-match");
    if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag)) return new Response(null, { status: 304, headers });
    if (gzip) headers["content-encoding"] = "gzip";
    const body = gzip ? a.gz! : a.body;
    return new Response(req.method === "HEAD" ? null : body, { status: 200, headers });
  };
}
