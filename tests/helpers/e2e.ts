// Browser e2e step modules (Stage 3.3b, D95): what tests/e2e.test.ts and its feature modules tests/e2e.d/<feature>.ts
// share. A feature adds its browser steps as a new file in tests/e2e.d/ (rules: tests/e2e.d/README.md); the module
// files tests/e2e-<n>.test.ts (Stage 4.6g, tests/helpers/e2e-suite.ts) load every module (loadE2ESteps) and each runs
// its share of their steps, then a console check, on its own Chrome and two servers. Loading this file has no side
// effects (no servers, no Chrome, no afterAll): the shape test in tests/helpers.test.ts loads the modules on machines
// without Chrome too.
import { readdirSync } from "node:fs";
import { loadavg } from "node:os";
import { join } from "node:path";
import type { Page } from "./browser.ts";
import { poll } from "./poll.ts";
import type { Srv } from "./server.ts";

/** A step's default timeout (bun test's per-test timeout): the main file's old T. */
export const E2E_STEP_MS = 20000;

/**
 * What a step sees. The module file (tests/helpers/e2e-suite.ts e2eModuleFile) fills it in its beforeAll: read the
 * fields inside run(), never when the module loads.
 */
export type E2ECtx = {
  /** The module file's one shared page (CDP). page.errors holds the errors of the step under way (Stage 4.8f: runStep
   * takes them at the step's end, failing it on any, into reportedErrors); the file's final check fails on any left. */
  page: Page;
  /** The main server: the seeded TEST_PROJECT at projDir (not a git repository), no fragments (a "!" text runs there);
   * the page's origin there is in Korean. */
  srv: Srv;
  /** The fragment server: its web build has the test feature folder (tests/fixtures/web-feature, Stage 8.8b) in it,
   * the seeded TEST_PROJECT, every module's serverEnv; the page's origin there is in Korean. A "!" text in its composer
   * is taken by the test feature's submit handler. */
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
export const menuActs = (id: string) => `[...document.getElementById(${JSON.stringify(id)}).querySelectorAll("[data-act], .menu-sep")].map((n) => n.classList.contains("menu-sep") ? "-" : n.dataset.act + (n.hidden ? ":hidden" : ""))`;
/** The Projects view, then the first project header's ⋯ (the menu open, its history entry written). */
export async function headMenu(p: Page): Promise<void> {
  await p.eval(`document.querySelector('#side-view [data-side="projects"]').click()`);
  await p.until(`document.querySelector("#sessions .proj-more")`, "the Projects view");
  await p.eval(`document.querySelector("#sessions .proj-more").click()`);
  await p.until(`!document.getElementById("project-head-menu").hidden && ${layers(1)}`, "the project header menu");
}
/** What setValue does besides the value: focus the field first; the event(s) it fires after (default "input"). */
export type SetValueOpts = { focus?: boolean; events?: readonly ("input" | "change")[] };
/**
 * (Stage 8.1i, D416) A page expression that puts `value` in the field `el` (a page expression giving the input,
 * textarea or select) as typing or picking does, whatever runtime draws it: the native `value` setter of the element's
 * prototype chain (React's controlled input wraps the element's own `value`, so `el.value = v` never reaches its
 * onChange), then the events, bubbling (React listens at its root). Evaluates to true; throws naming `el` when it gives
 * nothing. A step never assigns `.value` itself (tests/lint-e2e-internals.test.ts).
 */
export function setValueAt(el: string, value: string, o: SetValueOpts = {}): string {
  const events = o.events ?? ["input"];
  return `((n, v) => { if (!n) throw new Error(${JSON.stringify(`setValue: no element at ${el}`)}); ${o.focus ? "n.focus(); " : ""}let p = Object.getPrototypeOf(n), d; while (p && !(d = Object.getOwnPropertyDescriptor(p, "value"))) p = Object.getPrototypeOf(p); d.set.call(n, v); for (const e of ${JSON.stringify(events)}) n.dispatchEvent(new Event(e, { bubbles: true })); return true; })(${el}, ${JSON.stringify(value)})`;
}
/** setValueAt for the first element matching the CSS selector `sel`. */
export const setValue = (sel: string, value: string, o: SetValueOpts = {}) => setValueAt(`document.querySelector(${JSON.stringify(sel)})`, value, o);
/**
 * The composer: set the text, fire input, submit the form. (Stage 9.3c) Once the page's last send has its answer: while
 * a POST /messages is on its way the composer takes no other message ("still sending", Stage 4.9r), and the run it
 * started can show its answer over the stream before that POST's 202 reaches the page, so a step that waited for the
 * answer alone could submit into the refusal (forced: those answers held 1.5 s in the page, 11 steps of 6 modules timed
 * out). A step that means to submit while one is on its way uses requestSubmit itself (queue-modes).
 */
export async function submit(p: Page, v: string): Promise<void> {
  await p.until(`!__piayn.sending`, "the composer free: its last send answered");
  await p.eval(`(() => { ${setValue("#text", v)}; document.getElementById("form").requestSubmit(); })()`);
}
/** PiaynI18n.t in the page (the page's language). */
export const tr = (p: Page, key: string, params?: object) => p.eval<string>(`PiaynI18n.t(${JSON.stringify(key)}${params ? `, ${JSON.stringify(params)}` : ""})`);
/**
 * POST JSON from the page (same origin: the page's own checks apply); resolves to the status. Only for requests meant
 * to succeed: a 4xx the page sees is a console error, which fails the final step (a refusal goes from the test process).
 */
export const postFromPage = (p: Page, path: string, body: unknown) => p.eval<number>(`fetch(${JSON.stringify(path)}, { method: "POST", headers: { "content-type": "application/json" }, body: ${JSON.stringify(JSON.stringify(body))} }).then((r) => r.status)`);
/**
 * (Stage 5.5p) Tab stays in the modal `panel` (a selector): from its last focus stop a real Tab lands on its first, and
 * Shift+Tab from the first on the last (its stops: the shown buttons, links, fields, summaries and tabindex 0 in it).
 */
export async function tabStaysIn(page: Page, panel: string): Promise<void> {
  const stops = `[...document.querySelectorAll(${JSON.stringify(panel)})].flatMap((p) => [...p.querySelectorAll('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), summary, [tabindex="0"]')]).filter((n) => n.getClientRects().length)`;
  const press = async (modifiers: number) => { for (const type of ["keyDown", "keyUp"]) await page.send("Input.dispatchKeyEvent", { type, key: "Tab", code: "Tab", modifiers, windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9 }); };
  const where = `(() => { const a = document.activeElement, l = ${stops}; return [l.length > 1, l.indexOf(a), l.length - 1, a ? a.tagName + "." + a.className : null]; })()`;
  await page.eval(`${stops}.at(-1).focus()`);
  await press(0);
  const [many, first] = await page.eval<[boolean, number, number, string]>(where);
  if (!many || first !== 0) throw new Error(`Tab from ${panel}'s last stop: ${JSON.stringify(await page.eval(where))}, not its first`);
  await press(8);
  const back = await page.eval<[boolean, number, number, string]>(where);
  if (back[1] !== back[2]) throw new Error(`Shift+Tab from ${panel}'s first stop: ${JSON.stringify(back)}, not its last`);
}

/**
 * The tab's session history emptied (Page.resetNavigationHistory, Stage 4.0b). Chrome refuses while a history
 * traversal is under way, a pending entry ("History cannot be pruned": a step that closed an overlay by its Back just
 * before it ended, e2e progress once in a full run, Stage 5.4p): tried again until that is done (at most 5 s). (Stage
 * 10.6b) Chrome 158 may answer "Not attached to an active page" in that moment instead (GitHub's runner, the test's
 * held Back): the same, tried again.
 */
export async function pruneHistory(page: Page): Promise<void> {
  await poll("the navigation history pruned", () => page.send("Page.resetNavigationHistory", {}).then(() => true, (e) => {
    if (!/History cannot be pruned|Not attached to an active page/.test(String(e))) throw e;
    return false;
  }), { ms: 5000, every: 50 });
}

/**
 * (Stage 5.8e) The page's web app manifest fetched for its document: Chrome fetches /manifest.webmanifest after every
 * load (a 304 revalidation, no-cache), and a step that leaves the document (Page.reload, Page.navigate) while that fetch
 * is under way cuts it (net::ERR_ABORTED); when its answer had already reached the page, Chrome parses the body it has,
 * none, and logs "Manifest: Line: 1, column: 1, Syntax error." (lang-load twice in full runs: the fragment server's
 * event loop stalled between that fetch and the step's reload). Page.getAppManifest joins the fetch under way (no second
 * request) or answers at once when it is done. Only on a document that has committed (after a wait for the app): asked
 * while a navigation is under way, Chrome never answers; this then rejects after `ms`.
 */
export async function manifestFetched(page: Page, ms = 5000): Promise<void> {
  await within(page.send("Page.getAppManifest", {}), ms).catch((e: any) => { throw new Error(`the page's manifest not fetched: ${e?.message ?? e}`); });
}

/**
 * (Stage 5.9b) The page leaves its document: Page.reload, or Page.navigate to `url` (another document; a change of the
 * hash alone leaves nothing: `location.hash = ...` in the page). Its manifest fetch is waited for first
 * (manifestFetched, Stage 5.8e: a leave while it is under way can log "Manifest: Line: 1, column: 1, Syntax error."),
 * and this returns once the new document has committed (a marker left in the old one is gone), so the step's own wait
 * for the app there does not pass on the old one. A module never sends the two commands itself (tests/e2e.d/README.md
 * rule 14). (Stage 11.4i) When the new document is the app (its #root), this also waits for window.__piayn: its getters are a lazy
 * chunk boot puts on (web/core/test-window-late.ts), and a step's own wait reads __piayn as soon as the page loaded (an
 * eval's ReferenceError would fail it, not wait).
 */
export async function leave(page: Page, url?: string): Promise<void> {
  await manifestFetched(page);
  await page.eval(`window.__e2eLeaving = true`);
  if (url === undefined) await page.send("Page.reload", {});
  else await page.send("Page.navigate", { url });
  await page.until(`!window.__e2eLeaving`, `the page left for ${url ?? "its reload"}`);
  await page.until(`document.readyState !== "loading" && (!document.getElementById("root") || !!window.__piayn)`, `the test window after ${url ?? "the reload"}`);
}

/**
 * (Stage 10.6n) The OS's media settings every step sees unless it asks for others: no reduced motion or transparency, no
 * more contrast, no forced colors. Headless Chrome takes them from the OS (macOS's accessibility settings: GitHub's mac
 * runner has Reduce motion and Reduce transparency on, so the app's glass was opaque and its rings stood still there),
 * so the e2e fixes them: the suite sets these once per page (e2e-suite), and a module that needs another value goes
 * through osMedia (README rule 15) — never Emulation.setEmulatedMedia's `features: []`, which is the OS's again.
 */
export const OS_MEDIA: readonly { name: string; value: string }[] = [
  { name: "prefers-reduced-motion", value: "no-preference" },
  { name: "prefers-reduced-transparency", value: "no-preference" },
  { name: "prefers-contrast", value: "no-preference" },
  { name: "forced-colors", value: "none" },
];
/** The page's OS media settings: OS_MEDIA with `features` in place of those of the same name (none: OS_MEDIA as it is). */
export async function osMedia(page: Page, features: { name: string; value: string }[] = []): Promise<void> {
  const named = new Set(features.map((f) => f.name));
  await page.send("Emulation.setEmulatedMedia", { features: [...OS_MEDIA.filter((f) => !named.has(f.name)), ...features] });
}

/**
 * (Stage 10.6n) The platform's modifier for the app's chords, as CDP modifiers (Alt 1, Ctrl 2, Meta 4, Shift 8): ⌘ on a
 * Mac, Ctrl elsewhere (the app: web/lib/send-other.ts sendKey, core-ui.ts shortcutAction); OTHER_MOD the one that is
 * not. The browser runs on this machine, so the test's platform is the page's.
 */
export const MAC = process.platform === "darwin";
export const MOD = MAC ? 4 : 2, OTHER_MOD = MAC ? 2 : 4;
/**
 * (Stage 10.6n) How much longer a step's waits (a module page's until) and its deadline (e2e-suite) are: 2.5 on macOS
 * (GitHub's mac runner: 3 cores, load average 45-120 with the three files' Chromes and servers, the page drawing 4-10
 * frames in 300 ms; waits of 8 and 15 s ran out on a wait the page did finish), 1 elsewhere; PIAYN_E2E_SLOW sets it.
 * Only the time: what a step waits for is the same.
 */
export const E2E_SLOW = Number(process.env.PIAYN_E2E_SLOW) > 0 ? Number(process.env.PIAYN_E2E_SLOW) : MAC ? 2.5 : 1;

/** What viewport() sets: Emulation.setDeviceMetricsOverride's size (CSS px), scale and whether it is a phone. */
export type ViewportSize = { width: number; height: number; deviceScaleFactor: number; mobile: boolean };
/** The page's resize log (installed once per document by viewport(), emptied at each call): "<w>x<h>" per resize event. */
const VIEWPORT_ARM = `(() => { const v = window.__e2eViewport || (window.__e2eViewport = { log: [] }); if (!v.on) { v.on = () => v.log.push(innerWidth + "x" + innerHeight); addEventListener("resize", v.on); } v.log = []; return innerWidth + "x" + innerHeight; })()`;
/** Two animation frames: the rendering update that ran the resize and its media query listeners, then one more. */
const TWO_FRAMES = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true))))`;
/**
 * (Stage 12.1b) Two animation frames in the page: what a step waits before it checks that something did NOT happen
 * when that thing would have come in the same task as the input (a listener run inside dispatchEvent, a click's
 * handler) and drawn by React in the next rendering update. Not for what waits on the network or a timer.
 */
export const twoFrames = (page: Page): Promise<unknown> => page.eval(TWO_FRAMES);

/**
 * (Stage 12.4v, 12.5a) A real click (moved, pressed, released) at `at`, the point in the page's own CSS pixels, in the
 * out-of-process frame that `frame` (an expression in the app's page) names: sent to the frame's own CDP target
 * (flatten), not to the app's page at the frame's place. There the browser routes the click by its hit-test of the
 * out-of-process frame, which follows a resize, a move or a load only once the compositor has the new frame - neither
 * the app nor the page can see when: the click then went to the <iframe> in the app (its focus there, the page got no
 * event; CI macos-b; forced by a size changed just before the click: 6 of 10 in design.ts, 5 of 9 in
 * design-archify.ts; to the frame's target 0 of 22). The browser still gives the frame the focus (document.hasFocus()
 * in it, the app's activeElement the <iframe>), as a click there would. What the routing checked of the app stays
 * checked: nothing of the app covers the frame at that point (elementFromPoint at the frame's place, its scale in
 * `data-scale`, percent, 100 when none, its 1 px border).
 */
export async function clickInFrame(page: Page, frame: string, at: { x: number; y: number }): Promise<void> {
  const app = await page.eval<[boolean, string] | null>(`(() => { const f = ${frame}; if (!f) return null; const r = f.getBoundingClientRect(), s = Number(f.dataset.scale || 100) / 100; return [document.elementFromPoint(r.left + 1 + ${at.x} * s, r.top + 1 + ${at.y} * s) === f, new URL(f.src).pathname]; })()`);
  if (!app) throw new Error(`clickInFrame: no frame ${frame}`);
  if (!app[0]) throw new Error(`clickInFrame: the app covers the frame at (${at.x}, ${at.y})`);
  const t = ((await page.send("Target.getTargets")).targetInfos as { type: string; url: string; targetId: string }[]).find((x) => x.type === "iframe" && new URL(x.url).pathname === app[1]);
  if (!t) throw new Error(`clickInFrame: no out-of-process frame ${app[1]}`);
  const { sessionId } = await page.send("Target.attachToTarget", { targetId: t.targetId, flatten: true });
  try {
    for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.send("Input.dispatchMouseEvent", { type, x: at.x, y: at.y, button: "left", clickCount: 1 }, sessionId);
  } finally { await page.send("Target.detachFromTarget", { sessionId }).catch(() => {}); }
}

/**
 * (Stage 5.9a) The page's viewport set to `size` (Emulation.setDeviceMetricsOverride; null: the window's own again,
 * Emulation.clearDeviceMetricsOverride) and the change landed in the page. innerWidth and innerHeight read the new size
 * as soon as the command returns, but the resize event, the media query "change" listeners (app.js `mobile`: the drawer
 * and every menu close; the 699 px ones draw the boards again; pip closes a form that no longer fits) run at the page's
 * next rendering update, which headless Chrome delays by 1.3-1.6 s after a tab's first phone emulation (Stage 5.8c,
 * D313) and under load by more: a step that waited for innerWidth alone opened a menu or a sheet that the late resize
 * then closed (incoming). This waits for a resize event at the new size (when the size changed), then two frames (the
 * media query listeners run in the resize's update, before its frame callbacks), then `o.until` (a module's own sign,
 * e.g. `#sidebar` inert; `o.what` names it). In a step's finally too: on a page that works it ends within those frames.
 */
