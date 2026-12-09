// The smoke's shared part (Stage 10.5d, D517): the work folder, servers (each step starts its own and the runner ends
// every one between steps: a step that fails never leaves the next one a server holding the home), HTTP, the stub
// model's tool calls, marker processes and ps. The steps are scripts/mac-smoke.d/NN-<name>.ts; the runner is
// scripts/mac-smoke.ts (run by scripts/mac-smoke.sh, which sets the environment).
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(import.meta.dir, "..", "..");
export const W = process.env.MAC_SMOKE_WORK ?? "";
if (!W || !existsSync(W)) { console.error("mac-smoke: run it with scripts/mac-smoke.sh (MAC_SMOKE_WORK is not a folder)"); process.exit(2); }
/** The home most steps use (60 characters on the Mac over ssh: too long for SSH's ControlPath, step 14 has short ones). */
export const H = join(W, "home");
export const LOGS = join(W, "logs");
export const DARWIN = process.platform === "darwin";
/** This run's tag: every marker process's arguments carry "60NN.<tag>" or "60NN-<tag>" (two runs never count each other's). */
export const TAG = String(10000 + Math.floor(Math.random() * 89999));
export const MARK = new RegExp(`\\b60[12]\\d[.-]${TAG}\\b`);
export const BUN = process.execPath;
export const PIAYN = join(ROOT, "bin", "piayn.ts");
export const FIX = join(ROOT, "tests", "fixtures");
export const GIT_ID = ["-c", "user.name=mac-smoke", "-c", "user.email=mac-smoke@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"];
mkdirSync(LOGS, { recursive: true });

export type Step = {
  n: number;
  name: string;
  limitMs: number;
  /** Why it does not run here (e.g. "macOS only"), or nothing. */
  skip?: () => string | undefined;
  run: () => Promise<string | void>;
};

// ---- small helpers ------------------------------------------------------------------------------------------------
export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
export const note = (what: string, v: unknown) => appendFileSync(join(LOGS, "steps.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), what, v })}\n`);
export class Fail extends Error {}
/** A step that cannot run here after all (no Chrome, no sshd): the runner prints skip with the reason. */
export class Skip extends Error {}
export const must = (ok: unknown, why: string) => { if (!ok) throw new Fail(why); };
export async function until<T>(what: string, probe: () => T | Promise<T>, ms: number, step = 50): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  for (;;) {
    const last = await probe();
    if (last) return last as NonNullable<T>;
    if (Date.now() > end) throw new Fail(`${what}: not within ${ms} ms`);
    await sleep(step);
  }
}
export function run(argv: string[], o: { cwd?: string; ms?: number; env?: Record<string, string | undefined> } = {}) {
  const r = spawnSync(argv[0]!, argv.slice(1), { cwd: o.cwd, encoding: "utf8", timeout: o.ms ?? 30_000, env: o.env ? { ...process.env, ...o.env } as NodeJS.ProcessEnv : process.env });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
export const git = (cwd: string, ...a: string[]) => { const r = run(["git", ...GIT_ID, ...a], { cwd }); must(r.code === 0, `git ${a[0]}: ${r.out.slice(-300)}`); return r.out; };
/** A shell wrapper in <work>/bin that runs a bun fixture with this bun (a fixture's own #! names /usr/local/bin/bun). */
export function bunWrapper(name: string, fixture: string): string {
  const d = join(W, "bin");
  mkdirSync(d, { recursive: true });
  const p = join(d, name);
  writeFileSync(p, `#!/bin/sh\nexec '${BUN}' '${fixture}' "$@"\n`, { mode: 0o755 });
  return p;
}

// ---- ps -----------------------------------------------------------------------------------------------------------
export type Proc = { pid: number; ppid: number; args: string };
/** `ps -A -o pid=,ppid=,args=` (C locale). */
export function procs(): Proc[] {
  const r = spawnSync("ps", ["-A", "-ww", "-o", "pid=,ppid=,args="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: 10_000 });
  if (r.status !== 0) throw new Fail(`ps: exit ${r.status}`);
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), args: m[3]! }));
}
/** The processes below `pid` (not itself). */
export function below(pid: number, table = procs()): Proc[] {
  const kids = new Map<number, Proc[]>();
  for (const p of table) kids.set(p.ppid, [...(kids.get(p.ppid) ?? []), p]);
  const out: Proc[] = [];
  const walk = (q: number, depth: number) => { if (depth > 50) return; for (const k of kids.get(q) ?? []) { out.push(k); walk(k.pid, depth + 1); } };
  walk(pid, 0);
  return out;
}
export const markers = () => procs().filter((p) => MARK.test(p.args));
/** This process and its ancestors (the shell script, the caller's wrapper or ssh shell): their arguments name the work folder too. */
export function ancestors(): Set<number> {
  const up = new Map(procs().map((p) => [p.pid, p.ppid]));
  const mine = new Set<number>();
  for (let p = process.pid; p > 1 && !mine.has(p); p = up.get(p) ?? 0) mine.add(p);
  return mine;
}
export const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };
export const killPids = (pids: number[]) => { for (const p of pids) try { process.kill(p, "SIGKILL"); } catch {} };
/** Ends the markers left (by pid); how many there were. */
export function endMarkers(): number { const m = markers(); killPids(m.map((p) => p.pid)); return m.length; }
/** Polls `ms` until `pids` are all gone; those left (then ended). */
export async function goneWithin(pids: number[], ms: number): Promise<number[]> {
  const end = Date.now() + ms;
  for (;;) {
    const left = pids.filter(alive);
    if (!left.length) return [];
    if (Date.now() > end) { killPids(left); return left; }
    await sleep(25);
  }
}

