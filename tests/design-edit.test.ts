// Design mode's text edits (Stage 4.0f, D189 spec §10.1, §10.2): src/design/html-edit.ts applyTextEdits (an HTML
// design's data-pid elements that hold text only), src/design/archify-edit.ts LABEL_PATHS / applyLabelEdits (an Archify
// candidate's node and edge labels; every vendor example rendered: each page's data-node-label / data-edge-label is the
// label LABEL_PATHS names), and POST /design/<did>/edit: an HTML edit makes a new version (origin edit, from), an Archify
// label edit is written into the candidate and finalized again without the model (no new model call), a label that
// does not deliver is 422 gate_failed with no version and the folder's candidate put back; refusals (400 bad_edit,
// 409 edit_conflict, edit_unavailable, design_off, 403 without Origin, 422 secret). Stub server, real finalize on
// the host, no browser (Stage 10.5h: Archify never starts one, a finalize skips its browser check; a version is kept
// when it delivers). Run: bun test tests/design-edit.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyLabelEdits, LABEL_PATHS } from "../src/design/archify-edit.ts";
import { applyTextEdits, decodeEntities, pidTexts } from "../src/design/html-edit.ts";
import { editsOf } from "../src/features/design.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { client, runTools } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-design-edit-");
const EXAMPLES = join(ROOT, "vendor", "archify", "examples");
const EXAMPLE = readFileSync(join(EXAMPLES, "agent-tool-call.workflow.json"), "utf8");

describe("applyTextEdits", () => {
  const PAGE = `<!doctype html><html><head><title data-pid="t">Title</title></head><body>
<h1 data-pid="hero">Hello   &amp; welcome</h1><p data-pid="mixed">Some <b>bold</b> words</p>
<p data-pid="dup">One</p><p data-pid="dup">Two</p><img data-pid="pic" alt=""><p data-pid="ent">Caf&eacute;</p>
<ul><li data-pid="a">First<li data-pid="b">Second</ul><p data-pid="empty"></p></body></html>`;
  test("what each data-pid element is to the edit", () => {
    const m = pidTexts(PAGE);
    expect(Object.fromEntries([...m].map(([k, v]) => [k, [v.count, v.textOnly, v.text]]))).toEqual({
      t: [1, true, "Title"], hero: [1, true, "Hello & welcome"], mixed: [1, false, "Some bold words"], dup: [2, true, "One"], pic: [1, false, ""],
      ent: [1, false, ""], a: [1, false, "FirstSecond"], b: [1, true, "Second"], empty: [1, true, ""],
    });
    expect([decodeEntities("a &lt;b&gt; &#65;&#x42; &nbsp;"), decodeEntities("&copy;"), decodeEntities("&amp")]).toEqual(["a <b> AB \u00a0", undefined, undefined]);
  });
  test("applies text-only edits escaped; any edit that does not match: none, with the ids", () => {
    const r = applyTextEdits(PAGE, [{ kind: "pid", id: "hero", before: "Hello & welcome", after: "<script>alert(1)</script> & bye" }, { kind: "pid", id: "empty", before: "", after: "now" }]);
    expect("html" in r && r.html).toContain(`<h1 data-pid="hero">&lt;script&gt;alert(1)&lt;/script&gt; &amp; bye</h1>`);
    expect("html" in r && r.html).toContain(`<p data-pid="empty">now</p>`);
    expect("html" in r && r.html.replace(/<h1[^]*?<\/h1>/, "").replace(/<p data-pid="empty">now<\/p>/, "")).toBe(PAGE.replace(/<h1[^]*?<\/h1>/, "").replace(`<p data-pid="empty"></p>`, ""));
    for (const id of ["mixed", "dup", "pic", "ent", "a", "nope"]) expect(applyTextEdits(PAGE, [{ kind: "pid", id, before: pidTexts(PAGE).get(id)?.text ?? "", after: "x" }])).toEqual({ conflict: [id] });
    expect(applyTextEdits(PAGE, [{ kind: "pid", id: "hero", before: "Hello", after: "x" }, { kind: "pid", id: "b", before: "Second", after: "y" }])).toEqual({ conflict: ["hero"] });
    expect(applyTextEdits(PAGE, [{ kind: "pid", id: "b", before: " Second\n", after: "y" }])).toEqual({ html: expect.stringContaining(`<li data-pid="b">y</ul>`) });
  });
  test("editsOf: the request's edits checked", () => {
    const e = (x: any) => ({ version: 1, edits: [{ kind: "pid", id: "hero", before: "a", after: "b", ...x }] });
    expect(editsOf(e({ extra: 1 }), false)).toEqual([{ kind: "pid", id: "hero", before: "a", after: "b" }]);
    expect(editsOf(e({ kind: "node" }), true)).toEqual([{ kind: "node", id: "hero", before: "a", after: "b" }]);
    for (const [body, archify] of [[e({ kind: "node" }), false], [e({}), true], [e({ id: "a b" }), false], [e({ after: "x".repeat(2001) }), false], [e({ after: "x".repeat(201), kind: "edge" }), true],
      [e({ after: "a\u0001" }), false], [e({ before: 1 }), false], [{ version: 0, edits: [] }, false], [{ version: 1, edits: [] }, false], [{ version: 1, edits: Array.from({ length: 51 }, (_, i) => ({ kind: "pid", id: `p${i}`, before: "", after: "" })) }, false],
      [{ version: 1, edits: [{ kind: "pid", id: "x", before: "", after: "" }, { kind: "pid", id: "x", before: "", after: "1" }] }, false], [null, false], [[], false]] as [any, boolean][]) expect(typeof editsOf(body, archify)).toBe("string");
    expect(editsOf(e({ after: "two\nlines\tok" }), false)).not.toBeTypeOf("string");
  });
});

