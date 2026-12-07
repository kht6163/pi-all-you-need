// The read tool's images (Stage 4.9q, D261; src/read-images.ts): the header parser, the bounds of createReadImages
// (an image whose header claims too many pixels is refused before the processor sees it, one that never finishes is
// left after the time limit and the next one gets a new processor, one at a time, the base64 cap passed on), the tools
// without pi-images and Photon (a log line, read as before), and over HTTP with the stub server and the server's real
// processor (pi-images since Stage 9.6e; both processors' policy: tests/image-processor.test.ts): a tall
// screenshot read comes back 2000 high with the "Resized from" note (before: refused), a small BMP as a PNG, a small PNG
// as it is. Run: bun test tests/read-images.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { deflateSync } from "node:zlib";
import type { ImageLimits, ImageProcessor } from "@earendil-works/pi-durable/tools";
import { CodingTools } from "@earendil-works/pi-durable/tools";
import { ServerImages } from "../src/image-processor.ts";
import { createReadImages, createResultImages, imageHeaderSize, READ_IMAGE_MAX_PIXELS, readCodingTools, resultImagesExtension } from "../src/read-images.ts";
import { MODEL_IMAGE_MAX_B64 } from "../src/upload.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-read-images-");

const CRC = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = CRC[(c ^ x) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
};
/** A gray PNG of w x h (8-bit, a gradient), deflated: small on disk however large. `ihdrOnly`: the header alone. */
function png(w: number, h: number, ihdrOnly = false): Buffer {
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  const head = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk("IHDR", ihdr)]);
  if (ihdrOnly) return Buffer.concat([head, chunk("IDAT", deflateSync(Buffer.alloc(1))), chunk("IEND", Buffer.alloc(0))]);
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = (x + y) & 0xff;
  return Buffer.concat([head, chunk("IDAT", deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
}
/** A 24-bit BMP of w x h (bottom-up, or top-down with a negative height). */
function bmp(w: number, h: number, topDown = false): Buffer {
  const row = Math.ceil((w * 3) / 4) * 4, size = 54 + row * h, b = Buffer.alloc(size);
  b.write("BM", 0, "latin1"); b.writeUInt32LE(size, 2); b.writeUInt32LE(54, 10); b.writeUInt32LE(40, 14);
  b.writeInt32LE(w, 18); b.writeInt32LE(topDown ? -h : h, 22); b.writeUInt16LE(1, 26); b.writeUInt16LE(24, 28); b.writeUInt32LE(row * h, 34);
  for (let i = 54; i < size; i++) b[i] = i & 0xff;
  return b;
}
const LIMITS: ImageLimits = { maxWidth: 2000, maxHeight: 2000, maxBytes: 4.5 * 1024 * 1024 };

describe("imageHeaderSize", () => {
  test("PNG, GIF, BMP (both ways up, the old core header), WebP (VP8, VP8L, VP8X), JPEG; a broken header: undefined", () => {
    expect(imageHeaderSize(png(1198, 2626, true), "image/png")).toEqual({ width: 1198, height: 2626 });
    expect(imageHeaderSize(Buffer.from("GIF89a\x20\x03\x58\x02\x00\x00\x00", "latin1"), "image/gif")).toEqual({ width: 800, height: 600 });
    expect([imageHeaderSize(bmp(5, 3), "image/bmp"), imageHeaderSize(bmp(5, 3, true), "image/bmp")]).toEqual([{ width: 5, height: 3 }, { width: 5, height: 3 }]);
    const core = Buffer.alloc(26); core.write("BM", 0, "latin1"); core.writeUInt32LE(12, 14); core.writeUInt16LE(640, 18); core.writeUInt16LE(480, 20);
    expect(imageHeaderSize(core, "image/bmp")).toEqual({ width: 640, height: 480 });
    const webp = (kind: string, fill: (b: Buffer) => void) => { const b = Buffer.alloc(30); b.write("RIFF", 0, "latin1"); b.write("WEBP", 8, "latin1"); b.write(kind, 12, "latin1"); fill(b); return b; };
    expect(imageHeaderSize(webp("VP8 ", (b) => { b.writeUInt16LE(320, 26); b.writeUInt16LE(200, 28); }), "image/webp")).toEqual({ width: 320, height: 200 });
    expect(imageHeaderSize(webp("VP8L", (b) => { b.writeUInt32LE((99) | (49 << 14), 21); }), "image/webp")).toEqual({ width: 100, height: 50 });
    expect(imageHeaderSize(webp("VP8X", (b) => { b.writeUIntLE(4999, 24, 3); b.writeUIntLE(2999, 27, 3); }), "image/webp")).toEqual({ width: 5000, height: 3000 });
    // JPEG: SOI, an APP0 segment, then SOF2 (progressive)
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xc2, 0x00, 0x11, 0x08, 0x0b, 0xb8, 0x0f, 0xa0, 0x03]);
    expect(imageHeaderSize(jpeg, "image/jpeg")).toEqual({ width: 4000, height: 3000 });
    for (const [b, m] of [[Buffer.alloc(10), "image/png"], [Buffer.from([0xff, 0xd8, 0x00, 0x00, 0, 0, 0, 0, 0, 0]), "image/jpeg"], [png(4, 4), "image/tiff"], [Buffer.alloc(20), "image/bmp"]] as const) {
      expect(imageHeaderSize(b, m)).toBeUndefined();
    }
  });
});

