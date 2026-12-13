// The head's work chip (Stage 5.2d, D274; 5.6i, D292; React since Stage 8.6h: was public/app.d/progress.js): the open
// session's progress (state.progress: the checklist of its newest agent message, or the progress tool's) and its "done
// when" goal (state.goal, and state.goalEnd once one was met or given up, until the person's next message) in one pill,
// "☑ 3/7 · ◎ 2/5" (on a phone the numbers only). A click opens its popover: the steps with their marks, where they come
// from, Hide (POST /progress {clear: true}; with no list, how the last goal ended: POST /goal {clear: true}), and the
// goal's part (Change… opens the goal editor, Drop, or Set a goal…). In flight its buttons are aria-disabled (the focus
// stays). Esc, a click outside, the focus leaving it, Back and the page's overlay occasions close it. Drawn into its
// wrapper #goal-chip (the header's pill, hidden without a list or a goal). Step names are the server's: text only.
// (Stage 9.9a, D464) The chip is hidden in the top bar (web/features/topbar/topbar.css): the overview's progress / goal
// row says it and its Details opens the popover, drawn into the overview's box (progUi.host, a portal) with the focus
// back on that button (progUi.opener); a click on the chip (code, the e2e) opens the overview on it.
// (Stage 12.0a, D608) The todo tool's plan: the popover lists its nodes (./TodoNodes.tsx), says where it comes from (the
// agent's to-do graph) and has Map beside Hide (the agent map, web/features/agent-graph).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { useT, t as tt } from "../../core/i18n.ts";
import { useLayer } from "../../core/layers.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon } from "../../ui/controls.tsx";
import { editGoal, postGoal } from "../plan/goal.ts";
import { progUi } from "./store.ts";
import { ProgBar, progState } from "./Bar.tsx";
import { openAside } from "../aside/aside.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { progressOf, workChipOf, workGoalState } from "../../lib/progress.ts";
import { openAgentMap } from "../agent-graph/store.ts";
import { TodoNodes, todoCounts, todoOf } from "./TodoNodes.tsx";

const errText = (e: ApiError): string => requestErrorText(e.code, e.message, e.params);

/** The goal part's words on the chip: alone the goal's own chip text, beside the progress its checks; ✓ / ✗ once it ended. */
function goalText(w: any, t: typeof tt): string {
  if (w.goal) return w.progress ? t("progress.goalTries", { tries: w.goal.tries, max: w.goal.max }) : t(w.goal.key, { command: w.goal.command, tries: w.goal.tries, max: w.goal.max });
  return w.progress ? "" : t(w.end.event === "met" ? "progress.goalMet" : "progress.goalGaveUp");
}
/** The goal's state in words (the chip's label, the popover's line). */
function goalLine(w: any, t: typeof tt): string {
  if (w.goal) return w.goal.checking ? t("progress.goalChecking") : t("progress.goalState", { tries: w.goal.tries, max: w.goal.max });
  return t(w.end.event === "met" ? "progress.goalMetState" : "progress.goalGaveUpState", { tries: w.end.tries, max: w.end.max });
}

function Pop({ p, w, busy, run, close, state }: { p: any; w: any; busy: boolean; run: (f: () => Promise<void>) => void; close: (refocus: boolean) => void; state: unknown }): ReactNode {
  const t = useT();
  const sid = stores().session.getState().sid;
  const m = p && p.source === "todo" ? todoOf(state) : null;
  const btn = (pp: string, label: string, title: string, onClick: () => void) => (
    <button key={pp} type="button" className={`link-btn pp-${pp}`} data-pp={pp} title={title || undefined} aria-disabled={busy ? "true" : undefined} onClick={onClick}>{label}</button>
  );
  /** Hide: the lists go (the next checklist shows again), or with no list how the last goal ended. */
  const hide = () => run(async () => {
    if (!sid) return;
    try {
      if (p) await api(`/api/sessions/${sid}/progress`, { method: "POST", body: JSON.stringify({ clear: true }) });
      else await postGoal(sid, { clear: true });
      if (sid === stores().session.getState().sid) close(true);
    } catch (err) {
      const e = err as ApiError;
      if (sid === stores().session.getState().sid && !loggedOut(e)) page.notice(() => tt("progress.failed", { error: errText(e) }));
    }
  });
  const drop = () => run(async () => {
    if (!sid) return;
    try {
      await postGoal(sid, { clear: true });
      if (sid === stores().session.getState().sid) close(true);
    } catch (err) {
      const e = err as ApiError;
      if (sid === stores().session.getState().sid && !loggedOut(e)) page.notice(() => tt("progress.goalFailed", { error: errText(e) }));
    }
  });
  const edit = () => { if (!sid) return; close(false); void editGoal(sid); };
  const g = workGoalState(w);
  return (
    <>
      {p ? (
        <>
          <div className="pp-head">
            <span className="pp-title">{t(p.source === "todo" ? "todo.title" : "progress.title")}</span>
            <span className="pp-count">{m ? [t("progress.chip", { done: p.done, total: p.total }), ...todoCounts(m, t, p.blocked)].join(" · ") : `${t("progress.chip", { done: p.done, total: p.total })}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""}`}</span>
          </div>
          <p className="pp-src">{t(p.source === "todo" ? "todo.src" : p.source === "tool" ? "progress.fromTool" : "progress.fromAnswer")}</p>
          {m ? <TodoNodes m={m} /> : <ol className="pp-steps">
            {p.steps.map((s: any, i: number) => (
              <li key={i} className="pp-step" data-state={s.state}>
                <span className="pp-mark" aria-hidden="true" /><span className="pp-state">{t(`progress.state.${s.state}`)}</span><span className="pp-text">{s.text}</span>
              </li>
            ))}
          </ol>}
          {!m && p.total > p.steps.length ? <p className="pp-more">{t("progress.more", { count: p.total - p.steps.length })}</p> : null}
        </>
      ) : null}
      {m ? (
        <div className="pp-acts">
          {btn("hide", t("progress.hide"), t("progress.hideTitle"), hide)}
          {/* (the focus back on Details first: the map gives it back there) */}
          {btn("map", t("todo.openMap"), t("ag.openTitle"), () => { close(true); openAgentMap(); })}
        </div>
      ) : p || w.end ? btn("hide", t("progress.hide"), t(p ? "progress.hideTitle" : "progress.hideEndTitle"), hide) : null}
      <div className="pp-goal" data-goal={g || "none"}>
        <span className="pp-title">{t("progress.goalHead")}</span>
        {w.goal ? <code className="pp-goal-cmd">{w.goal.command}</code> : null}
        <p className="pp-goal-state">{w.goal || w.end ? goalLine(w, t) : t("progress.goalNone")}</p>
        <div className="pp-goal-acts">
          {w.goal ? [btn("goal-change", t("progress.goalChange"), "", edit), btn("goal-drop", t("progress.goalDrop"), "", drop)] : btn("goal-set", t("progress.goalSet"), "", edit)}
        </div>
      </div>
    </>
  );
}

