// The browser e2e files (Stage 4.6g): what tests/e2e.test.ts and the module files tests/e2e-<n>.test.ts share. The
// modules of tests/e2e.d/ (rules: tests/e2e.d/README.md) are spread over E2E_FILES files that bun test --parallel runs
// side by side, each with its own Chrome and its own two stub servers (one ~85 s file was the full run's longest);
// tests/e2e.test.ts keeps the app's shared flows and the fragment registries. Loading this file has no side effects:
// e2eModuleFile registers the tests when a module file calls it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, realpathSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { controlPathMax } from "../../src/platform/sun-path.ts";
import { findChrome, launchBrowser, type Browser } from "./browser.ts";
import { E2E_RECOVER_MS, E2E_SLOW, E2E_STEP_MS, e2eServerEnv, loadE2ESteps, osMedia, recoverAfterFailure, runStep, takeErrors, type E2ECtx, type E2EModule } from "./e2e.ts";
import { cleanEnv, removedAtEnd, ROOT, tmpHome } from "./env.ts";
import { startServer, TEST_PROJECT, TEST_WEB_CACHE, type Srv } from "./server.ts";

/**
 * How many module files there are: tests/e2e-1.test.ts .. tests/e2e-<E2E_FILES>.test.ts (tests/helpers.test.ts checks
 * that exactly these exist and that each runs its own share). More files: shorter files, one more Chrome each.
 */
export const E2E_FILES = 3;

/**
 * How long each module of tests/e2e.d takes (ms, its steps' times summed, rounded to 100; Stage 5.4n): what e2eShare
 * weighs. Every third module by name had put pip, design and archify-card together (one file 52 s, the others 32 s;
 * since then pip, background and mcp, 48 s against 29 and 35). A module not listed weighs E2E_WEIGHT_NEW. Refresh it
 * with tests/timings.json (docs/testing-ops.md §1): `bun test --parallel tests/e2e > /tmp/e2e.log 2>&1`, then
 * `e2eWeights(<that text>)` (the steps of a failed run are not a module's time: use a run with no failure). A new
 * module adds its own line at the end (measured alone) until the next refresh. Refreshed in Stage 8.8z2: the mean of
 * three full runs after wave 8.8, all 75 modules (8.1l had refreshed it after wave 8.1, 7.8j after wave 7.8's faster
 * stub; 6.9l's weights had pip 11.6 s and phone-keyboard 19.7 s).
 */
export const E2E_WEIGHTS: Record<string, number> = {
  "about-card": 1000, "activity-fold": 1400, "agent-defs": 1100, "agent-models-tab": 1000, "all-designs": 1300,
  "archify-card": 5700, ask: 1100, attachments: 1500, "aux-streams": 300, background: 9400, "boot-preload": 1900,
  cleanup: 1200, "composer-ime": 800, "composer-send": 1400, "context-panel": 500, "core-menus": 1700, design: 4700,
  "design-archify": 3100, "design-phone": 1200, "design-system": 3000, "design-tool": 3300, "device-cache": 8200,
  endpoints: 600, "ext-switches": 1000, files: 1900, "find-empty": 600, "fork-menu": 1100, glass: 1900, "group-fold": 200,
  header: 500, held: 500, home: 2000, "home-menu": 300, "html-preview": 2100, icons: 100, incoming: 1300, "lang-load": 1400,
  limits: 800, "log-visibility": 4600, mcp: 6100, "mcp-remote": 3300, "memory-call": 1600, "new-busy": 1500,
  "no-progress": 400, "one-root": 200, overview: 1200, "page-scroll": 2600, peek: 3200, "phone-keyboard": 14000, pip: 15000,
  "pr-comment": 800, "pr-watch": 600, priority: 1300, progress: 2000, push: 1100, "queue-modes": 2800,
  "queue-phone": 1000, "quote-reply": 3000, render: 1900, "run-failure": 4600, "running-now": 1100, schedules: 2200,
  "session-ctx": 1800, "session-gone": 900, "session-tags": 700, "sidebar-tree": 200, spend: 3500, ssh: 2000,
  "ssh-warm": 600, "stream-park": 300, "stream-watch": 1900, subagents: 5000, "subagents-board": 1700, teams: 3600,
  thinking: 300, "touch-targets": 900, webhooks: 700, workflow: 700, "worktree-later": 500, "worktree-setup": 3000,
  "changes-tab": 1500, // (Stage 9.9b; the integrator sorts it in)
  "top-menu": 1200, // (Stage 9.9a3; the integrator sorts it in)
  commit: 1800, // (Stage 9.9e; the integrator sorts it in)
  "change-comments": 2500, // (Stage 9.9g; the integrator sorts it in)
  "pr-create": 1800, // (Stage 9.9f; the integrator sorts it in)
  "board-view": 1500, // (Stage 10.0c; the integrator sorts it in)
  "ssh-keychain": 2500, // (Stage 10.6s; the integrator sorts it in. Stage 10.6ae: back from 1000 — touch-targets makes its own team row now, its place in the files no longer matters)
};
/** What a module missing from E2E_WEIGHTS weighs (ms): about a middle one's time. */
export const E2E_WEIGHT_NEW = 1500;

