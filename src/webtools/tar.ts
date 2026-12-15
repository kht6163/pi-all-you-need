// A small ustar reader (Stage 12.4i, D637; design .wt/notes/12.4/design-web-tools.md §4.4): the renderer's release is a
// .tar.gz, and piayn takes the one regular file it needs out of it without running the host's tar (no new host program).
// Only plain regular files are taken; a name with "..", an absolute name, a link or a device, or a file over `maxBytes`
// is refused. GNU long names ("././@LongLink") and pax headers are skipped (their payload is never a file we take).

export class TarRefused extends Error {}

const field = (b: Uint8Array, off: number, len: number) => {
  let end = off;
  while (end < off + len && b[end] !== 0) end++;
  return new TextDecoder().decode(b.subarray(off, end));
};
const octal = (b: Uint8Array, off: number, len: number) => {
  const s = field(b, off, len).trim();
  if (!/^[0-7]*$/.test(s)) throw new TarRefused("not a tar archive (bad number)");
  return s ? parseInt(s, 8) : 0;
};

/**
 * The regular file named `want` (its base name, at any depth: the release puts it in a folder) from the tar bytes
 * `tar`, or undefined when there is none. Throws TarRefused on an entry that is not allowed (above).
 */
export function tarFile(tar: Uint8Array, want: string, maxBytes: number): Uint8Array | undefined {
  let off = 0;
  for (let n = 0; n < 10_000 && off + 512 <= tar.length; n++) {
    const h = tar.subarray(off, off + 512);
    if (h.every((x) => x === 0)) return undefined; // the end
    let sum = 0;
    for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : h[i]!;
    if (octal(h, 148, 8) !== sum) throw new TarRefused("not a tar archive (bad header checksum)");
    const prefix = field(h, 345, 155), base = field(h, 0, 100);
    const name = prefix ? `${prefix}/${base}` : base;
    const size = octal(h, 124, 12), type = String.fromCharCode(h[156] || 48);
    const body = off + 512;
    if (body + size > tar.length) throw new TarRefused("not a tar archive (cut short)");
    if (type !== "L" && type !== "x" && type !== "g") {
      const parts = name.split("/").filter((p) => p && p !== ".");
      if (name.startsWith("/") || parts.includes("..")) throw new TarRefused(`refused entry name: ${name.slice(0, 80)}`);
      if (type !== "0" && type !== "5") throw new TarRefused(`refused entry type ${type}: ${name.slice(0, 80)}`);
      if (type === "0" && parts.at(-1) === want) {
        if (size > maxBytes) throw new TarRefused(`${want} is too large (${size} bytes)`);
        return tar.slice(body, body + size);
      }
    }
    off = body + Math.ceil(size / 512) * 512;
  }
  return undefined;
}
