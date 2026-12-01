// The owner's keys outside $PIAYN_HOME, registered for masking (Stage 6.4t, D352; D348: "the keys of ~/.pi/agent and
// gh's token are registered with the exec masking when the server starts and when their files change"). With the
// sandbox gone an agent runs as the owner and can read Pi's own files (auth.json: its providers' keys and OAuth tokens;
// models.json, mcp.json, mcp-auth.json, an extension's file such as cliproxyapi.json). Exec masking hides only the
// values the server knows (src/mask.ts maskExec: no patterns), so a `cat ~/.pi/agent/auth.json` reached the model, the
// stored transcript and the screen as it was. Now the server reads those files and registers their secret values
// (registerSecret): from then on they are [REDACTED] in every tool result, message and stored entry, and a tool call
// that holds one is refused, as for the server's own keys.
// - Which files: every regular *.json directly in Pi's folder (PI_CODING_AGENT_DIR when set, as Pi itself; else
//   $HOME/.pi/agent; not its sessions/, npm/ or other folders; a link is followed to a regular file), Pi's own names
//   first, at most PI_FILES_MAX files of PI_FILE_MAX bytes each.
// - Which values (piAgentSecrets): a string whose JSON key names a secret by its last word (apiKey, access_token,
//   id_token, clientSecret, password, key1 ...; never keyId, tokenUrl, keyFile, tokenType, secretsManager, publicKey:
//   NAME_KIND); a list's strings under such a key; a command line's value after a secret-named flag (`--api-key X`,
//   `--token=X`: an MCP server's args); an address's password and secret query values (DATABASE_URL, a URL's
//   ?api_key=); a JSON object inside a string (a service account's credentials), walked too. A key word alone (key,
//   access, refresh, pass, ...) outside auth.json also needs key material (a run of 20 letters and digits mixed). Never
//   what Pi resolves itself (a whole "$NAME" / "${NAME}", a leading "!command"; the literal parts around a reference
//   are taken, "$$" and "$!" as Pi reads them), an environment variable's name, an address or a path (unless it is key
//   material), or a value shorter than MIN_SECRET_LENGTH (16). Also registered: a value's bare token after "Bearer " /
//   "Basic ", each line of key material of a multi-line value (a PEM's body: `sed -n 2p`), and the value as the file
//   writes it whenever that differs (a JSON escape: "\n", "\/", "\u…": what `cat` shows).
// - When: at once (createHostKeys), then whenever a file's identity changes (inode, size, mtime, ctime: a stat; read only
//   then), looked at on a watch of the folder (at once) and every CHECK_MS (a folder made later, or one the watch lost).
//   Values are never dropped (the known set only grows: an OAuth token rotated away stays masked; a restart forgets it);
//   at most HOST_VALUES_MAX from these files in all.
// - Never shown: a value is never logged, written or answered; the log names the file and counts. A file that cannot
//   be read or is not JSON is logged by name once per version, never its content (a JSON error's message quotes the
//   text). Nothing here throws: a failure leaves the server running, the file unregistered.
import { closeSync, constants as fsc, fstatSync, openSync, readdirSync, readSync, statSync, watch, type FSWatcher } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { MIN_SECRET_LENGTH, registerSecret } from "./mask.ts";
import { headerLooksSecret } from "./models.ts";

/** The most of one file read (a bigger one is skipped, logged once). */
export const PI_FILE_MAX = 1024 * 1024;
/** The most *.json files of Pi's folder read (Pi's own names first; more: logged once). */
export const PI_FILES_MAX = 64;
/** Pi's own files, read first. */
const PI_FIRST = ["auth.json", "models.json", "mcp.json", "mcp-auth.json", "settings.json"];
/** The most values one file gives. */
export const VALUES_PER_FILE_MAX = 512;
/** The most values these files register in all (the known set never shrinks: a file rewritten with new values often). */
export const HOST_VALUES_MAX = 4096;
/** The longest value registered (a longer string is not a key). */
export const VALUE_MAX = 16 * 1024;
/** How often the files are looked at besides the folder's watch (ms). */
export const CHECK_MS = 2_000;

