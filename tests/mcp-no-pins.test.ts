// (Stage 10.5v, D522, user decision 2026-12-07: "no version pin for docker either, and none for agy") The runtimes a
// server of this computer runs with — docker's CLI, npx, uvx, node — are found at every start (PIAYN_MCP_* for the
// tests' fakes, else the PATH's absolute entries) and neither their bytes nor their realpaths are approved: an update of
// Docker Desktop, node or uv needs no new approval. An approval an older piayn recorded (its runtimes' realpaths in the
// hash) still holds. A docker image written with a tag runs as the digest its install pulled (image@<recorded digest>,
// --pull=never; Stage 10.5x, SR5b F1: never whatever the tag points at now on this daemon); [Check for updates] pulls it
// again and records the new digest. What stays pinned: a command server's own files, an exact npm /
// PyPI version's install, an image written @sha256. Only the committed fakes run (fake-npx, fake-uvx, fake-docker
// behind a wrapper found by a test folder's PATH; bun linked as node); nothing reaches a registry or a daemon.
// Run: bun test tests/mcp-no-pins.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applySecrets, approvalSpec, buildServer, canonicalJson, launchHash, McpRefused, runtimeFound, sha256hex, type ValidateCtx } from "../src/mcp/config.ts";
import { installFile, mcpPaths, readInstall } from "../src/mcp/host.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { McpStore } from "../src/mcp/store.ts";
import type { McpServer } from "../src/mcp/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, fakeBin, MCP_TEST_BUN, waitFor, NO_RUNTIMES_SET } from "./helpers/mcp.ts";

cleanEnv();
const tmp = realpathSync(tmpHome("piayn-mcp-no-pins-"));
const fakeHome = join(tmp, "fake-home");
mkdirSync(fakeHome, { recursive: true });
const managers: { close(): Promise<void> }[] = [];
afterAll(async () => { await Promise.all(managers.map((m) => m.close().catch(() => {}))); });
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof McpRefused ? e.code : `throw ${String(e?.message ?? e)}`));

/** A folder of runtimes found by the PATH: node (bun), npx, uvx and uv (the fakes), docker (a wrapper of the fake). */
function binDir(name: string, mark = "") {
  const d = join(tmp, name);
  mkdirSync(d, { recursive: true });
  symlinkSync(MCP_TEST_BUN, join(d, "node"));
  for (const t of ["npx", "uvx", "uv"]) copyFileSync(fakeBin(t), join(d, t));
  writeFileSync(join(d, "docker"), `#!/bin/sh\n${mark}exec ${fakeBin("docker")} "$@"\n`, { mode: 0o755 });
  return d;
}
function rig(name: string, bin: string) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  // (the manager reads this object at every start: a test moves the PATH by changing it)
  const env: Record<string, string> = { HOME: fakeHome, LANG: "C.UTF-8", PATH: `${bin}:/usr/bin:/bin`, PIAYN_MCP_NPM: "/nonexistent/npm", PIAYN_MCP_REGISTRY: "off" };
  const store = new McpStore({ data, log: () => {} });
  store.load();
  const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {}, env, grace: { stdinMs: 150, termMs: 150 }, autoList: false });
  m.attach({ store, enabled: () => true, projects: { get: () => undefined, list: () => [] } });
  managers.push(m);
  const ctx = (): ValidateCtx => ({ doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(), home: root, env, now: Date.now() });
  const add = (body: Record<string, any>): McpServer => {
    const { server, patch } = buildServer({ scope: "global", transport: "stdio", ...body }, ctx());
    store.create(server, applySecrets(server, patch, ctx(), undefined));
    store.replace({ ...store.get(server.id)!, enabled: true });
    store.setApproval(server.id, launchHash(store.get(server.id)!, NO_RUNTIMES_SET));
    return store.get(server.id)!;
  };
  const status = (id: string) => m.statusOf(store.get(id)!).config;
  const mp = mcpPaths({ root, run: join(data, "run"), logs: join(root, "logs") });
  const cacheDir = join(root, "mcp", "cache");
  mkdirSync(cacheDir, { recursive: true });
  const dockerCalls = (): string[][] => {
    const f = join(cacheDir, "fake-docker.log");
    return existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l).argv) : [];
  };
  const install = async (id: string) => {
    await m.install(id);
    await waitFor(() => m.installView(store.get(id)!).state !== "installing", 20_000, "the install's end");
    return m.installView(store.get(id)!);
  };
  return { root, env, store, m, add, status, mp, dockerCalls, install, cacheDir };
}
const fake = (name: string) => [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }, { name: "FAKE_NAME", secret: false, value: name }];
/** The approval hash an older piayn recorded: its spec with every resolved runtime realpath (approvalSpec before 10.5v). */
const olderHash = (s: McpServer) => {
  const spec: any = approvalSpec(s, NO_RUNTIMES_SET);
  return sha256hex(canonicalJson({ ...spec, stdio: { ...spec.stdio, resolved: { ...s.stdio!.resolved } } }));
};

