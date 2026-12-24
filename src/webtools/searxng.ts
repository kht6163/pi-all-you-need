// SearXNG for web_search (Stage 12.4h, D637; design .wt/notes/12.4/design-web-tools.md §1.1, §2.1–§2.3): the owner's
// instance, asked `GET <base>/search?format=json`.
// - A save (src/features/webtools.ts): checkSearxngUrl (http(s), no user info, no query or fragment, 2000 characters),
//   then classifySearxng: the host's addresses in one class (src/egress.ts classifyHost, the same rule as the
//   OpenAI-compatible endpoints and remote MCP servers — nothing copied); a public one needs https (D637 Q8: a query
//   never crosses the internet in clear text); loopback, private and tailnet ones need the owner's yes (allowLocal, else
//   409 web_confirm_local {net}); never piayn itself, a provider's port, DevTools, docker or a cloud's service address
//   (src/mcp/fetch.ts selfTargets: web_self_target).
// - Every request: the name resolved again and every address in the saved class (src/egress.ts pinAddress), the request
//   sent to exactly that IP (pinnedTarget / egressHeaders / tlsName, no proxy, no cookies), redirects never followed,
//   10 s to the headers, 15 s in all, 2 MiB. webNet() (./limits.ts) on top: "off" refuses every request (every test
//   server), "loopback:<ports>" lets only 127.0.0.1 on those ports through (tests).
// - The answer: JSON with a `results` array, else web_searxng_bad_answer; a 403 is web_searxng_json_off (json is not in
//   search.formats). shapeResults keeps http(s) results only, one per URL (a trailing "/" and "#…" ignored, engines
//   merged), each cut (title 200, URL 2000, snippet 300).
import { lookup as dnsLookup } from "node:dns/promises";
import { DNS_TIMEOUT_MS, type LookupFn, refreshOwnAddresses } from "../addresses.ts";
import { classifyHost, egressHeaders, isSelfTarget, pinAddress, pinnedTarget, type SavedClass, type SelfTargets, tlsName, urlHost, urlPort } from "../egress.ts";
import { readAllCapped } from "../stream-read.ts";
import { errLine, maskClip } from "../mask.ts";
import { ATTRIBUTE, ONE_LINE } from "../fence.ts";
import { netAllows, webNet, type WebNet } from "./limits.ts";
import { webRefuse } from "./errors.ts";
import type { SavedSearxng } from "./store.ts";

export const SEARXNG_LIMITS = Object.freeze({
  urlMax: 2000,
  headerMs: 10_000,
  totalMs: 15_000,
  bodyBytes: 2 * 1024 * 1024,
  titleMax: 200,
  snippetMax: 300,
  answerMax: 500,
  suggestions: 3,
});

export type SearxngDeps = {
  /** DNS (tests inject); node's lookup by default. */
  lookup?: LookupFn;
  /** The refused targets (the server: src/mcp/fetch.ts selfTargets of its home); default serviceTargets. */
  self?: () => SelfTargets | Promise<SelfTargets>;
  /** The web tools' network limit (default webNet() of process.env). */
  net?: () => WebNet;
};

const lookupOf = (d: SearxngDeps) => d.lookup ?? (dnsLookup as unknown as LookupFn);
async function selfOf(d: SearxngDeps): Promise<SelfTargets> {
  if (d.self) return await d.self();
  const { serviceTargets } = await import("../mcp/fetch.ts");
  return serviceTargets();
}

