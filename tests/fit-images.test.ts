// Tool results' images fitted to the model (Stage 10.4h, D491; pi-durable's createFitImagesExtension, src/read-images.ts
// resultImagesExtension): an in-process openAgent with a fake MCP source (the fixture's fakeMcpServer over the SDK's
// InMemoryTransport, as tests/mcp-agent.test.ts) and the stub model, the server's real image processor (pi-images).
// What the model gets is read twice: the stored tool result (pi-durable's appendToolResult: the stored message is
// exactly what the next request carries) and the stub's answer to that request ("tool finished: <the result's text>",
// src/stub-models.ts), which echoes the note the request held. Covered:
// - a 3000x3000 PNG from an MCP tool comes back at most 2000 px, at most 2 MiB of base64, with "[info] Resized from";
// - a PNG whose data is broken (its header and magic fine: past checkImage) is left out with a note;
// - code mode: a script's nested call of an MCP tool the model is not offered, its big image fitted on the outer result;
// - any tool's: a 1280x4000 image (the design tool's tallest screenshot) a script's image() made comes back 640x2000;
// - the order: fit-images is selected before piayn (its afterTool masks what fit-images wrote: a processor's error
//   naming a known secret reaches the model [REDACTED]);
// - a small PNG is stored byte for byte, without a note.
// No network, no MCP process, no real model. Run: bun test tests/fit-images.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import { Client, InMemoryTransport } from "@modelcontextprotocol/client";
import * as A from "../src/agent.ts";
import { effectiveServers } from "../src/mcp/config.ts";
import { createToolCache } from "../src/mcp/tool-cache.ts";
import { personRequest, type McpToolSource } from "../src/mcp/tools.ts";
import { MCP_LIMIT_DEFAULTS, type McpDoc, type McpServer } from "../src/mcp/types.ts";
import { registerSecret } from "../src/mask.ts";
import { imageHeaderSize } from "../src/read-images.ts";
import { MODEL_IMAGE_MAX_B64 } from "../src/upload.ts";
import { cleanEnv, TAG, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";
import { fakeMcpServer, type FakeTool } from "./fixtures/fake-mcp.ts";

cleanEnv();
const ctx = A.context;
const tmp = tmpHome("piayn-fit-images-");
const SECRET = `fit-images-known-secret-${TAG}-7c2e`;
registerSecret(SECRET, "fit-images test secret");

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
/** A gray PNG of w x h (a gradient, deflated); `broken`: its IDAT is not deflate data (the header still says w x h). */
function png(w: number, h: number, broken = false): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const raw = Buffer.alloc((w + 1) * h);
  if (!broken) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (x + y) & 0xff;
  const idat = broken ? Buffer.from("this is not deflate data at all, the decoder must give up on it").fill(0x5a, 0, 8) : deflateSync(raw);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr), chunk("IDAT", idat), chunk("IEND", Buffer.alloc(0))]);
}
const b64 = (b: Buffer) => b.toString("base64");
const BIG = b64(png(3000, 3000)), BROKEN = b64(png(640, 480, true)), SMALL = b64(png(800, 600)), TALL = b64(png(1280, 4000));
const imageTool = (name: string, data: string): FakeTool => ({ name, inputSchema: { type: "object" }, result: { content: [{ type: "text", text: `${name} took a screenshot` }, { type: "image", data, mimeType: "image/png" }] } });

