/**
 * A macOS SSH host's login keychain (Stage 10.6r, D527; design .wt/notes/10.6/design-keychain.md): over SSH the login
 * keychain is locked for the connection (an SSH session is its own security session: the GUI login's unlock does not
 * reach it), so gh, git's credential helpers and every other tool that reads it fail ("User interaction is not
 * allowed"; gh's find-generic-password exits 36 without a word). piayn asks the owner for the Mac login password and
 * unlocks it on that connection; the password is never stored.
 *
 * - The probe: every darwin master, at the end of its probe (src/ssh/remote.ts), one short channel runs
 *   `/usr/bin/security show-keychain-info "$HOME/Library/Keychains/login.keychain-db"`: exit 0 unlocked (with its lock
 *   settings), 36 locked, 50 none (no login keychain: nothing shown), anything else or no answer in time unknown. Its
 *   answer belongs to that master (the transport's masterNo): a new connection is probed again, and starts locked.
 * - The question: one a host at a time (`event: ssh-auth` {id, hostId, kind: "keychain", prompt: "", echo: false,
 *   expires}: the dialog's words are the page's own, nothing the host or an agent wrote), opened by the first request
 *   with a person on a locked connection (the transport's interactive hook; once a connection; not when the host's
 *   keychainAsk is false or a login question is up), or by the card's button (POST /api/ssh/hosts/<id>/keychain);
 *   SSH_LIMITS.keychain.opensPerMin a host a minute. It closes when answered, cancelled ([Later]: not asked again on
 *   that connection), after askMs, or when its master is gone.
 * - The unlock: the answer goes from the request straight to the stdin of a short channel on the question's master
 *   (liveOpen: never a new master): `/usr/bin/security unlock-keychain "$HOME/…"` with `<password>\n` (security reads one
 *   line, at most stdinBytes), or for a longer one `/usr/bin/security -i` with `unlock-keychain -p "<V1>" "<V1 path>"\n`
 *   (quoteV1: security's own quoting). The password is in no argv here or there, no command string, no log, no event,
 *   no error and no state; its bytes are zeroed once written (the channel's retry copy too); "\n", "\r" and NUL are
 *   refused (they would end the line early). Only the exit code is read (the output is read and dropped): 51 wrong
 *   (wrongPer window: then the question closes, keychain_rate), 0 then show-keychain-info again decides (a login
 *   keychain may "unlock" with a wrong password when other factors exist: man security).
 * - Never registerSecret: the value goes nowhere an agent reads, and registering would keep it in memory for the
 *   server's life (D527).
 */
import { randomBytes } from "node:crypto";
import { userInfo } from "node:os";
import { RollingWindow } from "../rate.ts";
import { readCapped } from "./run.ts";
import { SshError } from "./errors.ts";
import type { SshHosts } from "./hosts.ts";
import type { SshTransport } from "./transport.ts";
import { SSH_LIMITS, type SshAuthEvent, type SshChannel, type SshChannelRequest, type SshKeychainView } from "./types.ts";

/** The program, by its absolute path (never PATH's: a project's `security` is not this). */
export const SECURITY = "/usr/bin/security";
/** The login keychain below the account's home (a relative path would be looked up in ~/Library/Keychains/). */
export const LOGIN_KEYCHAIN = "Library/Keychains/login.keychain-db";
/** The probe: the keychain's lock state and, unlocked, its settings (fixed: nothing in it varies). */
export const PROBE_COMMAND = `${SECURITY} show-keychain-info "$HOME/${LOGIN_KEYCHAIN}"`;
/** The unlock with the password on stdin (one line, at most SSH_LIMITS.keychain.stdinBytes bytes). */
export const UNLOCK_COMMAND = `${SECURITY} unlock-keychain "$HOME/${LOGIN_KEYCHAIN}"`;
/** The unlock of a longer password: security's own command line on stdin. */
export const SHELL_COMMAND = `${SECURITY} -i`;

