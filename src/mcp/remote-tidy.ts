/**
 * What deleted stdio MCP servers of an SSH host left on the host, removed (Stage 7.7b, D406): each server's neutral
 * folder there (~/.cache/piayn/<serverId>/mcp/cwd/<id>), npm's and uv's caches as far as no server of the host can use
 * them, MCP's whole folder once none is left — the helper's tidy op (src/ssh/remote-mcp.ts mcpTidy) does it, with
 * what this asks it to keep:
 * - tidyParams: the host's stdio servers now (scope host, and its remote projects' own): their ids; npm's cache whole
 *   when one is a command (it may run npx itself) or a run of an older config of one is still up (`stale`: what it runs
 *   is not what the list says), else the <package>@<version> of its npm servers (an _npx folder of none of them goes;
 *   none at all: the whole cache); uv's when one is a PyPI server or a command (or `stale`).
 * - createRemoteTidy: a host is marked when a server of it is deleted (its remote project's removal too) and, at the
 *   start, every host (what was deleted while this server was down, or by an older piayn); a marked host is tidied
 *   while it is connected — at once when it is, else at its next connection (never a connection made for it, as far as
 *   the transport's state tells) — one run a host at a time, a mark meanwhile runs it again after; the mark goes when
 *   the helper did everything (`busy`: a server still stopping, made meanwhile, a file in use — tried again a few times,
 *   then at the next connection). Never while the MCP config cannot be trusted (unreadable, newer, changed outside
 *   piayn): the host stays marked, and retry() (the config written or accepted, the MCP switch on) runs the marked
 *   hosts that are connected.
 * - hostGoing (Stage 7.7c): a connected host about to be removed (src/features/ssh.ts onHostRemoving): its servers
 *   stopped, then MCP's whole folder there (keep nothing), asked again while a run still ending keeps it busy.
 * This module is the one place for what deleting a server or a host removes on the host: what else a deletion leaves
 * there (a docker server's containers and images, D407) goes here too, on the same two paths (mark/runOnce, hostGoing).
 * Nothing here imports the SSH side (types only).
 */
import { errLine } from "../mask.ts";
import type { McpTidyParams, McpTidyResult } from "../ssh/helper-client.ts";
import type { McpServer } from "./types.ts";

/** What tidy keeps on a host for its servers now (see the module comment). */
export function tidyParams(servers: readonly McpServer[], hostId: string, o: { stale?: boolean } = {}): McpTidyParams {
  const mine = servers.filter((s) => s.remote?.hostId === hostId && s.transport === "stdio" && !!s.stdio);
  const kinds = new Set(mine.map((s) => s.stdio!.launch.kind));
  const whole = o.stale === true || kinds.has("command");
  const npm = whole ? true as const
    : [...new Set(mine.flatMap((s) => (s.stdio!.launch.kind === "npm" ? [`${s.stdio!.launch.package}@${s.stdio!.launch.version}`] : [])))].sort();
  return { keep: mine.map((s) => s.id).sort(), npm, uv: whole || kinds.has("pypi") };
}

export type RemoteTidyDeps = {
  servers: () => readonly McpServer[];
  /** whether a run of an older config of a server of the host is still up (its launch may not be the list's) */
  stale?: (hostId: string) => boolean;
  /** whether the host is connected now (its transport state ready) */
  connected: (hostId: string) => boolean;
  /**
   * whether the server list can be trusted now (default yes): not while the MCP config is unreadable, from a newer piayn
   * or changed outside piayn and not accepted yet — a list then may miss servers whose folders must stay
   */
  usable?: () => boolean;
  /** the helper's tidy on a connected host (undefined: not connected, nothing done) */
  tidy: (hostId: string, p: McpTidyParams) => Promise<McpTidyResult | undefined>;
  log: (line: string) => void;
  /** a busy host's next try (tests); default 3 s, BUSY_TRIES of them */
  retryMs?: number;
  /** (Stage 7.7c) stops every instance of the host's servers (hostGoing waits for it) */
  stopHost?: (hostId: string) => Promise<void>;
};
export type RemoteTidy = {
  /** a server of the host was deleted: tidy it now if connected, else at its next connection */
  mark(hostId: string): void;
  /** the host's connection is up (its transport state ready) */
  connected(hostId: string): void;
  /** the MCP config may be usable again, the MCP switch on: the marked hosts that are connected, now */
  retry(): void;
  /**
   * (Stage 7.7c) a connected host about to be removed: its servers stopped, MCP's whole folder there removed (nothing
   * when the MCP config cannot be trusted: its servers stay then too); never throws
   */
  hostGoing(hostId: string): Promise<void>;
  /** the host is gone */
  forget(hostId: string): void;
  /** the marked hosts (tests) */
  marked(): string[];
};
const BUSY_TRIES = 5;
/** hostGoing's tries while a run still ending there keeps it busy (a Test's, an auto-list's, a stop's last grace), apart */
const GOING_TRIES = 10, GOING_MS = 500;

