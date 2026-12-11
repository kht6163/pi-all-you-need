/**
 * The SSH hosts (Stage 3.9c, D161; the wiki's SSH remote projects design §4.1, §4.3): data/ssh/hosts.json (600 in a
 * 700 folder, written atomically) holding {v: 1, serverId, hosts: SshHost[]}. Changes run one at a time (exclusive, the
 * ProjectStore way: no check-then-act race between two adds of the same destination). A file that cannot be read or
 * does not have that shape makes the store unreadable: it lists no host, every change answers 503 ssh_unreadable, and
 * the file is never written over (the owner fixes or removes it).
 *
 * The checks of every field (SSH_ERRORS codes): checkDest (the destination rule; with the user field, no "user@" in it
 * too), checkUser, checkPort, checkName, checkRuntime, checkChannels, checkIdle, checkShell. A destination cannot be
 * changed (a new destination is a new host: the confirm dialog's summary is another one).
 *
 * (Stage 10.6v, D529) Two fields for a macOS host's login keychain (src/ssh/keychain.ts):
 * - `osPin`: the OS the first probe saw (setPlatform sets it once). A file from before it has none: a stored platform's
 *   OS is taken as the pin (a host stored as darwin is pinned darwin; another OS, that one; no platform, none until the
 *   next probe). A probe that says another OS later keeps the pin (and drops the trust); only the owner's edit moves it
 *   (acceptOs: the OS the last probe saw). keychainHost: pinned darwin and saying darwin.
 * - `keychainTrust` {at, target}: the owner said they trust the account (the keychain dialog's box; trustKeychain is
 *   called once such an answer unlocked). It counts (keychainTrusted) only for a keychainHost and while `target` is
 *   still the account (trustTarget: the destination, -l, -p and the approved summary's user, hostname and port); an
 *   approve that changes those drops it, so does another OS; the edit turns it off (keychainTrust false) and never on.
 */
import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "../home.ts";
import { destOk } from "./argv.ts";
import { SshError } from "./errors.ts";
import { refuse } from "../refusal.ts";
import {
  SSH_HOST_ID, SSH_HOST_NAME_MAX, SSH_LIMITS, SSH_OSES, SSH_RUNTIME_POSIX, SSH_RUNTIME_WIN32, SSH_SHELL_CHOICES, SSH_USER,
  type SshErrorCode, type SshHost, type SshResolveSummary, type SshShellChoice,
} from "./types.ts";
import { HEX64 } from "../ids.ts";

/** A stored host: the contract's SshHost and the summary the owner approved (shown again next to a changed one, §5.3). */
export type StoredHost = SshHost & { summary?: SshResolveSummary };

// ---- the field checks -------------------------------------------------------------------------------------------------

