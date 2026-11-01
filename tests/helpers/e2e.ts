// Browser e2e step modules (Stage 3.3b, D95): what tests/e2e.test.ts and its feature modules tests/e2e.d/<feature>.ts
// share. A feature adds its browser steps as a new file in tests/e2e.d/ (rules: tests/e2e.d/README.md); the module
// files tests/e2e-<n>.test.ts (Stage 4.6g, tests/helpers/e2e-suite.ts) load every module (loadE2ESteps) and each runs
// its share of their steps, then a console check, on its own Chrome and two servers. Loading this file has no side
// effects (no servers, no Chrome, no afterAll): the shape test in tests/helpers.test.ts loads the modules on machines
// without Chrome too.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "./browser.ts";
import type { Srv } from "./server.ts";

/** A step's default timeout (bun test's per-test timeout): the main file's old T. */
export const E2E_STEP_MS = 20000;

/**
 * What a step sees. The module file (tests/helpers/e2e-suite.ts e2eModuleFile) fills it in its beforeAll: read the
 * fields inside run(), never when the module loads.
 */
export type E2ECtx = {
  /** The module file's one shared page (CDP). page.errors accumulates for the whole file: its final step fails on any
   * entry. */
  page: Page;
  /** The main server: the seeded TEST_PROJECT at projDir (not a git repository), no fragments (a "!" text runs there);
   * the page's origin there is in Korean. */
  srv: Srv;
  /** The fragment server: a copy of public/ with the zz-e2e fragments, the seeded TEST_PROJECT, every module's
   * serverEnv; the page's origin there is in Korean. A "!" text in its composer is taken by the zz-e2e submit handler. */
  fragSrv: Srv;
  /** The file's temp root and the main server's project folder. */
  tmp: string;
  projDir: string;
  /** A session of the main server's project (made over HTTP before the first step). */
  sid: string;
};
/** One browser step: one bun test, named "<module>: <name>", with its own timeout (default E2E_STEP_MS). */
export type E2EStep = { name: string; run: (ctx: E2ECtx) => Promise<void>; timeout?: number };
/** A loaded module: its file name, its steps in order and the env it asks of the fragment server. */
export type E2EModule = { file: string; steps: E2EStep[]; serverEnv: Record<string, string> };

// ---- expressions and page helpers (moved from tests/e2e.test.ts)
// The steps wait on what a person could see (the DOM, the URL, the history), not on app.js's variables, so a refactor
// that renames or moves them does not break the tests. Every open overlay is a history entry (public/lib.js layerStack:
// history.state.piaynLayers is the depth of the current entry); a step waits until the entries are written, or a Back
// sent too early leaves the session.
export const layers = (n: number) => `((history.state && history.state.piaynLayers) || 0) === ${n}`;
/** The session the app shows: the active row in the list (its data-id). */
export const shown = `(document.querySelector("#sessions .s-row.active") || {dataset: {}}).dataset.id`;
/** The folder the picker lists: its last breadcrumb (the title is the full path). */
export const listed = `(document.querySelector('#pk-crumbs .pk-crumb[aria-current="location"]') || {}).title`;
/** A shared menu's entries as they show: data-act ("<act>:hidden" for a hidden one), "-" for a separator line. */
export const menuActs = (id: string) => `[...document.getElementById(${JSON.stringify(id)}).children].map((n) => n.classList.contains("menu-sep") ? "-" : n.dataset.act + (n.hidden ? ":hidden" : ""))`;
/** The Projects view, then the first project header's ⋯ (the menu open, its history entry written). */
export async function headMenu(p: Page): Promise<void> {
  await p.eval(`document.querySelector('#side-view [data-side="projects"]').click()`);
  await p.until(`document.querySelector("#sessions .proj-more")`, "the Projects view");
  await p.eval(`document.querySelector("#sessions .proj-more").click()`);
  await p.until(`!document.getElementById("project-head-menu").hidden && ${layers(1)}`, "the project header menu");
}
/** The composer: set the text, fire input, submit the form. */
export const submit = (p: Page, v: string) => p.eval(`(() => { const x = document.getElementById("text"); x.value = ${JSON.stringify(v)}; x.dispatchEvent(new Event("input")); document.getElementById("form").requestSubmit(); })()`);
/** PiaynI18n.t in the page (the page's language). */
export const tr = (p: Page, key: string, params?: object) => p.eval<string>(`PiaynI18n.t(${JSON.stringify(key)}${params ? `, ${JSON.stringify(params)}` : ""})`);
/**
 * POST JSON from the page (same origin: the page's own checks apply); resolves to the status. Only for requests meant
 * to succeed: a 4xx the page sees is a console error, which fails the final step (a refusal goes from the test process).
 */
