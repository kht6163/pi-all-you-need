/**
 * MCP config (Stage 3.7b, D134-D136; docs/mcp-design.md §2.3-§2.8): validation of the servers the routes create and
 * edit, the store (data/mcp.json, data/mcp-secrets.json, data/mcp-state.json: read fail closed, written atomically 600),
 * the approval spec and its hash, the scope merge (effectiveServers) and the config state (configStatus).
 *
 * Only src/features/mcp.ts (the routes) calls the store's write methods (tests/mcp-sources.test.ts): no agent tool and no
 * project file ever writes MCP config, and no code here reads a project's own MCP config file (import takes pasted text).
 *
 * - Secrets are write-only: values live in mcp-secrets.json only, are registered for masking (with derived forms) after a
 *   save that passed validation, and never leave the server (views carry {name, set, short}).
 * - The approval is the hash of approvalSpec(server): what the confirm dialog shows is exactly what is hashed. Every
 *   field that changes what runs on the host is in it; secret values, the name and the per-server switches are not.
 * - configChanged: the server keeps the sha256 of the two files it last wrote (or accepted) in mcp-state.json and in
 *   memory. A file that differs (a change the server did not write) stops every MCP run until the change is accepted
 *   (ack), and accepting clears every approval.
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { createHash, randomBytes } from "node:crypto";
import { accessSync, chmodSync, constants, copyFileSync, existsSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, watch } from "node:fs";
import { homedir } from "node:os";
import { isIP } from "node:net";
import { delimiter, isAbsolute, join } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { errLine, maskAll, maskSecrets, MIN_SECRET_LENGTH, registerSecret } from "../mask.ts";
import { addressClass, refreshOwnAddresses } from "../addresses.ts";
import {
  LAUNCH_KINDS, MCP_DOC_VERSION, MCP_ERRORS, MCP_ID, MCP_LIMIT_DEFAULTS, MCP_LIMIT_RANGES, MCP_LIMITS, MCP_NAME, MCP_NAME_MAX,
  MCP_PROJECT_PLACEHOLDER, MCP_TOOL_PATTERN, MCP_DOCKER_START_SEC, RESOLVED_KEYS,
  type EnvEntry, type LaunchSpec, type McpConfigStatus, type McpDoc, type McpErrorCode, type McpLimitValues, type McpNet,
  type McpRuntimeName, type McpRuntimeView, type McpSecretsDoc, type McpServer, type McpWarning, type ResolvedPaths,
} from "./types.ts";
import { Refusal } from "../refusal.ts";
import { destOk } from "../ssh/argv.ts";
import { SSH_HOST_ID } from "../ssh/types.ts";

/** POST /api/mcp/<id>/test's cap on tools/list (§2.9). */
export const MCP_TEST_TIMEOUT_MS = 30_000;

// ---- refusals

/** A refused MCP request: {error, code, params?} with this status (the routes answer it as JSON). */
export class McpRefused extends Refusal {
  declare readonly code: McpErrorCode;
  constructor(message: string, code: McpErrorCode, status: number, params?: Record<string, unknown>) { super(code, status, message, params); }
}
/** A refusal with the code's own status (a runtime or remote code, which has none, answers 409, or 400 in config). */
export function refuse(code: McpErrorCode, message: string, params?: Record<string, unknown>, status?: number): McpRefused {
  return new McpRefused(message, code, status ?? MCP_ERRORS[code].status ?? 409, params);
}
const bad = (field: string, message = `invalid ${field}`) => refuse("bad_mcp", message, { field });

// ---- hashing

/** JSON with every object's keys sorted (recursively); undefined members are left out. */
export function canonicalJson(v: unknown): string {
  if (v === null || typeof v !== "object") return JSON.stringify(v) ?? "null";
  if (Array.isArray(v)) return `[${v.map((x) => (x === undefined ? "null" : canonicalJson(x))).join(",")}]`;
  const o = v as Record<string, unknown>;
  const keys = Object.keys(o).filter((k) => o[k] !== undefined).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`).join(",")}}`;
}
export const sha256hex = (s: string | Uint8Array) => createHash("sha256").update(s).digest("hex");

// ---- env names (§2.5.2, §3.3)

/** An environment variable name. */
export const ENV_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,127}$/;
/** Names that change how a program runs, what it trusts or where it looks: never secret (their value is hashed). */
const MUST_BE_PLAIN: RegExp[] = [
  /^LD_/, /^DYLD_/, /^NODE_/, /^NPM_CONFIG_/, /^PYTHON/, /^PIP_/, /^UV_/, /^BUN_/, /^DENO_/, /^JAVA_TOOL_OPTIONS$/, /^_JAVA_OPTIONS$/,
  /^JDK_JAVA_OPTIONS$/, /^GLIBC_TUNABLES$/, /^GCONV_PATH$/, /^LOCPATH$/, /^PERL5/, /^PERLLIB$/, /^RUBY/, /^GEM_/, /^BASH_ENV$/,
  /^ENV$/, /^BASHOPTS$/, /^SHELLOPTS$/, /^PS4$/, /^PROMPT_COMMAND$/, /^PATH$/, /^HOME$/, /^XDG_/, /^TMPDIR$/, /^TMP$/, /^TEMP$/,
  /_PROXY$/, /^ALL_PROXY$/, /^NO_PROXY$/, /^SSL_CERT_/, /^REQUESTS_CA_BUNDLE$/, /^CURL_CA_BUNDLE$/, /^NODE_EXTRA_CA_CERTS$/,
  /^NODE_TLS_REJECT_UNAUTHORIZED$/, /^GIT_/, /^DOCKER_/, /^KUBECONFIG$/,
];
/** True when `name` (any case) may not be a secret env entry. */
export const envMustBePlain = (name: string) => MUST_BE_PLAIN.some((r) => r.test(name.toUpperCase()));
/** piayn's own names (PIAYN_MCP_RUN among them): never set by a server's env. */
export const envReserved = (name: string) => /^PIAYN_/i.test(name);
const PASS_ENV_DENIED: RegExp[] = [
  /^PIAYN_/, /^SSH_AUTH_SOCK$/, /^DBUS/, /^XDG_RUNTIME_DIR$/, /^DISPLAY$/, /^WAYLAND_DISPLAY$/, /^GH_/, /^GITHUB_/, /^ANTHROPIC_/,
  /^OPENAI_/, /^AWS_/, /^GOOGLE_/, /^AZURE_/, /_TOKEN$/, /_KEY$/, /_SECRET$/, /_PASSWORD$/,
];
/** True when the server's own variable `name` (any case) may not be handed on by name (passEnv). */
export const passEnvDenied = (name: string) => envMustBePlain(name) || PASS_ENV_DENIED.some((r) => r.test(name.toUpperCase()));
/**
 * docker's own variables (Stage 3.7d: src/mcp/host.ts mcpEnv takes them from the server's environment for the docker
 * kind only). A docker server's env entry of one (any case) is refused at save and import (Stage 3.7j: mcpEnv drops it,
 * so a saved value would never be used); passEnv refuses every DOCKER_* already (MUST_BE_PLAIN).
 */
export const DOCKER_FIXED_ENV = ["DOCKER_HOST", "DOCKER_CONFIG", "DOCKER_CONTEXT"] as const;
export const dockerFixedEnv = (name: string) => (DOCKER_FIXED_ENV as readonly string[]).includes(name.toUpperCase());

// ---- headers (§2.5.3)

const HEADER_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const HEADER_RESERVED = /^(host|content-length|content-type|content-encoding|transfer-encoding|connection|keep-alive|upgrade|te|trailer|expect|accept|accept-encoding|last-event-id|origin|proxy-.*|mcp-.*|dpop)$/i;
/** A header value's characters: no control character but tab, nothing past Latin-1. */
const HEADER_VALUE_OK = /^[\t\x20-\x7e\x80-\xff]+$/;

// ---- versions and package names (§2.8, §3.7.1)

/** An exact npm version (semver, no range). */
export const NPM_EXACT = /^\d{1,9}\.\d{1,9}\.\d{1,9}(-[0-9A-Za-z.-]{1,64})?(\+[0-9A-Za-z.-]{1,64})?$/;
/** An exact PEP 440 version (public, no range). */
export const PEP440_EXACT = /^\d{1,9}(\.\d{1,9}){0,5}((a|b|rc)\d{1,9})?(\.post\d{1,9})?(\.dev\d{1,9})?$/;
export const NPM_NAME = /^(@[a-z0-9-~][a-z0-9-._~]{0,100}\/)?[a-z0-9-~][a-z0-9-._~]{0,100}$/;
export const PYPI_NAME = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,98}[A-Za-z0-9])?$/;
/** A pypi requirement as `--with` takes it: a name, an optional exact `==version` (extras allowed). */
export const PYPI_WITH = /^[A-Za-z0-9]([A-Za-z0-9._-]{0,98}[A-Za-z0-9])?(\[[A-Za-z0-9._,-]{1,100}\])?(==[0-9A-Za-z.+!-]{1,64})?$/;
const BIN_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
/** A docker image reference without tag / digest: [registry[:port]/]path. */
export const DOCKER_IMAGE = /^([a-z0-9]([a-z0-9.-]{0,252})(:\d{1,5})?\/)?[a-z0-9]+([._-]{1,2}[a-z0-9]+)*(\/[a-z0-9]+([._-]{1,2}[a-z0-9]+)*){0,10}$/;
export const DOCKER_TAG = /^[A-Za-z0-9_][A-Za-z0-9_.-]{0,127}$/;
export const DOCKER_DIGEST = /^sha256:[0-9a-f]{64}$/;
const PYTHON_VERSION = /^[0-9][0-9a-z.+-]{0,31}$/;

// ---- runtimes (resolution only: nothing is run; §3.7.2)

export const RUNTIME_NAMES: readonly McpRuntimeName[] = ["node", "npm", "uv", "docker"];
const executable = (p: string) => {
  try { if (!statSync(p).isFile()) return false; accessSync(p, constants.X_OK); return true; } catch { return false; }
};
const realOr = (p: string) => { try { return realpathSync(p); } catch { return undefined; } };
/**
 * The PATH's absolute entries (a relative one would be looked up from a folder piayn does not choose). (Stage 6.5k,
 * D354: no longer without the entries a registered project holds — that kept a SANDBOXED agent's binaries off a host
 * server's PATH; every project's agent runs as the server's user since 6.4a and writes ~/.local/bin as well, and a
 * project at ~ or / took node, uv and every command by name away. `projectPaths` is read by nothing now.)
 */
export function searchPath(pathVar: string | undefined, _projectPaths?: readonly string[]): string {
  return (pathVar ?? "").split(delimiter).filter((d) => isAbsolute(d)).join(delimiter);
}
/**
 * Where a runtime binary is (a realpath), looked up in this order: PIAYN_MCP_<NAME> (tests and the owner; an absolute
 * executable; set but unusable = missing, the PATH is not searched then), McpDoc.runtimes (the UI; npm has none: it is
 * found next to node's PATH), the server's PATH (its absolute entries). Nothing is executed.
 */
