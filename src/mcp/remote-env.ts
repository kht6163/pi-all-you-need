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
 * - (Stage 7.6h, D401) A Windows host: the environment by its rules (a name in any spelling is one variable; what its
 *   runtimes need, WIN32_PASSED; PATH by ";"), its paths (a drive's or a UNC one), and npm's npx.cmd — a batch file the
 *   helper never starts (cmd.exe reads its line by other rules) — run as what it runs: node.exe with npm's
 *   npx-cli.js (windowsResolved at a save; remoteLaunch then puts node first).
 */
import { join, posix, win32 } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { errLine } from "../mask.ts";
import { absolutePathEntries, absoluteWin32Path, absoluteWin32PathEntries, envPath, winProgramName } from "../search-path.ts";
import { SSH_MCP_LIMITS } from "../ssh/types.ts";
import { McpRefused, passEnvDenied, refuse, type SecretRow } from "./config.ts";
import { installFile, ownDir, PASSED, RUN_MARK, substitute, type McpPaths } from "./host.ts";
import type { LaunchSpec, McpServer, ResolvedPaths } from "./types.ts";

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
  /** (Stage 7.6h) a Windows host (its platform's os) */
  win?: boolean;
};
/**
 * (Stage 7.6h, D401) What a Windows host's runtimes need of the login environment besides PASSED (libuv puts a few of
 * them back from the helper's when they are missing, src/win/process.c required_vars; the rest node, python, npm and uv
 * read): the system's folders (sockets and crypto fail without SystemRoot), the shell npm runs a package's bin with
 * (ComSpec) and the extensions it finds one by (PATHEXT), the temp folders, the profile's folders (npm's and uv's
 * defaults, python's user site), the machine's and the account's names. (ProgramFiles(x86) and the like have no name
 * a run's environment may carry: src/ssh/remote-helper.ts cleanEnv drops them.)
 */