describe("Archify labels", () => {
  test("LABEL_PATHS: every vendor example's rendered page labels its nodes and edges as the candidate does", () => {
    const types = new Set<string>();
    for (const f of readdirSync(EXAMPLES).filter((x) => x.endsWith(".json"))) {
      const j = JSON.parse(readFileSync(join(EXAMPLES, f), "utf8")), path = LABEL_PATHS[j.diagram_type];
      if (!path || types.has(j.diagram_type)) continue;
      types.add(j.diagram_type);
      const out = join(tmp, `${f}.html`);
      const r = Bun.spawnSync(["/usr/local/bin/bun", join(ROOT, "vendor", "archify", "bin", "archify.mjs"), "render", j.diagram_type, join(EXAMPLES, f), out], { cwd: tmp, env: { PATH: process.env.PATH ?? "", HOME: tmp, ARCHIFY_UPDATE_CHECK_DISABLED: "1" } });
      expect([f, r.exitCode]).toEqual([f, 0]);
      const nodes: [string, string][] = [], edges: [string, string][] = [];
      new HTMLRewriter()
        .on("[data-node-id]", { element(e) { nodes.push([e.getAttribute("data-node-id")!, e.getAttribute("data-node-label")!]); } })
        .on("[data-edge-label]", { element(e) { edges.push([e.getAttribute("data-edge-id") ?? e.getAttribute("data-edge-key")!, e.getAttribute("data-edge-label")!]); } })
        .transform(readFileSync(out, "utf8"));
      expect(nodes.length).toBeGreaterThan(0);
      // each label edit finds its element and its label from the page's own attributes
      for (const [id, label] of nodes) expect([f, id, applyLabelEdits(JSON.stringify(j), j.diagram_type, [{ kind: "node", id, before: label, after: `${label}!` }]) && "text" in applyLabelEdits(JSON.stringify(j), j.diagram_type, [{ kind: "node", id, before: label, after: `${label}!` }])]).toEqual([f, id, true]);
      for (const [id, label] of edges) expect([f, id, "text" in applyLabelEdits(JSON.stringify(j), j.diagram_type, [{ kind: "edge", id, before: label, after: `${label}!` }])]).toEqual([f, id, true]);
      if (!path.edges) expect(edges).toEqual([]);
    }
    expect([...types].sort()).toEqual(Object.keys(LABEL_PATHS).sort());
  }, 60_000);
  test("applyLabelEdits: the label changed only where it still is `before`; conflicts; unavailable", () => {
    const j = JSON.parse(EXAMPLE);
    const edge = j.edges.findIndex((e: any) => !e.id);
    const r = applyLabelEdits(EXAMPLE, "workflow", [{ kind: "node", id: "user", before: "User", after: "  Customer " }]);
    expect("text" in r && JSON.parse(r.text).nodes[0].label).toBe("Customer");
    expect("text" in r && JSON.parse(r.text)).toEqual({ ...j, nodes: j.nodes.map((n: any, i: number) => (i ? n : { ...n, label: "Customer" })) });
    expect(applyLabelEdits(EXAMPLE, "workflow", [{ kind: "node", id: "user", before: "Someone", after: "x" }])).toEqual({ conflict: ["user"] });
    expect(applyLabelEdits(EXAMPLE, "workflow", [{ kind: "node", id: "user", before: "User", after: " " }])).toEqual({ conflict: ["user"] });
    expect(applyLabelEdits(EXAMPLE, "workflow", [{ kind: "node", id: "nope", before: "", after: "x" }])).toEqual({ conflict: ["nope"] });
    expect(applyLabelEdits(EXAMPLE, "workflow", [{ kind: "edge", id: "user", before: "User", after: "x" }])).toEqual({ conflict: ["user"] });
    if (edge >= 0) expect(applyLabelEdits(EXAMPLE, "workflow", [{ kind: "edge", id: String(edge), before: "x", after: "y" }])).toEqual({ conflict: [String(edge)] });
    const life = readFileSync(join(EXAMPLES, "agent-run.lifecycle.json"), "utf8"), lj = JSON.parse(life);
    const noted = lj.transitions.findIndex((t: any) => !t.label && t.note);
    if (noted >= 0) { const tr = lj.transitions[noted]; const lr = applyLabelEdits(life, "lifecycle", [{ kind: "edge", id: String(tr.id ?? noted), before: tr.note, after: "new note" }]); expect("text" in lr && JSON.parse(lr.text).transitions[noted].note).toBe("new note"); }
    expect(applyLabelEdits(EXAMPLE, "explainer", [{ kind: "node", id: "user", before: "User", after: "x" }])).toEqual({ unavailable: true });
    expect(applyLabelEdits("{ no", "workflow", [{ kind: "node", id: "user", before: "User", after: "x" }])).toEqual({ unavailable: true });
    expect(applyLabelEdits("[]", "workflow", [{ kind: "node", id: "user", before: "User", after: "x" }])).toEqual({ unavailable: true });
  });
});

