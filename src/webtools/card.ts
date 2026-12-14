// What a web tool call's card shows (Stage 12.4g, D637; design §1.3): the fields of its details.webtools that
// src/transcript.ts puts on the tool item (`webtools`), checked and cut — the page's card (web/features/webtools) reads
// nothing else. A leaf: src/transcript.ts imports it without the tools. web_search's branch (kind "search") is B's.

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
export type WebCall = WebFetchCall;

/** The tools whose results carry details.webtools (web_search joins with its branch). */
export const WEB_TOOLS: ReadonlySet<string> = new Set(["web_fetch"]);

const str = (v: unknown, max: number): string | undefined => (typeof v === "string" && v && v.length <= max && !v.includes("\0") ? v : undefined);
const count = (v: unknown): number | undefined => (Number.isSafeInteger(v) && (v as number) >= 0 ? (v as number) : undefined);
const httpUrl = (v: unknown): string | undefined => { const s = str(v, 2000); return s && /^https?:\/\//i.test(s) ? s : undefined; };

/** A web tool call's card fields from its details, or undefined. */
export function webCall(details: any): WebCall | undefined {
  const d = details?.webtools;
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