export function checkDest(d: unknown): string {
  if (!destOk(d)) throw refuse(SshError, "bad_dest", "not a destination ssh takes here (letters, digits and . _ @ : + -, at most one @, not starting with -)");
  return d;
}
export function checkUser(u: unknown, dest?: string): string | undefined {
  if (u === undefined || u === null || u === "") return undefined;
  if (typeof u !== "string" || !SSH_USER.test(u)) throw refuse(SshError, "bad_user", "not a login name ssh takes here");
  if (dest?.includes("@")) throw refuse(SshError, "bad_user", "the destination already names a user");
  return u;
}
export function checkPort(p: unknown): number | undefined {
  if (p === undefined || p === null || p === "") return undefined;
  if (!Number.isInteger(p) || (p as number) < 1 || (p as number) > 65535) throw refuse(SshError, "bad_port", "a port is 1-65535");
  return p as number;
}
export function checkName(n: unknown, dest: string): string {
  if (n === undefined || n === null || n === "") return dest.slice(dest.indexOf("@") + 1).slice(0, SSH_HOST_NAME_MAX);
  if (typeof n !== "string" || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(n) || !n.trim() || [...n].length > SSH_HOST_NAME_MAX) {
    throw refuse(SshError, "bad_host_name", `a name is 1-${SSH_HOST_NAME_MAX} characters without control characters`, { params: { max: SSH_HOST_NAME_MAX } });
  }
  return n.trim();
}
export function checkRuntime(r: unknown): string | undefined {
  if (r === undefined || r === null || r === "") return undefined;
  if (typeof r !== "string" || !(SSH_RUNTIME_POSIX.test(r) || SSH_RUNTIME_WIN32.test(r)) || r.split(/[\\/]/).includes("..")) throw refuse(SshError, "bad_runtime", "not an absolute runtime path of plain characters");
  return r;
}
const range = (v: unknown, code: SshErrorCode, lim: { min: number; max: number }): number | undefined => {
  if (v === undefined || v === null || v === "") return undefined;
  if (!Number.isInteger(v) || (v as number) < lim.min || (v as number) > lim.max) throw refuse(SshError, code, `${lim.min}-${lim.max}`, { params: { min: lim.min, max: lim.max } });
  return v as number;
};
export const checkChannels = (v: unknown) => range(v, "bad_channels", SSH_LIMITS.channels);
export const checkIdle = (v: unknown) => range(v, "bad_idle", SSH_LIMITS.idleMin);
/** (Stage 10.6r, D527) The keychain question's switch: false is stored, true and null clear it (asked: the default). */
export function checkKeychainAsk(v: unknown): false | undefined {
  if (v === true || v === null) return undefined;
  if (v === false) return false;
  throw refuse(SshError, "bad_keychain_ask", "keychainAsk is true or false");
}
/** (Stage 10.6v, D529) The edit turns the trust off only: false (or null) clears it; it is given in the keychain dialog alone. */
export function checkKeychainTrust(v: unknown): undefined {
  if (v === false || v === null) return undefined;
  throw refuse(SshError, "bad_keychain_trust", "keychainTrust is false (the trust is given in the keychain dialog)");
}
/** (Stage 10.6v, D529) A macOS host's keychain features: pinned darwin (the first OS seen) and saying darwin now. */
export const keychainHost = (h: Pick<SshHost, "osPin" | "platform"> | undefined): boolean => !!h && h.osPin === "darwin" && h.platform?.os === "darwin";
/** (Stage 10.6v, D529) The account a trust is for: the destination with -l and -p, and what the approved summary resolved them to. */
export const trustTarget = (h: StoredHost): string =>
  `${h.user ? `${h.user}@` : ""}${h.dest}${h.port ? `:${h.port}` : ""} = ${h.summary ? `${h.summary.user}@${h.summary.hostname}:${h.summary.port}` : "?"}`;
export function checkShell(s: unknown): SshShellChoice | undefined {
  if (s === undefined || s === null || s === "") return undefined;
  if (!(SSH_SHELL_CHOICES as readonly unknown[]).includes(s)) throw refuse(SshError, "bad_host_shell", "auto, bash, pwsh or powershell");
  return s as SshShellChoice;
}

/** What a request may set on a host (the add takes them all with dest; the edit the ones after dest). */
export type HostInput = { dest?: unknown; user?: unknown; port?: unknown; name?: unknown; runtime?: unknown; channels?: unknown; idleMin?: unknown; shell?: unknown };
export type HostEdit = { name?: unknown; runtime?: unknown; channels?: unknown; idleMin?: unknown; shell?: unknown; keychainAsk?: unknown; keychainTrust?: unknown; acceptOs?: unknown };

