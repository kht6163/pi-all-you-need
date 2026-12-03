// A PATH's absolute entries (Stage 6.6y: one rule for the places that look a program up on the server's PATH or write
// a PATH out — src/github.ts ghPath, src/git-host.ts gitHostPath, src/ssh/binary.ts findClient and madePath,
// src/service.ts's unit; Stage 6.9r, D373: the SSH remote helper's runs, src/ssh/remote-run.ts programFile): an empty
// entry, "." or a relative one would be looked up from the cwd of whoever reads it (the server's, maybe a project
// folder an agent writes; the unit's working directory, the checkout; a remote run's folder, the project). No imports:
// src/service.ts is a leaf module (bin/piayn.ts loads it before any home exists), and the remote helper bundles it.
// (Stage 7.1m, D380) ownCommandEnv: the environment of what piayn starts for itself in a project's folder carries
// only those entries too (and its loader's and git's paths likewise), so what THAT starts by name (git's filter
// drivers, git-<sub>, a /bin/sh script's tar) or loads is not looked up in the project either; (Stage 7.4e, D385) and
// so do the runtimes' variables the language servers' node, bun and python read files by (RUNTIME_LISTS,
// RUNTIME_PATHS; NODE_OPTIONS: its options on NODE_OPTIONS_KEPT, Stage 7.4h, D387), (Stage 7.5a, D388) and the data
// they and the C library read by one: ICU's, the time zones', git's messages, the locales'; (Stage 7.5b, D389) a
// Windows host's the same way, by its rules (WIN32_RUNTIME_LISTS, WIN32_RUNTIME_PATHS, git's, NODE_OPTIONS).

/** PATH's absolute entries, each once, in their order; `keep` drops more (a control character in a value written out). */
export function absolutePathEntries(path: string | undefined, keep: (dir: string) => boolean = () => true): string[] {
  return [...new Set((path ?? "").split(":").filter((d) => d.startsWith("/") && keep(d)))];
}

/**
 * (Stage 6.9r, D373) A Windows PATH's absolute entries, in their order: a drive's folder (`C:\x`, `C:/x`) or a UNC
 * path (`\\server\share\x`). The entries are cut as libuv cuts them (src/win/process.c search_path: at ";", an entry
 * that starts with a quote " or ' running to its closing quote first, the quotes dropped); left out are those libuv
 * would join to the spawn's folder (an empty one, ".", a relative one; "C:x" when the folder is on C:) and "\x"
 * (the root of the folder's drive): not absolute, so not taken, as absolutePathEntries does not.
 */
export function absoluteWin32PathEntries(path: string | undefined): string[] {
  const p = path ?? "";
  const out: string[] = [];
  let end = 0;
  for (let first = true; end < p.length; first = false) {
    if (!first || p[0] === ";") end++; // past the ";" the last entry ended at (or a leading one)
    const start = end;
    let from = start;
    const q = p[start];
    if (q === '"' || q === "'") { const close = p.indexOf(q, start + 1); from = close === -1 ? p.length : close; }
    const semi = p.indexOf(";", from);
    end = semi === -1 ? p.length : semi;
    let d = p.slice(start, end);
    if (d[0] === '"' || d[0] === "'") d = d.slice(1);
    if (d.endsWith('"') || d.endsWith("'")) d = d.slice(0, -1);
    if (absoluteWin32Path(d)) out.push(d);
  }
  return out;
}

/**
 * (Stage 6.9r, D373; a function of its own, Stage 7.5b) An absolute Windows path: a drive's folder (`C:\x`, `C:/x`), a
 * UNC path with its server and share (`\\srv\share\x`) or a device's (`\\?\`, `\\.\`). (Stage 7.5b review) Not `1:\x`
 * nor `\\srv` alone: node's path.win32 resolves them under the folder (`D:\proj\1:\x`) or its drive's root.
 */
export function absoluteWin32Path(d: string): boolean {
  return /^[A-Za-z]:[\\/]/.test(d) || /^[\\/]{2}(?:[?.][\\/]|[^\\/]+[\\/][^\\/])/.test(d);
}

/**
 * An environment's PATH (Windows: any spelling, the first of them in sort order — node keeps that one for the child; a
 * Windows host's login environment spells it Path); none: `none`.
 */
export function envPath(env: Readonly<Record<string, string | undefined>>, win: boolean, none?: string): string | undefined {
  if (!win) return typeof env.PATH === "string" ? env.PATH : none;
  const k = Object.keys(env).filter((x) => x.toUpperCase() === "PATH").sort()[0];
  return k === undefined ? none : env[k];
}

