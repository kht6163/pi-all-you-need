// The sidebar's session list (React since Stage 8.5d; was app.js renderSessions / sessionRow / projectHead): the rows
// of the view (Recent: day groups, also while searching; Projects: one group per project, foldable, with each expanded
// group's own list while the active list is full; Archived and a search in the Projects view: one flat list; Priority:
// priority.tsx), the search filter and a feature's filter (hook sessionFilter: session tags), the session tree
// (tree.ts), a row's rename box, its ⋯ and right-click / long press (menus.open, ctx.ts). Every row and header is a flat
// child of #sessions (web/features/sidebar/sidebar.css, e2e). A row is keyed by its session id, so drawing the list again keeps its
// nodes (the focus, an open menu's ⋯, a rename box); a row draws again only when what it shows changed (memo on its
// signature: rows are patched in place by events, web/core/list.ts touch). A feature's mark goes in the row's line
// through the sessionRow slot (web/core/host-slot.tsx: vanilla teams 12, tags 13, progress 32; React tree 16, priority
// 17, background 23), before the status mark.
import { createElement, memo, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { HostSlot } from "../../core/host-slot.tsx";
import { page } from "../../core/page-ref.ts";
import { useT, t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { open as openMenu } from "../../core/menus.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { ctxProps } from "./ctx.ts";
import { prio, prioCount, priorityNodes } from "./priority.tsx";
import { toggleLead, tree, treeRows, type TreeEntry } from "./tree.ts";
import { iconHref } from "../../core/icons.ts";
import { stepIndex } from "../../lib/core-models.ts";
import { dayGroup, filterSessions, fullTime, groupByProject, mergeSessionLists, normalizeTitle, projectColor, projectEmptyState, projectLabel, projectPlace, projectReasonText, rawTitle, relTime, rowMark, sessionListFull, sessionProject, sessionTitle } from "../../lib/core-sessions.ts";


// ---- one clock for the rows' "N minutes ago" (and the day groups): a minute, while the list shows
const minuteSubs = new Set<() => void>();
let minuteTimer: ReturnType<typeof setInterval> | null = null, minuteNow = Date.now();
function minuteSub(f: () => void): () => void {
  minuteSubs.add(f);
  if (!minuteTimer) minuteTimer = setInterval(() => { minuteNow = Date.now(); for (const g of [...minuteSubs]) g(); }, 60_000);
  return () => { minuteSubs.delete(f); if (!minuteSubs.size && minuteTimer) { clearInterval(minuteTimer); minuteTimer = null; } };
}
/** Date.now() at the last minute's tick (and at each drawing the list asks for: drawList). */
const useMinute = () => useSyncExternalStore(minuteSub, () => minuteNow, () => minuteNow);

/** The tree's entry of each lead drawn now (its fold button, its folded count in the row's line). */
const leads = new Map<string, TreeEntry>();
/** How many times a row was drawn (tests: a list drawn again redraws only the rows that changed). */
export const rowDraws = { n: 0 };

/**
 * The list drawn now, at once (vanilla callers read the rows right after: app.js renderSessions). The search box's
 * text goes with it; the clock moves to now. Not from inside a React render.
 */
export function drawList(): void {
  const q = ((document.getElementById("search") as HTMLInputElement | null)?.value ?? "").trim();
  minuteNow = Date.now();
  flushSync(() => { const l = stores().list; l.setState({ search: q, rev: l.getState().rev + 1 }); });
}

// ---- a row
type RowProps = {
  s: any; sig: string; depth: number; tree: string; lead: string; active: boolean; mark: string; rel: string;
  color: string; pname: string; wt: string; forked: string; renaming: boolean; locale: string;
};
const same = (a: RowProps, b: RowProps) => {
  for (const k of Object.keys(a) as (keyof RowProps)[]) if (k !== "s" && a[k] !== b[k]) return false;
  return true;
};

const STATE_LABEL: Record<string, string> = { busy: "sessions.working", limited: "limits.row", asking: "ask.row", linked: "sessions.linked", unread: "sessions.unread" };

/** The rename box in place of the row's link: Enter or leaving it saves, Esc cancels (never during IME composition). */
function RenameBox({ s }: { s: any }): ReactNode {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null), done = useRef(false), old = rawTitle(s.title);
  useLayoutEffect(() => { ref.current?.focus(); ref.current?.select(); }, []);
  const end = async (commit: boolean) => {
    if (done.current) return;
    done.current = true;
    const input = ref.current!, v = normalizeTitle(input.value);
    try { if (commit && v && v !== old) await page.renameSession(s.id, v); } finally {
      const back = document.activeElement === input || document.activeElement === document.body || !input.isConnected;
      flushSync(() => stores().list.setState({ renaming: null }));
      page.renderSessions();
      // keyboard users land back on the renamed row's link
      if (back) (document.querySelector(`#sessions .s-row[data-id="${CSS.escape(s.id)}"] .session`) as HTMLElement | null)?.focus();
    }
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return;
    if (e.key === "Enter") { e.preventDefault(); void end(true); }
    else if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); void end(false); }
  };
  return <input ref={ref} className="s-rename" defaultValue={old} maxLength={80} aria-label={t("session.nameLabel")} autoComplete="off" onKeyDown={key} onBlur={() => void end(true)} />;
}

