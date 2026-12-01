// The language servers piayn knows (Stage 3.9p, D176; the wiki's LSP design page §3), fixed in code: which files each
// one serves and how it starts. TypeScript / JavaScript and Python run from the packages piayn ships (src/lsp/bundle.ts)
// with the backend's runtime (the server's bun locally, an SSH host's helper runtime); TypeScript uses the project's own
// typescript when it has one (node_modules/typescript/lib/tsserver.js at the root), else the shipped one. Rust runs the
// rust-analyzer piayn installs on the computer where the project is (Stage 3.9s, src/lsp/binaries.ts: a pinned release
// downloaded by the server, run from its folder locally or uploaded to the SSH host).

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
  start(o: { runtime: string; bundle: string; projectTs?: string; binary?: string }): LspStart;
};

export const LSP_SERVERS: readonly LspServerDef[] = [
  {
    id: "typescript", name: "typescript-language-server", bundled: true,
    exts: { ".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascriptreact" },
    start: (o) => ({
      argv: [o.runtime, `${o.bundle}/typescript-language-server/lib/cli.mjs`, "--stdio"],
      init: { tsserver: { path: o.projectTs ?? `${o.bundle}/typescript/lib`, logVerbosity: "off" }, locale: "en", preferences: { includeCompletionsForModuleExports: false } },
    }),
  },
  {
    id: "python", name: "basedpyright", bundled: true,
    exts: { ".py": "python", ".pyi": "python" },
    start: (o) => ({ argv: [o.runtime, `${o.bundle}/basedpyright/langserver.index.js`, "--stdio"] }),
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
