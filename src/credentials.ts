// Built-in provider credentials: $PIAYN_HOME/data/credentials.json (mode 600, atomic writes), the same shape as Pi's
// ~/.pi/agent/auth.json: Record<providerId, {type: "api_key", key?, env?} | {type: "oauth", access, refresh, expires, ...}>.
// pi-ai's Models reads and writes it through the CredentialStore interface: login() and every OAuth refresh rotation go
// through modify(). Every value that enters the store (file load, modify result) is registered for masking first.
// No value is ever logged, returned by list(), or put into an error message.
import { readFileSync, statSync } from "node:fs";
import type { Credential, CredentialInfo, CredentialStore, AuthOperationOptions } from "@earendil-works/pi-ai";
import { operationSignal, raceWithAbortSignal } from "@earendil-works/pi-ai/utils/abort";
import { writeFileAtomic } from "./home.ts";
import { registerSecret } from "./mask.ts";
import { refuse, Refusal } from "./refusal.ts";

/** The sign-in codes (credentials.ts, registry.ts, login-flow.ts) with their HTTP status (else 400; src/server.ts LOGIN_STATUS). */
export const LOGIN_ERRORS = {
  unknown_provider: { status: 404 }, flow_gone: { status: 404 }, prompt_gone: { status: 404 },
  login_unsupported: { status: 400 }, empty_answer: { status: 400 }, bad_answer: { status: 400 }, bad_field: { status: 400 },
  login_busy: { status: 409 },
  credentials_corrupt: { status: 500 }, credentials_fs: { status: 500 },
  login_timeout: {}, login_cancelled: {},
} as const;
export type LoginErrorCode = keyof typeof LOGIN_ERRORS;
/** An error with a stable code the HTTP layer maps to `{error, code}` (client: t("err." + code)). Never holds values. */
export class LoginError extends Refusal {
  static override statuses = LOGIN_ERRORS;
  static override status = 400;
  static override mask = "message" as const;
  declare readonly code: LoginErrorCode;
  override name = "LoginError";
}
/** credentials.json exists but cannot be used (unparsable, not an object, over the size cap). Never overwritten. */
export class CredentialsCorrupt extends LoginError {}
const corrupt = () => refuse(CredentialsCorrupt, "credentials_corrupt", "credentials.json cannot be used: fix or remove it");
/** Reading or writing credentials.json failed (the message holds the fs error code only). */
export class CredentialsFs extends LoginError {}

export const CREDENTIALS_MAX_BYTES = 1 << 20;
export const MAX_KEY_CHARS = 16 * 1024;
export const MAX_ENV_ENTRIES = 16;
export const MAX_ENV_VALUE_CHARS = 4 * 1024;
/** Env names whose values are credentials (registered for masking); others (account ids, regions, ...) are config. */
export const SECRET_ENV_NAME = /KEY|TOKEN|SECRET|PASSWORD/i;
/**
 * Config-shaped names that still contain a secret word (AWS_WEB_IDENTITY_TOKEN_FILE, ANTHROPIC_IDENTITY_TOKEN_FILE,
 * *_KEY_PATH, ...): their values are paths, URLs or regions, never the secret itself. Registering such a value for
 * exact-match fail-closed masking would refuse every tool call that mentions the path.
 */
export const CONFIG_ENV_NAME = /_(?:FILE|PATH|DIR|URI|URL|ENDPOINT|REGION|PROFILE)$/i;
/** Whether an env value with this name is a credential (masked, held to the secret-answer rules). */
export function isSecretEnvName(name: string): boolean {
  return SECRET_ENV_NAME.test(name) && !CONFIG_ENV_NAME.test(name);
}

