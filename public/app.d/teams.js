// ---- teams (Stage 3.3g, D97; adapted from pi-pocket (MIT) web/linked-sessions.js and transcript.js): the team's own
// parts. A team message (item type "team-message": what one session of a team sent another with the team tool) is a
// card, not a user bubble: who sent it (a link to that session) and to whom, then the message as Markdown. While the
// team is paused (state.team.relay.paused: 20 messages without a person), a bar above the composer says so with
// Continue (POST /api/sessions/:id/team {action: "resume"}; writing a message resumes it too). The start cards, the
// area and a member's line under the header are web/features/subagents's (linked sessions; React since Stage 8.4c).
// Stage 3.4w (D113): the team's icon (users, in index.html's sprite since 3.8k: this fragment's copy of it went in
// 5.3a), the sidebar's marks on a member's row and a lead's (hook sessionRow), and what a lead's delete confirmation says
// goes with it (hook deleteConfirm, GET /team).
const { teamPaused } = window.PiaynLib;

/**
 * A team message's card: from (a link to the sender's session) -> to, the message, its time. Stage 5.8t (D319): its
 * Original (saRawToggle, below) shows the whole text as the target's model got it (lib.d/report-view.js
 * teamRawText: the lines around its fence too) in place of the Markdown.
 */
function fillTeamMessage(n, item) {
  n.className = "tm-msg";
  n.dataset.from = "team";
  n.__tmItem = item;
  const raw = n.__tmRaw === true;
  const note = ["answer", "failed", "stopped", "stalled"].includes(item.note) ? item.note : "";
  const sig = I18N.locale() + JSON.stringify([item.from, item.fromId, item.to, item.clipped === true, item.at, note, raw]);
  if (n.__tmSig !== sig) {
    n.__tmSig = sig;
    const head = el("div", "tm-head");
    head.append(icon("message"));
    const who = item.from === "lead" ? t("team.fromLead") : t("team.from", { name: item.from || "?" });
    if (item.fromId) {
      const a = el("a", "tm-from", who);
      a.href = `#${item.fromId}`;
      a.title = t("team.openTitle");
      head.append(a);
    } else head.append(el("span", "tm-from", who));
    if (item.to) head.append(el("span", "tm-to", t("team.to", { name: item.to === "lead" ? t("team.lead") : item.to })));
    // (Stage 5.0h, D266) the end of a member's run, told to its lead by itself: its answer, a failure, a stop; (5.0i) the
    // stall watch's word that it made no progress
    if (note) { const b = el("span", "tm-note", t(`team.note.${note}`)); b.dataset.note = note; b.title = t("team.noteTitle"); head.append(b); }
    const when = timeNode(item.at);
    if (when) head.append(when);
    head.append(saRawToggle(raw, () => { n.__tmRaw = !raw; fillTeamMessage(n, n.__tmItem); n.querySelector(".sa-raw").focus(); }));
    const body = raw ? el("pre", "term tm-raw-text") : el("div", "md tm-body");
    n.replaceChildren(head, body);
    if (item.clipped) n.append(el("p", "tm-cut", t("team.cut")));
  }
  if (raw) { const pre = n.querySelector(".tm-raw-text"), txt = window.PiaynLib.teamRawText(item); if (pre.textContent !== txt) pre.textContent = txt; }
  else fillMarkdown(n.querySelector(".tm-body"), item.text || "", current);
}
App.itemType("team-message", { fill: fillTeamMessage });

/** (Stage 5.8t) The Original toggle of a team message (a report's: web/features/subagents since Stage 8.4c): pressed, the text as the model got it. */
function saRawToggle(pressed, toggle) {
  const b = el("button", "chip-btn sa-raw", t("report.raw"));
  b.type = "button";
  b.title = t("report.rawTitle");
  b.setAttribute("aria-pressed", String(pressed));
  b.onclick = (e) => { e.preventDefault(); e.stopPropagation(); toggle(); };
  return b;
}
/** A Continue button: the team's relay count back to 0 (the open session's team: its lead's or a member's). */
function teamResumeButton(cls) {
  const b = el("button", `btn btn-outline btn-sm ${cls}`, t("team.resume"));
  b.type = "button";
  b.title = t("team.resumeTitle");
  b.onclick = () => teamResume(b);
  return b;
}
async function teamResume(b) {
  const sid = current;
  if (!sid) return;
  b.disabled = true;
  try {
    await api(`/api/sessions/${sid}/team`, { method: "POST", body: JSON.stringify({ action: "resume" }) });
    if (sid === current) notice(() => t("team.resumed"), "info");
  } catch (err) {
    if (!loggedOut(err)) notice(errLine(err, "team.resumeFailed"), "error");
  } finally { b.disabled = false; }
}

// the bar above the composer while the open session's team is paused
function tmBarNode() {
  let b = $("tm-bar");
  if (b) return b;
  b = el("div", "tm-bar");
  b.id = "tm-bar";
  b.hidden = true;
  b.setAttribute("role", "status");
  b.append(icon("users"), el("span", "tm-bar-text"), teamResumeButton("tm-resume tm-resume-bar"));
  $("notice").before(b);
  return b;
}
let tmPausedNow = null; // {sent, max} while the open session's team is paused
function tmSyncBar() {
  const b = tmBarNode();
  b.hidden = !tmPausedNow;
  if (!tmPausedNow) return;
  b.querySelector(".tm-bar-text").textContent = t("team.paused", { max: tmPausedNow.max });
  const btn = b.querySelector(".tm-resume-bar");
  btn.textContent = t("team.resume");
  btn.title = t("team.resumeTitle");
}
/**
 * Members are listed like any session, but a member that started and finished at once was never seen working (the
 * sessions event that brings an unknown session's row): a member of the open session's team that no list holds brings
 * the list again, once per id.
 */