/**
 * (Stage 7.6h, D401) A program file Windows does not start as it is: a .bat or .cmd (CreateProcess hands one that is no
 * executable image to cmd.exe, which reads its command line by its own rules — BatBadBut, CVE-2024-27980: node refuses
 * to spawn one without a shell), compared as Windows opens a name (any case, trailing dots and blanks dropped; an 8.3
 * short name keeps its first three letters: NPX~1.CMD), or a name with a stream (":" past the drive). Any separator.
 */
export function winBatchFile(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1).replace(/[. ]+$/, "");
  return name.includes(":") || /\.(?:bat|cmd)$/i.test(name);
}
/**
 * (Stage 7.6h, D401; the review's allowlist) A file a Windows host starts as it is: its name ends in .exe or .com —
 * nothing cmd.exe reads (winBatchFile), no name libuv extends (one without an extension: it tries name.com and
 * name.exe, never the name itself), no trailing dot or blank, no stream.
 */
export function winProgramName(path: string): boolean {
  const name = path.slice(Math.max(path.lastIndexOf("\\"), path.lastIndexOf("/")) + 1);
  return /^[^:]*\.(?:exe|com)$/i.test(name);
}

/**
 * (Stage 7.1m, D380) A posix PATH when the environment has none or none of its entries is absolute: node's default.
 * Never an empty PATH (one empty entry: the folder a command runs in) nor none at all (bash's built-in default ends in
 * "."; dash's and the others' differ).
 */
export const FALLBACK_PATH = "/usr/bin:/bin";
/**
 * (Stage 7.1m, D380) The posix variables a program's loader reads as lists of files or folders (glibc's ld.so, macOS's
 * dyld): an entry that is not absolute names one in the folder the program runs in (glibc takes even an empty
 * LD_LIBRARY_PATH entry for it, as a shell's `export LD_LIBRARY_PATH=$LD_LIBRARY_PATH:/opt/x` leaves one). LD_PRELOAD's
 * entries may be separated by blanks too.
 */
export const LOADER_LISTS = ["LD_LIBRARY_PATH", "LD_PRELOAD", "LD_AUDIT", "DYLD_LIBRARY_PATH", "DYLD_FALLBACK_LIBRARY_PATH", "DYLD_FRAMEWORK_PATH", "DYLD_FALLBACK_FRAMEWORK_PATH", "DYLD_INSERT_LIBRARIES"] as const;
/**
 * (Stage 7.1m, D380) The single paths git takes from the environment for the programs and configs it reads: one that
 * is not absolute is read in the folder git runs in (git-<sub> and its helpers; a global config that names filter
 * drivers; (Stage 7.5a, D388) its message catalogs, bound by bindtextdomain when the locale is not C: their
 * translations are printf formats — one with more %s than its message made git crash, measured; and its system config,
 * GIT_CONFIG_SYSTEM, which piayn's git skips by GIT_CONFIG_NOSYSTEM but a git started otherwise would read). (HOME is
 * the account's, from sshd.)
 */
export const GIT_PATHS = ["GIT_EXEC_PATH", "GIT_CONFIG_GLOBAL", "XDG_CONFIG_HOME", "GIT_TEXTDOMAINDIR", "GIT_CONFIG_SYSTEM"] as const;
/** (Stage 7.1m, D380) A shell's start files (bash -c reads $BASH_ENV; an interactive sh $ENV): never piayn's own commands'. */
export const SHELL_START_FILES = ["BASH_ENV", "ENV"] as const;
/**
 * (Stage 7.4e, D385) The lists of folders the runtimes (a language server's, the C library under them) read modules,
 * libraries or certificates from: node's and bun's NODE_PATH (a module a server requires and does not find beside it),
 * python's PYTHONPATH (basedpyright runs `python3 -c` without -I in the project's folder: site.py imports a
 * sitecustomize from there, an entry's json.py hides the stdlib's), glibc's GCONV_PATH (iconv's modules, dlopen'd: git
 * converting a commit's encoding) and LOCPATH, OpenSSL's SSL_CERT_DIR. An entry that is not absolute is the folder the
 * runtime runs in (python: an empty one too). (Stage 7.5a, D388) And the data ICU reads, a list to it (its
 * UDataPathIterator cuts at ":", an empty entry passed over): node's NODE_ICU_DATA (its data folder), ICU's own ICU_DATA
 * (bun's; node's built-in ICU reads none) and ICU_TIMEZONE_FILES_DIR (every ICU; read before its built-in zones: files
 * that are none made node's zone unknown and bun abort, measured); the locale folders of musl (MUSL_LOCPATH;
 * MUSL_LOCALE_PATH in its locale patches of 2026-10, not released) and of Guix's glibc (GUIX_LOCPATH).
 */
