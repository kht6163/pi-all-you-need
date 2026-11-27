// The system prompt's role on the wire for CLIProxyAPI's models (Stage 5.8b, D312; src/models.ts buildCliproxyProvider):
// pi-ai 1.6 sends a reasoning openai-completions model's system prompt as "developer" only to api.openai.com (1.5 did to
// every host it did not know as non-standard, CLIProxyAPI among them); piayn keeps "developer" for CLIProxyAPI's models,
// as the proxy took it. A model that is not a reasoning one gets "system" (as in 1.5); models.json's own
// compat.supportsDeveloperRole wins; an anthropic-messages model sends its system prompt as Anthropic's `system`.
// The requests go to a fake OpenAI server on 127.0.0.1 (tests/helpers/fake-openai.ts).
//   bun test tests/cliproxy-roles.test.ts
import { afterAll, describe, expect, test } from "bun:test";
import { createModels } from "@earendil-works/pi-ai/models";
import { buildCliproxyProvider } from "../src/models.ts";
import { cleanEnv, TAG } from "./helpers/env.ts";
import { fakeOpenAI } from "./helpers/fake-openai.ts";

cleanEnv();
const KEY_ENV = "PIAYN_ROLE_TEST_KEY";
process.env[KEY_ENV] = `role-test-key-${TAG}`;
const fake = fakeOpenAI();
afterAll(() => { fake.stop(); delete process.env[KEY_ENV]; });

describe("CLIProxyAPI's openai-completions models", () => {
  test("a reasoning model's system prompt goes as \"developer\"; a plain one's as \"system\"; models.json's compat wins", async () => {
    const reg: any = createModels();
    reg.setProvider(buildCliproxyProvider({ baseUrl: `${fake.base}/v1`, api: "openai-completions", apiKey: `$${KEY_ENV}`, models: [
      { id: "thinker", reasoning: true },
      { id: "plain" },
      { id: "own-system", reasoning: true, compat: { supportsDeveloperRole: false } },
      { id: "own-other", reasoning: true, compat: { supportsStore: false } },
    ] }) as any);
    const roles: Record<string, string> = {};
    for (const id of ["thinker", "plain", "own-system", "own-other"]) {
      const from = fake.bodies.length;
      const s = reg.streamSimple(reg.getModel("cliproxyapi", id), { systemPrompt: "You are a test.", messages: [{ role: "user", content: "hi", timestamp: 0 }] }, {});
      for await (const _ of s) { /* drain */ }
      const body = fake.bodies[from];
      roles[id] = body?.messages?.[0]?.role;
      expect(body?.messages?.[0]?.content).toBe("You are a test.");
    }
    expect(roles).toEqual({ thinker: "developer", plain: "system", "own-system": "system", "own-other": "developer" });
    // what models.json said is kept beside it
    expect(reg.getModel("cliproxyapi", "own-other").compat).toEqual({ supportsStore: false, supportsDeveloperRole: true });
    expect(reg.getModel("cliproxyapi", "own-system").compat).toEqual({ supportsDeveloperRole: false });
  });

  test("an anthropic-messages model gets no openai compat", () => {
    const reg: any = createModels();
    reg.setProvider(buildCliproxyProvider({ baseUrl: `${fake.base}/v1`, api: "openai-completions", apiKey: `$${KEY_ENV}`, models: [{ id: "claude-x", api: "anthropic-messages", baseUrl: fake.base, reasoning: true }] }) as any);
    expect(reg.getModel("cliproxyapi", "claude-x")).toMatchObject({ api: "anthropic-messages", reasoning: true });
    expect(reg.getModel("cliproxyapi", "claude-x").compat).toBeUndefined();
  });
});
