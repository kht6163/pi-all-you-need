/**
 * The MCP tools cache (Stage 3.7f, D140; docs/mcp-design.md §2.3, §5.10): each server's last tools/list, kept in
 * `$PIAYN_HOME/mcp/pkgs/<id>/tools.json` (600; the folder 700) so the agent offers a server's tools after a restart
 * without starting it. The manager (src/mcp/manager.ts) records a list when an instance becomes ready, on Test, and on
 * the server's tools/list_changed; the agent (src/mcp/tools.ts) reads it.
 *
 * The file: {version: 1, at, instructions?, tools: [definition, ...], acked: {<original name>: {hash, description,
 * schemaHash}}}. Definitions are stored exec-masked (maskExecDeep), instructions too. `acked` is what a person last saw of
 * each tool (§5.10, Q6): the first list a server gives becomes the acked one; later a tool whose definition hash (name,
 * description, input schema) differs is "changed", one that was not there is "new". Both are offered all the same: the
 * state is only the badge in Settings > MCP and one log line per change (`mcp <name> tools changed: new .. changed ..
 * removed ..`, names only). POST /api/mcp/<id>/tools/ack makes the current definitions the acked ones.
 * A file that cannot be read is treated as none (the next list writes it again).
 */
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { attribute, ONE_LINE } from "../fence.ts";
import { maskClip, maskExecDeep } from "../mask.ts";
import { acceptSchema, definitionHash, exposedNames, matchesTool, sha256, stableJson, type McpCachedTools } from "./tools.ts";
import { undeclarableName } from "./declarable.ts";
import { MCP_ID, type McpServer, type McpToolsView, type McpToolView } from "./types.ts";

/** Definitions kept per server (the agent offers MCP_TOOLS_PER_SERVER of them). */
export const MCP_CACHED_TOOLS = 1024;
/** A server's instructions, kept (the prompt section shows 1 KiB of them). */
export const MCP_CACHED_INSTRUCTIONS = 8 * 1024;
const VIEW_TEXT = 300;

type Acked = { hash: string; description: string; schemaHash: string };
type CacheFile = { version: 1; at: number; instructions?: string; tools: any[]; acked: Record<string, Acked> };
/** What changed between two lists (names of the original tools). */
export type ToolsDiff = { first: boolean; added: string[]; changed: string[]; removed: string[] };

const schemaHash = (def: any) => sha256(stableJson(def?.inputSchema ?? null));
const textOf = (v: unknown, max = VIEW_TEXT) => maskClip(typeof v === "string" ? v : "", max, { exec: true });
const ackOf = (def: any): Acked => ({ hash: definitionHash(def), description: textOf(def?.description), schemaHash: schemaHash(def) });

/**
 * (Stage 11.0f, D556) A tool whose accepted schema has a property name providers refuse: scripts only (src/mcp/tools.ts
 * sync), with the first such name (the row's reason; the page words it).
 */
const scriptOnlyOf = (schema: unknown): { scriptOnly?: { property: string } } => {
  const property = undeclarableName(schema);
  return property === undefined ? {} : { scriptOnly: { property: maskClip(property, 80, { ...ONE_LINE, exec: true }) } };
};

