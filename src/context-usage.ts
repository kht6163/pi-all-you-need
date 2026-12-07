/**
 * What fills a session's context (Stage 3.9i, D171): the top-bar meter's detail panel (GET /api/sessions/<id>/context,
 * src/features/context-usage.ts). Numbers and short masked labels only, never a text the model saw.
 *
 * The parts are estimated from the conversation's model context (pi-durable Conversation.context(): the messages the
 * next request carries), the way pi-ai estimates (utils/estimate.ts: characters / 3.5, an image 4800 characters):
 *  - system: the system prompt as the request carries it after replaying every system message (pi-ai
 *    getCurrentSystemMessage, what collapseSystemMessages leads with), per section key (src/features/sections.ts; pi-
 *    durable's own `instructions` last); a base `content` (none in piayn) is the key "".
 *  - tools: each offered tool's declaration (name, description, parameters as JSON), grouped as the built-in coding
 *    tools, an MCP server's (its card, src/mcp/tools.ts) and piayn's other tools.
 *  - summary: what the head marker carries (a compaction's summary, a reset's handoff).
 *  - messages: the person's messages, the answers' texts and tool calls, thinking.
 *  - toolResults: tool outputs, per tool name; images: image blocks of messages and outputs.
 * The total is the meter's own (agent.ts usageSummary: the newest measured response plus estimates after it); the parts
 * are scaled to it, so they add up to what the meter says (an estimate of an estimate: e.g. many providers do not
 * resend an earlier turn's thinking, which the parts still count). `measured`: whether a response measured it, and how
 * many messages after that response are only estimated (the context's own messages: an aborted response that the meter
 * may still read is left out of the context, so the two can name different responses; the total is the meter's). `largest`: the biggest tool outputs, with what the client needs to
 * show them in the log (the answer entry that made the call and the call's id) and a short masked label.
 */
import { getCurrentSystemMessage } from "@earendil-works/pi-ai/utils/transcript";
import { calculateContextTokens } from "@earendil-works/pi-ai/utils/estimate";
import { maskClip } from "./mask.ts";

/**
 * pi-ai's estimate (utils/estimate.ts CHARS_PER_TOKEN, ESTIMATED_IMAGE_CHARS), which pi-ai does not export: kept here,
 * and tests/context-usage.test.ts fails when pi-ai's estimate functions stop matching them (Stage 10.4e, D497).
 */
export const CHARS_PER_TOKEN = 3.5, IMAGE_CHARS = 4800;
/** The tools of pi-durable's CodingTools (read, write, edit, bash): the "built-in" group. */
export const BUILTIN_TOOLS: ReadonlySet<string> = new Set(["read", "write", "edit", "bash"]);
/** How many of the biggest tool outputs `largest` lists, and the longest label. */
export const LARGEST_MAX = 5;
export const LABEL_MAX = 80;
/** Tool names listed by name under toolResults; the rest are one "other" row. */
export const RESULT_TOOLS_MAX = 6;
/** The argument a tool call's label shows (the first present), as find in session searches (agent.ts SEARCH_ARGS). */
const LABEL_ARGS = ["path", "command", "pattern", "url", "query", "file", "name"];

export type Part = { tokens: number; count?: number };
export type ToolGroup = { kind: "builtin" | "mcp" | "piayn"; server?: string; count: number; tokens: number };
export type ResultRow = { name: string; count: number; tokens: number };
export type Largest = { entryId: number; callId: string; name: string; label: string; tokens: number };
export type ContextBreakdown = {
  context: number; contextWindow: number; compactAt: number; compactBackgroundAt: number;
  /** A response measured the total; `after`: messages after it, estimated. false: everything is an estimate. */
  measured: boolean; after: number;
  system: Part & { sections: { key: string; tokens: number }[] };
  tools: Part & { groups: ToolGroup[] };
  summary: Part; images: Part;
  messages: Part & { user: Part; assistant: Part; thinking: Part };
  toolResults: Part & { tools: ResultRow[] };
  largest: Largest[];
};
/** The meter's numbers (agent.ts usageSummary). */
export type MeterNumbers = { context: number; contextWindow: number; compactAt: number; compactBackgroundAt: number };
/** pi-durable's ContextView (types.d.ts): the raw active entries, their messages, the next request's messages. */
export type ContextViewLike = { head?: any; entries: readonly any[]; contributions: readonly (readonly any[])[]; messages: readonly any[] };
/** The MCP server of an offered tool name (McpTools.cardOf through agent.ts mcpCardFor), or undefined. */
export type ServerOf = (tool: string) => string | undefined;