/** SearXNG's base URL as saved: http(s), no user info, no query or fragment, no trailing "/". */
export function checkSearxngUrl(raw: unknown): string {
  const bad = (why = "SearXNG's URL must be a full http:// or https:// address, such as http://127.0.0.1:8899") => webRefuse("web_bad_url", why);
  if (typeof raw !== "string") throw bad();
  const s = raw.trim();
  if (!s || s.length > SEARXNG_LIMITS.urlMax || /\s/.test(s)) throw bad();
  let u: URL;
  try { u = new URL(s); } catch { throw bad(); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw bad();
  if (u.username || u.password) throw bad("SearXNG's URL must not hold a user name or password");
  if (u.search || u.hash || s.includes("?") || s.includes("#")) throw bad("SearXNG's URL is its base address, without ?query or #fragment");
  return `${u.origin}${u.pathname.replace(/\/+$/, "")}`;
}

/** The address class of SearXNG's base URL (a save): refused as above unless confirmed (allowLocal). */
export async function classifySearxng(url: string, allowLocal: boolean, deps: SearxngDeps = {}): Promise<SavedClass> {
  if ((deps.net ?? webNet)().kind === "off") throw webRefuse("web_net_off", "web requests are off on this server (PIAYN_WEB_NET)");
  const u = new URL(url), host = urlHost(u);
  try { refreshOwnAddresses(); } catch {}
  const { net, addresses } = await classifyHost(host, lookupOf(deps), DNS_TIMEOUT_MS, (why) =>
    why === "dns" ? webRefuse("web_dns_failed", "SearXNG's name did not resolve")
    : why === "never" ? webRefuse("web_address_denied", "SearXNG's address is never allowed (link-local, metadata, multicast, reserved, mapped, ...)")
    : webRefuse("web_address_mixed", "SearXNG's name resolves to addresses of different kinds (public, loopback, tailnet, LAN)"));
  if (net === "public" && u.protocol !== "https:") throw webRefuse("web_public_http", "a public SearXNG needs https:// (the queries would cross the internet in clear text)");
  const self = await selfOf(deps);
  if (addresses.some((a) => isSelfTarget(a, urlPort(u), self))) throw webRefuse("web_self_target", "piayn never sends searches to itself, a model provider's port, DevTools, docker or a cloud's service address");
  if (net !== "public" && !allowLocal) throw webRefuse("web_confirm_local", `SearXNG is at a ${net} address: confirm that this server may send searches to it`, { net });
  return net;
}

export type SearxngQuery = { q: string; pageno?: number; categories?: string; language?: string; time_range?: string };

/** One request to the saved SearXNG: its JSON, or a WebtoolsRefused (web_searxng_*, web_address_*, web_net_off …). */
export async function searxngGet(saved: SavedSearxng, query: SearxngQuery, deps: SearxngDeps = {}, signal?: AbortSignal): Promise<any> {
  const net = (deps.net ?? webNet)();
  if (net.kind === "off") throw webRefuse("web_net_off", "web requests are off on this server (PIAYN_WEB_NET)");
  const url = new URL(`${saved.url}/search`);
  url.searchParams.set("q", query.q);
  url.searchParams.set("format", "json");
  if (query.pageno && query.pageno > 1) url.searchParams.set("pageno", String(query.pageno));
  if (query.categories) url.searchParams.set("categories", query.categories);
  if (query.language) url.searchParams.set("language", query.language);
  if (query.time_range) url.searchParams.set("time_range", query.time_range);
  url.searchParams.set("safesearch", "0");
  if (saved.net === "public" && url.protocol !== "https:") throw webRefuse("web_public_http", "a public SearXNG needs https://");
  const host = urlHost(url), port = urlPort(url);
  const pinned = pinAddress(host, saved.net, lookupOf(deps), DNS_TIMEOUT_MS, (why) =>
    why === "never" || why === "name_never" ? webRefuse("web_address_denied", "SearXNG's address is never allowed")
    : why === "changed" || why === "name_changed" ? webRefuse("web_address_changed", `SearXNG's address is not ${saved.net} any more: save its URL again`, { saved: saved.net })
    : webRefuse("web_dns_failed", "SearXNG's name did not resolve"));
  const ip = typeof pinned === "string" ? pinned : await pinned;
  if (net.kind === "loopback" && !netAllows(net, ip, port)) throw webRefuse("web_net_off", `SearXNG at ${ip}:${port} is not one of this test's loopback ports`);
  if (isSelfTarget(ip, port, await selfOf(deps))) throw webRefuse("web_self_target", "piayn never sends searches to itself, a model provider's port, DevTools, docker or a cloud's service address");
  if (signal?.aborted) throw webRefuse("web_searxng_failed", "stopped"); // (Stage 13.2e) during the checks above: a listener added now would not hear it
  const ctl = new AbortController();
  const stop = () => ctl.abort(signal?.reason);
  signal?.addEventListener("abort", stop, { once: true });
  const started = Date.now();
  const timer = setTimeout(() => ctl.abort(new Error("timeout")), SEARXNG_LIMITS.headerMs);
  const where = `${saved.url}`;
  try {
    let res: Response;
    try {
      res = await fetch(pinnedTarget(url, ip, port), {
        method: "GET", headers: egressHeaders({ accept: "application/json", "user-agent": "piayn" }, url, ["authorization"]),
        redirect: "manual", proxy: false as any, credentials: "omit", signal: ctl.signal, ...tlsName(host),
      } as RequestInit);
    } catch (e) {
      if (signal?.aborted) throw webRefuse("web_searxng_failed", "stopped");
      const why = ctl.signal.aborted ? `no answer in ${SEARXNG_LIMITS.headerMs / 1000} s` : connWhy(e);
      throw webRefuse("web_searxng_failed", `SearXNG at ${where} did not answer (${why})`, { why });
    } finally { clearTimeout(timer); }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw webRefuse("web_searxng_redirect", `SearXNG redirected (HTTP ${res.status}); redirects are never followed: save the URL it ends at`, { status: res.status });
    }
    if (res.status === 403) {
      await res.body?.cancel().catch(() => {});
      throw webRefuse("web_searxng_json_off", "SearXNG refuses JSON (403): add json to search.formats in its settings.yml and restart it");
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => {});
      throw webRefuse("web_searxng_failed", `SearXNG at ${where} answered HTTP ${res.status}`, { why: `HTTP ${res.status}` });
    }
    const type = (res.headers.get("content-type") ?? "").toLowerCase();
    const left = Math.max(1000, SEARXNG_LIMITS.totalMs - (Date.now() - started));
    const got = await readAllCapped(res.body, SEARXNG_LIMITS.bodyBytes, left).catch(() => "broke" as const);
    if (got === "broke" || got === "timeout") throw webRefuse("web_searxng_failed", `SearXNG at ${where} did not finish its answer`, { why: "cut off" });
    if (got === "over") throw webRefuse("web_searxng_bad_answer", "SearXNG's answer is larger than 2 MiB");
    if (!type.includes("json")) throw webRefuse("web_searxng_bad_answer", "SearXNG's answer is not JSON");
    let j: any;
    try { j = JSON.parse(got.toString("utf8")); } catch { throw webRefuse("web_searxng_bad_answer", "SearXNG's answer is not JSON"); }
    if (!j || typeof j !== "object" || !Array.isArray(j.results)) throw webRefuse("web_searxng_bad_answer", "SearXNG's answer has no results list");
    return j;
  } finally { signal?.removeEventListener("abort", stop); }
}
function connWhy(e: unknown): string {
  const s = errLine(e, 120);
  return /ECONNREFUSED|refused/i.test(s) ? "connection refused" : /timed? ?out/i.test(s) ? "timed out" : s;
}

