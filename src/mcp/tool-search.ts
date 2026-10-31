/**
 * piayn's `tool_search` (Stage 4.1b, D191; after pi-pocket (MIT) 0.27.0 src/server/extensions/tool-search.ts, commits
 * cb25977c, aca2a057, 07de0e2f): pi-durable's search over the deferred MCP tools (src/mcp/tools.ts deferPlan), with
 * - an exact match first: a query that is only names of waiting tools (spaces or commas between) finds exactly those (a
 *   BM25 search for one name also matches every tool whose text mentions it), else BM25 with a small default limit;
 * - the prompt cache kept: a load appends the tool to the request's tools, where the provider's prompt cache starts,
 *   unless the model takes tool changes in the messages (compat supportsMidConvoSystemMessages and
 *   supportsMidConvoToolChanges: Anthropic's tool_addition). On any other model, when the session has code mode
 *   (codemode offered), nothing is loaded: the result tells how to call each match from a codemode script
 *   (`await tools.<name>({...})`, scripts reach deferred tools: pi-durable's `agent.callable`), with its description and
 *   JSON Schema, and the tools list never changes. Without code mode the match is loaded as before (the only way to
 *   call it; the cache prefix is written again once). The tool's name, description and parameters are fixed.
 */
import { Type } from "@earendil-works/pi-ai";
import { toCodemodeIdentifier } from "@earendil-works/pi-codemode/declarations";
import { CODEMODE_TOOL_NAME } from "@earendil-works/pi-durable/codemode";
import { createToolSearchTool, TOOL_SEARCH_TOOL_NAME } from "@earendil-works/pi-durable/tool-search";

export { TOOL_SEARCH_TOOL_NAME };
/** How many matches a word search gives when the model names no limit (pi-durable's default is 8). */
export const TOOL_SEARCH_LIMIT = 2;
/** The longest JSON Schema text one match shows on the codemode route (a longer one: cut, with a note). */
export const TOOL_SEARCH_SCHEMA_CHARS = 8000;
export const TOOL_SEARCH_DESCRIPTION = "Find MCP tools that are not offered yet, before you use one. The query is their exact names (mcp__<server>__<tool>; several separated by commas) or words to search for. The result says how to use each match: from your next call, or from a codemode script.";

type Waiting = { name: string; description?: string; parameters?: unknown };
/** Whether a model takes tool changes in the messages (pi-ai's tool_addition): both compat flags. */
export const nativeToolChanges = (compat: unknown): boolean => {
  const c = compat as { supportsMidConvoSystemMessages?: unknown; supportsMidConvoToolChanges?: unknown } | undefined;
  return c?.supportsMidConvoSystemMessages === true && c?.supportsMidConvoToolChanges === true;
};
/** The waiting tools a query names exactly (every word a waiting tool's name, duplicates once), else undefined. */
export function exactNames(query: string, waiting: readonly string[]): string[] | undefined {
  const words = String(query).split(/[\s,]+/).filter(Boolean);
  if (!words.length || !words.every((w) => waiting.includes(w))) return undefined;
  return [...new Set(words)];
}
/** How to call each match from a codemode script: its call, description and parameters (the schema cut when long). */
export function codemodeUse(tools: readonly Waiting[]): string {
  return tools.map((t) => {
    let schema = JSON.stringify(t.parameters ?? {}) ?? "{}";
    if (schema.length > TOOL_SEARCH_SCHEMA_CHARS) schema = `${schema.slice(0, TOOL_SEARCH_SCHEMA_CHARS)} [cut: the schema is longer; describeTool("${t.name}") in a script gives all of it]`;
    return `## ${t.name}\nCall it from a codemode script: await tools.${toCodemodeIdentifier(t.name)}({ ...args })\n${String(t.description ?? "").trim()}\nParameters (JSON Schema): ${schema}`;
  }).join("\n\n");
}

/** The tool (one registration; src/mcp/tools.ts adds it to a project's MCP extension when any tool is deferred). */
export function createMcpToolSearchTool(): any {
  const search: any = createToolSearchTool();
  /** Whether a load would change this session's tools list: not native, and code mode is offered. */
  const throughCodemode = async (api: any, context: any): Promise<boolean> => {
    const agent = await api.agent(context);
    if (!(agent.tools ?? []).some((t: any) => t?.name === CODEMODE_TOOL_NAME)) return false;
    const ref = agent.model;
    let compat: unknown;
    try { compat = ref ? api.models?.getModel?.(ref.provider, ref.modelId)?.compat : undefined; } catch { compat = undefined; }
    return !nativeToolChanges(compat);
  };
  return {
    ...search,
    description: TOOL_SEARCH_DESCRIPTION,
    parameters: Type.Object({
      query: Type.String({ description: "Exact names of waiting tools, or words to search for" }),
      limit: Type.Optional(Type.Number({ description: `How many matches a word search gives (default ${TOOL_SEARCH_LIMIT})` })),
    }),
    async execute(args: { query: string; limit?: number }, api: any, context: any) {
      const waiting: Waiting[] = [...((await api.agent(context)).deferred ?? [])];
      const names = exactNames(args?.query ?? "", waiting.map((t) => t.name));
      const result: any = names
        ? { output: [{ type: "text", text: `Loaded ${names.join(", ")}. They are available from your next call.` }], details: { loaded: names }, control: { addTools: names } }
        : await search.execute({ ...args, limit: args?.limit ?? TOOL_SEARCH_LIMIT }, api, context);
      const loaded: string[] = Array.isArray(result?.details?.loaded) ? result.details.loaded : [];
      if (!loaded.length || !(await throughCodemode(api, context))) return result;
      const found = loaded.map((n) => waiting.find((t) => t.name === n)).filter((t): t is Waiting => !!t);
      return {
        output: [{ type: "text", text: `Use ${found.length === 1 ? "this tool" : "these tools"} from a codemode script; ${found.length === 1 ? "it is" : "they are"} not added to your tools:\n\n${codemodeUse(found)}` }],
        details: { loaded: [] },
      };
    },
  };
}
