// Version metadata (Stage 2.5v): package.json's version (Stage 3.9k: a date version, YYYY.M.D, raised when main is pushed;
// a second push the same day is YYYY.M.D-2, -3, ...; the push carries a tag vYYYY.M.D — AGENTS.md §1, the version rule) and the git commit of this checkout, for `piayn --version`,
// GET /api/version and Settings > General > About. Read once per process (the server does not change under itself;
// a restart reads them again). Only these three values: no paths, no environment. Idea from pi-pocket's
// src/server/versions.ts (MIT); no code copied.
import { readFileSync } from "node:fs";
import { join } from "node:path";

const ROOT = join(import.meta.dir, "..");
/** A version string we show: semver-like, short, printable. */
const VERSION_SHAPE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,40})?$/;

export type VersionInfo = { version: string; commit?: string; bun: string };

/** package.json's version, or "0.0.0" when it is missing or odd. */
export function pkgVersion(root = ROOT): string {
  try {
    const v = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))?.version;
    return typeof v === "string" && VERSION_SHAPE.test(v) ? v : "0.0.0";
  } catch { return "0.0.0"; }
}

/** The short commit of HEAD (git rev-parse, 2 s at most), or undefined: not a checkout, no git, or a broken repo. */
export function gitSha(root = ROOT): string | undefined {
  try {
    const r = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"], {
      cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 2000,
      env: { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" },
    });
    const sha = r.success ? r.stdout.toString().trim() : "";
    return /^[0-9a-f]{4,40}$/.test(sha) ? sha : undefined;
  } catch { return undefined; }
}

let cached: VersionInfo | undefined;
/** { version, commit?, bun }, computed on the first call. */
export function versionInfo(): VersionInfo {
  if (!cached) {
    const commit = gitSha();
    cached = { version: pkgVersion(), ...(commit ? { commit } : {}), bun: Bun.version };
  }
  return cached;
}

/** The one line `piayn --version` prints: "piayn 2026.10.26 (abc1234, bun 1.4.3)". */
export function versionLine(v: VersionInfo = versionInfo()): string {
  return `piayn ${v.version} (${v.commit ? `${v.commit}, ` : ""}bun ${v.bun})`;
}
