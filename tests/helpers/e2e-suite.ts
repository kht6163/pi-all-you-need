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
 * weighs on a Mac (Stage 12.1b, D612: E2E_WEIGHTS_LINUX elsewhere, e2eWeightTable). Every third module by name had
 * put pip, design and archify-card together (one file 52 s, the others 32 s; since then pip, background and mcp, 48 s
 * against 29 and 35). A module not listed weighs E2E_WEIGHT_NEW.
 * (Stage 10.6bc) The times are CI's macOS runner's now (the job where the e2e files' ends decide its time: macOS B), not
 * a developer's: there a module takes 1.5-8x its local time, and not in one ratio (pip 36.5 s against 13, about-card
 * 7.9 against 1.0 - the first module of a file has its Chrome's first pages). Refresh it with the CI timings
 * (docs/testing-ops.md section 1): the log of a green run's macos-b job (`gh run view -R kht6163/pi-all-you-need --job
 * <id> --log`), each line's "<job> TAB <step> TAB <time> " prefix cut, then `e2eWeights(<that text>)`; the mean of two
 * runs or more (a macOS VM can be 1.5x another's). A new module adds its own line at the end (its mac time, or twice its
 * local one) until the next refresh. Before: Stage 8.8z2's local times (the mean of three full runs after wave 8.8).
 * Refreshed in Stage 10.6bc: the mean of runs 48092086511 and 48084456573 (after SE, SE2, SG and SW), all 87 modules.
 * (Stage 11.7n) Modules whose steps went (their checks in web-* tests) or were merged (commit into changes-tab): their
 * time less the audit's estimate of what went (.wt/notes/11.6 TA3, TA3b), until the next refresh (also Stage 11.7w, 11.7x).
 */
export const E2E_WEIGHTS: Record<string, number> = {
  "about-card": 7900, "activity-fold": 2900, "agent-defs": 8100, "agent-graph": 3000, "agent-models-tab": 2000, "all-designs": 6300,
  "archify-card": 6200, ask: 10800, attachments: 4900, "aux-streams": 1400, background: 14400, "board-view": 2500,
  "boot-preload": 6000, "change-comments": 4300, "changes-tab": 7500, cleanup: 5300,
  "composer-ime": 3000, "composer-send": 1900, "context-panel": 2000, "core-menus": 7400, design: 20500,
  "design-archify": 17900, "design-phone": 4800, "design-system": 12700, "design-tool": 16900, "device-cache": 22000,
  endpoints: 2500, "ext-switches": 6900, files: 8800, "find-empty": 2200, "fork-menu": 2300, glass: 3900,
  "group-fold": 2300, header: 1300, held: 2400, home: 7000, "home-menu": 1100, "html-preview": 4300, icons: 900,
  incoming: 3300, "lang-load": 3200, limits: 3100, "log-visibility": 14400, mcp: 18000, "mcp-remote": 13800,
  "memory-call": 4900, "new-busy": 2300, overview: 2100, "page-scroll": 12700,
  peek: 11600, "phone-keyboard": 28900, pip: 36500, "pr-comment": 4000, "pr-create": 7100, "pr-watch": 4300,
  priority: 5600, progress: 7400, push: 7200, "queue-modes": 8600, "queue-phone": 4400, "quote-reply": 9000,
  render: 4400, "run-failure": 3500, "running-now": 5300, schedules: 4500, "session-ctx": 9000,
  "session-tags": 3300, "sidebar-tree": 2100, spend: 10900, ssh: 12900, "ssh-keychain": 9300,
  "stream-park": 2100, "stream-watch": 3500, subagents: 14800, "subagents-board": 13000, teams: 20800, thinking: 1100,
  "top-menu": 2500, "touch-targets": 9500, webhooks: 1500, workflow: 3400, "work-detail": 3600, "worktree-later": 4800,
  "worktree-setup": 6100,
  update: 2000, // (Stage 11.4k, no minute's wait: twice its local time, until the next refresh)
  "tool-peek": 3400, // (Stage 10.9x: twice its local time, until the next refresh)
  skills: 2700, // (Stage 11.1e: twice its local time, until the next refresh)
  "bare-paths": 2400, // (Stage 11.1r: twice its local time, until the next refresh)
  "cleanup-git": 6200, // (Stage 11.9z: twice its local time, until the next refresh)
  todo: 3400, // (Stage 12.0a, with progress's todo step: twice its local time, until the next refresh)
};
/**
 * (Stage 12.1b, D612) The same on Linux: where the merge lane (.wt/notes/merge3.sh), a developer's `bun run e2e` and
 * CI's Linux e2e job run them. A module's macOS time is 1.5-8x its Linux one, and not in one ratio, so the macOS table
 * left Linux's files apart (e2e-1 93 s, e2e-2 79 s, e2e-3 82 s in tests/timings.json; 127, 108 and 103 s of steps in
 * the run below); with this one the shares are within 0.1 s of each other in that run's times. e2eWeightTable picks the
 * table by the platform. Refresh it from one `bun run e2e` on this machine at a load under 15, the e2e files alone:
 * `e2eWeights(<its whole output>)` (the merge lane's log keeps too few of the step lines). A new module adds its line
 * to both tables: here its local time, in E2E_WEIGHTS twice that (above). Made from the run of Stage 12.1b's second
 * commit (load 15-31, 258 tests in 129 s).
 */
export const E2E_WEIGHTS_LINUX: Record<string, number> = {
  "about-card": 3700, "activity-fold": 1100, "agent-defs": 3300, "agent-graph": 3600, "agent-models-tab": 1400,
  "all-designs": 4100, "archify-card": 4200, ask: 4100, attachments: 3300, "aux-streams": 1300, background: 11200,
  "bare-paths": 1900, "board-view": 3100, "boot-preload": 3100, "change-comments": 4500, "changes-tab": 3900,
  cleanup: 4600, "cleanup-git": 2700, "composer-ime": 1600, "composer-send": 1200, "context-panel": 2500,
  "core-menus": 3600, design: 10300, "design-archify": 7500, "design-phone": 3100, "design-system": 9600,
  "design-tool": 13600, "device-cache": 15000, endpoints: 1300, "ext-switches": 2500, files: 2200, "find-empty": 800,
  "fork-menu": 600, glass: 1600, "group-fold": 400, header: 600, held: 900, home: 1900, "home-menu": 600,
  "html-preview": 1700, icons: 300, incoming: 1700, "lang-load": 1600, limits: 1000, "log-visibility": 6800,
  mcp: 12400, "mcp-remote": 4200, "memory-call": 3000, "new-busy": 2000, overview: 1000, "page-scroll": 4300,
  peek: 6200, "phone-keyboard": 8000, pip: 22800, "pr-comment": 2300, "pr-create": 2800, "pr-watch": 2400,
  priority: 3500, progress: 2600, push: 2500, "queue-modes": 4000, "queue-phone": 2500, "quote-reply": 5000,
  render: 1800, "run-failure": 3300, "running-now": 3400, schedules: 3700, "session-ctx": 3700, "session-tags": 2000,
  "sidebar-tree": 1000, skills: 3500, spend: 4900, ssh: 4400, "ssh-keychain": 7000, "stream-park": 600,
  "stream-watch": 2700, subagents: 8400, "subagents-board": 4200, teams: 9100, thinking: 600, todo: 1700,
  "tool-peek": 2300, "top-menu": 1200, "touch-targets": 3900, update: 1100, webhooks: 1800, workflow: 2300,
  "work-detail": 1800, "worktree-later": 2700, "worktree-setup": 4300,
};
/** What a module missing from E2E_WEIGHTS weighs (ms): about a middle one's time (on CI's macOS runner). */
export const E2E_WEIGHT_NEW = 5000;
/**
 * (Stage 10.6bc) What tests/e2e.test.ts adds to the e2e files' worker that runs it (ms): its own Chrome and servers'
 * start and its steps, on CI's macOS runner (23.5, 29.4 and 30 s in runs 48083085129, 48078938683, 48092086511). The
 * e2e step runs four files on three workers (PIAYN_TEST_JOBS 3): tests/e2e.test.ts starts when the first module file
 * ends. So the last module file starts with this much (e2eShare's head) and ends first, by about this.
 */
export const E2E_MAIN_WEIGHT = 27000;
/**
 * (Stage 12.1b, D612) tests/e2e.test.ts's head on Linux: none. The merge lane runs the suite on 6 workers and a
 * developer's `bun run e2e` all four e2e files at once, so tests/e2e.test.ts never waits there for a module file to end
 * (CI's Linux e2e job, 3 workers, starts it after the first one: about its 10-16 s more on that job's end).
 */
export const E2E_MAIN_WEIGHT_LINUX = 0;
/** (Stage 12.1b, D612) The weights and the head e2eModuleFile shares the modules by: macOS's on a Mac, Linux's elsewhere. */
export function e2eWeightTable(platform: string = process.platform): { weights: Record<string, number>; head: number } {
  return platform === "darwin" ? { weights: E2E_WEIGHTS, head: E2E_MAIN_WEIGHT } : { weights: E2E_WEIGHTS_LINUX, head: E2E_MAIN_WEIGHT_LINUX };
}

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
 * shares. `name`: a module's name (its file, ".ts" dropped). `head` (Stage 10.6bc): what the last file starts with
 * (e2eModuleFile gives E2E_MAIN_WEIGHT: tests/e2e.test.ts runs after the file that ends first).
 */
export function e2eShare<T>(mods: T[], n: number, files = E2E_FILES, weights: Record<string, number> = E2E_WEIGHTS, name: (m: T) => string = e2eModuleName, head = 0): T[] {
  if (!Number.isInteger(n) || n < 1 || n > files) throw new Error(`e2e module file ${n}: not one of 1..${files}`);
  const weight = (m: T) => weights[name(m)] ?? E2E_WEIGHT_NEW;
  const order = mods.map((m, i) => ({ m, i, w: weight(m), k: name(m) })).sort((a, b) => b.w - a.w || (a.k < b.k ? -1 : a.k > b.k ? 1 : 0));
  const load = Array.from({ length: files }, (_, i) => (i === files - 1 ? head : 0)), at = new Map<number, number>();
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
    const table = e2eWeightTable();
    const mine: E2EModule[] = e2eShare(all, n, E2E_FILES, table.weights, e2eModuleName, table.head);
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
