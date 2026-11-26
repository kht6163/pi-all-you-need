// ---- the launcher (Stage 2.5u; after pi-pocket's launcher (MIT)): Ctrl+K / ⌘K (or the sidebar's button) opens one box
// over everything that searches the sessions (the lists this tab has: recent, per project, archived), the projects and
// the actions (a new session, one in each project, add a project, the settings tabs, appearance, the shortcuts list;
// with a session open: find, Changes, export, instructions). lib.js rankLauncher ranks them (fuzzy, "> @ #" pick a
// kind); ↑/↓ move, Enter runs, Esc / the backdrop / Ctrl+K again close it (Esc is consumed: no Esc-Esc stop, settings
// stay). A modal like #ctx-dialog: #app inert behind it, a back-stack layer, the focus back to its opener on close.
// Rows are built with el() (marks for the matched letters); the texts are sessions' and projects' own names.
const { rankLauncher, markHits, isTyping, shortcutAction, SHORTCUTS, shortcutKeys } = window.PiaynLib;
let ln = null; // { opener, items, rows: [{item, hits}], i }
function syncLaunchBtn() {
  const keys = isMac ? "⌘K" : "Ctrl K", label = t("launcher.button", { keys });
  $("search-kbd").textContent = keys;
  $("launch-btn").title = label;
  $("launch-btn").setAttribute("aria-label", label);
}
syncLaunchBtn();
/** The session row of the open session, from the lists this tab has (a stand-in when it is in none). */
const currentRow = () => knownSessions().find((s) => s.id === current) || { id: current, title: $("title").textContent };
/**
 * The launcher's entries, from its hook (Stage 3.0o): every feature registers its entries next to its own code, one line
 * at column 0: App.on("launcher", (L) => ..., order). L.add(item) adds { kind: "session" | "project" | "action", label,
 * icon, detail?, keywords?, keys?, run }; L.act(label, icon, run, more) an action. Asked each time the launcher opens
 * (and on a language switch while it shows), so a handler decides then whether its entry shows (with a session open).
 * The order with an empty query is the registration order (rankLauncher keeps it among equal ranks).
 */
