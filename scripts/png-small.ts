// (Stage 10.6i) Small PNGs for the README's screenshots without a new dependency: Chrome's PNG decoded here (node:zlib
// inflate, the five row filters), its colors cut to a 256-color palette by a weighted median cut (exact when the shot has
// 256 colors or fewer), written back as an indexed PNG at deflate level 9. A UI screenshot is mostly flat color, text
// edges and a few gradients: the palette PNG is about a third of Chrome's truecolor one.
import { deflateSync, inflateSync } from "node:zlib";

export type Rgba = { width: number; height: number; data: Uint8Array };

const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(b: Uint8Array): number { let c = 0xffffffff; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]!) & 0xff]! ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

/** An 8-bit RGB or RGBA, non-interlaced PNG (Chrome's captureScreenshot) as RGBA. */
export function decodePng(png: Uint8Array): Rgba {
  const dv = new DataView(png.buffer, png.byteOffset, png.byteLength);
  let pos = 8, width = 0, height = 0, type = 0;
  const idat: Uint8Array[] = [];
  while (pos < png.length) {
    const len = dv.getUint32(pos), name = String.fromCharCode(...png.subarray(pos + 4, pos + 8)), body = png.subarray(pos + 8, pos + 8 + len);
    if (name === "IHDR") {
      width = dv.getUint32(pos + 8); height = dv.getUint32(pos + 12); type = body[9]!;
      if (body[8] !== 8 || (type !== 2 && type !== 6) || body[12] !== 0) throw new Error("png-small: only 8-bit RGB(A), not interlaced");
    } else if (name === "IDAT") idat.push(body);
    else if (name === "IEND") break;
    pos += 12 + len;
  }
  const raw = inflateSync(Buffer.concat(idat));
  const bpp = type === 6 ? 4 : 3, stride = width * bpp;
  const px = new Uint8Array(height * stride);
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)]!, src = y * (stride + 1) + 1, row = y * stride, up = row - stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? px[row + x - bpp]! : 0, b = y ? px[up + x]! : 0, c = x >= bpp && y ? px[up + x - bpp]! : 0;
      let v = raw[src + x]!;
      if (f === 1) v += a; else if (f === 2) v += b; else if (f === 3) v += (a + b) >> 1;
      else if (f === 4) { const p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c; }
      px[row + x] = v & 0xff;
    }
  }
  if (bpp === 4) return { width, height, data: px };
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < px.length; i += 3, j += 4) { data[j] = px[i]!; data[j + 1] = px[i + 1]!; data[j + 2] = px[i + 2]!; data[j + 3] = 255; }
  return { width, height, data };
}

/**
 * The image as an indexed PNG: fully transparent pixels (alpha 0) one palette entry, every other pixel its color's
 * (alpha taken as opaque — the shots have no half-transparent pixels). Over 255 colors: a median cut, each box split at
 * its weighted median along its longest channel, the box with the most pixels times its range split first.
 */
export function encodeIndexed(img: Rgba, most = 256): Buffer {
  const { width, height, data } = img;
  const counts = new Map<number, number>();
  let clear = false;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) { clear = true; continue; }
    const k = (data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!;
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }
  const room = Math.min(most, 256) - (clear ? 1 : 0);
  const colors = [...counts.entries()];
  type Box = { c: [number, number][]; n: number; range: number; ch: number };
  const boxOf = (c: [number, number][]): Box => {
    let n = 0; const lo = [255, 255, 255], hi = [0, 0, 0];
    for (const [k, w] of c) { n += w; const v = [k >> 16, (k >> 8) & 255, k & 255]; for (let i = 0; i < 3; i++) { if (v[i]! < lo[i]!) lo[i] = v[i]!; if (v[i]! > hi[i]!) hi[i] = v[i]!; } }
    const r = [hi[0]! - lo[0]!, hi[1]! - lo[1]!, hi[2]! - lo[2]!], ch = r[0]! >= r[1]! && r[0]! >= r[2]! ? 0 : r[1]! >= r[2]! ? 1 : 2;
    return { c, n, range: r[ch]!, ch };
  };
  let boxes: Box[] = [boxOf(colors)];
  if (colors.length > room) {
    for (let guard = 0; boxes.length < room && guard < 1000; guard++) {
      let best = -1, score = 0;
      boxes.forEach((b, i) => { const s = b.range > 0 && b.c.length > 1 ? b.n * b.range : 0; if (s > score) { score = s; best = i; } });
      if (best < 0) break;
      const b = boxes[best]!, sh = 16 - 8 * b.ch;
      b.c.sort((x, y) => ((x[0] >> sh) & 255) - ((y[0] >> sh) & 255));
      let acc = 0, cut = 1;
      for (let i = 0; i < b.c.length - 1; i++) { acc += b.c[i]![1]; if (acc * 2 >= b.n) { cut = i + 1; break; } cut = i + 1; }
      boxes.splice(best, 1, boxOf(b.c.slice(0, cut)), boxOf(b.c.slice(cut)));
    }
  } else boxes = colors.map(([k, w]) => ({ c: [[k, w]], n: w, range: 0, ch: 0 }));
  const base = clear ? 1 : 0;
  const plte = new Uint8Array((boxes.length + base) * 3);
  const index = new Map<number, number>();
  boxes.forEach((b, i) => {
    let r = 0, g = 0, bl = 0;
    for (const [k, w] of b.c) { r += (k >> 16) * w; g += ((k >> 8) & 255) * w; bl += (k & 255) * w; index.set(k, i + base); }
    plte.set([Math.round(r / b.n), Math.round(g / b.n), Math.round(bl / b.n)], (i + base) * 3);
  });
  const raw = new Uint8Array(height * (width + 1));
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      raw[y * (width + 1) + 1 + x] = data[i + 3] === 0 ? 0 : index.get((data[i]! << 16) | (data[i + 1]! << 8) | data[i + 2]!)!;
    }
  }
  const chunk = (name: string, body: Uint8Array) => {
    const out = new Uint8Array(12 + body.length), dv = new DataView(out.buffer);
    dv.setUint32(0, body.length); out.set(new TextEncoder().encode(name), 4); out.set(body, 8);
    dv.setUint32(8 + body.length, crc32(out.subarray(4, 8 + body.length)));
    return out;
  };
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
  hv.setUint32(0, width); hv.setUint32(4, height); ihdr.set([8, 3, 0, 0, 0], 8);
  const parts = [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("PLTE", plte)];
  if (clear) parts.push(chunk("tRNS", new Uint8Array([0])));
  parts.push(chunk("IDAT", deflateSync(raw, { level: 9, memLevel: 9 })), chunk("IEND", new Uint8Array(0)));
  return Buffer.concat(parts);
}
