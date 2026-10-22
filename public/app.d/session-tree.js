// ---- session tree (Stage 3.6a, D125): the sidebar nests a team's members right under their lead's row (one level).
// app.js renderSessions asks the hook "sessionTree" for each list part's order (listRows; it writes data-depth on a nested
// row, css.d/session-tree.css indents it); the order is public/lib.d/session-tree.js sessionTreeRows. A lead's row gets
// a fold button (before its link, as the ⋯ sits after it) and, folded, the number of members it hides. Folded leads are
// remembered in this browser (localStorage piayn.tree.collapsed); while searching nothing is folded (a lead's button shows
// expanded and is disabled). Opening a member unfolds its lead once (at the first render that lists the member), so a
// reload on #<member> shows it too.
const { sessionTreeRows, sessionTreeLines, readTreeCollapsed, writeTreeCollapsed } = window.PiaynLib;
let stCollapsed = readTreeCollapsed(store()); // folded leads (localStorage piayn.tree.collapsed)
const stEntries = new Map(); // lead id -> its entry of the last render ({ kids, open, searching? }): its row's button
let stPending = null; // a session just opened: its lead unfolds at the first render whose list part holds its row

/** One list part's rows to draw ([{ s, depth, kids, open, tree }]; tree: the connector lines, Stage 3.6g — ctx.grouped in a
    Projects view group); the open member's lead unfolds first (once per open). */
function stTree(list, ctx) {
  if (stPending) {
    const s = list.find((x) => x && x.id === stPending);
    if (s) { stPending = null; if (s.link && stCollapsed.delete(s.link.sessionId)) writeTreeCollapsed(store(), stCollapsed); }
  }
  const searching = !!(ctx && ctx.searching);
  const rows = sessionTreeRows(list, { collapsed: stCollapsed, searching });
  for (const e of rows) if (e.kids) stEntries.set(e.s.id, searching ? { ...e, searching } : e); else stEntries.delete(e.s.id);
  return sessionTreeLines(rows, !!(ctx && ctx.grouped));
}
App.on("sessionTree", stTree, 16);

/** A lead's row: its fold button first in the row (before the link) and, folded, the count of the members it hides. */
function stRowToggle(s, line, row) {
  const e = stEntries.get(s.id);
  if (!e || !e.kids) return;
  const b = el("button", "st-toggle");
  b.type = "button";
  b.setAttribute("aria-expanded", String(e.open));
  const label = t(e.open ? "tree.collapse" : "tree.expand", { title: sessionTitle(s.title), count: e.kids });
  b.setAttribute("aria-label", label);
  b.title = label;
  if (e.searching) b.disabled = true; // (folds are ignored while searching: a click would change only the stored fold)
  b.append(icon("chevron-down"));
  b.onclick = (ev) => { ev.preventDefault(); ev.stopPropagation(); stToggle(s.id); };
  row.append(b); // (first in the row: sessionRow appends the link and ⋯ after this hook)
  if (!e.open) {
    const n = el("span", "st-count", String(e.kids));
    n.setAttribute("aria-hidden", "true");
    line.append(n);
  }
}
App.on("sessionRow", stRowToggle, 16);

/** Folds or unfolds a lead, remembers it, redraws the list and puts the focus on the lead's new button. */
function stToggle(id) {
  if (!stCollapsed.delete(id)) stCollapsed.add(id);
  writeTreeCollapsed(store(), stCollapsed);
  renderSessions();
  const b = $("sessions").querySelector(`.s-row[data-id="${CSS.escape(id)}"] .st-toggle`);
  if (b) b.focus();
}

/**
 * A session opened: its lead unfolds at the next render that lists it (right after the open, when the lead is folded in
 * the lists). That redraw waits for a microtask: inside the sessionOpen chain (before order 80 drops the old lastState)
 * renderSessions' syncHeader would draw the previous session's branch pill and plan bar for the new one.
 */
function stReveal(id) {
  stPending = id;
  const s = knownSessions().find((x) => x && x.id === id);
  if (s && s.link && stCollapsed.has(s.link.sessionId)) queueMicrotask(() => { if (current === id) renderSessions(); }); // (its stTree unfolds the lead)
}
App.on("sessionOpen", stReveal, 66);
