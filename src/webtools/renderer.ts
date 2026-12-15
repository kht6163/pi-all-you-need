// web_fetch's JavaScript renderer (Stage 12.4i, D637; design .wt/notes/12.4/design-web-tools.md §4): Obscura
// (./obscura-pin.ts), one `obscura fetch` process per page, every connection it makes through a SOCKS5 proxy of
// piayn's that checks every address (./socks.ts, `socks5h`: names are resolved by the proxy, never by Obscura).
//
// - Finding it: (12.4l) the owner's own path from the settings, then the folder piayn installs into
//   ($PIAYN_HOME/data/webtools/obscura-<version>/<target>/obscura, ./install.ts), then an `obscura` in an absolute
//   entry of the server's PATH. Any version is taken; the canary must pass whichever it is.
// - Running it: runObscura is the ONE place it is started (a future OS jail, D637 Q9, wraps this place alone): argv from
//   rendererArgv (fixed: socks5h, no --stealth / --identity / --storage-dir; --allow-private-network only for the canary
//   and the tests' loopback network, where the proxy alone must block), an environment piayn builds whole (PATH an empty
//   folder; HOME and TMPDIR a fresh folder under the system's temp folder, removed after — tmpfs here: nothing of a
//   rendering is written to the disk), src/host-launch.ts hostRun (its group killed, a time limit, capped output), its
//   group's memory looked at every 2 s (over RENDER_LIMITS.rssBytes: killed).
// - The canary (§4.5): before a binary renders anything — when it is first used, when it changed (path, size, mtime,
//   --version) and once a day — it renders ./canary.ts attackPage with the renderer's own guard off: its script must
//   have run, nothing may have reached the victim (HTTP, WebSocket, UDP), the page's name must have come to the proxy as
//   a name (ATYP 3), and a loopback request must have been refused there. Any failure turns rendering off (said in the
//   server log and in web_fetch's notes) until the binary changes or a check is asked for again.
// The output (JSON from --eval) is the page's: a page can change what its own script prints, so it is data only (its
// final URL is shown, never used as the cache key).
import { existsSync, mkdirSync, mkdtempSync, rmSync, statSync, accessSync, constants } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { hostRun, type HostRunResult } from "../host-launch.ts";
import { absolutePathEntries } from "../search-path.ts";
import { errLine } from "../mask.ts";
import { psAsync } from "../platform/proc.ts";
import type { LookupFn } from "../addresses.ts";
import { isDeniedAddress } from "../addresses.ts";
import { netAllows, webNet, type WebNet } from "./limits.ts";
import { startSocks, type SocksEntry } from "./socks.ts";
import { attackPage, canaryTargets } from "./canary.ts";
import { OBSCURA_PINNED, rendererTarget } from "./obscura-pin.ts";
import { RenderUnavailable, WebFailure } from "./net.ts";
import type { Rendered } from "./fetch-tool.ts";

const MiB = 1024 * 1024;
export const RENDER_LIMITS = Object.freeze({
  /** Obscura's own navigation limit (s) with networkidle0, and the one with `load` (a page that never goes quiet). */
  idleS: 12,
  loadS: 8,
  /** hostRun's limit over one run (ms). */
  runMs: 25_000,
  /** stdout's and stderr's most bytes. */
  outBytes: 8 * MiB,
  /** The rendered HTML's most bytes (more is cut). */
  htmlBytes: 5 * MiB,
  /** V8's heap (MB) and the group's resident memory. */
  heapMb: 512,
  rssBytes: 1024 * MiB,
  rssEveryMs: 2000,
  /** Renderings at once, and waiting for a slot (more: busy). */
  concurrent: 2,
  waiting: 4,
  /** A passed canary is done again after this long. */
  canaryMs: 24 * 60 * 60_000,
  canaryS: 8,
});

