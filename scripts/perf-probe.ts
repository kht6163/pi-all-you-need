// Stage 8.8x (D432, wave 8.8 Z9): how long the page takes on a slow phone-like line, measured in headless Chrome over
// the DevTools protocol. Not part of the test suite (tests/perf-probe.test.ts only checks its arguments and helpers).
//
//   bun run capped -- bun scripts/perf-probe.ts [--runs 3] [--turns 80] [--sessions 12] [--cpu 4] [--no-throttle] [--json <file>]
//
// A test server of this checkout (tests/helpers/server.ts startServer: a temp PIAYN_HOME, a free port, the stub model)
// and a Chrome with a profile of its own (tests/helpers/browser.ts launchBrowser); never the production port or ~/.piayn.
// The line is DevTools' "Fast 3G" (562.5 ms RTT, 180,000 B/s down, 84,375 B/s up) and the CPU 4× slower (as wave 8.6's
// first-window measure). Each run:
// - cold: the browser's cache and the origin's storage (the device cache's IndexedDB, localStorage) cleared, then a load
//   of the page: first contentful paint, interactive (#app shown and boot's /api/me in: __piayn.lastMe) and the
//   sidebar's list shown (a #sessions .s-row with a size), each in ms from the navigation's start;
// - warm: the same page loaded again (HTTP cache and device cache kept);
// - a long session: storage cleared, the page opened on a short session, then location.hash to a long one (`--turns`
//   STUB_BIG turns and three STUB_BASH runs: the stream's first window, ?win=60, Stage 8.6b): ms until its rows show
//   (at least 20 #col [data-eid] rows and __piayn.lastState of that session).
// The median of the runs per number is printed as one table line, and the whole as JSON (stdout, or --json <file>).
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome, launchBrowser, type Browser, type Page } from "../tests/helpers/browser.ts";
import { cleanEnv, ROOT } from "../tests/helpers/env.ts";
import { client, newSession, pollState, send, type Client } from "../tests/helpers/http.ts";
import { startServer, type Srv } from "../tests/helpers/server.ts";

/** The helpers the probe runs on (tests/perf-probe.test.ts checks they are the test helpers). */
export const probeDeps = { startServer, launchBrowser, findChrome };

/** DevTools' Fast 3G preset (Network.emulateNetworkConditions). */
export const FAST_3G = { offline: false, latency: 562.5, downloadThroughput: 180_000, uploadThroughput: 84_375 } as const;

export type ProbeArgs = { runs: number; turns: number; sessions: number; cpu: number; throttle: boolean; json: string | null; help: boolean };

const USAGE = "usage: bun scripts/perf-probe.ts [--runs 1-9] [--turns 30-400] [--sessions 1-100] [--cpu 1-20] [--no-throttle] [--json <file>]";

/** The probe's arguments; throws with the usage on an unknown or bad one. */
export function parseArgs(argv: string[]): ProbeArgs {
  const a: ProbeArgs = { runs: 3, turns: 80, sessions: 12, cpu: 4, throttle: true, json: null, help: false };
  const num = (name: string, v: string | undefined, lo: number, hi: number) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${name} wants a whole number ${lo}-${hi}, got ${v ?? "nothing"}\n${USAGE}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (k === "--runs") a.runs = num(k, argv[++i], 1, 9);
    else if (k === "--turns") a.turns = num(k, argv[++i], 30, 400);
    else if (k === "--sessions") a.sessions = num(k, argv[++i], 1, 100);
    else if (k === "--cpu") a.cpu = num(k, argv[++i], 1, 20);
    else if (k === "--no-throttle") a.throttle = false;
    else if (k === "--json") { const f = argv[++i]; if (!f || f.startsWith("--")) throw new Error(`--json wants a file\n${USAGE}`); a.json = f; }
    else if (k === "--help" || k === "-h") a.help = true;
    else throw new Error(`unknown argument ${k}\n${USAGE}`);
  }
  return a;
}

