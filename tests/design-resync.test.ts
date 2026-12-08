// Resync (Stage 4.7t, D232; src/design/resync.ts): a new scan laid over the design system the folder has — tokens kept,
// added (ops and their modes' edits that the edit route takes, in batches, references after their targets), values that
// differ and tokens the code dropped listed (never changed or removed), names that cannot be added and modes the system
// lacks named; the design tool's action resync (a dry run, refused without a system or where design mode is not open);
// POST …/design/system/resync over HTTP (the switch, Origin, the plan from the project's stylesheets and a .fig read
// through the session's backend, nothing written) and its plan saved with PUT …/design/system.
// Run: bun test tests/design-resync.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { planResync, resyncSummary } from "../src/design/resync.ts";
import { inferDraft, newFacts, collectFile, type Draft } from "../src/design/scan.ts";
import { applySystemEdits, applySystemOps, memoryFs, newErrors, SYSTEM_OPS_MAX } from "../src/design/system-edit.ts";
import { loadSystem } from "../src/design/system.ts";
import { createDesignTool, NOT_OPENED } from "../src/design/tool.ts";
import { figTokens } from "../src/design/scan-fig.ts";
import { decodeFig } from "../src/design/fig.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { designNodes, kiwiFile } from "./helpers/fig.ts";
import { client } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

const SYSTEM = `{
  "color": {
    "$type": "color",
    "brand": { "primary": { "$value": "#000000", "$description": "people wrote this" } },
    "old": { "$value": "#abcdef" },
    "text": { "$value": "#1f2328" }
  },
  "space": { "$type": "dimension", "sm": { "$value": "8px" } }
}
`;
const DARK = `{ "color": { "text": { "$value": "#eeeeee" } } }\n`;
const files = (o: Record<string, string>) => new Map(Object.entries(o));
const sysOf = async (m: Map<string, string>) => (await loadSystem(memoryFs(m)))!;
/** A draft from CSS text and optionally the test's Figma file. */
async function draftOf(css: string, fig = false): Promise<Draft> {
  const facts = newFacts();
  collectFile(facts, "app.css", css);
  return inferDraft(facts, 64 * 1024, fig ? [figTokens(decodeFig(kiwiFile(designNodes())), "d.fig")] : []);
}
/** Applies a plan's batch as the PUT route does and answers the new files and the errors it would add. */
async function apply(m: Map<string, string>, plan: Awaited<ReturnType<typeof planResync>>) {
  const before = await sysOf(m);
  const done = applySystemOps(m, before, plan.ops);
  const mid = await sysOf(done.files);
  const out = new Map([...done.files, ...(plan.edits.length ? applySystemEdits(done.files, mid, plan.edits) : [])]);
  return { files: out, errors: newErrors(before, await loadSystem(memoryFs(out))) };
}

