// GET /api/version's answer (Stage 2.5v), shared by the server (src/version.ts) and the web UI (web/features/about).
// (Stage 8.1d, D415) src/shared/ holds types only: the web bundle imports them, so no node: or Bun API here.

/** { version, commit?, bun }: package.json's version, the checkout's short commit, Bun's version. */
export type VersionInfo = { version: string; commit?: string; bun: string };
