// Math and diagrams in answers (Stage 4.7p, D228): the browser libraries piayn serves itself under /vendor/ (no CDN, no
// egress), loaded by the page only when an answer holds math or a ```mermaid fence (web/features/rich/render.ts):
//   /vendor/katex/katex.min.js, katex.min.css, fonts/*.woff2   KaTeX (MIT), set in the page itself
//   /vendor/mermaid/mermaid.esm.min.mjs, chunks/mermaid.esm.min/*.mjs   Mermaid (MIT) and what it bundles (MIT, ISC,
//       BSD, Apache-2.0, Unlicense; DOMPurify as Apache-2.0), run only inside the render frame below. The elk layout
//       chunk (elkjs, EPL-2.0) is NOT served (a module that throws stands for it): the render frame sets the dagre
//       layout (Mermaid 12's default is elk), and a diagram that asks for elk fails and shows its source.
//   /vendor/render/frame.html, frame.js   piayn's render frame (public/render/): an <iframe sandbox="allow-scripts"> (an
//       opaque origin: no cookies, storage, API or parent DOM) that turns a Mermaid source into SVG text. Its own CSP
//       allows the inline styles Mermaid's SVG needs, and nothing to connect to.
//   /vendor/NOTICES.txt   the licenses of what is served
// The page's CSP is unchanged ("default-src 'self'": the frame, the scripts, the stylesheet and the fonts are 'self').
// Served ahead of the Origin check (src/server.ts): the frame's module scripts are CORS requests from an opaque origin
// ("Origin: null"), answered with "Access-Control-Allow-Origin: *" — public package files, no credentials. GET/HEAD only;
// an unknown path is not ours (undefined). Files are read when first asked for, then kept (gzip made once, off the
// request path: src/static.ts gzipBody).
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipBody, SECURITY_HEADERS, type Gzipped } from "./static.ts";

/** public/ files the server serves under /vendor/render/ (tests/helpers/source.ts unservedPublicFiles counts them served). */
export const VENDOR_PUBLIC = ["render/frame.html", "render/frame.js"] as const;
/**
 * The render frame's CSP: its own scripts ('self': the URL's origin, also in a sandboxed frame), the inline styles of
 * Mermaid's SVG, data: images and fonts; no connections, no frames, no forms; only piayn's own page may frame it.
 */
export const FRAME_CSP = "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src data:; font-src 'self' data:; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
/** The npm packages whose files are served (their dependency closure is what NOTICES.txt lists). */
export const VENDOR_PACKAGES = ["katex", "mermaid"] as const;
/**
 * (Stage 8.1b, D414) The npm packages bundled into the web build (src/web-build.ts, served under /assets/web/): their
 * closure (react-dom's scheduler) is in NOTICES.txt too.
 */
export const WEB_PACKAGES = ["react", "react-dom", "zustand"] as const;
/** Chunk files of Mermaid that are never served (elkjs, EPL-2.0: not an MIT/BSD/Apache-style license). */
export const VENDOR_EXCLUDED = /^elk-/;
/** What is served in place of an excluded chunk. */
export const EXCLUDED_CHUNK = 'throw new Error("piayn does not serve this Mermaid layout (elk)");\n';

/** Where package `name` is installed for code in `from` (node's lookup: from's node_modules, then each parent's). */
function pkgDir(name: string, from: string): string {
  for (let d = from; ; d = dirname(d)) {
    const p = join(d, "node_modules", name);
    if (existsSync(join(p, "package.json"))) return p;
    if (dirname(d) === d) throw new Error(`${name}: not installed (from ${from})`);
  }
}

/**
 * The packages shipped to the browser: the closure of VENDOR_PACKAGES' dependencies (as installed: a nested copy wins),
 * as { name, version, license, dir }; elkjs left out (its chunk is not served). Types-only packages left out.
 */
