// PIAYN_HOME holds ALL runtime state (precedence: --home > $PIAYN_HOME > ~/.piayn; normalized with realpath, dir 700):
//   $PIAYN_HOME/models.json   model config (Pi's models.json schema; apiKey must be a "$ENV_VAR" reference)
//                             [PIAYN_MODELS_JSON overrides the file path]
//   $PIAYN_HOME/data/         piayn.sqlite (+wal/shm), auth.json, sessions.json, piayn.lock, run/ (sandbox shell, pidfiles)
//   $PIAYN_HOME/logs/         server.log
//   $PIAYN_HOME/workspace/    the only directory tools can see [PIAYN_WORKSPACE overrides]
// There is no fallback to any other config directory.
import { chmodSync, existsSync, mkdirSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

let resolvedHome: string | undefined;

const expand = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

/** Resolve PIAYN_HOME once: --home > env > ~/.piayn; ~ expanded, relative resolved, created 700, symlinks resolved. */
export function initHome(cliHome?: string): string {
  const raw = cliHome ?? process.env.PIAYN_HOME ?? "~/.piayn";
  if (!raw.trim()) throw new Error("empty PIAYN_HOME");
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
    workspace: resolve(expand(process.env.PIAYN_WORKSPACE ?? join(root, "workspace"))),
    public: join(import.meta.dir, "..", "public"),
  };
}
export type Paths = ReturnType<typeof resolvePaths>;
export function ensureDirs(p: Paths) {
  process.umask(0o077);
  for (const d of [p.root, p.data, p.logs, p.run, p.pgids]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  mkdirSync(p.workspace, { recursive: true, mode: 0o700 });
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
