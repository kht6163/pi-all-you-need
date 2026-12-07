// The server's own programs on this computer (Stage 6.3f, D349; src/host-launch.ts): hostSpawn / hostRun give exactly
// the environment they are given (nothing of the server's), no setpriv (Stage 10.5e, D515: what ends it with the server
// is the lifeline, tests/lifeline-marks.test.ts), its own process group with a group file data/run/pgids/<tag>-<pid> while it runs (the boot reap kills a
// group a dead server left), a group kill on its time limit, an abort, and when the leader exits (what it left behind),
// its output capped. Then a stub server on this computer: a local project's tools run on the host (push's jail steps,
// Archify and design on the host are asserted in their own files since Stage 7.8e). (Until Stage 7.1j it was given a fake bwrap through PIAYN_BWRAP, which nothing
// has read since Stage 7.0c, D376.)
// Run: bun test tests/host-launch.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, readlinkSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createSocket } from "node:dgram";
import type { AddressInfo } from "node:net";
import { ARCHIFY_GIT_ENV, archifyRunEnv } from "../src/archify.ts";
import { writeRequestFile } from "../src/features/archify.ts";
import { CHROME_WRAPPER, chromeSandbox, chromeTmp, chromeWrapper, dropChromeTmp, hostChrome } from "../src/host-chrome.ts";
import { hostArgv, hostRun, hostSpawn, pdeathArgs, SETPRIV } from "../src/host-launch.ts";
import { reapProcessGroups } from "../src/reap.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { gitIn } from "./helpers/git-remote.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-host-launch-");
const pgids = join(tmp, "pgids");
mkdirSync(pgids, { recursive: true });
const alive = (pid: number) => { try { return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
const gone = (pid: number) => poll(`process ${pid} gone`, () => !alive(pid), { ms: 5000 });
const base = { env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, cwd: tmp, pgids, tag: "testrun" };
const files = () => readdirSync(pgids).filter((n) => n.startsWith("testrun-"));

describe("hostSpawn and hostRun", () => {
  test("exactly the environment given, the program first (no setpriv), its own session and group with a group file while it runs; the output capped", async () => {
    process.env.PIAYN_T1_SENTINEL = "server-only";
    try {
      const r = await hostRun({ ...base, argv: ["/bin/sh", "-c", 'env; ps -o pid=,pgid=,sid= -p $$; ls "$0"', join(pgids)], timeoutMs: 10_000, maxBytes: 64 * 1024 });
      const lines = r.stdout.trim().split("\n");
      expect([r.code, r.timedOut, r.truncated]).toEqual([0, false, false]);
      expect(lines.filter((l) => l.includes("=")).sort()).toEqual(["LANG=C.UTF-8", "PATH=/usr/bin:/bin", "PWD=" + tmp].sort());
      const [pid, pgid, sid] = lines.find((l) => /^\s*\d+\s+\d+\s+\d+\s*$/.test(l))!.trim().split(/\s+/).map(Number);
      expect([pgid, sid]).toEqual([pid, pid]);
      expect(lines.at(-1)).toBe(`testrun-${pid}`); // (its group file, while it ran)
    } finally { delete process.env.PIAYN_T1_SENTINEL; }
    expect(files()).toEqual([]);
    expect(hostArgv({ argv: ["/bin/true"], prefix: ["/usr/bin/prlimit", "--nofile=64", "--"] })).toEqual(["/usr/bin/prlimit", "--nofile=64", "--", "/bin/true"]);
    expect(pdeathArgs().length).toBe(existsSync(SETPRIV) ? 4 : 0);
    const big = await hostRun({ ...base, argv: ["/bin/sh", "-c", "head -c 100000 /dev/zero; head -c 5 /dev/zero >&2"], timeoutMs: 10_000, maxBytes: 1000 });
    expect([big.code, big.stdout.length, big.stderr.length, big.truncated]).toEqual([0, 1000, 5, true]);
  });

  test("what the leader leaves in its group is killed when it exits; a time limit and an abort kill the whole group", async () => {
    const left = await hostRun({ ...base, argv: ["/bin/sh", "-c", "sleep 30 & echo $!"], timeoutMs: 10_000, maxBytes: 1024 });
    expect(left.code).toBe(0);
    await gone(Number(left.stdout.trim()));
    const pidFile = join(tmp, "child-pid");
    const t0 = await hostRun({ ...base, argv: ["/bin/sh", "-c", `sleep 30 & echo $! > ${pidFile}; sleep 30`], timeoutMs: 300, maxBytes: 1024 });
    expect([t0.code, t0.timedOut]).toEqual([null, true]);
    await gone(Number(readFileSync(pidFile, "utf8")));
    const ac = new AbortController();
    const p = hostRun({ ...base, argv: ["/bin/sh", "-c", `sleep 30 & echo $! > ${pidFile}.2; sleep 30`], timeoutMs: 30_000, maxBytes: 1024, signal: ac.signal });
    await poll("the child started", () => existsSync(`${pidFile}.2`) && readFileSync(`${pidFile}.2`, "utf8").trim() !== "");
    ac.abort();
    expect([(await p).code, (await p).timedOut]).toEqual([null, false]);
    await gone(Number(readFileSync(`${pidFile}.2`, "utf8")));
    expect(files()).toEqual([]);
    await expect(hostRun({ ...base, argv: ["/bin/true"], timeoutMs: 1000, maxBytes: 10, signal: AbortSignal.abort() })).rejects.toThrow("aborted");
  });

  // (Stage 9.3o) a run whose answer is its output: once `until` holds on what it printed, its group is killed (a
  // program that hangs after printing it is not waited for to its time limit); one that ends by itself keeps its code
  test("until: the group killed once the output holds the answer (answered, no code); a run that ends first keeps its code", async () => {
    const pidFile = join(tmp, "until-pid");
    const r = await hostRun({ ...base, argv: ["/bin/sh", "-c", `sleep 30 & echo $! > ${pidFile}; echo part; echo DONE; sleep 30`], timeoutMs: 20_000, maxBytes: 1024, until: (out) => out.includes("DONE") });
    expect([r.code, r.timedOut, r.answered, r.stdout]).toEqual([null, false, true, "part\nDONE\n"]);
    await gone(Number(readFileSync(pidFile, "utf8")));
    const e = await hostRun({ ...base, argv: ["/bin/sh", "-c", "echo DO; exit 3"], timeoutMs: 10_000, maxBytes: 1024, until: (out) => out.includes("DONE") });
    expect([e.code, e.timedOut, e.answered, e.stdout]).toEqual([3, false, false, "DO\n"]);
    expect(files()).toEqual([]);
  });

  test("refused before a spawn: a relative program, a bad variable name, a bad tag; a group file the boot reap reads", async () => {
    for (const o of [{ ...base, argv: ["sh", "-c", "true"] }, { ...base, argv: ["/bin/true"], env: { "A=B": "x" } }, { ...base, argv: ["/bin/true"], tag: "../x" }, { ...base, argv: [] }]) {
      expect(() => hostSpawn(o)).toThrow(/^host launch: /);
    }
    // a run a dead server left: the next start's reap (its group file) kills it
    const h = hostSpawn({ ...base, argv: ["/bin/sleep", "30"] });
    expect(files()).toEqual([`testrun-${h.proc.pid}`]);
    expect(reapProcessGroups(pgids).killed).toEqual([h.proc.pid]);
    await h.proc.exited;
    expect(files()).toEqual([]);
  });

  test("a program whose starter was killed outright: its group file names it and the reap ends it (Stage 10.5e: no setpriv)", async () => {
    const script = `const { hostSpawn } = await import(${JSON.stringify(join(ROOT, "src", "host-launch.ts"))});
      const h = hostSpawn({ argv: ["/bin/sleep", "30"], env: { PATH: "/usr/bin:/bin" }, cwd: ${JSON.stringify(tmp)}, pgids: ${JSON.stringify(pgids)}, tag: "orphan" });
      console.log(h.proc.pid); await Bun.sleep(30000);`;
    const parent = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "ignore", env: { PATH: "/usr/bin:/bin" } });
    const reader = parent.stdout.getReader();
    let out = "";
    while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const pid = Number(out.trim());
    expect(readFileSync(join(pgids, `orphan-${pid}`), "utf8")).toBe(`${pid} ${pid}\n`);
    parent.kill("SIGKILL");
    await parent.exited;
    expect(alive(pid)).toBe(true); // (nothing but the lifeline or the reap ends it now)
    expect(reapProcessGroups(pgids).killed).toContain(pid);
    await gone(pid);
    expect(existsSync(join(pgids, `orphan-${pid}`))).toBe(false);
  });
});

