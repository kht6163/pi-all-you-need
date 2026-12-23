// PIAYN_HOME rules (init, --import-pi, empty values), the single-instance lock, CLI and bind refusals, DNS
// timeout, rotating log, --thinking, and the Stage 1.5 regressions (thinking guard, partials, binary reader, login token).
// Run: bun test tests/unit-home.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { acquireLock, LockHeld } from "../src/lock.ts";
import { maskExec, registerSecret } from "../src/mask.ts";
import { maskingModels, needsThinkingOff } from "../src/models.ts";
import { rotatingLog } from "../src/logfile.ts";
import { hostHelperPool } from "../src/fs-pool.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { piaynCli, spawnServe, startServer } from "./helpers/server.ts";
import { testRunner } from "./helpers/runner.ts";
import { literalsIn } from "./helpers/ts-calls.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

// Port for the `cli(["serve", ...])` checks that are refused before they serve: PIAYN_TEST_PORT if set, else 0, which
// probes no port (a picked one could be taken by a parallel test worker, and the refusal would turn into exit 4).
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || 0;
const tmp = tmpHome("piayn-qa-");
const BUN = process.execPath;
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, env, tmp);
// A project exactly like the server's (tests/helpers/runner.ts testRunner): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, sh, helperJs, shell } = await testRunner(tmp);

