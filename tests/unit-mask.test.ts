// related: whole-tree src/
// Masking: pattern look-alikes survive the execution path byte-for-byte, execution vs display levels, model stream
// masking (maskingModels, maskMessage, resolveHeaders), signed thinking.
// Run: bun test tests/unit-mask.test.ts (split out of unit.test.ts in Stage 3.0b; every unit-*.test.ts file
// builds its own temp root, ports and project runner).
import { describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { BACKGROUND_CONTEXT as ctx } from "@earendil-works/chord/context";
import { forcedCut, maskAll, maskDeep, maskExec, maskExecDeep, maskHead, registerSecret } from "../src/mask.ts";
import { maskMessage, maskingModels, needsThinkingOff, resolveHeaders } from "../src/models.ts";
import { createConfinedEnv } from "../src/confined-env.ts";
import { cleanEnv, ROOT, tmpHome } from "./helpers/env.ts";
import { testRunner } from "./helpers/runner.ts";
import { tokenScanWorst } from "./helpers/timing-cases.ts";

// Environment independence (tests/helpers/env.ts cleanEnv): only PIAYN_TEST_PORT is taken from the caller; ambient provider credentials are removed.
cleanEnv();

const tmp = tmpHome("piayn-qa-");
// A project exactly like the server's (tests/helpers/runner.ts testRunner): the default project (workspace) inside a fake
// PIAYN_HOME under tmp. Only the project folder is bound; nothing inside it is hidden (no path masks).
const { home, ws, sh, fsPool, shell } = await testRunner(tmp);

const FIXTURE = readFileSync(join(ROOT, "tests", "fixtures", "pattern-lookalikes.txt"), "utf8");
const JWT_SAMPLE = FIXTURE.split("\n").find((l) => l.startsWith("eyJ"))!;

describe("pattern look-alikes survive the execution path byte-for-byte (sk- classes, JWT, PEM fixture, AKIA, ghp_)", () => {
  const lines = FIXTURE.split("\n").filter(Boolean);
  test("maskExec / maskExecDeep leave every fixture line unchanged; display hides the key-shaped ones", () => {
    expect(maskExec(FIXTURE)).toBe(FIXTURE);
    for (const l of lines) expect(maskExec(l)).toBe(l);
    const result = { content: [{ type: "text", text: FIXTURE }], details: { diff: FIXTURE } };
    expect(maskExecDeep(result)).toEqual(result);
    const shown = maskAll(FIXTURE);
    for (const hidden of [JWT_SAMPLE, "AKIAIOSFODNN7EXAMPLE", "ghp_xxxxxxxxxxxx", "sk-proj-testfixture"]) expect(shown).not.toContain(hidden);
    expect(shown).toContain("MIIBVAIBADANBgkqhkiG9w0"); // 1.9: PEM private-key blocks are no longer display-masked
    for (const kept of [".sk-folding-cube", "--sk-spinner-color", "sk-video-processing"]) expect(shown).toContain(kept);
  });
  test("tool-call args, model text and errors keep the fixtures (maskMessage + maskingModels stream)", async () => {
    const m: any = maskMessage({ content: [{ type: "toolCall", name: "write", arguments: { path: "f.txt", content: FIXTURE } }, { type: "text", text: FIXTURE }], errorMessage: JWT_SAMPLE } as any);
    expect(m.content[0].arguments.content).toBe(FIXTURE);
    expect(m.content[1].text).toBe(FIXTURE);
    expect(m.errorMessage).toBe(JWT_SAMPLE);
  });
  test("write -> read -> edit (oldText = the JWT line) -> bash through the project's shell and file helper, with afterTool masking applied", async () => {
    const env: any = createConfinedEnv(ws, sh, { fs: fsPool });
    const f = join(ws, "fixtures", "lookalikes.txt");
    mkdirSync(dirname(f), { recursive: true });
    const w = maskExecDeep({ path: f, content: FIXTURE }); // what the model's write args become
    expect((await env.writeFile(w.path, w.content, ctx)).ok).toBe(true);
    expect(readFileSync(f, "utf8")).toBe(FIXTURE);
    const r: any = await env.readTextFile(f, ctx);
    const seen = maskExecDeep(r.value) as string; // what the read result stored/shown to the model becomes
    expect(seen).toBe(FIXTURE);
    const edited = seen.replace(JWT_SAMPLE, `${JWT_SAMPLE} // checked`);
    expect(seen.includes(JWT_SAMPLE)).toBe(true); // an edit whose oldText is the JWT line can match
    expect((await env.writeFile(f, maskExec(edited), ctx)).ok).toBe(true);
    expect(readFileSync(f, "utf8")).toBe(edited);
    const out = shell(`cat ${JSON.stringify(f)} | sha256sum`).out;
    const want = new Bun.CryptoHasher("sha256").update(edited).digest("hex");
    expect(out.startsWith(want)).toBe(true);
  });
  test("real known secrets are still masked on the execution path", () => {
    registerSecret("exact-exec-secret-55667788");
    expect(maskExec(`a exact-exec-secret-55667788 b ${JWT_SAMPLE}`)).toBe(`a [REDACTED] b ${JWT_SAMPLE}`);
  });
});


describe("masking levels (execution vs display)", () => {
  const falsePositives = [
    "const token = getToken();",
    "password = input()",
    "Authorization: Bearer ${t}",
    "headers['Authorization'] = `Bearer ${token}`",
    "export const API_KEY = process.env.API_KEY;",
    "db_password=readFromVault('db')",
    "curl -H \"Authorization: Bearer $TOKEN\" https://api.example.com/v1/items",
    "config.apiKey = loadKey();",
    "def check(password=default_password):",
    "apiKey: process.env.OPENAI_API_KEY,",
    "max_tokens = 4096",
    "export GITHUB_TOKEN=$GH_TOKEN",
    "grep -n 'token = getToken' src/*.ts; export PASSWORD=hunter22x",
    "const password = form.password.value;",
    "authorization = buildHeader(user)",
    "if (pwd === confirmPwd) save();",
  ];
  // Code that the display level leaves alone (2.0a: there is no key=value guessing at all any more).
  const displayKept = ["const token = getToken();", "config.apiKey = loadKey();", "def check(password=default_password):",
    "apiKey: process.env.OPENAI_API_KEY,", "max_tokens = 4096", "export GITHUB_TOKEN=$GH_TOKEN", "const password = form.password.value;",
    "authorization = buildHeader(user)", "if (pwd === confirmPwd) save();", "TOKEN_TTL=3600", "const author = getAuthor();"];
  test("display level no longer swallows code punctuation", () => {
    for (const t of displayKept) expect(maskAll(t)).toBe(t);
    expect(maskAll("export PASSWORD=hunter22x")).toBe("export PASSWORD=hunter22x"); // 2.0a: no name-based guessing
  });
  test("execution level leaves code verbatim (no heuristics)", () => {
    for (const t of falsePositives) expect(maskExec(t)).toBe(t);
  });
  test("execution level masks exact known secrets only; vendor-shaped strings are left to the display level", () => {
    registerSecret("exact-exec-secret-55667788");
    const vendor = `sk-ant-api03-${"A".repeat(30)} ghp_${"b".repeat(36)} AKIA${"C".repeat(16)} xoxb-1234567890-abcdef`;
    expect(maskExec(`a exact-exec-secret-55667788 b ${vendor}`)).toBe(`a [REDACTED] b ${vendor}`);
    const shown = maskAll(vendor);
    for (const x of ["AAAAAAAAAA", "bbbbbbbbbb", "CCCCCCCCCC", "xoxb-1234567890"]) expect(shown).not.toContain(x);
  });
  test("(3.7j) deep masking keeps an own __proto__ key a plain key: the copy's prototype never changes (maskDeep, maskExecDeep)", () => {
    const raw = JSON.parse('{"a":"exact-exec-secret-55667788","__proto__":{"polluted":"yes","isAdmin":true},"n":{"__proto__":["x"]}}');
    registerSecret("exact-exec-secret-55667788");
    for (const f of [maskDeep, maskExecDeep]) {
      const out: any = f(raw);
      expect([Object.getPrototypeOf(out) === Object.prototype, out.polluted, out.isAdmin, Object.getPrototypeOf(out.n) === Object.prototype, Array.isArray(Object.getPrototypeOf(out.n))]).toEqual([true, undefined, undefined, true, false]);
      expect([Object.hasOwn(out, "__proto__"), Object.getOwnPropertyDescriptor(out, "__proto__")?.value, out.a]).toEqual([true, { polluted: "yes", isAdmin: true }, "[REDACTED]"]);
      expect(JSON.parse(JSON.stringify(out))).toEqual(JSON.parse('{"a":"[REDACTED]","__proto__":{"polluted":"yes","isAdmin":true},"n":{"__proto__":["x"]}}'));
    }
    expect(({} as any).polluted).toBeUndefined();
  });
  test("display level additionally masks Bearer credentials (but no key=value guessing)", () => {
    expect(maskAll('const token = "hunter2hunter2";')).toBe('const token = "hunter2hunter2";');
    expect(maskAll("Authorization: Bearer abcdefghijklmnopqrstu")).not.toContain("abcdefghijklmnopqrstu");
  });
  test("tool-call arguments persisted/executed keep code verbatim; only a known secret in them is masked", () => {
    const content = falsePositives.join("\n");
    const m: any = maskMessage({ content: [{ type: "toolCall", name: "write", arguments: { path: "a.ts", content } }] } as any);
    expect(m.content[0].arguments.content).toBe(content);
    const k: any = maskMessage({ content: [{ type: "toolCall", arguments: { content: `key = "sk-ant-api03-${"Z".repeat(30)}" exact-exec-secret-55667788` } }] } as any);
    expect(k.content[0].arguments.content).toBe(`key = "sk-ant-api03-${"Z".repeat(30)}" [REDACTED]`);
    expect(k.content[0].piaynSecretRefused).toBe(true); // agent.ts beforeTool refuses this call
    expect(m.content[0].piaynSecretRefused).toBeUndefined();
  });
  test("signed thinking is kept verbatim (signature intact); an exact known secret drops the signature and is masked", () => {
    const signed: any = { type: "thinking", thinking: "maybe password = input() and token = abc123456789", thinkingSignature: "SIG123" };
    const a: any = maskMessage({ content: [signed] } as any);
    expect(a.content[0]).toEqual(signed);
    registerSecret("thinking-known-secret-99887766");
    const leaked: any = { type: "thinking", thinking: "the key is thinking-known-secret-99887766", thinkingSignature: "SIG456" };
    const b: any = maskMessage({ content: [leaked] } as any);
    expect(b.content[0].thinking).not.toContain("thinking-known-secret");
    expect(b.content[0].thinkingSignature).toBeUndefined();
  });
  // (Stage 10.4r, D506, design 10.4 §3.6) a Responses answer's thinking carries the reasoning item (with its encrypted
  // content) as its signature: a known secret in the summary drops it, so the item is not sent again (no 400 there,
  // unlike Anthropic: the loop keeps its thinking level); the text's own signature (id, phase) stays
  test("a Responses reasoning summary with a known secret: masked, its item not replayed, the thinking level kept", async () => {
    const { createModels } = await import("@earendil-works/pi-ai/models");
    const { buildCliproxyProvider } = await import("../src/models.ts");
    const { scriptedModels, responsesStream } = await import("./helpers/request-bytes.ts");
    registerSecret("responses-known-secret-44556677");
    const item = { type: "reasoning", id: "rs_1", summary: [{ type: "summary_text", text: "the key is responses-known-secret-44556677" }], encrypted_content: "gAAAA-ENC" };
    const answer: any = { role: "assistant", api: "openai-responses", provider: "cliproxyapi", model: "gpt-codex", stopReason: "toolUse", usage: {}, timestamp: 2, content: [
      { type: "thinking", thinking: "the key is responses-known-secret-44556677", thinkingSignature: JSON.stringify(item) },
      { type: "text", text: "Reading.", textSignature: JSON.stringify({ v: 1, id: "msg_1" }) },
      { type: "toolCall", id: "call_1|fc_1", name: "read", arguments: { path: "a.txt" } },
    ] };
    const masked: any = maskMessage(answer);
    expect([masked.content[0].thinkingSignature, masked.content[0].thinking.includes("responses-known-secret"), masked.content[1].textSignature]).toEqual([undefined, false, answer.content[1].textSignature]);
    const srv = scriptedModels();
    process.env.PIAYN_MASK_RS_KEY = "mask-responses-test-key-0123456789";
    try {
      const reg: any = createModels();
      reg.setProvider(buildCliproxyProvider({ baseUrl: `${srv.base}/v1`, api: "openai-completions", apiKey: "$PIAYN_MASK_RS_KEY", models: [{ id: "gpt-codex", ownedBy: "openai", codex: true, api: "openai-responses", reasoning: true }] }) as any);
      const calls: any[] = [];
      const wrapped: any = maskingModels({ streamSimple: (...a: any[]) => { calls.push(a); return reg.streamSimple(...a); } });
      srv.queue.push(responsesStream([{ text: "ok" }]));
      const s = wrapped.streamSimple(reg.getModel("cliproxyapi", "gpt-codex"), { messages: [{ role: "user", content: "go", timestamp: 1 }, masked, { role: "toolResult", toolCallId: "call_1|fc_1", toolName: "read", content: [{ type: "text", text: "hi" }], isError: false, timestamp: 3 }] }, { reasoning: "high", sessionId: "s-mask" });
      for await (const _ of s) { /* drain */ }
      expect((await s.result()).stopReason).toBe("stop");
      const body = srv.bodies[0]!.body;
      expect([calls[0][2].reasoning, body.includes('"type":"reasoning"'), body.includes("gAAAA-ENC"), body.includes("responses-known-secret"), body.includes('"call_id":"call_1"')]).toEqual(["high", false, false, false, true]);
      expect(needsThinkingOff({ messages: [masked] })).toBe(true); // Anthropic's guard; maskingModels applies it to anthropic-messages only
    } finally { srv.stop(); delete process.env.PIAYN_MASK_RS_KEY; }
  });
  // (Stage 10.4v, SR4 O2; design 10.4 §6-3) the stored and resent reasoning item: over 256 KB it is not kept (the
  // summary is); a known secret anywhere in it (its reasoning text, a later summary part), not only in the thinking
  // pi-ai shows (the summary), drops it; a streamed partial carries no signature (only the final message is stored)
  test("a Responses reasoning item over 256 KB is stored without it (not sent again), its summary kept; one under it as it is", () => {
    const item = (n: number) => JSON.stringify({ type: "reasoning", id: "rs_big", summary: [{ type: "summary_text", text: "plan" }], encrypted_content: "g".repeat(n) });
    const msg = (sig: string): any => ({ role: "assistant", content: [{ type: "thinking", thinking: "plan", thinkingSignature: sig }, { type: "text", text: "ok" }] });
    const big = maskMessage(msg(item(300 * 1024))) as any;
    expect([big.content[0].thinkingSignature, big.content[0].thinking, big.content[1].text]).toEqual([undefined, "plan", "ok"]);
    const under = msg(item(200 * 1024));
    expect(maskMessage(under)).toEqual(under);
    expect((maskMessage(msg("S".repeat(257 * 1024))) as any).content[0].thinkingSignature).toBeUndefined(); // any provider's
  });
  test("masking reads inside the reasoning item: a known secret in its reasoning text or a later summary part drops it; a streamed partial carries none", () => {
    registerSecret("responses-item-secret-11223344");
    const sig = (extra: object) => JSON.stringify({ type: "reasoning", id: "rs_2", summary: [{ type: "summary_text", text: "plan" }], encrypted_content: "gAAAA-ENC", ...extra });
    const thinking = (s: string): any => ({ role: "assistant", content: [{ type: "thinking", thinking: "plan", thinkingSignature: s }] });
    for (const s of [
      sig({ content: [{ type: "reasoning_text", text: "the key is responses-item-secret-11223344" }] }),
      sig({ summary: [{ type: "summary_text", text: "plan" }, { type: "summary_text", text: "then responses-item-secret-11223344" }] }),
    ]) {
      const m = maskMessage(thinking(s)) as any;
      expect([m.content[0].thinkingSignature, m.content[0].thinking]).toEqual([undefined, "plan"]);
    }
    const clean = thinking(sig({}));
    expect(maskMessage(clean)).toEqual(clean);
    const partial = maskMessage(clean, true) as any;
    expect([partial.content[0].type, partial.content[0].thinkingSignature]).toEqual(["thinking", undefined]);
  });
  test("after a signature is dropped, the next request in that tool loop runs with thinking off (no Anthropic 400)", () => {
    registerSecret("thinking-known-secret-99887766");
    const leaked: any = maskMessage({ role: "assistant", content: [{ type: "thinking", thinking: "the key is thinking-known-secret-99887766", thinkingSignature: "SIG" }, { type: "toolCall", id: "t1", name: "bash", arguments: { command: "ls" } }] } as any);
    const signed = { role: "assistant", content: [{ type: "thinking", thinking: "plan", thinkingSignature: "SIG" }, { type: "toolCall", id: "t0", name: "bash", arguments: {} }] };
    const user = { role: "user", content: "go" };
    const tr = (id: string) => ({ role: "toolResult", toolCallId: id, content: [{ type: "text", text: "ok" }] });
    const calls: any[] = [];
    const wrapped: any = maskingModels({ streamSimple: (...a: any[]) => { calls.push(a); return { async *[Symbol.asyncIterator]() {}, result: async () => ({ role: "assistant", content: [], stopReason: "stop" }) }; } });
    const anthropic = { id: "claude-x", api: "anthropic-messages", reasoning: true };
    const opts = { reasoning: "high", maxTokens: 1000 };
    wrapped.streamSimple(anthropic, { messages: [user, leaked, tr("t1")] }, opts);           // loop with the unsigned block
    wrapped.streamSimple(anthropic, { messages: [user, signed, tr("t0")] }, opts);           // normal signed loop
    wrapped.streamSimple(anthropic, { messages: [user, leaked, tr("t1"), { role: "assistant", content: [{ type: "text", text: "done" }] }, { role: "user", content: "next" }] }, opts); // new user turn
    wrapped.streamSimple({ ...anthropic, api: "openai-completions" }, { messages: [user, leaked, tr("t1")] }, opts); // other APIs untouched
    expect(calls.map((c) => c[2].reasoning)).toEqual([undefined, "high", "high", "high"]);
    expect(calls[0][2].maxTokens).toBe(1000);
    expect(needsThinkingOff({ messages: [user, leaked] })).toBe(true);
    // a user steer inserted after the tool result does not end the tool loop: the guard stays on
    const steer = { role: "user", content: "also check the tests" };
    expect(needsThinkingOff({ messages: [user, leaked, tr("t1"), steer] })).toBe(true);
    expect(needsThinkingOff({ messages: [user, leaked, tr("t1"), steer, { role: "assistant", content: [{ type: "toolCall", id: "t2", name: "bash", arguments: {} }] }, tr("t2")] })).toBe(true);
    wrapped.streamSimple(anthropic, { messages: [user, leaked, tr("t1"), steer] }, opts);
    expect(calls.at(-1)[2].reasoning).toBeUndefined();
    // the loop ends with an assistant message without a tool call; a new turn starts clean
    expect(needsThinkingOff({ messages: [user, leaked, tr("t1"), steer, { role: "assistant", content: [{ type: "text", text: "done" }] }, { role: "user", content: "next" }] })).toBe(false);
    // stream() (non-simple) gets thinkingEnabled: false instead
    const c2: any[] = [];
    const w2: any = maskingModels({ stream: (...a: any[]) => { c2.push(a); return { async *[Symbol.asyncIterator]() {}, result: async () => ({ role: "assistant", content: [] }) }; } });
    w2.stream(anthropic, { messages: [user, leaked, tr("t1")] }, { thinkingEnabled: true });
    expect(c2[0][2].thinkingEnabled).toBe(false);
  });
  test("a model stream that throws propagates as an error result (not swallowed)", async () => {
    const wrapped: any = maskingModels({ streamSimple: () => ({ async *[Symbol.asyncIterator]() { yield { type: "start", partial: { role: "assistant", content: [] } }; throw new Error("upstream broke sk-ant-api03-" + "Q".repeat(30)); }, result: async () => { throw new Error("x"); } }) });
    const s = wrapped.streamSimple();
    const events: any[] = [];
    for await (const e of s) events.push(e);
    const r = await s.result();
    expect(events.at(-1).type).toBe("error");
    expect(r.stopReason).toBe("error");
    expect(r.errorMessage).toContain("upstream broke");
    expect(r.errorMessage).toContain("QQQQQQQQ"); // vendor-shaped text is kept on the execution path (display masks it)
  });
});


describe("masking", () => {
  test("PWD/OLDPWD and db_password=... are shown as is (2.0a: no key=value guessing)", () => {
    expect(maskAll("PWD=/home/x/ws OLDPWD=/tmp")).toBe("PWD=/home/x/ws OLDPWD=/tmp");
    expect(maskAll("db_password=hunter2xyz")).toBe("db_password=hunter2xyz");
  });
  test("streaming partials hold back the tail; a secret split across chunks never shows up", async () => {
    registerSecret("exact-stream-secret-0987654321");
    const { StreamMasker } = await import("../src/mask.ts");
    const text = `${"a ".repeat(80)}exact-stream-secret-0987654321 and more ${"z ".repeat(80)}`;
    for (const size of [1, 3, 7, 50]) {
      let out = "";
      const m = new StreamMasker((t) => { out += t; expect(t).not.toContain("exact-stream"); });
      for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
      m.flush();
      expect(out).not.toContain("exact-stream-secret");
      expect(out.length).toBeGreaterThan(300);
    }
  });
  test("maskingModels: every streamed partial and the final result are masked (what pi-durable persists)", async () => {
    registerSecret("model-echo-secret-1122334455");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const full = `start ${"x ".repeat(70)}model-echo-secret-1122334455 ${"y ".repeat(70)}`;
    const fake = {
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          let acc = "";
          for (const ch of full.match(/.{1,5}/gs)!) {
            acc += ch;
            s.push({ type: "text_delta", contentIndex: 0, delta: ch, partial: { role: "assistant", content: [{ type: "text", text: acc }] } } as any);
            await Bun.sleep(0);
          }
          const message: any = { role: "assistant", content: [{ type: "text", text: full }], stopReason: "stop" };
          s.push({ type: "done", reason: "stop", message } as any);
          s.end(message);
        })();
        return s;
      },
    };
    const wrapped: any = maskingModels(fake);
    const stream = wrapped.streamSimple();
    let partials = 0;
    for await (const e of stream) {
      const t = JSON.stringify(e);
      expect(t).not.toContain("model-echo-secret");
      partials++;
    }
    const result = await stream.result();
    expect(JSON.stringify(result)).not.toContain("model-echo-secret");
    expect(JSON.stringify(result)).toContain("[REDACTED]");
    expect(partials).toBeGreaterThan(10);
    expect(JSON.stringify(maskMessage({ content: [{ type: "toolCall", arguments: { command: "echo model-echo-secret-1122334455" } }] } as any))).not.toContain("model-echo");
  });
  test("models.json headers: literal secrets refused, $ENV references resolved and registered", () => {
    expect(() => resolveHeaders({ Authorization: "Bearer abcdefghijklmnop123" }, "provider")).toThrow(/looks secret/);
    expect(() => resolveHeaders({ "X-Api-Key": "whatever-value" }, "provider")).toThrow(/looks secret/);
    expect(() => resolveHeaders({ "X-Custom": "sk-ant-api03-abcdefghijklmnopqrstuvwxyz" }, "provider")).toThrow(/looks secret/);
    expect(resolveHeaders({ "X-Title": "piayn" }, "provider")).toEqual({ "X-Title": "piayn" });
    process.env.PIAYN_TEST_HEADER_SECRET = "header-secret-value-5566778899";
    expect(resolveHeaders({ Authorization: "$PIAYN_TEST_HEADER_SECRET" }, "provider")).toEqual({ Authorization: "header-secret-value-5566778899" });
    expect(maskAll("x header-secret-value-5566778899 y")).not.toContain("header-secret");
    expect(() => resolveHeaders({ Authorization: "$PIAYN_UNSET_VAR_XYZ" }, "provider")).toThrow(/not set/);
  });
  test("maskSecrets patterns + exact known secret", () => {
    registerSecret("my-exact-secret-value-123");
    const out = maskAll("a my-exact-secret-value-123 b OPENAI_API_KEY=abcdef123456 Authorization: Bearer abcdefghijklmnopq sk-ant-api03-abcdefghijklmnopqrstu");
    expect(out).not.toContain("my-exact-secret-value-123");
    expect(out).toContain("OPENAI_API_KEY=abcdef123456"); // 2.0a: a name alone never masks a value
    expect(out).not.toContain("abcdefghijklmnopq");
    expect(out).not.toContain("sk-ant-");
  });
  test("the secret check walks every string in tool arguments (a secret with \" or \\ is caught)", async () => {
    const { containsKnownSecret, containsKnownSecretDeep } = await import("../src/mask.ts");
    const odd = 'quo"te\\back\\slash-secret-7788';
    expect(registerSecret(odd)).toBe(true);
    const args = { path: "a.txt", content: `x = "${odd}"`, edits: [{ oldText: "a", newText: [odd] }] };
    expect(containsKnownSecret(JSON.stringify(args))).toBe(false); // why stringify was wrong: the JSON text escapes " and \
    expect(containsKnownSecretDeep(args)).toBe(true);
    expect(containsKnownSecretDeep({ edits: [{ newText: odd }] })).toBe(true);
    const m: any = maskMessage({ content: [{ type: "toolCall", name: "write", arguments: args }] } as any);
    expect(m.content[0].piaynSecretRefused).toBe(true);
    expect(JSON.stringify(m)).not.toContain("slash-secret");
  });
  test("exact-value masking needs >= 16 characters; shorter values only produce a startup warning (no value)", async () => {
    const { takeShortSecretWarnings, MIN_SECRET_LENGTH } = await import("../src/mask.ts");
    expect(MIN_SECRET_LENGTH).toBe(16);
    takeShortSecretWarnings();
    expect(registerSecret("short-val-15chr", "header X-Short ($SHORT_VAR)")).toBe(false); // 15 characters
    expect(registerSecret("exactly-16-chars")).toBe(true);
    expect(maskExec("a short-val-15chr b exactly-16-chars c")).toBe("a short-val-15chr b [REDACTED] c");
    const w = takeShortSecretWarnings();
    expect(w).toEqual(["header X-Short ($SHORT_VAR)"]);
    expect(w.join(" ")).not.toContain("short-val-15chr");
    expect(takeShortSecretWarnings()).toEqual([]);
    // resolveHeaders labels the env reference, never the value
    process.env.PIAYN_TEST_SHORT_HDR = "tiny-value";
    resolveHeaders({ "X-Tiny": "$PIAYN_TEST_SHORT_HDR" }, "provider");
    expect(takeShortSecretWarnings()).toEqual(["provider header X-Tiny ($PIAYN_TEST_SHORT_HDR)"]);
    delete process.env.PIAYN_TEST_SHORT_HDR;
  });
  test("login token: found by sha256 sliding window, also glued to base64url text; only a real hash match masks", async () => {
    const { setTokenHashSource, containsKnownSecret, findLoginTokens } = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "tokhash");
    mkdirSync(dir, { recursive: true });
    createToken(dir);
    const auth = new Auth(dir, 0); // no rate limit: every case rotates the token
    setTokenHashSource(() => auth.currentTokenHash());
    // every case uses a NEW token, so only the hash comparison can find it (a found token is remembered afterwards)
    const fresh = async () => { await Bun.sleep(5); return createToken(dir); };
    try {
      let t = await fresh();
      expect(maskExec(`login ${t} done`)).toBe("login [REDACTED] done");
      t = await fresh();
      expect(maskExec(`abc${t}def`)).toBe("abc[REDACTED]def"); // glued on both sides (QA r5)
      t = await fresh();
      expect(maskExec(`abc${t}`)).toBe("abc[REDACTED]");
      t = await fresh();
      expect(maskExec(`${t}-tail_x`)).toBe("[REDACTED]-tail_x");
      t = await fresh();
      const longRun = `${"Zq9_".repeat(500)}${t}${"-x7Y".repeat(500)}`; // inside a 4043-char base64url run
      expect(maskExec(longRun)).toBe(`${"Zq9_".repeat(500)}[REDACTED]${"-x7Y".repeat(500)}`);
      t = await fresh();
      expect(maskExec(`${t}${t}`)).toBe("[REDACTED][REDACTED]");
      t = await fresh();
      expect(containsKnownSecret(`echo x${t}y`)).toBe(true);
      t = await fresh();
      expect(maskMessage({ content: [{ type: "toolCall", name: "bash", arguments: { command: `echo ${t}` } }] } as any).content[0].piaynSecretRefused).toBe(true);
      // look-alikes (same shape, same alphabet) are untouched on the execution path
      const look = ["A".repeat(43), "A".repeat(200), `x${"Q".repeat(43)}y`, "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJlLXNpZ25hdHVyZS1zaWc"];
      for (const l of look) expect(maskExec(l)).toBe(l);
      // runs of any length are scanned (no run cap since 1.6; only the hash budget bounds a call)
      t = await fresh();
      expect(findLoginTokens(`${"a".repeat(9000)}${t}`)).toEqual([[9000, 9043]]);
    } finally {
      setTokenHashSource(undefined);
    }
  });
  // (Stage 10.6ay, wave 10.6 SW W4) a 2 MiB corpus (was 20) at the server's budget, the worst cases at 1 MiB with the
  // budget lowered to 15 000 hashes (src/mask.ts setTokenScanBudget) so each still runs past it: what they give is the
  // same, the time at full size (10 MiB, 1 500 000) is tests/timing.serial.test.ts's
  test("login token: 0 false positives on a large random base64url corpus; throughput and worst cases past the budget", async () => {
    const { setTokenHashSource, findLoginTokens, scanLoginTokens, setMaskLog, setTokenScanBudget, UNSCANNED } = await import("../src/mask.ts");
    const { randomBytes, createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(randomBytes(32).toString("base64url")).digest(); // token never appears
    setTokenHashSource(() => hash);
    setMaskLog(() => {});
    try {
      // corpus: 2 MiB of random base64url split into runs of random length 43..20000 (all scanned)
      const runs: string[] = [];
      let total = 0;
      while (total < 2 * 1024 * 1024) {
        const len = 43 + Math.floor(Math.random() * (20000 - 43));
        runs.push(randomBytes(Math.ceil(len * 0.75) + 3).toString("base64url").slice(0, len));
        total += len + 1;
      }
      const corpus = runs.join(" ");
      let windows = 0;
      for (const r of runs) windows += r.length - 42;
      let t0 = performance.now();
      let fp = 0;
      for (let i = 0; i < corpus.length; i += 4 * 1024 * 1024) fp += findLoginTokens(corpus.slice(i, i + 4 * 1024 * 1024)).length;
      const corpusMs = performance.now() - t0;
      // worst cases (at 1 MiB here): (a) one random run, (b) random 8 KB runs, (c) runs made only of prefilter-passing
      // characters (every window hashed). The budget bounds each call; past it the scan reports where it stopped.
      // (their time: tests/timing.serial.test.ts, Stage 4.8g; the cases: tests/helpers/timing-cases.ts)
      const timed = (label: string, text: string) => { const t = performance.now(); const r = scanLoginTokens(text); const ms = performance.now() - t; return { label, ms: Math.round(ms), found: r.found.length, unscannedFrom: r.unscannedFrom }; };
      const budget = setTokenScanBudget(15_000);
      const worst = tokenScanWorst(1024 * 1024), adv = worst[2]![1];
      const res = worst.map(([label, text]) => timed(label, text));
      t0 = performance.now();
      const masked = maskExec(adv);
      const maskMs = Math.round(performance.now() - t0);
      console.log(`token scan: no run cap, worst cases' budget=${budget}; random corpus ${(corpus.length / 1048576).toFixed(1)} MiB, ${windows} windows, false positives=${fp}, ${Math.round(corpusMs)} ms (${(corpus.length / 1048576 / (corpusMs / 1000)).toFixed(0)} MiB/s); ${JSON.stringify(res)}; maskExec(adversarial)=${maskMs} ms, ${masked.split(UNSCANNED).length - 1} runs [UNSCANNED]`);
      expect(fp).toBe(0);
      for (const r of res) { expect(r.found).toBe(0); expect(r.unscannedFrom).toBeGreaterThan(0); } // all exceed the budget
      expect(masked.startsWith(adv.slice(0, 8192))).toBe(true); // scanned part kept as is; the rest is fail-closed
      expect(masked).toContain(UNSCANNED);
    } finally {
      setTokenHashSource(undefined);
      setMaskLog(undefined);
      setTokenScanBudget(undefined);
    }
  }, 120000);
  test("login token split across streaming chunks never shows up in a partial (hold-back keeps base64url runs whole)", async () => {
    const { setTokenHashSource, StreamMasker } = await import("../src/mask.ts");
    const { createToken, Auth } = await import("../src/auth.ts");
    const dir = join(tmp, "tokstream");
    mkdirSync(dir, { recursive: true });
    const auth = new Auth(dir, 0);
    setTokenHashSource(() => auth.currentTokenHash());
    try {
      for (const size of [1, 5, 17, 60]) {
        await Bun.sleep(5);
        const t = createToken(dir);
        const text = `${"w ".repeat(90)}abc${t}def and ${"z ".repeat(90)}`;
        let out = "";
        const m = new StreamMasker((x) => { out += x; expect(x).not.toContain(t.slice(0, 20)); });
        for (let i = 0; i < text.length; i += size) m.push(text.slice(i, i + size));
        m.flush();
        expect(out).toContain("abc[REDACTED]def");
        // model partials: maskedStreamingPrefix of every growing prefix
        await Bun.sleep(5);
        const t2 = createToken(dir);
        const text2 = `${"v ".repeat(90)}q${t2}r ${"y ".repeat(90)}`;
        const { maskedStreamingPrefix } = await import("../src/mask.ts");
        for (let i = 1; i <= text2.length; i += size) expect(maskedStreamingPrefix(text2.slice(0, i))).not.toContain(t2.slice(0, 20));
        expect(maskExec(text2)).toContain("q[REDACTED]r");
      }
    } finally {
      setTokenHashSource(undefined);
    }
  }, 30000);
  test("streaming partials: thinking held back, tool arguments empty until the call is complete; final exact-masked", async () => {
    registerSecret("partial-stream-secret-246813579");
    const { createAssistantMessageEventStream } = await import("@earendil-works/pi-ai/utils/event-stream");
    const secret = "partial-stream-secret-246813579";
    const think = `plan ${"p ".repeat(70)}${secret} more ${"q ".repeat(70)}`;
    const argsJson = JSON.stringify({ command: `echo ${secret}` });
    const fake = {
      streamSimple: () => {
        const s = createAssistantMessageEventStream();
        (async () => {
          let t = "";
          for (const ch of think.match(/.{1,4}/gs)!) {
            t += ch;
            s.push({ type: "thinking_delta", contentIndex: 0, delta: ch, partial: { role: "assistant", content: [{ type: "thinking", thinking: t }] } } as any);
            await Bun.sleep(0);
          }
          const thinking = { type: "thinking", thinking: think, thinkingSignature: "SIG" };
          let j = "";
          for (const ch of argsJson.match(/.{1,3}/gs)!) {
            j += ch;
            let parsed: any = {};
            try { parsed = JSON.parse(j); } catch { const m = /"command":"([^"]*)/.exec(j); if (m) parsed = { command: m[1] }; }
            s.push({ type: "toolcall_delta", contentIndex: 1, delta: ch, partial: { role: "assistant", content: [thinking, { type: "toolCall", id: "c1", name: "bash", arguments: parsed }] } } as any);
            await Bun.sleep(0);
          }
          const call = { type: "toolCall", id: "c1", name: "bash", arguments: JSON.parse(argsJson) };
          s.push({ type: "toolcall_end", contentIndex: 1, toolCall: call, partial: { role: "assistant", content: [thinking, call] } } as any);
          const message: any = { role: "assistant", content: [thinking, call], stopReason: "toolUse" };
          s.push({ type: "done", reason: "toolUse", message } as any);
          s.end(message);
        })();
        return s;
      },
    };
    const stream = (maskingModels(fake) as any).streamSimple();
    let thinkingShown = 0, argsSeen = 0;
    const prefix = secret.slice(0, 12);
    for await (const e of stream) {
      const t = JSON.stringify(e);
      expect(t).not.toContain(prefix); // not even a prefix of the secret
      if (e.type === "thinking_delta" && e.partial.content[0].thinking.length) thinkingShown++;
      if (e.type === "toolcall_delta") expect(e.partial.content[1].arguments).toEqual({});
      if (e.type === "toolcall_end") { argsSeen++; expect(e.partial.content[1].arguments.command).toBe("echo [REDACTED]"); }
    }
    const r: any = await stream.result();
    expect(JSON.stringify(r)).not.toContain(prefix);
    expect(r.content[1].arguments.command).toBe("echo [REDACTED]");
    expect(r.content[1].piaynSecretRefused).toBe(true);
    expect(thinkingShown).toBeGreaterThan(5); // the safe prefix still streams
    expect(argsSeen).toBe(1);
  });
});

