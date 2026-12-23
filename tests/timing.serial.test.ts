// related: whole-tree src/
// Time guards that only hold on an unloaded machine (Stage 3.0c; since 4.7v on CPU time, since 10.6aa the thread's, cpuNow). `bun run test` runs the suite with --parallel
// first, then every *.serial.test.ts file on its own (package.json "test"), so these bounds are measured without other
// test workers competing for the CPU; they are not widened for the parallel run. A plain `bun test` (one process, files
// one after another) runs them too. Put a guard here only when it fails under the parallel run, and keep it
// self-contained (its own imports and setup). Run:
//   bun test tests/timing.serial.test.ts
import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { cleanEnv, tmpHome } from "./helpers/env.ts";
import { maskingOn } from "./helpers/masking.ts";

cleanEnv();
maskingOn(); // (Stage 13.0g) the masking's time: on for the whole file

/**
 * (Stage 4.7v) CPU time in ms (user + system; the calling thread's since 10.6aa, below). The bounds here are on the work's own CPU time: what they
 * guard against (backtracking, quadratic scans) shows in it as in wall-clock time, but a busy machine (other worktrees'
 * full suites at once, load 30+) stretched the wall-clock time by the waits for a CPU (StreamingPrefix 760 ms of a 1 s
 * bound, a PR watch pattern 133 ms and a comment body 273 ms of 100 ms, on inputs that take 20-40 ms alone). Every
 * measured piece is synchronous, so no other work of this thread runs inside it.
 */
// (Stage 4.8g, 10.6aa) The calling thread's CPU time, not the process's: an allocating piece (100K table rows) has the
// GC's helper threads add as much again to the process's time (414 ms of process CPU for a 150 ms render; on macOS,
// where this was the process's until 10.6aa, the 100K table measured 292-546 ms against the 500 ms bound).
// process.threadCpuUsage() (Node 23.9+, bun: thread_info(THREAD_BASIC_INFO) of pthread_self() on macOS,
// getrusage(RUSAGE_THREAD) on Linux; user + system μs) is that on both, and on Linux equals the
// /proc/thread-self/schedstat this read before. Only a runtime without it falls back to the process's.
const threadCpuUsage = (process as { threadCpuUsage?: () => NodeJS.CpuUsage }).threadCpuUsage;
const cpuNow = typeof threadCpuUsage === "function"
  ? () => { const u = threadCpuUsage.call(process); return (u.user + u.system) / 1000; }
  : () => { const u = process.cpuUsage(); return (u.user + u.system) / 1000; };

// (Stage 10.6ac) A module instance of src/mask.ts of its own (a query no other import uses): its set of known values
// starts empty. mask.ts's set only grows (knownSecretCount, and the caches keyed on its size, rely on that), and
// `bun test --rerun-each N` runs this file again in the same process with the modules it loaded: 5.0c's 1000 values
// stayed, so the second round's 1.9 and 1.6 guards masked with K=1001, the third's with K=2001 (maskAll of 10 MiB
// prose 30 ms -> 2449 -> 4732 ms). So the guards that assume a few known values, and 5.0c that adds 1000, each
// mask with such an instance and leave the shared one as they found it.
const freshMask = async () => {
  const M = (await import(`../src/mask.ts?own-${crypto.randomUUID()}`)) as typeof import("../src/mask.ts");
  M.setMasking(true); // (Stage 13.0g: the masking's time; off by default)
  return M;
};