describe("planResync", () => {
  test("keeps the system's tokens, adds the code's new ones (with their modes the system has), lists what differs and what the code dropped", async () => {
    const m = files({ "tokens.json": SYSTEM, "tokens.dark.json": DARK });
    const draft = await draftOf(":root { --color-text: #1f2328; --color-brand-primary: #1a73e8; --space-sm: 4px; --space-lg: 24px; --accent: var(--color-text); --link: var(--color-brand-primary); }\n.dark { --color-text: #ffffff; --space-lg: 32px; }\n[data-theme=sepia] { --color-text: #5b4636; }");
    const plan = await planResync(await sysOf(m), draft);
    // (--color-brand-primary is the system's color.brand.primary: its compiled variable)
    expect(plan.added.map((a) => a.name)).toEqual(["space.lg", "accent", "link"]);
    expect(plan.differ).toEqual([
      { name: "color.text", mode: "dark", system: "#eeeeee", code: "#ffffff" },
      { name: "color.brand.primary", mode: "default", system: "#000000", code: "#1a73e8" },
      { name: "space.sm", mode: "default", system: "8px", code: "4px" },
    ]);
    expect(plan.missing).toEqual(["color.old"]);
    expect(plan.modes).toEqual(["sepia"]);
    expect(plan.ops).toEqual([{ op: "add", path: "space.lg", type: "dimension", value: "24px" }, { op: "add", path: "accent", type: "color", value: "{color.text}" }, { op: "add", path: "link", type: "color", value: "{color.brand.primary}" }]);
    expect(plan.edits).toEqual([{ mode: "dark", path: "space.lg", value: "32px" }]);
    // applied as the route does: no new error, the system's own values and description kept, nothing removed
    const r = await apply(m, plan);
    expect(r.errors).toEqual([]);
    const after = await sysOf(r.files);
    const tok = (n: string) => after.tokens.find((t) => t.name === n);
    expect([tok("color.brand.primary")?.modes.default?.css, tok("color.brand.primary")?.description, tok("color.old")?.modes.default?.css, tok("space.lg")?.modes.dark?.css, tok("accent")?.modes.dark?.css])
      .toEqual(["#000000", "people wrote this", "#abcdef", "32px", "var(--color-text)"]);
    // a second resync: nothing more to add
    const again = await planResync(after, draft);
    expect([again.added.length, again.ops.length, again.more]).toEqual([0, 0, 0]);
    const text = resyncSummary(plan, { files: 1, figs: 0 });
    expect(text).toContain("nothing was written");
    expect(text).toContain("- color.brand.primary: system #000000, code #1a73e8");
    expect(text).toContain("Not in the code (kept):\n- color.old");
    expect(text).toContain("Modes the code has and the system does not (not added): sepia.");
  });

  test("a Figma file's tokens: its deeper names, typography and shadows added; a name under a token of the system is not", async () => {
    const m = files({ "tokens.json": SYSTEM, "tokens.dark.json": DARK });
    const plan = await planResync(await sysOf(m), await draftOf("", true));
    expect(plan.added.map((a) => a.name)).toEqual(["color.link", "color.overlay", "color.surface", "radius.card", "font.body", "type.heading.h1", "shadow.card"]);
    expect(plan.notAdded).toEqual([{ name: "color.text.default", why: "under the token color.text" }]);
    expect(plan.differ).toEqual([{ name: "color.brand.primary", mode: "default", system: "#000000", code: "#1a73e8" }, { name: "color.brand.primary", mode: "dark", system: "#000000", code: "#8ab4f8" }]);
    expect(plan.modes).toEqual(["brand-x"]);
    const r = await apply(m, plan);
    expect(r.errors).toEqual([]);
    expect((await sysOf(r.files)).tokens.find((t) => t.name === "type.heading.h1")?.modes.default?.css).toBe('600 32px/1.2 "Inter"');
  });

  test("a name the system has as a group, a variable another token has, a reference to a token not added or of another type; batches of SYSTEM_OPS_MAX", async () => {
    const m = files({ "tokens.json": `{ "space": { "$type": "dimension", "sm": { "$value": "8px" } }, "brand": { "$type": "color", "$value": "#111111" }, "a": { "$type": "color", "b-c": { "$value": "#222222" } } }\n` });
    const draft = await draftOf(":root { --space: 4px; --a-b-c: #333333; --brand-hover: #555555; --x: var(--brand-hover); --y: #444444; }");
    const plan = await planResync(await sysOf(m), draft);
    expect(plan.notAdded).toEqual([
      { name: "space", why: "a group of the system" },
      { name: "brand.hover", why: "under the token brand" },
      { name: "x", why: "refers to brand.hover, which is not added" },
    ]);
    expect(plan.added.map((a) => a.name)).toEqual(["y"]);
    expect(plan.differ).toEqual([{ name: "a.b-c", mode: "default", system: "#222222", code: "#333333" }]);
    // many tokens: the first batch, the rest counted
    const css = `:root { ${Array.from({ length: 70 }, (_, i) => `--n${i}: ${i}px;`).join(" ")} }`;
    const big = await planResync(await sysOf(m), await draftOf(css));
    expect([big.ops.length, big.more, big.added.length]).toEqual([SYSTEM_OPS_MAX, 70 - SYSTEM_OPS_MAX, 70]);
    expect((await apply(m, big)).errors).toEqual([]);
  });
});