/** A string as `security -i` reads one word: in double quotes, "\" and '"' escaped (KC0: both are escapes there). */
export const quoteV1 = (s: string): string => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
/** A password that can go on one line: no "\n", "\r" or NUL. */
export const passwordOk = (pw: string): boolean => !/[\0\r\n]/.test(pw);

/**
 * What goes to the host for a password: the command (fixed) and the bytes for its stdin (the caller writes them, then
 * zeroes them). `home`: the account's home as the probe found it (the -i form names the keychain's path itself).
 * Throws keychain_bad_password for a password with "\n", "\r" or NUL.
 */
export function unlockPayload(pw: string, home: string): { command: string; bytes: Uint8Array } {
  if (!passwordOk(pw)) throw new SshError("keychain_bad_password", "a password on one line");
  const enc = new TextEncoder();
  const raw = enc.encode(pw);
  try {
    if (raw.length <= SSH_LIMITS.keychain.stdinBytes) {
      const bytes = new Uint8Array(raw.length + 1);
      bytes.set(raw);
      bytes[raw.length] = 0x0a;
      return { command: UNLOCK_COMMAND, bytes };
    }
    return { command: SHELL_COMMAND, bytes: enc.encode(`unlock-keychain -p ${quoteV1(pw)} ${quoteV1(`${home.replace(/\/+$/, "")}/${LOGIN_KEYCHAIN}`)}\n`) };
  } finally { raw.fill(0); }
}

/** security's exit codes (an OSStatus' low byte; KC0's measures). */
export type SecurityExit = "ok" | "locked" | "no_item" | "no_keychain" | "wrong" | "timeout" | "other";
export function exitKind(code: number | null): SecurityExit {
  if (code === null) return "timeout";
  return ({ 0: "ok", 36: "locked", 44: "no_item", 50: "no_keychain", 51: "wrong" } as Record<number, SecurityExit>)[code] ?? "other";
}

/**
 * The settings in show-keychain-info's line (`Keychain "<path>" [lock-on-sleep] no-timeout|timeout=<N>s`): the auto-lock
 * seconds and the lock on sleep; {} when there is no such line.
 */
export function parseInfo(text: string): { timeoutSec?: number; sleep?: true } {
  const m = /^Keychain ".*" (lock-on-sleep )?(no-timeout|timeout=(\d{1,9})s)\s*$/m.exec(text);
  if (!m) return {};
  return { ...(m[3] ? { timeoutSec: Number(m[3]) } : {}), ...(m[1] ? { sleep: true as const } : {}) };
}

type State = "locked" | "unlocked" | "unknown" | "none";
type View = { master: number; state: State; home: string; timeoutSec?: number; sleep?: true; checkedAt: number; asked: boolean; checking?: boolean };
type Ask = { ev: Extract<SshAuthEvent, { echo: boolean }>; master: number; timer: ReturnType<typeof setTimeout>; busy: boolean };

export type KeychainOptions = {
  transport: SshTransport;
  hosts: SshHosts;
  log: (line: string) => void;
  /** the server's environment: the tests' self switch (a test host that is this account is never probed) */
  env?: Record<string, string | undefined>;
  now?: () => number;
};
export type Keychain = {
  /** The probe on a darwin master that just came up (its channels: `open`); never throws. */
  probe(hostId: string, master: number, home: string, open: (req: SshChannelRequest) => Promise<SshChannel>): Promise<void>;
  /** The host's keychain fields for its live master ({}: none). */
  view(hostId: string): SshKeychainView;
  /** A view changed (event: ssh). */
  onChange(cb: () => void): () => void;
  /** event: ssh-auth (its questions). */
  onAuth(cb: (e: SshAuthEvent) => void): () => void;
  questions(): Extract<SshAuthEvent, { echo: boolean }>[];
  has(id: string): boolean;
  /** Opens the host's question (or answers the open one's id); throws keychain_* / no_such_host. */
  ask(hostId: string): string;
  /** The password for question `id`: unlocked, or throws (see the API in src/features/ssh.ts). */
  answer(id: string, password: string): Promise<{ keychain: "unlocked" }>;
  cancel(id: string): boolean;
  /** show-keychain-info again on the live master. */
  check(hostId: string): Promise<"locked" | "unlocked" | "unknown">;
  /** A removed host. */
  forget(hostId: string): void;
  close(): void;
};