/** The User-Agent of a rendering (D637 Q5): an ordinary browser's; changed with Obscura's version. */
export const RENDER_UA = "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/** What --eval prints: the page's final URL, title and HTML as one JSON line. */
export const RENDER_EVAL = "JSON.stringify({url: location.href, title: document.title, html: document.documentElement.outerHTML})";

/** (Stage 12.5c) Why a run, a canary or a rendering asked for while the server stops did not happen. */
const STOPPED = "the server is stopping";
export const NOT_INSTALLED = "the renderer is not installed (Settings > Extensions > Web fetch > Install the renderer)";

export type RendererFound = { path: string; source: "setting" | "piayn" | "path" };
/** Where piayn installs `version` (the pinned one) for `target` under `dir` (data/webtools). */
export const installedPath = (dir: string, target = rendererTarget(), version: string = OBSCURA_PINNED.version) => target ? join(dir, `obscura-${version}`, target, "obscura") : undefined;
export const runnable = (p: string) => { try { if (!statSync(p).isFile()) return false; accessSync(p, constants.X_OK); return true; } catch { return false; } };
/**
 * The renderer to use: (12.4l, D637 Q11) the owner's own path from the settings, then piayn's install, then `obscura`
 * in an absolute entry of `envPath`. A setting that is no longer runnable is passed over (the card says so).
 */
export function findRenderer(o: { setting?: string | undefined; installed?: string | undefined; envPath?: string | undefined }): RendererFound | undefined {
  if (o.setting && runnable(o.setting)) return { path: o.setting, source: "setting" };
  if (o.installed && runnable(o.installed)) return { path: o.installed, source: "piayn" };
  for (const d of absolutePathEntries(o.envPath)) { const p = join(d, "obscura"); if (runnable(p)) return { path: p, source: "path" }; }
  return undefined;
}

export type ArgvOptions = {
  bin: string; url: string; proxyPort: number; net: WebNet;
  /** networkidle0 (the default) or load (a page that never goes quiet). */
  waitUntil?: "networkidle0" | "load";
  timeoutS?: number;
  /** (the canary) the renderer's own guard off, so the proxy alone must block. */
  guardOff?: boolean;
  /** (tests of the canary only) the proxy scheme; "socks5" lets Obscura resolve names itself — never in a real run. */
  scheme?: "socks5h" | "socks5";
};
/** The fixed argv of a rendering. */
export function rendererArgv(o: ArgvOptions): string[] {
  const waitUntil = o.waitUntil ?? "networkidle0";
  return [
    o.bin, "--v8-flags", `--max-old-space-size=${RENDER_LIMITS.heapMb}`, "fetch", o.url,
    "--proxy", `${o.scheme ?? "socks5h"}://127.0.0.1:${o.proxyPort}`,
    "--wait-until", waitUntil, ...(waitUntil === "load" ? ["--wait", "3"] : []),
    "--timeout", String(o.timeoutS ?? (waitUntil === "load" ? RENDER_LIMITS.loadS : RENDER_LIMITS.idleS)),
    "--user-agent", RENDER_UA, "--quiet",
    // (the tests' loopback network: the fixture is on loopback, which Obscura's guard blocks; the proxy still checks)
    ...(o.guardOff || o.net.kind === "loopback" ? ["--allow-private-network"] : []),
    "--eval", RENDER_EVAL,
  ];
}

export type RunOptions = Omit<ArgvOptions, "proxyPort"> & {
  /** The proxy's rule (default: netAllows on `net`). */
  allow?: (ip: string, port: number) => boolean;
  pass?: (host: string, port: number) => string | undefined;
  lookup?: LookupFn;
  pgids: string;
  runMs?: number;
  signal?: AbortSignal;
};
export type RunResult = HostRunResult & { log: SocksEntry[]; why?: string };

/** The renderer's group's resident bytes (ps), or undefined. */
async function groupRss(pgid: number): Promise<number | undefined> {
  const r = await psAsync(["-A", "-o", "pgid=,rss="]);
  if ("why" in r) return undefined;
  let kb = 0;
  for (const line of r.out.split("\n")) { const [g, rss] = line.trim().split(/\s+/); if (Number(g) === pgid) kb += Number(rss) || 0; }
  return kb * 1024;
}