// Stage 5.0c (D223 supplement): the exact known values are matched by one cached regular expression (longest first)
// instead of a loop over the set. The old loop is the reference: every value escaped (regex characters in it), the same
// result on disjoint values; where values overlap or one holds another, every known value is gone from the output (the
// loop's result depended on the order: a shorter value inside a longer one, registered first, left the rest of the
// longer one in the text). The cost ratio against the loop: tests/timing.serial.test.ts.
describe("Stage 5.3b: a text's head masked before its cut (maskHead), a held line cut where no secret straddles (forcedCut)", () => {
  // dots keep it out of a base64url run and of the patterns: only the exact value masks it
  const S = "b5.head.secret.7d2e.qq9.zz";
  registerSecret(S);
  test("maskHead: a known secret across the cut is not shown in part (the old cut-then-mask showed its start); within it, masked whole", () => {
    const t = `${"word ".repeat(400).slice(0, 1990)}${S} more`;
    expect(maskAll(t.slice(0, 2000))).toContain(S.slice(0, 10)); // what cutting first did
    const h = maskHead(t, 2000);
    expect([h.length <= 2000, h.includes(S.slice(0, 6)), maskAll(t).startsWith(h)]).toEqual([true, false, true]);
    expect(maskHead(`p ${S} q`, 2000)).toBe(maskAll(`p ${S} q`));
    expect(maskHead(`p ${S} q`, 2000)).not.toContain(S.slice(0, 6));
    expect(maskHead("short", 2000)).toBe("short");
    // one base64url run past the cut (a possible token): cut at the limit, its last characters masked
    const run = maskHead("A".repeat(5000), 2000);
    expect([run.startsWith("A".repeat(1000)), run.endsWith("[CUT-REDACTED]"), run.length <= 2000 + "[CUT-REDACTED]".length]).toEqual([true, true, true]);
  });
  test("forcedCut: before a known secret or its start at the end; a tail kept for the next part", () => {
    const p = `${"x".repeat(8980)} ${S.slice(0, 10)}`;
    const cut = forcedCut(p);
    expect([cut > 0, cut <= p.length - 42, p.slice(cut).endsWith(S.slice(0, 10))]).toEqual([true, true, true]);
    const q = `${"y ".repeat(5000)}${S}${" z".repeat(10)}`;
    const c2 = forcedCut(q);
    expect([c2 > 0, c2 <= q.indexOf(S)]).toEqual([true, true]);
    expect(forcedCut("short")).toBe(0);
  });
});

