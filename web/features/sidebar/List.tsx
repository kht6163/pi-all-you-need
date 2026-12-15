// The sidebar's session list (React since Stage 8.5d; was app.js renderSessions / sessionRow / projectHead): the rows
// of the view (Recent: day groups, also while searching; Projects: one group per project, foldable, with each expanded
// group's own list while the active list is full; Archived and a search in the Projects view: one flat list; Recent's state
// zones: priority.tsx), the search filter and a feature's filter (hook sessionFilter: session tags), the session tree
// (tree.ts), a row's rename box, its ⋯ and right-click / long press (menus.open, ctx.ts). Every row and header is a flat
// child of #sessions (web/features/sidebar/sidebar.css, e2e). A row is keyed by its session id, so drawing the list again keeps its
// nodes (the focus, an open menu's ⋯, a rename box); a row draws again only when what it shows changed (memo on its
// signature: rows are patched in place by events, web/core/list.ts touch). A feature's mark goes in the row's line
// through the sessionRow slot (web/core/host-slot.tsx: vanilla teams 12, tags 13, progress 32; React tree 16, priority
// 17 until Stage 10.0a, background 23), before the status mark.
import { createElement, Fragment, memo, useEffect, useLayoutEffect, useRef, useSyncExternalStore, type KeyboardEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { HostSlot } from "../../core/host-slot.tsx";
import { page } from "../../core/page-ref.ts";
import { useT, t } from "../../core/i18n.ts";
import { pageList } from "../../core/list.ts";
import { open as openMenu } from "../../core/menus.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { ctxProps } from "./ctx.ts";
import { prio, prioCount, stateZones } from "./priority.tsx";
import { askSummary } from "../../lib/ask.ts";
import { priorityGroup, priorityNeed, priorityStalledText, teamSummary } from "../../lib/priority.ts";
import { openCleanup } from "../cleanup/store.ts";
import { toggleLead, tree, treeRows, type TreeEntry } from "./tree.ts";
import { openTeam, teamStore } from "./team.tsx";
import { iconHref } from "../../core/icons.ts";
import { every, useNow } from "../../core/tick.ts";
import { clockText, Diff } from "../topbar/Topbar.tsx";
import { stepIndex } from "../../lib/core-models.ts";
import { dayGroup, filterSessions, fullTime, groupByProject, mergeSessionLists, normalizeTitle, projectColor, projectEmptyState, projectLabel, projectPlace, projectReasonText, rawTitle, relTime, rowMark, sessionListFull, sessionProject, sessionTitle } from "../../lib/core-sessions.ts";


// ---- one clock for the rows' "N minutes ago" (and the day groups): a minute, while the list shows (web/core/tick.ts every)
let minuteNow = Date.now();
const minute = every(60_000, () => { minuteNow = Date.now(); });
/** Date.now() at the last minute's tick (and at each drawing the list asks for: drawList). */
const useMinute = () => useSyncExternalStore(minute.subscribe, () => minuteNow, () => minuteNow);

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
  /** the second line (lineOf), as JSON [word's class, word, what, started, "+a −r"] or "" */
  line: string;
  /** (Stage 11.3d) a lead's team squares, as JSON [failed, working, done, unread] or ""; the member open now under it (hidden): its name */
  team: string; childOpen: string;
};
const same = (a: RowProps, b: RowProps) => {
  for (const k of Object.keys(a) as (keyof RowProps)[]) if (k !== "s" && a[k] !== b[k]) return false;
  return true;
};

const STATE_LABEL: Record<string, string> = { busy: "sessions.working", limited: "limits.row", asking: "ask.row", linked: "sessions.linked", unread: "sessions.unread" };

/**
 * (Stage 10.0a, D468; mock d1, sheet s4 SessionRow) A row's second line: the state in a word (a question amber, a failure
 * red, a provider's limit or a stall without color: web/styles/parts.css .st-*) and what it is about, or what goes on
 * (working; a lead whose team (`team`: its listed members, `working` of them at work) or subagents work: Stage 10.6l, a
 * lead whose members are all idle says its subagents work, the subagents board's name). Nothing for a quiet or a finished row (an unread one has its dot on the
 * first line). `ask`: the waiting question's summary when its card was loaded (the state zones' Answer), else "".
 */
