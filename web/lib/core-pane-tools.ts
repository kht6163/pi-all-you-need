// (Stage 8.9a, D437) web/lib/core.ts's keyed reconcile, adoptNodes and a tool card's compact target: none of it is on
// the first screen (a pane's or a lazy chunk's; the bundle keeps a module whole in one chunk, so the first screen's
// helpers are in other core-*.ts modules). core.ts holds the lib's window, the export object and the i18n lookup (t);
// each core-*.ts's install puts its names on PiaynLib (web/lib/index.ts, tests only).

/**
 * Keyed in-place update of parent's children: nodes are matched by node.dataset.key; a node whose signature changed
 * is passed to update(node, item); new keys get make(item, key, parent); vanished keys are removed; order is fixed
 * with the fewest insertBefore calls for append-mostly lists. Unchanged nodes are not touched at all (open <details>,
 * text selection and scroll inside them survive). A vanished node that make / update moved elsewhere (a tool-call
 * group adopting its members, adoptNodes) is left where it went. Returns counts for tests.
 */
export function reconcile(parent: any, keys: any, items: any, sigs: any, make: any, update: any) {
  const old = new Map();
  for (const c of Array.from<any>(parent.children)) if (c.dataset && c.dataset.key !== undefined) old.set(c.dataset.key, c); else c.remove();
  const want = [];
  const stats = { created: 0, updated: 0, removed: 0, kept: 0, placed: 0 };
  for (let i = 0; i < keys.length; i++) {
    let node = old.get(keys[i]);
    if (node) {
      old.delete(keys[i]);
      if (node.__sig !== sigs[i]) { update(node, items[i]); stats.updated++; } else stats.kept++;
    } else {
      node = make(items[i], keys[i], parent);
      node.dataset.key = keys[i];
      stats.created++;
    }
    node.__sig = sigs[i];
    want.push(node);
  }
  for (const n of old.values()) if (n.parentNode === parent) { n.remove(); stats.removed++; }
  let cur = parent.firstChild;
  for (const n of want) {
    if (n === cur) cur = n.nextSibling;
    else { parent.insertBefore(n, cur); stats.placed++; }
  }
  return stats;
}
/**
 * Moves `from`'s children keyed by one of `keys` (dataset.key) into `to`, the same node objects: a card that joins a
 * tool-call group keeps what lives only on its node (opened by hand, a folded code block, scroll inside it). Order
 * is left to the reconcile of `to` that follows. Returns how many moved.
 */
export function adoptNodes(from: any, keys: any, to: any) {
  if (!from || !to || from === to) return 0;
  const want = new Set(keys);
  let moved = 0;
  for (const c of Array.from<any>(from.children)) if (c.dataset && want.has(c.dataset.key)) { to.appendChild(c); moved++; }
  return moved;
}

const firstLine = (s: any) => s.replace(/\s*\n[\s\S]*$/, "");
const jsonField = (s: any, name: any) => {
  const m = new RegExp(`"${name}":"((?:[^"\\\\]|\\\\.)*)`).exec(s);
  if (!m) return undefined;
  try { return JSON.parse(`"${m[1]}"`); } catch { return m[1]; }
};
/**
 * The short target of one of a script's calls (src/codemode.ts compactTarget is the same; the server sends it as
 * `target`): `$ command` (first line) for bash, the path for read / write / edit, else compact JSON; 200 characters.
 */
export function compactTarget(name: any, args: any) {
  let a = args;
  if (typeof a === "string") {
    try { a = JSON.parse(a); } catch {
      const cmd = name === "bash" ? jsonField(a, "command") : undefined;
      const path = name !== "bash" ? jsonField(a, "path") : undefined;
      if (cmd !== undefined) return `$ ${firstLine(cmd)}`.slice(0, 200);
      if (path !== undefined) return path.slice(0, 200);
      return a.slice(0, 200);
    }
  }
  if (!a || typeof a !== "object") return a === undefined || a === null ? "" : String(a).slice(0, 200);
  if (name === "bash" && typeof a.command === "string") return `$ ${firstLine(a.command)}`.slice(0, 200);
  if ((name === "read" || name === "write" || name === "edit") && typeof a.path === "string") {
    return (name === "read" && a.offset !== undefined ? `${a.path} L${Number(a.offset) || 1}–` : a.path).slice(0, 200);
  }
  const s = JSON.stringify(a) || "";
  return s === "{}" ? "" : s.slice(0, 200);
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { reconcile, adoptNodes });
  Object.assign(api, { compactTarget });
}