export function resolveRuntime(name: McpRuntimeName, o: { env: Record<string, string | undefined>; runtimes?: McpDoc["runtimes"]; projectPaths: readonly string[] }): McpRuntimeView | null {
  const fromEnv = o.env[`PIAYN_MCP_${name.toUpperCase()}`];
  if (fromEnv !== undefined) {
    if (!isAbsolute(fromEnv) || !executable(fromEnv)) return null;
    const r = realOr(fromEnv);
    return r ? { path: r, version: null, source: "env" } : null;
  }
  const fromDoc = name === "npm" ? undefined : o.runtimes?.[name];
  if (fromDoc !== undefined) {
    if (!isAbsolute(fromDoc) || !executable(fromDoc)) return null;
    const r = realOr(fromDoc);
    return r ? { path: r, version: null, source: "doc" } : null;
  }
  const found = Bun.which(name, { PATH: searchPath(o.env.PATH, o.projectPaths), cwd: "/" });
  const r = found && executable(found) ? realOr(found) : undefined;
  return r ? { path: r, version: null, source: "path" } : null;
}
/** A command given by name (no "/"): its absolute path on the PATH (its absolute entries), else null. */
export function whichCommand(name: string, o: { env: Record<string, string | undefined>; projectPaths: readonly string[] }): string | null {
  if (name.includes("/")) return null;
  const found = Bun.which(name, { PATH: searchPath(o.env.PATH, o.projectPaths), cwd: "/" });
  return found && isAbsolute(found) ? found : null;
}
/** stdio.resolved for a launch: the realpaths the server would run (in the hash; never searched again at check time). */
export function resolvedFor(launch: LaunchSpec, o: { env: Record<string, string | undefined>; runtimes?: McpDoc["runtimes"]; projectPaths: readonly string[] }): ResolvedPaths {
  const rt = (n: McpRuntimeName) => resolveRuntime(n, o)?.path;
  const out: ResolvedPaths = {};
  const set = (k: keyof ResolvedPaths, v: string | undefined) => { if (v) out[k] = v; };
  if (launch.kind === "npm") { set("node", rt("node")); set("npm", rt("npm")); }
  else if (launch.kind === "pypi") set("uv", rt("uv"));
  else if (launch.kind === "docker") set("docker", rt("docker"));
  else set("command", realOr(launch.command));
  return out;
}

// ---- approval (§2.6)

/**
 * Whether the server needs the confirm-dialog approval: every stdio server, an http one whose class is not public, and
 * (wave 7.6, D396) every server of an SSH host whatever its class (where it runs is approved too).
 */
export const approvalNeeded = (s: Pick<McpServer, "transport" | "http" | "remote">) => !!s.remote || s.transport === "stdio" || (s.http?.net ?? "public") !== "public";

/** The launch spec with every field of its kind (absent optional ones as null), for the approval spec. */
function launchOf(l: LaunchSpec): Record<string, unknown> {
  switch (l.kind) {
    case "npm": return { kind: l.kind, package: l.package, version: l.version, bin: l.bin ?? null, args: [...l.args] };
    case "pypi": return { kind: l.kind, package: l.package, version: l.version, bin: l.bin ?? null, with: [...l.with], python: l.python ?? null, args: [...l.args] };
    case "docker": return { kind: l.kind, image: l.image, tag: l.tag, digest: l.digest ?? null, flags: [...l.flags], args: [...l.args] };
    case "command": return { kind: l.kind, command: l.command, args: [...l.args] };
  }
}
const byName = <T extends { name: string }>(a: T, b: T) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

/**
 * What the approval covers (§2.6.1), normalized: transport, scope, project, install seq; for stdio the whole launch, the
 * env entries (name, secret or not, plain value; sorted by name), passEnv (sorted), cwd, every opt-in and every resolved
 * realpath; for http the origin and the address class. No secret value, no name, no switch, limit or tool filter.
 * (wave 7.6, D392, D396) A server of an SSH host adds `remote` {hostId, dest} (its realpaths and class are the host's);
 * this computer's servers have no such key, so their hash is the one they had.
 * The confirm dialog shows exactly this object (GET .../approve).
 */
export function approvalSpec(s: McpServer): Record<string, unknown> {
  const spec: Record<string, unknown> = { transport: s.transport, scope: s.scope, projectId: s.projectId ?? null, install: { seq: s.install.seq } };
  if (s.remote) spec.remote = { hostId: s.remote.hostId, dest: s.remote.dest };
  if (s.stdio) {
    const st = s.stdio;
    const resolved: Record<string, string> = {};
    for (const k of RESOLVED_KEYS) if (st.resolved[k]) resolved[k] = st.resolved[k]!;
    spec.stdio = {
      launch: launchOf(st.launch),
      env: [...st.env].sort(byName).map((e) => (e.secret ? { name: e.name, secret: true } : { name: e.name, secret: false, value: e.value })),
      passEnv: [...st.passEnv].sort(),
      cwd: st.cwd,
      allowInstallScripts: st.allowInstallScripts,
      allowBuild: st.allowBuild,
      allowRepoHooks: st.allowRepoHooks,
      reachesHome: st.reachesHome,
      resolved,
    };
  }
  if (s.http) spec.http = { origin: s.http.origin, net: s.http.net };
  return spec;
}
/** sha256 of approvalSpec's canonical JSON (hex, 64). */
export const launchHash = (s: McpServer) => sha256hex(canonicalJson(approvalSpec(s)));
/** Approved: the recorded hash is the current one (no other approval record exists). */
export const isApproved = (s: McpServer) => !!s.approval && s.approval.hash === launchHash(s);

// ---- scope merge (§2.7)

export type Effective = { server: McpServer; source: McpServer["scope"]; shadows?: string };
const PROJECT_ID_SHAPE = /^p[a-z0-9]{10}$/;
/**
 * The servers a project's sessions get: [] with the switch off or no real project (PiP's "pip", no project); enabled
 * globals not turned off for the project, (wave 7.6, D393) the enabled servers of its SSH host (`where.hostId`, a remote
 * project's) not turned off for it, and the project's enabled servers. Same name: project > host > global (the hidden
 * one is left out; `shadows` names the id the winner hides: a project server the host's of that name, else the
 * global's). A disabled server, or one turned off here, hides nothing.
 */
export function effectiveServers(doc: McpDoc, projectId: string, switchOn: boolean, where: { hostId?: string } = {}): Effective[] {
  if (!switchOn || !PROJECT_ID_SHAPE.test(projectId)) return [];
  const off = new Set(doc.projects[projectId]?.disabledGlobals ?? []);
  const mine = doc.servers.filter((s) => s.scope === "project" && s.projectId === projectId && s.enabled);
  const hostOn = where.hostId ? doc.servers.filter((s) => s.scope === "host" && s.remote?.hostId === where.hostId && s.enabled && !off.has(s.id)) : [];
  const globalOn = doc.servers.filter((s) => s.scope === "global" && s.enabled && !off.has(s.id));
  const names = new Set(mine.map((s) => s.name));
  const hostS = hostOn.filter((s) => !names.has(s.name));
  for (const s of hostS) names.add(s.name);
  const out: Effective[] = [];
  for (const s of globalOn) if (!names.has(s.name)) out.push({ server: s, source: "global" });
  for (const s of hostS) {
    const g = globalOn.find((x) => x.name === s.name);
    out.push({ server: s, source: "host", ...(g ? { shadows: g.id } : {}) });
  }
  for (const s of mine) {
    const h = hostOn.find((x) => x.name === s.name) ?? globalOn.find((x) => x.name === s.name);
    out.push({ server: s, source: "project", ...(h ? { shadows: h.id } : {}) });
  }
  return out;
}

// ---- config state (§2.7)

export type StatusCtx = {
  switchOn: boolean;
  fileUnusable: boolean;
  configChanged: boolean;
  /** The secret names the server needs and has no value for (env names, "bearer", header names, "url"). */
  missing: (s: McpServer) => string[];
  /** The host guard (Stage 3.7c): an argument reaching $PIAYN_HOME (Stage 6.5k, D354: no registered project is compared). */
  guard?: (s: McpServer) => McpConfigStatus | null;
  /** The command's realpath is not the approved one any more (§2.6: the hash keeps the saved realpath). */
  moved?: (s: McpServer) => string | null;
  /** The install pin (Stage 3.7d; command files 3.7c): "needs_install", "pin_changed", or null when it is in place. */
  install?: (s: McpServer) => "needs_install" | "pin_changed" | null;
  /**
   * (wave 7.6) A server of an SSH host (s.remote): its host ("ssh_off": the ssh switch is off; "no_host": the host is
   * gone) and the platform a stdio server cannot run on (remote_unsupported {what}). Without them: neither holds.
   */
  host?: (s: McpServer) => "ssh_off" | "no_host" | null;
  unsupported?: (s: McpServer) => string | null;
};
/**
 * The first state that holds, in MCP_CONFIG_STATES's order: approval comes before install (install runs host code).
 * (wave 7.6) A server of an SSH host is never given to the guard or the move check (they read this computer's files).
 */
export function configStatus(s: McpServer, ctx: StatusCtx): McpConfigStatus {
  if (!ctx.switchOn) return { config: "switch_off" };
  if (!s.enabled) return { config: "disabled" };
  const h = s.remote ? ctx.host?.(s) : null;
  if (h) return { config: h };
  if (ctx.fileUnusable) return { config: "file_unusable" };
  if (ctx.configChanged) return { config: "config_changed" };
  const names = ctx.missing(s);
  if (names.length) return { config: "needs_value", params: { names } };
  if (approvalNeeded(s) && !isApproved(s)) return { config: "needs_approval" };
  const os = s.remote ? ctx.unsupported?.(s) : null;
  if (os) return { config: "remote_unsupported", params: { what: os } };
  const g = s.remote ? null : ctx.guard?.(s);
  if (g) return g;
  const what = s.remote ? null : ctx.moved?.(s);
  if (what) return { config: "command_moved", params: { what } };
  const inst = ctx.install?.(s);
  if (inst) return { config: inst };
  return { config: "ok" };
}
/** The refusal a run, test or install answers for a config state that is not ok. */
export function statusRefusal(st: McpConfigStatus): McpRefused | null {
  switch (st.config) {
    case "ok": return null;
    case "switch_off": return refuse("mcp_off", "MCP is turned off (Settings > Extensions)");
    case "disabled": return refuse("mcp_disabled", "this MCP server is turned off");
    case "ssh_off": return refuse("mcp_ssh_unavailable", "SSH is turned off (Settings > Extensions)", { reason: "ssh_off" });
    case "no_host": return refuse("mcp_no_host", "the SSH host of this MCP server is gone", undefined, 409);
    case "remote_unsupported": return refuse("mcp_remote_unsupported", "this MCP server cannot run on its SSH host's platform", st.params, 409);
    case "file_unusable": return refuse("mcp_file_unusable", "the MCP config file cannot be used; fix or remove it and restart");
    case "config_changed": return refuse("mcp_config_changed", "the MCP config files changed outside piayn; accept the change first");
    case "needs_value": return refuse("mcp_needs_value", "a secret value is missing", st.params);
    case "needs_approval": return refuse("mcp_needs_approval", "this MCP server needs approval first");
    case "unsafe_arg": return refuse("mcp_unsafe_arg", "an argument reaches piayn's own files", st.params);
    case "command_moved": return refuse("mcp_command_moved", "the command is not the approved file any more", st.params);
    case "needs_install": return refuse("mcp_not_installed", "this MCP server is not installed");
    case "pin_changed": return refuse("mcp_pin_changed", "the installed files changed");
  }
}
/** command_moved's check: the command's realpath now, against the approved one. */
export function commandMoved(s: McpServer): string | null {
  const l = s.stdio?.launch;
  if (!l || l.kind !== "command" || s.remote) return null; // (a host's path is not this computer's, wave 7.6)
  const now = realOr(l.command);
  return now && now === s.stdio!.resolved.command ? null : "command";
}

