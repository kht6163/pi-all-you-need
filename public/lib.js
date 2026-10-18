// piayn UI helpers without page side effects (loaded before app.js; unit-tested under bun with a tiny fake DOM).
// Exposes globalThis.PiaynLib. Nothing here ever parses HTML: every node is built with createElement/createTextNode.
"use strict";
(function (root) {
  /**
   * Stable keys for the state items the server sends on every change. Only tool calls carry an id, so every other item
   * is keyed by the nearest preceding tool id plus its offset and type ("t:abc/1:assistant"). Server-side windowing
   * (the last 400 items) or a live answer turning into a stored one keeps these keys; queued inputs get "q:<n>".
   */
  function itemKeys(items) {
    let anchor = "s", n = 0, q = 0;
    const seen = new Set();
    return items.map((it) => {
      let key;
      if (it.type === "tool" && it.id) { anchor = `t:${it.id}`; n = 0; key = anchor; }
      else if (it.queued) key = `q:${q++}`;
      else key = `${anchor}/${n++}:${it.type}`;
      while (seen.has(key)) key += "'"; // never two nodes with one key
      seen.add(key);
      return key;
    });
  }

  /**
   * Keyed in-place update of parent's children: nodes are matched by node.dataset.key; a node whose signature changed
   * is passed to update(node, item); new keys get make(item, key); vanished keys are removed; order is fixed with the
   * fewest insertBefore calls for append-mostly lists. Unchanged nodes are not touched at all (open <details>, text
   * selection and scroll inside them survive). Returns counts for tests.
   */
  function reconcile(parent, keys, items, sigs, make, update) {
    const old = new Map();
    for (const c of Array.from(parent.children)) if (c.dataset && c.dataset.key !== undefined) old.set(c.dataset.key, c); else c.remove();
    const want = [];
    const stats = { created: 0, updated: 0, removed: 0, kept: 0, placed: 0 };
    for (let i = 0; i < keys.length; i++) {
      let node = old.get(keys[i]);
      if (node) {
        old.delete(keys[i]);
        if (node.__sig !== sigs[i]) { update(node, items[i]); stats.updated++; } else stats.kept++;
      } else {
        node = make(items[i], keys[i]);
        node.dataset.key = keys[i];
        stats.created++;
      }
      node.__sig = sigs[i];
      want.push(node);
    }
    for (const n of old.values()) { n.remove(); stats.removed++; }
    let cur = parent.firstChild;
    for (const n of want) {
      if (n === cur) cur = n.nextSibling;
      else { parent.insertBefore(n, cur); stats.placed++; }
    }
    return stats;
  }

  const api = { itemKeys, reconcile };
  root.PiaynLib = api;
})(typeof window !== "undefined" ? window : globalThis);
