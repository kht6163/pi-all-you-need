"use strict";
// Settings > LSP (Stage 3.9p, D176): the projects' language servers, from GET /api/lsp (src/features/lsp.ts). The tab
// (before general; its error codes read their err.<code> texts, Stage 5.8l); public/app.d/lsp.js renders it.
(function (root) {
  const api = root.PiaynLib;
  api.registerSettingsTab("lsp");
})(typeof window !== "undefined" ? window : globalThis);
