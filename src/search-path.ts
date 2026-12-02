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
// RUNTIME_PATHS, NODE_OPTIONS' NODE_HEAP_OPTION).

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
    const sep = (c: string | undefined) => c === "\\" || c === "/";
    if (d.length > 2 && ((sep(d[0]) && sep(d[1])) || (d[1] === ":" && sep(d[2])))) out.push(d);
  }
  return out;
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
 * drivers). (HOME is the account's, from sshd.)
 */
export const GIT_PATHS = ["GIT_EXEC_PATH", "GIT_CONFIG_GLOBAL", "XDG_CONFIG_HOME"] as const;
/** (Stage 7.1m, D380) A shell's start files (bash -c reads $BASH_ENV; an interactive sh $ENV): never piayn's own commands'. */
export const SHELL_START_FILES = ["BASH_ENV", "ENV"] as const;
/**
 * (Stage 7.4e, D385) The lists of folders the runtimes (a language server's, the C library under them) read modules,
 * libraries or certificates from: node's and bun's NODE_PATH (a module a server requires and does not find beside it),
 * python's PYTHONPATH (basedpyright runs `python3 -c` without -I in the project's folder: site.py imports a
 * sitecustomize from there, an entry's json.py hides the stdlib's), glibc's GCONV_PATH (iconv's modules, dlopen'd: git
 * converting a commit's encoding) and LOCPATH, OpenSSL's SSL_CERT_DIR. An entry that is not absolute is the folder the
 * runtime runs in (python: an empty one too).
 */
export const RUNTIME_LISTS = ["NODE_PATH", "PYTHONPATH", "GCONV_PATH", "LOCPATH", "SSL_CERT_DIR"] as const;
/**
 * (Stage 7.4e, D385) The single files and folders the runtimes read code or trust from (PYTHONHOME prefix[:exec_prefix]):
 * a relative one is in the folder the runtime runs in — python's stdlib (encodings, site) read from there, a user base's
 * .pth files run, a pycache prefix's .pyc files loaded; node's compile cache and extra CA certificates; OpenSSL's
 * configuration (node reads OPENSSL_CONF at its start: an engine's or a provider's library, dlopen'd), modules and
 * engines folders, certificate file; bun's transpiler cache (its compiled output of a large file, run in its place; ""
 * and "0" turn it off); the XDG base folders (the spec has a relative one ignored; tsserver's typings cache, where npm
 * runs, is XDG_CACHE_HOME's) and HOME itself (node's ~/.node_modules, python's ~/.local; sshd's is absolute, a login
 * profile could make it otherwise).
 */
export const RUNTIME_PATHS = [
  "PYTHONHOME", "PYTHONUSERBASE", "PYTHONPYCACHEPREFIX", "NODE_COMPILE_CACHE", "NODE_EXTRA_CA_CERTS", "OPENSSL_CONF", "OPENSSL_MODULES",
  "OPENSSL_ENGINES", "SSL_CERT_FILE", "BUN_RUNTIME_TRANSPILER_CACHE_PATH", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME", "HOME",
] as const;
/** (Stage 7.4e) A RUNTIME_PATHS value that names no file: bun's transpiler cache turned off. */
const NOT_A_PATH: Record<string, readonly string[]> = { BUN_RUNTIME_TRANSPILER_CACHE_PATH: ["", "0"] };
/**
 * (Stage 7.4e, D385) The only words of NODE_OPTIONS piayn's own commands keep: the heap's sizes (V8's, which node takes
 * from NODE_OPTIONS, `_` or `-`), a number given with "=". Everything else goes: --require / -r, --import, --loader,
 * --env-file and the like load a file or a module named relative to the folder node runs in (a module's name too: the
 * project's node_modules), and such a flag's value may be the next word.
 */
export const NODE_HEAP_OPTION = /^--max[-_](?:old|semi)[-_]space[-_]size=\d{1,9}$/;

/**
 * (Stage 7.1m, D380) The environment of a command piayn starts for itself in a project's folder (on an SSH host:
 * src/ssh/remote-run.ts runCommand, unless the run is the user's own command): `env`, its search lists cut to their
 * absolute entries, so neither the command nor anything it starts by name (git's filter drivers such as git-lfs,
 * git-<sub>, a credential helper, a /bin/sh script's tar or mkdir, a language server's cargo) or loads is looked up in
 * that folder through an empty, "." or relative entry. posix: PATH's absolutePathEntries, joined by ":" (none left, or
 * no PATH: FALLBACK_PATH); LOADER_LISTS keep their absolute entries (none left: the variable goes); a GIT_PATHS value
 * that is not absolute goes; SHELL_START_FILES go; (Stage 7.4e, D385) RUNTIME_LISTS keep their absolute entries (none
 * left: the variable goes), a RUNTIME_PATHS value goes unless it is absolute (PYTHONHOME: each of its ":" parts) or
 * names no file (NOT_A_PATH), and NODE_OPTIONS keeps only its NODE_HEAP_OPTION words, written anew one blank apart (none: it goes) —
 * never a word of it parsed as node would, so what reaches node is these words whatever the rest was. (bun reads no NODE_OPTIONS; a language server's
 * BUN_OPTIONS is the server's, src/lsp/servers.ts lspRuntime; python -c reads no PYTHONSTARTUP.) Windows (no language
 * server runs there, src/ssh/remote.ts lspHost: the runtimes' variables stay as they are): absoluteWin32PathEntries of
 * the PATH node passes on (any spelling: the first in sort order, as remote-run.ts pathOf; the other spellings go;
 * none: `parentPath`, the helper's own, which libuv would copy into an environment without one), an entry holding ";"
 * or a quote dropped (Git for Windows and MSYS2 split PATH at ";" without reading quotes), none left: an empty PATH;
 * and NoDefaultCurrentDirectoryInExePath set (CreateProcess, cmd, Go 1.19+, libuv 1.48+ then never look in the folder
 * first; only its presence counts). The rest of the environment is kept as it is.
 */
export function ownCommandEnv(env: Record<string, string | undefined>, o: { win: boolean; parentPath?: string }): Record<string, string | undefined> {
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
      const kept = env.NODE_OPTIONS.split(/\s+/).filter((w) => NODE_HEAP_OPTION.test(w)).join(" ");
      if (kept) out.NODE_OPTIONS = kept; else delete out.NODE_OPTIONS;
    }
    return out;
  }
  const keys = Object.keys(env).filter((k) => k.toUpperCase() === "PATH").sort();
  const from = keys.length ? env[keys[0]!] : o.parentPath;
  for (const k of keys) delete out[k];
  out[keys[0] ?? "PATH"] = absoluteWin32PathEntries(from).filter((d) => !/[;"']/.test(d)).join(";");
  out.NoDefaultCurrentDirectoryInExePath = "1";
  return out;
}