/** A stored host read back: every field checked again (a hand-edited file); undefined: the row is not one. */
function rowOf(x: any): StoredHost | undefined {
  try {
    if (!x || typeof x !== "object" || !SSH_HOST_ID.test(x.id) || typeof x.approved !== "string" || !HEX64.test(x.approved)) return undefined;
    const dest = checkDest(x.dest);
    const h: StoredHost = { id: x.id, name: checkName(x.name, dest), dest, approved: x.approved, createdAt: Number.isFinite(x.createdAt) ? x.createdAt : 0, addedBy: typeof x.addedBy === "string" ? x.addedBy.slice(0, 64) : "" };
    const user = checkUser(x.user, dest), port = checkPort(x.port), runtime = checkRuntime(x.runtime), channels = checkChannels(x.channels), idleMin = checkIdle(x.idleMin), shell = checkShell(x.shell);
    if (user !== undefined) h.user = user;
    if (port !== undefined) h.port = port;
    if (runtime !== undefined) h.runtime = runtime;
    if (channels !== undefined) h.channels = channels;
    if (idleMin !== undefined) h.idleMin = idleMin;
    if (shell !== undefined) h.shell = shell;
    if (x.keychainAsk === false) h.keychainAsk = false;
    const p = x.platform;
    if (p && typeof p === "object" && (SSH_OSES as readonly unknown[]).includes(p.os)) h.platform = p;
    if (x.summary && typeof x.summary === "object" && x.summary.hash === x.approved) h.summary = x.summary;
    // (Stage 10.6v, D529) the pin; a file from before it: the stored platform's OS
    if ((SSH_OSES as readonly unknown[]).includes(x.osPin)) h.osPin = x.osPin;
    else if (h.platform) h.osPin = h.platform.os;
    const kt = x.keychainTrust;
    if (kt && typeof kt === "object" && Number.isFinite(kt.at) && typeof kt.target === "string" && kt.target.length <= 600) h.keychainTrust = { at: kt.at, target: kt.target };
    return h;
  } catch { return undefined; }
}
/** What makes two hosts the same one: the destination with its login name and port (-l / -p). */
const sameTarget = (a: { dest: string; user?: string; port?: number }, b: { dest: string; user?: string; port?: number }) =>
  a.dest === b.dest && (a.user ?? "") === (b.user ?? "") && (a.port ?? 0) === (b.port ?? 0);
const SSH_FILE = "data/ssh/hosts.json";
const copy = (h: StoredHost): StoredHost => JSON.parse(JSON.stringify(h));
const newId = () => {
  const abc = "abcdefghijklmnopqrstuvwxyz0123456789";
  const b = randomBytes(10);
  return `h${[...b].map((x) => abc[x % abc.length]).join("")}`;
};

export class SshHosts {
  private hosts: StoredHost[] = [];
  /** +1 at every saved change (a host added, edited, approved, removed): the `rev` of GET /api/ssh and `event: ssh` */
  private revNo = 1;
  private serverId = "";
  /** true: the file is there but cannot be used (nothing listed, nothing written) */
  unreadable = false;
  /** (wave 7.6) Ids of rows load() skipped (they stay in the file until the next save): knownIds. */
  private skipped: string[] = [];
  private chain: Promise<unknown> = Promise.resolve();
  constructor(private o: { file: string; log?: (line: string) => void }) {}