const chars = (s: unknown) => (typeof s === "string" ? s.length : 0);
const json = (v: unknown) => { try { return JSON.stringify(v) ?? ""; } catch { return ""; } };
/** A message content's text characters and image count (a string content is text). */
function contentSize(content: unknown): { text: number; images: number } {
  if (typeof content === "string") return { text: content.length, images: 0 };
  let text = 0, images = 0;
  for (const b of Array.isArray(content) ? content : []) {
    if (b?.type === "image") images++;
    else if (b?.type === "text") text += chars(b.text);
  }
  return { text, images };
}
const isMeasured = (m: any) => {
  if (m?.role !== "assistant" || !m.usage) return false;
  try { return calculateContextTokens(m.usage) > 0; } catch { return false; }
};
/** A tool call's short label: its first target argument, else nothing; masked, one line, at most LABEL_MAX. */
export function callLabel(args: unknown): string {
  const a = args && typeof args === "object" ? args as Record<string, unknown> : {};
  const v = LABEL_ARGS.map((k) => a[k]).find((x) => typeof x === "string" && x.trim());
  if (typeof v !== "string") return "";
  return maskClip(v, LABEL_MAX, { tidy: (t) => t.replace(/\s+/g, " ").trim(), more: "…" }); // (masked before the cut)
}

/**
 * The breakdown of `view` (Conversation.context()) scaled to the meter's total `meter` (usageSummary of the same
 * session). `serverOf` names an MCP tool's server. Pure: tests give it views by hand.
 */
