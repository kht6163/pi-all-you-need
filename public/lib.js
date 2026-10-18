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


  // ---- tool cards ---------------------------------------------------------------------------------------------------
  const TOOL = {
    bash: { icon: "terminal", verb: "실행" }, read: { icon: "file", verb: "읽기" },
    write: { icon: "file-plus", verb: "쓰기" }, edit: { icon: "pencil", verb: "수정" },
  };
  const STATUS = {
    pending: { icon: "clock" }, running: { icon: "loader" }, done: { icon: "check" },
    error: { icon: "alert", badge: "실패", tone: "danger" },
    interrupted: { icon: "triangle-alert", badge: "중단됨", tone: "warning" },
    aborted: { icon: "circle-stop", badge: "정지됨", tone: "muted" },
  };
  /** Cards start collapsed once completed; running ones and failures (error, interrupted) are expanded. */
  const toolOpen = (status) => status === "running" || status === "error" || status === "interrupted";

  /**
   * Line diff of one replacement: shared leading/trailing lines are context, the rest is removed/added.
   * Returns [{t: "ctx"|"del"|"add", s}].
   */
  function lineDiff(oldText, newText) {
    const a = String(oldText ?? "").split("\n"), b = String(newText ?? "").split("\n");
    let p = 0;
    while (p < a.length && p < b.length && a[p] === b[p]) p++;
    let q = 0;
    while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) q++;
    const out = [];
    for (let i = 0; i < p; i++) out.push({ t: "ctx", s: a[i] });
    for (let i = p; i < a.length - q; i++) out.push({ t: "del", s: a[i] });
    for (let i = p; i < b.length - q; i++) out.push({ t: "add", s: b[i] });
    for (let i = a.length - q; i < a.length; i++) out.push({ t: "ctx", s: a[i] });
    return out;
  }

  const MAX_DIFF_LINES = 400;
  /** Hunks for edit ({edits: [{oldText, newText}]} or a single {oldText, newText}) and write ({content}) calls. */
  function toolHunks(name, args) {
    const a = args || {};
    if (name === "write" && typeof a.content === "string") {
      const lines = a.content.replace(/\n$/, "").split("\n");
      return [{ header: "새 파일 내용", lines: lines.slice(0, MAX_DIFF_LINES).map((s) => ({ t: "add", s })), more: Math.max(0, lines.length - MAX_DIFF_LINES), add: lines.length, del: 0 }];
    }
    if (name !== "edit") return [];
    const edits = Array.isArray(a.edits) ? a.edits : a.oldText !== undefined || a.newText !== undefined ? [a] : [];
    return edits.map((e, i) => {
      const lines = lineDiff(e && e.oldText, e && e.newText);
      return {
        header: edits.length > 1 ? `변경 ${i + 1}/${edits.length}` : "",
        lines: lines.slice(0, MAX_DIFF_LINES), more: Math.max(0, lines.length - MAX_DIFF_LINES),
        add: lines.filter((l) => l.t === "add").length, del: lines.filter((l) => l.t === "del").length,
      };
    });
  }

  /** What a tool card's summary row shows: icons, verb, target, an optional chip, +/- counts and a status badge. */
  function toolSummary(item) {
    const a = item.args || {};
    const t = TOOL[item.name] || { icon: "wrench", verb: item.name || "도구" };
    const st = STATUS[item.status] || STATUS.pending;
    let target;
    if (item.name === "bash" && typeof a.command === "string") target = `$ ${a.command.replace(/\s*\n\s*/g, " ⏎ ")}`;
    else if (typeof a.path === "string") target = a.path;
    else target = JSON.stringify(a) === "{}" ? "" : JSON.stringify(a);
    let chip = "";
    if (item.name === "read" && (a.offset !== undefined || a.limit !== undefined)) {
      const from = Number(a.offset) || 1;
      chip = a.limit !== undefined ? `L${from}–${from + Number(a.limit) - 1}` : `L${from}–`;
    }
    const hunks = toolHunks(item.name, a);
    const count = hunks.length ? { add: hunks.reduce((n, h) => n + h.add, 0), del: hunks.reduce((n, h) => n + h.del, 0) } : null;
    return { icon: t.icon, verb: t.verb, statusIcon: st.icon, target, chip, count, badge: st.badge || "", tone: st.tone || "" };
  }

  const api = { itemKeys, reconcile, lineDiff, toolHunks, toolSummary, toolOpen };
  root.PiaynLib = api;
})(typeof window !== "undefined" ? window : globalThis);