export const RUNTIME_LISTS = [
  "NODE_PATH", "PYTHONPATH", "GCONV_PATH", "LOCPATH", "SSL_CERT_DIR", "NODE_ICU_DATA", "ICU_DATA", "ICU_TIMEZONE_FILES_DIR", "MUSL_LOCPATH", "MUSL_LOCALE_PATH",
  "GUIX_LOCPATH",
] as const;
/**
 * (Stage 7.4e, D385) The single files and folders the runtimes read code or trust from (PYTHONHOME prefix[:exec_prefix]):
 * a relative one is in the folder the runtime runs in — python's stdlib (encodings, site) read from there, a user base's
 * .pth files run, a pycache prefix's .pyc files loaded; node's compile cache and extra CA certificates; OpenSSL's
 * configuration (node reads OPENSSL_CONF at its start: an engine's or a provider's library, dlopen'd), modules and
 * engines folders, certificate file; bun's transpiler cache (its compiled output of a large file, run in its place; ""
 * and "0" turn it off); the XDG base folders (the spec has a relative one ignored; tsserver's typings cache, where npm
 * runs, is XDG_CACHE_HOME's) and HOME itself (node's ~/.node_modules, python's ~/.local; sshd's is absolute, a login
 * profile could make it otherwise). (Stage 7.5a, D388) And glibc's TZDIR (the folder TZ's zone is read under: python's
 * start, node's, bun's and git's dates read it), Nix's glibc's locale archive (LOCALE_ARCHIVE, LOCALE_ARCHIVE_2_27),
 * and python's PYTHONEXECUTABLE and __PYVENV_LAUNCHER__ (every platform's, CPython Modules/getpath.py: the executable it
 * finds its pyvenv.cfg, ._pth and stdlib beside — a relative one ran the project's json.py in basedpyright's python -c,
 * review-measured).
 */
export const RUNTIME_PATHS = [
  "PYTHONHOME", "PYTHONUSERBASE", "PYTHONPYCACHEPREFIX", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS", "OPENSSL_CONF", "OPENSSL_MODULES",
  "OPENSSL_ENGINES", "SSL_CERT_FILE", "BUN_RUNTIME_TRANSPILER_CACHE_PATH", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "HOME",
  "TZDIR", "LOCALE_ARCHIVE", "LOCALE_ARCHIVE_2_27", "PYTHONEXECUTABLE", "__PYVENV_LAUNCHER__",
] as const;
/**
 * (Stage 7.5a, D388) A TZ that names a file in the folder it is read in: one starting with "." after one ":" (musl maps
 * it as it is, src/time/__tz.c do_tzset; uutils' date too, measured), one with a ".." part (glibc joins a relative name
 * to TZDIR: "Asia/../../../proc/self/cwd/x" climbs out) or under /proc or /dev (/proc/self/cwd is the folder). Any
 * other is kept: glibc reads a relative name under TZDIR (absolute now, or its own) even "./x", ICU takes TZ as a zone's
 * name, musl looks a name without "." up in its zone folders; a rule (KST-9) has no file. (Not covered: uutils' date,
 * ls -l and stat, jiff, read a name no zone folder has — any, on a host without tzdata — in their folder: a Rust
 * parser, the times they show; piayn's own scripts run none of them.)
 */
export function tzNamesFolderFile(tz: string): boolean {
  const f = tz.startsWith(":") ? tz.slice(1) : tz;
  return f.startsWith(".") || f.split("/").includes("..") || /^\/(?:proc|dev)(?:\/|$)/.test(f);
}
/**
 * (Stage 7.5c, D390) What OPENSSL_CONF_INCLUDE becomes beside an OPENSSL_CONF kept (`conf`, absolute; undefined: none):
 * OpenSSL 3 reads a relative `.include` of its configuration under OPENSSL_CONF_INCLUDE, before the file's own
 * `.pragma includedir` (crypto/conf/conf_def.c), and with neither the name as it is, in the folder the program runs in:
 * the project's file read in place of the account's, an engine it names by dynamic_path dlopen'd (node 24's OpenSSL
 * 3.5.4 and python 3.14's 3.5.5, measured; a nested or a folder's include alike). So with an OPENSSL_CONF kept (the
 * owner's decision: an account's company CA or FIPS settings stay), one that is none or not absolute (`abs`) is that
 * file's folder (`folder`; one that is not `abs`: OPENSSL_CONF goes too) — where such a name is meant to be; without
 * one (the system's configuration, whose folder is each runtime's own OPENSSLDIR), a relative one goes. Returns [what
 * OPENSSL_CONF_INCLUDE becomes (undefined: it goes), whether OPENSSL_CONF goes]. Not covered: a relative dynamic_path in
 * the account's own files, OpenSSL 1.1 (it reads no OPENSSL_CONF_INCLUDE: a host's node or curl on 1.1.1), the system
 * configuration's relative includes; any configuration's absolute `.pragma includedir` gives way to the folder (the
 * variable reaches every OpenSSL 3 the commands start).
 */