export async function viewport(page: Page, size: ViewportSize | null, o: { until?: string; what?: string; ms?: number } = {}): Promise<void> {
  const ms = o.ms ?? 8000;
  const before = await page.eval<string>(VIEWPORT_ARM);
  if (size) await page.send("Emulation.setDeviceMetricsOverride", size);
  else await page.send("Emulation.clearDeviceMetricsOverride", {});
  const now = size ? `${size.width}x${size.height}` : await page.eval<string>(`innerWidth + "x" + innerHeight`);
  const label = `the viewport at ${size ? now : `the window's own size (${now})`}`;
  if (now !== before) await page.until(`window.__e2eViewport.log.includes(${JSON.stringify(now)}) && innerWidth + "x" + innerHeight === ${JSON.stringify(now)}`, `${label}: its resize event`, ms);
  await within(page.eval(TWO_FRAMES), ms * E2E_SLOW).catch((e: any) => { throw new Error(`${label}: two frames after it did not come: ${e?.message ?? e}`); });
  if (o.until) await page.until(o.until, `${label}: ${o.what ?? o.until}`, ms);
}

/**
 * A module's starting point (each module's first step calls it; it never relies on where an earlier module left the
 * page): a fresh load of `server`'s app (a marker left in the old document must be gone, so a load that only changed
 * the hash does not count), New enabled; New clicked, a session that did not exist before (the ids listed over HTTP
 * before the click, subagents included: the app opens the most recent session on its own) open, its row active, no
 * overlay. Returns its id. Default server: ctx.fragSrv.
 */
