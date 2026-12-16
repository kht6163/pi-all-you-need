/**
 * The session_history tool (Stage 12.6d, D652; design .wt/notes/12.6/design-recall.md §3.1): the model reads its own
 * session's stored history — what a compaction summary replaced, a fork's ancestors' entries too — the way the
 * browser's find does (src/agent.ts searchSession: allEntries, summarize full: masked, not clipped). Its own session
 * only (D652 Q2 A); PiP never gets it (its agent selects only PiP's tools; the history refuses a PiP conversation too).
 *
 * session_history({action, query?, id?, offset?}):
 *   search — the items holding every word of query (src/agent.ts searchWords), newest first, at most SEARCH_MAX lines
 *            `[e<id> <kind>] <what>` with a snippet under each.
 *   list   — one line per item from entry id `id` on (default: the first), at most LIST_LINES, then where to go on.
 *   read   — one entry in full: a tool's output (the id its line shows, the result's entry), an answer's text and calls,
 *            a person's message, a summary; from `offset`, cut at HISTORY_MAX with the offset to read on.
 * Every answer is fenced (`<session-history>`, src/fence.ts unfence) and at most HISTORY_MAX characters. No answer
 * says how big an entry or the history is (design §2.1 rule 1: no cost signals in the conversation), only where to go
 * on. The words that follow the fence (more / next / continues) are piayn's.
 *
 * (Stage 12.6d, design §3.2) A compaction summary's message ends, in each request only, with RECALL_NOTE (recallRequest,
 * a GenerationTask beforeRequest hook in src/agent.ts): the model is told the earlier entries are there to read. The
 * same bytes in every request (no entry id, no count), so the prompt cache holds; the stored summary, the screen's and
 * what a later compaction summarizes (pi-durable's own context) stay as they were. Not in PiP's (no tool there).
 *
 * The switch "session-history" (Settings > Extensions, order 22, on by default; off: no tool, no note). Offered directly in
 * code mode off and on, a script's tool in only (D630, as every piayn tool). It changes nothing: plan mode and
 * read-only sessions allow it (registerReadOnlyCheck).
 */
import { defineTool } from "@earendil-works/pi-durable";
import { registerExtension } from "./features/extensions.ts";
import { registerReadOnlyCheck } from "./plan.ts";
import { Type } from "./schema.ts";
import { oneLine, unfence } from "./fence.ts";

export const SESSION_HISTORY_TOOL = "session_history";
export const SESSION_HISTORY_EXTENSION = "session-history";
registerExtension(SESSION_HISTORY_EXTENSION, { order: 22, default: true });
registerReadOnlyCheck((tool) => tool === SESSION_HISTORY_TOOL);

/** An answer's most characters (the fence and the words after it included). */
export const HISTORY_MAX = 12_000;
/** Most search matches, list lines; a query's longest; a line's text. */
export const SEARCH_MAX = 20;
export const LIST_LINES = 100;
export const HISTORY_QUERY_MAX = 200;
const LINE = 160, TARGET = 120;
export const HISTORY_FENCE = "session-history";

const DESCRIPTION =
  "Read this session's stored history: the person's messages, your answers and tool outputs, including those " +
  "from before a summary replaced them. " +
  "action \"search\": entries containing every word of query, newest first. " +
  "action \"list\": one line per entry, from entry id (default: the first). " +
  "action \"read\": one entry in full (id from a search, a list line or a summary), from offset.";

/** What an item of summarize is called on its line. */
function kindOf(it: any): string {
  switch (it?.type) {
    case "user": return "user";
    case "assistant": return "answer";
    case "tool": return String(it.name ?? "tool");
    case "note": return typeof it.summary === "string" && it.summary ? "summary" : "note";
    default: return String(it?.type ?? "item");
  }
}
/** The entry id an item's line shows: a tool's result entry (its output), else its own. */
export const lineId = (it: any): number => (it?.type === "tool" && typeof it.resultEntryId === "number" ? it.resultEntryId : it.entryId);
/** Arguments of a call that say what it worked on (as src/agent.ts SEARCH_ARGS). */
const TARGET_ARGS = ["path", "command", "pattern", "url", "query", "code"];
function targetOf(it: any): string {
  const a = it?.args && typeof it.args === "object" ? it.args : {};
  for (const k of TARGET_ARGS) if (typeof a[k] === "string" && a[k]) return a[k];
  const json = JSON.stringify(a);
  return json === "{}" ? "" : json;
}
/** An item's own text (a tool: its output). */
function textOf(it: any): string {
  if (it?.type === "tool") return typeof it.output === "string" ? it.output : "";
  if (it?.type === "note") return String(it.summary || it.handoff || it.text || "");
  if (it?.type === "shell") return [it.command, it.output].filter((s) => typeof s === "string" && s).join("\n");
  return typeof it?.text === "string" ? it.text : "";
}
/** The line of an item in a list or search: `[e<id> <kind>] <what>`. */
export function itemLine(it: any): string {
  const what = it?.type === "tool" ? oneLine(targetOf(it), TARGET) : oneLine(textOf(it), LINE);
  return `[e${lineId(it)} ${kindOf(it)}]${what ? ` ${what}` : ""}`;
}
/** Items a list or search sees: stored ones (an entry id), not queued, no thinking. */
const listed = (it: any) => typeof it?.entryId === "number" && !it.queued && it.type !== "thinking";