/** Reads a security call's output (both streams, at most outBytes each) and its exit; null: no exit in `ms` (killed). */
async function finish(ch: SshChannel, ms: number): Promise<{ code: number | null; text: string }> {
  let timedOut = false;
  const t = setTimeout(() => { timedOut = true; ch.kill(); }, ms);
  const cut = ch.exited.then(() => Bun.sleep(1000));
  const max = SSH_LIMITS.keychain.outBytes;
  const [out, err, done] = await Promise.all([readCapped(ch.stdout, max, cut), readCapped(ch.stderr, max, cut), ch.exited]);
  clearTimeout(t);
  const dec = new TextDecoder();
  return { code: timedOut ? null : done.code, text: `${dec.decode(out.bytes)}\n${dec.decode(err.bytes)}` };
}

export function createKeychain(o: KeychainOptions): Keychain {
  const t = o.transport;
  const now = o.now ?? Date.now;
  const env = o.env ?? process.env;
  const L = SSH_LIMITS.keychain;
  const views = new Map<string, View>();
  const asks = new Map<string, Ask>();
  const wrong = new Map<string, RollingWindow>();
  const opens = new Map<string, RollingWindow>();
  const changeFns = new Set<() => void>();
  const authFns = new Set<(e: SshAuthEvent) => void>();
  const nameOf = (id: string) => o.hosts.get(id)?.name ?? id;
  const say = (id: string, text: string) => o.log(`[ssh ${nameOf(id)}] keychain: ${text}`);
  const changed = () => { for (const fn of changeFns) { try { fn(); } catch {} } };
  const emit = (e: SshAuthEvent) => { for (const fn of authFns) { try { fn(e); } catch {} } };
  const windowOf = (m: Map<string, RollingWindow>, id: string, max: number, ms: number) => { let w = m.get(id); if (!w) { w = new RollingWindow(max, ms); m.set(id, w); } return w; };
  /** the view of the host's live master (undefined: none, or another master's) */
  const liveView = (id: string): View | undefined => { const v = views.get(id); const m = t.masterNo(id); return v && m !== undefined && v.master === m ? v : undefined; };
  const askOf = (hostId: string) => [...asks.values()].find((a) => a.ev.hostId === hostId);
  const close = (id: string) => {
    const a = asks.get(id);
    if (!a) return;
    asks.delete(id);
    clearTimeout(a.timer);
    emit({ id, done: true });
  };
  // a master gone (the host left ready): its question closes (its view stays, as the last connection's: shown no more)
  const unsub = t.onState((s) => {
    if (s.state === "ready") return;
    const a = askOf(s.id);
    if (a) close(a.ev.id);
  });
  /** The live master's view, else the refusal: no login keychain known (not macOS, none there), or not connected. */
  const liveOrThrow = (hostId: string): View => {
    const h = o.hosts.get(hostId);
    if (!h) throw new SshError("no_such_host", "no such host");
    const v = views.get(hostId);
    if (v?.state === "none" || (!v && h.platform?.os !== "darwin")) throw new SshError("keychain_unsupported", "this host has no login keychain piayn knows of");
    const lv = liveView(hostId);
    if (!lv) throw new SshError("keychain_not_connected", "the host is not connected");
    if (lv.state === "none") throw new SshError("keychain_unsupported", "this host has no login keychain piayn knows of");
    return lv;
  };

  /** show-keychain-info on `open`'s master: the state and settings (never throws). */
  const look = async (open: (req: SshChannelRequest) => Promise<SshChannel>): Promise<{ state: State; timeoutSec?: number; sleep?: true }> => {
    let r: { code: number | null; text: string };
    try {
      const ch = await open({ command: PROBE_COMMAND, kind: "short" });
      ch.end();
      r = await finish(ch, L.probeMs);
    } catch { return { state: "unknown" }; }
    const k = exitKind(r.code);
    if (k === "ok") return { state: "unlocked", ...parseInfo(r.text) };
    return { state: k === "locked" ? "locked" : k === "no_keychain" ? "none" : "unknown" };
  };
  const setView = (hostId: string, v: View) => {
    const before = JSON.stringify(api.view(hostId));
    views.set(hostId, v);
    if (JSON.stringify(api.view(hostId)) !== before) changed();
  };

  const openAsk = (hostId: string, v: View, auto: boolean): string => {
    const t0 = now();
    const w = windowOf(opens, hostId, L.opensPerMin, 60_000);
    if (w.full(t0)) throw new SshError("keychain_rate", "too many keychain questions a minute", { retryInSec: w.retryAfterSec(t0) });
    w.add(t0);
    v.asked = true;
    const id = randomBytes(12).toString("hex");
    const ev = { id, hostId, kind: "keychain" as const, prompt: "", echo: false, expires: t0 + L.askMs };
    const timer = setTimeout(() => close(id), L.askMs);
    asks.set(id, { ev, master: v.master, timer, busy: false });
    say(hostId, auto ? "locked: asked for the password" : "asked for the password");
    emit(ev);
    return id;
  };

  const api: Keychain = {
    probe: async (hostId, master, home, open) => {
      // (tests: a host that is this server's own account — the private sshd on a Mac — is not probed: its keychain is the runner's)
      if (env.PIAYN_SSH_SELF === "allow" && home === userInfo().homedir) return;
      const r = await look(open);
      views.set(hostId, { master, state: r.state, home, ...(r.timeoutSec !== undefined ? { timeoutSec: r.timeoutSec } : {}), ...(r.sleep ? { sleep: r.sleep } : {}), checkedAt: now(), asked: false });
      if (r.state !== "none") say(hostId, r.state);
    },
    view: (hostId) => {
      const v = liveView(hostId);
      if (!v || v.state === "none") return {};
      return { keychain: v.state, ...(v.state === "unlocked" && v.timeoutSec !== undefined ? { keychainTimeout: v.timeoutSec } : {}), ...(v.state === "unlocked" && v.sleep ? { keychainSleep: true as const } : {}) };
    },
    onChange: (cb) => { changeFns.add(cb); return () => { changeFns.delete(cb); }; },
    onAuth: (cb) => { authFns.add(cb); return () => { authFns.delete(cb); }; },
    questions: () => [...asks.values()].map((a) => a.ev),
    has: (id) => asks.has(id),
    ask: (hostId) => {
      const lv = liveOrThrow(hostId);
      const open = askOf(hostId);
      if (open) return open.ev.id;
      if (lv.state === "unlocked") throw new SshError("keychain_not_locked", "the keychain is unlocked on this connection");
      const t0 = now();
      const w = wrong.get(hostId);
      if (w?.full(t0)) throw new SshError("keychain_rate", "too many wrong passwords", { retryInSec: w.retryAfterSec(t0) });
      return openAsk(hostId, lv, false);
    },
    answer: async (id, password) => {
      const a = asks.get(id);
      if (!a) throw new SshError("no_such_prompt", "that question is not open (answered, cancelled or expired)");
      if (a.busy) throw new SshError("ssh_busy", "an answer to this question is being tried");
      const hostId = a.ev.hostId;
      const v = views.get(hostId);
      if (!v || v.master !== a.master || t.masterNo(hostId) !== a.master) { close(id); throw new SshError("keychain_stale", "the connection the question was for is gone"); }
      // (throws keychain_bad_password before anything runs; the question stays)
      const p = unlockPayload(password, v.home);
      a.busy = true;
      try {
        let ch: SshChannel;
        try { ch = await t.liveOpen(hostId, a.master, { command: p.command, kind: "short" }); } catch (e) {
          if (e instanceof SshError && e.code === "ssh_stale") { close(id); throw new SshError("keychain_stale", "the connection the question was for is gone"); }
          throw e;
        }
        try { await ch.write(p.bytes); } finally { p.bytes.fill(0); }
        ch.end();
        const r = await finish(ch, L.unlockMs);
        // (its connection ended meanwhile: whatever security said is that connection's, gone with it)
        if (t.masterNo(hostId) !== a.master) { close(id); say(hostId, "its connection ended during the unlock"); throw new SshError("keychain_stale", "the connection the question was for is gone"); }
        const k = exitKind(r.code);
        if (k === "wrong") {
          const t0 = now();
          const w = windowOf(wrong, hostId, L.wrong, L.wrongWindowMs);
          w.add(t0);
          say(hostId, "wrong password");
          if (w.full(t0)) {
            close(id);
            say(hostId, `${L.wrong} wrong passwords: no question for a while`);
            throw new SshError("keychain_rate", "too many wrong passwords", { retryInSec: w.retryAfterSec(t0) });
          }
          throw new SshError("keychain_wrong_password", "the password is not the keychain's", { left: L.wrong - w.count(t0) });
        }
        if (k !== "ok") {
          say(hostId, `failed (${r.code === null ? "no answer in time" : `code ${r.code}`})`);
          throw new SshError("keychain_failed", "security could not unlock the keychain", { code: r.code });
        }
        // a login keychain may say yes to a wrong password when it has other unlock factors (man security): look again
        const again = await look((req) => t.liveOpen(hostId, a.master, req));
        if (views.get(hostId) === v) setView(hostId, { ...v, state: again.state === "none" ? "unknown" : again.state, ...(again.timeoutSec !== undefined ? { timeoutSec: again.timeoutSec } : { timeoutSec: undefined }), ...(again.sleep ? { sleep: true as const } : { sleep: undefined }), checkedAt: now() });
        if (again.state !== "unlocked") {
          say(hostId, `failed (still ${again.state})`);
          throw new SshError("keychain_failed", "the keychain is still locked", { code: 0 });
        }
        close(id);
        say(hostId, "unlocked");
        return { keychain: "unlocked" };
      } finally { a.busy = false; }
    },
    cancel: (id) => {
      const a = asks.get(id);
      if (!a) return false;
      close(id);
      say(a.ev.hostId, "question put off");
      return true;
    },
    check: async (hostId) => {
      const v = liveOrThrow(hostId);
      const r = await look((req) => t.liveOpen(hostId, v.master, req));
      const state = r.state === "none" ? "unknown" : r.state;
      if (views.get(hostId) === v) setView(hostId, { ...v, state, timeoutSec: r.timeoutSec, sleep: r.sleep, checkedAt: now() });
      return state;
    },
    forget: (hostId) => {
      const a = askOf(hostId);
      if (a) close(a.ev.id);
      views.delete(hostId);
      wrong.delete(hostId);
      opens.delete(hostId);
    },
    close: () => { unsub(); for (const id of [...asks.keys()]) close(id); },
  };

  // a request with a person on a ready host (the transport's hook): the connection's first one asks once when its
  // keychain is locked; one past an unlocked keychain's auto-lock time looks again (the card shows it, nobody is asked)
  t.setInteractive((hostId) => {
    const v = liveView(hostId);
    if (!v) return;
    if (v.state === "unlocked" && v.timeoutSec !== undefined && !v.checking && now() - v.checkedAt > v.timeoutSec * 1000) {
      v.checking = true;
      void look((req) => t.liveOpen(hostId, v.master, req)).then((r) => {
        v.checking = false;
        if (views.get(hostId) !== v || r.state === "unknown" || r.state === "none") return;
        // (locked again: shown on the card; not asked again on this connection)
        setView(hostId, { ...v, state: r.state, timeoutSec: r.timeoutSec, sleep: r.sleep, checkedAt: now(), asked: true });
        if (r.state === "locked") say(hostId, "locked again (its auto-lock time passed)");
      });
      return;
    }
    if (v.state !== "locked" || v.asked || askOf(hostId) || o.hosts.get(hostId)?.keychainAsk === false) return;
    if (t.questions().some((q) => q.hostId === hostId)) return;
    const t0 = now();
    if (wrong.get(hostId)?.full(t0) || windowOf(opens, hostId, L.opensPerMin, 60_000).full(t0)) return;
    try { openAsk(hostId, v, true); } catch {}
  });
  return api;
}
