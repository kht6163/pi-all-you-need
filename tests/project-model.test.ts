// Per-project default model (Stage 2.4d) over HTTP: POST /api/projects/:id/model (checks, clamp, clear), the rows'
// defaultModel / defaultModelState, and the order a session's model is chosen in: --model pin > the session's own model
// > its project's default > the global default. A project default the registry does not know falls back to the global
// default (as a saved global default does). Servers run with PIAYN_STUB=1 + PIAYN_STUB_PROVIDERS=1 on 127.0.0.1
// (random port) with a temp PIAYN_HOME and HOME. Run:
//   bun test tests/project-model.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

for (const k of Object.keys(process.env)) if (k.startsWith("PIAYN_") && k !== "PIAYN_BWRAP") delete process.env[k];
const AMBIENT_CREDENTIAL = /(_API_KEY|_TOKEN|_TOKEN_FILE|_SECRET|_SECRET_ACCESS_KEY|_KEY_ID)$|^(AWS|AZURE|GOOGLE|GCLOUD|CLOUDFLARE|OPENAI|ANTHROPIC|GEMINI|XAI|GROQ|MISTRAL|OPENROUTER|COPILOT|VERTEX|BEDROCK)_/;
for (const k of Object.keys(process.env)) if (AMBIENT_CREDENTIAL.test(k) && !/^(PIAYN|CLIPROXYAPI)_/.test(k)) delete process.env[k];

const ROOT = join(import.meta.dir, "..");
const BUN = process.execPath;
const tmp = realpathSync(mkdtempSync(join(tmpdir(), "piayn-pm-")));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
const freePort = () => { const l = Bun.listen({ hostname: "127.0.0.1", port: 0, socket: { data() {} } }); const p = l.port; l.stop(true); return p; };
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const STUB_KEY = `stub-key-${crypto.randomUUID().replace(/-/g, "")}`;
const P1 = "pmodelproj1", P2 = "pmodelproj2", P3 = "pmodelproj3";

/** projects.json with three projects: P1 (a default model the registry does not know), P2 (none), P3 (malformed). */
function seed(home: string) {
  mkdirSync(join(home, "data"), { recursive: true, mode: 0o700 });
  const p = (id: string, defaultModel?: unknown) => {
    mkdirSync(join(home, id), { recursive: true });
    return { id, path: realpathSync(join(home, id)), name: "", color: null, createdAt: 1, lastUsed: 1, ...(defaultModel !== undefined ? { defaultModel } : {}) };
  };
  writeFileSync(join(home, "data", "projects.json"), JSON.stringify({ v: 1, projects: [p(P1, { provider: "stub-key", modelId: "gone-model" }), p(P2), p(P3, { provider: "stub-key" })] }), { mode: 0o600 });
}
type Srv = { base: string; stop: () => Promise<void>; log: () => string };
async function startServer(home: string, args: string[] = []): Promise<Srv> {
  seed(home);
  const port = freePort();
  const e: Record<string, string> = {};
  for (const [k, v] of Object.entries({ ...process.env, HOME: testHome, PIAYN_STUB: "1", PIAYN_STUB_PROVIDERS: "1", PIAYN_STUB_KEY: STUB_KEY })) if (v !== undefined) e[k] = v;
  const p = Bun.spawn([BUN, join(ROOT, "bin/piayn.ts"), "serve", "--home", home, "--host", "127.0.0.1", "--port", String(port), ...args], { env: e, stdout: "pipe", stderr: "pipe" });
  let out = "";
  const dec = new TextDecoder();
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader();
  const until = Date.now() + 30000;
  // one read at a time: a read left pending when the timer wins gets the next chunk, so it is awaited again,
  // never replaced (a new read() would drop that chunk: the "listening" line lost, the server alive but unseen)
  let pending: Promise<any> | undefined;
  while (!out.includes("piayn listening") && Date.now() < until) {
    const got = await Promise.race([(pending ??= reader.read()), Bun.sleep(500).then(() => null)]) as any;
    if (got === null) continue;
    pending = undefined;
    const { value, done } = got;
    if (done) break;
    if (value) out += dec.decode(value);
  }
  (async () => { try { for (;;) { const { value, done } = await (pending ?? reader.read()); pending = undefined; if (done) break; out += dec.decode(value); } } catch {} })();
  if (!out.includes("piayn listening")) { p.kill("SIGKILL"); await p.exited; throw new Error(`server did not start: ${out.slice(-400)} ${(await new Response(p.stderr as any).text()).slice(0, 400)}`); }
  return { base: `http://127.0.0.1:${port}`, log: () => out, stop: async () => { p.kill("SIGTERM"); await p.exited; } };
}
function client(base: string) {
  const bodies: string[] = [];
  const call = async (path: string, init: RequestInit = {}) => {
    const r = await fetch(`${base}${path}`, init);
    const t = await r.text();
    bodies.push(t);
    let j: any = {};
    try { j = JSON.parse(t); } catch {}
    return { status: r.status, j };
  };
  return {
    bodies,
    get: (path: string) => call(path),
    post: (path: string, body: unknown) => call(path, { method: "POST", headers: { origin: base, "content-type": "application/json" }, body: JSON.stringify(body) }),
  };
}
async function waitReply(c: ReturnType<typeof client>, id: string, want: string) {
  let st: any = {};
  for (let i = 0; i < 100; i++) {
    st = (await c.get(`/api/sessions/${id}/state`)).j;
    const last = [...(st.items ?? [])].reverse().find((x: any) => x.type === "assistant" || x.type === "note");
    if (!st.busy && last && String(last.text ?? "").includes(want)) return { text: String(last.text), state: st };
    await Bun.sleep(100);
  }
  throw new Error(`no reply containing ${want}: ${JSON.stringify(st).slice(-500)}`);
}