export function lineOf(s: any, mark: string, ask: string, team = 0, working = 0): [string, string, string, number?, string?] | null {
  const need = priorityNeed(s);
  if (need === "ask") return ["st-attn", t("sessions.line.ask"), ask || t("ask.row")];
  if (need === "failed") return ["st-fail", t("sessions.line.failed"), String(s.failed)];
  if (need === "agents") return ["st-fail", t("sessions.line.failed"), t("priority.agents", { names: s.failedAgents.join(", "), count: s.failedAgents.length })];
  if (need === "stalled") return ["st-q", t("sessions.line.stalled"), priorityStalledText(s)];
  if (mark === "limited") return ["st-q", t("sessions.line.limit"), t("limits.row")];
  // (Stage 10.0e) at work: since when (the server's clock), the plan's step now, its changed lines; finished unread: the lines
  const d = Array.isArray(s.diff) && s.diff[0] + s.diff[1] > 0 ? `+${s.diff[0]} −${s.diff[1]}` : "";
  if (mark === "busy") return ["", "", (s.progress && s.progress.now) || t("sessions.working"), Number.isFinite(s.startedAt) ? s.startedAt : 0, d];
  if (mark === "linked") return ["", "", !team ? t("sessions.linked") : working ? t("sessions.line.team", { working, count: team }) : t("sb.atWork")];
  return mark === "unread" && d ? ["", "", "", 0, d] : null;
}

/** (Stage 10.0e) A working row's clock ("0:42", as the top's), each second; `at` is the server's clock. */
function RowClock({ at }: { at: number }): ReactNode {
  const now = useNow();
  return <span className="s-clock">{clockText(now - at)}</span>;
}
/** The second line: the clock, the word and what, the changed lines (+ green, − red), " · " between; (Stage 11.3d) a lead's team squares' place first. */
function Line({ line, team }: { line: string; team: string }): ReactNode {
  const [c, w, what, at, d] = (line ? JSON.parse(line) : []) as [string?, string?, string?, number?, string?];
  const parts = [at ? <RowClock key="c" at={at} /> : null, w || what ? <span key="w">{w ? <><em className={c}>{w}</em>{" "}</> : null}{what}</span> : null,
    d ? <Diff key="d" d={d} /> : null].filter(Boolean);
  return <span className="s2">{team ? <span className="st-team-pad" aria-hidden="true"><Squares team={team} /></span> : null}{parts.map((x, i) => <Fragment key={i}>{i ? " · " : null}{x}</Fragment>)}</span>;
}

/** (Stage 11.3d) The board's state words (web/lib/subagents-board.ts boardStateKey: that module is not in the first chunk). */
const STATE_WORD: Record<string, string> = { failed: "sa.status.failed", working: "sa.status.working", done: "sb.state.done" };
/** (Stage 11.3d, D570) A team's squares: failed, working, done (none for 0; the board's colors), an unread dot. */
function Squares({ team }: { team: string }): ReactNode {
  const [f, w, d, u] = JSON.parse(team) as [number, number, number, boolean];
  return <>{([["failed", f], ["working", w], ["done", d]] as const).map(([k, n]) => n ? <span key={k} className="st-g"><span className="st-sq" data-state={k} />{String(n)}</span> : null)}{u ? <span className="unread" /> : null}</>;
}
/** The squares' button (beside the row's link, laid over its place in the second line): the team's popover / sheet. */
function TeamButton({ id, title, team }: { id: string; title: string; team: string }): ReactNode {
  const t = useT();
  const open = useStore(teamStore, (x) => x.open && x.lead === id);
  const [f, w, d, u] = JSON.parse(team) as [number, number, number, boolean];
  const label = [t("tree.team", { title, count: f + w + d }), ...([["failed", f], ["working", w], ["done", d]] as const).filter(([, n]) => n).map(([k, n]) => `${t(STATE_WORD[k]!)} ${n}`), u ? t("sessions.unread") : ""].filter(Boolean).join(", ");
  return <button className="st-team" type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={label} title={label}
    onClick={(e) => { e.preventDefault(); e.stopPropagation(); openTeam(id, e.currentTarget); }}><Squares team={team} /></button>;
}

