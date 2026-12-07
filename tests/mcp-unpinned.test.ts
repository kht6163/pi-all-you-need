// (Stage 10.4c, D500) npm / PyPI servers written without an exact version (none, a tag, a range): no install job, the
// approved npx / uvx run with the spec as written at every start (this computer and an SSH host); an exact version stays
// pinned. The host tools are the committed fakes (tests/fixtures/fake-npx, fake-uvx: never npm or uv, no registry), the
// JS runtime /usr/local/bin/bun linked as `node` in a test folder; nothing reaches the network. Run:
//   bun test tests/mcp-unpinned.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applySecrets, buildServer, launchHash, McpRefused, validateLaunch, type ValidateCtx } from "../src/mcp/config.ts";
import { readInstall, mcpPaths } from "../src/mcp/host.ts";
import { parseLaunch } from "../src/mcp/launch.ts";
import { createMcpManager } from "../src/mcp/manager.ts";
import { remoteLaunch } from "../src/mcp/remote-env.ts";
import { McpStore } from "../src/mcp/store.ts";
import type { McpServer } from "../src/mcp/types.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, fakeBin, MCP_TEST_BUN } from "./helpers/mcp.ts";

cleanEnv();
const tmp = realpathSync(tmpHome("piayn-mcp-unpinned-"));
const bin = join(tmp, "bin"), fakeHome = join(tmp, "fake-home");
mkdirSync(bin, { recursive: true });
mkdirSync(fakeHome, { recursive: true });
symlinkSync(MCP_TEST_BUN, join(bin, "node"));
copyFileSync(fakeBin("npx"), join(bin, "npx"));
copyFileSync(fakeBin("uvx"), join(bin, "uvx"));
const NPX = join(bin, "npx"), UVX = join(bin, "uvx");
const NPX_LOG = join(tmp, "npx.log"), UVX_LOG = join(tmp, "uvx.log");

// npx and uvx are found on the PATH (its first folder: the test's, never the host's npx / uvx)
const SERVER_ENV: Record<string, string> = {
  HOME: fakeHome, LANG: "C.UTF-8", PATH: `${bin}:/usr/bin:/bin`,
  PIAYN_MCP_NODE: MCP_TEST_BUN, PIAYN_MCP_NPM: "/nonexistent/npm", PIAYN_MCP_UV: "/nonexistent/uv", PIAYN_MCP_DOCKER: "/nonexistent/docker",
  PIAYN_MCP_REGISTRY: "off",
};
const managers: { close(): Promise<void> }[] = [];
afterAll(async () => { await Promise.all(managers.map((m) => m.close().catch(() => {}))); });
const code = async (p: Promise<unknown>) => p.then(() => "ok", (e) => (e instanceof McpRefused ? e.code : `throw ${String(e?.message ?? e)}`));
const codeOf = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof McpRefused ? e.code : `throw ${String(e)}`; } };

function rig(name: string) {
  const root = join(tmp, name), data = join(root, "data");
  mkdirSync(data, { recursive: true });
  const store = new McpStore({ data, log: () => {} });
  store.load();
  const m = createMcpManager({ paths: { root, data, run: join(data, "run"), logs: join(root, "logs") }, log: () => {}, env: SERVER_ENV, grace: { stdinMs: 150, termMs: 150 }, autoList: false });
  m.attach({ store, enabled: () => true, projects: { get: () => undefined, list: () => [] } });
  managers.push(m);
  const ctx = (): ValidateCtx => ({ doc: store.doc(), secrets: store.secretsDoc(), projects: new Map(), home: root, env: SERVER_ENV, now: Date.now() });
  const add = (body: Record<string, any>): McpServer => {
    const { server, patch } = buildServer({ scope: "global", transport: "stdio", ...body }, ctx());
    store.create(server, applySecrets(server, patch, ctx(), undefined));
    store.replace({ ...store.get(server.id)!, enabled: true });
    return store.get(server.id)!;
  };
  const approve = (id: string) => store.setApproval(id, launchHash(store.get(id)!));
  const status = (id: string) => m.statusOf(store.get(id)!).config;
  const mp = mcpPaths({ root, run: join(data, "run"), logs: join(root, "logs") });
  return { store, m, add, approve, status, mp };
}
const fakeEnv = (log: string, nameVar: string) => [{ name: "FAKE_MCP", secret: false, value: FAKE_MCP }, { name: nameVar, secret: false, value: log }];
const lines = (f: string) => (existsSync(f) ? readFileSync(f, "utf8").trim().split("\n").filter(Boolean).map((l) => l.split("\t")) : []);

