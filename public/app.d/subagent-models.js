// Settings > Subagents & team (Stage 3.8k, D153; until then the card "Subagent and team member models" at the bottom of
// Settings > Models, Stage 3.4r, D111). The owner picks the models a subagent (subagent spawn) or a team member (team
// start) may run on besides its session's own; none picked (the default): they run on their session's model. GET / POST
// /api/settings/subagent-models (src/features/subagent-models.ts, data/provider.json subagentModels). The tab's markup is
// index.html's (#st-agent-models, the tab #st-tab-agent-models after Models with its badge #sml-badge, and the Models
// tab's link #sml-link); this fills it. The allowed models are chips (x removes one); the add card's checkbox rows show
// only while searching or after "Show all models". The tab loads the list and the model rows; every other tab (hook
// settingsTab) loads the list alone, for the badge and the Models tab's link — never while a change is being saved (a
// load would put back what the server had before). A change is shown at once and saved one model at a time ({model, on}:
// two tabs never undo each other's changes), the answers merged as the favorites' are (mergeFavorites). Under --model /
// PIAYN_MODEL a banner says the list is not used now.
const { subagentModelRows, subagentModelChips, subagentChipFocus } = window.PiaynLib;
let smlState = { list: [], max: 50, pinned: false, loaded: false }, smlPending = 0, smlSeq = 0, smlLoadSeq = 0, smlLast = null, smlMsg = null;
let smlShowAll = false, smlFocusAt = null; // the whole list shown (this page view); where the focus goes once a chip is removed
const smlDone = new Map();

