// Login token: stored only as a SHA-256 hash (data/auth.json, 600). Browser sessions: random cookie value, stored hashed
// (data/sessions.json, 600). Comparisons use crypto.timingSafeEqual. Nothing here is ever logged.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const sha256 = (s: string) => createHash("sha256").update(s, "utf8").digest();
const SESSION_TTL_MS = 30 * 24 * 3600 * 1000;

function writePrivate(path: string, data: string) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data, { mode: 0o600 });
  chmodSync(tmp, 0o600);
  renameSync(tmp, path);
}

export function createToken(dataDir: string): string {
  const token = randomBytes(32).toString("base64url");
  writePrivate(join(dataDir, "auth.json"), JSON.stringify({ tokenSha256: sha256(token).toString("hex"), createdAt: Date.now() }));
  writePrivate(join(dataDir, "sessions.json"), "{}"); // a new token logs everyone out
  return token;
}

export class Auth {
  private tokenHash: Buffer | undefined;
  private sessions = new Map<string, number>(); // sha256(cookie) hex -> expiry
  private stamp = "";
  /** Bumped whenever the token changes (e.g. `piayn token` while the server runs); listeners close their streams. */
  generation = 0;
  private listeners = new Set<() => void>();
  constructor(private dataDir: string) { this.reload(); }
  /**
   * Re-reads auth.json/sessions.json when auth.json changed on disk (a cheap stat per call). `piayn token` replaces
   * both files, so a new token takes effect immediately and every old browser session is dropped.
   */
  reload(): void {
    const f = join(this.dataDir, "auth.json");
    let stamp = "";
    try { const st = statSync(f); stamp = `${st.ino}:${st.mtimeMs}:${st.size}`; } catch {}
    if (stamp === this.stamp) return;
    const first = this.stamp === "" && this.generation === 0 && this.tokenHash === undefined;
    this.stamp = stamp;
    this.tokenHash = existsSync(f) ? Buffer.from(JSON.parse(readFileSync(f, "utf8")).tokenSha256, "hex") : undefined;
    this.sessions.clear();
    const s = join(this.dataDir, "sessions.json");
    try { for (const [k, v] of Object.entries<number>(JSON.parse(readFileSync(s, "utf8")))) if (v > Date.now()) this.sessions.set(k, v); } catch {}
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
   * The current token's sha256, for masking (mask.ts compares token-shaped windows with it). Re-checks auth.json first
   * (one stat; a re-read only when it changed), so a token rotated by `piayn token` while the server runs counts at once.
   */
  currentTokenHash(): Uint8Array | undefined {
    this.reload();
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
  private persist() {
    writePrivate(join(this.dataDir, "sessions.json"), JSON.stringify(Object.fromEntries(this.sessions)));
  }
}
