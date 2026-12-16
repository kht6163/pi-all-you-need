// The language servers piayn knows (Stage 3.9p, D176; the wiki's LSP design page §3), fixed in code: which files each
// one serves and how it starts. TypeScript / JavaScript and Python run from the packages piayn ships (src/lsp/bundle.ts)
// with the backend's runtime (the server's bun locally, an SSH host's helper runtime); TypeScript uses the project's own
// typescript when it has one (node_modules/typescript/lib/tsserver.js at the root), else the shipped one. Rust runs the
// rust-analyzer piayn installs on the computer where the project is (Stage 3.9s, src/lsp/binaries.ts: a pinned release
// downloaded by the server, run from its folder locally or uploaded to the SSH host).
// (Stage 7.2a, D381) A server runs in the project's folder and runs the project's own code and settings as an editor's
// would (its TypeScript, a .venv's Python, Rust build scripts, bunfig.toml's preload: the owner's decision), but reads
// none of the project's .env files: lspRuntime.
import { BUN_OPTIONS_MIN_BUN, bunAtLeast, NO_ENV_FILE, NO_ENV_FILE_MIN_BUN, noEnvFileArgs } from "../bun-env.ts";
import type { LspPackage } from "./bundle.ts";

export type LspServerId = "typescript" | "python" | "rust";
/** after: requests sent once initialized, before any document (a failed one is logged, not fatal) */
export type LspStart = { argv: string[]; init?: unknown; after?: { method: string; params: unknown }[] };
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
  /**
   * (Stage 12.6f, D655) names in each of its workspace folders whose change restarts it at its next use: a file's size or
   * mtime, or whether it is there at all (src/lsp/manager.ts LspInstance.relock) — what it no longer watches itself
   */
  restartOn?: readonly string[];
  /** runtime: the runtime's argv (lspRuntime; empty for a native server) */
  start(o: LspStartOptions): LspStart;
};
/**
 * `bundle`: the folder holding the shipped packages (an SSH host's upload); (Stage 10.9s, D550) `pkg`: each package's
 * own folder instead (a local backend: node's lookup finds them apart in a bun global install).
 */
export type LspStartOptions = { runtime: readonly string[]; bundle: string; pkg?: Partial<Record<LspPackage, string>>; projectTs?: string; binary?: string; root?: string };
/** A shipped package's folder for a start. */
const pkgDir = (o: LspStartOptions, name: LspPackage) => o.pkg?.[name] ?? `${o.bundle}/${name}`;

/** A backend's runtime for the shipped servers (src/backend.ts lspHost): the server's bun, or an SSH host's bun or node. */
export type LspRuntimeHost = { runtime: string; kind: "bun" | "node"; version: string };
/** (Stage 7.2a, D381; in src/bun-env.ts since 7.3e) bun's flag that loads no .env file, bun 1.3.3 and later. */
export { NO_ENV_FILE, NO_ENV_FILE_MIN_BUN };
/**
 * (Stage 7.2a, D381) How a shipped server's runtime starts, so that it reads none of the project's .env files (bun loads
 * .env, .env.local and .env.<NODE_ENV> from the folder it starts in, the project's, into its environment and so into
 * every child's): bun with --no-env-file, and BUN_OPTIONS=--no-env-file for the bun processes it starts itself
 * (typescript-language-server forks tsserver with arguments of its own, cwd the project's: the flag alone stayed in the
 * parent). BUN_OPTIONS replaces the account's own (its --env-file could name one). bunfig.toml still applies: its preload
 * runs (decision 1). (Stage 7.4a, D384) A bun older than 1.3.3 knows no such flag and ignores it without a word: it gets
 * src/bun-env.ts noEnvFileArgs's --env-file=/dev/null, in both places (an explicit file replaces its own list; the
 * language servers run on Linux and macOS only). A bun older than 1.2.15 reads no BUN_OPTIONS, so nothing reaches the
 * bun processes the server starts: refused, as one whose version is not read (the host's runtime can be node or a newer
 * bun). Measured with the real bun 1.1.45, 1.2.0, 1.2.14, 1.2.15, 1.2.23, 1.3.2 (a fork with its own execArgv and a
 * spawn of process.execPath, NODE_ENV unset, production, test). node reads no .env by itself: as it is.
 */
