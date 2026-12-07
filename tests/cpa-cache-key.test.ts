// CLIProxyAPI's GPT requests carry the conversation's own prompt cache key (Stage 10.4r, D504): a model the proxy lists
// as owned by "openai" and sent as openai-completions gets compat.promptCacheKeyMode "enabled" from
// src/models.ts buildCliproxyProvider, so pi-ai puts `prompt_cache_key` = the request's sessionId (pi-durable's
// conversation id, one per conversation, the same after compaction) in the body. Before, pi-ai sent it to api.openai.com
// only, and the proxy derived a key of its own (or, in older proxies, one key for the whole API key). A request with
// cacheRetention "none" (titles, the PiP summary) still has none; Claude, other owners, a hand-written model without an
// owner and a models.json compat of its own are as before. The requests go to a scripted server on 127.0.0.1.
//   bun test tests/cpa-cache-key.test.ts
import { afterAll, expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { buildCliproxyProvider } from "../src/models.ts";
import { cleanEnv, TAG } from "./helpers/env.ts";
import { anthropicStream, openaiStream, scriptedModels } from "./helpers/request-bytes.ts";

cleanEnv();
const KEY_ENV = "PIAYN_CACHE_KEY_TEST_KEY";
process.env[KEY_ENV] = `cache-key-test-key-${TAG}`;
const srv = scriptedModels();
afterAll(() => { srv.stop(); delete process.env[KEY_ENV]; });

const reg: any = createModels();
reg.setProvider(buildCliproxyProvider({
  baseUrl: `${srv.base}/v1`, api: "openai-completions", apiKey: `$${KEY_ENV}`, models: [
    { id: "gpt-5.5", ownedBy: "openai", reasoning: true },
    { id: "gpt-own", ownedBy: "openai", compat: { promptCacheKeyMode: "disabled" } },
    { id: "gemini-3", ownedBy: "google" },
    { id: "hand-gpt" },
    { id: "claude-x", ownedBy: "anthropic", api: "anthropic-messages", baseUrl: srv.base },
  ],
}) as any);

/** The body of one request to `id` with `options`. */
async function body(id: string, options: Record<string, unknown>) {
  const model = reg.getModel("cliproxyapi", id);
  srv.queue.push(model.api === "anthropic-messages" ? anthropicStream([{ text: "ok" }]) : openaiStream([{ role: "assistant", content: "ok" }]));
  const from = srv.bodies.length;
  const s = reg.streamSimple(model, { systemPrompt: "You are a test.", messages: [{ role: "user", content: "hi", timestamp: 0 }] }, options);
  for await (const _ of s) { /* drain */ }
  const r = await s.result();
  if (r.stopReason === "error") throw new Error(r.errorMessage);
  return JSON.parse(srv.bodies[from]!.body);
}

test("a GPT completions request carries its conversation's key; none without a session or with cacheRetention none", async () => {
  const sid = "019af000-0000-7000-8000-00000000c0de";
  const b = await body("gpt-5.5", { sessionId: sid, reasoning: "high" });
  expect(b.prompt_cache_key).toBe(sid);
  // two conversations, two keys (not one shared key)
  expect((await body("gpt-5.5", { sessionId: "other-conversation" })).prompt_cache_key).toBe("other-conversation");
  // titles and the PiP summary ask with cacheRetention "none": no key
  expect("prompt_cache_key" in (await body("gpt-5.5", { sessionId: sid, cacheRetention: "none" }))).toBe(false);
  expect("prompt_cache_key" in (await body("gpt-5.5", {}))).toBe(false);
});

test("other owners, a model without an owner, a compat of its own and Claude are as before", async () => {
  const sid = "s-same";
  for (const id of ["gemini-3", "hand-gpt", "gpt-own", "claude-x"]) expect([id, "prompt_cache_key" in (await body(id, { sessionId: sid }))]).toEqual([id, false]);
});

test("the model the registry hands out keeps the compat (and the owner field stays off the model)", () => {
  const m = reg.getModel("cliproxyapi", "gpt-5.5");
  expect([m.compat?.promptCacheKeyMode, m.compat?.supportsDeveloperRole, "ownedBy" in m]).toEqual(["enabled", true, false]);
  expect(reg.getModel("cliproxyapi", "gemini-3").compat?.promptCacheKeyMode).toBeUndefined();
  expect(reg.getModel("cliproxyapi", "gpt-own").compat?.promptCacheKeyMode).toBe("disabled");
});
