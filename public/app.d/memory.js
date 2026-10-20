"use strict";
// ---- Settings > Memory (Stage 3.1b; adapted from pi-pocket (MIT) web/sheets/memory.js, src/features/memory.ts) ------
// A project's notes: the agent's proposals wait for the owner (Approve / Edit / Reject) and reach the project's sessions'
// system prompt only once approved; approved notes can be edited and deleted, and the owner adds their own (approved at
// once). The project chooser lists every project (with how many proposals wait). The header's #mem-chip (built here,
// after #sched-chip) shows the open session's project's waiting proposals (the session state's `memory`, pushed again
// after every change) and opens the tab on that project, as does a project's ⋯ menu. While a save is in flight the
// buttons are disabled; a failed one says why. Editing a note: Ctrl+Enter saves, Esc cancels (not settings).
// Stage 3.2f: changes the agent proposed to notes in force wait with the proposals (the note in force, then the new text
// or "forget"; Approve / Reject), and the agent's remember call shows the decision under itself in the transcript (see
// "under the call" below).
const { memoryView, memoryChip, memoryProjectText, memoryNoteMeta, memoryPick, memoryNotes, memoryExpect, memoryCallState } = window.PiaynLib;
let memPid = "", memWant = "", memData = null, memCounts = {}, memBusy = false, memEditId = 0, memMsg = null, memLoadFailed = false, memSeq = 0, memSig = "";
let memEditWant = 0; // a note to open in the editor once the tab has loaded (Edit under the agent's call)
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
  if (n.change) return memChangeCard(card, n);
  card.appendChild(el("p", "sme-text", n.text));
  const when = I18N.dateTime(new Date(n.updatedAt || n.createdAt), { dateStyle: "medium" });
  card.appendChild(el("p", "field-hint sme-meta", memoryNoteMeta(n, when)));
  card.appendChild(memButtons(n.status === "pending"
    ? [["approve", "mem.approve", "btn-primary", () => memAct(n, "approve")], ["edit", "mem.edit", "btn-outline", () => memStartEdit(n)], ["reject", "mem.reject", "btn-outline", () => memAct(n, "reject")]]
    : [["edit", "mem.edit", "btn-outline", () => memStartEdit(n)], ["delete", "mem.delete", "btn-outline sp-danger", () => memAct(n, "delete")]]));
  return card;
}
/** A change the agent proposed to a note in force (Stage 3.2f): the note as it is, the new text or "forget"; Approve / Reject. */
function memChangeCard(card, n) {
  card.className = "card st-card sme-note sme-pending sme-change"; // (it waits: not one of the approved cards)
  card.dataset.note = `${n.id}-change`;
  card.appendChild(el("p", "sme-change-head", t(n.change.forget ? "mem.change.remove" : "mem.change.update", { id: n.id })));
  card.appendChild(el(n.change.forget ? "p" : "del", "sme-text sme-old", n.text));
  if (!n.change.forget) card.appendChild(el("p", "sme-text", n.change.text));
  card.appendChild(memButtons([["approve", "mem.approve", "btn-primary", () => memAct(n, "approve")], ["reject", "mem.reject", "btn-outline", () => memAct(n, "discard")]]));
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
  // Edit under the agent's call: that proposal's editor, once it is listed
  const want = memEditWant;
  memEditWant = 0;
  const n = want && memData && memData.projectId === memPid ? memData.pending.find((x) => x.id === want && !x.change) : null;
  if (n) memStartEdit(n);
}
App.settingsPane("memory", { load: loadMemory });
/** Opens Settings > Memory on project `pid` (the pill, a project's menu); `edit`: that proposal's editor (3.2f). */
function openMemory(pid, edit) {
  memWant = pid || "";
  memEditWant = edit || 0;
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
    memCallsTake(pid, r);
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
  const done = { approve: n.change && n.change.forget ? "mem.change.removed" : "mem.approved.done", reject: "mem.rejected.done", discard: "mem.rejected.done", delete: "mem.deleted.done" }[act];
  // (approve and discard say what the owner saw: memory_changed when something else waits by now)
  const body = act === "approve" || act === "discard" ? { action: act, expect: memoryExpect(n) } : null;
  await memChange(memNotePath(n), body ? "POST" : "DELETE", body, () => t(done), (ok) => {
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
App.on("relocalize", () => { if (page === "settings" && settingsTab === "memory") renderMemory(); syncMemChip(lastState); memCallsRender(); }, 187);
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
  // (rev, Stage 3.2f: an edit keeps the counts)
  const m = state && state.memory, sig = m ? `${m.projectId}:${m.pending}:${m.approved}:${m.rev}` : "", changed = sig !== memSig;
  const prevPid = memSig.split(":")[0];
  memSig = sig;
  if (changed && page === "settings" && settingsTab === "memory" && !memBusy && !memEditId && memPid && (m ? m.projectId : prevPid) === memPid) void loadMemory();
  // the cards under the agent's calls follow the same change (another tab's or client's decision too)
  if (changed && memCalls.pid && (m ? m.projectId : prevPid) === memCalls.pid) void memCallsLoad(memCalls.pid);
}
App.on("state", syncMemChip, 155);
/**
 * The "memory" switch changed anywhere (`event: extensions` {extensions, rev, boot}, Stage 3.2e; here 3.2f): the tab's
 * "off" banner follows at once, with no request (the notes do not change with it).
 */
function onMemSwitch(ev) {
  let body;
  try { body = JSON.parse(ev.data); } catch { return; }
  const x = body && Array.isArray(body.extensions) ? body.extensions.find((e) => e && e.id === "memory") : null;
  if (!x || typeof x.on !== "boolean" || !memData || memData.enabled === x.on) return;
  memData.enabled = x.on;
  if (page === "settings" && settingsTab === "memory") renderMemory();
}
App.onSse("extensions", onMemSwitch, { stream: "both", order: 83 }); // (Stage 3.2f)
App.on("sessionOpen", () => { memChipNode().hidden = true; }, 195);
App.on("sessionClose", () => { memChipNode().hidden = true; }, 157);

// ---- under the call (Stage 3.2f; adapted from pi-pocket (MIT) web/sheets/memory.js LessonCall) ----------------------
// The agent's remember card (its item's `memory`: {id, kind, text?}, src/agent.ts) shows, while what it proposed waits,
// the proposal (a new note, new text for a note in force with the text in force above it, or forgetting a note) with
// Approve / Edit (a new note: Settings > Memory's editor on it) / Reject right under the call, and the card opens for it;
// after a decision, what became of it (approved, approved with edits, applied, removed, not applied, replaced by a newer
// proposal) on the card and as a
// badge on its line, so a folded card says it too. It reads the project's notes (GET /api/memory/<project>, cached per
// project here); the session state's memory signature (syncMemChip: counts and rev) fetches them again after every
// change anywhere, so a reload and the other clients show the same. Errors say why on the card (memory_changed: the
// notes are fetched again and the card shows what waits now). A failed load is not tried again by the cards themselves
// (`failed`): the next change (the state's signature, a decision, another session) tries again.
const memCalls = { pid: "", notes: null, loading: false, failed: false, seq: 0, busy: 0, msg: null };
/** The cached notes of `pid` (null: not loaded yet; starts the load). */
function memCallNotes(pid) {
  if (memCalls.pid !== pid) { memCalls.pid = pid; memCalls.notes = null; memCalls.msg = null; memCalls.loading = false; memCalls.failed = false; memCalls.seq++; }
  if (!memCalls.notes && !memCalls.loading && !memCalls.failed) void memCallsLoad(pid);
  return memCalls.notes;
}
async function memCallsLoad(pid) {
  const seq = ++memCalls.seq;
  memCalls.loading = true;
  memCalls.failed = false;
  try {
    const r = await api(`/api/memory/${encodeURIComponent(pid)}`);
    if (seq !== memCalls.seq || memCalls.pid !== pid) return;
    memCalls.notes = memoryNotes(r);
  } catch (err) {
    if (seq !== memCalls.seq) return;
    // a failed load (offline, a restart, 401, 404) keeps what the cards show and is not tried again by rendering them
    // (memCallNotes): the next change does (syncMemChip's signature, a decision, sessionOpen)
    memCalls.failed = true;
  }
  memCalls.loading = false;
  memCallsRender();
}
/** A change's answer (the project's notes after it): the cards follow at once. */
function memCallsTake(pid, body) {
  if (memCalls.pid !== pid) return;
  memCalls.seq++;
  memCalls.loading = false;
  memCalls.failed = false;
  memCalls.notes = memoryNotes(body);
  memCallsRender();
}
function memCallsRender() {
  for (const card of $("log").querySelectorAll("details.tool[data-mem-call]")) {
    const body = card.querySelector(":scope > .tool-body");
    if (card.__item && body) memCallCard(card, card.__item, body);
  }
}
const MEM_CALL_HEAD = { add: "mem.call.add", update: "mem.call.update", remove: "mem.call.remove" };
/** The part of a remember card under the call (the "toolCard" hook; again whenever the notes change). */
function memCallCard(n, item, body) {
  if (item.name !== "remember" || !item.memory || !current) return;
  const pid = currentProjectId();
  if (!pid) return;
  n.dataset.memCall = String(item.memory.id);
  const st = memoryCallState(item.memory, memCallNotes(pid));
  if (!st) return;
  const busy = memCalls.busy === item.memory.id, msg = memCalls.msg && memCalls.msg.id === item.id ? memCalls.msg.fn() : "";
  // the line's badge (fillTool rebuilds the summary: put back each time)
  const sm = n.querySelector(":scope > summary");
  let badge = sm && sm.querySelector(":scope > .mem-call-badge");
  if (st.state === "loading") { if (badge) badge.remove(); }
  else if (sm) {
    if (!badge) { badge = el("span", "badge mem-call-badge"); const chev = sm.querySelector(":scope > .chev"); if (chev) chev.before(badge); else sm.append(badge); }
    badge.dataset.state = st.state;
    badge.textContent = t(`mem.call.badge.${st.state}`);
  }
  const sig = `${I18N.locale()}\u0000${JSON.stringify(st)}\u0000${busy}\u0000${msg}`;
  let box = body.querySelector(":scope > .mem-call");
  if (box && box.__sig === sig) return;
  if (st.state === "loading") { if (box) box.remove(); return; }
  if (!box) { box = el("div", "mem-call"); body.prepend(box); }
  box.__sig = sig;
  box.dataset.state = st.state;
  const parts = [];
  if (st.state === "waiting") {
    // the decision waits: the card opens for it (unless the user folded it by hand)
    if (!n.dataset.user) n.open = true;
    parts.push(el("p", "mem-call-head", t(MEM_CALL_HEAD[st.what], { id: item.memory.id })));
    if (st.what === "update") parts.push(el("del", "mem-call-text mem-call-old", st.old));
    parts.push(el("p", "mem-call-text", st.text));
    const acts = [["approve", "mem.approve", "btn-primary"], ...(st.what === "add" ? [["edit", "mem.edit", "btn-outline"]] : []), ["reject", "mem.reject", "btn-outline"]];
    const row = el("div", "sme-actions");
    for (const [act, key, cls] of acts) {
      const b = el("button", `btn btn-sm ${cls}`, t(key));
      b.type = "button";
      b.dataset.memCallAct = act;
      b.disabled = busy;
      b.onclick = () => { if (memCalls.busy) return; if (act === "edit") openMemory(pid, item.memory.id); else void memCallAct(n, item, st.note, act); };
      row.appendChild(b);
    }
    parts.push(row);
  } else {
    parts.push(el("p", "mem-call-outcome", t(`mem.call.${st.state}`)));
    if (st.text && st.state !== "kept" && st.state !== "replaced") parts.push(el("p", "mem-call-text", st.text));
  }
  if (msg) { const m = el("p", "pv-meta error mem-call-msg", msg); m.setAttribute("role", "alert"); parts.push(m); }
  box.replaceChildren(...parts);
}
App.on("toolCard", memCallCard, 53);
/** Approve / Reject under the call: the same requests as the tab, saying what the owner saw (memoryExpect). */
async function memCallAct(n, item, note, act) {
  const pid = currentProjectId(), id = item.memory.id;
  if (!pid || memCalls.busy) return;
  memCalls.busy = id;
  memCalls.msg = null;
  memCallsRender();
  try {
    const r = await api(`/api/memory/${encodeURIComponent(pid)}/${id}`, { method: "POST", body: JSON.stringify({ action: act === "reject" ? "discard" : "approve", expect: memoryExpect(note) }) });
    memCalls.busy = 0;
    memCallsTake(pid, r);
    if (memPid === pid && !memBusy && !memEditId) memData = memoryView(r);
  } catch (err) {
    memCalls.busy = 0;
    if (!(err.message === "unauthorized" && !err.code)) memCalls.msg = { id: item.id, fn: memFailed(err) };
    // something else waits by now (or it is gone): the card shows what is there now
    if (err.code === "memory_changed" || err.code === "no_such_memory") void memCallsLoad(pid);
    memCallsRender();
  }
  // the buttons are gone: the focus goes to the card's line
  const sm = n.isConnected && n.querySelector(":scope > summary");
  if (sm && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) sm.focus();
}
// another session (maybe another project): the cache starts again with the cards that come
App.on("sessionOpen", () => { memCalls.pid = ""; memCalls.notes = null; memCalls.loading = false; memCalls.failed = false; memCalls.seq++; memCalls.busy = 0; memCalls.msg = null; }, 193);
