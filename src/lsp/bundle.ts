// The language servers piayn ships (Stage 3.9p, D176; the wiki's LSP design page §3): npm packages in piayn's own
// node_modules (package.json dependencies, pinned: typescript-language-server, typescript, basedpyright), never
// installed at run time. A local project's server runs from the package's own folder with the server's bun (Stage
// 6.4a, D351: until then a sandbox bound each package read-only at /run/piayn/lsp/<package>). An SSH host gets the same
// packages as one archive (Stage 3.9q, src/lsp/remote.ts).
// (Stage 10.9s, D550) Each package is found by node's lookup from piayn's folder (src/install-kind.ts findPackage): a
// checkout's node_modules, or a bun global install's, where bun hoists them beside piayn (and nests one under
// piayn/node_modules when another global package holds another version) — never one folder for the three.
// PIAYN_LSP_DIR: another folder holding the packages (tests: a fixture of fake servers); "off": no language server at
// all (every test server unless it asks for one: tests/helpers/server.ts NO_LSP).
import { existsSync, realpathSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { findPackage } from "../install-kind.ts";

/** The packages, by folder name. */
export const LSP_PACKAGES = ["typescript-language-server", "typescript", "basedpyright"] as const;
export type LspPackage = (typeof LSP_PACKAGES)[number];

const PIAYN_ROOT = join(import.meta.dir, "..", "..");

/**
 * The folder holding the packages (PIAYN_LSP_DIR's, or the one node's lookup finds typescript-language-server in), or
 * undefined when language servers are off (PIAYN_LSP_DIR=off).
 */
export function lspPackagesDir(): string | undefined {
  const v = process.env.PIAYN_LSP_DIR;
  if (v === "off") return undefined;
  if (v !== undefined) return resolve(v);
  const p = findPackage(LSP_PACKAGES[0], PIAYN_ROOT);
  return p ? dirname(p) : join(PIAYN_ROOT, "node_modules");
}
/** A package's real folder, when it is there. */
export function lspPackage(name: LspPackage): string | undefined {
  const v = process.env.PIAYN_LSP_DIR;
  if (v === "off") return undefined;
  const p = v !== undefined ? join(resolve(v), name) : findPackage(name, PIAYN_ROOT);
  if (!p) return undefined;
  try { const r = realpathSync(p); return existsSync(join(r, "package.json")) ? r : undefined; } catch { return undefined; }
}
/** Every package's real folder (a local backend's lspHost: src/project-runner.ts), or undefined when one is missing. */
export function lspPackages(): Record<LspPackage, string> | undefined {
  const out: Partial<Record<LspPackage, string>> = {};
  for (const n of LSP_PACKAGES) { const p = lspPackage(n); if (!p) return undefined; out[n] = p; }
  return out as Record<LspPackage, string>;
}
