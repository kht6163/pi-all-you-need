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
// Stage 5.0t (#16, D270, D196 in part reversed; after pi-pocket (MIT) ab058457 "Separate"): Reply again adds another
// strip (each its own x, "Remove all" from two on; the same passage once, QUOTES_MAX at most: a notice); they are kept
// per session in localStorage (piayn.quotes.<id>: a reload keeps them; pruneDrafts and sessionForget clear them) and go
// out in order as quote blocks (lib.d withQuotes); while the message is on its way (the form's data-sending) the x and
// "Remove all" are disabled, and once the server took it the sent ones leave only when they are still the first (one
// added meanwhile stays). A queued message taken back gives its passages back in front of those waiting.
// Stage 5.6n (D296; D271 in part reversed): PiP's quotes follow the same rules and are drawn by the same qrStrips (in
// web/features/pip: a list in localStorage, "#12 “title”" over each run of one session's); the strips' row has "Remove all"
// and what other features add there (hook quoteStrips (row, sid, count): PiP's "Send to PiP", which moves them all over
// PiP's box). Another tab's change to a session's quotes (the storage event) is taken here at once.
const { withQuotes, splitQuotes, quoteBlocks, quoteCut, readQuotes, writeQuotes, addQuote, quotesAfterSend, cleanQuotes, QUOTES_MAX } = window.PiaynLib;
const qrQuotes = new Map(); // session id -> its waiting passages (read from localStorage on first use)
let qrSel = "", qrLookTimer = 0;
const QR_COARSE = matchMedia("(pointer: coarse)");

/** The strips and the Reply pill, above the attachment chips in the composer (built once). */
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
  // (Stage 5.0u) the pill's row: other features' offers sit beside it (hook quoteOffer: web/features/pip's Ask PiP)
  const offers = el("div", "qr-offers");
  offers.append(offer);
  const strips = el("div", "qr-strips");
  strips.hidden = true;
  strips.setAttribute("role", "group");
  const clear = el("button", "qr-clear");
  clear.type = "button";
  clear.hidden = true;
  clear.onclick = () => { if (current && !qrGoing()) qrSet(current, []); text.focus(); };
  // (Stage 5.6n) the strips' row: Remove all and other features' buttons (hook quoteStrips: PiP's Send to PiP)
  const acts = el("div", "qr-acts");
  acts.append(clear);
  box.append(offers, strips, acts);
  $("form").insertBefore(box, $("attachments"));
  return { box, offers, offer, strips, acts, clear };
}
const qrUi = qrMake();
/** Texts that follow the language. */
function qrTexts() {
  qrUi.offer.title = t("quote.replyTitle");
  qrUi.offer.querySelector(".qr-offer-text").textContent = t("quote.reply");
  qrUi.strips.setAttribute("aria-label", t("quote.label"));
  qrUi.clear.textContent = t("quote.clearAll");
  qrShow();
}
App.on("relocalize", qrTexts, 289);
/** A message is on its way from the composer (app.js syncComposer's data-sending): its quotes stay as they are. */
const qrGoing = () => $("form").hasAttribute("data-sending");
/** Session `sid`'s waiting passages (this tab's copy, read from localStorage the first time). */
function qrGet(sid) {
  if (!qrQuotes.has(sid)) qrQuotes.set(sid, readQuotes(store(), sid));
  return qrQuotes.get(sid);
}
/**
 * (Stage 5.6n) Waiting quotes as strips, the composer's and PiP's: one .qr-strip per quote in order (its text, its x:
 * o.remove(q); off while o.going), and o.from(q) (PiP's "#12 “title”") as a .qr-from line over each run of quotes
 * with the same one. Returns the nodes to put in the strips' box (textContent only).
 */
