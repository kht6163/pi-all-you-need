// ---- plan mode (Stage 2.5f; POST /api/sessions/:id/plan {on} | {approve}, src/plan.ts). The state's plan {on, at}
// (absent: off) comes with /state and the SSE state; the list row has plan: true. While it is on, #plan-bar says so;
// once the agent has answered (lib.js planProposed) it offers Approve plan (plan mode off + the approval message, sent
// by the server) and Keep planning (hides the offer until the next answer: planKept, this tab only). #plan-chip, the
// session ⋯ menu and /plan [on|off] turn it on and off.
/** Whether plan mode is on in session `sid`: the open session's state, else its list row. */
function planOn(sid) {
  if (sid === current && lastState) return !!(lastState.plan && lastState.plan.on);
  const row = knownSessions().find((s) => s.id === sid);
  return !!(row && row.plan);
}
/** Turn plan mode on or off; a notice says how it went (throws the request's error after showing it). */
async function setPlan(sid, on) {
  let r;
  try { r = await api(`/api/sessions/${sid}/plan`, { method: "POST", body: JSON.stringify({ on }) }); }
  catch (err) {
    if (!loggedOut(err)) notice(() => t("plan.failed", { error: requestErrorText(err.code, err.message, err.params) }));
    throw err;
  }
  // the answer's plan until the stream's state brings it (the server's time: answers are compared with it)
  if (sid === current && lastState) { const { plan: _p, ...rest } = lastState; lastState = r.plan ? { ...rest, plan: r.plan } : rest; syncPlan(); } // (a new object: store-backed, Stage 8.6a)
  notice(() => t(on ? "plan.turnedOn" : "plan.turnedOff"), "info");
  refreshSessions().catch(() => {});
}
App.on("sessionMenu", (menu, s) => menu.item({ act: "plan", icon: "list-checks", text: t(planOn(s.id) ? "menu.planOff" : "menu.planOn"), run: (s) => setPlan(s.id, !planOn(s.id)).catch(() => {}) }), 90);
/** The plan chip and bar for the open session's state. */
function syncPlan() {
  const st = current ? lastState : null, on = !!(st && st.plan && st.plan.on);
  const chip = $("plan-chip");
  chip.hidden = !current;
  chip.classList.toggle("on", on);
  chip.setAttribute("aria-pressed", String(on));
  const bar = $("plan-bar");
  bar.hidden = !on;
  if (!on) return;
  const ready = planProposed(st, planKept.get(current));
  const txt = t(ready ? "plan.ready" : "plan.on");
  if ($("plan-text").textContent !== txt) $("plan-text").textContent = txt;
  $("plan-approve").hidden = !ready;
  $("plan-approve").disabled = planApproving;
  $("plan-keep").hidden = !ready;
  $("plan-off").hidden = ready;
  planGoalRow(st, ready);
}
/**
 * (Stage 5.6i, D292) The plan bar's goal row, once the plan is ready and the session has no goal: "keep going until this
 * check passes" and the command (first the last one a person set in this project, rememberGoal), sent with the approval
 * (POST /plan {approve, goal}). Built once a session and language: typing and the box survive the state's redraws.
 */