/** The shape rules of section 1.2: the credential, or the reason (no values) it is dropped. */
export function checkCredentialShape(c: unknown): { ok: Credential } | { reason: string } {
  if (!c || typeof c !== "object" || Array.isArray(c)) return { reason: "not an object" };
  const o = c as Record<string, unknown>;
  if (o.type === "api_key") {
    if (o.key !== undefined && (typeof o.key !== "string" || o.key.length > MAX_KEY_CHARS)) return { reason: "key is not a string of at most 16 KB" };
    if (o.env !== undefined) {
      if (!o.env || typeof o.env !== "object" || Array.isArray(o.env)) return { reason: "env is not an object" };
      const entries = Object.entries(o.env as Record<string, unknown>);
      if (entries.length > MAX_ENV_ENTRIES) return { reason: `env has more than ${MAX_ENV_ENTRIES} values` };
      for (const [name, v] of entries) {
        if (typeof v !== "string" || v.length > MAX_ENV_VALUE_CHARS) return { reason: `env ${name.slice(0, 64)} is not a string of at most 4 KB` };
      }
    }
    return { ok: o as Credential };
  }
  if (o.type === "oauth") {
    if (typeof o.access !== "string" || typeof o.refresh !== "string") return { reason: "oauth access/refresh is not a string" };
    if (typeof o.expires !== "number" || !Number.isFinite(o.expires)) return { reason: "oauth expires is not a number" };
    return { ok: o as Credential };
  }
  return { reason: "unknown type" };
}

/** Registers key / access / refresh and secret-named env values for masking (short ones only produce a warning label). */
export function registerCredentialSecrets(providerId: string, c: Credential | undefined): void {
  if (!c) return;
  if (c.type === "api_key") {
    registerSecret(c.key, `${providerId} key`);
    for (const [name, v] of Object.entries(c.env ?? {})) if (isSecretEnvName(name) && typeof v === "string") registerSecret(v, `${providerId} env ${name}`);
  } else {
    registerSecret(c.access, `${providerId} OAuth access token`);
    registerSecret(c.refresh, `${providerId} OAuth refresh token`);
  }
}

type Log = (...a: unknown[]) => void;

/**
 * File-backed CredentialStore. One writer per PIAYN_HOME (piayn holds the home lock, src/lock.ts), so there is no
 * cross-process lock. Every write rewrites the whole file, so modify/delete share ONE promise chain (per-provider chains
 * would lose each other's writes). Abort semantics match pi-ai's InMemoryCredentialStore.
 */
export class FileCredentialStore implements CredentialStore {
  /** True while credentials.json exists but cannot be used: read() returns undefined, modify()/delete() throw. */
  corrupt = false;
  private cache = new Map<string, Credential>();
  /** Raw entries exactly as in the file (invalid ones included), so a rewrite never destroys what it did not understand. */
  private raw: Record<string, unknown> = {};
  private stamp: string | undefined; // "mtimeMs:size" of the file last loaded; "missing" when absent
  private chain: Promise<unknown> = Promise.resolve();
  private reported = new Set<string>();
  private readonly log: Log;

  constructor(readonly path: string, opts: { log?: Log } = {}) {
    this.log = opts.log ?? (() => {});
  }

  /** Loads now (startup) so a corrupt file and dropped entries are logged at once. Returns whether the file is usable. */
  load(): boolean {
    try { this.refresh(); } catch (e) {
      if (!(e instanceof CredentialsFs)) throw e;
      this.log(e.message); // the next read/modify retries; nothing is written until a read succeeds
      return false;
    }
    return !this.corrupt;
  }

  /**
   * Re-reads the file when its mtime or size changed (a hand edit is picked up on the next read). The stamp is committed
   * only together with the state it describes (parsed entries, corrupt, or missing): a stat/read error throws
   * CredentialsFs and clears the stamp, so the next call reads again and modify()/delete() never persist over a file
   * they failed to read (a stale empty `raw` would otherwise replace every stored credential).
   */
  private refresh(): void {
    const missing = () => {
      if (this.stamp !== "missing") { this.stamp = "missing"; this.cache = new Map(); this.raw = {}; this.corrupt = false; }
    };
    const fsError = (e: any, what: string): never => {
      this.stamp = undefined;
      throw refuse(CredentialsFs, "credentials_fs", `could not read credentials.json (${String(e?.code ?? what)})`);
    };
    let st;
    try { st = statSync(this.path); } catch (e: any) {
      if (e?.code !== "ENOENT") fsError(e, "stat failed");
      return missing();
    }
    const stamp = `${st.mtimeMs}:${st.size}`;
    if (stamp === this.stamp) return;
    const fail = () => {
      this.stamp = stamp;
      this.cache = new Map(); this.raw = {};
      if (!this.reported.has("corrupt")) this.log("credentials.json cannot be used: fix or remove it");
      this.reported.add("corrupt");
      this.corrupt = true;
    };
    if (!st.isFile() || st.size > CREDENTIALS_MAX_BYTES) return fail();
    let text: string;
    try { text = readFileSync(this.path, "utf8"); } catch (e: any) {
      if (e?.code === "ENOENT") return missing(); // removed between stat and read
      return fsError(e, "read failed");
    }
    let parsed: unknown;
    try { parsed = JSON.parse(text); } catch { return fail(); }
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return fail();
    this.corrupt = false;
    this.reported.delete("corrupt");
    const cache = new Map<string, Credential>();
    for (const [id, entry] of Object.entries(parsed as Record<string, unknown>)) {
      const r = checkCredentialShape(entry);
      if ("ok" in r) { registerCredentialSecrets(id, r.ok); cache.set(id, r.ok); continue; }
      const key = `${id}\0${r.reason}`;
      if (!this.reported.has(key)) { this.reported.add(key); this.log(`credentials.json: ignoring ${id.slice(0, 64)} (${r.reason})`); }
    }
    this.raw = parsed as Record<string, unknown>;
    this.cache = cache;
    this.stamp = stamp;
  }

