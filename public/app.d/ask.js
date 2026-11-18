"use strict";
// ---- the Ask card (Stage 4.1d, D192; src/ask.ts, src/features/ask.ts, lib.d/ask.js) ---------------------------------
// While Pi waits for the person's answer (state.asks), the card sits above the composer (in the composer's column,
// never over it): each question's header and text, its 2 to 4 answers as buttons (one, or several: "pick any"), a line
// for the person's own words, Send answer (once every question has one) and Decline. Writing a message in the chat
// instead declines the card on the server (the message comes next). The call's tool card shows "Waiting for your
// answer" and then the answers (item.ask). A card's picks are kept per session and card in this tab (a state push, a
// language switch, another session opened and back do not lose them), and in this browser's localStorage (Stage 4.9p,
// D260, lib.d askStore*): a reload, the tab opened again or a server restart keep them until they are sent, the call
// ends in the server's state (askState only: a page drawn from the device cache runs no state hook), 7 days pass or the
// session goes. The open session's row is "asking" at once
// (lib.js rowStatus); every other row through the `sessions` event. Every model text is put in as text.
// askCardNode(sid, card) is the card for any session (the Priority view, Stage 4.1e, answers in its row with it).
const { askDraft, askPick, askOther, askReady, askAnswers, askKept, askStoreRead, askStoreWrite, askStoreDrop, askStorePrune } = window.PiaynLib;
let askCards = []; // the open session's waiting cards (state.asks)
const askDrafts = new Map(); // `${sid}\0${card id}` -> draft (lib.d askDraft)
const askSending = new Set(), askSent = new Set(); // keys being sent / answered (until the card leaves the state)
const askKey = (sid, id) => `${sid}\u0000${id}`;
/** The open session's state: its cards kept and drawn, its own row's mark at once. */
function askState(state) {
  askCards = state && Array.isArray(state.asks) ? state.asks.filter((c) => c && typeof c.id === "string" && Array.isArray(c.questions)) : [];
  const live = new Set(askCards.map((c) => askKey(current, c.id)));
  for (const k of [...askSent]) if (k.startsWith(`${current}\u0000`) && !live.has(k)) { askSent.delete(k); askDrafts.delete(k); }
  // (Stage 4.9p) a kept answer whose call ended goes; one whose card is not waiting yet (after a restart) stays
  if (current && state) askStorePrune(store(), current, state.items, Date.now());
  askPaint();
  const on = askCards.length > 0;
  let moved = false;
  for (const r of knownSessions()) if (r.id === current && !!r.asking !== on) { if (on) r.asking = true; else delete r.asking; moved = true; }
  if (moved) syncRowStates();
}
App.on("state", askState, 187);
App.on("sessionOpen", () => { askCards = []; askPaint(); }, 187);
App.on("sessionClose", () => { askCards = []; askPaint(); }, 177);
App.on("sessionForget", (id) => { for (const m of [askDrafts, askSending, askSent]) for (const k of [...m.keys()]) if (k.startsWith(`${id}\u0000`)) m.delete(k); askStoreDrop(store(), id); }, 67);
App.on("relocalize", () => askPaint(true), 257);
/** The dock above the composer: the open session's cards, each made once (a push keeps the focus in its words). */
function askPaint(again) {
  let dock = $("ask-dock");
  if (!askCards.length || !current) { if (dock) { dock.replaceChildren(); dock.hidden = true; } return; }
  if (!dock) {
    dock = el("div", "ask-dock");
    dock.id = "ask-dock";
    const wrap = $("queue-bar").parentNode;
    wrap.insertBefore(dock, $("queue-bar"));
  }
  dock.hidden = false;
  const want = askCards.map((c) => askKey(current, c.id)), have = [...dock.children].map((n) => n.dataset.key);
  if (again || want.join("\n") !== have.join("\n")) dock.replaceChildren(...askCards.map((c) => askCardNode(current, c)));
  else for (const n of dock.children) askSync(n);
}
/** One card of session `sid` (made from its draft; askSync keeps it current). */
function askCardNode(sid, card) {
  const key = askKey(sid, card.id);
  if (!askDrafts.has(key)) askDrafts.set(key, askKept(card, askStoreRead(store(), sid)[card.id]) || askDraft(card));
  const box = el("section", "ask-card");
  box.dataset.key = key;
  box.__ask = { sid, card };
  const hid = `ask-h-${Math.random().toString(36).slice(2, 9)}`;
  box.setAttribute("aria-labelledby", hid);
  const head = el("div", "ask-head");
  const h = el("h3", "ask-title", t("ask.title"));
  h.id = hid;
  head.append(icon("message"), h);
  if (card.questions.length > 1) head.append(el("span", "ask-n", t("ask.count", { count: card.questions.length })));
  box.append(head);
  card.questions.forEach((q, qi) => {
    const fs = el("fieldset", "ask-q");
    fs.dataset.q = String(qi);
    const lg = el("legend", "ask-legend");
    lg.append(el("span", "ask-chip", q.header), el("span", "ask-question", q.question));
    fs.append(lg, el("p", "ask-how", t(q.multiSelect ? "ask.pickAny" : "ask.pickOne")));
    const opts = el("div", "ask-opts");
    opts.setAttribute("role", "group");
    opts.setAttribute("aria-label", q.question);
    for (const o of q.options) {
      const b = el("button", "ask-opt");
      b.type = "button";
      b.dataset.label = o.label;
      b.dataset.multi = q.multiSelect ? "1" : "";
      const mark = el("span", "ask-mark");
      mark.setAttribute("aria-hidden", "true");
      mark.append(icon("check"));
      const words = el("span", "ask-words");
      words.append(el("span", "ask-label", o.label));
      if (o.description) words.append(el("span", "ask-desc", o.description));
      b.append(mark, words);
      b.onclick = () => { const k = box.__ask; askDrafts.set(key, askPick(k.card, askDrafts.get(key), qi, o.label)); askKeep(sid, k.card); askSync(box); };
      opts.append(b);
    }
    const other = uiInput({
      key: `ask-other-${qi}`, value: askDrafts.get(key).other[qi], placeholder: t("ask.otherPlaceholder"), label: t("ask.otherLabel", { header: q.header }),
      oninput: (v) => { askDrafts.set(key, askOther(card, askDrafts.get(key), qi, v)); askKeep(sid, card); askSync(box, qi); },
    });
    other.classList.add("ask-other");
    const inp = other.querySelector("input");
    inp.maxLength = window.PiaynLib.ASK_OTHER_MAX;
    inp.enterKeyHint = "done";
    inp.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) { e.preventDefault(); if (askReady(card, askDrafts.get(key))) void askSend(box, false); } });
    fs.append(opts, other);
    box.append(fs);
  });
  const acts = el("div", "ask-acts");
  const msg = el("p", "ask-msg");
  msg.setAttribute("role", "status");
  const decline = el("button", "btn btn-outline btn-sm ask-decline", t("ask.decline"));
  decline.type = "button";
  decline.onclick = () => void askSend(box, true);
  const send = el("button", "btn btn-primary btn-sm ask-send", t("ask.send"));
  send.type = "button";
  send.onclick = () => void askSend(box, false);
  acts.append(msg, decline, send);
  box.append(acts);
  askSync(box);
  return box;
}
/** Keep a card's draft in this browser (Stage 4.9p): what the person picked and wrote, until it is sent. */
function askKeep(sid, card) { askStoreWrite(store(), sid, card, askDrafts.get(askKey(sid, card.id)), Date.now()); }
/** A card's buttons and words from its draft (`typed`: the question whose words are being typed: its input is left). */
function askSync(box, typed) {
  const { sid, card } = box.__ask, key = askKey(sid, card.id), d = askDrafts.get(key) || askDraft(card);
  const sending = askSending.has(key), sent = askSent.has(key);
  for (const fs of box.querySelectorAll(".ask-q")) {
    const qi = Number(fs.dataset.q);
    for (const b of fs.querySelectorAll(".ask-opt")) {
      const on = (d.picked[qi] || []).includes(b.dataset.label);
      b.setAttribute("aria-pressed", String(on));
      b.disabled = sending || sent;
    }
    const inp = fs.querySelector(".ask-other input");
    if (inp) { if (qi !== typed && inp.value !== d.other[qi]) inp.value = d.other[qi]; inp.disabled = sending || sent; }
  }
  box.dataset.state = sent ? "sent" : sending ? "sending" : "";
  const send = box.querySelector(".ask-send"), decline = box.querySelector(".ask-decline"), msg = box.querySelector(".ask-msg");
  send.disabled = sending || sent || !askReady(card, d);
  decline.disabled = sending || sent;
  const m = sent ? t("ask.sent") : sending ? t("ask.sending") : "";
  if (msg.textContent !== m) msg.textContent = m;
}
/** Send the card's answer (or decline it); the card leaves with the next state. */
async function askSend(box, decline) {
  const { sid, card } = box.__ask, key = askKey(sid, card.id);
  if (askSending.has(key) || askSent.has(key)) return;
  const d = askDrafts.get(key);
  if (!decline && !askReady(card, d)) return;
  askSending.add(key);
  askSync(box);
  try {
    await api(`/api/sessions/${encodeURIComponent(sid)}/ask`, { method: "POST", body: JSON.stringify(decline ? { id: card.id, decline: true } : { id: card.id, answers: askAnswers(card, d) }) });
    askSent.add(key);
    askStoreDrop(store(), sid, card.id);
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code)) notice(() => window.PiaynLib.requestErrorText(err.code, err.message, err.params), "info");
  } finally {
    askSending.delete(key);
    if (box.isConnected) askSync(box);
  }
}
/** The call's own card: waiting, then the answers (or declined); the questions' JSON is not shown (css). */
function askCallCard(n, item, body) {
  if (item.name !== "ask") return;
  const a = item.ask;
  const sig = `${I18N.locale()}\u0000${item.status}\u0000${JSON.stringify(a || null)}`;
  let box = body.querySelector(":scope > .ask-call");
  if (box && box.__sig === sig) return;
  if (!box) { box = el("div", "ask-call"); body.prepend(box); }
  box.__sig = sig;
  const parts = [];
  if (a && Array.isArray(a.answers)) {
    const dl = el("dl", "ask-answers");
    for (const x of a.answers) dl.append(el("dt", "ask-chip", x.header), el("dd", "", x.answer));
    parts.push(dl);
    box.dataset.state = "answered";
  } else if (a && a.declined) {
    parts.push(el("p", "ask-call-line", t(a.declined === "chat" ? "ask.inChat" : "ask.declined")));
    box.dataset.state = "declined";
  } else if (item.status === "running" || item.status === "pending") {
    parts.push(el("p", "ask-call-line", t("ask.waiting")));
    box.dataset.state = "waiting";
  } else box.dataset.state = "";
  box.replaceChildren(...parts);
}
App.on("toolCard", askCallCard, 47);
