"use strict";
// ---- "!cmd" (Stage 3.1c; adapted from pi-pocket (MIT) web/composer.js runShell). A composer text starting with "!"
// runs as a shell command in the open session's folder (on this computer or its SSH host, its worktree if any)
// instead of going to the model: "!cmd" and the agent sees the command and its output from its next request on, "!!cmd" and only the people
// here see it (lib.d/shell.js parseShell). POST /api/sessions/<id>/shell starts it (src/features/shell.ts); while it runs
// the state has shell.running, shown in a bar above the composer with Stop (POST /shell/stop); its outcome comes back
// as a log item of type "shell" (a card: the command, how it ended, how long it took, the output folded, Copy, the whole
// output when the state clipped it). Refused while the agent works (409 session_busy); while a command runs, a message
// waits too (the guard in submitShell).
const { parseShell, shellBadge } = window.PiaynLib;
// the open session's running command (state.shell.running) and the bar's 1 s clock
let shellRun = null, shellClock = 0;

/** The composer's "submit" handler for "!" text (before slash commands at 100; an e2e fragment holds 50). */
function submitShell({ value, full }) {
  const sh = parseShell(full);
  if (sh) return runShell(sh, value, full);
  // a message (not a slash command) while this session's command runs: it waits, as the command waits for the agent
  if (shellRun && current && shellRun.sid === current && !parseCommand(full) && full.trim()) { notice(() => t("shell.waitRunning"), "info"); return true; }
  return false;
}
App.on("submit", submitShell, 60);

/** Starts `sh` in the open session (made first when none is open, as a message would); `typed` leaves the box once it started. */
async function runShell(sh, typed, full) {
  closeCommands();
  closeMention();
  if (!sh.command) { notice(() => t("shell.empty"), "info"); return; }
  if (sending) { notice(() => t("shell.busy"), "info"); return; }
  sending = true;
  syncComposer();
  clearNotice();
  let sid;
  try {
    sid = current || await ensureSession(rawTitle(full.slice(0, 80)));
    // (the bar comes with the state: a fast command may be done before this answer arrives)
    // (Stage 5.0v, D248 in addition) one request id per command until it is known taken (lib.d/send-id.js, its own slot
    // "<sid>:shell" beside the messages'): the same command pressed again after a lost answer runs once
    const slot = `${sid}:shell`, requestId = window.PiaynLib.sendIdFor(store(), slot, window.PiaynLib.sendFingerprint(["shell", sh.command, sh.context]), uuid);
    await api(`/api/sessions/${sid}/shell`, { method: "POST", body: JSON.stringify({ command: sh.command, context: sh.context, requestId }) });
    window.PiaynLib.sendIdDrop(store(), slot, requestId);
  } catch (err) {
    // (a 401 shows the login form; a missing project opens the picker and the text stays for after it)
    if (!askedForProject(err) && !loggedOut(err)) notice(() => t("shell.runFailed", { error: requestErrorText(err.code, err.message, err.params) }));
    return;
  } finally { sending = false; syncComposer(); }
  clearCommandText(sid, typed);
  rememberSent(store(), full); // (↑ brings it back: cards are not .msg-user bubbles)
  syncShellHint();
  stick = true;
}

// The running bar: built once, above the notice line (outside the form, a flex row below 900px).
function shellBar() {
  let b = $("shell-bar");
  if (b) return b;
  b = el("div", "shell-bar");
  b.id = "shell-bar";
  b.hidden = true;
  b.setAttribute("role", "status");
  const stop = el("button", "btn btn-outline btn-sm shell-stop");
  stop.type = "button";
  stop.id = "shell-stop";
  stop.append(icon("square"), el("span"));
  stop.onclick = () => stopShell();
  b.append(icon("loader", "shell-spin"), el("span", "shell-bar-label"), el("code", "shell-bar-cmd"), el("span", "shell-bar-time"), stop);
  $("notice").before(b);
  return b;
}
/** The state's running command (none: the bar hides). Its clock counts from the server's start (clamped at 0). */
function syncShellRun(state) {
  const r = state && state.shell && state.shell.running;
  shellRun = r && typeof r.command === "string" ? { ...r, sid: current } : null;
  const b = shellBar();
  b.hidden = !shellRun;
  if (shellClock) shellClock();
  shellClock = 0;
  if (!shellRun) return;
  b.querySelector(".shell-bar-label").textContent = t(shellRun.context ? "shell.running" : "shell.runningLocal");
  const cmd = b.querySelector(".shell-bar-cmd");
  cmd.textContent = shellRun.command;
  cmd.title = shellRun.command;
  const stop = b.querySelector(".shell-stop");
  stop.disabled = false;
  stop.querySelector("span").textContent = t("shell.stop");
  stop.title = t("shell.stopTitle");
  stop.setAttribute("aria-label", t("shell.stopTitle"));
  const tick = () => { b.querySelector(".shell-bar-time").textContent = window.PiaynLib.fmtElapsed(Date.now() - (Number(shellRun && shellRun.at) || Date.now())); };
  tick();
  shellClock = App.tick(tick);
}
App.on("state", syncShellRun, 175);
App.on("state", () => syncShellHint(), 176);
App.on("sessionOpen", () => syncShellRun(null), 125); // (the new session's state brings its own)
App.on("sessionClose", () => syncShellRun(null), 175);
App.on("relocalize", () => { if (shellRun) syncShellRun({ shell: { running: shellRun } }); syncShellHint(); }, 115);
async function stopShell() {
  const sid = current, b = shellBar(), stop = b.querySelector(".shell-stop");
  if (!sid || !shellRun) return;
  stop.disabled = true;
  // (its id: a Stop that arrives after it ended never stops a command started since, from another tab or device)
  try { await api(`/api/sessions/${sid}/shell/stop`, { method: "POST", body: JSON.stringify(shellRun.id ? { id: String(shellRun.id) } : {}) }); }
  catch (err) { stop.disabled = false; if (sid === current && !loggedOut(err)) notice(() => t("shell.stopFailed", { error: requestErrorText(err.code, err.message, err.params) })); }
}

