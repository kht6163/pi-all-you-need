// 16 (stage-2-3.md §7, D521): the design check runs in the user's piayn tab, not a server Chrome. A real Chrome
// (headless, its own profile <work>/chrome) plays the user's browser with the session open; a saved page that is too
// wide fails with the element by name, the fixed page passes; with the tab closed a save is `skipped`, reason no_tab, at
// once, and the tool's words are neutral (not a failure to fix). Skip when there is no Chrome.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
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
  const close = async () => {
    try { p.kill("SIGTERM"); } catch {}
    await sleep(300);
    const all = procs().filter((x) => x.args.includes(`--user-data-dir=${profile}`)).map((x) => x.pid);
    await goneWithin([...new Set([p.pid!, ...all])], 5000);
  };
  return { pid: p.pid!, close, profile };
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
      // the tab loads the app and opens the session: until a save's check is taken by it (not skipped)
      let i = 0;
      const warm = await until("the tab takes a check", async () => {
        // (a session keeps 50 designs: the 51st save is refused, and that made the wait look like a save that hung)
        if (i >= 40) throw new Fail(`no check taken by the tab in ${i} saves (its page did not load?)`);
        const r = await save(`warm-${++i}`, PAGE, i === 1);
        return r.c.status === "pass" ? r : r.c.status === "skipped" ? undefined : (() => { throw new Fail(`a plain page's check: ${JSON.stringify(r.c).slice(0, 300)}`); })();
      }, 60_000, 500);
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
      return `warm-up saves ${i} (${warm.c.status}); wide fail, fixed pass; no tab skipped in ${ms} ms`;
    } finally { await tab.close(); }
  },
} satisfies Step;
