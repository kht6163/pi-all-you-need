// Waiting out provider limits (Stage 3.9u, D179): what a failed request says (src/limits.ts classify, ported from
// pi-pocket's tests) and what the gate does with it (src/limit-gate.ts): wait (a deferred response, durable in
// pi-durable's poll phase) or fail at once, Retry now, Stop, a restart from the file, Off.
import { describe, expect, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai";
import { isRetryableAssistantError } from "@earendil-works/pi-ai/utils/retry";
import { classify, responseFacts } from "../src/limits.ts";
import { isLimitResend, LIMIT_HANDLE, LimitGate, MANUAL_GAP_MS, refusalText, span } from "../src/limit-gate.ts";
import { limitTuning } from "../src/features/limits.ts";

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
  test("only limit headers are kept from a response, never a key or a token", () => {
    expect(responseFacts(429, new Headers({ authorization: "Bearer secret", "x-api-key": "secret", "Retry-After": "30" }))).toEqual({ status: 429, headers: { "retry-after": "30" } });
  });
  test("a refusal is never retried by pi-durable; the text after a restart's wait is", () => {
    const m = (errorMessage: string): any => ({ role: "assistant", stopReason: "error", errorMessage, content: [] });
    expect(isRetryableAssistantError(m(`${refusalText({ provider: "anthropic", what: "usage" }, "it resets in 3 d")} Provider: 429 rate_limit_error`))).toBe(false);
    expect(span(3 * 86_400_000 + 2 * 3_600_000)).toBe("3 d 2 h");
    expect(limitTuning('{"sliceMs":200,"followMs":[10,20],"x":"no"}')).toEqual({ sliceMs: 200, followMs: [10, 20] });
  });
});

// ---- the gate --------------------------------------------------------------------------------------------------------

type Reply = { error?: string; status?: number; headers?: Record<string, string>; text?: string; words?: number };
/** A fake Models: each streamSimple takes the next scripted reply (an error before content, or a text answer). */
function fakeModels(replies: Reply[]) {
  const calls: any[] = [];
  return {
    calls,
    streamSimple(model: any, context: any, options: any) {
      calls.push({ model, context, options });
      const r = replies.shift() ?? { text: "ok" };
      const s = createAssistantMessageEventStream();
      const base = { role: "assistant", api: model.api, provider: model.provider, model: model.id, usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, timestamp: 0 };
      queueMicrotask(() => {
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

function setup(replies: Reply[], o: { file?: string; hours?: number; partial?: (conv: string, m: any) => Promise<void>; rebuild?: (conv: string) => Promise<any> } = {}) {
  let now = now0;
  const changed: string[][] = [], told: any[] = [];
  const inner = fakeModels(replies);
  const gate = new LimitGate({ now: () => now, random: () => 0.5, log: () => {}, tuning: TUNING, ...(o.file ? { file: o.file } : {}), conversationOf: () => "7", changed: (c) => changed.push(c), longWait: (c, v) => told.push({ c, v }), ...(o.partial ? { partial: o.partial } : {}), ...(o.rebuild ? { rebuild: o.rebuild } : {}) });
  if (o.hours !== undefined) gate.setHours(o.hours);
  const models: any = gate.wrap(inner);
  return { gate, inner, models, changed, told, clock: { get: () => now, set: (t: number) => { now = t; }, add: (ms: number) => { now += ms; } } };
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
