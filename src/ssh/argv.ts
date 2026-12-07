/**
 * The ONLY builders of the host ssh / sftp argv (Stage 3.9c, D161; the wiki's SSH remote projects design §5.2-§5.4,
 * §5.9, §6.2): every ssh the server runs is one of these shapes, and the spawn rechecks it with allowedSshArgs (the
 * src/git-host.ts allowedGitHostArgs way; tests/ssh-argv.test.ts rebuilds every shape from a table and compares).
 *
 * - The fixed options (§5.2) go ahead of the owner's config on every call that reads one (master, -G, a hop, the
 *   scan): ssh takes the first value of an option, the command line's first (spike 1). They turn off every way back
 *   from the host (agent, X11, forwardings, LocalCommand, tunnel, tty, escape char), keep the host key strict and never
 *   updated, never ask (BatchMode, no password / keyboard-interactive unless the auth relay asks, 3.9c2), and stop a
 *   config from daemonizing the master (ForkAfterAuthentication), replacing the channel's command (RemoteCommand) or
 *   trusting DNS keys (VerifyHostKeyDNS).
 * - A master says SessionType=none (ssh refuses -N with any SessionType, found on the private sshd in 3.9a).
 * - A channel and -O check / exit read no config at all (-F /dev/null, the dummy destination `piayn`) and can never
 *   make a connection of their own (ProxyCommand=/bin/false: ssh would silently connect when the master is gone).
 * - The destination always comes after `--` and passed SSH_DEST (no "-", "%", blank, quote, "$", backtick, "\", "!").
 * - The ProxyJump chain (§5.3) is rebuilt as explicit ProxyCommands: every hop gets the fixed options too.
 * - (Stage 7.6e, D398) A forward (`-O forward|cancel -L <socket>:<ip>:<port>`) is a control command on the master's
 *   socket: a local unix socket piayn made the name of, to an IP literal the server checked (never a name: the remote
 *   resolver is asked once, by the helper, and the answer checked here). The master pins how ssh makes that socket
 *   (StreamLocalBindMask=0177: 600; StreamLocalBindUnlink=no: ssh never removes a file there) over the owner's config.
 */
import { isIP } from "node:net";
import type { Os } from "../platform/index.ts";
import { pathFits, unixSocketMax } from "../platform/sun-path.ts";
import { SSH_DEST, SSH_DEST_MAX, SSH_USER } from "./types.ts";

/** The fixed options of a config-reading call, in their order (§5.2). `session`: none for a master, default otherwise. */
export function fixedOptions(session: "none" | "default", relay = false): [string, string][] {
  return [
    ["BatchMode", relay ? "no" : "yes"], ["StrictHostKeyChecking", "yes"], ["UpdateHostKeys", "no"],
    ["ForwardAgent", "no"], ["ForwardX11", "no"], ["ClearAllForwardings", "yes"], ["PermitLocalCommand", "no"],
    ["RequestTTY", "no"], ["Tunnel", "no"], ["EscapeChar", "none"], ["LogLevel", "ERROR"],
    ["PasswordAuthentication", relay ? "yes" : "no"], ["KbdInteractiveAuthentication", relay ? "yes" : "no"],
    ["ConnectTimeout", "10"], ["ServerAliveInterval", "15"], ["ServerAliveCountMax", "3"],
    ["ForkAfterAuthentication", "no"], ["RemoteCommand", "none"], ["StdinNull", "no"], ["SessionType", session],
    ["VerifyHostKeyDNS", "no"],
    ...(relay ? [["NumberOfPasswordPrompts", "1"] as [string, string]] : []),
  ];
}
const opts = (list: readonly [string, string][]): string[] => list.flatMap(([k, v]) => ["-o", `${k}=${v}`]);

/** A destination as every builder takes it (§4.3): SSH_DEST, 1-255 characters, at most one "@". */
export const destOk = (d: unknown): d is string =>
  typeof d === "string" && d.length >= 1 && d.length <= SSH_DEST_MAX && SSH_DEST.test(d) && (d.match(/@/g) ?? []).length <= 1;
