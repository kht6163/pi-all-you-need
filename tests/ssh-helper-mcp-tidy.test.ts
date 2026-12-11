// The SSH remote helper's mcp op `tidy` (Stage 7.7b, D406): what a deleted MCP server of an SSH host left on the host,
// removed — in process (src/ssh/remote-mcp.ts mcpTidy, mcpOp), no ssh:
// - the neutral folders ~/.cache/piayn/<serverId>/mcp/cwd/<id> of ids not kept, never one a live run records (its pidfile
//   {mcp: true, id}), never a name that is no server id;
// - nothing outside MCP's folder: a link at <serverId>, mcp, cwd or cache refuses it all (unsafe_folder, nothing removed);
//   a link in cwd/ goes as a link, a link inside a removed folder too (what it points at stays);
// - npm's cache: kept whole (`true`: a command server may run npx), gone whole (no server of the host uses npm), or its
//   _npx/<hash> folders pruned by the packages npm recorded there (_npx.packages) that no server uses; uv's cache and
//   python whole; MCP's whole folder when nothing of the host is left;
// - a live run of a server the caller did not name (made since): its folder and every cache kept, `busy`.
// Run: bun test tests/ssh-helper-mcp-tidy.test.ts
import { describe, expect, test } from "bun:test";
import { existsSync, lstatSync, mkdirSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createRemoteTidy, tidyParams } from "../src/mcp/remote-tidy.ts";
import type { McpServer } from "../src/mcp/types.ts";
import { mcpSpawnParams, type McpTidyResult } from "../src/ssh/helper-mcp.ts";
import { checkMcpSpawn, McpOpError, mcpOp, mcpTidy, removeTree } from "../src/ssh/remote-mcp.ts";
import { hostAdapter } from "../src/ssh/remote-os.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
// (Stage 10.6f) this machine's OS adapter (Linux or macOS): the helper run here reads start times and groups with it
const HOST = hostAdapter();
const tmp = tmpHome("piayn-ssh-mcp-tidy-");
const SRV = "srv-tidy";
const A = "ma000000000", B = "mb000000000", C = "mc000000000", D = "md000000000";
let n = 0;
/** A fresh host home with MCP's folder: `cwd` ids, and what `extra` makes. */
function host(ids: readonly string[] = []) {
  const home = join(tmp, `h${++n}`);
  const base = join(home, ".cache", "piayn", SRV);
  const dir = join(base, "mcp");
  for (const id of ids) mkdirSync(join(dir, "cwd", id), { recursive: true });
  mkdirSync(join(base, "run"), { recursive: true });
  // something outside MCP's folder a link may point at: it must stay
  const outside = join(home, "outside");
  mkdirSync(outside, { recursive: true });
  writeFileSync(join(outside, "keep.txt"), "keep");
  return { home, base, dir, outside, cwd: (id: string) => join(dir, "cwd", id) };
}
const npx = (dir: string, hash: string, packages: unknown) => {
  const d = join(dir, "cache", "npm", "_npx", hash);
  mkdirSync(join(d, "node_modules", "x"), { recursive: true });
  if (packages !== undefined) writeFileSync(join(d, "package.json"), JSON.stringify({ dependencies: {}, _npx: { packages } }));
  return d;
};
const caches = (dir: string) => {
  for (const d of [join(dir, "cache", "npm", "_cacache"), join(dir, "cache", "uv", "archive-v0"), join(dir, "python", "cpython")]) mkdirSync(d, { recursive: true });
};
// (Stage 11.6s, D581) in a host entry's folder: any entry's live run keeps what it uses
const live = (base: string, nonce: string, rec: Record<string, unknown>) => { mkdirSync(join(base, "run", "hother00001"), { recursive: true }); writeFileSync(join(base, "run", "hother00001", `${nonce}.json`), JSON.stringify(rec)); };
const N1 = "0".repeat(31) + "1", N2 = "0".repeat(31) + "2";
const refusal = (f: () => unknown) => { try { f(); } catch (e) { if (e instanceof McpOpError) return e.code; throw e; } return "none"; };

