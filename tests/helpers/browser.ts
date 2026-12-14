// Headless Chrome over the DevTools protocol for browser end-to-end tests (Stage 3.0g, tests/e2e.test.ts): no npm
// dependency, one WebSocket to the first page target. findChrome() is null on a machine without a usable Chrome: the
// caller registers one test.skip with a CHROME_BIN hint instead of failing (tests/e2e.test.ts).
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, realpathSync, rmSync } from "node:fs";
import { loadavg, tmpdir } from "node:os";
import { basename, join } from "node:path";

/**
 * A snap Chromium (Ubuntu's `chromium`/`chromium-browser`): /snap/bin/chromium (a link to /usr/bin/snap) or the
 * transitional /usr/bin/chromium-browser script that runs it. A snap gets a private /tmp, so the profile launchBrowser
 * makes under tmpdir() is not the one it writes DevToolsActivePort into: the start would only time out.
 */
export function snapWrapped(path: string): boolean {
  if (path.startsWith("/snap/")) return true;
  try {
    if (basename(realpathSync(path)) === "snap") return true;
    const fd = openSync(path, "r"), head = Buffer.alloc(4096);
    try {
      const s = head.toString("latin1", 0, readSync(fd, head, 0, head.length, 0));
      return s.startsWith("#!") && s.includes("/snap/bin/"); // a shell script that execs the snap
    } finally { closeSync(fd); }
  } catch { return false; }
}

/** (Stage 10.6g) Where macOS keeps Chrome: an app bundle in /Applications, not a name on PATH. */
export const MAC_CHROME_APPS = [
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
];

/**
 * The Chrome / Chromium binary: $CHROME_BIN (trusted as given), else the usual names on PATH that are not a snap
 * (snapWrapped), else on macOS its app bundles (MAC_CHROME_APPS); null when there is none. `o` (tests): another
 * platform, PATH or file check.
 */
