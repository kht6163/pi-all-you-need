"use strict";
// ---- plan progress (Stage 5.2d, D274; src/progress.ts, src/features/progress.ts, lib.d/progress.js) ----------------
// The open session's progress (state.progress: the checklist of its newest agent message, or the progress tool's) as a
// head chip "☑ 4/10 · Now: …" (on a phone the numbers only); a click opens its popover: the steps with their marks,
// where they come from, and Hide (POST /progress {clear: true}). A list row shows "3/7"; the `sessions` event patches the
// rows' numbers in place (no list rebuild). Step names are the server's, masked and cut: text only.
const { progressOf, progressRowOf, applyProgress } = window.PiaynLib;
let progNow = null, progBusy = false, progKey = ""; // progKey: what the popover shows (it is filled again only when that changes)

/** The open session's state: its progress kept, the chip drawn, its own row's numbers patched. */
function progState(state) {
  progNow = progressOf(state);
  progPaint();
  const own = progNow ? { done: progNow.done, total: progNow.total, ...(progNow.blocked ? { blocked: progNow.blocked } : {}) } : undefined;
  const ev = { progress: { [current]: own ? [own.done, own.total, own.blocked || 0] : 0 } };
  if (current) progRows(applyProgress(knownSessions().filter((r) => r && r.id === current), ev));
}
App.on("state", progState, 42);
App.on("sessionOpen", () => { progNow = null; progClose(false); progPaint(); }, 42);
App.on("sessionClose", () => { progNow = null; progClose(false); progPaint(); }, 42);
App.on("relocalize", () => { progKey = ""; progPaint(); }, 42); // (the rows: renderSessions, relocalize 70)

/** The chip: hidden without a list; its numbers, the step now (or "all done"), its label. */
function progPaint() {
  const chip = $("progress-chip"), p = current ? progNow : null;
  chip.hidden = !p;
  if (!p) { progClose(false); return; }
  const count = t("progress.chip", { done: p.done, total: p.total });
  const now = p.now ? t(p.nowBlocked ? "progress.blockedNow" : "progress.now", { step: p.now }) : t("progress.allDone");
  $("progress-chip-count").textContent = count;
  $("progress-chip-now").textContent = now;
  chip.dataset.state = !p.now ? "done" : p.nowBlocked ? "blocked" : "open";
  const label = `${t("progress.title")}: ${count}${p.blocked ? ` · ${t("progress.blocked", { count: p.blocked })}` : ""} · ${now}`;
  chip.title = label;
  chip.setAttribute("aria-label", label);
  const key = JSON.stringify(p);
  if (!$("progress-pop").hidden && key !== progKey) progFill();
  progKey = key;
}

/** The popover's parts: head, where the list comes from, the steps, "+N more", Hide. */
function progFill() {
  const p = progNow, pop = $("progress-pop");
  if (!p) return;
  const keep = document.activeElement && pop.contains(document.activeElement) ? document.activeElement.dataset.pp || "" : "";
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
  const parts = [head, el("p", "pp-src", t(p.source === "tool" ? "progress.fromTool" : "progress.fromAnswer")), list];
  if (p.total > p.steps.length) parts.push(el("p", "pp-more", t("progress.more", { count: p.total - p.steps.length })));
  const hide = el("button", "link-btn pp-hide", t("progress.hide"));
  hide.type = "button";
  hide.dataset.pp = "hide";
  hide.title = t("progress.hideTitle");
  if (progBusy) hide.setAttribute("aria-disabled", "true"); // (not disabled: a disabled button would drop the focus)
  hide.onclick = progHide;
  parts.push(hide);
  pop.setAttribute("aria-label", t("progress.title"));
  pop.replaceChildren(...parts);
  if (keep) { const b = pop.querySelector(`[data-pp="${keep}"]`); if (b) b.focus({ preventScroll: true }); }
}
/** Opens the popover (a second click closes it): the other overlays close first, the focus goes to Hide. */
function progOpen() {
  const pop = $("progress-pop");
  if (!pop.hidden) { progClose(true); return; }
  if (!progNow) return;
  App.closeOverlays("open:menu");
  progFill();
  progKey = JSON.stringify(progNow);
  pop.hidden = false;
  backStack.open("progress-pop", () => progClose(false));
  $("progress-chip").setAttribute("aria-expanded", "true");
  addEventListener("pointerdown", progOutside, true);
  const b = pop.querySelector(".pp-hide");
  if (b) b.focus({ preventScroll: true });
}
function progClose(refocus) {
  const pop = $("progress-pop");
  if (pop.hidden) return;
  pop.hidden = true;
  backStack.close("progress-pop");
  $("progress-chip").setAttribute("aria-expanded", "false");
  removeEventListener("pointerdown", progOutside, true);
  if (refocus && !$("progress-chip").hidden) $("progress-chip").focus();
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
/** Hide: the lists go (the next checklist shows again); a refusal says why; the state push redraws. */
async function progHide() {
  if (progBusy || !current) return;
  const sid = current;
  progBusy = true;
  try {
    await api(`/api/sessions/${sid}/progress`, { method: "POST", body: JSON.stringify({ clear: true }) });
    if (sid === current) progClose(true);
  } catch (err) {
    if (sid === current) notice(() => t("progress.failed", { error: requestErrorText(err.code, err.message, err.params) }));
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
App.onSse("sessions", (ev) => { try { progRows(applyProgress(knownSessions(), JSON.parse(ev.data))); } catch {} }, { stream: "both", order: 162 }); // (after the row status's, 10)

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