/** A path the builders put into an option: absolute, no control character, no quote (a ProxyCommand string holds it). */
export const pathOk = (p: unknown): p is string => typeof p === "string" && p.startsWith("/") && !/[\0-\x1f\x7f"'\\]/.test(p);
const bad = (what: string): never => { throw new Error(`ssh argv refused: ${what}`); };
const dest = (d: string) => (destOk(d) ? d : bad("not a destination"));
const path = (p: string) => (pathOk(p) ? p : bad("not a path"));
const config = (c: string | undefined) => (c === undefined ? [] : ["-F", path(c)]);
const login = (o: { user?: string; port?: number }) => [
  ...(o.user === undefined ? [] : ["-l", SSH_USER.test(o.user) ? o.user : bad("not a user")]),
  ...(o.port === undefined ? [] : ["-p", Number.isInteger(o.port) && o.port >= 1 && o.port <= 65535 ? String(o.port) : bad("not a port")]),
];
/** UserKnownHostsFile's value: the files separated by blanks, a file with a blank in double quotes (ssh splits the value). */
export const knownHostsValue = (files: readonly string[]): string =>
  files.length ? files.map((f) => (pathOk(f) || /^~\/[^\0-\x1f\x7f"'\\]*$/.test(f) ? (/\s/.test(f) ? `"${f}"` : f) : bad("not a known_hosts file"))).join(" ") : bad("no known_hosts file");

export type Target = {
  /** PIAYN_SSH_CONFIG (-F) when the owner set one */
  config?: string;
  dest: string;
  user?: string;
  port?: number;
};

/** `ssh -G`: what the config says about a destination, no connection (§4.4 resolve; also every hop's). */
export function resolveArgs(t: Target): string[] {
  return [...config(t.config), ...opts(fixedOptions("default")), ...login(t), "-G", "--", dest(t.dest)];
}

export type MasterSpec = Target & {
  /** the owner's known_hosts files from -G, then piayn's (§4.1b) */
  knownHosts: readonly string[];
  controlPath: string;
  /** the rebuilt ProxyJump chain (hopProxyCommand of the last hop) */
  proxy?: string;
  /** the auth relay (3.9c2, §5.8): BatchMode=no, password and keyboard-interactive, one prompt each */
  relay?: boolean;
};
/** The master (§5.3): the fixed options with SessionType=none, the chain, -M, ControlMaster=yes, ControlPersist=no. */
export function masterArgs(m: MasterSpec): string[] {
  return [
    ...config(m.config), ...opts(fixedOptions("none", !!m.relay)),
    "-o", `UserKnownHostsFile=${knownHostsValue(m.knownHosts)}`, "-o", `ControlPath=${path(m.controlPath)}`,
    ...(m.proxy === undefined ? [] : ["-o", "ProxyJump=none", "-o", `ProxyCommand=${proxyOk(m.proxy)}`]),
    ...login(m), "-M", "-o", "ControlMaster=yes", "-o", "ControlPersist=no",
    "-o", "StreamLocalBindMask=0177", "-o", "StreamLocalBindUnlink=no", "--", dest(m.dest),
  ];
}

/** The dummy destination of every mux client (a channel, -O): never resolved, never connected to. */
export const MUX_DEST = "piayn";
/** A channel (§5.4): a mux client that reads no config and cannot connect by itself. `command`: the remote command string. */
export function channelArgs(controlPath: string, command: string): string[] {
  if (typeof command !== "string" || command === "" || command.includes("\0")) bad("not a remote command");
  return [
    "-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${path(controlPath)}`, "-o", "ControlMaster=no",
    "-o", "ProxyCommand=/bin/false", "-o", "RequestTTY=no", "-o", "EscapeChar=none", "-o", "LogLevel=ERROR", "-T", "--", MUX_DEST, command,
  ];
}
/** `-O check` / `-O exit` on the master's socket (no config). */
export function controlArgs(controlPath: string, op: "check" | "exit"): string[] {
  if (op !== "check" && op !== "exit") bad("not a control command");
  return ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${path(controlPath)}`, "-O", op, "--", MUX_DEST];
}

/**
 * (Stage 7.6e) A forward's local socket: an absolute path a unix socket can have (src/platform/sun-path.ts
 * unixSocketMax: 107 bytes on Linux, 103 on macOS — Stage 10.5g, D519; `os`: tests; was 100), with nothing
 * ssh would read otherwise in a -L value — no "%" or "$" (it expands tokens and ${VAR} there: a spike saw `%h` become
 * the dummy destination), no ":" or brackets (it splits the value on them), no blank, quote or control character.
 */
export const forwardSockOk = (p: unknown, os?: Os): p is string =>
  pathOk(p) && pathFits(p, unixSocketMax(os)) && !/[%$:[\]\s]/.test(p) && !p.split("/").includes("..");
/** An IP literal for a forward: what isIP takes, without a zone ("%"); IPv6 goes in brackets. */
const forwardIp = (ip: string): string => (typeof ip === "string" && isIP(ip) && !ip.includes("%") ? (isIP(ip) === 6 ? `[${ip}]` : ip) : bad("not an IP address"));
const forwardPort = (p: number): string => (Number.isInteger(p) && p >= 1 && p <= 65535 ? String(p) : bad("not a port"));
/**
 * (Stage 7.6e, D398) `-O forward` / `-O cancel` of a local forward on the master's socket (no config, the dummy
 * destination): `-L <sock>:<ip>:<port>`, the socket checked (forwardSockOk), the target an IP literal and a port.
 */
export function forwardArgs(controlPath: string, op: "forward" | "cancel", sock: string, ip: string, port: number): string[] {
  if (op !== "forward" && op !== "cancel") bad("not a forward command");
  const cp = path(controlPath);
  if (!forwardSockOk(sock)) bad("not a forward socket");
  return ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${cp}`, "-O", op, "-L", `${sock}:${forwardIp(ip)}:${forwardPort(port)}`, "--", MUX_DEST];
}

/** A word of a ProxyCommand string for /bin/sh: as it is when plain, else in single quotes. */
const shWord = (w: string): string => (/^[A-Za-z0-9_./:=@%+,-]+$/.test(w) ? w : `'${w.replace(/'/g, `'\\''`)}'`);
/** Doubles every "%" (a string one more ssh expands tokens in before it reaches the ssh it is meant for). */
const escapeTokens = (s: string): string => s.replace(/%/g, "%%");
const proxyOk = (p: string) => (typeof p === "string" && p.length <= 32_768 && !/[\0\n\r]/.test(p) ? p : bad("not a ProxyCommand"));

export type Hop = { dest: string; user?: string; port?: number };
/**
 * The ProxyCommand that reaches the next machine of a ProxyJump chain through `hops` (nearest first; §5.3, review S3):
 * `{ssh} [-F config] {fixed} -o UserKnownHostsFile=… -o ControlMaster=no -o ControlPath=none -o ProxyJump=none
 * [-o ProxyCommand={the chain to this hop}] [-l] [-p] -W '[%h]:%p' -- {hop}`. The inner chain is one more ssh away from
 * its own %h / %p, so its tokens are doubled each level down; every word is quoted for /bin/sh.
 */
export function hopProxyCommand(o: { ssh: string; config?: string; knownHosts: readonly string[]; hops: readonly Hop[] }): string {
  if (!o.hops.length) bad("no hop");
  if (!pathOk(o.ssh) || /\s/.test(o.ssh)) bad("not an ssh path");
  let inner: string | undefined;
  for (const h of o.hops) {
    const argv = [
      o.ssh, ...config(o.config), ...opts(fixedOptions("default")), "-o", `UserKnownHostsFile=${knownHostsValue(o.knownHosts)}`,
      "-o", "ControlMaster=no", "-o", "ControlPath=none", "-o", "ProxyJump=none",
      ...(inner === undefined ? [] : ["-o", `ProxyCommand=${escapeTokens(inner)}`]),
      ...login(h), "-W", "[%h]:%p", "--", dest(h.dest),
    ];
    inner = argv.map(shWord).join(" ");
  }
  return inner!;
}

/**
 * The host-key scan (3.9c2, §5.9): a direct connection (no master: ControlPath=none) whose key exchange writes the
 * host's keys into a temp file (accept-new, nothing hashed, no global file) and whose login cannot happen (every
 * method off): no password and no private key is used. Only the temp file is a known_hosts file, so a key already
 * trusted is written too (the server compares it with the trusted files: known "same" / "changed"). `proxy`: the
 * chain to the scanned machine (its hops are trusted first, the chain checks them strictly).
 */
export function scanArgs(s: Target & { tmpKnownHosts: string; proxy?: string }): string[] {
  return [
    ...config(s.config), ...opts(fixedOptions("default").map(([k, v]) => [k, k === "StrictHostKeyChecking" ? "accept-new" : v] as [string, string])),
    "-o", `UserKnownHostsFile=${path(s.tmpKnownHosts)}`, "-o", "GlobalKnownHostsFile=/dev/null", "-o", "HashKnownHosts=no",
    "-o", "PubkeyAuthentication=no", "-o", "PasswordAuthentication=no", "-o", "KbdInteractiveAuthentication=no",
    "-o", "GSSAPIAuthentication=no", "-o", "HostbasedAuthentication=no", "-o", "ControlMaster=no", "-o", "ControlPath=none",
    ...(s.proxy === undefined ? ["-o", "ProxyJump=none"] : ["-o", "ProxyJump=none", "-o", `ProxyCommand=${proxyOk(s.proxy)}`]),
    ...login(s), "--", dest(s.dest), "true",
  ];
}

/** sftp over the master's socket (3.9d's helper install, §6.2): no config, the dummy destination, a batch on stdin. */
export function sftpArgs(controlPath: string): string[] {
  return ["-F", "/dev/null", "-o", "BatchMode=yes", "-o", `ControlPath=${path(controlPath)}`, "-o", "ControlMaster=no", "-o", "ProxyCommand=/bin/false", "-b", "-", MUX_DEST];
}

// ---- the recheck at spawn time --------------------------------------------------------------------------------------

export type ArgvKind = "resolve" | "master" | "channel" | "control" | "scan" | "sftp" | "forward";
const same = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((x, i) => x === b[i]);
const tryBuild = (f: () => string[]): string[] | undefined => { try { return f(); } catch { return undefined; } };
/** The value of the last `-o Key=` in argv (undefined: none). */
const optOf = (args: readonly string[], key: string): string | undefined => {
  let v: string | undefined;
  for (let i = 0; i < args.length - 1; i++) if (args[i] === "-o" && args[i + 1]!.startsWith(`${key}=`)) v = args[i + 1]!.slice(key.length + 1);
  return v;
};
const flagOf = (args: readonly string[], flag: string): string | undefined => { const i = args.indexOf(flag); return i >= 0 && i < args.indexOf("--") ? args[i + 1] : undefined; };
const targetOf = (args: readonly string[]): Target => {
  const c = args[0] === "-F" ? args[1] : undefined;
  const at = args.indexOf("--");
  const u = flagOf(args, "-l"), p = flagOf(args, "-p");
  return { ...(c === undefined ? {} : { config: c }), dest: String(args[at + 1] ?? ""), ...(u === undefined ? {} : { user: u }), ...(p === undefined ? {} : { port: Number(p) }) };
};
const filesOf = (v: string | undefined): string[] => [...(v ?? "").matchAll(/"([^"]*)"|(\S+)/g)].map((m) => m[1] ?? m[2]!);

/**
 * Whether argv is exactly what a builder makes for its kind (the spawn's second check): the argv is parsed back into
 * the builder's inputs and rebuilt; anything that does not rebuild byte for byte is refused.
 */
export function allowedSshArgs(kind: ArgvKind, args: readonly string[]): boolean {
  const t = targetOf(args);
  let want: string[] | undefined;
  if (kind === "resolve") want = tryBuild(() => resolveArgs(t));
  else if (kind === "master") {
    const proxy = optOf(args, "ProxyCommand");
    want = tryBuild(() => masterArgs({ ...t, knownHosts: filesOf(optOf(args, "UserKnownHostsFile")), controlPath: String(optOf(args, "ControlPath")), ...(proxy === undefined ? {} : { proxy }), relay: optOf(args, "BatchMode") === "no" }));
  } else if (kind === "channel") want = tryBuild(() => channelArgs(String(optOf(args, "ControlPath")), String(args.at(-1))));
  else if (kind === "control") want = tryBuild(() => controlArgs(String(optOf(args, "ControlPath")), args[args.indexOf("-O") + 1] as "check"));
  else if (kind === "scan") {
    const proxy = optOf(args, "ProxyCommand");
    want = tryBuild(() => scanArgs({ ...t, tmpKnownHosts: String(optOf(args, "UserKnownHostsFile")), ...(proxy === undefined ? {} : { proxy }) }));
  } else if (kind === "sftp") want = tryBuild(() => sftpArgs(String(optOf(args, "ControlPath"))));
  else if (kind === "forward") {
    // -L <sock>:<ip>:<port> or <sock>:[<ipv6>]:<port> (the socket holds no ":")
    const m = /^([^:]*):(?:\[([^\]]*)\]|([^:[\]]*)):(\d{1,5})$/.exec(String(args[args.indexOf("-L") + 1] ?? ""));
    if (m) want = tryBuild(() => forwardArgs(String(optOf(args, "ControlPath")), args[args.indexOf("-O") + 1] as "forward", m[1]!, m[2] ?? m[3]!, Number(m[4])));
  }
  return !!want && same(want, args);
}
