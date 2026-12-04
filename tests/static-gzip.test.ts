// Static serving's compression (Stage 5.3l, review fe-perf §10 a / b; src/static.ts loadStatic): index.html is gzipped
// too (a static template, the same bytes for every request: nothing secret or from the request in it), and an asset's
// first gzip is made on zlib's thread pool, not on the request path (before, Bun.gzipSync at level 9 held the event
// loop about 85 ms on a server's first page load: app.js 32 ms). The first answer's headers come at once and its body
// when the gzip is made; requests meanwhile share it; a 304 and a HEAD wait for nothing. That the request path does no
// gzip itself is tests/timing.serial.test.ts' (the calling thread's CPU time). Run: bun test tests/static-gzip.test.ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { brotliDecompressSync, gunzipSync } from "node:zlib";
import { loadStatic } from "../src/static.ts";
import { ROOT } from "./helpers/env.ts";

/** (Stage 5.7t3, D309) the page varies by its language too: the piayn-lang cookie, else Accept-Language */
const PAGE_VARY = "Accept-Encoding, Cookie, Accept-Language";
const req = (path: string, headers: Record<string, string> = {}, method = "GET") => new Request(`http://x${path}`, { method, headers });

describe("static compression (Stage 5.3l)", () => {
  test("index.html: gzip (and br once made) with Vary and its own ETag; 304 for it; identity without Accept-Encoding", async () => {
    const serve = loadStatic(join(ROOT, "public"));
    const plain = serve(req("/"), "/")!;
    const html = Buffer.from(await plain.arrayBuffer());
    expect([plain.status, plain.headers.get("content-encoding"), plain.headers.get("vary"), plain.headers.get("cache-control"), plain.headers.get("content-type")]).toEqual([200, null, PAGE_VARY, "no-cache", "text/html; charset=utf-8"]);
    expect(html.toString("utf8")).toStartWith("<!doctype html>");
    const gz = serve(req("/", { "accept-encoding": "gzip, deflate" }), "/")!;
    const etag = plain.headers.get("etag")!;
    expect([gz.status, gz.headers.get("content-encoding"), gz.headers.get("vary"), gz.headers.get("etag")]).toEqual([200, "gzip", PAGE_VARY, `${etag.slice(0, -1)}-gz"`]);
    const body = Buffer.from(await gz.arrayBuffer());
    expect(gunzipSync(body).equals(html)).toBe(true);
    expect(body.length).toBeLessThan(html.length / 2); // (Stage 8.8t: the page is its head and #root, about 2.5 KB: 1/3 was the old body's markup)
    expect(gz.headers.get("content-security-policy")).toContain("default-src 'self'");
    // the same page again: 304 for its gzip ETag; /index.html is the same asset
    expect(serve(req("/", { "accept-encoding": "gzip", "if-none-match": gz.headers.get("etag")! }), "/")!.status).toBe(304);
    expect(serve(req("/index.html", { "accept-encoding": "gzip", "if-none-match": gz.headers.get("etag")! }), "/index.html")!.status).toBe(304);
    // br in the background, as the scripts' (Stage 4.1k)
    let br = serve(req("/", { "accept-encoding": "gzip, br" }), "/")!;
    for (const until = Date.now() + 10_000; br.headers.get("content-encoding") !== "br" && Date.now() < until; await Bun.sleep(15)) { await br.arrayBuffer(); br = serve(req("/", { "accept-encoding": "gzip, br" }), "/")!; }
    expect([br.headers.get("content-encoding"), brotliDecompressSync(Buffer.from(await br.arrayBuffer())).equals(html)]).toEqual(["br", true]);
    // the manifest stays as it was (its URL is what an installed app keeps; not compressed)
    expect(serve(req("/manifest.webmanifest", { "accept-encoding": "gzip" }), "/manifest.webmanifest")!.headers.get("content-encoding")).toBe(null);
  });

  test("an asset's first gzip: the headers at once, the body when made; requests meanwhile share it; a 304 and a HEAD wait for nothing", async () => {
    const serve = loadStatic(join(ROOT, "public"));
    const page = await serve(req("/"), "/")!.text();
    const url = /\/assets\/i18n\/ko\.[0-9a-f]{12}\.js/.exec(page)![0];
    const raw = Buffer.from(await serve(req(url), url)!.arrayBuffer());
    const first = serve(req(url, { "accept-encoding": "gzip" }), url)!, second = serve(req(url, { "accept-encoding": "gzip" }), url)!;
    for (const r of [first, second]) expect([r.status, r.headers.get("content-encoding"), r.headers.get("cache-control")]).toEqual([200, "gzip", "public, max-age=31536000, immutable"]);
    const head = serve(req(url, { "accept-encoding": "gzip" }, "HEAD"), url)!;
    expect([head.status, head.headers.get("content-encoding"), head.body]).toEqual([200, "gzip", null]);
    const etag = first.headers.get("etag")!;
    expect(serve(req(url, { "accept-encoding": "gzip", "if-none-match": etag }), url)!.status).toBe(304);
    const [a, b] = await Promise.all([first.arrayBuffer(), second.arrayBuffer()]).then((x) => x.map((y) => Buffer.from(y)));
    expect([gunzipSync(a!).equals(raw), a!.equals(b!)]).toEqual([true, true]);
    // made: later answers carry it whole
    const third = serve(req(url, { "accept-encoding": "gzip" }), url)!;
    expect(Buffer.from(await third.arrayBuffer()).equals(a!)).toBe(true);
  });
});
