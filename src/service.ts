// `piayn service install|uninstall|print` (Stage 6.4n, D350; D348: the server runs as a systemd user service, so
// every process it starts is in the unit's cgroup and ends with it: Stage 6.5l, D354, KillMode=mixed — a stop's SIGTERM
// goes to the supervisor only, which stops the server (its commands' runs end "interrupted") and what it left, then
// systemd SIGKILLs anything still there). The unit goes to $XDG_CONFIG_HOME/systemd/user/piayn.service (an absolute
// XDG_CONFIG_HOME, else ~/.config). It runs `<this bun> <this checkout>/bin/piayn.ts serve --supervise <the serve
// options given>` in this checkout, with PATH and the piayn settings of the installing shell that are set (SERVICE_ENV:
// none is a secret; a key a models.json names as $VAR is never written, the user gives it to the service). The serve
// options and those settings are checked as serve checks them (checkServe: a unit that cannot start would be started
// again and again).
// (Stage 6.7b, D362; D350 said piayn only prints the systemctl commands) install goes to the end, one command: nothing
// is written while another piayn holds the home the service would use (a tmux server: the service would exit 3), the
// unit is written (one piayn wrote is replaced and what changed shown; another file or a link only with --force),
// systemd reloads it and must load it from that file (else its XDG_CONFIG_HOME differs), then `enable --now` (or, when
// it runs, enable + restart), and the address must answer with the home's lock held (30 s; else systemd's status and
// the last journal lines, exit 1). systemctl runs through src/service-ctl.ts only. (Stage 6.7c) Uninstall too:
// `disable --now` (when systemd knows the unit), the file removed (one piayn did not write, or a link, only with
// --force), daemon-reload, and reset-failed when it had failed.
// A leaf module: node:fs, node:http, the serve settings, the bind rules, PATH's absolute entries, the home lock and
// src/service-ctl.ts (bin/piayn.ts loads it before any home exists).
import { chmodSync, closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { get as httpGet } from "node:http";
import { isAbsolute, join, resolve } from "node:path";
import { bindRefusal } from "./bind.ts";
import { installKind } from "./install-kind.ts";
import { lockHolder } from "./lock.ts";
import { hostOs } from "./platform/index.ts";
import { parentPid } from "./platform/proc.ts";
import { absolutePathEntries } from "./search-path.ts";
import { CODE_MODES, parseAuthMode, THINKING_LEVELS } from "./serve-settings.ts";
import { CTL_JOB_MS, CTL_QUERY_MS, type CtlResult, runJournalctl, runSystemctl, SERVICE_UNIT, serviceUnit, type ShowProp, showValues, type SystemctlCall, systemctlArgs } from "./service-ctl.ts";
import { stubEnv } from "./stub-env.ts";

export const SERVICE_NAME = "piayn";
const UNIT = SERVICE_UNIT;
/** The first line of every unit piayn writes (uninstall and install without --force know theirs by it). */
const HEADER = "# piayn's systemd user service, written by `piayn service install` (src/service.ts; Stage 6.4n, D350).";
/** serve's options `service install` / `print` pass on: with a value, then without (--supervise is always there). */
export const SERVICE_VALUE_OPTIONS = ["host", "port", "auth", "model", "thinking", "code-mode", "allowed-host", "home"] as const;
export const SERVICE_FLAGS = ["secure-cookie"] as const;
/**
 * The installing shell's variables a unit gets when they are set (a systemd user manager has its own environment: a
 * PATH without ~/.bun/bin or ~/.local/bin, none of these). serve's settings (cli-help.ts) and PATH; no key, no test
 * switch.
 */
export const SERVICE_ENV = ["PATH", "PIAYN_HOME", "PIAYN_HOST", "PIAYN_PORT", "PIAYN_AUTH", "PIAYN_ALLOW_HOST", "PIAYN_ALLOWED_HOSTS", "PIAYN_ALLOWED_ORIGINS", "PIAYN_SECURE_COOKIE", "PIAYN_MODEL", "PIAYN_THINKING", "PIAYN_CODE_MODE", "PIAYN_MODELS_JSON", "PIAYN_SESSION_CACHE"] as const;

const CONTROL = /[\x00-\x1f\x7f]/;
function plain(what: string, v: string): string {
  if (CONTROL.test(v)) throw new Error(`${what} has a control character`);
  return v;
}
/** systemd's specifiers: % starts one everywhere in a unit (%% is a %). */
const specifiers = (v: string) => v.replaceAll("%", "%%");
const PLAIN_WORD = /^[A-Za-z0-9_@%+=:,./-]+$/;
/**
 * One argument of ExecStart= (systemd.service "Command lines"): % and $ doubled (specifiers, variables), and a word with
 * anything but plain characters in double quotes with \ and " escaped (systemd unquotes and C-unescapes it; a quoted
 * ";" is a word, only a bare one ends the command). Control characters (a newline would start a line of the unit's
 * own) are refused.
 */
export function execWord(what: string, v: string): string {
  plain(what, v);
  const e = v.replace(/[%$]/g, (c) => c + c);
  return PLAIN_WORD.test(e) ? e : `"${e.replace(/[\\"]/g, (c) => `\\${c}`)}"`;
}
/**
 * A folder or program path the unit names: absolute, without a control character, a \ (an odd number of them at the
 * end of WorkingDirectory= would continue the line), a quote or a $ (systemd refuses those in a program path and does
 * not undo $$ there), nor white space at either end (systemd trims WorkingDirectory=).
 */
function unitPath(what: string, p: string): string {
  plain(what, p);
  if (!isAbsolute(p)) throw new Error(`${what} must be absolute (got ${p})`);
  if (/[\\"'$]/.test(p) || p.trim() !== p) throw new Error(`${what} has a character the unit cannot hold (\\, a quote, $ or white space at an end): ${p}`);
  return p;
}
/** The program, ExecStart='s first word: % doubled, in double quotes when it has a space (nothing else to escape). */
const programWord = (p: string) => (PLAIN_WORD.test(p) ? specifiers(p) : `"${specifiers(p)}"`);
/** One Environment= line: the assignment in double quotes, \ and " escaped, % doubled ($ means nothing there). */
const envLine = (k: string, v: string) => `Environment="${specifiers(`${k}=${plain(k, v)}`).replace(/[\\"]/g, (c) => `\\${c}`)}"`;
/** PATH's absolute entries, each once: an empty entry or "." would be the unit's working directory (the checkout). */
const absolutePath = (v: string) => absolutePathEntries(v, (p) => !CONTROL.test(p)).join(":");

export type UnitSpec = {
  /** The bun that runs it (bin/piayn.ts: process.execPath). */
  exec: string;
  /** The checkout (bin/piayn.ts's parent folder): the working directory and bin/piayn.ts. */
  repo: string;
  /**
   * (Stage 10.9s, D550) The working directory when it is not the checkout: a bun global package's or an unpacked
   * archive's serve runs in its home (serviceCwd) — a reinstall replaces the package's folder, and a process left
   * in a removed folder cannot start a bun.
   */
  cwd?: string;
  /** serve's options after `serve --supervise`, as given (a --home already absolute). */
  serve: readonly string[];
  /** The installing shell's environment: SERVICE_ENV's that are set and not empty. */
  env: Record<string, string | undefined>;
};

/**
 * (Stage 10.9s, D550) The unit's (and the launchd agent's) working directory: the checkout's own (its .env, as before)
 * for a checkout, else the serve's home (a bun global package's folder is replaced by every reinstall).
 */
export function serviceCwd(repo: string, serveHome: string): { cwd?: string } {
  return installKind(repo).kind === "checkout" ? {} : { cwd: serveHome };
}

/** The unit file. Throws on what systemd could not take as one value (see execWord). */
export function unitText(s: UnitSpec): string {
  unitPath("the bun path", s.exec);
  unitPath("the checkout", s.repo);
  if (s.cwd !== undefined) unitPath("the working directory", s.cwd);
  const env: string[] = [];
  for (const k of SERVICE_ENV) {
    const v = s.env[k];
    if (v === undefined || v === "") continue;
    const value = k === "PATH" ? absolutePath(v) : v;
    if (value) env.push(envLine(k, value));
  }
  const cmd = [programWord(s.exec), execWord("the checkout", join(s.repo, "bin", "piayn.ts")), "serve", "--supervise", ...s.serve.map((a) => execWord(`serve's ${a.slice(0, 40)}`, a))];
  return [
    HEADER,
    "# Change it with `piayn service install ...` again: it writes this file, reloads systemd and restarts the service.",
    "[Unit]",
    "Description=piayn (Pi All You Need) server",
    "# A user manager has no network-online.target: this orders nothing there. A bind address that is not up yet",
    "# (Tailscale after boot) fails the start (exit 1) and Restart= below starts it again.",
    "After=network-online.target",
    "# A restart from the app restarts the whole unit (src/supervise.ts): no start limit, which a few of them in a row would",
    "# reach (5 starts in 10 s) and leave it failed with nothing to start it again; starts after a failure are 5 s apart.",
    "StartLimitIntervalSec=0",
    "",
    "[Service]",
    "Type=simple",
    `WorkingDirectory=${specifiers(s.cwd ?? s.repo)}`,
    ...env,
    `ExecStart=${cmd.join(" ")}`,
    "SyslogIdentifier=piayn",
    "# Every process the server starts is in this unit's cgroup: all of them end with the unit. A stop's SIGTERM goes to",
    "# serve --supervise only: it stops the server (whose shutdown ends its commands) and then what is left in the",
    "# cgroup, as it does before it starts the server again (src/service-cgroup.ts); systemd SIGKILLs anything still there.",
    "KillMode=mixed",
    "Restart=on-failure",
    // (systemd's start limit, 5 starts in 10 s, is never reached 5 s apart)
    "RestartSec=5",
    "# 2: a bad option, 3: the home is in use by another piayn; starting again changes neither.",
    "RestartPreventExitStatus=2 3",
    "",
    "[Install]",
    "WantedBy=default.target",
    "",
  ].join("\n");
}

/** Where the user manager looks for the user's own units: $XDG_CONFIG_HOME/systemd/user when absolute, else ~/.config. */
export function unitDir(env: Record<string, string | undefined>): string {
  const xdg = env.XDG_CONFIG_HOME;
  if (xdg && isAbsolute(xdg)) return join(xdg, "systemd", "user");
  if (!env.HOME || !isAbsolute(env.HOME)) throw new Error("HOME is not set to an absolute folder");
  return join(env.HOME, ".config", "systemd", "user");
}

class Usage extends Error {}

/** serve's port when neither --port nor PIAYN_PORT is given (bin/piayn.ts). */
export const SERVE_PORT = 8788;

/** The subcommands: the unit's (install, uninstall, print), then (Stage 6.7d) the service's own (SHORT_SUBS). */
export const SERVICE_SUBS = ["install", "uninstall", "print", "start", "stop", "restart", "status", "logs"] as const;
export const SHORT_SUBS = ["start", "stop", "restart", "status", "logs"] as const;
export type ServiceSub = (typeof SERVICE_SUBS)[number];
/** `service logs`: the lines it shows first (-n). */
export const LOG_LINES = 200;

export type ServiceArgs = {
  sub: ServiceSub; force: boolean; serve: string[]; values: Map<string, string>;
  /** logs: -f (follow), -n N (the last N lines first). */
  follow: boolean; lines: number;
};

/** `service <sub> [options]`: the subcommand, --force and serve's options (each once: serve takes the first). */
export function parseServiceArgs(args: readonly string[], o: { cwd: string; home: string }): ServiceArgs {
  const sub = args[0] as ServiceSub;
  if (!(SERVICE_SUBS as readonly string[]).includes(sub)) throw new Usage(`service needs ${SERVICE_SUBS.slice(0, -1).join(", ")} or logs (got ${sub === undefined ? "nothing" : JSON.stringify(String(sub).slice(0, 40))}; see piayn help service)`);
  if ((SHORT_SUBS as readonly string[]).includes(sub)) {
    let follow = false, lines = LOG_LINES;
    for (let i = 1; i < args.length; i++) {
      const a = args[i];
      if (sub === "logs" && (a === "-f" || a === "--follow")) { follow = true; continue; }
      if (sub === "logs" && (a === "-n" || a === "--lines")) {
        const v = args[++i];
        if (v === undefined || !/^\d{1,6}$/.test(v) || Number(v) > 100_000) throw new Usage(`${a} needs a number of lines from 0 to 100000`);
        lines = Number(v);
        continue;
      }
      throw new Usage(`service ${sub} does not take ${JSON.stringify(a.slice(0, 40))}${sub === "logs" ? " (only -f and -n N)" : " (it takes nothing)"}`);
    }
    return { sub, force: false, serve: [], values: new Map(), follow, lines };
  }
  let force = false;
  const serve: string[] = [];
  const values = new Map<string, string>();
  for (let i = 1; i < args.length; i++) {
    const a = args[i];
    if (a === "--force" && sub !== "print") { force = true; continue; }
    const name = a.startsWith("--") ? a.slice(2) : undefined;
    if (sub !== "uninstall" && name === "supervise") continue; // always there
    if (sub !== "uninstall" && name !== undefined && (SERVICE_FLAGS as readonly string[]).includes(name)) { if (!serve.includes(a)) serve.push(a); continue; }
    if (sub === "uninstall" || name === undefined || !(SERVICE_VALUE_OPTIONS as readonly string[]).includes(name)) {
      throw new Usage(name === undefined ? `service ${sub}: unexpected argument ${JSON.stringify(a.slice(0, 40))}` : `service ${sub} does not take ${a.slice(0, 40)}${sub === "uninstall" ? " (only --force)" : sub === "print" && name === "force" ? "" : " (serve's options: piayn help service)"}`);
    }
    const v = args[i + 1];
    if (v === undefined || v.startsWith("--")) throw new Usage(`--${name} needs a value`);
    i++;
    if (values.has(name)) throw new Usage(`--${name} is given twice (serve would take the first)`);
    if (CONTROL.test(v)) throw new Usage(`--${name} has a control character`);
    if (name === "home" && !v.trim()) throw new Usage("--home needs a non-empty directory");
    values.set(name, v);
    serve.push(a, name === "home" ? absolute(v, o) : v);
  }
  return { sub, force, serve, values, follow: false, lines: LOG_LINES };
}

/**
 * The words of a unit file's command line or assignment list (systemd.syntax "Quoting"; as unitText and systemd-run
 * write them): white space between words, "..." or '...' with C escapes inside, and $$ (a command line's: `dollars`)
 * and %% undone. Enough for what piayn and systemd-run write; nothing is run from it.
 */
export function unitWords(line: string, dollars = true): string[] {
  const out: string[] = [];
  let i = 0;
  const esc: Record<string, string> = { n: "\n", t: "\t", r: "\r", "\\": "\\", '"': '"', "'": "'", s: " " };
  while (i < line.length) {
    while (i < line.length && /\s/.test(line[i]!)) i++;
    if (i >= line.length) break;
    let w = "";
    while (i < line.length && !/\s/.test(line[i]!)) {
      const c = line[i]!;
      if (c === '"' || c === "'") {
        i++;
        while (i < line.length && line[i] !== c) {
          if (line[i] === "\\" && i + 1 < line.length) { w += esc[line[i + 1]!] ?? line[i + 1]; i += 2; } else w += line[i++];
        }
        i++;
      } else if (c === "\\" && i + 1 < line.length) { w += esc[line[i + 1]!] ?? line[i + 1]; i += 2; } else w += line[i++];
    }
    out.push((dollars ? w.replace(/\$\$/g, "$") : w).replace(/%%/g, "%"));
  }
  return out;
}

/** Stand-ins unitServe puts for what systemd expands before it reads the words: %h, and what piayn cannot know. */
const AT_HOME = "\uE000", UNKNOWN = "\uE001";
/**
 * A value with systemd's specifiers (%h: the user's home; %% left for unitWords; any other: UNKNOWN) and, on a command
 * line (`dollars`), its variables ($NAME, ${NAME}: UNKNOWN; $$ left for unitWords) marked.
 */
const marked = (v: string, dollars: boolean) => {
  const s = v.replace(/%(.?)/gs, (m, c) => (c === "%" ? m : c === "h" ? AT_HOME : UNKNOWN));
  return dollars ? s.replace(/\$(.?)/gs, (m, c) => (c === "$" ? m : UNKNOWN)) : s;
};

export type UnitServed = {
  host: string; port: number; home: string;
  /** The unit has an EnvironmentFile=, which is not read here (its variables may change these). */
  envFiles?: true;
};

const isComment = (l: string) => l.startsWith("#") || l.startsWith(";");
const isFile = (f: string) => { try { return statSync(f).isFile(); } catch { return false; } };

/**
 * The [Service] assignments of a unit file, or of `systemctl cat`'s files one after another, in order (systemd.syntax):
 * a \ at a line's end continues it (a comment line between is skipped), each file's sections are its own (a file starts
 * at a "# <path>" line of cat's: at the top or after an empty line, a file that is there), and an assignment before a
 * file's first section is not one (systemd ignores it).
 */
function serviceAssignments(text: string): [string, string][] {
  const raw = text.split("\n");
  const out: [string, string][] = [];
  let section: string | undefined;
  for (let i = 0; i < raw.length; i++) {
    let l = raw[i]!.trim();
    if (raw[i]!.startsWith("# /") && (i === 0 || raw[i - 1] === "") && isFile(raw[i]!.slice(2))) { section = undefined; continue; }
    if (!l || isComment(l)) continue;
    while (l.endsWith("\\") && i + 1 < raw.length) {
      const next = raw[++i]!.trim();
      if (!isComment(next)) l = `${l.slice(0, -1)} ${next}`;
    }
    if (l.startsWith("[")) { section = l; continue; }
    if (section !== "[Service]") continue;
    const eq = l.indexOf("=");
    if (eq > 0) out.push([l.slice(0, eq).trim(), l.slice(eq + 1).trim()]);
  }
  return out;
}

/**
 * What a unit's server listens on and the home it uses: ExecStart's `serve` options, else its environment's
 * PIAYN_HOST / PIAYN_PORT / PIAYN_HOME, else serve's defaults. (Stage 6.9k, D371) `text` is the unit's file and its
 * drop-ins one after another (`systemctl cat`: what `systemctl --user edit` writes is there too), read as systemd
 * merges them: an empty ExecStart= or Environment= drops what came before, a later Environment= value wins,
 * UnsetEnvironment= removes one; %h is the home (`home`). An EnvironmentFile='s variables are not read (envFiles says
 * there is one). Undefined when it is not known: no `serve` command, a port that is not one, or a value with what piayn
 * cannot expand (another specifier, a $VARIABLE of the command line).
 */
export function unitServe(text: string, home: string): UnitServed | undefined {
  let exec: string | undefined;
  let env = new Map<string, string>();
  let unset: string[] = [];
  let envFiles = false;
  for (const [k, v] of serviceAssignments(text)) {
    if (k === "ExecStart") exec = v || undefined;
    else if (k === "Environment") {
      if (!v) env = new Map();
      for (const w of unitWords(marked(v, false), false)) { const eq = w.indexOf("="); if (eq > 0) env.set(w.slice(0, eq), w.slice(eq + 1)); }
    } else if (k === "UnsetEnvironment") unset = v ? [...unset, ...unitWords(marked(v, false), false)] : [];
    else if (k === "EnvironmentFile") envFiles = v !== "";
  }
  for (const u of unset) {
    const eq = u.indexOf("=");
    if (eq < 0) env.delete(u);
    else if (env.get(u.slice(0, eq)) === u.slice(eq + 1)) env.delete(u.slice(0, eq));
  }
  if (!exec) return undefined;
  const words = unitWords(marked(exec, true));
  const at = words.indexOf("serve");
  if (at < 0) return undefined;
  const opt = new Map<string, string>();
  for (let i = at + 1; i < words.length; i++) if (/^--(host|port|home)$/.test(words[i]!) && words[i + 1] !== undefined && !opt.has(words[i]!)) opt.set(words[i]!, words[++i]!);
  const host = opt.get("--host") ?? env.get("PIAYN_HOST") ?? "127.0.0.1";
  const port = opt.get("--port") ?? (env.get("PIAYN_PORT") || String(SERVE_PORT));
  const serveHome = (opt.get("--home") ?? (env.get("PIAYN_HOME") || join(home, ".piayn"))).replaceAll(AT_HOME, home);
  if ([host, port, serveHome].some((v) => v.includes(UNKNOWN)) || !/^\d{1,5}$/.test(port) || Number(port) > 65535) return undefined;
  return { host: host.replaceAll(AT_HOME, home), port: Number(port), home: serveHome, ...(envFiles ? { envFiles: true as const } : {}) };
}

/**
 * (Stage 6.9k) The lines every unit this piayn writes has (not its comments, folder, command or environment): one
 * piayn wrote that lacks any was written by an older piayn (before Stage 6.7h: no StartLimitIntervalSec=0).
 */
export const UNIT_FIXED_LINES = unitText({ exec: "/b", repo: "/r", serve: [], env: {} }).split("\n").filter((l) => l && !l.startsWith("#") && !/^(WorkingDirectory|ExecStart|Environment)=/.test(l));

/**
 * (Stage 6.9k) A unit file piayn wrote (its first line) that lacks a line this piayn writes (UNIT_FIXED_LINES, looked
 * for in `merged`: the file and its drop-ins): what it lacks, its serve options (ExecStart's words after serve, but
 * --supervise) and the piayn settings its Environment= has. Undefined for a current one or one piayn did not write.
 */
export function outdatedUnit(file: string, merged: string): { lacks: string[]; serve: string[]; vars: string[] } | undefined {
  if (file.split("\n", 1)[0] !== HEADER) return undefined;
  const have = new Set(merged.split("\n").map((l) => l.trim()));
  const lacks = UNIT_FIXED_LINES.filter((l) => !have.has(l));
  if (!lacks.length) return undefined;
  const own = serviceAssignments(file);
  const words = unitWords(own.filter(([k, v]) => k === "ExecStart" && v).at(-1)?.[1] ?? "");
  const serve = words.slice(words.indexOf("serve") + 1).filter((w) => w !== "--supervise");
  const vars = [...new Set(own.filter(([k]) => k === "Environment").flatMap(([, v]) => unitWords(v).map((w) => w.slice(0, Math.max(0, w.indexOf("=")))).filter((n) => n !== "PATH" && (SERVICE_ENV as readonly string[]).includes(n))))];
  return { lacks, serve: words.includes("serve") ? serve : [], vars };
}

/**
 * What serve would refuse when the unit starts it, from these options and the environment the unit copies (the option
 * first, else its variable, else the default; bin/piayn.ts and src/bind.ts bindRefusal): a unit that cannot start would
 * be started again every RestartSec.
 */
export function checkServe(values: Map<string, string>, env: Record<string, string | undefined>): void {
  // " (from PIAYN_X)" when the value is the variable's
  const from = (opt: string) => (values.has(opt) ? "" : ` (from PIAYN_${opt.toUpperCase().replace("-", "_")})`);
  const port = values.get("port") ?? (env.PIAYN_PORT || undefined);
  if (port !== undefined && (!/^\d{1,5}$/.test(port) || Number(port) > 65535)) throw new Usage(`--port must be a number from 0 to 65535 (got ${port})${from("port")}`);
  let mode: ReturnType<typeof parseAuthMode>;
  try { mode = parseAuthMode(values.get("auth") ?? (env.PIAYN_AUTH || undefined)); } catch (e: any) { throw new Usage(`${e.message}${from("auth")}`); }
  const thinking = values.get("thinking") ?? (env.PIAYN_THINKING || undefined);
  if (thinking !== undefined && !(THINKING_LEVELS as readonly string[]).includes(thinking)) throw new Usage(`--thinking must be one of ${THINKING_LEVELS.join("|")} (got ${thinking})${from("thinking")}`);
  const codeMode = values.get("code-mode") ?? (env.PIAYN_CODE_MODE || undefined);
  if (codeMode !== undefined && !(CODE_MODES as readonly string[]).includes(codeMode)) throw new Usage(`--code-mode must be one of ${CODE_MODES.join("|")} (got ${codeMode})${from("code-mode")}`);
  const host = values.get("host") ?? env.PIAYN_HOST ?? "127.0.0.1";
  const refused = bindRefusal(host, mode, (env.PIAYN_ALLOW_HOST ?? "").trim());
  if (refused) throw new Usage(`${refused} (${values.has("host") ? "--host" : env.PIAYN_HOST !== undefined ? "from PIAYN_HOST" : "the default host"})`);
}

/** A path as serve would take it from here (home.ts initHome: ~ expanded, a relative one from this folder). */
export function absolute(p: string, o: { cwd: string; home: string }): string {
  return resolve(o.cwd, p === "~" ? o.home : p.startsWith("~/") ? join(o.home, p.slice(2)) : p);
}

/** The lines that differ, old (-) then new (+), in order (a longest common subsequence of lines). */
export function lineDiff(a: string, b: string): string[] {
  const x = a.split("\n"), y = b.split("\n");
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: string[] = [];
  let i = 0, j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { i++; j++; }
    else if (i < n && (j === m || L[i + 1][j] >= L[i][j + 1])) out.push(`- ${x[i++]}`);
    else out.push(`+ ${y[j++]}`);
  }
  return out;
}

/**
 * (Stage 6.7h) lineDiff as piayn shows it: an Environment= line with a variable piayn does not write (one added by hand,
 * a key perhaps) has its values left out.
 */
export function shownDiff(a: string, b: string): string[] {
  return lineDiff(a, b).map((l) => {
    const m = /^([-+] )Environment=(.*)$/.exec(l);
    if (!m) return l;
    const words = unitWords(m[2]!), name = (w: string) => w.slice(0, Math.max(0, w.indexOf("=")));
    if (words.every((w) => (SERVICE_ENV as readonly string[]).includes(name(w)))) return l;
    return `${m[1]}Environment=${words.map((w) => ((SERVICE_ENV as readonly string[]).includes(name(w)) ? w : `${name(w) || "?"}=…`)).join(" ")}   (a value piayn does not write: not shown)`;
  });
}

export type ServiceIo = {
  /** process.execPath */
  exec: string;
  /** the checkout */
  repo: string;
  env: Record<string, string | undefined>;
  cwd: string;
  out: (text: string) => void;
  err: (text: string) => void;
  /** (Stage 10.5a) process.platform (tests: another OS) */
  platform?: string;
  /** (Stage 10.5i) process.getuid() (tests: another; macOS's launchd domain gui/<uid>) */
  uid?: number;
};

const lstatMaybe = (f: string) => { try { return lstatSync(f); } catch { return undefined; } };
const readMaybe = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };
const realMaybe = (f: string) => { try { return realpathSync(f); } catch { return f; } };
/** A process's parent (ps, Stage 10.5a), or 0. */
const parentOf = (pid: number) => parentPid(pid);

/** How long install waits for the server to answer (PIAYN_SERVICE_WAIT_MS: tests). */
export const SERVICE_WAIT_MS = 30_000;
/** The journal lines a failed start shows. */
export const FAILED_LOG_LINES = 30;
/** How often waitUp looks at the server. */
export const SERVICE_LOOK_MS = 250;
/**
 * (Stage 7.8d, D409) waitUp's look interval: SERVICE_LOOK_MS, or PIAYN_SERVICE_LOOK_MS (a whole number of ms) under
 * PIAYN_STUB=1 only (tests) — a real install never reads the variable.
 */
export function serviceLookMs(env: Record<string, string | undefined>): number {
  const v = Number(stubEnv("PIAYN_SERVICE_LOOK_MS", env));
  return Number.isInteger(v) && v > 0 ? v : SERVICE_LOOK_MS;
}

/** `piayn service ...`: the exit code (0 done, 1 refused or failed, 2 usage). */
export async function serviceCommand(args: readonly string[], io: ServiceIo): Promise<number> {
  const say = (t: string) => io.out(`${t}\n`), complain = (t: string) => io.err(`piayn: ${t}\n`);
  // (Stage 10.5a, D510) a systemd user service is Linux's; (Stage 10.5i, D516) macOS's is a launchd agent
  // (src/service-launchd.ts); elsewhere nothing is written or run
  const os = io.platform ?? process.platform;
  if (hostOs(os) === "darwin") return (await import("./service-launchd.ts")).launchdCommand(args, io);
  if (hostOs(os) !== "linux") {
    complain(`piayn service runs piayn as a systemd user service (Linux) or a launchd agent (macOS), which ${os} has neither of; nothing was written. Run \`piayn serve ...\` instead (in tmux or a terminal).`);
    return 2;
  }
  let p: ServiceArgs;
  let text = "";
  let dir: string;
  const home = io.env.HOME ?? "";
  // the paths serve resolves from its working directory (the checkout, not this folder): made absolute from here
  const env: Record<string, string | undefined> = { ...io.env };
  try {
    p = parseServiceArgs(args, { cwd: io.cwd, home });
  } catch (e: any) {
    complain(e?.message ?? String(e));
    return 2;
  }
  if ((SHORT_SUBS as readonly string[]).includes(p.sub)) return shortCommand(p, io);
  try {
    for (const k of ["PIAYN_HOME", "PIAYN_MODELS_JSON"]) env[k] = env[k]?.trim() ? absolute(env[k]!, { cwd: io.cwd, home }) : undefined;
    if (p.sub !== "uninstall") {
      checkServe(p.values, env);
      text = unitText({ exec: io.exec, repo: io.repo, serve: p.serve, env, ...serviceCwd(io.repo, p.values.has("home") ? absolute(p.values.get("home")!, { cwd: io.cwd, home }) : env.PIAYN_HOME ?? join(home, ".piayn")) });
    }
    dir = unitDir(io.env);
    if (p.sub !== "print" && io.env.PIAYN_SERVICE_UNIT) throw new Usage(`PIAYN_SERVICE_UNIT is set: service ${p.sub} only ever acts on ${SERVICE_UNIT} (the variable names a check's transient unit, for start, stop, restart, status and logs)`);
  } catch (e: any) {
    complain(e?.message ?? String(e));
    return 2;
  }
  if (p.sub === "print") { io.out(text); return 0; }
  const file = join(dir, UNIT);
  const self = selfOf(io);
  const ours = (t: string | undefined) => t !== undefined && t.split("\n", 1)[0] === HEADER;
  const st = lstatMaybe(file);
  if (st?.isDirectory()) { complain(`${file} is a folder: not touched`); return 1; }
  const old = st?.isFile() ? readMaybe(file) : undefined;
  const what = st?.isSymbolicLink() ? " (a link: systemctl link makes those)" : ours(old) ? "" : " (piayn did not write it)";
  // systemctl as it goes (each said, but the looks)
  const systemctl = async (c: SystemctlCall, ms = CTL_QUERY_MS, quiet = false): Promise<CtlResult> => {
    if (!quiet) say(`systemctl ${systemctlArgs(c).join(" ")}`);
    return runSystemctl(c, { env: io.env, timeoutMs: ms });
  };
  /** A look at the unit's properties (Name=value: systemd's order is its own). */
  const look = async (...props: ShowProp[]) => { const r = await systemctl({ verb: "show", unit: UNIT, props }, CTL_QUERY_MS, true); return { r, v: showValues(r.out) }; };
  const failed = (c: SystemctlCall, r: CtlResult, after: string) => {
    const why = r.missing ? r.err : `${r.timedOut ? "it did not finish in time" : `exit ${r.code}`}${r.err.trim() ? `: ${r.err.trim().split("\n").slice(-3).join(" / ")}` : ""}`;
    complain(`systemctl ${systemctlArgs(c).join(" ")} failed (${why}). ${after}`);
    return 1;
  };
  if (p.sub === "uninstall") {
    // (Stage 6.7c, D362) to the end: disable --now (when systemd knows it), remove the file, daemon-reload, reset-failed
    if (!st) { say(`no unit at ${file}: nothing to remove`); return 0; }
    if (!ours(old) && !p.force) { complain(`${file}${what}: not removed (--force removes it)`); return 1; }
    // (Stage 6.7h) systemd must answer first: without it the unit could stay enabled and running with its file gone
    const load = await look("LoadState");
    if (load.r.code !== 0) return failed({ verb: "show", unit: UNIT, props: ["LoadState"] }, load.r, `${file} is still there.`);
    if (load.v.LoadState !== "not-found") {
      const off: SystemctlCall = { verb: "disable", unit: UNIT, now: true };
      const r = await systemctl(off, CTL_JOB_MS);
      if (r.code !== 0) return failed(off, r, `${file} is still there.`);
    }
    rmSync(file, { force: true }); // (a link itself, not what it points to)
    say(`removed ${file}`);
    const reload: SystemctlCall = { verb: "daemon-reload" };
    const r = await systemctl(reload);
    if (r.code !== 0) return failed(reload, r, "The unit file is gone; systemd forgets it at its next reload.");
    // a unit that had failed stays in the manager's memory as failed until this
    if ((await look("ActiveState")).v.ActiveState === "failed") await systemctl({ verb: "reset-failed", unit: UNIT });
    say(`piayn's systemd service is gone: nothing of it runs, or starts at login. Run piayn again with \`${self} serve ...\`, or as a service with \`${self} service install ...\`.`);
    return 0;
  }

  // (Stage 6.7b, D362) install, to the end
  // nothing is written while another piayn holds the home the service would use (the service would exit 3): only the
  // unit's own server may (its main process, the supervisor, or that one's child, the server)
  const serveHome = p.values.has("home") ? absolute(p.values.get("home")!, { cwd: io.cwd, home }) : env.PIAYN_HOME ?? join(home, ".piayn");
  const lock = join(serveHome, "data", "piayn.lock");
  const holder = lockHolder(lock);
  const main = holder ? Number((await look("MainPID")).v.MainPID) || 0 : 0;
  if (holder && !(main > 0 && holder.pid > 0 && (holder.pid === main || parentOf(holder.pid) === main))) {
    complain(`the home ${serveHome} is in use by another piayn${holder.pid ? ` (pid ${holder.pid})` : ""}: stop it first (Ctrl+C where it runs, such as its tmux window), then run this again; nothing was written`);
    return 1;
  }
  let written = false;
  if (old !== text) {
    if (st && !(ours(old) && !st.isSymbolicLink()) && !p.force) {
      complain(`${file} is there and differs${what}; not replaced (--force replaces it):`);
      if (old !== undefined) io.err(`${shownDiff(old, text).join("\n")}\n`);
      return 1;
    }
    const tmp = join(dir, `.${UNIT}.${process.pid}.tmp`);
    try {
      mkdirSync(dir, { recursive: true });
      rmSync(tmp, { force: true });
      const fd = openSync(tmp, "wx", 0o644); // (O_EXCL: never through a link left there)
      try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
      chmodSync(tmp, 0o644); // (whatever the umask)
      renameSync(tmp, file);
    } catch (e: any) {
      rmSync(tmp, { force: true });
      complain(`could not write ${file}: ${e?.code ?? e?.message ?? e}`);
      return 1;
    }
    written = true;
    if (old === undefined) say(`wrote ${file}`);
    else {
      say(`replaced ${file}; what changed:`);
      for (const l of shownDiff(old, text)) say(`  ${l}`);
    }
  } else say(`${file} is already this unit`);

  // systemd: load it (the manager's own unit folders must be the ones it was written to), enable it, start or restart it
  const after = `The unit is at ${file}; nothing more was done.`;
  const fragment = async () => (await look("FragmentPath")).v.FragmentPath ?? "";
  // (Stage 6.7h) the same file that systemd has not read since it changed (a reload that failed last time): read it now
  // and restart a running service, as for a file written now
  const before = written ? undefined : (await look("FragmentPath", "NeedDaemonReload")).v;
  const changed = written || before?.NeedDaemonReload === "yes";
  let loaded = before?.FragmentPath ?? "";
  if (changed || realMaybe(loaded) !== realMaybe(file)) {
    const reload: SystemctlCall = { verb: "daemon-reload" };
    const r = await systemctl(reload);
    if (r.code !== 0) return failed(reload, r, after);
    loaded = await fragment();
  }
  if (realMaybe(loaded) !== realMaybe(file)) {
    complain(loaded
      ? `systemd loads ${UNIT} from ${loaded}, not from ${file}: that file comes first for it (remove it, or change that one); nothing was started`
      : `systemd's user manager does not see ${file}: it reads its own unit folders, and its XDG_CONFIG_HOME differs from this shell's${io.env.XDG_CONFIG_HOME ? ` (here: ${io.env.XDG_CONFIG_HOME})` : ""} (systemctl --user show-environment); nothing was started`);
    return 1;
  }
  const running = (await systemctl({ verb: "is-active", unit: UNIT }, CTL_QUERY_MS, true)).out.trim() === "active";
  const steps: SystemctlCall[] = !running ? [{ verb: "enable", unit: UNIT, now: true }] : changed ? [{ verb: "enable", unit: UNIT }, { verb: "restart", unit: UNIT }] : [{ verb: "enable", unit: UNIT }];
  for (const c of steps) {
    const r = await systemctl(c, CTL_JOB_MS);
    if (r.code !== 0) return failed(c, r, after);
  }

  // up: the address answers and the home's lock is held (a piayn took it; another program on the port never does);
  // (Stage 6.9k, D371) the address and home systemd runs it with: a drop-in's Environment= may change them
  const host0 = p.values.get("host") ?? env.PIAYN_HOST ?? "127.0.0.1";
  const port0 = Number(p.values.get("port") ?? (env.PIAYN_PORT || SERVE_PORT));
  const { served } = await servedBy(UNIT, io.env, file);
  const { host, port, home: upHome } = served ?? { host: host0, port: port0, home: serveHome };
  if (served?.envFiles) say(`note: ${UNIT} has an EnvironmentFile=, which piayn does not read: the address below is from its ExecStart= and Environment= only`);
  if (!(await comeUp({ unit: UNIT, host, port, home: upHome, io }))) return 1;
  say(`piayn runs as the systemd user service ${UNIT}${port ? ` at ${address(host, port)}` : ""}; it starts again after a crash and when you log in.`);
  say(`  its log:     ${self} service logs -f`);
  say(`  its state:   ${self} service status`);
  say(`  restart it:  ${self} service restart      (or in the app: Settings > General > Restart server)`);
  say(`  change it:   ${self} service install <the serve options you want>`);
  say(`  undo:        ${self} service uninstall`);
  if (!lingers(io.env)) say("note: to have it start at boot and keep running after you log out, run `loginctl enable-linger` once (piayn does not: it is a setting of your account in systemd-logind, not of this service, and it may ask for a password)");
  say(`The service has systemd's environment with ${["PATH", ...SERVICE_ENV.filter((k) => k !== "PATH" && text.includes(`"${k}=`))].join(", ")} from here; a key your models.json names as $VAR is not copied (give it with \`systemctl --user edit ${SERVICE_NAME}\`: Environment=NAME=value).`);
  return 0;
}

/**
 * (Stage 6.9k, D371) What a unit's server listens on as systemd runs it: `systemctl --user cat` (the files systemd
 * loaded it from, its file and drop-ins, as they are now: NeedDaemonReload says when they changed since) read by
 * unitServe; when that fails, its file alone. `merged` is the text read.
 */
async function servedBy(unit: string, env: Record<string, string | undefined>, fragment: string | undefined): Promise<{ served?: UnitServed; merged: string }> {
  const r = await runSystemctl({ verb: "cat", unit }, { env });
  const merged = r.code === 0 && r.out.trim() ? r.out : fragment ? readMaybe(fragment) ?? "" : "";
  return { served: unitServe(merged, env.HOME ?? ""), merged };
}

/** `<this bun> <this checkout>/bin/piayn.ts`, for the commands piayn prints. */
export const selfOf = (io: ServiceIo) => `${shellWord(io.exec)} ${shellWord(join(io.repo, "bin", "piayn.ts"))}`;
export const address = (host: string, port: number) => `http://${host.includes(":") ? `[${host}]` : host}:${port}/`;
const lastLines = (t: string) => t.trim().split("\n").slice(-3).join(" / ");

/**
 * (Stage 6.7d) start, stop, restart, status and logs of the service (serviceUnit: piayn.service, or a check's
 * piayn-test-* transient unit): systemctl's and journalctl's own output and exit code; start and restart then wait as
 * install does. A unit systemd does not have loaded is not installed.
 */
async function shortCommand(p: ServiceArgs, io: ServiceIo): Promise<number> {
  const say = (t: string) => io.out(`${t}\n`), complain = (t: string) => io.err(`piayn: ${t}\n`);
  let unit: string;
  try { unit = serviceUnit(io.env); } catch (e: any) { complain(e.message); return 2; }
  const self = selfOf(io);
  const look = await runSystemctl({ verb: "show", unit, props: ["LoadState", "FragmentPath", "NeedDaemonReload"] }, { env: io.env });
  if (look.code !== 0) { complain(look.missing ? look.err : `systemctl --user show ${unit} failed (exit ${look.code}${look.err.trim() ? `: ${lastLines(look.err)}` : ""})`); return 1; }
  const { LoadState: load, FragmentPath: fragment, NeedDaemonReload: stale } = showValues(look.out);
  if (load !== "loaded") { complain(`${unit} is not installed: \`${self} service install <serve options>\` first`); return 1; }
  if (p.sub === "logs") {
    const r = await runJournalctl({ unit, lines: p.lines, follow: p.follow }, { env: io.env, inherit: true, timeoutMs: p.follow ? 0 : CTL_QUERY_MS });
    if (r.missing) complain(r.err);
    return r.code;
  }
  // (Stage 6.9k, D371) the address from what systemd loaded: the file and its drop-ins (systemctl --user edit's)
  const { served, merged } = p.sub === "stop" ? { served: undefined, merged: "" } : await servedBy(unit, io.env, fragment);
  if (p.sub !== "stop") {
    if (stale === "yes") say(`note: systemd has not read ${unit}'s files since they changed (\`systemctl --user daemon-reload\` reads them): what runs may differ from what they say`);
    if (served?.envFiles) say(`note: ${unit} has an EnvironmentFile=, which piayn does not read: the address below is from its ExecStart= and Environment= only`);
    const old = fragment ? outdatedUnit(readMaybe(fragment) ?? "", merged) : undefined;
    if (old) {
      const opts = old.serve.some((w) => CONTROL.test(w)) ? " <its serve options>" : old.serve.map((w) => ` ${shellWord(w)}`).join("");
      say(`note: ${fragment} was written by an older piayn (it lacks ${old.lacks.join(", ")}): \`${self} service install${opts}\` writes this one's and restarts it${old.vars.length ? ` (in a shell with the same ${old.vars.join(", ")}: the unit has them from the one that installed it)` : ""}`);
    }
  }
  if (p.sub === "status") {
    const r = await runSystemctl({ verb: "status", unit }, { env: io.env, inherit: true });
    if (r.missing) { complain(r.err); return r.code; }
    if (served?.port) say(`address ${address(served.host, served.port)}: ${answerWord(await answers(served.host, served.port))}`);
    return r.code;
  }
  const c = { verb: p.sub, unit } as SystemctlCall;
  say(`systemctl ${systemctlArgs(c).join(" ")}`);
  const r = await runSystemctl(c, { env: io.env, timeoutMs: CTL_JOB_MS });
  if (r.out) io.out(r.out);
  if (r.err) io.err(r.err);
  if (r.code !== 0) return r.code;
  if (p.sub === "stop") { say(`${unit} is stopped; it starts again at login (or boot) while it is enabled: \`${self} service uninstall\` removes it`); return 0; }
  if (!served) { say(`${unit} is started (its address is not known here: see \`${self} service status\`)`); return 0; }
  if (!(await comeUp({ unit, ...served, io }))) return 1;
  say(`piayn runs at ${address(served.host, served.port)} (${unit})`);
  return 0;
}

/**
 * Waits for the unit's server (waitUp), saying so; when it does not come up: why, systemd's status, the journal's last
 * FAILED_LOG_LINES lines and what next. True when it is up (or the port is 0: nothing to look at).
 */
async function comeUp(o: { unit: string; host: string; port: number; home: string; io: ServiceIo }): Promise<boolean> {
  const { io } = o;
  const say = (t: string) => io.out(`${t}\n`);
  if (o.port === 0) { say(`port 0: the server takes a port the system picks; its log says which (${selfOf(io)} service logs)`); return true; }
  const addr = address(o.host, o.port);
  say(`waiting for piayn at ${addr} ...`);
  const ms = Number(stubEnv("PIAYN_SERVICE_WAIT_MS", io.env)) > 0 ? Number(stubEnv("PIAYN_SERVICE_WAIT_MS", io.env)) : SERVICE_WAIT_MS;
  const up = await waitUp({ unit: o.unit, host: o.host, port: o.port, lock: join(o.home, "data", "piayn.lock"), ms, env: io.env, say });
  if (up.ok) return true;
  io.err(`piayn: piayn did not come up at ${addr}: ${up.why}\n`);
  // (Stage 6.7h) systemd's state in one line, not `systemctl status`: its process tree shows every command line in the
  // unit (an agent's command with a token in it, say)
  const st = showValues((await runSystemctl({ verb: "show", unit: o.unit, props: ["ActiveState", "SubState", "Result", "ExecMainStatus"] }, { env: io.env })).out);
  if (st.ActiveState) say(`systemd: ${st.ActiveState} (${st.SubState}), result ${st.Result}, the main process's last exit status ${st.ExecMainStatus}`);
  const log = await runJournalctl({ unit: o.unit, lines: FAILED_LOG_LINES }, { env: io.env });
  if (log.out.trim()) io.out(`${log.out.trimEnd()}\n`);
  say(`The service stays installed and enabled (systemd starts it again after a failure). Fix what its log says, then \`${selfOf(io)} service restart\`.`);
  return false;
}

/**
 * What answers HTTP at host:port (GET /api/version), within 1 s. node:http: no proxy. (Stage 11.9l, D595) A piayn still
 * starting (src/early-listen.ts: its port is open from the start) answers 503 server_starting with its phase: "starting";
 * any other answer "up" (any status, as before: a 401 is a server that runs); none "none".
 */
export type Answer = { state: "up" | "none" } | { state: "starting"; phase: string };
export function answers(host: string, port: number): Promise<Answer> {
  return new Promise((resolve) => {
    const req = httpGet({ host, port, path: "/api/version", timeout: 1000, agent: false }, (res) => {
      if (res.statusCode !== 503) { res.resume(); resolve({ state: "up" }); return; }
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (c: string) => { if (body.length < 4096) body += c; });
      res.on("end", () => {
        let b: any;
        try { b = JSON.parse(body); } catch {}
        resolve(b?.code === "server_starting" ? { state: "starting", phase: typeof b.phase === "string" && /^[a-z]{1,10}$/.test(b.phase) ? b.phase : "start" } : { state: "up" });
      });
      res.on("error", () => resolve({ state: "up" }));
    });
    req.on("timeout", () => { req.destroy(); resolve({ state: "none" }); });
    req.on("error", () => resolve({ state: "none" }));
  });
}
/** status's word for an answer. */
export const answerWord = (a: Answer) => (a.state === "up" ? "answers" : a.state === "starting" ? `starting (${a.phase})` : "does not answer");
/** The line a wait says when the server's phase changes ("deps": the dependency check, maybe a bun install of minutes). */
export const startingLine = (phase: string) => `piayn is starting${phase === "deps" ? " (checking and installing its dependencies)" : phase === "stop" ? " (the old server is stopping)" : ""} ...`;

/**
 * One look of a wait for the server (comeUp's, systemd's and launchd's): up at two looks in a row with the home's lock
 * held and the address up; a starting server says its phase when it changes, and its dependency phase moves the limit
 * (`until`) to a full wait from this look (an install is bounded: DEPS_INSTALL_MS, then the process exits). The words
 * for a wait that ends without it (`why`).
 */
export function upWatch(ms: number, say: (t: string) => void) {
  let until = Date.now() + ms, good = 0, other = false, phase = "";
  return {
    open: () => Date.now() < until,
    look(held: boolean, a: Answer): boolean {
      if (a.state === "starting") {
        if (a.phase !== phase) say(startingLine(a.phase));
        phase = a.phase;
        if (a.phase === "deps") until = Math.max(until, Date.now() + ms);
      } else phase = "";
      if (held && a.state === "up") return ++good >= 2;
      good = 0;
      if (!held && a.state !== "none") other = true;
      return false;
    },
    why: () => (phase ? `it was still starting (${phase}) after ${Math.round(ms / 1000)} s` : other ? `something answers there, but no piayn holds the home's lock (is the port another program's?)` : `it did not answer within ${Math.round(ms / 1000)} s`),
  };
}

/**
 * Waits up to `ms` for the server: the home's lock held and the address answering, at two looks in a row (a server that
 * cannot have the port holds the lock for a moment only before it exits 4, and systemd starts it again 5 s later).
 * Gives up early when systemd says the unit failed or waits to start it again (every fourth look, a second apart).
 */
async function waitUp(o: { unit: string; host: string; port: number; lock: string; ms: number; env: Record<string, string | undefined>; say: (t: string) => void }): Promise<{ ok: true } | { ok: false; why: string }> {
  const look = serviceLookMs(o.env), w = upWatch(o.ms, o.say);
  for (let n = 1; w.open(); n++) {
    if (w.look(!!lockHolder(o.lock), await answers(o.host, o.port))) return { ok: true };
    if (n % 4 === 0) {
      const r = await runSystemctl({ verb: "show", unit: o.unit, props: ["ActiveState", "SubState"] }, { env: o.env });
      const { ActiveState: active, SubState: sub } = showValues(r.out);
      if (r.code === 0 && (active === "failed" || active === "inactive" || sub === "auto-restart")) return { ok: false, why: `systemd says it is ${active} (${sub})` };
    }
    await Bun.sleep(look);
  }
  return { ok: false, why: w.why() };
}

/** A word for the shell lines it prints (single quotes unless plain). */
const shellWord = (v: string) => (PLAIN_WORD.test(v) ? v : `'${v.replaceAll("'", `'\\''`)}'`);

/** Whether systemd keeps the user's manager without a login (loginctl enable-linger). Unknown counts as yes. */
function lingers(env: Record<string, string | undefined>): boolean {
  const user = env.USER ?? env.LOGNAME;
  if (!user || !/^[A-Za-z0-9._-]+$/.test(user)) return true;
  return existsSync(`/var/lib/systemd/linger/${user}`);
}
