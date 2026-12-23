// Language servers (Stage 3.9p, D176; the wiki's LSP design page): a test server whose shipped servers are the fake
// one (tests/helpers/lsp.ts), a local git project — the lsp tool's reads, the edit check, lsp_rename, one server per
// (project, language) running in the project's folder (on this computer, Stage 6.4a) with the shipped package's own
// path and the project's folders, a
// worktree session's folder added and removed with the session, a second language, rust-analyzer installed by piayn from a loopback release,
// a crash and a person's restart, Settings > LSP's list, the switch, plan mode's rule, applyEdits.
// Run:
//   bun test tests/lsp.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { accessSync, constants, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import ts from "typescript";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { hostGitFor } from "./helpers/git.ts";
import { client, runTools, tool, type Client } from "./helpers/http.ts";
import { lspEnv, lspFixture, rustRelease } from "./helpers/lsp.ts";
import { maskingOn } from "./helpers/masking.ts";
import { ensureBinary, setLspBinDir } from "../src/lsp/binaries.ts";
import { poll } from "./helpers/poll.ts";
import { hostHomeOf, startServer, TEST_PATH, type Srv } from "./helpers/server.ts";
import { hidePaths, LspInstance } from "../src/lsp/manager.ts";
import { lspPackagesDir } from "../src/lsp/bundle.ts";
import { noNodeModulesWatch } from "../src/lsp/servers.ts";
import { applyEdits } from "../src/lsp/tool.ts";
import { registerSecret } from "../src/mask.ts";
import { readOnlyCall } from "../src/plan.ts";
import { hostPath } from "../src/platform/path-env.ts";
import { utf8Locale } from "../src/platform/index.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-lsp-");
let srv: Srv, c: Client, root = "", pid = "", sid = "", packages = "";
let rust: ReturnType<typeof rustRelease>;
// (Stage 5.9p) a value the server knows (PIAYN_STUB_SECRET): the lsp tool's cut lines show no part of it
const SECRET = "lsp.secret.5-9p.0a1b2c3d4e";
const git = (cwd: string, ...a: string[]) => hostGitFor(tmp)(cwd, a);
const servers = async () => (await c.get("/api/lsp")).j.servers as any[];
const state = (dir = root) => JSON.parse(readFileSync(join(dir, ".fake-lsp-state.json"), "utf8"));
// (Stage 11.5a) Whether rust-analyzer finds cargo is the test's to say, not the host's: since Stage 11.1q (D573) the
// commands' PATH starts with the server's, and a CI runner's holds ~/.cargo/bin. This server's PATH is a test server's
// (TEST_PATH, Stage 11.6o) without the folders holding a cargo; a second server has a fake one in front.
const isExe = (f: string) => { try { accessSync(f, constants.X_OK); return statSync(f).isFile(); } catch { return false; } };
const NO_CARGO_PATH = TEST_PATH.split(":").filter((d) => !isExe(join(d, "cargo"))).join(":");
/** The PATH a server started with `server` gives its commands (src/host-shell.ts HOST_PATH: hostPath as it reads it). */
function commandsPath(server: string): string {
  const was = process.env.PATH;
  process.env.PATH = server;
  try { return hostPath(); } finally { process.env.PATH = was; }
}
// a cargo in the system's own folders (a distro's rust) is one no server PATH hides: there the crates are cargo's
const systemCargo = commandsPath(NO_CARGO_PATH).split(":").some((d) => isExe(join(d, "cargo")));

beforeAll(async () => {
  root = join(tmp, "proj");
  mkdirSync(join(root, "src"), { recursive: true });
  writeFileSync(join(root, "src", "a.ts"), "export function foo(x: number) {\n  return x + 1;\n}\n");
  writeFileSync(join(root, "src", "b.ts"), "import { foo } from \"./a\";\nconst y = foo(1);\nconsole.log(foo(y));\n");
  writeFileSync(join(root, ".gitignore"), ".fake-lsp-state.json\n");
  git(root, "init", "-q"); git(root, "add", "-A"); git(root, "commit", "-q", "-m", "first");
  root = realpathSync(root);
  rust = rustRelease(tmp);
  // code mode off: the stub model calls lsp / lsp_rename directly (with code mode on, the default, too since Stage 12.3q,
  // D630; for scripts only from Stage 4.1j, D198)
  packages = lspFixture(tmp);
  srv = await startServer({ home: join(tmp, "home"), env: { ...lspEnv(packages), ...rust.env, PIAYN_STUB_SECRET: SECRET, PATH: NO_CARGO_PATH }, args: ["--code-mode", "off"] });
  c = client(srv.base);
  pid = (await c.post("/api/projects", { path: root })).j.id;
  sid = String((await c.post("/api/sessions", { projectId: pid })).j.id);
}, 30_000);
afterAll(async () => { await srv?.stop(); rust?.close(); });

