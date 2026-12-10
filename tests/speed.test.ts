// Speed and cache stats (Stage 2.5o; adapted from pi-pocket (MIT) src/server/timing.ts + projection.ts projectStats):
// models.ts timingModels stamps every provider stream's terminal message with piaynTiming (start, first token, end),
// pi-durable stores it with the pi.assistant entry, responseSpeed turns it into TTFT and tokens/s, summarize puts it on
// the answer's item (speed) and, for the running run, on the working line (live.speed). The browser shows it under the
// answer and in the working line (lib.js speedView), and the meter tooltip shows the cache hit rate (meterView). The stub
// model answers; no network. Run:
//   bun test tests/speed.test.ts
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { MIN_STREAM_WINDOW_MS, responseSpeed, TIMING_FIELD, timingModels } from "../src/models.ts";
import { createAssistantMessageEventStream } from "@earendil-works/pi-ai/utils/event-stream";
import { I18N_LOCALES } from "../src/static.ts";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { cssSource, loadLib, withLocale, itemsSource } from "./helpers/source.ts";
import { viewState } from "../src/durable-views.ts";

cleanEnv();
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;

const ROOT = join(import.meta.dir, "..");
const ctx = A.context;
const tmp = tmpHome("piayn-speed-");

const USAGE = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const msg = (extra: any = {}) => ({ role: "assistant", content: [{ type: "text", text: "hi" }], api: "x", provider: "p", model: "m", usage: { ...USAGE, output: 50 }, stopReason: "stop", timestamp: 1, ...extra });

