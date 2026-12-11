/**
 * The host side of a stdio MCP server (Stage 3.7c, D137; docs/mcp-design.md §3.3, §3.5, §3.6, §3.7.2 "command"): the
 * folders MCP keeps (mcpPaths), the environment a server gets (mcpEnv: built from nothing, never inherited), the
 * neutral working folder, the `${project}` placeholder, the argument guard (an argument reaching piayn's own files:
 * unsafe_arg) and the command kind's pin (the program's and its scripts' sha256 and file identity in
 * mcp/pkgs/<id>/install.json). (Stage 6.5k, D354: the unsafe-project guard — mcpUnsafe, guardExtras: no MCP server
 * while a registered project held $PIAYN_HOME, MCP's folders, the home's config folders, a server's runtime or program
 * folder or docker's — is gone: it kept a SANDBOXED agent from changing what a host server runs through its project,
 * and every project's agent runs as the server's user since 6.4a. The pin still notices a program changed since the
 * approval.)
 *
 * The project list comes from the manager (the routes' attach; see its projectList for what it reads without one).
 * Nothing here runs a process; nothing imports src/server.ts or src/agent.ts.
 */
import { accessSync, chmodSync, constants, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, delimiter, dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { fileIdentity, holds, sensitiveHostPaths, type GuardedProject } from "../github.ts";
import { writeFileAtomic } from "../home.ts";
import { ProjectStore } from "../projects.ts";
import { canonicalJson, configWarnings, DOCKER_FIXED_ENV, isApproved, launchTokens, packagePinned, passEnvDenied, searchPath, sha256hex, type SecretRow, McpRefused } from "./config.ts";
import { refuse } from "../refusal.ts";
import { MCP_PROJECT_PLACEHOLDER, type ApprovalCtx, type McpServer, type McpWarning } from "./types.ts";

/**
 * (Stage 10.7a, D531) A command server of this computer runs no runtime a person set (config.ts approvalRuntimes: {}
 * whatever is set), so its approval reads none: commandPin's context, for that kind only.
 */
const COMMAND_CTX: ApprovalCtx = { runtimes: {}, hostRuntime: () => undefined };

// ---- folders (§2.3)

/** The folders and files MCP keeps under $PIAYN_HOME (all 700 / 600; mcpPaths computes, ensureMcpDirs makes them). */
export type McpPaths = {
  /**
   * $PIAYN_HOME/mcp: installs, caches, the managed npmrc (npm's user config) and npmrc-global (its global config: npm 11
   * refuses one file loaded as both, "double-loading config", so they are two empty files — Stage 3.7r).
   */
  mcp: string; pkgs: string; npmCache: string; uvCache: string; python: string; npmrc: string; npmrcGlobal: string;
  /** data/run/mcp: the neutral working folders and the run records. */
  runMcp: string; cwds: string; runs: string;
  /** data/run/pgids: the host launches' process-group files (the boot reap and the 60 s prune read MCP's too). */
  pgids: string;
  /** logs/mcp: one rotating log per server (stderr, masked). */
  logs: string;
};
export function mcpPaths(p: { root: string; run: string; logs: string; pgids?: string }): McpPaths {
  const mcp = join(p.root, "mcp"), runMcp = join(p.run, "mcp");
  return {
    mcp, pkgs: join(mcp, "pkgs"), npmCache: join(mcp, "cache", "npm"), uvCache: join(mcp, "cache", "uv"), python: join(mcp, "python"), npmrc: join(mcp, "npmrc"), npmrcGlobal: join(mcp, "npmrc-global"),
    runMcp, cwds: join(runMcp, "cwd"), runs: join(runMcp, "runs"), pgids: p.pgids ?? join(p.run, "pgids"), logs: join(p.logs, "mcp"),
  };
}
/** Makes a folder of MCP's own (700) and refuses one that is not a real folder (a link). Stage 3.7d: the install folders too. */
export const ownDir = (d: string) => {
  mkdirSync(d, { recursive: true, mode: 0o700 });
  let own = false;
  try { own = lstatSync(d).isDirectory(); } catch {}
  if (!own) throw refuse(McpRefused, "mcp_spawn_failed", "an MCP folder of the server's own is not a folder (a link?)");
  try { chmodSync(d, 0o700); } catch {}
};
/**
 * Makes the folders (700, never through a link) and the managed npmrc files (empty 600 files: no user ~/.npmrc or global
 * npmrc registry or token; the user and the global config are two files, Stage 3.7r).
 */
export function ensureMcpDirs(mp: McpPaths): void {
  for (const d of [mp.mcp, mp.pkgs, dirname(mp.npmCache), mp.npmCache, mp.uvCache, mp.python, mp.runMcp, mp.cwds, mp.runs, mp.pgids, mp.logs]) ownDir(d);
  for (const f of [mp.npmrc, mp.npmrcGlobal]) if (!existsSync(f)) writeFileSync(f, "", { mode: 0o600 });
}
/**
 * The server's neutral working folder data/run/mcp/cwd/<id> (700, a link refused; §3.6). (Stage 10.4u, SR4 S2) It holds
 * an empty node_modules of its own: npm takes the first folder up from where it runs that has a package.json or a
 * node_modules as the project (its local prefix) and reads that folder's .npmrc over the managed one — without one here
 * an npx run would climb to ~ when ~ has a node_modules and read ~/.npmrc (registry, token, script-shell), and run a
 * package found in that node_modules. The SSH helper's neutral folder has one too (src/ssh/remote-mcp.ts mcpSpawn).
 */
export function neutralCwd(mp: McpPaths, id: string): string {
  const d = join(mp.cwds, id);
  ownDir(mp.cwds);
  ownDir(d);
  ownDir(join(d, "node_modules"));
  return d;
}

// ---- the project placeholder

/** The project's folder for `${project}` and cwd "project": its stored realpath must still be itself and a folder (projects.check). */
export function projectFolder(p: { id: string; path: string } | null): string {
  if (!p) throw refuse(McpRefused, "mcp_project_only", "this server has no project");
  let real = "";
  try { real = realpathSync(p.path); } catch {}
  let dir = false;
  try { dir = statSync(real).isDirectory(); } catch {}
  if (real !== p.path || !dir) throw refuse(McpRefused, "mcp_spawn_failed", "the project folder cannot be used (missing or replaced)");
  return real;
}
/** `${project}` replaced by the project's folder (a global server has none: refused at save, refused here again). */
export function substitute(s: string, project: string | null): string {
  if (!s.includes(MCP_PROJECT_PLACEHOLDER)) return s;
  if (project === null) throw refuse(McpRefused, "mcp_project_only", "${project} needs a project server");
  return s.split(MCP_PROJECT_PLACEHOLDER).join(project);
}

// ---- the environment (§3.3)

/** Taken from the server's environment by name (docker's three only for the docker kind; wave 7.6: an SSH host's from its login environment, src/mcp/remote-env.ts). */
export const PASSED = ["HOME", "USER", "LOGNAME", "LANG", "TZ", "SSL_CERT_FILE", "SSL_CERT_DIR", "NODE_EXTRA_CA_CERTS", "HTTP_PROXY", "HTTPS_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "no_proxy"];
const DOCKER_PASSED: readonly string[] = DOCKER_FIXED_ENV;
/** (Stage 3.7d) Never a docker server's own entry or passEnv: piayn's values only (see mcpEnv; refused at save, 3.7j). */
const DOCKER_FIXED: ReadonlySet<string> = new Set(DOCKER_PASSED);
export const RUN_MARK = "PIAYN_MCP_RUN";

export type EnvInput = {
  server: McpServer;
  secrets: SecretRow | undefined;
  /** The server's environment (process.env, or the tests' explicit one). */
  from: Record<string, string | undefined>;
  nonce: string;
  mp: McpPaths;
  /** Registered projects' folders (Stage 6.5k, D354: read by nothing now; a PATH entry one holds is kept). */
  projectPaths: readonly string[];
  /** The project's folder (project servers), for `${project}` in plain values. */
  project: string | null;
  /** The package's bin folders (Stage 3.7d: node_modules/.bin, the install's bin), first on the PATH. */
  pkgBin?: readonly string[];
};
/**
 * The server's environment, built from nothing (§3.3): a few names from the server's (HOME, the locale, the time zone,
 * CA and proxy settings; docker's three for docker), the PATH (package bins, the recorded runtimes' folders, then the
 * server PATH's absolute entries), fixed values (no colour, managed npm/uv config and caches, safe
 * Python, git's fsmonitor and hooks off unless allowRepoHooks), then passEnv (by name, never a denied one), then the
 * server's own entries (plain values with `${project}` replaced, secret values), and PIAYN_MCP_RUN last (the run's
 * nonce: nothing overrides it; the orphan sweep finds the run's processes by it). `dropped` = PATH entries left out
 * (relative ones).
 */
export function mcpEnv(o: EnvInput): { env: Record<string, string>; dropped: string[] } {
  const st = o.server.stdio!;
  const env: Record<string, string> = {};
  const take = (k: string) => { const v = o.from[k]; if (typeof v === "string") env[k] = v; };
  for (const k of PASSED) take(k);
  for (const k of Object.keys(o.from)) if (/^LC_[A-Z_]+$/.test(k)) take(k);
  if (st.launch.kind === "docker") for (const k of DOCKER_PASSED) take(k);
  const searched = searchPath(o.from.PATH, o.projectPaths).split(delimiter).filter(Boolean);
  const dropped = (o.from.PATH ?? "").split(delimiter).filter((d) => d && !searched.includes(d));
  // (Stage 10.5f, D518) docker's own folder too: the credential helpers its config names (macOS: credsStore desktop or
  // osxkeychain) sit beside the CLI's realpath (Docker Desktop's Contents/Resources/bin), not always on the PATH.
  // (Stage 10.5r, SR5 S1) after the server's PATH, not first: only what the PATH lacks is found there (a helper), never
  // another `ssh` (DOCKER_HOST=ssh://) or tool of the same name ahead of the PATH's; node's and uv's folders stay first
  // (a package's `#!/usr/bin/env node` gets the approved node)
  const runtimeDirs = [st.resolved.node, st.resolved.uv].filter((p): p is string => !!p).map((p) => dirname(p));
  const dockerDir = st.launch.kind === "docker" && st.resolved.docker ? [dirname(st.resolved.docker)] : [];
  env.PATH = [...new Set([...(o.pkgBin ?? []), ...runtimeDirs, ...searched, ...dockerDir])].join(delimiter);
  Object.assign(env, {
    NO_COLOR: "1", TERM: "dumb", NO_UPDATE_NOTIFIER: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false",
    NPM_CONFIG_USERCONFIG: o.mp.npmrc, NPM_CONFIG_GLOBALCONFIG: o.mp.npmrcGlobal, npm_config_cache: o.mp.npmCache,
    UV_NO_CONFIG: "1", UV_CACHE_DIR: o.mp.uvCache, UV_PYTHON_INSTALL_DIR: o.mp.python,
    PYTHONSAFEPATH: "1", PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1",
  });
  // (Stage 10.4u, SR4 S1) npx / uvx install at every start of a package without an exact version: the opt-ins hold as
  // they do for an install job and on an SSH host (src/mcp/remote-env.ts) — no lifecycle script, no sdist build unless allowed
  if ((st.launch.kind === "npm" || st.launch.kind === "pypi") && !packagePinned(st.launch)) {
    if (!st.allowInstallScripts) env.npm_config_ignore_scripts = "true";
    if (!st.allowBuild) env.UV_NO_BUILD = "1";
  }
  if (!st.allowRepoHooks) Object.assign(env, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null" });
  // (Stage 3.7d) docker's daemon and config come from piayn's environment only (DOCKER_PASSED): `docker run`, the
  // install's pull and inspect, the close's rm and the boot reap all see the same ones, never a server entry's
  const dockerFixed = (n: string) => st.launch.kind === "docker" && DOCKER_FIXED.has(n.toUpperCase());
  for (const n of st.passEnv) if (!passEnvDenied(n) && !/^PIAYN_/i.test(n) && !dockerFixed(n)) take(n);
  for (const e of st.env) {
    if (/^PIAYN_/i.test(e.name) || dockerFixed(e.name)) continue; // refused at save; never here either
    if (e.secret) { const v = o.secrets?.env?.[e.name]; if (typeof v === "string") env[e.name] = v; }
    else env[e.name] = substitute(e.value, o.project);
  }
  // (Stage 3.7j) the docker CLI reads $DOCKER_CONFIG, else $HOME/.docker: pinned to piayn's (dockerConfigDir, from
  // piayn's environment), so a server's HOME entry (the container's HOME, `-e HOME`) never moves docker's config
  if (st.launch.kind === "docker") env.DOCKER_CONFIG = dockerConfigDir(o.from);
  env[RUN_MARK] = o.nonce;
  return { env, dropped };
}

// ---- the guards (§3.5)

/** The registered projects as projects.json has them (path and name; `unreadable`: a corrupt or unknown file — the manager then counts "/" as one). */
export function projectsFromFile(file: string): { list: GuardedProject[]; unreadable: boolean } {
  const s = new ProjectStore({ file });
  s.load();
  return { list: s.list().map((p) => ({ path: p.path, name: p.name })), unreadable: s.unreadable };
}
/** A path as the guard compares it: its realpath, else the resolved path as written. */
const realOr = (p: string) => { try { return realpathSync(p); } catch { return resolve(p); } };
/** The HOME a stdio server gets (mcpEnv passes the server's own). */
const childHome = (env: Record<string, string | undefined>) => (env.HOME && isAbsolute(env.HOME) ? env.HOME : homedir());
/** docker's config folder from piayn's environment (mcpEnv pins a docker server's CLI to it). */
export const dockerConfigDir = (env: Record<string, string | undefined>) => (env.DOCKER_CONFIG && isAbsolute(env.DOCKER_CONFIG) ? env.DOCKER_CONFIG : join(childHome(env), ".docker"));
/**
 * The folder a server's relative paths mean: the project's (cwd "project", a project server) or its neutral cwd
 * data/run/mcp/cwd/<id> (computed here, never made: neutralCwd makes it at the spawn).
 */
export function serverCwd(s: McpServer, mp: McpPaths, project: string | null): { cwd: string; neutral: boolean } {
  return s.stdio?.cwd === "project" && project ? { cwd: project, neutral: false } : { cwd: join(mp.cwds, s.id), neutral: true };
}
/** A file the command pin covers: the path as the child is given it, and its realpath then. */
export type CommandFile = { asWritten: string; path: string };
/**
 * A command server's files (§3.7.2): the program (its approved realpath) and every argument that is a regular file and
 * executable or a script, with `${project}` replaced and a relative one resolved against the folder the server runs in
 * (Q11: `${project}/x.py`, or `x.py` with cwd "project", is a program inside the project like its absolute form). Read
 * from the filesystem: the pin records this list once, at the approval, and never derives it again while that holds.
 */
export function commandFiles(s: McpServer, mp: McpPaths, project: string | null): CommandFile[] {
  const l = s.stdio?.launch;
  if (!l || l.kind !== "command") return [];
  const out = new Map<string, CommandFile>();
  const cmd = s.stdio!.resolved.command;
  if (cmd) out.set(cmd, { asWritten: cmd, path: realOr(cmd) });
  const { cwd } = serverCwd(s, mp, project);
  for (const raw of l.args) {
    let a: string;
    try { a = substitute(raw, project); } catch { continue; }
    if (!a || a.includes("\0")) continue;
    const p = isAbsolute(a) ? resolve(a) : resolve(cwd, a);
    let file = false, exec = false;
    try { file = statSync(p).isFile(); } catch {}
    if (!file || out.has(p)) continue;
    try { accessSync(p, constants.X_OK); exec = true; } catch {}
    const real = realOr(p);
    if (exec || SCRIPT.test(p) || SCRIPT.test(real)) out.set(p, { asWritten: p, path: real });
  }
  return [...out.values()];
}
const SCRIPT = /\.(m?[jt]s|c[jt]s|tsx|jsx|py|pyw|sh|bash|rb|pl|php|lua|r)$/i;
/** What the argument guard compares against: $PIAYN_HOME, the server's environment and uid, MCP's folders. */
export type GuardInput = { home: string; env: Record<string, string | undefined>; uid?: number; mp: McpPaths };

/**
 * The paths a server's argv and plain env values name (§3.5.2), each with its index in the token order of
 * launchTokens (docker flags then args; pypi args then --with) followed by the plain env values in their order:
 * absolute arguments, `--flag=/path` values, `file:` URLs, a docker volume's source (`/src:/dst`), `--mount
 * source=` / `src=`, and `${project}` replaced (project servers). With `where` (the child's HOME and the folder it runs
 * in, serverCwd) also `~` and `~/x` (servers expand them), explicit relative paths (`.`, `..`, `./x`, `../x`, a `..`
 * segment) resolved against that folder — one that stays inside the server's own neutral cwd is not a path to check
 * (that folder is inside $PIAYN_HOME), one that leaves it is (`../../../../..` is $PIAYN_HOME) — and, with cwd
 * "project", a relative name of something that exists in the project.
 */
export function argPaths(s: McpServer, project: string | null, where?: { home: string; cwd: string; neutral: boolean }): { index: number; path: string }[] {
  const st = s.stdio;
  if (!st) return [];
  const tokens = [...launchTokens(st.launch), ...st.env.flatMap((e) => (e.secret ? [] : [e.value]))];
  const out: { index: number; path: string }[] = [];
  tokens.forEach((raw, index) => {
    let t: string;
    try { t = substitute(raw, project); } catch { t = raw; }
    const add = (p: string | undefined) => {
      if (!p || p.includes("\0")) return;
      if (isAbsolute(p)) { out.push({ index, path: p }); return; }
      if (!where) return;
      if (p === "~" || p.startsWith("~/")) { out.push({ index, path: join(where.home, p.slice(1)) }); return; }
      const r = resolve(where.cwd, p);
      if (p === "." || p === ".." || p.startsWith("./") || /(^|\/)\.\.(\/|$)/.test(p)) {
        if (!(where.neutral && holds(where.cwd, r))) out.push({ index, path: r });
      } else if (!where.neutral && existsSync(r)) out.push({ index, path: r });
    };
    add(t);
    const colon = t.indexOf(":");
    if (colon > 0 && /^[/~.]/.test(t)) add(t.slice(0, colon));
    const eq = t.indexOf("=");
    if (eq > 0) add(t.slice(eq + 1));
    for (const m of t.matchAll(/(?:^|,)(?:source|src)=([^,]+)/g)) add(m[1]);
    for (const m of t.matchAll(/file:\/\/[^\s,]+/g)) { try { add(fileURLToPath(m[0])); } catch {} }
  });
  return out;
}
/**
 * The argument guard (§3.5.2): the first path that is, holds or lies inside $PIAYN_HOME (with mcp/), gh's config
 * folder, $XDG_RUNTIME_DIR or a tmux socket folder; null: none. A server with reachesHome (a hashed opt-in, red badge,
 * never unattended) is not checked.
 */
export function unsafeArg(s: McpServer, project: string | null, g: Pick<GuardInput, "home" | "env" | "uid" | "mp">): number | null {
  if (!s.stdio || s.stdio.reachesHome) return null;
  const sensitive = sensitiveHostPaths({ home: g.home, envs: [g.env], binaries: [], uid: g.uid, extra: [{ path: join(g.home, "mcp"), what: "MCP's folder" }] });
  for (const a of argPaths(s, project, { home: childHome(g.env), ...serverCwd(s, g.mp, project) })) {
    const r = realOr(a.path);
    for (const p of new Set([resolve(a.path), r])) if (sensitive.some((x) => holds(p, x.path) || holds(x.path, p))) return a.index;
  }
  return null;
}
/** A file name the guard warns about when it is inside a project (§3.5.2: a config the agent can write moves a host process). */
const CONFIG_FILE = /\.(json|toml|ya?ml|ini|env|cfg|conf)$|^\.env(\..+)?$|^\.[A-Za-z0-9_-]*rc$/i;
/** agent_writable_file: an argument or plain env value naming a config-shaped file inside a registered project. */
export function agentWritable(s: McpServer, project: string | null, projectPaths: readonly string[], g: Pick<GuardInput, "env" | "mp">): boolean {
  return argPaths(s, project, { home: childHome(g.env), ...serverCwd(s, g.mp, project) }).some((a) => CONFIG_FILE.test(basename(a.path)) && projectPaths.some((p) => holds(p, a.path) || holds(p, realOr(a.path))));
}
export const AGENT_WRITABLE: McpWarning = "agent_writable_file";
/**
 * McpView.warnings and the approve notes (§2.9; Stage 3.7p): agent_writable_file (a stdio server's argument or plain
 * env value naming a config-shaped file inside a registered project), then config.ts configWarnings. The caller passes
 * the registered projects' folders, the server's own project folder (project servers) and its env / paths: the
 * routes (src/features/mcp.ts), from the same in-memory project list the manager's guards read. No global hook.
 */
export function warningsOf(s: McpServer, projectPaths: readonly string[], g: { project: string | null } & Pick<GuardInput, "env" | "mp">): McpWarning[] {
  let writable = false;
  // (wave 7.6) a server of an SSH host: its arguments name the host's files, never this computer's
  try { writable = s.transport === "stdio" && !s.remote && agentWritable(s, g.project, projectPaths, g); } catch {}
  return [...new Set<McpWarning>([...(writable ? [AGENT_WRITABLE] : []), ...configWarnings(s)])];
}

// ---- the command kind's pin (§3.7.2 "command"; the record is §3.7's install.json, Stage 3.7d writes the other kinds)

export type PinnedFile = CommandFile & { identity: string; sha256: string };
/**
 * mcp/pkgs/<id>/install.json for a command server (the only record of its pin; outside the hash). Keyed on what was
 * approved: the install seq and the approval's hash (a new approval or [Trust the current file] pins again).
 */
export type CommandRecord = { seq: number; approval: string; specHash: string; kind: "command"; entry: string; entryIdentity: string; sha256: string; files: PinnedFile[]; at: number };
export const installFile = (mp: McpPaths, id: string) => join(mp.pkgs, id, "install.json");
export function readInstall(mp: McpPaths, id: string): Record<string, any> | undefined {
  try { const r = JSON.parse(readFileSync(installFile(mp, id), "utf8")); return r && typeof r === "object" && !Array.isArray(r) ? r : undefined; } catch { return undefined; }
}
export const fileSha = (p: string) => sha256hex(readFileSync(p));
/**
 * The recorded files of a pin, checked (the command kind's commandPin and the package kinds' src/mcp/install.ts
 * packagePin, Stage 5.5h: one copy): an entry that is not {asWritten, path} strings, a path whose realpath is not the
 * recorded one (a link pointed elsewhere: the child is given asWritten), a file gone or with another sha256 is
 * "pin_changed"; a file whose identity moved with the same sha256 gets its new identity (in `files`, in place) and
 * `moved` says the record is to be written again.
 */
export function checkPinnedFiles(files: PinnedFile[]): "pin_changed" | { moved: boolean } {
  let moved = false;
  for (const f of files) {
    if (!f || typeof f.asWritten !== "string" || typeof f.path !== "string") return "pin_changed";
    if (realOr(f.asWritten) !== f.path) return "pin_changed";
    const identity = fileIdentity(f.path);
    if (identity === f.identity) continue;
    if (!identity) return "pin_changed";
    let sha = "";
    try { sha = fileSha(f.path); } catch { return "pin_changed"; }
    if (sha !== f.sha256) return "pin_changed";
    f.identity = identity;
    moved = true;
  }
  return { moved };
}
/** Whether install.json is this server's pin for its current approval (seq and approval hash). */
export const commandPinned = (s: McpServer, rec: Record<string, any> | undefined): boolean =>
  !!rec && rec.kind === "command" && rec.seq === s.install.seq && typeof rec.approval === "string" && rec.approval === s.approval?.hash && Array.isArray(rec.files);
/**
 * The command kind's pin (§3.7.2). With no record for the current approval (seq and approval hash) and the server
 * approved, commandFiles' list is recorded with each file's realpath, sha256 and identity (the manager's statusOf does
 * this for every approved command server, so the approve route's answer pins at the approval, whatever the switches).
 * With one, only the recorded files are checked, never a list derived again: a path whose realpath is not the recorded
 * one (a link pointed elsewhere), a file gone, or another sha256 is "pin_changed" (an identity that moved with the same
 * sha256 is only updated); so is a file the config names that was not one to pin at the approval (made, or made
 * executable, since). Clearing it: [Trust the current file] (install seq + 1) and a new approval.
 */
export function commandPin(s: McpServer, mp: McpPaths, project: string | null, now = Date.now()): "pin_changed" | null {
  if (s.stdio?.launch.kind !== "command" || s.remote) return null;
  const files = commandFiles(s, mp, project);
  const rec = readInstall(mp, s.id) as CommandRecord | undefined;
  const write = (r: CommandRecord) => { ownDir(mp.pkgs); ownDir(join(mp.pkgs, s.id)); writeFileAtomic(installFile(mp, s.id), `${JSON.stringify(r, null, 2)}\n`); };
  if (!commandPinned(s, rec)) {
    if (!isApproved(s, COMMAND_CTX) || !files.length) return null; // nothing approved to pin: configStatus answers needs_approval first
    const pinned: PinnedFile[] = [];
    for (const f of files) {
      const identity = fileIdentity(f.path);
      if (!identity) return "pin_changed"; // a file that went away cannot be pinned
      pinned.push({ ...f, identity, sha256: fileSha(f.path) });
    }
    const specHash = sha256hex(canonicalJson({ kind: "command", files: files.map((f) => f.asWritten) }));
    write({ seq: s.install.seq, approval: s.approval!.hash, specHash, kind: "command", entry: pinned[0]!.path, entryIdentity: pinned[0]!.identity, sha256: pinned[0]!.sha256, files: pinned, at: now });
    return null;
  }
  const r = rec!;
  const checked = checkPinnedFiles(r.files);
  if (checked === "pin_changed") return checked;
  const { moved } = checked;
  const known = new Set(r.files.map((f) => f.asWritten));
  if (files.some((f) => !known.has(f.asWritten))) return "pin_changed";
  if (moved) write({ ...r, entryIdentity: r.files[0]!.identity });
  return null;
}
