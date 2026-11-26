"use strict";
// ---- what a Stop held (Stage 5.0d, D263; src/queue-hold.ts, src/features/held.ts, lib.d/held.js) -------------------
// A person's Stop holds the queued messages instead of dropping them (state.held). The queue bar's held group (Stage
// 5.6g, D263 supplement: its first row, above the steer / queue toggle's) says how many wait, with View (the list, each
// message's start, who it is from and its mode) and Send all; in the list each one has Send, Edit (a person's own words:
// back into the composer, putInComposer) and × (cancel sending it: the queued message's word, queue.withdraw). Sending
// goes in their order, each as it was queued (its mode and its author). Server and model text go in as text only.
const { heldItems } = window.PiaynLib;
let heldNow = [], heldOpen = false, heldBusy = false;
/** The group (made once, the first child of #queue-bar: the bar shows while one of its rows does, app.css). */
function heldGroup() {
  let bar = $("held-group");
  if (bar) return bar;
  bar = el("div", "held-group");
  bar.id = "held-group";
  bar.hidden = true;
  bar.setAttribute("role", "region");
  const head = el("div", "held-head");
  const count = el("span", "held-count");
  count.id = "held-count";
  const view = el("button", "link-btn held-view");
  view.type = "button";
  view.id = "held-view";
  view.setAttribute("aria-controls", "held-list");
  view.onclick = () => { heldOpen = !heldOpen; heldPaint(); };
  const all = el("button", "link-btn held-send-all");
  all.type = "button";
  all.id = "held-send-all";
  all.onclick = () => heldAct("send");
  head.append(count, view, all);
  const list = el("ul", "held-list");
  list.id = "held-list";
  list.hidden = true;
  bar.append(head, list);
  $("queue-bar").prepend(bar);
  return bar;
}
/** The open session's state: its held messages kept and drawn. */
function heldState(state) {
  heldNow = heldItems(state && state.held);
  if (!heldNow.length) heldOpen = false;
  heldPaint();
}
App.on("state", heldState, 161);
App.on("sessionOpen", () => { heldNow = []; heldOpen = false; heldPaint(); }, 141);
App.on("sessionClose", () => { heldNow = []; heldOpen = false; heldPaint(); }, 171);
App.on("relocalize", () => heldPaint(), 301);
/** Draws the group and, while open, its list (a focused button keeps its focus across a redraw). */
function heldPaint() {
  const bar = heldGroup();
  bar.hidden = !current || !heldNow.length;
  bar.setAttribute("aria-label", t("held.region"));
  $("held-count").textContent = t("held.count", { count: heldNow.length });
  const view = $("held-view");
  view.textContent = t(heldOpen ? "held.hide" : "held.view");
  view.setAttribute("aria-expanded", String(heldOpen));
  const all = $("held-send-all");
  all.textContent = t("held.sendAll");
  all.title = t("held.sendAllTitle");
  all.setAttribute("aria-disabled", String(heldBusy));
  const list = $("held-list");
  const keep = keepFocus(list, ["hkey", "hact"]);
  list.hidden = !heldOpen;
  list.replaceChildren(...(heldOpen ? heldNow.map(heldRow) : []));
  keep();
}
function heldRow(h) {
  const li = el("li", "held-item");
  li.dataset.key = h.key;
  const meta = el("span", "held-meta", `${t(`held.from.${h.from}`)} · ${t(h.mode === "steer" ? "held.mode.steer" : "held.mode.followUp")}`);
  const text = el("span", "held-text", h.text.replace(/\s+/g, " ").trim().slice(0, 300));
  text.title = h.text.slice(0, 2000);
  const acts = el("span", "held-acts");
  const mk = (act, label, title) => {
    const b = el("button", `link-btn held-${act}`, label);
    b.type = "button";
    b.dataset.hkey = h.key;
    b.dataset.hact = act;
    if (title) { b.title = title; b.setAttribute("aria-label", title); }
    if (heldBusy) b.setAttribute("aria-disabled", "true"); // (not disabled: a disabled button would drop the focus)
    b.onclick = () => heldAct(act, h.key);
    return b;
  };
  acts.append(mk("send", t("held.send"), t("held.sendTitle")));
  if (h.editable) acts.append(mk("edit", t("held.edit"), t("held.editTitle")));
  acts.append(mk("drop", "×", t("queue.withdraw"))); // (Stage 5.6g: the same word as a queued message's ×)
  li.append(meta, text, acts);
  return li;
}
/** Send all ("send", no key), or one message's send / edit / drop. A refusal says why; the state push redraws. */
async function heldAct(act, key) {
  if (heldBusy || !current) return;
  const sid = current;
  heldBusy = true;
  heldPaint();
  try {
    if (act === "drop") await api(`/api/sessions/${sid}/held/${key}`, { method: "DELETE" });
    else if (act === "edit") {
      const r = await api(`/api/sessions/${sid}/held/${key}`, { method: "POST", body: JSON.stringify({ mode: "edit" }) });
      putInComposer(sid, { text: r.text, attachments: r.attachments });
    } else if (key) await api(`/api/sessions/${sid}/held/${key}`, { method: "POST", body: JSON.stringify({ mode: "send" }) });
    else await api(`/api/sessions/${sid}/held`, { method: "POST", body: JSON.stringify({ action: "send" }) });
  } catch (err) {
    if (sid === current) notice(() => t("held.failed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    heldBusy = false;
    if (sid === current) heldPaint();
  }
}
