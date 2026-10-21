// Settings > Models: the card "Subagent and team member models" (Stage 3.4r, D111). The owner picks the models a
// subagent (subagent spawn) or a team member (team start) may run on besides its session's own; none picked (the
// default): they run on their session's model. GET / POST /api/settings/subagent-models (src/features/subagent-models.ts,
// data/provider.json subagentModels). The card is built here once and appended to the Models tab's column (index.html
// is not edited); the tab's own load (loadSettingsModels) never rebuilds that column, and the card is put back if it
// ever is. Loaded on the hook settingsTab (the tab selected, the browser tab back) only for the Models tab, and not
// while a change is being saved (the owner is editing: a load would put back what the server had before). A change is
// shown at once and saved one model at a time ({model, on}: two tabs never undo each other's changes), the answers
// merged as the favorites' are (mergeFavorites). Under --model / PIAYN_MODEL a banner says the list is not used now.
const { subagentModelRows, subagentModelsSummary } = window.PiaynLib;
let smlState = { list: [], max: 50, pinned: false, loaded: false }, smlPending = 0, smlSeq = 0, smlLoadSeq = 0, smlLast = null, smlMsg = null;
const smlDone = new Map();

/** The card, built and appended to Settings > Models' column the first time (null: no such column). */
function smlCard() {
  const have = $("sml-card");
  if (have && have.isConnected) return have;
  const col = document.querySelector("#st-models .pv-col");
  if (!col) return null;
  const card = el("section", "card st-card sml-card");
  card.id = "sml-card";
  card.setAttribute("aria-labelledby", "sml-h");
  const h = el("h3", "card-title");
  h.id = "sml-h";
  const hint = el("p", "field-hint");
  hint.id = "sml-hint";
  const pin = el("p", "pv-banner");
  pin.id = "sml-pin";
  pin.hidden = true;
  const sum = el("p", "sml-sum");
  sum.id = "sml-sum";
  sum.setAttribute("role", "status");
  const search = el("label", "search pv-search");
  search.id = "sml-search";
  search.hidden = true;
  const q = el("input");
  q.id = "sml-q";
  q.type = "search";
  q.autocomplete = "off";
  q.setAttribute("enterkeyhint", "search");
  search.append(icon("search"), q);
  const list = el("div", "pv-models sml-list");
  list.id = "sml-list";
  list.setAttribute("role", "group");
  list.setAttribute("aria-labelledby", "sml-h");
  const msg = el("p", "pv-meta");
  msg.id = "sml-msg";
  msg.setAttribute("role", "status");
  msg.hidden = true;
  card.append(h, hint, pin, sum, search, list, msg);
  q.addEventListener("input", () => smlRender());
  list.addEventListener("change", (e) => {
    const input = e.target;
    if (input && input.name === "sml-model") void smlToggle(input.value, input.checked);
  });
  col.append(card);
  return card;
}
/** The card's message line (a failed load or save); fn gives the text (relocalize draws it again). */
function setSmlMsg(fn, kind) {
  smlMsg = fn ? { fn, kind } : null;
  const m = $("sml-msg");
  if (!m) return;
  m.hidden = !fn;
  m.textContent = fn ? fn() : "";
  m.className = `pv-meta ${kind || ""}`.trim();
}
/** The groups of checkbox rows (subagentModelRows' view): the model lists' rows, a checkbox each. */
function smlRowNodes(v) {
  const row = (r, gone) => {
    const n = el("label", r.on ? "pv-model selected" : r.locked ? "pv-model locked" : "pv-model");
    const input = el("input");
    input.type = "checkbox";
    input.name = "sml-model";
    input.value = r.key;
    input.checked = r.on;
    input.disabled = !!r.locked;
    const txt = el("span", "pv-text");
    txt.append(el("span", "pv-name", gone ? r.key : r.name));
    if (!gone && r.sub && r.sub !== r.name) txt.append(el("span", "pv-id", r.sub));
    n.append(input, txt);
    if (gone) { const tags = el("span", "pv-tags"); tags.append(el("span", "tag warn", t("sml.gone"))); n.append(tags); }
    return n;
  };
  const box = (label, rows, gone) => {
    const g = el("div", "pv-group");
    g.setAttribute("role", "group");
    g.setAttribute("aria-label", label);
    g.append(el("div", "pv-group-h", label), ...rows.map((r) => row(r, gone)));
    return g;
  };
  const kids = v.groups.map((g) => box(g.label, g.rows, false));
  if (v.gone.length) kids.push(box(t("sml.goneGroup"), v.gone, true));
  return kids;
}
/** Draws the card from smlState and the model rows (GET /api/models, app.js modelRows); the search text and the focused row stay. */
function smlRender() {
  if (!smlCard()) return;
  const rows = modelRows || [];
  $("sml-h").textContent = t("sml.title");
  $("sml-hint").textContent = t("sml.hint");
  $("sml-pin").hidden = !smlState.pinned;
  $("sml-pin").textContent = smlState.pinned ? t("sml.pinned") : "";
  const s = subagentModelsSummary(smlState.list, rows);
  $("sml-sum").textContent = smlState.loaded ? t(s.key, s.params) : "";
  const q = $("sml-q");
  q.placeholder = t("sml.search");
  q.setAttribute("aria-label", t("sml.search"));
  $("sml-search").hidden = rows.length <= 8;
  const a = document.activeElement, focusKey = a && a.name === "sml-model" ? a.value : null;
  const query = $("sml-search").hidden ? "" : q.value;
  const v = smlState.loaded ? subagentModelRows(rows, smlState.list, query, smlState.max) : { groups: [], gone: [] }; // no rows before the list is known
  const kids = smlRowNodes(v);
  if (!kids.length) kids.push(el("p", "pv-empty", query.trim() ? t("model.no_match", { query: query.trim() }) : modelsLoading || !smlState.loaded ? "" : t("model.empty")));
  $("sml-list").replaceChildren(...kids);
  const back = focusKey && [...$("sml-list").querySelectorAll("input")].find((i) => i.value === focusKey && !i.disabled);
  if (back) back.focus();
  if (smlMsg) setSmlMsg(smlMsg.fn, smlMsg.kind);
}
/** Loads the list (and the model rows) and draws the card; nothing while a change is being saved. */
async function smlLoad() {
  if (!smlCard()) return;
  smlRender();
  if (smlPending) return;
  const seq = ++smlLoadSeq;
  try {
    // the Models tab's own load (loadModels(true), started just before this hook) when it is still under way
    const [, r] = await Promise.all([(modelsLoading || loadModels()).catch(() => null), api("/api/settings/subagent-models")]);
    if (seq !== smlLoadSeq || smlPending) return;
    smlState = {
      list: Array.isArray(r.subagentModels) ? r.subagentModels.filter((k) => typeof k === "string") : [],
      max: Number.isSafeInteger(r.max) && r.max > 0 ? r.max : 50, pinned: r.pinned === true, loaded: true,
    };
    if (smlMsg && smlMsg.kind === "error") setSmlMsg(null);
  } catch (err) {
    if (seq !== smlLoadSeq) return;
    if (err.message !== "unauthorized" || err.code) setSmlMsg(() => t("sml.failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  if (page === "settings" && settingsTab === "models") smlRender();
}
/** Allows / stops allowing one model: shown at once, then POST {model, on}; a failure puts that one row back and says so. */
async function smlToggle(key, on) {
  const flip = (v) => { smlState.list = v ? [...smlState.list.filter((k) => k !== key), key] : smlState.list.filter((k) => k !== key); };
  flip(on);
  smlPending++;
  const seq = ++smlSeq;
  smlRender();
  try {
    const r = await api("/api/settings/subagent-models", { method: "POST", body: JSON.stringify({ model: key, on }) });
    // answers can come back out of order: keep the newest-sent one, applied when the burst is over
    if (Array.isArray(r.subagentModels) && (!smlLast || seq > smlLast.seq)) smlLast = { seq, list: r.subagentModels };
    if (!smlDone.has(key) || seq > smlDone.get(key).seq) smlDone.set(key, { on, seq });
    if (smlMsg) setSmlMsg(null);
  } catch (err) {
    flip(!on);
    if (!(err.message === "unauthorized" && !err.code)) setSmlMsg(() => t("sml.saveFailed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  if (--smlPending === 0) {
    if (smlLast) smlState.list = mergeFavorites(smlLast.list, smlDone);
    smlLast = null;
    smlDone.clear();
  }
  smlRender();
}
App.on("settingsTab", (tab) => { if (tab === "models") void smlLoad(); }, 13);
App.on("relocalize", () => { if ($("sml-card")) smlRender(); }, 283);
