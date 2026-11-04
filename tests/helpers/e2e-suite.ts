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
 * The modules file `n` (1..E2E_FILES) runs: in byte order of their names, every E2E_FILES-th starting at the n-th (so
 * a new module needs no list edited, and the files' shares stay near each other's size). Every module is in exactly one
 * file.
 */
export function e2eShare<T>(mods: T[], n: number, files = E2E_FILES): T[] {
  if (!Number.isInteger(n) || n < 1 || n > files) throw new Error(`e2e module file ${n}: not one of 1..${files}`);
  return mods.filter((_, i) => i % files === n - 1);
}

/**
 * The fragments the fragment server's copy of public/ gets, one in each directory (fragment rules: public/app.d/README.md;
 * the steps of tests/e2e.test.ts check them, and the modules see them: a composer text that starts with "!" is taken by
 * the submit handler). The app.d one wraps fetch at load: boot's first request (/api/me) goes through it only when boot
 * starts after the whole script has run.
 */
export const E2E_FRAGMENTS: Record<string, string> = {
  "lib.d/zz-e2e.js": '"use strict";\n(function (root) {\n  const api = root.PiaynLib;\n  Object.assign(api, { e2eLib: () => "lib.d" });\n  api.registerCommand({ name: "e2e-cmd", args: true, session: true });\n})(typeof window !== "undefined" ? window : globalThis);\n',
  "app.d/zz-e2e.js": '"use strict";\nconst e2eFetches = [];\nconst e2eFetch = window.fetch;\nwindow.fetch = (url, init) => { e2eFetches.push(String(url)); return e2eFetch(url, init); };\n'
    + "const e2eRan = [];\n"
    + "const e2eSse = [];\n"
    + "const e2eClosed = [];\n"
    + "window.e2eFragment = { fetches: e2eFetches, lib: window.PiaynLib.e2eLib(), app: typeof showApp, ran: e2eRan, sse: e2eSse, closed: e2eClosed };\n"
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
    // (Stage 3.2b: a slash command of the fragment's own: its entry from the lib.d fragment, its runner here)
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
        // the browser's language is Korean: the app starts in ko (no stored choice in the fresh profile)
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
