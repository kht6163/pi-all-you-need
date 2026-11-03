// OpenAI-compatible endpoints (Stage 4.7q, D229; adapted from pi-pocket (MIT) #255 703df0df web/sheets/custom-providers.js
// and 57460c19): a foldable card under the CLIProxyAPI card in Settings > Providers. It lists the endpoints (GET
// /api/endpoints: name, address, whether a key is saved, never the key) with Edit and Remove, and its form adds or edits
// one: name, base URL, API key (or No key), Find models (POST /api/endpoints/discover: GET <url>/models on the server),
// the models found as checkboxes and ids typed by hand. A local, LAN or tailnet address is asked about first
// (ep_confirm_local -> a confirmation, then the same request with allowLocal). The typed key stays in the form's input
// and the draft only until the save answers; it is never shown again (the server answers key: "set").
const { endpointBody, endpointDiscoverBody, endpointStatus, endpointWindow, ENDPOINT_MAX_MODELS } = window.PiaynLib;
let epRows = null, epDraft = null, epBusy = false, epMsg = null, epLoading = null;

/** The card, made once right under the CLIProxyAPI card. */
function epCard() {
  let card = $("ep-card");
  if (card) return card;
  const anchor = $("pv-card");
  if (!anchor) return null;
  card = el("details", "card prov-custom ep-card");
  card.id = "ep-card";
  const sum = el("summary", "prov-sum");
  const txt = el("span", "prov-text");
  txt.append(el("span", "prov-name ep-title"), el("span", "prov-status ep-sum-status"));
  sum.append(txt, icon("chevron", "chev"));
  const body = el("div", "prov-custom-body ep-body");
  const msg = el("p", "pv-meta ep-msg");
  msg.setAttribute("role", "status");
  msg.hidden = true;
  body.append(el("p", "pv-lede ep-lede"), el("div", "ep-list"), el("div", "ep-editor"), msg);
  card.append(sum, body);
  try { card.open = localStorage.getItem("piayn-ep-card") === "1"; } catch {}
  card.addEventListener("toggle", () => { try { localStorage.setItem("piayn-ep-card", card.open ? "1" : "0"); } catch {} });
  anchor.after(card);
  return card;
}
function epSetMsg(fn, kind) { epMsg = fn ? { fn, kind } : null; epPaintMsg(); }
function epPaintMsg() {
  const card = $("ep-card");
  if (!card) return;
  const m = card.querySelector(".ep-msg"), txt = epMsg ? epMsg.fn() : "";
  m.hidden = !epMsg;
  m.className = `pv-meta ep-msg ${epMsg ? epMsg.kind : ""}`.trim();
  if (m.textContent !== txt) m.textContent = txt;
}
const epErr = (err) => window.PiaynLib.requestErrorText(err.code, err.message, err.params);