// ---- secrets (§2.5)

export type SecretRow = McpSecretsDoc["servers"][string];
/** The env, header and bearer values a server needs that are not stored ("url" for an http server without its URL). */
export function missingSecrets(s: McpServer, row: SecretRow | undefined): string[] {
  const out: string[] = [];
  for (const e of s.stdio?.env ?? []) if (e.secret && !row?.env?.[e.name]) out.push(e.name);
  if (s.http) {
    // T10 on every read: values stored for another origin (an accepted outside change) count as missing
    const bound = !!row && row.origin === s.http.origin;
    const urlOk = bound && !!row.url && (() => { try { return new URL(row.url!).origin === s.http!.origin; } catch { return false; } })();
    if (!urlOk) out.push("url");
    if (s.http.auth === "bearer" && !(bound && row.bearer)) out.push("bearer");
    for (const h of s.http.headers) if (!(bound && row.headers?.[h.name])) out.push(h.name);
  }
  return out;
}
/**
 * Forms a secret takes in text other than itself, each registered when it is at least MIN_SECRET_LENGTH long: JSON
 * string escaping, encodeURIComponent, a URI's password (as written and decoded), a Basic header's base64 and the
 * user:pass it decodes to, and the base64 of a user:pass value.
 */
export function derivedForms(v: string): string[] {
  const out = new Set<string>();
  out.add(JSON.stringify(v).slice(1, -1));
  out.add(encodeURIComponent(v));
  const uri = /^[a-z][a-z0-9+.-]{0,31}:\/\/[^\s/@:]*:([^\s@/]+)@/i.exec(v);
  if (uri) { out.add(uri[1]!); try { out.add(decodeURIComponent(uri[1]!)); } catch {} }
  const basic = /^Basic\s+([A-Za-z0-9+/=]+)$/i.exec(v);
  if (basic) { out.add(basic[1]!); try { out.add(Buffer.from(basic[1]!, "base64").toString("utf8")); } catch {} }
  if (/^[^\s:]+:[^\s]+$/.test(v) && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) out.add(Buffer.from(v, "utf8").toString("base64"));
  out.delete(v);
  return [...out].filter((x) => x.length >= MIN_SECRET_LENGTH);
}
/**
 * §2.5.1 (T17): a value that is a path, or a registered project's path, $HOME or $PIAYN_HOME or a part of one: masking
 * it would hide those paths everywhere and refuse every tool call naming them. Checked for a value, each derived form
 * and each URL part.
 */
export function protectedLike(v: string, paths: readonly string[]): boolean {
  return v.startsWith("/") || paths.some((p) => !!p && (p === v || p.includes(v)));
}
/**
 * Registers a stored secret and its derived forms for masking (a short value only leaves its label for the warning).
 * With `isProtected`, a value or form it flags is skipped (only its label is logged by the caller): the store's
 * registration of rows read from disk, which never went through applySecrets (an outside change).
 */
export function registerMcpSecret(value: string, label: string, isProtected?: (v: string) => boolean): string[] {
  const skipped: string[] = [];
  // a short value is never registered (registerSecret keeps its label only), so it masks nothing either way
  if (value.length >= MIN_SECRET_LENGTH && isProtected?.(value)) skipped.push(label); else registerSecret(value, label);
  if (value.length < MIN_SECRET_LENGTH) return skipped;
  for (const d of derivedForms(value)) {
    if (isProtected?.(d)) skipped.push(`${label} (derived)`); else registerSecret(d, `${label} (derived)`);
  }
  return skipped;
}
/**
 * A path segment that looks like a key (some services put one there): 16+ characters of letters, digits, "_" and "-";
 * or 16+ characters that also take ".", "~", "=", "+" and "%" (a JWT, base64, a percent-encoded key) with a digit.
 */
const TOKEN_SEGMENT = /^[A-Za-z0-9_-]{16,}$/;
const TOKEN_SEGMENT_WIDE = /^(?=.*\d)[A-Za-z0-9._~=+%-]{16,}$/;
/**
 * The parts of a server URL that carry a key on some services: the query's values and token-like path segments (each
 * registered on its own), and the whole URL when it has either. A plain endpoint (https://host/mcp) registers nothing,
 * so mentioning it in a tool call or an output is not refused or masked.
 */
export function urlSecrets(u: string): string[] {
  let x: URL;
  try { x = new URL(u); } catch { return []; }
  const parts = [...x.searchParams.values(), ...x.pathname.split("/").filter((seg) => TOKEN_SEGMENT.test(seg) || TOKEN_SEGMENT_WIDE.test(seg))];
  return parts.length ? [u, ...parts] : [];
}

// ---- validation (§2.4, §2.5)

export type SecretInput = string | null | undefined;
/** A create or edit request's secret changes: a string sets, null clears, absent keeps. */
export type SecretPatch = { env: Record<string, SecretInput>; headers: Record<string, SecretInput>; bearer?: SecretInput; url?: string };
export type ValidateCtx = {
  doc: McpDoc;
  secrets: McpSecretsDoc;
  /** The registered projects (id -> realpath): a project server's project must exist; secrets may not be their paths. */
  projects: ReadonlyMap<string, string>;
  /** $PIAYN_HOME (a secret may not be it or a part of it). */
  home: string;
  env: Record<string, string | undefined>;
  now: number;
  /**
   * (Stage 3.7j) The class classifyTarget (src/mcp/http.ts) found for this request's http.url: the routes resolve the
   * name and pass it; without it (tests, no URL) provisionalNet (a name: public).
   */
  net?: McpNet;
  /** (wave 7.6) The SSH hosts (id -> destination): scope host's hostId must name one. */
  hosts?: ReadonlyMap<string, { dest: string }>;
  /** (wave 7.6) The SSH remote projects (id -> host id and remote path): a project server of one runs on its host. */
  remoteProjects?: ReadonlyMap<string, { hostId: string; path: string }>;
  /**
   * (wave 7.6, D396) A remote stdio server's realpaths on its host for this request's launch (the routes ask the host:
   * its `which`); without it a remote command must be an absolute path and nothing is resolved (its hash then has none).
   */
  remoteResolved?: ResolvedPaths;
};

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);
const strArr = (x: unknown, field: string, max: number, code: "mcp_bad_args" | "bad_mcp" = "bad_mcp"): string[] => {
  if (x === undefined) return [];
  if (!Array.isArray(x) || x.some((a) => typeof a !== "string")) throw bad(field);
  if (x.length > max || x.some((a: string) => a.length > MCP_LIMITS.argChars || a.includes("\0"))) {
    throw code === "mcp_bad_args" ? refuse("mcp_bad_args", `at most ${max} arguments of at most ${MCP_LIMITS.argChars} characters, no NUL`, { max }) : bad(field);
  }
  return [...x];
};
const bool = (x: unknown, field: string, dflt: boolean) => {
  if (x === undefined) return dflt;
  if (typeof x !== "boolean") throw bad(field);
  return x;
};
/** A trimmed secret value: no NUL, CR or LF, not empty. */
function secretValue(v: unknown, field: string, maxBytes: number): string {
  if (typeof v !== "string") throw bad(field);
  const t = v.trim();
  if (!t || /[\0\r\n]/.test(t) || Buffer.byteLength(t) > maxBytes) throw bad(field, `${field}: a value of 1 to ${maxBytes} bytes without line breaks`);
  return t;
}
/** The paths a secret may not be or be a part of (T17): the registered projects, $HOME, $PIAYN_HOME. */
const protectedPaths = (ctx: ValidateCtx) => [...ctx.projects.values(), homedir(), ctx.home].filter(Boolean);
/** §2.5.1 (T17): a secret (or a form of it that gets registered) that is a path or a part of a protected one is refused. */
function notSecretLike(v: string, name: string, ctx: ValidateCtx) {
  const paths = protectedPaths(ctx);
  const forms = v.length >= MIN_SECRET_LENGTH ? [v, ...derivedForms(v)] : [v];
  if (forms.some((f) => protectedLike(f, paths))) throw refuse("mcp_secret_not_secret", `${name}: a path (or a part of one) cannot be a secret`, { name });
}
const hasPlaceholder = (s: string) => s.includes(MCP_PROJECT_PLACEHOLDER);
const argLooksSecret = (a: string) => maskAll(a) !== a;

