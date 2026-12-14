// The open session's subagents, team members and workflow nodes (Stage 5.8v, D321: the area; Stage 10.0d, D471, F26:
// the overview's "Agents" group — was a third column #lp and a phone's line #lp-line). The overview's tab (web/features/
// overview, its slot "overview") drew OvGroup (Stage 12.3d: the Agents tab AgentsTab, below): the counts, the rows (#sa-rows: one group per kind — a workflow's nodes
// under its run; the team's with its relay count n/m and, paused, Continue), each with its state and, working, its
// progress line (5.2c: turn, what it does, its time ticking), the model and read-only chips; a row's link previews its
// session, its ⋯ is its session menu; the board's link at its end. A phone's sheet (#lp-sheet, LpSheet.tsx) draws the
// same body (Subagents in the menus). A session with none: no group. ↑ ↓ move between the rows' links.
// (Stage 10.4m, D502; the user, 2026-12-07: "as before, the right's third column") the third column again: a wide
// screen's panel #lp (#app's last column; its button folds it to a rail with how many work; Stage 12.4a, D631: a phone's line
// #lp-line went — the line #run-line's cells, below) and a phone's sheet, each listing the same body and, under it, the running commands
// (Cmds: the agent's background tasks — a row opens its output in #bg-panel — and a "!cmd" — its row goes to Stop).
// While the overview shows (its Agents group draws the body) the panel draws no body of its own (one #sa-rows).
// (Stage 12.3d, D626; the user, 2026-12-14: "a tab of its own", "the finished ones apart") the right panel's Agents tab
// (AgentsTab, #sa-tab): a segment At work n | Done n over the rows (at work: working, queued, failed; done: answered,
// stopped, deleted — the finished ones the last to end first, 20 and More), a row's second line what it does now or its
// last answer's first line; the overview keeps one row of it (OvLine: the counts, the working ones' names, Open). Now the
// tab, not the overview, is where the panel leaves its body out.
import { useLayoutEffect, useMemo, useState, useSyncExternalStore, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { asideOpen, openAside, subscribeAside } from "../aside/aside.ts";
import { bg, openBg, pillCount } from "../background/store.ts";
import { clockNow, every, useNow } from "../../core/tick.ts";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { page } from "../../core/page-ref.ts";
import { teamResume } from "../teams/Team.tsx";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon, UiSeg } from "../../ui/controls.tsx";
import { openBoard } from "../running/store.ts";
import { wf, wfListGroups } from "../workflows/store.ts";
import { agm, openAgentMap } from "../agent-graph/store.ts";
import { Badge, ModelChip, MoreButton, Progress, ReadOnlyChip } from "./Cards.tsx";
import { LP_KEY, lpCmdCount, lpHas, openSubagents, saFolded, saIcon, saSheetClose, saStore, saTeam, saTitleKey, sheetStore, type Child } from "./store.ts";
import { subagentCounts, subagentGroupCounts, subagentGroupText } from "../../lib/subagents.ts";
import { reportParts } from "../../lib/report-view.ts";

const cur = (): string => stores().session.getState().sid || "";

// ---- (Stage 12.3d, D626) the right panel's Agents tab: at work and finished apart (here, in the area's chunk: not in
// the first JS)
/** Whether a linked session is not finished: at work, waiting to start, or failed (it needs a look) — a team member
 *  unless deleted (idle is "waiting" for one: the team goes on); else it is done (answered, stopped, deleted). */