function epRender() {
  const card = epCard();
  if (!card) return;
  const focus = document.activeElement && card.contains(document.activeElement) ? document.activeElement.dataset.uiKey : null;
  card.querySelector(".ep-title").textContent = t("ep.title");
  card.querySelector(".ep-sum-status").textContent = epRows ? (epRows.length ? t("ep.count", { count: epRows.length }) : t("ep.none")) : "";
  card.querySelector(".ep-lede").textContent = t("ep.lede");
  const list = card.querySelector(".ep-list");
  list.replaceChildren(...(epRows || []).filter((r) => !epDraft || epDraft.id !== r.id).map(epRow));
  const ed = card.querySelector(".ep-editor");
  if (epDraft) ed.replaceChildren(epEditor());
  else {
    const add = el("button", "btn btn-outline btn-sm ep-add");
    add.type = "button";
    add.dataset.uiKey = "ep-add";
    add.append(icon("plus"), el("span", "", t("ep.add")));
    add.disabled = epBusy || !epRows || epRows.length >= 20;
    add.onclick = () => epOpen(null);
    ed.replaceChildren(add);
  }
  epPaintMsg();
  if (focus) { const n = card.querySelector(`[data-ui-key="${CSS.escape(focus)}"]`); if (n) n.focus(); }
}
function epRow(r) {
  const row = el("div", "prov-row ep-row");
  row.dataset.id = r.id;
  const head = el("div", "prov-head"), txt = el("div", "prov-text");
  const name = el("span", "prov-name");
  const dot = el("span", "prov-dot");
  dot.dataset.tone = r.key === "missing" ? "warn" : "ok";
  name.append(dot, el("span", "", r.name));
  txt.append(name, el("span", "prov-status ep-url", r.baseUrl), el("span", "prov-hint ep-status", endpointStatus(r)));
  const acts = el("div", "prov-actions");
  const b = (label, ic, key, fn, cls) => { const x = el("button", `btn btn-sm ${cls}`); x.type = "button"; x.dataset.uiKey = `${key}:${r.id}`; x.append(icon(ic), el("span", "", label)); x.disabled = epBusy || !!epDraft; x.onclick = fn; return x; };
  acts.append(b(t("ep.edit"), "pencil", "ep-edit", () => epOpen(r), "btn-outline"), b(t("ep.remove"), "trash", "ep-remove", () => void epRemove(r), "btn-ghost"));
  head.append(txt, acts);
  row.append(head);
  return row;
}
/** The form: a new endpoint (r null) or an edit of r (its models picked, its key kept unless one is typed). */
function epOpen(r) {
  epDraft = r
    ? { id: r.id, name: r.name, baseUrl: r.baseUrl, apiKey: "", noKey: r.key === "none", keyState: r.key, found: r.models.map((m) => ({ ...m })), picked: new Set(r.models.map((m) => m.id)), typed: "", allowLocal: false }
    : { id: null, name: "", baseUrl: "", apiKey: "", noKey: false, keyState: null, found: [], picked: new Set(), typed: "", allowLocal: false };
  epSetMsg(null);
  epRender();
  const n = $("ep-card").querySelector('[data-ui-key="ep-name"] input, input[data-ui-key="ep-name"]');
  if (n) n.focus();
}
function epClose() { epDraft = null; epRender(); }
function epField(labelKey, control, hintKey) {
  const f = el("div", "field");
  f.append(el("span", "field-label", t(labelKey)), control);
  if (hintKey) f.append(el("span", "field-hint", t(hintKey)));
  return f;
}
function epEditor() {
  const d = epDraft;
  const box = el("div", "card pv-sub ep-form"); // a div, not a form: no login-form heuristics over the key field
  box.setAttribute("role", "group");
  box.setAttribute("aria-label", t(d.id ? "ep.editTitle" : "ep.addTitle"));
  box.append(el("h3", "card-title", t(d.id ? "ep.editTitle" : "ep.addTitle")));
  const changed = (k) => (v) => { d[k] = v; if (k === "baseUrl") d.allowLocal = false; };
  box.append(epField("ep.name", uiInput({ key: "ep-name", value: d.name, oninput: changed("name"), placeholder: t("ep.namePh"), label: t("ep.name"), disabled: epBusy })));
  box.append(epField("ep.url", uiInput({ key: "ep-url", value: d.baseUrl, oninput: changed("baseUrl"), placeholder: "http://127.0.0.1:11434/v1", label: t("ep.url"), mono: true, lead: "globe", disabled: epBusy }), "ep.urlHint"));
  if (!d.noKey) box.append(epField("ep.key", uiInput({ key: "ep-key", value: d.apiKey, oninput: changed("apiKey"), placeholder: t(d.keyState === "set" ? "ep.keyKeep" : "ep.keyPh"), label: t("ep.key"), secret: true, mono: true, lead: "key", disabled: epBusy })));
  box.append(uiCheck("ep-nokey", t("ep.noKey"), t("ep.noKeyHint"), d.noKey, (on) => { d.noKey = on; if (on) d.apiKey = ""; epRender(); }, epBusy));
  const find = el("button", "btn btn-outline btn-sm ep-find");
  find.type = "button";
  find.dataset.uiKey = "ep-find";
  find.append(icon("search"), el("span", "", t(epBusy === "find" ? "ep.finding" : "ep.find")));
  find.disabled = !!epBusy;
  find.onclick = () => void epFind();
  box.append(find);
  const models = el("div", "ep-models");
  models.setAttribute("role", "group");
  models.setAttribute("aria-label", t("ep.models"));
  if (d.found.length) {
    models.append(el("span", "field-label", t("ep.models")));
    for (const m of d.found.slice(0, ENDPOINT_MAX_MODELS)) models.append(uiCheck(`ep-m:${m.id}`, m.id, endpointWindow(m.contextWindow), d.picked.has(m.id), (on) => { if (on) d.picked.add(m.id); else d.picked.delete(m.id); }, epBusy));
  }
  box.append(models);
  box.append(epField("ep.typed", uiInput({ key: "ep-typed", value: d.typed, oninput: changed("typed"), placeholder: t("ep.typedPh"), label: t("ep.typed"), mono: true, disabled: epBusy }), "ep.typedHint"));
  const acts = el("div", "pv-actions");
  const save = el("button", "btn btn-primary ep-save");
  save.type = "button";
  save.dataset.uiKey = "ep-save";
  save.append(icon("check"), el("span", "", t("ep.save")));
  save.disabled = !!epBusy;
  save.onclick = () => void epSave();
  const cancel = el("button", "btn btn-ghost ep-cancel");
  cancel.type = "button";
  cancel.dataset.uiKey = "ep-cancel";
  cancel.append(el("span", "", t("ep.cancel")));
  cancel.disabled = !!epBusy;
  cancel.onclick = () => { epSetMsg(null); epClose(); };
  acts.append(save, cancel);
  box.append(acts);
  box.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && e.target instanceof HTMLInputElement && e.target.type !== "checkbox" && !epBusy) { e.preventDefault(); void epSave(); }
    if (e.key === "Escape" && !epBusy) { e.preventDefault(); e.stopPropagation(); epSetMsg(null); epClose(); }
  });
  return box;
}
/** A local / LAN / tailnet address: asked once per draft and address (the request then carries allowLocal). */
async function epConfirmLocal(err) {
  const net = err && err.params && typeof err.params.net === "string" ? err.params.net : "private";
  const ok = await confirmDanger({
    title: () => t("ep.localTitle"),
    body: () => [["cf-warn", t("ep.localBody", { net: t(`ep.net.${net}`), url: epDraft ? epDraft.baseUrl.trim() : "" })]],
    ok: () => t("ep.localYes"),
    cancel: () => t("ctx.cancel"),
    plain: true,
  });
  if (ok && epDraft) epDraft.allowLocal = true;
  return ok;
}
/**
 * One request of the form. A local address is asked about first: POST /check (the address class, DNS only), the
 * confirmation, then the request with allowLocal; a 409 ep_confirm_local all the same (the name moved meanwhile) asks too.
 */