const Row = memo(function Row(p: RowProps): ReactNode {
  rowDraws.n++;
  const { s } = p;
  const title = sessionTitle(s.title), entry = p.lead ? leads.get(s.id) : undefined;
  const tip = `${title}${p.pname ? ` · ${p.pname}` : ""}${p.wt ? ` · ${p.wt}` : ""}${p.forked ? ` · ${p.forked}` : ""} · #${s.id}${s.updatedAt ? ` · ${fullTime(s.updatedAt)}` : ""}`;
  const label = p.mark ? t(STATE_LABEL[p.mark] ?? "") : "";
  const cls = (base: string) => (p.active ? `${base} active` : base);
  const lead = entry && entry.kids ? (() => {
    const l = t(entry.open ? "tree.collapse" : "tree.expand", { title, count: entry.kids });
    return <button className="st-toggle" type="button" aria-expanded={entry.open} aria-label={l} title={l} disabled={!!entry.searching}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.focus(); toggleLead(s.id); }}><Icon name="chevron-down" /></button>;
  })() : null;
  return <div className={cls("s-row")} data-id={s.id} data-depth={p.depth || undefined} data-tree={p.tree || undefined} data-state={p.mark || undefined} {...ctxProps(s)}>
    {lead}
    {p.renaming ? <RenameBox s={s} /> : <a className={cls("session")} href={`#${s.id}`} data-id={s.id} data-title={title} title={tip} aria-current={p.active ? "page" : undefined}
      onClick={(e) => { e.preventDefault(); page.leaveSettings(); page.openSession(s.id, title); page.setDrawer(false); }}>
      <span className="s-line">
        {p.color ? <span className="proj-sq" data-color={p.color} aria-hidden="true" title={p.pname} /> : null}
        <span className="s-title">{title}</span>
        {p.forked ? <Icon name="git-fork" cls="s-fork" /> : null}
        {p.wt ? <Icon name="git-branch" cls="s-wt" /> : null}
        <HostSlot key={`${p.sig}|${p.lead}|${p.locale}`} name="sessionRow" args={[s]} />
        <span className={p.mark ? `s-state ${p.mark}` : "s-state"} title={label} role={label ? "img" : undefined} aria-label={label || undefined} />
      </span>
      <span className="s-time">{p.rel}</span>
    </a>}
    <button className="s-more" type="button" title={t("menu.label")} aria-label={t("menu.rowLabel", { title })} aria-haspopup="menu" aria-expanded="false"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); openMenu("session", s, { button: e.currentTarget }); }}><Icon name="more" /></button>
  </div>;
}, same);

