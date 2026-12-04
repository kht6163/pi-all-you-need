// The page's one-second clock (Stage 5.5s, D290; review F2, fe-perf §8): app.js App.tick run on stand-in timers (one
// timer for all, at the whole second, none while the tab is hidden, all at once when it shows again, a stop each, one
// that throws stops no other), and no part of the page keeps a one-second setInterval of its own.
// Run: bun test tests/ui-tick.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { appSource, between, uiSources } from "./helpers/source.ts";
const ROOT = join(import.meta.dir, "..");

/** App.tick over stand-ins: `at` the clock (ms), `timers` the pending setTimeouts, `fire()` runs the one due. */
function clock() {
  const env = { at: 12_345, hidden: false, timers: new Map<number, { f: () => void; ms: number }>(), seq: 0, listeners: [] as (() => void)[], thrown: [] as unknown[] };
  const src = between(appSource(), "const tickFns = new Set();", "\ndocument.addEventListener(\"visibilitychange\", () => { if (!document.hidden && tickFns.size) tickRun(); else tickArm(); });");
  const App: any = {};
  const document = { get hidden() { return env.hidden; }, addEventListener: (_: string, f: () => void) => env.listeners.push(f) };
  const setTimeout = (f: () => void, ms: number) => { env.timers.set(++env.seq, { f, ms }); return env.seq; };
  const clearTimeout = (id: number) => { env.timers.delete(id); };
  const Date = { now: () => env.at };
  const queueMicrotask = (f: () => void) => { try { f(); } catch (e) { env.thrown.push(e); } };
  new Function("App", "document", "setTimeout", "clearTimeout", "Date", "queueMicrotask", `${src}\ndocument.addEventListener("visibilitychange", () => { if (!document.hidden && tickFns.size) tickRun(); else tickArm(); });`)(App, document, setTimeout, clearTimeout, Date, queueMicrotask);
  const fire = () => {
    expect(env.timers.size).toBe(1);
    const [id, t] = [...env.timers][0]!;
    env.timers.delete(id);
    env.at += t.ms;
    t.f();
  };
  const show = (hidden: boolean) => { env.hidden = hidden; for (const f of env.listeners) f(); };
  return { env, tick: App.tick as (f: () => void) => () => void, fire, show };
}

describe("App.tick (Stage 5.5s)", () => {
  test("one timer for every part, at each whole second; a stop each; none left: no timer", () => {
    const c = clock();
    const seen: string[] = [];
    const stopA = c.tick(() => seen.push(`a${c.env.at}`));
    expect([...c.env.timers.values()].map((t) => t.ms)).toEqual([655]); // (12345 -> 13000)
    const stopB = c.tick(() => seen.push(`b${c.env.at}`));
    expect(c.env.timers.size).toBe(1);
    c.fire();
    c.fire();
    expect(seen).toEqual(["a13000", "b13000", "a14000", "b14000"]);
    stopA();
    c.fire();
    expect(seen.slice(4)).toEqual(["b15000"]);
    stopB();
    expect(c.env.timers.size).toBe(0);
    stopB(); // (twice: nothing)
    expect(c.env.timers.size).toBe(0);
  });
  test("a hidden tab is not ticked; when it shows, every part once at once, then each second again", () => {
    const c = clock();
    const seen: number[] = [];
    c.tick(() => seen.push(c.env.at));
    c.show(true);
    expect(c.env.timers.size).toBe(0);
    c.env.at = 20_400;
    c.show(false);
    expect(seen).toEqual([20_400]);
    expect([...c.env.timers.values()].map((t) => t.ms)).toEqual([600]);
    // a part asking while the tab is hidden waits for it to show
    c.show(true);
    const late: number[] = [];
    c.tick(() => late.push(c.env.at));
    expect(c.env.timers.size).toBe(0);
    c.show(false);
    expect(late).toEqual([20_400]);
    // nothing asks: showing runs nothing and arms nothing
    const d = clock();
    d.show(true);
    d.show(false);
    expect(d.env.timers.size).toBe(0);
  });
  test("one that throws stops no other (its error thrown on its own); one stopped by another during the tick does not run", () => {
    const c = clock();
    const seen: string[] = [];
    let stopC = () => {};
    c.tick(() => { throw new Error("boom"); });
    c.tick(() => { seen.push("b"); stopC(); });
    stopC = c.tick(() => seen.push("c"));
    c.fire();
    expect(seen).toEqual(["b"]);
    expect(c.env.thrown.map((e) => String(e))).toEqual(["Error: boom"]);
    expect(c.env.timers.size).toBe(1);
  });
});

test("no part of the page keeps a one-second setInterval of its own (Stage 5.5s)", () => {
  const found = uiSources().filter((f) => f.name.endsWith(".js")).flatMap((f) => [...f.src.matchAll(/setInterval\([^;\n]*,\s*1000\)/g)].map((m) => `${f.name}: ${m[0]}`));
  expect(found).toEqual([]);
  // the parts that tick each second ask the page's clock
  // (the parts that tick each second ask web/core/tick.ts useNow: the working row's since Stage 8.6f, the SSH question's
  // seconds 8.2f, the subagents board's times 8.4b, the subagents area's 8.4c, a limit's waiting line 8.6h, a !cmd's
  // running bar 8.7c)
  expect(readFileSync(join(ROOT, "web", "features", "shell", "Shell.tsx"), "utf8")).toContain("const now = useNow();");
});