/** Pi's folder: PI_CODING_AGENT_DIR (as Pi takes it), else $HOME/.pi/agent (absolute paths only; HOME unset: the account's). */
export function piAgentDir(env: Record<string, string | undefined>): string | undefined {
  const over = env.PI_CODING_AGENT_DIR;
  if (over) return isAbsolute(over) ? over : undefined;
  const home = env.HOME ?? (env === process.env ? homedir() : undefined);
  return home && isAbsolute(home) ? join(home, ".pi", "agent") : undefined;
}
/** How the log names Pi's folder (piAgentDir's): "~/.pi/agent", or "$PI_CODING_AGENT_DIR" when that names it. */
export const piAgentLabel = (env: Record<string, string | undefined>): string => (env.PI_CODING_AGENT_DIR ? "$PI_CODING_AGENT_DIR" : "~/.pi/agent");

/** A value to register (the label is the file's name only: a JSON key, an mcp-auth.json "name|URL", is not shown). */
export type HostSecret = { value: string; label: string };

/** Words that make a JSON key a secret's (apiKey, api_key, access_token, clientSecret, password, ...). */
const STRONG = new Set(["apikey", "secret", "secrets", "token", "password", "passwd", "passphrase", "credential", "credentials", "authorization", "cookie", "bearer"]);
const STRONG_PAIRS = new Set(["api key", "access key", "private key", "secret key", "auth key", "client secret", "session key", "account key", "signing key", "master key", "shared key"]);
/** Words that name a secret only with key material outside auth.json (Pi's auth.json: key, access, refresh). */
const WEAK = new Set(["key", "keys", "tokens", "access", "refresh", "auth", "pwd", "pass", "private", "sig", "signature"]);
/** A last word that makes a key a config value's (keyId, tokenUrl, keyFile, tokenType, apiKeyEnv, secretsManager, ...). */
const CONFIG = new Set(["id", "ids", "file", "files", "path", "paths", "dir", "url", "uri", "endpoint", "region", "profile", "name", "names",
  "type", "types", "expires", "expiry", "expiration", "scope", "scopes", "env", "var", "header", "method", "mode", "kind", "format", "hint", "label",
  "prefix", "suffix", "length", "count", "limit", "max", "min", "timeout", "enabled", "version", "command", "cmd", "provider", "model", "helper",
  "store", "storage", "domain", "host", "hostname", "issuer", "audience", "location", "manager", "backend", "algorithm", "alg", "cache", "sort",
  "partition", "field", "source", "ttl", "size", "policy", "rotation", "strategy", "layout", "list", "index"]);
/** A word anywhere that makes a key no secret's (publicKey, pubkey). */
const NEVER = new Set(["public", "pub"]);
/** A JSON key (or a flag's, an env's name) split into lowercase words at `_`, `.`, `-`, blanks and camelCase; a word's digits dropped (key1, apiKey2). */
const wordsOf = (k: string) => k.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase().split(/[\s_.-]+/).map((w) => w.replace(/\d+$/, "")).filter((w) => w !== "");
/** "strong", "weak" or undefined: what a JSON key says of its value (the last word decides a config name). */
export function nameKind(k: string): "strong" | "weak" | undefined {
  const w = wordsOf(k);
  if (!w.length || w.some((x) => NEVER.has(x)) || CONFIG.has(w[w.length - 1]!)) return undefined;
  if (w.some((x, i) => STRONG.has(x) || (i > 0 && STRONG_PAIRS.has(`${w[i - 1]} ${x}`)))) return "strong";
  return w.some((x) => WEAK.has(x)) ? "weak" : undefined;
}
/** A whole reference Pi resolves ("$NAME", "${NAME}") or a command it runs ("!..."): never the value. */
const WHOLE_REFERENCE = /^\s*(?:\$\{?[A-Za-z_][A-Za-z0-9_]*\}?\s*$|!)/;
/** A reference inside a value: "${NAME}", "$NAME" (not "$$", Pi's literal "$"). */
const REFERENCE_SPAN = /(?<!\$)\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)/g;
const HAS_REFERENCE = /(?<!\$)\$(?:\{[A-Za-z_][A-Za-z0-9_]*\}|[A-Za-z_][A-Za-z0-9_]*)/;
/** An environment variable's name (upper case only: a lower-case key is a value): what a config names, not the key. */
const envNameShaped = (v: string) => /^[A-Z][A-Z0-9]*(?:_[A-Z0-9]+)+$/.test(v);
/** Key material: a run of 20+ letters and digits holding both, or 32+ characters without a blank mixing upper, lower and digits. */
export const keyMaterial = (v: string) =>
  (v.match(/[A-Za-z0-9]{20,}/g) ?? []).some((r) => /\d/.test(r) && /[A-Za-z]/.test(r)) || (v.length >= 32 && !/\s/.test(v) && /[A-Z]/.test(v) && /[a-z]/.test(v) && /\d/.test(v));
