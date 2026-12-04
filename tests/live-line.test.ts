// The working row's live line and the compaction summary (Stage 2.2e): summarize's `live` block (server now, the run's
// start, a provider backoff: masked, cut), runStartedAt (the run task's startedAt), the compaction note's `summary`
// (pi-durable's wrapping stripped, masked, capped); lib.js fmtElapsed / liveClock / liveLine; the app.js / app.css /
// i18n wiring (source checks, browser-less).
import { describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import * as A from "../src/agent.ts";
import { registerSecret } from "../src/mask.ts";
import { I18N_LOCALES } from "../src/static.ts";
import { tmpHome } from "./helpers/env.ts";
import { appSource, cssSource, fnBody, hookFns, loadLib, withLocale, itemsSource, sessionsSource } from "./helpers/source.ts";
import { viewState } from "../src/durable-views.ts";

const ROOT = join(import.meta.dir, "..");
for (const f of I18N_LOCALES) require(`../public/i18n/${f}.js`);
require("./helpers/i18n.ts");
const UI = loadLib();
const I18N = (globalThis as any).PiaynI18n;
const ctx = A.context;
const tmp = tmpHome("piayn-live-");
const SECRET = "liveline-known-secret-value-8c2e41f7a9d3b6";
registerSecret(SECRET, "live line test secret");

const WRAP = (s: string) => `The conversation history before this point was compacted into the following summary:\n\n<summary>\n${s}\n</summary>`;
const view = (live: any, entries: any[] = []) => ({ entries, docs: { "pi.live": live, "pi.agent": {} } });

describe("summarize: the live block", () => {
  test("idle: no live block (an idle state stays the same string)", () => {
    expect(A.summarize(view({})).live).toBeUndefined();
    expect(JSON.stringify(A.summarize(view({})))).toBe(JSON.stringify(A.summarize(view({}))));
  });
  test("busy: server now and the run's start (only while a run exists)", () => {
    const s = A.summarize(view({ run: { taskId: 3, inputs: [] } }), { now: () => 5000, runStartedAt: 1200 });
    expect(s.live).toEqual({ now: 5000, startedAt: 1200 });
    expect(A.summarize(view({ run: { taskId: 3, inputs: [] } }), { now: () => 5000 }).live).toEqual({ now: 5000 });
    // a manual compaction of an idle session: a live block without a start
    expect(A.summarize(view({ compactions: [{ taskId: 9, reason: "manual", blocking: false, attempt: 1 }] }), { now: () => 7, runStartedAt: 1 }).live).toEqual({ now: 7 });
  });
  test("a provider backoff: the next attempt, masked then cut to 200; a compaction's backoff when the generation has none", () => {
    const err = `529 overloaded ${SECRET} ${"e".repeat(400)}`;
    const s = A.summarize(view({ run: { taskId: 3, inputs: [] }, generation: { attempt: 2, retry: { at: 9000, error: err } } }), { now: () => 5000 });
    expect(s.live.retry).toMatchObject({ at: 9000, attempt: 3, what: "generation" });
    expect(s.live.retry.error.length).toBe(A.MAX_RETRY_ERROR);
    expect(s.live.retry.error.startsWith("529 overloaded [REDACTED]")).toBe(true);
    expect(JSON.stringify(s)).not.toContain(SECRET);
    const c = A.summarize(view({ compactions: [{ taskId: 9, reason: "manual", blocking: false, attempt: 1 }, { taskId: 10, reason: "manual", blocking: false, attempt: 1, retry: { at: 77, error: "rate limit" } }] }), { now: () => 5 });
    expect(c.live).toEqual({ now: 5, retry: { at: 77, attempt: 2, what: "compaction", error: "rate limit" } });
  });
});

describe("summarize: the compaction note carries its summary", () => {
  test("pi-durable's wrapping stripped, masked, capped with an ellipsis; an unwrapped text as is", () => {
    const s = A.summarize(view({}, [{ id: 1, kind: "pi.compaction", head: 1, model: [{ role: "user", content: [{ type: "text", text: WRAP(`## Goal\nparse ${SECRET}`) }] }] }]));
    expect(s.items[0]).toMatchObject({ type: "note", code: "compaction", summary: "## Goal\nparse [REDACTED]" });
    const long = A.summarize(view({}, [{ id: 1, kind: "pi.compaction", model: [{ role: "user", content: [{ type: "text", text: WRAP("x".repeat(A.MAX_SUMMARY_SHOWN + 50)) }] }] }]));
    expect(long.items[0].summary).toBe(`${"x".repeat(A.MAX_SUMMARY_SHOWN)}…`);
    expect(A.compactionSummary({ model: [{ role: "user", content: "plain" }] })).toBe("plain");
    // no model message: the note alone
    expect(A.summarize(view({}, [{ id: 1, kind: "pi.compaction" }])).items[0].summary).toBeUndefined();
  });
});

describe("runStartedAt: the run task's start", () => {
  test("undefined when idle; while a run works, its task's startedAt (not after now)", async () => {
    const dir = join(tmp, "run");
    mkdirSync(dir, { recursive: true });
    const agent = await A.openAgent({ stub: true, dbPath: join(dir, "a.sqlite"), workspace: dir, shellPath: "/bin/sh", log: () => {} });
    agent.harness.resume();
    try {
      const c = await A.createSession(agent, tmp);
      const value = async () => { const v = await viewState(c, ctx); const x = v.value; v.dispose?.(); return x; };
      expect(await A.runStartedAt(agent, await value())).toBeUndefined();
      const before = Date.now();
      await A.sendMessage(c, "STUB_LONG:400", undefined, undefined, "steer", undefined, undefined, agent.chooseNext);
      let at: number | undefined;
      for (let i = 0; i < 100 && at === undefined; i++) { at = await A.runStartedAt(agent, await value()); if (at === undefined) await Bun.sleep(20); }
      expect(typeof at).toBe("number");
      expect(at!).toBeGreaterThanOrEqual(before - 5);
      expect(at!).toBeLessThanOrEqual(Date.now());
      await c.waitForIdle(ctx);
      expect(await A.runStartedAt(agent, await value())).toBeUndefined();
    } finally { await agent.harness.close(ctx).catch(() => {}); await agent.codemode.close().catch(() => {}); }
  }, 60000);
});

describe("lib.js: the live line", () => {
  test("fmtElapsed", () => {
    expect([0, 999, 7400, 59999, 60000, 125000, 3599000, 3600000, 3725000].map(UI.fmtElapsed)).toEqual(["0s", "0s", "7s", "59s", "1m 00s", "2m 05s", "59m 59s", "1h 00m", "1h 02m"]);
    expect([undefined, null, NaN, "x"].map(UI.fmtElapsed)).toEqual(["", "", "", ""]);
    expect(UI.fmtElapsed(-50)).toBe("0s");
  });
  test("liveClock: server times moved into local time; the tab's first sight without a start", () => {
    expect(UI.liveClock(undefined, 1000, 5)).toBeNull();
    expect(UI.liveClock({}, 1000, 5)).toBeNull();
    // the client is 10 s ahead of the server
    const c = UI.liveClock({ now: 50_000, startedAt: 40_000, retry: { at: 53_000, attempt: 2, what: "generation", error: "busy" } }, 60_000, 1);
    expect(c).toEqual({ start: 50_000, retry: { at: 63_000, attempt: 2, what: "generation", error: "busy" } });
    expect(UI.liveClock({ now: 50_000 }, 60_000, 59_000)).toEqual({ start: 59_000, retry: undefined });
    // a start "in the future" (clock jitter) never counts below zero
    expect(UI.liveClock({ now: 50_000, startedAt: 50_500 }, 60_000).start).toBe(60_000);
  });
  test("liveLine: retrying (seconds left) > compacting > thinking, with the elapsed time", () => {
    const clock = { start: 0, retry: { at: 10_000, attempt: 3, what: "generation", error: "overloaded" } };
    expect(UI.liveLine(clock, true, 6_500)).toEqual({ key: "live.retrying", wait: 4, attempt: 3, error: "overloaded", elapsed: "6s" });
    expect(UI.liveLine(clock, false, 12_000).wait).toBe(0);
    expect(UI.liveLine({ start: 0, retry: { ...clock.retry, what: "compaction" } }, true, 1000).key).toBe("live.retryingCompaction");
    expect(UI.liveLine({ start: 0 }, true, 61_000)).toEqual({ key: "live.compacting", wait: 0, attempt: 0, error: "", elapsed: "1m 01s" });
    expect(UI.liveLine(null, false, 5)).toEqual({ key: "chat.thinking", wait: 0, attempt: 0, error: "", elapsed: "" });
    expect(UI.liveLine({ start: 0 }, false, 5, true).key).toBe("live.working");
    expect(UI.liveLine({ start: 0 }, true, 5, true).key).toBe("live.compacting");
  });
  test("i18n: the keys in every locale, with their placeholders", () => {
    for (const l of I18N_LOCALES) withLocale(l, () => {
      for (const k of ["live.working", "live.retrying", "live.retryingCompaction", "live.compacting", "note.compaction_summary"]) expect(I18N.has(k)).toBe(true);
      expect(I18N.t("live.retryIn", { seconds: 7 })).toContain("7");
      const title = I18N.t("live.retryTitle", { attempt: 3, error: "boom" });
      expect(title).toContain("3");
      expect(title).toContain("boom");
    });
  });
});

describe("the live line and the summary in the UI (source checks)", () => {
  const app = appSource();
  const css = cssSource();

  test("the working row: state for screen readers, seconds hidden from them; a 1 s tick only while the row shows", () => {
    // (Stage 8.6f) the working row is React (web/features/transcript/more.tsx; tests/web-items.test.tsx): the page's clock
    // (useNow) ticks only while it is mounted
    const w = readFileSync(join(ROOT, "web", "features", "transcript", "more.tsx"), "utf8");
    expect(w).toContain('<span className="shimmer" role="status">{t(v.key)}</span>');
    expect(w).toContain('<span className="live-wait" aria-hidden="true"');
    expect(w).toContain('<span className="live-time" aria-hidden="true"');
    expect(w).toContain("const v = L().liveLine(liveNow, compacting, now, active);");
    expect(w).toContain("const now = useNow();");
    const r = fnBody(sessionsSource(), "drawState"); // (Stage 8.8j: render's body, web/core/page/sessions.ts)
    // (Stage 8.6a, D424) the clock once per arriving state, compacting, "Working…" while the log shows progress and the
    // row for a manual compaction of an idle session: web/core/session.ts take (tests/web-session.test.ts); render takes
    // them before the row is filled
    // them before the log is drawn (Stage 8.6d: web/features/transcript, synchronously), then the state's handlers
    expect(r).toContain('const take = () => SESSION().take(state, !!cached);\n  if (!call("transcriptDraw", take)) take();');
    expect(r.indexOf("transcriptDraw")).toBeLessThan(r.indexOf('App.emit("state", state)'));
    expect(sessionsSource()).toContain("export function working(state: { busy?: unknown; compacting?: unknown }): boolean { return !!state.busy || !!state.compacting; }");
    // switching sessions resets the tab's first sight and the tick
    expect(hookFns(app, "sessionOpen")).toContain("() => { P.liveSeen = undefined; }");
  });
  test("the compaction note: the summary folded in a <details>", () => {
    const f = itemsSource(); // (Stage 8.6e: React, web/features/transcript/items.tsx; tests/web-items.test.tsx)
    expect(f).toContain('<details className="summary">');
    expect(f).toContain('t("note.compaction_summary")');
    expect(css).toContain(".note .summary-text{");
    // the summary scroll box takes keyboard focus
    expect(f).toContain('tabIndex={0} role="region"');
    expect(f).toContain('<Folded label={t("note.compaction_summary")} text={item.summary} cls="summary-text" />'); // (its label is the box's aria-label)
    // the countdown and the elapsed time are told apart
    expect(css).toContain(".thinking .live-wait:not([hidden]) + .live-time:not([hidden])::before{");
    expect(css).toContain(".thinking .live-why{");
  });
});
