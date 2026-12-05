// The server's image processor (Stage 9.6e, D452; src/image-processor.ts): pi-images by default (pi-durable 1.8.0's
// createNodePiImages: 12 MP JPEG about 0.2 s, 18 MiB, against Photon's 1.4 s, 229 MiB), Photon when pi-images is missing
// (a log line) or fails on the server's first images (that image is made again with Photon, then Photon from then on,
// one log line); a failure after pi-images worked once is the image's. Both processors keep one format policy: a large
// JPEG fits the limits as a JPEG, an animated PNG goes as a static PNG, bytes of another format than declared are
// converted (convertedFrom). Run: bun run t tests/image-processor.test.ts
import { describe, expect, test } from "bun:test";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
import type { ImageProcessor } from "@earendil-works/pi-durable/tools";
import { ServerImages } from "../src/image-processor.ts";
import { imageHeaderSize } from "../src/read-images.ts";
import { MODEL_IMAGE_MAX_B64, sniffImage } from "../src/upload.ts";

const LIMITS = { maxWidth: 2000, maxHeight: 2000, maxBytes: MODEL_IMAGE_MAX_B64 };
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
const ok = (tag: string): ImageProcessor => ({ prepare: async (_b, mimeType) => ({ data: tag, mimeType }) });
const failing = (msg: string): ImageProcessor => ({ prepare: async () => { throw new Error(msg); } });

/** A w x h JPEG (a colour gradient) encoded with Photon on this thread. */
async function jpeg(w: number, h: number): Promise<Uint8Array> {
  const req = createRequire(import.meta.resolve("@earendil-works/pi-durable/images/node"));
  const photon: any = await import(req.resolve("@silvia-odwyer/photon/photon_rs.js"));
  photon.initSync({ module: readFileSync(req.resolve("@silvia-odwyer/photon/photon_rs_bg.wasm")) });
  const raw = new Uint8Array(w * h * 4);
  for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i += 4) { raw[i] = x & 0xff; raw[i + 1] = y & 0xff; raw[i + 2] = (x ^ y) & 0xff; raw[i + 3] = 255; }
  const img = new photon.PhotonImage(raw, w, h);
  try { return img.get_bytes_jpeg(85); } finally { img.free(); }
}

describe("ServerImages: which processor", () => {
  test("pi-images by default, Photon without pi-images (a log line), none without either", () => {
    const logs: string[] = [];
    expect(new ServerImages({ log: (l) => logs.push(l) }).kind).toBe("pi-images");
    expect(logs).toEqual([]);
    expect(new ServerImages({ log: (l) => logs.push(l), piImagesPresent: () => false }).kind).toBe("photon");
    expect(logs).toEqual([expect.stringContaining("pi-images' WebAssembly")]);
    expect(new ServerImages({ log: () => {}, piImagesPresent: () => false, photonPresent: () => false }).kind).toBe("none");
  });

  test("pi-images failing on the first image: that image with Photon, then Photon for good, one log line", async () => {
    const logs: string[] = [];
    let piMade = 0, photonMade = 0;
    const s = new ServerImages({
      log: (l) => logs.push(l),
      piImages: async () => { piMade++; return failing("wasm: compile failed"); },
      photon: async () => { photonMade++; return ok("photon"); },
    });
    const p = await s.processor();
    expect(await p.prepare(new Uint8Array(4), "image/png", LIMITS)).toEqual({ data: "photon", mimeType: "image/png" });
    expect(s.kind).toBe("photon");
    // another place's processor: Photon at once, pi-images not tried again
    expect(await (await s.processor()).prepare(new Uint8Array(4), "image/png", LIMITS)).toEqual({ data: "photon", mimeType: "image/png" });
    expect(await p.prepare(new Uint8Array(4), "image/png", LIMITS)).toEqual({ data: "photon", mimeType: "image/png" });
    expect(piMade).toBe(1);
    expect(photonMade).toBe(2);
    expect(logs).toEqual([expect.stringContaining("wasm: compile failed")]);
    expect(logs[0]).toContain("Photon");
  });

  test("pi-images that cannot even be made (a worker or a load failure) falls back the same way", async () => {
    const logs: string[] = [];
    const s = new ServerImages({ log: (l) => logs.push(l), piImages: async () => { throw new Error("no worker"); }, photon: async () => ok("photon") });
    expect(await (await s.processor()).prepare(new Uint8Array(4), "image/jpeg", LIMITS)).toEqual({ data: "photon", mimeType: "image/jpeg" });
    expect([s.kind, logs.length]).toEqual(["photon", 1]);
  });

  test("after pi-images worked once, a failure is the image's: no fallback; Photon failing too keeps pi-images", async () => {
    const logs: string[] = [];
    let n = 0;
    const s = new ServerImages({
      log: (l) => logs.push(l),
      piImages: async () => ({ prepare: async (_b, mimeType) => { if (n++ > 0) throw new Error("bad image"); return { data: "pi", mimeType }; } }),
      photon: async () => ok("photon"),
    });
    const p = await s.processor();
    expect(await p.prepare(new Uint8Array(4), "image/png", LIMITS)).toEqual({ data: "pi", mimeType: "image/png" });
    await expect(p.prepare(new Uint8Array(4), "image/png", LIMITS)).rejects.toThrow("bad image");
    expect([s.kind, logs]).toEqual(["pi-images", []]);
    const both = new ServerImages({ log: (l) => logs.push(l), piImages: async () => failing("pi: broken file"), photon: async () => failing("photon: broken file") });
    await expect((await both.processor()).prepare(new Uint8Array(4), "image/png", LIMITS)).rejects.toThrow("pi: broken file");
    expect([both.kind, logs]).toEqual(["pi-images", []]);
  });
});

