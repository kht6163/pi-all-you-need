// OpenAI-compatible endpoints (Stage 4.7q, D229, src/endpoints.ts, src/features/endpoints.ts): the URL and model rules,
// the address policy (classes, never, loopback-only tests, self targets, a name that moved class), Find models (the key
// only to the saved origin, no key sends none, redirects / size / JSON), the files (600, the key never in
// endpoints.json, never answered), the provider in a pi-ai registry answering through the fake server, and the routes
// on a stub server (a message answered by an endpoint model). Only a fake OpenAI server on 127.0.0.1.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { createModels } from "@earendil-works/pi-ai/models";
import { classifyEndpoint, endpointIdFor, EndpointStore, modelsOf, normalizeEndpointUrl, parseModelList } from "../src/endpoints.ts";
import { isEndpointId } from "../src/registry.ts";
import { maskAll } from "../src/mask.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { fakeOpenAI, type FakeOpenAI } from "./helpers/fake-openai.ts";
import { client, waitReply } from "./helpers/http.ts";
import { maskingOn } from "./helpers/masking.ts";
import { startServer, TEST_PROJECT, waitLog, type Srv } from "./helpers/server.ts";

cleanEnv();
const tmp = tmpHome("piayn-endpoints-");
const KEY = "sk-fake-endpoint-key-0123456789abcdef";
const noSelf = () => ({ ports: new Set<number>(), hosts: new Set<string>() });
const code = async (p: Promise<unknown>) => { try { await p; return "ok"; } catch (e: any) { return e?.code ?? String(e); } };
const codeSync = (f: () => unknown) => { try { f(); return "ok"; } catch (e: any) { return e?.code ?? String(e); } };

let fake: FakeOpenAI, open: FakeOpenAI;
beforeAll(() => { fake = fakeOpenAI({ key: KEY }); open = fakeOpenAI(); });
afterAll(() => { fake.stop(); open.stop(); });

describe("endpoint rules", () => {
  test("base URLs: http(s), no userinfo / query / fragment, the path kept without a trailing slash", () => {
    expect(normalizeEndpointUrl(" http://127.0.0.1:11434/v1/ ")).toBe("http://127.0.0.1:11434/v1");
    expect(normalizeEndpointUrl("https://api.example.com/openai/v1")).toBe("https://api.example.com/openai/v1");
    expect(codeSync(() => normalizeEndpointUrl("ftp://h/v1"))).toBe("ep_url_scheme");
    expect(codeSync(() => normalizeEndpointUrl("http://u:p@h/v1"))).toBe("ep_url_userinfo");
    expect(codeSync(() => normalizeEndpointUrl("http://h/v1?x=1"))).toBe("ep_bad_url");
    expect(codeSync(() => normalizeEndpointUrl("http://h/v1#f"))).toBe("ep_bad_url");
    expect(codeSync(() => normalizeEndpointUrl("not a url"))).toBe("ep_bad_url");
    expect(codeSync(() => normalizeEndpointUrl(42))).toBe("ep_bad_url");
  });
  test("models: ids once, context windows from the list, limits; ids from names", () => {
    expect(parseModelList({ data: [{ id: "b", max_model_len: 4096 }, { id: "a", context_length: 8192.7 }, { id: "a" }, { id: "has space" }, { id: 7 }] })).toEqual([{ id: "a", contextWindow: 8192 }, { id: "b", contextWindow: 4096 }]);
    expect(codeSync(() => parseModelList({ models: [] }))).toBe("ep_bad_shape");
    expect(modelsOf(["x", { id: "x", contextWindow: 2048 }, " y "])).toEqual([{ id: "x", contextWindow: 2048 }, { id: "y" }]);
    expect(codeSync(() => modelsOf("x"))).toBe("ep_bad_models");
    expect(codeSync(() => modelsOf([""]))).toBe("ep_bad_models");
    expect(codeSync(() => modelsOf(Array.from({ length: 501 }, (_, i) => `m${i}`)))).toBe("ep_bad_models");
    const taken = new Set(["ep-local-llm"]);
    expect(endpointIdFor("Local LLM", (id) => taken.has(id))).toBe("ep-local-llm-2");
    expect(endpointIdFor("한국어", () => false)).toBe("ep-endpoint");
    expect(isEndpointId("ep-local-llm-2")).toBe(true);
    expect(isEndpointId("openai")).toBe(false);
    expect(isEndpointId("ep-")).toBe(false);
  });
  test("address classes: never refused, non-public names checked, public needs https, the test limit", async () => {
    const env = {};
    expect(await classifyEndpoint("http://127.0.0.1:1/v1", { env })).toBe("loopback");
    expect(await code(classifyEndpoint("http://169.254.169.254/v1", { env }))).toBe("ep_address_denied");
    expect(await code(classifyEndpoint("http://[::ffff:127.0.0.1]/v1", { env }))).toBe("ep_address_denied");
    expect(await classifyEndpoint("http://10.1.2.3/v1", { env })).toBe("private");
    expect(await classifyEndpoint("http://100.70.1.2/v1", { env })).toBe("tailnet");
    const lookup = (addrs: string[]) => (async () => addrs.map((address) => ({ address, family: address.includes(":") ? 6 : 4 }))) as any;
    expect(await code(classifyEndpoint("http://api.example.test/v1", { env, lookup: lookup(["93.184.216.34"]) }))).toBe("ep_url_scheme");
    expect(await classifyEndpoint("https://api.example.test/v1", { env, lookup: lookup(["93.184.216.34"]) })).toBe("public");
    expect(await code(classifyEndpoint("https://api.example.test/v1", { env, lookup: lookup(["93.184.216.34", "10.0.0.1"]) }))).toBe("ep_address_mixed");
    expect(await code(classifyEndpoint("https://api.example.test/v1", { env, lookup: (async () => { throw new Error("nx"); }) as any }))).toBe("ep_dns_failed");
    expect(await code(classifyEndpoint("http://10.1.2.3/v1", { env: { PIAYN_ENDPOINT_NET: "loopback" } }))).toBe("ep_address_denied");
  });
  // (Stage 11.7s) endpointFetch (the saved origin, the pinned IP and headers, a moved class, never, a self target, no key,
  // a redirect) is tests/egress.test.ts "egress: every request pins its address"; a real redirect: "the store" below
});