export function findChrome(o: { platform?: NodeJS.Platform; PATH?: string; exists?: (p: string) => boolean } = {}): string | null {
  const { platform = process.platform, exists = existsSync } = o;
  const env = process.env.CHROME_BIN;
  if (env) return exists(env) ? env : null;
  for (const name of ["google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    const p = o.PATH !== undefined ? Bun.which(name, { PATH: o.PATH }) : Bun.which(name);
    if (p && !snapWrapped(p)) return p;
  }
  if (platform === "darwin") for (const p of MAC_CHROME_APPS) if (exists(p)) return p;
  return null;
}

export type Page = {
  /**
   * A CDP command on the page; rejects with the protocol error. `sessionId` (Stage 4.0f): a target attached with
   * Target.attachToTarget {flatten: true} instead, e.g. an out-of-process frame (a sandboxed design page).
   */
  send: (method: string, params?: Record<string, unknown>, sessionId?: string) => Promise<any>;
  /** Evaluates `expr` in the page (promises awaited) and returns its value; a thrown exception rejects. */
  eval: <T = any>(expr: string) => Promise<T>;
  /** Polls `expr` every 15 ms until it is truthy; rejects with `what` after `ms`. */
  until: (expr: string, what: string, ms?: number) => Promise<void>;
  /**
   * A real key press (keyDown + keyUp) on the focused element. `text` (Stage 3.5x) is what the keyDown types: "a" types
   * a letter, "\r" with Enter makes an <input> submit its form. Without it no character goes in and no keypress fires;
   * only keydown / keyup handlers see the press (enough for the app's Escape / Enter / arrow handlers).
   */
  key: (key: string, code: string, keyCode: number, text?: string) => Promise<void>;
  /** Uncaught exceptions, console.error / console.assert calls and error log entries (failed loads, CSP) so far. */
  errors: string[];
  /**
   * (Stage 4.8b) What happened to the page itself, with the time: its renderer crashed (Inspector.targetCrashed), the
   * DevTools session detached (Inspector.detached) or closed, a JavaScript dialog opened (it blocks every evaluate until
   * handled). A failing e2e step prints them (tests/helpers/e2e.ts runStep).
   */
  events: string[];
  /** A listener for a CDP event `method` (e.g. Fetch.requestPaused) on this page's session; returns its removal. */
  on: (method: string, f: (params: any) => void) => () => void;
};

export type Browser = { page: Page; close: () => Promise<void> };

/** The page's requests that holdRequests holds back. */
export type Hold = {
  /** The ids of the requests paused so far (Fetch.requestPaused), in order. */
  ids: string[];
  /** Waits until `n` requests are paused (default 1); rejects after `ms`. */
  paused: (n?: number, ms?: number) => Promise<void>;
  /**
   * Lets them go: waits until `n` requests are paused (default: those paused so far, at least one), continues each one
   * (Fetch.continueRequest), then turns the Fetch domain off. Never call Fetch.disable for it on a request that may not
   * be paused yet.
   */
  release: (n?: number, ms?: number) => Promise<void>;
};

/**
 * Holds back the page's requests whose URL matches `urlPattern` (DevTools Fetch, the request stage) until release().
 * Stage 4.8c: a held request is let go only once it is paused, by its id. Fetch.disable alone (what device-cache's step
 * did when the device's state showed) lets a request paused before it go on, but one that has started and is not paused
 * yet when the domain goes off hangs for good in Chrome 143: no pause, no response (forced: Fetch.disable sent on the
 * request's Network.requestWillBeSent leaves 1 load in 4-10 stuck; the step's reload under load hit the same window
 * once, its stream never opened). (Stage 12.3h) `stage` "Response": the server has the request and answered; its answer
 * is held back from the page instead (what the page does before a slow answer comes).
 */
export async function holdRequests(page: Page, urlPattern: string, stage: "Request" | "Response" = "Request"): Promise<Hold> {
  const ids: string[] = [];
  const off = page.on("Fetch.requestPaused", (p) => { ids.push(p.requestId); });
  await page.send("Fetch.enable", { patterns: [{ urlPattern, requestStage: stage }] });
  const paused = async (n = 1, ms = 8000) => {
    const end = Date.now() + ms;
    while (ids.length < n) {
      if (Date.now() > end) throw new Error(`timed out waiting for ${n} request(s) to ${urlPattern} held back (${ids.length} so far)`);
      await Bun.sleep(5);
    }
  };
  let done = false;
  return {
    ids, paused,
    async release(n = Math.max(1, ids.length), ms = 8000) {
      if (done) return;
      try { await paused(n, ms); } finally {
        done = true;
        off();
        for (const requestId of ids) await page.send("Fetch.continueRequest", { requestId }).catch(() => {}); // (one the page dropped meanwhile: gone)
        await page.send("Fetch.disable", {});
      }
    },
  };
}

/**
 * (Stage 10.6aj) How long close() lets Chrome's own shutdown (Browser.close) run before it kills Chrome: it took 0.03–0.25 s
 * on Linux (three cores, the e2e running) and 0.6 s on macOS's runner when it ended by itself; under load there it did
 * not end in 3.5 s at all.
 */
export const CLOSE_MS = 1000;

/**
 * Starts headless Chrome with its own profile (a fresh temp dir, removed by close()) at a desktop window size and
 * connects to its blank page. The DevTools port is picked by Chrome (--remote-debugging-port=0, read back from the
 * profile's DevToolsActivePort): no port race with parallel test files. `args` are extra Chrome flags (e.g. --lang=ko).
 * (Stage 6.6h) Chrome's HOME is a folder of its own next to the profile, removed with it: Chrome writes its NSS
 * database (~/.pki/nssdb), the crash reporter's folder (~/.config/google-chrome/Crash Reports: settings.dat, and the
 * dumps of a crash), fontconfig's cache and ~/.local/share/applications/mimeapps.list into its HOME, which was the
 * test process's: the developer's own (a Chrome without HOME uses its temp folder, /tmp: /tmp/.config and /tmp/.pki).
 */
export async function launchBrowser(chrome: string, args: string[] = [], timeoutMs = 15000): Promise<Browser> {
  const root = mkdtempSync(join(tmpdir(), "piayn-chrome-"));
  const profile = join(root, "profile"), home = join(root, "home");
  mkdirSync(profile);
  mkdirSync(home);
  // --password-store=basic: without it the first http load waits 25 s (the D-Bus timeout) for the desktop keyring that
  // encrypts the cookie store; data: URLs never notice
  // --disable-ipc-flooding-protection (Stage 3.6c): Chrome lets a frame make 200 navigations (pushState, replaceState,
  // a hash change) in 10 s and then drops the rest silently (no exception; only a console warning, "Throttling
  // navigation", crbug.com/1038223). The count survives a navigation to the same URL (freshSession's), so the e2e
  // modules on the one shared page crossed it within a run, and the app's back-stack entry of a layer opened then was
  // not written (history.state stayed null: layers(1) never came). A person cannot open 200 layers in 10 s.
  const flags = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check",
    "--password-store=basic", "--disable-gpu", "--disable-dev-shm-usage", "--disable-extensions", "--disable-background-networking",
    "--disable-sync", "--disable-component-update", "--mute-audio", "--window-size=1280,900", "--disable-ipc-flooding-protection", ...args];
  if (process.getuid?.() === 0) flags.push("--no-sandbox"); // Chrome refuses its sandbox as root (a CI container)
  // (Stage 10.6g) macOS: --password-store is Linux's; there the cookie store's key is the login keychain's, and with no
  // keychain to ask (GitHub's mac runner) the first http navigation never answered (Page.navigate, then every evaluate:
  // the e2e's "page: no answer in 2000 ms"; data: URLs never notice). A mock keychain: http loads in tens of ms.
  // (The background-throttling flags were measured too: no change.)
  if (process.platform === "darwin") flags.push("--use-mock-keychain");
  // (Stage 3.7r) Chrome's process-singleton socket is $TMPDIR/.com.google.Chrome.XXXXXX/SingletonSocket, and a unix
  // socket's path has 107 bytes at most: under a longer TMPDIR (a deep scratch folder) Chrome hangs silently. It then
  // gets /tmp (it makes its own unique folder there; the profile stays where it is)
  const longTmp = Buffer.byteLength(join(tmpdir(), ".com.google.Chrome.XXXXXX", "SingletonSocket")) > 107;
  // (the environment as it is now, given explicitly: the one tmpdir() read above; HOME its own, and no XDG folder of
  // the caller's, which Chrome would take instead of HOME's .config and .cache)
  const env: Record<string, string | undefined> = { ...process.env, HOME: home, ...(longTmp ? { TMPDIR: "/tmp" } : {}) };
  for (const k of ["XDG_CONFIG_HOME", "XDG_CACHE_HOME", "XDG_DATA_HOME", "XDG_STATE_HOME"]) delete env[k];
  // (Stage 10.6b) no core dumps: `ulimit -c 0`, then Chrome by exec (the same process). GitHub's runner has no core
  // limit and pipes cores to apport: a renderer that crashed (page.events' Page.crash) stayed in the kernel's exit while
  // its core was taken (ps: state I, wchan do_exit), Chrome told nothing of the crash for over a minute (no
  // Inspector.targetCrashed; "Render process gone" only when the test closed Chrome) and the next test met a dead page.
  // A developer's login has `ulimit -c 0` already.
  const proc = Bun.spawn(["/bin/sh", "-c", 'ulimit -c 0 && exec "$@"', "sh", chrome, ...flags, "about:blank"], { stdout: "ignore", stderr: "ignore", env });
  let ws: WebSocket | null = null, page: Page | null = null;
  // Browser.close shuts Chrome down with its helper processes (a SIGTERM to the browser alone leaves the network
  // process writing into the profile after it is removed); SIGKILL when that does not end it within CLOSE_MS
  const close = async () => {
    const gone = (ms: number) => Promise.race([proc.exited.then(() => true), Bun.sleep(ms).then(() => false)]);
    if (page) page.send("Browser.close").catch(() => {});
    // (Stage 10.6aj) no SIGTERM after Browser.close: it asks for the same shutdown again. On macOS's runner under load
    // Chrome's shutdown went on past 2 s and the SIGTERM did not end it in 1.5 s more (3 closes of 4, each then killed:
    // CI run 48026401415), and tests/e2e.test.ts's afterAll (bun's 5 s) stops its two servers after this (0.6–2.3 s
    // there): 3.6 s + 1.4 s ran out, "(unnamed)", bun killing the two servers ("killed 2 dangling processes").
    // Without a page (a start that failed) SIGTERM first, as before
    if (!page) { proc.kill("SIGTERM"); if (!(await gone(1500))) proc.kill("SIGKILL"); }
    else if (!(await gone(CLOSE_MS))) proc.kill("SIGKILL");
    await proc.exited;
    try { ws?.close(); } catch {}
    // killed, its other processes lose the browser and end; one may still write into the profile meanwhile
    for (let i = 0; ; i++) {
      try { rmSync(root, { recursive: true, force: true }); break; } catch (e) { if (i >= 20) throw e; await Bun.sleep(50); }
    }
  };
  try {
    const start = Date.now(), until = start + timeoutMs;
    let target: any;
    // (Stage 10.6w) how far it came, for the failure: the DevTools port file, then its target list (GitHub's Linux
    // runner: "chrome did not start" three times in about twenty runs, each the job's first Chromes, 16.5 s)
    let portAt = 0, listed = "";
    while (!target) {
      if (Date.now() > until || proc.exitCode !== null) {
        const how = portAt ? `; its DevTools port file after ${portAt - start} ms, ${listed || "its target list never answered"}` : `; no DevTools port file in ${Date.now() - start} ms`;
        throw new Error(`chrome did not start (${chrome}, exit ${proc.exitCode}${proc.exitCode === null ? `${how}; TMPDIR ${longTmp ? "was replaced by /tmp" : "is short enough"} for its 107-byte singleton socket path; load average ${loadavg().map((x) => x.toFixed(1)).join(" ")}` : ""})`);
      }
      try {
        const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
        portAt ||= Date.now();
        // a DevTools endpoint that stalls gives up at the deadline too (the signal also covers the body)
        const signal = AbortSignal.timeout(Math.max(100, until - Date.now()));
        const list = await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal })).json() as any[];
        listed = `its target list had no page (${list.length} targets)`;
        target = list.find((t) => t.type === "page");
      } catch {}
      if (!target) await Bun.sleep(30);
    }
    ws = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((res, rej) => { ws!.onopen = res; ws!.onerror = () => rej(new Error("devtools websocket failed")); });
    const p = (page = connect(ws));
    await p.send("Runtime.enable");
    await p.send("Log.enable");
    await p.send("Page.enable");
    await p.send("Inspector.enable");
    return { page: p, close };
  } catch (e) {
    await close();
    throw e;
  }
}

