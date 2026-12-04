// The area of the open session's subagents, team members and workflow nodes (Stage 5.8v, D321; user's decision: cards at
// the top of a chat that went on were hard to follow; React since Stage 8.4c). A wide screen (900 px and up): a panel on
// the right (#lp, #app's last column; its button folds it to a rail with how many work). A phone: a line above the
// composer (#lp-line: "1 working · 2 done", ▸) that opens the same body (#lp-body) as a sheet from the bottom (#lp-sheet:
// Esc, Back, the backdrop and Close close it). A session with none has neither. The rows (#sa-rows): one group per kind
// (a workflow's nodes under its run; the team's with its relay count and Continue), each with its state and, working,
// its progress line (5.2c: turn, what it does, its time ticking); a row's link previews its session, its ⋯ is its
// session menu (in the sheet: the sheet closes and the menu opens at the line). ↑ ↓ move between the rows' links.
import { useLayoutEffect, type KeyboardEvent, type MouseEvent } from "react";
import { legacy, pageLib } from "../../core/globals.ts";
import { useT } from "../../core/i18n.ts";
import { Sheet } from "../../core/sheet.tsx";
import { useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { openBoard } from "../running/store.ts";
import { wf, wfListGroups } from "../workflows/store.ts";
import { Badge, ModelChip, MoreButton, ReadOnlyChip } from "./Cards.tsx";
import { saFold, saFolded, saIcon, saSheetClose, saStore, saTeam, saTitleKey, sheetStore, type Child } from "./store.ts";

const V = () => legacy() as any;
const L = () => pageLib();

/** A working one's time since its run started, each second (this browser's clock). */
function Elapsed({ since }: { since: number }) {
  const now = useNow();
  return <span className="sa-progress-elapsed" data-since={String(since)}>{L().fmtElapsed(now - since)}</span>;
}
/** (Stage 5.2c) A working one's progress line: "turn 4 (12 tools)", what it does now, how long its run has gone. */
function Progress({ p }: { p: any }) {
  const parts = L().subagentProgressText(p, Date.now()) as { kind: string; text: string }[];
  return (
    <span className="sa-progress">
      {parts.map((part, i) => (part.kind === "elapsed" ? <Elapsed since={p.since} key={i} /> : <span className={`sa-progress-${part.kind}`} key={i} title={part.kind === "now" ? part.text : undefined}>{part.text}</span>))}
    </span>
  );
}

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
  // a row's ⋯ in a phone's sheet: the sheet closes (quietly) and the menu opens at the line
  const open = (e: MouseEvent<HTMLButtonElement>, row: object) => {
    if (sheetStore.getState().open) { saSheetClose(false); V().openMenu?.(row, document.getElementById("lp-line")); }
    else V().openMenu?.(row, e.currentTarget);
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

/** The area's body: the counts, the rows, the link to every session's subagents. */
function Body() {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const progress = useStore(saStore, (s) => s.progress);
  const relay = useStore(saStore, (s) => s.relay);
  useStore(wf, (s) => s.runs);
  const wfg = wfListGroups(children, t); // (Stage 5.2l: a workflow's nodes, grouped by run)
  const inRun = new Set(wfg.flatMap((g) => g.ids));
  const subs = children.filter((s) => !saTeam(s) && !inRun.has(s.id)), team = children.filter(saTeam);
  const key = saTitleKey(children);
  const counts = L().subagentGroupText(L().subagentGroupCounts(children));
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
            {relay && relay.paused ? <button className="btn btn-outline btn-sm tm-resume tm-resume-list" type="button" title={t("team.resumeTitle")} onClick={(e) => V().teamResume?.(e.currentTarget)}>{t("team.resume")}</button> : null}
          </li>
        ) : null}
        {team.map(row)}
        {children.length ? null : <li className="ln-empty">{t("sa.none")}</li>}
      </ul>
      {/* (Stage 3.8i) every session's subagents: the board (web/features/running) */}
      <button className="chip-btn sa-board-link" id="sa-board-link" type="button" onClick={() => { saSheetClose(false); openBoard(); }}>
        <Icon name="sparkle" /><span className="sa-board-text">{t("sb.listLink")}</span>
      </button>
    </div>
  );
}

