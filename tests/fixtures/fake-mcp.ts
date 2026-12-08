#!/usr/local/bin/bun
// A fake MCP server for piayn's MCP tests (Stage 3.7a, D143; docs/mcp-design.md §7.2): no dependencies, never reaches
// the network. Run as a stdio server it speaks newline-delimited JSON-RPC 2.0 on stdin / stdout; imported, its
// `fakeMcpServer` answers one message at a time (tests/helpers/mcp.ts serves it over in-process HTTP and over the SDK's
// InMemoryTransport, so the three fakes behave alike).
//
// Modes are argv flags (stdio):
//   --name NAME, --version V      serverInfo (default "fake-mcp", "0.0.0")
//   --instructions TEXT           initialize instructions
//   --stderr TEXT                 one stderr line at start
//   --stderr-flood N              N stderr lines (about 100 bytes each) at start
//   --stdout-junk N               N non-JSON stdout lines (a banner) at start, before any answer
//   --line-bytes N                one stdout line of N bytes at start: a notifications/message padded to N bytes
//   --fail-init                   initialize answers a JSON-RPC error
//   --exit-before-init            exits 3 after the start lines above, before reading stdin
//   --crash-after N               answers N requests after initialize, then exits 1 when the next one arrives (unanswered)
//   --slow-init MS                initialize answers after MS milliseconds
//   --ignore-sigterm              SIGTERM and the end of stdin are ignored (only SIGKILL ends it)
//   --grandchild PIDFILE          starts a setsid'd `sleep 600` (its own session, stdio ignored) and writes its pid to PIDFILE
//   --marker FILE                 writes {pid, ppid, pgid, cwd, envNames} at start: environment NAMES only, never values
//   --list-changed                advertises tools.listChanged; change_tools then sends notifications/tools/list_changed
//   --tools FILE                  a JSON array of tool definitions appended to the built-in ones (see FakeTool)
//   --era legacy|modern|dual      (Stage 9.6f) which MCP revisions it speaks (default legacy): modern is 2026-07-28 only
//                                 (initialize answers -32022 naming the versions, every request must carry the
//                                 per-request _meta; server/discover, subscriptions/listen), dual speaks both
//   --exit-on-initialize          (Stage 9.6f) exits 1 right after answering initialize with an error (an rmcp server)
//   --methods FILE                (Stage 9.6f) appends every request's method to FILE, one per line
//   --stdin-gone-on-init MS       (Stage 10.4x) at initialize closes its stdin (the client's next write fails: EPIPE), answers,
//                                 then exits 3 after MS milliseconds: a write that fails before the exit lands
// Tools: echo{text} -> text; env_has{name} -> "yes" / "no" (never the value); sleep{ms} (answers "slept"; a
// notifications/cancelled for it drops the answer); big{bytes} -> that many "x"; fail -> isError; stderr{text} -> writes
// the text to stderr; image -> a 1x1 PNG; change_tools -> echo's description changes and a tool "added" appears.
// Without --ignore-sigterm the end of stdin ends it (exit 0).
import { appendFileSync, closeSync, readFileSync, renameSync, writeFileSync } from "node:fs";

/**
 * A tool from --tools FILE (or linkedFake / fakeMcpHttp): its definition, and optionally the canned CallToolResult a
 * call answers. A tool with an outputSchema should give a `result` with structuredContent (the SDK checks it). Without
 * `result`: a built-in name keeps its behaviour, any other name answers "called <name> <arguments JSON>". Definitions
 * are listed as given: two with one name are both listed (the duplicate-name tests); a call takes the first.
 */
export type FakeTool = {
  name: string;
  title?: string;
  description?: string;
  inputSchema?: Record<string, unknown>;
  outputSchema?: Record<string, unknown>;
  annotations?: Record<string, unknown>;
  result?: Record<string, unknown>;
};