export function vendorPackages(root = join(import.meta.dir, "..")): { name: string; version: string; license: string; dir: string }[] {
  const seen = new Map<string, { name: string; version: string; license: string; dir: string }>();
  const walk = (dir: string) => {
    if (seen.has(dir)) return;
    const j = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
    if (j.name === "elkjs" || String(j.name).startsWith("@types/")) return;
    const license = typeof j.license === "string" ? j.license : Array.isArray(j.licenses) ? j.licenses.map((l: any) => l.type).join(" OR ") : "";
    seen.set(dir, { name: j.name, version: j.version, license, dir });
    for (const dep of Object.keys(j.dependencies ?? {})) {
      let d: string | undefined;
      try { d = pkgDir(dep, dir); } catch { d = undefined; }
      if (d) walk(d);
    }
  };
  for (const p of [...VENDOR_PACKAGES, ...WEB_PACKAGES]) walk(pkgDir(p, root));
  return [...seen.values()].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

function notices(root: string): string {
  const parts = ["Third-party software served by piayn under /vendor/ (Stage 4.7p) and bundled into its web build under /assets/web/ (Stage 8.1b).", ""];
  for (const p of vendorPackages(root)) {
    parts.push(`== ${p.name} ${p.version} (${p.license})`);
    const file = readdirSync(p.dir).find((f) => /^(licen[cs]e|copying)(\.|$)/i.test(f));
    parts.push(file ? readFileSync(join(p.dir, file), "utf8").trim() : `License: ${p.license}`, "");
  }
  return parts.join("\n");
}

type Entry = Gzipped & { file?: string; make?: () => string; type: string; frame?: boolean; etag?: string };

/** The /vendor/ handler: (req, pathname) -> a Response for one of the files above, or undefined. */
export function loadVendor(publicDir: string, root = join(import.meta.dir, "..")) {
  const files = new Map<string, Entry>();
  const JS = "text/javascript; charset=utf-8";
  const katex = join(pkgDir("katex", root), "dist");
  files.set("/vendor/katex/katex.min.js", { file: join(katex, "katex.min.js"), type: JS });
  files.set("/vendor/katex/katex.min.css", { file: join(katex, "katex.min.css"), type: "text/css; charset=utf-8" });
  for (const f of readdirSync(join(katex, "fonts"))) if (f.endsWith(".woff2")) files.set(`/vendor/katex/fonts/${f}`, { file: join(katex, "fonts", f), type: "font/woff2" });
  const mermaid = join(pkgDir("mermaid", root), "dist");
  files.set("/vendor/mermaid/mermaid.esm.min.mjs", { file: join(mermaid, "mermaid.esm.min.mjs"), type: JS });
  const chunks = join(mermaid, "chunks", "mermaid.esm.min");
  for (const f of readdirSync(chunks)) {
    if (!f.endsWith(".mjs")) continue;
    // an excluded chunk is a module that throws: the import Mermaid makes for that layout fails (and the page shows the
    // source), without a 404 in the console
    const path = `/vendor/mermaid/chunks/mermaid.esm.min/${f}`;
    files.set(path, VENDOR_EXCLUDED.test(f) ? { make: () => EXCLUDED_CHUNK, type: JS } : { file: join(chunks, f), type: JS });
  }
  for (const f of VENDOR_PUBLIC) {
    if (!existsSync(join(publicDir, f))) throw new Error(`public/${f}: missing (src/vendor.ts VENDOR_PUBLIC)`);
    files.set(`/vendor/${f}`, { file: join(publicDir, f), type: f.endsWith(".html") ? "text/html; charset=utf-8" : JS, frame: f.endsWith(".html") });
  }
  files.set("/vendor/NOTICES.txt", { make: () => notices(root), type: "text/plain; charset=utf-8" });

  return function serveVendor(req: Request, pathname: string): Response | undefined {
    if (!pathname.startsWith("/vendor/")) return undefined;
    const e = files.get(pathname);
    if (!e || (req.method !== "GET" && req.method !== "HEAD")) return undefined;
    if (!e.body) {
      e.body = e.make ? new TextEncoder().encode(e.make()) : new Uint8Array(readFileSync(e.file!));
      e.etag = `"${createHash("sha256").update(e.body).digest("hex").slice(0, 16)}"`;
    }
    const zip = !e.type.startsWith("font/");
    const gzip = zip && /\bgzip\b/.test(req.headers.get("accept-encoding") ?? "");
    const etag = gzip ? `${e.etag!.slice(0, -1)}-gz"` : e.etag!;
    const headers: Record<string, string> = e.frame
      ? { "x-content-type-options": "nosniff", "referrer-policy": "no-referrer", "content-security-policy": FRAME_CSP }
      : { ...SECURITY_HEADERS, "access-control-allow-origin": "*" };
    // (no-cache: the URLs do not change with a package update; a revalidation is a 304)
    Object.assign(headers, { etag, "cache-control": "no-cache", "content-type": e.type });
    if (zip) headers.vary = "Accept-Encoding";
    const inm = req.headers.get("if-none-match");
    if (inm && inm.split(",").map((s) => s.trim().replace(/^W\//, "")).includes(etag)) return new Response(null, { status: 304, headers });
    if (gzip) headers["content-encoding"] = "gzip";
    if (req.method === "HEAD") return new Response(null, { status: 200, headers });
    // (Stage 5.3l) made on zlib's thread pool, not here (a big Mermaid chunk took up to 80 ms of the event loop)
    return new Response(gzip ? gzipBody(e, 6) : e.body, { status: 200, headers });
  };
}
