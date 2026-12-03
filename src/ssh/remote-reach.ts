// The helper's reach (Stage 7.6e, D398; the wave 7.6 design §5): runs on the SSH host inside the helper (bundled: node or
// bun, no Bun API; its mcp mode, op reach), with the remote account's rights. One TCP connection to the target the params
// name — an IP literal (no zone) and a port, checked here again (the server checked the address class and the self
// targets before; the helper trusts no name and resolves nothing) — closed at once: whether it could be made (else
// why), and this host's own interface addresses.
// - The server tells with it an sshd that refuses forwardings from a target that is not there: both reset a forwarded
//   connection at once (measured on OpenSSH 10.2: -O forward succeeds and the master logs nothing at LogLevel ERROR).
// - The addresses: the server compares them with its own; a host that shares this machine's network (a container on its
//   host network) has this machine's loopback, and the local self targets then hold for its loopback too.
import { connect, isIP } from "node:net";
import { networkInterfaces } from "node:os";

/** A target on the host: an IP literal without a zone and a port 1-65535. */
export type HostTarget = { ip: string; port: number };
export function checkHostTarget(p: any): { ok: true; value: HostTarget } | { ok: false; message: string } {
  if (!p || typeof p.ip !== "string" || !isIP(p.ip) || p.ip.includes("%")) return { ok: false, message: "ip: not an IP address" };
  if (!Number.isInteger(p.port) || p.port < 1 || p.port > 65535) return { ok: false, message: "port: not 1-65535" };
  return { ok: true, value: { ip: p.ip, port: p.port } };
}

/** Why a connection to the target could not be made. */
export const REACH_CODES = ["refused", "timeout", "unreachable"] as const;
export type ReachCode = (typeof REACH_CODES)[number];
/** A connection to the target: made within this, else timeout. */
export const REACH_MS = 10_000;
/** The most interface addresses an answer carries. */
export const REACH_ADDRESSES = 64;

export const reachCode = (e: any): ReachCode => (e?.code === "ECONNREFUSED" ? "refused" : e?.code === "ETIMEDOUT" ? "timeout" : "unreachable");

/** This host's own interface addresses (no zone; at most REACH_ADDRESSES). */
export function ownAddresses(): string[] {
  const out = new Set<string>();
  try { for (const list of Object.values(networkInterfaces())) for (const a of list ?? []) out.add(String(a.address).split("%")[0]!.toLowerCase()); } catch {}
  return [...out].filter((a) => isIP(a)).slice(0, REACH_ADDRESSES);
}

/** One connection to the target, closed at once: whether it was made (else why), and this host's addresses. */
export function reachTarget(t: HostTarget, ms = REACH_MS): Promise<{ reached: boolean; code?: ReachCode; addresses: string[] }> {
  return new Promise((resolve) => {
    let done = false;
    const s = connect({ host: t.ip, port: t.port });
    const end = (reached: boolean, code?: ReachCode) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      s.destroy();
      resolve({ reached, ...(code ? { code } : {}), addresses: ownAddresses() });
    };
    const timer = setTimeout(() => end(false, "timeout"), ms);
    s.on("connect", () => end(true));
    s.on("error", (e) => end(false, reachCode(e)));
  });
}
