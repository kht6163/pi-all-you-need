"use strict";
// ---- Settings > Memory (Stage 3.1b; adapted from pi-pocket (MIT) web/sheets/memory.js, src/features/memory.ts) ------
// A project's notes: the agent's proposals wait for the owner (Approve / Edit / Reject) and reach the project's sessions'
// system prompt only once approved; approved notes can be edited and deleted, and the owner adds their own (approved at
// once). The project chooser lists every project (with how many proposals wait). The header's #mem-chip (built here,
// after #sched-chip) shows the open session's project's waiting proposals (the session state's `memory`, pushed again
// after every change) and opens the tab on that project, as does a project's ⋯ menu. While a save is in flight the
// buttons are disabled; a failed one says why. Editing a note: Ctrl+Enter saves, Esc cancels (not settings).
const { memoryView, memoryChip, memoryProjectText, memoryNoteMeta, memoryPick } = window.PiaynLib;
let memPid = "", memWant = "", memData = null, memCounts = {}, memBusy = false, memEditId = 0, memMsg = null, memLoadFailed = false, memSeq = 0, memSig = "";
function setMemMsg(fn, kind) {
  memMsg = fn ? { fn, kind } : null;
  const m = $("sme-msg");
  m.hidden = !fn;
  m.textContent = fn ? fn() : "";
  m.className = `pv-meta ${kind || ""}`.trim();
}
const memFailed = (err) => () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("mem.saveFailed"));
const memName = (pid) => { const p = projects.find((x) => x.id === pid); return p ? projectLabel(p) : pid; };
/** One note's card: its text (or the editor), who wrote it and when, its buttons. */
function memCard(n) {
  const card = el("li", `card st-card sme-note sme-${n.status}`);
  card.dataset.note = String(n.id);
  if (memEditId === n.id) {
    const ta = el("textarea", "input sme-text-input");
    ta.id = `sme-edit-${n.id}`;
    ta.rows = 3;
    ta.maxLength = memData.limits.text;
    ta.value = n.text;
    ta.setAttribute("aria-label", t("mem.editLabel"));
    ta.addEventListener("keydown", (e) => {
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); memEditId = 0; renderMemory(); memFocus(n.id, "edit"); }
      else if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); void memSaveEdit(n, ta.value); }
    });
    card.appendChild(ta);
    card.appendChild(memButtons([
      ["save", "mem.save", "btn-primary", () => memSaveEdit(n, ta.value)],
      ["cancel", "mem.cancel", "btn-outline", () => { memEditId = 0; renderMemory(); memFocus(n.id, "edit"); }],
    ]));
    return card;
  }
  card.appendChild(el("p", "sme-text", n.text));
  const when = I18N.dateTime(new Date(n.updatedAt || n.createdAt), { dateStyle: "medium" });
  card.appendChild(el("p", "field-hint sme-meta", memoryNoteMeta(n, when)));
  card.appendChild(memButtons(n.status === "pending"
    ? [["approve", "mem.approve", "btn-primary", () => memAct(n, "approve")], ["edit", "mem.edit", "btn-outline", () => memStartEdit(n)], ["reject", "mem.reject", "btn-outline", () => memAct(n, "reject")]]
    : [["edit", "mem.edit", "btn-outline", () => memStartEdit(n)], ["delete", "mem.delete", "btn-outline sp-danger", () => memAct(n, "delete")]]));
  return card;
}
function memButtons(list) {
  const row = el("div", "sme-actions");
  for (const [act, key, cls, run] of list) {
    const b = el("button", `btn btn-sm ${cls}`, t(key));
    b.type = "button";
    b.dataset.memAct = act;
    b.disabled = memBusy;
    b.onclick = () => { if (!memBusy) void run(); };
    row.appendChild(b);
  }
  return row;
}
function memSection(titleKey, notes, emptyKey, params) {
  const sec = el("section", "sme-group");
  const h = el("h3", "card-title", t(titleKey, params));
  h.id = `sme-h-${titleKey.replace(/\W/g, "-")}`;
  sec.appendChild(h);
  const ul = el("ul", "sme-notes");
  ul.setAttribute("aria-labelledby", h.id);
  if (notes.length) ul.append(...notes.map(memCard));
  else ul.appendChild(el("li", "field-hint sme-empty", t(emptyKey)));
  sec.appendChild(ul);
  return sec;
}
function renderMemory() {
  const sel = $("sme-project"), ids = projects.map((p) => p.id);
  const opts = ids.map((id) => { const o = el("option", "", memoryProjectText(memName(id), (memCounts[id] || {}).pending || 0)); o.value = id; return o; });
  sel.replaceChildren(...opts);
  sel.value = memPid;
  sel.disabled = memBusy || !ids.length;
  $("sme-off").hidden = !(memData && !memData.enabled);
  const list = $("sme-list");
  if (!ids.length) list.replaceChildren(el("p", "field-hint", t("mem.noProjects")));
  else if (!memData || memData.projectId !== memPid) list.replaceChildren(el("p", "field-hint", t(memLoadFailed ? "mem.loadFailed" : "mem.loading")));
  else {
    list.replaceChildren(
      memSection("mem.pending", memData.pending, "mem.pendingNone", { count: memData.pending.length }),
      memSection("mem.approved", memData.approved, "mem.approvedNone", { count: memData.approved.length, max: memData.limits.approved }));
  }
  $("sme-add").hidden = !memData || memData.projectId !== memPid;
  $("sme-add-text").maxLength = memData ? memData.limits.text : 300;
  $("sme-add-ok").disabled = memBusy;
  setMemMsg(memMsg && memMsg.fn, memMsg && memMsg.kind);
}
/** After a re-render: the focus on note `id`'s button `act` (or the first button of its card, or the list). */
function memFocus(id, act) {
  const card = $("sme-list").querySelector(`[data-note="${id}"]`);
  const b = card && (card.querySelector(`[data-mem-act="${act}"]`) || card.querySelector("button, textarea"));
  (b || $("sme-project")).focus();
}
async function loadMemory() {
  // not under a save, nor while a note is edited (a catch-up on focus would rebuild the editor and lose the typing)
  if (memBusy || memEditId) return;
  const seq = ++memSeq;
  try {
    // a page opened on #settings/memory: the project list may not be there yet
    if (!projectsLoaded) await loadProjects().catch(() => {});
    if (seq !== memSeq) return;
    const all = await api("/api/memory");
    if (seq !== memSeq) return;
    memCounts = {};
    for (const p of Array.isArray(all.projects) ? all.projects : []) if (p && typeof p.id === "string") memCounts[p.id] = { pending: Number(p.pending) || 0, approved: Number(p.approved) || 0 };
    memPid = memoryPick(projects.map((p) => p.id), { want: memWant, session: currentProjectId(), last: memPid, counts: memCounts });
    memWant = "";
    if (memPid) {
      const r = await api(`/api/memory/${encodeURIComponent(memPid)}`);
      if (seq !== memSeq) return;
      memData = memoryView(r);
    }
    memLoadFailed = false;
  } catch (err) { if (err.message === "unauthorized" || seq !== memSeq) return; memLoadFailed = true; memData = null; }
  renderMemory();
}
App.settingsPane("memory", { load: loadMemory });
/** Opens Settings > Memory on project `pid` (the pill, a project's menu). */
function openMemory(pid) {
  memWant = pid || "";
  memEditId = 0;
  setMemMsg(null);
  openSettings("memory");
}
/** One change (POST / DELETE), then the answer's notes; `msg`: the line it leaves. */
async function memChange(path, method, body, msg, focus) {
  memBusy = true;
  memSeq++;
  const pid = memPid;
  renderMemory();
  let ok = false;
  try {
    const r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    if (pid === memPid) memData = memoryView(r);
    const v = memoryView(r);
    memCounts[pid] = { pending: v.pending.length, approved: v.approved.length };
    setMemMsg(msg, "ok");
    ok = true;
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code)) setMemMsg(memFailed(err), "error");
  }
  memBusy = false;
  renderMemory();
  if (focus) focus(ok);
  return ok;
}
const memNotePath = (n) => `/api/memory/${encodeURIComponent(memPid)}/${n.id}`;
async function memAct(n, act) {
  if (act === "delete") {
    const yes = await confirmDanger({ title: () => t("mem.deleteTitle"), body: () => [["", n.text]], ok: () => t("mem.delete"), cancel: () => t("mem.cancel") });
    if (!yes) return;
  }
  const done = { approve: "mem.approved.done", reject: "mem.rejected.done", delete: "mem.deleted.done" }[act];
  await memChange(memNotePath(n), act === "approve" ? "POST" : "DELETE", act === "approve" ? { action: "approve" } : null, () => t(done), (ok) => {
    // the focus stays in the list: the same note's next button, else the project chooser
    const card = $("sme-list").querySelector(`[data-note="${n.id}"]`);
    if (ok && act === "approve" && card) memFocus(n.id, "edit");
    else if (!ok && card) memFocus(n.id, act);
    else { const b = $("sme-list").querySelector(".sme-note button"); (b || $("sme-add-text")).focus(); }
  });
}
function memStartEdit(n) {
  memEditId = n.id;
  memSeq++; // a load already on its way is dropped (it would rebuild the editor)
  renderMemory();
  const ta = $(`sme-edit-${n.id}`);
  if (ta) { ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length); }
}
async function memSaveEdit(n, text) {
  if (!text.trim()) { setMemMsg(() => t("err.bad_memory"), "error"); return; }
  const ok = await memChange(memNotePath(n), "POST", { action: "edit", text }, () => t("mem.saved"), null);
  if (ok) { memEditId = 0; renderMemory(); memFocus(n.id, "edit"); }
  else { const ta = $(`sme-edit-${n.id}`); if (ta) ta.focus(); }
}
$("sme-project").addEventListener("change", () => {
  memPid = $("sme-project").value;
  memEditId = 0;
  memData = null;
  setMemMsg(null);
  memWant = memPid;
  void loadMemory();
});
$("sme-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  const box = $("sme-add-text"), text = box.value;
  if (memBusy) return;
  if (!text.trim()) { setMemMsg(() => t("err.bad_memory"), "error"); box.focus(); return; }
  const ok = await memChange(`/api/memory/${encodeURIComponent(memPid)}`, "POST", { text }, () => t("mem.added"), null);
  if (ok) box.value = "";
  box.focus();
});
$("sme-add-text").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("sme-add").requestSubmit(); }
});
App.on("relocalize", () => { if (page === "settings" && settingsTab === "memory") renderMemory(); syncMemChip(lastState); }, 187);
App.on("headMenu", (menu, p) => menu.item({ act: "memory", icon: "lightbulb", label: "mem.open", run: (p) => openMemory(p.id) }), 22);

