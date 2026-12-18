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
// (Stage 12.8a, D660) three cases more, the rest unchanged: a section patch and plan mode in a tool loop sent as
// src/stable-request.ts makes them, on anthropic-messages, openai-completions and openai-responses; each request's prompt
// continues the one before it to its end (the test below).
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

/** A request's prompt in the provider's order (tools, system / instructions, messages / input), cache marks left out and a text message as its one text block. */
function promptOf(body: string): string {
  const b = JSON.parse(body);
  const block = (m: any) => (m && typeof m === "object" && typeof m.content === "string" && m.role !== "system" && m.role !== "developer" ? { ...m, content: [{ type: "text", text: m.content }] } : m);
  const parts = ["tools", "system", "instructions", "messages", "input"].filter((k) => b[k] !== undefined).map((k) => [k, Array.isArray(b[k]) && k !== "tools" ? b[k].map(block) : b[k]]);
  return JSON.stringify(parts, (k, v) => (k === "cache_control" || k === "prompt_cache_key" ? undefined : v));
}
test("(Stage 12.8a, D660) after a section patch and plan mode, each request continues the one before it to its end, on every API", async () => {
  const got = await requestBytes(KEY_ENV);
  const stable = Object.keys(got).filter((n) => n.startsWith("stable head ("));
  expect(stable.map((n) => n.slice(13, n.indexOf(")")))).toEqual(["anthropic-messages", "openai-completions", "openai-responses"]);
  for (const name of stable) {
    const [a, b, c] = got[name]!.map(promptOf);
    for (const [x, y] of [[a!, b!], [b!, c!]]) expect([name, y.startsWith(x.replace(/[\]}]+$/, ""))]).toEqual([name, true]);
    expect([name, c!.includes(`[note] The system prompt's \\"plan_mode\\" part is now:`)]).toEqual([name, true]);
    expect([name, c!.includes("members: a, b")]).toEqual([name, false]);
  }
}, 30_000);
