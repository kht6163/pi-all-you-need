// PIAYN_HOME holds ALL runtime state (precedence: --home > $PIAYN_HOME > ~/.piayn; an empty value counts as unset;
// normalized with realpath). Permissions: PIAYN_HOME is created 700 (an existing directory you point --home at keeps
// its mode); piayn's own state dirs (data/, data/run/..., logs/) and the workspace (after realpath) are always 700.
//   $PIAYN_HOME/models.json   model config (Pi's models.json schema; apiKey must be a "$ENV_VAR" reference)
//                             [PIAYN_MODELS_JSON overrides the file path]
//   $PIAYN_HOME/data/         piayn.sqlite (+wal/shm), auth.json, sessions.json, piayn.lock, run/ (sandbox shell, pidfiles)
//   $PIAYN_HOME/logs/         server.log
//   $PIAYN_HOME/workspace/    the only directory tools can see [PIAYN_WORKSPACE overrides]
// There is no fallback to any other config directory.
import { chmodSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { sep } from "node:path";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

let resolvedHome: string | undefined;

const expand = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/** Resolve PIAYN_HOME once: --home > env > ~/.piayn; ~ expanded, relative resolved, created 700, symlinks resolved. */
export function initHome(cliHome?: string): string {
  const pick = (v: string | undefined) => (v !== undefined && v.trim() !== "" ? v : undefined);
  if (cliHome !== undefined && pick(cliHome) === undefined) throw new Error("--home needs a non-empty directory");
  const raw = pick(cliHome) ?? pick(process.env.PIAYN_HOME) ?? "~/.piayn";
  const abs = resolve(expand(raw));
  const existed = existsSync(abs);
  mkdirSync(abs, { recursive: true, mode: 0o700 });
  const real = realpathSync(abs);
  if (!existed) chmodSync(real, 0o700);
  resolvedHome = real;
  return real;
}
export function piaynHome(): string {
  return resolvedHome ?? initHome();
}
export function modelsJsonPath(): string {
  return process.env.PIAYN_MODELS_JSON ? resolve(expand(process.env.PIAYN_MODELS_JSON)) : join(piaynHome(), "models.json");
}
export function resolvePaths(home = piaynHome()) {
  const root = home;
  const data = join(root, "data");
  return {
    root, data, logs: join(root, "logs"), run: join(data, "run"), pgids: join(data, "run", "pgids"),
    spill: join(data, "run", "spill"), proxyDir: join(data, "run", "proxy"),
    workspace: resolve(expand(process.env.PIAYN_WORKSPACE ?? join(root, "workspace"))),
    public: join(import.meta.dir, "..", "public"),
  };
}
export type Paths = ReturnType<typeof resolvePaths>;
export function ensureDirs(p: Paths) {
  process.umask(0o077);
  mkdirSync(p.root, { recursive: true, mode: 0o700 }); // PIAYN_HOME itself: mode set at creation only (see initHome)
  for (const d of [p.data, p.logs, p.run, p.pgids, p.spill, p.proxyDir]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  mkdirSync(p.workspace, { recursive: true, mode: 0o700 });
  p.workspace = realpathSync(p.workspace);
  checkWorkspace(p.workspace, sandboxMaskList(p.root)); // before touching its mode: never chmod $HOME or /
  chmodSync(p.workspace, 0o700); // after realpath: the directory itself, not a symlink to it
}

const within = (p: string, dir: string) => p === dir || p.startsWith(dir.endsWith(sep) ? dir : dir + sep);
/**
 * Refuses a workspace that would expose what the sandbox hides: $HOME itself, an ancestor of $HOME (e.g. / or /home),
 * or any directory that contains a masked directory (binding it would re-expose the mask's parent tree).
 */
export function checkWorkspace(workspace: string, masks: string[]): void {
  const home = (() => { try { return realpathSync(homedir()); } catch { return resolve(homedir()); } })();
  if (within(home, workspace)) throw new Error(`workspace ${workspace} is $HOME or an ancestor of it; refusing to start (set PIAYN_WORKSPACE to a project directory)`);
  for (const m of masks) {
    if (m !== workspace && within(m, workspace)) throw new Error(`workspace ${workspace} contains the masked directory ${m}; refusing to start`);
    if (m === workspace) throw new Error(`workspace ${workspace} is itself a masked directory; refusing to start`);
  }
}

/** Directories hidden from tools, built at runtime: the resolved PIAYN_HOME, ~/.pi, ~/.piayn (deduplicated, realpath'd when present). */
export function sandboxMaskList(home = piaynHome()): string[] {
  const out = new Set<string>();
  for (const p of [home, join(homedir(), ".pi"), join(homedir(), ".piayn")]) {
    out.add(resolve(p));
    try { out.add(realpathSync(p)); } catch {}
  }
  return [...out];
}
