"use strict";
// ---- Settings > SSH (Stage 3.9f, D166; the wiki's SSH remote projects design §9, §4.4, src/features/ssh.ts) ---------------
// The SSH hosts remote projects live on. One card per host: its name, destination, OS (Windows: its shell), its state
// (connected · not connected · connecting · waiting for a login answer · failed with the next try · blocked, with why and
// how to fix it: lib.d sshStateLine), the red "no sandbox" line, and its buttons (connect / retry, answer, check the host
// key, approve the new settings, disconnect, install the public key on a host that took a password, edit, remove). The add
// card (#ssh-add) takes one destination box (an alias of ~/.ssh/config or user@host:port, split by sshParseDest; the
// aliases as suggestions), a name and the advanced fields (runtime, channels, idle minutes, a Windows host's shell); its
// check resolves the destination (POST /api/ssh/resolve: what ssh -G says, no connection) and shows it in #confirm
// (sshSummaryBody: no sandbox, auth off, the owner's ProxyCommand), then saves with the hash it showed (409 ssh_stale: the
// dialog opens again on the new summary); the server tests at once and a first-time host key opens the key check
// (POST .../scan, #confirm with each fingerprint, POST .../trust with the ones shown). A login question (`event:
// ssh-auth`, every tab) is the ssh-auth dialog, above every other one (z-index): the host's question as text, a password
// field unless the host echoes, Send / Cancel, the seconds left; the typed answer leaves the DOM the moment it is sent,
// and another tab's answer closes it ({id, done}). Closing it without an answer (Esc, Back, another dialog opening) only
// puts it aside: the host's card offers [Answer] until it expires. Elsewhere: the folder picker's remote group (the
// pickerPlaces hook: a host's folders through GET /api/fs?host=), the session header's host chip (#ssh-chip: the open
// session's project's host and its state; it opens this tab at its card), a line in Settings > Projects. Every string a
// server or a host sends (names, prompts, paths, errors) is set as text, never as markup; colours come from data-*
// attributes and css.d/ssh.css (CSP: no .style). Registrations (design §11.4, §11.6): settingsPane ssh, settingsTab 19,
// sessionOpen 199, relocalize 299, pickerPlaces 19, SSE ssh 159 / extensions 169 / open 179 / ssh-auth 189 (both
// streams), the overlay ssh-auth (login 79, hashchange 39, open:overlay 29, settings 49, open:settings 59).
const { sshView, sshMerge, sshSummaryOf, sshDestText, sshDraftBody, sshEditDraft, sshEditBody, sshStateLine, sshPlatformText, sshSummaryBody, sshKeyBody, sshInstallKeyBody, sshAuthOf, sshTimeLeft, sshAnswerFits, sshProjectHost, sshPickerHosts, sshVisible } = window.PiaynLib;
let sshData = null, sshBusy = false, sshSeq = 0, sshMsg = null, sshLoadFailed = false, sshLoading = false, sshFailedAt = 0;
let sshFailCode = "", sshFailParams = null;
/**
 * The "ssh" switch as last seen (null: not yet; GET /api/extensions, `event: extensions`, GET /api/ssh's enabled). Off by
 * default: the picker and Settings > Projects ask for the host list only while it is on (or a remote project exists),
 * so with SSH off they send no SSH request at all.
 */
let sshSwitchOn = null, sshSwitchAsked = false;
/** The add card's draft ({dest, name, runtime, channels, idle, shell, adv, err}) and the card being edited (sshEditDraft + err). */
let sshAdd = null, sshEdit = null;
/** ~/.ssh/config's aliases (GET /api/ssh/aliases, once per add card), the add form's suggestions. */
let sshAliases = null;
/** The card a link asked for (openSshHost): scrolled into view at the next render with the list. */
let sshWant = null;
/** Hosts with a request of their own in flight (their buttons are off; the other cards stay usable). */
const sshHostBusy = new Set();
/** Hosts this tab added: their first "host_key_unknown" opens the key check by itself (design §9, Q8). */
const sshAutoKey = new Set();
/** The login questions that wait (id -> sshAuthOf), and the ones put aside without an answer (no reopening by themselves). */
const sshPrompts = new Map(), sshParked = new Set();
/** The open login dialog: {q, opener, prevInert, timer, sending, input} or null; its nodes (built once). */
let sshAsk = null, sshAskDom = null;
const sshShown = () => page === "settings" && settingsTab === "ssh";
const sshHostById = (id) => (sshData && sshData.hosts.find((h) => h.id === id)) || null;
const sshPath = (id, verb) => `/api/ssh/hosts/${encodeURIComponent(id)}${verb ? `/${verb}` : ""}`;
function setSshMsg(fn, kind) {
  sshMsg = fn ? { fn, kind } : null;
  const m = $("ssh-msg");
  m.hidden = !fn;
  sshSetText(m, fn ? fn() : "");
  m.className = `pv-meta ${kind || ""}`.trim();
}
/** A live region's text: set only when it changes, so a render does not announce it again. */
function sshSetText(n, text) { if (n.textContent !== text) n.textContent = text; }
const sshErrText = (code, params, message) => requestErrorText(code, message || "", params || undefined);
const sshFailed = (err) => () => (err.code ? sshErrText(err.code, err.params, err.message) : t("ssh.failed"));
/** A host's buttons are off while any change of the tab or one of that host's is in flight. */
const sshDis = (h) => sshBusy || (!!h && sshHostBusy.has(h.id));
function sshBtn(key, text, cls, run, disabled, iconName) {
  const b = el("button", `btn btn-sm ${cls}`);
  b.type = "button";
  b.dataset.uiKey = key;
  if (iconName) b.appendChild(icon(iconName));
  b.appendChild(el("span", "", text));
  b.disabled = !!disabled;
  b.onclick = () => { if (!b.disabled) void run(b); };
  return b;
}
/** A labelled field: the label, the control, a hint or the field's error (role=alert). */
function sshField(labelText, control, hint, error) {
  const f = el("div", "field ssh-field");
  f.append(el("span", "field-label", labelText), control);
  if (error) { const e = el("p", "field-hint ssh-hint-error", error); e.setAttribute("role", "alert"); f.appendChild(e); }
  else if (hint) f.appendChild(el("p", "field-hint", hint));
  return f;
}
/** The real input of a uiInput box (its first INPUT child). */
const sshInputOf = (box) => [...box.childNodes].find((n) => n.nodeName === "INPUT") || null;

