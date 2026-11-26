"use strict";
// ---- Settings > Webhooks (Stage 3.2g; adapted from pi-pocket (MIT) web/sheets/hooks.js, src/features/webhooks.ts) ----
// Addresses other services post to; each post becomes a message to one session (the hook's instructions, then the post
// fenced as data). The list (name, kind, session, posts, the address without a generic hook's secret; Rotate secret,
// Delete) and the form (name, session, kind GitHub or generic, instructions). After a create or a rotate the #swh-made
// card shows the address (and a GitHub hook's secret) once, with Copy buttons, until Done. The session picker names
// each session as the cards do (webhookSessionName) and groups them by project (<optgroup>, projectLabel). Rotate and Delete ask first
// (confirmDanger). While a change is in flight the buttons are disabled; a failed one says why. The "webhooks" switch
// (Settings > Extensions) is off by default: the tab says so, and the hooks can be made meanwhile.
// Edit (Stage 3.4x): a card's Edit button turns that card into a form (name, session, instructions; POST
// /api/webhooks/<id> with the fields that changed; the address and the secret stay). One at a time: Edit on another card
// drops the first's draft. What is typed lives in whDraft, so a render (a catch-up on focus, relocalize 188, another
// change's answer) redraws the form with it and puts the focus back where it was.
// Gone (Stage 3.5j): a change refused with no_such_webhook (the hook deleted in another tab) loads the list again; a Save
// refused so closes its form and drops its card at once, with the reason; after it (and after a Rotate or Delete refused so)
// the focus goes to the create form's name, outside the list the reload redraws.
// Event filter (Stage 3.4y): a GitHub hook's events ("push, pull_request.opened"; empty: every event) in the create form
// (#swh-events, shown only while the kind is GitHub) and in a GitHub hook's edit form (#swh-e-events); the card's line
// says which events it takes and how many posts the filter left out (webhookMeta).
const { webhookView, webhookSecret, webhookAddress, webhookSessionName, webhookMeta, webhookEvents, webhookEventsText } = window.PiaynLib;
let whData = null, whSessions = [], whProjects = [], whBusy = false, whMade = null, whMsg = null, whLoadFailed = false, whSeq = 0;
/** The refusal code of the last change that failed ("" when it had none): a failed save puts focus on the field it names. */
let whFailCode = "";
/** The hook being edited: {id, name, session ("": not chosen), instructions, events (the text typed)}, or null. */
let whDraft = null;
/**
 * (Stage 5.6l) What a link from elsewhere asked for (a session's incoming sheet), done at the next render with the list:
 * {hook: id} its card in view and its first button focused; {session: id} the create form for that session (its picker
 * set to it, the name focused).
 */
