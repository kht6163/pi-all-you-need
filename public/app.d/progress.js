"use strict";
// ---- plan progress (Stage 5.2d, D274; src/progress.ts, src/features/progress.ts, lib.d/progress.js) ----------------
// The open session's progress (state.progress: the checklist of its newest agent message, or the progress tool's) as a
// head chip "☑ 4/10 · Now: …" (on a phone the numbers only); a click opens its popover: the steps with their marks,
// where they come from, and Hide (POST /progress {clear: true}). A list row shows "3/7"; the `sessions` event patches the
// rows' numbers in place (no list rebuild). Step names are the server's, masked and cut: text only.
// (Stage 5.6i, D292) The chip is the session's work chip: the progress and its "done when" goal (state.goal, and
// state.goalEnd once one was met or given up, until the person's next message) in one pill, "☑ 3/7 · ◎ 2/5" ("◎ Until:
// bun test" with the goal alone, ✓ met, ✗ given up); the popover has the goal's part under the steps (Change… opens the
// goal editor, Drop, or Set a goal…). Its wrapper is #goal-chip (the header's pill; app.js hides it on open / close).
const { progressOf, progressRowOf, applyProgress, workChipOf, workGoalState } = window.PiaynLib;
let progNow = null, progBusy = false, progKey = ""; // progKey: what the popover shows (it is filled again only when that changes)
let workNow = null; // (Stage 5.6i) the chip's parts: workChipOf(state)

/** The open session's state: its progress kept, the chip drawn, its own row's numbers patched. */
function progState(state) {
  progNow = progressOf(state);
  workNow = workChipOf(state);
  progPaint();
  const own = progNow ? { done: progNow.done, total: progNow.total, ...(progNow.blocked ? { blocked: progNow.blocked } : {}) } : undefined;
  const ev = { progress: { [current]: own ? [own.done, own.total, own.blocked || 0] : 0 } };
  if (!current) return;
  progHeardRows(ev); // (Stage 5.9c, D324: as a `sessions` event's numbers, onProgressActivity)
  progRows(applyProgress(knownSessions().filter((r) => r && r.id === current), ev));
}
App.on("state", progState, 42);
App.on("sessionOpen", () => { progNow = null; workNow = null; progClose(false); progPaint(); }, 42);
App.on("sessionClose", () => { progNow = null; workNow = null; progClose(false); progPaint(); }, 42);
App.on("relocalize", () => { progKey = ""; progPaint(); }, 42); // (the rows: renderSessions, relocalize 70)

/** The goal part's words on the chip: alone the goal's own chip text, beside the progress its checks; ✓ / ✗ once it ended. */
function workGoalText(w) {
  if (w.goal) return w.progress ? t("progress.goalTries", { tries: w.goal.tries, max: w.goal.max }) : t(w.goal.key, { command: w.goal.command, tries: w.goal.tries, max: w.goal.max });
  return w.progress ? "" : t(w.end.event === "met" ? "progress.goalMet" : "progress.goalGaveUp");
}
/** The goal's state in words (the chip's label, the popover's line). */
function workGoalLine(w) {
  if (w.goal) return w.goal.checking ? t("progress.goalChecking") : t("progress.goalState", { tries: w.goal.tries, max: w.goal.max });
  return t(w.end.event === "met" ? "progress.goalMetState" : "progress.goalGaveUpState", { tries: w.end.tries, max: w.end.max });
}
/** The chip: hidden without a list or a goal; its numbers, the step now (or "all done"), the goal's part, its label. */
function progPaint() {
  const chip = $("progress-chip"), p = current ? progNow : null, w = current ? workNow : null;
  $("goal-chip").hidden = !w;
  if (!w) { progClose(false); return; }
  const labels = [];
  $("progress-chip-prog").hidden = !p;
  if (p) {
    const count = t("progress.chip", { done: p.done, total: p.total });
    // (with the goal beside it, the numbers only: the step now is in the label and the popover)
    const now = p.now ? t(p.nowBlocked ? "progress.blockedNow" : "progress.now", { step: p.now }) : t("progress.allDone");
    $("progress-chip-count").textContent = count;
    $("progress-chip-now").textContent = now;
    $("progress-chip-now").hidden = !!(w.goal || w.end);
    chip.dataset.state = !p.now ? "done" : p.nowBlocked ? "blocked" : "open";
    labels.push(`${t("progress.title")}: ${count}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""} · ${now}`);
  } else delete chip.dataset.state;
  const g = workGoalState(w);
  $("progress-chip-goal").hidden = !g;
  if (g) {
    $("progress-chip-goal").dataset.goal = g;
    $("goal-chip-mark").textContent = g === "met" ? "✓" : g === "gave_up" ? "✗" : "";
    const txt = workGoalText(w);
    if ($("goal-chip-text").textContent !== txt) $("goal-chip-text").textContent = txt;
    labels.push(`${t("progress.goalHead")}${w.goal ? ` ${w.goal.command}` : ""}: ${workGoalLine(w)}`);
  }
  const label = labels.join(" · ");
  chip.title = label;
  chip.setAttribute("aria-label", label);
  const key = JSON.stringify(w);
  if (!$("progress-pop").hidden && key !== progKey) progFill();
  progKey = key;
}