// ---- render
function sshFocusKey() {
  const a = document.activeElement;
  if (!a || !$("st-ssh").contains(a) || !a.dataset || !a.dataset.uiKey) return null;
  let from = null, to = null;
  try { from = a.selectionStart; to = a.selectionEnd; } catch {}
  return { key: a.dataset.uiKey, from, to };
}
function sshRestoreFocus(k) {
  if (!k) return;
  const n = $("st-ssh").querySelector(`[data-ui-key="${CSS.escape(k.key)}"]`);
  if (!n || n.disabled) return;
  n.focus();
  if (typeof k.from === "number") { try { n.setSelectionRange(k.from, k.to); } catch {} }
}
function renderSsh() {
  const keep = sshFocusKey();
  $("ssh-title").textContent = t("ssh.title");
  $("ssh-lede").textContent = t("ssh.lede");
  $("ssh-add-label").textContent = t("ssh.add");
  $("ssh-add-btn").disabled = sshBusy || !(sshData && sshData.enabled);
  $("ssh-add-btn").setAttribute("aria-expanded", String(!!sshAdd));
  const off = $("ssh-off");
  off.hidden = !(sshData && !sshData.enabled);
  if (!off.hidden) {
    const go = el("button", "link-btn", t("ssh.offGo"));
    go.type = "button";
    go.onclick = () => openExtension("ssh");
    off.replaceChildren(el("span", "", t("ssh.off")), go);
  }
  sshRenderAdd();
  sshRenderList();
  setSshMsg(sshMsg && sshMsg.fn, sshMsg && sshMsg.kind);
  sshRestoreFocus(keep);
  if (sshWant && sshData) {
    const card = $("ssh-list").querySelector(`[data-ssh-id="${CSS.escape(sshWant)}"]`);
    sshWant = null;
    if (card) { card.scrollIntoView({ block: "nearest" }); const b = card.querySelector("button:not([disabled])"); if (b) b.focus({ preventScroll: true }); }
  }
}
function sshRenderList() {
  const list = $("ssh-list");
  if (!sshData) { list.replaceChildren(el("p", "field-hint", t(sshLoadFailed ? "ssh.loadFailed" : "ssh.loading"))); return; }
  list.replaceChildren(...(sshData.hosts.length ? sshData.hosts.map(sshCard) : [el("p", "field-hint ssh-empty", t("ssh.none"))]));
}
/** The login questions of a host that wait (the newest last). */
const sshWaiting = (id) => [...sshPrompts.values()].filter((q) => q.hostId === id);
function sshCard(h) {
  if (sshEdit && sshEdit.id === h.id) return sshEditForm(h);
  const st = sshStateLine(h, !!sshData.enabled, sshWaiting(h.id).length > 0);
  const card = el("section", "card st-card ssh-card");
  card.dataset.sshId = h.id;
  card.dataset.tone = st.tone;
  const name = el("h4", "card-title ssh-name", h.name);
  name.id = `ssh-h-${h.id}`;
  card.setAttribute("aria-labelledby", name.id);
  const head = el("div", "ssh-card-head");
  head.append(name, el("code", "pill ssh-dest", sshVisible(sshDestText(h))));
  const os = sshPlatformText(h);
  if (os) {
    const c = el("span", "pill ssh-os");
    c.dataset.os = h.platform.os;
    c.append(icon("monitor"), el("span", "", os));
    head.appendChild(c);
  }
  head.appendChild(el("span", "ssh-spacer"));
  const status = el("span", "ssh-status");
  status.dataset.tone = st.tone;
  status.append(el("span", "ssh-dot"), el("span", "ssh-status-text", st.text));
  head.appendChild(status);
  card.appendChild(head);
  const warn = el("p", "ssh-nosandbox");
  warn.append(icon("triangle-alert"), el("span", "", t("ssh.noSandbox")));
  card.appendChild(warn);
  const meta = el("p", "field-hint ssh-meta");
  meta.appendChild(el("span", "", t("ssh.projects", { count: h.projects })));
  if (h.runtime) meta.append(el("span", "ssh-meta-k", t("ssh.f.runtime")), el("code", "ssh-mono", sshVisible(h.runtime)));
  card.appendChild(meta);
  if (st.fix) card.appendChild(el("p", "field-hint ssh-fix", st.fix));
  if (st.actions.includes("installKey")) card.appendChild(el("p", "field-hint ssh-ik-hint", t("ssh.ik.hint")));
  const acts = el("div", "ssh-actions");
  const dis = sshDis(h);
  const primary = (a) => (a === st.actions[0] && st.state !== "ready" ? "btn-primary" : "btn-outline");
  for (const a of st.actions) {
    if (a === "connect") acts.appendChild(sshBtn(`connect:${h.id}`, t("ssh.connect"), primary(a), () => sshTest(h), dis, "log-in"));
    else if (a === "retry") acts.appendChild(sshBtn(`retry:${h.id}`, t("ssh.retry"), primary(a), () => sshTest(h), dis, "rotate-ccw"));
    else if (a === "answer") acts.appendChild(sshBtn(`answer:${h.id}`, t("ssh.answer"), "btn-primary", () => sshAnswerHost(h), false, "key"));
    else if (a === "hostKey") acts.appendChild(sshBtn(`hostKey:${h.id}`, t("ssh.hostKey"), primary(a), () => sshHostKey(h), dis, "shield-check"));
    else if (a === "approve") acts.appendChild(sshBtn(`approve:${h.id}`, t("ssh.approve"), primary(a), () => sshApprove(h), dis, "shield-check"));
    else if (a === "disconnect") acts.appendChild(sshBtn(`disconnect:${h.id}`, t("ssh.disconnect"), "btn-outline", () => sshVerb(h, "disconnect", () => t("ssh.disconnected", { name: h.name })), dis, "log-out"));
    else if (a === "installKey") acts.appendChild(sshBtn(`installKey:${h.id}`, t("ssh.installKey"), "btn-outline", () => sshInstallKey(h), dis, "key"));
  }
  acts.appendChild(el("span", "ssh-spacer"));
  acts.appendChild(sshBtn(`edit:${h.id}`, t("ssh.edit"), "btn-ghost", () => sshStartEdit(h), dis, "pencil"));
  acts.appendChild(sshBtn(`remove:${h.id}`, t("ssh.remove"), "btn-ghost ssh-remove", () => sshRemove(h), dis, "trash"));
  card.appendChild(acts);
  return card;
}
/** The add card: the destination (with the aliases as suggestions), a name, and the advanced fields behind a toggle. */
function sshRenderAdd() {
  const box = $("ssh-add");
  box.hidden = !sshAdd;
  if (!sshAdd) { box.replaceChildren(); return; }
  const d = sshAdd, err = d.err, errFor = (f) => (err && err.field === f ? sshErrText(err.error, err.params) : "");
  const kids = [el("h4", "card-title", t("ssh.addTitle"))];
  kids.push(sshField(t("ssh.f.dest"), uiInput({ key: "add-dest", value: d.dest, oninput: (v) => { d.dest = v; d.err = null; sshRenderAliases(); }, placeholder: t("ssh.f.destPh"), mono: true, lead: "remote", label: t("ssh.f.dest"), invalid: !!errFor("dest"), disabled: sshBusy }), t("ssh.f.destHint"), errFor("dest")));
  const al = el("div", "ssh-aliases");
  al.id = "ssh-aliases";
  kids.push(al);
  kids.push(sshField(t("ssh.f.name"), uiInput({ key: "add-name", value: d.name, oninput: (v) => { d.name = v; }, placeholder: t("ssh.f.namePh"), label: t("ssh.f.name"), invalid: !!errFor("name"), disabled: sshBusy }), t("ssh.f.nameHint"), errFor("name")));
  const adv = sshBtn("add-adv", t("ssh.advanced"), "btn-ghost ssh-adv", () => { d.adv = !d.adv; renderSsh(); }, sshBusy, d.adv ? "chevron-down" : "chevron");
  adv.setAttribute("aria-expanded", String(!!d.adv));
  kids.push(adv);
  if (d.adv) kids.push(sshAdvanced(d, "add", errFor, sshBusy, true));
  const acts = el("div", "ssh-actions");
  acts.append(sshBtn("add-cancel", t("ssh.cancel"), "btn-outline", () => sshAddClose(), sshBusy), sshBtn("add-check", t("ssh.check"), "btn-primary", () => sshAddSubmit(), sshBusy, "shield-check"));
  kids.push(acts);
  box.replaceChildren(...kids);
  sshRenderAliases();
}
/** The runtime, channels and idle minutes fields, and (`windows`) the shell choice: the add card's and the edit form's. */
function sshAdvanced(d, key, errFor, disabled, windows) {
  const g = el("div", "ssh-grid");
  g.appendChild(sshField(t("ssh.f.runtime"), uiInput({ key: `${key}-runtime`, value: d.runtime, oninput: (v) => { d.runtime = v; }, placeholder: t("ssh.f.runtimePh"), mono: true, label: t("ssh.f.runtime"), invalid: !!errFor("runtime"), disabled }), t("ssh.f.runtimeHint"), errFor("runtime")));
  g.appendChild(sshField(t("ssh.f.channels"), uiInput({ key: `${key}-channels`, value: d.channels, oninput: (v) => { d.channels = v; }, placeholder: "8", type: "number", min: 1, max: 64, label: t("ssh.f.channels"), invalid: !!errFor("channels"), disabled }), t("ssh.f.channelsHint"), errFor("channels")));
  g.appendChild(sshField(t("ssh.f.idle"), uiInput({ key: `${key}-idle`, value: d.idle, oninput: (v) => { d.idle = v; }, placeholder: "10", type: "number", min: 1, max: 480, label: t("ssh.f.idle"), invalid: !!errFor("idle"), disabled }), t("ssh.f.idleHint"), errFor("idle")));
  if (windows) {
    const seg = uiSeg(`${key}-shell`, t("ssh.f.shell"), [["auto", t("ssh.shell.auto")], ["bash", "bash"], ["pwsh", "pwsh"], ["powershell", "powershell"]], d.shell || "auto", (v) => { d.shell = v; renderSsh(); }, disabled);
    g.appendChild(sshField(t("ssh.f.shell"), seg, t("ssh.f.shellHint"), errFor("shell")));
  }
  return g;
}
/** The aliases that start with what is typed (at most 8), as buttons that fill the box. */
function sshRenderAliases() {
  const box = $("ssh-aliases");
  if (!box || !sshAdd) return;
  const typed = sshAdd.dest.trim().toLowerCase();
  const list = (sshAliases || []).filter((a) => a.toLowerCase().startsWith(typed) && a.toLowerCase() !== typed).slice(0, 8);
  box.hidden = !list.length;
  box.replaceChildren(...list.map((a) => {
    const b = el("button", "chip ssh-alias", a);
    b.type = "button";
    b.disabled = sshBusy;
    b.onclick = () => { sshAdd.dest = a; sshAdd.err = null; renderSsh(); const n = $("st-ssh").querySelector('[data-ui-key="add-dest"]'); if (n) n.focus(); };
    return b;
  }));
  if (list.length) box.setAttribute("aria-label", t("ssh.aliases"));
}
function sshEditForm(h) {
  const d = sshEdit, err = d.err, errFor = (f) => (err && err.field === f ? sshErrText(err.error, err.params) : "");
  const card = el("section", "card st-card ssh-card ssh-editing");
  card.dataset.sshId = h.id;
  const title = el("h4", "card-title ssh-name", t("ssh.editTitle", { name: h.name }));
  title.id = `ssh-h-${h.id}`;
  card.setAttribute("aria-labelledby", title.id);
  card.append(title, el("code", "pill ssh-dest", sshVisible(sshDestText(h))));
  card.appendChild(sshField(t("ssh.f.name"), uiInput({ key: `edit-name:${h.id}`, value: d.name, oninput: (v) => { d.name = v; }, label: t("ssh.f.name"), invalid: !!errFor("name"), disabled: sshDis(h) }), t("ssh.f.destFixed"), errFor("name")));
  card.appendChild(sshAdvanced(d, `edit:${h.id}`, errFor, sshDis(h), !!(h.platform && h.platform.os === "windows")));
  const acts = el("div", "ssh-actions");
  acts.append(sshBtn(`edit-cancel:${h.id}`, t("ssh.cancel"), "btn-outline", () => { sshEdit = null; renderSsh(); }, sshDis(h)), sshBtn(`edit-save:${h.id}`, t("ssh.save"), "btn-primary", () => sshSaveEdit(h), sshDis(h)));
  card.appendChild(acts);
  return card;
}

