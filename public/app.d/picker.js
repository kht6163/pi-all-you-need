// ---- the folder picker (#picker): a modal over everything (settings included; #app is inert behind it). Places (home,
// the whole computer, the projects, recent folders), a breadcrumb path bar or a typed path, the shown folder's
// subfolders (GET /api/fs; a click selects, a double click, a tap or Enter opens, Space selects), a new folder (POST
// /api/fs/mkdir). Open adds the selected (else the shown) folder as a project (POST /api/projects; an existing one is
// used as is) and starts a session in it; opened from settings ("add" mode) it only adds the project.
// Stage 3.9f (D166): a place may be on an SSH host (the "pickerPlaces" hook: app.d/ssh.js's remote group): pk.host is
// that host's id while the picker shows its folders (GET /api/fs?host=, POST /api/fs/mkdir {host}, POST /api/projects
// {host, path}), its name before the path bar and the chosen folder ("devbox:/home/u/…"); its folders never join the
// recent list (a path on another machine), and the local places go back to this machine.
const PK_RECENT = "piayn.pickerRecent", PK_HIDDEN = "piayn.pickerHidden";
let pk = null; // { mode, opener, listing, sel, asked, busy, msg: {fn, kind, create?}, pending?: {files, pasted}, homeAck?: the folder warned about (Stage 6.5i) }
let pkTyped = null; // the folder list's type-ahead state (typeAhead; pickerTypeAhead)
const pkRecent = () => { try { return pushRecent(JSON.parse(localStorage.getItem(PK_RECENT) || "[]"), ""); } catch { return []; } };
try { $("pk-hidden").checked = localStorage.getItem(PK_HIDDEN) === "1"; } catch {}
/**
 * opts.first: opened because a new session needs a project and none can take it (askForProject): "addFirst" (none
 * added) or "noneUsable"; #pk-lead says so and is the dialog's description (aria-describedby: read with the title).
 */
function openPicker(mode, opts = {}) {
  App.closeOverlays("open:picker");
  const a = document.activeElement;
  pk = { mode, opener: a && a !== document.body ? a : null, listing: null, sel: null, asked: 0, busy: false, msg: null, host: null, hostName: "", home: "" };
  // a layer (a history entry of its own): Back / the phone's back gesture closes only the picker
  backStack.open("picker", () => closePicker());
  $("picker").hidden = false;
  const lead = $("pk-lead"), panel = $("picker").querySelector(".pk-panel");
  lead.hidden = !opts.first;
  if (opts.first) {
    lead.dataset.i18n = opts.first === "noneUsable" ? "project.noneUsable" : "project.addFirst"; // a language switch refills it
    lead.textContent = t(lead.dataset.i18n);
    panel.setAttribute("aria-describedby", "pk-lead");
  } else panel.removeAttribute("aria-describedby");
  $("app").inert = true;
  $("pk-path-form").hidden = true;
  $("pk-new-form").hidden = true;
  $("pk-type").setAttribute("aria-expanded", "false");
  $("pk-mkdir").setAttribute("aria-expanded", "false");
  renderPlaces();
  renderPicker();
  $("pk-close").focus();
  pickerGo(null, { focus: true });
}
/**
 * Closes the picker. Unless Back already did, its history entry is taken off too (backStack.close); the returned promise
 * settles once that is done, so a caller that navigates next (Open: a new session's #id) does not race it.
 */
