/**
 * The static read of the owner's ssh config (Stage 3.9c, D162; the wiki's SSH remote projects design §5.6, Q9, review
 * S4): whether the config can be checked (src/ssh/guard.ts: config_error otherwise) and whether it has a Match exec,
 * found WITHOUT running ssh. `ssh -G` would run the config's `Match exec` before the guard it is meant to feed, and it
 * prints %h / ~ unexpanded. (The folders it collects were the list the guard kept out of every local project until
 * Stage 6.6a, D355: no caller reads them now.)
 *
 * Read: PIAYN_SSH_CONFIG or ~/.ssh/config of the account's pw_dir, and every Include (absolute, ~, ${ENV}, %d / %u,
 * a relative name in ~/.ssh, glob(7) wildcards; depth 16, 64 files, 256 KiB each; every line, whatever Host / Match
 * block it is in: a condition is decided at connect time). Collected:
 * - every config file's folder (as found and its realpath's), and ~/.ssh;
 * - the folder of every file a keyword names (IdentityFile, CertificateFile, UserKnownHostsFile, GlobalKnownHostsFile,
 *   RevokedHostKeys, IdentityAgent, ControlPath; ~, %d, %u, %%, ${ENV} expanded as ssh does; a path with a host's token
 *   %h / %n / … counts from the folder before that token's segment);
 * - the folder of the program of ProxyCommand, KnownHostsCommand, LocalCommand, Match exec (its first word looked up
 *   on /usr/bin:/bin, the made env's PATH, as ssh's /bin/sh would; a link's target folder too) and of the library of
 *   PKCS11Provider / SecurityKeyProvider; also the folder of every later word of such a command that is a path (a
 *   script the program runs). A program that cannot be resolved to an absolute file (not on that PATH, a shell
 *   construct, a token in it) is a config_error: there is no showing it does not run from a folder an agent can write.
 * Runs nothing; a file that is not a regular file, too big, or unreadable is a config_error too.
 */
import { closeSync, constants as fsc, fstatSync, openSync, readdirSync, readSync, realpathSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, resolve } from "node:path";
import type { HostPath } from "../github.ts";
import { SSH_LIMITS } from "./types.ts";
import { maskClip } from "../mask.ts"; // (Stage 6.2l, D345: an ssh config line or word masked whole before its cut in a message)

export type ConfigScan = {
  /** the config files read, as found (the first one, then each Include in order) */
  files: string[];
  folders: HostPath[];
  /** why the config cannot be checked (config_error; English, for the log) */
  error?: string;
  /** whether a Match exec is there (the resolve summary's matchExec: -G does not say) */
  matchExec: boolean;
};
export type ScanOptions = {
  /** the config ssh reads (PIAYN_SSH_CONFIG), else ~/.ssh/config */
  file?: string;
  /** the account's pw_dir (what ~ is to ssh) and its name (%u) */
  home: string;
  user: string;
  /** the environment ${VAR} reads (the server's: ssh gets the made env, but a config's ${HOME} means the same) */
  env: Record<string, string | undefined>;
  /** the folder a relative IdentityFile is taken from (ssh's cwd: data/run/ssh) */
  cwd: string;
  /** where a program's bare name is looked up (default /usr/bin:/bin) */
  path?: string;
};

/** A reason the config cannot be checked; `located` once it names its file and line. */
class ScanError extends Error { constructor(message: string, readonly located = false) { super(message); } }
const fail = (msg: string): never => { throw new ScanError(msg); };