/** A popover button (data-pp: its place for the focus kept across a redraw). */
function ppButton(pp, label, title, run) {
  const b = el("button", `link-btn pp-${pp}`, label);
  b.type = "button";
  b.dataset.pp = pp;
  if (title) b.title = title;
  if (progBusy) b.setAttribute("aria-disabled", "true"); // (not disabled: a disabled button would drop the focus)
  b.onclick = run;
  return b;
}
/** The popover's parts: head, where the list comes from, the steps, "+N more", Hide; then the goal's part. */
function progFill() {
  const p = progNow, w = workNow, pop = $("progress-pop");
  if (!w) return;
  const keep = document.activeElement && pop.contains(document.activeElement) ? document.activeElement.dataset.pp || "" : "";
  const parts = [];
  if (p) {
    const head = el("div", "pp-head");
    head.append(el("span", "pp-title", t("progress.title")), el("span", "pp-count", `${t("progress.chip", { done: p.done, total: p.total })}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""}`));
    const list = el("ol", "pp-steps");
    for (const s of p.steps) {
      const li = el("li", "pp-step");
      li.dataset.state = s.state;
      const mark = el("span", "pp-mark");
      mark.setAttribute("aria-hidden", "true");
      li.append(mark, el("span", "pp-state", t(`progress.state.${s.state}`)), el("span", "pp-text", s.text));
      list.append(li);
    }
    parts.push(head, el("p", "pp-src", t(p.source === "tool" ? "progress.fromTool" : "progress.fromAnswer")), list);
    if (p.total > p.steps.length) parts.push(el("p", "pp-more", t("progress.more", { count: p.total - p.steps.length })));
  }
  // Hide: the progress lists; with no list, how the last goal ended (POST /goal {clear: true})
  if (p || w.end) parts.push(ppButton("hide", t("progress.hide"), t(p ? "progress.hideTitle" : "progress.hideEndTitle"), progHide));
  // (Stage 5.6i) the goal's part: its command and state, Change… / Drop; or Set a goal…
  const goal = el("div", "pp-goal");
  goal.dataset.goal = workGoalState(w) || "none";
  goal.append(el("span", "pp-title", t("progress.goalHead")));
  if (w.goal) goal.append(el("code", "pp-goal-cmd", w.goal.command));
  goal.append(el("p", "pp-goal-state", w.goal || w.end ? workGoalLine(w) : t("progress.goalNone")));
  const acts = el("div", "pp-goal-acts");
  if (w.goal) acts.append(ppButton("goal-change", t("progress.goalChange"), "", () => workGoalEdit()), ppButton("goal-drop", t("progress.goalDrop"), "", workGoalDrop));
  else acts.append(ppButton("goal-set", t("progress.goalSet"), "", () => workGoalEdit()));
  goal.append(acts);
  parts.push(goal);
  pop.setAttribute("aria-label", t(p ? "progress.title" : "progress.goalHead"));
  pop.replaceChildren(...parts);
  if (keep) { const b = pop.querySelector(`[data-pp="${keep}"]`); if (b) b.focus({ preventScroll: true }); }
}
/** Opens the popover (a second click closes it): the other overlays close first, the focus goes to its first button. */
function progOpen() {
  const pop = $("progress-pop");
  if (!pop.hidden) { progClose(true); return; }
  if (!workNow) return;
  App.closeOverlays("open:menu");
  progFill();
  progKey = JSON.stringify(workNow);
  pop.hidden = false;
  backStack.open("progress-pop", () => progClose(false));
  $("progress-chip").setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", progOutside, true);
  const b = pop.querySelector("button");
  if (b) b.focus({ preventScroll: true });
}
function progClose(refocus) {
  const pop = $("progress-pop");
  if (pop.hidden) return;
  pop.hidden = true;
  backStack.close("progress-pop");
  $("progress-chip").setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", progOutside, true);
  if (refocus && !$("goal-chip").hidden) $("progress-chip").focus();
}
function progOutside(e) { if (!$("progress-pop").contains(e.target) && !$("progress-chip").contains(e.target)) progClose(false); }
App.overlay("progress", { close: () => progClose(false), closeOn: { login: 12, hashchange: 22, settings: 22, "open:menu": 22, "open:overlay": 22, "open:launcher": 22, "open:settings": 22 } });
$("progress-chip").onclick = progOpen;
$("progress-pop").addEventListener("keydown", (e) => { if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); progClose(true); } });
$("progress-pop").addEventListener("focusout", (e) => {
  const to = e.relatedTarget;
  if (!to || $("progress-pop").contains(to) || $("progress-chip").contains(to)) return;
  progClose(false);
});
/** Hide: the lists go (the next checklist shows again), or with no list how the last goal ended; a refusal says why; the state push redraws. */
async function progHide() {
  if (progBusy || !current) return;
  const sid = current, list = !!progNow;
  progBusy = true;
  try {
    if (list) await api(`/api/sessions/${sid}/progress`, { method: "POST", body: JSON.stringify({ clear: true }) });
    else await postGoal(sid, { clear: true });
    if (sid === current) progClose(true);
  } catch (err) {
    if (sid === current && !loggedOut(err)) notice(() => t("progress.failed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally { progBusy = false; }
}
/** Change… / Set a goal…: the goal editor (#ctx-dialog; app.d/plan.js editGoal), the popover closed first. */
function workGoalEdit() {
  if (!current) return;
  const sid = current;
  progClose(false);
  editGoal(sid);
}
/** Drop: POST /goal {clear: true} (app.d/plan.js postGoal says so); a refusal says why. */
async function workGoalDrop() {
  if (progBusy || !current) return;
  const sid = current;
  progBusy = true;
  try {
    await postGoal(sid, { clear: true });
    if (sid === current) progClose(true);
  } catch (err) {
    if (sid === current && !loggedOut(err)) notice(() => t("progress.goalFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally { progBusy = false; }
}

// ---- the list rows: "3/7" before the status mark (hook sessionRow), patched in place by the `sessions` event
/** A row's mark node for `p` (its numbers; data-state done once every step is). */
function progMark(p) {
  const m = el("span", "s-prog", t("progress.chip", { done: p.done, total: p.total }));
  if (p.done === p.total) m.dataset.state = "done";
  else if (p.blocked) m.dataset.state = "blocked";
  m.title = t("progress.row", { done: p.done, total: p.total });
  return m;
}
function progRow(s, line) {
  const p = progressRowOf(s);
  if (p) line.append(progMark(p));
}
App.on("sessionRow", progRow, 32);
/** The drawn rows of `ids` take their numbers as the rows hold them now (added, changed or removed in place). */
function progRows(ids) {
  if (!ids || !ids.size) return;
  const byId = new Map();
  for (const r of knownSessions()) if (r && !byId.has(r.id)) byId.set(r.id, r);
  for (const row of $("sessions").querySelectorAll(".s-row")) {
    if (!ids.has(row.dataset.id)) continue;
    const line = row.querySelector(".s-line"), was = line && line.querySelector(".s-prog");
    if (!line) continue;
    const p = progressRowOf(byId.get(row.dataset.id));
    if (!p) { if (was) was.remove(); continue; }
    const m = progMark(p);
    if (was) { if (was.textContent !== m.textContent || was.dataset.state !== m.dataset.state || was.title !== m.title) was.replaceWith(m); }
    else line.insertBefore(m, line.querySelector(".s-state"));
  }
}
/**
 * (Stage 5.9c, D324) Numbers the rows took from an event (a `sessions` event's progress part, or the open session's own
 * state, progState) are kept as a row patch too (app.js heardRows, as titles and tags, D243): a list the server made
 * before them and taken after (the send asks the list once its POST is answered, while the answer is on its way) gets
 * them again (replayRows) instead of taking the row's mark away until the next event. A patch only when they changed
 * (every `sessions` event carries the recent numbers; a state push comes with each streamed piece): `progHeard` per
 * source, the last numbers as text.
 */
const progHeard = { event: "", state: "" };
function progHeardRows(ev, from = "state") {
  const got = ev && ev.progress && typeof ev.progress === "object" ? JSON.stringify(ev.progress) : "";
  if (!got || got === progHeard[from]) return;
  progHeard[from] = got;
  heardRows((rows) => { applyProgress(rows, ev); });
}
function onProgressActivity(ev) {
  try {
    const data = JSON.parse(ev.data);
    progHeardRows(data, "event");
    progRows(applyProgress(knownSessions(), data));
  } catch {}
}
App.onSse("sessions", onProgressActivity, { stream: "both", order: 162 }); // (after the row status's, 10)

// ---- the progress tool's card (Stage 5.2e, D275): the list a call left ("Progress 3/7 · Now: …") or that it removed it
function progCallCard(n, item, body) {
  if (item.name !== "progress") return;
  const p = item.progress;
  const sig = `${I18N.locale()}\u0000${JSON.stringify(p || null)}`;
  let line = body.querySelector(":scope > .prog-call");
  if (line && line.__sig === sig) return;
  if (!p) { if (line) line.remove(); return; }
  if (!line) { line = el("p", "prog-call"); body.prepend(line); }
  line.__sig = sig;
  if (p.cleared) { line.textContent = t("progress.cardCleared"); delete line.dataset.state; return; }
  const now = p.now ? t(p.nowBlocked ? "progress.blockedNow" : "progress.now", { step: p.now }) : t("progress.allDone");
  line.textContent = `${t("progress.card", { done: p.done, total: p.total })}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""} · ${now}`;
  line.dataset.state = !p.now ? "done" : p.nowBlocked ? "blocked" : "open";
}
App.on("toolCard", progCallCard, 52);
