// ---- attachments: attach button, paste and drag-and-drop. Each file is uploaded at once (one at a time per tab) into
// <project>/.piayn/uploads/<session>/ (POST /uploads, JSON + base64: the global application/json rule stays), and the next
// message references the uploaded ones. Drafts are per session and in memory; a failed send keeps them. Removing a chip
// only removes it from the draft: the file stays in the project (there is no delete route).
// (state declared at the top: drafts, draft and the attachment helpers are used before this section)
const canRetry = (a) => !!a.file && (RETRYABLE.has(a.code) || a.code === "login");
function attMeta(a) {
  if (a.status === "error") return a.code === "login" ? t("att.loginRequired") : uploadErrorText(a.code, a.detail);
  return a.status === "reading" ? t("att.reading") : a.status === "uploading" ? t("att.uploading", { percent: Math.round((a.progress || 0) * 100) }) : a.status === "done" ? formatBytes(a.size) : "";
}
// One chip per entry, rebuilt only when its status changes; progress ticks only rewrite the meta text, and a done
// chip's thumbnail <img> is never recreated (no refetch on every render).
/**
 * (Stage 5.5z, review F5) An attachment's chip, the composer's and PiP's: its status, the uploaded image's thumbnail
 * (session `sid`'s upload) or an icon (`doneIcon` for a file that is up), its name and meta line (`meta(a)`, kept in
 * a.meta for the next draw), Retry when `retry` (its upload queued again, then `after()`) and Remove (`remove`).
 * Returns the chip and its Remove button.
 */
function attachmentChip(a, { sid, meta, doneIcon, retry, after, remove }) {
  const li = el("li", "att-chip");
  li.dataset.status = a.status;
  li.__st = a.status;
  li.title = a.status === "error" ? `${a.display} · ${meta(a)}` : a.display;
  const url = a.status === "done" && a.image ? uploadUrl(sid, a.name) : undefined;
  let thumb;
  if (url) { thumb = el("img", "att-thumb"); thumb.src = url; thumb.alt = ""; }
  else { thumb = el("span", "att-thumb"); thumb.append(icon(a.status === "error" ? "alert" : a.status === "done" ? doneIcon : "loader")); }
  const txt = el("div", "att-text"); // not "t": that would shadow t() used for the button labels below
  a.meta = el("span", "att-meta", meta(a));
  txt.append(el("span", "att-name", a.display), a.meta);
  li.append(thumb, txt);
  if (retry) {
    const r = el("button", "icon-btn");
    r.type = "button";
    r.title = t("att.retry");
    r.setAttribute("aria-label", t("att.retryLabel", { name: a.display }));
    r.append(icon("rotate-ccw"));
    r.onclick = () => { Object.assign(a, { status: "reading", code: undefined, detail: undefined, progress: 0 }); enqueueUpload(a.sid, a); after(); };
    li.append(r);
  }
  const x = el("button", "icon-btn");
  x.type = "button";
  x.title = t("att.remove");
  x.setAttribute("aria-label", t("att.removeLabel", { name: a.display }));
  x.append(icon("x"));
  x.onclick = remove;
  li.append(x);
  a.li = li;
  return { li, x };
}
function chipFor(a) {
  if (a.li && a.li.__st === a.status) { a.meta.textContent = attMeta(a); return a.li; }
  return attachmentChip(a, { sid: current, meta: attMeta, doneIcon: "file", retry: a.status === "error" && canRetry(a), after: renderAttachments, remove: () => {
    if (sendHold && sendHold.going.has(a.key)) return; // on its way with the message (Stage 4.6b)
    a.removed = true;
    if (a.xhr) a.xhr.abort();
    const list = drafts.get(a.sid) || [];
    const i = list.indexOf(a);
    if (i >= 0) list.splice(i, 1);
    keepAttached(a.sid);
    renderAttachments();
    if (!mobile.matches) text.focus();
  } }).li;
}
/**
 * Put words and attached files into session `sid`'s composer (Stage 4.1g, D195: a queued message taken back to edit;
 * reused by 4.1h): the words above what is typed there, on a line of their own, the caret at their end; the files as
 * done chips (already uploaded to `sid`: [{name, display, size, image}]) after the chips there, a name already there
 * once, at most MAX_ATTACH. A history recall showing in the box gives way to the typed draft first. Another session
 * than the open one: its parked text and stored draft get the words.
 */
