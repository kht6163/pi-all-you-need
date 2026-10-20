// Extensions (Stage 3.1a, src/features/extensions.ts): the switch table (ids, orders, defaults), the owner's choices in
// data/extensions.json (600, kept across a restart, a bad file read as none, unknown ids kept), GET / POST
// /api/extensions (shape, 400 / 404 / 405, cross-origin refused), and the first switch end to end: "context-files" off
// leaves the project_context section out of the next request (a running session gets the removal as a prompt patch),
// on puts it back. The stub model reports the section in effect (STUB_SECTION:project_context); no network. Run:
//   bun test tests/extensions.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CONTEXT_FILES_EXTENSION } from "../src/context-files.ts";
import { EXTENSION_ID, extensionDefaults, ExtensionRefused, extensions, extensionSettings, extensionTable } from "../src/features/extensions.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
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
    // (memory: Stage 3.1b's switch, tests/memory.test.ts)
    expect([r.status, r.j]).toEqual([200, { extensions: [{ id: "context-files", on: true, default: true, set: false }, { id: "memory", on: true, default: true, set: false }] }]);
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
    expect((await c.get("/api/extensions")).j.extensions[0].on).toBe(true);
    expect(existsSync(join(home, "data", "extensions.json"))).toBe(false);
  });

  test("context-files: on by default; off leaves project_context out (patch in a running session, none in a new one); on again", async () => {
    const on = await section(sid);
    expect(on).toContain(`<file path="${realpathSync(join(home, "workspace"))}/AGENTS.md">\nExtension test rules: say hello.`);
    let r = await c.post("/api/extensions", { id: "context-files", on: false });
    expect([r.status, r.j.ok, r.j.extension, r.j.extensions]).toEqual([200, true, { id: "context-files", on: false, default: true, set: true }, [{ id: "context-files", on: false, default: true, set: true }, { id: "memory", on: true, default: true, set: false }]]);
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