let whWant = null;
/** Settings > Webhooks with hook `id`'s card in view and its Edit button focused (as openExtension, Stage 3.7r). */
function openWebhook(id) {
  whWant = { hook: String(id) };
  openSettings("webhooks"); // (its pane's load renders the list: the card is found then)
}
/** Settings > Webhooks with the create form set to session `sid` (its name field focused). */
function openWebhookNew(sid) {
  whWant = { session: String(sid) };
  openSettings("webhooks");
}
/** whWant, once the list is drawn: the card, or the form. */
function whTakeWant() {
  const w = whWant;
  if (!w || !whData) return;
  whWant = null;
  if (w.hook) {
    const card = $("swh-list").querySelector(`[data-hook="${CSS.escape(w.hook)}"]`);
    if (card) { card.scrollIntoView({ block: "nearest" }); card.querySelector("button:not([disabled])")?.focus({ preventScroll: true }); }
    return;
  }
  const sel = $("swh-session");
  if ([...sel.options].some((o) => o.value === w.session)) sel.value = w.session;
  $("swh-name").scrollIntoView({ block: "nearest" });
  $("swh-name").focus({ preventScroll: true });
}
function setWhMsg(fn, kind) {
  whMsg = fn ? { fn, kind } : null;
  msgLine($("swh-msg"), fn, kind);
}
const whFailed = (err) => errLine(err, "hook.saveFailed");
/** A row of buttons: [act, i18n key, class, run]. */
function whButtons(list) {
  const row = el("div", "swh-actions");
  for (const [act, key, cls, run] of list) {
    const b = el("button", `btn btn-sm ${cls}`, t(key));
    b.type = "button";
    b.dataset.whAct = act;
    b.disabled = whBusy;
    b.onclick = () => { if (!whBusy) void run(b); };
    row.appendChild(b);
  }
  return row;
}
/** One copyable value: its label, the value in a read-only box, a Copy button. */
function whCopyRow(labelKey, value, act) {
  const wrap = el("div", "field swh-copy");
  const id = `swh-copy-${act}`;
  const lab = el("label", "field-label", t(labelKey));
  lab.htmlFor = id;
  const box = el("input", "input swh-value");
  box.id = id;
  box.readOnly = true;
  box.value = value;
  box.spellcheck = false;
  box.onfocus = () => box.select();
  const row = el("div", "swh-copy-row");
  const b = el("button", "btn btn-sm btn-outline", t("hook.copy"));
  b.type = "button";
  b.dataset.whAct = act;
  b.onclick = async () => {
    const ok = await copyText(value);
    setWhMsg(() => t(ok ? "hook.copied" : "hook.copyFailed"), ok ? "ok" : "error");
  };
  row.append(box, b);
  wrap.append(lab, row);
  return wrap;
}
function renderWhMade() {
  const box = $("swh-made");
  box.hidden = !whMade;
  if (!whMade) { box.replaceChildren(); return; }
  const kids = [el("h3", "card-title", t("hook.madeTitle")), el("p", "field-hint", t("hook.madeHint"))];
  kids.push(whCopyRow("hook.url", whMade.url, "copy-url"));
  if (whMade.secret) {
    kids.push(whCopyRow("hook.secret", whMade.secret, "copy-secret"));
    kids.push(el("p", "field-hint", t("hook.githubHint")));
  }
  kids.push(whButtons([["done", "hook.done", "btn-primary", () => { whMade = null; renderWebhooks(); $("swh-name").focus(); }]]));
  box.replaceChildren(...kids);
}
/** One hook's card: its name, what it is, its address, its instructions, its buttons (the one being edited: its form). */
function whCard(h) {
  if (whDraft && whDraft.id === h.id) return whEditForm(h);
  const card = el("li", "card st-card swh-hook");
  card.dataset.hook = h.id;
  card.appendChild(el("h3", "card-title swh-name", h.name));
  const when = fullTime(h.lastAt);
  card.appendChild(el("p", "field-hint swh-meta", webhookMeta(h, when)));
  card.appendChild(el("code", "swh-addr", webhookAddress(location.origin, h)));
  if (h.instructions) card.appendChild(el("p", "swh-instr-text", h.instructions));
  card.appendChild(whButtons([
    ["edit", "hook.edit", "btn-outline", () => whStartEdit(h)],
    ["rotate", "hook.rotate", "btn-outline", () => whRotate(h)],
    ["delete", "hook.delete", "btn-outline sp-danger", () => whDelete(h)],
  ]));
  return card;
}
/**
 * A session picker's options (the create form's and an edit's): one <optgroup> per project, in the projects' order; a
 * session whose project is not known (yet) on its own, first. `extra` ({id, label}): an option before them all, for a
 * value the list does not have (an edit's hook whose session is gone: "" "Choose a session"; or one the list leaves out,
 * such as an archived session). Chooses `keep`, else `fallback`, else the first.
 */