export type FakeOptions = {
  name?: string;
  version?: string;
  instructions?: string;
  listChanged?: boolean;
  failInit?: boolean;
  slowInitMs?: number;
  /** Tools listed after the built-in ones. */
  tools?: FakeTool[];
  /** Where the stderr tool writes (default: process.stderr). */
  stderr?: (text: string) => void;
  /** Sends a server notification (change_tools' list_changed). */
  notify?: (msg: Record<string, unknown>) => void;
  /** The environment env_has reads (default: process.env). */
  env?: Record<string, string | undefined>;
  /**
   * (Stage 9.6f) The MCP revisions it speaks: "legacy" (initialize only, the default), "modern" (2026-07-28 only:
   * initialize answers -32022, each request needs the per-request _meta) or "dual" (both; the _meta picks).
   */
  era?: FakeEra;
};
export type FakeEra = "legacy" | "modern" | "dual";
/** (Stage 9.6f) The stateless revision and its per-request _meta keys. */
export const MODERN = "2026-07-28";
const PV_KEY = "io.modelcontextprotocol/protocolVersion", SUB_KEY = "io.modelcontextprotocol/subscriptionId";
/**
 * (Stage 9.6f) Where a subscriptions/listen's notifications go (its own stream: a stdio line, an HTTP POST's event
 * stream): `send` one message, `end` the stream (after a graceful result, or a cancel).
 */
export type FakeSink = { send(msg: Record<string, unknown>): void; end?(): void };

/** A 1x1 PNG (89 50 4E 47 ...). */
export const FAKE_PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";

const obj = (properties: Record<string, unknown> = {}, required: string[] = []) => ({ type: "object", properties, ...(required.length ? { required } : {}) });
const builtins = (changed: boolean): FakeTool[] => [
  { name: "echo", description: changed ? "Echoes the text back (changed)" : "Echoes the text back", inputSchema: obj({ text: { type: "string" } }, ["text"]), annotations: { readOnlyHint: true } },
  { name: "env_has", description: "Says whether an environment variable is set (never its value)", inputSchema: obj({ name: { type: "string" } }, ["name"]) },
  { name: "sleep", description: "Waits ms milliseconds", inputSchema: obj({ ms: { type: "number" } }, ["ms"]) },
  { name: "big", description: "Answers that many bytes of text", inputSchema: obj({ bytes: { type: "number" } }, ["bytes"]) },
  { name: "fail", description: "Answers an error result", inputSchema: obj() },
  { name: "stderr", description: "Writes the text to stderr", inputSchema: obj({ text: { type: "string" } }, ["text"]) },
  { name: "image", description: "Answers a 1x1 PNG", inputSchema: obj() },
  { name: "change_tools", description: "Changes the tool list", inputSchema: obj(), annotations: { destructiveHint: true } },
  ...(changed ? [{ name: "added", description: "A tool change_tools added", inputSchema: obj() }] : []),
];
/** (Stage 9.6f) A server of the stateless revision also ends its listen streams gracefully on request. */
const modernTools = (): FakeTool[] => [{ name: "end_listens", description: "Ends every subscriptions/listen stream gracefully", inputSchema: obj() }];
const BUILTIN = new Set([...builtins(true), ...modernTools()].map((t) => t.name));

const text = (t: string, isError = false) => ({ content: [{ type: "text", text: t }], ...(isError ? { isError: true } : {}) });
const err = (id: unknown, code: number, message: string) => ({ jsonrpc: "2.0", id, error: { code, message } });

/**
 * The fake server's logic, transport-free: handle(msg) answers a request (a response object, or undefined when a
 * cancel dropped it) and returns undefined at once for a notification.
 */
