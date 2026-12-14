// The slash commands that read the page's model state (Stage 8.8i, D429; was public/app.d/commands.js, Stage 2.5d,
// 3.2b, 3.6h, 8.7c): the built-in runners that change the session's model or open the model menu, the context dialogs'
// (compact, reset, instructions), stop, changes, plan, until, export, and the "/thinking <level>" list's rows
// (thinkingArgs). The popup, the run and the submit: web/features/composer/commands.ts; the registry:
// web/core/commands.ts (App.command). No React: web/core/early.ts puts pageModelCommands on window.PiaynLib (lib.js);
// app.js calls it once (the runners registered as app.d/commands.js did, after app.js) and lends thinkingArgs.
import { pageStores } from "../stores.ts";
import { matchModels, planToggle, reasoningModels, thinkingFor, thinkingOptions } from "../../lib/core-composer.ts";
import { modelRefLabel, thinkingLabel } from "../../lib/core-models.ts";
import { rawTitleFromState } from "../../lib/core-sessions.ts";
import { headMade } from "../page-head.ts";
import { $, meMade, t } from "./me.ts";
import { callPort } from "../ports.ts";
import { composerMade } from "./composer.ts";

export type PageCommandsEnv = {
  api: (path: string, init?: RequestInit) => Promise<any>;
  /** The session lists this tab has (app.js knownSessions). */
  knownSessions(): { id: string; title?: string }[];
};

/** Registers the runners on the page's App (app.js calls it once: a name registered twice throws) and returns thinkingArgs. */
export function pageModelCommands(env: PageCommandsEnv): { thinkingArgs: typeof thinkingArgs } {
  register(env);
  return { thinkingArgs };
}

const me = () => meMade()!;

/**
 * "/thinking " and a level being typed (Stage 3.6h, D129): the rows the popup lists for `partial` — the levels the chip's
 * model takes (its head names the model; each level's id, what it does, the current one marked), filtered by what is
 * typed. A model without levels: why, and the models that have them (starred first; picking one fills "/model
 * provider/id"). A pinned model: only why. null while the model list is not here yet (it is loaded, then `again`).
 */
export function thinkingArgs(partial: string, again: () => void) {
  const { models: modelRows, favorites: favoritesState } = pageStores().me.getState() as any;
  if (!modelRows) { me().loadModels().then(again, () => {}); return null; }
  const c: any = me().chipRef(), m: any = me().findModel(c.ref), model = c.ref ? modelRefLabel(c.ref, modelRows) : t("model.unset");
  const levels: string[] = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
  const hint = (lv: string) => { const k = `think.hint.${lv}`, v = t(k); return v === k ? "" : v; };
  let items: any[] = [], note: any = null;
  if (c.pinned) note = { text: t("cmd.modelPinned") };
  else if (levels.length > 1) {
    const now = c.level || "off";
    items = thinkingOptions(levels, partial).map((lv: string) => ({ fill: `/thinking ${lv}`, name: lv, label: "", desc: hint(lv), now: lv === now })); // (the id is its name: 3.6k)
  } else {
    note = { text: t("cmd.noThinking", { model }), sub: t("think.pickModel") };
    items = reasoningModels(modelRows, favoritesState).map((x: any) => ({
      fill: `/model ${x.provider}/${x.id}`, name: "/model", label: modelRefLabel({ provider: x.provider, modelId: x.id }, modelRows), desc: x.thinkingLevels.map(thinkingLabel).join(" · "), now: false,
    }));
    if (items.length) note.group = t("think.reasoningModels");
  }
  return { head: t("think.listHead", { model }), note, items };
}
/** POST the open session's model choice (body as the model menu's) and keep its answer. */
async function commandModel(env: PageCommandsEnv, sid: string, body: unknown) {
  const r = await env.api(`/api/sessions/${sid}/model`, { method: "POST", body: JSON.stringify(body) });
  const st = pageStores();
  if (sid === st.session.getState().sid) { const m = st.me.getState() as any; st.me.setState({ sessionModelGen: m.sessionModelGen + 1 } as any); st.me.setState({ sessionModel: { sid, ...r } } as any); } // (store-backed, Stage 8.7d)
  me().syncReady();
  return r;
}
/** Opens the model menu (when closed) on the composer's model chip, with its search set to `q` when it shows one. */
function commandModelMenu(q: string) {
  if ($("model-menu").hidden) me().openModelMenu();
  if (q && !$("model-search").hidden) callPort("modelMenuQuery", q); // (the menu: web/features/model-chip, Stage 8.7d)
}
/** A request that failed (the error text function the context dialogs' requests return) as a thrown error. */
async function orThrow(p: unknown) { const why = await p; if (why) throw Object.assign(new Error("failed"), { why }); }
const notice = (msg: () => string, kind?: string) => composerMade()!.notice(msg, kind);

