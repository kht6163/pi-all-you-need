// The shared file-system halves and the file helper pool's new seams (Stage 3.9b1, D164; the wiki's SSH remote projects
// design §6.1, §7.2): src/fs-ops.ts (the helper's operations, moved out of fs-helper.ts) and src/fs-browse.ts (the
// picker's, moved out of projects.ts) work over any env and home — and, bundled for node, under node (the SSH remote
// helper's runtime, Q3); a helper pool over a helper of its own spawn (an async start whose ready timer starts after it,
// a start refused with a code of its own, {"ready": false}), the request line (the cwd candidates `c` only when given),
// and the strict mode for a helper it cannot trust (an answer of another id or an extra line, a wrong shape, a long
// line: the helper is killed, the call fails) with keep-alive pings. The local bwrap helper's own tests stay in
// tests/unit-fs-helper.test.ts.
// Run: bun test tests/unit-fs-ops.test.ts
import { afterAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";
import { browseDirs, makeDir, normalizeInputPath, ProjectError as BrowseProjectError } from "../src/fs-browse.ts";
import { createFsOps, MAX_FILE_BYTES } from "../src/fs-ops.ts";
import { ProjectError } from "../src/projects.ts";
import { HelperStartError, hostHelperPool, type HelperProc } from "../src/fs-pool.ts";
import { refuse } from "../src/refusal.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { poll } from "./helpers/poll.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();
const tmp = tmpHome("piayn-fs-ops-");
const procs: { kill: (s?: number) => void }[] = [];
afterAll(() => { for (const p of procs) try { p.kill(9); } catch {} });

describe("src/fs-ops.ts: the helper's operations over any env", () => {
  test("the guards and createNewFile as the local helper has them; the one size cap", async () => {
    const ws = join(tmp, "ops-ws");
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(ws, "a.txt"), "hello");
    Bun.spawnSync(["mkfifo", join(ws, "fifo")]);
    const ops = createFsOps(new NodeExecutionEnv({ cwd: ws }));
    expect(await ops.call("readTextFile", [join(ws, "a.txt")])).toEqual({ ok: true, value: "hello" });
    expect(await ops.call("readBinaryFile", [join(ws, "a.txt")])).toEqual({ ok: true, value: { __b64: Buffer.from("hello").toString("base64") } });
    const fifo: any = await ops.call("readTextFile", [join(ws, "fifo")]);
    expect([fifo.ok, fifo.error.code, fifo.error.message]).toEqual([false, "invalid", `refusing to open a FIFO: ${join(ws, "fifo")}`]);
    expect(await ops.call("createNewFile", [join(ws, "new.txt"), { __b64: Buffer.from("x").toString("base64") }])).toEqual({ ok: true, value: null });
    expect((await ops.call("createNewFile", [join(ws, "new.txt"), { __b64: "" }]) as any).error.code).toBe("already_exists");
    symlinkSync(join(ws, "nowhere"), join(ws, "dangling"));
    expect((await ops.call("createNewFile", [join(ws, "dangling"), { __b64: "" }]) as any).error.code).toBe("already_exists");
    const r: any = await ops.call("openBinaryReader", [join(ws, "a.txt"), null]);
    expect([r.ok, ops.readers]).toEqual([true, 1]);
    expect(await ops.call("r.read", [r.value.handle, 1, 3])).toEqual({ ok: true, value: { __b64: Buffer.from("ell").toString("base64") } });
    expect((await ops.call("r.read", [r.value.handle, 0, MAX_FILE_BYTES + 1]) as any).error.code).toBe("file_too_large");
    await ops.call("r.close", [r.value.handle]);
    expect(ops.readers).toBe(0);
    expect(await ops.call("nope", [])).toEqual({ ok: false, error: { code: "invalid", message: "unknown reader" } }); // as fs-helper.ts always answered
    expect(MAX_FILE_BYTES).toBe(10 * 1024 * 1024);
    // (fs-helper.ts serves these same ops, so the cap above is its cap; its re-export of the name has no importer)
  });

  test("fs-ops and fs-browse bundle for node and run under it (the remote helper's runtime): only built-ins and the context", async () => {
    const node = Bun.which("node");
    const dir = join(tmp, "node-build");
    mkdirSync(dir);
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules")); // the entry resolves the repository's packages
    const entry = join(dir, "node-entry.ts");
    writeFileSync(entry, [
      `import { NodeExecutionEnv } from "@earendil-works/pi-durable/env/node";`,
      `import { createFsOps } from ${JSON.stringify(join(ROOT, "src/fs-ops.ts"))};`,
      `import { browseDirs, normalizeInputPath } from ${JSON.stringify(join(ROOT, "src/fs-browse.ts"))};`,
      `const [ws, home] = process.argv.slice(2);`,
      `const ops = createFsOps(new NodeExecutionEnv({ cwd: ws }));`,
      `const r = await ops.call("readTextFile", [ws + "/a.txt"]);`,
      `const b = browseDirs("~", false, new Map(), { home });`,
      `console.log(JSON.stringify({ r, dirs: b.dirs.map((d) => d.name), path: b.path, n: normalizeInputPath("~/sub", { home }) }));`,
    ].join("\n"));
    const built = await Bun.build({ entrypoints: [entry], target: "node", format: "esm", define: { PIAYN_TEST_BUILD: "false" } });
    expect(built.success).toBe(true);
    const out = join(tmp, "node-bundle.mjs");
    writeFileSync(out, await built.outputs[0]!.text());
    const ws = join(tmp, "node-ws"), home = join(tmp, "node-home");
    mkdirSync(join(home, "sub"), { recursive: true });
    mkdirSync(ws, { recursive: true });
    writeFileSync(join(ws, "a.txt"), "under node");
    for (const rt of [node, process.execPath].filter((x): x is string => !!x)) {
      const p = Bun.spawnSync([rt, out, ws, home], { stdout: "pipe", stderr: "pipe" });
      expect([rt, p.exitCode, p.stderr.toString()]).toEqual([rt, 0, ""]);
      expect(JSON.parse(p.stdout.toString())).toEqual({ r: { ok: true, value: "under node" }, dirs: ["sub"], path: home, n: join(home, "sub") });
    }
  });
});