const CHROME = existsSync("/opt/google/chrome/chrome");

describe("Chrome for the checks (Stage 6.3g, src/host-chrome.ts)", () => {
  const run = join(tmp, "chrome-run");
  mkdirSync(run, { recursive: true });
  test("the wrapper: setpriv, the Chrome, its network flags, then the caller's arguments; written again only when it changes; a short private TMPDIR", () => {
    const w = chromeWrapper(run, "/opt/x y/chrome");
    expect(w).toBe(join(run, CHROME_WRAPPER));
    expect(readFileSync(w, "utf8")).toBe(`#!/bin/sh\n# Generated by piayn (src/host-chrome.ts): the host's Chrome with no network, dying with whoever started it.\nexec ${existsSync(SETPRIV) ? `'${SETPRIV}' '--pdeathsig' 'KILL' '--' ` : ""}'/opt/x y/chrome' '--proxy-server=piayn-no-network.invalid:9' '--proxy-bypass-list=<-loopback>' '--host-resolver-rules=MAP * ~NOTFOUND' '--webrtc-ip-handling-policy=disable_non_proxied_udp' '--disable-breakpad' '--disable-features=MediaRouter,DialMediaRouteProvider' "$@"\n`);
    expect(statSync(w).mode & 0o777).toBe(0o700);
    const ino = statSync(w).ino;
    chromeWrapper(run, "/opt/x y/chrome");
    expect(statSync(w).ino).toBe(ino);
    chromeWrapper(run, "/opt/other/chrome");
    expect([statSync(w).ino !== ino, readFileSync(w, "utf8").includes("'/opt/other/chrome'")]).toEqual([true, true]);
    const t = chromeTmp("probe");
    try { expect([t.startsWith("/tmp/piayn-host-probe-"), t.length < 40, statSync(t).mode & 0o777]).toEqual([true, true, 0o700]); } finally { rmSync(t, { recursive: true }); }
  });

  const fake = (name: string, body: string) => { const p = join(tmp, "fakes", name); mkdirSync(join(tmp, "fakes"), { recursive: true }); writeFileSync(p, `#!/bin/sh\necho "$*" >> ${p}.log\n${body}\n`); chmodSync(p, 0o755); return p; };
  const html = 'echo "<html><head></head><body></body></html>"';
  test("the sandbox probe: yes when Chrome starts without --no-sandbox; no only when it fails so and starts with it; not known (no browser, asked again later) when it fails either way or is not there; asked once per wrapper", async () => {
    const good = fake("good", html);
    const bad = fake("bad", `case "$*" in *--no-sandbox*) ${html};; *) echo "No usable sandbox!" >&2; exit 1;; esac`);
    const broken = fake("broken", 'echo "No usable sandbox!" >&2; echo "crashed" >&2; exit 1');
    const logs: string[] = [];
    const log = (l: string) => logs.push(l);
    const [a, b, c] = await Promise.all([chromeSandbox(good, { pgids, log }), chromeSandbox(bad, { pgids, log }), chromeSandbox(broken, { pgids, log, retryMs: 100 })]);
    expect([a, b, c, await chromeSandbox(good, { pgids }), await chromeSandbox(bad, { pgids }), await chromeSandbox(broken, { pgids })]).toEqual([true, false, undefined, true, false, undefined]);
    const runs = (f: string) => readFileSync(`${f}.log`, "utf8").trim().split("\n");
    expect([runs(good).length, runs(bad).length, runs(broken).length]).toEqual([1, 2, 2]); // (once each; the second without the sandbox)
    expect([runs(good)[0]!.includes("--no-sandbox"), runs(bad)[1]!.startsWith("--no-sandbox --headless=new")]).toEqual([false, true]);
    expect(logs.sort()).toEqual([
      "chrome: its own sandbox does not start here (exit 1; without it Chrome starts): the server's checks run it with --no-sandbox, still without network",
      "chrome: its own sandbox starts here (the server's checks use it)",
      "chrome: its sandbox probe gave no answer (exit 1, and exit 1 without its sandbox): the server's checks run no browser for now",
    ]);
    // not known stands for retryMs, then a check asks again
    await poll("the broken Chrome asked again", async () => (await chromeSandbox(broken, { pgids }), runs(broken).length === 4), { ms: 5000 });
    // nothing to run (the spawn fails: Stage 10.5e, no setpriv in front to exit 127)
    expect(await chromeSandbox(join(tmp, "fakes", "missing"), { pgids, log })).toBeUndefined();
    expect(logs.at(-1)).toBe("chrome: its sandbox probe gave no answer (ENOENT): the server's checks run no browser for now");
    // hostChrome: no Chrome is "none"; an aborted wait is "unknown"
    const was = process.env.PIAYN_ARCHIFY_CHROME;
    try {
      process.env.PIAYN_ARCHIFY_CHROME = "";
      expect(await hostChrome({ runDir: run, pgids })).toBe("none");
      if (CHROME) { delete process.env.PIAYN_ARCHIFY_CHROME; expect(await hostChrome({ runDir: run, pgids, signal: AbortSignal.abort() })).toBe("unknown"); }
    } finally { if (was === undefined) delete process.env.PIAYN_ARCHIFY_CHROME; else process.env.PIAYN_ARCHIFY_CHROME = was; }
  });

  // (Stage 9.3o: a probe that printed the whole page and then hung on its way out stood to its 30 s limit and was "not
  // known" — the checks ran no browser. Now the page printed is the answer and that Chrome's group is killed; with the
  // limit at 20 s here, the old probe answered nothing (it waited for the exit) and these were undefined)
  test("the sandbox probe answers once the page is printed, a Chrome that hangs after it killed with its group: with its sandbox, and when only --no-sandbox prints it", async () => {
    const hang = (name: string, page: string) => fake(name, `echo $$ >> ${join(tmp, "fakes", name)}.pids; sleep 30 & echo $! >> ${join(tmp, "fakes", name)}.pids\n${page}`);
    const good = hang("good-hangs", `${html}; wait`);
    const bad = hang("bad-hangs", `case "$*" in *--no-sandbox*) ${html}; wait;; *) echo "No usable sandbox!" >&2; exit 1;; esac`);
    const logs: string[] = [];
    const log = (l: string) => logs.push(l);
    const [a, b] = await Promise.all([chromeSandbox(good, { pgids, log, timeoutMs: 20_000 }), chromeSandbox(bad, { pgids, log, timeoutMs: 20_000 })]);
    expect([a, b]).toEqual([true, false]);
    expect(logs.sort()).toEqual([
      "chrome: its own sandbox does not start here (exit 1; without it Chrome starts): the server's checks run it with --no-sandbox, still without network",
      "chrome: its own sandbox starts here (the server's checks use it)",
    ]);
    // (nothing of theirs left: the shell that printed and the child it waited for, and no group file of theirs; the
    // real Chrome's probe the test above left running may still have its own)
    const pids = [good, bad].flatMap((f) => readFileSync(`${f}.pids`, "utf8").trim().split("\n"));
    expect(pids.length).toBe(6); // (good once, bad twice: a leader and its sleep each)
    for (const p of pids) await gone(Number(p));
    expect(pids.filter((p) => existsSync(join(pgids, `chrome-${p}`)))).toEqual([]);
  }, 30_000);

  // (Stage 9.4a, D446: the old probe tried --no-sandbox after any failed first run, so one start that failed for another
  // reason — a crash, a profile it could not take (exit 21) — ran every check of that server run without Chrome's
  // sandbox, and the line kept nothing of what it said; these were false, run twice, with no stderr in the line)
  test("a first run that fails without saying its sandbox did not start: not known, --no-sandbox never tried, what it said in the line", async () => {
    const crashes = fake("crashes", `case "$*" in *--no-sandbox*) ${html};; *) echo "[1:1:FATAL:chrome/browser/x.cc:9] Check failed: started, ${`ghp_${"c3D4".repeat(9)}`}" >&2; exit 133;; esac`);
    const singleton = fake("singleton", `case "$*" in *--no-sandbox*) ${html};; *) echo "Failed to create a ProcessSingleton for your profile directory. Aborting now" >&2; exit 21;; esac`);
    const logs: string[] = [];
    const log = (l: string) => logs.push(l);
    expect(await Promise.all([chromeSandbox(crashes, { pgids, log }), chromeSandbox(singleton, { pgids, log })])).toEqual([undefined, undefined]);
    const runs = (f: string) => readFileSync(`${f}.log`, "utf8").trim().split("\n");
    expect([runs(crashes).length, runs(singleton).length, [...runs(crashes), ...runs(singleton)].some((l) => l.includes("--no-sandbox"))]).toEqual([1, 1, false]);
    expect(logs.sort()).toEqual([
      "chrome: its sandbox probe gave no answer (exit 133, not its sandbox): the server's checks run no browser for now; its stderr ended: [1:1:FATAL:chrome/browser/x.cc:9] Check failed: started, [REDACTED]",
      "chrome: its sandbox probe gave no answer (exit 21, not its sandbox): the server's checks run no browser for now; its stderr ended: Failed to create a ProcessSingleton for your profile directory. Aborting now",
    ]);
  });

  // (Stage 9.3o: a probe that prints nothing and hangs cannot be answered; what its Chrome said on stderr goes in the
  // log line, masked and cut to its end — before, the line said "timed out" only. Stage 9.4a: and what was in its group
  // at the time limit, each process's --type (or name), state and kernel wait — a Chrome whose zygote is stopped hangs
  // so, printing nothing (seen with a real Chrome: 40 s, no page); before, nothing in the line said which)
  test("a probe that hangs before the page: not known, and the log line names its processes then and ends with its Chrome's stderr, masked, its end kept", async () => {
    const token = `ghp_${"a1B2".repeat(9)}`;
    const stalls = fake("stalls", `echo "${"x".repeat(400)} [zygote] waiting for the renderer, ${token}" >&2; sleep 30`);
    const quiet = fake("quiet", `sh -c 'kill -STOP $$' zygote --type=zygote --user-data-dir=/secret/path &\nsleep 30`);
    const logs: string[] = [];
    const log = (l: string) => logs.push(l);
    expect([await chromeSandbox(stalls, { pgids, log, timeoutMs: 300 }), await chromeSandbox(quiet, { pgids, log, timeoutMs: 1000 })]).toEqual([undefined, undefined]);
    const [s, q] = logs;
    expect(s!).toMatch(/^chrome: its sandbox probe gave no answer \(timed out\): the server's checks run no browser for now; its processes then: stalls S\/\w+, sleep S\/\w+; its stderr ended: /);
    expect([s!.includes("[zygote] waiting for the renderer, [REDACTED"), s!.includes(token), s!.includes("x".repeat(400)), s!.includes("\n")]).toEqual([true, false, false, false]);
    expect(q).toMatch(/^chrome: its sandbox probe gave no answer \(timed out\): the server's checks run no browser for now; its processes then: quiet S\/\w+, zygote T\/\w+, sleep S\/\w+; its stderr was empty$/);
    expect(q!.includes("secret")).toBe(false);
  }, 30_000);

  test("a run's TMPDIR is removed, and again when something writes in it after (a Chrome ending after its runner)", async () => {
    const t = chromeTmp("droptest");
    writeFileSync(join(t, "a"), "x");
    const late = setTimeout(() => { try { mkdirSync(t); writeFileSync(join(t, "late"), "x"); } catch {} }, 100);
    dropChromeTmp(t);
    expect(existsSync(t)).toBe(false);
    await poll("the late write", () => existsSync(join(t, "late")), { ms: 3000 });
    await poll("the late write removed (the retry at 500 ms)", () => !existsSync(t), { ms: 3000 });
    clearTimeout(late);
  });

  // (a page's fetch, image, navigation and a WebRTC STUN request to loopback: through the wrapper none arrives; the
  // same page in Chrome without the flags reaches the server four ways, so the page did ask)
  test.skipIf(!CHROME)("the wrapper's Chrome reaches no network: nothing of a page's fetch, image, navigation or STUN arrives (without the flags all do)", async () => {
    const hits: string[] = [];
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) { hits.push(new URL(req.url).pathname); return new Response("ok"); } });
    const udp = createSocket("udp4");
    await new Promise<void>((r) => udp.bind(0, "127.0.0.1", () => r()));
    udp.on("message", () => hits.push("/udp"));
    const uport = (udp.address() as AddressInfo).port;
    const wrapper = chromeWrapper(run, "/opt/google/chrome/chrome");
    const open = async (how: "wrapper" | "raw") => {
      const t = chromeTmp("nettest");
      writeFileSync(join(t, "p.html"), `<html><body><script>
        fetch("http://127.0.0.1:${srv.port}/${how}-fetch").catch(() => {});
        new Image().src = "http://localhost:${srv.port}/${how}-img";
        const pc = new RTCPeerConnection({ iceServers: [{ urls: "stun:127.0.0.1:${uport}" }] });
        pc.createDataChannel("x"); pc.createOffer().then((o) => pc.setLocalDescription(o));
        setTimeout(() => { location.href = "http://127.0.0.1:${srv.port}/${how}-nav"; }, 300);
      </script></body></html>`);
      const h = hostSpawn({ argv: [how === "wrapper" ? wrapper : "/opt/google/chrome/chrome", "--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(t, "profile")}`, `file://${join(t, "p.html")}`], env: { PATH: "/usr/bin:/bin", HOME: t, TMPDIR: t }, cwd: t, pgids, tag: "nettest" });
      return { h, t };
    };
    const runs = [await open("raw"), await open("wrapper")];
    try {
      await poll("the raw Chrome's four requests", () => ["/raw-fetch", "/raw-img", "/raw-nav", "/udp"].every((x) => hits.includes(x)), { ms: 15_000 });
      await Bun.sleep(1000); // (a negative check: the wrapper's Chrome ran the same page as long)
      expect(hits.filter((x) => x.startsWith("/wrapper"))).toEqual([]);
      const udpBefore = hits.filter((x) => x === "/udp").length;
      for (const r of runs.slice(0, 1)) { r.h.kill(); await r.h.proc.exited; }
      await Bun.sleep(500);
      expect(hits.filter((x) => x === "/udp").length).toBe(udpBefore); // (the STUN requests were the raw Chrome's)
    } finally {
      for (const r of runs) { r.h.kill(); await r.h.proc.exited; r.h.release(); rmSync(r.t, { recursive: true, force: true }); }
      srv.stop(true); udp.close();
    }
  }, 30_000);
});

describe("an Archify request's file, written by the server (Stage 6.3g, src/features/archify.ts writeRequestFile)", () => {
  test("a link left in the request's folder is replaced, never followed; a request's folder that is a link, a bad name or file: refused", () => {
    const dir = join(tmp, "archify-dir"), outside = join(tmp, "outside.txt");
    mkdirSync(join(dir, "req"), { recursive: true });
    writeFileSync(outside, "keep");
    symlinkSync(outside, join(dir, "req", "candidate.json"));
    expect(writeRequestFile(dir, "req", "candidate.json", "{}")).toBeUndefined();
    expect([readFileSync(outside, "utf8"), lstatSync(join(dir, "req", "candidate.json")).isFile(), readFileSync(join(dir, "req", "candidate.json"), "utf8")]).toEqual(["keep", true, "{}"]);
    expect(writeRequestFile(dir, "new-req", "candidate.archify.md", "# x")).toBeUndefined();
    expect([statSync(join(dir, "new-req")).mode & 0o777, readFileSync(join(dir, "new-req", "candidate.archify.md"), "utf8")]).toEqual([0o700, "# x"]);
    mkdirSync(join(tmp, "elsewhere"), { recursive: true });
    symlinkSync(join(tmp, "elsewhere"), join(dir, "linked"));
    expect(writeRequestFile(dir, "linked", "candidate.json", "{}")).toBe("the request's folder is not a folder");
    expect(readdirSync(join(tmp, "elsewhere"))).toEqual([]);
    for (const [n, f] of [["../up", "candidate.json"], ["Up", "candidate.json"], ["req", "other.json"], ["req", "../x"]]) expect(writeRequestFile(dir, n!, f!, "x")).toBe("not a request's file");
    expect(readdirSync(join(dir, "req"))).toEqual(["candidate.json"]); // (no temporary file left)
  });

  // (review: Archify's --repo-root git, explainer/sources.mjs, sets no environment of its own, and the repository's
  // config is the agent's: a promisor remote would fetch, running its upload-pack, on the host)
  test("Archify's git reads objects only: a promisor remote's upload-pack never runs with its environment (without it, it does)", () => {
    const a = join(tmp, "promisor-a"), b = join(tmp, "promisor-b"), marker = join(tmp, "promisor-ran"), pack = join(tmp, "promisor-pack");
    for (const d of [a, b]) mkdirSync(d, { recursive: true });
    gitIn(a, ["init", "-q", "-b", "main"]);
    writeFileSync(join(a, "f"), "x\n");
    gitIn(a, ["add", "f"]);
    gitIn(a, ["commit", "-qm", "one"]);
    const sha = gitIn(a, ["rev-parse", "HEAD"]).trim();
    writeFileSync(pack, `#!/bin/sh\ntouch '${marker}'\nexec git-upload-pack "$@"\n`);
    chmodSync(pack, 0o755);
    gitIn(b, ["init", "-q"]);
    for (const [k, v] of [["core.repositoryformatversion", "1"], ["extensions.partialClone", "origin"], ["remote.origin.url", a], ["remote.origin.promisor", "true"], ["remote.origin.uploadpack", pack]]) gitIn(b, ["config", k!, v!]);
    const ask = (env: Record<string, string>) => Bun.spawnSync(["git", "--no-replace-objects", "-C", b, "rev-parse", "--verify", `${sha}^{commit}`], { env: { PATH: "/usr/bin:/bin", HOME: tmp, ...env } });
    expect([ask(ARCHIFY_GIT_ENV).exitCode !== 0, existsSync(marker)]).toEqual([true, false]);
    expect(archifyRunEnv("/h", "/t", "/c")).toMatchObject({ ...ARCHIFY_GIT_ENV, HOME: "/h", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/c" }); // (Stage 7.9h, D413: the shared cache)
    expect([ask({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }).exitCode, existsSync(marker)]).toEqual([0, true]);
  });
});

// (Stage 7.8e: the push, Archify and design tests that were here are asserted where those features are tested —
// tests/push-http.test.ts "a first target", tests/archify-tool.test.ts (the Chrome server's finalize), tests/design-tool.test.ts
// "/skill:design opens it"; the server without bwrap's log lines are asserted in the bash test below)
describe("a project on the host (Stage 6.3f, D349)", () => {
  const home = join(tmp, "home"), repo = join(tmp, "repo");
  let s: Srv, c: Client, pid = "";
  beforeAll(async () => {
    mkdirSync(repo, { recursive: true });
    s = await startServer({ home });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: repo });
    expect(p.status).toBe(201);
    pid = String(p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); });

  // (Stage 6.4a, D351) every local project runs on this computer (Stage 6.5a, D353: the host mode's switch is gone)
  test("a project runs its bash, file tools, \"!cmd\" and the server's git on this computer", async () => {
    const plain = join(tmp, "plain");
    mkdirSync(plain, { recursive: true });
    gitIn(plain, ["init", "-q", "-b", "main"]);
    writeFileSync(join(plain, "tracked.md"), "one\n");
    gitIn(plain, ["add", "-A"]);
    gitIn(plain, ["commit", "-qm", "init"]);
    const p = await c.post("/api/projects", { path: plain });
    expect(p.status).toBe(201);
    const id = String((await c.post("/api/sessions", { projectId: p.j.id })).j.id);
    const [b] = await runTools(c, id, `STUB_TOOL:bash ${JSON.stringify({ command: "readlink /proc/self/ns/pid; echo \"HOME=$HOME\"; pwd; hostname" })}`);
    const out = String(b.output);
    expect([b.status, out.includes(readlinkSync("/proc/self/ns/pid")), out.includes(`HOME=${hostHomeOf(home)}`), out.includes(plain), out.includes("piayn-sandbox")]).toEqual(["done", true, true, true, false]);
    const [w] = await runTools(c, id, `STUB_TOOL:write ${JSON.stringify({ path: "tracked.md", content: "two\n" })}`);
    expect([w.status, readFileSync(join(plain, "tracked.md"), "utf8")]).toEqual(["done", "two\n"]);
    // the server's own git (the tree's change marks) and "!cmd" (the session's shell, src/shell.ts)
    const st = await c.get(`/api/sessions/${id}/tree/status`);
    expect([st.status, st.j.git, st.j.files]).toEqual([200, true, [{ path: "tracked.md", status: "M" }]]);
    expect((await c.post(`/api/sessions/${id}/shell`, { command: "readlink /proc/self/ns/pid", context: false })).status).toBe(202);
    const card = await pollState(c, id, (x) => !x.shell && (x.items ?? []).find((i: any) => i.type === "shell" && i.status === "done"), { what: "the !cmd card" });
    expect([card.code, card.output]).toEqual([0, `${readlinkSync("/proc/self/ns/pid")}\n`]);
    // (Stage 6.4e: a server needs no bwrap: before, "bubblewrap (bwrap) is not usable here; refusing to run tools unsandboxed")
    expect(s.log()).not.toContain("orphaned sandbox"); // (Stage 7.0c, D376: no reaper of old sandboxes any more)
    expect(s.log()).not.toContain("warning: no /usr/bin/set"); // (Stage 6.4i: setsid and setpriv are here)
  }, 60_000);

  // (Stage 6.4b, D351) one pool of file helpers on this computer: PiP's own uploads and the Archify viewer too
  test("PiP's own uploads and the Archify viewer go through the server's file helpers on this computer", async () => {
    const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
    const pip = String((await c.post("/api/pip/open", {})).j.id);
    const up = await c.post(`/api/sessions/${pip}/uploads`, { name: "shot.png", data: PNG });
    expect([up.status, up.j.path]).toEqual([201, `uploads/${pip}/shot.png`]);
    expect((await fetch(`${s.base}/api/sessions/${pip}/uploads/shot.png`)).status).toBe(200);
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const folder = join(home, "data", "archify", id);
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, "a.md"), "# the artifact\n");
    const v = await c.get(`/api/sessions/${id}/view?path=${encodeURIComponent(join(folder, "a.md"))}`);
    expect([v.status, v.j.text]).toEqual([200, "# the artifact\n"]);
  }, 60_000);
});
