// MCP groundwork (Stage 3.7a, D133, D143; docs/mcp-design.md §7.2, §7.3): the SDK dependency pinned exactly, the contract
// module src/mcp/types.ts (ids, names, limits, states, error codes; no SDK import), and the fakes every later MCP stage
// tests with — the official SDK Client (@modelcontextprotocol/client 2.3.1) against
// - tests/fixtures/fake-mcp.ts over stdio (a minimal Bun.spawn transport here; the real one is Stage 3.7c's): initialize,
//   tools/list, tools/call (echo, env_has, image, fail, a canned --tools result with structuredContent), list_changed,
//   a cancelled sleep;
// - the fixture's argv flags one by one on a raw JSON-RPC pipe (marker with env names only, stderr, banner junk, a long
//   line, fail-init, exit-before-init, crash-after, slow-init, ignore-sigterm, grandchild, duplicate --tools names);
// - tests/helpers/mcp.ts fakeMcpHttp (in-process Streamable HTTP on 127.0.0.1) through an injected fetch, JSON and SSE,
//   gzip, padding, a required header, a same-origin redirect, session expiry, DELETE on terminate;
// - linkedFake (the SDK's InMemoryTransport).
// No network, no real MCP package.
// Run:
//   bun test tests/mcp-fixtures.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { Client, deserializeMessage, serializeMessage, StreamableHTTPClientTransport, type Transport } from "@modelcontextprotocol/client";
import { closeSync, constants, lstatSync, openSync, readFileSync, readSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import * as T from "../src/mcp/types.ts";
import { cleanEnv, ROOT, TAG, tmpHome } from "./helpers/env.ts";
import { FAKE_MCP, fakeBin, fakeMcpArgv, fakeMcpHttp, fakeMcpLaunch, linkedFake, MCP_TEST_BUN, waitFor } from "./helpers/mcp.ts";
import { FAKE_PNG } from "./fixtures/fake-mcp.ts";

cleanEnv();
const tmp = tmpHome("piayn-mcp-fixtures-");
const procs: { kill: (s?: number | NodeJS.Signals) => void }[] = [];
const strays: number[] = [];
afterAll(() => {
  for (const p of procs) try { p.kill("SIGKILL"); } catch {}
  for (const pid of strays) try { process.kill(pid, "SIGKILL"); } catch {}
});

// A fixed small environment for the fake (the real transport builds its own, Stage 3.7c).
const ENV = { PATH: "/usr/bin:/bin", HOME: tmp, [`FAKE_SET_${TAG}`]: "a value the fake never prints" };

/** The fake on a raw pipe: write JSON-RPC lines, read stdout lines and stderr text. */
function raw(flags: string[]) {
  const p = Bun.spawn(fakeMcpArgv(flags), { cwd: tmp, env: ENV, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
  procs.push(p);
  const lines: string[] = [];
  let err = "";
  const dec = new TextDecoder();
  (async () => {
    let buf = "";
    for await (const c of p.stdout as ReadableStream<Uint8Array>) {
      buf += dec.decode(c, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) { lines.push(buf.slice(0, nl)); buf = buf.slice(nl + 1); }
    }
  })();
  (async () => { for await (const c of p.stderr as ReadableStream<Uint8Array>) err += dec.decode(c, { stream: true }); })();
  const send = (m: unknown) => { (p.stdin as any).write(`${JSON.stringify(m)}\n`); (p.stdin as any).flush(); };
  const init = (id = 1) => send({ jsonrpc: "2.0", id, method: "initialize", params: { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "0" } } });
  const answer = (id: number) => waitFor(() => lines.map((l) => { try { return JSON.parse(l); } catch { return null; } }).find((m) => m?.id === id), 10_000, `answer ${id}`);
  return { p, lines, stderr: () => err, send, init, answer, end: () => (p.stdin as any).end() };
}

/** A minimal stdio Transport over Bun.spawn (as the design's check did): line-split stdout, the SDK's (de)serializer. */
class TestStdio implements Transport {
  onmessage?: Transport["onmessage"];
  onerror?: Transport["onerror"];
  onclose?: Transport["onclose"];
  p?: ReturnType<typeof Bun.spawn>;
  constructor(private argv: string[], private env: Record<string, string> = ENV) {}
  async start() {
    const p = Bun.spawn(this.argv, { cwd: tmp, env: this.env, stdin: "pipe", stdout: "pipe", stderr: "pipe" });
    this.p = p;
    procs.push(p);
    (async () => { for await (const _ of p.stderr as ReadableStream<Uint8Array>) {} })();
    (async () => {
      const dec = new TextDecoder();
      let buf = "";
      for await (const c of p.stdout as ReadableStream<Uint8Array>) {
        buf += dec.decode(c, { stream: true });
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).replace(/\r$/, "");
          buf = buf.slice(nl + 1);
          try { this.onmessage?.(deserializeMessage(line)); } catch (e) { this.onerror?.(e as Error); }
        }
      }
      this.onclose?.();
    })().catch((e) => this.onerror?.(e));
  }
  async send(m: any) { (this.p!.stdin as any).write(serializeMessage(m)); await (this.p!.stdin as any).flush(); }
  async close() { try { (this.p!.stdin as any).end(); } catch {} this.p?.kill(); await this.p?.exited; }
}

