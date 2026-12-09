// `piayn service ...` on macOS (Stage 10.5i, D516): a launchd LaunchAgent in the user's GUI domain, as Linux's is a
// systemd user unit (src/service.ts; the same subcommands, parser, serve checks and home-lock rule, D362). The agent
// runs `<this bun> <this checkout>/bin/piayn.ts serve --supervise <the serve options given>` in this checkout, with the
// installing shell's SERVICE_ENV (launchd's own PATH is /usr/bin:/bin:/usr/sbin:/sbin: no nvm, no homebrew), started at
// load and at login (RunAtLoad), again after a failure (KeepAlive SuccessfulExit false, ThrottleInterval 10 s apart —
// launchd has no RestartPreventExitStatus: a bad option or a home in use is tried again every 10 s), given 30 s to stop
// (ExitTimeOut, SERVICE_WAIT_MS's), not throttled as a background job (ProcessType Interactive: builds and tests run
// in it), in a screen login only (LimitLoadToSessionType Aqua), its stdout and stderr appended to
// $PIAYN_HOME/logs/service.log (made 0600 here; launchd never rotates it: the supervisor does, src/supervise.ts).
// - the label: local.piayn (LAUNCHD_LABEL; a check's: PIAYN_SERVICE_LABEL = local.piayn-test-<name>), its plist
//   ~/Library/LaunchAgents/<label>.plist (0644; PIAYN_LAUNCH_AGENTS_DIR, absolute, another folder: tests, the smoke),
//   the domain gui/<uid>. launchctl runs through src/service-ctl.ts only (/bin/launchctl; the CLI's PIAYN_LAUNCHCTL).
// - launchctl's exit codes say little (an agent loaded already, or disabled: bootstrap 5; bootout of one not loaded:
//   3 or 113), so what is loaded is always asked (`print gui/<uid>/<label>`); the codes are only shown.
// - install: refused while another piayn holds the home (its holder must be the agent's pid or that one's child), and
//   (exit 2) when there is no GUI domain (a Mac used over ssh only: log in on its screen once, or run serve in tmux);
//   the plist written (one piayn wrote is replaced and what changed shown; another only with --force), the loaded one
//   booted out (and gone), enable (a `launchctl disable` undone), bootstrap, then the address must answer with the
//   home's lock held. uninstall: bootout (and gone), the plist removed. start: kickstart, or bootstrap when not loaded;
//   stop: bootout (the plist stays: it loads again at the next login); restart: kickstart -k; status: print's state,
//   pid and last exit code and whether the address answers; logs [-f] [-n N]: service.log's last lines (follow: polled).
// - TCC: what launchd starts cannot ask for ~/Documents, ~/Desktop, ~/Downloads or iCloud Drive: install says which
//   projects are there.
import { chmodSync, closeSync, constants as fsc, fchmodSync, fstatSync, fsyncSync, ftruncateSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, renameSync, rmSync, statSync, writeSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { lockHolder } from "./lock.ts";
import { parentPid } from "./platform/proc.ts";
import { absolutePathEntries } from "./search-path.ts";
import { absolute, address, answers, checkServe, FAILED_LOG_LINES, lineDiff, parseServiceArgs, SERVE_PORT, SERVICE_ENV, SERVICE_WAIT_MS, type ServiceArgs, type ServiceIo, serviceCwd, serviceLookMs, selfOf } from "./service.ts";
import { type CtlResult, CTL_JOB_MS, CTL_QUERY_MS, LAUNCHD_LABEL, LAUNCHD_LABEL_RE, type LaunchctlCall, launchctlArgs, ownLaunchctl, runLaunchctl } from "./service-ctl.ts";

export { LAUNCHD_LABEL };
/** A check's label (the smoke's): the only ones PIAYN_SERVICE_LABEL takes. */
export const TEST_LABEL_RE = /^local\.piayn-test-[A-Za-z0-9_.-]+$/;
/** The third line of every plist piayn writes (uninstall and install without --force know theirs by it). */
export const PLIST_HEADER = "<!-- piayn's launchd agent, written by `piayn service install` (src/service-launchd.ts; Stage 10.5i, D516). -->";
/** launchd's ThrottleInterval (s): starts after a failure at least this far apart. */
export const THROTTLE_S = 10;
/**
 * (Stage 10.6bc, D409's shape) The plist's ThrottleInterval: THROTTLE_S, or PIAYN_SERVICE_THROTTLE_S (whole seconds, 1 to
 * THROTTLE_S) under PIAYN_STUB=1 only (the Mac smoke's launchd step, which restarts its job twice) — a real install
 * never reads the variable.
 */
export function throttleS(env: Record<string, string | undefined>): number {
  const v = Number(env.PIAYN_SERVICE_THROTTLE_S);
  return env.PIAYN_STUB === "1" && Number.isInteger(v) && v >= 1 && v <= THROTTLE_S ? v : THROTTLE_S;
}
/** How long a bootout may take before piayn gives up waiting for the job to be gone (ExitTimeOut 30 s, and more). */
export const BOOTOUT_WAIT_MS = 40_000;
/** service.log, under the home (StandardOutPath, StandardErrorPath). */
export const serviceLog = (home: string) => join(home, "logs", "service.log");

const CONTROL = /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ufffe\uffff]/;
const CONTROL_ANY = /[\x00-\x1f\x7f]/;

/** The label: PIAYN_SERVICE_LABEL (a check's, TEST_LABEL_RE) when set, else local.piayn. */
export function launchdLabel(env: Record<string, string | undefined>): string {
  const v = env.PIAYN_SERVICE_LABEL;
  if (v === undefined || v === "") return LAUNCHD_LABEL;
  if (!TEST_LABEL_RE.test(v)) throw new Error(`PIAYN_SERVICE_LABEL takes a check's label, local.piayn-test-<name>, only (got ${JSON.stringify(v.slice(0, 60))})`);
  return v;
}

