"use strict";
// ---- workflows (Stage 5.2k, D276; src/workflows.ts, src/features/workflows.ts) ----
// A run's card in the parent's chat (item "workflow", made at its start): the head "Workflow <name> · status · wave 2/4 ·
// 3/8 done, 2 running, 1 failed", then its nodes in order (at work first; at most WF_ROWS, every one at work beyond;
// "+N more" shows the rest; an ended run folds to its failed rows), each with its state's symbol and word, its line (a
// working node's is the subagents' progress line), its retry mark, Open and, failed, Retry. Under it Retry failed and
// Cancel run (a confirmation). Times tick each second while a live run's card shows (text only). The guide call's tool
// card says "Read the workflow guide" (toolCard 63). Hooks: state 183, sessionOpen 173, sessionClose 183, relocalize 253.
let wfRunsNow = []; // the open session's runs (state.workflows)
let wfProg = {}; // its linked sessions' progress (state.linkedProgress)
const wfWhole = new Set(); // runs shown whole ("+N more" pressed)
const wfAsking = new Set(); // "<run>" or "<run>/<node>": a person's retry or cancel on its way
let wfTicker = 0;

function wfFillCard(n, item) {
  n.className = "wf-card";
  n.dataset.run = String(item.run);
  n.__wfItem = item;
  wfSyncCard(n);
}
App.itemType("workflow", { fill: wfFillCard });