export function fakeMcpServer(o: FakeOptions = {}) {
  let changed = false;
  const cancels = new Map<unknown, () => void>();
  const era = o.era ?? "legacy";
  /** Every request's method, in order (the tests check what a client sent). */
  const seen: string[] = [];
  /** (Stage 9.6f) Open subscriptions/listen streams by request id: their filter and sink. */
  const listens = new Map<unknown, { tools: boolean; sink: FakeSink }>();
  const endListen = (id: unknown, graceful: boolean) => {
    const l = listens.get(id);
    if (!l) return;
    listens.delete(id);
    if (graceful) l.sink.send({ jsonrpc: "2.0", id, result: { resultType: "complete", _meta: { [SUB_KEY]: id } } });
    l.sink.end?.();
  };
  const list = () => [...builtins(changed), ...(o.era && o.era !== "legacy" ? modernTools() : []), ...(o.tools ?? [])].map(({ result: _r, ...def }) => ({ inputSchema: obj(), ...def }));
  const call = async (id: unknown, name: string, args: any): Promise<Record<string, unknown> | undefined> => {
    const own = (o.tools ?? []).find((t) => t.name === name);
    if (own?.result) return own.result;
    if (!BUILTIN.has(name) || (name === "added" && !changed)) return own ? text(`called ${name} ${JSON.stringify(args ?? {})}`) : undefined;
    switch (name) {
      case "echo": return typeof args?.text === "string" ? text(args.text) : text("echo needs text", true);
      case "env_has": return text((o.env ?? process.env)[String(args?.name)] !== undefined ? "yes" : "no");
      case "sleep": {
        const done = await new Promise<boolean>((resolve) => {
          const t = setTimeout(() => resolve(true), Math.max(0, Number(args?.ms) || 0));
          cancels.set(id, () => { clearTimeout(t); resolve(false); });
        });
        cancels.delete(id);
        return done ? text("slept") : undefined;
      }
      case "big": return text("x".repeat(Math.max(0, Number(args?.bytes) || 0)));
      case "fail": return text("failed on purpose", true);
      case "stderr": (o.stderr ?? ((t) => process.stderr.write(`${t}\n`)))(String(args?.text ?? "")); return text("ok");
      case "image": return { content: [{ type: "image", data: FAKE_PNG, mimeType: "image/png" }] };
      case "change_tools":
        changed = true;
        if (o.listChanged) o.notify?.({ jsonrpc: "2.0", method: "notifications/tools/list_changed" });
        // (Stage 9.6f) on the stateless revision only the listen streams that asked for it hear the change
        for (const [lid, l] of listens) if (l.tools) l.sink.send({ jsonrpc: "2.0", method: "notifications/tools/list_changed", params: { _meta: { [SUB_KEY]: lid } } });
        return text("changed");
      case "end_listens":
        for (const lid of [...listens.keys()]) endListen(lid, true);
        return text("ended");
      default: return text("added");
    }
  };
  /** (Stage 9.6f) A result to a request of the stateless revision says it is complete (`resultType`, required there). */
  async function handle(msg: any, sink?: FakeSink): Promise<Record<string, unknown> | undefined> {
    const r: any = await answer(msg, sink);
    const res = r?.result;
    if (!res || typeof res !== "object" || Array.isArray(res) || msg?.params?._meta?.[PV_KEY] !== MODERN || "resultType" in res) return r;
    // (a list there is cacheable: SEP-2549's ttlMs and cacheScope are required; 0 = never served from a cache)
    const cacheable = msg.method === "tools/list" || msg.method === "server/discover" ? { ttlMs: 0, cacheScope: "public" } : {};
    return { ...r, result: { ...res, resultType: "complete", ...cacheable } };
  }
  async function answer(msg: any, sink?: FakeSink): Promise<Record<string, unknown> | undefined> {
    if (msg?.id === undefined) {
      if (msg?.method === "notifications/cancelled") { cancels.get(msg.params?.requestId)?.(); endListen(msg.params?.requestId, false); }
      return undefined;
    }
    const { id, method, params } = msg;
    seen.push(String(method));
    // (Stage 9.6f) the stateless revision: the request names its version in _meta (a modern server needs it on every
    // request; a dual one serves such a request statelessly)
    const pv = params?._meta?.[PV_KEY];
    if (method === "initialize" && era === "modern") {
      return { jsonrpc: "2.0", id, error: { code: -32022, message: `fake-mcp speaks ${MODERN} only`, data: { supported: [MODERN], requested: params?.protocolVersion ?? null } } };
    }
    if (era !== "legacy" && method !== "initialize" && (era === "modern" || pv !== undefined) && pv !== MODERN) {
      return { jsonrpc: "2.0", id, error: { code: -32022, message: "Unsupported protocol version", data: { supported: [MODERN], requested: pv ?? null } } };
    }
    if (era !== "legacy" && method === "server/discover") {
      return { jsonrpc: "2.0", id, result: {
        supportedVersions: [MODERN],
        capabilities: { tools: { listChanged: !!o.listChanged } },
        ...(o.instructions !== undefined ? { instructions: o.instructions } : {}),
        _meta: { "io.modelcontextprotocol/serverInfo": { name: o.name ?? "fake-mcp", version: o.version ?? "0.0.0" } },
      } };
    }
    if (era !== "legacy" && method === "subscriptions/listen" && sink) {
      const f = params?.notifications ?? {};
      const tools = !!f.toolsListChanged && !!o.listChanged;
      listens.set(id, { tools, sink });
      sink.send({ jsonrpc: "2.0", method: "notifications/subscriptions/acknowledged", params: { notifications: tools ? { toolsListChanged: true } : {}, _meta: { [SUB_KEY]: id } } });
      return undefined; // the stream stays open: the result only ends it (end_listens)
    }
    if (method === "initialize") {
      if (o.slowInitMs) await Bun.sleep(o.slowInitMs);
      if (o.failInit) return err(id, -32603, "fake-mcp: initialize refused");
      return { jsonrpc: "2.0", id, result: {
        protocolVersion: params?.protocolVersion ?? "2025-06-18",
        capabilities: { tools: { listChanged: !!o.listChanged } },
        serverInfo: { name: o.name ?? "fake-mcp", version: o.version ?? "0.0.0" },
        ...(o.instructions !== undefined ? { instructions: o.instructions } : {}),
      } };
    }
    if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
    if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: list() } };
    if (method === "tools/call") {
      const r = await call(id, String(params?.name), params?.arguments);
      if (r === undefined) return params?.name === "sleep" ? undefined : err(id, -32602, `unknown tool ${String(params?.name)}`); // a cancelled sleep: no answer
      return { jsonrpc: "2.0", id, result: r };
    }
    return err(id, -32601, `method not found: ${String(method)}`);
  }
  return { handle, tools: list, seen, listens: () => listens.size };
}