/** A config file's text: null when it is missing; throws when it will not do. Non-blocking open: a FIFO never waits. */
function readFile(file: string): string | null {
  let fd: number;
  try { fd = openSync(file, fsc.O_RDONLY | fsc.O_NONBLOCK); } catch (e: any) {
    if (e?.code === "ENOENT" || e?.code === "ENOTDIR") return null;
    return fail(`${file}: cannot be read (${e?.code ?? "error"})`);
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile()) fail(`${file}: not a regular file`);
    const max = SSH_LIMITS.scan.fileBytes;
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

/**
 * A path from the config as ssh would expand it: ~ (the account's home; ~user is refused), ${VAR}, %d, %u and %%.
 * Any other token depends on the host (%h, %n, %C …): `cut` allows it and keeps the folder of its segment (a file per
 * host lives there; the answer is a stand-in name in that folder); otherwise it is refused.
 */
function expand(p: string, o: ScanOptions, cut: boolean): string {
  let s = p;
  if (s === "~" || s.startsWith("~/")) s = o.home + s.slice(1);
  else if (s.startsWith("~")) fail(`~user paths are not checked: ${maskClip(p, 80)}`);
  s = s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (_, v: string) => o.env[v] ?? fail(`\${${v}} is not set`));
  if (s.includes("${")) fail(`a \${ ssh would not expand: ${maskClip(p, 80)}`);
  let out = "";
  for (let i = 0; i < s.length; i++) {
    if (s[i] !== "%") { out += s[i]; continue; }
    const t = s[++i];
    if (t === "%") out += "%";
    else if (t === "d") out += o.home;
    else if (t === "u") out += o.user;
    else {
      if (!cut) fail(`a host token in a path that must be known: ${maskClip(p, 80)}`);
      return `${out}x`; // (a stand-in name in the token's folder: callers take its folder)
    }
  }
  return out;
}

