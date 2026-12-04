// ---- settings > projects: every project (GET /api/projects?counts=1) with its color, name (renamed in place: Enter
// saves, Esc cancels), path, session counts and status; a color choice (automatic or one of the eight); delete (the
// same flow as the sidebar's project menu, deleteProject: the project together with its sessions; never the default).
// spModel: the project whose default model list is open (Stage 2.4d; one at a time, like spColor's palette).
const pkErr = (err) => requestErrorText(err.code || "", err.message, err.params);
let spRows = null, spComplete = true, spMsg = null, spEdit = null, spColor = null, spModel = null, spModelBusy = false;
function setSpMsg(fn, kind) {
  spMsg = fn ? { fn, kind } : null;
  msgLine($("sp-msg"), fn, kind);
}
App.on("relocalize", () => { if (spMsg) setSpMsg(spMsg.fn, spMsg.kind); }, 160);
async function loadSettingsProjects() {
  if (spEdit) return; // never under an open rename
  if (spRows) renderSettingsProjects();
  try {
    const r = await api("/api/projects?counts=1");
    spRows = Array.isArray(r.projects) ? r.projects : [];
    spComplete = r.countsComplete !== false;
    projects = spRows; projectsUnreadable = !!r.unreadable; projectsLoaded = true;
    renderSessions();
    syncReady();
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => t("project.loadFailed", { error: pkErr(err) }), "error");
  }
  if (page === "settings" && settingsTab === "projects") renderSettingsProjects();
}
function spButton(cls, iconName, label, act) {
  const b = el("button", cls);
  b.type = "button";
  b.dataset.act = act;
  b.append(icon(iconName));
  b.title = label;
  b.setAttribute("aria-label", label);
  return b;
}
function spRow(p) {
  const name = projectLabel(p), down = p.available === false;
  const row = el("div", down ? "sp-row unavailable" : "sp-row");
  row.setAttribute("role", "listitem");
  row.dataset.project = p.id;
  const main = el("div", "sp-main"), txt = el("div", "sp-text");
  const nameBtn = el("button", "sp-name", name);
  nameBtn.type = "button";
  nameBtn.dataset.act = "rename";
  nameBtn.title = t("settings.projects.rename");
  const path = el("span", "sp-path", p.host ? projectPlace(p) : p.path); // (Stage 3.9f) a remote one: "devbox:~/proj"
  path.title = p.host ? projectPlace(p) : p.path;
  if (p.host) path.prepend(icon("remote", "sp-remote"));
  const c = p.sessions;
  const counts = c ? t("settings.projects.sessions", { active: Number(c.active) || 0, archived: Number(c.archived) || 0 }) : spComplete ? "" : t("settings.projects.countsUnknown");
  const status = el("span", down ? "sp-status bad" : "sp-status ok", down ? projectReasonText(p) : t("settings.projects.available"));
  const meta = el("span", "sp-meta");
  if (counts) meta.append(el("span", "", counts), el("span", "sp-dot", "·"));
  meta.append(status);
  // the project's default model (Stage 2.4d): its name, the global default, or why it cannot be used now
  const st = p.defaultModel && p.defaultModelState && p.defaultModelState !== "ok";
  const model = el("span", st ? "sp-model warn" : "sp-model", t("project.model.current", { model: projectModelText(p, modelRows) }));
  txt.append(nameBtn, path, meta, model);
  const acts = el("div", "sp-actions");
  const colorBtn = el("button", "btn btn-sm btn-ghost sp-color");
  colorBtn.type = "button";
  colorBtn.dataset.act = "color";
  colorBtn.setAttribute("aria-expanded", String(spColor === p.id));
  const colorName = p.colorAuto ? `${t("color.auto")} (${t(`color.${projectColor(p)}`)})` : t(`color.${projectColor(p)}`);
  colorBtn.append(projSq(p), el("span", "sp-color-name", t("settings.projects.color")));
  colorBtn.title = t("settings.projects.colorOf", { color: colorName });
  colorBtn.setAttribute("aria-label", colorBtn.title);
  const modelBtn = spButton("icon-btn sp-mbtn", "sparkle", t("project.model.label"), "model");
  modelBtn.setAttribute("aria-expanded", String(spModel === p.id));
  const rename = spButton("icon-btn", "pencil", t("settings.projects.rename"), "rename");
  const remove = spButton("icon-btn sp-remove", "trash", t("project.delete"), "remove");
  acts.append(colorBtn, modelBtn, rename, remove);
  main.append(projSq(p, "sp-sq"), txt, acts);
  row.append(main);
  if (spColor === p.id) {
    const pal = el("div", "sp-palette");
    pal.setAttribute("role", "radiogroup");
    pal.setAttribute("aria-label", t("settings.projects.color"));
    const opts = [null, ...window.PiaynLib.PROJECT_COLORS];
    for (const col of opts) {
      const on = col === null ? !!p.colorAuto : !p.colorAuto && p.color === col;
      const b = el("button", "sp-swatch");
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.colorOpt = col || "";
      const label = col ? t(`color.${col}`) : t("color.auto");
      b.title = label;
      b.setAttribute("aria-label", label);
      setRadio(b, on);
      if (col) b.append(projSq({ color: col })); else b.append(el("span", "sp-auto", t("color.auto")));
      pal.append(b);
    }
    radioGroup(pal, (b) => recolorProject(p, b.dataset.colorOpt || null), true);
    row.append(pal);
  }
  if (spModel === p.id) row.append(spModelPanel(p));
  return row;
}
/**
 * A project's default model list (Stage 2.4d): "Use the global default" then the models of GET /api/models (the same
 * radio rows as settings > models), a search over them when there are many, and the thinking levels of the chosen model.
 * Arrow keys move without choosing; a choice saves at once (POST /api/projects/:id/model). Locked under --model.
 */