  /** Same contract as InMemoryCredentialStore.enqueue, with one chain for the whole file. */
  private enqueue<T>(task: () => Promise<T>, options?: AuthOperationOptions): Promise<T> {
    const signal = operationSignal(options?.signal);
    const previous = this.chain;
    const queued = (async () => {
      await previous.catch(() => {});
      signal.throwIfAborted();
      return task();
    })();
    this.chain = queued.catch(() => {});
    return raceWithAbortSignal(queued, signal);
  }

  private persist(next: Record<string, unknown>): void {
    try { writeFileAtomic(this.path, `${JSON.stringify(next, null, 2)}\n`); }
    catch (e: any) { throw refuse(CredentialsFs, "credentials_fs", `could not write credentials.json (${String(e?.code ?? "write failed")})`); }
    try { const st = statSync(this.path); this.stamp = `${st.mtimeMs}:${st.size}`; } catch { this.stamp = undefined; }
    this.raw = next;
  }

  async read(providerId: string, options?: AuthOperationOptions): Promise<Credential | undefined> {
    options?.signal?.throwIfAborted();
    this.refresh();
    if (this.corrupt) return undefined;
    return this.cache.get(providerId);
  }

  /** Sync view for status code (directory rows): whether a usable credential is stored, and its type. Never a value. */
  peek(providerId: string): Credential["type"] | undefined {
    try { this.refresh(); } catch { return undefined; }
    return this.corrupt ? undefined : this.cache.get(providerId)?.type;
  }

  /** `{providerId, type}` only. */
  async list(options?: AuthOperationOptions): Promise<readonly CredentialInfo[]> {
    options?.signal?.throwIfAborted();
    this.refresh();
    if (this.corrupt) return [];
    return [...this.cache].map(([providerId, c]) => ({ providerId, type: c.type }));
  }

  modify(providerId: string, fn: (current: Credential | undefined) => Promise<Credential | undefined>, options?: AuthOperationOptions): Promise<Credential | undefined> {
    return this.enqueue(async () => {
      this.refresh();
      if (this.corrupt) throw corrupt();
      const current = this.cache.get(providerId);
      const next = await fn(current);
      options?.signal?.throwIfAborted();
      if (next === undefined) return current;
      const r = checkCredentialShape(next);
      if (!("ok" in r)) throw refuse(LoginError, "bad_field", `credential for ${providerId} is not valid (${r.reason})`);
      registerCredentialSecrets(providerId, r.ok); // before it reaches disk: login() results and rotated OAuth tokens
      this.refresh(); // fn may have awaited for a while; never write over a file that became corrupt meanwhile
      if (this.corrupt) throw corrupt();
      this.persist({ ...this.raw, [providerId]: r.ok });
      this.cache.set(providerId, r.ok);
      return r.ok;
    }, options);
  }

  delete(providerId: string, options?: AuthOperationOptions): Promise<void> {
    return this.enqueue(async () => {
      this.refresh();
      if (this.corrupt) throw corrupt();
      if (!(providerId in this.raw)) { this.cache.delete(providerId); return; }
      const { [providerId]: _drop, ...rest } = this.raw;
      this.persist(rest);
      this.cache.delete(providerId);
    }, options);
  }
}