/** The rename box in place of the row's link: Enter or leaving it saves, Esc cancels (never during IME composition). */
function RenameBox({ s }: { s: any }): ReactNode {
  const t = useT();
  const ref = useRef<HTMLInputElement>(null), done = useRef(false), old = rawTitle(s.title);
  // (Stage 10.0a) whole in the list's box, also once a phone's keyboard took the screen's lower part (a resize): a row
  // under the state zones could sit half under the drawer's foot
  useLayoutEffect(() => {
    const show = () => ref.current?.scrollIntoView({ block: "nearest" });
    ref.current?.focus(); ref.current?.select(); show();
    addEventListener("resize", show);
    return () => removeEventListener("resize", show);
  }, []);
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
  const lead = entry && entry.kids && !entry.hidden ? (() => {
    const l = t(entry.open ? "tree.collapse" : "tree.expand", { title, count: entry.kids });
    return <button className="st-toggle" type="button" aria-expanded={entry.open} aria-label={l} title={l} disabled={!!entry.searching}
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); e.currentTarget.focus(); toggleLead(s.id); }}><Icon name="chevron-down" /></button>;
  })() : null;
  return <div className={cls("s-row")} data-id={s.id} data-depth={p.depth || undefined} data-tree={p.tree || undefined} data-state={p.mark || undefined} data-team={p.team ? "" : undefined} data-child-open={p.childOpen || undefined} {...ctxProps(s)}>
    {lead}
    {p.renaming ? <RenameBox s={s} /> : <a className={cls("session")} href={`#${s.id}`} data-id={s.id} data-title={title} title={tip} aria-current={p.active ? "page" : undefined}
      onClick={(e) => { e.preventDefault(); page.leaveSettings(); page.openSession(s.id, title); page.setDrawer(false); }}>
      <span className="s-line">
        {/* the project's dot, named (a screen reader, a pointer's tooltip) */}
        {p.color ? <span className="proj-sq" data-color={p.color} role="img" aria-label={p.pname} title={p.pname} /> : null}
        <span className="s-title">{title}</span>
        {p.mark === "unread" ? <span className="unread" aria-hidden="true" /> : null}
        {p.forked ? <Icon name="git-fork" cls="s-fork" /> : null}
        {p.wt ? <Icon name="git-branch" cls="s-wt" /> : null}
        <HostSlot key={`${p.sig}|${p.lead}|${p.locale}`} name="sessionRow" args={[s]} />
        {/* the state for a screen reader (the eye reads the second line's word or the unread dot) */}
        <span className={p.mark ? `s-state ${p.mark}` : "s-state"} title={label} role={label ? "img" : undefined} aria-label={label || undefined} />
        <span className="s-time">{p.rel}</span>
      </span>
      {p.line || p.team ? <Line line={p.line} team={p.team} /> : null}
    </a>}
    {p.team && !p.renaming ? <TeamButton id={s.id} title={title} team={p.team} /> : null}
    <button className="s-more" type="button" title={t("menu.label")} aria-label={t("menu.rowLabel", { title })} aria-haspopup="menu" aria-expanded="false"
      onClick={(e) => { e.preventDefault(); e.stopPropagation(); openMenu("session", s, { button: e.currentTarget }); }}><Icon name="more" /></button>
  </div>;
}, same);

