// A Figma .fig read off the server's main thread (Stage 4.7x, D234; src/design/fig-run.ts, src/design/fig-worker.ts): the
// worker's tokens are the decoder's own, the bytes are transferred (a view of a bigger buffer is copied), a FigError comes
// back as one; a reader that never answers is terminated at the deadline while the main thread keeps running, and a full
// queue is refused; scan-fig.ts's names stay linear (many variables of one name, tokens that are groups) and at most
// FIG_TOKENS a file. Over HTTP: a resync whose .fig reader hangs (PIAYN_FIG_TEST_SPIN=1) answers with the note at the
// deadline, and the server answers other requests meanwhile.
// Run: bun test tests/design-fig-worker.test.ts
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { decodeFig, FigError, FIG_LIMITS } from "../src/design/fig.ts";
import { FIG_RUN, figRunState, readFigIsolated } from "../src/design/fig-run.ts";
import { figTokens, FIG_TOKENS } from "../src/design/scan-fig.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { color, designNodes, guid, kiwiFile } from "./helpers/fig.ts";
import { client } from "./helpers/http.ts";
import { startServer, type Srv } from "./helpers/server.ts";

const reason = (p: Promise<unknown>) => p.then(() => "answered", (e) => (e instanceof FigError ? e.message : `other: ${String(e)}`));

/** `n` color variables of one collection named by `name(i)`. */
function variables(n: number, name: (i: number) => string) {
  const set = { guid: guid(1, 10) }, L = guid(1, 1);
  return [
    { guid: guid(1, 10), type: "VARIABLE_SET", name: "T", variableSetModes: [{ id: L, name: "Light" }] },
    ...Array.from({ length: n }, (_, i) => ({ guid: guid(2, i + 1), type: "VARIABLE", name: name(i), variableSetID: set, variableResolvedType: "COLOR", variableDataValues: { entries: [{ modeID: L, variableData: { value: { colorValue: color("#123456") } } }] } })),
  ];
}

describe("the reader's worker", () => {
  test("the worker's tokens are the decoder's; the bytes are transferred (a view is copied); a FigError comes back as one", async () => {
    const file = kiwiFile(designNodes());
    const bytes = new Uint8Array(file);
    const t = await readFigIsolated(bytes, "brand/d.fig");
    expect(t).toEqual(JSON.parse(JSON.stringify(figTokens(decodeFig(file), "brand/d.fig"))));
    expect(bytes.byteLength).toBe(0);
    const big = new Uint8Array(file.length + 10);
    big.set(file, 10);
    expect((await readFigIsolated(big.subarray(10), "v.fig")).tokens.length).toBe(t.tokens.length);
    expect(big.byteLength).toBe(file.length + 10);
    expect(await reason(readFigIsolated(new Uint8Array(Buffer.from("<html>not a figma file</html>")), "x.fig"))).toContain("it is not a Figma file");
    expect(await reason(readFigIsolated(new Uint8Array(kiwiFile(designNodes())), "x.fig", { ...FIG_LIMITS, values: 10 }))).toBe("it holds more than 10 values, more than a design system needs");
    expect(figRunState().waiting).toBe(0);
  });

  test("a reader that never answers is terminated at the deadline while the main thread runs; a full queue is refused", async () => {
    let ticks = 0;
    const iv = setInterval(() => ticks++, 10);
    const started = Date.now();
    const queue = FIG_RUN.queue;
    FIG_RUN.queue = 1;
    try {
      const hung = reason(readFigIsolated(new Uint8Array(kiwiFile(designNodes())), "hang.fig", { ...FIG_LIMITS, ms: 200 }, { spin: true }));
      // (the one running fills a queue of one)
      expect(await reason(readFigIsolated(new Uint8Array(kiwiFile(designNodes())), "more.fig"))).toBe("the server is reading other Figma files: scan again in a moment");
      expect(await hung).toBe("reading it took longer than 0.2 s");
    } finally { FIG_RUN.queue = queue; clearInterval(iv); }
    const took = Date.now() - started;
    expect(took).toBeGreaterThanOrEqual(200 + FIG_RUN.graceMs - 20);
    expect(took).toBeLessThan(10_000);
    // (the main thread ran its timer all along: a blocked one would have ticked at most once or twice)
    expect(ticks).toBeGreaterThan(10);
    // the next file is read again
    expect((await readFigIsolated(new Uint8Array(kiwiFile(designNodes())), "d.fig")).tokens.length).toBeGreaterThan(5);
    expect(figRunState().waiting).toBe(0);
  });
});