export const WIN32_PASSED = [
  "SystemRoot", "windir", "SystemDrive", "ComSpec", "PATHEXT", "TEMP", "TMP", "USERPROFILE", "HOMEDRIVE", "HOMEPATH", "APPDATA", "LOCALAPPDATA",
  "ProgramData", "ProgramFiles", "ProgramW6432", "CommonProgramFiles", "CommonProgramW6432", "ALLUSERSPROFILE", "PUBLIC", "USERNAME", "USERDOMAIN",
  "COMPUTERNAME", "LOGONSERVER", "OS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER", "PROCESSOR_LEVEL", "PROCESSOR_REVISION", "NUMBER_OF_PROCESSORS",
] as const;
/** A server of an SSH host's environment (see the module comment). */
export function remoteMcpEnv(o: RemoteEnvInput): Record<string, string> {
  const st = o.server.stdio!;
  const win = o.win === true;
  const env: Record<string, string> = {};
  // (Stage 7.6h) Windows: a name is one variable whatever its spelling — read in the login's (the first in sort order,
  // as node passes it on) and written over any other spelling (a later value replaces it, as on posix)
  const keyOf = (k: string): string | undefined => (win ? Object.keys(o.login).filter((x) => x.toUpperCase() === k.toUpperCase()).sort()[0] : k);
  const put = (k: string, v: string) => {
    if (win) for (const x of Object.keys(env)) if (x !== k && x.toUpperCase() === k.toUpperCase()) delete env[x];
    env[k] = v;
  };
  const take = (k: string) => { const key = keyOf(k); const v = key === undefined ? undefined : o.login[key]; if (typeof v === "string") put(key!, v); };
  for (const k of win ? [...PASSED, ...WIN32_PASSED] : PASSED) take(k);
  for (const k of Object.keys(o.login)) if (/^LC_[A-Z_]+$/.test(k)) take(k);
  // (Stage 7.6h, the review) npm runs a package's bin by ComSpec: a relative one is looked up from the folder it runs in
  // by an older libuv (node 18, 20) — the system's cmd.exe then, or none
  const comspec = win ? keyOf("ComSpec") : undefined;
  if (comspec && env[comspec] !== undefined && !absoluteWin32Path(env[comspec]!)) {
    const root = env[keyOf("SystemRoot") ?? ""];
    if (root && absoluteWin32Path(root)) put(comspec, win32.join(root, "System32", "cmd.exe")); else delete env[comspec];
  }
  const P = win ? win32 : posix;
  const runtimeDirs = [st.resolved.node, st.resolved.uv].filter((p): p is string => !!p && (win ? absoluteWin32Path(p) : p.startsWith("/"))).map((p) => P.dirname(p));
  // (Windows: an entry holding ";" or a quote dropped, as ownCommandEnv: Git for Windows and MSYS2 cut PATH without reading quotes)
  const entries = win ? absoluteWin32PathEntries(envPath(o.login, true)).filter((d) => !/[;"']/.test(d)) : absolutePathEntries(o.login.PATH);
  put(win ? keyOf("PATH") ?? "PATH" : "PATH", [...new Set([...runtimeDirs, ...entries])].join(win ? ";" : ":"));
  const fixed: Record<string, string> = {
    NO_COLOR: "1", TERM: "dumb", NO_UPDATE_NOTIFIER: "1", NPM_CONFIG_UPDATE_NOTIFIER: "false",
    NPM_CONFIG_USERCONFIG: o.prep.npmrc, NPM_CONFIG_GLOBALCONFIG: o.prep.npmrcGlobal, npm_config_cache: o.prep.npmCache,
    UV_NO_CONFIG: "1", UV_CACHE_DIR: o.prep.uvCache, UV_PYTHON_INSTALL_DIR: o.prep.python,
    PYTHONSAFEPATH: "1", PYTHONNOUSERSITE: "1", PYTHONUNBUFFERED: "1",
    ...(!st.allowInstallScripts ? { npm_config_ignore_scripts: "true" } : {}),
    ...(!st.allowBuild ? { UV_NO_BUILD: "1" } : {}),
    ...(!st.allowRepoHooks ? { GIT_CONFIG_COUNT: "2", GIT_CONFIG_KEY_0: "core.fsmonitor", GIT_CONFIG_VALUE_0: "false", GIT_CONFIG_KEY_1: "core.hooksPath", GIT_CONFIG_VALUE_1: "/dev/null" } : {}),
  };
  for (const [k, v] of Object.entries(fixed)) put(k, v);
  for (const n of st.passEnv) if (!passEnvDenied(n) && !/^PIAYN_/i.test(n)) take(n);
  for (const e of st.env) {
    if (/^PIAYN_/i.test(e.name)) continue; // (refused at save; never here either)
    if (e.secret) { const v = o.secrets?.env?.[e.name]; if (typeof v === "string") put(e.name, v); }
    else put(e.name, substitute(e.value, o.project));
  }
  put(RUN_MARK, o.nonce);
  return env;
}

/** A host's absolute path (posix; `win`: a Windows drive's or UNC one): a realpath the host answered. */
const hostAbsolute = (p: string, win: boolean) => (win ? absoluteWin32Path(p) : p.startsWith("/"));
/**
 * (Stage 7.6h, D401) A script node runs on a Windows host (`win`): npm's npx-cli.js, what its npx.cmd runs, or a
 * command's .js (windowsResolved records node with it); remoteLaunch puts the recorded node first. (A posix host runs a
 * script itself, by its #! line: npx's realpath is npx-cli.js there too.)
 */
const nodeScript = (p: string | undefined, win: boolean): p is string => win && !!p && absoluteWin32Path(p) && /\.[cm]?js$/i.test(p);

/**
 * A server of an SSH host's argv (see the module comment; `win`: a Windows host's, its platform's); its runtime missing
 * from the record: mcp_runtime_missing.
 */
export function remoteLaunch(s: McpServer, project: string | null, win = false): string[] {
  const st = s.stdio!;
  const l = st.launch, r = st.resolved;
  const args = l.args.map((a) => substitute(a, project));
  const withNode = (script: string) => {
    if (!r.node || !hostAbsolute(r.node, win)) throw refuse("mcp_runtime_missing", "node is not known on the SSH host", { runtime: "node" });
    return [r.node, script];
  };
  if (l.kind === "command") {
    const cmd = r.command ?? l.command;
    if (!hostAbsolute(cmd, win)) throw refuse("mcp_runtime_missing", "the program's path on the SSH host is not known", { runtime: "command" });
    return [...(nodeScript(cmd, win) ? withNode(cmd) : [cmd]), ...args];
  }
  if (l.kind === "npm") {
    if (!r.npx) throw refuse("mcp_runtime_missing", "npx is not known on the SSH host", { runtime: "node" });
    const npx = nodeScript(r.npx, win) ? withNode(r.npx) : [r.npx];
    const spec = `${l.package}@${l.version}`;
    return l.bin ? [...npx, "--yes", `--package=${spec}`, "--", l.bin, ...args] : [...npx, "--yes", "--", spec, ...args];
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

/**
 * (Stage 7.6h, D401) npm's npx.cmd (its name as Windows opens one): the npx-cli.js and the node.exe beside it — what
 * its own line runs (npm bin/npx.cmd: "%~dp0\node.exe" when there, else PATH's node, "%~dp0\node_modules\npm\bin\npx-cli.js" %*;
 * its npm-prefix.js branch, a globally upgraded npm's npx-cli.js elsewhere, is not followed).
 */
export function npmNpxOf(cmd: string): { cli: string; node: string } | undefined {
  if (!/^npx\.cmd$/i.test(win32.basename(cmd).replace(/[. ]+$/, ""))) return undefined;
  const dir = win32.dirname(cmd);
  return { cli: win32.join(dir, "node_modules", "npm", "bin", "npx-cli.js"), node: win32.join(dir, "node.exe") };
}
/** (Stage 7.6h) The node.exe of the node install an npm's own script is in (<dir>\node_modules\npm\bin\*.js), if one. */
const nodeOfNpm = (script: string) => {
  const m = /^(.*)[\\/]node_modules[\\/]npm[\\/]bin[\\/][^\\/]+$/i.exec(script);
  return m ? win32.join(m[1]!, "node.exe") : undefined;
};
/** (Stage 7.6h, the review's allowlist) What a Windows host starts: an .exe or a .com (src/search-path.ts winProgramName). */
const winProgram = winProgramName;
/**
 * (Stage 7.6h, D401) A launch's realpaths on a Windows host from its `which` answers (cmd.exe's order: a name's .com,
 * .exe, .bat, .cmd): the host starts an .exe or .com only (the helper refuses any other file: winProgramName) — npm's
 * npx.cmd is resolved to what it runs (npmNpxOf: node first, then npx-cli.js; the npm kind and a command `npx` alike),
 * a command's .js runs by node (the node of its npm install, else PATH's), any other file refused (400
 * mcp_bad_command: name the program it starts); `which` is asked again for the files that names (and PATH's node). A
 * route's message (the UI), never a model's.
 */
export async function windowsResolved(l: LaunchSpec, found: Readonly<Record<string, string | null>>, which: (names: string[]) => Promise<Record<string, string | null>>): Promise<ResolvedPaths> {
  const notProgram = (what: string, p: string) => refuse("mcp_bad_command", `${what} on the SSH host is not an .exe or .com (${win32.basename(p).slice(0, 100)}): a server of a Windows host is started directly, never through cmd — name the program it starts`);
  /** node for a script: `beside` (its npm install's), else PATH's; an .exe or .com */
  const nodeFor = async (beside: string | undefined) => {
    const got = await which([...(beside ? [beside] : []), "node"]);
    const node = (beside ? got[beside] : null) ?? got.node;
    if (!node) throw refuse("mcp_bad_command", "node is not on the SSH host's PATH");
    if (!winProgram(node)) throw notProgram("node", node);
    return node;
  };
  const viaNpx = async (cmd: string, what: string) => {
    const n = npmNpxOf(cmd);
    if (!n) throw notProgram(what, cmd);
    const cli = (await which([n.cli]))[n.cli];
    if (!cli || !/\.js$/i.test(cli)) throw refuse("mcp_bad_command", "npx.cmd on the SSH host is not npm's: npm's npx-cli.js is not beside it");
    return { cli, node: await nodeFor(n.node) };
  };
  if (l.kind === "command") {
    const c = found[l.command];
    if (!c) throw refuse("mcp_bad_command", `${String(l.command).slice(0, 200)} is not a program on the SSH host's PATH`);
    if (winProgram(c)) return { command: c };
    // (a script node runs: npx's own, saved before as npx-cli.js, or the owner's)
    if (/\.[cm]?js$/i.test(c)) return { command: c, node: await nodeFor(nodeOfNpm(c)) };
    const v = await viaNpx(c, String(l.command).slice(0, 200));
    return { command: v.cli, node: v.node };
  }
  if (l.kind === "npm") {
    if (!found.npx) throw refuse("mcp_bad_command", "npx and node are not both on the SSH host's PATH");
    if (!winProgram(found.npx)) { const v = await viaNpx(found.npx, "npx"); return { npx: v.cli, node: v.node }; }
    if (!found.node) throw refuse("mcp_bad_command", "npx and node are not both on the SSH host's PATH");
    if (!winProgram(found.node)) throw notProgram("node", found.node);
    return { npx: found.npx, node: found.node };
  }
  if (!found.uvx) throw refuse("mcp_bad_command", "uvx is not on the SSH host's PATH");
  if (!winProgram(found.uvx)) throw notProgram("uvx", found.uvx);
  return { uvx: found.uvx, ...(found.uv && winProgram(found.uv) ? { uv: found.uv } : {}) };
}

/** A file name the command pin takes as a script (src/mcp/host.ts commandFiles' rule). */
const SCRIPT = /\.(m?[jt]s|c[jt]s|tsx|jsx|py|pyw|sh|bash|rb|pl|php|lua|r)$/i;
/**
 * The host paths the approval pins: npx and node (npm), uvx and uv (pypi); the command's realpath and, of its
 * arguments (`${project}` replaced; not an option), each as a path, a relative one against `cwd` (the folder it runs
 * in on the host) — the pin op answers which are files (optional); pinnedOf keeps the executable and script ones, as
 * this computer's commandFiles does. At most SSH_MCP_LIMITS.names paths (the command first).
 */
export function remotePinPaths(s: McpServer, project: string | null, cwd: string, win = false): string[] {
  const st = s.stdio!;
  const l = st.launch, r = st.resolved;
  // (what runs first: node before npx-cli.js on a Windows host)
  if (l.kind === "npm") return (nodeScript(r.npx, win) ? [r.node, r.npx] : [r.npx, r.node]).filter((p): p is string => !!p);
  if (l.kind === "pypi") return [r.uvx, r.uv].filter((p): p is string => !!p);
  if (l.kind !== "command") return [];
  const cmd = r.command ?? l.command;
  const out = nodeScript(cmd, win) && r.node ? [r.node, cmd] : [cmd];
  // (Stage 7.6h) a Windows host's folder: its rules — a drive's or a UNC path as it is; "\x" and "/x" (an option there
  // too: the pin op answers no file) on the folder's drive; "C:x" in the folder when it is on C:, else at C:'s root
  const root = win ? win32.parse(cwd).root : "";
  for (const raw of l.args) {
    if (out.length >= SSH_MCP_LIMITS.names) break;
    let a: string;
    try { a = substitute(raw, project); } catch { continue; }
    if (!a || a.includes("\0") || a.startsWith("-") || a.length > 4096) continue;
    let p: string;
    if (!win) p = a.startsWith("/") ? posix.normalize(a) : posix.join(cwd, a);
    else if (absoluteWin32Path(a)) p = win32.normalize(a);
    else if (/^[\\/]/.test(a)) p = win32.join(root, a);
    else if (/^[A-Za-z]:/.test(a)) p = a.slice(0, 1).toUpperCase() === root.slice(0, 1).toUpperCase() && root[1] === ":" ? win32.join(cwd, a.slice(2)) : win32.join(`${a.slice(0, 2)}\\`, a.slice(2));
    else if (a.includes(":")) continue;
    else p = win32.join(cwd, a);
    if (!out.includes(p)) out.push(p);
  }
  return out;
}
export type RemotePinned = { path: string; real: string; sha256: string; size: number; identity: string; exec: boolean };
/**
 * What of the pin op's answer (remotePinPaths' order; null: no file) is pinned: the program itself (npx and node, uvx;
 * missing: mcp_runtime_missing), uv when there, and the command's arguments that are executable or a script.
 */
export function pinnedOf(s: McpServer, got: readonly (RemotePinned | null)[], win = false): RemotePinned[] {
  const l = s.stdio!.launch, r = s.stdio!.resolved;
  // (Stage 7.6h) a command run by node on a Windows host (npm's npx-cli.js, a .js): node and the script both
  const need = l.kind === "npm" || (l.kind === "command" && nodeScript(r.command ?? l.command, win) && !!r.node) ? 2 : 1;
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
