// Waiting out provider limits (Stage 3.9u, D179; pi-pocket 0.21.0 / 0.24.0). A session whose run waits for a
// provider's limit (state.limit, src/features/limits.ts) shows a waiting line under its working row: what it waits for
// and when it tries again, with Retry now (POST /api/sessions/:id/limit, once every 30 s; the run's Stop / Interrupt end
// the wait as they end the run) and, beside it, Stop (Stage 4.7l, after pi-pocket (MIT) #252 732e2e3c: the composer's
// Stop, app.js stop: POST /abort, the run and the wait end). A wait of 10 minutes or more is told once in every open tab (event: limit -> a notice;
// piayn has no notification kinds to switch). Settings > Providers gets the "Wait for a limit" card (GET / POST
// /api/limits: Off, 1, 6, 12 or 24 hours) and, under it, "Limits seen lately" (Stage 3.9u2, D188: GET /api/limits/seen,
// the last few failed responses the gate looked at and what it decided). The list row's "limited" mark is app.js's
// (lib.js rowStatus).
const { limitChoices, limitLine, limitNotice, limitSeenLine } = window.PiaynLib;
let limNow = null, limTimer = 0, limBusy = false;
/** The open session's state: its limit (with the offset of this browser's clock) kept, the line drawn, ticking. */
function limState(state) {
  const l = state && state.limit;
  limNow = l && typeof l === "object" && Number.isFinite(l.until) ? { ...l, off: Number.isFinite(l.now) ? Date.now() - l.now : 0 } : null;
  limPaint();
  // the open session's own row follows its state at once (as syncOwnRow does for busy)
  const on = !!limNow && !!(state && state.busy);
  let moved = false;
  for (const r of knownSessions()) if (r.id === current && !!r.limited !== on) { if (on) r.limited = true; else delete r.limited; moved = true; }
  if (moved) syncRowStates();
  if (limNow && !limTimer) limTimer = setInterval(limPaint, 1000);
  else if (!limNow && limTimer) { clearInterval(limTimer); limTimer = 0; }
}
App.on("state", limState, 62);
App.on("sessionClose", () => limState(null), 112);
/** The waiting line in the working row (made once per row; fillWorking leaves what it did not make alone). */
function limPaint() {
  const row = $("col").querySelector('[data-key="working"]');
  let box = $("col").querySelector(".live-limit");
  if (box && (!limNow || !row || box.parentNode !== row)) { box.remove(); box = null; }
  if (!limNow || !row) return;
  const v = limitLine(limNow, Date.now(), limNow.off);
  if (!v) return;
  if (!box) {
    box = el("div", "live-limit");
    const what = el("span", "live-limit-what"), next = el("span", "live-limit-next");
    what.setAttribute("role", "status");
    next.setAttribute("aria-hidden", "true");
    const b = el("button", "btn btn-outline live-retry");
    b.type = "button";
    b.append(icon("rotate-ccw"), el("span", "", t("limits.retry")));
    b.onclick = () => void limRetry();
    const s = el("button", "btn btn-outline live-retry live-stop");
    s.type = "button";
    s.append(icon("square"), el("span", "", t("limits.stop")));
    s.onclick = () => stop();
    box.append(icon("clock"), what, next, b, s);
    row.appendChild(box);
  }
  const [, what, next, b, s] = box.children;
  if (what.textContent !== v.what) what.textContent = v.what;
  if (next.textContent !== v.next) next.textContent = v.next;
  const label = b.lastChild;
  if (label.textContent !== t("limits.retry")) label.textContent = t("limits.retry");
  if (s.lastChild.textContent !== t("limits.stop")) s.lastChild.textContent = t("limits.stop");
  if (s.title !== t("limits.stopHint")) s.title = t("limits.stopHint");
  b.disabled = limBusy || v.probing || v.retryIn > 0;
  const title = v.retryIn > 0 ? t("limits.retryIn", { seconds: v.retryIn }) : t("limits.retryHint");
  if (b.title !== title) b.title = title;
}
/** Retry now: the run's next look sends the request at once. */
async function limRetry() {
  const id = current;
  if (!id || limBusy) return;
  limBusy = true;
  limPaint();
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(id)}/limit`, { method: "POST", body: "{}" });
    if (current === id && r && r.limit && limNow) limNow = { ...r.limit, off: Number.isFinite(r.limit.now) ? Date.now() - r.limit.now : limNow.off };
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code)) notice(() => window.PiaynLib.requestErrorText(err.code, err.message, err.params), "info");
  } finally { limBusy = false; limPaint(); }
}
/** A long wait began somewhere (event: limit): one notice in this tab. */
function onLimitEvent(ev) {
  let d;
  try { d = JSON.parse(ev.data); } catch { return; }
  if (!d || typeof d.id !== "string") return;
  const row = knownSessions().find((s) => s.id === d.id);
  const title = row ? sessionTitle(row.title) : `#${d.id}`;
  notice(() => limitNotice(d, title, Date.now()), "info");
}
App.onSse("limit", onLimitEvent, { stream: "both", order: 152 }); // a wait of 10 minutes or more (Stage 3.9u)