/** Validates a launch spec as given in a request (not parsed from a line): every field of its kind. */
export function validateLaunch(x: unknown): LaunchSpec {
  if (!isObj(x) || !LAUNCH_KINDS.includes(x.kind)) throw bad("launch.kind");
  const args = strArr(x.args, "launch.args", MCP_LIMITS.args, "mcp_bad_args");
  const optBin = (b: unknown) => {
    if (b === undefined || b === null || b === "") return undefined;
    if (typeof b !== "string" || !BIN_NAME.test(b)) throw bad("launch.bin");
    return b;
  };
  switch (x.kind as LaunchSpec["kind"]) {
    case "npm": {
      if (typeof x.package !== "string" || !NPM_NAME.test(x.package)) throw refuse("mcp_unpinnable", "an npm package name (no git, URL, file or path spec)");
      if (typeof x.version !== "string" || !NPM_EXACT.test(x.version)) throw refuse("mcp_version_needed", "an exact package version is needed (no tag or range)");
      return { kind: "npm", package: x.package, version: x.version, ...(optBin(x.bin) ? { bin: x.bin } : {}), args };
    }
    case "pypi": {
      if (typeof x.package !== "string" || !PYPI_NAME.test(x.package)) throw refuse("mcp_unpinnable", "a PyPI package name (no git, URL or path spec)");
      if (typeof x.version !== "string" || !PEP440_EXACT.test(x.version)) throw refuse("mcp_version_needed", "an exact package version is needed (no range)");
      const w = strArr(x.with, "launch.with", 16);
      if (w.some((s) => !PYPI_WITH.test(s))) throw refuse("mcp_unpinnable", "--with takes package names, optionally ==version (no git, URL or path spec)");
      if (x.python !== undefined && x.python !== null && x.python !== "" && (typeof x.python !== "string" || !PYTHON_VERSION.test(x.python))) throw bad("launch.python");
      return { kind: "pypi", package: x.package, version: x.version, ...(optBin(x.bin) ? { bin: x.bin } : {}), with: w, ...(x.python ? { python: x.python } : {}), args };
    }
    case "docker": {
      if (typeof x.image !== "string" || !DOCKER_IMAGE.test(x.image)) throw bad("launch.image");
      if (typeof x.tag !== "string" || !DOCKER_TAG.test(x.tag)) throw bad("launch.tag");
      if (x.digest !== undefined && x.digest !== null && x.digest !== "" && (typeof x.digest !== "string" || !DOCKER_DIGEST.test(x.digest))) throw bad("launch.digest");
      const flags = strArr(x.flags, "launch.flags", MCP_LIMITS.args, "mcp_bad_args");
      checkDockerFlags(flags);
      return { kind: "docker", image: x.image, tag: x.tag, ...(x.digest ? { digest: x.digest } : {}), flags, args };
    }
    case "command": {
      if (typeof x.command !== "string" || !x.command || x.command.length > MCP_LIMITS.commandChars || x.command.includes("\0")) throw refuse("mcp_bad_command", "an absolute command path (or a name on the PATH)");
      return { kind: "command", command: x.command, args };
    }
  }
}
/** docker run flags that take a value (the next word, or after "="). */
export const DOCKER_VALUE_FLAGS: ReadonlySet<string> = new Set([
  "-e", "--env", "-v", "--volume", "--mount", "--env-file", "-p", "--publish", "--network", "--net", "-w", "--workdir", "-u", "--user",
  "--entrypoint", "-l", "--label", "--label-file", "--add-host", "--cap-add", "--cap-drop", "--device", "--dns", "--dns-search", "--dns-option",
  "--platform", "--pull", "-m", "--memory", "--memory-swap", "--cpus", "--cpu-shares", "-c", "--shm-size", "--tmpfs", "--ulimit",
  "--security-opt", "-h", "--hostname", "--ipc", "--pid", "--userns", "--uts", "--restart", "--runtime", "--gpus", "--group-add",
  "--log-driver", "--log-opt", "--stop-signal", "--stop-timeout", "--health-cmd", "--health-interval", "--health-retries",
  "--health-timeout", "--health-start-period", "--expose", "--link", "--volumes-from", "--cgroupns", "--cgroup-parent", "--isolation",
  "--mac-address", "--ip", "--ip6", "--network-alias", "--domainname", "--storage-opt", "--sysctl", "--attach", "-a", "--annotation",
]);
/** docker run flags without a value that piayn accepts. */
export const DOCKER_BOOL_FLAGS: ReadonlySet<string> = new Set(["-i", "--interactive", "-t", "--tty", "--rm", "--init", "--privileged", "--read-only", "-P", "--publish-all", "--no-healthcheck", "--oom-kill-disable", "-q", "--quiet", "--sig-proxy"]);
const DOCKER_ATTACHED = "docker run's --name and -d / --detach are piayn's (the server runs attached)";
/**
 * Saved docker run flags (§2.8, §3.7.2: argv is `docker run [flags] IMAGE args`), as the line parser leaves them: every
 * token is a known flag without a value, a cluster of those (-iP), `--flag=value`, or a known flag that takes a value
 * followed by its value (`-e` / `--env` by NAME only: the value is an env entry). Anything else, a bare word above all
 * (it would be the image docker runs instead of the pinned one) and `--`, is refused; so are --name and -d / --detach.
 */
export function checkDockerFlags(flags: readonly string[]): void {
  for (const f of flags) if (/^(--name(=|$)|-d$|--detach(=|$))/.test(f) || /^-[a-zA-Z]*d[a-zA-Z]*$/.test(f) && !f.startsWith("--")) throw refuse("mcp_bad_command", DOCKER_ATTACHED);
  const unknown = (f: string) => refuse("mcp_bad_command", `docker run flag ${f.slice(0, 64)} is not known: write it as --flag=value`);
  const envName = (v: string) => { if (!ENV_NAME.test(v)) throw refuse("mcp_bad_command", "docker run -e takes a variable name (its value is an env entry)"); };
  for (let i = 0; i < flags.length; i++) {
    const f = flags[i]!;
    const eq = f.indexOf("=");
    if (f.startsWith("--") && eq > 2) { if (f.slice(0, eq) === "--env") envName(f.slice(eq + 1)); continue; }
    if (DOCKER_BOOL_FLAGS.has(f)) continue;
    if (/^-[a-zA-Z]{2,}$/.test(f)) { if ([...f.slice(1)].every((c) => DOCKER_BOOL_FLAGS.has(`-${c}`))) continue; throw unknown(f); }
    if (DOCKER_VALUE_FLAGS.has(f)) {
      const v = flags[++i];
      if (v === undefined) throw refuse("mcp_bad_command", `docker run ${f} needs a value`);
      if (f === "-e" || f === "--env") envName(v);
      continue;
    }
    throw unknown(f);
  }
}

/** The plain or secret env entries of a request, checked (names, denylist, sizes, plain values that look secret). */
function envEntries(x: unknown, scope: McpServer["scope"]): { entries: EnvEntry[]; values: Record<string, SecretInput> } {
  if (x === undefined) return { entries: [], values: {} };
  if (!Array.isArray(x)) throw bad("env");
  if (x.length > MCP_LIMITS.env) throw refuse("mcp_bad_env", `at most ${MCP_LIMITS.env} env entries`, { max: MCP_LIMITS.env });
  const entries: EnvEntry[] = [];
  const values: Record<string, SecretInput> = {};
  const seen = new Set<string>();
  for (const e of x) {
    if (!isObj(e) || typeof e.name !== "string" || !ENV_NAME.test(e.name) || seen.has(e.name)) throw bad("env.name");
    seen.add(e.name);
    if (envReserved(e.name)) throw refuse("mcp_env_reserved", `${e.name}: piayn's own variables cannot be set`, { name: e.name });
    if (e.secret === true) {
      if (envMustBePlain(e.name)) throw refuse("mcp_env_must_be_plain", `${e.name} changes how the server runs: it must be a plain value`, { name: e.name });
      entries.push({ name: e.name, secret: true });
      if ("value" in e) values[e.name] = e.value === null ? null : secretValue(e.value, `env.${e.name}`, MCP_LIMITS.envValueBytes);
    } else if (e.secret === false || e.secret === undefined) {
      if (typeof e.value !== "string" || e.value.includes("\0") || Buffer.byteLength(e.value) > MCP_LIMITS.envValueBytes) {
        throw refuse("mcp_bad_env", `env ${e.name}: a plain value of at most ${MCP_LIMITS.envValueBytes} bytes`, { max: MCP_LIMITS.env });
      }
      if (maskSecrets(e.value).text !== e.value || maskAll(e.value) !== e.value) throw refuse("mcp_plain_looks_secret", `env ${e.name} looks like a secret: make it a secret entry`, { name: e.name });
      if (scope !== "project" && hasPlaceholder(e.value)) throw refuse("mcp_project_only", `${MCP_PROJECT_PLACEHOLDER} is for project servers only`);
      entries.push({ name: e.name, secret: false, value: e.value });
    } else throw bad("env.secret");
  }
  return { entries, values };
}
function passEnvOf(x: unknown): string[] {
  if (x === undefined) return [];
  if (!Array.isArray(x)) throw bad("passEnv");
  if (x.length > MCP_LIMITS.passEnv) throw refuse("mcp_bad_pass_env", `at most ${MCP_LIMITS.passEnv} names`, { name: "" });
  const out: string[] = [];
  for (const n of x) {
    if (typeof n !== "string" || !ENV_NAME.test(n)) throw bad("passEnv");
    if (passEnvDenied(n)) throw refuse("mcp_bad_pass_env", `${n} cannot be handed on by name (set it as the server's own env entry)`, { name: n });
    if (!out.includes(n)) out.push(n);
  }
  return out;
}
function limitsOf(x: unknown, base: McpLimitValues): McpLimitValues {
  if (x === undefined) return { ...base };
  if (!isObj(x)) throw bad("limits");
  const out = { ...base };
  for (const k of Object.keys(MCP_LIMIT_RANGES) as (keyof McpLimitValues)[]) {
    if (x[k] === undefined) continue;
    const { min, max } = MCP_LIMIT_RANGES[k];
    if (!Number.isInteger(x[k]) || x[k] < min || x[k] > max) throw refuse("mcp_bad_limits", `${k}: a whole number from ${min} to ${max}`, { field: k, min, max });
    out[k] = x[k];
  }
  return out;
}
function toolsOf(x: unknown, base: McpServer["tools"]): McpServer["tools"] {
  if (x === undefined) return { exposure: base.exposure, disabled: [...base.disabled], readOnly: [...base.readOnly] };
  if (!isObj(x)) throw bad("tools");
  const list = (v: unknown, prev: string[]) => {
    if (v === undefined) return [...prev];
    if (!Array.isArray(v) || v.length > MCP_LIMITS.toolFilters || v.some((t) => typeof t !== "string" || !MCP_TOOL_PATTERN.test(t))) {
      throw refuse("mcp_bad_tools", `at most ${MCP_LIMITS.toolFilters} tool names (letters, digits, _ . -; a trailing * for a prefix)`, { max: MCP_LIMITS.toolFilters });
    }
    return [...new Set(v as string[])];
  };
  const exposure = x.exposure === undefined ? base.exposure : x.exposure;
  if (!["auto", "inline", "deferred"].includes(exposure)) throw bad("tools.exposure");
  return { exposure, disabled: list(x.disabled, base.disabled), readOnly: list(x.readOnly, base.readOnly) };
}

/** checkMcpUrl (§4.2) as far as a save needs it: http(s), length, no userinfo or fragment, a port, a host. */
export function checkUrl(raw: unknown): URL {
  if (typeof raw !== "string" || !raw || raw.length > MCP_LIMITS.originChars || /[\s\0]/.test(raw)) throw refuse("mcp_bad_url", "an http:// or https:// URL");
  let u: URL;
  try { u = new URL(raw); } catch { throw refuse("mcp_bad_url", "an http:// or https:// URL"); }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw refuse("mcp_url_scheme", "only http:// and https:// URLs");
  if (u.username || u.password) throw refuse("mcp_url_userinfo", "no user or password in the URL: send it as a header");
  if (raw.includes("#")) throw refuse("mcp_bad_url", "no #fragment in the URL");
  const host = u.hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (!host || (!isIP(host) && !/^[A-Za-z0-9.-]{1,253}$/.test(host))) throw refuse("mcp_bad_url", "the URL's host is not a name or an IP address");
  return u;
}
/**
 * The address class of an URL's host as far as it shows without resolving: "localhost" (and *.localhost) loopback, an
 * IP literal its addresses.ts addressClass (public exactly when isDeniedAddress does not deny it; this box's own addresses
 * loopback; "never": 400 mcp_address_denied), any other name public. The routes pass classifyTarget's class instead
 * (Stage 3.7j, ValidateCtx.net: every resolved address of the name), so this answer for a name is the in-process one.
 */
export function provisionalNet(hostname: string): McpNet {
  const h = hostname.replace(/^\[|\]$/g, "").replace(/\.$/, "").toLowerCase();
  if (h === "localhost" || h.endsWith(".localhost")) return "loopback";
  if (!isIP(h)) return "public";
  refreshOwnAddresses(); // an interface that came up since: its address is this box's own (loopback)
  const c = addressClass(h);
  if (c === "never") throw refuse("mcp_address_denied", "this address is never allowed (link-local, multicast, reserved, IPv4-mapped, ...)", undefined, 400);
  return c;
}

export type BuildResult = { server: McpServer; patch: SecretPatch; changed: string[] };

/**
 * A create request -> a new server (disabled, unapproved) and its secret patch; an edit request -> the edited server
 * (immutable fields refused if they differ). Everything is checked here (every 400 code of §2.11's config group, the
 * 404 of an unknown project, 409 name taken); the secret values are checked against the stored ones by checkSecrets.
 */
