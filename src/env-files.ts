// (Stage 10.9u) The .env files bun read when piayn started in a folder, and the keys that differ in them later. A
// supervised serve's supervisor reads them once (bun, at its start) and starts every server with that environment
// (bin/piayn.ts superviseServe, --no-env-file); a restart this process makes (Settings > General > Restart server,
// SIGUSR2) keeps it, so a .env changed since (PIAYN_AUTH=token, say) is not taken. The supervisor says so at such a
// restart: the keys' names, never a value. (A service's restart is the whole unit's: its new supervisor reads them.)
// Bun's files and order: .env, then .env.production / .env.development / .env.test by NODE_ENV (development when
// unset), then .env.local (not under test); a later file wins. Lines are read as `[export] KEY=value` with the value as
// written (quotes and all): a change of quoting counts as a change. A leaf module.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/** The .env files bun reads in a folder, in its order (a later one wins). */
export function envFileNames(nodeEnv: string | undefined): string[] {
  const mode = nodeEnv === "production" ? "production" : nodeEnv === "test" ? "test" : "development";
  return [".env", `.env.${mode}`, ...(mode === "test" ? [] : [".env.local"])];
}

/** The `[export] KEY=value` lines of a .env text into `into` (key → the value as written, trimmed). */
export function parseEnvText(text: string, into = new Map<string, string>()): Map<string, string> {
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_.-]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) into.set(m[1]!, m[2]!);
  }
  return into;
}

/** The keys and values of the .env files in dir (missing or unreadable files: none). */
export function readEnvFiles(dir: string, nodeEnv: string | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const name of envFileNames(nodeEnv)) {
    let text: string;
    try { text = readFileSync(join(dir, name), "utf8"); } catch { continue; }
    parseEnvText(text, out);
  }
  return out;
}

/** The keys added, removed or with another value, sorted. */
export function changedEnvKeys(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>): string[] {
  const keys = new Set([...before.keys(), ...after.keys()]);
  return [...keys].filter((k) => before.get(k) !== after.get(k)).sort();
}

/** The supervisor's line at a restart when the .env files changed since its start (names only), else undefined. */
export function envChangeNote(before: ReadonlyMap<string, string>, after: ReadonlyMap<string, string>, max = 10): string | undefined {
  const keys = changedEnvKeys(before, after);
  if (!keys.length) return undefined;
  const list = `${keys.slice(0, max).join(", ")}${keys.length > max ? ` and ${keys.length - max} more` : ""}`;
  return `a .env file changed since piayn started (${list}): the restarted server keeps the environment of that start; stop piayn (Ctrl+C) and start it again to use the change`;
}