export type SearchFn = (items: any[], query: string, max: number) => { matches: { entryId: number; n: number; snippet: string }[]; total: number };
export type SessionHistoryDeps = {
  /** The session's items (summarize full: masked, not clipped; fork-aware, earlier history included), or undefined
   * when the conversation is not a session this tool reads (PiP's, a deleted one). */
  history: (conversationId: string) => Promise<any[] | undefined>;
  /** src/agent.ts searchWords (every word, newest first). */
  search: SearchFn;
};

const fenced = (body: string, after = "") => `<${HISTORY_FENCE}>\n${unfence(body, HISTORY_FENCE)}\n</${HISTORY_FENCE}>${after ? `\n${after}` : ""}`;
/** Room for the body: HISTORY_MAX less the fence and the words after it. */
const room = (after: string) => HISTORY_MAX - fenced("", after).length;

/** The search answer. */
export function historySearch(items: any[], query: string, search: SearchFn): string {
  // (this tool's own calls are left out: each one holds its query, and a read's output repeats what it read)
  items = items.filter((it) => !(it?.type === "tool" && it.name === SESSION_HISTORY_TOOL));
  const r = search(items, query, SEARCH_MAX);
  if (!r.total) return "no entry has all of these words";
  const byPlace = new Map<string, any>();
  const count = new Map<number, number>();
  for (const it of items) if (typeof it?.entryId === "number") { const n = count.get(it.entryId) ?? 0; count.set(it.entryId, n + 1); byPlace.set(`${it.entryId}:${n}`, it); }
  const lines: string[] = [];
  const more = "(more, older: add words to narrow the search)";
  for (const m of r.matches) {
    const it = byPlace.get(`${m.entryId}:${m.n}`);
    const block = `${it ? itemLine(it) : `[e${m.entryId}]`}\n  ${oneLine(m.snippet, LINE + 20)}`;
    if ([...lines, block].join("\n").length > room(more)) break;
    lines.push(block);
  }
  return fenced(lines.join("\n"), lines.length < r.total ? more : "");
}
/** The list answer: lines from entry `from` on. */
export function historyList(items: any[], from: number | undefined): string {
  const rows = items.filter((it) => listed(it) && (from === undefined || lineId(it) >= from));
  if (!rows.length) return from === undefined ? "the session has no entries yet" : `no entry from e${from} on`;
  const lines: string[] = [];
  const tail = `(next: list from e${Number.MAX_SAFE_INTEGER})`;
  let next: number | undefined;
  for (const it of rows) {
    const line = itemLine(it);
    if (lines.length >= LIST_LINES || [...lines, line].join("\n").length > room(tail)) { next = lineId(it); break; }
    lines.push(line);
  }
  return fenced(lines.join("\n"), next !== undefined ? `(next: list from e${next})` : "");
}
/** An entry's whole text (its items, in order), with its head line, or undefined when no item has that id. */
export function entryText(items: any[], id: number): { head: string; body: string } | undefined {
  const result = items.find((it) => it?.type === "tool" && it.resultEntryId === id);
  if (result) return { head: `[e${id} ${kindOf(result)}${targetOf(result) ? ` · ${oneLine(targetOf(result), TARGET)}` : ""}]`, body: textOf(result) };
  const own = items.filter((it) => it?.entryId === id && !it.queued);
  if (!own.length) return undefined;
  const parts = own.map((it) => {
    if (it.type === "thinking") return `(thinking) ${textOf(it)}`;
    if (it.type === "tool") return `[call ${kindOf(it)}${typeof it.resultEntryId === "number" ? `, output e${it.resultEntryId}` : ""}] ${JSON.stringify(it.args ?? {})}`;
    return textOf(it);
  }).filter(Boolean);
  const first = own.find((it) => it.type !== "thinking") ?? own[0];
  return { head: `[e${id} ${kindOf(first)}]`, body: parts.join("\n\n") };
}
/** The read answer: entry `id` from `offset`, cut where the room ends with the offset to read on. */
export function historyRead(items: any[], id: number, offset = 0): { text: string; error?: true } {
  const e = entryText(items, id);
  if (!e) return { text: `no entry e${id} in this session`, error: true };
  const from = Math.max(0, Math.floor(offset));
  if (from > 0 && from >= e.body.length) return { text: `e${id} ends before offset ${from}`, error: true };
  const probe = `(continues: read e${id} offset ${Number.MAX_SAFE_INTEGER})`;
  const max = room(probe) - e.head.length - 1;
  // the fence's escaping (‹ for <) keeps the length, so the cut is the body's own offset
  const part = e.body.slice(from, from + max);
  const end = from + part.length;
  return { text: fenced(`${e.head}\n${part}`, end < e.body.length ? `(continues: read e${id} offset ${end})` : "") };
}