export function buildServer(input: unknown, ctx: ValidateCtx, existing?: McpServer): BuildResult {
  if (!isObj(input)) throw bad("body");
  const x = input;
  const changed = new Set<string>();
  if (existing) {
    for (const f of ["scope", "projectId", "transport", "id"] as const) {
      if ((x[f] ?? undefined) !== undefined && x[f] !== (existing as any)[f]) throw refuse("mcp_immutable", `${f} cannot be changed`, { field: f });
    }
  }
  // (wave 7.6) hostId: a scope host server's, given at the create only (immutable as scope; `remote` never comes from a request)
  if (existing && x.hostId !== undefined && x.hostId !== null && x.hostId !== existing.remote?.hostId) throw refuse("mcp_immutable", "hostId cannot be changed", { field: "hostId" });
  if (x.remote !== undefined) throw refuse("mcp_immutable", "remote is set by piayn", { field: "remote" });
  const scope: McpServer["scope"] = existing?.scope ?? x.scope;
  if (scope !== "global" && scope !== "host" && scope !== "project") throw bad("scope");
  const transport: McpServer["transport"] = existing?.transport ?? x.transport;
  if (transport !== "stdio" && transport !== "http") throw bad("transport");
  let projectId: string | undefined = existing?.projectId;
  let remote = existing?.remote ? { ...existing.remote } : undefined;
  if (!existing) {
    if (scope === "project") {
      const r = typeof x.projectId === "string" ? ctx.remoteProjects?.get(x.projectId) : undefined;
      if (typeof x.projectId !== "string" || (!ctx.projects.has(x.projectId) && !r)) throw refuse("mcp_no_project", "no such project");
      projectId = x.projectId;
      if (r) {
        const h = ctx.hosts?.get(r.hostId);
        if (!h) throw refuse("mcp_no_host", "the project's SSH host is gone");
        remote = { hostId: r.hostId, dest: h.dest };
      }
    } else if (x.projectId !== undefined && x.projectId !== null) throw refuse("mcp_project_only", "a global server has no project");
    if (scope === "host") {
      const h = typeof x.hostId === "string" ? ctx.hosts?.get(x.hostId) : undefined;
      if (!h) throw refuse("mcp_no_host", "no such SSH host");
      remote = { hostId: x.hostId, dest: h.dest };
    } else if (x.hostId !== undefined && x.hostId !== null) throw bad("hostId", "only a host server names a host");
  }
  const name = x.name === undefined && existing ? existing.name : x.name;
  if (typeof name !== "string" || !MCP_NAME.test(name) || name.length > MCP_NAME_MAX) throw refuse("mcp_bad_name", `a name of 1-${MCP_NAME_MAX} lowercase letters and digits, words joined by single "-"`, { max: MCP_NAME_MAX });
  if (existing && name !== existing.name) changed.add("name");
  // one name per scope key: this computer's global servers / one host's / one project's
  const taken = ctx.doc.servers.some((s) => s.id !== existing?.id && s.scope === scope && s.name === name && (scope === "global" || (scope === "host" ? s.remote?.hostId === remote?.hostId : s.projectId === projectId)));
  if (taken) throw refuse("mcp_name_taken", "another server here has this name");

  const patch: SecretPatch = { env: {}, headers: {} };
  const server: McpServer = {
    id: existing?.id ?? newMcpId(ctx.doc),
    name, scope, ...(projectId ? { projectId } : {}), ...(remote ? { remote } : {}), transport,
    enabled: existing?.enabled ?? false,
    install: { seq: existing?.install.seq ?? 0 },
    limits: { ...MCP_LIMIT_DEFAULTS },
    tools: { exposure: "auto", disabled: [], readOnly: [] },
    unattended: false, instructions: transport === "stdio", maskPatterns: true,
    ...(existing?.approval ? { approval: { ...existing.approval } } : {}),
    createdAt: existing?.createdAt ?? ctx.now, updatedAt: ctx.now, rev: (existing?.rev ?? 0) + 1,
  };

  if (transport === "stdio") {
    if (x.http !== undefined) throw refuse("mcp_immutable", "a stdio server has no http part", { field: "http" });
    const prev = existing?.stdio;
    const st = x.stdio === undefined ? {} : x.stdio;
    if (!isObj(st)) throw bad("stdio");
    if (!prev && st.launch === undefined) throw bad("stdio.launch", "a create needs stdio.launch");
    const launch = st.launch === undefined ? prev!.launch : validateLaunch(st.launch);
    // (wave 7.6, D400: no docker kind on an SSH host) — (Stage 7.7e, D407) a docker image runs there as here: installed by
    // the host's docker (pull, the repo digest pinned), its CLI resolved there (ctx.remoteResolved.docker)
    let launchNow = launch;
    if (remote) {
      // a host's command: its realpath on the host (the routes' `which`), else as given when absolute (never this
      // computer's PATH or files)
      if (launch.kind === "command" && st.launch !== undefined) {
        const abs = ctx.remoteResolved?.command ?? (launch.command.startsWith("/") ? launch.command : undefined);
        if (!abs) throw refuse("mcp_bad_command", `${launch.command}: give the absolute path on the SSH host`);
        launchNow = { ...launch, command: abs };
      }
    } else if (launch.kind === "command" && !isAbsolute(launch.command)) {
      const abs = whichCommand(launch.command, { env: ctx.env, projectPaths: [...ctx.projects.values()] });
      if (!abs) throw refuse("mcp_bad_command", `${launch.command} is not on the server's PATH: give the absolute path`);
      launchNow = { ...launch, command: abs };
    }
    if (!remote && launchNow.kind === "command" && !executable(launchNow.command)) throw refuse("mcp_bad_command", "the command is not an executable file");
    const { entries, values } = st.env === undefined ? { entries: prev ? prev.env.map((e) => ({ ...e })) : [], values: {} } : envEntries(st.env, scope);
    // (Stage 3.7j) docker's own variables come from piayn's environment only (mcpEnv): a docker server's entry is refused
    // when the request sets the env or the launch (an entry a server saved before 3.7j keeps: mcpEnv drops it, and an
    // unrelated edit such as the unattended switch still saves)
    const fixed = launchNow.kind === "docker" && (st.env !== undefined || st.launch !== undefined) ? entries.find((e) => dockerFixedEnv(e.name)) : undefined;
    if (fixed) throw bad(`env.${fixed.name}`, `${fixed.name} of a docker server is piayn's own (from the server's environment)`);
    patch.env = values;
    // secret entries whose value is neither given nor stored keep "needs_value"; a renamed entry is a new one
    const passEnv = st.passEnv === undefined ? [...(prev?.passEnv ?? [])] : passEnvOf(st.passEnv);
    const cwd = st.cwd === undefined ? prev?.cwd ?? "neutral" : st.cwd;
    if (cwd !== "neutral" && cwd !== "project") throw bad("stdio.cwd");
    if (cwd === "project" && scope !== "project") throw refuse("mcp_project_only", "cwd \"project\" is for project servers only");
    const opt = (k: "allowInstallScripts" | "allowBuild" | "allowRepoHooks" | "reachesHome") => bool(st[k], `stdio.${k}`, prev?.[k] ?? false);
    // (wave 7.6) a remote server's realpaths are its host's (the routes' `which`, ctx.remoteResolved), never this computer's
    const resolved = st.launch === undefined && prev ? { ...prev.resolved }
      : remote ? { ...(ctx.remoteResolved ?? {}), ...(launchNow.kind === "command" ? { command: launchNow.command } : {}) }
      : resolvedFor(launchNow, { env: ctx.env, runtimes: ctx.doc.runtimes, projectPaths: [...ctx.projects.values()] });
    // (wave 7.6) a remote server's arguments never reach $PIAYN_HOME (it is on this computer): reachesHome stays false
    const reachesHome = remote ? false : opt("reachesHome");
    server.stdio = {
      launch: launchNow, env: entries, passEnv, cwd,
      allowInstallScripts: opt("allowInstallScripts"), allowBuild: opt("allowBuild"), allowRepoHooks: opt("allowRepoHooks"), reachesHome,
      resolved,
    };
    const tokens = launchTokens(launchNow);
    if (scope !== "project" && tokens.some(hasPlaceholder)) throw refuse("mcp_project_only", `${MCP_PROJECT_PLACEHOLDER} is for project servers only`);
    if (prev && canonicalJson(prev.launch) !== canonicalJson(launchNow)) changed.add("launch");
    if (prev && canonicalJson({ e: prev.env, p: prev.passEnv, c: prev.cwd }) !== canonicalJson({ e: entries, p: passEnv, c: cwd })) changed.add("launch");
  } else {
    if (x.stdio !== undefined) throw refuse("mcp_immutable", "an http server has no stdio part", { field: "stdio" });
    const prev = existing?.http;
    const h = x.http === undefined ? {} : x.http;
    if (!isObj(h)) throw bad("http");
    if (!prev && h.url === undefined) throw refuse("mcp_bad_url", "a create needs http.url");
    let origin = prev?.origin ?? "", net: McpNet = prev?.net ?? "public";
    if (h.url !== undefined) {
      const u = checkUrl(h.url);
      origin = u.origin;
      net = ctx.net ?? provisionalNet(u.hostname);
      if (net === "public" && u.protocol !== "https:") throw refuse("mcp_url_scheme", "a public address needs https://");
      patch.url = u.href;
    }
    const auth = h.auth === undefined ? prev?.auth ?? "none" : h.auth;
    if (auth !== "none" && auth !== "bearer") throw bad("http.auth");
    if (h.bearer !== undefined) {
      if (auth !== "bearer") throw bad("http.bearer", "a bearer token needs auth \"bearer\"");
      patch.bearer = h.bearer === null ? null : headerValue(h.bearer, "bearer");
    }
    let headers = prev ? prev.headers.map((n) => ({ ...n })) : [];
    if (h.headers !== undefined) {
      if (!Array.isArray(h.headers)) throw bad("http.headers");
      if (h.headers.length > MCP_LIMITS.headers) throw refuse("mcp_bad_header", `at most ${MCP_LIMITS.headers} headers`, { name: "" });
      headers = [];
      for (const e of h.headers) {
        if (!isObj(e) || typeof e.name !== "string" || !HEADER_NAME.test(e.name) || e.name.length > MCP_LIMITS.headerNameChars) throw refuse("mcp_bad_header", "a header name is an HTTP token", { name: typeof e?.name === "string" ? e.name.slice(0, 64) : "" });
        if (HEADER_RESERVED.test(e.name) || (auth === "bearer" && /^authorization$/i.test(e.name))) throw refuse("mcp_header_reserved", `${e.name} is set by piayn`, { name: e.name });
        if (headers.some((o) => o.name.toLowerCase() === e.name.toLowerCase())) throw refuse("mcp_bad_header", `${e.name} given twice`, { name: e.name });
        headers.push({ name: e.name });
        if ("value" in e) patch.headers[e.name] = e.value === null ? null : headerValue(e.value, e.name);
      }
    }
    // (Stage 3.7r) an edit that turns bearer on keeps no Authorization header of before (the edit form switches auth)
    const authHeader = auth === "bearer" ? headers.find((e) => /^authorization$/i.test(e.name)) : undefined;
    if (authHeader) throw refuse("mcp_header_reserved", `${authHeader.name} is set by piayn`, { name: authHeader.name });
    server.http = { origin, net, auth, headers, legacySse: false };
    if (prev && (prev.origin !== origin || prev.net !== net)) changed.add("launch");
  }
  server.limits = limitsOf(x.limits, existing?.limits ?? (transport === "stdio" && server.stdio?.launch.kind === "docker" ? { ...MCP_LIMIT_DEFAULTS, startSec: MCP_DOCKER_START_SEC } : MCP_LIMIT_DEFAULTS));
  server.tools = toolsOf(x.tools, existing?.tools ?? server.tools);
  server.unattended = bool(x.unattended, "unattended", existing?.unattended ?? false);
  server.instructions = bool(x.instructions, "instructions", existing?.instructions ?? transport === "stdio");
  server.maskPatterns = bool(x.maskPatterns, "maskPatterns", existing?.maskPatterns ?? true);
  if (server.unattended && server.stdio?.reachesHome) throw refuse("bad_mcp", "a server that reaches piayn's own files never runs unattended", { field: "unattended" });
  if (existing && (x.limits !== undefined || x.tools !== undefined || x.unattended !== undefined || x.instructions !== undefined || x.maskPatterns !== undefined)) changed.add("filters");
  if (Object.keys(patch.env).length || Object.keys(patch.headers).length || patch.bearer !== undefined) changed.add("secrets");
  return { server, patch, changed: [...changed] };
}
function headerValue(v: unknown, name: string): string {
  if (typeof v !== "string") throw refuse("mcp_bad_header", `${name}: a value`, { name });
  const t = v.trim();
  if (!t || Buffer.byteLength(t, "latin1") > MCP_LIMITS.headerValueBytes || !HEADER_VALUE_OK.test(t) || [...t].some((c) => c.charCodeAt(0) > 0xff)) {
    throw refuse("mcp_bad_header", `${name}: 1 to ${MCP_LIMITS.headerValueBytes} characters, no control characters, Latin-1 only`, { name });
  }
  return t;
}
/** Every token of a launch that ends up in argv (docker flags first, then args; pypi --with specs). */
export function launchTokens(l: LaunchSpec): string[] {
  if (l.kind === "docker") return [...l.flags, ...l.args];
  if (l.kind === "pypi") return [...l.args, ...l.with];
  return [...l.args];
}
/** A fresh id not in the doc. */
export function newMcpId(doc: Pick<McpDoc, "servers">): string {
  const a = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    const id = `m${[...randomBytes(10)].map((x) => a[x % 36]).join("")}`;
    if (!doc.servers.some((s) => s.id === id)) return id;
  }
}

