// 16 (stage-2-3.md §7, D521): the design check runs in the user's piayn tab, not a server Chrome. A real Chrome
// (headless, its own profile <work>/chrome) plays the user's browser with the session open; a saved page that is too
// wide fails with the element by name, the fixed page passes; with the tab closed a save is `skipped`, reason no_tab, at
// once, and the tool's words are neutral (not a failure to fix). Skip when there is no Chrome.
// (Stage 10.6a, FX16) Before any save the step waits for the tab's own signals, each its own failure: Chrome up (its
// DevToolsActivePort file), then the session open in the tab (that session's stream hub on the server,
// /api/debug/streams?work=1 under PIAYN_STUB); then the first save's check must be the tab's. Until then a warm-up of
// up to 40 saves (about 21 s) stood for the tab's load: a GitHub Linux runner's first Chrome of the job (a cold binary
// on a fresh VM: its first log line 6.4 s after the spawn) wrote its DevTools port after 7.8 s and 12.2 s in two runs
// (the next ones in that job 0.2-0.3 s; the session open about 1.4 s after it), and once took more than those 21 s —
// every save skipped no_tab (no tab had the session open yet), read as "no check taken by the tab". Chrome's start has
// 60 s of its own now, the app's load and the session 30 s, and a failure says which of them did not come.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DARWIN, Fail, Skip, W, get, goneWithin, must, newSession, procs, project, serve, sleep, switchOn, toolOut, tools, until, type Step } from "./_lib.ts";

const PAGE = `<!doctype html><html><head><title>Plans</title><style>body{margin:0;color:#111;background:#fff}</style></head><body><h1 data-pid="hero-title">Plans</h1></body></html>`;
const WIDE = `<!doctype html><html><head><title>Wide</title><style>body{margin:0;color:#111;background:#fff}.wide{width:900px;height:20px}</style></head><body><h1 data-pid="t">Wide</h1><div class="wide" data-pid="wide">wide</div></body></html>`;