const tmListed = new Set();
function tmListMembers(state) {
  const tm = current ? window.PiaynLib.teamOf(state) : null;
  if (!tm) return;
  const known = new Set(knownSessions().map((s) => s.id));
  const fresh = tm.members.filter((m) => m.status !== "deleted" && !known.has(m.id) && !tmListed.has(m.id)).map((m) => m.id);
  if (tm.lead && !tm.lead.gone && !known.has(tm.lead.id) && !tmListed.has(tm.lead.id)) fresh.push(tm.lead.id);
  if (!fresh.length) return;
  for (const id of fresh) tmListed.add(id);
  refreshSessions().catch(() => {});
}
function syncTeam(state) {
  tmPausedNow = current ? teamPaused(state) : null;
  tmSyncBar();
  tmListMembers(state);
}
App.on("state", syncTeam, 192);
App.on("sessionOpen", () => { tmPausedNow = null; tmSyncBar(); }, 192);
App.on("sessionClose", () => { tmPausedNow = null; tmSyncBar(); }, 162);
App.on("relocalize", () => { for (const n of $("col").querySelectorAll(".tm-msg")) if (n.__tmItem) { n.__tmSig = ""; fillTeamMessage(n, n.__tmItem); } tmSyncBar(); }, 282);

// ---- the sidebar's marks (Stage 3.4w, D113): a member's row (its `link`, src/agent.ts linkField) and a lead's (a row
// some listed member links to) get the users icon after the fork / worktree icons; what it means goes into the row
// link's tooltip, as the fork's and the worktree's do (the icon is aria-hidden). A lead whose members are in no list
// the browser holds shows no mark.
let tmLeadsKey = null; // the lists the count below was built from (sessionList, archivedList, the projects' rows)
let tmLeads = new Map(); // lead id -> its listed members
/**
 * How many listed members each lead has: counted again when a list is replaced (rows come and go only that way). Only
 * the count is kept: a rename or a worktree removal swaps a row inside the same array, so a row is looked up fresh.
 */
function tmIndex() {
  const key = [sessionList, archivedList, ...Object.values(projLists).map((e) => e.rows)];
  if (tmLeadsKey && key.length === tmLeadsKey.length && key.every((x, i) => x === tmLeadsKey[i])) return tmLeads;
  tmLeadsKey = key;
  const count = new Map(), seenIds = new Set();
  for (const x of knownSessions()) {
    if (!x || seenIds.has(x.id)) continue;
    seenIds.add(x.id);
    if (x.link && x.link.kind === "team") count.set(x.link.sessionId, (count.get(x.link.sessionId) || 0) + 1);
  }
  tmLeads = count;
  return tmLeads;
}
function tmRowMark(s, line, row) {
  const link = s.link && s.link.kind === "team" ? s.link : null;
  const count = link ? 0 : tmIndex().get(s.id) || 0;
  if (!link && !count) return;
  let text;
  if (link) {
    // the lead's row as the lists hold it now (as the fork mark does): its current title
    const lead = knownSessions().find((x) => x && x.id === link.sessionId);
    text = t("team.rowMember", { name: link.name, lead: lead ? sessionTitle(lead.title) : `#${link.sessionId}` });
  } else text = t("team.rowLead", { count });
  line.append(icon("users", link ? "s-team" : "s-team lead"));
  // the row's link takes the line once sessionRow is done (the hook runs before): its tooltip says what the mark means
  queueMicrotask(() => { const a = line.closest && line.closest("a"); if (a && !a.title.endsWith(` · ${text}`)) a.title += ` · ${text}`; }); // (line: the row's slot part since Stage 8.5d)
}
App.on("sessionRow", tmRowMark, 12);

// ---- a lead's delete confirmation (Stage 3.4w, D113): the members working in its worktree go with it, the others
// stay as sessions of their own and the team ends (src/features/teams.ts, the same test as the delete)
/** Whether `s` may lead a team: the open session's state says so, else a listed member links to it (no fetch otherwise). */
function tmMaybeLead(s) {
  if (s.id === current && lastState) {
    const tm = window.PiaynLib.teamOf(lastState);
    return !!tm && tm.role === "lead" && tm.members.some((m) => m.status !== "deleted");
  }
  return tmIndex().has(s.id);
}
/** GET /team -> two promises of a line each (or null): who goes with the lead, who stays. */
function tmDeleteLines(sid) {
  const p = api(`/api/sessions/${encodeURIComponent(sid)}/team`).then((r) => {
    const ms = r && r.role === "lead" && Array.isArray(r.members) ? r.members.filter((m) => m && typeof m.name === "string") : [];
    return { gone: ms.filter((m) => m.inWorktree === true).map((m) => m.name), stay: ms.filter((m) => m.inWorktree !== true).map((m) => m.name) };
  });
  const line = (which, cls, key) => p.then((r) => (r[which].length ? () => [cls, t(key, { count: r[which].length, names: r[which].join(", ") })] : null));
  return [line("gone", "cf-warn", "team.deleteMembers"), line("stay", "cf-note", "team.deleteOthers")];
}
App.on("deleteConfirm", (s, add) => { if (tmMaybeLead(s)) for (const l of tmDeleteLines(s.id)) add(l); }, 12);
