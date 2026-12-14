// (Stage 12.4g, D637) A web_fetch call's line on its tool card: where the page came from, its status, the part read
// and, when rendered or redirected, that too. The output under it is the card's own (the Markdown as the model got
// it, never drawn as HTML). Fields: src/webtools/card.ts webCall.
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";

export type WebFetchItem = { name?: string; webtools?: { kind?: string; url?: string; finalUrl?: string; status?: number; via?: string; chars?: number; offset?: number; length?: number; title?: string; error?: boolean } };

/** "docs.example.com/guide/start" of a URL (its host and path, no query), cut. */
function where(url: string): string {
  try { const u = new URL(url); const s = `${u.host}${u.pathname === "/" ? "" : u.pathname}`; return s.length > 80 ? `${s.slice(0, 79)}…` : s; } catch { return url.slice(0, 80); }
}
/** 84512 → "85k". */
const kChars = (n: number) => (n >= 1000 ? `${Math.round(n / 1000)}k` : String(n));

export function FetchCall({ item }: { item: WebFetchItem }): ReactNode {
  const t = useT();
  const w = item.webtools;
  if (!w?.url) return null;
  if (w.error) return <p className="wt-call" data-state="failed">{`${where(w.url)} · ${t("wt.card.failed")}`}</p>;
  const parts = [where(w.finalUrl ?? w.url)];
  if (w.status !== undefined) parts.push(String(w.status));
  if (w.chars !== undefined && w.length !== undefined) parts.push(w.length >= w.chars ? t("wt.card.whole", { total: kChars(w.chars) }) : t("wt.card.part", { from: kChars(w.offset ?? 0), to: kChars((w.offset ?? 0) + w.length), total: kChars(w.chars) }));
  if (w.via === "render") parts.push(t("wt.card.via.render"));
  return (
    <p className="wt-call" data-state="done">
      {w.title ? <b>{w.title}</b> : null}{w.title ? " · " : ""}{parts.join(" · ")}
      {w.finalUrl && w.finalUrl !== w.url ? ` · ${t("wt.card.redirect", { url: where(w.url) })}` : ""}
    </p>
  );
}