/** An address (scheme://...) or a path. */
const ADDRESS = /^[a-z][a-z0-9+.-]*:\/\/|^(?:~|\.{1,2})?\//i;
/** Secret query parameters of an address. */
const SECRET_QUERY = /[?&](?:token|key|api[_-]?key|apikey|access[_-]?token|secret|password|passwd|sig|signature|auth)=([^&#\s"']+)/gi;
/** An address's userinfo password. */
const URL_PASSWORD = /\b[a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]+:([^\s@/]+)@/gi;
/** A command-line flag and its inline value. */
const FLAG = /^--?([A-Za-z][A-Za-z0-9_-]*)(?:=([\s\S]*))?$/;

/**
 * The secret values of one of Pi's files (`name`: its file name, `text`: its content; pure): `values`, and `short`, how
 * many values a secret's key named were too short to mask (MIN_SECRET_LENGTH: the log says so). None when it is not
 * JSON. See the module comment for which values.
 */
export function piAgentSecrets(name: string, text: string): { values: HostSecret[]; short: number } {
  let doc: unknown;
  try { doc = JSON.parse(text); } catch { return { values: [], short: 0 }; }
  const out: HostSecret[] = [];
  const seen = new Set<string>();
  let short = 0;
  const auth = name === "auth.json";
  const add = (v: string) => {
    if (out.length >= VALUES_PER_FILE_MAX || seen.has(v) || v.length < MIN_SECRET_LENGTH || v.length > VALUE_MAX) return;
    seen.add(v);
    out.push({ value: v, label: name });
  };
  /** One literal candidate: the checks, then it, its bare token, its lines of key material. */
  const candidate = (c: string, kind: "strong" | "weak") => {
    const t = c.trim();
    if (!t) return;
    if (t.length < MIN_SECRET_LENGTH) { if (kind === "strong" || auth) short++; return; }
    if (t.length > VALUE_MAX || envNameShaped(t)) return;
    const material = keyMaterial(t);
    if (!material && ADDRESS.test(t)) return;
    if (kind === "weak" && !auth && !material) return;
    add(c);
    if (t !== c) add(t);
    const bare = /^(?:Bearer|Basic|token)\s+(\S+)$/i.exec(t)?.[1];
    if (bare) add(bare);
    if (/[\r\n]/.test(t)) for (const line of t.split(/\r?\n/)) { const l = line.trim(); if (l.length >= MIN_SECRET_LENGTH && keyMaterial(l)) add(l); }
  };
  /** A string a secret's name names: what Pi resolves left out, its literal parts as Pi reads them. */
  const take = (v: string, kind: "strong" | "weak") => {
    if (WHOLE_REFERENCE.test(v)) return;
    // "$$" is a literal "$" and "$!" a literal "!" to Pi (models.json); the file holds the escaped form (registered too)
    const unescape = (s: string) => s.replace(/\$([$!])/g, "$1");
    if (HAS_REFERENCE.test(v)) {
      for (const part of v.split(REFERENCE_SPAN)) { if (keyMaterial(part)) { candidate(part, kind); candidate(unescape(part), kind); } }
      return;
    }
    candidate(v, kind);
    if (unescape(v) !== v) candidate(unescape(v), kind);
  };
  /** Any string: an address's password and secret query values. */
  const addressParts = (v: string) => {
    if (!v.includes("://") && !/[?&]\w+=/.test(v)) return;
    for (const m of v.matchAll(URL_PASSWORD)) take(m[1]!, "strong");
    for (const m of v.matchAll(SECRET_QUERY)) { let x = m[1]!; try { x = decodeURIComponent(x); } catch {} take(m[1]!, "strong"); if (x !== m[1]) take(x, "strong"); }
  };
  const walk = (node: unknown, key: string | undefined, depth: number, parent: string) => {
    if (depth > 32 || out.length >= VALUES_PER_FILE_MAX) return;
    if (typeof node === "string") {
      addressParts(node);
      const kind = key === undefined ? undefined : parent === "headers" ? (headerLooksSecret(key, node) ? "strong" : undefined) : nameKind(key);
      if (kind) take(node, kind);
      // a JSON object inside a string (a service account's credentials as one value): its own secrets too
      const t = node.trim();
      if (depth < 8 && t.startsWith("{") && t.length <= PI_FILE_MAX) { try { walk(JSON.parse(t), undefined, depth + 1, ""); } catch {} }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((x, i) => {
        walk(x, typeof x === "string" ? key : undefined, depth + 1, parent);
        // a command line's flag: `--api-key VALUE` (the next one) or `--token=VALUE`
        const f = typeof x === "string" ? FLAG.exec(x) : null;
        const kind = f ? nameKind(f[1]!) : undefined;
        if (!f || !kind) return;
        const next = node[i + 1];
        const value = f[2] ?? (typeof next === "string" && !next.startsWith("-") ? next : undefined);
        if (value !== undefined) take(value, kind);
      });
      return;
    }
    if (!node || typeof node !== "object") return;
    for (const [k, v] of Object.entries(node as Record<string, unknown>)) walk(v, k, depth + 1, (key ?? "").toLowerCase());
  };
  walk(doc, undefined, 0, "");
  // as the file writes it (an escape: "\n", "\/", "\u…"): every string literal of the file whose text is a value's
  for (const { value } of [...out]) { const esc = JSON.stringify(value).slice(1, -1); if (esc !== value) add(esc); }
  if (text.includes("\\")) {
    for (const m of text.matchAll(/"((?:[^"\\\r\n]|\\.){16,})"/g)) {
      const raw = m[1]!;
      if (!raw.includes("\\")) continue;
      let decoded: unknown;
      try { decoded = JSON.parse(`"${raw}"`); } catch { continue; }
      if (typeof decoded === "string" && seen.has(decoded)) add(raw);
    }
  }
  return { values: out, short };
}

