// ---- the file viewer (Stage 2.4a; adapted from pi-pocket (MIT) web/sheets/file.js and ui.js openFile): GET
// /api/sessions/:id/view?path= gives a FileView (src/view.ts): text (highlighted; Markdown rendered, with a Source
// toggle), an image (loaded from /raw), a folder (its entries open in place; the up button opens the parent), binary or
// too large (its size). #viewer is a modal like #confirm, full screen on phones: Esc / the backdrop / Close close it,
// Tab stays inside. Paths in answers (inline code that looksLikePath, marked by lib.js) and the read / write / edit
// cards' paths open it (a delegated click on #log); a path in a viewed Markdown file opens relative to that file.
const { markPath, splitLine, fromBase, dirOf, viewerLang, isMarkdown, viewUrl, highlightFile, toolImages } = window.PiaynLib;
const PATH_TOOLS = new Set(["read", "write", "edit"]);
let fv = null; // { sid, path (as asked), line, view (the FileView) | null, error: () => text | null, source, opener }
function openFileViewer(path, line = 0) {
  if (!current || !path) return;
  const was = fv;
  const a = document.activeElement;
  App.closeOverlays("open:overlay");
  fv = { sid: current, path, line, view: null, error: null, source: false, opener: was ? was.opener : a && a !== document.body ? a : null };
  $("viewer").hidden = false;
  backStack.open("viewer", closeFileViewer);
  $("app").inert = true;
  renderFileViewer();
  if (!was) $("fv-close").focus();
  else $("fv-body").focus(); // moving inside the viewer (an entry, the parent): the focus stays in it
  loadFileView(fv);
}
async function loadFileView(st) {
  try {
    const v = await api(viewUrl(st.sid, st.path));
    if (fv !== st) return;
    st.view = v;
  } catch (err) {
    if (fv !== st) return;
    if (loggedOut(err)) return; // the login form closed the viewer
    st.error = () => t("viewer.failed", { error: requestErrorText(err.code, err.message, err.params) });
  }
  renderFileViewer();
  // path:42 opens the text at line 42 (about: one line of the pre is its line height)
  const pre = $("fv-body").querySelector(".fv-code");
  if (st.line > 1 && pre) $("fv-body").scrollTop = (st.line - 1) * (parseFloat(getComputedStyle(pre).lineHeight) || 20);
}
function closeFileViewer() {
  if (!fv) return;
  const { opener } = fv;
  fv = null;
  backStack.close("viewer");
  $("viewer").hidden = true;
  $("fv-body").replaceChildren();
  $("app").inert = !$("changes").hidden; // opened from the Changes view: the app stays behind it
  syncInert();
  focusBack(opener);
}
App.overlay("viewer", { close: closeFileViewer, closeOn: { login: 60, hashchange: 20 } });
/** The access codes (Stage 4.7r / 4.7w, D230 / D233) the image and the frame show as text; other failures stay as they were. */
const FV_ACCESS = new Set(["file_no_access", "folder_no_access"]);
/** The error code of a GET of the raw / html route, "" when it worked or said none. */
async function fvFailCode(url) {
  try {
    const r = await fetch(url, { credentials: "same-origin" });
    if (r.ok) { r.body?.cancel(); return ""; }
    const j = await r.json().catch(() => ({}));
    return typeof j.code === "string" ? j.code : "";
  } catch { return ""; }
}
/** The FileView's body: built again on every render (a language switch, the Markdown toggle). */
function fileViewBody(v) {
  if (v.kind === "dir") {
    if (!v.entries.length) return [el("p", "fv-note", t("viewer.emptyDir"))];
    const ul = el("ul", "fv-list");
    for (const e of v.entries) {
      const b = el("button", `fv-entry${e.dir ? " dir" : ""}`);
      b.type = "button";
      // a name that holds a known secret comes masked (view.ts): no path to open it by
      if (e.masked) { b.disabled = true; b.title = t("viewer.maskedName"); }
      else b.dataset.path = `${v.path.replace(/\/+$/, "")}/${e.name}`;
      b.append(icon(e.link ? "link" : e.dir ? "folder" : "file"), el("span", "", e.name));
      const li = el("li");
      li.append(b);
      ul.append(li);
    }
    return v.truncated ? [ul, el("p", "fv-note", t("viewer.truncated", { count: v.entries.length }))] : [ul];
  }
  if (v.kind === "image") {
    const img = el("img", "fv-img");
    img.alt = v.display;
    img.src = viewUrl(fv.sid, v.path, true);
    // (Stage 4.7w, D233) an <img> does not say why: asked again, a file the server may not read says so
    img.onerror = async () => {
      const code = await fvFailCode(img.src);
      if (img.isConnected) img.replaceWith(FV_ACCESS.has(code) ? el("p", "fv-error", t("viewer.failed", { error: requestErrorText(code) })) : el("p", "fv-note", t("viewer.badImage")));
    };
    return [img];
  }
  // an HTML file (Stage 3.8o: an Archify diagram): a sandboxed frame of the html route (an opaque origin, no network;
  // view.ts HTML_PREVIEW_HEADERS) until "Source"; also when too large to show as text
  if (v.preview && !fv.source) {
    const frame = el("iframe", "fv-frame");
    frame.setAttribute("sandbox", "allow-scripts allow-downloads");
    frame.setAttribute("referrerpolicy", "no-referrer");
    frame.title = v.display;
    const src = viewUrl(fv.sid, v.path, "html");
    // (Stage 4.7w, D233) a sandboxed frame's answer cannot be read here (and an error answer may not be framed): a page
    // /view did not read (too large to show as text) is checked by the html route first (?check=1, no page); a file the
    // server may not read replaces the frame with the error's text
    if (v.kind === "text") frame.src = src;
    else fvFailCode(`${src}&check=1`).then((code) => {
      if (!frame.isConnected) return;
      if (FV_ACCESS.has(code)) frame.replaceWith(el("p", "fv-error", t("viewer.failed", { error: requestErrorText(code) })));
      else frame.src = src;
    });
    return [frame];
  }
  if (v.kind === "binary") return [el("p", "fv-note", t("viewer.binary", { size: formatBytes(v.size) }))];
  if (v.kind === "too_large") return [el("p", "fv-note", t("viewer.tooLarge", { size: formatBytes(v.size) }))];
  const text = String(v.text ?? "");
  if (!text) return [el("p", "fv-note", t("viewer.emptyFile"))];
  if (isMarkdown(v.lang) && !fv.source) {
    const md = el("div", "md fv-md");
    // an image path in it is relative to the file's folder, like a path in it (the click handler below)
    const base = dirOf(v.path);
    md.append(...renderMarkdown(document, text, undefined, { image: (p) => viewUrl(fv.sid, fromBase(base, p), true) }));
    renderRich(md); // (Stage 4.7p, app.d/render.js)
    return [md];
  }
  const pre = el("pre", "fv-code"), code = el("code");
  const segs = highlightFile(viewerLang(v.lang, v.path), text); // a bigger budget than a chat block's (lib.js)
  if (segs) appendSegs(document, code, segs); else code.textContent = text;
  pre.append(code);
  return [pre];
}
function renderFileViewer() {
  if (!fv) return;
  const v = fv.view;
  $("fv-title").textContent = v ? v.display : fv.path;
  $("fv-title").title = v ? v.path : fv.path;
  $("fv-up").hidden = !v || (v.kind === "dir" && !v.parent);
  const md = !!v && ((v.kind === "text" && isMarkdown(v.lang) && !!v.text) || !!v.preview);
  $("fv-mode").hidden = !md;
  $("fv-body").classList.toggle("framed", !!v && !!v.preview && !fv.source);
  if (md) $("fv-mode").textContent = t(fv.source ? "viewer.rendered" : "viewer.source");
  $("fv-copy").hidden = !v;
  // (Stage 5.0p, D269) Download: a regular file of up to 512 MiB (FileView.download), its bytes as they are
  const dl = $("fv-download");
  dl.hidden = !(v && v.download);
  if (v && v.download) { const href = viewUrl(fv.sid, v.path, "download"); if (dl.getAttribute("href") !== href) dl.setAttribute("href", href); } else dl.removeAttribute("href");
  $("fv-meta").textContent = fv.error ? "" : !v ? t("viewer.loading") : v.kind === "dir" ? t("viewer.items", { count: v.size }) : formatBytes(v.size);
  $("fv-body").replaceChildren(...(fv.error ? [el("p", "fv-error", fv.error())] : v ? fileViewBody(v) : []));
  App.emit("fileViewer", fv.error ? null : v, $("fv-panel").querySelector(".fv-head")); // (Stage 4.0b) a feature's button in the head
}
App.on("relocalize", renderFileViewer, 220); // the open file viewer, if any
$("fv-close").onclick = () => closeFileViewer();
$("fv-backdrop").onclick = () => closeFileViewer();
$("fv-up").onclick = () => { const v = fv && fv.view; if (v) openFileViewer(v.kind === "dir" ? v.parent : dirOf(v.path)); };
$("fv-mode").onclick = () => { if (!fv) return; fv.source = !fv.source; renderFileViewer(); };
$("fv-copy").onclick = async () => {
  const b = $("fv-copy"), v = fv && fv.view;
  if (!v) return;
  const ok = await copyText(v.path);
  b.replaceChildren(icon(ok ? "check" : "alert"));
  b.title = t(ok ? "viewer.copied" : "viewer.copyFailed");
  clearTimeout(b.__t);
  b.__t = setTimeout(() => { b.replaceChildren(icon("copy")); b.title = t("viewer.copyPath"); }, 1500);
};
// (Stage 5.0p) Download asks first (?check=1: a refusal shows as a notice, not as a failed download), then follows the link
$("fv-download").onclick = async (e) => {
  const a = $("fv-download"), href = a.getAttribute("href");
  if (!href || a.dataset.checked === href) { delete a.dataset.checked; return; }
  e.preventDefault();
  if (a.dataset.busy) return;
  a.dataset.busy = "1";
  try {
    const r = await fetch(`${href}&check=1`, { credentials: "same-origin" });
    if (r.status === 204) { if (a.isConnected && a.getAttribute("href") === href) { a.dataset.checked = href; a.click(); } return; }
    const j = await r.json().catch(() => ({}));
    notice(() => t("viewer.downloadFailed", { error: requestErrorText(j.code, j.error || String(r.status), j.params) }));
  } catch (err) { notice(() => t("viewer.downloadFailed", { error: String(err && err.message || err) })); }
  finally { delete a.dataset.busy; }
};
// an entry of a folder, or a path in a viewed Markdown file (relative to that file's folder; a link stays a link)
$("fv-body").addEventListener("click", (e) => {
  const p = e.target.closest("[data-path]");
  if (!p || !fv || !fv.view || p.closest("a")) return;
  e.preventDefault();
  if (p.classList.contains("fv-entry")) { openFileViewer(p.dataset.path); return; }
  const { path, line } = splitLine(p.dataset.path);
  openFileViewer(fromBase(dirOf(fv.view.path), path), line);
});
$("viewer").addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !e.isComposing) { e.preventDefault(); e.stopPropagation(); closeFileViewer(); }
  else if ((e.key === "Enter" || e.key === " ") && !e.repeat && e.target.matches && e.target.matches("code[data-path], img[data-path]")) { e.preventDefault(); e.target.click(); }
  else if (e.key === "Tab") cycleTab(e, [...$("fv-panel").querySelectorAll("button, a[href], input, select, textarea, [tabindex]")].filter((x) => !x.disabled && !x.closest("[hidden]") && x.getClientRects().length));
});
/** A path in the transcript (an answer's inline code, a tool card's path): relative to the session's folder. */
function openPathFrom(e, p) {
  e.preventDefault(); // a tool card's path is inside its <summary>: no toggle
  const sel = getSelection();
  if (sel && sel.toString() && sel.containsNode(p, true)) return; // selecting the text, not opening it
  e.stopPropagation();
  const { path, line } = splitLine(p.dataset.path);
  openFileViewer(path, line);
}
$("log").addEventListener("keydown", (e) => {
  if ((e.key !== "Enter" && e.key !== " ") || e.repeat || e.isComposing) return;
  const p = e.target.closest && e.target.closest("code[data-path], img[data-path]");
  if (p && !p.closest("a")) openPathFrom(e, p);
});
