// GET /api/system-files' answer (Stage 11.1l; D564's files, src/system-files.ts): which SYSTEM.md and APPEND_SYSTEM.md a
// session of a project (or, without one, a local session's global ones) uses. Types only (src/shared/ is imported by
// the web bundle: no node: or Bun API here).

/** One file in use: the project's (<root>/.piayn/, an SSH project's on its host) or the global one ($PIAYN_HOME). No text. */
export type SystemFileRow = { scope: "project" | "global"; path: string; truncated: boolean };

export type SystemFilesAnswer = {
  /** the switch "system-files" (Settings > Extensions); off: both null (piayn's own words) */
  enabled: boolean;
  project?: string;
  system: SystemFileRow | null;
  append: SystemFileRow | null;
};