describe("PIAYN_HOME", () => {
  test("precedence --home > PIAYN_HOME > ~/.piayn, realpath-normalized, created 700", () => {
    const envHome = join(tmp, "envhome");
    const cliHome = join(tmp, "clihome");
    const r1 = cli(["init", "--home", cliHome], { PIAYN_HOME: envHome });
    expect(r1.out).toContain(`PIAYN_HOME: ${cliHome}`);
    expect(existsSync(envHome)).toBe(false);
    const r2 = cli(["init"], { PIAYN_HOME: envHome });
    expect(r2.out).toContain(`PIAYN_HOME: ${envHome}`);
    expect(mode(envHome)).toBe("700");
    // relative path + symlink are normalized
    mkdirSync(join(tmp, "real-home"), { mode: 0o700 });
    symlinkSync(join(tmp, "real-home"), join(tmp, "link-home"));
    const r3 = cli(["init", "--home", "./link-home/../link-home"]);
    expect(r3.out).toContain(`PIAYN_HOME: ${join(tmp, "real-home")}`);
    // default: ~/.piayn (HOME pointed at a temp dir so the real one is untouched)
    const fakeHome = join(tmp, "fakehome"); mkdirSync(fakeHome);
    const r4 = cli(["init"], { PIAYN_HOME: undefined, HOME: fakeHome });
    expect(r4.out).toContain(`PIAYN_HOME: ${join(fakeHome, ".piayn")}`);
    expect(mode(join(fakeHome, ".piayn"))).toBe("700");
  });

  // (Stage 10.6as) and before the dependency check and the server's modules: models.json was read in serve(), after
  // src/server.ts's 657 modules (285 of src/) loaded — 0.2 s a run here, and this test's three runs went over 5 s on the
  // macOS CI runner (the second serve's output empty when bun ended it). The preload lists what the process loaded.
  test("broken models.json (plaintext key / bad JSON): serve still fails with a clear error, no fallback to ~/.pi", () => {
    // (a MISSING models.json is no longer fatal: see "Stage 2.2 provider" in unit-provider.test.ts for the unconfigured
    // start)
    const h = join(tmp, "badmodels");
    cli(["init", "--home", h]);
    const preload = { BUN_OPTIONS: `--preload ${join(ROOT, "tests/fixtures/loaded-modules.ts")}` };
    const srcLoaded = (out: string) => {
      const loaded = JSON.parse(/^loaded-modules: (.*)$/m.exec(out)?.[1] ?? "null") as string[] | null;
      const src = (loaded ?? []).filter((f) => f.startsWith(join(ROOT, "src") + "/")).map((f) => f.slice(ROOT.length + 1));
      return [loaded !== null, src.includes("src/server.ts"), src.length < 10];
    };
    writeFileSync(join(h, "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://127.0.0.1:1/v1", api: "openai-completions", apiKey: "DUMMY-PLAINTEXT-NOT-REAL-000", models: [{ id: "m" }] } } }));
    const r = cli(["serve", "--home", h, "--port", String(TEST_PORT)], preload);
    expect([r.code, r.out.includes("model config: models.json apiKey for \"cliproxyapi\" must be an env reference"), r.out.includes("DUMMY-PLAINTEXT")]).toEqual([1, true, false]);
    expect(srcLoaded(r.out)).toEqual([true, false, true]);
    // (Stage 13.0h) the parser quotes an unquoted value (a key written without quotes): the message never repeats it
    writeFileSync(join(h, "models.json"), `{"providers": {"cliproxyapi": {"apiKey": FAKEkey0secret0value0123}}}`);
    const r2 = cli(["serve", "--home", h, "--port", String(TEST_PORT)], preload);
    expect([r2.code, r2.out.includes(`model config: cannot parse ${join(h, "models.json")}: not valid JSON`), r2.out.includes("FAKEkey0secret")]).toEqual([1, true, false]);
    expect(srcLoaded(r2.out)).toEqual([true, false, true]);
    // --auth token without a login token: the same (with the stub models.json is not read, as serve() does not)
    const r3 = cli(["serve", "--home", h, "--port", String(TEST_PORT), "--auth", "token"], { ...preload, PIAYN_STUB: "1" });
    expect([r3.code, r3.out.includes("no login token yet"), r3.out.includes("model config")]).toEqual([1, true, false]);
    expect(srcLoaded(r3.out)).toEqual([true, false, true]);
  });

  test("init --import-pi: 600 file, $ENV reference kept, literal keys replaced, refuses overwrite without --force", () => {
    const fakeHome = join(tmp, "importhome");
    mkdirSync(join(fakeHome, ".pi", "agent"), { recursive: true });
    const literal = "DUMMY-NOT-A-REAL-KEY-0000000000"; // obviously fake
    const hdrLiteral = "Bearer DUMMY-HEADER-NOT-REAL-000000";
    writeFileSync(join(fakeHome, ".pi", "agent", "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://x/v1", api: "openai-completions", apiKey: literal, headers: { Authorization: hdrLiteral, "X-Title": "piayn" }, models: [{ id: "m", apiKey: "$OTHER_KEY", headers: { "x-api-key": "DUMMY-NOT-REAL-1111" } }] } } }));
    const h = join(tmp, "imported");
    const r1 = cli(["init", "--home", h, "--import-pi"], { HOME: fakeHome });
    expect(r1.code).toBe(0);
    expect(r1.out).not.toContain(literal);
    const file = join(h, "models.json");
    expect(mode(file)).toBe("600");
    expect(mode(h)).toBe("700");
    const text = readFileSync(file, "utf8");
    expect(text).not.toContain(literal);
    const cfg = JSON.parse(text);
    expect(cfg.providers.cliproxyapi.apiKey).toBe("$CLIPROXYAPI_API_KEY");
    expect(cfg.providers.cliproxyapi.models[0].apiKey).toBe("$OTHER_KEY");
    // secret-looking header literals become env references; harmless ones stay
    expect(text).not.toContain("DUMMY-HEADER-NOT-REAL");
    expect(text).not.toContain("DUMMY-NOT-REAL-1111");
    expect(cfg.providers.cliproxyapi.headers.Authorization).toBe("$PIAYN_HDR_AUTHORIZATION");
    expect(cfg.providers.cliproxyapi.headers["X-Title"]).toBe("piayn");
    expect(cfg.providers.cliproxyapi.models[0].headers["x-api-key"]).toBe("$PIAYN_HDR_X_API_KEY");
    expect(r1.out).not.toContain("DUMMY-HEADER");
    const r2 = cli(["init", "--home", h, "--import-pi"], { HOME: fakeHome });
    expect(r2.code).not.toBe(0);
    expect(r2.out).toContain("already exists; refusing to overwrite (use --force)");
    const r3 = cli(["init", "--home", h, "--import-pi", "--force"], { HOME: fakeHome });
    expect(r3.code).toBe(0);
  });

  test("empty PIAYN_HOME counts as unset; empty --home is a clear error (no stack trace)", () => {
    const fakeHome = join(tmp, "emptyhome-user");
    mkdirSync(fakeHome, { recursive: true });
    const r1 = cli(["init"], { HOME: fakeHome, PIAYN_HOME: "" });
    expect(r1.code).toBe(0);
    expect(r1.out).toContain(join(fakeHome, ".piayn"));
    const r2 = cli(["init", "--home", ""], { HOME: fakeHome });
    expect(r2.code).not.toBe(0);
    expect(r2.out).toContain("non-empty");
    expect(r2.out).not.toMatch(/\n\s+at /);
  });
});


