// The file tools run in the sandboxed fs helper: TOCTOU race, FIFO refusal, timeouts and restarts, backoff, size cap,
// fd leaks, the helper pool.
// Run: bun test tests/unit-fs-helper.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and sandbox).
import { describe, expect, test } from "bun:test";
import { readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { SandboxFs } from "../src/sandbox.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { buildFsHelper } from "../src/fs-pool.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { testSandbox } from "./helpers/sandbox.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_NET, PIAYN_TEST_PORT and PIAYN_BWRAP are taken
// from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
// A sandbox exactly like the server's (tests/helpers/sandbox.ts): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, layout, sh, helperJs, sfs, sandbox } = await testSandbox(tmp);

describe("file tools run in the sandbox helper (TOCTOU)", () => {
  // Races read/write/openBinaryReader against a swapper that atomically flips race.txt between a regular file and a
  // symlink to a host file outside the workspace. Returns how often the host file's content was read or overwritten.
  async function race(env: any, ms: number) {
    const outside = join(tmp, "outside-secret.txt");
    writeFileSync(outside, "TOP-SECRET-OUTSIDE");
    const swapper = Bun.spawn(["bash", "-c", `cd ${ws}; while :; do echo benign > race.tmp; mv -f race.tmp race.txt; ln -sfn ${outside} race.lnk; mv -fT race.lnk race.txt; done`], { stderr: "ignore" });
    const st = { reads: 0, okReads: 0, deniedByCheck: 0, failedInHelper: 0, leaked: 0, overwritten: 0 };
    const until = Date.now() + ms;
    while (Date.now() < until) {
      const r = await env.readTextFile("race.txt", ctx);
      st.reads++;
      if (r.ok) { st.okReads++; if (String(r.value).includes("TOP-SECRET")) st.leaked++; }
      else if (r.error.code === "permission_denied") st.deniedByCheck++;
      else st.failedInHelper++; // passed the host check, then hit the swapped symlink: the target does not exist in the sandbox
      await env.writeFile("race.txt", "overwritten", ctx);
      if (readFileSync(outside, "utf8") !== "TOP-SECRET-OUTSIDE") { st.overwritten++; writeFileSync(outside, "TOP-SECRET-OUTSIDE"); }
      const b = await env.openBinaryReader("race.txt", undefined, ctx);
      if (b.ok) {
        const chunk = await b.value.read(0, 100, ctx);
        if (chunk.ok && Buffer.from(chunk.value.bytes ?? chunk.value).toString().includes("TOP-SECRET")) st.leaked++;
        await b.value.close(ctx);
      }
    }
    swapper.kill(9);
    await swapper.exited;
    rmSync(join(ws, "race.txt"), { force: true });
    return st;
  }
  test("symlink swapped between the host check and the I/O never reaches a host file", async () => {
    const control = await race(createConfinedEnv(ws, sh), 3000); // host-side I/O (the old design), for comparison
    const st = await race(createConfinedEnv(ws, sh, { fs: sfs }), 4000);
    console.log(`race control (host I/O, no helper): ${JSON.stringify(control)}`);
    console.log(`race sandbox helper: ${JSON.stringify(st)}`);
    expect(st.leaked).toBe(0);
    expect(st.overwritten).toBe(0);
    expect(control.leaked + control.overwritten).toBeGreaterThan(0); // same workload without the helper: the window is real
    expect(st.reads).toBeGreaterThan(50);
  }, 30000);
  test("FIFO / device / socket: writes and reads fail fast and cleanly (no hang)", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: sfs });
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
  test("per-call timeout: only that call fails; a concurrent unrelated call succeeds; helper replaced", async () => {
    writeFileSync(join(ws, "after-fifo.txt"), "fine");
    const quick = new SandboxFs(helperJs, layout, () => {}, 500);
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
    const d = new SandboxFs(dying, layout, () => {}, 5000);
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
    const p = new SandboxFs(prod, layout, () => {}, 2000);
    const r = await p.call("__sleep", [10]);
    expect(r.ok).toBe(false);
    p.stop();
  }, 20000);
  test("an unparsable helper response kills the helper and fails pending calls", async () => {
    const bad = join(tmp, "bad-helper.js");
    writeFileSync(bad, `process.stdout.write(JSON.stringify({ready:true})+"\\n"); process.stdin.on("data", () => process.stdout.write("this is not json\\n"));`);
    const b = new SandboxFs(bad, layout, () => {}, 5000);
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
    const r1 = await sfs.call("readTextFile", [big]);
    const r2 = await sfs.call("readBinaryFile", [join(ws, "eleven.txt")]);
    const r3 = await sfs.call("readTextLines", [big]);
    const elapsed = Date.now() - t0;
    const ok9 = await sfs.call("readTextFile", [join(ws, "nine.txt")]);
    console.log(`size cap: 64GiB/11MB refused in ${elapsed}ms: ${r1.error?.code} "${String(r1.error?.message).replace(ws, "<ws>")}"; 9MB ok=${ok9.ok}`);
    for (const r of [r1, r2, r3]) { expect(r.ok).toBe(false); expect(r.error.code).toBe("file_too_large"); }
    expect(r1.error.message).toContain(", over the 10.0 MiB limit");
    expect(ok9.ok && ok9.value.length).toBe(9 * 1024 * 1024);
    // the edit tool goes through readTextFile: same refusal, through ConfinedEnv
    const env: any = createConfinedEnv(ws, sh, { fs: sfs });
    const e = await env.readTextFile("big-sparse.txt", ctx);
    expect(e.ok).toBe(false);
    expect(e.error.code).toBe("file_too_large");
    rmSync(big); rmSync(join(ws, "eleven.txt")); rmSync(join(ws, "nine.txt"));
  }, 30000);
  test("the helper itself cannot see host files even when asked directly", async () => {
    const r = await sfs.call("readTextFile", [join(homedir(), ".pi", "agent", "models.json")]);
    expect(r.ok).toBe(false);
    const r2 = await sfs.call("readTextFile", [join(home, "models.json")]);
    expect(r2.ok).toBe(false);
  });
  test("binary readers lease their own helper: concurrent sessions interleave reads without mixing handles", async () => {
    writeFileSync(join(ws, "ra.txt"), "A".repeat(5000));
    writeFileSync(join(ws, "rb.txt"), "B".repeat(5000));
    const pool = new SandboxFs(helperJs, layout, () => {}, 5000);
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
    const hostFds = () => require("node:fs").readdirSync("/proc/self/fd").length;
    const pool = new SandboxFs(helperJs, layout, () => {}, 5000, { max: 1, maxIdle: 1 });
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
    const quick = new SandboxFs(helperJs, layout, () => {}, 300, { max: 1, maxIdle: 1 });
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
    await Bun.sleep(300);
    console.log(`timeout path: 3 leased readers timed out, restarts=${quick.restarts}, host fds ${hostT0} -> ${hostFds()}`);
    expect(hostFds()).toBeLessThanOrEqual(hostT0 + 2); // killed helpers' pipes are closed
    // a reader that is never closed is reclaimed (helper killed, slot freed)
    const forgetful = new SandboxFs(helperJs, layout, () => {}, 5000, { max: 1, maxIdle: 1, readerMs: 300 });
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
    const d = new SandboxFs(dying, layout, () => {}, 5000, { max: 2, maxIdle: 1 });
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
    const m = new SandboxFs(mute, layout, () => {}, 5000, { readyMs: 400 });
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
    const c = new SandboxFs(crash, layout, () => {}, 5000);
    const rc = await c.call("exists", [ws]);
    console.log(`ready timeout: failed in ${el}ms (${r.error.message}); crash at start: ${rc.error?.message}, restarts=${c.restarts}, backoff=${c.backoffMs()}ms`);
    expect(rc.ok).toBe(false);
    expect(c.restarts).toBe(1);
    expect(c.backoffMs()).toBe(100);
    c.stop();
  }, 30000);
});
