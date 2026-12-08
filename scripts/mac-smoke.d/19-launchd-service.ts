// 19 (macOS only; stage-2-3.md §7, D516): `piayn service` as a launchd LaunchAgent under a check's label
// (local.piayn-test-<tag>, PIAYN_SERVICE_LABEL — never the real local.piayn) with its plist in <work>/agents
// (PIAYN_LAUNCH_AGENTS_DIR), on 127.0.0.1 and a random port with a home of its own: install -> `launchctl print` running
// -> /api/version -> `service restart` (a new pid) -> the app's restart (POST /api/restart: the supervisor asks launchd,
// kickstart -k: a new pid) -> `service logs -n 20` -> uninstall (print fails, no plist, no process). Whatever happens the
// job is booted out at the end, and the account's ~/Library/LaunchAgents lists the same before and after. Needs a
// login on the Mac's screen (launchd's gui/<uid> domain): without one (a Mac used over ssh only, a CI runner with no
// login session) the step skips and says so (Stage 10.5ab; GitHub's macOS runners have the login and run it).
// The job's environment is launchd's plus SERVICE_ENV (src/service.ts): HOME is the account's, as a real service's.
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { BUN, DARWIN, PIAYN, TAG, W, freePort, must, procs, run, sleep, until, type Step } from "./_lib.ts";

/** launchd has the gui/<uid> domain a LaunchAgent runs in: there is a login on the Mac's screen (macOS only). */
const guiDomain = () => run(["/bin/launchctl", "print", `gui/${process.getuid!()}`], { ms: 20_000 }).code === 0;

export default {
  n: 19, name: "launchd-service", limitMs: 240_000,
  skip: () => (DARWIN ? (guiDomain() ? undefined : `no GUI login: launchctl print gui/${process.getuid!()} fails (a LaunchAgent runs in a login on the Mac's screen)`) : "macOS only (launchd)"),
  async run() {
    const real = process.env.MAC_SMOKE_REAL_HOME ?? "";
    must(real.startsWith("/") && real !== W, "no MAC_SMOKE_REAL_HOME (run it with scripts/mac-smoke.sh)");
    const theirs = join(real, "Library", "LaunchAgents");
    const listing = () => (existsSync(theirs) ? readdirSync(theirs).sort().join(",") : "(no folder)");
    const before = listing();
    const label = `local.piayn-test-${TAG}`;
    must(/^local\.piayn-test-\d+$/.test(label), `not a check's label: ${label}`);
    const agents = join(W, "agents"), home = join(W, "lhome"), plist = join(agents, `${label}.plist`);
    mkdirSync(agents, { recursive: true });
    must(run([BUN, PIAYN, "init", "--home", home]).code === 0, "init the service's home");
    const port = freePort();
    const base = `http://127.0.0.1:${port}`;
    const target = `gui/${process.getuid!()}/${label}`;
    // (Stage 10.6bc) the plist's ThrottleInterval 1 s, not the product's 10 (PIAYN_STUB=1 only: src/service-launchd.ts
    // throttleS; the server itself runs without the stub, SERVICE_ENV has neither)
    const env = { PIAYN_LAUNCH_AGENTS_DIR: agents, PIAYN_SERVICE_LABEL: label, PIAYN_STUB: "1", PIAYN_SERVICE_THROTTLE_S: "1" };
    const cli = (...a: string[]) => run([BUN, PIAYN, "service", ...a], { env, ms: 120_000 });
    const launchctl = (...a: string[]) => run(["/bin/launchctl", ...a], { ms: 20_000 });
    const pid = () => Number(/\n\s*pid = (\d+)/.exec(launchctl("print", target).out)?.[1] ?? 0);
    const answers = async () => { try { return (await fetch(`${base}/api/version`)).status === 200; } catch { return false; } };
    const notes: string[] = [];
    // (Stage 10.6bc) how long each part took (ms), in the step's note: where the step's time goes on a runner
    let t0 = Date.now();
    const took: string[] = [];
    const lap = (what: string) => { const t = Date.now(); took.push(`${what} ${t - t0}`); t0 = t; };
    try {
      const i = cli("install", "--home", home, "--host", "127.0.0.1", "--port", String(port));
      must(i.code === 0, `install: exit ${i.code} ${i.out.slice(-300)}`);
      const p = launchctl("print", target);
      lap("install");
      must(p.code === 0 && /\bstate = running\b/.test(p.out), `print after install: exit ${p.code} ${p.out.slice(0, 200)}`);
      await until("/api/version", answers, 60_000, 200);
      lap("up");
      const p1 = pid();
      const r = cli("restart");
      must(r.code === 0, `service restart: exit ${r.code} ${r.out.slice(-200)}`);
      lap("restart");
      const p2 = await until("a new pid after service restart", async () => { const n = pid(); return n && n !== p1 && (await answers()) ? n : 0; }, 60_000, 200);
      lap("up");
      const a = await fetch(`${base}/api/restart`, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: "{}" });
      must(a.status === 200 || a.status === 202, `POST /api/restart: ${a.status}`);
      const p3 = await until("a new pid after the app's restart", async () => { const n = pid(); return n && n !== p2 && (await answers()) ? n : 0; }, 90_000, 200);
      lap("app restart, up");
      const log = existsSync(join(home, "logs", "service.log")) ? readFileSync(join(home, "logs", "service.log"), "utf8") : "";
      must(/kickstart -k/.test(log), "the service log has no kickstart -k line (the supervisor's restart)");
      notes.push(`pids ${p1} -> ${p2} -> ${p3}`);
      const l = cli("logs", "-n", "20");
      must(l.code === 0 && l.out.trim().split("\n").length >= 1, `service logs: exit ${l.code}`);
      const u = cli("uninstall");
      must(u.code === 0, `uninstall: exit ${u.code} ${u.out.slice(-200)}`);
      lap("logs, uninstall");
      must(launchctl("print", target).code !== 0, "print still answers after uninstall");
      must(!existsSync(plist), "the plist is still there after uninstall");
      await sleep(1000);
      const left = procs().filter((x) => x.args.includes(home));
      must(left.length === 0, `left after uninstall: ${left.map((x) => `${x.pid} ${x.args.slice(0, 60)}`).join(" | ")}`);
      notes.push(`ms: ${took.join(", ")}`);
    } finally {
      launchctl("bootout", target);
      rmSync(plist, { force: true });
      const after = listing();
      if (after !== before) notes.push(`~/Library/LaunchAgents changed: ${before} -> ${after}`);
    }
    must(listing() === before, notes.at(-1) ?? "~/Library/LaunchAgents changed");
    return notes.join("; ");
  },
} satisfies Step;