function launcherItems() {
  const items = [];
  App.emit("launcher", { add: (item) => items.push(item), act: (label, icon, run, more = {}) => items.push({ kind: "action", label, icon, run, ...more }) });
  return items;
}
/** The sessions of the lists this tab has, each once: the active list (newest first), the projects' own lists (older ones), the archived last. */
function launcherSessions(L) {
  const ids = new Set();
  const sessionItem = (s, archived) => {
    if (!s || ids.has(s.id)) return;
    ids.add(s.id);
    const p = projectOfSession(s), label = sessionTitle(s.title);
    L.add({ kind: "session", icon: "message", label, detail: [p ? projectLabel(p) : "", archived ? t("launcher.archived") : "", `#${s.id}`].filter(Boolean).join(" · "), keywords: (p ? p.path : "") + window.PiaynLib.sessionWords(s), run: () => { leaveSettings(); openSession(s.id, label); setDrawer(false); } }); // (sessionWords: a feature's words, Stage 3.8h: its tags)
  };
  for (const s of sessionList) sessionItem(s, false);
  for (const e of Object.values(projLists)) if (Array.isArray(e.rows)) for (const s of e.rows) sessionItem(s, false);
  for (const s of archivedList) sessionItem(s, true);
}
App.on("launcher", launcherSessions, 10);
App.on("launcher", (L) => { const target = projectById(newTarget()); L.act(t("session.new"), "plus", () => newSession(), { detail: target ? projectLabel(target) : "", keys: "Alt N" }); }, 20);
// (30-60: the open session's find, Changes, export, instructions, next to their features)
App.on("launcher", (L) => { for (const p of projects) if (p.available !== false) L.act(t("project.newSession", { name: projectLabel(p) }), "plus", () => newSession(p.id), { detail: p.display || p.path || "" }); }, 70);
App.on("launcher", (L) => L.act(t("project.add"), "folder-plus", () => { leaveSettings(); openPicker("new"); }), 80);
// (after the launcher's own Back entry is gone: openSettings would wait for it, and the card must be shown to scroll to)
App.on("launcher", (L) => L.act(t("settings.appearance"), "monitor", () => backStack.whenIdle(() => { openSettings("general"); $("sg-look-h").scrollIntoView({ block: "nearest" }); }), { keywords: "font text size width density theme" }), 90);
App.on("launcher", (L) => { for (const tab of SETTINGS_TABS) L.act(t("launcher.settings", { tab: t(`settings.${tab}`) }), "settings", () => openSettings(tab)); }, 100);
// (110: the shortcuts list, next to openKeys)
App.on("launcher", (L) => { for (const p of projects) L.add({ kind: "project", icon: "folder", label: projectLabel(p), detail: p.display || p.path || "", run: () => { leaveSettings(); showProject(p.id); } }); }, 120);
const LAUNCHER_KIND = { session: "launcher.kindSession", project: "launcher.kindProject", action: "launcher.kindAction" };
function renderLauncher() {
  if (!ln) return;
  ln.rows = rankLauncher(ln.items, $("ln-q").value);
  ln.i = Math.min(Math.max(ln.i, 0), Math.max(ln.rows.length - 1, 0));
  const list = $("ln-list"), out = [];
  ln.rows.forEach((r, i) => {
    const li = el("li", "ln-opt");
    li.id = `ln-opt-${i}`;
    li.setAttribute("role", "option");
    li.setAttribute("aria-selected", String(i === ln.i));
    li.dataset.i = String(i);
    const label = el("span", "ln-label");
    for (const [text, hit] of markHits(r.item.label, r.hits)) label.append(hit ? el("mark", "", text) : document.createTextNode(text));
    const body = el("span", "ln-text");
    body.append(label);
    if (r.item.detail) body.append(el("span", "ln-detail", r.item.detail));
    li.append(icon(r.item.icon || "chevron"), body);
    if (r.item.keys) li.append(el("kbd", "", shortcutKeys(r.item.keys, isMac).map(([k]) => k).join(" ")));
    li.append(el("span", "ln-kind", t(LAUNCHER_KIND[r.item.kind])));
    out.push(li);
  });
  if (!out.length) { const li = el("li", "ln-empty", t("launcher.empty")); li.setAttribute("role", "option"); li.setAttribute("aria-disabled", "true"); out.push(li); }
  list.replaceChildren(...out);
  syncLauncherActive();
}
function syncLauncherActive() {
  if (!ln) return;
  for (const li of $("ln-list").querySelectorAll(".ln-opt")) li.setAttribute("aria-selected", String(Number(li.dataset.i) === ln.i));
  const on = ln.rows.length ? $(`ln-opt-${ln.i}`) : null;
  if (on) { $("ln-q").setAttribute("aria-activedescendant", on.id); on.scrollIntoView({ block: "nearest" }); }
  else $("ln-q").removeAttribute("aria-activedescendant");
}
function openLauncher() {
  if (ln) return;
  App.closeOverlays("open:launcher");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false); // (a phone: its button is in the drawer)
  ln = { opener: a && a !== document.body ? a : null, items: launcherItems(), rows: [], i: 0 };
  $("ln-q").value = "";
  renderLauncher();
  $("launcher").hidden = false;
  backStack.open("launcher", () => closeLauncher(true));
  $("app").inert = true;
  $("ln-q").focus();
}
/** Closes it; refocus: the focus goes back to where it was opened from (not when a row runs: the row's action places it). */
function closeLauncher(refocus) {
  if (!ln) return;
  const { opener } = ln;
  ln = null;
  backStack.close("launcher");
  $("launcher").hidden = true;
  $("ln-list").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (!refocus) return;
  if (focusBack(opener)) return;
  if (page !== "settings" && !mobile.matches) text.focus();
}
App.overlay("launcher", { close: () => closeLauncher(), closeOn: { login: 40 } });
function runLauncher(i) {
  const r = ln && ln.rows[i];
  if (!r) return;
  closeLauncher(false);
  r.item.run();
}
function relocalizeLauncher() {
  if (ln) { ln.items = launcherItems(); renderLauncher(); }
  if (keysOpen) renderKeys();
}
App.on("relocalize", () => { syncLaunchBtn(); relocalizeLauncher(); }, 210); // the button and, when open, the rows (the typed query stays); the "?" list
$("launch-btn").onclick = () => openLauncher();
$("ln-backdrop").onclick = () => closeLauncher(true);
$("ln-q").addEventListener("input", () => { if (ln) { ln.i = 0; renderLauncher(); $("ln-list").scrollTop = 0; } });
$("launcher").addEventListener("keydown", (e) => {
  if (!ln || e.isComposing || e.keyCode === 229) return;
  const n = ln.rows.length;
  if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeLauncher(true); }
  else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (n) { ln.i = (ln.i + (e.key === "ArrowDown" ? 1 : -1) + n) % n; syncLauncherActive(); }
  }
  else if ((e.key === "PageDown" || e.key === "PageUp") && n) { e.preventDefault(); ln.i = Math.min(n - 1, Math.max(0, ln.i + (e.key === "PageDown" ? 8 : -8))); syncLauncherActive(); }
  else if (e.key === "Enter") { e.preventDefault(); runLauncher(ln.i); }
  else if (e.key === "Tab") { e.preventDefault(); $("ln-q").focus(); } // one field: the focus stays in it
});
// the pointer picks a row as it moves over it (not as the list opens under a resting pointer); a click runs it
$("ln-list").addEventListener("mousemove", (e) => {
  const li = e.target.closest(".ln-opt");
  if (ln && li && Number(li.dataset.i) !== ln.i) { ln.i = Number(li.dataset.i); syncLauncherActive(); }
});
$("ln-list").addEventListener("mousedown", (e) => e.preventDefault()); // the focus stays in the box
$("ln-list").addEventListener("click", (e) => { const li = e.target.closest(".ln-opt"); if (li) runLauncher(Number(li.dataset.i)); });