describe("createReadImages", () => {
  test("a header over 64 MP (or none) is refused before the processor is even made; the base64 cap is passed on", async () => {
    let made = 0;
    const seen: ImageLimits[] = [];
    const p = createReadImages({ processor: async () => { made++; return { prepare: async (_b, mimeType, limits) => { seen.push(limits); return { data: "AA==", mimeType }; } }; } });
    await expect(p.prepare(png(9000, 9000, true), "image/png", LIMITS)).rejects.toThrow("make a smaller copy with bash first");
    await expect(p.prepare(png(9000, 9000, true), "image/png", LIMITS)).rejects.toThrow(`over the ${READ_IMAGE_MAX_PIXELS / 1e6} megapixels`);
    await expect(p.prepare(Buffer.alloc(12), "image/png", LIMITS)).rejects.toThrow("cannot be read from its header");
    expect(made).toBe(0);
    expect(await p.prepare(png(4, 4, true), "image/png", LIMITS)).toEqual({ data: "AA==", mimeType: "image/png" });
    expect(await p.prepare(png(4, 4, true), "image/png", { ...LIMITS, maxBytes: 1000 })).toEqual({ data: "AA==", mimeType: "image/png" });
    expect([made, seen.map((l) => l.maxBytes)]).toEqual([1, [MODEL_IMAGE_MAX_B64, 1000]]);
  });
  test("one at a time; one that never ends is left after the time limit and the next image gets a new processor", async () => {
    let made = 0, running = 0, most = 0;
    const logs: string[] = [];
    const procs: ImageProcessor[] = [
      { prepare: () => new Promise(() => {}) }, // never answers
      { prepare: async (_b, mimeType) => { running++; most = Math.max(most, running); await Bun.sleep(20); running--; return { data: "BB==", mimeType }; } },
    ];
    const p = createReadImages({ processor: async () => procs[made++]!, timeoutMs: 100, log: (l) => logs.push(l) });
    const img = png(4, 4, true);
    const stuck = p.prepare(img, "image/png", LIMITS);
    const after = [p.prepare(img, "image/png", LIMITS), p.prepare(img, "image/png", LIMITS)];
    await expect(stuck).rejects.toThrow("took over 0 s");
    expect(await Promise.all(after)).toEqual([{ data: "BB==", mimeType: "image/png" }, { data: "BB==", mimeType: "image/png" }]);
    expect([made, most]).toEqual([2, 1]);
    expect(logs.join("\n")).toContain("to prepare; left");
  });
  test("(Stage 10.4h, D491) wording result: what the note says, no 'read that'; past a time-out the next images are refused for as long, then prepared again", async () => {
    let made = 0;
    const logs: string[] = [];
    const procs: ImageProcessor[] = [
      { prepare: () => new Promise(() => {}) }, // never answers
      { prepare: async (_b, mimeType) => ({ data: "CC==", mimeType }) },
    ];
    // (Stage 10.4v) createResultImages: a conversation's processor, a long budget; the stuck image keeps its place
    const p = createResultImages({ processor: async () => procs[made++]!, timeoutMs: 100, log: (l) => logs.push(l) }).processor("A", Date.now() + 60_000, 60_000);
    const refusal = async (x: Promise<unknown>) => { try { await x; return ""; } catch (e) { return (e as Error).message; } };
    expect(await refusal(p.prepare(png(9000, 9000, true), "image/png", LIMITS))).toBe(`This image is 9000x9000 (81.0 megapixels), over the ${READ_IMAGE_MAX_PIXELS / 1e6} megapixels piayn decodes`);
    expect(await refusal(p.prepare(Buffer.alloc(12), "image/png", LIMITS))).toBe("This image's size cannot be read from its header (image/png), so it is not decoded");
    const img = png(4, 4, true);
    expect(await refusal(p.prepare(img, "image/png", LIMITS))).toBe("Preparing this image took over 0 s, so it was left");
    // a result's next images (up to 8): refused at once, nothing decoded, for the time-out's length
    expect(await refusal(p.prepare(img, "image/png", LIMITS))).toBe("An earlier image took over 0 s to prepare, so images are not prepared for a while");
    expect(made).toBe(1);
    await Bun.sleep(150);
    expect(await p.prepare(img, "image/png", LIMITS)).toEqual({ data: "CC==", mimeType: "image/png" });
    expect(logs.join("\n")).toContain("tool result: an image (image/png");
  });
  test("(Stage 10.4h) results' images: none without pi-images and Photon (a log line), else pi-durable's fit-images", () => {
    const logs: string[] = [];
    const none = new ServerImages({ log: () => {}, piImagesPresent: () => false, photonPresent: () => false });
    expect(resultImagesExtension({ log: (l) => logs.push(l), server: none })).toBeUndefined();
    expect(logs).toEqual([expect.stringContaining("tool results' images are not fitted")]);
    expect(resultImagesExtension({ images: false, log: () => {} })).toBeUndefined();
    expect(resultImagesExtension({ log: () => {} })?.name).toBe("fit-images");
  });
  test("without pi-images and Photon: a log line and pi-durable's tools as they were; false: no processor; a given one is bounded too", async () => {
    const logs: string[] = [];
    const none = new ServerImages({ log: () => {}, piImagesPresent: () => false, photonPresent: () => false });
    expect(readCodingTools({ log: (l) => logs.push(l), server: none })).toBe(CodingTools);
    expect(logs).toEqual([expect.stringContaining("read cannot shrink or convert images")]);
    expect(readCodingTools({ images: false, log: () => {} })).toBe(CodingTools);
    const read = (e: any) => e.tools.find((t: any) => t.name === "read");
    // (the read tool says it takes bmp when it has a processor: 5 more characters in the prompt)
    expect(read(readCodingTools({ log: () => {} })).description).toContain("jpg, png, gif, webp, bmp");
    expect(read(CodingTools).description).not.toContain("bmp");
  });
});

