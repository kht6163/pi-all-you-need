// ---- slash commands (Stage 2.5d): typing "/" at the start of the composer offers the app's commands (lib.js COMMANDS,
// filtered as the name is typed: suggestCommands). ↑/↓ move, Tab completes, Enter picks (or runs the name typed out),
// Esc closes (until the text changes); a tap or click picks. A command that takes an argument goes into the box as
// "/name " for it; one without runs at once. On send, a known "/name [arg]" (parseCommand) runs here instead of going
// to the model, and its text leaves the box once it worked (attachments stay; it is not kept in the ↑ history: it is
// not a message). Commands map to the features already there: the context dialogs' requests, the model menu, Stop,
// the Changes view, export. Not while ↑/↓ shows a recalled text. Adapted from pi-pocket (MIT) composer.js / commands.js.
// The session's prompt templates and skills (Stage 2.5e: GET /commands, lib.js serverCommands) follow the built-in ones;
// picking one fills "/name " (they all take text), and sending it goes to the server, which expands it. With no
// session open, the project a first message would go to (newTarget) has its own list: that message creates the session.
let cmdClosedFor = null; // the text Esc closed the popup on: it stays closed while the text is the same
const cmdLists = new Map(); // "s:<session id>" / "p:<project id>" -> { at, list (serverCommands), loading }
const CMD_LIST_MS = 30000; // a list is fetched again after this (someone may be writing a template)
/** Where the popup's templates and skills come from now: the open session's, else the new-session project's (or none). */
function commandSource() {
  if (current) return { key: `s:${current}`, url: `/api/sessions/${current}/commands` };
  const pid = newTarget();
  return pid ? { key: `p:${pid}`, url: `/api/projects/${encodeURIComponent(pid)}/commands` } : null;
}
/** Fetches the templates and skills of `src` unless a fresh list is here; the popup is redrawn when they arrive. */
function loadCommands(src) {
  if (!src) return;
  const had = cmdLists.get(src.key);
  if (had && (had.loading || Date.now() - had.at < CMD_LIST_MS)) return;
  cmdLists.set(src.key, { at: Date.now(), list: had ? had.list : [], loading: true });
  api(src.url).then((r) => {
    cmdLists.set(src.key, { at: Date.now(), list: serverCommands(r && r.commands), loading: false });
    // (also when "/rev" matched no built-in and the popup is closed: the list may have it)
    const now = commandSource();
    if (now && now.key === src.key && commandQuery(text.value) !== null) updateCommands();
  }, () => { cmdLists.set(src.key, { at: Date.now(), list: had ? had.list : [], loading: false }); });
}
/** The commands the popup offers now: the built-in ones (those needing a session only with one), then the templates and skills. */
function availableCommands() {
  if (cmdAll) return COMMANDS;
  const src = commandSource(), extra = (src && (cmdLists.get(src.key) || {}).list) || [];
  return [...(current ? COMMANDS : COMMANDS.filter((c) => !c.session)), ...extra];
}
let cmdAll = false; // /help with no session open: the popup lists every command, those needing a session marked off
function closeCommands() {
  if (!cmdPop && $("cmd").hidden) return;
  cmdPop = null;
  $("cmd").hidden = true;
  $("cmd").replaceChildren();
  text.setAttribute("aria-controls", "mention");
  if ($("mention").hidden) { text.setAttribute("aria-expanded", "false"); text.removeAttribute("aria-activedescendant"); }
}
App.on("sessionOpen", closeCommands, 20); // (the commands offered depend on a session being open)
/** Shows (or hides) the popup for a "/name" being typed: true while it shows (the @ popup then stays closed). */
function updateCommands() {
  const q = browsing || text.selectionStart !== text.selectionEnd ? null : commandQuery(text.value);
  // (Stage 3.6h) "/thinking <level>" being typed in a session: the open model's levels (or models that have them)
  const ta = q === null && current && !browsing && text.selectionStart === text.selectionEnd ? thinkingArgQuery(text.value) : null;
  if (ta !== null) {
    if (text.value === cmdClosedFor) { closeCommands(); return false; }
    cmdClosedFor = null;
    return showThinkingArgs(ta);
  }
  if (q === null || text.value !== cmdClosedFor) cmdClosedFor = null;
  if (q === null || current) cmdAll = false;
  if (q !== null) loadCommands(commandSource());
  const items = q === null || cmdClosedFor !== null ? [] : suggestCommands(q, availableCommands());
  if (!items.length) { closeCommands(); return false; }
  cmdPop = { q, items, pick: cmdPop && cmdPop.q === q ? Math.min(cmdPop.pick, items.length - 1) : 0 };
  closeMention();
  renderCommands();
  return true;
}
/**
 * "/thinking " and a level being typed (Stage 3.6h, D129): the popup lists the levels the chip's model takes (its head
 * names the model; each level's id, label, what it does, the current one marked), filtered by what is typed. A model
 * without levels: why, and the models that have them (starred first; picking one fills "/model provider/id"). A pinned
 * model: only why. The model list is loaded first when it is not here yet.
 */
