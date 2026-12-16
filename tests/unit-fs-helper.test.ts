// The file tools' I/O runs in the fs helper (Stage 6.4b, D351: on this computer, one pool shared by every project,
// src/fs-pool.ts hostHelperPool; before, a bwrap helper per project whose mount namespace held only its root, which the
// TOCTOU race and "cannot see host files" checks here tested, gone with it): FIFO refusal, timeouts and restarts,
// backoff, size cap, fd leaks, the helper pool.
// Run: bun test tests/unit-fs-helper.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project).
import { randomBytes } from "node:crypto";
import { describe, expect, test } from "bun:test";
import { existsSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx, withAbortSignal } from "@earendil-works/chord/context";
import { createConfinedEnv } from "../src/confined-env.ts";
import { buildFsHelper, HELPER_ENV, hostHelper, hostHelperPool } from "../src/fs-pool.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { testHostRunner } from "./helpers/runner.ts";
// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE = randomBytes(16).toString("hex");

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
// A project exactly like the server's (tests/helpers/runner.ts testHostRunner): the workspace inside a fake
// PIAYN_HOME under tmp, its entry's shell script and the server's one helper pool.
const { ws, sh, helperJs, fsPool } = await testHostRunner(tmp);

describe("the file helper on this computer: FIFO, timeouts, restarts, backoff, size cap, readers, the pool", () => {
  test("FIFO / device / socket: writes and reads fail fast and cleanly (no hang)", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    Bun.spawnSync(["mkfifo", join(ws, "pipe")]);
    const t0 = Date.now();
    const w = await env.writeFile("pipe", "x", ctx);
    const r = await env.readTextFile("pipe", ctx);
    const a = await env.appendFile("pipe", "x", ctx);
    const elapsed = Date.now() - t0;
    console.log(`fifo: write=${w.ok ? "ok" : w.error.message} read=${r.ok ? "ok" : r.error.code} in ${elapsed}ms`);
    expect(w.ok).toBe(false);
    expect(r.ok).toBe(false);
    expect(a.ok).toBe(false);
    expect(w.error.message).toContain("FIFO");
    expect(elapsed).toBeLessThan(2000);
    symlinkSync("/dev/zero", join(ws, "devlink")); // dangling on the host side? no: /dev/zero exists, but outside ws -> denied by the check
    expect((await env.readTextFile("devlink", ctx)).ok).toBe(false);
    rmSync(join(ws, "pipe"), { force: true });
    rmSync(join(ws, "devlink"), { force: true });
    expect((await env.writeFile("after-fifo.txt", "fine", ctx)).ok).toBe(true); // helper still healthy
  });
  test("flushDir (pi-durable 1.8.0's FileSystem method, Stage 9.6b, D452): through the path check and the helper — a folder ok, a file not_directory, a folder outside the root permission_denied", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    writeFileSync(join(ws, "flush-file.txt"), "x");
    expect((await env.flushDir(".", ctx)).ok).toBe(true);
    const file = await env.flushDir("flush-file.txt", ctx);
    expect(file.ok ? "ok" : file.error.code).toBe("not_directory");
    const outside = await env.flushDir(tmp, ctx); // a folder above the root (the env is confined here)
    expect(outside.ok ? "ok" : outside.error.code).toBe("permission_denied");
    expect((await fsPool.call("flushDir", [ws])).ok).toBe(true); // the helper itself allows it
    // (Stage 12.6k) fileInfos: each path's fileInfo value in one call, null where there is none; more than its cap refused
    const infos = await fsPool.call("fileInfos", [[join(ws, "flush-file.txt"), join(ws, "missing"), ws]]);
    expect([infos.ok, infos.value.map((v: any) => v && [v.name, v.kind, v.size])]).toEqual([true, [["flush-file.txt", "file", 1], null, [ws.split("/").at(-1), "directory", expect.any(Number)]]]);
    expect((await fsPool.call("fileInfos", [Array(257).fill(ws)])).error?.code).toBe("invalid");
    rmSync(join(ws, "flush-file.txt"), { force: true });
  });
  test("per-call timeout: only that call fails; a concurrent unrelated call succeeds; helper replaced", async () => {
    writeFileSync(join(ws, "after-fifo.txt"), "fine");
    const quick = hostHelperPool(helperJs, { timeoutMs: 500 });
    expect((await quick.call("exists", [ws])).ok).toBe(true);
    const t0 = Date.now();
    const slow = quick.call("__sleep", [5000]);
    await Bun.sleep(50);
    const other = await quick.call("readTextFile", [join(ws, "after-fifo.txt")]); // runs on its own helper
    const r = await slow;
    const elapsed = Date.now() - t0;
    expect(other.ok && other.value).toBe("fine");
    expect(r.ok).toBe(false);
    expect(r.error.code).toBe("timeout");
    expect(elapsed).toBeLessThan(2500);
    expect(quick.restarts).toBe(1);
    const again = await quick.call("readTextFile", [join(ws, "after-fifo.txt")]);
    console.log(`helper timeout: failed after ${elapsed}ms (${r.error.code}), concurrent read ok=${other.ok}, restarts=${quick.restarts}, next ok=${again.ok}, helpers=${quick.helpers}`);
    expect(again.ok && again.value).toBe("fine");
    quick.stop();
  }, 20000);
  test("restart backoff: repeated helper deaths delay the next start (100 ms doubling, capped at 5 s)", async () => {
    const dying = join(tmp, "dying-helper.js");
    writeFileSync(dying, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.exit(3));`);
    const d = hostHelperPool(dying, { timeoutMs: 5000 });
    const times: number[] = [];
    const waits: number[] = [];
    for (let i = 0; i < 4; i++) { waits.push(d.backoffMs()); const t = performance.now(); const r = await d.call("exists", [ws]); times.push(Math.round(performance.now() - t)); expect(r.ok).toBe(false); }
    console.log(`backoff: call durations ${JSON.stringify(times)}ms, restarts=${d.restarts}, next delay=${d.backoffMs()}ms`);
    expect(d.restarts).toBe(4);
    // each start waited its delay first: lower bounds only (a loaded machine makes a call longer, never shorter; the old
    // times[3] - times[0] >= 350 failed under load when the first start, with no delay, was itself slow)
    expect(waits).toEqual([0, 100, 200, 400]);
    for (let i = 1; i < 4; i++) expect(times[i]!).toBeGreaterThanOrEqual(waits[i]! - 5); // (a timer may fire a ms early)
    expect(d.backoffMs()).toBe(800);
    expect(d.backoffMs(Date.now() + 61_000)).toBe(0); // forgotten after a minute
    d.stop();
  }, 20000);
  test("production helper bundle has no test RPC", async () => {
    const prod = join(tmp, "prod-helper.js");
    await buildFsHelper(prod);
    expect(readFileSync(prod, "utf8")).not.toContain("__sleep");
    expect(readFileSync(helperJs, "utf8")).toContain("__sleep");
    const p = hostHelperPool(prod, { timeoutMs: 2000 });
    const r = await p.call("__sleep", [10]);
    expect(r.ok).toBe(false);
    p.stop();
  }, 20000);
  test("an unparsable helper response kills the helper and fails pending calls", async () => {
    const bad = join(tmp, "bad-helper.js");
    writeFileSync(bad, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.stdout.write("this is not json\\n"));`);
    const b = hostHelperPool(bad, { timeoutMs: 5000 });
    const r = await b.call("exists", [ws]);
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain("unparsable");
    expect(b.restarts).toBe(1);
    b.stop();
  });
  test("size cap (10 MiB): whole-file reads of big files fail fast via fstat, before any content is read", async () => {
    // (Stage 4.8h) the big file is a 64 GiB sparse file: reading its content (into one string / buffer) could not finish
    // in this test's time, so a refusal at all proves fstat came first. This replaced a wall-clock bound (< 1000 ms on a
    // 300 MiB file), which a loaded machine could break while the helper did the right thing.
    const big = join(ws, "big-sparse.txt");
    const fd = require("node:fs").openSync(big, "w"); require("node:fs").ftruncateSync(fd, 64 * 1024 * 1024 * 1024); require("node:fs").closeSync(fd);
    writeFileSync(join(ws, "eleven.txt"), "a".repeat(11 * 1024 * 1024));
    writeFileSync(join(ws, "nine.txt"), "b".repeat(9 * 1024 * 1024));
    const t0 = Date.now();
    const r1 = await fsPool.call("readTextFile", [big]);
    const r2 = await fsPool.call("readBinaryFile", [join(ws, "eleven.txt")]);
    const r3 = await fsPool.call("readTextLines", [big]);
    const elapsed = Date.now() - t0;
    const ok9 = await fsPool.call("readTextFile", [join(ws, "nine.txt")]);
    console.log(`size cap: 64GiB/11MB refused in ${elapsed}ms: ${r1.error?.code} "${String(r1.error?.message).replace(ws, "<ws>")}"; 9MB ok=${ok9.ok}`);
    for (const r of [r1, r2, r3]) { expect(r.ok).toBe(false); expect(r.error.code).toBe("file_too_large"); }
    expect(r1.error.message).toContain(", over the 10.0 MiB limit");
    expect(ok9.ok && ok9.value.length).toBe(9 * 1024 * 1024);
    // the edit tool goes through readTextFile: same refusal, through ConfinedEnv
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    const e = await env.readTextFile("big-sparse.txt", ctx);
    expect(e.ok).toBe(false);
    expect(e.error.code).toBe("file_too_large");
    rmSync(big); rmSync(join(ws, "eleven.txt")); rmSync(join(ws, "nine.txt"));
  }, 30000);
  test("binary readers lease their own helper: concurrent sessions interleave reads without mixing handles", async () => {
    writeFileSync(join(ws, "ra.txt"), "A".repeat(5000));
    writeFileSync(join(ws, "rb.txt"), "B".repeat(5000));
    const pool = hostHelperPool(helperJs, { timeoutMs: 5000 });
    const e1: any = createConfinedEnv(ws, sh, { fs: pool });
    const e2: any = createConfinedEnv(ws, sh, { fs: pool });
    const session = async (env: any, file: string, ch: string) => {
      let bad = 0;
      for (let i = 0; i < 15; i++) {
        const r = await env.openBinaryReader(file, undefined, ctx);
        if (!r.ok) { bad++; continue; }
        const [a, b] = await Promise.all([r.value.read(0, 100, ctx), r.value.read(100, 100, ctx)]);
        for (const c of [a, b]) if (!c.ok || Buffer.from(c.value.bytes ?? c.value).toString() !== ch.repeat(100)) bad++;
        await r.value.close(ctx);
      }
      return bad;
    };
    const [b1, b2, b3] = await Promise.all([session(e1, "ra.txt", "A"), session(e2, "rb.txt", "B"), session(e1, "rb.txt", "B")]);
    expect([b1, b2, b3]).toEqual([0, 0, 0]);
    // reader methods are not reachable through the generic call path (no cross-session handle guessing)
    expect((await pool.call("r.read", [1, 0, 10])).error.message).toContain("use openReader()");
    console.log(`concurrent readers: 3 sessions x 15 open/read/close, errors=${b1 + b2 + b3}, helpers now=${pool.helpers}`);
    pool.stop();
  }, 30000);
  test("no descriptor or helper leaks over many reader open/close cycles, incl. error and timeout paths", async () => {
    writeFileSync(join(ws, "leak.txt"), "x".repeat(1000));
    Bun.spawnSync(["mkfifo", join(ws, "leak.fifo")]);
    // (Stage 10.6d) /dev/fd: this process' descriptors on Linux and macOS (the helper's __fds reads the same)
    const hostFds = () => require("node:fs").readdirSync("/dev/fd").length;
    const pool = hostHelperPool(helperJs, { timeoutMs: 5000, max: 1, maxIdle: 1 });
    const base = (await pool.call("__fds", [])).value;
    const pid0 = pool.helperPids[0];
    const host0 = hostFds();
    for (let i = 0; i < 40; i++) {
      const ok = await pool.openReader(join(ws, "leak.txt"), null);
      expect(ok.ok).toBe(true);
      if (ok.ok) { expect((await ok.lease.call("r.read", [ok.lease.handle, 0, 10])).ok).toBe(true); await ok.lease.close(); }
      expect((await pool.openReader(join(ws, "missing.txt"), null)).ok).toBe(false);
      expect((await pool.openReader(join(ws, "leak.fifo"), null)).ok).toBe(false);
    }
    const after = (await pool.call("__fds", [])).value;
    console.log(`fd leak: helper fds ${base.fds} -> ${after.fds}, open readers ${after.readers}, same helper=${pool.helperPids[0] === pid0}, host fds ${host0} -> ${hostFds()}`);
    expect(pool.helperPids).toEqual([pid0]); // one helper served all 120 opens (max 1): its counts are meaningful
    expect(after.fds).toBe(base.fds);
    expect(after.readers).toBe(0);
    pool.stop();
    // timeout path: a call on a leased reader that hits the deadline kills that helper (its descriptors die with it)
    const quick = hostHelperPool(helperJs, { timeoutMs: 300, max: 1, maxIdle: 1 });
    await quick.call("exists", [ws]);
    await Bun.sleep(200);
    const hostT0 = hostFds();
    for (let i = 0; i < 3; i++) {
      const o = await quick.openReader(join(ws, "leak.txt"), null);
      expect(o.ok).toBe(true);
      if (!o.ok) continue;
      const r = await o.lease.call("__sleep", [3000]);
      expect(r.error.code).toBe("timeout");
      expect(o.lease.closed).toBe(true);
      expect((await o.lease.call("r.info", [o.lease.handle])).ok).toBe(false);
      await o.lease.close(); // no-op
      expect(quick.slots).toBe(0);
    }
    const next = await quick.call("__fds", []); // a fresh helper takes the slot (max 1 is not blocked by the dead lease)
    expect(next.ok && next.value.readers).toBe(0);
    quick.stop();
    // (Stage 9.3e) the killed helper's pipes close once its exit is handled: waited for, not a fixed 300 ms
    await poll("the killed helpers' pipes closed", hostFds, { ok: (n) => n <= hostT0 + 2, ms: 5000 });
    console.log(`timeout path: 3 leased readers timed out, restarts=${quick.restarts}, host fds ${hostT0} -> ${hostFds()}`);
    expect(hostFds()).toBeLessThanOrEqual(hostT0 + 2); // killed helpers' pipes are closed
    // a reader that is never closed is reclaimed (helper killed, slot freed)
    const forgetful = hostHelperPool(helperJs, { timeoutMs: 5000, max: 1, maxIdle: 1, readerMs: 300 });
    const f = await forgetful.openReader(join(ws, "leak.txt"), null);
    expect(f.ok).toBe(true);
    await Bun.sleep(500);
    expect(forgetful.slots).toBe(0);
    expect((await forgetful.call("exists", [ws])).ok).toBe(true);
    forgetful.stop();
    rmSync(join(ws, "leak.fifo"), { force: true });
  }, 60000);
  test("pool: the slot is reserved during backoff (never above max); stop() during the backoff starts nothing", async () => {
    const dying = join(tmp, "dying-helper2.js");
    writeFileSync(dying, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.exit(3));`);
    const d = hostHelperPool(dying, { timeoutMs: 5000, max: 2, maxIdle: 1 });
    let peak = 0;
    const sampler = setInterval(() => { peak = Math.max(peak, d.slots); }, 2);
    const rs = await Promise.all(Array.from({ length: 6 }, () => d.call("exists", [ws])));
    clearInterval(sampler);
    expect(rs.every((r) => !r.ok)).toBe(true);
    expect(peak).toBeLessThanOrEqual(2);
    expect(d.restarts).toBe(6); // one failure per death, counted once
    // next start waits 3.2 s backoff: stop during the sleep, nothing is spawned afterwards
    const t0 = Date.now();
    const pending = d.call("exists", [ws]);
    await Bun.sleep(100);
    expect(d.slots).toBe(1); // reserved, not yet spawned
    d.stop();
    const r = await pending;
    console.log(`pool: peak slots ${peak} (max 2), restarts ${d.restarts}, call during backoff after stop: ${r.error?.message} in ${Date.now() - t0}ms`);
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain("stopped");
    expect(Date.now() - t0).toBeLessThan(3100); // stop() wakes the backoff wait (Stage 5.4e: not woken, it would take the 3.2 s: a lower bound, whatever the load)
    expect(d.helpers).toBe(0);
    expect(d.slots).toBe(0);
  }, 30000);
  test("pool: a helper that never becomes ready times out; a helper that dies at start counts as one failure", async () => {
    const mute = join(tmp, "mute-helper.js");
    writeFileSync(mute, `setInterval(() => {}, 1000);`);
    const m = hostHelperPool(mute, { timeoutMs: 5000, readyMs: 400 });
    const t0 = Date.now();
    const r = await m.call("exists", [ws]);
    const el = Date.now() - t0;
    expect(r.ok).toBe(false);
    expect(r.error.message).toContain("not ready after 0.4s");
    expect(el).toBeLessThan(3000);
    expect(m.restarts).toBe(1);
    expect(m.backoffMs()).toBe(100);
    expect(m.helpers).toBe(0);
    m.stop();
    const crash = join(tmp, "crash-helper.js");
    writeFileSync(crash, `process.exit(1);`);
    const c = hostHelperPool(crash, { timeoutMs: 5000 });
    const rc = await c.call("exists", [ws]);
    console.log(`ready timeout: failed in ${el}ms (${r.error.message}); crash at start: ${rc.error?.message}, restarts=${c.restarts}, backoff=${c.backoffMs()}ms`);
    expect(rc.ok).toBe(false);
    expect(c.restarts).toBe(1);
    expect(c.backoffMs()).toBe(100);
    c.stop();
  }, 30000);
  test("(Stage 7.3f, D383) the helper's bun loads no .env file of its folder (/): --no-env-file", async () => {
    const out = join(tmp, "argv-probe.json");
    const probe = join(tmp, "argv-probe.js");
    writeFileSync(probe, `require("node:fs").writeFileSync(${JSON.stringify(out)}, JSON.stringify({ execArgv: process.execArgv, argv: process.argv.slice(2), cwd: process.cwd(), env: process.env }));`);
    const p = hostHelper(probe, { ...HELPER_ENV, PIAYN_RUN: NONCE });
    await p.exited;
    // (Stage 10.5b c2, D512) exactly the environment it is given (the spawn's env; no env -i in front any more)
    expect(JSON.parse(readFileSync(out, "utf8"))).toEqual({ execArgv: ["--no-env-file"], argv: ["/"], cwd: "/", env: { ...HELPER_ENV, PIAYN_RUN: NONCE } });
  });
  // (Stage 10.4e, D496: pi-durable's env conformance suite found it) the helper's calls take no context: one whose
  // context is already aborted is not sent and answers "aborted", as pi-durable's NodeExecutionEnv does
  test("a file call or a binary reader call with an aborted context answers aborted (nothing sent)", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    writeFileSync(join(ws, "abort.txt"), "hello");
    const c = new AbortController(); c.abort();
    const aborted = withAbortSignal(c.signal, ctx);
    const code = (r: any) => (r.ok ? undefined : r.error.code);
    expect([code(await env.readTextFile("abort.txt", aborted)), code(await env.writeFile("abort2.txt", "x", aborted)), code(await env.openBinaryReader("abort.txt", undefined, aborted))]).toEqual(["aborted", "aborted", "aborted"]);
    expect(existsSync(join(ws, "abort2.txt"))).toBe(false);
    const reader = (await env.openBinaryReader("abort.txt", undefined, ctx)).value;
    expect([code(await reader.read(0, 1, aborted)), code(await reader.info(aborted)), code(await reader.scanLines({ startLine: 0 }, aborted))]).toEqual(["aborted", "aborted", "aborted"]);
    expect(new TextDecoder().decode((await reader.read(0, 5, ctx)).value)).toBe("hello");
    await reader.close(ctx);
  });
});

// (Stage 10.5b c2, D512) A helper ends by itself once its server is gone, with no setpriv in front of it (the same code
// on Linux and macOS): at the end of its input (the server's pipe closes when the server dies, even killed outright),
// and when its parent changes (within ~1 s: a server killed while something else still holds the helper's input). One
// stuck in a blocking call is the marker's (its env carries PIAYN_RUN: the lifeline and the next start sweep it,
// tests/host-pdeath.test.ts "helper").
describe("a helper whose server is gone ends by itself", () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  test("the end of its input", async () => {
    const p = hostHelper(helperJs, HELPER_ENV);
    const ready = await new Response(p.stdout).body!.getReader().read();
    expect(new TextDecoder().decode(ready.value)).toContain('"ready":true');
    p.stdin.end?.();
    expect(await Promise.race([p.exited, Bun.sleep(3000).then(() => "still running")])).toBe(0);
  });
  test("its parent gone while its input stays open (the parent changes): it ends within ~1 s", async () => {
    // a middle process starts the helper with a pipe as its input whose other end a sleep holds (it outlives the middle
    // one), then is SIGKILLed: no end of input, only the parent changes
    const mid = Bun.spawn(["/bin/bash", "-c", `exec 3< <(exec sleep 30); h=$!; "$0" --no-env-file "$1" / <&3 >/dev/null 2>&1 & echo "$! $h"; wait`, process.execPath, helperJs], { stdin: "ignore", stdout: "pipe", stderr: "ignore", env: HELPER_ENV });
    const reader = mid.stdout.getReader();
    const [pid, holder] = new TextDecoder().decode((await reader.read()).value).trim().split(" ").map(Number) as [number, number];
    expect([pid > 1, holder > 1]).toEqual([true, true]);
    try {
      await Bun.sleep(300); // the helper runs (its first parent seen)
      expect(alive(pid)).toBe(true);
      mid.kill("SIGKILL");
      await mid.exited;
      await poll("the orphaned helper gone", () => !alive(pid), { ms: 3000, every: 50 });
    } finally {
      for (const p of [pid, holder]) try { process.kill(p, "SIGKILL"); } catch {}
    }
  });
});
