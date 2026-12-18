// The request bodies piayn's own providers send (Stage 6.2a, D344): CLIProxyAPI's openai-completions and anthropic-messages
// models (src/models.ts buildCliproxyProvider) and an endpoint saved under Settings > Providers (src/endpoints.ts
// buildProvider), each request read as the bytes a scripted model server on 127.0.0.1 receives. A case is a conversation
// of one to three requests: each request's answer is scripted (an OpenAI chat.completion.chunk stream or an Anthropic
// message stream with reasoning fields, signed thinking, tool calls), and the next request carries what pi-ai made of it
// (its replay of thinking, signatures, tool calls and their results). tests/fixtures/request-bytes.json pins the bodies
// (tests/request-bytes.test.ts); scripts/request-bytes-fixture.ts writes it again. An upgrade of pi-ai that changes
// what a model receives through these paths fails there, with the case named.
import { createModels } from "@earendil-works/pi-ai/models";
import { EndpointStore, type Endpoint } from "../../src/endpoints.ts";
import { buildCliproxyProvider } from "../../src/models.ts";
import { stableRequest } from "../../src/stable-request.ts";

/** Request headers a case may pin: the session ones pi-ai adds (Responses: session-id, x-client-request-id). */
const SESSION_HEADERS = /^(session-id|session_id|x-session-id|x-client-request-id|x-session-affinity)$/i;
/**
 * A scripted model server: each POST is answered by the next queued body (an SSE text); every request's raw body is kept,
 * with its session headers (sorted "name: value" lines).
 */
export function scriptedModels() {
  const bodies: { path: string; body: string; headers: string[] }[] = [];
  const queue: string[] = [];
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    async fetch(req) {
      const path = new URL(req.url).pathname;
      if (req.method !== "POST") return Response.json({ error: { message: "not found" } }, { status: 404 });
      const headers = [...req.headers].filter(([k]) => SESSION_HEADERS.test(k)).map(([k, v]) => `${k.toLowerCase()}: ${v}`).sort();
      bodies.push({ path, body: await req.text(), headers });
      const sse = queue.shift();
      if (sse === undefined) return Response.json({ error: { message: "no scripted answer" } }, { status: 500 });
      return new Response(sse, { headers: { "content-type": "text/event-stream" } });
    },
  });
  return { base: `http://127.0.0.1:${server.port}`, bodies, queue, stop: () => server.stop(true) };
}
type Scripted = ReturnType<typeof scriptedModels>;

/** An OpenAI chat.completion.chunk stream of `deltas` (the last one's finish reason `finish`), then usage and [DONE]. */
export function openaiStream(deltas: Record<string, unknown>[], finish = "stop"): string {
  const chunk = (delta: unknown, finish_reason: string | null) =>
    `data: ${JSON.stringify({ id: "chatcmpl-1", object: "chat.completion.chunk", created: 1, model: "m", choices: [{ index: 0, delta, finish_reason }] })}\n\n`;
  return deltas.map((d) => chunk(d, null)).join("") + chunk({}, finish)
    + `data: ${JSON.stringify({ id: "chatcmpl-1", object: "chat.completion.chunk", created: 1, model: "m", choices: [], usage: { prompt_tokens: 11, completion_tokens: 7, total_tokens: 18 } })}\n\n`
    + "data: [DONE]\n\n";
}

/**
 * (Stage 10.4r, D507) An OpenAI Responses event stream of `items` (a reasoning item with its summary and encrypted content,
 * an output message, a function call), then response.completed with usage.
 */
