// The open session's subagents, team members and workflow nodes (Stage 5.8v, D321: the area; Stage 10.0d, D471, F26:
// the overview's "Agents" group — was a third column #lp and a phone's line #lp-line). The overview's tab (web/features/
// overview, its slot "overview") draws OvGroup: the counts, the rows (#sa-rows: one group per kind — a workflow's nodes
// under its run; the team's with its relay count n/m and, paused, Continue), each with its state and, working, its
// progress line (5.2c: turn, what it does, its time ticking), the model and read-only chips; a row's link previews its
// session, its ⋯ is its session menu; the board's link at its end. A phone's sheet (#lp-sheet, LpSheet.tsx) draws the
// same body (Subagents in the menus). A session with none: no group. ↑ ↓ move between the rows' links.
// (Stage 10.4m, D502; the user, 2026-12-07: "as before, the right's third column") the third column again: a wide
// screen's panel #lp (#app's last column; its button folds it to a rail with how many work) and a phone's line #lp-line
// above the composer (the counts; it opens the sheet), each listing the same body and, under it, the running commands
// (Cmds: the agent's background tasks — a row opens its output in #bg-panel — and a "!cmd" — its row goes to Stop).
// While the overview shows (its Agents group draws the body) the panel draws no body of its own (one #sa-rows).
import { useLayoutEffect, useSyncExternalStore, type KeyboardEvent, type MouseEvent } from "react";
import { flushSync } from "react-dom";
import { asideOpen, subscribeAside } from "../aside/aside.ts";
import { bg, openBg } from "../background/store.ts";
import { useNow } from "../../core/tick.ts";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { page } from "../../core/page-ref.ts";
import { teamResume } from "../teams/Team.tsx";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { openBoard } from "../running/store.ts";
import { wf, wfListGroups } from "../workflows/store.ts";
import { agm, openAgentMap } from "../agent-graph/store.ts";
import { Badge, ModelChip, MoreButton, Progress, ReadOnlyChip } from "./Cards.tsx";
import { LP_KEY, lpCmdCount, saFolded, saIcon, saSheetClose, saStore, saTeam, saTitleKey, sheetStore, type Child } from "./store.ts";
import { subagentCounts, subagentGroupCounts, subagentGroupText } from "../../lib/subagents.ts";

const cur = (): string => stores().session.getState().sid || "";

function Row({ s, inRun, progress }: { s: Child; inRun: boolean; progress: any }) {
  const t = useT();
  const team = saTeam(s);
  const prog = s.status === "working" ? progress || null : null;
  const detail = s.status === "failed" && s.error ? s.error : s.asked || "";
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

/** The area's body: the counts, the rows, the link to every session's subagents (also in a phone's sheet, LpSheet.tsx). */
export function Body() {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const progress = useStore(saStore, (s) => s.progress);
  const relay = useStore(saStore, (s) => s.relay);
  useStore(wf, (s) => s.runs);
  const wfg = wfListGroups(children, t); // (Stage 5.2l: a workflow's nodes, grouped by run)
  const inRun = new Set(wfg.flatMap((g) => g.ids));
  const subs = children.filter((s) => !saTeam(s) && !inRun.has(s.id)), team = children.filter(saTeam);
  const key = saTitleKey(children);
  const counts = subagentGroupText(subagentGroupCounts(children));
  const row = (s: Child) => <Row s={s} inRun={inRun.has(s.id)} progress={progress[s.id]} key={`${s.kind || "sub"}:${s.id}`} />;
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
      <p className="sa-counts" id="sa-counts" hidden={!counts}>{counts}</p>
      <ul className="ln-list sa-rows" id="sa-rows" aria-label={t(key === "sa.list" ? "sa.listLabel" : "team.listLabel")}>
        {/* one group per kind when both are there (Stage 3.3g); a workflow's nodes under its run (Stage 5.2l) */}
        {subs.length && (team.length || wfg.length) ? <li className="sa-group">{t("sa.group")}</li> : null}
        {subs.map(row)}
        {wfg.flatMap((g) => [<li className="sa-group wf-group" key={`wf:${g.head}`}>{g.head}</li>, ...children.filter((s) => g.ids.includes(s.id)).map(row)])}
        {team.length ? (
          <li className="sa-group tm-group">
            <span>{t("team.group")}</span>
            {relay ? <span className="tm-relay-count" data-paused={relay.paused ? "true" : undefined}>{t("team.relay", { sent: relay.sent, max: relay.max })}</span> : null}
            {relay && relay.paused ? <button className="btn btn-outline btn-sm tm-resume tm-resume-list" type="button" title={t("team.resumeTitle")} onClick={(e) => void teamResume(e.currentTarget)}>{t("team.resume")}</button> : null}
          </li>
        ) : null}
        {team.map(row)}
        {children.length ? null : <li className="ln-empty">{t("sa.none")}</li>}
      </ul>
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
  const over = useSyncExternalStore(subscribeAside, () => asideOpen() === "overview");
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

/** (Stage 10.4m) A phone's line above the composer (#lp-line, its host made by index.ts): the counts; it opens the sheet. */
export function Line({ host }: { host: HTMLButtonElement }) {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const open = useStore(sheetStore, (s) => s.open);
  useStore(saStore, (s) => s.shell);
  useStore(bg, (d) => d.session);
  const n = cur() ? subagentCounts(children) : null;
  const k = lpCmdCount();
  const words = [n ? subagentGroupText(subagentGroupCounts(children)) || t("sa.chipWorking", { working: n.working, count: n.count }) : "", k ? t("lp.cmdCount", { count: k }) : ""].filter(Boolean).join(" · ");
  useLayoutEffect(() => {
    host.classList.add("lp-ln");
    host.hidden = !words;
    host.setAttribute("aria-expanded", String(open));
    if (!words) return;
    host.setAttribute("aria-label", `${t("lp.title")}: ${words}`);
    host.title = t("sa.lineTitle");
  }, [host, words, open, t]);
  return <><Icon name={n ? saIcon(saTitleKey(children) !== "sa.list") : "terminal"} cls="lp-li" /><span className="lp-line-text">{words}</span><Icon name="chevron" cls="lp-li lp-line-chev" /></>;
}

/** (Stage 10.0d, F26) The overview's "Agents" group: its head (how many rows: Stage 10.1c), the body; none without a live one. */
export function OvGroup() {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const sheet = useStore(sheetStore, (s) => s.open);
  const n = cur() ? subagentCounts(children) : null;
  if (!n) return null;
  return (
    <section className="ov-group sa-ov" id="ov-agents" aria-labelledby="ov-h-agents">
      <h4 id="ov-h-agents" className="ov-h">{t("sa.ovGroup")}<span className="cnt">{children.length}</span></h4>
      {sheet ? null : <Body />}
    </section>
  );
}
