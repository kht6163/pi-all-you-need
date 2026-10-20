// ---- subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views): the parent's view of its children.
// A spawn leaves a card in the parent's transcript (item type "subagent": the child's name, its live status from the
// state's `subagents`, what it was asked last, Open → its session), the children's reports come as one folded card
// (item "subagent-report"), the header's #sa-chip (built here, after #sched-chip) counts the open session's children and
// opens the list (an overlay: Esc, Back, the backdrop and Close close it), as do the session menu, the project header
// menu and the launcher. A child's own session shows a "subagent of <parent>" line under the header (#sa-parent, built
// after #forked) whose link opens the parent, and whose ⋯ opens the session menu (delete, archive, compact, ...), as a
// live child's card's ⋯ does in the parent, and a list row's ⋯ (Stage 3.3e). Those menus have no sidebar row
// (`rowless`): their Rename edits the open session's header title, or another session's sidebar row while it shows, and
// is hidden otherwise (a child is in no list, so its card offers none). Children are not in the session list (the server
// leaves them out), so the header takes a child's own title (its name) from the state, not its first message.
const { subagentList, subagentStatusKey, subagentReportKey, subagentCounts, subagentParent } = window.PiaynLib;
let saChildren = []; // the open session's children (state.subagents)
let saOpen = null; // { opener } while the list shows

function saBadge(status) {
  const b = el("span", "badge sa-badge", t(subagentStatusKey(status)));
  b.dataset.status = status;
  return b;
}
/**
 * A ⋯ that opens the session menu (public/app.js openMenu, its entries from the sessionMenu hook) for the session
 * `row()` names ({id, title}); a menu without a sidebar row (`rowless`, Stage 3.3e: its Rename knows where to edit).
 */
function saMoreButton(cls, row) {
  const b = el("button", `icon-btn ${cls}`);
  b.type = "button";
  b.setAttribute("aria-haspopup", "menu");
  b.setAttribute("aria-expanded", "false");
  b.append(icon("more"));
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openMenu({ archived: false, rowless: true, ...row() }, b); };
  return b;
}
/**
 * A list row's ⋯ (Stage 3.3e): the session menu lives in #app, which the list's overlay makes inert, so the list
 * closes (quietly) and the menu opens at the header pill, which the focus goes back to when the menu closes.
 */
function saRowMore(s) {
  const b = saMoreButton("sa-row-more", () => ({ id: s.id, title: s.name }));
  b.dataset.sid = s.id;
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); closeSubagents(false); openMenu({ archived: false, rowless: true, id: s.id, title: s.name }, saChipNode()); };
  saLabelMore(b, s.name);
  return b;
}
function saLabelMore(b, title) {
  b.title = t("menu.label");
  b.setAttribute("aria-label", t("menu.rowLabel", { title }));
}
/**
 * A spawn's card: built by fill, its status line kept current by saSyncCards (the item itself never changes). A card whose
 * child is not in this session's list (a fork of the parent copies the cards, not the children) claims no status.
 */
function fillSubagentCard(n, item) {
  n.className = "sa-card";
  n.dataset.sid = String(item.sessionId);
  n.dataset.name = String(item.name);
  saSyncCard(n);
}
App.itemType("subagent", { fill: fillSubagentCard });
function saSyncCard(n) {
  const s = saChildren.find((x) => x.id === n.dataset.sid);
  const status = s ? s.status : "";
  const sig = I18N.locale() + JSON.stringify([n.dataset.name, status, s ? s.asked || "" : "", s ? s.error || "" : ""]);
  if (n.__saSig === sig) return;
  n.__saSig = sig;
  if (status) n.dataset.status = status; else delete n.dataset.status;
  const head = el("div", "sa-head");
  const label = el("span", "sa-label", t("sa.card", { name: n.dataset.name }));
  head.append(icon("sparkle"), label);
  if (status) head.append(saBadge(status));
  if (status !== "deleted") {
    const open = el("a", "sa-open", t("sa.open"));
    open.href = `#${n.dataset.sid}`;
    open.title = t("sa.openTitle");
    head.append(open);
  }
  // the child's session menu (delete frees its place): the same node every time, so an open menu keeps its button
  if (s && status !== "deleted") {
    const more = n.__saMore || (n.__saMore = saMoreButton("sa-more", () => ({ id: n.dataset.sid, title: n.dataset.name })));
    saLabelMore(more, n.dataset.name);
    head.append(more);
  }
  const kids = [head];
  if (s && s.asked) kids.push(el("p", "sa-asked", t("sa.asked", { text: s.asked })));
  if (s && s.status === "failed" && s.error) kids.push(el("p", "sa-error", s.error));
  n.replaceChildren(...kids);
}
function saSyncCards() { for (const n of $("col").querySelectorAll(".sa-card")) saSyncCard(n); }

