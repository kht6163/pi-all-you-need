// Design mode's self-check pieces (Stage 4.0e, D189; src/design/check.ts, mounts.ts, tool.ts, runner/check-runner.mjs):
// the page copy gets the canvas's CSP first; the runner's output is read back with only known fields, cut, masked,
// without the run folder's path and with the server's own verdict; the card's designCall keeps only what it may show;
// no Chrome (PIAYN_ARCHIFY_CHROME="") means no runner env and a skipped answer; the runner itself (run here on the host,
// skipped without Chrome) passes a clean page and fails one that throws, loads from outside or is too wide, and leaves no
// Chrome process or file behind (Stage 5.8f).
// Run: bun test tests/design-check.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { chromeDir } from "../src/archify.ts";
import { CHECK_CSP, readRunnerOutput, withCheckCsp } from "../src/design/check.ts";
import { designBinds, designChromeEnv, designSkills, DESIGN_RUNNER_MOUNT, DESIGN_SKILL_MOUNT } from "../src/design/mounts.ts";
import { checkText, designCall } from "../src/design/tool.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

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

  test("the mounts: the runner and the skill read-only; no Chrome: no runner env; the skill only while the switch is on", () => {
    const binds = designBinds();
    expect(binds.slice(0, 6)).toEqual(["--ro-bind", expect.stringMatching(/src\/design\/runner$/), DESIGN_RUNNER_MOUNT, "--ro-bind", expect.stringMatching(/src\/design\/skill$/), DESIGN_SKILL_MOUNT]);
    expect(designSkills(() => false)).toEqual([]);
    expect(designSkills((id) => id === "design")).toEqual([{ dir: expect.stringMatching(/src\/design\/skill$/), mount: DESIGN_SKILL_MOUNT }]);
    expect(readFileSync(join(designSkills(() => true)[0]!.dir, "SKILL.md"), "utf8")).toContain("disable-model-invocation: true");
    // (Stage 4.2a) start from what exists; a screen of the project is redesigned from itself, v1 as it is today
    const skill = readFileSync(join(designSkills(() => true)[0]!.dir, "SKILL.md"), "utf8");
    for (const s of ["2. Start from what exists", "## A screen that exists", "**Version 1 is the screen as it is today**", "save it under a new `name`"]) expect(skill).toContain(s);
    const was = process.env.PIAYN_ARCHIFY_CHROME;
    process.env.PIAYN_ARCHIFY_CHROME = "";
    try { expect(designChromeEnv()).toBeUndefined(); } finally { if (was === undefined) delete process.env.PIAYN_ARCHIFY_CHROME; else process.env.PIAYN_ARCHIFY_CHROME = was; }
    if (chrome) expect(designChromeEnv()).toEqual({ DESIGN_CHROME: join(chrome, "chrome"), DESIGN_CHROME_NO_SANDBOX: "1" });
  });
});

describe("the runner", () => {
  // (Stage 5.8f) each run gets its own temp folder (Chrome's profile and its singleton folder go there) and HOME, as in
  // the sandbox; `left` is what a run left in the temp folder, the processes whose command line names it and what the
  // folder holds after 500 ms more
  const runner = (page: string, env: Record<string, string>) => {
    const dir = join(tmp, `r${Math.random().toString(36).slice(2)}`), t = join(dir, "tmp");
    mkdirSync(t, { recursive: true });
    mkdirSync(join(dir, "home"));
    writeFileSync(join(dir, "page.html"), withCheckCsp(page));
    const r = Bun.spawnSync(["/usr/local/bin/bun", RUNNER, "--page", join(dir, "page.html"), "--out", join(dir, "out"), "--viewports", "390x844,1280x800"], { env: { PATH: "/usr/bin:/bin", TMPDIR: t, HOME: join(dir, "home"), ...env } });
    const procs = readdirSync("/proc").filter((p) => /^\d+$/.test(p) && (() => { try { return readFileSync(`/proc/${p}/cmdline`, "utf8").includes(t); } catch { return false; } })());
    const left = async () => ({ procs, files: readdirSync(t), later: (await Bun.sleep(500), readdirSync(t)) });
    return { dir, out: JSON.parse(r.stdout.toString()), left };
  };
  const clean = { procs: [], files: [], later: [] };
  test("no browser: skipped", () => {
    expect(runner("<p>x</p>", {}).out).toEqual({ status: "skipped", reason: "no browser", viewports: [] });
  });
  // (Stage 5.8f) and leaves nothing in its temp folder: it waits for every Chrome process to end before it removes the
  // profile (it killed the browser process alone and removed it at once, and Chrome's other processes then wrote Default/
  // and the singleton folder stayed: two piayn-design-check-* and two .com.google.Chrome.* folders in /tmp per run here)
  test.skipIf(!chrome)("a clean page passes with two screenshots; a broken one fails with each item; no Chrome process or file is left", async () => {
    const env = { DESIGN_CHROME: join(chrome ?? "", "chrome"), DESIGN_CHROME_NO_SANDBOX: "1" };
    const ok = runner(`<!doctype html><html><head><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="a">Hi</h1></body></html>`, env);
    expect([ok.out.status, ok.out.viewports.map((v: any) => v.shot), ok.out.viewports[0].pids]).toEqual(["pass", ["390x844.png", "1280x800.png"], 1]);
    expect(readFileSync(join(ok.dir, "out", "390x844.png")).subarray(1, 4).toString()).toBe("PNG");
    expect(await ok.left()).toEqual(clean);
    const badRun = runner(`<!doctype html><html><head><style>.w{width:900px}</style></head><body><p data-pid="d">a</p><p data-pid="d" style="color:#ddd">b</p><div class="w">w</div><script>fetch("https://example.com/").catch(()=>{});throw new Error("boom")</script></body></html>`, env);
    expect(await badRun.left()).toEqual(clean);
    const bad = badRun.out;
    const phone = bad.viewports[0];
    expect([bad.status, phone.errors[0], phone.blocked.length, phone.overflow, phone.duplicatePids, phone.lowContrast]).toEqual(["fail", expect.stringContaining("uncaught: Error: boom"), 1, ["div.w (right edge 908 px)"], ["d"], 1]);
    expect(bad.viewports[1].overflow).toEqual([]);
  }, 60000);
});
