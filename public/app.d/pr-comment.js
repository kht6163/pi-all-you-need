// PR comment (Stage 3.5b, D115; src/pr-comment.ts, src/features/pr-comment.ts): the part of a pr_comment card under the
// call. While the proposal waits: the repository (on its own, apart from the PR's title) with its visibility, a "first
// time" badge when nothing was posted there from this project yet (user decision 3), a hint when a message a person did
// not send came lately (auto: never a promise that one did not), the bots line, the links' hosts, the body exactly as
// it would be posted (text only, every line: no inner scroll), its size, and Post… (the confirm dialog: Cancel has the
// focus) / Reject; nothing is focused by itself. Then what became of it (posted with its link, not posted, rejected, may
// have been posted with the PR's link) on the card and as a badge on its line. A card draws a proposal only when the
// session has one with the call's id AND nonce (a fork or a resend shows calls of proposals that are not its own: one
// line, no buttons). Server strings go in as textContent only. The proposals come from GET /api/sessions/<id>/
// pr-comment, once per open session, again when the state's prComments.rev changes (the "state" hook) or after a
// decision; a failed load is not tried again by rendering (memory's cards' pattern).
const prcCalls = { sid: "", list: null, loading: false, failed: false, seq: 0, rev: null, busy: 0, msg: null };
/** The cached proposals of session `sid` (null: not loaded yet; starts the load). */
function prcList(sid) {
  if (prcCalls.sid !== sid) { prcCalls.sid = sid; prcCalls.list = null; prcCalls.msg = null; prcCalls.loading = false; prcCalls.failed = false; prcCalls.busy = 0; prcCalls.seq++; }
  if (!prcCalls.list && !prcCalls.loading && !prcCalls.failed) void prcLoad(sid);
  return prcCalls.list;
}
async function prcLoad(sid) {
  const seq = ++prcCalls.seq;
  prcCalls.loading = true;
  prcCalls.failed = false;
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(sid)}/pr-comment`);
    if (seq !== prcCalls.seq || prcCalls.sid !== sid) return;
    prcCalls.list = window.PiaynLib.prCommentList(r);
  } catch (err) {
    if (seq !== prcCalls.seq) return;
    // (offline, a restart, 401: the cards keep what they show; the next state change or decision loads again)
    prcCalls.failed = true;
  }
  prcCalls.loading = false;
  prcRender();
}
/** A decision's answer (the proposals after it): the cards follow at once. */
function prcTake(sid, r) {
  if (prcCalls.sid !== sid) return;
  prcCalls.seq++;
  prcCalls.loading = false;
  prcCalls.failed = false;
  prcCalls.list = window.PiaynLib.prCommentList(r);
  prcRender();
}
function prcRender() {
  for (const card of $("log").querySelectorAll("details.tool[data-prc-call]")) {
    const body = card.querySelector(":scope > .tool-body");
    if (card.__item && body) prcCallCard(card, card.__item, body);
  }
}
/** What the card shows now: loading, missing (not this session's), or the proposal's status. */
const prcShown = (p, list) => (!list ? "loading" : !p ? "missing" : p.status);
/** A link that opens on GitHub in a new tab (an address lib.d checked: the PR's or the comment's on github.com). */
function prcLink(href, text) {
  const a = el("a", "prc-link", text);
  a.href = href;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  return a;
}
/** The part of a pr_comment card under the call (the "toolCard" hook; again whenever the proposals change). */
function prcCallCard(n, item, body) {
  if (item.name !== "pr_comment" || !item.prComment || !current) return;
  const sid = current;
  n.dataset.prcCall = String(item.prComment.id);
  const list = prcList(sid);
  const p = list ? window.PiaynLib.prCommentFind(list, item.prComment) : null;
  const st = prcShown(p, list);
  const busy = !!p && prcCalls.busy === p.id;
  // the request's error line, unless the stored outcome says it already (failed, unknown, pending again with its code)
  const m0 = prcCalls.msg && prcCalls.msg.id === item.id ? prcCalls.msg : null;
  const msg = m0 && !(p && (st === "failed" || st === "unknown" || (m0.code && p.error === m0.code))) ? m0.fn() : "";
  // the line's badge (fillTool rebuilds the summary: put back each time)
  const sm = n.querySelector(":scope > summary");
  let badge = sm && sm.querySelector(":scope > .prc-call-badge");
  if (st === "loading") { if (badge) badge.remove(); }
  else if (sm) {
    if (!badge) { badge = el("span", "badge prc-call-badge"); const chev = sm.querySelector(":scope > .chev"); if (chev) chev.before(badge); else sm.append(badge); }
    badge.dataset.state = st;
    badge.textContent = t(`prc.badge.${st}`);
  }
  const sig = `${I18N.locale()}\u0000${st}\u0000${JSON.stringify(p)}\u0000${busy}\u0000${msg}`;
  let box = body.querySelector(":scope > .prc-call");
  if (box && box.__sig === sig) return;
  if (st === "loading") { if (box) box.remove(); return; }
  if (!box) { box = el("div", "prc-call"); body.prepend(box); }
  box.__sig = sig;
  box.dataset.state = st;
  const parts = [];
  if (st === "missing") {
    parts.push(el("p", "prc-outcome", t("prc.missing")));
    box.replaceChildren(...parts);
    return;
  }
  // the target: the repository on its own (isolated: what it says is what is posted to), its visibility, the PR
  const head = el("p", "prc-head");
  const repo = el("span", "prc-repo", p.repo);
  const num = el("span", "prc-num", `#${p.number}`);
  const vis = el("span", "badge prc-vis", t(p.private ? "prc.private" : "prc.public"));
  vis.dataset.private = p.private ? "1" : "";
  head.append(repo, num, vis);
  if (st === "pending" || st === "posting") {
    if (p.firstRepo) { const f = el("span", "badge prc-first", t("prc.firstRepo")); head.append(f); }
  }
  parts.push(head);
  // (a line of its own under the head: a long hint wraps at phone width, a badge would not)
  if ((st === "pending" || st === "posting") && p.auto) parts.push(el("p", "prc-auto", t("prc.auto", { source: t(`prc.auto.${p.auto}`) })));
  if (p.title) parts.push(el("p", "prc-title", p.title));
  if (st === "pending" || st === "posting") {
    // the decision waits: the card (and its tool group, unless the reader folded it) opens for it
    if (!n.dataset.user) n.open = true;
    const g = n.closest(".tool-group");
    if (g && !g.classList.contains("open") && groupChoice.get(groupChoiceKey(g)) === undefined) showGroup(g, true);
    parts.push(el("p", "prc-warn", t("prc.botsWarn")));
    for (const [key, params] of window.PiaynLib.prCommentWarnings(p)) parts.push(el("p", "prc-warn", t(key, params)));
    parts.push(el("div", "prc-body", p.body));
    parts.push(el("p", "prc-size", t("prc.size", { lines: p.lines, chars: p.chars })));
    if (p.masked) parts.push(el("p", "prc-note", t("prc.masked")));
    if (st === "pending" && p.error) { const e = el("p", "prc-note prc-again", t("prc.notPostedAgain", { reason: window.PiaynLib.prCommentReason(p.error, p.errorParams) })); e.setAttribute("role", "alert"); parts.push(e); }
    if (st === "posting") parts.push(el("p", "prc-outcome", t("prc.posting")));
    else {
      const row = el("div", "prc-actions");
      const postB = el("button", "btn btn-sm btn-primary prc-post", t("prc.postAsk"));
      postB.type = "button";
      postB.disabled = busy || p.masked || !p.hash;
      postB.onclick = () => { if (!prcCalls.busy) void prcAct(n, item, p, "post"); };
      const rejB = el("button", "btn btn-sm btn-outline prc-reject", t("prc.reject"));
      rejB.type = "button";
      rejB.disabled = busy;
      rejB.onclick = () => { if (!prcCalls.busy) void prcAct(n, item, p, "reject"); };
      row.append(postB, rejB);
      parts.push(row);
    }
  } else {
    const out = el("p", "prc-outcome");
    if (st === "posted") { out.append(t("prc.posted"), " "); if (p.commentUrl) out.append(prcLink(p.commentUrl, t("prc.openComment"))); }
    else if (st === "rejected") out.textContent = t("prc.rejected");
    else if (st === "failed") out.textContent = t("prc.failed", { reason: window.PiaynLib.prCommentReason(p.error || "prc_gh_failed", p.errorParams) });
    else { out.append(t("prc.unknown"), " "); if (p.url) out.append(prcLink(p.url, t("prc.openPr", { number: p.number }))); }
    parts.push(out);
    parts.push(el("div", "prc-body prc-body-done", p.body));
  }
  if (msg) { const m = el("p", "pv-meta error prc-msg", msg); m.setAttribute("role", "alert"); parts.push(m); }
  box.replaceChildren(...parts);
}
App.on("toolCard", prcCallCard, 58);
/** Post… (after the confirm dialog) or Reject under the call; the answer's proposals redraw the cards. */
async function prcAct(n, item, p, act) {
  const sid = current;
  if (!sid || prcCalls.busy) return;
  if (act === "post") {
    // (every argument a function: a language switch while it is open draws it again; no `plain`: a red button for a
    // public write that cannot be taken back)
    const yes = await confirmDanger({ title: () => t("prc.confirmTitle"), body: () => window.PiaynLib.prCommentConfirmRows(p), ok: () => t("prc.post"), cancel: () => t("prc.cancel") });
    if (!yes || current !== sid || prcCalls.busy) return;
  }
  prcCalls.busy = p.id;
  prcCalls.msg = null;
  prcRender();
  // (the redraw took the focused button away: the card's line holds it while the post runs)
  prcKeepFocus(n);
  try {
    const r = await api(`/api/sessions/${encodeURIComponent(sid)}/pr-comment`, { method: "POST", body: JSON.stringify(act === "post" ? { action: "post", id: p.id, expect: p.hash } : { action: "reject", id: p.id }) });
    prcCalls.busy = 0;
    prcTake(sid, r);
  } catch (err) {
    prcCalls.busy = 0;
    if (!(err.message === "unauthorized" && !err.code)) prcCalls.msg = { id: item.id, code: err.code || "", fn: () => (err.code ? requestErrorText(err.code, err.message, err.params) : t("prc.requestFailed")) };
    // (the outcome may have been stored: pending again, failed, unknown) the cards show what is there now
    if (current === sid) void prcLoad(sid); else prcRender();
  }
  // the buttons may be gone: the focus goes to the card's line
  prcKeepFocus(n);
}
/** The focus on card `n`'s line when it was lost (on the page's body, or on an element a redraw removed). */
function prcKeepFocus(n) {
  const sm = n.isConnected && n.querySelector(":scope > summary");
  if (sm && (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected)) sm.focus();
}
/** The state's prComments ({pending, rev}): a change elsewhere (another tab, the agent) loads the proposals again. */
function syncPrcState(state) {
  if (!current || prcCalls.sid !== current) return;
  const r = state && state.prComments;
  const rev = r && Number.isSafeInteger(r.rev) ? r.rev : 0;
  if (rev === prcCalls.rev) return;
  prcCalls.rev = rev;
  if (prcCalls.list || prcCalls.failed) void prcLoad(current);
}
App.on("state", syncPrcState, 198);
// another session: the cache starts again with the cards that come
App.on("sessionOpen", () => { prcCalls.sid = ""; prcCalls.list = null; prcCalls.loading = false; prcCalls.failed = false; prcCalls.seq++; prcCalls.busy = 0; prcCalls.msg = null; prcCalls.rev = null; }, 198);
App.on("relocalize", () => { prcRender(); }, 288);
