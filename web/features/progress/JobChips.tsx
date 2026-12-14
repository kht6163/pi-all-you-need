// (Stage 12.3c, D625; design jobs-design §1, mock desktop-1 / phone-chat) The plan's jobs in the conversation: a
// message's job chips (the log's user and answer views draw <JobChips> at their head) and the to-do line above the
// composer ("● 2 jobs in progress · 3 done · now <job> 1/7 ›", only with two jobs or more; Stage 12.4a, D631: the
// first cell of the line #run-line, place composer.runLine order 10). A chip or the line opens the Work map (at the chip's job: ./jobs.ts openJob).
// Names are the model's: text only; a chip's data-state takes a job state word only.
import type { ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { jobLineOf, openJob, seenOf, type JobChip } from "./jobs.ts";

const STATES = new Set(["open", "doing", "blocked", "done"]);
const MARK: Record<string, string> = { done: "✓", blocked: "!", doing: "●", open: "●" };

/** A message's chips (none: nothing). `item`: the row's item; a session preview's rows pass `off`. */
export function JobChips({ item, off }: { item: any; off?: boolean }): ReactNode {
  const t = useT();
  // the chip as a string: the row's draw is skipped while its own chip stays
  const sig = useStore(stores().session, (s) => {
    if (off) return "";
    const c = seenOf(s).chips.get(typeof item?.entryId === "number" ? item.entryId : item);
    return c ? JSON.stringify(c) : "";
  });
  if (!sig) return null;
  const c = JSON.parse(sig) as JobChip;
  return (
    <div className="job-chips">
      {c.jobs.map((j, i) => {
        const st = STATES.has(j.state) ? j.state : undefined;
        const neu = c.isNew && i === 0;
        return (
          <button key={j.id} type="button" className="job-chip" data-state={st} data-job={j.id} title={t("todo.jobOpen")} onClick={(e) => { e.stopPropagation(); openJob(j.id); }}>
            <i aria-hidden="true">{neu ? "＋" : st ? MARK[st] : "○"}</i>
            {neu ? <><b>{t("todo.jobNew")}</b>{" · "}</> : null}
            <span className="job-chip-name">{j.name}</span>
          </button>
        );
      })}
      {c.more ? <span className="job-chip-more">{t("todo.jobMore", { count: c.more })}</span> : null}
    </div>
  );
}

/** The to-do line above the composer (two jobs or more). */
export function JobLine(): ReactNode {
  const t = useT();
  const sig = useStore(stores().session, (s) => { const v = s.sid ? jobLineOf(s.state) : null; return v ? JSON.stringify(v) : ""; });
  if (!sig) return null;
  const v = JSON.parse(sig) as ReturnType<typeof jobLineOf> & object;
  const name = v.now ? v.now.name || t("todo.title") : "";
  const words = jobLineWords(t, v);
  return (
    <button type="button" id="job-line" className="rl-cell job-line" aria-label={`${words}. ${t("todo.jobOpen")}`} onClick={() => openJob(v.now?.id ?? "")}>
      <i className="job-line-i" aria-hidden="true">●</i>
      <span className="job-line-long">{t("todo.jobsRun", { count: v.run })} · {t("todo.jobsDone", { count: v.done })}</span>
      <span className="job-line-short">{t("todo.jobsRunShort", { count: v.run })} · {t("todo.jobsDoneShort", { count: v.done })}</span>
      {v.now ? <span className="job-line-now">{" · "}<span className="job-line-long">{t("todo.jobsNowWord")} </span><b>{name}</b>{` ${v.now.done}/${v.now.total}`}</span> : null}
      <i className="job-line-ch" aria-hidden="true">›</i>
    </button>
  );
}

/** "2 jobs in progress · 3 done · now <job> 1/7": the line's words (the overview's to-do row says the same). */
export function jobLineWords(t: ReturnType<typeof useT>, v: NonNullable<ReturnType<typeof jobLineOf>>): string {
  const now = v.now ? t("todo.jobsNow", { name: v.now.name || t("todo.title"), done: v.now.done, total: v.now.total }) : "";
  return [t("todo.jobsRun", { count: v.run }), t("todo.jobsDone", { count: v.done }), now].filter(Boolean).join(" · ");
}
