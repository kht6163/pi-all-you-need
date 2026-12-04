// (Stage 8.8w2, D432) What the first screen takes of mcp.ts (its registrations and the names the page's eager modules
// read: a session's tool card badge; Stage 8.8w3: the list's shape check and merge are mcp.ts's again, the MCP store's
// requests being lazy), apart, so the bundle's main chunk does not hold the rest of mcp.ts (a chunk takes a module whole); mcp.ts
// imports these back and exports them as before.
import type { LibRoot } from "./core";
import { registerErrors } from "./core-errors";
import { registerSettingsTab } from "./core-models";

let root = (typeof window !== "undefined" ? window : globalThis) as unknown as LibRoot;
export const I18N = () => root.PiaynI18n;
export const t = (key: any, params?: any) => (I18N() ? I18N().t(key, params) : key);
export const str = (x: any, d = "") => (typeof x === "string" ? x : d);
export const isObj = (x: any) => !!x && typeof x === "object" && !Array.isArray(x);
/**
 * A server string with its control and format characters shown as \u{…} (line breaks, bidi overrides, zero-width
 * characters): what the approve dialog and a card's command line show is what is hashed and run, character for character.
 */
export const mcpVisible = (x: any) => String(x).replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, (c) => `\\u{${c.codePointAt(0)!.toString(16)}}`);
/** A server string clipped for a line (design: a tool's description at most 300 characters). */
export const mcpClip = (x: any, n = 300) => { const s = str(x); return s.length > n ? `${s.slice(0, n - 1)}…` : s; };
/**
 * An MCP tool card's badge in a session (Stage 3.7i, design §6.2 "the session view", the ToolCard board): from item.mcp only
 * (src/mcp/tools.ts mcpCardOf puts {server, transport?, scope?, tool?} on the item; never parsed from the tool's name).
 * {text: "MCP · <server> · host" for a stdio server (it runs on this computer), "MCP · <server>" for HTTP or when the
 * transport is not known (a refusal before the server was found: no place claimed, a neutral title); head / tail: text
 * cut after "MCP · <server>" (the card ellipsizes the head only, so "· host" stays on a phone); title (the longer
 * sentence), tool: the server's own tool name (the card's verb) or "", host}; null for any other item. Server strings:
 * clipped, control and format characters shown (mcpVisible); the caller sets them as text.
 */
export function mcpToolBadge(item: any) {
  const m = isObj(item) && isObj(item.mcp) ? item.mcp : null;
  if (!m || typeof m.server !== "string" || !m.server.trim()) return null;
  const server = mcpVisible(mcpClip(m.server.trim(), 40));
  // (wave 7.6) a server of an SSH host: "MCP · <server> · <host>" (it runs there, whatever its transport)
  const via = typeof m.host === "string" && m.host.trim() ? mcpVisible(mcpClip(m.host.trim(), 40)) : "";
  const host = !via && m.transport === "stdio", remote = !via && m.transport === "http";
  const text = t(via ? "mcp.card.ssh" : host ? "mcp.card.host" : remote ? "mcp.card.remote" : "mcp.card.name", { server, host: via });
  const name = t("mcp.card.name", { server });
  const cut = (host || !!via) && text.startsWith(name) && text.length > name.length;
  return {
    text, head: cut ? name : text, tail: cut ? text.slice(name.length) : "",
    title: t(via ? "mcp.card.sshTitle" : host ? "mcp.card.hostTitle" : remote ? "mcp.card.remoteTitle" : "mcp.card.title", { server, host: via }),
    tool: typeof m.tool === "string" ? mcpVisible(mcpClip(m.tool.trim(), 128)) : "", host,
  };
}

let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("mcp");
  registerErrors({
    secret_in_args: "err.mcp_secret_in_args",
    client_install_line: "err.mcp_client_install_line",
  });
}

/** (Stage 8.8w2) index.ts's install: the registrations (mcp.ts's install puts the names on the object). */
export function install(r: any): void {
  root = r;
  register();
}