describe("the design tool's action resync", () => {
  const tool = (opened = true) => createDesignTool({ store: {} as any, checker: { check: async () => undefined } as any, opened: async () => opened });
  const env = (fsFiles: Record<string, string | Uint8Array>) => ({
    async readTextFile(p: string) { const f = fsFiles[p]; return typeof f === "string" ? { ok: true, value: f } : { ok: false, error: { message: "no" } }; },
    async readBinaryFile(p: string) { const f = fsFiles[p]; return f instanceof Uint8Array ? { ok: true, value: f } : { ok: false, error: { message: "no" } }; },
    async listDir(p: string) {
      const pre = p === "." ? "" : `${p}/`;
      const out = new Map<string, any>();
      for (const k of Object.keys(fsFiles)) { if (!k.startsWith(pre)) continue; const rest = k.slice(pre.length), i = rest.indexOf("/"); const name = i < 0 ? rest : rest.slice(0, i); out.set(name, { name, kind: i < 0 ? "file" : "directory", size: i < 0 ? (fsFiles[k] as any).length : 0 }); }
      return out.size ? { ok: true, value: [...out.values()] } : { ok: false, error: { message: "no" } };
    },
  });
  const run = (t: any, e: any) => t.execute({ action: "resync" }, { env: e, conversationId: "1" }, {});
  test("a dry run over the system (a .fig read as bytes); refused without a system, and where design mode is not open", async () => {
    const e = env({ ".pi/design/tokens.json": SYSTEM, "app.css": ":root { --space-lg: 24px; }", "d.fig": new Uint8Array(kiwiFile(designNodes())) });
    const r = await run(tool(), e);
    const text = r.output[0].text as string;
    expect(text).toContain("Resync of the design system with the project's code (a static read of 1 style file and 1 Figma file; nothing was written)");
    expect(text).toContain("Figma: read d.fig");
    expect(text).toMatch(/- space\.lg \(dimension\): 24px/);
    expect(r.details.designResync.add).toBeGreaterThan(1);
    expect((await run(tool(), env({ "app.css": ":root{}" }))).output[0].text).toContain("there is no design system to resync");
    expect((await run(tool(false), e)).output[0].text).toBe(NOT_OPENED);
  });

  test("(Stage 4.9h) a folder where the scan reads no style file: said so, never 'up to date' (after pi-pocket (MIT) 41bd3877)", async () => {
    for (const extra of [{}, { "bad.fig": new Uint8Array(Buffer.from("not a figma file")) }]) {
      const text = (await run(tool(), env({ ".pi/design/tokens.json": SYSTEM, "notes.md": "nothing to scan here", ...extra }))).output[0].text as string;
      expect(text).toContain("a static read of 0 style files; nothing was written");
      expect(text).toContain("The scan read no style files");
      expect(text).not.toContain("up to date");
      // (every system token would be "not in the code": not listed as such)
      expect(text).not.toContain("Not in the code (kept)");
      if ("bad.fig" in extra) expect(text).toContain("Figma: bad.fig could not be read: it is not a Figma file");
    }
    // with a style file, the answer is as before
    const plan = await planResync(await sysOf(files({ "tokens.json": SYSTEM })), await draftOf(":root { --space-sm: 8px; }"));
    expect(resyncSummary(plan, { files: 1, figs: 0 })).toContain("Not in the code (kept)");
  });
});

cleanEnv();
const tmp = tmpHome("piayn-design-resync-");
const P = join(tmp, "proj"), HOME = join(tmp, "home");
const DIR = join(P, ".pi", "design");

describe("POST /api/sessions/<id>/design/system/resync", () => {
  let s: Srv, c: ReturnType<typeof client>, id = "";
  const url = () => `/api/sessions/${id}/design/system/resync`;
  beforeAll(async () => {
    mkdirSync(DIR, { recursive: true });
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home") } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    id = String((await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
  }, 40_000);
  afterAll(() => s?.stop());

  test("off 409; Origin required; {system: null} without one; the plan from the styles and a .fig; nothing written; the plan saved with PUT", async () => {
    expect((await c.post(url(), {})).j.code).toBe("design_off");
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
    expect((await c.call(url(), { method: "POST", headers: { "content-type": "application/json" }, body: "{}" })).status).toBe(403);
    expect((await c.get(url())).status).toBe(405);
    expect((await c.post(url(), {})).j).toEqual({ system: null });
    writeFileSync(join(DIR, "tokens.json"), SYSTEM);
    writeFileSync(join(P, "app.css"), ":root { --space-lg: 24px; }");
    writeFileSync(join(P, "brand.fig"), kiwiFile(designNodes(), { zstd: true }));
    const r = await c.post(url(), {});
    expect(r.status).toBe(200);
    expect(r.j.read).toEqual({ files: 1, figs: [{ path: "brand.fig", line: expect.stringContaining("Figma: read brand.fig: 1 collection") }] });
    expect(r.j.plan.added.map((a: any) => a.name)).toEqual(expect.arrayContaining(["space.lg", "color.link", "type.heading.h1"]));
    expect(r.j.plan.differ).toEqual([{ name: "color.brand.primary", mode: "default", system: "#000000", code: "#1a73e8" }]);
    expect(readFileSync(join(DIR, "tokens.json"), "utf8")).toBe(SYSTEM);
    await waitLog(s, `session ${id} design system resync: 1 style files, 1 Figma files`);
    // the view saves the batch through the edit route
    const put = await c.call(`/api/sessions/${id}/design/system`, { method: "PUT", headers: { origin: s.base, "content-type": "application/json" }, body: JSON.stringify({ base: r.j.base, ops: r.j.plan.ops, edits: r.j.plan.edits }) });
    expect([put.status, put.j.saved]).toEqual([200, ["tokens.json"]]);
    const saved = JSON.parse(readFileSync(join(DIR, "tokens.json"), "utf8"));
    expect([saved.space.sm.$value, saved.space.lg.$value, saved.color.brand.primary.$value, saved.color.old.$value]).toEqual(["8px", "24px", "#000000", "#abcdef"]);
    expect((await c.post(url(), {})).j.plan.added).toEqual([]);
  }, 60000);
});
