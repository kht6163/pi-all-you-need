// The browser e2e files (Stage 4.6g): what tests/e2e.test.ts and the module files tests/e2e-<n>.test.ts share. The
// modules of tests/e2e.d/ (rules: tests/e2e.d/README.md) are spread over E2E_FILES files that bun test --parallel runs
// side by side, each with its own Chrome and its own two stub servers (one ~85 s file was the full run's longest);
// tests/e2e.test.ts keeps the app's shared flows and the fragment registries. Loading this file has no side effects:
// e2eModuleFile registers the tests when a module file calls it.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { cpSync, mkdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findChrome, launchBrowser, type Browser } from "./browser.ts";
import { E2E_RECOVER_MS, E2E_STEP_MS, e2eServerEnv, loadE2ESteps, recoverAfterFailure, runStep, takeErrors, type E2ECtx, type E2EModule } from "./e2e.ts";
import { cleanEnv, ROOT, tmpHome } from "./env.ts";
import { startServer, TEST_PROJECT, type Srv } from "./server.ts";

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
 * module adds its own line at the end (measured alone) until the next refresh. Refreshed in Stage 7.9j: the mean of
 * three full runs after wave 7.9 (7.8j had refreshed it after wave 7.8's faster stub; 6.9l's weights had pip 11.6 s
 * and phone-keyboard 19.7 s).
 */