function opensslInclude(conf: string | undefined, include: string | undefined, abs: (p: string) => boolean, folder: (conf: string) => string): [string | undefined, boolean] {
  if (conf === undefined) return [include !== undefined && abs(include) ? include : undefined, false];
  if (include !== undefined && abs(include)) return [include, false];
  const f = folder(conf);
  return abs(f) ? [f, false] : [undefined, true];
}
/**
 * (Stage 7.5b, D389) The RUNTIME_LISTS a Windows host's runtimes read, ";" lists cut without reading quotes (node's
 * NODE_PATH: path.delimiter; python's; OpenSSL's LIST_SEPARATOR_CHAR; ICU's U_PATH_SEP_CHAR): what git starts there
 * from the account's own config (a node or python filter or merge driver) runs in the project's folder. glibc's and
 * musl's (GCONV_PATH, LOCPATH, MUSL_*) are no Windows runtime's.
 */
export const WIN32_RUNTIME_LISTS = ["NODE_PATH", "PYTHONPATH", "SSL_CERT_DIR", "NODE_ICU_DATA", "ICU_DATA", "ICU_TIMEZONE_FILES_DIR"] as const;
/**
 * (Stage 7.5b, D389) The RUNTIME_PATHS a Windows host's runtimes read (PYTHONHOME prefix[;exec_prefix], CPython
 * getpath.py's DELIM), and HOME: Git for Windows reads its global config under it when set (compat/mingw.c computes
 * one only when there is none); python's APPDATA (its user site, whose .pth files run: Lib/site.py) and the py
 * launcher's VIRTUAL_ENV (it starts VIRTUAL_ENV\Scripts\python.exe: PC/launcher2.c). TZDIR, the locale archives and the
 * XDG data folders are no Windows runtime's. (Not here: USERPROFILE, HOMEDRIVE and HOMEPATH — Windows sets them from
 * the profile, and libuv puts them back from the helper's own when they are missing: src/win/process.c required_vars.)
 */
export const WIN32_RUNTIME_PATHS = [
  "PYTHONHOME", "PYTHONUSERBASE", "PYTHONPYCACHEPREFIX", "PYTHONEXECUTABLE", "__PYVENV_LAUNCHER__", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS",
  "OPENSSL_CONF", "OPENSSL_MODULES", "OPENSSL_ENGINES", "SSL_CERT_FILE", "BUN_RUNTIME_TRANSPILER_CACHE_PATH", "HOME", "APPDATA", "VIRTUAL_ENV",
] as const;
/** (Stage 7.4e) A RUNTIME_PATHS value that names no file: bun's transpiler cache turned off. */
const NOT_A_PATH: Record<string, readonly string[]> = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: ["", "0"] };
/**
 * (Stage 7.4h, D387; Stage 7.4e, D385 kept the heap's sizes alone) The options of NODE_OPTIONS piayn's own commands keep
 * (the owner's decision: an account's company CA, proxy or loader still reaches its language servers), by their name as
 * node knows it, and how each takes its value: "flag", none (node reads `--enable-source-maps=false` as on: a flag with
 * "=" is not kept; NODE_FLAG_OPPOSITES turn it off); "paths", an absolute path (nodeOptionPath) of a module node runs
 * first, each given one kept; "number"; "heap", a number V8 takes after "=" alone; "percent", over 0 and up to 100; or
 * one of a few words (dns: ipv6first, node 20.13 and later, is not one: an older node stops at it). Off the list, among
 * the rest: --require and -r (node resolves even an absolute one through the package.json above the folder it runs in:
 * `{"name": "", "exports": {"./*": ...}}` there names the project's file in its place — measured), --openssl-config (a
 * configuration's relative .include and module are read in that folder), --inspect* and --debug* (a debugger's
 * port), --env-file* (D381, D383), a config node reads from its folder (--experimental-default-config-file).
 */
