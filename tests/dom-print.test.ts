// (Stage 8.8y6) A failed expect with a happy-dom node inside ends fast with a short message (tests/helpers/dom-print.ts).
// tests/fixtures/dom-print-fail.tsx fails toBe / toEqual / toBeNull with elements on purpose; this runs it in a child
// `bun test` and watches it: killed past 1 GiB of RSS (Linux /proc), 200 KB of output or 30 s. Before the fix the same
// child wrote 66 MB for the toBe, 25 MB for the toBeNull, and the toEqual's diff hit a 1 GiB cap in 7 s (the
// 2026-12-04 22:03 OOM's shape: 67 GiB). One child of about 70 MB for under a second: not a serial test.
import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT } from "./helpers/env.ts";

const RSS_MAX = 1024 * 1024 * 1024, OUT_MAX = 200_000, TIME_MAX = 30_000;

function rss(pid: number): number {
  try {
    const m = /VmRSS:\s+(\d+) kB/.exec(readFileSync(`/proc/${pid}/status`, "utf8"));
    return m ? Number(m[1]) * 1024 : 0;
  } catch { return 0; }
}

test("a failed expect with a happy-dom node in it prints the node short and ends (toBe, toEqual, toBeNull)", async () => {
  const env: Record<string, string | undefined> = { ...process.env };
  delete env.DOM_PRINT_ONLY;
  const t0 = Date.now();
  const child = Bun.spawn([process.execPath, "test", "./tests/fixtures/dom-print-fail.tsx"], {
    cwd: ROOT, env, stdin: "ignore", stdout: "pipe", stderr: "pipe",
  });
  let out = "", killed = "", peak = 0;
  const read = async (s: ReadableStream<Uint8Array>) => {
    const dec = new TextDecoder();
    for await (const chunk of s) {
      out += dec.decode(chunk, { stream: true });
      if (out.length > OUT_MAX && !killed) { killed = `output past ${OUT_MAX} bytes`; child.kill(9); }
    }
  };
  const watch = setInterval(() => {
    const r = rss(child.pid);
    peak = Math.max(peak, r);
    if (killed) return;
    if (r > RSS_MAX) { killed = `RSS ${Math.round(r / 2 ** 20)} MiB`; child.kill(9); }
    else if (Date.now() - t0 > TIME_MAX) { killed = `${TIME_MAX} ms`; child.kill(9); }
  }, 50);
  try {
    await Promise.all([read(child.stdout), read(child.stderr), child.exited]);
  } finally {
    clearInterval(watch);
    child.kill(9);
  }
  const ms = Date.now() - t0;
  expect(killed).toBe("");
  expect(child.exitCode).toBe(1);
  expect(out.length).toBeLessThan(20_000);
  expect(out).toMatch(/ 0 pass/);
  expect(out).toMatch(/ 3 fail/);
  // each failure names the elements as a short line
  expect(out).toContain("Expected: <button#ok.btn.primary>\nReceived: <input#name.field>");
  expect(out).toContain(`Expected: [ true, "src/main.ts", <button#ok.btn.primary> ]`);
  expect(out).toContain("Received: <button#ok.btn.primary>");
  expect(peak).toBeLessThan(512 * 1024 * 1024);
  expect(ms).toBeLessThan(15_000);
}, 40_000);