export async function freshSession(ctx: E2ECtx, server: Srv = ctx.fragSrv): Promise<string> {
  const { page } = ctx;
  // (Stage 5.9b) the page an earlier module left: its manifest fetch done first (as leave(); a module that ended right
  // after a load cut it here). Not a failure when it does not answer: Chrome answers with an error, or not at all, while
  // a navigation is under way, and that navigation cuts the fetch anyway (5.8e kept freshSession out for this)
  await manifestFetched(page).catch((e: any) => {
    page.events.push(`${new Date().toISOString()} freshSession went on without the manifest: ${String(e?.message ?? e).slice(0, 160)}`);
    if (page.events.length > 50) page.events.shift();
  });
  await page.eval(`window.__e2eStale = true`);
  // (Stage 4.0b) the session history starts empty: Chrome keeps at most 50 entries, and once a run of modules had
  // filled them a pushed entry dropped the oldest, so a layer's Back landed on another module's page (webhooks, pip)
  await pruneHistory(page);
  await page.send("Page.navigate", { url: `${server.base}/` });
  // (Stage 10.6u) a load that does not end says what the document still waits for: its scripts and stylesheets with no
  // timing entry yet (macOS runner, run 47981613389: readyState "interactive" 31 s after the navigation)
  await page.until(`!window.__e2eStale && document.readyState === "complete" && !document.getElementById("app").hidden && window.PiaynLib && !document.getElementById("new").disabled`, `the app (${server.base}) loaded afresh`).catch(async (e: any) => {
    const waits = await page.eval<string>(`(() => { const done = new Set(performance.getEntriesByType("resource").map((r) => r.name)); const urls = [...document.querySelectorAll('script[src], link[rel="stylesheet"], link[rel="preload"], link[rel="modulepreload"]')].map((x) => x.src || x.href); return JSON.stringify({ state: document.readyState, stale: !!window.__e2eStale, waiting: urls.filter((u) => !done.has(u)), resources: done.size }); })()`).catch(() => "(no answer)");
    throw new Error(`${e?.message ?? e}; the document: ${waits}`);
  });
  return await newSession(ctx, server);
}

