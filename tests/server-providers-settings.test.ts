// Provider settings in provider.json (Stage 3.0q: split out of server-providers.test.ts): the default model (legacy
// model string, --model parsing), the code mode (tool_mode mapping, /api/settings/codemode, --code-mode pin) and model
// favorites (/api/settings/favorites), in the store and over HTTP. Servers run with PIAYN_STUB=1
// PIAYN_STUB_PROVIDERS=1 (stub model + stub-key / stub-oauth / ...). Run:
//   bun test tests/server-providers-settings.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai/models";
import { MAX_FAVORITES, parseModelPin, ProviderStore, readFavorites } from "../src/provider.ts";
import { createStubProviders } from "../src/stub-models.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { client, J } from "./helpers/http.ts";
import { piaynCli, startServer, TEST_PROJECT } from "./helpers/server.ts";

// Environment independence (as the unit-*.test.ts files): piayn settings exported in the caller's shell never leak in.
cleanEnv();

const tmp = tmpHome("piayn-prov-set-");
const mode = (p: string) => (statSync(p).mode & 0o777).toString(8);
// HOME is a fresh directory (no ~/.aws, gcloud ADC or ~/.pi of the developer); a test may still pass its own HOME.
const testHome = join(tmp, "fake-home");
mkdirSync(testHome, { recursive: true });
const cli = (args: string[], env: Record<string, string | undefined> = {}) => piaynCli(args, { HOME: testHome, ...env }, tmp);
// There is no default project: each server home gets TEST_PROJECT (startServer's seedProject) and sessions are
// created in it (PJ).
const PJ = { projectId: TEST_PROJECT };
const SERVER_ENV = { HOME: testHome, PIAYN_STUB_PROVIDERS: "1" };

describe("provider.json default model and --model parsing", () => {
  test("legacy model string reads as cliproxyapi/<id>; a CLIProxyAPI default keeps writing it, another provider's writes null", async () => {
    const dir = join(tmp, "legacy");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const ENV = "PIAYN_PROV_TEST_KEY";
    process.env[ENV] = "dummy-cliproxy-key-0123456789";
    try {
      writeFileSync(join(dir, "models.json"), JSON.stringify({ providers: { cliproxyapi: { baseUrl: "http://127.0.0.1:9/v1", api: "openai-completions", apiKey: `$${ENV}`, models: [{ id: "x" }, { id: "y" }] } } }), { mode: 0o600 });
      writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ v: 1, model: "x" }), { mode: 0o600 });
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      expect(st.load().fatal).toBeUndefined();
      const reg = createModels();
      const [stubKey] = createStubProviders();
      reg.setProvider(stubKey as any);
      st.attach(reg as any);
      expect([st.modelRef(), st.modelSource(), st.settings.defaultModel]).toEqual([{ provider: "cliproxyapi", modelId: "x" }, "saved", { provider: "cliproxyapi", modelId: "x" }]);
      await st.setModel("y");
      const f1 = JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
      expect([f1.model, f1.defaultModel]).toEqual(["y", { provider: "cliproxyapi", modelId: "y" }]);
      const r = await st.setDefault({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "xhigh" }, async () => true);
      // stub-key-model reasons without xhigh: clamped to high
      expect(r.default).toEqual({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" });
      const f2 = JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
      expect([f2.model, f2.defaultModel]).toEqual([null, { provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "high" }]);
      expect(mode(join(dir, "data", "provider.json"))).toBe("600");
      // refusals
      const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
      expect(await code(st.setDefault({ provider: "stub-key", modelId: "nope" }, async () => true))).toBe("unknown_model/400");
      expect(await code(st.setDefault({ provider: "stub-key", modelId: "stub-key-model", thinkingLevel: "huge" }, async () => true))).toBe("bad_thinking/400");
      expect(await code(st.setDefault({ provider: "stub-key", modelId: "stub-key-model" }, async () => false))).toBe("provider_unconfigured/409");
      // the saved default disappears from the registry: back to the automatic CLIProxyAPI choice, the record stays
      reg.deleteProvider("stub-key");
      expect([st.modelRef(), st.modelSource()]).toEqual([{ provider: "cliproxyapi", modelId: "x" }, "default"]);
      expect(st.hasSavedDefault()).toBe(true);
      // pinned: every change refused
      const pinned = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false, pinned: "x" });
      expect(await code(pinned.setDefault(null, async () => true))).toBe("model_pinned/409");
    } finally { delete process.env[ENV]; }
  });

  test("parseModelPin: provider/model splits only on a registry provider; anything else is a CLIProxyAPI id", () => {
    const isProvider = (id: string) => ["anthropic", "openai"].includes(id);
    expect(parseModelPin("anthropic/claude-x", isProvider)).toEqual({ provider: "anthropic", modelId: "claude-x" });
    expect(parseModelPin("foo/bar", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "foo/bar" });
    expect(parseModelPin("gpt-5", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "gpt-5" });
    expect(parseModelPin("openai/gpt-5/x", isProvider)).toEqual({ provider: "openai", modelId: "gpt-5/x" });
    expect(parseModelPin("cliproxyapi/a/b", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "a/b" });
    expect(parseModelPin("/lead", isProvider)).toEqual({ provider: "cliproxyapi", modelId: "/lead" });
  });
});