/** The tab's message line (a failed load or save); fn gives the text (relocalize draws it again). Written only when it changes. */
function setSmlMsg(fn, kind) {
  smlMsg = fn ? { fn, kind } : null;
  const m = $("sml-msg");
  if (!m) return;
  const txt = fn ? fn() : "", cls = `pv-meta ${kind || ""}`.trim();
  m.hidden = !fn;
  if (m.textContent !== txt) m.textContent = txt;
  if (m.className !== cls) m.className = cls;
}
/** The add card's groups of checkbox rows (subagentModelRows' groups): name, key, "Allowed" on the checked ones. */
function smlRowNodes(v) {
  const row = (r) => {
    const n = el("label", r.on ? "pv-model selected" : r.locked ? "pv-model locked" : "pv-model");
    const input = el("input");
    input.type = "checkbox";
    input.name = "sml-model";
    input.value = r.key;
    input.checked = r.on;
    input.disabled = !!r.locked;
    const txt = el("span", "pv-text");
    txt.append(el("span", "pv-name", r.name));
    if (r.sub && r.sub !== r.name) txt.append(el("span", "pv-id", r.sub));
    n.append(input, txt);
    if (r.on) { const tags = el("span", "pv-tags"); tags.append(el("span", "tag", t("sml.allowedTag"))); n.append(tags); }
    return n;
  };
  return v.groups.map((g) => {
    const box = el("div", "pv-group");
    box.setAttribute("role", "group");
    box.setAttribute("aria-label", g.label);
    box.append(el("div", "pv-group-h", g.label), ...g.rows.map(row));
    return box;
  });
}
/** The allowed models' chips (subagentModelChips): name and provider (a gone one: struck, "Not available now"), x removes. */
function smlChipNodes(chips) {
  return chips.map((c) => {
    const li = el("li", c.gone ? "sml-chip gone" : "sml-chip");
    const txt = el("span", "sml-chip-t");
    txt.append(el("span", "sml-chip-name", c.name), el("span", "sml-chip-sub", c.gone ? t("sml.gone") : c.provider));
    const x = el("button", "sml-x");
    x.type = "button";
    x.dataset.key = c.key;
    const label = t("sml.remove", { name: c.gone ? c.key : `${c.name} (${c.provider})` });
    x.setAttribute("aria-label", label);
    x.title = label;
    x.append(icon("x"));
    li.append(txt, x);
    return li;
  });
}
/** Draws the badge, the Models tab's link and the tab from smlState and the model rows (app.js modelRows); the search text and the focus stay. */
function smlRender() {
  if (!$("st-agent-models")) return;
  const rows = modelRows || [], loaded = smlState.loaded;
  const c = subagentModelChips(rows, smlState.list, smlState.max);
  // the tab's badge (a dot on a phone's icon tab), the number in words for the tab's description, the Models tab's link
  const n = loaded ? c.count : 0, badge = $("sml-badge");
  badge.hidden = !n;
  if (badge.textContent !== (n ? String(n) : "")) badge.textContent = n ? String(n) : "";
  const sr = n ? t("sml.badge", { count: n }) : "";
  if ($("sml-badge-sr").textContent !== sr) $("sml-badge-sr").textContent = sr;
  $("sml-link-t").textContent = loaded ? t("sml.movedCount", { count: c.count }) : t("sml.moved");
  $("sml-pin").hidden = !smlState.pinned;
  $("sml-pin").textContent = smlState.pinned ? t("sml.pinned") : "";
  // the allowed models: a counter, the chips (or none), what removing does
  $("sml-count").textContent = loaded ? `${c.count} / ${smlState.max}` : "";
  $("sml-empty").hidden = !loaded || c.count > 0;
  $("sml-empty").textContent = t("sml.none");
  $("sml-hint").hidden = !c.count;
  const a = document.activeElement, chipsBox = $("sml-chips");
  const focusX = a && chipsBox.contains(a) && a.dataset.key ? a.dataset.key : null;
  chipsBox.replaceChildren(...(loaded ? smlChipNodes(c.chips) : []));
  chipsBox.hidden = !chipsBox.childElementCount;
  const xs = [...chipsBox.querySelectorAll(".sml-x")];
  if (smlFocusAt !== null) {
    const to = smlFocusAt >= 0 && xs[Math.min(smlFocusAt, xs.length - 1)] || $("sml-q");
    smlFocusAt = null;
    to.focus();
  } else if (focusX) { const back = xs.find((x) => x.dataset.key === focusX); if (back) back.focus(); }
  // the add card: the rows only while searching or after "Show all models"
  const q = $("sml-q"), query = q.value.trim(), shown = loaded && (smlShowAll || !!query);
  const all = $("sml-all");
  all.setAttribute("aria-expanded", String(smlShowAll));
  $("sml-all-t").textContent = smlShowAll ? t("sml.hideAll") : t("sml.showAll", { count: rows.length });
  all.hidden = !rows.length && !smlShowAll;
  const list = $("sml-list");
  list.hidden = !shown;
  if (!shown) { list.replaceChildren(); if (smlMsg) setSmlMsg(smlMsg.fn, smlMsg.kind); return; }
  const focusKey = a && a.name === "sml-model" ? a.value : null;
  const kids = smlRowNodes(subagentModelRows(rows, smlState.list, query, smlState.max));
  if (!kids.length) kids.push(el("p", "pv-empty", query ? t("model.no_match", { query }) : modelsLoading ? "" : t("model.empty")));
  list.replaceChildren(...kids);
  const back = focusKey && [...list.querySelectorAll("input")].find((i) => i.value === focusKey && !i.disabled);
  if (back) back.focus();
  if (smlMsg) setSmlMsg(smlMsg.fn, smlMsg.kind);
}
/** Loads the list (and, for the tab itself, the model rows) and draws; nothing while a change is being saved. */
async function smlLoad(withModels) {
  if (!$("st-agent-models")) return;
  smlRender();
  if (smlPending) return;
  const seq = ++smlLoadSeq;
  try {
    // the Models tab's own load (loadModels(true)) when it is still under way, else the model list's cache
    const [, r] = await Promise.all([withModels ? (modelsLoading || loadModels()).catch(() => null) : null, api("/api/settings/subagent-models")]);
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
  smlRender();
}
/** Allows / stops allowing one model: shown at once, then POST {model, on}; a failure puts that one back and says so. */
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
$("sml-chips").addEventListener("click", (e) => {
  const x = e.target.closest(".sml-x");
  if (!x) return;
  const xs = [...$("sml-chips").querySelectorAll(".sml-x")];
  smlFocusAt = subagentChipFocus(xs.indexOf(x), xs.length); // the next chip, else the one before, else the search
  void smlToggle(x.dataset.key, false);
});
$("sml-list").addEventListener("change", (e) => {
  const input = e.target;
  if (input && input.name === "sml-model") void smlToggle(input.value, input.checked);
});
$("sml-q").addEventListener("input", () => smlRender());
$("sml-q").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && $("sml-q").value) { e.preventDefault(); e.stopPropagation(); $("sml-q").value = ""; smlRender(); }
});
$("sml-all").addEventListener("click", () => { smlShowAll = !smlShowAll; smlRender(); });
$("sml-link").addEventListener("click", () => openSettings("agent-models"));
App.settingsPane("agent-models", { load: () => void smlLoad(true) });
App.on("settingsTab", (tab) => { if (tab !== "agent-models") void smlLoad(false); }, 13);
App.on("relocalize", () => smlRender(), 283);
