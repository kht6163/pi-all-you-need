// (Stage 8.8w2, D432) What the first screen takes of agent-defs.ts (its registrations and the names the page's eager modules
// read), apart, so the bundle's main chunk does not hold the rest of agent-defs.ts (a chunk takes a module whole); agent-defs.ts
// imports these back and exports them as before.
import { registerSettingsTab } from "./core-models";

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

/** (Stage 8.8w2) index.ts's install: the registrations (agent-defs.ts's install puts the names on the object). */
export function install(_root: any): void {
  register();
}
