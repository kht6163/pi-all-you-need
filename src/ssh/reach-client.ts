/**
 * (Stage 7.6e, D398) The server's side of the helper's reach (src/ssh/remote-reach.ts; the helper's mcp mode, op reach,
 * on a short channel): one connection to ip:port from the SSH host, and the host's own interface addresses. The answer
 * is checked: reached a boolean, a known code, at most REACH_ADDRESSES IP literals without a zone.
 */
import { isIP } from "node:net";
import { frameCall, HelperError, helperCommand, newNonce, type HelperHost } from "./helper-client.ts";
import { refuse } from "../refusal.ts";
import { REACH_ADDRESSES, REACH_CODES, type ReachCode } from "./remote-reach.ts";

export async function mcpReach(h: HelperHost, ip: string, port: number): Promise<{ reached: boolean; code?: ReachCode; addresses: string[] }> {
  const ch = await h.open({ command: helperCommand(h.family, h.runtime, h.bundle.sha12, "mcp"), kind: "short" });
  const v: any = await frameCall(ch, { nonce: newNonce(), op: "reach", ip, port }, 20_000);
  const ok = !!v && typeof v === "object" && typeof v.reached === "boolean" && (v.code === undefined || (REACH_CODES as readonly string[]).includes(v.code))
    && Array.isArray(v.addresses) && v.addresses.length <= REACH_ADDRESSES && v.addresses.every((a: unknown) => typeof a === "string" && isIP(a) && !a.includes("%"));
  if (!ok) throw refuse(HelperError, "ssh_helper_failed", "remote helper: a reach answer of the wrong shape");
  return { reached: v.reached, ...(v.code ? { code: v.code } : {}), addresses: v.addresses };
}