describe("scan-fig.ts's names at scale", () => {
  test("variables of one name are numbered on (linear, not counted from -2 each time); a token that is a group moves to .base; at most FIG_TOKENS", () => {
    const started = Date.now();
    const same = figTokens(decodeFig(kiwiFile(variables(FIG_TOKENS + 500, () => "Colors/A"))), "s.fig");
    // (Stage 4.7t's names took about 100 s for 20,000 of one name; now well under a second)
    expect(Date.now() - started).toBeLessThan(15_000);
    expect(same.tokens.length).toBe(FIG_TOKENS);
    expect(same.tokens.slice(0, 3).map((t) => t.path.join("."))).toEqual(["color.a", "color.a-2", "color.a-3"]);
    expect(new Set(same.tokens.map((t) => t.path.join("."))).size).toBe(FIG_TOKENS);
    expect(same.line).toContain(`500 more tokens left out (at most ${FIG_TOKENS} from one file).`);
    // a literal "a-2" taken first: the numbering skips it, as before
    const skip = figTokens(decodeFig(kiwiFile(variables(4, (i) => (i === 0 ? "Colors/A-2" : "Colors/A")))), "k.fig");
    expect(skip.tokens.map((t) => t.path.join("."))).toEqual(["color.a-2", "color.a", "color.a-3", "color.a-4"]);
    const groups = figTokens(decodeFig(kiwiFile(variables(3, (i) => ["Colors/Brand", "Colors/Brand/Primary", "Colors/Text"][i]!))), "g.fig");
    expect(groups.tokens.map((t) => t.path.join("."))).toEqual(["color.brand.base", "color.brand.primary", "color.text"]);
  });
});

cleanEnv();
const tmp = tmpHome("piayn-design-fig-worker-");
const P = join(tmp, "proj"), HOME = join(tmp, "home");

describe("over HTTP: a hung .fig reader", () => {
  let s: Srv, c: ReturnType<typeof client>, id = "";
  beforeAll(async () => {
    mkdirSync(join(P, ".pi", "design"), { recursive: true });
    writeFileSync(join(P, ".pi", "design", "tokens.json"), `{ "space": { "$type": "dimension", "sm": { "$value": "8px" } } }\n`);
    writeFileSync(join(P, "app.css"), ":root { --space-lg: 24px; }");
    writeFileSync(join(P, "brand.fig"), kiwiFile(designNodes()));
    s = await startServer({ home: HOME, env: { HOME: join(tmp, "fake-home"), PIAYN_FIG_TEST_SPIN: "1" } });
    c = client(s.base);
    const p = await c.post("/api/projects", { path: P });
    id = String((await c.post("/api/sessions", { projectId: p.j.project?.id ?? p.j.id })).j.id);
    expect((await c.post("/api/extensions", { id: "design", on: true })).status).toBe(200);
  }, 40_000);
  afterAll(() => s?.stop());

  test("the resync answers with the note at the deadline; the server answers other requests meanwhile", async () => {
    let settled = false;
    const resync = c.post(`/api/sessions/${id}/design/system/resync`, {}).finally(() => { settled = true; });
    const served: boolean[] = [];
    // (while the reader hangs: each request is answered before the resync is)
    for (let i = 0; i < 3; i++) {
      await Bun.sleep(300);
      const v = await c.get("/api/version");
      served.push(v.status === 200 && !settled);
    }
    expect(served).toEqual([true, true, true]);
    const r = await resync;
    expect(r.status).toBe(200);
    expect(r.j.read.figs).toEqual([{ path: "brand.fig", error: `reading it took longer than ${FIG_LIMITS.ms / 1000} s` }]);
    expect(r.j.plan.added.map((a: any) => a.name)).toEqual(["space.lg"]);
  }, 30_000);
});