export const E2E_WEIGHTS: Record<string, number> = {
  "activity-fold": 1900, "agent-defs": 700, "agent-models-tab": 1800, "all-designs": 700, "archify-card": 6700,
  ask: 800, attachments: 700, "aux-streams": 400, background: 8600, cleanup: 500, "composer-send": 900,
  "context-panel": 500, "core-menus": 1100, design: 2300, "design-archify": 2400, "design-phone": 500,
  "design-system": 2400, "design-tool": 3500, "device-cache": 4200, endpoints: 300, "ext-switches": 500, files: 900,
  "find-empty": 300, "fork-menu": 700, "group-fold": 100, header: 200, held: 500, "home-menu": 200,
  "html-preview": 1100, incoming: 500, "lang-load": 600, limits: 400, "log-visibility": 4300, mcp: 5000,
  "mcp-remote": 2700, "memory-call": 900, "new-busy": 1400, "no-progress": 100, "page-scroll": 2200, peek: 2000,
  "phone-keyboard": 13900, pip: 11700, "pr-comment": 400, "pr-watch": 600, priority: 800, progress: 1100, push: 1000,
  "queue-modes": 2700, "queue-phone": 1000, "quote-reply": 2800, render: 1000, "run-failure": 4500,
  "running-now": 1100, schedules: 1600, "session-ctx": 1600, "session-gone": 900, "session-tags": 500,
  "sidebar-tree": 200, spend: 1500, ssh: 1400, "ssh-warm": 400, "stream-park": 200, "stream-watch": 1800,
  subagents: 2900, "subagents-board": 1000, teams: 2000, thinking: 200, "touch-targets": 300, webhooks: 400,
  workflow: 500, "worktree-later": 600,
  "about-card": 500, // (Stage 8.1d, alone)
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
 * The fragments the fragment server's copy of public/ gets, one in app.d and css.d (fragment rules: public/app.d/README.md;
 * the steps of tests/e2e.test.ts check them, and the modules see them: a composer text that starts with "!" is taken by
 * the submit handler). The app.d one wraps fetch at load: boot's first request (/api/me) goes through it only when boot
 * starts after the whole script has run. (Stage 8.1f) lib.js is web/lib built from the checkout (8.1g: no lib.d): the app.d one
 * adds the lib's command entry itself, and names the page's PiaynLib (the web/lib bundle's: registerCommand a function).
 */
export const E2E_FRAGMENTS: Record<string, string> = {
  "app.d/zz-e2e.js": '"use strict";\nconst e2eFetches = [];\nconst e2eFetch = window.fetch;\nwindow.fetch = (url, init) => { e2eFetches.push(String(url)); return e2eFetch(url, init); };\n'
    + "const e2eRan = [];\n"
    + "const e2eSse = [];\n"
    + "const e2eClosed = [];\n"
    + 'window.PiaynLib.registerCommand({ name: "e2e-cmd", args: true, session: true });\n'
    + "window.e2eFragment = { fetches: e2eFetches, lib: typeof window.PiaynLib.registerCommand, app: typeof showApp, ran: e2eRan, sse: e2eSse, closed: e2eClosed };\n"
    // (Stage 3.0r: handlers of the streams' `sessions` event, which each stream sends first when it opens: one on both
    // streams says which it ran on, one on each stream alone runs right after it there)
    + 'App.onSse("sessions", (ev) => e2eSse.push(ev.target === events ? "session" : ev.target === listEvents ? "list" : "?"), { stream: "both", order: 15 });\n'
    + 'App.onSse("sessions", () => e2eSse.push("list-only"), { stream: "list", order: 16 });\n'
    + 'App.onSse("sessions", () => e2eSse.push("session-only"), { stream: "session", order: 17 });\n'
    // (Stage 3.0o: a feature's entries from its own fragment, no app.js line touched)
    + 'App.on("launcher", (L) => L.act("e2e launcher entry", "plus", () => e2eRan.push("launcher")), 115);\n'
    + 'App.on("sessionMenu", (menu, s) => menu.item({ act: "e2e", icon: "plus", text: "e2e menu item", run: (s) => e2eRan.push(`menu:${s.id}`) }), 145);\n'
    + 'App.on("headMenu", (menu, p) => menu.item({ act: "e2e", icon: "plus", text: "e2e head item", run: (p) => e2eRan.push(`head:${p.id}`) }), 25);\n'
    + 'App.on("headMenu", (menu) => menu.item({ act: "e2e-hidden", icon: "plus", text: "e2e hidden item", hidden: true, run: () => e2eRan.push("hidden") }), 5);\n'
    + 'App.on("submit", ({ value }) => value.startsWith("!") && e2eRan.push(`submit:${value}`) > 0, 50);\n'
    // (Stage 3.0p: the session's end; current is already null in sessionClose's later handlers)
    + 'App.on("sessionForget", (id) => e2eRan.push(`forget:${id}`), 45);\n'
    + 'App.on("sessionClose", (id) => e2eRan.push(`close:${id}:${current}`), 185);\n'
    // (Stage 3.0s: an overlay of the fragment's own, closed on the occasions it names: the login form (after the
    // launcher, at 45), a hash change, an overlay opening; it records the hash and whether the launcher is closed)
    + 'App.overlay("e2e", { close: () => e2eClosed.push(`${location.hash}:${document.getElementById("launcher").hidden}`), closeOn: { login: 45, hashchange: 15, "open:overlay": 5 } });\n'
    // (Stage 3.2b: a slash command of the fragment's own: its entry above, its runner here)
    + 'App.command("e2e-cmd", (arg, sid) => { e2eRan.push(`cmd:${arg}:${sid}`); });\n',
  "css.d/zz-e2e.css": ':root{--e2e-fragment:"css.d"}\n',
};

/** A copy of public/ at `dir` with E2E_FRAGMENTS written in: the fragment server's PIAYN_PUBLIC_DIR. */
export function fragmentPublic(dir: string): string {
  cpSync(join(ROOT, "public"), dir, { recursive: true });
  for (const [f, body] of Object.entries(E2E_FRAGMENTS)) { mkdirSync(join(dir, f.split("/")[0]!), { recursive: true }); writeFileSync(join(dir, f), body); }
  return dir;
}

/**
 * Module file `n` (tests/e2e-<n>.test.ts calls this, and nothing else): one headless Chrome (Korean) and two stub
 * servers, the fragment server (fragmentPublic, the seeded TEST_PROJECT, every module's serverEnv, as in one file
 * before) and a main server with the seeded TEST_PROJECT (no fragments; a session made there is ctx.sid); then the steps
 * of this file's share of the modules (e2eShare), each a test named "<module>: <step>", and the console check. Without
 * Chrome: one skipped test.
 */
export function e2eModuleFile(n: number): void {
  cleanEnv();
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
    afterAll(async () => {
      await browser?.close();
      await Promise.all([srv?.stop(), fragSrv?.stop()]);
    });
    const tmp = tmpHome(`piayn-e2e-${n}-`);
    beforeAll(async () => {
      const pub = fragmentPublic(join(tmp, "public"));
      // all settle before a failure is thrown, so afterAll stops whichever did start
      const [s, f, b] = await Promise.allSettled([
        // (Stage 4.8b) lagProbe: a failing step says whether its server's event loop stalled
        startServer({ home: join(tmp, "home"), seedProject: true, lagProbe: true }).then((x) => (srv = x)),
        startServer({ home: join(tmp, "frag-home"), env: { PIAYN_PUBLIC_DIR: pub, ...e2eServerEnv(all) }, seedProject: true, lagProbe: true }).then((x) => (fragSrv = x)),
        // the browser's language is Korean: the app starts in ko (no stored choice in the fresh profile). With the
        // back/forward cache, as a person's Chrome has it (Stage 5.4n turned it off here: a page an earlier module left
        // for the other origin stayed frozen there with the device cache's IndexedDB write of its pagehide under way, so
        // the next page of its origin could not open the database at all; that was the app's, app.d/device-cache.js
        // dcFlushAll, fixed in Stage 5.5n: tests/e2e.d/device-cache.ts)
        launchBrowser(chrome, ["--lang=ko", "--accept-lang=ko"]).then((x) => (browser = x)),
      ]);
      for (const r of [s, f, b]) if (r.status === "rejected") throw r.reason;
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
      const name = `${m.file.replace(/\.ts$/, "")}: ${s.name}`, ms = s.timeout ?? E2E_STEP_MS;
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
