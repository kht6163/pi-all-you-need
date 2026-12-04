// (Stage 8.9a, D437) web/lib/core.ts's plan / hook / launcher helpers the panes use: none of it is on the first screen
// (a pane's or a lazy chunk's; the bundle keeps a module whole in one chunk, so the first screen's helpers are in other
// core-*.ts modules). core.ts holds the lib's window, the export object and the i18n lookup (t); each core-*.ts's
// install puts its names on PiaynLib (web/lib/index.ts, tests only).

/**
 * Whether the plan is there to approve: plan mode is on, the session is idle with nothing queued, and an answer came
 * after plan mode went on (state.plan.at) and after `keptAt` (the newest answer when the user chose "Keep planning").
 */
export function planProposed(state: any, keptAt: any) {
  const plan = state && state.plan;
  if (!plan || plan.on !== true || state.busy || state.compacting) return false;
  const items = Array.isArray(state.items) ? state.items : [];
  if (items.some((i: any) => i && i.queued)) return false;
  const at = latestAnswerAt(items);
  return at !== undefined && at > (Number(plan.at) || 0) && at > (Number(keptAt) || 0);
}
/**
 * When the newest stored answer came, or undefined: only when the run ended with it, i.e. the last item (thinking
 * aside) is an assistant text with a time. A run that stopped partway ends with a tool call, an error / Stopped /
 * cut-off note or the user's message: the text before its tool call is not a finished plan.
 */
export function latestAnswerAt(items: any) {
  for (let i = (items || []).length - 1; i >= 0; i--) {
    const it = items[i];
    if (it && it.type === "thinking") continue;
    return it && it.type === "assistant" && !it.queued && typeof it.at === "number" ? it.at : undefined;
  }
  return undefined;
}


/**
 * The log's item types (Stage 3.0n): what builds and fills a row of each `item.type`, registered by the feature that
 * shows it instead of a branch in app.js's makeItem / fillItem. Returns { itemType(type, spec), itemTypeOf(type),
 * itemTypes() }: spec is { fill(n, item), make?(item, key, parent) } (make returns the new node, filled; without one
 * the row is a plain <div> filled by fill). itemTypeOf gives the spec of `type`, or the `fallback` type's spec for a
 * type nobody registered (any value: a Map, so "constructor" or undefined is unknown too). Registering a type twice
 * throws: two features (branches) taking the same type would otherwise override each other silently.
 */
export function itemTypeRegistry(fallback: any) {
  const types = new Map(); // type -> { make, fill }
  return {
    itemType(type: any, spec: any) {
      if (typeof type !== "string" || !type) throw new TypeError("item type: the type must be a non-empty string");
      if (types.has(type)) throw new Error(`item type ${type}: registered twice`);
      if (!spec || typeof spec.fill !== "function") throw new TypeError(`item type ${type}: fill must be a function`);
      if (spec.make !== undefined && typeof spec.make !== "function") throw new TypeError(`item type ${type}: make must be a function`);
      types.set(type, { make: spec.make, fill: spec.fill });
    },
    itemTypeOf: (type: any) => types.get(type) || types.get(fallback),
    /** The registered types, in registration order (tests). */
    itemTypes: () => [...types.keys()],
  };
}
/** The label split at the matched indexes: [[text, matched]], adjacent letters of one kind joined. */
export function markHits(label: any, hits: any) {
  const s = String(label ?? ""), on = new Set(hits || []), out = [];
  for (let i = 0; i < s.length; i++) {
    const m = on.has(i), last: any = out[out.length - 1];
    if (last && last[1] === m) last[0] += s[i]; else out.push([s[i], m]);
  }
  return out;
}
/** A SHORTCUTS keys text as chips: [[text, isKey]] ("Mod" named for the platform; "…" plain). */
export function shortcutKeys(keys: any, mac: any) {
  return String(keys).split(" ").map((k) => (k === "…" ? [k, false] : [k === "Mod" ? (mac ? "⌘" : "Ctrl") : k, true]));
}

export function install(root: any): void {
  const api = root.PiaynLib;
  Object.assign(api, { planProposed, latestAnswerAt });
  Object.assign(api, { itemTypeRegistry });
  Object.assign(api, { markHits, shortcutKeys });
}