/** A file's identity as the checks compare it (inode, size, mtime, ctime). */
type Stamp = string;
const stampOf = (st: { ino: number; size: number; mtimeMs: number; ctimeMs: number }): Stamp => `${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`;
/** One regular file (a link followed) of at most `max` bytes (a FIFO never blocks: O_NONBLOCK) and its stamp; "unusable" otherwise. */
function readSmall(path: string, max: number): { text: string; stamp: Stamp } | "missing" | "unusable" {
  let fd: number;
  try { fd = openSync(path, fsc.O_RDONLY | fsc.O_NONBLOCK); }
  catch (e: any) { return e?.code === "ENOENT" || e?.code === "ENOTDIR" ? "missing" : "unusable"; }
  try {
    const st = fstatSync(fd);
    if (!st.isFile() || st.size > max) return "unusable";
    const buf = Buffer.alloc(Math.min(st.size, max) + 1);
    let n = 0;
    for (let got = 0; n < buf.length && (got = readSync(fd, buf, n, buf.length - n, null)) > 0;) n += got;
    if (n > max) return "unusable";
    return { text: buf.subarray(0, n).toString("utf8"), stamp: stampOf(st) };
  } catch { return "unusable"; } finally { try { closeSync(fd); } catch {} }
}
/** A file name as the log shows it (a control character would start a line of its own). */
const shown = (n: string) => n.replace(/[\x00-\x1f\x7f]/g, "?");

export type HostKeysOptions = {
  /** Pi's folder (piAgentDir); undefined: none looked at. */
  piDir: string | undefined;
  /** How the log names it (piAgentLabel; default "~/.pi/agent"). */
  piLabel?: string;
  /** The server's log (file names and counts only). */
  log: (line: string) => void;
  /** CHECK_MS (tests: 0 = no timer, check() by hand). */
  checkMs?: number;
  /** Watch the folder (default true; tests). */
  watch?: boolean;
  /** HOST_VALUES_MAX (tests). */
  maxValues?: number;
};
export type HostKeys = {
  /** Looks at the files now (sync): a changed one is read again and its values registered. */
  check(): void;
  /** How many values were registered so far (counts only; tests and the log). */
  readonly registered: number;
  close(): void;
};