export type SearchResult = { title: string; url: string; snippet: string; engines: string[]; date?: string };
export type Shaped = { results: SearchResult[]; total?: number; answer?: string; suggestions: string[]; corrections: string[]; unresponsive: string[] };

/** A value from SearXNG (the web's text) masked and cut to one line (src/mask.ts maskClip: no marker split). */
const text = (v: unknown, max: number): string => (typeof v === "string" ? maskClip(v, max, ONE_LINE) : "");
/** A result's URL kept (http(s), at most 2000 characters, no user info) or undefined. */
function keepUrl(v: unknown): URL | undefined {
  if (typeof v !== "string" || v.length > SEARXNG_LIMITS.urlMax) return undefined;
  try { const u = new URL(v); return (u.protocol === "http:" || u.protocol === "https:") && !u.username && !u.password ? u : undefined; } catch { return undefined; }
}
/** The key two results are the same by: no fragment, no trailing "/". */
const sameKey = (u: URL) => { const c = new URL(u); c.hash = ""; return c.toString().replace(/\/+$/, ""); };
/** "2026-11-30" of a date SearXNG gave (ISO-ish), or undefined. */
export function dayOf(v: unknown): string | undefined {
  if (typeof v !== "string" || v.length > 64) return undefined;
  const t = Date.parse(v);
  if (!Number.isFinite(t)) return undefined;
  const d = new Date(t);
  const y = d.getUTCFullYear();
  if (y < 1990 || y > 2100) return undefined;
  return d.toISOString().slice(0, 10);
}

/** SearXNG's JSON as the tool gives it: the first `count` results (http(s), one per URL), and what else it said. */
export function shapeResults(j: any, count: number): Shaped {
  const out: SearchResult[] = [];
  const seen = new Map<string, SearchResult>();
  for (const r of Array.isArray(j?.results) ? j.results : []) {
    if (!r || typeof r !== "object") continue;
    const u = keepUrl(r.url);
    if (!u) continue;
    const engines = (Array.isArray(r.engines) ? r.engines : typeof r.engine === "string" ? [r.engine] : []).filter((e: unknown): e is string => typeof e === "string" && e.length <= 40).slice(0, 8);
    const key = sameKey(u);
    const had = seen.get(key);
    if (had) { for (const e of engines) if (!had.engines.includes(e)) had.engines.push(e); continue; }
    if (out.length >= count) continue;
    const date = dayOf(r.publishedDate);
    const one: SearchResult = { title: text(r.title, SEARXNG_LIMITS.titleMax) || u.host, url: maskClip(u.toString(), SEARXNG_LIMITS.urlMax, ATTRIBUTE), snippet: text(r.content, SEARXNG_LIMITS.snippetMax), engines: [...engines], ...(date ? { date } : {}) };
    seen.set(key, one);
    out.push(one);
  }
  const strs = (v: unknown) => (Array.isArray(v) ? v : []).map((s) => text(s, 100)).filter(Boolean).slice(0, SEARXNG_LIMITS.suggestions);
  const answer = (Array.isArray(j?.answers) ? j.answers : []).map((a: any) => text(typeof a === "string" ? a : a?.answer, SEARXNG_LIMITS.answerMax)).find(Boolean)
    ?? (Array.isArray(j?.infoboxes) ? j.infoboxes : []).map((b: any) => text(`${typeof b?.infobox === "string" ? `${b.infobox}: ` : ""}${b?.content ?? ""}`, SEARXNG_LIMITS.answerMax)).find(Boolean);
  const unresponsive = (Array.isArray(j?.unresponsive_engines) ? j.unresponsive_engines : []).map((e: unknown) => (Array.isArray(e) ? `${text(e[0], 40)}${e[1] ? ` (${text(e[1], 60)})` : ""}` : text(e, 60))).filter(Boolean).slice(0, 10);
  const total = Number.isSafeInteger(j?.number_of_results) && j.number_of_results > 0 ? (j.number_of_results as number) : undefined;
  return { results: out, ...(total !== undefined ? { total } : {}), ...(answer ? { answer } : {}), suggestions: strs(j?.suggestions), corrections: strs(j?.corrections), unresponsive };
}