function spModelPanel(p) {
  const box = el("div", "sp-models"), rows = modelRows || [], locked = mePinned, d = p.defaultModel || null;
  const cur = d ? modelKey(d.provider, d.modelId) : "";
  box.append(el("p", "field-hint", t("project.model.hint")));
  if (locked) box.append(el("p", "pv-banner", t("model.pinned", { model: meDefault ? modelKey(meDefault.provider, meDefault.modelId) : "" })));
  const search = el("label", "search pv-search");
  search.append(icon("search"));
  const q = el("input");
  q.type = "search";
  q.autocomplete = "off";
  q.dataset.mq = "1";
  q.placeholder = t("model.search");
  q.setAttribute("aria-label", t("model.search"));
  search.append(q);
  search.hidden = rows.length <= 8;
  const list = el("div", "pv-models sp-mlist");
  list.setAttribute("role", "radiogroup");
  list.setAttribute("aria-label", t("project.model.label"));
  const fill = () => {
    const keep = filterModelRows(rows, q.value), kids = [];
    if (!q.value.trim()) kids.push(modelRadioRow("sp-model", "", t("project.model.globalOption", { model: meDefault ? modelRefLabel(meDefault, rows) : t("model.unset") }), "", !d, locked));
    kids.push(...modelRadioGroups(rows, keep, cur, "sp-model", locked));
    if (!rows.length) kids.push(el("p", "pv-empty", modelsLoading ? "" : t("model.empty")));
    else if (q.value.trim() && !keep.size) kids.push(el("p", "pv-empty", t("model.no_match", { query: q.value.trim() })));
    list.replaceChildren(...kids);
  };
  fill();
  q.addEventListener("input", fill);
  box.append(search, list);
  // thinking: the levels the chosen model supports (the server clamps a level to them)
  const m = d && findModel(d), levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  if (d && levels.length > 1) {
    const level = d.thinkingLevel || "off";
    const seg = el("div", "seg st-seg sp-mthink");
    seg.setAttribute("role", "radiogroup");
    seg.setAttribute("aria-label", t("model.thinking"));
    for (const lv of levels) {
      const b = el("button", "seg-btn", thinkingLabel(lv));
      b.type = "button";
      b.setAttribute("role", "radio");
      b.dataset.plevel = lv;
      setRadio(b, lv === level);
      b.disabled = locked;
      seg.append(b);
    }
    if (!levels.includes(level) && seg.firstChild) seg.firstChild.tabIndex = 0;
    radioGroup(seg, (b) => { if (b.getAttribute("aria-checked") !== "true") setProjectModel(p, { provider: d.provider, modelId: d.modelId, thinkingLevel: b.dataset.plevel }, `l:${b.dataset.plevel}`); }, true);
    box.append(el("div", "pv-group-h", t("model.thinking")), seg);
  }
  return box;
}
/** The project menu's "Default model": settings > projects with that project's model list open. */
function openProjectModel(p) {
  spColor = null;
  spModel = p.id;
  openSettings("projects");
  renderSettingsProjects({ id: p.id, act: "m:" });
  loadModels().then(() => { if (page === "settings" && settingsTab === "projects" && spModel === p.id) renderSettingsProjects({ id: p.id, act: "m:" }); }).catch(() => {});
}
App.on("headMenu", (menu, p) => menu.item({ act: "model", icon: "sparkle", labelClass: "hm-model", text: t("project.model.current", { model: projectModelText(p, modelRows) }), run: (p) => openProjectModel(p) }), 10);
/**
 * Saves a project's default model ({provider, modelId, thinkingLevel?} or {model: null}); the row is patched, the open
 * session's chip follows when it is in that project. `focus`: what keeps the keyboard after the re-render.
 */
