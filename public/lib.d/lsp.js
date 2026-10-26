"use strict";
// Settings > LSP (Stage 3.9p, D176): the projects' language servers, from GET /api/lsp (src/features/lsp.ts). The tab
// (before general) and its error codes; public/app.d/lsp.js renders it.
(function (root) {
  const api = root.PiaynLib;
  api.registerSettingsTab("lsp");
  api.registerErrors({ no_such_server: "err.no_such_server" });
})(typeof window !== "undefined" ? window : globalThis);
