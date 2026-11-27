// ---- subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views): the parent's view of its children.
// A spawn leaves a card in the parent's transcript (item type "subagent": the child's name, its live status from the
// state's `subagents`, what it was asked last, Open → its session), the children's reports come as one folded card
// (item "subagent-report"), the header's #sa-chip (built here, after #sched-chip) counts the open session's children and
// opens the list (an overlay: Esc, Back, the backdrop and Close close it), as do the session menu, the project header
// menu and the launcher. A child's own session shows a "subagent of <parent>" line under the header (#sa-parent, built
// after #forked) whose link opens the parent, and whose ⋯ opens the session menu (delete, archive, compact, ...), as a
// live child's card's ⋯ does in the parent, and a list row's ⋯ (Stage 3.3e). Those menus have no sidebar row
// (`rowless`): their Rename edits the open session's header title, or another session's sidebar row while it shows, and
// is hidden otherwise (a child is in no list, so its card offers none). Children are not in the session list (the server
// leaves them out), so the header takes a child's own title (its name) from the state, not its first message.
// Agent Teams (Stage 3.3g, D97): a lead's team members (state.team, lib.d/teams.js teamMembers: kind "team") are linked
// sessions too: their start cards (item "team-member", the same card with the users icon since Stage 3.4w), the pill
// (which counts both kinds), the list (one group per kind, the team's with its relay count and Continue) and the session menus' entries
// are this file's; a member's line under the header (its lead, the other members) is #sa-parent's. This file alone draws
// #sa-chip, #sa-list and #sa-parent; public/app.d/teams.js draws the team's own parts (message cards, the relay bar).
// Stage 3.4s: a child on another model than the open session's (state subagents[].model) shows it as a chip (.sa-model)
// on its card and its list row. Stage 3.4v: a read-only child (subagents[].toolset, subagentOf.toolset) shows a
// "read-only" chip (.sa-ro) on its card, its list row and its own #sa-parent line.
// Stage 5.2c (D273; idea from oh-my-openagent's status line): a working card's progress line (.sa-progress: "turn 4 (12
// tools) · what it does now · 3m 05s", state.linkedProgress; the time ticks each second, text only), a group of cards
// one after another (a turn's spawns) heads its first card with its counts (.sa-run-head: "1 working · 2 done"), and a
// group of more than 5 folds its finished cards behind "+K done" (those at work, waiting or failed never fold); the
// list says the same counts (#sa-counts). The same for a lead's members' cards.
// Stage 5.8s (D320): a card's Open previews the child's session over the page (app.d/peek.js: its conversation live, a
// box that messages it, Go to session); Ctrl/⌘+click or a new tab still opens it (the link's href).
const { subagentList, subagentStatusKey, subagentReportKey, subagentCounts, subagentParent, teamMembers, teamParent, teamStatusKey, linkedProgressOf, subagentProgressText, subagentGroupCounts, subagentGroupText, subagentRunFold, fmtElapsed: saElapsed } = window.PiaynLib;
let saChildren = []; // the open session's linked sessions: its children (state.subagents), then its team (kind "team")
let saProgress = {}; // their progress by session id (state.linkedProgress, Stage 5.2c)
const saUnfolded = new Set(); // the groups opened past their fold (their first card's session id), this tab
let saTicker = 0; // the 1 s tick of the working cards' times
/** Whether an item of the list is a team member's (else a subagent's). */
function saTeam(s) { return !!s && s.kind === "team"; }
/** The icon of a kind. */
function saIcon(team) { return team ? "users" : "sparkle"; } // (a team: users since Stage 3.4w, app.d/teams.js adds it to the sprite)
/** The list's (and its menu entries') name: subagents only, a team only, or both. */
function saTitleKey() {
  const team = saChildren.some(saTeam), sub = saChildren.some((s) => !saTeam(s));
  return team && sub ? "team.listLinked" : team ? "team.list" : "sa.list";
}
let saOpen = null; // { opener } while the list shows

function saBadge(status, team) {
  const b = el("span", "badge sa-badge", t(team ? teamStatusKey(status) : subagentStatusKey(status)));
  b.dataset.status = status;
  return b;
}
/**
 * A ⋯ that opens the session menu (public/app.js openMenu, its entries from the sessionMenu hook) for the session
 * `row()` names ({id, title}); a menu without a sidebar row (`rowless`, Stage 3.3e: its Rename knows where to edit).
 */
