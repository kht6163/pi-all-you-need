// Design mode's self-check pieces (Stage 4.0e, D189; src/design/check.ts, mounts.ts, tool.ts, runner/check-runner.mjs):
// the page copy gets the canvas's CSP first; the runner's output is read back with only known fields, cut, masked,
// without the run folder's path and with the server's own verdict; the card's designCall keeps only what it may show;
// the runner's environment (Stage 6.3h: on the host, the server's Chrome wrapper, --no-sandbox only when Chrome's own
// sandbox does not start); the runner itself (run here on the host, skipped without Chrome) passes a clean page and
// fails one that throws, loads from outside or is too wide, and leaves no Chrome process or file behind (Stage 5.8f);
// it lets nothing but its page's own URL through (Stage 6.3h: a page that goes to another file or address shows
// Chrome's error page, a blocked request, and nothing arrives), and killed by the launcher it takes its Chrome along.
// Run: bun test tests/design-check.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromeDir } from "../src/archify.ts";
import { builtinPath } from "../src/confined-env.ts";
import { CHECK_CSP, readRunnerOutput, withCheckCsp } from "../src/design/check.ts";
import { designRunEnv, designSkills, DESIGN_SKILL_MOUNT } from "../src/design/mounts.ts";
import { chromeTmp, chromeWrapper } from "../src/host-chrome.ts";
import { hostRun } from "../src/host-launch.ts";
import { checkText, designCall } from "../src/design/tool.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-check-");
const RUNNER = join(import.meta.dir, "..", "src", "design", "runner", "check-runner.mjs");
const chrome = chromeDir();

