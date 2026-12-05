// Stage 9.4d: the web tests' waitFor (tests/helpers/web.ts) gives the page its time limit after the lazy chunks on their
// way came (web/core/chunk.ts chunksIn, Stage 9.4c, D447): a chunk's import (more than 1 s on a loaded machine) is not in
// RTL's second. A time limit of 100 ms here, chunks of 300 ms: RTL's waitFor alone fails each.
import { describe, expect, test } from "bun:test";
import { webEnv } from "./helpers/web.ts";

const W = await webEnv();
const { act, render, waitFor } = W;
const { chunk } = await import("../web/core/chunk.ts");
const { lazyPart } = await import("../web/core/lazy-part.tsx");
const later = <T,>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));

describe("Stage 9.4d: W.waitFor and the lazy chunks", () => {
  test("a chunk on its way when it is called: its end first, then the time limit", async () => {
    let got = "";
    void chunk(later(300, "here")).then((m) => { got = m; });
    await waitFor(() => expect(got).toBe("here"), { timeout: 100 });
  });

  test("a lazy part asked for by the render: drawn within the limit counted after its chunk", async () => {
    const Part = lazyPart(() => later(300, () => <p id="w94-part">part</p>));
    await act(async () => { render(<Part />); });
    expect(document.getElementById("w94-part")).toBeNull();
    await waitFor(() => expect(document.getElementById("w94-part")).not.toBeNull(), { timeout: 100 });
  });

  test("a chunk asked for while RTL waits (an answer drew a lazy part): its end, then a check again", async () => {
    let got = "";
    setTimeout(() => { void chunk(later(300, "late")).then((m) => { got = m; }); }, 20);
    await waitFor(() => expect(got).toBe("late"), { timeout: 100 });
  });

  test("no chunk: the limit is RTL's (what never comes still fails)", async () => {
    const t0 = performance.now();
    await expect(waitFor(() => expect(1).toBe(2), { timeout: 100 })).rejects.toThrow();
    expect(performance.now() - t0).toBeLessThan(5000);
  });
});
