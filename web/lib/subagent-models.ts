// Settings > Subagents & team (Stage 3.8k, D153; first a card of Settings > Models, Stage 3.4r, D111;
// web/features/subagent-models draws it, React since Stage 8.2g): the owner's list of models a subagent or a team member may run on besides
// its session's own (GET / POST /api/settings/subagent-models, src/features/subagent-models.ts). Its tab (after
// "models"), the chips of the allowed models, the rows of the add card, the tab's badge count, and the list's error code
// (an addition the registry does not know answers unknown_model, already registered).
import { registerErrors } from "./core-errors";
import { filterModelRows, groupModelRows, modelKey, modelRowText, registerSettingsTab } from "./core-models";
/** The listed keys: strings only, each once, in the list's order. */
const listed = (allowed: any) => [...new Set(Array.isArray(allowed) ? allowed.filter((k) => typeof k === "string") : [])];

/**
 * The add card's rows: `groups` the models of GET /api/models by provider (as the other model lists, no Favorites group),
 * each row {key, name, sub, on, locked} (locked: unchecked while the list is full: an addition would be refused);
 * only the rows matching `query` (filterModelRows). `gone`: listed keys no model row has now (a signed-out provider,
 * a refresh that dropped it), each {key, on: true} (shown as chips, removable). `count`: how many are allowed.
 */
export function subagentModelRows(models: any, allowed: any, query: any, max: any) {
  const on = new Set(listed(allowed));
  const rows = Array.isArray(models) ? models.filter((m) => m && typeof m.provider === "string" && typeof m.id === "string") : [];
  const full = Number.isSafeInteger(max) && max > 0 && on.size >= max;
  const keep = filterModelRows(rows, query || "");
  const have = new Set(rows.map((m) => modelKey(m.provider, m.id)));
  const groups = [];
  for (const g of groupModelRows(rows, [])) {
    const ms = g.models.filter((m: any) => keep.has(modelKey(m.provider, m.id)));
    if (!ms.length) continue;
    groups.push({
      provider: g.provider, label: g.label,
      rows: ms.map((m: any) => {
        const key = modelKey(m.provider, m.id), txt = modelRowText(m, false), yes = on.has(key);
        return { key, name: txt.label, sub: key, on: yes, locked: !yes && full };
      }),
    });
  }
  const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  const gone = [...on].filter((k) => !have.has(k) && words.every((w) => k.toLowerCase().includes(w))).map((key) => ({ key, on: true }));
  return { groups, gone, count: on.size, full };
}
/**
 * The allowed models' chips, in the list's order: {key, name, provider, gone} — a model of GET /api/models: its name
 * (else its id) and its provider's name; a key no model row has now (`gone`): the key itself, no provider. `count`:
 * how many are allowed (the tab's badge; 0: no badge), `full`: the list holds `max`.
 */
export function subagentModelChips(models: any, allowed: any, max: any) {
  const keys = listed(allowed);
  const rows = Array.isArray(models) ? models.filter((m) => m && typeof m.provider === "string" && typeof m.id === "string") : [];
  const by = new Map(rows.map((m) => [modelKey(m.provider, m.id), m]));
  const chips = keys.map((key) => {
    const m = by.get(key);
    return m ? { key, name: m.name || m.id, provider: m.providerName || m.provider, gone: false } : { key, name: key, provider: "", gone: true };
  });
  return { chips, count: keys.length, full: Number.isSafeInteger(max) && max > 0 && keys.length >= max };
}
/**
 * The chip to focus once the one at `index` of `count` chips is removed: the next one (now at the same index), else
 * the one before; -1 when none is left (the search box gets the focus then).
 */
export const subagentChipFocus = (index: any, count: any) => (count <= 1 ? -1 : Math.min(index, count - 2));

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerErrors({ bad_subagent_models: "sml.err.bad" });
  registerSettingsTab("agent-models", "models");
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { subagentModelRows, subagentModelChips, subagentChipFocus });
}