  load(): void {
    this.hosts = [];
    this.skipped = [];
    this.unreadable = false;
    if (!existsSync(this.o.file)) { this.serverId = ""; return; }
    try {
      const doc = JSON.parse(readFileSync(this.o.file, "utf8"));
      if (!doc || doc.v !== 1 || !Array.isArray(doc.hosts) || typeof doc.serverId !== "string" || !/^[0-9a-f]{16}$/.test(doc.serverId)) throw new Error("not a hosts file");
      this.serverId = doc.serverId;
      for (const x of doc.hosts) {
        const h = rowOf(x);
        if (!h || this.hosts.some((y) => y.id === h.id || sameTarget(y, h))) {
          if (typeof x?.id === "string" && SSH_HOST_ID.test(x.id)) this.skipped.push(x.id);
          this.o.log?.(`ssh: a row of ${SSH_FILE} was skipped (not a host, or its id or destination taken)`);
          continue;
        }
        this.hosts.push(h);
      }
    } catch {
      this.unreadable = true;
      this.o.log?.(`ssh: ${SSH_FILE} cannot be read: no host is listed and the file is not written until it is fixed or removed`);
    }
  }
  rev(): number { return this.revNo; }
  list(): StoredHost[] { return this.hosts.map(copy); }
  /** (wave 7.6) Every host id the file holds, the skipped rows' too (the MCP routes' startup sweep keeps their servers). */
  knownIds(): string[] { return [...this.hosts.map((h) => h.id), ...this.skipped]; }
  get(id: string): StoredHost | undefined { const h = this.hosts.find((x) => x.id === id); return h && copy(h); }
  /** (Stage 10.6v, D529) When the owner said they trust the host's account, if that still counts (see the module comment). */
  keychainTrusted(id: string): number | undefined {
    const h = this.hosts.find((x) => x.id === id);
    return h && keychainHost(h) && h.keychainTrust && h.keychainTrust.target === trustTarget(h) ? h.keychainTrust.at : undefined;
  }
  /** (Stage 10.6v, D529) Saves the trust (an answer that carried it unlocked the keychain): keychain_unsupported unless a keychainHost. */
  trustKeychain(id: string, at: number): Promise<StoredHost> {
    return this.exclusive(() => {
      this.writable();
      const h = this.hosts.find((x) => x.id === id);
      if (!h) throw refuse(SshError, "no_such_host", "no such host");
      if (!keychainHost(h)) throw refuse(SshError, "keychain_unsupported", "this host has no login keychain piayn knows of");
      const n: StoredHost = { ...copy(h), keychainTrust: { at, target: trustTarget(h) } };
      this.save(this.hosts.map((x) => (x.id === id ? n : x)));
      return copy(n);
    });
  }
  /** The remote helper's cache folder name on every host (T11): made with the first host. */
  server(): string { return this.serverId; }

