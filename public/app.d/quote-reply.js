// ---- quote reply (Stage 4.1h, D196; after pi-pocket (MIT) 0.27.0 #204 50ee710 / 5fdb687 / 865c9ef: quote-reply.js,
// quote-text.js, the composer's quote strip). Text selected inside ONE answer (.msg-assistant in the log) offers Reply in
// a pill over the composer (not at the selection: a fragment places nothing by px under the CSP, and on a phone the
// selection's own menu sits there); Reply puts the passage in a strip above the box (per session, like the draft; x
// removes it). The next message goes out with it first as "> " quote lines (lib.d withQuote, cut at 1500 characters;
// hook composeText, phase "send"); the strip empties once the server took the message. With a quote waiting, a command
// ("/name …", "!…": it would neither run nor expand behind a quote; a picked suggestion too) is not sent: a notice says
// so (hook submit 49, before the shell's 60). The transcript shows a user message that starts with quote lines as a
// quote block, then the words (hook userCard; textContent only). ↑ history and Edit / Resend see the message as sent,
// "> " lines included. A queued message taken back to edit (putInComposer, Stage 4.1g) gives its passage back to the
// strip (phase "put").
const { withQuote, splitQuote, quoteBlocks } = window.PiaynLib;
const qrQuotes = new Map(); // session id -> the passage waiting in its strip
let qrSel = "", qrLookTimer = 0;
const QR_COARSE = matchMedia("(pointer: coarse)");

/** The strip and the Reply pill, above the attachment chips in the composer (built once). */
function qrMake() {
  const box = el("div", "qr-box");
  const offer = el("button", "qr-offer");
  offer.type = "button";
  offer.hidden = true;
  offer.append(icon("message"), el("span", "qr-offer-text", t("quote.reply")));
  // pressing it must not take the selection away before the click reads it
  offer.addEventListener("pointerdown", (e) => e.preventDefault());
  offer.addEventListener("mousedown", (e) => e.preventDefault());
  offer.onclick = () => qrTake();
  const strip = el("div", "qr-strip");
  strip.hidden = true;
  strip.setAttribute("role", "group");
  const x = el("button", "icon-btn qr-remove");
  x.type = "button";
  x.append(icon("x"));
  x.onclick = () => { if (current) qrSet(current, ""); text.focus(); };
  strip.append(icon("message", "qr-icon"), el("span", "qr-text"), x);
  box.append(offer, strip);
  $("form").insertBefore(box, $("attachments"));
  return { box, offer, strip, x };
}
const qrUi = qrMake();
/** Texts that follow the language. */
function qrTexts() {
  qrUi.offer.title = t("quote.replyTitle");
  qrUi.offer.querySelector(".qr-offer-text").textContent = t("quote.reply");
  qrUi.strip.setAttribute("aria-label", t("quote.label"));
  qrUi.x.title = t("quote.remove");
  qrUi.x.setAttribute("aria-label", t("quote.remove"));
}
qrTexts();
App.on("relocalize", qrTexts, 289);
/** The open session's strip as it is now. */
function qrShow() {
  const q = (current && qrQuotes.get(current)) || "";
  qrUi.strip.hidden = !q;
  qrUi.strip.querySelector(".qr-text").textContent = q;
  qrUi.strip.title = q;
}
App.on("sessionOpen", qrShow, 179);
App.on("sessionClose", qrShow, 179);
App.on("sessionForget", (id) => { qrQuotes.delete(id); }, 69);
/** Session `sid`'s waiting passage ("" removes it). */
function qrSet(sid, passage) {
  const p = String(passage || "").trim();
  if (p) qrQuotes.set(sid, p); else qrQuotes.delete(sid);
  if (sid === current) qrShow();
}

/**
 * The passage selected now, when it lies inside one answer of the open session's log, else "". A triple-click can end
 * the range at the start of the next block: that end does not count (pi-pocket's fix).
 */
function qrSelected() {
  const sel = getSelection();
  if (!current || !sel || sel.isCollapsed || sel.rangeCount === 0 || $("text").disabled) return "";
  const range = sel.getRangeAt(0);
  const within = (node) => { const e = node && (node.nodeType === 1 ? node : node.parentElement); const a = e && e.closest(".msg-assistant"); return a && $("log").contains(a) ? a : null; };
  const end = range.endOffset === 0 && range.endContainer !== range.startContainer ? range.commonAncestorContainer : range.endContainer;
  const from = within(range.startContainer), to = within(end) || (within(range.commonAncestorContainer) ? from : null);
  if (!from || from !== to) return "";
  return sel.toString().trim();
}
/** The pill follows the selection once it holds still (a dragged handle changes it all the time). */
function qrLook() {
  clearTimeout(qrLookTimer);
  qrLookTimer = setTimeout(() => {
    qrSel = qrSelected();
    qrUi.offer.hidden = !qrSel;
  }, 160);
}
document.addEventListener("selectionchange", qrLook);
App.on("sessionOpen", () => { qrSel = ""; qrUi.offer.hidden = true; }, 209);
/** Reply: the selected passage into the strip, the selection let go; the box gets the focus (not on a phone: the
 * keyboard would cover the strip just made). */
function qrTake() {
  if (!current || !qrSel) return;
  qrSet(current, qrSel);
  qrSel = "";
  qrUi.offer.hidden = true;
  const sel = getSelection();
  if (sel) sel.removeAllRanges();
  if (!QR_COARSE.matches) text.focus();
}

/** The words on their way: the passage first ("send"); a message that comes back with one gives it to the strip ("put"). */
function qrCompose(x) {
  if (!x || !x.sid) return;
  if (x.phase === "send") {
    const q = qrQuotes.get(x.sid);
    if (!q) return;
    x.text = withQuote(q, x.text);
    x.sent.push((sid) => { if (qrQuotes.get(sid) === q) qrSet(sid, ""); });
  } else if (x.phase === "put" && !qrQuotes.has(x.sid)) {
    const parts = splitQuote(x.text);
    if (parts && parts.passage.trim()) { qrSet(x.sid, parts.passage); x.text = parts.rest; }
  }
}
App.on("composeText", qrCompose, 19);
/** A command with a quote waiting: not run, not sent; the quote and the text stay. */
function qrSubmit({ value, full }) {
  if (!current || !qrQuotes.get(current) || !quoteBlocks(full ?? value)) return false;
  notice(() => t("quote.noCommand"), "info");
  return true;
}
App.on("submit", qrSubmit, 49);

/** A user message that starts with quote lines: the passage as a quote block over the words (textContent only). */
function qrUserCard(n, item) {
  const b = n.querySelector(":scope > .bubble");
  const parts = b && typeof item.text === "string" ? splitQuote(item.text) : null;
  if (!parts) return;
  const q = el("div", "qr-quote", parts.passage);
  b.replaceChildren(q);
  if (parts.rest) b.append(el("div", "qr-rest", parts.rest));
}
App.on("userCard", qrUserCard, 19);