describe("src/fs-browse.ts: the picker's half, with the home it is given", () => {
  test("one ProjectError class for both modules; ~ is the given home; the local default is the server user's", () => {
    expect(BrowseProjectError).toBe(ProjectError);
    const home = join(tmp, "browse-home");
    mkdirSync(join(home, "proj", "deep"), { recursive: true });
    mkdirSync(join(home, ".hidden"));
    expect(normalizeInputPath("~", { home })).toBe(home);
    expect(normalizeInputPath("~/proj", { home })).toBe(join(home, "proj"));
    const b = browseDirs(undefined, false, new Map([[join(home, "proj"), "pabcdefghij"]]), { home });
    expect([b.path, b.display, b.home, b.dirs.map((d) => [d.name, d.projectId ?? null])]).toEqual([home, "~", home, [["proj", "pabcdefghij"]]]);
    expect(browseDirs("~", true, new Map(), { home }).dirs.map((d) => d.name)).toEqual([".hidden", "proj"]);
    const made = makeDir("~/proj/new/inner", new Map(), { home });
    expect([made.path, made.display]).toEqual([join(home, "proj", "new", "inner"), "~/proj/new/inner"]);
    expect(() => makeDir("~/proj", new Map(), { home })).toThrow(ProjectError);
    expect(() => normalizeInputPath("rel", { home })).toThrow("enter an absolute path");
  });
});

// ---- a helper pool over a helper of its own spawn ------------------------------------------------------------------------

/**
 * A scripted helper (bun): {"ready":true} first unless MODE says otherwise, then answers each request line by its
 * method — echo (its a and c), badid (another id), extra (two answers), shape ({__b64} where a string belongs), long (a
 * line of 4 KiB) — and appends every line it reads to LOG.
 */