/** The panel (#lp, its host made by index.ts in #app): its title, its fold, the body (not while a phone's sheet shows it). */
export function Panel({ host }: { host: HTMLElement }) {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  useStore(saStore, (s) => s.fold);
  const sheet = useStore(sheetStore, (s) => s.open);
  const n = V().currentSession?.() ? L().subagentCounts(children) : null;
  const key = saTitleKey(children), team = key !== "sa.list";
  useLayoutEffect(() => {
    host.hidden = !n;
    host.setAttribute("aria-label", t(team ? "team.chipTitle" : "sa.chipTitle"));
  }, [host, n, team, t]);
  const folded = saFolded();
  const fold = t(folded ? "sa.panelShow" : "sa.panelHide");
  return (
    <>
      <div className="lp-head">
        <h2 className="lp-title" id="lp-title"><Icon name={saIcon(team)} /><span className="sa-title-text">{t(key)}</span></h2>
        <button className="icon-btn lp-fold" id="lp-fold" type="button" aria-expanded={String(!folded) as "true" | "false"} aria-controls="lp-body" title={fold} aria-label={fold} onClick={() => saFold(!saFolded(), true)}>
          <Icon name="panel" /><span className="lp-badge" hidden={!(n && n.working)}>{n && n.working ? String(n.working) : ""}</span>
        </button>
      </div>
      {sheet ? null : <Body />}
    </>
  );
}

/** A phone's line above the composer (#lp-line, its host made by index.ts): the counts; it opens the sheet. */
export function Line({ host }: { host: HTMLButtonElement }) {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const open = useStore(sheetStore, (s) => s.open);
  const n = V().currentSession?.() ? L().subagentCounts(children) : null;
  const key = saTitleKey(children), team = key !== "sa.list";
  const words = !n ? "" : n.working ? t("sa.chipWorking", { working: n.working, count: n.count }) : t(key === "sa.list" ? "sa.chip" : key === "team.list" ? "team.chip" : "team.chipLinked", { count: n.count });
  const counts = L().subagentGroupText(L().subagentGroupCounts(children)) || words;
  useLayoutEffect(() => {
    host.hidden = !n;
    host.setAttribute("aria-expanded", String(open));
    if (!n) return;
    host.setAttribute("aria-label", `${t(key)}: ${words}`);
    host.title = t("sa.lineTitle");
  }, [host, n, open, key, words, t]);
  return <><Icon name={saIcon(team)} /><span className="lp-line-text">{counts}</span><Icon name="chevron" cls="lp-line-chev" /></>;
}

/** A phone's sheet of the area (#lp-sheet). */
export function LpSheet() {
  const t = useT();
  const s = useStore(sheetStore, (x) => x);
  const children = useStore(saStore, (x) => x.children);
  const key = saTitleKey(children);
  return (
    <Sheet id="lp-sheet" box="lp-sheet" panel="lp-sheet-panel" tag="div" title="lp-sheet-title" backdrop="lp-sheet-backdrop" layer="subagents" state={s} stops="button:not([disabled]), a[href]"
      onBack={() => saSheetClose(true)} onBackdrop={() => saSheetClose(true)}>
      <div className="lp-sheet-head">
        <h2 className="cf-title lp-sheet-title" id="lp-sheet-title"><Icon name={saIcon(key !== "sa.list")} /><span className="sa-title-text">{t(key)}</span></h2>
        <button className="icon-btn lp-sheet-close" id="sa-close" type="button" aria-label={t("sa.close")} title={t("sa.close")} onClick={() => saSheetClose(true)}><Icon name="x" /></button>
      </div>
      <Body />
    </Sheet>
  );
}
