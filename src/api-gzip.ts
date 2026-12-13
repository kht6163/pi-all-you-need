// (Stage 11.9k, D594) gzip for the API's JSON GET answers of 1 KB or more and for the SSE streams, at one place: the
// server's fetch is wrapped (withGzip), no route does it itself. Everything else goes as the route made it: no gzip in
// Accept-Encoding, a HEAD, a status other than 200, an answer that already has a content-encoding (the static files'),
// any other type (images, files, a download's octet-stream, HTML), a body under 1 KB.
// Security (BREACH / CRIME: the encrypted length of an answer that holds both a secret and text an attacker chose, asked
// again and again; .wt/notes/11.7/GZ.md (3)): only a request the page itself made is compressed — Sec-Fetch-Site
// same-origin, none (typed into the address bar) or absent (not a browser) — so a foreign page's no-cors requests (which
// carry no Origin, so the Origin check lets their GETs through) get answers whose length says nothing more than now.
// An SSE stream resets its dictionary at every event (Z_FULL_FLUSH): no event is compressed against another (a webhook's
// text in one event never matches the session's text in the next), and each event goes out at once (no delay).
// Left out, whatever the request: an answer that quotes or is filtered by free text in the request (REFLECTS below). A
// request value that must name something that exists for there to be an answer at all (a session, entry, project id;
// the path of /view, /changes/diff, /api/fs: a missing one is a small 404) is not such text.
// Masking happens before: a route builds its masked body (json()) or masked event text (the hub) first; this sees the
// finished Response.
import { constants as zc, createGzip, gzip } from "node:zlib";

/** Below this many bytes a JSON answer goes as it is (the header bytes would eat what gzip saves). */
export const GZIP_MIN = 1024;
/**
 * Answers that quote or filter by free text the request carries (`?q=`): a session's find (`/api/sessions/<id>/search`,
 * snippets around the query), the @ file list's prefilter (`/api/sessions/<id>/files?q=`), the branch picker's
 * (`/api/projects/<id>/branches?q=`). `q` is that parameter on every GET route that has one (2026-12-11: those three);
 * a new route whose answer echoes or matches request text belongs here.
 */
const REFLECTS = (url: URL) => url.searchParams.has("q") || /^\/api\/sessions\/\d+\/search$/.test(url.pathname);
/**
 * An SSE stream's compressor: 16 KB window, memLevel 7 (about 64 + 64 KB of state, half zlib's default 256 KB; it
 * lives as long as the stream). The window only reaches back inside one event (each is flushed with a dictionary
 * reset); a 240 KB first state of tool output came out 4.5% larger than with the default (8 KB window, memLevel 6:
 * 64 KB of state, 9% larger) (D594).
 */
export const SSE_ZLIB = { level: 6, windowBits: 14, memLevel: 7 } as const;

/** Whether `req` may get a gzip answer: it accepts gzip and the page itself made it (Sec-Fetch-Site). */
function mayGzip(req: Request): boolean {
  if (req.method !== "GET" || !/\bgzip\b/.test(req.headers.get("accept-encoding") ?? "")) return false;
  const sfs = req.headers.get("sec-fetch-site");
  return sfs === null || sfs === "same-origin" || sfs === "none";
}

/** The server's fetch `f` with every answer passed through gzipAnswer (src/server.ts Bun.serve). */
export function withGzip<S>(f: (req: Request, srv: S) => Promise<Response>): (req: Request, srv: S) => Promise<Response> {
  return async (req, srv) => gzipAnswer(req, await f(req, srv));
}

/** `res` for `req`, gzipped when D594 says so (see the head of this file); every JSON / SSE answer to a GET varies by Accept-Encoding. */
export async function gzipAnswer(req: Request, res: Response): Promise<Response> {
  const type = res.headers.get("content-type") ?? "";
  const sse = type.startsWith("text/event-stream");
  if (req.method !== "GET" || res.status !== 200 || !res.body || res.headers.has("content-encoding") || !(sse || type.startsWith("application/json"))) return res;
  res.headers.append("vary", "Accept-Encoding");
  if (!mayGzip(req) || REFLECTS(new URL(req.url))) return res;
  if (sse) {
    res.headers.set("content-encoding", "gzip");
    return new Response(res.body.pipeThrough(gzipEvents()), { status: 200, headers: res.headers });
  }
  const body = new Uint8Array(await res.arrayBuffer());
  if (body.length < GZIP_MIN) return new Response(body, { status: 200, headers: res.headers });
  // on zlib's thread pool, never Bun.gzipSync (a 850 KB state held the event loop about 10 ms: GZ.md (1))
  const gz = await new Promise<Uint8Array | undefined>((done) => gzip(body, { level: 6 }, (err, out) => done(err ? undefined : new Uint8Array(out))));
  if (!gz) return new Response(body, { status: 200, headers: res.headers });
  res.headers.set("content-encoding", "gzip");
  return new Response(gz, { status: 200, headers: res.headers });
}

/**
 * One gzip stream over an SSE body: each chunk (the hub enqueues one event, ping or comment per chunk) is written and
 * flushed with Z_FULL_FLUSH, and what that made goes on at once.
 * (Stage 12.1n) What zlib makes is read while it works (its "readable"), not only once the flush's callback came: zlib
 * stops at a full output buffer until someone reads, so the callback of an event over about 200 KB never came and the
 * stream stood still for good, pings too (a session whose first state was 204 KB never opened in a browser).
 */
export function gzipEvents(): TransformStream<Uint8Array, Uint8Array> {
  const z = createGzip(SSE_ZLIB);
  let out: TransformStreamDefaultController<Uint8Array> | undefined;
  let failed: Error | undefined;
  const take = () => {
    for (let b: Buffer | null; (b = z.read()) !== null;) {
      try { out!.enqueue(new Uint8Array(b)); } catch { z.destroy(); return; } // the reader went away (a closed tab)
    }
  };
  z.on("readable", take);
  z.on("error", (e: Error) => { failed = e; });
  // a step of zlib's that ends with a callback or an event; a zlib error fails it instead of leaving it waiting
  const step = (run: (done: () => void) => void) => new Promise<void>((resolve, reject) => {
    if (failed) return reject(failed);
    const fail = (e: Error) => reject(e);
    z.once("error", fail);
    run(() => { z.off("error", fail); resolve(); });
  });
  return new TransformStream({
    start(c) { out = c; },
    async transform(chunk) {
      await step((done) => { z.write(chunk); z.flush(zc.Z_FULL_FLUSH, done); });
      take(); // the rest of this event's bytes: they go on now, not with the next event
    },
    async flush() {
      // until the readable side ends: z.end's callback comes before the gzip trailer is readable (Bun 1.4.3)
      await step((done) => { z.once("end", done); z.end(); });
    },
  });
}