describe("single-instance lock (Stage 10.5a, D511: bun:sqlite BEGIN EXCLUSIVE on data/lock/<name>.db)", () => {
  const lockPath = join(tmp, "test.lock");
  const holderScript = join(tmp, "lock-holder.ts");
  writeFileSync(holderScript, `import { acquireLock } from ${JSON.stringify(join(ROOT, "src", "lock.ts"))}; acquireLock(process.argv[2]); console.log("held"); await Bun.sleep(60000);`);
  const holder = async () => {
    const p = Bun.spawn([BUN, holderScript, lockPath], { stdout: "pipe" });
    const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
    await reader.read(); // "held"
    return p;
  };
  test("live owner in another process => refused (LockHeld)", async () => {
    const p = await holder();
    expect(() => acquireLock(lockPath, { waitMs: 0 })).toThrow(`storage is in use by another piayn process (pid ${p.pid}); refusing to start`);
    expect(() => acquireLock(lockPath, { waitMs: 0 })).toThrow(LockHeld);
    p.kill(9);
    await p.exited;
  });
  test("stale lock after kill -9 never blocks a restart (the kernel drops SQLite's lock)", async () => {
    const p = await holder();
    p.kill(9);
    await p.exited;
    expect(readFileSync(lockPath, "utf8")).toStartWith(`v2 ${p.pid} `); // the dead owner's file is still there
    const l = acquireLock(lockPath);
    expect(l.tookOverStale).toBe(true);
    expect(readFileSync(lockPath, "utf8")).toStartWith(`v2 ${process.pid} `);
    l.release();
    expect(readFileSync(lockPath, "utf8")).toBe("");
  });
  test("a lock file naming a live, unrelated pid (e.g. a recycled PID) does not block; this process again is refused", () => {
    const sleeper = Bun.spawn(["sleep", "30"], { stdout: "ignore", stderr: "ignore" });
    try {
      for (const text of [`v2 ${sleeper.pid} 2026-12-07T00:00:00.000Z\n`, `${sleeper.pid} 1\n`]) {
        writeFileSync(lockPath, text);
        const l = acquireLock(lockPath);
        expect(() => acquireLock(lockPath, { waitMs: 0 })).toThrow(LockHeld); // a second connection, same process: refused too
        l.release();
      }
    } finally { sleeper.kill("SIGKILL"); }
  });
  test("the lock is src/lock.ts's alone: no FFI, /proc or libc there; no other source names its database folder", () => {
    // (Stage 11.7b, D585: its literals as the parser reads them - a module's name is one; a libc call, flock()
    // or dlopen(), needs bun:ffi)
    const strings = literalsIn("src/lock.ts");
    expect(strings.length).toBeGreaterThan(3); // (the walk sees its literals)
    expect(strings.filter((s) => s === "bun:ffi" || s.startsWith("/proc") || s.includes("libc.so"))).toEqual([]);
    const others = Bun.spawnSync(["git", "grep", "-l", "-E", "home\\.db|lockDbOf|data/lock/", "--", "src", "bin"], { cwd: ROOT }).stdout.toString().trim().split("\n").filter(Boolean);
    expect(others).toEqual(["src/lock.ts"]);
  });
});


