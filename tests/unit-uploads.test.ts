// Feature 3: file/image attachments (src/upload.ts, fs-helper createNewFile, /uploads routes, summarize, lib.js).
// Run: bun test tests/unit-uploads.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { startServer, TEST_PROJECT, waitLog } from "./helpers/server.ts";
import { fakeDoc, ser } from "./helpers/fakedom.ts";
import { testRunner } from "./helpers/runner.ts";
import { loadLib } from "./helpers/source.ts";
import { UPLOAD_EVIL_NAMES } from "./helpers/timing-cases.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

// Port for the `cli(["serve", ...])` checks that are refused before they serve: PIAYN_TEST_PORT if set, else 0, which
// probes no port (a picked one could be taken by a parallel test worker, and the refusal would turn into exit 4).
const TEST_PORT = Number(process.env.PIAYN_TEST_PORT) || 0;
// Port for startServer: PIAYN_TEST_PORT pins it (scripts/qa.sh); otherwise none, so startServer picks a free port and
// picks again when another process takes it first (exit 4). A running server's port is s.port.
const SRV_PORT = process.env.PIAYN_TEST_PORT ? TEST_PORT : undefined;
const tmp = tmpHome("piayn-qa-");
const BUN = process.execPath;
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// A project exactly like the server's (tests/helpers/runner.ts testRunner): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, helperJs, shell } = await testRunner(tmp);
// the i18n runtime and its dictionaries first (as index.html loads them): lib.js looks texts up through PiaynI18n
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
// Every server test home gets TEST_PROJECT (startServer seedProject) and sessions are created in it (PJ).
const PJ = JSON.stringify({ projectId: TEST_PROJECT });
const J = { "content-type": "application/json" };

// ---------------------------------------------------------------------------------------------------------------------
// Feature 3: file/image attachments (src/upload.ts, fs-helper createNewFile, /uploads routes, summarize, lib.js).
const PNG_1x1 = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
/**
 * The file helper's own protocol, run directly (the helper code is what is tested here; the pool and its paths are
 * covered by unit-fs-helper.test.ts).
 */
function rawHelper(dir: string) {
  const p = Bun.spawn([BUN, helperJs, dir], { stdin: "pipe", stdout: "pipe", stderr: "ignore" });
  const waiting = new Map<number, (r: any) => void>();
  let ready!: () => void;
  const readyP = new Promise<void>((r) => (ready = r));
  (async () => {
    let buf = "";
    for await (const chunk of p.stdout as any) {
      buf += Buffer.from(chunk).toString("utf8");
      let i: number;
      while ((i = buf.indexOf("\n")) >= 0) {
        const msg = JSON.parse(buf.slice(0, i));
        buf = buf.slice(i + 1);
        if (msg.ready) ready(); else { waiting.get(msg.id)?.(msg.r); waiting.delete(msg.id); }
      }
    }
  })();
  let next = 1;
  return {
    async call(m: string, a: unknown[]) {
      await readyP;
      const id = next++;
      const enc = (v: unknown) => (v instanceof Uint8Array ? { __b64: Buffer.from(v).toString("base64") } : v);
      return new Promise<any>((res) => { waiting.set(id, res); p.stdin.write(`${JSON.stringify({ id, m, a: a.map(enc) })}\n`); p.stdin.flush(); });
    },
    stop() { p.kill(); },
  };
}

