// Agent definitions (Stage 3.9l, D174; src/agent-defs.ts, src/features/agent-defs.ts): the subagents and team members the
// user defines ahead, global ($PIAYN_HOME/agents) or a project's (.piayn/agents). The tab (after Subagents & team) and
// the helpers public/app.d/agent-defs.js renders with: a definition from the server, the editor's
// draft and its body, the card's chips, the composer's @ matches.
import { registerSettingsTab } from "./core";
const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
const USES = ["subagent", "team"], LOCKS = ["model", "thinking", "toolset", "instructions"];
/** One definition from the server (a malformed one is null). */
export function agentDef(d: any) {
  if (!d || typeof d.name !== "string" || !NAME.test(d.name) || typeof d.description !== "string") return null;
  const use = Array.isArray(d.use) ? USES.filter((u) => d.use.includes(u)) : USES.slice();
  return {
    name: d.name, description: d.description,
    model: typeof d.model === "string" ? d.model : "", thinking: typeof d.thinking === "string" ? d.thinking : "",
    toolset: d.toolset === "read-only" ? "read-only" : "all",
    use: use.length ? use : USES.slice(), lock: Array.isArray(d.lock) ? LOCKS.filter((l) => d.lock.includes(l)) : [],
    instructions: typeof d.instructions === "string" ? d.instructions : "",
    ...(d.shadowed === true ? { shadowed: true } : {}),
  };
}
/** GET /api/agents's answer, checked: { scope, where, defs, broken, truncated, inherited (a project's view; [] for global), levels }. */
export function agentDefsView(r: any) {
  const list = (x: any) => (Array.isArray(x) ? x.map(agentDef).filter(Boolean) : []);
  return {
    scope: typeof r?.scope === "string" ? r.scope : "global", where: typeof r?.where === "string" ? r.where : "",
    defs: list(r?.defs), inherited: list(r?.inherited), truncated: r?.truncated === true,
    broken: Array.isArray(r?.broken) ? r.broken.filter((b: any) => typeof b?.file === "string").map((b: any) => ({ file: b.file, error: String(b.error ?? "") })) : [],
    levels: Array.isArray(r?.levels) ? r.levels.filter((l: any) => typeof l === "string") : ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
    limits: { description: Number(r?.limits?.description) || 200, instructions: Number(r?.limits?.instructions) || 32000 },
  };
}
/** A new definition's draft (or a copy of `d` under a free name). */
export function agentDraft(d: any, taken: any = () => false) {
  if (!d) return { name: "", description: "", model: "", thinking: "", toolset: "all", use: USES.slice(), lock: [], instructions: "" };
  let name = d.name;
  for (let i = 2; taken(name) && i < 100; i++) name = `${d.name.slice(0, 40 - String(i).length - 1)}-${i}`;
  return { ...d, name, use: d.use.slice(), lock: d.lock.slice() };
}
/** What PUT sends for a draft (empty model / thinking: the caller's). */
export function agentDefBody(d: any) {
  return { name: d.name.trim(), description: d.description.trim(), model: d.model || "", thinking: d.thinking || "", toolset: d.toolset, use: d.use.slice(), lock: d.lock.slice(), instructions: d.instructions };
}
/** Why a draft cannot be saved yet (an i18n key), or "". */
export function agentDraftProblem(d: any) {
  if (!NAME.test(d.name.trim())) return "agents.badName";
  if (!d.description.trim()) return "agents.needDescription";
  if (!d.use.length) return "agents.needUse";
  return "";
}
/** The chips a card shows: [kind, text-key, params] (app.d renders them). */
export function agentChips(d: any) {
  const c: [string, string, any][] = [];
  c.push(d.model ? ["model", "", { model: d.model }] : ["model-parent", "agents.chip.parentModel", {}]);
  if (d.thinking) c.push(["thinking", "agents.chip.thinking", { level: d.thinking }]);
  c.push(d.toolset === "read-only" ? [d.lock.includes("toolset") ? "ro-locked" : "ro", d.lock.includes("toolset") ? "agents.chip.readOnlyLocked" : "agents.chip.readOnly", {}] : ["all", "agents.chip.allTools", {}]);
  c.push(["use", d.use.length === 2 ? "agents.chip.useBoth" : d.use[0] === "subagent" ? "agents.chip.useSubagent" : "agents.chip.useTeam", {}]);
  const other = d.lock.filter((l: any) => l !== "toolset");
  if (other.length) c.push(["lock", "agents.chip.locks", { what: other.join(", ") }]);
  return c;
}
/** The composer's @ matches among `list` ([{name, description, scope}]) for `query`: names that start with it first, then containing it. */
export function agentMatches(list: any, query: any) {
  const q = String(query || "").toLowerCase();
  const a = [], b = [];
  for (const x of list) {
    const i = x.name.indexOf(q);
    if (i === 0) a.push({ ...x, at: 0 }); else if (i > 0) b.push({ ...x, at: i });
  }
  return [...a, ...b].slice(0, 20);
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("agent-defs", "models"); // (lib.d/subagent-models.js, loaded after this file, puts agent-models right after models: this tab ends up after it)
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
  Object.assign(api, { agentDef, agentDefsView, agentDraft, agentDefBody, agentDraftProblem, agentChips, agentMatches });
}