describe("code mode setting (provider.json codeMode, tool_mode, /api/settings/codemode)", () => {
  test("mapCatalog keeps tool_mode code_mode / code_mode_only only; codeMode survives a model refresh; toolMode reaches the registry", async () => {
    const { mapCatalog } = await import("../src/provider.ts");
    const plain = { data: [{ id: "a", owned_by: "openai" }, { id: "b", owned_by: "openai" }, { id: "c", owned_by: "openai" }] };
    const rich = { models: [{ slug: "a", tool_mode: "code_mode_only" }, { slug: "b", tool_mode: "code_mode" }, { slug: "c", tool_mode: "freeform" }] };
    const m = mapCatalog(plain, rich, "http://h:1", "@piayn/stored-key").json.providers.cliproxyapi.models;
    expect(m.map((x: any) => [x.id, x.toolMode])).toEqual([["a", "code_mode_only"], ["b", "code_mode"], ["c", undefined]]);
    // a fake CLIProxyAPI: save, set the code mode, refresh (rewrites provider.json through readSettings)
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      const u = new URL(req.url);
      if (u.pathname !== "/v1/models") return new Response("nope", { status: 404 });
      return u.searchParams.get("client_version") === "pi" ? Response.json(rich) : Response.json({ object: "list", data: plain.data });
    } });
    const dir = join(tmp, "cm-refresh");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    try {
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      st.load();
      const reg = createModels();
      st.attach(reg as any);
      await st.save({ baseUrl: `http://127.0.0.1:${srv.port}`, apiKey: "dummy-cliproxy-key-codemode-0123456789" });
      expect(st.codeMode()).toBe("on"); // Stage 3.9w2 (D186): on when none is saved
      const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
      expect(code(() => st.setCodeMode("sometimes"))).toBe("bad_code_mode/400");
      expect(st.setCodeMode("only")).toBe("only");
      await st.refresh();
      const file = JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
      expect([file.codeMode, file.v, mode(join(dir, "data", "provider.json"))]).toEqual(["only", 1, "600"]);
      expect((reg as any).getModel("cliproxyapi", "a")?.toolMode).toBe("code_mode_only");
      expect(st.publicStatus().models.map((x: any) => x.toolMode)).toEqual(["code_mode_only", "code_mode", undefined]);
      // Stage 3.9w2 (D186): the default (on) is stored as absent, off is stored; a junk value reads as the default
      st.setCodeMode("on");
      expect("codeMode" in JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"))).toBe(false);
      expect([st.setCodeMode("off"), JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8")).codeMode]).toEqual(["off", "off"]);
      st.load();
      expect(st.codeMode()).toBe("off");
      writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ ...file, codeMode: "always" }));
      st.load();
      expect(st.codeMode()).toBe("on");
      // a --code-mode pin wins and refuses changes
      const pinned = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false, codeModePinned: "on" });
      pinned.load();
      expect([pinned.codeMode(), pinned.codeModePinned, code(() => pinned.setCodeMode("off"))]).toEqual(["on", true, "code_mode_pinned/409"]);
    } finally { srv.stop(true); }
  });

  test("HTTP: GET /api/models carries codeMode; POST persists across a restart; 400 / 413 / 415 / 405; --code-mode pins (409)", async () => {
    const h = join(tmp, "cm-http");
    let s = await startServer({ home: h, seedProject: true, env: SERVER_ENV });
    try {
      let c = client(s.base);
      expect((await c.get("/api/models")).j).toMatchObject({ codeMode: "on", codeModePinned: false });
      expect(await c.post("/api/settings/codemode", { mode: "off" })).toEqual({ status: 200, j: { ok: true, codeMode: "off" } });
      expect((await c.post("/api/settings/codemode", { mode: "always" })).j).toMatchObject({ code: "bad_code_mode" });
      expect((await c.post("/api/settings/codemode", {})).status).toBe(400);
      expect((await c.post("/api/settings/codemode", { mode: "on", pad: "x".repeat(300) })).status).toBe(413);
      expect((await c.post("/api/settings/codemode", JSON.stringify({ mode: "on" }), { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await c.post("/api/settings/codemode", { mode: "on" }, { ...J })).status).toBe(403); // no Origin
      expect((await c.get("/api/settings/codemode")).status).toBe(405);
      await s.stop();
      expect(JSON.parse(readFileSync(join(h, "data", "provider.json"), "utf8")).codeMode).toBe("off");
      s = await startServer({ home: h, seedProject: true, env: SERVER_ENV });
      c = client(s.base);
      expect((await c.get("/api/models")).j.codeMode).toBe("off");
      // a session's next message runs with it (GET /api/sessions/:id/model)
      const id = (await c.post("/api/sessions", PJ)).j.id;
      expect((await c.get(`/api/sessions/${id}/model`)).j.codeMode).toBe("off");
      await s.stop();
      s = await startServer({ home: h, seedProject: true, env: SERVER_ENV, args: ["--code-mode", "only"] });
      c = client(s.base);
      expect((await c.get("/api/models")).j).toMatchObject({ codeMode: "only", codeModePinned: true });
      expect((await c.post("/api/settings/codemode", { mode: "off" })).j).toMatchObject({ code: "code_mode_pinned" });
      expect((await c.post("/api/settings/codemode", { mode: "off" })).status).toBe(409);
    } finally { await s.stop(); }
    expect(cli(["serve", "--home", h, "--code-mode", "sometimes"]).code).toBe(2);
  }, 90000);
});

