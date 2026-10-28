// The language servers piayn ships (Stage 3.9p, D176; the wiki's LSP design page §3): npm packages in piayn's own
// node_modules (package.json dependencies, pinned: typescript-language-server, typescript, basedpyright), never
// installed at run time. A local project's sandbox binds each package read-only at LSP_MOUNT/<package> (every command
// sandbox, like Archify's package: src/sandbox.ts commandBwrapArgs), so a server runs there with the sandbox's bun and
// sees only the project. An SSH host gets the same packages as one archive (Stage 3.9q, src/lsp/remote.ts).
// PIAYN_LSP_DIR: another folder holding the packages (tests: a fixture of fake servers); "off": no language server at
// all (every test server unless it asks for one: tests/helpers/server.ts NO_LSP).
import { existsSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { LSP_BIN_MOUNT, lspBinDir } from "./binaries.ts";

/** Where a sandbox sees the packages (read-only). */
export const LSP_MOUNT = "/run/piayn/lsp";
/** The packages, by folder name. */
export const LSP_PACKAGES = ["typescript-language-server", "typescript", "basedpyright"] as const;
export type LspPackage = (typeof LSP_PACKAGES)[number];

/** The folder holding the packages, or undefined when language servers are off (PIAYN_LSP_DIR=off). */
export function lspPackagesDir(): string | undefined {
  const v = process.env.PIAYN_LSP_DIR;
  if (v === "off") return undefined;
  return resolve(v ?? join(import.meta.dir, "..", "..", "node_modules"));
}
/** A package's real folder, when it is there. */
export function lspPackage(name: LspPackage): string | undefined {
  const d = lspPackagesDir();
  if (!d) return undefined;
  try { const p = realpathSync(join(d, name)); return existsSync(join(p, "package.json")) ? p : undefined; } catch { return undefined; }
}
/** bwrap arguments of a command sandbox: each package there, read-only at LSP_MOUNT/<name> (after /run's tmpfs). */
export function lspBinds(): string[] {
  const out: string[] = [];
  for (const name of LSP_PACKAGES) {
    const p = lspPackage(name);
    if (p) out.push("--ro-bind", p, `${LSP_MOUNT}/${name}`);
  }
  // the binaries piayn downloaded (Stage 3.9s, src/lsp/binaries.ts), read-only
  const bins = lspBinDir();
  if (bins) out.push("--ro-bind-try", bins, LSP_BIN_MOUNT);
  return out;
}
