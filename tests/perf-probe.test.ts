// Stage 8.8x (D432): scripts/perf-probe.ts runs outside the suite (Fast 3G + CPU 4x in headless Chrome, a minute or
// more); this checks only what it is made of: its arguments, its median, its table line and that it runs on the test
// helpers (a temp home and a free port: startServer; a Chrome profile of its own: launchBrowser).
import { describe, expect, test } from "bun:test";
import { FAST_3G, line, median, parseArgs, probeDeps } from "../scripts/perf-probe.ts";
import { findChrome, launchBrowser } from "./helpers/browser.ts";
import { startServer } from "./helpers/server.ts";

describe("scripts/perf-probe.ts", () => {
  test("arguments: the defaults, each one, and a bad or unknown one throws with the usage", () => {
    expect(parseArgs([])).toEqual({ runs: 3, turns: 80, sessions: 12, cpu: 4, throttle: true, json: null, help: false });
    expect(parseArgs(["--runs", "5", "--turns", "120", "--sessions", "2", "--cpu", "6", "--no-throttle", "--json", "out.json"]))
      .toEqual({ runs: 5, turns: 120, sessions: 2, cpu: 6, throttle: false, json: "out.json", help: false });
    expect(parseArgs(["-h"]).help).toBe(true);
    for (const bad of [["--runs", "0"], ["--runs", "10"], ["--runs"], ["--turns", "2.5"], ["--cpu", "x"], ["--json"], ["--json", "--runs"], ["--port", "1"]])
      expect(() => parseArgs(bad)).toThrow(/usage: bun scripts\/perf-probe\.ts/);
  });
  test("median: odd, even (rounded), none", () => {
    expect([median([30, 10, 20]), median([4, 1, 2, 3]), median([1, 2]), median([])]).toEqual([20, 3, 2, null]);
  });
  test("runs on the test helpers; DevTools' Fast 3G; the table line", () => {
    expect([probeDeps.startServer === startServer, probeDeps.launchBrowser === launchBrowser, probeDeps.findChrome === findChrome]).toEqual([true, true, true]);
    expect(FAST_3G).toEqual({ offline: false, latency: 562.5, downloadThroughput: 180_000, uploadThroughput: 84_375 });
    const l = { fcp: 1, interactive: 2, sidebar: 3 };
    expect(line({ commit: "abc", runs: 3, throttle: { cpu: 4 }, session: { items: 169 }, median: { cold: l, warm: l, longOpen: 9 } }))
      .toBe("| abc | Fast 3G + CPU 4x, median of 3 | cold fcp 1 / interactive 2 / sidebar 3 ms | warm fcp 1 / interactive 2 / sidebar 3 ms | long session (169 items) open 9 ms |");
  });
});