export function responsesStream(items: ({ reasoning: string; enc: string } | { text: string } | { call: { id: string; name: string; args: string } })[]): string {
  const ev = (type: string, d: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`;
  let out = ev("response.created", { response: { id: "resp_1", status: "in_progress" } });
  const done: unknown[] = [];
  items.forEach((it, i) => {
    let item: Record<string, unknown>;
    if ("reasoning" in it) {
      item = { type: "reasoning", id: `rs_${i}`, summary: [{ type: "summary_text", text: it.reasoning }], encrypted_content: it.enc };
      out += ev("response.output_item.added", { output_index: i, item: { type: "reasoning", id: `rs_${i}`, summary: [] } });
      out += ev("response.reasoning_summary_text.delta", { output_index: i, delta: it.reasoning });
    } else if ("text" in it) {
      item = { type: "message", id: `msg_${i}`, role: "assistant", status: "completed", content: [{ type: "output_text", text: it.text, annotations: [] }] };
      out += ev("response.output_item.added", { output_index: i, item: { ...item, content: [] } });
      out += ev("response.output_text.delta", { output_index: i, delta: it.text });
    } else {
      item = { type: "function_call", id: `fc_${i}`, call_id: it.call.id, name: it.call.name, arguments: it.call.args, status: "completed" };
      out += ev("response.output_item.added", { output_index: i, item: { ...item, arguments: "" } });
      out += ev("response.function_call_arguments.delta", { output_index: i, delta: it.call.args });
    }
    out += ev("response.output_item.done", { output_index: i, item });
    done.push(item);
  });
  return out + ev("response.completed", { response: { id: "resp_1", status: "completed", output: done, usage: { input_tokens: 11, input_tokens_details: { cached_tokens: 0 }, output_tokens: 7, output_tokens_details: { reasoning_tokens: 3 }, total_tokens: 18 } } });
}

/** One OpenAI tool call delta. */
const callDelta = (id: string, name: string, args: string) => ({ tool_calls: [{ index: 0, id, type: "function", function: { name, arguments: args } }] });

/** An Anthropic message stream of `blocks` (thinking with its signature, redacted thinking, text, tool use). */
export function anthropicStream(blocks: ({ thinking: string; signature: string } | { redacted: string } | { text: string } | { tool: { id: string; name: string; input: unknown } })[], stop = "end_turn"): string {
  const ev = (type: string, data: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`;
  let out = ev("message_start", { message: { id: "msg_1", type: "message", role: "assistant", model: "m", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 11, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } } });
  blocks.forEach((b, index) => {
    if ("thinking" in b) {
      out += ev("content_block_start", { index, content_block: { type: "thinking", thinking: "", signature: "" } });
      out += ev("content_block_delta", { index, delta: { type: "thinking_delta", thinking: b.thinking } });
      out += ev("content_block_delta", { index, delta: { type: "signature_delta", signature: b.signature } });
    } else if ("redacted" in b) {
      out += ev("content_block_start", { index, content_block: { type: "redacted_thinking", data: b.redacted } });
    } else if ("text" in b) {
      out += ev("content_block_start", { index, content_block: { type: "text", text: "" } });
      out += ev("content_block_delta", { index, delta: { type: "text_delta", text: b.text } });
    } else {
      out += ev("content_block_start", { index, content_block: { type: "tool_use", id: b.tool.id, name: b.tool.name, input: {} } });
      out += ev("content_block_delta", { index, delta: { type: "input_json_delta", partial_json: JSON.stringify(b.tool.input) } });
    }
    out += ev("content_block_stop", { index });
  });
  out += ev("message_delta", { delta: { stop_reason: stop, stop_sequence: null }, usage: { output_tokens: 7 } });
  return out + ev("message_stop", {});
}

const T = 1_760_000_000_000;
const PNG = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const READ_TOOL = { name: "read", description: "Read a file.", parameters: { type: "object", properties: { path: { type: "string", description: "The file." } }, required: ["path"], additionalProperties: false } };
const NOTE_TOOL = { name: "note", description: "Keep a note.", parameters: { type: "object", properties: { text: { type: "string" } }, required: ["text"] } };
/** The leading system message, as pi-durable gives it: the base prompt, named sections and the tools. */
const system = (sections: Record<string, string> = { preamble: "<preamble>Work carefully.</preamble>", cwd: "<cwd>/work</cwd>" }) =>
  ({ role: "system", content: "You are a test agent.", sections, toolsAdded: [READ_TOOL, NOTE_TOOL], timestamp: T });
const user = (content: unknown, at = 1) => ({ role: "user", content, timestamp: T + at });
const result = (toolCallId: string, toolName: string, content: unknown[], at = 3) => ({ role: "toolResult", toolCallId, toolName, content, isError: false, timestamp: T + at });

type Turn = { messages: any[]; options?: Record<string, unknown>; answer: string };

