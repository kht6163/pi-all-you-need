// A passing stream drop through CLIProxyAPI is retried (Stage 10.4p, D503; @router-for-me/pi-cliproxyapi-provider 1.5.1
// extensions/retry.ts): CLIProxyAPI relays an upstream connection that broke mid-stream as "… use of closed network
// connection", "stream disconnected before completion: stream closed before response.completed" or "invalid SSE data
// JSON". pi-ai 1.8's isRetryableAssistantError (what pi-durable's generation retry asks, harness/generation.js) reads the
// first and the last as final, so the run ended with the error. src/models.ts buildCliproxyProvider prefixes such an
// error "network error: " (retryable) on CLIProxyAPI's models only; the request sent again is the same bytes.
// The requests go to a fake OpenAI server on 127.0.0.1 (tests/helpers/fake-openai.ts).
//   bun test tests/cliproxy-retry.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { buildCliproxyProvider, retryableStreamError } from "../src/models.ts";
import { cleanEnv, TAG } from "./helpers/env.ts";
import { fakeOpenAI } from "./helpers/fake-openai.ts";

cleanEnv();
const KEY_ENV = "PIAYN_RETRY_TEST_KEY";
process.env[KEY_ENV] = `retry-test-key-${TAG}`;
const fake = fakeOpenAI();
afterAll(() => { fake.stop(); delete process.env[KEY_ENV]; });

const DROPS = [
  "read tcp 10.0.0.2:51234->10.0.0.9:443: use of closed network connection",
  "stream disconnected before completion: stream closed before response.completed",
  "invalid SSE data JSON",
];
const err = (errorMessage: string, provider = "cliproxyapi") => ({ role: "assistant", content: [], api: "openai-completions", provider, model: "m", usage: {}, stopReason: "error", errorMessage, timestamp: 0 }) as any;

describe("CLIProxyAPI's passing stream drops", () => {
  test("each drop is made retryable (pi-ai's own check), the rest is left as it was", () => {
    for (const text of DROPS) {
      const m = retryableStreamError(err(text));
      expect([text, isRetryableAssistantError(m), m.errorMessage]).toEqual([text, true, text.startsWith("stream disconnected") ? text : `network error: ${text}`]);
    }
    // already retryable, not a drop, not an error, no text: the same object
    for (const m of [err("503 Service Unavailable"), err("400 invalid request: closed"), { ...err("x"), stopReason: "stop", errorMessage: "use of closed network connection" }, err("")]) expect(retryableStreamError(m)).toBe(m);
  });

  test("a model request whose stream ends with a drop ends retryable; the request sent again is the same bytes", async () => {
    const reg: any = createModels();
    reg.setProvider(buildCliproxyProvider({ baseUrl: `${fake.base}/v1`, api: "openai-completions", apiKey: `$${KEY_ENV}`, models: [{ id: "gpt-x", reasoning: true }] }) as any);
    const model = reg.getModel("cliproxyapi", "gpt-x");
    const context = { systemPrompt: "You are a test.", messages: [{ role: "user", content: "hi", timestamp: 0 }] };
    const failed: string[] = [];
    for (const text of DROPS) {
      fake.failNext(text);
      const from = fake.bodies.length;
      const s = reg.streamSimple(model, context, {});
      let event: any;
      for await (const e of s) if (e.type === "error") event = e;
      const result = await s.result();
      expect([event?.error?.errorMessage, result.errorMessage]).toEqual([result.errorMessage, result.errorMessage]);
      if (!isRetryableAssistantError(result)) failed.push(`${text} -> ${result.errorMessage}`);
      expect(String(result.errorMessage)).toContain(text);
      // the next request (the generation's retry) answers, with the same body
      const again = await reg.streamSimple(model, context, {}).result();
      expect(again.stopReason).toBe("stop");
      expect(JSON.stringify(fake.bodies[from + 1])).toBe(JSON.stringify(fake.bodies[from]));
    }
    expect(failed).toEqual([]);
  });
});