/** Whether `expr` parses as one expression (cached: page.until sends the same one over and over). */
const parsesAsExpression = new Map<string, boolean>();

/**
 * (Stage 9.2d) `expr` with its promise, when it gives one, held by the page until the inspector has answered for it.
 * Runtime.evaluate's awaitPromise in Chrome 143 (V8 14.3, src/inspector/injected-script.cc ProtocolPromiseHandler)
 * holds the promise it waits for by a weak handle only, and its answer comes from its own reaction job: a promise that
 * settles inside a microtask (a .then()'s, e.g. fetch(...).then((r) => r.status)) is held by nothing between its
 * settling and that job, which waits behind the microtasks queued before it; a major GC in that gap answers
 * "Runtime.evaluate: Promise was collected" for a promise that was fulfilled (teams 3.6a once, 614 ms into the step,
 * load 6.6: postFromPage or its post, the step's only promises; forced: a microtask that allocates, queued in the
 * .then before it returns, 29 of 30 evals; the only other way to that answer is an awaited promise that never settles
 * and is unreachable). Held here in a page-wide set from the start, let go in a task after it settles (after the
 * inspector's job in the same microtask checkpoint). Its handlers are added during the evaluation, as awaitPromise's
 * are: a rejection is no "Uncaught (in promise)" (a remote object awaited by Runtime.awaitPromise a round trip later
 * would be one). Statements (not one expression: `a = 1; b`) are sent as they are; none gives a promise.
 */
