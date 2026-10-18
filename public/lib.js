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

  // ---- markdown ------------------------------------------------------------------------------------------------------
  // A deliberately small renderer for model answers: paragraphs, headings, **bold**/*italic*/~~strike~~, `code`, fenced
  // code blocks (with a copy button; an unclosed fence while streaming runs to the end), lists, links, blockquotes, hr.
  // It only ever creates elements and text nodes (no HTML string is ever parsed), and links are http(s) only. Display-masked text
  // such as "[REDACTED]" is plain text like any other: brackets form a link only as "[label](http(s)://…)".
  const SVG_NS = "http://www.w3.org/2000/svg";
  /** A Lucide icon from the inline sprite in index.html, built as DOM nodes (<svg class="i"><use href="#i-name">). */
  function icon(doc, name, cls) {
    const s = doc.createElementNS(SVG_NS, "svg");
    s.setAttribute("class", cls ? `i ${cls}` : "i");
    s.setAttribute("aria-hidden", "true");
    const u = doc.createElementNS(SVG_NS, "use");
    u.setAttribute("href", `#i-${name}`);
    s.appendChild(u);
    return s;
  }
  /** The URL as a string if it is an absolute http(s) URL without whitespace/control characters, else undefined. */
  function safeHref(u) {
    if (!/^https?:\/\/[^\s\x00-\x1f\x7f<>"]+$/i.test(u)) return undefined;
    try { const p = new URL(u); return p.protocol === "http:" || p.protocol === "https:" ? p.href : undefined; } catch { return undefined; }
  }
  const PUNCT = "!\"#$%&'()*+,-./:;<=>?@[\\]^_`{|}~";
  const isWord = (c) => c !== undefined && /[\p{L}\p{N}]/u.test(c);
  const isSpace = (c) => c === undefined || /\s/.test(c);
  const AUTO = /https?:\/\/[^\s<>"]{1,2048}/iy, ANGLE = /<(https?:\/\/[^\s<>]+)>/iy; // a bare URL links at most 2048 characters
  const URL_TRAIL = ".,;:!?'\"*_~";
  /**
   * A bare URL without trailing sentence punctuation or an unbalanced closing parenthesis. Linear: the parentheses are
   * counted once and the end only moves left (re-counting per trimmed ")" was quadratic on "x))))…").
   */
  function trimUrl(u) {
    let open = 0, close = 0;
    for (let k = 0; k < u.length; k++) { if (u[k] === "(") open++; else if (u[k] === ")") close++; }
    let end = u.length;
    for (;;) {
      while (end > 0 && URL_TRAIL.includes(u[end - 1])) end--;
      if (end > 0 && u[end - 1] === ")" && open < close) { end--; close--; continue; }
      return u.slice(0, end);
    }
  }
  /** <a href target=_blank rel="noopener noreferrer"> around kids; href must already have passed safeHref. */
  function link(doc, href, kids) {
    const a = doc.createElement("a");
    a.setAttribute("href", href);
    a.setAttribute("target", "_blank");
    a.setAttribute("rel", "noopener noreferrer");
    for (const k of kids) a.appendChild(k);
    return a;
  }
  const SEARCH_WINDOW = 4000, MAX_CANDIDATES = 64; // bounded closer search: no quadratic blowup on stray * or _

  function findCloser(text, delim, from) {
    let at = from, tries = 0;
    while (tries++ < MAX_CANDIDATES) {
      const j = text.indexOf(delim, at);
      if (j < 0 || j - from > SEARCH_WINDOW) return -1;
      const before = text[j - 1], after = text[j + delim.length];
      const ok = j > from && !isSpace(before) && !(delim[0] === "_" && isWord(after)) && after !== delim[0];
      if (ok) return j;
      at = j + 1;
    }
    return -1;
  }

  function inline(doc, text, depth = 0) {
    const out = [];
    let buf = "";
    const flush = () => { if (buf) { out.push(doc.createTextNode(buf)); buf = ""; } };
    const el = (tag, kids) => { const n = doc.createElement(tag); for (const k of kids) n.appendChild(k); return n; };
    let i = 0;
    // Link search results cached across "[" positions (-2 = not searched yet, -1 = none ahead): rescanning for "](",
    // the newline and ")" from every "[" was quadratic on "[[[[…" (400K "[" took seconds).
    let closeAt = -2, nlAt = -2, parenAt = -2, openAt = -2;
    const ahead = (cached, needle, from) => (cached !== -1 && cached < from ? text.indexOf(needle, from) : cached);
    while (i < text.length) {
      const c = text[i];
      if (c === "\\" && i + 1 < text.length && PUNCT.includes(text[i + 1])) { buf += text[i + 1]; i += 2; continue; }
      if (c === "`") {
        let n = 1; while (text[i + n] === "`") n++;
        const ticks = "`".repeat(n);
        let j = text.indexOf(ticks, i + n);
        while (j >= 0 && text[j + n] === "`") { let k = j; while (text[k] === "`") k++; j = text.indexOf(ticks, k); }
        if (j < 0) { buf += ticks; i += n; continue; }
        let code = text.slice(i + n, j).replace(/\n/g, " ");
        if (code.length > 2 && code[0] === " " && code[code.length - 1] === " " && code.trim()) code = code.slice(1, -1);
        flush();
        const k = doc.createElement("code"); k.textContent = code; out.push(k);
        i = j + n; continue;
      }
      if (c === "[" && depth < 4) {
        const close = closeAt = ahead(closeAt, "](", i + 1);
        const nl = nlAt = ahead(nlAt, "\n", i);
        if (close > i && (nl < 0 || nl > close)) {
          const end = parenAt = ahead(parenAt, ")", close + 2);
          const raw = end > 0 ? text.slice(close + 2, end).trim().replace(/\s+"[^"]*"$/, "") : "";
          const href = end > 0 ? safeHref(raw.replace(/^<|>$/g, "")) : undefined;
          const open = openAt = ahead(openAt, "[", i + 1); // a "[" inside the label: not a link (checked without slicing)
          const label = href && close > i + 1 && (open < 0 || open >= close) ? text.slice(i + 1, close) : "";
          if (href && label) {
            flush();
            out.push(link(doc, href, inline(doc, label, depth + 1)));
            i = end + 1; continue;
          }
        }
      }
      if (depth < 4 && (((c === "h" || c === "H") && !isWord(text[i - 1])) || c === "<")) {
        const re = c === "<" ? ANGLE : AUTO;
        re.lastIndex = i;
        const m = re.exec(text);
        if (m) {
          const url = c === "<" ? m[1] : trimUrl(m[0]);
          const href = safeHref(url);
          if (href) {
            flush();
            out.push(link(doc, href, [doc.createTextNode(url)]));
            i += c === "<" ? m[0].length : url.length;
            continue;
          }
        }
      }
      if ((c === "*" || c === "_" || c === "~") && depth < 6) {
        const two = text[i + 1] === c;
        if (c === "~" && !two) { buf += c; i++; continue; }
        const delim = two ? c + c : c;
        const after = text[i + delim.length];
        const leftOk = !isSpace(after) && !(c === "_" && isWord(text[i - 1]));
        if (leftOk) {
          const j = findCloser(text, delim, i + delim.length);
          if (j > 0) {
            flush();
            const tag = c === "~" ? "del" : two ? "strong" : "em";
            out.push(el(tag, inline(doc, text.slice(i + delim.length, j), depth + 1)));
            i = j + delim.length; continue;
          }
        }
        buf += delim; i += delim.length; continue;
      }
      if (c === "\n") { flush(); out.push(doc.createElement("br")); i++; continue; }
      buf += c; i++;
    }
    flush();
    return out;
  }

  const FENCE = /^ {0,3}(`{3,}|~{3,})\s*([^\s`]*)[^`]*$/;
  const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
  const HR = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
  const QUOTE = /^ {0,3}> ?/;
  const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)(.*)$/;
  const startsBlock = (l) => FENCE.test(l) || HEADING.test(l) || HR.test(l) || QUOTE.test(l) || ITEM.test(l);

  // ---- GFM tables: a header row, a delimiter row (---, :---, ---:, :---:) with the same cell count, then body rows up
  // to a blank line or another block. Linear: every row is split once by a single scan (capped at MAX_COLS + 1 cells).
  const MAX_COLS = 128; // wider "tables" (e.g. a 1 MB line of pipes) stay paragraphs
  const DELIM_CHARS = /^[ \t|:-]+$/, DELIM_CELL = /^:?-+:?$/;
  /** Cells of one row: optional leading/trailing pipe, split at unescaped "|", "\|" kept as a literal "|", trimmed. */
  function splitRow(line, max = MAX_COLS + 1) {
    let a = 0, b = line.length;
    while (a < b && (line[a] === " " || line[a] === "\t")) a++;
    while (b > a && (line[b - 1] === " " || line[b - 1] === "\t")) b--;
    if (line[a] === "|") a++;
    if (b > a && line[b - 1] === "|" && line[b - 2] !== "\\") b--;
    const cells = [];
    let start = a;
    for (let k = a; k < b; k++) {
      if (line[k] === "\\") { k++; continue; } // an escaped character (incl. "\|") never splits
      if (line[k] === "|") { cells.push(line.slice(start, k)); start = k + 1; if (cells.length >= max) return cells.map(cleanCell); }
    }
    cells.push(line.slice(start, b));
    return cells.map(cleanCell);
  }
  const cleanCell = (c) => c.replace(/\\\|/g, "|").trim();
  /** Alignments if lines[i] / lines[i + 1] start a table (header with a "|", matching delimiter row), else null. */
  function tableStart(lines, i) {
    const head = lines[i], delim = lines[i + 1];
    if (delim === undefined || head.indexOf("|") < 0 || delim.indexOf("-") < 0 || !DELIM_CHARS.test(delim)) return null;
    if (delim.indexOf("|") < 0 && !/^\s*\|/.test(head)) return null;
    const d = splitRow(delim);
    if (d.length > MAX_COLS || !d.every((c) => DELIM_CELL.test(c))) return null;
    const h = splitRow(head);
    if (h.length !== d.length) return null;
    return { head: h, align: d.map((c) => (c[0] === ":" ? (c[c.length - 1] === ":" ? "center" : "left") : c[c.length - 1] === ":" ? "right" : "")) };
  }
  /** <div class="table-wrap"><table> (horizontally scrollable); body rows padded/truncated to the header's cell count. */
  function tableBlock(doc, t, rows) {
    const wrap = doc.createElement("div"); wrap.className = "table-wrap";
    const table = doc.createElement("table");
    const row = (cells, tag) => {
      const tr = doc.createElement("tr");
      for (let c = 0; c < t.head.length; c++) {
        const cell = doc.createElement(tag);
        if (t.align[c]) cell.className = `ta-${t.align[c]}`;
        for (const k of inline(doc, cells[c] ?? "")) cell.appendChild(k);
        tr.appendChild(cell);
      }
      return tr;
    };
    const thead = doc.createElement("thead"); thead.appendChild(row(t.head, "th")); table.appendChild(thead);
    if (rows.length) { const tbody = doc.createElement("tbody"); for (const r of rows) tbody.appendChild(row(splitRow(r, t.head.length), "td")); table.appendChild(tbody); }
    wrap.appendChild(table);
    return wrap;
  }

  /** Code block: header with the language and a copy button (app.js handles .cb-copy clicks), then <pre><code>. */
  function codeBlock(doc, lang, code) {
    const wrap = doc.createElement("div"); wrap.className = "codeblock";
    const head = doc.createElement("div"); head.className = "cb-head";
    const l = doc.createElement("span"); l.className = "cb-lang"; l.textContent = lang || "text";
    const b = doc.createElement("button"); b.className = "cb-copy"; b.setAttribute("type", "button"); b.setAttribute("aria-label", "코드 복사");
    b.appendChild(icon(doc, "copy")); const t = doc.createElement("span"); t.textContent = "복사"; b.appendChild(t);
    head.appendChild(l); head.appendChild(b);
    const pre = doc.createElement("pre"); const c = doc.createElement("code"); c.textContent = code; pre.appendChild(c);
    wrap.appendChild(head); wrap.appendChild(pre);
    return wrap;
  }

  /** Block-level parse of lines -> array of top-level nodes; each carries __src (its source) for in-place updates. */
  function blocks(doc, lines, depth) {
    const out = [];
    const push = (node, src) => { node.__src = src; out.push(node); };
    let i = 0;
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { i++; continue; }
      let m;
      if ((m = FENCE.exec(line))) {
        const fence = m[1], body = [];
        const closing = new RegExp(`^ {0,3}${fence[0] === "`" ? "`" : "~"}{${fence.length},}[ \\t]*$`);
        let j = i + 1;
        while (j < lines.length && !closing.test(lines[j])) body.push(lines[j++]);
        const closed = j < lines.length;
        push(codeBlock(doc, m[2], body.join("\n")), lines.slice(i, closed ? j + 1 : j).join("\n") + (closed ? "" : "\u0000open"));
        i = closed ? j + 1 : j; continue;
      }
      if ((m = HEADING.exec(line)) && (m[2] !== undefined || /^ {0,3}#{1,6}\s*$/.test(line))) {
        const h = doc.createElement(`h${m[1].length}`);
        for (const k of inline(doc, (m[2] || "").trim())) h.appendChild(k);
        push(h, line); i++; continue;
      }
      if (HR.test(line)) { push(doc.createElement("hr"), line); i++; continue; }
      if (QUOTE.test(line) && depth < 8) {
        const body = [];
        let j = i;
        while (j < lines.length && QUOTE.test(lines[j])) body.push(lines[j++].replace(QUOTE, ""));
        const q = doc.createElement("blockquote");
        for (const k of blocks(doc, body, depth + 1)) q.appendChild(k);
        push(q, lines.slice(i, j).join("\n")); i = j; continue;
      }
      if ((m = ITEM.exec(line)) && depth < 8) {
        const ordered = /\d/.test(m[2]);
        const list = doc.createElement(ordered ? "ol" : "ul");
        if (ordered && parseInt(m[2], 10) !== 1) list.setAttribute("start", String(parseInt(m[2], 10)));
        const baseIndent = m[1].length;
        let j = i, loose = false;
        const items = [];
        while (j < lines.length) {
          const im = ITEM.exec(lines[j]);
          if (!im || im[1].length !== baseIndent || /\d/.test(im[2]) !== ordered) break;
          const contentIndent = im[1].length + im[2].length + Math.max(1, Math.min(4, im[3].length || 1));
          const body = [im[4]];
          j++;
          while (j < lines.length) {
            const l = lines[j];
            if (!l.trim()) {
              // a blank line continues the item only if indented content follows
              let k = j; while (k < lines.length && !lines[k].trim()) k++;
              if (k < lines.length && /^\s+/.test(lines[k]) && lines[k].search(/\S/) >= Math.min(contentIndent, baseIndent + 2)) { for (; j < k; j++) body.push(""); loose = true; continue; }
              const next = k < lines.length ? ITEM.exec(lines[k]) : null;
              if (next && next[1].length === baseIndent && /\d/.test(next[2]) === ordered) { loose = true; j = k; }
              break;
            }
            const ind = l.search(/\S/);
            if (ind >= Math.min(contentIndent, baseIndent + 2)) { body.push(l.slice(Math.min(ind, contentIndent))); j++; continue; }
            if (startsBlock(l)) break;
            body.push(l.trim()); j++; // lazy continuation of the item's paragraph
          }
          items.push(body);
        }
        for (const body of items) {
          const li = doc.createElement("li");
          const kids = blocks(doc, body, depth + 1);
          if (!loose && kids.length && kids[0].nodeName === "P") { // tight list: the first paragraph's inline content directly in <li>
            for (const k of Array.from(kids[0].childNodes)) li.appendChild(k);
            kids.shift();
          }
          for (const k of kids) li.appendChild(k);
          list.appendChild(li);
        }
        push(list, lines.slice(i, j).join("\n")); i = j; continue;
      }
      const table = tableStart(lines, i);
      if (table) {
        let j = i + 2;
        while (j < lines.length && lines[j].trim() && !startsBlock(lines[j])) j++;
        push(tableBlock(doc, table, lines.slice(i + 2, j)), lines.slice(i, j).join("\n")); i = j; continue;
      }
      const para = [line];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() && !startsBlock(lines[j]) && !tableStart(lines, j)) para.push(lines[j++]);
      const p = doc.createElement("p");
      for (const k of inline(doc, para.map((l) => l.trim()).join("\n"))) p.appendChild(k);
      push(p, para.join("\n")); i = j;
    }
    return out;
  }
  /** Markdown text -> array of block nodes (each with __src). */
  function renderMarkdown(doc, text) { return blocks(doc, String(text ?? "").replace(/\r\n?/g, "\n").split("\n"), 0); }

  // ---- session list ----------------------------------------------------------------------------------------------------
  /** What the list and the top bar show for a session: its title on one line, or "새 세션" while it has none. */
  function sessionTitle(raw) {
    const t = String(raw ?? "").replace(/\s+/g, " ").trim();
    return t === "" || t === "(untitled)" ? "새 세션" : t;
  }
  const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  /** Calendar days between ts and now in local time (0 = today, 1 = yesterday; DST-safe via Math.round). */
  function daysAgo(ts, now) { return Math.round((startOfDay(new Date(now)) - startOfDay(new Date(ts))) / 86400000); }
  function clock(d) {
    const h = d.getHours(), m = String(d.getMinutes()).padStart(2, "0");
    return `${h < 12 ? "오전" : "오후"} ${h % 12 || 12}:${m}`;
  }
  /**
   * Relative time for the list, in local time: today "방금" / "N분 전" / "N시간 전"; yesterday "어제 오후 11:20";
   * older "10월 3일" (this year) or "2025. 10. 3."; no or future-by-more-than-a-minute timestamps fall back sensibly.
   */
  function relTime(ts, now = Date.now()) {
    if (!ts) return "";
    const d = new Date(ts), days = daysAgo(ts, now), diff = now - ts;
    if (days <= 0) {
      if (diff < 60000) return "방금";
      if (diff < 3600000) return `${Math.floor(diff / 60000)}분 전`;
      return `${Math.floor(diff / 3600000)}시간 전`;
    }
    if (days === 1) return `어제 ${clock(d)}`;
    if (d.getFullYear() === new Date(now).getFullYear()) return `${d.getMonth() + 1}월 ${d.getDate()}일`;
    return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  }
  /** List group heading: "오늘", "어제", "지난 7일", "이전". */
  function dayGroup(ts, now = Date.now()) {
    const days = ts ? daysAgo(ts, now) : Infinity;
    return days <= 0 ? "오늘" : days === 1 ? "어제" : days < 7 ? "지난 7일" : "이전";
  }
  /** Sessions whose title contains every whitespace-separated word of the query (case-insensitive); "" keeps all. */
  function filterSessions(sessions, query) {
    const words = String(query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    return words.length ? sessions.filter((s) => { const t = sessionTitle(s.title).toLowerCase(); return words.every((w) => t.includes(w)); }) : sessions;
  }

  /**
   * Whether a session named by the URL #id can be opened. The list only holds the most recent 200 sessions, so an id
   * missing from it is asked about directly (GET /api/sessions/<id>/state): "ok" (200; its state is returned, e.g. for
   * a title), "missing" (404: deleted, another home, typo: the only case in which the #id is dropped),
   * "login" (401: not signed in; the caller shows the login form and keeps the #id), or "error" (anything else, network failure included: keep the id, show an error).
   */
  async function checkSession(id, list, fetchFn) {
    if (list.some((s) => s.id === id)) return { status: "ok" };
    let r;
    try { r = await fetchFn(`/api/sessions/${id}/state`); } catch (e) { return { status: "error", error: (e && e.message) || "network error" }; }
    if (r.status === 404) return { status: "missing" };
    if (r.status === 401) return { status: "login" };
    if (!r.ok) return { status: "error", error: `HTTP ${r.status}` };
    const state = await r.json().catch(() => null);
    return { status: "ok", state };
  }
  /**
   * Opening the session a changed #hash names: refresh the list, then check the id. Both steps await the network, and
   * the hash may change again meanwhile (fast back/forward, edited URL): if it no longer names `h` after either step the
   * result is "stale" and the caller does nothing, so an earlier, slower change can never open its session over a
   * later one. Otherwise the check's result: "ok" | "missing" | "login".
   */
  async function resolveHash(h, refresh, check, hashNow) {
    await refresh();
    if (hashNow() !== h) return "stale";
    const r = await check(h);
    if (hashNow() !== h) return "stale";
    return r;
  }
  /** Title for a session known only from its state (outside the list): its first user message, like the server's. */
  function titleFromState(state) {
    const first = state && Array.isArray(state.items) ? state.items.find((it) => it.type === "user" && !it.queued) : undefined;
    return sessionTitle(first ? String(first.text).slice(0, 80) : "");
  }

  /**
   * The header title of the open session, from whatever is known: its list entry (the server's title), else its state
   * (first user message, e.g. right after the first send, before the list is refreshed), else a title found earlier.
   */
  function headerTitle(entry, state, extra) {
    const fromList = entry ? sessionTitle(entry.title) : "새 세션";
    if (fromList !== "새 세션") return fromList;
    const fromState = titleFromState(state);
    return fromState !== "새 세션" ? fromState : extra || "새 세션";
  }

  const api = { itemKeys, reconcile, lineDiff, toolHunks, toolSummary, toolOpen, icon, safeHref, renderMarkdown, sessionTitle, relTime, dayGroup, filterSessions, checkSession, titleFromState, headerTitle, resolveHash };
  root.PiaynLib = api;
})(typeof window !== "undefined" ? window : globalThis);
