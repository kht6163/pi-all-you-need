// (Stage 10.4v, SR4 S5) The copy preview of GET /api/projects/:id/worktree (src/worktrees.ts previewCopy, D490) under
// load: past COPY_PREVIEW_MS its git is really ended (the run's signal aborted: a local project's run and an SSH
// host's alike take it) and no file's size is asked after; overlapping asks for the same project and rule share one
// preview (copyPreviews), a finished one is kept COPY_PREVIEW_KEEP_MS, another rule or project is its own.
// A fake backend (no git, no files). Run: bun run t tests/worktree-preview.test.ts
import { describe, expect, test } from "bun:test";
import { copyPreviews, previewCopy } from "../src/worktrees.ts";

type Opts = { signal?: AbortSignal };
/** A backend whose `git ls-files` answers `files` (after `listMs`, or never: only its signal ends it), each fileInfo after `infoMs`. */
function backend(kind: "local" | "ssh", o: { files: string[]; listMs?: number; infoMs?: number }) {
  const seen = { lists: 0, infos: 0, signals: [] as (AbortSignal | undefined)[] };
  const b: any = {
    kind,
    pathKind: async () => "missing",
    repoAbove: async () => undefined,
    run: (argv: string[], opts: Opts) => {
      if (!argv.includes("ls-files")) return Promise.resolve({ code: 1, stdout: "", stderr: "", truncated: false, timedOut: false });
      seen.lists++;
      seen.signals.push(opts.signal);
      const answer = { code: 0, stdout: o.files.map((f) => `${f}\0`).join(""), stderr: "", truncated: false, timedOut: false };
      return new Promise((resolve) => {
        const killed = () => resolve({ code: null, stdout: "", stderr: "", truncated: false, timedOut: false });
        if (opts.signal?.aborted) return killed();
        opts.signal?.addEventListener("abort", killed, { once: true });
        if (o.listMs !== undefined) setTimeout(() => resolve(answer), o.listMs);
      });
    },
    fs: { call: async (op: string) => { if (op !== "fileInfo") return { ok: false }; seen.infos++; await Bun.sleep(o.infoMs ?? 0); return { ok: true, value: { kind: "file", size: 3 } }; } },
  };
  return { b, seen };
}
const PLAN = { use: "custom" as const, patterns: ["*.env"] };
const files = (n: number) => Array.from({ length: n }, (_, i) => `f${i}.env`);

describe("the copy preview under load (SR4 S5)", () => {
  for (const kind of ["local", "ssh"] as const) {
    test(`${kind}: past its time the preview's git is ended (its run's signal aborted)`, async () => {
      const { b, seen } = backend(kind, { files: files(3) }); // ls-files never answers
      const t0 = performance.now();
      expect(await previewCopy(b, "/r", PLAN, 50)).toBeUndefined();
      expect(performance.now() - t0).toBeLessThan(1000);
      expect([seen.lists, seen.signals[0]?.aborted]).toEqual([1, true]); // before: no signal, git ran on (up to 120 s)
    });
  }

  test("past its time no more file sizes are asked", async () => {
    const { b, seen } = backend("local", { files: files(400), listMs: 0, infoMs: 20 });
    expect(await previewCopy(b, "/r", PLAN, 60)).toBeUndefined();
    const at = seen.infos;
    await Bun.sleep(150);
    expect(seen.infos).toBeLessThanOrEqual(at + 16); // (those already asked end) — before: all 400
    expect(seen.infos).toBeLessThan(100);
  });

  test("overlapping asks share one preview; a finished one is kept for a while; another rule or project is its own", async () => {
    let t = 0;
    const previews = copyPreviews({ keepMs: 10_000, now: () => t });
    const { b, seen } = backend("local", { files: files(2), listMs: 30 });
    const [x, y] = await Promise.all([previews("p1", b, "/r", PLAN), previews("p1", b, "/r", PLAN)]);
    expect(x).toEqual({ use: "custom", count: 2, bytes: 6, files: [{ path: "f0.env", size: 3 }, { path: "f1.env", size: 3 }] });
    expect([y, seen.lists]).toEqual([x, 2]); // one preview: its two ls-files (the patterns', the standard rules')
    t = 9_000;
    expect([await previews("p1", b, "/r", PLAN), seen.lists]).toEqual([x, 2]);
    await previews("p1", b, "/r", { use: "custom", patterns: ["*.key"] });
    await previews("p2", b, "/r", PLAN);
    expect(seen.lists).toBe(6);
    t = 19_001; // kept 10 s from its end
    await previews("p1", b, "/r", PLAN);
    expect(seen.lists).toBe(8);
  });

  test("a preview that timed out is kept too (the next GET does not start the walk again at once)", async () => {
    let t = 0;
    const previews = copyPreviews({ ms: 40, keepMs: 10_000, now: () => t });
    const { b, seen } = backend("ssh", { files: files(2) }); // never answers
    expect(await previews("p1", b, "/r", PLAN)).toBeUndefined();
    expect(await previews("p1", b, "/r", PLAN)).toBeUndefined();
    expect([seen.lists, seen.signals.every((s) => s?.aborted)]).toEqual([1, true]);
  });
});