// ---- Settings > Providers: "Wait for a limit"
let limHours = null, limSaving = false, limMsg = null, limSeen = null;
/** How many of the observations the card shows. */
const LIM_SEEN_SHOWN = 5;
/** The card, made once at the end of the providers tab, drawn from limHours. */
function limCard() {
  const pane = $("st-providers");
  if (!pane) return null;
  let card = $("lim-card");
  if (!card) {
    card = el("section", "card pv-sub lim-card");
    card.id = "lim-card";
    card.setAttribute("aria-labelledby", "lim-h");
    const h = el("h3", "card-title", t("limits.title"));
    h.id = "lim-h";
    const hint = el("p", "field-hint lim-hint", t("limits.hint"));
    const seg = el("div", "lim-seg");
    const msg = el("p", "pv-meta lim-msg");
    msg.setAttribute("role", "status");
    msg.hidden = true;
    const seen = el("div", "lim-seen");
    const sh = el("h4", "lim-seen-h", t("limits.seenTitle"));
    sh.id = "lim-seen-h";
    const list = el("ul", "lim-seen-list");
    list.setAttribute("aria-labelledby", "lim-seen-h");
    seen.append(sh, list);
    card.append(h, hint, seg, msg, seen);
    (pane.querySelector(".pv-col") || pane).appendChild(card);
  }
  return card;
}
function limDraw() {
  const card = limCard();
  if (!card) return;
  card.querySelector("#lim-h").textContent = t("limits.title");
  card.querySelector(".lim-hint").textContent = t("limits.hint");
  const had = card.querySelector(".lim-seg").contains(document.activeElement) ? document.activeElement.dataset.value : null;
  const seg = uiSeg("lim-hours", t("limits.title"), limitChoices(), limHours, (h) => void limSave(h), limHours === null || limSaving);
  card.querySelector(".lim-seg").replaceChildren(seg);
  if (had !== null) { const b = seg.querySelector(`[data-value="${had}"]`); if (b) b.focus(); }
  const m = card.querySelector(".lim-msg");
  const txt = limMsg ? limMsg.fn() : "";
  m.hidden = !limMsg;
  m.className = `pv-meta lim-msg ${limMsg ? limMsg.kind : ""}`.trim();
  if (m.textContent !== txt) m.textContent = txt;
  limSeenDraw(card);
}
/** "Limits seen lately": the newest few (textContent only: server strings). */
function limSeenDraw(card) {
  card.querySelector("#lim-seen-h").textContent = t("limits.seenTitle");
  const list = card.querySelector(".lim-seen-list");
  const now = Date.now();
  const rows = limSeen && Array.isArray(limSeen.seen) ? limSeen.seen.slice(0, LIM_SEEN_SHOWN).map((o) => limitSeenLine(o, now, limSeen.off)).filter(Boolean) : [];
  const lines = rows.length ? rows : limSeen ? [t("limits.seenNone")] : [];
  list.replaceChildren(...lines.map((line) => el("li", rows.length ? "lim-seen-row" : "lim-seen-row lim-seen-none", line)));
}
async function limLoad() {
  if (limSaving) return;
  limDraw();
  try { const r = await api("/api/limits"); if (!limSaving && typeof r.hours === "number") limHours = r.hours; }
  catch (err) { if (!(err.message === "unauthorized" && !err.code)) limMsg = { fn: () => t("limits.error"), kind: "error" }; }
  try { const r = await api("/api/limits/seen"); if (r && Array.isArray(r.seen)) limSeen = { seen: r.seen, off: Number.isFinite(r.now) ? Date.now() - r.now : 0 }; }
  catch { /* the list stays as it was */ }
  limDraw();
}
async function limSave(hours) {
  if (limSaving || hours === limHours) return;
  const prev = limHours;
  limHours = hours; limSaving = true; limMsg = null;
  limDraw();
  try {
    const r = await api("/api/limits", { method: "POST", body: JSON.stringify({ hours }) });
    limHours = r.hours;
    limMsg = { fn: () => t("limits.saved"), kind: "ok" };
  } catch (err) {
    limHours = prev;
    if (!(err.message === "unauthorized" && !err.code)) limMsg = { fn: () => window.PiaynLib.requestErrorText(err.code, t("limits.error"), err.params), kind: "error" };
  } finally { limSaving = false; limDraw(); }
}
App.on("settingsTab", (tab) => { if (tab === "providers") void limLoad(); }, 12);
App.on("relocalize", () => { if ($("lim-card")) limDraw(); limPaint(); }, 252);
