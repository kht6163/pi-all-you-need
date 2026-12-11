/**
 * The npx skills CLI's runner (Stage 11.1d, D562; design 11.1a §4): the pinned npm `skills` CLI (src/skills/cli-pin.ts)
 * run by the server's bun — [process.execPath, --no-env-file, --no-install, <node_modules/skills/bin/cli.mjs>, …argv],
 * never npx, bunx, node or npm (tests/skills-npx.test.ts lint) — in a HOME of its own so `-g -a pi` installs land in
 * $PIAYN_HOME/skills and nowhere else:
 * - npx-home = $PIAYN_HOME/data/skills/npx-home (700), its .agents (700) real folders, .agents/skills an absolute link to
 *   $PIAYN_HOME/skills; checked before every run (prepareNpxHome): a link elsewhere is made again, a folder in its place
 *   goes to data/skills/backup/, npx-home, .agents or the CLI's lock (.agents/.skill-lock.json, written through
 *   realpath by the CLI) being a link is refused (skills_npx_home_refused). (Stage 11.1j, SR16 F6) npx-home/.pi/agent
 *   (700, real folders, left empty): the CLI detects pi there (skills 1.10.1 agents.pi.detectInstalled), so a run
 *   without -a (update) targets pi and the universal agents — all of them .agents/skills — not every agent's folder.
 * - argv: six shapes only (npxArgs): `add <src> -l` (preview), `add <src> -g -a pi -y --copy --bypass-audit --json -s
 *   <name>…`, `list -g --json`, `check -g [<name>…]`, `update -g -y --bypass-audit <name>`, `remove -g -a pi -y -s <name>`. The
 *   source is src/skills/npx-source.ts's (checked again here); names are skill names (no leading -: never a flag), 1-50,
 *   given last (`-s` is a list option: it takes the positionals after it); update and remove only of a name the CLI's
 *   lock holds (skill_not_npx). No --full-depth (user decision 2, 2026-12-10: the CLI's default — skills from vercel,
 *   vercel-labs, heygen-com and remotion-dev repositories without a ref come from skills.sh's download, accepted).
 * - its environment made from nothing (npxEnv): HOME npx-home, PATH one folder data/skills/bin holding one link `git`
 *   (to the git found on the server's PATH's absolute entries, each run: no gh, ssh, ntn or node — the CLI's gh and ssh
 *   retries and notion sources fail), TMPDIR data/skills/tmp/<nonce> (gone after the run), C locale, no colour,
 *   telemetry and audit off (DISABLE_TELEMETRY, DO_NOT_TRACK), no compile or transpiler cache, git's global and system
 *   config off, no prompt, GIT_SSH_COMMAND=false, GIT_CONFIG_COUNT: submodule.active=:(exclude)* (no submodule is
 *   fetched) and an empty credential.helper, the server's marker PIAYN_RUN (src/lifeline.ts ends what carries it). No
 *   token (GITHUB_TOKEN, GH_TOKEN), GH_HOST, XDG_*, *_HOME, CI, SSH_AUTH_SOCK, proxy or NODE_OPTIONS.
 * - limits (runNpx): its own process group (detached), killed whole at the time limit (add 5 min, check and update
 *   3 min, the rest 60 s) and after it ends (what it left); output kept to 1 MiB (more: the group killed,
 *   outputCapped); every second TMPDIR's and the picked skills' folders' size (over 200 MiB: the group killed,
 *   tooLarge). What it wrote outside its picks — a new name in $PIAYN_HOME/skills, in data/skills or (Stage 11.1j) at
 *   npx-home's top, the link changed —
 *   comes back as `strays` (nothing removed). One run at a time is the caller's (src/skills/job.ts, Stage 11.1d c2).
 * The output is read after cleanText (ANSI and control characters gone): parseJsonOutput (add --json, list --json),
 * parsePreview (add -l's "Available Skills"), parseCheck (check's "↑ <name> has an update" lines).
 */