// ---- requests
/**
 * One request of the tab: POST `body` (GET when null and opts.get) to `path`. `host`: only that card's buttons are off
 * meanwhile, else the whole tab's. `done(answer)`: the line it leaves. Returns the answer (undefined: it failed;
 * sshFailCode / sshFailParams say why, and the line says it unless opts.quiet).
 */
async function sshCall(path, body, done, opts = {}) {
  const h = opts.host || null;
  if (h) sshHostBusy.add(h.id); else sshBusy = true;
  sshFailCode = "";
  sshFailParams = null;
  if (sshShown()) renderSsh();
  let r;
  try {
    r = await api(path, opts.get ? {} : { method: "POST", body: JSON.stringify(body || {}) });
    const answer = r;
    if (done) setSshMsg(() => done(answer), "ok");
  } catch (err) {
    r = undefined;
    sshFailCode = err.code || "";
    sshFailParams = err.params && typeof err.params === "object" ? err.params : null;
    if (!(err.message === "unauthorized" && !err.code) && !opts.quiet) setSshMsg(sshFailed(err), "error");
  }
  if (h) sshHostBusy.delete(h.id); else sshBusy = false;
  if (sshShown()) renderSsh();
  return r;
}
async function loadSsh() {
  if (sshBusy || sshEdit) return; // (nothing under an open edit or a change in flight; the add card's draft survives a load)
  await sshFetch();
}
/** GET the list now; then the tab, the session chip, the open picker's places and the projects tab's line follow. */
// (Stage 4.8g, D243) The `ssh` events heard while it was on its way (sshHeard) are merged into the answer again: one the
// server made before them would take back a host's state (its rev is the same: a state change does not move it) until
// the next event; one that says the list changed brings the list again.
const sshHeard = [];
// (Stage 5.1p) A load that a newer one overtook (its answer dropped) ends when the newest has its answer: the caller that
// awaited it reads the list next (sshTest's "connected" line, after the probe's event loaded the list again).
let sshLatest = Promise.resolve();
function sshFetch() {
  const p = sshLoad();
  sshLatest = p;
  return p;
}
async function sshLoad() {
  const seq = ++sshSeq;
  sshLoading = true;
  sshHeard.length = 0;
  let again = false;
  try {
    const r = await api("/api/ssh");
    if (seq !== sshSeq) return sshLatest;
    sshData = sshView(r);
    for (const ev of sshHeard.splice(0)) { const m = sshMerge(sshData, ev); if (m.reload) again = true; else sshData = m.view; }
    sshSwitchOn = sshData.enabled;
    sshLoadFailed = false;
    sshFailedAt = 0;
  } catch (err) {
    if (seq !== sshSeq) return sshLatest;
    if (err.message === "unauthorized" && !err.code) return;
    sshLoadFailed = true;
    sshFailedAt = Date.now();
  } finally { if (seq === sshSeq) sshLoading = false; }
  sshAfterChange([]);
  if (again) void sshFetch();
}
/**
 * The host list for what shows outside the tab (the picker's group, the projects tab's line, the session chip), loaded
 * when it is missing and wanted: a remote project exists, or the switch is on (asked once with GET /api/extensions;
 * no "ssh" row: off). A failed load is not tried again for 30 s.
 */
