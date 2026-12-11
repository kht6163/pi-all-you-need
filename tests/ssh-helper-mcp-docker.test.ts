// A docker MCP server on an SSH host, the helper's part (Stage 7.7d, D407): the mcp mode runs `docker run` like any
// approved program (src/ssh/remote-mcp.ts runMcp) and, given the container's name, removes that container itself when
// the run ends; its op `containers` removes what runs that are gone left — and nothing of another home, another account
// sharing the daemon, or another program.
// The docker is the committed fake (tests/fixtures/fake-docker: no daemon, its "containers" files in a folder of the
// test's), run in process (runMcp, mcpOp) and once over the test channels with the test build (tests/helpers/ssh-helper.ts):
// - spawn with `container`: the pidfile names it (a run whose record cannot be written never starts); the run's end —
//   its own exit, `k`, the channel gone, the heartbeat lost — ends with `docker rm -f <that name>` by the pinned docker
//   (not when the docker file changed meanwhile: the next sweep's), its environment without PIAYN_MCP_RUN; the params
//   checked (a pin, this home's tag, the server's id, the run's nonce, piayn's tail before an image@sha256: --pull=never,
//   the name, this home's label and the scope of this account's pidfiles; this home's label or name without `container`
//   refused); a `${project}` server's project folder checked as a cwd project's is (`root`);
// - the op: `docker ps` by this home's label, then each container's labels, name and id (`container inspect`): only one
//   with this home's label AND this scope's label AND this home's name AND no live run (its pidfile) AND not kept is
//   removed, by its full id — another home's, another account's on the same daemon, another program's (a name of its
//   own, no label, another label), a live run's, a kept one stay, also when a docker lists more than the filter asks;
//   a run folder or pidfile that cannot be read: nothing removed; the pinned docker only (checked before every call);
//   its daemon down or refused: docker_unavailable {reason};
// - a Windows host (in process, its adapter here): the container removed before the job's end (after it, no process may
//   start in the job);
// - the client: the op's answer by shape (a removed name of another home: a broken helper), prep's scope.
// Run: bun test tests/ssh-helper-mcp-docker.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { appendFileSync, chmodSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { containerName } from "../src/docker-names.ts";
import { jsonFrame, syncLine } from "../src/ssh/frames.ts";
import { buildRemoteHelper, ensureHelper, HelperError, newNonce, type HelperBundle, type HelperHost } from "../src/ssh/helper-client.ts";
import { mcpCall, mcpContainers, mcpPrep, mcpSpawnParams, mcpStart, type McpProc } from "../src/ssh/helper-mcp.ts";
import { checkMcpSpawn, McpOpError, mcpOp, mcpPinFiles, mcpScope, runMcp } from "../src/ssh/remote-mcp.ts";
import { hostAdapter, type OsAdapter } from "../src/ssh/remote-os.ts";
import type { RunIo } from "../src/ssh/remote-run.ts";
import type { WinJobOpen } from "../src/ssh/remote-winjob.ts";
import { SSH_FRAME, type SshChannel } from "../src/ssh/types.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";
import { localChannels, type LocalChannels } from "./helpers/ssh-helper.ts";
import { helperRuntime } from "./helpers/ssh.ts";

cleanEnv();
// (Stage 10.6f) this machine's OS adapter (Linux or macOS): the helper run here reads start times and groups with it
const HOST = hostAdapter();
const tmp = tmpHome("piayn-ssh-helper-mcp-docker-");
const BUN = "/usr/local/bin/bun";
const FAKE_DOCKER = join(ROOT, "tests", "fixtures", "fake-docker");
const FAKE_MCP = join(ROOT, "tests", "fixtures", "fake-mcp.ts");
const PATH = "/usr/local/bin:/usr/bin:/bin";
/** this home's id on the host (its tag), another home's, and this computer's own piayn's (8 hex) */
const TAG = "0123456789abcdef", OTHER = "fedcba9876543210", LOCAL = "89abcdef";
const ID = "m0123456789", ID2 = "mabcdefghij";
const REF = `mcp/fake@sha256:${"a".repeat(64)}`;
const chans: LocalChannels[] = [];
const procs: McpProc[] = [];
afterAll(() => {
  for (const p of procs) p.kill();
  for (const c of chans) for (const p of c.procs) try { p.kill(9); } catch {}
  for (const pid of Bun.spawnSync(["pgrep", "-f", `${tmp}/.*fake-mcp|${tmp}.*docker`]).stdout.toString().split("\n").filter(Boolean).map(Number)) try { process.kill(pid, "SIGKILL"); } catch {}
});