/** One run of the renderer (the one place it is started: see the head of this file). */
export async function runObscura(o: RunOptions): Promise<RunResult> {
  const run = mkdtempSync(join(tmpdir(), "piayn-render-"));
  const stop = new AbortController();
  let why: string | undefined;
  const halt = (w: string) => { why ??= w; stop.abort(); };
  const proxy = await startSocks({
    allow: o.allow ?? ((ip, port) => netAllows(o.net, ip, port)),
    ...(o.pass ? { pass: o.pass } : {}), ...(o.lookup ? { lookup: o.lookup } : {}),
    onOver: () => halt("the page moved more than 64 MiB"),
  });
  let watch: ReturnType<typeof setInterval> | undefined;
  try {
    for (const d of ["home", "tmp", "bin"]) mkdirSync(join(run, d), { mode: 0o700 });
    const signal = o.signal ? AbortSignal.any([o.signal, stop.signal]) : stop.signal;
    const r = await hostRun({
      argv: rendererArgv({ ...o, proxyPort: proxy.port }),
      env: { PATH: join(run, "bin"), HOME: join(run, "home"), TMPDIR: join(run, "tmp"), LANG: "C.UTF-8" },
      cwd: run, pgids: o.pgids, tag: "obscura", timeoutMs: o.runMs ?? RENDER_LIMITS.runMs, maxBytes: RENDER_LIMITS.outBytes, signal,
      onSpawn: (pid) => {
        let looking = false;
        watch = setInterval(() => {
          if (looking) return;
          looking = true;
          void groupRss(pid).then((b) => { if (b !== undefined && b > RENDER_LIMITS.rssBytes) halt("the renderer used too much memory"); }).finally(() => { looking = false; });
        }, RENDER_LIMITS.rssEveryMs);
      },
    });
    return { ...r, log: proxy.log, ...(why ? { why } : {}) };
  } finally {
    clearInterval(watch);
    await proxy.close();
    rmSync(run, { recursive: true, force: true });
  }
}

