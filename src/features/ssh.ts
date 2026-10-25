/**
 * SSH hosts (Stage 3.9c, D161, D162; the wiki's SSH remote projects design §4.4): the switch `ssh` (49, default off),
 * Settings' API for the hosts and `event: ssh`. Registered by src/server.ts with route (one tree, /api/ssh); the front
 * checks (Host, peer, Origin, 415, 413, auth) run ahead of it unchanged. Auth off is allowed (Q11: a risk the owner
 * took; nothing here refuses it).
 *
 * Routes (JSON; a refusal is {error, code, params?} with the code's SSH_ERRORS status; answers go through maskDeep):
 * - GET  /api/ssh -> {enabled, unreadable, hosts: [host + {state, reason?, since, retryAt?, projects}], rev, boot}
 *        (the switch off: the list with every state off).
 * - GET  /api/ssh/aliases -> {aliases}: the config's top-level Host names without a wildcard (no Include; 256 KiB).
 * - POST /api/ssh/resolve {dest, user?, port?} -> SshResolveSummary: the guard, then `ssh -G` (no connection).
 * - POST /api/ssh/hosts {dest, user?, port?, name?, runtime?, channels?, idleMin?, shell?, expect} -> 201 {ok, host}:
 *        resolved again, 409 ssh_stale unless the hash is `expect` (what the confirm dialog showed); a first connection
 *        starts in the background (its result comes as `event: ssh`).
 * - POST /api/ssh/hosts/<id> {name?, runtime?, channels?, idleMin?, shell?} -> {ok, host} (also with the switch off).
 * - POST /api/ssh/hosts/<id>/approve {expect} -> {ok, host}: a new summary after config_changed.
 * - POST /api/ssh/hosts/<id>/test -> {ok, status, host}: the latch and the backoff cleared, a connection (waited for).
 * - POST /api/ssh/hosts/<id>/disconnect -> {ok} (also off). POST /api/ssh/hosts/<id>/remove -> {ok} (also off;
 *        409 host_in_use {count} while remote projects use it).
 * - resolve, add, approve (and 3.9c2's scan) run the owner's config: SSH_LIMITS.resolvePerMin a minute together, 429
 *        resolve_rate {retryInSec} past it.
 * The switch off (409 ssh_off) refuses everything but the list, an edit, disconnect and remove.
 * `event: ssh` {hosts: [{id, state, reason?, since, retryAt?}], rev, boot} on both streams at every state change.
 * Logs name hosts and peers, never ssh's output beyond its first masked line (src/ssh/classify.ts stderrLine).
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { resolve as resolvePath, join } from "node:path";
import { userInfo } from "node:os";
import { maskDeep } from "../mask.ts";
import type { ProjectStore } from "../projects.ts";
import { destOk } from "../ssh/argv.ts";
import { configAliases, readAliasesFile } from "../ssh/config-scan.ts";
import { SshError } from "../ssh/errors.ts";
import { SshHosts } from "../ssh/hosts.ts";
import { createSshTransport, type SshTransport } from "../ssh/transport.ts";
import { SSH_ENV, SSH_HOST_ID, SSH_LIMITS, SSH_PATHS, type SshHost } from "../ssh/types.ts";
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";

export const SSH_EXTENSION = "ssh";
registerExtension(SSH_EXTENSION, { order: 49, default: false });

export type SshRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  /** $PIAYN_HOME */
  home: string;
  extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">;
  projects: Pick<ProjectStore, "list" | "listAll">;
  /** Sends `data` as `event: <ev>` on every open SSE stream (src/server.ts streams). */
  notify?: (data: string, ev: string) => void;
  /** The server's environment (process.env by default). */
  env?: Record<string, string | undefined>;
  /** tests (in-process): the transport's options */
  transport?: { readyMs?: number; idleMs?: (h: SshHost) => number; channelWaitMs?: number; setpriv?: string | null; now?: () => number };
};
export type SshFeature = { transport: SshTransport; hosts: SshHosts; close: () => Promise<void> };

/** The piayn checkout this server runs from (the guard's app folder: the remote helper bundle's source). */
const APP_DIR = resolvePath(import.meta.dir, "..", "..");

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);

