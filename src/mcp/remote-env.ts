/**
 * A stdio MCP server of an SSH host (Stage 7.6d, D395, D396, D400; the wave 7.6 design §4.3-§4.5): what the server
 * computes for one run on the host, with no file system and no network here (pure; the routes and src/mcp/ssh-stdio.ts
 * use it).
 * - remoteMcpEnv: the server's environment, built as this computer's mcpEnv (src/mcp/host.ts) is but on the host's
 *   captured login environment (src/ssh/remote.ts HostInfo.env; this server's own never goes there): PASSED names and
 *   LC_*, a PATH of the recorded runtimes' folders and the login PATH's absolute entries, the fixed values, npm's and
 *   uv's configuration and caches in MCP's folders on the host (prep: empty managed npmrc files, never the account's
 *   ~/.npmrc registry or token), npm's scripts and uv's builds off unless allowed (no install job there: by the
 *   environment), passEnv from the login environment, the server's entries (`${project}` the remote project's path,
 *   secret values), PIAYN_MCP_RUN last. The helper puts ownCommandEnv over it (piayn's own command, D380-D390).
 * - remoteLaunch: the argv — the command kind its recorded realpath on the host; npm `npx --yes` with the exact
 *   version, pypi `uvx --from <pkg>==<version>` (D400: no lock, the dependencies resolve at the first run there).
 * - remotePinPaths / pinnedOf: what the approval pins on the host (the command and what its arguments name that is a
 *   script or an executable file, as commandFiles here; npx and node; uvx and uv) and the record of it
 *   (mcp/pkgs/<id>/install.json {remote: true, seq, approval, files, at}: the manager's installStatus reads it).
 * - sshRefusal: the SSH side's errors as MCP codes (mcp_ssh_unavailable {reason}, mcp_ssh_busy, mcp_pin_changed...).
 */
import { join, posix } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { errLine } from "../mask.ts";
import { absolutePathEntries } from "../search-path.ts";
import { SSH_MCP_LIMITS } from "../ssh/types.ts";
import { McpRefused, passEnvDenied, refuse, type SecretRow } from "./config.ts";
import { installFile, ownDir, PASSED, RUN_MARK, substitute, type McpPaths } from "./host.ts";
import type { LaunchSpec, McpServer } from "./types.ts";