function saMoreButton(cls, row) {
  const b = el("button", `icon-btn ${cls}`);
  b.type = "button";
  b.setAttribute("aria-haspopup", "menu");
  b.setAttribute("aria-expanded", "false");
  b.append(icon("more"));
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); openMenu({ archived: false, rowless: true, ...row() }, b); };
  return b;
}
/**
 * A list row's ⋯ (Stage 3.3e): the session menu lives in #app, which the list's overlay makes inert, so the list
 * closes (quietly) and the menu opens at the header pill, which the focus goes back to when the menu closes.
 */
function saRowMore(s) {
  const b = saMoreButton("sa-row-more", () => ({ id: s.id, title: s.name }));
  b.dataset.sid = s.id;
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); closeSubagents(false); openMenu({ archived: false, rowless: true, id: s.id, title: s.name }, saChipNode()); };
  saLabelMore(b, s.name);
  return b;
}
function saLabelMore(b, title) {
  b.title = t("menu.label");
  b.setAttribute("aria-label", t("menu.rowLabel", { title }));
}
/**
 * A redraw by replaceChildren keeps the focus (Stage 5.0x): a node moved into the new children (a ⋯, the same node
 * every time) loses it to the body while it is detached, so a keyboard user's place was gone whenever a child's state
 * changed. saFocusIn notes the focused node inside `box` before the redraw starts (before a reused node is appended
 * anywhere); saFocusBack puts the focus back on it after, or on the new node of the same tag, first class and link (a
 * link drawn again), without scrolling.
 */
function saFocusIn(box) {
  const a = document.activeElement;
  if (!a || a === box || !box.contains(a)) return null;
  const cls = a.classList[0], href = a.getAttribute("href");
  return { node: a, sel: cls ? `${a.tagName.toLowerCase()}.${CSS.escape(cls)}${href ? `[href="${CSS.escape(href)}"]` : ""}` : "" };
}
function saFocusBack(box, f) {
  if (!f || (document.activeElement === f.node && f.node.isConnected)) return;
  const n = box.contains(f.node) ? f.node : f.sel ? box.querySelector(f.sel) : null;
  if (n && typeof n.focus === "function") n.focus({ preventScroll: true });
}
/**
 * A spawn's card (a team member's start: item "team-member", Stage 3.3g, the same card): built by fill, its status line
 * kept current by saSyncCards (the item itself never changes). A card whose session is not in this session's list (a
 * fork of the parent copies the cards, not the children nor the team) claims no status.
 */
function fillSubagentCard(n, item) {
  n.className = "sa-card";
  n.dataset.sid = String(item.sessionId);
  n.dataset.name = String(item.name);
  n.dataset.kind = item.type === "team-member" ? "team" : "subagent";
  n.__agent = item.agent || null; // (Stage 3.9l) the agent definition it came from (app.d/agent-defs.js agCardLines)
  saSyncCard(n);
}
App.itemType("subagent", { fill: fillSubagentCard });
App.itemType("team-member", { fill: fillSubagentCard });
/**
 * A child's model when it is not the open session's (Stage 3.4s: a spawn named one of the owner's allowed models, or a
 * person changed it): its name from the model list (its id until the list is loaded), "provider/modelId" in the title.
 */
function saModelChip(m) {
  const c = el("span", "chip sa-model", modelRefLabel(m, modelRows));
  c.title = t("sa.modelTitle", { model: `${m.provider}/${m.modelId}` });
  return c;
}
/**
 * A read-only child's chip (Stage 3.4v: spawned with toolset read-only; nobody lifts it): a lock and the word, which a
 * card on a narrow screen hides from sight (kept for screen readers; the title says it) so the child's name has room.
 */
