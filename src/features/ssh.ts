/**
 * SSH hosts (Stage 3.9c, D161, D162; the wiki's SSH remote projects design §4.4): the switch `ssh` (49, default off),
 * Settings' API for the hosts and `event: ssh`. Registered by src/server.ts with route (one tree, /api/ssh); the front
 * checks (Host, peer, Origin, 415, 413, auth) run ahead of it unchanged. Auth off is allowed (Q11: a risk the owner
 * took; nothing here refuses it).
 *
 * Routes (JSON; a refusal is {error, code, params?} with the code's SSH_ERRORS status; answers go through maskDeep):
 * - GET  /api/ssh -> {enabled, auth ("off" | "token"), unreadable, publicKey: {type, sha256, file} | null, hosts:
 *        [host (no addedBy) + {state, reason?, params?, since, retryAt?, login?, projects, summary?}], questions (the
 *        open login questions), rev (the host list's), boot} (the switch off: the list with every state off).
 * - GET  /api/ssh/aliases -> {aliases}: the config's top-level Host names without a wildcard (no Include; 256 KiB).
 * - POST /api/ssh/resolve {dest, user?, port?} -> SshResolveSummary: `ssh -G` (no connection; no static check of the
 *        config before it since Stage 6.6c, D358).
 * - POST /api/ssh/hosts {dest, user?, port?, name?, runtime?, channels?, idleMin?, shell?, expect} -> 201 {ok, host}:
 *        resolved again, 409 ssh_stale unless the hash is `expect` (what the confirm dialog showed); a first connection
 *        starts in the background (its result comes as `event: ssh`).
 * - POST /api/ssh/hosts/<id> {name?, runtime?, channels?, idleMin?, shell?} -> {ok, host} (also with the switch off).
 * - POST /api/ssh/hosts/<id>/approve {expect} -> {ok, host}: a new summary after config_changed.
 * - POST /api/ssh/hosts/<id>/test -> {ok, status, host}: the latch and the backoff cleared, a connection (waited for);
 *        its start takes the cap below, and past it nothing is cleared (Stage 6.6u, D359).
 * - POST /api/ssh/hosts/<id>/disconnect -> {ok} (also off). POST /api/ssh/hosts/<id>/remove -> {ok} (also off;
 *        409 host_in_use {count} while remote projects use it; a connected one's run folder there reaped and removed
 *        first, Stage 11.8d).
 * - (3.9c2, D169) POST /api/ssh/hosts/<id>/scan -> {keys: [{host, type, sha256, known, previous?, source?}]} (the hops
 *        first; kept 5 minutes); /trust {keys: [sha256], replace?} -> the host (ssh_stale: not the last scan's, a changed
 *        key without replace; ssh_host_key_changed: the old key is in the owner's own known_hosts); /install-key
 *        {expect: the public key's sha256} -> {ok, key} (no_public_key, key_install_failed until 3.9e wires the installer).
 * - (Stage 6.8l, D366) POST /api/ssh/warm {hosts: [1-16 host ids]} -> {ok, started: [ids]} at once: each listed host
 *        that is idle starts its master in the background, quietly (src/ssh/transport.ts warm: no login question, a
 *        failure left for the next request; half the minute's budget below kept for requests); the switch off, an
 *        unknown or busy host: nothing. The page asks when a person is about to use a host (the project menu, a session).
 * - (3.9c2) POST /api/ssh/auth/<id> {answer} -> {ok} (one use, 1 KiB; 404 no_such_prompt), /cancel {} -> {ok}.
 *        `event: ssh-auth` {id, hostId, prompt, echo, expires} / {id, done: true} on both streams (never the answer).
 * - (Stage 10.6r, D527) a macOS host's login keychain (src/ssh/keychain.ts): a host's view and `event: ssh` carry
 *        {keychain: locked | unlocked | unknown, keychainTimeout?, keychainSleep?} for its live master; its question is an
 *        `event: ssh-auth` with kind keychain (prompt empty: the page's own words), in GET's questions too. The answer
 *        (same route, 1 KiB) waits for the unlock: {ok, keychain: unlocked}, or keychain_wrong_password {left} (the
 *        question stays), keychain_rate {retryInSec} (closed), keychain_bad_password (a newline, CR or NUL; stays),
 *        keychain_stale (its connection gone; closed), keychain_failed {code} (stays), ssh_busy; /cancel is [Later].
 *        POST /api/ssh/hosts/<id>/keychain {} -> {ok, id} (the open question's, else a new one: keychain_unsupported,
 *        keychain_not_connected, keychain_not_locked, keychain_rate); /keychain-check {} -> {ok, keychain}. The edit
 *        takes keychainAsk (true | false: whether a person's first request on a locked connection asks). The password is
 *        in no log line, event, answer or error: it goes to the host's security on stdin and nowhere else.
 * - (Stage 10.6v, D529) the owner's trust in the host's account and the OS pin (src/ssh/hosts.ts, src/ssh/keychain.ts):
 *        a host's view carries osPin (the first OS seen) and keychainTrustedAt (when the owner said they trust the
 *        account; the stored keychainTrust itself is not sent). Before the trust no question opens by itself and the
 *        answer needs {trust: true} (400 keychain_trust_needed, nothing sent); the trust is saved when such an answer
 *        unlocked. The keychain routes are a pinned darwin host's alone (else keychain_unsupported). The edit takes
 *        keychainTrust (false only: 400 bad_keychain_trust) and acceptOs (true: the pin moves to the OS the host says it
 *        is; 400 bad_accept_os). POST /api/ssh/hosts/<id>/keychain-lock {} -> {ok, keychain} ([Lock again]: the fixed
 *        lock-keychain on the live master; keychain_unsupported, keychain_not_connected, keychain_failed {code}). An
 *        unlocked view adds keychainSince and keychainChecked. (Stage 10.7h) A view of any state adds keychainEarlier when an
 *        earlier connection to the host was last seen unlocked (what was started on it may still read the keychain).
 * A host's answer (add, edit, approve, test, trust) is its view at the top level and as `host`.
 * - resolve, add, approve and 3.9c2's scan and install-key run the owner's config (-G, its Match exec), and so does every
 *        master start (-G, the master's ProxyCommand, a login on the remote), whatever asked for it: [test], the add's
 *        first connection, a request on a host a disconnect, an edit or the switch made startable again (Stage 6.6u,
 *        D359; src/ssh/transport.ts take): SSH_LIMITS.resolvePerMin a minute together, 429 resolve_rate {retryInSec}
 *        past it, before anything runs. One budget: it caps how often requests make this server run the owner's config,
 *        whichever way they ask (two would let a caller double it); a person's add, key check and test take five.
 * The switch off (409 ssh_off) refuses everything but the list, an edit, disconnect and remove.
 * `event: ssh` {hosts: [{id, state, reason?, since, retryAt?}], rev, boot} on both streams at every state change.
 * Logs name hosts and peers, never ssh's output beyond its first masked line (src/ssh/classify.ts stderrLine).
 * Nothing here imports src/server.ts or src/agent.ts.
 */