/** How pi-durable wraps a compaction's summary (harness/compaction.js SUMMARY_PREFIX / SUFFIX; src/transcript.ts too). */
const SUMMARY_PREFIX = "The conversation history before this point was compacted into the following summary:\n\n<summary>\n";
const SUMMARY_SUFFIX = "\n</summary>";
/** The line after a summary, in requests only (design §3.2). */
export const RECALL_NOTE = "\n\nThe entries this summary replaced are still stored: session_history searches, lists and reads them.";
const isSummary = (m: any): boolean => {
  if (m?.role !== "user") return false;
  const c = m.content;
  const text = typeof c === "string" ? c : Array.isArray(c) && c.length === 1 && c[0]?.type === "text" ? String(c[0].text) : undefined;
  return text !== undefined && text.startsWith(SUMMARY_PREFIX) && text.endsWith(SUMMARY_SUFFIX);
};
/**
 * A request's messages with RECALL_NOTE after the compaction summary's text (the first message that is one: pi-durable
 * puts it first), or undefined when there is none. A pure function of the messages: the same in every request.
 */
export function recallRequest(messages: readonly any[]): any[] | undefined {
  const i = messages.findIndex(isSummary);
  if (i < 0) return undefined;
  const m = messages[i];
  const text = (typeof m.content === "string" ? m.content : String(m.content[0].text)) + RECALL_NOTE;
  const out = [...messages];
  out[i] = { ...m, content: typeof m.content === "string" ? text : [{ ...m.content[0], text }] };
  return out;
}

export function createSessionHistoryTool(deps: SessionHistoryDeps) {
  const text = (t: string, isError = false) => ({ output: [{ type: "text" as const, text: t }], ...(isError ? { isError: true } : {}) });
  return defineTool({
    name: SESSION_HISTORY_TOOL,
    description: DESCRIPTION,
    parameters: Type.Object({
      action: Type.Union([Type.Literal("search"), Type.Literal("list"), Type.Literal("read")]),
      query: Type.Optional(Type.String({ description: `search: words to find (${HISTORY_QUERY_MAX} characters at most)` })),
      id: Type.Optional(Type.Integer({ description: "read: the entry; list: the first entry" })),
      offset: Type.Optional(Type.Integer({ description: "read: characters to skip" })),
    }),
    replay: "safe",
    execute: async (args: any, api: any) => {
      const action = args?.action;
      if (action === "search") {
        const q = typeof args.query === "string" ? args.query.trim() : "";
        if (!q) return text("search needs a query: the words to find", true);
        if (q.length > HISTORY_QUERY_MAX) return text(`the query is over ${HISTORY_QUERY_MAX} characters`, true);
      } else if (action === "read") {
        if (!Number.isInteger(args?.id)) return text("read needs the entry's id", true);
      } else if (action !== "list") return text('action is "search", "list" or "read"', true);
      const items = await deps.history(String(api.conversationId));
      if (!items) return text("There is no session history to read.", true);
      if (action === "search") return text(historySearch(items, args.query, deps.search));
      if (action === "list") return text(historyList(items, Number.isInteger(args?.id) ? args.id : undefined));
      const r = historyRead(items, args.id, Number.isInteger(args?.offset) ? args.offset : 0);
      return text(r.text, r.error);
    },
  });
}