/** The median of the numbers (the mean of the middle two, rounded, for an even count); null for none. */
export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((x, y) => x - y), m = s.length >> 1;
  return s.length % 2 ? s[m]! : Math.round((s[m - 1]! + s[m]!) / 2);
}

/** Set on every new document: the times (performance.now(), from the navigation's start) the page got there first. */
const WATCH = `(() => {
  const w = window.__probe = { interactive: null, sidebar: null };
  const look = () => {
    const app = document.getElementById("app");
    if (w.interactive === null && app && !app.hidden && window.__piayn && window.__piayn.lastMe) w.interactive = performance.now();
    const row = document.querySelector("#sessions .s-row");
    if (w.sidebar === null && row && row.getBoundingClientRect().height > 0) w.sidebar = performance.now();
    if (w.interactive === null || w.sidebar === null) setTimeout(look, 5);
  };
  look();
})()`;

type Load = { fcp: number; interactive: number; sidebar: number };

async function load(page: Page, url: string): Promise<Load> {
  await page.send("Page.navigate", { url });
  await page.until(`document.readyState !== "loading" && window.__probe && window.__probe.interactive !== null && window.__probe.sidebar !== null && performance.getEntriesByName("first-contentful-paint").length > 0`, `the page at ${url}`, 120_000);
  const r = await page.eval<Load>(`({ fcp: performance.getEntriesByName("first-contentful-paint")[0].startTime, interactive: __probe.interactive, sidebar: __probe.sidebar })`);
  return { fcp: Math.round(r.fcp), interactive: Math.round(r.interactive), sidebar: Math.round(r.sidebar) };
}

async function clearAll(page: Page, origin: string): Promise<void> {
  await page.send("Page.navigate", { url: "about:blank" });
  await page.send("Network.clearBrowserCache");
  await page.send("Storage.clearDataForOrigin", { origin, storageTypes: "all" });
}

/** Opens the long session from the short one in the page; ms until its rows show. */
async function openLong(page: Page, longId: string): Promise<{ ms: number; rows: number; items: number }> {
  return page.eval(`new Promise((done, fail) => {
    const t0 = performance.now(), id = ${JSON.stringify(longId)};
    const look = () => {
      const rows = document.querySelectorAll("#col [data-eid]").length, st = __piayn.lastState;
      if (__piayn.current === id && st && st.items && rows >= 20) return done({ ms: Math.round(performance.now() - t0), rows, items: st.items.length });
      if (performance.now() - t0 > 120000) return fail(new Error("the long session did not show (" + rows + " rows)"));
      setTimeout(look, 5);
    };
    location.hash = "#" + id;
    look();
  })`);
}

/** Sends `text` and waits until the session is idle with its answer (the n-th user message). */
async function turn(c: Client, id: string, text: string, n: number, ms = 30_000): Promise<void> {
  await send(c, id, text);
  await pollState(c, id, (st) => !st.busy && (st.items ?? []).filter((x: any) => x.type === "user").length >= n && (st.items ?? []).at(-1)?.type !== "user" && !(st.items ?? []).some((x: any) => x.live || x.queued), { ms });
}

async function seed(c: Client, a: ProbeArgs): Promise<{ shortId: string; longId: string; items: number }> {
  let shortId = "";
  for (let i = 0; i < a.sessions; i++) {
    const id = await newSession(c);
    await turn(c, id, `hello ${i}`, 1);
    shortId ||= id;
  }
  const longId = await newSession(c);
  let n = 0;
  for (let i = 0; i < a.turns; i++) {
    await turn(c, longId, `STUB_BIG:message ${i}: ${"some words of a longer message to make the session long. ".repeat(30)}`, ++n);
    if (i % Math.ceil(a.turns / 3) === 0) await turn(c, longId, `STUB_BASH:echo line ${i}; seq 1 40`, ++n);
  }
  const st = await pollState(c, longId, (s) => s);
  return { shortId, longId, items: (st.items ?? []).length };
}