export const NODE_OPTIONS_KEPT: ReadonlyMap<string, NodeOptionRule> = new Map<string, NodeOptionRule>([
  ["--import", "paths"], ["--experimental-loader", "paths"],
  ["--use-openssl-ca", "flag"], ["--use-bundled-ca", "flag"], ["--use-system-ca", "flag"], ["--openssl-legacy-provider", "flag"], ["--use-env-proxy", "flag"],
  ["--tls-min-v1.0", "flag"], ["--tls-min-v1.1", "flag"], ["--tls-min-v1.2", "flag"], ["--tls-min-v1.3", "flag"], ["--tls-max-v1.2", "flag"], ["--tls-max-v1.3", "flag"],
  ["--enable-source-maps", "flag"], ["--no-warnings", "flag"], ["--no-deprecation", "flag"],
  ["--dns-result-order", ["ipv4first", "verbatim"]], ["--max-http-header-size", "number"],
  ["--max-old-space-size", "heap"], ["--max-semi-space-size", "heap"], ["--max-old-space-size-percentage", "percent"],
]);
type NodeOptionRule = "flag" | "paths" | "number" | "heap" | "percent" | readonly string[];
/**
 * (Stage 7.4h) Options off NODE_OPTIONS_KEPT that take a value, the next word when not given with "=": that word is
 * theirs, not an option, as node reads it (with one this list lacks, the options end there: its value is no option).
 */
const NODE_OPTION_VALUES: ReadonlySet<string> = new Set([
  "--require", "--openssl-config", "--conditions", "--title", "--inspect-port", "--debug-port", "--disable-warning", "--unhandled-rejections",
  "--redirect-warnings", "--tls-cipher-list", "--tls-keylog", "--icu-data-dir", "--input-type", "--diagnostic-dir", "--report-dir", "--report-directory",
  "--report-filename", "--report-signal", "--heapsnapshot-signal", "--secure-heap", "--secure-heap-min", "--env-file", "--env-file-if-exists",
]);
/** (Stage 7.4h) node's other names ("-r=x" node refuses: "=" only after "--"). */
const NODE_OPTION_ALIASES: ReadonlyMap<string, string> = new Map([["-r", "--require"], ["-C", "--conditions"], ["--loader", "--experimental-loader"]]);
/** (Stage 7.4h) What turns a kept flag off, as node reads it: --no-X for --X, --X for a --no-X (--warnings, --deprecation). */
const NODE_FLAG_OPPOSITES: ReadonlyMap<string, string> = new Map(
  [...NODE_OPTIONS_KEPT].filter(([, r]) => r === "flag").map(([n]) => [n.startsWith("--no-") ? `--${n.slice(5)}` : `--no-${n.slice(2)}`, n]),
);
/** (Stage 7.4h) The longest NODE_OPTIONS written (Linux takes no environment string past 128 KiB; a login profile's is short). */
export const NODE_OPTIONS_MAX = 64 * 1024;
/**
 * (Stage 7.4h, D387) A path NODE_OPTIONS keeps: absolute and not "//" (an --import's URL would name a host), of ASCII
 * letters, digits and _ . + , @ = : ~ / - alone — no blank of any kind (node cuts at " "; another reader may cut at a
 * tab or a Unicode one), quote, backslash (node's escape inside quotes), control character, "%", "?" or "#" (an
 * --import's URL decodes and cuts at them), so the word reads the same to node and to any reader that cuts at blanks —
 * with no "." or ".." part and not under /proc or /dev (/proc/self/cwd, /dev/fd/N: the folder node runs in, its files).
 * (A Windows host's: nodeOptionFileUrl.)
 */
export function nodeOptionPath(p: string): boolean {
  return /^\/(?!\/)[A-Za-z0-9_.+,@=:~/-]*$/.test(p) && !/^\/(?:proc|dev)(?:\/|$)/.test(p) && !p.split("/").some((part) => part === "." || part === "..");
}

/**
 * (Stage 7.5b, D389) A module NODE_OPTIONS keeps on a Windows host: a file URL of a drive's file, `file:///X:/...` —
 * node's module loader reads "C:\x" as a URL of the scheme "c:" and refuses it (lib/internal/modules/esm/load.js
 * throwIfUnsupportedURLScheme: "On Windows, absolute paths must be valid file:// URLs"), "/x" as the root of the drive
 * of the folder it runs in, "file://h/" names another machine. Of nodeOptionPath's characters but ":" past the drive
 * (an alternate data stream), so node and any reader cutting at blanks read the word as written; no ".", ".." or empty
 * part.
 */