/**
 * The server's secrets after a patch, checked (§2.5): masking DoS values, sizes, counts, the origin binding (T10: values
 * bound to an old origin must be sent again when the origin changes), and no argument holding a secret (T2: argv is
 * readable by every process; checked against the patterns and every value of this server).
 */
export function applySecrets(server: McpServer, patch: SecretPatch, ctx: ValidateCtx, prevRow: SecretRow | undefined, prev?: McpServer): SecretRow {
  const row: SecretRow = {};
  const env: Record<string, string> = {};
  for (const e of server.stdio?.env ?? []) {
    if (!e.secret) continue;
    const given = patch.env[e.name];
    const keep = prev?.stdio?.env.some((o) => o.secret && o.name === e.name) ? prevRow?.env?.[e.name] : undefined;
    const v = given === undefined ? keep : given;
    if (v) { notSecretLike(v, e.name, ctx); env[e.name] = v; }
  }
  for (const n of Object.keys(patch.env)) if (!server.stdio?.env.some((e) => e.secret && e.name === n)) throw bad(`env.${n}`, `env ${n}: a value for an entry that is not a secret entry`);
  if (Object.keys(env).length) row.env = env;
  if (server.http) {
    const originChanged = !!prev?.http && prev.http.origin !== server.http.origin;
    const url = patch.url ?? prevRow?.url;
    if (url) {
      const paths = protectedPaths(ctx);
      // only the parts long enough to be registered (a short query value masks nothing)
      if (urlSecrets(url).some((p) => p.length >= MIN_SECRET_LENGTH && [p, ...derivedForms(p)].some((d) => protectedLike(d, paths)))) {
        throw refuse("mcp_secret_not_secret", "url: a path (or a part of one) cannot be in the URL's query or a key-like path segment", { name: "url" });
      }
      row.url = url;
    }
    row.origin = server.http.origin;
    const need: string[] = [];
    if (server.http.auth === "bearer") {
      const b = patch.bearer === undefined ? (originChanged ? undefined : prevRow?.bearer) : patch.bearer;
      if (patch.bearer === undefined && originChanged && prevRow?.bearer) need.push("bearer");
      if (b) { notSecretLike(b, "bearer", ctx); row.bearer = b; }
    }
    const headers: Record<string, string> = {};
    for (const h of server.http.headers) {
      const given = patch.headers[h.name];
      const stored = prevRow?.headers?.[h.name];
      if (given === undefined && originChanged && stored) need.push(h.name);
      const v = given === undefined ? (originChanged ? undefined : stored) : given;
      if (v) { notSecretLike(v, h.name, ctx); headers[h.name] = v; }
    }
    for (const n of Object.keys(patch.headers)) if (!server.http.headers.some((h) => h.name === n)) throw refuse("mcp_bad_header", `${n}: not one of the server's headers`, { name: n });
    if (need.length) throw refuse("mcp_secret_required", "the address changed: send these values again", { names: need });
    if (Object.keys(headers).length) row.headers = headers;
  }
  const values = [...Object.values(row.env ?? {}), ...Object.values(row.headers ?? {}), ...(row.bearer ? [row.bearer] : [])];
  if (values.length > MCP_LIMITS.secretsPerServer) throw refuse("mcp_bad_env", `at most ${MCP_LIMITS.secretsPerServer} secret values per server`, { max: MCP_LIMITS.secretsPerServer });
  const others = Object.entries(ctx.secrets.servers).filter(([id]) => id !== server.id).reduce((n, [, r]) => n + Object.keys(r.env ?? {}).length + Object.keys(r.headers ?? {}).length + (r.bearer ? 1 : 0), 0);
  if (others + values.length > MCP_LIMITS.secretsTotal) throw refuse("mcp_too_many", `at most ${MCP_LIMITS.secretsTotal} secret values in all`, { max: MCP_LIMITS.secretsTotal });
  if (server.stdio) {
    const tokens = launchTokens(server.stdio.launch);
    tokens.forEach((t, index) => {
      if (argLooksSecret(t) || values.some((v) => v.length >= 4 && t.includes(v))) throw refuse("mcp_secret_in_args", "an argument holds a secret: move it to a secret env entry", { index });
    });
    for (const e of server.stdio.env) {
      if (!e.secret && values.some((v) => v.length >= 4 && e.value.includes(v))) throw refuse("mcp_plain_looks_secret", `env ${e.name} holds a secret value`, { name: e.name });
    }
  }
  return row;
}

// ---- warnings (§2.9 McpView.warnings): the config's own; host.ts warningsOf adds agent_writable_file (Stage 3.7c, 3.7p)

/** The warnings the server's config alone gives (docker flags, cleartext, a global stdio server); host.ts warningsOf adds the project ones. */
export function configWarnings(s: McpServer): McpWarning[] {
  const out = new Set<McpWarning>();
  const l = s.stdio?.launch;
  if (l?.kind === "docker") {
    const f = l.flags;
    for (let i = 0; i < f.length; i++) {
      const t = f[i]!, next = f[i + 1] ?? "";
      // (Stage 7.7e, the review: every value Go's ParseBool reads as true)
      if (/^--privileged(=(1|t|true))?$/i.test(t)) out.add("docker_privileged");
      // (Stage 7.7e: a Windows host's paths too — a drive's, a UNC one — and its engine's pipe, a docker server of an SSH host;
      // the review: a relative source (docker resolves it against its folder), the project's folder, a volume on a device)
      const hostPath = (p: string) => p.startsWith("/") || /^[A-Za-z]:[\\/]/.test(p) || /^\\\\/.test(p) || /^\.\.?([\\/:]|$)/.test(p) || p.startsWith(MCP_PROJECT_PLACEHOLDER);
      const mountSrc = /(type=bind|source=(\/|[A-Za-z]:|\\\\|\.|\$\{project\})|src=(\/|[A-Za-z]:|\\\\|\.|\$\{project\})|volume-opt=device=)/;
      if (/^(-v|--volume)$/.test(t) && hostPath(next) || /^(-v|--volume)=/.test(t) && hostPath(t.slice(t.indexOf("=") + 1)) || /^--mount(=|$)/.test(t) && mountSrc.test(t + next)) out.add("docker_host_mount");
      if (/docker\.sock|docker_engine/i.test(t)) out.add("docker_socket");
      if (/^(--network|--net)(=host)?$/.test(t) && (t.endsWith("=host") || next === "host")) out.add("docker_host_net");
    }
  }
  if (s.http && s.http.net === "private" && s.http.origin.startsWith("http:")) out.add("cleartext");
  if (s.transport === "stdio" && s.scope === "global") out.add("shared_global");
  if (s.transport === "stdio" && s.scope === "host") out.add("shared_host");
  return [...out];
}

// ---- the store (§2.3)

const EMPTY_DOC = (): McpDoc => ({ version: 1, servers: [], projects: {}, runtimes: {} });
const EMPTY_SECRETS = (): McpSecretsDoc => ({ version: 1, servers: {} });
const NONE = "none";
const fileSha = (p: string) => { try { return sha256hex(readFileSync(p)); } catch { return NONE; } };
const clone = <T>(x: T): T => structuredClone(x);

export type StoreOptions = {
  data: string; log: (l: string) => void; now?: () => number;
  /** The registered projects' paths and $PIAYN_HOME ($HOME is added here): stored values that are or are part of one are never registered for masking (T17). */
  protectedPaths?: () => readonly string[];
};
export type FileProblem = "unreadable" | "newer";

