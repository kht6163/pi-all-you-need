// Design mode's comments (Stage 4.0c, D189; src/features/design.ts, src/design/target.ts): checkTarget's rules (the
// app's checkDesignMessage is tested in tests/ui-design.test.ts with the same table), and the routes GET / POST
// /design/<did>/comments, PATCH / DELETE /comments/<id>: a target checked again (400 bad_target), the text's bounds, the
// sent mark, another design's or session's comment 404, the switch off 409, no Origin 403, the list's open / total
// counts. Stub server. Run: bun test tests/design-comments.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { checkTarget } from "../src/design/target.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-comments-");
const P = join(tmp, "proj"), HOME = join(tmp, "home");
const T = { kind: "pid", id: "hero-title", tag: "h1", text: "Hello", at: { x: 0.25, y: 0.5 } };

describe("checkTarget (src/design/target.ts)", () => {
  test("known fields only, into a new object; ids, selectors, tags, text and the pin's place bounded", () => {
    expect(checkTarget({ ...T, extra: 1, __proto__: { kind: "x" } })).toEqual(T);
    expect(checkTarget({ kind: "selector", selector: "body > div:nth-of-type(2)", tag: "div", text: "", at: { x: 2, y: -1 } })).toEqual({ kind: "selector", selector: "body > div:nth-of-type(2)", tag: "div", text: "", at: { x: 1, y: 0 } });
    expect(checkTarget({ ...T, text: "a\u0000b\u2028c" + "x".repeat(300) })!.text).toBe(`a b c${"x".repeat(195)}`);
    for (const bad of [null, [], "x", { ...T, kind: "evil" }, { ...T, id: "a b" }, { ...T, id: "x".repeat(101) }, { ...T, tag: "H1" }, { ...T, tag: "<b>" },
      { ...T, at: { x: NaN, y: 0 } }, { ...T, at: { x: "1", y: 0 } }, { ...T, at: null }, { kind: "selector", tag: "div", text: "", at: { x: 0, y: 0 } },
      { kind: "selector", selector: "x".repeat(301), tag: "div", text: "", at: { x: 0, y: 0 } }, { kind: "selector", selector: "a\nb", tag: "div", text: "", at: { x: 0, y: 0 } }, { ...T, id: undefined }]) {
      expect([bad, checkTarget(bad)]).toEqual([bad, undefined]);
    }
  });
});

describe("comment routes", () => {
  let s: Srv, c: ReturnType<typeof client>, id = "", other = "";
  const url = (sid: string, did = "h-landing", cid?: string) => `/api/sessions/${sid}/design/${did}/comments${cid ? `/${cid}` : ""}`;
  const send = (method: string, path: string, body?: unknown) => fetch(`${s.base}${path}`, { method, headers: { origin: s.base, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) as any }));
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    writeFileSync(join(P, "landing.html"), `<!doctype html><h1 data-pid="hero-title">Hello</h1>`);
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home") } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    const pid = p.j.project?.id ?? p.j.id;
    id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    other = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
    expect((await c.post(`/api/sessions/${id}/design/open`, { path: "landing.html" })).j.design).toBe("h-landing");
  }, 40_000);
  afterAll(() => s?.stop());

  test("add, list, patch (text, resolved, sent), delete; the list's counts", async () => {
    const a = await send("POST", url(id), { version: 1, target: { ...T, extra: "x" }, text: "  Shorter title  " });
    expect(a.status).toBe(200);
    expect(a.j.comment).toMatchObject({ id: "1", design: "h-landing", version: 1, target: T, text: "Shorter title", resolved: false });
    expect((await send("POST", url(id), { version: 1, target: { ...T, id: "plan-pro" }, text: "Highlight" })).status).toBe(200);
    expect((await c.get(url(id))).j.comments.map((x: any) => x.id)).toEqual(["1", "2"]);
    expect((await c.get(`/api/sessions/${id}/design`)).j.comments).toEqual({ "h-landing": { open: 2, total: 2 } });
    const p = await send("PATCH", url(id, "h-landing", "1"), { resolved: true, text: "One line" });
    expect([p.status, p.j.comment.resolved, p.j.comment.text]).toEqual([200, true, "One line"]);
    const sent = await send("PATCH", url(id, "h-landing", "2"), { sent: true });
    expect(typeof sent.j.comment.sentAt).toBe("number");
    expect((await c.get(`/api/sessions/${id}/design`)).j.comments).toEqual({ "h-landing": { open: 1, total: 2 } });
    expect((await send("DELETE", url(id, "h-landing", "1"))).status).toBe(200);
    expect((await c.get(url(id))).j.comments.map((x: any) => x.id)).toEqual(["2"]);
  });

  test("refusals: a bad target or text 400, no such version / design / comment 404, another session's 404, no Origin 403, switch off 409", async () => {
    expect((await send("POST", url(id), { version: 1, target: { ...T, kind: "script" }, text: "x" })).j.code).toBe("bad_target");
    expect((await send("POST", url(id), { version: 1, target: T, text: "" })).j.code).toBe("bad_comment");
    expect((await send("POST", url(id), { version: 1, target: T, text: "x".repeat(2001) })).j.code).toBe("bad_comment");
    expect((await send("POST", url(id), { version: "1", target: T, text: "x" })).j.code).toBe("bad_comment");
    expect((await send("POST", url(id), { version: 9, target: T, text: "x" })).status).toBe(404);
    expect((await send("POST", url(id, "h-none"), { version: 1, target: T, text: "x" })).status).toBe(404);
    expect((await send("PATCH", url(id, "h-landing", "2"), { sent: false })).j.code).toBe("bad_comment");
    expect((await send("PATCH", url(id, "h-landing", "2"), {})).j.code).toBe("bad_comment");
    expect((await send("PATCH", url(id, "h-landing", "99"), { resolved: true })).status).toBe(404);
    expect((await send("PATCH", url(id, "a-landing", "2"), { resolved: true })).j.code).toBe("no_such_comment"); // (another design's)
    expect((await send("DELETE", url(other, "h-landing", "2"))).status).toBe(404); // (another session's)
    expect((await c.get(url(other))).j.comments).toEqual([]);
    expect((await fetch(`${s.base}${url(id)}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ version: 1, target: T, text: "x" }) })).status).toBe(403);
    expect((await c.post("/api/extensions", { id: "design", on: false })).status).toBe(200);
    expect((await send("POST", url(id), { version: 1, target: T, text: "x" })).j.code).toBe("design_off");
    expect((await send("DELETE", url(id, "h-landing", "2"))).j.code).toBe("design_off");
    expect((await c.get(url(id))).j.comments.length).toBe(1); // (reads still answer)
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  });
});
