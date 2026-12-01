// Stage 4.6b (D213): attached images made ready for the model as they upload (src/model-images.ts ModelImages; after
// pi-pocket (MIT) a02496d0 and 2c24151a). The queue: two at a time, each place its own processor; uploads wait at most
// `ahead` deep; a send's image goes ahead of the uploads waiting and takes a waiting upload of its own file over. The
// prepared images: used only for the file they were made from (stamp and bytes), per limits, a failure not kept, kept
// least recently used first out (bytes and count), a deleted session's dropped. Then src/upload.ts on top of it with a
// plain file helper: prepareAhead, forMessage's side-by-side preparing (a failed one gives its place), present().
// Run: bun test tests/model-images.test.ts
import { describe, expect, test } from "bun:test";
import { lstatSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelImages, PREP_AHEAD, PREP_AT_ONCE, type PrepSource } from "../src/model-images.ts";
import { MAX_ATTACHMENTS, Uploads, UploadError } from "../src/upload.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";

cleanEnv();
const tmp = tmpHome("piayn-model-images-");
const LIM = { maxWidth: 2000, maxHeight: 2000, maxBytes: 2 * 1024 * 1024 };
const tick = async (n = 5) => { for (let i = 0; i < n; i++) await Bun.sleep(0); };
const src = (tag: string, stamp = "1:1"): PrepSource => ({ bytes: new TextEncoder().encode(tag), mime: "image/png", stamp });
const key = (path: string, session = "1", limits = LIM) => ({ session, path, limits });

/** Fake processors: every prepare waits until the test lets it finish (`finish(tag)`, its bytes as text). */
function fakeProcessors() {
  const calls: { tag: string; limits: any; done: (v: any) => void }[] = [];
  let made = 0;
  const processor = async () => {
    made++;
    return { prepare: (bytes: Uint8Array, mime: string, limits: any) => new Promise<any>((done) => calls.push({ tag: new TextDecoder().decode(bytes), limits, done })) };
  };
  /** Let the oldest call for `tag` finish: an image whose data is `data` (default: the tag), or none (undefined). */
  const finish = async (tag: string, data: string | null = tag) => {
    const i = calls.findIndex((c) => c.tag === tag);
    if (i < 0) throw new Error(`no prepare call for ${tag}: ${calls.map((c) => c.tag)}`);
    const [c] = calls.splice(i, 1);
    c!.done(data === null ? undefined : { data, mimeType: "image/png" });
    await tick();
  };
  return { calls, processor, finish, made: () => made };
}