describe("language servers", () => {
  test("the lsp tool: definition, references, hover, symbols, workspace symbols, diagnostics; the server in the project's folder", async () => {
    expect((await tool(c, sid, "lsp", { action: "symbols", path: "src/a.ts" })).output).toBe("function foo  (line 1)");
    const def = await tool(c, sid, "lsp", { action: "definition", path: "src/b.ts", line: 2, symbol: "foo" });
    expect([def.status, def.output]).toEqual(["done", "src/a.ts:1:17  export function foo(x: number) {"]);
    const refs = await tool(c, sid, "lsp", { action: "references", path: "src/b.ts", line: 2, symbol: "foo" });
    expect(refs.output.split("\n")).toEqual(expect.arrayContaining(["src/b.ts:1:10  import { foo } from \"./a\";", "src/b.ts:2:11  const y = foo(1);", "src/b.ts:3:13  console.log(foo(y));"]));
    expect((await tool(c, sid, "lsp", { action: "hover", path: "src/b.ts", line: 3, symbol: "foo" })).output).toBe("fake hover: foo");
    expect((await tool(c, sid, "lsp", { action: "workspace_symbols", path: "src/a.ts", query: "fo" })).output).toBe("function foo  src/a.ts:1:17  export function foo(x: number) {");
    expect((await tool(c, sid, "lsp", { action: "diagnostics", path: "src/a.ts" })).output).toBe("No problems reported in src/a.ts.");
    // a symbol not on the line, a file no server takes, a path outside the project
    expect((await tool(c, sid, "lsp", { action: "hover", path: "src/b.ts", line: 1, symbol: "bar" })).output).toContain('"bar" is not on line 1');
    expect((await tool(c, sid, "lsp", { action: "symbols", path: ".gitignore" })).output).toContain("no language server for .gitignore");
    expect((await tool(c, sid, "lsp", { action: "symbols", path: "/etc/hostname" })).output).toContain("Not a file of the project");
    // one server for the project's TypeScript, on this computer (Stage 6.4a): the shipped package's own path, the
    // commands' HOME, the root
    const s = state();
    expect([s.argv[0], s.env.HOME, s.env.LANG, s.cwd, s.init.rootUri, s.init.options.tsserver.path, s.folders])
      .toEqual([join(packages, "typescript-language-server", "lib", "cli.mjs"), hostHomeOf(join(tmp, "home")), utf8Locale(), root, `file://${root}`, join(packages, "typescript", "lib"), [`file://${root}`]]);
    // (Stage 12.6f, D655) no watch of a node_modules folder: tsserver's configure, once initialized, before any document
    const up = (d: string): string[] => d === "/" ? [] : [`${dirname(d) === "/" ? "" : dirname(d)}/node_modules`, ...up(dirname(d))];
    const dirs = [`${root}/**/node_modules`, ...up(root)];
    expect(s.commands).toEqual([{ command: "typescript.tsserverRequest", arguments: ["configure", { watchOptions: { excludeDirectories: dirs, excludeFiles: dirs.map((d) => `${d}/**`) } }] }]);
    expect(noNodeModulesWatch("/a/b")).toEqual({ excludeDirectories: ["/a/b/**/node_modules", "/a/node_modules", "/node_modules"], excludeFiles: ["/a/b/**/node_modules/**", "/a/node_modules/**", "/node_modules/**"] });
    // as tsserver reads them (typescript's own matcher, as its watch factory does): node_modules in and above the project
    // only, the project's other folders and a node_modules beside it watched
    const w = noNodeModulesWatch("/a/b"), out = (p: string, files: boolean) => (ts as any).matchesExclude(p, files ? w.excludeFiles : w.excludeDirectories, true, "/a/b");
    expect(["/a/b/node_modules", "/a/b/.x/y/node_modules", "/a/node_modules", "/node_modules", "/a/b/src", "/a/c/node_modules", "/a/b/node_modulesx"].map((p) => out(p, false))).toEqual([true, true, true, true, false, false, false]);
    expect(["/a/b/node_modules/x/package.json", "/a/node_modules/@types/n/index.d.ts", "/a/b/src/a.ts", "/a/c/node_modules/x.d.ts"].map((p) => out(p, true))).toEqual([true, true, false, false]);
    const list = await servers();
    expect(list).toEqual([expect.objectContaining({ key: `${pid}:typescript`, projectId: pid, serverId: "typescript", server: "typescript-language-server", version: "fake-lsp 1.0", state: "running", folders: [root], openDocs: 2, typescript: "shipped", restarts: 0 })]);
    expect(list[0].memoryMB).toBeGreaterThan(0);
  }, 60_000);

  test("(Stage 5.9p) a source line and a diagnostic cut for the model are masked whole first: a known value across the cut shows no part", async () => {
    await maskingOn(srv);
    // (written here, not by the tool: a tool call holding a known value is refused) the value across the line's cut at
    // 200 and the diagnostic's at 400; cut first, afterTool's masking could not see it (its first characters showed)
    writeFileSync(join(root, "src", "k.ts"), `// ${"x".repeat(185)} ${SECRET} tail\n// ${"y".repeat(380)} ${SECRET} ERROR\n`);
    const parts = (o: string) => Array.from({ length: SECRET.length - 5 }, (_, i) => SECRET.slice(i, i + 6)).filter((p) => o.includes(p));
    const line = (await tool(c, sid, "lsp", { action: "hover", path: "src/k.ts", line: 1, symbol: "zzz" })).output;
    expect([line.startsWith(`"zzz" is not on line 1: // ${"x".repeat(185)} `), parts(line)]).toEqual([true, []]);
    const diags = (await tool(c, sid, "lsp", { action: "diagnostics", path: "src/k.ts" })).output;
    expect([diags.includes(`fake error: // ${"y".repeat(380)} `), parts(diags)]).toEqual([true, []]);
    rmSync(join(root, "src", "k.ts"));
  }, 30_000);

  test("an edit that adds an error gets it appended; one that adds none gets nothing; diagnostics then list it", async () => {
    const e = await tool(c, sid, "edit", { path: "src/a.ts", edits: [{ oldText: "  return x + 1;", newText: "  return x + 1; // ERROR here" }] });
    expect(e.status).toBe("done");
    expect(e.output).toContain("typescript-language-server: 1 new error after this change:\n  src/a.ts:2:20 error: fake error: return x + 1; // ERROR here [fake E1]");
    const e2 = await tool(c, sid, "edit", { path: "src/a.ts", edits: [{ oldText: "export function", newText: "// note\nexport function" }] });
    expect(e2.output).not.toContain("typescript-language-server");
    expect((await tool(c, sid, "lsp", { action: "diagnostics", path: "src/a.ts" })).output).toBe("src/a.ts:3:20 error: fake error: return x + 1; // ERROR here [fake E1]");
    // a change by bash is seen at the next use (the file is read again)
    // (Stage 10.6g: perl -pi, not GNU sed -i, which BSD sed reads as taking a suffix)
    expect((await runTools(c, sid, "STUB_BASH:perl -pi -e 's/ERROR/fixed/' src/a.ts"))[0].status).toBe("done");
    expect((await tool(c, sid, "lsp", { action: "diagnostics", path: "src/a.ts" })).output).toBe("No problems reported in src/a.ts.");
  }, 60_000);

  test("lsp_rename changes every reference in the project's files", async () => {
    const r = await tool(c, sid, "lsp_rename", { path: "src/b.ts", line: 2, symbol: "foo", newName: "bar" });
    expect([r.status, r.output]).toEqual(["done", expect.stringMatching(/^Renamed foo to bar: 4 changes in 2 files:\n- src\/(a|b)\.ts \(\d\)\n- src\/(a|b)\.ts \(\d\)$/)]);
    expect(readFileSync(join(root, "src", "b.ts"), "utf8")).toBe("import { bar } from \"./a\";\nconst y = bar(1);\nconsole.log(bar(y));\n");
    expect(readFileSync(join(root, "src", "a.ts"), "utf8")).toContain("export function bar(x: number)");
    expect((await tool(c, sid, "lsp_rename", { path: "src/b.ts", line: 2, symbol: "bar", newName: "" })).status).toBe("error");
  }, 60_000);

  test("(Stage 12.6f, D655) a lockfile changed or node_modules made since the server started: the next use starts it again; nothing changed: the same server", async () => {
    const sym = () => tool(c, sid, "lsp", { action: "symbols", path: "src/a.ts" });
    expect((await sym()).status).toBe("done");
    const ts0 = async () => (await servers()).find((s) => s.serverId === "typescript");
    const pid0 = state().pid, r0 = (await ts0()).restarts;
    expect((await sym()).status).toBe("done");
    expect([state().pid, (await ts0()).restarts]).toEqual([pid0, r0]);
    writeFileSync(join(root, "bun.lock"), "{}\n");
    expect((await sym()).output).toMatch(/^function (foo|bar)  \(line \d\)$/); // (renamed and edited above)
    const pid1 = state().pid;
    expect([pid1 !== pid0, (await ts0()).restarts, (await ts0()).state]).toEqual([true, r0 + 1, "running"]);
    expect(state().commands).toHaveLength(1); // (configured again)
    mkdirSync(join(root, "node_modules"));
    expect((await sym()).status).toBe("done");
    expect([state().pid !== pid1, (await ts0()).restarts]).toEqual([true, r0 + 2]);
    rmSync(join(root, "node_modules"), { recursive: true }); rmSync(join(root, "bun.lock"));
    expect((await sym()).status).toBe("done"); // (both gone: a restart too)
    // (Stage 12.6j) a package below the folder (a monorepo's web/): found when a document of it is first opened, its
    // lockfile and node_modules then seen at any use; a use with nothing changed keeps the server
    const add = (rel: string, text: string) => { mkdirSync(dirname(join(root, rel)), { recursive: true }); writeFileSync(join(root, rel), text); };
    const symOf = async (rel: string) => (await tool(c, sid, "lsp", { action: "symbols", path: rel })).status;
    add("web/package.json", "{}\n"); add("web/src/ui/w.ts", "export const w = 1;\n");
    expect(await symOf("web/src/ui/w.ts")).toBe("done");
    const pid2 = state().pid, r2 = (await ts0()).restarts;
    expect([await symOf("web/src/ui/w.ts"), await symOf("src/a.ts"), state().pid, (await ts0()).restarts]).toEqual(["done", "done", pid2, r2]);
    add("web/package-lock.json", "{}\n");
    expect(await symOf("src/a.ts")).toBe("done"); // (another document's use sees it)
    const pid3 = state().pid;
    expect([pid3 !== pid2, (await ts0()).restarts]).toEqual([true, r2 + 1]);
    mkdirSync(join(root, "web", "node_modules"));
    expect(await symOf("src/a.ts")).toBe("done");
    const pid4 = state().pid;
    expect([pid4 !== pid3, (await ts0()).restarts]).toEqual([true, r2 + 2]);
    writeFileSync(join(root, "web", "package-lock.json"), "{\"lockfileVersion\": 3}\n"); // (rewritten in place)
    expect(await symOf("src/a.ts")).toBe("done");
    expect([state().pid !== pid4, (await ts0()).restarts]).toEqual([true, r2 + 3]);
    // a package made after a document of its folder was opened (a new subproject): the next document opened there finds it
    add("api/src/d.ts", "export const d = 1;\n");
    expect(await symOf("api/src/d.ts")).toBe("done");
    add("api/package.json", "{}\n"); add("api/src/e.ts", "export const e = 1;\n");
    expect(await symOf("api/src/e.ts")).toBe("done");
    const pid5 = state().pid, r5 = (await ts0()).restarts;
    mkdirSync(join(root, "api", "node_modules"));
    expect(await symOf("src/a.ts")).toBe("done");
    expect([state().pid !== pid5, (await ts0()).restarts]).toEqual([true, r5 + 1]);
    // a package found inside node_modules is none of these (a document of a package installed there)
    add("api/node_modules/dep/package.json", "{}\n"); add("api/node_modules/dep/index.d.ts", "export const z = 1;\n");
    expect(await symOf("api/node_modules/dep/index.d.ts")).toBe("done");
    const pid6 = state().pid;
    writeFileSync(join(root, "api", "node_modules", "dep", "bun.lock"), "{}\n");
    expect([await symOf("src/a.ts"), state().pid]).toEqual(["done", pid6]);
    for (const d of ["web", "api"]) rmSync(join(root, d), { recursive: true });
  }, 60_000);

  test("a worktree session: its folder joins the same server and leaves it when the session is deleted", async () => {
    const w = await c.post("/api/sessions", { projectId: pid, worktree: true });
    expect(w.status).toBe(201);
    const wid = String(w.j.id), wpath = join(root, ".piayn", "worktrees", wid);
    const d = await tool(c, wid, "lsp", { action: "symbols", path: "src/a.ts" });
    expect([d.status, d.output]).toEqual(["done", expect.stringMatching(/^function (foo|bar)  \(line \d\)$/)]); // (made from the root's files as they are)
    expect((await servers()).filter((s) => s.serverId === "typescript").map((s) => s.folders)).toEqual([[root, wpath]]);
    await poll("the server's folders", () => state().folders.includes(`file://${wpath}`), { ms: 5000 });
    expect((await c.post(`/api/sessions/${wid}/delete`, {})).status).toBe(200);
    await poll("the folder gone", async () => (await servers()).find((s) => s.serverId === "typescript").folders.length === 1, { ms: 5000 });
    await poll("the server's folders", () => !state().folders.includes(`file://${wpath}`), { ms: 5000 });
  }, 60_000);

  test("another language is another server; rust-analyzer installed by piayn (downloaded once, checked, run from its folder); a crash, then a person's restart", async () => {
    writeFileSync(join(root, "m.py"), "def greet(n):\n    return n\nWARN = 1\n");
    expect((await tool(c, sid, "lsp", { action: "diagnostics", path: "m.py" })).output).toBe("m.py:3:1 warning: fake warning: WARN = 1 [fake W1]");
    writeFileSync(join(root, "Cargo.toml"), '[package]\nname = "demo-app"\nedition = "2021"\n');
    writeFileSync(join(root, "src", "main.rs"), "fn main() {}\n");
    writeFileSync(join(root, "x.rs"), "fn main() {}\n");
    const rs = await tool(c, sid, "lsp", { action: "symbols", path: "x.rs" });
    expect([rs.status, rs.output]).toEqual(["done", "function main  (line 1)"]);
    const target = `${process.platform === "darwin" ? "darwin" : "linux"}-${process.arch === "arm64" ? "arm64" : "x64"}`;
    expect(state().argv[0]).toBe(join(tmp, "home", "data", "lsp", "bin", "rust-analyzer-test-1", target, "rust-analyzer"));
    // no cargo on the commands' PATH: piayn described the crate itself (src/lsp/rust-project.ts)
    expect(state().init.options?.linkedProjects).toEqual(systemCargo ? undefined : [{ crates: [expect.objectContaining({ display_name: "demo-app", root_module: join(root, "src", "main.rs"), edition: "2021" })] }]);
    expect(existsSync(join(tmp, "home", "data", "lsp", "bin", "rust-analyzer-test-1", target, ".ok"))).toBe(true);
    expect((await tool(c, sid, "lsp", { action: "diagnostics", path: "x.rs" })).status).toBe("done");
    expect(rust.hits()).toBe(1);
    const byId = Object.fromEntries((await servers()).map((s) => [s.serverId, s]));
    expect([byId.python?.state, byId.python?.server, byId.rust?.state]).toEqual(["running", "basedpyright", "running"]);
    // a crash: the next use is refused while it backs off; Restart starts it at once
    writeFileSync(join(root, "boom.py"), "CRASH_NOW\n");
    expect((await tool(c, sid, "lsp", { action: "symbols", path: "boom.py" })).status).toBe("error");
    const py = await poll("the crash", async () => (await servers()).find((s) => s.serverId === "python" && s.state === "failed"), { ms: 5000 });
    expect(py).toMatchObject({ restarts: 1, lastError: "exited with code 3", error: { code: "lsp_exited", params: { code: 3 } } }); // (Stage 11.8a: the page's text)
    expect((await tool(c, sid, "lsp", { action: "symbols", path: "m.py" })).output).toContain("starts again in");
    expect((await c.post("/api/lsp", { action: "restart", key: py.key })).status).toBe(200);
    await poll("the restart", async () => (await servers()).find((s) => s.serverId === "python")?.state === "running", { ms: 10_000 });
    expect((await tool(c, sid, "lsp", { action: "symbols", path: "m.py" })).output).toBe("function greet  (line 1)");
    expect((await c.post("/api/lsp", { action: "stop", key: py.key })).j.server.state).toBe("stopped");
    expect((await c.post("/api/lsp", { action: "nope", key: py.key })).status).toBe(400);
    expect((await c.post("/api/lsp", { action: "stop", key: "nope" })).status).toBe(404);
  }, 60_000);

  test("(Stage 11.5a) a cargo on the server's PATH: rust-analyzer reads the workspace itself, piayn describes no crate", async () => {
    const bin = join(tmp, "cargo-bin"), proj = join(tmp, "proj-cargo");
    mkdirSync(bin);
    writeFileSync(join(bin, "cargo"), "#!/bin/sh\nexit 0\n", { mode: 0o755 });
    mkdirSync(join(proj, "src"), { recursive: true });
    writeFileSync(join(proj, "Cargo.toml"), '[package]\nname = "demo-app"\nedition = "2021"\n');
    writeFileSync(join(proj, "src", "main.rs"), "fn main() {}\n");
    const s2 = await startServer({ home: join(tmp, "home-cargo"), env: { ...lspEnv(packages), ...rust.env, PATH: `${bin}:${NO_CARGO_PATH}` }, args: ["--code-mode", "off"] });
    try {
      const c2 = client(s2.base);
      const p2 = (await c2.post("/api/projects", { path: proj })).j.id;
      const s2id = String((await c2.post("/api/sessions", { projectId: p2 })).j.id);
      expect((await tool(c2, s2id, "lsp", { action: "symbols", path: "src/main.rs" })).output).toBe("function main  (line 1)");
      const st = state(realpathSync(proj));
      expect([st.argv[0].endsWith("/rust-analyzer"), st.init.options?.linkedProjects]).toEqual([true, undefined]);
    } finally { await s2.stop(); }
  }, 60_000);

  test("the switch: off stops every server (the tools leave); on again, the next use starts it", async () => {
    expect((await c.post("/api/extensions", { id: "lsp", on: false })).status).toBe(200);
    await poll("every server stopped", async () => (await servers()).every((s) => s.state !== "running"), { ms: 10_000 });
    expect((await c.get("/api/lsp")).j.enabled).toBe(false);
    expect((await tool(c, sid, "edit", { path: "src/a.ts", edits: [{ oldText: "// note", newText: "// ERROR note" }] })).output).not.toContain("typescript-language-server");
    expect((await c.post("/api/extensions", { id: "lsp", on: true })).status).toBe(200);
    expect((await tool(c, sid, "lsp", { action: "diagnostics", path: "src/a.ts" })).output).toContain("fake error: // ERROR note");
  }, 60_000);

  test("a download whose sha256 differs is refused and leaves nothing installed", async () => {
    const bad = rustRelease(tmp, { badHash: true });
    const dir = join(tmp, "bins-bad");
    const was = process.env.PIAYN_LSP_BIN_MANIFEST;
    try {
      process.env.PIAYN_LSP_BIN_MANIFEST = bad.env.PIAYN_LSP_BIN_MANIFEST;
      setLspBinDir(dir);
      await expect(ensureBinary("rust-analyzer", "linux-x64")).rejects.toThrow("sha256 does not match");
      expect(existsSync(join(dir, "rust-analyzer-test-1", "linux-x64", "rust-analyzer"))).toBe(false);
    } finally { if (was === undefined) delete process.env.PIAYN_LSP_BIN_MANIFEST; else process.env.PIAYN_LSP_BIN_MANIFEST = was; bad.close(); }
  });

  test("plan mode allows lsp, not lsp_rename; applyEdits", () => {
    expect([readOnlyCall("lsp", { action: "references" }), readOnlyCall("lsp_rename", {})]).toEqual([true, false]);
    const t = "ab\r\ncd\nef";
    expect(applyEdits(t, [{ range: { start: { line: 1, character: 0 }, end: { line: 1, character: 1 } }, newText: "X" }, { range: { start: { line: 0, character: 2 }, end: { line: 0, character: 2 } }, newText: "!" }])).toBe("ab!\r\nXd\nef");
    expect(applyEdits(t, [{ range: { start: { line: 0, character: 0 }, end: { line: 0, character: 2 } }, newText: "" }, { range: { start: { line: 0, character: 1 }, end: { line: 0, character: 2 } }, newText: "" }])).toBeUndefined();
    expect(applyEdits(t, [{ range: { start: { line: 9, character: 0 }, end: { line: 9, character: 0 } }, newText: "" }])).toBeUndefined();
  });
});