function saReadOnlyChip() {
  const c = el("span", "chip sa-ro");
  c.append(icon("lock"), el("span", "sa-ro-text", t("sa.readOnly")));
  c.title = t("sa.readOnlyTitle");
  return c;
}
function saSyncCard(n) {
  const team = n.dataset.kind === "team";
  const s = saChildren.find((x) => x.id === n.dataset.sid && saTeam(x) === team);
  const status = s ? s.status : "";
  const model = s && s.model && status !== "deleted" ? s.model : null;
  const ro = !!s && s.toolset === "read-only" && status !== "deleted";
  // (Stage 5.2c) a working one's progress (its time is ticked apart, saTick); the head of the group it starts
  const prog = status === "working" ? saProgress[n.dataset.sid] || null : null;
  const run = n.__saRun || null;
  const sig = I18N.locale() + JSON.stringify([n.dataset.name, status, s ? s.asked || "" : "", s ? s.error || "" : "", model ? [model.provider, model.modelId, modelRefLabel(model, modelRows)] : "", ro, n.__agent || "", prog, run]);
  if (n.__saSig === sig) return;
  n.__saSig = sig;
  const f = saFocusIn(n); // (before the ⋯ moves into the new head, which takes its focus)
  if (status) n.dataset.status = status; else delete n.dataset.status;
  const head = el("div", "sa-head");
  const label = el("span", "sa-label", t(team ? "team.card" : "sa.card", { name: n.dataset.name }));
  head.append(icon(saIcon(team)), label);
  if (model) head.append(saModelChip(model));
  if (ro) head.append(saReadOnlyChip());
  if (status) head.append(saBadge(status, team));
  if (status !== "deleted") {
    // (Stage 5.8s, D320) its plain click previews the session over the page (app.d/peek.js); a new tab: the href
    const open = el("a", "sa-open", t("sa.open"));
    open.href = `#${n.dataset.sid}`;
    open.dataset.peek = n.dataset.sid;
    open.dataset.peekName = n.dataset.name;
    open.dataset.peekKind = team ? "team" : "subagent";
    open.title = t("peek.openTitle");
    head.append(open);
  }
  // the child's session menu (delete frees its place): the same node every time, so an open menu keeps its button
  if (s && status !== "deleted") {
    const more = n.__saMore || (n.__saMore = saMoreButton("sa-more", () => ({ id: n.dataset.sid, title: n.dataset.name })));
    saLabelMore(more, n.dataset.name);
    head.append(more);
  }
  const kids = [...(run ? [saRunHead(run)] : []), head, ...agCardLines(n.__agent)];
  if (prog) kids.push(saProgressLine(prog));
  if (s && s.asked) kids.push(el("p", "sa-asked", t("sa.asked", { text: s.asked })));
  if (s && s.status === "failed" && s.error) kids.push(el("p", "sa-error", s.error));
  n.replaceChildren(...kids);
  saFocusBack(n, f);
}
/** (Stage 3.9l, D174; app.d/agent-defs.js) a card's line for the agent definition it came from: which, where, who called; what the call replaced. */
function agCardLines(a) {
  if (!a || typeof a.name !== "string") return [];
  const line = el("div", "ag-def");
  line.append(icon("file"), el("span", "", t(a.by === "person" ? "agents.card.byPerson" : "agents.card.def", { name: a.name, scope: t(a.scope === "global" ? "agents.scope.global" : "agents.scope.project") })));
  const out = [line];
  if (Array.isArray(a.over) && a.over.length) {
    const over = el("div", "ag-over");
    over.appendChild(el("span", "ag-over-t", t("agents.card.replaced")));
    for (const k of a.over) over.appendChild(el("span", "ag-chip ag-chip-over", t(`agents.over.${k}`)));
    out.push(over);
  }
  return out;
}
/**
 * (Stage 5.2c) A working card's progress line: "turn 4 (12 tools)", what it does now (cut with an ellipsis: the line
 * keeps its turn and time), and how long its run has gone (from its start, by this browser's clock; saTick moves it).
 */
function saProgressLine(p) {
  const line = el("div", "sa-progress");
  for (const part of subagentProgressText(p, Date.now())) {
    const s = el("span", `sa-progress-${part.kind}`, part.text);
    if (part.kind === "now") s.title = part.text;
    if (part.kind === "elapsed") s.dataset.since = String(p.since);
    line.append(s);
  }
  return line;
}
/** (Stage 5.2c) A group's head (in its first card): its counts, and its fold's button when it has one. */
function saRunHead(run) {
  const h = el("div", "sa-run-head");
  h.append(el("span", "sa-run-counts", run.text));
  if (run.fold) {
    const b = el("button", "chip-btn sa-run-fold", run.open ? t("sa.run.fold") : t("sa.run.more", { count: run.fold }));
    b.type = "button";
    b.setAttribute("aria-expanded", String(run.open));
    b.onclick = () => { if (saUnfolded.has(run.key)) saUnfolded.delete(run.key); else saUnfolded.add(run.key); saSyncCards(); };
    h.append(b);
  }
  return h;
}
/** The card's linked session (its status), or null. */
function saOf(n) { const team = n.dataset.kind === "team"; return saChildren.find((x) => x.id === n.dataset.sid && saTeam(x) === team) || null; }
/**
 * (Stage 5.2c) The cards one right after another (a turn's spawns): a group of two or more gets its counts in its first
 * card's head, and one longer than SUBAGENT_RUN_FOLD folds its finished cards (data-fold) until opened (saUnfolded).
 */