describe("timingModels / responseSpeed", () => {
  // a fake models object whose stream is driven by the test, with a test clock
  function fake(run: (s: any) => Promise<void> | void, opts: { throwSync?: boolean } = {}) {
    return {
      streamSimple(_m: any) {
        if (opts.throwSync) throw new Error("setup failed");
        const s = createAssistantMessageEventStream();
        Promise.resolve().then(() => run(s));
        return s;
      },
      other() { return 42; },
    };
  }
  let clock = 1000;
  const now = () => clock;
  const tick = () => new Promise((r) => setTimeout(r, 0));

  test("stamps start, first token and end on the done message and on result()", async () => {
    const m = msg();
    const models = timingModels(fake(async (s) => {
      // (a tick after each event: the forwarder reads it while the clock still says its time)
      clock = 1100; s.push({ type: "start", partial: { ...m, content: [] } } as any); await tick(); // no content yet: not a first token
      clock = 1300; s.push({ type: "text_delta", contentIndex: 0, delta: "hi", partial: m } as any); await tick();
      clock = 1400; s.push({ type: "text_delta", contentIndex: 0, delta: "!", partial: m } as any); await tick();
      clock = 2300; s.push({ type: "done", reason: "stop", message: m } as any); s.end(m as any);
    }), now);
    clock = 1000;
    expect((models as any).other()).toBe(42); // other members pass through
    const s: any = models.streamSimple({ provider: "p", api: "x", id: "m" });
    const events: any[] = [];
    for await (const e of s) events.push(e);
    const done = events.at(-1);
    expect(done.message[TIMING_FIELD]).toEqual({ startedAt: 1000, firstTokenAt: 1300, endedAt: 2300 });
    const r = await s.result();
    expect(r[TIMING_FIELD]).toEqual({ startedAt: 1000, firstTokenAt: 1300, endedAt: 2300 });
    // 50 tokens over the 1 s after the first token; TTFT 300 ms
    expect(responseSpeed(r)).toEqual({ ttftMs: 300, tokensPerSec: 50, output: 50 });
    // the stamp is plain JSON (pi-durable copies the message)
    expect(JSON.parse(JSON.stringify(r))[TIMING_FIELD]).toEqual(r[TIMING_FIELD]);
  });

  test("a result() object other than the done message is stamped too; an error without content has no first token", async () => {
    const done = msg(), end = msg();
    const a: any = timingModels(fake((s) => { clock = 1500; s.push({ type: "done", reason: "stop", message: done } as any); s.end(end as any); }), now);
    clock = 1000;
    const s1 = a.streamSimple({});
    for await (const _ of s1) { /* drain */ }
    expect((await s1.result())[TIMING_FIELD]).toEqual({ startedAt: 1000, endedAt: 1500 });
    expect(done[TIMING_FIELD]).toEqual({ startedAt: 1000, endedAt: 1500 });
    const err = msg({ content: [], stopReason: "error", errorMessage: "boom" });
    const b: any = timingModels(fake((s) => { s.push({ type: "error", reason: "error", error: err } as any); s.end(err as any); }), now);
    const s2 = b.streamSimple({});
    for await (const _ of s2) { /* drain */ }
    const r2 = await s2.result();
    expect(r2[TIMING_FIELD].firstTokenAt).toBeUndefined();
    expect(responseSpeed(r2)).toBeUndefined();
  });

  test("a stream that breaks ends with an error event (no hang); a synchronous throw still throws", async () => {
    const m = msg();
    // an inner stream whose iteration throws mid-way (a dropped connection without a terminal event)
    const inner = { async *[Symbol.asyncIterator]() { yield { type: "text_delta", partial: m }; throw new Error("socket closed"); }, result: async () => m };
    const wrapped: any = timingModels({ streamSimple: () => inner } as any, now);
    const s = wrapped.streamSimple({ provider: "p", api: "x", id: "m" });
    const events: any[] = [];
    for await (const e of s) events.push(e);
    expect(events.at(-1)).toMatchObject({ type: "error", error: { stopReason: "error", errorMessage: "socket closed", provider: "p" } });
    const { [TIMING_FIELD]: _t, ...error } = events.at(-1).error;
    expect(JSON.stringify(error)).toBe(JSON.stringify({ role: "assistant", content: [], api: "x", provider: "p", model: "m", usage: USAGE, stopReason: "error", errorMessage: "socket closed", timestamp: clock }));
    expect((await s.result())[TIMING_FIELD].firstTokenAt).toBeDefined();
    const sync: any = timingModels(fake(() => {}, { throwSync: true }), now);
    expect(() => sync.streamSimple({})).toThrow("setup failed");
  });

  test("responseSpeed: no stamp, error / aborted, a short window, no output", () => {
    const t = (startedAt: number, firstTokenAt: number | undefined, endedAt: number) => ({ startedAt, endedAt, ...(firstTokenAt !== undefined ? { firstTokenAt } : {}) });
    expect(responseSpeed(msg())).toBeUndefined();
    expect(responseSpeed(undefined)).toBeUndefined();
    expect(responseSpeed(msg({ stopReason: "aborted", [TIMING_FIELD]: t(0, 10, 2000) }))).toBeUndefined();
    expect(responseSpeed(msg({ stopReason: "error", [TIMING_FIELD]: t(0, 10, 2000) }))).toBeUndefined();
    // one buffered flush: a TTFT only
    expect(responseSpeed(msg({ [TIMING_FIELD]: t(0, 800, 800 + MIN_STREAM_WINDOW_MS - 1) }))).toEqual({ ttftMs: 800, output: 50 });
    expect(responseSpeed(msg({ usage: USAGE, [TIMING_FIELD]: t(0, 800, 3000) }))).toEqual({ ttftMs: 800 });
    expect(responseSpeed(msg({ [TIMING_FIELD]: t(0, 100, 3100) }))?.tokensPerSec).toBe(16.7);
    // a clock that went back still gives a non-negative TTFT
    expect(responseSpeed(msg({ [TIMING_FIELD]: t(500, 400, 2000) }))?.ttftMs).toBe(0);
    expect(responseSpeed(msg({ [TIMING_FIELD]: { startedAt: "x" } }))).toBeUndefined();
  });
});

describe("summarize: speed on the answer and on the working line", () => {
  const T = (a: number, f: number, e: number) => ({ [TIMING_FIELD]: { startedAt: a, firstTokenAt: f, endedAt: e } });
  const entries = [
    { id: 1, kind: "pi.user", model: [{ role: "user", content: "hi", timestamp: 1 }] },
    { id: 2, kind: "pi.assistant", byTaskId: 7, model: [msg({ stopReason: "toolUse", content: [{ type: "text", text: "a" }, { type: "text", text: "b" }, { type: "toolCall", id: "c1", name: "bash", arguments: {} }], ...T(0, 500, 2500) })] },
    { id: 3, kind: "pi.tool-result", model: [{ role: "toolResult", toolCallId: "c1", content: [{ type: "text", text: "ok" }], isError: false, timestamp: 2 }] },
    { id: 4, kind: "pi.assistant", byTaskId: 7, model: [msg({ content: [{ type: "toolCall", id: "c2", name: "bash", arguments: {} }], stopReason: "toolUse", usage: { ...USAGE, output: 30 }, ...T(0, 200, 1200) })] },
  ];
  test("the answer's last text carries its speed; the running run's newest answer is the live line's", () => {
    const s: any = A.summarize({ entries, docs: {} });
    const answers = s.items.filter((i: any) => i.type === "assistant");
    expect(answers.map((i: any) => i.speed)).toEqual([undefined, { ttftMs: 500, tokensPerSec: 25, output: 50 }]);
    expect(s.live).toBeUndefined(); // idle: no live block
    const run: any = A.summarize({ entries, docs: { "pi.live": { run: { taskId: 7 } } } }, { now: () => 5 });
    expect(run.live.speed).toEqual({ ttftMs: 200, tokensPerSec: 30, output: 30 }); // the tool-only answer counts too
    // another run's answers are not this one's
    const other: any = A.summarize({ entries, docs: { "pi.live": { run: { taskId: 8 } } } }, { now: () => 5 });
    expect(other.live.speed).toBeUndefined();
    expect(A.runSpeed({ entries, docs: {} })).toBeUndefined();
  });
});

