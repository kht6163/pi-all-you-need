// Stage 11.6w (RV6 proposal 2, S13): what the open page costs while it runs, measured in headless Chrome (V8, not bun's
// JSC: the same work measured 2–8x apart). Not part of the test suite and no time is asserted: it prints numbers.
//
//   bun run web-perf [--cpu 4] [--items 400] [--rows 400]
//
// A test server of this checkout (tests/helpers/server.ts startServer: a temp PIAYN_HOME, a free port, the stub model,
// one session with one turn) and a Chrome with a profile of its own (tests/helpers/browser.ts launchBrowser); never the
// production port or ~/.piayn. The CPU is `--cpu` times slower (Emulation.setCPUThrottlingRate; 4 stands for a phone).
// - load: the page opened on the session over a 50 ms RTT, 2 MB/s line: when the requests of /api/me, /api/sessions,
//   /api/projects and /api/models started and ended, first contentful paint (ms from the navigation's start). The
//   list's answer gets `--rows` made-up rows more (CDP Fetch), so the sidebar holds that many.
// - a state of `--items` log items drawn in the page (__piayn.render, the app's own, as tests/e2e.d/group-fold.ts):
//   rounds of a message, a write (60 lines of code-like text), an edit (30 lines each side), a bash run (80 lines of
//   output) and answers with code — about 2.3 KB an item, nothing over the server's cuts (clipItems: an argument
//   4000, an output 8000). Its DOM nodes, the JS heap (after a GC) and one `log.scrollHeight` read after drawing it.
// - a streaming tick: the last answer grows a line and the state is drawn again: the median of 20 (one a frame) of
//   render()'s synchronous part and of the `log.scrollHeight` read right after it (the layout it forces, as followEnd);
//   then 40 ticks 80 ms apart (the server's batch) and the main thread's time over them (Performance.getMetrics:
//   TaskDuration, with its script, layout and style parts).
// - 40 `sessions` events 100 ms apart (the server's batch) on the open stream: with no row changed, and with two rows
//   changed each (a made-up row's busy mark on and off): the main thread's time over them; `idle`, the same 4.3 s with
//   no event (the busy page's own animations and timers: subtract it). Numbers move ±30% with the machine's load.
// Everything it started (Chrome, the server: by their process ids) and its temp folder go when it ends or is stopped.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { findChrome, launchBrowser, type Browser, type Page } from "../tests/helpers/browser.ts";
import { cleanEnv } from "../tests/helpers/env.ts";
import { client, newSession, pollState, send } from "../tests/helpers/http.ts";
import { startServer, type Srv } from "../tests/helpers/server.ts";

const USAGE = "usage: bun run web-perf [--cpu 1-20] [--items 50-2000] [--rows 0-2000]";
const LINE = { offline: false, latency: 50, downloadThroughput: 2_000_000, uploadThroughput: 2_000_000 };

function parseArgs(argv: string[]): { cpu: number; items: number; rows: number } {
  const a = { cpu: 4, items: 400, rows: 400 };
  const num = (k: string, v: string | undefined, lo: number, hi: number) => {
    const n = Number(v);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`${k} wants a whole number ${lo}-${hi}, got ${v ?? "nothing"}`);
    return n;
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i]!;
    if (k === "--cpu") a.cpu = num(k, argv[++i], 1, 20);
    else if (k === "--items") a.items = num(k, argv[++i], 50, 2000);
    else if (k === "--rows") a.rows = num(k, argv[++i], 0, 2000);
    else throw new Error(`unknown argument ${k}`);
  }
  return a;
}

/** In the page: window.__perf = { state(n), tick() } — the made-up state and its streaming answer. */
const SETUP = (items: number) => `(() => {
  const code = (n, seed) => { const out = []; for (let i = 0; i < n; i++) out.push("  const v" + seed + "_" + i + " = await get(\\"/api/x?n=\\" + i, { a: 'q' }); // " + seed); return out.join("\\n"); };
  const items = []; let e = 1, r = 0;
  while (items.length < ${items} - 1) {
    items.push({ type: "user", text: "Change the module " + r + " so it reads the list once.", entryId: e++ });
    items.push({ type: "tool", id: "w" + r, name: "write", args: { path: "src/mod" + r + ".ts", content: code(60, r) }, status: "done", output: "Wrote src/mod" + r + ".ts", entryId: e, resultEntryId: e + 1 }); e += 2;
    items.push({ type: "assistant", text: "Written. Next the caller:\\n\\n\`\`\`ts\\n" + code(8, r) + "\\n\`\`\`", entryId: e++ });
    items.push({ type: "tool", id: "e" + r, name: "edit", args: { path: "src/use" + r + ".ts", oldText: code(30, r), newText: code(30, r + 1) }, status: "done", output: "Edited", entryId: e, resultEntryId: e + 1 }); e += 2;
    items.push({ type: "assistant", text: "Now the tests.", entryId: e++ });
    items.push({ type: "tool", id: "b" + r, name: "bash", args: { command: "bun test tests/mod" + r + ".test.ts" }, status: "done", output: code(80, r), entryId: e, resultEntryId: e + 1 }); e += 2;
    items.push({ type: "assistant", text: "All " + r + " pass.", entryId: e++ });
    r++;
  }
  items.length = ${items} - 1;
  const last = { type: "assistant", text: "The change:\\n\\n\`\`\`ts\\n", entryId: e };
  let lines = 0;
  const state = () => ({ ...__piayn.lastState, items: [...items, last], busy: true, live: null });
  window.__perf = { state, tick() { lines++; last.text += "  const step" + lines + " = run(" + lines + ", \\"x\\");\\n"; return { ...__piayn.lastState, items: [...items, { ...last }], busy: true, live: null }; }, bytes: () => JSON.stringify(items).length };
})()`;