describe("Stage 1.9 (from unit-mask-streams.test.ts)", () => {
  // (Stage 12.1m) On two sizes, 64 KiB and 256 KiB, as F1 below (12.1f), instead of 1 MiB under 1 s: StreamingPrefix
  // was quadratic (it compared and scanned the whole text at every step: 3.6 ms at 64 KiB, 39 ms at 256 KiB, 620 ms at
  // 1 MiB, inside that bound), which only the ratio shows (linear: about 4x on 4x the input, quadratic 16x; checked from
  // 25 ms up, below that a scheduler tick or a GC pause could be most of it). StreamingPrefix is told each chunk as
  // models.ts tells it a delta event's (get(text, added)), on a text grown by += as pi-ai's (a rope: reading it copies
  // it all). A run without whitespace too (StreamingPrefix scanned all of it for whitespace at every step).
  test("1.9: prose and a run without whitespace in 64-character chunks through StreamMasker and StreamingPrefix (exec and display masks): under 250 ms at 256 KiB, and from 25 ms up at most 8x their time at 64 KiB (a reader behind the writer, or no added: under 250 ms)", async () => {
    const { maskExec, maskAll, registerSecret, knownSecretCount, StreamMasker, StreamingPrefix } = await freshMask();
    registerSecret("serial-known-secret-24680-xyz"); // as in unit-mask-streams, where earlier tests had registered secrets
    expect(knownSecretCount()).toBe(1);
    const SMALL = 64 * 1024, BIG = 256 * 1024, BOUND = 250, FLOOR = 25, RATIO = 8;
    const line = "the quick brown fox jumps over the lazy dog, then naps in the sun for a while\n";
    const texts = (n: number): [string, string][] => [["prose", line.repeat(Math.ceil(n / line.length)).slice(0, n)], ["one run", "abcdefghij".repeat(Math.ceil(n / 10)).slice(0, n)]];
    const pieces: [string, (mask: (s: string) => string, text: string) => void][] = [
      ["StreamMasker", (mask, text) => { const sm = new StreamMasker(() => {}, mask); for (let i = 0; i < text.length; i += 64) sm.push(text.slice(i, i + 64)); sm.flush(); }],
      ["StreamingPrefix", (mask, text) => {
        const sp = new StreamingPrefix(mask);
        let t = "";
        sp.get(t);
        for (let i = 0; i < text.length; i += 64) { const d = text.slice(i, i + 64); t += d; sp.get(t, d); }
      }],
    ];
    const small = texts(SMALL), big = texts(BIG);
    const out: string[] = [], slow: string[] = [];
    for (const mask of [maskExec, maskAll]) {
      for (const [i, [label, text]] of big.entries()) {
        for (const [name, fn] of pieces) {
          let t = cpuNow(); fn(mask, small[i]![1]); const a = cpuNow() - t;
          t = cpuNow(); fn(mask, text); const b = cpuNow() - t;
          const what = `${mask === maskExec ? "exec" : "all"} ${name} on ${label}`;
          out.push(`${what} ${a.toFixed(1)}/${b.toFixed(1)}ms`);
          if (b >= BOUND || (b >= FLOOR && b > RATIO * a)) slow.push(`${what}: ${a.toFixed(1)} ms at 64 KiB, ${b.toFixed(1)} ms at 256 KiB`);
        }
      }
    }
    // Quadratic still, known (12.1m review): StreamingPrefix with a reader behind the writer (pi-ai events pushed in
    // bursts of 3 before the reader runs: the first of each reads the whole text, which holds deltas not told yet), and
    // without `added` (a whole text each time, as before 12.1m). Bounded only (256 KiB: about 100 and 50 ms at load 4).
    const prose = big[0]![1];
    const behind = (mask: (s: string) => string, burst: number, told: boolean) => {
      const sp = new StreamingPrefix(mask);
      let t = "";
      sp.get(t);
      for (let i = 0; i < prose.length; i += 64 * burst) {
        const ds: string[] = [];
        for (let b = 0; b < burst && i + b * 64 < prose.length; b++) { const d = prose.slice(i + b * 64, i + (b + 1) * 64); ds.push(d); t += d; }
        if (told) for (const d of ds) sp.get(t, d);
        else sp.get(prose.slice(0, t.length));
      }
    };
    for (const [what, burst, told] of [["behind by bursts of 3", 3, true], ["without added", 1, false]] as const) {
      const t = cpuNow(); behind(maskExec, burst, told); const b = cpuNow() - t;
      out.push(`exec StreamingPrefix ${what} ${b.toFixed(1)}ms at 256 KiB`);
      if (b >= BOUND) slow.push(`exec StreamingPrefix on prose ${what}: ${b.toFixed(1)} ms at 256 KiB`);
    }
    console.log(`1.9 streams in 64-char steps at 64 / 256 KiB (K=${knownSecretCount()}): ${out.join("; ")}`);
    expect(slow).toEqual([]);
  }, 60000);
});

describe("Stage 1.6 (display masking; from unit-mask-streams.test.ts and unit-token-scan.test.ts in 5.4e)", () => {
  // (Stage 12.1f, wave 12.1 TC#20) On two sizes, 64 KiB and 256 KiB, instead of 1 MiB (3.2 s of the file's CPU, most of
  // it building and scanning 1 MiB inputs): the bound of 1 s at 1 MiB, scaled to 250 ms at 256 KiB, catches a linear
  // piece as slow as before; a superlinear one shows in the ratio (linear: about 4x on 4x the input, quadratic 16x). A
  // piece the old bound caught by a quadratic cost (16x of 256 KiB's time at 1 MiB, 1 s or more) takes 62 ms or more at
  // 256 KiB: so the ratio is checked from 25 ms up (below that, a scheduler tick or a GC pause could be most of it).
  test("F1: every display regex and maskAll stay linear on every worst case: under 250 ms at 256 KiB, and from 25 ms up at most 8x their time at 64 KiB (a reader behind the writer, or no added: under 250 ms)", async () => {
    const { DISPLAY_REGEXES, maskAll } = await freshMask();
    const { displayRegexWorst } = await import("./helpers/timing-cases.ts");
    const fns: [string, (s: string) => unknown][] = [...Object.entries(DISPLAY_REGEXES).map(([k, re]) => [k, (s: string) => s.replace(re, "x")] as [string, (s: string) => unknown]), ["maskAll", (s: string) => maskAll(s)]];
    const SMALL = 64 * 1024, BIG = 256 * 1024, BOUND = 250, FLOOR = 25, RATIO = 8;
    const small = displayRegexWorst(SMALL), big = displayRegexWorst(BIG);
    expect(big.map(([l]) => l)).toEqual(small.map(([l]) => l));
    const worst: Record<string, [number, number, string]> = {};
    const slow: string[] = [];
    for (const [i, [label, text]] of big.entries()) {
      for (const [name, fn] of fns) {
        let t = cpuNow(); fn(small[i]![1]); const a = cpuNow() - t;
        t = cpuNow(); fn(text); const b = cpuNow() - t;
        if (!worst[name] || b > worst[name][1]) worst[name] = [a, b, label];
        if (b >= BOUND || (b >= FLOOR && b > RATIO * a)) slow.push(`${name} on ${label}: ${a.toFixed(1)} ms at 64 KiB, ${b.toFixed(1)} ms at 256 KiB`);
      }
    }
    console.log(`1.6 display regex worst cases at 64 / 256 KiB: ${Object.entries(worst).map(([k, [a, b, l]]) => `${k} ${a.toFixed(1)}/${b.toFixed(1)}ms (${l})`).join("; ")}`);
    expect(slow).toEqual([]);
    expect(Object.keys(worst).length).toBe(fns.length);
  }, 180000);

  test("maskAll of 10 MiB (prose, one base64url run) and maskSecrets of 1 MiB of the run stay well under 1 s each", async () => {
    const { maskAll, maskSecrets, knownSecretCount } = await freshMask();
    expect(knownSecretCount()).toBe(0);
    const { displayTenMiB } = await import("./helpers/timing-cases.ts");
    const { prose, b64 } = displayTenMiB();
    const time = (f: () => unknown) => { const t = cpuNow(); f(); return cpuNow() - t; };
    const ms = [time(() => maskAll(prose)), time(() => maskAll(b64)), time(() => maskSecrets(b64.slice(0, 1024 * 1024)))]; // (maskSecrets was quadratic: assignment/URL name scans)
    console.log(`1.6 display: maskAll(10MiB prose) ${ms[0]!.toFixed(0)} ms, maskAll(10MiB single base64url run) ${ms[1]!.toFixed(0)} ms, maskSecrets(1MiB base64url) ${ms[2]!.toFixed(0)} ms`);
    for (const m of ms) expect(m).toBeLessThan(1000);
  }, 60000);
});