/**
 * (Stage 10.6az) freshSession's end alone, in the document as it is (no load): New clicked, a session that did not exist
 * before open, its row active, no overlay. Returns its id. Only for a module's later steps that chain on a step before
 * that passed (README rule 2), when a new document would cost them more than it proves (tests/e2e.d/pip.ts: PiP's lazy
 * panel drawn again each load).
 */
export async function newSession(ctx: E2ECtx, server: Srv = ctx.fragSrv): Promise<string> {
  const { page } = ctx;
  const r = await fetch(`${server.base}/api/sessions?all=1`);
  if (!r.ok) throw new Error(`freshSession: GET /api/sessions -> ${r.status}`);
  const before = ((await r.json()) as { sessions: { id: string }[] }).sessions.map((s) => String(s.id));
  await page.eval(`document.getElementById("new").click()`);
  await page.until(`/^#\\d+$/.test(location.hash) && !${JSON.stringify(before)}.includes(location.hash.slice(1)) && ${shown} === location.hash.slice(1) && ${layers(0)}`, "a new session open, its row active");
  return await page.eval<string>(`location.hash.slice(1)`);
}

/**
 * (Stage 13.3f) The words typed in the page with no session open are gone, in its box or waiting behind a session (a
 * step's end): the next New session takes them in, and that box is emptied. Taking them out of the storage is not
 * enough: the page stores what it holds as it leaves, and the next module's New session would show it.
 */