/** Reads Pi's files now and keeps them registered as they change (see the module comment). Never throws. */
export function createHostKeys(o: HostKeysOptions): HostKeys {
  /** Per file: the stamp last looked at ("unusable:<stamp>" for one that would not do: logged once per version). */
  const stamps = new Map<string, Stamp>();
  /** The values these files registered (counted once each: a file read again gives most of them again). */
  const mine = new Set<string>();
  let watcher: FSWatcher | undefined, watchedIno = -1;
  let closed = false, capped = false, cut = false;
  let soon: ReturnType<typeof setTimeout> | undefined;
  const say = (line: string) => { try { o.log(line); } catch {} };
  const where = (f: string) => `${o.piLabel ?? "~/.pi/agent"}/${shown(f)}`;
  const dropWatch = () => { try { watcher?.close(); } catch {} watcher = undefined; watchedIno = -1; };

  const readPi = () => {
    const dir = o.piDir;
    if (!dir) return;
    let ino: number, all: string[];
    try { ino = statSync(dir).ino; all = readdirSync(dir).filter((n) => n.endsWith(".json") && !n.startsWith(".")); }
    catch { dropWatch(); return; }
    // (a folder removed and made again: a new watch on the new one)
    if (watcher && watchedIno !== ino) dropWatch();
    if (!watcher && o.watch !== false && !closed) {
      try {
        watcher = watch(dir, { persistent: false }, () => { if (!soon && !closed) soon = setTimeout(() => { soon = undefined; check(); }, 0); });
        watcher.on("error", () => dropWatch());
        watchedIno = ino;
      } catch { watcher = undefined; }
    }
    const names = [...PI_FIRST.filter((n) => all.includes(n)), ...all.filter((n) => !PI_FIRST.includes(n)).sort()];
    if (names.length > PI_FILES_MAX && !cut) { cut = true; say(`masking: ${o.piLabel ?? "~/.pi/agent"} has ${names.length} .json files; only ${PI_FILES_MAX} are read`); }
    for (const name of names.slice(0, PI_FILES_MAX)) {
      const path = join(dir, name);
      // a stat first: read only a file whose identity changed
      let st;
      try { st = statSync(path); } catch { stamps.delete(name); continue; }
      const stamp = stampOf(st);
      if (stamps.get(name) === stamp || stamps.get(name) === `unusable:${stamp}`) continue;
      const got = st.isFile() && st.size <= PI_FILE_MAX ? readSmall(path, PI_FILE_MAX) : "unusable";
      if (got === "missing") { stamps.delete(name); continue; }
      if (got === "unusable") {
        stamps.set(name, `unusable:${stamp}`);
        say(`masking: ${where(name)} not read (not a regular file of at most ${PI_FILE_MAX} bytes, or unreadable)`);
        continue;
      }
      stamps.set(name, got.stamp);
      let json = true;
      try { JSON.parse(got.text); } catch { json = false; }
      if (!json) { say(`masking: ${where(name)} not read (not JSON)`); continue; }
      const { values, short } = piAgentSecrets(name, got.text);
      let n = 0;
      for (const v of values) {
        if (mine.has(v.value)) { n++; continue; }
        if (mine.size >= (o.maxValues ?? HOST_VALUES_MAX)) {
          if (!capped) { capped = true; say(`masking: ${o.maxValues ?? HOST_VALUES_MAX} values of the owner's key files are masked; no more are taken until the server restarts`); }
          break;
        }
        if (registerSecret(v.value, where(name))) { mine.add(v.value); n++; }
      }
      if (n || short) say(`masking: ${where(name)} read: ${n} value(s) masked${short ? `; ${short} secret value(s) shorter than ${MIN_SECRET_LENGTH} characters are not masked` : ""}`);
    }
  };

  const check = () => {
    if (closed) return;
    try { readPi(); } catch (e: any) { say(`masking: the owner's key files could not be checked (${typeof e?.code === "string" ? e.code : "error"})`); }
  };
  check();
  const ms = o.checkMs ?? CHECK_MS;
  const timer = ms > 0 ? setInterval(check, ms) : undefined;
  (timer as any)?.unref?.();
  return {
    check,
    get registered() { return mine.size; },
    close() {
      closed = true;
      if (timer) clearInterval(timer);
      if (soon) clearTimeout(soon);
      dropWatch();
    },
  };
}
