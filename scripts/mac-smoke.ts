// The macOS server smoke's steps (Stage 10.5d, D517; plan .wt/notes/10.5/design/plan-A.md §5.1): a black-box run of
// `bin/piayn.ts serve` over HTTP only, the same on macOS (the-mac, over ssh by the integrator) and Linux (so it does
// not rot). Run by scripts/mac-smoke.sh, which sets the environment (the test servers' NO_* values, PIAYN_STUB=1, a
// HOME, TMPDIR and caches under the work folder) and tars the logs; not on its own:
//   bash scripts/mac-smoke.sh [--work <folder>] [--keep]
// Every step has its own time limit (macOS has no `timeout` command) and prints "ok|FAIL|skip <name> <ms> [why]"; the
// table comes at the end and the exit code is the number of FAIL steps. Steps 7 (case) and 11 (platform_unsupported)
// are macOS-only (skip elsewhere). Marker sleeps are "sleep 601N.<tag>" (a tag per run: two runs never count each
// other's); every server and marker this run starts is ended by its pid, and the last step checks none is left.
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "..");
const W = process.env.MAC_SMOKE_WORK ?? "";
if (!W || !existsSync(W)) { console.error("mac-smoke.ts: run it with scripts/mac-smoke.sh (MAC_SMOKE_WORK is not a folder)"); process.exit(2); }
const H = join(W, "home");
const LOGS = join(W, "logs");
const DARWIN = process.platform === "darwin";
const TAG = String(10000 + Math.floor(Math.random() * 89999));
const MARK = new RegExp(`\\bsleep 601[1-5]\\.${TAG}\\b`);
const BUN = process.execPath;
const PIAYN = join(ROOT, "bin", "piayn.ts");
const GIT_ID = ["-c", "user.name=mac-smoke", "-c", "user.email=mac-smoke@example.invalid", "-c", "commit.gpgsign=false", "-c", "init.defaultBranch=main"];
mkdirSync(LOGS, { recursive: true });

// ---- small helpers ------------------------------------------------------------------------------------------------
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const note = (what: string, v: unknown) => appendFileSync(join(LOGS, "steps.jsonl"), `${JSON.stringify({ at: new Date().toISOString(), what, v })}\n`);
class Fail extends Error {}
const must = (ok: unknown, why: string) => { if (!ok) throw new Fail(why); };
async function until<T>(what: string, probe: () => T | Promise<T>, ms: number, step = 50): Promise<NonNullable<T>> {
  const end = Date.now() + ms;
  let last: T | undefined;
  for (;;) {
    last = await probe();
    if (last) return last as NonNullable<T>;
    if (Date.now() > end) throw new Fail(`${what}: not within ${ms} ms`);
    await sleep(step);
  }
}
function run(argv: string[], o: { cwd?: string; ms?: number } = {}) {
  const r = spawnSync(argv[0]!, argv.slice(1), { cwd: o.cwd, encoding: "utf8", timeout: o.ms ?? 30_000 });
  return { code: r.status, out: `${r.stdout ?? ""}${r.stderr ?? ""}` };
}
const git = (cwd: string, ...a: string[]) => { const r = run(["git", ...GIT_ID, ...a], { cwd }); must(r.code === 0, `git ${a[0]}: ${r.out.slice(-300)}`); return r.out; };

/** `ps -A -o pid=,args=`: [pid, args] of every process (C locale). */
function psTable(): [number, string][] {
  const r = spawnSync("ps", ["-A", "-o", "pid=,args="], { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: 10_000 });
  if (r.status !== 0) throw new Fail(`ps: exit ${r.status}`);
  return r.stdout.split("\n").map((l) => /^\s*(\d+)\s+(.*)$/.exec(l)).filter((m): m is RegExpExecArray => !!m).map((m) => [Number(m[1]), m[2]!]);
}
const markers = () => psTable().filter(([, a]) => MARK.test(a));
/** This process and its ancestors (the shell script, the caller's `timeout` or ssh shell): their arguments name the work folder too. */
function ancestors(): Set<number> {
  const r = spawnSync("ps", ["-A", "-o", "pid=,ppid="], { encoding: "utf8", timeout: 10_000 });
  const up = new Map<number, number>();
  for (const l of String(r.stdout ?? "").split("\n")) { const m = /^\s*(\d+)\s+(\d+)/.exec(l); if (m) up.set(Number(m[1]), Number(m[2])); }
  const mine = new Set<number>();
  for (let p = process.pid; p > 1 && !mine.has(p); p = up.get(p) ?? 0) mine.add(p);
  return mine;
}
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch (e: any) { return e?.code === "EPERM"; } };
const killPids = (pids: number[]) => { for (const p of pids) try { process.kill(p, "SIGKILL"); } catch {} };
/** Ends the markers left by a step (by pid); how many there were. */
function endMarkers(): number { const m = markers(); killPids(m.map(([p]) => p)); return m.length; }