function saGroupCards(cards) {
  const groups = [];
  for (const n of cards) {
    const prev = n.previousElementSibling;
    if (prev && prev.classList.contains("sa-card") && groups.length && groups[groups.length - 1].at(-1) === prev) groups[groups.length - 1].push(n);
    else groups.push([n]);
  }
  for (const g of groups) {
    const items = g.map((n) => { const s = saOf(n); return { id: n.dataset.sid, status: s ? s.status : "" }; });
    const fold = new Set(subagentRunFold(items));
    const key = g[0].dataset.sid, open = saUnfolded.has(key);
    g.forEach((n, i) => {
      n.__saRun = g.length > 1 && i === 0 ? { key, text: subagentGroupText(subagentGroupCounts(items.filter((x) => x.status))), fold: fold.size, open } : null;
      if (fold.has(n.dataset.sid) && !open) n.dataset.fold = "1"; else delete n.dataset.fold;
    });
  }
}
function saSyncCards() {
  const cards = [...$("col").querySelectorAll(".sa-card")];
  saGroupCards(cards);
  for (const n of cards) saSyncCard(n);
  saTick();
}
/** (Stage 5.2c) The working cards' times, each second while one shows (text only, no redraw). */
function saTick() {
  const times = $("col").querySelectorAll(".sa-progress-elapsed");
  for (const s of times) { const txt = saElapsed(Date.now() - Number(s.dataset.since)); if (s.textContent !== txt) s.textContent = txt; }
  if (times.length && !saTicker) saTicker = App.tick(saTick);
  else if (!times.length && saTicker) { saTicker(); saTicker = 0; }
}

/** (Stage 5.8t) The Original toggle of a report or a team message: pressed, the text as the model got it. */
function saRawToggle(pressed, toggle) {
  const b = el("button", "chip-btn sa-raw", t("report.raw"));
  b.type = "button";
  b.title = t("report.rawTitle");
  b.setAttribute("aria-pressed", String(pressed));
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); toggle(); };
  return b;
}
/** (Stage 5.8t) One report of a batch (lib reportParts): its head, then its answer or its line. */
function saReportPart(p) {
  const box = el("section", "sa-part");
  box.dataset.kind = p.kind;
  box.dataset.status = p.status;
  const head = el("div", "sa-part-head");
  const who = el("span", "chip sa-report-who", p.kind === "workflow" ? t("wf.cardRun", { run: p.name }) : `${p.name} · ${t(subagentReportKey(p.status))}`);
  who.dataset.status = p.status;
  head.append(who);
  // a child's report: its session's preview (app.d/peek.js); a workflow's report names its run, the open session
  if (p.kind !== "workflow" && p.sessionId) {
    const a = el("a", "sa-open", t("sa.open"));
    a.href = `#${p.sessionId}`;
    a.dataset.peek = p.sessionId;
    a.dataset.peekName = p.name;
    a.dataset.peekKind = "subagent";
    a.title = t("peek.openTitle");
    head.append(a);
  }
  box.append(head);
  if (p.kind !== "answer") box.append(el("p", "sa-part-line", p.head));
  if (p.body) {
    const md = el("div", "md sa-part-md");
    box.append(md);
    fillMarkdown(md, p.body, current);
  }
  if (p.cut && p.kind === "answer") box.append(el("p", "sa-cut", t("report.answerCut")));
  return box;
}
/**
 * The parent's reports (one message): who reported what, the text folded under it. Stage 5.8t (D319): each report under
 * its own head (who, how; a child's Open previews its session), its answer as Markdown (every answer's renderer), a
 * one-line report (failed, stopped, stalled) and a workflow's head as they read, the rest of a workflow's report as
 * Markdown; Original shows the text as the model got it (the batch as it was, lib.d/report-view.js reportParts reads
 * it back; a text in another shape, from before Stage 5.3c, shows as it is).
 */