describe("the stub model: a real run stores the timing", () => {
  test("a stored pi.assistant entry has piaynTiming; the state shows its speed; STUB_LONG:<n>@<tps> is paced, without a speed at once (Stage 7.8a)", async () => {
    const dir = join(tmp, "run");
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", modelId: "x", log: () => {} });
    agent.harness.resume();
    try {
      const c: any = await A.createSession(agent, dir);
      await A.sendMessage(c, "STUB_LONG:300@400", { whenBusy: "steer", choose: agent.chooseNext });
      await c.waitForIdle(ctx);
      const v = await viewState(c, ctx);
      const stored = v.value.entries.filter((e: any) => e.kind === "pi.assistant").at(-1);
      const t = stored.model[0][TIMING_FIELD];
      expect(t.startedAt).toBeLessThanOrEqual(t.firstTokenAt);
      expect(t.firstTokenAt).toBeLessThanOrEqual(t.endedAt);
      const s: any = A.summarize(v.value);
      v.dispose?.();
      const ans = s.items.filter((i: any) => i.type === "assistant").at(-1);
      expect(ans.speed.ttftMs).toBeGreaterThanOrEqual(0);
      expect(ans.speed.output).toBeGreaterThan(0);
      expect(ans.speed.tokensPerSec).toBeGreaterThan(0); // 300 paced words take well over 250 ms
      expect(s.live).toBeUndefined();
      // (Stage 7.8a, D408) "@400" paced it though the tests' stub answers at once (PIAYN_STUB_TPS 0, cleanEnv): about
      // 330 tokens at 400 a second; the same request without a speed streams far faster
      expect(process.env.PIAYN_STUB_TPS).toBe("0");
      expect(t.endedAt - t.firstTokenAt).toBeGreaterThan(500);
      await A.sendMessage(c, "STUB_LONG:300", { whenBusy: "steer", choose: agent.chooseNext });
      await c.waitForIdle(ctx);
      const fast = await viewState(c, ctx);
      const ft = fast.value.entries.filter((e: any) => e.kind === "pi.assistant").at(-1).model[0][TIMING_FIELD];
      fast.dispose?.();
      expect(ft.endedAt - ft.firstTokenAt).toBeLessThan((t.endedAt - t.firstTokenAt) / 2);
      // while the run's tool runs, the working line has the speed of its first answer (the tool call), by the run's task
      await A.sendMessage(c, "STUB_BASH:sleep 1", { whenBusy: "steer", choose: agent.chooseNext });
      let live: any;
      for (const end = Date.now() + 10000; Date.now() < end && !live; await Bun.sleep(20)) {
        const w = await viewState(c, ctx);
        const st: any = A.summarize(w.value);
        w.dispose?.();
        if (st.busy && st.live?.speed) live = st.live;
      }
      expect(live?.speed?.ttftMs).toBeGreaterThanOrEqual(0);
      await c.waitForIdle(ctx);
    } finally {
      await agent.harness.close(ctx).catch(() => {});
      await agent.codemode.close().catch(() => {});
    }
  }, 30000);
});

