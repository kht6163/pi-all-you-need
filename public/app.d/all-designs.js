"use strict";
// ---- all designs (Stage 4.5b, D209; after pi-pocket (MIT) 4a8dbaa8 "All artifacts" and e70e46a3, its session cards'
// own styles): one list of every design in every session, over the app (a modal like the subagents board: #app inert,
// a back-stack layer — Esc, Back, the backdrop and Close close it; no route of its own). A card per session (its
// project's color, its title linking to it, its project and branch, the time of its newest design), the session with
// the newest design first; in it a row per design: HTML or Archify, its title (else its name), the current version's
// number (the newest: a restore or an edit makes a new one), how many comments nobody resolved, the time of that version. A row opens its session's
// design canvas on that design and version (openDesign, app.d/design.js: a view, not a mark — so also while the
// "design" switch is off, when the designs can still be viewed); the session's title opens the session. A search keeps
// the designs and sessions whose words hold every word typed; the arrows (and Home / End) move between the rows.
// Opened from the launcher ("All designs") and /designs (lib.d/all-designs.js registers the command). Read when it
// opens (GET /api/design/all, src/features/all-designs.ts; no live updates while it shows). Server strings go in as text
// only. Registrations (track 4.5b, orders ending in 4): launcher 84, relocalize 294, overlay all-designs (login 74,
// hashchange 44, open:overlay 44, open:launcher 54, open:settings 64, settings 54).
const { allDesignsView, allDesignsLabel, allDesignsWhat, allDesignsVersion, allDesignsWant, allDesignsGroups, allDesignsCount, allDesignsMore, allDesignsStep } = window.PiaynLib;
/** While the list shows: { opener, view (lib allDesignsView) | null, error, query, seq }. */
let ad = null;