async function sshEnsure() {
  if (sshData || sshLoading || (sshFailedAt && Date.now() - sshFailedAt < 30_000)) return;
  const remote = projects.some((p) => sshProjectHost(p));
  if (!remote && sshSwitchOn === null && !sshSwitchAsked) {
    sshSwitchAsked = true;
    try {
      const r = await extSwitches(); // (the one a stream's open may have under way, Stage 5.3k)
      const row = r && Array.isArray(r.extensions) ? r.extensions.find((x) => x && x.id === "ssh") : null;
      sshSwitchOn = !!(row && row.on === true);
    } catch { sshSwitchAsked = false; return; }
  }
  if (remote || sshSwitchOn) await sshFetch();
}
/** After the list changed (a GET, an event): what shows it draws again, and a host this tab added may need its key check. */
function sshAfterChange(changed) {
  if (sshShown()) renderSsh();
  sshSyncChip();
  sshSyncProjectsNote();
  if (typeof pk !== "undefined" && pk) renderPlaces();
  // (Stage 3.9g) a remote project's availability and reason follow its host's state (GET /api/projects decides them):
  // the sidebar's rows load again when a host of one of them changed, not only at the next session list refresh
  if (changed.some((id) => projects.some((p) => { const host = sshProjectHost(p); return !!host && host.id === id; }))) loadProjects().then(renderSessions).catch(() => {});
  for (const id of changed) {
    const h = sshHostById(id);
    if (!h || !sshAutoKey.has(id)) continue;
    if (h.state === "ready") sshAutoKey.delete(id);
    else if (h.state === "latched" && h.reason === "host_key_unknown") { sshAutoKey.delete(id); void sshHostKey(h); }
  }
}
App.settingsPane("ssh", { load: loadSsh }); // (a catch-up on focus too: nothing while an edit or a change is open)
function sshAddOpen() {
  if (sshAdd) { const n = $("st-ssh").querySelector('[data-ui-key="add-dest"]'); if (n) n.focus(); return; }
  sshAdd = { dest: "", name: "", runtime: "", channels: "", idle: "", shell: "auto", adv: false, err: null };
  renderSsh();
  const n = $("st-ssh").querySelector('[data-ui-key="add-dest"]');
  if (n) n.focus();
  if (sshAliases === null) void sshLoadAliases();
}
function sshAddClose() {
  sshAdd = null;
  renderSsh();
  $("ssh-add-btn").focus();
}
async function sshLoadAliases() {
  sshAliases = [];
  try {
    const r = await api("/api/ssh/aliases");
    const list = Array.isArray(r) ? r : r && Array.isArray(r.aliases) ? r.aliases : [];
    sshAliases = list.filter((a) => typeof a === "string" && a.length <= 255 && !/[\p{Cc}\p{Cf}\s]/u.test(a)).slice(0, 500);
  } catch {}
  sshRenderAliases();
}
/** The field an error code belongs to (the add and edit forms). */
const sshFieldOf = (code) => ({ bad_dest: "dest", bad_user: "dest", bad_port: "dest", host_exists: "dest", bad_host_name: "name", bad_runtime: "runtime", bad_channels: "channels", bad_idle: "idle", bad_host_shell: "shell" })[code] || "";
/**
 * Add: the form's fields checked here first; the destination resolved (no connection) and shown in #confirm; then saved
 * with the hash shown (409 ssh_stale: what ssh -G says changed meanwhile — the dialog opens again on the new summary).
 */
