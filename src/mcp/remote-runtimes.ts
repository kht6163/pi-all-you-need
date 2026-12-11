/**
 * (Stage 10.5v, D522, user decision 2026-12-07: "no version pin for docker, npx or uvx — on SSH hosts too") An npm, PyPI
 * or docker server of an SSH host finds its runtimes (npx and node, uvx and uv, docker) on the host when it is saved,
 * approved, started or installed — `which` by the account's login PATH, then where the host's OS puts docker
 * (remoteRuntimeNames; a Windows host's npx.cmd resolved to what it runs: windowsResolved) — and takes their files'
 * pin (realpath, sha256, identity) right then, so the helper starts exactly the file found (its check before the spawn)
 * but no approval holds the file: an update or move of Docker Desktop, node or uv on the host needs no new approval.
 * A command server (the owner's own file) keeps the pin its approval took (D396). Nothing here imports the SSH side
 * (the host's ops come in `mh`).
 */
import { McpRefused } from "./config.ts";
import { refuse } from "../refusal.ts";
import { isNotOnHost, notOnHost, pinnedOf, remoteDockerResolved, remotePinPaths, remoteRuntimeNames, sshRefusal, windowsResolved, type RemotePinned } from "./remote-env.ts";
import type { LaunchSpec, McpServer, ResolvedPaths } from "./types.ts";

/** The host's ops this needs (src/ssh/remote.ts McpHost's). */
export type RuntimeHost = {
  info(): Promise<{ platform?: { os?: string }; env: Readonly<Record<string, string>> }>;
  which(names: readonly string[]): Promise<Record<string, string | null>>;
  pin(paths: readonly string[], o: { optional: true }): Promise<({ path: string; real: string; sha256: string; size: number; identity: string; exec: boolean } | null)[]>;
};

/**
 * A launch's realpaths on the host from its `which` answers (`names`: remoteRuntimeNames'): the command's, npx and node,
 * uvx (and uv when found), docker (remoteDockerResolved); a Windows host's by windowsResolved. Not found: 400
 * mcp_bad_command (a route's message; notOnHost, so a start says mcp_runtime_missing).
 */
export async function resolvedOnHost(l: LaunchSpec, names: readonly string[], found: Readonly<Record<string, string | null>>, win: boolean, which: (names: string[]) => Promise<Record<string, string | null>>): Promise<ResolvedPaths> {
  if (win) return windowsResolved(l, found, which);
  if (l.kind === "command") {
    const c = found[names[0]!];
    if (!c) throw refuse(McpRefused, "mcp_bad_command", `${String(l.command).slice(0, 200)} is not a program on the SSH host's PATH`);
    return { command: c };
  }
  if (l.kind === "npm") {
    if (!found.npx || !found.node) throw notOnHost("npx and node are not both on the SSH host's PATH");
    return { npx: found.npx, node: found.node };
  }
  if (l.kind === "docker") return remoteDockerResolved(names, found);
  if (!found.uvx) throw notOnHost("uvx is not on the SSH host's PATH");
  return { uvx: found.uvx, ...(found.uv ? { uv: found.uv } : {}) };
}

/**
 * An npm / PyPI / docker server of an SSH host with its runtimes as the host has them now (a command server as it is):
 * not found there is mcp_runtime_missing {runtime} (a start's or an install's, never a crash). (Stage 10.5x, SR5b S2)
 * Only a name the host's `which` did not find: one found that is not docker's own program, or on a Windows host not an
 * .exe or .com, keeps its mcp_bad_command and its words (give docker's own path); a helper's failure keeps its code.
 */
export async function runtimesOnHost(mh: RuntimeHost, s: McpServer): Promise<{ server: McpServer; win: boolean }> {
  const st = s.stdio!;
  let info: Awaited<ReturnType<RuntimeHost["info"]>>;
  try { info = await mh.info(); } catch (e) { throw sshRefusal(e); }
  const win = info.platform?.os === "windows";
  if (st.launch.kind === "command") return { server: s, win };
  const names = remoteRuntimeNames(st.launch, { os: info.platform?.os, login: info.env });
  let resolved: ResolvedPaths;
  try {
    const found = await mh.which(names);
    resolved = await resolvedOnHost(st.launch, names, found, win, (n) => mh.which(n));
  } catch (e) {
    // (gone from the host since the save: the runtime's own words)
    if (isNotOnHost(e)) throw refuse(McpRefused, "mcp_runtime_missing", `${runtimeName(st.launch)} is not on the SSH host any more`, { params: { runtime: runtimeName(st.launch) } });
    throw sshRefusal(e, runtimeName(st.launch));
  }
  return { server: { ...s, stdio: { ...st, resolved } }, win };
}
const runtimeName = (l: LaunchSpec) => (l.kind === "npm" ? "node" : l.kind === "pypi" ? "uv" : l.kind === "docker" ? "docker" : "command");

/**
 * The pin of the runtime files a server found now (runtimesOnHost) runs: taken on the host right now (the pin op), so
 * the helper's check before the spawn holds the run to the file found, never to one an approval saw.
 */
export async function pinNow(mh: RuntimeHost, s: McpServer, win: boolean): Promise<RemotePinned[]> {
  const paths = remotePinPaths(s, null, "/", win);
  if (!paths.length) throw refuse(McpRefused, "mcp_runtime_missing", "the program's path on the SSH host is not known", { params: { runtime: runtimeName(s.stdio!.launch) } });
  try { return pinnedOf(s, await mh.pin(paths, { optional: true }), win); } catch (e) { throw e instanceof McpRefused ? e : sshRefusal(e, runtimeName(s.stdio!.launch)); }
}