/** A lead's folded count, in its row's line (sessionRow slot 16, the session tree's old hook number). */
export function TreeCount({ args }: { args: unknown[] }): ReactNode {
  const e = leads.get((args[0] as { id: string }).id);
  return e && e.kids && !e.open ? <span className="st-count" aria-hidden="true">{String(e.kids)}</span> : null;
}

/** (Stage 6.8i) A folder path that, too long for its box, loses its start, not its end (web/styles/shell.css .path-tail). */
const PathTail = ({ cls, text, title, onClick }: { cls: string; text: string; title?: string; onClick?: () => void }) =>
  <span className={`${cls} path-tail`} title={title} onClick={onClick}><bdi dir="ltr">{text}</bdi></span>;

/**
 * A project group's header: the fold chevron (first: its rows' tree line starts under it), a folder in the project's
 * color, name (a click folds), "+" (a new session there), "⋯" (the project menu; not on a stand-in group of a project no
 * longer in the list), and (Stage 6.8i) under them the ~/path, its end showing (a click folds too).
 */
function ProjectHead({ p, closed, known, busy }: { p: any; closed: boolean; known: any; busy: boolean }): ReactNode {
  const t = useT();
  const name = projectLabel(p), down = p.available === false, why = down ? projectReasonText(p) : "";
  const tip = `${p.path || name}${down ? ` · ${why}` : ""}`;
  const fold = () => { pageList().setClosed(p.id, !stores().list.getState().closed.has(p.id)); };
  const fl = t(closed ? "project.expand" : "project.collapse", { name });
  return <div className={down ? "proj-head unavailable" : "proj-head"} data-project={p.id}>
    <button className="proj-btn proj-fold" type="button" aria-expanded={!closed} aria-label={fl} title={fl} onClick={fold}><Icon name="chevron-down" /></button>
    <div className="proj-label" title={tip} onClick={fold}>
      <svg className="i proj-folder" aria-hidden="true" data-color={projectColor(p)}><use href={iconHref("folder")} /></svg>
      <span className="proj-name">{name}</span>
      {p.host ? <Icon name="remote" cls="proj-remote" /> : null}
      {down ? <Icon name="triangle-alert" cls="proj-warn" /> : null}
    </div>
    {/* aria-disabled, not disabled: the tooltip saying why must still show */}
    <button className="proj-btn proj-plus" type="button" aria-label={t("project.newSession", { name })} aria-disabled={down ? "true" : undefined}
      title={down ? t("project.unavailable", { reason: why }) : t("project.newSession", { name })} aria-busy={busy ? "true" : undefined}
      onClick={() => { if (!down) page.newSession(p.id); }}><Icon name="plus" /></button>
    {known ? <button className="proj-btn proj-more" type="button" title={t("project.menuFor", { name })} aria-label={t("project.menuFor", { name })} aria-haspopup="menu" aria-expanded="false"
      onClick={(e) => { e.stopPropagation(); openMenu("head", known, { button: e.currentTarget }); }}><Icon name="more" /></button> : null}
    {p.display || p.path ? <PathTail cls="proj-path" text={projectPlace(p)} title={tip} onClick={fold} /> : null}
  </div>;
}