import { randomBytes } from "node:crypto";
import { chmodSync, lstatSync, mkdirSync, readdirSync, readlinkSync, renameSync, rmSync, statSync, symlinkSync, unlinkSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { NO_ENV_FILE } from "../bun-env.ts";
import { clipMasked, errLine, maskAll } from "../mask.ts";
import { groupAlive } from "../platform/proc.ts";
import { absolutePathEntries } from "../search-path.ts";
import { CLI_ERRORS, findSkillsCli } from "./cli-pin.ts";
import { readNpxLock } from "./npx-lock.ts";
import { NpxError, parseNpxSource, type NpxSource } from "./npx-source.ts";
import { refuse } from "../refusal.ts";

export { NpxError } from "./npx-source.ts";

export type NpxPaths = {
  home: string; skills: string; base: string; npxHome: string; agents: string; link: string; lock: string;
  bin: string; tmp: string; run: string; backup: string;
};
export function npxPaths(home: string): NpxPaths {
  const piaynHome = resolve(home);
  const base = join(piaynHome, "data", "skills"), npxHome = join(base, "npx-home"), agents = join(npxHome, ".agents");
  return {
    home: piaynHome, skills: join(piaynHome, "skills"), base, npxHome, agents, link: join(agents, "skills"), lock: join(agents, ".skill-lock.json"),
    bin: join(base, "bin"), tmp: join(base, "tmp"), run: join(base, "run"), backup: join(base, "backup"),
  };
}
/** data/skills entries the runner itself keeps (not strays). */
const OWN = new Set(["npx-home", "bin", "tmp", "run", "backup"]);
/** npx-home's own top entries (Stage 11.1j: any other one made by a run is a stray). */
const OWN_HOME = new Set([".agents", ".pi"]);

const refused = (what: string) => refuse(NpxError, "skills_npx_home_refused", `the npx skills home is not as piayn made it (${what} is a link or not a folder)`, { status: 409, params: { what } });

/** A real folder (made 700 when missing); a link or a file there: refused. */
function realDir(path: string, what: string): void {
  let st;
  try { st = lstatSync(path); } catch (e: any) {
    if (e?.code !== "ENOENT") throw e;
    mkdirSync(path, { mode: 0o700 });
    st = lstatSync(path);
  }
  if (st.isSymbolicLink() || !st.isDirectory()) throw refused(what);
  if ((st.mode & 0o777) !== 0o700) chmodSync(path, 0o700);
}

/**
 * npx-home as the runner needs it, checked and mended before every run: $PIAYN_HOME/skills there, npx-home and .agents
 * real folders (700), .agents/skills the absolute link to $PIAYN_HOME/skills (a link elsewhere: made again, `mended:
 * "link"`; a folder or file there: moved to data/skills/backup/<stamp>, `mended: "folder"`), the CLI's lock a file if
 * it is there. A link for npx-home, .agents or the lock: NpxError 409 skills_npx_home_refused {what}.
 */
export function prepareNpxHome(p: NpxPaths): { mended?: "link" | "folder" } {
  mkdirSync(p.skills, { recursive: true });
  mkdirSync(join(p.home, "data"), { recursive: true, mode: 0o700 });
  realDir(p.base, "data/skills");
  realDir(p.npxHome, "npx-home");
  realDir(p.agents, ".agents");
  realDir(join(p.npxHome, ".pi"), ".pi");
  realDir(join(p.npxHome, ".pi", "agent"), ".pi/agent");
  try {
    const st = lstatSync(p.lock);
    if (!st.isFile()) throw refused(".agents/.skill-lock.json");
  } catch (e: any) { if (e instanceof NpxError || e?.code !== "ENOENT") throw e; }
  let st;
  try { st = lstatSync(p.link); } catch (e: any) {
    if (e?.code !== "ENOENT") throw e;
    symlinkSync(p.skills, p.link);
    return {};
  }
  if (st.isSymbolicLink()) {
    if (readlinkSync(p.link) === p.skills) return {};
    unlinkSync(p.link);
    symlinkSync(p.skills, p.link);
    return { mended: "link" };
  }
  realDir(p.backup, "data/skills/backup");
  renameSync(p.link, join(p.backup, `${Date.now()}-${randomBytes(4).toString("hex")}-agents-skills`));
  symlinkSync(p.skills, p.link);
  return { mended: "folder" };
}

/** The real git on PATH's absolute entries (an executable file), or undefined. */
export function findGit(path: string | undefined): string | undefined {
  for (const d of absolutePathEntries(path)) {
    const f = join(d, "git");
    try {
      const st = statSync(f);
      if (st.isFile() && (st.mode & 0o111) !== 0) return realpathSync(f);
    } catch {}
  }
  return undefined;
}

/** data/skills/bin: one entry, `git`, a link to `git` (anything else there removed). */
function prepareBin(p: NpxPaths, git: string): void {
  realDir(p.bin, "data/skills/bin");
  for (const e of readdirSync(p.bin)) if (e !== "git") rmSync(join(p.bin, e), { recursive: true, force: true });
  const link = join(p.bin, "git");
  try {
    const st = lstatSync(link);
    if (st.isSymbolicLink() && readlinkSync(link) === git) return;
    rmSync(link, { recursive: true, force: true });
  } catch {}
  symlinkSync(git, link);
}

/** The whole environment of a run (nothing of the server's). */
export function npxEnv(p: NpxPaths, o: { tmp: string; runNonce: string }): Record<string, string> {
  return {
    HOME: p.npxHome,
    PATH: p.bin,
    TMPDIR: o.tmp,
    LANG: "C",
    LC_ALL: "C",
    NO_COLOR: "1",
    DISABLE_TELEMETRY: "1",
    DO_NOT_TRACK: "1",
    NODE_DISABLE_COMPILE_CACHE: "1",
    BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
    SKILLS_CLONE_TIMEOUT_MS: "120000",
    SKILLS_CLONE_CONCURRENCY: "1",
    GIT_CONFIG_NOSYSTEM: "1",
    GIT_CONFIG_GLOBAL: "/dev/null",
    GIT_TERMINAL_PROMPT: "0",
    GIT_SSH_COMMAND: "false",
    GIT_CONFIG_COUNT: "2",
    GIT_CONFIG_KEY_0: "submodule.active",
    GIT_CONFIG_VALUE_0: ":(exclude)*",
    GIT_CONFIG_KEY_1: "credential.helper",
    GIT_CONFIG_VALUE_1: "",
    PIAYN_RUN: o.runNonce,
  };
}

export type NpxCommand =
  | { op: "preview"; source: NpxSource }
  | { op: "add"; source: NpxSource; names: string[] }
  | { op: "list" }
  /** (Stage 11.1j, SR16 F5) names: only those (the lock's others hold a source piayn does not take) */
  | { op: "check"; names?: string[] }
  | { op: "update"; name: string }
  | { op: "remove"; name: string };

const NAME_RE = /^[A-Za-z0-9_][\w.-]{0,63}$/;
export const NPX_NAMES_MAX = 50;
const badName = () => refuse(NpxError, "skill_name_refused", "a skill name is required: letters, digits, _ . - (not first), at most 64", { status: 400 });
const checkName = (n: unknown): string => { if (typeof n !== "string" || !NAME_RE.test(n)) throw badName(); return n; };
/** The source again (it may come from a stored preview): the parser's own output only. */
function checkSource(s: NpxSource | undefined): string {
  const arg = s?.arg;
  if (typeof arg !== "string" || parseNpxSource(arg).arg !== arg) throw refuse(NpxError, "skill_source_refused", "this skill source is not taken (shape)", { status: 400, params: { reason: "shape" } });
  return arg;
}

/** The CLI's argv (after cli.mjs) for a command: the six shapes; anything else refused. */
export function npxArgs(cmd: NpxCommand): string[] {
  switch (cmd?.op) {
    case "preview": return ["add", checkSource(cmd.source), "-l"];
    case "add": {
      const src = checkSource(cmd.source);
      const names = Array.isArray(cmd.names) ? cmd.names.map(checkName) : [];
      if (names.length < 1 || names.length > NPX_NAMES_MAX || new Set(names).size !== names.length) throw badName();
      return ["add", src, "-g", "-a", "pi", "-y", "--copy", "--bypass-audit", "--json", "-s", ...names];
    }
    case "list": return ["list", "-g", "--json"];
    case "check": {
      const names = cmd.names === undefined ? [] : Array.isArray(cmd.names) ? cmd.names.map(checkName) : [checkName(undefined)];
      if (cmd.names !== undefined && (names.length < 1 || names.length > 1000)) throw badName();
      return ["check", "-g", ...names];
    }
    case "update": return ["update", "-g", "-y", "--bypass-audit", checkName(cmd.name)];
    case "remove": return ["remove", "-g", "-a", "pi", "-y", "-s", checkName(cmd.name)];
  }
  throw refuse(NpxError, "skill_npx_op", "not an npx skills command piayn runs", { status: 400 });
}

export type NpxLimits = { ms: number; outMax: number; sizeMax: number; every: number };
export const NPX_OUTPUT_MAX = 1 << 20;
export const NPX_SIZE_MAX = 200 << 20;
export const NPX_TAIL = 4096;
const OP_MS: Record<NpxCommand["op"], number> = { add: 300_000, update: 180_000, check: 180_000, list: 60_000, remove: 60_000, preview: 60_000 };
const PIPE_GRACE_MS = 1000;

export type NpxRun = {
  code: number; out: string; ms: number;
  /** The last NPX_TAIL characters of the output, masked: what a person may see. */
  tail: string;
  timedOut?: true; outputCapped?: true; tooLarge?: true;
  /** What the run wrote outside its picks, relative to $PIAYN_HOME (never removed). */
  strays: string[];
};
export type RunNpxOptions = {
  piaynHome: string;
  /** The server's marker (PIAYN_RUN). */
  runNonce: string;
  /** The server's environment: PATH (git is looked for there), PIAYN_STUB and PIAYN_SKILLS_CLI (tests). Nothing of it reaches the CLI. */
  env: Readonly<Record<string, string | undefined>>;
  limits?: Partial<NpxLimits>;
  /** Where node_modules/skills is looked for (tests). */
  root?: string;
};

/** Total size of the files under path (links not followed), counting stops past cap. */
function sizeOf(path: string, cap: number): number {
  let total = 0;
  const stack = [path];
  while (stack.length && total <= cap) {
    const d = stack.pop()!;
    let st;
    try { st = lstatSync(d); } catch { continue; }
    if (st.isDirectory()) { try { for (const e of readdirSync(d)) stack.push(join(d, e)); } catch {} }
    else total += st.size;
  }
  return total;
}
const entries = (d: string): Set<string> => { try { return new Set(readdirSync(d)); } catch { return new Set(); } };

/** Text without ANSI sequences and control characters (newline and tab kept; CR LF and a lone CR read as newline). */
export function cleanText(s: string): string {
  return s
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)?/g, "")
    .replace(/\x1b\[[0-?]*[ -/]*[@-~]/g, "")
    .replace(/\x1b[@-Z\\-_]/g, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, "");
}

