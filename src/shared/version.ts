// GET /api/version's answer (Stage 2.5v), shared by the server (src/version.ts) and the web UI (web/features/about).
// (Stage 8.1d, D415) src/shared/ holds types only: the web bundle imports them, so no node: or Bun API here.

/**
 * { version, commit?, bun, install? }: package.json's version, the checkout's short commit, Bun's version; (Stage
 * 10.9s, D550) install: how piayn was installed (src/install-kind.ts), a git checkout, a bun global package from npm or
 * GitHub (commit: the one bun locked), another package spec, or an unpacked archive.
 */
export type VersionInfo = { version: string; commit?: string; bun: string; install?: "checkout" | "npm" | "github" | "package" | "tree" };