describe("the spec as written", () => {
  test("parseLaunch: no version, a tag or a range is kept and unpinned; an exact version is pinned; git / URL / path specs are still refused", () => {
    const p = (l: string) => { const r = parseLaunch(l); return [r.launch.kind === "npm" || r.launch.kind === "pypi" ? r.launch.version : null, r.unpinned]; };
    expect([p("npx -y pkg"), p("npx pkg@latest"), p("npx pkg@^1.2.0"), p("npx -y @scope/pkg@1.2.3"), p("bunx pkg@next"), p("pnpm dlx pkg")])
      .toEqual([["", true], ["latest", true], ["^1.2.0", true], ["1.2.3", false], ["next", true], ["", true]]);
    expect([p("uvx mcp-atlassian"), p("uvx mcp-atlassian@latest"), p("uvx --from 'pkg>=1,<2' cmd"), p("uvx pkg==1.*"), p("uvx pkg==1.2.0"), p("uv tool run pkg@0.3")])
      .toEqual([["", true], ["latest", true], [">=1,<2", true], ["==1.*", true], ["1.2.0", false], ["0.3", false]]);
    expect(parseLaunch("uvx mcp-atlassian --transport stdio").launch).toEqual({ kind: "pypi", package: "mcp-atlassian", version: "", with: [], args: ["--transport", "stdio"] });
    for (const l of ["npx github:a/b", "npx pkg@git+https://x/y.git", "uvx git+https://x/y", "npx ./local"]) expect([l, codeOf(() => parseLaunch(l))]).toEqual([l, "mcp_unpinnable"]);
  });

  test("validateLaunch: a version is exact, empty, a tag or a range — never a word that starts with - or holds a space or shell syntax", () => {
    const n = (version: string) => codeOf(() => validateLaunch({ kind: "npm", package: "pkg", version, args: [] }));
    const y = (version: string) => codeOf(() => validateLaunch({ kind: "pypi", package: "pkg", version, with: [], args: [] }));
    expect(["", "latest", "^1.2.0", ">=1", "1.x", "1.2.3"].map(n)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    expect(["", "latest", ">=1,<2", "~=1.2", "==1.*", "1.0"].map(y)).toEqual(["ok", "ok", "ok", "ok", "ok", "ok"]);
    for (const v of ["-x", "1 2", "a;b", "$(x)", "x".repeat(65)]) expect([v, n(v), y(v)]).toEqual([v, "bad_mcp", "bad_mcp"]);
  });

  test("an SSH host's argv: npx / uvx with the spec as written (only an exact version adds @ver / ==ver)", () => {
    const srv = (launch: any) => ({ id: "mremote0001", scope: "host", stdio: { launch, env: [], passEnv: [], cwd: "neutral", resolved: { npx: "/h/bin/npx", node: "/h/bin/node", uvx: "/h/bin/uvx" } } }) as unknown as McpServer;
    expect(remoteLaunch(srv({ kind: "npm", package: "pkg", version: "", args: ["-a"] }), null)).toEqual(["/h/bin/npx", "--yes", "--", "pkg", "-a"]);
    expect(remoteLaunch(srv({ kind: "npm", package: "pkg", version: "^1", bin: "b", args: [] }), null)).toEqual(["/h/bin/npx", "--yes", "--package=pkg@^1", "--", "b"]);
    expect(remoteLaunch(srv({ kind: "pypi", package: "mcp-atlassian", version: "", with: [], args: [] }), null)).toEqual(["/h/bin/uvx", "--from", "mcp-atlassian", "mcp-atlassian"]);
    expect(remoteLaunch(srv({ kind: "pypi", package: "p", version: ">=1", with: [], args: [] }), null)).toEqual(["/h/bin/uvx", "--from", "p>=1", "p"]);
    expect(remoteLaunch(srv({ kind: "pypi", package: "p", version: "latest", with: [], args: [] }), null)).toEqual(["/h/bin/uvx", "--from", "p@latest", "p"]);
    expect(remoteLaunch(srv({ kind: "pypi", package: "p", version: "1.0", with: [], args: [] }), null)).toEqual(["/h/bin/uvx", "--from", "p==1.0", "p"]);
  });
});

describe("this computer", () => {
  test("npm without a version: no install, ok once approved (npx pinned at the approval), every start `npx --yes -- pkg`; the install refused; npx changed: pin_changed", async () => {
    const t = rig("npm");
    const s = t.add({ name: "anpx", stdio: { launch: { kind: "npm", package: "@piayn-test/fake-mcp", version: "", args: ["--name", "anpx"] }, env: fakeEnv(NPX_LOG, "FAKE_NPX_LOG") } });
    expect([s.stdio!.resolved.npx, s.stdio!.resolved.node, t.status(s.id)]).toEqual([NPX, realpathSync(MCP_TEST_BUN), "needs_approval"]);
    t.approve(s.id);
    expect(t.status(s.id)).toBe("ok");
    expect(readInstall(t.mp, s.id)).toMatchObject({ kind: "npm", unpinned: true, seq: 0, approval: launchHash(t.store.get(s.id)!), files: [{ asWritten: NPX }] });
    const r = await t.m.test(s.id);
    expect([r.ok, r.serverInfo?.name]).toEqual([true, "anpx"]);
    expect(lines(NPX_LOG).at(-1)).toEqual(["--yes", "--", "@piayn-test/fake-mcp", "--name", "anpx"]);
    expect(await code(t.m.install(s.id))).toBe("bad_mcp");
    await t.m.stop(s.id);
    writeFileSync(NPX, `${readFileSync(NPX, "utf8")}\n# changed\n`);
    expect(t.status(s.id)).toBe("pin_changed");
    copyFileSync(fakeBin("npx"), NPX);
  }, 30_000);

  test("PyPI without a version (uvx mcp-atlassian): every start `uvx --from pkg pkg ...`; an exact version still needs its install", async () => {
    const t = rig("pypi");
    const s = t.add({ name: "auvx", stdio: { launch: { kind: "pypi", package: "mcp-atlassian", version: "", with: [], args: ["--name", "auvx"] }, env: fakeEnv(UVX_LOG, "FAKE_UVX_LOG") } });
    t.approve(s.id);
    expect(t.status(s.id)).toBe("ok");
    const r = await t.m.test(s.id);
    expect([r.ok, r.serverInfo?.name]).toEqual([true, "auvx"]);
    expect(lines(UVX_LOG).at(-1)).toEqual(["--from", "mcp-atlassian", "mcp-atlassian", "--name", "auvx"]);
    await t.m.stop(s.id);
    const x = t.add({ name: "exact", stdio: { launch: { kind: "pypi", package: "mcp-atlassian", version: "1.2.0", with: [], args: [] } } });
    t.approve(x.id);
    expect(t.status(x.id)).toBe("needs_install");
  }, 30_000);
});
