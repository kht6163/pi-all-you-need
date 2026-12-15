// What a web tool call's card shows (Stage 12.4g, D637; design §1.3): the fields of its details.webtools that
// src/transcript.ts puts on the tool item (`webtools`), checked and cut — the page's card (web/features/webtools) reads
// nothing else. A leaf: src/transcript.ts imports it without the tools. (Stage 12.4h) web_search's branch: kind "search".

export type WebFetchCall = {
  kind: "fetch";
  url: string;
  finalUrl?: string;
  status?: number;
  type?: string;
  via?: string;
  /** The page's characters, and the part this call gave ([offset, offset+length)). */
  chars?: number;
  offset?: number;
  length?: number;
  title?: string;
  /** The call failed (its text is the card's output). */
  error?: true;
};
/** (Stage 12.4h) A web_search call: the query and its results (http(s) URLs only). */
export type WebSearchCall = {
  kind: "search";
  query: string;
  results: Array<{ title: string; url: string; snippet: string; engines: string[]; date?: string }>;
  total?: number;
  unresponsive: string[];
  error?: true;
};
export type WebCall = WebFetchCall | WebSearchCall;

/** The tools whose results carry details.webtools. */
export const WEB_TOOLS: ReadonlySet<string> = new Set(["web_fetch", "web_search"]);

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v && v.length <= max && !v.includes("\0") ? v : undefined);
const count = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
const httpUrl = (v: unknown): string | undefined => { const s = str(v, 2000); return s && /^https?:\/\//i.test(s) ? s : undefined; };

/** A web tool call's card fields from its details, or undefined. */
export function webCall(details: any): WebCall | undefined {
  const d = details?.webtools;
  if (d?.kind === "search") return searchCall(d);
  if (!d || typeof d !== "object" || d.kind !== "fetch") return undefined;
  const url = httpUrl(d.url);
  if (!url) return undefined;
  const out: WebFetchCall = { kind: "fetch", url };
  const finalUrl = httpUrl(d.finalUrl), type = str(d.type, 100), via = str(d.via, 40), title = str(d.title, 300);
  if (finalUrl && finalUrl !== url) out.finalUrl = finalUrl;
  if (count(d.status) !== undefined) out.status = count(d.status);
  if (type) out.type = type;
  if (via) out.via = via;
  for (const k of ["chars", "offset", "length"] as const) { const n = count(d[k]); if (n !== undefined) out[k] = n; }
  if (title) out.title = title;
  if (d.error === true) out.error = true;
  return out;
}

/** (Stage 12.4h) web_search's fields: at most 20 results, each with an http(s) URL. */
function searchCall(d: any): WebSearchCall | undefined {
  const query = str(d.query, 400);
  if (!query) return undefined;
  const results: WebSearchCall["results"] = [];
  for (const r of Array.isArray(d.results) ? d.results.slice(0, 20) : []) {
    const url = httpUrl(r?.url);
    if (!url) continue;
    const date = str(r.date, 10);
    results.push({
      title: str(r.title, 200) ?? url, url, snippet: str(r.snippet, 300) ?? "",
      engines: (Array.isArray(r.engines) ? r.engines : []).filter((e: unknown) => !!str(e, 40)).slice(0, 8),
      ...(date && /^\d{4}-\d{2}-\d{2}$/.test(date) ? { date } : {}),
    });
  }
  const out: WebSearchCall = { kind: "search", query, results, unresponsive: (Array.isArray(d.unresponsive) ? d.unresponsive : []).filter((e: unknown) => !!str(e, 120)).slice(0, 10) };
  if (count(d.total) !== undefined) out.total = count(d.total);
  if (d.error === true) out.error = true;
  return out;
}