// The composer's hint while its text is a command: where it runs and who sees the output.
function syncShellHint() {
  let h = $("shell-hint");
  if (!h) {
    h = el("p", "shell-hint");
    h.id = "shell-hint";
    h.hidden = true;
    $("paste-hint").after(h);
  }
  const sh = parseShell(text.value);
  h.hidden = !sh;
  if (sh) h.textContent = t(sh.context ? "shell.hintContext" : "shell.hintLocal");
}
// (Stage 8.7a: the box is web/features/composer's, drawn after this script: its events come through the form)
$("form").addEventListener("input", (e) => { if (e.target === text) syncShellHint(); }, true); // (capture: an input event dispatched without bubbling too)
// (↑ / ↓ bring back a sent text without an input event)
$("form").addEventListener("keyup", (e) => { if (e.target === text && (e.key === "ArrowUp" || e.key === "ArrowDown")) syncShellHint(); });

// A command's card: a folding <details> (makeFoldCard) like a tool's, open unless the user folded it.
function fillShell(n, item) {
  n.__item = item;
  const badge = shellBadge(item);
  n.className = "tool shell";
  n.dataset.status = badge.tone;
  if (!n.dataset.user) n.open = true;
  const s = n.querySelector("summary") || n.appendChild(el("summary"));
  const cmd = el("code", "target", item.command || "");
  const parts = [icon("terminal", "ti"), el("span", "shell-bang", item.context ? "!" : "!!"), cmd, el("span", `badge badge-${badge.tone === "done" ? "muted" : badge.tone === "error" ? "danger" : "warning"}`, t(badge.key, badge.params))];
  const ms = window.PiaynLib.fmtDuration(item.ms);
  if (ms) parts.push(el("span", "shell-ms", ms));
  if (!item.context) { const c = el("span", "chip shell-local", t("shell.local")); c.title = t("shell.localTitle"); parts.push(c); }
  parts.push(icon("chevron", "chev"));
  s.replaceChildren(...parts);
  s.title = item.command || "";
  const body = n.querySelector(".tool-body") || n.appendChild(el("div", "tool-body"));
  const full = body.__full && body.__full.id === item.entryId ? body.__full : null;
  const out = full ? full.text : item.status === "failed" ? item.error || "" : item.output || "";
  // its actions first (the body scrolls: Copy stays in reach of a long output's start), then the output
  const bar = el("div", "shell-actions");
  if ((item.truncated || item.clipped) && !full) bar.append(el("span", "shell-cut", t("shell.truncated")));
  // (Copy and the whole output have classes of their own: app.js's #log click handler acts on the answer's and tool's)
  const copy = el("button", "shell-copy");
  copy.type = "button";
  copy.title = t("shell.copy");
  copy.setAttribute("aria-label", t("shell.copy"));
  copy.append(icon("copy"), el("span", "", t("code.copy")));
  bar.append(copy);
  const when = timeNode(item.at);
  if (when) bar.append(when);
  const kids = [bar];
  if (item.clipped && typeof item.entryId === "number" && !full) { const b = el("button", "shell-full", t("tool.showFull")); b.type = "button"; kids.push(b); }
  kids.push(el("pre", "term", out || t("shell.noOutput")));
  body.replaceChildren(...kids);
}
App.itemType("shell", { make: makeFoldCard, fill: fillShell });

// Copy (the output as the card shows it) and the whole output (GET /shell/<entryId>, display-masked).
$("log").addEventListener("click", async (e) => {
  const copy = e.target.closest(".shell-copy");
  if (copy) {
    const card = copy.closest("details.shell"), item = card && card.__item, full = card && card.querySelector(".tool-body").__full;
    const ok = await copyText(full && item && full.id === item.entryId ? full.text : item ? item.output || item.error || "" : "");
    const label = copy.querySelector("span");
    copy.replaceChildren(icon(ok ? "check" : "alert"), label);
    label.textContent = t(ok ? "code.copied" : "code.copyFailed");
    clearTimeout(copy.__t);
    copy.__t = setTimeout(() => { copy.replaceChildren(icon("copy"), label); label.textContent = t("code.copy"); }, 1500);
    return;
  }
  const more = e.target.closest(".shell-full");
  if (!more) return;
  const card = more.closest("details.shell"), sid = current, item = card && card.__item;
  if (!item || !sid) return;
  more.disabled = true;
  try {
    const r = await api(`/api/sessions/${sid}/shell/${item.entryId}`);
    if (sid !== current || !card.isConnected) return;
    card.querySelector(".tool-body").__full = { id: item.entryId, text: r.text };
    fillShell(card, item);
  } catch (err) {
    more.disabled = false;
    if (!loggedOut(err)) notice(() => t("tool.showFullFailed", { error: requestErrorText(err.code, err.message, err.params) }));
  }
});
