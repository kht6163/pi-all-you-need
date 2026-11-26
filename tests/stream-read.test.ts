// Capped body reads (Stage 5.5k, src/stream-read.ts) and the callers that had copies: a request's body (src/server.ts
// readBody, src/webhooks.ts readBytes with its deadline) and a response's (src/provider.ts readCapped: the declared
// Content-Length first). The same answers before and after (the callers' part passes on the code before too, 81b81a5):
// no body, a body at the cap, one byte over (the read cancelled), many chunks, a declared length over the cap (the body
// cancelled, nothing read), a read error, a body that takes too long.
import { describe, expect, test } from "bun:test";
import { readCapped } from "../src/provider.ts";
import { readBody } from "../src/server.ts";
import { readBytes } from "../src/webhooks.ts";

/** A stream of these chunks that records whether it was cancelled and how many chunks were pulled. */
function chunked(parts: string[], o: { fail?: boolean; hang?: boolean } = {}) {
  const seen = { cancelled: false, pulled: 0 };
  const enc = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    pull(c) {
      if (seen.pulled < parts.length) { c.enqueue(enc.encode(parts[seen.pulled++])); return; }
      if (o.fail) { c.error(new Error("read failed")); return; }
      if (o.hang) return new Promise(() => {});
      c.close();
    },
    cancel() { seen.cancelled = true; },
  }, { highWaterMark: 0 });
  return { stream, seen };
}
const req = (s: ReadableStream<Uint8Array> | null) => ({ body: s }) as unknown as Request;
const outcome = async <T>(p: Promise<T>) => { try { return { ok: await p }; } catch (e: any) { return { threw: String(e?.message ?? e), code: e?.code }; } };

describe("capped reads", () => {
  test("server readBody: the text, or undefined past the cap (cancelled)", async () => {
    expect(await readBody(req(null), 4)).toBe("");
    const at = chunked(["ab", "cd"]);
    expect([await readBody(req(at.stream), 4), at.seen.cancelled]).toEqual(["abcd", false]);
    const over = chunked(["ab", "cde", "fg"]);
    expect([await readBody(req(over.stream), 4), over.seen.cancelled, over.seen.pulled]).toEqual([undefined, true, 2]);
    const utf = chunked(["\u00e9"]);
    expect(await readBody(req(utf.stream), 4)).toBe("\u00e9");
    expect(await outcome(readBody(req(chunked(["a"], { fail: true }).stream), 4))).toEqual({ threw: "read failed", code: undefined });
  });

  test("webhooks readBytes: the bytes, too_large (cancelled), timeout (cancelled)", async () => {
    expect((await readBytes(req(null), 4)) as Buffer).toEqual(Buffer.alloc(0));
    const at = chunked(["ab", "cd"]);
    expect([(await readBytes(req(at.stream), 4)).toString(), at.seen.cancelled]).toEqual(["abcd", false]);
    const over = chunked(["abc", "de"]);
    expect([await readBytes(req(over.stream), 4), over.seen.cancelled]).toEqual(["too_large", true]);
    const slow = chunked(["ab"], { hang: true });
    expect([await readBytes(req(slow.stream), 4, 30), slow.seen.cancelled]).toEqual(["timeout", true]);
  });

  test("provider readCapped: the text; a declared length or a body over the cap is too_large", async () => {
    const res = (s: ReadableStream<Uint8Array> | null, len?: number) => new Response(s, { headers: len === undefined ? {} : { "content-length": String(len) } });
    expect(await readCapped(new Response(null), 4)).toBe("");
    expect(await readCapped(res(chunked(["ab", "cd"]).stream), 4)).toBe("abcd");
    const declared = chunked(["ab"]);
    expect([await outcome(readCapped(res(declared.stream, 5), 4)), declared.seen.pulled]).toEqual([{ threw: "response too large", code: "too_large" }, 0]);
    const over = chunked(["abc", "de"]);
    expect([await outcome(readCapped(res(over.stream), 4)), over.seen.cancelled]).toEqual([{ threw: "response too large", code: "too_large" }, true]);
  });
});
