// PIAYN_HOME holds ALL runtime state (precedence: --home > $PIAYN_HOME > ~/.piayn; an empty value counts as unset;
// normalized with realpath). Permissions: PIAYN_HOME is created 700 (an existing directory you point --home at keeps
// its mode); piayn's own state dirs (data/, data/run/..., logs/) are always 700, the workspace when piayn created it
// or it is inside $PIAYN_HOME (see ensureDirs).
//   $PIAYN_HOME/models.json   model config (Pi's models.json schema; apiKey is a "$ENV_VAR" reference or, when written
//                             by the web UI's provider page, "@piayn/stored-key") [PIAYN_MODELS_JSON overrides the path]
//   $PIAYN_HOME/data/         piayn.sqlite (+wal/shm), auth.json, sessions.json, piayn.lock, run/ (sandbox shell, pidfiles),
//                             provider-key (600: the CLIProxyAPI key + the address it belongs to), provider.json (600),
//                             credentials.json (600: built-in provider keys and sign-ins, Pi auth.json format; NOT the
//                             login token, which stays in auth.json), device-id (600: random UUID for ChatGPT sign-in),
//                             projects.json (600: the project list; see projects.ts)
//   $PIAYN_HOME/logs/         server.log
//   $PIAYN_HOME/homes/<id>/   the sandbox HOME of a non-default project (700, created on first use)
//   $PIAYN_HOME/workspace/    the default project (기본 프로젝트) [PIAYN_WORKSPACE overrides: any folder]; other
//                             projects are any readable host folder (projects.ts: no deny list)
// There is no fallback to any other config directory.
import { chmodSync, closeSync, existsSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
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
    root, data, logs: join(root, "logs"), homes: join(root, "homes"), projectsFile: join(data, "projects.json"), run: join(data, "run"), pgids: join(data, "run", "pgids"),
    spill: join(data, "run", "spill"), proxyDir: join(data, "run", "proxy"),
    workspace: resolve(expand(process.env.PIAYN_WORKSPACE ?? join(root, "workspace"))),
    public: join(import.meta.dir, "..", "public"),
  };
}
export type Paths = ReturnType<typeof resolvePaths>;
/** The stored CLIProxyAPI key (provider page): JSON {v, baseUrl, apiKey}, mode 600. Only piayn reads it. */
export function providerKeyPath(home = piaynHome()): string { return join(resolvePaths(home).data, "provider-key"); }
/** Provider page settings without the key (address, chosen model, last fetch), mode 600. */
export function providerStatePath(home = piaynHome()): string { return join(resolvePaths(home).data, "provider.json"); }
/** Built-in provider credentials (FileCredentialStore): Record<providerId, Credential>, mode 600. */
export function credentialsPath(home = piaynHome()): string { return join(resolvePaths(home).data, "credentials.json"); }
/** Stable install id for sign-in flows that need one (LoginOptions.getDeviceId): a random UUID, mode 600. */
export function deviceIdPath(home = piaynHome()): string { return join(resolvePaths(home).data, "device-id"); }
/** Reads data/device-id, creating it (random UUID, 600, atomic) on first use. */
export function deviceId(home = piaynHome()): string {
  const p = deviceIdPath(home);
  try {
    const v = readFileSync(p, "utf8").trim();
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)) return v;
  } catch {}
  const id = crypto.randomUUID();
  writeFileAtomic(p, `${id}\n`);
  return id;
}

/**
 * Atomic write: a unique temp file next to the target (created 600, exclusive), written, fsynced, renamed over the
 * target, then chmod 600 (a file renamed over keeps the temp file's mode; chmod also fixes a looser umask). On any
 * error the temp file is removed and the target is untouched.
 */
export function writeFileAtomic(path: string, text: string, mode = 0o600): void {
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "wx", mode);
    const buf = Buffer.from(text, "utf8");
    let off = 0;
    while (off < buf.length) off += writeSync(fd, buf, off, buf.length - off);
    fsyncSync(fd);
    closeSync(fd);
    fd = undefined;
    renameSync(tmp, path);
    chmodSync(path, mode);
  } catch (e) {
    if (fd !== undefined) { try { closeSync(fd); } catch {} }
    rmSync(tmp, { force: true });
    throw e;
  }
}
export function ensureDirs(p: Paths) {
  process.umask(0o077);
  mkdirSync(p.root, { recursive: true, mode: 0o700 }); // PIAYN_HOME itself: mode set at creation only (see initHome)
  for (const d of [p.data, p.logs, p.run, p.pgids, p.spill, p.proxyDir, p.homes]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
  const existed = existsSync(p.workspace);
  mkdirSync(p.workspace, { recursive: true, mode: 0o700 });
  p.workspace = realpathSync(p.workspace);
  // 700 for piayn's own workspace (created here or inside $PIAYN_HOME), after realpath: the directory itself, not a
  // symlink to it. A PIAYN_WORKSPACE pointing at an existing folder elsewhere ($HOME, a repository) keeps its mode.
  const root = realpathSync(p.root);
  if (!existed || (p.workspace !== root && p.workspace.startsWith(root.endsWith(sep) ? root : root + sep))) chmodSync(p.workspace, 0o700);
}