async function sshAddSubmit() {
  const d = sshAdd;
  if (!d || sshBusy) return;
  const r = sshDraftBody(d);
  if (r.error) { d.err = r; renderSsh(); const n = $("st-ssh").querySelector(`[data-ui-key="add-${r.field}"]`); if (n) n.focus(); return; }
  for (let tries = 0; tries < 3; tries++) {
    const answer = await sshCall("/api/ssh/resolve", r.resolve, null);
    if (!answer) { if (sshFieldOf(sshFailCode) && sshAdd === d) { d.err = { error: sshFailCode, params: sshFailParams, field: sshFieldOf(sshFailCode) }; renderSsh(); } return; }
    const summary = sshSummaryOf(answer);
    if (!summary) { setSshMsg(() => t("ssh.failed"), "error"); return; }
    const shown = sshDestText({ ...r.body, user: r.body.user || null, port: r.body.port || null });
    const yes = await confirmDanger({
      title: () => t("ssh.cf.titleAdd", { dest: sshVisible(shown) }),
      body: () => sshSummaryBody(summary, { auth: sshData ? sshData.auth : "off" }),
      ok: () => t("ssh.cf.add"), cancel: () => t("ssh.cancel"),
    });
    if (!yes || sshAdd !== d) return;
    const made = await sshCall("/api/ssh/hosts", { ...r.body, expect: summary.hash }, null);
    if (!made && sshFailCode === "ssh_stale") { setSshMsg(() => t("ssh.stale"), "warn"); continue; }
    if (!made) { if (sshFieldOf(sshFailCode)) { d.err = { error: sshFailCode, params: sshFailParams, field: sshFieldOf(sshFailCode) }; renderSsh(); } return; }
    const id = typeof made.id === "string" ? made.id : made.host && typeof made.host.id === "string" ? made.host.id : "";
    if (id) sshAutoKey.add(id);
    sshAdd = null;
    const label = r.body.name || shown;
    setSshMsg(() => t("ssh.added", { name: label }), "ok");
    await sshFetch();
    $("ssh-add-btn").focus();
    return;
  }
}
/** Connect / retry (POST .../test: the latch cleared, a connection and a probe); a first-time key opens its check. */
async function sshTest(h, o = {}) {
  sshAutoKey.add(h.id); // (whatever the test ends in, a host key never seen opens its check: the person asked)
  const r = await sshCall(sshPath(h.id, "test"), null, null, { host: h });
  await sshFetch();
  const now = sshHostById(h.id);
  if (!now) return;
  if (now.state === "latched" && now.reason === "host_key_unknown" && !o.noKey && sshAutoKey.has(h.id)) { sshAutoKey.delete(h.id); await sshHostKey(now); return; }
  if (r && now.state === "ready") { sshAutoKey.delete(h.id); setSshMsg(() => t("ssh.connected", { name: now.name }), "ok"); }
}
async function sshVerb(h, verb, done, body) {
  const r = await sshCall(sshPath(h.id, verb), body || null, done, { host: h });
  if (r !== undefined) await sshFetch();
}
/**
 * The host-key check (design §9, Q8): scan (an unauthenticated connection, the ProxyJump hops first), #confirm with every
 * fingerprint, and [Trust] sends the ones shown (409 ssh_stale: the scan is older than 5 minutes or differs — once more).
 * A changed key in the owner's own known_hosts: no button, the line says to fix it in the server's terminal. Then connect.
 */