describe("Stage 3.2g (fence linearity, src/fence.ts)", () => {
  test("unfence and a webhook's payloadText stay linear: '<' + 1e6 blanks / invisible characters in well under 100 ms", async () => {
    const { unfence } = await import("../src/fence.ts");
    const { payloadText } = await import("../src/webhooks.ts");
    const inputs = ["<" + " ".repeat(1e6), "<" + "​".repeat(1e6), "< /" + " ".repeat(1e6), ("<" + " ".repeat(100)).repeat(10_000)];
    const out: string[] = [];
    for (const s of inputs) {
      let t = cpuNow();
      unfence(s, "webhook-payload");
      const a = cpuNow() - t;
      t = cpuNow();
      payloadText({ raw: s });
      const b = cpuNow() - t;
      out.push(`${a.toFixed(1)}/${b.toFixed(1)}ms`);
      expect(a).toBeLessThan(100);
      expect(b).toBeLessThan(100);
    }
    console.log(`3.2g unfence/payloadText on 1e6-char runs: ${out.join(", ")}`);
  });
});

describe("Stage 3.3j (PR watch: what GitHub says, read; src/pr-watch.ts, src/github.ts, src/fence.ts)", () => {
  test("every regular expression over GitHub's text stays linear on 1e6-character adversarial inputs (well under 100 ms each)", async () => {
    const { quoted, attribute, clip, oneLine } = await import("../src/fence.ts");
    const { mentionsAgent, cleanLog, logText, tailSafe, checkOf, composeReport } = await import("../src/pr-watch.ts");
    const { parsePr, parseRemote, prUrlParts, isHost, argvHost, isBranch, allowedGhArgs, ghErrorKind, sensitiveHostPaths } = await import("../src/github.ts");
    const N = 1e6;
    const inputs: [string, string][] = [
      ["blanks", " ".repeat(N)], ["newlines", "\n".repeat(N)], ["lt+blanks", "<" + " ".repeat(N)], ["backticks", "`".repeat(N)], ["fences", "```".repeat(N / 3)],
      ["open fence", "```" + "`a".repeat(N / 2)], ["quotes", "\n>".repeat(N / 2)], ["at", "@".repeat(N)], ["mention-ish", "@piay".repeat(N / 5)], ["tabs", "\t".repeat(N)],
      ["dates", "2026-10-20T".repeat(N / 11)], ["b64", "A".repeat(N)], ["esc", "\u001b[".repeat(N / 2)], ["invisible", "​".repeat(N)], ["dots", ".".repeat(N)],
      ["slashes", "/".repeat(N)], ["hashes", "#1".repeat(N / 2)],
    ];
    const fns: [string, (s: string) => unknown][] = [
      ["quoted", (s) => quoted(s, 200)], ["attribute", (s) => attribute(s)], ["clip", (s) => clip(s, 1500)], ["oneLine", (s) => oneLine(s, 200)],
      ["mentionsAgent", mentionsAgent], ["cleanLog", cleanLog], ["logText", (s) => logText(s)], ["tailSafe", (s) => tailSafe(s, 3000)],
      ["checkOf", (s) => checkOf({ status: "COMPLETED", conclusion: "FAILURE", name: s, detailsUrl: s })], ["parsePr", parsePr],
      ["isBranch", isBranch], ["allowedGhArgs", (s) => allowedGhArgs(["api", s])], ["ghErrorKind", ghErrorKind],
      // Stage 3.4j: Enterprise hosts (remotes, addresses, a 1e6-character --hostname / --repo value)
      ["parseRemote", parseRemote], ["parseRemote https", (s) => parseRemote(`https://${s}/o/n`)], ["parseRemote scp", (s) => parseRemote(`git@${s}:o/n`)], ["parsePr host", (s) => parsePr(`${s}/o/n#1`)],
      ["prUrlParts", (s) => prUrlParts(`https://${s}/o/n/pull/1`)], ["isHost", isHost], ["allowedGhArgs --hostname", (s) => allowedGhArgs(["api", "--hostname", s, "user", "--jq", ".login"])],
      ["allowedGhArgs --repo", (s) => allowedGhArgs(["pr", "view", "1", "--repo", `${s}/o/n`, "--json", "x"])], ["argvHost", (s) => argvHost(["pr", "view", "1", "--repo", `${s}/o/n`])],
      // Stage 3.4z: the unsafe-project guard's folders (the server's D-Bus / tmux variables; its project names went with it, 6.6q)
      ["sensitiveHostPaths", (s) => sensitiveHostPaths({ home: "/nonexistent-h", envs: [{ DBUS_SESSION_BUS_ADDRESS: s, TMUX: s, GH_CONFIG_DIR: s }], binaries: [] })],
      ["composeReport", (s) => composeReport({ repo: "o/n", head: "o/n", number: 1, url: "https://github.com/o/n/pull/1", title: s, branch: "b", base: "main", by: "user", createdAt: 0, taskId: 1,
        status: "watching", next: 0, sent: 0, max: 10, since: "2026-01-01T00:00:00.000Z", seen: [], lastNewsAt: 0, errors: 0 },
      { state: "OPEN", title: s, head: "abc1234", base: "main", mergeable: "CONFLICTING", checks: [{ name: s, state: "failed" }], remarks: [{ id: "c1", kind: "comment", who: s, at: 1, text: s, where: s }], ignored: 0 },
      [{ name: s, text: s }])],
    ];
    const slow: string[] = [];
    let worst = 0;
    for (const [fname, f] of fns) {
      for (const [iname, s] of inputs) {
        const t = cpuNow();
        f(s);
        const ms = cpuNow() - t;
        worst = Math.max(worst, ms);
        if (ms >= 100) slow.push(`${fname}(${iname}): ${ms.toFixed(1)} ms`);
      }
    }
    console.log(`3.3j PR watch regexes on 1e6-char inputs: worst ${worst.toFixed(1)} ms`);
    expect(slow).toEqual([]);
  }, 120_000);
});