const texts = (r: any) => (r.content ?? []).filter((c: any) => c.type === "text").map((c: any) => c.text);

describe("the dependency and the contract (src/mcp/types.ts)", () => {
  test("@modelcontextprotocol/client is pinned to exactly 2.3.1 (package.json, bun.lock, installed), core 2.3.1 with it", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    expect(pkg.dependencies["@modelcontextprotocol/client"]).toBe("2.3.1");
    const lock = readFileSync(join(ROOT, "bun.lock"), "utf8");
    expect(lock).toContain('"@modelcontextprotocol/client": "2.3.1"');
    expect(lock).toContain('"@modelcontextprotocol/client": ["@modelcontextprotocol/client@2.3.1"');
    expect(lock).toContain('"@modelcontextprotocol/core": ["@modelcontextprotocol/core@2.3.1"');
    for (const m of ["client", "core"]) expect(JSON.parse(readFileSync(join(ROOT, "node_modules/@modelcontextprotocol", m, "package.json"), "utf8")).version).toBe("2.3.1");
  });

  test("types.ts imports nothing at runtime (SDK types by `import type` at most: the modules that use the SDK load it dynamically, §2.1)", () => {
    const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, ""); // code, not comments
    // whitespace flattened, so a formatter-wrapped `import {\n  Client,\n} from "..."` is one statement too
    const valueFrom = (text: string) => code(text).replace(/\s+/g, " ").match(/(?:^|[;}] ?)(?:import|export) (?!type\b)[^;]*?\bfrom ["']/g);
    for (const [sample, hit] of [
      ['import { Client } from "@modelcontextprotocol/client";', true], ['import {\n  Client,\n} from "@modelcontextprotocol/client";', true],
      ['export const A = 1;\nexport {\n  B,\n} from "./b.ts";', true], ['import type {\n  Tool,\n} from "@modelcontextprotocol/client";', false],
      ['export type { Tool } from "x";\nexport const MCP_ID = /^m[0-9a-z]{10}$/;', false], ['// import { Client } from "x";\n/* import a from "b"; */', false],
    ] as const) expect([sample, valueFrom(sample) !== null]).toEqual([sample, hit]);
    const src = code(readFileSync(join(ROOT, "src/mcp/types.ts"), "utf8"));
    expect(valueFrom(src)).toBeNull();
    expect(src.match(/^\s*import\s+["']/gm)).toBeNull();
    expect(src.match(/\bimport\s*\(/g)).toBeNull();
    expect(src.match(/\brequire\s*\(/g)).toBeNull();
  });

  test("ids and names (§2.2): m + 10, lowercase words joined by single dashes, at most 20", () => {
    for (const id of ["m0123456789", "mabcdefghij"]) expect([id, T.MCP_ID.test(id)]).toEqual([id, true]);
    for (const id of ["p0123456789", "m012345678", "m0123456789a", "mABCDEFGHIJ", "m01234-6789"]) expect([id, T.MCP_ID.test(id)]).toEqual([id, false]);
    const name = (n: string) => T.MCP_NAME.test(n) && n.length <= T.MCP_NAME_MAX;
    for (const n of ["a", "github", "my-server", "a1-b2-c3", "x".repeat(20)]) expect([n, name(n)]).toEqual([n, true]);
    for (const n of ["", "1a", "-a", "a-", "a--b", "a_b", "A", "my server", "x".repeat(21), "a.b"]) expect([n, name(n)]).toEqual([n, false]);
    for (const p of ["echo", "read_file", "a.b-c", "fs_*", "x".repeat(128)]) expect([p, T.MCP_TOOL_PATTERN.test(p)]).toEqual([p, true]);
    for (const p of ["", "a b", "*", "a**", "x".repeat(129)]) expect([p, T.MCP_TOOL_PATTERN.test(p)]).toEqual([p, false]);
  });

  test("limits (§2.4): defaults inside their ranges, docker start 120, the fixed caps", () => {
    for (const [k, v] of Object.entries(T.MCP_LIMIT_DEFAULTS)) {
      const r = T.MCP_LIMIT_RANGES[k as keyof typeof T.MCP_LIMIT_RANGES];
      expect([k, v >= r.min && v <= r.max]).toEqual([k, true]);
    }
    expect(T.MCP_LIMIT_DEFAULTS).toEqual({ startSec: 30, callSec: 120, callMaxMin: 30, idleMin: 10, outputKiB: 64 });
    expect(T.MCP_DOCKER_START_SEC).toBeLessThanOrEqual(T.MCP_LIMIT_RANGES.startSec.max);
    expect(T.MCP_LIMITS).toMatchObject({ servers: 64, args: 64, argChars: 4096, env: 64, envValueBytes: 32768, passEnv: 32, headers: 16, headerValueBytes: 8192, secretsPerServer: 32, secretsTotal: 512, toolFilters: 256, requestBodyBytes: 262144, importTextBytes: 65536, importServers: 20 });
    expect(T.MCP_LIMITS.stdioMessageBytes).toBe(16 * 1024 * 1024);
    expect(T.MCP_LIMITS.httpMessageBytes).toBe(10 * 1024 * 1024);
    expect(T.MCP_LIMITS.rawResultBytes).toBe(4 * 1024 * 1024);
  });

  test("states (§2.7): approval before install, ok last; one runtime enum", () => {
    const s = T.MCP_CONFIG_STATES as readonly string[];
    expect(s[0]).toBe("switch_off");
    expect(s.at(-1)).toBe("ok");
    expect(s.indexOf("needs_approval")).toBeLessThan(s.indexOf("needs_install"));
    expect(s.indexOf("config_changed")).toBeLessThan(s.indexOf("needs_approval"));
    expect(new Set(s).size).toBe(s.length);
    expect(T.MCP_INSTANCE_STATES).toEqual(expect.arrayContaining(["stopped", "starting", "ready", "backoff", "broken", "error"]));
  });

  test("error codes (§2.11): statuses by group, no MCP 403, one name per meaning, params as listed", () => {
    const codes = Object.entries(T.MCP_ERRORS);
    const group = { config: 400, not_found: 404, conflict: 409, size: 413, runtime: null, remote: null, ssh: null } as const;
    for (const [c, e] of codes) {
      expect([c, e.status]).toEqual([c, group[e.group]]);
      expect([c, /^(?:mcp_[a-z_]+|bad_mcp|no_such_mcp|too_large)$/.test(c)]).toEqual([c, true]);
    }
    const n = (g: string) => codes.filter(([, e]) => e.group === g).length;
    expect([n("config"), n("not_found"), n("conflict"), n("size"), n("runtime"), n("remote"), n("ssh")]).toEqual([28, 2, 18, 1, 12, 19, 5]); // (Stage 6.6q: mcp_unsafe_project went; wave 7.6: SSH hosts' 3 config and 4 ssh; Stage 7.7e: mcp_docker_unavailable)
    expect(codes.some(([, e]) => (e.status as number | null) === 403)).toBe(false);
    // (Stage 7.6j) mcp_forward_refused: made by nothing since the helper relays a refusing sshd's connections (D405)
    for (const gone of ["mcp_approve_cli", "mcp_ack_cli", "mcp_forward_refused"]) expect(gone in T.MCP_ERRORS).toBe(false);
    expect([T.MCP_ERRORS.mcp_changed.params, T.MCP_ERRORS.mcp_pin_changed.status]).toEqual([[], 409]);
    expect(T.MCP_ERRORS.mcp_bad_limits.params).toEqual(["field", "min", "max"]);
    expect("mcp_unsafe_project" in T.MCP_ERRORS).toBe(false); // (Stage 6.6q: made by nothing since 6.5k, D354)
    expect(T.MCP_ERRORS.mcp_secret_required.params).toEqual(["names"]);
    expect(T.MCP_ERRORS.mcp_http_error.params).toEqual(["status"]);
  });
});

describe("the fake stdio server with the SDK Client", () => {
  test("initialize, tools/list, tools/call: echo, env_has (names, never values), image, fail, unknown tool", async () => {
    expect((statSync(FAKE_MCP).mode & 0o111) !== 0).toBe(true);
    expect([fakeBin("mcp"), fakeMcpArgv(["--name", "x"])]).toEqual([FAKE_MCP, [MCP_TEST_BUN, FAKE_MCP, "--name", "x"]]);
    expect(fakeMcpLaunch(["--list-changed"])).toEqual({ kind: "command", command: MCP_TEST_BUN, args: [FAKE_MCP, "--list-changed"] });
    const c = new Client({ name: "piayn-test", version: "0" });
    const t = new TestStdio(fakeMcpArgv(["--name", "fx", "--version", "1.2.3", "--instructions", "Use echo."]));
    await c.connect(t);
    try {
      expect(c.getServerVersion()).toMatchObject({ name: "fx", version: "1.2.3" });
      expect(c.getInstructions()).toBe("Use echo.");
      const names = (await c.listTools()).tools.map((x) => x.name);
      expect(names).toEqual(["echo", "env_has", "sleep", "big", "fail", "stderr", "image", "change_tools"]);
      expect(texts(await c.callTool({ name: "echo", arguments: { text: "hi" } }))).toEqual(["hi"]);
      const has = await c.callTool({ name: "env_has", arguments: { name: `FAKE_SET_${TAG}` } });
      expect(texts(has)).toEqual(["yes"]);
      expect(JSON.stringify(has)).not.toContain("a value the fake never prints");
      expect(texts(await c.callTool({ name: "env_has", arguments: { name: "PIAYN_HOME" } }))).toEqual(["no"]);
      expect(texts(await c.callTool({ name: "big", arguments: { bytes: 70000 } }))[0]).toHaveLength(70000);
      const img: any = await c.callTool({ name: "image", arguments: {} });
      expect(img.content[0]).toMatchObject({ type: "image", mimeType: "image/png", data: FAKE_PNG });
      expect(Buffer.from(FAKE_PNG, "base64").subarray(0, 8).toString("hex")).toBe("89504e470d0a1a0a");
      const f: any = await c.callTool({ name: "fail", arguments: {} });
      expect([f.isError, texts(f)]).toEqual([true, ["failed on purpose"]]);
      await expect(c.callTool({ name: "nope", arguments: {} })).rejects.toThrow(/unknown tool nope/);
    } finally { await c.close(); }
  });

  test("--list-changed: change_tools sends notifications/tools/list_changed, the list then has the changed echo and 'added'; a cancelled sleep is not answered", async () => {
    const c = new Client({ name: "piayn-test", version: "0" });
    let notified = 0;
    c.setNotificationHandler("notifications/tools/list_changed", () => { notified++; });
    await c.connect(new TestStdio(fakeMcpArgv(["--list-changed"])));
    try {
      expect(c.getServerCapabilities()?.tools?.listChanged).toBe(true);
      expect(texts(await c.callTool({ name: "change_tools", arguments: {} }))).toEqual(["changed"]);
      await waitFor(() => notified === 1, 10_000, "list_changed");
      const tools = (await c.listTools()).tools;
      expect(tools.find((x) => x.name === "echo")?.description).toBe("Echoes the text back (changed)");
      expect(texts(await c.callTool({ name: "added", arguments: {} }))).toEqual(["added"]);
      const ac = new AbortController();
      const slow = c.callTool({ name: "sleep", arguments: { ms: 60_000 } }, { signal: ac.signal });
      ac.abort();
      await expect(slow).rejects.toThrow();
      expect(texts(await c.callTool({ name: "echo", arguments: { text: "after" } }))).toEqual(["after"]); // still serving
    } finally { await c.close(); }
  });

  test("--tools FILE: canned results (structuredContent with an outputSchema), definitions listed as given (duplicates too)", async () => {
    const file = join(tmp, "tools.json");
    writeFileSync(file, JSON.stringify([
      { name: "a.b", description: "dotted", inputSchema: { type: "object", properties: { q: { type: "string", pattern: "^(a+)+$" } } } },
      { name: "a-b", description: "dashed" },
      { name: "a-b", description: "the same name twice" },
      { name: "stats", outputSchema: { type: "object", properties: { n: { type: "number" } }, required: ["n"] }, result: { content: [{ type: "text", text: "{\"n\":3}" }], structuredContent: { n: 3 } } },
    ]));
    const c = new Client({ name: "piayn-test", version: "0" });
    await c.connect(new TestStdio(fakeMcpArgv(["--tools", file])));
    try {
      const tools = (await c.listTools()).tools;
      expect(tools.filter((x) => x.name === "a-b").map((x) => x.description)).toEqual(["dashed", "the same name twice"]);
      expect((tools.find((x) => x.name === "a.b")?.inputSchema as any).properties.q.pattern).toBe("^(a+)+$");
      expect(((await c.callTool({ name: "stats", arguments: {} })) as any).structuredContent).toEqual({ n: 3 });
      expect(texts(await c.callTool({ name: "a.b", arguments: { q: "x" } }))).toEqual(['called a.b {"q":"x"}']);
    } finally { await c.close(); }
  });
});

describe("the fake's argv flags on a raw pipe", () => {
  test("--marker: pid, ppid, pgid, cwd and environment NAMES (no values); --stderr, --stderr-flood; --stdout-junk and --line-bytes before the first answer", async () => {
    const marker = join(tmp, `marker-${TAG}.json`);
    const r = raw(["--marker", marker, "--stderr", "hello stderr", "--stderr-flood", "3", "--stdout-junk", "2", "--line-bytes", "5000"]);
    r.init();
    await r.answer(1);
    const m = JSON.parse(readFileSync(marker, "utf8"));
    expect(m).toEqual({ pid: r.p.pid, ppid: process.pid, pgid: expect.any(Number), cwd: tmp, envNames: Object.keys(ENV).sort() });
    expect(readFileSync(marker, "utf8")).not.toContain("a value the fake never prints");
    expect(r.lines.slice(0, 2)).toEqual(["fake-mcp banner line 0", "fake-mcp banner line 1"]);
    expect(r.lines[2]).toHaveLength(5000);
    expect(JSON.parse(r.lines[2]!).method).toBe("notifications/message");
    await waitFor(() => r.stderr().split("\n").filter((l) => l.startsWith("fake-mcp stderr flood")).length === 3, 10_000, "flood");
    expect(r.stderr().startsWith("hello stderr\n")).toBe(true);
    r.end();
    expect(await r.p.exited).toBe(0); // the end of stdin ends it
  });

  test("(Stage 10.6aq) --marker and --grandchild land whole: written beside and renamed over their path, never that path opened for writing (a reader never sees a half-written or empty file)", async () => {
    // what already stands at the paths is a FIFO with a reader: a fake that opened the path would write into the pipe
    // and leave the FIFO; one that renames a whole file over it leaves a plain file (tests/mcp-ssh.test.ts's fourth,
    // killed between writeFileSync's open and its write, left an empty marker: JSON Parse error: Unexpected EOF)
    const marker = join(tmp, `marker-fifo-${TAG}.json`), pidfile = join(tmp, `grandchild-fifo-${TAG}.pid`);
    const fds: number[] = [];
    for (const p of [marker, pidfile]) {
      expect(Bun.spawnSync(["mkfifo", p]).exitCode).toBe(0);
      fds.push(openSync(p, constants.O_RDONLY | constants.O_NONBLOCK));
    }
    try {
      const r = raw(["--marker", marker, "--grandchild", pidfile]);
      r.init();
      await r.answer(1);
      // (a fake that wrote into the pipe: its grandchild's pid is there; the afterAll stops it)
      try { const b = Buffer.alloc(64), n = readSync(fds[1]!, b); if (n > 0) strays.push(Number(b.toString("utf8", 0, n))); } catch {}
      expect([lstatSync(marker).isFile(), lstatSync(pidfile).isFile()]).toEqual([true, true]);
      expect(JSON.parse(readFileSync(marker, "utf8")).pid).toBe(r.p.pid);
      const gc = Number(readFileSync(pidfile, "utf8"));
      strays.push(gc);
      expect(gc).toBeGreaterThan(0);
      r.end();
      expect(await r.p.exited).toBe(0);
    } finally { for (const fd of fds) closeSync(fd); }
  });

  test("--fail-init: initialize answers an error (the SDK Client refuses to connect); --exit-before-init exits 3 without reading", async () => {
    const r = raw(["--fail-init"]);
    r.init();
    expect((await r.answer(1)).error.message).toContain("initialize refused");
    r.end();
    const c = new Client({ name: "piayn-test", version: "0" });
    await expect(c.connect(new TestStdio(fakeMcpArgv(["--fail-init"])))).rejects.toThrow(/initialize refused/);
    await c.close().catch(() => {});
    const x = raw(["--exit-before-init", "--stderr", "dying"]);
    expect(await x.p.exited).toBe(3);
    expect(x.stderr()).toContain("dying");
    expect(x.lines).toEqual([]);
  });

  test("--crash-after 1: one request after initialize is answered, the next ends the process (exit 1) unanswered; --slow-init holds initialize back while later requests are answered", async () => {
    const r = raw(["--crash-after", "1"]);
    r.init();
    await r.answer(1);
    r.send({ jsonrpc: "2.0", id: 2, method: "tools/list" });
    await r.answer(2);
    r.send({ jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "echo", arguments: { text: "x" } } });
    expect(await r.p.exited).toBe(1);
    expect(r.lines.some((l) => l.includes('"id":3'))).toBe(false);
    const s = raw(["--slow-init", "60000"]);
    s.init();
    s.send({ jsonrpc: "2.0", id: 2, method: "ping" });
    await s.answer(2);
    expect(s.lines.some((l) => l.includes('"id":1'))).toBe(false); // initialize still held back (no wall clock: afterAll kills it)
    s.end();
  });

  test("--ignore-sigterm: neither SIGTERM nor the end of stdin ends it, SIGKILL does; --grandchild leaves a setsid'd sleep and its pid", async () => {
    const pidfile = join(tmp, `grandchild-${TAG}`);
    const r = raw(["--ignore-sigterm", "--grandchild", pidfile]);
    r.init();
    await r.answer(1);
    const g = Number(readFileSync(pidfile, "utf8"));
    strays.push(g);
    // (Stage 10.5f) from ps, not /proc (the same on macOS): its own group (setsid: its own session too) — a sweep by
    // the server's group misses it
    const ps = (fields: string) => Bun.spawnSync(["/bin/ps", "-o", fields, "-p", String(g)]).stdout.toString().trim();
    expect([Number(ps("pgid=")), ps("args=")]).toEqual([g, "/bin/sleep 600"]);
    r.p.kill("SIGTERM");
    r.send({ jsonrpc: "2.0", id: 2, method: "ping" }); // answered after the SIGTERM
    await r.answer(2);
    r.end();
    // the end of stdin does not end it either (a bounded look: a slow machine can only make this pass, never fail)
    expect(await Promise.race([r.p.exited.then(() => "exited"), Bun.sleep(300).then(() => "running")])).toBe("running");
    r.p.kill("SIGKILL");
    expect(await r.p.exited).not.toBe(0);
    process.kill(g, "SIGKILL");
    // gone or a zombie (ps' state: none, or Z)
    const gone = () => { const st = ps("stat="); return st === "" || st.startsWith("Z"); };
    await waitFor(gone, 5000, "grandchild gone");
  });
});

describe("the in-process fakes", () => {
  for (const mode of ["json", "sse"] as const) {
    test(`fakeMcpHttp (${mode}) through an injected fetch: initialize, tools/list, tools/call, a session id, DELETE on terminate`, async () => {
      const canned = { name: "canned", result: { content: [{ type: "text", text: "canned" }] } };
      const h = fakeMcpHttp({ mode, name: "http-fake", gzip: mode === "json", bodyBytes: 1000, tools: [canned] });
      let fetched = 0;
      const tr = new StreamableHTTPClientTransport(new URL(h.url), { fetch: (u, i) => { fetched++; return fetch(u, i); } });
      const c = new Client({ name: "piayn-test", version: "0" });
      try {
        await c.connect(tr);
        expect(c.getServerVersion()?.name).toBe("http-fake");
        const list: any = await c.listTools();
        expect(list.tools.map((x: any) => x.name)).toContain("echo");
        expect(list._meta?.pad).toHaveLength(1000);
        expect(texts(await c.callTool({ name: "echo", arguments: { text: "over http" } }))).toEqual(["over http"]);
        expect(texts(await c.callTool({ name: "canned", arguments: {} }))).toEqual(["canned"]);
        expect(canned.result).toEqual({ content: [{ type: "text", text: "canned" }] }); // the padding went on a copy
        expect(fetched).toBeGreaterThanOrEqual(4); // initialize, initialized, list, call (and a GET in sse mode)
        const posts = h.requests.filter((r) => r.method === "POST");
        expect(posts.map((r) => r.rpc[0])).toEqual(expect.arrayContaining(["initialize", "notifications/initialized", "tools/list", "tools/call"]));
        const sid = posts.at(-1)!.headers["mcp-session-id"];
        expect(sid).toMatch(/^[0-9a-f-]{36}$/);
        await tr.terminateSession();
        expect(h.requests.at(-1)).toMatchObject({ method: "DELETE", headers: { "mcp-session-id": sid } });
      } finally { await c.close().catch(() => {}); h.stop(); }
    });
  }

  test("fakeMcpHttp options: a required header (401 without it), a same-origin redirect the SDK follows (never one off loopback), session expiry (404)", async () => {
    const auth = fakeMcpHttp({ requireHeader: { name: "authorization", value: "Bearer t" } });
    try {
      await expect(new Client({ name: "t", version: "0" }).connect(new StreamableHTTPClientTransport(new URL(auth.url)))).rejects.toThrow();
      expect(auth.requests.length).toBeGreaterThan(0);
      const c = new Client({ name: "t", version: "0" });
      await c.connect(new StreamableHTTPClientTransport(new URL(auth.url), { requestInit: { headers: { authorization: "Bearer t" } } }));
      expect(texts(await c.callTool({ name: "echo", arguments: { text: "authorized" } }))).toEqual(["authorized"]);
      await c.close();
    } finally { auth.stop(); }
    for (const location of ["https://example.com/mcp", "http://user:pw@127.0.0.1/mcp", "//[::2]/mcp"]) expect(() => fakeMcpHttp({ redirect: { location } })).toThrow("off loopback");
    const red = fakeMcpHttp({ redirect: { location: "/mcp2", times: 1 } });
    try {
      const c = new Client({ name: "t", version: "0" });
      await c.connect(new StreamableHTTPClientTransport(new URL(red.url), { redirectPolicy: "same-origin" }));
      expect(red.requests.slice(0, 2).map((r) => r.path)).toEqual(["/mcp", "/mcp2"]);
      await c.close();
    } finally { red.stop(); }
    const exp = fakeMcpHttp({ sessionExpire: 1 });
    try {
      const c = new Client({ name: "t", version: "0" });
      await c.connect(new StreamableHTTPClientTransport(new URL(exp.url))); // initialized is request 1 after initialize
      await expect(c.listTools()).rejects.toThrow();
      expect(exp.requests.at(-1)?.rpc).toEqual(["tools/list"]);
      await c.close().catch(() => {});
    } finally { exp.stop(); }
  });

  test("linkedFake: the SDK's InMemoryTransport with extra tools; calls recorded", async () => {
    const f = await linkedFake([{ name: "lookup", description: "looks up", result: { content: [{ type: "text", text: "found" }] } }], { name: "linked" });
    const c = new Client({ name: "piayn-test", version: "0" });
    await c.connect(f.transport);
    try {
      expect(c.getServerVersion()?.name).toBe("linked");
      expect((await c.listTools()).tools.map((x) => x.name)).toContain("lookup");
      expect(texts(await c.callTool({ name: "lookup", arguments: { k: 1 } }))).toEqual(["found"]);
      expect(texts(await c.callTool({ name: "env_has", arguments: { name: "PATH_THAT_IS_NOT_SET_" + TAG } }))).toEqual(["no"]);
      expect(f.calls.map((x) => x.name)).toEqual(["lookup", "env_has"]);
    } finally { await c.close(); }
  });
});
