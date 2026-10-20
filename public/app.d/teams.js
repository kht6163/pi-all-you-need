// ---- teams (Stage 3.3g, D97; adapted from pi-pocket (MIT) web/linked-sessions.js and transcript.js): the team's own
// parts. A team message (item type "team-message": what one session of a team sent another with the team tool) is a
// card, not a user bubble: who sent it (a link to that session) and to whom, then the message as Markdown. While the
// team is paused (state.team.relay.paused: 20 messages without a person), a bar above the composer says so with
// Continue (POST /api/sessions/:id/team {action: "resume"}; writing a message resumes it too). The start cards, the
// header pill, the list and a member's line under the header are public/app.d/subagents.js's (linked sessions).
const { teamPaused } = window.PiaynLib;

/** A team message's card: from (a link to the sender's session) -> to, the message, its time. */
function fillTeamMessage(n, item) {
  n.className = "tm-msg";
  n.dataset.from = "team";
  n.__tmItem = item;
  const sig = I18N.locale() + JSON.stringify([item.from, item.fromId, item.to, item.clipped === true, item.at]);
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
    const when = timeNode(item.at);
    if (when) head.append(when);
    const body = el("div", "md tm-body");
    n.replaceChildren(head, body);
    if (item.clipped) n.append(el("p", "tm-cut", t("team.cut")));
  }
  fillMarkdown(n.querySelector(".tm-body"), item.text || "", current);
}
App.itemType("team-message", { fill: fillTeamMessage });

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
    if (!(err.message === "unauthorized" && !err.code)) notice(() => (err.code ? requestErrorText(err.code, err.message, err.params) : t("team.resumeFailed")), "error");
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
  b.append(icon("link"), el("span", "tm-bar-text"), teamResumeButton("tm-resume tm-resume-bar"));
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
