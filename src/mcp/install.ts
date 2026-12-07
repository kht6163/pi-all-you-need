/**
 * Installs and pins (Stage 3.7d, D138; docs/mcp-design.md §3.7, §3.4 docker): the npm, PyPI and docker kinds of a stdio
 * MCP server are installed once, at an exact version, by an approved install job, and started from what that job
 * recorded — never `npx -y` / `uvx` / `docker run IMAGE:tag` at start. (Stage 10.4c, D500, a user decision of 2026-12-07
 * that partly reverses D138: an npm / PyPI server written WITHOUT an exact version — none, a tag or a range — is never
 * installed: every start runs the approved npx / uvx with the spec as written (unpinnedArgv), so the newest release that
 * fits runs without a new approval, as other MCP clients do; only the npx / uvx file is pinned at the approval,
 * unpinnedPin. An exact version keeps everything below.)
 *
 * - The job (the manager's install(), one at a time server-wide) runs only while the server's current launch hash is
 *   approved and its state is needs_install; the gate and the guards are checked again right before every spawn. It
 *   runs the host tools with 3.7c's machinery (runHost: the run record before the spawn, its own process group, the
 *   pidfile at the spawn (src/reap.ts trackPid; Stage 10.5f, D518: no parent-death wrapper, the lifeline ends it), the
 *   nonce sweep after it), an environment built from nothing (toolEnv: mcpEnv's allowlist, PATH and fixed values — never the server's env entries, passEnv or secrets), 10 minutes, the
 *   output masked line by line (1 MiB to the log). npm: `[node, npm-cli] install --save-exact --ignore-scripts ...` in
 *   a new folder mcp/pkgs/<id>/<version>-<8 hex>/ with its own package.json (--ignore-scripts and
 *   NPM_CONFIG_IGNORE_SCRIPTS unless allowInstallScripts); pypi: `uv tool install <pkg>==<ver>` with UV_TOOL_DIR /
 *   UV_TOOL_BIN_DIR in that folder and UV_NO_BUILD=1 unless allowBuild, then `uv pip freeze` into requirements.lock;
 *   docker: `docker pull` then `docker image inspect` for the repo digest (image@sha256:...). Only images a registry
 *   serves are installed (user decision 2026-10-22, Stage 3.7m): a pull that fails, or a pulled image with no digest of
 *   its repo, is mcp_install_failed {pull: <image:tag>} ("must be pullable from a registry"); a local build's image id
 *   is never pinned. (Stage 10.5r, SR5 S1) The docker program's own file is pinned by the job too (its `files`), and
 *   checked before every start, close rm and boot reap (dockerFilePin, dockerPinned).
 * - mcp/pkgs/<id>/install.json (the pin's only record, outside the hash, written by the job only) is keyed on
 *   (install.seq, specHash): specHash covers the install's fields only (kind, package, version, bin, with, python,
 *   image, tag, digest, the opt-in of the kind, the runtimes' realpaths), so an env or argument edit needs a new
 *   approval but no new install. Its files (the entry, the lock, the package's package.json) carry a realpath, a file
 *   identity and a sha256: another sha256 is pin_changed (packagePin); [Reinstall] (seq + 1, a new approval) clears it.
 * - A start (src/mcp/stdio.ts) runs what the record says (packageLaunch): npm `[node, entry, ...args]` (a JS entry) or
 *   `[entry, ...args]`, pypi `[<folder>/bin/<cmd>, ...args]` — no npx shim, no uvx, so nothing reads a cwd config at
 *   start — and docker `docker run <flags without -t> -i --rm --pull=never --name piayn-mcp-<homeTag>-<id>-<nonce8>
 *   --label piayn.mcp=<homeTag> <repo@sha256:...> ...args` (the container is removed at close, dockerRm).
 * - The registry lookup (latestVersion, POST .../check only — a new egress): GET https://registry.npmjs.org/<pkg>/latest
 *   or https://pypi.org/pypi/<pkg>/json; no credentials or cookies, redirect "manual" (a 3xx is an error), proxy off,
 *   20 s, 4 MiB, only the `version` string is read (an exact npm / PEP 440 version). PIAYN_MCP_REGISTRY: "off" (tests'
 *   default) refuses, a loopback http(s) URL serves both from <base>npm/... and <base>pypi/... (tests' fake registry).
 * - The boot reap of containers (reapContainers) trusts no record: no docker install record, no docker call; only the
 *   docker binary an install record names; a name of the form piayn-mcp-<homeTag>-m<10>-<8 hex> whose label
 *   piayn.mcp is this home's tag is removed, then the containers `docker ps` finds with that label (each inspected too).
 * Nothing here imports src/server.ts, src/agent.ts or the store's writers.
 */
import { randomBytes } from "node:crypto";
import { accessSync, closeSync, constants, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, readSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, isAbsolute, join } from "node:path";
import { fileIdentity, holds } from "../github.ts";
import { writeFileAtomic } from "../home.ts";
import { errLine, forcedCut, maskClip } from "../mask.ts";
import { spawnStart, trackPid } from "../reap.ts";
import { canonicalJson, DOCKER_DIGEST, DOCKER_VALUE_FLAGS, isApproved, NPM_EXACT, npmSpecOf, packagePinned, PEP440_EXACT, pypiSpecOf, refuse, sha256hex, McpRefused } from "./config.ts";
import { checkPinnedFiles, ensureMcpDirs, fileSha, installFile, mcpEnv, ownDir, readInstall, substitute, type McpPaths, type PinnedFile } from "./host.ts";
import { killGroup, newNonce, removeRun, sweepByNonce, writeRun } from "./procs.ts";
import { MCP_ID, type LaunchSpec, type McpRuntimeName, type McpServer } from "./types.ts";
import { readAllCapped } from "../stream-read.ts";
import { containerName, containerNameRe } from "../docker-names.ts";

/** An install job's time (§3.7: 10 minutes) and its output kept in the log (1 MiB, masked). */
export const INSTALL_TIMEOUT_MS = 600_000;
export const INSTALL_OUTPUT_BYTES = 1024 * 1024;
/** The install output's tail GET .../log answers (§2.9: 4 KiB). */
export const INSTALL_TAIL_BYTES = 4 * 1024;
/** The registry GET (§3.7.1): 20 s, 4 MiB. */
export const REGISTRY_TIMEOUT_MS = 20_000;
export const REGISTRY_MAX_BYTES = 4 * 1024 * 1024;
export const NPM_REGISTRY = "https://registry.npmjs.org/";
export const PYPI_REGISTRY = "https://pypi.org/pypi/";
/** A docker call of the reap or a container's removal. */
const DOCKER_CALL_MS = 15_000;

export type PackageKind = "npm" | "pypi" | "docker";
export const isPackageKind = (k: string | undefined): k is PackageKind => k === "npm" || k === "pypi" || k === "docker";

/** This home's docker tag: sha256($PIAYN_HOME), its first 8 hex (container names and the piayn.mcp label, §3.4). */
export const homeTagOf = (root: string) => sha256hex(root).slice(0, 8);
/** The container names piayn gives (and the only ones the reap removes; Stage 7.7d: src/docker-names.ts, the SSH helper's too). */
export { containerName, containerNameRe };

// ---- the pin's key

