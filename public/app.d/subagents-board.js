// ---- subagents board (Stage 3.8i, D152; adapted from pi-pocket (MIT) web/subagents-board.js, agent-tile.js,
// agent-now.js): every subagent of every session on one page over the app (a modal like the subagents list: #app
// inert, a back-stack layer — Esc, Back, the backdrop and Close close it; no route of its own). A state-colored square
// per subagent in a row per session, the sessions that need you first; under a row a sub-tile per subagent at work there
// with what it does now (6 per row, 3 on a phone, plus "Show N more"); a state bar and filter pills with counts; a
// search (name, task, what it does now, error); "Needs you" (failures nobody dismissed); the selected one's card
// (session, time, task, now, error) with Open, Stop and, for a failure, Dismiss. Arrows move between the squares, Enter
// opens one. Opened from the launcher, Alt+B, the open session's menu (while it has subagents or is one) and the
// subagents list. Stage 4.9j (D254): a sub-tile and the card say when one at work last did something, "stalled" past
// Settings > Extensions > Subagents' time (its listbox: extCard 12, /api/subagents/settings), and its waiting messages.
// Data: GET /api/subagents/board (src/features/subagents-board.ts), fetched again while it shows: on
// the `sessions` event (a session started or stopped working), when a stream (re)opens, and on a timer (3 s while one
// works: what it does now changes without an event; 15 s otherwise). Server strings go in as text only.
const { stallChoices, boardView, boardNeeds, boardNowText, boardModelText, boardMatches, boardRows, boardCounts, boardNeedsList, boardTiles, boardGrid, boardMove, boardBar, boardShortcut, fmtElapsed: sbElapsed } = window.PiaynLib;
const sbPhone = matchMedia("(max-width: 699px)");
/** Two clicks (or taps) on the same square or sub-tile this close together open it (pi-pocket DOUBLE_MS). */
const SB_DOUBLE_MS = 350;
// while the board shows: { opener, view (lib boardView), offset (server - local ms), error, filter, query, selected,
// unpicked (a phone's detail bar closed: nothing is picked again until a pick), unfolded (rows showing every sub-tile),
// timer, due (when it fires), tick, loading, again, sig, msg (the detail card's line), dismissing ("<id>:<answeredAt>" asked), last (a click) }
let sb = null;

function buildBoard() {
  const box = el("div", "confirm sb-board");
  box.id = "sb-board";
  box.hidden = true;
  const back = el("div", "cf-backdrop");
  back.id = "sb-backdrop";
  const panel = el("section", "cf-panel sb-panel");
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "sb-title");
  panel.tabIndex = -1; // (a click on its plain parts keeps the focus, and Esc, in the board)
  const head = el("div", "sb-head");
  const titles = el("div", "sb-titles");
  const title = el("h2", "cf-title sb-title");
  title.id = "sb-title";
  title.append(icon("sparkle"), el("span", "sb-title-text"));
  const sub = el("p", "sb-sub");
  sub.id = "sb-sub";
  titles.append(title, sub);
  const search = uiInput({ key: "sb-q", value: "", lead: "search", oninput: (v) => { if (!sb) return; sb.query = v; renderBoard(); } });
  search.classList.add("sb-search");
  const close = el("button", "icon-btn bp-close sb-close");
  close.id = "sb-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(titles, search, close);
  const summary = el("div", "sb-summary");
  summary.id = "sb-summary";
  const body = el("div", "sb-body");
  const needs = el("div", "sb-needs");
  needs.id = "sb-needs";
  const main = el("div", "sb-main");
  main.id = "sb-main";
  const detail = el("div", "sb-detail");
  detail.id = "sb-detail";
  body.append(needs, main, detail);
  // the card's outcome line (Stop or Dismiss refused, failed again): one live region, written only when its text changes
  const msg = el("p", "sb-msg");
  msg.id = "sb-msg";
  msg.setAttribute("role", "status");
  const keys = el("p", "sb-keys");
  keys.id = "sb-keys";
  panel.append(head, summary, body, msg, keys);
  box.append(back, panel);
  document.body.append(box);
  back.onclick = () => closeBoard(true);
  close.onclick = () => closeBoard(true);
  box.addEventListener("keydown", sbKey);
  box.addEventListener("click", sbClick);
}
buildBoard();
function sbInput() { return document.querySelector('#sb-board [data-ui-key="sb-q"]'); }
function labelBoard() {
  document.querySelector("#sb-title .sb-title-text").textContent = t("sb.title");
  $("sb-close").setAttribute("aria-label", t("sb.close"));
  $("sb-close").title = t("sb.close");
  const q = sbInput();
  q.placeholder = t("sb.search");
  q.setAttribute("aria-label", t("sb.search"));
  $("sb-keys").textContent = t("sb.keysHint");
}
labelBoard();