async function epCall(path, makeBody) {
  if (epDraft && !epDraft.allowLocal) {
    const c = await api("/api/endpoints/check", { method: "POST", body: JSON.stringify({ baseUrl: epDraft.baseUrl.trim(), ...(epDraft.id ? { id: epDraft.id } : {}) }) });
    if (c && c.confirm) {
      const was = epBusy;
      epBusy = false; epRender();
      if (!(await epConfirmLocal({ params: { net: c.net } }))) return null;
      epBusy = was; epRender();
    }
  }
  for (let i = 0; i < 2; i++) {
    try { return await api(path, { method: "POST", body: JSON.stringify(makeBody()) }); }
    catch (err) {
      if (err.code === "ep_confirm_local" && i === 0 && epDraft && !epDraft.allowLocal) {
        const was = epBusy;
        epBusy = false; epRender();
        if (!(await epConfirmLocal(err))) return null;
        epBusy = was; epRender();
        continue;
      }
      throw err;
    }
  }
  return null;
}
async function epFind() {
  const d = epDraft;
  if (!d || epBusy) return;
  epBusy = "find";
  epSetMsg(null);
  epRender();
  try {
    const r = await epCall("/api/endpoints/discover", () => endpointDiscoverBody(epDraft));
    if (r && epDraft === d) {
      const had = new Set(d.found.map((m) => m.id));
      d.found = Array.isArray(r.models) ? r.models : [];
      // a first list picks everything; a list found again keeps the choice and picks what is new
      for (const m of d.found) if (!had.size || !had.has(m.id)) d.picked.add(m.id);
      epSetMsg(() => (d.found.length ? t("ep.found", { count: d.found.length }) : t("ep.foundNone")), d.found.length ? "ok" : "warn");
    }
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code)) epSetMsg(() => epErr(err), "error");
  } finally { epBusy = false; epRender(); }
}
async function epSave() {
  const d = epDraft;
  if (!d || epBusy) return;
  epBusy = "busy";
  epSetMsg(null);
  epRender();
  try {
    const r = await epCall(d.id ? `/api/endpoints/${encodeURIComponent(d.id)}` : "/api/endpoints", () => endpointBody(epDraft));
    if (r && r.endpoint) {
      const name = r.endpoint.name;
      d.apiKey = ""; // the key is gone from the page once the server has it
      epDraft = null;
      const warn = r.warningCode === "short_key" ? ` · ${t("ep.shortKey", { min: r.warningParams && r.warningParams.min })}` : "";
      epSetMsg(() => t("ep.saved", { name }) + warn, warn ? "warn" : "ok");
      await epLoad();
      afterProviderChange();
    }
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code)) epSetMsg(() => epErr(err), "error");
  } finally { epBusy = false; epRender(); }
}
async function epRemove(r) {
  if (epBusy) return;
  const ok = await confirmDanger({
    title: () => t("ep.removeTitle", { name: r.name }),
    body: () => [["cf-warn", t("ep.removeConfirm", { name: r.name })]],
    ok: () => t("ep.remove"),
    cancel: () => t("ctx.cancel"),
  });
  if (!ok) return;
  epBusy = "busy";
  epRender();
  try {
    await api(`/api/endpoints/${encodeURIComponent(r.id)}/delete`, { method: "POST", body: "{}" });
    epSetMsg(() => t("ep.removed", { name: r.name }), "ok");
    await epLoad();
    afterProviderChange();
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code)) epSetMsg(() => epErr(err), "error");
  } finally { epBusy = false; epRender(); }
}
function epLoad() {
  epLoading ??= api("/api/endpoints")
    .then((r) => { epRows = Array.isArray(r.endpoints) ? r.endpoints : []; })
    .catch((err) => { if (!(err.message === "unauthorized" && !err.code)) epSetMsg(() => t("ep.loadFailed", { error: epErr(err) }), "error"); })
    .finally(() => { epLoading = null; epRender(); });
  return epLoading;
}
App.on("settingsTab", (tab) => { if (tab === "providers" && !epBusy) void epLoad(); }, 16);
App.on("relocalize", () => { if ($("ep-card")) epRender(); }, 296);