// Stage 5.6p (review G6): one function for masked text cut to a length. maskAll(x).slice(0, N) cut after masking (no
// secret shown) but could leave "[REDAC" or half a surrogate pair; maskAll(x.slice(-N)) cut the raw text first and
// showed the end of a secret the cut split. maskClip masks first and cuts where no marker or pair is split, at either
// end; a long text is cut first only where that gives the same characters (the property below).
describe("Stage 5.6p: maskClip (masked first, cut at a marker-safe place, either end), cutHead", () => {
  const M = require("../src/mask.ts");
  const S = "p6.clip.secret.0a1b.zz9.qq"; // (dots: no base64url run, no pattern: only the exact value masks it)
  const SP = "pass phrase 5.6p two-words"; // a known secret with spaces
  registerSecret(S);
  registerSecret(SP);
  const MARKS = ["[REDACTED]", "[CUT-REDACTED]", "[UNSCANNED]"];
  const high = (c: number) => c >= 0xd800 && c <= 0xdbff;
  const low = (c: number) => c >= 0xdc00 && c <= 0xdfff;

  test("the start: a marker or a surrogate pair at the cut is left out whole; else the same as maskAll(x).slice(0, N)", () => {
    const x = `${"a".repeat(195)} ${S} tail`;
    expect(maskAll(x).slice(0, 200)).toBe(`${"a".repeat(195)} [RED`); // what the old chain showed
    expect(M.maskClip(x, 200)).toBe(`${"a".repeat(195)} `);
    expect(M.maskClip(x, 206)).toBe(`${"a".repeat(195)} [REDACTED]`);
    const e = `${"b".repeat(199)}😀c`;
    expect(high(e.slice(0, 200).charCodeAt(199))).toBe(true); // half a pair
    expect(M.maskClip(e, 200)).toBe("b".repeat(199));
    expect(M.maskClip(e, 201)).toBe(`${"b".repeat(199)}😀`);
    expect(M.maskClip("short", 200)).toBe("short");
    expect(M.maskClip(`k ${S}`, 200)).toBe("k [REDACTED]");
    expect(M.maskClip("abc", 0)).toBe("");
  });

  test("the end: a known secret across the cut is not shown in part (the old cut-then-mask showed its end); nor a login token's end", () => {
    const x = `start ${S}${" end".repeat(70)}`;
    const n = 288; // the cut falls inside S
    expect(maskAll(x.slice(-n))).toContain(S.slice(-8)); // what cutting first showed
    const r = M.maskClip(x, n, { end: true });
    expect([r.length <= n, r.includes(S.slice(-6)), maskAll(x).endsWith(r), r.startsWith(" end")]).toEqual([true, false, true, true]);
    expect(M.maskClip(x, 290, { end: true })).toBe(`[REDACTED]${" end".repeat(70)}`);
    // the login token: 43 base64url characters found by their hash; its end alone is not recognized
    const { randomBytes, createHash } = require("node:crypto");
    let tok = "";
    while (!/[AEIMQUYcgkosw048]$/.test(tok)) tok = randomBytes(32).toString("base64url");
    M.setTokenHashSource(() => new Uint8Array(createHash("sha256").update(tok).digest()));
    try {
      const y = `run: ${tok}${" ok".repeat(40)}`;
      expect(maskAll(y.slice(-140))).toContain(tok.slice(-20)); // its last 20 characters, shown
      const t = M.maskClip(y, 140, { end: true });
      expect([t.includes(tok.slice(-8)), t]).toEqual([false, `run: [REDACTED]${" ok".repeat(40)}`]);
      expect(M.maskClip(y, 125, { end: true })).toBe(" ok".repeat(40)); // (the marker at the cut left out whole)
    } finally { M.setTokenHashSource(undefined); }
  });

  test("exec level (exact values only), tidy before the cut, more within the length", () => {
    const key = "sk-proj-testfixture0000000000000000";
    expect(M.maskClip(`a ${key} ${S}`, 200, { exec: true })).toBe(`a ${key} [REDACTED]`);
    expect(M.maskClip(`a ${key} ${S}`, 200)).toBe("a [REDACTED] [REDACTED]");
    const fold = (s: string) => s.replace(/\s+/g, " ").trim();
    const x = `  one\n\n two   ${S}\tthree `;
    expect(M.maskClip(x, 300, { tidy: fold })).toBe(fold(maskAll(x)));
    expect(M.maskClip(x, 12, { tidy: fold })).toBe("one two ");
    expect(M.maskClip(x, 14, { tidy: fold, more: "…" })).toBe("one two …"); // (the marker would end at 18)
    expect(M.maskClip(x, 200, { tidy: fold, more: "…" })).toBe("one two [REDACTED] three");
    expect(M.maskClip("x".repeat(30), 20, { more: " [...]" })).toBe(`${"x".repeat(14)} [...]`);
    expect(M.maskClip(`${S} ${"y".repeat(30)}`, 20, { end: true, more: "…" })).toBe(`…${"y".repeat(19)}`);
  });

  test("cut: \"start\" (a raw text whose start was cut, a ring buffer): its first word, Bearer's credential and a known secret's end go", () => {
    const tail = "kLm9Qx2Vb7Np4Rt8Yw3Za6Hs1Jd5Fg0KcLm9Qx2Vb7Np4Rt8Yw3Za6Hs1"; // the end of a long key whose start was cut
    expect(maskAll(`${tail} rest of the line`)).toContain(tail); // no pattern sees it without its start
    expect(M.maskClip(`${tail} rest of the line`, 2000, { end: true, cut: "start" })).toBe("[CUT-REDACTED] rest of the line");
    expect(M.cutHead("rer abcdefghijklmnop1234 tail").text).toBe("[CUT-REDACTED] tail"); // "Bea|rer <credential>"
    expect(M.cutHead("  abcdefghijklmnop1234 tail").text).toBe("[CUT-REDACTED] tail"); // "Bearer|  <credential>"
    expect(M.cutHead("phrase 5.6p two-words and more").text).toBe("[CUT-REDACTED] and more"); // SP's end, spaces too
    expect(M.cutHead("x").text).toBe("[CUT-REDACTED]");
    expect(M.cutHead("").text).toBe("");
    // without cut the start is the text's own: shown
    expect(M.maskClip("word rest", 2000, { end: true })).toBe("word rest");
    // cut: "end" (a capped output): cutTail's rule for the end kept
    expect(M.maskClip(`ok ${S.slice(0, 12)}`, 2000, { end: true, cut: "end" })).toBe("ok [CUT-REDACTED]");
    // a kept end longer than maskAll's 1 MiB with no whitespace in it: its last 1 MiB, the cut start marked
    const big = `a b ${"Q".repeat(M.DISPLAY_MAX_CHARS + 10)}`;
    expect(maskAll(big).slice(-60)).toMatch(/more characters not shown\]$/); // the old chain's end was the note
    expect(M.maskClip(big, 300, { end: true })).toBe("[CUT-REDACTED]");
    expect(M.maskClip(`${big} last words`, 300, { end: true })).toBe(" last words");
  });

  // The property: for texts dense with secrets (known values with and without spaces, vendor keys, Bearer, URL
  // passwords, JWTs, surrogate pairs), short ones and ones long enough to be cut before masking, maskClip equals
  // mask(x), tidy, then cut, except where the old cut split a marker or a pair.
  test("a long text is cut before masking: a login token past the kept part is not even scanned (masking whole learns it)", () => {
    const { randomBytes, createHash } = require("node:crypto");
    let tok = "";
    while (!/[AEIMQUYcgkosw048]$/.test(tok)) tok = randomBytes(32).toString("base64url");
    M.setTokenHashSource(() => new Uint8Array(createHash("sha256").update(tok).digest()));
    try {
      const x = `head ${"w ".repeat(5000)}${tok} end`;
      const before = M.knownSecretCount();
      expect(M.maskClip(x, 50)).toBe(x.slice(0, 50));
      expect(M.maskClip(x, 50, { exec: true })).toBe(x.slice(0, 50));
      const z = `${tok} ${"w ".repeat(5000)}end`; // the mirror: a token before a kept end
      expect(M.maskClip(z, 50, { end: true })).toBe(z.slice(-50));
      expect(M.knownSecretCount()).toBe(before); // the token was never looked at
      expect(maskAll(x)).toContain("[REDACTED] end");
      expect(M.knownSecretCount()).toBe(before + 1); // masking whole finds it (and keeps it as a known value)
    } finally { M.setTokenHashSource(undefined); }
  });

  test("property: the same characters as masking whole (and marking a raw cut) and cutting, but for a marker or a pair at the cut", () => {
    let seed = 56_16; // (xorshift: the low bits of the 5.0c generator repeat with a short period)
    const rnd = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
    const AN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
    const run = (n: number) => Array.from({ length: n }, () => AN[rnd(AN.length)]).join("");
    const piece = () => {
      switch (rnd(40)) {
        case 0: return S;
        case 1: return SP;
        case 2: return `sk-proj-${run(30 + rnd(20))}`;
        case 3: return `ghp_${run(36)}`;
        case 4: return `Bearer ${run(14 + rnd(20))}`;
        case 5: return `https://u:${run(10)}@h.example/x`;
        case 6: return `?token=${run(12)}.${run(4)}`;
        case 7: return JWT_SAMPLE;
        case 8: return rnd(2) ? "😀" : "𝒳";
        case 9: return "[REDACTED]";
        case 10: return run(20 + rnd(60));
        default: return ["word", "x", "line", "ok", "é", "--", "a.b", "😀ab", "c𝒳"][rnd(9)]!;
      }
    };
    const space = () => [" ", " ", "\n", "  ", "\t", ""][rnd(6)]!;
    const text = (len: number) => { let t = ""; while (t.length < len) t += piece() + space(); return t; };
    const fold = (s: string) => s.replace(/\s+/g, " ").trim();
    const why = { same: 0, marker: 0, pair: 0, other: 0, precut: 0 };
    const explain = (full: string, r: string, n: number, end: boolean) => {
      const old = end ? full.slice(-n) : full.slice(0, n);
      if (r === old) return "same";
      if (!(end ? old.endsWith(r) : old.startsWith(r))) return "other";
      if (end) {
        const cutAt = full.length - r.length; // where r starts in full
        if (MARKS.some((m) => full.slice(0, cutAt).endsWith(m) && cutAt - m.length < full.length - n)) return "marker";
        if (r.length === old.length - 1 && low(full.charCodeAt(cutAt - 1))) return "pair";
        return "other";
      }
      if (MARKS.some((m) => full.startsWith(m, r.length) && r.length + m.length > n)) return "marker";
      if (r.length === n - 1 && high(full.charCodeAt(n - 1))) return "pair";
      return "other";
    };
    for (let k = 0; k < 1500; k++) {
      const long = k % 5 === 0;
      const n = long ? 20 + rnd(80) : 5 + rnd(200);
      const x = text(long ? 4500 + rnd(9000) : 10 + rnd(500));
      const cut = ([undefined, undefined, "start", "end", "both"] as const)[rnd(5)];
      const o = { end: rnd(2) === 1, exec: rnd(4) === 0, tidy: rnd(3) === 0 ? fold : undefined, ...(cut ? { cut } : {}) };
      // the marks on exec-masked text, then the display patterns (Stage 5.6q): cutHead; at the end cutTail, or for
      // display the last word whole (cutTail's known-secret rule reaching further)
      let m = maskExec(x);
      if (cut === "start" || cut === "both") m = M.cutHead(m).text;
      if (cut === "end" || cut === "both") {
        const k = M.cutTail(m).removed.length, w = o.exec ? k : Math.max(k, /\S*$/.exec(m)![0].length);
        if (w) m = `${m.slice(0, m.length - w)}[CUT-REDACTED]`;
      }
      const full = (o.tidy ?? ((s: string) => s))(o.exec ? m : maskAll(m));
      const r = M.maskClip(x, n, o);
      if (long && x.length > Math.max(4 * n, n + 4096)) why.precut++;
      const w = explain(full, r, n, o.end);
      why[w as keyof typeof why]++;
      if (w === "other") throw new Error(`case ${k}: ${JSON.stringify({ n, o: { ...o, tidy: !!o.tidy }, r, full: o.end ? full.slice(-n - 20) : full.slice(0, n + 20) })}`);
    }
    expect(why.other).toBe(0);
    expect([why.marker > 100, why.pair > 10, why.same > 1000, why.precut > 250]).toEqual([true, true, true, true]);
  });
});

