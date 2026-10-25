/**
 * Host keys (Stage 3.9c2, D169; the wiki's SSH remote projects design §4.1b, §5.9, Q8, T5): the scan's keys, their
 * SHA256 fingerprints (computed here, as ssh-keygen -l shows them), what the trusted files already say about them, and
 * piayn's own known_hosts (data/ssh/known_hosts, 600, written atomically: plain `[host]:port type base64` lines, never
 * hashed, each with the comment `piayn:<hostId>` so a host's removal takes exactly its own lines).
 *
 * Every piayn ssh's UserKnownHostsFile is the owner's files (-G's userknownhostsfile) and this one (src/ssh/argv.ts),
 * so a key trusted here is a key the master accepts; ssh refuses a host whose key differs in EITHER file, and piayn
 * never writes the owner's files: a changed key there is fixed in a terminal (source "owner").
 */
import { createHash, createHmac } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { writeFileAtomic } from "../home.ts";
import type { SshScanKey } from "./types.ts";

/** A key line's parts. */
export type KeyLine = { names: string; type: string; b64: string };
/** A scanned key with what the trusted files say: `previous` the fingerprint a changed key replaces, `source` whose file. */
export type ScannedKey = SshScanKey & { b64: string; previous?: string; source?: "piayn" | "owner" };

const KEY_TYPE = /^(?:ssh-(?:ed25519|rsa|dss)|ecdsa-sha2-nistp(?:256|384|521)|sk-(?:ssh-ed25519|ecdsa-sha2-nistp256)@openssh\.com)$/;
const B64 = /^[A-Za-z0-9+/]+={0,2}$/;

/** `SHA256:<base64 without padding>` of a key blob (ssh-keygen -lf's form). */
export const fingerprint = (b64: string): string => `SHA256:${createHash("sha256").update(Buffer.from(b64, "base64")).digest("base64").replace(/=+$/, "")}`;

/** The key lines of a known_hosts text (markers like @revoked / @cert-authority and malformed lines skipped). */
export function keyLines(text: string): KeyLine[] {
  const out: KeyLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const l = raw.trim();
    if (!l || l.startsWith("#") || l.startsWith("@")) continue;
    const [names, type, b64] = l.split(/\s+/);
    if (names && type && b64 && KEY_TYPE.test(type) && B64.test(b64)) out.push({ names, type, b64 });
  }
  return out;
}
/** Whether a line's names field names `host` (a list, or a hashed |1|salt|hash entry). Patterns are not followed. */
export function namesMatch(names: string, host: string): boolean {
  for (const n of names.split(",")) {
    if (n === host) return true;
    const m = /^\|1\|([^|]+)\|([^|]+)$/.exec(n);
    if (m && createHmac("sha1", Buffer.from(m[1]!, "base64")).update(host).digest("base64") === m[2]) return true;
  }
  return false;
}
const readText = (f: string): string => { try { return readFileSync(f, "utf8").slice(0, 4 * 1024 * 1024); } catch { return ""; } };

/**
 * What the trusted files say about a scanned key: "same" (a line of this name holds it), "changed" (a line of this
 * name and type holds another key: its fingerprint and whose file), "no" (nothing for this name and type).
 */
export function knownState(k: { host: string; type: string; b64: string }, files: { owner: readonly string[]; piayn: string }): Pick<ScannedKey, "known" | "previous" | "source"> {
  let changed: Pick<ScannedKey, "previous" | "source"> | undefined;
  for (const [file, source] of [...files.owner.map((f) => [f, "owner"] as const), [files.piayn, "piayn"] as const]) {
    for (const l of keyLines(readText(file))) {
      if (!namesMatch(l.names, k.host)) continue;
      if (l.b64 === k.b64) return { known: "same" };
      // the owner's file decides first: piayn cannot fix that one
      if (l.type === k.type && (!changed || (changed.source === "piayn" && source === "owner"))) changed = { previous: fingerprint(l.b64), source };
    }
  }
  return changed ? { known: "changed", ...changed } : { known: "no" };
}

/** A scan's temp known_hosts file read back: its keys (the scanned machine's name as ssh wrote it). */
export function scannedKeys(text: string): { host: string; type: string; b64: string; sha256: string }[] {
  return keyLines(text).map((l) => ({ host: l.names.split(",")[0]!, type: l.type, b64: l.b64, sha256: fingerprint(l.b64) }));
}

/** piayn's known_hosts: add (or replace) a host's keys; remove a host's lines. One writer (the routes' exclusive section). */
export class PiaynKnownHosts {
  constructor(readonly file: string) {}
  private lines(): string[] { return existsSync(this.file) ? readText(this.file).split("\n").filter((l) => l.trim()) : []; }
  private write(lines: string[]): void {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileAtomic(this.file, lines.length ? `${lines.join("\n")}\n` : "");
  }
  /** Trusts keys for `hostId`; `replace`: this file's other keys of the same name and type go first (a changed key). */
  trust(hostId: string, keys: readonly { host: string; type: string; b64: string }[], replace: boolean): void {
    let lines = this.lines();
    for (const k of keys) {
      if (!/^[A-Za-z0-9.:[\]_-]{1,300}$/.test(k.host) || !KEY_TYPE.test(k.type) || !B64.test(k.b64)) throw new Error("not a key line");
      if (replace) lines = lines.filter((l) => { const p = keyLines(l)[0]; return !p || !(namesMatch(p.names, k.host) && p.type === k.type && p.b64 !== k.b64); });
      if (!lines.some((l) => { const p = keyLines(l)[0]; return p && namesMatch(p.names, k.host) && p.b64 === k.b64 && l.trim().split(/\s+/)[3] === `piayn:${hostId}`; })) lines.push(`${k.host} ${k.type} ${k.b64} piayn:${hostId}`);
    }
    this.write(lines);
  }
  /** Removes the lines a host trusted (other hosts' lines of the same name stay). */
  forget(hostId: string): void {
    const lines = this.lines();
    const keep = lines.filter((l) => l.trim().split(/\s+/)[3] !== `piayn:${hostId}`);
    if (keep.length !== lines.length) this.write(keep);
  }
}
