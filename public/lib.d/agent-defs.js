"use strict";
// Agent definitions (Stage 3.9l, D174; src/agent-defs.ts, src/features/agent-defs.ts): the subagents and team members the
// user defines ahead, global ($PIAYN_HOME/agents) or a project's (.piayn/agents). The tab (after Subagents & team), its
// error codes, and the helpers public/app.d/agent-defs.js renders with: a definition from the server, the editor's
// draft and its body, the card's chips, the composer's @ matches.
(function (root) {
  const api = root.PiaynLib;
  api.registerSettingsTab("agent-defs", "models"); // (lib.d/subagent-models.js, loaded after this file, puts agent-models right after models: this tab ends up after it)
  api.registerErrors({
    bad_agent_def: "err.bad_agent_def", bad_agent_scope: "err.bad_agent_scope", agent_def_exists: "err.agent_def_exists",
    agent_def_io: "err.agent_def_io", agent_call_empty: "err.agent_call_empty", agent_call_refused: "err.agent_call_refused",
    agent_call_attachments: "err.agent_call_attachments",
  });

  const NAME = /^[a-z0-9][a-z0-9-]{0,39}$/;
  const USES = ["subagent", "team"], LOCKS = ["model", "thinking", "toolset", "instructions"];
  /** One definition from the server (a malformed one is null). */
  function agentDef(d) {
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
  function agentDefsView(r) {
    const list = (x) => (Array.isArray(x) ? x.map(agentDef).filter(Boolean) : []);
    return {
      scope: typeof r?.scope === "string" ? r.scope : "global", where: typeof r?.where === "string" ? r.where : "",
      defs: list(r?.defs), inherited: list(r?.inherited), truncated: r?.truncated === true,
      broken: Array.isArray(r?.broken) ? r.broken.filter((b) => typeof b?.file === "string").map((b) => ({ file: b.file, error: String(b.error ?? "") })) : [],
      levels: Array.isArray(r?.levels) ? r.levels.filter((l) => typeof l === "string") : ["off", "minimal", "low", "medium", "high", "xhigh", "max"],
      limits: { description: Number(r?.limits?.description) || 200, instructions: Number(r?.limits?.instructions) || 32000 },
    };
  }
  /** A new definition's draft (or a copy of `d` under a free name). */
  function agentDraft(d, taken = () => false) {
    if (!d) return { name: "", description: "", model: "", thinking: "", toolset: "all", use: USES.slice(), lock: [], instructions: "" };
    let name = d.name;
    for (let i = 2; taken(name) && i < 100; i++) name = `${d.name.slice(0, 40 - String(i).length - 1)}-${i}`;
    return { ...d, name, use: d.use.slice(), lock: d.lock.slice() };
  }
  /** What PUT sends for a draft (empty model / thinking: the caller's). */
  function agentDefBody(d) {
    return { name: d.name.trim(), description: d.description.trim(), model: d.model || "", thinking: d.thinking || "", toolset: d.toolset, use: d.use.slice(), lock: d.lock.slice(), instructions: d.instructions };
  }
  /** Why a draft cannot be saved yet (an i18n key), or "". */
  function agentDraftProblem(d) {
    if (!NAME.test(d.name.trim())) return "agents.badName";
    if (!d.description.trim()) return "agents.needDescription";
    if (!d.use.length) return "agents.needUse";
    return "";
  }
  /** The chips a card shows: [kind, text-key, params] (app.d renders them). */
  function agentChips(d) {
    const c = [];
    c.push(d.model ? ["model", "", { model: d.model }] : ["model-parent", "agents.chip.parentModel", {}]);
    if (d.thinking) c.push(["thinking", "agents.chip.thinking", { level: d.thinking }]);
    c.push(d.toolset === "read-only" ? [d.lock.includes("toolset") ? "ro-locked" : "ro", d.lock.includes("toolset") ? "agents.chip.readOnlyLocked" : "agents.chip.readOnly", {}] : ["all", "agents.chip.allTools", {}]);
    c.push(["use", d.use.length === 2 ? "agents.chip.useBoth" : d.use[0] === "subagent" ? "agents.chip.useSubagent" : "agents.chip.useTeam", {}]);
    const other = d.lock.filter((l) => l !== "toolset");
    if (other.length) c.push(["lock", "agents.chip.locks", { what: other.join(", ") }]);
    return c;
  }
  /** The composer's @ matches among `list` ([{name, description, scope}]) for `query`: names that start with it first, then containing it. */
  function agentMatches(list, query) {
    const q = String(query || "").toLowerCase();
    const a = [], b = [];
    for (const x of list) {
      const i = x.name.indexOf(q);
      if (i === 0) a.push({ ...x, at: 0 }); else if (i > 0) b.push({ ...x, at: i });
    }
    return [...a, ...b].slice(0, 20);
  }
  /** "@<name> <work>" at the start of a message: the definition's name, else null (lib's twin of the server's check). */
  function agentCallName(text) {
    const m = /^@([a-z0-9][a-z0-9-]{0,39})(?=\s|$)/.exec(String(text || ""));
    return m ? m[1] : null;
  }
  Object.assign(api, { agentDef, agentDefsView, agentDraft, agentDefBody, agentDraftProblem, agentChips, agentMatches, agentCallName });
})(typeof window !== "undefined" ? window : globalThis);
