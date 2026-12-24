// Waiting out provider limits (Stage 3.9u, D179): what a failed request says (src/limits.ts classify, ported from
// pi-pocket's tests) and what the gate does with it (src/limit-gate.ts): wait (a deferred response, durable in
// pi-durable's poll phase) or fail at once, Retry now, Stop, a restart from the file, Off.
// Stage 3.9u2 (D188): the header and body shapes Anthropic's and OpenAI's docs show (and pi-pocket recorded), the
// observations of failed responses (names and parsed reset times only), and the owner's simulated limits.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { classify, durationMs, isGatewayLimit, limitLike, messageStatus, resetHeaderAt, responseFacts, serverErrorHint } from "../src/limits.ts";
import { errorHint, HINT_BYTES, HINT_MS, isLimitResend, LIMIT_HANDLE, LimitGate, MANUAL_GAP_MS, parseSimulate, refusalText, SEEN_MAX, SIM_KINDS, simulatedResponse, span } from "../src/limit-gate.ts";
import { createLimits, limitTuning } from "../src/features/limits.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { tmpHome } from "./helpers/env.ts";
import { loadLib, missingKeys, withLocale } from "./helpers/source.ts";

const now0 = Date.parse("2026-10-23T12:00:00Z");
const ask = (message: string, status?: number, headers: Record<string, string> = {}, provider = "p") =>
  classify({ provider, message, now: now0, ...(status === undefined ? {} : { facts: { status, headers } }) });

