// Stage 3.4r (D111): the owner's list of models subagents and team members may run on besides their session's own —
// GET / POST /api/settings/subagent-models (src/features/subagent-models.ts), data/provider.json subagentModels
// (src/provider.ts setSubagentModels / readSubagentModels: shape-checked on read, an addition checked against the live
// registry, a removal takes any key, at most MAX_SUBAGENT_MODELS), kept by every other provider.json write (readSettings
// parses it), and the --model pin reported (pinned: true; saving still allowed). Also agent.ts modelProblem, the
// linkedModels option's "cannot be used now" check. Two stub servers (one pinned) started once; ProviderStore directly
// for the restart and the parser. Run: bun test tests/subagent-models.test.ts
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { modelProblem } from "../src/agent.ts";
import { MAX_SUBAGENT_MODELS, ProviderError, ProviderStore, readSubagentModels } from "../src/provider.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, J } from "./helpers/http.ts";
import { startServer, waitLog, type Srv } from "./helpers/server.ts";

setDefaultTimeout(20_000); // (Stage 12.3y) twice its waits' longest cap (10 s, a helper's default when a cap is left out): a slow wait fails with its message, not bun's kill of the file's processes

cleanEnv();

const tmp = tmpHome("piayn-sml-");
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_PROVIDERS: "1" };
const PATH = "/api/settings/subagent-models";
const KEY = "stub-key/stub-key-model", TEXT = "stub-key/stub-key-text";
let srv: Srv, pinned: Srv;

beforeAll(async () => {
  [srv, pinned] = await Promise.all([
    startServer({ home: join(tmp, "home"), seedProject: true, env: SERVER_ENV }),
    startServer({ home: join(tmp, "pinned"), seedProject: true, env: SERVER_ENV, args: ["--model", KEY] }),
  ]);
}, 40_000);
afterAll(async () => { await Promise.all([srv?.stop(), pinned?.stop()]); });

describe("GET / POST /api/settings/subagent-models", () => {
  test("empty by default; one model added / removed; twice is once; the whole list; unknown additions refused, any removal taken", async () => {
    const c = client(srv.base);
    expect(await c.get(PATH)).toEqual({ status: 200, j: { subagentModels: [], max: MAX_SUBAGENT_MODELS, pinned: false } });
    expect(await c.post(PATH, { model: KEY, on: true })).toEqual({ status: 200, j: { ok: true, subagentModels: [KEY] } });
    expect((await c.post(PATH, { model: KEY, on: true })).j.subagentModels).toEqual([KEY]);
    expect((await c.post(PATH, { model: TEXT, on: true })).j.subagentModels).toEqual([KEY, TEXT]);
    // a model the registry does not know: refused as an addition (the UI's unknown_model text), taken as a removal
    const bad = await c.post(PATH, { model: "openai/no-such-model", on: true });
    expect([bad.status, bad.j.code]).toEqual([400, "unknown_model"]);
    expect(await c.post(PATH, { model: "openai/no-such-model", on: false })).toEqual({ status: 200, j: { ok: true, subagentModels: [KEY, TEXT] } });
    expect((await c.post(PATH, { model: KEY, on: false })).j.subagentModels).toEqual([TEXT]);
    // the whole list: duplicates once, order kept; an unknown key it adds refused (nothing saved)
    expect((await c.post(PATH, { subagentModels: [KEY, TEXT, KEY] })).j.subagentModels).toEqual([KEY, TEXT]);
    expect((await c.post(PATH, { subagentModels: [KEY, "openai/no-such-model"] })).j.code).toBe("unknown_model");
    expect((await c.get(PATH)).j.subagentModels).toEqual([KEY, TEXT]);
    // a key already listed stays in a whole-list save even when the registry no longer knows it (stored by hand here)
    const file = join(tmp, "home", "data", "provider.json");
    writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), subagentModels: [KEY, "openai/gone-model"] }));
    expect((await c.post(PATH, { subagentModels: ["openai/gone-model", TEXT] })).j.subagentModels).toEqual(["openai/gone-model", TEXT]);
    expect((await c.post(PATH, { subagentModels: [] })).j.subagentModels).toEqual([]);
    expect(JSON.parse(readFileSync(file, "utf8")).subagentModels).toBeUndefined(); // only a non-empty list is stored
    expect((statSync(file).mode & 0o777).toString(8)).toBe("600");
  });

  test("shape and size: bad_subagent_models 400; 405 / 413 / 415 / 403; the log names a count only", async () => {
    const c = client(srv.base);
    for (const body of [{}, { model: KEY }, { model: "no-slash", on: true }, { model: KEY, on: "yes" }, { subagentModels: ["bad"] }, { subagentModels: "x/y" }, { subagentModels: [1] }]) {
      const r = await c.post(PATH, body);
      expect([JSON.stringify(body), r.status, r.j.code]).toEqual([JSON.stringify(body), 400, "bad_subagent_models"]);
    }
    const many = Array.from({ length: MAX_SUBAGENT_MODELS + 1 }, (_, i) => `openai/m${i}`);
    expect((await c.post(PATH, { subagentModels: many })).j.code).toBe("bad_subagent_models");
    expect((await c.post(PATH, { subagentModels: [], pad: "x".repeat(70 * 1024) })).status).toBe(413);
    expect((await c.post(PATH, JSON.stringify({ subagentModels: [] }), { origin: srv.base, "content-type": "text/plain" })).status).toBe(415);
    expect((await c.post(PATH, { subagentModels: [] }, { ...J })).status).toBe(403); // no Origin
    expect((await c.call(PATH, { method: "PUT", headers: { origin: srv.base, ...J }, body: "{}" })).status).toBe(405);
    expect((await c.call(PATH, { method: "DELETE", headers: { origin: srv.base, ...J } })).status).toBe(405);
    await waitLog(srv, /subagent models: \d+/);
    expect(srv.log()).not.toContain(KEY);
  });

  test("another provider.json write keeps the list (readSettings parses it): favorites, code mode, the default model", async () => {
    const c = client(srv.base);
    expect((await c.post(PATH, { model: KEY, on: true })).j.subagentModels).toEqual([KEY]);
    expect((await c.post("/api/settings/favorites", { model: KEY, on: true })).status).toBe(200);
    expect((await c.post("/api/settings/codemode", { mode: "only" })).status).toBe(200);
    expect((await c.post("/api/models/default", { provider: "piayn-stub", modelId: "stub" })).status).toBe(200);
    expect((await c.get(PATH)).j.subagentModels).toEqual([KEY]);
    const disk = JSON.parse(readFileSync(join(tmp, "home", "data", "provider.json"), "utf8"));
    expect([disk.subagentModels, disk.favorites, disk.codeMode]).toEqual([[KEY], [KEY], "only"]);
    expect((await c.post(PATH, { subagentModels: [] })).status).toBe(200);
  });

  test("--model pins every session: pinned true (the card's banner); saving is still allowed (used once the pin is gone)", async () => {
    const c = client(pinned.base);
    expect((await c.get(PATH)).j).toEqual({ subagentModels: [], max: MAX_SUBAGENT_MODELS, pinned: true });
    expect((await c.post(PATH, { model: TEXT, on: true })).j.subagentModels).toEqual([TEXT]);
    expect((await c.get(PATH)).j.subagentModels).toEqual([TEXT]);
  });
});