function fillSubagentReport(n, item) {
  n.className = "tool sa-report";
  n.__saItem = item;
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const list = Array.isArray(item.reports) ? item.reports : [];
  const parts = [icon("sparkle", "ti"), el("span", "sa-report-title", t("sa.report", { count: list.length || 1 }))];
  for (const r of list) {
    const c = el("span", "chip sa-report-who", `${r.name} · ${t(subagentReportKey(r.status))}`);
    c.dataset.status = r.status;
    parts.push(c);
  }
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const kids = [];
  const when = timeNode(item.at);
  if (when) kids.push(when);
  const reps = window.PiaynLib.reportParts(item.text || "", list, item.clipped === true);
  const raw = !reps || n.__saRaw === true;
  if (reps) kids.push(saRawToggle(raw, () => { n.__saRaw = !raw; fillSubagentReport(n, n.__saItem); n.querySelector(".sa-raw").focus(); }));
  if (raw) kids.push(el("pre", "term sa-report-text", item.text || ""));
  else for (const p of reps) kids.push(saReportPart(p));
  if (item.clipped) kids.push(el("p", "sa-cut", t("sa.reportCut")));
  body.replaceChildren(...kids);
}
App.itemType("subagent-report", { make: makeFoldCard, fill: fillSubagentReport });

/**
 * The parent agent's message in a child's own session (Stage 4.7n, D226; after pi-pocket (MIT) 10303069; item
 * "subagent-message"): the parent's card, not a user bubble as if the person had typed it: from the parent session (a
 * link to it), its time, the message as Markdown. The look is a team message's (css.d/teams.css .tm-msg).
 */
function fillSubagentMessage(n, item) {
  n.className = "tm-msg sa-msg";
  n.dataset.from = "subagent";
  const sig = I18N.locale() + JSON.stringify([item.fromId, item.clipped === true, item.at]);
  if (n.__smSig !== sig) {
    n.__smSig = sig;
    const head = el("div", "tm-head");
    head.append(icon("sparkle"));
    if (item.fromId) {
      const a = el("a", "tm-from", t("sa.fromParent"));
      a.href = `#${item.fromId}`;
      a.title = t("sa.fromParentTitle");
      head.append(a);
    } else head.append(el("span", "tm-from", t("sa.fromParent")));
    const when = timeNode(item.at);
    if (when) head.append(when);
    n.replaceChildren(head, el("div", "md tm-body"));
    if (item.clipped) n.append(el("p", "tm-cut", t("sa.msgCut")));
  }
  fillMarkdown(n.querySelector(".tm-body"), item.text || "", current);
}
App.itemType("subagent-message", { fill: fillSubagentMessage });

// the header pill: how many children the open session has, how many work
function saChipNode() {
  let b = $("sa-chip");
  if (b) return b;
  b = el("button", "pill sa-chip");
  b.id = "sa-chip";
  b.type = "button";
  b.hidden = true;
  b.setAttribute("aria-haspopup", "dialog");
  b.append(icon("sparkle"), el("span", "sa-chip-text"));
  b.onclick = () => openSubagents();
  $("sched-chip").after(b);
  return b;
}
function saSyncChip() {
  const n = current ? subagentCounts(saChildren) : null, b = saChipNode();
  b.hidden = !n;
  if (!n) return;
  // (Stage 3.3g: a team's members count too; the words and the icon say which kinds)
  const key = saTitleKey(), team = key !== "sa.list";
  const txt = n.working ? t("sa.chipWorking", { working: n.working, count: n.count }) : t(key === "sa.list" ? "sa.chip" : key === "team.list" ? "team.chip" : "team.chipLinked", { count: n.count });
  if (b.lastChild.textContent !== txt) b.lastChild.textContent = txt;
  const use = b.firstChild && b.firstChild.firstChild;
  if (use && use.getAttribute("href") !== `#i-${saIcon(team)}`) use.setAttribute("href", `#i-${saIcon(team)}`);
  const title = t(team ? "team.chipTitle" : "sa.chipTitle");
  b.title = title;
  b.setAttribute("aria-label", `${title}: ${txt}`);
}

// a child's line under the header: whose subagent it is, a link to it
function saParentNode() {
  let box = $("sa-parent");
  if (box) return box;
  box = el("div", "col forked sa-parent");
  box.id = "sa-parent";
  box.hidden = true;
  $("forked").after(box);
  return box;
}
let saOwn = ""; // the child's own title the header took last ("<id>\n<title>"): a cached state never undoes a rename
/**
 * The parent line's link (a subagent's parent, a member's lead) goes up, not forward (Stage 4.9f, D249; after pi-pocket
 * (MIT) #302 9e8f80f9): a pushed #<parent> left main → child → main in history, and Back from the parent opened the
 * child again. When the entry under this one is the parent's (the child was opened from it: its card, the list, a
 * link), Back to it; reached another way (the sidebar, a reload's address, a notification), the parent takes the
 * child's entry (location.replace). The entry under is read from the Navigation API (no such API, or a layer open over
 * the route: replace). A click with a modifier (a new tab or window) is the browser's.
 */
