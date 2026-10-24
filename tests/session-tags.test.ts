// Session tags (Stage 3.8h, D151; src/session-tags.ts, src/features/session-tags.ts): the rule (normalizeTags), and
// over HTTP on one stub server: the switch off by default (409 session_tags_off, rows without tags), on (POST replaces
// the list, normalized; refusals; rows carry them; `event: tags` on the list's feed), off again (no tags on rows, 409,
// the stored tags kept), a fork copies them, and they survive a server restart.
// Run: bun test tests/session-tags.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { MAX_TAG_CHARS, MAX_TAGS, normalizeTags, tagsField, TagsInvalid } from "../src/session-tags.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();

const refused = (raw: unknown) => { try { normalizeTags(raw); return ""; } catch (e) { return e instanceof TagsInvalid ? e.code : String(e); } };

describe("normalizeTags (the rule)", () => {
  test("trims, lower cases, drops repeats, sorts; [] is fine", () => {
    expect(normalizeTags([" Bug ", "ui", "BUG", "web/front", "v1.2", "a+b:c_d-e", "한글", "日本"])).toEqual(["a+b:c_d-e", "bug", "ui", "v1.2", "web/front", "日本", "한글"].sort());
    expect(normalizeTags([])).toEqual([]);
    expect(normalizeTags(["x".repeat(MAX_TAG_CHARS)])).toEqual(["x".repeat(MAX_TAG_CHARS)]);
    expect(normalizeTags(["가".repeat(MAX_TAG_CHARS)])).toEqual(["가".repeat(MAX_TAG_CHARS)]); // (code points, not bytes)
    // 10 distinct after repeats are dropped: fine
    expect(normalizeTags([...Array.from({ length: MAX_TAGS }, (_, i) => `t${i}`), "T0", "t1"]).length).toBe(MAX_TAGS);
  });
  test("refuses what is not a list of good names", () => {
    for (const bad of [undefined, null, "bug", { a: 1 }, 5]) expect(refused(bad)).toBe("bad_tags");
    for (const bad of ["", "  ", "two words", "a,b", "-lead", ".x", "#x", "x".repeat(MAX_TAG_CHARS + 1), "tab\tx", "nl\nx", "bidi\u202ex", "zw\u200bx", 7, null]) {
      expect([JSON.stringify(bad), refused([bad])]).toEqual([JSON.stringify(bad), "bad_tags"]);
    }
    expect(refused(Array.from({ length: MAX_TAGS + 1 }, (_, i) => `t${i}`))).toBe("bad_tags");
    expect(refused(Array.from({ length: MAX_TAGS * 2 + 1 }, () => "same"))).toBe("bad_tags"); // (too long a list, even of repeats)
  });
  test("tagsField: the meta's list or nothing (bad entries left out)", () => {
    expect(tagsField({ tags: ["a", "b"] })).toEqual({ tags: ["a", "b"] });
    expect(tagsField({ tags: [] })).toEqual({});
    expect(tagsField({})).toEqual({});
    expect(tagsField(undefined)).toEqual({});
    expect(tagsField({ tags: ["a", 5, "", null] })).toEqual({ tags: ["a"] });
  });
});

/** The list feed's `event: tags` data, as they come. */
function tagEvents(base: string) {
  const seen: any[] = [];
  const ac = new AbortController();
  void (async () => {
    try {
      const r = await fetch(`${base}/api/sessions/events`, { signal: ac.signal });
      const reader = (r.body as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) return;
        buf += dec.decode(value, { stream: true });
        const parts = buf.split("\n\n");
        buf = parts.pop() ?? "";
        for (const p of parts) if (/^event: tags$/m.test(p)) seen.push(JSON.parse(/^data: (.*)$/m.exec(p)![1]!));
      }
    } catch {}
  })();
  return { seen, close: () => ac.abort() };
}
async function until<T>(f: () => Promise<T | undefined | false> | T | undefined | false, what: string, ms = 10_000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await f();
    if (v) return v as T;
    if (Date.now() > end) throw new Error(`timed out: ${what}`);
    await Bun.sleep(20);
  }
}