// ---- the server ---------------------------------------------------------------------------------------------------
type Server = { p: ChildProcess; pid: number; port: number; base: string; out: () => string };
let servers = 0;
const live = new Set<Server>();
const freePort = () => 20000 + Math.floor(Math.random() * 20000);

/** `piayn serve` on a random port (again on exit 4, port taken); resolves at "piayn listening" or rejects. */
async function serve(o: { ms?: number; expectFail?: boolean } = {}): Promise<Server> {
  for (let attempt = 1; ; attempt++) {
    const port = freePort();
    const n = ++servers;
    const file = join(LOGS, `server-${n}.log`);
    const p = spawn(BUN, [PIAYN, "serve", "--home", H, "--host", "127.0.0.1", "--port", String(port), "--code-mode", "off"], { stdio: ["ignore", "pipe", "pipe"], env: process.env });
    let out = "";
    const take = (b: Buffer) => { const t = b.toString("utf8"); out += t; appendFileSync(file, t); };
    p.stdout!.on("data", take);
    p.stderr!.on("data", take);
    let code: number | null | undefined;
    p.on("exit", (c, sig) => { code = c ?? (sig ? 128 : null); });
    const s: Server = { p, pid: p.pid!, port, base: `http://127.0.0.1:${port}`, out: () => out };
    live.add(s);
    const end = Date.now() + (o.ms ?? 90_000);
    while (!out.includes("piayn listening") && code === undefined && Date.now() < end) await sleep(50);
    if (out.includes("piayn listening")) return s;
    if (code === undefined) { p.kill("SIGKILL"); await exited(s, 5000); }
    live.delete(s);
    if (code === 4 && attempt < 5 && !o.expectFail) continue;
    const e = new Fail(`serve exit ${code ?? "(none: timeout)"}: ${out.slice(-300).trim()}`) as Fail & { out?: string; code?: unknown };
    e.out = out; e.code = code;
    throw e;
  }
}
async function exited(s: Server, ms: number): Promise<boolean> {
  if (s.p.exitCode !== null || s.p.signalCode !== null) return true;
  return await Promise.race([new Promise<boolean>((r) => s.p.once("exit", () => r(true))), sleep(ms).then(() => false)]);
}
async function stop(s: Server, sig: NodeJS.Signals = "SIGTERM") {
  try { s.p.kill(sig); } catch {}
  if (!(await exited(s, 15_000))) { try { s.p.kill("SIGKILL"); } catch {} await exited(s, 5000); }
  live.delete(s);
}