async function setProjectModel(p, body, focus) {
  if (spModelBusy || mePinned) return;
  spModelBusy = true;
  const name = projectLabel(p);
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/model`, { method: "POST", body: JSON.stringify(body) });
    patchProject({ defaultModelState: undefined, ...row });
    const d = row.defaultModel;
    setSpMsg(() => (d ? t("project.model.saved", { name, model: modelRefLabel(d, modelRows) }) : t("project.model.cleared", { name })), "ok");
    if (current && currentProjectId() === p.id) refreshSessionModel();
    syncReady(); // with no session open, the chip and the send gate follow the target project's default
  } catch (err) {
    if (!loggedOut(err)) setSpMsg(() => t("model.change_failed", { error: errText(err.code, err.message, err.params) }), "error");
  }
  spModelBusy = false;
  renderSettingsProjects({ id: p.id, act: focus || "m:" });
}
function renderSettingsProjects(focus) {
  if (spEdit) return; // a rename input lives in the list
  const list = $("sp-list"), a = document.activeElement;
  const was = focus || (a && list.contains(a) ? { id: a.closest("[data-project]") && a.closest("[data-project]").dataset.project, act: a.dataset.act || (a.dataset.colorOpt !== undefined ? `c:${a.dataset.colorOpt}` : a.name === "sp-model" ? `m:${a.value}` : a.dataset.plevel ? `l:${a.dataset.plevel}` : a.dataset.mq ? "q:" : "") } : null);
  if (projectsUnreadable && !spMsg) setSpMsg(() => t("err.projects_unreadable"), "warn");
  const rows = spRows || projects;
  list.replaceChildren(...rows.map(spRow));
  if (was && was.id) {
    const r = list.querySelector(`.sp-row[data-project="${CSS.escape(was.id)}"]`);
    const act = was.act || "";
    // m:<key> a model row ("m:": the chosen one), l:<level> a thinking level, q: the model search
    const n = r && (act.startsWith("c:") ? [...r.querySelectorAll(".sp-swatch")].find((b) => `c:${b.dataset.colorOpt}` === act)
      : act.startsWith("m:") ? [...r.querySelectorAll('input[name="sp-model"]')].find((i) => (act === "m:" ? i.checked : `m:${i.value}` === act)) || r.querySelector('input[name="sp-model"]') || r.querySelector('[data-act="model"]')
      : act.startsWith("l:") ? [...r.querySelectorAll("[data-plevel]")].find((b) => `l:${b.dataset.plevel}` === act) || r.querySelector('[data-act="model"]')
      : act === "q:" ? r.querySelector("[data-mq]")
      : r.querySelector(`[data-act="${CSS.escape(act || "rename")}"]`));
    if (n) n.focus();
  }
}
App.on("relocalize", () => { if (page === "settings" && settingsTab === "projects") renderSettingsProjects(); }, 150);
function patchProject(row) {
  const patch = (list) => list && list.map((x) => (x.id === row.id ? { ...x, ...row } : x)); // (new arrays: projects is store-backed, Stage 8.5a)
  spRows = patch(spRows); projects = patch(projects);
  renderSessions();
}
async function recolorProject(p, color) {
  try {
    const row = await api(`/api/projects/${encodeURIComponent(p.id)}/recolor`, { method: "POST", body: JSON.stringify({ color }) });
    patchProject(row);
    setSpMsg(() => t("settings.projects.saved"), "ok");
  } catch (err) {
    if (loggedOut(err)) return;
    setSpMsg(() => pkErr(err), "error");
  }
  renderSettingsProjects({ id: p.id, act: `c:${color || ""}` });
}
function renameProjectInRow(p) {
  const r = $("sp-list").querySelector(`.sp-row[data-project="${CSS.escape(p.id)}"]`), btn = r && r.querySelector(".sp-name");
  if (!btn) return;
  // the stored name ("" = automatic: the folder name), shown as the placeholder; clearing the field
  // and saving returns to the automatic name
  const old = String(p.name || "");
  const input = el("input", "input sp-rename");
  input.value = old;
  input.placeholder = projectLabel({ ...p, name: "" });
  setSpMsg(null); // an earlier "Saved" must not stay next to this edit
  input.maxLength = 80;
  input.autocomplete = "off";
  input.setAttribute("aria-label", t("settings.projects.nameLabel"));
  spEdit = p.id;
  btn.replaceWith(input);
  editTitle(input, old, async (name) => {
    try {
      const row = await api(`/api/projects/${encodeURIComponent(p.id)}/rename`, { method: "POST", body: JSON.stringify({ name }) });
      patchProject(row);
      setSpMsg(() => t("settings.projects.saved"), "ok");
    } catch (err) { if (!loggedOut(err)) setSpMsg(() => pkErr(err), "error"); }
  }, () => {
    spEdit = null;
    const back = document.activeElement === input || document.activeElement === document.body;
    renderSettingsProjects(back ? { id: p.id, act: "rename" } : undefined);
  }, { allowEmpty: true });
}
/**
 * Delete a project together with its sessions (the sidebar's project menu, settings > projects): count its sessions
 * (GET /api/projects?counts=1: every session, archived ones too, not the capped sidebar lists), confirm in #confirm,
 * then POST remove {sessions: "delete"}. The deleted sessions leave this tab's lists; an open one among them closes as
 * a deleted session does (its own `gone` shows no notice). The folder and its files stay (the confirmation says so), but
 * the sessions' worktrees go (Stage 6.0k, D333: what they hold that would be lost; web/features/cleanup/lines.ts, through
 * bridgeCall since Stage 8.2j).
 */
async function deleteProject(p, from) {
  const inSettings = from === "settings", name = projectLabel(p);
  const say = (fn, kind) => { if (inSettings) setSpMsg(fn, kind); else notice(fn, kind); };
  const failed = (err) => { if (!loggedOut(err)) say(() => t("project.deleteFailed", { error: pkErr(err) }), "error"); };
  let c;
  const wt = bridgeCall("cleanupProjectAsk", p.id);
  try {
    const r = await api("/api/projects?counts=1");
    const row = (Array.isArray(r.projects) ? r.projects : []).find((x) => x.id === p.id);
    if (!row) { failed({ code: "no_such_project", message: "" }); refreshSessions().catch(() => {}); return; }
    c = row.sessions || { active: 0, archived: 0 };
  } catch (err) { failed(err); return; }
  if (wt) await bridgeCall("cleanupSoon", wt);
  // the counts the user confirmed go with the request (expect): sessions created, unarchived or deleted elsewhere while
  // the dialog was open make the server refuse (409 project_changed, nothing deleted) with the fresh counts, and the
  // confirmation is asked again with them (changed: its first line says so)
  let r, changed = false;
  for (;;) {
    const active = Number(c.active) || 0, archived = Number(c.archived) || 0, total = active + archived;
    const was = changed;
    const ok = await confirmDanger({
      title: () => t("project.deleteTitle", { name }),
      body: () => [
        ...(was ? [["cf-warn", t("err.project_changed", { active, archived })]] : []),
        total ? ["cf-warn", t("project.deleteSessions", { total, active, archived })] : ["", t("project.deleteNoSessions")],
        ...((total && wt && bridgeCall("cleanupProjectLines", wt)) || []),
        ["cf-note", t("project.deleteKeeps")],
      ],
      ok: () => t("project.deleteYes"),
      cancel: () => t("project.deleteCancel"),
    });
    if (!ok) { if (changed) { refreshSessions().catch(() => {}); if (inSettings) loadSettingsProjects(); } return; }
    const open = current && currentProjectId() === p.id ? current : null;
    if (open) deleting = open;
    try { r = await api(`/api/projects/${encodeURIComponent(p.id)}/remove`, { method: "POST", body: JSON.stringify({ sessions: "delete", expect: { active, archived } }) }); break; }
    catch (err) {
      if (err.code === "project_changed" && err.params) { c = err.params; changed = true; continue; }
      failed(err);
      refreshSessions().catch(() => {}); // project_delete_failed: the sessions deleted before the failure are gone
      if (inSettings) loadSettingsProjects();
      return;
    } finally { if (open && deleting === open) deleting = null; }
  }
  const ids = Array.isArray(r.deleted) ? r.deleted.map(String) : [];
  for (const id of ids) forgetSession(id, false);
  LIST.dropProject(p.id); // (the list, its own list, its folded mark)
  if (spRows) spRows = spRows.filter((x) => x.id !== p.id);
  renderSessions();
  say(() => t("project.deleted", { name, count: ids.length }), inSettings ? "ok" : "info");
  if (inSettings) { renderSettingsProjects(); $("sp-add").focus(); loadSettingsProjects(); }
  else { const n = $("new"); if (n.getClientRects().length && !n.closest("[inert]")) n.focus(); } // its ⋯ is gone
  await refreshSessions().catch(() => {});
}
App.on("headMenu", (menu) => menu.item({ act: "delete", icon: "trash", label: "project.delete", cls: "danger", run: (p) => deleteProject(p, "sidebar") }), 30);

$("sp-add").onclick = () => openPicker("add");
$("sp-list").addEventListener("click", (e) => {
  const b = e.target.closest("[data-act]"), r = e.target.closest(".sp-row");
  if (!b || !r) return;
  const p = (spRows || projects).find((x) => x.id === r.dataset.project);
  if (!p) return;
  const act = b.dataset.act;
  if (act === "rename") { spColor = null; spModel = null; renameProjectInRow(p); }
  else if (act === "color") { spModel = null; spColor = spColor === p.id ? null : p.id; renderSettingsProjects({ id: p.id, act: spColor ? `c:${p.colorAuto ? "" : p.color}` : "color" }); }
  else if (act === "model") {
    spColor = null;
    spModel = spModel === p.id ? null : p.id;
    renderSettingsProjects({ id: p.id, act: spModel ? "m:" : "model" });
    if (spModel) loadModels().then(() => { if (spModel === p.id && page === "settings" && settingsTab === "projects") renderSettingsProjects(); }).catch(() => {});
  }
  else if (act === "remove") { if (b.getAttribute("aria-disabled") === "true") return; spColor = null; spModel = null; deleteProject(p, "settings"); }
});
// a project's model list: arrows move between the rows (modelRadioKeys), a change saves
$("sp-list").addEventListener("change", (e) => {
  const input = e.target, r = input && input.closest(".sp-row");
  if (!r || input.name !== "sp-model") return;
  const p = (spRows || projects).find((x) => x.id === r.dataset.project);
  if (!p) return;
  if (!input.value) { setProjectModel(p, { model: null }, "m:"); return; }
  const m = (modelRows || []).find((x) => modelKey(x.provider, x.id) === input.value);
  if (!m) return;
  // keep the project's thinking level when the new model has it (else the default's level for that model applies)
  const lv = p.defaultModel && p.defaultModel.thinkingLevel;
  const keep = lv && m.reasoning && Array.isArray(m.thinkingLevels) && m.thinkingLevels.includes(lv);
  setProjectModel(p, { provider: m.provider, modelId: m.id, ...(keep ? { thinkingLevel: lv } : {}) }, `m:${input.value}`);
});
$("sp-list").addEventListener("keydown", (e) => {
  const r0 = e.target.closest && e.target.closest(".sp-row");
  if (r0 && e.target.name === "sp-model") { modelRadioKeys(e, r0, "sp-model"); if (e.defaultPrevented) return; }
  if (e.key !== "Escape" || e.isComposing || e.keyCode === 229) return;
  const r = e.target.closest(".sp-row");
  if (!r || !(spColor || spModel)) return;
  e.preventDefault(); e.stopPropagation(); // closes the palette / model list, not settings
  if (e.target.dataset && e.target.dataset.mq && e.target.value) { e.target.value = ""; e.target.dispatchEvent(new Event("input")); return; }
  const id = r.dataset.project, was = spModel ? "model" : "color";
  spColor = null; spModel = null;
  renderSettingsProjects({ id, act: was });
});