function closePicker() {
  if (!pk) return Promise.resolve();
  const o = pk.opener;
  pk = null;
  pkTyped = null;
  const popped = backStack.close("picker");
  $("picker").hidden = true;
  $("app").inert = false;
  syncInert(); // the drawer / settings state of the sidebar and the chat
  if (!focusBack(o)) {
    if (page === "settings") $(`st-tab-${settingsTab}`).focus();
    else if (!mobile.matches) text.focus();
  }
  return popped;
}
App.overlay("picker", { close: closePicker, closeOn: { login: 10, hashchange: 10 } }); // (showLogin: every overlay closes before the login form shows)
function setPkMsg(fn, kind, create) {
  if (!pk) return;
  pk.msg = fn ? { fn, kind, create } : null;
  const m = $("pk-msg");
  m.hidden = !fn;
  m.className = `pk-msg ${kind || ""}`.trim();
  if (!fn) { m.replaceChildren(); return; }
  const kids = [el("span", "", fn())];
  if (create) { // a typed path that does not exist: offer to create it
    const b = el("button", "btn btn-sm btn-outline pk-create");
    b.type = "button";
    b.append(icon("folder-plus"), el("span", "", t("picker.createIt", { path: create })));
    b.onclick = () => pickerMkdir(create);
    kids.push(b);
  }
  m.replaceChildren(...kids);
}
const pkErr = (err) => requestErrorText(err.code || "", err.message, err.params);
/** Show a folder (null: the server's default, home). A newer request drops an older answer (asked counter). */
async function pickerGo(path, opts = {}) {
  const p = pk;
  if (!p) return;
  p.homeAck = null; // (Stage 6.5i) another folder shown: a folder holding piayn's data folder is warned about again
  const my = ++p.asked;
  const q = new URLSearchParams();
  if (p.host) q.set("host", p.host);
  if (path) q.set("path", path);
  if ($("pk-hidden").checked) q.set("hidden", "1");
  $("pk-list").setAttribute("aria-busy", "true");
  if (!p.listing) $("pk-list").replaceChildren(el("p", "pk-empty", t("picker.loading")));
  try {
    const r = await api(`/api/fs?${q}`);
    if (pk !== p || my !== p.asked) return;
    showListing(r, opts);
  } catch (err) {
    if (pk !== p || my !== p.asked) return;
    $("pk-list").removeAttribute("aria-busy");
    if (loggedOut(err)) return; // showLogin closed the picker
    setPkMsg(() => pkErr(err), "error", opts.typed && err.code === "path_missing" ? String(path) : undefined);
    if (!p.listing) $("pk-list").replaceChildren();
    if (opts.typed) $("pk-path").focus();
  }
}
function showListing(r, opts = {}) {
  const p = pk;
  p.listing = r;
  p.sel = null;
  pkTyped = null; // a new folder: type-ahead starts over
  setPkMsg(null);
  if (!p.host) p.home = r.home || p.home; // (this machine's home: the Home place while a host's folders show)
  if (!p.host) { try { localStorage.setItem(PK_RECENT, JSON.stringify(pushRecent(pkRecent(), r.path))); } catch {} }
  if (opts.typed) { $("pk-path-form").hidden = true; $("pk-type").setAttribute("aria-expanded", "false"); }
  renderPlaces();
  renderPicker();
  if (opts.focus || opts.typed) focusPickerList();
}
function focusPickerList() {
  const items = [...$("pk-list").querySelectorAll(".pk-item")];
  (items.find((b) => b.tabIndex === 0) || items[0] || $("pk-up")).focus();
}
/** A place: a folder on this machine, or (`host`: {id, name}) on an SSH host (Stage 3.9f). */
function placeBtn(label, path, iconName, p, host) {
  const b = el("button", "pk-place");
  b.type = "button";
  b.dataset.path = path;
  if (p) b.append(projSq(p)); else b.append(icon(iconName));
  b.append(el("span", "pk-place-name", label));
  b.title = host ? `${host.name}:${path}` : path;
  if (pk && pk.listing && pk.listing.path === path && (pk.host || null) === (host ? host.id : null)) b.setAttribute("aria-current", "location");
  b.onclick = () => pickerAt(host || null, path);
  return b;
}
/** Show `path` on this machine (`host` null) or on an SSH host: another machine starts with no listing and no selection. */
function pickerAt(host, path) {
  if (!pk) return;
  if ((pk.host || null) !== (host ? host.id : null)) {
    pk.host = host ? host.id : null;
    pk.hostName = host ? host.name : "";
    pk.listing = null;
    pk.sel = null;
    $("pk-crumbs").replaceChildren();
  }
  pickerGo(path);
}
function renderPlaces() {
  if (!pk) return;
  const home = (!pk.host && pk.listing && pk.listing.home) || pk.home || "~", kids = [];
  const group = (title, btns) => { if (!btns.length) return; const g = el("div", "pk-places-g"); g.append(el("div", "pk-places-h", title), ...btns); kids.push(g); };
  const sect = (titleKey, btns) => group(t(titleKey), btns);
  sect("picker.places", [placeBtn(t("picker.home"), home, "home"), placeBtn(t("picker.computer"), "/", "hard-drive")]);
  sect("picker.projects", projects.filter((p) => p.available !== false && p.path).map((p) => placeBtn(projectLabel(p), p.path, "", p, p.host || null)));
  App.emit("pickerPlaces", group); // (Stage 3.9f) a feature's places: SSH's remote hosts
  // recent folders by name (the full path in the tooltip); home and / are places of their own
  const base = (x) => x.slice(x.lastIndexOf("/") + 1) || x;
  sect("picker.recent", pkRecent().filter((x) => x !== "/" && x !== home).map((x) => placeBtn(base(x), x, "clock")));
  $("pk-places").replaceChildren(...kids);
}
/** The path bar, the folder list and the footer from pk.listing (focus kept on the same entry across a rebuild). */
function renderPicker() {
  if (!pk) return;
  const p = pk, L = p.listing;
  $("pk-open").textContent = t(p.mode === "add" ? "picker.add" : "picker.open");
  if (p.msg) setPkMsg(p.msg.fn, p.msg.kind, p.msg.create);
  if (!L) { $("pk-crumbs").replaceChildren(); $("pk-up").disabled = true; syncPickerFoot(); return; }
  const a = document.activeElement, focusPath = a && a.classList && a.classList.contains("pk-item") ? a.dataset.path : null;
  const crumbs = pathCrumbs(L.path, L.home).map((c, i, all) => {
    const b = el("button", "pk-crumb", c.label);
    b.type = "button";
    b.title = c.path;
    if (i === all.length - 1) b.setAttribute("aria-current", "location");
    b.onclick = () => pickerGo(c.path);
    return b;
  });
  const parts = [];
  if (p.host) parts.push(el("span", "pk-crumb-host", `${p.hostName}:`)); // (Stage 3.9f) the host's folders
  if (p.host && !crumbs.length) parts.push(el("span", "pk-crumb", L.path)); // (a Windows host's path: no crumbs)
  crumbs.forEach((b, i) => { if (i > 0) parts.push(el("span", "pk-crumb-sep", "/")); parts.push(b); });
  $("pk-crumbs").replaceChildren(...parts);
  const last = $("pk-crumbs").lastElementChild;
  if (last) last.scrollIntoView({ block: "nearest", inline: "end" });
  $("pk-up").disabled = !L.parent;
  const dirs = Array.isArray(L.dirs) ? L.dirs : [];
  const items = dirs.map((d) => {
    const b = el("button", "pk-item");
    b.type = "button";
    b.setAttribute("role", "option");
    b.dataset.path = d.path;
    b.setAttribute("aria-selected", String(!!(p.sel && p.sel.path === d.path)));
    b.tabIndex = -1;
    const proj = d.projectId ? projectById(d.projectId) : null;
    b.append(proj ? projSq(proj, "pk-item-sq") : icon(d.link ? "link" : "folder"), el("span", "pk-item-name", d.name));
    if (proj) b.append(el("span", "pk-item-tag", projectLabel(proj)));
    // every listed folder can be opened (no deny list); a read-only one only says so in its tooltip
    b.title = d.writable === false && !proj ? `${d.path} · ${t("picker.readOnly")}` : d.path;
    return b;
  });
  if (items.length) (items.find((b) => b.dataset.path === focusPath) || items.find((b) => b.getAttribute("aria-selected") === "true") || items[0]).tabIndex = 0;
  const kids = items.length ? items : [el("p", "pk-empty", t("picker.empty"))];
  if (L.truncated) kids.push(el("p", "pk-empty", t("picker.truncated", { n: dirs.length })));
  $("pk-list").replaceChildren(...kids);
  $("pk-list").removeAttribute("aria-busy");
  if (focusPath) { const n = items.find((b) => b.dataset.path === focusPath); if (n) n.focus(); }
  syncPickerFoot();
}
App.on("relocalize", () => { if (pk) { renderPlaces(); renderPicker(); } }, 140); // the folder picker, when open
/** The footer: the folder Open would use (the selected one, else the shown one), why it cannot, the Open button. */
function pickerTarget() { return pk && (pk.sel || pk.listing); }
function syncPickerFoot() {
  const p = pk, tg = pickerTarget(), home = p && p.listing ? p.listing.home : "";
  const proj = tg && tg.projectId ? projectById(tg.projectId) : null;
  // shown right-to-left so a long path is cut at its start, never at the folder's own name; LRMs keep the slashes in place
  const on = p && p.host ? `${p.hostName}:` : ""; // (Stage 3.9f) a folder on an SSH host: "devbox:~/proj"
  $("pk-sel-path").textContent = tg ? `\u200e${on}${displayPath(tg.path, home)}\u200e` : "";
  $("pk-sel-path").title = tg ? `${on}${tg.path}` : "";
  const sq = $("pk-sel-sq");
  sq.hidden = !proj;
  if (proj) sq.dataset.color = projectColor(proj);
  const ok = !!tg;
  $("pk-sel-why").textContent = !tg ? "" : proj ? t("picker.isProject", { name: projectLabel(proj) }) : tg.writable === false ? t("picker.readOnly") : "";
  App.emit("pickerFoot", tg, p, $("pk-sel-why")); // (Stage 4.7g) a feature's note (host mode: added without a sandbox)
  $("pk-open").disabled = !ok || !!(p && p.busy);
}
function pickerSelect(b) {
  const d = pk && pk.listing && (pk.listing.dirs || []).find((x) => x.path === b.dataset.path);
  if (!d) return;
  pk.sel = pk.sel && pk.sel.path === d.path ? null : d; // a second click on the selected one clears it (Open uses the shown folder)
  for (const n of $("pk-list").querySelectorAll(".pk-item")) { n.setAttribute("aria-selected", String(!!pk.sel && n.dataset.path === pk.sel.path)); n.tabIndex = n === b ? 0 : -1; }
  syncPickerFoot();
}
// the pointer type of the press (a click is not a PointerEvent in older WebKit): a tap opens, there is no double tap on phones
let pkPointer = "";
$("pk-list").addEventListener("pointerdown", (e) => { pkPointer = e.pointerType || ""; });
$("pk-list").addEventListener("click", (e) => {
  const b = e.target.closest(".pk-item");
  if (!b) return;
  const touch = (e.pointerType || pkPointer) === "touch" && e.detail > 0; // keyboard clicks (detail 0) never count
  pkPointer = "";
  if (touch) { pickerGo(b.dataset.path, { focus: true }); return; }
  pickerSelect(b);
});
$("pk-list").addEventListener("dblclick", (e) => { const b = e.target.closest(".pk-item"); if (b) pickerGo(b.dataset.path, { focus: true }); });
$("pk-list").addEventListener("keydown", (e) => {
  const b = e.target.closest(".pk-item");
  if (!b || e.altKey || e.ctrlKey || e.metaKey || e.isComposing) return;
  const items = [...$("pk-list").querySelectorAll(".pk-item")], i = items.indexOf(b);
  if (["ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) {
    e.preventDefault();
    const n = items[stepIndex(items.length, i, e.key)];
    if (n) { for (const x of items) x.tabIndex = x === n ? 0 : -1; n.focus(); n.scrollIntoView({ block: "nearest" }); }
  } else if (e.key === "Enter") { e.preventDefault(); pickerGo(b.dataset.path, { focus: true }); }
  else if (e.key === " ") { e.preventDefault(); pickerSelect(b); }
});
$("pk-up").onclick = () => { const L = pk && pk.listing; if (L && L.parent) pickerGo(L.parent, { focus: true }); };
function togglePathForm(open, prefill) {
  $("pk-path-form").hidden = !open;
  $("pk-type").setAttribute("aria-expanded", String(open));
  if (!open) return;
  const input = $("pk-path");
  input.value = prefill !== undefined ? prefill : (pk && pk.listing ? pk.listing.path : "");
  input.focus();
  input.setSelectionRange(input.value.length, input.value.length);
}
$("pk-type").onclick = () => togglePathForm($("pk-path-form").hidden);
$("pk-path-form").onsubmit = (e) => { e.preventDefault(); const v = $("pk-path").value.trim(); if (v) pickerGo(v, { typed: true }); };
$("pk-mkdir").onclick = () => {
  const open = $("pk-new-form").hidden;
  $("pk-new-form").hidden = !open;
  $("pk-mkdir").setAttribute("aria-expanded", String(open));
  if (open) { $("pk-new").value = ""; $("pk-new").focus(); }
};
async function pickerMkdir(path) {
  const p = pk;
  if (!p || p.busy) return;
  p.busy = true;
  syncPickerFoot();
  try {
    const r = await api("/api/fs/mkdir", { method: "POST", body: JSON.stringify(p.host ? { host: p.host, path } : { path }) });
    if (pk !== p) return;
    p.asked++; // an earlier browse must not replace the new folder
    $("pk-new-form").hidden = true;
    $("pk-mkdir").setAttribute("aria-expanded", "false");
    showListing(r, { typed: true });
  } catch (err) {
    if (pk !== p || (loggedOut(err))) return;
    setPkMsg(() => pkErr(err), "error");
  } finally { if (pk === p) { p.busy = false; syncPickerFoot(); } }
}
$("pk-new-form").onsubmit = (e) => {
  e.preventDefault();
  const name = $("pk-new").value.trim(), L = pk && pk.listing;
  if (!name || !L) return;
  const win = /^[A-Za-z]:\\/.test(L.path); // (Stage 3.9f) a Windows host's folder
  pickerMkdir(win ? `${L.path.replace(/\\$/, "")}\\${name}` : `${L.path === "/" ? "" : L.path}/${name}`);
};
$("pk-hidden").onchange = () => {
  try { localStorage.setItem(PK_HIDDEN, $("pk-hidden").checked ? "1" : "0"); } catch {}
  if (pk && pk.listing) pickerGo(pk.listing.path);
};
$("pk-open").onclick = async () => {
  const p = pk, tg = pickerTarget();
  if (!p || !tg || p.busy) return;
  p.busy = true;
  syncPickerFoot();
  let id = tg.projectId, row = null;
  // (Stage 6.5i, D354) a folder that holds piayn's data folder: the first Open says so, a second Open of it adds it
  const holdsHome = !p.host && p.homeAck === tg.path;
  try {
    if (!id) { row = await api("/api/projects", { method: "POST", body: JSON.stringify(p.host ? { host: p.host, path: tg.path } : { path: tg.path, ...(holdsHome ? { holdsHome: true } : {}) }) }); id = row.id; }
  } catch (err) {
    if (err.code === "project_exists" && err.params && typeof err.params.id === "string") id = err.params.id; // already one: use it
    else if (err.code === "project_holds_piayn_home" && pk === p) {
      p.homeAck = tg.path;
      p.busy = false;
      syncPickerFoot();
      setPkMsg(() => t("picker.holdsHome"), "warn");
      return;
    } else {
      if (pk === p) { p.busy = false; syncPickerFoot(); }
      if (loggedOut(err)) return;
      if (pk === p) setPkMsg(() => pkErr(err), "error");
      return;
    }
  }
  if (pk !== p) return;
  await loadProjects().catch(() => {});
  const added = projectById(id) || row, mode = p.mode, pending = p.pending;
  if (closedProjects.delete(id)) saveClosed();
  await closePicker();
  if (mode === "add") {
    setSpMsg(() => t("settings.projects.added", { name: added ? projectLabel(added) : id }), "ok");
    loadSettingsProjects();
    renderSessions();
  } else {
    const sid = await newSession(id);
    if (sid && pending && current === sid) addFiles(pending.files, pending.pasted); // dropped / pasted before there was a project
  }
};
$("pk-cancel").onclick = () => closePicker();
$("pk-close").onclick = () => closePicker();
$("pk-backdrop").onclick = () => closePicker();
// Esc: an open path / new-folder field first, then the dialog. Consumed here: it never reaches the drawer, settings or
// the Esc-Esc stop. Tab cycles inside the dialog. Outside a text field: "/" "~" or Ctrl+L type a path, Backspace or
// Alt+Up goes up, Ctrl+Enter opens (the Open button: the selected folder, else the shown one), and letters jump to the
// first subfolder whose name starts with what was typed within TYPE_AHEAD_MS (typeAhead; it moves the focus as the
// arrows do, it does not select). After pi-pocket (MIT) web/sheets/folder.js's list keys. pkTyped (declared with pk)
// is reset whenever a new listing shows and when the dialog closes.
$("picker").addEventListener("keydown", (e) => {
  if (e.isComposing || e.keyCode === 229) return;
  const a = document.activeElement, inField = a && (a.tagName === "INPUT" && a.type !== "checkbox");
  if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    if (a === $("pk-path")) { togglePathForm(false); $("pk-type").focus(); return; }
    if (a === $("pk-new")) { $("pk-new-form").hidden = true; $("pk-mkdir").setAttribute("aria-expanded", "false"); $("pk-mkdir").focus(); return; }
    closePicker();
    return;
  }
  if (e.key === "Tab") { trapTab(e, [...$("picker").querySelectorAll("button, input, [tabindex='0']")].filter((n) => !n.disabled && n.tabIndex >= 0 && n.getClientRects().length)); return; }
  if (inField) return;
  if ((e.key === "l" || e.key === "L") && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); togglePathForm(true); }
  else if (e.key === "Backspace" && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); $("pk-up").click(); } // the parent folder
  else if ((e.key === "/" || e.key === "~") && !e.ctrlKey && !e.metaKey && !e.altKey) { e.preventDefault(); togglePathForm(true, e.key === "~" ? "~/" : "/"); }
  else if (e.key === "Enter" && (e.ctrlKey || e.metaKey) && !e.altKey) { e.preventDefault(); $("pk-open").click(); } // disabled: no-op
  else if (e.key === "ArrowUp" && e.altKey && !e.ctrlKey && !e.metaKey) { e.preventDefault(); $("pk-up").click(); }
  else if (e.key.length === 1 && e.key !== " " && !e.ctrlKey && !e.metaKey && !e.altKey) pickerTypeAhead(e);
});
function pickerTypeAhead(e) {
  const items = [...$("pk-list").querySelectorAll(".pk-item")];
  if (!items.length) return;
  e.preventDefault();
  pkTyped = typeAhead(pkTyped, e.key, Date.now(), items.map((b) => b.querySelector(".pk-item-name").textContent));
  const n = items[pkTyped.index];
  if (n) { for (const x of items) x.tabIndex = x === n ? 0 : -1; n.focus(); n.scrollIntoView({ block: "nearest" }); }
}
