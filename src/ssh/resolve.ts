/**
 * What the owner's config makes of a host (Stage 3.9c, D161; the wiki's SSH remote projects design §4.4 resolve, §5.3):
 * `ssh -G` of the destination (with -l / -p when the host has them) and of every ProxyJump hop (at most
 * SSH_LIMITS.hops, each one checked like a destination), parsed into the confirm dialog's summary and its hash — the
 * sha256 of every -G output that affects the master (the target's and each hop's, in order). A master compares this
 * hash with the approved one every time it starts (config_changed, review S7).
 *
 * Every -G here runs the owner's config, Match exec included (nothing checks it first since Stage 6.6c, D358): what ssh
 * cannot use fails the -G, that host's config_error (src/ssh/classify.ts).
 *
 * The ProxyJump chain is rebuilt (hopProxyCommand, §5.3) for piayn's own work, not as a limit on the config:
 * OpenSSH's own ProxyJump starts the hop as `ssh [-l] [-p] [-J] [-F] [-v] -W '[%h]:%p' hop`, with none of the master's
 * -o options (§5.2), so a hop would not read piayn's known_hosts (the host-key scan trusts each hop there, in chain
 * order: src/ssh/hostkeys.ts) nor keep StrictHostKeyChecking, BatchMode, ControlPath=none and
 * ForkAfterAuthentication=no as the master's own work needs them. Each hop's -G goes into the approved hash
 * (config_changed). SSH_LIMITS.hops: the chain is one ProxyCommand string nested a level per hop and quoted again at
 * every level (4 hops about 3.3 KB, 8 about 29 KB, 9 past argv.ts proxyOk's 32 KiB); a hop other than
 * [user@]host[:port] of plain characters (an ssh:// URI, an IPv6 literal) is not rebuilt: that host's config_error.
 */
import { createHash } from "node:crypto";
import { isIP } from "node:net";
import { hostname, networkInterfaces } from "node:os";
import { destOk, resolveArgs, type Hop, type Target } from "./argv.ts";
import { classify, stderrLine } from "./classify.ts";
import { SSH_LIMITS, SSH_USER, type SshReason, type SshResolveSummary } from "./types.ts";
import { runShort, type SshRunContext } from "./run.ts";

/** -G's output: lower-case key -> its values in order (identityfile and the like repeat). */
export type GOutput = Map<string, string[]>;
export function parseG(text: string): GOutput {
  const m: GOutput = new Map();
  for (const line of text.split("\n")) {
    const t = line.trim();
    if (!t) continue;
    const sp = t.indexOf(" ");
    const k = (sp < 0 ? t : t.slice(0, sp)).toLowerCase(), v = sp < 0 ? "" : t.slice(sp + 1).trim();
    m.set(k, [...(m.get(k) ?? []), v]);
  }
  return m;
}
const one = (g: GOutput, k: string): string | undefined => g.get(k)?.[0];
const set = (g: GOutput, k: string): boolean => { const v = one(g, k); return v !== undefined && v !== "" && v.toLowerCase() !== "none"; };

/** A ProxyJump entry ([user@]host[:port]) as the chain's hop; undefined: not one piayn rebuilds (an IPv6 literal, a URI). */
export function parseHop(spec: string): Hop | undefined {
  const m = /^(?:([^@]+)@)?([^@:[\]]+)(?::(\d{1,5}))?$/.exec(spec);
  if (!m) return undefined;
  const [, user, host, port] = m;
  if (!destOk(host) || host!.includes("@")) return undefined;
  if (user !== undefined && !SSH_USER.test(user)) return undefined;
  const p = port === undefined ? undefined : Number(port);
  if (p !== undefined && (p < 1 || p > 65535)) return undefined;
  return { dest: host!, ...(user === undefined ? {} : { user }), ...(p === undefined ? {} : { port: p }) };
}

/** The account's home shown as ~ (the summary's paths). */
const tildeOf = (p: string, home: string) => (p === home ? "~" : p.startsWith(`${home}/`) ? `~${p.slice(home.length)}` : p);

export type Resolved = {
  summary: SshResolveSummary;
  hash: string;
  /** the target's -G */
  g: GOutput;
  /** the chain, nearest hop first (empty: none) */
  hops: Hop[];
  /** the owner's known_hosts files of the target and every hop (as -G gives them), each once */
  knownHosts: string[];
};
/**
 * A resolve that failed: the reason (config_error mostly) and ssh's first line (masked) for the log; `params` (Stage
 * 6.6u, D359): why piayn cannot rebuild the ProxyJump ({jump: "hops", hops, max} or {jump: "form"}), so the owner is not
 * sent to `ssh -G`, which finds nothing wrong with such a chain.
 */