describe("per-project default model", () => {
  test("set / clear over HTTP; pin > own > project > global; an unknown project model falls back to the global default", async () => {
    const h = join(tmp, "home1");
    const s = await startServer(h);
    const c = client(s.base);
    try {
      const STUB = { provider: "piayn-stub", modelId: "stub" }, KEY = { provider: "stub-key", modelId: "stub-key-model" };
      // rows: P1's unknown model is listed with its state; P3's malformed record was dropped
      const rows = (await c.get("/api/projects")).j.projects;
      const row = (id: string) => rows.find((r: any) => r.id === id);
      expect([row(P1).defaultModel, row(P1).defaultModelState]).toEqual([{ provider: "stub-key", modelId: "gone-model" }, "model_unavailable"]);
      expect([row(P2).defaultModel, row(P2).defaultModelState, row(P3).defaultModel]).toEqual([null, undefined, null]);
      // a session of P1 follows the global default meanwhile (the registry does not know gone-model)
      const s1 = (await c.post("/api/sessions", { projectId: P1 })).j.id;
      expect((await c.get(`/api/sessions/${s1}/model`)).j).toMatchObject({ model: STUB, modelSet: false, available: true, follows: "global" });

      // checks (as a session's own pick)
      const set = (id: string, b: unknown) => c.post(`/api/projects/${id}/model`, b);
      expect((await set(P1, { provider: "stub-key", modelId: "nope" })).j.code).toBe("unknown_model");
      expect((await set(P1, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "huge" })).j.code).toBe("bad_thinking");
      expect((await set(P1, { provider: "stub-device", modelId: "stub-device-model" })).j.code).toBe("provider_unconfigured");
      expect((await set(P1, {})).j.code).toBe("unknown_model");
      expect((await set("pzzzzzzzzzz", KEY)).j.code).toBe("no_such_project");
      expect((await set("nope", KEY)).status).toBe(404);
      expect((await c.get(`/api/projects/${P1}/model`)).status).toBe(405);
      // set with a level: clamped to the model (stub-key-model supports up to high), stored on disk
      const ok = await set(P1, { ...KEY, thinkingLevel: "max" });
      expect([ok.status, ok.j.id, ok.j.defaultModel, ok.j.defaultModelState]).toEqual([200, P1, { ...KEY, thinkingLevel: "high" }, "ok"]);
      expect(JSON.parse(readFileSync(join(h, "data", "projects.json"), "utf8")).projects.find((p: any) => p.id === P1).defaultModel).toEqual({ ...KEY, thinkingLevel: "high" });
      expect(s.log()).toContain(`project ${P1}: default model stub-key/stub-key-model (thinking high)`);

      // the existing session follows it from its next message; a new session starts with it; P2 keeps the global one
      expect((await c.get(`/api/sessions/${s1}/model`)).j).toMatchObject({ model: KEY, thinkingLevel: "high", modelSet: false, follows: "project" });
      expect((await c.post(`/api/sessions/${s1}/messages`, { text: "one" })).status).toBe(202);
      const r1 = await waitReply(c, s1, "stub-key reply");
      expect([r1.text, r1.state.model, r1.state.thinking]).toEqual(["stub-key reply: one", "stub-key/stub-key-model", "high"]);
      const s2 = (await c.post("/api/sessions", { projectId: P1 })).j.id;
      const st2 = (await c.get(`/api/sessions/${s2}/state`)).j;
      expect([st2.model, st2.thinking]).toEqual(["stub-key/stub-key-model", "high"]);
      const s3 = (await c.post("/api/sessions", { projectId: P2 })).j.id;
      expect((await c.get(`/api/sessions/${s3}/model`)).j).toMatchObject({ model: STUB, follows: "global" });
      expect((await c.post(`/api/sessions/${s3}/messages`, { text: "two" })).status).toBe(202);
      expect((await waitReply(c, s3, "stub reply")).text).toBe("stub reply: two");

      // the session's own pick wins over the project's; follow returns to the project's
      const own = await c.post(`/api/sessions/${s1}/model`, STUB);
      expect([own.status, own.j.modelSet, own.j.model, own.j.follows]).toEqual([200, true, STUB, undefined]);
      expect((await c.post(`/api/sessions/${s1}/messages`, { text: "mine" })).status).toBe(202);
      expect((await waitReply(c, s1, "stub reply: mine")).text).toBe("stub reply: mine");
      const fol = await c.post(`/api/sessions/${s1}/model`, { follow: true });
      expect([fol.j.modelSet, fol.j.model, fol.j.thinkingLevel, fol.j.follows]).toEqual([false, KEY, "high", "project"]);
      expect((await c.post(`/api/sessions/${s1}/messages`, { text: "back" })).status).toBe(202);
      expect((await waitReply(c, s1, "stub-key reply: back")).text).toBe("stub-key reply: back");

      // without a level: none stored; the session then uses the default's level for that model (--thinking: off)
      const nl = await set(P1, { provider: "stub-key", modelId: "stub-key-text" });
      expect(nl.j.defaultModel).toEqual({ provider: "stub-key", modelId: "stub-key-text" });
      expect((await c.get(`/api/sessions/${s1}/model`)).j).toMatchObject({ model: { provider: "stub-key", modelId: "stub-key-text" }, thinkingLevel: "off", follows: "project" });

      // clear: back to the global default
      const clr = await set(P1, { model: null });
      expect([clr.status, clr.j.defaultModel, clr.j.defaultModelState]).toEqual([200, null, undefined]);
      expect(JSON.parse(readFileSync(join(h, "data", "projects.json"), "utf8")).projects.find((p: any) => p.id === P1).defaultModel).toBeUndefined();
      expect((await c.get(`/api/sessions/${s1}/model`)).j).toMatchObject({ model: STUB, follows: "global" });
      // a rename / recolor keeps it (set again first)
      await set(P1, KEY);
      expect((await c.post(`/api/projects/${P1}/rename`, { name: "Renamed" })).j.defaultModel).toEqual(KEY);
      for (const b of c.bodies) expect(b.includes(STUB_KEY)).toBe(false);
    } finally { await s.stop(); }
  }, 120000);

  test("--model pins over the project's default; the route refuses changes (model_pinned)", async () => {
    const h = join(tmp, "home2");
    const s = await startServer(h, ["--model", "stub-key/stub-key-model"]);
    const c = client(s.base);
    try {
      expect((await c.post(`/api/projects/${P2}/model`, { provider: "piayn-stub", modelId: "stub" })).j.code).toBe("model_pinned");
      expect((await c.post(`/api/projects/${P2}/model`, { model: null })).j.code).toBe("model_pinned");
      const id = (await c.post("/api/sessions", { projectId: P1 })).j.id;
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.pinned, sm.follows]).toEqual([{ provider: "stub-key", modelId: "stub-key-model" }, true, undefined]);
    } finally { await s.stop(); }
  }, 60000);
});