const FAKE_HELPER = join(tmp, "fake-helper.ts");
writeFileSync(FAKE_HELPER, `
import { appendFileSync } from "node:fs";
const [log, mode] = process.argv.slice(2);
if (mode === "refuse") process.stdout.write(JSON.stringify({ ready: false, reason: "project_missing" }) + "\\n");
else if (mode !== "silent") process.stdout.write(JSON.stringify({ ready: true }) + "\\n");
let buf = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i); buf = buf.slice(i + 1);
    appendFileSync(log, line + "\\n");
    const { id, m, a, c } = JSON.parse(line);
    if (m === "ping") continue;
    const say = (o) => process.stdout.write(JSON.stringify(o) + "\\n");
    if (m === "echo") say({ id, r: { ok: true, value: { a, c: c ?? null } } });
    else if (m === "badid") say({ id: id + 1000, r: { ok: true, value: "late" } });
    else if (m === "extra") { say({ id, r: { ok: true, value: 1 } }); say({ id, r: { ok: true, value: 2 } }); }
    else if (m === "shape") say({ id, r: { ok: true, value: { __b64: "AAAA" } } });
    else if (m === "long") say({ id, r: { ok: true, value: "x".repeat(4096) } });
  }
});
process.stdin.on("end", () => process.exit(0));
`);
let nLog = 0;
function scripted(mode = "", delayMs = 0) {
  const log = join(tmp, `helper-${++nLog}.log`);
  writeFileSync(log, "");
  const starts: number[] = [];
  const spawn = async (): Promise<HelperProc> => {
    starts.push(Date.now());
    if (delayMs) await Bun.sleep(delayMs);
    const p = Bun.spawn([process.execPath, FAKE_HELPER, log, mode], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
    procs.push(p);
    return p as unknown as HelperProc;
  };
  return { spawn, log: () => readFileSync(log, "utf8").split("\n").filter(Boolean), starts };
}

describe("a helper pool: a helper of its own spawn, the request line, the strict mode", () => {
  test("an async spawn: the ready timer starts once it resolves; the line carries c only when given, as before", async () => {
    const h = scripted("", 300);
    const fs = hostHelperPool("", { timeoutMs: 2000, spawn: h.spawn, readyMs: 1500 }); // the spawn's 300 ms do not count
    expect(await fs.call("echo", ["x"])).toEqual({ ok: true, value: { a: ["x"], c: null } });
    expect(await fs.call("echo", ["y"], ["/w", "/r"])).toEqual({ ok: true, value: { a: ["y"], c: ["/w", "/r"] } });
    const [l1, l2] = h.log();
    expect(l1).toBe('{"id":1,"m":"echo","a":["x"]}'); // the local helper's line, byte for byte
    expect(l2).toBe('{"id":2,"m":"echo","a":["y"],"c":["/w","/r"]}');
    expect(fs.helpers).toBe(1);
    fs.stop();
  });

  test("a start refused with a code of its own (HelperStartError), {\"ready\": false, reason} at once, a silent helper by its timer", async () => {
    const busy = hostHelperPool("", { timeoutMs: 2000, spawn: async () => { throw refuse(HelperStartError, "ssh_busy", "no channel within 30 s"); } });
    expect(await busy.call("echo", [])).toEqual({ ok: false, error: { code: "ssh_busy", message: "no channel within 30 s" } });
    busy.stop();
    const t0 = Date.now();
    const refused = hostHelperPool("", { timeoutMs: 2000, spawn: scripted("refuse").spawn, readyMs: 5000 });
    expect(await refused.call("echo", [])).toEqual({ ok: false, error: { code: "project_missing", message: "file helper refused to start (project_missing)" } });
    expect(Date.now() - t0).toBeLessThan(2000); // not after the 5 s ready timer
    refused.stop();
    const silent = hostHelperPool("", { timeoutMs: 2000, spawn: scripted("silent").spawn, readyMs: 300 });
    expect((await silent.call("echo", [])).error.message).toBe("file helper not ready after 0.3s");
    silent.stop();
    // a plain thrown error stays "unknown", as a local start failure always was
    const plain = hostHelperPool("", { timeoutMs: 2000, spawn: async () => { throw new Error("boom"); } });
    expect(await plain.call("echo", [])).toEqual({ ok: false, error: { code: "unknown", message: "boom" } });
    plain.stop();
  });

  test("strict: another id, an extra line, a wrong shape or a long line kills the helper and fails the call; the next call gets a new one", async () => {
    const logs: string[] = [];
    const h = scripted();
    const check = (m: string, r: any) => m !== "shape" || typeof r?.value === "string";
    const fs = hostHelperPool("", { log: (l) => logs.push(l), timeoutMs: 2000, spawn: h.spawn, strict: true, check, lineMax: 1024 });
    expect((await fs.call("echo", [1])).ok).toBe(true);
    const bad = await fs.call("badid", []);
    expect(bad.ok).toBe(false);
    expect(await fs.call("echo", [2])).toEqual({ ok: true, value: { a: [2], c: null } });
    expect((await fs.call("extra", [])).value).toBe(1); // the first answer is the call's; the second kills the helper
    // (Stage 9.3h) the second line is the helper's own write: wait for the kill it makes, not a fixed 100 ms
    await poll("the extra line's kill", () => logs.filter((l) => l === "fs helper killed: unexpected response id").length === 2);
    expect((await fs.call("shape", [])).error.message).toBe("file helper answered shape in a wrong shape");
    expect((await fs.call("long", [])).ok).toBe(false);
    expect((await fs.call("echo", [3])).ok).toBe(true);
    expect(logs.filter((l) => l.startsWith("fs helper killed")).sort()).toEqual([
      "fs helper killed: response line too long", "fs helper killed: shape: wrong answer shape", "fs helper killed: unexpected response id", "fs helper killed: unexpected response id",
    ]);
    expect(h.starts.length).toBe(5);
    fs.stop();
    // not strict (the local helper's mode): another id is still delivered to the pending call, as it always was
    const loose = hostHelperPool("", { timeoutMs: 2000, spawn: scripted().spawn });
    expect(await loose.call("badid", [])).toEqual({ ok: true, value: "late" });
    loose.stop();
  });

  test("pingMs: a ping line on every live helper (idle ones too), never answered", async () => {
    const h = scripted();
    const fs = hostHelperPool("", { timeoutMs: 2000, spawn: h.spawn, strict: true, pingMs: 100 });
    expect((await fs.call("echo", [])).ok).toBe(true);
    // (Stage 9.3e) two pings came: waited for, not a fixed 350 ms (an interval fires once after a stall, not once per
    // period missed)
    const pingCount = () => h.log().filter((l) => l === '{"m":"ping"}').length;
    const pings = await poll("two pings", pingCount, { ok: (n) => n >= 2, ms: 5000 });
    expect(pings).toBeGreaterThanOrEqual(2);
    expect((await fs.call("echo", [])).ok).toBe(true); // no stray answer was taken as this call's
    fs.stop();
    await Bun.sleep(250);
    expect(h.log().filter((l) => l === '{"m":"ping"}').length).toBeLessThanOrEqual(pings + 2); // the timer died with the helper
  });

  test("stop() during a spawn that waits: the late helper is dropped, the budget slot comes back", async () => {
    const { HelperBudget } = await import("../src/fs-pool.ts");
    const budget = new HelperBudget(1);
    const h = scripted("", 300);
    const fs = hostHelperPool("", { timeoutMs: 2000, spawn: h.spawn, budget });
    const pending = fs.call("echo", []);
    await Bun.sleep(50);
    fs.stop();
    expect((await pending).ok).toBe(false);
    expect([fs.helpers, budget.used]).toEqual([0, 0]);
  });
});