describe("misc", () => {
  // (Stage 10.6ad) The address rules from src/bind.ts, not src/server.ts (which loads the whole server into this file), and
  // the CLI refuses an address as it refuses an invalid setting: exit 2 before the home or the server's modules (the
  // dependency check and src/server.ts's 657 modules, 285 of src/, came first: two runs here and the import took the
  // test over 5 s on the macOS CI runner, its second run's output empty when bun ended it).
  test("wildcard bind addresses are refused, also via PIAYN_ALLOW_HOST", async () => {
    const { isWildcardHost, canonicalHost } = await import("../src/bind.ts");
    for (const h of ["", "*", "0", "0x0", "00", "0.0.0.0", "0.0.0", "::", "[::]", "::0", "0:0:0:0:0:0:0:0", "::ffff:0.0.0.0", "*.example",
      "::ffff:0:0", "0:0:0:0:0:ffff:0:0", "0000:0000:0000:0000:0000:ffff:0000:0000", "::0.0.0.0", "::ffff:0:0:0", "::%eth0", "[0::0]"]) expect([h, isWildcardHost(h)]).toEqual([h, true]);
    for (const h of ["127.0.0.1", "::1", "100.101.102.103", "10.0.0.5", "localhost", "::ffff:127.0.0.1", "fe80::1%lo", "::ffff:1:0"]) expect([h, isWildcardHost(h)]).toEqual([h, false]);
    expect(canonicalHost("0:0:0:0:0:0:0:1")).toBe(canonicalHost("::1")); // expanded spellings compare equal
    const preload = { BUN_OPTIONS: `--preload ${join(ROOT, "tests/fixtures/loaded-modules.ts")}` };
    for (const [name, args, env, why] of [
      ["wild6", ["--host", "::ffff:0:0"], {}, "binds all interfaces"],
      ["wild", ["--host", "10.1.2.3", "--auth", "token"], { PIAYN_ALLOW_HOST: "0.0.0.0" }, "wildcard"],
      ["wild-env", [], { PIAYN_HOST: "::" }, "binds all interfaces"],
      ["wild-sup", ["--host", "0.0.0.0", "--supervise"], {}, "binds all interfaces"], // (no child started for it)
      ["bad-allowed", ["--allowed-host", "a b/c"], {}, "is not a host name"],
    ] as Array<[string, string[], Record<string, string>, string]>) {
      const h = join(tmp, name);
      const r = cli(["serve", "--home", h, "--port", String(TEST_PORT), ...args], { ...env, ...preload });
      const loaded = JSON.parse(/^loaded-modules: (.*)$/m.exec(r.out)?.[1] ?? "null") as string[] | null;
      const src = (loaded ?? []).filter((f) => f.startsWith(join(ROOT, "src") + "/")).map((f) => f.slice(ROOT.length + 1));
      expect([name, r.code, r.out.includes(why), existsSync(h), loaded !== null, src.includes("src/server.ts"), src.length < 10]).toEqual([name, 2, true, false, true, false, true]);
    }
  });
  test("an invalid CLI command fails without creating the home directory", () => {
    const h = join(tmp, "never-created");
    const r = cli(["serv", "--home", h]);
    expect(r.code).toBe(2);
    expect(r.out).toContain("unknown command");
    expect(existsSync(h)).toBe(false);
  });
  test("DNS: a lookup slower than the timeout fails as 'dns timeout'; the late answer is discarded", async () => {
    const { resolveChecked } = await import("../src/addresses.ts");
    let unhandled = 0;
    const onUnhandled = () => { unhandled++; };
    process.on("unhandledRejection", onUnhandled);
    const settled: string[] = [];
    const late = (host: string, ok: boolean) => () => new Promise<any>((res, rej) => setTimeout(() => { settled.push(host); if (ok) res([{ address: "93.184.215.14", family: 4 }]); else rej(new Error("late")); }, 300));
    // each lookup gives up at its 100 ms timeout, before its late (300 ms) answer: told by the order, not the clock
    // (Stage 4.8g: a 290 ms wall-clock bound could fail under load; a 100 ms timer always fires before a 300 ms one set first)
    for (const [host, ok] of [["slow.example", true], ["slow2.example", false]] as const) {
      expect(await resolveChecked(host, late(host, ok), 100)).toEqual({ ok: false, reason: "dns timeout" });
      expect(settled.includes(host)).toBe(false); // (its late answer has not come yet)
    }
    await Bun.sleep(400);
    expect(settled.sort()).toEqual(["slow.example", "slow2.example"]); // (and both came after)
    process.off("unhandledRejection", onUnhandled);
    expect(unhandled).toBe(0);
    expect(await resolveChecked("fast.example", async () => [{ address: "93.184.215.14", family: 4 }] as any, 100)).toEqual({ ok: true, ip: "93.184.215.14", family: 4 });
    expect((await resolveChecked("int.example", async () => [{ address: "10.0.0.1", family: 4 }] as any, 100)).ok).toBe(false);
  });
  test("rotating log keeps at most 2 old files, each capped", () => {
    const f = join(tmp, "rot", "p.log");
    mkdirSync(join(tmp, "rot"), { recursive: true });
    const w = rotatingLog(f, { maxBytes: 200, keep: 2 });
    for (let i = 0; i < 100; i++) w(`line ${i} ${"x".repeat(20)}`);
    expect(existsSync(f) && existsSync(`${f}.1`) && existsSync(`${f}.2`)).toBe(true);
    expect(existsSync(`${f}.3`)).toBe(false);
    for (const x of [f, `${f}.1`, `${f}.2`]) expect(statSync(x).size).toBeLessThanOrEqual(200);
    expect(readFileSync(f, "utf8")).toContain("line 99");
  });
});


