// ---- find in session (Stage 2.5i; adapted from pi-pocket (MIT) web/sheets/find.js FindSheet): Ctrl+F / ⌘F (or the
// session ⋯ menu) opens #find under the top bar. The server searches the session's whole stored history (GET
// /api/sessions/:id/search, masked snippets, newest first, at most 100), so matches in earlier history and in folded
// cards are found too; the arrows (Enter older, Shift+Enter newer) go to a match: its item in the log (data-eid /
// data-itype, PiaynLib.findTarget), loading earlier history page by page until it is there (at most FIND_PAGES), its
// folded group and cards opened, outlined (data-find) and scrolled to. Every hit in the log's text is marked with the CSS
// Custom Highlight API (no node of the log changes; repainted when the log does), where the browser has it. Esc in the
// bar closes it and is consumed (no Esc-Esc stop). Ctrl+F again while its box has focus is the browser's own find.
const { findNeedle, findRanges, findStep, findTarget, findWho, findCount } = window.PiaynLib;
const FIND_PAGES = 25, FIND_PAINT_MAX = 2000, FIND_DEBOUNCE = 250;
function openFind() {
  if (!current || page === "settings") return;
  App.closeOverlays("open:menu");
  if (document.body.classList.contains("drawer-open")) setDrawer(false); // (a phone: the menu is in the drawer, over the bar)
  const bar = $("find"), q = $("find-q");
  const reopen = !bar.hidden;
  bar.hidden = false;
  backStack.open("find", () => closeFind(false));
  q.focus();
  q.select();
  if (!findObserver && typeof MutationObserver === "function") {
    findObserver = new MutationObserver(queueFindPaint);
    findObserver.observe($("log"), { childList: true, subtree: true, characterData: true });
  }
  // (a reopened bar searches again: the session has new messages since)
  if (!reopen && q.value.trim()) runFind(false); else syncFind();
}
/**
 * (Stage 7.3a, D382) Whether find is offered: a session is open and its log shows (data-view "chat"). An empty session
 * (no message yet) shows the empty view instead, which hides #find with the log (a .view-chat part): its bar opened
 * where no one could see it or type in it, and there is nothing to find. Ctrl+F / ⌘F leaves such a page to the
 * browser's own find (its keydown handler below); the session menu's Find and the launcher's are not there. A menu is
 * built when it opens and the launcher when it shows, so once a message is in they offer it again.
 */
