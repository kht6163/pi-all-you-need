// 2: a second `serve` on the same home is refused (the bun:sqlite lock, D511) with a reason, while the first runs.
import { Fail, must, serve, stop, type Step } from "./_lib.ts";

export default {
  n: 2, name: "second-serve-refused", limitMs: 120_000,
  async run() {
    const first = await serve();
    try {
      const s2 = await serve({ ms: 30_000, expectFail: true });
      await stop(s2);
      throw new Fail("a second server started on the same home");
    } catch (e: any) {
      if (!(e instanceof Fail) || e.message.startsWith("a second")) throw e;
      const out = String(e.out ?? "");
      must(e.code !== undefined && e.code !== null && e.code !== 0, `no clean refusal: ${e.message}`);
      must(/refus|in use|already|another piayn/i.test(out), `refusal without a reason: ${out.slice(-200)}`);
      return out.trim().split("\n").at(-1)!.slice(0, 160);
    } finally { await stop(first); }
  },
} satisfies Step;