describe("tidy", () => {
  test("the neutral folders of ids not kept go; a kept one, a name that is no server id and what a link pointed at stay", () => {
    const h = host([A, B, C]);
    mkdirSync(h.cwd("not-an-id!"), { recursive: true });
    mkdirSync(h.cwd("x.y"), { recursive: true });
    writeFileSync(join(h.cwd(B), "data.txt"), "b");
    symlinkSync(h.outside, join(h.cwd(C), "link-out")); // inside a removed folder
    symlinkSync(h.outside, h.cwd(D)); // an entry that is itself a link
    const r = mcpTidy(h.home, SRV, { op: "tidy", keep: [A], npm: true, uv: true });
    expect(r).toEqual({ removed: [B, C, D], npx: 0, caches: [], all: false, busy: false });
    expect(readdirSync(join(h.dir, "cwd")).sort()).toEqual([A, "not-an-id!", "x.y"]);
    expect([existsSync(join(h.outside, "keep.txt")), lstatSync(h.outside).isDirectory()]).toEqual([true, true]);
  });

  test("a link at <serverId>, mcp, cwd or cache refuses it all: unsafe_folder, nothing removed, nothing it points at touched", () => {
    for (const at of ["server", "mcp", "cwd", "cache"] as const) {
      const h = host();
      const real = join(h.home, "real");
      mkdirSync(join(real, "cwd", B), { recursive: true });
      mkdirSync(join(real, "cache", "npm"), { recursive: true });
      mkdirSync(join(real, "mcp", "cwd", B), { recursive: true });
      writeFileSync(join(real, "precious.txt"), "x");
      if (at === "server") {
        // ~/.cache/piayn/<serverId> itself a link
        rmSync(h.base, { recursive: true });
        symlinkSync(real, h.base);
      } else if (at === "mcp") symlinkSync(real, h.dir);
      else {
        mkdirSync(h.dir, { recursive: true });
        symlinkSync(join(real, at), join(h.dir, at));
      }
      expect([at, refusal(() => mcpTidy(h.home, SRV, { op: "tidy", keep: [], npm: [], uv: false }))]).toEqual([at, "unsafe_folder"]);
      expect([at, existsSync(join(real, "precious.txt")), existsSync(join(real, "cwd", B)), existsSync(join(real, "cache", "npm")), existsSync(join(real, "mcp", "cwd", B))]).toEqual([at, true, true, true, true]);
    }
  });

  test("nothing there: nothing to do; bad parameters refused (ids, specs, the server id)", async () => {
    const h = host();
    expect(mcpTidy(h.home, SRV, { op: "tidy", keep: [], npm: [], uv: false })).toEqual({ removed: [], npx: 0, caches: [], all: false, busy: false });
    for (const bad of [
      { keep: ["../x"], npm: true, uv: true }, { keep: "x", npm: true, uv: true }, { keep: [A], npm: false, uv: true }, { keep: [A], npm: [1], uv: true },
      { keep: [A], npm: ["a\0b"], uv: true }, { keep: [A], npm: true, uv: "no" }, { keep: Array.from({ length: 4097 }, () => A), npm: true, uv: true },
    ]) expect([bad, refusal(() => mcpTidy(h.home, SRV, { op: "tidy", ...bad }))]).toEqual([bad, "invalid"]);
    expect(await mcpOp({ op: "tidy", serverId: "../x", keep: [], npm: true, uv: true }, HOST, h.home).then(() => "none", (e) => e?.code)).toBe("invalid");
    expect(refusal(() => mcpTidy(h.home, "..", { keep: [], npm: true, uv: true }))).toBe("invalid");
  });

  test("npm: kept whole (true); _npx folders whose packages no server uses pruned (the shared store kept); gone whole ([]); uv and python with uv", async () => {
    const h = host([A]);
    caches(h.dir);
    const used = npx(h.dir, "aaaa000000000001", ["fake-pkg@1.2.3"]);
    const gone = npx(h.dir, "bbbb000000000002", ["gone-pkg@0.1.0"]);
    const mixed = npx(h.dir, "cccc000000000003", ["gone-pkg@0.1.0", "fake-pkg@1.2.3"]);
    const unknown = npx(h.dir, "dddd000000000004", undefined); // no package.json (npx still writing it): kept
    const odd = npx(h.dir, "eeee000000000005", "not a list");
    mkdirSync(join(h.dir, "cache", "npm", "_npx", "not-a-hash"), { recursive: true });
    expect(mcpTidy(h.home, SRV, { op: "tidy", keep: [A], npm: true, uv: true })).toEqual({ removed: [], npx: 0, caches: [], all: false, busy: false });
    expect([used, gone, mixed, unknown, odd].map(existsSync)).toEqual([true, true, true, true, true]);
    expect(mcpTidy(h.home, SRV, { op: "tidy", keep: [A], npm: ["fake-pkg@1.2.3"], uv: true })).toEqual({ removed: [], npx: 1, caches: [], all: false, busy: false });
    expect([used, gone, mixed, unknown, odd].map(existsSync)).toEqual([true, false, true, true, true]);
    expect([existsSync(join(h.dir, "cache", "npm", "_cacache")), existsSync(join(h.dir, "cache", "npm", "_npx", "not-a-hash"))]).toEqual([true, true]);
    expect(mcpTidy(h.home, SRV, { op: "tidy", keep: [A], npm: [], uv: false })).toEqual({ removed: [], npx: 0, caches: ["npm", "uv"], all: false, busy: false });
    expect([existsSync(join(h.dir, "cache", "npm")), existsSync(join(h.dir, "cache", "uv")), existsSync(join(h.dir, "python")), existsSync(h.cwd(A))]).toEqual([false, false, false, true]);
  });

  test("a link in npm's cache: _npx a link refuses the pruning (nothing removed there); a package.json that is a link is no record", () => {
    const h = host([A]);
    const real = join(h.home, "real-npx");
    mkdirSync(join(real, "ffff000000000006"), { recursive: true });
    writeFileSync(join(real, "ffff000000000006", "package.json"), JSON.stringify({ _npx: { packages: ["gone@1"] } }));
    mkdirSync(join(h.dir, "cache", "npm"), { recursive: true });
    symlinkSync(real, join(h.dir, "cache", "npm", "_npx"));
    expect(refusal(() => mcpTidy(h.home, SRV, { op: "tidy", keep: [A], npm: ["kept@1"], uv: true }))).toBe("unsafe_folder");
    expect(existsSync(join(real, "ffff000000000006", "package.json"))).toBe(true);
    const h2 = host([A]);
    const d = npx(h2.dir, "ffff000000000007", undefined);
    writeFileSync(join(h2.home, "pkg.json"), JSON.stringify({ _npx: { packages: ["gone@1"] } }));
    symlinkSync(join(h2.home, "pkg.json"), join(d, "package.json"));
    expect(mcpTidy(h2.home, SRV, { op: "tidy", keep: [A], npm: ["kept@1"], uv: true }).npx).toBe(0);
    expect(existsSync(d)).toBe(true);
  });

  test("nothing of the host left: MCP's whole folder goes (the pidfiles' folder stays)", () => {
    const h = host([A, B]);
    caches(h.dir);
    writeFileSync(join(h.dir, "npmrc"), "");
    expect(mcpTidy(h.home, SRV, { op: "tidy", keep: [], npm: [], uv: false })).toEqual({ removed: [A, B], npx: 0, caches: ["npm", "uv"], all: true, busy: false });
    expect([existsSync(h.dir), existsSync(join(h.base, "run")), existsSync(join(h.outside, "keep.txt"))]).toEqual([false, true, true]);
  });

  test("a live run: a kept server's is no reason to wait; one of a server not named (made since), or a record without its id, keeps its folder and every cache: busy", () => {
    const h = host([A, B, C]);
    caches(h.dir);
    live(h.base, N1, { pid: 1234, mcp: true, id: A });
    live(h.base, "0".repeat(16), { pid: 99, start: "x" }); // a run mode's pidfile: not an MCP server
    expect(mcpTidy(h.home, SRV, { op: "tidy", keep: [A], npm: true, uv: true })).toEqual({ removed: [B, C], npx: 0, caches: [], all: false, busy: false });
    const h2 = host([A, B, C]);
    caches(h2.dir);
    live(h2.base, N1, { pid: null, mcp: true, id: C });
    expect(mcpTidy(h2.home, SRV, { op: "tidy", keep: [A], npm: [], uv: false })).toEqual({ removed: [B], npx: 0, caches: [], all: false, busy: true });
    expect([existsSync(h2.cwd(C)), existsSync(join(h2.dir, "cache", "npm", "_cacache")), existsSync(join(h2.dir, "python"))]).toEqual([true, true, true]);
    const h3 = host([A]);
    live(h3.base, N2, { pid: 5, mcp: true }); // (an older helper's record: no id)
    expect(mcpTidy(h3.home, SRV, { op: "tidy", keep: [], npm: [], uv: false })).toEqual({ removed: [A], npx: 0, caches: [], all: false, busy: true });
    expect(existsSync(h3.dir)).toBe(true);
  });

  test("removeTree: a tree with links to folders and files outside, a read-only file, a deep chain: gone, never what the links point at", () => {
    const h = host();
    const t = join(h.home, "tree");
    let deep = join(t, "a");
    for (let i = 0; i < 60; i++) deep = join(deep, `d${i}`);
    mkdirSync(deep, { recursive: true });
    symlinkSync(h.outside, join(deep, "dir-link"));
    symlinkSync(join(h.outside, "keep.txt"), join(t, "file-link"));
    symlinkSync(join(h.home, "nowhere"), join(t, "dangling"));
    writeFileSync(join(t, "ro.txt"), "x", { mode: 0o444 });
    expect(removeTree(t)).toBe(true);
    expect([existsSync(t), readdirSync(h.outside), removeTree(join(h.home, "not-there"))]).toEqual([false, ["keep.txt"], true]);
    symlinkSync(h.outside, join(h.home, "top-link"));
    expect([removeTree(join(h.home, "top-link")), existsSync(join(h.home, "top-link")), readdirSync(h.outside)]).toEqual([true, false, ["keep.txt"]]);
  });

  test("through mcpOp: the server id checked, the answer the same", async () => {
    const h = host([A, B]);
    expect(await mcpOp({ op: "tidy", serverId: SRV, keep: [B], npm: true, uv: true }, HOST, h.home)).toEqual({ removed: [A], npx: 0, caches: [], all: false, busy: false });
  });

  test("a spawn names its server (the pidfile records it): a neutral folder of another id, or a bad id, refused", () => {
    const base = { argv: ["/usr/bin/true"], env: {}, nonce: N1, serverId: SRV, host: "h0123456789" };
    expect(mcpSpawnParams({ ...base, cwd: { kind: "neutral", id: A }, id: A }).id).toBe(A);
    expect(mcpSpawnParams({ ...base, cwd: { kind: "project", root: "/p" }, id: B }).id).toBe(B);
    expect(() => mcpSpawnParams({ ...base, cwd: { kind: "neutral", id: A }, id: B })).toThrow("invalid id");
    const p = { op: "spawn", ...base, pin: [], termMs: 1000 };
    expect([checkMcpSpawn({ ...p, cwd: { kind: "project", root: "/p" }, id: B }).ok, checkMcpSpawn({ ...p, cwd: { kind: "neutral", id: A }, id: B }).ok, checkMcpSpawn({ ...p, cwd: { kind: "neutral", id: A }, id: "../x" }).ok])
      .toEqual([true, false, false]);
  });
});

