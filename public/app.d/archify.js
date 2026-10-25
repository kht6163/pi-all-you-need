"use strict";
// ---- the archify tool's card (Stage 3.8q, D157; src/archify-tool.ts) ----------------------------------------------
// A finalize call's card opens with its outcome: the diagram ready (or which check did not pass), each gate's result,
// and Preview, which opens the delivered HTML in the file viewer (its sandboxed preview, Stage 3.8o). From
// item.archify ({status, type, artifact?, gates, diagnostics}: agent.ts, archifyCall); built again only when it changes.
const ARC_GATES = ["validate", "deliver", "check", "browser-check"];
function arcCallCard(n, item, body) {
  if (item.name !== "archify" || !item.archify) return;
  const a = item.archify;
  const sig = `${I18N.locale()}\u0000${JSON.stringify(a)}`;
  let box = body.querySelector(":scope > .arc-call");
  if (box && box.__sig === sig) return;
  if (!box) { box = el("div", "arc-call"); body.prepend(box); }
  box.__sig = sig;
  const ok = a.status === "pass";
  box.dataset.state = ok ? "pass" : "fail";
  const failed = ARC_GATES.find((g) => a.gates[g] && a.gates[g] !== "pass" && a.gates[g] !== "skipped");
  const head = el("p", "arc-status", ok ? t("archify.card.ready", { type: a.type }) : failed ? t("archify.card.failed", { gate: failed }) : t("archify.card.notDone", { status: a.status }));
  const gates = el("ul", "arc-gates");
  gates.setAttribute("aria-label", t("archify.card.gates"));
  for (const g of ARC_GATES) {
    const v = a.gates[g];
    if (!v) continue;
    const li = el("li", "arc-gate", g);
    li.dataset.result = v === "pass" ? "pass" : v === "skipped" ? "skipped" : "fail";
    li.title = v;
    gates.append(li);
  }
  const parts = [head, gates];
  if (a.gates["browser-check"] === "skipped") parts.push(el("p", "arc-note", t("archify.card.noBrowser")));
  if (a.artifact) {
    const b = el("button", "btn btn-sm btn-primary arc-preview", t("archify.card.preview"));
    b.type = "button";
    b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openFileViewer(a.artifact); };
    parts.push(b);
  }
  box.replaceChildren(...parts);
}
App.on("toolCard", arcCallCard, 48);