export function heldUntilAnswered(expr: string): string {
  let one = parsesAsExpression.get(expr);
  if (one === undefined) {
    try { new Function(`return (${expr}\n);`); one = true; } catch { one = false; }
    if (parsesAsExpression.size >= 5000) parsesAsExpression.clear();
    parsesAsExpression.set(expr, one);
  }
  if (!one) return expr;
  // (the expression is the argument: evaluated in the script's own scope, as before)
  return `((v) => { if (v instanceof Promise) { const h = globalThis.__e2eHeld || (globalThis.__e2eHeld = new Set()); h.add(v); const done = () => { setTimeout(() => h.delete(v)); }; v.then(done, done); } return v; })((${expr}\n))`;
}

function connect(ws: WebSocket, mac = process.platform === "darwin"): Page {
  let id = 0;
  const pending = new Map<number, { res: (v: any) => void; rej: (e: Error) => void; method: string }>();
  const errors: string[] = [], events: string[] = [];
  const event = (what: string) => { events.push(`${new Date().toISOString()} ${what}`); if (events.length > 50) events.shift(); };
  const listeners = new Set<{ method: string; f: (params: any) => void }>();
  ws.onmessage = (m) => {
    const d = JSON.parse(String(m.data));
    if (d.id && pending.has(d.id)) {
      const p = pending.get(d.id)!;
      pending.delete(d.id);
      if (d.error) p.rej(new Error(`${p.method}: ${d.error.message}`)); else p.res(d.result);
      return;
    }
    if (d.method && !d.sessionId) for (const l of [...listeners]) if (l.method === d.method) { try { l.f(d.params); } catch {} }
    if (d.method === "Runtime.exceptionThrown") { const x = d.params.exceptionDetails; errors.push(`exception: ${x.exception?.description || x.text}`); }
    else if (d.method === "Runtime.consoleAPICalled" && (d.params.type === "error" || d.params.type === "assert")) errors.push(`console.${d.params.type}: ${d.params.args.map((a: any) => a.value ?? a.description).join(" ")}`);
    else if (d.method === "Log.entryAdded" && d.params.entry.level === "error") errors.push(`log (${d.params.entry.source}): ${d.params.entry.text} ${d.params.entry.url || ""}`.trim());
    else if (d.method === "Inspector.targetCrashed") event("the page's renderer crashed");
    else if (d.method === "Inspector.detached") event(`devtools detached: ${d.params.reason}`);
    else if (d.method === "Page.javascriptDialogOpening") event(`a ${d.params.type} dialog opened: ${String(d.params.message).slice(0, 200)}`);
  };
  ws.onclose = () => {
    event("devtools connection closed"); for (const p of pending.values()) p.rej(new Error(`${p.method}: devtools connection closed`)); pending.clear(); };
  const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) => new Promise<any>((res, rej) => {
    // (Stage 10.6n) a key's nativeVirtualKeyCode is the Windows one in every caller (e2e modules send 13, 65, 9 ...);
    // macOS's virtual key codes differ (65 is the keypad's decimal point there, 13 is "w"), so it is dropped on macOS:
    // Chrome takes the key from `key`, `code` and windowsVirtualKeyCode (key() below never sent it there, Stage 10.6g)
    if (mac && method === "Input.dispatchKeyEvent" && "nativeVirtualKeyCode" in params) { const { nativeVirtualKeyCode: _, ...rest } = params; params = rest; }
    const i = ++id;
    pending.set(i, { res, rej, method });
    ws.send(JSON.stringify({ id: i, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
  const evaluate = async (expr: string) => {
    // (Stage 9.1c) a protocol error names the expression too (its async stack ends here)
    const r = await send("Runtime.evaluate", { expression: heldUntilAnswered(expr), awaitPromise: true, returnByValue: true }).catch((e: Error) => {
      throw new Error(`${e.message} (eval ${expr.slice(0, 160)})`);
    });
    if (r.exceptionDetails) throw new Error(`eval ${expr.slice(0, 80)}: ${r.exceptionDetails.exception?.description || r.exceptionDetails.text}`);
    return r.result.value;
  };
  return {
    send, errors, events,
    on(method, f) { const l = { method, f }; listeners.add(l); return () => { listeners.delete(l); }; },
    eval: evaluate,
    async until(expr, what, ms = 8000) {
      const end = Date.now() + ms;
      for (;;) {
        if (await evaluate(`!!(${expr})`)) return;
        if (Date.now() > end) throw new Error(`timed out waiting for ${what} (${expr})`);
        await Bun.sleep(15);
      }
    },
    async key(key, code, keyCode, text) {
      // (Stage 10.6g) the native key code only where it is the Windows one's (not macOS, whose virtual key codes differ:
      // 65 is the keypad's decimal point there; on the mac runner a press of "a" this way replaced the page's document
      // once and closed Chrome's DevTools connection the next run)
      const native = mac ? {} : { nativeVirtualKeyCode: keyCode };
      for (const type of ["keyDown", "keyUp"]) await send("Input.dispatchKeyEvent", { type, key, code, windowsVirtualKeyCode: keyCode, ...native, ...(type === "keyDown" && text !== undefined ? { text } : {}) });
    },
  };
}