/** The JSON array an `add --json` or `list -g --json` printed last (from the last line that starts with [): objects with a string name, or undefined. */
export function parseJsonOutput(out: string): Record<string, unknown>[] | undefined {
  if (out.length > NPX_OUTPUT_MAX) return undefined;
  const lines = out.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i]!.startsWith("[")) continue;
    let v: unknown;
    try { v = JSON.parse(lines.slice(i).join("\n")); } catch { continue; }
    if (Array.isArray(v) && v.every((x) => x && typeof x === "object" && !Array.isArray(x) && typeof (x as any).name === "string")) return v as Record<string, unknown>[];
    return undefined;
  }
  return undefined;
}

/** `add -l`'s list under "Available Skills" (clack's guide "│  " or "|  ", a name at two spaces, its description at four): skill names only; no such heading: undefined. */
export function parsePreview(out: string): { name: string; description: string }[] | undefined {
  const lines = out.split("\n");
  const at = lines.findIndex((l) => /Available Skills\s*$/.test(l));
  if (at < 0) return undefined;
  const found: { name: string; description: string }[] = [];
  let cur: { name: string; description: string } | undefined;
  for (const raw of lines.slice(at + 1)) {
    if (/^[└]/.test(raw)) break;
    const l = raw.replace(/^[│|](?: {2}|$)/, "");
    const name = l.match(/^ {2}(\S.*)$/);
    if (name) {
      cur = NAME_RE.test(name[1]!.trim()) ? { name: name[1]!.trim(), description: "" } : undefined;
      if (cur) found.push(cur);
      continue;
    }
    const desc = l.match(/^ {4}(\S.*)$/);
    if (desc && cur && cur.description === "") cur.description = desc[1]!.trim().slice(0, 1024);
  }
  return found;
}