export async function dropHomeWords(ctx: E2ECtx): Promise<void> {
  const { page } = ctx;
  if (await page.eval<boolean>(`!!(sessionStorage.getItem("piayn.draft.new") || localStorage.getItem("piayn.draft.new"))`)) await newSession(ctx).catch(() => {});
  await page.eval(setValue("#text", ""));
}

/**
 * (Stage 11.5e) Session `sid`'s steps as GET /api/running answers now: their states (run, ok, fail, stop), oldest first,
 * comma-joined. A step that checks a running row's steps on the board or the home waits for them here before it shows
 * that view: the view asks at once when it shows, then 5 s later (D536's poll; no event says a step ended) — on a load
 * the lazy chunk took long enough for the stub's calls to end first, in the same document the first ask came before.
 */
export const serverSteps = (page: Page, sid: string): Promise<string> =>
  page.eval<string>(`fetch("/api/running").then((r) => r.json()).then((j) => ((j.sessions || []).find((s) => s.id === ${JSON.stringify(sid)})?.steps || []).map((s) => s.s).join())`);

/** (Stage 11.4k) The last step that passed (runStep) and whether the step under way follows one of its own module's. */
let lastPassed: string | undefined, chained = false;
/**
 * (Stage 11.4k) A module's later step's start (README rule 2): after a step of its module that passed, in the document as
 * it is when that is `server`'s app with no overlay and New enabled, newSession (the history emptied as freshSession
 * does); otherwise (after a failure, alone with -t) freshSession. A step that is about the load itself starts with
 * freshSession (or leave).
 */
export async function laterSession(ctx: E2ECtx, server: Srv = ctx.fragSrv): Promise<string> {
  const { page } = ctx;
  if (!chained || !(await page.eval<boolean>(`location.origin === ${JSON.stringify(server.base)} && !document.getElementById("app").hidden && ${layers(0)} && !!window.PiaynLib && !document.getElementById("new").disabled`).catch(() => false))) return await freshSession(ctx, server);
  await pruneHistory(page);
  return await newSession(ctx, server);
}

/**
 * (Stage 12.3i, 12.3u) Before the test process deletes a session the page has open and whose run just ended: the page's
 * look at that run end held by the server. The open session sees the end its `sessions` event brings (100 ms after the
 * run's state, src/activity.ts PUSH_DELAY_MS; or when Settings, which covers it, closes: web/features/sidebar/marks.ts
 * seeOpen) and POSTs /seen; a delete landing while that POST is on its way answers it 404, a console error
 * (pr-comment's, ssh's and mcp-remote's cleanup). Waits until the server's list row is idle with seenAt === endedAt.
 * The server's row, not the page's: the page's endedAt can still be the run before while the last end's event is under
 * way. Call it while the session is still open and shown (no Settings over it): a page that left it never looks.
 */
export async function seenSettled(server: Srv | string, sid: string, ms = 10_000): Promise<void> {
  const base = typeof server === "string" ? server : server.base;
  await poll(`the server holding the page's look at session ${sid}'s last run end`, async () => ((await (await fetch(`${base}/api/sessions`)).json()) as any).sessions?.find((r: any) => r.id === sid) ?? null,
    { ok: (r: any) => !!r && !r.busy && typeof r.endedAt === "number" && r.seenAt === r.endedAt, ms: ms * E2E_SLOW, every: 50 });
}

/**
 * What a module step gets on top of its own timeout (runStep's deadline): bun's timeout of a module step is its timeout
 * + this (tests/helpers/e2e-suite.ts), so a failed step's report (at most 3 s) ends before the next step starts, and a
 * module's first step after a failure has the time for recoverAfterFailure before its own run.
 */
export const E2E_RECOVER_MS = 15000;

/**
 * The page as one step sees it (Stage 4.8b): the same page, and end() makes every later call of it throw. A step that
 * runs out of time keeps running in the background (a promise cannot be cancelled); ended, it stops at its next page
 * call instead of clicking and navigating in the steps after it. errors and events are the page's own arrays.
 */
export function guardPage(page: Page): { page: Page; end: () => void } {
  let live = true;
  const check = () => { if (!live) throw new Error("the step already ended (it failed or ran out of time): a late page call refused"); };
  const guarded: Page = {
    errors: page.errors, events: page.events,
    on: (method, f) => { check(); return page.on(method, f); },
    send: async (method, params, sessionId) => { check(); return page.send(method, params, sessionId); },
    eval: async (expr) => { check(); return page.eval(expr); },
    key: async (key, code, keyCode, text) => { check(); return page.key(key, code, keyCode, text); },
    // (page.until's loop, through the guarded eval: a late wait stops too)
    async until(expr, what, ms = 8000) {
      const end = Date.now() + ms * E2E_SLOW;
      for (;;) {
        if (await guarded.eval(`!!(${expr})`)) return;
        if (Date.now() > end) throw new Error(`timed out waiting for ${what} (${expr})`);
        await Bun.sleep(15);
      }
    },
  };
  return { page: guarded, end: () => { live = false; } };
}