describe("the real processors keep one format policy", () => {
  const real = async (kind: "pi-images" | "photon") => {
    const s = new ServerImages({ log: () => {}, ...(kind === "photon" ? { piImagesPresent: () => false } : {}) });
    expect(s.kind).toBe(kind);
    return s.processor();
  };

  test.each(["pi-images", "photon"] as const)("%s: a 4000x3000 JPEG fits 2000x1500 as a JPEG, within the base64 cap", async (kind) => {
    const big = await jpeg(4000, 3000);
    const p = await real(kind);
    const r = await p.prepare(big, "image/jpeg", LIMITS);
    const out = Buffer.from(r!.data, "base64");
    expect([r?.mimeType, sniffImage(out), imageHeaderSize(out, "image/jpeg"), (r as any)?.resized?.from]).toEqual(["image/jpeg", "image/jpeg", { width: 2000, height: 1500 }, { width: 4000, height: 3000 }]);
    expect(r!.data.length).toBeLessThanOrEqual(MODEL_IMAGE_MAX_B64);
  }, 30_000);

  // (Stage 9.6b's "Photon: an animated PNG …" in tests/unit-uploads.test.ts, for both processors)
  test.each(["pi-images", "photon"] as const)("%s: an animated PNG goes as a static PNG; a BMP declared image/webp is converted", async (kind) => {
    const p = await real(kind);
    const chunk = (type: string, data: Buffer) => {
      const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(Bun.hash.crc32(td));
      return Buffer.concat([len, td, crc]);
    };
    const png = Buffer.from(PNG_1x1, "base64");
    const actl = Buffer.alloc(8); actl.writeUInt32BE(1, 0);
    const fctl = Buffer.alloc(26); fctl.writeUInt32BE(1, 4); fctl.writeUInt32BE(1, 8); fctl.writeUInt16BE(1, 20); fctl.writeUInt16BE(10, 22);
    const apng = new Uint8Array(Buffer.concat([png.subarray(0, 33), chunk("acTL", actl), chunk("fcTL", fctl), png.subarray(33)]));
    const a = await p.prepare(apng, "image/png", LIMITS);
    const out = Buffer.from(a!.data, "base64");
    expect([a?.mimeType, sniffImage(out), out.includes(Buffer.from("acTL")), out.equals(Buffer.from(apng))]).toEqual(["image/png", "image/png", false, false]);
    const bmp = Buffer.alloc(54 + 8 * 2);
    bmp.write("BM", 0, "latin1"); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(2, 18); bmp.writeInt32LE(2, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(16, 34);
    const b = await p.prepare(new Uint8Array(bmp), "image/webp", LIMITS);
    expect([b?.mimeType, (b as any)?.convertedFrom, sniffImage(Buffer.from(b!.data, "base64"))]).toEqual(["image/png", "image/webp", "image/png"]);
    // a small PNG that fits goes back as it is
    expect((await p.prepare(new Uint8Array(png), "image/png", LIMITS))?.data).toBe(PNG_1x1);
  }, 30_000);
});