/** A state's words; a failure someone dismissed says so. */
function sbStateText(a) { return a.state === "failed" && a.dismissed ? t("sb.dismissed") : t(`sb.state.${a.state}`); }
/** What a working subagent does now, in words; before the server knows, what it was asked. */
function sbNow(a) { return window.PiaynLib.subagentNowText(a.now, a.asked); } // (Stage 5.2c: lib.d/subagents.js, the cards' line too)
/** The server's clock now (the answer's `now` moved by the local time since it came). */
function sbServerNow() { return Date.now() + (sb ? sb.offset : 0); }
/** When its run started (Stage 5.2b, D273: the run's first entry, which a steer does not move; else when it was asked). */
function sbSince(a) { return (a.progress && a.progress.since) || a.askedAt; }
/** How long it has worked, or when it ended. */
function sbWhen(a) {
  if (a.state === "working") return sbSince(a) ? sbElapsed(sbServerNow() - sbSince(a)) : "";
  return a.answeredAt ? relTime(a.answeredAt - (sb ? sb.offset : 0)) : "";
}
/** (Stage 4.9j) When its transcript last got something ("12 min ago"), by the server's clock. */
function sbLast(a) { return a.lastAt ? relTime(a.lastAt - (sb ? sb.offset : 0)) : ""; }
/** A sub-tile's last line: its last activity and its waiting messages; "" when neither. */
function sbMeta(a) {
  const parts = [];
  if (a.workflow) parts.push(t("wf.boardNode", { run: a.workflow.run, node: a.workflow.node })); // (Stage 5.2l)
  // (Stage 5.2c, D273) how far its run has come: "turn 4 (12 tools)"
  const turn = a.progress ? window.PiaynLib.subagentProgressText(a.progress, NaN).find((p) => p.kind === "turn") : null;
  if (turn) parts.push(turn.text);
  if (a.model) parts.push(`${boardModelText(a.model, false)}${a.model.other ? " ↗" : ""}`); // (Stage 5.0k, D267)
  if (a.lastAt) parts.push(t("sb.lastActivity", { when: sbLast(a) }));
  if (a.queued) parts.push(t("sb.queued", { count: a.queued }));
  return parts.join(" · ");
}
function sbStalledChip() {
  const c = el("span", "chip sb-stalled", t("sb.stalled"));
  c.title = t("sb.stalledTitle");
  return c;
}
function sbMark(state, needs) {
  const m = el("span", "sb-mark", needs ? "!" : "");
  m.dataset.state = state;
  m.setAttribute("aria-hidden", "true");
  return m;
}
/** The selected subagent (null when none, or it left the board). */
function sbChosen(rows) {
  for (const r of rows) for (const a of r.agents) if (a.id === sb.selected) return a;
  return null;
}

