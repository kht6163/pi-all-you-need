// The subagents' parts in the chat (Stage 3.2h; teams 3.3g, D97; 3.4s, 3.4v, 3.9l, 5.2c, 5.8s, 5.8t; React since Stage
// 8.4c): a spawn's card (items "subagent" and "team-member": the child's name, its live status, Open — its preview — and
// its ⋯, the session menu without a sidebar row; a group's counts and fold in its first card), the children's reports
// (item "subagent-report": each under its own head, its answer as Markdown, Original shows the text the model got), the
// parent's message in a child (item "subagent-message") and the child's line under the header (#sa-parent: whose
// subagent or member it is, a link that goes up, its ⋯). The chat's three are log row views (Stage 8.6l: were vanilla
// rows with an island each). The ⋯ is the same node on every drawing: an open menu keeps its button, and the focus on it
// stays.
// (Stage 10.0d, D471; sheet s6) No card: a spawn is a Trace row (DelegateRow: the verb, the name — its preview —, its state
// in a word, what it does now, its turn and time while it works, its ⋯), its group's head the steps' (counts, "show n
// done"), the reports a fold under them with the guide line; the model and read-only chips are the overview's rows and
// the preview's head.
import { useLayoutEffect, useState, type MouseEvent } from "react";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { useNow } from "../../core/tick.ts";
import { Icon } from "../../ui/controls.tsx";
import { Markdown, TimeNode } from "../../ui/pip-rows.tsx";
import { cardChoice } from "../transcript/folds.ts";
import { eidOf, useFold, useFolds, useRow } from "../transcript/items.tsx";
import type { RowView } from "../transcript/rows.tsx";
import { saIcon, saOf, saStore, saTeam, saToggleRun, type Child, type SaRun } from "./store.ts";
import { modelRefLabel } from "../../lib/core-models.ts";
import { sessionTitle } from "../../lib/core-sessions.ts";
import { reportParts } from "../../lib/report-view.ts";
import { fmtElapsed } from "../../lib/core-tools.ts";
import { subagentProgressText, subagentReportKey, subagentStatusKey } from "../../lib/subagents.ts";
import { teamStatusKey } from "../../lib/teams.ts";

const cur = (): string => stores().session.getState().sid || "";

/** (Stage 10.0d) A state's word colour: a failure red, the quiet ones muted (sheet s6). */
const TONE: Record<string, string> = { failed: "st-fail", queued: "st-q", stopped: "st-q", deleted: "st-q" };
export function Badge({ status, team }: { status: string; team: boolean }) {
  const t = useT();
  return <em className={`badge sa-badge${TONE[status] ? ` ${TONE[status]}` : ""}`} data-status={status}>{t(team ? teamStatusKey(status) : subagentStatusKey(status))}</em>;
}
/** A working one's time since its run started, each second (this browser's clock). */
export function Elapsed({ since, cls = "" }: { since: number; cls?: string }) {
  const now = useNow();
  return <span className={`sa-progress-elapsed${cls}`} data-since={String(since)}>{fmtElapsed(now - since)}</span>;
}
/** (Stage 5.2c) A working one's progress line: "turn 4 (12 tools)", what it does now, how long its run has gone. */
export function Progress({ p }: { p: any }) {
  const parts = subagentProgressText(p, Date.now()) as { kind: string; text: string }[];
  return (
    <span className="sa-progress">
      {parts.map((part, i) => (part.kind === "elapsed" ? <Elapsed since={p.since} key={i} /> : <span className={`sa-progress-${part.kind}`} key={i} title={part.kind === "now" ? part.text : undefined}>{part.text}</span>))}
    </span>
  );
}
/** A child's model when it is not the open session's (Stage 3.4s): its name from the model list, "provider/modelId" in the title. */
export function ModelChip({ m }: { m: { provider: string; modelId: string } }) {
  const t = useT();
  return <span className="chip sa-model" title={t("sa.modelTitle", { model: `${m.provider}/${m.modelId}` })}>{modelRefLabel(m, stores().me.getState().models)}</span>;
}
/** A read-only child's chip (Stage 3.4v): a lock and the word (a narrow card hides the word from sight, not from screen readers). */
export function ReadOnlyChip() {
  const t = useT();
  return <span className="chip sa-ro" title={t("sa.readOnlyTitle")}><Icon name="lock" /><span className="sa-ro-text">{t("sa.readOnly")}</span></span>;
}
/** A ⋯ that opens the session menu (app.js openMenu) for the session `row()` names; a menu without a sidebar row. */
export function MoreButton({ cls, sid, title, row, onOpen }: { cls: string; sid?: string; title: string; row: () => { id: string; title: string }; onOpen?: (e: MouseEvent<HTMLButtonElement>, row: object) => void }) {
  const t = useT();
  const open = (e: MouseEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.stopPropagation();
    const r = { archived: false, rowless: true, ...row() };
    if (onOpen) onOpen(e, r); else page.openMenu(r, e.currentTarget);
  };
  return (
    <button className={`icon-btn ${cls}`} type="button" data-sid={sid} aria-haspopup="menu" aria-expanded="false" title={t("menu.label")} aria-label={t("menu.rowLabel", { title })} onClick={open}>
      <Icon name="more" />
    </button>
  );
}