export const saActive = (c: Child): boolean => (saTeam(c) ? c.status !== "deleted" : c.status === "working" || c.status === "queued" || c.status === "failed");
/** The finished ones, the last to end first (those with no end time after, the last spawned first). */
export function saDoneList(children: Child[]): Child[] {
  return children.map((c, i) => ({ c, i })).filter(({ c }) => !saActive(c))
    .sort((a, b) => (b.c.endedAt ?? 0) - (a.c.endedAt ?? 0) || b.i - a.i).map(({ c }) => c);
}
/** The first line of an answer, as a row's second line: no Markdown head marks, at most 200 characters. */
function firstLine(s: string): string {
  for (const raw of s.split("\n")) {
    const l = raw.replace(/^\s*(?:#{1,6}\s+|[-*+>]\s+|\d+[.)]\s+)*/, "").replace(/\*\*|__|`/g, "").trim();
    if (l) return l.length > 200 ? `${l.slice(0, 199)}…` : l;
  }
  return "";
}
/** Each linked session's last answer (the state's report items, lib reportParts): its first line, by session id. The
 *  state holds the last rows only: an older answer is not there (the row says what it was asked then). */
export function saResultsOf(state: unknown): Record<string, string> {
  const items = state && Array.isArray((state as { items?: unknown }).items) ? (state as { items: any[] }).items : [];
  const out: Record<string, string> = {};
  for (const it of items) {
    if (!it || it.type !== "subagent-report") continue;
    for (const p of reportParts(it.text || "", it.reports, it.clipped === true) || []) {
      const line = p.kind === "answer" && p.sessionId ? firstLine(String(p.body || "")) : "";
      if (line) out[p.sessionId] = line;
    }
  }
  return out;
}

function Row({ s, inRun, progress, result }: { s: Child; inRun: boolean; progress: any; result?: string }) {
  const t = useT();
  const team = saTeam(s);
  const prog = s.status === "working" ? progress || null : null;
  // (Stage 12.3d, D626) a finished one's last answer (its first line) before what it was asked
  const detail = s.status === "failed" && s.error ? s.error : (!saActive(s) && result) || s.asked || "";
  const body = (
    <span className="ln-text">
      <span className="ln-label">{s.name}</span>
      {prog ? <Progress p={prog} /> : detail ? <span className="ln-detail">{detail}</span> : null}
    </span>
  );
  // a row's ⋯ in a phone's sheet: the sheet closes (quietly) and the menu opens at the menu's button (the top's ⋯)
  const open = (e: MouseEvent<HTMLButtonElement>, row: object) => {
    if (sheetStore.getState().open) { saSheetClose(false); page.openMenu(row, document.getElementById("top-more")); }
    else page.openMenu(row, e.currentTarget);
  };
  return (
    <li className="sa-row" data-status={s.status} data-kind={team ? "team" : undefined}>
      {s.status === "deleted" ? <><Icon name={saIcon(team)} />{body}<Badge status={s.status} team={team} /></> : (
        <>
          {/* its link previews the session (web/features/peek); a new tab: the href */}
          <a className="ln-opt sa-row-link" href={`#${s.id}`} data-peek={s.id} data-peek-name={s.name} data-peek-kind={team ? "team" : inRun ? "workflow" : "subagent"} title={t("peek.openTitle")}>
            <Icon name={saIcon(team)} />
            {body}
            {s.model ? <ModelChip m={s.model} /> : null}
            {s.toolset === "read-only" ? <ReadOnlyChip /> : null}
            <Badge status={s.status} team={team} />
          </a>
          {/* (its menu: delete, archive, compact, ...) */}
          <MoreButton cls="sa-row-more" sid={s.id} title={s.name} row={() => ({ id: s.id, title: s.name })} onOpen={open} />
        </>
      )}
    </li>
  );
}

/** The area's body: the counts, the rows, the link to every session's subagents (also in a phone's sheet, LpSheet.tsx).
 *  (Stage 12.3d) The Agents tab's: `list` the rows it draws (else all), `flat` in that order with no group heads (the
 *  finished ones), no counts (`counts` false: the segment says them), `empty` its words with none. */
export function Body({ list, flat, counts: withCounts = true, empty, after }: { list?: Child[]; flat?: boolean; counts?: boolean; empty?: string; after?: ReactNode } = {}) {
  const t = useT();
  const all = useStore(saStore, (s) => s.children);
  const progress = useStore(saStore, (s) => s.progress);
  const sstate = useStore(stores().session, (s) => s.state);
  const results = useMemo(() => saResultsOf(sstate), [sstate]); // (the open session's state: its reports)
  const relay = useStore(saStore, (s) => s.relay);
  useStore(wf, (s) => s.runs);
  const children = list ?? all;
  const wfg = wfListGroups(all, t); // (Stage 5.2l: a workflow's nodes, grouped by run)
  const inRun = new Set(wfg.flatMap((g) => g.ids));
  const shown = new Set(children);
  const subs = flat ? children : children.filter((s) => !saTeam(s) && !inRun.has(s.id)), team = flat ? [] : children.filter(saTeam);
  const runs = flat ? [] : wfg.map((g) => ({ head: g.head, rows: all.filter((s) => g.ids.includes(s.id) && shown.has(s)) })).filter((g) => g.rows.length);
  const teamHead = !flat && !!relay?.paused && all.some(saTeam); // (a paused team's head: its Continue)
  const key = saTitleKey(all);
  const counts = withCounts ? subagentGroupText(subagentGroupCounts(children)) : "";
  const row = (s: Child) => <Row s={s} inRun={inRun.has(s.id)} progress={progress[s.id]} result={results[s.id]} key={`${s.kind || "sub"}:${s.id}`} />;
  // the arrows move between the rows' links (in the panel and in the sheet)
  const keys = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229 || (e.key !== "ArrowDown" && e.key !== "ArrowUp")) return;
    const rows = [...document.querySelectorAll<HTMLElement>("#sa-rows a[href]")];
    if (!rows.length) return;
    e.preventDefault();
    const i = rows.indexOf(document.activeElement as HTMLElement);
    rows[(i < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length]!.focus();
  };
  return (
    <div className="lp-body" id="lp-body" onKeyDown={keys}>
      {withCounts ? <p className="sa-counts" id="sa-counts" hidden={!counts}>{counts}</p> : null}
      <ul className="ln-list sa-rows" id="sa-rows" aria-label={t(key === "sa.list" ? "sa.listLabel" : "team.listLabel")}>
        {/* one group per kind when both are there (Stage 3.3g); a workflow's nodes under its run (Stage 5.2l) */}
        {subs.length && (team.length || runs.length || teamHead) ? <li className="sa-group">{t("sa.group")}</li> : null}
        {subs.map(row)}
        {runs.flatMap((g) => [<li className="sa-group wf-group" key={`wf:${g.head}`}>{g.head}</li>, ...g.rows.map(row)])}
        {/* (Stage 12.3d) a paused team's head (its Continue) also with none of its members at work */}
        {team.length || teamHead ? (
          <li className="sa-group tm-group">
            <span>{t("team.group")}</span>
            {relay ? <span className="tm-relay-count" data-paused={relay.paused ? "true" : undefined}>{t("team.relay", { sent: relay.sent, max: relay.max })}</span> : null}
            {relay && relay.paused ? <button className="btn btn-outline btn-sm tm-resume tm-resume-list" type="button" title={t("team.resumeTitle")} onClick={(e) => void teamResume(e.currentTarget)}>{t("team.resume")}</button> : null}
          </li>
        ) : null}
        {team.map(row)}
        {children.length ? null : <li className="ln-empty">{empty ?? t("sa.none")}</li>}
      </ul>
      {after}
      {/* (Stage 3.8i) every session's subagents: the board (web/features/running) */}
      <button className="lnk sa-board-link" id="sa-board-link" type="button" onClick={() => { saSheetClose(false); openBoard(); }}>
        <span className="sa-board-text">{t("sb.listLink")}</span>
      </button>
      {/* (Stage 11.9y, D607) this session's agents as a graph: the agent map (web/features/agent-graph) */}
      <button className="lnk sa-board-link sa-map-link" id="sa-map-link" type="button" title={t("ag.openTitle")} onClick={() => { saSheetClose(false); openAgentMap(); }}>
        <Icon name="map" cls="sa-map-i" /><span className="sa-board-text">{t("ag.title")}</span>
      </button>
    </div>
  );
}

/** (Stage 10.4y, D509) A phone's sheet's head (LpSheet.tsx draws it with the body): "Running" with its activity icon
 *  whatever it lists, as the panel's head and the line's aria (it lists the commands too: "Linked sessions" was a wrong
 *  name), Close (the focus back to the line). */
export function SheetHead() {
  const t = useT();
  return (
    <div className="lp-sheet-head">
      <h2 className="cf-title lp-sh-title" id="lp-sheet-title"><Icon name="activity" /><span className="sa-title-text">{t("lp.title")}</span></h2>
      <button className="icon-btn lp-sheet-close" id="sa-close" type="button" aria-label={t("sa.close")} title={t("sa.close")} onClick={() => saSheetClose(true)}><Icon name="x" /></button>
    </div>
  );
}

type Task = { id: string; command?: string; status?: string; startedAt?: number };
/** (Stage 10.4m) The open session's running background tasks (its state's, web/features/background). */
export function lpTasks(): Task[] {
  const s = cur() ? bg.getState().session : null;
  return s && Array.isArray(s.tasks) ? (s.tasks as Task[]).filter((x) => x && (x.status === "running" || x.status === "starting")) : [];
}
/** Folds the panel to its rail (or unfolds it), this browser's choice from now on; `by`: a person's (the focus stays on the button). */
export function saFold(folded: boolean, by: boolean): void {
  try { localStorage.setItem(LP_KEY, folded ? "closed" : "open"); } catch {}
  const app = document.getElementById("app");
  if (app && app.dataset.lp) app.dataset.lp = folded ? "closed" : "open";
  flushSync(() => saStore.setState((s) => ({ fold: s.fold + 1 })));
  if (by) document.getElementById("lp-fold")?.focus();
}

/** (Stage 10.4m) The open session's running commands: its "!cmd" (its row: the focus to the bar's Stop) and the agent's
 *  background tasks (a row opens #bg-panel on its output); none: nothing. */
export function Cmds() {
  const t = useT();
  useStore(bg, (d) => d.session);
  const shell = useStore(saStore, (s) => s.shell);
  const tasks = lpTasks();
  const now = useNow();
  if (!shell && !tasks.length) return null;
  const ago = (at?: number) => (Number(at) > 0 ? fmtElapsed(now - Number(at)) : "");
  return (
    <section className="lp-cmds" id="lp-cmds" aria-labelledby="lp-cmds-h">
      <h3 className="sa-group lp-cmds-h" id="lp-cmds-h">{t("lp.cmds")}</h3>
      <ul className="ln-list lp-cmd-rows">
        {shell ? (
          <li className="lp-cmd" data-kind="shell">
            <button className="ln-opt lp-cmd-btn" type="button" title={t("lp.shellTitle")} onClick={() => { saSheetClose(false); document.getElementById("shell-stop")?.focus(); }}>
              <Icon name="terminal" cls="lp-ci" /><code className="lp-cmd-text">{`!${shell.command}`}</code><span className="lp-cmd-time">{ago(shell.at)}</span>
            </button>
          </li>
        ) : null}
        {tasks.map((x) => (
          <li className="lp-cmd" data-kind="bg" data-task={x.id} key={x.id}>
            <button className="ln-opt lp-cmd-btn" type="button" title={t("lp.bgTitle")} onClick={() => { saSheetClose(false); openBg("session", cur() || undefined, x.id); }}>
              <Icon name="terminal" cls="lp-ci" /><code className="lp-cmd-text">{x.command || x.id}</code><span className="lp-cmd-time">{ago(x.startedAt)}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** How many work: the live linked sessions at work and the running commands. */
function useWorking(): number {
  const children = useStore(saStore, (s) => s.children);
  useStore(saStore, (s) => s.shell);
  useStore(bg, (d) => d.session);
  const n = cur() ? subagentCounts(children) : null;
  return (n ? n.working : 0) + lpCmdCount();
}

/** (Stage 10.4m) The panel (#lp, its host made by index.ts in #app): its title, its fold, the body (not while the overview
 *  or a phone's sheet shows it), the running commands. */
export function Panel({ host }: { host: HTMLElement }) {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  useStore(saStore, (s) => s.fold);
  const sheet = useStore(sheetStore, (s) => s.open);
  const over = useSyncExternalStore(subscribeAside, () => asideOpen() === "agents"); // (Stage 12.3d: the tab draws the body)
  const working = useWorking();
  const map = useStore(agm, (s) => s.open); // (Stage 12.0c, D610) the agent map's pane takes this column while open
  const agents = !!(cur() && subagentCounts(children));
  const has = agents || lpCmdCount() > 0;
  useLayoutEffect(() => {
    host.classList.add("lp-pn");
    host.hidden = !has || map;
    host.setAttribute("aria-label", t("lp.title"));
  }, [host, has, map, t]);
  const folded = saFolded();
  const fold = t(folded ? "sa.panelShow" : "sa.panelHide");
  return (
    <>
      <div className="lp-head">
        <h2 className="lp-title" id="lp-title"><Icon name="activity" cls="lp-ti" /><span className="lp-title-text">{t("lp.title")}</span></h2>
        <button className="icon-btn lp-fold" id="lp-fold" type="button" aria-expanded={String(!folded) as "true" | "false"} aria-controls="lp-in" title={fold} aria-label={fold} onClick={() => saFold(!saFolded(), true)}>
          {/* (Stage 10.4y) folded to its rail: what it is (the head's activity icon) and how many work */}
          <Icon name={folded ? "activity" : "panel"} /><span className="lp-badge" hidden={!working}>{working ? String(working) : ""}</span>
        </button>
      </div>
      <div className="lp-in" id="lp-in">
        {agents && !sheet && !over ? <Body /> : null}
        {sheet ? null : <Cmds />}
      </div>
    </>
  );
}

// ---- (Stage 12.4a, D631; the user, 2026-12-14; mock composer-lines ②-a) the cells of the line above the composer
// (#run-line, web/core/Shell.tsx; place composer.runLine): the open session's background tasks (#bg-line: how many run,
// the oldest one's time — it opens #bg-panel on this session) and its agents (#agents-line: how many, how many work —
// the right panel's Agents tab, a phone's sheet #lp-sheet). Each is left out while the third column #lp shows (it lists
// the same: not twice); folded to its 64 px rail, under the right panel or the Work map, or on a phone it is back.
const WIDE = "(min-width: 900px)";
const wide = typeof matchMedia === "function" ? matchMedia(WIDE) : null;
const onWide = (f: () => void) => { wide?.addEventListener("change", f); return () => wide?.removeEventListener("change", f); };
const isWide = () => typeof matchMedia !== "function" || matchMedia(WIDE).matches;
/** Whether the third column #lp shows its list now: a wide screen, something to list, not folded to its rail, no right
 *  panel open (it takes the column, subagents.css) and no Work map (Panel hides it). */
export function lpColumnShown(): boolean {
  return isWide() && lpHas() && !saFolded() && asideOpen() === null && !agm.getState().open;
}
function useColumnShown(): boolean {
  useStore(saStore, (s) => s.fold);
  useStore(saStore, (s) => s.children);
  useStore(saStore, (s) => s.shell);
  useStore(bg, (d) => d.session);
  useStore(agm, (s) => s.open);
  useSyncExternalStore(subscribeAside, asideOpen);
  useSyncExternalStore(onWide, isWide);
  return lpColumnShown();
}
// a minute clock (the cell says minutes: it is not drawn again every second)
let minuteNow = clockNow();
const minute = every(60_000, () => { minuteNow = clockNow(); });
const useMinute = () => useSyncExternalStore(minute.subscribe, () => minuteNow);
/** A running time in whole minutes: "<1m", "4m", "1h 05m". */
export function fmtMinutes(ms: number): string {
  const m = Math.max(0, Math.floor(ms / 60_000));
  return m < 1 ? "<1m" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
}

/** The background tasks' cell (#bg-line): how many run in the open session and for how long the oldest has. */
export function BgCell() {
  const t = useT();
  useStore(bg, (d) => d.session);
  useStore(bg, (d) => d.counts);
  const col = useColumnShown();
  const now = useMinute();
  const n = cur() ? pillCount(bg.getState(), cur()) : 0;
  if (!n || col) return null;
  const starts = lpTasks().map((x) => Number(x.startedAt)).filter((x) => x > 0);
  const time = starts.length ? fmtMinutes(Math.max(now, clockNow()) - Math.min(...starts)) : "";
  return (
    <button type="button" id="bg-line" className="rl-cell bg-line" title={t("sa.lineTitle")} aria-label={`${t("lp.bgAria", { count: n })}${time ? `, ${time}` : ""}. ${t("sa.lineTitle")}`} onClick={() => openBg("session")}>
      <Icon name="terminal" /><span className="rl-long">{t("lp.bgCell")} </span><b>{n}</b>{time ? <span className="bg-line-time">{` · ${time}`}</span> : null}<i className="rl-ch" aria-hidden="true">›</i>
    </button>
  );
}

/** The agents' cell (#agents-line): how many live linked sessions, how many work. */
export function AgentsCell() {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const col = useColumnShown();
  const n = cur() ? subagentCounts(children) : null;
  if (!n || col) return null;
  return (
    <button type="button" id="agents-line" className="rl-cell agents-line" title={t("sa.lineTitle")} aria-label={`${t("lp.agentsAria", { count: n.count, working: n.working })}. ${t("sa.lineTitle")}`}
      onClick={(e) => { e.currentTarget.focus(); openSubagents(); }}>
      <Icon name={saIcon(saTitleKey(children) !== "sa.list")} /><span className="rl-long">{t("lp.agentsCell")} </span><b>{n.count}</b>
      {n.working ? <span className="rl-long">{` · ${t("lp.working", { count: n.working })}`}</span> : null}<i className="rl-ch" aria-hidden="true">›</i>
    </button>
  );
}

/** How many are at work (saActive) and done. */
const split = (children: Child[]) => ({ active: children.filter(saActive), done: saDoneList(children) });

/** (Stage 12.3d, D626; was Stage 10.0d's group with every row) The overview's one row of the agents (its rows' looks,
 *  web/features/overview Body Row: #ov-agents, its button #ov-agents-open): how many work and are done, the working
 *  ones' names (two at most), Open (the Agents tab); none without a live one. */
export function OvLine() {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  if (!cur() || !subagentCounts(children)) return null;
  const { active, done } = split(children);
  const names = active.filter((s) => s.status === "working").map((s) => s.name);
  const sub = names.length > 2 ? t("sa.ovNamesMore", { names: names.slice(0, 2).join(", "), count: names.length - 2 }) : names.join(", ");
  return (
    <div className="ov-group sa-ov">
      <div className="ov-kv" id="ov-agents">
        <span className="ov-k">{t("sa.ovGroup")}</span>
        <span className="ov-v">{t("sa.ovCounts", { active: active.length, done: done.length })}{sub ? <small>{sub}</small> : null}</span>
        <span className="ov-acts"><button id="ov-agents-open" type="button" className="btn btn-sm ov-a" onClick={() => openAside("agents")}>{t("overview.open")}</button></span>
      </div>
    </div>
  );
}

/** How many finished rows the Done segment shows at first, and each More adds. */
export const DONE_PAGE = 20;
/** (Stage 12.3d, D626) The right panel's Agents tab (#sa-tab): the segment At work n | Done n (at first At work, Done
 *  with none at work), the rows of the one picked; Done the last to end first, DONE_PAGE of them and More. While a
 *  phone's sheet shows the body, nothing (one #sa-rows). */
export function AgentsTab() {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const sheet = useStore(sheetStore, (s) => s.open);
  const [pick, setPick] = useState<"active" | "done" | null>(null);
  const [limit, setLimit] = useState(DONE_PAGE);
  const { active, done } = split(children);
  const seg = pick ?? (active.length ? "active" : "done");
  const more = seg === "done" ? done.length - limit : 0;
  // More: the next rows, the first of them focused (the button may go: none left)
  const showMore = () => {
    const at = limit;
    setLimit(limit + DONE_PAGE);
    requestAnimationFrame(() => document.querySelectorAll<HTMLElement>("#sa-tab #sa-rows > li")[at]?.querySelector<HTMLElement>("a[href]")?.focus());
  };
  return (
    <div className="sa-tab" id="sa-tab">
      <UiSeg uiKey="sa-seg" cls="sa-seg" label={t("sa.segLabel")} value={seg} onPick={(v) => setPick(v)}
        choices={[["active", t("sa.segActive", { count: active.length })], ["done", t("sa.segDone", { count: done.length })]]} />
      {sheet ? null : seg === "active"
        ? <Body list={active} counts={false} empty={t("sa.noneActive")} />
        : <Body list={done.slice(0, limit)} flat counts={false} empty={t("sa.noneDone")}
          after={more > 0 ? <button id="sa-done-more" type="button" className="btn btn-sm sa-done-more" onClick={showMore}>{t("sa.doneMore", { count: Math.min(more, DONE_PAGE) })}</button> : null} />}
    </div>
  );
}