function adBuild() {
  const box = el("div", "confirm ad-list");
  box.id = "all-designs";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  const panel = el("section", "cf-panel ad-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "ad-title");
  panel.tabIndex = -1;
  const head = el("div", "ad-top");
  const titles = el("div", "ad-titles");
  const title = el("h2", "cf-title ad-title");
  title.id = "ad-title";
  title.append(icon("panel"), el("span", "ad-title-text"));
  const sub = el("p", "ad-sub");
  sub.id = "ad-sub";
  titles.append(title, sub);
  const search = uiInput({ key: "ad-q", value: "", lead: "search", oninput: (v) => { if (!ad) return; ad.query = v; adRender(); } });
  search.classList.add("ad-search");
  const close = el("button", "icon-btn bp-close ad-close");
  close.id = "ad-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(titles, search, close);
  const body = el("div", "ad-body");
  body.id = "ad-body";
  panel.append(head, body);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => adClose(true);
  close.onclick = () => adClose(true);
  box.addEventListener("keydown", adKey);
  box.addEventListener("click", adClick);
}
adBuild();
function adInput() { return document.querySelector('#all-designs [data-ui-key="ad-q"]'); }
function adLabel() {
  document.querySelector("#ad-title .ad-title-text").textContent = t("ad.title");
  $("ad-close").setAttribute("aria-label", t("ad.close"));
  $("ad-close").title = t("ad.close");
  const q = adInput();
  q.placeholder = t("ad.search");
  q.setAttribute("aria-label", t("ad.search"));
}
adLabel();

/**
 * One session's card: its head (the project's color, the session's title as a link with its project and branch, the
 * time of its newest design) and a row per design; "N more designs" when the server left some out.
 */
function adGroupNode(g, now) {
  const card = el("section", "ad-group");
  card.dataset.sid = g.id;
  const head = el("div", "ad-head");
  const p = projectById(g.projectId);
  const name = sessionTitle(g.title);
  const link = el("a", "ad-session");
  link.href = `#${g.id}`;
  link.dataset.go = g.id;
  link.dataset.adKey = `s:${g.id}`;
  link.title = t("ad.openSession", { title: name });
  link.append(el("span", "ad-session-name", name));
  const where = [p ? projectLabel(p) : "", g.branch].filter(Boolean).join(" · ");
  if (where) link.append(el("span", "ad-where", where));
  const when = el("span", "ad-when", relTime(g.at, now));
  when.title = fullTime(g.at);
  head.append(projSq(p, "ad-sq"), link, when);
  card.setAttribute("aria-label", name);
  card.append(head);
  for (const d of g.designs) {
    const b = el("button", "ad-row");
    b.type = "button";
    b.dataset.sid = g.id;
    b.dataset.did = d.id;
    b.dataset.adKey = `d:${g.id}:${d.id}`;
    const label = allDesignsLabel(d), v = allDesignsVersion(d), at = relTime(d.at, now);
    const main = el("span", "ad-main");
    main.append(el("span", "ad-name", label), el("span", "ad-what", allDesignsWhat(d)));
    b.append(icon(d.source === "archify" ? "git-branch" : "code", "ad-icon"), main);
    if (d.open) {
      const c = el("span", "ad-open");
      c.append(icon("message"), el("span", "", String(d.open)));
      c.title = t("ad.openComments", { count: d.open });
      b.append(c);
    }
    const pill = el("span", "ad-version", v.text);
    pill.title = v.title;
    const time = el("span", "ad-time", at);
    time.title = fullTime(d.at);
    const side = el("span", "ad-side");
    side.append(pill, time);
    b.append(side);
    b.setAttribute("aria-label", t("ad.rowLabel", { name: label, version: v.title, time: at }));
    card.append(b);
  }
  if (g.more) card.append(el("p", "ad-more", t("ad.moreDesigns", { count: g.more })));
  return card;
}

function adRender() {
  if (!ad) return;
  const body = $("ad-body"), v = ad.view, now = Date.now();
  // the focus is kept by its key across the render (the search field is never rebuilt)
  const fa = document.activeElement;
  const key = fa && body.contains(fa) && fa.dataset ? fa.dataset.adKey : undefined;
  const out = [];
  if (!v) {
    $("ad-sub").textContent = "";
    out.push(el("p", "ad-empty", ad.error ? t("ad.failed", { error: ad.error }) : t("ad.loading")));
  } else {
    const groups = allDesignsGroups(v, ad.query, (id) => { const p = projectById(id); return p ? projectLabel(p) : ""; });
    const n = allDesignsCount(groups);
    $("ad-sub").textContent = v.sessions.length ? t("ad.sub", { count: n.designs, sessions: n.sessions }) : "";
    if (ad.error) out.push(el("p", "ad-empty ad-stale", t("ad.failed", { error: ad.error })));
    if (!v.on && v.sessions.length) out.push(el("p", "ad-note", t("ad.off")));
    if (!v.sessions.length) out.push(el("p", "ad-empty", t(v.on ? "ad.emptyOn" : "ad.empty")));
    else if (!groups.length) out.push(el("p", "ad-empty", t("ad.noMatch", { q: ad.query.trim() })));
    for (const g of groups) out.push(adGroupNode(g, now));
    const more = allDesignsMore(v);
    if (more) out.push(el("p", "ad-more ad-more-sessions", more));
  }
  body.replaceChildren(...out);
  if (key) { const again = body.querySelector(`[data-ad-key="${CSS.escape(key)}"]`); if (again) again.focus({ preventScroll: true }); }
}

/** Reads the list (the newest read wins; one for a list closed meanwhile is dropped). */
async function adLoad() {
  if (!ad) return;
  const me = ad, seq = ++ad.seq;
  try {
    const data = await api("/api/design/all");
    if (ad !== me || me.seq !== seq) return;
    ad.view = allDesignsView(data);
    ad.error = "";
  } catch (err) {
    if (ad !== me || me.seq !== seq) return;
    if (err.message === "unauthorized" && !err.code) return;
    ad.error = requestErrorText(err.code || "", err.message, err.params);
  }
  adRender();
}

/** Opens a row's design: the list closes, then that session's canvas shows the design at its current version. */
function adPick(sid, did) {
  const g = ad && ad.view ? ad.view.sessions.find((s) => s.id === sid) : null;
  const d = g ? g.designs.find((x) => x.id === did) : null;
  if (!d) return;
  adClose(false);
  openDesign(sid, allDesignsWant(d));
}
function adClick(e) {
  if (!ad) return;
  const go = e.target.closest("a[data-go]");
  if (go) { if (go.dataset.go === current) { e.preventDefault(); adClose(false); } return; } // (another: the link's hashchange closes it)
  const b = e.target.closest("button.ad-row");
  if (b && $("all-designs").contains(b)) adPick(b.dataset.sid, b.dataset.did);
}
function adKey(e) {
  if (!ad || e.isComposing || e.keyCode === 229) return;
  const panel = document.querySelector("#all-designs .ad-panel");
  const typing = e.target === adInput();
  if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    if (typing && adInput().value) { adInput().value = ""; ad.query = ""; adRender(); return; } // (this Esc clears the search)
    adClose(true);
    return;
  }
  if (e.key === "Tab") { // the focus stays in the panel
    const stops = [...panel.querySelectorAll("button:not([disabled]), a[href], input")].filter((n) => n.getClientRects().length);
    if (!stops.length) return;
    const i = stops.indexOf(document.activeElement);
    if (e.shiftKey && i <= 0) { e.preventDefault(); stops[stops.length - 1].focus(); }
    else if (!e.shiftKey && i === stops.length - 1) { e.preventDefault(); stops[0].focus(); }
    return;
  }
  if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
  // the arrows (Home / End outside the search field) move between the sessions' links and the rows
  if (typing && e.key !== "ArrowDown") return;
  const rows = [...$("ad-body").querySelectorAll(".ad-session, .ad-row")];
  const to = allDesignsStep(rows.length, rows.indexOf(document.activeElement), e.key);
  if (to < 0) return;
  e.preventDefault();
  rows[to].focus();
  rows[to].scrollIntoView({ block: "nearest" });
}

function adOpen() {
  if (ad) { adLoad(); return; }
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  ad = { opener: a && a !== document.body ? a : null, view: null, error: "", query: "", seq: 0 };
  adInput().value = "";
  adRender();
  $("all-designs").hidden = false;
  backStack.open("all-designs", () => adClose(true));
  $("app").inert = true;
  (desktop() ? adInput() : $("ad-close")).focus(); // (a phone's keyboard comes up only when asked for)
  adLoad();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function adClose(refocus) {
  if (!ad) return;
  const { opener } = ad;
  ad = null;
  backStack.close("all-designs");
  $("all-designs").hidden = true;
  $("ad-body").replaceChildren();
  $("ad-sub").textContent = "";
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("all-designs", { close: () => adClose(), closeOn: { login: 74, hashchange: 44, "open:overlay": 44, "open:launcher": 54, "open:settings": 64, settings: 54 } });
App.on("relocalize", () => { adLabel(); adRender(); }, 294);
App.on("launcher", (L) => L.act(t("ad.menu"), "panel", () => { leaveSettings(); adOpen(); }, { keywords: "designs all sessions html archify canvas" }), 84);
App.command("designs", async () => { leaveSettings(); adOpen(); });
