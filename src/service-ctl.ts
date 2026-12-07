// The systemctl and journalctl piayn runs (Stage 6.7a, D362): `piayn service ...` (src/service.ts: install, uninstall,
// start, stop, restart, status, logs) and the supervisor's restart of its own unit (Stage 6.7e, D363). Nothing else in
// piayn runs either (tests/service-ctl.test.ts lint).
// - argv: built here from a call object (systemctlArgs, journalctlArgs), never given: --user always (the user's own
//   manager, never the system's), a verb of a fixed list, a unit that is piayn.service or piayn-<name>.service
//   (SERVICE_UNIT_RE: the CLI's is serviceUnit's; the supervisor's its own cgroup's), the properties of a fixed list.
//   No value a user or an agent wrote is in it.
// - the program: /usr/bin/<name>, else /bin/<name> (where systemd puts them; merged /usr has both), not PATH's: the
//   supervisor's PATH is the unit's copy of the installing shell's, whose ~/.local/bin or ~/.bun/bin hold what any
//   program of the account (an agent's command) wrote, and the CLI wants the systemd it talks to. For the CLI,
//   PIAYN_SYSTEMCTL / PIAYN_JOURNALCTL (an absolute path) name another, as PIAYN_GH names gh: tests give the fake
//   (tests/fixtures/fake-systemctl through tests/helpers/systemctl.ts), and every test server and CLI run of the test
//   helpers has /nonexistent ones (tests/helpers/server.ts NO_SYSTEMCTL). (Stage 6.9k, D371) The supervisor's restart
//   (restartOwnUnit) never follows them: its environment is the unit's, which an Environment= of a drop-in (systemctl
//   --user edit) sets, and a variable there must not choose the program the server's side runs; its tests give the
//   folders to look in as an argument instead.
// - the environment: made (ctlEnv): PATH /usr/bin:/bin, the user manager's bus (XDG_RUNTIME_DIR,
//   DBUS_SESSION_BUS_ADDRESS: systemctl --user reaches the manager through them and nothing else — without both it
//   cannot, which is what a test's cleaned environment relies on), the account, the locale and the terminal.
// - cwd /, stdin none, a time limit (the job verbs wait for systemd's job), output captured (capped) or, for what the
//   user reads in their terminal (status, logs), inherited.
// (Stage 10.5i, D516) And launchctl, macOS's: `piayn service ...` there (src/service-launchd.ts) and the supervisor's
// kickstart of its own job. The same rules: argv built here (launchctlArgs: a verb of a fixed list, the domain
// gui/<uid>, a label of LAUNCHD_LABEL_RE, a plist path that is absolute and ends in .plist), the program /bin/launchctl
// (LAUNCHCTL: where macOS has it; never PATH's), PIAYN_LAUNCHCTL (absolute) for the CLI only (tests: the fake,
// tests/fixtures/fake-launchctl through tests/helpers/launchctl.ts; every test server and CLI run of the helpers has a
// /nonexistent one, NO_LAUNCHCTL), the supervisor's kickstart (kickstartOwnJob) never (D371's reason), ctlEnv.
// A leaf module: node:fs, node:path and src/service-cgroup.ts (its unit pattern) only.
import { statSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import { SERVICE_UNIT_RE } from "./service-cgroup.ts";

/** The unit `piayn service install` writes and every other `piayn service` command acts on. */
export const SERVICE_UNIT = "piayn.service";
/** A check's transient unit (scripts/service-check.sh): the only names PIAYN_SERVICE_UNIT takes. */
export const TEST_UNIT_RE = /^piayn-test-[A-Za-z0-9_.-]+\.service$/;
/** Where the programs are looked for, in this order. */
export const CTL_DIRS = ["/usr/bin", "/bin"] as const;
export type CtlProgram = "systemctl" | "journalctl";
/** The variable that names another program (an absolute path; tests: the fake). */
export const CTL_OVERRIDE: Record<CtlProgram, string> = { systemctl: "PIAYN_SYSTEMCTL", journalctl: "PIAYN_JOURNALCTL" };
/** (Stage 10.5i) macOS's launchctl: there, and nowhere else. */
export const LAUNCHCTL = "/bin/launchctl";
/** The CLI's variable that names another launchctl (an absolute path; tests: the fake). */
export const LAUNCHCTL_OVERRIDE = "PIAYN_LAUNCHCTL";
/** The launchd agent `piayn service install` writes on macOS, and the labels piayn's side ever acts on. */
export const LAUNCHD_LABEL = "local.piayn";
export const LAUNCHD_LABEL_RE = /^local\.piayn(-[A-Za-z0-9_.-]+)?$/;
/** The variables passed on from the caller's environment (PATH is always /usr/bin:/bin). */
export const CTL_ENV_PASS = ["HOME", "USER", "LOGNAME", "LANG", "LC_ALL", "LC_CTYPE", "LC_MESSAGES", "TZ", "TERM", "COLORTERM", "NO_COLOR", "SYSTEMD_COLORS", "XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"] as const;
/** A query's limit and a job's (start, stop, restart, enable --now ...: systemctl waits for systemd's job). */
export const CTL_QUERY_MS = 30_000;
export const CTL_JOB_MS = 150_000;
/** The most of each output kept (a status or 30 journal lines are far less). */
export const CTL_OUTPUT_MAX = 1 << 20;
/**
 * The properties `show` may ask for. It prints Name=value lines in systemd's own order, not the order asked (Stage 6.7h:
 * no --value, read with showValues).
 */
export const SHOW_PROPS = ["FragmentPath", "LoadState", "ActiveState", "SubState", "MainPID", "NRestarts", "UnitFileState", "NeedDaemonReload", "Result", "ExecMainStatus"] as const;
export type ShowProp = (typeof SHOW_PROPS)[number];

/** `systemctl show -p ...`'s Name=value lines (the value is everything after the first =). */
export function showValues(out: string): Partial<Record<ShowProp, string>> {
  const o: Partial<Record<ShowProp, string>> = {};
  for (const l of out.split("\n")) { const i = l.indexOf("="); if (i > 0 && (SHOW_PROPS as readonly string[]).includes(l.slice(0, i))) o[l.slice(0, i) as ShowProp] = l.slice(i + 1); }
  return o;
}

export class CtlError extends Error {}

const CONTROL = /[\x00-\x1f\x7f]/;

/** The unit the CLI acts on: piayn.service, or (scripts/service-check.sh) PIAYN_SERVICE_UNIT's piayn-test-<name>.service. */
export function serviceUnit(env: Record<string, string | undefined>): string {
  const v = env.PIAYN_SERVICE_UNIT;
  if (v === undefined || v === "") return SERVICE_UNIT;
  if (!TEST_UNIT_RE.test(v)) throw new CtlError(`PIAYN_SERVICE_UNIT takes a check's transient unit, piayn-test-<name>.service, only (got ${JSON.stringify(v.slice(0, 60))})`);
  return v;
}

function unitOf(u: string): string {
  if (!SERVICE_UNIT_RE.test(u)) throw new CtlError(`not a piayn unit: ${JSON.stringify(u.slice(0, 60))}`);
  return u;
}

export type SystemctlCall =
  | { verb: "daemon-reload" }
  | { verb: "enable" | "disable"; unit: string; now?: boolean }
  | { verb: "start" | "stop" | "reset-failed" | "is-active" | "is-enabled"; unit: string }
  | { verb: "restart"; unit: string; noBlock?: boolean }
  | { verb: "show"; unit: string; props: readonly ShowProp[] }
  | { verb: "status"; unit: string; lines?: number }
  /** (Stage 6.9k) the files systemd loaded the unit from, its file and drop-ins, as they are now ("# <path>" before each) */
  | { verb: "cat"; unit: string };

const lineCount = (n: number) => {
  if (!Number.isSafeInteger(n) || n < 0 || n > 100_000) throw new CtlError(`a line count from 0 to 100000 (got ${n})`);
  return String(n);
};

/** systemctl's argv for a call (`--user` first): the only shapes piayn runs. */
export function systemctlArgs(c: SystemctlCall): string[] {
  switch (c.verb) {
    case "daemon-reload": return ["--user", "daemon-reload"];
    case "enable": case "disable": return ["--user", c.verb, ...(c.now ? ["--now"] : []), unitOf(c.unit)];
    case "start": case "stop": case "reset-failed": case "is-active": case "is-enabled": return ["--user", c.verb, unitOf(c.unit)];
    case "restart": return ["--user", ...(c.noBlock ? ["--no-block"] : []), "restart", unitOf(c.unit)];
    case "show": {
      if (!c.props.length || c.props.some((p) => !(SHOW_PROPS as readonly string[]).includes(p))) throw new CtlError(`show takes ${SHOW_PROPS.join(", ")}`);
      return ["--user", "show", unitOf(c.unit), ...c.props.flatMap((p) => ["-p", p])];
    }
    case "status": return ["--user", "status", unitOf(c.unit), "--no-pager", ...(c.lines === undefined ? [] : ["-n", lineCount(c.lines)])];
    case "cat": return ["--user", "cat", unitOf(c.unit), "--no-pager"];
  }
  throw new CtlError(`systemctl ${String((c as any)?.verb).slice(0, 40)} is not one piayn runs`);
}

/**
 * (Stage 10.5i) A launchctl call: always in the user's GUI domain gui/<uid> (a LaunchAgent's: never system/), a label
 * of LAUNCHD_LABEL_RE. print without a label prints the domain (does it exist: a screen login).
 */
export type LaunchctlCall =
  | { verb: "print"; uid: number; label?: string }
  | { verb: "enable" | "disable" | "bootout"; uid: number; label: string }
  | { verb: "kickstart"; uid: number; label: string; kill?: boolean }
  | { verb: "bootstrap"; uid: number; plist: string };

function domainOf(uid: number): string {
  if (!Number.isSafeInteger(uid) || uid < 0) throw new CtlError(`not a uid: ${uid}`);
  return `gui/${uid}`;
}
function labelOf(l: string): string {
  if (!LAUNCHD_LABEL_RE.test(l)) throw new CtlError(`not a piayn label: ${JSON.stringify(String(l).slice(0, 60))}`);
  return l;
}

/** launchctl's argv for a call: the only shapes piayn runs. */
export function launchctlArgs(c: LaunchctlCall): string[] {
  switch (c.verb) {
    case "print": return ["print", c.label === undefined ? domainOf(c.uid) : `${domainOf(c.uid)}/${labelOf(c.label)}`];
    case "enable": case "disable": case "bootout": return [c.verb, `${domainOf(c.uid)}/${labelOf(c.label)}`];
    case "kickstart": return ["kickstart", ...(c.kill ? ["-k"] : []), `${domainOf(c.uid)}/${labelOf(c.label)}`];
    case "bootstrap": {
      if (!isAbsolute(c.plist) || CONTROL.test(c.plist) || !c.plist.endsWith(".plist")) throw new CtlError(`not a plist path: ${JSON.stringify(c.plist.slice(0, 80))}`);
      return ["bootstrap", domainOf(c.uid), c.plist];
    }
  }
  throw new CtlError(`launchctl ${String((c as any)?.verb).slice(0, 40)} is not one piayn runs`);
}

/** The launchctl the CLI runs: PIAYN_LAUNCHCTL (absolute) when set, else /bin/launchctl when there, else undefined. */
export function launchctlProgram(env: Record<string, string | undefined>): string | undefined {
  const named = env[LAUNCHCTL_OVERRIDE];
  if (named !== undefined && named !== "") {
    if (!isAbsolute(named) || CONTROL.test(named)) throw new CtlError(`${LAUNCHCTL_OVERRIDE} must be an absolute path`);
    return named;
  }
  return isFile(LAUNCHCTL) ? LAUNCHCTL : undefined;
}

export type JournalctlCall = { unit: string; lines: number; follow?: boolean };

/** journalctl's argv: the unit's lines of the user's journal, the last `lines`, then (follow) what comes. */
export function journalctlArgs(c: JournalctlCall): string[] {
  return ["--user", "-u", unitOf(c.unit), "--no-pager", "-n", lineCount(c.lines), ...(c.follow ? ["-f"] : [])];
}

const isFile = (f: string) => { try { return statSync(f).isFile(); } catch { return false; } };

/** The program in the first of `dirs` that has it, else undefined. */
const installed = (p: CtlProgram, dirs: readonly string[]) => dirs.map((d) => join(d, p)).find(isFile);

/** The program to run: PIAYN_SYSTEMCTL / PIAYN_JOURNALCTL (absolute) when set, else /usr/bin's or /bin's, else undefined. */
export function ctlProgram(p: CtlProgram, env: Record<string, string | undefined>): string | undefined {
  const named = env[CTL_OVERRIDE[p]];
  if (named !== undefined && named !== "") {
    if (!isAbsolute(named) || CONTROL.test(named)) throw new CtlError(`${CTL_OVERRIDE[p]} must be an absolute path`);
    return named;
  }
  return installed(p, CTL_DIRS);
}

/** The environment systemctl and journalctl get: PATH /usr/bin:/bin and CTL_ENV_PASS's that are set (no control character). */
export function ctlEnv(from: Record<string, string | undefined>): Record<string, string> {
  const env: Record<string, string> = { PATH: "/usr/bin:/bin" };
  for (const k of CTL_ENV_PASS) { const v = from[k]; if (typeof v === "string" && v !== "" && !CONTROL.test(v)) env[k] = v; }
  return env;
}

export type CtlResult = {
  /** The exit code (128 + the signal's number when a signal ended it; 127 when it could not run). */
  code: number;
  /** What it printed (empty when inherited), each at most CTL_OUTPUT_MAX. */
  out: string;
  err: string;
  /** It ran past its limit and was ended. */
  timedOut?: boolean;
  /** The program is not there (or could not be started). */
  missing?: boolean;
};

export type CtlOptions = {
  /** The caller's environment: CTL_OVERRIDE's variable and what ctlEnv passes on. */
  env: Record<string, string | undefined>;
  /** stdout and stderr straight to this process's (the user's terminal); nothing captured. */
  inherit?: boolean;
  /** Ended (SIGTERM, then SIGKILL 2 s later) after this long; 0: never (logs -f). Default CTL_QUERY_MS. */
  timeoutMs?: number;
};

const SIGNALS: Record<string, number> = { SIGHUP: 1, SIGINT: 2, SIGQUIT: 3, SIGKILL: 9, SIGTERM: 15 };

async function capped(s: ReadableStream<Uint8Array> | undefined): Promise<string> {
  if (!s) return "";
  const dec = new TextDecoder();
  let text = "";
  for await (const chunk of s) if (text.length < CTL_OUTPUT_MAX) text += dec.decode(chunk, { stream: true });
  return text.slice(0, CTL_OUTPUT_MAX);
}

async function run(p: CtlProgram, argv: string[], o: CtlOptions, dirs?: readonly string[]): Promise<CtlResult> {
  let file: string | undefined;
  try { file = dirs ? installed(p, dirs) : ctlProgram(p, o.env); } catch (e: any) { return { code: 127, out: "", err: e.message, missing: true }; }
  if (!file) return { code: 127, out: "", err: `${p} is not in ${(dirs ?? CTL_DIRS).join(" or ")}: is this a systemd system?`, missing: true };
  return runFile(file, argv, o);
}

async function runFile(file: string, argv: string[], o: CtlOptions): Promise<CtlResult> {
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    // (Stage 6.9k) what piayn reads has no colours, whatever SYSTEMD_COLORS the terminal's user set
    const env = o.inherit ? ctlEnv(o.env) : { ...ctlEnv(o.env), SYSTEMD_COLORS: "0" };
    proc = Bun.spawn([file, ...argv], { env, cwd: "/", stdin: "ignore", stdout: o.inherit ? "inherit" : "pipe", stderr: o.inherit ? "inherit" : "pipe" });
  } catch (e: any) {
    return { code: 127, out: "", err: `could not run ${file}: ${e?.code ?? e?.message ?? e}`, missing: true };
  }
  let timedOut = false;
  const ms = o.timeoutMs ?? CTL_QUERY_MS;
  let hard: ReturnType<typeof setTimeout> | undefined;
  const soft = ms > 0 ? setTimeout(() => {
    timedOut = true;
    try { proc.kill("SIGTERM"); } catch {}
    hard = setTimeout(() => { try { proc.kill("SIGKILL"); } catch {} }, 2000);
  }, ms) : undefined;
  const [out, err] = o.inherit ? ["", ""] : await Promise.all([capped(proc.stdout as ReadableStream<Uint8Array>), capped(proc.stderr as ReadableStream<Uint8Array>)]);
  const exit = await proc.exited;
  if (soft) clearTimeout(soft);
  if (hard) clearTimeout(hard);
  const code = proc.signalCode ? 128 + (SIGNALS[proc.signalCode] ?? 1) : exit;
  return { code, out, err, ...(timedOut ? { timedOut } : {}) };
}

