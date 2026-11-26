// Extensions (Stage 3.1a, src/features/extensions.ts): the switch table (ids, orders, defaults), the owner's choices in
// data/extensions.json (600, kept across a restart, a bad file read as none, unknown ids kept), GET / POST
// /api/extensions (shape, 400 / 404 / 405, cross-origin refused), and the first switch end to end: "context-files" off
// leaves the project_context section out of the next request (a running session gets the removal as a prompt patch),
// on puts it back. The stub model reports the section in effect (STUB_SECTION:project_context); no network.
// Stage 3.2e (live): the list's revision (bumped only by a change; counted per settings instance, its `boot`), and
// `event: extensions` {extensions, rev, boot} on every open stream of every client (a session's stream and the list's
// own feed), none for a repeat. Run:
//   bun test tests/extensions.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTEXT_FILES_EXTENSION } from "../src/context-files.ts";
import { EXTENSION_ID, extensionDefaults, ExtensionRefused, extensions, extensionSettings, extensionTable } from "../src/features/extensions.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { missingFrom } from "./helpers/source.ts";
import { client, waitReply, type Client } from "./helpers/http.ts";
import { startServer, TEST_PROJECT, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-ext-");

describe("the switch table and the owner's choices", () => {
  test("register: id and order checked, taken twice throws, listed by order; context-files registered on, at 10", () => {
    const t = extensionTable();
    t.register("b-two", { order: 20, default: false });
    t.register("a-one", { order: 10, default: true });
    expect(t.list().map((e) => e.id)).toEqual(["a-one", "b-two"]);
    const bad = (id: string, opts: any) => { try { t.register(id, opts); return "ok"; } catch (e: any) { return e.message; } };
    expect(bad("a-one", { order: 30, default: true })).toContain("registered twice");
    expect(bad("c-three", { order: 10, default: true })).toContain("registered twice");
    for (const id of ["", "Upper", "1st", "under_score", "x".repeat(41), "__proto__"]) expect(bad(id, { order: 99, default: true })).toContain("invalid id");
    expect(bad("no-default", { order: 98 })).toContain("required");
    expect(EXTENSION_ID.test("x".repeat(40))).toBe(true);
    expect(extensions.get(CONTEXT_FILES_EXTENSION)).toEqual({ id: "context-files", order: 10, default: true });
    // openAgent without settings (tests): every switch at its default; an unknown id throws there too
    expect(extensionDefaults.isEnabled(CONTEXT_FILES_EXTENSION)).toBe(true);
    expect(() => extensionDefaults.isEnabled("no-such")).toThrow(ExtensionRefused);
  });

  test("settings: defaults until chosen, a choice saved 600 and read back, null follows the default, unknown ids", () => {
    const t = extensionTable();
    t.register("on-one", { order: 1, default: true });
    t.register("off-one", { order: 2, default: false });
    const file = join(tmp, "ext-unit.json");
    const s = extensionSettings({ file, table: t });
    expect(s.list()).toEqual([{ id: "on-one", on: true, default: true, set: false }, { id: "off-one", on: false, default: false, set: false }]);
    expect(existsSync(file)).toBe(false); // nothing written until a choice
    expect(s.set("on-one", false)).toEqual({ id: "on-one", on: false, default: true, set: true });
    expect(statSync(file).mode & 0o777).toBe(0o600);
    expect([s.isEnabled("on-one"), s.isEnabled("on-one", "7"), s.isEnabled("off-one")]).toEqual([false, false, false]);
    // another server on the same home reads it back; a choice of an id this build has not got is kept
    writeFileSync(file, JSON.stringify({ version: 1, on: { "on-one": false, "gone-feature": true, Bad_Id: true, "off-one": "yes" } }));
    const s2 = extensionSettings({ file, table: t });
    expect(s2.list().map((e) => [e.id, e.on, e.set])).toEqual([["on-one", false, true], ["off-one", false, false]]);
    s2.set("off-one", true);
    s2.set("on-one", null);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, on: { "gone-feature": true, "off-one": true } });
    expect(s2.list().map((e) => [e.id, e.on, e.set])).toEqual([["on-one", true, false], ["off-one", true, true]]);
    const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e) { return e instanceof ExtensionRefused ? `${e.status} ${e.code}` : String(e); } };
    expect([code(() => s2.isEnabled("nope")), code(() => s2.set("nope", true)), code(() => s2.set("__proto__", true))]).toEqual(["404 unknown_extension", "404 unknown_extension", "404 unknown_extension"]);
  });

  test("rev: greater after a change (also back to the default), the same after a repeat; listeners still hear every save; a new instance has another boot", () => {
    const t = extensionTable();
    t.register("one", { order: 1, default: true });
    const s = extensionSettings({ file: join(tmp, "ext-rev.json"), table: t });
    const heard: boolean[] = [];
    s.onChange((v) => heard.push(v.on));
    const r0 = s.rev();
    expect([r0, typeof s.boot, s.boot.length > 0]).toEqual([1, "string", true]);
    const revs = [false, false, null, null, true, null].map((on) => { s.set("one", on as boolean | null); return s.rev(); });
    // off (changed), off again (same), default (changed), default again (same), on = the default but chosen (changed), default (changed)
    expect([revs[0]! > r0, revs[1] === revs[0], revs[2]! > revs[1]!, revs[3] === revs[2], revs[4]! > revs[3]!, revs[5]! > revs[4]!]).toEqual([true, true, true, true, true, true]);
    expect(heard).toEqual([false, false, true, true, true, true]);
    // a restarted server (same file): its revisions start over, below the ones a browser may still hold (no wall clock:
    // a clock stepped back must not matter), under another boot (the browser takes its lists: ui-extensions extensionNewer)
    const again = extensionSettings({ file: join(tmp, "ext-rev.json"), table: t });
    expect([again.rev(), again.rev() < s.rev(), again.boot === s.boot, again.isEnabled("one")]).toEqual([1, true, false, true]);
  });

  test("a bad file is read as no choice (logged, masked) and replaced by the next choice", () => {
    const t = extensionTable();
    t.register("one", { order: 1, default: true });
    const file = join(tmp, "ext-bad.json");
    const logs: string[] = [];
    for (const bad of ["{not json", "[]", JSON.stringify({ on: [true] }), "null"]) {
      writeFileSync(file, bad);
      expect(extensionSettings({ file, table: t, log: (...a) => logs.push(a.join(" ")) }).isEnabled("one")).toBe(true);
    }
    expect(logs.length).toBe(4);
    expect(logs.every((l) => l.includes("cannot be used") && l.includes("every extension follows its default"))).toBe(true);
    const s = extensionSettings({ file, table: t, log: () => {} });
    s.set("one", false);
    expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ version: 1, on: { one: false } });
  });
});

