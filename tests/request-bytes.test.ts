// What a model receives through piayn's own providers, byte for byte (Stage 6.2a, D344): CLIProxyAPI's openai-completions
// and anthropic-messages models and a saved endpoint, in conversations of one to three requests whose scripted answers
// carry reasoning fields (reasoning_content, reasoning, reasoning_text, reasoning_details, reasoning_opaque), signed and
// redacted thinking, tool calls, images (tests/helpers/request-bytes.ts). Every request body equals what
// tests/fixtures/request-bytes.json pins (written by scripts/request-bytes-fixture.ts with pi-ai 1.6.1, Stage 6.2a). An
// upgrade of pi-ai, chord or pi-durable that changes these bytes fails here with the case named: write the fixture again
// only in a change whose D says what a model now receives. (Stage 6.2b, D344) pi-ai 1.7.0 changes one of the 26: the
// second request of "reasoning_text with reasoning_opaque" replays the answer's reasoning_opaque (+34 B); the rest equal.
// (Stage 9.6b, D452) pi-ai, chord and pi-durable 1.8.0 change none of the 26.
// (Stage 11.0e, D555) pi-ai, chord and pi-durable 1.9.0 change none of the cases (all of them, the later ones below too).
// (Stage 10.4r, D504) one case more, the 26 unchanged: a GPT model (owned by "openai") sent as openai-completions carries
// its conversation's prompt_cache_key (+58 B for a uuidv7), none for a title (cacheRetention "none").
// (Stage 10.4r, D506, D507) four cases more, the 26 unchanged: pure Codex models on openai-responses (the request preceded
// by "POST <path>" and its session headers) - the encrypted reasoning replayed in a tool loop, configuration_update for
// a mid-conversation effort, a chat completions turn sent on as Responses, a Responses turn sent back on chat (off).
//   bun test tests/request-bytes.test.ts
import { afterAll, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cleanEnv, ROOT, TAG } from "./helpers/env.ts";
import { requestBytes } from "./helpers/request-bytes.ts";

cleanEnv();
const KEY_ENV = "PIAYN_REQUEST_BYTES_KEY";
const KEY = `request-bytes-key-${TAG}`;
process.env[KEY_ENV] = KEY;
afterAll(() => { delete process.env[KEY_ENV]; });

test("every case's request bodies are the bytes the fixture pins (CLIProxyAPI openai-completions and anthropic-messages, an endpoint)", async () => {
  const want: Record<string, string[]> = JSON.parse(readFileSync(join(ROOT, "tests/fixtures/request-bytes.json"), "utf8"));
  const got = await requestBytes(KEY_ENV);
  expect(Object.keys(got)).toEqual(Object.keys(want));
  for (const name of Object.keys(want)) expect([name, got[name]]).toEqual([name, want[name]!]);
  // the key goes in a header only
  expect(JSON.stringify(got)).not.toContain(KEY);
}, 30_000);
