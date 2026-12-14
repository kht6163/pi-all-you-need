// Stage 11.4q (AU3 #3, #7): a language server's ends, in process (a fake backend and process, no project runner).
//  - a stop (a person's Stop, a removed project, the switch turned off) while the server is still starting — its binary
//    or bundle on the way, its spawn under way — ends the process that start then spawns (it ran on with no owner: the
//    stop saw no process and only marked the instance stopped); the next use starts it again.
//  - the documents a server holds open are at most MAX_OPEN_DOCS: the least recently used one is closed (didClose) for a
//    new one (they stayed open for the server's whole life, each one more for it to check after every edit).
// Run:
//   bun run t tests/lsp-ends.test.ts
import { describe, expect, setDefaultTimeout, test } from "bun:test";
import { LspClient } from "../src/lsp/client.ts";
import { LspInstance, MAX_OPEN_DOCS } from "../src/lsp/manager.ts";
import { poll } from "./helpers/poll.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

const enc = new TextEncoder(), dec = new TextDecoder();
const def: any = { id: "fake", name: "fake-ls", exts: {}, bundled: false, binary: "rust-analyzer", start: () => ({ argv: ["fake-ls"], init: {} }) };

/** A fake server process: answers initialize, records every message it is sent. */
function fakeProc() {
  let exit!: (c: number | null) => void, out!: ReadableStreamDefaultController<Uint8Array>;
  const exited = new Promise<number | null>((r) => { exit = r; });
  const got: any[] = [];
  let kills = 0;
  const proc = {
    pid: 1, end() {}, kill() { kills++; exit(null); },
    write(b: Uint8Array) {
      const msg = JSON.parse(dec.decode(b).split("\r\n\r\n")[1]!);
      got.push(msg);
      if (msg.method !== "initialize" && msg.method !== "shutdown") return;
      const body = JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: msg.method === "initialize" ? { capabilities: {} } : null });
      out.enqueue(enc.encode(`Content-Length: ${enc.encode(body).length}\r\n\r\n${body}`));
    },
    stdout: new ReadableStream<Uint8Array>({ start(c) { out = c; } }),
    stderr: new ReadableStream<Uint8Array>({ start(c) { c.close(); } }),
    exited: exited.finally(() => { try { out.close(); } catch {} }),
  };
  return { proc, got, kills: () => kills, exit };
}

describe("(Stage 11.4q, AU3 #3) a stop while the server is starting", () => {
  test("the binary still on its way: the process spawned after the stop is killed, the instance stays stopped; the next use starts it", async () => {
    let arrive!: (p: string) => void, asked = 0;
    const procs: ReturnType<typeof fakeProc>[] = [];
    const backend: any = {
      kind: "ssh", pathKind: async () => "missing",
      lspBinary: () => { asked++; return asked === 1 ? new Promise<string>((r) => { arrive = r; }) : Promise.resolve("/x/fake-ls"); },
      spawn: async () => { const f = fakeProc(); procs.push(f); return f.proc; },
    };
    const i = new LspInstance("k", { id: "p1", path: "/p" }, backend, def, () => {});
    const first = i.ready().then(() => "running", (e: Error) => e.message);
    await poll("the binary asked for", () => asked === 1);
    await i.stop(); // (Settings > LSP's Stop, a removed project, the switch off)
    arrive("/x/fake-ls");
    expect(await first).toBe("fake-ls did not start");
    expect([procs.length, procs[0]!.kills(), i.status().state, i.proc]).toEqual([1, 1, "stopped", undefined]);
    await i.ready(); // (the next use)
    expect([procs.length, procs[1]!.kills(), i.status().state]).toEqual([2, 0, "running"]);
  });

  test("the spawn itself under way: its process is killed when it comes", async () => {
    let spawned!: () => void;
    const f = fakeProc();
    const backend: any = { kind: "local", pathKind: async () => "missing", lspBinary: async () => "/x/fake-ls", spawn: () => new Promise((r) => { spawned = () => r(f.proc); }) };
    const i = new LspInstance("k", { id: "p1", path: "/p" }, backend, def, () => {});
    const first = i.ready().catch(() => undefined);
    await poll("the spawn under way", () => spawned !== undefined);
    await i.stop();
    spawned();
    await first;
    expect([f.kills(), i.status().state, f.got.length]).toEqual([1, "stopped", 0]); // (no initialize sent)
  });
});

// (Stage 11.4r, AU3 #13: a message's chunks are joined once, when it is all here) the frames however they are cut
test("the client reads the server's frames cut anywhere: a header across chunks, a body over many, several in one chunk", () => {
  const got: any[] = [], broken: string[] = [];
  const c = new LspClient({ write() {}, end() {} }, { onNotify: (_m, p) => got.push(p.n), onRequest() {}, onBroken: (w) => broken.push(w) });
  const frame = (n: number, pad = "") => { const b = JSON.stringify({ jsonrpc: "2.0", method: "x", params: { n, pad } }); return `Content-Length: ${enc.encode(b).length}\r\n\r\n${b}`; };
  const all = enc.encode(frame(1) + frame(2, "é".repeat(70_000)) + frame(3) + frame(4) + frame(5, "z".repeat(9000)));
  for (const size of [1, 7, 4096, 65536, all.length]) {
    got.length = 0;
    for (let i = 0; i < all.length; i += size) c.data(all.subarray(i, i + size));
    expect(got).toEqual([1, 2, 3, 4, 5]);
  }
  expect(broken).toEqual([]);
  c.data(enc.encode("Content-Length: 2\r\n\r\n{]"));
  expect(broken).toEqual(["a body that is not JSON"]);
});

describe("(Stage 11.4q, AU3 #7) the open documents", () => {
  test(`at most MAX_OPEN_DOCS (${MAX_OPEN_DOCS}): the least recently used one is closed for a new one`, async () => {
    const f = fakeProc();
    const backend: any = {
      kind: "local", pathKind: async () => "missing", lspBinary: async () => "/x/fake-ls", spawn: async () => f.proc,
      fs: { call: async (_m: string, [p]: [string]) => ({ ok: true, value: `text of ${p}` }) },
    };
    const i = new LspInstance("k", { id: "p1", path: "/p" }, backend, def, () => {});
    const path = (n: number) => `/p/f${n}.rs`;
    for (let n = 0; n < MAX_OPEN_DOCS; n++) await i.sync(path(n), "rust");
    await i.sync(path(0), "rust"); // (used again: now the most recent)
    await i.sync(path(MAX_OPEN_DOCS), "rust");
    const closed = () => f.got.filter((m) => m.method === "textDocument/didClose").map((m) => m.params.textDocument.uri);
    expect([i.docs.size, i.status().openDocs, closed()]).toEqual([MAX_OPEN_DOCS, MAX_OPEN_DOCS, ["file:///p/f1.rs"]]);
    expect(i.docs.has("file:///p/f0.rs")).toBe(true);
    // a closed one used again: opened again (its text sent whole), the next least recent closed
    const r = await i.sync(path(1), "rust");
    expect([r.changed, closed()]).toEqual([true, ["file:///p/f1.rs", "file:///p/f2.rs"]]);
    expect(f.got.filter((m) => m.method === "textDocument/didOpen" && m.params.textDocument.uri === "file:///p/f1.rs").length).toBe(2);
  });
});
