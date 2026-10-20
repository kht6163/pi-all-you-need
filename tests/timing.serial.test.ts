// Wall-clock guards that only hold on an unloaded machine (Stage 3.0c). `bun run test` runs the suite with --parallel
// first, then every *.serial.test.ts file on its own (package.json "test"), so these bounds are measured without other
// test workers competing for the CPU; they are not widened for the parallel run. A plain `bun test` (one process, files
// one after another) runs them too. Put a guard here only when it fails under the parallel run, and keep it
// self-contained (its own imports and setup). Run:
//   bun test tests/timing.serial.test.ts
import { describe, expect, test } from "bun:test";
import { cleanEnv } from "./helpers/env.ts";

cleanEnv();

describe("Stage 1.9 (from unit-mask-streams.test.ts)", () => {
  test("1 MiB of prose in 64-character chunks streams in < 1 s (StreamMasker and StreamingPrefix, exec and display masks)", async () => {
    const { maskExec, maskAll, registerSecret, StreamMasker, StreamingPrefix } = await import("../src/mask.ts");
    registerSecret("serial-known-secret-24680-xyz"); // as in unit-mask-streams, where earlier tests had registered secrets
    const prose = "the quick brown fox jumps over the lazy dog, then naps in the sun for a while\n".repeat(Math.ceil((1 << 20) / 80));
    const out: string[] = [];
    for (const mask of [maskExec, maskAll]) {
      let t = performance.now();
      const sm = new StreamMasker(() => {}, mask);
      for (let i = 0; i < prose.length; i += 64) sm.push(prose.slice(i, i + 64));
      sm.flush();
      const a = performance.now() - t;
      t = performance.now();
      const sp = new StreamingPrefix(mask);
      for (let i = 64; i <= prose.length; i += 64) sp.get(prose.slice(0, i));
      const b = performance.now() - t;
      out.push(`${mask === maskExec ? "exec" : "all"}: StreamMasker ${a.toFixed(0)}ms, StreamingPrefix ${b.toFixed(0)}ms`);
      expect(a).toBeLessThan(1000);
      expect(b).toBeLessThan(1000);
    }
    console.log(`1.9 1 MiB prose, 64-char steps: ${out.join("; ")}`);
  }, 60000);
});

describe("Stage 3.2g (fence linearity, src/fence.ts)", () => {
  test("unfence and a webhook's payloadText stay linear: '<' + 1e6 blanks / invisible characters in well under 100 ms", async () => {
    const { unfence } = await import("../src/fence.ts");
    const { payloadText } = await import("../src/webhooks.ts");
    const inputs = ["<" + " ".repeat(1e6), "<" + "​".repeat(1e6), "< /" + " ".repeat(1e6), ("<" + " ".repeat(100)).repeat(10_000)];
    const out: string[] = [];
    for (const s of inputs) {
      let t = performance.now();
      unfence(s, "webhook-payload");
      const a = performance.now() - t;
      t = performance.now();
      payloadText({ raw: s });
      const b = performance.now() - t;
      out.push(`${a.toFixed(1)}/${b.toFixed(1)}ms`);
      expect(a).toBeLessThan(100);
      expect(b).toBeLessThan(100);
    }
    console.log(`3.2g unfence/payloadText on 1e6-char runs: ${out.join(", ")}`);
  });
});