describe("runtimes found at every start, never pinned", () => {
  test("npx / uvx / node: other bytes, then another folder on the PATH — still approved, no pin_changed, runs the one found now; an older approval holds", async () => {
    const a = binDir("bin-a"), b = binDir("bin-b");
    const t = rig("runners", a);
    const n = t.add({ name: "nx", stdio: { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "", args: ["--name", "nx"] }, env: fake("nx") } });
    const p = t.add({ name: "px", stdio: { launch: { kind: "pypi", package: "mcp-x", version: "", with: [], args: ["--name", "px"] }, env: fake("px") } });
    for (const s of [n, p]) expect([s.stdio!.launch.kind, t.status(s.id), (await t.m.test(s.id)).ok]).toEqual([s.stdio!.launch.kind, "ok", true]);
    // the runner files change (an update): no pin
    for (const f of ["npx", "uvx", "uv"]) writeFileSync(join(a, f), `${readFileSync(join(a, f), "utf8")}\n// updated\n`);
    for (const s of [n, p]) { await t.m.stop(s.id); expect([t.status(s.id), (await t.m.test(s.id)).ok]).toEqual(["ok", true]); }
    expect(readInstall(t.mp, n.id)?.unpinned).toBeUndefined();
    // an approval recorded by an older piayn (its runtimes' realpaths hashed) holds; then the runtimes move (nvm)
    // ((Stage 10.7g, SR5b O2) as the upgrade's mark leaves it: that rule kept for the record, legacy "older")
    for (const s of [n, p]) t.store.setApproval(s.id, olderHash(t.store.get(s.id)!));
    t.store.markApprovals(() => true);
    for (const s of [n, p]) expect(t.store.get(s.id)!.approval!.legacy).toBe("older");
    t.env.PATH = `${b}:/usr/bin:/bin`;
    rmSync(a, { recursive: true, force: true });
    for (const s of [n, p]) {
      await t.m.stop(s.id);
      expect([s.name, t.status(s.id), (await t.m.test(s.id)).ok]).toEqual([s.name, "ok", true]);
    }
  }, 60_000);

  test("docker: its CLI changed or moved — no pin_changed, the start, close and boot reap run the docker found now; a tag image runs as the digest its install pulled (--pull=never), its tag moved on the daemon changes nothing, [Check for updates] pulls it again and runs the new digest; @sha256 stays pinned", async () => {
    const a = binDir("dk-a"), b = binDir("dk-b");
    const t = rig("docker", a);
    const s = t.add({ name: "dk", stdio: { launch: { kind: "docker", image: "mcp/fake", tag: "1", flags: [], args: ["--name", "dk"] }, env: fake("dk") } });
    expect(t.status(s.id)).toBe("needs_install");
    expect((await t.install(s.id)).state).toBe("installed");
    expect((await t.m.test(s.id)).ok).toBe(true);
    const run = () => t.dockerCalls().filter((c) => c[0] === "run").at(-1)!;
    const first = readInstall(t.mp, s.id)!;
    expect([first.ref, first.digest]).toEqual([`mcp/fake@${first.digest}`, expect.stringMatching(/^sha256:[0-9a-f]{64}$/)]);
    expect([run().slice(-3), run().includes("--pull=never")]).toEqual([[first.ref, "--name", "dk"], true]);
    await t.m.stop(s.id);
    // (Stage 10.5x, SR5b F1) the tag moves on this daemon (a local build tagged so, a pull by hand, another account): the
    // next start still runs the image the install pulled
    writeFileSync(join(t.cacheDir, "fake-docker.moved"), "");
    expect((await t.m.test(s.id)).ok).toBe(true);
    expect(run().slice(-3)).toEqual([first.ref, "--name", "dk"]);
    await t.m.stop(s.id);
    // the CLI changes (an update of Docker Desktop), then moves: still ok, runs
    writeFileSync(join(a, "docker"), `#!/bin/sh\n# updated\nexec ${fakeBin("docker")} "$@"\n`);
    expect([t.status(s.id), (await t.m.test(s.id)).ok]).toEqual(["ok", true]);
    await t.m.stop(s.id);
    t.store.setApproval(s.id, olderHash(t.store.get(s.id)!));
    t.store.markApprovals(() => true); // (Stage 10.7g: as the upgrade's mark leaves it, legacy "older")
    expect(t.store.get(s.id)!.approval!.legacy).toBe("older");
    t.env.PATH = `${b}:/usr/bin:/bin`;
    expect([t.status(s.id), (await t.m.test(s.id)).ok]).toEqual(["ok", true]);
    await t.m.stop(s.id);
    expect(t.dockerCalls().filter((c) => c[0] === "rm").length).toBeGreaterThan(0);
    // [Check for updates] of a tag image: a new pull (no new approval, the same install seq)
    const pulls = () => t.dockerCalls().filter((c) => c[0] === "pull").length;
    const before = pulls(), seq = t.store.get(s.id)!.install.seq;
    await t.m.check(s.id);
    await waitFor(() => t.m.installView(t.store.get(s.id)!).state === "installed" && pulls() === before + 1, 20_000, "the new pull");
    expect([t.store.get(s.id)!.install.seq, t.status(s.id)]).toEqual([seq, "ok"]);
    // the new pull's digest is recorded, and the next start runs it
    const next = readInstall(t.mp, s.id)!;
    expect([next.digest === first.digest, next.ref]).toEqual([false, `mcp/fake@${next.digest}`]);
    expect((await t.m.test(s.id)).ok).toBe(true);
    expect(run().slice(-3)).toEqual([next.ref, "--name", "dk"]);
    await t.m.stop(s.id);
    rmSync(join(t.cacheDir, "fake-docker.moved"), { force: true });
    // @sha256: runs that digest
    const d = `sha256:${"a".repeat(64)}`;
    const x = t.add({ name: "dg", stdio: { launch: { kind: "docker", image: "mcp/fake", tag: "1", digest: d, flags: [], args: ["--name", "dg"] }, env: fake("dg") } });
    expect((await t.install(x.id)).state).toBe("installed");
    expect((await t.m.test(x.id)).ok).toBe(true);
    expect(run().includes(`mcp/fake@${d}`)).toBe(true);
    await t.m.stop(x.id);
  }, 60_000);

  test("(Stage 10.5x, SR5b S1) the approval dialog's note: the runtime a start finds now and where from — PIAYN_MCP_*, Settings > MCP's runtime, the PATH, none", () => {
    const a = binDir("found-a"), other = binDir("found-b");
    const o = (env: Record<string, string>, runtimes = {}) => ({ env: { PATH: `${a}:/usr/bin:/bin`, ...env }, runtimes, projectPaths: [] });
    const dk = { kind: "docker", image: "mcp/fake", tag: "1", flags: [], args: [] } as const;
    const npm = (version: string) => ({ kind: "npm", package: "p", version, args: [] }) as const;
    const pypi = (version: string) => ({ kind: "pypi", package: "p", version, with: [], args: [] }) as const;
    expect(runtimeFound(dk as any, o({}))).toEqual({ name: "docker", path: realpathSync(join(a, "docker")), source: "path" });
    expect(runtimeFound(dk as any, o({}, { docker: join(other, "docker") }))).toEqual({ name: "docker", path: realpathSync(join(other, "docker")), source: "doc" });
    expect(runtimeFound(dk as any, o({ PIAYN_MCP_DOCKER: fakeBin("docker") }, { docker: join(a, "docker") }))).toEqual({ name: "docker", path: realpathSync(fakeBin("docker")), source: "env" });
    expect(runtimeFound(dk as any, o({ PATH: "/nonexistent" }))).toEqual({ name: "docker", path: null, source: null });
    expect([runtimeFound(npm("1.2.3") as any, o({}))?.name, runtimeFound(npm("") as any, o({})), runtimeFound(pypi("1.0") as any, o({}))?.name, runtimeFound(pypi("") as any, o({ PIAYN_MCP_UVX: fakeBin("uvx") }))])
      .toEqual(["node", { name: "npx", path: realpathSync(join(a, "npx")), source: "path" }, "uv", { name: "uvx", path: realpathSync(fakeBin("uvx")), source: "env" }]);
    expect(runtimeFound({ kind: "command", command: "/bin/true", args: [] } as any, o({}))).toBeNull();
  });

  test("a command server's own file stays pinned: other bytes are pin_changed", async () => {
    const t = rig("command", binDir("cmd-bin"));
    const file = join(tmp, "cmd-bin", "server.ts");
    copyFileSync(FAKE_MCP, file);
    const s = t.add({ name: "cm", stdio: { launch: { kind: "command", command: MCP_TEST_BUN, args: [file] } } });
    expect(t.status(s.id)).toBe("ok");
    writeFileSync(file, `${readFileSync(file, "utf8")}\n// changed\n`);
    expect([t.status(s.id), await code(t.m.test(s.id))]).toEqual(["pin_changed", "mcp_pin_changed"]);
    expect(existsSync(installFile(t.mp, s.id))).toBe(true);
  });
});
