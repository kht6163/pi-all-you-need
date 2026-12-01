/**
 * The static read of the owner's ssh config (Stage 3.9c, D161; since Stage 6.6c, D358, it checks nothing; src/ssh/config-scan.ts,
 * its ScanError and SSH_LIMITS.scan until Stage 6.6s named it after the check it was): whether the
 * config or one of its Includes has a `Match exec` (the resolve summary's matchExec, the confirm dialog's "these
 * settings run a program": `ssh -G` does not say, and it runs it), and the add form's Host names (configAliases).
 * Runs nothing.
 *
 * Until Stage 6.6c this read was the SSH config guard (D162): a config it could not check (a program it could not
 * resolve to an absolute file on /usr/bin:/bin, a shell construct or a token in a command's first word, an Include past
 * its caps, a file that was not a regular one) latched every host config_error before any ssh ran, because a SANDBOXED
 * agent could have changed through its project folder what the next ssh would run on this machine. Since Stage 6.4a
 * (D351; D348) every local agent runs on this computer as the server's user with the real HOME: it can write
 * ~/.ssh/config and every program it names whatever piayn checks, so the check protected nothing and only stopped every
 * host for an ordinary config (a ProxyCommand `$HOME/bin/proxy %h %p`, a `Match exec "[ -e ~/.vpn ]"`, another Host's
 * program). What ssh itself cannot use, ssh says, for that host alone: its `-G` fails (config_error,
 * src/ssh/resolve.ts) or its master does (the stderr classified, src/ssh/classify.ts: a ProxyCommand that cannot run
 * is mostly unreachable).
 *
 * Read: PIAYN_SSH_CONFIG or ~/.ssh/config of the account's pw_dir, and every Include (absolute, ~, ${ENV}, %d / %u,
 * a relative name in ~/.ssh, glob(7) wildcards, a host's token such as %h as a wildcard: every file it could be; every
 * line, whatever Host / Match block it is in: a condition is decided at connect time). Bounded, on the server's thread
 * (SSH_LIMITS.configRead: Include depth 16, as ssh's own, 64 files, 256 KiB each; LOOK_MAX names in all) and never an error:
 * a missing file, a line or a quote ssh would not read and an unset ${VAR} (ssh fails on it: -G) are skipped; a file
 * that is there but will not do (not a regular file — a FIFO is never waited for —, too big, unreadable), ~user and a cap
 * reached make matchExec true (its Match exec cannot be ruled out: the dialog warns rather than hides).
 */