let planGoal = { sid: null, lang: "", on: false, text: "" };
function planGoalRow(st, ready) {
  const row = $("plan-goal"), show = ready && !st.goal;
  row.hidden = !show;
  if (!show) return;
  const lang = I18N.locale();
  if (planGoal.sid === current && planGoal.lang === lang) return;
  if (planGoal.sid !== current) {
    let last = "";
    try { last = localStorage.getItem(goalLastKey(currentProjectId())) || ""; } catch {}
    planGoal = { sid: current, lang, on: false, text: last.includes("[REDACTED]") ? "" : last };
  } else planGoal.lang = lang;
  row.replaceChildren(
    uiCheck("plan-goal-on", t("plan.goalCheck"), t("plan.goalHint"), planGoal.on, (on) => { planGoal.on = on; }),
    uiInput({ key: "plan-goal", value: planGoal.text, oninput: (v) => { planGoal.text = v; }, placeholder: t("goal.placeholder"), mono: true, label: t("plan.goalLabel") }),
  );
}
$("plan-chip").onclick = () => { if (current) setPlan(current, !planOn(current)).catch(() => {}); };
$("plan-off").onclick = () => { if (current) setPlan(current, false).catch(() => {}); };
$("plan-keep").onclick = () => {
  if (!current || !lastState) return;
  planKept.set(current, latestAnswerAt(lastState.items));
  syncPlan();
  notice(() => t("plan.keepHint"), "info");
  text.focus();
};
$("plan-approve").onclick = async () => {
  const sid = current;
  if (!sid || planApproving) return;
  // (Stage 5.6i) with the goal row's box checked, its command goes with the approval
  const goal = !$("plan-goal").hidden && planGoal.sid === sid && planGoal.on ? planGoal.text.trim() : undefined;
  if (goal === "") { notice(() => t("err.bad_goal")); return; }
  const pid = currentProjectId();
  planApproving = true;
  syncPlan();
  clearNotice();
  try {
    const r = await api(`/api/sessions/${sid}/plan`, { method: "POST", body: JSON.stringify({ approve: true, requestId: uuid(), ...(goal ? { goal } : {}) }) });
    stick = true;
    if (r && r.goal) { rememberGoal(pid, r.goal.command); notice(() => t("goal.set", { command: r.goal.command }), "info"); }
  } catch (err) {
    // plan_off: it is off already (an earlier approval went through, or it was turned off elsewhere; the state shows it)
    if (err.code === "plan_off") return;
    if (!loggedOut(err)) notice(() => t("plan.approveFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally { planApproving = false; syncPlan(); }
};

// ---- "done when" goals (Stage 2.5j; POST /api/sessions/:id/goal {command} | {clear}, src/goals.ts). The state's goal
// {command, tries, max, at, checking?} (absent: none) comes with /state and the SSE state; the list row has goal: true.
// After each of the agent's answers the server runs the command; the transcript's goal notes say how it went. The
// header's work chip shows it (Stage 5.6i, D292: app.d/progress.js, with the plan progress; the wrapper #goal-chip, and
// state.goalEnd once it was met or given up) and its popover opens the editor (#ctx-dialog: empty drops it), as do the
// session ⋯ menu and /until [command]. Stop drops it (server).
App.on("sessionOpen", () => { $("goal-chip").hidden = true; }, 180);
App.on("sessionClose", () => { $("goal-chip").hidden = true; }, 140);
/** (Stage 5.6i) Where the last goal a person set in project `pid` is kept (the plan bar offers it): localStorage. */
const goalLastKey = (pid) => `piayn.goalLast.${pid}`;
/** Keep `command` (the server's display-masked one) as project `pid`'s last goal; not one with [REDACTED] parts. */
function rememberGoal(pid, command) {
  if (!pid || typeof command !== "string" || !command || command.includes("[REDACTED]")) return;
  try { localStorage.setItem(goalLastKey(pid), command); } catch {}
}
/** Set (`{command}`) or drop (`{clear: true}`) session `sid`'s goal; a notice says so. Throws the request's error. */
async function postGoal(sid, body) {
  const r = await api(`/api/sessions/${sid}/goal`, { method: "POST", body: JSON.stringify(body) });
  if (r.goal) rememberGoal(r.session && r.session.projectId, r.goal.command);
  // the answer's goal until the stream's state brings it (a clear drops how the last one ended too)
  if (sid === current && lastState) { const { goal: _g, goalEnd: _e, ...rest } = lastState; lastState = r.goal ? { ...rest, goal: r.goal } : rest; progState(lastState); }
  if (body.clear) { if (r.changed) notice(() => t("goal.dropped"), "info"); }
  else notice(() => t("goal.set", { command: r.goal ? r.goal.command : "" }), "info");
  refreshSessions().catch(() => {});
  return r;
}
/**
 * The goal editor: the session's command (the open one's from its state, another's fetched first: GET /state), empty
 * drops it. The command comes display-masked: sent back unchanged it is not posted (the server would keep the stored
 * one anyway; an edit that keeps [REDACTED] parts is refused, goal_masked).
 */
async function editGoal(id) {
  let g = null;
  if (id === current && lastState) g = lastState.goal || null;
  else {
    try { g = (await api(`/api/sessions/${id}/state`)).goal || null; }
    catch (err) { if (!loggedOut(err)) notice(() => t("ctx.loadFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  }
  const name = sessionName(id);
  openCtxDialog({
    title: () => t("goal.title", { title: name }),
    lead: () => [["", t("goal.lead")], ["cf-note", t(g ? "goal.leadDrop" : "goal.leadStop")]],
    label: () => t("goal.label"),
    placeholder: () => t("goal.placeholder"),
    ok: () => t("goal.save"),
    max: GOAL_MAX, text: g ? g.command : "",
    submit: async (text) => {
      if (!text.trim() && !g) return () => t("err.bad_goal");
      if (g && text.trim() === g.command) return; // unchanged
      try { await postGoal(id, text.trim() ? { command: text } : { clear: true }); } catch (err) { return cxFailed(err); }
    },
  });
}
App.on("sessionMenu", (menu) => menu.item({ act: "goal", icon: "target", label: "menu.goal", run: (s) => editGoal(s.id) }), 100);
const GOAL_MAX = 2000; // goals.ts MAX_GOAL_COMMAND