/** `p`, or a rejection after `ms`. */
const within = <T>(p: Promise<T>, ms = 2000) => Promise.race([p, Bun.sleep(ms).then((): never => { throw new Error(`no answer in ${ms} ms`); })]);
/** `f()` as JSON with how long it took, or why it failed. */
const said = async (f: () => Promise<unknown>, ms = 2000) => {
  const t0 = performance.now();
  try { const v = await within(f(), ms); return `${JSON.stringify(v)} in ${Math.round(performance.now() - t0)} ms`; } catch (x: any) { return `failed after ${Math.round(performance.now() - t0)} ms: ${String(x?.message ?? x).slice(0, 200)}`; }
};

/**
 * The server's activity as its list stream's first `sessions` event gives it (src/activity.ts snapshot): the sessions
 * whose run is going and those waiting for a provider's limit.
 */
export async function serverActivity(srv: Srv, ms = 3000): Promise<{ busy: string[]; limited: string[] }> {
  const ac = new AbortController(), timer = setTimeout(() => ac.abort(), ms);
  try {
    const r = await fetch(`${srv.base}/api/sessions/events`, { signal: ac.signal });
    if (!r.ok || !r.body) throw new Error(`GET /api/sessions/events -> ${r.status}`);
    const reader = r.body.getReader(), dec = new TextDecoder();
    let buf = "";
    for (;;) {
      const { value, done } = await reader.read();
      if (done) throw new Error("the list stream ended before its first sessions event");
      buf += dec.decode(value, { stream: true });
      for (const block of buf.split("\n\n").slice(0, -1)) {
        if (!/^event: sessions$/m.test(block)) continue;
        const data = JSON.parse(block.split("\n").filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("\n"));
        return { busy: (data.busy ?? []).map(String), limited: (data.limited ?? []).map(String) };
      }
    }
  } finally { clearTimeout(timer); ac.abort(); }
}

/**
 * (Stage 6.6j) Why a server answered a request with 500, from its log: the lines of a route's throw that nothing
 * caught ("request error: <message>", src/server.ts's error handler) and of a git a route ran failing ("git <verb>
 * failed": Changes' git_failed, the files' and branches' git), the last `n` of them; "none" without one. A failed step's
 * report gives them (wave 6.5's e2e push step met a GET /changes 500 once, and the server and its log were gone with
 * the run: only the page's "500" was left).
 */
export function serverErrors(log: string, n = 3): string {
  const lines = log.split("\n").filter((l) => /request error:| git [a-z-]+ failed/.test(l));
  return lines.length ? JSON.stringify(lines.slice(-n).map((l) => l.slice(0, 300))) : "none";
}

/** The event-loop stalls tests/helpers/lag-probe.ts saw in a server's log (startServer's lagProbe): count, worst, last few. */
export function lagSummary(log: string): string {
  const lags = [...log.matchAll(/^piayn-lag (\d+) ms at (\S+)$/gm)].map((m) => ({ ms: Number(m[1]), at: m[2]! }));
  if (!lags.length) return "no event-loop stall of 200 ms or more";
  return `${lags.length} event-loop stalls of 200 ms or more, worst ${Math.max(...lags.map((l) => l.ms))} ms; last: ${lags.slice(-3).map((l) => `${l.ms} ms at ${l.at.slice(11, 23)}`).join(", ")}`;
}

/**
 * After a failed step (Stage 4.8b): what the step left behind that would fail the modules after it is undone. Each
 * server: every run still going is stopped (POST /abort; a run that waits for a provider's limit keeps retrying and
 * closes the stub model's gate for every later session: 4.7v's 17 steps after limits), the limit gates dropped (the
 * longest wait set to off and back); the page: no device emulation, no touch emulation, no paused requests (Fetch), and
 * about:blank (its streams and timers gone; the next module's freshSession loads the app afresh). Returns what it did;
 * the whole takes at most RECOVERY_MS.
 */
export async function recoverAfterFailure(ctx: E2ECtx): Promise<string> {
  return within(recovery(ctx), RECOVERY_MS).catch((x) => `not in time: ${x?.message ?? x}`);
}
/**
 * (Stage 6.2s) What a failed step's finally would have undone (every step that sets them clears them there), sent by
 * runStep on the step's behalf: no device metrics, no touch emulation. Nothing else: the page, its layers and requests
 * stay as the failure left them for the module's next steps (D238); recoverAfterFailure does the rest at the module's
 * end. Returns what failed ("": all done).
 */
