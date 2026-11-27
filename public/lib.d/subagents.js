"use strict";
// Subagents (Stage 3.2h; adapted from pi-pocket (MIT) web/ subagent views): the session state's children and parent
// link, read safely, and how a status or a report reads. The cards, the list and the parent link: public/app.d/subagents.js.
(function (root) {
  const api = root.PiaynLib;
  // (Stage 5.2b, D273: queued, asked and not yet at work)
  const STATUSES = ["working", "queued", "idle", "failed", "stopped", "deleted"];
  const REPORTS = ["answered", "failed", "stopped", "stalled"]; // ("stalled": the stall watch's word, Stage 5.0j)
  /**
   * The open session's children from its state (`subagents`), each {name, id, status, asked?, error?, model?, toolset?};
   * [] when none. model (Stage 3.4s): {provider, modelId} of a child on another model than the session's; toolset
   * (Stage 3.4v): "read-only" for a child spawned so (any other value is left out).
   */
  function subagentList(state) {
    const list = state && Array.isArray(state.subagents) ? state.subagents : [];
    const ref = (m) => m && typeof m.provider === "string" && m.provider && typeof m.modelId === "string" && m.modelId ? { provider: m.provider, modelId: m.modelId } : null;
    return list.filter((s) => s && typeof s.name === "string" && typeof s.id === "string" && /^\d{1,15}$/.test(s.id)).map((s) => ({
      name: s.name, id: s.id, status: STATUSES.includes(s.status) ? s.status : "idle",
      ...(typeof s.asked === "string" && s.asked ? { asked: s.asked } : {}),
      ...(typeof s.error === "string" && s.error ? { error: s.error } : {}),
      ...(ref(s.model) ? { model: ref(s.model) } : {}),
      ...(s.toolset === "read-only" ? { toolset: "read-only" } : {}),
    }));
  }
  /** The i18n key of a child's status (an unknown one reads as idle). */
  function subagentStatusKey(status) { return `sa.status.${STATUSES.includes(status) ? status : "idle"}`; }
  /** The i18n key of one report's outcome. */
  function subagentReportKey(status) { return `sa.reportStatus.${REPORTS.includes(status) ? status : "answered"}`; }
  /** The header pill's numbers: how many children are not deleted and how many work; null when none. */
  function subagentCounts(list) {
    const live = (list || []).filter((s) => s.status !== "deleted");
    return live.length ? { count: live.length, working: live.filter((s) => s.status === "working").length } : null;
  }
  /**
   * A child's link to its parent from its state (`subagentOf`): {sessionId, name, title (the parent's), ownTitle (its
   * own: its name until a rename), gone, toolset? ("read-only", Stage 3.4v)}, or null.
   */
  function subagentParent(state) {
    const p = state && state.subagentOf;
    if (!p || typeof p.sessionId !== "string" || !/^\d{1,15}$/.test(p.sessionId)) return null;
    return { sessionId: p.sessionId, name: String(p.name || ""), title: String(p.title || ""), ownTitle: String(p.ownTitle || ""), gone: p.gone === true, ...(p.toolset === "read-only" ? { toolset: "read-only" } : {}),
      ...(p.workflow && typeof p.workflow.run === "string" && /^wf\d{1,9}$/.test(p.workflow.run) && typeof p.workflow.node === "string" ? { workflow: { run: p.workflow.run, node: p.workflow.node.slice(0, 30) } } : {}) }; // (Stage 5.2l: a workflow node's)
  }
  // ---- (Stage 5.2c, D273; idea from oh-my-openagent's status line) how far a linked session's run has come
  const I18N = () => root.PiaynI18n;
  const tr = (key, params) => (I18N() ? I18N().t(key, params) : key);
  const whole = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0);
  /** One RunProgress as the server sent it (src/live-now.ts): {turns, tools, more, since (0: unknown), now (or null)}, or null. */
  function subagentProgress(p) {
    if (!p || typeof p !== "object") return null;
    const n = p.now;
    const now = !n || typeof n !== "object" ? null : typeof n.tool === "string" && n.tool ? { tool: n.tool, ...(typeof n.arg === "string" && n.arg ? { arg: n.arg } : {}) }
      : typeof n.text === "string" && n.text ? { text: n.text } : n.compacting === true ? { compacting: true } : n.limited === true ? { limited: true } : n.thinking === true ? { thinking: true } : null;
    return { turns: whole(p.turns), tools: whole(p.tools), more: p.more === true, since: Number.isSafeInteger(p.since) && p.since > 0 ? p.since : 0, now };
  }
  /** The open session's linked sessions' progress (state.linkedProgress, src/features/subagents.ts): {[id]: progress}. */
  function linkedProgressOf(state) {
    const lp = state && state.linkedProgress;
    const out = {};
    if (!lp || typeof lp !== "object") return out;
    for (const [id, p] of Object.entries(lp)) { const v = /^\d{1,15}$/.test(id) ? subagentProgress(p) : null; if (v) out[id] = v; }
    return out;
  }
  /**
   * What a working session does now, in words: the call and its argument, the words it writes, or a compaction, a
   * provider's limit, thinking; with no `now`, what it was asked (`asked`) or plain "working" (the board's line).
   */
  function subagentNowText(now, asked) {
    if (!now) return asked ? tr("sb.workingOn", { text: asked }) : tr("sb.working");
    if (now.tool) return now.arg ? `${now.tool} ${now.arg}` : now.tool;
    if (now.text) return now.text;
    return tr(now.compacting ? "sb.compacting" : now.limited ? "limits.board" : "sb.thinking");
  }
  /** A span short: "42s", "3m 05s", "1h 02m" (fmtElapsed); coarse (a line drawn once a minute): "<1m", "3m", "1h 02m". */
  function progressElapsed(ms, coarse) {
    if (!coarse) return api.fmtElapsed(ms);
    const m = Math.floor(Math.max(0, Number(ms) || 0) / 60000);
    return m < 1 ? "<1m" : m < 60 ? `${m}m` : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, "0")}m`;
  }
  /**
   * A progress line's parts, in order: {kind: "turn", text: "turn 4 (12 tools)"} (none while nothing answered: no turn
   * and no tool), {kind: "now", text} (what it does, when known), {kind: "elapsed", text} (from its run's start `since`,
   * by `now`'s clock; none when unknown). opts.coarse: the elapsed time in minutes. [] for no progress.
   */
  function subagentProgressText(p, now, opts = {}) {
    if (!p) return [];
    const out = [];
    if (p.turns || p.tools) {
      const tools = p.tools ? ` (${tr(p.more ? "sa.progress.toolsMore" : "sa.progress.tools", { count: p.tools })})` : "";
      out.push({ kind: "turn", text: `${tr("sa.progress.turn", { turns: p.more ? `${p.turns}+` : String(p.turns) })}${tools}` });
    }
    if (p.now) out.push({ kind: "now", text: subagentNowText(p.now) });
    if (p.since && Number.isFinite(now)) out.push({ kind: "elapsed", text: progressElapsed(now - p.since, opts.coarse) });
    return out;
  }
  /** The order of a group's counts: at work, waiting, then the finished ones. */
  const SUBAGENT_GROUP_ORDER = ["working", "queued", "done", "failed", "stopped"];
  /**
   * How many of `list` (items with a status: a subagent's, a team member's) are in each state, in GROUP_ORDER: idle
   * counts as done, deleted ones are left out, a zero count too: [{status, count}].
   */
  function subagentGroupCounts(list) {
    const c = {};
    for (const s of list || []) {
      const st = !s || s.status === "deleted" ? "" : s.status === "idle" || s.status === "done" ? "done" : SUBAGENT_GROUP_ORDER.includes(s.status) ? s.status : "";
      if (st) c[st] = (c[st] || 0) + 1;
    }
    return SUBAGENT_GROUP_ORDER.filter((k) => c[k]).map((k) => ({ status: k, count: c[k] }));
  }
  /** A group of cards longer than this folds its finished ones (Stage 5.2c). */
  const SUBAGENT_RUN_FOLD = 5;
  /**
   * Which cards of a group (in order, [{id, status}]) fold behind "+K done" while it is not opened: in a group longer
   * than RUN_FOLD, the finished ones (done / idle, stopped, deleted) but the first card (it holds the group's head);
   * those at work, waiting or failed never fold. [] for a shorter group.
   */
  function subagentRunFold(items) {
    const list = items || [];
    if (list.length <= SUBAGENT_RUN_FOLD) return [];
    return list.slice(1).filter((s) => s && ["idle", "done", "stopped", "deleted"].includes(s.status)).map((s) => s.id);
  }
  /**
   * (Stage 5.8l, D316) Counts in words, in `order`: "3 working · 1 queued · 2 done" from {state: count} (a zero or missing
   * one left out; "" for none), each as `scope`.count.<state> (sa.count.*; the board's own row: sb.count.*). The one copy: a
   * group's line (subagentGroupText), Running now's agents and the subagents board's rows.
   */
  function countsText(counts, order, scope = "sa") {
    return (order || []).filter((k) => !!counts && counts[k] > 0).map((k) => tr(`${scope}.count.${k}`, { count: counts[k] })).join(" · ");
  }
  /** Those counts ([{status, count}], subagentGroupCounts' or Running now's: one each, in that order) in words (countsText). */
  function subagentGroupText(counts) {
    const list = counts || [];
    return countsText(Object.fromEntries(list.map((c) => [c.status, c.count])), list.map((c) => c.status));
  }

  // Remove worktree while subagents of the session work in it (src/server.ts worktree route)
  api.registerErrors({ subagents_in_worktree: "err.subagents_in_worktree" });
  Object.assign(api, { subagentList, subagentStatusKey, subagentReportKey, subagentCounts, subagentParent, subagentProgress, linkedProgressOf, subagentNowText, subagentProgressText, subagentGroupCounts, subagentGroupText, countsText, subagentRunFold, SUBAGENT_GROUP_ORDER, SUBAGENT_RUN_FOLD });
})(typeof window !== "undefined" ? window : globalThis);
