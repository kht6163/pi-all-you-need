// The overview's body (Stage 9.9a, D464; mock d5): three groups of rows, each a name, a value with an optional small
// line under it and at most two text buttons that call the feature's own opener. Drawn from the stores the top bar's
// pills read (the session, the top bar, schedules, memory, usage, PR watch, SSH, Changes' counts) — nothing fetched
// here — but (Stage 10.4k, D501) what fills the context: web/features/ctx reads it while the body shows (watchCtx) and
// draws it (its own lazy chunk) under the context row, the session's totals under the usage row. A lazy chunk
// (./index.ts), its rules in overview.css (withCss).
// (Stage 10.8d, R104 #8) Now has a "Commands" row while a "!cmd" or the agent's background tasks run: the overview hides
// the third column that lists them (web/features/subagents Cmds), so its Open goes there (showCmds).
// (Stage 12.0a, D608; mock MKA) The todo tool's plan: the progress row is named "To-do", its small lines what is next
// and how many are handed off / back with a report, and a Map button (an icon) opens the agent map.
import { useEffect, type ReactNode } from "react";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { meterView } from "../../lib/core-models.ts";
import { progressOf, workChipOf } from "../../lib/progress.ts";
import { compactDialog, editInstructions, resetDialog } from "../ctx/flows.ts";
import { ctxPanelDrawn, drawPanel, stopCtx, watchCtx } from "../ctx/panel.ts";
import { chip as schedChip, openSchedules } from "../schedules/store.ts";
import { currentProjectId, memUi, openMemory } from "../memory/calls.ts";
import { cur as prwCur, openPrWatch, prw } from "../pr-watch/store.ts";
import { openSpendDialog } from "../spend/dialog.ts";
import { currentHost, openSshHost, sshUi } from "../ssh/model.ts";
import { openBranchPicker, pickable } from "../branch/store.ts";
import { changes, openChanges } from "../changes/store.ts";
import { progUi } from "../progress/store.ts";
import { todoCounts, todoOf } from "../progress/TodoNodes.tsx";
import { openAgentMap } from "../agent-graph/store.ts";
import { jobLineOf } from "../progress/jobs.ts";
import { jobLineWords } from "../progress/JobChips.tsx";
import { Icon } from "../../ui/controls.tsx";
import { ProgBar, progState } from "../progress/Bar.tsx";
import { page } from "../../core/page-ref.ts";
import { Slot } from "../../core/slots.ts";
import { closeAside } from "../aside/aside.ts";
import { bg } from "../background/store.ts";
import { lpCmdCount, saFolded, saSheetOpen, saStore } from "../subagents/store.ts";
import { areaChunk } from "../subagents/LpSheet.tsx";

/** (Stage 10.8d) Where the running commands are listed: a phone's sheet (#lp-sheet); else the third column #lp — the
 *  overview closes (the column shows only without the right panel), the column unfolds, its first command takes the focus. */
export function showCmds(): void {
  if (typeof matchMedia === "function" && matchMedia("(max-width: 899px)").matches) { saSheetOpen(); return; }
  closeAside();
  void areaChunk.then((m) => {
    if (saFolded()) m.saFold(false, false);
    const go = (n: number) => {
      const b = document.querySelector<HTMLElement>("#lp-cmds button");
      if (b) b.focus(); else if (n > 0) requestAnimationFrame(() => go(n - 1));
    };
    go(60);
  });
}

/** (Stage 9.9a, OV2) The work's Details: the progress popover (web/features/progress WorkChip draws it into the box
 *  below the rows while the overview shows), opened and closed from here; the focus comes back to the button. */
function workMore(b: HTMLButtonElement): void {
  if (progUi.getState().open) { progUi.setState({ open: false, opener: null }); b.focus(); return; }
  page.closeOverlays("open:menu");
  progUi.setState({ open: true, opener: b });
}
/** The box the popover is drawn into (gone with the overview: the popover closes). */
function WorkPopBox(): ReactNode {
  useEffect(() => () => { progUi.setState({ open: false, host: null, opener: null }); }, []);
  return <div id="ov-work-pop" className="ov-work-pop" ref={(el) => { if (el && progUi.getState().host !== el) progUi.setState({ host: el }); }} />;
}