async function undoEmulation(page: Page): Promise<string> {
  const failed: string[] = [];
  for (const [method, params] of [["Emulation.clearDeviceMetricsOverride", {}], ["Emulation.setTouchEmulationEnabled", { enabled: false }], ["Emulation.setEmulatedMedia", { features: OS_MEDIA }]] as const) {
    try { await within(page.send(method, params), 3000); } catch (x: any) { failed.push(`${method} failed: ${String(x?.message ?? x).slice(0, 120)}`); }
  }
  return failed.join("; ");
}
/** recoverAfterFailure's bound (< E2E_RECOVER_MS, the slack a module step's bun timeout has over its own). */
const RECOVERY_MS = 11000;
async function recovery(ctx: E2ECtx): Promise<string> {
  const servers = async (srv: Srv, label: string) => {
    const done: string[] = [];
    try {
      const { busy } = await serverActivity(srv);
      const post = (path: string, body?: unknown) => within(fetch(`${srv.base}${path}`, { method: "POST", headers: { origin: srv.base, "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }), 3000);
      await Promise.all(busy.map((id) => post(`/api/sessions/${id}/abort`).catch(() => {})));
      if (busy.length) {
        const end = Date.now() + 5000;
        let left = busy;
        while (left.length && Date.now() < end) { await Bun.sleep(200); left = (await serverActivity(srv).catch(() => ({ busy: left }))).busy; }
        done.push(`stopped ${busy.join(",")}${left.length ? ` (still going: ${left.join(",")})` : ""}`);
      }
      const hours = ((await (await within(fetch(`${srv.base}/api/limits`), 3000)).json()) as { hours: number }).hours;
      if (hours) { await post("/api/limits", { hours: 0 }); await post("/api/limits", { hours }); done.push("limit gates dropped"); }
    } catch (x: any) { done.push(`failed: ${String(x?.message ?? x).slice(0, 200)}`); }
    return `${label}: ${done.join("; ") || "nothing to undo"}`;
  };
  const page = async () => {
    const p = ctx.page, done: string[] = [];
    for (const [method, params] of [["Emulation.clearDeviceMetricsOverride", {}], ["Emulation.setTouchEmulationEnabled", { enabled: false }], ["Emulation.setEmulatedMedia", { features: OS_MEDIA }], ["Fetch.disable", {}], ["Page.navigate", { url: "about:blank" }]] as const) {
      try { await within(p.send(method, params), 3000); } catch (x: any) { done.push(`${method} failed: ${String(x?.message ?? x).slice(0, 120)}`); }
    }
    return `page: ${done.join("; ") || "reset, at about:blank"}`;
  };
  return (await Promise.all([servers(ctx.srv, "main"), servers(ctx.fragSrv, "fragment"), page()])).join("; ");
}

/**
 * Runs one module step within `timeout` (its own deadline: a step that runs over is failed here, not only by bun, so its
 * report ends before the next step starts). When it fails it is ended (guardPage: a late call of its page throws), and
 * what the shared page and the servers look like is printed (Stage 3.8r: a full run once failed 28 steps in a row and
 * left no clue; Stage 4.8b: with times, latencies and the causes seen so far): when the step started and how long it ran,
 * the machine's load, whether Chrome still answers (and how fast), the page's URL, readyState and open layers, what
 * happened to the page (a crashed renderer, a detached session, a dialog), the step's page errors, each server's /api/me
 * status and latency, its running and limit-waiting sessions and its event-loop stalls (lag-probe). The step's error is
 * rethrown as it was; the module file then runs recoverAfterFailure before the next module's first step (the rest of
 * this module's steps see the page as the failure left it, as before). (Stage 4.8f) A step that ran through fails when
 * page.errors is not empty at its end (an error that came in during it, or since the step before ended); a failed step's
 * page errors are taken (takeErrors): each is reported once, and the steps after it start with none. (Stage 6.2s) A failed
 * step's device and touch emulation is undone at once (undoEmulation): its own finally (viewport(page, null), touch off)
 * is a late page call that guardPage refuses, and the module's next steps started at a phone's size (pip 3.4o run over in
 * its phone sheet: 3.5r and every step after it failed in freshSession).
 */
export async function runStep(ctx: E2ECtx, name: string, run: (ctx: E2ECtx) => Promise<void>, timeout = E2E_STEP_MS): Promise<void> {
  const started = Date.now(), g = guardPage(ctx.page);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const moduleOf = (n: string) => n.slice(0, n.indexOf(": "));
  chained = lastPassed !== undefined && moduleOf(lastPassed) === moduleOf(name);
  lastPassed = undefined;
  try {
    await Promise.race([run({ ...ctx, page: g.page }), new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`the step did not finish in ${timeout} ms`)), timeout); })]);
    // (Stage 4.8f) the errors of this step (those since the last step ended included: a late one lands here) fail it,
    // once: the failure below takes them, and the steps after it start with none
    const mine = ctx.page.errors;
    if (mine.length) throw new Error(`page errors during this step (${mine.length}): ${JSON.stringify(mine).slice(0, 1500)}`);
    lastPassed = name;
  } catch (e) {
    g.end();
    const ran = Date.now() - started;
    const [page, frames, srv, frag, srvAct, fragAct] = await Promise.all([
      said(() => ctx.page.eval(`[location.href, document.readyState, (history.state && history.state.piaynLayers) || 0]`)),
      // (Stage 10.6n) whether the page still draws: animation frames in 300 ms, its visibility and focus, its size
      said(() => ctx.page.eval(`new Promise((r) => { let n = 0; const t0 = performance.now(); const f = () => { n++; if (performance.now() - t0 < 300) requestAnimationFrame(f); else r([n, document.visibilityState, document.hasFocus(), innerWidth + "x" + innerHeight]); }; requestAnimationFrame(f); })`), 2000),
      said(async () => (await fetch(`${ctx.srv.base}/api/me`)).status),
      said(async () => (await fetch(`${ctx.fragSrv.base}/api/me`)).status),
      said(() => serverActivity(ctx.srv), 3000),
      said(() => serverActivity(ctx.fragSrv), 3000),
    ]);
    console.error([
      `[e2e] step failed: ${name}`,
      `[e2e]   started ${new Date(started).toISOString()}, failed after ${ran} ms (its timeout ${timeout} ms); load average ${loadavg().map((x) => x.toFixed(1)).join(" ")}`,
      `[e2e]   page: ${page}; frames in 300 ms, visibility, focus, size: ${frames}`,
      `[e2e]   page events: ${ctx.page.events.length ? JSON.stringify(ctx.page.events.slice(-5)) : "none (no crash, detach or dialog)"}`,
      `[e2e]   errors in this step (${ctx.page.errors.length}): ${JSON.stringify(ctx.page.errors.slice(-5)).slice(0, 1500)}; reported by earlier steps: ${reportedErrors(ctx.page).length}`,
      `[e2e]   /api/me main ${srv}, fragment ${frag}`,
      `[e2e]   activity main ${srvAct}, fragment ${fragAct}`,
      `[e2e]   main server: ${lagSummary(ctx.srv.log())}; fragment server: ${lagSummary(ctx.fragSrv.log())}`,
      `[e2e]   500s in the logs: main ${serverErrors(ctx.srv.log())}; fragment ${serverErrors(ctx.fragSrv.log())}`,
    ].join("\n"));
    takeErrors(ctx.page, name); // (this failure reports them: the next steps start with none)
    const undone = await undoEmulation(ctx.page);
    if (undone) console.error(`[e2e]   emulation: ${undone}`);
    throw e;
  } finally { clearTimeout(timer); }
}