// ---- a fake manager: one project server with the image tools (tests/mcp-agent.test.ts fakeSource, trimmed)
const P = `pfit${TAG.replace(/[^a-z0-9]/g, "").slice(0, 7).padEnd(7, "x")}`; // (src/projects.ts PROJECT_ID: p + 10)
const srv: McpServer = {
  id: "mfit0001abc", name: "fit", scope: "project", projectId: P, transport: "stdio", enabled: true,
  stdio: { launch: { kind: "command", command: "/usr/local/bin/bun", args: [] }, env: [], passEnv: [], cwd: "neutral", allowInstallScripts: false, allowBuild: false, allowRepoHooks: false, reachesHome: false, resolved: {} },
  install: { seq: 0 }, limits: { ...MCP_LIMIT_DEFAULTS }, tools: { exposure: "auto", disabled: [] },
  instructions: true, maskPatterns: true, createdAt: 0, updatedAt: 0, rev: 1,
} as McpServer;
const TOOLS = [imageTool("shot_big", BIG), imageTool("shot_broken", BROKEN), imageTool("shot_small", SMALL)];
const logs: string[] = [];
const cache = createToolCache({ root: join(tmp, "home"), log: (l) => logs.push(l) });
const doc: McpDoc = { version: 1, servers: [srv], projects: {}, runtimes: {} };
let client: Client | undefined;
const configFns = new Set<() => void>();
async function connect(): Promise<Client> {
  const [ct, st] = InMemoryTransport.createLinkedPair();
  const fake = fakeMcpServer({ stderr: () => {}, tools: TOOLS, notify: (m) => void st.send(m as any) });
  st.onmessage = (m: any) => { void fake.handle(m).then((r) => r && st.send(r as any)).catch(() => {}); };
  await st.start();
  const c = new Client({ name: "test", version: "1" }, { capabilities: {} });
  await c.connect(ct);
  return c;
}
const source: McpToolSource = {
  effective: (p) => effectiveServers(doc, p, true).map((e) => ({ ...e, status: { config: "ok" } })),
  cachedTools: (id) => cache.get(id),
  acquire: async () => (client ??= await connect()),
  instancesOf: () => [],
  onToolsChanged: () => () => {},
  onConfigChange: (fn) => { configFns.add(fn); return () => configFns.delete(fn); },
  refreshTools: async () => {},
} as McpToolSource;

// ---- the agents: the server's processor; one whose processor fails naming a known secret
type Opened = Awaited<ReturnType<typeof A.openAgent>>;
let mode: any = "off";
const dir = join(tmp, "ws");
mkdirSync(dir, { recursive: true });
let agent: Opened, failing: Opened;
const open = async (db: string, o: Partial<Parameters<typeof A.openAgent>[0]> = {}) => {
  const a = await A.openAgent({ stub: true, dbPath: join(tmp, db), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: (...x: unknown[]) => { logs.push(x.join(" ")); }, codeMode: () => mode, mcp: source, mcpSyncMs: 10, ...o });
  a.harness.resume();
  return a;
};
beforeAll(async () => {
  const c = (client = await connect());
  cache.record(srv.id, srv.name, (await c.listTools()).tools, c.getInstructions());
  agent = await open("a.sqlite");
  failing = await open("b.sqlite", { readImages: { prepare: async () => { throw new Error(`the decoder choked on ${SECRET}`); } } });
  for (const fn of configFns) fn(); // the manager's seed: the project's tools installed
  for (const a of [agent, failing]) for (let i = 0; i < 200 && !a.mcp!.installed(P); i++) await Bun.sleep(10);
}, 60_000);
afterAll(async () => {
  for (const a of [agent, failing]) { await a?.harness.close(ctx).catch(() => {}); await a?.codemode.close().catch(() => {}); }
  await client?.close().catch(() => {});
});

const session = (a: Opened = agent) => A.createSession(a, { id: P, path: dir });
/** One person's message, its answer done: the stub's last answer (its reply to the tool result's request) and the stored result's content. */
async function run(c: any, text: string, a: Opened = agent): Promise<{ answer: string; content: any[] }> {
  await A.sendMessage(c, text, { requestId: personRequest(), whenBusy: "steer", choose: a.chooseNext });
  await c.waitForIdle(ctx);
  let cursor: any, last: any, answer = "";
  do {
    const page = await c.entries({}, 200, cursor, ctx);
    for (const e of page.items ?? []) {
      if (e.kind === "pi.tool-result") last ??= e; // (newest first)
      const m = e.model?.[0];
      if (m?.role === "assistant" && !answer) answer = (m.content ?? []).filter((p: any) => p?.type === "text").map((p: any) => p.text).join("");
    }
    cursor = page.next;
  } while (cursor);
  return { answer, content: last?.model?.[0]?.content ?? [] };
}
const images = (content: any[]) => content.filter((p) => p?.type === "image");
const text = (content: any[]) => content.filter((p) => p?.type === "text").map((p) => p.text).join("\n");
const size = (img: any) => imageHeaderSize(Buffer.from(img.data, "base64"), img.mimeType);