const frame = `new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(1))))`;

async function metrics(page: Page): Promise<Record<string, number>> {
  const r = await page.send("Performance.getMetrics");
  return Object.fromEntries((r.metrics as { name: string; value: number }[]).map((m) => [m.name, m.value]));
}
/** The main thread's ms over what `run` waits for: all of it, and its script, layout and style parts. */
async function mainThread(page: Page, run: () => Promise<unknown>): Promise<Record<string, number>> {
  const a = await metrics(page);
  await run();
  const b = await metrics(page), d = (k: string) => Math.round((b[k]! - a[k]!) * 1000);
  return { task: d("TaskDuration"), script: d("ScriptDuration"), layout: d("LayoutDuration"), style: d("RecalcStyleDuration") };
}
const median = (xs: number[]) => { const s = [...xs].sort((x, y) => x - y); return Math.round(s[s.length >> 1]! * 10) / 10; };

type Held = { srv: Srv | null; browser: Browser | null; tmp: string };

async function measure(a: { cpu: number; items: number; rows: number }, held: Held) {
  const chrome = findChrome();
  if (!chrome) throw new Error("no Chrome: set CHROME_BIN");
  const srv = held.srv = await startServer({ home: join(held.tmp, "home"), seedProject: true });
  const c = client(srv.base), id = await newSession(c);
  await send(c, id, "hello");
  await pollState(c, id, (st) => !st.busy && (st.items ?? []).length >= 2);
  const browser = held.browser = await launchBrowser(chrome);
  const page = browser.page;
  for (const m of ["Page.enable", "Network.enable", "Performance.enable"]) await page.send(m);
  // the list's answer with `rows` made-up rows (each a copy of the real one)
  page.on("Fetch.requestPaused", (p: any) => void (async () => {
    const r = await page.send("Fetch.getResponseBody", { requestId: p.requestId });
    const j = JSON.parse(r.base64Encoded ? Buffer.from(r.body, "base64").toString() : r.body), real = j.sessions[0];
    for (let i = 0; i < a.rows; i++) j.sessions.push({ ...real, id: `perf${i}`, title: `Made-up session ${i}`, updatedAt: real.updatedAt - i * 60_000 });
    const headers = (p.responseHeaders as { name: string }[]).filter((h) => !/^content-(length|encoding)$/i.test(h.name));
    await page.send("Fetch.fulfillRequest", { requestId: p.requestId, responseCode: p.responseStatusCode, responseHeaders: headers, body: Buffer.from(JSON.stringify(j)).toString("base64") });
  })().catch((e) => process.stderr.write(`list rows: ${e}\n`)));
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "*/api/sessions", requestStage: "Response" }] });
  // a new browser's first page paints late whatever it loads (scripts/perf-probe.ts): one load first, not counted
  await page.send("Page.navigate", { url: `${srv.base}/#${id}` });
  await page.until(`!!window.__piayn && __piayn.current === ${JSON.stringify(id)} && !!__piayn.lastState`, "the first load", 60_000);
  await page.send("Network.clearBrowserCache");
  await page.send("Storage.clearDataForOrigin", { origin: srv.base, storageTypes: "all" });
  await page.send("Emulation.setCPUThrottlingRate", { rate: a.cpu });
  await page.send("Network.emulateNetworkConditions", LINE);
  await page.send("Page.navigate", { url: `${srv.base}/#${id}` });
  await page.until(`!!window.__piayn && __piayn.current === ${JSON.stringify(id)} && !!__piayn.lastState && __piayn.sessionList.length > ${a.rows} && performance.getEntriesByName("first-contentful-paint").length > 0`, "the measured load", 120_000);
  const load = await page.eval(`(() => { const o = { fcp: Math.round(performance.getEntriesByName("first-contentful-paint")[0].startTime) };
    for (const e of performance.getEntriesByType("resource")) { const p = new URL(e.name).pathname + new URL(e.name).search;
      if (["/api/me", "/api/sessions", "/api/projects", "/api/models"].includes(p) && !o[p]) o[p] = Math.round(e.startTime) + "-" + Math.round(e.responseEnd); }
    return o; })()`);
  await page.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 });
  const listRows = await page.eval<number>(`document.querySelectorAll("#sessions .s-row").length`);

  // the big state
  await page.eval(SETUP(a.items));
  await page.eval(`__piayn.render(__perf.state())`);
  await page.eval(frame);
  const drawn = await page.eval<number>(`document.querySelectorAll("#col [data-key]").length`);
  if (drawn < a.items / 3) throw new Error(`only ${drawn} log rows drawn for ${a.items} items`); // (self-check: the state took)
  const big = await page.eval(`(() => { const log = document.getElementById("log"), t = performance.now(); log.style.width = (log.offsetWidth - 1) + "px"; const t1 = performance.now(); void log.scrollHeight; const t2 = performance.now(); log.style.width = "";
    return { kb: Math.round(__perf.bytes() / 1024), nodes: document.getElementsByTagName("*").length, rows: ${drawn}, relayoutMs: Math.round((t2 - t1) * 10) / 10 }; })()`);
  await page.send("HeapProfiler.collectGarbage");
  const heapMb = Math.round((await metrics(page)).JSHeapUsedSize! / 1048576 * 10) / 10;

  // streaming ticks: one a frame, then 40 at 80 ms
  const ticks = await page.eval<{ render: number; layout: number }[]>(`(async () => { const out = [], log = document.getElementById("log");
    for (let i = 0; i < 20; i++) { const s = __perf.tick(), t0 = performance.now(); __piayn.render(s); const t1 = performance.now(); void log.scrollHeight; out.push({ render: t1 - t0, layout: performance.now() - t1 });
      await ${frame}; } return out; })()`);
  const ticks40 = await mainThread(page, () => page.eval(`new Promise((done) => { let n = 0; const go = () => { __piayn.render(__perf.tick()); if (++n < 40) setTimeout(go, 80); else setTimeout(done, 300); }; go(); })`));

  // sessions events on the open stream (the server's are rare here: the stub session is idle)
  const events = (changed: boolean | null) => mainThread(page, () => page.eval(`new Promise((done) => { let n = 0; const es = __piayn.events;
    const go = () => { if (${changed !== null}) es.dispatchEvent(new MessageEvent("sessions", { data: JSON.stringify({ now: Date.now(), busy: ${changed} && n % 2 ? ["perf1", "perf2"] : [], ended: {} }) }));
      if (++n < 40) setTimeout(go, 100); else setTimeout(done, 300); }; go(); })`));
  if (!(await page.eval<boolean>(`!!__piayn.events`))) throw new Error("no open session stream");
  const idle = await events(null), unchanged = await events(false), changedRows = await events(true);
  if (page.errors.length) process.stderr.write(`page errors: ${page.errors.slice(0, 5).join(" | ")}\n`);
  const commit = Bun.spawnSync(["git", "rev-parse", "--short", "HEAD"]).stdout.toString().trim();
  return {
    commit, cpu: a.cpu, load: { ...load, listRows },
    state: { ...big, heapMb },
    tick: { renderMedianMs: median(ticks.map((x) => x.render)), layoutMedianMs: median(ticks.map((x) => x.layout)), mainThread40: ticks40 },
    sessionsEvents40: { idle, unchanged, changedRows, rows: a.rows + 1 },
  };
}

if (import.meta.main) {
  let a: ReturnType<typeof parseArgs>;
  try { a = parseArgs(process.argv.slice(2)); } catch (e) { console.error(`${(e as Error).message}\n${USAGE}`); process.exit(2); }
  cleanEnv();
  const held: Held = { srv: null, browser: null, tmp: mkdtempSync(join(tmpdir(), "piayn-web-perf-")) };
  const tidy = async () => {
    await held.browser?.close().catch(() => {});
    await held.srv?.stop().catch(() => {});
    rmSync(held.tmp, { recursive: true, force: true });
  };
  for (const sig of ["SIGINT", "SIGTERM"] as const) process.once(sig, () => void tidy().finally(() => process.exit(130)));
  let code = 0;
  try { console.log(JSON.stringify(await measure(a, held), null, 2)); } catch (e) { console.error(e); code = 1; } finally { await tidy(); }
  process.exit(code);
}