describe("Stage 3.4m (PiP's summary source, src/pip-compact.ts)", () => {
  test("leaveOutside and summarySource stay linear on 200 KB of unclosed or bare session-output openers", async () => {
    const { leaveOutside, summarySource } = await import("../src/pip-compact.ts");
    const N = 200_000;
    const inputs: [string, string][] = [
      ["openers", "<session-output>".repeat(N / 16)], ["bare openers", "<session-output ".repeat(N / 16)], ["no >", "<session-output".repeat(N / 15)],
      ["closers", "</session-output>".repeat(N / 17)], ["lt", "<".repeat(N)], ["mixed", "<session-output>x</session-output".repeat(N / 33)],
    ];
    const fns: [string, (s: string) => unknown][] = [
      ["leaveOutside", leaveOutside],
      ["summarySource", (s) => summarySource([{ role: "user", content: s }, { role: "assistant", content: [{ type: "text", text: s }] }, { role: "toolResult", toolName: "session_read", content: s }], new Set(["session_read"]))],
    ];
    const slow: string[] = [];
    let worst = 0;
    for (const [fname, f] of fns) {
      for (const [iname, s] of inputs) {
        const t = cpuNow();
        f(s);
        const ms = cpuNow() - t;
        worst = Math.max(worst, ms);
        if (ms >= 100) slow.push(`${fname}(${iname}): ${ms.toFixed(1)} ms`);
      }
    }
    console.log(`3.4m PiP summary source on 200 KB inputs: worst ${worst.toFixed(1)} ms`);
    expect(slow).toEqual([]);
  }, 60_000);
});

describe("Stage 3.7f (MCP tool schemas, src/mcp/tools.ts acceptSchema)", () => {
  test("a schema with catastrophic patterns validates an adversarial argument in well under 100 ms once accepted (ReDoS)", async () => {
    const { acceptSchema } = await import("../src/mcp/tools.ts");
    const { validateToolArguments } = await import("@earendil-works/pi-ai/utils/validation");
    const v = acceptSchema({
      type: "object",
      properties: { s: { type: "string", pattern: "^(a+)+$" }, e: { type: "string", format: "email" }, k: { type: "object", propertyNames: { pattern: "^(a|aa)+$" } } },
      patternProperties: { "^(a|a)+$": { type: "string" } },
    });
    expect(v.ok).toBe(true);
    if (!v.ok) return;
    const evil = `${"a".repeat(5000)}!`;
    const t = cpuNow();
    const args: any = validateToolArguments({ name: "x", description: "", parameters: v.schema } as any, { type: "toolCall", id: "1", name: "x", arguments: { s: evil, e: evil, k: { [evil]: 1 }, [evil]: "x" } } as any);
    const ms = cpuNow() - t;
    console.log(`3.7f adversarial MCP schema validation: ${ms.toFixed(1)}ms`);
    expect(args.s).toBe(evil);
    expect(ms).toBeLessThan(100);
  });

  test("a $ref into a place the keyword walk does not visit (x-*, examples) keeps no pattern; a nested $id is refused (ReDoS)", async () => {
    const { acceptSchema } = await import("../src/mcp/tools.ts");
    const { validateToolArguments } = await import("@earendil-works/pi-ai/utils/validation");
    const evil = { type: "string", pattern: "^(a+)+$" };
    expect(acceptSchema({ type: "object", properties: { s: { $id: "http://e/x", "x-e": evil, $ref: "#/x-e" } }, "x-e": { type: "string" } }).ok).toBe(false);
    const input = `${"a".repeat(5000)}!`;
    for (const raw of [
      { type: "object", properties: { s: { type: "array", items: { anyOf: [{ $ref: "#/x-hidden" }, { type: "string" }] } } }, "x-hidden": evil },
      { type: "object", properties: { s: { type: "array", items: { $ref: "#/examples/0" } } }, examples: [evil] },
    ]) {
      const v = acceptSchema(raw);
      expect(v.ok).toBe(true);
      if (!v.ok) continue;
      const t = cpuNow();
      const args: any = validateToolArguments({ name: "x", description: "", parameters: v.schema } as any, { type: "toolCall", id: "1", name: "x", arguments: { s: Array(20).fill(input) } } as any);
      const ms = cpuNow() - t;
      console.log(`3.7f adversarial MCP schema $ref validation: ${ms.toFixed(1)}ms`);
      expect(args.s.length).toBe(20);
      expect(ms).toBeLessThan(100);
    }
  });
});