describe("the check's pieces", () => {
  test("withCheckCsp: the meta first (before a head script, inside <html>, a page without elements at the end)", () => {
    const meta = `<meta http-equiv="Content-Security-Policy" content="${CHECK_CSP}">`;
    expect(withCheckCsp("<!doctype html><html><head><script>x</script></head></html>")).toBe(`<!doctype html><html>${meta}<head><script>x</script></head></html>`);
    expect(withCheckCsp("<script>x</script><p>a</p>")).toBe(`${meta}<script>x</script><p>a</p>`);
    expect(withCheckCsp("<!doctype html>")).toBe(`<!doctype html>${meta}`);
    expect(CHECK_CSP).toContain("connect-src 'none'");
    expect(CHECK_CSP).not.toContain("sandbox");
  });

  test("readRunnerOutput: known fields of the sizes asked for, cut, without the run folder; the server's verdict", () => {
    const run = "/data/design/7/work/run";
    const out = JSON.stringify({
      status: "pass", extra: 1,
      viewports: [
        { size: "390x844", shot: "390x844.png", errors: [`uncaught: boom at file://${run}/page.html:1:2`, 5], blocked: [], overflow: ["div.a (right edge 900 px)"], pids: 3, duplicatePids: ["x"], lowContrast: -1, evil: "<b>" },
        { size: "1280x800", shot: "../../etc/passwd", errors: ["x".repeat(1000)], blocked: [], overflow: [], pids: 1, duplicatePids: [], lowContrast: 2 },
        { size: "820x1180", errors: [], blocked: [], overflow: [] },
      ],
    });
    const r = readRunnerOutput(`noise ${out}`, ["390x844", "1280x800"], run)!;
    expect(r.status).toBe("fail"); // (the runner said pass; the server counts what it kept)
    expect(r.viewports.map((v) => v.size)).toEqual(["390x844", "1280x800"]);
    expect(r.viewports[0]).toEqual({ size: "390x844", shot: "390x844.png", errors: ["uncaught: boom at page.html:1:2"], blocked: [], overflow: ["div.a (right edge 900 px)"], pids: 3, duplicatePids: ["x"], lowContrast: 0 });
    expect([r.viewports[1]!.shot, r.viewports[1]!.errors[0]!.length]).toEqual([undefined, 300]);
    expect(readRunnerOutput(JSON.stringify({ status: "pass", viewports: [{ size: "390x844", errors: [], blocked: [], overflow: [] }] }), ["390x844"], run)?.status).toBe("pass");
    // a size the runner did not report: fail
    expect(readRunnerOutput(JSON.stringify({ status: "pass", viewports: [] }), ["390x844"], run)?.status).toBe("fail");
    // (Stage 4.2c) the design system's note: numbers and at most 5 cut lines; anything else of it dropped
    const sys = readRunnerOutput(JSON.stringify({ status: "pass", viewports: [{ size: "390x844", errors: [], blocked: [], overflow: [], system: { colors: 3, offColors: -1, first: ["a", 7, "x".repeat(400), "b", "c", "d", "e", "f"], extra: 1 } }] }), ["390x844"], run)!;
    expect(sys.viewports[0]!.system).toEqual({ colors: 3, offColors: 0, first: ["a", "x".repeat(300), "b", "c", "d"] });
    expect(readRunnerOutput(JSON.stringify({ status: "skipped", reason: "no browser", viewports: [] }), ["390x844"], run)).toEqual({ status: "skipped", reason: "no browser", viewports: [] });
    for (const bad of ["", "not json", JSON.stringify({ status: "great" }), "[1]"]) expect(readRunnerOutput(bad, ["390x844"], run)).toBeUndefined();
  });

  test("designCall keeps what the card shows; checkText of a skipped check", () => {
    expect(designCall({ design: { action: "save", design: "h-plans", name: "plans", version: 2, added: true, check: { status: "pass", errors: 0, blocked: 1, overflow: -3, x: 1 }, extra: 1 } }))
      .toEqual({ action: "save", design: "h-plans", name: "plans", version: 2, added: true, check: { status: "pass", errors: 0, blocked: 1, overflow: 0 } });
    expect(designCall({ design: { action: "check", design: "h-plans", name: "plans", version: 1, check: { status: "great" } } })).toEqual({ action: "check", design: "h-plans", name: "plans", version: 1 });
    for (const d of [undefined, {}, { design: { action: "drop", design: "h-a", name: "a", version: 1 } }, { design: { action: "save", design: "a-a", name: "a", version: 1 } }, { design: { action: "save", design: "h-..", name: "..", version: 1 } }, { design: { action: "save", design: "h-a", name: "a", version: 0 } }]) expect(designCall(d)).toBeUndefined();
    expect(checkText({ status: "skipped", reason: "no browser", viewports: [] })).toBe("Check: skipped (no browser). The page was not rendered; read it over for errors yourself.");
  });

  test("the check's environment on the host; the skill only while the switch is on, its references read from the host copy (Stage 6.4e: no mounts)", () => {
    expect(designSkills(() => false)).toEqual([]);
    expect(designSkills((id) => id === "design")).toEqual([{ dir: expect.stringMatching(/src\/design\/skill$/), mount: DESIGN_SKILL_MOUNT }]);
    expect(readFileSync(join(designSkills(() => true)[0]!.dir, "SKILL.md"), "utf8")).toContain("disable-model-invocation: true");
    // (Stage 4.2a) start from what exists; a screen of the project is redesigned from itself, v1 as it is today
    const skill = readFileSync(join(designSkills(() => true)[0]!.dir, "SKILL.md"), "utf8");
    for (const s of ["2. Start from what exists", "## A screen that exists", "**Version 1 is the screen as it is today**", "save it under a new `name`"]) expect(skill).toContain(s);
    // (Stage 6.3h) the check's whole environment on the host: the wrapper, --no-sandbox only when Chrome's own does not start;
    // (Stage 7.9h, D413) bun's transpiler cache the server's one shared folder, not the session's HOME
    const base = { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin", HOME: "/h", LANG: "C.UTF-8", TERM: "dumb", TZ: process.env.TZ ?? "Asia/Seoul", TMPDIR: "/t", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "/c", DESIGN_CHROME: "/run/chrome-host" };
    expect(designRunEnv("/h", "/t", { path: "/run/chrome-host", sandbox: true }, "/c")).toEqual(base);
    expect(designRunEnv("/h", "/t", { path: "/run/chrome-host", sandbox: false }, "/c")).toEqual({ ...base, DESIGN_CHROME_NO_SANDBOX: "1" });
    // (Stage 6.3h) the skill's references are read from the host copy at the mount (a host-mode or SSH project has none there)
    const skillDir = designSkills(() => true)[0]!.dir;
    expect(builtinPath(`${DESIGN_SKILL_MOUNT}/references/design-system.md`, "/")).toEqual({ host: join(skillDir, "references", "design-system.md"), pkg: skillDir, mount: DESIGN_SKILL_MOUNT });
    expect(builtinPath(`${DESIGN_SKILL_MOUNT}/../home/x`, "/")).toBeUndefined();
    expect(builtinPath(`${DESIGN_SKILL_MOUNT}x/SKILL.md`, "/")).toBeUndefined();
  });
});

describe("the runner", () => {
  // (Stage 5.8f) each run gets its own temp folder (Chrome's profile and its singleton folder go there) and HOME, as
  // designRunEnv gives a run on the host; `left` is what a run left in the temp folder, the processes whose command
  // line names it and what the folder holds after 500 ms more
  // (Stage 7.8e: a run is asynchronous, so a test's runs go at once)
  const runner = async (page: string, env: Record<string, string>) => {
    const dir = join(tmp, `r${Math.random().toString(36).slice(2)}`), t = join(dir, "tmp");
    mkdirSync(t, { recursive: true });
    mkdirSync(join(dir, "home"));
    writeFileSync(join(dir, "page.html"), withCheckCsp(page));
    const p = Bun.spawn(["/usr/local/bin/bun", RUNNER, "--page", join(dir, "page.html"), "--out", join(dir, "out"), "--viewports", "390x844,1280x800"], { env: { PATH: "/usr/bin:/bin", TMPDIR: t, HOME: join(dir, "home"), ...env }, stdout: "pipe", stderr: "ignore" });
    const stdout = await new Response(p.stdout).text();
    await p.exited;
    const procs = readdirSync("/proc").filter((p) => /^\d+$/.test(p) && (() => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(t); } catch { return false; } })());
    const left = async () => ({ procs, files: readdirSync(t), later: (await Bun.sleep(500), readdirSync(t)) });
    return { dir, out: JSON.parse(stdout), left };
  };
  const clean = { procs: [], files: [], later: [] };
  test("no browser: skipped", async () => {
    expect((await runner("<p>x</p>", {})).out).toEqual({ status: "skipped", reason: "no browser", viewports: [] });
  });
  // (Stage 5.8f) and leaves nothing in its temp folder: it waits for every Chrome process to end before it removes the
  // profile (it killed the browser process alone and removed it at once, and Chrome's other processes then wrote Default/
  // and the singleton folder stayed: two piayn-design-check-* and two .com.google.Chrome.* folders in /tmp per run here)
  // (Stage 6.3h, review; merged here in Stage 7.8e) what a page may use without a request: a blob: image and a blob:
  // worker still pass (the browser's request filter lets them be)
  test.skipIf(!chrome)("a clean page passes with two screenshots, one with a blob: image and worker too; a broken one fails with each item; no Chrome process or file is left", async () => {
    const env = { DESIGN_CHROME: join(chrome ?? "", "chrome"), DESIGN_CHROME_NO_SANDBOX: "1" };
    const [ok, badRun, withBlobs] = await Promise.all([
      runner(`<!doctype html><html><head><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="a">Hi</h1></body></html>`, env),
      runner(`<!doctype html><html><head><style>.w{width:900px}</style></head><body><p data-pid="d">a</p><p data-pid="d" style="color:#ddd">b</p><div class="w">w</div><script>fetch("https://example.com/").catch(()=>{});throw new Error("boom")</script></body></html>`, env),
      runner(`<!doctype html><html><head><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="a">Hi</h1><img id="i" alt=""><script>
      const svg = new Blob(['<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10" fill="#123"/></svg>'], { type: "image/svg+xml" });
      const i = document.getElementById("i"); i.onerror = () => console.error("blob image failed"); i.src = URL.createObjectURL(svg);
      const w = new Worker(URL.createObjectURL(new Blob(["postMessage(1)"], { type: "text/javascript" }))); w.onerror = () => console.error("blob worker failed");
    </script></body></html>`, env),
    ]);
    expect([ok.out.status, ok.out.viewports.map((v: any) => v.shot), ok.out.viewports[0].pids]).toEqual(["pass", ["390x844.png", "1280x800.png"], 1]);
    expect(readFileSync(join(ok.dir, "out", "390x844.png")).subarray(1, 4).toString()).toBe("PNG");
    expect([withBlobs.out.status, withBlobs.out.viewports.map((v: any) => [v.errors, v.blocked])]).toEqual(["pass", [[[], []], [[], []]]]);
    expect(await Promise.all([ok.left(), badRun.left(), withBlobs.left()])).toEqual([clean, clean, clean]);
    const bad = badRun.out;
    const phone = bad.viewports[0];
    expect([bad.status, phone.errors[0], phone.blocked.length, phone.overflow, phone.duplicatePids, phone.lowContrast]).toEqual(["fail", expect.stringContaining("uncaught: Error: boom"), 1, ["div.w (right edge 908 px)"], ["d"], 1]);
    expect(bad.viewports[1].overflow).toEqual([]);
  }, 60000);

  // (Stage 6.3h) on the host the page could reach any file the server's account reads and any address: the runner lets
  // only its page's own URL through. The secret page next to it holds four data-pid elements: had the navigation to it
  // loaded, the measurement would count them; a loopback server would see the fetch and the navigation.
  test.skipIf(!chrome)("nothing but the page itself: a navigation to another file and a request to an address are blocked, nothing arrives", async () => {
    const hits: string[] = [];
    const srv = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch(req) { hits.push(new URL(req.url).pathname); return new Response("ok"); } });
    try {
      const secretDir = join(tmp, "secret");
      mkdirSync(secretDir, { recursive: true });
      writeFileSync(join(secretDir, "s.html"), `<p data-pid="s1">a</p><p data-pid="s2">b</p><p data-pid="s3">c</p><p data-pid="s4">d</p>`);
      const env = { DESIGN_CHROME: join(chrome ?? "", "chrome"), DESIGN_CHROME_NO_SANDBOX: "1" };
      writeFileSync(join(secretDir, "s.js"), "console.error('LEAKED-JS')");
      Bun.spawnSync(["cp", join(import.meta.dir, "..", "public", "icon-192.png"), join(secretDir, "s.png")]);
      const [r, sub, blob] = await Promise.all([
        runner(`<!doctype html><html><body><h1 data-pid="a">x</h1><script>window.open("http://127.0.0.1:${srv.port}/popup"); location.href = "file://${join(secretDir, "s.html")}";</script></body></html>`, env),
        // text before the first element puts the CSP <meta> in the body, where Chrome ignores it: a file's image and
        // script are still refused (Fetch); a blob: document the page opens in its own frame is not measured
        runner(`lead text<img src="file://${join(secretDir, "s.png")}" onload="console.error('LEAKED-IMG')"><script src="file://${join(secretDir, "s.js")}"></script>`, env),
        runner(`<p data-pid="a">x</p><script>location.href = URL.createObjectURL(new Blob(['<p data-pid="b1">1</p><p data-pid="b2">2</p><img src="file://${join(secretDir, "s.png")}">'], { type: "text/html" }));</script>`, env),
      ]);
      const phone = r.out.viewports[0];
      // (measured: the page or Chrome's error page, never the secret page's four)
      expect([r.out.status, phone.pids === 4, phone.blocked.some((b: string) => b.includes("s.html"))]).toEqual(["fail", false, true]);
      expect(phone.shot).toBeUndefined(); // (the page went away from itself: no measurement, no screenshot)
      expect(phone.blocked).toContain("the page went away from itself (file:)"); // (Chrome's error page for that file's URL)
      expect(hits).toEqual([]);
      const all = JSON.stringify(sub.out);
      expect([all.includes("LEAKED"), sub.out.viewports[0].blocked.some((b: string) => b.includes("s.png")), sub.out.status]).toEqual([false, true, "fail"]);
      expect([blob.out.status, blob.out.viewports[0].shot, blob.out.viewports[0].blocked.includes("the page went away from itself (blob:)")]).toEqual(["fail", undefined, true]);
      expect(await Promise.all([r.left(), sub.left(), blob.left()])).toEqual([clean, clean, clean]);
    } finally { srv.stop(true); }
  }, 60000);

  // (Stage 6.3h) the launcher kills the runner's group on the check's time limit: Chrome, in a group of its own, goes with
  // it by its parent-death signal (the server's wrapper)
  test.skipIf(!chrome)("killed by the launcher, the runner takes its Chrome along (the wrapper's parent-death signal)", async () => {
    const dir = join(tmp, "killed"), t = chromeTmp("designtest");
    mkdirSync(join(dir, "home"), { recursive: true });
    mkdirSync(join(tmp, "run"), { recursive: true });
    writeFileSync(join(dir, "page.html"), withCheckCsp("<p>slow</p><script>for (;;) {}</script>"));
    try {
      const wrapper = chromeWrapper(join(tmp, "run"), join(chrome ?? "", "chrome"));
      const named = () => readdirSync("/proc").filter((p) => /^\d+$/.test(p) && (() => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(t); } catch { return false; } })());
      // (Stage 7.8e: the time limit is the moment a Chrome runs on the page, not a fixed 4 s: the run is killed as a
      // time limit kills it, its group — an abort, tests/host-launch.test.ts "a time limit and an abort kill the whole group")
      const ac = new AbortController();
      const run = hostRun({ argv: [process.execPath, RUNNER, "--page", join(dir, "page.html"), "--out", join(dir, "out"), "--viewports", "390x844"], env: designRunEnv(join(dir, "home"), t, { path: wrapper, sandbox: true }, join(dir, "cache")), cwd: dir, pgids: join(tmp, "pgids"), tag: "design", timeoutMs: 20_000, maxBytes: 65536, signal: ac.signal });
      await poll("a Chrome on the page", () => named().length > 1, { ms: 15_000 });
      ac.abort();
      const r = await run;
      expect([r.code, r.timedOut]).toEqual([null, false]);
      await poll("no process names the run's TMPDIR", () => named().length === 0, { ms: 5000, last: named });
    } finally { rmSync(t, { recursive: true, force: true }); }
  }, 30000);
});