function renderBoard() {
  if (!sb) return;
  const view = sb.view;
  const rows = view ? boardRows(view) : [];
  // the first that needs you, else the first square, when none is selected (or the selected one left)
  if (view && !sb.unpicked && !sbChosen(rows)) { const first = boardNeedsList(rows)[0] || (rows[0] && rows[0].agents[0]); sb.selected = first ? first.id : null; }
  const phone = sbPhone.matches;
  const sig = I18N.locale() + JSON.stringify([view && view.sessions, sb.error, sb.filter, sb.query, sb.selected, sb.unpicked, [...sb.unfolded], phone, sb.msg, sb.dismissing]);
  if (sb.sig === sig) return;
  sb.sig = sig;
  // the focus is kept by its key across the render (the search field is never rebuilt)
  const fa = document.activeElement;
  const key = fa && $("sb-board").contains(fa) && fa.dataset ? fa.dataset.sbKey : undefined;
  const counts = boardCounts(rows);
  $("sb-sub").textContent = view ? t("sb.sub", { count: counts.total, sessions: rows.length }) : "";
  renderBoardSummary(counts);
  renderBoardMain(rows, phone);
  renderBoardNeeds(rows);
  renderBoardDetail(rows);
  if ($("sb-msg").textContent !== sb.msg) $("sb-msg").textContent = sb.msg;
  if (key) { const again = $("sb-board").querySelector(`[data-sb-key="${CSS.escape(key)}"]`); if (again) again.focus({ preventScroll: true }); }
}
function renderBoardSummary(counts) {
  const box = $("sb-summary");
  if (!counts.total) { box.replaceChildren(); box.hidden = true; return; }
  box.hidden = false;
  const bar = el("div", "sb-bar");
  bar.setAttribute("aria-hidden", "true");
  for (const s of boardBar(counts)) {
    const seg = el("span", "sb-seg");
    seg.dataset.state = s.state;
    seg.dataset.w = String(s.w);
    if (sb.filter !== "all" && sb.filter !== s.state) seg.dataset.dim = "1";
    bar.append(seg);
  }
  const pills = el("div", "sb-filters");
  pills.setAttribute("role", "group");
  pills.setAttribute("aria-label", t("sb.filters"));
  const pill = (k, label, n) => {
    const b = el("button", "sb-filter");
    b.type = "button";
    b.dataset.filter = k;
    b.dataset.sbKey = `filter:${k}`;
    b.setAttribute("aria-pressed", String(sb.filter === k));
    if (k !== "all") b.append(sbMark(k, false));
    b.append(el("span", "sb-filter-label", label), el("span", "sb-filter-count", String(n)));
    pills.append(b);
  };
  pill("all", t("sb.all"), counts.total);
  for (const k of window.PiaynLib.BOARD_STATES) if (counts[k] > 0) pill(k, t(`sb.state.${k}`), counts[k]);
  box.replaceChildren(bar, pills);
}
function renderBoardMain(rows, phone) {
  const main = $("sb-main");
  if (!sb.view) { main.replaceChildren(el("p", "sb-empty", sb.error ? t("sb.failed", { error: sb.error }) : t("sb.loading"))); return; }
  if (!rows.length) { main.replaceChildren(el("p", "sb-empty", t("sb.empty"))); return; }
  const out = [];
  if (sb.error) out.push(el("p", "sb-empty sb-stale", t("sb.failed", { error: sb.error })));
  for (const r of rows) {
    const row = el("div", "sb-row");
    row.dataset.sid = r.id;
    const head = el("div", "sb-row-head");
    const title = sessionTitle(r.title);
    const link = el("a", "sb-session");
    link.href = `#${r.id}`;
    link.dataset.sbKey = `session:${r.id}`;
    link.dataset.go = r.id;
    link.title = t("sb.openSession", { title });
    const name = el("span", "sb-session-name", title);
    link.append(name);
    if (r.archived) link.append(el("span", "chip sb-archived", t("sb.archived")));
    const parts = window.PiaynLib.BOARD_STATES.filter((k) => r.counts[k] > 0).map((k) => t(`sb.count.${k}`, { count: r.counts[k] }));
    const summary = el("span", "sb-row-summary", parts.join(" · "));
    if (r.needs) summary.dataset.tone = "failed"; else if (r.counts.working) summary.dataset.tone = "working";
    link.append(summary);
    const cells = el("div", "sb-cells");
    cells.setAttribute("role", "group");
    cells.setAttribute("aria-label", title);
    for (const a of r.agents) {
      const c = el("button", "sb-cell");
      c.type = "button";
      c.dataset.id = a.id;
      c.dataset.state = a.state;
      c.dataset.sbKey = `cell:${a.id}`;
      if (boardNeeds(a)) c.dataset.needs = "1";
      if (!boardMatches(a, sb.filter, sb.query)) c.dataset.dim = "1";
      c.setAttribute("aria-pressed", String(a.id === sb.selected));
      c.setAttribute("aria-label", t("sb.cell", { name: a.name, state: sbStateText(a) }));
      c.title = a.name;
      c.append(el("span", "sb-cell-core", boardNeeds(a) ? "!" : ""));
      cells.append(c);
    }
    if (r.older) {
      const o = el("span", "sb-older", t("sb.older", { count: r.older }));
      o.title = t("sb.olderTitle", { count: r.older });
      cells.append(o);
    }
    head.append(link, cells);
    row.append(head);
    const { tiles, more, all, folds } = boardTiles(r, { phone, filter: sb.filter, query: sb.query, unfolded: sb.unfolded.has(r.id), selected: sb.selected });
    if (tiles.length) {
      const live = el("div", "sb-live");
      live.setAttribute("role", "group");
      live.setAttribute("aria-label", t("sb.atWork"));
      for (const a of tiles) {
        const tile = el("button", "sb-tile");
        tile.type = "button";
        tile.dataset.id = a.id;
        tile.dataset.sbKey = `tile:${a.id}`;
        tile.setAttribute("aria-pressed", String(a.id === sb.selected));
        const now = sbNow(a);
        tile.setAttribute("aria-label", t("sb.tileLabel", { name: a.name, now }));
        tile.title = `${a.name}: ${now}`;
        const th = el("span", "sb-tile-head");
        th.append(sbMark("working", false), el("span", "sb-tile-name", a.name), el("span", "sb-tile-state", t("sb.state.working")));
        if (a.stalled) th.append(sbStalledChip());
        tile.append(th, el("span", "sb-tile-now", now));
        const meta = sbMeta(a);
        if (meta) tile.append(el("span", "sb-tile-meta", meta));
        live.append(tile);
      }
      if (folds) {
        const m = el("button", "sb-more", all ? t("sb.fewer") : t("sb.more", { count: more }));
        m.type = "button";
        m.dataset.unfold = r.id;
        m.dataset.sbKey = `more:${r.id}`;
        live.append(m);
      }
      row.append(live);
    }
    out.push(row);
  }
  main.replaceChildren(...out);
}
function renderBoardNeeds(rows) {
  const box = $("sb-needs");
  const needs = boardNeedsList(rows);
  if (!needs.length) { box.replaceChildren(); box.hidden = true; return; }
  box.hidden = false;
  const titles = new Map(rows.map((r) => [r.id, sessionTitle(r.title)]));
  const head = el("div", "sb-label");
  head.append(el("span", "", t("sb.needs")), el("span", "sb-needs-count", String(needs.length)));
  const list = [head];
  for (const a of needs) {
    const b = el("button", "sb-need");
    b.type = "button";
    b.dataset.id = a.id;
    b.dataset.sbKey = `need:${a.id}`;
    b.setAttribute("aria-pressed", String(a.id === sb.selected));
    const text = el("span", "sb-need-main");
    const top = el("span", "sb-need-head");
    top.append(el("b", "", a.name), el("span", "sb-need-what", t("sb.needsFailed")));
    text.append(top, el("span", "sb-need-session", titles.get(a.sid) || ""));
    b.append(sbMark("failed", true), text);
    list.push(b);
  }
  box.replaceChildren(...list);
}
function renderBoardDetail(rows) {
  const box = $("sb-detail");
  const a = sb.view ? sbChosen(rows) : null;
  if (!a) { box.replaceChildren(); box.hidden = true; return; }
  box.hidden = false;
  box.dataset.state = a.state;
  const row = rows.find((r) => r.id === a.sid);
  const head = el("div", "sb-detail-head");
  const st = el("span", "sb-detail-state", sbStateText(a));
  st.dataset.state = a.state;
  head.append(sbMark(a.state, boardNeeds(a)), el("span", "sb-detail-name", a.name), st);
  if (sbPhone.matches) {
    const x = el("button", "icon-btn sb-detail-close");
    x.type = "button";
    x.dataset.sbKey = "detail-close";
    x.setAttribute("aria-label", t("sb.unselect"));
    x.title = t("sb.unselect");
    x.append(icon("x"));
    head.append(x);
  }
  const facts = el("dl", "sb-facts");
  const fact = (k, v) => { facts.append(el("dt", "", t(k)), v); };
  const session = el("a", "sb-link", sessionTitle(row ? row.title : ""));
  session.href = `#${a.sid}`;
  session.dataset.go = a.sid;
  session.dataset.sbKey = "detail-session";
  const sdd = el("dd");
  sdd.append(session);
  fact("sb.session", sdd);
  const when = el("dd", "sb-when", sbWhen(a) || "—");
  if (a.state === "working" && sbSince(a)) when.dataset.at = String(sbSince(a));
  fact(a.state === "working" ? "sb.running" : "sb.ended", when);
  if (a.asked) fact("sb.asked", el("dd", "sb-asked", a.asked));
  // (Stage 5.0k, D267; after pi-pocket (MIT) a3783634) the model it runs on now, ↗ when not its parent's
  if (a.model) {
    const dd = el("dd", "sb-model", boardModelText(a.model, true));
    if (a.model.other) { const o = el("span", "sb-model-other", " ↗"); o.title = t("sb.modelOther"); dd.append(o); }
    fact("sb.model", dd);
  }
  if (a.workflow) fact("wf.boardFactLabel", el("dd", "sb-wf", t("wf.boardFact", { run: a.workflow.run, node: a.workflow.node, attempt: a.workflow.attempt }))); // (Stage 5.2l)
  if (a.state === "working") fact("sb.now", el("dd", "sb-now", sbNow(a)));
  if (a.lastAt) {
    const dd = el("dd", "sb-last", sbLast(a));
    if (a.stalled) dd.append(" ", sbStalledChip());
    fact("sb.last", dd);
  }
  if (a.queued) fact("sb.waiting", el("dd", "sb-queued", t("sb.queuedTitle", { count: a.queued })));
  if (a.state === "failed" && a.error) fact("sb.error", el("dd", "sb-error", a.error));
  const acts = el("div", "sb-actions");
  const open = el("a", "btn btn-primary sb-open", t("sb.openOne"));
  open.href = `#${a.id}`;
  open.dataset.go = a.id;
  open.dataset.sbKey = "open";
  acts.append(open);
  if (a.state === "working") {
    const stop = el("button", "btn btn-outline sb-stop", t("sb.stop"));
    stop.type = "button";
    stop.dataset.sbKey = "stop";
    stop.dataset.act = "stop";
    acts.append(stop);
  }
  if (boardNeeds(a)) {
    const d = el("button", "btn btn-outline sb-dismiss", t("sb.dismiss"));
    d.type = "button";
    d.dataset.sbKey = "dismiss";
    d.dataset.act = "dismiss";
    d.title = t("sb.dismissTitle");
    d.disabled = sb.dismissing === `${a.id}:${a.answeredAt}`;
    acts.append(d);
  }
  box.replaceChildren(head, facts, acts);
}
/** The running times tick (text only) while the board shows. */
function tickBoard() {
  if (!sb || !sb.view) return;
  for (const n of $("sb-board").querySelectorAll(".sb-when[data-at]")) {
    const txt = sbElapsed(sbServerNow() - Number(n.dataset.at));
    if (n.textContent !== txt) n.textContent = txt;
  }
}

