/**
 * The MCP transport kinds (Stage 3.7b, docs/mcp-design.md §3.1): one import line per module that registers a kind with
 * registerTransport at its top level, sorted by path; a neighbour's line in a rebase keeps both. src/mcp/manager.ts
 * loads this module with a dynamic import() on the first start (with the SDK), so nothing here runs at boot.
 * Stage 3.7c adds "./stdio.ts" (host stdio), Stage 3.7e "./http.ts" (Streamable HTTP), Stage 7.6e "./ssh-http.ts" (HTTP
 * through an SSH host), Stage 7.6d "./ssh-stdio.ts" (an SSH host's stdio).
 */
import "./http.ts";
import "./ssh-http.ts";
import "./ssh-stdio.ts";
import "./stdio.ts";