describe("session tags over HTTP", () => {
  const home = tmpHome("piayn-tags-");
  let s: Srv, c: Client, a = "", b = "";
  beforeAll(async () => {
    s = await startServer({ home, seedProject: true });
    c = client(s.base);
    a = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    b = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
  });
  afterAll(async () => { await s?.stop(); });
  const row = async (id: string) => (await c.get("/api/sessions")).j.sessions.find((x: any) => x.id === id);
  const setSwitch = async (on: boolean) => expect((await c.post("/api/extensions", { id: "session-tags", on })).status).toBe(200);

  test("off by default: the switch is listed off, a POST is 409 session_tags_off, rows carry no tags", async () => {
    const sw = (await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "session-tags");
    expect(sw).toEqual({ id: "session-tags", on: false, default: false, set: false });
    const r = await c.post(`/api/sessions/${a}/tags`, { tags: ["x"] });
    expect([r.status, r.j.code]).toEqual([409, "session_tags_off"]);
    expect((await row(a)).tags).toBeUndefined();
  });

  test("on: POST replaces the list (normalized), the row and every stream follow; refusals", async () => {
    await setSwitch(true);
    const ev = tagEvents(s.base);
    try {
      await Bun.sleep(50); // (the feed is open before the change)
      let r = await c.post(`/api/sessions/${a}/tags`, { tags: ["Bug", " ui ", "bug"] });
      expect([r.status, r.j.tags, r.j.session.id, r.j.session.tags]).toEqual([200, ["bug", "ui"], a, ["bug", "ui"]]);
      expect((await row(a)).tags).toEqual(["bug", "ui"]);
      expect((await row(b)).tags).toBeUndefined(); // (none: no field)
      await until(() => ev.seen.find((e) => e.id === a), "event: tags");
      expect(ev.seen.find((e) => e.id === a)).toEqual({ id: a, tags: ["bug", "ui"] });
      // the list keeps its order: tags do not touch updatedAt
      const before = (await row(a)).updatedAt;
      r = await c.post(`/api/sessions/${a}/tags`, { tags: ["bug", "ui", "web"] });
      expect(r.j.tags).toEqual(["bug", "ui", "web"]);
      expect((await row(a)).updatedAt).toBe(before);
      // refusals change nothing
      for (const [body, code] of [[{ tags: "bug" }, "bad_tags"], [{}, "bad_tags"], [[], "bad_tags"], [{ tags: ["two words"] }, "bad_tags"], [{ tags: Array.from({ length: 11 }, (_, i) => `t${i}`) }, "bad_tags"]] as const) {
        r = await c.post(`/api/sessions/${a}/tags`, body);
        expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), 400, code]);
      }
      expect((await c.post(`/api/sessions/${a}/tags`, { tags: ["x".repeat(2100)] })).status).toBe(413);
      expect((await c.post(`/api/sessions/999999/tags`, { tags: ["x"] })).status).toBe(404);
      expect((await c.call(`/api/sessions/${a}/tags`, { method: "GET" })).status).toBe(405);
      expect((await c.post(`/api/sessions/${a}/tags`, { tags: ["x"] }, { origin: "http://evil.example", "content-type": "application/json" })).status).toBe(403);
      expect((await row(a)).tags).toEqual(["bug", "ui", "web"]);
      // [] removes them
      r = await c.post(`/api/sessions/${b}/tags`, { tags: ["tmp"] });
      expect(r.j.tags).toEqual(["tmp"]);
      r = await c.post(`/api/sessions/${b}/tags`, { tags: [] });
      expect([r.status, r.j.tags, r.j.session.tags]).toEqual([200, [], undefined]);
      expect((await row(b)).tags).toBeUndefined();
      await until(() => ev.seen.find((e) => e.id === b && e.tags.length === 0), "event: tags for the removal");
      expect(s.log()).toContain(`session ${a} tags set (3)`);
    } finally { ev.close(); }
  });

  test("a fork copies the tags; off: rows carry none and a POST is refused, the stored tags stay; on: back", async () => {
    await c.post(`/api/sessions/${a}/messages`, { text: "hello tags" });
    const { state } = await waitReply(c, a, "stub reply: hello tags");
    const answer = state.items.find((i: any) => i.type === "assistant" && i.forkable);
    const f = await c.post(`/api/sessions/${a}/fork`, { entryId: answer.entryId });
    expect(f.status).toBe(201);
    expect((await row(String(f.j.id))).tags).toEqual(["bug", "ui", "web"]);
    await setSwitch(false);
    expect((await row(a)).tags).toBeUndefined();
    expect((await c.post(`/api/sessions/${a}/tags`, { tags: [] })).j.code).toBe("session_tags_off");
    await setSwitch(true);
    expect((await row(a)).tags).toEqual(["bug", "ui", "web"]);
  }, 30_000);

  test("the tags survive a server restart", async () => {
    await s.stop();
    s = await startServer({ home });
    c = client(s.base);
    expect((await row(a)).tags).toEqual(["bug", "ui", "web"]);
  }, 30_000);
});