import { join } from "node:path";
import { userInfo } from "node:os";
import { maskDeep } from "../mask.ts";
import type { Backends } from "../backend.ts";
import type { ProjectStore } from "../projects.ts";
import { destOk } from "../ssh/argv.ts";
import { configAliases, readAliasesFile } from "../ssh/config-read.ts";
import { SshError } from "../ssh/errors.ts";
import { refusalReply, Refusal, refuse } from "../refusal.ts";
import { SshHosts, type StoredHost } from "../ssh/hosts.ts";
import { remoteHelperBundle } from "../ssh/helper-client.ts";
import { createSshRemote, type SshRemote } from "../ssh/remote.ts";
import { createSshTransport, sshEventText, type SshTransport } from "../ssh/transport.ts";
import { SSH_ENV, SSH_HOST_ID, SSH_LIMITS, SSH_PATHS, type SshHost } from "../ssh/types.ts";
import { registerExtension, type ExtensionSettings } from "./extensions.ts";
import type { Json, Log, RouteFn } from "./route.ts";
import { HEX64 } from "../ids.ts";

export const SSH_EXTENSION = "ssh";
registerExtension(SSH_EXTENSION, { order: 49, default: false }); // (Linux and macOS: Stage 10.5g, D519)

export type SshRouteDeps = {
  route: RouteFn; json: Json; log: Log;
  /** $PIAYN_HOME */
  home: string;
  extensions: Pick<ExtensionSettings, "isEnabled" | "onChange">;
  projects: Pick<ProjectStore, "listAll" | "get"> & Partial<Pick<ProjectStore, "setRemote">>;
  /** (Stage 3.9e1) the server's backends: a remote project's backend comes from here (absent: none, tests) */
  backends?: Pick<Backends, "setRemote">;
  /** the server's spill folder (a remote env's spill and temp files; default data/run/spill under home) */
  spillDir?: string;
  /** this server's own templates and skills (prompts.ts findGlobal): a remote project's slash commands add them */
  globalCommands?: () => import("../prompts.ts").CommandSet;
  /** (Stage 11.1b, D559) the owner's skill mode overrides of a project (skills/modes.ts) */
  skillModes?: (project?: string) => import("../skills/modes.ts").SkillOverrides;
  /** the server's auth mode (GET /api/ssh says it: the confirm dialog warns in auth off) */
  auth?: "off" | "token";
  /** Sends `data` as `event: <ev>` on every open SSE stream (src/server.ts streams). */
  notify?: (data: string, ev: string) => void;
  /** The server's environment (process.env by default). */
  env?: Record<string, string | undefined>;
  /** tests (in-process): the transport's options */
  transport?: { readyMs?: number; idleMs?: (h: SshHost) => number; channelWaitMs?: number; authMs?: number; now?: () => number };
};
/**
 * onHostRemoved (wave 7.6, D403): fn(id) after a host was removed (the MCP routes drop its servers). onHostRemoving
 * (Stage 7.7c, D406): fn(id) awaited before a connected host with no remote project is removed, at most REMOVING_MS (the
 * MCP routes stop its servers and remove MCP's folder there while it can still be reached). onHostEdited (Stage 10.7a,
 * D531): fn(id, the host before) after the owner's edit; it answers the ids of MCP servers whose approval that took
 * (the host's runtime is in their approval), named in the edit's answer as `mcpChanged`. onHostEditDry (Stage 10.8n):
 * fn(id, the host as the edit would leave it) for an edit asked first ({…, dry: true}: checked, nothing saved); it
 * answers the MCP servers whose approval that edit would take, by id and name (the answer's `mcpChanged`, `mcpNames`).
 */