/** Where the plist goes: PIAYN_LAUNCH_AGENTS_DIR when absolute (tests, the smoke), else ~/Library/LaunchAgents. */
export function agentsDir(env: Record<string, string | undefined>): string {
  const d = env.PIAYN_LAUNCH_AGENTS_DIR;
  if (d !== undefined && d !== "") {
    if (!isAbsolute(d) || CONTROL_ANY.test(d)) throw new Error("PIAYN_LAUNCH_AGENTS_DIR must be an absolute folder");
    return d;
  }
  if (!env.HOME || !isAbsolute(env.HOME)) throw new Error("HOME is not set to an absolute folder");
  return join(env.HOME, "Library", "LaunchAgents");
}

/**
 * One <string>'s text: & < > escaped (and " ' for good measure). Refused: what XML 1.0 cannot hold (a control
 * character but tab, newline and return; U+FFFE, U+FFFF; a lone surrogate) — and a newline or return, which an XML
 * reader keeps but no argument or path of piayn's has.
 */
export function xmlText(what: string, v: string): string {
  if (CONTROL.test(v) || /[\n\r]/.test(v) || !v.isWellFormed()) throw new Error(`${what} has a character a plist cannot hold`);
  return v.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" })[c]!);
}

export type PlistSpec = {
  label: string;
  /** The bun that runs it (process.execPath). */
  exec: string;
  /** The checkout: the working directory and bin/piayn.ts. */
  repo: string;
  /** (Stage 10.9s, D550) The working directory when not the checkout (src/service.ts serviceCwd). */
  cwd?: string;
  /** serve's options after `serve --supervise`, as given (a --home already absolute). */
  serve: readonly string[];
  /** The installing shell's environment: SERVICE_ENV's that are set and not empty. */
  env: Record<string, string | undefined>;
  /** service.log (StandardOutPath and StandardErrorPath). */
  log: string;
  /** ThrottleInterval (s): THROTTLE_S unless given (throttleS: the smoke's, under PIAYN_STUB=1). */
  throttle?: number;
};

const absPath = (what: string, p: string) => { if (!isAbsolute(p)) throw new Error(`${what} must be absolute (got ${p})`); return xmlText(what, p); };

/** The plist. Throws on what it could not hold (xmlText). */
export function plistText(s: PlistSpec): string {
  const str = (what: string, v: string) => `<string>${xmlText(what, v)}</string>`;
  const env: string[] = [];
  for (const k of SERVICE_ENV) {
    const v = s.env[k];
    if (v === undefined || v === "") continue;
    const value = k === "PATH" ? absolutePathEntries(v, (p) => !CONTROL_ANY.test(p)).join(":") : v;
    if (value) env.push(`\t\t<key>${k}</key>`, `\t\t${str(k, value)}`);
  }
  const args = [absPath("the bun path", s.exec), xmlText("the checkout", join(s.repo, "bin", "piayn.ts")), "serve", "--supervise", ...s.serve.map((a) => xmlText(`serve's ${a.slice(0, 40)}`, a))];
  const log = absPath("the log", s.log);
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    PLIST_HEADER,
    "<!-- Change it with `piayn service install ...` again: it writes this file and loads it into launchd again. -->",
    '<plist version="1.0">',
    "<dict>",
    "\t<key>Label</key>",
    `\t${str("the label", s.label)}`,
    "\t<key>ProgramArguments</key>",
    "\t<array>",
    ...args.map((a) => `\t\t<string>${a}</string>`),
    "\t</array>",
    "\t<key>WorkingDirectory</key>",
    `\t<string>${s.cwd !== undefined ? absPath("the working directory", s.cwd) : absPath("the checkout", s.repo)}</string>`,
    ...(env.length ? ["\t<key>EnvironmentVariables</key>", "\t<dict>", ...env, "\t</dict>"] : []),
    "\t<key>RunAtLoad</key>",
    "\t<true/>",
    "\t<key>KeepAlive</key>",
    "\t<dict>",
    "\t\t<key>SuccessfulExit</key>",
    "\t\t<false/>",
    "\t</dict>",
    "\t<key>ThrottleInterval</key>",
    `\t<integer>${s.throttle ?? THROTTLE_S}</integer>`,
    "\t<key>ExitTimeOut</key>",
    `\t<integer>${SERVICE_WAIT_MS / 1000}</integer>`,
    "\t<key>ProcessType</key>",
    "\t<string>Interactive</string>",
    "\t<key>LimitLoadToSessionType</key>",
    "\t<string>Aqua</string>",
    "\t<key>StandardOutPath</key>",
    `\t<string>${log}</string>`,
    "\t<key>StandardErrorPath</key>",
    `\t<string>${log}</string>`,
    "</dict>",
    "</plist>",
    "",
  ].join("\n");
}