/** MCP's folders on the host (src/ssh/helper-client.ts McpPrep). */
export type RemotePrep = { npmrc: string; npmrcGlobal: string; npmCache: string; uvCache: string; python: string };
export type RemoteEnvInput = {
  server: McpServer;
  secrets: SecretRow | undefined;
  /** the host's captured login environment */
  login: Readonly<Record<string, string>>;
  nonce: string;
  prep: RemotePrep;
  /** the remote project's folder (a project server), `${project}` */
  project: string | null;
};
/** A server of an SSH host's environment (see the module comment). */
export function remoteMcpEnv(o: RemoteEnvInput): Record<string, string> {
  const st = o.server.stdio!;
  const env: Record<string, string> = {};
  const take = (k: string) => { const v = o.login[k]; if (typeof v === "string") env[k] = v; };
  for (const k of PASSED) take(k);
  for (const k of Object.keys(o.login)) if (/^LC_[A-Z_]+$/.test(k)) take(k);
  const runtimeDirs = [st.resolved.node, st.resolved.uv].filter((p): p is string => !!p && p.startsWith("/")).map((p) => posix.dirname(p));
  env.PATH = [...new Set([...runtimeDirs, ...absolutePathEntries(o.login.PATH)])].join(":");
  Object.assign(env, {
    NO_COLOR: "1", TERM: "dumb", NO_UPDATE_NOTIFIER: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false",
    NPM_CONFIG_USERCONFIG: o.prep.npmrc, NPM_CONFIG_GLOBALCONFIG: o.prep.npmrcGlobal, npm_config_cache: o.prep.npmCache,
    UV_NO_CONFIG: "1", UV_CACHE_DIR: o.prep.uvCache, UV_PYTHON_INSTALL_DIR: o.prep.python,
    PYTHONSAFEPATH: "1", PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1",
  });
  if (!st.allowInstallScripts) env.npm_config_ignore_scripts = "true";
  if (!st.allowBuild) env.UV_NO_BUILD = "1";
  if (!st.allowRepoHooks) Object.assign(env, { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null" });
  for (const n of st.passEnv) if (!passEnvDenied(n) && !/^PIAYN_/i.test(n)) take(n);
  for (const e of st.env) {
    if (/^PIAYN_/i.test(e.name)) continue; // (refused at save; never here either)
    if (e.secret) { const v = o.secrets?.env?.[e.name]; if (typeof v === "string") env[e.name] = v; }
    else env[e.name] = substitute(e.value, o.project);
  }
  env[RUN_MARK] = o.nonce;
  return env;
}

/** A server of an SSH host's argv (see the module comment); its runtime missing from the record: mcp_runtime_missing. */
export function remoteLaunch(s: McpServer, project: string | null): string[] {
  const st = s.stdio!;
  const l = st.launch, r = st.resolved;
  const args = l.args.map((a) => substitute(a, project));
  if (l.kind === "command") {
    const cmd = r.command ?? l.command;
    if (!cmd.startsWith("/")) throw refuse("mcp_runtime_missing", "the program's path on the SSH host is not known", { runtime: "command" });
    return [cmd, ...args];
  }
  if (l.kind === "npm") {
    if (!r.npx) throw refuse("mcp_runtime_missing", "npx is not known on the SSH host", { runtime: "node" });
    const spec = `${l.package}@${l.version}`;
    return l.bin ? [r.npx, "--yes", `--package=${spec}`, "--", l.bin, ...args] : [r.npx, "--yes", "--", spec, ...args];
  }
  if (l.kind === "pypi") {
    if (!r.uvx) throw refuse("mcp_runtime_missing", "uvx is not known on the SSH host", { runtime: "uv" });
    return [r.uvx, "--from", `${l.package}==${l.version}`, ...l.with.flatMap((w) => ["--with", w]), ...(l.python ? ["--python", l.python] : []), l.bin ?? l.package, ...args];
  }
  throw refuse("mcp_remote_unsupported", "a server on an SSH host cannot be a docker image", { what: "docker" });
}

/** The runtime a launch names (mcp_runtime_missing's param). */
export const runtimeOf = (s: McpServer): string => (s.stdio?.launch.kind === "npm" ? "node" : s.stdio?.launch.kind === "pypi" ? "uv" : "command");

/** The host programs a launch needs (`which` at a save): the command (as written), npx and node, uvx and uv. */
export function remoteRuntimeNames(l: LaunchSpec): string[] {
  if (l.kind === "command") return [l.command];
  if (l.kind === "npm") return ["npx", "node"];
  if (l.kind === "pypi") return ["uvx", "uv"];
  return [];
}

/** A file name the command pin takes as a script (src/mcp/host.ts commandFiles' rule). */
const SCRIPT = /\.(m?[jt]s|c[jt]s|tsx|jsx|py|pyw|sh|bash|rb|pl|php|lua|r)$/i;
/**
 * The host paths the approval pins: npx and node (npm), uvx and uv (pypi); the command's realpath and, of its
 * arguments (`${project}` replaced; not an option), each as a path, a relative one against `cwd` (the folder it runs
 * in on the host) — the pin op answers which are files (optional); pinnedOf keeps the executable and script ones, as
 * this computer's commandFiles does. At most SSH_MCP_LIMITS.names paths (the command first).
 */
export function remotePinPaths(s: McpServer, project: string | null, cwd: string): string[] {
  const st = s.stdio!;
  const l = st.launch, r = st.resolved;
  if (l.kind === "npm") return [r.npx, r.node].filter((p): p is string => !!p);
  if (l.kind === "pypi") return [r.uvx, r.uv].filter((p): p is string => !!p);
  if (l.kind !== "command") return [];
  const out = [r.command ?? l.command];
  for (const raw of l.args) {
    if (out.length >= SSH_MCP_LIMITS.names) break;
    let a: string;
    try { a = substitute(raw, project); } catch { continue; }
    if (!a || a.includes("\0") || a.startsWith("-") || a.length > 4096) continue;
    const p = a.startsWith("/") ? posix.normalize(a) : posix.join(cwd, a);
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
export type RemotePinned = { path: string; real: string; sha256: string; size: number; identity: string; exec: boolean };
/**
 * What of the pin op's answer (remotePinPaths' order; null: no file) is pinned: the program itself (npx and node, uvx;
 * missing: mcp_runtime_missing), uv when there, and the command's arguments that are executable or a script.
 */
export function pinnedOf(s: McpServer, got: readonly (RemotePinned | null)[]): RemotePinned[] {
  const l = s.stdio!.launch;
  const need = l.kind === "npm" ? 2 : 1;
  for (let i = 0; i < need; i++) {
    if (!got[i]) throw refuse("mcp_runtime_missing", "the program is not on the SSH host any more", { runtime: l.kind === "npm" ? "node" : l.kind === "pypi" ? "uv" : "command" });
  }
  return got.filter((x, i): x is RemotePinned => !!x && (i < need || l.kind !== "command" || x.exec || SCRIPT.test(x.path) || SCRIPT.test(x.real)));
}
/** mcp/pkgs/<id>/install.json for a server of an SSH host (its pin for this install seq and approval). */
export function writeRemotePin(mp: McpPaths, s: McpServer, approval: string, files: readonly RemotePinned[], now = Date.now()): void {
  ownDir(mp.pkgs);
  ownDir(join(mp.pkgs, s.id));
  const rec = { remote: true, seq: s.install.seq, approval, files: files.map(({ path, real, sha256, size, identity }) => ({ path, real, sha256, size, identity })), at: now };
  writeFileAtomic(installFile(mp, s.id), `${JSON.stringify(rec, null, 2)}\n`);
}

/**
 * The SSH side's error as an MCP refusal (the routes' status for a save or an approval: 409): a host that cannot be used
 * (ssh_<reason>, ssh_off, no_such_host, a broken helper) mcp_ssh_unavailable {reason}; ssh_busy mcp_ssh_busy; the
 * helper's refusals of an mcp spawn or op by their meaning. An McpRefused is kept.
 */
export function sshRefusal(e: unknown, runtime = "command"): McpRefused {
  if (e instanceof McpRefused) return e;
  const code = typeof (e as any)?.code === "string" ? String((e as any).code) : "";
  const p = (e as any)?.params?.params ?? (e as any)?.params ?? {};
  switch (code) {
    case "ssh_busy": return refuse("mcp_ssh_busy", "the SSH host's channels or its remote MCP servers are all in use");
    case "pin_changed": return refuse("mcp_pin_changed", "the program file on the SSH host is not the approved one");
    case "command_not_found": case "not_found": case "not_a_file": return refuse("mcp_runtime_missing", "the program is not on the SSH host", { runtime });
    case "remote_unsupported": return refuse("mcp_remote_unsupported", "the SSH host's platform cannot run this server", { what: typeof p.os === "string" ? p.os : "platform" });
    case "dns_failed": return refuse("mcp_dns_failed", "the SSH host cannot resolve the name");
    case "project_missing": case "project_replaced": case "unsafe_folder": case "spawn_failed": case "too_large": case "invalid":
      return refuse("mcp_spawn_failed", `the MCP server could not start on the SSH host (${code})`);
  }
  if (code === "no_such_host") return refuse("mcp_ssh_unavailable", "the SSH host is gone", { reason: "ssh_no_host" });
  if (/^ssh_[a-z_]{1,40}$/.test(code)) return refuse("mcp_ssh_unavailable", `the SSH host cannot be used now (${code})`, { reason: code });
  // (an error of this computer's own, with no SSH code: the start's, not the host's)
  return refuse("mcp_spawn_failed", `the MCP server could not start (${errLine(e, 120)})`);
}