describe("thinking level (serve --thinking / PIAYN_THINKING)", () => {
  test("invalid values exit 2 with a clear message; flag > env", () => {
    const h = join(tmp, "think-home");
    const bad = cli(["serve", "--home", h, "--thinking", "huge"]);
    expect(bad.code).toBe(2);
    expect(bad.out).toContain("--thinking must be one of off|minimal|low|medium|high|xhigh|max (got huge)");
    const badEnv = cli(["serve", "--home", h], { PIAYN_THINKING: "extreme" });
    expect(badEnv.code).toBe(2);
    expect(badEnv.out).toContain("(got extreme)");
    const flagWins = cli(["serve", "--home", h, "--thinking", "bogus"], { PIAYN_THINKING: "low" });
    expect(flagWins.code).toBe(2);
    expect(flagWins.out).toContain("(got bogus)");
    // valid flag: env ignored (the refused wildcard bind makes serve stop right after option parsing; Stage 10.6ad: with
    // code 2 too, its own message, not the thinking level's)
    const flagWins2 = cli(["serve", "--home", h, "--host", "0.0.0.0", "--thinking", "low"], { PIAYN_THINKING: "bogus" });
    expect([flagWins2.code, flagWins2.out.includes("binds all interfaces"), flagWins2.out.includes("--thinking")]).toEqual([2, true, false]);
  });
  test("default off; flag and env reach the server (startup log shows the level)", async () => {
    const h = join(tmp, "think-run");
    expect(cli(["token", "--home", h]).code).toBe(0);
    const level = async (args: string[], env: Record<string, string>) => {
      const s = await startServer({ home: h, args, env, timeoutMs: 20000 });
      try { return { log: /thinking (\w+)/.exec(s.log())?.[1] }; } finally { await s.stop(); }
    };
    const results = {
      default: (await level([], {})).log,
      flag: (await level(["--thinking", "high"], {})).log,
      env: (await level([], { PIAYN_THINKING: "medium" })).log,
      both: (await level(["--thinking", "low"], { PIAYN_THINKING: "high" })).log,
    };
    console.log(`thinking levels: ${JSON.stringify(results)}`);
    expect(results).toEqual({ default: "off", flag: "high", env: "medium", both: "low" });
  }, 90000);
});