async function sshHostKey(h) {
  for (let tries = 0; tries < 2; tries++) {
    const scan = await sshCall(sshPath(h.id, "scan"), null, null, { host: h });
    if (!scan) return;
    const body = sshKeyBody(scan.keys, h.name);
    if (body.blocked) { setSshMsg(() => t("ssh.key.ownerFix", { name: h.name }), "error"); return; }
    if (body.nothing) { await sshTest(h, { noKey: true }); return; }
    const yes = await confirmDanger({
      title: () => t("ssh.key.title", { name: h.name }),
      body: () => body.rows,
      ok: () => t(body.replace ? "ssh.key.replace" : "ssh.key.trust"), cancel: () => t("ssh.cancel"),
    });
    if (!yes) return;
    const ok = await sshCall(sshPath(h.id, "trust"), { keys: body.trust, ...(body.replace ? { replace: true } : {}) }, () => t("ssh.key.trusted", { name: h.name }), { host: h });
    if (!ok && sshFailCode === "ssh_stale") { setSshMsg(() => t("ssh.stale"), "warn"); continue; }
    if (!ok) return;
    await sshTest(h, { noKey: true });
    return;
  }
}
/** config_changed (§5.3): the new summary in #confirm with the rows that moved since the approved one, then approve its hash. */
async function sshApprove(h) {
  for (let tries = 0; tries < 3; tries++) {
    const answer = await sshCall("/api/ssh/resolve", { dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) }, null, { host: h });
    const summary = sshSummaryOf(answer);
    if (!summary) return;
    const yes = await confirmDanger({
      title: () => t("ssh.cf.titleApprove", { name: h.name }),
      body: () => sshSummaryBody(summary, { auth: sshData ? sshData.auth : "off", before: h.summary }),
      ok: () => t("ssh.approveOk"), cancel: () => t("ssh.cancel"),
    });
    if (!yes) return;
    const ok = await sshCall(sshPath(h.id, "approve"), { expect: summary.hash }, () => t("ssh.approved", { name: h.name }), { host: h });
    if (!ok && sshFailCode === "ssh_stale") { setSshMsg(() => t("ssh.stale"), "warn"); continue; }
    if (ok) await sshTest(h);
    return;
  }
}
/** A host that took a password: the server user's public key into the host's authorized_keys (the fingerprint shown is sent back). */
async function sshInstallKey(h) {
  const pub = sshData && sshData.publicKey;
  if (!pub) { setSshMsg(() => sshErrText("no_public_key"), "error"); return; }
  const yes = await confirmDanger({ title: () => t("ssh.ik.title", { name: h.name }), body: () => sshInstallKeyBody(h, pub), ok: () => t("ssh.installKeyOk"), cancel: () => t("ssh.cancel"), plain: true });
  if (!yes) return;
  await sshVerb(h, "install-key", () => t("ssh.ik.done", { name: h.name }), { expect: pub.sha256 });
}
function sshStartEdit(h) {
  sshEdit = { ...sshEditDraft(h), err: null };
  renderSsh();
  const n = $("st-ssh").querySelector(`[data-ui-key="edit-name:${CSS.escape(h.id)}"]`);
  if (n) n.focus();
}
async function sshSaveEdit(h) {
  const d = sshEdit;
  if (!d || d.id !== h.id) return;
  const r = sshEditBody(h, d);
  if (r.error) { d.err = r; renderSsh(); return; }
  if (!Object.keys(r.body).length) { sshEdit = null; renderSsh(); return; }
  const ok = await sshCall(sshPath(h.id), r.body, () => t("ssh.saved", { name: r.body.name || h.name }), { host: h });
  if (!ok) { if (sshFieldOf(sshFailCode) && sshEdit === d) { d.err = { error: sshFailCode, params: sshFailParams, field: sshFieldOf(sshFailCode) }; renderSsh(); } return; }
  sshEdit = null;
  await sshFetch();
}
async function sshRemove(h) {
  const yes = await confirmDanger({ title: () => t("ssh.removeTitle", { name: h.name }), body: () => [["", t(h.projects ? "ssh.removeInUse" : "ssh.removeBody", { count: h.projects })]], ok: () => t("ssh.remove"), cancel: () => t("ssh.cancel") });
  if (!yes) return;
  const r = await sshCall(sshPath(h.id, "remove"), null, () => t("ssh.removed", { name: h.name }), { host: h });
  if (r !== undefined) { sshAutoKey.delete(h.id); await sshFetch(); }
  $("ssh-add-btn").focus();
}
/** Settings > SSH at one host's card (the session chip, the projects tab's line). */
function openSshHost(id) {
  sshWant = id || null;
  openSettings("ssh"); // (its pane's load renders the list: the card is found then)
}
$("ssh-add-btn").onclick = sshAddOpen;

