// The server's own programs on this computer (Stage 6.3f, D349; src/host-launch.ts): hostSpawn / hostRun give exactly
// the environment they are given (nothing of the server's), setpriv --pdeathsig KILL first (the program dies with the
// server), its own process group with a group file data/run/pgids/<tag>-<pid> while it runs (the boot reap kills a
// group a dead server left), a group kill on its time limit, an abort, and when the leader exits (what it left behind),
// its output capped. Then a stub server whose bwrap passes only the start probe the server made until Stage 6.4e
// (src/sandbox.ts bwrapAvailable, gone) and logs anything else: push (its jail steps, Stage 6.3f) works with a host-mode project, and nothing asks for bwrap.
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
import { FAKE_GH_TOKEN, gitHttpRemote, gitIn, HTTP_BACKEND, type GitHttpRemote } from "./helpers/git-remote.ts";
import { client, pollState, runTools, type Client } from "./helpers/http.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-host-launch-");
const pgids = join(tmp, "pgids");
mkdirSync(pgids, { recursive: true });
const alive = (pid: number) => { try { return !/^\d+ \(.*\) Z/.test(readFileSync(`/proc/${pid}/stat`, "utf8")); } catch { return false; } };
const gone = (pid: number) => poll(`process ${pid} gone`, () => !alive(pid), { ms: 5000 });
const base = { env: { PATH: "/usr/bin:/bin", LANG: "C.UTF-8" }, cwd: tmp, pgids, tag: "testrun" };
const files = () => readdirSync(pgids).filter((n) => n.startsWith("testrun-"));