describe("the store", () => {
  const dataDir = join(tmp, "data");
  let store: EndpointStore;
  const log: string[] = [];
  const reg = createModels();
  beforeAll(() => {
    require("node:fs").mkdirSync(dataDir, { recursive: true });
    store = new EndpointStore({ dataDir, log: (...a) => log.push(a.join(" ")), deps: { env: {}, self: noSelf } });
    store.load();
    store.attach(reg as any);
  });

  test("Find models: a local address is confirmed first; the key typed; a wrong key, a redirect, too large, not JSON", async () => {
    maskingOn();
    const base = `${fake.base}/v1`;
    expect(await code(store.discover({ baseUrl: base, apiKey: KEY }))).toBe("ep_confirm_local");
    const r = await store.discover({ baseUrl: base, apiKey: KEY, allowLocal: true });
    expect(r).toEqual({ net: "loopback", models: [{ id: "fake-large", contextWindow: 32768 }, { id: "fake-small" }] });
    expect(fake.seen.at(-1)).toEqual({ method: "GET", path: "/v1/models", auth: `Bearer ${KEY}` });
    expect(maskAll(`x ${KEY} y`)).not.toContain(KEY); // accepted: registered for masking
    expect(await code(store.discover({ baseUrl: base, apiKey: "sk-wrong-key-00000000000000", allowLocal: true }))).toBe("ep_unauthorized");
    expect(maskAll("sk-wrong-key-00000000000000")).toBe("sk-wrong-key-00000000000000"); // a refused key is not added to the mask set
    expect(await code(store.discover({ baseUrl: `${open.base}/redir`, noKey: true, allowLocal: true }))).toBe("ep_redirect");
    expect(await code(store.discover({ baseUrl: `${open.base}/big`, noKey: true, allowLocal: true }))).toBe("ep_too_large");
    expect(await code(store.discover({ baseUrl: `${open.base}/notjson`, noKey: true, allowLocal: true }))).toBe("ep_bad_json");
    expect(await code(store.discover({ baseUrl: `${open.base}/nothing`, noKey: true, allowLocal: true }))).toBe("ep_http_error");
    expect(await code(store.discover({ baseUrl: "http://127.0.0.1:1/v1", noKey: true, allowLocal: true }))).toBe("ep_unreachable");
  });

  test("add: the key in its own 600 file, never in endpoints.json or the view; the provider answers through the fake server", async () => {
    expect(await code(store.create({ name: "Fake", baseUrl: `${fake.base}/v1`, models: ["fake-small"], allowLocal: true }))).toBe("ep_key_required");
    expect(await code(store.create({ name: "Fake", baseUrl: `${fake.base}/v1`, apiKey: KEY, models: [], allowLocal: true }))).toBe("ep_no_models");
    expect(await code(store.create({ name: "Fake", baseUrl: `${fake.base}/v1`, apiKey: KEY, models: ["fake-small"] }))).toBe("ep_confirm_local");
    const r = await store.create({ name: "Fake LLM", baseUrl: `${fake.base}/v1`, apiKey: KEY, models: [{ id: "fake-small" }, { id: "fake-large", contextWindow: 32768 }], allowLocal: true });
    expect(r.endpoint).toEqual({ id: "ep-fake-llm", name: "Fake LLM", baseUrl: `${fake.base}/v1`, net: "loopback", key: "set", models: [{ id: "fake-small" }, { id: "fake-large", contextWindow: 32768 }] });
    for (const f of [store.file, store.keyFile]) expect(statSync(f).mode & 0o777).toBe(0o600);
    expect(readFileSync(store.file, "utf8")).not.toContain(KEY);
    expect(JSON.parse(readFileSync(store.keyFile, "utf8")).keys["ep-fake-llm"]).toEqual({ origin: fake.base, apiKey: KEY });
    expect(JSON.stringify(store.list())).not.toContain(KEY);
    expect(log.join("\n")).not.toContain(KEY);
    // the live registry: the provider, its models, configured, and an answer from the fake server with the key
    expect(reg.getModel("ep-fake-llm", "fake-large")?.contextWindow).toBe(32768);
    expect(!!(await reg.checkAuth("ep-fake-llm"))).toBe(true);
    const msg = await reg.completeSimple(reg.getModel("ep-fake-llm", "fake-small")!, { messages: [{ role: "user", content: "hello endpoint", timestamp: Date.now() }] } as any);
    expect(msg.stopReason).toBe("stop");
    expect(msg.content.map((p: any) => p.text).join("")).toBe("fake reply: hello endpoint");
    expect(fake.seen.at(-1)).toEqual({ method: "POST", path: "/v1/chat/completions", auth: `Bearer ${KEY}` });
    // a second store reads both files back (the key registered for masking again)
    const again = new EndpointStore({ dataDir, log: () => {}, deps: { env: {}, self: noSelf } });
    again.load();
    expect(again.list()).toEqual(store.list());
  });

  test("edit: the saved key only for its own origin; Find models with no key sends none; models keep their windows", async () => {
    const id = "ep-fake-llm";
    expect(await code(store.update(id, { baseUrl: `${open.base}/v1`, allowLocal: true }))).toBe("ep_key_required");
    expect(await code(store.discover({ id, baseUrl: `${open.base}/v1`, allowLocal: true }))).toBe("ep_key_required");
    const before = fake.seen.length;
    expect((await store.discover({ id, baseUrl: `${fake.base}/v1` })).models).toHaveLength(2); // its own origin: the saved key, no confirmation again
    expect(fake.seen.slice(before)).toEqual([{ method: "GET", path: "/v1/models", auth: `Bearer ${KEY}` }]);
    expect(await code(store.discover({ id, baseUrl: `${fake.base}/v1`, noKey: true }))).toBe("ep_unauthorized");
    expect(fake.seen.at(-1)!.auth).toBeNull();
    const r = await store.update(id, { name: "Fake two", models: ["fake-large", "typed-model"] });
    expect(r.endpoint.models).toEqual([{ id: "fake-large", contextWindow: 32768 }, { id: "typed-model" }]);
    expect(reg.getModel(id, "fake-small")).toBeUndefined();
    expect(reg.getModel(id, "typed-model")).toBeDefined();
    // moved to an open server with No key: the key is dropped
    const moved = await store.update(id, { baseUrl: `${open.base}/v1`, noKey: true, allowLocal: true });
    expect(moved.endpoint.key).toBe("none");
    expect(JSON.parse(readFileSync(store.keyFile, "utf8")).keys).toEqual({});
    const msg = await reg.completeSimple(reg.getModel(id, "typed-model")!, { messages: [{ role: "user", content: "no key", timestamp: Date.now() }] } as any);
    expect(msg.content.map((p: any) => p.text).join("")).toBe("fake reply: no key");
    expect(open.seen.at(-1)).toEqual({ method: "POST", path: "/v1/chat/completions", auth: null });
    expect(await code(store.update("ep-nope", { name: "x" }))).toBe("ep_not_found");
  });

  test("remove: the provider leaves the registry; a self target is refused at save", async () => {
    const self = new EndpointStore({ dataDir: join(tmp, "self"), log: () => {}, deps: { env: {}, self: () => ({ ports: new Set([fake.port]), hosts: new Set<string>() }) } });
    require("node:fs").mkdirSync(join(tmp, "self"), { recursive: true });
    self.load();
    expect(await code(self.create({ name: "loop", baseUrl: `${fake.base}/v1`, apiKey: KEY, models: ["m"], allowLocal: true }))).toBe("ep_self_target");
    await store.remove("ep-fake-llm");
    expect(reg.getProvider("ep-fake-llm")).toBeUndefined();
    expect(store.list()).toEqual([]);
    expect(await code(store.remove("ep-fake-llm"))).toBe("ep_not_found");
  });
});