function qrStrips(list, o) {
  const out = [];
  let last = null;
  list.forEach((q, i) => {
    const words = o.text ? o.text(q) : q, from = o.from ? o.from(q) : null;
    if (from && from !== last) out.push(el("div", "qr-from", from));
    last = from;
    const strip = el("div", "qr-strip");
    strip.title = words;
    const x = el("button", "icon-btn qr-remove");
    x.type = "button";
    x.disabled = !!o.going;
    x.title = t("quote.remove");
    x.setAttribute("aria-label", t("quote.removeN", { n: i + 1 }));
    x.append(icon("x"));
    x.onclick = () => o.remove(q);
    strip.append(icon("message", "qr-icon"), el("span", "qr-text", words), x);
    out.push(strip);
  });
  return out;
}
/** The open session's strips as they are now (one per passage, in order; their x and "Remove all" off while sending). */
function qrShow() {
  const list = current ? qrGet(current) : [], going = qrGoing();
  qrUi.strips.hidden = !list.length;
  qrUi.strips.replaceChildren(...qrStrips(list, { going, remove: (q) => { if (!current || qrGoing()) return; qrSet(current, qrGet(current).filter((p) => p !== q)); text.focus(); } }));
  qrUi.clear.hidden = list.length < 2;
  qrUi.clear.disabled = going;
  App.emit("quoteStrips", qrUi.acts, current, list.length); // (Stage 5.6n: PiP's Send to PiP)
}
qrTexts();
App.on("sessionOpen", qrShow, 179);
App.on("sessionClose", qrShow, 179);
App.on("sessionForget", (id) => { qrQuotes.delete(id); writeQuotes(store(), id, []); }, 69);
// the form's data-sending comes and goes with a send (app.js syncComposer): the x follow it
new MutationObserver(qrShow).observe($("form"), { attributes: true, attributeFilter: ["data-sending"] });
/** (Stage 5.6n) Another tab changed a session's quotes (or cleared the storage): read again; the open one's drawn. */
function qrStorage(e) {
  if (e.storageArea && e.storageArea !== store()) return;
  if (e.key === null) qrQuotes.clear();
  else if (e.key.startsWith("piayn.quotes.")) qrQuotes.delete(e.key.slice("piayn.quotes.".length));
  else return;
  qrShow();
}
addEventListener("storage", qrStorage);
/** Session `sid`'s waiting passages are now `list` (kept in this tab and in localStorage). */
function qrSet(sid, list) {
  const c = cleanQuotes(list);
  qrQuotes.set(sid, c);
  writeQuotes(store(), sid, c);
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
    App.emit("quoteOffer", qrUi.offers, qrSel); // (Stage 5.0u: "" when nothing is offered)
  }, 160);
}
document.addEventListener("selectionchange", qrLook);
App.on("sessionOpen", () => { qrSel = ""; qrUi.offer.hidden = true; App.emit("quoteOffer", qrUi.offers, ""); }, 209);
/** Reply: the selected passage into a new strip after the others (the same one again: nothing; QUOTES_MAX there: a
 * notice), the selection let go; the box gets the focus (not on a phone: the keyboard would cover the strip just made). */
function qrTake() {
  if (!current || !qrSel) return;
  const r = addQuote(qrGet(current), qrSel);
  if (r.why === "full") notice(() => t("quote.full", { n: QUOTES_MAX }), "info");
  else if (!r.why) qrSet(current, r.list);
  qrLetGo();
  if (!QR_COARSE.matches) text.focus();
}
/** The selection taken (Reply, or another offer: Ask PiP): the pills go, the selection is let go. */
function qrLetGo() {
  qrSel = "";
  qrUi.offer.hidden = true;
  App.emit("quoteOffer", qrUi.offers, "");
  const sel = getSelection();
  if (sel) sel.removeAllRanges();
}

/** The words on their way: the passages first, in order ("send"; once the server took them they leave the strips);
 * a message that comes back with some gives them back in front of those waiting ("put"; more than QUOTES_MAX together:
 * the message comes back whole, its quote lines in the box). */
function qrCompose(x) {
  if (!x || !x.sid) return;
  if (x.phase === "send") {
    const sent = [...qrGet(x.sid)];
    if (!sent.length) return;
    x.text = withQuotes(sent, x.text);
    x.sent.push((sid) => qrSet(sid, quotesAfterSend(qrGet(sid), sent)));
  } else if (x.phase === "put") {
    const parts = splitQuotes(x.text);
    if (!parts) return;
    const all = [...parts.passages.map(quoteCut), ...qrGet(x.sid)].filter(Boolean), list = all.filter((p, i) => all.indexOf(p) === i);
    if (!list.length || list.length > QUOTES_MAX) return;
    qrSet(x.sid, list);
    x.text = parts.rest;
  }
}
App.on("composeText", qrCompose, 19);
/** A command with a quote waiting: not run, not sent; the quote and the text stay. */
function qrSubmit({ value, full }) {
  if (!current || !qrGet(current).length || !quoteBlocks(full ?? value)) return false;
  notice(() => t("quote.noCommand"), "info");
  return true;
}
App.on("submit", qrSubmit, 49);

/** A user message that starts with quote lines: each passage a quote block over the words (textContent only). */
function qrUserCard(n, item) {
  const b = n.querySelector(":scope > .bubble");
  const parts = b && typeof item.text === "string" ? splitQuotes(item.text) : null;
  if (!parts) return;
  b.replaceChildren(...parts.passages.map((p) => el("div", "qr-quote", p)));
  if (parts.rest) b.append(el("div", "qr-rest", parts.rest));
}
App.on("userCard", qrUserCard, 19);