function saGoUp(e, id) {
  if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
  e.preventDefault();
  const want = `#${id}`;
  let under = null;
  try {
    const nav = window.navigation, cur = nav && nav.currentEntry;
    if (cur && cur.index > 0 && backStack.size() === 0 && backStack.idle()) under = nav.entries()[cur.index - 1].url;
  } catch {}
  if (under === location.href.split("#")[0] + want) history.back(); // (hashchange opens it, as the browser's Back)
  else location.replace(want);
}
function saSyncParent(state) {
  // a subagent's parent, or a team member's lead (Stage 3.3g: kind "team", with the other members)
  const p = current ? subagentParent(state) || teamParent(state) : null, box = saParentNode();
  if (!p) { saOwn = ""; if (!box.hidden) { box.hidden = true; box.replaceChildren(); box.__sig = ""; } return; }
  const sig = I18N.locale() + JSON.stringify(p);
  if (box.__sig === sig && !box.hidden) return;
  box.__sig = sig;
  const f = saFocusIn(box); // (before the ⋯ moves into the new line, which takes its focus)
  // its header: its own title (children are in no list, so it would show its first message)
  const own = `${current}\n${p.ownTitle}`;
  if (p.ownTitle && saOwn !== own && !knownSessions().some((s) => s.id === current)) {
    saOwn = own;
    extraTitle[current] = rawTitle(p.ownTitle);
    syncHeader();
  }
  const team = saTeam(p);
  const line = el("div", "forked-line sa-parent-line");
  if (team) line.dataset.kind = "team";
  line.append(icon(team ? "users" : "corner-left-up"));
  if (p.gone) line.append(el("span", "", t(team ? "team.parentGone" : "sa.parentGone", { name: p.name })));
  else {
    const a = el("a", "forked-link sa-parent-link", t(team ? "team.parent" : "sa.parent", { name: p.name, title: p.title ? sessionTitle(p.title) : `#${p.sessionId}` }));
    a.href = `#${p.sessionId}`;
    a.addEventListener("click", (e) => saGoUp(e, p.sessionId));
    line.append(a);
  }
  if (p.toolset === "read-only") line.append(saReadOnlyChip()); // (a read-only subagent, Stage 3.4v)
  if (p.workflow) line.append(el("span", "chip wf-parent", t("wf.parentNode", { run: p.workflow.run, node: p.workflow.node }))); // (Stage 5.2l: a workflow node)
  // a member's other members (at most 3, then "+N"), each a link to its session
  if (team && p.peers.length) {
    const peers = el("span", "tm-peers");
    peers.setAttribute("aria-label", t("team.peers"));
    for (const m of p.peers.slice(0, 3)) {
      const c = el("a", "chip tm-peer", m.name);
      c.href = `#${m.id}`;
      c.dataset.status = m.status;
      c.title = `${m.name} · ${t(teamStatusKey(m.status))}`;
      peers.append(c);
    }
    if (p.peers.length > 3) peers.append(el("span", "chip tm-peer-more", t("team.more", { count: p.peers.length - 3 })));
    line.append(peers);
  }
  // (the open child: its header's title, as the export names its file)
  const more = box.__saMore || (box.__saMore = saMoreButton("sa-parent-more", () => currentRow()));
  saLabelMore(more, $("title").textContent || p.name);
  line.append(more);
  box.replaceChildren(line);
  box.hidden = false;
  saFocusBack(box, f);
}