/** The runtimes a kind installs and runs with (their realpaths are in stdio.resolved, hashed and approved). */
export function runtimesOf(s: McpServer): [McpRuntimeName, string | undefined][] {
  const st = s.stdio!;
  switch (st.launch.kind) {
    case "npm": return [["node", st.resolved.node], ["npm", st.resolved.npm]];
    case "pypi": return [["uv", st.resolved.uv]];
    case "docker": return [["docker", st.resolved.docker]];
    default: return [];
  }
}
/**
 * The hash of what an install depends on (§3.7): the package spec, the kind's opt-in and the runtimes' realpaths. Not
 * the args, the env, the cwd or the other opt-ins: changing those needs a new approval, not a new install.
 */
export function specHash(s: McpServer): string {
  const st = s.stdio!, l = st.launch;
  const fields: Record<string, unknown> = { kind: l.kind, runtimes: Object.fromEntries(runtimesOf(s).map(([k, v]) => [k, v ?? null])) };
  if (l.kind === "npm") Object.assign(fields, { package: l.package, version: l.version, bin: l.bin ?? null, scripts: st.allowInstallScripts });
  if (l.kind === "pypi") Object.assign(fields, { package: l.package, version: l.version, bin: l.bin ?? null, with: [...l.with], python: l.python ?? null, build: st.allowBuild });
  if (l.kind === "docker") Object.assign(fields, { image: l.image, tag: l.tag, digest: l.digest ?? null });
  return sha256hex(canonicalJson(fields));
}

/** A pinned file: the path as run or read (asWritten), its realpath then, its identity and sha256 (host.ts's type). */
export type { PinnedFile } from "./host.ts";
/** mcp/pkgs/<id>/install.json for the npm, pypi and docker kinds (§3.7; the command kind's is src/mcp/host.ts's). */
export type PackageRecord = {
  seq: number; specHash: string; approval: string; kind: PackageKind; at: number;
  /** The runtime the server runs with (npm: node; pypi: uv, which installed it; docker: docker); version is not read. */
  runtime: { name: McpRuntimeName; path: string; version: null };
  scripts: boolean; build: boolean;
  package?: string; version?: string;
  /** npm, pypi: the install folder (mcp/pkgs/<id>/<version>-<8 hex>). */
  dir?: string;
  /** npm: the bin's realpath; "node": run it with node (a JS file), "direct": run it. pypi: the link in <dir>/bin. */
  entry?: string; exec?: "node" | "direct"; entryIdentity?: string; sha256?: string;
  integrity?: string | null; lockSha256?: string | null;
  files?: PinnedFile[];
  /** docker: the image, tag, the repo digest and the reference run (always image@sha256:...: no image-id pin, Stage 3.7m). */
  image?: string; tag?: string; digest?: string; ref?: string;
};
/** Whether install.json is this server's install for its current seq and specHash. */
export function packageKeyed(s: McpServer, rec: Record<string, any> | undefined): rec is PackageRecord {
  const l = s.stdio?.launch;
  return !!rec && !!l && rec.kind === l.kind && isPackageKind(rec.kind) && rec.seq === s.install.seq && rec.specHash === specHash(s);
}
/**
 * The pin of an npm / pypi / docker server (§3.7): needs_install without a record for its seq and specHash; pin_changed
 * when a recorded file is gone, its link points elsewhere, or its sha256 differs (an identity that moved with the same
 * sha256 is updated); null when it is in place. A docker image is pinned by its repo digest (`docker run` gets
 * image@sha256:... and --pull=never): nothing to check on disk; a record without one (an image id) is no pin (Stage 3.7m).
 */
export function packagePin(s: McpServer, mp: McpPaths): "needs_install" | "pin_changed" | null {
  if (!packagePinned(s.stdio!.launch)) return unpinnedPin(s, mp); // (Stage 10.4c, D500) no install: the runner's pin
  const rec = readInstall(mp, s.id);
  if (!packageKeyed(s, rec)) return "needs_install";
  if (rec.kind === "docker") return typeof rec.ref === "string" && /^[^@\s]+@sha256:[0-9a-f]{64}$/.test(rec.ref) ? dockerFilePin(s, mp, rec) : "needs_install";
  if (!Array.isArray(rec.files) || !rec.files.length) return "needs_install";
  const checked = checkPinnedFiles(rec.files);
  if (checked === "pin_changed") return checked;
  if (checked.moved) {
    try { writeFileAtomic(installFile(mp, s.id), `${JSON.stringify({ ...rec, entryIdentity: rec.files[0]!.identity }, null, 2)}\n`); } catch {}
  }
  return null;
}

// ---- (Stage 10.5r, SR5 S1) the docker program's own file: pinned like a command's, checked before every docker call

/** Whether a docker record's `files` pin its docker (runtime.path) and that file is still the pinned one (sha256). */
export function dockerPinned(rec: Record<string, any> | undefined): boolean {
  const docker = rec?.runtime?.path;
  if (!rec || rec.kind !== "docker" || typeof docker !== "string" || !Array.isArray(rec.files)) return false;
  if (!rec.files.some((f: any) => f && f.asWritten === docker)) return false;
  return checkPinnedFiles(rec.files) !== "pin_changed";
}
/**
 * The docker program of a local docker server (Stage 10.5r, SR5 S1): its realpath alone was approved, and on macOS the
 * candidates (/usr/local/bin, /opt/homebrew/bin, ~/.docker/bin) are the user's own files — anything running as the user
 * could put other bytes there and the next start, close, install or boot reap ran them. So the install job pins it
 * (realpath, identity, sha256 in install.json `files`) and this checks it: another file or other bytes is pin_changed
 * until [Trust the current file] (install seq + 1, the image kept: trustDockerFile) and a new approval. A record with no
 * `files` (an older piayn's install, or a trusted one) pins the file there now, once the server is approved.
 */
function dockerFilePin(s: McpServer, mp: McpPaths, rec: PackageRecord): "pin_changed" | null {
  const docker = rec.runtime?.path;
  if (Array.isArray(rec.files) && rec.files.length) {
    if (!rec.files.some((f) => f && f.asWritten === docker)) return "pin_changed";
    const checked = checkPinnedFiles(rec.files);
    if (checked === "pin_changed") return checked;
    if (checked.moved) { try { writeFileAtomic(installFile(mp, s.id), `${JSON.stringify(rec, null, 2)}\n`); } catch {} }
    return null;
  }
  if (!isApproved(s) || typeof docker !== "string") return null;
  let real = "";
  try { real = realpathSync(docker); } catch {}
  const identity = real ? fileIdentity(real) : null;
  if (!identity) return null; // (not there: nothing pinned; the start answers mcp_runtime_missing)
  writeFileAtomic(installFile(mp, s.id), `${JSON.stringify({ ...rec, files: [{ asWritten: docker, path: real, identity, sha256: fileSha(real) }] }, null, 2)}\n`);
  return null;
}
/**
 * [Trust the current file] of a local docker server (its install seq already + 1): the image record is carried to the
 * new seq (no new pull: the same spec's digest) without its docker pin, so the next approval pins the file there now.
 */