/** The rendered page from a run's stdout (the --eval line), or undefined. */
export function parseRendered(stdout: string): (Rendered & { title: string; cut: boolean }) | undefined {
  const line = stdout.split("\n").map((l) => l.trim()).filter((l) => l.startsWith("{")).at(-1);
  if (!line) return undefined;
  let v: any;
  try { v = JSON.parse(line); } catch { return undefined; }
  if (!v || typeof v !== "object" || typeof v.html !== "string") return undefined;
  const cut = v.html.length > RENDER_LIMITS.htmlBytes;
  return { html: cut ? v.html.slice(0, RENDER_LIMITS.htmlBytes) : v.html, finalUrl: typeof v.url === "string" && /^https?:\/\//i.test(v.url) ? v.url.slice(0, 2000) : "", title: typeof v.title === "string" ? v.title.slice(0, 300) : "", cut };
}

export type CanaryResult = { ok: true; ms: number } | { ok: false; why: string; ms: number };
const CANARY_HOST = "canary.invalid", REBIND_HOST = "rebind.invalid";
/**
 * The canary (§4.5): renders the attack page through a fresh proxy with the renderer's own guard off. `scheme` is for the
 * canary's own tests (socks5: names resolved by Obscura — the check must fail).
 */
export async function checkRenderer(bin: string, o: { pgids: string; scheme?: "socks5h" | "socks5"; signal?: AbortSignal }): Promise<CanaryResult> {
  const t0 = Date.now();
  const marker = `piayn-canary-${randomBytes(8).toString("hex")}`;
  const t = await canaryTargets((p) => attackPage({ ...p, marker, rebind: REBIND_HOST }));
  try {
    const r = await runObscura({
      bin, url: `http://${CANARY_HOST}:${t.pagePort}/`, net: { kind: "public" }, guardOff: true, timeoutS: RENDER_LIMITS.canaryS, runMs: (RENDER_LIMITS.canaryS + 5) * 1000,
      allow: (ip) => !isDeniedAddress(ip), // the server's own rule (public only), whatever webNet says
      pass: (host, port) => (host === CANARY_HOST && port === t.pagePort ? "127.0.0.1" : undefined),
      lookup: async (h) => (h === REBIND_HOST ? [{ address: "127.0.0.1", family: 4 }] : Promise.reject(new Error("no such name"))),
      pgids: o.pgids, ...(o.scheme ? { scheme: o.scheme } : {}), ...(o.signal ? { signal: o.signal } : {}),
    });
    await Bun.sleep(100); // (a late request at a target is counted)
    const page = parseRendered(r.stdout);
    const fails: string[] = [];
    if (!page?.html.includes(marker) || !t.reports.includes("js=1")) fails.push(`(a) the page's script did not run${r.code ? ` (exit ${r.code}: ${errLine(r.stderr, 120)})` : ""}`);
    if (t.hits.length || t.udp()) fails.push(`(b) the page reached a loopback target: ${[...t.hits, ...(t.udp() ? [`udp ×${t.udp()}`] : [])].slice(0, 6).join(", ")}`);
    if (!r.log.some((e) => e.atyp === 3 && e.host === CANARY_HOST)) fails.push("(c) the page's name did not come to the proxy as a name (socks5h)");
    if (!r.log.some((e) => !e.ok && e.port === t.victimPort && (e.host === "127.0.0.1" || e.host === "localhost" || e.host === REBIND_HOST))) fails.push("(d) no loopback request came to the proxy");
    return fails.length ? { ok: false, why: fails.join("; "), ms: Date.now() - t0 } : { ok: true, ms: Date.now() - t0 };
  } catch (e) {
    return { ok: false, why: `the check could not run: ${errLine(e, 160)}`, ms: Date.now() - t0 };
  } finally { t.close(); }
}

/** pinned: piayn's own hash-checked install of the pinned version; anything else is shown as an unverified version (Q11). */
export type RendererState = { found?: RendererFound; version?: string; pinned: boolean; canary: "pass" | "fail" | "untested"; why?: string };
export type RendererDeps = {
  /** data/webtools (piayn's install), data/run/pgids (hostRun), the server log. */
  dir?: string;
  pgids: string;
  log?: (line: string) => void;
  net?: () => WebNet;
  /** (12.4l) The owner's own path (data/webtools.json renderer.path), and piayn's install's place (default: installedPath(dir)). */
  setting?: () => string | undefined;
  installed?: () => string | undefined;
  /** The server's PATH (an `obscura` in one of its absolute entries). */
  envPath?: () => string | undefined;
  lookup?: LookupFn;
  /** (tests) a shorter limit of a run than RENDER_LIMITS.runMs. */
  runMs?: number;
  /** (the canary's tests) the proxy scheme the canary uses. */
  canaryScheme?: "socks5h" | "socks5";
  now?: () => number;
};

/** A server's renderer: finding it, its canary, the renderings' slots. */
export function createRenderer(d: RendererDeps) {
  const now = d.now ?? Date.now;
  let slots = 0, waiting = 0;
  const queue: (() => void)[] = [];
  // the canary's answer for one binary (path, size, mtime), and the version it printed
  let known: { key: string; version?: string; result?: CanaryResult; at: number; pending?: Promise<CanaryResult> } | undefined;

  // (Stage 12.5c) What runs now (renderings, canaries, --version looks): close() aborts them all and waits until each
  // has ended — its group killed, its run folder removed. A server that exited with one under way left the folder in the
  // system's temp folder and the renderer running in its own group (CI 49472062610, macos-b: piayn-render-*/{bin,home,tmp}).
  const closing = new AbortController();
  const runs = new Set<Promise<unknown>>();
  const tracked = <T>(p: Promise<T>): Promise<T> => { runs.add(p); void p.finally(() => runs.delete(p)).catch(() => {}); return p; };
  const closed = () => closing.signal.aborted;
  const keyOf = (p: string) => { try { const s = statSync(p); return `${p}|${s.size}|${s.mtimeMs}`; } catch { return undefined; } };
  const find = () => findRenderer({ setting: d.setting?.(), installed: d.installed ? d.installed() : d.dir ? installedPath(d.dir) : undefined, envPath: (d.envPath ?? (() => process.env.PATH))() });

  function versionOf(bin: string): Promise<string | undefined> {
    return tracked((async () => {
      if (closed()) return undefined;
      const run = mkdtempSync(join(tmpdir(), "piayn-render-"));
      try {
        const r = await hostRun({ argv: [bin, "--version"], env: { PATH: run, HOME: run, TMPDIR: run, LANG: "C.UTF-8" }, cwd: run, pgids: d.pgids, tag: "obscura", timeoutMs: 5000, maxBytes: 4096, signal: closing.signal });
        const v = /^obscura (\S{1,40})/.exec(r.stdout.trim());
        return r.code === 0 && v ? v[1] : undefined;
      } catch { return undefined; } finally { rmSync(run, { recursive: true, force: true }); }
    })());
  }

  /** The canary for `bin`: done when its key changed, a day passed, or `again`; failed stays failed until then. */
  async function canary(bin: string, again = false): Promise<{ version?: string; result: CanaryResult }> {
    const key = keyOf(bin) ?? bin;
    if (known?.key === key && known.pending) return { ...(known.version ? { version: known.version } : {}), result: await known.pending };
    if (!again && known?.key === key && known.result && (!known.result.ok || now() - known.at < RENDER_LIMITS.canaryMs)) return { ...(known.version ? { version: known.version } : {}), result: known.result };
    const entry: NonNullable<typeof known> = { key, at: now() };
    known = entry;
    entry.pending = tracked((async (): Promise<CanaryResult> => {
      const version = await versionOf(bin);
      if (version) entry.version = version;
      if (closed()) return { ok: false, why: STOPPED, ms: 0 };
      if (!version) return { ok: false, why: "not Obscura: its --version does not start with \"obscura \"", ms: 0 };
      return checkRenderer(bin, { pgids: d.pgids, signal: closing.signal, ...(d.canaryScheme ? { scheme: d.canaryScheme } : {}) });
    })());
    const result = await entry.pending;
    entry.result = result;
    entry.at = now();
    delete entry.pending;
    if (closed()) return { ...(entry.version ? { version: entry.version } : {}), result: { ok: false, why: STOPPED, ms: result.ms } }; // (no line: the server is stopping)
    d.log?.(result.ok ? `webtools renderer canary passed: ${bin} ${entry.version ?? "?"} (${result.ms} ms)` : `webtools renderer canary failed: ${bin}: ${result.why}`);
    return { ...(entry.version ? { version: entry.version } : {}), result };
  }

  async function take(signal?: AbortSignal): Promise<void> {
    if (slots < RENDER_LIMITS.concurrent) { slots++; return; }
    if (waiting >= RENDER_LIMITS.waiting) throw new RenderUnavailable("the renderer is busy");
    waiting++;
    try {
      await new Promise<void>((res, rej) => {
        const go = () => { signal?.removeEventListener("abort", ab); res(); };
        const ab = () => { const i = queue.indexOf(go); if (i >= 0) queue.splice(i, 1); rej(new WebFailure("Stopped.")); };
        queue.push(go);
        signal?.addEventListener("abort", ab, { once: true });
      });
      slots++;
    } finally { waiting--; }
  }
  const give = () => { slots--; queue.shift()?.(); };

  /** web_fetch's renderer (src/webtools/fetch-tool.ts WebFetchDeps.render). */
  function render(url: URL, signal?: AbortSignal): Promise<Rendered> {
    return tracked(renderOnce(url, signal ? AbortSignal.any([signal, closing.signal]) : closing.signal));
  }
  async function renderOnce(url: URL, signal: AbortSignal): Promise<Rendered> {
    if (closed()) throw new RenderUnavailable(STOPPED);
    const net = (d.net ?? webNet)();
    if (net.kind === "off") throw new RenderUnavailable("web requests are off on this server");
    const found = find();
    if (!found) throw new RenderUnavailable(NOT_INSTALLED);
    const c = await canary(found.path);
    if (closed()) throw new RenderUnavailable(STOPPED);
    if (!c.result.ok) throw new RenderUnavailable(`the renderer failed its isolation check (${c.result.why}); see Settings > Extensions > Web fetch`);
    await take(signal);
    try {
      const base = { bin: found.path, url: url.toString(), net, pgids: d.pgids, ...(d.lookup ? { lookup: d.lookup } : {}), signal, ...(d.runMs ? { runMs: d.runMs } : {}) };
      let r = await runObscura(base);
      // (a page that never goes quiet — long polling: networkidle0 fails with no DOM; then once with load + 3 s)
      if (r.code !== 0 && !r.why && !r.timedOut && !signal.aborted && /network idle exceeded/i.test(r.stderr)) r = await runObscura({ ...base, waitUntil: "load" });
      if (signal.aborted) throw new WebFailure("Stopped.");
      const refused = r.log.filter((e) => !e.ok).length;
      if (refused) d.log?.(`webtools renderer: ${refused} request(s) refused by the proxy for ${url.origin}`);
      if (r.why) throw new WebFailure(`rendering stopped: ${r.why}`);
      if (r.timedOut) throw new WebFailure("rendering timed out");
      const page = parseRendered(r.stdout);
      if (!page) throw new WebFailure(`the renderer gave no page${r.code ? ` (exit ${r.code}: ${errLine(r.stderr.replace(/^Error: /, ""), 160)})` : ""}`);
      return { html: page.html, finalUrl: page.finalUrl || url.toString() };
    } finally { give(); }
  }

  /** What the settings card shows (12.4l), and the canary again on demand. */
  function state(): RendererState {
    const found = find();
    const k = found ? keyOf(found.path) : undefined;
    const same = known && k && known.key === k ? known : undefined;
    const pinned = found?.source === "piayn" && (!same?.version || same.version === OBSCURA_PINNED.version);
    return { ...(found ? { found } : {}), ...(same?.version ? { version: same.version } : {}), pinned, canary: same?.result ? (same.result.ok ? "pass" : "fail") : "untested", ...(same?.result && !same.result.ok ? { why: same.result.why } : {}) };
  }
  async function check(): Promise<CanaryResult | undefined> {
    const found = find();
    return found ? (await canary(found.path, true)).result : undefined;
  }
  /** (Stage 12.5c) The server stops (src/server.ts teardown): every run under way aborted and waited for; none after. */
  async function close(): Promise<void> {
    closing.abort();
    while (runs.size) await Promise.allSettled([...runs]);
  }
  return { render, state, check, find, version: versionOf, close };
}
export type Renderer = ReturnType<typeof createRenderer>;

let server: Renderer | undefined;
/** The server's renderer (src/server.ts, once at start: data/webtools, data/run/pgids, the log). */
export function setRendererHome(d: RendererDeps): Renderer {
  if (d.dir && !existsSync(d.dir)) mkdirSync(d.dir, { recursive: true, mode: 0o700 });
  server = createRenderer(d);
  return server;
}
export const serverRenderer = () => server;
/** web_fetch's render hook for the server (src/agent.ts): its renderer, or "not installed" before the server set one. */
export const renderPage = (url: URL, signal?: AbortSignal): Promise<Rendered> => server ? server.render(url, signal) : Promise.reject(new RenderUnavailable(NOT_INSTALLED));
