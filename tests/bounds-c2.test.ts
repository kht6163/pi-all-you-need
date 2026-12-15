// related: whole-tree src/ bin/
// (Stage 10.5c c2, D514; plan A §1.2, §1.5, inventory B9·B10·G4) The bounds the macOS port keeps without /proc:
// - piayn's own ports come from src/bind.ts's listen registry: every TCP listen in src/ and bin/ goes through it (the
//   table below names each one and why), src/mcp/fetch.ts reads no /proc, pi-ai's fixed sign-in callback ports (a
//   library's listen in this process) are refused by number. The server's own port refused for a remote MCP server and
//   an endpoint over HTTP: tests/mcp-remote.test.ts "piayn's own port is never a target", tests/endpoints.test.ts.
// - DevTools ports from ps' argument lines (Linux procps and macOS print the same "args").
// - The refusals compare by pathKey (src/platform/path-key.ts): NFC + lower case on macOS, the string on Linux; macOS
//   is given as the `os` argument so that Linux runs it.
// - A switch of a feature that does not run on this OS reads off, and turning it on is 409 platform_unsupported
//   (English). Since Stage 10.5e c2 (push, the last) no switch is Linux only: the path is pinned with a test table.
// Run:
//   bun test tests/bounds-c2.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import * as bind from "../src/bind.ts";
import { openEarly } from "../src/early-listen.ts";
import * as fetchMod from "../src/mcp/fetch.ts";
import * as ext from "../src/features/extensions.ts";
import * as fsOps from "../src/fs-ops.ts";
import { checkCommentPath } from "../src/change-comments.ts";
import { normalizeGlob } from "../src/workflow-graph.ts";
import { piaynHomeOf } from "../src/projects.ts";
import { pathKey, sameKey, withinKey } from "../src/platform/path-key.ts";
// the six switches' registrations
import "../src/mcp/manager.ts";
import "../src/agy-tool.ts";
import "../src/archify.ts";
import "../src/features/ssh.ts";
import "../src/features/push.ts";
import "../src/features/design.ts";
import "../src/lsp/tool.ts";
import "../src/pr-comment.ts";
import { cleanEnv, tmpHome, TREE_LINT_MS } from "./helpers/env.ts";

cleanEnv();
const ROOT = join(import.meta.dir, "..");
const tmp = tmpHome("piayn-bounds2-");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8");
const files = (dir: string): string[] => readdirSync(join(ROOT, dir)).flatMap((n) => {
  const rel = `${dir}/${n}`;
  return statSync(join(ROOT, rel)).isDirectory() ? files(rel) : /\.(ts|tsx|js)$/.test(n) ? [rel] : [];
});

