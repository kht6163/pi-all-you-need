"use strict";
// ---- PR watch's transcript card (Stage 3.3j; the rest of PR watch is React since Stage 8.3g: web/features/pr-watch)
// A watch's message to the agent is a folded card (item "pr-event"), drawn with the transcript (vanilla until wave
// 8.6). openPrWatch: the incoming sheet's button (web/features/incoming) opens the dialog through the bridge.
const { prWatchUrl } = window.PiaynLib;
/** The PR watch dialog for the open session (web/features/pr-watch). */
function openPrWatch() { bridgeCall("openPrWatch"); }

/** A watch's message to the agent: the PR, what was found (chips), the text it got folded under it, a link to the PR. */
function fillPrEvent(n, item) {
  n.className = "tool prw-card";
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const parts = [icon("git-pull-request", "ti"), el("span", "prw-card-title", t("prw.card", { number: item.number }))];
  const failed = Array.isArray(item.failed) ? item.failed.length : 0;
  const chip = (kind, text) => { const c = el("span", "chip prw-card-chip", text); c.dataset.kind = kind; return c; };
  if (failed) parts.push(chip("failed", t("prw.cardFailed", { count: failed })));
  if (item.conflict) parts.push(chip("conflict", t("prw.cardConflict")));
  if (item.remarks) parts.push(chip("remarks", t("prw.cardRemarks", { count: item.remarks })));
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const kids = [];
  const head = el("div", "prw-card-head");
  const when = timeNode(item.at);
  if (when) head.append(when);
  const url = prWatchUrl(item.url);
  if (url) {
    const a = el("a", "prw-card-link", t("prw.openPr"));
    a.href = url;
    a.target = "_blank";
    a.rel = "noopener noreferrer";
    head.append(a);
  }
  if (head.childNodes.length) kids.push(head);
  if (failed) kids.push(el("p", "prw-card-failed", item.failed.join(", ")));
  if (item.more) kids.push(el("p", "prw-card-more", t("prw.cardMore", { count: item.more })));
  kids.push(el("pre", "term prw-card-text", item.text || ""));
  if (item.clipped) kids.push(el("p", "prw-cut", t("prw.cardCut")));
  body.replaceChildren(...kids);
}
App.itemType("pr-event", { make: makeFoldCard, fill: fillPrEvent });
