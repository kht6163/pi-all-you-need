// Plan progress's small parts (Stage 5.2d, D274; 5.2e, D275; React since Stage 8.6h: was public/app.d/progress.js): a
// list row's "3/7" before its status mark (sessionRow 32; data-state done once every step is, blocked with a blocked
// one) and the progress tool's card line (toolCard 52): the list a call left ("Progress 3/7 · Now: …") or that it
// removed it. Step names are the server's: text only.
import type { ReactNode } from "react";
import { pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";

const L = () => pageLib() as Record<string, any>;

export function ProgMark({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const p = L().progressRowOf(args[0]);
  if (!p) return null;
  return (
    <span className="s-prog" data-state={p.done === p.total ? "done" : p.blocked ? "blocked" : undefined} title={t("progress.row", { done: p.done, total: p.total })}>
      {t("progress.chip", { done: p.done, total: p.total })}
    </span>
  );
}

export function ProgCall({ item }: { item: { progress?: any } }): ReactNode {
  const t = useT();
  const p = item.progress;
  if (!p) return null;
  if (p.cleared) return <p className="prog-call">{t("progress.cardCleared")}</p>;
  const now = p.now ? t(p.nowBlocked ? "progress.blockedNow" : "progress.now", { step: p.now }) : t("progress.allDone");
  return (
    <p className="prog-call" data-state={!p.now ? "done" : p.nowBlocked ? "blocked" : "open"}>
      {`${t("progress.card", { done: p.done, total: p.total })}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""} · ${now}`}
    </p>
  );
}