export function lspRuntime(h: LspRuntimeHost): { argv: string[]; env: Record<string, string> } {
  if (h.kind === "node") return { argv: [h.runtime], env: {} };
  checkLspRuntime(h);
  const args = noEnvFileArgs("bun", h.version, "posix");
  return { argv: [h.runtime, ...args], env: { BUN_OPTIONS: args.join(" ") } };
}

/**
 * (Stage 7.4c, D384) Throws lspRuntime's refusal of a runtime: a bun older than 1.2.15 (or of a version not read). An SSH
 * host's lspHost asks first, before it sends the servers there (src/ssh/remote.ts): the same why, nothing installed.
 */
export function checkLspRuntime(h: Pick<LspRuntimeHost, "kind" | "version">): void {
  if (h.kind === "bun" && !bunAtLeast(h.version, BUN_OPTIONS_MIN_BUN)) throw new Error(`the language servers need bun ${BUN_OPTIONS_MIN_BUN.join(".")} or later (this one is ${h.version || "of an unknown version"}) or node 20 or later`);
}

/**
 * (Stage 12.6f, D655) tsserver's watch options for a project at `root`: no watch of a node_modules folder or anything in
 * it, in the project (its worktrees are inside it) or in a folder above it (module resolution looks up there too). An
 * editor's tsserver watched 56,625 inotify watches of which 95% were under node_modules, and used up the system's limit;
 * a package installed or upgraded is seen instead through the lockfiles (restartOn). Folders, not a name anywhere: a
 * project that is itself inside a node_modules folder keeps the watches of its own files.
 */
export function noNodeModulesWatch(root: string): { excludeDirectories: string[]; excludeFiles: string[] } {
  const dirs = [`${root}/**/node_modules`];
  for (let d = root; d.lastIndexOf("/") >= 0 && d !== "/";) { d = d.slice(0, d.lastIndexOf("/")) || "/"; dirs.push(`${d === "/" ? "" : d}/node_modules`); }
  return { excludeDirectories: dirs, excludeFiles: dirs.map((d) => `${d}/**`) };
}

/** (Stage 12.6f, D655) what a package installed or upgraded changes in a folder (one of LspServerDef.restartOn). */
export const NODE_LOCKFILES = ["bun.lock", "bun.lockb", "package-lock.json", "pnpm-lock.yaml", "yarn.lock", "node_modules"] as const;

export const LSP_SERVERS: readonly LspServerDef[] = [
  {
    id: "typescript", name: "typescript-language-server", bundled: true,
    exts: { ".ts": "typescript", ".mts": "typescript", ".cts": "typescript", ".tsx": "typescriptreact", ".js": "javascript", ".mjs": "javascript", ".cjs": "javascript", ".jsx": "javascriptreact" },
    restartOn: NODE_LOCKFILES,
    start: (o) => ({
      argv: [...o.runtime, `${pkgDir(o, "typescript-language-server")}/lib/cli.mjs`, "--stdio"],
      init: { tsserver: { path: o.projectTs ?? `${pkgDir(o, "typescript")}/lib`, logVerbosity: "off" }, locale: "en", preferences: { includeCompletionsForModuleExports: false } },
      // (Stage 12.6f, D655) typescript-language-server 4.4 passes no watch options of its own (its initializationOptions
      // and settings have none): tsserver's configure (sent to both of its tsservers) through its tsserverRequest
      // command, before any document, as tsserver takes them for the watches made after
      ...(o.root ? { after: [{ method: "workspace/executeCommand", params: { command: "typescript.tsserverRequest", arguments: ["configure", { watchOptions: noNodeModulesWatch(o.root) }] } }] } : {}),
    }),
  },
  {
    id: "python", name: "basedpyright", bundled: true,
    exts: { ".py": "python", ".pyi": "python" },
    start: (o) => ({ argv: [...o.runtime, `${pkgDir(o, "basedpyright")}/langserver.index.js`, "--stdio"] }),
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