import { closeSync, constants as fsc, fstatSync, openSync, readdirSync, readSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { SSH_LIMITS } from "./types.ts";
import { maskClip } from "../mask.ts"; // (Stage 6.2l, D345: an ssh config line masked whole before its cut in a message)

export type ConfigRead = {
  /** the config files read, as found (the first one, then each Include in order; what the tests look at) */
  files: string[];
  /** whether a Match exec is there, or may be (the resolve summary's matchExec: -G does not say) */
  matchExec: boolean;
};
export type ReadOptions = {
  /** the config ssh reads (PIAYN_SSH_CONFIG), else ~/.ssh/config */
  file?: string;
  /** the account's pw_dir (what ~ and %d are to ssh) and its name (%u) */
  home: string;
  user: string;
  /** the environment ${VAR} reads (ssh's: the made env, src/ssh/binary.ts madeEnv) */
  env: Record<string, string | undefined>;
};

/** A line or a word ssh would not read (configAliases and readSshConfig skip it). */
class Unreadable extends Error {}
const fail = (msg: string): never => { throw new Unreadable(msg); };

/**
 * A config file's text: null when it is missing; throws when it will not do. Looked at before it is opened (a device is
 * never opened), then opened non-blocking and looked at again (a FIFO never waits).
 */
function readFile(file: string): string | null {
  try { if (!statSync(file).isFile()) fail(`${file}: not a regular file`); } catch (e: any) {
    if (e instanceof Unreadable) throw e;
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null;
    return fail(`${file}: cannot be read (${e?.code ?? "error"})`);
  }
  let fd: number;
  try { fd = openSync(file, fsc.O_RDONLY | fsc.O_NONBLOCK); } catch (e: any) {
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null;
    return fail(`${file}: cannot be read (${e?.code ?? "error"})`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) fail(`${file}: not a regular file`);
    const max = SSH_LIMITS.configRead.fileBytes;
    if (st.size > max) fail(`${file}: over ${max} bytes`);
    const buf = Buffer.alloc(max + 1);
    let n = 0;
    for (let got = 0; n <= max && (got = readSync(fd, buf, n, max + 1 - n, null)) > 0;) n += got;
    if (n > max) fail(`${file}: over ${max} bytes`);
    return buf.subarray(0, n).toString("utf8");
  } finally { try { closeSync(fd); } catch {} }
}

/** A config line's words as ssh splits them (argv_split: blanks, "double" and 'single' quotes, \ escapes in quotes). */
export function splitWords(s: string): string[] {
  const out: string[] = [];
  let cur = "", inWord = false, q = "";
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (q) {
      if (c === "\\" && i + 1 < s.length && (s[i + 1] === q || s[i + 1] === "\\")) { cur += s[++i]; continue; }
      if (c === q) { q = ""; continue; }
      cur += c;
      continue;
    }
    if (c === '"' || c === "'") { q = c; inWord = true; continue; }
    if (/\s/.test(c)) { if (inWord) { out.push(cur); cur = ""; inWord = false; } continue; }
    if (c === "#" && !inWord) break; // a comment after the arguments
    cur += c;
    inWord = true;
  }
  if (q) fail("an unterminated quote");
  if (inWord) out.push(cur);
  return out;
}
/** One config line -> [keyword (lower case), the rest] ("Key value", "Key=value", "Key = value"); undefined: none. */
export function lineOf(raw: string): [string, string] | undefined {
  const line = raw.replace(/^\s+/, "");
  if (!line || line.startsWith("#")) return undefined;
  const m = /^([A-Za-z0-9]+)(?:\s*=\s*|\s+|$)(.*)$/s.exec(line);
  if (!m) return fail(`a line ssh would not read: ${maskClip(line, 80)}`);
  return [m[1]!.toLowerCase(), m[2]!.trim()];
}

/** How many names one read may look at in all (glob candidates and files tried): it runs on the server's thread. */
export const LOOK_MAX = SSH_LIMITS.configRead.files * 64;
/** What a read has left to look at, and whether a Match exec cannot be ruled out. */
type ReadState = { look: number; unsure: boolean };

/**
 * An Include path as ssh would expand it: ~ (the account's home), ${VAR}, %d, %u and %%; any other token (%h, %n, %C ...
 * depend on the host) becomes the wildcard `*`. Undefined: ~user (unsure) or an unset ${VAR} (ssh fails on it).
 */
function expand(p: string, o: ReadOptions, st: ReadState): string | undefined {
  let s = p;
  if (s === "~" || s.startsWith("~/")) s = o.home + s.slice(1);
  else if (s.startsWith("~")) { st.unsure = true; return undefined; }
  let unset = false;
  s = s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, v: string) => o.env[v] ?? ((unset = true), ""));
  if (unset || s.includes("${")) return undefined;
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "%") { out += s[i]; continue; }
    const t = s[++i];
    out += t === "%" ? "%" : t === "d" ? o.home : t === "u" ? o.user : "*";
  }
  return out;
}

