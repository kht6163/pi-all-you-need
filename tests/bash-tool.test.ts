// Stage 3.9w2 (D186): the bash tool's timeout — 120 s unless the model passes `timeout`, up to 1800 s — and code mode on by
// default (src/codemode.ts DEFAULT_CODE_MODE; the store's default and storage: tests/server-providers-settings.test.ts).
// Stage 6.2f (D345): an SSH host's window (src/ssh/remote-run.ts windowCut: only the tail of a long output crosses, the
// rest announced as a skip) reaches the model's output with the skips' counts added up.
import { describe, expect, test } from "bun:test";
import { OutputBuffer } from "@earendil-works/chord/output";
import { BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC, bashTimeout, createSafeBashTool, safeBash } from "../src/bash-tool.ts";
import { CODEMODE_TIMEOUT_MS, DEFAULT_CODE_MODE } from "../src/codemode.ts";
import { utf8Length, windowCut } from "../src/ssh/remote-run.ts";

describe("bash timeout (Stage 3.9w2)", () => {
  test("the model's timeout when positive, else the default; never over the cap", () => {
    expect([BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC]).toEqual([120, 1800]);
    const t = (asked: unknown) => bashTimeout(asked, BASH_DEFAULT_TIMEOUT_SEC, BASH_MAX_TIMEOUT_SEC);
    expect([t(undefined), t(0), t(-5), t("600"), t(Number.NaN), t(30), t(600), t(1800), t(1801), t(Infinity)]).toEqual([120, 120, 120, 120, 120, 30, 600, 1800, 1800, 1800]);
  });

  test("the description tells the model the default, how to ask for more, the cap, and the background tool", () => {
    const d = createSafeBashTool({}).description;
    expect(d).toContain("The timeout is 120s unless you pass `timeout` (seconds)");
    expect(d).toContain("up to 1800s");
    expect(d).toContain("background tool");
    // options still narrow it; a default above the cap is the cap
    const n = createSafeBashTool({ defaultTimeoutSec: 900, maxTimeoutSec: 300 }).description;
    expect([n.includes("The timeout is 300s"), n.includes("up to 300s")]).toEqual([true, true]);
  });

  test("a code mode script may wait on the longest bash call; code mode is on by default", () => {
    expect(CODEMODE_TIMEOUT_MS).toBeGreaterThanOrEqual(BASH_MAX_TIMEOUT_SEC * 1000);
    expect(DEFAULT_CODE_MODE).toBe("on");
  });
});

type Skip = { bytes: number; newlines: number; endsWithNewline: boolean };
/** safeBash's output limits (createSafeBashTool's defaults), as pi-durable's tool api keeps them. */
const LIMITS = { retain: "tail" as const, maxBytes: 16 * 1024, maxLines: 400 };
const newlines = (s: string) => s.split("\n").length - 1;
/**
 * What an SSH host's helper sends of an output that arrives in `pieces`, one flush each (src/ssh/remote-run.ts flush): a
 * piece within the window as it is; past it, its omitted start as a skip and the tail windowCut keeps.
 */
function windowed(pieces: string[]): [string, Skip?][] {
  return pieces.map((p) => {
    const cut = windowCut(p, LIMITS.maxBytes, LIMITS.maxLines);
    if (cut === 0) return [p];
    const s = p.slice(0, cut);
    return [p.slice(cut), { bytes: utf8Length(s), newlines: newlines(s), endsWithNewline: s.endsWith("\n") }];
  });
}
/**
 * safeBash around a bash that writes `sends` as pi-durable's bash does (api.output(text, info.skipped)), against the api
 * pi-durable gives a tool (harness/tool.js: an OutputBuffer of the tool's limits; retainedOutput's truncated is
 * droppedBytes > 0): the tool's result and what the buffer kept.
 */
async function run(sends: [string, Skip?][]) {
  const buf = new OutputBuffer(LIMITS);
  const api = {
    output: (chunk: string, skipped?: Skip) => { buf.push(chunk, skipped as any); },
    retainedOutput: () => { const r = buf.snapshot(); return { text: r.text, truncated: r.droppedBytes > 0 }; },
    diagnostic() {},
  };
  const base = {
    name: "bash", description: "", parameters: {},
    execute: async (_args: any, a: any) => {
      for (const [text, skip] of sends) a.output(text, skip);
      const r = a.retainedOutput();
      return { structuredOutput: { output: r.text, truncated: r.truncated, exitCode: 0 } };
    },
  };
  const res: any = await safeBash(base as any, {}).execute({ command: "x" }, api, {});
  return { res, kept: buf.snapshot() };
}
/** The same output written whole (a local project's bash: no window). */
function whole(raw: string) {
  const buf = new OutputBuffer(LIMITS);
  buf.push(raw);
  return buf.snapshot();
}

describe("an SSH host's window (Stage 6.2f, D345)", () => {
  test("the skips' counts add up: the same kept text, dropped bytes and lines as the whole output; truncated", async () => {
    const line = (i: number) => `line ${i} ${".".repeat(i % 50)}\n`;
    const lines = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => line(a + i)).join("");
    // flushes past the window (by lines; by bytes: a long line), one within it, then past it again
    const pieces = [lines(0, 1000), `${"x".repeat(40_000)}\n${lines(1000, 1010)}`, lines(1010, 1020), lines(1020, 3000)];
    const sends = windowed(pieces);
    expect(sends.map((s) => !!s[1])).toEqual([true, true, false, true]);
    const { res, kept } = await run(sends);
    const all = whole(pieces.join(""));
    // (before: skipped += skip made the string "0[object Object]", whose .bytes is undefined: NaN counts, truncated false)
    expect([kept.text === all.text, kept.droppedBytes, kept.droppedLines]).toEqual([true, all.droppedBytes, all.droppedLines]);
    expect(Number.isInteger(kept.droppedBytes) && kept.droppedBytes > 0).toBe(true);
    expect([res.structuredOutput.truncated, res.structuredOutput.output === all.text]).toEqual([true, true]);
  });

  test("a skip with no text after it (the stream's last flush) still counts", async () => {
    const { kept } = await run([["a\n".repeat(10)], ["", { bytes: 500, newlines: 20, endsWithNewline: true }]]);
    expect([kept.text, kept.droppedBytes, kept.droppedLines]).toEqual(["", 520, 30]);
  });
});