// ---- HTTP ---------------------------------------------------------------------------------------------------------
let srv: Server | undefined;
async function call(method: string, path: string, body?: unknown): Promise<{ status: number; j: any; t: string }> {
  must(srv, "no server");
  const headers: Record<string, string> = body === undefined ? {} : { origin: srv!.base, "content-type": "application/json" };
  const r = await fetch(`${srv!.base}${path}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
  const t = await r.text();
  let j: any = {};
  try { j = JSON.parse(t); } catch {}
  note(`${method} ${path}`, { status: r.status, body: t.slice(0, 2000) });
  return { status: r.status, j, t };
}
const get = (path: string) => call("GET", path);
const post = (path: string, body: unknown) => call("POST", path, body);
const state = async (sid: string) => (await get(`/api/sessions/${sid}/state`)).j;
async function addProject(path: string): Promise<string> {
  const r = await post("/api/projects", { path });
  must(r.status === 201 || r.status === 200, `add project ${path}: ${r.status} ${r.t.slice(0, 200)}`);
  return String(r.j.project?.id ?? r.j.id);
}
async function newSession(projectId: string, extra: Record<string, unknown> = {}): Promise<{ id: string; j: any }> {
  const r = await post("/api/sessions", { projectId, ...extra });
  must(r.status === 201, `new session: ${r.status} ${r.t.slice(0, 300)}`);
  return { id: String(r.j.id), j: r.j };
}
/** Sends `text`, waits until the session is idle with its tools done: the new tool items. */
async function tools(sid: string, text: string, ms = 30_000): Promise<any[]> {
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
async function reply(sid: string, text: string, ms = 30_000): Promise<string> {
  await until("the session idle", async () => !(await state(sid)).busy, ms);
  const n = ((await state(sid)).items ?? []).length;
  must((await post(`/api/sessions/${sid}/messages`, { text })).status === 202, "message not taken");
  const st = await until(`reply to ${text}`, async () => { const s = await state(sid); return !s.busy && (s.items ?? []).slice(n).some((x: any) => x.type === "assistant") ? s : undefined; }, ms);
  return String([...st.items].reverse().find((x: any) => x.type === "assistant")?.text ?? "");
}
const toolOut = (t: any) => String(t?.output ?? t?.result ?? JSON.stringify(t));

// ---- the steps ----------------------------------------------------------------------------------------------------
type Row = { n: number; name: string; result: "ok" | "FAIL" | "skip"; ms: number; why: string };
const rows: Row[] = [];
async function step(n: number, name: string, limitMs: number, body: () => Promise<string | void>, skip?: string) {
  const t0 = Date.now();
  let row: Row;
  if (skip) row = { n, name, result: "skip", ms: 0, why: skip };
  else {
    try {
      const why = await Promise.race([body(), sleep(limitMs).then(() => { throw new Fail(`step time limit ${limitMs} ms`); })]);
      row = { n, name, result: "ok", ms: Date.now() - t0, why: why ?? "" };
    } catch (e: any) {
      row = { n, name, result: "FAIL", ms: Date.now() - t0, why: e instanceof Fail ? e.message : `${e?.name ?? "error"}: ${e?.message ?? e}` };
    }
  }
  rows.push(row);
  note(`step ${n}`, row);
  console.log(`${row.result} ${n}-${name} ${row.ms}${row.why ? ` ${row.why.replace(/\s+/g, " ").slice(0, 300)}` : ""}`);
}

const P = join(W, "proj");
let pid = "", sid = "";

/** Starts the marker set in session `sid`: bash `sleep 6011 &`, `timeout 600 sleep 6012 &` (where there is a timeout
 * command), the background tool's `sleep 6014`; waits until ps shows them. How many marker processes run. */
async function startMarkers(): Promise<number> {
  const cmd = `sleep 6011.${TAG} >/dev/null 2>&1 & if command -v timeout >/dev/null 2>&1; then timeout 600 sleep 6012.${TAG} >/dev/null 2>&1 & fi; echo markers-started`;
  const [b] = await tools(sid, `STUB_BASH:${cmd}`);
  must(toolOut(b).includes("markers-started"), `bash markers: ${toolOut(b).slice(0, 200)}`);
  const [bg] = await tools(sid, `STUB_TOOL:background ${JSON.stringify({ action: "start", command: `sleep 6014.${TAG}` })}`);
  must(/\bbg[a-z0-9]+\b/.test(toolOut(bg)), `background start: ${toolOut(bg).slice(0, 200)}`);
  const hasTimeout = run(["/bin/sh", "-c", "command -v timeout"]).code === 0;
  const want = hasTimeout ? 3 : 2; // 6011, 6012 (+ its timeout parent, also matched), 6014 — at least one line each
  const m = await until("the marker sleeps", () => { const x = markers(); const kinds = new Set(x.map(([, a]) => /sleep (601\d)/.exec(a)![1])); return kinds.size >= want ? x : undefined; }, 10_000);
  return m.length;
}
/** Polls `ms` for no marker; the count left (they are ended then). */
async function markersGone(ms: number): Promise<number> {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (!markers().length) return 0; await sleep(50); }
  return endMarkers();
}
const lifelinePid = () => { try { return Number(readFileSync(join(H, "data", "run", "lifeline", "pid"), "utf8").trim().split(/\s+/)[0]) || 0; } catch { return 0; } };

async function main() {
  await step(1, "version-init-serve", 120_000, async () => {
    const v = run([BUN, PIAYN, "--version"]);
    must(v.code === 0 && /^piayn \S+/.test(v.out), `--version: exit ${v.code} ${v.out.slice(0, 200)}`);
    const i = run([BUN, PIAYN, "init", "--home", H]);
    must(i.code === 0, `init: exit ${i.code} ${i.out.slice(-200)}`);
    srv = await serve();
    const root = await get("/");
    must(root.status === 200, `GET / ${root.status}`);
    const ver = await get("/api/version");
    must(ver.status === 200 && ver.j.version, `GET /api/version ${ver.status}`);
    return `${v.out.trim()} port ${srv.port}`;
  });
  if (!srv) { finish(); return; }

  await step(2, "second-serve-refused", 60_000, async () => {
    try {
      const s2 = await serve({ ms: 30_000, expectFail: true });
      await stop(s2);
      throw new Fail("a second server started on the same home");
    } catch (e: any) {
      if (!(e instanceof Fail) || e.message.startsWith("a second")) throw e;
      const out = String((e as any).out ?? "");
      must((e as any).code !== undefined && (e as any).code !== null && (e as any).code !== 0, `no clean refusal: ${e.message}`);
      must(/refus|in use|already|another piayn/i.test(out), `refusal without a reason: ${out.slice(-200)}`);
      return out.trim().split("\n").at(-1)!.slice(0, 160);
    }
  });

  await step(3, "project-agents-md", 60_000, async () => {
    mkdirSync(P, { recursive: true });
    git(P, "init", "-q");
    writeFileSync(join(P, "AGENTS.md"), `# smoke\nMAC_SMOKE_CONTEXT_${TAG}\n`);
    writeFileSync(join(P, "README.md"), "smoke project\n");
    writeFileSync(join(P, "한글-ü.txt"), "non-ascii name\n");
    git(P, "add", "-A");
    git(P, "commit", "-q", "-m", "smoke");
    pid = await addProject(P);
    sid = (await newSession(pid)).id;
    const r = await reply(sid, "STUB_CONTEXT");
    must(r.includes(`MAC_SMOKE_CONTEXT_${TAG}`), `context: ${r.slice(0, 160)}`);
  });

  await step(4, "bash-path-file-tools", 60_000, async () => {
    must(sid, "no session (step 3)");
    const [b] = await tools(sid, 'STUB_BASH:uname -s; echo "PATH=$PATH"; ls');
    const out = toolOut(b);
    must(b.status !== "error", `bash: ${out.slice(0, 300)}`);
    must(out.includes(DARWIN ? "Darwin" : "Linux"), `uname: ${out.slice(0, 200)}`);
    must(out.normalize("NFC").includes("한글-ü.txt"), `ls without the non-ASCII name: ${out.slice(0, 300)}`);
    if (DARWIN && existsSync("/opt/homebrew/bin")) must(/PATH=([^\n]*:)?\/opt\/homebrew\/bin(:|\n|$)/.test(out), "PATH has no /opt/homebrew/bin");
    const f = join(P, "notes.txt");
    const [w] = await tools(sid, `STUB_TOOL:write ${JSON.stringify({ path: f, content: "one\ntwo\nthree\n" })}`);
    must(w.status !== "error" && existsSync(f), `write: ${toolOut(w).slice(0, 200)}`);
    const [rd, ed] = await tools(sid, `STUB_READ_EDIT:${f}`);
    must(rd?.status !== "error" && toolOut(rd).includes("two"), `read: ${toolOut(rd).slice(0, 200)}`);
    must(ed?.status !== "error" && readFileSync(f, "utf8").startsWith("one // edited\n"), `edit: ${toolOut(ed).slice(0, 200)}`);
    return out.split("\n").find((l) => l.startsWith("PATH="))?.slice(0, 160);
  });

  await step(5, "shell-changes-tmp", 60_000, async () => {
    must(sid, "no session (step 3)");
    const r = await post(`/api/sessions/${sid}/shell`, { command: "echo shell-ran; uname -m" });
    must(r.status === 202, `!cmd: ${r.status} ${r.t.slice(0, 200)}`);
    const card = await until("the !cmd card", async () => ((await state(sid)).items ?? []).find((x: any) => x.type === "shell" && x.status !== "running"), 15_000);
    must(card.status === "done" && String(card.output).includes("shell-ran"), `!cmd card: ${JSON.stringify(card).slice(0, 200)}`);
    const ch = await get(`/api/sessions/${sid}/changes`);
    must(ch.j.git === true, `changes git: ${ch.t.slice(0, 200)}`);
    const f = (ch.j.files ?? []).find((x: any) => x.path === "notes.txt");
    must(f && f.status === "??", `notes.txt not a new file: ${ch.t.slice(0, 300)}`);
    must(f.added === 3, `notes.txt added ${f.added} (want 3)`);
    // an edit written through a linked path of the project (macOS: /tmp -> /private/tmp; elsewhere a symlink of ours)
    const real = DARWIN ? `/tmp/piayn-mac-smoke-${TAG}` : join(W, "tmp-real");
    const linked = DARWIN ? real : join(W, "tmp-link");
    mkdirSync(real, { recursive: true });
    if (!DARWIN) symlinkSync(real, linked);
    try {
      const tp = await addProject(DARWIN ? `/private${real}` : real);
      const t = (await newSession(tp)).id;
      const [w] = await tools(t, `STUB_TOOL:write ${JSON.stringify({ path: join(linked, "d.txt"), content: "d\n" })}`);
      must(w.status !== "error", `write via the link: ${toolOut(w).slice(0, 200)}`);
      const c2 = await get(`/api/sessions/${t}/changes`);
      must((c2.j.piOnly ?? []).some((x: any) => x.path === "d.txt"), `piOnly without d.txt: ${c2.t.slice(0, 300)}`);
    } finally { if (DARWIN) rmSync(real, { recursive: true, force: true }); }
  });

  await step(6, "worktree-carry", 60_000, async () => {
    must(pid, "no project (step 3)");
    writeFileSync(join(P, `carry-${TAG}.txt`), "carried\n");
    const { id, j } = await newSession(pid, { worktree: true });
    must(j.worktree?.branch, `no worktree: ${JSON.stringify(j).slice(0, 200)}`);
    const [b] = await tools(id, "STUB_BASH:pwd; git branch --show-current; ls -a");
    const out = toolOut(b);
    must(out.includes(".piayn/worktrees/"), `cwd: ${out.slice(0, 200)}`);
    must(out.includes(`carry-${TAG}.txt`) && out.includes("notes.txt"), `new files not carried: ${out.slice(0, 300)}`);
    return String(j.worktree.branch);
  });

  await step(7, "case-refusals", 60_000, async () => {
    const up = join(H, "data").toUpperCase();
    const r = await post("/api/projects", { path: up });
    must(r.status === 400 && r.j.code === "project_in_piayn_home", `upper-case home folder: ${r.status} ${r.t.slice(0, 200)}`);
    // ".GIT/x" (the same folder as .git on a case-insensitive disk) is never carried into a worktree
    mkdirSync(join(P, ".GIT"), { recursive: true });
    writeFileSync(join(P, ".GIT", `x-${TAG}`), "x\n");
    const { id, j } = await newSession(pid, { worktree: true });
    const wt = String(j.worktree?.path ?? "");
    const [b] = await tools(id, `STUB_BASH:pwd; test -e .GIT/x-${TAG} && echo carried-dot-GIT || echo no-dot-GIT`);
    must(toolOut(b).includes("no-dot-GIT"), `.GIT/x carried: ${toolOut(b).slice(0, 200)} ${wt}`);
  }, DARWIN ? undefined : "macOS only (a case-sensitive disk)");

  await step(8, "sigterm-ends-children", 60_000, async () => {
    must(sid, "no session (step 3)");
    const n = await startMarkers();
    await stop(srv!, "SIGTERM");
    srv = undefined;
    const left = await markersGone(2000);
    must(left === 0, `${left} of ${n} marker process(es) left 2 s after SIGTERM`);
  });
  endMarkers();

  await step(9, "sigkill-lifeline", 90_000, async () => {
    srv = await serve();
    const n = await startMarkers();
    await stop(srv, "SIGKILL");
    srv = undefined;
    const left = await markersGone(2000);
    must(left === 0, `${left} of ${n} marker process(es) left 2 s after the server's SIGKILL`);
  });
  endMarkers();

  await step(10, "sigkill-both-reap", 120_000, async () => {
    srv ??= await serve();
    const n = await startMarkers();
    const ll = lifelinePid();
    await stop(srv, "SIGKILL");
    srv = undefined;
    if (ll) killPids([ll]);
    srv = await serve();
    const left = await markersGone(2000);
    const reaped = /reaped \d+/.exec(srv.out())?.[0] ?? "(no reaped line)";
    must(/reaped \d+/.test(srv.out()), "no reaped line in the start log");
    must(left === 0, `${left} of ${n} marker process(es) left after the restart (${reaped}${ll ? "" : ", no lifeline pid file"})`);
    return `${reaped}${ll ? ` lifeline ${ll}` : " (no lifeline pid file)"}`;
  });
  endMarkers();

  await step(11, "platform-unsupported", 30_000, async () => {
    srv ??= await serve();
    // (Stage 10.5f, D518) MCP runs on macOS: turning it on is 200 (it was 409 platform_unsupported)
    const r = await post("/api/extensions", { id: "mcp", on: true });
    must(r.status === 200, `mcp switch: ${r.status} ${r.t.slice(0, 200)}`);
  }, DARWIN ? undefined : "macOS only");

  await step(12, "cleanup", 60_000, async () => {
    for (const s of [...live]) await stop(s, "SIGTERM");
    srv = undefined;
    const ll = lifelinePid();
    await sleep(2000);
    const mine = ancestors();
    const left = psTable().filter(([p, a]) => !mine.has(p) && (a.includes(W) || MARK.test(a)));
    note("left", left);
    killPids(left.map(([p]) => p));
    if (ll && alive(ll)) killPids([ll]);
    must(left.length === 0, `${left.length} process(es) left: ${left.map(([p, a]) => `${p} ${a.slice(0, 80)}`).join(" | ")}`);
  });
  finish();
}