/** Runs systemctl with the call's argv (systemctlArgs). Never throws for what systemctl does: see the result. */
export function runSystemctl(c: SystemctlCall, o: CtlOptions): Promise<CtlResult> {
  return run("systemctl", systemctlArgs(c), o);
}

/**
 * (Stage 6.7e, D363) The supervisor's restart of its own unit (`systemctl --user --no-block restart <unit>`), the one
 * systemctl the server's side runs. (Stage 6.9k, D371) The program is /usr/bin's or /bin's (`dirs`: a test's folders),
 * never PIAYN_SYSTEMCTL's: see the head of this file.
 */
export async function restartOwnUnit(unit: string, o: { env: Record<string, string | undefined>; dirs?: readonly string[] }): Promise<{ ok: true } | { ok: false; why: string }> {
  const r = await run("systemctl", systemctlArgs({ verb: "restart", unit, noBlock: true }), { env: o.env }, o.dirs ?? CTL_DIRS);
  return r.code === 0 ? { ok: true } : { ok: false, why: r.missing ? r.err : `systemctl exit ${r.code}${r.err.trim() ? `: ${r.err.trim().split("\n").at(-1)}` : ""}` };
}

/** (Stage 10.5i) Runs launchctl (launchctlProgram: the CLI's) with the call's argv (launchctlArgs). */
export async function runLaunchctl(c: LaunchctlCall, o: CtlOptions): Promise<CtlResult> {
  let file: string | undefined, argv: string[];
  try { argv = launchctlArgs(c); file = launchctlProgram(o.env); } catch (e: any) { return { code: 127, out: "", err: e.message, missing: true }; }
  if (!file) return { code: 127, out: "", err: `launchctl is not at ${LAUNCHCTL}: is this macOS?`, missing: true };
  return runFile(file, argv, o);
}

/**
 * (Stage 10.5i, D516) The supervisor's launchctl (src/service-launchd.ts launchdSupervision): `print` of its own job (is
 * it launchd's main process?) and `kickstart -k` of it (a restart from the app: the whole job, this supervisor too —
 * D363's on macOS). /bin/launchctl (`program`: a test's), never PIAYN_LAUNCHCTL's (D371's reason: the job's
 * environment must not choose what the server's side runs).
 */
export async function ownLaunchctl(c: Extract<LaunchctlCall, { verb: "print" | "kickstart" }>, o: { env: Record<string, string | undefined>; program?: string }): Promise<CtlResult> {
  let argv: string[];
  try { argv = launchctlArgs(c); } catch (e: any) { return { code: 127, out: "", err: e.message, missing: true }; }
  const file = o.program ?? LAUNCHCTL;
  if (!isFile(file)) return { code: 127, out: "", err: `launchctl is not at ${file}`, missing: true };
  return runFile(file, argv, { env: o.env });
}

/** Runs journalctl with the call's argv (journalctlArgs). */
export function runJournalctl(c: JournalctlCall, o: CtlOptions): Promise<CtlResult> {
  return run("journalctl", journalctlArgs(c), o);
}
