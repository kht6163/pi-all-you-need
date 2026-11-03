"use strict";
// ---- a run that ended without an answer (Stage 4.7l, D224; pi-durable 1.5 pi.live.runFailure; after pi-pocket (MIT)
// #248 223a03d8 / e55e001d / b704f214): the idle session's transcript ends with one line saying why (item type
// "run-failure" from agent.ts runFailureItem: reason, detail?, continuable?; the detail is the server's masked text,
// shown as text only), and, for a reason that can go on (a model error, no model, crashes, the turn limit), Continue:
// POST /api/sessions/<id>/continue, the run again on the context as it is, without a message (one requestId per press,
// so a repeat finds the first). The line goes once the next run starts (the server leaves it out of a busy state). The
// session list's mark is app.d/priority.js's (the row's `failed`).
let rfBusy = "";
function fillRunFailure(n, item) {
  n.className = "note run-failure";
  const key = `runfail.${item.reason}`;
  const text = el("span", "rf-text", I18N.has(key) ? t(key) : String(item.text || ""));
  const kids = [icon("triangle-alert"), text];
  if (typeof item.detail === "string" && item.detail) kids.push(el("span", "rf-detail", item.detail));
  if (item.continuable) {
    const b = el("button", "btn btn-outline btn-sm rf-continue");
    b.type = "button";
    b.title = t("runfail.continueHint");
    b.append(icon("rotate-ccw"), el("span", "", t("runfail.continue")));
    b.disabled = rfBusy === current;
    b.onclick = () => void runContinue();
    kids.push(b);
  }
  n.replaceChildren(...kids);
}
App.itemType("run-failure", { fill: fillRunFailure });
/** Continue the open session's failed run. */
async function runContinue() {
  const id = current;
  if (!id || rfBusy === id) return;
  rfBusy = id;
  for (const b of $("col").querySelectorAll(".rf-continue")) b.disabled = true;
  try {
    await api(`/api/sessions/${encodeURIComponent(id)}/continue`, { method: "POST", body: JSON.stringify({ requestId: `continue:${uuid()}` }) });
  } catch (err) {
    if (!(err.message === "unauthorized" && !err.code) && current === id) notice(() => t("runfail.failed", { error: requestErrorText(err.code, err.message, err.params) }));
  } finally {
    if (rfBusy === id) rfBusy = "";
    for (const b of $("col").querySelectorAll(".rf-continue")) b.disabled = false;
  }
}