export function registerSshRoutes(d: SshRouteDeps): SshFeature {
  const { route, json, log, extensions } = d;
  const env = d.env ?? process.env;
  const enabled = () => extensions.isEnabled(SSH_EXTENSION);
  const hosts = new SshHosts({ file: join(d.home, SSH_PATHS.hosts), log: (l) => log(l) });
  hosts.load();
  const transport = createSshTransport({
    home: d.home, appDir: APP_DIR, hosts, enabled, env, log: (l) => log(l),
    // the guard's projects: the local ones only (a remote project's path is not this machine's, §5.6)
    projects: () => d.projects.list().map((p) => ({ path: p.path, name: p.name })),
    ...d.transport,
  });

  // event: ssh {hosts, rev, boot}: one per tick however many states changed in it
  let queued = false;
  transport.onState(() => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; d.notify?.(JSON.stringify(transport.event()), "ssh"); });
  });
  extensions.onChange((v) => { if (v.id === SSH_EXTENSION) void transport.setEnabled(v.on); });

  // resolve, add, approve, scan: the owner's config runs (Match exec): SSH_LIMITS.resolvePerMin a minute
  const calls: number[] = [];
  const rate = () => {
    const t = Date.now();
    while (calls.length && calls[0]! <= t - 60_000) calls.shift();
    if (calls.length >= SSH_LIMITS.resolvePerMin) throw new SshError("resolve_rate", "too many ssh config reads a minute", { retryInSec: Math.max(1, Math.ceil((calls[0]! + 60_000 - t) / 1000)) });
    calls.push(t);
  };
  const remoteCount = (id: string) => d.projects.listAll().filter((p) => p.host === id).length;
  const view = (h: SshHost) => {
    const { addedBy: _peer, ...rest } = h;
    return { ...rest, ...transport.state(h.id)!, id: h.id, projects: remoteCount(h.id) };
  };
  const on = () => { if (!enabled()) throw new SshError("ssh_off", "SSH is off (Settings > Extensions)"); };
  const hostOf = (id: string) => { const h = hosts.get(id); if (!h) throw new SshError("no_such_host", "no such host"); return h; };
  const targetOf = (b: Record<string, any>) => {
    const f = SshHosts.input({ dest: b.dest, user: b.user, port: b.port });
    return { dest: f.dest, ...(f.user ? { user: f.user } : {}), ...(f.port ? { port: f.port } : {}) };
  };
  const expectOf = (b: Record<string, any>) => (typeof b.expect === "string" && /^[0-9a-f]{64}$/.test(b.expect) ? b.expect : "");

  route("/api/ssh", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const rest = url.pathname.slice("/api/ssh".length);
    const post = req.method === "POST";
    try {
      if (rest === "" || rest === "/") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const ev = transport.event();
        return json(200, maskDeep({ enabled: enabled(), unreadable: hosts.unreadable, hosts: hosts.list().map(view), rev: ev.rev, boot: ev.boot }));
      }
      if (rest === "/aliases") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        on();
        const cfg = env[SSH_ENV.config];
        const text = readAliasesFile(cfg && cfg.startsWith("/") ? cfg : join(userInfo().homedir, ".ssh", "config"));
        return json(200, maskDeep({ aliases: text === null ? [] : configAliases(text, destOk) }));
      }
      if (!post) return json(405, { error: "method not allowed" });
      const { body, error } = await smallJson(4096);
      if (error) return error;
      const b = isObj(body) ? body : {};
      if (rest === "/resolve") {
        on();
        const t = targetOf(b);
        rate();
        const r = await transport.resolve(t);
        return json(200, maskDeep(r.summary));
      }
      if (rest === "/hosts") {
        on();
        SshHosts.input(b); // every field checked before the config runs
        rate();
        const r = await transport.resolve(targetOf(b));
        if (r.hash !== expectOf(b)) throw new SshError("ssh_stale", "the ssh config says something else now: look at the summary again");
        const h = await hosts.add(b, { approved: r.hash, addedBy: peer ?? "?" });
        log(`ssh: host "${h.name}" (${h.id}) added by ${peer ?? "?"}`);
        void transport.connect(h.id).catch(() => {});
        return json(201, maskDeep({ ok: true, host: view(h) }));
      }
      const m = /^\/hosts\/([^/]+)(?:\/([a-z-]+))?$/.exec(rest);
      if (!m || !SSH_HOST_ID.test(m[1]!)) return json(404, { error: "no such host", code: "no_such_host" });
      const id = m[1]!, verb = m[2];
      if (verb === undefined) {
        hostOf(id);
        const h = await hosts.edit(id, { ...("name" in b ? { name: b.name } : {}), ...("runtime" in b ? { runtime: b.runtime } : {}), ...("channels" in b ? { channels: b.channels } : {}), ...("idleMin" in b ? { idleMin: b.idleMin } : {}), ...("shell" in b ? { shell: b.shell } : {}) });
        transport.edited(id);
        return json(200, maskDeep({ ok: true, host: view(h) }));
      }
      if (verb === "approve") {
        on();
        const h = hostOf(id);
        rate();
        const r = await transport.resolve({ dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) });
        if (r.hash !== expectOf(b)) throw new SshError("ssh_stale", "the ssh config says something else now: look at the summary again");
        const n = await hosts.approve(id, r.hash);
        transport.edited(id);
        log(`ssh: host "${n.name}" (${id}): the new ssh config summary approved by ${peer ?? "?"}`);
        return json(200, maskDeep({ ok: true, host: view(n) }));
      }
      if (verb === "test") {
        on();
        hostOf(id);
        const status = await transport.connect(id, { interactive: true });
        return json(200, maskDeep({ ok: true, status, host: view(hostOf(id)) }));
      }
      if (verb === "disconnect") {
        hostOf(id);
        await transport.disconnect(id);
        return json(200, { ok: true });
      }
      if (verb === "remove") {
        const h = await hosts.remove(id, () => remoteCount(id));
        await transport.forget(id);
        log(`ssh: host "${h.name}" (${id}) removed by ${peer ?? "?"}`);
        return json(200, { ok: true });
      }
      return json(404, { error: "not found" });
    } catch (e) {
      if (e instanceof SshError) return json(e.status, maskDeep(e.body()));
      throw e;
    }
  });

  return { transport, hosts, close: () => transport.close() };
}