type PValue = string | number | boolean | PValue[] | { [k: string]: PValue };
const unescapeXml = (t: string) => t.replace(/&(#x[0-9a-fA-F]+|#\d+|lt|gt|amp|quot|apos);/g, (_, e: string) => (e[0] === "#" ? String.fromCodePoint(e[1] === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ({ lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" } as Record<string, string>)[e]!));

/**
 * A plist's top value (the XML form: dict, array, string, integer, real, true, false; comments, the declaration and
 * the doctype skipped), or undefined when it is not one. Enough for a plist piayn wrote, or one edited by hand.
 */
export function readPlist(text: string): PValue | undefined {
  const body = text.replace(/<!--[\s\S]*?-->/g, "").replace(/<\?[\s\S]*?\?>/g, "").replace(/<!DOCTYPE[^>]*>/g, "");
  const tokens = [...body.matchAll(/<(\/?)([A-Za-z]+)(?:\s[^>]*?)?\s*(\/?)>|([^<]+)/g)];
  let i = 0;
  const skipWs = () => { while (i < tokens.length && tokens[i]![4] !== undefined && !tokens[i]![4]!.trim()) i++; };
  const value = (): PValue => {
    skipWs();
    const t = tokens[i++];
    if (!t || t[4] !== undefined || t[1]) throw new Error("plist");
    const tag = t[2]!, empty = !!t[3];
    if (tag === "true" || tag === "false") { if (!empty) { skipWs(); if (tokens[i]?.[1] === "/" && tokens[i]?.[2] === tag) i++; } return tag === "true"; }
    if (empty) return tag === "array" ? [] : tag === "dict" ? {} : "";
    if (tag === "string" || tag === "integer" || tag === "real" || tag === "key") {
      let s = "";
      while (tokens[i] && tokens[i]![4] !== undefined) s += tokens[i++]![4];
      const end = tokens[i++];
      if (!end || end[1] !== "/" || end[2] !== tag) throw new Error("plist");
      const u = unescapeXml(s);
      return tag === "string" || tag === "key" ? u : Number(u);
    }
    if (tag === "array") {
      const out: PValue[] = [];
      for (;;) { skipWs(); if (tokens[i]?.[1] === "/" && tokens[i]?.[2] === "array") { i++; return out; } out.push(value()); }
    }
    if (tag === "dict") {
      const out: Record<string, PValue> = {};
      for (;;) {
        skipWs();
        if (tokens[i]?.[1] === "/" && tokens[i]?.[2] === "dict") { i++; return out; }
        if (tokens[i]?.[2] !== "key") throw new Error("plist");
        const k = value() as string;
        out[k] = value();
      }
    }
    if (tag === "plist") { const v = value(); skipWs(); i++; return v; }
    throw new Error("plist");
  };
  try { return value(); } catch { return undefined; }
}

export type PlistServed = { host: string; port: number; home: string; log?: string };

/**
 * What an agent's server listens on, the home it uses and its log, from its plist: ProgramArguments' `serve` options,
 * else EnvironmentVariables' PIAYN_HOST / PIAYN_PORT / PIAYN_HOME, else serve's defaults (`home`: the user's).
 * Undefined when it is not known (not a plist, no `serve`, a port that is not one).
 */
export function plistServe(text: string, home: string): PlistServed | undefined {
  const top = readPlist(text);
  if (!top || typeof top !== "object" || Array.isArray(top)) return undefined;
  const args = Array.isArray(top.ProgramArguments) ? top.ProgramArguments.filter((a): a is string => typeof a === "string") : [];
  const ev = top.EnvironmentVariables && typeof top.EnvironmentVariables === "object" && !Array.isArray(top.EnvironmentVariables) ? top.EnvironmentVariables : {};
  const env = (k: string) => (typeof ev[k] === "string" && ev[k] ? (ev[k] as string) : undefined);
  const at = args.indexOf("serve");
  if (at < 0) return undefined;
  const opt = new Map<string, string>();
  for (let i = at + 1; i < args.length; i++) if (/^--(host|port|home)$/.test(args[i]!) && args[i + 1] !== undefined && !opt.has(args[i]!)) opt.set(args[i]!, args[++i]!);
  const port = opt.get("--port") ?? env("PIAYN_PORT") ?? String(SERVE_PORT);
  if (!/^\d{1,5}$/.test(port) || Number(port) > 65535) return undefined;
  const log = typeof top.StandardOutPath === "string" ? top.StandardOutPath : undefined;
  return { host: opt.get("--host") ?? env("PIAYN_HOST") ?? "127.0.0.1", port: Number(port), home: opt.get("--home") ?? env("PIAYN_HOME") ?? join(home, ".piayn"), ...(log ? { log } : {}) };
}

export type LaunchdJob = { state?: string; pid?: number; path?: string; lastExit?: string; lastSignal?: string; runs?: number };

/**
 * `launchctl print gui/<uid>/<label>`'s top-level "name = value" lines (its nested blocks — arguments, environment, the
 * resource and jetsam coalitions with a `state = active` of their own — skipped): state, pid (while it runs), path (its
 * plist), last exit code, runs; (Stage 10.8h) last terminating signal ("Terminated: 15": a job a signal ended has it
 * instead of an exit code — after a SIGTERM with KeepAlive, "spawn scheduled" and no pid; tests/fixtures/launchctl-print*).
 */
export function parsePrint(text: string): LaunchdJob {
  const job: LaunchdJob = {};
  let depth = 0;
  for (const raw of text.split("\n")) {
    const l = raw.trim();
    if (l === "}") { depth--; continue; }
    const m = /^(.+?) = (.*)$/.exec(l);
    if (m && depth === 1) {
      const [, k, v] = m;
      if (k === "state") job.state = v;
      else if (k === "pid" && /^\d+$/.test(v!)) job.pid = Number(v);
      else if (k === "path") job.path = v;
      else if (k === "last exit code") job.lastExit = v;
      else if (k === "last terminating signal") job.lastSignal = v;
      else if (k === "runs" && /^\d+$/.test(v!)) job.runs = Number(v);
    }
    if (l.endsWith("{")) depth++;
  }
  return job;
}
/** A job's state, pid and how it last ended (`service status`, a start that did not come up): its exit code or signal. */
function jobLine(j: LaunchdJob): string {
  const ended = j.lastSignal !== undefined ? `last ended by signal ${j.lastSignal}` : `last exit code ${j.lastExit ?? "?"}`;
  return `${j.state ?? "?"}${j.pid ? `, pid ${j.pid}` : ""}, ${ended}`;
}

/**
 * lineDiff of two plists as piayn shows it: the value of an EnvironmentVariables entry piayn does not write (one added
 * by hand, a key perhaps) left out.
 */
export function shownPlistDiff(a: string, b: string): string[] {
  const mask = (t: string) => {
    const lines = t.split("\n");
    let inEnv = false, key = "";
    return lines.map((l, i) => {
      const s = l.trim();
      if (s === "<key>EnvironmentVariables</key>") { inEnv = lines[i + 1]?.trim() === "<dict>"; return l; }
      if (!inEnv) return l;
      if (s === "</dict>") { inEnv = false; return l; }
      const k = /^<key>(.*)<\/key>$/.exec(s);
      if (k) { key = k[1]!; return l; }
      return (SERVICE_ENV as readonly string[]).includes(key) || s === "<dict>" ? l : `${l.slice(0, l.indexOf("<"))}<string>…</string>   (a value piayn does not write: not shown)`;
    }).join("\n");
  };
  return lineDiff(mask(a), mask(b));
}

/** The text of the last `n` lines of a file (at most its last 4 MiB read), or undefined when it cannot be read. */
export function lastLines(file: string, n: number): string | undefined {
  let fd: number;
  try { fd = openSync(file, "r"); } catch { return undefined; }
  try {
    const size = fstatSync(fd).size, want = Math.min(size, 4 << 20);
    const buf = Buffer.alloc(want);
    let got = 0;
    while (got < want) { const r = readSync(fd, buf, got, want - got, size - want + got); if (r <= 0) break; got += r; }
    const lines = buf.subarray(0, got).toString("utf8").split("\n");
    if (lines.at(-1) === "") lines.pop();
    if (want < size) lines.shift(); // (a line cut at the start)
    return n === 0 ? "" : lines.slice(-n).map((l) => `${l}\n`).join("");
  } finally { closeSync(fd); }
}

const lstatMaybe = (f: string) => { try { return lstatSync(f); } catch { return undefined; } };
const readMaybe = (f: string) => { try { return readFileSync(f, "utf8"); } catch { return undefined; } };
const sizeOf = (f: string) => { try { return statSync(f).size; } catch { return undefined; } };

/** The folders a launchd agent cannot read without a grant (TCC), under the user's home. */
export const TCC_FOLDERS = ["Desktop", "Documents", "Downloads", join("Library", "Mobile Documents")] as const;
/** The local projects of the home's projects.json that are in a TCC folder. */
export function tccProjects(serveHome: string, userHome: string): string[] {
  let doc: any;
  try { doc = JSON.parse(readFileSync(join(serveHome, "data", "projects.json"), "utf8")); } catch { return []; }
  if (!doc || !Array.isArray(doc.projects) || !isAbsolute(userHome)) return [];
  const roots = TCC_FOLDERS.map((f) => join(userHome, f).toLowerCase());
  return doc.projects.filter((p: any) => p && typeof p.path === "string" && !p.host).map((p: any) => p.path as string)
    .filter((p: string) => roots.some((r) => p.toLowerCase() === r || p.toLowerCase().startsWith(`${r}/`)));
}

/** `piayn service ...` on macOS: the exit code (0 done, 1 refused or failed, 2 usage or no GUI login; status 3: not running). */
export async function launchdCommand(args: readonly string[], io: ServiceIo & { stop?: AbortSignal }): Promise<number> {
  const say = (t: string) => io.out(`${t}\n`), complain = (t: string) => io.err(`piayn: ${t}\n`);
  const home = io.env.HOME ?? "";
  let p: ServiceArgs;
  try { p = parseServiceArgs(args, { cwd: io.cwd, home }); } catch (e: any) { complain(e?.message ?? String(e)); return 2; }
  const env: Record<string, string | undefined> = { ...io.env };
  const uid = io.uid ?? process.getuid?.() ?? -1;
  let label: string, dir: string, text = "";
  let serveHome = "";
  try {
    for (const k of ["PIAYN_HOME", "PIAYN_MODELS_JSON"]) env[k] = env[k]?.trim() ? absolute(env[k]!, { cwd: io.cwd, home }) : undefined;
    label = launchdLabel(io.env);
    dir = agentsDir(io.env);
    if (p.sub === "install" || p.sub === "print") {
      checkServe(p.values, env);
      serveHome = p.values.has("home") ? absolute(p.values.get("home")!, { cwd: io.cwd, home }) : env.PIAYN_HOME ?? join(home, ".piayn");
      text = plistText({ label, exec: io.exec, repo: io.repo, ...serviceCwd(io.repo, serveHome), serve: p.serve, env, log: serviceLog(serveHome), throttle: throttleS(io.env) });
    }
  } catch (e: any) { complain(e?.message ?? String(e)); return 2; }
  if (p.sub === "print") { io.out(text); return 0; }
  const self = selfOf(io);
  const file = join(dir, `${label}.plist`);
  const target = `gui/${uid}/${label}`;
  const looksMs = serviceLookMs(io.env);
  const launchctl = async (c: LaunchctlCall, ms = CTL_QUERY_MS, quiet = false): Promise<CtlResult> => {
    if (!quiet) say(`launchctl ${launchctlArgs(c).join(" ")}`);
    return runLaunchctl(c, { env: io.env, timeoutMs: ms });
  };
  /** The job as launchd has it now (print), or undefined when it is not loaded; `r` when launchctl could not run. */
  const look = async (): Promise<{ job?: LaunchdJob; missing?: CtlResult }> => {
    const r = await launchctl({ verb: "print", uid, label }, CTL_QUERY_MS, true);
    if (r.missing) return { missing: r };
    return r.code === 0 ? { job: parsePrint(r.out) } : {};
  };
  const failed = (c: LaunchctlCall, r: CtlResult, after: string) => {
    const why = r.missing ? r.err : `${r.timedOut ? "it did not finish in time" : `exit ${r.code}`}${r.err.trim() ? `: ${r.err.trim().split("\n").slice(-3).join(" / ")}` : ""}`;
    complain(`launchctl ${launchctlArgs(c).join(" ")} failed (${why}). ${after}`);
    return 1;
  };
  const noGui = async (nothing: string): Promise<number | undefined> => {
    const r = await launchctl({ verb: "print", uid }, CTL_QUERY_MS, true);
    if (r.code === 0) return undefined;
    complain(`launchd has no GUI domain gui/${uid} here: a LaunchAgent runs in the session of a login on the Mac's screen, which this account does not have now (over ssh only). Log in on the Mac's screen once (it stays while you are logged in), or run \`${self} serve ...\` in tmux instead; ${nothing}`);
    return 2;
  };
  /** bootout, then until launchd no longer has it (ExitTimeOut: the server's own stop may take 30 s). */
  const bootout = async (after: string): Promise<number | undefined> => {
    const c: LaunchctlCall = { verb: "bootout", uid, label };
    const r = await launchctl(c, CTL_JOB_MS);
    const until = Date.now() + BOOTOUT_WAIT_MS;
    for (;;) {
      const l = await look();
      if (l.missing) return failed(c, l.missing, after);
      if (!l.job) return undefined;
      if (Date.now() > until) return r.code !== 0 ? failed(c, r, after) : (complain(`launchd still has ${target} ${BOOTOUT_WAIT_MS / 1000} s after its bootout. ${after}`), 1);
      await Bun.sleep(looksMs);
    }
  };
  const bootstrap = async (after: string): Promise<number | undefined> => {
    const c: LaunchctlCall = { verb: "bootstrap", uid, plist: file };
    const r = await launchctl(c, CTL_JOB_MS);
    if (r.code !== 0 && !(await look()).job) return failed(c, r, `${after}${r.code === 5 ? ` (launchctl print ${target} and launchctl print-disabled gui/${uid} say more)` : ""}`);
    return undefined;
  };
  const served = (t: string | undefined) => (t === undefined ? undefined : plistServe(t, home));
  /**
   * (Stage 10.5r, SR5 O4) After a stop's or an uninstall's bootout: launchd has no cgroup, and its bootout ends the job's
   * process group only (after ExitTimeOut) — what the server's commands, MCP servers and SSH masters left outside it (a
   * lifeline that was killed with it, a process past ExitTimeOut) stayed until the next start, or for good after an
   * uninstall. So the agent's home is reaped once here as its supervisor does (reapLeft: the recorded groups, the
   * lifeline's nonces and the MCP runs' marks) — not while another piayn holds that home (its processes are its own).
   */
  const reapAfter = async (sv: { home: string } | undefined): Promise<void> => {
    const h = sv?.home ?? join(home, ".piayn");
    if (lockHolder(join(h, "data", "piayn.lock"))) { say(`the home ${h} is in use by another piayn: what the agent's server left is not looked for here`); return; }
    try {
      const r = await reapLeft(join(h, "data", "run"));
      if (r.killed) say(`stopped ${r.killed} process${r.killed === 1 ? "" : "es"} the agent's server left`);
    } catch (e: any) { complain(`could not look for what the agent's server left (${e?.message ?? e}): the next start of piayn on ${h} stops it`); }
  };
  const ours = (t: string | undefined) => t !== undefined && t.split("\n")[2] === PLIST_HEADER;
  const st = lstatMaybe(file);
  if (st?.isDirectory()) { complain(`${file} is a folder: not touched`); return 1; }
  const old = st?.isFile() ? readMaybe(file) : undefined;
  const now = await look();
  if (now.missing) { complain(now.missing.err); return 1; }

  if (p.sub === "uninstall") {
    if (!st && !now.job) { say(`no agent at ${file} and none loaded as ${target}: nothing to remove`); return 0; }
    if (st && !ours(old) && !p.force) { complain(`${file}${st.isSymbolicLink() ? " (a link)" : " (piayn did not write it)"}: not removed (--force removes it)`); return 1; }
    if (now.job) {
      const r = await bootout(`${file} is still there.`);
      if (r !== undefined) return r;
      await reapAfter(served(old ?? (now.job.path ? readMaybe(now.job.path) : undefined)));
    }
    if (st) { rmSync(file, { force: true }); say(`removed ${file}`); }
    say(`piayn's launchd agent is gone: nothing of it runs, or starts at login. Run piayn again with \`${self} serve ...\`, or as a service with \`${self} service install ...\`.`);
    return 0;
  }

  if (p.sub === "install") {
    // (D362) nothing is written while another piayn holds the home the agent would use: only the agent's own server may
    // (its main process, the supervisor, or that one's child, the server)
    const holder = lockHolder(join(serveHome, "data", "piayn.lock"));
    const main = now.job?.pid ?? 0;
    if (holder && !(main > 0 && holder.pid > 0 && (holder.pid === main || parentPid(holder.pid) === main))) {
      complain(`the home ${serveHome} is in use by another piayn${holder.pid ? ` (pid ${holder.pid})` : ""}: stop it first (Ctrl+C where it runs, such as its tmux window), then run this again; nothing was written`);
      return 1;
    }
    if (!now.job) { const r = await noGui("nothing was written"); if (r !== undefined) return r; }
    let written = false;
    if (old !== text) {
      if (st && !(ours(old) && !st.isSymbolicLink()) && !p.force) {
        complain(`${file} is there and differs${st.isSymbolicLink() ? " (a link)" : ours(old) ? "" : " (piayn did not write it)"}; not replaced (--force replaces it):`);
        if (old !== undefined) io.err(`${shownPlistDiff(old, text).join("\n")}\n`);
        return 1;
      }
      const tmp = join(dir, `.${label}.plist.${process.pid}.tmp`);
      try {
        mkdirSync(dir, { recursive: true });
        rmSync(tmp, { force: true });
        const fd = openSync(tmp, "wx", 0o644); // (O_EXCL: never through a link left there)
        try { writeSync(fd, text); fsyncSync(fd); } finally { closeSync(fd); }
        chmodSync(tmp, 0o644);
        renameSync(tmp, file);
      } catch (e: any) {
        rmSync(tmp, { force: true });
        complain(`could not write ${file}: ${e?.code ?? e?.message ?? e}`);
        return 1;
      }
      written = true;
      if (old === undefined) say(`wrote ${file}`);
      else { say(`replaced ${file}; what changed:`); for (const l of shownPlistDiff(old, text)) say(`  ${l}`); }
    } else say(`${file} is already this agent`);
    // the log, made here so that it is the owner's only (launchd would make it with its umask)
    const log = serviceLog(serveHome);
    try {
      mkdirSync(join(serveHome, "logs"), { recursive: true, mode: 0o700 });
      closeSync(openOwnLog(log));
    } catch (e: any) { complain(`could not make ${log}: ${e?.code ?? e?.message ?? e}`); return 1; }
    const after = `The agent is at ${file}; nothing more was done.`;
    const running = now.job?.state === "running";
    if (now.job && (written || !running || now.job.path !== file)) { const r = await bootout(after); if (r !== undefined) return r; }
    if (!(now.job && !written && running && now.job.path === file)) {
      const en: LaunchctlCall = { verb: "enable", uid, label };
      const r = await launchctl(en);
      if (r.code !== 0) return failed(en, r, after);
      const b = await bootstrap(after);
      if (b !== undefined) return b;
    }
    const s = served(text)!;
    if (!(await comeUp({ ...s, log, label, uid, io, look }))) return 1;
    say(`piayn runs as the launchd agent ${label}${s.port ? ` at ${address(s.host, s.port)}` : ""}; launchd starts it again after a crash (${THROTTLE_S} s apart) and when you log in.`);
    say(`  its log:     ${self} service logs -f      (${log})`);
    say(`  its state:   ${self} service status`);
    say(`  restart it:  ${self} service restart      (or in the app: Settings > General > Restart server)`);
    say(`  change it:   ${self} service install <the serve options you want>`);
    say(`  undo:        ${self} service uninstall`);
    say("note: a LaunchAgent runs while you are logged in on the Mac's screen (from your login on; not at boot before it, nor over ssh alone).");
    const tcc = tccProjects(serveHome, home);
    if (tcc.length) say(`note: macOS does not let what launchd starts read Desktop, Documents, Downloads or iCloud Drive, and the agent cannot ask: ${tcc.length === 1 ? "this project" : "these projects"} will not open (EPERM) — ${tcc.slice(0, 10).join(", ")}. Move ${tcc.length === 1 ? "it" : "them"}, or give ${io.exec} Full Disk Access (System Settings > Privacy & Security).`);
    say(`The agent has launchd's environment with ${["PATH", ...SERVICE_ENV.filter((k) => k !== "PATH" && text.includes(`<key>${k}</key>`))].join(", ")} from here; a key your models.json names as $VAR is not copied (the plist holds no secret: \`launchctl setenv NAME value\` before it starts, or keep the key in ~/.pi/agent).`);
    return 0;
  }

  // start, stop, restart, status, logs
  if (!st && !now.job) { complain(`${label} is not installed: \`${self} service install <serve options>\` first`); return 1; }
  const s = served(old ?? (now.job?.path ? readMaybe(now.job.path) : undefined));
  if (p.sub === "logs") {
    const log = s?.log ?? serviceLog(s?.home ?? join(home, ".piayn"));
    const t = lastLines(log, p.lines);
    if (t === undefined) { say(`no log at ${log} yet`); if (!p.follow) return 0; }
    else io.out(t);
    if (!p.follow) return 0;
    let pos = sizeOf(log) ?? 0;
    while (!io.stop?.aborted) {
      await Bun.sleep(500);
      const size = sizeOf(log);
      if (size === undefined) continue;
      if (size < pos) pos = 0; // (cut by the supervisor: from its start)
      if (size === pos) continue;
      const fd = openSync(log, "r");
      try {
        const buf = Buffer.alloc(Math.min(size - pos, 1 << 20));
        const n = readSync(fd, buf, 0, buf.length, pos);
        pos += n;
        io.out(buf.subarray(0, n).toString("utf8"));
      } finally { closeSync(fd); }
    }
    return 0;
  }
  if (p.sub === "status") {
    const j = now.job;
    say(j ? `${target}: ${jobLine(j)}${j.runs !== undefined ? `, ${j.runs} run${j.runs === 1 ? "" : "s"}` : ""}` : `${target}: not loaded (stopped; ${file} loads again at the next login, or with \`${self} service start\`)`);
    say(`  plist: ${j?.path ?? file}`);
    if (s?.log) say(`  log:   ${s.log}`);
    if (s?.port) say(`address ${address(s.host, s.port)}: ${(await answers(s.host, s.port)) ? "answers" : "does not answer"}`);
    return j?.state === "running" ? 0 : 3;
  }
  if (p.sub === "stop") {
    if (!now.job) { say(`${target} is not loaded: nothing runs`); return 0; }
    const r = await bootout("");
    if (r !== undefined) return r;
    await reapAfter(s);
    say(`${label} is stopped; ${file} loads it again at your next login: \`${self} service uninstall\` removes it`);
    return 0;
  }
  // start, restart
  if (!now.job) {
    if (!st) { complain(`${label} is not installed: \`${self} service install <serve options>\` first`); return 1; }
    const g = await noGui("nothing was started");
    if (g !== undefined) return g;
    const en: LaunchctlCall = { verb: "enable", uid, label };
    const r = await launchctl(en);
    if (r.code !== 0) return failed(en, r, "");
    const b = await bootstrap("");
    if (b !== undefined) return b;
  } else if (p.sub === "restart" || now.job.state !== "running") {
    const c: LaunchctlCall = { verb: "kickstart", uid, label, kill: p.sub === "restart" };
    const r = await launchctl(c, CTL_JOB_MS);
    if (r.code !== 0) return failed(c, r, "");
  } else say(`${target} runs already (pid ${now.job.pid ?? "?"})`);
  if (!s) { say(`${label} is started (its address is not known here: see \`${self} service status\`)`); return 0; }
  if (!(await comeUp({ ...s, log: s.log ?? serviceLog(s.home), label, uid, io, look }))) return 1;
  say(`piayn runs at ${address(s.host, s.port)} (${label})`);
  return 0;
}

/**
 * Waits for the agent's server (the home's lock held and the address answering, two looks in a row); every fourth look
 * asks launchd, and gives up when it no longer has the job or the job is not running after an exit that was not 0.
 * When it does not come up: why, launchd's state, the log's last FAILED_LOG_LINES lines and what next.
 */
async function comeUp(o: { host: string; port: number; home: string; log: string; label: string; uid: number; io: ServiceIo; look: () => Promise<{ job?: LaunchdJob }> }): Promise<boolean> {
  const { io } = o;
  const say = (t: string) => io.out(`${t}\n`);
  if (o.port === 0) { say(`port 0: the server takes a port the system picks; its log says which (${selfOf(io)} service logs)`); return true; }
  const addr = address(o.host, o.port);
  say(`waiting for piayn at ${addr} ...`);
  const ms = Number(io.env.PIAYN_SERVICE_WAIT_MS) > 0 ? Number(io.env.PIAYN_SERVICE_WAIT_MS) : SERVICE_WAIT_MS;
  const until = Date.now() + ms, every = serviceLookMs(io.env), lock = join(o.home, "data", "piayn.lock");
  let good = 0, other = false, why = "";
  let job: LaunchdJob | undefined;
  for (let n = 1; Date.now() < until; n++) {
    const held = !!lockHolder(lock), answered = await answers(o.host, o.port);
    if (held && answered) { if (++good >= 2) return true; } else { good = 0; if (answered) other = true; }
    if (n % 4 === 0) {
      job = (await o.look()).job;
      if (!job) { why = "launchd no longer has it loaded"; break; }
      if (job.state !== "running" && job.lastExit !== undefined && /^-?\d+$/.test(job.lastExit) && job.lastExit !== "0") { why = `launchd says it is ${job.state}, last exit code ${job.lastExit}`; break; }
    }
    await Bun.sleep(every);
  }
  if (!why) why = other ? "something answers there, but no piayn holds the home's lock (is the port another program's?)" : `it did not answer within ${Math.round(ms / 1000)} s`;
  io.err(`piayn: piayn did not come up at ${addr}: ${why}\n`);
  job ??= (await o.look()).job;
  if (job) say(`launchd: ${jobLine(job)}`);
  const tail = lastLines(o.log, FAILED_LOG_LINES);
  if (tail?.trim()) io.out(tail);
  say(`The agent stays installed (launchd starts it again after a failure, ${THROTTLE_S} s apart). Fix what its log (${o.log}) says, then \`${selfOf(io)} service restart\`.`);
  return false;
}

// ---- the supervisor under launchd (Stage 10.5i c2, D516; src/supervise.ts, bin/piayn.ts) ----
// launchd has no cgroup: a job's stop ends its process group only (AbandonProcessGroup false), and the server's commands,
// MCP servers, SSH masters and lifeline are detached, outside it. So the supervisor that is the agent's main process
// reaps what a server left the way the next server's start does (the recorded process groups: src/reap.ts) — before
// it starts the server again and before it exits — and a restart from the app is the whole job's (kickstart -k: a new
// supervisor and a new bun, D363's on macOS). Only when all three say this process is the agent's (launchdService).

/** The most service.log grows to before the supervisor cuts it, and what of its end it keeps (in service.log.1). */
export const LOG_MAX = 10 << 20;
export const LOG_KEEP = 1 << 20;
/** How often the supervisor looks at service.log's size (and once at its start). */
export const LOG_LOOK_MS = 3_600_000;
/** How long the reap waits for a lifeline of the server that ended (it reaps too) before it reads the table itself. */
export const LIFELINE_WAIT_MS = 3000;

/**
 * This process as the main process of a piayn launchd agent, else undefined. All of: its parent is launchd (pid 1);
 * XPC_SERVICE_NAME (launchd sets it for what a job runs) is a piayn label (LAUNCHD_LABEL_RE); `launchctl print
 * gui/<uid>/<label>` says the job's pid is this one (a process that inherited the variable, a daemon a shell of the
 * job started, has another pid). `print`: a test's (default /bin/launchctl, src/service-ctl.ts ownLaunchctl).
 */
export async function launchdService(p: { env?: Record<string, string | undefined>; pid?: number; ppid?: number; uid?: number; print?: (label: string, uid: number) => Promise<string | undefined> } = {}): Promise<{ label: string; uid: number } | undefined> {
  const env = p.env ?? process.env;
  if ((p.ppid ?? process.ppid) !== 1) return undefined;
  const label = env.XPC_SERVICE_NAME ?? "";
  if (!LAUNCHD_LABEL_RE.test(label)) return undefined;
  const uid = p.uid ?? process.getuid?.() ?? -1;
  if (!Number.isSafeInteger(uid) || uid < 0) return undefined;
  const print = p.print ?? (async (l: string, u: number) => { const r = await ownLaunchctl({ verb: "print", uid: u, label: l }, { env }); return r.code === 0 ? r.out : undefined; });
  const out = await print(label, uid).catch(() => undefined);
  if (out === undefined || parsePrint(out).pid !== (p.pid ?? process.pid)) return undefined;
  return { label, uid };
}

/** (Stage 10.5r, SR5 S4) The service log's descriptor, its own regular file only: a link is never followed (O_NOFOLLOW). */
const noFollow = (flags: number) => flags | (fsc.O_NOFOLLOW ?? 0);
/** Throws unless the descriptor is a regular file of this uid; then makes it 0600 (launchd makes a missing log with its umask). */
function ownFile(fd: number, file: string): ReturnType<typeof fstatSync> {
  const st = fstatSync(fd);
  const uid = process.getuid?.();
  if (!st.isFile() || (uid !== undefined && st.uid !== uid)) throw Object.assign(new Error(`${file} is not this user's own file`), { code: "ENOTOWN" });
  if ((st.mode & 0o777) !== 0o600) fchmodSync(fd, 0o600);
  return st;
}
/**
 * (Stage 10.5r, SR5 S4) Opens the service log to append, made 0600 when it is not there: a link left there is removed
 * and a new file made (never followed: another file's mode or contents are not touched); a file that is not this
 * user's own regular file throws. The descriptor is the caller's.
 */
export function openOwnLog(file: string): number {
  const st = lstatMaybe(file);
  if (st?.isSymbolicLink()) rmSync(file, { force: true });
  const fd = openSync(file, noFollow(fsc.O_WRONLY | fsc.O_APPEND | fsc.O_CREAT), 0o600);
  try { ownFile(fd, file); } catch (e) { closeSync(fd); throw e; }
  return fd;
}
/**
 * Cuts service.log when it is over `max`: its last `keep` bytes to <file>.1 (0600, replacing the one before), the log
 * emptied in place (launchd's descriptor appends: what comes next lands at its new end). True when it cut. (Stage 10.5r,
 * SR5 S4) Everything through one descriptor opened with O_NOFOLLOW: a link put in the log's place is removed and a new
 * log made (never the file it points at cut), a file not this user's own is left alone, the log kept 0600.
 */
export function rotateLog(file: string, max = LOG_MAX, keep = LOG_KEEP): boolean {
  let fd: number;
  try { fd = openSync(file, noFollow(fsc.O_RDWR)); } catch (e: any) {
    if (e?.code === "ELOOP" || e?.code === "EMLINK") { try { closeSync(openOwnLog(file)); } catch {} }
    return false;
  }
  let tail: Buffer;
  try {
    let size: number;
    try { size = ownFile(fd, file).size; } catch { return false; }
    if (size <= max) return false;
    tail = Buffer.alloc(Math.min(keep, size));
    let got = 0;
    while (got < tail.length) { const r = readSync(fd, tail, got, tail.length - got, size - tail.length + got); if (r <= 0) break; got += r; }
    tail = tail.subarray(0, got);
    const old = `${file}.1`, tmp = `${file}.1.${process.pid}.tmp`;
    rmSync(tmp, { force: true });
    const out = openSync(tmp, "wx", 0o600);
    try { writeSync(out, tail); } finally { closeSync(out); }
    renameSync(tmp, old);
    ftruncateSync(fd, 0);
    return true;
  } finally { closeSync(fd); }
}

export type LeftReaped = { termed: number; killed: number; left: number[] };

/**
 * What a server that ended left, stopped as the next server's start stops it (src/reap.ts reapAll over <run>/pgids:
 * the recorded process groups, the projects' command sessions, what the lifeline saw below them, and every process of
 * this uid carrying a marker of data/run/lifeline/nonces or, Stage 10.5e c2, an MCP run's of data/run/mcp/runs — the
 * marks the lifeline sweeps), after the server's lifeline (data/run/lifeline/pid's first
 * word; it reaps the same when the server's pipe closes) has ended or LIFELINE_WAIT_MS passed. A ps that cannot be
 * used throws its line (nothing is removed then). `reap`: a test's.
 */
export async function reapLeft(run: string, o: { reap?: (pgids: string) => { killed: number[] }; waitMs?: number } = {}): Promise<LeftReaped> {
  const life = Number((readMaybe(join(run, "lifeline", "pid")) ?? "").trim().split(/\s+/)[0]);
  if (Number.isSafeInteger(life) && life > 1 && life !== process.pid) {
    const until = Date.now() + (o.waitMs ?? LIFELINE_WAIT_MS);
    for (;;) {
      try { process.kill(life, 0); } catch { break; }
      if (Date.now() > until) break;
      await Bun.sleep(50);
    }
  }
  let reap = o.reap;
  if (!reap) {
    const [{ mcpRunMarks, reapAll }, { lifelineDir, mcpRunsOf, readNonces }] = await Promise.all([import("./reap.ts"), import("./lifeline.ts")]);
    const dir = lifelineDir(run), nonces = readNonces(dir), marks = mcpRunMarks(mcpRunsOf(dir));
    reap = (pgids) => { const r = reapAll(pgids, { nonces, marks }); if (r.kept) throw new Error(r.kept); return r; };
  }
  const r = reap(join(run, "pgids"));
  return { termed: 0, killed: r.killed.length, left: [] };
}

/**
 * (bin/piayn.ts) The supervisor's launchd duties when this process is the agent's (launchdService), else undefined:
 * the agent's label, reapLeft over the home's run folder, the job's kickstart -k, service.log's cut.
 */
export async function launchdSupervision(o: { run: string; log: string; env?: Record<string, string | undefined>; probe?: Parameters<typeof launchdService>[0]; program?: string }) {
  const env = o.env ?? process.env;
  const job = await launchdService({ env, ...o.probe });
  if (!job) return undefined;
  return {
    unit: job.label,
    manager: "launchd" as const,
    reap: () => reapLeft(o.run),
    restart: async (): Promise<{ ok: true } | { ok: false; why: string }> => {
      const r = await ownLaunchctl({ verb: "kickstart", uid: job.uid, label: job.label, kill: true }, { env, ...(o.program ? { program: o.program } : {}) });
      return r.code === 0 ? { ok: true } : { ok: false, why: r.missing ? r.err : `launchctl exit ${r.code}${r.err.trim() ? `: ${r.err.trim().split("\n").at(-1)}` : ""}` };
    },
    rotate: () => rotateLog(o.log),
  };
}