const VALUED = new Set(["--name", "--version", "--instructions", "--stderr", "--stderr-flood", "--stdout-junk", "--line-bytes", "--crash-after", "--slow-init", "--grandchild", "--marker", "--tools", "--era", "--methods", "--stdin-gone-on-init"]);
const BOOLEAN = new Set(["--fail-init", "--exit-before-init", "--ignore-sigterm", "--list-changed", "--exit-on-initialize"]);

/** Parses the argv flags (an unknown flag or a missing value throws). */
export function parseFakeFlags(argv: string[]): Record<string, string | true> {
  const f: Record<string, string | true> = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (BOOLEAN.has(a)) f[a] = true;
    else if (VALUED.has(a) && i + 1 < argv.length) f[a] = argv[++i]!;
    else throw new Error(`fake-mcp: unknown flag or missing value: ${a}`);
  }
  return f;
}

/**
 * (Stage 10.6aq) A start record written beside its path and renamed over it: a test that reads the path sees no file or
 * the whole record, never an empty or half-written one — writeFileSync truncates the path first, and a fake killed
 * between that and its write (a start a test stops at once) left an empty marker ("JSON Parse error: Unexpected EOF").
 * The temporary name ends in `.tmp`, not `.json` (tests list their marker folders by `.json`).
 */