// ---- the keyboard shortcuts list ("?" while not typing, the launcher, settings > general; Stage 2.5u): lib.js
// SHORTCUTS in a modal like #confirm. Esc, the backdrop and Close close it (Esc consumed); the focus goes back.
let keysOpen = null; // { opener } while it shows
function renderKeys() {
  const out = [];
  for (const [title, rows] of SHORTCUTS) {
    const g = el("section", "keys-group"), dl = el("dl", "keys-list");
    g.append(el("h3", "", t(title)));
    for (const [keys, what] of rows) {
      const dt = el("dt");
      for (const [k, isKey] of shortcutKeys(keys, isMac)) dt.append(isKey ? el("kbd", "", k) : el("span", "keys-sep", k));
      dl.append(dt, el("dd", "", t(what)));
    }
    g.append(dl);
    out.push(g);
  }
  $("keys-body").replaceChildren(...out);
}
function openKeys() {
  if (keysOpen) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  keysOpen = { opener: a && a !== document.body ? a : null };
  renderKeys();
  $("keys").hidden = false;
  backStack.open("keys", closeKeys);
  $("app").inert = true;
  $("keys-close").focus();
}
App.on("launcher", (L) => L.act(t("keys.title"), "keyboard", () => openKeys(), { keys: "?" }), 110);
function closeKeys() {
  if (!keysOpen) return;
  const { opener } = keysOpen;
  keysOpen = null;
  backStack.close("keys");
  $("keys").hidden = true;
  $("app").inert = false;
  syncInert();
  focusBack(opener);
}
App.overlay("keys", { close: closeKeys, closeOn: { login: 50 } });
$("keys-close").onclick = () => closeKeys();
$("keys-backdrop").onclick = () => closeKeys();
$("keys").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeKeys(); }
  else if (e.key === "Tab") { e.preventDefault(); $("keys-close").focus(); } // one button
});
