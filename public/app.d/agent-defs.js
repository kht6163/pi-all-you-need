// ---- Agent definitions (Stage 3.9l, D174; the wiki's mockup "agent-defs") ----------------------------------------
// Settings > Agent definitions is React since Stage 8.2i (web/features/agent-defs: the list, the editor, GET / PUT /
// DELETE /api/agents). Here what stays with the composer and the transcript:
// - `event: agents {scope}` (a save or delete anywhere): the @ lists ask again, the tab's open view reloads
//   (bridgeCall("agentDefsReload"); not under an open editor).
// - The composer's @ list (hook "mentionItems"): the definitions the open session may call, above the files, at the
//   start of the text only; a pick writes "@<name> ", and sending "@<name> <work>" starts it (the server, src/server.ts).
// - A person's call shows as their message ("agent-call" item) before its spawn card (app.d/subagents.js names the
//   definition a child came from and what the call replaced).
// The tab gets app.d/mcp-listbox.js's mcpSelect (its two pickers) and agMentionsClear (a save or delete there) through
// app.d/bridge.js's legacy (this file loads before bridge.js).
const { agentMatches } = window.PiaynLib;
function onAgentsEvent() {
  agMentionCache.clear();
  bridgeCall("agentDefsReload");
}
App.onSse("agents", onAgentsEvent, { stream: "both", order: 174 }); // a definition saved or deleted (Stage 3.9l)

// ---- the composer's @: the definitions the open session may call (GET /api/sessions/<id>/agents), above the files,
// only at the start of the text (the server starts "@<name> <work>" only there)
const AG_RECHECK_MS = 5000;
const agMentionCache = new Map(); // sid -> { list, at, loading, memo: Map(query -> items) }
function agMentionList(sid) {
  let c = agMentionCache.get(sid);
  if (c && (c.loading || Date.now() - c.at < AG_RECHECK_MS)) return c;
  const keep = c ? c.list : null;
  c = { list: keep, at: Date.now(), loading: true, memo: new Map() };
  agMentionCache.set(sid, c);
  api(`/api/sessions/${sid}/agents`).then((r) => {
    c.list = Array.isArray(r.agents) ? r.agents.filter((a) => a && typeof a.name === "string" && typeof a.description === "string") : [];
  }, () => { if (!c.list) c.list = []; }).finally(() => {
    c.loading = false; c.at = Date.now(); c.memo = new Map();
    if (mention && mention.sid === sid) updateMention();
  });
  return c;
}
function agMentionItems({ sid, m }) {
  if (!sid || m.start !== 0) return null;
  const c = agMentionList(sid);
  if (!c.list || !c.list.length) return null;
  const hit = c.memo.get(m.query);
  if (hit) return hit;
  const items = agentMatches(c.list, m.query).map((a) => ({
    key: `agent:${a.name}`, label: t("mention.agents"), written: `@${a.name}`,
    fill: (o) => {
      o.classList.add("ag-mn");
      o.append(icon("sparkle", "mn-icon ag-mn-icon"));
      const name = el("span", "mn-name");
      name.append(markedText(document, a.name, Array.from({ length: m.query.length }, (_, k) => a.at + k)));
      o.append(name, el("span", "cmd-desc ag-mn-desc", a.description), el("span", "cmd-kind", t(a.scope === "global" ? "agents.scope.global" : "agents.scope.project")));
      o.title = `@${a.name} · ${a.description}`;
    },
  }));
  c.memo.set(m.query, items);
  return items;
}
App.on("mentionItems", agMentionItems, 100);
App.on("sessionForget", (id) => agMentionCache.delete(String(id)), 76);

// ---- a person's "@<agent> <work>" in the transcript: their words (the name as a chip) before the spawn card
function fillAgentCall(n, item) {
  n.className = "msg-user ag-call";
  const b = el("div", "bubble");
  const text = String(item.text || ""), at = `@${item.agent}`;
  if (text.startsWith(at)) { b.append(el("span", "ag-at", at), document.createTextNode(text.slice(at.length))); }
  else b.textContent = text;
  n.replaceChildren(b);
}
App.itemType("agent-call", { fill: fillAgentCall });