export function trustDockerFile(mp: McpPaths, id: string, seq: number): void {
  const rec = readInstall(mp, id);
  if (!rec || rec.remote === true || rec.kind !== "docker") return;
  const { files: _files, ...rest } = rec;
  writeFileAtomic(installFile(mp, id), `${JSON.stringify({ ...rest, seq }, null, 2)}\n`);
}

// ---- (Stage 10.4c, D500) npm / PyPI without an exact version: npx / uvx at every start, their file pinned at the approval

/** The runner of an unpinned npm / PyPI server (its approved realpath: stdio.resolved.npx / uvx). */
export const unpinnedRunner = (s: McpServer): string | undefined => {
  const st = s.stdio!;
  return st.launch.kind === "npm" ? st.resolved.npx : st.launch.kind === "pypi" ? st.resolved.uvx : undefined;
};
/**
 * (Stage 10.4u, SR4 S3) The files an unpinned server's approval pins, as an SSH host's (remote-env.ts remotePinPaths):
 * npx and node (npm's npx-cli.js runs by it), uvx and the uv beside it (what uvx runs) — their approved realpaths.
 */
export const unpinnedPinPaths = (s: McpServer): string[] => {
  const st = s.stdio!;
  const r = st.launch.kind === "npm" ? [st.resolved.npx, st.resolved.node] : st.launch.kind === "pypi" ? [st.resolved.uvx, st.resolved.uv] : [];
  return r.filter((p): p is string => !!p);
};
/** Whether install.json is an unpinned server's runner pin for its current approval (seq and approval hash). */
const unpinnedKeyed = (s: McpServer, rec: Record<string, any> | undefined): boolean =>
  !!rec && rec.unpinned === true && rec.kind === s.stdio?.launch.kind && rec.seq === s.install.seq && typeof rec.approval === "string" && rec.approval === s.approval?.hash && Array.isArray(rec.files);
/** (SR4 S3) Whether the record pins every file unpinnedPinPaths names (10.4c's pinned npx / uvx alone: not, a pin_changed to trust). */
const unpinnedCovers = (s: McpServer, rec: Record<string, any>): boolean =>
  unpinnedPinPaths(s).every((p) => rec.files.some((f: any) => f && f.asWritten === p));
/**
 * The runner pin of an npm / PyPI server without an exact version (as the command kind's, src/mcp/host.ts commandPin):
 * with no record for the current approval and the server approved, npx / uvx (its realpath, sha256 and identity) is
 * recorded in mcp/pkgs/<id>/install.json {unpinned: true}; with one, that file is checked (checkPinnedFiles): another
 * file or other bytes is pin_changed until [Trust the current file] (install seq + 1) and a new approval. Not there at
 * the approval: nothing to pin (the start answers mcp_runtime_missing). The package itself is never pinned (D500).
 */
export function unpinnedPin(s: McpServer, mp: McpPaths, now = Date.now()): "pin_changed" | null {
  const rec = readInstall(mp, s.id);
  if (unpinnedKeyed(s, rec)) {
    if (!unpinnedCovers(s, rec!)) return "pin_changed";
    const checked = checkPinnedFiles(rec!.files);
    if (checked === "pin_changed") return checked;
    if (checked.moved) { try { writeFileAtomic(installFile(mp, s.id), `${JSON.stringify(rec, null, 2)}\n`); } catch {} }
    return null;
  }
  const runner = unpinnedRunner(s);
  if (!isApproved(s) || !runner) return null;
  const files: PinnedFile[] = [];
  for (const p of unpinnedPinPaths(s)) {
    let real = "";
    try { real = realpathSync(p); } catch {}
    const identity = real ? fileIdentity(real) : null;
    if (!identity) return null; // (not there: nothing pinned; the start answers mcp_runtime_missing)
    files.push({ asWritten: p, path: real, identity, sha256: fileSha(real) });
  }
  ownDir(mp.pkgs); ownDir(join(mp.pkgs, s.id));
  writeFileAtomic(installFile(mp, s.id), `${JSON.stringify({ seq: s.install.seq, approval: s.approval!.hash, kind: s.stdio!.launch.kind, unpinned: true, files, at: now }, null, 2)}\n`);
  return null;
}
/**
 * The argv of an unpinned npm / PyPI server (as an SSH host's, src/mcp/remote-env.ts remoteLaunch): npm
 * `[node?, npx, --yes, --, <pkg>[@<version>], ...args]` (with a bin: `--package=<spec> -- <bin>`; npm's npx-cli.js is
 * run by the approved node), PyPI `[uvx, --from, <requirement>, --with..., --python..., <bin or package>, ...args]`.
 */
function unpinnedArgv(s: McpServer, mp: McpPaths, args: string[]): PackageLaunch {
  const l = s.stdio!.launch, st = s.stdio!;
  const runtime = l.kind === "npm" ? "npx" : "uvx";
  const runner = unpinnedRunner(s);
  if (!runner || !executable(runner)) throw refuse("mcp_runtime_missing", `${runtime} is not there`, { runtime });
  const rec = readInstall(mp, s.id);
  if (!unpinnedKeyed(s, rec) || !unpinnedCovers(s, rec!)) throw refuse("mcp_pin_changed", "the program to run is not the approved file");
  const pkgBin = [dirname(runner)];
  if (l.kind === "npm") {
    let pre = [runner];
    if (isNodeScript(runner)) {
      if (!executable(st.resolved.node)) throw refuse("mcp_runtime_missing", "node is not there", { runtime: "node" });
      pre = [st.resolved.node!, runner];
    }
    const spec = npmSpecOf(l);
    return { argv: l.bin ? [...pre, "--yes", `--package=${spec}`, "--", l.bin, ...args] : [...pre, "--yes", "--", spec, ...args], pkgBin };
  }
  if (l.kind !== "pypi") throw refuse("mcp_not_installed", "this MCP server is not installed");
  return { argv: [runner, "--from", pypiSpecOf(l), ...l.with.flatMap((w) => ["--with", w]), ...(l.python ? ["--python", l.python] : []), l.bin ?? l.package, ...args], pkgBin };
}

// ---- the start's argv

/** A JS file node runs (§3.7.2: `[node, entry]`): a .js / .cjs / .mjs name, or a shebang that names node. */
export function isNodeScript(p: string): boolean {
  if (/\.(c|m)?js$/i.test(p)) return true;
  let fd: number | undefined;
  try {
    fd = openSync(p, "r");
    const b = Buffer.alloc(256);
    const n = readSync(fd, b, 0, 256, 0);
    const first = b.subarray(0, n).toString("latin1").split("\n")[0]!;
    return first.startsWith("#!") && /\bnode(js)?\b/.test(first);
  } catch { return false; } finally { if (fd !== undefined) { try { closeSync(fd); } catch {} } }
}
/** docker run flags as piayn runs them: -t / --tty dropped (a cluster -it becomes -i); values kept as they are. */
export function dockerRunFlags(flags: readonly string[]): string[] {
  const out: string[] = [];
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i]!;
    if (DOCKER_VALUE_FLAGS.has(f)) { out.push(f); if (i + 1 < flags.length) out.push(flags[++i]!); continue; }
    if (f === "-t" || f === "--tty" || /^--tty=/.test(f)) continue;
    if (/^-[a-zA-Z]{2,}$/.test(f)) { const c = f.slice(1).replace(/t/g, ""); if (c) out.push(`-${c}`); continue; }
    out.push(f);
  }
  return out;
}
/** A regular file this process may execute. */
export const executable = (p: string | undefined): p is string => {
  if (!p) return false;
  try { if (!statSync(p).isFile()) return false; accessSync(p, constants.X_OK); return true; } catch { return false; }
};
/** A runtime an install can use: npm's JS (run with node) only has to be a file; the others must be executable. */
export const runtimeUsable = (name: McpRuntimeName, p: string | undefined): boolean => {
  if (name !== "npm" || !p) return executable(p);
  try { return statSync(p).isFile() && (isNodeScript(p) || executable(p)); } catch { return false; }
};
export type PackageLaunch = { argv: string[]; pkgBin: string[]; container?: { name: string; docker: string } };
/**
 * What a start of an npm / pypi / docker server runs (§3.7.2), from its install record only (the runtimes it
 * recorded; never a PATH lookup): see the module comment. `${project}` is replaced in args (and docker flags).
 */