export const postFromPage = (p: Page, path: string, body: unknown) => p.eval<number>(`fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);

/**
 * A module's starting point (each module's first step calls it; it never relies on where an earlier module left the
 * page): a fresh load of `server`'s app (a marker left in the old document must be gone, so a load that only changed
 * the hash does not count), New enabled; New clicked, a session that did not exist before (the ids listed over HTTP
 * before the click, subagents included: the app opens the most recent session on its own) open, its row active, no
 * overlay. Returns its id. Default server: ctx.fragSrv.
 */
export async function freshSession(ctx: E2ECtx, server: Srv = ctx.fragSrv): Promise<string> {
  const { page } = ctx;
  await page.eval(`window.__e2eStale = true`);
  // (Stage 4.0b) the session history starts empty: Chrome keeps at most 50 entries, and once a run of modules had
  // filled them a pushed entry dropped the oldest, so a layer's Back landed on another module's page (webhooks, pip)
  await page.send("Page.resetNavigationHistory", {});
  await page.send("Page.navigate", { url: `${server.base}/` });
  await page.until(`!window.__e2eStale && document.readyState === "complete" && !document.getElementById("app").hidden && window.PiaynLib && !document.getElementById("new").disabled`, `the app (${server.base}) loaded afresh`);
  const r = await fetch(`${server.base}/api/sessions?all=1`);
  if (!r.ok) throw new Error(`freshSession: GET /api/sessions -> ${r.status}`);
  const before = ((await r.json()) as { sessions: { id: string }[] }).sessions.map((s) => String(s.id));
  await page.eval(`document.getElementById("new").click()`);
  await page.until(`/^#\\d+$/.test(location.hash) && !${JSON.stringify(before)}.includes(location.hash.slice(1)) && ${shown} === location.hash.slice(1) && ${layers(0)}`, "a new session open, its row active");
  return await page.eval<string>(`location.hash.slice(1)`);
}

/**
 * Runs one module step; when it fails, prints what the shared page and the servers look like then (Stage 3.8r: a full
 * run once failed 28 steps in a row and left no clue): whether Chrome still answers, the page's URL and readyState, the
 * open layers, page.errors so far, and each server's /api/me status. The step's error is rethrown as it was.
 */
export async function runStep(ctx: E2ECtx, name: string, run: (ctx: E2ECtx) => Promise<void>): Promise<void> {
  try { await run(ctx); } catch (e) {
    const within = <T>(p: Promise<T>, ms = 2000) => Promise.race([p, Bun.sleep(ms).then(() => { throw new Error(`no answer in ${ms} ms`); })]);
    const said = async (f: () => Promise<unknown>) => { try { return JSON.stringify(await within(f())); } catch (x: any) { return `failed: ${String(x?.message ?? x).slice(0, 200)}`; } };
    const page = await said(() => ctx.page.eval(`[location.href, document.readyState, (history.state && history.state.piaynLayers) || 0]`));
    const srv = await said(async () => (await fetch(`${ctx.srv.base}/api/me`)).status);
    const frag = await said(async () => (await fetch(`${ctx.fragSrv.base}/api/me`)).status);
    console.error(`[e2e] step failed: ${name}\n[e2e]   page: ${page}\n[e2e]   errors so far (${ctx.page.errors.length}): ${JSON.stringify(ctx.page.errors.slice(-5)).slice(0, 1500)}\n[e2e]   /api/me main ${srv}, fragment ${frag}`);
    throw e;
  }
}

// ---- the loader
/** A module's file name: lowercase letters, digits and dashes, .ts (README.md and anything else in the folder is ignored). */
export const E2E_MODULE_NAME = /^[a-z0-9][a-z0-9-]*\.ts$/;
/** The folder of the modules. */
export const E2E_DIR = join(import.meta.dir, "..", "e2e.d");

/**
 * tests/e2e.d/*.ts in byte order of their names, loaded with a synchronous require (bun returns the ES module's
 * namespace; a module has no top-level await). Throws, naming the file, on a bad module: the default export not a
 * non-empty array of {name: non-empty string, run: function, timeout?: integer 1000..120000}; a step name used twice
 * (in one module or across modules); serverEnv not an object of strings; two modules giving one env key different values.
 */
export function loadE2ESteps(dir = E2E_DIR): E2EModule[] {
  const files = readdirSync(dir).filter((f) => E2E_MODULE_NAME.test(f)).sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b)));
  const names = new Map<string, string>(), env = new Map<string, [string, string]>(), out: E2EModule[] = [];
  for (const file of files) {
    const bad = (why: string): never => { throw new Error(`tests/e2e.d/${file}: ${why}`); };
    const mod = require(join(dir, file));
    const steps = mod.default;
    if (!Array.isArray(steps) || steps.length === 0) bad("the default export must be a non-empty array of steps");
    for (const s of steps) {
      if (!s || typeof s !== "object" || typeof s.name !== "string" || !s.name.trim()) bad("a step without a name");
      if (typeof s.run !== "function") bad(`step "${s.name}": run is not a function`);
      if (s.timeout !== undefined && !(Number.isInteger(s.timeout) && s.timeout >= 1000 && s.timeout <= 120000)) bad(`step "${s.name}": timeout must be an integer from 1000 to 120000 ms`);
      const seen = names.get(s.name);
      if (seen !== undefined) bad(`step name "${s.name}" is used twice (also in ${seen})`);
      names.set(s.name, file);
    }
    const serverEnv = mod.serverEnv ?? {};
    if (!serverEnv || typeof serverEnv !== "object" || Array.isArray(serverEnv)) bad("serverEnv must be an object");
    for (const [k, v] of Object.entries(serverEnv)) {
      if (typeof v !== "string") bad(`serverEnv.${k} must be a string`);
      const prev = env.get(k);
      if (prev && prev[1] !== v) bad(`serverEnv.${k} = ${JSON.stringify(v)} conflicts with ${prev[0]}'s ${JSON.stringify(prev[1])}`);
      env.set(k, [file, v as string]);
    }
    out.push({ file, steps, serverEnv: { ...serverEnv } });
  }
  return out;
}

/** Every module's serverEnv merged (loadE2ESteps already refused a conflict). */
export function e2eServerEnv(mods: E2EModule[]): Record<string, string> {
  return Object.assign({}, ...mods.map((m) => m.serverEnv));
}