describe("ModelImages: the queue", () => {
  test("two at a time, each place its own processor; uploads wait at most `ahead` deep, one past it is not taken; a waiting upload reads its file in its turn", async () => {
    expect([PREP_AT_ONCE, PREP_AHEAD]).toEqual([2, 24]);
    const f = fakeProcessors();
    const mi = new ModelImages({ processor: f.processor, ahead: 3 });
    const reads: string[] = [];
    const taken = ["u0", "u1", "u2", "u3", "u4", "u5"].map((t) => mi.ahead(key(`/up/${t}.png`), src(t), async () => { reads.push(t); return src(t); }));
    expect(taken).toEqual([true, true, true, true, true, false]);
    await tick();
    expect([f.calls.map((c) => c.tag), f.made(), mi.work()]).toEqual([["u0", "u1"], 2, { running: 2, waiting: 3, ready: 0, bytes: 0 }]);
    expect(reads).toEqual([]); // the two that started have the stored bytes
    await f.finish("u0");
    expect([f.calls.map((c) => c.tag), reads, f.made()]).toEqual([["u1", "u2"], ["u2"], 2]); // no third processor
    for (const t of ["u1", "u2", "u3", "u4"]) await f.finish(t);
    expect(reads).toEqual(["u2", "u3", "u4"]);
    expect(mi.work()).toEqual({ running: 0, waiting: 0, ready: 5, bytes: 10 });
    // the same file again (same stamp): already made, not taken; one past `ahead` was simply not made (its send makes it)
    expect(mi.ahead(key("/up/u0.png"), src("u0"), async () => src("u0"))).toBe(false);
  });

  test("a send's image goes ahead of the uploads waiting (after earlier sends'); a waiting upload of the send's own file is made as the send's, with its bytes", async () => {
    const f = fakeProcessors();
    const mi = new ModelImages({ processor: f.processor });
    const reads: string[] = [];
    for (const t of ["u0", "u1", "u2", "u3", "u4"]) mi.ahead(key(`/up/${t}.png`), src(t), async () => { reads.push(t); return src(t); });
    await tick();
    const s1 = mi.get(key("/up/s1.png"), src("s1"));
    const s2 = mi.get(key("/up/s2.png"), src("s2"));
    const own = mi.get(key("/up/u4.png"), src("u4-now", "2:2")); // u4 waits: taken over with the send's bytes
    await tick();
    expect(mi.work().waiting).toBe(5); // u2, u3 and the three sends' (u4's upload turn is gone)
    await f.finish("u0");
    await f.finish("u1");
    expect(f.calls.map((c) => c.tag)).toEqual(["s1", "s2"]);
    await f.finish("s1");
    expect(f.calls.map((c) => c.tag)).toEqual(["s2", "u4-now"]);
    await f.finish("s2");
    await f.finish("u4-now");
    expect([(await s1)?.data, (await s2)?.data, (await own)?.data]).toEqual(["s1", "s2", "u4-now"]);
    expect(f.calls.map((c) => c.tag)).toEqual(["u2", "u3"]);
    expect(reads).toEqual(["u2", "u3"]); // u4's file was never read for its upload turn
    await f.finish("u2");
    await f.finish("u3");
    expect(mi.work()).toMatchObject({ running: 0, waiting: 0 });
  });
});

