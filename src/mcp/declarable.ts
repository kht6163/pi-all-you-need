/**
 * Whether an MCP tool's input schema can be declared to a model as a tool (Stage 11.0f, D556; adapted from pi-mcp
 * 1.9.0 (MIT) isMcpInputSchemaDeclarable, notice in THIRD_PARTY_NOTICES.md). Providers (Anthropic among them) refuse
 * a whole request whose tools have a property name outside `^[a-zA-Z0-9_.-]{1,64}$` (`$vectorSearch`, `StartTime<`),
 * so one such tool offered directly would fail every request of its sessions. src/mcp/tools.ts registers such a tool
 * for scripts only (callers ["tools"], never deferred): code mode on / only calls it from a codemode script, a session
 * with code mode off does not get it, tool_search never loads it; Settings > MCP's tool row says why (tool-cache view).
 *
 * The walk is pi-mcp's: every `properties` map's names are checked and its schemas walked; the data keywords (`const`,
 * `enum`, `default`, `examples`) are skipped; every other value (items, `$defs`, anyOf, ...) is walked.
 */
export const DECLARABLE_PROPERTY = /^[a-zA-Z0-9_.-]{1,64}$/;
const DATA_KEYS = new Set(["const", "enum", "default", "examples"]);

/** The first property name a model's tool declaration cannot carry, or undefined when there is none. */
export function undeclarableName(schema: unknown): string | undefined {
  if (Array.isArray(schema)) {
    for (const v of schema) { const bad = undeclarableName(v); if (bad !== undefined) return bad; }
    return undefined;
  }
  if (typeof schema !== "object" || schema === null) return undefined;
  for (const [key, value] of Object.entries(schema)) {
    if (key === "properties" && typeof value === "object" && value !== null && !Array.isArray(value)) {
      for (const [name, property] of Object.entries(value)) {
        if (!DECLARABLE_PROPERTY.test(name)) return name;
        const bad = undeclarableName(property);
        if (bad !== undefined) return bad;
      }
    } else if (!DATA_KEYS.has(key)) {
      const bad = undeclarableName(value);
      if (bad !== undefined) return bad;
    }
  }
  return undefined;
}

/** Whether every property name of the schema can be declared to a model (pi-mcp isMcpInputSchemaDeclarable). */
export const isDeclarable = (schema: unknown): boolean => undeclarableName(schema) === undefined;
