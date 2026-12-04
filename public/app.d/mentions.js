// ---- @ file mentions (Stage 2.4c): typing @ in the composer suggests the open session's files (its worktree or project
// folder, GET /api/sessions/:id/files, src/files.ts); lib.js matches the list as people type (prepareFiles,
// suggestFiles), so suggestions never wait on the network. ↑/↓ move, Enter/Tab pick, Esc closes (until that @ is
// gone); a tap or click picks (a click, so a finger can scroll the list). A pick puts @path into the text (quoted with spaces); a folder keeps the popup on its
// files. The list is fetched once per session and checked again (?since=) when a new mention starts after a few
// seconds; only the open session's list is kept. No session open (the empty state): no popup, there is no folder yet.
const FILES_RECHECK_MS = 5000;
const fileLists = new Map(); // session id -> { list (prepareFiles), version, truncated, at, loading, failed } (the open session's only)
let mentionClosedAt = null; // the start of the mention Esc closed: it stays closed while it is typed on
function loadFileList(sid) {
  const have = fileLists.get(sid);
  if (have && (have.loading || Date.now() - have.at < FILES_RECHECK_MS)) return;
  const entry = have || { list: null, version: null, truncated: false, at: 0, loading: false, failed: false };
  entry.loading = true;
  fileLists.set(sid, entry);
  const since = entry.version ? `?since=${encodeURIComponent(entry.version)}` : "";
  api(`/api/sessions/${sid}/files${since}`).then((r) => {
    if (!r.same) Object.assign(entry, { list: prepareFiles(Array.isArray(r.files) ? r.files : []), version: r.version || null, truncated: !!r.truncated });
    entry.failed = false;
  }, () => { entry.failed = !entry.list; }).finally(() => {
    entry.loading = false; entry.at = Date.now();
    if (mention && mention.sid === sid) updateMention();
  });
}
function closeMention() {
  if (!mention && $("mention").hidden) return;
  mention = null;
  $("mention").hidden = true;
  $("mention").replaceChildren();
  text.setAttribute("aria-expanded", "false");
  text.removeAttribute("aria-activedescendant");
}
App.on("sessionOpen", closeMention, 10); // another session's files
App.on("sessionOpen", (id) => { for (const sid of fileLists.keys()) if (sid !== id) fileLists.delete(sid); }, 30); // only the open session's list stays (a big list costs memory)
/** Shows (or hides) the popup for the @path at the caret. */
function updateMention() {
  if (updateCommands()) return; // "/name" being typed: the command popup instead (Stage 2.5d)
  const m = current && text.selectionStart === text.selectionEnd ? mentionAt(text.value, text.selectionStart) : null;
  if (!m) mentionClosedAt = null;
  if (!m || m.start === mentionClosedAt) { closeMention(); return; }
  const sid = current, fresh = !mention || mention.sid !== sid || mention.m.start !== m.start;
  if (fresh) loadFileList(sid); // a new mention checks the list again (in the background)
  const entry = fileLists.get(sid);
  const files = entry && entry.list ? suggestFiles(entry.list, m.query) : [];
  // (Stage 3.9l) a feature's items above the files: agent definitions
  const extra = (() => { try { const x = App.first("mentionItems", { sid, m }); return Array.isArray(x) ? x : []; } catch { return []; } })();
  const items = extra.length ? [...extra, ...files] : files;
  const same = mention && !fresh && mention.m.query === m.query && mention.files === files && mention.extra === extra;
  mention = { sid, m, items, files, extra, pick: same ? Math.min(mention.pick, Math.max(0, items.length - 1)) : 0 };
  renderMention(entry);
}
function renderMention(entry) {
  const box = $("mention");
  const rows = mention.items.map((it, i) => {
    const o = el("div", "mn-opt");
    o.id = `mn-${i}`;
    o.setAttribute("role", "option");
    o.setAttribute("aria-selected", String(i === mention.pick));
    o.dataset.i = String(i);
    if (it.fill) { it.fill(o); return o; } // (a feature's item, Stage 3.9l)
    o.append(icon(it.dir ? "folder" : "file", "mn-icon"));
    const name = el("span", "mn-name");
    name.append(markedText(document, it.dir ? `${it.name}/` : it.name, it.nameHits));
    o.append(name);
    if (it.parent) { const p = el("span", "mn-parent"); p.append(markedText(document, it.parent, it.parentHits)); o.append(p); }
    return o;
  });
  const note = (key) => el("p", "mn-note", t(key));
  const nx = mention.extra ? mention.extra.length : 0;
  if (nx) { // (Stage 3.9l) the feature's group, then the files' under their own head
    rows.splice(nx, 0, el("div", "cmd-head", t("mention.files")));
    rows.unshift(el("div", "cmd-head", mention.extra[0].label));
    if (rows.length === nx + 2 && entry && entry.list) rows.pop(); // (no file matches: no empty head)
  } else if (!rows.length) rows.push(!entry || (entry.loading && !entry.list) ? note("mention.loading") : entry.failed ? note("mention.failed") : note("mention.none"));
  else if (entry && entry.truncated) rows.push(note("mention.truncated"));
  box.replaceChildren(...rows);
  box.hidden = false;
  text.setAttribute("aria-expanded", "true");
  if (mention.items.length) {
    text.setAttribute("aria-activedescendant", `mn-${mention.pick}`);
    const on = box.querySelector(`#mn-${mention.pick}`);
    if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
  } else text.removeAttribute("aria-activedescendant");
}
App.on("relocalize", () => { if (mention) renderMention(fileLists.get(mention.sid)); }, 240); // the @ popup's notes
function pickMention(i) {
  const it = mention && mention.items[i];
  if (!it) return;
  // (a feature's item, Stage 3.9l: its own words in place of the @, then one space)
  const r = it.written ? { text: `${text.value.slice(0, mention.m.start)}${it.written} ${text.value.slice(mention.m.end).replace(/^[ \t]+/, "")}`, caret: mention.m.start + it.written.length + 1 } : insertMention(text.value, mention.m, it);
  text.value = r.text;
  text.focus();
  text.setSelectionRange(r.caret, r.caret);
  autosize(); syncComposer();
  closeMention();
  updateMention(); // a folder: its own files show next
}
/** The composer's keys while the popup shows: true when the key was the popup's. */
function mentionKey(e) {
  if (!mention || $("mention").hidden || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
  const n = mention.items.length;
  if (e.key === "Escape") { e.preventDefault(); mentionClosedAt = mention.m.start; closeMention(); return true; }
  if (!n) return false;
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    mention.pick = (mention.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    renderMention(fileLists.get(mention.sid));
    return true;
  }
  if ((e.key === "Enter" && !e.shiftKey) || (e.key === "Tab" && !e.shiftKey)) { e.preventDefault(); pickMention(mention.pick); return true; }
  return false;
}
// the caret moved without typing (a click, Home/End, PageUp/PageDown, the arrow keys the popup did not take: ↑/↓ over
// an empty popup move to another line)
const CARET_KEYS = new Set(["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown", "Home", "End", "PageUp", "PageDown"]);
// (Stage 8.7a: the box is web/features/composer's, drawn after this script: its events come through the form)
$("form").addEventListener("click", (e) => { if (e.target === text) updateMention(); });
$("form").addEventListener("keyup", (e) => { if (e.target === text && CARET_KEYS.has(e.key)) updateMention(); });
$("form").addEventListener("focusout", (e) => { if (e.target === text) setTimeout(() => { if (document.activeElement !== text) { closeMention(); closeCommands(); } }, 0); });
// mousedown only keeps the focus in the text field (and a phone its keyboard); the pick waits for the click, which a
// browser does not fire after a finger scrolled the list (adapted from pi-pocket (MIT) composer.js: mousedown + click)
$("mention").addEventListener("mousedown", (e) => e.preventDefault());
$("mention").addEventListener("click", (e) => {
  const o = e.target.closest && e.target.closest(".mn-opt");
  if (o) pickMention(Number(o.dataset.i));
});
// focusing the composer of a session gets its list ready before the first @
// (Stage 3.9g: not for a project that cannot be used now — its host down, its folder gone: the server refuses with 409,
// a console error in the background; a mention typed there still asks)
$("form").addEventListener("focusin", (e) => { if (e.target === text && current && !fileLists.has(current) && (projectById(currentProjectId()) || {}).available !== false) loadFileList(current); });