// Stage 5.6q (D297): what a server wrote to stderr is kept as its last 8192 characters (a ring) and shown masked: its
// last 2000 in Settings > LSP, its last line in the last error (which a failing lsp call gives the model). The old code
// cut the raw text first, so the end of a known secret across the 2000-character cut showed, and the ring's own cut
// start showed the rest of a key whose start (the pattern's prefix) it dropped; a start failure's message, cut to 300
// raw, showed a secret's start. In process: a fake backend and process (no project runner).
describe("(Stage 5.6q) a server's stderr and last error: masked whole before any cut, the ring's cut start marked", () => {
  const S = `lsp.stderr.${TAG}.secret.zz`; // (dots: no base64url run, no pattern: only the exact value masks it)
  registerSecret(S, "lsp test secret");
  const enc = new TextEncoder();
  const def: any = { id: "fake", name: "fake-ls", exts: {}, bundled: false, start: () => ({ argv: ["fake-ls"], init: {} }) };
  /** An instance whose process writes `err` to stderr and exits with 1 once that is read; or whose spawn throws `fails`. */
  const run = async (err: string, fails?: Error) => {
    let exit!: (c: number | null) => void, out!: ReadableStreamDefaultController<Uint8Array>;
    const exited = new Promise<number | null>((r) => { exit = r; });
    const proc = {
      pid: 1, write() {}, end() {}, kill() { exit(null); },
      stdout: new ReadableStream<Uint8Array>({ start(c) { out = c; } }),
      stderr: new ReadableStream<Uint8Array>({ start(c) { c.enqueue(enc.encode(err)); c.close(); } }),
      exited: exited.finally(() => { try { out.close(); } catch {} }),
    };
    const backend: any = { kind: "local", spawn: async () => { if (fails) throw fails; return proc; }, pathKind: async () => "missing" };
    const i = new LspInstance("k", { id: "p1", path: tmp }, backend, def, () => {});
    const done = i.ready().then(() => undefined, (e: Error) => e);
    if (!fails) { await poll("the stderr read", () => i.stderrTail.length >= Math.min(err.length, 8192)); exit(1); }
    return { error: await done, st: i.status() };
  };

  test("the last 2000 characters: a known secret across the cut shows no part (cutting first showed its end)", async () => {
    maskingOn();
    const err = `boot\n${"w ".repeat(400)}${S}${" end".repeat(498)}\n`;
    expect(err.slice(-2000)).toStartWith(S.slice(-7)); // (the old cut)
    const { st } = await run(err);
    expect(st.stderr).toBe(`${" end".repeat(498)}\n`); // ([REDACTED] at the cut left out whole)
    expect(st.stderr).not.toContain(S.slice(-7));
    // its end may be a line still being written: a known secret's start there is not shown (it was)
    expect((await run(`boot ok\nwaiting for ${S.slice(0, 15)}`)).st.stderr).toBe("boot ok\nwaiting for [CUT-REDACTED]");
  });

  test("the ring's cut start inside a long key: its rest is [CUT-REDACTED] in the last error (and in Settings > LSP)", async () => {
    maskingOn();
    const key = `sk-proj-${"kLm9Qx2Vb7Np4Rt8Yw3Za6".repeat(6)}`; // (its pattern needs the "sk-" the ring drops)
    const pre = "x ".repeat(300), ringStart = pre.length + 18;
    const head = `${pre}${key} failed: `;
    const err = `${head}${"z".repeat(ringStart + 8192 - head.length)}`; // one line: the last line is the whole ring
    const { st, error } = await run(err);
    expect(st.lastError!.startsWith("exited with code 1: [CUT-REDACTED] failed: zzz")).toBe(true);
    for (const shown of [st.lastError!, String((error as Error)?.message), st.stderr!]) expect(shown).not.toContain(key.slice(18, 40));
  });

  test("the last error's last line is cut from the ring masked whole (a credential on the line after its scheme showed)", async () => {
    maskingOn();
    const cred = `Zz9${"q".repeat(30)}Kk7`;
    const { st, error } = await run(`error: request failed, header Authorization: Bearer\n${cred}\n`);
    expect(st.lastError).toBe("exited with code 1: error: request failed, header Authorization: Bearer [REDACTED]");
    expect(String((error as Error)?.message)).not.toContain(cred);
  });

  // (Stage 6.4i, D351) the server's own folders a local server runs from are named, not shown (the model reads lastError)
  test("a failure naming piayn's packages or binaries folder: named, not shown, also when the path runs past the cut", async () => {
    const pkgs = lspPackagesDir()!, bins = join(tmp, "data-lsp-bin");
    setLspBinDir(bins, () => {});
    expect(hidePaths(`spawn ${pkgs}/typescript-language-server/lib/cli.mjs ENOENT; ${bins}/rust-analyzer-1/x`)).toBe("spawn <piayn's language server packages>/typescript-language-server/lib/cli.mjs ENOENT; <piayn's language server binaries>/rust-analyzer-1/x");
    const { st, error } = await run("", new Error(`${"p".repeat(290)} ${pkgs}/basedpyright/langserver.index.js`));
    for (const shown of [st.lastError!, String((error as Error)?.message)]) expect([shown.includes(pkgs), shown.includes(pkgs.slice(0, 8))]).toEqual([false, false]);
  });

  test("a start that fails: its message masked before its 300-character cut (it showed a known secret's start)", async () => {
    maskingOn();
    const { st, error } = await run("", new Error(`bwrap: ${"q".repeat(285)} ${S} rest`));
    expect([st.state, st.lastError, st.error]).toEqual(["failed", `could not start: bwrap: ${"q".repeat(285)} `, { code: "lsp_start_failed", params: { detail: `bwrap: ${"q".repeat(285)} ` } }]);
    expect(String((error as Error)?.message)).not.toContain(S.slice(0, 6)); // (the lsp tool's answer to the model)
  });
});