/**
 * (Stage 4.8f) The page errors steps have reported so far, each with the step it failed ("<step>: <error>"). One stray
 * error used to stay in page.errors for the rest of the file: every later step that checks `expect(page.errors)` failed
 * on it (4.8c: a late 404 in e2e-3's push step, then 30 fails). Now runStep takes a step's errors when it ends, so an
 * error is reported once, by the step it came in, and recoverAfterFailure's own (a page reset mid-request) are taken
 * at the module boundary (takeErrors).
 */
export function reportedErrors(page: Page): string[] {
  let r = REPORTED.get(page.errors);
  if (!r) REPORTED.set(page.errors, (r = []));
  return r;
}
/** (keyed by the page's own errors array: a guarded page shares it) */
const REPORTED = new WeakMap<string[], string[]>();
/** Takes page.errors (empties it) into reportedErrors under `step`; returns what it took. */
export function takeErrors(page: Page, step: string): string[] {
  const took = page.errors.splice(0);
  reportedErrors(page).push(...took.map((x) => `${step}: ${x}`));
  return took;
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

/**
 * (Stage 10.6ak) The page's list requests on their way (GET /api/sessions, /api/projects: what web/core/page/sessions.ts
 * refreshSessions waits on before it opens the newest session when none is open), seen by DevTools Network: the current
 * document's (its loader), by request id, until they finish or fail. Start it before what sends them (freshSession's
 * reload included); stop() turns Network off.
 */
export type ListRequests = { pending: () => string[]; stop: () => Promise<void> };
export async function listRequests(page: Page): Promise<ListRequests> {
  const on = new Map<string, { loader: string; path: string }>();
  let doc = "";
  const offs = [
    page.on("Network.requestWillBeSent", (p: any) => {
      if (p.type === "Document") doc = p.loaderId;
      const u = new URL(p.request.url);
      if (p.request.method === "GET" && (u.pathname === "/api/sessions" || u.pathname === "/api/projects")) on.set(p.requestId, { loader: p.loaderId, path: u.pathname + u.search });
    }),
    page.on("Network.loadingFinished", (p: any) => { on.delete(p.requestId); }),
    page.on("Network.loadingFailed", (p: any) => { on.delete(p.requestId); }),
  ];
  await page.send("Network.enable", {});
  let stopped = false;
  return {
    pending: () => [...on.values()].filter((r) => !doc || r.loader === doc).map((r) => r.path),
    async stop() { if (stopped) return; stopped = true; for (const off of offs) off(); await page.send("Network.disable", {}).catch(() => {}); },
  };
}
/**
 * (Stage 10.6ak) Until no list request is on its way and the page took the newest list's answer, two frames on: a step
 * that leaves the open session for the home (the empty view) does it after this, or a refresh landing later opens the
 * newest session again (the home and touch-targets on the macOS runner: the question's send started one).
 */
export async function listsLanded(page: Page, net: ListRequests): Promise<void> {
  const end = Date.now() + 15_000 * E2E_SLOW;
  for (;;) {
    if (!net.pending().length) {
      await page.until(`__piayn.listOrder.taken === __piayn.listOrder.asked`, "the list's newest answer taken");
      await page.eval(`new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(r, 60))))`);
      if (!net.pending().length) return;
    }
    if (Date.now() > end) throw new Error(`timed out waiting for the list requests on their way: ${JSON.stringify(net.pending())}`);
    await Bun.sleep(20);
  }
}

/** Every module's serverEnv merged (loadE2ESteps already refused a conflict). */
export function e2eServerEnv(mods: E2EModule[]): Record<string, string> {
  return Object.assign({}, ...mods.map((m) => m.serverEnv));
}