/** A lead's folded count, in its row's line (sessionRow slot 16, the session tree's old hook number). */
export function TreeCount({ args }: { args: unknown[] }): ReactNode {
  const e = leads.get((args[0] as { id: string }).id);
  return e && e.kids && !e.open && !e.hidden ? <span className="st-count" aria-hidden="true">{String(e.kids)}</span> : null;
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
  // (Stage 10.6ao) its SSH host's last connection failed: "+" tries it again (POST /api/sessions dials the host)
  const retry = down && p.retry === true;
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
    <button className="proj-btn proj-plus" type="button" aria-label={t("project.newSession", { name })} aria-disabled={down && !retry ? "true" : undefined}
      title={retry ? t("project.retryNew", { name, reason: why }) : down ? t("project.unavailable", { reason: why }) : t("project.newSession", { name })} aria-busy={busy ? "true" : undefined}
      onClick={(e) => { if (!down || retry) page.newSession(p.id, e.currentTarget); }}><Icon name="plus" /></button>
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
  useStore(tree, (s) => s); // (the folds; Stage 11.3d: whether the members are listed)
  const cards = useStore(prio, (s) => s).cards;
  const now = useMinute();
  const locale = (globalThis as any).PiaynI18n?.locale?.() ?? "";
  const lists: string[] = []; // the projects whose own list an expanded group asks for (after the drawing)
  const known = pageList().knownSessions() as any[];
  // (12.1g, W4) one pass over the known rows per drawing, made when a row first asks: a session by id (the first, as
  // find gave it) and a lead's listed team members (in the known rows' order, as filter gave them) — no scan per row
  let maps: { byId: Map<string, any>; teams: Map<string, any[]> } | null = null;
  const knownMaps = () => {
    if (maps) return maps;
    const byId = new Map<string, any>(), teams = new Map<string, any[]>();
    for (const x of known) {
      if (!x) continue;
      if (!byId.has(x.id)) byId.set(x.id, x);
      if (x.link && x.link.kind === "team" && !x.link.ended) { const m = teams.get(x.link.sessionId); if (m) m.push(x); else teams.set(x.link.sessionId, [x]); }
    }
    return (maps = { byId, teams });
  };
  const knownById = (id: string) => knownMaps().byId.get(id);
  const teamOf = (id: string): any[] => knownMaps().teams.get(id) ?? [];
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
    const fk = src ? knownById(src) : undefined;
    const mark = rowMark(s, l.seen, l.since, l.marked) || "", c = cards[s.id];
    const members = mark === "linked" ? teamOf(s.id) : [];
    // (Stage 10.6l) a member at work: its own run or its own linked sessions'
    let line = lineOf(s, mark, c && c.cards && c.cards.length ? askSummary(c.cards[0]) : "", members.length, members.filter((x) => x.busy || x.linkedBusy).length);
    // (Stage 11.3d, D570) a lead's team: its squares; a member failed, stalled or at a provider's limit says so on the
    // lead's line (after the lead's own need), its name
    const team = e && e.kids && e.team ? teamSummary(e.team, l.seen, l.since, l.marked) : null;
    if (team && team.need && !priorityNeed(s) && mark !== "limited") {
      const [why, names] = team.need;
      line = [why === "failed" ? "st-fail" : "st-q", t(why === "failed" ? "sessions.line.failed" : why === "stalled" ? "sessions.line.stalled" : "sessions.line.limit"), names.join(", ")];
    }
    const child = e && e.hidden && e.team ? e.team.find((m: any) => m.id === sid) : undefined;
    return createElement(Row, {
      key: n ? `${s.id}#${n}` : s.id, s, sig: JSON.stringify(s), depth, tree: treeLine, lead: e && e.kids ? `${e.kids}|${e.open}|${!!e.searching}|${!!e.hidden}` : "",
      active: s.id === sid, mark, rel: relTime(s.updatedAt, now), line: line ? JSON.stringify(line) : "",
      color: p && !grouped ? projectColor(p) : "", pname: p ? projectLabel(p) : "", wt, // (a project group: its folder names it, no dot)
      forked: src ? t("fork.rowTitle", { title: fk ? sessionTitle(fk.title) : `#${src}` }) : "", renaming: l.renaming === s.id, locale,
      team: team ? JSON.stringify([team.failed, team.working, team.done, team.unread]) : "", childOpen: child ? String((child.link && child.link.name) || child.id) : "",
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
  // (Stage 11.3d, D570) the members whose lead was deleted (their link `ended`): not rows while quiet (one needing the
  // person, at work or to be read stays; a search finds them all) — one line at the list's end counts them and opens the
  // cleanup's sheet on them (web/features/cleanup: GET /api/cleanup/orphans)
  const lone = new Set<string>();
  const kept = (list: any[]) => (q ? list : list.filter((s) => {
    const off = !!(s && s.link && s.link.ended) && priorityGroup(s, l.seen, l.since, l.marked) === "quiet";
    if (off) lone.add(s.id);
    return !off;
  }));
  const loneLine = () => (lone.size ? <div key="orphans" className="s-orphans">
    <span className="s-orphans-t">{t("tree.orphans", { count: lone.size })}</span>
    <button className="link-btn s-orphans-b" type="button" onClick={() => openCleanup("orphans")}>{t("tree.orphansClean")}</button>
  </div> : null);
  if (grouped) {
    // one group per project (projects without sessions too); a folded group shows only its header. While the global
    // list is full, an expanded group also shows its project's own (older) sessions, loaded on demand.
    const full = sessionListFull(l.sessions, l.more);
    const all = kept(full ? mergeSessionLists(l.sessions, Object.values(l.projLists).map((e: any) => e.rows)) : l.sessions);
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
    out.push(loneLine());
  } else {
    // Recent: day groups (also while searching); Archived and a search in the Projects view: one flat list
    const found = filterSessions(kept(base), q, projectOf), shown = keep ? found.filter(keep) : found;
    if (archived && shown.length) out.push(<div key="g:archived" className="group">{t("group.archived")}</div>); // one group, no day groups
    const days = (es: TreeEntry[]) => {
      const o: ReactNode[] = [];
      let group = "";
      for (const r of es) {
        const g = dayGroup(r.s.updatedAt, now);
        if (l.view === "recent" && !r.depth && g !== group) { const n = keys.get(`g:${g}`) ?? 0; keys.set(`g:${g}`, n + 1); o.push(<div key={`g:${g}#${n}`} className="group">{g}</div>); group = g; } // (a nested row: under its lead's heading)
        o.push(row(r.s, r.depth, r.tree, r));
      }
      return o;
    };
    const es = rows(shown, q);
    if (l.view === "recent" && !q) {
      // (Stage 10.0a, D468, Q9) the state zones first (priority.tsx), a lead with its members in one block
      const blocks: TreeEntry[][] = [];
      for (const r of es) if (!r.depth || !blocks.length) blocks.push([r]); else blocks[blocks.length - 1]!.push(r);
      out.push(...stateZones(blocks, l, sid, (r) => row(r.s, r.depth, r.tree, r), days));
    } else out.push(...days(es));
    if (lone.size) out.push(loneLine());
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

// ---- the list's view (Recent | Projects | Archived; Stage 10.0a, Q9: Priority's groups are Recent's state zones): a
// radio group; arrows switch at once (cheap, nothing saved)
const VIEWS: [string, string][] = [["recent", "sidebar.recent"], ["projects", "sidebar.projects"], ["archived", "sidebar.archived"]];
/** Shows view `v` (only the list changes; the open session stays open). */
export async function setSideView(v: string): Promise<void> {
  if (v === stores().list.getState().view) return;
  pageList().setView(v);
  if (v !== "archived") try { localStorage.setItem("piayn.sideView", v); } catch {}
  if (v === "archived") await (page.refreshSessions() as Promise<void>).catch((err: Error) => page.notice(() => t("archived.loadFailed", { error: err.message })));
  else page.renderSessions();
}
/** The view's radio group (the island in #side-view). The Recent tab counts what needs the person (its Needs you zone). */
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
    const on = l.view === v, r = v === "recent";
    return <button key={v} type="button" className="seg-btn" role="radio" data-side={v} aria-checked={on} tabIndex={on ? 0 : -1} aria-label={r && n ? t("priority.tabCount", { count: n }) : undefined} onClick={() => void setSideView(v)}>
      {r ? <><span>{t(k)}</span><span id="prio-count" className="side-count" hidden={!n}>{String(n)}</span></> : t(k)}
    </button>;
  })}</>;
}