describe("ModelImages: prepared images", () => {
  test("used only for the file it was made from: the same stamp and bytes, the same limits; a changed file is made again; a failure is not kept", async () => {
    const f = fakeProcessors();
    const mi = new ModelImages({ processor: f.processor });
    mi.ahead(key("/up/a.png"), src("a"), async () => src("a"));
    await tick();
    await f.finish("a", "A1");
    const first = await mi.get(key("/up/a.png"), src("a"));
    expect([first?.data, f.calls.length]).toEqual(["A1", 0]); // made at upload, not again
    expect(await mi.get(key("/up/a.png"), src("a"))).toBe(first!); // the same object each time
    // another stamp (a rewrite): made again
    let p = mi.get(key("/up/a.png"), src("a", "1:2"));
    await tick();
    expect(f.calls.map((c) => c.tag)).toEqual(["a"]);
    await f.finish("a", "A2");
    expect((await p)?.data).toBe("A2");
    // the same stamp, other bytes (an mtime set back): made again from these bytes
    p = mi.get(key("/up/a.png"), src("b", "1:2"));
    await tick();
    expect(f.calls.map((c) => c.tag)).toEqual(["b"]);
    await f.finish("b", "B");
    expect((await p)?.data).toBe("B");
    // other limits (another model): its own image
    p = mi.get(key("/up/a.png", "1", { ...LIM, maxWidth: 1000 }), src("b", "1:2"));
    await tick();
    expect(f.calls.map((c) => c.limits.maxWidth)).toEqual([1000]);
    await f.finish("b", "B-small");
    expect([(await p)?.data, (await mi.get(key("/up/a.png"), src("b", "1:2")))?.data, f.calls.length]).toEqual(["B-small", "B", 0]);
    // a prepare that gives nothing (cannot decode) or throws: not kept, the next send tries again
    mi.ahead(key("/up/bad.png"), src("bad"), async () => src("bad"));
    await tick();
    await f.finish("bad", null);
    p = mi.get(key("/up/bad.png"), src("bad"));
    await tick();
    expect(f.calls.map((c) => c.tag)).toEqual(["bad"]);
    await f.finish("bad", null);
    expect(await p).toBeUndefined();
    const broken = new ModelImages({ processor: async () => ({ prepare: async () => { throw new Error("no wasm"); } }) });
    expect(await broken.get(key("/up/a.png"), src("a"))).toBeUndefined();
    expect(broken.work()).toEqual({ running: 0, waiting: 0, ready: 0, bytes: 0 });
    // a processor that cannot start: undefined, and made again next time
    let starts = 0;
    const late = new ModelImages({ processor: async () => { if (++starts === 1) throw new Error("no worker"); return { prepare: async (b: Uint8Array) => ({ data: "ok", mimeType: "image/png" }) }; }, atOnce: 1 });
    expect(await late.get(key("/up/a.png"), src("a"))).toBeUndefined();
    expect((await late.get(key("/up/a.png"), src("a")))?.data).toBe("ok");
  });

  test("kept least recently used first out, within the bytes and the count; a deleted session's go (waiting ones are not made)", async () => {
    const f = fakeProcessors();
    const mi = new ModelImages({ processor: f.processor, keepBytes: 25, keep: 3 });
    const make = async (t: string, session = "1") => { mi.ahead(key(`/up/${t}.png`, session), src(t), async () => src(t)); await tick(); await f.finish(t, t.repeat(10).slice(0, 10)); };
    await make("a");
    await make("b");
    expect(mi.work()).toMatchObject({ ready: 2, bytes: 20 });
    await mi.get(key("/up/a.png"), src("a")); // a used: b is now the oldest
    await make("c");
    expect(mi.work()).toMatchObject({ ready: 2, bytes: 20 });
    expect(f.calls.length).toBe(0);
    void mi.get(key("/up/b.png"), src("b")); // b went: made again
    await tick();
    expect(f.calls.map((c) => c.tag)).toEqual(["b"]);
    await f.finish("b");
    // the count: three of 5 bytes fit 25 bytes, a fourth does not fit 3
    const small = new ModelImages({ processor: f.processor, keepBytes: 1000, keep: 3 });
    for (const t of ["p", "q", "r", "s"]) { small.ahead(key(`/up/${t}.png`), src(t), async () => src(t)); await tick(); await f.finish(t, "12345"); }
    expect(small.work()).toEqual({ running: 0, waiting: 0, ready: 3, bytes: 15 });
    // forget: session 2's ready and waiting ones go, session 1's stay
    const g = fakeProcessors();
    const mf = new ModelImages({ processor: g.processor });
    const reads: string[] = [];
    for (const [t, s] of [["x1", "1"], ["y1", "2"], ["y2", "2"], ["y3", "2"], ["x2", "1"]] as const) mf.ahead(key(`/up/${t}.png`, s), src(t), async () => { reads.push(t); return src(t); });
    await tick();
    await g.finish("x1");
    await g.finish("y1");
    expect(mf.work()).toMatchObject({ running: 2, waiting: 1, ready: 2 }); // y2, y3 run; x2 waits
    mf.forget("2");
    expect(mf.work()).toMatchObject({ ready: 1, bytes: 2 });
    await g.finish("y2");
    await g.finish("y3");
    await g.finish("x2");
    expect(mf.work()).toEqual({ running: 0, waiting: 0, ready: 2, bytes: 4 }); // x1, x2 (y2 and y3 ran on but were not kept)
    mf.ahead(key("/up/z.png", "2"), src("z"), async () => src("z"));
    mf.ahead(key("/up/w.png", "2"), src("w"), async () => src("w"));
    mf.ahead(key("/up/v.png", "2"), src("v"), async () => { reads.push("v"); return src("v"); });
    mf.forget("2"); // v waits: never read nor made
    await tick();
    await g.finish("z");
    await g.finish("w");
    expect([reads.includes("v"), g.calls.length, mf.work()]).toEqual([false, 0, { running: 0, waiting: 0, ready: 2, bytes: 4 }]);
  });
});