/** A run's module times from `bun test` output of the e2e files: "<file>: <step> [<t>ms|s]" lines summed per module. */
export function e2eWeights(output: string): Record<string, number> {
  const w: Record<string, number> = {};
  for (const m of output.matchAll(/^\(pass\) browser e2e modules \(file \d+ of \d+, headless Chrome\) > ([\w-]+): .* \[([\d.]+)(ms|s)\]$/gm)) {
    w[m[1]!] = (w[m[1]!] ?? 0) + Number(m[2]) * (m[3] === "s" ? 1000 : 1);
  }
  return Object.fromEntries(Object.entries(w).sort(([a], [b]) => (a < b ? -1 : 1)).map(([k, v]) => [k, Math.max(100, Math.round(v / 100) * 100)]));
}

/**
 * The modules file `n` (1..E2E_FILES) runs (Stage 5.4n: by weight, was every E2E_FILES-th by name): the heaviest first
 * (E2E_WEIGHTS; a tie by name), each to the file with the least so far (the lowest number on a tie), so the files end
 * near each other's time; a new module needs no list edited (it weighs E2E_WEIGHT_NEW until the table is refreshed).
 * A file runs its modules in byte order of their names. Every module is in exactly one file; the same names give the same
 * shares. `name`: a module's name (its file, ".ts" dropped).
 */
