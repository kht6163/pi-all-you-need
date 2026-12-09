// Version metadata (Stage 2.5v): package.json's version (Stage 3.9k: a date version, YYYY.M.D, raised when main is pushed;
// a second push the same day is YYYY.M.D-2, -3, ...; the push carries a tag vYYYY.M.D — AGENTS.md §1, the version rule) and the git commit of this checkout, for `piayn --version`,
// GET /api/version and Settings > General > About. Read once per process (the server does not change under itself;
// a restart reads them again). Only these three values: no paths, no environment. Idea from pi-pocket's
// src/server/versions.ts (MIT); no code copied.
// (Stage 10.9s, D550) And how it was installed (src/install-kind.ts): the commit is a checkout's only (a global package
// inside a dotfiles repository showed that repository's), a GitHub install's is the one bun's global lock pins.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { installKind, installName } from "./install-kind.ts";
import { ownCommandEnv } from "./search-path.ts";
import type { VersionInfo } from "./shared/version.ts";

const ROOT = join(import.meta.dir, "..");
/** A version string we show: semver-like, short, printable. */
const VERSION_SHAPE = /^\d{1,4}\.\d{1,4}\.\d{1,4}(?:[-+][0-9A-Za-z.-]{1,40})?$/;

export type { VersionInfo };

/** package.json's version, or "0.0.0" when it is missing or odd. */
export function pkgVersion(root = ROOT): string {
  try {
    const v = JSON.parse(readFileSync(join(root, "package.json"), "utf8"))?.version;
    return typeof v === "string" && VERSION_SHAPE.test(v) ? v : "0.0.0";
  } catch { return "0.0.0"; }
}

/**
 * The short commit of HEAD (git rev-parse, 2 s at most), or undefined: not a checkout (Stage 10.9s: root itself has no
 * .git — git would answer a repository above it), no git, or a broken repo.
 * (Stage 7.1n, D380) git is the one PATH's absolute entries name, with only those in its PATH (src/search-path.ts
 * ownCommandEnv): an empty, "." or relative entry of the server's PATH (a systemd unit's is the installing shell's)
 * would be the checkout, where a `git` file is not git.
 */
export function gitSha(root = ROOT): string | undefined {
  if (installKind(root).kind !== "checkout") return undefined;
  try {
    const env = ownCommandEnv({ ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0" }, { win: false });
    const git = Bun.which("git", { PATH: env.PATH!, cwd: "/" });
    if (!git) return undefined;
    const r = Bun.spawnSync([git, "rev-parse", "--short", "HEAD"], {
      cwd: root, stdin: "ignore", stdout: "pipe", stderr: "ignore", timeout: 2000, env,
    });
    const sha = r.success ? r.stdout.toString().trim() : "";
    return /^[0-9a-f]{4,40}$/.test(sha) ? sha : undefined;
  } catch { return undefined; }
}

/** { version, commit?, bun, install } of the piayn in root. */
export function versionOf(root: string): VersionInfo {
  const k = installKind(root);
  const commit = k.kind === "checkout" ? gitSha(root) : k.kind === "package" && k.via === "github" ? k.commit : undefined;
  return { version: pkgVersion(root), ...(commit ? { commit } : {}), bun: Bun.version, install: installName(k) };
}

let cached: VersionInfo | undefined;
/** This piayn's versionOf, computed on the first call. */
export function versionInfo(): VersionInfo {
  if (!cached) cached = versionOf(ROOT);
  return cached;
}

/**
 * The one line `piayn --version` prints: "piayn 2026.10.26 (abc1234, bun 1.4.3)" (a checkout), "(npm, bun 1.4.3)",
 * "(github 9d24b82, bun 1.4.3)", "(package, bun …)", or "(bun 1.4.3)" (an unpacked archive).
 */
export function versionLine(v: VersionInfo = versionInfo()): string {
  const how = v.install === "npm" || v.install === "github" || v.install === "package" ? `${v.install}${v.commit ? ` ${v.commit}` : ""}, ` : v.commit ? `${v.commit}, ` : "";
  return `piayn ${v.version} (${how}bun ${v.bun})`;
}