export function chromePath(): string | undefined {
  const c = DARWIN
    ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome", join(process.env.MAC_SMOKE_REAL_HOME ?? "/nonexistent", "Applications/Google Chrome.app/Contents/MacOS/Google Chrome")]
    : [process.env.CHROME_BIN ?? "", "/opt/google/chrome/chrome", "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  return c.find((p) => p && existsSync(p));
}

/** Chrome on `url` as a person's browser would hold it open: headless, its own profile and HOME under the work folder. */
export function openChrome(chrome: string, url: string, profile = join(W, "chrome")) {
  const home = `${profile}-home`;
  mkdirSync(profile, { recursive: true });
  mkdirSync(home, { recursive: true });
  // a unix socket's path is short (Chrome's SingletonSocket under TMPDIR): a long TMPDIR gets /tmp
  const tmp = Buffer.byteLength(join(process.env.TMPDIR ?? "/tmp", ".com.google.Chrome.XXXXXX", "SingletonSocket")) > 100 ? "/tmp" : process.env.TMPDIR;
  const flags = ["--headless=new", "--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--no-default-browser-check", "--password-store=basic",
    "--disable-gpu", "--disable-dev-shm-usage", "--disable-extensions", "--disable-background-networking", "--disable-sync", "--disable-component-update",
    "--mute-audio", "--window-size=1280,900"];
  if (process.getuid?.() === 0) flags.push("--no-sandbox");
  // macOS: Chrome keeps its cookie key in the keychain (--password-store is Linux's); with HOME this profile's own folder
  // it waited on a keychain that is not there and never loaded the page (an empty document for a minute, no request
  // reached the server). The mock keychain, as headless test drivers use on macOS: the user's keychain is never asked.
  if (DARWIN) flags.push("--use-mock-keychain");
  const p = spawn(chrome, [...flags, url], { stdio: "ignore", env: { ...process.env, HOME: home, TMPDIR: tmp } });
  let exit: string | undefined;
  p.on("exit", (c, sig) => { exit = sig ?? String(c); });
  const close = async () => {
    try { p.kill("SIGTERM"); } catch {}
    await sleep(300);
    const all = procs().filter((x) => x.args.includes(`--user-data-dir=${profile}`)).map((x) => x.pid);
    await goneWithin([...new Set([p.pid!, ...all])], 5000);
  };
  return { pid: p.pid!, close, profile, exited: () => exit };
}

/** The page Chrome shows now (its DevTools list: url and title), for a failure's words. */
async function pageNow(profile: string): Promise<string> {
  try {
    const port = Number(readFileSync(join(profile, "DevToolsActivePort"), "utf8").split("\n")[0]);
    const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`, { signal: AbortSignal.timeout(3000) })).json()) as any[];
    const pg = list.find((t) => t.type === "page");
    return pg ? `the page ${String(pg.url).slice(0, 120)}, title "${String(pg.title).slice(0, 60)}"` : "no page";
  } catch (e) { return `its DevTools list unread (${String(e).slice(0, 80)})`; }
}

/** Whether session `sid`'s stream is open (its hub on the server: a tab has the session open). */
async function hubOpen(base: string, sid: string): Promise<boolean> {
  try { return !!((await (await fetch(`${base}/api/debug/streams?work=1`)).json()) as any)?.work?.[sid]; } catch { return false; }
}

/** The check of design `name`'s version 1 (its id h-<name>). */
const check = async (sid: string, name: string) => (await get(`/api/sessions/${sid}/design/h-${name}/v/1/check`)).j;

export default {
  n: 16, name: "design-check-tab", limitMs: 180_000,
  async run() {
    const chrome = chromePath();
    if (!chrome) throw new Skip("no Chrome here");
    const s = await serve();
    await switchOn("design");
    const sid = (await newSession(await project())).id;
    const save = async (name: string, html: string, first = false) => {
      const [t] = await tools(sid, `${first ? "/skill:design " : ""}STUB_TOOL:design ${JSON.stringify({ action: "save", name, html, viewports: ["phone"] })}`, 60_000);
      must(t, `no tool call saving ${name}`);
      return { t, c: await check(sid, name) };
    };
    const tab = openChrome(chrome, `${s.base}/#${sid}`);
    try {
      // Chrome up: it writes its DevTools port once it runs (a cold first start of the binary is the slow part)
      const started = Date.now();
      await until("Chrome to come up (its DevToolsActivePort)", () => {
        const x = tab.exited();
        if (x !== undefined) throw new Fail(`Chrome ended (${x}) before it came up`);
        return existsSync(join(tab.profile, "DevToolsActivePort"));
      }, 60_000, 100);
      const up = Date.now() - started;
      // the app loaded in the tab and opened the session: its stream's hub on the server
      try { await until("the tab to open the session", () => hubOpen(s.base, sid), 30_000, 100); }
      catch (e) { throw e instanceof Fail ? new Fail(`${e.message}; Chrome shows ${await pageNow(tab.profile)}`) : e; }
      const open = Date.now() - started - up;
      // the session open in the tab: the first save's check is the tab's
      const first = await save("first", PAGE, true);
      must(first.c.status === "pass", `a plain page's check with the session open in the tab: ${JSON.stringify(first.c).slice(0, 300)}`);
      // (the first check judged: until Stage 10.5o a check while the tab was busy measured the frame at 0×0 and passed)
      const bad = await save("wide", WIDE);
      must(bad.c.status === "fail", `the wide page: ${JSON.stringify(bad.c).slice(0, 300)}`);
      const over = JSON.stringify(bad.c.viewports?.[0]?.overflow ?? []);
      must(over.includes('div[data-pid=\\"wide\\"]'), `the overflow without the element by name: ${over.slice(0, 200)}`);
      const fixed = await save("fixed", PAGE);
      must(fixed.c.status === "pass", `the fixed page: ${JSON.stringify(fixed.c).slice(0, 300)}`);
      await tab.close();
      await sleep(1000);
      const t0 = Date.now();
      const gone = await save("no-tab", PAGE);
      const ms = Date.now() - t0;
      must(gone.c.status === "skipped" && gone.c.reason === "no_tab", `no tab: ${JSON.stringify(gone.c).slice(0, 300)}`);
      must(/no piayn tab/i.test(toolOut(gone.t)) && !/\b(fix|repair)\b/i.test(toolOut(gone.t)), `the tool's words: ${toolOut(gone.t).slice(0, 200)}`);
      must(ms < 10_000, `the save without a tab took ${ms} ms`);
      return `Chrome up ${up} ms, session open +${open} ms; first pass, wide fail, fixed pass; no tab skipped in ${ms} ms`;
    } finally { await tab.close(); }
  },
} satisfies Step;
