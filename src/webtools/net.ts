// The web tools' requests (Stage 12.4g, D637; design §3.1–§3.3): a URL checked, its host resolved once and every
// address checked (src/addresses.ts resolveChecked; webNet: public only, D637 Q2), the request sent to exactly that IP
// (src/egress.ts pinnedTarget / egressHeaders / tlsName: Host and TLS serverName the name, no proxy, no cookies), and
// redirects followed by hand up to WEBTOOLS_LIMITS.redirects, every hop checked again (other hosts too, Q6). The body is
// read within the byte cap after decompression (a gzip bomb is caught) and the time caps. No address rule is copied here
// (docs/coding-rules.md §4): web_search's SearXNG requests (B) add their saved-class get beside webGet.
import { addressClass, DNS_TIMEOUT_MS, type LookupFn, resolveChecked } from "../addresses.ts";
import { egressHeaders, pinnedTarget, tlsName, urlHost, urlPort } from "../egress.ts";
import { readAllCapped } from "../stream-read.ts";
import { errLine } from "../mask.ts";
import { netAllows, WEBTOOLS_LIMITS, type WebNet } from "./limits.ts";

/** A refused or failed request: one sentence for the model (a tool's error result, never a refusal code: design §6.2). */
export class WebFailure extends Error {}
/** (Stage 12.4i) Rendering is not available (no renderer, its canary failed, busy, web requests off): `why` said under the HTTP result. */
export class RenderUnavailable extends WebFailure {
  constructor(readonly why: string) { super(`Rendering is off: ${why}.`); }
}
const fail = (text: string): never => { throw new WebFailure(text); };

/** `raw` as a URL web_fetch may ask for: http(s), no user info, at most urlMax characters; the fragment dropped. */
export function checkWebUrl(raw: string): URL {
  const s = String(raw ?? "").trim();
  if (!s) fail("No URL: give an http or https URL.");
  if (s.length > WEBTOOLS_LIMITS.urlMax) fail(`The URL is too long (${s.length} characters; at most ${WEBTOOLS_LIMITS.urlMax}).`);
  let u: URL;
  try { u = new URL(s); } catch { return fail("Not a URL: give an http or https URL."); }
  if (u.protocol !== "http:" && u.protocol !== "https:") fail(`Not an http or https URL (${u.protocol.slice(0, 20)}).`);
  if (u.username || u.password) fail("The URL holds a user name or password: web_fetch does not send credentials.");
  u.hash = "";
  return u;
}

/**
 * (design §3.6) A GitHub page that has a plain-text form: a file's blob page → raw.githubusercontent.com, a gist → its
 * raw text. Anything else as it is (no clone, no other special case).
 */
export function plainTextUrl(u: URL): URL {
  if (u.hostname === "github.com") {
    const m = /^\/([^/]+)\/([^/]+)\/blob\/(.+)$/.exec(u.pathname);
    if (m) return new URL(`https://raw.githubusercontent.com/${m[1]}/${m[2]}/${m[3]}`);
  }
  if (u.hostname === "gist.github.com" && /^\/[^/]+\/[0-9a-f]+\/?$/i.test(u.pathname)) return new URL(`${u.origin}${u.pathname.replace(/\/$/, "")}/raw`);
  return u;
}

/** Why an address is refused, in the model's words. */
function refusedWhy(net: WebNet, ip: string): string {
  if (net.kind === "off") return "web requests are off on this server";
  if (net.kind === "loopback") return `address ${ip} is not one of this test's loopback ports`;
  const c = addressClass(ip);
  const what = c === "loopback" ? "loopback (this computer's own)" : c === "tailnet" ? "tailnet" : c === "private" ? "private" : "non-public";
  return `${what} address ${ip}`;
}
const LOCAL_HINT = "web_fetch reads public addresses only; use bash (curl) for a host on your network or this computer";

/** The address one hop connects to (refused: WebFailure). */
async function addressOf(u: URL, net: WebNet, lookup: LookupFn | undefined): Promise<{ ip: string; port: number }> {
  if (net.kind === "off") fail("Refused: web requests are off on this server.");
  const host = urlHost(u), port = urlPort(u);
  // (a name with no dot, localhost: never a public site; refused before it is resolved)
  if (!/^[\d.]+$|:/.test(host) && (!host.includes(".") || /(^|\.)localhost$/i.test(host))) fail(`Refused: ${host} is a local name (${LOCAL_HINT}).`);
  const r = await resolveChecked(host, lookup, DNS_TIMEOUT_MS, (ip) => netAllows(net, ip, port));
  if (!r.ok) {
    if (r.reason.startsWith("denied address ")) fail(`Refused: ${refusedWhy(net, r.reason.slice("denied address ".length))} (${LOCAL_HINT}).`);
    fail(r.reason === "dns timeout" ? `The name ${host} did not resolve in time.` : r.reason === "invalid host" ? `Not a valid host name: ${host.slice(0, 80)}.` : `The name ${host} does not resolve.`);
  }
  return { ip: (r as { ip: string }).ip, port };
}