function whSessionOptions(sel, keep, fallback, extra) {
  const opt = (s) => { const o = el("option", "", webhookSessionName(s.title, s.id)); o.value = s.id; return o; };
  const known = new Set(whProjects.map((p) => p.id));
  const opts = whSessions.filter((s) => !known.has(s.projectId)).map(opt);
  for (const p of whProjects) {
    const mine = whSessions.filter((s) => s.projectId === p.id);
    if (!mine.length) continue;
    const g = el("optgroup", "");
    g.label = projectLabel(p);
    g.append(...mine.map(opt));
    opts.push(g);
  }
  if (extra) { const o = el("option", "", extra.label); o.value = extra.id; opts.unshift(o); }
  if (!opts.length) { const o = el("option", "", t("hook.noSessions")); o.value = ""; opts.push(o); }
  sel.replaceChildren(...opts);
  const has = (id) => (extra && extra.id === id) || whSessions.some((s) => s.id === id);
  sel.value = has(keep) ? keep : has(fallback) ? fallback : (whSessions[0] || { id: "" }).id;
}
/** The card of the hook being edited: its form, drawn from whDraft (typing survives a render). */
function whEditForm(h) {
  const card = el("li", "card st-card swh-hook swh-editing");
  card.dataset.hook = h.id;
  const form = el("form", "swh-edit");
  form.id = "swh-edit";
  form.noValidate = true;
  const field = (key, input) => { const lab = el("label", "field"); lab.append(el("span", "field-label", t(key)), input); return lab; };
  const name = el("input", "input");
  name.id = "swh-e-name";
  name.type = "text";
  name.autocomplete = "off";
  name.maxLength = whData.limits.name;
  name.value = whDraft.name;
  name.oninput = () => { if (whDraft) whDraft.name = name.value; };
  name.onkeydown = (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  const session = el("select", "input");
  session.id = "swh-e-session";
  // the hook's own session stays a choice even when the list leaves it out; a gone one: "Choose a session" ("")
  const listed = whSessions.some((s) => s.id === h.session);
  // a chosen session no longer listed (deleted meanwhile; a catch-up redrew the form): the hook's own one again, and the
  // draft follows what the select shows, so Save never sends a session other than the one on screen
  whSessionOptions(session, whDraft.session, h.sessionGone ? "" : h.session, h.sessionGone ? { id: "", label: t("hook.chooseSession") }
    : listed ? null : { id: h.session, label: webhookSessionName(h.sessionTitle, h.session) });
  whDraft.session = session.value;
  session.onchange = () => { if (whDraft) whDraft.session = session.value; };
  // a GitHub hook's events, as typed (webhookEvents makes the list at Save); a generic hook has none
  let events = null;
  if (h.kind === "github") {
    events = el("input", "input");
    events.id = "swh-e-events";
    events.type = "text";
    events.autocomplete = "off";
    events.spellcheck = false;
    events.placeholder = t("hook.eventsPlaceholder");
    events.setAttribute("aria-describedby", "swh-e-events-hint");
    events.value = whDraft.events;
    events.oninput = () => { if (whDraft) whDraft.events = events.value; };
    events.onkeydown = name.onkeydown;
  }
  const instr = el("textarea", "input swh-instr");
  instr.id = "swh-e-instr";
  instr.rows = 3;
  instr.maxLength = whData.limits.instructions;
  instr.placeholder = t("hook.instructionsPlaceholder");
  instr.value = whDraft.instructions;
  instr.oninput = () => { if (whDraft) whDraft.instructions = instr.value; };
  instr.onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); form.requestSubmit(); } };
  for (const x of [name, session, events, instr]) if (x) x.disabled = whBusy;
  form.append(el("h3", "card-title", t("hook.editTitle", { name: h.name })), field("hook.name", name), field("hook.target", session));
  if (events) {
    const hint = el("p", "field-hint", t("hook.eventsHint"));
    hint.id = "swh-e-events-hint";
    form.append(field("hook.events", events), hint);
  }
  form.append(field("hook.instructions", instr), el("p", "field-hint", t("hook.editHint")),
    whButtons([["save", "hook.save", "btn-primary", () => form.requestSubmit()], ["cancel", "hook.cancel", "btn-outline", whCancelEdit]]));
  form.onsubmit = (e) => { e.preventDefault(); if (!whBusy) void whSaveEdit(h); };
  card.appendChild(form);
  return card;
}
/** Edit on a card: its form, from what the hook has now (another card's draft is dropped). */
function whStartEdit(h) {
  whDraft = { id: h.id, name: h.name, session: h.sessionGone ? "" : h.session, instructions: h.instructions, events: webhookEventsText(h.events) };
  renderWebhooks();
  $("swh-e-name").focus();
}
/** Focus on a hook's Edit button (after its form closes), or on the form to make one. */
function whFocusEdit(id) {
  const b = $("swh-list").querySelector(`[data-hook="${id}"] [data-wh-act="edit"]`);
  (b || $("swh-name")).focus();
}
function whCancelEdit() {
  const id = whDraft && whDraft.id;
  whDraft = null;
  renderWebhooks();
  whFocusEdit(id);
}
/** Save: only the fields that changed (nothing changed: the form just closes); failed: the draft stays, with why (the hook gone: the form closes). */
async function whSaveEdit(h) {
  if (!whDraft || whDraft.id !== h.id) return;
  const patch = {};
  if (whDraft.name !== h.name) patch.name = whDraft.name;
  if (whDraft.instructions !== h.instructions) patch.instructions = whDraft.instructions;
  if (whDraft.session && whDraft.session !== h.session) patch.session = whDraft.session;
  // (the list, not the text, decides: "push,issues" for "push, issues" is no change)
  if (h.kind === "github" && webhookEventsText(webhookEvents(whDraft.events)) !== webhookEventsText(h.events)) patch.events = webhookEvents(whDraft.events);
  if (patch.name !== undefined && !patch.name.trim()) { setWhMsg(() => t("err.bad_webhook_name", { max: whData.limits.name }), "error"); $("swh-e-name").focus(); return; }
  if (!Object.keys(patch).length) { whCancelEdit(); return; }
  const was = document.activeElement && document.activeElement.id;
  const r = await whChange(`/api/webhooks/${encodeURIComponent(h.id)}`, "POST", patch, () => t("hook.saved"));
  if (r) { whDraft = null; renderWebhooks(); whFocusEdit(h.id); return; }
  // the hook is gone (deleted in another tab): its form closes and its card goes now (a second Save would only fail again)
  if (whFailCode === "no_such_webhook") { whDraft = null; if (whData) whData.hooks = whData.hooks.filter((x) => x.id !== h.id); renderWebhooks(); $("swh-name").focus(); return; }
  // failed: the field the refusal names (a bad filter: the events), else the one Save was pressed from, else the name
  const back = (whFailCode === "bad_webhook_events" && $("swh-e-events")) || (/^swh-e-/.test(was || "") && $(was)) || $("swh-e-name");
  if (back) back.focus();
}
function renderWebhooks() {
  $("swh-off").hidden = !(whData && !whData.enabled);
  renderWhMade();
  const list = $("swh-list");
  // a render redraws an edit form: the focus (and the caret) goes back to the field it was in
  const a = document.activeElement;
  const back = a && /^swh-e-/.test(a.id) ? { id: a.id, from: a.selectionStart, to: a.selectionEnd } : null;
  if (!whData) list.replaceChildren(el("li", "field-hint", t(whLoadFailed ? "hook.loadFailed" : "hook.loading")));
  else if (!whData.hooks.length) list.replaceChildren(el("li", "field-hint swh-empty", t("hook.none")));
  else list.replaceChildren(...whData.hooks.map(whCard));
  const again = back && $(back.id);
  if (again && !again.disabled) {
    again.focus();
    if (typeof back.from === "number") { try { again.setSelectionRange(back.from, back.to); } catch {} }
  }
  const sel = $("swh-session");
  whSessionOptions(sel, sel.value, current, null);
  whKindShown();
  const full = !!whData && whData.hooks.length >= whData.limits.hooks;
  $("swh-name").maxLength = whData ? whData.limits.name : 60;
  $("swh-instr").maxLength = whData ? whData.limits.instructions : 2000;
  $("swh-add-ok").disabled = whBusy || !whSessions.length || full;
  $("swh-full").hidden = !full;
  if (full) $("swh-full").textContent = t("err.too_many_webhooks", { max: whData.limits.hooks });
  setWhMsg(whMsg && whMsg.fn, whMsg && whMsg.kind);
  whTakeWant();
}
/** The create form's events field and its hint: only while the kind is GitHub (a generic hook takes every post). */
function whKindShown() {
  const generic = $("swh-kind").value !== "github";
  $("swh-events-field").hidden = generic;
  $("swh-events-hint").hidden = generic;
}
async function loadWebhooks() {
  // not under a change (typing lives in the form's inputs and in whDraft, which a render keeps)
  if (whBusy) return;
  const seq = ++whSeq;
  try {
    const [r, s, p] = await Promise.all([api("/api/webhooks"), api("/api/sessions"), api("/api/projects").catch(() => ({}))]);
    if (seq !== whSeq) return;
    whData = webhookView(r);
    whSessions = (Array.isArray(s.sessions) ? s.sessions : []).filter((x) => x && typeof x.id === "string")
      .map((x) => ({ id: x.id, title: typeof x.title === "string" ? x.title : "", projectId: typeof x.projectId === "string" ? x.projectId : "" }));
    whProjects = (Array.isArray(p.projects) ? p.projects : []).filter((x) => x && typeof x.id === "string");
    whLoadFailed = false;
    // the hook being edited was deleted meanwhile (another browser tab): its draft goes, and the tab says why
    if (whDraft && !whData.hooks.some((h) => h.id === whDraft.id)) { whDraft = null; setWhMsg(() => t("err.no_such_webhook"), "error"); }
  } catch (err) { if (err.message === "unauthorized" || seq !== whSeq) return; whLoadFailed = true; whData = null; }
  renderWebhooks();
}
App.settingsPane("webhooks", { load: loadWebhooks });
/** One change, then the answer's list; `done`: the line it leaves. Returns the answer (undefined: it failed). */
async function whChange(path, method, body, done) {
  whBusy = true;
  whSeq++;
  renderWebhooks();
  let r;
  whFailCode = "";
  try {
    r = await api(path, { method, ...(body ? { body: JSON.stringify(body) } : {}) });
    whData = webhookView(r);
    if (whDraft && !whData.hooks.some((h) => h.id === whDraft.id)) whDraft = null;
    setWhMsg(done, "ok");
  } catch (err) {
    r = undefined;
    whFailCode = err.code || "";
    if (!loggedOut(err)) setWhMsg(whFailed(err), "error");
  }
  whBusy = false;
  renderWebhooks();
  // the hook was deleted meanwhile (another tab): the list again, which drops its card (and an edit's draft)
  if (whFailCode === "no_such_webhook") void loadWebhooks();
  return r;
}
async function whRotate(h) {
  const yes = await confirmDanger({ title: () => t("hook.rotateTitle"), body: () => [["", t("hook.rotateBody", { name: h.name })]], ok: () => t("hook.rotate"), cancel: () => t("hook.cancel") });
  if (!yes) return;
  const r = await whChange(`/api/webhooks/${encodeURIComponent(h.id)}/rotate`, "POST", null, () => t("hook.rotated"));
  if (r) { whMade = webhookSecret(r, location.origin); renderWebhooks(); }
  // the hook is gone: its card goes with the list whChange loads again, so the focus waits outside that list
  if (!r && whFailCode === "no_such_webhook") { $("swh-name").focus(); return; }
  const b = $("swh-made").querySelector('[data-wh-act="copy-url"]') || $("swh-list").querySelector(`[data-hook="${h.id}"] button`);
  if (b) b.focus();
}
async function whDelete(h) {
  const yes = await confirmDanger({ title: () => t("hook.deleteTitle"), body: () => [["", h.name]], ok: () => t("hook.delete"), cancel: () => t("hook.cancel") });
  if (!yes) return;
  if (whDraft && whDraft.id === h.id) whDraft = null;
  const r = await whChange(`/api/webhooks/${encodeURIComponent(h.id)}`, "DELETE", null, () => t("hook.deleted"));
  if (r && whMade && whMade.id === h.id) { whMade = null; renderWebhooks(); }
  if (!r && whFailCode === "no_such_webhook") { $("swh-name").focus(); return; } // gone: as in whRotate
  const b = $("swh-list").querySelector(".swh-hook button");
  (b || $("swh-name")).focus();
}
$("swh-add").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (whBusy) return;
  const name = $("swh-name").value;
  if (!name.trim()) { setWhMsg(() => t("err.bad_webhook_name", { max: whData ? whData.limits.name : 60 }), "error"); $("swh-name").focus(); return; }
  const kind = $("swh-kind").value;
  const r = await whChange("/api/webhooks", "POST", { name, session: $("swh-session").value, kind, instructions: $("swh-instr").value, events: kind === "github" ? webhookEvents($("swh-events").value) : [] }, () => t("hook.added"));
  if (r) {
    whMade = webhookSecret(r, location.origin);
    $("swh-name").value = "";
    $("swh-instr").value = "";
    $("swh-events").value = "";
    renderWebhooks();
    const b = $("swh-made").querySelector('[data-wh-act="copy-url"]');
    if (b) b.focus();
  } else $(whFailCode === "bad_webhook_events" && kind === "github" ? "swh-events" : "swh-name").focus();
});
$("swh-kind").addEventListener("change", whKindShown);
$("swh-instr").addEventListener("keydown", (e) => {
  if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.isComposing) { e.preventDefault(); $("swh-add").requestSubmit(); }
});
App.on("relocalize", () => { if (page === "settings" && settingsTab === "webhooks") renderWebhooks(); }, 188);