/** One server row's shape check (an entry that fails is dropped on load: `dropped N` in the log). */
function serverOk(s: any): s is McpServer {
  try {
    if (!isObj(s) || typeof s.id !== "string" || !MCP_ID.test(s.id) || typeof s.name !== "string" || !MCP_NAME.test(s.name) || s.name.length > MCP_NAME_MAX) return false;
    if ((s.scope !== "global" && s.scope !== "host" && s.scope !== "project") || (s.scope === "project") !== (typeof s.projectId === "string" && PROJECT_ID_SHAPE.test(s.projectId))) return false;
    // (wave 7.6) remote: a host server's always, a remote project server's, never a global one's
    if (s.remote !== undefined && (!isObj(s.remote) || typeof s.remote.hostId !== "string" || !SSH_HOST_ID.test(s.remote.hostId) || !destOk(s.remote.dest) || Object.keys(s.remote).length !== 2)) return false;
    if ((s.scope === "host") !== (s.remote !== undefined) && s.scope !== "project") return false;
    if (typeof s.enabled !== "boolean" || !isObj(s.install) || !Number.isInteger(s.install.seq) || !isObj(s.limits) || !isObj(s.tools)) return false;
    if (typeof s.rev !== "number" || typeof s.createdAt !== "number" || typeof s.updatedAt !== "number") return false;
    if (s.approval !== undefined && (!isObj(s.approval) || typeof s.approval.hash !== "string" || typeof s.approval.at !== "number")) return false;
    if (s.transport === "stdio") {
      if (!isObj(s.stdio) || s.http !== undefined) return false;
      validateLaunch(s.stdio.launch);
      if (s.remote && s.stdio.reachesHome !== false) return false; // (wave 7.6; Stage 7.7e, D407: a docker one is taken now)
      if (!Array.isArray(s.stdio.env) || !Array.isArray(s.stdio.passEnv) || !isObj(s.stdio.resolved)) return false;
      if (s.stdio.env.some((e: any) => !isObj(e) || typeof e.name !== "string" || !ENV_NAME.test(e.name) || (e.secret !== true && (e.secret !== false || typeof e.value !== "string")))) return false;
      for (const k of ["allowInstallScripts", "allowBuild", "allowRepoHooks", "reachesHome"]) if (typeof s.stdio[k] !== "boolean") return false;
      if (s.stdio.cwd !== "neutral" && s.stdio.cwd !== "project") return false;
    } else if (s.transport === "http") {
      if (!isObj(s.http) || s.stdio !== undefined || typeof s.http.origin !== "string" || !["public", "loopback", "tailnet", "private"].includes(s.http.net)) return false;
      if (!["none", "bearer"].includes(s.http.auth) || !Array.isArray(s.http.headers)) return false;
    } else return false;
    return true;
  } catch { return false; }
}

/**
 * data/mcp.json + data/mcp-secrets.json + data/mcp-state.json. Reads fail closed: no file = no server; a file that is
 * not JSON, not version 1 or not the right shape is logged, nothing runs and every write is refused (409
 * mcp_file_unusable) until it is fixed or removed and the server restarted; one bad entry is dropped (logged) and the
 * original mcp.json is copied once to mcp.json.bak-<ts> before the first write (one kept; the secrets file is never
 * copied). Every write is atomic and 600, and records both files' sha256 (mcp-state.json and memory) so a change from
 * outside is seen (configChanged, checked on the data folder's watch and before every run, test, install and read).
 * The write methods are for src/features/mcp.ts only.
 */
export class McpStore {
  private d: McpDoc = EMPTY_DOC();
  private sec: McpSecretsDoc = EMPTY_SECRETS();
  problem: FileProblem | null = null;
  configChanged: { at: number } | null = null;
  /** The shas the server wrote or accepted (persisted in mcp-state.json). */
  private expected = { mcpSha: NONE, secretsSha: NONE };
  /** The shas last seen on disk (or written while a change waits for its ack). */
  private lastDisk = { mcpSha: NONE, secretsSha: NONE };
  private dropped = false;
  private revN = 1;
  readonly boot = crypto.randomUUID();
  private listeners = new Set<(config: boolean) => void>();
  private watcher?: { close: () => void };
  private watchTimer?: ReturnType<typeof setTimeout>;
  readonly files: { mcp: string; secrets: string; state: string };
  constructor(private o: StoreOptions) {
    this.files = { mcp: join(o.data, "mcp.json"), secrets: join(o.data, "mcp-secrets.json"), state: join(o.data, "mcp-state.json") };
  }
  private now() { return this.o.now?.() ?? Date.now(); }
  /** The config's revision in this process (+1 on every change, the server's own or one seen on disk). */
  rev(): number { return this.revN; }
  /** Calls fn(config) after every change (config: true when the config itself changed). */
  onChange(fn: (config: boolean) => void): () => void { this.listeners.add(fn); return () => this.listeners.delete(fn); }
  private changedNow(config = true) {
    this.revN++;
    for (const f of this.listeners) { try { f(config); } catch {} }
  }