export type WebGetOptions = {
  net: WebNet;
  /** Request headers (Accept, Accept-Language, User-Agent). */
  headers: Record<string, string>;
  /** Name resolution (tests: an injected one); node's lookup by default. */
  lookup?: LookupFn;
  /** Ends the request (the tool call's). */
  signal?: AbortSignal;
  /** Overrides of WEBTOOLS_LIMITS' redirects / headerMs / bodyMs / bodyBytes (tests). */
  limits?: Partial<Record<"redirects" | "headerMs" | "bodyMs" | "bodyBytes", number>>;
};
export type WebGot = {
  /** The URL asked for and the URL the body came from (after redirects). */
  url: string;
  finalUrl: string;
  /** Every URL a redirect went through, the first included, the final one left out. */
  redirects: string[];
  status: number;
  headers: Headers;
  body: Uint8Array;
};

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
const sizeText = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MiB` : `${Math.ceil(n / 1024)} KiB`);
export { sizeText };

/** GET `url` as above: the body and where it came from, or WebFailure. */
export async function webGet(url: URL, o: WebGetOptions): Promise<WebGot> {
  const L: Record<"redirects" | "headerMs" | "bodyMs" | "bodyBytes", number> = { ...WEBTOOLS_LIMITS, ...o.limits };
  const first = url.toString(), redirects: string[] = [];
  let u = url;
  for (let hop = 0; ; hop++) {
    const { ip, port } = await addressOf(u, o.net, o.lookup);
    if (o.signal?.aborted) fail("Stopped."); // (Stage 13.2e) stopped during the lookup: a listener added now would not hear it
    const ctl = new AbortController();
    const stop = () => ctl.abort(o.signal?.reason);
    o.signal?.addEventListener("abort", stop, { once: true });
    const headerTimer = setTimeout(() => ctl.abort(new WebFailure(`Timed out after ${L.headerMs / 1000} s waiting for ${u.host}.`)), L.headerMs);
    let res: Response;
    try {
      res = await fetch(pinnedTarget(u, ip, port), {
        method: "GET", headers: egressHeaders(o.headers, u, ["authorization"]), redirect: "manual", proxy: false as any,
        credentials: "omit", decompress: true, signal: ctl.signal, ...tlsName(urlHost(u)),
      } as RequestInit);
    } catch (e) {
      clearTimeout(headerTimer);
      o.signal?.removeEventListener("abort", stop);
      if (ctl.signal.reason instanceof WebFailure) throw ctl.signal.reason;
      if (o.signal?.aborted) fail("Stopped.");
      return fail(`Could not connect to ${u.host}: ${errLine(e, 160)}.`);
    }
    clearTimeout(headerTimer);
    if (REDIRECTS.has(res.status) && res.headers.get("location")) {
      await res.body?.cancel().catch(() => {});
      o.signal?.removeEventListener("abort", stop);
      if (hop >= L.redirects) fail(`Too many redirects (more than ${L.redirects}), last at ${u.toString().slice(0, 200)}.`);
      let next: URL;
      try { next = new URL(res.headers.get("location")!, u); } catch { return fail(`A redirect to a bad URL from ${u.toString().slice(0, 200)}.`); }
      if (next.protocol !== "http:" && next.protocol !== "https:") fail(`A redirect to a non-http URL (${next.protocol.slice(0, 20)}).`);
      if (next.username || next.password) fail("A redirect to a URL with a user name or password.");
      next.hash = "";
      if (next.toString() === u.toString() || redirects.includes(next.toString())) fail(`A redirect loop at ${next.toString().slice(0, 200)}.`);
      redirects.push(u.toString());
      u = next;
      continue;
    }
    // the body: within the byte cap (a declared length over it is refused unread) and the time cap
    const declared = Number(res.headers.get("content-length") ?? NaN);
    const enc = res.headers.get("content-encoding");
    if (Number.isFinite(declared) && declared > L.bodyBytes && !enc) {
      await res.body?.cancel().catch(() => {});
      o.signal?.removeEventListener("abort", stop);
      fail(`Too large: ${sizeText(declared)} (limit ${sizeText(L.bodyBytes)}).`);
    }
    let got: Buffer | "over" | "timeout";
    try { got = await readAllCapped(res.body, L.bodyBytes, L.bodyMs); }
    catch (e) {
      if (o.signal?.aborted) fail("Stopped.");
      return fail(`The download from ${u.host} broke off: ${errLine(e, 160)}.`);
    } finally { o.signal?.removeEventListener("abort", stop); }
    if (got === "over") fail(`Too large: more than ${sizeText(L.bodyBytes)} (the limit).`);
    if (got === "timeout") fail(`Timed out after ${L.bodyMs / 1000} s reading the page from ${u.host}.`);
    return { url: first, finalUrl: u.toString(), redirects, status: res.status, headers: res.headers, body: new Uint8Array(got as Buffer) };
  }
}