export async function probe(a: ProbeArgs): Promise<Record<string, unknown>> {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome: set CHROME_BIN");
  const tmp = mkdtempSync(join(tmpdir(), "piayn-perf-"));
  let srv: Srv | null = null, browser: Browser | null = null;
  try {
    srv = await startServer({ home: join(tmp, "home"), seedProject: true });
    const c = client(srv.base);
    const t = Date.now();
    const { shortId, longId, items } = await seed(c, a);
    const seedMs = Date.now() - t;
    browser = await launchBrowser(chrome);
    const page = browser.page;
    await page.send("Page.enable");
    await page.send("Network.enable");
    await page.send("Page.addScriptToEvaluateOnNewDocument", { source: WATCH });
    if (a.throttle) {
      await page.send("Network.emulateNetworkConditions", FAST_3G);
      await page.send("Emulation.setCPUThrottlingRate", { rate: a.cpu });
    }
    // a new browser's first page paints about 1.1 s late whatever it loads (its compositor starting: measured with no
    // throttle, 1,256 ms then 132 ms for the same cold load): one load before the runs, not counted
    await load(page, `${srv.base}/`);
    const cold: Load[] = [], warm: Load[] = [], long: { ms: number; rows: number; items: number }[] = [];
    for (let i = 0; i < a.runs; i++) {
      await clearAll(page, srv.base);
      cold.push(await load(page, `${srv.base}/`));
      warm.push(await load(page, `${srv.base}/`));
      await clearAll(page, srv.base);
      await load(page, `${srv.base}/#${shortId}`);
      await page.until(`__piayn.current === ${JSON.stringify(shortId)} && !!__piayn.lastState`, "the short session", 120_000);
      long.push(await openLong(page, longId));
      process.stderr.write(`run ${i + 1}/${a.runs}: cold ${JSON.stringify(cold.at(-1))} warm ${JSON.stringify(warm.at(-1))} long ${JSON.stringify(long.at(-1))}\n`);
    }
    if (page.errors.length) process.stderr.write(`page errors: ${page.errors.slice(0, 5).join(" | ")}\n`);
    const med = (xs: Load[]) => ({ fcp: median(xs.map((x) => x.fcp)), interactive: median(xs.map((x) => x.interactive)), sidebar: median(xs.map((x) => x.sidebar)) });
    const commit = Bun.spawnSync(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"]).stdout.toString().trim();
    return {
      commit, when: new Date().toISOString(), runs: a.runs,
      throttle: a.throttle ? { network: "Fast 3G", ...FAST_3G, cpu: a.cpu } : null,
      session: { sessions: a.sessions, turns: a.turns, items, seedMs },
      median: { cold: med(cold), warm: med(warm), longOpen: median(long.map((x) => x.ms)) },
      samples: { cold, warm, long },
    };
  } finally {
    await browser?.close().catch(() => {});
    await srv?.stop().catch(() => {});
    rmSync(tmp, { recursive: true, force: true });
  }
}

/** The one table line of a result. */
export function line(r: any): string {
  const m = r.median, l = (x: any) => `fcp ${x.fcp} / interactive ${x.interactive} / sidebar ${x.sidebar}`;
  const how = r.throttle ? `Fast 3G + CPU ${r.throttle.cpu}x` : "no throttle";
  return `| ${r.commit} | ${how}, median of ${r.runs} | cold ${l(m.cold)} ms | warm ${l(m.warm)} ms | long session (${r.session.items} items) open ${m.longOpen} ms |`;
}

if (import.meta.main) {
  let a: ProbeArgs;
  try { a = parseArgs(process.argv.slice(2)); } catch (e) { console.error(String((e as Error).message)); process.exit(2); }
  if (a.help) { console.log(USAGE); process.exit(0); }
  cleanEnv();
  const r = await probe(a);
  const json = JSON.stringify(r, null, 2);
  if (a.json) writeFileSync(a.json, json + "\n"); else console.log(json);
  console.log(line(r));
  process.exit(0);
}
