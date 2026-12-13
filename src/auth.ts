// Login token: stored only as a SHA-256 hash (data/auth.json, 600). Browser sessions: random cookie value, stored hashed
// (data/sessions.json, 600). Comparisons use crypto.timingSafeEqual. Nothing here is ever logged.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, closeSync, existsSync, fsyncSync, openSync, readFileSync, renameSync, statSync, truncateSync, unlinkSync, writeSync } from "node:fs";
import { join } from "node:path";
import { HEX64 } from "./ids.ts";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

// Atomic replace: a unique temp file (exclusive create, 600), fsync, then rename over the target. A reader sees the old
// or the new file, never a partial one; two writers never share a temp file.
function writePrivate(path: string, data: string) {
  const tmp = `${path}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`;
  const fd = openSync(tmp, "wx", 0o600);
  try { writeSync(fd, data); fsyncSync(fd); } finally { closeSync(fd); }
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function createToken(dataDir: string): string {
  const token = randomBytes(32).toString("base64url");
  writePrivate(join(dataDir, "sessions.json"), "{}"); // a new token logs everyone out
  // auth.json last: its replacement is what a running server reacts to (and a reload that sees a new hash drops every
  // session without reading sessions.json, so a server racing these two writes never keeps an old session).
  writePrivate(join(dataDir, "auth.json"), JSON.stringify({ tokenSha256: sha256(token).toString("hex"), createdAt: Date.now() }));
  return token;
}

/**
 * Why `serve --auth token` cannot start with this Auth, else undefined (Stage 10.6as: one wording for bin/piayn.ts, which
 * asks before the server's modules load, and serve(), which asks again).
 */
export function tokenModeRefusal(auth: Auth, dataDir: string): string | undefined {
  if (auth.configured) return undefined;
  if (auth.corrupt) return `${join(dataDir, "auth.json")} exists but cannot be used (unreadable, invalid JSON, or no valid tokenSha256): run \`piayn token\` to write a new login token`;
  return "no login token yet: run `piayn token` first (or serve without --auth token)";
}

export class Auth {
  private tokenHash: Buffer | undefined;
  private sessions = new Map<string, number>(); // sha256(cookie) hex -> expiry
  private stamp = "";
  private lastMaskCheck = 0;
  /** True while auth.json exists but cannot be used (unreadable, invalid JSON, or no valid tokenSha256). */
  corrupt = false;
  private warnedStamp: string | undefined;
  /** Receives a warning (never file content) once per corrupt version of auth.json. */
  onWarn: ((message: string) => void) | undefined;
  /** Bumped whenever the token changes (e.g. `piayn token` while the server runs); listeners close their streams. */
  generation = 0;
  private listeners = new Set<() => void>();
  /**
   * maskCheckMs: minimum interval between auth.json checks from the masking hot path (tests pass 0). now: that path's
   * clock (Stage 10.7d: a test steps it past the interval instead of sleeping a second; the server passes none).
   */
  constructor(private dataDir: string, private maskCheckMs = 1000, private now: () => number = Date.now) { this.reload(); }
  /**
   * Re-reads auth.json/sessions.json when auth.json changed on disk (a cheap stat per call). `piayn token` replaces
   * both files, so a new token takes effect immediately and every old browser session is dropped.
   */
  reload(): void {
    const f = join(this.dataDir, "auth.json");
    let stamp = "";
    try { const st = statSync(f); stamp = `${st.ino}:${st.mtimeMs}:${st.size}`; } catch {}
    if (stamp === this.stamp) return;
    let hash: Buffer | undefined;
    if (existsSync(f)) {
      try {
        const hex = JSON.parse(readFileSync(f, "utf8")).tokenSha256;
        if (typeof hex !== "string" || !HEX64.test(hex)) throw new Error("bad tokenSha256");
        hash = Buffer.from(hex, "hex");
      } catch {
        // unreadable/unparsable: keep the previous hash and sessions; the stamp is not advanced, so retry later
        this.corrupt = true;
        if (this.warnedStamp !== stamp) {
          this.warnedStamp = stamp;
          this.onWarn?.(`warning: ${f} cannot be used (unreadable, invalid JSON, or no valid tokenSha256); ${this.tokenHash ? "keeping the previous login token" : "no login token is active"}. Run \`piayn token\` to write a new one.`);
        }
        return;
      }
    }
    this.corrupt = false;
    this.warnedStamp = undefined;
    const first = this.stamp === "" && this.generation === 0 && this.tokenHash === undefined;
    const rotated = !first && !(hash && this.tokenHash && hash.equals(this.tokenHash));
    this.stamp = stamp;
    this.tokenHash = hash;
    this.sessions.clear();
    const s = join(this.dataDir, "sessions.json");
    if (!rotated) try { for (const [k, v] of Object.entries<number>(JSON.parse(readFileSync(s, "utf8")))) if (v > Date.now()) this.sessions.set(k, v); } catch {}
    else this.dropSaved(s); // a new token: no session survives, even one this process saved mid-rotation
    if (!first) { this.generation++; for (const l of this.listeners) l(); }
  }
  onChange(l: () => void): () => void { this.listeners.add(l); return () => this.listeners.delete(l); }
  get configured() { this.reload(); return this.tokenHash !== undefined; }
  checkToken(token: unknown): boolean {
    this.reload();
    if (typeof token !== "string" || !this.tokenHash || token.length > 512) return false;
    return timingSafeEqual(sha256(token), this.tokenHash);
  }
  /**
   * The current token's sha256, for masking (mask.ts compares token-shaped windows with it). Re-checks auth.json at most
   * once per second (one stat; a re-read only when it changed), so a token rotated by `piayn token` while the server runs
   * counts within 1 s (login/Bearer checks still re-check on every request).
   */
  currentTokenHash(): Uint8Array | undefined {
    const now = this.now();
    if (now - this.lastMaskCheck >= this.maskCheckMs) { this.lastMaskCheck = now; this.reload(); } // hot path: at most one stat/s
    return this.tokenHash;
  }
  newSession(): string {
    const value = randomBytes(32).toString("base64url");
    this.sessions.set(sha256(value).toString("hex"), Date.now() + SESSION_TTL_MS);
    this.persist();
    return value;
  }
  checkSession(value: string | undefined): boolean {
    if (!value || value.length > 256) return false;
    this.reload();
    const h = sha256(value);
    let found = false;
    // constant-time compare against every stored hash (no early exit on match)
    for (const [k, exp] of this.sessions) {
      if (timingSafeEqual(Buffer.from(k, "hex"), h) && exp > Date.now()) found = true;
    }
    return found;
  }
  endSession(value: string | undefined) {
    if (!value) return;
    if (this.sessions.delete(sha256(value).toString("hex"))) { this.persist(); for (const l of this.listeners) l(); }
  }
  /**
   * (Stage 12.1c) A new token's sessions.json: none saved. When it cannot be replaced (an unwritable data folder) it is
   * removed, else emptied in place (an empty file loads no session): a restart must not read the old token's sessions
   * back. Each failure is warned (the file's path and the error's code only: never a session or the token).
   */
  private dropSaved(s: string) {
    const code = (e: unknown) => String((e as { code?: unknown })?.code ?? "unknown error");
    try { this.persist(); return; } catch (e) { this.onWarn?.(`warning: ${s} could not be replaced after a login token change (${code(e)}); removing it`); }
    try { unlinkSync(s); return; } catch (e) { if (code(e) === "ENOENT") return; this.onWarn?.(`warning: ${s} could not be removed (${code(e)}); emptying it`); }
    try { truncateSync(s, 0); } catch (e) { this.onWarn?.(`warning: ${s} could not be emptied (${code(e)}): the previous login token's browser sessions may come back after a restart; delete the file`); }
  }
  private persist() {
    writePrivate(join(this.dataDir, "sessions.json"), JSON.stringify(Object.fromEntries(this.sessions)));
  }
}
