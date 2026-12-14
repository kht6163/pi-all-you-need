// Plan progress's small parts (Stage 5.2d, D274; 5.2e, D275; React since Stage 8.6h: was public/app.d/progress.js): a
// list row's "3/7" before its status mark (sessionRow 32; data-state done once every step is, blocked with a blocked
// one) and the progress tool's card line (toolCard 52): the list a call left ("Progress 3/7 · Now: …") or that it
// removed it. Step names are the server's: text only. (Stage 12.0a, D608) The todo tool's card says its plan in the
// plan's words: "To-do 2/9 · Next: t2 …" (src/todo.ts todoCardOf: what the call left, not what the children do now).
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { progressRowOf } from "../../lib/progress.ts";
import { stores, useStore } from "../../core/store.ts";
import { seenOf } from "./jobs.ts";


export function ProgMark({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const p = progressRowOf(args[0]);
  if (!p) return null;
  return (
    <span className="s-prog" data-state={p.done === p.total ? "done" : p.blocked ? "blocked" : undefined} title={t("progress.row", { done: p.done, total: p.total })}>
      {t("progress.chip", { done: p.done, total: p.total })}
    </span>
  );
}

export function ProgCall({ item }: { item: { name?: string; progress?: any } }): ReactNode {
  const t = useT();
  const p = item.progress;
  // (Stage 12.3c, D625) with two jobs or more in the session, the jobs this call changed: "To-do · <job> 3/3 · …"
  const many = useStore(stores().session, (s) => seenOf(s).many);
  if (!p) return null;
  if (p.cleared) return <p className="prog-call">{t("progress.cardCleared")}</p>;
  const todo = item.name === "todo";
  const now = p.now ? t(p.nowBlocked ? "progress.blockedNow" : todo ? "todo.next" : "progress.now", { step: p.now }) : t("progress.allDone");
  const jobs: any[] = todo && many && Array.isArray(p.jobs) ? p.jobs.filter((j: any) => j && typeof j.name === "string" && j.name) : [];
  return (
    <p className="prog-call" data-state={!p.now ? "done" : p.nowBlocked ? "blocked" : "open"}>
      {jobs.length ? <>{`${t("todo.title")} · `}{jobs.map((j, i) => <span key={j.id ?? i}>{i ? ", " : ""}<b className="prog-job">{j.name}</b>{` ${t("todo.done", { done: j.done, total: j.total })}`}</span>)}</>
        : t(todo ? "todo.card" : "progress.card", { done: p.done, total: p.total })}
      {`${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""} · ${now}`}
    </p>
  );
}
