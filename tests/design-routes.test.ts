// Design mode's routes (Stage 4.0a, D189; src/features/design.ts): GET /design (the list), POST /design/open (a
// project's HTML file through the session's env like the viewer, the session's Archify artifact as a version, {} the
// newest), GET /design/<did>/v/<n>/page (the inspector first, an opaque origin and no network: the CSP string pinned;
// only as a same-site frame) and /source (display-masked). The switch off: writes 409 design_off, reads still work; a
// POST without our Origin 403; another session's design 404; a known secret 422; the state's design {count, rev} in
// /state and the SSE state; a deleted session's folder removed. Stub server, real file helpers. Run: bun test tests/design-routes.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, newSession, sseState } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-routes-");
const P = join(tmp, "proj"), OUT = join(tmp, "outside"), HOME = join(tmp, "home");
const SECRET = "design-routes-stub-secret-0123456789abcdef";
const PAGE = `<!doctype html><html><head><title>Landing</title></head><body><h1 data-pid="hero">Hello</h1></body></html>`;
const CSP_HTML = "sandbox allow-scripts; default-src 'none'; script-src 'unsafe-inline' blob:; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; worker-src blob:; connect-src 'none'; frame-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
const FRAME = { "sec-fetch-dest": "iframe", "sec-fetch-site": "same-origin" };