// the header pill: the open session's project's proposals that wait (the state's memory field)
function memChipNode() {
  let b = $("mem-chip");
  if (b) return b;
  b = el("button", "pill mem-chip");
  b.id = "mem-chip";
  b.type = "button";
  b.hidden = true;
  b.append(icon("lightbulb"), el("span", "mem-chip-text"));
  b.onclick = () => { const c = memoryChip(lastState); openMemory(c ? c.projectId : currentProjectId()); };
  $("sched-chip").after(b);
  return b;
}
function syncMemChip(state) {
  const c = current ? memoryChip(state) : null, b = memChipNode();
  b.hidden = !c;
  if (c) {
    const txt = t("mem.chip", { count: c.pending });
    if (b.lastChild.textContent !== txt) b.lastChild.textContent = txt;
    b.title = t("mem.chipTitle", { count: c.pending });
    b.setAttribute("aria-label", b.title);
  }
  // the tab shows this project and a change came (a proposal, another tab's approval, its last note gone elsewhere: the
  // key is absent then, so the project is the one the last signature named): it loads again (not while editing)
  const m = state && state.memory, sig = m ? `${m.projectId}:${m.pending}:${m.approved}` : "", changed = sig !== memSig;
  const prevPid = memSig.split(":")[0];
  memSig = sig;
  if (changed && page === "settings" && settingsTab === "memory" && !memBusy && !memEditId && memPid && (m ? m.projectId : prevPid) === memPid) void loadMemory();
}
App.on("state", syncMemChip, 155);
App.on("sessionOpen", () => { memChipNode().hidden = true; }, 195);
App.on("sessionClose", () => { memChipNode().hidden = true; }, 157);