export type SshFeature = {
  transport: SshTransport; hosts: SshHosts; remote: SshRemote; close: () => Promise<void>; onHostRemoved(fn: (id: string) => void): void;
  onHostRemoving(fn: (id: string) => Promise<void>): void;
  onHostEdited(fn: (id: string, before: StoredHost) => string[] | void): void;
  onHostEditDry(fn: (id: string, after: StoredHost) => { id: string; name: string }[]): void;
};
/** (Stage 7.7c) How long a host's removal waits for its onHostRemoving listeners. */
export const REMOVING_MS = 20_000;

const isObj = (x: unknown): x is Record<string, any> => !!x && typeof x === "object" && !Array.isArray(x);

export function registerSshRoutes(d: SshRouteDeps): SshFeature {
  const { route, json, log, extensions } = d;
  const env = d.env ?? process.env;
  // (Stage 3.9j, D172) the remote helper bundle, built now from the sources the server started with and pinned, whatever
  // the switch: what a host runs cannot change before a restart (a project at the piayn checkout, piayn developed in
  // piayn, was refused by the SSH guard before; since Stage 6.6a, D355, no project is compared, and since Stage 6.6c,
  // D358, there is no SSH guard at all)
  remoteHelperBundle().catch((e) => log(`ssh: cannot bundle the remote helper (SSH installs fail until a restart): ${e instanceof Error ? e.message : String(e)}`));
  const enabled = () => extensions.isEnabled(SSH_EXTENSION);
  const removedFns: ((id: string) => void)[] = [];
  const removingFns: ((id: string) => Promise<void>)[] = [];
  const editedFns: ((id: string, before: StoredHost) => string[] | void)[] = [];
  const editDryFns: ((id: string, after: StoredHost) => { id: string; name: string }[])[] = [];
  const hosts = new SshHosts({ file: join(d.home, SSH_PATHS.hosts), log: (l) => log(l) });
  hosts.load();
  const transport = createSshTransport({
    home: d.home, hosts, enabled, env, log: (l) => log(l),
    ...d.transport,
  });

  // (Stage 3.9e1) the remote projects: the transport's probe / reclaim / key installer, a backend per remote project, the
  // rows' checks; the store and the backends get them (without this a remote project is unavailable ssh_off)
  const remote = createSshRemote({ transport, hosts, projects: d.projects, enabled, log: (l) => log(l), spillDir: d.spillDir ?? join(d.home, "data", "run", "spill"), env, ...(d.globalCommands ? { globalCommands: d.globalCommands } : {}), ...(d.skillModes ? { skillModes: d.skillModes } : {}) });
  d.projects.setRemote?.({ check: (p) => remote.check(p), shown: (p) => remote.shown(p), retry: (p) => remote.retry(p), hostName: (id) => remote.hostName(id), display: (p) => remote.display(p), freshen: () => remote.freshen() });
  d.backends?.setRemote(remote);

  // event: ssh {hosts, rev, boot}: one per tick however many states changed in it (a failed or latched host's params
  // masked, Stage 6.6x, D361)
  // (also after a change of the list: its rev moved, so a tab reloads it)
  let queued = false;
  const eventNow = () => { const ev = transport.event(); return { ...ev, hosts: ev.hosts.map((h) => ({ ...h, ...remote.keychain.view(h.id) })) }; };
  const push = () => {
    if (queued) return;
    queued = true;
    queueMicrotask(() => { queued = false; d.notify?.(sshEventText(eventNow()), "ssh"); });
  };
  transport.onState(push);
  // (Stage 10.6r, D527) the macOS hosts' keychains: their fields in every host view and event, their questions with the logins'
  const kc = remote.keychain;
  kc.onChange(push);
  kc.onAuth((e) => d.notify?.(JSON.stringify(e), "ssh-auth"));
  extensions.onChange((v) => { if (v.id === SSH_EXTENSION) void transport.setEnabled(v.on); });
  // event: ssh-auth {id, hostId, prompt, echo, expires} / {id, done: true}: a login question for every tab (never its answer)
  transport.onAuth((e) => d.notify?.(JSON.stringify(e), "ssh-auth"));

  // resolve, add, approve, scan, install-key: the owner's config runs (-G, Match exec): one of SSH_LIMITS.resolvePerMin a
  // minute, the budget every master start takes too (the transport's, Stage 6.6u: see the module comment)
  const rate = () => transport.take();
  const remoteCount = (id: string) => d.projects.listAll().filter((p) => p.host === id).length;
  /** A host as the tab shows it: its fields, its state, its reason's params, how its master logged in, its projects. */
  const view = (h: StoredHost) => {
    const { addedBy: _peer, keychainTrust: _trust, ...rest } = h;
    const trustedAt = hosts.keychainTrusted(h.id);
    return { ...rest, ...transport.state(h.id)!, ...transport.detail(h.id), ...kc.view(h.id), ...(trustedAt !== undefined ? { keychainTrustedAt: trustedAt } : {}), id: h.id, projects: remoteCount(h.id) };
  };
  /** A host's answer: its view at the top (the UI's shape) and as `host`. */
  const hostAnswer = (h: StoredHost) => { const v = view(h); return { ok: true, ...v, host: v }; };
  const on = () => { if (!enabled()) throw refuse(SshError, "ssh_off", "SSH is off (Settings > Extensions)"); };
  const hostOf = (id: string) => { const h = hosts.get(id); if (!h) throw refuse(SshError, "no_such_host", "no such host"); return h; };
  const targetOf = (b: Record<string, any>) => {
    const f = SshHosts.input({ dest: b.dest, user: b.user, port: b.port });
    return { dest: f.dest, ...(f.user ? { user: f.user } : {}), ...(f.port ? { port: f.port } : {}) };
  };
  const expectOf = (b: Record<string, any>) => (typeof b.expect === "string" && HEX64.test(b.expect) ? b.expect : "");

  route("/api/ssh", { tree: true }, async ({ req, url, smallJson, peer }) => {
    const rest = url.pathname.slice("/api/ssh".length);
    const post = req.method === "POST";
    try {
      if (rest === "" || rest === "/") {
        if (req.method !== "GET") return json(405, { error: "method not allowed" });
        const ev = transport.event();
        const pub = await transport.publicKey().catch(() => undefined);
        return json(200, maskDeep({
          enabled: enabled(), auth: d.auth ?? "off", unreadable: hosts.unreadable, publicKey: pub ? { type: pub.type, sha256: pub.sha256, file: pub.file } : null,
          hosts: hosts.list().map(view), questions: [...transport.questions(), ...kc.questions()], rev: ev.rev, boot: ev.boot,
        }));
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
      if (rest === "/warm") {
        // (Stage 6.8l, D366) answered at once; the switch off or a host not idle: nothing (never a 4xx a page would log)
        const ids = Array.isArray(b.hosts) && b.hosts.length >= 1 && b.hosts.length <= 16 && b.hosts.every((x: unknown) => typeof x === "string" && SSH_HOST_ID.test(x)) ? [...new Set(b.hosts as string[])] : undefined;
        if (!ids) return json(...refusalReply(refuse(Refusal, "bad_json_body", "send {hosts: [1-16 host ids]}", { status: 400 }), "none"));
        const started = enabled() ? ids.filter((id) => transport.warm(id)) : [];
        if (started.length) log(`ssh: warming up ${started.map((id) => `"${hosts.get(id)?.name ?? id}"`).join(", ")} for ${peer ?? "?"}`);
        return json(200, { ok: true, started });
      }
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
        if (r.hash !== expectOf(b)) throw refuse(SshError, "ssh_stale", "the ssh config says something else now: look at the summary again");
        const h = await hosts.add(b, { approved: r.hash, addedBy: peer ?? "?", summary: r.summary });
        log(`ssh: host "${h.name}" (${h.id}) added by ${peer ?? "?"}`);
        // the first connection in the background: a person added it (a login question goes to the UI)
        void transport.connect(h.id, { interactive: true }).catch(() => {});
        push();
        return json(201, maskDeep(hostAnswer(h)));
      }
      const q = /^\/auth\/([A-Za-z0-9_-]{1,64})(\/cancel)?$/.exec(rest);
      if (q && kc.has(q[1]!)) {
        // (Stage 10.6r, D527) a keychain question: the answer goes to the host's security on stdin, nowhere else
        on();
        if (q[2]) {
          if (!kc.cancel(q[1]!)) throw refuse(SshError, "no_such_prompt", "that question is not open (answered, cancelled or expired)");
          return json(200, { ok: true });
        }
        const answer = b.answer;
        if (typeof answer !== "string") return json(...refusalReply(refuse(Refusal, "bad_json_body", "send {answer}: a string", { status: 400 }), "none"));
        // (Stage 10.6v, S1: counted without another copy of the password's bytes)
        if (Buffer.byteLength(answer, "utf8") > SSH_LIMITS.answerBytes) return json(...refusalReply(refuse(Refusal, "too_large", `an answer is at most ${SSH_LIMITS.answerBytes} bytes`, { status: 413 }), "none"));
        log(`ssh: a keychain password sent by ${peer ?? "?"}${b.trust === true ? " (the account trusted in the dialog)" : ""}`);
        return json(200, { ok: true, ...(await kc.answer(q[1]!, answer, b.trust === true)) });
      }
      if (q) {
        on();
        if (q[2]) {
          if (!transport.cancel(q[1]!)) throw refuse(SshError, "no_such_prompt", "that question is not open (answered, cancelled or expired)");
          log(`ssh: a login question cancelled by ${peer ?? "?"}`);
          return json(200, { ok: true });
        }
        const answer = b.answer;
        if (typeof answer !== "string" || /[\0\r\n]/.test(answer)) return json(...refusalReply(refuse(Refusal, "bad_json_body", "send {answer}: a string on one line", { status: 400 }), "none"));
        if (Buffer.byteLength(answer, "utf8") > SSH_LIMITS.answerBytes) return json(...refusalReply(refuse(Refusal, "too_large", `an answer is at most ${SSH_LIMITS.answerBytes} bytes`, { status: 413 }), "none"));
        if (!transport.answer(q[1]!, answer)) throw refuse(SshError, "no_such_prompt", "that question is not open (answered, cancelled or expired)");
        log(`ssh: a login question answered by ${peer ?? "?"}`);
        return json(200, { ok: true });
      }
      const m = /^\/hosts\/([^/]+)(?:\/([a-z-]+))?$/.exec(rest);
      if (!m || !SSH_HOST_ID.test(m[1]!)) throw refuse(SshError, "no_such_host", "no such host");
      const id = m[1]!, verb = m[2];
      if (verb === undefined) {
        // (Stage 10.7g, SR8 S3) the host right before this edit, read in the edits' order (not before an earlier one lands)
        let before = hostOf(id);
        if (b.dry !== undefined && typeof b.dry !== "boolean") return json(...refusalReply(refuse(Refusal, "bad_json_body", "dry: true or false", { status: 400 }), "none"));
        const fields = { ...("name" in b ? { name: b.name } : {}), ...("runtime" in b ? { runtime: b.runtime } : {}), ...("channels" in b ? { channels: b.channels } : {}), ...("idleMin" in b ? { idleMin: b.idleMin } : {}), ...("shell" in b ? { shell: b.shell } : {}), ...("keychainAsk" in b ? { keychainAsk: b.keychainAsk } : {}), ...("keychainTrust" in b ? { keychainTrust: b.keychainTrust } : {}), ...("acceptOs" in b ? { acceptOs: b.acceptOs } : {}) };
        // (Stage 10.8n, SR10 O3) asked first: the same checks, nothing saved, logged or sent; the MCP servers it would take
        if (b.dry === true) {
          const after = await hosts.edit(id, fields, undefined, { dry: true });
          const lost: { id: string; name: string }[] = [];
          for (const fn of editDryFns) { try { lost.push(...fn(id, after)); } catch (e) { log(`ssh: host ${id}: an edit's dry listener failed (${e instanceof Error ? e.message : String(e)})`); } }
          return json(200, maskDeep({ ok: true, dry: true, mcpChanged: lost.map((x) => x.id), mcpNames: lost.map((x) => x.name) }));
        }
        const h = await hosts.edit(id, fields, (was) => { before = was; });
        if ("keychainTrust" in b) log(`ssh: host "${h.name}" (${id}): the keychain trust turned off by ${peer ?? "?"}`);
        if ("acceptOs" in b) log(`ssh: host "${h.name}" (${id}): its OS (${h.osPin ?? "?"}) confirmed by ${peer ?? "?"}`);
        transport.edited(id);
        // (Stage 10.7a, D531) a runtime set, changed or cleared: the MCP servers whose approval it took
        const mcpChanged: string[] = [];
        for (const fn of editedFns) { try { mcpChanged.push(...(fn(id, before) ?? [])); } catch (e) { log(`ssh: host ${id}: an edit listener failed (${e instanceof Error ? e.message : String(e)})`); } }
        push();
        return json(200, maskDeep({ ...hostAnswer(h), ...(mcpChanged.length ? { mcpChanged } : {}) }));
      }
      if (verb === "approve") {
        on();
        const h = hostOf(id);
        rate();
        const r = await transport.resolve({ dest: h.dest, ...(h.user ? { user: h.user } : {}), ...(h.port ? { port: h.port } : {}) });
        if (r.hash !== expectOf(b)) throw refuse(SshError, "ssh_stale", "the ssh config says something else now: look at the summary again");
        const n = await hosts.approve(id, r.hash, r.summary);
        transport.edited(id);
        log(`ssh: host "${n.name}" (${id}): the new ssh config summary approved by ${peer ?? "?"}`);
        push();
        return json(200, maskDeep(hostAnswer(n)));
      }
      if (verb === "test") {
        on();
        hostOf(id);
        // (Stage 6.6u, D359) its start takes the budget (transport.ts connect: refused before the latch goes)
        const status = await transport.connect(id, { interactive: true });
        return json(200, maskDeep({ ...hostAnswer(hostOf(id)), status }));
      }
      if (verb === "scan") {
        on();
        hostOf(id);
        rate();
        const keys = await transport.scan(id);
        return json(200, maskDeep({ keys: keys.map((k) => ({ host: k.host, type: k.type, sha256: k.sha256, known: k.known, ...(k.previous ? { previous: k.previous, source: k.source } : {}) })) }));
      }
      if (verb === "trust") {
        on();
        const h = hostOf(id);
        const keys = Array.isArray(b.keys) && b.keys.length <= 16 && b.keys.every((k: unknown) => typeof k === "string" && k.length <= 120) ? (b.keys as string[]) : [];
        await transport.trust(id, keys, b.replace === true);
        log(`ssh: host "${h.name}" (${id}): ${keys.length} host key(s) trusted${b.replace === true ? " (replacing a changed one)" : ""} by ${peer ?? "?"}`);
        return json(200, maskDeep(hostAnswer(hostOf(id))));
      }
      if (verb === "install-key") {
        on();
        const h = hostOf(id);
        rate();
        const pub = await transport.installKey(id, typeof b.expect === "string" ? b.expect : "");
        log(`ssh: host "${h.name}" (${id}): the server user's public key ${pub.sha256} installed by ${peer ?? "?"}`);
        return json(200, { ok: true, key: { type: pub.type, sha256: pub.sha256 } });
      }
      if (verb === "keychain") {
        on();
        const h = hostOf(id);
        const qid = kc.ask(id);
        log(`ssh: host "${h.name}" (${id}): the keychain question for ${peer ?? "?"}`);
        return json(200, { ok: true, id: qid });
      }
      if (verb === "keychain-check") {
        on();
        hostOf(id);
        return json(200, { ok: true, keychain: await kc.check(id) });
      }
      if (verb === "keychain-lock") {
        // (Stage 10.6v, F2) [Lock again]
        on();
        const h = hostOf(id);
        const keychain = await kc.lock(id);
        log(`ssh: host "${h.name}" (${id}): the keychain locked again by ${peer ?? "?"}`);
        return json(200, { ok: true, keychain });
      }
      if (verb === "disconnect") {
        hostOf(id);
        await transport.disconnect(id);
        return json(200, { ok: true });
      }
      if (verb === "remove") {
        // (Stage 7.7c, D406) a connected host that can go: what lives there for it goes first, while it can be reached
        // (a host not connected keeps it: it is never connected for this)
        if (hosts.get(id) && remoteCount(id) === 0 && transport.state(id)?.state === "ready") {
          if (removingFns.length) {
            let t: ReturnType<typeof setTimeout> | undefined;
            const late = new Promise<void>((r) => { t = setTimeout(() => { log(`ssh: host ${id}: its removal stopped waiting for what lives there (${REMOVING_MS / 1000} s)`); r(); }, REMOVING_MS); });
            await Promise.race([Promise.allSettled(removingFns.map(async (fn) => fn(id))), late]);
            clearTimeout(t);
          }
          // (Stage 11.8d, D581's limit) then its run folder: what a killed helper of it left there ends
          await remote.reapHost(id);
        }
        const h = await hosts.remove(id, () => remoteCount(id));
        // (wave 7.6, D403) the host's MCP servers go first: their instances stop before its connection is forgotten
        for (const fn of removedFns) { try { fn(id); } catch (e) { log(`ssh: host ${id}: a removal listener failed (${e instanceof Error ? e.message : String(e)})`); } }
        await transport.forget(id);
        remote.forgetHost(id);
        push();
        log(`ssh: host "${h.name}" (${id}) removed by ${peer ?? "?"}`);
        return json(200, { ok: true });
      }
      return json(404, { error: "not found" });
    } catch (e) {
      if (e instanceof SshError) return json(...refusalReply(e));
      throw e;
    }
  });

  return {
    transport, hosts, remote, close: async () => { remote.stop(); await transport.close(); }, onHostRemoved: (fn) => { removedFns.push(fn); },
    onHostRemoving: (fn) => { removingFns.push(fn); },
    onHostEdited: (fn) => { editedFns.push(fn); },
    onHostEditDry: (fn) => { editDryFns.push(fn); },
  };
}