// the list: the open session's children, each a link to its session
function buildSubagents() {
  const { box, back, panel } = sheetFrame({ id: "sa-list", box: "launcher sa-list", panel: "ln-panel sa-panel", title: "sa-title", backdrop: "sa-backdrop" });
  const head = el("div", "bp-head sa-list-head");
  const title = el("h2", "cf-title bp-title");
  title.id = "sa-title";
  title.append(icon("sparkle"), el("span", "sa-title-text"));
  const close = el("button", "icon-btn bp-close");
  close.id = "sa-close";
  close.type = "button";
  close.append(icon("x"));
  head.append(title, close);
  // (Stage 5.2c) the counts: "3 working · 1 queued · 2 done"
  const counts = el("p", "sa-counts");
  counts.id = "sa-counts";
  counts.hidden = true;
  const list = el("ul", "ln-list sa-rows");
  list.id = "sa-rows";
  // (Stage 3.8i) every session's subagents: the board (public/app.d/subagents-board.js), from the pill's place
  const all = el("button", "chip-btn sa-board-link");
  all.id = "sa-board-link";
  all.type = "button";
  all.append(icon("sparkle"), el("span", "sa-board-text"));
  all.onclick = () => { closeSubagents(true); openBoard(); };
  panel.append(head, counts, list, all);
  document.body.append(box);
  back.onclick = () => closeSubagents(true);
  close.onclick = () => closeSubagents(true);
  box.addEventListener("keydown", (e) => {
    if (!saOpen || e.isComposing || e.keyCode === 229) return;
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); closeSubagents(true); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      const rows = [...list.querySelectorAll("a[href]")];
      if (!rows.length) return;
      e.preventDefault();
      const i = rows.indexOf(document.activeElement);
      rows[(i < 0 ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : i + (e.key === "ArrowDown" ? 1 : rows.length - 1)) % rows.length].focus();
    } else if (e.key === "Tab") trapTab(e, [...panel.querySelectorAll("button, a[href]")]); // the focus stays in the panel
  });
}
buildSubagents();
function labelSubagents() {
  document.querySelector("#sa-title .sa-title-text").textContent = t(saTitleKey());
  const use = document.querySelector("#sa-title .i use");
  if (use) use.setAttribute("href", `#i-${saIcon(saTitleKey() !== "sa.list")}`);
  $("sa-rows").setAttribute("aria-label", t(saTitleKey() === "sa.list" ? "sa.listLabel" : "team.listLabel"));
  $("sa-close").setAttribute("aria-label", t("sa.close"));
  $("sa-close").title = t("sa.close");
  document.querySelector("#sa-board-link .sa-board-text").textContent = t("sb.listLink");
}
labelSubagents();
function renderSubagents() {
  if (!saOpen) return;
  // only when what it shows changed (states stream while a session works): the focused row stays where it is
  const relay = saTeamRelay();
  const wfg = typeof wfListGroups === "function" ? wfListGroups(saChildren) : []; // (Stage 5.2l: a workflow's nodes, grouped by run; app.d/workflows.js)
  const sig = I18N.locale() + JSON.stringify([saChildren, relay, wfg.map((g) => [g.head, g.ids])]);
  if (saOpen.sig === sig) return;
  saOpen.sig = sig;
  labelSubagents();
  const fa = document.activeElement && $("sa-rows").contains(document.activeElement) ? document.activeElement : null;
  const focused = !fa ? null : fa.getAttribute("href") ? `a[href="${CSS.escape(fa.getAttribute("href"))}"]` : fa.dataset.sid ? `.sa-row-more[data-sid="${CSS.escape(fa.dataset.sid)}"]` : fa.classList.contains("tm-resume") ? ".tm-resume" : null;
  const row = (s) => {
    const team = saTeam(s);
    const li = el("li", "sa-row");
    li.dataset.status = s.status;
    if (team) li.dataset.kind = "team";
    const body = el("span", "ln-text");
    body.append(el("span", "ln-label", s.name));
    const detail = s.status === "failed" && s.error ? s.error : s.asked || "";
    if (detail) body.append(el("span", "ln-detail", detail));
    if (s.status === "deleted") li.append(icon(saIcon(team)), body, saBadge(s.status, team));
    else {
      const a = el("a", "ln-opt sa-row-link");
      a.href = `#${s.id}`;
      a.title = t(team ? "team.openTitle" : "sa.openTitle");
      a.append(icon(saIcon(team)), body, ...(s.model ? [saModelChip(s.model)] : []), ...(s.toolset === "read-only" ? [saReadOnlyChip()] : []), saBadge(s.status, team));
      li.append(a, saRowMore(s)); // (its menu: delete, archive, compact, ...)
    }
    return li;
  };
  const inRun = new Set(wfg.flatMap((g) => g.ids));
  const subs = saChildren.filter((s) => !saTeam(s) && !inRun.has(s.id)), team = saChildren.filter(saTeam);
  const rows = [];
  // one group per kind when both are there (Stage 3.3g); the team's head says how many messages went without a person
  if (subs.length && team.length) rows.push(el("li", "sa-group", t("sa.group")));
  else if (subs.length && wfg.length) rows.push(el("li", "sa-group", t("sa.group"))); // (Stage 5.2l)
  rows.push(...subs.map(row));
  for (const g of wfg) rows.push(el("li", "sa-group wf-group", g.head), ...saChildren.filter((s) => g.ids.includes(s.id)).map(row));
  if (team.length) {
    const head = el("li", "sa-group tm-group");
    head.append(el("span", "", t("team.group")));
    if (relay) {
      const r = el("span", "tm-relay-count", t("team.relay", { sent: relay.sent, max: relay.max }));
      if (relay.paused) r.dataset.paused = "true";
      head.append(r);
      if (relay.paused) head.append(teamResumeButton("tm-resume tm-resume-list"));
    }
    rows.push(head, ...team.map(row));
  }
  if (!rows.length) rows.push(el("li", "ln-empty", t("sa.none")));
  const counts = subagentGroupText(subagentGroupCounts(saChildren));
  $("sa-counts").textContent = counts;
  $("sa-counts").hidden = !counts;
  $("sa-rows").replaceChildren(...rows);
  const again = focused && $("sa-rows").querySelector(focused);
  if (again) again.focus();
}
/** The open lead's relay count for the list's team group ({sent, max, paused}), or null (state.team, Stage 3.3g). */
function saTeamRelay() {
  const tm = current && lastState ? window.PiaynLib.teamOf(lastState) : null;
  return tm && tm.role === "lead" ? tm.relay : null;
}
function openSubagents() {
  if (saOpen || !current) return;
  saOpen = { opener: sheetOpener() };
  renderSubagents();
  sheetShow($("sa-list"), "subagents", () => closeSubagents(true));
  ($("sa-rows").querySelector("a[href]") || $("sa-close")).focus();
}
/** Closes it; refocus: the focus goes back to where it was opened from. The registry's close is the quiet one. */
function closeSubagents(refocus) {
  if (!saOpen) return;
  const { opener } = saOpen;
  saOpen = null;
  sheetHide($("sa-list"), "subagents", () => $("sa-rows").replaceChildren());
  if (refocus) focusBack(opener);
}
App.overlay("subagents", { close: () => closeSubagents(), closeOn: { login: 59, hashchange: 29, "open:overlay": 19, "open:launcher": 39, "open:settings": 39 } });
const hasSubagents = () => !!current && !!subagentCounts(saChildren);
// (the entries name what the list holds: subagents, a team, or both, Stage 3.3g)
const saMenuText = () => t(saTitleKey() === "sa.list" ? "sa.menu" : saTitleKey());
App.on("launcher", (L) => { if (hasSubagents()) L.act(saMenuText(), saIcon(saTitleKey() !== "sa.list"), () => openSubagents()); }, 69);
App.on("sessionMenu", (menu, s) => menu.item({ act: "subagents", icon: saIcon(saTitleKey() !== "sa.list"), text: saMenuText(), hidden: s.id !== current || !hasSubagents(), run: () => openSubagents() }), 69); // the open session's, while it has children or a team
App.on("headMenu", (menu, p) => menu.item({ act: "subagents", icon: saIcon(saTitleKey() !== "sa.list"), text: saMenuText(), hidden: !hasSubagents() || currentProjectId() !== p.id, run: () => openSubagents() }), 19);

