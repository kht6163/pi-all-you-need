// Static serving's compression (Stage 5.3l, review fe-perf §10 a / b; src/static.ts loadStatic): index.html is gzipped
// too (a static template, the same bytes for every request: nothing secret or from the request in it), and an asset's
// first gzip is made on zlib's thread pool, not on the request path (before, Bun.gzipSync at level 9 held the event
// loop about 85 ms on a server's first page load: app.js 32 ms). The first answer's headers come at once and its body
// when the gzip is made; requests meanwhile share it; a 304 and a HEAD wait for nothing. That the request path does no
// gzip itself is tests/timing.serial.test.ts' (the calling thread's CPU time). Run: bun test tests/static-gzip.test.ts
import { describe, expect, test } from "bun:test";
import { join } from "node:path";
import { brotliDecompressSync, constants as zc, createGunzip, gunzipSync } from "node:zlib";
import { gzipAnswer } from "../src/api-gzip.ts";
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

// (Stage 11.9k, D594; src/api-gzip.ts) the API's JSON GET answers of 1 KB or more and the SSE streams: gzip for a request
// the page made (Sec-Fetch-Site same-origin / none / absent), never for one another site started, a small answer, an
// answer quoting request text, a HEAD, a 304, an answer with its own encoding, or bytes that are not JSON. Over HTTP:
// tests/view.test.ts (a file's /view) and tests/stream-watch.test.ts (a session's stream).
describe("API and SSE compression (Stage 11.9k, D594)", () => {
  const big = JSON.stringify({ items: Array.from({ length: 200 }, (_, i) => ({ id: i, text: `item ${i}` })) });
  const answer = (body: string | ReadableStream<Uint8Array> | null = big, headers: Record<string, string> = {}, status = 200) =>
    new Response(body, { status, headers: { "content-type": "application/json", "cache-control": "private, no-store", ...headers } });
  const ask = (path: string, headers: Record<string, string> = {}, method = "GET") => req(path, { "accept-encoding": "gzip, deflate", ...headers }, method);
  const enc = async (r: Response) => [r.headers.get("content-encoding"), r.headers.get("vary")];

  test("a JSON GET of 1 KB or more: gzip for the page's own requests, the same body unzipped; not for another site's, without Accept-Encoding, small, or quoting the request", async () => {
    for (const sfs of ["same-origin", "none", undefined]) {
      const r = await gzipAnswer(ask("/api/sessions", sfs ? { "sec-fetch-site": sfs } : {}), answer());
      expect([sfs, ...await enc(r), r.headers.get("cache-control")]).toEqual([sfs, "gzip", "Accept-Encoding", "private, no-store"]);
      const body = Buffer.from(await r.arrayBuffer());
      expect([gunzipSync(body).toString("utf8") === big, body.length < big.length / 3]).toEqual([true, true]);
    }
    const plain = async (r: Response) => [...await enc(r), await r.text() === big];
    for (const sfs of ["cross-site", "same-site"]) expect(await plain(await gzipAnswer(ask("/api/sessions", { "sec-fetch-site": sfs }), answer()))).toEqual([null, "Accept-Encoding", true]);
    expect(await plain(await gzipAnswer(req("/api/sessions"), answer()))).toEqual([null, "Accept-Encoding", true]);
    expect(await plain(await gzipAnswer(ask("/api/sessions", { "accept-encoding": "br, deflate" }), answer()))).toEqual([null, "Accept-Encoding", true]);
    // the answers that quote or filter by `q` (a session's find, the @ files' and branches' prefilter)
    for (const p of ["/api/sessions/7/search?q=abc", "/api/sessions/7/search", "/api/sessions/7/files?q=src", "/api/projects/p1/branches?q=main"]) expect([p, ...await plain(await gzipAnswer(ask(p), answer()))]).toEqual([p, null, "Accept-Encoding", true]);
    expect(await enc(await gzipAnswer(ask("/api/sessions/7/files"), answer()))).toEqual(["gzip", "Accept-Encoding"]);
    const small = JSON.stringify({ x: "y".repeat(1000) }); // 1,010 bytes
    expect([small.length < 1024, ...await enc(await gzipAnswer(ask("/api/me"), answer(small)))]).toEqual([true, null, "Accept-Encoding"]);
  });

  test("left as they are: a HEAD, a POST, a 304, an error, an answer with its own encoding, an image, a download", async () => {
    const same = (r: Response, was: Response) => r === was;
    for (const [r, a] of [
      [ask("/api/sessions", {}, "HEAD"), answer(null)],
      [ask("/api/sessions", { origin: "http://x" }, "POST"), answer()],
      [ask("/api/sessions"), answer(null, {}, 304)],
      [ask("/api/sessions/7/view"), answer(big, {}, 404)],
      [ask("/assets/a.js"), answer(big, { "content-encoding": "br" })],
      [ask("/api/sessions/7/raw"), answer(big, { "content-type": "image/png" })],
      [ask("/api/sessions/7/download"), answer(big, { "content-type": "application/octet-stream" })],
    ] as const) {
      const out = await gzipAnswer(r, a);
      expect([r.method, a.status, same(out, a), out.headers.get("vary")]).toEqual([r.method, a.status, true, null]);
    }
  });

  test("an SSE stream: each event comes out at once and unzips alone, the stream still open, an event bigger than zlib's buffer too; another site's stream as it is", async () => {
    const sse = () => {
      let c!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start(x) { c = x; } });
      return { c, res: new Response(body, { headers: { "content-type": "text/event-stream; charset=utf-8", "cache-control": "private, no-store, no-transform" } }) };
    };
    const s = sse();
    const r = await gzipAnswer(ask("/api/sessions/7/events", { "sec-fetch-site": "same-origin" }), s.res);
    expect([...await enc(r), r.headers.get("cache-control")]).toEqual(["gzip", "Accept-Encoding", "private, no-store, no-transform"]);
    const reader = r.body!.getReader();
    const un = createGunzip();
    let text = "";
    un.on("data", (b: Buffer) => { text += b.toString("utf8"); });
    // (Stage 12.1n) a 400 KB event that gzip barely shrinks, and a ping after it: before, the transform read what zlib made
    // only once the flush's callback came, and zlib stopped at a full output buffer until it was read, so an event over
    // about 200 KB stood the stream still for good, pings too (a session whose first state was 204 KB never opened)
    let seed = 12_345; // xorshift32: the same noise every run
    const noise = Array.from({ length: 400_000 }, () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return "abcdefghijklmnopqrstuvwxyz0123456789+/=_"[(seed >>> 0) % 40]; }).join("");
    const events = ["retry: 1000\nevent: ping\ndata: {\"every\":15000}\n\n", `data: ${big}\n\n`, "data: {\"d\":1}\n\n", `data: ${big}\n\n`, `data: {"t":"${noise}"}\n\n`, "event: ping\ndata: {\"every\":15000}\n\n"];
    const sizes: number[] = [], all: Uint8Array[] = [];
    for (const e of events) {
      const before = text.length;
      s.c.enqueue(new TextEncoder().encode(e));
      let n = 0;
      // read only until this event is whole: nothing waits for a later one
      while (text.length - before < e.length) {
        const got = await reader.read();
        expect(got.done).toBe(false);
        n += got.value!.length;
        all.push(got.value!);
        await new Promise<void>((done) => un.write(got.value!, () => un.flush(zc.Z_SYNC_FLUSH, () => done())));
      }
      expect(text.slice(before)).toBe(e);
      sizes.push(n);
    }
    // the second big event is no smaller than the first: no event is compressed against another (Z_FULL_FLUSH)
    expect([sizes[1]! < big.length / 3, sizes[3]! >= sizes[1]! - 2]).toEqual([true, true]);
    // the stream's end: the gzip trailer, so the whole body is one valid gzip (a client's decoder errs on a cut one)
    s.c.close();
    for (let got = await reader.read(); !got.done; got = await reader.read()) all.push(got.value);
    expect(gunzipSync(Buffer.concat(all)).toString("utf8")).toBe(events.join(""));
    const other = sse();
    const o = await gzipAnswer(ask("/api/sessions/7/events", { "sec-fetch-site": "cross-site" }), other.res);
    expect([o === other.res, ...await enc(o)]).toEqual([true, null, "Accept-Encoding"]);
    other.c.close();
  });
});
