// ---- PiP's log rows (Stage 3.3i, D99; kept vanilla in Stage 8.3a, D419, when the panel moved to React,
// web/features/pip): the builders the PiP panel's log and the session preview (app.d/peek.js) share. lib.d pipRows
// folds a state into rows (bubbles, answers as markdown with #12 session links, one line per run of tool calls, PiP's
// reports folded); pipLogDraw reconciles them into a log node by key (an opened report stays open, a streaming answer's
// markdown node stays in place). The panel's log is a DOM island (design 8.0 §3.9) that calls pipLogDraw; the preview
// calls pipFillRow for the rows it does not draw itself, and pipCopy for a code block's Copy.
const { pipRefs, pipToolKey } = window.PiaynLib;
/**
 * Draws `state`'s rows into `log` (a node whose children only this draws): reconciled by key, the signature with the
 * language and each row's time text ("8:05" becomes "yesterday at 8:05" on a new day); kept at the bottom when it was
 * there. `sid`: PiP's id (its bubbles' thumbnails), none for no images. No state yet: the loading row.
 */
function pipLogDraw(log, state, sid) {
  const rows = !state ? [{ kind: "loading", key: "loading" }] : window.PiaynLib.pipRows(state);
  if (state && !rows.length) rows.push({ kind: "welcome", key: "welcome" });
  const stick = atBottom(log.scrollHeight, log.scrollTop, log.clientHeight);
  const loc = I18N.locale();
  reconcile(log, rows.map((r) => r.key), rows, rows.map((r) => loc + (r.at ? msgTime(r.at) : "") + JSON.stringify(r)), (row) => pipMakeRow(row, sid), (n, row) => pipFillRow(n, row, sid));
  if (stick) log.scrollTop = log.scrollHeight;
}
function pipMakeRow(row, sid) {
  const n = el(row.kind === "report" ? "details" : "div");
  pipFillRow(n, row, sid);
  return n;
}
/** One row of the panel (lib.d pipRows), filled again when it changed. `sid`: whose folder a bubble's images are in. */
function pipFillRow(n, row, sid) {
  if (n.dataset.kind !== row.kind) { n.replaceChildren(); n.dataset.kind = row.kind; }
  if (row.kind === "user") {
    n.className = row.queued ? "pip-msg pip-user queued" : "pip-msg pip-user";
    const kids = [];
    if (row.scheduled) kids.push(el("div", "pip-mark", t("sched.mark")));
    kids.push(el("div", "pip-bubble", row.text || (row.attachments ? t("pip.attachments", { count: row.attachments }) : "")));
    const thumbs = pipThumbs(row, sid); // (Stage 3.5f: its images)
    if (thumbs) kids.push(thumbs);
    const when = row.queued ? null : timeNode(row.at); // (Stage 3.4q: its time; a queued one has none yet)
    if (when) kids.push(when);
    if (row.queued) kids.push(el("div", "pip-mark", t(row.mode === "steer" ? "queue.metaSteer" : row.mode === "followUp" ? "queue.metaFollowUp" : "queue.metaOther")));
    n.replaceChildren(...kids);
  } else if (row.kind === "answer") {
    n.className = "pip-msg pip-answer";
    let body = n.firstElementChild;
    if (!body) n.append((body = el("div", "pip-md")));
    fillMarkdown(body, row.text, undefined); // (PiP has no folder: no image path loads)
    pipLinkify(body);
    // Copy and its time (Stage 3.4q) under a finished answer, none while it streams (as the main log's answer bar)
    // (only the row is touched: the markdown node stays in place, so a selection or focus in it survives a streaming tick)
    n.__text = row.text;
    const bar = n.querySelector(":scope > .pip-acts");
    if (bar) bar.remove();
    if (!row.live) n.append(pipAnswerBar(row.at));
  } else if (row.kind === "steps") {
    n.className = row.running ? "pip-steps running" : "pip-steps";
    const key = pipToolKey(row.name), parts = [t("pip.steps", { count: row.count })];
    if (row.name) parts.push(key ? t(key) : row.name);
    if (row.failed) parts.push(t("pip.stepsFailed", { count: row.failed }));
    n.replaceChildren(icon(row.running ? "loader" : "wrench"), el("span", "", parts.join(" · ")));
  } else if (row.kind === "report") {
    n.className = "pip-report";
    const list = el("ul", "pip-report-list");
    for (const r of row.reports) {
      const li = el("li"), a = pipRef(r.sessionId);
      a.textContent = r.title ? `${r.title} (#${r.sessionId})` : `#${r.sessionId}`;
      li.append(a, el("span", `pip-status ${r.status}`, t(`pip.status.${r.status}`)));
      list.append(li);
    }
    const text = el("div", "pip-report-text", row.text);
    pipLinkify(text);
    n.replaceChildren(el("summary", "", t("pip.reports", { count: row.reports.length })), list, text);
  } else if (row.kind === "note") {
    n.className = "pip-note";
    const key = row.code ? `note.${row.code}` : "";
    n.textContent = key && I18N.has(key) ? t(key, row.params) : row.text;
  } else if (row.kind === "working") {
    n.className = "pip-working";
    n.replaceChildren(icon("loader"), el("span", "", t(row.compacting ? "live.compacting" : "pip.working")));
  } else if (row.kind === "welcome") {
    n.className = "pip-welcome";
    const kids = [el("p", "", t("pip.welcome"))];
    for (const k of ["pip.suggest.status", "pip.suggest.start", "pip.suggest.follow"]) {
      const b = el("button", "pip-suggest", t(k));
      b.type = "button";
      b.dataset.text = t(k);
      kids.push(b);
    }
    n.replaceChildren(...kids);
  } else {
    n.className = "pip-note";
    n.textContent = t("pip.loading");
  }
}
/**
 * A bubble's images (Stage 3.5f): thumbnails from PiP's folder (GET /uploads/<name>: the server sniffs them again); one
 * that is gone (removed to keep the newest, or no longer an image) becomes an image icon.
 */