describe("Stage 1.5", () => {
  const unsigned = { role: "assistant", stopReason: "toolUse", content: [{ type: "thinking", thinking: "the key is [REDACTED]" }, { type: "toolCall", id: "u1", name: "bash", arguments: { command: "ls" } }] };
  const tr1 = { role: "toolResult", toolCallId: "u1", content: [{ type: "text", text: "ok" }] };
  const user = { role: "user", content: "go" };
  test("thinking guard: an assistant message that ended in error is not a boundary (pi-ai drops it)", () => {
    const err = { role: "assistant", stopReason: "error", errorMessage: "overloaded", content: [] };
    expect(needsThinkingOff({ messages: [user, unsigned, tr1, err, { role: "user", content: "retry" }] })).toBe(true);
  });
  test("thinking guard: an aborted assistant message is not a boundary either", () => {
    const aborted = { role: "assistant", stopReason: "aborted", content: [{ type: "text", text: "partial ans" }] };
    expect(needsThinkingOff({ messages: [user, unsigned, tr1, aborted, { role: "user", content: "continue" }] })).toBe(true);
    // and unsigned thinking inside a dropped message does not count on its own
    const abortedThinking = { role: "assistant", stopReason: "aborted", content: [{ type: "thinking", thinking: "half a thought" }] };
    expect(needsThinkingOff({ messages: [user, abortedThinking, { role: "user", content: "again" }] })).toBe(false);
  });
  test("partials: a completed tool call keeps its exact-masked arguments; an aborted message never carries {}", async () => {
    maskingOn();
    registerSecret("completed-call-secret-13572468");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const c0 = { type: "toolCall", id: "a", name: "bash", arguments: { command: "echo completed-call-secret-13572468" } };
    const c1full = { type: "toolCall", id: "b", name: "bash", arguments: { command: "ls -la /tmp" } };
    const c1part = { type: "toolCall", id: "b", name: "bash", arguments: { command: "ls -l" } };
    const fake = (abort: boolean) => ({
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          s.push({ type: "toolcall_delta", contentIndex: 0, delta: "x", partial: { role: "assistant", content: [{ ...c0, arguments: { command: "echo comp" } }] } } as any);
          s.push({ type: "toolcall_end", contentIndex: 0, toolCall: c0, partial: { role: "assistant", content: [c0] } } as any);
          s.push({ type: "toolcall_start", contentIndex: 1, partial: { role: "assistant", content: [c0, { ...c1part, arguments: {} }] } } as any);
          s.push({ type: "toolcall_delta", contentIndex: 1, delta: "y", partial: { role: "assistant", content: [c0, c1part] } } as any);
          if (abort) {
            const m: any = { role: "assistant", content: [c0, c1part], stopReason: "aborted" };
            s.push({ type: "error", reason: "aborted", error: m } as any);
            s.end(m);
            return;
          }
          s.push({ type: "toolcall_end", contentIndex: 1, toolCall: c1full, partial: { role: "assistant", content: [c0, c1full] } } as any);
          const m: any = { role: "assistant", content: [c0, c1full], stopReason: "toolUse" };
          s.push({ type: "done", reason: "toolUse", message: m } as any);
          s.end(m);
        })();
        return s;
      },
    });
    const seen: any[] = [];
    const st = (maskingModels(fake(false)) as any).streamSimple();
    for await (const e of st) { expect(JSON.stringify(e)).not.toContain("completed-call-secret"); seen.push(e); }
    const after0 = seen.filter((e) => e.partial && (e.type !== "toolcall_delta" || e.contentIndex === 1));
    for (const e of after0) expect(e.partial.content[0].arguments).toEqual({ command: "echo [REDACTED]" }); // never back to {}
    const d1 = seen.find((e) => e.type === "toolcall_delta" && e.contentIndex === 1);
    expect(d1.partial.content[1].arguments).toEqual({}); // the call still streaming: no partial args
    const ab = (maskingModels(fake(true)) as any).streamSimple();
    const evs: any[] = [];
    for await (const e of ab) evs.push(e);
    const r: any = await ab.result();
    const errEv = evs.find((e) => e.type === "error");
    for (const m of [errEv.error, r]) {
      expect(m.content[0].arguments).toEqual({ command: "echo [REDACTED]" });
      expect(m.content[1].arguments).toEqual({ command: "ls -l" }); // exact-masked, not {}
    }
  });
  test("thinking level on a model without reasoning: startup warning", async () => {
    const { thinkingWarning } = await import("../src/models.ts");
    const f = join(tmp, "think-models.json");
    writeFileSync(f, JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://x", api: "openai-completions", apiKey: "$X", models: [{ id: "r", reasoning: true }, { id: "plain" }] } } }));
    process.env.PIAYN_MODELS_JSON = f;
    try {
      expect(thinkingWarning("r", "high")).toBeUndefined();
      expect(thinkingWarning("plain", "off")).toBeUndefined();
      expect(thinkingWarning("plain", "medium")).toContain('model plain has no "reasoning": true');
      expect(thinkingWarning("ghost", "low")).toContain("not in models.json");
    } finally { delete process.env.PIAYN_MODELS_JSON; }
  });
  test("binary reader: reclaimed after idle time since LAST use (not since open), logged; closed reader says so", async () => {
    writeFileSync(join(ws, "idle.txt"), "y".repeat(100));
    const logs: string[] = [];
    const pool = hostHelperPool(helperJs, { log: (l) => logs.push(l), timeoutMs: 5000, max: 2, maxIdle: 1, readerMs: 300 });
    const o = await pool.openReader(join(ws, "idle.txt"), null);
    expect(o.ok).toBe(true);
    if (!o.ok) return;
    for (let i = 0; i < 5; i++) { await Bun.sleep(150); expect((await o.lease.call("r.read", [o.lease.handle, 0, 5])).ok).toBe(true); } // 0.75 s after open, still alive
    await Bun.sleep(500);
    const r = await o.lease.call("r.read", [o.lease.handle, 0, 5]);
    expect(r.ok).toBe(false);
    expect(r.error.message).toBe("reader is closed (idle for 0.3s, reclaimed)");
    expect(logs.some((l) => l === `fs binary reader ${o.lease.handle} idle for 0.3s, reclaimed`)).toBe(true);
    expect(pool.restarts).toBe(0); // a reclaim is not a helper failure (no backoff)
    const o2 = await pool.openReader(join(ws, "idle.txt"), null);
    if (o2.ok) { await o2.lease.close(); expect((await o2.lease.call("r.info", [o2.lease.handle])).error.message).toBe("reader is closed"); }
    // the same through the env's reader object
    const env: any = createConfinedEnv(ws, sh, { fs: pool });
    const b = await env.openBinaryReader("idle.txt", undefined, ctx);
    await b.value.close(ctx);
    const after = await b.value.read(0, 5, ctx);
    expect(after.ok).toBe(false);
    expect(after.error.message).toContain("reader is closed");
    pool.stop();
  }, 20000);
  test("login token: a token rotated while running is masked at once (the hash source re-checks auth.json)", async () => {
    maskingOn();
    const { setTokenHashSource } = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "tokrot");
    mkdirSync(dir, { recursive: true });
    const t1 = createToken(dir);
    const auth = new Auth(dir, 100); // (Stage 7.9c) the masking path's check interval: 100 ms here, 1 s in the server
    setTokenHashSource(() => auth.currentTokenHash());
    try {
      expect(maskExec(`a ${t1}`)).toBe("a [REDACTED]");
      await Bun.sleep(20);
      const t2 = createToken(dir); // like `piayn token` from another process; nothing else touches auth
      await Bun.sleep(150); // the masking path re-checks auth.json at most once per interval (the server also fs.watches it)
      expect(maskExec(`b x${t2}y`)).toBe("b x[REDACTED]y");
      expect(maskExec(`c ${t1}`)).toBe("c [REDACTED]"); // an old token once seen stays masked (in memory only)
    } finally { setTokenHashSource(undefined); }
  });
  // (Stage 5.9h) and before the server's modules load: the check imported src/server.ts, agent.ts and codemode.ts for
  // their values (about 140 ms of each run, 4 runs here: 0.6 s alone, over 5 s once under load 42); now
  // src/serve-settings.ts. The preload lists what the process loaded (tests/fixtures/loaded-modules.ts).
  test("invalid --thinking / --code-mode / --auth exit 2 without creating the home directory or loading the server", () => {
    const preload = { BUN_OPTIONS: `--preload ${join(ROOT, "tests/fixtures/loaded-modules.ts")}` };
    for (const [args, env] of [[["--thinking", "huge"], {}], [[], { PIAYN_THINKING: "nope" }],
      [["--code-mode", "most"], {}], [[], { PIAYN_AUTH: "basic" }]] as Array<[string[], Record<string, string>]>) {
      const h = join(tmp, `never-${args.join("") || Object.keys(env)[0]}`);
      const r = cli(["serve", "--home", h, ...args], { ...env, ...preload });
      expect([args, r.code]).toEqual([args, 2]);
      expect(existsSync(h)).toBe(false);
      const loaded = JSON.parse(/^loaded-modules: (.*)$/m.exec(r.out)?.[1] ?? "null") as string[] | null;
      const src = (loaded ?? []).filter((f) => f.startsWith(join(ROOT, "src") + "/")).map((f) => f.slice(ROOT.length + 1));
      // (the old check: 219 of src/ and 582 in all)
      expect([args, loaded !== null, src.filter((f) => ["src/server.ts", "src/agent.ts", "src/codemode.ts"].includes(f)), src.length < 10]).toEqual([args, true, [], true]);
    }
  });
  // (Stage 6.4d, D351) the sandbox's network mode is gone; (Stage 7.0d, D377) so is the warning kept for one release:
  // serve reads neither, and starts as with any option it does not read
  test("--sandbox-net and PIAYN_SANDBOX_NET: read nowhere, no warning, the server starts", async () => {
    for (const [args, env] of [[["--sandbox-net", "wide"], {}], [[], { PIAYN_SANDBOX_NET: "off" }]] as Array<[string[], Record<string, string>]>) {
      const p = await spawnServe({ home: join(tmp, `sbnet-${args.join("") || "env"}`), args, env });
      try {
        expect([args, p.out().includes("piayn listening"), /ignored|--sandbox-net |SANDBOX_NET/.test(p.out())] /* (the home's name holds "sandbox-net") */).toEqual([args, true, false]);
      } finally { p.p.kill(); await p.p.exited; }
    }
  }, 60_000);
});
