// ---- slash commands (Stage 2.5d; Stage 8.7c: the popup, the run and the submit hook are web/features/composer/commands.ts,
// the registry web/core/commands.ts): what stays here is what reads this page's model state - the built-in runners that
// change the session's model or open the model menu (app.js's), and the "/thinking <level>" list's rows (thinkingArgs).
/**
 * "/thinking " and a level being typed (Stage 3.6h, D129): the rows the popup lists for `partial` — the levels the chip's
 * model takes (its head names the model; each level's id, what it does, the current one marked), filtered by what is
 * typed. A model without levels: why, and the models that have them (starred first; picking one fills "/model
 * provider/id"). A pinned model: only why. null while the model list is not here yet (it is loaded, then `again`).
 */
function thinkingArgs(partial, again) {
  if (!modelRows) { loadModels().then(again, () => {}); return null; }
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
  return { head: t("think.listHead", { model }), note, items };
}
/** POST the open session's model choice (body as the model menu's) and keep its answer. */
async function commandModel(sid, body) {
  const r = await api(`/api/sessions/${sid}/model`, { method: "POST", body: JSON.stringify(body) });
  if (sid === current) { sessionGen = sessionGen + 1; sessionInfo = { sid, ...r }; } // (store-backed, Stage 8.7d)
  syncReady();
  return r;
}
/** Opens the model menu (when closed) on the composer's model chip, with its search set to `q` when it shows one. */
function commandModelMenu(q) {
  if ($("model-menu").hidden) openModelMenu();
  if (q && !$("model-search").hidden) bridgeCall("modelMenuQuery", q); // (the menu: web/features/model-chip, Stage 8.7d)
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
