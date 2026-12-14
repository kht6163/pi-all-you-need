// MCP source rules (Stage 3.7b, D134; docs/mcp-design.md §1.2, §2.1, §2.8, §7.3), read from every file under src/
// (serverSource() reads only server.ts and src/features, so this walks src/ itself):
// - only src/features/mcp.ts (the routes) makes the MCP store and calls its write methods (no other file under src/;
//   the manager has no getter that hands the store out); the agent, PiP, code mode,
//   subagents, teams and the MCP tools never import the store, the import parser or the routes module;
// - no code names a project's own MCP config file (nothing reads one: import takes pasted text only);
// - the SDK's own stdio transport is never used, and the SDK is never imported statically (a type import only: the
//   manager loads it with import() on the first start);
// - no MCP CLI (approval is the UI's confirm dialog in both auth modes).
// Run:
//   bun test tests/mcp-sources.test.ts
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { cleanEnv, ROOT } from "./helpers/env.ts";

cleanEnv();

/** Every .ts file under src/, as repo-relative paths, with its text. */
function srcFiles(dir = join(ROOT, "src")): { path: string; text: string }[] {
  return readdirSync(dir).sort().flatMap((f) => {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) return srcFiles(p);
    return f.endsWith(".ts") ? [{ path: relative(ROOT, p), text: readFileSync(p, "utf8") }] : [];
  });
}
/** The text's import declarations (static ones, comments left out), whitespace folded. */
const imports = (text: string) => [...text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "").matchAll(/^\s*import\s+([\s\S]*?)\s+from\s+"([^"]+)";?/gm)].map((m) => ({ what: m[1]!.replace(/\s+/g, " "), from: m[2]! }));

describe("MCP sources", () => {
  const files = srcFiles();
  test("the walk sees the MCP modules", () => {
    for (const p of ["src/mcp/config.ts", "src/mcp/store.ts", "src/mcp/import.ts", "src/mcp/launch.ts", "src/mcp/manager.ts", "src/mcp/transports.ts", "src/mcp/types.ts", "src/features/mcp.ts", "src/server.ts", "src/agent.ts"]) {
      expect([p, files.some((f) => f.path === p)]).toEqual([p, true]);
    }
  });

  test("only src/features/mcp.ts makes the store and writes through it; the agent side never imports the config, import or routes modules", () => {
    const valueImport = files.filter((f) => imports(f.text).some((i) => /mcp\/store\.ts$/.test(i.from) && !i.what.startsWith("type ") && /(^|[{,]\s*)McpStore\b/.test(i.what)));
    expect(valueImport.map((f) => f.path)).toEqual(["src/features/mcp.ts"]);
    expect(files.filter((f) => /new McpStore\(/.test(f.text)).map((f) => f.path)).toEqual(["src/features/mcp.ts"]);
    // the files that name the store at all: its module, the routes, and the manager (a type: it only reads)
    expect(files.filter((f) => /\bMcpStore\b/.test(f.text)).map((f) => f.path)).toEqual(["src/features/mcp.ts", "src/mcp/manager.ts", "src/mcp/store.ts"]);
    const writes = /\bstore\.(create|replace|remove|setApproval|setProjectOff|setRuntimes|removeProject|sweep|ack)\(/;
    // every file that is MCP code or imports it (other features have their own `store`s), but the routes
    const mcpSide = files.filter((f) => f.path !== "src/features/mcp.ts" && (f.path.startsWith("src/mcp/") || imports(f.text).some((i) => /(^|\/)mcp(\/|\.ts$)/.test(i.from))));
    expect(mcpSide.map((f) => f.path)).toContain("src/server.ts");
    expect(mcpSide.filter((f) => writes.test(f.text)).map((f) => f.path)).toEqual([]);
    // the manager never hands its store out (server.ts gives the manager to openAgent): no `attached` getter or reader
    expect(mcpSide.filter((f) => /\.attached\b|get attached\(/.test(f.text)).map((f) => f.path)).toEqual([]);
    expect(writes.test(files.find((f) => f.path === "src/features/mcp.ts")!.text)).toBe(true);
    const agentSide = ["src/agent.ts", "src/pip.ts", "src/codemode.ts", "src/subagents.ts", "src/teams.ts", "src/features/pip.ts", "src/features/subagents.ts", "src/features/teams.ts", "src/mcp/tools.ts"];
    for (const f of files.filter((x) => agentSide.includes(x.path))) {
      const bad = imports(f.text).filter((i) => /mcp\/(config|import|launch|store)\.ts$|features\/mcp\.ts$/.test(i.from));
      expect([f.path, bad, /\bMcpStore\b/.test(f.text)]).toEqual([f.path, [], false]);
    }
  });

  test("no code names a project's MCP config file; no SDK stdio transport; the SDK only as a type statically", () => {
    for (const f of files) {
      for (const name of [".mcp.json", ".pi/mcp.json", ".cursor/mcp.json", "StdioClientTransport", "@modelcontextprotocol/client/stdio"]) expect([f.path, name, f.text.includes(name)]).toEqual([f.path, name, false]);
      const sdk = imports(f.text).filter((i) => i.from.startsWith("@modelcontextprotocol/") && !i.what.startsWith("type "));
      expect([f.path, sdk]).toEqual([f.path, []]);
    }
    const manager = files.find((f) => f.path === "src/mcp/manager.ts")!.text;
    expect(manager).toContain('await import("@modelcontextprotocol/client")');
    expect(manager).toContain('await import("./transports.ts")');
  });

  test("no MCP CLI: bin/piayn.ts and src/cli-help.ts name no mcp command", () => {
    for (const p of ["bin/piayn.ts", "src/cli-help.ts"]) expect([p, /\bmcp\b/i.test(readFileSync(join(ROOT, p), "utf8"))]).toEqual([p, false]);
  });

  // Stage 6.0g (D332, fail closed): a message is a person's only by the mark the routes a person uses write
  // (src/mcp/tools.ts personRequest); no other code writes it, so a new path that forgets its prefix is not a person's
  // (Stage 12.2d, D623) and a person's Work map feedback: its route marks it, its follower task sends it (src/feedback.ts)
  test("only a person's routes mark a message as a person's: POST /messages (and its @agent call), a resend's fork, a plan's approval, a feedback", () => {
    const ROUTES = ["src/features/fork.ts", "src/features/messages.ts", "src/features/plan.ts"];
    const code = (t: string) => t.replace(/\/\*[\s\S]*?\*\//g, "").replace(/(^|[^:])\/\/.*$/gm, "$1");
    expect(files.filter((f) => /\bpersonRequest\(/.test(code(f.text)) && f.path !== "src/mcp/tools.ts").map((f) => f.path)).toEqual(["src/features/feedback.ts", ...ROUTES]);
    // nothing builds the mark by hand
    expect(files.filter((f) => /["'`]person:/.test(code(f.text)) && f.path !== "src/mcp/tools.ts").map((f) => f.path)).toEqual([]);
    // every send in those routes carries it
    for (const p of ROUTES) {
      const t = code(files.find((f) => f.path === p)!.text);
      const sends = t.match(/\bsendMessage\([^\n]*/g) ?? [];
      expect([p, sends.length > 0, sends.filter((s) => !/\brequestId: (?:mark|personRequest\()/.test(s))]).toEqual([p, true, []]);
    }
  });
});
