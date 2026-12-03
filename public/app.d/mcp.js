"use strict";
// ---- Settings > MCP: what the vanilla page keeps (Stage 3.7h, D142; the tab is React's since Stage 8.2c, D417) -------
// The tab (its view, cards, forms, the add card, the approve / accept dialogs) is web/features/mcp. Kept here: the
// page's streams are still vanilla (no SSE hub before 8.5/8.6) — `event: mcp`, the "mcp" switch's `event: extensions`
// and a stream's `open` go to the tab's store through bridgeCall —, the project header's ⋯ > MCP (that project's view),
// and a session's MCP tool card (toolCard 57). The listbox the vanilla fragments share is app.d/mcp-listbox.js.
// Registrations (design §8.5): headMenu 27, SSE mcp 77 / extensions 87 / open 97 (both streams), toolCard 57.
const { mcpToolBadge } = window.PiaynLib;
/** The project header's "MCP" (headMenu 27): that project's view. */
function openMcp(pid) {
  bridgeCall("mcpOpen", pid);
  openSettings("mcp");
}
App.on("headMenu", (menu, p) => menu.item({ act: "mcp", icon: "server", label: "mcp.open", run: (p) => openMcp(p.id) }), 27);
/** `event: mcp` {rev, boot, config, instances, install}: the tab's store merges it (web/features/mcp/store.ts onEvent). */
function onMcpEvent(ev) { bridgeCall("mcpEvent", ev); }
App.onSse("mcp", onMcpEvent, { stream: "both", order: 77 }); // a server's config or state changed (Stage 3.7h)
/** `event: extensions`: the "mcp" switch turned on or off (the store reads its row). */
function onMcpSwitch(ev) { const body = extEventBody(ev); if (body) bridgeCall("mcpSwitch", body); }
App.onSse("extensions", onMcpSwitch, { stream: "both", order: 87 }); // the "mcp" switch (Stage 3.7h)
/** A stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again. */
function onMcpStreamOpen() { bridgeCall("mcpStreamOpen"); }
App.onSse("open", onMcpStreamOpen, { stream: "both", order: 97 }); // a stream (re)opened (Stage 3.7h)

// ---- a session's MCP tool cards (Stage 3.7i, D142; design §6.2 "the session view", the ToolCard board) -------------------------
/**
 * The "toolCard" hook (fillTool, after it rebuilt the card's summary): an MCP call — item.mcp, which the server takes from
 * the project's tool index from the call's start (Stage 3.7m: McpTools.cardOf, so a running, guard-blocked, stopped or
 * interrupted call has it too) and then from the result's details when they carry one (src/mcp/tools.ts mcpCardOf),
 * never parsed from the tool's name — shows the server icon, the server's own tool name as the verb, and
 * after it the badge "MCP · <server> · host" (a stdio server, on this computer) or "MCP · <server>" (HTTP), its sentence
 * as the title. A call with no item.mcp (no index entry and no details) keeps fillTool's icon and name, and only the
 * verb's layout class is added for a name starting mcp__ (layout only, nothing claimed from the name: a long namespaced
 * name gives way with an ellipsis instead of pushing the status off a phone's card). Text only (the names are the server's).
 */
function mcpToolCard(n, item) {
  const s = n.querySelector("summary");
  if (!s) return;
  const verb = s.querySelector(".verb");
  if (verb && typeof item?.name === "string" && item.name.startsWith("mcp__")) verb.classList.add("smc-tc-verb");
  const b = mcpToolBadge(item);
  if (!b || s.querySelector(".smc-tc")) return;
  const ti = s.querySelector(".ti");
  if (ti) ti.replaceWith(icon("server", "ti"));
  if (verb && b.tool) { verb.textContent = b.tool; verb.classList.add("smc-tc-verb"); verb.title = b.tool; }
  // the head ("MCP · <server>") gives way with an ellipsis, the tail ("· host") never (css.d/mcp.css)
  const pill = el("span", "pill smc-tc");
  pill.append(el("span", "smc-tc-a", b.head));
  if (b.tail) pill.append(el("span", "smc-tc-b", b.tail));
  pill.title = b.title;
  pill.dataset.host = b.host ? "1" : "0";
  const at = verb || s.querySelector(".ti");
  if (at) at.after(pill); else s.prepend(pill);
}
App.on("toolCard", mcpToolCard, 57);
