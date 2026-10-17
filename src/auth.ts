// Login token: stored only as a SHA-256 hash (data/auth.json, 600). Browser sessions: random cookie value, stored hashed
// (data/sessions.json, 600). Comparisons use crypto.timingSafeEqual. Nothing here is ever logged.
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { chmodSync, existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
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
  constructor(private dataDir: string) {
    const f = join(dataDir, "auth.json");
    if (existsSync(f)) this.tokenHash = Buffer.from(JSON.parse(readFileSync(f, "utf8")).tokenSha256, "hex");
    const s = join(dataDir, "sessions.json");
    if (existsSync(s)) for (const [k, v] of Object.entries<number>(JSON.parse(readFileSync(s, "utf8")))) if (v > Date.now()) this.sessions.set(k, v);
  }
  get configured() { return this.tokenHash !== undefined; }
  checkToken(token: unknown): boolean {
    if (typeof token !== "string" || !this.tokenHash || token.length > 512) return false;
    return timingSafeEqual(sha256(token), this.tokenHash);
  }
  newSession(): string {
    const value = randomBytes(32).toString("base64url");
    this.sessions.set(sha256(value).toString("hex"), Date.now() + SESSION_TTL_MS);
    this.persist();
    return value;
  }
  checkSession(value: string | undefined): boolean {
    if (!value || value.length > 256) return false;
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
    if (this.sessions.delete(sha256(value).toString("hex"))) this.persist();
  }
  private persist() {
    writePrivate(join(this.dataDir, "sessions.json"), JSON.stringify(Object.fromEntries(this.sessions)));
  }
}