/** The open session's state: its children (cards, pill, list) and, for a child, its parent's line. */
function syncSubagents(state) {
  saChildren = current ? [...subagentList(state), ...teamMembers(state)] : [];
  saProgress = current ? linkedProgressOf(state) : {};
  saSyncCards();
  saSyncChip();
  saSyncParent(state);
  renderSubagents();
}
App.on("state", syncSubagents, 189);
App.on("sessionOpen", () => { closeSubagents(); saChildren = []; saSyncChip(); saSyncParent(null); }, 189);
App.on("sessionClose", () => { closeSubagents(); saChildren = []; saSyncChip(); saSyncParent(null); }, 159);
// a delete confirmation (Stage 3.4w, D113): the open session's subagents are deleted with it (from the state, no fetch;
// a subagent is in no list, so another row's delete cannot know them)
App.on("deleteConfirm", (s, add) => { const n = s.id === current ? subagentCounts(saChildren.filter((c) => !saTeam(c))) : null; if (n) add(() => ["cf-warn", t("sa.deleteChildren", { count: n.count })]); }, 22);
App.on("relocalize", () => { labelSubagents(); for (const n of $("col").querySelectorAll(".sa-card")) n.__saSig = ""; if (saOpen) saOpen.sig = ""; syncSubagents(lastState); }, 279);