// ---- servers ------------------------------------------------------------------------------------------------------
export type Server = { p: ChildProcess; pid: number; port: number; base: string; home: string; out: () => string };
let servers = 0;
export const live = new Set<Server>();
export const freePort = () => 20000 + Math.floor(Math.random() * 20000);

/** `piayn serve` on a random port (again on exit 4, port taken); resolves at "piayn listening" or rejects with the output. */
export async function serve(o: { home?: string; env?: Record<string, string | undefined>; ms?: number; expectFail?: boolean } = {}): Promise<Server> {
  const home = o.home ?? H;
  for (let attempt = 1; ; attempt++) {
    const port = freePort();
    const n = ++servers;
    const file = join(LOGS, `server-${n}.log`);
    const env = { ...process.env, ...(o.env ?? {}) } as NodeJS.ProcessEnv;
    for (const [k, v] of Object.entries(o.env ?? {})) if (v === undefined) delete env[k];
    delete env.MAC_SMOKE_REAL_HOME; // (the account's own home: step 19's listing only)
    // (Stage 10.9l, D547: serve is supervised by default) the server is this process: its pid is the one the steps signal
    const p = spawn(BUN, [PIAYN, "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port), "--code-mode", "off", "--no-supervise"], { stdio: ["ignore", "pipe", "pipe"], env });
    let out = "";
    const take = (b: Buffer) => { const t = b.toString("utf8"); out += t; appendFileSync(file, t); };
    p.stdout!.on("data", take);
    p.stderr!.on("data", take);
    let code: number | null | undefined;
    p.on("exit", (c, sig) => { code = c ?? (sig ? 128 : null); });
    const s: Server = { p, pid: p.pid!, port, base: `http://127.0.0.1:${port}`, home, out: () => out };
    live.add(s);
    const end = Date.now() + (o.ms ?? 90_000);
    while (!out.includes("piayn listening") && code === undefined && Date.now() < end) await sleep(50);
    if (out.includes("piayn listening")) { srv = s; return s; }
    if (code === undefined) { p.kill("SIGKILL"); await exited(s, 5000); }
    live.delete(s);
    if (code === 4 && attempt < 5 && !o.expectFail) continue;
    const e = new Fail(`serve exit ${code ?? "(none: timeout)"}: ${out.slice(-300).trim()}`) as Fail & { out?: string; code?: unknown };
    e.out = out; e.code = code;
    throw e;
  }
}
export async function exited(s: Server, ms: number): Promise<boolean> {
  if (s.p.exitCode !== null || s.p.signalCode !== null) return true;
  return await Promise.race([new Promise<boolean>((r) => s.p.once("exit", () => r(true))), sleep(ms).then(() => false)]);
}
export async function stop(s: Server, sig: NodeJS.Signals = "SIGTERM") {
  try { s.p.kill(sig); } catch {}
  if (!(await exited(s, 15_000))) { try { s.p.kill("SIGKILL"); } catch {} await exited(s, 5000); }
  live.delete(s);
  if (srv === s) srv = undefined;
}
/** Every server this run started, ended (SIGTERM, then SIGKILL), and the markers: the runner calls it before and after each step. */
export async function stopAll() {
  for (const s of [...live]) await stop(s, "SIGTERM");
  srv = undefined;
  endMarkers();
}

// ---- HTTP (to the last server started, or `at`) ----------------------------------------------------------------------
export let srv: Server | undefined;
export const use = (s: Server | undefined) => { srv = s; };
export async function call(method: string, path: string, body?: unknown, at: Server | undefined = srv): Promise<{ status: number; j: any; t: string }> {
  must(at, "no server");
  const headers: Record<string, string> = body === undefined ? {} : { origin: at!.base, "content-type": "application/json" };
  const r = await fetch(`${at!.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j: any = {};
  try { j = JSON.parse(t); } catch {}
  note(`${method} ${path}`, { status: r.status, body: t.slice(0, 2000) });
  return { status: r.status, j, t };
}
export const get = (path: string) => call("GET", path);
export const post = (path: string, body: unknown) => call("POST", path, body);
export async function switchOn(id: string, on = true) {
  const r = await post("/api/extensions", { id, on });
  must(r.status === 200, `the ${id} switch ${on ? "on" : "off"}: ${r.status} ${r.t.slice(0, 200)}`);
}
export const state = async (sid: string) => (await get(`/api/sessions/${sid}/state`)).j;
export async function addProject(path: string): Promise<string> {
  const r = await post("/api/projects", { path });
  must(r.status === 201 || r.status === 200, `add project ${path}: ${r.status} ${r.t.slice(0, 200)}`);
  return String(r.j.project?.id ?? r.j.id);
}
export async function newSession(projectId: string, extra: Record<string, unknown> = {}): Promise<{ id: string; j: any }> {
  const r = await post("/api/sessions", { projectId, ...extra });
  must(r.status === 201, `new session: ${r.status} ${r.t.slice(0, 300)}`);
  return { id: String(r.j.id), j: r.j };
}
/** Sends `text`, waits until the session is idle with its tools done: the new tool items. */
export async function tools(sid: string, text: string, ms = 30_000): Promise<any[]> {
  await until("the session idle", async () => !(await state(sid)).busy, ms);
  const before = ((await state(sid)).items ?? []).filter((x: any) => x.type === "tool").length;
  const r = await post(`/api/sessions/${sid}/messages`, { text });
  must(r.status === 202, `message: ${r.status} ${r.t.slice(0, 200)}`);
  const st = await until(`tools of ${text.slice(0, 40)}`, async () => {
    const s = await state(sid);
    const t = (s.items ?? []).filter((x: any) => x.type === "tool");
    return !s.busy && t.length > before && t.every((x: any) => x.status !== "pending" && x.status !== "running") ? s : undefined;
  }, ms);
  return st.items.filter((x: any) => x.type === "tool").slice(before);
}
export async function reply(sid: string, text: string, ms = 30_000): Promise<string> {
  await until("the session idle", async () => !(await state(sid)).busy, ms);
  const n = ((await state(sid)).items ?? []).length;
  must((await post(`/api/sessions/${sid}/messages`, { text })).status === 202, "message not taken");
  const st = await until(`reply to ${text}`, async () => { const s = await state(sid); return !s.busy && (s.items ?? []).slice(n).some((x: any) => x.type === "assistant") ? s : undefined; }, ms);
  return String([...st.items].reverse().find((x: any) => x.type === "assistant")?.text ?? "");
}
export const toolOut = (t: any) => String(t?.output ?? t?.result ?? JSON.stringify(t));

// ---- the smoke's project (step 3 makes it; a later step whose server has no record of it makes it again) ------------
export const P = join(W, "proj");
let projectId = "";
/** The project <work>/proj on the current server: a git repository with AGENTS.md and a non-ASCII file name. */
export async function project(): Promise<string> {
  if (!existsSync(join(P, ".git"))) {
    mkdirSync(P, { recursive: true });
    git(P, "init", "-q");
    writeFileSync(join(P, "AGENTS.md"), `# smoke\nMAC_SMOKE_CONTEXT_${TAG}\n`);
    writeFileSync(join(P, "README.md"), "smoke project\n");
    writeFileSync(join(P, "한글-ü.txt"), "non-ascii name\n");
    git(P, "add", "-A");
    git(P, "commit", "-q", "-m", "smoke");
  }
  const list = await get("/api/projects");
  const known = (list.j.projects ?? []).find((x: any) => x.id === projectId || x.path === P);
  projectId = known ? String(known.id) : await addProject(P);
  return projectId;
}

/** Starts the marker set in session `sid`: bash `sleep 6011 &`, `timeout 600 sleep 6012 &` (where there is a timeout
 * command), the background tool's `sleep 6014`; waits until ps shows them. How many marker processes run. */
export async function startMarkers(sid: string): Promise<number> {
  const cmd = `sleep 6011.${TAG} >/dev/null 2>&1 & if command -v timeout >/dev/null 2>&1; then timeout 600 sleep 6012.${TAG} >/dev/null 2>&1 & fi; echo markers-started`;
  const [b] = await tools(sid, `STUB_BASH:${cmd}`);
  must(toolOut(b).includes("markers-started"), `bash markers: ${toolOut(b).slice(0, 200)}`);
  const [bg] = await tools(sid, `STUB_TOOL:background ${JSON.stringify({ action: "start", command: `sleep 6014.${TAG}` })}`);
  must(/\bbg[a-z0-9]+\b/.test(toolOut(bg)), `background start: ${toolOut(bg).slice(0, 200)}`);
  const hasTimeout = run(["/bin/sh", "-c", "command -v timeout"]).code === 0;
  const want = hasTimeout ? 3 : 2;
  const m = await until("the marker sleeps", () => { const x = markers(); const kinds = new Set(x.map((p) => /\b(60\d\d)[.-]/.exec(p.args)![1])); return kinds.size >= want ? x : undefined; }, 10_000);
  return m.length;
}
/** Polls `ms` for no marker; the count left (they are ended then; their pid, parent and arguments go to steps.jsonl). */
export async function markersGone(ms: number): Promise<number> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!markers().length) return 0; await sleep(50); }
  note("markers left", markers());
  return endMarkers();
}
/** The lifeline's pid (data/run/lifeline/pid's first word) of `home`, or 0. */
export function lifelinePid(home = H): number {
  const r = run(["/bin/sh", "-c", `cat '${join(home, "data", "run", "lifeline", "pid")}' 2>/dev/null`]);
  return Number(r.out.trim().split(/\s+/)[0]) || 0;
}
/**
 * A home under /tmp of exactly `len` bytes (SSH's sockets; the work folder's home is too long on macOS), not made. Its
 * path is /tmp's real one: piayn takes its home's realpath (src/home.ts), and on macOS /tmp is a link to /private/tmp
 * (8 bytes more — an 86-byte ControlPath counted from /tmp was 94 and socket_path_long).
 */
export function shortHome(len: number, kind: string): string {
  const base = `${realpathSync("/tmp")}/pms-${TAG}-${kind}-`;
  must(len >= base.length + 1, `a home of ${len} bytes is shorter than ${base}`);
  return base + "x".repeat(len - base.length);
}