/** (Stage 10.4k, D501) What fills session `sid`'s context, read while it shows (gone or another session: stopped). */
function CtxBox({ sid }: { sid: string }): ReactNode {
  useEffect(() => { void drawPanel().catch(() => {}); watchCtx(sid); return () => stopCtx(); }, [sid]);
  const C = useStore(ctxPanelDrawn, (d) => d.C);
  return C ? <C /> : null;
}
/** The session's totals (web/features/ctx Panel.tsx Usage), once its chunk came. */
function CtxUsage(): ReactNode {
  const U = useStore(ctxPanelDrawn, (d) => d.U);
  return U ? <U /> : null;
}

/** A row's button; `icon`: drawn as that icon alone, its label the button's name and title. */
type Act = { id: string; label: string; run: (b: HTMLButtonElement) => void; expanded?: boolean; icon?: string };

/** One row: its name, its value (and small lines), its buttons. `id`: the row's #ov-<id>, a button's #ov-<id>-<act>. */
function Row({ id, name, value, sub, acts }: { id: string; name: string; value: ReactNode; sub?: string | string[]; acts?: Act[] }): ReactNode {
  return (
    <div className="ov-kv" id={`ov-${id}`}>
      <span className="ov-k">{name}</span>
      <span className="ov-v">{value}{(Array.isArray(sub) ? sub : sub ? [sub] : []).map((s, i) => <small key={i}>{s}</small>)}</span>
      {acts && acts.length ? <span className="ov-acts">{acts.map((a) => (
        <button key={a.id} id={`ov-${id}-${a.id}`} type="button" className={a.icon ? "btn btn-sm ov-a ov-ai" : "btn btn-sm ov-a"} aria-expanded={a.expanded === undefined ? undefined : a.expanded}
          aria-haspopup={a.expanded === undefined ? undefined : "dialog"} aria-label={a.icon ? a.label : undefined} title={a.icon ? a.label : undefined}
          onClick={(e) => a.run(e.currentTarget)}>{a.icon ? <Icon name={a.icon} /> : a.label}</button>
      ))}</span> : null}
    </div>
  );
}

function Group({ id, head, children }: { id: string; head: string; children: ReactNode }): ReactNode {
  return <section className="ov-group" aria-labelledby={`ov-h-${id}`}><h4 id={`ov-h-${id}`} className="ov-h">{head}</h4>{children}</section>;
}

/** The PR watch row's words: "PR #7" (or "PR #7 +1"), "Off" with none. */
function prWords(t: ReturnType<typeof useT>, ws: { number: number }[]): string {
  if (!ws.length) return t("overview.off");
  return ws.length > 1 ? t("prw.chipMore", { number: ws[0]!.number, more: ws.length - 1 }) : t("prw.chip", { number: ws[0]!.number });
}

