// Settings > MCP as a React settings tab (Stage 8.2c, D417): drawn into index.html's #st-mcp, its pane fetched when the
// tab first shows; its data (store.ts) in this chunk. What the vanilla page calls (app.d/mcp.js, mcp-listbox.js through
// bridgeCall): the streams' `event: mcp`, the "mcp" switch's `event: extensions` and `open`, the project header's
// ⋯ > MCP (that project's view), and the listbox overlay's close. A session's MCP tool card: tool-card.tsx. "mcp" is the store itself (window.__piayn, tests).
import { hook, provide } from "../../core/bridge.ts";
import { legacy } from "../../core/globals.ts";
import { settingsPane } from "../../core/settings.tsx";
import { listboxCloser, mcpStore, onEvent, onStreamOpen, onSwitch, openMcp } from "./store.ts";
import { mcpToolCard } from "./tool-card.tsx";

settingsPane("mcp", () => import("./McpPane.tsx"));
provide("mcp", mcpStore);
provide("mcpEvent", onEvent);
provide("mcpSwitch", onSwitch);
provide("mcpStreamOpen", onStreamOpen);
provide("mcpOpen", openMcp);
// (the open React listbox of this tab: Listbox.tsx, in the pane's chunk, sets the holder while one is open)
provide("mcpListboxClose", () => listboxCloser.f?.());
// (Stage 8.6h) a session's MCP tool card (toolCard 57, was app.d/mcp.js mcpToolCard)
if (legacy().on) hook("toolCard", 57, mcpToolCard);
