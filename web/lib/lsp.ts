// Settings > LSP (Stage 3.9p, D176): the projects' language servers, from GET /api/lsp (src/features/lsp.ts). The tab
// (before general; its error codes read their err.<code> texts, Stage 5.8l); public/app.d/lsp.js renders it.


export function install(root: any): void {
  const api = root.PiaynLib;
  api.registerSettingsTab("lsp");
}