describe("Feature 3: uploads", () => {
  test("sniffImage: four signatures, JPEG-LS and PNG without IHDR refused, truncations never throw, O(1) on 10 MiB", async () => {
    const { sniffImage } = await import("../src/upload.ts");
    const b = (s: string) => new Uint8Array(Buffer.from(s, "latin1"));
    const png = new Uint8Array(Buffer.from(PNG_1x1, "base64"));
    expect(sniffImage(png)).toBe("image/png");
    expect(sniffImage(b("\xff\xd8\xff\xe0\0\x10JFIF"))).toBe("image/jpeg");
    expect(sniffImage(b("\xff\xd8\xff\xf7xxxx"))).toBeUndefined(); // JPEG-LS
    expect(sniffImage(b("GIF89a\x01\0\x01\0"))).toBe("image/gif");
    expect(sniffImage(b("GIF87a"))).toBe("image/gif");
    expect(sniffImage(b("RIFF\x10\0\0\0WEBPVP8 "))).toBe("image/webp");
    expect(sniffImage(b("RIFF\x10\0\0\0WAVEfmt "))).toBeUndefined();
    const noIhdr = png.slice(); noIhdr[12] = 0x58;
    expect(sniffImage(noIhdr)).toBeUndefined();
    expect(sniffImage(b("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeUndefined();
    for (let n = 0; n <= 16; n++) { expect(() => sniffImage(png.slice(0, n))).not.toThrow(); if (n < 16) expect(sniffImage(png.slice(0, n))).toBeUndefined(); }
    const big = new Uint8Array(10 * 1024 * 1024); big.set(png.slice(0, 16));
    expect(sniffImage(big)).toBe(sniffImage(png)); // (a 10 MiB buffer is read only at its head; the time: tests/timing.serial.test.ts, Stage 4.8g)
  });

  test("slugName / candidateName / displayName / isText; linear on pathological names", async () => {
    const { slugName, candidateName, displayName, isText, STORED_NAME } = await import("../src/upload.ts");
    const cases: Array<[string, string | undefined, string]> = [
      ["../../etc/passwd", undefined, "passwd"], [".bashrc", undefined, "bashrc"], ["보고서 최종.pdf", undefined, "file.pdf"],
      ["-rf", undefined, "rf"], ["a\u202egnp.exe", undefined, "a_gnp.exe"], ["x.txt", "png", "x.png"], ["C:\\\\Users\\\\me\\\\shot 1.PNG", undefined, "shot_1.png"],
      ["", undefined, "file"], ["...", undefined, "file"], ["a b  c.tar.gz", undefined, "a_b_c.tar.gz"], ["name.verylongextension", undefined, "name.verylongextension"],
    ];
    for (const [inp, ext, want] of cases) { const got = slugName(inp, ext); expect([inp, got]).toEqual([inp, want]); expect(STORED_NAME.test(got)).toBe(true); }
    expect(slugName("x".repeat(300) + ".txt")).toBe("x".repeat(80) + ".txt");
    expect([candidateName("a.png", 1), candidateName("a.png", 2), candidateName("noext", 3)]).toEqual(["a.png", "a-2.png", "noext-3"]);
    expect(displayName("dir/보고서\u202e\u0007 최종\n.csv", "f")).toBe("보고서 최종 .csv");
    expect(displayName("\u200b\u0000", "fallback")).toBe("fallback");
    expect(Array.from(displayName("가".repeat(500), "f")).length).toBe(200);
    expect([isText(new TextEncoder().encode("héllo")), isText(new Uint8Array([104, 0, 105])), isText(new Uint8Array([0xff, 0xfe]))]).toEqual([true, false, false]);
    // INVARIANT 3: bounded on 1e6-character pathological names (linear: their time in tests/timing.serial.test.ts, Stage 4.8g)
    for (const evil of UPLOAD_EVIL_NAMES) {
      expect(STORED_NAME.test(slugName(evil))).toBe(true);
      expect(Array.from(displayName(evil, "f")).length).toBeLessThanOrEqual(200);
    }
  });

  test("fs-helper createNewFile: creates, never overwrites, never follows a symlink (also dangling), 10 MiB cap", async () => {
    const d = join(tmp, "f3-helper");
    mkdirSync(d, { recursive: true });
    writeFileSync(join(d, "target.txt"), "keep");
    symlinkSync(join(d, "target.txt"), join(d, "link.txt"));
    symlinkSync(join(d, "missing.txt"), join(d, "dangling.txt"));
    const h = rawHelper(d);
    try {
      expect(await h.call("createNewFile", [join(d, "new.bin"), new Uint8Array([1, 2, 3])])).toEqual({ ok: true, value: null });
      expect([...readFileSync(join(d, "new.bin"))]).toEqual([1, 2, 3]);
      const again = await h.call("createNewFile", [join(d, "new.bin"), new Uint8Array([9])]);
      expect([again.ok, again.error?.code, [...readFileSync(join(d, "new.bin"))]]).toEqual([false, "already_exists", [1, 2, 3]]);
      for (const n of ["link.txt", "dangling.txt"]) expect((await h.call("createNewFile", [join(d, n), new Uint8Array([7])])).error?.code).toBe("already_exists");
      expect([readFileSync(join(d, "target.txt"), "utf8"), existsSync(join(d, "missing.txt"))]).toEqual(["keep", false]);
      expect((await h.call("createNewFile", [join(d, "big.bin"), new Uint8Array(10 * 1024 * 1024 + 1)])).error?.code).toBe("file_too_large");
      expect(existsSync(join(d, "big.bin"))).toBe(false);
      expect((await h.call("createNewFile", [join(d, "nodir", "x"), new Uint8Array([1])])).error?.code).toBe("not_found");
      expect((await h.call("createNewFile", [join(d, "s.txt"), "not bytes"])).error?.code).toBe("invalid");
    } finally { h.stop(); }
  });

  test("Uploads: dedupe, forced image extension, secret / unscannable refused, symlinked dir refused, per-session cap, forMessage", async () => {
    const { Uploads, UploadError } = await import("../src/upload.ts");
    const { setTokenHashSource } = await import("../src/mask.ts");
    const w = join(tmp, "f3-ws");
    mkdirSync(w, { recursive: true });
    const h = rawHelper(w);
    let prepared = 0;
    const images = async () => ({ prepare: async (bytes: Uint8Array, mime: string) => { prepared++; return { data: Buffer.from(bytes).toString("base64"), mimeType: mime }; } });
    const logs: string[] = [];
    const up = new Uploads({ fs: h, workspace: w, log: (l) => logs.push(l), images: images as any, perSession: 5 });
    const png = new Uint8Array(Buffer.from(PNG_1x1, "base64"));
    const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof UploadError ? e.code : `other: ${e?.message}`; } };
    try {
      const a = await up.save("7", "a.png", png);
      expect(a).toEqual({ name: "a.png", display: "a.png", path: "uploads/7/a.png", size: png.length, mime: "image/png", image: true });
      expect((await up.save("7", "a.png", png)).name).toBe("a-2.png");
      expect(await up.save("7", "보고서.txt", png)).toMatchObject({ name: "file.png", display: "보고서.txt", image: true }); // magic wins
      expect(await up.save("7", "notes.md", new TextEncoder().encode("# hi\n"))).toMatchObject({ name: "notes.md", mime: "text/plain", image: false });
      expect(readFileSync(join(w, "uploads/7/a-2.png")).equals(Buffer.from(png))).toBe(true);
      // a name that looks like a key: its slug would be the key itself, so the stored name AND the display are neutral
      expect(await up.save("8", `sk-ant-api03-${"Q".repeat(40)}.txt`, new TextEncoder().encode("x"))).toMatchObject({ name: "file.txt", display: "file.txt", path: "uploads/8/file.txt" });
      // known secret: refused, nothing written, logged without the value
      registerSecret("upload-known-secret-778899");
      expect(await code(up.save("7", "cfg.env", new TextEncoder().encode("KEY=upload-known-secret-778899\n")))).toBe("secret");
      expect(existsSync(join(w, "uploads/7/cfg.env"))).toBe(false);
      expect(logs.some((l) => l.includes("contains a known secret") && !l.includes("778899"))).toBe(true);
      // a known secret as the file NAME: never written into the workspace as a name, not echoed in name/display/path
      const sn = await up.save("8", "upload-known-secret-778899.txt", new TextEncoder().encode("x"));
      expect(sn).toMatchObject({ name: "file-2.txt", display: "file.txt", path: "uploads/8/file-2.txt" });
      expect(JSON.stringify(sn)).not.toContain("778899");
      expect(require("node:fs").readdirSync(join(w, "uploads/8")).some((f: string) => f.includes("778899"))).toBe(false);
      // ...also when the extension holds it, and a stored name planted by other means is not referenced by a message
      expect((await up.save("8", "a.upload-known-secret-778899", new TextEncoder().encode("x"))).name).not.toContain("778899");
      writeFileSync(join(w, "uploads/8/upload-known-secret-778899.txt"), "x");
      expect(await code(up.forMessage("8", [{ name: "upload-known-secret-778899.txt" }], { vision: false, limits: { maxWidth: 1, maxHeight: 1, maxBytes: 1 }, maxImages: 0 }))).toBe("secret");
      // a thumbnail whose bytes hold a known secret (planted by the agent) is refused like forMessage refuses it
      writeFileSync(join(w, "uploads/8/s.png"), Buffer.concat([Buffer.from(png), Buffer.from("upload-known-secret-778899")]));
      expect(await up.readImage("8", "s.png")).toBeUndefined();
      expect(logs.some((l) => l.includes("thumbnail refused") && !l.includes("778899"))).toBe(true);
      // ASCII secret inside a binary (lossy UTF-8 keeps ASCII)
      expect(await code(up.save("7", "x.bin", new Uint8Array([0xff, 0, ...new TextEncoder().encode("upload-known-secret-778899"), 0xfe])))).toBe("secret");
      // unscannable: a stored login token makes a huge base64url run exceed the scan budget
      setTokenHashSource(() => require("node:crypto").createHash("sha256").update("nope").digest());
      try { expect(await code(up.save("7", "big.txt", new TextEncoder().encode("A".repeat(43 * 200_000))))).toBe("unscannable"); }
      finally { setTokenHashSource(undefined); }
      // per-session cap (5 here): 4 files now in uploads/7
      await up.save("7", "five.txt", new TextEncoder().encode("5"));
      expect(await code(up.save("7", "six.txt", new TextEncoder().encode("6")))).toBe("too_many");
      // a symlinked uploads/<id> (planted by the agent) is refused, never followed
      mkdirSync(join(w, "elsewhere"), { recursive: true });
      symlinkSync(join(w, "elsewhere"), join(w, "uploads", "9"));
      expect(await code(up.save("9", "a.txt", new TextEncoder().encode("a")))).toBe("not_plain");
      expect(require("node:fs").readdirSync(join(w, "elsewhere"))).toEqual([]);
      // thumbnails: images only, re-sniffed
      expect((await up.readImage("7", "a.png"))?.mime).toBe("image/png");
      expect(await up.readImage("7", "notes.md")).toBeUndefined();
      expect(await up.readImage("7", "../x")).toBeUndefined();
      // forMessage: vision -> image part, note lists paths; no vision -> no part, the note says why
      const lim = { maxWidth: 2000, maxHeight: 2000, maxBytes: 2 * 1024 * 1024 };
      const v = await up.forMessage("7", [{ name: "a.png" }, { name: "notes.md", display: "노트.md" }], { vision: true, limits: lim, maxImages: 4 });
      expect([v.images.length, v.images[0]?.mimeType, v.skipped, v.refs.map((r) => [r.name, r.sent, r.image])]).toEqual([1, "image/png", 0, [["a.png", true, true], ["notes.md", false, false]]]);
      expect(v.note).toContain("- uploads/7/a.png (image/png, ");
      expect(v.note).toContain("shown to you as an image");
      expect(v.note).toContain('- uploads/7/notes.md (5 bytes; original name "노트.md")');
      const nv = await up.forMessage("7", [{ name: "a.png" }, { name: "a-2.png" }], { vision: false, limits: lim, maxImages: 4 });
      expect([nv.images.length, nv.skipped, nv.note.includes("the current model does not take images")]).toEqual([0, 2, true]);
      const capped = await up.forMessage("7", [{ name: "a.png" }, { name: "a-2.png" }], { vision: true, limits: lim, maxImages: 1 });
      expect([capped.images.length, capped.skipped]).toEqual([1, 1]);
      // missing, swapped for a symlink, invalid, duplicate, too many
      expect(await code(up.forMessage("7", [{ name: "gone.png" }], { vision: true, limits: lim, maxImages: 4 }))).toBe("not_found");
      rmSync(join(w, "uploads/7/a-2.png"));
      symlinkSync(join(w, "uploads/7/a.png"), join(w, "uploads/7/a-2.png"));
      expect(await code(up.forMessage("7", [{ name: "a-2.png" }], { vision: true, limits: lim, maxImages: 4 }))).toBe("not_found");
      expect(await up.readImage("7", "a-2.png")).toBeUndefined();
      expect(await code(up.forMessage("7", [{ name: "../a.png" }], { vision: true, limits: lim, maxImages: 4 }))).toBe("bad_attachment");
      expect(await code(up.forMessage("7", [{ name: "a.png" }, { name: "a.png" }], { vision: true, limits: lim, maxImages: 4 }))).toBe("bad_attachment");
      expect(await code(up.forMessage("7", Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.txt` })), { vision: true, limits: lim, maxImages: 4 }))).toBe("too_many_attachments");
      // an image rewritten as text after upload: no longer an image, not sent
      writeFileSync(join(w, "uploads/7/file.png"), "now text");
      const re = await up.forMessage("7", [{ name: "file.png" }], { vision: true, limits: lim, maxImages: 4 });
      expect([re.images.length, re.refs[0]!.image, re.note.includes("no longer a valid image")]).toEqual([0, false, true]);
    } finally { h.stop(); }
  }, 30000);

  // Stage 6.2k (D345): the stored name's stem is cut at 80 characters and cleaned, the shown one cut at 200, then judged:
  // a known value across the cut left its start in the name (the workspace's file name and the model's note)
  test("(Stage 6.2k) a known value or a key across the name's cut, or changed by its cleaning: neither name holds a part of it", async () => {
    const { Uploads, slugName, displayName } = await import("../src/upload.ts");
    const w = join(tmp, "f3-62k");
    mkdirSync(w, { recursive: true });
    const up = new Uploads({ fs: rawHelper(w), workspace: w, log: () => {}, images: (async () => undefined) as any, perSession: 9 });
    // synthetic, at most 42 characters (tests/shell.test.ts "5.9r" in a serial run); K2 holds characters the cleaning changes
    const K = "Q62k.upload.Vb8Nm3Xz", K2 = "Q62k:upload:Hj5Rt9Lw";
    registerSecret(K, "upload name test value");
    registerSecret(K2, "upload name test value");
    const x = new TextEncoder().encode("x");
    const across80 = `${"a".repeat(70)}${K}.txt`, across200 = `${"b".repeat(190)}${K} c.txt`;
    // control: the old names held its first 10 characters
    expect([slugName(across80).includes(K.slice(0, 10)), displayName(across200, "f").includes(K.slice(0, 10))]).toEqual([true, true]);
    const a = await up.save("9", across80, x), b = await up.save("9", across200, x);
    for (const r of [a, b]) expect([JSON.stringify(r).includes(K.slice(0, 6)), r.name.startsWith("file"), r.display.startsWith("file")]).toEqual([false, true, true]);
    // a known value the cleaning changes (":" and " " become "_"; before: "x_Q62k_upload_Hj5Rt9Lw_y.txt", also shown)
    expect(slugName(`x ${K2} y.txt`)).toBe("x_Q62k_upload_Hj5Rt9Lw_y.txt");
    const c = await up.save("9", `x ${K2} y.txt`, x);
    expect([JSON.stringify(c).includes("Hj5Rt9Lw"), c.name.startsWith("file"), c.display.startsWith("file")]).toEqual([false, true, true]);
    // (review) the original's patterns are not judged: an ordinary name with "Basic " stays as it was stored before
    expect((await up.save("9", "Basic Accounting.xlsx", x)).name).toBe("Basic_Accounting.xlsx");
    // an ordinary long name: as before
    expect(await up.save("9", `${"n".repeat(120)}.md`, x)).toMatchObject({ name: `${"n".repeat(80)}.md`, display: `${"n".repeat(120)}.md` });
  });

  test("Uploads for PiP (Stage 3.5f, D118): images only (before the secret scan), a note without paths, 4 a message, the newest `keep` kept, removeAll", async () => {
    const { Uploads, UploadError } = await import("../src/upload.ts");
    const w = join(tmp, "f3-pip");
    mkdirSync(w, { recursive: true });
    const h = rawHelper(w);
    const images = async () => ({ prepare: async (bytes: Uint8Array, mime: string) => ({ data: Buffer.from(bytes).toString("base64"), mimeType: mime }) });
    const up = new Uploads({ fs: h, workspace: w, prefix: "uploads", imagesOnly: true, noPaths: true, maxAttachments: 4, keep: 3, images: images as any });
    const png = new Uint8Array(Buffer.from(PNG_1x1, "base64"));
    const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e instanceof UploadError ? `${e.status} ${e.code}` : `other: ${e?.message}`; } };
    const lim = { maxWidth: 2000, maxHeight: 2000, maxBytes: 2 * 1024 * 1024 };
    try {
      expect(await up.save("5", "화면.png", png)).toEqual({ name: "file.png", display: "화면.png", path: "uploads/5/file.png", size: png.length, mime: "image/png", image: true });
      // not an image: refused, also one holding a known secret (refused as not an image: it is never scanned), an SVG, nothing
      registerSecret("pip-upload-secret-445566");
      for (const bytes of [new TextEncoder().encode("hello"), new TextEncoder().encode("K=pip-upload-secret-445566"), new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"), new Uint8Array()]) {
        expect(await code(up.save("5", "x.png", bytes))).toBe("415 pip_images_only");
      }
      // an image holding a known secret: scanned and refused as always
      expect(await code(up.save("5", "s.png", new Uint8Array([...png, ...new TextEncoder().encode("pip-upload-secret-445566")])))).toBe("400 secret");
      expect(require("node:fs").readdirSync(join(w, "uploads/5"))).toEqual(["file.png"]);
      // the note: the display name, the type and size, never a path or "project folder"
      writeFileSync(join(w, "uploads/5/notes.txt"), "x");
      const m = await up.forMessage("5", [{ name: "file.png", display: "화면.png" }], { vision: true, limits: lim, maxImages: 4 });
      expect([m.images.length, m.skipped, m.refs[0]!.path]).toEqual([1, 0, "uploads/5/file.png"]);
      expect(m.note).toBe('[Attached images: the owner attached these to this message]\n- "화면.png" (image/png, 70 bytes; shown to you as an image in this message)');
      // a name that is no image (even a file that exists), more than 4
      expect(await code(up.forMessage("5", [{ name: "notes.txt" }], { vision: true, limits: lim, maxImages: 4 }))).toBe("400 pip_images_only");
      expect(await code(up.forMessage("5", [{ name: "noext" }], { vision: true, limits: lim, maxImages: 4 }))).toBe("400 pip_images_only");
      expect(await code(up.forMessage("5", ["a", "b", "c", "d", "e"].map((x) => ({ name: `${x}.png` })), { vision: true, limits: lim, maxImages: 4 }))).toBe("400 too_many_attachments");
      rmSync(join(w, "uploads/5/notes.txt"));
      // keep 3: a save with 3 there removes the oldest first (mtime, then name); another session's folder stays
      const { utimesSync } = require("node:fs");
      await up.save("6", "other.png", png);
      await up.save("5", "b.png", png);
      await up.save("5", "c.png", png);
      utimesSync(join(w, "uploads/5/file.png"), new Date(2000, 0, 1), new Date(2000, 0, 1)); // the oldest
      utimesSync(join(w, "uploads/5/c.png"), new Date(2001, 0, 1), new Date(2001, 0, 1)); // then this one
      await up.save("5", "d.png", png);
      expect(require("node:fs").readdirSync(join(w, "uploads/5")).sort()).toEqual(["b.png", "c.png", "d.png"]);
      await up.save("5", "e.png", png);
      expect(require("node:fs").readdirSync(join(w, "uploads/5")).sort()).toEqual(["b.png", "d.png", "e.png"]);
      expect(require("node:fs").readdirSync(join(w, "uploads/6"))).toEqual(["other.png"]);
      // a directory planted there is not removed (only files go)
      mkdirSync(join(w, "uploads/5/sub"));
      await up.save("5", "f.png", png);
      expect(require("node:fs").readdirSync(join(w, "uploads/5")).sort()).toEqual(["e.png", "f.png", "sub"]);
      // removeAll: the session's folder, never another one's; a symlinked folder is refused (never followed)
      expect(await up.removeAll("5")).toBe(true);
      expect([existsSync(join(w, "uploads/5")), existsSync(join(w, "uploads/6/other.png"))]).toEqual([false, true]);
      mkdirSync(join(w, "keep"), { recursive: true });
      writeFileSync(join(w, "keep/x.png"), png);
      symlinkSync(join(w, "keep"), join(w, "uploads", "7"));
      expect([await up.removeAll("7"), await up.removeAll("../keep"), existsSync(join(w, "keep/x.png"))]).toEqual([false, false, true]);
      expect(await code(up.save("7", "a.png", png))).toBe("409 not_plain");
    } finally { h.stop(); }
  }, 30000);

  test("Uploads with legacyPrefix (the migrated old default project): a new upload never takes a name an old one has, so old thumbnails keep their file", async () => {
    const { Uploads } = await import("../src/upload.ts");
    const w = join(tmp, "f3-legacy-ws");
    mkdirSync(join(w, "uploads", "9"), { recursive: true });
    const oldPng = Buffer.from(PNG_1x1, "base64");
    writeFileSync(join(w, "uploads", "9", "a.png"), oldPng); // stored by the old release
    const h = rawHelper(w);
    const images = async () => ({ prepare: async (bytes: Uint8Array, mime: string) => ({ data: Buffer.from(bytes).toString("base64"), mimeType: mime }) });
    const up = new Uploads({ fs: h, workspace: w, prefix: ".piayn/uploads", legacyPrefix: "uploads", images: images as any });
    try {
      const newPng = new Uint8Array(Buffer.concat([oldPng, Buffer.from("tail")]));
      const a = await up.save("9", "a.png", newPng);
      expect([a.name, a.path]).toEqual(["a-2.png", ".piayn/uploads/9/a-2.png"]);
      expect(existsSync(join(w, ".piayn/uploads/9/a.png"))).toBe(false);
      expect(Buffer.from((await up.readImage("9", "a.png"))!.bytes).equals(oldPng)).toBe(true); // the old one, not shadowed
      expect(Buffer.from((await up.readImage("9", "a-2.png"))!.bytes).equals(Buffer.from(newPng))).toBe(true);
      expect((await up.save("9", "b.png", newPng)).name).toBe("b.png"); // no old b.png: the plain name
      // without legacyPrefix (every other project) the old place is not consulted
      const plain = new Uploads({ fs: h, workspace: w, prefix: ".piayn/uploads", images: images as any });
      expect((await plain.save("10", "a.png", newPng)).name).toBe("a.png");
    } finally { h.stop(); }
  }, 30000);

  test("pi-durable's Photon processor prepares an upload for the model; imageLimitsOf follows the model", async () => {
    const { createNodePhotonImages } = await import("@earendil-works/pi-durable/images/node");
    const { imageLimitsOf, MODEL_IMAGE_MAX_B64 } = await import("../src/upload.ts");
    const p = await createNodePhotonImages({ worker: false });
    const r = await p.prepare(new Uint8Array(Buffer.from(PNG_1x1, "base64")), "image/png", { maxWidth: 2000, maxHeight: 2000, maxBytes: MODEL_IMAGE_MAX_B64 });
    expect(r?.mimeType).toBe("image/png");
    expect(imageLimitsOf(undefined).vision).toBe(false); // unknown model: no image parts
    expect(imageLimitsOf({ input: ["text"] }).vision).toBe(false);
    const l = imageLimitsOf({ input: ["text", "image"], inputLimits: { images: { resize: { maxWidth: 1000, maxBytes: 9e9 }, maxPerMessage: 2 } } });
    expect(l).toEqual({ vision: true, limits: { maxWidth: 1000, maxHeight: 2000, maxBytes: MODEL_IMAGE_MAX_B64 }, maxImages: 2 });
  });

  // (Stage 9.6b, D452) pi-durable 1.8.0's Photon returns an image unchanged only when its bytes are the declared inline
  // type. An animated PNG (piayn's sniffImage calls it image/png, as an upload's mime) went to the model as it was; now a
  // static PNG of its first frame. A BMP declared image/webp went as "WebP"; now a PNG, convertedFrom the declared type.
  test("Photon: an animated PNG upload reaches the model as a static PNG; bytes of another format than declared are converted", async () => {
    const { createNodePhotonImages } = await import("@earendil-works/pi-durable/images/node");
    const { sniffImage, MODEL_IMAGE_MAX_B64 } = await import("../src/upload.ts");
    const p = await createNodePhotonImages({ worker: false });
    const limits = { maxWidth: 2000, maxHeight: 2000, maxBytes: MODEL_IMAGE_MAX_B64 };
    const chunk = (type: string, data: Buffer) => {
      const td = Buffer.concat([Buffer.from(type, "latin1"), data]);
      const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
      const crc = Buffer.alloc(4); crc.writeUInt32BE(Bun.hash.crc32(td));
      return Buffer.concat([len, td, crc]);
    };
    const png = Buffer.from(PNG_1x1, "base64");
    const actl = Buffer.alloc(8); actl.writeUInt32BE(1, 0); // one frame, plays forever
    const fctl = Buffer.alloc(26); fctl.writeUInt32BE(1, 4); fctl.writeUInt32BE(1, 8); fctl.writeUInt16BE(1, 20); fctl.writeUInt16BE(10, 22);
    const apng = new Uint8Array(Buffer.concat([png.subarray(0, 33), chunk("acTL", actl), chunk("fcTL", fctl), png.subarray(33)]));
    expect(sniffImage(apng)).toBe("image/png");
    const a = await p.prepare(apng, "image/png", limits);
    const out = Buffer.from(a!.data, "base64");
    expect([a?.mimeType, sniffImage(out), out.includes(Buffer.from("acTL")), out.equals(Buffer.from(apng))]).toEqual(["image/png", "image/png", false, false]);
    const bmp = Buffer.alloc(54 + 8 * 2); // 2x2, 24-bit, rows padded to 8 bytes
    bmp.write("BM", 0, "latin1"); bmp.writeUInt32LE(bmp.length, 2); bmp.writeUInt32LE(54, 10); bmp.writeUInt32LE(40, 14);
    bmp.writeInt32LE(2, 18); bmp.writeInt32LE(2, 22); bmp.writeUInt16LE(1, 26); bmp.writeUInt16LE(24, 28); bmp.writeUInt32LE(16, 34);
    const b = await p.prepare(new Uint8Array(bmp), "image/webp", limits);
    expect([b?.mimeType, (b as any)?.convertedFrom, sniffImage(Buffer.from(b!.data, "base64"))]).toEqual(["image/png", "image/webp", "image/png"]);
  });

  test("summarize: attachment entries show text + references only (no note, no base64), queued ones too", async () => {
    const { summarize } = await import("../src/agent.ts");
    const att = { name: "a.png", display: "스크린샷.png", path: "uploads/3/a.png", size: 70, mime: "image/png", image: true, sent: true };
    const content = (t: string | null) => [...(t ? [{ type: "text", text: t }] : []), { type: "text", text: "[Attached files: ...]\n- uploads/3/a.png" }, { type: "image", data: PNG_1x1, mimeType: "image/png" }];
    const v = {
      entries: [
        { kind: "piayn.user", data: { userText: 1, attachments: [att] }, model: [{ role: "user", content: content("look at this") }] },
        { kind: "piayn.user", data: { userText: 0, attachments: [att, { name: "b.csv", size: 5 }] }, model: [{ role: "user", content: content(null) }] },
      ],
      docs: { "pi.inbox": { items: [{ id: 41, mode: "followUp", content: content("later"), entry: { kind: "piayn.user", data: { userText: 1, attachments: [att] } } }] } },
    };
    const s = summarize(v);
    const { path: _p, ...rest } = att; // the UI gets name/display/size/mime/image/sent and owner (the <id> of uploads/<id>/<name>), not the path
    const shown = { ...rest, owner: "3" };
    expect(s.items).toEqual([
      { type: "user", text: "look at this", attachments: [shown] },
      { type: "user", text: "", attachments: [shown, { name: "b.csv", display: "b.csv", size: 5, mime: "", image: false, sent: false }] },
      { type: "user", text: "later", attachments: [shown], queued: true, id: "41", mode: "followUp" },
    ]);
    const j = JSON.stringify(s);
    expect([j.includes("iVBOR"), j.includes("Attached files")]).toEqual([false, false]);
  });

  test("lib.js: formatBytes, uploadUrl, attachmentList (DOM only), uploadErrorText, pasteName, title of an attachment-only message", () => {
    expect([0, 512, 1024, 12.3 * 1024, 1.5 * 1048576].map(UI.formatBytes)).toEqual(["0 B", "512 B", "1.0 KB", "12.3 KB", "1.5 MB"]);
    expect(UI.uploadUrl("12", "a.png")).toBe("/api/sessions/12/uploads/a.png");
    // owner (a fork's inherited message: the source's file): ?from=<owner>, only for another, well-formed id
    expect([UI.uploadUrl("12", "a.png", "7"), UI.uploadUrl("12", "a.png", "12"), UI.uploadUrl("12", "a.png", "7&x=1"), UI.uploadUrl("12", "a.png", 7)])
      .toEqual(["/api/sessions/12/uploads/a.png?from=7", "/api/sessions/12/uploads/a.png", "/api/sessions/12/uploads/a.png", "/api/sessions/12/uploads/a.png"]);
    expect(ser(UI.attachmentList(fakeDoc, "12", [{ name: "a.png", display: "a.png", image: true, sent: true, owner: "7" }]))).toContain('src="/api/sessions/12/uploads/a.png?from=7"');
    for (const [id, n] of [["12", "../x"], ["12", "a b"], ["12", ".hidden"], ["x", "a.png"], ["12", undefined]]) expect(UI.uploadUrl(id, n)).toBeUndefined();
    const row = UI.attachmentList(fakeDoc, "12", [
      { name: "a.png", display: "<b>shot</b>.png", image: true, sent: true, size: 70 },
      { name: "b.png", display: "b.png", image: true, sent: false, size: 70 },
      { name: "r.csv", display: "보고서.csv", image: false, size: 2048 },
      { name: "../evil.png", display: "evil", image: true, size: 1 }, // invalid name: a chip, never a URL
    ]);
    const html = ser(row);
    expect(html).toContain('<a href="/api/sessions/12/uploads/a.png" target="_blank" rel="noopener noreferrer" title="&lt;b>shot&lt;/b>.png" class="att-img">'.replace("&lt;b>shot&lt;/b>", "<b>shot</b>"));
    expect(html).toContain('<img src="/api/sessions/12/uploads/a.png" alt="<b>shot</b>.png" loading="lazy" decoding="async">');
    expect(html).toContain("이미지가 모델에 전달되지 않았어요");
    expect(html).toContain('<span class="att-name">보고서.csv</span><span class="att-size">2.0 KB</span>');
    expect(html).not.toContain("evil.png\"");
    expect(row.children.map((c: any) => c.nodeName)).toEqual(["A", "A", "SPAN", "SPAN"]);
    expect(UI.uploadErrorText("secret")).toBe("서버의 비밀 값이 들어 있어 거부됐어요");
    expect(UI.uploadErrorText("too_large")).toBe("파일이 너무 커요 (최대 10MB)");
    expect(UI.uploadErrorText("weird", "boom")).toBe("업로드 실패 (boom)");
    expect(UI.uploadErrorText("toString", "x")).toBe("업로드 실패 (x)"); // no prototype keys
    const d = new Date(2026, 9, 18, 14, 2, 33);
    expect([UI.pasteName("image.png", "image/png", d), UI.pasteName("blob", "image/jpeg", d), UI.pasteName("", "", d), UI.pasteName("memo.txt", "text/plain", d)])
      .toEqual(["paste-20261018-140233.png", "paste-20261018-140233.jpg", "paste-20261018-140233.png", "memo.txt"]);
    expect(UI.titleFromState({ items: [{ type: "user", text: "", attachments: [{ display: "a.png" }, { display: "b.csv" }] }] })).toBe("a.png, b.csv");
    expect([UI.RETRYABLE.has("network"), UI.RETRYABLE.has("secret")]).toEqual([true, false]);
  });

  test("server: upload + thumbnail routes, per-route body caps (declared and chunked), attachments in messages and state", async () => {
    const h = join(tmp, "f3-server");
    mkdirSync(join(h, "workspace"), { recursive: true });
    const s = await startServer({ home: h, host: "127.0.0.1", port: SRV_PORT, seedProject: true, env: { PIAYN_STUB_SECRET: "f3-server-secret-12345678" } }); // (until Stage 6.6t a bun the sandbox could see: under /usr or linked into the workspace)
    try {
      const O = { origin: s.base, ...J };
      const id = (await (await fetch(`${s.base}/api/sessions`, { method: "POST", headers: O, body: PJ })).json()).id;
      const U = `${s.base}/api/sessions/${id}/uploads`;
      const body = (name: string, data: string) => JSON.stringify({ name, data });
      // the global checks apply: Origin required, JSON only
      expect((await fetch(U, { method: "POST", headers: J, body: body("a.png", PNG_1x1) })).status).toBe(403);
      expect((await fetch(U, { method: "POST", headers: { origin: s.base, "content-type": "text/plain" }, body: body("a.png", PNG_1x1) })).status).toBe(415);
      // caps: > 14 MiB on the upload route; > 1 MiB elsewhere (also chunked, no Content-Length)
      const big = await fetch(U, { method: "POST", headers: O, body: "x".repeat(14 * 1024 * 1024 + 10) });
      expect(big.status).toBe(413);
      expect((await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: "x".repeat(1.5 * 1024 * 1024) }) })).status).toBe(413);
      const chunk = new TextEncoder().encode("x".repeat(64 * 1024));
      let sent = 0;
      const stream = new ReadableStream({ pull(c) { if (sent >= 32) c.close(); else { sent++; c.enqueue(chunk); } } }); // 2 MiB
      expect((await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: stream, duplex: "half" } as any)).status).toBe(413);
      // a file over 10 MiB decoded, bad base64, missing fields
      expect((await (await fetch(U, { method: "POST", headers: O, body: body("x.bin", "A".repeat(Math.ceil(10 * 1024 * 1024 / 3) * 4 + 4)) })).json()).code).toBe("too_large");
      expect((await (await fetch(U, { method: "POST", headers: O, body: body("x.bin", "a$b=") })).json()).code).toBe("bad_data");
      expect((await fetch(U, { method: "POST", headers: O, body: JSON.stringify({ name: "x" }) })).status).toBe(400);
      // upload a PNG and a text file
      const up = await fetch(U, { method: "POST", headers: O, body: body("내 스크린샷.png", PNG_1x1) });
      const img = await up.json();
      expect([up.status, img]).toEqual([201, { name: "file.png", display: "내 스크린샷.png", path: `.piayn/uploads/${id}/file.png`, size: 70, mime: "image/png", image: true }]);
      const txt = await (await fetch(U, { method: "POST", headers: O, body: body("notes.txt", Buffer.from("hello\n").toString("base64")) })).json();
      expect(txt).toMatchObject({ name: "notes.txt", mime: "text/plain", image: false });
      expect(readFileSync(join(h, "workspace", ".piayn", "uploads", id, "file.png")).toString("base64")).toBe(PNG_1x1);
      // (Stage 4.6b) GET ?names=: which of a composer's kept names are still stored here (a bad or unknown name: left out)
      expect(await (await fetch(`${U}?names=file.png,notes.txt,nope.png,..%2Fx,file.png`)).json()).toEqual({ files: [{ name: "file.png", size: 70 }, { name: "notes.txt", size: 6 }] });
      expect(await (await fetch(U)).json()).toEqual({ files: [] });
      const many = await fetch(`${U}?names=${Array.from({ length: 11 }, (_, i) => `f${i}.txt`).join(",")}`);
      expect([many.status, (await many.json()).code]).toEqual([400, "bad_attachment"]);
      expect((await fetch(`${s.base}/api/sessions/99999/uploads?names=file.png`)).status).toBe(404);
      // a file holding the server's secret is refused
      const sec = await fetch(U, { method: "POST", headers: O, body: body("s.txt", Buffer.from("k=f3-server-secret-12345678").toString("base64")) });
      expect([sec.status, (await sec.json()).code]).toEqual([400, "secret"]);
      // thumbnail: sniffed type, nosniff, CORP, no-store; cross-site refused; text and unknown names 404
      const g = await fetch(`${U}/file.png`);
      expect([g.status, g.headers.get("content-type"), g.headers.get("x-content-type-options"), g.headers.get("cross-origin-resource-policy"), g.headers.get("cache-control")])
        .toEqual([200, "image/png", "nosniff", "same-origin", "private, no-store"]);
      expect(Buffer.from(await g.arrayBuffer()).toString("base64")).toBe(PNG_1x1);
      expect((await fetch(`${U}/file.png`, { headers: { "sec-fetch-site": "cross-site" } })).status).toBe(403);
      expect((await fetch(`${U}/file.png`, { headers: { "sec-fetch-site": "same-origin" } })).status).toBe(200);
      expect((await fetch(`${U}/notes.txt`)).status).toBe(404);
      expect((await fetch(`${U}/nope.png`)).status).toBe(404);
      expect((await fetch(`${s.base}/api/sessions/99999/uploads/file.png`)).status).toBe(404);
      // /api/me: the stub takes images
      expect(await (await fetch(`${s.base}/api/me`)).json()).toMatchObject({ vision: true, uploadMax: 10 * 1024 * 1024 });
      // stub mode: the provider page route answers (unconfigured here) while inference stays on the stub
      expect([(await fetch(`${s.base}/api/me`).then((r) => r.json())).provider.configured, (await fetch(`${s.base}/api/provider`).then((r) => r.json())).configured]).toEqual([true, false]);
      // message with attachments only: accepted, image sent, state carries references only
      const msg = await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: "", attachments: [{ name: "file.png", display: "내 스크린샷.png" }, { name: "notes.txt" }] }) });
      expect([msg.status, (await msg.json()).images]).toEqual([202, { sent: 1, skipped: 0 }]);
      let st: any = {};
      for (let i = 0; i < 100; i++) { st = await (await fetch(`${s.base}/api/sessions/${id}/state`)).json(); if (!st.busy && st.items?.some((x: any) => x.type === "assistant")) break; await Bun.sleep(100); }
      const user = st.items.find((x: any) => x.type === "user");
      expect(user).toMatchObject({ text: "", attachments: [{ name: "file.png", display: "내 스크린샷.png", image: true, sent: true }, { name: "notes.txt", image: false }] });
      expect(JSON.stringify(st).includes("iVBOR")).toBe(false);
      expect(st.items.find((x: any) => x.type === "assistant").text).toContain(`.piayn/uploads/${id}/file.png`); // the stub echoes the note
      const list = await (await fetch(`${s.base}/api/sessions`)).json();
      expect(list.sessions.find((x: any) => x.id === id).title).toBe("내 스크린샷.png, notes.txt");
      // empty text without attachments, bad / missing attachments
      expect((await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: " " }) })).status).toBe(400);
      const miss = await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: "x", attachments: [{ name: "nope.png" }] }) });
      expect([miss.status, (await miss.json()).code]).toEqual([400, "not_found"]);
      expect((await (await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: "x", attachments: "a" }) })).json()).code).toBe("bad_attachment");
      // the agent overwrites the image with text: the thumbnail is gone (sniffed on every request)
      await fetch(`${s.base}/api/sessions/${id}/messages`, { method: "POST", headers: O, body: JSON.stringify({ text: `STUB_BASH:printf text > .piayn/uploads/${id}/file.png` }) });
      let code = 200;
      for (let i = 0; i < 100 && code === 200; i++) { await Bun.sleep(100); code = (await fetch(`${U}/file.png`)).status; }
      expect(code).toBe(404);
      await waitLog(s, `upload in session ${id}: .piayn/uploads/${id}/file.png (70 bytes, image/png)`);
      expect(s.log()).not.toContain("f3-server-secret-12345678");
    } finally { await s.stop(); }
  }, 90000);
});