export default function OverviewBody(): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid), state = useStore(stores().session, (s) => (s.sid ? s.state : null));
  const queued = useStore(stores().session, (s) => s.queuedCount);
  const status = useStore(stores().topbar, (s) => s.status), pill = useStore(stores().topbar, (s) => s.pill);
  const sched = useStore(schedChip, (c) => c.list);
  const mem = useStore(memUi, (s) => s.chip);
  const ws = useStore(prw, (x) => x.ws);
  useStore(sshUi, (s) => s.rev);
  const changed = useStore(changes, (c) => (sid ? c.counts[sid] : undefined));
  const popOpen = useStore(progUi, (s) => s.open);
  useStore(saStore, (s) => s.shell);
  useStore(bg, (d) => d.session);
  useStore(bg, (d) => d.counts);
  const cmds = lpCmdCount();
  if (!sid) return <div className="ov"><p className="ov-none" id="ov-none">{t("overview.noSession")}</p></div>;
  const p = progressOf(state), w = workChipOf(state);
  const todo = p && p.source === "todo" ? todoOf(state) : null;
  // (Stage 12.3c, D625) with two jobs or more, the to-do line's words: "2 jobs in progress · 3 done · now <job> 1/7"
  const jobs = todo ? jobLineOf(state) : null;
  const now = jobs ? jobLineWords(t, jobs) : p ? (p.now ? t(p.nowBlocked ? "progress.blockedNow" : "progress.now", { step: p.now }) : t("progress.allDone")) : "";
  const more: Act = { id: "more", label: t("overview.more"), run: workMore, expanded: popOpen };
  const v = meterView(state ? state.usage : undefined);
  const host = currentHost();
  const prws = prwCur() ? ws : [];
  return (
    <div className="ov" id="ov">
      <Group id="now" head={t("overview.now")}>
        <Row id="doing" name={t("overview.doing")} value={t(status.key)} />
        {p ? <Row id="progress" name={t(todo ? "todo.title" : "overview.progress")} value={<>{t("progress.chip", { done: p.done, total: p.total })}<ProgBar done={p.done} total={p.total} state={progState(p)} /></>}
          sub={todo ? [now, todoCounts(todo, t).join(" · ")].filter(Boolean) : now}
          acts={todo ? [more, { id: "map", label: t("todo.openMap"), icon: "map", run: () => openAgentMap() }] : [more]} /> : null}
        {w && (w.goal || w.end) ? <Row id="goal" name={t("overview.goal")} value={w.goal ? <code>{w.goal.command}</code> : t(w.end?.event === "met" ? "progress.goalMet" : "progress.goalGaveUp")}
          sub={w.goal ? t(w.goal.checking ? "progress.goalChecking" : "progress.goalState", { tries: w.goal.tries, max: w.goal.max }) : undefined}
          acts={p ? undefined : [{ id: "more", label: t("overview.more"), run: workMore, expanded: popOpen }]} /> : null}
        {w ? <WorkPopBox /> : null}
        {cmds ? <Row id="cmds" name={t("lp.cmds")} value={t("lp.cmdCount", { count: cmds })} acts={[{ id: "open", label: t("overview.open"), run: showCmds }]} /> : null}
        <Row id="queue" name={t("overview.queue")} value={queued ? t("overview.queued", { count: queued }) : t("overview.none")} />
      </Group>
      {/* (Stage 10.0d, F26) other features' groups: the agents (web/features/subagents) */}
      <Slot name="overview" props={{}} />
      <Group id="session" head={t("overview.session")}>
        <Row id="context" name={t("overview.context")} value={v && v.pct !== null ? v.pctText : t("overview.none")} sub={v && v.level ? t(v.level === "high" ? "meter.full" : "meter.soon") : undefined}
          acts={[{ id: "compact", label: t("menu.compact"), run: () => compactDialog(sid) }, { id: "reset", label: t("overview.newContext"), run: () => resetDialog(sid) }]} />
        <CtxBox sid={sid} />
        {/* (Stage 10.2c; mock d5 "$0.42") the bar's one word (the cost, else the tokens); (10.4k) the tokens in the totals under it */}
        <Row id="cost" name={t("overview.cost")} value={v ? v.short : t("overview.none")} acts={[{ id: "limits", label: t("overview.limits"), run: () => openSpendDialog(sid) }]} />
        <CtxUsage />
        <Row id="changes" name={t("overview.changes")} value={typeof changed === "number" ? t("overview.files", { count: changed }) : t("overview.none")}
          acts={[{ id: "review", label: t("overview.review"), run: () => openChanges(sid) }]} />
        <Row id="branch" name={t("overview.branch")} value={pill ? pill.text : t("overview.none")} sub={pill ? pill.title : undefined}
          acts={pill && pickable() ? [{ id: "switch", label: t("overview.switch"), run: () => openBranchPicker() }] : undefined} />
      </Group>
      <Group id="settings" head={t("overview.settings")}>
        <Row id="memory" name={t("overview.memory")} value={mem ? t("mem.chip", { count: mem.pending }) : t("overview.none")}
          acts={[{ id: "open", label: t("overview.open"), run: () => openMemory(mem ? mem.projectId : currentProjectId()) }]} />
        <Row id="instructions" name={t("overview.instructions")} value={state && state.instructions ? t("overview.instrOwn") : t("overview.instrProject")}
          acts={[{ id: "edit", label: t("overview.edit"), run: () => { void editInstructions(sid); } }]} />
        <Row id="schedules" name={t("overview.schedules")} value={sched.length ? t("overview.scheduled", { count: sched.length }) : t("overview.schedNone")}
          acts={[{ id: "open", label: t("overview.open"), run: () => { void openSchedules(sid); } }]} />
        <Row id="where" name={t("overview.where")} value={host ? host.name : t("overview.local")}
          acts={host ? [{ id: "open", label: t("overview.open"), run: () => openSshHost(host.id) }] : undefined} />
        <Row id="prw" name={t("overview.prWatch")} value={prWords(t, prws)} acts={[{ id: "open", label: t("overview.open"), run: () => openPrWatch() }]} />
      </Group>
    </div>
  );
}