/** Select a subagent (a square, a sub-tile, a Needs you row); the second click in a moment opens it. */
function sbPick(id) {
  const now = Date.now();
  if (sb.last && sb.last.id === id && now - sb.last.at < SB_DOUBLE_MS) { sb.last = null; sbGo(id); return; }
  sb.last = { id, at: now };
  if (sb.selected !== id) sb.msg = "";
  sb.selected = id;
  sb.unpicked = false;
  renderBoard();
}
/** Open a session (a subagent's or a row's): its hash; the board closes on the hashchange (the open one: at once). */
function sbGo(id) {
  if (id === current) { closeBoard(false); return; }
  location.hash = `#${id}`;
}
function sbClick(e) {
  if (!sb) return;
  const go = e.target.closest("a[data-go]");
  if (go) { if (go.dataset.go === current) { e.preventDefault(); closeBoard(false); } return; } // (another: the link's hashchange)
  const b = e.target.closest("button");
  if (!b || !$("sb-board").contains(b)) return;
  if (b.classList.contains("sb-filter")) { sb.filter = sb.filter === b.dataset.filter ? "all" : b.dataset.filter; renderBoard(); }
  else if (b.classList.contains("sb-cell") || b.classList.contains("sb-tile") || b.classList.contains("sb-need")) sbPick(b.dataset.id);
  else if (b.dataset.unfold) { const id = b.dataset.unfold; if (!sb.unfolded.delete(id)) sb.unfolded.add(id); renderBoard(); }
  else if (b.classList.contains("sb-detail-close")) { sb.selected = null; sb.unpicked = true; sb.msg = ""; renderBoard(); }
  else if (b.dataset.act === "stop") boardStop();
  else if (b.dataset.act === "dismiss") boardDismiss();
}
function sbKey(e) {
  if (!sb || e.isComposing || e.keyCode === 229) return;
  const panel = document.querySelector("#sb-board .sb-panel");
  const typing = e.target === sbInput();
  if (e.key === "Escape") {
    e.preventDefault(); e.stopPropagation();
    if (typing && sbInput().value) { sbInput().value = ""; sb.query = ""; renderBoard(); return; } // (this Esc clears the search)
    closeBoard(true);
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
  if (typing || e.altKey || e.ctrlKey || e.metaKey) return;
  const cell = e.target.closest && e.target.closest(".sb-cell");
  if (e.key === "Enter") {
    if (cell) { e.preventDefault(); sbGo(cell.dataset.id); }
    else if (sb.selected && !e.target.closest("button, a, input")) { e.preventDefault(); sbGo(sb.selected); }
    return;
  }
  const to = boardMove(boardGrid(boardRows(sb.view || { sessions: [] })), sb.selected, e.key);
  if (!to) return;
  e.preventDefault();
  sb.selected = to;
  sb.unpicked = false;
  sb.msg = "";
  renderBoard();
  // the focus goes with the selection: what a screen reader says and what Enter opens are the square shown
  const c = $("sb-board").querySelector(`.sb-cell[data-id="${CSS.escape(to)}"]`);
  if (c) { c.focus({ preventScroll: true }); c.scrollIntoView({ block: "nearest" }); }
}

async function boardStop() {
  const a = sbChosen(boardRows(sb.view));
  if (!a || a.state !== "working") return;
  // (Stage 5.2l, D276) a workflow node's Stop cancels the node (its run follows), not only its current work
  try { await (a.workflow ? api(`/api/sessions/${a.sid}/workflows/${a.workflow.run}/cancel`, { method: "POST", body: JSON.stringify({ nodes: [a.workflow.node] }) }) : api(`/api/sessions/${a.id}/abort`, { method: "POST" })); sb.msg = ""; }
  catch (err) { if (!sb) return; sb.msg = t("sb.stopFailed", { error: requestErrorText(err.code || "", err.message, err.params) }); renderBoard(); return; }
  loadBoard();
}
async function boardDismiss() {
  const a = sbChosen(boardRows(sb.view));
  if (!a || !boardNeeds(a)) return;
  const asked = `${a.id}:${a.answeredAt}`;
  sb.dismissing = asked;
  renderBoard();
  let r;
  try { r = await api("/api/subagents/dismiss", { method: "POST", body: JSON.stringify({ parent: a.sid, name: a.name, at: a.answeredAt }) }); }
  catch (err) { if (!sb) return; sb.dismissing = null; sb.msg = t("sb.dismissFailed", { error: requestErrorText(err.code || "", err.message, err.params) }); renderBoard(); return; }
  if (!sb) return;
  if (r && r.newer) { sb.dismissing = null; sb.msg = t("sb.notDismissed", { name: a.name }); }
  loadBoard();
}

/** Fetch the board (one request at a time: one asked meanwhile runs after it), then the next by the timer. */
async function loadBoard() {
  if (!sb) return;
  if (sb.loading) { sb.again = true; return; }
  clearTimeout(sb.timer);
  sb.due = 0;
  // a hidden tab asks nothing (the next timer, or the stream's events once it shows, ask again)
  if (document.hidden) { sb.due = Date.now() + 15000; sb.timer = setTimeout(loadBoard, 15000); return; }
  sb.loading = true;
  const me = sb;
  try {
    const data = await api("/api/subagents/board");
    if (sb !== me) return;
    sb.view = boardView(data);
    sb.offset = sb.view.now ? sb.view.now - Date.now() : 0;
    sb.error = "";
    if (sb.dismissing) sb.dismissing = null;
  } catch (err) {
    if (sb !== me) return;
    sb.error = requestErrorText(err.code || "", err.message, err.params);
  } finally {
    me.loading = false;
  }
  renderBoard();
  if (sb.again) { sb.again = false; loadBoard(); return; }
  if (sb.due) return; // (Stage 4.8g, D243) an event's ask set while this one was on its way stays (boardSoon; its answer may be older)
  const working = !!sb.view && sb.view.sessions.some((s) => s.agents.some((a) => a.state === "working"));
  sb.due = Date.now() + (working ? 3000 : 15000);
  sb.timer = setTimeout(loadBoard, working ? 3000 : 15000);
}
/** Fetch again soon (an event said something changed): one waiting fetch, never put off by the next event. */
function boardSoon() {
  if (!sb) return;
  const at = Date.now() + 400;
  if (sb.due && sb.due <= at) return;
  clearTimeout(sb.timer);
  sb.due = at;
  sb.timer = setTimeout(loadBoard, 400);
}

function openBoard() {
  if (sb) return;
  App.closeOverlays("open:overlay");
  const a = document.activeElement;
  if (document.body.classList.contains("drawer-open")) setDrawer(false);
  sb = { opener: a && a !== document.body ? a : null, view: null, offset: 0, error: "", filter: "all", query: "", selected: null, unfolded: new Set(), timer: 0, due: 0, loading: false, again: false, sig: "", msg: "", dismissing: null, last: null, unpicked: false, tick: setInterval(tickBoard, 1000) };
  sbInput().value = "";
  renderBoard();
  $("sb-board").hidden = false;
  backStack.open("subagents-board", () => closeBoard(true));
  $("app").inert = true;
  (desktop() ? sbInput() : $("sb-close")).focus(); // (a phone's keyboard comes up only when asked for)
  loadBoard();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeBoard(refocus) {
  if (!sb) return;
  const { opener } = sb;
  clearTimeout(sb.timer);
  clearInterval(sb.tick);
  sb = null;
  backStack.close("subagents-board");
  $("sb-board").hidden = true;
  for (const id of ["sb-summary", "sb-needs", "sb-main", "sb-detail", "sb-msg"]) $(id).replaceChildren();
  $("app").inert = false;
  syncInert();
  if (refocus && opener && opener.isConnected && !opener.closest("[inert]") && opener.getClientRects().length) opener.focus();
}
App.overlay("subagents-board", { close: () => closeBoard(), closeOn: { login: 85, hashchange: 45, "open:overlay": 45, "open:launcher": 55, "open:settings": 65, settings: 55 } });
sbPhone.addEventListener("change", () => { if (sb) { sb.sig = ""; renderBoard(); } });
document.addEventListener("visibilitychange", () => { if (sb && !document.hidden) boardSoon(); }); // (a hidden tab asked nothing)
// every session's busy changed (a subagent started or stopped working), or a stream (re)opened: fetch again soon
function onBoardActivity() { if (sb) boardSoon(); }
App.onSse("sessions", onBoardActivity, { stream: "both", order: 135 }); // (Stage 3.8i)
App.onSse("open", onBoardActivity, { stream: "both", order: 145 }); // (Stage 3.8i: events may have been missed)
App.on("relocalize", () => { labelBoard(); if (sb) { sb.sig = ""; renderBoard(); } }, 295);
App.on("launcher", (L) => L.act(t("sb.menu"), "sparkle", () => { leaveSettings(); openBoard(); }, { keys: "Alt B", keywords: "subagents board all sessions" }), 85);
// the open session's menu, while it has subagents or is one
App.on("sessionMenu", (menu, s) => menu.item({ act: "subagents-board", icon: "sparkle", label: "sb.menu", hidden: s.id !== current || !(window.PiaynLib.subagentList(lastState).length || window.PiaynLib.subagentParent(lastState)), run: () => openBoard() }), 85);
// Alt+B: opens the board, or closes it when open; nothing behind another modal or the picker
addEventListener("keydown", (e) => {
  if ($("app").hidden || pk || e.defaultPrevented) return;
  if (!boardShortcut(e, { mac: isMac, typing: isTyping(e.target), altGraph: !!(e.getModifierState && e.getModifierState("AltGraph")) })) return;
  if (sb) { e.preventDefault(); closeBoard(true); return; }
  if ($("app").inert) return;
  e.preventDefault();
  leaveSettings();
  openBoard();
});

// ---- Settings > Extensions > Subagents: when one at work counts as stalled (Stage 4.9j, D254; data/stall.json) ----
let sbStallMin = null, sbStallLoading = false, sbStallBusy = false;
const sbMinutes = (m) => (m % 60 === 0 ? t("ext.subagents.hours", { count: m / 60 }) : t("ext.subagents.minutes", { count: m }));
function sbStallCard(row, card) {
  if (row.id !== "subagents") return;
  const box = el("div", "sb-stall");
  const cur = sbStallMin;
  const options = cur === null ? [{ value: "", label: "…", icon: "clock" }] : stallChoices(cur).map((m) => ({ value: String(m), label: sbMinutes(m), icon: "clock" }));
  box.append(el("span", "sb-stall-label", t("ext.subagents.stalled")), mcpSelect({ key: "sb-stall", label: "", name: t("ext.subagents.stalled"), options, value: cur === null ? "" : String(cur), onPick: (v) => sbSaveStall(Number(v)), disabled: cur === null || sbStallBusy }));
  card.append(box, el("p", "field-hint sb-stall-hint", t("ext.subagents.stalledHint")));
  if (cur === null && !sbStallLoading) {
    sbStallLoading = true;
    api("/api/subagents/settings").then((r) => { if (Number.isSafeInteger(r.stalledMinutes)) sbStallMin = r.stalledMinutes; }).catch(() => {}).finally(() => {
      sbStallLoading = false;
      if (sbStallMin !== null && typeof renderExtensions === "function" && page === "settings" && settingsTab === "extensions") renderExtensions();
    });
  }
}
App.on("extCard", sbStallCard, 12);
async function sbSaveStall(n) {
  if (!Number.isSafeInteger(n) || n === sbStallMin) return;
  sbStallBusy = true;
  try {
    const r = await api("/api/subagents/settings", { method: "POST", body: JSON.stringify({ stalledMinutes: n }) });
    sbStallMin = r.stalledMinutes;
  } catch (err) { if (err.message !== "unauthorized" || err.code) notice(() => t("ext.subagents.stalledFailed", { error: requestErrorText(err.code, err.message, err.params) })); }
  sbStallBusy = false;
  if (typeof renderExtensions === "function" && page === "settings" && settingsTab === "extensions") {
    renderExtensions();
    document.querySelector('#se-list [data-ui-key="sb-stall"]')?.focus();
  }
}