// A plain file helper (a stand-in: the logic is what is tested here; tests/unit-uploads.test.ts runs the real helper).
function plainFs() {
  const ok = (value: unknown) => ({ ok: true, value });
  const fail = (code: string) => ({ ok: false, error: { code, message: code } });
  return {
    async call(m: string, a: any[]) {
      try {
        if (m === "createDir") { mkdirSync(a[0], { recursive: true }); return ok(null); }
        if (m === "listDir") return ok(readdirSync(a[0]).map((name) => ({ name, kind: lstatSync(join(a[0], name)).isDirectory() ? "directory" : "file" })));
        if (m === "createNewFile") { writeFileSync(a[0], a[1], { flag: "wx" }); return ok(null); }
        if (m === "fileInfo") { const s = lstatSync(a[0]); return ok({ kind: s.isFile() ? "file" : s.isDirectory() ? "directory" : "symlink", size: s.size, mtimeMs: s.mtimeMs }); }
        if (m === "readBinaryFile") return ok(new Uint8Array(readFileSync(a[0])));
        return fail("invalid");
      } catch (e: any) { return fail(e?.code === "EEXIST" ? "already_exists" : "not_found"); }
    },
  };
}
// Images whose bytes are a PNG signature + IHDR (sniffImage) and then a tag the fake processor reads back.
const PNG_HEAD = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJ", "base64");
const png = (tag: string) => new Uint8Array(Buffer.concat([PNG_HEAD, Buffer.from(`|${tag}`)]));
const tagOf = (b: Uint8Array) => Buffer.from(b).toString("latin1").split("|")[1] ?? "?";