describe("ProviderStore", () => {
  const store = (dir: string) => new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });

  test("readSubagentModels: valid keys in order, once, at most MAX_SUBAGENT_MODELS; anything else is none", () => {
    expect(readSubagentModels(["a/1", "bad", "a/1", 3, "b/x/y", "a/"])).toEqual(["a/1", "b/x/y"]);
    expect(readSubagentModels(Array.from({ length: 60 }, (_, i) => `p/m${i}`)).length).toBe(MAX_SUBAGENT_MODELS);
    for (const v of [undefined, null, "a/1", { a: 1 }]) expect(readSubagentModels(v)).toEqual([]);
  });

  test("survives a restart (load reads it back); a malformed stored list reads as none; known() only for additions", () => {
    const dir = join(tmp, "store");
    mkdirSync(join(dir, "data"), { recursive: true });
    const known = new Set([KEY]);
    const isKnown = (r: { provider: string; modelId: string }) => known.has(`${r.provider}/${r.modelId}`);
    let st = store(dir);
    st.load();
    expect(st.subagentModels()).toEqual([]);
    expect(st.setSubagentModels({ model: KEY, on: true }, isKnown)).toEqual([KEY]);
    expect(() => st.setSubagentModels({ model: TEXT, on: true }, isKnown)).toThrow(ProviderError);
    st = store(dir);
    st.load();
    expect(st.subagentModels()).toEqual([KEY]);
    known.clear();
    expect(st.setSubagentModels({ model: KEY, on: false }, isKnown)).toEqual([]); // a removal needs no check
    const file = join(dir, "data", "provider.json");
    writeFileSync(file, JSON.stringify({ v: 1, model: null, subagentModels: "x/1" }));
    st.load();
    expect(st.subagentModels()).toEqual([]);
  });

  test("modelProblem: in the registry, its provider set up, its sign-in valid — the reason as a clause, or undefined", async () => {
    const agent = { registry: { getModel: (p: string, id: string) => (p === "stub-key" && id === "stub-key-model" ? { id } : undefined) } } as any;
    const checks = (configured: boolean, signIn: boolean) => ({ isConfigured: async () => configured, needsSignIn: () => signIn });
    const ref = { provider: "stub-key", modelId: "stub-key-model" };
    expect(await modelProblem(agent, checks(true, false), ref)).toBeUndefined();
    expect(await modelProblem(agent, checks(true, false), { provider: "stub-key", modelId: "nope" })).toBe("it is not in the model list now");
    expect(await modelProblem(agent, checks(false, false), ref)).toBe("its provider is not set up");
    expect(await modelProblem(agent, checks(true, true), ref)).toBe("its sign-in expired");
    const throws = { registry: { getModel: () => { throw new Error("no such provider"); } } } as any;
    expect(await modelProblem(throws, checks(true, false), ref)).toBe("it is not in the model list now");
  });
});