export class ResolveFailed extends Error {
  constructor(readonly reason: SshReason, readonly line: string, readonly params?: Record<string, unknown>) { super(`ssh -G failed (${reason}): ${line}`); }
}

/** Runs -G for the target and its hops (see the module comment). `matchExec`: whether the config has a Match exec (config-read.ts readSshConfig). */
export async function resolveTarget(ctx: SshRunContext, t: Target, o: { home: string; matchExec: boolean }): Promise<Resolved> {
  const g1 = async (x: Target) => {
    const r = await runShort(ctx, "resolve", resolveArgs(x), { timeoutMs: 15_000, outMax: SSH_LIMITS.configRead.fileBytes });
    if (r.code !== 0) throw new ResolveFailed(r.timedOut ? "config_error" : classify(r.err) === "unreachable" ? "config_error" : classify(r.err), stderrLine(r.err) || (r.timedOut ? "timed out" : `exit ${r.code}`));
    return r.out;
  };
  const out = await g1(t);
  const g = parseG(out);
  const jump = one(g, "proxyjump");
  const specs = jump && jump.toLowerCase() !== "none" ? jump.split(",").map((s) => s.trim()).filter(Boolean) : [];
  if (specs.length > SSH_LIMITS.hops) throw new ResolveFailed("config_error", `ProxyJump has ${specs.length} hops (at most ${SSH_LIMITS.hops})`, { jump: "hops", hops: specs.length, max: SSH_LIMITS.hops });
  const hops: Hop[] = [];
  for (const s of specs) {
    const h = parseHop(s);
    if (!h) throw new ResolveFailed("config_error", "a ProxyJump hop piayn cannot rebuild (only [user@]host[:port] of plain characters)", { jump: "form" });
    hops.push(h);
  }
  const outs = [out];
  const known = new Set<string>();
  const addKnown = (x: GOutput) => { for (const v of x.get("userknownhostsfile") ?? []) for (const f of v.split(/\s+/)) if (f && f.toLowerCase() !== "none") known.add(f); };
  addKnown(g);
  for (const h of hops) {
    const ho = await g1({ ...(t.config === undefined ? {} : { config: t.config }), ...h });
    outs.push(ho);
    addKnown(parseG(ho));
  }
  const hash = createHash("sha256").update(outs.map((x, i) => `${i ? `hop ${i}` : "target"}\n${x}`).join("\0")).digest("hex");
  const port = Number(one(g, "port"));
  const summary: SshResolveSummary = {
    hostname: one(g, "hostname") ?? t.dest,
    user: one(g, "user") ?? "",
    port: Number.isInteger(port) ? port : 22,
    proxyJump: specs,
    proxyCommand: set(g, "proxycommand"),
    knownHostsCommand: set(g, "knownhostscommand"),
    pkcs11: set(g, "pkcs11provider"),
    matchExec: o.matchExec,
    identityFiles: (g.get("identityfile") ?? []).map((p) => tildeOf(p, o.home)),
    userKnownHostsFiles: [...(g.get("userknownhostsfile") ?? [])].flatMap((v) => v.split(/\s+/)).filter(Boolean).map((p) => tildeOf(p, o.home)),
    hash,
  };
  return { summary, hash, g, hops, knownHosts: [...known] };
}

/**
 * Whether a resolved host name is this machine (T15, §4.3): a loopback address or name, an address of one of this
 * machine's interfaces, its host name. The probe's machine-id comparison (3.9e) catches what a name cannot.
 */
export function isThisMachine(name: string): boolean {
  const n = name.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (n === "localhost" || n.endsWith(".localhost") || n === "0.0.0.0" || n === "::" || n === "::1") return true;
  if (isIP(n) === 4 && n.startsWith("127.")) return true;
  if (/^::ffff:127\./.test(n)) return true;
  const me = hostname().toLowerCase();
  // the host name, its short form, or the short name with a domain after it
  if (me && (n === me || n === me.split(".")[0] || n.split(".")[0] === me)) return true;
  for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) if (a.address.toLowerCase() === n) return true;
  return false;
}