/** The parent's reports (one message): who reported what, the text folded under it. */
function fillSubagentReport(n, item) {
  n.className = "tool sa-report";
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const list = Array.isArray(item.reports) ? item.reports : [];
  const parts = [icon("sparkle", "ti"), el("span", "sa-report-title", t("sa.report", { count: list.length || 1 }))];
  for (const r of list) {
    const c = el("span", "chip sa-report-who", `${r.name} · ${t(subagentReportKey(r.status))}`);
    c.dataset.status = r.status;
    parts.push(c);
  }
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const kids = [];
  const when = timeNode(item.at);
  if (when) kids.push(when);
  kids.push(el("pre", "term sa-report-text", item.text || ""));
  if (item.clipped) kids.push(el("p", "sa-cut", t("sa.reportCut")));
  body.replaceChildren(...kids);
}
App.itemType("subagent-report", { make: makeFoldCard, fill: fillSubagentReport });

// the header pill: how many children the open session has, how many work
function saChipNode() {
  let b = $("sa-chip");
  if (b) return b;
  b = el("button", "pill sa-chip");
  b.id = "sa-chip";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.append(icon("sparkle"), el("span", "sa-chip-text"));
  b.onclick = () => openSubagents();
  $("sched-chip").after(b);
  return b;
}
function saSyncChip() {
  const n = current ? subagentCounts(saChildren) : null, b = saChipNode();
  b.hidden = !n;
  if (!n) return;
  const txt = n.working ? t("sa.chipWorking", { working: n.working, count: n.count }) : t("sa.chip", { count: n.count });
  if (b.lastChild.textContent !== txt) b.lastChild.textContent = txt;
  b.title = t("sa.chipTitle");
  b.setAttribute("aria-label", `${t("sa.chipTitle")}: ${txt}`);
}

// a child's line under the header: whose subagent it is, a link to it
function saParentNode() {
  let box = $("sa-parent");
  if (box) return box;
  box = el("div", "col forked sa-parent");
  box.id = "sa-parent";
  box.hidden = true;
  $("forked").after(box);
  return box;
}
let saOwn = ""; // the child's own title the header took last ("<id>\n<title>"): a cached state never undoes a rename
function saSyncParent(state) {
  const p = current ? subagentParent(state) : null, box = saParentNode();
  if (!p) { saOwn = ""; if (!box.hidden) { box.hidden = true; box.replaceChildren(); box.__sig = ""; } return; }
  const sig = I18N.locale() + JSON.stringify(p);
  if (box.__sig === sig && !box.hidden) return;
  box.__sig = sig;
  // its header: its own title (children are in no list, so it would show its first message)
  const own = `${current}\n${p.ownTitle}`;
  if (p.ownTitle && saOwn !== own && !knownSessions().some((s) => s.id === current)) {
    saOwn = own;
    extraTitle[current] = rawTitle(p.ownTitle);
    syncHeader();
  }
  const line = el("div", "forked-line sa-parent-line");
  line.append(icon("corner-left-up"));
  if (p.gone) line.append(el("span", "", t("sa.parentGone", { name: p.name })));
  else {
    const a = el("a", "forked-link sa-parent-link", t("sa.parent", { name: p.name, title: p.title ? sessionTitle(p.title) : `#${p.sessionId}` }));
    a.href = `#${p.sessionId}`;
    line.append(a);
  }
  // (the open child: its header's title, as the export names its file)
  const more = box.__saMore || (box.__saMore = saMoreButton("sa-parent-more", () => currentRow()));
  saLabelMore(more, $("title").textContent || p.name);
  line.append(more);
  box.replaceChildren(line);
  box.hidden = false;
}

