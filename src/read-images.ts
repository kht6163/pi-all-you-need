// The read tool's images (Stage 4.9q, D261; after pi-pocket (MIT) #331 0adf63d3 "Shrink large images in read with
// Photon"): pi-durable's read, given an image processor, resizes an image over the model's limits (2000 x 2000 by
// default) and converts BMP to PNG, and tells the model the original size, the new one and the scale for coordinates.
// Without one (before this Stage) such an image was refused (unsupported_image). The processor is the server's
// (src/image-processor.ts ServerImages, Stage 9.6e: pi-images, Photon as its fallback; WebAssembly in a worker thread,
// no system calls, gone after 30 s idle), on the piayn
// server itself: the input is a file the agent chose (a cloned repository's decompression bomb), so the
// risk is a denial of service, held by five bounds: the file helper's 10 MiB read cap (src/fs-ops.ts; the local and
// the SSH helpers alike), the header's pixels (READ_IMAGE_MAX_PIXELS, checked before any decoding), one image
// at a time on one worker, READ_IMAGE_TIMEOUT_MS (past it that worker is left and the next image starts a new one) and
// the worker's idle exit. The base64 sent is at most MODEL_IMAGE_MAX_B64 (2 MiB, as attachments: D213).
// One processor for every read of the server: a session's, a subagent's, a team member's, a codemode script's
// tools.read, a local project's; an SSH remote project's file is read through its helper and decoded here. PiP has
// no read. No new host execution, no egress, no switch.
// (Stage 10.4h, D491) Every tool result's images too (resultImagesExtension: pi-durable's fit-images, an afterTool hook
// selected before piayn's, whose masking then sees what it wrote): an MCP tool's, a codemode script's (its image() and
// its nested calls' images), the design tool's screenshots. The input is bytes an MCP server or a page chose, so the same
// five bounds hold, on a processor of their own (a worker apart from read's: a server's slow image does not hold up a
// session's read), worded for a note ("... was left out: <why>."), and one more: past a time-out, the images that come
// for as long again are refused at once, so a result of 8 such images costs about one time-out, not eight.
import { createFitImagesExtension } from "@earendil-works/pi-durable/images/fit";
import { CodingTools, createCodingTools, type ImageLimits, type ImageProcessor, type PreparedImage } from "@earendil-works/pi-durable/tools";
import { ServerImages } from "./image-processor.ts";
import { MODEL_IMAGE_MAX_B64 } from "./upload.ts";

/** Pixels (width x height, as the header says) an image may have to be decoded: 64 megapixels. */
export const READ_IMAGE_MAX_PIXELS = 64_000_000;
/** How long one image may take to prepare. */
export const READ_IMAGE_TIMEOUT_MS = 30_000;

const u16le = (b: Uint8Array, o: number) => (b[o] ?? 0) | ((b[o + 1] ?? 0) << 8);
const u16be = (b: Uint8Array, o: number) => ((b[o] ?? 0) << 8) | (b[o + 1] ?? 0);
const u32le = (b: Uint8Array, o: number) => (u16le(b, o) + u16le(b, o + 2) * 0x10000);
const u32be = (b: Uint8Array, o: number) => (u16be(b, o) * 0x10000 + u16be(b, o + 2));
const i32le = (b: Uint8Array, o: number) => u32le(b, o) | 0;
const ascii = (b: Uint8Array, o: number, s: string) => [...s].every((c, i) => b[o + i] === c.charCodeAt(0));

/**
 * The width and height an image declares in its header, without decoding it (PNG's IHDR, GIF's screen, BMP's DIB
 * header, WebP's VP8 / VP8L / VP8X chunk, JPEG's first SOF segment); undefined when the header cannot be read.
 */
export function imageHeaderSize(bytes: Uint8Array, mimeType: string): { width: number; height: number } | undefined {
  const b = bytes;
  switch (mimeType) {
    case "image/png":
      return b.length >= 24 && ascii(b, 12, "IHDR") ? { width: u32be(b, 16), height: u32be(b, 20) } : undefined;
    case "image/gif":
      return b.length >= 10 ? { width: u16le(b, 6), height: u16le(b, 8) } : undefined;
    case "image/bmp": {
      if (b.length < 26) return undefined;
      const dib = u32le(b, 14);
      if (dib === 12) return { width: u16le(b, 18), height: u16le(b, 20) };
      // (a top-down bitmap has a negative height)
      return dib >= 40 ? { width: Math.abs(i32le(b, 18)), height: Math.abs(i32le(b, 22)) } : undefined;
    }
    case "image/webp":
      if (b.length < 30) return undefined;
      if (ascii(b, 12, "VP8 ")) return { width: u16le(b, 26) & 0x3fff, height: u16le(b, 28) & 0x3fff };
      if (ascii(b, 12, "VP8L")) { const bits = u32le(b, 21); return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 }; }
      if (ascii(b, 12, "VP8X")) { const u24 = (o: number) => u16le(b, o) + ((b[o + 2] ?? 0) << 16); return { width: u24(24) + 1, height: u24(27) + 1 }; }
      return undefined;
    case "image/jpeg":
      for (let o = 2; o + 9 <= b.length;) {
        if (b[o] !== 0xff) return undefined;
        const m = b[o + 1]!;
        if (m === 0xff) { o++; continue; }
        // SOF0 to SOF15, except DHT (C4), JPG (C8) and DAC (CC), which share the range
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { width: u16be(b, o + 7), height: u16be(b, o + 5) };
        o += 2 + u16be(b, o + 2);
      }
      return undefined;
    default:
      return undefined;
  }
}