describe("the server's side (src/mcp/remote-tidy.ts)", () => {
  const srv = (id: string, hostId: string | undefined, launch: any, transport = "stdio") =>
    ({ id, transport, ...(hostId ? { remote: { hostId, dest: "d" } } : {}), ...(transport === "stdio" ? { stdio: { launch } } : {}) }) as unknown as McpServer;
  const npmL = (pkg: string, version: string) => ({ kind: "npm", package: pkg, version });
  const cmd = { kind: "command", command: "/bin/x", args: [] }, py = { kind: "pypi", package: "p", version: "1" };

  test("tidyParams: the host's stdio servers' ids; npm whole with a command, else its npm servers' <package>@<version>; uv with PyPI or a command", () => {
    const H = "h0000000001", O = "h0000000002";
    const list = [srv(A, H, npmL("@s/a", "1.0.0")), srv(B, H, npmL("b", "2.0.0")), srv(C, O, cmd), srv(D, H, undefined, "http"), srv("me000000000", undefined, cmd)];
    expect(tidyParams(list, H)).toEqual({ keep: [A, B], npm: ["@s/a@1.0.0", "b@2.0.0"], uv: false });
    expect(tidyParams([...list, srv("mf000000000", H, py)], H)).toEqual({ keep: [A, B, "mf000000000"], npm: ["@s/a@1.0.0", "b@2.0.0"], uv: true });
    expect(tidyParams(list, O)).toEqual({ keep: [C], npm: true, uv: true });
    expect(tidyParams(list, "h0000000003")).toEqual({ keep: [], npm: [], uv: false });
    // a run of an older config still up: what it runs may not be the list's — both caches whole
    expect(tidyParams(list, H, { stale: true })).toEqual({ keep: [A, B], npm: true, uv: true });
  });

  test("a marked host is tidied while it is connected only (at once, or at its next connection); busy: tried again; a mark during a run runs it again", async () => {
    let up = false, busy = 0, hold: Promise<void> | undefined, usable = false;
    const calls: string[] = [];
    const done: McpTidyResult = { removed: [], npx: 0, caches: [], all: false, busy: false };
    const t = createRemoteTidy({
      servers: () => [], connected: () => up, log: () => {}, retryMs: 10, usable: () => usable,
      tidy: async (hid) => {
        calls.push(hid);
        if (hold) await hold;
        return { ...done, busy: busy-- > 0 };
      },
    });
    t.mark("h1");
    expect([calls, t.marked()]).toEqual([[], ["h1"]]); // (not connected: nothing, no connection made)
    up = true;
    t.connected("h1");
    await Bun.sleep(5);
    expect([calls, t.marked()]).toEqual([[], ["h1"]]); // (the MCP config not usable: its list may miss servers)
    usable = true;
    t.connected("h1");
    await Bun.sleep(5);
    expect([calls, t.marked()]).toEqual([["h1"], []]);
    busy = 2;
    t.mark("h1");
    for (let i = 0; i < 100 && t.marked().length; i++) await Bun.sleep(5);
    expect([calls.length, t.marked()]).toEqual([4, []]); // busy twice: two more tries
    let release = () => {};
    hold = new Promise<void>((r) => { release = r; });
    t.mark("h1");
    await Bun.sleep(5);
    expect(calls.length).toBe(5);
    t.mark("h1"); // during the run: once more after it
    hold = undefined;
    release();
    for (let i = 0; i < 100 && (t.marked().length || calls.length < 6); i++) await Bun.sleep(5);
    expect([calls.length, t.marked()]).toEqual([6, []]);
    t.mark("h2");
    t.forget("h2");
    expect(t.marked()).toEqual([]);
  });

  test("(Stage 7.7c) hostGoing: the host's servers stopped first, then nothing kept, asked again while busy; nothing with the config not usable", async () => {
    const seen: string[] = [];
    let busy = 1, usable = true;
    const t = createRemoteTidy({
      servers: () => [], connected: () => true, log: () => {}, usable: () => usable,
      stopHost: async (hid) => { seen.push(`stop ${hid}`); },
      tidy: async (hid, p) => { seen.push(`tidy ${hid} ${JSON.stringify(p)}`); return { removed: [], npx: 0, caches: [], all: busy <= 0, busy: busy-- > 0 }; },
    });
    await t.hostGoing("h1");
    const all = `tidy h1 ${JSON.stringify({ keep: [], npm: [], uv: false })}`;
    expect(seen).toEqual(["stop h1", all, all]);
    usable = false;
    seen.length = 0;
    await t.hostGoing("h1");
    expect(seen).toEqual(["stop h1"]);
  });
});
