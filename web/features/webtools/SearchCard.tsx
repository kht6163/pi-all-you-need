// (Stage 12.4h, D637; design §1.3) A web_search call's part of its tool card: "Search: ‹query› · 8 results" and the
// results — each title a link (http(s) only, a new tab, no opener, no referrer), its host, date and snippet. Fields:
// src/webtools/card.ts webCall (kind "search"). The output under it is the card's own (the text the model got).
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";

export type WebSearchItem = { name?: string; webtools?: { kind?: string; query?: string; results?: Array<{ title?: string; url?: string; snippet?: string; engines?: string[]; date?: string }>; total?: number; error?: boolean } };

const hostOf = (url: string): string => { try { return new URL(url).host; } catch { return ""; } };
const isHttp = (url: unknown): url is string => typeof url === "string" && /^https?:\/\//i.test(url);

export function SearchCall({ item }: { item: WebSearchItem }): ReactNode {
  const t = useT();
  const w = item.webtools;
  if (!w?.query) return null;
  const results = (w.results ?? []).filter((r) => isHttp(r.url));
  const line = `${t("wt.card.search", { query: w.query })} · ${w.error ? t("wt.card.searchFailed") : t("wt.card.results", { n: results.length })}`;
  return (
    <div className="wt-call" data-state={w.error ? "failed" : "done"}>
      <p className="wt-search-line">{line}</p>
      {results.length ? (
        <ol className="wt-results">
          {results.map((r, i) => (
            <li key={`${i}-${r.url}`} className="wt-result">
              <a href={r.url} target="_blank" rel="noopener noreferrer">{r.title || r.url}</a>
              <span className="wt-result-meta">{[hostOf(r.url!), r.date ?? ""].filter(Boolean).join(" · ")}</span>
              {r.snippet ? <span className="wt-result-snippet">{r.snippet}</span> : null}
            </li>
          ))}
        </ol>
      ) : null}
    </div>
  );
}