/** (Stage 3.9l, D174) a card's line for the agent definition it came from: which, where, who called; what the call replaced. */
function AgentLines({ a }: { a: any }) {
  const t = useT();
  if (!a || typeof a.name !== "string") return null;
  return (
    <>
      <div className="ag-def"><Icon name="file" /><span>{t(a.by === "person" ? "agents.card.byPerson" : "agents.card.def", { name: a.name, scope: t(a.scope === "global" ? "agents.scope.global" : "agents.scope.project") })}</span></div>
      {Array.isArray(a.over) && a.over.length ? (
        <div className="ag-over"><span className="ag-over-t">{t("agents.card.replaced")}</span>{a.over.map((k: string) => <span className="ag-chip ag-chip-over" key={k}>{t(`agents.over.${k}`)}</span>)}</div>
      ) : null}
    </>
  );
}

/** (Stage 5.2c) A group's head (in its first card): its counts, and its fold's button when it has one. */
function RunHead({ run }: { run: SaRun }) {
  const t = useT();
  return (
    <div className="grp-h sa-run-head">
      <span className="sa-run-counts">{run.text}</span>
      {run.fold ? <button className="lnk sa-run-fold" type="button" aria-expanded={String(run.open) as "true" | "false"} onClick={() => saToggleRun(run.key)}>{run.open ? t("sa.run.fold") : t("sa.run.more", { count: run.fold })}</button> : null}
    </div>
  );
}

/**
 * A spawn's row (items "subagent" and "team-member"; Stage 10.0d a Trace row, was a card): the verb, the name (a card
 * whose session is not in this session's list — a fork of the parent copies the cards, not the children — claims no
 * state), the state's word (none while it works or is done), what it does now or its failure, its turn and time while it
 * works, its ⋯. Its group's head and fold (5.2c) come from saSyncCards (store.ts `runs`, by the row's key).
 */
export const SaCardRow: RowView = ({ item, rowKey, rowRef }) => {
  const t = useT();
  const children = useStore(saStore, (s) => s.children);
  const progress = useStore(saStore, (s) => s.progress);
  const g = useStore(saStore, (s) => s.runs[rowKey]);
  const team = item.type === "team-member";
  const sid = String(item.sessionId), name = String(item.name);
  const kind = team ? "team" : "subagent";
  const [, cb] = useRow<HTMLDivElement>(rowRef, { __agent: item.agent || null });
  const s: Child | null = saOf({ sid, kind }, children);
  const status = s ? s.status : "";
  const p = status === "working" ? progress[sid] || null : null;
  const parts = (p ? subagentProgressText(p, Date.now()) : []) as { kind: string; text: string }[];
  const now = status === "failed" && s?.error ? s.error : parts.find((x) => x.kind === "now")?.text || "";
  const turn = parts.find((x) => x.kind === "turn")?.text || "";
  const live = status === "working" ? " live" : status === "idle" || status === "deleted" ? " done" : "";
  return (
    <div ref={cb} className={`sa-card tr dg${live}`} data-key={rowKey} data-sid={sid} data-name={name} data-kind={kind} data-status={status || undefined} data-fold={g?.fold ? "1" : undefined} {...eidOf(item)}>
      {g?.run ? <RunHead run={g.run} /> : null}
      <div className="sa-head">
        <span className="verb">{t(team ? "team.verb" : "sa.verb")}</span>
        {/* (Stage 5.8s, D320) its plain click previews the session (web/features/peek); a new tab: the href */}
        {status !== "deleted" ? <a className="sa-label sa-open" href={`#${sid}`} data-peek={sid} data-peek-name={name} data-peek-kind={kind} title={t("peek.openTitle")}>{name}</a> : <span className="sa-label">{name}</span>}
        {status && TONE[status] ? <Badge status={status} team={team} /> : null}
        {now ? <span className="r sa-now" title={now}>{now}</span> : null}
        {turn ? <span className="tm sa-turn">{turn}</span> : null}
        {p && p.since ? <Elapsed since={p.since} cls=" tm sa-elapsed" /> : null}
        {s && status !== "deleted" ? <MoreButton cls="sa-more" title={name} row={() => ({ id: sid, title: name })} /> : null}
      </div>
      <AgentLines a={item.agent} />
    </div>
  );
};

