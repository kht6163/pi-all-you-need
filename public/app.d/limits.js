// Waiting out provider limits (Stage 3.9u, D179; pi-pocket 0.21.0 / 0.24.0). A session whose run waits for a
// provider's limit (state.limit, src/features/limits.ts) shows a waiting line under its working row: what it waits for
// and when it tries again, with Retry now (POST /api/sessions/:id/limit, once every 30 s; the run's Stop / Interrupt end
// the wait as they end the run) and, beside it, Stop (Stage 4.7l, after pi-pocket (MIT) #252 732e2e3c: the composer's
// Stop, app.js stop: POST /abort, the run and the wait end). A wait of 10 minutes or more is told once in every open tab (event: limit -> a notice;
// piayn has no notification kinds to switch). Settings > Providers gets the "Wait for a limit" card (GET / POST
// /api/limits: Off, 1, 6, 12 or 24 hours) and, under it, "Limits seen lately" (Stage 3.9u2, D188: GET /api/limits/seen,
// the last few failed responses the gate looked at and what it decided). The list row's "limited" mark is app.js's
// (lib.js rowStatus).
const { limitChoices, limitSeenLine } = window.PiaynLib;
// (Stage 8.6h) the chat's side (the waiting line in the working row, the row's mark, the long wait's notice: state 62,
// sessionClose 112, SSE limit 152) is web/features/limits.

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
  catch (err) { if (!loggedOut(err)) limMsg = { fn: () => t("limits.error"), kind: "error" }; }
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
    if (!loggedOut(err)) limMsg = { fn: () => window.PiaynLib.requestErrorText(err.code, t("limits.error"), err.params), kind: "error" };
  } finally { limSaving = false; limDraw(); }
}
App.on("settingsTab", (tab) => { if (tab === "providers") void limLoad(); }, 12);
App.on("relocalize", () => { if ($("lim-card")) limDraw(); }, 252);