/** The cache over `$PIAYN_HOME` (root). `log` gets the change lines. */
export function createToolCache(o: { root: string; log: (line: string) => void }) {
  const mem = new Map<string, CacheFile | null>();
  /** acceptSchema's verdict by schema hash (view runs on every GET /api/mcp). */
  const verdicts = new Map<string, ReturnType<typeof acceptSchema>>();
  const verdict = (def: any) => {
    const h = schemaHash(def);
    let v = verdicts.get(h);
    if (!v) { v = acceptSchema(def?.inputSchema); verdicts.set(h, v); if (verdicts.size > 4096) verdicts.delete(verdicts.keys().next().value!); }
    return v;
  };
  const dir = (id: string) => join(o.root, "mcp", "pkgs", id);
  const file = (id: string) => join(dir(id), "tools.json");
  const load = (id: string): CacheFile | null => {
    if (mem.has(id)) return mem.get(id)!;
    let f: CacheFile | null = null;
    if (MCP_ID.test(id)) {
      try {
        const j = JSON.parse(readFileSync(file(id), "utf8"));
        if (j?.version === 1 && Array.isArray(j.tools) && j.acked && typeof j.acked === "object" && typeof j.at === "number") f = j;
      } catch {}
    }
    mem.set(id, f);
    return f;
  };
  const save = (id: string, f: CacheFile) => {
    mem.set(id, f);
    try {
      mkdirSync(dir(id), { recursive: true, mode: 0o700 });
      writeFileAtomic(file(id), JSON.stringify(f));
    } catch (e: any) { o.log(`mcp ${id}: the tools cache could not be written (${maskClip(String(e?.code ?? e?.message ?? e), 80, { exec: true })})`); }
  };

  return {
    /** The cached list (undefined: none taken yet). */
    get(id: string): McpCachedTools | undefined {
      const f = load(id);
      return f ? { tools: f.tools, at: f.at, ...(f.instructions ? { instructions: f.instructions } : {}) } : undefined;
    },
    /**
     * Records a server's tools/list (and its instructions). Returns what changed against the cached list; the first list
     * becomes the acked one. Logs one line when tools changed after the first list.
     */
    record(id: string, serverName: string, rawTools: unknown, instructions?: unknown): ToolsDiff {
      if (!MCP_ID.test(id)) return { first: false, added: [], changed: [], removed: [] };
      const tools = (Array.isArray(rawTools) ? rawTools : []).filter((t: any) => t && typeof t === "object" && typeof t.name === "string" && t.name).slice(0, MCP_CACHED_TOOLS).map((t) => maskExecDeep(t));
      const prev = load(id);
      const ins = typeof instructions === "string" && instructions ? maskClip(instructions, MCP_CACHED_INSTRUCTIONS, { exec: true }) : undefined;
      const before = new Map((prev?.tools ?? []).map((t: any) => [t.name as string, definitionHash(t)]));
      const after = new Map(tools.map((t: any) => [t.name as string, definitionHash(t)]));
      const diff: ToolsDiff = {
        first: !prev,
        added: [...after.keys()].filter((n) => !before.has(n)),
        changed: [...after.keys()].filter((n) => before.has(n) && before.get(n) !== after.get(n)),
        removed: [...before.keys()].filter((n) => !after.has(n)),
      };
      const acked = prev ? { ...prev.acked } : Object.fromEntries(tools.map((t: any) => [t.name, ackOf(t)]));
      for (const n of diff.removed) delete acked[n];
      save(id, { version: 1, at: Date.now(), ...(ins ? { instructions: ins } : {}), tools, acked });
      if (!diff.first && (diff.added.length || diff.changed.length || diff.removed.length)) {
        const part = (w: string, l: string[]) => (l.length ? ` ${w} ${l.map((n) => attribute(n, 80)).join(", ")}` : ""); // one line: names are the server's
        o.log(maskClip(`mcp ${serverName} tools changed:${part("new", diff.added)}${part("changed", diff.changed)}${part("removed", diff.removed)}`, 200, { exec: true }));
      }
      return diff;
    },
    /**
     * The current definitions of these tools become the acked ones (the badge goes; offering is unchanged). A name is the
     * exposed one (McpToolView.name, what POST /api/mcp/<id>/tools/ack takes; needs `serverName`) or the original.
     */
    ack(id: string, names: readonly string[], serverName?: string): void {
      const f = load(id);
      if (!f) return;
      const acked = { ...f.acked };
      const exposed = serverName ? exposedNames(serverName, f.tools.map((t: any) => t.name)) : [];
      f.tools.forEach((t: any, i: number) => { if (names.includes(t.name) || (exposed[i] && names.includes(exposed[i]!))) acked[t.name] = ackOf(t); });
      save(id, { ...f, acked });
    },
    /** Settings > MCP's tool list of a server (McpView.tools): exposed names, states, the acked definition of a changed one. */
    view(server: McpServer): McpToolsView {
      const f = load(server.id);
      if (!f) return { list: [], at: null };
      const names = exposedNames(server.name, f.tools.map((t: any) => t.name));
      const list: McpToolView[] = f.tools.map((t: any, i: number) => {
        const a = f.acked[t.name];
        const schema = verdict(t);
        const state: McpToolView["state"] = !schema.ok ? "schema_rejected" : names[i] === null ? "duplicate" : !a ? "new" : a.hash !== definitionHash(t) ? "changed" : "ok";
        return {
          name: names[i] ?? t.name, original: t.name, title: textOf(t.title ?? t.annotations?.title), description: textOf(t.description),
          readOnlyHint: t.annotations?.readOnlyHint === true, destructiveHint: t.annotations?.destructiveHint === true, openWorldHint: t.annotations?.openWorldHint === true,
          disabled: matchesTool(server.tools.disabled, t.name), readOnly: matchesTool(server.tools.readOnly, t.name), state,
          ...(!schema.ok ? { reason: schema.reason } : {}),
          ...(schema.ok && names[i] !== null ? scriptOnlyOf(schema.schema) : {}),
          ...(state === "changed" ? { previous: { description: a!.description, schemaChanged: a!.schemaHash !== schemaHash(t) } } : {}),
        };
      });
      return { list, at: f.at };
    },
    /** A deleted server: its cache is gone (the manager removes the folder). */
    forget(id: string): void { mem.delete(id); },
  };
}
export type ToolCache = ReturnType<typeof createToolCache>;
