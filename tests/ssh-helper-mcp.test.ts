// The SSH remote helper's mcp mode (Stage 7.6c, D394; the wave 7.6 design §4.1, §4.2): an MCP stdio server started on
// the host by the helper — the bundle (test build) run by bun over test channels (tests/helpers/ssh-helper.ts), in
// process for the OS adapters, and once over the fake ssh's master (src/ssh/remote.ts mcpHost):
// - the ops: which (PATH's absolute entries, the realpath), pin (sha256, size, identity), resolve (the host's resolver,
//   IP literals only), prep (MCP's folders 700, the managed npmrc files 600, a link refused);
// - spawn: JSON-RPC both ways with fake-mcp, the neutral folder, PIAYN_MCP_RUN, piayn's own command's environment
//   (ownCommandEnv), the pidfile {mcp: true}; no cap over its life; the pin checked before the spawn; where it runs; a
//   program not found; stderr cut by line and by second (counted in `s` frames); the stdin it holds capped;
// - its end: the channel gone, the heartbeat lost, `k` (SIGTERM, termMs, a second `k`), its own exit — and what it
//   started that left its group (a setsid child with its PIAYN_MCP_RUN, one with an empty environment the tracker saw,
//   an orphan of that kind) ended with it; the reaper after a helper that died;
// - macOS through the darwin adapter with this machine's procps ps (it takes the same -A -o keywords; -E is turned into
//   procps' `e`): the tree from ps, the nonce from ps -E, the same cleanup; the pure parts (the ps table, treeOf, the
//   freeze-and-kill order) over fake tables;
// - (Stage 7.6h, D401) a Windows host, in process through a Windows adapter on this machine: the server spawned
//   directly (no cmd or PowerShell, in the helper's own group: not detached), after the helper joined a job object (a
//   job here: the server's tree by its parent PIDs), piayn's own environment by Windows' rules; a batch file never
//   started; its end (`k`: the server alone first; the channel, the heartbeat, its own exit: the job's end); without a
//   job the run mode's D374 tracker and kill; which (cmd's order, .com .exe .bat .cmd) and pin (exec: .exe .com) by
//   Windows' rules;
// - the client: a hostile helper's frames end the run as closed (never trusted).
// Run: bun test tests/ssh-helper-mcp.test.ts
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { argsOf, parentPid } from "../src/platform/proc.ts";
import { encodeFrame, jsonFrame, syncLine } from "../src/ssh/frames.ts";
import {
  buildRemoteHelper, ensureHelper, helperCommand, HelperError, newNonce, reapRemote, type HelperBundle, type HelperHost, type HelperOpen,
} from "../src/ssh/helper-client.ts";
import {
  mcpCall, mcpPin, mcpPrep, mcpResolve, mcpSpawn, mcpSpawnParams, mcpStart, mcpWhich, plainIp, type McpEnd, type McpProc,
} from "../src/ssh/helper-mcp.ts";
import { checkMcpSpawn, mcpPinFiles, runMcp, winWhichFile } from "../src/ssh/remote-mcp.ts";
import { hostFlavor } from "../src/ssh/remote-fs.ts";
import type { WinJobOpen } from "../src/ssh/remote-winjob.ts";
import { darwinAdapter, hostAdapter, windowsAdapter, type OsAdapter, type OsRun } from "../src/ssh/remote-os.ts";
import type { RunIo } from "../src/ssh/remote-run.ts";
import { endTree, parsePsMarked, parsePsTable, trackTree, treeOf, type ProcTable, type TreeOs, type TreeTracking } from "../src/ssh/remote-tree.ts";
import { createSshRemote, type SshRemote } from "../src/ssh/remote.ts";
import { SshHosts } from "../src/ssh/hosts.ts";
import { createSshTransport, type SshTransport } from "../src/ssh/transport.ts";
import { SSH_FRAME, SSH_MCP_LIMITS, SSH_PATHS, type SshChannel } from "../src/ssh/types.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { localChannels, type LocalChannels } from "./helpers/ssh-helper.ts";
import { fakeSsh, helperRuntime, sshEnv } from "./helpers/ssh.ts";

setDefaultTimeout(10_000); // (Stage 12.3x) twice its waits' longest cap (5 s): a slow wait fails with its message, not bun's kill of the file's processes

// (Stage 11.8u, FX10) run markers of this run's own: a fixed one is another run's too (tests/lint-fixed-nonce.test.ts)
const NONCE_0 = randomBytes(16).toString("hex"), NONCE_A = randomBytes(16).toString("hex"), NONCE_B = randomBytes(16).toString("hex"), NONCE_C = randomBytes(16).toString("hex"), NONCE_D = randomBytes(16).toString("hex");

cleanEnv();
// (Stage 10.6f) this machine's OS adapter (Linux or macOS): the helper run here reads start times, groups and its tree with it
const HOST = hostAdapter();
const HOST_TREE = HOST.tree!;
const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };
const tmp = tmpHome("piayn-shm-");
const BUN = "/usr/local/bin/bun";
const NODE = Bun.which("node") ?? undefined;
const NODE_OK = !!NODE && /^\/[A-Za-z0-9/._+-]+$/.test(NODE);
const FAKE_MCP = join(ROOT, "tests", "fixtures", "fake-mcp.ts");
const SRV = "srv-mcp";
const PATH = "/usr/local/bin:/usr/bin:/bin";
const ID = "m0123456789";
const chans: LocalChannels[] = [];
const procs: McpProc[] = [];
let t: SshTransport | undefined, r: SshRemote | undefined;
afterAll(async () => {
  for (const p of procs) p.kill();
  for (const c of chans) for (const p of c.procs) try { p.kill(9); } catch {}
  for (const pid of pidsOf(`(/bin/)?sleep 8[0-9]+\\.${TAG}`)) try { process.kill(pid, "SIGKILL"); } catch {}
  r?.stop();
  await t?.close();
});

/** (Stage 4.7v's bound) a test that starts `n` helpers (each a bun loading the bundle behind a login shell). */
const helpers = (n: number) => 5_000 + n * 2_500;
const pidsOf = (pattern: string) => Bun.spawnSync(["pgrep", "-xf", pattern]).stdout.toString().split("\n").filter(Boolean).map(Number);
const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const rejection = async (p: Promise<unknown>): Promise<any> => { try { await p; } catch (e) { return e; } throw new Error("expected a rejection"); };
const sha = (b: Uint8Array | string) => new Bun.CryptoHasher("sha256").update(b).digest("hex");

function host(name: string) {
  const home = join(tmp, name);
  mkdirSync(home, { recursive: true });
  const c = localChannels(home, { motd: "Welcome!\n" });
  chans.push(c);
  return { home: realpathSync(home), c };
}
const hostOf = (open: HelperOpen): HelperHost => ({ open, family: "posix", runtime: helperRuntime(BUN), bundle, serverId: SRV, host: "h0123456789" });

let bundle: HelperBundle;
let main: { home: string; c: LocalChannels };
let h: HelperHost;
beforeAll(async () => {
  bundle = await buildRemoteHelper(true);
  main = host("remote");
  h = hostOf(main.c.open);
  await ensureHelper(h);
});

/**
 * Starts `argv` in the mcp mode on `on` (default the main host) — the test build's hooks (`__idleMs`, `__trackMs`,
 * `__stdinHeld`) merged into the params — and keeps it for the file's afterAll.
 */