export function packageLaunch(s: McpServer, mp: McpPaths, project: string | null, nonce: string, tag: string): PackageLaunch {
  const l = s.stdio!.launch;
  const args = l.args.map((a) => substitute(a, project));
  if (!packagePinned(l)) return unpinnedArgv(s, mp, args);
  const rec = readInstall(mp, s.id);
  if (!packageKeyed(s, rec)) throw refuse("mcp_not_installed", "this MCP server is not installed");
  const missing = (runtime: string) => refuse("mcp_runtime_missing", `${runtime} is not there any more (install it again)`, { runtime });
  if (rec.kind === "npm") {
    if (!rec.entry || !rec.dir || !existsSync(rec.entry)) throw refuse("mcp_pin_changed", "the installed files changed");
    if (rec.exec === "node") {
      if (!executable(rec.runtime.path)) throw missing("node");
      return { argv: [rec.runtime.path, rec.entry, ...args], pkgBin: [join(rec.dir, "node_modules", ".bin")] };
    }
    return { argv: [rec.entry, ...args], pkgBin: [join(rec.dir, "node_modules", ".bin")] };
  }
  if (rec.kind === "pypi") {
    const link = rec.files?.[0]?.asWritten;
    if (!link || !rec.dir || !existsSync(link)) throw refuse("mcp_pin_changed", "the installed files changed");
    return { argv: [link, ...args], pkgBin: [join(rec.dir, "bin")] };
  }
  if (l.kind !== "docker" || !rec.ref) throw refuse("mcp_not_installed", "this MCP server is not installed");
  if (!executable(rec.runtime.path)) throw missing("docker");
  // (Stage 10.5r, SR5 S1) right before the spawn: the docker program is still the pinned file
  if (!dockerPinned(rec)) throw refuse("mcp_pin_changed", "the docker program is not the approved file");
  const name = containerName(tag, s.id, nonce);
  const flags = dockerRunFlags(l.flags.map((f) => substitute(f, project)));
  return {
    argv: [rec.runtime.path, "run", ...flags, "-i", "--rm", "--pull=never", "--name", name, "--label", `piayn.mcp=${tag}`, rec.ref, ...args],
    pkgBin: [], container: { name, docker: rec.runtime.path },
  };
}

// ---- host runs (3.7c's machinery: run record, own group, pidfile, nonce sweep)

/**
 * The environment of an install step or a docker call: mcpEnv's allowlist, PATH and fixed values (managed npmrc and
 * caches, UV_NO_CONFIG, safe Python, git hooks off) and the run's nonce — never the server's env entries, its passEnv
 * or its secrets. `extra` comes last (UV_TOOL_DIR, UV_NO_BUILD ...).
 */
export function toolEnv(o: { server: McpServer; mp: McpPaths; from: Record<string, string | undefined>; projectPaths: readonly string[]; nonce: string; extra?: Record<string, string> }): Record<string, string> {
  const bare = { ...o.server, stdio: { ...o.server.stdio!, env: [], passEnv: [] } } as McpServer;
  const { env } = mcpEnv({ server: bare, secrets: undefined, from: o.from, nonce: o.nonce, mp: o.mp, projectPaths: o.projectPaths, project: null });
  return { ...env, ...(o.extra ?? {}), PIAYN_MCP_RUN: o.nonce };
}
/** A docker-kind server for toolEnv when only a docker binary is known (the close's rm, the reap). */
export function dockerOnly(docker: string): McpServer {
  return {
    id: "m0000000000", name: "docker", scope: "global", transport: "stdio", enabled: false,
    stdio: { launch: { kind: "docker", image: "none", tag: "none", flags: [], args: [] }, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: { docker } },
    install: { seq: 0 }, limits: { startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 },
    tools: { exposure: "auto", disabled: [], readOnly: [] }, unattended: false, instructions: true, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 0,
  };
}

export type RunOptions = {
  argv: string[]; cwd: string; env: Record<string, string>; nonce: string; mp: McpPaths; id: string;
  timeoutMs: number;
  /** One masked output line (stdout and stderr). */
  line?: (text: string) => void;
  /** Keep stdout as it came, up to this many bytes (a freeze, an inspect). */
  capture?: number;
  signal?: AbortSignal;
  /** The runtime name a missing argv[0] is reported as (mcp_runtime_missing {runtime}). */
  runtime: string;
};
export type RunResult = { code: number | null; signal: string | null; stdout: string; timedOut: boolean; aborted: boolean };
/** One output line as the log keeps it: masked first (exact secrets and patterns), then cut to 2000 characters, " [...]"
 * after (maskClip, Stage 5.6q; it was maskHead's 8192, Stage 5.3b). `cut`: the sides that are a forced cut's; (Stage 6.2h,
 * D345) `lines`: the sides cut at a line break (the part of a known value with line breaks there is hidden). */
const outLine = (raw: string, cut?: "start" | "end" | "both", lines?: "start" | "end" | "both") => maskClip(raw, 2000 + OUT_MORE.length, { more: OUT_MORE, ...(cut ? { cut } : {}), ...(lines ? { lines } : {}) });
const OUT_MORE = " [...]";
/**
 * Runs one host program as 3.7c runs a server (§3.2): the run record before the spawn, detached (its own group), the
 * pidfile at once (trackPid: the lifeline ends it when the server dies, Stage 10.5f, D518); on the time limit or the signal SIGTERM then SIGKILL to
 * the group (its leader checked by start time); after it ends the group and the nonce's processes are killed and the
 * files removed. stdin is closed. A missing program is mcp_runtime_missing {runtime}.
 */