/** The list (the island in #sessions). */
export function SessionList(): ReactNode {
  const t = useT();
  const l = useStore(stores().list, (s) => s);
  const sid = useStore(stores().session, (s) => s.sid);
  useStore(tree, (s) => s.collapsed);
  useStore(prio, (s) => s);
  const now = useMinute();
  const locale = (globalThis as any).PiaynI18n?.locale?.() ?? "";
  const lists: string[] = []; // the projects whose own list an expanded group asks for (after the drawing)
  const known = pageList().knownSessions() as any[];
  const projectById = (id: string) => l.projects.find((p: any) => p.id === id);
  const projectOf = (s: any) => projectById(sessionProject(s));
  const keys = new Map<string, number>();
  leads.clear();

  const row = (s: any, depth = 0, treeLine = "", e?: TreeEntry): ReactNode => {
    if (e && e.kids) leads.set(s.id, e);
    const n = keys.get(s.id) ?? 0;
    keys.set(s.id, n + 1);
    const p = projectOf(s), wt = s.worktree && s.worktree.branch ? s.worktree.branch : "";
    const src = s.forkedFrom && s.forkedFrom.sessionId ? s.forkedFrom.sessionId : "";
    const fk = src ? known.find((x) => x.id === src) : undefined;
    return createElement(Row, {
      key: n ? `${s.id}#${n}` : s.id, s, sig: JSON.stringify(s), depth, tree: treeLine, lead: e && e.kids ? `${e.kids}|${e.open}|${!!e.searching}` : "",
      active: s.id === sid, mark: rowMark(s, l.seen, l.since, l.marked) || "", rel: relTime(s.updatedAt, now),
      color: p ? projectColor(p) : "", pname: p ? projectLabel(p) : "", wt,
      forked: src ? t("fork.rowTitle", { title: fk ? sessionTitle(fk.title) : `#${src}` }) : "", renaming: l.renaming === s.id, locale,
    });
  };
  const rows = (list: any[], q: string, grouped = false) => treeRows(list, { searching: !!q, grouped });

  const archived = l.view === "archived", q = l.search;
  const base = archived ? l.archived : l.sessions;
  const out: ReactNode[] = [];
  // (Stage 3.8h) a feature's filter (hook sessionFilter: session tags), or none
  let keep: ((s: any) => boolean) | null = null;
  try { const f = page.first("sessionFilter"); if (typeof f === "function") keep = f as (s: any) => boolean; } catch {}
  const grouped = l.view === "projects" && !q;
  if (!archived && !q && l.view === "priority") {
    out.push(...priorityNodes(keep ? l.sessions.filter(keep) : l.sessions, l, sid, (s) => row(s)));
  } else if (grouped) {
    // one group per project (projects without sessions too); a folded group shows only its header. While the global
    // list is full, an expanded group also shows its project's own (older) sessions, loaded on demand.
    const full = sessionListFull(l.sessions, l.more);
    const all = full ? mergeSessionLists(l.sessions, Object.values(l.projLists).map((e: any) => e.rows)) : l.sessions;
    for (const g of groupByProject(keep ? all.filter(keep) : all, l.projects)) {
      const pid = g.project.id, closed = l.closed.has(pid), known = projectById(pid);
      // (a filter: only the groups with sessions it keeps; a full list still loads an expanded group's own sessions)
      if (keep && !g.sessions.length) { if (full && known && !closed) lists.push(pid); continue; }
      out.push(<ProjectHead key={`p:${pid}`} p={g.project} closed={closed} known={known} busy={!!page.newBusy(pid)} />);
      if (closed) continue;
      if (full && known) lists.push(pid);
      const e = l.projLists[pid];
      const empty = g.sessions.length ? null : projectEmptyState(full, e);
      if (empty === "none") out.push(<p key={`pe:${pid}`} className="s-empty proj-empty">{t("project.noSessions")}</p>);
      else if (empty === "loading") out.push(<p key={`pe:${pid}`} className="s-empty proj-empty">{t("project.loadingSessions")}</p>);
      else if (empty === "failed") out.push(<p key={`pe:${pid}`} className="s-empty proj-empty">{t("project.sessionsFailed", { error: (e as any).error })}</p>);
      for (const r of rows(g.sessions, q, true)) out.push(row(r.s, r.depth, r.tree, r));
    }
    if (keep && !out.length) out.push(<p key="e" className="s-empty">{t("tags.noMatch")}</p>); // (Stage 3.8h) the filter keeps none
  } else {
    // Recent: day groups (also while searching); Archived and a search in the Projects view: one flat list
    const found = filterSessions(base, q, projectOf), shown = keep ? found.filter(keep) : found;
    let group = "";
    if (archived && shown.length) out.push(<div key="g:archived" className="group">{t("group.archived")}</div>); // one group, no day groups
    for (const r of rows(shown, q)) {
      const g = dayGroup(r.s.updatedAt, now);
      if (l.view === "recent" && !r.depth && g !== group) { const n = keys.get(`g:${g}`) ?? 0; keys.set(`g:${g}`, n + 1); out.push(<div key={`g:${g}#${n}`} className="group">{g}</div>); group = g; } // (a nested row: under its lead's heading)
      out.push(row(r.s, r.depth, r.tree, r));
    }
    if (!out.length && keep && found.length) out.push(<p key="e" className="s-empty">{t("tags.noMatch")}</p>);
    else if (!out.length && base.length) out.push(<p key="e" className="s-empty">{t("sessions.noMatch")}</p>);
    else if (!out.length && archived) out.push(<p key="e" className="s-empty">{t("sessions.noArchived")}</p>);
  }
  // (Stage 3.6g) rows hang under their project
  useLayoutEffect(() => {
    const nav = document.getElementById("sessions");
    if (!nav) return;
    if (grouped) nav.dataset.grouped = "1"; else delete nav.dataset.grouped;
  }, [grouped]);
  const want = lists.join("\n");
  useEffect(() => { for (const pid of want ? want.split("\n") : []) pageList().ensureProjectList(pid); }, [want, l.rev]);
  return <>{out}</>;
}