export function nodeOptionFileUrl(u: string): boolean {
  const m = /^file:\/\/\/[A-Za-z]:(\/[A-Za-z0-9_.+,@=~/-]*)$/.exec(u);
  return !!m && !m[1]!.includes("//") && !m[1]!.split("/").some((part) => part === "." || part === "..");
}

/**
 * (Stage 7.4h, D387) NODE_OPTIONS' words as node cuts them (src/node_options.cc ParseNodeOptionsEnvVar): at " " alone
 * (a tab or a newline is inside a word); a double quote opens and closes a run no blank cuts (`""` alone makes no
 * word); inside one a backslash takes the next character as it is (outside, a backslash is itself). null: a string
 * node refuses whole (a quote left open, a backslash ending one). (Its special characters are ASCII: cutting UTF-16 code
 * units is cutting node's UTF-8 bytes.)
 */
function nodeOptionWords(s: string): string[] | null {
  const words: string[] = [];
  let quoted = false, apart = true;
  for (let i = 0; i < s.length; i++) {
    let c = s[i]!;
    if (c === "\\" && quoted) {
      if (i + 1 === s.length) return null;
      c = s[++i]!;
    } else if (c === " " && !quoted) { apart = true; continue; }
    else if (c === '"') { quoted = !quoted; continue; }
    if (apart) words.push(c); else words[words.length - 1] += c;
    apart = false;
  }
  return quoted ? null : words;
}

/** (Stage 7.4h) Whether `value` is one a NODE_OPTIONS_KEPT rule keeps (a module's: `win`, a Windows host's rule). */
function nodeOptionValueOk(rule: Exclude<NodeOptionRule, "flag">, value: string, win: boolean): boolean {
  if (rule === "paths") return win ? nodeOptionFileUrl(value) : nodeOptionPath(value);
  if (rule === "number" || rule === "heap") return /^\d{1,9}$/.test(value);
  if (rule === "percent") return /^\d{1,3}(?:\.\d{1,6})?$/.test(value) && Number(value) > 0 && Number(value) <= 100;
  return rule.includes(value);
}

/**
 * (Stage 7.4h, D387) What NODE_OPTIONS keeps for piayn's own commands on a posix host: the options on
 * NODE_OPTIONS_KEPT as node would have applied them, each written anew as `--name` or `--name=value` (node's name: "_"
 * read as "-", NODE_OPTION_ALIASES), one blank apart; undefined when none (or longer than NODE_OPTIONS_MAX). The string
 * is read as node reads it: its words (nodeOptionWords; none of it when node refuses it whole), the options ending
 * where node's end, at the first word that is none ("-" too) and at "--" (node refuses it); `--name=value` only after
 * "--"; an option that takes a value without "=" takes the next word (NODE_OPTIONS_KEPT's, NODE_OPTION_VALUES), as node
 * does, unless it starts with "-" (node refuses that), so that word is never read as an option of its own; a "heap"
 * one takes none (V8 refuses it). Then each option as node applies it: a flag on or off as its last mention
 * (NODE_FLAG_OPPOSITES), a single value as its last one — kept only when that one is (a value off the rule, or a flag
 * with "=": the option goes) — each --import and --experimental-loader on its own. `nodeFlags`: the names the node that
 * reads it takes in NODE_OPTIONS (its process.allowedNodeEnvironmentFlags): one it lacks is not kept (an older node
 * would refuse the whole string). So every word written is one of the list's, which node and any reader cutting at
 * blanks read as written; and where node takes the string, what is kept is what node applied, never another value.
 * (Stage 7.5b, D389) `win`: a Windows host's — node cuts and reads the string there with the same code
 * (src/node_options.cc ParseNodeOptionsEnvVar has no platform's branch), a module is kept by nodeOptionFileUrl.
 */