/** (Stage 5.8t) The Original toggle of a report: pressed, the text as the model got it. */
function RawToggle({ pressed, toggle }: { pressed: boolean; toggle: () => void }) {
  const t = useT();
  return <button className="lnk sa-raw" type="button" title={t("report.rawTitle")} aria-pressed={String(pressed) as "true" | "false"} onClick={(e) => { e.preventDefault(); e.stopPropagation(); const b = e.currentTarget; toggle(); b.focus(); }}>{t("report.raw")}</button>;
}
/** (Stage 5.8t) One report of a batch (lib reportParts): its head, then its answer or its line. */
function ReportPart({ p }: { p: any }) {
  const t = useT();
  return (
    <section className="sa-part" data-kind={p.kind} data-status={p.status}>
      <div className="sa-part-head">
        <span className="sa-report-who" data-status={p.status}>{p.kind === "workflow" ? t("wf.cardRun", { run: p.name }) : `${p.name} · ${t(subagentReportKey(p.status))}`}</span>
        {/* a child's report: its session's preview; a workflow's report names its run, the open session */}
        {p.kind !== "workflow" && p.sessionId ? <a className="lnk sa-open" href={`#${p.sessionId}`} data-peek={p.sessionId} data-peek-name={p.name} data-peek-kind="subagent" title={t("peek.openTitle")}>{t("sa.open")}</a> : null}
      </div>
      {p.kind !== "answer" ? <p className="sa-part-line">{p.head}</p> : null}
      {p.body ? <Markdown cls="md sa-part-md" text={p.body} folder={cur() || undefined} /> : null}
      {p.cut && p.kind === "answer" ? <p className="sa-cut">{t("report.answerCut")}</p> : null}
    </section>
  );
}
/**
 * The parent's reports (item "subagent-report", one message): a fold card, folded unless the reader opened it (kept by
 * its row's key); who reported what in the summary; under it each report, or Original's text.
 */
export const SaReportRow: RowView = ({ item, rowKey, rowRef }) => {
  const t = useT();
  useFolds();
  const [, cb] = useRow<HTMLDetailsElement>(rowRef, {});
  const choice = cardChoice(rowKey);
  const open = choice ?? false;
  const toggle = useFold(rowKey, open);
  const [raw, setRaw] = useState(false);
  const list: any[] = Array.isArray(item.reports) ? item.reports : [];
  const reps = reportParts(item.text || "", list, item.clipped === true);
  const showRaw = !reps || raw;
  return (
    <details ref={cb} className="tool sa-report rep" open={open} onToggle={toggle} data-user={choice === undefined ? undefined : "1"} data-key={rowKey} {...eidOf(item)}>
      <summary>
        <span className="verb">{t("sa.reportVerb")}</span>
        <span className="sa-report-title">{t("sa.report", { count: list.length || 1 })}</span>
        {list.map((r, i) => <span className={`r sa-report-who${r.status === "failed" ? " bad" : ""}`} key={i} data-status={r.status}>{`${r.name} · ${t(subagentReportKey(r.status))}`}</span>)}
        <Icon name="chevron" cls="chev" />
      </summary>
      <div className="tool-body rep-b">
        <div className="sa-rep-h"><TimeNode at={item.at} />{reps ? <RawToggle pressed={showRaw} toggle={() => setRaw(!raw)} /> : null}</div>
        {showRaw ? <pre className="term sa-report-text">{item.text || ""}</pre> : reps.map((p: any, i: number) => <ReportPart p={p} key={i} />)}
        {item.clipped ? <p className="sa-cut">{t("sa.reportCut")}</p> : null}
      </div>
    </details>
  );
};