// (Stage 10.4v, SR4 S4) results' images per conversation: the extension's afterTool called as pi-durable would (no
// model in the snapshot: the default limits), a processor that answers by the image's width — HANG never (or when
// let go), SLOW after 120 ms, FAST at once (new bytes: the image counts as fitted)
describe("results' images: each conversation its own line and pause, two decodes in the server, one budget per result", () => {
  const [HANG, SLOW, FAST] = [7, 5, 4].map((w) => png(w, 4, true).toString("base64"));
  const pool = () => {
    const held: (() => void)[] = [];
    let running = 0, most = 0;
    const proc: ImageProcessor = {
      prepare: async (bytes, mimeType) => {
        running++; most = Math.max(most, running);
        try {
          const w = imageHeaderSize(bytes, mimeType)!.width;
          if (w === 7) await new Promise<void>((r) => held.push(r));
          if (w === 5) await Bun.sleep(120);
          return { data: "QUJD", mimeType };
        } finally { running--; }
      },
    };
    return { proc, held, most: () => most, running: () => running };
  };
  const after = (ext: any) => ext.hooks[0].handlers.afterTool as (call: unknown, result: unknown, api: unknown, context: unknown) => Promise<any>;
  const api = (conversationId: string) => ({ conversationId, snapshot: async () => undefined, models: { getModel: () => undefined } });
  const shot = (...data: string[]) => ({ output: [{ type: "text", text: "shot" }, ...data.map((d) => ({ type: "image", data: d, mimeType: "image/png" }))] });
  const fitted = (r: any) => (r?.output ?? []).filter((p: any) => p.type === "image" && p.data === "QUJD").length;
  const notes = (r: any) => (r?.diagnostics ?? []).map((d: any) => d.message).join("\n");

  test("one conversation's slow image holds up no other conversation's, and its time-out pauses only its own", async () => {
    const p = pool();
    const fit = after(resultImagesExtension({ images: p.proc, log: () => {}, timeoutMs: 200 } as any));
    const a = fit({}, shot(HANG), api("A"), undefined);
    await Bun.sleep(20);
    const t0 = performance.now();
    expect(fitted(await fit({}, shot(FAST), api("B"), undefined))).toBe(1);
    expect(performance.now() - t0).toBeLessThan(150); // before: behind A's image until its time-out (30 s)
    expect(notes(await a)).toContain("Preparing this image took over 0 s, so it was left");
    expect(notes(await fit({}, shot(FAST), api("A"), undefined))).toContain("An earlier image took over 0 s to prepare");
    expect(fitted(await fit({}, shot(FAST), api("B"), undefined))).toBe(1); // before: B paused too
    for (const r of p.held) r();
  }, 5_000);

  test("a result's images have one time budget in all: past it the rest are left with a note", async () => {
    const p = pool();
    const fit = after(resultImagesExtension({ images: p.proc, log: () => {}, timeoutMs: 300 } as any));
    const r = await fit({}, shot(SLOW, SLOW, SLOW, SLOW, SLOW), api("A"), undefined);
    const left = notes(r).split("The images of this tool result took over 0 s in all, so this one was left").length - 1;
    expect([fitted(r) >= 1, left >= 1, fitted(r) + left]).toEqual([true, true, 5]); // before: all five, 600 ms
  }, 5_000);

  test("at most two result images decode at once in the server, one left after its time-out counted until it ends", async () => {
    const p = pool();
    const fit = after(resultImagesExtension({ images: p.proc, log: () => {}, timeoutMs: 100 } as any));
    const [a, b, c] = await Promise.all(["A", "B", "C"].map((id) => fit({}, shot(HANG), api(id), undefined)));
    expect([notes(a), notes(b)]).toEqual([expect.stringContaining("took over 0 s, so it was left"), expect.stringContaining("took over 0 s, so it was left")]);
    expect(notes(c)).toContain("The server was busy preparing other images, so this one was left");
    expect([p.most(), p.running()]).toEqual([2, 2]); // A's and B's still running: no third worker started
    expect(notes(await fit({}, shot(FAST), api("D"), undefined))).toContain("busy preparing other images");
    for (const r of p.held) r();
    await Bun.sleep(10);
    expect(fitted(await fit({}, shot(FAST), api("D"), undefined))).toBe(1);
  }, 5_000);
});