  /** Reads the three files (boot). */
  load(): void {
    this.readFiles();
    let state: any;
    try { state = JSON.parse(readFileSync(this.files.state, "utf8")); } catch { state = undefined; }
    const ok = isObj(state) && typeof state.mcpSha === "string" && typeof state.secretsSha === "string";
    this.expected = ok ? { mcpSha: state.mcpSha, secretsSha: state.secretsSha } : { mcpSha: NONE, secretsSha: NONE };
    this.lastDisk = { mcpSha: fileSha(this.files.mcp), secretsSha: fileSha(this.files.secrets) };
    if (this.lastDisk.mcpSha !== this.expected.mcpSha || this.lastDisk.secretsSha !== this.expected.secretsSha) {
      this.configChanged = { at: this.now() };
      this.o.log(`mcp: the MCP config files changed outside piayn (or have no record); nothing runs until the change is accepted in Settings > MCP`);
    }
  }
  private readFiles(): void {
    this.problem = null;
    this.dropped = false;
    this.d = EMPTY_DOC();
    this.sec = EMPTY_SECRETS();
    const read = (file: string, what: string, secret = false): any => {
      if (!existsSync(file)) return undefined;
      let raw: any;
      try { raw = JSON.parse(readFileSync(file, "utf8")); } catch (e: any) {
        this.problem ??= "unreadable";
        // the secrets file's parser message can repeat an unquoted value: none is logged for it
        const why = secret ? "not valid JSON" : errLine(e);
        this.o.log(`mcp: ${file} cannot be used (${why}); no MCP server runs and nothing is written until it is fixed or removed`);
        return null;
      }
      if (isObj(raw) && typeof raw.version === "number" && raw.version > MCP_DOC_VERSION) {
        this.problem = "newer";
        this.o.log(`mcp: ${file} is from a newer piayn (version ${raw.version}); nothing is written over it`);
        return null;
      }
      if (!isObj(raw) || raw.version !== MCP_DOC_VERSION) {
        this.problem ??= "unreadable";
        this.o.log(`mcp: ${file} has an unknown format (${what}); no MCP server runs and nothing is written until it is fixed or removed`);
        return null;
      }
      return raw;
    };
    const m = read(this.files.mcp, "mcp.json");
    const s = read(this.files.secrets, "mcp-secrets.json", true);
    if (m) {
      if (!Array.isArray(m.servers) || !isObj(m.projects ?? {}) || !isObj(m.runtimes ?? {})) {
        this.problem ??= "unreadable";
        this.o.log(`mcp: ${this.files.mcp} has an unknown format; no MCP server runs and nothing is written until it is fixed or removed`);
      } else {
        const servers = m.servers.filter(serverOk) as McpServer[];
        const ids = new Set<string>();
        const unique = servers.filter((x) => !ids.has(x.id) && ids.add(x.id));
        const drop = m.servers.length - unique.length;
        if (drop) { this.dropped = true; this.o.log(`mcp: ${this.files.mcp}: dropped ${drop} entr${drop === 1 ? "y" : "ies"} that cannot be used`); }
        const projects: McpDoc["projects"] = {};
        for (const [pid, p] of Object.entries(m.projects ?? {})) {
          if (PROJECT_ID_SHAPE.test(pid) && isObj(p) && Array.isArray((p as any).disabledGlobals)) projects[pid] = { disabledGlobals: (p as any).disabledGlobals.filter((x: unknown) => typeof x === "string" && MCP_ID.test(x)) };
        }
        const runtimes: McpDoc["runtimes"] = {};
        for (const k of ["node", "uv", "docker"] as const) if (typeof m.runtimes?.[k] === "string" && isAbsolute(m.runtimes[k])) runtimes[k] = m.runtimes[k];
        this.d = { version: 1, servers: unique, projects, runtimes };
      }
    }
    if (s) {
      if (!isObj(s.servers)) {
        this.problem ??= "unreadable";
        this.o.log(`mcp: ${this.files.secrets} has an unknown format; no MCP server runs and nothing is written until it is fixed or removed`);
      } else {
        for (const [id, r] of Object.entries(s.servers)) {
          if (!MCP_ID.test(id) || !isObj(r)) continue;
          const row: SecretRow = {};
          const strMap = (x: unknown) => isObj(x) ? Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v === "string" && v)) as Record<string, string> : undefined;
          const env = strMap(r.env), headers = strMap(r.headers);
          if (env && Object.keys(env).length) row.env = env;
          if (headers && Object.keys(headers).length) row.headers = headers;
          for (const k of ["bearer", "url", "origin"] as const) if (typeof r[k] === "string" && r[k]) row[k] = r[k];
          this.sec.servers[id] = row;
        }
      }
    }
    if (this.problem) { this.d = EMPTY_DOC(); this.sec = EMPTY_SECRETS(); }
    this.registerAll();
  }
  private registerAll(): void {
    for (const [id, r] of Object.entries(this.sec.servers)) this.registerRow(id, r);
  }
  /** Registers a row's values for masking, skipping any value or form that is a protected path or a part of one (T17; a row from disk never went through applySecrets). */
  private registerRow(id: string, r: SecretRow): void {
    const paths = [...(this.o.protectedPaths?.() ?? []), homedir()];
    const isProtected = (v: string) => protectedLike(v, paths);
    const skipped: string[] = [];
    for (const [n, v] of Object.entries(r.env ?? {})) skipped.push(...registerMcpSecret(v, `mcp ${id} env ${n}`, isProtected));
    for (const [n, v] of Object.entries(r.headers ?? {})) skipped.push(...registerMcpSecret(v, `mcp ${id} header ${n}`, isProtected));
    if (r.bearer) skipped.push(...registerMcpSecret(r.bearer, `mcp ${id} bearer`, isProtected));
    if (r.url) for (const v of urlSecrets(r.url)) skipped.push(...registerMcpSecret(v, `mcp ${id} url`, isProtected));
    if (skipped.length) this.o.log(`mcp: not masked (a path or a part of one): ${[...new Set(skipped)].join(", ")}`);
  }

  /**
   * Compares the files on disk with what the server wrote: a difference is a change from outside (configChanged {at},
   * the files read again so the confirm dialog shows what is on disk now). Answers whether the state changed.
   */
  check(): boolean {
    const disk = { mcpSha: fileSha(this.files.mcp), secretsSha: fileSha(this.files.secrets) };
    if (disk.mcpSha === this.expected.mcpSha && disk.secretsSha === this.expected.secretsSha) {
      if (!this.configChanged) return false;
      // put back exactly as accepted (someone undid the change): nothing waits any more
      this.configChanged = null;
      this.lastDisk = disk;
      this.readFiles();
      this.changedNow();
      return true;
    }
    if (this.configChanged && disk.mcpSha === this.lastDisk.mcpSha && disk.secretsSha === this.lastDisk.secretsSha) return false;
    let at = this.now();
    if (this.configChanged && at <= this.configChanged.at) at = this.configChanged.at + 1;
    this.configChanged = { at };
    this.lastDisk = disk;
    this.readFiles();
    this.o.log("mcp: the MCP config files changed outside piayn; nothing runs until the change is accepted in Settings > MCP");
    this.changedNow();
    return true;
  }

  /**
   * Watches the data folder (as server.ts watches auth.json): an event on mcp.json or mcp-secrets.json runs check()
   * shortly after (the sha decides, never the event; events for the server's own writes find the shas it recorded).
   */
  watch(): void {
    if (this.watcher) return;
    try {
      this.watcher = watch(this.o.data, (_ev, f) => {
        if (f !== "mcp.json" && f !== "mcp-secrets.json") return;
        clearTimeout(this.watchTimer);
        this.watchTimer = setTimeout(() => { try { this.check(); } catch {} }, 50);
      });
    } catch {}
  }
  /** Stops the watch (the manager's close at teardown). */
  close(): void {
    clearTimeout(this.watchTimer);
    try { this.watcher?.close(); } catch {}
    this.watcher = undefined;
  }

  // reads (copies)
  doc(): McpDoc { return clone(this.d); }
  list(): McpServer[] { return clone(this.d.servers); }
  get(id: string): McpServer | undefined { const s = this.d.servers.find((x) => x.id === id); return s && clone(s); }
  /** Which secrets are stored for a server (no value): env names, header names, bearer, url, and the short ones. */
  secretsOf(id: string): { env: Record<string, { short: boolean }>; headers: Record<string, { short: boolean }>; bearer?: { short: boolean }; url: boolean } {
    const r = this.sec.servers[id] ?? {};
    const sh = (v: string) => ({ short: v.length < MIN_SECRET_LENGTH });
    return {
      env: Object.fromEntries(Object.entries(r.env ?? {}).map(([k, v]) => [k, sh(v)])),
      headers: Object.fromEntries(Object.entries(r.headers ?? {}).map(([k, v]) => [k, sh(v)])),
      ...(r.bearer ? { bearer: sh(r.bearer) } : {}),
      url: !!r.url,
    };
  }
  missing(s: McpServer): string[] { return missingSecrets(s, this.sec.servers[s.id]); }
  /** The stored values of one server (for the transports that start it: Stage 3.7c env, 3.7e URL and headers). Never sent anywhere else. */
  secretValues(id: string): SecretRow { return clone(this.sec.servers[id] ?? {}); }
  /** For validation (a copy). */
  secretsDoc(): McpSecretsDoc { return clone(this.sec); }

  // writes (src/features/mcp.ts only)
  private writable(allowChanged = false): void {
    if (this.problem) throw refuse("mcp_file_unusable", "the MCP config file cannot be used; fix or remove it and restart");
    if (this.configChanged && !allowChanged) throw refuse("mcp_config_changed", "the MCP config files changed outside piayn; accept the change first");
  }
  /** Writes both files (atomic, 600) and records their sha (not while a change waits for its ack: the record stays the accepted one). */
  private commit(doc: McpDoc, sec: McpSecretsDoc, regs: [string, SecretRow][] = []): void {
    const mcpText = `${JSON.stringify(doc, null, 2)}\n`;
    const secText = `${JSON.stringify(sec, null, 2)}\n`;
    const next = { mcpSha: sha256hex(mcpText), secretsSha: sha256hex(secText) };
    if (this.dropped && existsSync(this.files.mcp)) {
      for (const f of readdirSync(this.o.data)) if (f.startsWith("mcp.json.bak-")) rmSync(join(this.o.data, f), { force: true });
      const bak = `${this.files.mcp}.bak-${this.now()}`;
      copyFileSync(this.files.mcp, bak);
      chmodSync(bak, 0o600);
      this.dropped = false;
    }
    // the in-memory record first: a watch event that arrives for these writes compares against it
    this.lastDisk = next;
    if (!this.configChanged) this.expected = next;
    writeFileAtomic(this.files.secrets, secText);
    writeFileAtomic(this.files.mcp, mcpText);
    if (!this.configChanged) writeFileAtomic(this.files.state, `${JSON.stringify(this.expected)}\n`);
    this.d = doc;
    this.sec = sec;
    for (const [id, r] of regs) this.registerRow(id, r);
    this.changedNow();
  }

  /** Adds a server built by buildServer with its secret row (checked by applySecrets). */
  create(server: McpServer, row: SecretRow): void {
    this.writable();
    if (this.d.servers.length >= MCP_LIMITS.servers) throw refuse("mcp_too_many", `at most ${MCP_LIMITS.servers} servers`, { max: MCP_LIMITS.servers });
    const doc = clone(this.d), sec = clone(this.sec);
    doc.servers.push(server);
    if (Object.keys(row).length) sec.servers[server.id] = row; else delete sec.servers[server.id];
    this.commit(doc, sec, [[server.id, row]]);
  }
  /**
   * Replaces a server (an edit built by buildServer, or a route's own change) and, when given, its secret row. The
   * approval is always the stored row's (a caller's copy may be stale: a revoke or an ack in between); only
   * setApproval changes it.
   */
  replace(server: McpServer, row?: SecretRow, opts: { allowChanged?: boolean; approval?: true } = {}): void {
    this.writable(opts.allowChanged);
    const doc = clone(this.d), sec = clone(this.sec);
    const i = doc.servers.findIndex((s) => s.id === server.id);
    if (i < 0) throw refuse("no_such_mcp", "no such MCP server");
    server = clone(server);
    if (!opts.approval) { const stored = doc.servers[i]!.approval; if (stored) server.approval = { ...stored }; else delete server.approval; }
    doc.servers[i] = server;
    if (row) { if (Object.keys(row).length) sec.servers[server.id] = row; else delete sec.servers[server.id]; }
    this.commit(doc, sec, row ? [[server.id, row]] : []);
  }
  /** Removes a server, its secrets and every project's "off" mark for it. */
  remove(id: string): void {
    this.writable();
    const doc = clone(this.d), sec = clone(this.sec);
    if (!doc.servers.some((s) => s.id === id)) throw refuse("no_such_mcp", "no such MCP server");
    doc.servers = doc.servers.filter((s) => s.id !== id);
    delete sec.servers[id];
    for (const p of Object.values(doc.projects)) p.disabledGlobals = p.disabledGlobals.filter((x) => x !== id);
    for (const [pid, p] of Object.entries(doc.projects)) if (!p.disabledGlobals.length) delete doc.projects[pid];
    this.commit(doc, sec);
  }
  /**
   * protectedPaths() as the store was given it (src/features/mcp.ts: the registered projects' folders from the routes'
   * in-memory ProjectStore, then $PIAYN_HOME), or undefined without it. Stage 3.7c: the manager's host guards read the
   * projects from it while its attach has no `list` (projects.json is a file a project holding $PIAYN_HOME can write).
   */
  protectedFolders(): readonly string[] | undefined { return this.o.protectedPaths?.(); }
  /** The approval record: the hash the confirm dialog showed, or null to revoke (revoking is allowed while a change waits). */
  setApproval(id: string, hash: string | null): McpServer {
    const s = this.get(id);
    if (!s) throw refuse("no_such_mcp", "no such MCP server");
    if (hash === null) delete s.approval; else s.approval = { hash, at: this.now() };
    this.replace(s, undefined, { allowChanged: hash === null, approval: true });
    return s;
  }
  /** A global server on or off in one project. */
  setProjectOff(id: string, projectId: string, off: boolean): void {
    this.writable();
    const doc = clone(this.d);
    const cur = doc.projects[projectId]?.disabledGlobals ?? [];
    const next = off ? [...new Set([...cur, id])] : cur.filter((x) => x !== id);
    if (next.length === cur.length && next.every((x, i) => x === cur[i])) return;
    if (next.length) doc.projects[projectId] = { disabledGlobals: next }; else delete doc.projects[projectId];
    this.commit(doc, clone(this.sec));
  }
  /** The UI's runtime paths and every stdio server's resolved paths after a rescan (the caller computes them). */
  setRuntimes(runtimes: McpDoc["runtimes"], resolved: Record<string, ResolvedPaths>): string[] {
    this.writable();
    const doc = clone(this.d);
    doc.runtimes = runtimes;
    const changed: string[] = [];
    for (const s of doc.servers) {
      const r = resolved[s.id];
      if (!s.stdio || !r || canonicalJson(r) === canonicalJson(s.stdio.resolved)) continue;
      s.stdio.resolved = r;
      s.rev++;
      s.updatedAt = this.now();
      changed.push(s.id);
    }
    if (canonicalJson(doc) !== canonicalJson(this.d)) this.commit(doc, clone(this.sec));
    return changed;
  }
  /** A removed project: its servers (and secrets) and its "off" marks go. Returns the removed server ids. */
  removeProject(projectId: string): string[] {
    const ids = this.d.servers.filter((s) => s.scope === "project" && s.projectId === projectId).map((s) => s.id);
    if (!ids.length && !this.d.projects[projectId]) return [];
    this.writable();
    const doc = clone(this.d), sec = clone(this.sec);
    doc.servers = doc.servers.filter((s) => !ids.includes(s.id));
    for (const id of ids) delete sec.servers[id];
    delete doc.projects[projectId];
    this.commit(doc, sec);
    return ids;
  }
  /**
   * (wave 7.6, D403) A removed SSH host: its host servers (and secrets) go, and every project's "off" mark of them.
   * Returns the removed server ids.
   */
  removeHost(hostId: string): string[] {
    const ids = this.d.servers.filter((s) => s.scope === "host" && s.remote?.hostId === hostId).map((s) => s.id);
    if (!ids.length) return [];
    this.writable();
    const doc = clone(this.d), sec = clone(this.sec);
    doc.servers = doc.servers.filter((s) => !ids.includes(s.id));
    for (const id of ids) delete sec.servers[id];
    for (const [pid, p] of Object.entries(doc.projects)) {
      p.disabledGlobals = p.disabledGlobals.filter((x) => !ids.includes(x));
      if (!p.disabledGlobals.length) delete doc.projects[pid];
    }
    this.commit(doc, sec);
    return ids;
  }
  /** (wave 7.6) At startup: the host servers of SSH hosts that are gone (`known`: the host list's ids). Returns the removed ids. */
  sweepHosts(known: ReadonlySet<string>): string[] {
    if (this.problem || this.configChanged) return [];
    const gone = new Set(this.d.servers.filter((s) => s.scope === "host" && s.remote && !known.has(s.remote.hostId)).map((s) => s.remote!.hostId));
    return [...gone].flatMap((h) => this.removeHost(h));
  }
  /** At startup: the servers and marks of projects that are gone (kept: every id projects.json holds). Returns the removed server ids. */
  sweep(known: ReadonlySet<string>): string[] {
    if (this.problem || this.configChanged) return [];
    const gone = new Set([
      ...this.d.servers.filter((s) => s.scope === "project" && !known.has(s.projectId!)).map((s) => s.projectId!),
      ...Object.keys(this.d.projects).filter((p) => !known.has(p)),
    ]);
    return [...gone].flatMap((p) => this.removeProject(p));
  }
  /**
   * Accepts the files on disk (the confirm dialog showed `at`'s change): records both shas and clears every server's
   * approval, since an approval the server did not write cannot be trusted. 409 mcp_approval_stale for another `at`.
   */
  ack(at: number): { cleared: number } {
    this.check();
    if (!this.configChanged) return { cleared: 0 };
    if (at !== this.configChanged.at) throw refuse("mcp_approval_stale", "the files changed again since the dialog opened");
    const disk = { mcpSha: fileSha(this.files.mcp), secretsSha: fileSha(this.files.secrets) };
    this.configChanged = null;
    this.expected = disk;
    this.lastDisk = disk;
    if (this.problem) {
      writeFileAtomic(this.files.state, `${JSON.stringify(this.expected)}\n`);
      this.changedNow();
      return { cleared: 0 };
    }
    const doc = clone(this.d);
    let cleared = 0;
    for (const s of doc.servers) if (s.approval) { delete s.approval; cleared++; }
    this.commit(doc, clone(this.sec));
    return { cleared };
  }
}
