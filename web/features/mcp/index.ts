// Settings > MCP as a React settings tab (Stage 8.2c, D417): drawn into index.html's #st-mcp, its pane fetched when the
// tab first shows; its data (store.ts) in this chunk. The page's streams' `event: mcp`, the "mcp" switch's `event:
// extensions` and a stream's `open` (SSE mcp 77, extensions 87, open 97, both streams), and the project header's ⋯ > MCP
// (headMenu 27: that project's view) are registered here (were app.d/mcp.js's until Stage 8.8j, D429). A session's MCP
// tool card: tool-card.tsx. "mcp" is the store itself (window.__piayn, tests).
import { hook, provide, sse } from "../../core/bridge.ts";
import { entry } from "../../core/entries.ts";
import { legacy } from "../../core/globals.ts";
import { settingsPane } from "../../core/settings.tsx";
import { extEventBody } from "../extensions/shared.ts";
import { mcpStore, onEvent, onStreamOpen, onSwitch, openMcp } from "./store.ts";
import { mcpToolCard } from "./tool-card.tsx";
import { withCss } from "../../core/css.ts";

settingsPane("mcp", () => withCss("mcp", import("./McpPane.tsx")));
provide("mcp", mcpStore);
// (Stage 8.6h) a session's MCP tool card (toolCard 57, was app.d/mcp.js mcpToolCard)
type Menu = { item: (o: object) => void };
const L = () => legacy() as { openSettings?: (tab: string) => void };
if (legacy().on) {
  hook("toolCard", 57, mcpToolCard);
  // the project header's "MCP": that project's view
  entry("headMenu", 27, (menu: Menu) => menu.item({ act: "mcp", icon: "server", label: "mcp.open", run: (p: { id: string }) => { openMcp(p.id); L().openSettings?.("mcp"); } }));
  sse("mcp", onEvent, 77); // a server's config or state changed (Stage 3.7h): the store merges it
  sse("extensions", (ev) => { const body = extEventBody(ev); if (body) onSwitch(body); }, 87); // the "mcp" switch (Stage 3.7h; the body parsed once)
  sse("open", () => onStreamOpen(), 97); // a stream (re)opened: an event sent while it was down is not replayed, so the tab, when it shows, loads again
}