export function WorkChip({ host }: { host: HTMLElement }): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid), state = useStore(stores().session, (s) => s.state);
  const open = useStore(progUi, (s) => s.open), into = useStore(progUi, (s) => s.host);
  const [busy, setBusy] = useState(false);
  const chip = useRef<HTMLButtonElement>(null), pop = useRef<HTMLDivElement>(null);
  const p = sid ? progressOf(state) : null, w = sid ? workChipOf(state) : null;
  useLayoutEffect(() => { host.hidden = !w; }, [host, !w]);
  const close = (refocus: boolean) => {
    if (!progUi.getState().open) return;
    const by = progUi.getState().opener;
    progUi.setState({ open: false, opener: null });
    if (!refocus) return;
    if (by?.isConnected) by.focus(); else if (!host.hidden) chip.current?.focus();
  };
  if (open && !w) queueMicrotask(() => progUi.setState({ open: false }));
  useLayer(open && !!w, "progress-pop", () => close(false));
  // a click outside closes it; the focus goes to its first button when it opens
  useEffect(() => {
    if (!open) return;
    pop.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    const outside = (e: PointerEvent) => { const n = e.target as Node; if (!pop.current?.contains(n) && !chip.current?.contains(n) && !progUi.getState().opener?.contains(n)) close(false); };
    addEventListener("pointerdown", outside, true);
    return () => removeEventListener("pointerdown", outside, true);
  }, [open, into]);
  const run = (f: () => Promise<void>) => { if (busy) return; setBusy(true); void f().finally(() => setBusy(false)); };
  const labels: string[] = [];
  let count = "", now = "", g: string | null = null;
  if (w && p) {
    count = t("progress.chip", { done: p.done, total: p.total });
    now = p.now ? t(p.nowBlocked ? "progress.blockedNow" : "progress.now", { step: p.now }) : t("progress.allDone");
    labels.push(`${t(p.source === "todo" ? "todo.title" : "progress.title")}: ${count}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""} · ${now}`);
  }
  if (w) {
    g = workGoalState(w);
    if (g) labels.push(`${t("progress.goalHead")}${w.goal ? ` ${w.goal.command}` : ""}: ${goalLine(w, t)}`);
  }
  const label = labels.join(" · ");
  const box = (
    <div ref={pop} id="progress-pop" className="menu progress-pop" role="dialog" hidden={!(open && w)} aria-label={w ? t(p ? (p.source === "todo" ? "todo.title" : "progress.title") : "progress.goalHead") : undefined}
      onKeyDown={(e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(true); } }}
      onBlur={(e) => { const to = e.relatedTarget as Node | null; if (!to || pop.current?.contains(to) || chip.current?.contains(to) || progUi.getState().opener?.contains(to)) return; close(false); }}>
      {open && w ? <Pop p={p} w={w} busy={busy} run={run} close={close} state={state} /> : null}
    </div>
  );
  return (
    <>
      <button ref={chip} id="progress-chip" className="pill progress-chip" type="button" aria-haspopup="dialog" aria-expanded={open && !!w} aria-controls="progress-pop"
        data-state={w && p ? progState(p) : undefined} title={label} aria-label={label}
        onClick={() => { if (open) { close(true); return; } if (!w) return; page.closeOverlays("open:menu"); openAside("overview"); progUi.setState({ open: true }); }}>
        <span id="progress-chip-prog" className="progress-chip-prog" hidden={!(w && p)}>
          <ProgBar done={w && p ? p.done : 0} total={w && p ? p.total : 0} state={w && p ? progState(p) : undefined} /><span id="progress-chip-count" className="progress-chip-count">{count}</span>
          <span id="progress-chip-now" className="progress-chip-now" hidden={!!(w && (w.goal || w.end))}>{now}</span>
        </span>
        <span id="progress-chip-goal" className="progress-chip-goal" hidden={!g} data-goal={g || undefined}>
          <Icon name="target" /><span id="goal-chip-mark" className="goal-chip-mark" aria-hidden="true">{g === "met" ? "✓" : g === "gave_up" ? "✗" : ""}</span>
          <span id="goal-chip-text" className="goal-chip-text">{w && g ? goalText(w, t) : ""}</span>
        </span>
      </button>
      {into ? createPortal(box, into) : box}
    </>
  );
}