export function keptNodeOptions(s: string, nodeFlags?: ReadonlySet<string>, win = false): string | undefined {
  const words = nodeOptionWords(s);
  if (!words) return undefined;
  // each option as node applies it, in its order: the key a later mention replaces (each path its own), the word or null
  const applied: [key: string, word: string | null][] = [];
  for (let i = 0; i < words.length; i++) {
    const w = words[i]!;
    if (w.length < 2 || w[0] !== "-" || w === "--") break;
    const eq = w.startsWith("--") ? w.indexOf("=") : -1;
    let name = eq === -1 ? w : w.slice(0, eq);
    if (name.startsWith("--")) name = `--${name.slice(2).replace(/_/g, "-")}`;
    name = NODE_OPTION_ALIASES.get(name) ?? name;
    const off = NODE_FLAG_OPPOSITES.get(name);
    if (off !== undefined) { applied.push([off, null]); continue; }
    const rule = NODE_OPTIONS_KEPT.get(name);
    const takes = rule === undefined ? NODE_OPTION_VALUES.has(name) : rule !== "flag" && rule !== "heap";
    let value: string | undefined;
    if (eq !== -1) value = w.slice(eq + 1);
    else if (takes && i + 1 < words.length && !words[i + 1]!.startsWith("-")) value = words[++i];
    if (rule === undefined) continue;
    const ok = rule === "flag" ? eq === -1 : value !== undefined && nodeOptionValueOk(rule, value, win);
    const word = !ok || (nodeFlags && !nodeFlags.has(name)) ? null : rule === "flag" ? name : `${name}=${value}`;
    applied.push([rule === "paths" ? `${name} ${i}` : name, word]);
  }
  const last = new Map(applied.map(([key], j) => [key, j]));
  const out = applied.filter(([key, word], j) => word !== null && last.get(key) === j).map(([, word]) => word).join(" ");
  return out && out.length <= NODE_OPTIONS_MAX ? out : undefined;
}

/**
 * (Stage 7.1m, D380) The environment of a command piayn starts for itself in a project's folder (on an SSH host:
 * src/ssh/remote-run.ts runCommand, unless the run is the user's own command): `env`, its search lists cut to their
 * absolute entries, so neither the command nor anything it starts by name (git's filter drivers such as git-lfs,
 * git-<sub>, a credential helper, a /bin/sh script's tar or mkdir, a language server's cargo) or loads is looked up in
 * that folder through an empty, "." or relative entry. posix: PATH's absolutePathEntries, joined by ":" (none left, or
 * no PATH: FALLBACK_PATH); LOADER_LISTS keep their absolute entries (none left: the variable goes); a GIT_PATHS value
 * that is not absolute goes; SHELL_START_FILES go; (Stage 7.4e, D385) RUNTIME_LISTS keep their absolute entries (none
 * left: the variable goes), a RUNTIME_PATHS value goes unless it is absolute (PYTHONHOME: each of its ":" parts) or
 * names no file (NOT_A_PATH), and (Stage 7.4h, D387) NODE_OPTIONS is keptNodeOptions' (none: it goes; `nodeFlags`, the
 * helper's node's own, src/ssh/remote-run.ts) — the options on its list alone, written anew, so what reaches node is
 * these words whatever the rest was; (Stage 7.5a, D388) a TZ naming a file by "." goes (tzNamesFolderFile);
 * (Stage 7.5c, D390) OPENSSL_CONF_INCLUDE is opensslInclude's ("" is OpenSSL's "/": absolute). (bun
 * reads no NODE_OPTIONS; a language server's BUN_OPTIONS is the server's, src/lsp/servers.ts lspRuntime; python -c
 * reads no PYTHONSTARTUP.) Windows (no language server runs there, src/ssh/remote.ts lspHost; what piayn starts
 * there is git, with what the account's own git config names): absoluteWin32PathEntries of the PATH node passes on
 * (any spelling: the first in sort order, as remote-run.ts pathOf; the other spellings go; none: `parentPath`, the
 * helper's own, which libuv would copy into an environment without one), an entry holding ";" or a quote dropped (Git
 * for Windows and MSYS2 split PATH at ";" without reading quotes), none left: an empty PATH; and
 * NoDefaultCurrentDirectoryInExePath set (CreateProcess, cmd, Go 1.19+, libuv 1.48+ then never look in the folder
 * first; only its presence counts). (Stage 7.5b, D389) And the variables a node or python filter git starts there reads
 * files by, and git's own, each by the spelling node passes on (the others go): WIN32_RUNTIME_LISTS keep their
 * absoluteWin32Path entries cut at ";" (none holding a quote; none left: the variable goes), a WIN32_RUNTIME_PATHS or
 * GIT_PATHS value goes unless it is one (PYTHONHOME: each of its ";" parts) or names no file (NOT_A_PATH), and
 * NODE_OPTIONS is keptNodeOptions' by a Windows host's rule; (Stage 7.5c, D390) OPENSSL_CONF_INCLUDE opensslInclude's
 * (a drive's root keeps its separator). The rest of the environment is kept as it is.
 */