describe("design routes", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const ext = (on: boolean) => c.post("/api/extensions", { id: "design", on });
  const open = (id: string, body: unknown) => c.post(`/api/sessions/${id}/design/open`, body);
  const list = async (id: string) => (await c.get(`/api/sessions/${id}/design`)).j;
  const raw = (path: string, headers: Record<string, string> = {}) => fetch(`${s.base}${path}`, { headers });
  beforeAll(async () => {
    mkdirSync(join(P, "pages"), { recursive: true });
    mkdirSync(OUT, { recursive: true });
    writeFileSync(join(P, "pages", "Landing Page.html"), PAGE);
    writeFileSync(join(P, "pages", "notes.txt"), "not a page\n");
    writeFileSync(join(P, "pages", "leak.html"), `<p>${SECRET}</p>`);
    writeFileSync(join(OUT, "out.html"), "<p>outside</p>");
    symlinkSync(join(OUT, "out.html"), join(P, "pages", "link-out.html"));
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home"), PIAYN_STUB_SECRET: SECRET } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
  }, 40_000);
  afterAll(() => s?.stop());

  test("the switch: off by default (writes 409 design_off, the list still answers); on: open a project's HTML file", async () => {
    const id = await newSession(c, { projectId: pid });
    expect((await c.get("/api/extensions")).j.extensions.find((e: any) => e.id === "design")).toMatchObject({ on: false, default: false });
    expect(await list(id)).toEqual({ designs: [], comments: {}, on: false });
    expect((await open(id, { path: "pages/Landing Page.html" })).j.code).toBe("design_off");
    expect((await ext(true)).status).toBe(200);
    const r = await open(id, { path: "pages/Landing Page.html" });
    expect([r.status, r.j]).toEqual([200, { design: "h-landing-page", version: 1, added: true }]);
    // the same file again: already the newest version
    expect((await open(id, { path: join(P, "pages", "Landing Page.html") })).j).toEqual({ design: "h-landing-page", version: 1, added: false });
    const l = await list(id);
    expect([l.on, l.designs.length, l.designs[0].id, l.designs[0].source, l.designs[0].title, l.designs[0].versions.map((v: any) => [v.n, v.origin])]).toEqual([true, 1, "h-landing-page", "html", "Landing Page.html", [[1, "import"]]]);
    expect(l.designs[0].versions[0].ids).toBeUndefined(); // (the ids stay on the server)
    // {}: the newest design
    expect((await open(id, {})).j).toEqual({ design: "h-landing-page", version: 1 });
    expect((await open(await newSession(c, { projectId: pid }), {})).j).toEqual({});
    // the project file is not changed; the copy is on the server, 600
    expect(readFileSync(join(P, "pages", "Landing Page.html"), "utf8")).toBe(PAGE);
    expect(readFileSync(join(HOME, "data", "design", id, "html", "landing-page", "v1.html"), "utf8")).toBe(PAGE);
  }, 60000);

  test("open path: outside the project 403, not an HTML file 404, a known secret 422, bad bodies 400; Origin required", async () => {
    await maskingOn(s);
    await ext(true);
    const id = await newSession(c, { projectId: pid });
    expect([(await open(id, { path: join(OUT, "out.html") })).status, (await open(id, { path: "pages/link-out.html" })).j.code]).toEqual([403, "outside_project"]);
    expect((await open(id, { path: "pages/notes.txt" })).j.code).toBe("no_such_file");
    expect((await open(id, { path: "pages/none.html" })).status).toBe(404);
    const leak = await open(id, { path: "pages/leak.html" });
    expect([leak.status, leak.j.code]).toEqual([422, "secret_in_file"]);
    expect(JSON.stringify(leak.j)).not.toContain(SECRET);
    expect((await open(id, { path: "a", archify: "b" })).j.code).toBe("bad_design");
    expect((await open(id, { archify: "../x" })).j.code).toBe("bad_design_name");
    expect((await open(id, [1])).status).toBe(400);
    expect((await open(id, { path: 3 })).j.code).toBe("bad_path");
    expect((await c.post(`/api/sessions/${id}/design/open`, {}, { "content-type": "application/json" })).status).toBe(403); // no Origin
    expect((await c.post(`/api/sessions/${id}/design/open`, {}, { origin: "http://evil.example", "content-type": "application/json" })).status).toBe(403);
    expect((await c.post(`/api/sessions/${id}/design/open`, "x".repeat(5000))).status).toBe(413);
    expect((await list(id)).designs).toEqual([]);
    expect((await c.get(`/api/sessions/${id}/design/open`)).status).toBe(405);
    expect((await c.get(`/api/sessions/${id}/design/h-x/v/1/other`)).status).toBe(404);
    expect((await c.get(`/api/sessions/999999/design`)).status).toBe(404);
  }, 60000);

  test("open archify: the session's artifact as a version (its candidate and type kept), not again while it is the same; another version when it changed", async () => {
    await ext(true);
    const id = await newSession(c, { projectId: pid });
    const name = "workflow-checkout-20261028-101500", dir = join(HOME, "data", "archify", id, name);
    expect((await open(id, { archify: name })).j.code).toBe("no_such_design");
    mkdirSync(dir, { recursive: true });
    const cand = JSON.stringify({ diagram_type: "workflow", meta: { title: "Checkout" } });
    writeFileSync(join(dir, "candidate.json"), cand);
    writeFileSync(join(dir, `${name}.html`), "<html><body><g data-node-id=\"pay\"><text>Pay</text></g></body></html>");
    const a = await open(id, { archify: name });
    expect(a.j).toEqual({ design: `a-${name}`, version: 1, added: true });
    expect((await open(id, { archify: name })).j).toEqual({ design: `a-${name}`, version: 1, added: false });
    writeFileSync(join(dir, `${name}.html`), "<html><body><g data-node-id=\"pay\"><text>Pay now</text></g></body></html>");
    expect((await open(id, { archify: name })).j).toEqual({ design: `a-${name}`, version: 2, added: true });
    const d = (await list(id)).designs[0];
    expect([d.source, d.type, d.title, d.versions.map((v: any) => v.origin)]).toEqual(["archify", "workflow", "Checkout", ["import", "import"]]);
    const src = await c.get(`/api/sessions/${id}/design/a-${name}/v/1/source`);
    expect([src.j.lang, src.j.text.includes(">Pay<"), src.j.candidate]).toEqual(["html", true, { text: cand, lang: "json" }]);
    // the Archify page keeps its downloads (its export menu); still no allow-same-origin
    const pg = await raw(`/api/sessions/${id}/design/a-${name}/v/2/page`, FRAME);
    expect([pg.status, pg.headers.get("content-security-policy")?.startsWith("sandbox allow-scripts allow-downloads;")]).toEqual([200, true]);
    // a page in the Archify folder that is a link out of it is not read
    const n2 = "tree-x-20261028-101600", d2 = join(HOME, "data", "archify", id, n2);
    mkdirSync(d2, { recursive: true });
    symlinkSync(join(OUT, "out.html"), join(d2, `${n2}.html`));
    expect((await open(id, { archify: n2 })).j.code).toBe("no_such_design");
  }, 60000);

  test("page: the inspector first, the headers pinned, only as a same-site frame; source masked; another session's design 404", async () => {
    await ext(true);
    const id = await newSession(c, { projectId: pid }), other = await newSession(c, { projectId: pid });
    await open(id, { path: "pages/Landing Page.html" });
    const base = `/api/sessions/${id}/design/h-landing-page/v/1`;
    const r = await raw(`${base}/page`, FRAME);
    const body = await r.text();
    expect(r.status).toBe(200);
    expect({ csp: r.headers.get("content-security-policy"), type: r.headers.get("content-type"), nosniff: r.headers.get("x-content-type-options"), cache: r.headers.get("cache-control"), ref: r.headers.get("referrer-policy"), corp: r.headers.get("cross-origin-resource-policy") })
      .toEqual({ csp: CSP_HTML, type: "text/html; charset=utf-8", nosniff: "nosniff", cache: "private, no-store", ref: "no-referrer", corp: "same-origin" });
    expect(body.indexOf('<script data-piayn-design="inspector">')).toBe("<!doctype html><html>".length);
    expect(body.indexOf("<script")).toBe(body.indexOf('<script data-piayn-design="inspector">'));
    expect(body.replace(/<script data-piayn-design="inspector">.*?<\/script>/, "")).toBe(PAGE);
    expect([(await raw(`${base}/page`)).status, (await raw(`${base}/page`, { "sec-fetch-dest": "document" })).status, (await raw(`${base}/page`, { ...FRAME, "sec-fetch-site": "cross-site" })).status]).toEqual([400, 400, 403]);
    expect((await raw(`/api/sessions/${other}/design/h-landing-page/v/1/page`, FRAME)).status).toBe(404);
    expect([(await raw(`/api/sessions/${id}/design/h-landing-page/v/2/page`, FRAME)).status, (await c.get(`/api/sessions/${id}/design/a-landing-page/v/1/source`)).status]).toEqual([404, 404]);
    // source: display-masked (a secret the file gained after its copy cannot come back here: the store refuses one at save)
    expect((await c.get(`${base}/source`)).j).toEqual({ text: PAGE, lang: "html" });
    // the switch off: reads still work
    await ext(false);
    expect([(await raw(`${base}/page`, FRAME)).status, (await list(id)).on, (await list(id)).designs.length]).toEqual([200, false, 1]);
    expect((await open(id, {})).j.code).toBe("design_off");
  }, 60000);

  test("state: design {count, rev} in /state and the SSE state after a change; nothing for a session without one; the folder goes with its session", async () => {
    await ext(true);
    const id = await newSession(c, { projectId: pid });
    expect((await c.get(`/api/sessions/${id}/state`)).j.design).toBeUndefined();
    const sse = await sseState(s.base, id);
    try {
      await open(id, { path: "pages/Landing Page.html" });
      const st = await sse.until((x) => x.design?.count === 1);
      expect(st.design).toEqual({ count: 1, rev: 1 });
      expect((await c.get(`/api/sessions/${id}/state`)).j.design).toEqual({ count: 1, rev: 1 });
    } finally { sse.close(); }
    const dir = join(HOME, "data", "design", id);
    expect(existsSync(dir)).toBe(true);
    expect((await c.post(`/api/sessions/${id}/delete`, {})).status).toBe(200);
    expect(existsSync(dir)).toBe(true); // (Stage 9.5g1: in the trash it stays; it goes once deleted for good)
    expect((await c.post(`/api/trash/${id}/purge`, {})).status).toBe(200);
    expect(existsSync(dir)).toBe(false);
    await waitLog(s, `design folder of session ${id} removed (session deleted)`);
  }, 60000);
  test("GET /design/system (Stage 4.2b, D200): null without .pi/design/tokens.json; the system of the project's folder, masked; a link out of the project is not followed", async () => {
    await maskingOn(s);
    const id = await newSession(c, { projectId: pid });
    expect((await c.get(`/api/sessions/${id}/design/system`)).j).toEqual({ system: null });
    const dir = join(P, ".pi", "design");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "tokens.json"), JSON.stringify({ color: { $type: "color", ink: { $value: "#111", $description: `the ${SECRET} one` } } }));
    writeFileSync(join(dir, "tokens.dark.json"), JSON.stringify({ color: { ink: { $value: "#eee" } } }));
    writeFileSync(join(OUT, "tokens.night.json"), JSON.stringify({ color: { ink: { $value: "#000" } } }));
    symlinkSync(join(OUT, "tokens.night.json"), join(dir, "tokens.night.json"));
    const r = (await c.get(`/api/sessions/${id}/design/system`)).j.system;
    expect([r.modes, r.tokens.map((t: any) => [t.cssVar, t.modes.default.css, t.modes.dark.css]), r.errors]).toEqual([["default", "dark"], [["--color-ink", "#111", "#eee"]], []]);
    expect(JSON.stringify(r)).not.toContain(SECRET);
    expect(r.css).toContain("--color-ink: #111;");
    expect((await c.post(`/api/sessions/${id}/design/system`, {})).status).toBe(405);
  }, 60000);
});