function putInComposer(sid, put = {}) {
  // (Stage 4.9d, D248; after pi-pocket (MIT) a6053e8c / c86c6378) a message of that session on its way: the box holds
  // still (4.6b) and the send clears it only when it still holds the sent words, so what comes now waits for that send
  // (the form's submit puts it, in order, once the send ended)
  if (sendHold && sendHold.sid === sid) { putsWaiting.push({ sid, put }); return; }
  let { text: words = "", attachments = [] } = put || {};
  const x = { phase: "put", sid, text: String(words || "") };
  App.emit("composeText", x); // (Stage 4.1h: a quote reply's passage back into its strip)
  words = String(x.text || "");
  const list = drafts.get(sid) || [];
  drafts.set(sid, list);
  for (const a of Array.isArray(attachments) ? attachments : []) {
    if (!a || typeof a.name !== "string" || list.some((b) => b.name === a.name)) continue;
    if (list.length >= MAX_ATTACH) { notice(() => uploadErrorText("too_many_attachments")); break; }
    const display = String(a.display || a.name);
    list.push({ key: ++attKey, sid, file: null, uploadName: display, display, size: Number(a.size) || 0, status: "done", progress: 1, name: a.name, image: a.image === true });
  }
  keepAttached(sid);
  const join = (old) => (words && old ? `${words}\n${old}` : words || old);
  if (sid !== current) {
    const v = join(texts.get(sid) ?? readDraft(store(), sid));
    texts.set(sid, v);
    writeDraft(store(), sid, v);
    return;
  }
  const base = composerDraft();
  browsing = null;
  text.value = join(base);
  text.setSelectionRange(words.length, words.length);
  autosize();
  renderAttachments(); // (syncComposer too)
  scheduleDraft();
  text.focus();
}
function renderAttachments() {
  const list = draft(), ul = $("attachments");
  ul.hidden = list.length === 0;
  ul.replaceChildren(...list.map(chipFor));
  syncComposer();
}
App.on("sessionOpen", renderAttachments, 100); // drafts are per session
App.on("sessionClose", renderAttachments, 60);
App.on("sessionForget", (id) => { for (const a of drafts.get(id) || []) { a.removed = true; if (a.xhr) a.xhr.abort(); } drafts.delete(id); }, 20); // its uploads (files stay in the project folder)
App.on("relocalize", () => { for (const list of drafts.values()) for (const a of list) a.li = null; renderAttachments(); }, 90); // chips are rebuilt (their texts)
const touched = (sid) => { keepAttached(sid); if (sid === current) renderAttachments(); };
// Stage 4.6b (D213; after pi-pocket (MIT) a02496d0): a session's finished uploads are kept with its stored draft (lib.js
// writeAttached: piayn.attached.<sid>, references only), so a reload (a phone dropping a background tab, an update)
// keeps them; a file still uploading ends with the page. After a reload the session's first state puts them back:
// only those the server still has (GET /uploads?names=) and that its messages do not show as sent or queued (a reload
// while the message was on its way; lib.js attachedBack), before the chips added since. Until then a stored list read
// at the first write stays stored with the new chips (keptWaiting).
const { readAttached, writeAttached, attachedBack } = window.PiaynLib;
const keptChecked = new Set(); // sessions whose stored references this load has put back (or had none)
const keptWaiting = new Map(); // session id -> stored references read before they were put back
function keepAttached(sid) {
  if (!sid) return;
  if (!keptChecked.has(sid) && !keptWaiting.has(sid)) keptWaiting.set(sid, readAttached(store(), sid));
  const done = (drafts.get(sid) || []).filter((a) => a.status === "done"), names = new Set(done.map((a) => a.name));
  writeAttached(store(), sid, [...(keptWaiting.get(sid) || []).filter((a) => !names.has(a.name)), ...done]);
}
async function restoreAttached(state) {
  const sid = current;
  if (!sid || keptChecked.has(sid)) return;
  keptChecked.add(sid);
  const kept = keptWaiting.get(sid) || readAttached(store(), sid);
  if (!kept.length) { keptWaiting.delete(sid); return; }
  keptWaiting.set(sid, kept); // (a chip added meanwhile is stored with them)
  let files;
  try { ({ files } = await api(`/api/sessions/${sid}/uploads?names=${kept.map((a) => a.name).join(",")}`)); }
  catch { keptChecked.delete(sid); return; } // (the next state asks again; the stored list stays)
  if (!keptWaiting.has(sid)) return; // forgotten meanwhile
  keptWaiting.delete(sid);
  const list = drafts.get(sid) || [];
  drafts.set(sid, list);
  const back = attachedBack(kept, state && state.items, files, sid).filter((a) => !list.some((b) => b.name === a.name));
  list.unshift(...back.slice(0, Math.max(0, MAX_ATTACH - list.length)).map((a) => ({ key: ++attKey, sid, file: null, uploadName: a.display, display: a.display, size: a.size, status: "done", progress: 1, name: a.name, image: a.image })));
  touched(sid);
}
App.on("state", restoreAttached, 184);
App.on("sessionForget", (id) => { keptWaiting.delete(id); keptChecked.delete(id); writeAttached(store(), id, []); }, 24); // its kept references
// One shared promise: files added before the first session exists all go into the one it creates.
function ensureSession(title, ask) {
  if (current) return Promise.resolve(current);
  creating ??= (async () => {
    const wait = targetReady(); // the lists may still be loading (as newSession)
    if (wait) {
      await wait;
      if ($("app").hidden) throw new Error("unauthorized"); // a 401 meanwhile: the login shows (as api() throws it), no picker
      if (current) return current; // a session opened meanwhile
    }
    const pid = newTarget();
    if (!pid) { askForProject(ask); throw Object.assign(new Error("project_required"), { askedForProject: true }); }
    // (Stage 6.8g) one at a time per project, as newSession: a session on its way there (a click) is the one
    return newOnce(pid, async () => {
      const r = await postSession(pid), id = r.id;
      // (Stage 6.8k) its worktree not made after all (heard first): the notice said why
      if (!tookSession(r, pid)) throw Object.assign(new Error("worktree_failed"), { code: "worktree_failed", askedForProject: true });
      App.emit("sessionCreated", String(id)); // (Stage 3.8h) e.g. the tag filter's tags
      openSession(id, title || t("session.new"));
      refreshSessions().catch(() => {});
      return String(id);
    });
  })().finally(() => { creating = null; });
  return creating;
}
async function addFiles(files, pasted) {
  if (!files.length) return;
  if (!providerReady) { notice(() => t("att.noProvider"), "info"); return; }
  let sid;
  // no project yet: the files wait in the picker (askForProject) and are attached after Open starts the session
  try { sid = await ensureSession(undefined, { files, pasted }); } catch (err) { if (!askedForProject(err)) notice(() => t("att.sessionFailed", { error: requestErrorText(err.code, err.message, err.params) })); return; }
  const list = drafts.get(sid) || [];
  drafts.set(sid, list);
  for (const file of files) {
    if (list.length >= MAX_ATTACH) { notice(() => uploadErrorText("too_many_attachments")); break; }
    const name = pasted ? pasteName(file.name, file.type, new Date()) : file.name || "file";
    const a = { key: ++attKey, sid, file, uploadName: name, display: name, size: file.size, status: "reading", progress: 0 };
    list.push(a);
    if (file.size > uploadMax) { Object.assign(a, { status: "error", code: "too_large", file: null }); continue; }
    enqueueUpload(sid, a);
  }
  touched(sid);
}
function enqueueUpload(sid, a) { uploadChain = uploadChain.then(() => upload(sid, a)).catch(() => {}); }
/** detail: the server's message, shown only for a code without a text of its own (texts are made when rendered). */
function failUpload(a, code, detail) { Object.assign(a, { status: "error", code, detail }); }
function upload(sid, a) {
  return new Promise((resolve) => {
    if (a.removed || !a.file) { resolve(); return; }
    const fr = new FileReader();
    fr.onerror = () => { failUpload(a, "bad_data"); touched(sid); resolve(); };
    fr.onload = () => {
      if (a.removed) { resolve(); return; }
      const r = String(fr.result || "");
      const data = r.slice(r.indexOf(",") + 1); // "data:<type>;base64,<data>"
      const xhr = new XMLHttpRequest(); // XHR, not fetch: upload progress. Same-origin POST: the browser sends Origin.
      a.xhr = xhr;
      a.status = "uploading";
      touched(sid);
      xhr.open("POST", `/api/sessions/${sid}/uploads`);
      xhr.setRequestHeader("content-type", "application/json");
      xhr.upload.onprogress = (e) => { if (e.lengthComputable) { a.progress = e.loaded / e.total; if (sid === current && a.meta) a.meta.textContent = attMeta(a); } };
      xhr.onload = () => {
        a.xhr = null;
        let body = {};
        try { body = JSON.parse(xhr.responseText || "{}"); } catch {}
        if (xhr.status === 201 && body.name) Object.assign(a, { status: "done", name: body.name, display: body.display || a.display, size: body.size, image: !!body.image, file: null });
        else if (xhr.status === 401) { failUpload(a, "login"); showLogin(); }
        else failUpload(a, body.code || `http_${xhr.status}`, body.error || `HTTP ${xhr.status}`);
        touched(sid);
        resolve();
      };
      xhr.onerror = () => { a.xhr = null; failUpload(a, "network"); touched(sid); resolve(); };
      xhr.onabort = () => { a.xhr = null; resolve(); }; // removed by the user: nothing to show
      xhr.send(JSON.stringify({ name: a.uploadName, data }));
    };
    fr.readAsDataURL(a.file);
  });
}
$("attach").onclick = () => $("file-input").click();
$("file-input").onchange = () => { const files = [...$("file-input").files]; $("file-input").value = ""; addFiles(files, false); };
// Pasted files (screenshots): uploaded as attachments. When the clipboard also has text (e.g. copied from an office
// app, which adds a picture of it), the text is pasted as usual too. A long text goes in as a token (Stage 2.5n).
text.addEventListener("paste", (e) => {
  const files = [...((e.clipboardData && e.clipboardData.files) || [])];
  const value = e.clipboardData ? e.clipboardData.getData("text/plain") : "";
  if (files.length) { if (!value) e.preventDefault(); addFiles(files, true); }
  if (value && isLongPaste(value)) { e.preventDefault(); insertPaste(value); }
});
/** Put a long paste in as "[Pasted #n: …]" at the caret; the text is kept (pastesOf) until the message is sent. */
function insertPaste(value) {
  if (text.readOnly) return; // a message on its way (Stage 4.6b): the box holds still
  const have = pastesOf(current), n = nextPasteId(have);
  setPastes(current, { ...have, [n]: value });
  const label = pasteLabel(n, value);
  // insertText keeps the browser's undo; where it is not supported, setRangeText and the input event by hand
  let done = false;
  try { done = document.execCommand("insertText", false, label); } catch {}
  if (!done || !text.value.includes(label)) {
    text.setRangeText(label, text.selectionStart, text.selectionEnd, "end");
    text.dispatchEvent(new Event("input"));
  }
}
// Drag and drop anywhere in the window (a drop that misses the composer must never navigate to the file).
const hasFiles = (e) => !!e.dataTransfer && [...(e.dataTransfer.types || [])].includes("Files");
addEventListener("dragover", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = $("app").hidden ? "none" : "copy";
  if (!$("app").hidden) $("form").classList.add("dragover");
});
addEventListener("dragleave", (e) => { if (!e.relatedTarget || !document.documentElement.contains(e.relatedTarget)) $("form").classList.remove("dragover"); });
addEventListener("drop", (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  $("form").classList.remove("dragover");
  if (!$("app").hidden) addFiles([...e.dataTransfer.files], false);
});