const GLOB = /[*?[]/;
/** glob(7) over one absolute pattern: wildcards in any segment, sorted, dot names only when the pattern says so. */
function globFiles(pattern: string): string[] {
  if (!GLOB.test(pattern)) return [pattern];
  const segs = pattern.split("/").filter(Boolean);
  let bases = ["/"];
  for (const seg of segs) {
    const next: string[] = [];
    if (!GLOB.test(seg)) { for (const b of bases) next.push(join(b, seg)); bases = next; continue; }
    const re = new RegExp(`^${seg.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".").replace(/\[!/g, "[^")}$`);
    for (const b of bases) {
      let names: string[] = [];
      try { names = readdirSync(b); } catch { continue; }
      for (const n of names.sort()) if ((seg.startsWith(".") || !n.startsWith(".")) && re.test(n)) next.push(join(b, n));
    }
    bases = next;
  }
  return bases;
}

const FILE_KEYS = new Set(["identityfile", "certificatefile", "userknownhostsfile", "globalknownhostsfile", "revokedhostkeys", "identityagent", "controlpath"]);
const COMMAND_KEYS = new Set(["proxycommand", "knownhostscommand", "localcommand"]);
const LIBRARY_KEYS = new Set(["pkcs11provider", "securitykeyprovider"]);
/** Words of a command that are shell, not a program: a first word like these cannot be resolved to a file. */
const SHELLISH = /[$`;&|<>(){}*?[\]!\\'"=]/;

/** Reads the config and its includes and collects the folders (see the module comment). Runs nothing. */
export function scanSshConfig(o: ScanOptions): ConfigScan {
  const files: string[] = [];
  const folders: HostPath[] = [];
  let matchExec = false;
  const add = (p: string, what: string) => {
    const a = resolve(p);
    for (const v of new Set([a, realOr(a)])) if (!folders.some((f) => f.path === v)) folders.push({ path: v, what });
  };
  const PATH = o.path ?? "/usr/bin:/bin";
  const sshDir = join(o.home, ".ssh");
  add(sshDir, "~/.ssh");
  const program = (cmd: string, where: string) => {
    const words = splitWords(cmd);
    while (words[0] === "exec") words.shift();
    const first = words[0];
    if (!first) fail(`${where}: an empty command`);
    if (SHELLISH.test(first!) || first!.includes("%")) fail(`${where}: the program "${maskClip(first!, 80)}" is not a plain file name`);
    let file: string;
    if (first!.includes("/") || first!.startsWith("~")) {
      file = expand(first!, o, false);
      if (!isAbsolute(file)) fail(`${where}: the program "${maskClip(first!, 80)}" is not an absolute path`);
    } else {
      const found = Bun.which(first!, { PATH, cwd: "/" });
      if (!found || !found.startsWith("/")) fail(`${where}: the program "${maskClip(first!, 80)}" is not on ${PATH}`);
      file = found!;
    }
    add(dirname(file), "a program the ssh config runs");
    add(dirname(realOr(file)), "a program the ssh config runs");
    // a script the program runs (bash ~/bin/proxy.sh %h): every later word that is a path counts as well
    for (const w of words.slice(1)) if (w.startsWith("/") || w.startsWith("~/")) add(dirname(expand(w, o, true)), "a file the ssh config's command uses");
  };
  const visit = (file: string, depth: number) => {
    if (depth > SSH_LIMITS.scan.depth) fail(`Include nested over ${SSH_LIMITS.scan.depth} levels`);
    if (files.length >= SSH_LIMITS.scan.files) fail(`over ${SSH_LIMITS.scan.files} config files`);
    const text = readFile(file);
    if (text === null) return;
    files.push(file);
    add(dirname(file), "the ssh config's folder");
    add(dirname(realOr(file)), "the ssh config's folder");
    const lines = text.split(/\r?\n/);
    for (let n = 0; n < lines.length; n++) {
      const where = `${file}: line ${n + 1}`;
      let kv: [string, string] | undefined;
      try { kv = lineOf(lines[n]!); } catch (e) { throw new ScanError(`${where}: ${(e as Error).message}`, true); }
      if (!kv) continue;
      const [key, rest] = kv;
      try {
        if (key === "include") {
          for (const w of splitWords(rest)) {
            const p = expand(w, o, false);
            const abs = isAbsolute(p) ? p : join(sshDir, p);
            for (const f of globFiles(abs)) {
              try { if (!statSync(f).isFile()) continue; } catch { continue; }
              visit(f, depth + 1);
            }
          }
        } else if (FILE_KEYS.has(key)) {
          for (const w of splitWords(rest)) {
            if (/^(none|SSH_AUTH_SOCK)$/i.test(w)) continue;
            // IdentityAgent $SOCK: the variable's value; a relative file is taken from ssh's cwd (and ~/.ssh, to be safe)
            const p = expand(key === "identityagent" && /^\$[A-Za-z_]\w*$/.test(w) ? (o.env[w.slice(1)] ?? fail(`${w} is not set`)) : w, o, true);
            for (const f of isAbsolute(p) ? [p] : [join(o.cwd, p), join(sshDir, p)]) add(dirname(f), "a file the ssh config names");
          }
        } else if (COMMAND_KEYS.has(key)) {
          if (!/^none$/i.test(rest)) program(rest, key);
        } else if (LIBRARY_KEYS.has(key)) {
          const w = splitWords(rest)[0] ?? "";
          if (/^(none|internal)$/i.test(w) || w === "") continue;
          const p = expand(w, o, false);
          if (!isAbsolute(p)) fail(`${key} "${maskClip(w, 80)}" is not an absolute path`);
          add(dirname(p), "a library the ssh config loads");
          add(dirname(realOr(p)), "a library the ssh config loads");
        } else if (key === "match") {
          const words = splitWords(rest);
          for (let i = 0; i < words.length; i++) if (/^!?exec$/i.test(words[i]!)) { matchExec = true; program(words[i + 1] ?? fail("Match exec without a command"), "Match exec"); }
        }
      } catch (e) {
        if (e instanceof ScanError && !e.located) throw new ScanError(`${where}: ${e.message}`, true);
        throw e;
      }
    }
  };
  try {
    visit(o.file ?? join(sshDir, "config"), 0);
    return { files, folders, matchExec };
  } catch (e) {
    if (e instanceof ScanError) return { files, folders, error: e.message, matchExec };
    throw e;
  }
}

/** A path's realpath, links followed; one that does not exist: as written (the guard compares both forms). */
function realOr(p: string): string {
  try { return realpathSync(p); } catch { return p; }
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