describe("browser: speedView, the working line, the meter's cache rate", () => {
  test("speedView: short text and a full tooltip; TTFT only; nothing", () => withLocale("en", () => {
    expect(UI.speedView(undefined)).toBeNull();
    expect(UI.speedView({})).toBeNull();
    expect(UI.speedView({ ttftMs: 1234, tokensPerSec: 42.34, output: 512 })).toEqual({ text: "42 tok/s", title: "42.3 tokens/s · first token after 1.2s · 512 output tokens" });
    expect(UI.speedView({ ttftMs: 80, tokensPerSec: 7.25 }).text).toBe("7.3 tok/s");
    expect(UI.speedView({ ttftMs: 450, output: 3 })).toEqual({ text: "TTFT 450ms", title: "first token after 450ms · 3 output tokens" });
    expect(UI.speedView({ ttftMs: "x", tokensPerSec: -1 })).toBeNull();
  }));
  test("liveLine carries the run's speed from liveClock", () => withLocale("en", () => {
    const clock = UI.liveClock({ now: 1000, startedAt: 0, speed: { ttftMs: 900, tokensPerSec: 55 } }, 1000, 1000);
    expect(clock.speed).toEqual({ ttftMs: 900, tokensPerSec: 55 });
    const v = UI.liveLine(clock, false, 2000, true);
    expect(v.speed).toEqual({ text: "55 tok/s", title: "55.0 tokens/s · first token after 900ms" });
    expect(UI.liveLine(UI.liveClock({ now: 1000 }, 1000, 1000), false, 2000, false).speed).toBeUndefined();
    expect(UI.liveClock({ now: 1, speed: "bad" }, 1, 1).speed).toBeUndefined();
  }));
  test("meterView: cache hit rate in the tooltip only", () => withLocale("en", () => {
    const u = { input: 2000, output: 100, cacheRead: 6000, cacheWrite: 2000, cost: 0, context: 1000, contextWindow: 200000 };
    const v = UI.meterView(u);
    expect(v.title).toContain("Cache hit 60% (cache reads / all input tokens)");
    expect(v.text).not.toContain("60%");
    expect(UI.meterView({ ...u, cacheRead: 0 }).title).toContain("Cache hit 0%");
    expect(UI.meterView({ ...u, input: 0, cacheRead: 0, cacheWrite: 0 }).title).not.toContain("Cache hit");
    expect(UI.meterView({ ...u, input: 1, cacheRead: 100000, cacheWrite: 0 }).title).toContain("Cache hit >99%");
    expect(UI.meterView({ ...u, input: 100000, cacheRead: 1, cacheWrite: 0 }).title).toContain("Cache hit <1%");
    // (Stage 4.7m, D225) the cost: an estimate "≈", billed by the provider without; a part billed says so
    expect(UI.meterView({ ...u, cost: 1.5 }).text).toContain("≈$1.50");
    const billed = UI.meterView({ ...u, cost: 1.5, billed: "all" });
    expect([billed.text.includes("≈"), billed.text.includes("$1.50"), billed.title.includes(I18N.t("meter.billed", { cost: "$1.50" }))]).toEqual([false, true, true]);
    expect(UI.meterView({ ...u, cost: 1.5, billed: "part" }).title).toContain(I18N.t("meter.billedPart"));
  }));
  test("every locale has the keys", () => {
    for (const l of ["ko", "en", "ja", "zh-CN"]) withLocale(l, () => {
      for (const k of ["answer.speedTps", "answer.speedTtft", "answer.speedTitleTps", "answer.speedTitleTtft", "answer.speedTitleOutput", "meter.cacheHit"]) expect(I18N.has(k)).toBe(true);
      expect(UI.speedView({ ttftMs: 1000, tokensPerSec: 20, output: 9 }).title).toContain("9");
    });
  });
  test("wiring: the answer bar and the working row show it; CSS", () => {
    const css = cssSource();
    // (Stage 8.6e) the answer's bar is React (web/features/transcript/items.tsx): its speed beside its time
    // (Stage 10.4s, D505) a Fast / Ultra Fast answer's tag after its speed
    expect(itemsSource()).toContain('return v ? <span className="msg-speed" title={v.title}>{v.text}{f && <> <span className="tag">{f == "ultrafast" && "Ultra "}Fast</span></>}</span> : null;');
    expect(itemsSource()).toContain("<Speed speed={item.speed} />");
    expect(readFileSync(join(ROOT, "web/features/transcript/more.tsx"), "utf8")).toContain('<span className="live-speed" hidden={!speed} title={v.speed ? v.speed.title : ""}>{speed}</span>'); // (Stage 8.6f)
    expect(css).toMatch(/\.msg-speed\{/);
    expect(css).toMatch(/\.live-speed\{/);
  });
});