describe("over HTTP (stub server, the real pi-images worker)", () => {
  let srv: Srv, c: Client, sid: string;
  const ws = () => join(tmp, "home", "workspace");
  beforeAll(async () => {
    srv = await startServer({ home: join(tmp, "home"), seedProject: true });
    c = client(srv.base);
    sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  }, 30_000);
  afterAll(async () => { await srv?.stop(); });
  const readImage = async (name: string) => {
    const [t] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: name })}`, 40_000);
    const r = await fetch(`${srv.base}/api/sessions/${sid}/image/${t.resultEntryId}/0`);
    return { t, status: r.status, mime: r.headers.get("content-type") ?? "", bytes: new Uint8Array(await r.arrayBuffer()) };
  };
  test("a 1198x2626 screenshot comes back 2000 high, with the original size and the scale (before: refused, unsupported_image)", async () => {
    writeFileSync(join(ws(), "tall.png"), png(1198, 2626));
    const { t, status, mime, bytes } = await readImage("tall.png");
    expect([t.status, t.images, status]).toEqual(["done", 1, 200]);
    const size = imageHeaderSize(bytes, mime);
    expect(size?.height).toBe(2000);
    expect(size!.width).toBeLessThan(1198);
    expect(JSON.stringify(t)).toContain("Resized from 1198x2626");
  }, 60_000);
  test("a small BMP comes back a PNG; a small PNG as it is", async () => {
    writeFileSync(join(ws(), "small.bmp"), bmp(6, 4));
    const b = await readImage("small.bmp");
    expect([b.t.status, b.status, b.mime, imageHeaderSize(b.bytes, "image/png")]).toEqual(["done", 200, "image/png", { width: 6, height: 4 }]);
    expect(JSON.stringify(b.t)).toContain("Converted from image/bmp to image/png");
    const small = png(8, 8);
    writeFileSync(join(ws(), "small.png"), small);
    const p = await readImage("small.png");
    expect([p.t.status, p.mime, Buffer.from(p.bytes).equals(small)]).toEqual(["done", "image/png", true]);
    // a small file whose header claims 9000x9000: the call fails with what to do, nothing decoded
    writeFileSync(join(ws(), "bomb.png"), png(9000, 9000, true));
    const [bomb] = await runTools(c, sid, `STUB_TOOL:read ${JSON.stringify({ path: "bomb.png" })}`, 40_000);
    expect([bomb.status, String(bomb.output)]).toEqual(["error", expect.stringContaining("9000x9000 (81.0 megapixels), over the 64 megapixels read decodes: make a smaller copy with bash first")]);
  }, 60_000);
});