function finish() {
  for (const s of live) try { s.p.kill("SIGKILL"); } catch {}
  endMarkers();
  const fails = rows.filter((r) => r.result === "FAIL").length;
  const lines = ["", `mac-smoke ${process.platform} ${process.arch} bun ${Bun.version} tag ${TAG}`, "| # | step | result | ms | note |", "|---|---|---|---|---|",
    ...rows.map((r) => `| ${r.n} | ${r.name} | ${r.result} | ${r.ms} | ${r.why.replace(/\|/g, "/").replace(/\s+/g, " ").slice(0, 200)} |`),
    `steps ${rows.length}: ok ${rows.filter((r) => r.result === "ok").length}, FAIL ${fails}, skip ${rows.filter((r) => r.result === "skip").length}`];
  console.log(lines.join("\n"));
  writeFileSync(join(LOGS, "table.md"), `${lines.join("\n")}\n`);
  process.exit(Math.min(fails, 100));
}

const onSignal = () => { console.error("mac-smoke.ts: interrupted"); finish(); };
process.on("SIGINT", onSignal);
process.on("SIGTERM", onSignal);
// a step's timer (the race above) leaves its body running: an unhandled rejection of a later await is that body's
process.on("unhandledRejection", (e: any) => note("late rejection", String(e?.message ?? e)));
main().catch((e) => { console.error(`mac-smoke.ts: ${e?.stack ?? e}`); finish(); });