const enc = (s: string) => new TextEncoder().encode(s);
const dec = (b: Uint8Array) => new TextDecoder().decode(b);
const rejection = async (p: Promise<unknown>): Promise<any> => { try { await p; } catch (e) { return e; } throw new Error("expected a rejection"); };
const idOf = (name: string) => createHash("sha256").update(name).digest("hex").slice(0, 12); // fake-docker's container id

/**
 * A host account's home and the fake daemon's folder (fake-docker keeps its state beside $UV_CACHE_DIR): its own, or
 * `dock` — another account's on the same daemon.
 */
function where(name: string, o: { dock?: string } = {}) {
  const home = join(tmp, name);
  mkdirSync(home, { recursive: true });
  const dock = o.dock ?? join(home, "dock");
  mkdirSync(join(dock, "uv"), { recursive: true });
  const boxes = join(dock, "fake-docker", "containers");
  const real = realpathSync(home);
  return {
    home: real, dock, boxes,
    env: { PATH, HOME: home, UV_CACHE_DIR: join(dock, "uv") } as Record<string, string>,
    /** this account's scope (the helper's: its pidfiles' machine, account and folder) */
    scope: () => mcpScope(real, TAG),
    box: (n: string, labels: Record<string, string>) => { mkdirSync(boxes, { recursive: true }); writeFileSync(join(boxes, `${n}.json`), JSON.stringify({ name: n, id: idOf(n), labels, image: "x", args: [] })); },
    has: (n: string) => existsSync(join(boxes, `${n}.json`)),
    names: () => (existsSync(boxes) ? readdirSync(boxes).map((f) => f.replace(/\.json$/, "")).sort() : []),
    calls: (): { argv: string[]; cwd: string; env: string[] }[] => (existsSync(join(dock, "fake-docker.log")) ? readFileSync(join(dock, "fake-docker.log"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []),
    runDir: join(home, ".cache", "piayn", TAG, "run"),
  };
}
type Where = ReturnType<typeof where>;
const pinOf = (file: string) => { const [x] = mcpPinFiles([file]); return { path: x!.path, real: x!.real, sha256: x!.sha256, identity: x!.identity }; };
const ours = (w: Where) => ({ "piayn.mcp": TAG, "piayn.mcp.scope": w.scope() });
const runArgv = (docker: string, name: string, scope: string, tag = TAG, ref = REF) => [docker, "run", "-i", "--rm", "--pull=never", "--name", name, "--label", `piayn.mcp=${tag}`, "--label", `piayn.mcp.scope=${scope}`, ref, "--name", "dk"];
const spawnOf = (w: Where, docker: string, extra: Record<string, unknown> = {}) => {
  const nonce = newNonce();
  const name = containerName(TAG, ID, nonce);
  const v = checkMcpSpawn({ op: "spawn", argv: runArgv(docker, name, w.scope()), cwd: { kind: "neutral", id: ID }, env: w.env, pin: [pinOf(docker)], nonce, serverId: TAG, host: "h0123456789", id: ID, container: name, ...extra });
  if (!v.ok) throw new Error(v.message);
  return { p: v.value, name, nonce };
};
function memIo() {
  const sent: { type: string; payload: Uint8Array }[] = [];
  let sub: ((type: string, payload: Uint8Array) => void) | undefined, onEnd: (() => void) | undefined;
  const io: RunIo = {
    send: (type, payload) => { sent.push({ type, payload: typeof payload === "string" ? enc(payload) : payload }); return true; },
    drain: (cb) => cb(),
    finish: (type, payload) => { sent.push({ type, payload: enc(payload) }); },
    frames: (f, end) => { sub = f; onEnd = end; },
  };
  const json = (type: string) => sent.filter((f) => f.type === type).map((f) => JSON.parse(dec(f.payload)));
  return { io, json, push: (type: string, payload: Uint8Array = new Uint8Array(0)) => sub?.(type, payload), end: () => onEnd?.() };
}
const containers = (w: Where, o: { keep?: string[]; env?: Record<string, string>; docker?: string } = {}) =>
  mcpOp({ op: "containers", serverId: TAG, docker: pinOf(o.docker ?? FAKE_DOCKER), env: { ...w.env, ...o.env }, keep: o.keep ?? [] }, HOST, w.home) as Promise<{ removed: string[]; left: number }>;
const rmCalls = (w: Where) => w.calls().filter((c) => c.argv[0] === "rm");

describe("a docker run's container, removed by the helper when the run ends", () => {
  test("the pidfile names it; its own exit, `k`, the channel gone, the heartbeat lost: `docker rm -f <its name>` by the pinned docker, without the run's mark", async () => {
    const w = where("run-end");
    const ends: [string, (m: ReturnType<typeof memIo>) => void, Record<string, unknown>][] = [
      ["its own exit", (m) => m.push(SSH_FRAME.stdinEnd), {}],
      ["`k`", (m) => m.push(SSH_FRAME.kill), {}],
      ["the channel gone", (m) => m.end(), {}],
      ["the heartbeat lost", () => {}, { idleMs: 400 }],
    ];
    for (const [what, act, o] of ends) {
      const { p, name, nonce } = spawnOf(w, FAKE_DOCKER);
      const m = memIo();
      const run = runMcp(p, m.io, HOST, w.home, o);
      await poll(`${what}: ready`, () => m.json(SSH_FRAME.ready).length === 1, { ms: 10_000 });
      expect([what, m.json(SSH_FRAME.ready)[0]]).toEqual([what, { ok: true, value: { moved: [] } }]);
      expect(JSON.parse(readFileSync(join(w.runDir, "h0123456789", `${nonce}.json`), "utf8"))).toMatchObject({ mcp: true, id: ID, container: name });
      await poll(`${what}: the container`, () => w.has(name), { ms: 10_000 });
      act(m);
      await run;
      expect([what, w.has(name), existsSync(join(w.runDir, "h0123456789", `${nonce}.json`))]).toEqual([what, false, false]);
      const rm = rmCalls(w).at(-1)!;
      expect([what, rm.argv, rm.env.includes("PIAYN_MCP_RUN"), w.calls().find((c) => c.argv[0] === "run")!.env.includes("PIAYN_MCP_RUN")]).toEqual([what, ["rm", "-f", name], false, true]);
    }
    // nothing but its own container was ever removed
    expect(rmCalls(w).map((c) => c.argv[2]).every((n) => n!.startsWith(`piayn-mcp-${TAG}-${ID}-`))).toBe(true);
  }, 60_000);

  test("the docker file changed while it ran: no `docker rm` by it (the next sweep's); a run whose record cannot be written never starts", async () => {
    const w = where("run-pin");
    const copy = join(w.home, "docker");
    copyFileSync(FAKE_DOCKER, copy);
    chmodSync(copy, 0o755);
    const { p, name } = spawnOf(w, copy, { env: { ...w.env, FAKE_MCP } });
    const m = memIo();
    const run = runMcp(p, m.io, HOST, w.home);
    await poll("the container", () => w.has(name), { ms: 10_000 });
    appendFileSync(copy, "\n// changed on the host\n");
    m.end();
    await run;
    expect([rmCalls(w), w.has(name)]).toEqual([[], true]); // (left for the sweep, by a docker that is the approved one)
    // the run folder cannot be made (a file there): refused before docker runs
    const v = where("run-norecord");
    mkdirSync(join(v.home, ".cache", "piayn", TAG), { recursive: true });
    writeFileSync(v.runDir, "not a folder");
    const s = spawnOf(v, FAKE_DOCKER);
    const n = memIo();
    await runMcp(s.p, n.io, HOST, v.home);
    expect([n.json(SSH_FRAME.ready)[0]?.error?.code, v.calls()]).toEqual(["spawn_failed", []]);
  }, 30_000);

  test("the params: a pin, this home's tag (hex), the server's id, the run's nonce, piayn's tail before an image@sha256 (--pull=never, its name, this home's label, a scope's label) — else refused; this home's label or name without `container` refused; the scope is this account's", async () => {
    const w = where("params");
    const { p, name, nonce } = spawnOf(w, FAKE_DOCKER);
    const base = { op: "spawn", argv: p.argv, cwd: p.cwd, env: {}, pin: p.pin, nonce, serverId: TAG, host: "h0123456789", id: ID, container: name };
    expect(checkMcpSpawn(base).ok).toBe(true);
    const tail = (over: (a: string[]) => string[]) => ({ argv: over([...p.argv]) });
    const bad: [string, Record<string, unknown>][] = [
      ["no pin", { pin: [] }],
      ["another home's tag", { container: containerName(OTHER, ID, nonce) }],
      ["another server's id", { container: containerName(TAG, ID2, nonce) }],
      ["another run's nonce", { container: containerName(TAG, ID, newNonce()) }],
      ["no server id", { id: undefined }],
      ["a serverId that is no tag", { serverId: "srv-mcp" }],
      ["not a docker run", tail((a) => a.map((x, i) => (i === 1 ? "exec" : x)))],
      ["no --name of it", tail((a) => a.filter((_, i) => i !== 5 && i !== 6))],
      ["another label", { argv: runArgv(FAKE_DOCKER, name, w.scope(), OTHER) }],
      ["no scope label", tail((a) => a.filter((_, i) => i !== 9 && i !== 10))],
      // ((Stage 10.5v, D522) a tag is taken now: an image written with a tag runs as that tag)
      ["no --pull=never", tail((a) => a.filter((_, i) => i !== 4))],
      ["the name only among its args", tail((a) => [...a.filter((_, i) => i < 5 || i > 6), "--name", name])],
      ["a name that is no string", { container: 7 }],
    ];
    for (const [what, over] of bad) expect([what, checkMcpSpawn({ ...base, ...over })]).toEqual([what, { ok: false, message: "invalid container" }]);
    for (const argv of [p.argv, [FAKE_DOCKER, "run", "--name", name, REF], [FAKE_DOCKER, "run", `--label=piayn.mcp=${TAG}`, REF], ["/bin/sh", "-c", `docker run --name=${name} x`]]) {
      expect([argv, checkMcpSpawn({ ...base, argv, container: undefined })]).toEqual([argv, { ok: false, message: "invalid container" }]);
      expect(() => mcpSpawnParams({ argv, cwd: { kind: "neutral", id: ID }, env: {}, serverId: TAG, host: "h0123456789", nonce, id: ID })).toThrow("invalid container");
    }
    expect(() => mcpSpawnParams({ argv: p.argv, cwd: { kind: "neutral", id: ID }, env: {}, serverId: TAG, host: "h0123456789", nonce, id: ID, container: containerName(OTHER, ID, nonce), pin: p.pin })).toThrow("invalid container");
    expect(() => mcpSpawnParams({ argv: p.argv, cwd: { kind: "neutral", id: ID }, env: {}, serverId: TAG, host: "h0123456789", nonce, id: ID, container: name })).toThrow("invalid container");
    expect(mcpSpawnParams({ argv: p.argv, cwd: { kind: "neutral", id: ID }, env: {}, serverId: TAG, host: "h0123456789", nonce, id: ID, container: name, pin: p.pin }).container).toBe(name);
    // the scope is the helper's own (this account's pidfiles): a run labelled with another one is refused there
    const other = checkMcpSpawn({ ...base, argv: runArgv(FAKE_DOCKER, name, "f".repeat(16)) });
    expect(other.ok).toBe(true);
    const m = memIo();
    await runMcp((other as any).value, m.io, HOST, w.home);
    expect([m.json(SSH_FRAME.ready)[0]?.error?.code, w.calls()]).toEqual(["invalid", []]);
    expect([w.scope(), w.scope()]).toEqual([expect.stringMatching(/^[0-9a-f]{16}$/), w.scope()]);
    expect(where("params-other").scope()).not.toBe(w.scope()); // (another account's home)
    // its random token (machines without a machine-id, clones): kept beside the pidfiles (600); a cache cleared, another
    // token — another scope; not a token: replaced; a link there: refused
    const tokenFile = join(w.home, ".cache", "piayn", TAG, "scope");
    const before = w.scope();
    expect([readFileSync(tokenFile, "utf8"), statSync(tokenFile).mode & 0o777]).toEqual([expect.stringMatching(/^[0-9a-f]{32}$/), 0o600]);
    rmSync(tokenFile);
    const after = w.scope();
    expect([after === before, w.scope()]).toEqual([false, after]);
    writeFileSync(tokenFile, "garbage");
    expect(w.scope()).not.toBe(after);
    rmSync(tokenFile);
    symlinkSync(join(w.home, "elsewhere"), tokenFile);
    expect(() => w.scope()).toThrow(/not a file of piayn's own/);
    rmSync(tokenFile);
  });

  test("a project server's `${project}` (cwd neutral): its folder checked as a cwd project's is — replaced by a link, gone: refused", async () => {
    const w = where("root");
    const proj = join(w.home, "proj"), link = join(w.home, "proj-link");
    mkdirSync(proj, { recursive: true });
    symlinkSync(proj, link);
    for (const [root, code] of [[proj, undefined], [link, "project_replaced"], [join(w.home, "gone"), "project_missing"]] as const) {
      const nonce = newNonce();
      const v = checkMcpSpawn({ op: "spawn", argv: ["/bin/sh", "-c", "exit 0"], cwd: { kind: "neutral", id: ID }, env: w.env, pin: [], nonce, serverId: TAG, host: "h0123456789", id: ID, root });
      expect(v.ok).toBe(true);
      const m = memIo();
      await runMcp((v as any).value, m.io, HOST, w.home);
      expect([root, m.json(SSH_FRAME.ready)[0]?.error?.code]).toEqual([root, code]);
    }
    expect(checkMcpSpawn({ op: "spawn", argv: ["/usr/bin/true"], cwd: { kind: "neutral", id: ID }, env: {}, pin: [], nonce: newNonce(), serverId: TAG, host: "h0123456789", root: "rel" })).toEqual({ ok: false, message: "invalid root" });
  });
});

describe("the op `containers`: what runs that are gone left, of this home and this account only", () => {
  test("removed: this home's label, this scope's and name, no live run, not kept — another home's, another account's, another program's, a live run's, a kept one stay (also from a docker that lists more than asked)", async () => {
    const w = where("sweep");
    const n = (tag: string, id: string) => containerName(tag, id, newNonce());
    const orphan = n(TAG, ID), live = n(TAG, ID2), kept = n(TAG, "mkeep000000");
    const otherHome = n(OTHER, ID), otherLabelOurName = n(TAG, "mother00001"), localPiayn = n(LOCAL, ID), otherScope = n(TAG, "mscope00001");
    for (const b of [orphan, live, kept]) w.box(b, ours(w));
    w.box(otherHome, { "piayn.mcp": OTHER, "piayn.mcp.scope": w.scope() });
    w.box(otherLabelOurName, { "piayn.mcp": OTHER });
    w.box(localPiayn, { "piayn.mcp": LOCAL });
    w.box(otherScope, { "piayn.mcp": TAG, "piayn.mcp.scope": "f".repeat(16) }); // another account on the same daemon
    w.box(n(TAG, "mnoscope000"), { "piayn.mcp": TAG }); // no scope label
    w.box("my-app", ours(w)); // another program that took the labels: not piayn's name
    w.box(n(TAG, "mnolabel000"), {}); // piayn's name, no label
    w.box("postgres", { "com.example": "x" });
    // a live run of this home (its pidfile: the helper of a server still running; (Stage 11.6s, D581) any host entry's)
    mkdirSync(join(w.runDir, "hother00001"), { recursive: true });
    writeFileSync(join(w.runDir, "hother00001", `${newNonce()}.json`), JSON.stringify({ pid: null, pgid: null, start: null, desc: [], mcp: true, id: ID2, container: live }));
    const before = w.names();
    const r = await containers(w, { keep: [kept] });
    expect(r.removed).toEqual([orphan]);
    expect(w.names()).toEqual(before.filter((x) => x !== orphan));
    const calls = w.calls();
    expect(rmCalls(w).map((c) => c.argv)).toEqual([["rm", "-f", idOf(orphan)]]); // (by its id: never another container's name)
    expect(calls[0]?.argv).toEqual(["ps", "-aq", "--filter", `label=piayn.mcp=${TAG}`]);
    // a docker that lists every container (the filter ignored): each one's labels, name and id still decide
    const orphan2 = n(TAG, ID);
    w.box(orphan2, ours(w));
    const all = await containers(w, { keep: [kept], env: { FAKE_DOCKER_PS_ALL: "1" } });
    expect([all.removed, all.left]).toEqual([[orphan2], w.names().length]);
    expect(w.names()).toEqual(before.filter((x) => x !== orphan));
    expect(rmCalls(w).map((c) => c.argv[2])).toEqual([idOf(orphan), idOf(orphan2)]);
  }, 30_000);

  test("two accounts of one home on one daemon: a live run's container of the other account's stays (its scope is not this one's)", async () => {
    const a = where("acct-a"), b = where("acct-b", { dock: a.dock });
    const aLive = containerName(TAG, ID, newNonce()), bLeft = containerName(TAG, ID2, newNonce());
    a.box(aLive, ours(a));
    mkdirSync(a.runDir, { recursive: true });
    writeFileSync(join(a.runDir, `${newNonce()}.json`), JSON.stringify({ mcp: true, id: ID, container: aLive }));
    b.box(bLeft, ours(b));
    expect((await containers(b)).removed).toEqual([bLeft]);
    expect([a.has(aLive), a.has(bLeft)]).toEqual([true, false]);
    expect((await containers(a)).removed).toEqual([]);
  }, 30_000);

  test("what it cannot be sure of: a run folder or a pidfile it cannot read — nothing removed", async () => {
    const w = where("sweep-unsure");
    const orphan = containerName(TAG, ID, newNonce());
    w.box(orphan, ours(w));
    mkdirSync(w.runDir, { recursive: true });
    writeFileSync(join(w.runDir, `${newNonce()}.json`), "{ not json");
    expect((await containers(w)).removed).toEqual([]);
    rmSync(w.runDir, { recursive: true, force: true });
    writeFileSync(w.runDir, "a file, not the folder");
    expect((await containers(w)).removed).toEqual([]);
    rmSync(w.runDir, { force: true });
    expect((await containers(w)).removed).toEqual([orphan]);
  }, 30_000);

  test("the pinned docker only (another file: pin_changed, nothing run); its daemon down or refused: docker_unavailable {reason}", async () => {
    const w = where("sweep-trouble");
    const copy = join(w.home, "docker-copy");
    copyFileSync(FAKE_DOCKER, copy);
    chmodSync(copy, 0o755);
    const pin = pinOf(copy);
    appendFileSync(copy, "\n// changed on the host\n");
    const changed = await rejection(mcpOp({ op: "containers", serverId: TAG, docker: pin, env: w.env, keep: [] }, HOST, w.home));
    expect([changed instanceof McpOpError, changed.code, w.calls()]).toEqual([true, "pin_changed", []]);
    for (const [file, reason] of [["fake-docker.down", "down"], ["fake-docker.denied", "denied"]] as const) {
      writeFileSync(join(w.dock, file), "");
      try {
        const e = await rejection(containers(w));
        expect([file, e.code, e.params]).toEqual([file, "docker_unavailable", { reason }]);
      } finally { rmSync(join(w.dock, file), { force: true }); }
    }
    expect((await containers(w)).removed).toEqual([]);
    // bad params: refused before docker runs
    for (const over of [{ serverId: "srv-mcp" }, { keep: ["x".repeat(5000)] }, { env: { "A-B": "1" } }, { docker: { path: "rel", real: "rel", sha256: "0".repeat(64), identity: "i" } }]) {
      const e = await rejection(mcpOp({ op: "containers", serverId: TAG, docker: pinOf(FAKE_DOCKER), env: w.env, keep: [], ...over }, HOST, w.home));
      expect([over, e.code]).toEqual([over, "invalid"]);
    }
  }, 30_000);
});

describe("a Windows host (in process: its adapter here, a job object as this machine can have one)", () => {
  test("the container removed before the job's end (after it, no process may start in the job)", async () => {
    const w = where("win");
    const exe = join(w.home, "docker.exe");
    copyFileSync(FAKE_DOCKER, exe);
    chmodSync(exe, 0o755);
    const calls: string[] = [];
    const winOs: OsAdapter = { ...HOST, name: "windows", tree: undefined, envSource: "process", groupOf: (pid) => pid };
    let name = "";
    const job: WinJobOpen = async () => ({
      job: true,
      start: async (pid) => HOST.startTime(pid),
      end: async () => { calls.push(`end ${w.has(name) ? "with" : "without"} the container`); return 0; },
      close: () => { calls.push("close"); },
      drop: () => {},
    });
    const s = spawnOf(w, exe, { env: { ...w.env, FAKE_MCP } });
    name = s.name;
    const m = memIo();
    const run = runMcp(s.p, m.io, winOs, w.home, { winJob: job });
    await poll("the container", () => w.has(name), { ms: 10_000 });
    m.end();
    await run;
    expect(calls[0]).toBe("end without the container");
    expect(rmCalls(w).map((c) => c.argv)).toEqual([["rm", "-f", name]]);
  }, 30_000);
});

describe("over the test channels (the helper's test build) and the client's checks", () => {
  let bundle: HelperBundle, h: HelperHost, w: Where;
  beforeAll(async () => {
    bundle = await buildRemoteHelper(true);
    w = where("chan");
    const c = localChannels(w.home);
    chans.push(c);
    h = { open: c.open, family: "posix", runtime: helperRuntime(BUN), bundle, serverId: TAG, host: "h0123456789" };
    await ensureHelper(h);
  });

  test("prep answers this account's scope; a docker run started with its container's name: the channel cut, the helper removes it; the op answers what it removed", async () => {
    const prep = await mcpPrep(h, ID);
    expect(prep.scope).toBe(w.scope());
    const nonce = newNonce();
    const name = containerName(TAG, ID, nonce);
    const p = await mcpStart(h, { argv: runArgv(FAKE_DOCKER, name, prep.scope), cwd: { kind: "neutral", id: ID }, env: w.env, pin: [pinOf(FAKE_DOCKER)], nonce, id: ID, container: name });
    procs.push(p);
    await poll("the container", () => w.has(name), { ms: 15_000 });
    p.kill();
    await poll("removed by the helper", () => !w.has(name), { ms: 15_000 });
    const left = containerName(TAG, ID2, newNonce());
    w.box(left, ours(w));
    w.box(containerName(OTHER, ID2, newNonce()), { "piayn.mcp": OTHER });
    expect(await mcpContainers(h, { docker: pinOf(FAKE_DOCKER), env: w.env, keep: [] })).toEqual({ removed: [left], left: 0 });
    expect(w.names().length).toBe(1);
  }, 60_000);

  test("the client: an answer of another shape — a removed name of another home, a kept one, a count that is no count — is a broken helper; docker_unavailable keeps its reason; prep's scope by shape", async () => {
    const chan = (answer: unknown) => {
      let ctl!: ReadableStreamDefaultController<Uint8Array>;
      const ch: SshChannel = {
        stdout: new ReadableStream<Uint8Array>({ start: (c) => { ctl = c; } }), stderr: new ReadableStream({ start: (c) => c.close() }),
        write: async () => {}, end: () => {}, kill: () => { try { ctl.close(); } catch {} }, exited: new Promise(() => {}),
      };
      return { ch, begin: (nonce: string) => { ctl.enqueue(enc(syncLine(nonce))); ctl.enqueue(jsonFrame(SSH_FRAME.ready, answer)); ctl.close(); } };
    };
    const op = async (answer: unknown, params: Record<string, unknown> = { op: "containers", docker: pinOf(FAKE_DOCKER), env: {}, keep: [] }) => {
      const c = chan(answer);
      const nonce = newNonce();
      const x = mcpCall(c.ch, { ...params, nonce, serverId: TAG, host: "h0123456789" } as any);
      c.begin(nonce);
      return x;
    };
    const mine = containerName(TAG, ID, newNonce());
    expect(await op({ ok: true, value: { removed: [mine], left: 2 } })).toEqual({ removed: [mine], left: 2 });
    for (const bad of [{ removed: [containerName(OTHER, ID, newNonce())], left: 0 }, { removed: ["my-app"], left: 0 }, { removed: [], left: -1 }, { removed: [], left: 0, more: 1 }]) {
      expect([bad, (await rejection(op({ ok: true, value: bad }))).code]).toEqual([bad, "ssh_helper_failed"]);
    }
    expect((await rejection(op({ ok: true, value: { removed: [mine], left: 0 } }, { op: "containers", docker: pinOf(FAKE_DOCKER), env: {}, keep: [mine] }))).code).toBe("ssh_helper_failed");
    const down = await rejection(op({ ok: false, error: { code: "docker_unavailable", message: "m", params: { reason: "down", x: 1 } } }));
    expect([down instanceof HelperError, down.code, down.params]).toEqual([true, "docker_unavailable", { params: { reason: "down" } }]);
    const home = "/home/u", dir = `${home}/.cache/piayn/${TAG}/mcp`;
    const prep = { home, dir, npmrc: `${dir}/npmrc`, npmrcGlobal: `${dir}/npmrc-global`, npmCache: `${dir}/cache/npm`, uvCache: `${dir}/cache/uv`, python: `${dir}/python`, scope: "0".repeat(16) };
    expect(await op({ ok: true, value: prep }, { op: "prep" })).toEqual(prep);
    for (const scope of ["x", "0".repeat(15), 7]) expect((await rejection(op({ ok: true, value: { ...prep, scope } }, { op: "prep" }))).code).toBe("ssh_helper_failed");
  });
});