/**
 * Runs `turns` against `model`: each turn's request goes out with the messages so far (the earlier assistant answers in
 * place), its scripted answer comes back; returns each request's raw body. The model is read from the registry for each
 * turn (a turn may swap the provider first, as Settings > Providers' switch does). `headers`: each body is preceded by
 * "POST <path>" and the request's session headers, one per line, and an empty line.
 */
async function converse(reg: any, srv: Scripted, provider: string, modelId: string, turns: ((answers: any[]) => Turn)[], headers = false) {
  const answers: any[] = [];
  const bodies: string[] = [];
  for (const turn of turns) {
    const t = turn(answers);
    const model = reg.getModel(provider, modelId);
    if (!model) throw new Error(`no model ${provider}/${modelId}`);
    srv.queue.push(t.answer);
    const from = srv.bodies.length;
    const s = reg.streamSimple(model, { messages: t.messages }, t.options ?? {});
    for await (const _ of s) { /* drain */ }
    const msg = await s.result();
    if (msg.stopReason === "error" || msg.stopReason === "aborted") throw new Error(`${provider}/${modelId}: ${msg.errorMessage}`);
    answers.push(msg);
    if (srv.bodies.length !== from + 1) throw new Error(`${provider}/${modelId}: ${srv.bodies.length - from} requests for one turn`);
    const got = srv.bodies[from]!;
    bodies.push(headers ? [`POST ${got.path}`, ...got.headers, "", got.body].join("\n") : got.body);
  }
  return bodies;
}