/** A visually hidden word (a symbol's meaning for screen readers). */
function wfHidden(text) { return el("span", "wf-sr", text); }
function wfTime(part) {
  const s = el("span", `wf-line-${part.kind}`, part.text);
  if (part.since) { s.dataset.since = String(part.since); if (part.wrap) s.dataset.wrap = part.wrap; }
  if (part.kind === "now" || part.kind === "why") s.title = part.text;
  return s;
}
function wfNodeRow(run, node) {
  const L = window.PiaynLib;
  const li = el("li", "wf-node");
  li.dataset.state = node.state;
  li.dataset.node = node.id;
  const sym = el("span", "wf-sym", L.WF_SYMBOL[node.state] || "·");
  sym.setAttribute("aria-hidden", "true");
  li.append(sym, wfHidden(t(`wf.state.${node.state}`)), el("span", "wf-id", node.id));
  const line = el("span", "wf-line");
  for (const p of L.wfNodeLine(node, run, Date.now(), node.sessionId ? wfProg[node.sessionId] || null : null)) line.append(wfTime(p));
  li.append(line);
  const mark = L.wfAttempt(node);
  if (mark) { const m = el("span", "chip wf-attempt", mark); m.title = t("wf.attemptTitle", { n: node.attempt }); li.append(m); }
  if (node.toolset === "read-only") li.append(saReadOnlyChip());
  if (node.sessionId) {
    const a = el("a", "wf-open", t("sa.open"));
    a.href = `#${node.sessionId}`;
    // (Stage 5.8u, D320) a plain click previews the node's session over the page (app.d/peek.js); a new tab: its href
    a.dataset.peek = node.sessionId;
    a.dataset.peekName = `${run.name || run.id} · ${node.id}`;
    a.dataset.peekKind = "workflow";
    a.title = t("wf.openTitle", { node: node.id });
    li.append(a);
  }
  if (node.retryable && (node.state === "failed" || node.state === "stopped")) {
    const b = el("button", "chip-btn wf-retry", t("wf.retry"));
    b.type = "button";
    b.disabled = wfAsking.has(run.id) || wfAsking.has(`${run.id}/${node.id}`);
    b.onclick = () => wfAsk(run, "retry", [node.id]);
    li.append(b);
  }
  return li;
}
function wfSyncCard(n) {
  const L = window.PiaynLib;
  const id = n.dataset.run;
  const run = wfRunsNow.find((r) => r.id === id) || null;
  const item = n.__wfItem || {};
  const whole = wfWhole.has(id);
  const asking = [...wfAsking].filter((k) => k === id || k.startsWith(`${id}/`));
  const prog = run ? run.nodes.filter((x) => x.state === "running" && x.sessionId).map((x) => wfProg[x.sessionId] || null) : [];
  const sig = I18N.locale() + JSON.stringify([run, item.name || "", whole, asking, prog]);
  if (n.__wfSig === sig) return;
  n.__wfSig = sig;
  const f = saFocusIn(n);
  const name = run && run.name ? run.name : item.name || "";
  if (run) n.dataset.status = run.status; else delete n.dataset.status;
  const head = el("div", "wf-head");
  head.append(icon("activity"), el("span", "wf-title", name ? t("wf.card", { name }) : t("wf.cardRun", { run: id })));
  if (run) {
    const b = el("span", "badge wf-badge", t(`wf.status.${run.status}`));
    b.dataset.status = run.status;
    head.append(b, el("span", "wf-sum", L.wfHead(run)));
  }
  const kids = [head];
  if (run) {
    const ended = L.wfEnded(run);
    let rows, more;
    if (ended && !whole) { rows = L.wfOrder(run.nodes).filter((x) => x.state === "failed" || x.state === "stopped"); more = run.nodes.length - rows.length; }
    else ({ rows, more } = L.wfRows(run, whole));
    if (rows.length) { const ul = el("ul", "wf-nodes"); for (const x of rows) ul.append(wfNodeRow(run, x)); kids.push(ul); }
    const foot = el("div", "wf-foot");
    if (more || whole) {
      const b = el("button", "chip-btn wf-more", whole ? t("wf.less") : t(ended ? "wf.showAll" : "wf.more", { count: more }));
      b.type = "button";
      b.setAttribute("aria-expanded", String(whole));
      b.onclick = () => { if (wfWhole.has(id)) wfWhole.delete(id); else wfWhole.add(id); wfSyncCards(); };
      foot.append(b);
    }
    if (run.nodes.some((x) => x.retryable && x.state !== "skipped")) {
      const b = el("button", "chip-btn wf-retry-all", t("wf.retryFailed"));
      b.type = "button";
      b.disabled = asking.length > 0;
      b.onclick = () => wfAsk(run, "retry");
      foot.append(b);
    }
    if (!ended) {
      const b = el("button", "chip-btn wf-cancel", t("wf.cancel"));
      b.type = "button";
      b.disabled = asking.length > 0;
      b.onclick = () => wfCancel(run);
      foot.append(b);
    }
    if (foot.childNodes.length) kids.push(foot);
  }
  n.replaceChildren(...kids);
  saFocusBack(n, f);
}
function wfSyncCards() {
  for (const n of $("col").querySelectorAll(".wf-card")) wfSyncCard(n);
  wfTick();
}
/** The cards' times, each second while a live run's card shows one (text only, no redraw). */
function wfTick() {
  const times = $("col").querySelectorAll(".wf-card .wf-line [data-since]");
  for (const s of times) {
    const v = window.PiaynLib.fmtElapsed(Math.max(0, Date.now() - Number(s.dataset.since)));
    const txt = s.dataset.wrap ? t(s.dataset.wrap, { time: v }) : v;
    if (s.textContent !== txt) s.textContent = txt;
  }
  if (times.length && !wfTicker) wfTicker = App.tick(wfTick);
  else if (!times.length && wfTicker) { wfTicker(); wfTicker = 0; }
}
/** A person's retry (some nodes, or every failed one) or cancel (the whole run). */
async function wfAsk(run, verb, nodes) {
  const key = nodes && nodes.length === 1 ? `${run.id}/${nodes[0]}` : run.id;
  const sid = current;
  wfAsking.add(key);
  wfSyncCards();
  try { await api(`/api/sessions/${sid}/workflows/${run.id}/${verb}`, { method: "POST", body: JSON.stringify(nodes ? { nodes } : {}) }); }
  catch (err) { if (current === sid) notice(() => t(verb === "retry" ? "wf.retryFailedMsg" : "wf.cancelFailedMsg", { error: requestErrorText(err.code || "", err.message, err.params) })); }
  finally { wfAsking.delete(key); if (current === sid) wfSyncCards(); }
}
async function wfCancel(run) {
  const name = run.name || run.id;
  const working = run.nodes.filter((x) => x.state === "running" || x.state === "held").length;
  const yes = await confirmDanger({ title: () => t("wf.cancelTitle", { name }), body: () => [["", t("wf.cancelBody", { count: working })]], ok: () => t("wf.cancelOk"), cancel: () => t("wf.keep") });
  if (yes) await wfAsk(run, "cancel");
}
function wfState(state) {
  wfRunsNow = current ? window.PiaynLib.workflowRuns(state) : [];
  wfProg = current ? window.PiaynLib.linkedProgressOf(state) : {};
  wfSyncCards();
}
/** The guide call's tool card (item.workflow.op "guide"): a line that says what it is, its text folded under it. */
function wfToolCard(n, item, body) {
  if (item.name !== "subagent" || !item.workflow || item.workflow.op !== "guide") return;
  n.dataset.wfGuide = "1";
  const target = n.querySelector("summary .target");
  if (target && target.textContent !== t("wf.guideCard")) target.textContent = t("wf.guideCard");
  const args = body.querySelector(":scope > .args");
  if (args) args.hidden = true;
}
/**
 * (Stage 5.2l) The subagents list's workflow groups: each run of the open session with a node among `children`: its
 * head ("Workflow auth · wave 2/4 · 3/8 done, …") and its nodes' session ids, in the run's order.
 */
function wfListGroups(children) {
  const L = window.PiaynLib, have = new Set((children || []).map((c) => c.id)), out = [];
  for (const run of wfRunsNow) {
    const ids = run.nodes.map((x) => x.sessionId).filter((id) => id && have.has(id));
    if (ids.length) out.push({ head: `${run.name ? t("wf.card", { name: run.name }) : t("wf.cardRun", { run: run.id })} · ${L.wfHead(run)}`, ids });
  }
  return out;
}
App.on("toolCard", wfToolCard, 63);
App.on("state", wfState, 183);
App.on("sessionOpen", () => { wfRunsNow = []; wfProg = {}; wfWhole.clear(); wfAsking.clear(); if (wfTicker) { wfTicker(); wfTicker = 0; } }, 173);
App.on("sessionClose", () => { wfRunsNow = []; wfProg = {}; wfWhole.clear(); wfAsking.clear(); if (wfTicker) { wfTicker(); wfTicker = 0; } }, 183);
App.on("relocalize", () => { for (const n of $("col").querySelectorAll(".wf-card")) n.__wfSig = ""; wfSyncCards(); }, 253);