describe("tool results' images, fitted before they are stored (D491)", () => {
  test("an MCP tool's 3000x3000 PNG: at most 2000 px and 2 MiB of base64, the note in the next request; a small one as it is", async () => {
    const c: any = await session();
    const r = await run(c, `STUB_TOOL:mcp__fit__shot_big {}`);
    const [img] = images(r.content);
    expect(img).toBeDefined();
    const s = size(img)!;
    expect([Math.max(s.width, s.height) <= 2000, img.data.length <= MODEL_IMAGE_MAX_B64]).toEqual([true, true]);
    expect(text(r.content)).toContain("<harness>\n[info] ");
    expect(text(r.content)).toContain("Resized from 3000x3000 to ");
    expect(r.answer).toContain("Resized from 3000x3000"); // the request the stub answered carried it
    const small = await run(c, `STUB_TOOL:mcp__fit__shot_small {}`);
    expect(images(small.content).map((i) => [i.data === SMALL, i.mimeType])).toEqual([[true, "image/png"]]);
    expect(text(small.content)).not.toContain("<harness>");
  }, 60_000);

  test("a PNG whose data is broken (its magic and header fine) is left out with a note", async () => {
    const c: any = await session();
    const r = await run(c, `STUB_TOOL:mcp__fit__shot_broken {}`);
    expect(images(r.content)).toEqual([]);
    expect(text(r.content)).toContain("[info] An image (image/png) cannot be prepared for the model and was left out");
    expect(r.answer).toContain("was left out");
  }, 60_000);

  test("code mode: a nested call's big image on the script's result, and an image() of the design tool's tallest screenshot, fitted", async () => {
    const c: any = await session();
    try {
      mode = "only"; // the server's tools are not offered: a script's nested images reach the model on its result
      const r = await run(c, `STUB_CODE:await tools.mcp__fit__shot_big({}); text("called");`);
      const [img] = images(r.content);
      expect(img).toBeDefined();
      expect(Math.max(size(img)!.width, size(img)!.height)).toBeLessThanOrEqual(2000);
      expect(text(r.content)).toContain("Resized from 3000x3000");
      const t = await run(c, `STUB_CODE:image({ type: "image", data: ${JSON.stringify(TALL)}, mimeType: "image/png" });`);
    expect(images(t.content).map(size)).toEqual([{ width: 640, height: 2000 }]);
      expect(text(t.content)).toContain("Resized from 1280x4000 to 640x2000. Multiply coordinates by 2.00");
    } finally { mode = "off"; }
  }, 60_000);

  test("fit-images is selected before piayn: piayn's masking sees its note (a processor's error naming a known secret)", async () => {
    maskingOn();
    const c: any = await session(failing);
    const names = (await c.agent(ctx)).extensions.map((e: any) => e.name);
    expect(names.indexOf("fit-images")).toBeGreaterThan(-1);
    expect(names.indexOf("fit-images")).toBeLessThan(names.indexOf("piayn"));
    const r = await run(c, `STUB_TOOL:mcp__fit__shot_big {}`, failing);
    expect(images(r.content)).toEqual([]);
    expect(text(r.content)).toContain("left out: the decoder choked on [REDACTED]");
    expect(JSON.stringify(r.content) + r.answer).not.toContain(SECRET);
  }, 60_000);
});