export function contextBreakdown(view: ContextViewLike, meter: MeterNumbers, serverOf?: ServerOf): ContextBreakdown {
  const messages = Array.isArray(view?.messages) ? view.messages : [];
  // raw sizes in characters (an image as IMAGE_CHARS), turned into tokens and scaled at the end
  const sys = getCurrentSystemMessage(messages as any[]) as any;
  const sections: { key: string; c: number }[] = [];
  if (sys) {
    if (chars(sys.content) > 0) sections.push({ key: "", c: chars(sys.content) });
    for (const [key, text] of Object.entries(sys.sections ?? {})) sections.push({ key, c: chars(text) });
  }
  const groups = new Map<string, ToolGroup & { c: number }>();
  for (const tool of (sys?.toolsAdded ?? []) as any[]) {
    const name = String(tool?.name ?? "");
    const server = BUILTIN_TOOLS.has(name) ? undefined : serverOf?.(name);
    const kind = BUILTIN_TOOLS.has(name) ? "builtin" : server ? "mcp" : "piayn";
    const k = `${kind}:${server ?? ""}`;
    const g = groups.get(k) ?? { kind, ...(server ? { server: maskClip(server, LABEL_MAX) } : {}), count: 0, tokens: 0, c: 0 };
    g.count++;
    g.c += json({ name: tool?.name, description: tool?.description, parameters: tool?.parameters }).length;
    groups.set(k, g);
  }
  // the head marker's messages are the summary (or a reset's handoff); system messages are counted above
  const headIds = new Set<any>();
  const entries = Array.isArray(view?.entries) ? view.entries : [];
  if (view?.head !== undefined && entries[0]?.head !== undefined) (view.contributions?.[0] ?? []).forEach((m) => headIds.add(m));
  // which entry each message came from (an answer's calls: the entry the log shows the card under)
  const entryOf = new Map<any, number>();
  entries.forEach((e, i) => { for (const m of view.contributions?.[i] ?? []) entryOf.set(m, Number(e?.id)); });
  const calls = new Map<string, { name: string; args: unknown; entryId: number }>();
  let summaryC = 0, summaryN = 0, userC = 0, userN = 0, asstC = 0, asstN = 0, thinkC = 0, imagesN = 0;
  const results = new Map<string, { count: number; c: number }>();
  const outputs: { callId: string; name: string; c: number }[] = [];
  // what the meter measured: the newest response with usage (estimates after it), as usageSummary / estimateContext
  let last = -1;
  // (a response kept from before the compaction measured the old context: never the measure, as usageSummary)
  const headId = view?.head !== undefined ? Number(view.head?.id) : -Infinity;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (isMeasured(m) && !headIds.has(m) && (entryOf.get(m) ?? Infinity) > headId) { last = i; break; }
  }
  messages.forEach((m: any) => {
    if (!m || m.role === "system") return;
    if (headIds.has(m)) { const s = contentSize(m.content); summaryC += s.text + s.images * IMAGE_CHARS; summaryN++; return; }
    if (m.role === "user") { const s = contentSize(m.content); userC += s.text; imagesN += s.images; userN++; return; }
    if (m.role === "toolResult") {
      const s = contentSize(m.content), name = String(m.toolName ?? "");
      imagesN += s.images;
      const r = results.get(name) ?? { count: 0, c: 0 };
      r.count++; r.c += s.text; results.set(name, r);
      outputs.push({ callId: String(m.toolCallId ?? ""), name, c: s.text });
      return;
    }
    if (m.role === "assistant") {
      asstN++;
      for (const b of Array.isArray(m.content) ? m.content : []) {
        if (b?.type === "text") asstC += chars(b.text);
        else if (b?.type === "thinking") thinkC += chars(b.thinking);
        else if (b?.type === "toolCall") {
          asstC += chars(b.name) + json(b.arguments).length;
          if (typeof b.id === "string") calls.set(b.id, { name: String(b.name ?? ""), args: b.arguments, entryId: entryOf.get(m) ?? NaN });
        }
      }
    }
  });
  const raw = {
    system: sections.reduce((a, s) => a + s.c, 0), tools: [...groups.values()].reduce((a, g) => a + g.c, 0),
    summary: summaryC, user: userC, assistant: asstC, thinking: thinkC, images: imagesN * IMAGE_CHARS,
    results: [...results.values()].reduce((a, r) => a + r.c, 0),
  };
  const rawTotal = Object.values(raw).reduce((a, b) => a + b, 0) / CHARS_PER_TOKEN;
  // the meter's total when known, else the estimate itself
  const total = meter.context > 0 ? meter.context : Math.round(rawTotal);
  const f = rawTotal > 0 ? total / rawTotal : 0;
  const tok = (c: number) => Math.round((c / CHARS_PER_TOKEN) * f);
  const byTokens = <T extends { tokens: number }>(a: T, b: T) => b.tokens - a.tokens;
  const rows = [...results.entries()].map(([name, r]) => ({ name: maskClip(name, LABEL_MAX), count: r.count, tokens: tok(r.c) })).sort(byTokens);
  const shown = rows.slice(0, RESULT_TOOLS_MAX);
  const rest = rows.slice(RESULT_TOOLS_MAX);
  if (rest.length) shown.push({ name: "", count: rest.reduce((a, r) => a + r.count, 0), tokens: rest.reduce((a, r) => a + r.tokens, 0) });
  const largest: Largest[] = outputs
    .filter((o) => o.c > 0)
    .sort((a, b) => b.c - a.c)
    .slice(0, LARGEST_MAX)
    .map((o) => {
      const call = calls.get(o.callId);
      return { entryId: call && Number.isFinite(call.entryId) ? call.entryId : -1, callId: o.callId.slice(0, 200), name: maskClip(o.name, LABEL_MAX), label: call ? callLabel(call.args) : "", tokens: tok(o.c) };
    });
  const msgTokens = tok(raw.user) + tok(raw.assistant) + tok(raw.thinking);
  return {
    context: total, contextWindow: meter.contextWindow, compactAt: meter.compactAt, compactBackgroundAt: meter.compactBackgroundAt,
    measured: last >= 0, after: last >= 0 ? messages.slice(last + 1).filter((m: any) => m?.role !== "system").length : messages.filter((m: any) => m?.role !== "system").length,
    system: { tokens: tok(raw.system), sections: sections.map((s) => ({ key: s.key, tokens: tok(s.c) })) },
    tools: { tokens: tok(raw.tools), count: [...groups.values()].reduce((a, g) => a + g.count, 0), groups: [...groups.values()].map(({ c, ...g }) => ({ ...g, tokens: tok(c) })).sort(byTokens) },
    summary: { tokens: tok(raw.summary), count: summaryN },
    images: { tokens: tok(raw.images), count: imagesN },
    messages: { tokens: msgTokens, count: userN + asstN, user: { tokens: tok(raw.user), count: userN }, assistant: { tokens: tok(raw.assistant), count: asstN }, thinking: { tokens: tok(raw.thinking) } },
    toolResults: { tokens: tok(raw.results), count: outputs.length, tools: shown },
    largest,
  };
}