describe("Stage 3.5a (a PR comment's body, src/github-write.ts)", () => {
  test("commentBodyRefusal's and commentWarnings' patterns stay linear: 1e6-character inputs in well under 100 ms each", async () => {
    const { checkCommentBody, commentBodyRefusal, commentWarnings } = await import("../src/github-write.ts");
    const inputs: [string, string][] = [
      ["\\n x1e6", "\n".repeat(1e6)], ["[\\n x5e5", "[\n".repeat(5e5)], ["blank x1e6", " ".repeat(1e6)], ["@ x1e6", "@".repeat(1e6)],
      ["/ x1e6", "/".repeat(1e6)], ["[ x1e6", "[".repeat(1e6)], ["< x1e6", "<".repeat(1e6)], ["(test + 1000 blanks) x1000", ("test" + " ".repeat(1000)).repeat(1000)],
      ["> x1e6", ">".repeat(1e6)], ["\\n> x5e5", "\n>".repeat(5e5)], ["ok + 1e6 blanks", "ok" + " ".repeat(1e6)], ["(ok to + 1000 blanks) x1000", ("ok to" + " ".repeat(1000)).repeat(1000)],
      ["(bors + 1000 tabs) x1000", ("bors" + "\t".repeat(1000)).repeat(1000)], ["(src + 1000 blanks) x1000", ("src" + " ".repeat(1000)).repeat(1000)],
      ["// x5e5", "//".repeat(5e5)], ["www. x25e4", "www.".repeat(25e4)], ["(href= + 1000 blanks) x1000", ("href=" + " ".repeat(1000)).repeat(1000)],
      ["(x@a + 1000 dashes) x1000", ("x@a" + "-".repeat(1000)).repeat(1000)], ["![ x5e5", "![".repeat(5e5)], ["<! x5e5", "a<".repeat(5e5)],
      // (review of 3.5a) other spaces, character references, definitions after container markers or over lines, .word
      ["\\u00A0 x1e6", "\u00A0".repeat(1e6)], ["&# x5e5", "&#".repeat(5e5)], ["&nbs x25e4", "&nbs".repeat(25e4)], ["&a1 x333333", "&a1".repeat(333_333)], ["]: x5e5", "]:".repeat(5e5)],
      ["(- > 1. + 1000 blanks) x1000 lines", ("- > 1. " + " ".repeat(1000) + "x\n").repeat(1000)], ["- x5e5", "- ".repeat(5e5)], ["[\\\\ x5e5", "[\\".repeat(5e5)],
      ["([a + 1000 blanks)\\n x1000", ("[a" + " ".repeat(1000) + "\n").repeat(1000)], ["\\n1 x5e5", "\n1".repeat(5e5)], [" .x", " ".repeat(1e6) + ".x"],
      // (Stage 3.7x) links with 0-2 slashes or backslashes, phrases inside words
      ["http: x2e5", "http:".repeat(2e5)], ["\\\\ x1e6", "\\".repeat(1e6)], ["(http:\\/ + 1000 a) x1000", ("http:\\/" + "a".repeat(1000)).repeat(1000)], ["(xok + 1000 dashes) x1000", ("xok" + "-".repeat(1000)).repeat(1000)], ["\\:\\/ x2.5e5", "\\:\\/".repeat(2.5e5)],
    ];
    const slow: string[] = [];
    let worst = 0;
    for (const [name, text] of inputs) {
      const t = cpuNow();
      commentBodyRefusal(text);
      commentWarnings(text);
      checkCommentBody(text);
      const ms = cpuNow() - t;
      worst = Math.max(worst, ms);
      if (ms >= 100) slow.push(`${name}: ${ms.toFixed(0)}ms`);
    }
    console.log(`3.5a comment body patterns, worst of ${inputs.length} 1e6-character inputs: ${worst.toFixed(1)}ms`);
    expect(slow).toEqual([]);
  }, 60_000);

  test("(Stage 9.9f) checkPrTitle and checkPrBody at their read caps: well under 100 ms each", async () => {
    const { checkPrBody, checkPrTitle } = await import("../src/github-write.ts");
    const slow: string[] = [];
    for (const [name, f] of [
      ["title a+1022 blanks+a", () => checkPrTitle(`a${" ".repeat(1022)}a`)], ["title 1024 blanks", () => checkPrTitle(" ".repeat(1024))],
      ["body (a + 80 blanks) to 64000", () => checkPrBody(("a" + " ".repeat(80) + "\n").repeat(780))], ["body [\\n to 64000", () => checkPrBody("[\n".repeat(32_000))],
      ["body ok to + blanks", () => checkPrBody(("ok to" + " ".repeat(79)).repeat(760))],
    ] as [string, () => unknown][]) {
      const t = cpuNow();
      f();
      const ms = cpuNow() - t;
      if (ms >= 100) slow.push(`${name}: ${ms.toFixed(0)}ms`);
    }
    expect(slow).toEqual([]);
  });
});

