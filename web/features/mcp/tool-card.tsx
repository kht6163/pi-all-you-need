// A session's MCP tool cards (Stage 3.7i, D142; design §6.2 "the session view", the ToolCard board; React side since
// Stage 8.6h: was public/app.d/mcp.js mcpToolCard). The "toolCard" hook (57; fillTool, after it rebuilt the card's
// summary): an MCP call — item.mcp, which the server takes from the project's tool index from the call's start (Stage
// 3.7m: McpTools.cardOf, so a running, guard-blocked, stopped or interrupted call has it too) and then from the result's
// details when they carry one (src/mcp/tools.ts mcpCardOf), never parsed from the tool's name — shows the server icon,
// the server's own tool name as the verb, and after it the badge "MCP · <server> · host" (a stdio server, on this
// computer) or "MCP · <server>" (HTTP), its sentence as the title. A call with no item.mcp keeps fillTool's icon and
// name; only the verb's layout class is added for a name starting mcp__ (layout only, nothing claimed from the name: a
// long namespaced name gives way with an ellipsis instead of pushing the status off a phone's card). The summary is
// fillTool's (rebuilt on each fill), so the hook changes it in place; the badge's words are a small React part in its pill. Text only.
import type { ReactNode } from "react";
import { mountComponentNow } from "../../core/bridge.ts";
import { icon } from "../../lib/core-markdown.ts";
import { mcpToolBadge } from "../../lib/mcp-first.ts";

type Badge = { head: string; tail?: string; title: string; host: boolean; tool?: string };

/** The badge's words ("MCP · <server>" gives way with an ellipsis, "· host" never: web/features/mcp/mcp.css), in the pill itself. */
function McpBadge({ b }: { b: Badge }): ReactNode {
  return <><span className="smc-tc-a">{b.head}</span>{b.tail ? <span className="smc-tc-b">{b.tail}</span> : null}</>;
}

export function mcpToolCard(n: HTMLElement, item: { name?: unknown; mcp?: unknown }): void {
  const s = n.querySelector(":scope > summary") ?? n.querySelector("summary");
  if (!s) return;
  const verb = s.querySelector<HTMLElement>(".verb");
  if (verb && typeof item?.name === "string" && item.name.startsWith("mcp__")) verb.classList.add("smc-tc-verb");
  const b = mcpToolBadge(item) as Badge | null;
  if (!b || s.querySelector(".smc-tc")) return;
  const ti = s.querySelector(".ti");
  if (ti) ti.replaceWith(icon(document, "server", "ti"));
  if (verb && b.tool) { verb.textContent = b.tool; verb.classList.add("smc-tc-verb"); verb.title = b.tool; }
  // (the pill is the summary's own flex item, right after the verb: the React part draws its words inside it)
  const pill = document.createElement("span");
  pill.className = "pill smc-tc";
  pill.title = b.title;
  pill.dataset.host = b.host ? "1" : "0";
  const at = verb || s.querySelector(".ti");
  if (at) at.after(pill); else s.prepend(pill);
  mountComponentNow(pill, McpBadge, { b });
}