// ---- the list's view (Recent | Projects | Priority | Archived): a radio group; arrows switch at once (cheap, nothing saved)
const VIEWS: [string, string][] = [["recent", "sidebar.recent"], ["projects", "sidebar.projects"], ["priority", "priority.tab"], ["archived", "sidebar.archived"]];
/** Shows view `v` (only the list changes; the open session stays open). */
export async function setSideView(v: string): Promise<void> {
  if (v === stores().list.getState().view) return;
  pageList().setView(v);
  if (v !== "archived") try { localStorage.setItem("piayn.sideView", v); } catch {}
  if (v === "archived") await (page.refreshSessions() as Promise<void>).catch((err: Error) => page.notice(() => t("archived.loadFailed", { error: err.message })));
  else page.renderSessions();
}
/** The view's radio group (the island in #side-view). The Priority tab counts what needs the person. */
export function SideView(): ReactNode {
  const t = useT();
  const l = useStore(stores().list, (s) => s);
  const n = prioCount(l);
  useEffect(() => {
    const g = document.getElementById("side-view");
    if (!g) return;
    const key = (e: globalThis.KeyboardEvent) => {
      const bs = [...g.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((b) => !b.disabled), i = bs.indexOf(document.activeElement as HTMLButtonElement);
      const k = ({ ArrowDown: "ArrowDown", ArrowRight: "ArrowDown", ArrowUp: "ArrowUp", ArrowLeft: "ArrowUp", Home: "Home", End: "End" } as Record<string, string>)[e.key];
      if (i < 0 || !k || e.altKey || e.ctrlKey || e.metaKey) return;
      e.preventDefault();
      const b = bs[stepIndex(bs.length, i, k)]!;
      b.focus();
      void setSideView(b.dataset.side!);
    };
    g.addEventListener("keydown", key);
    return () => g.removeEventListener("keydown", key);
  }, []);
  return <>{VIEWS.map(([v, k]) => {
    const on = l.view === v;
    if (v !== "priority") return <button key={v} type="button" className="seg-btn" role="radio" data-side={v} aria-checked={on} tabIndex={on ? 0 : -1} onClick={() => void setSideView(v)}>{t(k)}</button>;
    return <button key={v} type="button" className="seg-btn" role="radio" data-side={v} aria-checked={on} tabIndex={on ? 0 : -1} aria-label={n ? t("priority.tabCount", { count: n }) : t("priority.tab")} onClick={() => void setSideView(v)}>
      <span>{t(k)}</span><span id="prio-count" className="side-count" hidden={!n}>{String(n)}</span>
    </button>;
  })}</>;
}
