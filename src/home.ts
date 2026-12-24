// PIAYN_HOME holds ALL runtime state (precedence: --home > $PIAYN_HOME > ~/.piayn; an empty value counts as unset;
// normalized with realpath). Permissions: PIAYN_HOME is created 700 (an existing directory you point --home at keeps
// its mode); piayn's own state dirs (data/, data/run/..., logs/, homes/) are always 700 (see ensureDirs).
//   $PIAYN_HOME/models.json   model config (Pi's models.json schema; apiKey is a "$ENV_VAR" reference or, when written
//                             by the web UI's provider page, "@piayn/stored-key") [PIAYN_MODELS_JSON overrides the path]
//   $PIAYN_HOME/data/         piayn.sqlite (+wal/shm), auth.json, sessions.json, piayn.lock + lock/ (the home lock, src/lock.ts), run/ (projects' shells, pidfiles),
//                             provider-key (600: the CLIProxyAPI key + the address it belongs to), provider.json (600),
//                             credentials.json (600: built-in provider keys and sign-ins, Pi auth.json format; NOT the
//                             login token, which stays in auth.json), device-id (600: random UUID for ChatGPT sign-in),
//                             projects.json (600: the project list; see projects.ts); purge-plan.json, purge-last.json
//                             (and purge-running/failed.json, compact-request.json, purge-backup.json with
//                             piayn.sqlite.before-purge for 7 days): the deleted sessions' rows (Stage 9.5g2, src/purge.ts)
//   $PIAYN_HOME/logs/         server.log
//   $PIAYN_HOME/homes/<id>/   the HOME of an Archify run (archify-<session>: 700, made on first use); design-<session>
//                             only from before Stage 10.5h (the design check's, removed with the session:
//                             src/features/archify.ts); until Stage 6.4 also each project's sandbox HOME (homes/<project id>: nothing
//                             makes or reads it now; Settings' clean-up of those went in Stage 7.0d, D377)
//   $PIAYN_HOME/data/cache/bun-transpiler/  bun's transpiler cache of those runs, shared by every session (Stage 7.9h,
//                             D413; 700, made and capped at each server start: prepareTranspilerCache)
// There is no default project and no workspace folder: projects are any readable host folder the user adds
// (projects.ts: no deny list). An existing $PIAYN_HOME/workspace (the default project of earlier versions) is left
// alone; legacy.ts turns it into a normal project at startup when sessions still belong to it.
// There is no fallback to any other config directory.
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve } from "node:path";

let resolvedHome: string | undefined;

export const expand = (p: string) => (p === "~" ? homedir() : p.startsWith("~/") ? join(homedir(), p.slice(2)) : p);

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
    spill: join(data, "run", "spill"),
    /** bun's transpiler cache of the server's Archify finalize and design check runs (Stage 7.9h, D413; prepareTranspilerCache). */
    transpilerCache: join(data, "cache", "bun-transpiler"),
    /** The old default project's folder (legacy.ts reads it; nothing creates it any more). */
    legacyWorkspace: join(root, "workspace"),
    /** The UI files (index.html, app.js, ...). PIAYN_PUBLIC_DIR (tests only: tests/e2e.test.ts serves a copy with fragments) replaces it. */
    public: process.env.PIAYN_STUB === "1" && process.env.PIAYN_PUBLIC_DIR ? resolve(process.env.PIAYN_PUBLIC_DIR) : join(import.meta.dir, "..", "public"),
  };
}
export type Paths = ReturnType<typeof resolvePaths>;
/** The stored CLIProxyAPI key (provider page): JSON {v, baseUrl, apiKey}, mode 600. Only piayn reads it. */
export function providerKeyPath(home = piaynHome()): string { return join(resolvePaths(home).data, "provider-key"); }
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
 * target, then chmod 600 (a file renamed over keeps the temp file's mode; chmod makes it exactly `mode` whatever the umask). On any
 * error the temp file is removed and the target is untouched.
 */
export function writeFileAtomic(path: string, text: string | Buffer, mode = 0o600): void {
  const tmp = `${path}.tmp-${process.pid}-${randomBytes(6).toString("hex")}`;
  let fd: number | undefined;
  try {
    fd = openSync(tmp, "wx", mode);
    const buf = typeof text === "string" ? Buffer.from(text, "utf8") : text;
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
/**
 * (Stage 13.1g, D673) Keeps a data file its store could not read whole (broken, another version, an entry left out) as
 * <path>.bad (600, byte for byte): called right before the first write over it, not when it is read, so a piayn put back
 * to the newer version finds its file where it was. Another file kept there before stays (.bad-2, .bad-3, ...); the same
 * bytes are not kept twice. Throws when it cannot be kept: the caller then does not write. The log line names the files,
 * never what is in them.
 */
export function keepBad(path: string, log?: (line: string) => void): void {
  if (!existsSync(path)) return;
  const bytes = readFileSync(path);
  for (let n = 1; ; n++) {
    const to = `${path}.bad${n > 1 ? `-${n}` : ""}`;
    if (existsSync(to)) {
      if (readFileSync(to).equals(bytes)) return;
      continue;
    }
    writeFileAtomic(to, bytes);
    log?.(`warning: ${path} could not be read whole; it is kept as ${to} before a change replaces it`);
    return;
  }
}
/**
 * The cap of the shared transpiler cache (Stage 7.9h, D413). Bun finds an entry by the file's content, so the cache
 * grows only when Archify or the design runner changes (one finalize writes about 31 files, 3.6 MB: room for many
 * vendor updates).
 */
export const TRANSPILER_CACHE_MAX = 64 * 1024 * 1024;
/**
 * (Stage 7.9h, D413; the server at its start) Makes the shared transpiler cache 700 and empties it when its files hold
 * more than `max` bytes (the folder stays). Bun writes it again on the next run: emptying costs one cold run.
 */
export function prepareTranspilerCache(dir: string, max = TRANSPILER_CACHE_MAX): { bytes: number; cleared: boolean } {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  chmodSync(dir, 0o700);
  let bytes = 0, entries = 0;
  const walk = (d: string) => {
    for (const n of readdirSync(d)) {
      if (++entries > 100_000) { bytes = Infinity; return; } // (a guard: past it, emptied)
      const s = lstatSync(join(d, n));
      if (s.isDirectory()) walk(join(d, n)); else bytes += s.size;
      if (bytes > max) return;
    }
  };
  walk(dir);
  if (bytes <= max) return { bytes, cleared: false };
  for (const n of readdirSync(dir)) rmSync(join(dir, n), { recursive: true, force: true });
  return { bytes, cleared: true };
}

/**
 * piayn's own state folders, 700 by the mode they are made with and a chmod. (Stage 11.3f, D571) The process's umask is
 * left as the login's: an ordinary file piayn writes (a skill, a project's file) takes the default mode; what must be
 * private (these folders, the key and lock files) is made with its mode (600/700), never through a umask.
 */
export function ensureDirs(p: Paths) {
  mkdirSync(p.root, { recursive: true, mode: 0o700 }); // PIAYN_HOME itself: mode set at creation only (see initHome)
  for (const d of [p.data, p.logs, p.run, p.pgids, p.spill, p.homes]) { mkdirSync(d, { recursive: true, mode: 0o700 }); chmodSync(d, 0o700); }
}