function showThinkingArgs(partial) {
  if (!modelRows) {
    loadModels().then(() => { if (thinkingArgQuery(text.value) !== null) updateCommands(); }, () => {});
    closeCommands();
    return false;
  }
  const c = chipRef(), m = findModel(c.ref), model = c.ref ? modelRefLabel(c.ref, modelRows) : t("model.unset");
  const levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const hint = (lv) => { const k = `think.hint.${lv}`, v = t(k); return v === k ? "" : v; };
  let items = [], note = null;
  if (c.pinned) note = { text: t("cmd.modelPinned") };
  else if (levels.length > 1) {
    const now = c.level || "off";
    items = thinkingOptions(levels, partial).map((lv) => ({ fill: `/thinking ${lv}`, name: lv, label: "", desc: hint(lv), now: lv === now })); // (the id is its name: 3.6k)
  } else {
    note = { text: t("cmd.noThinking", { model }), sub: t("think.pickModel") };
    items = reasoningModels(modelRows, favoritesState).map((x) => ({
      fill: `/model ${x.provider}/${x.id}`, name: "/model", label: modelRefLabel({ provider: x.provider, modelId: x.id }, modelRows), desc: x.thinkingLevels.map(thinkingLabel).join(" · "), now: false,
    }));
    if (items.length) note.group = t("think.reasoningModels");
  }
  const key = text.value, again = cmdPop && cmdPop.arg && cmdPop.key === key;
  const pick = again ? Math.min(cmdPop.pick, Math.max(0, items.length - 1)) : Math.max(0, items.findIndex((x) => x.now));
  cmdPop = { arg: { head: t("think.listHead", { model }), note }, items, pick, key };
  closeMention();
  renderCommands();
  return true;
}
function renderThinkingArgs(box) {
  const { head, note } = cmdPop.arg, kids = [el("div", "cmd-head", head)];
  if (note) {
    const n = el("div", "cmd-note"), txt = el("div", "cmd-note-text");
    txt.append(el("span", null, note.text));
    if (note.sub) txt.append(el("span", "cmd-note-sub", note.sub));
    n.append(icon("alert"), txt);
    kids.push(n);
    if (note.group) kids.push(el("div", "cmd-head", note.group));
  }
  cmdPop.items.forEach((it, i) => {
    const o = el("div", "mn-opt cmd-opt cmd-arg");
    o.id = `cm-${i}`;
    o.setAttribute("role", "option");
    o.setAttribute("aria-selected", String(i === cmdPop.pick));
    o.dataset.i = String(i);
    o.append(el("span", it.now ? "cmd-name now" : "cmd-name", it.name));
    if (it.label) o.append(el("span", "cmd-level", it.label));
    if (it.desc) o.append(el("span", "cmd-desc", it.desc));
    if (it.now) o.append(el("span", "cmd-now", t("think.now")), icon("check", "cmd-check"));
    kids.push(o);
  });
  box.replaceChildren(...kids);
}
function renderCommands() {
  const box = $("cmd");
  if (cmdPop.arg) renderThinkingArgs(box);
  else box.replaceChildren(...cmdPop.items.map((c, i) => {
    const off = c.session && !current; // (listed by /help only) picking it says it needs a session
    const o = el("div", off ? "mn-opt cmd-opt cmd-off" : "mn-opt cmd-opt");
    if (off) o.setAttribute("aria-disabled", "true");
    o.id = `cm-${i}`;
    o.setAttribute("role", "option");
    o.setAttribute("aria-selected", String(i === cmdPop.pick));
    o.dataset.i = String(i);
    const name = el("span", "cmd-name");
    name.append(markedText(document, `/${c.name}`, c.hits.map((h) => h + 1)));
    o.append(name);
    if (c.server) {
      // a template / skill: its own hint and description (the file's), and what it is
      const hint = c.argumentHint || (c.kind === "skill" ? t("cmd.skillArgs") : "");
      if (hint) o.append(el("span", "cmd-args", hint));
      o.append(el("span", "cmd-kind", t(c.kind === "skill" ? "cmd.kindSkill" : "cmd.kindTemplate")));
      if (c.description) o.append(el("span", "cmd-desc", c.description));
    } else {
      if (c.args) o.append(el("span", "cmd-args", t(`cmd.${c.name}.args`)));
      o.append(el("span", "cmd-desc", t(`cmd.${c.name}`)));
    }
    return o;
  }));
  box.hidden = false;
  text.setAttribute("aria-controls", "cmd");
  text.setAttribute("aria-expanded", "true");
  if (cmdPop.items.length) text.setAttribute("aria-activedescendant", `cm-${cmdPop.pick}`); else text.removeAttribute("aria-activedescendant");
  const on = box.querySelector(`#cm-${cmdPop.pick}`);
  if (on && on.scrollIntoView) on.scrollIntoView({ block: "nearest" });
}
App.on("relocalize", () => { if (cmdPop) renderCommands(); }, 250); // the / popup's descriptions
/** Puts "/name" (and a space for its argument) into the box. */
function fillCommand(c) {
  text.value = commandText(c);
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
  autosize(); syncComposer(); scheduleDraft();
  updateCommands();
}
/** A picked "/thinking" list entry (Stage 3.6h): its text goes into the box; `run` sends it (the command runs). */
function chooseArg(it, run) {
  if (!it) return;
  text.value = it.fill;
  text.focus();
  text.setSelectionRange(text.value.length, text.value.length);
  autosize(); syncComposer(); scheduleDraft();
  if (run) { closeCommands(); $("form").requestSubmit(); } else updateCommands();
}
/** A picked command: one that takes an argument waits for it, the others run at once (through the form's submit). */
function chooseCommand(c) {
  if (!c) return;
  if (c.session && !current) { notice(() => t("cmd.needSession", { name: c.name }), "info"); return; }
  fillCommand(c);
  if (!c.args) { closeCommands(); $("form").requestSubmit(); }
}
/** The composer's keys while the popup shows: true when the key was the popup's. */
function commandKey(e) {
  if (!cmdPop || $("cmd").hidden || e.isComposing || e.keyCode === 229 || e.altKey || e.ctrlKey || e.metaKey) return false;
  const n = cmdPop.items.length, c = cmdPop.items[cmdPop.pick];
  if (e.key === "Escape") { e.preventDefault(); cmdClosedFor = text.value; closeCommands(); return true; }
  if (!n) return false; // (a "/thinking" note with nothing to pick: Enter sends as typed)
  if (cmdPop.arg && (e.key === "Tab" || e.key === "Enter") && !e.shiftKey) {
    if (e.key === "Enter" && text.value.trim() === c.fill) return false; // typed out: sent as typed
    e.preventDefault(); chooseArg(c, e.key === "Enter"); return true;
  }
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    cmdPop.pick = (cmdPop.pick + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    renderCommands();
    return true;
  }
  if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); fillCommand(c); return true; }
  // Enter picks, unless the picked name is typed out already: then it is sent as typed (and runs)
  if (e.key === "Enter" && !e.shiftKey && !commandTyped(text.value, c)) { e.preventDefault(); chooseCommand(c); return true; }
  return false;
}
// mousedown keeps the focus (and a phone its keyboard); the pick waits for the click, as in the @ popup
$("cmd").addEventListener("mousedown", (e) => e.preventDefault());
$("cmd").addEventListener("click", (e) => {
  const o = e.target.closest && e.target.closest(".cmd-opt");
  if (o && cmdPop) { const it = cmdPop.items[Number(o.dataset.i)]; if (cmdPop.arg) chooseArg(it, true); else chooseCommand(it); }
});
/** POST the open session's model choice (body as the model menu's) and keep its answer. */
async function commandModel(sid, body) {
  const r = await api(`/api/sessions/${sid}/model`, { method: "POST", body: JSON.stringify(body) });
  if (sid === current) { sessionGen++; sessionInfo = { sid, ...r }; }
  syncReady();
  return r;
}
/** Opens the model menu (when closed) on the composer's model chip, with its search set to `q` when it shows one. */
function commandModelMenu(q) {
  if ($("model-menu").hidden) openModelMenu();
  if (q && !$("model-search").hidden) { $("model-q").value = q; renderModelMenu(); }
}
/** A request that failed (the error text function the context dialogs' requests return) as a thrown error. */
async function orThrow(p) { const why = await p; if (why) throw Object.assign(new Error("failed"), { why }); }
/**
 * What each command does (Stage 3.2b: App.command registrations, lib.js commandRegistry; COMMAND_RUN before), with its
 * argument ("" for none) and the open session's id. It returns nothing when done, a function giving the text of why it
 * did nothing (an info notice; the text stays in the box), or throws when a request failed (its `why` text, else the
 * request's error). A feature's command registers its runner next to its own code (an app.d fragment too).
 */