// Stage 5.6q (D297): no raw cut inside a masking call in src/ (mask.ts itself cuts where it is safe): cutting first
// showed the end of a secret the cut split (maskAll(x.slice(-N)): design/check.ts, lsp/manager.ts, ssh/remote.ts) or
// needed cutTail after (maskAll(x.slice(0, N)): mcp/stdio.ts); maskClip masks whole first. A small lexer finds the calls
// in code only (comments, strings, template text and regular expressions blanked; a template's \${} kept).
/** The source with comments and the insides of string, template and regex literals blanked (a template's ${} kept). */
function codeOnly(src: string): string {
  const out = src.split("");
  const blank = (a: number, b: number) => { for (let k = a; k < b && k < out.length; k++) if (out[k] !== "\n") out[k] = " "; };
  const KW = new Set(["return", "typeof", "case", "in", "of", "void", "delete", "throw", "yield", "await", "else", "do"]);
  const code = (i: number, inExpr: boolean): number => {
    let depth = 0, prev = "";
    while (i < src.length) {
      const c = src[i]!;
      if (c === "/" && src[i + 1] === "/") { const e = src.indexOf("\n", i); const end = e < 0 ? src.length : e; blank(i, end); i = end; continue; }
      if (c === "/" && src[i + 1] === "*") { const e = src.indexOf("*/", i + 2); const end = e < 0 ? src.length : e + 2; blank(i, end); i = end; continue; }
      if (c === '"' || c === "'") { let j = i + 1; while (j < src.length && src[j] !== c && src[j] !== "\n") j += src[j] === "\\" ? 2 : 1; blank(i + 1, j); i = j + 1; prev = c; continue; }
      if (c === "`") { i = tpl(i + 1); prev = "`"; continue; }
      if (c === "/") {
        const word = /([A-Za-z_$][\w$]*)\s*$/.exec(src.slice(Math.max(0, i - 12), i))?.[1];
        if (prev === "" || "(,=:[!&|?{};+-*%<>~^".includes(prev) || (word !== undefined && KW.has(word) && /[A-Za-z_$]/.test(prev))) {
          let j = i + 1, cls = false;
          while (j < src.length && src[j] !== "\n") { if (src[j] === "\\") { j += 2; continue; } if (src[j] === "[") cls = true; else if (src[j] === "]") cls = false; else if (src[j] === "/" && !cls) break; j++; }
          blank(i + 1, j); i = j + 1; prev = "/"; continue;
        }
      }
      if (c === "{") depth++;
      else if (c === "}") { if (inExpr && depth === 0) return i + 1; depth--; }
      if (!/\s/.test(c)) prev = c;
      i++;
    }
    return i;
  };
  const tpl = (i: number): number => {
    while (i < src.length) {
      if (src[i] === "\\") { blank(i, i + 2); i += 2; continue; }
      if (src[i] === "`") return i + 1;
      if (src[i] === "$" && src[i + 1] === "{") { i = code(i + 2, true); continue; }
      blank(i, i + 1); i++;
    }
    return i;
  };
  code(0, false);
  return out.join("");
}
/** Each maskAll / maskExec call in code: its line, its arguments' code, the code right after it. */
function maskCalls(src: string): { at: number; line: number; fn: string; args: string; after: string; text: string }[] {
  const code = codeOnly(src);
  const out: { at: number; line: number; fn: string; args: string; after: string; text: string }[] = [];
  for (const m of code.matchAll(/\b(maskAll|maskExec)\(/g)) {
    let depth = 0, j = m.index! + m[0].length - 1;
    for (; j < code.length; j++) { if (code[j] === "(") depth++; else if (code[j] === ")" && --depth === 0) break; }
    out.push({ at: m.index!, line: code.slice(0, m.index).split("\n").length, fn: m[1]!, args: code.slice(m.index! + m[0].length, j), after: code.slice(j + 1, j + 400), text: src.slice(m.index!, j + 1) });
  }
  return out;
}
/** The chain right after a call: .replace(...), .trim() and the like, then whether .slice( follows. */
function slicedAfter(after: string): boolean {
  let s = after;
  for (;;) {
    const m = /^\s*\.(replace|replaceAll|trim|trimStart|trimEnd)\(/.exec(s);
    if (!m) break;
    let depth = 0, j = m[0].length - 1;
    for (; j < s.length; j++) { if (s[j] === "(") depth++; else if (s[j] === ")" && --depth === 0) break; }
    s = s.slice(j + 1);
  }
  return /^\s*\.slice\(/.test(s);
}
const srcFiles = () => (readdirSync(join(ROOT, "src"), { recursive: true }) as string[]).filter((f) => f.endsWith(".ts")).sort();

// Stage 5.6r (D297): errLine, an error's message for a line (the review's 48-odd copies of
// maskAll(String(e?.message ?? e)).slice(0, N)): masked whole, cut where it splits no marker.
describe("Stage 5.6r: errLine", () => {
  const M = require("../src/mask.ts");
  const S = "p6.clip.secret.0a1b.zz9.qq";
  registerSecret(S);
  test("200 by default, a marker at the cut left out whole; another length; exec level; not an Error", () => {
    const e = new Error(`${"e".repeat(195)} ${S} tail`);
    expect(maskAll(String(e?.message ?? e)).slice(0, 200)).toEndWith(" [RED"); // what the copies wrote
    expect(M.errLine(e)).toBe(`${"e".repeat(195)} `);
    expect(M.errLine(e, 300)).toBe(`${"e".repeat(195)} [REDACTED] tail`);
    const key = "sk-proj-testfixture0000000000000000";
    expect([M.errLine(new Error(`k ${key} ${S}`), 300, { exec: true }), M.errLine(new Error(`k ${key}`))]).toEqual([`k ${key} [REDACTED]`, "k [REDACTED]"]);
    expect([M.errLine("plain"), M.errLine(undefined), M.errLine({ message: 42 })]).toEqual(["plain", "undefined", "42"]);
  });
});

// Stage 5.6q's security review (before its commit): cases where the cut-first step or the cut marks could show what
// masking the whole hides. Each failed on 5.6p's maskClip.
describe("Stage 5.6q: maskClip's cut first and cut marks keep what masking whole hides", () => {
  const M = require("../src/mask.ts");
  const S = "p6.clip.secret.0a1b.zz9.qq";
  registerSecret(S);
  test("a kept end cut first not right after a scheme glued to a known secret (masking makes \"<known>Bearer\" a scheme)", () => {
    const K = "glueSecretValue0123456789X", S2 = "p6.other.secret.value.0001";
    registerSecret(K); registerSecret(S2);
    const cred = `Cr3d${"x".repeat(52)}9Zz0`; // only Bearer's pattern hides it
    const tail = ` ${cred} ${`${S2} `.repeat(179)}`;
    const ring = `${"Q".repeat(8192 - tail.length - K.length - 6)}${K}Bearer${tail}`;
    expect(maskAll(ring)).not.toContain("9Zz0");
    for (const cut of [undefined, "end"] as const) expect(M.maskClip(ring, 2000, { end: true, cut })).not.toContain("9Zz0");
  });
  test("a known secret holding whitespace cut off at the end or the start: the marks see all of it, also past a cut first", () => {
    const PEM = `-----BEGIN TEST KEY 5.6q-----\n${"MIIBVgIBADANBgkqhkiG9w0BAQEFAASCAUAwggE8AgEAAkEA\n".repeat(30)}-----END TEST KEY-----`;
    registerSecret(PEM);
    const r = M.maskClip(`${"Q".repeat(5000)}${PEM.slice(0, 600)}`, 300, { end: true, cut: "end" });
    expect([r.includes("MIIBVgIB"), r.endsWith("[CUT-REDACTED]")]).toEqual([false, true]);
    const h = M.maskClip(`${PEM.slice(200)} ${"Z".repeat(6000)}`, 300, { cut: "start" });
    expect([h.includes("MIIBVgIB"), h.startsWith("[CUT-REDACTED] ZZZ")]).toEqual([false, true]);
  });
  test("the marks judge a known secret before the patterns (a key inside it would hide that it is one)", () => {
    const K = "user=svc sk-proj-5qABCDEFGHIJKLMNOPQRSTUV0123456789abcdef pass=hunter2!!";
    registerSecret(K);
    expect(M.maskClip(`${K.slice(3)} next words`, 300, { end: true, cut: "start" })).toBe("[CUT-REDACTED] next words");
    expect(M.maskClip(`first words ${K.slice(0, -4)}`, 300, { end: true, cut: "end" })).toBe("first words [CUT-REDACTED]");
  });
  test("a cut start's fragment is not cut first away from what follows (\"er <credential>\" a few characters over the limit)", () => {
    const cred = `Zq${"k".repeat(40)}9W`, L = `long.known.secret.5.6q.${"v".repeat(393)}`;
    registerSecret(L);
    // 2 over the limit for 300 (4396), masked from just after "er" 336 characters: the credential's end in the last 300
    const x = `er ${cred} ${`${L} `.repeat(10)}${"w ".repeat(90)}`;
    expect(x.length).toBe(4398);
    expect(M.maskClip(x, 300, { end: true, cut: "start" })).not.toContain(cred.slice(-6));
    expect(M.maskClip(x, 300, { end: true, cut: "start" }).endsWith(`[REDACTED] ${"w ".repeat(90)}`)).toBe(true);
  });
  test("display marks hide a cut end's last word whole (a key's start, a credential too short for its pattern); exec keeps cutTail", () => {
    const key = `sk-proj-${"Ab3".repeat(17)}`; // 59 characters
    expect(M.maskClip(`ok ${key}`, 2000, { end: true, cut: "end" })).toBe("ok [CUT-REDACTED]");
    expect(M.maskClip(`ok ${key}`, 2000, { end: true, cut: "end", exec: true })).toBe(`ok ${key.slice(0, key.length - 42)}[CUT-REDACTED]`);
    expect(M.maskClip("x Bearer abcdefgh", 2000, { end: true, cut: "end" })).toBe("x Bearer [CUT-REDACTED]");
    expect(M.maskClip("ends with a newline\n", 2000, { end: true, cut: "end" })).toBe("ends with a newline\n");
    expect(M.cutHead("[REDACTED]Bearer abcdefghijklmnop1234 tail").text).toBe("[CUT-REDACTED] tail");
  });
  test("max at or below more's length, NaN and Infinity", () => {
    expect([M.maskClip("abcdef", 2, { more: "…" }), M.maskClip("abcdef", 1, { more: " [...]" }), M.maskClip("abc", NaN), M.maskClip(`a ${S}`, Infinity)]).toEqual(["a…", " ", "", "a [REDACTED]"]);
  });
});

describe("Stage 5.6q: no raw cut inside a masking call (src/)", () => {
  test("the lexer: calls in code and in a template's ${}, not in comments, strings or regular expressions", () => {
    const src = 'a(maskAll(x).slice(0, 2)); // maskAll(y.slice(-1))\nconst s = "maskAll(z)", r = /maskAll\\(/; t = `${maskExec(w.slice(1))} maskAll(q)`;';
    expect(maskCalls(src).map((c) => [c.fn, c.args, slicedAfter(c.after)])).toEqual([["maskAll", "x", true], ["maskExec", "w.slice(1)", false]]);
    expect(codeOnly('x = "a(b"; y = (c)')).toBe('x = "   "; y = (c)');
  });
  test("src/: no .slice( in the arguments of maskAll or maskExec", () => {
    const found: string[] = [];
    let calls = 0;
    for (const f of srcFiles()) {
      if (f === "mask.ts") continue;
      for (const c of maskCalls(readFileSync(join(ROOT, "src", f), "utf8"))) {
        calls++;
        if (/\.slice\(/.test(c.args)) found.push(`src/${f}:${c.line} ${c.text.slice(0, 100)}`);
      }
    }
    expect(calls).toBeGreaterThan(100); // (the lexer sees the calls)
    expect(found).toEqual([]);
  });
});

// Stage 5.6t (D297): no new copy of the old cut. In src/ (mask.ts aside) a masking call is never followed by .slice(
// (after .replace / .trim and the like): maskClip masks, tidies and cuts where no marker or surrogate pair splits, at
// either end (errLine for an error's message). The exceptions are this exact list: a tidy that changes "]" (a report's
// head ends at one) hides the marker from a marker-safe cut, so those two keep their chain.
describe("Stage 5.6t: no mask(...).slice( in src/ (maskClip instead), its exceptions fixed", () => {
  // (Stage 5.9o: waitingOn and whyUnanswered, the two exceptions, now cut by maskClip with `after`)
  const EXCEPTIONS: string[] = [];
  test("every maskAll / maskExec call cut after masking is in the list", () => {
    const found: string[] = [];
    for (const f of srcFiles()) {
      if (f === "mask.ts") continue;
      const src = readFileSync(join(ROOT, "src", f), "utf8");
      for (const c of maskCalls(src)) {
        if (slicedAfter(c.after)) found.push(`src/${f} ${src.slice(c.at, c.at + c.text.length + c.after.indexOf(".slice(")).replace(/\s*\n\s*/g, " ")}`);
      }
    }
    expect(found.sort()).toEqual(EXCEPTIONS);
  });
  test("the chain check: .slice( after the call or after .replace / .trim, not after something else", () => {
    // (on code only, as maskCalls gives it: the literals blanked)
    const after = (code: string) => slicedAfter(codeOnly(code));
    expect([".slice(0, 2)", '.replace(/a(/g, "(").trim().slice(0, 9)', " .trimEnd()\n  .slice(-3)", ".length.slice(1)", '.split("\\n").slice(-1)'].map(after)).toEqual([true, true, true, false, false]);
  });
});

// Stage 5.9m (D327; D297's rest): src/fence.ts's cuts of masked text, oneLine(mask(x), n), clip(mask(x), n) and
// quoted(maskAll(x), n), masked whole first but cut with no regard for markers ("[REDAC…"); PR watch's safeLine also cut
// the raw text at 5 max before its patterns were masked (headSafe), so a pattern secret across that cut showed in part
// when masking shrank what came before. Now maskClip with fence.ts's options (ONE_LINE, CLIPPED, QUOTED): the same
// characters as masking whole, tidying and cutting, but for a marker or a surrogate pair at the cut.
/** Each call of a fence cut (oneLine, pip.ts's fenceOneLine, clip, quoted, attribute) in code, with its first argument's code. */
function fenceCuts(src: string): { line: number; fn: string; first: string; text: string }[] {
  const code = codeOnly(src);
  const out: { line: number; fn: string; first: string; text: string }[] = [];
  for (const m of code.matchAll(/\b(oneLine|fenceOneLine|clip|quoted|attribute)\(/g)) {
    if (/\bfunction\s+$/.test(code.slice(Math.max(0, m.index! - 12), m.index))) continue; // its definition
    let depth = 0, j = m.index! + m[0].length - 1, comma = -1;
    for (; j < code.length; j++) {
      const c = code[j]!;
      if ("([{".includes(c)) depth++;
      else if (")]}".includes(c)) { if (--depth === 0) break; }
      else if (c === "," && depth === 1 && comma < 0) comma = j;
    }
    const start = m.index! + m[0].length;
    out.push({ line: code.slice(0, m.index).split("\n").length, fn: m[1]!, first: code.slice(start, comma < 0 ? j : comma), text: src.slice(m.index!, j + 1).replace(/\s*\n\s*/g, " ") });
  }
  return out;
}
const MASKED_ARG = /\b(maskAll|maskExec|maskSecrets)\(/;
/** Texts dense with secrets (known values, vendor keys, Bearer, URL passwords, JWTs, markers, surrogate pairs, spacing). */
function secretTexts(seed: number, known: string[]) {
  const rnd = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const AN = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";
  const run = (n: number) => Array.from({ length: n }, () => AN[rnd(AN.length)]).join("");
  const piece = () => {
    switch (rnd(36)) {
      case 0: return known[rnd(known.length)]!;
      case 1: return `sk-proj-${run(30 + rnd(20))}`;
      case 2: return `Bearer ${run(14 + rnd(20))}`;
      case 3: return `https://u:${run(6)}.${run(6)}@h.example/x`;
      case 4: return JWT_SAMPLE;
      case 5: return rnd(2) ? "😀" : "𝒳";
      case 6: return "[REDACTED]";
      case 7: return ["“q”", "<b>", "\u200b", "\u0007", "]"][rnd(5)]!;
      default: return ["word", "x", "line", "ok", "é", "--", "a.b", "😀ab", "c𝒳"][rnd(9)]!;
    }
  };
  const space = () => [" ", " ", "\n", "  ", "\t", ""][rnd(6)]!;
  return { rnd, text: (len: number) => { let t = ""; while (t.length < len) t += piece() + space(); return t; } };
}

describe("Stage 5.9m: fence cuts of masked text are maskClip's (ONE_LINE, CLIPPED, QUOTED), no new copy", () => {
  const M = require("../src/mask.ts");
  const F = require("../src/fence.ts");
  const S = "p9.fence.secret.0a1b.zz9.qq";
  registerSecret(S);
  const MARKS = ["[REDACTED]", "[CUT-REDACTED]", "[UNSCANNED]"];

  test("the sites: a marker at the cut is left out whole (webhooks, pip, the mcp section, PR watch)", () => {
    const { payloadText, PAYLOAD_CHARS } = require("../src/webhooks.ts");
    expect(payloadText({ raw: `${"p".repeat(PAYLOAD_CHARS - 6)} ${S}` })).toBe(`${"p".repeat(PAYLOAD_CHARS - 6)} …`); // (was " [RED…")
    expect(require("../src/pip.ts").quoted(`${"a".repeat(115)} ${S}`, 120)).toBe(`“${"a".repeat(115)} …”`);
    const { mcpSectionText, MCP_INSTRUCTIONS_CHARS } = require("../src/mcp/tools.ts");
    expect(mcpSectionText([{ name: "srv", instructions: `${"i".repeat(MCP_INSTRUCTIONS_CHARS - 6)} ${S}` }], { deferred: false, only: false })).toContain(`${"i".repeat(MCP_INSTRUCTIONS_CHARS - 6)} …\n</mcp-server-instructions>`);
    const { describeWatch } = require("../src/pr-watch.ts");
    const w = { repo: "o/r", head: "o/r", number: 7, url: "https://github.com/o/r/pull/7", title: `${"t".repeat(115)} ${S}`, status: "watching", sent: 0, max: 5 };
    expect(describeWatch(w)).toStartWith(`PR #7 “${"t".repeat(115)} …” (`);
  });

  test("PR watch's safeLine: a URL password across its old 5 max raw cut is not shown in part when masking shrank the start", () => {
    const { headSafe } = require("../src/pr-watch.ts");
    const { safeLine } = require("../src/pr-lookup.ts");
    const keys = Array.from({ length: 14 }, (_, i) => `sk-proj-${"Ab3x9Qz7".repeat(8).slice(i % 8, i % 8 + 60)} `).join("");
    const x = `${keys}https://user:pw.secret.value.xyz.longer.part.more@example.com/x`;
    expect(x.indexOf("pw.secret") < 1000 && x.indexOf("@example") > 1000).toBe(true); // across the old cut (max(1000, 5 x 200))
    expect(F.oneLine(maskAll(headSafe(maskExec(x), 1000)), 200)).toContain("user:pw.secret"); // what it showed
    expect(safeLine(x, 200)).toBe(`${"[REDACTED] ".repeat(14)}https://user:[REDACTED]@example.com/x`);
  });

  // Each option set against the chain it replaces (the sites: pip's and mcp's error lines, workflows' node output and
  // error, mcp's log line: ONE_LINE; pip-compact, webhooks, mcp's instructions, descriptions and server text: CLIPPED;
  // PR watch's quoted values: QUOTED; pip's quoted: its own tidy; safeLine: ONE_LINE): the old result was the whole
  // masked and tidied text cut, so the new one differs only where that cut split a marker or a pair.
  test("property: each option set gives the old chain's characters but for a marker or a pair at the cut", () => {
    const { unfence } = F;
    const P = require("../src/pip.ts");
    const { safeLine } = require("../src/pr-lookup.ts");
    const { rnd, text } = secretTexts(59_13, [S, "pass phrase 5.9m two-words"]);
    registerSecret("pass phrase 5.9m two-words");
    const clean = (t: string) => t.replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " ");
    const quoteOf = (line: string) => `“${line.replace(/</g, "‹").replace(/[“”]/g, '"')}”`;
    const pipTidy = (t: string) => t.replace(/[“”]/g, '"').replace(/\s+/g, " ").trim();
    // [name, the old chain, the new call, the whole text masked and tidied, wrap]
    const sets: [string, (x: string, n: number) => string, (x: string, n: number) => string, (x: string) => string, (s: string) => string][] = [
      ["ONE_LINE", (x, n) => F.oneLine(maskAll(x), n), (x, n) => M.maskClip(x, n, F.ONE_LINE), (x) => F.lineTidy(maskAll(x)), (s) => s],
      ["ONE_LINE exec", (x, n) => F.oneLine(maskExec(x), n), (x, n) => M.maskClip(x, n, { ...F.ONE_LINE, exec: true }), (x) => F.lineTidy(maskExec(x)), (s) => s],
      ["CLIPPED", (x, n) => F.clip(maskAll(x), n), (x, n) => M.maskClip(x, n, F.CLIPPED), (x) => maskAll(x).trim(), (s) => s],
      ["CLIPPED exec", (x, n) => F.clip(maskExec(x), n), (x, n) => M.maskClip(x, n, { ...F.CLIPPED, exec: true }), (x) => maskExec(x).trim(), (s) => s],
      ["CLIPPED, patterns on exec (mcp serverText)", (x, n) => F.clip(M.maskSecrets(maskExec(x)).text, n), (x, n) => M.maskClip(x, n, F.CLIPPED), (x) => maskAll(x).trim(), (s) => s],
      ["QUOTED", (x, n) => F.quoted(maskAll(x), n), (x, n) => F.quote(M.maskClip(x, n, F.QUOTED)), (x) => F.lineTidy(clean(maskAll(x))), quoteOf],
      ["pip quoted", (x, n) => `“${unfence(F.oneLine(maskAll(clean(x)).replace(/[“”]/g, '"'), n), P.SESSION_FENCE)}”`, (x, n) => P.quoted(x, n), (x) => pipTidy(maskAll(clean(x))), (s) => `“${unfence(s, P.SESSION_FENCE)}”`],
      // (safeLine's old chain as it was for a text of at most 5 max characters, GitHub's titles; past that see above)
      ["safeLine", (x, n) => F.oneLine(maskAll(x), n), (x, n) => safeLine(x, n), (x) => F.lineTidy(maskAll(x)), (s) => s],
    ];
    for (const [name, old, now, whole, wrap] of sets) {
      const why = { same: 0, marker: 0, pair: 0, other: 0 };
      for (let k = 0; k < 400; k++) {
        const n = 5 + rnd(150);
        const x = text(k % 10 === 0 ? 4400 + rnd(5000) : 10 + rnd(300));
        const full = whole(x), r = now(x, n), o = old(x, n), keep = n - 1;
        // the old chain: the whole cut, "…" where it was cut
        expect(o).toBe(wrap(full.length <= n ? full : `${full.slice(0, keep)}…`));
        let w: keyof typeof why = "other";
        if (r === o) w = "same";
        else if (full.length > n) {
          // where the new cut is, and why it is before the old one
          for (let c = keep - 1; c >= 0; c--) {
            if (r !== wrap(`${full.slice(0, c)}…`)) continue;
            if (MARKS.some((m) => full.startsWith(m, c) && c + m.length > keep)) w = "marker";
            else if (c === keep - 1 && full.charCodeAt(c) >= 0xd800 && full.charCodeAt(c) <= 0xdbff) w = "pair";
            break;
          }
        }
        why[w]++;
        if (w === "other") throw new Error(`${name}, case ${k}: ${JSON.stringify({ n, r, o })}`);
      }
      expect([name, why.other, why.marker > 10, why.same > 200]).toEqual([name, 0, true, true]);
    }
  });

  test("the lexer: the first argument of each fence cut, not its definition, comments or strings", () => {
    const src = 'a(oneLine(maskAll(x), 2)); clip(y, maskExec(z).length); // clip(maskAll(q), 1)\nexport function oneLine(text: string, max: number) {}\nconst t = `${quoted(maskExec(w), 9)} clip(maskAll(v), 3)`; attribute(s ? maskSecrets(t).text : t, 3); fenceOneLine(f(maskAll(g, [1, 2])), 4);';
    expect(fenceCuts(src).map((c) => [c.fn, MASKED_ARG.test(c.first)])).toEqual([["oneLine", true], ["clip", false], ["quoted", true], ["attribute", true], ["fenceOneLine", true]]);
  });

  test("src/: no oneLine, clip, quoted or attribute of masked text (maskClip with ONE_LINE, CLIPPED or QUOTED instead)", () => {
    const found: string[] = [];
    let cuts = 0;
    for (const f of srcFiles()) {
      for (const c of fenceCuts(readFileSync(join(ROOT, "src", f), "utf8"))) {
        cuts++;
        if (MASKED_ARG.test(c.first)) found.push(`src/${f}:${c.line} ${c.text.slice(0, 120)}`);
      }
    }
    expect(cuts).toBeGreaterThan(50); // (the lexer sees the calls)
    expect(found).toEqual([]);
  });
});

// Stage 6.2m (D345; D327's candidate 9, D93.8): PR watch's composeReport cut each value from GitHub raw on its
// exec-masked text first (shown = maskAll(headSafe(maskExec(s), 1000)), the body at 70,000), then quoted / attribute /
// clip / oneLine cut the masked text: a pattern secret across the first cut showed its start when masking shrank what
// came before below the second cut (about 920 characters), and the second split markers ("[REDAC…"). shownValue masks
// whole and cuts by maskClip with fence.ts's options; a value over the cap is still cut first (a huge one costs little)
// and that cut's end marked.
describe("Stage 6.2m: PR watch's report values are maskClip's (shownValue), a raw cut's end marked", () => {
  const M = require("../src/mask.ts");
  const F = require("../src/fence.ts");
  const MARKS = ["[REDACTED]", "[CUT-REDACTED]", "[UNSCANNED]"];
  test("a URL password across the old 1000 cut, after keys that masking shrank: no part of it (before: its start in the title)", () => {
    const { shownValue, headSafe, composeReport } = require("../src/pr-watch.ts");
    const keys = Array.from({ length: 14 }, (_, i) => `sk-proj-${"Ab3x9Qz7".repeat(8).slice(i % 8, i % 8 + 60)} `).join("");
    const title = `${keys}https://user:pw.secret.value.xyz.longer.part.more@example.com/x`;
    expect(title.indexOf("pw.secret") < 1000 && title.indexOf("@example") > 1000).toBe(true);
    expect(F.quoted(maskAll(headSafe(maskExec(title), 1000)), 200)).toContain("user:pw.secret"); // what it showed
    const v = F.quote(shownValue(title, 200, F.QUOTED));
    expect([v.includes("pw.secret"), v.startsWith(`“${"[REDACTED] ".repeat(14)}`)]).toEqual([false, true]);
    // through the report: the title, a check's name, a remark's where and body
    const w = { repo: "o/n", head: "o/n", number: 1, url: "https://github.com/o/n/pull/1", title, branch: "b", base: "main", by: "u", createdAt: 0, taskId: 1, status: "watching", next: 0, sent: 0, max: 10, since: "2026-01-01T00:00:00.000Z", seen: [], lastNewsAt: 0, errors: 0 };
    const r = composeReport(w, { state: "OPEN", title, head: "abc1234def", base: "main", mergeable: "MERGEABLE", checks: [{ name: title, state: "failed" }], remarks: [{ id: "c1", kind: "comment", who: "u", at: 1, text: title, where: title }], ignored: 0 }, [{ name: title, text: "log" }]);
    expect(JSON.stringify(r).includes("pw.secret")).toBe(false);
  });
  test("property: each option set gives the old chain's characters but for a marker or a pair at the cut (values up to the cap)", () => {
    const { shownValue, headSafe } = require("../src/pr-watch.ts");
    const S = "p62m.report.secret.0a1b.zz9";
    registerSecret(S);
    const { rnd, text } = secretTexts(62_13, [S]);
    const old = (x: string, cap: number) => maskAll(headSafe(maskExec(x), cap));
    const sets: [string, (x: string, n: number) => string, (x: string, n: number) => string, (x: string) => string][] = [
      ["quoted", (x, n) => F.quoted(old(x, 1000), n), (x, n) => F.quote(shownValue(x, n, F.QUOTED)), (x) => F.lineTidy(maskAll(x).replace(/\p{Cf}/gu, "").replace(/[\p{Cc}\p{Zl}\p{Zp}]/gu, " "))],
      ["attribute", (x, n) => F.attribute(old(x, 1000), n), (x, n) => shownValue(x, n, F.ATTRIBUTE), (x) => F.lineTidy(maskAll(x).replace(/[<>"\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, " "))],
      ["clip", (x, n) => F.clip(old(x, 70_000), n), (x, n) => shownValue(x, n, F.CLIPPED, 70_000), (x) => maskAll(x).trim()],
      ["oneLine", (x, n) => F.oneLine(old(x, 1000), n), (x, n) => shownValue(x, n, F.ONE_LINE), (x) => F.lineTidy(maskAll(x))],
    ];
    for (const [name, oldChain, now, whole] of sets) {
      const why = { same: 0, marker: 0, pair: 0, other: 0 };
      for (let k = 0; k < 300; k++) {
        const n = 5 + rnd(150);
        const x = text(10 + rnd(900));
        const full = whole(x), r = now(x, n), o = oldChain(x, n), keep = n - 1;
        const wrap = name === "quoted" ? (s: string) => `“${s.replace(/</g, "‹").replace(/[“”]/g, '"')}”` : (s: string) => s;
        let w: keyof typeof why = "other";
        if (r === o) w = "same";
        else if (full.length > n) {
          for (let c = keep - 1; c >= 0; c--) {
            if (r !== wrap(`${full.slice(0, c)}…`)) continue;
            if (MARKS.some((m) => full.startsWith(m, c) && c + m.length > keep)) w = "marker";
            else if (c === keep - 1 && full.charCodeAt(c) >= 0xd800 && full.charCodeAt(c) <= 0xdbff) w = "pair";
            break;
          }
        }
        why[w]++;
        if (w === "other") throw new Error(`${name}, case ${k}: ${JSON.stringify({ n, r, o })}`);
      }
      expect([name, why.other, why.marker > 5, why.same > 150]).toEqual([name, 0, true, true]);
    }
  });
});

// Stage 6.2n (D345; D327's candidate "markers only"): more masked text cut later by a plain slice, so a marker or a
// surrogate pair at the cut split ("[REDAC", "ACTED]", a lone half): !cmd's tail for the model (tailLines), a background
// task's (bgTail), a goal check's (checkTail: "]" stayed), the export's start and end (clipped), a team member's and a
// subagent's answer (teamAnswerText, reportText), PiP's answer part (answerPart), the title request (titleRequest).
// clipMasked's cut instead: the old characters but for the marker or pair at the cut.
describe("Stage 6.2n: more cuts of masked text are clipMasked's (no marker or pair split, else the old bytes)", () => {
  const broken = (s: string) => /[\[\]]|ACTED|UNSCAN|REDAC/.test(s.replace(/\[REDACTED\]|\[CUT-REDACTED\]|\[UNSCANNED\]/g, ""))
    || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/.test(s);
  test("property: each site against its old slice, over masked texts dense with markers and pairs", () => {
    const { tailLines } = require("../src/shell.ts");
    const { bgTail } = require("../src/background.ts");
    const { checkTail, TAIL_CHARS } = require("../src/goals.ts");
    const { clipped, EXPORT_MAX_OUTPUT } = require("../src/export.ts");
    const { teamAnswerText } = require("../src/teams.ts");
    const { reportText } = require("../src/subagents.ts");
    const { answerPart } = require("../src/pip.ts");
    const { titleRequest } = require("../src/titles.ts");
    let seed = 62_14;
    const rnd = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
    const PIECES = ["[REDACTED]", "[CUT-REDACTED]", "[UNSCANNED]", "😀", "𝒳", "word", "x", "line", "ok", "é", "a.b", "😀ab"];
    const text = (len: number) => { let t = ""; while (t.length < len) t += PIECES[rnd(PIECES.length)]! + [" ", "", "\n", "  "][rnd(4)]!; return t; };
    const half = EXPORT_MAX_OUTPUT / 2;
    const chars = (n: number) => `${n} character${n === 1 ? "" : "s"}`;
    // [name, the old code, the new site, a length to cut around]
    const sites: [string, (x: string) => string, (x: string) => string, number][] = [
      ["tailLines", (x) => { const t = x.slice(-200), nl = t.indexOf("\n"); return nl >= 0 && nl < t.length - 1 ? t.slice(nl + 1) : t; }, (x) => tailLines(x, 200).text, 200],
      ["tailLines one line", (x) => x.replace(/\n/g, " ").slice(-200), (x) => tailLines(x.replace(/\n/g, " "), 200).text, 200],
      ["bgTail one line", (x) => x.replace(/\n/g, " ").replace(/\s+$/, "").slice(-150), (x) => bgTail(x.replace(/\n/g, " "), 150).text, 150],
      ["checkTail", (x) => { let t = maskExec(x).trim(); if (t.length > TAIL_CHARS) t = t.slice(-TAIL_CHARS).replace(/^[A-Za-z0-9_-]+/, "").replace(/^\s+/, ""); return t; }, (x) => checkTail(x), TAIL_CHARS],
      ["clipped", (x) => `${x.slice(0, half)}\n… ${x.length - EXPORT_MAX_OUTPUT} characters left out …\n${x.slice(-half)}`, (x) => clipped(x), EXPORT_MAX_OUTPUT],
      // (Stage 10.9h, D543: the first 3,000 and the rest of the cap from the end, a line between)
      ["teamAnswerText", (x) => { const t = x.trim(); return `${t.slice(0, 3000)}\n… (${chars(t.length - 6000)} left out here: open its session for the rest)\n${t.slice(-3000)}`; }, (x) => /<team-message>\n([\s\S]*)\n<\/team-message>/.exec(teamAnswerText({ name: "m", sessionId: "1", note: "answered" as any, body: x }))?.[1] ?? "", 6000],
      ["reportText", (x) => `${x.slice(0, 3000)}\n… (${chars(x.length - 20_000)} left out here)\n${x.slice(-17_000)}`, (x) => /<subagent-answer>\n([\s\S]*)\n<\/subagent-answer>/.exec(reportText({ name: "c", status: "answered", answer: x }))?.[1] ?? "", 20_000],
      ["answerPart", (x) => { let end = Math.min(x.length, 12_000); if (end < x.length && end > 0 && /[\uD800-\uDBFF]/.test(x.charAt(end - 1))) end -= 1; return x.slice(0, end); }, (x) => answerPart(x, 0, "s").text, 12_000],
      ["titleRequest", (x) => x.trim().slice(0, 3000), (x) => /<message>\n([\s\S]*?)\n<\/message>/.exec(titleRequest(x))?.[1] ?? "", 3000],
    ];
    for (const [name, old, now, n] of sites) {
      const why = { same: 0, marker: 0 };
      for (let k = 0; k < 150; k++) {
        const x = text(n + 1 + rnd(400));
        const o = old(x), r = now(x);
        if (o === r) { why.same++; continue; }
        // a different result: the old cut split a marker or a pair, the new one did not
        expect([name, k, broken(o), broken(r)]).toEqual([name, k, true, false]);
        why.marker++;
      }
      // (tailLines with line breaks drops the cut's first line anyway: a split marker there showed only without one)
      expect([name, why.marker > 5 || name === "tailLines", why.same > 10]).toEqual([name, true, true]);
    }
  });
});

// Stage 5.9n (D327): text masked whole, then cut later by a plain slice: the state's items (masked once through the
// memo; src/transcript.ts clipItems and summarize's error and detail cuts), queue-hold's view, live-now's last words,
// archify's receipt. Nothing masking hid could show (the cut keeps part of the whole masked text), but a marker or a
// surrogate pair at the cut was split ("…[REDA", "CTED] …"). clipMasked is maskClip's cut alone; each site keeps its
// length ("…" after max characters where it had it).
describe("Stage 5.9n: masked text cut later is clipMasked's (no marker or pair split, else the old bytes)", () => {
  const M = require("../src/mask.ts");
  // (the security review) a run failure's detail was cut at 4000 before it was masked (summarize masks the item, the
  // session list's caller runFailureWhy's line): a known value across that cut showed its start
  test("a run failure's detail is masked whole before its 4000 cut", () => {
    const T = require("../src/transcript.ts");
    const K = "run.fail.5-9n.secret.0a1b2c";
    registerSecret(K);
    const live = { runFailure: { reason: "faulted", detail: `${"w ".repeat(1995)}${K} rest` } };
    expect(T.runFailureWhy(live)).toBe(`an internal error stopped it: ${"w ".repeat(1995)}[REDACTED]`); // (before: "… run.fail.5")
    expect(T.runFailureItem(live).detail).toBe(`${"w ".repeat(1995)}[REDACTED]`);
  });
  test("clipItems: a kept end and a kept start with a marker or a pair at the cut", () => {
    const T = require("../src/transcript.ts");
    const N = T.MAX_TOOL_OUTPUT, C = T.MAX_CALL_OUTPUT, H = T.MAX_SUMMARY_SHOWN;
    const items = T.clipItems([
      { type: "tool", output: `[REDACTED]${"y".repeat(N - 5)}`, calls: [{ output: `😀${"c".repeat(C - 1)}` }] },
      { type: "shell", output: `[UNSCANNED]${"s".repeat(N - 3)}` },
      { type: "subagent-report", text: `${"a".repeat(N - 4)}[REDACTED] b` },
      { type: "note", summary: `${"n".repeat(H - 1)}😀 more` },
      { type: "user", queued: true, text: `${"q".repeat(3998)}[CUT-REDACTED]` },
    ]);
    // (before: "CTED]yyy", a lone low surrogate, "ED]sss", "aaa[RED…", "nnn\ud83d…", "qqq[C…")
    expect([items[0].output, items[0].truncated, items[0].calls[0].output, items[1].output, items[1].clipped]).toEqual(["y".repeat(N - 5), true, "c".repeat(C - 1), "s".repeat(N - 3), true]);
    expect([items[2].text, items[2].clipped, items[3].summary, items[4].text]).toEqual([`${"a".repeat(N - 4)}…`, true, `${"n".repeat(H - 1)}…`, `${"q".repeat(3998)}…`]);
    // the old bytes where no marker or pair is at the cut: the end, or the start and "…" (max + 1 characters)
    const plain = T.clipItems([{ type: "tool", output: `z${"y".repeat(N)}` }, { type: "pr-event", text: `${"p".repeat(N)}xyz` }]);
    expect([plain[0].output, plain[1].text]).toEqual(["y".repeat(N), `${"p".repeat(N)}…`]);
  });

  test("summarize: the compaction's and the retry's error and a run failure's detail", () => {
    const T = require("../src/transcript.ts");
    const e = (n: number) => `${"e".repeat(n - 4)}[REDACTED] after`;
    const live = { compactionFailure: { taskId: 3, trigger: "auto", error: e(300) }, compactions: [], generation: { retry: { at: 1, error: e(T.MAX_RETRY_ERROR) }, attempt: 1 } };
    const s = T.summarize({ entries: [], docs: { "pi.live": live } }, { now: () => 1 });
    expect([s.compactionFailure.error, s.live.retry.error]).toEqual(["e".repeat(296), "e".repeat(T.MAX_RETRY_ERROR - 4)]); // (before: "…[RED")
    const f = T.summarize({ entries: [], docs: { "pi.live": { runFailure: { reason: "faulted", detail: e(T.RUN_FAILURE_DETAIL) } } } }, {});
    expect(f.items.find((i: any) => i.type === "run-failure").detail).toBe("e".repeat(T.RUN_FAILURE_DETAIL - 4));
  });

  test("queue-hold's view and live-now's last words", async () => {
    const { createQueueHold, HELD_TEXT_MAX } = require("../src/queue-hold.ts");
    const held = createQueueHold({ agentMessageKind: "agent-message", textOf: (c: unknown) => String(c), edit: () => "not editable" });
    const read = { snapshot: async () => ({ items: [{ key: "k1", mode: "followUp", content: `${"h".repeat(HELD_TEXT_MAX - 3)}[REDACTED]`, entry: {} }] }) };
    expect((await held.view(read, 1))[0].text).toBe(`${"h".repeat(HELD_TEXT_MAX - 3)}…`); // (before: "hhh[RE…")
    const { boardNow } = require("../src/live-now.ts");
    const now = await boardNow({ run: {}, generation: { message: { content: [{ type: "text", text: `start [REDACTED]${" w".repeat(58)}` }] } } }, async () => undefined);
    expect(now).toEqual({ text: `…${" w".repeat(58)}` }); // (before: "…TED] w w …")
  });

  test("clipMasked: either end, more, the lengths maskClip takes; it masks nothing", () => {
    const S = "p9.clipmasked.secret.0a1b.zz";
    registerSecret(S);
    expect([M.clipMasked("abcdef", 4), M.clipMasked("abcdef", 4, { end: true }), M.clipMasked("abcdef", 4, { more: "…" }), M.clipMasked("abcdef", 4, { end: true, more: "…" })]).toEqual(["abcd", "cdef", "abc…", "…def"]);
    expect([M.clipMasked("abc", NaN), M.clipMasked("abc", Infinity), M.clipMasked("abcdef", 1, { more: " [...]" }), M.clipMasked(`x ${S}`, 100)]).toEqual(["", "abc", " ", `x ${S}`]);
    expect([M.clipMasked("ab[REDACTED]", 8), M.clipMasked("[REDACTED]ab", 8, { end: true })]).toEqual(["ab", "ab"]);
    // the old slices' characters, but for a marker or a pair at the cut (left out whole)
    const { rnd, text } = secretTexts(59_14, [S]);
    const why = { same: 0, marker: 0, pair: 0 };
    for (let k = 0; k < 600; k++) {
      const m = maskAll(text(10 + rnd(400))), n = 1 + rnd(300), end = rnd(2) === 1;
      const old = end ? m.slice(-n) : m.slice(0, n), r = M.clipMasked(m, n, { end });
      if (r === old) { why.same++; continue; }
      const at = end ? m.length - r.length : r.length; // where the new cut is
      expect(end ? old.endsWith(r) : old.startsWith(r)).toBe(true);
      const marker = ["[REDACTED]", "[CUT-REDACTED]", "[UNSCANNED]"].some((x) => (end ? m.slice(0, at).endsWith(x) && at - x.length < m.length - n : m.startsWith(x, at) && at + x.length > n));
      const pair = r.length === Math.min(n, m.length) - 1 && (end ? m.charCodeAt(at - 1) >= 0xdc00 && m.charCodeAt(at - 1) <= 0xdfff : m.charCodeAt(at) >= 0xd800 && m.charCodeAt(at) <= 0xdbff);
      expect(marker || pair).toBe(true);
      why[marker ? "marker" : "pair"]++;
    }
    expect([why.same > 300, why.marker > 20, why.pair > 0]).toEqual([true, true, true]);
  });
});

// Stage 5.9o (D327): the two exceptions of 5.6t. Their tidy changed the markers' "]" (a report's head and a stall
// notice end at one), so a marker-safe cut could not see them and they kept their own chain ("[REDA" at the cut).
// maskClip's `after` runs on the cut text: the tidy before the cut keeps the markers, the "]" rule comes after.
describe("Stage 5.9o: whyUnanswered and waitingOn cut by maskClip, their \"]\" rule after the cut (no exceptions left)", () => {
  const M = require("../src/mask.ts");
  const S = "p9.after.secret.0a1b.zz9.qq";
  registerSecret(S);
  test("a marker at the cut is left out whole; \"]\" still goes; `after` runs on the cut text", () => {
    const { whyUnanswered } = require("../src/subagents.ts");
    const { waitingOn } = require("../src/stall.ts");
    expect(whyUnanswered("error", `${"e".repeat(195)} ${S} tail`)).toBe(`${"e".repeat(195)} `); // (before: " [RED")
    expect([whyUnanswered("error", `a]\n b ${S}`), whyUnanswered("error", "  "), whyUnanswered("aborted", "x")]).toEqual(["a) b [REDACTED)", "error", "it was stopped"]);
    const on = (name: string) => waitingOn({ tools: [{ status: "running", name, callId: "c1" }] }).what;
    expect(on(`${"t".repeat(55)} ${S}`)).toBe(`its ${"t".repeat(55)} call`); // (before: " [RED call")
    expect([on("a]b"), on(`x ${S} y`), on(" tool]\n")]).toEqual(["its a b call", "its x [REDACTED y call", "its tool call"]);
    expect(M.maskClip(`${"x".repeat(30)} ${S}`, 20, { more: "…", after: (s: string) => s.toUpperCase() })).toBe(`${"X".repeat(19)}…`);
  });
  test("property: the old chain's characters but for a marker or a pair at the cut (waitingOn: or fewer, where \"]\" and spaces merged)", () => {
    const { whyUnanswered } = require("../src/subagents.ts");
    const { waitingOn } = require("../src/stall.ts");
    const { rnd, text } = secretTexts(59_15, [S]);
    const MARKS = ["[REDACTED]", "[CUT-REDACTED]", "[UNSCANNED]"];
    const why = { same: 0, marker: 0, pair: 0, shorter: 0 };
    for (let k = 0; k < 800; k++) {
      const x = text(5 + rnd(k % 2 ? 120 : 400));
      const [old, now, n, full] = k % 2
        ? [maskAll(x).replace(/[\s\]]+/g, " ").trim().slice(0, 60), waitingOn({ tools: [{ status: "running", name: x }] }).what.slice(4, -5), 60, maskAll(x).replace(/\s+/g, " ").trim()]
        : [maskExec(x).replace(/\s+/g, " ").replace(/]/g, ")").trim().slice(0, 200), whyUnanswered("error", x), 200, maskExec(x).replace(/\s+/g, " ").trim()];
      if (x.trim() === "") continue;
      if (now === old) { why.same++; continue; }
      expect(old.startsWith(now)).toBe(true); // a prefix of the old
      // where the new cut is in the text before the "]" rule, and why
      const after = (s: string) => (k % 2 ? s.replace(/[\s\]]+/g, " ").trim() : s.replace(/]/g, ")"));
      const cut = full.length > n ? [...Array(n + 1).keys()].reverse().find((c) => MARKS.some((m) => full.startsWith(m, c) && c + m.length > n)) : undefined;
      if (cut !== undefined && after(full.slice(0, cut)) === now) why.marker++;
      else if (full.length > n && full.charCodeAt(n - 1) >= 0xd800 && full.charCodeAt(n - 1) <= 0xdbff && after(full.slice(0, n - 1)) === now) why.pair++;
      else { expect(k % 2).toBe(1); why.shorter++; }
    }
    expect([why.same > 300, why.marker > 30, why.pair > 0]).toEqual([true, true, true]);
  });
});

// Stage 5.9p (D327; this wave's security review): an MCP result was cut raw (its output limit, its 4 MiB) before the
// agent's afterTool exec-masked it: a known value across the cut showed its start to the model (and a multi-line one
// its first lines at a line cut). The kept head is exec-masked and the cut's fragment hidden (maskClip's cut "end":
// cutTail; a line cut only a known value's start, no run ends there). (src/lsp/tool.ts: tests/lsp.test.ts.)
describe("Stage 5.9p: an MCP result's raw cuts hide the fragment a known value or a token left", () => {
  const K = "mcp.secret.5-9p.0a1b2c3d4e", ML = "mcp-pem-line-one-5.9p-aaaa\nmcp-pem-line-two-5.9p-bbbb";
  registerSecret(K);
  registerSecret(ML);
  const base = { nested: true, server: "docs", tool: "search", maskPatterns: false };
  const textOf = (r: any) => r.output[0].text as string;
  const parts = (o: string, s: string) => Array.from({ length: s.length - 5 }, (_, i) => s.slice(i, i + 6)).filter((p) => o.includes(p));
  // (the review of these commits) the same class: a language server's error message, cut at 2000 raw (the lsp tool
  // gives it to the model as it is), and pip's quoted, which cleaned a text (a line break or a tab to a space) before
  // masking it, so a known value holding one no longer matched
  test("an LSP server's error message and pip's quoted value", async () => {
    const { LspClient } = require("../src/lsp/client.ts");
    const client = new LspClient({ write() {}, end() {} }, { onNotify() {}, onRequest() {}, onBroken() {} });
    const asked = client.request("x", {}).then(() => "", (e: Error) => e.message);
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, error: { code: 1, message: `${"e ".repeat(995)}${K} more` } });
    client.data(new TextEncoder().encode(`Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`));
    expect(await asked).toBe(`${"e ".repeat(995)}[REDACTED]`); // (before: "… mcp.secre")
    const { quoted } = require("../src/pip.ts");
    expect([quoted(`title ${ML} end`, 200), parts(quoted(`title ${ML} end`, 200), ML)]).toEqual(["“title [REDACTED] end”", []]);
  });
  test("the output limit's byte cut and line cut, and the raw 4 MiB cut", () => {
    const { convertResult, limitText } = require("../src/mcp/tools.ts");
    const { MCP_LIMITS } = require("../src/mcp/types.ts");
    const bytes = textOf(convertResult({ content: [{ type: "text", text: `${"a ".repeat(450)}${K} tail` }] }, { ...base, maxBytes: 910 }));
    expect([parts(bytes, K), bytes]).toEqual([[], `${"a ".repeat(450)}[CUT-REDACTED]\n[the MCP result was cut here: it is longer than this tool's output limit]`]);
    const lines = textOf(convertResult({ content: [{ type: "text", text: `one\n${ML}\nafter` }] }, { ...base, maxLines: 2 }));
    expect([parts(lines, ML), lines]).toEqual([[], "one\n[CUT-REDACTED]\n[the MCP result was cut here: it is longer than this tool's output limit]"]);
    const raw = textOf(convertResult({ content: [{ type: "text", text: `${"r ".repeat(MCP_LIMITS.rawResultBytes / 2 - 5)}${K}` }] }, base));
    expect([parts(raw.slice(-200), K), raw.endsWith("\n[the MCP result was cut at 4 MiB]"), raw.length > MCP_LIMITS.rawResultBytes - 2000]).toEqual([[], true, true]);
    // (whole lines: a line cut leaves a run ending at it as it is; no cut: the text as it was)
    expect([limitText("a\nb\nc\nd", undefined, 2), limitText("a\nb", 100, 5)]).toEqual(["a\nb\n[the MCP result was cut here: it is longer than this tool's output limit]", "a\nb"]);
  });
});

// Stage 6.2o (D345; D327's candidate "the cost of the known-value loops"): knownEndAt, cutTail and cutLastWord tried every
// length k of every known value (values times their length: with 1000 values of 1.5 KB, rawCutStart took 21 ms, a
// cut-marked maskClip 5 ms; 3000: 59 and 15). Now only the places where the value holds the text's first (last)
// character. The same results: the old loops are the reference, over values and texts of three Greek letters (many
// partial matches; no other known value of this file can match their ends).
describe("Stage 6.2o: the known-value loops try only where the text's end character is, with the old results", () => {
  const M = require("../src/mask.ts");
  let seed = 62_15;
  const rnd = (n: number) => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) % n; };
  const G = "αβγ";
  const greek = (n: number) => Array.from({ length: n }, () => G[rnd(3)]).join("");
  // (at most 42 characters: tests/shell.test.ts "5.9r" is not after this file, but stay short as every test file does)
  const VALS = Array.from({ length: 40 }, () => greek(16 + rnd(27)));
  const refEndAt = (text: string, from = 0) => { let to = from; for (const sec of VALS) for (let k = Math.min(sec.length - 1, text.length); k > to; k--) if (text.startsWith(sec.slice(sec.length - k))) { to = k; break; } return to; };
  const refPrefix = (text: string, over: number) => { let best = over; for (const sec of VALS) for (let k = Math.min(sec.length - 1, text.length); k > best; k--) if (text.endsWith(sec.slice(0, k))) { best = k; break; } return best; };
  test("property: knownEndAt, cutTail and the display cut end (cutLastWord) give the old loops' results", () => {
    for (const v of VALS) M.registerSecret(v, "6.2o loop test value");
    for (let k = 0; k < 3000; k++) {
      // a text that starts with a value's end and ends with a value's start, more often than chance
      const v = VALS[rnd(VALS.length)]!, w = VALS[rnd(VALS.length)]!;
      const x = `${rnd(2) ? v.slice(rnd(v.length)) : ""}${greek(rnd(30))}${rnd(3) ? " " : ""}${greek(rnd(20))}${rnd(2) ? w.slice(0, 1 + rnd(w.length - 1)) : ""}`;
      const m = M.maskExec(x);
      const from = rnd(4) === 0 ? rnd(Math.max(1, m.length)) : 0;
      expect([k, M.knownEndAt(m, from)]).toEqual([k, refEndAt(m, from)]);
      const t = refPrefix(m, 0);
      expect([k, M.cutTail(m).text]).toEqual([k, t ? `${m.slice(0, m.length - t)}[CUT-REDACTED]` : m]);
      const lw = refPrefix(m, /\S*$/.exec(m)![0].length);
      expect([k, M.maskClip(x, Infinity, { cut: "end" })]).toEqual([k, maskAll(lw ? `${m.slice(0, m.length - lw)}[CUT-REDACTED]` : m)]);
    }
  });
});

// Stage 6.2l (D345): an error's message cut raw (String(e?.message ?? e).slice(0, N), e.message.slice(...)) and masked
// later by the log or the route: a known value or a pattern across the cut showed its start. errLine (or maskClip on
// the message) masks whole first. The exception: the remote helper (piayn-remote.mjs runs on the host, without mask.ts;
// its message is spawn's own, about argv[0], and the server masks the command's output whole).
describe("Stage 6.2l: no raw cut of an error's message in src/ (errLine instead)", () => {
  const EXCEPTIONS = ["src/ssh/remote-run.ts"];
  const RAW_MESSAGE_CUT = /\bmessage\b(?:\s*\?\?\s*(?:[\w$.?]+|"[^"\n]*"|'[^'\n]*'))*\s*\)*\s*\.slice\(/g;
  test("the pattern: the message cut after ?? and parentheses, not a name that only holds the word", () => {
    const hits = (s: string) => [...codeOnly(s).matchAll(RAW_MESSAGE_CUT)].length;
    expect([hits("String(e?.message ?? e).slice(0, 2)"), hits("e.message.slice(0, 9)"), hits('String(r?.error?.message ?? r?.error?.code ?? "failed").slice(0, 1)'), hits("errLine(e, 200)"), hits("messages.slice(1)"), hits('"the message".slice(0)')]).toEqual([1, 1, 1, 0, 0, 0]);
  });
  test("src/: every such cut is in the list", () => {
    const found = new Set<string>();
    for (const f of srcFiles()) {
      const code = codeOnly(readFileSync(join(ROOT, "src", f), "utf8"));
      for (const m of code.matchAll(RAW_MESSAGE_CUT)) found.add(`src/${f}`);
    }
    expect([...found].sort()).toEqual(EXCEPTIONS);
  });
});

// (Stage 5.9q) Last in the file: its second test registers 2,500 known values (every later masking call loops over the
// known set: maskClip's cut marks and cut first, cutHead / cutTail; with them the 5.6p property took 3.3 s of the
// default 5 s, and over 5 s under the parallel suite's load).
describe("Stage 5.0c: exact values by one regular expression", () => {
  const { containsKnownSecret, checkSecrets, longestKnownSecret } = require("../src/mask.ts");
  const oldLoop = (text: string, values: string[]) => { let out = text; for (const s of values) if (out.includes(s)) out = out.split(s).join("[REDACTED]"); return out; };
  let seed = 50_3;
  const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
  const CHARS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.*+?^${}()|[]\\/-_~";
  const word = (n: number) => Array.from({ length: n }, () => CHARS[rnd(CHARS.length)]).join("");

  test("disjoint random values (regex characters too): the same text as the old loop; contains / check / longest agree", () => {
    const values = Array.from({ length: 300 }, (_, i) => `k50c${i}#${word(16 + rnd(30))}`); // ("#" + a unique index: disjoint)
    for (const v of values) expect(registerSecret(v)).toBe(true);
    for (let k = 0; k < 200; k++) {
      const parts: string[] = [];
      for (let j = 0; j < 12; j++) parts.push(rnd(3) === 0 ? values[rnd(values.length)]! : word(rnd(40)).replace(/#/g, ""));
      const text = parts.join(rnd(2) ? " " : "");
      const got = maskExec(text);
      expect(got).toBe(oldLoop(text, values));
      expect(containsKnownSecret(text)).toBe(got !== text);
      expect(checkSecrets(text)).toBe(got !== text ? "secret" : "ok");
    }
    expect(longestKnownSecret()).toBeGreaterThanOrEqual(Math.max(...values.map((v) => v.length)));
    expect(maskExec("nothing known here")).toBe("nothing known here");
  });

  test("more values than one expression holds (64 KB of source each): every group masks, in the longest-first order", () => {
    const many = Array.from({ length: 2500 }, (_, i) => `grp50c-${String(i).padStart(4, "0")}-${word(30).replace(/#/g, "")}`); // (about 100 KB)
    for (const v of many) registerSecret(v);
    const text = `a ${many[0]} b ${many[1250]} c ${many[2499]} d`;
    expect(maskExec(text)).toBe("a [REDACTED] b [REDACTED] c [REDACTED] d");
    expect(containsKnownSecret(`x${many[2400]}y`)).toBe(true);
  });

  test("a value inside another and overlapping values: no known value is left, the longer one wins", () => {
    const inner = "inner-5.0c-secret-0042", outer = `outer(${inner})+tail-5.0c`;
    expect(registerSecret(inner)).toBe(true); // registered first: the old loop masked only this part of `outer`
    expect(registerSecret(outer)).toBe(true);
    expect(oldLoop(`x ${outer} y`, [inner, outer])).toBe("x outer([REDACTED])+tail-5.0c y");
    expect(maskExec(`x ${outer} y`)).toBe("x [REDACTED] y");
    expect(maskExec(`x ${inner} y`)).toBe("x [REDACTED] y");
    const a = "overlap-5.0c-AAAA-BBBB", b = "BBBB-CCCC-5.0c-overlap";
    registerSecret(a); registerSecret(b);
    for (const text of [`${a.slice(0, -4)}${b}`, `${a}-${b}`, `${b}${a}`]) {
      const got = maskExec(text);
      for (const v of [inner, outer, a, b]) expect(got.includes(v)).toBe(false);
      expect(maskExec(got)).toBe(got); // nothing more to mask
    }
  });
});