describe("the listen registry (B9)", () => {
  test("registerListen counts a port until each registration is forgotten; openEarly records the server's port", async () => {
    expect(typeof bind.registerListen).toBe("function");
    const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } });
    const port = l.port;
    l.stop(true);
    const a = bind.registerListen(port), b = bind.registerListen(port);
    expect(fetchMod.ownListenPorts()).toContain(port);
    a(); a();
    expect(bind.listenPorts()).toContain(port);
    b();
    expect(bind.listenPorts()).not.toContain(port);
    for (const bad of [0, -1, 70000, 1.5]) { bind.registerListen(bad)(); expect(bind.listenPorts()).not.toContain(bad); }
    const early = openEarly({ host: "127.0.0.1", port, hosts: new Set(), authMode: "off", root: ROOT });
    try { expect((await fetchMod.serviceTargets()).ports.has(port)).toBe(true); } finally { early.server.stop(true); }
  });

  // Every TCP listen of src/ and bin/: where, and how its port reaches the registry (or why it needs not). A new one
  // fails here until it registers (src/bind.ts registerListen) and is added with its reason.
  const LISTENS: Record<string, { n: number; why: string; check?: (text: string) => boolean }> = {
    "src/early-listen.ts": {
      n: 1, why: "the server's port (Stage 11.9l: opened before the server's modules, the same Bun.serve for its life): registered right after",
      check: (t) => /Bun\.serve\(\{ hostname: o\.host, port: o\.port,[^\n]*\n\s*\} catch \(e\) \{ throw listenError\(e, o\.host, o\.port\); \}\n\s*if \(o\.port\) registerListen\(o\.port\);/.test(t),
    },
    "src/bind.ts": { n: 1, why: "listenError's probe after a failed Bun.serve (Stage 11.9n): binds and lets go at once, the port is never this process's", check: (t) => /Bun\.listen\(\{ hostname: host, port, socket: \{ data\(\) \{\} \} \}\)\.stop\(true\);/.test(t) },
    "src/stub-models.ts": { n: 1, why: "the stub sign-in's callback port", check: (t) => /Bun\.listen\([^\n]*\n\s*const forget = registerListen\(server\.port\)/.test(t) },
    "src/ssh/relay-client.ts": { n: 2, why: "a unix socket (createServer + listen(sock)), no TCP port", check: (t) => t.includes("server!.listen(sock,") },
    "src/webtools/socks.ts": { n: 2, why: "the renderer's proxy, one per rendering on 127.0.0.1:0 (Stage 12.4i)", check: (t) => /server\.listen\(0, "127\.0\.0\.1"[^\n]*\n\s*const port = [^\n]*\n\s*const forget = registerListen\(port\)/.test(t) },
    "src/webtools/canary.ts": { n: 2, why: "the renderer canary's victim and page, for one check (Stage 12.4i)", check: (t) => (t.match(/registerListen\((victim|pageSrv)\.port!\)/g) ?? []).length === 2 },
    "src/mcp/manager.ts": { n: 1, why: "an MCP client's subscription (client.listen), no socket", check: (t) => t.includes("(client as any).listen({ toolsListChanged: true }") },
  };
  test("every listen in src/ and bin/ is in the table and registers", () => {
    const found: Record<string, number> = {};
    for (const f of [...files("src"), ...files("bin")]) {
      const n = (read(f).match(/Bun\.serve\(|Bun\.listen\(|createServer\(|\.listen\(/g) ?? []).length;
      if (n) found[f] = n;
    }
    expect(found).toEqual(Object.fromEntries(Object.entries(LISTENS).map(([f, v]) => [f, v.n])));
    for (const [f, v] of Object.entries(LISTENS)) expect([f, v.check?.(read(f)) ?? true]).toEqual([f, true]);
  }, TREE_LINT_MS);

  test("src/mcp/fetch.ts and src/bind.ts read no /proc", () => {
    for (const f of ["src/mcp/fetch.ts", "src/bind.ts", "src/platform/path-key.ts"]) expect([f, /(?<![\w.])\/proc(?![\w.])/.test(read(f))]).toEqual([f, false]); // (src/platform/proc.ts is a module, not /proc)
  });

  test("pi-ai's fixed sign-in callback ports are refused (a library's listen the registry does not see)", async () => {
    const dir = join(ROOT, "node_modules/@earendil-works/pi-ai/dist/auth/oauth");
    const fixed = new Set<number>();
    for (const n of readdirSync(dir).filter((x) => x.endsWith(".js"))) {
      const t = readFileSync(join(dir, n), "utf8");
      for (const m of t.matchAll(/CALLBACK_PORT\s*=\s*(\d+)|\bport:\s*(\d+)|https?:\/\/(?:localhost|127\.0\.0\.1):(\d+)/g)) {
        const p = Number(m[1] ?? m[2] ?? m[3]);
        if (p) fixed.add(p);
      }
    }
    expect(fixed.size).toBeGreaterThan(0);
    const st = await fetchMod.serviceTargets();
    for (const p of fixed) expect([p, fetchMod.OAUTH_CALLBACK_PORTS.includes(p), st.ports.has(p)]).toEqual([p, true, true]);
  });
});

describe("DevTools from ps (B10)", () => {
  test("ports from argument lines, Linux's and macOS' alike", () => {
    expect(typeof fetchMod.devtoolsPortsIn).toBe("function");
    const lines = [
      "/opt/google/chrome/chrome --headless --remote-debugging-port=9333 --user-data-dir=/tmp/x",
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome --remote-debugging-port 41001 --no-first-run",
      "node app.js --remote-debugging-port=123456", // six digits: not a port
      "bash -c read x --remote-debugging-port=0",
      "vim notes.txt",
    ].join("\n");
    expect(fetchMod.devtoolsPortsIn(lines)).toEqual([9333, 41001]);
  });
  test("devtoolsPorts runs `ps -A -ww -o args=` (without blocking, Stage 10.5l); no ps or a failed one is none", async () => {
    const calls: string[][] = [];
    const runAsync = async (file: string, args: string[]) => { calls.push([file, ...args]); return { status: 0, stdout: "chrome --remote-debugging-port=9444\n" }; };
    expect(await fetchMod.devtoolsPorts({ runAsync, ps: "/bin/ps" })).toEqual([9444]);
    expect(calls).toEqual([["/bin/ps", "-A", "-ww", "-o", "args="]]);
    expect(await fetchMod.devtoolsPorts({ runAsync, ps: null })).toEqual([]);
    expect(await fetchMod.devtoolsPorts({ runAsync: async () => ({ status: 1, stdout: "x --remote-debugging-port=9555" }), ps: "/bin/ps" })).toEqual([]);
    expect(await fetchMod.devtoolsPorts({ runAsync: async () => { throw new Error("no"); }, ps: "/bin/ps" })).toEqual([]);
  });
  test("a running --remote-debugging-port is found through the real ps", async () => {
    const port = 42000 + (process.pid % 1000);
    const p = Bun.spawn(["/bin/bash", "-c", "read", "x", `--remote-debugging-port=${port}`], { stdin: "pipe", stdout: "ignore", stderr: "ignore" });
    try {
      let seen = false;
      for (let i = 0; i < 100 && !seen; i++) { seen = (await fetchMod.devtoolsPorts()).includes(port); if (!seen) await Bun.sleep(20); }
      expect(seen).toBe(true);
    } finally { p.kill(); await p.exited; }
  });
});

describe("pathKey (G4)", () => {
  test("macOS: NFC and lower case; Linux: the string", () => {
    const nfd = "Cafe\u0301/.PIAYN";
    expect(pathKey("darwin", nfd)).toBe("caf\u00e9/.piayn");
    expect(pathKey("linux", nfd)).toBe(nfd);
    expect([sameKey("darwin", "/U/A/.Git", "/U/a/.git"), sameKey("linux", "/U/A/.Git", "/U/a/.git")]).toEqual([true, false]);
    expect([withinKey("darwin", "/H/.PIAYN/data/x", "/H/.piayn/data"), withinKey("darwin", "/H/.piayn/database", "/H/.piayn/data"), withinKey("linux", "/H/.PIAYN/data", "/H/.piayn/data")]).toEqual([true, false, false]);
  });
  test("the refusals: $PIAYN_HOME, .git / .piayn copies, comment paths, write globs", () => {
    const home = join(tmp, "h", ".piayn");
    mkdirSync(join(home, "data"), { recursive: true });
    const upper = join(tmp, "h", ".PIAYN");
    expect([piaynHomeOf(join(upper, "data"), home, "darwin"), piaynHomeOf(upper, home, "darwin"), piaynHomeOf(join(tmp, "H"), home, "darwin")]).toEqual(["inside", "inside", "holds"]);
    expect([piaynHomeOf(join(upper, "data"), home, "linux"), piaynHomeOf(join(home, "data"), home, "linux"), piaynHomeOf(join(tmp, "H"), home, "linux")]).toEqual([undefined, "inside", undefined]);
    expect(typeof fsOps.notCopied).toBe("function");
    expect([".GIT/config", "a/.Git/HEAD", ".Piayn/x", "ok/.piaynx"].map((f) => fsOps.notCopied(f, "darwin"))).toEqual([true, true, true, false]);
    expect([".GIT/config", ".Piayn/x", ".git/config", ".piayn/x"].map((f) => fsOps.notCopied(f, "linux"))).toEqual([false, false, true, true]);
    expect([checkCommentPath("a/.Piayn/x", "darwin") !== undefined, checkCommentPath("a/.Piayn/x", "linux")]).toEqual([true, undefined]);
    expect([normalizeGlob(".PIAYN/**", "darwin"), normalizeGlob(".PIAYN/**", "linux"), normalizeGlob(".piayn/**", "linux")]).toEqual([undefined, ".PIAYN/**", undefined]);
  });
  test("the callers compare their refusals by the key (and their allowing checks by the string)", () => {
    for (const f of ["src/projects.ts", "src/fs-ops.ts", "src/tree.ts", "src/change-comments.ts", "src/workflow-graph.ts", "src/session-folder.ts"]) {
      expect([f, read(f).includes("./platform/path-key.ts")]).toEqual([f, true]);
    }
    // fs-browse's within (the picker's display, the lookups that allow) stays the string comparison
    expect(read("src/fs-browse.ts").includes("path-key")).toBe(false);
  });
});

describe("platform_unsupported (plan A §1.5)", () => {
  test("no switch is Linux only (Stage 10.5h design and archify, 10.5e antigravity and push, 10.5f mcp, 10.5g ssh); LINUX_ONLY is gone", () => {
    expect(ext.extensions.list().filter((s: any) => s.platforms).map((s) => s.id)).toEqual([]);
    expect("LINUX_ONLY" in ext).toBe(false);
    const file = join(tmp, "ext-mac-all.json");
    require("node:fs").writeFileSync(file, JSON.stringify({ version: 1, on: { mcp: true, push: true } }));
    const mac = ext.extensionSettings({ file, os: "darwin" } as any);
    expect(["mcp", "push"].map((id) => mac.isEnabled(id))).toEqual([true, true]);
    expect(["ssh", "design", "antigravity", "mcp"].map((id) => mac.set(id, true).on)).toEqual([true, true, true, true]);
    expect(mac.list().find((v) => v.id === "archify")).toEqual({ id: "archify", on: true, default: true, set: false });
    // (Stage 11.7q from tests/mcp-macos.test.ts 2: mcp was 409 platform_unsupported on darwin)
    expect([ext.extensions.get("mcp"), mac.list().find((v) => v.id === "mcp")]).toEqual([{ id: "mcp", order: 47, default: false }, { id: "mcp", on: true, default: false, set: true }]);
    expect(mac.list().some((v) => "unsupported" in v)).toBe(false);
  });
  test("a switch whose feature does not run on macOS (a test table): off whatever was chosen, 409 platform_unsupported to turn on, English; Linux unchanged", () => {
    const table = ext.extensionTable();
    table.register("only-linux", { order: 1, default: false, platforms: ["linux"] });
    table.register("anywhere", { order: 2, default: true });
    const file = join(tmp, "ext-mac.json");
    require("node:fs").writeFileSync(file, JSON.stringify({ version: 1, on: { "only-linux": true } }));
    const mac = ext.extensionSettings({ file, os: "darwin", table } as any);
    expect(mac.isEnabled("only-linux")).toBe(false);
    expect(mac.list()).toEqual([{ id: "only-linux", on: false, default: false, set: true, unsupported: true }, { id: "anywhere", on: true, default: true, set: false }]);
    let err: any;
    try { mac.set("only-linux", true); } catch (e) { err = e; }
    expect([err?.constructor?.name, err?.status, err?.code]).toEqual(["ExtensionRefused", 409, "platform_unsupported"]);
    expect(err.message).toMatch(/^[\x20-\x7e]+$/);
    expect(err.message).toContain("macOS");
    expect(mac.set("only-linux", false).on).toBe(false); // off and "follow the default" stay allowed
    const linux = ext.extensionSettings({ file: join(tmp, "ext-linux.json"), os: "linux", table } as any);
    expect([linux.set("only-linux", true).on, linux.list().some((v) => "unsupported" in v)]).toEqual([true, false]);
  });
});
