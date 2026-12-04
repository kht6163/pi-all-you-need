"use strict";
// ---- Settings > MCP: what the vanilla page keeps (Stage 3.7h, D142; the tab is React's since Stage 8.2c, D417) -------
// The tab (its view, cards, forms, the add card, the approve / accept dialogs) is web/features/mcp. Kept here: the
// page's streams are still vanilla (no SSE hub before 8.5/8.6) — `event: mcp`, the "mcp" switch's `event: extensions`
// and a stream's `open` go to the tab's store through bridgeCall —, the project header's ⋯ > MCP (that project's view),
// (a session's MCP tool card, toolCard 57: web/features/mcp/tool-card.tsx since Stage 8.6h). The listbox the vanilla
// fragments share is app.d/mcp-listbox.js. Registrations (design §8.5): headMenu 27, SSE mcp 77 / extensions 87 / open 97 (both streams).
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
function onMcpSwitch(ev) { const body = bridgeCall("extEventBody", ev); if (body) bridgeCall("mcpSwitch", body); } // (the body parsed once: web/features/extensions/shared.ts)
App.onSse("extensions", onMcpSwitch, { stream: "both", order: 87 }); // the "mcp" switch (Stage 3.7h)
/** A stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again. */
function onMcpStreamOpen() { bridgeCall("mcpStreamOpen"); }
App.onSse("open", onMcpStreamOpen, { stream: "both", order: 97 }); // a stream (re)opened (Stage 3.7h)