describe("classify", () => {
  test("what clears with time waits, for the account or the model, until the time the provider gave", () => {
    expect(ask("429 rate_limit_error", 429)).toEqual({ type: "limit", scope: "model", backoff: true, reason: "429 rate_limit_error" });
    expect((ask("429", 429, { "retry-after": "120" }) as any).resetAt).toBe(now0 + 120_000);
    expect((ask("429", 429, { "retry-after-ms": "1500" }) as any).resetAt).toBe(now0 + 1500);
    const claude = ask("429", 429, { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": String(now0 / 1000 + 3600) });
    const chatgpt = ask("You have hit your ChatGPT usage limit. Try again in ~95 min.", undefined, {}, "openai-codex");
    expect([claude, chatgpt].map((c: any) => c.scope)).toEqual(["account", "account"]);
    expect((chatgpt as any).resetAt).toBe(now0 + 95 * 60_000);
    const five = ask("429", 429, { "anthropic-ratelimit-unified-5h-status": "rejected", "anthropic-ratelimit-unified-5h-reset": String(now0 / 1000 + 4 * 3600) });
    const seven = ask("429", 429, { "anthropic-ratelimit-unified-7d-status": "rejected", "anthropic-ratelimit-unified-7d-reset": String(now0 / 1000 + 3 * 86400) });
    const weekly = ask("429", 429, { "x-codex-secondary-used-percent": "100", "x-codex-secondary-window-minutes": "10080", "x-codex-secondary-reset-after-seconds": "86400" });
    expect((five as any).resetAt).toBe(now0 + 4 * 3_600_000);
    expect([five, seven, weekly].map((c: any) => c.long === true)).toEqual([false, true, true]);
    // OpenAI's x-ratelimit-reset-* durations: the exhausted one decides
    expect((ask("429", 429, { "x-ratelimit-reset-requests": "6m0s", "x-ratelimit-remaining-requests": "0", "x-ratelimit-reset-tokens": "20ms" }) as any).resetAt).toBe(now0 + 360_000);
    // anthropic-ratelimit-*-reset dates
    expect((ask("429", 429, { "anthropic-ratelimit-requests-reset": "2026-10-23T12:01:00Z", "anthropic-ratelimit-requests-remaining": "0" }) as any).resetAt).toBe(now0 + 60_000);
  });
  test("throttling, overloads, capacity and reset times in the text", () => {
    for (const text of ["529 overloaded_error", "ThrottlingException: slow down", "slow_down", "model is at capacity", "503 Service Unavailable"]) expect(ask(text).type).toBe("limit");
    expect((ask(`{"error":{"resets_in_seconds": 30}} rate limit`) as any).resetAt).toBe(now0 + 30_000);
    expect((ask(`rate limit; retryDelay: "34s"`) as any).resetAt).toBe(now0 + 34_000);
    expect((ask("429 Too Many Requests: please retry after 2 minutes") as any).resetAt).toBe(now0 + 120_000);
  });
  test("a person's problem, a refused request, a plan limit of days never waits", () => {
    for (const [text, status] of [
      ["insufficient_quota: you exceeded your current quota", undefined], ["OAuth refresh failed for anthropic", undefined],
      ["Monthly usage limit reached. Enable available balance.", undefined], ["400 invalid_request_error: unsupported parameter 'rate_limit'", 400],
      ["409 Conflict: resource already exists", 409], ["400 INVALID_ARGUMENT: contents exceed 500 tokens", undefined],
      ["401 unauthorized", 401], ["402 payment required", 402], ["Weekly usage limit reached", undefined],
      ["subscription_sharing_workplace_individual_usage_limit_exceeded", 429],
    ] as const) expect(ask(text, status).type).toBe("other");
    expect(ask("409 Conflict", 409, { "retry-after": "5" }).type).toBe("limit");
    expect((ask("Weekly usage limit reached", 429, { "retry-after": "60" }) as any).long).toBe(true);
  });
  test("a plan's usage limit without a time is a subscription wait", () => {
    expect((ask("Codex error: The usage limit has been reached") as any).subscription).toBe(true);
  });
  test("a refusal is never retried by pi-durable; the text after a restart's wait is", () => {
    const m = (errorMessage: string): any => ({ role: "assistant", stopReason: "error", errorMessage, content: [] });
    expect(isRetryableAssistantError(m(`${refusalText({ provider: "anthropic", what: "usage" }, "it resets in 3 d")} Provider: 429 rate_limit_error`))).toBe(false);
    expect(span(3 * 86_400_000 + 2 * 3_600_000)).toBe("3 d 2 h");
    expect(limitTuning('{"sliceMs":200,"followMs":[10,20],"x":"no"}')).toEqual({ sliceMs: 200, followMs: [10, 20] });
  });
});

// ---- the gate --------------------------------------------------------------------------------------------------------

type Reply = { error?: string; status?: number; headers?: Record<string, string>; text?: string; words?: number; fetched?: boolean };
/**
 * A fake Models: each streamSimple takes the next scripted reply (an error before content, or a text answer). `fetched`
 * (Stage 6.0b): it asks `options.fetch` first and reads the whole body, as an adapter does (the gate records that fetch).
 */
function fakeModels(replies: Reply[]) {
  const calls: any[] = [];
  return {
    calls,
    streamSimple(model: any, context: any, options: any) {
      calls.push({ model, context, options });
      const r = replies.shift() ?? { text: "ok" };
      const s = createAssistantMessageEventStream();
      const base = { role: "assistant", api: model.api, provider: model.provider, model: model.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: 0 };
      queueMicrotask(async () => {
        if (r.fetched) await (await options.fetch("http://fake.invalid/v1/messages", {})).text();
        if (r.status) options?.onResponse?.({ status: r.status, headers: r.headers ?? {} }, model);
        s.push({ type: "start", partial: { ...base, content: [] } } as any);
        if (r.error !== undefined) {
          const m = { ...base, content: [], stopReason: "error", errorMessage: r.error };
          s.push({ type: "error", reason: "error", error: m } as any);
          s.end(m as any);
        } else if (r.words) {
          // a streamed answer: one word every 40 ms (the gate shows partials at most every 100 ms)
          const m: any = { ...base, content: [{ type: "text", text: "" }], stopReason: "stop" };
          let i = 0;
          const tick = () => {
            if (options?.signal?.aborted) { const a = { ...m, stopReason: "aborted", errorMessage: "Request was aborted" }; s.push({ type: "error", reason: "aborted", error: a } as any); s.end(a); return; }
            if (i === r.words) { s.push({ type: "done", reason: "stop", message: m } as any); s.end(m); return; }
            m.content[0].text += `${i ? " " : ""}w${++i}`;
            s.push({ type: "text_delta", contentIndex: 0, delta: "w", partial: m } as any);
            setTimeout(tick, 40);
          };
          tick();
        } else {
          const m = { ...base, content: [{ type: "text", text: r.text ?? "ok" }], stopReason: "stop" };
          s.push({ type: "text_delta", contentIndex: 0, delta: m.content[0]!.text, partial: m } as any);
          s.push({ type: "done", reason: "stop", message: m } as any);
          s.end(m as any);
        }
      });
      return s;
    },
    async fetchDeferred() { throw new Error("not ours"); },
    async cancelDeferred() {},
  };
}
const MODEL = { provider: "anthropic", id: "claude", api: "faux" };
const CTX = { messages: [{ role: "user", content: "hi", timestamp: 0 }] };
const TUNING = { resetJitterMs: [0, 0] as [number, number], minWaitMs: 1000, sliceMs: 15_000, followMs: [2000, 2000] as [number, number] };

function setup(replies: Reply[], o: { file?: string; hours?: number; partial?: (conv: string, m: any) => Promise<void>; rebuild?: (conv: string) => Promise<any>; tuning?: Record<string, unknown>; conversationOf?: (s: string) => string } = {}) {
  let now = now0;
  const changed: string[][] = [], told: any[] = [], logs: string[] = [];
  const inner = fakeModels(replies);
  const gate = new LimitGate({ now: () => now, random: () => 0.5, log: (...a) => logs.push(a.map(String).join(" ")), tuning: { ...TUNING, ...o.tuning }, ...(o.file ? { file: o.file } : {}), conversationOf: o.conversationOf ?? (() => "7"), changed: (c) => changed.push(c), longWait: (c, v) => told.push({ c, v }), ...(o.partial ? { partial: o.partial } : {}), ...(o.rebuild ? { rebuild: o.rebuild } : {}) });
  if (o.hours !== undefined) gate.setHours(o.hours);
  const models: any = gate.wrap(inner);
  return { gate, inner, models, changed, told, logs, clock: { get: () => now, set: (t: number) => { now = t; }, add: (ms: number) => { now += ms; } } };
}
const run = (models: any, signal?: AbortSignal) => models.streamSimple(MODEL, CTX, { sessionId: "s1", ...(signal ? { signal } : {}) }).result();
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("LimitGate", () => {
  test("a 429 with retry-after waits (a deferred response), polls sleep on, then the request goes again and answers", async () => {
    const g = setup([{ error: "429 rate_limit_error", status: 429, headers: { "retry-after": "60" } }]);
    const first = await run(g.models);
    expect(first.stopReason).toBe("deferred");
    expect(first.deferred.id.startsWith(LIMIT_HANDLE)).toBe(true);
    expect(first.deferred.pollAfterMs).toBe(15_000); // one slice of the 60 s
    await settle();
    expect(g.gate.waitFor("7")).toMatchObject({ provider: "anthropic", name: "Claude", what: "rate", kind: "reset", until: now0 + 60_000, scope: "model", modelId: "claude" });
    expect([...g.gate.waits().keys()]).toEqual(["7"]);
    expect(g.changed.flat()).toContain("7");
    // a poll before the time: deferred again, no request
    g.clock.add(15_000);
    const again = await g.models.fetchDeferred(MODEL, first.deferred, {});
    expect(again.stopReason).toBe("deferred");
    expect(again.deferred.id).toBe(first.deferred.id);
    expect(g.inner.calls.length).toBe(1);
    // its time: the remembered request goes (the same context), answers, and the wait is over
    g.clock.add(46_000);
    const done = await g.models.fetchDeferred(MODEL, first.deferred, {});
    expect(done.stopReason).toBe("stop");
    expect(g.inner.calls.length).toBe(2);
    expect(g.inner.calls[1].context).toBe(CTX);
    expect(g.gate.waitFor("7")).toBeUndefined();
    expect(g.gate.gates()).toEqual([]);
  });

  test("a new request meets the closed gate without sending; a canary's content lets the others go", async () => {
    const g = setup([{ error: "429", status: 429, headers: { "retry-after": "10" } }]);
    const a = await run(g.models);
    const b = await run(g.models);
    expect(b.stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(1);
    g.clock.add(11_000);
    const ra = await g.models.fetchDeferred(MODEL, a.deferred, {});
    expect(ra.stopReason).toBe("stop");
    const rb = await g.models.fetchDeferred(MODEL, b.deferred, {});
    expect(rb.stopReason).toBe("stop");
  });

  test("Gemini's per-minute quota waits and is sent again, though pi-ai alone would not retry its text (Stage 13.1l)", async () => {
    const error = gemini429(GEMINI_MINUTE);
    expect(isRetryableAssistantError({ role: "assistant", stopReason: "error", errorMessage: error, content: [] } as any)).toBe(false);
    const g = setup([{ error }, { text: "after" }]);
    const a = await run(g.models);
    expect(a.stopReason).toBe("deferred");
    g.clock.add(60_000);
    expect((await g.models.fetchDeferred(MODEL, a.deferred, {})).stopReason).toBe("stop");
    expect(g.inner.calls.length).toBe(2);
  });

  test("a weekly window, a reset beyond the longest wait, billing and a sign-in fail at once, with the reset time", async () => {
    const week = setup([{ error: "429", status: 429, headers: { "anthropic-ratelimit-unified-7d-status": "rejected", "anthropic-ratelimit-unified-7d-reset": String(now0 / 1000 + 3 * 86400) } }]);
    const w = await run(week.models);
    expect(w.stopReason).toBe("error");
    expect(w.errorMessage).toContain("Claude's usage limit: quota exceeded. Not waiting: it resets in 3 d 0 h (2026-10-26 12:00 UTC), a limit of days");
    expect(isRetryableAssistantError(w)).toBe(false);
    // the gate refuses the next request at once, without sending it
    expect((await run(week.models)).errorMessage).toContain("Not waiting");
    expect(week.inner.calls.length).toBe(1);
    const far = setup([{ error: "429", status: 429, headers: { "retry-after": String(7 * 3600) } }]);
    const f = await run(far.models);
    expect(f.errorMessage).toContain("piayn waits at most 6 h");
    expect(isRetryableAssistantError(f)).toBe(false);
    const bill = setup([{ error: "insufficient_quota: billing", status: 429 }]);
    expect((await run(bill.models)).errorMessage).toBe("insufficient_quota: billing");
    const auth = setup([{ error: "401 authentication_error: OAuth token expired", status: 401 }]);
    expect((await run(auth.models)).errorMessage).toBe("401 authentication_error: OAuth token expired");
  });

  test("a plan limit without a reset time retries about every 15 minutes; a long wait is told once", async () => {
    const g = setup([{ error: "Codex error: The usage limit has been reached" }, { error: "Codex error: The usage limit has been reached" }]);
    const first = await run(g.models);
    await settle();
    expect(g.gate.waitFor("7")).toMatchObject({ what: "usage", kind: "backoff", scope: "account", until: now0 + 15 * 60_000 });
    expect(g.told.length).toBe(1);
    expect(g.told[0]).toMatchObject({ c: "7", v: { name: "Claude" } });
    g.clock.add(15 * 60_000);
    const again = await g.models.fetchDeferred(MODEL, first.deferred, {});
    expect(again.stopReason).toBe("deferred");
    expect(g.gate.waitFor("7")!.until).toBe(now0 + 30 * 60_000);
    expect(g.told.length).toBe(1);
  });

  test("Retry now: the next look sends at once, once per 30 s; Stop forgets the wait", async () => {
    const g = setup([{ error: "429", status: 429, headers: { "retry-after": "600" } }, { error: "429", status: 429, headers: { "retry-after": "600" } }]);
    const first = await run(g.models);
    await settle();
    expect(g.gate.retryNow("8")).toBe("none");
    expect(g.gate.retryNow("7")).toBe("ok");
    expect(g.gate.retryNow("7")).toBe("soon");
    expect(g.gate.waitFor("7")!.retryAt).toBe(now0 + MANUAL_GAP_MS);
    const again = await g.models.fetchDeferred(MODEL, first.deferred, {});
    expect(again.stopReason).toBe("deferred"); // it went, and met the limit again
    expect(g.inner.calls.length).toBe(2);
    expect(g.gate.waitFor("7")!.tries).toBe(1); // a manual try counts toward no cap
    g.clock.add(MANUAL_GAP_MS);
    expect(g.gate.retryNow("7")).toBe("ok");
    await g.models.cancelDeferred(MODEL, first.deferred, {});
    expect(g.gate.waitFor("7")).toBeUndefined();
    // an aborted run's request ends aborted
    const ac = new AbortController();
    ac.abort();
    expect((await run(g.models, ac.signal)).stopReason).toBe("aborted");
  });

  test("the waited answer streams: its partials are shown (at most every 100 ms, the last before it is done); Stop mid-answer ends it", async () => {
    const shown: { conv: string; text: string }[] = [];
    let landed = 0;
    const partial = async (conv: string, m: any) => { await Bun.sleep(5); landed++; shown.push({ conv, text: m.content[0].text }); };
    const g = setup([{ error: "429", status: 429, headers: { "retry-after": "60" } }, { words: 8 }, { error: "429", status: 429, headers: { "retry-after": "60" } }, { words: 50 }], { partial });
    const first = await run(g.models);
    await settle();
    g.clock.add(61_000);
    let seenBeforeEnd = 0;
    const p = g.models.fetchDeferred(MODEL, first.deferred, {}).then((m: any) => { seenBeforeEnd = landed; return m; });
    const done = await p;
    expect(done.stopReason).toBe("stop");
    expect(done.content[0].text).toBe("w1 w2 w3 w4 w5 w6 w7 w8");
    expect(shown.length).toBeGreaterThanOrEqual(2); // partials while it streamed (8 words over ~300 ms)
    expect(shown.length).toBeLessThan(8); // throttled
    expect(shown.every((x) => x.conv === "7")).toBe(true);
    expect(seenBeforeEnd).toBe(landed); // every write landed before the answer was handed back
    expect("w1 w2 w3 w4 w5 w6 w7 w8".startsWith(shown[0]!.text)).toBe(true);
    // Stop while the answer streams: the request ends aborted, no write after it
    const ac = new AbortController();
    const second = await run(g.models);
    await settle();
    g.clock.add(61_000);
    const going = g.models.fetchDeferred(MODEL, second.deferred, { signal: ac.signal });
    await Bun.sleep(150);
    ac.abort();
    const stopped = await going;
    expect(stopped.stopReason).toBe("aborted");
    const after = landed;
    await Bun.sleep(150);
    expect(landed).toBe(after);
    expect(g.gate.gates()).toEqual([]);
  });

  test("a restart keeps the wait: the new gate shows it, sleeps on, then sends the request rebuilt from the conversation, streamed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-limits-"));
    try {
      const file = join(dir, "limits.json");
      const g = setup([{ error: "429", status: 429, headers: { "retry-after": "60" } }], { file, hours: 12 });
      const first = await g.models.streamSimple(MODEL, { messages: [{ role: "user", content: "SECRET-PROMPT", timestamp: 0 }] }, { sessionId: "s1", reasoning: "high" }).result();
      await settle();
      expect(readFileSync(file, "utf8")).not.toContain("SECRET-PROMPT"); // no request text in the file (the thinking level only)
      const shown: string[] = [];
      const rebuilt = { messages: [{ role: "user", content: "hi again", timestamp: 0 }] };
      const asked: string[] = [];
      const h = setup([{ words: 6 }], { file, partial: async (_c, m) => { shown.push(m.content[0].text); }, rebuild: async (conv) => { asked.push(conv); return { context: rebuilt, sessionId: "s1" }; } });
      expect((await h.models.fetchDeferred(MODEL, first.deferred, {})).stopReason).toBe("deferred");
      expect(asked).toEqual([]);
      h.clock.add(61_000);
      const back = await h.models.fetchDeferred(MODEL, first.deferred, {});
      expect(back.stopReason).toBe("stop"); // no error note, no retry of the generation
      expect(asked).toEqual(["7"]);
      expect(h.inner.calls.length).toBe(1);
      expect(h.inner.calls[0].context).toBe(rebuilt);
      expect(h.inner.calls[0].options).toMatchObject({ sessionId: "s1", reasoning: "high" }); // the same thinking level, the same model
      expect(h.inner.calls[0].model).toBe(MODEL);
      expect(shown.length).toBeGreaterThan(0);
      expect(h.gate.gates()).toEqual([]);
      expect(JSON.parse(readFileSync(file, "utf8")).waiters).toEqual([]);
      // a restart while that answer streamed (its gate already opened): the next look sends it once more, not twice
      const k = setup([{ error: "429", status: 429, headers: { "retry-after": "1" } }, { words: 6 }], { file });
      const third = await run(k.models);
      await settle();
      k.clock.add(2_000);
      const streaming = k.models.fetchDeferred(MODEL, third.deferred, {});
      await Bun.sleep(80); // content came: the gate opened, the waiter is still in the file
      const file2 = join(dir, "limits2.json");
      writeFileSync(file2, readFileSync(file));
      expect(k.gate.gates()).toEqual([]);
      await streaming;
      const kept = JSON.parse(readFileSync(file2, "utf8"));
      expect(kept.waiters.length).toBe(1);
      expect(kept.gates).toEqual([]);
      const m = setup([{ words: 2 }], { file: file2, rebuild: async () => ({ context: rebuilt }) });
      m.clock.add(2_000);
      expect((await m.models.fetchDeferred(MODEL, third.deferred, {})).stopReason).toBe("stop");
      expect(m.inner.calls.length).toBe(1);
      expect((await m.models.fetchDeferred(MODEL, third.deferred, {})).stopReason).toBe("error"); // a second look: nothing waits (pi-durable never asks twice)
      expect(m.inner.calls.length).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("(Stage 11.4o, AU1 #4) a sleeping run that looks again and waits on writes the file at most every 5 minutes and tells no view", async () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-limits-"));
    try {
      const file = join(dir, "limits.json");
      const g = setup([{ error: "429", status: 429, headers: { "retry-after": "3600" } }], { file, hours: 12 });
      const first = await run(g.models);
      await settle();
      const seenAt = () => JSON.parse(readFileSync(file, "utf8")).waiters[0].seenAt;
      const view = g.gate.waitFor("7"), pushed = g.changed.length;
      expect(seenAt()).toBe(now0);
      for (let i = 1; i < 20; i++) { // 19 looks, one a slice (15 s): 4 min 45 s
        g.clock.add(15_000);
        expect((await g.models.fetchDeferred(MODEL, first.deferred, {})).stopReason).toBe("deferred");
      }
      expect([g.changed.length - pushed, seenAt()]).toEqual([0, now0]);
      expect(g.gate.waitFor("7")).toEqual(view);
      g.clock.add(15_000); // 5 min since the file had its look: written
      expect((await g.models.fetchDeferred(MODEL, first.deferred, {})).stopReason).toBe("deferred");
      expect([g.changed.length - pushed, seenAt()]).toEqual([0, now0 + 300_000]);
      expect(g.inner.calls.length).toBe(1);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a restart keeps the wait; without a way to rebuild the request it hands it to the generation's retry (a note the transcript hides)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-limits-"));
    try {
      const file = join(dir, "limits.json");
      const g = setup([{ error: "429", status: 429, headers: { "retry-after": "60" } }], { file, hours: 12 });
      const first = await run(g.models);
      await settle();
      expect(statSync(file).mode & 0o777).toBe(0o600);
      expect(readFileSync(file, "utf8")).not.toContain("hi"); // no request text in the file
      const h = setup([], { file });
      expect(h.gate.hours()).toBe(12);
      expect(h.gate.waitFor("7")).toMatchObject({ until: now0 + 60_000 });
      expect((await h.models.fetchDeferred(MODEL, first.deferred, {})).stopReason).toBe("deferred");
      h.clock.add(61_000);
      const back = await h.models.fetchDeferred(MODEL, first.deferred, {});
      expect(back.stopReason).toBe("error");
      expect(isRetryableAssistantError(back)).toBe(true);
      expect(isLimitResend(back)).toBe(true);
      expect(isLimitResend({ stopReason: "error", errorMessage: "429 rate_limit_error" })).toBe(false);
      expect(h.inner.calls.length).toBe(0);
      // the generation's retry sends it as a new request: the due gate lets it go, it answers, the gate opens
      expect((await run(h.models)).stopReason).toBe("stop");
      expect(h.gate.gates()).toEqual([]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("Off: every request goes to the provider as before; turning it off lets a waiting run go", async () => {
    const off = setup([{ error: "429", status: 429, headers: { "retry-after": "60" } }], { hours: 0 });
    expect((await run(off.models)).errorMessage).toBe("429");
    const g = setup([{ error: "429", status: 429, headers: { "retry-after": "60" } }]);
    const first = await run(g.models);
    g.gate.setHours(0);
    expect(g.gate.waitFor("7")).toBeUndefined();
    expect((await g.models.fetchDeferred(MODEL, first.deferred, {})).stopReason).toBe("stop");
    expect(() => g.gate.setHours(5)).toThrow();
  });
});

test("a subagent is reported failed only when the gate gives up, not while it waits (src/subagents.ts modelFailure)", async () => {
  const { modelFailure } = await import("../src/subagents.ts");
  expect(modelFailure("model_error", refusalText({ provider: "anthropic", what: "rate" }, "it resets in 2 d"))).toBe(true);
});

// ---- Stage 3.9u2 (D188): real header and body shapes ----------------------------------------------------------------

/** A failed response as the gate sees it: the headers through responseFacts (a real Headers), then classify. */
const real = (message: string, status: number | undefined, headers: Record<string, string> = {}, provider = "p") =>
  classify({ provider, message, now: now0, ...(status === undefined ? {} : { facts: responseFacts(status, new Headers(headers)) }) }) as any;
const iso = (ms: number) => new Date(now0 + ms).toISOString().replace(/\.000Z$/, "Z");
const epoch = (ms: number) => String((now0 + ms) / 1000);
/** Gemini's 429 in full, its quota's metric line in it (Stage 13.1l). */
const gemini429 = (quotaId: string, limit = 10) => JSON.stringify({ error: { code: 429, message: `You exceeded your current quota, please check your plan and billing details. For more information on this error, head to: https://ai.google.dev/gemini-api/docs/rate-limits. \n* Quota exceeded for metric: generativelanguage.googleapis.com/generate_content_free_tier_requests, limit: ${limit}, model: gemini-2.5-flash\nPlease retry in 34.074824224s.`, status: "RESOURCE_EXHAUSTED", details: [{ "@type": "type.googleapis.com/google.rpc.QuotaFailure", violations: [{ quotaMetric: "generativelanguage.googleapis.com/generate_content_free_tier_requests", quotaId, quotaValue: String(limit) }] }, { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "34s" }] } });
const GEMINI_MINUTE = "GenerateRequestsPerMinutePerProjectPerModel-FreeTier";
const ANTHROPIC_429 = `429 {"type":"error","error":{"type":"rate_limit_error","message":"This request would exceed the rate limit for your organization (x) of 50 requests per minute. For details, refer to: https://docs.claude.com/en/api/rate-limits."},"request_id":"req_011CTest"}`;

describe("real shapes (Anthropic, OpenAI, Codex)", () => {
  test("Anthropic API: retry-after and the requests/tokens/input-tokens/output-tokens -limit/-remaining/-reset headers (RFC 3339)", () => {
    const all = {
      "anthropic-ratelimit-requests-limit": "50", "anthropic-ratelimit-requests-remaining": "0", "anthropic-ratelimit-requests-reset": iso(40_000),
      "anthropic-ratelimit-tokens-limit": "80000", "anthropic-ratelimit-tokens-remaining": "12000", "anthropic-ratelimit-tokens-reset": iso(3_000),
      "anthropic-ratelimit-input-tokens-limit": "40000", "anthropic-ratelimit-input-tokens-remaining": "9000", "anthropic-ratelimit-input-tokens-reset": iso(2_000),
      "anthropic-ratelimit-output-tokens-limit": "8000", "anthropic-ratelimit-output-tokens-remaining": "3000", "anthropic-ratelimit-output-tokens-reset": iso(1_000),
      "request-id": "req_011CTest", "anthropic-organization-id": "org-secret-id",
    };
    // retry-after (seconds) wins
    expect(real(ANTHROPIC_429, 429, { ...all, "retry-after": "30" })).toMatchObject({ type: "limit", scope: "model", resetAt: now0 + 30_000, source: "header", backoff: false });
    // without it, the exhausted window decides (requests: 40 s), not the soonest one
    expect(real(ANTHROPIC_429, 429, all).resetAt).toBe(now0 + 40_000);
    // an exhausted output-tokens window with a fractional RFC 3339 time
    expect(real(ANTHROPIC_429, 429, { "anthropic-ratelimit-output-tokens-remaining": "0", "anthropic-ratelimit-output-tokens-reset": new Date(now0 + 12_500).toISOString().replace("Z", "+00:00") }).resetAt).toBe(now0 + 12_500);
    // nothing but the limit headers is kept: never a key or a token (Stage 11.7q: classify's own test of it folded in here)
    const facts = responseFacts(429, new Headers({ ...all, "Retry-After": "30", authorization: "Bearer secret", "x-api-key": "secret" }));
    expect([facts.status, facts.headers["retry-after"], Object.keys(facts.headers).sort()]).toEqual([429, "30", [...Object.keys(all).filter((k) => k.startsWith("anthropic-ratelimit-")), "retry-after"].sort()]);
  });

  test("Anthropic 529 overloaded_error: no reset time, backoff for the model", () => {
    const v = real(`529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"},"request_id":"req_1"}`, 529, { "x-should-retry": "true" });
    expect(v).toMatchObject({ type: "limit", scope: "model", backoff: true });
    expect(v.subscription).toBeUndefined();
    expect(real("Overloaded", undefined)).toMatchObject({ type: "limit", backoff: true });
  });

  test("Claude subscription: the unified 5-hour / 7-day headers (epoch seconds) and the representative claim", () => {
    const five = real(ANTHROPIC_429, 429, {
      "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": epoch(2 * 3_600_000), "anthropic-ratelimit-unified-representative-claim": "five_hour",
      "anthropic-ratelimit-unified-5h-status": "rejected", "anthropic-ratelimit-unified-5h-reset": epoch(2 * 3_600_000), "anthropic-ratelimit-unified-5h-utilization": "1.02",
      "anthropic-ratelimit-unified-7d-status": "allowed", "anthropic-ratelimit-unified-7d-reset": epoch(4 * 86_400_000), "anthropic-ratelimit-unified-fallback-percentage": "0.5",
    });
    expect(five).toMatchObject({ type: "limit", scope: "account", resetAt: now0 + 2 * 3_600_000, source: "header" });
    expect(five.long).toBeUndefined();
    const week = real(ANTHROPIC_429, 429, { "anthropic-ratelimit-unified-7d-status": "rejected", "anthropic-ratelimit-unified-7d-reset": epoch(3 * 86_400_000), "anthropic-ratelimit-unified-representative-claim": "seven_day_opus" });
    expect(week).toMatchObject({ scope: "model", long: true, resetAt: now0 + 3 * 86_400_000 });
    // only the overall status and the claim (no window status by name): the claim names a window of days
    const claimed = real(ANTHROPIC_429, 429, { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": epoch(86_400_000), "anthropic-ratelimit-unified-representative-claim": "seven_day" });
    expect(claimed).toMatchObject({ scope: "account", long: true });
    // an allowed subscription with a per-minute 429: the plain rate headers decide
    expect(real(ANTHROPIC_429, 429, { "anthropic-ratelimit-unified-status": "allowed", "retry-after": "12" })).toMatchObject({ scope: "model", resetAt: now0 + 12_000 });
  });

  test("OpenAI: x-ratelimit-limit/remaining/reset-requests|tokens with Go durations; the 429 text alone", () => {
    const h = { "x-ratelimit-limit-requests": "60", "x-ratelimit-limit-tokens": "150000", "x-ratelimit-remaining-requests": "59", "x-ratelimit-remaining-tokens": "0", "x-ratelimit-reset-requests": "1s", "x-ratelimit-reset-tokens": "6m0s" };
    expect(real("429 Rate limit reached", 429, h)).toMatchObject({ type: "limit", scope: "model", resetAt: now0 + 360_000, source: "header" });
    expect(real("429", 429, { ...h, "x-ratelimit-reset-tokens": "1m30.5s" }).resetAt).toBe(now0 + 90_500);
    expect(real("429", 429, { ...h, "x-ratelimit-reset-tokens": "20ms" }).resetAt).toBe(now0 + 20);
    // none exhausted: the soonest
    expect(real("429", 429, { ...h, "x-ratelimit-remaining-tokens": "10", "x-ratelimit-reset-tokens": "250µs" }).resetAt).toBe(now0);
    expect(real("429", 429, { "retry-after-ms": "1500", ...h }).resetAt).toBe(now0 + 1500);
    for (const [text, ms] of [["6m0s", 360_000], ["1m30.5s", 90_500], ["1h2m3.5s", 3_723_500], ["20ms", 20], ["1.5s", 1500], ["0s", 0], ["17.2ms", 17], ["250µs", 0], ["900μs", 1], ["2m", 120_000]] as const) expect(durationMs(text)).toBe(ms);
    const tpm = "429 Rate limit reached for gpt-4o in organization org-x on tokens per min (TPM): Limit 30000, Used 30000, Requested 120. Please try again in 1m30.5s. Visit https://platform.openai.com/account/rate-limits to learn more.";
    expect(real(tpm, undefined)).toMatchObject({ type: "limit", resetAt: now0 + 90_500, source: "text" });
    expect(real(tpm.replace("tokens per min (TPM)", "requests per day (RPD)"), undefined)).toMatchObject({ type: "limit", long: true }); // a window of days: the gate fails it
    // OpenAI's insufficient_quota (pi-ai keeps the message, not the code) is billing; Google's per-minute quota in the same words, with a retry time, waits
    expect(real("429 You exceeded your current quota, please check your plan and billing details. For more information on this error, read the docs: https://platform.openai.com/docs/guides/error-codes/api-errors.", 429)).toEqual({ type: "other", why: "billing" });
    expect(real('{"error":{"code":429,"message":"You exceeded your current quota, please check your plan and billing details. Please retry in 53.016342224s.","status":"RESOURCE_EXHAUSTED","details":[{"@type":"type.googleapis.com/google.rpc.RetryInfo","retryDelay":"53s"}]}}', undefined, {}, "google")).toMatchObject({ type: "limit", resetAt: now0 + 53_000 });
    // (Stage 13.1l) the same with its metric line ("Quota exceeded for metric: …"): the minute's waits; the day's, a quota of zero and one with no time do not
    expect(real(gemini429(GEMINI_MINUTE), undefined, {}, "google")).toMatchObject({ type: "limit", scope: "model", resetAt: now0 + 34_000 });
    expect(real(gemini429(GEMINI_MINUTE.replace("Minute", "Day")), undefined, {}, "google")).toEqual({ type: "other", why: "billing" });
    expect(real(gemini429(GEMINI_MINUTE, 0), undefined, {}, "google")).toEqual({ type: "other", why: "billing" });
    expect(real("429 Quota exceeded for metric: generativelanguage.googleapis.com/x, limit: 10", 429, {}, "google")).toEqual({ type: "other", why: "billing" });
    expect(real("429 insufficient_quota: please try again in 20s", 429)).toEqual({ type: "other", why: "billing" });
  });

  test("Codex: usage_limit_reached with resets_in_seconds / resets_at, pi-ai's wording, and the x-codex-* windows", () => {
    const body = `{"error":{"type":"usage_limit_reached","message":"The usage limit has been reached","plan_type":"plus","resets_at":${(now0 + 4_000_000) / 1000},"resets_in_seconds":4000}}`;
    expect(real(body, 429, {}, "openai-codex")).toMatchObject({ type: "limit", scope: "account", resetAt: now0 + 4_000_000, source: "body" });
    expect(real(body.replace(/,"resets_in_seconds":4000/, ""), 429, {}, "openai-codex")).toMatchObject({ resetAt: now0 + 4_000_000, source: "body" });
    expect(real("You have hit your ChatGPT usage limit (plus plan). Try again in ~67 min.", 429, {}, "openai-codex")).toMatchObject({ scope: "account", resetAt: now0 + 67 * 60_000, source: "text" });
    // pi-ai without resets_at: no time, a subscription wait
    expect(real("You have hit your ChatGPT usage limit (pro plan).", 429)).toMatchObject({ scope: "account", backoff: true, subscription: true });
    const windows = { "x-codex-primary-used-percent": "100", "x-codex-primary-window-minutes": "300", "x-codex-primary-reset-after-seconds": "1800", "x-codex-secondary-used-percent": "41", "x-codex-secondary-window-minutes": "10080", "x-codex-secondary-reset-after-seconds": "400000" };
    const five = real("You have hit your ChatGPT usage limit (plus plan). Try again in ~95 min.", 429, windows);
    expect(five).toMatchObject({ scope: "account", resetAt: now0 + 1_800_000, source: "header" });
    expect(five.long).toBeUndefined();
    expect(real("You have hit your ChatGPT usage limit (plus plan).", 429, { ...windows, "x-codex-primary-reset-at": epoch(900_000) }).resetAt).toBe(now0 + 900_000);
    expect(real("usage limit", 429, { ...windows, "x-codex-secondary-used-percent": "100" }).long).toBe(true);
  });

  test("resetHeaderAt: the moment each reset / retry header names; limitLike", () => {
    expect(resetHeaderAt("Retry-After", "30", now0)).toBe(now0 + 30_000);
    expect(resetHeaderAt("retry-after", "Fri, 23 Oct 2026 12:05:00 GMT", now0)).toBe(now0 + 300_000);
    expect(resetHeaderAt("retry-after-ms", "250", now0)).toBe(now0 + 250);
    expect(resetHeaderAt("x-ratelimit-reset-tokens", "6m0s", now0)).toBe(now0 + 360_000);
    expect(resetHeaderAt("anthropic-ratelimit-requests-reset", iso(1000), now0)).toBe(now0 + 1000);
    expect(resetHeaderAt("anthropic-ratelimit-unified-5h-reset", epoch(3_600_000), now0)).toBe(now0 + 3_600_000);
    expect(resetHeaderAt("x-codex-primary-reset-at", epoch(60_000), now0)).toBe(now0 + 60_000);
    expect(resetHeaderAt("x-codex-primary-reset-after-seconds", "90", now0)).toBe(now0 + 90_000);
    for (const [name, value] of [["anthropic-ratelimit-requests-remaining", "0"], ["x-codex-primary-used-percent", "100"], ["retry-after", "soon"], ["x-ratelimit-reset-requests", "later"]]) expect(resetHeaderAt(name!, value!, now0)).toBeUndefined();
    expect([limitLike("You exceeded your current quota"), limitLike("429 Too Many Requests"), limitLike("400 invalid_request_error")]).toEqual([true, true, false]);
  });

  test("each simulated limit reads as the real one would", () => {
    // (Stage 9.5a, D448) a sign-in's own provider: through a gateway (cliproxyapi) each is the model's, below
    const kinds = Object.fromEntries(SIM_KINDS.map((k) => { const r = simulatedResponse(k, 30, now0); return [k, real(r.text, r.status, r.headers, k === "codex" ? "openai-codex" : "anthropic")]; }));
    expect(kinds.rate).toMatchObject({ type: "limit", scope: "model", resetAt: now0 + 30_000, source: "header" });
    expect(kinds["5h"]).toMatchObject({ type: "limit", scope: "account", resetAt: now0 + 30_000, source: "header" });
    expect(kinds["5h"].long).toBeUndefined();
    expect(kinds["7d"]).toMatchObject({ type: "limit", scope: "account", long: true });
    expect(kinds.codex).toMatchObject({ type: "limit", scope: "account", resetAt: now0 + 30_000, source: "header" });
    expect(kinds.overloaded).toMatchObject({ type: "limit", scope: "model", backoff: true });
    expect(parseSimulate("rate:30, codex@12 ,5h:7200,nope,rate:0,overloaded")).toEqual({ sims: [{ kind: "rate", seconds: 30 }, { kind: "codex", seconds: 30, conv: "12" }, { kind: "5h", seconds: 7200 }, { kind: "overloaded", seconds: 30 }], bad: ["nope", "rate:0"] });
    expect(parseSimulate(undefined)).toEqual({ sims: [], bad: [] });
  });
});

describe("observations and simulated limits (Stage 3.9u2)", () => {
  test("a limit is observed once per failed response: header names and reset times only, the decision; logged without the provider's text", async () => {
    const g = setup([{ error: "429 rate_limit_error SECRET-BODY", status: 429, headers: { "retry-after": "60", "x-ratelimit-limit-requests": "777", "x-ratelimit-remaining-requests": "0", "authorization": "Bearer k" } }]);
    await run(g.models);
    const [seen, ...rest] = g.gate.seen();
    expect(rest).toEqual([]);
    expect(seen).toEqual({
      at: now0, provider: "anthropic", modelId: "claude", api: "faux", status: 429,
      headers: ["retry-after", "x-ratelimit-limit-requests", "x-ratelimit-remaining-requests"], resets: [{ name: "retry-after", at: now0 + 60_000 }],
      decision: "wait", until: now0 + 60_000, resetAt: now0 + 60_000, what: "rate", scope: "model", why: "Claude's rate limit (the model), reset from the response headers",
    });
    const line = g.logs.find((l) => l.startsWith("limits: seen "))!;
    expect(line).toBe(`limits: seen anthropic/claude (faux): HTTP 429, headers [retry-after=${new Date(now0 + 60_000).toISOString()}, x-ratelimit-limit-requests, x-ratelimit-remaining-requests] -> wait until ${new Date(now0 + 60_000).toISOString()}: Claude's rate limit (the model), reset from the response headers`);
    expect(JSON.stringify(seen) + line).not.toMatch(/777|SECRET-BODY|Bearer/);
  });

  test("failures it does not wait for are observed only when they look like a limit; a refusal is a fail; kept in the file, at most SEEN_MAX", async () => {
    const dir = mkdtempSync(join(tmpdir(), "piayn-limits-"));
    try {
      const file = join(dir, "limits.json");
      const g = setup([
        { error: "insufficient_quota: you exceeded your current quota", status: 429 },
        { error: "400 invalid_request_error", status: 400 },
        { error: "503 permission denied", status: 503 },
        { error: "429", status: 429, headers: { "anthropic-ratelimit-unified-7d-status": "rejected", "anthropic-ratelimit-unified-7d-reset": String(now0 / 1000 + 3 * 86400) } },
      ], { file });
      for (let i = 0; i < 4; i++) await run(g.models);
      const seen = g.gate.seen();
      expect(seen.map((s) => [s.status, s.decision])).toEqual([[429, "fail"], [503, "fail"], [429, "fail"]]); // not the 400
      expect(seen[0]!.why).toContain("Not waiting: it resets in 3 d 0 h");
      expect(seen[0]).toMatchObject({ what: "usage", scope: "account", resets: [{ name: "anthropic-ratelimit-unified-7d-reset", at: now0 + 3 * 86_400_000 }] });
      expect(seen[1]!.why).toBe("not waited for: sign-in or permission");
      expect(seen[2]!.why).toBe("not waited for: billing");
      const h = setup([], { file });
      expect(h.gate.seen()).toEqual(seen);
      const many = setup(Array.from({ length: SEEN_MAX + 3 }, () => ({ error: "402 payment required: quota", status: 402 })));
      for (let i = 0; i < SEEN_MAX + 3; i++) await run(many.models);
      expect(many.gate.seen().length).toBe(SEEN_MAX);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a simulated limit: the next request of its session is not sent, it waits until the simulated reset, then goes to the provider", async () => {
    const g = setup([{ text: "real answer" }, { text: "other" }]);
    g.gate.simulate("rate", { seconds: 30, conv: "8" }); // another session's: not this one
    expect(g.gate.simulate("5h", { seconds: 30, conv: "7" })).toEqual({ kind: "5h", seconds: 30, conv: "7", armedAt: now0 });
    expect(() => g.gate.simulate("nope" as any)).toThrow();
    expect(() => g.gate.simulate("rate", { seconds: 0 })).toThrow();
    const first = await run(g.models);
    expect(first.stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(0); // the provider was not asked
    expect(g.gate.simulations()).toMatchObject([{ kind: "rate", conv: "8" }]);
    await settle();
    expect(g.gate.waitFor("7")).toMatchObject({ what: "usage", scope: "account", kind: "reset", resetAt: now0 + 30_000, until: now0 + 30_000 });
    expect(g.gate.seen()[0]).toMatchObject({ simulated: "5h", status: 429, decision: "wait", until: now0 + 30_000, api: "faux" });
    expect(g.gate.seen()[0]!.headers).toContain("anthropic-ratelimit-unified-5h-reset");
    expect(g.logs.some((l) => l.includes("simulated limit armed: 5h, 30 s, for session 7's next request"))).toBe(true);
    expect(g.logs.some((l) => l.includes("simulated limit fired: 5h for anthropic/claude (session 7); the provider was not asked"))).toBe(true);
    expect(g.logs.find((l) => l.startsWith("limits: seen "))).toEndWith("(simulated 5h)");
    g.clock.add(31_000);
    const done = await g.models.fetchDeferred(MODEL, first.deferred, {});
    expect(done.stopReason).toBe("stop");
    expect(done.content[0].text).toBe("real answer");
    expect(g.inner.calls.length).toBe(1);
    expect(g.gate.clearSimulations()).toBe(1);
    // any session's: the next request; waiting off keeps it armed
    const off = setup([{ text: "a" }], { hours: 0 });
    off.gate.simulate("overloaded");
    expect((await run(off.models)).stopReason).toBe("stop");
    expect(off.gate.simulations().length).toBe(1);
    off.gate.setHours(6);
    expect((await run(off.models)).stopReason).toBe("deferred");
    expect(off.gate.waitFor("7")).toMatchObject({ what: "overload", kind: "backoff", scope: "model" });
    expect(off.inner.calls.length).toBe(1);
    // the 7-day one fails at once, observed as a fail
    const week = setup([]);
    week.gate.simulate("7d", { seconds: 3 * 86_400 });
    expect((await run(week.models)).errorMessage).toContain("a limit of days");
    expect(week.gate.seen()[0]).toMatchObject({ simulated: "7d", decision: "fail" });
    expect(week.inner.calls.length).toBe(0);
  });

  test("PIAYN_LIMIT_SIMULATE arms at start (createLimits); bad entries are logged", () => {
    const logs: string[] = [];
    const l = createLimits({ file: join(tmpdir(), `piayn-limits-none-${process.pid}`, "limits.json"), log: (...a) => logs.push(a.join(" ")), simulate: "codex:60,bogus" });
    expect(l.gate.simulations()).toMatchObject([{ kind: "codex", seconds: 60 }]);
    expect(logs.some((x) => x.includes("PIAYN_LIMIT_SIMULATE left out: bogus"))).toBe(true);
    expect(createLimits({ file: join(tmpdir(), `piayn-limits-none-${process.pid}`, "limits.json"), log: () => {} }).gate.simulations()).toEqual([]);
  });
});

// ---- Stage 6.0a (D328): a Claude Fable limit holds Fable only (pi-pocket 0.30.1 #370) --------------------------------

describe("Claude Fable limits (Stage 6.0a, D328)", () => {
  const tmp6a = tmpHome("piayn-limits-6a-");
  const AMBIGUOUS = "429 This request would exceed your account's rate limit. Please try again later.";
  const unified = { "anthropic-ratelimit-unified-status": "rejected", "anthropic-ratelimit-unified-reset": epoch(3_600_000) };
  const fable = (message: string, status: number | undefined, headers: Record<string, string>, provider = "anthropic", modelId = "claude-fable-5-2") =>
    classify({ provider, modelId, message, now: now0, ...(status === undefined ? {} : { facts: responseFacts(status, new Headers(headers)) }) }) as any;

  test("a claim that names Fable is the model's, in each window (pi-pocket ea549298)", () => {
    for (const [window, claim, long] of [["unified", "fable", false], ["unified-5h", "five_hour_fable", false], ["unified-7d", "seven_day_fable", true]] as const) {
      const v = fable("429 rate_limit_error", 429, { [`anthropic-ratelimit-${window}-status`]: "rejected", [`anthropic-ratelimit-${window}-reset`]: epoch(3_600_000), "anthropic-ratelimit-unified-representative-claim": claim }, "p", "m");
      expect(v).toMatchObject({ type: "limit", scope: "model", resetAt: now0 + 3_600_000, source: "header", backoff: false });
      expect(v.long === true).toBe(long);
    }
  });

  test("an Anthropic 429 for a Fable model without a shared claim stays on Fable; five_hour / seven_day stay the sign-in's (fa2265f9, 1584cf20)", () => {
    // pi-ai 1.6.1–1.8.0's Fable ids for provider anthropic: claude-fable-5, -5-1, -5-2
    for (const id of ["claude-fable-5", "claude-fable-5-1", "claude-fable-5-2"]) expect(fable(AMBIGUOUS, 429, unified, "anthropic", id).scope).toBe("model");
    for (const claim of ["unknown_window", " five_hour_fable "]) expect(fable(AMBIGUOUS, 429, { ...unified, "anthropic-ratelimit-unified-representative-claim": claim }).scope).toBe("model");
    expect(fable(AMBIGUOUS, 429, { ...unified, "anthropic-ratelimit-unified-representative-claim": "five_hour" })).toMatchObject({ type: "limit", scope: "account", resetAt: now0 + 3_600_000 });
    expect(fable(AMBIGUOUS, 429, { ...unified, "anthropic-ratelimit-unified-representative-claim": "seven_day" })).toMatchObject({ type: "limit", scope: "account", long: true });
    // a named window with no claim stays on Fable too: only a claim makes it shared
    expect(fable(AMBIGUOUS, 429, { "anthropic-ratelimit-unified-5h-status": "rejected" }).scope).toBe("model");
    // another model, another provider, or not a 429: as before (the sign-in's)
    for (const [provider, id, status] of [["anthropic", "claude-opus-5-5", 429], ["other", "claude-fable-5-2", 429], ["anthropic", "claude-fablex", 429], ["anthropic", "claude-fable-5-2", 503]] as const) {
      expect(fable(AMBIGUOUS, status, unified, provider, id)).toMatchObject({ type: "limit", scope: "account" });
    }
  });

  test("the gate: a Fable wait does not hold Opus; an Opus limit of the sign-in still holds the next model", async () => {
    const g = setup([{ error: AMBIGUOUS, status: 429, headers: unified }, { text: "opus answer" }, { error: AMBIGUOUS, status: 429, headers: unified }]);
    const at = (id: string) => ({ provider: "anthropic", id, api: "faux" });
    const ask6 = (id: string) => g.models.streamSimple(at(id), CTX, { sessionId: "s1" }).result();
    expect((await ask6("claude-fable-5-2")).stopReason).toBe("deferred");
    expect(g.gate.gates().map((x) => x.key)).toEqual(["anthropic/claude-fable-5-2"]);
    const opus = await ask6("claude-opus-5-5");
    expect(opus.stopReason).toBe("stop");
    expect(opus.content[0].text).toBe("opus answer");
    expect(g.inner.calls.length).toBe(2);
    // Opus's own 429 of the sign-in: the account gate holds Haiku, which is not sent
    expect((await ask6("claude-opus-5-5")).stopReason).toBe("deferred");
    expect(g.gate.gates().map((x) => x.key).sort()).toEqual(["anthropic", "anthropic/claude-fable-5-2"]);
    expect((await ask6("claude-haiku-4-5")).stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(3);
  });

  test("limits.json version 2: an Anthropic gate of the sign-in kept by version 1 is dropped once, its waiter goes at its next look; other gates stay (3709b4fa)", async () => {
    const file = join(tmp6a, "limits.json");
    const kept = (provider: string) => ({ key: provider, scope: "account", provider, kind: "reset", what: "usage", since: now0, until: now0 + 3_600_000, subscription: true, tries: 1, state: "waiting" });
    const wid = `${LIMIT_HANDLE}old-1`;
    const waiters = [{ id: wid, key: "anthropic", conv: "7", since: now0, tries: 1, seenAt: now0 }, { id: `${LIMIT_HANDLE}old-2`, key: "openai", conv: "8", since: now0, tries: 1, seenAt: now0 }];
    const v1 = JSON.stringify({ version: 1, hours: 12, gates: [kept("anthropic"), kept("openai")], waiters, seen: [] });
    writeFileSync(file, v1);
    const rebuilt = { messages: [{ role: "user", content: "again", timestamp: 0 }] };
    const h = setup([{ text: "fable answer" }], { file, rebuild: async () => ({ context: rebuilt, sessionId: "s1" }) });
    expect(h.gate.hours()).toBe(12);
    expect(h.gate.gates().map((x) => x.provider)).toEqual(["openai"]);
    expect(h.gate.waitFor("7")).toBeUndefined();
    expect(h.gate.waitFor("8")).toMatchObject({ provider: "openai", scope: "account" });
    // the waiter of the dropped gate: its next look sends the request (rebuilt), no wait
    const fableModel = { provider: "anthropic", id: "claude-fable-5-2", api: "faux" };
    const back = await h.models.fetchDeferred(fableModel, { provider: "anthropic", modelId: "claude-fable-5-2", api: "faux", id: wid, pollAfterMs: 1000 }, {});
    expect(back.stopReason).toBe("stop");
    expect(h.inner.calls.length).toBe(1);
    expect(h.inner.calls[0].context).toBe(rebuilt);
    const saved = JSON.parse(readFileSync(file, "utf8"));
    expect(saved.version).toBe(3);
    expect(saved.gates.map((x: any) => x.key)).toEqual(["openai"]);
    expect(saved.waiters.map((x: any) => x.key)).toEqual(["openai"]);
    // version 2 keeps an Anthropic gate of the sign-in (a five_hour claim): dropped once only
    writeFileSync(file, v1.replace('"version":1', '"version":2'));
    expect(setup([], { file }).gate.gates().map((x) => x.provider).sort()).toEqual(["anthropic", "openai"]);
  });
});

// ---- Stage 9.5a (D448): a gateway's usage limit holds one model (pi-pocket #405 4e4035c3, 4bdfb8de) ----------------

describe("gateway limits are the model's (Stage 9.5a, D448)", () => {
  const tmp95 = tmpHome("piayn-limits-95a-");
  const USAGE_429 = `429 {"error":{"type":"usage_limit_reached","message":"The usage limit has been reached","resets_in_seconds":3600}}`;
  const at = (provider: string, modelId: string, message: string, headers: Record<string, string> = {}) =>
    classify({ provider, modelId, message, now: now0, facts: responseFacts(429, new Headers(headers)) }) as any;

  test("classify: a usage limit through cliproxyapi, openrouter, a vendor/model id is the model's; a sign-in's own provider keeps the account", () => {
    for (const [provider, id] of [["cliproxyapi", "gpt-6.2-sol"], ["cliproxyapi", "claude-opus-4-6"], ["openrouter", "anthropic/claude-sonnet"], ["vercel-ai-gateway", "x"], ["cloudflare-ai-gateway", "x"], ["ep-my-gateway", "meta/llama-4"], ["anthropic", "vendor/m"]] as const) {
      expect([provider, id, at(provider, id, USAGE_429)]).toEqual([provider, id, expect.objectContaining({ type: "limit", scope: "model", resetAt: now0 + 3_600_000 })]);
      expect([provider, id, at(provider, id, "429 You have reached your usage limit").scope]).toEqual([provider, id, "model"]);
    }
    // a header that names the whole sign-in: through a gateway still the route's
    expect(at("cliproxyapi", "gpt-6.2-sol", "429 usage_limit_reached", { "x-codex-primary-used-percent": "100", "x-codex-primary-reset-after-seconds": "60" }).scope).toBe("model");
    // an endpoint without a vendor/ id, the sign-ins: the account, as before
    for (const [provider, id] of [["ep-my-gateway", "llama-4"], ["openai-codex", "gpt-6.2-sol"], ["anthropic", "claude-opus-5-5"]] as const) {
      expect([provider, id, at(provider, id, USAGE_429).scope]).toEqual([provider, id, "account"]);
    }
    expect([isGatewayLimit("cliproxyapi"), isGatewayLimit("ep-x", "a/b"), isGatewayLimit("ep-x", "ab"), isGatewayLimit("anthropic")]).toEqual([true, true, false, false]);
  });

  test("the gate: a Codex limit through cliproxyapi does not hold a Claude model there; the same model waits", async () => {
    const g = setup([{ error: USAGE_429, status: 429 }, { text: "claude answer" }]);
    const ask = (id: string) => g.models.streamSimple({ provider: "cliproxyapi", id, api: "faux" }, CTX, { sessionId: "s1" }).result();
    expect((await ask("gpt-6.2-sol")).stopReason).toBe("deferred");
    expect(g.gate.gates().map((x) => x.key)).toEqual(["cliproxyapi/gpt-6.2-sol"]);
    expect(g.gate.waitFor("7")).toMatchObject({ scope: "model", what: "usage", modelId: "gpt-6.2-sol" });
    const claude = await ask("claude-opus-4-6");
    expect([claude.stopReason, claude.content[0].text]).toEqual(["stop", "claude answer"]);
    expect((await ask("gpt-6.2-sol")).stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(2);
  });

  test("limits.json version 3: a gateway's gate of the sign-in kept by version 1 or 2 is dropped once, its waiter goes at its next look; hours, seen and other gates stay", async () => {
    const file = join(tmp95, "limits.json");
    const kept = (provider: string) => ({ key: provider, scope: "account", provider, kind: "reset", what: "usage", since: now0, until: now0 + 3_600_000, subscription: true, tries: 1, state: "waiting" });
    const wid = `${LIMIT_HANDLE}gw-1`;
    const waiters = [{ id: wid, key: "cliproxyapi", conv: "7", since: now0, tries: 1, seenAt: now0 }, { id: `${LIMIT_HANDLE}gw-2`, key: "openai-codex", conv: "8", since: now0, tries: 1, seenAt: now0 }];
    const seen = [{ at: now0, provider: "cliproxyapi", modelId: "gpt-6.2-sol", api: "faux", headers: [], resets: [], decision: "wait", why: "usage", scope: "account" }];
    const v2 = JSON.stringify({ version: 2, hours: 12, gates: [kept("cliproxyapi"), kept("openrouter"), kept("openai-codex")], waiters, seen });
    for (const version of [1, 2]) {
      writeFileSync(file, v2.replace('"version":2', `"version":${version}`));
      const h = setup([{ text: "claude answer" }], { file, rebuild: async () => ({ context: CTX, sessionId: "s1" }) });
      expect([h.gate.hours(), h.gate.gates().map((x) => x.key), h.gate.seen().length]).toEqual([12, ["openai-codex"], 1]);
      expect(h.gate.waitFor("7")).toBeUndefined();
      expect(h.gate.waitFor("8")).toMatchObject({ provider: "openai-codex", scope: "account" });
      const back = await h.models.fetchDeferred({ provider: "cliproxyapi", id: "claude-opus-4-6", api: "faux" }, { provider: "cliproxyapi", modelId: "claude-opus-4-6", api: "faux", id: wid, pollAfterMs: 1000 }, {});
      expect(back.stopReason).toBe("stop");
      const saved = JSON.parse(readFileSync(file, "utf8"));
      expect([saved.version, saved.gates.map((x: any) => x.key), saved.waiters.map((x: any) => x.key)]).toEqual([3, ["openai-codex"], ["openai-codex"]]);
    }
    // version 3 is read as it is (a gateway never saves one of the sign-in again; an odd one stays as written)
    writeFileSync(file, v2.replace('"version":2', '"version":3'));
    expect(setup([], { file }).gate.gates().map((x) => x.key).sort()).toEqual(["cliproxyapi", "openai-codex", "openrouter"]);
  });
});

// ---- Stage 6.0b (D329): a conversation the provider could not continue backs off alone (pi-pocket 0.30.0 #347) ------

describe("a conversation's failure backs off alone (Stage 6.0b, D329)", () => {
  const tmp6b = tmpHome("piayn-limits-6b-");
  /** A model whose adapter takes the recording fetch (the gate reads a copy of a 5xx body). */
  const API = { provider: "anthropic", id: "claude", api: "anthropic-messages" };
  const http = (status: number, body: string) => async () => new Response(body, { status });
  const OWNER = JSON.stringify({ error: { code: "previous_response_owner_unavailable", message: "Private response ID: r123" } });
  const OWNER_TEXT = "502 Previous response owner account is unavailable; retry later.";
  const bySession = (s: string) => (s === "s1" ? "7" : "8");
  const ask6b = (g: ReturnType<typeof setup>, session: string, fetch?: () => Promise<Response>) => g.models.streamSimple(API, CTX, { sessionId: session, ...(fetch ? { fetch } : {}) }).result();

  test("classify: a 5xx about this request's conversation is `request`; the same words in a 4xx, and load, are not (pi-pocket 8da38fdd)", () => {
    for (const message of ["Previous response owner account is unavailable; retry later.", "Invalid conversation ID"]) {
      expect(ask(message, 502, { "retry-after": "30" })).toEqual({ type: "request" });
      expect(ask(message, 400).type).toBe("other");
    }
    for (const [message, status] of [["Bad Gateway", 502], ["conversation service unavailable", 503], ["529 overloaded_error", 529], ["Too many requests", 429]] as const) {
      expect(ask(message, status)).toMatchObject({ type: "limit", scope: "model" });
    }
    // the body's hint (the recording fetch read it) decides when the adapter kept only a message
    expect(classify({ provider: "p", message: "Private response ID: r123", now: now0, facts: { status: 502, headers: {}, hint: "request" } })).toEqual({ type: "request" });
    expect(classify({ provider: "p", message: "Invalid conversation ID", now: now0, facts: { status: 502, headers: {}, hint: "overload" } }).type).toBe("limit");
    // the status at the start of the text (an adapter that takes no fetch)
    expect(ask(`502 ${OWNER}`)).toEqual({ type: "request" });
    expect(ask("HTTP 503: conversation not found")).toEqual({ type: "request" });
    expect(ask(`529 ${OWNER}`).type).toBe("limit");
  });

  test("serverErrorHint and messageStatus: known codes, shapes and words only", () => {
    const j = (error: object) => JSON.stringify({ error });
    for (const code of ["previous_response_not_found", "conversation_not_found", "invalid_previous_response_id", "conversation_owner_account_unavailable", "expired_conversation"]) expect(serverErrorHint(502, j({ code }))).toBe("request");
    expect(serverErrorHint(502, j({ type: "invalid_request_error", param: "previous_response_id", message: "x" }))).toBe("request");
    expect(serverErrorHint(502, j({ type: "invalid_request_error", param: "model", message: "x" }))).toBeUndefined();
    expect(serverErrorHint(502, j({ type: "overloaded_error", code: "conversation_not_found" }))).toBe("overload");
    expect(serverErrorHint(503, "Server is draining: try again")).toBe("restart");
    expect(serverErrorHint(502, "Server is draining")).toBeUndefined(); // a restart is a 503's
    expect(serverErrorHint(503, '{"error":{"type":"overloaded_error"}}')).toBe("overload");
    expect(serverErrorHint(502, "the conversation was long; Bad Gateway")).toBeUndefined();
    for (const [text, status] of [["502 Bad Gateway", 502], ["HTTP 503: x", 503], ["  429 too many", 429], ["404", 404]] as const) expect(messageStatus(text)).toBe(status);
    for (const text of ["5025 bytes", "abc 502", "200 OK", "502x"]) expect(messageStatus(text)).toBeUndefined();
  });

  test("errorHint: a copy of a 5xx body, at most 8 KiB and 1 s; the adapter still reads the whole body; other statuses are not read", async () => {
    const r1 = new Response(OWNER, { status: 502 });
    expect(await errorHint(r1)).toBe("request");
    expect(await r1.text()).toBe(OWNER);
    const big = " ".repeat(HINT_BYTES) + "conversation not found";
    const r2 = new Response(big, { status: 502 });
    expect(await errorHint(r2)).toBeUndefined(); // past 8 KiB: not read further
    expect((await r2.text()).length).toBe(big.length);
    expect(await errorHint(new Response(" ".repeat(HINT_BYTES - 100) + "conversation not found", { status: 502 }))).toBe("request");
    for (const status of [200, 429, 529]) expect(await errorHint(new Response(OWNER, { status }))).toBeUndefined();
    // a body that never ends: the copy is cancelled at the time limit, what was read decides (here: nothing whole)
    const endless = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode('{"error":{"code":"conversation_not_found"')); } });
    const t0 = performance.now();
    expect(await errorHint(new Response(endless, { status: 502 }), { bytes: HINT_BYTES, ms: 200 })).toBeUndefined();
    expect(performance.now() - t0).toBeGreaterThanOrEqual(150); // (it waited for the limit; the test's own timeout bounds it)
    expect([HINT_BYTES, HINT_MS]).toEqual([8192, 1000]);
  });

  test("the gate: session 1's conversation failure backs off alone, never in the file; session 2 on the same model is sent; it gives up after maxTries, not retried (pi-pocket 8da38fdd)", async () => {
    const file = join(tmp6b, "alone.json");
    const g = setup([
      { fetched: true, error: "Private response ID: r123" }, // s1: the 502's body says it (the adapter kept only the message)
      { text: "two" }, // s2
      { error: OWNER_TEXT, status: 502 }, // s1 again, then once more: it gives up
      { error: OWNER_TEXT, status: 502 },
    ], { file, conversationOf: bySession, tuning: { backoffMs: [15_000], maxTries: 2 } });
    const first = await ask6b(g, "s1", http(502, OWNER));
    expect(first.stopReason).toBe("deferred");
    expect(first.deferred.pollAfterMs).toBe(15_000);
    await settle();
    expect(g.gate.waitFor("7")).toMatchObject({ scope: "request", what: "request", kind: "backoff", provider: "anthropic", modelId: "claude", until: now0 + 15_000, tries: 1, probing: false });
    expect(g.gate.gates()).toEqual([]);
    expect([...g.gate.waits().keys()]).toEqual(["7"]);
    expect(g.changed.flat()).toContain("7");
    expect(JSON.parse(readFileSync(file, "utf8")).waiters).toEqual([]);
    expect(g.gate.seen()[0]).toMatchObject({ status: 502, decision: "wait", until: now0 + 15_000, what: "request", scope: "request", why: "Claude could not continue this conversation (this request only), no reset time: backing off" });
    // session 2, the same model: sent and answered
    const second = await ask6b(g, "s2");
    expect(second.stopReason).toBe("stop");
    expect(g.inner.calls.length).toBe(2);
    // session 1's look before its time: deferred again, not sent
    expect((await g.models.fetchDeferred(API, first.deferred, {})).stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(2);
    g.clock.add(15_000);
    expect((await g.models.fetchDeferred(API, first.deferred, {})).stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(3);
    expect(g.gate.waitFor("7")).toMatchObject({ scope: "request", tries: 2, until: now0 + 30_000 });
    // Retry now moves its own time (the try counts: no shared gate to keep from giving up)
    expect(g.gate.retryNow("7")).toBe("ok");
    expect(g.gate.retryNow("7")).toBe("soon");
    const gaveUp = await g.models.fetchDeferred(API, first.deferred, {});
    expect(gaveUp.stopReason).toBe("error");
    expect(gaveUp.errorMessage).toBe(`Claude could not continue this conversation: quota exceeded. Not waiting: it did not clear after 2 tries. Provider: ${OWNER_TEXT}`);
    expect(isRetryableAssistantError(gaveUp)).toBe(false);
    expect(g.inner.calls.length).toBe(4);
    expect(g.gate.waitFor("7")).toBeUndefined();
    expect(g.gate.gates()).toEqual([]);
    expect(g.gate.seen()[0]).toMatchObject({ decision: "fail", scope: "request", what: "request" });
    // a restart while it waits alone: nothing kept, the generation's own retry sends it (a note the transcript hides)
    const k = setup([{ error: OWNER_TEXT, status: 502 }], { file, conversationOf: bySession });
    const third = await ask6b(k, "s1");
    expect(third.stopReason).toBe("deferred");
    const h = setup([], { file, conversationOf: bySession });
    const back = await h.models.fetchDeferred(API, third.deferred, {});
    expect(isLimitResend(back)).toBe(true);
  });

  test("a shared gate's canary that meets a conversation's failure frees the gate for the next waiter, without opening it", async () => {
    const g = setup([
      { error: "529 overloaded_error", status: 529 }, // s1: the model's gate (backoff 15 s)
      { error: OWNER_TEXT, status: 502 }, // s1, the canary after Retry now: its own conversation
      { text: "two" }, // s2: its turn
    ], { conversationOf: bySession });
    const a = await ask6b(g, "s1");
    const b = await ask6b(g, "s2");
    expect([a.stopReason, b.stopReason]).toEqual(["deferred", "deferred"]);
    await settle();
    expect(g.inner.calls.length).toBe(1);
    expect(g.gate.retryNow("7")).toBe("ok");
    expect((await g.models.fetchDeferred(API, a.deferred, {})).stopReason).toBe("deferred");
    expect(g.inner.calls.length).toBe(2);
    expect(g.gate.waitFor("7")).toMatchObject({ scope: "request", what: "request" });
    expect(g.gate.waitFor("8")).toMatchObject({ scope: "model", what: "overload", probing: false });
    expect(g.gate.gates()).toMatchObject([{ key: "anthropic/claude", state: "waiting", waiters: 1 }]); // not opened
    // the next waiter's look: the gate is due, it goes, answers, and the gate opens
    expect((await g.models.fetchDeferred(API, b.deferred, {})).stopReason).toBe("stop");
    expect(g.gate.gates()).toEqual([]);
    expect(g.gate.waitFor("7")).toMatchObject({ scope: "request" });
  });

  test("the words: a restart, server errors, an overload, a timeout, a conflict, the rate; giving up says the same, never the provider's text but to the request that met it (pi-pocket 8da38fdd)", async () => {
    for (const [status, body, again, what, words, headers] of [
      [502, "Bad Gateway: private detail", "Bad Gateway: private detail", "server", "Claude returned server errors", {}],
      [503, "Server is draining: private detail", "Server is draining: private detail", "restart", "Claude is restarting", {}],
      [503, '{"error":{"type":"overloaded_error"}}', '{"error":{"type":"overloaded_error"}}', "overload", "Claude is overloaded", {}],
      [529, "private detail", "private detail", "overload", "Claude is overloaded", {}],
      [429, "private detail", "private detail", "rate", "Claude's rate limit", {}],
      [408, "Request timed out (server_error)", "Request timed out (server_error)", "timeout", "Claude timed out", {}],
      [409, "409 Conflict", "409 Conflict", "conflict", "Claude reported a request conflict", { "retry-after": "5" }],
    ] as const) {
      const g = setup([{ fetched: true, error: body, status, headers }, { error: again, status, headers }], { tuning: { maxTries: 1 } });
      const first = await ask6b(g, "s1", http(status, body));
      expect(first.stopReason).toBe("deferred");
      expect(g.gate.waitFor("7")).toMatchObject({ what });
      g.clock.add(10 * 60_000);
      const failed = await g.models.fetchDeferred(API, first.deferred, {});
      expect(failed.errorMessage).toBe(`${words}: quota exceeded. Not waiting: it did not clear after 1 try. Provider: ${again}`);
      const behind = await ask6b(g, "s1");
      expect(behind.errorMessage).toBe(`${words}: quota exceeded. Not waiting: it did not clear after 1 try.`);
      expect(g.inner.calls.length).toBe(2);
    }
  });

  test("the waiting line's words for each kind, in every language (lib.d/limits.js limitLine); another kind reads as the rate", () => {
    for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
    require("./helpers/i18n.ts");
    const UI = loadLib();
    const kinds = ["usage", "rate", "overload", "restart", "server", "timeout", "conflict", "request"];
    expect(Object.keys(UI.LIMIT_WAIT_KEYS)).toEqual(kinds);
    expect(missingKeys(Object.values(UI.LIMIT_WAIT_KEYS) as string[])).toEqual([]);
    const line = (what: unknown) => UI.limitLine({ until: now0 + 60_000, name: "Claude", what }, now0, 0).what;
    expect(withLocale("en", () => kinds.map(line))).toEqual([
      "Waiting for Claude's usage limit", "Waiting for Claude's rate limit", "Claude is overloaded: waiting", "Claude is restarting: waiting",
      "Claude returned server errors: waiting", "Claude timed out: waiting", "Claude reported a request conflict: waiting",
      "Claude could not continue this conversation: this session waits alone",
    ]);
    for (const loc of I18N_LOCALES) withLocale(loc, () => { for (const k of kinds) expect(line(k)).toContain("Claude"); expect(new Set(kinds.map(line)).size).toBe(kinds.length); });
    for (const odd of ["__proto__", "constructor", 5, undefined]) expect(withLocale("en", () => line(odd))).toBe("Waiting for Claude's rate limit");
  });
});

// ---- Stage 10.4r (D506, design 10.4 §3.6): CLIProxyAPI's pure Codex models on openai-responses ----------------------
// What pi-ai 1.8's Responses stream makes of the proxy's failures (a response.failed event: "<code>: <message>"; an HTTP
// 429 with retry-after; a stream cut before its terminal event), classified as the gate does.
describe("CLIProxyAPI Responses errors (Stage 10.4r)", () => {
  test("usage_limit_reached waits for the plan, a 429 until its retry-after, a cut stream is retried by the generation (no limit)", async () => {
    const { createModels } = await import("@earendil-works/pi-ai/models");
    const { buildCliproxyProvider } = await import("../src/models.ts");
    const ev = (type: string, d: Record<string, unknown>) => `event: ${type}\ndata: ${JSON.stringify({ type, ...d })}\n\n`;
    let answer: () => Response = () => new Response("");
    const srv = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => answer() });
    process.env.PIAYN_LIMITS_RS_KEY = "limits-responses-test-key-0123456789";
    try {
      const reg: any = createModels();
      reg.setProvider(buildCliproxyProvider({ baseUrl: `http://127.0.0.1:${srv.port}/v1`, api: "openai-completions", apiKey: "$PIAYN_LIMITS_RS_KEY", models: [{ id: "gpt-codex", ownedBy: "openai", codex: true, api: "openai-responses", reasoning: true }] }) as any);
      const failed = async () => {
        const r = await reg.streamSimple(reg.getModel("cliproxyapi", "gpt-codex"), { messages: [{ role: "user", content: "hi", timestamp: 0 }] }, { sessionId: "s-lim" }).result();
        return { text: String(r.errorMessage), retryable: isRetryableAssistantError(r) };
      };
      const sse = (body: string) => () => new Response(body, { headers: { "content-type": "text/event-stream" } });
      answer = sse(ev("response.created", { response: { id: "r1", status: "in_progress" } }) + ev("response.failed", { response: { id: "r1", status: "failed", error: { code: "usage_limit_reached", message: "The usage limit has been reached" } } }));
      const usage = await failed();
      expect(usage.text).toBe("usage_limit_reached: The usage limit has been reached");
      expect(real(usage.text, undefined, {}, "cliproxyapi")).toMatchObject({ type: "limit", subscription: true });
      answer = () => Response.json({ error: { message: "Rate limit reached", type: "rate_limit_error" } }, { status: 429, headers: { "retry-after": "30" } });
      const rate = await failed();
      expect(rate.text).toContain("429");
      expect(real(rate.text, 429, { "retry-after": "30" }, "cliproxyapi")).toMatchObject({ type: "limit", resetAt: now0 + 30_000 });
      answer = sse(ev("response.created", { response: { id: "r1", status: "in_progress" } }));
      const cut = await failed();
      expect([cut.text, cut.retryable, real(cut.text, undefined, {}, "cliproxyapi").type]).toEqual(["OpenAI Responses stream ended before a terminal response event", true, "other"]);
    } finally { srv.stop(true); delete process.env.PIAYN_LIMITS_RS_KEY; }
  });
});
