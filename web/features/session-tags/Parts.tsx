// Session tags' page parts (React since Stage 8.5e): a row's chips (the sessionRow slot at 13: under the title, a tap
// adds its tag to the filter, again takes it out), the filter button beside the search (shown while the switch is on;
// the number chosen) and the strip of tags to choose from (#tag-filter: every tag the lists hold and the chosen ones,
// sorted, then Clear).
import { useLayoutEffect, type ReactNode } from "react";
import { pageLib } from "../../core/globals.ts";
import { useLocale, useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { setFilter, tags, toggleStrip } from "./store.ts";

const L = () => pageLib();

/** A row's chips (sessionRow slot 13): one per tag, a line of their own under the title (web/features/session-tags/session-tags.css). */
export function TagChips({ args }: { args: unknown[] }): ReactNode {
  const t = useT();
  const on = useStore(tags, (s) => s.on), filter = useStore(tags, (s) => s.filter);
  if (on !== true) return null;
  const list: string[] = L().rowTags(args[0]);
  if (!list.length) return null;
  return <span className="s-tags">{list.map((tg) => {
    const chosen = filter.includes(tg);
    // (inside the row's link: the tap filters instead of opening the session; keyboard users have the filter button)
    return <span key={tg} className={chosen ? "s-tag on" : "s-tag"} title={t(chosen ? "tags.chipOff" : "tags.chipOn", { tag: tg })}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFilter(L().toggleTag(filter, tg)); }}>{tg}</span>;
  })}</span>;
}

/** The filter button (the island in #tag-filter-slot, beside the search). */
export function FilterButton(): ReactNode {
  const t = useT();
  const s = useStore(tags, (x) => x);
  const on = s.on === true, n = on ? s.filter.length : 0, label = n ? t("tags.filterOn", { count: n }) : t("tags.filter");
  return <button id="tag-filter-btn" className="tag-filter-btn" type="button" aria-expanded={on && s.stripOpen} aria-controls="tag-filter" hidden={!on}
    data-state={n ? "on" : "off"} title={label} aria-label={label} onClick={toggleStrip}>
    <Icon name="tag" /><span id="tag-filter-count" className="tag-filter-count" hidden={!n}>{n ? String(n) : ""}</span>
  </button>;
}

/** The strip (the island in #tag-filter: its own hidden and label follow): a toggle per tag, then Clear. */
export function FilterStrip(): ReactNode {
  const t = useT();
  useLocale();
  const s = useStore(tags, (x) => x);
  const l = useStore(stores().list, (x) => x);
  const show = s.on === true && s.stripOpen;
  useLayoutEffect(() => {
    const box = document.getElementById("tag-filter");
    if (!box) return;
    box.hidden = !show;
    if (show) box.setAttribute("aria-label", t("tags.filterGroup"));
  });
  if (!show) return null;
  const all: string[] = [...new Set([...L().knownTags([l.sessions, l.archived, ...Object.values(l.projLists).map((e: any) => e.rows)]), ...s.filter])].sort();
  const clear = () => { setFilter([]); (document.getElementById("tag-filter-btn") as HTMLElement | null)?.focus(); };
  return <>
    {all.length ? null : <span className="tag-filter-none">{t("tags.none")}</span>}
    {all.map((tg) => <button key={tg} className="tag-pick" type="button" data-tag={tg} aria-pressed={s.filter.includes(tg)} onClick={() => setFilter(L().toggleTag(s.filter, tg))}>{tg}</button>)}
    {s.filter.length ? <button className="tag-clear" type="button" data-tag="" onClick={clear}>{t("tags.clear")}</button> : null}
  </>;
}
