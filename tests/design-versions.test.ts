// Design mode's versions (Stage 4.0d, D189 spec §10.3; src/features/design.ts, src/archify-tool.ts runFinalize): every
// archify finalize that delivers its HTML is kept as a version of the Archify design (origin pi, the gates as its
// check mark; nothing while the switch is off), and POST /design/<did>/restore {version} makes a new version from an
// older one: an HTML design's page copied, an Archify diagram's candidate finalized again in the session's folder (no
// model), so the folder's candidate is the restored one; a candidate that does not deliver: 422 gate_failed and the
// folder's candidate put back. Stub server, real sandbox and finalize, no Chrome (Stage 5.4e: PIAYN_ARCHIFY_CHROME "",
// a finalize skips its browser check; a version is kept when it delivers). Run: bun test tests/design-versions.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, runTools } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-versions-");
const P = join(tmp, "proj"), HOME = join(tmp, "home");
const EXAMPLE = readFileSync(join(import.meta.dir, "..", "vendor", "archify", "examples", "agent-tool-call.workflow.json"), "utf8");

describe("design versions", () => {
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const send = (method: string, path: string, body?: unknown) => fetch(`${s.base}${path}`, { method, headers: { origin: s.base, "content-type": "application/json" }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) as any }));
  const versions = async (id: string, did: string) => ((await c.get(`/api/sessions/${id}/design`)).j.designs.find((d: any) => d.id === did)?.versions ?? []).map((v: any) => [v.n, v.origin, v.from ?? null, v.check?.status ?? null, v.sha256]);
  const archify = (id: string, candidate: string) => runTools(c, id, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "wf", candidate })}`, 120_000);
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    writeFileSync(join(P, "landing.html"), "<!doctype html><h1 data-pid=t>One</h1>");
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home"), PIAYN_ARCHIFY_CHROME: "" } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  });
  afterAll(() => s?.stop());

  test("an HTML design: restore copies an older page as a new version (origin restore, from); refusals", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await send("POST", `/api/sessions/${id}/design/open`, { path: "landing.html" })).j.version).toBe(1);
    writeFileSync(join(P, "landing.html"), "<!doctype html><h1 data-pid=t>Two</h1>");
    expect((await send("POST", `/api/sessions/${id}/design/open`, { path: "landing.html" })).j.version).toBe(2);
    const r = await send("POST", `/api/sessions/${id}/design/h-landing/restore`, { version: 1 });
    expect(r.j).toEqual({ version: 3, added: true });
    const vs = await versions(id, "h-landing");
    expect(vs.map((v: any[]) => v.slice(0, 3))).toEqual([[1, "import", null], [2, "import", null], [3, "restore", 1]]);
    expect(vs[2][4]).toBe(vs[0][4]); // (v1's page)
    expect(readFileSync(join(HOME, "data", "design", id, "html", "landing", "v3.html"), "utf8")).toBe("<!doctype html><h1 data-pid=t>One</h1>");
    expect((await send("POST", `/api/sessions/${id}/design/h-landing/restore`, { version: 3 })).j).toEqual({ version: 3, added: false }); // (already the newest)
    expect((await send("POST", `/api/sessions/${id}/design/h-landing/restore`, { version: 9 })).status).toBe(404);
    expect((await send("POST", `/api/sessions/${id}/design/h-landing/restore`, { version: "1" })).j.code).toBe("bad_design");
    expect((await send("POST", `/api/sessions/${id}/design/h-none/restore`, { version: 1 })).status).toBe(404);
    expect((await fetch(`${s.base}/api/sessions/${id}/design/h-landing/restore`, { method: "POST", headers: { "content-type": "application/json" }, body: "{\"version\":1}" })).status).toBe(403);
    expect((await c.post("/api/extensions", { id: "design", on: false })).status).toBe(200);
    expect((await send("POST", `/api/sessions/${id}/design/h-landing/restore`, { version: 1 })).j.code).toBe("design_off");
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  }, 60_000);

  test("Archify: each delivered finalize kept (origin pi, gates as the check); restore finalizes the old candidate again; a failing one 422 and put back; off: none kept", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    const folder = join(HOME, "data", "archify", id, "wf");
    await archify(id, EXAMPLE);
    let vs = await versions(id, "a-wf");
    expect(vs.map((v: any[]) => v.slice(0, 4))).toEqual([[1, "pi", null, expect.stringMatching(/^(pass|fail)$/)]]);
    const second = EXAMPLE.replace(/"label":\s*"([^"]+)"/, (_m, l) => `"label": "${l} again"`);
    expect(second).not.toBe(EXAMPLE);
    await archify(id, second);
    vs = await versions(id, "a-wf");
    expect(vs.map((v: any[]) => [v[0], v[1]])).toEqual([[1, "pi"], [2, "pi"]]);
    expect(readFileSync(join(HOME, "data", "design", id, "archify", "wf", "v2", "candidate.json"), "utf8")).toBe(second);
    // restore v1: its candidate written into the folder and finalized again (no model call)
    const r = await send("POST", `/api/sessions/${id}/design/a-wf/restore`, { version: 1 });
    expect([r.status, r.j.version, r.j.added]).toEqual([200, 3, true]);
    vs = await versions(id, "a-wf");
    expect(vs.at(-1).slice(0, 3)).toEqual([3, "restore", 1]);
    expect(readFileSync(join(folder, "candidate.json"), "utf8")).toBe(EXAMPLE);
    // a version whose candidate does not deliver: 422 gate_failed, the folder's candidate as it was
    writeFileSync(join(HOME, "data", "design", id, "archify", "wf", "v2", "candidate.json"), "{ not json");
    const bad = await send("POST", `/api/sessions/${id}/design/a-wf/restore`, { version: 2 });
    expect([bad.status, bad.j.code, typeof bad.j.params?.gate]).toEqual([422, "gate_failed", "string"]);
    expect(readFileSync(join(folder, "candidate.json"), "utf8")).toBe(EXAMPLE);
    expect((await versions(id, "a-wf")).length).toBe(3);
    // the switch off: a finalize is not kept
    expect((await c.post("/api/extensions", { id: "design", on: false })).status).toBe(200);
    await archify(id, second);
    expect((await versions(id, "a-wf")).length).toBe(3);
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  }, 240_000);
});
