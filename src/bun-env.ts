// How piayn starts a bun that loads none of the .env files of the folder it starts in (Stage 7.2a, D381: the language
// servers; Stage 7.3e, D383: the SSH remote helper). bun loads .env, .env.local and .env.<NODE_ENV> (development when
// unset; .local beside each but test's) from its working folder into process.env, and so into every child's.
// bunfig.toml is not this module's: it still applies (the owner's decision, D381). No import: the remote helper's bundle
// (src/ssh/remote-helper.ts) takes it too.

/** bun's flag that loads no .env file (bun 1.3.3 and later; BUN_OPTIONS since 1.2.15). */
export const NO_ENV_FILE = "--no-env-file";
export const NO_ENV_FILE_MIN_BUN = [1, 3, 3] as const;
/**
 * (Stage 7.4a, D384) The first bun that reads BUN_OPTIONS (arguments taken before every bun command line, so by the bun
 * processes a bun starts too): 1.2.15 (1.2.14 and older ignore it: their children loaded the .env again).
 */
export const BUN_OPTIONS_MIN_BUN = [1, 2, 15] as const;
/** Whether a version string (`1.2.3`, a leading v allowed) is at least `min`; one bun cannot read is not. */
export function bunAtLeast(v: string, min: readonly number[]): boolean {
  const m = /^v?(\d+)\.(\d+)\.(\d+)/.exec(v);
  if (!m) return false;
  for (let i = 0; i < 3; i++) { const n = Number(m[i + 1]); if (n !== min[i]) return n > min[i]!; }
  return true;
}
/**
 * The arguments (before the script) with which a runtime of `kind` and `version` loads no .env file: bun 1.3.3 and
 * later --no-env-file; an older bun (the SSH helper takes 1.2 and later), or one whose version is not read, knows no
 * such flag and ignores it without a word (bun 1.1.0, 1.2.23, 1.3.2: exit 0, the .env read), but an explicit
 * --env-file replaces its own list: the null device (`/dev/null`, Windows `NUL`), an empty file or none at all (a
 * missing explicit file is skipped) — checked with those three and 1.4.3: none of the names loaded, NODE_ENV production
 * and test too, bunfig.toml's preload still run. node reads no .env by itself: nothing.
 */
export function noEnvFileArgs(kind: "bun" | "node", version: string, flavor: "posix" | "win32"): string[] {
  if (kind !== "bun") return [];
  if (bunAtLeast(version, NO_ENV_FILE_MIN_BUN)) return [NO_ENV_FILE];
  return [`--env-file=${flavor === "win32" ? "NUL" : "/dev/null"}`];
}