function findShows() { return !!current && root.dataset.view === "chat"; }
App.on("sessionMenu", (menu, s) => menu.item({ act: "find", icon: "search", label: "find.open", hidden: s.id !== current || !findShows(), run: () => openFind() }), 30); // (finds in the open session's log)
// (opened over settings: the session shows first; openFind does nothing under settings)
App.on("launcher", (L) => { if (findShows()) L.act(t("find.open"), "search", () => { leaveSettings(); openFind(); }, { keys: "Mod F" }); }, 30);
function closeFind(refocus) {
  const bar = $("find");
  clearTimeout(find.timer);
  find = { ...find, sid: null, matches: [], total: 0, i: -1, seq: find.seq + 1, loading: false, error: "", q: "" };
  if (findObserver) { findObserver.disconnect(); findObserver = null; }
  for (const n of $("log").querySelectorAll("[data-find]")) delete n.dataset.find;
  if (window.CSS && CSS.highlights) { CSS.highlights.delete("piayn-find"); CSS.highlights.delete("piayn-find-current"); }
  if (bar.hidden) return;
  bar.hidden = true;
  backStack.close("find");
  $("find-snip").hidden = true;
  if (refocus) text.focus({ preventScroll: true });
}
function syncFind() {
  const n = find.matches.length, count = find.error ? "" : findCount(find);
  $("find-count").textContent = count;
  $("find-count").title = find.total > n ? t("find.newest", { count: n }) : "";
  $("find-prev").disabled = $("find-next").disabled = n === 0;
  const snip = $("find-snip"), m = find.matches[find.i];
  if (find.error) { snip.className = "find-snip find-error"; snip.replaceChildren(find.error); snip.hidden = false; }
  else if (m) {
    // the snippet is the server's (masked); built from text nodes, the hit in a <mark>
    const s = String(m.snippet || ""), a = Math.max(0, Number(m.from) || 0), b = a + Math.max(0, Number(m.len) || 0);
    snip.className = "find-snip";
    snip.replaceChildren(el("span", "find-who", findWho(m)), s.slice(0, a), el("mark", "", s.slice(a, b)), s.slice(b));
    snip.title = s;
    snip.hidden = false;
  } else snip.hidden = true;
  queueFindPaint();
}
/** Search the open session for the box's text; then show the newest match if it is in the log (`load`: else load it). */
async function runFind(load) {
  clearTimeout(find.timer);
  find.timer = 0;
  const q = $("find-q").value.trim(), sid = current, seq = ++find.seq;
  find.sid = sid;
  if (!q || !sid) { Object.assign(find, { q: "", matches: [], total: 0, i: -1, loading: false, error: "" }); syncFind(); return; }
  find.loading = true; find.error = "";
  syncFind();
  let r;
  try { r = await api(`/api/sessions/${sid}/search?q=${encodeURIComponent(q)}`); } catch (err) {
    if (seq !== find.seq) return;
    Object.assign(find, { q, matches: [], total: 0, i: -1, loading: false, error: t("find.failed", { error: requestErrorText(err.code, err.message, err.params) }) });
    syncFind();
    return;
  }
  if (seq !== find.seq || current !== sid) return; // another search (or session) meanwhile
  Object.assign(find, { q, matches: Array.isArray(r.matches) ? r.matches : [], total: Number(r.total) || 0, i: -1, loading: false, error: "" });
  syncFind();
  if (find.matches.length) await findGo(0, load);
}
/** The log node of a match (one of its entry's items), or undefined while it is not in the log. */
function findNode(m) {
  // a step a long group leaves out (Stage 3.8d, groupCut): the group shows whole first, and stays so (an entry's items
  // may straddle the cut, so this is asked even when some of them are drawn)
  const eid = Number(m.entryId);
  for (const g of $("log").querySelectorAll(".tool-group")) if (g.__item && groupHides(g.__item, groupWhole.has(groupChoiceKey(g)), eid)) showGroupWhole(g, false);
  const cands = [...$("log").querySelectorAll(`[data-eid="${eid}"]`)].map((node) => ({ type: node.dataset.itype, node }));
  return findTarget(cands, m);
}
/** Show match `i`: placed in the log (`load`: loading earlier history until it is there), unfolded, outlined, in view. */
async function findGo(i, load) {
  const m = find.matches[i], sid = current, seq = find.seq;
  if (!m) return;
  find.i = i;
  syncFind();
  let node = findNode(m);
  for (let k = 0; !node && load && k < FIND_PAGES; k++) {
    const live = lastState ? lastState.items : [];
    const oldest = oldestEntryId([...earlier.items, ...live]);
    const more = earlier.items.length ? earlier.hasMore : !!(lastState && lastState.earlier);
    if (oldest === undefined || oldest <= m.entryId || !more) break;
    if (earlier.loading) await new Promise((r) => setTimeout(r, 120));
    else await loadEarlier();
    if (current !== sid || find.seq !== seq || find.i !== i) return; // closed, searched again or moved on meanwhile
    if (!earlier.loading && oldestEntryId([...earlier.items, ...(lastState ? lastState.items : [])]) === oldest) break; // (the load failed)
    node = findNode(m);
  }
  if (!node) {
    // (while typing, a match not in the log yet is not chosen: Enter loads it)
    if (!load) { find.i = -1; syncFind(); } else $("find-count").textContent = t("find.notShown");
    return;
  }
  for (const n of $("log").querySelectorAll("[data-find]")) if (n !== node) delete n.dataset.find;
  node.dataset.find = "1";
  if (node.classList.contains("msg-user")) setUserFold(node, true); // a folded long message (Stage 2.5n)
  // unfold what hides it: its tool-call group (kept open, as a click would), its own card, inner folds holding the hit
  for (let p = node.parentElement; p && p !== $("log"); p = p.parentElement) {
    if (p.classList.contains("tool-group") && !p.classList.contains("open")) { groupChoice.set(groupChoiceKey(p), true); showGroup(p, true); }
  }
  if (node.tagName === "DETAILS" && !node.open) { node.open = true; node.dataset.user = "1"; }
  const needle = findNeedle(find.q);
  // the server searched the whole output, the card shows its last 8000 characters: a hit in the clipped start loads it
  const full = node.querySelector(".tool-body > .tool-full");
  if (full && !findRanges(node.textContent, needle, 1).length) {
    await showFullOutput(full);
    if (current !== sid || find.seq !== seq || find.i !== i || !node.isConnected) return;
  }
  for (const d of node.querySelectorAll("details")) if (!d.open && findRanges(d.textContent, needle, 1).length) d.open = true;
  const smooth = !matchMedia("(prefers-reduced-motion: reduce)").matches;
  landLog(() => node.scrollIntoView({ block: "center", behavior: smooth ? "smooth" : "auto" })); // (on the items' real heights)
  paintFind();
}
function queueFindPaint() {
  if (findPaintQueued) return;
  findPaintQueued = true;
  requestAnimationFrame(paintFind);
}
/** Mark every hit of the box's text in the log (the outlined item's in the current color); at most FIND_PAINT_MAX. */
function paintFind() {
  findPaintQueued = false;
  if (!(window.CSS && CSS.highlights && typeof Highlight === "function")) return;
  const needle = $("find").hidden ? "" : findNeedle($("find-q").value);
  if (!needle) { CSS.highlights.delete("piayn-find"); CSS.highlights.delete("piayn-find-current"); return; }
  const log = $("log"), cur = log.querySelector("[data-find]"), all = [], mine = [];
  const walk = document.createTreeWalker(log, NodeFilter.SHOW_TEXT);
  for (let n = walk.nextNode(); n && all.length + mine.length < FIND_PAINT_MAX; n = walk.nextNode()) {
    for (const [a, b] of findRanges(n.data, needle, FIND_PAINT_MAX - all.length - mine.length)) {
      const r = document.createRange();
      r.setStart(n, a); r.setEnd(n, b);
      (cur && cur.contains(n) ? mine : all).push(r);
    }
  }
  CSS.highlights.set("piayn-find", new Highlight(...all));
  CSS.highlights.set("piayn-find-current", new Highlight(...mine));
}
/** Enter / the arrows: a stale result (the box changed) is searched first, then shown; else the next one that way. */
async function findMove(dir) {
  if (find.timer || find.q !== $("find-q").value.trim()) { await runFind(true); return; }
  const i = findStep(find.i, find.matches.length, dir);
  if (i >= 0) await findGo(i, true);
}
$("find-q").addEventListener("input", () => {
  clearTimeout(find.timer);
  find.timer = setTimeout(() => runFind(false), FIND_DEBOUNCE);
  queueFindPaint();
});
$("find").addEventListener("keydown", (e) => {
  // consumed: never also an Esc-Esc stop press, nor the drawer's Esc
  if (e.key === "Escape" && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); e.stopPropagation(); closeFind(true); return; }
  if (e.key === "Enter" && e.target === $("find-q") && !e.isComposing && e.keyCode !== 229) { e.preventDefault(); findMove(e.shiftKey ? -1 : 1); }
});
$("find-prev").onclick = () => findMove(1);
$("find-next").onclick = () => findMove(-1);
$("find-close").onclick = () => closeFind(true);
addEventListener("keydown", (e) => {
  if ((e.key || "").toLowerCase() !== "f" || e.altKey || e.shiftKey || !(isMac ? e.metaKey : e.ctrlKey)) return;
  if ($("app").hidden || $("app").inert || page === "settings" || pk || !current || root.dataset.view !== "chat") return;
  if (document.activeElement === $("find-q")) return; // a second Ctrl+F: the browser's own find
  e.preventDefault();
  openFind();
});