/**
 * What each command does (Stage 3.2b: App.command registrations, lib.js commandRegistry; COMMAND_RUN before), with its
 * argument ("" for none) and the open session's id. It returns nothing when done, a function giving the text of why it
 * did nothing (an info notice; the text stays in the box), or throws when a request failed (its `why` text, else the
 * request's error). A feature's command registers its runner next to its own code.
 */
function register(env: PageCommandsEnv) {
  const command = (name: string, fn: (arg: string, sid: string, accepted?: () => void) => unknown) => headMade()!.App.command(name, fn);
  const session = () => pageStores().session.getState() as any;
  // (Stage 12.3h) its text leaves the box once the compaction runs (the answer waits up to 2.5 s for the outcome)
  command("compact", (arg, sid, accepted) => orThrow(callPort("runCompact", sid, arg, accepted)));
  command("reset", (arg, sid) => orThrow(callPort("runReset", sid, arg)));
  command("instructions", (arg, sid) => callPort("editInstructions", sid));
  command("model", async (arg, sid) => {
    if (!arg) { commandModelMenu(""); return; }
    if (me().chipRef().pinned) return () => t("cmd.modelPinned");
    if (arg.toLowerCase() === "default") { await commandModel(env, sid, { follow: true }); notice(() => t("cmd.modelFollow"), "info"); return; }
    const rows = await me().loadModels();
    const c: any = me().chipRef(), found = matchModels(rows, arg, c.ref && c.ref.provider);
    if (!found.length) return () => t("cmd.noModel", { query: arg });
    if (found.length > 1) { commandModelMenu(arg); return; } // several: the menu, searching for them
    const ref = { provider: found[0].provider, modelId: found[0].id };
    await commandModel(env, sid, ref);
    me().renderChip();
    notice(() => t("cmd.modelSet", { model: modelRefLabel(ref, (pageStores().me.getState() as any).models) }), "info");
  });
  command("thinking", async (arg, sid) => {
    if (!arg) { commandModelMenu(""); return; }
    const c: any = me().chipRef();
    if (c.pinned) return () => t("cmd.modelPinned");
    const rows = await me().loadModels(), m: any = me().findModel(c.ref);
    const levels: string[] = m && m.reasoning && Array.isArray(m.thinkingLevels) ? m.thinkingLevels : [];
    const label = modelRefLabel(c.ref, rows);
    if (!c.ref || levels.length < 2) return () => t("cmd.noThinking", { model: label });
    const level = thinkingFor(levels, arg);
    if (!level) return () => t("cmd.badLevel", { levels: levels.join(", ") });
    await commandModel(env, sid, { provider: c.ref.provider, modelId: c.ref.modelId, thinkingLevel: level });
    me().renderChip();
    notice(() => t("cmd.thinkingSet", { level: thinkingLabel(level) }), "info");
  });
  command("stop", () => { const st = session(); if (!st.busy && !st.compacting && !st.queuedCount) return () => t("cmd.notWorking"); composerMade()!.stop(); });
  command("changes", (arg, sid) => { callPort("changesOpen", sid); }); // (web/features/changes, Stage 8.3e)
  // (plan mode and goals: web/features/plan since Stage 8.6h)
  command("plan", async (arg, sid) => {
    const on = planToggle(arg, callPort("planOn", sid));
    if (on === null) return () => t("cmd.planArgs");
    await callPort("setPlan", sid, on);
  });
  // /until <command>: set the goal; /until alone opens the goal editor (its current command, or empty)
  command("until", async (arg, sid) => {
    if (!String(arg ?? "").trim()) { callPort("editGoal", sid); return; }
    await callPort("postGoal", sid, { command: arg });
  });
  command("export", (arg, sid) => callPort("exportSession", env.knownSessions().find((s) => s.id === sid) || { id: sid, title: rawTitleFromState(session().state) || "" }));
}
