// Settings > LSP (Stage 3.9p, D176): the projects' language servers, from GET /api/lsp (src/features/lsp.ts). The tab
// (before general; its error codes read their err.<code> texts, Stage 5.8l); public/app.d/lsp.js renders it.
import { registerSettingsTab } from "./core-models";


let registered = false;
/** (Stage 8.8v, D433) What this module registers in core's registries (once per module copy): install calls it, and the page
 * (web/core/lib-setup.ts) without the export object. */
export function register(): void {
  if (registered) return;
  registered = true;
  registerSettingsTab("lsp");
}

export function install(root: any): void {
  const api = root.PiaynLib;
  register();
}
