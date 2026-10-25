// The browse mode's `authorize {line}` (Stage 3.9d2, D168; the wiki's SSH remote projects design §6.10, Q12, T17): the
// server user's public key appended to the remote account's authorized_keys, so a host first reached with a password
// can be reached with the key from then on. Bundled into the helper (node built-ins only).
// - The line is checked strictly: a key type piayn knows, its base64 blob (which must name the same type inside), an
//   optional plain comment — no options field (from=, command=...), nothing else on the line.
// - posix: ~/.ssh 700 and authorized_keys 600 (made when missing, tightened when not: sshd's StrictModes ignores a
//   group- or world-writable file), the line appended after a newline if the file does not end in one; the same key
//   (type and blob) already there: nothing written.
// - Windows: an account in Administrators is refused (admin_authorized_keys): sshd's default config reads
//   C:\ProgramData\ssh\administrators_authorized_keys for it, which needs an administrator's ACL; the owner adds it by
//   hand. Otherwise %USERPROFILE%\.ssh\authorized_keys.
import { appendFileSync, chmodSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { OsAdapter } from "./remote-os.ts";

const TYPES = new Set(["ssh-ed25519", "ssh-rsa", "ecdsa-sha2-nistp256", "ecdsa-sha2-nistp384", "ecdsa-sha2-nistp521", "sk-ssh-ed25519@openssh.com", "sk-ecdsa-sha2-nistp256@openssh.com"]);
const LINE = /^(\S+) ([A-Za-z0-9+/]+={0,3})(?: ([\x21-\x7e][\x20-\x7e]{0,199}))?$/;

export type KeyLine = { type: string; blob: string; comment?: string };
/** A public key line as `ssh-keygen` writes it (type, base64, optional comment), or undefined. */
export function checkKeyLine(line: unknown): KeyLine | undefined {
  if (typeof line !== "string" || line.length > 16_384) return undefined;
  const m = LINE.exec(line.replace(/\r?\n$/, ""));
  if (!m || !TYPES.has(m[1]!)) return undefined;
  const raw = Buffer.from(m[2]!, "base64");
  if (raw.length < 4 || raw.toString("base64").replace(/=+$/, "") !== m[2]!.replace(/=+$/, "")) return undefined;
  const n = raw.readUInt32BE(0);
  if (n > 64 || raw.length < 4 + n || raw.subarray(4, 4 + n).toString("latin1") !== m[1]) return undefined;
  return { type: m[1]!, blob: m[2]!, ...(m[3] ? { comment: m[3] } : {}) };
}

export class KeyError extends Error {
  constructor(readonly code: "invalid" | "admin_authorized_keys", message: string) { super(message); }
}

/** Adds the key for the account at `home`; "present" when the same key is already there. */
export function authorizeKey(home: string, line: unknown, os: Pick<OsAdapter, "name" | "isAdmin">): "added" | "present" {
  const key = checkKeyLine(line);
  if (!key) throw new KeyError("invalid", "not a public key line (type, base64 key, optional comment)");
  if (os.name === "windows" && os.isAdmin()) throw new KeyError("admin_authorized_keys", "an administrator's keys go in C:\\ProgramData\\ssh\\administrators_authorized_keys");
  const dir = join(home, ".ssh"), file = join(dir, "authorized_keys");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  if (os.name !== "windows") chmodSync(dir, 0o700);
  let text = "";
  try { text = readFileSync(file, "utf8"); } catch (e: any) { if (e?.code !== "ENOENT") throw e; }
  const have = text.split(/\r?\n/).some((l) => { const p = l.trim().split(/\s+/); const i = p.findIndex((w) => TYPES.has(w)); return i >= 0 && p[i] === key.type && p[i + 1] === key.blob; });
  if (!have) {
    const add = `${key.type} ${key.blob}${key.comment ? ` ${key.comment}` : ""}\n`;
    appendFileSync(file, `${text && !text.endsWith("\n") ? "\n" : ""}${add}`, { mode: 0o600 });
  }
  if (os.name !== "windows") chmodSync(file, 0o600);
  return have ? "present" : "added";
}