// the list: the open session's children, each a link to its session
function buildSubagents() {
  const box = el("div", "confirm launcher sa-list");
  box.id = "sa-list";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  back.id = "sa-backdrop";
  const panel = el("div", "cf-panel ln-panel sa-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "sa-title");
  const head = el("div", "bp-head sa-list-head");
  const title = el("h2", "cf-title bp-title");
  title.id = "sa-title";
  title.append(icon("sparkle"), el("span", "sa-title-text"));
  const close = el("button", "icon-btn bp-close");
  close.id = "sa-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, close);
  const list = el("ul", "ln-list sa-rows");
  list.id = "sa-rows";
  panel.append(head, list);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closeSubagents(true);
  close.onclick = () => closeSubagents(true);
  box.addEventListener("keydown", (e) => {
    if (!saOpen || e.isComposing || e.keyCode === 229) return;
    const stops = [...panel.querySelectorAll("button, a[href]")];
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSubagents(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = [...list.querySelectorAll("a[href]")];
      if (!rows.length) return;
      e.preventDefault();
      const i = rows.indexOf(document.activeElement);
      rows[(i < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length].focus();
    } else if (e.key === "Tab" && stops.length) { // the focus stays in the panel
      const i = stops.indexOf(document.activeElement);
      if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
      else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
    }
  });
}
buildSubagents();
function labelSubagents() {
  document.querySelector("#sa-title .sa-title-text").textContent = t("sa.list");
  $("sa-rows").setAttribute("aria-label", t("sa.listLabel"));
  $("sa-close").setAttribute("aria-label", t("sa.close"));
  $("sa-close").title = t("sa.close");
}
labelSubagents();
function renderSubagents() {
  if (!saOpen) return;
  // only when what it shows changed (states stream while a session works): the focused row stays where it is
  const sig = I18N.locale() + JSON.stringify(saChildren);
  if (saOpen.sig === sig) return;
  saOpen.sig = sig;
  const fa = document.activeElement && $("sa-rows").contains(document.activeElement) ? document.activeElement : null;
  const focused = !fa ? null : fa.getAttribute("href") ? `a[href="${CSS.escape(fa.getAttribute("href"))}"]` : fa.dataset.sid ? `.sa-row-more[data-sid="${CSS.escape(fa.dataset.sid)}"]` : null;
  const rows = saChildren.map((s) => {
    const li = el("li", "sa-row");
    li.dataset.status = s.status;
    const body = el("span", "ln-text");
    body.append(el("span", "ln-label", s.name));
    const detail = s.status === "failed" && s.error ? s.error : s.asked || "";
    if (detail) body.append(el("span", "ln-detail", detail));
    if (s.status === "deleted") li.append(icon("sparkle"), body, saBadge(s.status));
    else {
      const a = el("a", "ln-opt sa-row-link");
      a.href = `#${s.id}`;
      a.title = t("sa.openTitle");
      a.append(icon("sparkle"), body, saBadge(s.status));
      li.append(a, saRowMore(s)); // (its menu: delete, archive, compact, ...)
    }
    return li;
  });
  if (!rows.length) rows.push(el("li", "ln-empty", t("sa.none")));
  $("sa-rows").replaceChildren(...rows);
  const again = focused && $("sa-rows").querySelector(focused);
  if (again) again.focus();
}
function openSubagents() {
  if (saOpen || !current) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  saOpen = { opener: a && a !== document.body ? a : null };
  renderSubagents();
  $("sa-list").hidden = false;
  backStack.open("subagents", () => closeSubagents(true));
  $("app").inert = true;
  ($("sa-rows").querySelector("a[href]") || $("sa-close")).focus();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeSubagents(refocus) {
  if (!saOpen) return;
  const { opener } = saOpen;
  saOpen = null;
  backStack.close("subagents");
  $("sa-list").hidden = true;
  $("sa-rows").replaceChildren();
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("subagents", { close: () => closeSubagents(), closeOn: { login: 59, hashchange: 29, "open:overlay": 19, "open:launcher": 39, "open:settings": 39 } });
const hasSubagents = () => !!current && !!subagentCounts(saChildren);
App.on("launcher", (L) => { if (hasSubagents()) L.act(t("sa.menu"), "sparkle", () => openSubagents()); }, 69);
App.on("sessionMenu", (menu, s) => menu.item({ act: "subagents", icon: "sparkle", label: "sa.menu", hidden: s.id !== current || !hasSubagents(), run: () => openSubagents() }), 69); // the open session's, while it has children
App.on("headMenu", (menu, p) => menu.item({ act: "subagents", icon: "sparkle", label: "sa.menu", hidden: !hasSubagents() || currentProjectId() !== p.id, run: () => openSubagents() }), 19);

/** The open session's state: its children (cards, pill, list) and, for a child, its parent's line. */
function syncSubagents(state) {
  saChildren = current ? subagentList(state) : [];
  saSyncCards();
  saSyncChip();
  saSyncParent(state);
  renderSubagents();
}
App.on("state", syncSubagents, 189);
App.on("sessionOpen", () => { closeSubagents(); saChildren = []; saSyncChip(); saSyncParent(null); }, 189);
App.on("sessionClose", () => { closeSubagents(); saChildren = []; saSyncChip(); saSyncParent(null); }, 159);
App.on("relocalize", () => { labelSubagents(); for (const n of $("col").querySelectorAll(".sa-card")) n.__saSig = ""; if (saOpen) saOpen.sig = ""; syncSubagents(lastState); }, 279);