  /** Runs fn after every earlier change (one at a time). */
  exclusive<T>(fn: () => Promise<T> | T): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => {});
    return run;
  }

  private save(next: StoredHost[]): void {
    if (this.unreadable) throw refuse(SshError, "ssh_unreadable", `${SSH_FILE} cannot be read; fix or remove it`);
    if (!this.serverId) this.serverId = randomBytes(8).toString("hex");
    const dir = dirname(this.o.file);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    chmodSync(dir, 0o700);
    const doc = { v: 1 as const, serverId: this.serverId, hosts: next };
    writeFileAtomic(this.o.file, `${JSON.stringify(doc, null, 2)}\n`);
    this.hosts = next;
    this.revNo++;
  }
  private writable(): void { if (this.unreadable) throw refuse(SshError, "ssh_unreadable", `${SSH_FILE} cannot be read; fix or remove it`); }

  /** The checked fields of an add (throws the field's code); the destination's resolve comes after this. */
  static input(i: HostInput): Omit<SshHost, "id" | "approved" | "createdAt" | "addedBy" | "platform"> {
    const dest = checkDest(i.dest);
    const h: any = { dest, name: checkName(i.name, dest) };
    for (const [k, v] of Object.entries({ user: checkUser(i.user, dest), port: checkPort(i.port), runtime: checkRuntime(i.runtime), channels: checkChannels(i.channels), idleMin: checkIdle(i.idleMin), shell: checkShell(i.shell) })) if (v !== undefined) h[k] = v;
    return h;
  }

  /** Adds a host whose resolve hash the owner approved: 409 host_exists for a destination taken, too_many_hosts past the cap. */
  add(i: HostInput, o: { approved: string; addedBy: string; now?: number; summary?: SshResolveSummary }): Promise<StoredHost> {
    return this.exclusive(() => {
      this.writable();
      const f = SshHosts.input(i);
      const same = this.hosts.find((h) => sameTarget(h, f));
      if (same) throw refuse(SshError, "host_exists", "this destination is a host already", { params: { id: same.id, name: same.name } });
      if (this.hosts.length >= SSH_LIMITS.hosts) throw refuse(SshError, "too_many_hosts", `at most ${SSH_LIMITS.hosts} hosts`, { params: { max: SSH_LIMITS.hosts } });
      let id = newId();
      while (this.hosts.some((h) => h.id === id)) id = newId();
      const h: StoredHost = { id, ...f, approved: o.approved, createdAt: o.now ?? Date.now(), addedBy: o.addedBy.slice(0, 64), ...(o.summary ? { summary: o.summary } : {}) };
      this.save([...this.hosts, h]);
      return copy(h);
    });
  }
  /**
   * Edits what may change (name, runtime, channels, idle minutes, shell, keychainAsk); null clears an optional field.
   * (Stage 10.7g, SR8 S3) `seen`: the host as it was right before this edit (a copy, inside the edits' order: another
   * edit of it in between is not taken for this one's). (Stage 10.8n) `dry`: every check, nothing saved — the host as
   * this edit would leave it.
   */
  edit(id: string, e: HostEdit, seen?: (before: StoredHost) => void, o: { dry?: boolean } = {}): Promise<StoredHost> {
    return this.exclusive(() => {
      this.writable();
      const h = this.hosts.find((x) => x.id === id);
      if (!h) throw refuse(SshError, "no_such_host", "no such host");
      seen?.(copy(h));
      const n: any = { ...copy(h) };
      if ("name" in e) n.name = checkName(e.name, h.dest);
      const set = (k: string, v: unknown, f: (v: unknown) => unknown) => { if (!(k in e)) return; const c = f(v); if (c === undefined) delete n[k]; else n[k] = c; };
      set("runtime", e.runtime, checkRuntime);
      set("channels", e.channels, checkChannels);
      set("idleMin", e.idleMin, checkIdle);
      set("shell", e.shell, checkShell);
      set("keychainAsk", e.keychainAsk, checkKeychainAsk);
      set("keychainTrust", e.keychainTrust, checkKeychainTrust);
      // (Stage 10.6v, D529) the owner confirms the OS the host says it is now: the pin moves (the trust stays off)
      if ("acceptOs" in e) {
        if (e.acceptOs !== true) throw refuse(SshError, "bad_accept_os", "acceptOs is true");
        if (n.platform && n.osPin !== n.platform.os) { n.osPin = n.platform.os; delete n.keychainTrust; }
      }
      if (!o.dry) this.save(this.hosts.map((x) => (x.id === id ? n : x)));
      return copy(n);
    });
  }
  /** The owner approved a new resolve summary (after config_changed). */
  approve(id: string, hash: string, summary?: SshResolveSummary): Promise<StoredHost> { return this.patch(id, { approved: hash, ...(summary ? { summary } : {}) }); }
  /**
   * The last probe (3.9e). (Stage 10.6v, D529) The first one pins its OS; one that says another OS than the pin keeps the
   * pin and drops the keychain trust.
   */
  setPlatform(id: string, platform: SshHost["platform"]): Promise<StoredHost> { return this.patch(id, { platform }); }
  private patch(id: string, p: Partial<StoredHost>): Promise<StoredHost> {
    return this.exclusive(() => {
      this.writable();
      const h = this.hosts.find((x) => x.id === id);
      if (!h) throw refuse(SshError, "no_such_host", "no such host");
      const n: StoredHost = { ...copy(h), ...p };
      if (p.approved !== undefined && !p.summary) delete n.summary;
      if (p.platform) { n.osPin ??= p.platform.os; if (n.osPin !== p.platform.os) delete n.keychainTrust; }
      // (an approve that names another account: the trust was for that one)
      if (h.keychainTrust && trustTarget(n) !== trustTarget(h)) delete n.keychainTrust;
      this.save(this.hosts.map((x) => (x.id === id ? n : x)));
      return copy(n);
    });
  }
  /** Removes a host: 409 host_in_use {count} while remote projects use it (`count` runs inside the exclusive section). */
  remove(id: string, count: () => number): Promise<StoredHost> {
    return this.exclusive(() => {
      this.writable();
      const h = this.hosts.find((x) => x.id === id);
      if (!h) throw refuse(SshError, "no_such_host", "no such host");
      const n = count();
      if (n > 0) throw refuse(SshError, "host_in_use", "remote projects use this host: remove them first", { params: { count: n } });
      this.save(this.hosts.filter((x) => x.id !== id));
      return copy(h);
    });
  }
}