describe("Uploads with ModelImages", () => {
  test("prepareAhead makes an upload ready; forMessage uses it, makes the rest side by side (two at a time), and an image that cannot be made gives its place to the next", async () => {
    const w = join(tmp, "up1");
    mkdirSync(w, { recursive: true });
    let running = 0, most = 0;
    const prepared: string[] = [];
    const waits = new Map<string, () => void>();
    const prep = new ModelImages({
      processor: async () => ({
        prepare: async (b: Uint8Array) => {
          const tag = tagOf(b);
          prepared.push(tag);
          running++; most = Math.max(most, running);
          await new Promise<void>((r) => (tag.startsWith("slow") ? waits.set(tag, r) : setTimeout(r, 5)));
          running--;
          return tag.startsWith("bad") ? undefined : { data: `made:${tag}`, mimeType: "image/png" };
        },
      }),
    });
    const up = new Uploads({ fs: plainFs(), workspace: w, images: async () => { throw new Error("not this one"); }, prep });
    const model = { vision: true, limits: LIM, maxImages: 4 };
    const a = await up.save("7", "a.png", png("a"));
    const SET = 1_700_000_000; // whole seconds: utimes keeps them exactly (set back after a rewrite below)
    utimesSync(join(w, "uploads/7/a.png"), SET, SET);
    await up.prepareAhead("7", a, png("a"), model);
    for (let i = 0; i < 100 && prep.work().ready < 1; i++) await Bun.sleep(5);
    expect([prepared, prep.work().ready]).toEqual([["a"], 1]);
    // no vision, too few images allowed, not an image: nothing made ahead
    const t = await up.save("7", "t.txt", new TextEncoder().encode("text"));
    await up.prepareAhead("7", t, new TextEncoder().encode("text"), model);
    await up.prepareAhead("7", a, png("a2"), { ...model, vision: false });
    await up.prepareAhead("7", a, png("a3"), { ...model, maxImages: 0 });
    await tick();
    expect(prepared).toEqual(["a"]);
    // the send: a ready, slow1..slow3 made now, two at a time
    for (const n of ["slow1", "slow2", "slow3"]) await up.save("7", `${n}.png`, png(n));
    const sending = up.forMessage("7", ["a.png", "slow1.png", "slow2.png", "slow3.png", "t.txt"].map((name) => ({ name })), model);
    for (let i = 0; i < 100 && waits.size < 2; i++) await Bun.sleep(5);
    expect([...waits.keys()]).toEqual(["slow1", "slow2"]);
    expect(most).toBe(2);
    for (const n of ["slow1", "slow2"]) waits.get(n)!();
    for (let i = 0; i < 100 && !waits.has("slow3"); i++) await Bun.sleep(5);
    waits.get("slow3")!();
    const m = await sending;
    expect([m.images.map((x) => x.data), m.skipped, prepared]).toEqual([["made:a", "made:slow1", "made:slow2", "made:slow3"], 0, ["a", "slow1", "slow2", "slow3"]]);
    expect(m.refs.map((r) => [r.name, r.sent])).toEqual([["a.png", true], ["slow1.png", true], ["slow2.png", true], ["slow3.png", true], ["t.txt", false]]);
    expect(m.note.split("\n").filter((l) => l.includes("shown to you as an image")).length).toBe(4);
    // sent again: every image is ready (nothing made again)
    expect((await up.forMessage("7", [{ name: "slow3.png" }], model)).images[0]!.data).toBe("made:slow3");
    expect(prepared.length).toBe(4);
    // at most one image: the first cannot be made, the second takes its place (read again then), the third waits out
    for (const n of ["bad1", "b2", "b3"]) await up.save("7", `${n}.png`, png(n));
    const one = await up.forMessage("7", ["bad1.png", "b2.png", "b3.png"].map((name) => ({ name })), { ...model, maxImages: 1 });
    expect([one.images.map((x) => x.data), one.skipped]).toEqual([["made:b2"], 2]);
    expect(one.note).toContain("bad1.png (image/png, ");
    expect(one.note.split("\n").slice(1).map((l) => l.replace(/^.*bytes; (.*)\)$/, "$1"))).toEqual(["not shown: the image could not be prepared for the model", "shown to you as an image in this message", "not shown: at most 1 images per message"]);
    // a rewrite after its upload, size and mtime put back: made again from what is there now
    writeFileSync(join(w, "uploads/7/a.png"), png("A")); // same length as "a"
    utimesSync(join(w, "uploads/7/a.png"), SET, SET);
    expect(lstatSync(join(w, "uploads/7/a.png")).mtimeMs).toBe(SET * 1000);
    expect((await up.forMessage("7", [{ name: "a.png" }], model)).images[0]!.data).toBe("made:A");
  });

  test("present: which of a composer's kept names are stored files of the session's folder; at most MAX_ATTACHMENTS names", async () => {
    const w = join(tmp, "up2");
    mkdirSync(w, { recursive: true });
    const up = new Uploads({ fs: plainFs(), workspace: w, images: async () => { throw new Error("none"); } });
    await up.save("3", "a.png", png("a"));
    await up.save("3", "notes.txt", new TextEncoder().encode("hello\n"));
    mkdirSync(join(w, "uploads/3/dir.png"));
    expect(await up.present("3", ["a.png", "notes.txt", "gone.png", "dir.png", "../a.png", "a.png", ".x"])).toEqual([{ name: "a.png", size: PNG_HEAD.length + 2 }, { name: "notes.txt", size: 6 }]);
    expect(await up.present("4", ["a.png"])).toEqual([]); // another session's folder
    expect(await up.present("3", [])).toEqual([]);
    const err = await up.present("3", Array.from({ length: MAX_ATTACHMENTS + 1 }, (_, i) => `f${i}.txt`)).catch((e) => e);
    expect([err instanceof UploadError, err.status, err.code]).toEqual([true, 400, "bad_attachment"]);
  });
});
