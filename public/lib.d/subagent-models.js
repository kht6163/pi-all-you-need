"use strict";
// Settings > Models' card "Subagent and team member models" (Stage 3.4r, D111; public/app.d/subagent-models.js draws
// it): the owner's list of models a subagent or a team member may run on besides its session's own
// (GET / POST /api/settings/subagent-models, src/features/subagent-models.ts). The rows the card shows and its summary
// line, and the list's error code (an addition the registry does not know answers unknown_model, already registered).
(function (root) {
  const api = root.PiaynLib;
  api.registerErrors({ bad_subagent_models: "sml.err.bad" });

  /**
   * The card's rows: `groups` the models of GET /api/models by provider (as the other model lists, no Favorites group),
   * each row {key, name, sub, on, locked} (locked: unchecked while the list is full: an addition would be refused);
   * only the rows matching `query` (filterModelRows). `gone`: listed keys no model row has now (a signed-out provider,
   * a refresh that dropped it), each {key, on: true}, shown so they can be removed. `count`: how many are allowed.
   */
  function subagentModelRows(models, allowed, query, max) {
    const on = new Set(Array.isArray(allowed) ? allowed.filter((k) => typeof k === "string") : []);
    const rows = Array.isArray(models) ? models.filter((m) => m && typeof m.provider === "string" && typeof m.id === "string") : [];
    const full = Number.isSafeInteger(max) && max > 0 && on.size >= max;
    const keep = api.filterModelRows(rows, query || "");
    const have = new Set(rows.map((m) => api.modelKey(m.provider, m.id)));
    const groups = [];
    for (const g of api.groupModelRows(rows, [])) {
      const ms = g.models.filter((m) => keep.has(api.modelKey(m.provider, m.id)));
      if (!ms.length) continue;
      groups.push({
        provider: g.provider, label: g.label,
        rows: ms.map((m) => {
          const key = api.modelKey(m.provider, m.id), txt = api.modelRowText(m, false), yes = on.has(key);
          return { key, name: txt.label, sub: key, on: yes, locked: !yes && full };
        }),
      });
    }
    const words = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
    const gone = [...on].filter((k) => !have.has(k) && words.every((w) => k.toLowerCase().includes(w))).map((key) => ({ key, on: true }));
    return { groups, gone, count: on.size, full };
  }
  /** The card's summary line: {key, params} for t() — none allowed, or how many and the first names (model rows' names). */
  function subagentModelsSummary(allowed, models) {
    const list = Array.isArray(allowed) ? allowed.filter((k) => typeof k === "string") : [];
    if (!list.length) return { key: "sml.none", params: {} };
    const rows = Array.isArray(models) ? models : [];
    const name = (k) => {
      const i = k.indexOf("/");
      return i > 0 ? api.modelRefLabel({ provider: k.slice(0, i), modelId: k.slice(i + 1) }, rows) : k;
    };
    const names = list.slice(0, 3).map(name).join(", ") + (list.length > 3 ? ", …" : "");
    return { key: "sml.some", params: { count: list.length, names } };
  }
  Object.assign(api, { subagentModelRows, subagentModelsSummary });
})(typeof window !== "undefined" ? window : globalThis);