export function ownCommandEnv(env: Record<string, string | undefined>, o: { win: boolean; parentPath?: string; nodeFlags?: ReadonlySet<string> }): Record<string, string | undefined> {
  const out = { ...env };
  if (!o.win) {
    out.PATH = absolutePathEntries(env.PATH).join(":") || FALLBACK_PATH;
    for (const k of LOADER_LISTS) {
      const v = env[k];
      if (v === undefined) continue;
      const kept = [...new Set(v.split(k === "LD_PRELOAD" ? /[\s:]/ : ":").filter((d) => d.startsWith("/")))].join(":");
      if (kept) out[k] = kept; else delete out[k];
    }
    for (const k of GIT_PATHS) if (env[k] !== undefined && !env[k]!.startsWith("/")) delete out[k];
    for (const k of SHELL_START_FILES) delete out[k];
    for (const k of RUNTIME_LISTS) {
      if (env[k] === undefined) continue;
      const kept = absolutePathEntries(env[k]).join(":");
      if (kept) out[k] = kept; else delete out[k];
    }
    for (const k of RUNTIME_PATHS) {
      const v = env[k];
      if (v !== undefined && !NOT_A_PATH[k]?.includes(v) && !(k === "PYTHONHOME" ? v.split(":") : [v]).every((p) => p.startsWith("/"))) delete out[k];
    }
    if (env.NODE_OPTIONS !== undefined) {
      const kept = keptNodeOptions(env.NODE_OPTIONS, o.nodeFlags);
      if (kept) out.NODE_OPTIONS = kept; else delete out.NODE_OPTIONS;
    }
    if (env.TZ !== undefined && tzNamesFolderFile(env.TZ)) delete out.TZ;
    const abs = (p: string) => p === "" || p.startsWith("/");
    const [include, noConf] = opensslInclude(out.OPENSSL_CONF, env.OPENSSL_CONF_INCLUDE, abs, (c) => c.slice(0, c.lastIndexOf("/")) || "/");
    if (noConf) delete out.OPENSSL_CONF;
    if (include !== undefined) out.OPENSSL_CONF_INCLUDE = include; else delete out.OPENSSL_CONF_INCLUDE;
    return out;
  }
  const spellings = (name: string) => Object.keys(env).filter((k) => k.toUpperCase() === name).sort();
  const keys = spellings("PATH");
  const from = keys.length ? env[keys[0]!] : o.parentPath;
  for (const k of keys) delete out[k];
  out[keys[0] ?? "PATH"] = absoluteWin32PathEntries(from).filter((d) => !/[;"']/.test(d)).join(";");
  out.NoDefaultCurrentDirectoryInExePath = "1";
  // (Stage 7.5b, D389) the value node passes on (its first spelling's), kept as `keep` makes it or gone, in that spelling
  const put = (name: string, keep: (v: string) => string | undefined) => {
    const ks = spellings(name);
    if (!ks.length) return;
    const v = env[ks[0]!];
    for (const k of ks) delete out[k];
    const kept = v === undefined ? undefined : keep(v);
    if (kept !== undefined) out[ks[0]!] = kept;
  };
  const absolute = (p: string) => absoluteWin32Path(p) && !p.includes('"');
  for (const k of WIN32_RUNTIME_LISTS) put(k, (v) => [...new Set(v.split(";").filter(absolute))].join(";") || undefined);
  for (const k of [...WIN32_RUNTIME_PATHS, ...GIT_PATHS]) {
    put(k, (v) => (NOT_A_PATH[k]?.includes(v) || (k === "PYTHONHOME" ? v.split(";") : [v]).every(absolute) ? v : undefined));
  }
  put("NODE_OPTIONS", (v) => keptNodeOptions(v, o.nodeFlags, true));
  // (Stage 7.5c, D390) the OPENSSL_CONF kept above, in its spelling
  const confKey = spellings("OPENSSL_CONF")[0];
  const conf = confKey === undefined ? undefined : out[confKey];
  // (a drive's root, also a device path's \\?\C:, keeps its separator)
  const folder = (c: string) => {
    const at = Math.max(c.lastIndexOf("\\"), c.lastIndexOf("/"));
    const f = c.slice(0, Math.max(at, 0));
    return f.endsWith(":") ? f + c[at] : f;
  };
  const [include, noConf] = opensslInclude(conf, undefined, absolute, folder);
  if (noConf) delete out[confKey!];
  put("OPENSSL_CONF_INCLUDE", (v) => opensslInclude(noConf ? undefined : conf, v, absolute, folder)[0]);
  if (!spellings("OPENSSL_CONF_INCLUDE").some((k) => out[k] !== undefined) && !noConf && include !== undefined) out.OPENSSL_CONF_INCLUDE = include;
  return out;
}