/** The parent agent's message in a child's own session (item "subagent-message", Stage 4.7n, D226): from the parent session (a link), its time, the message as Markdown. */
export const SaMessageRow: RowView = ({ item, rowKey, rowRef }) => {
  const t = useT();
  const [, cb] = useRow<HTMLDivElement>(rowRef, {});
  return (
    <div ref={cb} className="tm-msg sa-msg" data-from="subagent" data-key={rowKey} {...eidOf(item)}>
      <div className="tm-head">
        <Icon name="sparkle" />
        {item.fromId ? <a className="tm-from" href={`#${item.fromId}`} title={t("sa.fromParentTitle")}>{t("sa.fromParent")}</a> : <span className="tm-from">{t("sa.fromParent")}</span>}
        <TimeNode at={item.at} />
      </div>
      <Markdown cls="md tm-body" text={item.text || ""} folder={cur() || undefined} />
      {item.clipped ? <p className="tm-cut">{t("sa.msgCut")}</p> : null}
    </div>
  );
};

/**
 * The parent line's link goes up, not forward (Stage 4.9f, D249): when the entry under this one is the parent's (the
 * child was opened from it), Back to it; reached another way, the parent takes the child's entry. A click with a
 * modifier (a new tab or window) is the browser's.
 */
function goUp(e: MouseEvent<HTMLAnchorElement>, id: string): void {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const want = `#${id}`;
  let under: string | null = null;
  try {
    const nav = (window as any).navigation, now = nav && nav.currentEntry, stack = page.backStack as unknown as { size(): number; idle(): boolean };
    if (now && now.index > 0 && stack.size() === 0 && stack.idle()) under = nav.entries()[now.index - 1].url;
  } catch {}
  if (under === location.href.split("#")[0] + want) history.back(); // (hashchange opens it, as the browser's Back)
  else location.replace(want);
}
/** A child's line under the header (#sa-parent): a subagent's parent, or a team member's lead with the other members. */
export function ParentLine({ host }: { host: HTMLElement }) {
  const t = useT();
  const p = useStore(saStore, (s) => s.parent);
  useLayoutEffect(() => { host.hidden = !p; }, [host, p]);
  if (!p) return null;
  const team = saTeam(p);
  return (
    <div className="forked-line sa-parent-line" data-kind={team ? "team" : undefined}>
      <Icon name={team ? "users" : "corner-left-up"} />
      {p.gone ? <span>{t(team ? "team.parentGone" : "sa.parentGone", { name: p.name })}</span> : (
        <a className="forked-link sa-parent-link" href={`#${p.sessionId}`} onClick={(e) => goUp(e, p.sessionId)}>{t(team ? "team.parent" : "sa.parent", { name: p.name, title: p.title ? sessionTitle(p.title) : `#${p.sessionId}` })}</a>
      )}
      {p.toolset === "read-only" ? <ReadOnlyChip /> : null}
      {p.workflow ? <span className="chip wf-parent">{t("wf.parentNode", { run: p.workflow.run, node: p.workflow.node })}</span> : null}
      {team && p.peers.length ? (
        <span className="tm-peers" aria-label={t("team.peers")}>
          {p.peers.slice(0, 3).map((m: any) => <a className="chip tm-peer" key={m.id} href={`#${m.id}`} data-status={m.status} title={`${m.name} · ${t(teamStatusKey(m.status))}`}>{m.name}</a>)}
          {p.peers.length > 3 ? <span className="chip tm-peer-more">{t("team.more", { count: p.peers.length - 3 })}</span> : null}
        </span>
      ) : null}
      {/* (the open child: its header's title, as the export names its file) */}
      <MoreButton cls="sa-parent-more" title={document.getElementById("title")?.textContent || p.name} row={() => page.currentRow()} />
    </div>
  );
}
