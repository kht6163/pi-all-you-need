"use strict";
// ---- the design tool's card (Stage 4.0e, D189; src/design/tool.ts) -------------------------------------------------
// A save's or check's card opens with its outcome, "v2 saved · check passed" (or what the check found), and Open in
// Design, which opens the canvas on that design (the canvas's App.design.open, Stage 4.0b: POST /design/open {design}
// marks the session as design mode's). From item.design ({action,
// design, name, version, added?, check?}: agent.ts, designCall); built again only when it changes. Every value is put
// in as text.
function dsgCallCard(n, item, body) {
  if (item.name !== "design" || !item.design) return;
  const d = item.design;
  const sig = `${I18N.locale()}\u0000${JSON.stringify(d)}`;
  let box = body.querySelector(":scope > .dsg-call");
  if (box && box.__sig === sig) return;
  if (!box) { box = el("div", "dsg-call"); body.prepend(box); }
  box.__sig = sig;
  const c = d.check;
  box.dataset.state = c ? c.status : "none";
  const what = d.action === "check" ? t("design.card.checked", { n: d.version })
    : d.added === false ? t("design.card.same", { n: d.version }) : t("design.card.saved", { n: d.version });
  const verdict = !c ? "" : c.status === "pass" ? t("design.card.pass") : c.status === "fail" ? t("design.card.fail") : t("design.card.skipped");
  const head = el("p", "dsg-status", verdict ? `${what} · ${verdict}` : what);
  const parts = [head, el("p", "dsg-name", d.name)];
  if (c && c.status === "fail") parts.push(el("p", "dsg-issues", t("design.card.issues", { errors: c.errors, blocked: c.blocked, overflow: c.overflow })));
  const b = el("button", "btn btn-sm btn-primary dsg-open", t("design.card.open"));
  b.type = "button";
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); dsgOpen(d.design, d.version); };
  parts.push(b);
  box.replaceChildren(...parts);
}
/** Open in Design: the canvas on that design and version (App.design.open, app.d/design.js; it marks the session too). */
function dsgOpen(design, version) {
  if (current) App.design.open({ design, version });
}
App.on("toolCard", dsgCallCard, 51);