describe("POST /design/<did>/edit", () => {
  const P = join(tmp, "proj"), HOME = join(tmp, "home");
  const SECRET = "design-edit-stub-secret-0123456789abcdef";
  let s: Srv, c: ReturnType<typeof client>, pid = "";
  const send = (path: string, body: unknown, headers: Record<string, string> = { origin: "" }) => fetch(`${s.base}${path}`, { method: "POST", headers: { ...headers, ...(headers.origin === "" ? { origin: s.base } : {}), "content-type": "application/json" }, body: JSON.stringify(body) }).then(async (r) => ({ status: r.status, j: await r.json().catch(() => ({})) as any }));
  const versions = async (id: string, did: string) => ((await c.get(`/api/sessions/${id}/design`)).j.designs.find((d: any) => d.id === did)?.versions ?? []).map((v: any) => [v.n, v.origin, v.from ?? null]);
  beforeAll(async () => {
    mkdirSync(P, { recursive: true });
    writeFileSync(join(P, "landing.html"), `<!doctype html><h1 data-pid="hero">Hello</h1><p data-pid="lede">Old <b>lede</b></p>`);
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home"), PIAYN_STUB_SECRET: SECRET } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    pid = p.j.project?.id ?? p.j.id;
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  }, 40_000);
  afterAll(() => s?.stop());

  test("an HTML design: a new version (origin edit, from) with the text changed; refusals", async () => {
    await maskingOn(s);
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    expect((await send(`/api/sessions/${id}/design/open`, { path: "landing.html" })).j.version).toBe(1);
    const url = `/api/sessions/${id}/design/h-landing/edit`;
    expect((await send(url, { version: 1, edits: [{ kind: "pid", id: "hero", before: "Hello", after: "Hi <there>" }] })).j).toEqual({ version: 2, added: true });
    expect(await versions(id, "h-landing")).toEqual([[1, "import", null], [2, "edit", 1]]);
    expect(readFileSync(join(HOME, "data", "design", id, "html", "landing", "v2.html"), "utf8")).toBe(`<!doctype html><h1 data-pid="hero">Hi &lt;there&gt;</h1><p data-pid="lede">Old <b>lede</b></p>`);
    // (from v1 again: v1's text is still "Hello"; v2's is not)
    expect(await send(url, { version: 2, edits: [{ kind: "pid", id: "hero", before: "Hello", after: "x" }] })).toEqual({ status: 409, j: expect.objectContaining({ code: "edit_conflict", params: { ids: ["hero"] } }) });
    expect((await send(url, { version: 2, edits: [{ kind: "pid", id: "lede", before: "Old lede", after: "x" }] })).j.params).toEqual({ ids: ["lede"] });
    expect((await send(url, { version: 1, edits: [{ kind: "node", id: "hero", before: "Hello", after: "x" }] })).j.code).toBe("bad_edit");
    expect((await send(url, { version: 9, edits: [{ kind: "pid", id: "hero", before: "Hello", after: "x" }] })).status).toBe(404);
    expect((await send(url, { version: 1, edits: [{ kind: "pid", id: "hero", before: "Hello", after: `key ${SECRET}` }] })).j.code).toBe("secret_in_file");
    expect((await send(url, { version: 1, edits: [{ kind: "pid", id: "hero", before: "Hello", after: "x" }] }, {})).status).toBe(403);
    expect(await versions(id, "h-landing")).toEqual([[1, "import", null], [2, "edit", 1]]);
    expect((await c.post("/api/extensions", { id: "design", on: false })).status).toBe(200);
    expect((await send(url, { version: 1, edits: [{ kind: "pid", id: "hero", before: "Hello", after: "x" }] })).j.code).toBe("design_off");
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  }, 30_000);

  test("an Archify diagram: a label edit finalized without the model (a new version); one that does not deliver: 422, no version, the candidate put back", async () => {
    const id = String((await c.post("/api/sessions", { projectId: pid })).j.id);
    await runTools(c, id, `/skill:archify STUB_TOOL:archify ${JSON.stringify({ type: "workflow", name: "wf", candidate: EXAMPLE })}`, 120_000);
    expect(await versions(id, "a-wf")).toEqual([[1, "pi", null]]);
    const items = async () => ((await c.get(`/api/sessions/${id}/state`)).j.items ?? []).length;
    const before = await items();
    const url = `/api/sessions/${id}/design/a-wf/edit`, folder = join(HOME, "data", "archify", id, "wf");
    const r = await send(url, { version: 1, edits: [{ kind: "node", id: "user", before: "User", after: "Customer" }] });
    expect([r.status, r.j]).toEqual([200, { version: 2, added: true }]);
    expect(await versions(id, "a-wf")).toEqual([[1, "pi", null], [2, "edit", 1]]);
    expect(JSON.parse(readFileSync(join(folder, "candidate.json"), "utf8")).nodes[0].label).toBe("Customer");
    expect(JSON.parse(readFileSync(join(HOME, "data", "design", id, "archify", "wf", "v2", "candidate.json"), "utf8")).nodes[0].label).toBe("Customer");
    expect(readFileSync(join(HOME, "data", "design", id, "archify", "wf", "v2", "wf.html"), "utf8")).toContain(`data-node-label="Customer"`);
    // a label too wide for its node: validate fails, nothing kept, the folder's candidate is v2's again
    const bad = await send(url, { version: 2, edits: [{ kind: "node", id: "user", before: "Customer", after: "X".repeat(200) }] });
    expect([bad.status, bad.j.code, bad.j.params?.gate, typeof bad.j.params?.diagnostic]).toEqual([422, "gate_failed", "validate", "string"]);
    expect(await versions(id, "a-wf")).toHaveLength(2);
    expect(JSON.parse(readFileSync(join(folder, "candidate.json"), "utf8")).nodes[0].label).toBe("Customer");
    expect((await send(url, { version: 1, edits: [{ kind: "node", id: "user", before: "Customer", after: "x" }] })).j.code).toBe("edit_conflict");
    expect((await send(url, { version: 1, edits: [{ kind: "pid", id: "user", before: "User", after: "x" }] })).j.code).toBe("bad_edit");
    // no model call: the session's transcript is as it was
    expect(await items()).toBe(before);
  }, 240_000);
});