export type ReadImagesOptions = {
  /** A new processor (the server: ServerImages.processor(), a worker thread of its own); made on the first image and again after a timeout. */
  processor: () => Promise<ImageProcessor>;
  /** Tests lower these. */
  timeoutMs?: number;
  maxPixels?: number;
  log?: (line: string) => void;
  /**
   * (Stage 10.4h) "read" (the default): a refusal is the read's error, with what to do instead; "result": a tool
   * result's image, its refusal the reason in fit-images' note (no "then read that"), and a time-out refuses the next
   * images for as long again.
   */
  wording?: "read" | "result";
  now?: () => number;
};

/**
 * The read tool's image processor: an image whose header says more than READ_IMAGE_MAX_PIXELS (or says nothing) is
 * refused before it is decoded; images are prepared one at a time, each within READ_IMAGE_TIMEOUT_MS, at most
 * MODEL_IMAGE_MAX_B64 of base64. A refusal throws: the read's result is the error, with what to do instead.
 */
export function createReadImages(o: ReadImagesOptions): ImageProcessor {
  const timeoutMs = o.timeoutMs ?? READ_IMAGE_TIMEOUT_MS, maxPixels = o.maxPixels ?? READ_IMAGE_MAX_PIXELS;
  const result = o.wording === "result", now = o.now ?? Date.now, secs = Math.round(timeoutMs / 1000);
  // (results) a refusal is a note's reason: no full stop (fit-images adds it), no read to do instead
  const said = (read: string, why: string) => new Error(result ? why : `${why}: ${read}`);
  let proc: Promise<ImageProcessor> | undefined;
  let turn: Promise<unknown> = Promise.resolve();
  let pausedUntil = 0;
  const one = async (bytes: Uint8Array, mimeType: string, limits: ImageLimits): Promise<PreparedImage | undefined> => {
    const p = (proc ??= o.processor().catch((e) => { proc = undefined; throw e; }));
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        // that worker may still be busy with it: the next image gets a new one
        if (proc === p) proc = undefined;
        if (result) pausedUntil = now() + timeoutMs;
        o.log?.(`${result ? "tool result" : "read"}: an image (${mimeType}, ${bytes.length} bytes) took over ${secs} s to prepare; left`);
        reject(said("make a smaller copy with bash first, then read that.", `Preparing this image took over ${secs} s, so it was left`));
      }, timeoutMs);
      (timer as any).unref?.();
    });
    try { return await Promise.race([p.then((x) => x.prepare(bytes, mimeType, { ...limits, maxBytes: Math.min(limits.maxBytes, MODEL_IMAGE_MAX_B64) })), late]); } finally { clearTimeout(timer); }
  };
  return {
    prepare(bytes, mimeType, limits) {
      const size = imageHeaderSize(bytes, mimeType);
      if (!size || !(size.width > 0 && size.height > 0)) return Promise.reject(said("convert it to a PNG or JPEG copy with bash first, then read that.", `This image's size cannot be read from its header (${mimeType}), so it is not decoded`));
      if (size.width * size.height > maxPixels) {
        return Promise.reject(said("make a smaller copy with bash first (a crop, or a lower resolution), then read that.", `This image is ${size.width}x${size.height} (${(size.width * size.height / 1e6).toFixed(1)} megapixels), over the ${maxPixels / 1e6} megapixels ${result ? "piayn" : "read"} decodes`));
      }
      // one at a time: the next one starts when this one ends (or is left); (results) none while paused after a time-out
      const start = () => (now() < pausedUntil ? Promise.reject(new Error(`An earlier image took over ${secs} s to prepare, so images are not prepared for a while`)) : one(bytes, mimeType, limits));
      const run = turn.then(start, start);
      turn = run.catch(() => undefined);
      return run;
    },
  };
}

/**
 * pi-durable's coding tools (read, write, edit, bash) whose read prepares images: `images` a processor (tests: it is
 * still bounded by createReadImages), false for none; absent: the server's (`server`, made here when not given).
 * With neither pi-images nor Photon installed, a log line and the tools as before (read sends only images that
 * already fit).
 */
export function readCodingTools(o: { images?: ImageProcessor | false; log: (line: string) => void; server?: ServerImages }): typeof CodingTools {
  if (o.images === false) return CodingTools;
  const given = o.images;
  if (given) return createCodingTools({ images: createReadImages({ processor: async () => given, log: o.log }) });
  const server = o.server ?? new ServerImages({ log: o.log });
  if (server.kind === "none") {
    o.log("read cannot shrink or convert images: neither pi-images' (@earendil-works/pi-images) nor Photon's (@silvia-odwyer/photon) WebAssembly is installed; images over the model's limits are refused");
    return CodingTools;
  }
  return createCodingTools({ images: createReadImages({ processor: () => server.processor(), log: o.log }) });
}

/**
 * (Stage 10.4h, D491) pi-durable's fit-images extension over a result processor (createReadImages, wording "result";
 * its own: a new worker from `server`, or `images` bounded the same), undefined with `images` false or with neither
 * pi-images nor Photon installed (a log line: results' images then reach the model as the tools gave them, as before).
 */
export function resultImagesExtension(o: { images?: ImageProcessor | false; log: (line: string) => void; server?: ServerImages }): ReturnType<typeof createFitImagesExtension> | undefined {
  if (o.images === false) return undefined;
  const given = o.images;
  if (given) return createFitImagesExtension(createReadImages({ processor: async () => given, log: o.log, wording: "result" }));
  const server = o.server ?? new ServerImages({ log: o.log });
  if (server.kind === "none") {
    o.log("tool results' images are not fitted to the model: neither pi-images' nor Photon's WebAssembly is installed; they are sent as the tools gave them");
    return undefined;
  }
  return createFitImagesExtension(createReadImages({ processor: () => server.processor(), log: o.log, wording: "result" }));
}