describe("hostSpawn and hostRun", () => {
  test("exactly the environment given, setpriv first, its own session and group with a group file while it runs; the output capped", async () => {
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
    expect(hostArgv({ argv: ["/bin/true"], prefix: ["/usr/bin/prlimit", "--nofile=64", "--"] })).toEqual(["/usr/bin/prlimit", "--nofile=64", "--", ...(existsSync(SETPRIV) ? [SETPRIV, "--pdeathsig", "KILL", "--"] : []), "/bin/true"]);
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

  test.skipIf(!existsSync(SETPRIV))("the program dies with the process that started it (setpriv --pdeathsig KILL)", async () => {
    const script = `const { hostSpawn } = await import(${JSON.stringify(join(ROOT, "src", "host-launch.ts"))});
      const h = hostSpawn({ argv: ["/bin/sleep", "30"], env: { PATH: "/usr/bin:/bin" }, cwd: ${JSON.stringify(tmp)}, pgids: ${JSON.stringify(pgids)}, tag: "orphan" });
      console.log(h.proc.pid); await Bun.sleep(30000);`;
    const parent = Bun.spawn([process.execPath, "-e", script], { stdout: "pipe", stderr: "ignore", env: { PATH: "/usr/bin:/bin" } });
    const reader = parent.stdout.getReader();
    let out = "";
    while (!out.includes("\n")) { const { value, done } = await reader.read(); if (done) break; out += new TextDecoder().decode(value); }
    const pid = Number(out.trim());
    // (setpriv has armed the signal once it has exec'd the program)
    await poll("sleep running", () => { try { return readFileSync(`/proc/${pid}/comm`, "utf8") === "sleep\n"; } catch { return false; } });
    parent.kill("SIGKILL");
    await gone(pid);
    reapProcessGroups(pgids); // (its group file, left by the killed parent)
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

  test("the sandbox probe: yes when Chrome starts without --no-sandbox; no only when it fails so and starts with it; not known (no browser, asked again later) when it fails either way or is not there; asked once per wrapper", async () => {
    const fake = (name: string, body: string) => { const p = join(tmp, "fakes", name); mkdirSync(join(tmp, "fakes"), { recursive: true }); writeFileSync(p, `#!/bin/sh\necho "$*" >> ${p}.log\n${body}\n`); chmodSync(p, 0o755); return p; };
    const html = 'echo "<html><head></head><body></body></html>"';
    const good = fake("good", html);
    const bad = fake("bad", `case "$*" in *--no-sandbox*) ${html};; *) echo "No usable sandbox!" >&2; exit 1;; esac`);
    const broken = fake("broken", 'echo "crashed" >&2; exit 1');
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
    // nothing to run (setpriv's 127)
    expect(await chromeSandbox(join(tmp, "fakes", "missing"), { pgids, log })).toBeUndefined();
    expect(logs.at(-1)).toBe("chrome: its sandbox probe gave no answer (exit 127): the server's checks run no browser for now");
    // hostChrome: no Chrome is "none"; an aborted wait is "unknown"
    const was = process.env.PIAYN_ARCHIFY_CHROME;
    try {
      process.env.PIAYN_ARCHIFY_CHROME = "";
      expect(await hostChrome({ runDir: run, pgids })).toBe("none");
      if (CHROME) { delete process.env.PIAYN_ARCHIFY_CHROME; expect(await hostChrome({ runDir: run, pgids, signal: AbortSignal.abort() })).toBe("unknown"); }
    } finally { if (was === undefined) delete process.env.PIAYN_ARCHIFY_CHROME; else process.env.PIAYN_ARCHIFY_CHROME = was; }
  });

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
    expect(archifyRunEnv("/h", "/t", undefined)).toMatchObject(ARCHIFY_GIT_ENV);
    expect([ask({ GIT_CONFIG_NOSYSTEM: "1", GIT_CONFIG_GLOBAL: "/dev/null" }).exitCode, existsSync(marker)]).toEqual([0, true]);
  });
});

// A fake bwrap: the old start probe (its last argument /bin/true) passes, anything else is logged and fails.
const bwrapLog = join(tmp, "bwrap.log");
const fakeBwrap = join(tmp, "bin", "bwrap");
mkdirSync(join(tmp, "bin"), { recursive: true });
writeFileSync(fakeBwrap, `#!/bin/sh\nfor a in "$@"; do last=$a; done\n[ "$last" = /bin/true ] && exit 0\nprintf '%s\\n' "$*" >> '${bwrapLog}'\necho "bwrap is not here (test)" >&2\nexit 97\n`);
chmodSync(fakeBwrap, 0o755);

describe.skipIf(!HTTP_BACKEND)("a server whose bwrap passes only its start probe (Stage 6.3f, D349)", () => {
  const home = join(tmp, "home"), repo = join(tmp, "repo"), cfg = join(tmp, "gh-config"), fakeHome = join(tmp, "fake-home");
  let s: Srv, c: Client, remote: GitHttpRemote, pid = "";
  beforeAll(async () => {
    for (const d of [repo, join(cfg, "fake"), fakeHome]) mkdirSync(d, { recursive: true });
    remote = gitHttpRemote(join(tmp, "remote"));
    remote.repo("acme/api");
    gitIn(repo, ["init", "-q", "-b", "main"]);
    writeFileSync(join(repo, "README"), "api\n");
    gitIn(repo, ["add", "README"]);
    gitIn(repo, ["commit", "-qm", "base"]);
    gitIn(repo, ["push", "-q", remote.path("acme/api"), "main"]);
    gitIn(repo, ["remote", "add", "origin", "https://github.com/acme/api.git"]);
    gitIn(repo, ["checkout", "-qb", "feat"]);
    s = await startServer({ home, env: { HOME: fakeHome, PIAYN_BWRAP: fakeBwrap, PIAYN_GH: join(ROOT, "tests", "fixtures", "fake-gh"), GH_CONFIG_DIR: cfg, GH_TOKEN: undefined, GITHUB_TOKEN: undefined, PIAYN_PUSH_REMOTE: `http://127.0.0.1:${remote.port}/` } });
    c = client(s.base);
    for (const id of ["host-projects", "push"]) expect((await c.post("/api/extensions", { id, on: true })).status).toBe(200);
    // (a project added while host-projects is on runs on this computer: its own git needs no bwrap either)
    const p = await c.post("/api/projects", { path: repo });
    expect([p.status, p.j.sandbox]).toEqual([201, { set: true, active: true }]);
    pid = String(p.j.id);
  }, 60_000);
  afterAll(async () => { await s?.stop(); remote?.stop(); });

  test("push: a preview (its jail steps on the host) and the push land the commit; bwrap was never asked", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    writeFileSync(join(repo, "a.txt"), "one\n");
    gitIn(repo, ["add", "a.txt"]);
    gitIn(repo, ["commit", "-qm", "add a.txt"]);
    const sha = gitIn(repo, ["rev-parse", "HEAD"]).trim();
    const act = (body: unknown) => c.post(`/api/sessions/${id}/push`, body);
    const t1 = await act({ action: "preview" });
    expect(t1.j.preview?.stage).toBe("target");
    const r = await act({ action: "preview", token: t1.j.preview.token, retype: "acme/api" });
    expect([r.status, r.j.preview?.stage, r.j.preview?.sha]).toEqual([200, "ready", sha]);
    const done = await act({ action: "push", token: r.j.preview.token, sha, acks: [] });
    expect(done).toMatchObject({ status: 200, j: { ok: true, pushed: { repo: "acme/api", branch: "feat", sha, newBranch: true } } });
    expect(gitIn(remote.path("acme/api"), ["rev-parse", "refs/heads/feat"]).trim()).toBe(sha);
    expect(s.log()).not.toContain(FAKE_GH_TOKEN);
    expect(existsSync(bwrapLog) ? readFileSync(bwrapLog, "utf8") : "").toBe("");
  }, 60_000);

  // (Stage 6.3g; the host's Chrome when it has one: this test's point is the browser check without bwrap)
  test(`Archify: the archify tool's finalize on the host delivers${CHROME ? ", Chrome's check through the wrapper passes" : ""}; the server's HOME untouched, nothing left running; bwrap never asked`, async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const name = "workflow-host-20261201-100000";
    const args = { type: "workflow", name, candidate: readFileSync(join(ROOT, "vendor", "archify", "examples", "agent-tool-call.workflow.json"), "utf8") };
    const [t] = await runTools(c, id, `/skill:archify STUB_TOOL:archify ${JSON.stringify(args)}`, 120_000);
    const folder = join(home, "data", "archify", id), dir = join(folder, name);
    expect(t.archify).toEqual({ status: CHROME ? "pass" : "skipped", type: "workflow", artifact: join(dir, `${name}.html`), gates: { validate: "pass", deliver: "pass", check: "pass", "browser-check": CHROME ? "pass" : "skipped" }, diagnostics: 0 });
    if (CHROME) {
      expect(JSON.parse(readFileSync(join(dir, `${name}.browser-check.json`), "utf8")).chrome).toEqual({ status: "available", executable: join(home, "data", "run", CHROME_WRAPPER) });
      await waitLog(s, /chrome: its own sandbox (starts here|did not start here)/);
    }
    // (the finalize's bun and Chrome wrote to homes/archify-<id>, never the server's HOME: there only the server's own
    // bun cache, which a push alone makes too)
    expect(readdirSync(fakeHome).filter((n) => n !== ".bun")).toEqual([]);
    expect(readdirSync(join(home, "homes", `archify-${id}`)).filter((n) => n.startsWith(".")).length > 0).toBe(true);
    // nothing of the finalize (bun, Chrome) still runs in the session's folder
    const inFolder = () => readdirSync("/proc").filter((p) => /^\d+$/.test(p)).filter((p) => { try { return readlinkSync(`/proc/${p}/cwd`).startsWith(folder); } catch { return false; } });
    expect(inFolder()).toEqual([]);
    expect(existsSync(bwrapLog) ? readFileSync(bwrapLog, "utf8") : "").toBe("");
  }, 130_000);

  // (Stage 6.3h; the host's Chrome when it has one)
  test(`design: a saved page is checked on the host${CHROME ? " (phone and desktop pass, two screenshots)" : " (no browser: skipped)"}; the design skill's references read at its mount; bwrap never asked`, async () => {
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const page = `<!doctype html><html><head><meta charset="utf-8"><title>Plans</title><style>body{margin:0;font:16px sans-serif;color:#111;background:#fff}</style></head><body><h1 data-pid="hero">Plans</h1></body></html>`;
    const [t] = await runTools(c, id, `/skill:design STUB_TOOL:design ${JSON.stringify({ action: "save", name: "plans", title: "Plans", html: page })}`, 120_000);
    expect([t.status, t.design?.check]).toEqual(["done", { status: CHROME ? "pass" : "skipped", errors: 0, blocked: 0, overflow: 0 }]);
    expect(t.output).toContain(CHROME ? "Check (phone 390x844, desktop 1280x800): pass." : "Check: skipped (no browser)");
    expect(t.images ?? 0).toBe(CHROME ? 2 : 0);
    const [r] = await runTools(c, id, `STUB_TOOL:read ${JSON.stringify({ path: "/run/piayn/design-skill/references/design-system.md" })}`);
    expect([r.status, String(r.output).length > 100]).toEqual(["done", true]);
    expect(existsSync(bwrapLog) ? readFileSync(bwrapLog, "utf8") : "").toBe("");
  }, 130_000);

  // (Stage 6.4a, D351) every local project runs on this computer, whatever the host-mode switch and its setting say
  test("with the host-projects switch off, a project never set off runs its bash, file tools, \"!cmd\" and the server's git on this computer; bwrap never asked", async () => {
    expect((await c.post("/api/extensions", { id: "host-projects", on: false })).status).toBe(200);
    const plain = join(tmp, "plain");
    mkdirSync(plain, { recursive: true });
    gitIn(plain, ["init", "-q", "-b", "main"]);
    writeFileSync(join(plain, "tracked.md"), "one\n");
    gitIn(plain, ["add", "-A"]);
    gitIn(plain, ["commit", "-qm", "init"]);
    const p = await c.post("/api/projects", { path: plain });
    expect([p.status, p.j.sandbox]).toEqual([201, { set: false, active: false, reason: "switch_off" }]);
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
    expect(existsSync(bwrapLog) ? readFileSync(bwrapLog, "utf8") : "").toBe("");
  }, 60_000);

  // (Stage 6.4b, D351) one pool of file helpers on this computer: PiP's own uploads and the Archify viewer too
  test("PiP's own uploads and the Archify viewer go through the server's file helpers on this computer; bwrap never asked", async () => {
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
    expect(existsSync(bwrapLog) ? readFileSync(bwrapLog, "utf8") : "").toBe("");
  }, 60_000);
});

// (Stage 6.4e, D351) the server no longer needs bwrap at all: one with none starts (before: "bubblewrap (bwrap) is not
// usable here; refusing to run tools unsandboxed") and a project's bash runs
describe("a server on a computer without bwrap (Stage 6.4e)", () => {
  let s: Srv | undefined;
  afterAll(async () => { await s?.stop(); });
  test("starts, and a project's bash runs on this computer", async () => {
    s = await startServer({ home: join(tmp, "no-bwrap-home"), seedProject: true, env: { PIAYN_BWRAP: join(tmp, "no-such-bwrap") } });
    const c = client(s.base);
    const id = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    const [b] = await runTools(c, id, `STUB_TOOL:bash ${JSON.stringify({ command: "readlink /proc/self/ns/pid" })}`);
    expect([b.status, String(b.output).trim()]).toEqual(["done", readlinkSync("/proc/self/ns/pid")]);
    await waitLog(s, "startup: killed 0 orphaned sandbox(es) of this home");
    expect(s.log()).not.toContain("warning: no /usr/bin/set"); // (Stage 6.4i: setsid and setpriv are here)
  }, 60_000);
});