/** The cases: name -> the raw request bodies, in order. */
export async function requestBytes(keyEnv: string): Promise<Record<string, string[]>> {
  const srv = scriptedModels();
  try {
    const reg: any = createModels();
    // (Stage 10.4r, D506) the pure Codex model's api, as Settings > Providers' "Send GPT through Responses" sets it
    let codexApi = "openai-responses";
    const cliproxy = () => reg.setProvider(buildCliproxyProvider({
      baseUrl: `${srv.base}/v1`, api: "openai-completions", apiKey: `$${keyEnv}`, models: [
        { id: "gpt-thinker", reasoning: true, contextWindow: 200000, maxTokens: 32000 },
        { id: "gpt-plain", input: ["text", "image"] },
        { id: "claude-thinker", api: "anthropic-messages", baseUrl: srv.base, reasoning: true, input: ["text", "image"], contextWindow: 200000, maxTokens: 64000 },
        // (Stage 10.4r, D504) a GPT model the proxy lists as owned by "openai": its conversation's prompt_cache_key
        { id: "gpt-5.5", ownedBy: "openai", reasoning: true, contextWindow: 400000, maxTokens: 128000 },
        // (Stage 10.4r, D506) pure Codex models (src/provider.ts mapCatalog marks them `codex`): Responses, or chat when off
        { id: "gpt-codex", ownedBy: "openai", codex: true, api: codexApi, reasoning: true, contextWindow: 400000, maxTokens: 128000, thinkingLevelMap: { off: null, minimal: null } },
        { id: "gpt-6-codex", ownedBy: "openai", codex: true, api: "openai-responses", reasoning: true, contextWindow: 400000, maxTokens: 128000, thinkingLevelMap: { off: null, minimal: null }, compat: { supportsMidConvoEffort: true } },
      ],
    }) as any);
    cliproxy();
    const codexOn = (api: string) => { codexApi = api; cliproxy(); };
    const store = new EndpointStore({ dataDir: "/nonexistent-request-bytes", log: () => {}, deps: { env: {}, self: () => ({ ports: new Set<number>(), hosts: new Set<string>() }) } });
    const ep: Endpoint = {
      id: "ep-bytes", name: "Bytes", baseUrl: `${srv.base}/v1`, net: "loopback", noKey: true, createdAt: T, updatedAt: T,
      models: [
        { id: "ep-thinker", thinking: [{ level: "off", value: "" }, { level: "low", value: "low" }, { level: "high", value: "high" }] },
        { id: "ep-plain", images: true, maxTokens: 4096 },
      ] as any,
    };
    reg.setProvider(store.buildProvider(ep));

    const out: Record<string, string[]> = {};
    const run = async (name: string, provider: string, modelId: string, turns: ((answers: any[]) => Turn)[], headers = false) => {
      out[name] = await converse(reg, srv, provider, modelId, turns, headers);
    };
    const C = "cliproxyapi";
    const o = (reasoning: string | undefined, sessionId: string, extra: Record<string, unknown> = {}) => ({ ...(reasoning ? { reasoning } : {}), sessionId, ...extra });

    // CLIProxyAPI, openai-completions: reasoning_content, a tool call, its result; a later system message changes a section
    {
      const m0 = [system(), user("Read a.txt.")];
      await run("cliproxy openai: reasoning_content, a tool call and its result", C, "gpt-thinker", [
        () => ({ messages: m0, options: o("high", "s-oa-1"), answer: openaiStream([{ role: "assistant", reasoning_content: "I should read it." }, { reasoning_content: " First." }, callDelta("call_1", "read", '{"path":"a.txt"}')], "tool_calls") }),
        (a) => ({ messages: [...m0, a[0], result("call_1", "read", [{ type: "text", text: "hello" }])], options: o("high", "s-oa-1"), answer: openaiStream([{ role: "assistant", content: "It says hello." }]) }),
        (a) => ({ messages: [...m0, a[0], result("call_1", "read", [{ type: "text", text: "hello" }]), a[1], { role: "system", content: "", sections: { cwd: "<cwd>/work/sub</cwd>" }, toolsRemoved: [{ name: "note" }], timestamp: T + 5 }, user("And now?", 6)], options: o("low", "s-oa-1"), answer: openaiStream([{ role: "assistant", content: "Done." }]) }),
      ]);
    }
    // the plain `reasoning` field and `reasoning_text`
    for (const field of ["reasoning", "reasoning_text"]) {
      const m0 = [system(), user(`Think (${field}).`)];
      await run(`cliproxy openai: the ${field} field, then a follow-up`, C, "gpt-thinker", [
        () => ({ messages: m0, options: o("medium", `s-oa-${field}`), answer: openaiStream([{ role: "assistant", [field]: "Thinking it over." }, { content: "Here." }]) }),
        (a) => ({ messages: [...m0, a[0], user("More.", 4)], options: o("medium", `s-oa-${field}`), answer: openaiStream([{ role: "assistant", content: "More." }]) }),
      ]);
    }
    // reasoning_details (OpenRouter's form): text and encrypted entries, with a tool call
    {
      const m0 = [system(), user("Use a tool.")];
      await run("cliproxy openai: reasoning_details with a tool call", C, "gpt-thinker", [
        () => ({ messages: m0, options: o("high", "s-oa-details"), answer: openaiStream([
          { role: "assistant", reasoning_details: [{ type: "reasoning.text", text: "Plan: ", index: 0 }] },
          { reasoning_details: [{ type: "reasoning.text", text: "read.", index: 0, signature: "sig-1" }] },
          { reasoning_details: [{ type: "reasoning.encrypted", id: "rs_1", data: "ZW5jcnlwdGVk", index: 1 }] },
          callDelta("call_2", "read", '{"path":"b.txt"}'),
        ], "tool_calls") }),
        (a) => ({ messages: [...m0, a[0], result("call_2", "read", [{ type: "text", text: "bee" }])], options: o("high", "s-oa-details"), answer: openaiStream([{ role: "assistant", content: "bee" }]) }),
      ]);
    }
    // reasoning_text with reasoning_opaque (GitHub Copilot's chat completions form; CLIProxyAPI proxies Copilot from v8.1.0)
    {
      const m0 = [system(), user("Opaque.")];
      await run("cliproxy openai: reasoning_text with reasoning_opaque", C, "gpt-thinker", [
        () => ({ messages: m0, options: o("high", "s-oa-opaque"), answer: openaiStream([{ role: "assistant", reasoning_text: "Hidden plan." }, { reasoning_opaque: "b3BhcXVlLTE=" }, { content: "Visible." }]) }),
        (a) => ({ messages: [...m0, a[0], user("Again.", 4)], options: o("high", "s-oa-opaque"), answer: openaiStream([{ role: "assistant", content: "Again." }]) }),
      ]);
    }
    // the levels a reasoning model is asked at (none, minimal, xhigh), one request each
    for (const level of [undefined, "minimal", "xhigh"]) {
      await run(`cliproxy openai: level ${level ?? "none"}`, C, "gpt-thinker", [
        () => ({ messages: [system(), user("Level.")], options: o(level, `s-oa-level-${level}`), answer: openaiStream([{ role: "assistant", content: "ok" }]) }),
      ]);
    }
    // a plain model: an image in the message and in a tool's result, no session (no cache key)
    {
      const m0 = [system(), user([{ type: "text", text: "Look." }, { type: "image", data: PNG, mimeType: "image/png" }])];
      await run("cliproxy openai plain: images in a message and a tool result", C, "gpt-plain", [
        () => ({ messages: m0, answer: openaiStream([{ role: "assistant", content: "" }, callDelta("call_3", "read", '{"path":"p.png"}')], "tool_calls") }),
        (a) => ({ messages: [...m0, a[0], result("call_3", "read", [{ type: "text", text: "an image" }, { type: "image", data: PNG, mimeType: "image/png" }])], answer: openaiStream([{ role: "assistant", content: "A dot." }]) }),
      ]);
    }

    // CLIProxyAPI, anthropic-messages: signed and redacted thinking, a tool call, its result
    {
      const m0 = [system(), user("Read c.txt.")];
      await run("cliproxy anthropic: signed thinking, a tool call and its result", C, "claude-thinker", [
        () => ({ messages: m0, options: o("high", "s-an-1"), answer: anthropicStream([{ thinking: "I will read c.txt.", signature: "c2lnbmF0dXJlLTE=" }, { redacted: "cmVkYWN0ZWQ=" }, { text: "Reading." }, { tool: { id: "toolu_1", name: "read", input: { path: "c.txt" } } }], "tool_use") }),
        (a) => ({ messages: [...m0, a[0], result("toolu_1", "read", [{ type: "text", text: "sea" }])], options: o("high", "s-an-1"), answer: anthropicStream([{ thinking: "Got it.", signature: "c2lnbmF0dXJlLTI=" }, { text: "It says sea." }]) }),
        (a) => ({ messages: [...m0, a[0], result("toolu_1", "read", [{ type: "text", text: "sea" }]), a[1], user("Thanks.", 6)], options: o("high", "s-an-1"), answer: anthropicStream([{ text: "Welcome." }]) }),
      ]);
    }
    // no thinking, a long cache, an image; then a cache of none
    {
      const m0 = [system(), user([{ type: "text", text: "Picture." }, { type: "image", data: PNG, mimeType: "image/png" }])];
      await run("cliproxy anthropic: no thinking, long and no cache, an image", C, "claude-thinker", [
        () => ({ messages: m0, options: o(undefined, "s-an-2", { cacheRetention: "long" }), answer: anthropicStream([{ text: "A dot." }]) }),
        (a) => ({ messages: [...m0, a[0], user("Bye.", 4)], options: o("low", "s-an-2", { cacheRetention: "none" }), answer: anthropicStream([{ text: "Bye." }]) }),
      ]);
    }

    // an endpoint: the owner's thinking levels (off sends nothing, low and high their values), reasoning_content replayed
    {
      const m0 = [system(), user("Endpoint.")];
      await run("endpoint: the owner's levels and reasoning_content", "ep-bytes", "ep-thinker", [
        () => ({ messages: m0, options: o("off", "s-ep-1"), answer: openaiStream([{ role: "assistant", content: "off" }]) }),
        (a) => ({ messages: [...m0, a[0], user("Low.", 4)], options: o("low", "s-ep-1"), answer: openaiStream([{ role: "assistant", reasoning_content: "low thoughts" }, { content: "low" }]) }),
        (a) => ({ messages: [...m0, a[0], user("Low.", 4), a[1], user("High.", 6)], options: o("high", "s-ep-1"), answer: openaiStream([{ role: "assistant", content: "high" }]) }),
      ]);
    }
    {
      const m0 = [system(), user([{ type: "text", text: "See." }, { type: "image", data: PNG, mimeType: "image/png" }])];
      await run("endpoint plain: an image, a tool call and its result", "ep-bytes", "ep-plain", [
        () => ({ messages: m0, options: o(undefined, "s-ep-2"), answer: openaiStream([{ role: "assistant", content: "" }, callDelta("call_4", "note", '{"text":"n"}')], "tool_calls") }),
        (a) => ({ messages: [...m0, a[0], result("call_4", "note", [{ type: "text", text: "kept" }])], options: o(undefined, "s-ep-2"), answer: openaiStream([{ role: "assistant", content: "Kept." }]) }),
      ]);
    }

    // (Stage 10.4r, D504) a GPT model sent as openai-completions: the conversation's prompt_cache_key; none for a title
    {
      const m0 = [system(), user("Read a.txt.")];
      await run("cliproxy openai gpt: the conversation's prompt cache key, none for a title", C, "gpt-5.5", [
        () => ({ messages: m0, options: o("high", "019af000-0000-7000-8000-0000000c4c4e"), answer: openaiStream([{ role: "assistant", reasoning_content: "I should read it." }, callDelta("call_5", "read", '{"path":"a.txt"}')], "tool_calls") }),
        (a) => ({ messages: [...m0, a[0], result("call_5", "read", [{ type: "text", text: "hello" }])], options: o("high", "019af000-0000-7000-8000-0000000c4c4e"), answer: openaiStream([{ role: "assistant", content: "It says hello." }]) }),
        () => ({ messages: [user("Title for: Read a.txt.")], options: o(undefined, "019af000-0000-7000-8000-0000000c4c4e", { cacheRetention: "none" }), answer: openaiStream([{ role: "assistant", content: "Reading a file" }]) }),
      ]);
    }

    // (Stage 10.4r, D506, D507) pure Codex models on openai-responses (<base>/v1/responses), with the session headers.
    // A Responses tool call's id is "<call_id>|<item id>" (pi-ai): the result answers that id.
    const callOf = (answer: any) => answer.content.find((p: any) => p.type === "toolCall").id;
    // a tool loop: the answer's reasoning item (summary and encrypted content) goes back as it came, the call as function_call
    {
      const m0 = [system(), user("Read a.txt.")];
      await run("cliproxy responses: encrypted reasoning replayed in a tool loop", C, "gpt-codex", [
        () => ({ messages: m0, options: o("high", "s-rs-1"), answer: responsesStream([{ reasoning: "I should read it.", enc: "gAAAA-ENCRYPTED-1" }, { call: { id: "call_r1", name: "read", args: '{"path":"a.txt"}' } }]) }),
        (a) => ({ messages: [...m0, a[0], result(callOf(a[0]), "read", [{ type: "text", text: "hello" }])], options: o("high", "s-rs-1"), answer: responsesStream([{ reasoning: "Done.", enc: "gAAAA-ENCRYPTED-2" }, { text: "It says hello." }]) }),
        (a) => ({ messages: [...m0, a[0], result(callOf(a[0]), "read", [{ type: "text", text: "hello" }]), a[1], user("Title?", 6)], options: o(undefined, "s-rs-1", { cacheRetention: "none" }), answer: responsesStream([{ text: "Reading" }]) }),
      ], true);
    }
    // a model whose effort changes mid-conversation (supports_reasoning_effort_updates): configuration_update items
    {
      const m0 = [system(), user("First.")];
      await run("cliproxy responses: mid-conversation effort (configuration_update)", C, "gpt-6-codex", [
        () => ({ messages: m0, options: o("high", "s-rs-2"), answer: responsesStream([{ text: "First." }]) }),
        (a) => ({ messages: [...m0, a[0], user("Quick one.", 4)], options: o("low", "s-rs-2"), answer: responsesStream([{ text: "Second." }]) }),
      ], true);
    }
    // a turn answered on chat completions (before the switch, or with it off), sent on as Responses: its thinking left out
    {
      const m0 = [system(), user("Read b.txt.")];
      await run("cliproxy responses: a chat completions turn sent on as Responses", C, "gpt-codex", [
        () => { codexOn("openai-completions"); return { messages: m0, options: o("high", "s-rs-3"), answer: openaiStream([{ role: "assistant", reasoning_content: "I should read it." }, callDelta("call_r3", "read", '{"path":"b.txt"}')], "tool_calls") }; },
        (a) => { codexOn("openai-responses"); return { messages: [...m0, a[0], result("call_r3", "read", [{ type: "text", text: "bee" }])], options: o("high", "s-rs-3"), answer: responsesStream([{ text: "It says bee." }]) }; },
      ], true);
    }
    // the switch turned off: a Responses answer sent back on chat completions (its reasoning item left out, text plain)
    {
      const m0 = [system(), user("Read c.txt.")];
      await run("cliproxy responses: a Responses turn sent back on chat completions (the switch off)", C, "gpt-codex", [
        () => ({ messages: m0, options: o("high", "s-rs-4"), answer: responsesStream([{ reasoning: "Read it.", enc: "gAAAA-ENCRYPTED-4" }, { call: { id: "call_r4", name: "read", args: '{"path":"c.txt"}' } }]) }),
        (a) => ({ messages: [...m0, a[0], result(callOf(a[0]), "read", [{ type: "text", text: "sea" }])], options: o("high", "s-rs-4"), answer: responsesStream([{ text: "It says sea." }]) }),
        (a) => { codexOn("openai-completions"); return { messages: [...m0, a[0], result(callOf(a[0]), "read", [{ type: "text", text: "sea" }]), a[1], user("Thanks.", 6)], options: o("high", "s-rs-4"), answer: openaiStream([{ role: "assistant", content: "Welcome." }]) }; },
      ], true);
      codexOn("openai-responses");
    }
    // (Stage 12.8a, D660; src/stable-request.ts) a section patch at a turn's start, then plan mode turned on in a tool
    // loop, sent as stableRequest makes them: the head unchanged, plan mode a [note] in its place. Each request continues
    // the one before it to its end (tests/request-bytes.test.ts STABLE_CASES), on each API.
    for (const [api, modelId, answerOf] of [
      ["anthropic-messages", "claude-thinker", (t: string, call?: [string, string]) => anthropicStream([{ text: t }, ...(call ? [{ tool: { id: call[0], name: "read", input: { path: call[1] } } }] : [])], call ? "tool_use" : "end_turn")],
      ["openai-completions", "gpt-thinker", (t: string, call?: [string, string]) => openaiStream([{ role: "assistant", content: t }, ...(call ? [callDelta(call[0], "read", JSON.stringify({ path: call[1] }))] : [])], call ? "tool_calls" : "stop")],
      ["openai-responses", "gpt-codex", (t: string, call?: [string, string]) => responsesStream([{ text: t }, ...(call ? [{ call: { id: call[0], name: "read", args: JSON.stringify({ path: call[1] }) } }] : [])])],
    ] as const) {
      const m0 = [system({ preamble: "<preamble>Work carefully.</preamble>", team: "<team>\nmembers: a\n</team>", cwd: "<cwd>/work</cwd>" }), user("Hello.")];
      const team = { role: "system", content: "", sections: { team: "<team>\nmembers: a, b\n</team>" }, toolsRemoved: [{ name: "note" }], timestamp: T + 4 };
      const plan = { role: "system", content: "", sections: { plan_mode: "<plan_mode>\nPlan only.\n</plan_mode>" }, timestamp: T + 7 };
      const send = (msgs: any[]) => stableRequest(msgs) ?? msgs;
      const id = (a: any) => a.content.find((p: any) => p.type === "toolCall").id;
      await run(`stable head (${api}): a section patch, then plan mode in a tool loop`, C, modelId, [
        () => ({ messages: send(m0), options: o(undefined, `s-st-${api}`), answer: answerOf("Hi.") }),
        (a) => ({ messages: send([...m0, a[0], user("Read d.txt.", 3), team]), options: o(undefined, `s-st-${api}`), answer: answerOf("Reading.", ["call_s1", "d.txt"]) }),
        (a) => ({ messages: send([...m0, a[0], user("Read d.txt.", 3), team, a[1], result(id(a[1]), "read", [{ type: "text", text: "dee" }], 6), plan]), options: o(undefined, `s-st-${api}`), answer: answerOf("It says dee.") }),
      ]);
    }
    return out;
  } finally {
    srv.stop();
  }
}