describe("Stage 3.5d (push: names, GitHub's and git's answers, src/push.ts, src/git-host.ts)", () => {
  test("push's patterns and parsers stay linear: 1e6-character inputs in well under 100 ms each", async () => {
    const { GITHUB_TOKEN_SHAPE, LFS_ATTR, lsRemoteHeads, parseDiffstat, porcelainFor, PUSH_GUARDED_BRANCHES } = await import("../src/push.ts");
    const { isPushBranch } = await import("../src/git-host.ts");
    const H = "a".repeat(40);
    const inputs: [string, string][] = [
      ["a x1e6", "a".repeat(1e6)], ["release x142857", "release".repeat(142_857)], ["prod- x2e5", "prod-".repeat(2e5)], ["ghp_ x25e4", "ghp_".repeat(25e4)],
      ["(ghp_ + 35 a) x25000", ("ghp_" + "a".repeat(35) + " ").repeat(25_000)], ["github_pat_ + 1e6 a", "github_pat_" + "a".repeat(1e6)], ["_ x1e6", "_".repeat(1e6)],
      ["(filter + 1000 blanks) x1000", ("filter" + " ".repeat(1000)).repeat(1000)], ["(filter= + 1000 blanks) x1000", ("filter=" + " ".repeat(1000)).repeat(1000)],
      ["\\t x1e6", "\t".repeat(1e6)], ["(hex\\trefs/heads/ + 1000 a) x1000", (H + "\trefs/heads/" + "a".repeat(1000) + "\n").repeat(1000)], ["\\0 x1e6", "\0".repeat(1e6)],
      [": x1e6", ":".repeat(1e6)], ["(1\\t + 1000 digits) x1000", ("1\t" + "9".repeat(1000) + "\0").repeat(1000)], ["!\\t x5e5", "!\t".repeat(5e5)],
      ["(*\\t + 1000 :) x1000", ("*\t" + ":".repeat(1000) + "\n").repeat(1000)],
    ];
    const slow: string[] = [];
    let worst = 0;
    for (const [name, text] of inputs) {
      const t = cpuNow();
      isPushBranch(text);
      PUSH_GUARDED_BRANCHES.test(text);
      GITHUB_TOKEN_SHAPE.test(text);
      LFS_ATTR.test(text);
      lsRemoteHeads(text, ["main", "a".repeat(1000)]);
      parseDiffstat(text);
      porcelainFor(text, "main");
      const ms = cpuNow() - t;
      worst = Math.max(worst, ms);
      if (ms >= 100) slow.push(`${name}: ${ms.toFixed(0)}ms`);
    }
    console.log(`3.5d push patterns, worst of ${inputs.length} 1e6-character inputs: ${worst.toFixed(1)}ms`);
    expect(slow).toEqual([]);
  }, 60_000);
});

describe("Stage 2.5 (code highlighting, public/lib.js highlight; from unit-ui-lib.test.ts in 4.7y)", () => {
  test("pathological inputs highlight in < 50 ms each and < 200 ms together (no backtracking or rescans)", async () => {
    const { loadLib } = await import("./helpers/source.ts");
    const { HIGHLIGHT_PATHOLOGICAL } = await import("./helpers/highlight-cases.ts");
    const UI = loadLib();
    const slow: string[] = [];
    let total = 0;
    for (const [l, s] of HIGHLIGHT_PATHOLOGICAL) {
      const t = cpuNow();
      UI.highlight(l, s);
      const ms = cpuNow() - t;
      total += ms;
      if (ms >= 50) slow.push(`${l}(${JSON.stringify(s.slice(0, 6))}…): ${ms.toFixed(1)} ms`);
    }
    console.log(`2.5 highlight, ${HIGHLIGHT_PATHOLOGICAL.length} pathological inputs: ${total.toFixed(1)} ms in all`);
    expect(slow).toEqual([]);
    expect(total).toBeLessThan(200);
  });
});

describe("Stage 2.0b–2.0c, 4.7p (markdown, public/lib.js renderMarkdown, lib.d/math.js; from unit-ui-lib.test.ts and render.test.ts in 4.8g)", () => {
  test("pathological markdown renders in < 500 ms each: closers after a URL, open brackets, big tables and pipe rows, bare URLs, math openers", async () => {
    const { loadLib } = await import("./helpers/source.ts");
    const { fakeDoc } = await import("./helpers/fakedom.ts");
    const { MD_LINEAR } = await import("./helpers/markdown-cases.ts");
    const UI = loadLib();
    const slow: string[] = [], out: string[] = [];
    for (const [name, make] of Object.entries(MD_LINEAR)) {
      const text = make();
      Bun.gc(true); // (the garbage of the one before is not this one's)
      const t = cpuNow();
      UI.renderMarkdown(fakeDoc, text);
      const ms = cpuNow() - t;
      out.push(`${name} ${ms.toFixed(0)}`);
      if (ms >= 500) slow.push(`${name}: ${ms.toFixed(0)} ms`);
    }
    console.log(`markdown, ${out.length} pathological inputs (ms): ${out.join(", ")}`);
    expect(slow).toEqual([]);
  }, 60_000);
});

