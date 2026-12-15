// GET /api/system-files' answer (Stage 11.1l; D564's files, src/system-files.ts): which SYSTEM.md and APPEND_SYSTEM.md a
// session of a project (or, without one, a local session's global ones) uses. Types only (src/shared/ is imported by
// the web bundle: no node: or Bun API here).

/** One file in use: the project's (<root>/.piayn/, an SSH project's on its host) or the global one ($PIAYN_HOME). No text. */
export type SystemFileRow = { scope: "project" | "global"; path: string; truncated: boolean };

export type SystemFilesAnswer = {
  /** the switch "system-files" (Settings > Extensions); off: both null (piayn's own words) */
  enabled: boolean;
  project?: string;
  /** (Stage 12.5h, D646) whether the files can be edited here: false for an SSH project's (edited on its host) */
  editable: boolean;
  system: SystemFileRow | null;
  append: SystemFileRow | null;
};

/** (Stage 12.5h, D646) GET / PUT /api/system-files/file's answer: one file as the editor gets it (src/system-files.ts). */
export type EditableSystemFile = {
  kind: "system" | "append"; scope: "project" | "global"; path: string; exists: boolean;
  /** the masked text */
  text: string;
  /** the raw bytes' hash ("" when there is no file), sent back with a save */
  version: string;
  /** why it cannot be saved here */
  locked?: "secret" | "too_large" | "not_regular";
};
