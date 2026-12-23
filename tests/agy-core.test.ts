// The Antigravity CLI's pure parts (Stage 9.5i, D451; src/agy.ts; design .wt/notes/9.5/design-agy.md §2, §5, §8): a
// run's argv (the fixed bash front, the flags only settings choose, -p <task> last, a task never read as a flag), the
// env names exactly, which agy (PIAYN_AGY over the owner's path over PATH's absolute entries), the settings and the
// approval hash, the stream-json parser (also on the fake's own output), the end message and the output report (masked,
// fenced), secrets refused, the lookups' parsers; and the fake agy itself (tests/fixtures/fake-agy).
// Run: bun run t tests/agy-core.test.ts
import { describe, expect, test } from "bun:test";
import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agy.ts";
import type { BgRecord } from "../src/background.ts";
import { registerSecret } from "../src/mask.ts";
import { FAKE_AGY, fakeAgyCalls, fakeAgyDir, fakeAgyQuery } from "./helpers/agy.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
const tmp = tmpHome("piayn-agy-");
const SECRET = "agy-secret-value-0123456789abcdef";
registerSecret(SECRET, "test");
const UUID = "0f0e0d0c-0b0a-4908-8706-050403020100";
const T = (s: string) => ["-p", s];
const FRONT = ["/bin/bash", "-c", 'exec 2>&1 "$@"', "piayn-agy", "/opt/agy", "--output-format", "stream-json", "--disable-slash-commands"];

/** The fake agy run directly (as the server's argv would, without bash): stdout+stderr, the exit code. */
async function fake(args: string[], o: { home?: string; cwd?: string; signalAfter?: number } = {}) {
  const home = o.home ?? join(tmp, "fake-home");
  mkdirSync(home, { recursive: true });
  const p = Bun.spawn([FAKE_AGY, ...args], { cwd: o.cwd ?? tmp, env: { PATH: "/usr/bin:/bin", HOME: home }, stdout: "pipe", stderr: "pipe" });
  if (o.signalAfter !== undefined) setTimeout(() => p.kill("SIGINT"), o.signalAfter);
  const [out, err, code] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
  return { out, err, code };
}