export async function runHost(o: RunOptions): Promise<RunResult> {
  if (!executable(o.argv[0])) throw refuse("mcp_runtime_missing", `${o.runtime} is not there`, { runtime: o.runtime });
  ensureMcpDirs(o.mp);
  writeRun(o.mp, o.nonce, { id: o.id, createdAt: Date.now() });
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn(o.argv, { cwd: o.cwd, env: o.env, detached: true, stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  } catch (e: any) {
    removeRun(o.mp, o.nonce);
    if (e?.code === "ENOENT") throw refuse("mcp_runtime_missing", `${o.runtime} is not there`, { runtime: o.runtime });
    throw refuse("mcp_install_failed", `${o.runtime} could not start: ${errLine(e)}`);
  }
  const pid = proc.pid;
  let untrack = () => {};
  try { untrack = trackPid(o.mp.pgids, "mcp", pid); } catch {}
  // (Stage 10.5j) the start from the clock, not a synchronous ps right after the spawn (src/mcp/stdio.ts start)
  const start = spawnStart();
  try { writeRun(o.mp, o.nonce, { id: o.id, createdAt: Date.now(), pid, start }); } catch {}
  let stdout = "", kept = 0, timedOut = false, aborted = false;
  const lines = async (stream: ReadableStream<Uint8Array>, keep: boolean) => {
    const dec = new TextDecoder();
    // carried: pending starts where a part of its line was cut off (its first word is that cut's fragment)
    let pending = "", carried = false;
    try {
      for await (const chunk of stream) {
        if (keep && o.capture && kept < o.capture) { const t = dec.decode(chunk, { stream: true }); const take = t.slice(0, o.capture - kept); stdout += take; kept += take.length; pending += t; }
        else pending += dec.decode(chunk, { stream: true });
        let nl: number;
        while ((nl = pending.indexOf("\n")) >= 0) { const l = pending.slice(0, nl).replace(/\r$/, ""); pending = pending.slice(nl + 1); if (l.trim()) o.line?.(carried ? outLine(l, "start", "end") : outLine(l, undefined, "both")); carried = false; }
        // a long line without a newline goes out in parts, cut where no known secret or token straddles (forcedCut): the
        // rest starts the next part (a cut at 8192 showed a secret's end there, Stage 5.3b)
        // (no such place: all of it; either way the part's ends are cuts: marked, Stage 5.6q)
        if (pending.length > 8192) { const cut = forcedCut(pending); o.line?.(outLine(cut > 0 ? pending.slice(0, cut) : pending, carried ? "both" : "end", carried ? undefined : "start")); pending = cut > 0 ? pending.slice(cut) : ""; carried = true; }
      }
      if (pending.trim()) o.line?.(outLine(pending, carried ? "start" : undefined, carried ? undefined : "start"));
    } catch {}
  };
  const readers = Promise.all([lines(proc.stdout as ReadableStream<Uint8Array>, true), lines(proc.stderr as ReadableStream<Uint8Array>, false)]);
  const stop = () => {
    if (!start || !killGroup(pid, start, "SIGTERM", proc)) { try { proc.kill("SIGTERM"); } catch {} }
    const t = setTimeout(() => { if (!start || !killGroup(pid, start, "SIGKILL", proc)) { try { proc.kill("SIGKILL"); } catch {} } }, 2000);
    (t as any).unref?.();
  };
  const timer = setTimeout(() => { timedOut = true; stop(); }, o.timeoutMs);
  (timer as any).unref?.();
  const onAbort = () => { aborted = true; stop(); };
  if (o.signal?.aborted) onAbort(); else o.signal?.addEventListener("abort", onAbort, { once: true });
  try {
    await proc.exited;
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener("abort", onAbort);
    if (start) killGroup(pid, start, "SIGKILL", proc); // what the leader left in its group (no ps: Stage 10.5e)
    await sweepByNonce([o.nonce]); // and what left the group (setsid)
    await Promise.race([readers, Bun.sleep(2000)]);
    untrack();
    removeRun(o.mp, o.nonce);
  }
  return { code: proc.exitCode, signal: proc.signalCode ?? null, stdout, timedOut, aborted };
}

// ---- the install job

export type InstallJob = {
  server: McpServer;
  mp: McpPaths;
  /** The server's environment (the allowlist is taken from it; never passed on as is). */
  env: Record<string, string | undefined>;
  projectPaths: () => readonly string[];
  timeoutMs?: number;
  signal: AbortSignal;
  /** The gate and the guards again (throws the refusal): right before every spawn and before the record is written. */
  recheck(): void;
  /** One masked output line. */
  line(text: string): void;
  now?: () => number;
};
const failed = (message: string) => refuse("mcp_install_failed", message);
const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
/** A file inside the install folder (its realpath too): a link out of it is refused. */
function inside(dir: string, p: string, what: string): string {
  let real = "";
  try { real = realpathSync(p); } catch { throw failed(`${what} is missing after the install`); }
  if (!holds(realpathSync(dir), real)) throw failed(`${what} points outside the install folder`);
  return real;
}
const readJson = (p: string, what: string): any => {
  try { const st = statSync(p); if (st.size > 4 * 1024 * 1024) throw new Error("too large"); return JSON.parse(readFileSync(p, "utf8")); }
  catch { throw failed(`${what} could not be read`); }
};
const pin = (asWritten: string, path: string): PinnedFile => {
  const identity = fileIdentity(path);
  if (!identity) throw failed(`${basename(path)} is missing after the install`);
  return { asWritten, path, identity, sha256: fileSha(path) };
};
/** PEP 503's normalized name (the folder uv gives a tool). */
const pep503 = (n: string) => n.toLowerCase().replace(/[-_.]+/g, "-");
/** A new install folder mcp/pkgs/<id>/<version>-<8 hex> (700, a link refused). */
function newDir(mp: McpPaths, id: string, version: string): string {
  ownDir(mp.pkgs);
  ownDir(join(mp.pkgs, id));
  const d = join(mp.pkgs, id, `${version}-${randomBytes(4).toString("hex")}`);
  mkdirSync(d, { mode: 0o700 });
  return d;
}
/** The install folders of a server (their names: <version>-<8 hex>; install.json and tools.json are files). */
export const INSTALL_DIR = /^[0-9A-Za-z.+!_-]{1,200}-[0-9a-f]{8}$/;
/**
 * Removes a server's install folders but the one install.json names and `keep` (a job's new folder): an update's old
 * version goes once no instance runs it (the manager calls this when none does).
 */
export function pruneInstalls(mp: McpPaths, id: string, keep: readonly string[] = []): void {
  if (!MCP_ID.test(id)) return;
  const base = join(mp.pkgs, id);
  const cur = readInstall(mp, id)?.dir;
  let names: string[] = [];
  try { names = readdirSync(base); } catch { return; }
  for (const n of names) {
    const p = join(base, n);
    if (!INSTALL_DIR.test(n) || p === cur || keep.includes(p)) continue;
    try { if (statSync(p).isDirectory()) rmSync(p, { recursive: true, force: true }); } catch {}
  }
}

/** npx's folders in npm's cache: npm's hash of the packages (16 hex today; the SSH helper's NPX_HASH). */
const NPX_HASH = /^[0-9a-f]{8,64}$/;
/**
 * (Stage 10.4u, SR4 O5) npx's folders (mcp/cache/npm/_npx/<hash>) no server here runs any more, removed — as an SSH
 * host's tidy does (D406, src/ssh/remote-mcp.ts mcpTidy): one whose recorded packages (its package.json `_npx.packages`)
 * are none of `used` (the npm specs of this computer's servers); one with no readable record is kept (npx may be
 * writing it), a link is never followed (one goes as a link). The caller keeps everything while a command server is
 * there (it may run npx itself) or a run of an older config is up. Answers how many went.
 */
export function pruneNpx(mp: McpPaths, used: readonly string[]): number {
  const npx = join(mp.npmCache, "_npx");
  try { if (!lstatSync(mp.npmCache).isDirectory() || !lstatSync(npx).isDirectory()) return 0; } catch { return 0; }
  const keep = new Set(used);
  let names: string[] = [];
  try { names = readdirSync(npx); } catch { return 0; }
  let n = 0;
  for (const name of names) {
    if (!NPX_HASH.test(name)) continue;
    const d = join(npx, name);
    let pkgs: unknown;
    try {
      if (!lstatSync(d).isDirectory()) continue;
      const f = join(d, "package.json");
      const st = lstatSync(f);
      if (!st.isFile() || st.size > 256 * 1024) continue;
      pkgs = JSON.parse(readFileSync(f, "utf8"))?._npx?.packages;
    } catch { continue; }
    if (!Array.isArray(pkgs) || !pkgs.length || !pkgs.every((x) => typeof x === "string") || pkgs.some((x) => keep.has(x))) continue;
    try { rmSync(d, { recursive: true, force: true }); n++; } catch {}
  }
  return n;
}

/**
 * The install job (§3.7.2): see the module comment. Resolves with the record it wrote; a failure throws
 * mcp_install_failed (or the gate's refusal, mcp_runtime_missing) and leaves no folder of its own behind.
 */
export async function installPackage(j: InstallJob): Promise<PackageRecord> {
  const s = j.server, st = s.stdio!, l = st.launch;
  if (!isPackageKind(l.kind)) throw refuse("bad_mcp", "only npm, PyPI and docker servers are installed", { field: "kind" });
  const now = j.now ?? Date.now;
  const timeoutMs = j.timeoutMs ?? INSTALL_TIMEOUT_MS;
  ensureMcpDirs(j.mp);
  for (const [name, p] of runtimesOf(s)) if (!runtimeUsable(name, p)) throw refuse("mcp_runtime_missing", `${name} is not there`, { runtime: name });
  /** One host step: `tool` the runtime's name, `args` what follows the program(s) in argv (shown in the output). */
  // `exitFail`: the refusal of a step that ran and exited non-zero (a docker pull's own, Stage 3.7m), else the default
  const step = async (runtime: string, program: string[], args: string[], cwd: string, extra: Record<string, string> = {}, capture?: number, exitFail?: () => McpRefused): Promise<string> => {
    j.recheck();
    if (j.signal.aborted) throw failed("the install was cancelled");
    const nonce = newNonce();
    const env = toolEnv({ server: s, mp: j.mp, from: j.env, projectPaths: j.projectPaths(), nonce, extra });
    const argv = [...program, ...args];
    j.line(maskClip(`$ ${runtime} ${args.join(" ")}`, 2000));
    const r = await runHost({ argv, cwd, env, nonce, mp: j.mp, id: s.id, timeoutMs, line: j.line, capture, signal: j.signal, runtime });
    if (r.aborted) throw failed("the install was cancelled");
    if (r.timedOut) throw failed(`${runtime} did not finish in ${Math.round(timeoutMs / 60_000) || 1} minutes`);
    if (r.code !== 0) throw exitFail?.() ?? failed(`${runtime} failed (${r.signal ? `signal ${r.signal}` : `exit ${r.code}`})`);
    return r.stdout;
  };
  const base = { seq: s.install.seq, specHash: specHash(s), approval: s.approval?.hash ?? "", kind: l.kind, scripts: st.allowInstallScripts, build: st.allowBuild };
  let dir: string | undefined;
  try {
    let rec: PackageRecord;
    if (l.kind === "npm") {
      const node = st.resolved.node!, npm = st.resolved.npm!;
      dir = newDir(j.mp, s.id, l.version);
      writeFileSync(join(dir, "package.json"), `${JSON.stringify({ private: true, dependencies: { [l.package]: l.version } }, null, 2)}\n`, { mode: 0o600 });
      const npmArgv = isNodeScript(npm) ? [node, npm] : [npm];
      const scripts = st.allowInstallScripts;
      await step("npm", npmArgv, ["install", "--save-exact", ...(scripts ? [] : ["--ignore-scripts"]), "--no-audit", "--no-fund", "--omit=dev", "--no-update-notifier"], dir, scripts ? {} : { NPM_CONFIG_IGNORE_SCRIPTS: "true" });
      const pkgDir = join(dir, "node_modules", ...l.package.split("/"));
      const pjPath = inside(dir, join(pkgDir, "package.json"), "the package's package.json");
      const pj = readJson(pjPath, "the package's package.json");
      if (!isObj(pj) || pj.version !== l.version) throw failed(`npm installed another version of ${l.package} (${String(isObj(pj) ? pj.version : "").slice(0, 64)}), not ${l.version}`);
      const unscoped = l.package.replace(/^@[^/]+\//, "");
      const bins: Record<string, unknown> = typeof pj.bin === "string" ? { [unscoped]: pj.bin } : isObj(pj.bin) ? pj.bin : {};
      const names = Object.keys(bins).filter((k) => typeof bins[k] === "string");
      const pick = l.bin ? (names.includes(l.bin) ? l.bin : undefined) : names.length === 1 ? names[0] : names.includes(unscoped) ? unscoped : undefined;
      if (!pick) throw failed(l.bin ? `${l.package} has no command ${l.bin}` : names.length ? `${l.package} has several commands (${names.slice(0, 8).join(", ")}): choose one (npx -p ${l.package} <command>)` : `${l.package} has no command to run`);
      const entry = inside(dir, join(pkgDir, String(bins[pick])), `the command ${pick}`);
      const lockPath = join(dir, "package-lock.json");
      let integrity: string | null = null, lockSha256: string | null = null;
      const files = [pin(entry, entry), pin(pjPath, pjPath)];
      if (existsSync(lockPath)) {
        const lock = readJson(inside(dir, lockPath, "package-lock.json"), "package-lock.json");
        const row = isObj(lock?.packages) ? lock.packages[`node_modules/${l.package}`] : isObj(lock?.dependencies) ? lock.dependencies[l.package] : undefined;
        integrity = isObj(row) && typeof row.integrity === "string" ? row.integrity.slice(0, 200) : null;
        const p = pin(lockPath, realpathSync(lockPath));
        lockSha256 = p.sha256;
        files.push(p);
      }
      j.recheck();
      rec = { ...base, kind: "npm", at: now(), runtime: { name: "node", path: node, version: null }, package: l.package, version: l.version, dir, entry, exec: isNodeScript(entry) ? "node" : "direct", entryIdentity: files[0]!.identity, sha256: files[0]!.sha256, integrity, lockSha256, files };
    } else if (l.kind === "pypi") {
      const uv = st.resolved.uv!;
      dir = newDir(j.mp, s.id, l.version);
      const tools = join(dir, "tools"), bin = join(dir, "bin");
      mkdirSync(tools, { mode: 0o700 });
      mkdirSync(bin, { mode: 0o700 });
      const uvEnv = { UV_TOOL_DIR: tools, UV_TOOL_BIN_DIR: bin, ...(st.allowBuild ? {} : { UV_NO_BUILD: "1" }) };
      await step("uv", [uv], ["tool", "install", `${l.package}==${l.version}`, ...l.with.flatMap((w) => ["--with", w]), ...(l.python ? ["--python", l.python] : [])], dir, uvEnv);
      const cmd = l.bin ?? l.package;
      const link = join(bin, cmd);
      const entry = inside(dir, link, `the command ${cmd}`);
      if (!executable(entry)) throw failed(`the command ${cmd} is not executable`);
      let venvs: string[] = [];
      try { venvs = readdirSync(tools).filter((n) => statSync(join(tools, n)).isDirectory()); } catch {}
      const venv = venvs.includes(pep503(l.package)) ? pep503(l.package) : venvs.includes(l.package) ? l.package : venvs.length === 1 ? venvs[0] : undefined;
      if (!venv) throw failed(`uv made no tool folder for ${l.package}`);
      const frozen = await step("uv", [uv], ["pip", "freeze", "--python", join(tools, venv, "bin", "python")], dir, uvEnv, 1024 * 1024);
      const lockPath = join(dir, "requirements.lock");
      writeFileSync(lockPath, frozen, { mode: 0o600 });
      const files = [pin(link, entry), pin(lockPath, realpathSync(lockPath))];
      j.recheck();
      rec = { ...base, kind: "pypi", at: now(), runtime: { name: "uv", path: uv, version: null }, package: l.package, version: l.version, dir, entry: link, exec: "direct", entryIdentity: files[0]!.identity, sha256: files[0]!.sha256, integrity: null, lockSha256: files[1]!.sha256, files };
    } else {
      if (l.kind !== "docker") throw failed("not an installable kind");
      const docker = st.resolved.docker!;
      // (Stage 10.5r, SR5 S1) the docker program pinned before its first run, and still that file at the end
      let dockerReal = "";
      try { dockerReal = realpathSync(docker); } catch {}
      const dockerIdentity = dockerReal ? fileIdentity(dockerReal) : null;
      if (!dockerIdentity) throw refuse("mcp_runtime_missing", "docker is not there", { runtime: "docker" });
      const dockerFile: PinnedFile = { asWritten: docker, path: dockerReal, identity: dockerIdentity, sha256: fileSha(dockerReal) };
      const cwd = join(j.mp.cwds, s.id);
      ownDir(j.mp.cwds);
      ownDir(cwd);
      const given = l.digest ? `${l.image}@${l.digest}` : `${l.image}:${l.tag}`;
      // (Stage 3.7m) only images a registry serves: a pull that fails says so (its own output is in the log above)
      const notPullable = (why: string) => refuse("mcp_install_failed", `docker ${why} ${given}: an MCP docker image must be pullable from a registry (a local build is not supported)`, { pull: given });
      await step("docker", [docker], ["pull", given], cwd, {}, undefined, () => notPullable("could not pull"));
      const out = await step("docker", [docker], ["image", "inspect", "--format", DOCKER_INSPECT_FORMAT, given], cwd, {}, 64 * 1024);
      const pinned = repoDigestOf(out, l);
      if (!("ref" in pinned)) throw notPullable(`gave no registry digest${pinned.localId ? " (only a local image id)" : ""} for`); // never its image id (Stage 3.7m)
      const { digest, ref } = pinned;
      j.recheck();
      if (checkPinnedFiles([dockerFile]) === "pin_changed") throw failed("the docker program changed during the install");
      rec = { ...base, kind: "docker", at: now(), runtime: { name: "docker", path: docker, version: null }, image: l.image, tag: l.tag, digest, ref, files: [dockerFile] };
    }
    ownDir(j.mp.pkgs);
    ownDir(join(j.mp.pkgs, s.id));
    writeFileAtomic(installFile(j.mp, s.id), `${JSON.stringify(rec, null, 2)}\n`);
    return rec;
  } catch (e) {
    if (dir) { try { rmSync(dir, { recursive: true, force: true }); } catch {} }
    if (e instanceof McpRefused) throw e;
    // the detail (it may name host paths) goes to the output only; the state's error is the code
    j.line(errLine(e, 300));
    throw failed(`the install could not be completed (${String((e as any)?.code ?? "error").replace(/[^A-Za-z0-9_]/g, "").slice(0, 40)})`);
  }
}

/** The image inspect's format (§3.7.2): its repo digests, then its id. */
export const DOCKER_INSPECT_FORMAT = "{{json .RepoDigests}}|{{.Id}}";
/**
 * What the image inspect (DOCKER_INSPECT_FORMAT) of the reference an install pulled answered: the digest it was given
 * (image@digest), else the digest of the image's own repository (Docker Hub's names normalized) — never an image id
 * (Stage 3.7m): none is {localId: whether only a local image id was there}. (Stage 7.7e, D407: an SSH host's install too.)
 */
export function repoDigestOf(out: string, l: { image: string; digest?: string }): { digest: string; ref: string } | { localId: boolean } {
  const text = out.trim();
  const bar = text.lastIndexOf("|");
  let digests: unknown = [];
  try { digests = JSON.parse(text.slice(0, bar)); } catch {}
  const imageId = text.slice(bar + 1).trim();
  if (l.digest) return { digest: l.digest, ref: `${l.image}@${l.digest}` };
  const norm = (r: string) => r.toLowerCase().replace(/^(docker\.io|index\.docker\.io|registry-1\.docker\.io)\//, "").replace(/^library\//, "");
  const want = norm(l.image);
  const repo = (Array.isArray(digests) ? digests : []).filter((d): d is string => typeof d === "string").map((d) => { const at = d.lastIndexOf("@"); return { repo: d.slice(0, at), digest: d.slice(at + 1) }; })
    .find((d) => norm(d.repo) === want && DOCKER_DIGEST.test(d.digest));
  return repo ? { digest: repo.digest, ref: `${l.image}@${repo.digest}` } : { localId: DOCKER_DIGEST.test(imageId) };
}

// ---- the registry (§3.7.1)

const LOOPBACK = new Set(["127.0.0.1", "localhost", "[::1]", "::1"]);
/**
 * Where version lookups go, from PIAYN_MCP_REGISTRY's value `v`: the public registries (unset), a loopback base (tests' fake registry:
 * <base>npm/<pkg>/latest, <base>pypi/<pkg>/json), or nowhere ("off", or any other value: refused,
 * mcp_installer_missing). A private registry is not taken (§9 Q8).
 */
export function registryUrl(l: LaunchSpec, v: string | undefined): string {
  if (l.kind !== "npm" && l.kind !== "pypi") throw refuse("bad_mcp", "only npm and PyPI servers have a registry version to check", { field: "kind" });
  const npmName = l.package.startsWith("@") ? l.package.replace("/", "%2F") : l.package;
  if (v === undefined || v === "") return l.kind === "npm" ? `${NPM_REGISTRY}${npmName}/latest` : `${PYPI_REGISTRY}${encodeURIComponent(l.package)}/json`;
  let u: URL | undefined;
  try { u = new URL(v.trim()); } catch {}
  if (!u || v.trim().toLowerCase() === "off" || u.username || u.password || u.search || u.hash || !(u.protocol === "http:" || u.protocol === "https:") || !LOOPBACK.has(u.hostname)) {
    throw refuse("mcp_installer_missing", "this server does not look up versions (PIAYN_MCP_REGISTRY); enter an exact version");
  }
  const b = u.href.endsWith("/") ? u.href : `${u.href}/`;
  return l.kind === "npm" ? `${b}npm/${npmName}/latest` : `${b}pypi/${encodeURIComponent(l.package)}/json`;
}
/**
 * The newest exact version (§3.7.1): one GET (see the module comment); only `version` (npm) or `info.version` (PyPI)
 * is read and it must be an exact version. Failures: mcp_timeout, mcp_unreachable, mcp_redirect, mcp_http_error
 * {status}, mcp_too_large, mcp_protocol (no exact version in the answer).
 */
export async function latestVersion(l: LaunchSpec, env: Record<string, string | undefined>, o: { fetch?: typeof fetch; timeoutMs?: number; maxBytes?: number } = {}): Promise<string> {
  const url = registryUrl(l, env.PIAYN_MCP_REGISTRY);
  const signal = AbortSignal.timeout(o.timeoutMs ?? REGISTRY_TIMEOUT_MS);
  const timedOut = (e: any) => signal.aborted || e?.name === "TimeoutError" || e?.name === "AbortError";
  let res: Response;
  try {
    // no credentials or cookies; a 3xx is answered as is (never followed); never through an env proxy
    res = await (o.fetch ?? fetch)(url, { method: "GET", redirect: "manual", credentials: "omit", signal, proxy: false, headers: { accept: "application/json", "user-agent": "piayn-mcp" } } as RequestInit);
  } catch (e) { throw refuse(timedOut(e) ? "mcp_timeout" : "mcp_unreachable", timedOut(e) ? "the registry did not answer in time" : "the registry could not be reached"); }
  try {
    if (res.status >= 300 && res.status < 400) throw refuse("mcp_redirect", "the registry answered with a redirect (not followed)");
    if (res.status < 200 || res.status >= 300) throw refuse("mcp_http_error", `the registry answered ${res.status}`, { status: res.status });
    const cap = o.maxBytes ?? REGISTRY_MAX_BYTES;
    const declared = Number(res.headers.get("content-length") ?? NaN);
    if (Number.isFinite(declared) && declared > cap) throw refuse("mcp_too_large", "the registry's answer is too large");
    let got: Buffer | "over" | "timeout";
    try { got = await readAllCapped(res.body, cap); } catch (e) { throw refuse(timedOut(e) ? "mcp_timeout" : "mcp_unreachable", "the registry's answer did not arrive"); }
    if (got === "over") throw refuse("mcp_too_large", "the registry's answer is too large");
    let json: any;
    try { json = JSON.parse(new TextDecoder().decode(got as Buffer)); } catch { throw refuse("mcp_protocol", "the registry's answer is not JSON"); }
    const v = l.kind === "npm" ? json?.version : json?.info?.version;
    if (typeof v !== "string" || !(l.kind === "npm" ? NPM_EXACT : PEP440_EXACT).test(v)) throw refuse("mcp_protocol", "the registry's answer has no exact version");
    return v;
  } finally {
    if (!res.bodyUsed) await res.body?.cancel().catch(() => {});
  }
}

// ---- docker containers (close and the boot reap)

/** `docker rm -f <name>` with the recorded docker (a container's close, §3.2 step 5). Errors are ignored. */
export async function dockerRm(o: { docker: string; name: string; mp: McpPaths; from: Record<string, string | undefined>; projectPaths: readonly string[]; id: string }): Promise<boolean> {
  // (Stage 10.5r, SR5 S1) only a docker an install record pins, as that file (else the container's own --rm is left)
  if (!recordedDockers(o.mp).includes(o.docker)) return false;
  const nonce = newNonce();
  try {
    const r = await runHost({ argv: [o.docker, "rm", "-f", o.name], cwd: o.mp.runMcp, env: toolEnv({ server: dockerOnly(o.docker), mp: o.mp, from: o.from, projectPaths: o.projectPaths, nonce }), nonce, mp: o.mp, id: o.id, timeoutMs: DOCKER_CALL_MS, runtime: "docker" });
    return r.code === 0;
  } catch { return false; }
}
/**
 * The docker binaries install records name (the only ones the reap and a close's rm run; §3.4, T16) — (Stage 10.5r, SR5
 * S1) each pinned by its record and still that file (dockerPinned; an older record without a pin: not until a status
 * check of its approved server pins it).
 */
export function recordedDockers(mp: McpPaths): string[] {
  let ids: string[] = [];
  try { ids = readdirSync(mp.pkgs); } catch { return []; }
  const out = new Set<string>();
  for (const id of ids) {
    if (!MCP_ID.test(id)) continue;
    const r = readInstall(mp, id);
    // (wave 7.6) a server of an SSH host's pin record names the host's files, never a program here
    if (r?.remote !== true && r?.kind === "docker" && typeof r.runtime?.path === "string" && isAbsolute(r.runtime.path) && dockerPinned(r)) out.add(r.runtime.path);
  }
  return [...out];
}
/**
 * The boot reap of containers (§3.4, T16): nothing without a docker install record; else, with each recorded docker
 * (Stage 6.5k, D354: no project guard any more), every name the run records gave that has piayn's form, then what `docker ps -aq
 * --filter label=piayn.mcp=<tag>` lists, each removed only when `docker inspect` shows label piayn.mcp=<tag>.
 * Returns how many were removed.
 */
export async function reapContainers(o: {
  mp: McpPaths; tag: string; names: readonly string[]; from: Record<string, string | undefined>; projectPaths: readonly string[];
  log: (l: string) => void;
}): Promise<number> {
  const dockers = recordedDockers(o.mp);
  if (!dockers.length) return 0;
  const re = containerNameRe(o.tag);
  let removed = 0;
  for (const docker of dockers) {
    if (!executable(docker)) continue;
    const call = async (args: string[], capture?: number) => {
      const nonce = newNonce();
      try {
        return await runHost({ argv: [docker, ...args], cwd: o.mp.runMcp, env: toolEnv({ server: dockerOnly(docker), mp: o.mp, from: o.from, projectPaths: o.projectPaths, nonce }), nonce, mp: o.mp, id: "mreap000000", timeoutMs: DOCKER_CALL_MS, capture, runtime: "docker" });
      } catch { return undefined; }
    };
    const labelled = async (c: string) => {
      const r = await call(["inspect", "--format", "{{json .Config.Labels}}", c], 64 * 1024);
      if (!r || r.code !== 0) return false;
      try { const labels = JSON.parse(r.stdout.trim()); return isObj(labels) && labels["piayn.mcp"] === o.tag; } catch { return false; }
    };
    const seen = new Set<string>();
    const take = async (c: string) => {
      if (seen.has(c)) return;
      seen.add(c);
      if (!(await labelled(c))) return;
      const r = await call(["rm", "-f", c]);
      if (r?.code === 0) removed++;
    };
    for (const n of o.names) if (re.test(n)) await take(n);
    const ps = await call(["ps", "-aq", "--filter", `label=piayn.mcp=${o.tag}`], 256 * 1024);
    if (ps?.code === 0) for (const c of ps.stdout.split("\n").map((x) => x.trim()).filter((x) => /^[0-9a-f]{12,64}$/.test(x) || re.test(x)).slice(0, 256)) await take(c);
  }
  if (removed) o.log(`mcp: ${removed} leftover container(s) removed`);
  return removed;
}