/** `check -g`'s names with an update ("↑ <name> has an update" lines; skill names only). */
export function parseCheck(out: string): string[] {
  const names: string[] = [];
  for (const l of out.split("\n")) {
    const m = l.match(/^↑ (\S+) has an update$/);
    if (m && NAME_RE.test(m[1]!)) names.push(m[1]!);
  }
  return names;
}

/**
 * Runs one CLI command (see the head of this file). Before it runs: the argv checked, the CLI found and its files
 * checked (skills_cli_missing, skills_cli_changed: 409), git found (skills_no_git: 409), npx-home checked and mended,
 * update and remove only of a name in the CLI's lock (skill_not_npx: 404; an unreadable lock skills_npx_lock: 409). The
 * run's own result (exit code, output, limits, strays) is the caller's to judge.
 */
export async function runNpx(cmd: NpxCommand, o: RunNpxOptions): Promise<NpxRun> {
  const args = npxArgs(cmd);
  const cli = findSkillsCli(o.env, o.root);
  if (!cli.ok) throw refuse(NpxError, cli.code, CLI_ERRORS[cli.code], { status: 409, params: { detail: cli.detail } });
  const git = findGit(o.env.PATH);
  if (!git) throw refuse(NpxError, "skills_no_git", "git is needed to add skills with npx skills", { status: 409 });
  const p = npxPaths(o.piaynHome);
  prepareNpxHome(p);
  prepareBin(p, git);
  const picks = cmd.op === "add" ? cmd.names : cmd.op === "update" || cmd.op === "remove" ? [cmd.name] : [];
  if (cmd.op === "update" || cmd.op === "remove") {
    const lock = readNpxLock(p.npxHome);
    if (!lock.ok) throw refuse(NpxError, "skills_npx_lock", "the npx skills CLI's lock cannot be read", { status: 409, params: { why: lock.why } });
    if (!Object.hasOwn(lock.lock.skills, cmd.name)) throw refuse(NpxError, "skill_not_npx", "no skill of that name was added with npx skills", { status: 404 });
  }
  const lim: NpxLimits = { ms: OP_MS[cmd.op], outMax: NPX_OUTPUT_MAX, sizeMax: NPX_SIZE_MAX, every: 1000, ...o.limits };
  rmSync(p.run, { recursive: true, force: true });
  mkdirSync(p.run, { mode: 0o700 });
  realDir(p.tmp, "data/skills/tmp");
  const tmp = join(p.tmp, randomBytes(8).toString("hex"));
  mkdirSync(tmp, { mode: 0o700 });
  const skillsBefore = entries(p.skills), baseBefore = entries(p.base), homeBefore = entries(p.npxHome);

  const t0 = Date.now();
  let proc: ReturnType<typeof Bun.spawn>;
  try {
    proc = Bun.spawn([process.execPath, NO_ENV_FILE, "--no-install", cli.cli, ...args], { cwd: p.run, env: npxEnv(p, { tmp, runNonce: o.runNonce }), stdin: "ignore", stdout: "pipe", stderr: "pipe", detached: true });
  } catch (e) {
    rmSync(tmp, { recursive: true, force: true });
    throw refuse(NpxError, "skill_cli_failed", "the npx skills CLI did not start", { status: 500, params: { detail: errLine(e) } });
  }
  const pid = proc.pid;
  const killGroup = (sig: NodeJS.Signals) => { try { process.kill(-pid, sig); } catch {} try { proc.kill(sig); } catch {} };
  const r: { timedOut?: true; outputCapped?: true; tooLarge?: true } = {};
  const chunks: Buffer[] = [];
  let size = 0;
  const exited = proc.exited.then(() => {});
  const cut = exited.then(() => Bun.sleep(PIPE_GRACE_MS)).then(() => "cut" as const);
  const pump = async (s: ReadableStream<Uint8Array>) => {
    const reader = s.getReader();
    try {
      for (;;) {
        const got = await Promise.race([reader.read(), cut]);
        if (got === "cut") { await reader.cancel().catch(() => {}); break; }
        if (got.done) break;
        const room = lim.outMax - size;
        if (room > 0) chunks.push(Buffer.from(got.value.subarray(0, room)));
        size += got.value.length;
        if (size > lim.outMax && !r.outputCapped) { r.outputCapped = true; killGroup("SIGKILL"); }
      }
    } catch {}
  };
  let hard: ReturnType<typeof setTimeout> | undefined;
  const soft = setTimeout(() => { r.timedOut = true; killGroup("SIGTERM"); hard = setTimeout(() => killGroup("SIGKILL"), 1000); }, lim.ms);
  const watched = [tmp, ...picks.map((n) => join(p.skills, n))];
  const watch = setInterval(() => {
    let total = 0;
    for (const w of watched) total += sizeOf(w, lim.sizeMax - total);
    if (total > lim.sizeMax && !r.tooLarge) { r.tooLarge = true; killGroup("SIGKILL"); }
  }, lim.every);
  const pumps = Promise.all([pump(proc.stdout as ReadableStream<Uint8Array>), pump(proc.stderr as ReadableStream<Uint8Array>)]);
  await exited;
  clearTimeout(soft);
  if (hard) clearTimeout(hard);
  clearInterval(watch);
  // what it left in its group (the group id stays this one's while a member holds it)
  if (groupAlive(pid)) { try { process.kill(-pid, "SIGKILL"); } catch {} }
  await pumps;
  rmSync(tmp, { recursive: true, force: true });

  const strays: string[] = [];
  for (const e of entries(p.skills)) if (!skillsBefore.has(e) && !picks.includes(e)) strays.push(`skills/${e}`);
  for (const e of entries(p.base)) if (!baseBefore.has(e) && !OWN.has(e)) strays.push(`data/skills/${e}`);
  for (const e of entries(p.npxHome)) if (!homeBefore.has(e) && !OWN_HOME.has(e)) strays.push(`data/skills/npx-home/${e}`);
  try { if (readlinkSync(p.link) !== p.skills) strays.push("data/skills/npx-home/.agents/skills"); } catch { strays.push("data/skills/npx-home/.agents/skills"); }
  const out = cleanText(Buffer.concat(chunks).toString("utf8"));
  return { code: proc.exitCode ?? 128, out, ms: Date.now() - t0, tail: clipMasked(maskAll(out), NPX_TAIL, { end: true }), ...r, strays };
}