export function e2eShare<T>(mods: T[], n: number, files = E2E_FILES, weights: Record<string, number> = E2E_WEIGHTS, name: (m: T) => string = e2eModuleName): T[] {
  if (!Number.isInteger(n) || n < 1 || n > files) throw new Error(`e2e module file ${n}: not one of 1..${files}`);
  const weight = (m: T) => weights[name(m)] ?? E2E_WEIGHT_NEW;
  const order = mods.map((m, i) => ({ m, i, w: weight(m), k: name(m) })).sort((a, b) => b.w - a.w || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  const load = Array.from({ length: files }, () => 0), at = new Map<number, number>();
  for (const x of order) {
    const f = load.indexOf(Math.min(...load));
    load[f]! += x.w;
    at.set(x.i, f);
  }
  return mods.filter((_, i) => at.get(i) === n - 1);
}
/** A module's name: its file without ".ts" (a string is taken as one). */
export const e2eModuleName = (m: unknown): string => String(typeof m === "string" ? m : (m as { file: string }).file).replace(/\.ts$/, "");

/**
 * (Stage 8.8b, D431) The e2e's test feature folder (tests/fixtures/web-feature: entries, hooks, stream handlers, an
 * overlay, a command, a stylesheet; it records in window.e2eFragment). The fragment server builds it in as one more
 * feature (E2E_FEATURE_ENV); the steps of tests/e2e.test.ts check it, and the modules see it: a composer text that
 * starts with "!" is taken by its submit handler. (Until then: the fragments app.d/zz-e2e.js and css.d/zz-e2e.css in a
 * copy of public/, PIAYN_PUBLIC_DIR.)
 */
export const E2E_FEATURE = join(ROOT, "tests", "fixtures", "web-feature");
/**
 * The fragment server's environment: PIAYN_WEB_EXTRA (src/web-build.ts) and its own web build cache next to the test
 * runs' (the bundle with the feature is another source hash; the production one's folder is left as it is).
 */
export const E2E_FEATURE_ENV = { PIAYN_WEB_EXTRA: E2E_FEATURE, PIAYN_WEB_CACHE: `${TEST_WEB_CACHE.PIAYN_WEB_CACHE}-e2e` } as const;

/**
 * (Stage 10.6n) The temp folder short enough for the servers' SSH control sockets: the fragment server's home is
 * <tmp>/piayn-e2e-<n>-XXXXXX/frag-home and a host's socket <home>/data/run/ssh/<host id>.sock, which the app keeps
 * under controlPathMax (86 bytes on macOS, 90 on Linux; longer: the host latches socket_path_long, the ssh and
 * mcp-remote modules' first steps). macOS's own TMPDIR (/private/var/folders/xx/.../T/) is too long for it: this file's
 * TMPDIR is then a fresh folder under /tmp, as `bun run test` gives every file (scripts/test-run.ts), removed at the end.
 */
function shortTmp(n: number): void {
  const sock = join(realpathSync(tmpdir()), `piayn-e2e-${n}-XXXXXX`, "frag-home", "data/run/ssh", "h0123456789.sock");
  if (Buffer.byteLength(sock) > controlPathMax()) process.env.TMPDIR = removedAtEnd(realpathSync(mkdtempSync("/tmp/p")));
}

/**
 * Module file `n` (tests/e2e-<n>.test.ts calls this, and nothing else): one headless Chrome (Korean) and two stub
 * servers, the fragment server (E2E_FEATURE_ENV: the test feature built in, the seeded TEST_PROJECT, every module's serverEnv, as in one file
 * before) and a main server with the seeded TEST_PROJECT (no fragments; a session made there is ctx.sid); then the steps
 * of this file's share of the modules (e2eShare), each a test named "<module>: <step>", and the console check. Without
 * Chrome: one skipped test.
 */
export function e2eModuleFile(n: number): void {
  cleanEnv();
  shortTmp(n);
  const chrome = findChrome();
  if (!chrome) {
    console.warn(`tests/e2e-${n}.test.ts: skipped, no Chrome or Chromium found (set CHROME_BIN=/path/to/chrome to run it)`);
    test.skip(`browser e2e modules (file ${n}): no Chrome found (set CHROME_BIN)`, () => {});
    return;
  }
  describe(`browser e2e modules (file ${n} of ${E2E_FILES}, headless Chrome)`, () => {
    // every module is loaded (the fragment server gets their merged serverEnv, as when they shared one file); this
    // file runs its share
    const all = loadE2ESteps();
    const mine: E2EModule[] = e2eShare(all, n);
    const ctx = {} as E2ECtx;
    let srv: Srv | undefined, fragSrv: Srv | undefined, browser: Browser | undefined;
    // registered before tmpHome's own afterAll (hooks run in registration order): Chrome and the servers stop first,
    // then their folders go
    // (Stage 10.6n) its own timeout: Chrome's close may take 2 s for Browser.close and 1.5 s more for SIGTERM (macOS's
    // runner, under load: bun's default 5 s for a hook ran out, "(unnamed)" failed and the processes were killed)
    afterAll(async () => {
      await browser?.close();
      await Promise.all([srv?.stop(), fragSrv?.stop()]);
    }, 20_000);
    const tmp = tmpHome(`piayn-e2e-${n}-`);
    beforeAll(async () => {
      // all settle before a failure is thrown, so afterAll stops whichever did start
      const [s, f, b] = await Promise.allSettled([
        // (Stage 4.8b) lagProbe: a failing step says whether its server's event loop stalled
        startServer({ home: join(tmp, "home"), seedProject: true, lagProbe: true }).then((x) => (srv = x)),
        startServer({ home: join(tmp, "frag-home"), env: { ...E2E_FEATURE_ENV, ...e2eServerEnv(all) }, seedProject: true, lagProbe: true }).then((x) => (fragSrv = x)),
        // the browser's language is Korean: the app starts in ko (no stored choice in the fresh profile). With the
        // back/forward cache, as a person's Chrome has it (Stage 5.4n turned it off here: a page an earlier module left
        // for the other origin stayed frozen there with the device cache's IndexedDB write of its pagehide under way, so
        // the next page of its origin could not open the database at all; that was the app's, app.d/device-cache.js
        // dcFlushAll, fixed in Stage 5.5n: tests/e2e.d/device-cache.ts)
        launchBrowser(chrome, ["--lang=ko", "--accept-lang=ko"]).then((x) => (browser = x)),
      ]);
      for (const r of [s, f, b]) if (r.status === "rejected") throw r.reason;
      // (Stage 10.6n) the OS's media settings fixed (OS_MEDIA: a Mac's Reduce motion / transparency are not the app's to test here)
      await osMedia(browser!.page);
      const r = await fetch(`${srv!.base}/api/sessions`, { method: "POST", headers: { origin: srv!.base, "content-type": "application/json" }, body: JSON.stringify({ projectId: TEST_PROJECT }) });
      if (!r.ok) throw new Error(`the main server's first session: POST /api/sessions -> ${r.status}`);
      const sid = String(((await r.json()) as { id: string | number }).id);
      Object.assign(ctx, { page: browser!.page, srv, fragSrv, tmp, projDir: realpathSync(join(tmp, "home", "workspace")), sid });
    }, E2E_STEP_MS);

    // each module starts in a fresh session (README rule 2); a failing step prints the page's and the servers' state
    // (runStep: its own deadline at the step's timeout, E2E_RECOVER_MS more for bun's), and what it left is undone before
    // the next module's first step (Stage 4.8b: 4.7v's limits step left a run waiting for the stub model's limit, and
    // the 17 steps after it that asked the stub model waited behind its gate), so a failure stays in its module
    let dirty: string | undefined;
    for (const m of mine) m.steps.forEach((s, i) => {
      const name = `${m.file.replace(/\.ts$/, "")}: ${s.name}`, ms = (s.timeout ?? E2E_STEP_MS) * E2E_SLOW;
      test(name, async () => {
        if (i === 0 && dirty !== undefined) {
          const after = dirty; dirty = undefined;
          const did = await recoverAfterFailure(ctx);
          // (Stage 4.8f) what the failure and the reset left in page.errors is its, not this module's
          const left = takeErrors(ctx.page, `${after} (its recovery)`);
          console.error(`[e2e] before ${name}, after the failed ${after}: ${did}${left.length ? `; ${left.length} page error(s) since it taken: ${JSON.stringify(left).slice(0, 600)}` : ""}`);
        }
        try { await runStep(ctx, name, s.run, ms); } catch (e) { dirty = name; throw e; }
      }, ms + E2E_RECOVER_MS);
    });

    // (Stage 4.8f) each step fails on its own page errors (runStep) and takes them; this sees those after the last step
    test("no console errors", () => {
      expect(ctx.page.errors).toEqual([]);
    });
  });
}