// Stage 6.6i (D357): a server that crashed (exit 3, a line on stderr) refuses the next write (EPIPE) before this process
// sees its exit; the write's failure killed it (a null exit) and became its last error, "protocol error: write failed:
// EPIPE: broken pipe, write", instead of its exit code and stderr (tests/lsp.test.ts "a crash, then a person's restart"
// met it under load: wave 6.2's one, here 2 of 12 runs of the file with two busy loops on its core). In process: a fake
// process whose writes throw EPIPE once it "died", its exit given only when the test says.
describe("(Stage 6.6i) a write that meets a server's crash before its exit is seen", () => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const def: any = { id: "fake", name: "fake-ls", exts: {}, bundled: false, start: () => ({ argv: ["fake-ls"], init: {} }) };
  /** A running instance over a fake process that answers initialize; `die(err)` makes it refuse writes and write `err`. */
  const running = async () => {
    let exit!: (c: number | null) => void, out!: ReadableStreamDefaultController<Uint8Array>, errOut!: ReadableStreamDefaultController<Uint8Array>;
    let dead = false, kills = 0;
    const exited = new Promise<number | null>((r) => { exit = r; });
    const proc = {
      pid: 1, end() {}, kill() { kills++; exit(null); },
      write(b: Uint8Array) {
        if (dead) throw Object.assign(new Error("EPIPE: broken pipe, write"), { code: "EPIPE" }); // (Bun's FileSink, measured)
        const msg = JSON.parse(dec.decode(b).split("\r\n\r\n")[1]!);
        if (msg.method !== "initialize") return;
        const body = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { capabilities: {}, serverInfo: { name: "fake-ls" } } });
        out.enqueue(enc.encode(`Content-Length: ${enc.encode(body).length}\r\n\r\n${body}`));
      },
      stdout: new ReadableStream<Uint8Array>({ start(c) { out = c; } }),
      stderr: new ReadableStream<Uint8Array>({ start(c) { errOut = c; } }),
      exited: exited.finally(() => { try { out.close(); } catch {} try { errOut.close(); } catch {} }),
    };
    const backend: any = { kind: "local", spawn: async () => proc, pathKind: async () => "missing" };
    const i = new LspInstance("k", { id: "p1", path: tmp }, backend, def, () => {});
    await i.ready();
    expect(i.status().state).toBe("running");
    const die = async (err: string) => { dead = true; errOut.enqueue(enc.encode(err)); await poll("the stderr read", () => i.stderrTail.includes(err.trim())); };
    return { i, exit, die, kills: () => kills };
  };

  test("a crash met by a request's write: the last error is its exit code and stderr (it was the write's EPIPE, the server killed)", async () => {
    const { i, exit, die, kills } = await running();
    await die("panic: the fake server crashed\n");
    const asked = await i.request("textDocument/documentSymbol", { textDocument: { uri: "file:///x.py" } }).then(() => "answered", (e: Error) => e.message);
    expect(asked).toBe("write failed: EPIPE: broken pipe, write"); // (the call's own answer: its write failed)
    exit(3); // (its exit, seen now)
    const st = await poll("the crash recorded", () => (i.status().state === "failed" ? i.status() : undefined));
    expect([st.lastError, st.error, st.restarts, kills()]).toEqual(["exited with code 3: panic: the fake server crashed", { code: "lsp_exited", params: { code: 3, detail: "panic: the fake server crashed" } }, 1, 0]);
  });

  test("a server that stops reading but lives on: killed after WRITE_GRACE_MS, the write's failure its last error", async () => {
    const { WRITE_GRACE_MS } = await import("../src/lsp/manager.ts");
    const { i, die, kills } = await running();
    await die("still here\n");
    const at = performance.now();
    await i.request("textDocument/hover", {}).catch(() => undefined);
    expect([i.status().state, kills()]).toEqual(["running", 0]); // (not at once: an exit may still come)
    const st = await poll("the kill", () => (i.status().state === "failed" ? i.status() : undefined), { ms: WRITE_GRACE_MS + 5000 });
    expect([st.lastError, st.error, kills(), performance.now() - at >= WRITE_GRACE_MS - 5]).toEqual(["protocol error: write failed: EPIPE: broken pipe, write", { code: "lsp_protocol", params: { detail: "write failed: EPIPE: broken pipe, write" } }, 1, true]);
  }, 10_000);
});

