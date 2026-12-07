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
 * - (Stage 7.7e, D407) the host's docker: what runs that are gone left (the helper's op `containers`: this home's label
 *   and name, no live run's) is swept by the docker CLIs the host's docker servers pinned (`dockers`) and, until a sweep
 *   took it, the one a deleted docker server had (mark's `docker`, memory only) — at every connection of a host with
 *   one (connected), with a deletion's mark (runOnce, before the folders), and at a host's removal after its servers
 *   stopped (hostGoing). A pin the host's file no longer matches is dropped; a daemon not reachable keeps it for the next
 *   connection. Images are not removed (this computer's docker kind removes none either).
 * Nothing here imports the SSH side (types only).
 */
import { errLine } from "../mask.ts";
import { npmSpecOf } from "./config.ts";
import type { McpContainersParams, McpTidyParams, McpTidyResult } from "../ssh/helper-mcp.ts";
import type { McpServer } from "./types.ts";

/** (Stage 7.7e) A docker CLI's pin on the host (what the helper checks before it runs it). */
export type TidyDockerPin = McpContainersParams["docker"];

/** What tidy keeps on a host for its servers now (see the module comment). */
export function tidyParams(servers: readonly McpServer[], hostId: string, o: { stale?: boolean } = {}): McpTidyParams {
  const mine = servers.filter((s) => s.remote?.hostId === hostId && s.transport === "stdio" && !!s.stdio);
  const kinds = new Set(mine.map((s) => s.stdio!.launch.kind));
  const whole = o.stale === true || kinds.has("command");
  const npm = whole ? true as const
    : [...new Set(mine.flatMap((s) => { const l = s.stdio!.launch; return l.kind === "npm" ? [npmSpecOf(l)] : []; }))].sort();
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
  /** (Stage 7.7e, D407) the docker CLI pins of the host's docker servers now (their approvals' records) */
  dockers?: (hostId: string) => TidyDockerPin[];
  /**
   * (Stage 7.7e) the helper's sweep of the host's containers by each of these pins: what it removed, and the pins whose
   * sweep failed but may work later (a daemon not reachable; not a pin the file no longer matches); undefined: not
   * connected, nothing done
   */
  containers?: (hostId: string, pins: TidyDockerPin[]) => Promise<{ removed: string[]; retry?: string[] } | undefined>;
};
export type RemoteTidy = {
  /**
   * a server of the host was deleted: tidy it now if connected, else at its next connection; (Stage 7.7e) `docker`: the
   * docker CLI pin a deleted docker server had (its containers are swept with it)
   */
  mark(hostId: string, o?: { docker?: TidyDockerPin }): void;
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
  /** (Stage 7.7e) the pins deleted docker servers had, until a sweep took them; the hosts whose containers are due */
  const remembered = new Map<string, TidyDockerPin[]>();
  const dockerDue = new Set<string>();
  /** the host's docker CLI pins: its servers' now, then the remembered ones of another file */
  const pinsOf = (hostId: string): TidyDockerPin[] => {
    const out: TidyDockerPin[] = [];
    for (const p of [...(d.dockers?.(hostId) ?? []), ...(remembered.get(hostId) ?? [])]) if (!out.some((x) => x.real === p.real)) out.push(p);
    return out;
  };
  /** (Stage 7.7e) the host's containers swept by its pins (never throws) */
  const sweep = async (hostId: string): Promise<void> => {
    const pins = pinsOf(hostId);
    if (!pins.length || !d.containers) return;
    try {
      const r = await d.containers(hostId, pins);
      if (!r) return; // (not connected: its next connection)
      if (r.removed.length) d.log(`mcp: SSH host ${hostId}: removed ${r.removed.length} leftover container(s) (${r.removed.join(", ")})`);
      const left = (remembered.get(hostId) ?? []).filter((p) => r.retry?.includes(p.real));
      if (left.length) remembered.set(hostId, left); else remembered.delete(hostId);
    } catch (e) {
      d.log(`mcp: SSH host ${hostId}: its leftover containers could not be removed now (${errLine(e, 200)}); again at its next connection`);
    }
  };

  const runOnce = async (hostId: string): Promise<void> => {
    if (dockerDue.delete(hostId)) await sweep(hostId);
    if (!marked.has(hostId)) return;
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
      if (!marked.has(hostId) && !dockerDue.has(hostId)) return;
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
    mark: (hostId, o) => {
      if (o?.docker) { const had = remembered.get(hostId) ?? []; if (!had.some((p) => p.real === o.docker!.real)) remembered.set(hostId, [...had, o.docker]); }
      if (pinsOf(hostId).length) dockerDue.add(hostId);
      marked.add(hostId);
      tries.delete(hostId);
      kick(hostId);
    },
    // ((Stage 7.7e) every connection of a host with a docker server sweeps its containers)
    connected: (hostId) => { if (pinsOf(hostId).length) dockerDue.add(hostId); tries.delete(hostId); kick(hostId); },
    retry: () => { for (const h of [...marked]) kick(h); },
    hostGoing: async (hostId) => {
      try {
        await d.stopHost?.(hostId);
        // ((Stage 7.7e) the containers its servers' runs left, once they stopped: what a stop's own removal missed)
        dockerDue.delete(hostId);
        await sweep(hostId);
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
      remembered.delete(hostId);
      dockerDue.delete(hostId);
      const t = timers.get(hostId);
      if (t) { clearTimeout(t); timers.delete(hostId); }
    },
    marked: () => [...marked],
  };
}