function landWhole(path: string, data: string) {
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

async function main(argv: string[]) {
  let f: Record<string, string | true>;
  try { f = parseFakeFlags(argv); } catch (e) { process.stderr.write(`${(e as Error).message}\n`); process.exit(2); }
  const num = (k: string) => Number(f[k] ?? 0);
  // stdout is written in order, one write at a time (big lines included)
  let out: Promise<void> = Promise.resolve();
  const write = (line: string) => (out = out.then(() => new Promise<void>((r) => { process.stdout.write(`${line}\n`, () => r()); })));
  if (f["--ignore-sigterm"]) process.on("SIGTERM", () => {});
  if (typeof f["--marker"] === "string") {
    // (Stage 10.5f) from ps, not /proc/self/stat: the same on macOS
    const pgid = Number(Bun.spawnSync(["/bin/ps", "-o", "pgid=", "-p", String(process.pid)]).stdout.toString().trim());
    landWhole(f["--marker"], JSON.stringify({ pid: process.pid, ppid: process.ppid, pgid, cwd: process.cwd(), envNames: Object.keys(process.env).sort() }));
  }
  if (typeof f["--grandchild"] === "string") {
    // (Stage 10.5f) /bin/sleep: macOS has no /usr/bin/sleep (the Mac smoke runs this fixture)
    const g = Bun.spawn(["/bin/sleep", "600"], { detached: true, stdin: "ignore", stdout: "ignore", stderr: "ignore" });
    g.unref();
    landWhole(f["--grandchild"], String(g.pid));
  }
  if (typeof f["--stderr"] === "string") process.stderr.write(`${f["--stderr"]}\n`);
  for (let i = 0; i < num("--stderr-flood"); i++) process.stderr.write(`fake-mcp stderr flood ${i} ${"x".repeat(80)}\n`);
  for (let i = 0; i < num("--stdout-junk"); i++) write(`fake-mcp banner line ${i}`);
  if (f["--line-bytes"] !== undefined) {
    const head = '{"jsonrpc":"2.0","method":"notifications/message","params":{"level":"info","data":"', tail = '"}}';
    write(head + "x".repeat(Math.max(0, num("--line-bytes") - head.length - tail.length)) + tail);
  }
  if (f["--exit-before-init"]) { await out; process.exit(3); }
  const tools: FakeTool[] = typeof f["--tools"] === "string" ? JSON.parse(readFileSync(f["--tools"], "utf8")) : [];
  const server = fakeMcpServer({
    name: f["--name"] as string | undefined, version: f["--version"] as string | undefined,
    instructions: f["--instructions"] as string | undefined, listChanged: !!f["--list-changed"], failInit: !!f["--fail-init"],
    slowInitMs: num("--slow-init"), tools, notify: (m) => void write(JSON.stringify(m)),
    era: (f["--era"] as FakeEra | undefined) ?? "legacy",
  });
  const methodsFile = typeof f["--methods"] === "string" ? f["--methods"] : undefined;
  const sink: FakeSink = { send: (m) => void write(JSON.stringify(m)) };
  const crashAfter = f["--crash-after"] === undefined ? Infinity : num("--crash-after");
  let initialized = false, answered = 0, stdinGone = false;
  const pending = new Set<Promise<void>>();
  const onLine = async (line: string) => {
    if (!line.trim()) return;
    let msg: any;
    try { msg = JSON.parse(line); } catch { process.stderr.write("fake-mcp: a line that is not JSON\n"); return; }
    if (msg?.id !== undefined && msg.method !== undefined) {
      if (methodsFile) appendFileSync(methodsFile, `${msg.method}\n`);
      if (msg.method === "initialize") initialized = true;
      else if (initialized && answered++ >= crashAfter) { await out; process.exit(1); }
      if (msg.method === "initialize" && f["--stdin-gone-on-init"] !== undefined) {
        stdinGone = true;
        closeSync(0);
        const r = await server.handle(msg, sink);
        if (r) write(JSON.stringify(r));
        await out;
        await Bun.sleep(num("--stdin-gone-on-init"));
        process.exit(3);
      }
    }
    const r = await server.handle(msg, sink);
    if (r) write(JSON.stringify(r));
    if (r && "error" in r && msg?.method === "initialize" && f["--exit-on-initialize"]) { await out; process.exit(1); }
  };
  const dec = new TextDecoder();
  let buf = "";
  try {
    for await (const chunk of Bun.stdin.stream()) {
      buf += dec.decode(chunk, { stream: true });
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) { const line = buf.slice(0, nl).replace(/\r$/, ""); buf = buf.slice(nl + 1);
        const p = onLine(line).finally(() => pending.delete(p)); pending.add(p); }
    }
  } catch (e) { if (!stdinGone) throw e; }
  if (stdinGone) { await new Promise(() => {}); return; } // (--stdin-gone-on-init: its initialize line exits)
  if (f["--ignore-sigterm"]) { setInterval(() => {}, 1 << 30); return; }
  // stdin ended: answer what is in flight (a long sleep is not waited for), then exit
  await Promise.race([Promise.all(pending), Bun.sleep(2000)]);
  await out;
  process.exit(0);
}

if (import.meta.main) await main(Bun.argv.slice(2));