describe("Stage 4.8g (from unit-sessions, unit-uploads, unit-auth, unit-mask)", () => {
  test("normalizeTitle on 1e6 blanks, sniffImage on a 10 MiB buffer (x1000), upload names of 1e6 characters: well under their bounds", async () => {
    const { loadLib } = await import("./helpers/source.ts");
    const { sniffImage, slugName, displayName } = await import("../src/upload.ts");
    const { UPLOAD_EVIL_NAMES } = await import("./helpers/timing-cases.ts");
    const UI = loadLib();
    let t = cpuNow();
    UI.normalizeTitle(" \t".repeat(500000) + "x");
    const title = cpuNow() - t;
    const big = new Uint8Array(10 * 1024 * 1024);
    big.set(new Uint8Array(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==", "base64")).slice(0, 16));
    t = cpuNow();
    for (let i = 0; i < 1000; i++) sniffImage(big);
    const sniff = cpuNow() - t;
    const names: string[] = [];
    for (const evil of UPLOAD_EVIL_NAMES) {
      t = cpuNow();
      slugName(evil);
      const a = cpuNow() - t;
      t = cpuNow();
      displayName(evil, "f");
      const b = cpuNow() - t;
      names.push(`${a.toFixed(1)}/${b.toFixed(1)}`);
      expect(a).toBeLessThan(200);
      expect(b).toBeLessThan(200);
    }
    console.log(`4.8g: normalizeTitle ${title.toFixed(1)} ms, sniffImage x1000 ${sniff.toFixed(1)} ms, slugName/displayName ${names.join(", ")} ms`);
    expect(title).toBeLessThan(100);
    expect(sniff).toBeLessThan(50);
  });

  test("with no login token stored, scanExhausted on 8.6 MB does no scan (< 200 ms); the token scan's 10 MiB worst cases stop at the budget (< 1 s each, maskExec < 1.5 s)", async () => {
    const { setTokenHashSource, scanExhausted, scanLoginTokens, maskExec, setMaskLog } = await import("../src/mask.ts");
    const { tokenScanWorst } = await import("./helpers/timing-cases.ts");
    const { randomBytes, createHash } = await import("node:crypto");
    setMaskLog(() => {});
    try {
      setTokenHashSource(() => undefined);
      const huge = "A".repeat(43 * 200_000);
      let t = cpuNow();
      expect(scanExhausted(huge)).toBe(false);
      const none = cpuNow() - t;
      const hash = createHash("sha256").update(randomBytes(32).toString("base64url")).digest(); // a token that never appears
      setTokenHashSource(() => hash);
      const worst = tokenScanWorst(), res: string[] = [];
      for (const [label, text] of worst) {
        t = cpuNow();
        const r = scanLoginTokens(text);
        const ms = cpuNow() - t;
        res.push(`${label} ${ms.toFixed(0)}`);
        expect(r.unscannedFrom).toBeGreaterThan(0);
        expect(ms).toBeLessThan(1000);
      }
      t = cpuNow();
      maskExec(worst[2]![1]);
      const mask = cpuNow() - t;
      console.log(`4.8g: scanExhausted (no token) ${none.toFixed(1)} ms; token scan ${res.join(", ")} ms; maskExec(10MiB adversarial) ${mask.toFixed(0)} ms`);
      expect(none).toBeLessThan(200);
      expect(mask).toBeLessThan(1500);
    } finally {
      setTokenHashSource(undefined);
      setMaskLog(undefined);
    }
  }, 60_000);
});

describe("Stage 5.0c (exact known values by one regular expression, src/mask.ts)", () => {
  test("with 1000 known values, maskExec of 100 KB takes well under half the old loop's time", async () => {
    let values0 = 0;
    const { maskExec, registerSecret, containsKnownSecret, knownSecretCount } = await freshMask();
    const { randomBytes } = await import("node:crypto");
    const values = Array.from({ length: 1000 }, () => randomBytes(18 + (values0++ % 12)).toString("base64url")); // (tokens: no shared prefix)
    for (const v of values) registerSecret(v);
    expect(knownSecretCount()).toBe(1000);
    const text = ("Some ordinary output of a tool, with paths /usr/lib/x and numbers 12345 in it. ".repeat(1300) + values[777]).slice(-100_000);
    const oldLoop = (t: string) => { let out = t; for (const s of values) if (out.includes(s)) out = out.split(s).join("[REDACTED]"); return out; };
    expect(maskExec(text)).toBe(oldLoop(text)); // (and the regular expression is made once, before the timing)
    // (a new string each call: the engine may keep the last result of the same string and expression; 20 calls a
    // sample: the thread's CPU clock moves in scheduler ticks, coarser than one call — maskExec's sample some 11 ms, the
    // old loop's some 95; Stage 12.1f: 20 calls and the least of 3, was 40 and 5 — 1.2 s of the file's CPU)
    const texts = Array.from({ length: 20 }, (_, k) => `${k} ${text}`);
    const best = (f: (t: string) => unknown) => { let m = Infinity; for (let k = 0; k < 3; k++) { const t = cpuNow(); for (const x of texts) f(x); m = Math.min(m, cpuNow() - t); } return m / texts.length; };
    const before = best(oldLoop), now = best(maskExec), has = best(containsKnownSecret);
    console.log(`5.0c: K=1000, 100 KB, a call: the old loop ${before.toFixed(2)} ms, maskExec ${now.toFixed(2)} ms, containsKnownSecret ${has.toFixed(2)} ms`);
    expect(now).toBeLessThan(before / 2);
  }, 30000);
});


describe("Stage 5.3l (an asset's first gzip, src/static.ts loadStatic)", () => {
  // (Stage 8.7k) An asset of a size the test picks (4 MiB of this checkout's own TypeScript, as a web build file), not
  // app.js: app.js shrank to 137 KB in wave 8.7 (gone in 8.8), its level-9 gzip 3-5 ms, and the request path's own CPU
  // (Request, headers, the stream; a scheduler tick) once reached 1.0 ms of a 1.0 ms bound under load. A gzip of 4 MiB is
  // some 100 ms, so the bound is tens of ms while the request path stays near 0; served as before when the gzip is made
  // on the calling thread (Bun.gzipSync in gzipBody: served = a gzip).
  test("an asset's first gzip request does no gzip on the calling thread: its CPU is well under a gzip of the same bytes", async () => {
    const { join } = await import("node:path");
    const { readdirSync } = await import("node:fs");
    const { gunzipSync } = await import("node:zlib");
    const { loadStatic, webUrl } = await import("../src/static.ts");
    const { ROOT } = await import("./helpers/env.ts");
    const SIZE = 4 << 20;
    const src = readdirSync(join(ROOT, "src")).filter((f) => f.endsWith(".ts")).sort().map((f) => readFileSync(join(ROOT, "src", f), "utf8")).join("\n");
    const raw = new TextEncoder().encode(src.repeat(Math.ceil(SIZE / src.length)).slice(0, SIZE));
    const serve = loadStatic(join(ROOT, "public"), { web: { hash: "t", files: [{ name: "big.js", body: raw }], main: "big.js", preload: [], css: { features: {} } } });
    const url = webUrl("big.js");
    // what a gzip of it costs this thread (level 9, as served; the least of three): the bound's measure, not a fixed number of ms
    let gzipCpu = Infinity, t = 0;
    for (let k = 0; k < 3; k++) { t = cpuNow(); Bun.gzipSync(raw, { level: 9 }); gzipCpu = Math.min(gzipCpu, cpuNow() - t); }
    // the request path: the answer comes at once; its body is made elsewhere (zlib's thread pool) and read after
    t = cpuNow();
    const r = serve(new Request(`http://x${url}`, { headers: { "accept-encoding": "gzip" } }), url)!;
    const served = cpuNow() - t;
    expect(gunzipSync(new Uint8Array(await r.arrayBuffer())).length).toBe(raw.length);
    console.log(`5.3l: an asset of ${raw.length} bytes, a level-9 gzip ${gzipCpu.toFixed(1)} ms of this thread's CPU, the first gzip request ${served.toFixed(1)} ms`);
    expect(served).toBeLessThan(gzipCpu / 3);
  }, 30000);
});

describe("Stage 5.7t1 (a script's first printing without whitespace, src/static.ts minifyScript)", () => {
  const pub = tmpHome("piayn-print-");
  test("a script asset's first request does not print it on the calling thread: its CPU is well under a synchronous printing of the same source", async () => {
    const { join } = await import("node:path");
    const { cpSync, rmSync, writeFileSync } = await import("node:fs");
    const { STATIC_ASSETS, assetHash, loadStatic, minifyScript } = await import("../src/static.ts");
    const { ROOT } = await import("./helpers/env.ts");
    // (Stage 8.8y3) A script asset of a size the test picks (4 MiB of plain functions and comments, in a copy of public/),
    // not app.js: app.js shrank to 124 KB (a printing 1.5-2.5 ms, a bound under 1 ms) and the request path's own CPU (a
    // 1 ms tick of the thread's clock) reached it under load (0.86 ms of 0.60, 0.69 of 0.64), and app.js goes in 8.8m.
    // A printing of 4 MiB is tens of ms, so the bound is too while the request path stays near 0; with the printing made
    // on the calling thread (transformSync in loadStatic's bodyFrom) served = a printing. The least of three of each.
    const name = STATIC_ASSETS.find((n) => n.endsWith(".js") && n !== "lib.js");
    expect(name).toBeDefined();
    cpSync(join(ROOT, "public"), pub, { recursive: true });
    const SIZE = 4 << 20;
    const part = (i: number) => `/* part ${i}: a comment the printing leaves out */\nfunction part${i}(a, b) {\n  const list = [a, b, ${i}];\n  if (a > b) {\n    return list.map((x) => x * 2 + ${i});\n  }\n  return { a: a, b: b, text: "part ${i}" };\n}\n`;
    const parts: string[] = [];
    for (let i = 0, n = 0; n < SIZE; i++) { parts.push(part(i)); n += parts[i]!.length; }
    const src = parts.join("");
    rmSync(join(pub, name!), { force: true });
    writeFileSync(join(pub, name!), src);
    const dot = name!.lastIndexOf(".");
    const url = `/assets/${name!.slice(0, dot)}.${assetHash(name!, new TextEncoder().encode(src))}${name!.slice(dot)}`;
    const sync = new Bun.Transpiler({ loader: "js", minifyWhitespace: true, deadCodeElimination: false });
    let printCpu = Infinity, served = Infinity, t = 0;
    for (let k = 0; k < 3; k++) {
      // what a printing of it costs this thread done synchronously (the transpiler's sync call): the bound's measure
      t = cpuNow();
      sync.transformSync(src);
      printCpu = Math.min(printCpu, cpuNow() - t);
      // the request path of a fresh server's first request: the answer comes at once; its body is printed on the
      // transpiler's thread and read after
      const serve = loadStatic(pub);
      t = cpuNow();
      const r = serve(new Request(`http://x${url}`), url)!;
      served = Math.min(served, cpuNow() - t);
      expect(await r.text()).toBe(await minifyScript(src));
    }
    console.log(`5.7t1: ${name} of ${src.length} characters, a synchronous printing ${printCpu.toFixed(1)} ms of this thread's CPU, the first request ${served.toFixed(1)} ms`);
    expect(served).toBeLessThan(printCpu / 3);
  }, 30000);
});