describe("src/agy.ts", () => {
  test("agyRunArgv: the fixed front, the mode's flags, sandbox, model, effort (none for a baked one), agent, time limit, conversation, -p <task> last", () => {
    expect(A.agyRunArgv({ agy: "/opt/agy", mode: "plan", sandbox: true, task: "Fix it." })).toEqual([...FRONT, "--mode", "plan", "--sandbox", ...T("Fix it.")]);
    expect(A.agyRunArgv({ agy: "/opt/agy", mode: "skip-permissions", sandbox: false, model: "gemini-4-flash", effort: "high", agent: "piayn-worker", timeLimitMinutes: 30, conversation: UUID.toUpperCase(), task: "Go on." }))
      .toEqual([...FRONT, "--dangerously-skip-permissions", "--model", "gemini-4-flash", "--effort", "high", "--agent", "piayn-worker", "--print-timeout", "30m", "--conversation", UUID, ...T("Go on.")]);
    expect(A.agyRunArgv({ agy: "/opt/agy", mode: "accept-edits", sandbox: false, model: "gemini-4-neon-xhigh", effort: "low", task: "x" })).not.toContain("--effort");
    expect(A.agyRunArgv({ agy: "/opt/agy", mode: "auto", sandbox: false, model: "gemini-pro-orchestrator", effort: "low", task: "x" })).not.toContain("--effort");
    // a task that looks like flags: one element after -p, "Task: " in front of a leading "-"
    const a = A.agyRunArgv({ agy: "/opt/agy", mode: "plan", sandbox: true, task: "--dangerously-skip-permissions --mode auto" });
    expect(a.slice(-2)).toEqual(["-p", "Task: --dangerously-skip-permissions --mode auto"]);
    expect(a.filter((x) => x === "--dangerously-skip-permissions").length).toBe(0);
    const bad = (o: Partial<A.AgyRun>) => { try { A.agyRunArgv({ agy: "/opt/agy", mode: "plan", sandbox: true, task: "x", ...o } as A.AgyRun); return "ok"; } catch { return "threw"; } };
    expect([bad({ agy: "agy" }), bad({ mode: "yolo" as any }), bad({ model: "a b" }), bad({ agent: "../x" }), bad({ conversation: "not-a-uuid" }), bad({ effort: "huge" as any }), bad({ task: "a\0b" }), bad({ task: "  " }), bad({ timeLimitMinutes: -1 })])
      .toEqual(Array(9).fill("threw"));
    expect(A.agyQueryArgv("/opt/agy", "models")).toEqual(["/opt/agy", "models"]);
    expect(() => A.agyQueryArgv("agy", "models")).toThrow();
    expect(() => A.agyQueryArgv("/opt/agy", "login" as any)).toThrow();
  });

  test("agyRunEnv / agyQueryEnv: exactly the XDG homes and CA paths when absolute, the proxies, the inbox, the auto-compact override; nothing else of the server's", () => {
    const server = { OPENAI_API_KEY: "k", PIAYN_HOME: "/h", GH_TOKEN: "t", NODE_OPTIONS: "--x", XDG_CONFIG_HOME: "/home/u/.cfg", XDG_DATA_HOME: "rel/data", XDG_CACHE_HOME: "/c", HTTPS_PROXY: "http://proxy:3128", no_proxy: "localhost", SSL_CERT_FILE: "/etc/ca.pem", SSL_CERT_DIR: "certs", PATH: "/usr/bin", HOME: "/home/u" };
    expect(A.agyQueryEnv(server)).toEqual({ XDG_CONFIG_HOME: "/home/u/.cfg", XDG_CACHE_HOME: "/c", SSL_CERT_FILE: "/etc/ca.pem", HTTPS_PROXY: "http://proxy:3128", no_proxy: "localhost" });
    const run = A.agyRunEnv({ inbox: "/h/data/antigravity/inbox", autoCompact: "250K" }, server);
    expect(Object.keys(run).sort()).toEqual(["AGY_CLI_AUTO_COMPACT_OVERRIDE", "HTTPS_PROXY", "PIAYN_AGY_INBOX", "SSL_CERT_FILE", "XDG_CACHE_HOME", "XDG_CONFIG_HOME", "no_proxy"]);
    expect(Object.keys(run).every((k) => (A.AGY_RUN_ENV_NAMES as readonly string[]).includes(k))).toBe(true);
    expect(A.agyRunEnv({}, {})).toEqual({});
    expect(() => A.agyRunEnv({ inbox: "inbox" }, {})).toThrow();
    expect(() => A.agyRunEnv({ autoCompact: "5K" }, {})).toThrow();
  });

  test("agyBinary: PIAYN_AGY over everything (a path that does not exist: none); the owner's absolute path; else the first executable agy in PATH's absolute entries", () => {
    const dir = join(tmp, "bin"), rel = join(tmp, "rel");
    for (const d of [dir, rel]) mkdirSync(d, { recursive: true });
    const agy = join(dir, "agy");
    writeFileSync(agy, "#!/bin/sh\n");
    chmodSync(agy, 0o755);
    writeFileSync(join(rel, "agy"), "#!/bin/sh\n");
    chmodSync(join(rel, "agy"), 0o755);
    expect(A.agyBinary("", { PIAYN_AGY: "/nonexistent/x", PATH: dir })).toBeUndefined();
    expect(A.agyBinary("/elsewhere", { PIAYN_AGY: FAKE_AGY })).toBe(FAKE_AGY);
    expect(A.agyBinary(agy, { PATH: "" })).toBe(agy);
    expect(A.agyBinary("relative/agy", { PATH: dir })).toBeUndefined();
    expect(A.agyBinary("", { PATH: `rel:${dir}` })).toBe(agy);
    expect(A.agyBinary("", { PATH: "/nonexistent" })).toBeUndefined();
  });

  test("agySettings: defaults, values checked (an unknown key refused); agySpecHash covers what agy may do, not the model", () => {
    expect(A.agySettings({})).toEqual(A.AGY_DEFAULTS);
    expect(A.AGY_DEFAULTS).toMatchObject({ mode: "plan", sandbox: true, approveEachRun: true, autoResume: true, path: "" });
    const s = A.agySettings({ mode: "accept-edits", model: "gemini-4-flash", effort: "max", timeLimitMinutes: 0, autoCompact: " 40% ", agent: "reviewer" });
    expect(s).toMatchObject({ mode: "accept-edits", model: "gemini-4-flash", effort: "max", timeLimitMinutes: 0, autoCompact: "40%", agent: "reviewer" });
    const why = (raw: unknown) => { try { A.agySettings(raw); return "ok"; } catch (e) { return e instanceof A.AgySettingError ? e.setting : "other"; } };
    expect([why({ path: "agy" }), why({ mode: "yolo" }), why({ sandbox: "yes" }), why({ model: "a b" }), why({ effort: "x" }), why({ timeLimitMinutes: 1.5 }), why({ autoCompact: "10%" }), why({ secret: 1 }), why([])])
      .toEqual(["path", "mode", "sandbox", "model", "effort", "timeLimitMinutes", "autoCompact", "secret", ""]);
    expect([A.autoCompactValue(""), A.autoCompactValue("250000"), A.autoCompactValue("1.5M"), A.autoCompactValue("99K"), A.autoCompactValue("19%")]).toEqual([undefined, "250000", "1.5M", null, null]);
    const h = A.agySpecHash(A.AGY_DEFAULTS);
    expect(h).toMatch(/^[0-9a-f]{64}$/);
    for (const k of ["path", "mode", "sandbox", "approveEachRun", "agent", "useWorker", "autoResume"] as const) {
      const v = { path: "/x/agy", mode: "auto", sandbox: false, approveEachRun: false, agent: "reviewer", useWorker: false, autoResume: false }[k];
      expect(A.agySpecHash({ ...A.AGY_DEFAULTS, [k]: v })).not.toBe(h);
    }
    expect(A.agySpecHash({ ...A.AGY_DEFAULTS, model: "gemini-4-flash", effort: "max", timeLimitMinutes: 5, autoCompact: "40%" })).toBe(h);
  });

  test("agyTextRefusal: empty, too long, NUL, a secret piayn knows, the shapes of common ones (Google may review it)", () => {
    maskingOn();
    expect(A.agyTextRefusal("Fix the tests.", "task")).toBeUndefined();
    expect(A.agyTextRefusal("  ", "task")).toContain("empty");
    expect(A.agyTextRefusal("x".repeat(A.AGY_MAX_TASK + 1), "task")).toContain("at most 30,000");
    expect(A.agyTextRefusal("x".repeat(A.AGY_MAX_STEER + 1), "message")).toContain("at most 4,000");
    expect(A.agyTextRefusal("a\0b", "task")).toContain("NUL");
    expect(A.agyTextRefusal(`use ${SECRET}`, "task")).toContain("a secret value piayn knows");
    const shapes = ["-----BEGIN OPENSSH PRIVATE KEY-----", `ghp_${"a".repeat(36)}`, `hf_${"b".repeat(34)}`, `sk-${"c".repeat(30)}`, `AIza${"d".repeat(35)}`, "AKIAABCDEFGHIJKLMNOP", "xoxb-1234567890-abc", `Bearer ${"e".repeat(30)}`];
    expect(shapes.map((s) => A.agySecretKinds(`x ${s} y`).length)).toEqual(Array(shapes.length).fill(1));
    expect(A.agyTextRefusal(`key ${shapes[3]}`, "message")).toContain("Google may review");
  });

  test("AgyStream on the fake's run: init (conversation, model, agent, permission mode), tools, plan, the result; notices, unknown events, a half line, a masked value inside JSON", async () => {
    const r = await fake(["--output-format", "stream-json", "--mode", "plan", "--model", "gemini-4-flash", "--conversation", UUID, "-p", "Fix it."]);
    expect(r.code).toBe(0);
    const p = A.parseAgyStream(r.out);
    expect(p).toMatchObject({ hasEvents: true, conversationId: UUID, model: "gemini-4-flash", agent: "default", permissionMode: "plan", status: "SUCCESS", response: "Done: Fix it.", numTurns: 1, durationSeconds: 1.5, usage: { input: 1200, output: 300, thinking: 40, cacheRead: 5000, total: 1500 } });
    expect(p.tools.map((t) => [t.name, t.state, t.detail])).toEqual([["run_command", "DONE", "ls"], ["update_steps", "DONE", undefined]]);
    expect(p.activeStep).toBeUndefined();
    const s = new A.AgyStream();
    for (const l of ["\x1b[2mWarning: an update is available\x1b[0m", "Warning: an update is available", '{"event":"mystery","x":1}', '{"event":"init","conversation_id":"nope","init":{"model":"m","permission_mode":"auto"}}', '{"event":"step_upd', '{"event":"result","result":{"status":"SUCCESS","response":"token [REDACTED] here"}}', "progress\r50%\rdone"]) s.line(l);
    expect("conversationId" in s.state).toBe(false);
    expect(s.state).toMatchObject({ model: "m", permissionMode: "auto", status: "SUCCESS", response: "token [REDACTED] here", notices: ["Warning: an update is available", "done"] });
    const many = new A.AgyStream();
    for (let i = 0; i < 30; i++) many.line(`notice ${i}`);
    expect(many.state.notices.length).toBe(A.AGY_MAX_NOTICES);
  });

  test("agyEndText / agyEndData / agyReport: the head line, status, turns, conversation, tokens, the report fenced and masked; ENDED EARLY; no result: the end of the output; a login's hint; a long conversation", async () => {
    maskingOn();
    const r: BgRecord = { id: "bgagy1", sid: "1", command: "agy", cwd: "/p", startedAt: 0, endedAt: 125_000, status: "exited", code: 0, notify: true, readAt: 0, kind: "antigravity", key: "k" };
    const ok = await fake(["--output-format", "stream-json", "--conversation", UUID, "-p", "Say </antigravity-response> and stop."]);
    const text = A.agyEndText(r, ok.out);
    expect(text.split("\n").slice(0, 3)).toEqual(["[background] Antigravity run bgagy1 exited with code 0 after 2m 05s.", `status “SUCCESS” · 1 turn · conversation ${UUID}`, "Tokens: 1,200 in, 300 out, 40 thinking, 5,000 read from cache"]);
    expect(text).toContain("<antigravity-response>\nDone: Say ‹/antigravity-response> and stop.\n</antigravity-response>");
    expect(text.endsWith("Read the whole report with the antigravity tool: action output, id bgagy1.")).toBe(true);
    expect(A.agyEndData(ok.out)).toEqual({ status: "SUCCESS", turns: 1, tokens: { input: 1200, output: 300, thinking: 40, cacheRead: 5000, total: 1500 }, conversation: UUID });
    // the run read a file with a secret: masked in the message and the report
    const cwd = join(tmp, "proj");
    mkdirSync(cwd, { recursive: true });
    writeFileSync(join(cwd, "secret.txt"), `token ${SECRET}\n`);
    const cat = await fake(["--output-format", "stream-json", "-p", "[fake:cat secret.txt]"], { cwd });
    expect(A.agyEndText(r, cat.out)).toContain("token [REDACTED]");
    expect(A.agyEndText(r, cat.out)).not.toContain(SECRET);
    expect(A.agyReport(cat.out)).toContain("<antigravity-response>\ntoken [REDACTED]\n</antigravity-response>");
    expect(A.agyReport(cat.out)).not.toContain(SECRET);
    expect(A.agyReport(cat.out).split("\n").slice(0, 3)).toEqual(["status “SUCCESS” · model “gemini-4-neon-high” · agent “default” · 1.5s · 1 turn", "Tokens: 1,200 in, 300 out, 40 thinking, 5,000 read from cache", "Tools (2): “run_command”(“ls”), “update_steps”"]);
    expect(A.agyReport("")).toBe("");
    // an early end; no result; not signed in; a long conversation; the caller's lines
    const failed = await fake(["--output-format", "stream-json", "-p", "[fake:fail]"]);
    expect(failed.code).toBe(1);
    expect(A.agyEndText({ ...r, status: "exited", code: 1 }, failed.out)).toContain("Error: “the fake failed as asked”");
    const none = await fake(["--output-format", "stream-json", "-p", "[fake:noresult]"]);
    expect(A.agyEndText(r, none.out)).toContain("It ended without a result. The end of its output:\n<antigravity-response>\n");
    const auth = await fake(["--output-format", "stream-json", "-p", "[fake:auth]"]);
    expect([auth.code, A.agyEndText({ ...r, code: 1 }, auth.err)]).toEqual([1, expect.stringContaining("agy is not signed in: the owner runs `agy` once in a terminal")]);
    expect(A.agyEndText(r, ok.out, { chain: { runs: 6, tokens: 10 }, extra: ["The owner wrote: “hurry”"] }).split("\n").slice(-3)).toEqual([
      "This conversation is long (6 runs, 10 tokens): for the next milestone start a new run with a short handoff instead of resuming it.", "The owner wrote: “hurry”", "Read the whole report with the antigravity tool: action output, id bgagy1."]);
    expect(A.agyHead(r)).toBe("[background] Antigravity run bgagy1 exited with code 0 after 2m 05s.");
  });

  test("parseAgyModels / parseAgyAgents / agyVersionLine on the fake's lookups; caps and shapes", async () => {
    maskingOn();
    const m = A.parseAgyModels((await fake(["models"])).out);
    expect(m.map((x) => [x.id, x.family, x.variant, x.orchestrator, x.bakedEffort])).toEqual([
      ["gemini-4-neon-high", "Gemini 4 Neon", "High", false, true], ["gemini-4-neon-low", "Gemini 4 Neon", "Low", false, true],
      ["gemini-4-flash", "Gemini 4 Flash", "", false, false], ["gemini-pro-orchestrator", "Orchestrator", "Pro", true, true]]);
    expect(A.parseAgyAgents((await fake(["agents"])).out)).toEqual([{ id: "piayn-worker", description: "piayn's steer worker" }, { id: "reviewer", description: "Reviews a change" }]);
    expect(A.agyVersionLine((await fake(["--version"])).out)).toBe("agy 0.0.0-fake");
    const lots = Array.from({ length: 300 }, (_, i) => `model-${i}\tLabel ${i} ${SECRET}`).join("\n");
    const capped = A.parseAgyModels(lots);
    expect([capped.length, capped[0]!.label]).toEqual([A.AGY_MAX_ENTRIES, "Label 0 [REDACTED]"]);
    expect(A.parseAgyModels("id\tLabel\n-----\nbad id here\tx\n../x\ty\nok-1  Fine")).toEqual([{ id: "ok-1", label: "Fine", family: "Fine", variant: "", orchestrator: false, bakedEffort: false }]);
    expect(A.parseAgyAgents("Available agents\nname\tdesc\nsolo\n../x\n")).toEqual([{ id: "solo", description: "" }]);
  });

  test("the fake agy: a usage error without stream-json or -p last; SIGINT in a slow run ends it interrupted (exit 130); its log has argv, cwd and env names only; the lookups' controls", async () => {
    expect((await fake(["-p", "x"])).code).toBe(2);
    expect((await fake(["--output-format", "stream-json", "-p", "x", "--mode", "plan"])).code).toBe(2);
    const slow = await fake(["--output-format", "stream-json", "-p", "[fake:slow]"], { signalAfter: 600 });
    expect(slow.code).toBe(130);
    expect(A.parseAgyStream(slow.out)).toMatchObject({ finishedReason: "interrupted", status: "ERROR" });
    expect((await fake(["--output-format", "stream-json", "-p", "[fake:exit 3]"])).code).toBe(3);
    expect(A.parseAgyStream((await fake(["--output-format", "stream-json", "--dangerously-skip-permissions", "-p", "x"])).out).permissionMode).toBe("skip_permissions");
    expect(A.parseAgyStream((await fake(["--output-format", "stream-json", "--mode", "plan", "-p", "[fake:mode auto]"])).out).permissionMode).toBe("auto");
    const home = join(tmp, "logged-home");
    fakeAgyDir(home);
    await fake(["--output-format", "stream-json", "--mode", "plan", "-p", "Do it."], { home, cwd: tmp });
    const calls = fakeAgyCalls(home);
    expect(calls.length).toBe(1);
    expect(calls[0]).toEqual({ argv: ["--output-format", "stream-json", "--mode", "plan", "-p", "Do it."], cwd: tmp, env: expect.arrayContaining(["HOME", "PATH"]), home });
    expect(JSON.stringify(calls)).not.toContain("/usr/bin:/bin");
    fakeAgyQuery(home, "fail");
    const failed = await fake(["models"], { home });
    expect([failed.code, failed.err.split("\n")[0]]).toEqual([1, "Error: could not list them"]);
    fakeAgyQuery(home, "huge");
    expect((await fake(["models"], { home })).out.length).toBeGreaterThan(256 * 1024);
  }, 20000);
});