describe("over HTTP (stub server)", () => {
  let srv: Srv, c: Client, home: string, sid = "";
  beforeAll(async () => {
    home = join(tmp, "home");
    srv = await startServer({ home, seedProject: true, env: { HOME: join(tmp, "fake-home") } });
    c = client(srv.base);
    writeFileSync(join(home, "workspace", "AGENTS.md"), "Extension test rules: say hello.\n");
    sid = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
  });
  afterAll(() => srv?.stop());
  const section = async (id: string) => {
    await c.post(`/api/sessions/${id}/messages`, { text: "STUB_SECTION:project_context" });
    return (await waitReply(c, id, "project_context=")).text;
  };

  test("GET lists the switches; POST checks its body and method; another origin is refused", async () => {
    let r = await c.get("/api/extensions");
    // (memory: Stage 3.1b's switch, tests/memory.test.ts; other features add theirs: the known ones in order)
    expect([r.status, Object.keys(r.j).sort(), typeof r.j.rev, typeof r.j.boot]).toEqual([200, ["boot", "extensions", "rev"], "number", "string"]);
    expect(missingFrom(r.j.extensions, [{ id: "context-files", on: true, default: true, set: false }, { id: "memory", on: true, default: true, set: false }], (a, b) => JSON.stringify(a) === JSON.stringify(b))).toEqual([]);
    for (const body of [{}, { id: "context-files" }, { id: "context-files", on: "off" }, { id: 5, on: true }, [], "null"]) {
      r = await c.post("/api/extensions", body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), 400, "bad_extension"]);
    }
    r = await c.post("/api/extensions", "{nope");
    expect([r.status, r.j.code]).toEqual([400, "bad_json_body"]);
    r = await c.post("/api/extensions", { id: "context-files", on: false, pad: "x".repeat(2000) });
    expect(r.status).toBe(413);
    r = await c.post("/api/extensions", { id: "no-such", on: true });
    expect([r.status, r.j.code]).toEqual([404, "unknown_extension"]);
    r = await c.call("/api/extensions", { method: "PUT", headers: { origin: srv.base, "content-type": "application/json" }, body: "{}" });
    expect(r.status).toBe(405);
    r = await c.post("/api/extensions", { id: "context-files", on: false }, { origin: "http://evil.example", "content-type": "application/json" });
    expect(r.status).toBe(403);
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "context-files").on).toBe(true);
    expect(existsSync(join(home, "data", "extensions.json"))).toBe(false);
  });

  test("(Stage 5.3a) GUIDE.md's switch table: a row for every switch the server registers, with its default", async () => {
    const rows = new Map<string, string>();
    for (const m of readFileSync(join(ROOT, "GUIDE.md"), "utf8").matchAll(/^\| `([a-z][a-z0-9-]*)` \| (on|off) \|/gm)) rows.set(m[1]!, m[2]!);
    const got = (await c.get("/api/extensions")).j.extensions as { id: string; default: boolean }[];
    expect(got.length).toBeGreaterThan(10);
    expect(got.filter((e) => rows.get(e.id) !== (e.default ? "on" : "off")).map((e) => `${e.id} ${e.default ? "on" : "off"}: ${rows.get(e.id) ?? "no row"}`)).toEqual([]);
  });

  test("live: a change from one client reaches every open stream of another (list feed, session stream); a repeat sends nothing", async () => {
    const ac = new AbortController();
    const got: Record<string, any[]> = { list: [], session: [] };
    // `event: extensions` payloads of one stream, in order (a second client: its own connection, no cookie needed: auth off)
    const listen = async (path: string, into: any[]) => {
      const r = await fetch(`${srv.base}${path}`, { signal: ac.signal });
      const reader = (r.body as ReadableStream<Uint8Array>).getReader();
      const dec = new TextDecoder();
      let buf = "";
      void (async () => {
        try {
          for (;;) {
            const { value, done } = await reader.read();
            if (done) return;
            buf += dec.decode(value, { stream: true });
            const parts = buf.split("\n\n");
            buf = parts.pop() ?? "";
            for (const p of parts) if (/^event: extensions$/m.test(p)) into.push(JSON.parse(/^data: (.*)$/m.exec(p)![1]!));
          }
        } catch {}
      })();
    };
    const until = async (ok: () => boolean) => { for (const end = Date.now() + 5000; !ok() && Date.now() < end; ) await Bun.sleep(10); };
    try {
      await listen("/api/sessions/events", got.list!);
      await listen(`/api/sessions/${sid}/events`, got.session!);
      // both streams are registered once each answers its first bytes; a GET in between proves the server took them
      for (const end = Date.now() + 5000; (await c.get("/api/debug/streams")).j.streams < 2 && Date.now() < end; ) await Bun.sleep(10);
      const a = client(srv.base);
      const r1 = await a.post("/api/extensions", { id: "context-files", on: false });
      await until(() => got.list!.length >= 1 && got.session!.length >= 1);
      const want1 = { extensions: r1.j.extensions, rev: r1.j.rev, boot: r1.j.boot };
      expect([got.list, got.session]).toEqual([[want1], [want1]]);
      // the same choice again: same revision, no event; the next real change is the next event on both
      const r2 = await a.post("/api/extensions", { id: "context-files", on: false });
      expect([r2.status, r2.j.rev, r2.j.boot]).toEqual([200, r1.j.rev, r1.j.boot]);
      const r3 = await a.post("/api/extensions", { id: "context-files", on: null });
      expect(r3.j.rev).toBeGreaterThan(r1.j.rev);
      await until(() => got.list!.length >= 2 && got.session!.length >= 2);
      const want3 = { extensions: r3.j.extensions, rev: r3.j.rev, boot: r3.j.boot };
      expect([got.list, got.session]).toEqual([[want1, want3], [want1, want3]]);
      expect(want3.extensions.find((e: any) => e.id === "context-files")).toEqual({ id: "context-files", on: true, default: true, set: false });
      // ids and booleans only
      expect([Object.keys(want3).sort(), want3.boot]).toEqual([["boot", "extensions", "rev"], r1.j.boot]);
    } finally { ac.abort(); }
  });

  test("context-files: on by default; off leaves project_context out (patch in a running session, none in a new one); on again", async () => {
    const on = await section(sid);
    expect(on).toContain(`<file path="${realpathSync(join(home, "workspace"))}/AGENTS.md">\nExtension test rules: say hello.`);
    let r = await c.post("/api/extensions", { id: "context-files", on: false });
    expect([r.status, r.j.ok, r.j.extension, r.j.rev, r.j.boot]).toEqual([200, true, { id: "context-files", on: false, default: true, set: true }, ...(({ rev, boot }) => [rev, boot])((await c.get("/api/extensions")).j)]);
    // the whole list comes back: the known rows in their order (other features' switches anywhere: Stage 3.3c)
    expect(missingFrom(r.j.extensions, [{ id: "context-files", on: false, default: true, set: true }, { id: "memory", on: true, default: true, set: false }], (a: any, b: any) => JSON.stringify(a) === JSON.stringify(b))).toEqual([]);
    expect(statSync(join(home, "data", "extensions.json")).mode & 0o777).toBe(0o600);
    expect(srv.log()).toContain("extension context-files: off");
    expect(await section(sid)).toBe("project_context=(none)");
    const fresh = (await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id;
    expect(await section(fresh)).toBe("project_context=(none)");
    // back at the default: follows it again (nothing chosen is stored)
    r = await c.post("/api/extensions", { id: "context-files", on: null });
    expect(r.j.extension).toEqual({ id: "context-files", on: true, default: true, set: false });
    expect(JSON.parse(readFileSync(join(home, "data", "extensions.json"), "utf8"))).toEqual({ version: 1, on: {} });
    expect(await section(sid)).toContain("Extension test rules: say hello.");
  }, 60000);
});