// (Stage 5.0e, D264; after pi-pocket (MIT) #287 c25b59c4) a model's meta: images, thinking levels (each one's value),
// window, output and price or "free"; out of range refused; an update keeps what it leaves out, null takes it away
describe("model meta (Stage 5.0e)", () => {
  const dataDir = join(tmp, "meta");
  let store: EndpointStore;
  const reg = createModels();
  beforeAll(() => {
    require("node:fs").mkdirSync(dataDir, { recursive: true });
    store = new EndpointStore({ dataDir, log: () => {}, deps: { env: {}, self: noSelf } });
    store.load();
    store.attach(reg as any);
  });
  const meta = (id: string, m: Record<string, unknown>) => ({ id, ...m });
  const bad = (m: Record<string, unknown>) => { try { modelsOf([meta("m1", m)]); return "ok"; } catch (e: any) { return `${e.code} ${e.params?.model}/${e.params?.field}`; } };

  test("the bounds: window 1024..10M, output 256..window, thinking each level once with a safe value, price 0..10000 or free", () => {
    expect([bad({ contextWindow: 1023 }), bad({ contextWindow: 10_000_001 }), bad({ contextWindow: 2048.5 }), bad({ contextWindow: "8k" })]).toEqual(Array(4).fill("ep_bad_model_meta m1/contextWindow"));
    expect([bad({ maxTokens: 255 }), bad({ contextWindow: 4096, maxTokens: 8192 }), bad({ maxTokens: 200_000 })]).toEqual(Array(3).fill("ep_bad_model_meta m1/maxTokens"));
    expect([bad({ thinking: [] }), bad({ thinking: [{ level: "low", value: "a" }, { level: "low", value: "b" }] }), bad({ thinking: [{ level: "low", value: "" }] }), bad({ thinking: [{ level: "huge", value: "x" }] }), bad({ thinking: [{ level: "high", value: "a b" }] }), bad({ thinking: [{ level: "high", value: "x".repeat(65) }] })]).toEqual(Array(6).fill("ep_bad_model_meta m1/thinking"));
    expect([bad({ price: { input: 1 } }), bad({ price: { input: -1, output: 1 } }), bad({ price: { input: 1, output: 10_001 } }), bad({ price: "gratis" }), bad({ price: { input: 1, output: 1, cacheRead: "0" } })]).toEqual(Array(5).fill("ep_bad_model_meta m1/price"));
    expect(bad({ images: "yes" })).toBe("ep_bad_model_meta m1/images");
    expect(modelsOf([meta("m1", { contextWindow: 1024, maxTokens: 256, images: true, thinking: [{ level: "high", value: "high" }, { level: "off", value: "" }, { level: "low", value: "low" }], price: { input: 0.5, output: 10_000 } })])).toEqual([
      { id: "m1", contextWindow: 1024, maxTokens: 256, images: true, thinking: [{ level: "off", value: "" }, { level: "low", value: "low" }, { level: "high", value: "high" }], price: { input: 0.5, output: 10_000 } },
    ]);
    expect(modelsOf([meta("m1", { price: "free", images: false })])).toEqual([{ id: "m1", price: "free" }]);
  });

  test("the registry model: images, reasoning and its level map, output, price; free is marked; the request sends the level's value", async () => {
    const r = await store.create({ name: "Meta", baseUrl: `${open.base}/v1`, noKey: true, allowLocal: true, models: [
      meta("think", { contextWindow: 32_000, maxTokens: 4_000, images: true, thinking: [{ level: "off", value: "" }, { level: "low", value: "lo" }, { level: "high", value: "hi" }], price: { input: 0.5, output: 1.5, cacheRead: 0.1 } }),
      meta("plain", { price: "free" }),
    ] });
    expect([r.warningCode, r.warningParams]).toEqual(["low_max_tokens", { max: 4_000, min: 8192 }]);
    const m: any = reg.getModel("ep-meta", "think");
    expect([m.input, m.reasoning, m.contextWindow, m.maxTokens, m.cost]).toEqual([["text", "image"], true, 32_000, 4_000, { input: 0.5, output: 1.5, cacheRead: 0.1, cacheWrite: 0 }]);
    expect(m.thinkingLevelMap).toEqual({ minimal: null, low: "lo", medium: null, high: "hi", xhigh: null, max: null });
    const p: any = reg.getModel("ep-meta", "plain");
    expect([p.input, p.reasoning, p.piaynFree, p.maxTokens]).toEqual([["text"], false, true, 16_000]);
    const before = open.bodies.length;
    await reg.completeSimple(m, { messages: [{ role: "user", content: "think hard", timestamp: Date.now() }] } as any, { reasoning: "high" } as any);
    expect(open.bodies.slice(before).map((b) => b.reasoning_effort)).toEqual(["hi"]);
  });

  test("an update keeps the meta a model leaves out, null takes it away; the file of before 5.0e reads as before", async () => {
    let r = await store.update("ep-meta", { models: [{ id: "think", contextWindow: 64_000 }, "plain"] });
    expect(r.endpoint.models[0]).toEqual({ id: "think", contextWindow: 64_000, maxTokens: 4_000, images: true, thinking: [{ level: "off", value: "" }, { level: "low", value: "lo" }, { level: "high", value: "hi" }], price: { input: 0.5, output: 1.5, cacheRead: 0.1 } });
    expect(r.endpoint.models[1]).toEqual({ id: "plain", price: "free" });
    r = await store.update("ep-meta", { models: [{ id: "think", thinking: null, price: null, images: null, maxTokens: null }] });
    expect(r.endpoint.models).toEqual([{ id: "think", contextWindow: 64_000 }]);
    expect((reg.getModel("ep-meta", "think") as any).reasoning).toBe(false);
    // an old file: {id, contextWindow} only, a window out of the new bounds read as before, a broken field left out
    const old = join(tmp, "meta-old");
    require("node:fs").mkdirSync(old, { recursive: true });
    require("node:fs").writeFileSync(join(old, "endpoints.json"), JSON.stringify({ v: 1, endpoints: [{ id: "ep-old", name: "Old", baseUrl: `${open.base}/v1`, net: "loopback", noKey: true, models: [{ id: "a", contextWindow: 512 }, { id: "b", thinking: "nonsense" }], createdAt: 1, updatedAt: 1 }] }));
    const o = new EndpointStore({ dataDir: old, log: () => {}, deps: { env: {}, self: noSelf } });
    o.load();
    expect(o.list()[0]!.models).toEqual([{ id: "a", contextWindow: 512 }, { id: "b" }]);
  });

  test("(Stage 13.1g) a file that could not be read, whole or in part, is kept as .bad before the first save, the keys with it", async () => {
    const fs = require("node:fs") as typeof import("node:fs");
    const at = join(tmp, "kept");
    const good = { id: "ep-good", name: "Good", baseUrl: `${open.base}/v1`, net: "loopback", models: [{ id: "a" }], createdAt: 1, updatedAt: 1 };
    const keys = JSON.stringify({ v: 1, keys: { "ep-good": { origin: open.base, apiKey: KEY } } });
    const add = { name: "New", baseUrl: `${open.base}/v1`, noKey: true, allowLocal: true, models: ["m"] };
    const cases: [string, string, string, boolean, boolean][] = [
      ["whole", JSON.stringify({ v: 1, endpoints: [good] }), keys, false, false],
      ["broken", "{not json", keys, true, true], // (the good keys too: the save drops a key whose endpoint it does not know)
      ["version", JSON.stringify({ v: 2, endpoints: { good } }), keys, true, true],
      ["entry", JSON.stringify({ v: 1, endpoints: [good, { ...good, id: "ep-odd", net: "moon" }] }), keys, true, true],
      ["field", JSON.stringify({ v: 1, endpoints: [{ ...good, models: [{ id: "a", price: "a lot" }] }] }), keys, true, true],
      ["keys", JSON.stringify({ v: 1, endpoints: [good] }), `{"v": 1, "keys": ${KEY}`, false, true],
      ["key", JSON.stringify({ v: 1, endpoints: [good] }), JSON.stringify({ v: 1, keys: { "ep-good": { apiKey: KEY } } }), false, true],
    ];
    for (const [name, eps, ks, epsKept, keysKept] of cases) {
      const dir = join(at, name), lines: string[] = [];
      fs.mkdirSync(dir, { recursive: true });
      const f = join(dir, "endpoints.json"), k = join(dir, "endpoint-keys.json");
      fs.writeFileSync(f, eps); fs.writeFileSync(k, ks);
      const s = new EndpointStore({ dataDir: dir, log: (...a) => lines.push(a.join(" ")), deps: { env: {}, self: noSelf } });
      s.load();
      expect([name, fs.readdirSync(dir).length]).toEqual([name, 2]);
      await s.create(add);
      const was = (p: string) => (fs.existsSync(`${p}.bad`) ? [fs.readFileSync(`${p}.bad`, "utf8"), statSync(`${p}.bad`).mode & 0o777] : undefined);
      expect([name, was(f), was(k)]).toEqual([name, epsKept ? [eps, 0o600] : undefined, keysKept ? [ks, 0o600] : undefined]);
      await s.create({ ...add, name: "Second" });
      expect([name, fs.readdirSync(dir).length, lines.join("\n").includes(KEY)]).toEqual([name, 2 + Number(epsKept) + Number(keysKept), false]);
    }
    // no copy, no write: the save is refused and both files are as they were
    const dir = join(at, "no-copy");
    fs.mkdirSync(join(dir, "endpoints.json.bad"), { recursive: true });
    fs.writeFileSync(join(dir, "endpoints.json"), "{not json"); fs.writeFileSync(join(dir, "endpoint-keys.json"), keys);
    const s = new EndpointStore({ dataDir: dir, log: () => {}, deps: { env: {}, self: noSelf } });
    s.load();
    expect([await code(s.create(add)), readFileSync(s.file, "utf8"), readFileSync(s.keyFile, "utf8"), s.list()]).toEqual(["fs", "{not json", keys, []]);
  });

  test("a provider that cannot be built is refused (ep_invalid) and nothing is saved (the build ran before no save)", async () => {
    const file = readFileSync(store.file, "utf8");
    const real = store.buildProvider.bind(store);
    (store as any).buildProvider = () => { throw new Error("no"); };
    try {
      expect(await code(store.create({ name: "Broken", baseUrl: `${open.base}/v1`, noKey: true, allowLocal: true, models: ["x"] }))).toBe("ep_invalid");
      expect(await code(store.update("ep-meta", { name: "Renamed" }))).toBe("ep_invalid");
    } finally { (store as any).buildProvider = real; }
    expect(readFileSync(store.file, "utf8")).toBe(file);
    await store.remove("ep-meta");
  });
});

