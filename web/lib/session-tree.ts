// ---- session tree (Stage 3.6a, D125): the sidebar's order with a team's members under their lead (app.js listRows,
// hook "sessionTree"; public/app.d/session-tree.js), and the folded leads remembered in this browser.
const ID = /^\d{1,15}$/, KEY = "piayn.tree.collapsed", MAX = 500;
/**
 * rows (one list part, in the order the list shows it) -> [{ s, depth, kids, open }] in the order to draw. A row whose
 * link.sessionId names another row of `rows` that has no link of its own goes right after that row (depth 1; among
 * themselves in the rows' order); every other row stays where it is (depth 0). kids: a lead's nested rows (0 for the
 * others); open: false for a lead in opts.collapsed (a Set of ids), whose nested rows are then left out, except while
 * opts.searching. The rows are not changed. Not an array: [].
 * (Stage 11.3d, D570) A lead's entry has `team`: its nested rows (also when they are not drawn). opts.members false (the
 * list without its team members, the default since D570 — "Show members in the list" sets it true) and not searching:
 * the nested rows are left out, the lead's entry `hidden` (its fold has no say). A link `ended` (its lead deleted) nests
 * nowhere: a row of its own.
 */
export function sessionTreeRows(rows: any, opts: any = {}) {
  const list = Array.isArray(rows) ? rows.filter((s) => s && typeof s.id === "string") : [];
  const collapsed = opts && opts.collapsed instanceof Set ? opts.collapsed : new Set();
  const searching = !!(opts && opts.searching);
  const hide = !!(opts && opts.members === false) && !searching;
  const byId = new Map();
  for (const s of list) if (!byId.has(s.id)) byId.set(s.id, s);
  const leadOf = (s: any) => {
    const id = s.link && typeof s.link.sessionId === "string" && !s.link.ended ? s.link.sessionId : "";
    if (!id || id === s.id) return "";
    const lead = byId.get(id);
    return lead && !lead.link ? id : "";
  };
  const kids = new Map(); // lead id -> its rows, in the list's order
  const top = [];
  for (const s of list) {
    const lead = leadOf(s);
    if (!lead) { top.push(s); continue; }
    const k = kids.get(lead);
    if (k) k.push(s); else kids.set(lead, [s]);
  }
  const out = [];
  const drawn = new Set(); // (a row listed twice: its first place only gets its family)
  for (const s of top) {
    const k = drawn.has(s.id) ? [] : kids.get(s.id) || [];
    drawn.add(s.id);
    const open = !k.length || (!hide && (searching || !collapsed.has(s.id)));
    out.push(k.length ? { s, depth: 0, kids: k.length, open, team: k, ...(hide ? { hidden: true } : {}) } : { s, depth: 0, kids: 0, open });
    if (open) for (const kid of k) out.push({ s: kid, depth: 1, kids: 0, open: true });
  }
  return out;
}
/**
 * Tree lines (Stage 3.6g, D128): the drawn rows (sessionTreeRows' order) -> the same entries with `tree`, the
 * connectors web/features/sidebar/sidebar.css draws left of a row. One char per column: an ancestor's column is "|" (its line
 * goes on below this row) or "_" (it ended above), then the row's own "t" (├) or "l" (└, the last of its siblings).
 * grouped (the Projects view's project group): every row hangs under the project ("t"/"l"; a nested row "|t", "|l",
 * "_t", "_l"); else only nested rows hang, under their lead ("t"/"l"), a top-level row has "". Not an array: [].
 */
export function sessionTreeLines(rows: any, grouped: any) {
  const out = (Array.isArray(rows) ? rows : []).map((e) => ({ ...e, tree: "" }));
  let lastTop = -1;
  out.forEach((e, i) => { if (!e.depth) lastTop = i; });
  let lead = -1;
  out.forEach((e, i) => {
    if (!e.depth) { lead = i; if (grouped) e.tree = i === lastTop ? "l" : "t"; return; }
    const own = out[i + 1] && out[i + 1].depth ? "t" : "l";
    e.tree = grouped ? (lead >= 0 && lead < lastTop ? "|" : "_") + own : own;
  });
  return out;
}
/** The folded leads (a Set of ids) from storage; nothing on any failure. */
export function readTreeCollapsed(store: any) {
  try {
    const v = store ? JSON.parse(store.getItem(KEY) || "[]") : [];
    return new Set(Array.isArray(v) ? v.filter((x) => typeof x === "string" && ID.test(x)).slice(-MAX) : []);
  } catch { return new Set(); }
}
/** Stores the folded leads (the newest MAX; removes the key when empty); a failure is ignored. */
export function writeTreeCollapsed(store: any, set: any) {
  try {
    if (!store) return;
    const ids = [...(set || [])].filter((x) => typeof x === "string" && ID.test(x)).slice(-MAX);
    if (ids.length) store.setItem(KEY, JSON.stringify(ids)); else store.removeItem(KEY);
  } catch {}
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { sessionTreeRows, sessionTreeLines, readTreeCollapsed, writeTreeCollapsed });
}