// ---- the login question (`event: ssh-auth`, design §9 "the login question window", Q12): a dialog over everything (#app inert)
function sshAskBuild() {
  if (sshAskDom) return sshAskDom;
  const box = el("div", "confirm ssh-ask");
  box.id = "ssh-ask";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  const panel = el("div", "cf-panel ssh-ask-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "ssh-ask-title");
  panel.setAttribute("aria-describedby", "ssh-ask-prompt");
  const title = el("h2", "cf-title ssh-ask-title");
  title.id = "ssh-ask-title";
  const host = el("p", "ssh-ask-host");
  const prompt = el("p", "ssh-ask-prompt");
  prompt.id = "ssh-ask-prompt";
  const field = el("div", "ssh-ask-field");
  const left = el("p", "field-hint ssh-ask-left");
  const err = el("p", "pv-meta error ssh-ask-err");
  err.setAttribute("role", "alert");
  err.hidden = true;
  const acts = el("div", "cf-actions");
  const cancel = el("button", "btn btn-outline");
  cancel.type = "button";
  const send = el("button", "btn btn-primary");
  send.type = "button";
  acts.append(cancel, send);
  panel.append(title, host, prompt, field, left, err, acts);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closeSshAsk(true);
  cancel.onclick = () => { void sshAskCancel(); };
  send.onclick = () => { void sshAskSend(); };
  box.addEventListener("keydown", (e) => {
    if (!sshAsk || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSshAsk(true); return; }
    if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") { e.preventDefault(); void sshAskSend(); return; }
    if (e.key === "Tab") { // the focus stays in the panel
      const stops = [...panel.querySelectorAll("button:not([disabled]), input:not([disabled])")];
      if (!stops.length) return;
      const i = stops.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
    }
  });
  sshAskDom = { box, title, host, prompt, field, left, err, cancel, send };
  return sshAskDom;
}
/** The dialog's texts in the language shown (a question's own text is the host's, as it came). */
function sshAskLabel() {
  const s = sshAsk, d = sshAskDom;
  if (!s || !d) return;
  const h = sshHostById(s.q.hostId);
  d.title.textContent = t("ssh.ask.title");
  d.host.textContent = t("ssh.ask.host", { name: h ? h.name : s.q.hostId, dest: h ? sshVisible(sshDestText(h)) : "" });
  d.prompt.textContent = s.q.prompt || t("ssh.ask.noPrompt");
  d.cancel.textContent = t("ssh.cancel");
  d.send.textContent = t("ssh.ask.send");
  sshAskTick();
}
/** Opens a login question (another one open: it is put aside first). */
function sshOpenAsk(q) {
  const d = sshAskBuild();
  if (sshAsk) closeSshAsk(false);
  sshParked.delete(q.id);
  const a = document.activeElement;
  // the answer field: a password box unless the host echoes what is typed; its value is read once, when it is sent
  const box = uiInput({ key: "ssh-ask", value: "", oninput: () => { d.err.hidden = true; }, secret: !q.echo, label: q.prompt || t("ssh.ask.answer"), disabled: false });
  const input = sshInputOf(box);
  d.field.replaceChildren(box);
  d.err.hidden = true;
  d.send.disabled = d.cancel.disabled = false;
  sshAsk = { q, opener: a && a !== document.body ? a : null, prevInert: !!$("app").inert, timer: setInterval(sshAskTick, 1000), sending: false, input };
  sshAskLabel();
  d.box.hidden = false;
  $("app").inert = true;
  backStack.open("ssh-auth", () => closeSshAsk(false));
  if (input) input.focus();
}
/** The seconds left; at 0 the question is gone (the server forgets it too). */
function sshAskTick() {
  const s = sshAsk;
  if (!s || !sshAskDom) return;
  const sec = sshTimeLeft(s.q, Date.now());
  sshSetText(sshAskDom.left, t("ssh.ask.left", { sec }));
  if (sec > 0) return;
  sshPrompts.delete(s.q.id);
  closeSshAsk(false, true);
  setSshMsg(() => t("ssh.ask.expired"), "warn");
  if (sshShown()) renderSsh();
}
/**
 * Closes the dialog. `done`: the question is over (answered, cancelled, expired, answered in another tab); otherwise it
 * is only put aside (Esc, Back, the backdrop, another dialog opening): the host's card offers [Answer] while it waits.
 * Either way the field and anything typed in it leave the DOM.
 */
function closeSshAsk(refocus, done) {
  const s = sshAsk;
  if (!s) return;
  sshAsk = null;
  clearInterval(s.timer);
  if (s.input) s.input.value = "";
  const d = sshAskDom;
  d.field.replaceChildren();
  d.box.hidden = true;
  backStack.close("ssh-auth");
  $("app").inert = s.prevInert;
  syncInert();
  if (!done && sshPrompts.has(s.q.id)) sshParked.add(s.q.id);
  if (refocus && s.opener && s.opener.isConnected && !s.opener.closest("[inert]") && s.opener.getClientRects().length) s.opener.focus();
  if (sshShown()) renderSsh();
  // a question that came meanwhile and was not put aside shows next
  if (done) { const next = [...sshPrompts.values()].find((q) => !sshParked.has(q.id)); if (next) sshOpenAsk(next); }
}
App.overlay("ssh-auth", { close: () => closeSshAsk(false), closeOn: { login: 79, hashchange: 39, "open:overlay": 29, settings: 49, "open:settings": 59 } });
/** Send: the typed answer is taken out of the field at once (never kept, never in the URL); one POST, once. */
async function sshAskSend() {
  const s = sshAsk;
  if (!s || s.sending || !s.input) return;
  const answer = s.input.value;
  s.input.value = "";
  const d = sshAskDom;
  if (!sshAnswerFits(answer)) { d.err.hidden = false; sshSetText(d.err, t("ssh.ask.tooLong")); return; }
  s.sending = true;
  d.send.disabled = d.cancel.disabled = true;
  try {
    await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}`, { method: "POST", body: JSON.stringify({ answer }) });
    sshPrompts.delete(s.q.id);
    if (sshAsk === s) closeSshAsk(true, true);
  } catch (err) {
    if (sshAsk !== s) return;
    if (err.message === "unauthorized" && !err.code) return;
    if (err.code === "no_such_prompt") { sshPrompts.delete(s.q.id); closeSshAsk(true, true); setSshMsg(sshFailed(err), "warn"); return; }
    s.sending = false;
    d.send.disabled = d.cancel.disabled = false;
    d.err.hidden = false;
    sshSetText(d.err, sshFailed(err)());
    s.input.focus();
  }
}
async function sshAskCancel() {
  const s = sshAsk;
  if (!s || s.sending) return;
  s.sending = true;
  if (s.input) s.input.value = "";
  sshPrompts.delete(s.q.id);
  closeSshAsk(true, true);
  try { await api(`/api/ssh/auth/${encodeURIComponent(s.q.id)}/cancel`, { method: "POST", body: "{}" }); } catch {}
}
/** A host card's [Answer]: its question put aside opens again. */
function sshAnswerHost(h) {
  const q = sshWaiting(h.id).pop();
  if (q) sshOpenAsk(q);
}
/**
 * `event: ssh-auth` (every tab): a question opens the dialog (unless one is open: it waits, the card says so); {id,
 * done} closes it here too (another tab answered, cancelled, or it expired). The answer never comes back on a stream.
 */
function onSshAuth(ev) {
  const q = sshAuthOf(ev.data);
  if (!q) return;
  if (q.done) {
    sshPrompts.delete(q.id);
    sshParked.delete(q.id);
    if (sshAsk && sshAsk.q.id === q.id) closeSshAsk(false, true);
    else if (sshShown()) renderSsh();
    return;
  }
  if (sshTimeLeft(q, Date.now()) === 0) return;
  sshPrompts.set(q.id, q);
  if (!sshAsk) sshOpenAsk(q);
  else if (sshShown()) renderSsh();
}
App.onSse("ssh-auth", onSshAuth, { stream: "both", order: 189 }); // a login question, or its end (Stage 3.9f)

// ---- live state
/**
 * `event: ssh` {hosts, rev, boot}: the states merged in place (no request); a host added, edited or removed (or a missed
 * revision, another boot) loads the list again when something shows it (the tab, the session chip, the picker), else
 * the next use does.
 */
function onSshEvent(ev) {
  if (sshLoading) sshHeard.push(ev.data); // (Stage 4.8g, D243: merged into the answer on its way)
  if (!sshData) return;
  const m = sshMerge(sshData, ev.data);
  if (m.reload) {
    if (sshShown() || !sshChipNode().hidden || (typeof pk !== "undefined" && pk)) void sshFetch();
    else sshData = null;
    return;
  }
  if (m.view === sshData) return;
  sshData = m.view;
  sshAfterChange(m.changed);
}
App.onSse("ssh", onSshEvent, { stream: "both", order: 159 }); // a host's state changed (Stage 3.9f)
/** `event: extensions`: the "ssh" switch turned on or off: the banner, every card and the picker's group follow. */
function onSshSwitch(ev) {
  const body = extEventBody(ev);
  const row = body && Array.isArray(body.extensions) ? body.extensions.find((x) => x && x.id === "ssh") : null;
  if (row && typeof row.on === "boolean") sshSwitchOn = row.on;
  if (!sshData || !row || typeof row.on !== "boolean" || row.on === sshData.enabled) return;
  sshData = { ...sshData, enabled: row.on };
  if (sshShown()) void loadSsh();
  else sshAfterChange([]);
}
App.onSse("extensions", onSshSwitch, { stream: "both", order: 169 }); // the "ssh" switch (Stage 3.9f)
/** A stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again (only then). */
function onSshStreamOpen() { if (sshShown()) void loadSsh(); }
App.onSse("open", onSshStreamOpen, { stream: "both", order: 179 }); // a stream (re)opened (Stage 3.9f)
function sshRelocalized() {
  if (sshShown()) renderSsh();
  sshAskLabel();
  sshSyncChip();
  sshSyncProjectsNote();
}
App.on("relocalize", sshRelocalized, 299);

// ---- remote projects elsewhere: the session header's host chip, the picker's remote group, Settings > Projects' line
/** The open session's project's host ({id, name}) or null (a folder on this machine, or no session). */
const sshCurrentHost = () => (current ? sshProjectHost(projectById(currentProjectId())) : null);
function sshChipNode() {
  let b = $("ssh-chip");
  if (b) return b;
  b = el("button", "pill ssh-chip");
  b.id = "ssh-chip";
  b.type = "button";
  b.hidden = true;
  b.append(icon("remote"), el("span", "ssh-chip-text"), el("span", "ssh-dot"));
  b.onclick = () => { const host = sshCurrentHost(); if (host) openSshHost(host.id); };
  $("sched-chip").before(b); // (before: the pills built after the schedules one keep their places)
  return b;
}
/** The chip: the host's name and a dot in its state's tone; the title says the state. */
function sshSyncChip() {
  const host = sshCurrentHost(), b = sshChipNode();
  b.hidden = !host;
  if (!host) return;
  if (!sshData) void sshEnsure();
  const h = sshHostById(host.id);
  const st = h ? sshStateLine(h, sshData.enabled, sshWaiting(h.id).length > 0) : null;
  const name = h ? h.name : host.name;
  b.dataset.tone = st ? st.tone : "muted";
  b.querySelector(".ssh-chip-text").textContent = name;
  b.title = st ? t("ssh.chip.title", { name, state: st.text }) : t("ssh.chip.titlePlain", { name });
  b.setAttribute("aria-label", b.title);
}
function sshSessionOpened() { sshSyncChip(); }
App.on("sessionOpen", sshSessionOpened, 199);
/** The folder picker's remote group (the pickerPlaces hook): each host, its dot; a click browses its home on that host. */
function sshPickerPlaces(add) {
  if (!sshData) { void sshEnsure(); return; } // (its load draws the open picker's places again)
  add(t("ssh.picker.group"), sshPickerHosts(sshData).map((h) => {
    const b = placeBtn(h.name, "~", "remote", null, { id: h.id, name: h.name });
    const dot = el("span", "ssh-dot");
    dot.dataset.tone = h.tone;
    b.appendChild(dot);
    const full = sshHostById(h.id);
    b.title = `${h.name} · ${sshStateLine(full, true, false).text}`;
    return b;
  }));
}
App.on("pickerPlaces", sshPickerPlaces, 19);
/** Settings > Projects (the settingsTab hook): a line saying where remote projects come from, with a link to this tab. */
function sshSyncProjectsNote() {
  const list = $("sp-list");
  if (!list || !list.parentNode) return;
  let n = $("ssh-proj-note");
  if (!n) { n = el("p", "field-hint ssh-proj-note"); n.id = "ssh-proj-note"; n.hidden = true; list.before(n); }
  n.hidden = !(sshData && sshData.enabled);
  if (n.hidden) return;
  const go = el("button", "link-btn", t("ssh.projNoteGo"));
  go.type = "button";
  go.onclick = () => openSshHost(null);
  n.replaceChildren(icon("remote"), el("span", "", t("ssh.projNote", { count: sshData.hosts.length })), go);
}
function sshProjectsTab(tab) {
  if (tab !== "projects") return;
  if (!sshData) void sshEnsure();
  sshSyncProjectsNote();
}
App.on("settingsTab", sshProjectsTab, 19);