describe("routes (stub server)", () => {
  let srv: Srv;
  beforeAll(async () => { srv = await startServer({ home: join(tmp, "home"), seedProject: true }); }, 30_000);
  afterAll(async () => { await srv?.stop(); });

  test("the server's own port is never an endpoint (Stage 10.5c: src/bind.ts's listen registry, no /proc)", async () => {
    const r = await client(srv.base).post("/api/endpoints", { name: "Self", baseUrl: `${srv.base}/v1`, noKey: true, models: ["m"], allowLocal: true });
    expect([r.status, r.j.code]).toEqual([400, "ep_self_target"]);
  });

  test("add, list, providers row, models, a message answered by the endpoint, remove; the key never answered", async () => {
    const c = client(srv.base);
    expect((await c.post("/api/endpoints/check", { baseUrl: `${fake.base}/v1/` })).j).toEqual({ ok: true, net: "loopback", confirm: true });
    expect((await c.post("/api/endpoints/check", { baseUrl: "http://169.254.169.254/v1" })).j.code).toBe("ep_address_denied");
    expect(fake.seen.filter((s) => s.method === "GET" && s.path === "/v1/")).toEqual([]); // the check sends nothing to the endpoint
    expect((await c.post("/api/endpoints/discover", { baseUrl: `${fake.base}/v1`, apiKey: KEY })).j.code).toBe("ep_confirm_local");
    const d = await c.post("/api/endpoints/discover", { baseUrl: `${fake.base}/v1`, apiKey: KEY, allowLocal: true });
    expect(d.status).toBe(200);
    expect(d.j.models.map((m: any) => m.id)).toEqual(["fake-large", "fake-small"]);
    const a = await c.post("/api/endpoints", { name: "Route fake", baseUrl: `${fake.base}/v1`, apiKey: KEY, models: d.j.models, allowLocal: true });
    expect([a.status, a.j.endpoint?.id, a.j.endpoint?.key]).toEqual([200, "ep-route-fake", "set"]);
    expect((await c.post("/api/endpoints/check", { baseUrl: `${fake.base}/v1`, id: "ep-route-fake" })).j.confirm).toBe(false); // its own saved origin and class
    const list = await c.get("/api/endpoints");
    expect(list.j.endpoints.map((e: any) => [e.id, e.key, e.net])).toEqual([["ep-route-fake", "set", "loopback"]]);
    const row = (await c.get("/api/providers")).j.providers.find((r: any) => r.id === "ep-route-fake");
    expect([row?.kind, row?.configured, row?.modelCount]).toEqual(["endpoint", true, 2]);
    expect((await c.get("/api/models")).j.models.some((m: any) => m.provider === "ep-route-fake" && m.id === "fake-small")).toBe(true);
    const sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    expect((await c.post(`/api/sessions/${sid}/model`, { provider: "ep-route-fake", modelId: "fake-small", thinkingLevel: "off" })).status).toBe(200);
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "routed hello" })).status).toBe(202);
    expect((await waitReply(c, sid, "fake reply: routed hello", 15_000)).text).toBe("fake reply: routed hello");
    // not found, a bad id shape, wrong method
    expect((await c.post("/api/endpoints/ep-nope", { name: "x" })).status).toBe(404);
    expect((await c.get("/api/endpoints/ep-route-fake")).status).toBe(405);
    expect((await c.post("/api/endpoints/delete-me", {})).status).toBe(404);
    // a public address is refused on a test server (PIAYN_ENDPOINT_NET=loopback)
    expect((await c.post("/api/endpoints/discover", { baseUrl: "https://93.184.216.34/v1", noKey: true })).j.code).toBe("ep_address_denied");
    expect((await c.post("/api/endpoints/ep-route-fake/delete", {})).status).toBe(200);
    expect((await c.get("/api/endpoints")).j.endpoints).toEqual([]);
    expect(c.bodies.join("\n")).not.toContain(KEY);
    expect(srv.log()).not.toContain(KEY);
    await waitLog(srv, "endpoint added: ep-route-fake");
  }, 30_000);

  // (Stage 9.6b, D452) pi-ai 1.8.0 counts a gateway's "upstream SSE stream failed" as retryable (pi #12605, utils/retry.js);
  // pi-durable's generation (harness/generation.js) retries what it says, so piayn's runs retry it with no code of piayn's
  // (src/limits.ts classify leaves it to the Harness: not a limit). 1.7.0 ended the run with the error.
  test("a stream that fails upstream_error: upstream SSE stream failed is retried (the second request answers)", async () => {
    const c = client(srv.base);
    const a = await c.post("/api/endpoints", { name: "Retry fake", baseUrl: `${fake.base}/v1`, apiKey: KEY, models: [{ id: "fake-small" }], allowLocal: true });
    expect([a.status, a.j.endpoint?.id]).toEqual([200, "ep-retry-fake"]);
    const sid = String((await c.post("/api/sessions", { projectId: TEST_PROJECT })).j.id);
    expect((await c.post(`/api/sessions/${sid}/model`, { provider: "ep-retry-fake", modelId: "fake-small", thinkingLevel: "off" })).status).toBe(200);
    const n0 = fake.bodies.length;
    fake.failNext("upstream_error: upstream SSE stream failed");
    expect((await c.post(`/api/sessions/${sid}/messages`, { text: "retry hello" })).status).toBe(202);
    expect((await waitReply(c, sid, "fake reply: retry hello", 15_000)).text).toBe("fake reply: retry hello");
    expect(fake.bodies.length - n0).toBe(2);
    expect((await c.post("/api/endpoints/ep-retry-fake/delete", {})).status).toBe(200);
  }, 30_000);
});
