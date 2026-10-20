// The --model pin and --thinking over HTTP (Stage 3.0q: split out of server-providers.test.ts; no network): the pin's
// provider split and level clamp, refused model changes, a pin never replacing a session's own model. Servers run
// with PIAYN_STUB=1 PIAYN_STUB_PROVIDERS=1 (stub model + stub-key / stub-oauth / ...). Run:
//   bun test tests/server-providers-pins.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, waitReply } from "./helpers/http.ts";
import { startServer, TEST_PROJECT } from "./helpers/server.ts";

// Environment independence (as the unit-*.test.ts files): piayn settings exported in the caller's shell never leak in.
cleanEnv();

const tmp = tmpHome("piayn-prov-pin-");
// HOME is a fresh directory (no ~/.aws, gcloud ADC or ~/.pi of the developer); a test may still pass its own HOME.
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
// There is no default project: each server home gets TEST_PROJECT (startServer's seedProject) and sessions are
// created in it (PJ).
const PJ = { projectId: TEST_PROJECT };
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_PROVIDERS: "1" };

describe("server: providers, sign-in, models, per-session models", () => {
  const STUB_KEY = `stub-env-key-${crypto.randomUUID().replace(/-/g, "")}`;

  test("--model pins (provider split), --thinking xhigh is accepted and clamped, the pin refuses model changes", async () => {
    const h = join(tmp, "pin");
    const s = await startServer({ home: h, seedProject: true, env: { ...SERVER_ENV, PIAYN_STUB_KEY: STUB_KEY }, args: ["--model", "stub-key/stub-key-model", "--thinking", "xhigh"] });
    const c = client(s.base);
    try {
      const me = (await c.get("/api/me")).j;
      expect([me.model, me.thinking, me.provider.pinned, me.provider.modelSource, me.provider.modelAvailable]).toEqual(["stub-key/stub-key-model", "xhigh", true, "flag", true]);
      const id = (await c.post("/api/sessions", PJ)).j.id;
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.thinkingLevel, sm.pinned]).toEqual([{ provider: "stub-key", modelId: "stub-key-model" }, "high", true]);
      expect((await c.post(`/api/sessions/${id}/model`, { provider: "piayn-stub", modelId: "stub" })).j.code).toBe("model_pinned");
      expect((await c.post("/api/models/default", { provider: "piayn-stub", modelId: "stub" })).j.code).toBe("model_pinned");
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "pinned" })).status).toBe(202);
      expect((await waitReply(c, id, "stub-key reply")).text).toBe("stub-key reply: pinned");
    } finally { await s.stop(); }
    // not a provider id: the whole string is a CLIProxyAPI model id (not configured here -> the send gate says so)
    const s2 = await startServer({ home: join(tmp, "pin2"), seedProject: true, env: SERVER_ENV, args: ["--model", "foo/bar"] });
    const c2 = client(s2.base);
    try {
      const me = (await c2.get("/api/me")).j;
      expect([me.model, me.provider.modelAvailable, me.provider.modelState]).toEqual(["cliproxyapi/foo/bar", false, "model_unavailable"]);
      const id = (await c2.post("/api/sessions", PJ)).j.id;
      const r = await c2.post(`/api/sessions/${id}/messages`, { text: "x" });
      expect([r.status, r.j.code, r.j.params?.model]).toEqual([409, "model_unavailable", "foo/bar"]);
    } finally { await s2.stop(); }
  }, 90000);

  test("a pin never replaces a session's own model: after the pin is removed the session has its model and level back", async () => {
    const h = join(tmp, "pin-own");
    const env = { PIAYN_STUB_KEY: STUB_KEY };
    let id = "";
    const s1 = await startServer({ home: h, seedProject: true, env: { ...SERVER_ENV, ...env } });
    try {
      const c = client(s1.base);
      id = (await c.post("/api/sessions", PJ)).j.id;
      const set = await c.post(`/api/sessions/${id}/model`, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
      expect([set.status, set.j.model, set.j.thinkingLevel, set.j.modelSet]).toEqual([200, { provider: "stub-key", modelId: "stub-key-model" }, "high", true]);
      expect(set.j.vision).toBe(true); // stub-key-model takes images
      const plain = await c.post("/api/sessions", PJ);
      const ps = await c.post(`/api/sessions/${plain.j.id}/model`, { provider: "stub-key", modelId: "stub-key-text" });
      expect([ps.status, ps.j.vision]).toEqual([200, false]); // a text-only model
    } finally { await s1.stop(); }
    const s2 = await startServer({ home: h, seedProject: true, env: { ...SERVER_ENV, ...env }, args: ["--model", "piayn-stub/stub"] });
    try {
      const c = client(s2.base);
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.thinkingLevel, sm.modelSet, sm.pinned]).toEqual([{ provider: "piayn-stub", modelId: "stub" }, "high", true, true]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "under the pin" })).status).toBe(202);
      expect((await waitReply(c, id, "under the pin")).text).toContain("under the pin");
      // follow under a pin is refused like any other change (it would drop the session's own pick)
      const fol = await c.post(`/api/sessions/${id}/model`, { follow: true });
      expect([fol.status, fol.j.code]).toEqual([409, "model_pinned"]);
    } finally { await s2.stop(); }
    const s3 = await startServer({ home: h, seedProject: true, env: { ...SERVER_ENV, ...env } });
    try {
      const c = client(s3.base);
      const sm = (await c.get(`/api/sessions/${id}/model`)).j;
      expect([sm.model, sm.thinkingLevel, sm.modelSet, sm.pinned]).toEqual([{ provider: "stub-key", modelId: "stub-key-model" }, "high", true, false]);
      expect((await c.post(`/api/sessions/${id}/messages`, { text: "after" })).status).toBe(202);
      expect((await waitReply(c, id, "stub-key reply: after")).text).toBe("stub-key reply: after");
      const st = (await c.get(`/api/sessions/${id}/state`)).j;
      expect([st.model, st.thinking]).toEqual(["stub-key/stub-key-model", "high"]);
    } finally { await s3.stop(); }
  }, 120000);
});