async function start(argv: string[], o: { env?: Record<string, string>; cwd?: any; pin?: any[]; termMs?: number; hooks?: Record<string, unknown>; heartbeatMs?: number; on?: HelperHost; rt?: string } = {}): Promise<McpProc> {
  const on = o.on ?? h;
  const params = { ...mcpSpawnParams({ argv, cwd: o.cwd ?? { kind: "neutral", id: ID }, env: o.env ?? { PATH, HOME: main.home }, pin: o.pin ?? [], serverId: SRV, host: "h0123456789", ...(o.termMs !== undefined ? { termMs: o.termMs } : {}) }), ...(o.hooks ?? {}) };
  const ch = await on.open({ command: helperCommand("posix", helperRuntime(o.rt ?? BUN), bundle.sha12, "mcp"), kind: "long" });
  const p = await mcpSpawn(ch, params, o.heartbeatMs ? { heartbeatMs: o.heartbeatMs } : {});
  procs.push(p);
  return p;
}
/** Everything a stream gives until its end. */
async function all(s: ReadableStream<Uint8Array>): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  for await (const c of s as any as AsyncIterable<Uint8Array>) parts.push(c);
  return Buffer.concat(parts);
}
/** JSON-RPC over a proc: request(method, params) answers the result (an error throws). */
function rpc(p: McpProc) {
  const waiting = new Map<number, (m: any) => void>();
  let buf = "", next = 1;
  void (async () => {
    for await (const c of p.stdout as any as AsyncIterable<Uint8Array>) {
      buf += dec(c);
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        try { const m = JSON.parse(line); waiting.get(m.id)?.(m); } catch {}
      }
    }
  })();
  return async (method: string, params: unknown = {}): Promise<any> => {
    const id = next++;
    const got = new Promise<any>((res) => waiting.set(id, res));
    await p.write(enc(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`));
    const m = await got;
    if (m.error) throw new Error(m.error.message);
    return m.result;
  };
}
const runDir = (home: string) => join(home, ".cache", "piayn", SRV, "run", "h0123456789");
const pidfile = (home: string, p: McpProc) => join(runDir(home), `${p.nonce}.json`);

// ---- the ops ----------------------------------------------------------------------------------------------------------

describe("the ops (which, pin, resolve, prep)", () => {
  test("which: a bare name from PATH's absolute entries (its realpath), an absolute name, never a relative entry or a file it may not run", async () => {
    const bin = join(main.home, "bin"), rel = join(main.home, "rel"), nox = join(main.home, "noexec");
    for (const d of [bin, rel, nox]) mkdirSync(d, { recursive: true });
    for (const f of [join(bin, "tool"), join(rel, "tool2")]) { writeFileSync(f, "#!/bin/sh\necho x\n"); chmodSync(f, 0o755); }
    symlinkSync(join(bin, "tool"), join(bin, "link-tool"));
    writeFileSync(join(nox, "nx"), "#!/bin/sh\n");
    chmodSync(join(nox, "nx"), 0o644);
    const got = await mcpWhich(h, ["tool", "link-tool", "nx", "tool2", "missing", "/bin/sh", "./tool"], `rel::.:${bin}:${nox}`);
    expect(got).toEqual({ tool: join(bin, "tool"), "link-tool": join(bin, "tool"), nx: null, tool2: null, missing: null, "/bin/sh": realpathSync("/bin/sh"), "./tool": null });
    expect((await rejection(mcpWhich(h, Array.from({ length: SSH_MCP_LIMITS.names + 1 }, (_, i) => `n${i}`), PATH))).code).toBe("invalid");
    expect((await rejection(mcpWhich(h, ["a\0b"], PATH))).code).toBe("invalid");
  }, helpers(3));

  test("pin: the realpath, sha256, size and identity; a missing file refused by its index; a relative path refused", async () => {
    const f = join(main.home, "pinned.sh");
    writeFileSync(f, "#!/bin/sh\necho pinned\n");
    symlinkSync(f, join(main.home, "pinned-link"));
    const [a, b] = await mcpPin(h, [f, join(main.home, "pinned-link")]);
    expect([a!.path, a!.real, a!.sha256, a!.size, typeof a!.identity]).toEqual([f, f, sha(readFileSync(f)), statSync(f).size, "string"]);
    expect([b!.path, b!.real, b!.identity]).toEqual([join(main.home, "pinned-link"), f, a!.identity]);
    const gone = await rejection(mcpPin(h, [f, join(main.home, "nope")]));
    expect([gone.code, gone.params?.params]).toEqual(["not_found", { index: 1 }]);
    expect((await rejection(mcpPin(h, ["relative/x"]))).code).toBe("invalid");
  }, helpers(3));

  test("resolve: the host's own answer as IP literals (H's remote HTTP, 7.6e); a name that does not resolve; a bad name", async () => {
    const lo = await mcpResolve(h, "localhost");
    expect(lo.length).toBeGreaterThan(0);
    expect(lo.every((a) => a === "127.0.0.1" || a === "::1")).toBe(true);
    // a literal is answered here, as plainIp has it (no host asked: this host's channel would fail)
    const nowhere = { ...h, open: async () => { throw new Error("no channel for a literal"); } };
    expect([await mcpResolve(nowhere, "127.0.0.1"), await mcpResolve(nowhere, "::1"), await mcpResolve(nowhere, "::ffff:127.0.0.1"), await mcpResolve(nowhere, "0:0:0:0:0:0:0:1")]).toEqual([["127.0.0.1"], ["::1"], ["127.0.0.1"], ["::1"]]);
    expect((await rejection(mcpResolve(nowhere, "fe80::1%lo"))).code).toBe("invalid");
    expect([plainIp("10.0.0.1"), plainIp("::ffff:a00:1"), plainIp("2001:DB8::1"), plainIp("1.2.3"), plainIp("010.0.0.1"), plainIp("fe80::1%eth0"), plainIp("x"), plainIp(42)])
      .toEqual(["10.0.0.1", "10.0.0.1", "2001:db8::1", undefined, undefined, undefined, undefined, undefined]);
    expect((await rejection(mcpResolve(h, "no-such-host.invalid"))).code).toBe("dns_failed");
    for (const bad of ["bad name", "-x", "", "a".repeat(300), "x/y"]) expect([bad, (await rejection(mcpResolve(h, bad))).code]).toEqual([bad, "invalid"]);
  }, helpers(9));

  test("prep: MCP's folders under ~/.cache/piayn/<serverId>/mcp (700), the managed npmrc files (600, kept), a link there refused", async () => {
    const p = await mcpPrep(h, ID);
    const dir = join(main.home, ".cache", "piayn", SRV, "mcp");
    expect(p).toEqual({ home: main.home, dir, cwd: join(dir, "cwd", ID), npmrc: join(dir, "npmrc"), npmrcGlobal: join(dir, "npmrc-global"), npmCache: join(dir, "cache", "npm"), uvCache: join(dir, "cache", "uv"), python: join(dir, "python"), scope: expect.stringMatching(/^[0-9a-f]{16}$/) }); // (Stage 7.7d: this account's scope)
    for (const d of [dir, p.cwd, p.npmCache, p.uvCache, p.python]) expect([d, statSync(d).mode & 0o777]).toEqual([d, 0o700]);
    for (const f of [p.npmrc, p.npmrcGlobal]) expect([f, statSync(f).mode & 0o777, readFileSync(f, "utf8")]).toEqual([f, 0o600, ""]);
    writeFileSync(p.npmrc, "registry=https://example.invalid/\n");
    await mcpPrep(h);
    expect(readFileSync(p.npmrc, "utf8")).toBe("registry=https://example.invalid/\n"); // an owner's own setting is not wiped
    symlinkSync(join(main.home, "bin"), join(dir, "cwd", "m9999999999"));
    expect((await rejection(mcpPrep(h, "m9999999999"))).code).toBe("unsafe_folder");
    expect((await rejection(mcpPrep(h, "../x"))).code).toBe("invalid");
  }, helpers(3));
});

// ---- spawn ----------------------------------------------------------------------------------------------------------------

describe("spawn", () => {
  test("fake-mcp both ways: initialize, tools/list, a call; the neutral folder, PIAYN_MCP_RUN, piayn's own environment; the pidfile; stdin's end ends it", async () => {
    const marker = join(tmp, "marker.json");
    const p = await start([BUN, FAKE_MCP, "--marker", marker], { env: { PATH, HOME: main.home, NODE_OPTIONS: "--require /tmp/x.js", MY_SECRET: "s3cr3t-value" } });
    expect(p.moved).toEqual([]);
    const call = rpc(p);
    const init = await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } });
    expect(init.serverInfo.name).toBe("fake-mcp");
    expect((await call("tools/list")).tools.map((x: any) => x.name)).toContain("echo");
    const has = async (name: string) => (await call("tools/call", { name: "env_has", arguments: { name } })).content[0].text;
    expect([await has("PIAYN_MCP_RUN"), await has("MY_SECRET"), await has("NODE_OPTIONS")]).toEqual(["yes", "yes", "no"]); // --require: never for piayn's own command (D387)
    const m = JSON.parse(readFileSync(marker, "utf8"));
    const cwd = join(main.home, ".cache", "piayn", SRV, "mcp", "cwd", ID);
    expect([m.cwd, m.pgid, statSync(cwd).mode & 0o777]).toEqual([cwd, m.pid, 0o700]);
    const rec = JSON.parse(readFileSync(pidfile(main.home, p), "utf8"));
    expect([rec.pid, rec.pgid, rec.mcp, Array.isArray(rec.desc), typeof rec.start, statSync(pidfile(main.home, p)).mode & 0o777, rec.id]).toEqual([m.pid, m.pid, true, true, "string", 0o600, ID]); // (Stage 7.7b: its server's id)
    p.end();
    expect(await p.ended).toEqual({ exit: { code: 0, signal: null } });
    expect(existsSync(pidfile(main.home, p))).toBe(false);
  }, helpers(1));

  test("no cap over its life: megabytes out and in, as they come", async () => {
    const p = await start(["/bin/sh", "-c", "head -c 5000000 /dev/zero; cat"]);
    const out = all(p.stdout);
    const chunk = new Uint8Array(1024 * 1024).fill(121);
    for (let i = 0; i < 3; i++) await p.write(chunk);
    p.end();
    const got = await out;
    expect([got.length, got[0], got[got.length - 1]]).toEqual([5_000_000 + 3 * 1024 * 1024, 0, 121]);
    expect(await p.ended).toEqual({ exit: { code: 0, signal: null } });
  }, helpers(1));

  test("the pin, checked right before the spawn: the same file runs; a new identity with the same bytes is answered (moved); other bytes or a link pointed elsewhere refused", async () => {
    const f = join(main.home, "server.sh"), other = join(main.home, "other.sh"), link = join(main.home, "server-link");
    writeFileSync(f, "#!/bin/sh\necho pinned-ran\n");
    chmodSync(f, 0o755);
    writeFileSync(other, "#!/bin/sh\necho pinned-ran\n");
    chmodSync(other, 0o755);
    symlinkSync(f, link);
    const pin = await mcpPin(h, [link]);
    const run = async (pinned: any[]) => { const p = await start([link], { pin: pinned }); const out = dec(await all(p.stdout)); await p.ended; return { out, moved: p.moved }; };
    expect(await run(pin)).toEqual({ out: "pinned-ran\n", moved: [] });
    utimesSync(f, new Date(), new Date(Date.now() + 5000));
    const moved = await run(pin);
    expect(moved.out).toBe("pinned-ran\n");
    expect(moved.moved.map((x) => x.path)).toEqual([link]);
    expect(moved.moved[0]!.identity).not.toBe(pin[0]!.identity);
    writeFileSync(f, "#!/bin/sh\necho changed\n");
    const changed = await rejection(start([link], { pin }));
    expect([changed instanceof HelperError, changed.code]).toEqual([true, "pin_changed"]);
    writeFileSync(f, "#!/bin/sh\necho pinned-ran\n");
    // what runs must be a pinned file: another program with the pin of this one is refused
    const notThis = await rejection(start([other], { pin: await mcpPin(h, [link]) }));
    expect([notThis.code, notThis.message]).toEqual(["pin_changed", "the program that would run is not an approved file"]);
    rmSync(link);
    symlinkSync(other, link); // the same bytes, another file
    expect((await rejection(start([link], { pin }))).code).toBe("pin_changed");
  }, helpers(6));

  test("where it runs: the neutral folder a link is refused; cwd project is the root, a root gone refused; a program never from a relative PATH entry", async () => {
    const proj = join(main.home, "proj");
    mkdirSync(proj, { recursive: true });
    const p = await start(["/bin/pwd"], { cwd: { kind: "project", root: proj } });
    expect(dec(await all(p.stdout))).toBe(`${proj}\n`);
    expect((await rejection(start(["/bin/pwd"], { cwd: { kind: "project", root: join(main.home, "gone") } }))).code).toBe("project_missing");
    const cwds = join(main.home, ".cache", "piayn", SRV, "mcp", "cwd");
    mkdirSync(cwds, { recursive: true });
    symlinkSync(proj, join(cwds, "m1111111111"));
    expect((await rejection(start(["/bin/pwd"], { cwd: { kind: "neutral", id: "m1111111111" } }))).code).toBe("unsafe_folder");
    writeFileSync(join(proj, "planted"), "#!/bin/sh\necho planted\n");
    chmodSync(join(proj, "planted"), 0o755);
    const nf = await rejection(start(["planted"], { cwd: { kind: "project", root: proj }, env: { PATH: `.:rel:${PATH}`, HOME: main.home } }));
    expect([nf.code, nf.message]).toEqual(["command_not_found", "not found: planted"]);
  }, helpers(4));

  test("stderr: a line over its cap cut, more than the second's share dropped, both counted in `s` frames; every byte accounted for", async () => {
    const big = SSH_MCP_LIMITS.stderrLine * 3;
    const lines = 300;
    const script = `printf '%${big}s\\n' x | tr ' ' a >&2; i=0; while [ $i -lt ${lines} ]; do printf '%1000s\\n' y >&2; i=$((i+1)); done`;
    const skipped = { bytes: 0, lines: 0 };
    const p = await mcpStart(h, { argv: ["/bin/sh", "-c", script], cwd: { kind: "neutral", id: ID }, env: { PATH, HOME: main.home }, pin: [] }, { onSkipped: (s) => { skipped.bytes += s.bytes; skipped.lines += s.lines; } });
    procs.push(p);
    const err = await all(p.stderr);
    await p.ended;
    const text = dec(err).split("\n");
    expect(text[0]!.length).toBe(SSH_MCP_LIMITS.stderrLine);
    expect(err.length).toBeLessThanOrEqual(SSH_MCP_LIMITS.stderrPerSec * 2);
    expect(err.length + skipped.bytes).toBe(big + 1 + lines * 1001);
    expect(skipped.lines).toBeGreaterThan(1);
  }, helpers(1));

  test("a cancelled stdout drops its data and the server goes on; an unread stderr is dropped and counted, never holding the channel", async () => {
    const skipped = { bytes: 0 };
    const p = await mcpStart(h, { argv: ["/bin/sh", "-c", "head -c 3000000 /dev/zero; head -c 3000000 /dev/zero >&2; echo done"], cwd: { kind: "neutral", id: ID }, env: { PATH, HOME: main.home } }, { onSkipped: (s) => { skipped.bytes += s.bytes; } });
    procs.push(p);
    await p.stdout.cancel();
    expect(await p.ended).toEqual({ exit: { code: 0, signal: null } });
    expect(skipped.bytes).toBeGreaterThan(0);
  }, helpers(1));

  test("the stdin it holds for a server that does not read is capped: the run is killed", async () => {
    const p = await start(["/bin/sh", "-c", `exec /bin/sleep 80.${TAG}`], { hooks: { __stdinHeld: 256 * 1024, __stdinStallMs: 100 } });
    const chunk = new Uint8Array(512 * 1024);
    // (not awaited: a write into a channel whose far end stopped reading may never settle; the run's end says it all)
    for (let i = 0; i < 4; i++) void p.write(chunk).catch(() => {});
    expect(await p.ended).toEqual({ exit: { code: null, signal: "SIGKILL" } });
    expect(pidsOf(`/bin/sleep 80\\.${TAG}`)).toEqual([]);
  }, helpers(1));
});

// ---- the end ------------------------------------------------------------------------------------------------------------

/**
 * A server that starts, besides a child in its group: a setsid child carrying its PIAYN_MCP_RUN, orphaned at once (its
 * parent ends: only the nonce finds it); and one with an empty environment, orphaned once the file `hold` exists (only
 * the tracker that saw it below the server finds it: the test waits for its record first, letGo). `tail`: what the
 * server does then. (Stage 11.4f: no fixed 0.6 s any more, 10.8j's hold everywhere)
 */
const leaver = (n: string, tail: string, hold: string) => [
  `/bin/sleep 8${n}0.${TAG} &`,
  `/bin/sh -c '${NEW_SESSION} /bin/sleep 8${n}1.${TAG} </dev/null >/dev/null 2>&1 &'`,
  `/bin/sh -c '/usr/bin/env -i ${NEW_SESSION} /bin/sleep 8${n}2.${TAG} </dev/null >/dev/null 2>&1 & ${waitFile(hold)}' </dev/null >/dev/null 2>&1 &`,
  tail,
].join("\n");
const waitFile = (f: string) => `while [ ! -e ${f} ]; do /bin/sleep 0.05; done`;
const holdFile = (n: string, k = "") => join(tmp, `hold-${n}${k}`);
/** (Stage 10.6f) a new session, then exec of the rest (the same process: macOS has no setsid(1); perl is on both) */
const NEW_SESSION = '/usr/bin/perl -MPOSIX -e "POSIX::setsid();exec@ARGV"';
const left = (n: string) => pidsOf(`/bin/sleep 8${n}[0-2]\\.${TAG}`);
const parentOf = (pid: number) => parentPid(pid);
/** its command line as ps prints it (arguments joined by blanks), "" when it is gone */
const cmdlineOf = (pid: number) => argsOf(pid) ?? "";
/** the three are there and the empty-environment one is an orphan now (its parent, the shell held by `parent`, leaver's hold, ended) */
const spread = async (n: string, parent: string) => {
  await poll("its three children", () => left(n).length === 3, { ms: 5000 });
  await poll("the orphan", () => { const [pid] = pidsOf(`/bin/sleep 8${n}2\\.${TAG}`); return pid !== undefined && !cmdlineOf(parentOf(pid)).includes(parent); }, { ms: 5000 });
};
/**
 * (Stage 7.8i) The tracker has the orphan in its record (the server's pidfile under `home`): what a cut must end besides
 * the group and the nonce. (Was a fixed 300 ms: two looks of the tracker after the orphan's parent ended.)
 */
const tracked = async (n: string, home: string, p: McpProc) => {
  const [orphan] = pidsOf(`/bin/sleep 8${n}2\\.${TAG}`);
  await poll("the orphan in the tracker's record", () => {
    try { return (JSON.parse(readFileSync(pidfile(home, p), "utf8")).desc as [number, string][]).some(([pid]) => pid === orphan); } catch { return false; }
  }, { ms: 5000, every: 20 });
};
/** (Stage 11.4f) leaver's three children, the orphan in the tracker's record, then let go (its hold) and an orphan */
const letGo = async (n: string, home: string, p: McpProc) => {
  await poll("its three children", () => left(n).length === 3, { ms: 5000 });
  await tracked(n, home, p);
  writeFileSync(holdFile(n), "");
  await spread(n, holdFile(n));
};

describe("the end: the watchdog, `k`, its own exit, and what it started", () => {
  test("the channel gone or the heartbeat lost kills it; heartbeats keep it", async () => {
    const p = await start(["/bin/sh", "-c", `exec /bin/sleep 81.${TAG}`]);
    await poll("the server", () => pidsOf(`/bin/sleep 81\\.${TAG}`).length === 1, { ms: 5000 });
    p.kill();
    expect(await p.ended).toEqual({ closed: true });
    await poll("the watchdog", () => pidsOf(`/bin/sleep 81\\.${TAG}`).length === 0, { ms: 5000 });
    const lost = await start(["/bin/sh", "-c", `exec /bin/sleep 82.${TAG}`], { hooks: { __idleMs: 150 } });
    expect(await lost.ended).toEqual({ exit: { code: null, signal: "SIGKILL" } });
    expect(pidsOf(`/bin/sleep 82\\.${TAG}`)).toEqual([]);
    const kept = await start(["/bin/sleep", "0.5"], { hooks: { __idleMs: 300 }, heartbeatMs: 100 });
    expect(await kept.ended).toEqual({ exit: { code: 0, signal: null } });
  }, helpers(3));

  test("`k`: SIGTERM to its group, then killed termMs later or at a second `k`", async () => {
    const polite = await start(["/bin/sh", "-c", `exec /bin/sleep 83.${TAG}`]);
    await poll("the server", () => pidsOf(`/bin/sleep 83\\.${TAG}`).length === 1, { ms: 5000 });
    polite.terminate();
    expect(await polite.ended).toEqual({ exit: { code: null, signal: "SIGTERM" } });
    // (a trap "" is inherited: its sleep ignores SIGTERM too)
    const stubborn = await start(["/bin/sh", "-c", `trap "" TERM; /bin/sleep 84.${TAG} & wait`], { termMs: 300 });
    await poll("the server", () => pidsOf(`/bin/sleep 84\\.${TAG}`).length === 1, { ms: 5000 });
    stubborn.terminate();
    expect(await stubborn.ended).toEqual({ exit: { code: null, signal: "SIGKILL" } });
    expect(pidsOf(`/bin/sleep 84\\.${TAG}`)).toEqual([]);
    const twice = await start(["/bin/sh", "-c", `trap "" TERM; /bin/sleep 85.${TAG} & wait`], { termMs: 30_000 });
    await poll("the server", () => pidsOf(`/bin/sleep 85\\.${TAG}`).length === 1, { ms: 5000 });
    twice.terminate();
    await Bun.sleep(100);
    twice.terminate();
    expect(await Promise.race([twice.ended, Bun.sleep(10_000).then(() => "still running")])).toEqual({ exit: { code: null, signal: "SIGKILL" } });
  }, helpers(3) + 10_000);

  test("what left its group goes with it: on its own exit, and when the channel is gone", async () => {
    // (its own exit once the orphan was let go: the file holdFile("6", "-end"))
    const own = await start(["/bin/sh", "-c", leaver("6", `${waitFile(holdFile("6", "-end"))}; exit 0`, holdFile("6"))], { hooks: { __trackMs: 100 } });
    await letGo("6", main.home, own);
    writeFileSync(holdFile("6", "-end"), "");
    expect(await own.ended).toEqual({ exit: { code: 0, signal: null } });
    await poll("everything it started", () => left("6").length === 0, { ms: 5000 });
    const cut = await start(["/bin/sh", "-c", leaver("7", "exec /bin/sleep 600", holdFile("7"))], { hooks: { __trackMs: 100 } });
    await letGo("7", main.home, cut);
    cut.kill();
    await poll("everything it started", () => left("7").length === 0, { ms: 5000 });
  }, helpers(2) + 5_000);

  test("the reaper: a helper that died leaves its pidfile; the next reap ends the group, what the tracker saw and what carries the nonce", async () => {
    const reaper = host("reaper");
    const rh = hostOf(reaper.c.open);
    await ensureHelper(rh);
    const p = await start(["/bin/sh", "-c", leaver("8", "exec /bin/sleep 600", holdFile("8"))], { hooks: { __trackMs: 100 }, env: { PATH, HOME: reaper.home }, on: rh });
    await letGo("8", reaper.home, p);
    const file = pidfile(reaper.home, p);
    await poll("the tracker's record", () => (JSON.parse(readFileSync(file, "utf8")).desc?.length ?? 0) >= 2, { ms: 5000 });
    const rec = JSON.parse(readFileSync(file, "utf8"));
    const helper = parentOf(rec.pid);
    expect(cmdlineOf(helper).split(" ").at(-1)).toBe("mcp");
    process.kill(helper, "SIGKILL");
    expect(await p.ended).toEqual({ closed: true });
    expect([left("8").length, existsSync(file), alive(rec.pid)]).toEqual([3, true, true]);
    writeFileSync(join(runDir(reaper.home), `${NONCE_C}.json`), JSON.stringify({ pid: 1, pgid: 1, start: "x", mcp: true, desc: [[1, "x"], ["a", 2]] }));
    // a record of another boot names a live process with its start: removed, nothing killed (its start counts from that boot).
    // (Stage 10.6f) Only where start times count from the boot (Linux: ticks since it, the tree's bootId); macOS' are
    // dates (ps lstart): no boot to tell, the record names the live process as itself — that part is Linux's alone.
    const BOOT = HOST_TREE.bootId?.();
    if (!BOOT) console.warn(`tests/ssh-helper-mcp.test.ts: "a record of another boot" skipped on ${process.platform} (Linux only: start times counted from the boot)`);
    const other = Bun.spawn(["/bin/sleep", `879.${TAG}`], { detached: true, stdio: ["ignore", "ignore", "ignore"] }); // (its own session)
    await poll("the other process", () => pidsOf(`/bin/sleep 879\\.${TAG}`).length === 1, { ms: 5000 });
    const [opid] = pidsOf(`/bin/sleep 879\\.${TAG}`);
    const ostart = HOST.startTime(opid!);
    if (BOOT) writeFileSync(join(runDir(reaper.home), `${NONCE_D}.json`), JSON.stringify({ pid: opid, pgid: opid, start: ostart, mcp: true, boot: "another-boot", desc: [[opid, ostart]] }));
    expect(await reapRemote(rh)).toEqual({ killed: 1, removed: BOOT ? 3 : 2 });
    await poll("everything it started", () => left("8").length === 0 && !cmdlineOf(rec.pid).includes("sleep"), { ms: 5000 });
    expect([existsSync(file), rec.boot, pidsOf(`/bin/sleep 879\\.${TAG}`)]).toEqual([false, BOOT ?? null, [opid!]]);
    other.kill(9);
    // a SIGTERM or SIGHUP to the helper itself ends the server first: nothing is left for the reaper
    for (const [n, sig] of [["1", "SIGTERM"], ["2", "SIGHUP"]] as const) {
      const q = await start(["/bin/sh", "-c", leaver(n, "exec /bin/sleep 600", holdFile(n))], { hooks: { __trackMs: 100 }, env: { PATH, HOME: reaper.home }, on: rh });
      await letGo(n, reaper.home, q);
      const qrec = JSON.parse(readFileSync(pidfile(reaper.home, q), "utf8"));
      process.kill(parentOf(qrec.pid), sig);
      expect([sig, await q.ended]).toEqual([sig, { exit: { code: null, signal: "SIGKILL" } }]);
      await poll("everything it started", () => left(n).length === 0, { ms: 5000 });
      expect(existsSync(pidfile(reaper.home, q))).toBe(false);
    }
  }, helpers(6));
});

(NODE_OK ? describe : describe.skip)("the helper run by node (a host whose runtime is node)", () => {
  test("fake-mcp both ways, piayn's own environment for node's flags, the stdin cap, what left its group on a cut", async () => {
    const p = await start([BUN, FAKE_MCP], { rt: NODE, env: { PATH, HOME: main.home, NODE_OPTIONS: "--require /tmp/x.js --max-old-space-size=64" } });
    const call = rpc(p);
    expect((await call("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } })).serverInfo.name).toBe("fake-mcp");
    expect((await call("tools/call", { name: "env_has", arguments: { name: "PIAYN_MCP_RUN" } })).content[0].text).toBe("yes");
    p.end();
    expect(await p.ended).toEqual({ exit: { code: 0, signal: null } });
    const capped = await start(["/bin/sh", "-c", `exec /bin/sleep 80.${TAG}`], { rt: NODE, hooks: { __stdinHeld: 256 * 1024 } });
    for (let i = 0; i < 4; i++) void capped.write(new Uint8Array(512 * 1024)).catch(() => {});
    expect(await capped.ended).toEqual({ exit: { code: null, signal: "SIGKILL" } });
    const cut = await start(["/bin/sh", "-c", leaver("5", "exec /bin/sleep 600", holdFile("5"))], { rt: NODE, hooks: { __trackMs: 100 } });
    await letGo("5", main.home, cut);
    cut.kill();
    await poll("everything it started", () => left("5").length === 0, { ms: 5000 });
  }, helpers(3) + 5_000);
});

// ---- the OS adapters in process --------------------------------------------------------------------------------------

/** A RunIo in this process: the frames sent, and the server's side (frames in, the channel's end). */
function memIo() {
  const sent: { type: string; payload: Uint8Array }[] = [];
  let sub: ((type: string, payload: Uint8Array) => void) | undefined, onEnd: (() => void) | undefined;
  let done!: () => void;
  const finished = new Promise<void>((res) => { done = res; });
  const io: RunIo = {
    send: (type, payload) => { sent.push({ type, payload: typeof payload === "string" ? enc(payload) : payload }); return true; },
    drain: (cb) => cb(),
    finish: (type, payload) => { sent.push({ type, payload: enc(payload) }); done(); },
    frames: (f, end) => { sub = f; onEnd = end; },
  };
  const json = (type: string) => sent.filter((f) => f.type === type).map((f) => JSON.parse(dec(f.payload)));
  const text = (type: string) => sent.filter((f) => f.type === type).map((f) => dec(f.payload)).join("");
  return { io, sent, finished, json, text, push: (type: string, payload: Uint8Array = new Uint8Array(0)) => sub?.(type, payload), end: () => onEnd?.() };
}
const spawnIn = (argv: string[], home: string, extra: Record<string, unknown> = {}) => {
  const v = checkMcpSpawn({ op: "spawn", argv, cwd: { kind: "neutral", id: ID }, env: { PATH, HOME: home }, pin: [], nonce: newNonce(), serverId: SRV, host: "h0123456789", ...extra });
  if (!v.ok) throw new Error(v.message);
  return v.value;
};

describe("macOS: the darwin adapter with this machine's ps (procps takes the same -A -o keywords; -E becomes procps' e)", () => {
  const calls: string[][] = [];
  // (Stage 10.8j) each look at the table this long first (ps on a loaded host: the merge lane's failure), and each ps
  // call with its status and time, for a failure's message
  let slowMs = 0;
  const psLog: string[] = [];
  const procps: OsRun = (file, args, o) => {
    calls.push([file, ...args]);
    if (file !== "/bin/ps") return { status: 1, stdout: "" };
    const t0 = Date.now();
    if (slowMs && args.includes("-A") && !args.includes("-E")) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, slowMs);
    // (Stage 10.6f: on macOS its own ps as it is)
    const a = args.includes("-E") && process.platform !== "darwin" ? ["-A", "-ww", "-o", "pid=,uid=,args=", "e"] : args;
    const res = spawnSync("/bin/ps", a, { encoding: "utf8", timeout: 5000, maxBuffer: o?.maxBuffer ?? 1024 * 1024, ...(o?.env ? { env: { ...process.env, ...o.env } } : {}) });
    psLog.push(`${args.join(" ")} ${res.status} ${Date.now() - t0}ms`);
    return { status: res.status, stdout: res.stdout ?? "" };
  };

  /**
   * (Stage 10.8j) The orphan's parent is held until the tracker's record names it (was: orphaned after 0.6 s, then a
   * fixed 300 ms — a look of 0.6 s or more missed it, as ps did under the merge lane's load: it was left, nothing else
   * finds it), and the tracker's looks take 700 ms meanwhile: the order is the file's, not the clock's.
   */
  test("the same cleanup by ps: the tree and the tracker by ps -A -o, the nonce by ps -E", async () => {
    const home = join(tmp, "mac");
    mkdirSync(home, { recursive: true });
    const hold = join(home, "orphan-go");
    const mac = darwinAdapter(procps);
    const m = memIo();
    const p = spawnIn(["/bin/sh", "-c", leaver("9", "exec /bin/sleep 600", hold)], home);
    slowMs = 700;
    const run = runMcp(p, m.io, mac, home, { track: { first: 100, every: 100, firstFor: 0 } });
    try {
      await poll("ready", () => m.json(SSH_FRAME.ready).length === 1, { ms: 5000 });
      expect(m.json(SSH_FRAME.ready)).toEqual([{ ok: true, value: { moved: [] } }]);
      await poll("its three children", () => left("9").length === 3, { ms: 5000 });
      const [orphan] = pidsOf(`/bin/sleep 892\\.${TAG}`);
      const seen = () => { try { return (JSON.parse(readFileSync(join(runDir(home), `${p.nonce}.json`), "utf8")).desc as [number, string][]).map(([pid]) => pid); } catch { return []; } };
      await poll("the orphan in the tracker's record", () => seen().includes(orphan!), { ms: 10_000, every: 20, last: () => ({ seen: seen(), orphan, ps: psLog }) });
    } finally { slowMs = 0; writeFileSync(hold, ""); }
    await spread("9", hold);
    m.end(); // the channel's stdin ended
    await run;
    await poll("everything it started", () => left("9").length === 0, { ms: 5000, last: () => ({ left: left("9").map((pid) => [pid, cmdlineOf(pid)]), ps: psLog }) });
    expect(m.json(SSH_FRAME.exit)).toEqual([{ code: null, signal: "SIGKILL" }]);
    expect(calls.some((c) => c.join(" ") === "/bin/ps -A -o pid=,ppid=,pgid=,uid=,lstart=")).toBe(true);
    expect(calls.some((c) => c.join(" ") === "/bin/ps -A -E -ww -o pid=,uid=,command=")).toBe(true);
  }, 20_000);

  test("the parsers: the ps table (lstart with its blanks), ps -E's lines (this uid's, the exact entry)", () => {
    const table = parsePsTable("  101     1   101   501 Thu Dec  3 10:00:00 2026\n  102   101   101   501 Thu Dec  3 10:00:01 2026\n garbage\n  103   102   103     0 Thu Dec  3 10:00:02 2026  \n");
    expect([...table]).toEqual([
      [101, { ppid: 1, pgid: 101, uid: 501, start: "Thu Dec  3 10:00:00 2026" }],
      [102, { ppid: 101, pgid: 101, uid: 501, start: "Thu Dec  3 10:00:01 2026" }],
      [103, { ppid: 102, pgid: 103, uid: 0, start: "Thu Dec  3 10:00:02 2026" }],
    ]);
    const n = "0123456789abcdef0123456789abcdef";
    const lines = [`  201   501 node server.js HOME=/Users/u PIAYN_MCP_RUN=${n} PATH=/usr/bin`, `  202   501 node x PIAYN_MCP_RUN=${n}`, `  203     0 node PIAYN_MCP_RUN=${n}`,
      `  204   501 node PIAYN_MCP_RUN=${n}x`, `  205   501 echo XPIAYN_MCP_RUN=${n}`, `  206   501 /bin/sleep 10`].join("\n");
    expect(parsePsMarked(lines, n, 501)).toEqual([201, 202]);
  });

  test("treeOf: below the roots that are still themselves and the group's members; never this process, its ancestors or pid 1", () => {
    const row = (ppid: number, pgid: number, start = "s") => ({ ppid, pgid, uid: 501, start });
    const table: ProcTable = new Map([[1, row(0, 1)], [50, row(1, 50)], [60, row(50, 60)], [100, row(60, 100)], [110, row(100, 100)], [120, row(110, 120)], [130, row(1, 100)], [140, row(1, 140, "t2")], [150, row(140, 150)], [160, row(1, 160)]]);
    // 60 is this process (its parent 50): 100 is the server; 130 an orphan of its group; 140 an orphan the tracker saw
    expect([...treeOf(table, new Map([[100, "s"], [140, "t2"]]), 100, 60).keys()].sort((a, b) => a - b)).toEqual([100, 110, 120, 130, 140, 150]);
    expect([...treeOf(table, new Map([[100, "s"], [140, "other"]]), undefined, 60).keys()].sort((a, b) => a - b)).toEqual([100, 110, 120]); // 140 is another process now
    expect([...treeOf(table, new Map([[50, "s"], [1, "s"]]), 50, 60).keys()]).toEqual([]); // this process' own and pid 1: never
  });

  test("endTree: everything found is stopped first, again until a look finds nothing new, then the group and each SIGKILLed", () => {
    const signals: string[] = [];
    const row = (ppid: number, pgid: number) => ({ ppid, pgid, uid: 501, start: "s" });
    // a child forked between the first and the second look (210 under 200): found at the second
    const looks: ProcTable[] = [new Map([[200, row(1, 200)]]), new Map([[200, row(1, 200)], [210, row(200, 210)]])];
    let i = 0;
    const tree: TreeOs = { table: () => looks[Math.min(i++, looks.length - 1)], marked: () => [300] };
    looks.forEach((l) => l.set(300, row(1, 300)));
    endTree(tree, { pgid: 200, leader: { pid: 200, start: "s" }, nonce: NONCE_0, self: 99, signal: (pid, s) => signals.push(`${s} ${pid}`) });
    // the nonce once more when the tree stopped growing; the deepest killed first, the group last
    expect(signals).toEqual(["SIGSTOP -200", "SIGSTOP 200", "SIGSTOP 300", "SIGSTOP 210", "SIGKILL 210", "SIGKILL 300", "SIGKILL 200", "SIGKILL -200"]);
    expect(i).toBe(3); // (Stage 10.5k) the third look stopped nothing: the kills check against it, no fourth
  });

  test("endTree: after the server's exit its group only while no other process holds its PID; one stopped that is another process at the end is continued; no table: the group only with a leader", () => {
    const row = (ppid: number, pgid: number, start = "s") => ({ ppid, pgid, uid: 501, start });
    const run = (tables: (ProcTable | undefined)[], o: Parameters<typeof endTree>[1]) => {
      const signals: string[] = [];
      let i = 0;
      const r = endTree({ table: () => tables[Math.min(i++, tables.length - 1)], marked: () => [] }, { self: 99, signal: (pid, s) => signals.push(`${s} ${pid}`), ...o });
      return { signals, ...r };
    };
    // 200 exited and its PID is another process now (start t): its old group id is not signalled
    expect(run([new Map([[200, row(1, 200, "t")], [201, row(1, 200)]])], { pgid: 200, groupStart: "s" }).signals).toEqual([]);
    // nobody holds 200: its group is still its own (a member keeps the id)
    expect(run([new Map([[201, row(1, 200)]])], { pgid: 200, groupStart: "s" }).signals).toEqual(["SIGSTOP -200", "SIGSTOP 201", "SIGKILL 201", "SIGKILL -200"]);
    // a seen process whose PID is another process at the last look: stopped by mistake, continued
    // (and when the looks ran out before one stopped nothing: one more look before the kills)
    expect(run([new Map([[300, row(1, 300)]]), new Map([[300, row(1, 300, "u")]])], { seen: new Map([[300, "s"]]), passes: 1 }).signals).toEqual(["SIGSTOP 300", "SIGCONT 300"]);
    expect(run([new Map([[300, row(1, 300)]]), new Map([[300, row(1, 300, "u")]])], { seen: new Map([[300, "s"]]) }))
      .toEqual({ signals: ["SIGSTOP 300", "SIGCONT 300"], killed: 0, looked: true });
    // no table at all: nothing looked; the group only when the caller holds its leader
    expect(run([undefined], { pgid: 200, groupStart: "s" })).toEqual({ signals: [], killed: 0, looked: false });
    expect(run([undefined], { pgid: 200, leader: { pid: 200, start: "s" } })).toEqual({ signals: ["SIGSTOP -200", "SIGKILL -200"], killed: 0, looked: false });
    // this helper's own group, an ancestor's: never
    expect(run([new Map([[50, row(1, 50)], [99, row(50, 50)]])], { pgid: 50, leader: { pid: 50, start: "s" } }).signals).toEqual([]);
  });
});

describe("a Windows host (Stage 7.6h, D401): spawned directly, its processes in a job object, by a Windows adapter on this machine", () => {
  /**
   * A Windows host's adapter here: the run mode's D374 parts (startTime, track, killTree) recorded in `calls` and done
   * this machine's way (the fallback without a job), no posix tree (the mcp mode must not use one).
   */
  const winOs = (calls: string[]): OsAdapter => ({
    ...HOST, name: "windows", tree: undefined, envSource: "process",
    groupOf: (pid) => pid,
    startTime: (pid) => { calls.push("startTime"); return HOST.startTime(pid); },
    track: (_pid, start, every) => { calls.push(`track ${typeof start?.()} ${JSON.stringify(every)}`); return { stop: () => { calls.push("untrack"); }, seen: new Map() }; },
    killTree: (pid, o) => {
      calls.push(`killTree exited=${o?.exited} start=${typeof o?.start} tracked=${!!o?.tracked}`);
      // (the run mode's walk below it while its handle is held)
      const start = o?.exited !== true ? HOST.startTime(pid) : undefined;
      if (start) endTree(HOST_TREE, { leader: { pid, start } });
    },
  });
  /**
   * A job object as this machine can have one: from the server's start, its tree by the parent PIDs (a tracker every
   * 50 ms remembers what was below it) and what carries its `nonce` (everything born in the job, here: they inherit the
   * environment), ended at end(); every call recorded. `job: false` (why): none could be made.
   */
  const fakeJob = (calls: string[], o: { job?: boolean; why?: string; endFails?: boolean; nonce?: string; onOpen?: () => void; startMs?: number } = {}): WinJobOpen => async ({ helperPid }) => {
    calls.push(`open ${helperPid === process.pid}`);
    o.onOpen?.();
    let leader: { pid: number; start: string } | undefined, tracking: TreeTracking | undefined;
    return {
      job: o.job ?? true, ...(o.why ? { why: o.why } : {}),
      start: async (pid) => {
        calls.push("start");
        if (o.startMs) await Bun.sleep(o.startMs);
        const start = HOST.startTime(pid);
        if (start) { leader = { pid, start }; tracking = trackTree(HOST_TREE, leader, { first: 50, every: 50, firstFor: 0, max: 64 }); }
        return start;
      },
      end: async () => {
        calls.push("end");
        if (o.endFails) return undefined;
        return endTree(HOST_TREE, { ...(leader ? { leader } : {}), ...(tracking ? { seen: tracking.seen } : {}), ...(o.nonce ? { nonce: o.nonce } : {}) }).killed;
      },
      close: () => { calls.push("close"); tracking?.stop(); },
      drop: () => { calls.push("drop"); tracking?.stop(); },
    };
  };
  const winHome = (name: string) => { const home = join(tmp, name); mkdirSync(home, { recursive: true }); return home; };
  /** (Stage 10.6be) a test's own sleeps only (830.<TAG>, …; not the 8n0–8n2 of `leaver`): another test's left over is not counted as this one's */
  const sleeps = (n: string) => pidsOf(`/bin/sleep ${n}\\.${TAG}`);
  /**
   * a shell by an .exe's name: what a Windows host starts (winProgramName). (Stage 10.6f) dash where there is one (Linux's
   * /bin/sh; macOS has /bin/dash beside its /bin/sh, a stub that starts another shell: linked as sh.exe, its child had
   * this process' PATH instead of the empty one given)
   */
  let shExe = "";
  const SH = () => {
    if (!shExe) { const d = winHome("win-bin"); shExe = join(d, "sh.exe"); if (!existsSync(shExe)) symlinkSync(existsSync("/bin/dash") ? "/bin/dash" : "/bin/sh", shExe); }
    return shExe;
  };

  test("spawned directly in the helper's own group after it joined the job: stdin and stdout both ways, piayn's own environment by Windows' rules, the pidfile {mcp, job}; its own exit: the job ends what is left", async () => {
    const calls: string[] = [];
    const home = winHome("win-run");
    const m = memIo();
    /**
     * (Stage 10.6be) its environment in two parts, the second once the first was seen (file `go`), then `env-end`:
     * env writes a line at a time (uutils' coreutils, Ubuntu 26.04's and this machine's), so the frames may hold its
     * first lines only — CI run 48108192288 read it at PIAYN_MCP_RUN's line, before NoDefaultCurrentDirectoryInExePath's.
     * Read at its end.
     */
    const go = join(home, "go");
    const p = spawnIn([SH(), "-c", `/bin/sleep 830.${TAG} & echo "pgid $(( $(/bin/ps -o pgid= -p $$) ))"; /usr/bin/env | while IFS= read -r l; do case "$l" in PIAYN_MCP_RUN=*) printf '%s\\n' "$l";; esac; done; i=0; while [ ! -e '${go}' ] && [ $i -lt 1000 ]; do /bin/sleep 0.01; i=$((i+1)); done; /usr/bin/env | while IFS= read -r l; do case "$l" in PIAYN_MCP_RUN=*) ;; *) printf '%s\\n' "$l";; esac; done; echo env-end; read line; echo "got $line"`], home, { env: { Path: "C:\\Windows\\system32;.", PATH: "/usr/bin", NODE_PATH: "rel", SystemRoot: "C:\\Windows" } });
    const run = runMcp(p, m.io, winOs(calls), home, { winJob: fakeJob(calls, { nonce: p.nonce }) });
    let ran = false;
    try {
      await poll("ready", () => m.json(SSH_FRAME.ready).length === 1, { ms: 5000 });
      expect(m.json(SSH_FRAME.ready)).toEqual([{ ok: true, value: { moved: [] } }]);
      const rec = JSON.parse(readFileSync(join(runDir(home), `${p.nonce}.json`), "utf8"));
      expect([rec.mcp, rec.job, rec.pgid, typeof rec.start, rec.start === HOST.startTime(rec.pid)]).toEqual([true, true, rec.pid, "string", true]);
      await poll("its output", () => m.text(SSH_FRAME.stdout).includes("PIAYN_MCP_RUN="), { ms: 5000 });
      writeFileSync(go, "");
      await poll("the rest of its environment", () => m.text(SSH_FRAME.stdout).includes("\nenv-end\n"), { ms: 5000 });
      // not detached: the helper's own process group (Windows has none; a new console would be another window)
      expect(m.text(SSH_FRAME.stdout)).toContain(`pgid ${HOST.groupOf(process.pid)}\n`);
      const env = m.text(SSH_FRAME.stdout).split("\n").filter((l) => /^[A-Za-z_]+=/.test(l));
      // D389's rules: one PATH (its first spelling's, absolute entries), NoDefaultCurrentDirectoryInExePath, NODE_PATH's relative entry gone
      expect(env.filter((l) => /^(path|PATH|Path)=/.test(l))).toEqual(["PATH="]);
      expect([env.includes("NoDefaultCurrentDirectoryInExePath=1"), env.includes(`PIAYN_MCP_RUN=${p.nonce}`), env.some((l) => l.startsWith("NODE_PATH=")), env.includes("SystemRoot=C:\\Windows")]).toEqual([true, true, false, true]);
      m.push(SSH_FRAME.stdin, enc("over stdin\n"));
      await run;
      ran = true;
    } finally {
      // (Stage 10.6be) a failure above ends the run (the channel gone: its job), not left for the next test to find
      if (!ran) { m.end(); await run; }
    }
    expect(m.text(SSH_FRAME.stdout)).toContain("got over stdin\n");
    expect(m.json(SSH_FRAME.exit)).toEqual([{ code: 0, signal: null }]);
    // the job was there before the server, its start the server's; its own exit: the job's end took what it left
    expect(calls).toEqual(["open true", "start", "end", "close"]);
    await poll("what it left", () => sleeps("830").length === 0, { ms: 5000 });
    expect(existsSync(join(runDir(home), `${p.nonce}.json`))).toBe(false);
  });

  test("an .exe or .com only: a batch file Windows hands to cmd.exe (any case, a trailing dot or blank), a stream name, a name libuv would extend, a script — never started, and no job made for it", async () => {
    const home = winHome("win-batch");
    for (const name of ["srv.cmd", "SRV.BAT", "srv.cmd.", "srv.bat ", "srv.Cmd. .", "srv.exe:x", "srv.exe.", "srv", "srv.js"]) {
      const f = join(home, name);
      writeFileSync(f, "#!/bin/sh\necho ran\n");
      chmodSync(f, 0o755);
      const calls: string[] = [];
      const m = memIo();
      await runMcp(spawnIn([f], home), m.io, winOs(calls), home, { winJob: fakeJob(calls) });
      expect([name, m.json(SSH_FRAME.ready)[0]?.error?.code, m.text(SSH_FRAME.stdout), calls]).toEqual([name, "spawn_failed", "", []]);
    }
    // the same file by its pin: what would run is checked, not only the name given
    const real = join(home, "real.cmd"), link = join(home, "server");
    writeFileSync(real, "#!/bin/sh\necho ran\n");
    chmodSync(real, 0o755);
    symlinkSync(real, link);
    const [pin] = await mcpPin(h, [link]);
    const m = memIo();
    await runMcp(spawnIn([link], home, { pin: [pin] }), m.io, winOs([]), home, { winJob: fakeJob([]) });
    expect(m.json(SSH_FRAME.ready)[0]?.error?.code).toBe("spawn_failed");
  });

  test("the end: `k` ends the server alone first (SIGTERM here, TerminateProcess there), the job the rest; the channel gone or the heartbeat lost: the job at once, read as SIGKILL", async () => {
    const home = winHome("win-end");
    const term = { calls: [] as string[], m: memIo() };
    const tp = spawnIn([SH(), "-c", `/bin/sleep 831.${TAG} & exec /bin/sleep 600`], home);
    const tRun = runMcp(tp, term.m.io, winOs(term.calls), home, { winJob: fakeJob(term.calls, { nonce: tp.nonce }) });
    await poll("its child", () => sleeps("831").length === 1, { ms: 5000 });
    term.m.push(SSH_FRAME.kill);
    await tRun;
    expect(term.m.json(SSH_FRAME.exit)).toEqual([{ code: null, signal: "SIGTERM" }]);
    expect(term.calls).toEqual(["open true", "start", "end", "close"]);
    await poll("its child", () => sleeps("831").length === 0, { ms: 5000 });
    for (const [what, act, hooks] of [["the channel gone", (m: ReturnType<typeof memIo>) => m.end(), {}], ["the heartbeat lost", () => {}, { idleMs: 300 }]] as const) {
      const calls: string[] = [];
      const m = memIo();
      const sp = spawnIn([SH(), "-c", `/bin/sleep 832.${TAG} & exec /bin/sleep 600`], home);
      const r = runMcp(sp, m.io, winOs(calls), home, { winJob: fakeJob(calls, { nonce: sp.nonce }), ...hooks });
      await poll("its child", () => sleeps("832").length === 1, { ms: 5000 });
      act(m);
      await r;
      expect([what, m.json(SSH_FRAME.exit), calls[0], calls.filter((c) => c === "end").length > 0, calls.at(-1), sleeps("832")]).toEqual([what, [{ code: null, signal: "SIGKILL" }], "open true", true, "close", []]);
    }
  });

  test("no job (a Constrained Language Mode, no PowerShell): the run mode's D374 end — its start from the process list, a tracker every second then every 15 s, killTree by the PID with its start; `k` at once (its tree walked while its handle is held)", async () => {
    const home = winHome("win-nojob");
    const track = `track string ${JSON.stringify({ first: 1000, firstFor: 10_000, every: 15_000 })}`;
    for (const [what, act] of [["the channel gone", (m: ReturnType<typeof memIo>) => m.end()], ["`k`", (m: ReturnType<typeof memIo>) => m.push(SSH_FRAME.kill)]] as const) {
      const calls: string[] = [];
      const m = memIo();
      const run = runMcp(spawnIn([SH(), "-c", `/bin/sleep 833.${TAG} & exec /bin/sleep 600`], home), m.io, winOs(calls), home, { winJob: fakeJob(calls, { job: false, why: "compile" }) });
      await poll("its child", () => sleeps("833").length === 1, { ms: 5000 });
      act(m);
      await run;
      expect([what, m.json(SSH_FRAME.exit), calls]).toEqual([what, [{ code: null, signal: "SIGKILL" }], [
        "open true", "close", "startTime", track, "killTree exited=false start=string tracked=true", "killTree exited=true start=string tracked=true", "untrack",
      ]]);
      await poll("its child", () => sleeps("833").length === 0, { ms: 5000 });
    }
    // a job whose end answered nothing (its keeper silent): the server by node's handle (no new process: none may start
    // in the job by then), the rest when the keeper goes at the helper's exit
    const bad: string[] = [];
    const mb = memIo();
    const rb = runMcp(spawnIn([SH(), "-c", `exec /bin/sleep 834.${TAG}`], home), mb.io, winOs(bad), home, { winJob: fakeJob(bad, { endFails: true }) });
    await poll("ready", () => mb.json(SSH_FRAME.ready).length === 1, { ms: 5000 });
    mb.end();
    await rb;
    expect([mb.json(SSH_FRAME.exit), bad, sleeps("834")]).toEqual([[{ code: null, signal: "SIGKILL" }], ["open true", "start", "end", "end", "close"], []]);
  });

  test("the pin and the file again right before the spawn (the job took a while): a file changed meanwhile is refused, its job closed; a server that ended while its start time was asked records none (its PID may be another's)", async () => {
    const home = winHome("win-recheck");
    const srv = join(home, "srv.exe");
    writeFileSync(srv, readFileSync("/bin/sh"));
    chmodSync(srv, 0o755);
    const [pin] = await mcpPin(h, [srv]);
    const calls: string[] = [];
    const m = memIo();
    await runMcp(spawnIn([srv, "-c", `exec /bin/sleep 836.${TAG}`], home, { pin: [pin] }), m.io, winOs(calls), home, { winJob: fakeJob(calls, { onOpen: () => appendFileSync(srv, "\n") }) });
    expect([m.json(SSH_FRAME.ready)[0]?.error?.code, calls, sleeps("836")]).toEqual(["pin_changed", ["open true", "close"], []]);
    const race = memIo();
    let recorded: any;
    const io: RunIo = { ...race.io, send: (type, payload) => { if (type === SSH_FRAME.ready) recorded = JSON.parse(readFileSync(join(runDir(home), readdirSync(runDir(home)).find((f) => f.endsWith(".json"))!), "utf8")); return race.io.send(type, payload); } };
    await runMcp(spawnIn([SH(), "-c", "exit 0"], home), io, winOs([]), home, { winJob: fakeJob([], { startMs: 300 }) });
    expect([race.json(SSH_FRAME.exit), recorded?.start, typeof recorded?.pid]).toEqual([[{ code: 0, signal: null }], null, "number"]);
  });

  test("the helper itself: the keeper never closed while it runs; at the exit, after the helper's own listener, it is dropped (its handle closes: what is left in the job ends)", async () => {
    const home = winHome("win-helper");
    const before = process.listeners("exit").length;
    const calls: string[] = [];
    const m = memIo();
    await runMcp(spawnIn([SH(), "-c", "exit 0"], home), m.io, winOs(calls), home, { winJob: fakeJob(calls), helper: true });
    expect([m.json(SSH_FRAME.exit), calls]).toEqual([[{ code: 0, signal: null }], ["open true", "start", "end"]]);
    const added = process.listeners("exit").slice(before);
    expect(added.length).toBe(1); // (the run's own onExit is gone: only drop is left, for the process's exit)
    process.removeListener("exit", added[0]!);
    (added[0] as () => void)();
    expect(calls.at(-1)).toBe("drop");
  });

  test("which by cmd's order (each PATH entry's name as it is when it has an extension, then .com .exe .bat .cmd; absolute entries only); pin's exec by the file's kind there", async () => {
    const files = new Set(["C:\\a\\npx.cmd", "C:\\b\\npx.exe", "C:\\a\\node.exe", "C:\\a\\node.com", "C:\\a\\tool.bat", "C:\\c\\x.y.cmd", "C:\\d\\srv", "C:\\d\\srv.exe", "C:\\e\\x.y"]);
    const asked: string[] = [];
    const at = (name: string, path: string) => { asked.length = 0; return winWhichFile(name, path, (f) => { asked.push(f); return files.has(f); }); };
    expect([at("npx", "C:\\a;C:\\b"), at("npx", "C:\\b;C:\\a"), at("node", "C:\\a"), at("tool", "C:\\a"), at("x.y", "C:\\c;C:\\e")]).toEqual(["C:\\a\\npx.cmd", "C:\\b\\npx.exe", "C:\\a\\node.com", "C:\\a\\tool.bat", "C:\\c\\x.y.cmd"]);
    expect([at("npx", ".;rel;\\x;C:rel"), asked]).toEqual([undefined, []]); // (no relative entry, no drive-relative one)
    at("x.y", "C:\\e");
    expect(asked).toEqual(["C:\\e\\x.y"]); // (found as it is first)
    at("srv", "C:\\z");
    expect(asked).toEqual(["C:\\z\\srv.com", "C:\\z\\srv.exe", "C:\\z\\srv.bat", "C:\\z\\srv.cmd"]);
    at("node.exe", "C:\\z");
    expect(asked).toEqual(["C:\\z\\node.exe"]); // (one of the four as it is only: never node.exe.com)
    // an absolute name the same way in its own folder (one without an extension is never run as it is: libuv's rule)
    expect([at("C:\\d\\srv", ""), at("C:\\d\\srv.exe", ""), at("C:\\d\\nope", ""), at("sub\\x", "C:\\a"), at("C:x", "C:\\a")]).toEqual(["C:\\d\\srv.exe", "C:\\d\\srv.exe", undefined, undefined, undefined]);
    // the program in the params: a drive's or a UNC path, or a bare name — never "\x" (the folder's drive) or "C:x" (that drive's folder)
    const spawnOf = (argv0: string) => checkMcpSpawn({ op: "spawn", argv: [argv0], cwd: { kind: "neutral", id: ID }, env: {}, pin: [], nonce: NONCE_A, serverId: SRV, host: "h0123456789" }, hostFlavor("win32")).ok;
    expect(["C:\\x\\srv.exe", "\\\\fs\\share\\srv.exe", "srv", "\\x\\srv.exe", "C:srv.exe", "/x/srv", "sub\\srv.exe"].map(spawnOf)).toEqual([true, true, true, false, false, false, false]);
    const d = winHome("win-pin");
    const kinds = ["srv.exe", "data.json", "run.CMD", "old.COM", "s.ps1", "lib.dll", "state.db", "a.jar"];
    for (const n of kinds) writeFileSync(join(d, n), "x");
    // (what runs or is loaded by its kind; data — a database the server writes — is not pinned)
    expect(mcpPinFiles(kinds.map((n) => join(d, n)), hostFlavor("win32")).map((x) => x!.exec)).toEqual([true, false, true, true, true, true, false, true]);
  });
});

describe("the spawn params", () => {
  test("the params as the helper checks them", () => {
    const ok = { op: "spawn", argv: ["/usr/bin/true"], cwd: { kind: "neutral", id: ID }, env: {}, pin: [], nonce: NONCE_A, serverId: SRV, host: "h0123456789" };
    expect(checkMcpSpawn(ok)).toMatchObject({ ok: true, value: { termMs: SSH_MCP_LIMITS.termMs.default } });
    const bad: [string, Record<string, unknown>][] = [
      ["invalid argv", { argv: [] }], ["invalid argv", { argv: ["-x"] }], ["invalid argv", { argv: ["a\0"] }], ["invalid argv", { argv: ["bin/x"] }], ["invalid argv", { argv: ["./x"] }],
      ["invalid cwd", { cwd: { kind: "neutral", id: "../x" } }], ["invalid cwd", { cwd: { kind: "project", root: "rel" } }], ["invalid cwd", { cwd: { kind: "x" } }],
      ["invalid environment variable: A-B", { env: { "A-B": "1" } }], ["invalid environment", { env: [] }],
      ["invalid pin", { pin: [{ path: "/a", real: "/a", sha256: "x", identity: "i" }] }], ["invalid pin", { pin: Array(SSH_MCP_LIMITS.names + 1).fill({ path: "/a", real: "/a", sha256: "0".repeat(64), identity: "i" }) }],
      ["invalid nonce", { nonce: "a".repeat(16) }], ["invalid serverId", { serverId: "../x" }], ["invalid termMs", { termMs: SSH_MCP_LIMITS.termMs.max + 1 }],
    ];
    for (const [message, over] of bad) expect([message, checkMcpSpawn({ ...ok, ...over })]).toEqual([message, { ok: false, message }]);
    for (const argv of [[], ["./x"], ["bin/x"]]) expect(() => mcpSpawnParams({ argv, cwd: { kind: "neutral", id: ID }, env: {}, serverId: SRV, host: "h0123456789" })).toThrow("invalid argv");
    expect(checkMcpSpawn({ ...ok, argv: ["npx", "-y"] }).ok).toBe(true);
    expect(mcpSpawnParams({ argv: ["/usr/bin/true"], cwd: { kind: "neutral", id: ID }, env: { A: "1" }, serverId: SRV, host: "h0123456789", nonce: NONCE_B })).toEqual({ ...ok, env: { A: "1" }, nonce: NONCE_B, termMs: SSH_MCP_LIMITS.termMs.default });
  });
});

// ---- the client: a hostile helper ------------------------------------------------------------------------------------

describe("the client never trusts the helper's frames", () => {
  /** A channel whose helper sends the sync line and `frames` (then ends unless `open`). */
  const chan = (frames: Uint8Array[], open = false) => {
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    let killed = false;
    const stdout = new ReadableStream<Uint8Array>({ start: (c) => { ctl = c; } });
    const ch: SshChannel & { killed: () => boolean; push: (b: Uint8Array) => void } = {
      stdout, stderr: new ReadableStream({ start: (c) => c.close() }),
      write: async () => {}, end: () => {}, kill: () => { if (!killed) { killed = true; try { ctl.close(); } catch {} } },
      exited: new Promise(() => {}), killed: () => killed, push: (b) => ctl.enqueue(b),
    };
    return { ch, begin: (nonce: string) => { ctl.enqueue(enc(syncLine(nonce))); for (const f of frames) ctl.enqueue(f); if (!open) ctl.close(); } };
  };
  const params = () => mcpSpawnParams({ argv: ["/usr/bin/true"], cwd: { kind: "neutral", id: ID }, env: {}, serverId: SRV, host: "h0123456789" });
  const ready = jsonFrame(SSH_FRAME.ready, { ok: true, value: { moved: [] } });
  const after = async (frames: Uint8Array[]): Promise<{ end: McpEnd; killed: boolean }> => {
    const p = params();
    const c = chan([ready, ...frames]);
    const proc = mcpSpawn(c.ch, p);
    c.begin(p.nonce);
    const end = await (await proc).ended;
    return { end, killed: c.ch.killed() };
  };

  test("before the answer: any other frame, a bad answer — refused as ssh_helper_failed", async () => {
    for (const first of [encodeFrame(SSH_FRAME.stdout, "x"), jsonFrame(SSH_FRAME.ready, { ok: "yes" }), jsonFrame(SSH_FRAME.ready, { ok: true, value: { moved: [{ path: 1 }] } })]) {
      const p = params();
      const c = chan([first]);
      const proc = mcpSpawn(c.ch, p);
      c.begin(p.nonce);
      expect((await rejection(proc)).code).toBe("ssh_helper_failed");
    }
  });

  test("after it: frames out of place or of the wrong shape end the run as closed (the channel killed); an end without an exit frame is closed", async () => {
    const cases: [string, Uint8Array[]][] = [
      ["a second answer", [ready]], ["a server's frame type", [encodeFrame(SSH_FRAME.params, "{}")]], ["a skipped frame that is not JSON", [encodeFrame(SSH_FRAME.skipped, "{")]],
      ["a skipped frame of stdout", [jsonFrame(SSH_FRAME.skipped, { stream: "stdout", bytes: 1, lines: 0 })]],
      ["stderr over its cap", [encodeFrame(SSH_FRAME.stderr, new Uint8Array(SSH_MCP_LIMITS.stderrPerSec + SSH_MCP_LIMITS.stderrLine + 2))]],
      ["a skipped frame too large", [jsonFrame(SSH_FRAME.skipped, { stream: "stderr", bytes: 1, lines: 0, pad: "x".repeat(300) })]],
      ["a bad exit", [jsonFrame(SSH_FRAME.exit, { code: "x", signal: null })]], ["an exit too large", [jsonFrame(SSH_FRAME.exit, { code: 0, signal: null, pad: "x".repeat(300) })]],
    ];
    for (const [what, frames] of cases) {
      const got = await after(frames);
      expect([what, "closed" in got.end && got.end.closed, "closed" in got.end && typeof got.end.error, got.killed]).toEqual([what, true, "string", true]);
    }
    expect((await after([encodeFrame(SSH_FRAME.stdout, "x")])).end).toEqual({ closed: true });
    expect((await after([jsonFrame(SSH_FRAME.exit, { code: 3, signal: null })])).end).toEqual({ exit: { code: 3, signal: null } });
  });

  test("(Stage 11.4e, AU3 #2) a stop while the answer is awaited kills the channel at once (the helper ends what it started); one after the answer cuts the run", async () => {
    const p = params();
    const c = chan([], true);
    const ac = new AbortController();
    const proc = mcpSpawn(c.ch, p, { signal: ac.signal, readyMs: 60_000 });
    c.begin(p.nonce);
    ac.abort();
    await poll("the channel killed", () => c.ch.killed(), { ms: 5000 });
    expect((await rejection(proc)).code).toBe("ssh_helper_failed");
    const p2 = params();
    const c2 = chan([ready], true);
    const ac2 = new AbortController();
    const got = await (async () => { const x = mcpSpawn(c2.ch, p2, { signal: ac2.signal }); c2.begin(p2.nonce); return x; })();
    ac2.abort();
    expect([await got.ended, c2.ch.killed()]).toEqual([{ closed: true }, true]);
  });

  test("stderr past the burst (or unread) is dropped and counted, never a reason to end the run", async () => {
    const p = params();
    const c = chan([ready, ...Array.from({ length: 80 }, () => encodeFrame(SSH_FRAME.stderr, new Uint8Array(SSH_MCP_LIMITS.stderrPerSec))), jsonFrame(SSH_FRAME.exit, { code: 0, signal: null })]);
    let dropped = 0;
    const proc = mcpSpawn(c.ch, p, { onSkipped: (s) => { dropped += s.bytes; } });
    c.begin(p.nonce);
    expect(await (await proc).ended).toEqual({ exit: { code: 0, signal: null } });
    expect(dropped).toBeGreaterThanOrEqual(80 * SSH_MCP_LIMITS.stderrPerSec - 4 * 1024 * 1024);
  });

  test("refusals: only the mcp mode's codes, their params by shape; an op's answer of another shape is a broken helper", async () => {
    const p = params();
    const refused = async (error: unknown) => { const c = chan([jsonFrame(SSH_FRAME.ready, { ok: false, error })]); const x = mcpSpawn(c.ch, p); c.begin(p.nonce); return rejection(x); };
    const os = await refused({ code: "remote_unsupported", message: "m", params: { os: "windows", extra: "x" } });
    expect([os.code, os.params]).toEqual(["remote_unsupported", { params: { os: "windows" } }]);
    const odd = await refused({ code: "remote_unsupported", message: "m", params: { os: "plan9" } });
    expect([odd.code, odd.params]).toEqual(["remote_unsupported", undefined]);
    for (const code of ["ssh_off", "no_such_host", "not_found"]) expect([code, (await refused({ code, message: "m" })).code]).toEqual([code, "ssh_helper_failed"]);
    const op = async (params: any, answer: unknown) => {
      const c = chan([jsonFrame(SSH_FRAME.ready, answer)]);
      const n = newNonce();
      const x = mcpCall(c.ch, { ...params, nonce: n, serverId: SRV, host: "h0123456789" });
      c.begin(n);
      return x;
    };
    const home = "/home/u", dir = `${home}/.cache/piayn/${SRV}/mcp`;
    const prep = { home, dir, cwd: `${dir}/cwd/${ID}`, npmrc: `${dir}/npmrc`, npmrcGlobal: `${dir}/npmrc-global`, npmCache: `${dir}/cache/npm`, uvCache: `${dir}/cache/uv`, python: `${dir}/python`, scope: "0123456789abcdef" };
    expect(await op({ op: "prep", id: ID }, { ok: true, value: prep })).toEqual(prep);
    for (const bad of [{ ...prep, npmrc: `${dir}/../../../etc/x` }, { ...prep, dir: "/tmp/x" }, { ...prep, cwd: `${dir}/cwd/other` }, { ...prep, extra: "/x" }]) {
      expect((await rejection(op({ op: "prep", id: ID }, { ok: true, value: bad }))).code).toBe("ssh_helper_failed");
    }
    const nf = await rejection(op({ op: "pin", paths: ["/a", "/b"] }, { ok: false, error: { code: "not_found", message: "m", params: { index: 7 } } }));
    expect([nf.code, nf.params]).toEqual(["not_found", undefined]); // (an index past the paths asked is dropped)
    expect((await rejection(op({ op: "resolve", name: "h" }, { ok: true, value: { addresses: ["fe80::1%eth0"] } }))).code).toBe("ssh_helper_failed");
    expect(await op({ op: "resolve", name: "h" }, { ok: true, value: { addresses: ["::ffff:7f00:1", "127.0.0.1", "::1"] } })).toEqual(["127.0.0.1", "::1"]);
    expect((await rejection(op({ op: "which", names: ["a"], path: "/x" }, { ok: true, value: { found: [{ name: "b", path: null }] } }))).code).toBe("ssh_helper_failed");
  });
});

// ---- over the fake ssh: SshRemote.mcpHost --------------------------------------------------------------------------

describe("SshRemote.mcpHost over the fake ssh's master (in process)", () => {
  test("info, resolve (what H's remote HTTP uses), which by the login PATH, prep, spawn both ways, reap", async () => {
    const home = join(tmp, "srv-home");
    mkdirSync(join(home, "spill"), { recursive: true, mode: 0o700 });
    const f = fakeSsh(tmp, { config: "Host devbox\n  HostName 192.0.2.77\n" });
    const rhome = f.remoteHome("192.0.2.77");
    mkdirSync(rhome, { recursive: true });
    const hosts = new SshHosts({ file: join(home, SSH_PATHS.hosts) });
    hosts.load();
    t = createSshTransport({ home, hosts, enabled: () => true, log: () => {}, env: sshEnv(f) });
    r = createSshRemote({ transport: t, hosts, projects: { get: () => undefined, listAll: () => [] }, enabled: () => true, log: () => {}, spillDir: join(home, "spill"), env: sshEnv(f) });
    const res = await t.resolve({ dest: "devbox" });
    const id = (await hosts.add({ dest: "devbox" }, { approved: res.hash, addedBy: "t" })).id;
    const m = r.mcpHost(id, { interactive: true });
    const info = await m.info();
    expect([info.platform.os, info.platform.home, typeof info.env.PATH]).toEqual([process.platform === "darwin" ? "darwin" : "linux", rhome, "string"]);
    expect((await m.resolve("127.0.0.1"))).toEqual(["127.0.0.1"]);
    expect((await r.mcpHost(id).resolve("localhost")).length).toBeGreaterThan(0);
    const w = await m.which(["sh", "no-such-program-piayn"]);
    expect([typeof w.sh, w["no-such-program-piayn"]]).toEqual(["string", null]);
    const prep = await m.prep(ID);
    expect(prep.cwd).toBe(join(rhome, ".cache", "piayn", hosts.server(), "mcp", "cwd", ID));
    const p = await m.spawn({ argv: ["/bin/cat"], cwd: { kind: "neutral", id: ID }, env: { PATH, HOME: rhome }, pin: [] });
    procs.push(p);
    const out = all(p.stdout);
    await p.write(enc("over the master\n"));
    p.end();
    expect(dec(await out)).toBe("over the master\n");
    expect(await p.ended).toEqual({ exit: { code: 0, signal: null } });
    expect(await m.reap(newNonce())).toEqual({ killed: 0, removed: 0 });
    expect(f.calls().some((c) => (c.command ?? "").endsWith(" mcp'"))).toBe(true);
    expect((await rejection(r.mcpHost("hnope000000").resolve("localhost"))).code).toBe("no_such_host");
  }, 60_000);
});