// Stage 12.6k (D655): a use (the lsp tool: a sync, then its requests) looked at its lockfiles twice, each one a fileInfo
// a path, which an SSH host's helper (at most two, one kept idle) answered one at a time — hover 135–150 ms became
// 415–530 ms there. Now one look a use, its paths in one fileInfos call (src/fs-ops.ts), a document's package folders in
// the same call. In process: the local file helper's operations (createFsOps) counted, a fake server that answers.
describe("(Stage 12.6k) a use's lockfile look: once, in one helper call", () => {
  const enc = new TextEncoder(), dec = new TextDecoder();
  const def: any = { id: "fake", name: "fake-ls", exts: {}, bundled: false, restartOn: ["bun.lock", "package-lock.json", "node_modules"], start: () => ({ argv: ["fake-ls"], init: {} }) };
  const proc = () => {
    let exit!: (c: number | null) => void, out!: ReadableStreamDefaultController<Uint8Array>;
    const exited = new Promise<number | null>((r) => { exit = r; });
    return {
      pid: 1, end() {}, kill() { exit(null); },
      write(b: Uint8Array) { // every request answered (initialize with capabilities, the rest null)
        const msg = JSON.parse(dec.decode(b).split("\r\n\r\n")[1]!);
        if (msg.method === "exit") { exit(0); return; }
        if (msg.id === undefined || !msg.method) return;
        const body = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: msg.method === "initialize" ? { capabilities: {} } : null });
        out.enqueue(enc.encode(`Content-Length: ${enc.encode(body).length}\r\n\r\n${body}`));
      },
      stdout: new ReadableStream<Uint8Array>({ start(c) { out = c; } }),
      stderr: new ReadableStream<Uint8Array>({ start(c) { c.close(); } }),
      exited: exited.finally(() => { try { out.close(); } catch {} }),
    };
  };

  test.each([["a helper with fileInfos", true], ["a helper without it (one fileInfo a path)", false]])("%s: a use's calls; a lockfile made below the folder restarts it at the next use", async (_, batch) => {
    const { createFsOps } = await import("../src/fs-ops.ts");
    const { NodeExecutionEnv } = await import("@earendil-works/pi-durable/env/node");
    const dir = join(tmp, `look-${batch}`);
    for (const f of ["web/package.json", "web/src/x.ts", "web/src/y.ts", "src/a.ts"]) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), "{}\n"); }
    const ops = createFsOps(new NodeExecutionEnv({ cwd: dir }));
    const calls: string[] = [];
    const fs = { call: async (m: string, a: any[]) => { calls.push(m); return !batch && m === "fileInfos" ? { ok: false, error: { code: "not_supported", message: "unsupported" } } : ops.call(m, a); } };
    const backend: any = { kind: "local", fs, spawn: async () => proc(), pathKind: async () => "missing" };
    const i = new LspInstance("k", { id: "p1", path: dir }, backend, def, () => {});
    const use = async (rel: string) => {
      calls.length = 0;
      const doc = await i.sync(join(dir, rel), "typescript");
      await i.request("textDocument/hover", { textDocument: { uri: doc.uri }, position: { line: 0, character: 0 } }, undefined, undefined, { looked: true });
      return [...calls];
    };
    await use("web/src/x.ts"); // (started; web/ found a package folder)
    // one look (not the sync's and the request's), one call; without fileInfos: one fileInfo a path (the root's and web/'s quick stamps)
    expect(await use("web/src/x.ts")).toEqual([...(batch ? ["fileInfos"] : ["fileInfos", "fileInfo", "fileInfo"]), "readTextFile"]);
    // a document first opened: its folders above looked at in the same call (web/src, seen with this mtime: nothing more);
    // a folder not seen yet (lib/): its names in a second call
    if (batch) expect(await use("web/src/y.ts")).toEqual(["fileInfos", "readTextFile"]);
    mkdirSync(join(dir, "web", "lib")); writeFileSync(join(dir, "web", "lib", "z.ts"), "{}\n");
    if (batch) expect(await use("web/lib/z.ts")).toEqual(["fileInfos", "fileInfos", "readTextFile"]);
    const r0 = i.restarts;
    writeFileSync(join(dir, "web", "package-lock.json"), "{}\n");
    await use("src/a.ts");
    expect([i.restarts, i.state]).toEqual([r0 + 1, "running"]);
    await use("src/a.ts");
    expect(i.restarts).toBe(r0 + 1);
    await i.stop();
  });
});
