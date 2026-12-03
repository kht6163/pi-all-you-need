// Settings > General > About's rows from GET /api/version (Stage 2.5v; moved from lib.js aboutRows in Stage 8.1d).
import type { VersionInfo } from "../../../src/shared/version.ts";

export type AboutRow = [key: string, value: string, muted: boolean];

/**
 * [text key, value, muted] rows: the version, the commit (a missing one shows about.noCommit, muted), Bun when given.
 * Values are short strings (anything else is dropped); no version: no rows.
 */
export function aboutRows(v: Partial<VersionInfo> | null | undefined, t: (key: string) => string): AboutRow[] {
  const s = (x: unknown): string => (typeof x === "string" && x && x.length <= 80 ? x : "");
  if (!v || !s(v.version)) return [];
  return [
    ["about.version", s(v.version), false],
    ["about.commit", s(v.commit) || t("about.noCommit"), !s(v.commit)],
    ...(s(v.bun) ? [["about.bun", s(v.bun), false] as AboutRow] : []),
  ];
}