describe("model favorites (Stage 2.5s: provider.json favorites, /api/settings/favorites)", () => {
  test("readFavorites: shape only, deduplicated, capped; the store keeps favorites across other settings writes and a refresh", async () => {
    expect(readFavorites(["openai/gpt-5", "openai/gpt-5", "cliproxyapi/vendor/m:free", "Bad/x", "nope", "/x", "openai/", "openai/a b", 3, null])).toEqual(["openai/gpt-5", "cliproxyapi/vendor/m:free"]);
    for (const v of [undefined, null, "openai/gpt-5", {}, 1]) expect(readFavorites(v)).toEqual([]);
    expect(readFavorites(Array.from({ length: MAX_FAVORITES + 5 }, (_, i) => `p/m${i}`)).length).toBe(MAX_FAVORITES);
    // a fake CLIProxyAPI: a refresh rewrites provider.json through readSettings (the field must survive it)
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch(req) {
      const u = new URL(req.url);
      return u.pathname === "/v1/models" ? Response.json({ object: "list", data: [{ id: "a", owned_by: "openai" }] }) : new Response("nope", { status: 404 });
    } });
    const dir = join(tmp, "fav-store");
    mkdirSync(join(dir, "data"), { recursive: true, mode: 0o700 });
    const file = () => JSON.parse(readFileSync(join(dir, "data", "provider.json"), "utf8"));
    try {
      const st = new ProviderStore({ dataDir: join(dir, "data"), modelsJson: join(dir, "models.json"), log: () => {}, managedExternally: false });
      st.load();
      st.attach(createModels() as any);
      await st.save({ baseUrl: `http://127.0.0.1:${srv.port}`, apiKey: "dummy-cliproxy-key-favorites-0123456789" });
      expect(st.favorites()).toEqual([]);
      const code = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return `${e.code}/${e.status}`; } };
      for (const bad of [undefined, null, {}, { favorites: "openai/gpt-5" }, { favorites: ["openai/gpt-5", 1] }, { favorites: ["nope"] }, { model: "openai/gpt-5" }, { model: "x", on: true }, { model: "openai/gpt-5", on: "yes" },
        { favorites: Array.from({ length: MAX_FAVORITES + 1 }, (_, i) => `p/m${i}`) }]) expect(code(() => st.setFavorites(bad))).toBe("bad_favorites/400");
      // stars: a model need not be in the registry; on appends, off removes, on again moves it last
      expect(st.setFavorites({ model: "cliproxyapi/a", on: true })).toEqual(["cliproxyapi/a"]);
      expect(st.setFavorites({ model: "openai/gpt-5", on: true })).toEqual(["cliproxyapi/a", "openai/gpt-5"]);
      expect(st.setFavorites({ model: "cliproxyapi/a", on: true })).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      expect(st.setFavorites({ model: "nobody/x", on: false })).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      expect([file().favorites, mode(join(dir, "data", "provider.json"))]).toEqual([["openai/gpt-5", "cliproxyapi/a"], "600"]);
      // other settings writes and a model refresh keep the list (every write spreads readSettings)
      st.setCodeMode("on");
      st.setAutoTitles(true);
      await st.refresh();
      expect(file().favorites).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      st.load();
      expect(st.favorites()).toEqual(["openai/gpt-5", "cliproxyapi/a"]);
      // the whole list at once (deduplicated); empty is stored as absent; junk in the file reads as none
      expect(st.setFavorites({ favorites: ["x/1", "x/1", "y/2"] })).toEqual(["x/1", "y/2"]);
      expect(st.setFavorites({ favorites: [] })).toEqual([]);
      expect("favorites" in file()).toBe(false);
      writeFileSync(join(dir, "data", "provider.json"), JSON.stringify({ ...file(), favorites: "x/1" }));
      st.load();
      expect(st.favorites()).toEqual([]);
    } finally { srv.stop(true); }
  });

  test("HTTP: GET /api/models carries favorites; POST toggles / replaces, persists across a restart; 400 / 413 / 415 / 405 / 403", async () => {
    const h = join(tmp, "fav-http");
    let s = await startServer({ home: h, seedProject: true, env: SERVER_ENV });
    try {
      let c = client(s.base);
      expect((await c.get("/api/models")).j.favorites).toEqual([]);
      expect(await c.post("/api/settings/favorites", { model: "piayn-stub/stub-model", on: true })).toEqual({ status: 200, j: { ok: true, favorites: ["piayn-stub/stub-model"] } });
      expect(await c.post("/api/settings/favorites", { model: "openai/gpt-5", on: true })).toEqual({ status: 200, j: { ok: true, favorites: ["piayn-stub/stub-model", "openai/gpt-5"] } });
      expect((await c.post("/api/settings/favorites", { model: "openai/gpt-5", on: false })).j.favorites).toEqual(["piayn-stub/stub-model"]);
      expect((await c.post("/api/settings/favorites", { favorites: ["bad"] })).j).toMatchObject({ code: "bad_favorites" });
      expect((await c.post("/api/settings/favorites", {})).status).toBe(400);
      expect((await c.post("/api/settings/favorites", { favorites: [], pad: "x".repeat(70 * 1024) })).status).toBe(413);
      expect((await c.post("/api/settings/favorites", JSON.stringify({ favorites: [] }), { origin: s.base, "content-type": "text/plain" })).status).toBe(415);
      expect((await c.post("/api/settings/favorites", { favorites: [] }, { ...J })).status).toBe(403); // no Origin
      expect((await c.get("/api/settings/favorites")).status).toBe(405);
      expect((await c.get("/api/models")).j.favorites).toEqual(["piayn-stub/stub-model"]);
      await s.stop();
      expect(JSON.parse(readFileSync(join(h, "data", "provider.json"), "utf8")).favorites).toEqual(["piayn-stub/stub-model"]);
      s = await startServer({ home: h, seedProject: true, env: SERVER_ENV });
      c = client(s.base);
      expect((await c.get("/api/models")).j.favorites).toEqual(["piayn-stub/stub-model"]);
    } finally { await s.stop(); }
  }, 90000);
});
