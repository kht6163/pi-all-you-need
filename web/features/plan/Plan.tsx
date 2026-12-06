// Plan mode's chip and bar (Stage 2.5f; 5.6i, D292; React since Stage 8.6h: was public/app.d/plan.js). While plan mode
// is on in the open session (its live state's plan {on, at}), #plan-bar says so; once the agent has answered (lib
// planProposed) it offers Approve plan (plan mode off + the approval message, sent by the server) and Keep planning
// (hides the offer until the next answer, this tab only); Turn off otherwise. Once the plan is ready and the session has
// no goal, its goal row: "keep going until this check passes" and the command (first the last one a person set in this
// project), sent with the approval (POST /plan {approve, goal}); its box and typing survive the state's redraws (kept
// per session). The composer's #plan-chip turns plan mode on and off.
import { useLayoutEffect, useState, type ReactNode } from "react";
import { api } from "../../core/api.ts";
import { loggedOut, type ApiError } from "../../core/globals.ts";
import { page } from "../../core/page-ref.ts";
import { useT } from "../../core/i18n.ts";
import { stores, useStore } from "../../core/store.ts";
import { Icon, UiCheck, UiInput } from "../../ui/controls.tsx";
import { goalLastKey, rememberGoal } from "./goal.ts";
import { planGoal, planUi, setPlan } from "./store.ts";
import { requestErrorText } from "../../lib/core-errors.ts";
import { latestAnswerAt, planProposed } from "../../lib/core-pane.ts";


export function PlanChip(): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid), state = useStore(stores().session, (s) => s.state);
  const on = !!(sid && state && state.plan && state.plan.on);
  return (
    <button type="button" id="plan-chip" className={`plan-chip${on ? " on" : ""}`} aria-pressed={on} title={t("plan.chipTitle")} hidden={!sid}
      onClick={() => { if (sid) setPlan(sid, !on).catch(() => {}); }}>
      {/* (Stage 9.9c, D466, F15) the word as a toggle: on = a face and weight (plan.css) */}
      <span>{t("plan.chip")}</span>
    </button>
  );
}

/** The goal row: built once a session (its box and words kept while the bar draws again). */
function GoalRow({ sid }: { sid: string }): ReactNode {
  const t = useT();
  const [g] = useState(() => {
    if (planGoal.sid !== sid) {
      let last = "";
      try { last = localStorage.getItem(goalLastKey(page.currentProjectId() ?? "")) || ""; } catch {}
      Object.assign(planGoal, { sid, on: false, text: last.includes("[REDACTED]") ? "" : last });
    }
    return planGoal;
  });
  const [, redraw] = useState(0);
  return (
    <>
      <UiCheck uiKey="plan-goal-on" label={t("plan.goalCheck")} hint={t("plan.goalHint")} checked={g.on} onChange={(on) => { g.on = on; redraw((n) => n + 1); }} />
      <UiInput uiKey="plan-goal" value={g.text} onInput={(v) => { g.text = v; redraw((n) => n + 1); }} placeholder={t("goal.placeholder")} mono label={t("plan.goalLabel")} />
    </>
  );
}

export function PlanBar({ host }: { host: HTMLElement }): ReactNode {
  const t = useT();
  const sid = useStore(stores().session, (s) => s.sid), st = useStore(stores().session, (s) => (s.sid ? s.state : null));
  const kept = useStore(planUi, (s) => (sid ? s.kept[sid] : undefined)), approving = useStore(planUi, (s) => s.approving);
  const on = !!(st && st.plan && st.plan.on);
  useLayoutEffect(() => { host.hidden = !on; }, [host, on]);
  if (!on || !sid) return null;
  const ready = !!planProposed(st, kept);
  const goalRow = ready && !st.goal;
  const approve = async () => {
    if (planUi.getState().approving) return;
    // with the goal row's box checked, its command goes with the approval
    const goal = goalRow && planGoal.sid === sid && planGoal.on ? planGoal.text.trim() : undefined;
    if (goal === "") { page.notice(() => t("err.bad_goal")); return; }
    const pid = page.currentProjectId() ?? "";
    planUi.setState({ approving: true });
    page.clearNotice();
    try {
      const r = (await api(`/api/sessions/${sid}/plan`, { method: "POST", body: JSON.stringify({ approve: true, requestId: page.uuid(), ...(goal ? { goal } : {}) }) })) as any;
      stores().session.setState({ stick: true });
      if (r && r.goal) { rememberGoal(pid, r.goal.command); page.notice(() => t("goal.set", { command: r.goal.command }), "info"); }
    } catch (err) {
      const e = err as ApiError;
      // plan_off: it is off already (an earlier approval went through, or it was turned off elsewhere; the state shows it)
      if (e.code !== "plan_off" && !loggedOut(e)) page.notice(() => t("plan.approveFailed", { error: requestErrorText(e.code, e.message, e.params) }));
    } finally { planUi.setState({ approving: false }); }
  };
  const keep = () => {
    planUi.setState((s) => ({ kept: { ...s.kept, [sid]: latestAnswerAt(st.items) } }));
    page.notice(() => t("plan.keepHint"), "info");
    document.getElementById("text")?.focus();
  };
  return (
    <>
      <Icon name="map" />
      <span id="plan-text" className="plan-text" role="status">{t(ready ? "plan.ready" : "plan.on")}</span>
      <button type="button" id="plan-off" className="link-btn" hidden={ready} onClick={() => { setPlan(sid, false).catch(() => {}); }}>{t("plan.turnOff")}</button>
      <button type="button" id="plan-keep" className="link-btn" hidden={!ready} onClick={keep}>{t("plan.keep")}</button>
      <button type="button" id="plan-approve" className="btn btn-primary btn-sm" hidden={!ready} disabled={approving} onClick={() => void approve()}>{t("plan.approve")}</button>
      <div id="plan-goal" className="plan-goal" hidden={!goalRow}>{goalRow ? <GoalRow key={sid} sid={sid} /> : null}</div>
    </>
  );
}