const GLOB = /[*?[]/;
/** One glob(7) segment as a test of a name; a bracket it cannot read (`x[`, `[z-a]`) is taken literally, as glob does. */
function segTest(seg: string): (n: string) => boolean {
  try {
    const re = new RegExp(`^${seg.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!/g, "[^")}$`);
    return (n) => re.test(n);
  } catch { return (n) => n === seg; }
}
/**
 * glob(7) over one absolute pattern: wildcards in any segment, sorted, dot names only when the pattern says so; every
 * name looked at counts against st.look (past it: what was found so far, unsure).
 */
function globFiles(pattern: string, st: ReadState): string[] {
  if (!GLOB.test(pattern)) return [pattern];
  const segs = pattern.split("/").filter(Boolean);
  let bases = ["/"];
  for (const seg of segs) {
    const next: string[] = [];
    if (!GLOB.test(seg)) { for (const b of bases) next.push(join(b, seg)); bases = next; continue; }
    const test = segTest(seg);
    for (const b of bases) {
      let names: string[] = [];
      try { names = readdirSync(b); } catch { continue; }
      if ((st.look -= names.length) < 0) { st.unsure = true; return []; }
      for (const n of names.sort()) if ((seg.startsWith(".") || !n.startsWith(".")) && test(n)) next.push(join(b, n));
    }
    bases = next;
  }
  return bases;
}

/** Reads the config and its Includes for a Match exec (see the module comment). Runs nothing; never throws. */
export function readSshConfig(o: ReadOptions): ConfigRead {
  const files: string[] = [];
  let matchExec = false;
  const st: ReadState = { look: LOOK_MAX, unsure: false };
  const sshDir = join(o.home, ".ssh");
  const visit = (file: string, depth: number) => {
    if (depth > SSH_LIMITS.configRead.depth || files.length >= SSH_LIMITS.configRead.files || --st.look < 0) { st.unsure = true; return; }
    let text: string | null;
    // (there but will not do: ssh may still read it)
    try { text = readFile(file); } catch { st.unsure = true; return; }
    if (text === null) return;
    files.push(file);
    for (const raw of text.split(/\r?\n/)) {
      let kv: [string, string] | undefined;
      let words: string[];
      try {
        kv = lineOf(raw);
        if (!kv || (kv[0] !== "match" && kv[0] !== "include")) continue;
        words = splitWords(kv[1]);
      } catch { continue; }
      if (kv[0] === "match") {
        // (exec "cmd" and, from OpenSSH 9.9, exec=cmd; negated or not)
        if (words.some((w) => /^!?exec(=|$)/i.test(w))) matchExec = true;
        continue;
      }
      for (const w of words) {
        const p = expand(w, o, st);
        if (p === undefined) continue;
        for (const f of globFiles(isAbsolute(p) ? p : join(sshDir, p), st)) {
          try { if (!statSync(f).isFile()) continue; } catch { continue; }
          visit(f, depth + 1);
        }
      }
    }
  };
  try { visit(o.file ?? join(sshDir, "config"), 0); } catch { st.unsure = true; }
  return { files, matchExec: matchExec || st.unsure };
}

/**
 * GET /api/ssh/aliases (§4.4): the names of the config's top-level `Host` lines without a wildcard or a negation
 * (the add form's suggestions). Reads the first SSH_LIMITS.aliasBytes of the file only; no Include. Each name passes
 * `ok` (the destination rule).
 */
export function configAliases(text: string, ok: (d: string) => boolean): string[] {
  const out: string[] = [];
  for (const raw of text.slice(0, SSH_LIMITS.aliasBytes).split(/\r?\n/)) {
    let kv: [string, string] | undefined;
    try { kv = lineOf(raw); } catch { continue; }
    if (!kv) continue;
    if (kv[0] === "match") break; // after the first Match nothing is top level any more
    if (kv[0] !== "host") continue;
    let words: string[] = [];
    try { words = splitWords(kv[1]); } catch { continue; }
    for (const w of words) if (!/[*?!]/.test(w) && ok(w) && !out.includes(w)) out.push(w);
    if (out.length >= 200) break;
  }
  return out;
}
/** Reads a config for configAliases (null: none there, or not a file that will do). */
export function readAliasesFile(file: string): string | null {
  try { return readFile(file); } catch { return null; }
}