export function createRemoteTidy(d: RemoteTidyDeps): RemoteTidy {
  const marked = new Set<string>();
  const running = new Map<string, Promise<void>>();
  const again = new Set<string>();
  const tries = new Map<string, number>();
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const retryMs = d.retryMs ?? 3000;

  const runOnce = async (hostId: string): Promise<void> => {
    let r: McpTidyResult | undefined;
    try { r = await d.tidy(hostId, tidyParams(d.servers(), hostId, { stale: d.stale?.(hostId) === true })); } catch (e) {
      d.log(`mcp: SSH host ${hostId}: what deleted MCP servers left there could not be removed now (${errLine(e, 200)}); again at its next connection`);
      return;
    }
    if (!r) return; // (not connected: its next connection)
    const did = [
      ...(r.removed.length ? [`${r.removed.length} server folder(s) (${r.removed.join(", ")})`] : []),
      ...(r.npx ? [`${r.npx} npx package folder(s)`] : []),
      ...r.caches.map((x) => `the ${x} cache`),
      ...(r.all ? ["MCP's folder"] : []),
    ];
    if (did.length) d.log(`mcp: SSH host ${hostId}: removed ${did.join(", ")}`);
    if (!marked.has(hostId)) return; // (forgotten meanwhile)
    if (!r.busy) {
      if (!again.has(hostId)) { marked.delete(hostId); tries.delete(hostId); }
      return;
    }
    // something still in use: a few more tries while it is connected, then its next connection
    const n = (tries.get(hostId) ?? 0) + 1;
    tries.set(hostId, n);
    if (n < BUSY_TRIES && !timers.has(hostId)) {
      const t = setTimeout(() => { timers.delete(hostId); kick(hostId); }, retryMs);
      (t as any).unref?.();
      timers.set(hostId, t);
    }
  };
  function kick(hostId: string): void {
    try {
      if (!marked.has(hostId)) return;
      if (running.has(hostId)) { again.add(hostId); return; }
      if (!d.connected(hostId)) return;
      if (d.usable?.() === false) return;
      again.delete(hostId);
      const p = runOnce(hostId).catch(() => {}).finally(() => {
        running.delete(hostId);
        if (again.delete(hostId)) kick(hostId);
      });
      running.set(hostId, p);
    } catch (e) {
      d.log(`mcp: SSH host ${hostId}: its tidy could not start (${errLine(e, 200)})`);
    }
  }
  return {
    mark: (hostId) => { marked.add(hostId); tries.delete(hostId); kick(hostId); },
    connected: (hostId) => { tries.delete(hostId); kick(hostId); },
    retry: () => { for (const h of [...marked]) kick(h); },
    hostGoing: async (hostId) => {
      try {
        await d.stopHost?.(hostId);
        if (d.usable?.() === false) return;
        const all: McpTidyParams = { keep: [], npm: [], uv: false };
        let r = await d.tidy(hostId, all);
        for (let n = 0; r?.busy && n < GOING_TRIES; n++) { await Bun.sleep(GOING_MS); r = await d.tidy(hostId, all); }
        if (r?.all) d.log(`mcp: SSH host ${hostId}: MCP's folder there removed with the host`);
        else if (r) d.log(`mcp: SSH host ${hostId}: MCP's folder there could not all be removed with the host (something still in use)`);
      } catch (e) {
        d.log(`mcp: SSH host ${hostId}: MCP's folder there could not be removed with the host (${errLine(e, 200)})`);
      }
    },
    forget: (hostId) => {
      marked.delete(hostId);
      tries.delete(hostId);
      again.delete(hostId);
      const t = timers.get(hostId);
      if (t) { clearTimeout(t); timers.delete(hostId); }
    },
    marked: () => [...marked],
  };
}
