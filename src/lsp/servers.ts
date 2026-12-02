// The language servers piayn knows (Stage 3.9p, D176; the wiki's LSP design page §3), fixed in code: which files each
// one serves and how it starts. TypeScript / JavaScript and Python run from the packages piayn ships (src/lsp/bundle.ts)
// with the backend's runtime (the server's bun locally, an SSH host's helper runtime); TypeScript uses the project's own
// typescript when it has one (node_modules/typescript/lib/tsserver.js at the root), else the shipped one. Rust runs the
// rust-analyzer piayn installs on the computer where the project is (Stage 3.9s, src/lsp/binaries.ts: a pinned release
// downloaded by the server, run from its folder locally or uploaded to the SSH host).
// (Stage 7.2a, D381) A server runs in the project's folder and runs the project's own code and settings as an editor's
// would (its TypeScript, a .venv's Python, Rust build scripts, bunfig.toml's preload: the owner's decision), but reads
// none of the project's .env files: lspRuntime.

export type LspServerId = "typescript" | "python" | "rust";
export type LspStart = { argv: string[]; init?: unknown };
export type LspServerDef = {
  id: LspServerId;
  /** shown in Settings > LSP */
  name: string;
  /** file extension (lower case, with the dot) -> the LSP languageId */
  exts: Record<string, string>;
  /** whether it needs the shipped packages (lspHost) */
  bundled: boolean;
  /** a native binary piayn installs where the project is (Stage 3.9s, src/lsp/binaries.ts; lspBinary) */
  binary?: "rust-analyzer";
  /** runtime: the runtime's argv (lspRuntime; empty for a native server) */
  start(o: { runtime: readonly string[]; bundle: string; projectTs?: string; binary?: string }): LspStart;
};

/** A backend's runtime for the shipped servers (src/backend.ts lspHost): the server's bun, or an SSH host's bun or node. */
export type LspRuntimeHost = { runtime: string; kind: "bun" | "node"; version: string };
/** (Stage 7.2a, D381) bun's flag that loads no .env file (bun 1.3.3 and later; BUN_OPTIONS since 1.2.15). */
export const NO_ENV_FILE = "--no-env-file";
export const NO_ENV_FILE_MIN_BUN = [1, 3, 3] as const;
const atLeast = (v: string, min: readonly number[]) => {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v);
  if (!m) return false;
  for (let i = 0; i < 3; i++) { const n = Number(m[i + 1]); if (n !== min[i]) return n > min[i]!; }
  return true;
};
/**
 * (Stage 7.2a, D381) How a shipped server's runtime starts, so that it reads none of the project's .env files (bun loads
 * .env, .env.local and .env.<NODE_ENV> from the folder it starts in, the project's, into its environment and so into
 * every child's): bun with --no-env-file, and BUN_OPTIONS=--no-env-file for the bun processes it starts itself
 * (typescript-language-server forks tsserver with arguments of its own, cwd the project's: the flag alone stayed in the
 * parent). BUN_OPTIONS replaces the account's own (its --env-file could name one). bunfig.toml still applies: its preload
 * runs (decision 1). A bun older than 1.3.3 knows no such flag: refused (the host's runtime can be node or a newer bun).
 * node reads no .env by itself: as it is.
 */
export function lspRuntime(h: LspRuntimeHost): { argv: string[]; env: Record<string, string> } {
  if (h.kind === "node") return { argv: [h.runtime], env: {} };
  if (!atLeast(h.version, NO_ENV_FILE_MIN_BUN)) throw new Error(`the language servers need bun ${NO_ENV_FILE_MIN_BUN.join(".")} or later (this one is ${h.version || "of an unknown version"}) or node 20 or later`);
  return { argv: [h.runtime, NO_ENV_FILE], env: { BUN_OPTIONS: NO_ENV_FILE } };
}

export const LSP_SERVERS: readonly LspServerDef[] = [
  {
    id: "typescript", name: "typescript-language-server", bundled: true,
    exts: { ".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascriptreact" },
    start: (o) => ({
      argv: [...o.runtime, `${o.bundle}/typescript-language-server/lib/cli.mjs`, "--stdio"],
      init: { tsserver: { path: o.projectTs ?? `${o.bundle}/typescript/lib`, logVerbosity: "off" }, locale: "en", preferences: { includeCompletionsForModuleExports: false } },
    }),
  },
  {
    id: "python", name: "basedpyright", bundled: true,
    exts: { ".py": "python", ".pyi": "python" },
    start: (o) => ({ argv: [...o.runtime, `${o.bundle}/basedpyright/langserver.index.js`, "--stdio"] }),
  },
  {
    id: "rust", name: "rust-analyzer", bundled: false, binary: "rust-analyzer",
    exts: { ".rs": "rust" },
    start: (o) => ({ argv: [o.binary ?? "rust-analyzer"] }),
  },
];

/** The server for a path (by its extension), with the document's languageId. */
export function serverFor(path: string): { def: LspServerDef; languageId: string } | undefined {
  const dot = path.lastIndexOf("."), slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (dot <= slash + 1) return undefined;
  const ext = path.slice(dot).toLowerCase();
  for (const def of LSP_SERVERS) if (Object.hasOwn(def.exts, ext)) return { def, languageId: def.exts[ext]! };
  return undefined;
}