function pipThumbs(row, sid) {
  if (!row.images || !row.images.length || !sid) return null;
  const box = el("div", "pip-thumbs");
  for (const im of row.images) {
    const url = uploadUrl(sid, im.name);
    if (!url) continue;
    const img = el("img", "pip-thumb");
    img.alt = im.display;
    img.title = im.display;
    img.loading = "lazy";
    img.onerror = () => {
      const s = el("span", "pip-thumb gone");
      s.title = im.display;
      s.setAttribute("role", "img");
      s.setAttribute("aria-label", im.display);
      s.append(icon("image"));
      img.replaceWith(s);
    };
    img.src = url;
    box.append(img);
  }
  return box.children.length ? box : null;
}
/** The row under a finished answer: Copy (the panel's own .pip-copy) and the answer's time. */
function pipAnswerBar(at) {
  const bar = el("div", "pip-acts"), b = el("button", "pip-copy");
  b.type = "button";
  b.title = t("answer.copy");
  b.setAttribute("aria-label", t("answer.copy"));
  b.append(icon("copy"), el("span", "", t("code.copy")));
  bar.append(b);
  const when = timeNode(at);
  if (when) bar.append(when);
  return bar;
}
/** A link to session `id` (its main view; the panel's own class, never the log's delegated ones). */
function pipRef(id) {
  const a = el("a", "pip-ref");
  a.href = `#${id}`;
  a.dataset.sid = id;
  return a;
}
/** Turns the session references in `node`'s text into links, outside links and code (lib.d pipRefs): "#12" reads
 *  "#12", "[its title](#12)" (left as text by renderMarkdown) reads "its title". Again on a refill: a link already made
 *  is left as it is. (A title with markdown in it is split into several nodes: then only its #12 is linked.) */
function pipLinkify(node) {
  for (const c of [...node.childNodes]) {
    if (c.nodeType === 1) { if (!/^(A|CODE|PRE)$/.test(c.tagName)) pipLinkify(c); continue; }
    if (c.nodeType !== 3 || !c.nodeValue.includes("#")) continue;
    const parts = pipRefs(c.nodeValue);
    if (!parts.some((p) => typeof p !== "string")) continue;
    const frag = document.createDocumentFragment();
    for (const p of parts) {
      if (typeof p === "string") frag.append(p);
      else { const a = pipRef(p.id); a.textContent = p.label || `#${p.id}`; if (p.label) a.title = `#${p.id}`; frag.append(a); }
    }
    c.replaceWith(frag);
  }
}
/** A code block's Copy in the panel: its source copied, the label says so for a moment (as in the main log). */
async function pipCopy(b) {
  const w = b.closest(".codeblock");
  const ok = await copyText(typeof w.__code === "string" ? w.__code : w.querySelector("pre code").textContent);
  pipCopied(b, ok);
}
/** An answer's Copy (Stage 3.4q): the answer's text as PiP wrote it (its markdown), the same feedback. */
async function pipCopyAnswer(b) {
  const ok = await copyText(b.closest(".pip-answer").__text || "");
  pipCopied(b, ok);
}
/** A Copy button's label says it copied (or could not) for a moment: its icon and its <span>. */
function pipCopied(b, ok) {
  const label = b.querySelector("span");
  b.replaceChildren(icon(ok ? "check" : "alert"), label);
  label.textContent = t(ok ? "code.copied" : "code.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
}
/**
 * A click in PiP's log (the island's delegate): a suggestion's text (`suggest(text)`), a code block's fold and Copy (lib
 * codeBlock's markup in an answer: the main log's delegate on #log never sees these), an answer's Copy. True when taken.
 */
function pipLogClick(e, suggest) {
  const sug = e.target.closest(".pip-suggest");
  if (sug) { suggest(sug.dataset.text || ""); return true; }
  const fold = e.target.closest(".cb-fold");
  if (fold) { const w = fold.closest(".codeblock"); setFold(w, w.dataset.fold !== "open", true); return true; }
  const copy = e.target.closest(".cb-copy");
  if (copy) { pipCopy(copy); return true; }
  // an answer's Copy (Stage 3.4q): its markdown source, as the main log's .ans-copy (never that class: #log's delegate)
  const ans = e.target.closest(".pip-copy");
  if (ans) { pipCopyAnswer(ans); return true; }
  return false;
}