App.command("compact", (arg, sid) => orThrow(runCompact(sid, arg)));
App.command("reset", (arg, sid) => orThrow(runReset(sid, arg)));
App.command("instructions", (arg, sid) => editInstructions(sid));
App.command("model", async (arg, sid) => {
  if (!arg) { commandModelMenu(""); return; }
  if (chipRef().pinned) return () => t("cmd.modelPinned");
  if (arg.toLowerCase() === "default") { await commandModel(sid, { follow: true }); notice(() => t("cmd.modelFollow"), "info"); return; }
  const rows = await loadModels();
  const c = chipRef(), found = matchModels(rows, arg, c.ref && c.ref.provider);
  if (!found.length) return () => t("cmd.noModel", { query: arg });
  if (found.length > 1) { commandModelMenu(arg); return; } // several: the menu, searching for them
  const ref = { provider: found[0].provider, modelId: found[0].id };
  await commandModel(sid, ref);
  renderChip();
  notice(() => t("cmd.modelSet", { model: modelRefLabel(ref, modelRows) }), "info");
});
App.command("thinking", async (arg, sid) => {
  if (!arg) { commandModelMenu(""); return; }
  const c = chipRef();
  if (c.pinned) return () => t("cmd.modelPinned");
  const rows = await loadModels(), m = findModel(c.ref);
  const levels = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const label = modelRefLabel(c.ref, rows);
  if (!c.ref || levels.length < 2) return () => t("cmd.noThinking", { model: label });
  const level = thinkingFor(levels, arg);
  if (!level) return () => t("cmd.badLevel", { levels: levels.join(", ") });
  await commandModel(sid, { provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: level });
  renderChip();
  notice(() => t("cmd.thinkingSet", { level: thinkingLabel(level) }), "info");
});
App.command("stop", () => { if (!busy && !compacting && !queuedCount) return () => t("cmd.notWorking"); stop(); });
App.command("changes", (arg, sid) => { bridgeCall("changesOpen", sid); }); // (web/features/changes, Stage 8.3e)
// (plan mode and goals: web/features/plan since Stage 8.6h)
App.command("plan", async (arg, sid) => {
  const on = planToggle(arg, bridgeCall("planOn", sid));
  if (on === null) return () => t("cmd.planArgs");
  await bridgeCall("setPlan", sid, on);
});
// /until <command>: set the goal; /until alone opens the goal editor (its current command, or empty)
App.command("until", async (arg, sid) => {
  if (!String(arg ?? "").trim()) { bridgeCall("editGoal", sid); return; }
  await bridgeCall("postGoal", sid, { command: arg });
});
App.command("export", (arg, sid) => bridgeCall("exportSession", knownSessions().find((s) => s.id === sid) || { id: sid, title: rawTitleFromState(lastState) || "" }));
// the popup lists them all, with what they do (without a session too: those needing one are marked off)
App.command("help", () => { cmdClosedFor = null; cmdAll = !current; fillCommand({ name: "" }); });
/** Runs a parsed command typed as `typed`; the box is emptied when it worked and still holds that text. */
async function runCommand(cmd, typed) {
  closeCommands();
  closeMention();
  const sid = current;
  if (cmd.command.session && !sid) { notice(() => t("cmd.needSession", { name: cmd.name }), "info"); return; }
  // a message (or another command) is still being sent: /stop stops at once, the others say to wait
  if (sending) {
    if (cmd.name !== "stop") { notice(() => t("cmd.busy", { name: cmd.name }), "info"); return; }
    const not = App.commandRun("stop")(cmd.arg, sid);
    if (not) notice(not, "info"); else clearCommandText(sid, typed);
    return;
  }
  sending = true;
  syncComposer();
  clearNotice();
  let not = null;
  try { not = await App.commandRun(cmd.name)(cmd.arg, sid); }
  catch (err) {
    // (a 401 shows the login form instead)
    if (!loggedOut(err)) { const why = err.why || (() => requestErrorText(err.code, err.message, err.params)); notice(() => t("cmd.failed", { name: cmd.name, error: why() })); }
    return;
  } finally { sending = false; syncComposer(); }
  if (not) { notice(not, "info"); return; }
  clearCommandText(sid, typed);
}
/** A command typed as `typed` in session `sid` worked: its text leaves that session's box and stored draft. */
function clearCommandText(sid, typed) {
  if (current !== sid) {
    // switched away meanwhile: the composer is another session's now; only sid's parked copy goes, if it is the command
    if (sid && texts.get(sid) === typed) {
      texts.delete(sid);
      if (draftFor === sid) { clearTimeout(draftTimer); draftFor = undefined; }
      writeDraft(store(), sid, "");
      setPastes(sid, {});
    }
    return;
  }
  if (text.value !== typed) return; // replaced meanwhile (/help, typing)
  text.value = "";
  closeCommands(); // (the session's template list may have arrived while it ran and opened the popup on "/name" again)
  autosize(); syncComposer();
  browsing = null;
  if (draftFor === sid) { clearTimeout(draftTimer); draftFor = undefined; }
  writeDraft(store(), sid, "");
  setPastes(sid, {});
}

/**
 * A known "/name" runs in the app instead of being sent (slash commands); anything else, "/usr/bin/x" too, is a message.
 * The composer's first "submit" handler (Stage 3.0o), so before the sending check: /stop works while a message is on its
 * way, the others say why they wait (runCommand). (`full`: the pasted text put back: "/schedule in 1h [Pasted #1: …]"
 * schedules the text; `value`, the box's own text, is what clears it.)
 */
function submitCommand({ value, full }) {
  const command = parseCommand(full);
  return command ? runCommand(command, value) : false;
}
App.on("submit", submitCommand, 100);
